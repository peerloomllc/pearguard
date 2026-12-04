// src/relay.js
//
// The PeerLoom blind relay - client-side constant + policy.
//
// Reference: ../peartune/proposals/2026-07-23-blind-relay.md (the relay node was
// built, deployed and hardware-verified there; this is PearGuard adopting the same
// already-live node). One relay backs the whole suite - a blind byte-forwarder
// cares nothing about which app's bytes it carries.
//
// WHY PEARGUARD NEEDS IT: parent and child are routinely on *different* networks,
// and very often both are mobile. Two CGNAT'd phones is the hardest hole-punch case
// there is, and a user on a genuinely symmetric NAT punches at ~0% - the swarm never
// lands, so alerts never arrive and a policy change never reaches the child. Retries
// do not rescue 0%. A relay does.
//
// WHAT THE RELAY SEES: ciphertext only. The parent<->child stream stays Noise-
// encrypted end to end; the relay matches two half-connections by token and forwards
// bytes. It does learn metadata - which two keys are talking, and how much. That is
// the standard relay disclosure and it should be stated plainly rather than dressed
// up as zero-knowledge.

const z32 = require('z32')
const b4a = require('b4a')

// The deployed PeerLoom relay's public key (2026-07-23). Its private seed lives only
// on the relay box + Tim's password manager. Null here would make every function
// below a no-op, which is the intended "no relay configured" degradation.
const RELAY_PUBLIC_KEY_Z = 'qshao3eawtzecrt5p7buswr4meyyhw6q6b51qtxazd8wwfdp8uqy'

const RELAY_PUBLIC_KEY = RELAY_PUBLIC_KEY_Z ? z32.decode(RELAY_PUBLIC_KEY_Z) : null

// Local per-device pref (stored under `pref:` + this, via the pref:set/pref:get
// dispatch pair). Absent means "on" - see relayEnabledFromPref.
const RELAY_PREF_KEY = 'relay:enabled'

/**
 * Read the stored pref value into a boolean, defaulting to ON.
 *
 * Default-on is deliberate: a parental-control app whose whole value proposition is
 * that the parent can see and change things is worse than useless when the two
 * devices cannot reach each other. Opting out is a real choice we honour, but it is
 * a choice, not the default.
 */
function relayEnabledFromPref (value) {
  return value !== false
}

/**
 * The direct-first relay policy - the function Hyperswarm calls per outbound connect.
 * Hyperswarm accepts `relayThrough` as either a key or a `(force, swarm) => key|null`
 * function; we pass a function so the toggle and the key are read LIVE on every dial,
 * and a toggle change applies without tearing down the swarm.
 *
 * Returns the relay key to route through, or null for a direct-only attempt.
 *
 *   force      - Hyperswarm sets peerInfo.forceRelaying = true after a connect error
 *                whose code is HOLEPUNCH_ABORTED / HOLEPUNCH_DOUBLE_RANDOMIZED_NATS /
 *                REMOTE_NOT_HOLEPUNCHABLE (hyperswarm/index.js shouldForceRelaying).
 *                This is what makes us direct-FIRST: null on the normal attempt, the
 *                key only after the direct punch has actually failed for this peer.
 *   randomized - this device's own NAT is double-randomized, i.e. a direct punch can
 *                never work. Relay from the first attempt. Matches Hyperswarm's own
 *                default gate (`force || swarm.dht.randomized`).
 *   useRelay   - the privacy toggle (parent Settings -> Connection, default on).
 *   relayKey   - the baked relay key, or null when no relay is configured.
 *
 * Order matters: the toggle and the is-a-relay-even-configured check gate first, so a
 * user who opted out never relays regardless of what their NAT is doing.
 *
 * SCOPE OF THE TOGGLE - worth being precise about, because the obvious reading is
 * wrong: this governs whether THIS device escalates its OWN outbound dials. It does
 * not stop a peer from relaying *to* us. hyperdht's server relays whenever the remote
 * asked (`if (relayThrough || remotePayload.relayThrough)`, lib/server.js:397), and
 * that is correct - refusing would strand the peer who actually needs the relay.
 */
function relayThroughFor ({ force, randomized, useRelay, relayKey }) {
  if (!useRelay || !relayKey) return null
  return (force || randomized) ? relayKey : null
}

