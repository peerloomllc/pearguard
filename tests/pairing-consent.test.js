// Who may pair, checked against the real worklet (src/bare.js) with a fake swarm
// and storage in memory: rocksdb-native does not load on the Node 20 that CI uses.
// The peers are scripted: each has its own key and signs its own messages.

const { EventEmitter } = require('events')
const fs = require('fs')
const os = require('os')
const path = require('path')
const sodium = require('sodium-native')
const { signMessage } = require('../src/message')
const { generateKeypair } = require('../src/identity')
const { buildInviteLink } = require('../src/invite')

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

class MemoryCore { async ready () {} async close () {} }
class MemoryBee {
  constructor () { this.rows = new Map() }
  async ready () {}
  async close () {}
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

async function startWorklet (mode) {
  jest.resetModules()
  jest.doMock('hypercore', () => MemoryCore)
  jest.doMock('hyperbee', () => MemoryBee)
  let swarm = null
  jest.doMock('hyperswarm', () => class FakeSwarm extends EventEmitter {
    constructor (opts) { super(); this.keyPair = opts.keyPair; this.dht = { stats: {} }; this.joined = new Set(); swarm = this }
    async join (t) { this.joined.add(Buffer.from(t).toString('hex')) }
    async leave (t) { this.joined.delete(Buffer.from(t).toString('hex')) }
    async flush () {}
    async destroy () {}
  })
  jest.doMock('../src/hyperswarmDupPatch', () => ({ applyDupFix () {} }))
  jest.doMock('../src/relay', () => ({ ...jest.requireActual('../src/relay'), relayingDht: (dht) => dht }))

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
  require('../src/bare.js')

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-consent-'))
  dirs.push(dir)
  ipc.emit('data', Buffer.from(JSON.stringify({ method: 'init', dataDir: dir }) + '\n'))
  const ready = await until(() => out.find((m) => m.event === 'ready'))

  const w = {
    key: ready.data.publicKey,
    out,
    get swarm () { return swarm },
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
  await w.call('setMode', [mode])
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

let topicSeq = 0
const newTopic = () => (++topicSeq).toString(16).padStart(64, 'a')
const linkFrom = (parent, topic) => buildInviteLink({ parentPublicKey: parent.key, swarmTopic: topic, role: 'p' })

// A child already paired with Mom, whose PIN is 8351 (or who has no PIN).
async function childWithMom ({ pin = '8351' } = {}) {
  const child = await startWorklet('child')
  const mom = makePeer('Mom', 'parent')
  const topic = newTopic()
  await child.call('acceptInvite', [linkFrom(mom, topic)])
  child.connect(mom, [topic])
  mom.hello()
  expect(await until(async () => (await child.pairedKeys()).includes(mom.key))).toBe(true)
  mom.say('policy:update', {
    childPublicKey: child.key, version: 5, locked: true, apps: { 'com.game': { status: 'blocked' } },
    ...(pin && { pinHashes: { [mom.key]: hashOf(pin) } }),
  })
  expect(await until(() => mom.received('policy:ack').length > 0)).toBe(true)
  return { child, mom, momTopic: topic }
}

const enforced = (child) => JSON.parse(child.out.filter((m) => m.method === 'native:setPolicy').pop().args.json)

describe('a child device and its first parent', () => {
  test('pairs with the parent whose invite it accepted', async () => {
    const { child, mom } = await childWithMom()
    expect(await child.pairedKeys()).toEqual([mom.key])
  })

  test('a parent it accepted no invite from is not stored and is sent nothing', async () => {
    const child = await startWorklet('child')
    const mom = makePeer('Mom', 'parent')
    const other = makePeer('Other', 'parent')
    const topic = newTopic()
    await child.call('acceptInvite', [linkFrom(mom, topic)])
    child.connect(other, [topic])
    other.hello()
    expect(await until(() => other.conn.closed)).toBe(true)
    expect(await child.pairedKeys()).toEqual([])
    expect(other.got).toEqual([])
  })

  test('an accepted invite ends after 15 minutes', async () => {
    const child = await startWorklet('child')
    const mom = makePeer('Mom', 'parent')
    const topic = newTopic()
    await child.call('acceptInvite', [linkFrom(mom, topic)])
    Date.now = () => realNow() + 16 * MINUTE
    child.connect(mom, [topic])
    mom.hello()
    expect(await until(() => mom.conn.closed)).toBe(true)
    expect(await child.pairedKeys()).toEqual([])
    expect(child.swarm.joined.has(topic)).toBe(false)
  })

  test('its own code works for a parent on an older version that sends no code', async () => {
    const child = await startWorklet('child')
    const mom = makePeer('Mom', 'parent')
    await child.call('child-invite:generate', [])
    child.connect(mom, [])
    mom.hello()
    expect(await until(async () => (await child.pairedKeys()).includes(mom.key))).toBe(true)
  })
})

describe('a second parent', () => {
  test('needs a PIN, and nothing is joined or stored without one', async () => {
    const { child, mom } = await childWithMom()
    const dad = makePeer('Dad', 'parent')
    const topic = newTopic()
    expect(await child.call('acceptInvite', [linkFrom(dad, topic)])).toMatchObject({ ok: false, reason: 'pin-required' })
    expect(await child.call('acceptInvite', [linkFrom(dad, topic), { pin: '0000' }])).toMatchObject({ ok: false, reason: 'wrong-pin' })
    expect(child.swarm.joined.has(topic)).toBe(false)
    child.connect(dad, [topic])
    dad.hello()
    expect(await until(() => dad.conn.closed)).toBe(true)
    expect(dad.received('policy:update')).toEqual([])
    expect(await child.pairedKeys()).toEqual([mom.key])

    // Rules it sends anyway are not applied.
    dad.say('policy:update', { childPublicKey: child.key, version: 6, locked: false, apps: {} })
    await sleep(100)
    expect(enforced(child).version).toBe(5)
  })

  test('pairs with the PIN of a paired parent, and that parent is told', async () => {
    const { child, mom } = await childWithMom()
    const dad = makePeer('Dad', 'parent')
    const topic = newTopic()
    expect(await child.call('acceptInvite', [linkFrom(dad, topic), { pin: '8351' }])).toMatchObject({ ok: true })
    child.connect(dad, [topic])
    dad.hello()
    expect(await until(() => mom.received('parent:added').length === 1)).toBe(true)
    expect(mom.received('parent:added')[0].payload).toMatchObject({ displayName: 'Dad' })
    expect(dad.received('parent:added')).toEqual([])
    expect((await child.pairedKeys()).sort()).toEqual([mom.key, dad.key].sort())
  })

  test('a parent who was offline is told on reconnect', async () => {
    const { child, mom, momTopic } = await childWithMom()
    mom.reconnect()
    const dad = makePeer('Dad', 'parent')
    const topic = newTopic()
    await child.call('acceptInvite', [linkFrom(dad, topic), { pin: '8351' }])
    child.connect(dad, [topic])
    dad.hello()
    expect(await until(async () => (await child.pairedKeys()).length === 2)).toBe(true)
    await sleep(100)
    expect(dad.received('parent:added')).toEqual([])
    child.connect(mom, [momTopic])
    mom.hello()
    expect(await until(() => mom.received('parent:added').length === 1)).toBe(true)
  })

  test('is refused while no parent has set a PIN', async () => {
    const { child } = await childWithMom({ pin: null })
    const dad = makePeer('Dad', 'parent')
    expect(await child.call('acceptInvite', [linkFrom(dad, newTopic())])).toMatchObject({ ok: false, reason: 'no-pin' })
    expect(await child.call('child-invite:generate', [])).toMatchObject({ ok: false, reason: 'no-pin' })
  })

  test('a new invite from the parent who is already paired needs no PIN', async () => {
    const { child, mom } = await childWithMom()
    expect(await child.call('acceptInvite', [linkFrom(mom, newTopic())])).toMatchObject({ ok: true, alreadyPaired: true })
  })

  test("the child's own code needs the PIN too, and only works for the device that has it", async () => {
    const { child, mom, momTopic } = await childWithMom()
    expect(await child.call('child-invite:generate', [])).toMatchObject({ ok: false, reason: 'pin-required' })
    const invite = await child.call('child-invite:generate', [{ pin: '8351' }])
    expect(invite.inviteLink).toMatch(/^pear:/)

    const unknown = makePeer('Unknown', 'parent')
    child.connect(unknown, [])
    unknown.hello()
    expect(await until(() => unknown.conn.closed)).toBe(true)
    const onOldTopic = makePeer('Unknown', 'parent')
    child.connect(onOldTopic, [momTopic])
    onOldTopic.hello()
    expect(await until(() => onOldTopic.conn.closed)).toBe(true)
    expect(await child.pairedKeys()).toEqual([mom.key])

    const dad = makePeer('Dad', 'parent')
    child.connect(dad, [])
    dad.hello({ invite: invite.swarmTopic })
    expect(await until(async () => (await child.pairedKeys()).includes(dad.key))).toBe(true)
  })
})

describe('another child device', () => {
  test('is never taken for a parent', async () => {
    const { child, mom, momTopic } = await childWithMom()
    const sibling = makePeer('Sibling', 'child')
    child.connect(sibling, [momTopic])
    sibling.hello()
    await sleep(100)
    sibling.say('policy:update', { childPublicKey: child.key, version: 9, locked: false, apps: {} })
    await sleep(100)
    expect(await child.pairedKeys()).toEqual([mom.key])
    expect(enforced(child).version).toBe(5)
    expect(sibling.got).toEqual([])
  })
})

describe('wrong PINs', () => {
  test('share one limit between every place that asks for a PIN', async () => {
    const { child, mom } = await childWithMom()
    const dad = makePeer('Dad', 'parent')
    const link = linkFrom(dad, newTopic())
    await child.call('leave:request', { pin: '8351' })
    for (let i = 0; i < 2; i++) await child.call('leave:cancel', { pin: '0000' })
    for (let i = 0; i < 2; i++) await child.call('pin:verify', { pin: '0000', packageName: 'com.game' })
    for (let i = 0; i < 2; i++) await child.call('acceptInvite', [link, { pin: '0000' }])

    expect(await child.call('leave:cancel', { pin: '8351' })).toMatchObject({ ok: false, reason: 'locked' })
    expect(await child.call('pin:verify', { pin: '8351', packageName: 'com.game' })).toMatchObject({ granted: false, reason: 'locked' })
    expect(await child.call('acceptInvite', [link, { pin: '8351' }])).toMatchObject({ ok: false, reason: 'locked' })
    expect(await until(() => mom.received('pin:failure').length > 0)).toBe(true)
  })

  test('sent all at once still count one by one', async () => {
    const { child } = await childWithMom()
    const tries = await Promise.all(Array.from({ length: 20 }, () => child.call('pin:verify', { pin: '0000', packageName: 'com.game' })))
    expect(tries.filter((t) => t.reason === 'wrong-pin').length).toBe(6)
    expect(tries.filter((t) => t.reason === 'locked').length).toBe(14)
  })
})

describe('a parent device', () => {
  async function parentWithInvite () {
    const parent = await startWorklet('parent')
    await parent.call('identity:setName', { name: 'Mom' })
    await parent.call('pin:set', { pin: '8351' })
    const invite = await parent.call('invite:generate', [])
    return { parent, topic: invite.swarmTopic, invite }
  }

  test('one invite pairs one device', async () => {
    const { parent, topic } = await parentWithInvite()
    const ann = makePeer('Ann', 'child')
    const ben = makePeer('Ben', 'child')
    parent.connect(ann, [topic])
    parent.connect(ben, [topic])
    ann.hello()
    ben.hello()
    expect(await until(() => ann.conn.closed || ben.conn.closed)).toBe(true)
    await sleep(100)
    expect((await parent.pairedKeys()).length).toBe(1)

    // The paired one can always come back, on any connection.
    const [first] = [ann, ben].filter((p) => !p.conn.closed)
    first.reconnect()
    parent.connect(first, [])
    first.hello()
    await sleep(100)
    expect(first.conn.closed).toBe(false)
    expect(await parent.pairedKeys()).toEqual([first.key])
  })

  test('an invite ends after 15 minutes', async () => {
    const { parent, topic, invite } = await parentWithInvite()
    expect(invite.expiresAt - realNow()).toBeGreaterThan(14 * MINUTE)
    const ann = makePeer('Ann', 'child')
    Date.now = () => realNow() + 16 * MINUTE
    parent.connect(ann, [topic])
    ann.hello()
    expect(await until(() => ann.conn.closed)).toBe(true)
    expect(await parent.pairedKeys()).toEqual([])
    expect(parent.swarm.joined.has(topic)).toBe(false)
  })

  test('a newer invite replaces the one before it', async () => {
    const { parent, topic } = await parentWithInvite()
    await parent.call('invite:generate', [])
    const ann = makePeer('Ann', 'child')
    parent.connect(ann, [topic])
    ann.hello()
    expect(await until(() => ann.conn.closed)).toBe(true)
    expect(await parent.pairedKeys()).toEqual([])
  })

  async function parentWithTwo () {
    const { parent, topic } = await parentWithInvite()
    const ann = makePeer('Ann', 'child')
    parent.connect(ann, [topic])
    ann.hello()
    expect(await until(async () => (await parent.pairedKeys()).length === 1)).toBe(true)
    const second = await parent.call('invite:generate', [])
    const ben = makePeer('Ben', 'child')
    parent.connect(ben, [second.swarmTopic])
    ben.hello()
    expect(await until(async () => (await parent.pairedKeys()).length === 2)).toBe(true)
    return { parent, ann, ben }
  }

  test('files everything a child sends under that child', async () => {
    const { parent, ann, ben } = await parentWithTwo()
    ann.say('policy:update', { childPublicKey: ann.key, version: 1, apps: { x: { status: 'blocked' } } })
    ben.say('policy:update', { childPublicKey: ann.key, version: 99, apps: { x: { status: 'allowed' } } })
    ben.say('usage:report', { childPublicKey: ann.key, todayScreenTimeSeconds: 12345, sessions: [], timestamp: realNow() })
    expect(await until(() => parent.events('usage:report').length > 0)).toBe(true)
    expect(parent.events('usage:report')[0].data.childPublicKey).toBe(ben.key)
    expect((await parent.call('policy:get', { childPublicKey: ann.key })).apps.x.status).toBe('blocked')
  })

  test('ignores messages that only a parent may send', async () => {
    const { parent, ann, ben } = await parentWithTwo()
    for (const child of [ben, ann]) child.say('unpair', {})
    for (const type of ['time:extend', 'time:extendGeneral', 'request:denied', 'app:decision']) {
      ann.say(type, { requestId: 'r', packageName: 'x', appName: 'X', decision: 'allowed', extraSeconds: 60, childPublicKey: ann.key })
    }
    await sleep(200)
    expect((await parent.pairedKeys()).length).toBe(2)
    expect(await parent.call('pin:get', {})).toEqual({ pin: '8351' })
    expect(parent.out.filter((m) => m.event === 'child:reset' || String(m.method).startsWith('native:'))).toEqual([])
  })

  test('refuses a link that was made for a child device', async () => {
    const { parent } = await parentWithInvite()
    const dad = makePeer('Dad', 'parent')
    await expect(parent.call('acceptInvite', [linkFrom(dad, newTopic())])).rejects.toThrow("child's device")
  })

  test('shows one alert when a child reports a new parent', async () => {
    const { parent, ann } = await parentWithTwo()
    const payload = { parentKey: 'f'.repeat(64), displayName: 'Dad', addedAt: realNow() }
    ann.say('parent:added', payload)
    ann.say('parent:added', payload)
    expect(await until(() => parent.events('alert:parent_added').length > 0)).toBe(true)
    await sleep(100)
    expect(parent.events('alert:parent_added').length).toBe(1)
    const [row] = (await parent.call('alerts:list', { childPublicKey: ann.key })).filter((a) => a.type === 'parent_added')
    expect(row.appDisplayName).toContain('Dad')
  })
})

describe('invite:check tells the screen what to ask', () => {
  test('on a child', async () => {
    const { child, mom } = await childWithMom()
    const dad = makePeer('Dad', 'parent')
    expect(await child.call('invite:check', [linkFrom(dad, newTopic())])).toEqual({ ok: true, role: 'p', hostKey: dad.key, pinReason: 'pin-required' })
    expect(await child.call('invite:check', [linkFrom(mom, newTopic())])).toEqual({ ok: true, role: 'p', hostKey: mom.key, pinReason: null })
    expect(await child.call('invite:check', ['pear://pearguard/join?t=nonsense'])).toEqual({ ok: false })
  })
})
