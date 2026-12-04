// tests/relayFallback.test.js
//
// A parent and a child phone on mobile data that cannot open a direct path must fall
// back to the relay. Ported from PearList's test/relayFallback.test.js (its PRs #216
// and #272, both after field reports of two phones on mobile data never syncing).
//
// Runs two real Hyperswarms and a real blind relay on a local hyperdht testnet. Every
// direct dial is made to fail with a code Hyperswarm does not count as a punch
// failure, so on its own it never asks the relay. With the swarm's dht wrapped by
// relayingDht, as joinTopic in src/bare.js does, the next dial asks the relay.
//
// What this proves is that the next dial ASKS for the relay and the peers connect.
// On a localhost testnet a dial that asks for the relay can still reach the other
// side directly before the relay is used. Whether the relay carries the data on real
// mobile networks is hyperdht's job and needs two phones on mobile data.

const b4a = require('b4a')
const DHT = require('hyperdht')
const createTestnet = require('hyperdht/testnet')
const Hyperswarm = require('hyperswarm')
const BlindRelay = require('blind-relay')
const relay = require('../src/relay')

jest.setTimeout(60000)

async function startRelayNode (bootstrap) {
  const dht = new DHT({ bootstrap })
  const server = new BlindRelay.Server({ createStream: (opts) => dht.createRawStream({ ...opts, framed: true }) })
  const listener = dht.createServer((socket) => {
    server.accept(socket, { id: socket.remotePublicKey }).on('error', () => {})
  })
  await listener.listen()
  return { key: listener.publicKey, close: async () => { await listener.close(); await dht.destroy() } }
}

// Every dial that does not ask for the relay fails the way an unpunchable mobile
// network does. Counts the dials that did ask.
function directDialsFail (dht, relayKey, counts, code) {
  function connect (key, opts = {}) {
    const socket = dht.connect(key, opts)
    if (opts.relayThrough && b4a.equals(opts.relayThrough, relayKey)) counts.relayed++
    else queueMicrotask(() => socket.destroy(Object.assign(new Error('simulated'), { code })))
    return socket
  }
  return new Proxy(dht, {
    get (target, prop) {
      if (prop === 'connect') return connect
      const v = Reflect.get(target, prop, target)
      return typeof v === 'function' ? v.bind(target) : v
    },
  })
}

// Built the way joinTopic in src/bare.js builds it, with the test relay key.
function phone ({ bootstrap, relayKey, withFix, counts, code }) {
  const swarm = new Hyperswarm({
    bootstrap,
    relayThrough: (force, s) => relay.relayThroughFor({ force, randomized: !!(s && s.dht && s.dht.randomized), useRelay: true, relayKey }),
  })
  const failing = directDialsFail(swarm.dht, relayKey, counts, code)
  swarm.dht = withFix ? relay.relayingDht(failing, { useRelay: () => true, relayKey }) : failing
  swarm.on('connection', (conn) => conn.on('error', () => {}))
  return swarm
}

async function tryToConnect (ms, withFix, code) {
  const testnet = await createTestnet(3)
  const node = await startRelayNode(testnet.bootstrap)
  relay._reset()
  const counts = { relayed: 0 }
  const parent = phone({ bootstrap: testnet.bootstrap, relayKey: node.key, withFix, counts, code })
  const child = phone({ bootstrap: testnet.bootstrap, relayKey: node.key, withFix, counts, code })
  try {
    const topic = b4a.alloc(32, 9)
    const connected = new Promise((resolve) => parent.once('connection', () => resolve(true)))
    await parent.join(topic, { server: true, client: true }).flushed()
    child.join(topic, { server: true, client: true })
    let timer
    const timedOut = new Promise((resolve) => { timer = setTimeout(() => resolve(false), ms) })
    const ok = await Promise.race([connected, timedOut])
    clearTimeout(timer)
    return { ok, relayed: counts.relayed }
  } finally {
    await parent.destroy()
    await child.destroy()
    await node.close()
    await testnet.destroy()
    relay._reset()
  }
}

test('without the wrapper: direct dials that fail with CANNOT_HOLEPUNCH never reach the relay', async () => {
  const { ok, relayed } = await tryToConnect(15000, false, 'CANNOT_HOLEPUNCH')
  expect(relayed).toBe(0)
  expect(ok).toBe(false)
})

test('with the wrapper: after CANNOT_HOLEPUNCH the next dial asks the relay and the peers connect', async () => {
  const { ok, relayed } = await tryToConnect(15000, true, 'CANNOT_HOLEPUNCH')
  expect(relayed).toBeGreaterThan(0)
  expect(ok).toBe(true)
})

test('with the wrapper: HOLEPUNCH_PROBE_TIMEOUT also falls back to the relay', async () => {
  const { ok, relayed } = await tryToConnect(15000, true, 'HOLEPUNCH_PROBE_TIMEOUT')
  expect(relayed).toBeGreaterThan(0)
  expect(ok).toBe(true)
})