// Hyperswarm only switches a peer to the relay after the three codes listed above
// relayThroughFor. hyperdht can end a direct dial in many other ways:
// HOLEPUNCH_PROBE_TIMEOUT (a phone that has not worked out its NAT type yet),
// CANNOT_HOLEPUNCH, REMOTE_NOT_HOLEPUNCHING, REMOTE_ABORTED, a dht-rpc
// REQUEST_TIMEOUT in the middle of a probe round, a punch that seems to work and
// then never finishes the Noise handshake. After any of those Hyperswarm keeps
// dialling direct forever, so a parent and a child on mobile data never connect.
// PearList hit exactly this twice in the field (its PRs #216 and #272).
//
// So the swarm's dht is wrapped (see joinTopic in bare.js): ANY direct dial that
// errors before it opened switches that peer to the relay, except the codes below,
// where the other phone was never reached or nothing about the path is wrong, so a
// relay cannot help. Direct still goes first, and again after every network change.
const NOT_A_PATH_FAILURE = new Set([
  'PEER_NOT_FOUND', 'PEER_CONNECTION_FAILED', 'SUSPENDED', 'NODE_DESTROYED',
  'DUPLICATE_CONNECTION', 'SERVER_INCOMPATIBLE', 'SERVER_ERROR',
  'KEYPAIR_ALREADY_USED', 'ALREADY_LISTENING',
])

// The newest failed direct dial, for the relay:status readout, so a field report
// can say what actually happened instead of "it did not connect".
let lastFailure = null
// How many dials THIS device sent through the relay. hyperdht's own relaying
// counters only climb on the side that accepted, so the dialling phone reads 0.
let relayDials = 0
function lastDirectFailure () { return lastFailure }
function relayDialCount () { return relayDials }

/**
 * Wrap a HyperDHT so its outbound connect() is direct first, per remote key, and
 * relays a key after a direct dial to it failed.
 *
 *   useRelay - getter for the toggle, read live on every dial. It must return false
 *              until the stored pref has been read, so a device whose owner opted
 *              out can never dial through the relay before we know their choice.
 *              Defaults to "never relay".
 *   relayKey - overridable for TESTS ONLY, so a test can relay through its own node
 *              on a local testnet.
 *
 * Everything other than connect() passes straight through to the real dht, so the
 * server Hyperswarm created and the dht's events are untouched.
 */
function relayingDht (dht, { useRelay = () => false, relayKey = RELAY_PUBLIC_KEY } = {}) {
  const failed = new Set()
  // A failed punch is a fact about the network it happened on. After a network
  // change (mobile data to wifi, say) go direct first again, so a parent and child
  // that now share a wifi do not keep routing through the relay.
  if (typeof dht.on === 'function') dht.on('network-change', () => failed.clear())
  function connect (remotePublicKey, opts = {}) {
    const key = b4a.toString(remotePublicKey, 'hex')
    const relayThrough = relayThroughFor({
      force: failed.has(key),
      randomized: !!dht.randomized,
      useRelay: !!useRelay(),
      relayKey,
    })
    const viaRelay = !!(relayThrough || opts.relayThrough)
    if (viaRelay) relayDials++
    const socket = dht.connect(remotePublicKey, relayThrough ? { ...opts, relayThrough } : opts)
    let opened = false
    socket.on('open', () => { opened = true })
    socket.on('error', (err) => {
      // A connection that opened and later dropped found its path; only a dial
      // that never opened says anything about the route.
      if (opened || viaRelay) return
      const code = (err && err.code) || 'UNKNOWN'
      if (NOT_A_PATH_FAILURE.has(code)) return
      failed.add(key)
      lastFailure = { code, at: Date.now() }
    })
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

// Test-only: clear the module-level counters.
function _reset () { lastFailure = null; relayDials = 0 }

module.exports = {
  RELAY_PUBLIC_KEY,
  RELAY_PUBLIC_KEY_Z,
  RELAY_PREF_KEY,
  NOT_A_PATH_FAILURE,
  relayEnabledFromPref,
  relayThroughFor,
  relayingDht,
  lastDirectFailure,
  relayDialCount,
  _reset,
}
