// The real worklet (src/bare.js) with a fake swarm and storage in memory:
// rocksdb-native does not load on the Node 20 that CI uses.
// The peers are scripted: each has its own key and signs its own messages.

const { EventEmitter } = require('events')
const fs = require('fs')
const os = require('os')
const path = require('path')
const sodium = require('sodium-native')
const { signMessage } = require('../../src/message')
const { generateKeypair } = require('../../src/identity')

const MINUTE = 60 * 1000
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const hashOf = (pin) => {
  const buf = Buffer.alloc(sodium.crypto_generichash_BYTES)
  sodium.crypto_generichash(buf, Buffer.from(pin))
  return buf.toString('hex')
}

// The worklet's own intervals must not keep jest alive.
const realSetInterval = global.setInterval
const realNow = Date.now
beforeAll(() => { global.setInterval = (...a) => { const t = realSetInterval(...a); if (t.unref) t.unref(); return t } })
afterAll(() => { global.setInterval = realSetInterval })

const dirs = []
afterEach(() => {
  Date.now = realNow
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

// Generous, because loading the worklet is slow on a busy machine. It returns as
// soon as the check passes.
jest.setTimeout(30000)
async function until (check, ms = 15000) {
  const end = realNow() + ms
  while (realNow() < end) {
    const value = await check()
    if (value) return value
    await sleep(10)
  }
  return null
}

// The rows go to a file when closed, so the worklet can rebuild and swap its folder.
class MemoryCore {
  constructor (dir) { this.dir = dir; fs.mkdirSync(dir, { recursive: true }) }
  async ready () {}
  async close () {}
}
class MemoryBee {
  constructor (core) {
    this.file = path.join(core.dir, 'rows.json')
    this.rows = new Map(fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : [])
  }
  async ready () {}
  async close () { fs.writeFileSync(this.file, JSON.stringify([...this.rows])) }
  // A turn of the event loop, so calls that arrive together do interleave.
  async get (key) { await sleep(0); return this.rows.has(key) ? { key, value: JSON.parse(this.rows.get(key)) } : null }
  async put (key, value) { await sleep(0); this.rows.set(key, JSON.stringify(value)) }
  async del (key) { await sleep(0); this.rows.delete(key) }
  async * createReadStream ({ gt = '', lt } = {}) {
    await sleep(0)
    const keys = [...this.rows.keys()].filter((k) => k > gt && (!lt || k < lt)).sort()
    for (const [key, json] of keys.map((k) => [k, this.rows.get(k)])) yield { key, value: JSON.parse(json) }
  }
}

async function startWorklet (mode, dir = null) {
  jest.resetModules()
  jest.doMock('hypercore', () => MemoryCore)
  jest.doMock('hyperbee', () => class extends MemoryBee {
    constructor (core) { super(core); if (path.basename(core.dir) === 'core') db = this }
  })
  let swarm = null
  let db = null
  jest.doMock('hyperswarm', () => class FakeSwarm extends EventEmitter {
    constructor (opts) { super(); this.keyPair = opts.keyPair; this.dht = { stats: {} }; this.joined = new Set(); swarm = this }
    async join (t) { this.joined.add(Buffer.from(t).toString('hex')) }
    async leave (t) { this.joined.delete(Buffer.from(t).toString('hex')) }
    async flush () {}
    async destroy () {}
  })
  jest.doMock('../../src/hyperswarmDupPatch', () => ({ applyDupFix () {} }))
  jest.doMock('../../src/relay', () => ({ ...jest.requireActual('../../src/relay'), relayingDht: (dht) => dht }))

  const out = []
  const waiting = new Map()
  let nextId = 0
  const ipc = new EventEmitter()
  ipc.write = (buf) => {
    for (const line of buf.toString().split('\n')) {
      if (!line) continue
      const msg = JSON.parse(line)
      if (msg.type === 'response') waiting.get(msg.id)?.(msg)
      else out.push(msg)
    }
  }
  global.BareKit = { IPC: ipc }
  require('../../src/bare.js')

  if (!dir) dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-consent-'))
  dirs.push(dir)
  ipc.emit('data', Buffer.from(JSON.stringify({ method: 'init', dataDir: dir }) + '\n'))
  const ready = await until(() => out.find((m) => m.event === 'ready'))

  const w = {
    key: ready.data.publicKey,
    dir,
    out,
    get swarm () { return swarm },
    get db () { return db },
    call: (method, args) => new Promise((resolve, reject) => {
      const id = ++nextId
      waiting.set(id, (msg) => msg.error ? reject(new Error(msg.error)) : resolve(msg.result))
      ipc.emit('data', Buffer.from(JSON.stringify({ method, args, id }) + '\n'))
    }),
    events: (name) => out.filter((m) => m.event === name),
    // `topics` is what the network layer reports for the connection. It is
    // empty when the other side was the one that dialled.
    connect: (peer, topics = []) => swarm.emit('connection', peer.conn, { topics: topics.map((t) => Buffer.from(t, 'hex')) }),
    pairedKeys: async () => (await w.call('children:list', {})).map((p) => p.publicKey),
  }
  if (mode) await w.call('setMode', [mode])
  return w
}

function makePeer (name, mode) {
  const kp = generateKeypair()
  const key = Buffer.from(kp.publicKey).toString('hex')
  const got = []
  const peer = {
    key, got,
    conn: null,
    // A dropped connection is replaced by a new one, as in the real swarm.
    reconnect () {
      if (peer.conn) peer.conn.emit('close')
      const conn = new EventEmitter()
      conn.remotePublicKey = kp.publicKey
      conn.closed = false
      conn.write = (buf) => { for (const line of buf.toString().split('\n')) if (line) got.push(JSON.parse(line)) }
      conn.destroy = () => { conn.closed = true }
      peer.conn = conn
    },
    say: (type, payload) => peer.conn.emit('data', Buffer.from(JSON.stringify(signMessage({ type, payload }, kp)) + '\n')),
    received: (type) => got.filter((m) => m.type === type),
    hello: (extra = {}) => peer.say('hello', { publicKey: key, displayName: name, mode, ...extra }),
  }
  peer.reconnect()
  return peer
}

module.exports = { startWorklet, makePeer, until, sleep, hashOf, realNow, MINUTE }
