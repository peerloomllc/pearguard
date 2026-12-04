// tests/relay.test.js
//
// The blind-relay policy (src/relay.js). This is the whole decision surface of the
// relay feature: everything else is Hyperswarm and hyperdht doing what they already
// do. The two properties worth pinning are (1) direct-first, so we never relay a peer
// we could have punched, and (2) the opt-out wins over everything, so a user who said
// no never touches PeerLoom infrastructure.

const { RELAY_PUBLIC_KEY, RELAY_PUBLIC_KEY_Z, RELAY_PREF_KEY, relayEnabledFromPref, relayThroughFor } = require('../src/relay')

const KEY = RELAY_PUBLIC_KEY

describe('relay key constant', () => {
  test('the baked z-base32 key decodes to a 32-byte public key', () => {
    expect(typeof RELAY_PUBLIC_KEY_Z).toBe('string')
    expect(RELAY_PUBLIC_KEY).not.toBeNull()
    expect(RELAY_PUBLIC_KEY.length).toBe(32)
  })

  test('the key matches the deployed PeerLoom relay', () => {
    // Hard-coded on purpose: this is the one value that must agree across the whole
    // suite, so a well-meaning edit should fail a test rather than silently point
    // PearGuard at a relay that does not exist.
    expect(RELAY_PUBLIC_KEY_Z).toBe('qshao3eawtzecrt5p7buswr4meyyhw6q6b51qtxazd8wwfdp8uqy')
  })

  test('the pref key is stable', () => {
    // The UI writes this string literally via pref:set; a rename here without a
    // matching UI change would silently strand every existing opt-out.
    expect(RELAY_PREF_KEY).toBe('relay:enabled')
  })
})

describe('relayEnabledFromPref', () => {
  test('defaults to on when the pref was never written', () => {
    expect(relayEnabledFromPref(undefined)).toBe(true)
    expect(relayEnabledFromPref(null)).toBe(true)
  })

  test('only an explicit false turns it off', () => {
    expect(relayEnabledFromPref(false)).toBe(false)
    expect(relayEnabledFromPref(true)).toBe(true)
  })
})

describe('relayThroughFor - direct-first', () => {
  test('a normal first attempt is direct: no relay key offered', () => {
    expect(relayThroughFor({ force: false, randomized: false, useRelay: true, relayKey: KEY })).toBeNull()
  })

  test('escalates to the relay once the direct punch has failed for this peer', () => {
    expect(relayThroughFor({ force: true, randomized: false, useRelay: true, relayKey: KEY })).toBe(KEY)
  })

  test('relays from the first attempt when this NAT can never punch', () => {
    expect(relayThroughFor({ force: false, randomized: true, useRelay: true, relayKey: KEY })).toBe(KEY)
  })
})

describe('relayThroughFor - the opt-out wins', () => {
  test('opted out: never relays, even after the punch failed', () => {
    expect(relayThroughFor({ force: true, randomized: false, useRelay: false, relayKey: KEY })).toBeNull()
  })

  test('opted out: never relays, even on an unpunchable NAT', () => {
    expect(relayThroughFor({ force: true, randomized: true, useRelay: false, relayKey: KEY })).toBeNull()
  })

  test('no relay configured: a pure no-op regardless of NAT or failure', () => {
    expect(relayThroughFor({ force: true, randomized: true, useRelay: true, relayKey: null })).toBeNull()
  })
})

// The dht wrapper (relayingDht). Hyperswarm only relays a peer after three punch
// error codes; every other failed direct dial left it dialling direct forever, so a
// parent and child on mobile data never connected. PearList hit this twice in the
// field (its PRs #216 and #272); this is the same rule.
describe('relayingDht', () => {
  const EventEmitter = require('events')
  const b4a = require('b4a')
  const { relayingDht, lastDirectFailure, relayDialCount, _reset } = require('../src/relay')
  const PEER = b4a.alloc(32, 7)

  function fakeDht () {
    const calls = []
    const dht = Object.assign(new EventEmitter(), {
      randomized: false,
      other () { return 'kept' },
      connect (key, opts) { const s = new EventEmitter(); calls.push({ opts, s }); return s },
    })
    return { dht, calls }
  }
  const fail = (code) => Object.assign(new Error('x'), code ? { code } : {})

  beforeEach(() => _reset())
  afterAll(() => _reset())

  test('nothing relays before the toggle is read, then direct first and relay after a failed dial', () => {
    let state = { loaded: false, on: true }
    const { dht, calls } = fakeDht()
    const w = relayingDht(dht, { useRelay: () => state.loaded && state.on })
    w.connect(PEER, {})
    calls[0].s.emit('error', fail('HOLEPUNCH_ABORTED'))
    w.connect(PEER, {})
    expect(calls[1].opts).toEqual({})
    state = { loaded: true, on: true }
    w.connect(PEER, { keyPair: 'kp' })
    expect(calls[2].opts).toEqual({ keyPair: 'kp', relayThrough: RELAY_PUBLIC_KEY })
    w.connect(b4a.alloc(32, 1), {})
    expect(calls[3].opts).toEqual({})
    state = { loaded: true, on: false }
    w.connect(PEER, {})
    expect(calls[4].opts).toEqual({})
    expect(w.other()).toBe('kept')
  })

  test('with no toggle getter it never relays', () => {
    const { dht, calls } = fakeDht()
    const w = relayingDht(dht)
    w.connect(PEER, {})
    calls[0].s.emit('error', fail('CANNOT_HOLEPUNCH'))
    w.connect(PEER, {})
    expect(calls[1].opts).toEqual({})
  })

  test.each(['HOLEPUNCH_PROBE_TIMEOUT', 'CANNOT_HOLEPUNCH', 'REMOTE_NOT_HOLEPUNCHING', 'REMOTE_ABORTED', 'REQUEST_TIMEOUT', 'HANDSHAKE_UNFINISHED', undefined])(
    'a direct dial that fails with %s switches that peer to the relay', (code) => {
      const { dht, calls } = fakeDht()
      const w = relayingDht(dht, { useRelay: () => true })
      w.connect(PEER, {})
      calls[0].s.emit('error', fail(code))
      expect(lastDirectFailure().code).toBe(code || 'UNKNOWN')
      expect(typeof lastDirectFailure().at).toBe('number')
      w.connect(PEER, {})
      expect(calls[1].opts).toEqual({ relayThrough: RELAY_PUBLIC_KEY })
      expect(relayDialCount()).toBe(1)
    })

  test.each(['PEER_NOT_FOUND', 'PEER_CONNECTION_FAILED', 'SUSPENDED', 'NODE_DESTROYED', 'DUPLICATE_CONNECTION', 'SERVER_INCOMPATIBLE', 'SERVER_ERROR', 'KEYPAIR_ALREADY_USED', 'ALREADY_LISTENING'])(
    '%s says nothing about the path and does not switch', (code) => {
      const { dht, calls } = fakeDht()
      const w = relayingDht(dht, { useRelay: () => true })
      w.connect(PEER, {})
      calls[0].s.emit('error', fail(code))
      w.connect(PEER, {})
      expect(calls[1].opts).toEqual({})
      expect(lastDirectFailure()).toBeNull()
    })

  test('a dial that opened and later dropped does not switch', () => {
    const { dht, calls } = fakeDht()
    const w = relayingDht(dht, { useRelay: () => true })
    w.connect(PEER, {})
    calls[0].s.emit('open')
    calls[0].s.emit('error', fail('ETIMEDOUT'))
    w.connect(PEER, {})
    expect(calls[1].opts).toEqual({})
    expect(lastDirectFailure()).toBeNull()
  })

  test('a network change sends every peer direct first again', () => {
    const { dht, calls } = fakeDht()
    const w = relayingDht(dht, { useRelay: () => true })
    w.connect(PEER, {})
    calls[0].s.emit('error', fail('HOLEPUNCH_PROBE_TIMEOUT'))
    dht.emit('network-change')
    w.connect(PEER, {})
    expect(calls[1].opts).toEqual({})
  })

  test('a failed relayed dial does not count as a direct failure', () => {
    const { dht, calls } = fakeDht()
    const w = relayingDht(dht, { useRelay: () => true })
    w.connect(PEER, { relayThrough: KEY })
    calls[0].s.emit('error', fail('CANNOT_HOLEPUNCH'))
    expect(lastDirectFailure()).toBeNull()
    expect(relayDialCount()).toBe(1)
  })
})
