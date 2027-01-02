// src/bare.js
//
// Bare worklet entry point. Runs inside the Bare runtime launched by BareKit.
// Do NOT use Node.js APIs (path, fs, etc.) — use bare-* equivalents.
// Communicates with the RN shell via BareKit.IPC (JSON-over-newline).

// Return YYYY-MM-DD in local time (not UTC) so session date keys
// match the user's calendar day regardless of timezone.
function localDateStr(ts) {
  const d = new Date(ts || Date.now())
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}

const Hyperbee   = require('hyperbee')
const Hypercore  = require('hypercore')
const Hyperswarm = require('hyperswarm')
const sodium     = require('sodium-native')
const b4a        = require('b4a')
const { generateKeypair, sign, verify } = require('./identity')
// `log` is silent unless the host enables it on init (see src/log.js). warn/error
// stay unconditional — those are the ones worth having in production.
const { log, setLogEnabled } = require('./log')
const { keepRemovedRules, recordProtection, getAppIcon, forgetChild, isLeftover, ERASE_DELETED, migrateIconsOut, createDispatch, lapseUndeliveredGrants, withPolicyLock, stripAppIcons, shouldAcceptRelayedPolicy, recordPolicyAck, handleAppDecision, handlePolicyUpdate, handleTimeExtend, handleTimeExtendGeneral, replayActiveGrants, replayPendingLeaveCancel, replayPendingParentRemovals, shouldAcceptLeaveScheduled, handleChildLeaveCancel, bonusSecondsForToday, handleIncomingAppInstalled, handleIncomingAppUninstalled, handleIncomingAppsSync, handleIncomingTimeRequest, handleRequestResolved, queueMessage, flushMessageQueue, mergeSessions, groupSessionsByLocalDate, pruneStaleKeys, dailyTotalsSignature, getExclusions, applyExclusionsToReport, resolveAppName, applyPolicyNamesToReport, isBlockClearedByFreshInvite, expireInvites, findOpenInvite, INVITE_TTL_MS } = require('./bare-dispatch')
const { describeBypassReason } = require('./bypass-reasons')
const { RELAY_PUBLIC_KEY, RELAY_PREF_KEY, relayEnabledFromPref, relayThroughFor, relayingDht, lastDirectFailure, relayDialCount } = require('./relay')
const { signMessage, verifyMessage } = require('./message')
const { createLineDecoder } = require('./line-decoder')

// Hyperswarm can swap a working connection for a dead one; see src/hyperswarmDupPatch.js.
require('./hyperswarmDupPatch').applyDupFix(Hyperswarm)

// ── State ─────────────────────────────────────────────────────────────────────

let db           = null   // Hyperbee (local persistence)
let core         = null   // Hypercore backing the Hyperbee
let swarm        = null   // Hyperswarm instance
let identity     = null   // { publicKey: Buffer, secretKey: Buffer }
let mode         = null   // 'parent' | 'child' | null
let dispatch     = null   // method dispatch function
let _initialized = false  // guard against re-running init on component remount
let _initPromise = null   // in-flight init promise (deduplicates concurrent init IPC)
let _childHeartbeatTimer = null
let _dataDir     = null   // Absolute data dir (set in init); used by storage breakdown/reclaim
let _rebuildBusy = null   // Promise while reclaim is running, null otherwise; gates handlers
let _inflightHandlers = 0 // Active handleDispatch + handlePeerMessage calls; reclaim waits for 0
let _dispatchCtx = null   // Captured ctx object so storage rebuild can swap db reference

// Blind-relay opt-out (see src/relay.js). Cached in memory because Hyperswarm calls
// relayThrough synchronously per dial and cannot await a Hyperbee read. Loaded from
// the pref on init and updated in place by pref:set, so a toggle applies to the very
// next connect attempt without restarting the swarm.
let _relayEnabled = true
// False until the stored pref has been read. The dht wrapper in joinTopic relays
// nothing before then, so an opt-out is never bypassed during startup.
let _relayPrefLoaded = false

// Peers map: hex(publicKey) → { publicKey: Buffer, displayName: string, conn: object }
const peers = new Map()

// Parent connections (child mode only) — Map<identityKeyHex, { conn, remoteKeyHex, displayName, topicHex }>
const parentPeers = new Map()

// Known peer identity keys that have been stored via db.put('peers:' + key).
// Used as a fallback in children:list when Hyperbee's createReadStream misses
// recently-written records due to B-tree snapshot timing.
const knownPeerKeys = new Set()

// Which new device got this device's own invite: topic -> its key. Two devices can
// answer one invite at the same moment, before either is stored; the first one here
// has it.
const inviteTakenBy = new Map()

// Messages only a parent may send. A parent device ignores them.
const PARENT_ONLY_MESSAGES = new Set(['unpair', 'parent:remove', 'time:extend', 'time:extendGeneral', 'request:denied', 'app:decision'])

// The largest message is a child's app list with its icons: about 3 MB for 500 apps, and up
// to 16 MB from versions that sent bigger icons.
const MAX_MESSAGE_BYTES = 32 * 1024 * 1024

// ── IPC helpers ───────────────────────────────────────────────────────────────

const send = (msg) => BareKit.IPC.write(Buffer.from(JSON.stringify(msg) + '\n'))

// Buffer raw bytes across chunk boundaries; decoding whole lines (never a partial
// chunk) keeps a multi-byte UTF-8 char split across chunks from being corrupted.
const _decodeIpc = createLineDecoder()

BareKit.IPC.on('data', chunk => {
  for (const line of _decodeIpc(chunk)) {
    if (!line.trim()) continue
    let msg
    try { msg = JSON.parse(line) } catch (e) {
      console.error('[bare] IPC parse error:', e.message)
      continue
    }
    if (msg.method === 'init') {
      // The host owns the debug decision (__DEV__ on RN, !app.isPackaged on
      // Electron). Absent flag => stay quiet, so a host that forgets to pass it
      // fails safe into production behaviour rather than shipping verbose logs.
      setLogEnabled(msg.debug === true)
      init(msg.dataDir).catch(e => console.error('[bare] init error:', e.message))
    } else {
      handleDispatch(msg.method, msg.args ?? [], msg.id)
    }
  }
})

async function handleDispatch (method, args, id) {
  if (!dispatch && _initPromise) {
    try { await _initPromise } catch (_e) {}
  }
  if (!dispatch) {
    send({ type: 'response', id, error: 'worklet not initialized' })
    return
  }
  if (_rebuildBusy) await _rebuildBusy
  _inflightHandlers++
  try {
    const result = await dispatch(method, args)
    send({ type: 'response', id, result })
  } catch (e) {
    console.error('[bare] dispatch error:', method, e.message)
    send({ type: 'response', id, error: e.message })
  } finally {
    _inflightHandlers--
  }
}

function startChildHeartbeatTimer () {
  if (_childHeartbeatTimer) return
  _childHeartbeatTimer = setInterval(() => {
    handleDispatch('heartbeat:send', {}, null).catch(e =>
      console.warn('[bare] scheduled heartbeat failed:', e.message)
    )
  }, 60 * 1000)
}

function stopChildHeartbeatTimer () {
  if (!_childHeartbeatTimer) return
  clearInterval(_childHeartbeatTimer)
  _childHeartbeatTimer = null
}

// ── Init ──────────────────────────────────────────────────────────────────────

async function init (dataDir) {
  // Idempotent: if already initialized, just re-emit 'ready' so the remounted
  // RN component can set dbReady=true without reopening the Hypercore.
  if (_initialized) {
    send({ type: 'event', event: 'ready', data: {
      publicKey: b4a.toString(identity.publicKey, 'hex'),
      mode,
      pairedKeys: [...knownPeerKeys],
    }})
    return
  }
  if (_initPromise) return _initPromise

  _initPromise = initInner(dataDir).finally(() => {
    if (!_initialized) _initPromise = null
  })
  return _initPromise
}

async function initInner (dataDir, attempt = 0) {
  // Open (or create) the local Hypercore + Hyperbee.
  // Retry up to 20 times on lock errors — Bare may restart before the previous
  // instance releases the Hypercore lock file.
  _dataDir = dataDir
  try {
    await finishSwap(dataDir)
    core = new Hypercore(dataDir + '/pearguard/core')
    await core.ready()
    await removeSwapFolders(dataDir)
  } catch (e) {
    if (e.message && e.message.includes('lock') && attempt < 20) {
      console.warn('[bare] init lock retry', attempt + 1, e.message)
      await new Promise(r => setTimeout(r, 1000))
      return initInner(dataDir, attempt + 1)
    }
    throw e
  }

  db = new Hyperbee(core, { keyEncoding: 'utf-8', valueEncoding: 'json' })
  await db.ready()

  // Load or generate identity
  const storedIdentity = await db.get('identity')
  if (storedIdentity) {
    identity = {
      publicKey: b4a.from(storedIdentity.value.publicKey, 'hex'),
      secretKey: b4a.from(storedIdentity.value.secretKey, 'hex'),
    }
  } else {
    identity = generateKeypair()
    await db.put('identity', {
      publicKey: b4a.toString(identity.publicKey, 'hex'),
      secretKey: b4a.toString(identity.secretKey, 'hex'),
      createdAt: Date.now(),
    })
  }

  // Load mode
  const storedMode = await db.get('mode')
  mode = storedMode ? storedMode.value : null

  // Parents upgraded from a version that kept icons inside policy:{child} move
  // them to icon: keys once (proposal 2026-10-08).
  if (mode === 'parent') {
    try {
      const moved = await migrateIconsOut(db)
      if (moved > 0) log('[bare] moved app icons out of', moved, 'child polic' + (moved === 1 ? 'y' : 'ies'))
    } catch (e) {
      console.warn('[bare] icon migration failed:', e.message)
    }
  }

  // Load the relay opt-out before the swarm can possibly be built, so the very first
  // dial already honours it.
  const storedRelayPref = await db.get('pref:' + RELAY_PREF_KEY).catch(() => null)
  _relayEnabled = relayEnabledFromPref(storedRelayPref ? storedRelayPref.value : undefined)
  _relayPrefLoaded = true

  // Build dispatch with live context
  // `swarm` is built lazily by the first joinTopic, which runs after this object
  // is created, so a plain `swarm` property would capture null forever and
  // swarm:reconnect (#147) and the swarm.leave calls on unpair would be no-ops.
  _dispatchCtx = { db, identity, get swarm () { return swarm }, peers, send, sign, verify, b4a, mode,
    joinTopic, sendToPeer, sendToAllParents, sodium, knownPeerKeys,
    onModeChange: (m) => {
      mode = m
      if (m === 'child') startChildHeartbeatTimer()
      else stopChildHeartbeatTimer()
    },
    getMode: () => mode,
    onLeaveDue: () => commitScheduledLeave(),
    onInviteOpened: () => scheduleInviteExpiry(),
    harness: !!globalThis.__PEARGUARD_HARNESS,
    resetParentConnection: (identityKey) => {
      if (identityKey) parentPeers.delete(identityKey)
      else parentPeers.clear()
    },
    storageBreakdown: () => storageBreakdown(),
    analyzeStorage: () => analyzeStorage(),
    rebuildLocalDb: (opts) => rebuildLocalDb(opts),
    eraseDeleted: () => eraseDeleted(),
    // Generic "a pref just changed" hook so bare-dispatch doesn't need to know which
    // prefs have live in-memory counterparts.
    onPrefChange: (key, value) => {
      if (key === RELAY_PREF_KEY) _relayEnabled = relayEnabledFromPref(value)
    },
    relayStatus: () => relayStatus(),
  }
  dispatch = createDispatch(_dispatchCtx)

  // Rejoin any persisted swarm topics so peers can reconnect after app restart.
  // Run all joins in parallel — each swarm.flush() blocks ~5s waiting for DHT
  // acknowledgement, so sequential joins multiply that delay by topic count.
  //
  // Prune orphaned topics first (#75): topics left behind after remove/unpair
  // inflate startup time by ~5s each. A topic is orphaned if no paired peer
  // references it. Only prune when there are paired peers — if there are none,
  // we may be mid-invite and shouldn't touch the topic.
  // Self-heal peer records missing swarmTopic by binding them to an orphan topic
  // (a topics:* entry not referenced by any other peer). This repairs state left
  // behind by previous pair cycles where the parent's peer record was written
  // without a swarmTopic because Hyperswarm delivered empty info.topics[] (#147).
  const peersMissingTopic = []
  const activePeerTopics = new Set()
  for await (const { key, value } of db.createReadStream({ gt: 'peers:', lt: 'peers:~' })) {
    if (value && value.publicKey) knownPeerKeys.add(value.publicKey)
    if (value && value.swarmTopic) activePeerTopics.add(value.swarmTopic)
    else if (value) peersMissingTopic.push({ key, value })
  }
  if (peersMissingTopic.length > 0) {
    const orphanTopics = []
    for await (const { value } of db.createReadStream({ gt: 'topics:', lt: 'topics:~' })) {
      if (value && value.topicHex && !activePeerTopics.has(value.topicHex)) {
        orphanTopics.push(value.topicHex)
      }
    }
    if (peersMissingTopic.length === 1 && orphanTopics.length === 1) {
      const healed = { ...peersMissingTopic[0].value, swarmTopic: orphanTopics[0] }
      await db.put(peersMissingTopic[0].key, healed).catch(() => {})
      activePeerTopics.add(orphanTopics[0])
      log('[bare] healed peer', peersMissingTopic[0].key, 'with topic', orphanTopics[0].slice(0, 8))
    } else if (orphanTopics.length > 1) {
      // Ambiguous (multiple orphan topics, e.g. install/pair cycles left leftovers):
      // we can't know which topic belongs to which peer. Drop the orphans and their
      // persisted records so we stop announcing on topics no peer uses. Affected peers
      // will need to re-pair — which is already the only known recovery path.
      console.warn('[bare] cannot auto-heal:', peersMissingTopic.length, 'peers missing topic,',
        orphanTopics.length, 'orphan topics — dropping orphans, re-pair required')
      for (const t of orphanTopics) {
        await db.del('topics:' + t).catch(() => {})
      }
    }
  }
  await closeExpiredInvites().catch((e) => console.warn('[bare] could not close old invites:', e.message))
  scheduleInviteExpiry()
  const topicHexSet = new Set()
  // Conservative prune: only drop an orphan topic if it was joined >7d ago (#147).
  // A topics:* entry not referenced by any peer can still belong to a live
  // pairing whose peer record was written without a swarmTopic; keeping recent
  // joins protects that pairing until explicit unpair.
  const PRUNE_ORPHAN_AFTER_MS = 7 * 24 * 60 * 60 * 1000
  const now = Date.now()
  for await (const { key, value } of db.createReadStream({ gt: 'topics:', lt: 'topics:~' })) {
    if (!value || !value.topicHex) continue
    const isOrphan = activePeerTopics.size > 0 && !activePeerTopics.has(value.topicHex)
    const joinedAt = typeof value.joinedAt === 'number' ? value.joinedAt : 0
    const ageMs = joinedAt > 0 ? now - joinedAt : Infinity
    if (isOrphan && ageMs >= PRUNE_ORPHAN_AFTER_MS) {
      log('[bare] pruning orphaned topic at startup:', value.topicHex.slice(0, 8))
      await db.del(key).catch(() => {})
    } else {
      if (isOrphan) {
        log('[bare] keeping recent orphan topic (joined <7d ago):', value.topicHex.slice(0, 8))
      }
      topicHexSet.add(value.topicHex)
    }
  }
  // Backfill: rejoin any peer's swarmTopic even if the topics:* record was
  // never persisted (older pairings predate topic persistence — #144).
  for (const t of activePeerTopics) topicHexSet.add(t)
  const topicHexes = [...topicHexSet]
  log('[bare] rejoining', topicHexes.length, 'topic(s) on startup (async)')
  // Fire-and-forget: swarm.flush() blocks ~5s per topic on DHT ack, which would
  // delay the 'ready' event (and therefore the UI) by that much. Peers reconnect
  // as soon as the joins complete in the background.
  Promise.all(topicHexes.map(t => joinTopic(t).catch(e => console.error('[bare] rejoin failed:', e.message))))

  // Clean up usage data older than its retention window. sessions/usageReport/
  // usage: keep 7 days (sessions back the per-day Daily-Summary list view);
  // dailyTotals: keep 30 days to cover the Trends 30-day view.
  async function cleanupOldUsageData() {
    const now = Date.now()
    const cutoff7 = new Date()
    cutoff7.setDate(cutoff7.getDate() - 7)
    const cutoff7Str = localDateStr(cutoff7)
    const cutoff7Ms = cutoff7.getTime()

    const cutoff30 = new Date()
    cutoff30.setDate(cutoff30.getDate() - 30)
    const cutoff30Str = localDateStr(cutoff30)

    for await (const { key } of db.createReadStream({ gt: 'sessions:', lt: 'sessions:~' })) {
      const parts = key.split(':')
      if (parts.length >= 3 && parts[2] < cutoff7Str) {
        await db.del(key)
      }
    }
    for await (const { key } of db.createReadStream({ gt: 'usageReport:', lt: 'usageReport:~' })) {
      const parts = key.split(':')
      if (parts.length >= 3) {
        const ts = parseInt(parts[2], 10)
        if (ts < cutoff7Ms) await db.del(key)
      }
    }
    for await (const { key } of db.createReadStream({ gt: 'usage:', lt: 'usage:~' })) {
      const parts = key.split(':')
      if (parts.length === 2) {
        const ts = parseInt(parts[1], 10)
        if (ts < cutoff7Ms) await db.del(key)
      }
    }
    for await (const { key } of db.createReadStream({ gt: 'dailyTotals:', lt: 'dailyTotals:~' })) {
      // key format: dailyTotals:{childPublicKey}:{YYYY-MM-DD}
      const parts = key.split(':')
      if (parts.length >= 3 && parts[2] < cutoff30Str) {
        await db.del(key)
      }
    }

    // Event/history keys below were previously pruned only lazily when the parent
    // opened a tab (alerts:list / requests:list / overrides:list), so a parent who
    // never opened those views accumulated them forever. Prune them here on the same
    // schedule, matching each view's own cutoff. Auto-reclaim only removes tombstones,
    // not live rows, so this time-based sweep is what actually bounds growth.

    // Bypass alerts (parent): key alert:{childPublicKey}:{ts}[:{pkg}], value.timestamp, or
    // value.receivedAt where the time is the child's. 7-day window (matches alerts:list).
    for await (const { key, value } of db.createReadStream({ gt: 'alert:', lt: 'alert:~' })) {
      if (value && (value.receivedAt || value.timestamp || 0) < cutoff7Ms) await db.del(key)
    }

    // Time requests: parent stores request:{requestId}, child stores req:{ts}:{pkg}; both carry requestedAt.
    // 7-day window (matches requests:list / alerts:list). The two ranges are disjoint ('request:' > 'req:~').
    for await (const { key, value } of db.createReadStream({ gt: 'request:', lt: 'request:~' })) {
      if (value && (value.requestedAt || 0) < cutoff7Ms) await db.del(key)
    }
    for await (const { key, value } of db.createReadStream({ gt: 'req:', lt: 'req:~' })) {
      if (value && (value.requestedAt || 0) < cutoff7Ms) await db.del(key)
    }

    // Override grants: only active ones are ever read (overrides:list / child:homeData skip expired),
    // so drop any that have already expired. Fall back to a 7-day grantedAt window if expiresAt is absent.
    for await (const { key, value } of db.createReadStream({ gt: 'override:', lt: 'override:~' })) {
      if (!value) continue
      if (typeof value.expiresAt === 'number') {
        if (value.expiresAt < now) await db.del(key)
      } else if ((value.grantedAt || 0) < cutoff7Ms) {
        await db.del(key)
      }
    }

    // Bypass events (child): key bypass:{detectedAt}, write-only after relay to the parent. 7-day window.
    for await (const { key, value } of db.createReadStream({ gt: 'bypass:', lt: 'bypass:~' })) {
      if (value && (value.detectedAt || 0) < cutoff7Ms) await db.del(key)
    }

    // General-time screen-time grants (parent): key screentime:grant:{child}:{grantedAt},
    // value.grantedAt. These are day-scoped (bonusSecondsForToday ignores non-today grants),
    // so a 7-day window is ample. Previously unpruned - the key sorts to 'other' in reclaim,
    // so only the destructive manual rebuild dropped it and every top-up left a permanent row.
    await pruneStaleKeys(db, 'screentime:grant:', 'grantedAt', cutoff7Ms)
    // Stale pairing intents (parent accepted a child-hosted invite that never completed):
    // key pendingChild:{childPublicKey}, value.ts. Cleared on a successful pair; this drops
    // leftovers from invites that were never accepted.
    await pruneStaleKeys(db, 'pendingChild:', 'ts', cutoff7Ms)
    await pruneStaleKeys(db, 'parentAdded:', 'addedAt', cutoff7Ms)
    await pruneStaleKeys(db, 'parentRemoved:', 'removedAt', cutoff7Ms)
    // Stop listening on an offline removed parent's old topic after 7 days (keep the block itself).
    if (mode === 'child') {
      const inUseTopics = new Set()
      for await (const { value } of db.createReadStream({ gt: 'peers:', lt: 'peers:~' })) {
        if (value && value.swarmTopic) inUseTopics.add(value.swarmTopic)
      }
      const staleBlocks = []
      for await (const { key, value } of db.createReadStream({ gt: 'blocked:', lt: 'blocked:~' })) {
        if (value && value.pendingDelivery && value.removalTopic && (value.blockedAt || 0) < cutoff7Ms) {
          staleBlocks.push({ key, value })
        }
      }
      for (const { key, value } of staleBlocks) {
        if (!inUseTopics.has(value.removalTopic)) {
          await db.del('topics:' + value.removalTopic).catch(() => {})
          if (swarm) {
            try { swarm.leave(b4a.from(value.removalTopic, 'hex')) } catch (_e) {}
          }
        }
        await db.put(key, { ...value, pendingDelivery: false, removalTopic: null }).catch(() => {})
      }
    }
  }

  // One-time migration: re-key sessions from UTC dates to local dates.
  // Previous versions used toISOString().slice(0,10) (UTC) for the date
  // portion of session keys. Re-derive the date from each session's startedAt
  // so the key matches the user's local calendar day.
  async function migrateSessionDatesToLocal() {
    const migrated = await db.get('_migration:sessionLocalDates').catch(() => null)
    if (migrated) return
    const toDelete = []
    const toWrite = new Map()
    for await (const { key, value } of db.createReadStream({ gt: 'sessions:', lt: 'sessions:~' })) {
      if (!Array.isArray(value) || value.length === 0) continue
      const parts = key.split(':')
      // key format: sessions:{childPublicKey}:{dateStr}:{timestamp}
      if (parts.length < 4) continue
      const childPk = parts[1]
      const oldDate = parts[2]
      const ts = parts[3]
      // Derive correct local date from first session's startedAt
      const firstSession = value[0]
      const correctDate = firstSession.startedAt ? localDateStr(new Date(firstSession.startedAt)) : oldDate
      if (correctDate !== oldDate) {
        const newKey = 'sessions:' + childPk + ':' + correctDate + ':' + ts
        const existing = toWrite.get(newKey) || []
        for (const s of value) existing.push(s)
        toWrite.set(newKey, existing)
        toDelete.push(key)
      }
    }
    for (const key of toDelete) await db.del(key)
    for (const [key, sessions] of toWrite) await db.put(key, sessions)
    await db.put('_migration:sessionLocalDates', { done: true, at: Date.now() })
    if (toDelete.length > 0) log('[bare] migrated', toDelete.length, 'session keys from UTC to local dates')
  }

  migrateSessionDatesToLocal().catch(e => console.error('[bare] session date migration error:', e))

  // Auto-reclaim when the Hypercore on-disk footprint exceeds AUTO_RECLAIM_THRESHOLD.
  // Hyperbee deletes leave tombstones in the append-only log, so scheduled cleanup
  // alone cannot shrink disk use; a full core rebuild is required.
  const AUTO_RECLAIM_THRESHOLD = 75 * 1024 * 1024
  async function maybeAutoReclaim () {
    // storageBreakdown/rebuildLocalDb resolve fs/path via reclaimFs/reclaimPath,
    // which fall back to Node's built-ins on the Electron desktop client (where
    // the bare-* modules throw because `Bare` is absent). So this runs on both
    // the Bare worklet and desktop; previously it was skipped on desktop and the
    // append-only Hyperbee log grew unbounded (multi-GB core/db).
    try {
      const { total } = await storageBreakdown()
      if (total < AUTO_RECLAIM_THRESHOLD) return
      log('[bare] auto-reclaim triggered: on-disk', total, 'bytes exceeds threshold')
      // keepAll: compact the append-only log but preserve all live keys. The
      // user-facing "Reclaim Storage" button is documented as destructive;
      // the automatic path must not silently drop usage reports or sessions.
      const result = await rebuildLocalDb({ keepAll: true })
      log('[bare] auto-reclaim freed', result.freed, 'bytes (kept', result.kept, 'dropped', result.dropped + ')')
      send({ type: 'event', event: 'storage:autoReclaimed', data: result })
    } catch (e) {
      console.error('[bare] auto-reclaim error:', e.message)
    }
  }

  async function runDailyMaintenance () {
    await cleanupOldUsageData().catch(e => console.error('[bare] cleanup error:', e))
  }

  // Cleanup runs daily (cutoff-based, so interval doesn't affect result).
  // Reclaim runs hourly so the 75 MB threshold is actually enforced between
  // daily ticks — with two paired children, parent can accrue hundreds of MB
  // per day from usage flushes.
  // Run cleanup before auto-reclaim at startup so they never race on closing db.
  runDailyMaintenance().then(() => eraseLeftovers()).then(() => maybeAutoReclaim())
  setInterval(runDailyMaintenance, 24 * 60 * 60 * 1000)
  setInterval(maybeAutoReclaim, 60 * 60 * 1000)

  // Child-only 60s heartbeat. Native worklet thread keeps ticking even when
  // the RN JS thread is suspended (backgrounded child). RN pushes fresh app
  // and usage data into bare via 'heartbeat:updateData'; this timer sends
  // from that cache so isOnline stays current and data refreshes whenever
  // RN is awake.
  if (mode === 'child') {
    startChildHeartbeatTimer()

    // Re-push today's general-time grant (#179) to native enforcement. Android
    // persists it in SharedPrefs, but the desktop controller holds it in memory,
    // so without this a restart would silently revoke time the parent granted.
    try {
      const bonusRaw = await db.get('screenTimeBonus').catch(() => null)
      const bonus = bonusRaw ? bonusRaw.value : null
      if (bonusSecondsForToday(bonus, Date.now()) > 0) {
        send({ method: 'native:setScreenTimeBonus', args: { date: bonus.date, seconds: bonus.seconds } })
      }
    } catch (e) {
      console.warn('[bare] screen-time bonus restore failed:', e.message)
    }
  }

  _initialized = true

  // Signal ready
  send({ type: 'event', event: 'ready', data: {
    publicKey: b4a.toString(identity.publicKey, 'hex'),
    mode,
    pairedKeys: [...knownPeerKeys],
  }})
}

// ── P2P / Hyperswarm ──────────────────────────────────────────────────────────

/**
 * Join a Hyperswarm topic. Called by the pairing flow (generateInvite / acceptInvite).
 * topic: 32-byte Buffer or hex string
 */
async function joinTopic (topicInput) {
  if (!swarm) {
    // relayThrough is a FUNCTION, not a static key, so the opt-out and the baked relay
    // key are read live on every dial (Hyperswarm calls it per connect attempt). It
    // returns null on the first attempt and only yields the relay key once Hyperswarm
    // has flagged this peer forceRelaying after a real hole-punch failure - so a
    // punchable peer is never relayed. With the toggle off it always returns null,
    // which is byte-for-byte the behaviour we had before the relay existed.
    swarm = new Hyperswarm({
      keyPair: identity,
      relayThrough: (force, s) => relayThroughFor({
        force,
        randomized: !!(s && s.dht && s.dht.randomized),
        useRelay: _relayEnabled,
        relayKey: RELAY_PUBLIC_KEY,
      }),
    })
    // Hyperswarm alone only relays a peer after three punch error codes, and keeps
    // dialling direct after every other failure (see relayingDht in src/relay.js).
    // Wrapping the dht makes any failed direct dial switch that peer to the relay.
    // The server Hyperswarm already created on the real dht is unaffected, which is
    // fine: only outbound dials pick a relay.
    swarm.dht = relayingDht(swarm.dht, { useRelay: () => _relayPrefLoaded && _relayEnabled })
    swarm.on('connection', onPeerConnection)
  }
  const topicBuf = typeof topicInput === 'string'
    ? b4a.from(topicInput, 'hex')
    : topicInput
  const topicHex = b4a.toString(topicBuf, 'hex')
  await swarm.join(topicBuf, { client: true, server: true })
  await swarm.flush()
  // Persist topic so we can rejoin on next app launch
  await db.put('topics:' + topicHex, { topicHex, joinedAt: Date.now() }).catch(() => {})
  send({ type: 'event', event: 'swarm:joined', data: { topic: topicHex } })
}

/** End invites past their time and stop listening on their topics. */
async function closeExpiredInvites () {
  for (const topicHex of await expireInvites(db, Date.now())) {
    log('[bare] invite ended, leaving topic', topicHex.slice(0, 8))
    if (swarm) {
      try { swarm.leave(b4a.from(topicHex, 'hex')) } catch (_e) {}
    }
  }
}

function scheduleInviteExpiry () {
  const timer = setTimeout(async () => {
    if (_rebuildBusy) await _rebuildBusy
    closeExpiredInvites().catch((e) => console.warn('[bare] could not close old invites:', e.message))
  }, INVITE_TTL_MS + 1000)
  if (timer.unref) timer.unref()
}

/**
 * The invite this device accepted from the peer, so its hello can say which invite
 * it is answering. Undefined when there is none.
 */
async function acceptedInviteFrom (peerKey) {
  const accepted = await db.get((mode === 'parent' ? 'pendingChild:' : 'pendingParent:') + peerKey).catch(() => null)
  return (accepted && accepted.value && accepted.value.swarmTopic) || undefined
}

/**
 * Snapshot of the relay's state, for the Settings -> Connection diagnostics.
 *
 * `relaying` comes from hyperdht's own counters (dht.stats.relaying, bumped in
 * lib/server.js). They climb only when the swarm actually escalated to the relay, so
 * successes > 0 is the relay demonstrably doing its job, and successes === 0 on a
 * working connection is the direct punch doing its job. Both are useful answers.
 */
function relayStatus () {
  const stats = swarm && swarm.dht && swarm.dht.stats && swarm.dht.stats.relaying
  return {
    enabled: _relayEnabled,
    configured: !!RELAY_PUBLIC_KEY,
    // True when this device's own NAT is double-randomized, i.e. it cannot punch at
    // all and relays from the first attempt rather than after a failure.
    randomized: !!(swarm && swarm.dht && swarm.dht.randomized),
    relaying: stats
      ? { attempts: stats.attempts || 0, successes: stats.successes || 0, aborts: stats.aborts || 0 }
      : null,
    // Dials this device sent through the relay. The `relaying` counters above only
    // climb on the side that accepted, so the dialling device reads 0 there.
    relayDials: relayDialCount(),
    // The newest direct dial that failed before opening, as { code, at }, or null.
    lastDirectFailure: lastDirectFailure(),
  }
}

/**
 * Called for each new Hyperswarm peer connection.
 */
async function onPeerConnection (conn, info) {
  const remoteKeyHex = b4a.toString(conn.remotePublicKey, 'hex')
  const connTopicHex = info.topics && info.topics[0]
    ? b4a.toString(info.topics[0], 'hex')
    : null

  // Per-connection byte buffer: decode only complete lines so a multi-byte UTF-8
  // char split across chunks can't corrupt a signed payload (and fail verify).
  const decodeConn = createLineDecoder(MAX_MESSAGE_BYTES)
  // Sequential message processing: use a promise chain so each message fully
  // completes (including DB writes) before the next one starts. Without this,
  // rapid messages (e.g. queued time:request followed by request:resolved
  // backfill) race and the second message can't find DB entries written by the
  // first (#122).
  let msgChain = Promise.resolve()
  conn.on('data', chunk => {
    let lines
    try {
      lines = decodeConn(chunk)
    } catch (e) {
      console.warn('[bare] closing connection from', remoteKeyHex.slice(0, 8) + ':', e.message)
      conn.destroy()
      return
    }
    for (const line of lines) {
      if (!line.trim()) continue
      try {
        const msg = JSON.parse(line)
        msgChain = msgChain.then(() => handlePeerMessage(msg, conn, remoteKeyHex)).catch(e => {
          console.error('[bare] peer message handler error:', e.message)
        })
      } catch (e) {
        console.error('[bare] peer message parse error:', e.message)
      }
    }
  })

  conn.on('error', e => {
    console.error('[bare] peer error:', e.message)
    // Remove from parentPeers only if this exact connection is still the active one.
    // Hyperswarm dedup creates two connections with the same remoteKeyHex; if the
    // surviving connection already updated parentPeers, we must not delete it (#122).
    if (mode === 'child') {
      for (const [ik, pp] of parentPeers) {
        if (pp.remoteKeyHex === remoteKeyHex && pp.conn === conn) {
          const survivingPeer = peers.get(remoteKeyHex)
          if (survivingPeer && survivingPeer.conn !== conn) {
            parentPeers.set(ik, { ...pp, conn: survivingPeer.conn })
          } else {
            console.warn('[bare] parent', ik.slice(0, 8), 'dropped from parentPeers: connection error with no replacement:', e.message)
            parentPeers.delete(ik)
          }
          break
        }
      }
    }
  })
  conn.on('close', () => {
    const currentPeer = peers.get(remoteKeyHex)
    if (currentPeer && currentPeer.conn === conn) {
      peers.delete(remoteKeyHex)
    }
    if (mode === 'child') {
      for (const [ik, pp] of parentPeers) {
        if (pp.remoteKeyHex === remoteKeyHex && pp.conn === conn) {
          const survivingPeer = peers.get(remoteKeyHex)
          if (survivingPeer && survivingPeer.conn !== conn) {
            parentPeers.set(ik, { ...pp, conn: survivingPeer.conn })
          } else {
            // Warn level on purpose: this is the state in which every
            // child-to-parent message queues, and it must be visible in logcat
            // on a release build when it happens in the field.
            console.warn('[bare] parent', ik.slice(0, 8), 'dropped from parentPeers: connection closed with no replacement')
            parentPeers.delete(ik)
          }
          break
        }
        if (pp.remoteKeyHex === remoteKeyHex && pp.conn !== conn) break
      }
    }
    send({ type: 'event', event: 'peer:disconnected', data: { remoteKey: remoteKeyHex } })
    // Parent: remember when this child was last connected, so the dashboard can
    // say "last seen 2h ago" instead of just a grey dot. lastSeen was otherwise
    // only set on hello, which is when the connection started, not when it
    // ended. One write per disconnect.
    if (mode === 'parent' && !(peers.get(remoteKeyHex) || {}).conn) {
      ;(async () => {
        if (_rebuildBusy) await _rebuildBusy
        // Matched on noiseKey: it usually equals the identity key the record is
        // stored under, but not after every re-pair.
        for await (const { key, value } of db.createReadStream({ gt: 'peers:', lt: 'peers:~' })) {
          if (value && value.noiseKey === remoteKeyHex) await db.put(key, { ...value, lastSeen: Date.now() })
        }
      })().catch((e) => console.warn('[bare] could not record lastSeen:', e.message))
    }
    // Signal Hyperswarm to expedite reconnection
    if (swarm) swarm.flush().catch(() => {})
  })

  // Store the connection for sending
  peers.set(remoteKeyHex, { conn, remoteKeyHex, displayName: null, topicHex: connTopicHex, info })
  send({ type: 'event', event: 'peer:connected', data: { remoteKey: remoteKeyHex } })

  // Child sends hello proactively on new connection — include real profile name + avatar
  if (mode === 'child') {
    const myIdentityHex = b4a.toString(identity.publicKey, 'hex')
    // A reclaim rebuild closes and swaps `core`/`db`; a read during that window
    // throws SESSION_CLOSED *synchronously* (so `.catch()` never attaches). Wait
    // out any in-flight rebuild and read defensively so a connection that lands
    // mid-swap doesn't surface as an unhandled rejection.
    if (_rebuildBusy) await _rebuildBusy
    // If a removed parent reconnects before it heard about its removal, tell it now
    // (parents wait for the child's hello, so without this they would stay silent).
    const blockedOnConn = await db.get('blocked:' + remoteKeyHex).catch(() => null)
    if (blockedOnConn) {
      const blockedAt = blockedOnConn.value?.blockedAt || 0
      const cleared = await isBlockClearedByFreshInvite(db, {
        peerIdentityKeyHex: remoteKeyHex,
        incomingTopic: connTopicHex,
        isChildHello: false,
        blockedAt,
      })
      if (!cleared) {
        try {
          const notice = signMessage({
            type: 'parent:removed',
            payload: {
              childPublicKey: myIdentityHex,
              parentKey: remoteKeyHex,
              displayName: blockedOnConn.value?.displayName || null,
              removedBy: blockedOnConn.value?.removedBy || null,
              removedByName: blockedOnConn.value?.removedByName || null,
              removedAt: blockedAt || Date.now(),
            },
          }, identity)
          conn.write(Buffer.from(JSON.stringify(notice) + '\n'))
        } catch (_e) {}
        if (blockedOnConn.value?.pendingDelivery && blockedOnConn.value?.removalTopic) {
          const remTopic = blockedOnConn.value.removalTopic
          let stillUsed = false
          for await (const { value } of db.createReadStream({ gt: 'peers:', lt: 'peers:~' })) {
            if (value && value.swarmTopic === remTopic) { stillUsed = true; break }
          }
          if (!stillUsed) {
            await db.del('topics:' + remTopic).catch(() => {})
            if (swarm) {
              try { swarm.leave(b4a.from(remTopic, 'hex')) } catch (_e) {}
            }
          }
          await db.put('blocked:' + remoteKeyHex, { ...blockedOnConn.value, pendingDelivery: false, removalTopic: null }).catch(() => {})
        }
        setTimeout(() => { try { conn.destroy() } catch (_e) {} }, 500)
        return
      }
    }
    // Say who we are only to a parent we have, or while an invite is open.
    if (!knownPeerKeys.has(remoteKeyHex) && !await mayAnswerInvite(remoteKeyHex)) return
    let profile = {}
    try {
      const profileRaw = await db.get('profile')
      if (profileRaw) profile = profileRaw.value
    } catch { profile = {} }
    const displayName = profile.displayName || 'Child Device'
    const avatarThumb = profile.avatar
      ? (profile.avatar.type === 'preset' ? 'preset:' + profile.avatar.id
        : profile.avatar.mime ? 'mime:' + profile.avatar.mime + ';' + (profile.avatar.base64 || profile.avatar.thumb64 || '')
        : profile.avatar.thumb64 || null)
      : null
    const hello = signMessage({
      type: 'hello',
      payload: { publicKey: myIdentityHex, displayName, avatarThumb, mode: 'child', invite: await acceptedInviteFrom(remoteKeyHex) },
    }, identity)
    // Mark the conn too: handleHello's reply block keys on conn._sentHello, and
    // without this the child answered the parent's hello with a second hello,
    // which the parent treated as a fresh reconnect (a second "paired with",
    // a second stored-policy push and a second relay).
    conn._sentHello = true
    const peerEntry = peers.get(remoteKeyHex)
    if (peerEntry) peerEntry.sentHello = true
    conn.write(Buffer.from(JSON.stringify(hello) + '\n'))
  }
}

/** Child: is there an open invite this unknown device could be answering? */
async function mayAnswerInvite (remoteKeyHex) {
  try {
    await closeExpiredInvites()
    if (await acceptedInviteFrom(remoteKeyHex)) return true
    for await (const { value } of db.createReadStream({ gt: 'pendingInviteTopic:', lt: 'pendingInviteTopic:~' })) {
      if (value) return true
    }
  } catch (e) {
    console.warn('[bare] could not check for an open invite:', e.message)
  }
  return false
}

/**
 * Handle an incoming signed message from a peer.
 * Verifies signature against known peer identity. Drops unknown/invalid messages.
 */
async function handlePeerMessage (msg, conn, remoteKeyHex) {
  if (_rebuildBusy) await _rebuildBusy
  _inflightHandlers++
  try {
    return await _handlePeerMessage(msg, conn, remoteKeyHex)
  } finally {
    _inflightHandlers--
  }
}

async function _handlePeerMessage (msg, conn, remoteKeyHex) {
  // Require the 'from' field to match the connection's remote key
  if (!msg.from || msg.from !== remoteKeyHex) {
    console.warn('[bare] dropped message: from mismatch')
    return
  }

  // Look up known peer — pairing handshake messages are handled before full verification
  const peer = peers.get(remoteKeyHex)
  if (!peer) {
    console.warn('[bare] dropped message: no peer entry for', remoteKeyHex.slice(0, 8), 'type:', msg.type)
    return
  }

  // For 'hello' messages (pairing handshake): we don't have the peer's pubkey yet —
  // but we DO know their Hyperswarm public key (NOISE key), which is different from their
  // Ed25519 identity key. We accept 'hello' only once and then store their identity key.
  if (msg.type === 'hello') {
    await handleHello(msg, conn, remoteKeyHex)
    return
  }

  // Verify signature against stored identity key.
  // Hyperbee's B-tree can return null from db.get shortly after db.put (eventual
  // consistency under concurrent reads/writes). Fall back to knownPeerKeys which
  // is updated synchronously on every db.put('peers:...') call.
  const storedPeer = await db.get('peers:' + msg.from).catch(() => null)
  if (!storedPeer && !knownPeerKeys.has(msg.from)) {
    console.warn('[bare] dropped message: unknown peer', msg.from.slice(0, 12))
    return
  }
  if (!verifyMessage(msg, msg.from)) {
    console.warn('[bare] dropped message: invalid signature from', msg.from.slice(0, 12))
    return
  }

  // Every message type this protocol sends carries an object payload. Guard here
  // so a malformed (or version-mismatched) peer sending a missing/non-object
  // payload is dropped cleanly with a warning, instead of throwing a TypeError
  // deep in a case (e.g. usage:report's msg.payload.childPublicKey) that the
  // per-message catch would swallow silently.
  if (msg.payload == null || typeof msg.payload !== 'object') {
    console.warn('[bare] dropped message: missing/invalid payload for', msg.type, 'from', msg.from.slice(0, 12))
    return
  }

  if (mode === 'parent' && PARENT_ONLY_MESSAGES.has(msg.type)) {
    console.warn('[bare] dropped message:', msg.type, 'is not for a parent, from', msg.from.slice(0, 12))
    return
  }

  // A paired parent is talking to us on a live connection, so it belongs in
  // parentPeers. The list was once seen empty for a whole session while the
  // parent kept pushing, and every relay and alert queued instead of sending.
  // The cause was never pinned down, so re-register here rather than wait for
  // a reconnect.
  if (mode === 'child' && storedPeer && !parentPeers.has(msg.from) &&
      !(await db.get('blocked:' + msg.from).catch(() => null))) {
    console.warn('[bare] parent', msg.from.slice(0, 8), 'missing from parentPeers while connected; re-registering on', msg.type)
    parentPeers.set(msg.from, {
      conn,
      remoteKeyHex,
      displayName: (storedPeer.value && storedPeer.value.displayName) || 'Parent',
      topicHex: peer.topicHex || null,
    })
    await flushPendingMessages(conn)
  }

  // Dispatch verified peer message by type
  switch (msg.type) {
    case 'leave:scheduled':
      // The child started its own countdown. Only a child says this, and only
      // about itself.
      if (mode === 'parent') {
        const effectiveAt = msg.payload && msg.payload.effectiveAt
        if (typeof effectiveAt === 'number') {
          const requestedAt = msg.payload.requestedAt || Date.now()
          const accept = await shouldAcceptLeaveScheduled(db, msg.from, requestedAt)
          if (!accept) {
            try { sendToPeer(remoteKeyHex, { type: 'leave:cancel', payload: {} }) } catch (_e) {}
            break
          }
          await db.put('leavePending:' + msg.from, { effectiveAt, requestedAt, at: Date.now() })
          const peerRec = await db.get('peers:' + msg.from).catch(() => null)
          const childDisplayName = peerRec?.value?.displayName || 'Your child'
          const nowMs = Date.now()
          await db.put('alert:' + msg.from + ':' + nowMs, {
            id: 'leave_scheduled:' + nowMs,
            type: 'leave_scheduled',
            timestamp: nowMs,
            appDisplayName: childDisplayName + ' asked to remove supervision',
            childPublicKey: msg.from,
            childDisplayName,
            effectiveAt,
          })
          send({ type: 'event', event: 'child:leaveScheduled', data: { childPublicKey: msg.from, childDisplayName, effectiveAt } })
        }
      }
      break

    case 'leave:cancelled':
      if (mode === 'parent') {
        await db.del('leavePending:' + msg.from).catch(() => {})
        await db.del('leaveCancelPending:' + msg.from).catch(() => {})
        send({ type: 'event', event: 'child:leaveCancelled', data: { childPublicKey: msg.from } })
      }
      break

    case 'leave:cancel':
      // A parent called off the leave this device scheduled.
      if (mode === 'child') {
        const cleared = await handleChildLeaveCancel(db, send)
        if (cleared) log('[bare] a parent cancelled the scheduled leave')
      }
      break

    case 'leave:committed':
      // The child freed itself. Drop our records for it, but do NOT write a
      // blocked: entry the way child:unpair does: this was not a removal, and
      // the family may well want to pair again. The child rotates its identity
      // anyway, so it comes back as a new peer.
      if (mode === 'parent') {
        const peerRec = await db.get('peers:' + msg.from).catch(() => null)
        const childDisplayName = peerRec?.value?.displayName || 'Your child'
        const nowMs = Date.now()
        knownPeerKeys.delete(msg.from)
        await forgetChild(db, msg.from)
        await db.put('alert:' + msg.from + ':' + nowMs, {
          id: 'leave_committed:' + nowMs,
          type: 'leave_committed',
          timestamp: nowMs,
          appDisplayName: childDisplayName + ' removed supervision',
          childPublicKey: msg.from,
          childDisplayName,
        })
        send({ type: 'event', event: 'child:left', data: { childPublicKey: msg.from, childDisplayName } })
        eraseDeleted()
      }
      break

    case 'policy:ack':
      if (mode === 'parent') {
        const acked = msg.payload && msg.payload.version
        if (await recordPolicyAck(db, msg.from, acked, Date.now())) {
          log('[bare] child', msg.from.slice(0, 8), 'confirmed policy v' + acked)
          send({ type: 'event', event: 'policy:acked', data: { childPublicKey: msg.from, version: acked } })
        }
      }
      break

    case 'policy:update':
      if (mode === 'parent') {
        // Parent receiving a relayed policy from the child — store under parent-mode key
        const cpk = msg.from
        if (msg.payload.childPublicKey) {
          msg.payload.childPublicKey = cpk
          // A child pushing its current policy at hello is also telling us what
          // it is enforcing, which is the only confirmation an older child ever
          // sends. Record it whether or not we take the policy itself.
          if (await recordPolicyAck(db, cpk, msg.payload.version, Date.now())) {
            send({ type: 'event', event: 'policy:acked', data: { childPublicKey: cpk, version: msg.payload.version } })
          }
          await withPolicyLock(cpk, async () => {
            const localRaw = await db.get('policy:' + cpk).catch(() => null)
            if (!shouldAcceptRelayedPolicy(localRaw && localRaw.value, msg.payload)) {
              log('[bare] parent ignored relayed policy for child', cpk.slice(0, 8), 'v' + msg.payload.version, 'not newer than local v' + (localRaw && localRaw.value ? localRaw.value.version : 'none'))
              return
            }
            // The relayed policy carries no icons; this parent's own stay in its
            // icon: keys, so nothing needs merging back in.
            await keepRemovedRules(db, cpk, localRaw && localRaw.value, msg.payload)
            await db.put('policy:' + cpk, msg.payload)
            send({ type: 'event', event: 'policy:updated', data: msg.payload })
            log('[bare] parent stored relayed policy for child', cpk.slice(0, 8), 'v' + msg.payload.version)
          })
        }
      } else {
        // msg.from is the parent's identity key, and the swarm keyPair is the
        // identity, so it doubles as the noise key sendToPeer wants.
        await handlePolicyUpdate(msg.payload, db, send, sendToAllParents, msg.from, sendToPeer)
      }
      break
    case 'time:extend':
      await handleTimeExtend(msg.payload, db, send, sendToAllParents)
      break
    case 'time:extendGeneral':
      await handleTimeExtendGeneral(msg.payload, db, send, sendToAllParents)
      break
    case 'request:denied': {
      // Parent denied an extra-time request — update the child-side req: entry and notify.
      const { requestId, packageName, appName } = msg.payload || {}
      // The parent's optional reason, shown under "Denied" in the child's list.
      const note = typeof msg.payload?.note === 'string' ? msg.payload.note.slice(0, 140) : ''
      if (requestId) {
        const existing = await db.get(requestId).catch(() => null)
        if (existing) {
          await db.put(requestId, { ...existing.value, status: 'denied', ...(note && { denyNote: note }) })
        }
      }
      // A request from the home screen has no app, only the 'general' sentinel.
      const label = packageName === 'general' ? 'more screen time' : (appName || packageName || 'the app')
      // notified: the native:showDecisionNotification below already posts it, and
      // the shell would otherwise post a second copy from this event. The desktop
      // shell only acts on the native call, so that one has to stay.
      send({ type: 'event', event: 'request:updated', data: { requestId, packageName, appName: label, status: 'denied', notified: true } })
      // Trigger native notification (same channel as approval decisions)
      send({ method: 'native:showDecisionNotification', args: { appName: label, decision: 'denied', ...(note && { note }) } })
      // Broadcast resolution to all parents so co-parent activity lists update (#122)
      sendToAllParents({ type: 'request:resolved', payload: { requestId, status: 'denied', packageName, appName, resolvedAt: Date.now() } })
      break
    }
    case 'app:decision':
      await handleAppDecision(msg.payload, db, send, sendToAllParents, msg.from, sendToPeer)
      break
    case 'request:resolved':
      log('[bare] received request:resolved from', msg.from?.slice(0, 8), 'id:', msg.payload?.requestId?.slice(0, 20), 'status:', msg.payload?.status)
      await handleRequestResolved(msg.payload, db, send, msg.from)
      break
    case 'requests:syncResolved': {
      // Parent is asking for resolved request statuses (#122 pull-based sync).
      log('[bare] received requests:syncResolved from', msg.from?.slice(0, 8))
      const resolvedCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000
      for await (const { value } of db.createReadStream({ gt: 'req:', lt: 'req:~' })) {
        if (!value || value.status === 'pending') continue
        if (value.requestedAt < resolvedCutoff) continue
        sendToPeer(remoteKeyHex, {
          type: 'request:resolved',
          payload: { requestId: value.id, status: value.status, packageName: value.packageName, appName: value.appName, resolvedAt: value.expiresAt || Date.now() },
        })
      }
      break
    }
    case 'app:installed':
      await handleIncomingAppInstalled(msg.payload, msg.from, db, send, sendToPeer)
      break
    case 'app:uninstalled':
      await handleIncomingAppUninstalled(msg.payload, msg.from, db, send)
      break
    case 'apps:sync':
      await handleIncomingAppsSync(msg.payload, msg.from, db, send, sendToPeer)
      break
    case 'time:request':
      await handleIncomingTimeRequest(msg.payload, msg.from, db, send)
      break
    case 'usage:report': {
      // The sender's key, which is also its identity key: the swarm uses that keypair.
      const childPublicKey = msg.from
      msg.payload.childPublicKey = childPublicKey
      // Overwrite a single "latest" key per child rather than timestamped keys.
      // Append-only Hypercore log still grows with every put, but the live-key
      // set stays O(1) per child so reclaim is aggressive and the B-tree stays flat.
      await db.put('usageReport:' + childPublicKey + ':latest', msg.payload)
      // Store today's full session list under a single overwriting key per
      // (child, date). Merge with any existing snapshot (dedup on
      // packageName+startedAt, keep longest duration) so a flush that arrives
      // with a short incoming array (e.g. Windows' drained buffer, or a
      // post-restart backfill) doesn't wipe earlier sessions.
      const incomingSessions = msg.payload.sessions || []
      const reportTs = msg.payload.timestamp || Date.now()
      // Remember the child's own clock offset, so every later read of this
      // child's days walks their calendar rather than ours. Older children send
      // neither field; those keep the previous behaviour of using our clock.
      const childOffset = typeof msg.payload.tzOffsetMinutes === 'number' ? msg.payload.tzOffsetMinutes : null
      if (childOffset !== null) {
        const knownZone = await db.get('childZone:' + childPublicKey).catch(() => null)
        if (!knownZone || knownZone.value?.offsetMinutes !== childOffset) {
          await db.put('childZone:' + childPublicKey, { offsetMinutes: childOffset, localDate: msg.payload.localDate || null, at: reportTs })
          log('[bare] child', childPublicKey.slice(0, 8), 'is at UTC' + (childOffset >= 0 ? '+' : '') + (childOffset / 60))
        }
      }
      // Bucket each session by its OWN startedAt local day rather than the single
      // flush timestamp, so a session begun before local midnight (or a flush that
      // arrives on the next day) is filed on the day it actually happened instead of
      // being lumped onto the flush day.
      if (incomingSessions.length > 0) {
        for (const [dateStr, daySessions] of groupSessionsByLocalDate(incomingSessions, reportTs, childOffset)) {
          const sessionKey = 'sessions:' + childPublicKey + ':' + dateStr + ':full'
          const existingRaw = await db.get(sessionKey).catch(() => null)
          const merged = mergeSessions(existingRaw?.value, daySessions)
          if (merged.length > 0) await db.put(sessionKey, merged)
        }
      }
      // dailyTotals comes as [{ date: 'YYYY-MM-DD', apps: [{ packageName, displayName, secondsToday }] }]
      // Each flush carries the full window so prior-day records get refreshed
      // (and any days the parent missed are backfilled). Older-than-window
      // entries are pruned by the periodic sweep, not here.
      //
      // Skip empty-apps payloads so a flush that hits before Android creates
      // today's INTERVAL_DAILY bucket can't clobber a previously-written
      // good row. Read paths fall back to sessions: when the row is missing
      // or empty, so absence yields the correct "use sessions" behaviour.
      const incomingDailyTotals = Array.isArray(msg.payload.dailyTotals) ? msg.payload.dailyTotals : []
      let dtWrote = 0
      let dtSkipped = 0
      for (const day of incomingDailyTotals) {
        if (!day || typeof day.date !== 'string' || !Array.isArray(day.apps)) continue
        if (day.apps.length === 0) continue
        // The child re-sends the full window every flush so missed days backfill,
        // but past-day totals are static. Skip the put when the day's content is
        // unchanged: a 30-day window written every ~15 min was ~2,880 redundant
        // Hypercore appends/day/child (the main driver of reclaim churn). Only
        // today's row actually changes between flushes.
        const dtKey = 'dailyTotals:' + childPublicKey + ':' + day.date
        const existingDt = await db.get(dtKey).catch(() => null)
        if (existingDt?.value && dailyTotalsSignature(existingDt.value.apps) === dailyTotalsSignature(day.apps)) {
          dtSkipped++
          continue
        }
        await db.put(dtKey, { date: day.date, apps: day.apps, updatedAt: reportTs })
        dtWrote++
      }
      if (dtWrote + dtSkipped > 0) log('[bare] dailyTotals:', dtWrote, 'written,', dtSkipped, 'unchanged for', childPublicKey.slice(0, 8))
      // Apply parent-local exclusions to the event payload so Dashboard and
      // Usage tab subscribers see hidden packages stripped and the recomputed
      // todayScreenTimeSeconds. Storage above keeps the unfiltered data so
      // toggling a package back on restores it instantly.
      const exclusions = await getExclusions(db, childPublicKey)
      // The policy is where the friendly app names live (apps:sync put them
      // there). Usage rows can name apps by slug, so resolve against it before
      // the payload reaches the UI, exactly as usage:getLatest does on read.
      const policyRaw = await db.get('policy:' + childPublicKey).catch(() => null)
      const policyApps = policyRaw?.value?.apps || {}
      const filteredPayload = applyPolicyNamesToReport(
        applyExclusionsToReport(msg.payload, exclusions),
        policyApps,
      )
      // Look up icon for the current foreground app from parent's policy store
      let currentAppIcon = null
      let currentAppPackage = filteredPayload.currentAppPackage
      let currentApp = filteredPayload.currentApp
      if (currentAppPackage && exclusions.has(currentAppPackage)) {
        currentAppPackage = null
        currentApp = null
      }
      if (currentAppPackage) {
        currentAppIcon = await getAppIcon(db, childPublicKey, currentAppPackage)
      }
      // Process piggybacked resolved requests so co-parents see status updates (#122).
      if (Array.isArray(msg.payload.resolvedRequests) && msg.payload.resolvedRequests.length > 0) {
        for (const rr of msg.payload.resolvedRequests) {
          await handleRequestResolved(rr, db, send, childPublicKey)
        }
      }
      send({ type: 'event', event: 'usage:report', data: { ...filteredPayload, childPublicKey, currentApp, currentAppPackage, currentAppIcon } })
      break
    }
    case 'heartbeat': {
      const childPublicKey = msg.from
      const peerRecord = await db.get('peers:' + childPublicKey).catch(() => null)
      const childDisplayName = peerRecord?.value?.displayName || 'Child'
      let currentAppIcon = null
      // The dashboard card renders currentApp verbatim, and the desktop child
      // sends whatever name its tracker has — a slug, once names are lost to a
      // restart. Resolve it here too, or the card reads "linux.firefox_esr".
      let currentApp = msg.payload.currentApp
      if (msg.payload.currentAppPackage) {
        const policyRaw = await db.get('policy:' + childPublicKey).catch(() => null)
        const policyApps = policyRaw?.value?.apps || {}
        const pkg = msg.payload.currentAppPackage
        currentAppIcon = await getAppIcon(db, childPublicKey, pkg)
        currentApp = resolveAppName(pkg, policyApps[pkg]?.appName, currentApp)
      }
      await recordProtection(db, childPublicKey, msg.payload.protection)
      send({ type: 'event', event: 'heartbeat:received', data: { ...msg.payload, childPublicKey, childDisplayName, currentApp, currentAppIcon } })
      break
    }
    case 'bypass:alert': {
      const childPublicKey = msg.from
      const { reason, detectedAt } = msg.payload
      const peerRecord = await db.get('peers:' + childPublicKey).catch(() => null)
      const childDisplayName = peerRecord?.value?.displayName || 'Child'
      // The Activity row used to be labelled from a hardcoded map of the five
      // Android reasons, so every desktop reason fell through to the raw string
      // and the parent read a literal "linux:extension-not-loaded". Worse, all
      // of them were typed 'bypass' — a red "Bypass Attempt" badge — including
      // the reasons that are PearGuard's own failure and not the child's doing.
      // describeBypassReason is the single source of truth for both the wording
      // and whether this is really tampering; the notification already used it.
      // The child names each alert by its detectedAt, so a copy we already
      // stored is a re-delivery (a reconnect replay), not a new event. Storing
      // it again is harmless, but emitting it would post a second notification.
      // _seenBypassAlerts covers two copies arriving at once on two
      // connections, before either has been stored.
      const alertKey = 'alert:' + childPublicKey + ':' + detectedAt
      if (_seenBypassAlerts.has(alertKey) || await db.get(alertKey).catch(() => null)) {
        log('[bare] ignoring duplicate bypass:alert', detectedAt, 'from', childPublicKey.slice(0, 12))
        break
      }
      _seenBypassAlerts.add(alertKey)
      const described = describeBypassReason(reason, childDisplayName)
      const alertEntry = {
        id: 'bypass:' + detectedAt,
        type: described.tamper ? 'bypass' : 'enforcement_off',
        timestamp: detectedAt,
        receivedAt: Date.now(),
        reason,
        appDisplayName: described.title,
        body: described.body,
        childPublicKey,
        childDisplayName,
      }
      await db.put(alertKey, alertEntry)
      send({ type: 'event', event: 'alert:bypass', data: alertEntry })
      break
    }
    case 'pin:override': {
      // Child used PIN to bypass a blocked app — store alert on parent so it shows
      // in the Alerts tab and the parent can monitor PIN usage.
      const childPublicKey = msg.from
      const { packageName, appName, grantedAt, expiresAt } = msg.payload
      const peerRecord = await db.get('peers:' + childPublicKey).catch(() => null)
      const childDisplayName = peerRecord?.value?.displayName || 'Your child'
      // The child re-sends every PIN use from the last 7 days on each
      // reconnect. A copy we already stored is a replay, not a new PIN use:
      // emitting it again posted a fresh notification every time the phones
      // reconnected, for days (#335). Same guard as case 'bypass:alert'.
      const alertKey = 'alert:' + childPublicKey + ':' + grantedAt
      if (_seenBypassAlerts.has(alertKey) || await db.get(alertKey).catch(() => null)) {
        log('[bare] ignoring duplicate pin:override', grantedAt, 'from', childPublicKey.slice(0, 12))
        break
      }
      _seenBypassAlerts.add(alertKey)
      const alertEntry = {
        id: 'pin_override:' + grantedAt,
        type: 'pin_override',
        timestamp: grantedAt,
        packageName,
        appDisplayName: appName || packageName,
        childPublicKey,
        childDisplayName,
        expiresAt,
      }
      await db.put(alertKey, alertEntry)
      // Store as override so parent's overrides:list shows it as active
      await db.put('override:' + childPublicKey + ':' + grantedAt, {
        packageName, appName: appName || packageName, childPublicKey,
        grantedAt, expiresAt, source: 'pin-verified',
      })
      send({ type: 'event', event: 'alert:pin_override', data: alertEntry })
      break
    }
    case 'parent:added': {
      // Another parent was added on the child's device. The child sends this again
      // on every reconnect for 7 days, so skip one we already have.
      if (mode !== 'parent') break
      const childPublicKey = msg.from
      const { addedAt } = msg.payload
      if (typeof addedAt !== 'number') break
      const alertKey = 'alert:' + childPublicKey + ':' + addedAt
      if (_seenBypassAlerts.has(alertKey) || await db.get(alertKey).catch(() => null)) break
      _seenBypassAlerts.add(alertKey)
      const peerRecord = await db.get('peers:' + childPublicKey).catch(() => null)
      const childDisplayName = peerRecord?.value?.displayName || 'Your child'
      const parentName = String(msg.payload.displayName || 'Someone').slice(0, 40)
      const alertEntry = {
        id: 'parent_added:' + addedAt,
        type: 'parent_added',
        timestamp: addedAt,
        receivedAt: Date.now(),
        appDisplayName: parentName + " was added as a parent on " + childDisplayName + "'s device",
        body: parentName + ' can now see and change everything there. Not agreed? Change your PIN and check the device.',
        childPublicKey,
        childDisplayName,
      }
      await db.put(alertKey, alertEntry)
      send({ type: 'event', event: 'alert:parent_added', data: alertEntry })
      break
    }
    case 'parents:sync': {
      // Child sends the current list of authorized parents for this child device.
      if (mode !== 'parent') break
      const childPublicKey = msg.from
      if (!Array.isArray(msg.payload.parents)) break
      const normalized = msg.payload.parents
        .filter((p) => p && typeof p.publicKey === 'string' && p.publicKey)
        .map((p) => ({
          publicKey: p.publicKey,
          displayName: String(p.displayName || 'Parent').slice(0, 60),
          pairedAt: typeof p.pairedAt === 'number' ? p.pairedAt : 0,
          isOnline: !!p.isOnline,
        }))
      await db.put('childParents:' + childPublicKey, { parents: normalized, updatedAt: Date.now() })
      // Clear any pending removals confirmed absent (or refused because only 1 parent remains).
      const presentKeys = new Set(normalized.map((p) => p.publicKey))
      const toClear = []
      for await (const { key, value } of db.createReadStream({
        gt: 'parentRemovePending:' + childPublicKey + ':',
        lt: 'parentRemovePending:' + childPublicKey + ':~',
      })) {
        if (!value || !presentKeys.has(value.targetParentKey) || normalized.length <= 1) {
          toClear.push(key)
        }
      }
      for (const key of toClear) await db.del(key).catch(() => {})
      send({ type: 'event', event: 'parents:updated', data: { childPublicKey, parents: normalized } })
      break
    }
    case 'parent:removed': {
      // A parent was removed from the child device.
      if (mode !== 'parent') break
      const childPublicKey = msg.from
      const myKey = b4a.toString(identity.publicKey, 'hex')
      const targetKey = typeof msg.payload.parentKey === 'string' ? msg.payload.parentKey : null
      if (!targetKey) break
      const removedAt = typeof msg.payload.removedAt === 'number' ? msg.payload.removedAt : Date.now()
      const actorName = String(msg.payload.removedByName || 'Another parent').slice(0, 40)
      const targetName = String(msg.payload.displayName || 'A parent').slice(0, 40)
      const peerRecord = await db.get('peers:' + childPublicKey).catch(() => null)
      const childDisplayName = (peerRecord && peerRecord.value && peerRecord.value.displayName) || 'Your child'

      if (targetKey === myKey) {
        // This parent was removed by another parent. Drop all child data without writing
        // blocked:{child}, matching leave:committed so a later re-pair works cleanly.
        const childTopic = peerRecord && peerRecord.value && peerRecord.value.swarmTopic
        knownPeerKeys.delete(childPublicKey)
        await forgetChild(db, childPublicKey)
        if (childTopic) {
          let topicStillUsed = false
          for await (const { value } of db.createReadStream({ gt: 'peers:', lt: 'peers:~' })) {
            if (value && value.swarmTopic === childTopic) { topicStillUsed = true; break }
          }
          if (!topicStillUsed) {
            await db.del('topics:' + childTopic).catch(() => {})
            if (swarm) {
              try { swarm.leave(b4a.from(childTopic, 'hex')) } catch (_e) {}
            }
          }
        }
        try { conn.destroy() } catch (_e) {}
        peers.delete(remoteKeyHex)
        const alertEntry = {
          id: 'parent_removed:' + removedAt,
          type: 'parent_removed',
          timestamp: removedAt,
          receivedAt: Date.now(),
          appDisplayName: actorName + ' removed you from ' + childDisplayName + "'s device",
          body: 'You no longer have access to ' + childDisplayName + "'s device. To monitor it again, pair again with a paired parent's PIN.",
          childPublicKey,
          childDisplayName,
        }
        await db.put('alert:' + childPublicKey + ':' + removedAt, alertEntry)
        send({ type: 'event', event: 'alert:parent_removed', data: alertEntry })
        send({ type: 'event', event: 'child:unpaired', data: { childPublicKey, reason: 'removed_by_parent', removedByName: actorName } })
        eraseDeleted()
        break
      }

      // Another parent was removed while this parent remains paired.
      await db.del('parentRemovePending:' + childPublicKey + ':' + targetKey).catch(() => {})
      const storedParents = await db.get('childParents:' + childPublicKey).catch(() => null)
      if (storedParents && storedParents.value && Array.isArray(storedParents.value.parents)) {
        const filtered = storedParents.value.parents.filter((p) => p.publicKey !== targetKey)
        if (filtered.length !== storedParents.value.parents.length) {
          await db.put('childParents:' + childPublicKey, { parents: filtered, updatedAt: Date.now() })
          send({ type: 'event', event: 'parents:updated', data: { childPublicKey, parents: filtered } })
        }
      }
      const alertKey = 'alert:' + childPublicKey + ':' + removedAt
      if (_seenBypassAlerts.has(alertKey) || await db.get(alertKey).catch(() => null)) break
      _seenBypassAlerts.add(alertKey)
      const isActor = msg.payload.removedBy === myKey
      const alertEntry = {
        id: 'parent_removed:' + removedAt,
        type: 'parent_removed',
        timestamp: removedAt,
        receivedAt: Date.now(),
        appDisplayName: (isActor ? 'You' : actorName) + ' removed ' + targetName + ' from ' + childDisplayName + "'s device",
        body: targetName + ' can no longer see or change rules there. If you shared a PIN, change yours now.',
        childPublicKey,
        childDisplayName,
        silent: isActor,
      }
      await db.put(alertKey, alertEntry)
      send({ type: 'event', event: 'alert:parent_removed', data: alertEntry })
      break
    }
    case 'parent:remove': {
      // A paired parent asked this child device to remove another paired parent.
      if (mode !== 'child') break
      const targetParentKey = typeof msg.payload.targetParentKey === 'string' ? msg.payload.targetParentKey : ''
      if (!targetParentKey) break
      let shouldErase = false
      await withPolicyLock('__child_parents__', async () => {
        const senderRec = await db.get('peers:' + msg.from).catch(() => null)
        const senderBlocked = await db.get('blocked:' + msg.from).catch(() => null)
        if (!senderRec || senderBlocked) {
          console.warn('[bare] parent:remove ignored: sender is not an active parent:', msg.from.slice(0, 8))
          return
        }
        if (targetParentKey === msg.from) {
          console.warn('[bare] parent:remove rejected: self-removal uses unpair:', msg.from.slice(0, 8))
          await sendParentsSyncTo(msg.from)
          return
        }
        const allParents = []
        for await (const { value } of db.createReadStream({ gt: 'peers:', lt: 'peers:~' })) {
          if (!value || !value.publicKey) continue
          if (await db.get('blocked:' + value.publicKey).catch(() => null)) continue
          allParents.push(value)
        }
        const targetRec = allParents.find((p) => p.publicKey === targetParentKey)
        if (!targetRec) {
          // Already removed (idempotent retry): send current list so the caller clears pending state.
          await sendParentsSyncTo(msg.from)
          return
        }
        const remaining = allParents.filter((p) => p.publicKey !== targetParentKey)
        if (remaining.length < 1) {
          console.warn('[bare] parent:remove rejected: cannot remove last parent')
          await sendParentsSyncTo(msg.from)
          return
        }

        const removedAt = Date.now()
        const removedByName = (senderRec.value && senderRec.value.displayName) || 'Another parent'
        const targetName = targetRec.displayName || 'Parent'

        // Block first so any rapid reconnect is rejected before teardown finishes.
        const targetTopic = targetRec.swarmTopic || null
        const targetTopicShared = !!(targetTopic && remaining.some((p) => p.swarmTopic === targetTopic))
        await db.put('blocked:' + targetParentKey, {
          parentKey: targetParentKey,
          displayName: targetName,
          blockedAt: removedAt,
          removedBy: msg.from,
          removedByName,
          pendingDelivery: false,
          removalTopic: null,
        })
        await db.del('peers:' + targetParentKey).catch(() => {})
        knownPeerKeys.delete(targetParentKey)
        await db.del('pendingParent:' + targetParentKey).catch(() => {})
        await db.del('appsSig:' + targetParentKey).catch(() => {})

        // Revoke target parent's PIN hash from policy.
        let policyToRelay = null
        const policyRaw = await db.get('policy').catch(() => null)
        if (policyRaw && policyRaw.value && policyRaw.value.pinHashes &&
            Object.prototype.hasOwnProperty.call(policyRaw.value.pinHashes, targetParentKey)) {
          const nextPinHashes = { ...policyRaw.value.pinHashes }
          delete nextPinHashes[targetParentKey]
          const updatedPolicy = {
            ...policyRaw.value,
            pinHashes: nextPinHashes,
            version: (policyRaw.value.version || 0) + 1,
          }
          await db.put('policy', updatedPolicy)
          send({ method: 'native:setPolicy', args: { json: JSON.stringify(updatedPolicy) } })
          send({ type: 'event', event: 'policy:updated', data: updatedPolicy })
          policyToRelay = stripAppIcons(updatedPolicy)
        }

        const myIdentityHex = b4a.toString(identity.publicKey, 'hex')
        const removedPayload = {
          childPublicKey: myIdentityHex,
          parentKey: targetParentKey,
          displayName: targetName,
          removedBy: msg.from,
          removedByName,
          removedAt,
        }
        await db.put('parentRemoved:' + removedAt + ':' + targetParentKey, removedPayload)

        // Notify and disconnect the removed parent if currently connected.
        const removedLine = Buffer.from(JSON.stringify(signMessage({ type: 'parent:removed', payload: removedPayload }, identity)) + '\n')
        const targetPeer = parentPeers.get(targetParentKey)
        parentPeers.delete(targetParentKey)
        let deliveredRemoval = false
        if (targetPeer && targetPeer.conn) {
          try { targetPeer.conn.write(removedLine); deliveredRemoval = true } catch (_e) {}
          peers.delete(targetPeer.remoteKeyHex)
          const targetConn = targetPeer.conn
          setTimeout(() => { try { targetConn.destroy() } catch (_e) {} }, 250)
        } else if (targetRec.noiseKey && peers.has(targetRec.noiseKey)) {
          const p = peers.get(targetRec.noiseKey)
          peers.delete(targetRec.noiseKey)
          if (p && p.conn) {
            try { p.conn.write(removedLine); deliveredRemoval = true } catch (_e) {}
            const targetConn = p.conn
            setTimeout(() => { try { targetConn.destroy() } catch (_e) {} }, 250)
          }
        }

        // Leave target's swarm topic immediately when delivered (and unshared).
        // If target was offline, keep listening for up to 7 days so its next reconnect
        // receives parent:removed and forgets this child, while blocked: rejects all else.
        if (targetTopic && !targetTopicShared) {
          if (deliveredRemoval) {
            await db.del('topics:' + targetTopic).catch(() => {})
            if (swarm) {
              try { swarm.leave(b4a.from(targetTopic, 'hex')) } catch (_e) {}
            }
          } else {
            await db.put('blocked:' + targetParentKey, {
              parentKey: targetParentKey,
              displayName: targetName,
              blockedAt: removedAt,
              removedBy: msg.from,
              removedByName,
              pendingDelivery: true,
              removalTopic: targetTopic,
            })
          }
        }

        // Notify all remaining connected parents of the policy update, removal and new parent list.
        if (policyToRelay) {
          const policyLine = Buffer.from(JSON.stringify(signMessage({ type: 'policy:update', payload: policyToRelay }, identity)) + '\n')
          for (const [, parent] of parentPeers) {
            try { parent.conn.write(policyLine) } catch (_e) {}
          }
        }
        for (const [, parent] of parentPeers) {
          try { parent.conn.write(removedLine) } catch (_e) {}
        }
        await syncParentsToAll()
        send({ type: 'event', event: 'parent:removed', data: { parentKey: targetParentKey, displayName: targetName } })
        await db.put(ERASE_DELETED, true)
        shouldErase = true
      })
      if (shouldErase) eraseDeleted()
      break
    }
    case 'pin:failure': {
      // Child repeatedly entered the wrong PIN and hit a lockout — store an alert
      // so it shows in the Activity tab and the parent knows they are guessing.
      const childPublicKey = msg.from
      const { packageName, appName, failedAt, failCount, lockoutMs } = msg.payload
      const peerRecord = await db.get('peers:' + childPublicKey).catch(() => null)
      const childDisplayName = peerRecord?.value?.displayName || 'Your child'
      const alertEntry = {
        id: 'pin_failure:' + failedAt,
        type: 'pin_failure',
        timestamp: failedAt,
        receivedAt: Date.now(),
        packageName: packageName || null,
        appDisplayName: appName || packageName || null,
        childPublicKey,
        childDisplayName,
        failCount: failCount || 0,
        lockoutMs: lockoutMs || 0,
      }
      await db.put('alert:' + childPublicKey + ':' + failedAt, alertEntry)
      send({ type: 'event', event: 'alert:pin_failure', data: alertEntry })
      break
    }
    case 'unpair': {
      // A parent has removed this child.
      if (mode !== 'child') break
      // Find which parent sent this by looking up the identity key for this noise key.
      // Fall back to msg.from when identityKey is unset: handleHello is the only place
      // that sets identityKey, and a blocked-peer rejection skips it. msg.from is already
      // verified to equal remoteKeyHex above, and in this app noise key == identity key.
      const senderPeer = peers.get(remoteKeyHex)
      const senderIdentityKey = senderPeer?.identityKey || msg.from

      await withPolicyLock('__child_parents__', async () => {
        // Remove this parent's peer record and topic
        if (senderIdentityKey) {
          const peerRecord = await db.get('peers:' + senderIdentityKey).catch(() => null)
          const parentTopic = peerRecord?.value?.swarmTopic
          await db.del('peers:' + senderIdentityKey).catch(() => {})
          knownPeerKeys.delete(senderIdentityKey)
          await db.del('pendingParent:' + senderIdentityKey).catch(() => {})
          // Forget which app list this parent had, so a re-pair starts from
          // nothing and gets the full catalogue again.
          await db.del('appsSig:' + senderIdentityKey).catch(() => {})
          parentPeers.delete(senderIdentityKey)

          // Leave this parent's swarm topic if no other parent uses it
          if (parentTopic) {
            let topicStillUsed = false
            for await (const { value } of db.createReadStream({ gt: 'peers:', lt: 'peers:~' })) {
              if (value && value.swarmTopic === parentTopic) { topicStillUsed = true; break }
            }
            if (!topicStillUsed) {
              await db.del('topics:' + parentTopic).catch(() => {})
              if (swarm) {
                try { swarm.leave(b4a.from(parentTopic, 'hex')) } catch (_e) {}
              }
            }
          }
        }

        // Close the connection from this parent
        try { conn.destroy() } catch (_e) {}
        peers.delete(remoteKeyHex)

        // Check if any parents remain
        const remainingParents = []
        for await (const { value } of db.createReadStream({ gt: 'peers:', lt: 'peers:~' })) {
          if (value) remainingParents.push(value)
        }

        if (remainingParents.length === 0) {
          await resetChildDevice()
        } else {
          // Still have other parent(s) - notify remaining parents and child UI
          await syncParentsToAll()
          send({ type: 'event', event: 'parent:removed', data: { parentKey: senderIdentityKey } })
        }
      })
      break
    }
    default:
      send({ type: 'event', event: 'peer:message', data: msg })
      break
  }
}

/**
 * Send a signed message to a connected peer.
 * @param {string} remoteKeyHex — the peer's Hyperswarm public key (hex)
 * @param {{ type: string, payload: object }} msg
 */
function sendToPeer (remoteKeyHex, msg) {
  const peer = peers.get(remoteKeyHex)
  if (!peer || !peer.conn) {
    throw new Error('peer not connected: ' + remoteKeyHex.slice(0, 12))
  }
  // Every policy push from the parent funnels through here (edits, settings,
  // PIN, lock, pause, new-app handling, the reconnect re-push), so this is the
  // one place that keeps app icons off the wire. The parent keeps them in its
  // own policy:{child} for the Apps tab.
  if (msg && msg.type === 'policy:update') msg = { ...msg, payload: stripAppIcons(msg.payload) }
  const signed = signMessage(msg, identity)
  peer.conn.write(Buffer.from(JSON.stringify(signed) + '\n'))
}

/**
 * Send a message to all connected parents.
 * - If any parent is connected: send immediately to each.
 * - If no parents connected (or all sends fail): queue for reconnect delivery.
 * Child mode only.
 * @param {{ type: string, payload: object }} message
 * @param {string} [excludeKey] — optional identity key to skip (e.g. the sender during policy relay)
 */
async function sendToAllParents (message, excludeKey) {
  if (parentPeers.size === 0) {
    log('[bare] sendToAllParents: no parents connected, queuing', message.type)
    await queueMessage(message, db)
    return
  }
  const signed = signMessage(message, identity)
  const payload = Buffer.from(JSON.stringify(signed) + '\n')
  let sentToAny = false
  for (const [ik, pp] of parentPeers) {
    if (excludeKey && ik === excludeKey) continue
    try {
      pp.conn.write(payload)
      log('[bare] sendToAllParents:', message.type, 'sent to parent', ik.slice(0, 8))
      sentToAny = true
    } catch (e) {
      console.warn('[bare] parent', ik.slice(0, 8), 'dropped from parentPeers: write failed:', e.message)
      parentPeers.delete(ik)
    }
  }
  if (!sentToAny) {
    log('[bare] sendToAllParents: no eligible recipients, queuing', message.type)
    await queueMessage(message, db)
  }
}

/**
 * Flush all queued messages to the parent connection and clear the queue.
 * @param {object} conn — the parent peer's connection stream
 */
// Flushes run one at a time. A parent that changes networks opens several
// connections at once, and each one's hello triggers a flush; run concurrently,
// every flush read the queue before any had deleted from it, so one queued
// bypass alert reached the parent three times as three notifications.
let _flushChain = Promise.resolve()

// Parent: bypass alert keys handled this session. See case 'bypass:alert'.
const _seenBypassAlerts = new Set()
function flushPendingMessages (conn) {
  const run = _flushChain.then(async () => {
    const count = await flushMessageQueue(db, (message) => {
      const signed = signMessage(message, identity)
      conn.write(Buffer.from(JSON.stringify(signed) + '\n'))
    })
    if (count > 0) {
      log('[bare] flushed', count, 'queued messages to parent')
    }
  })
  _flushChain = run.catch(() => {})
  return run
}

/**
 * Wipe this child device back to unpaired: every key gone, a fresh identity so a
 * re-pair is a genuinely new peer, and no swarm to reconnect on. Shared by the
 * last-parent unpair and by a leave the child scheduled for itself.
 */
async function resetChildDevice () {
  const allKeys = []
  for await (const { key } of db.createReadStream()) {
    allKeys.push(key)
  }
  for (const key of allKeys) await db.del(key).catch(() => {})
  // Rotate identity keypair so re-pairing with a fresh invite works.
  // Mutate in place so ctx.identity stays in sync.
  const newKeypair = generateKeypair()
  identity.publicKey = newKeypair.publicKey
  identity.secretKey = newKeypair.secretKey
  await db.put('identity', {
    publicKey:  b4a.toString(identity.publicKey, 'hex'),
    secretKey:  b4a.toString(identity.secretKey, 'hex'),
  })
  // Destroy swarm - no parents to reconnect to
  if (swarm) {
    try { await swarm.destroy() } catch (_e) {}
    swarm = null
  }
  stopChildHeartbeatTimer()
  mode = null
  peers.clear()
  parentPeers.clear()
  knownPeerKeys.clear()
  send({ type: 'event', event: 'child:reset', data: {} })
}

/**
 * The countdown on a child-scheduled leave has run out. Tell whichever parents
 * are listening BEFORE wiping, since afterwards there is nothing left to tell
 * them with, then free the device.
 */
async function commitScheduledLeave () {
  log('[bare] scheduled leave is due; freeing this device')
  try {
    await sendToAllParents({ type: 'leave:committed', payload: { at: Date.now() } })
  } catch (e) {
    console.warn('[bare] could not tell parents about the leave:', e.message)
  }
  await resetChildDevice()
}

async function handleHello (msg, conn, remoteKeyHex) {
  const { publicKey: peerIdentityKeyHex, displayName, avatarThumb } = msg.payload ?? {}
  if (!peerIdentityKeyHex || typeof peerIdentityKeyHex !== 'string') {
    console.warn('[bare] invalid hello: missing publicKey')
    return
  }

  // Verify signature using the declared identity key
  if (!verifyMessage(msg, peerIdentityKeyHex)) {
    console.warn('[bare] invalid hello: bad signature')
    return
  }

  // Children can share a topic too. Another child is never a parent of this one.
  if (mode === 'child' && msg.payload.mode === 'child') {
    if (await db.get('peers:' + peerIdentityKeyHex)) {
      console.warn('[bare] removing another child stored as a parent:', peerIdentityKeyHex.slice(0, 8))
      await db.del('peers:' + peerIdentityKeyHex)
      parentPeers.delete(peerIdentityKeyHex)
    }
    knownPeerKeys.delete(peerIdentityKeyHex)
    return
  }

  // An invite past its time must not pair anyone or lift a block.
  if (!knownPeerKeys.has(peerIdentityKeyHex)) await closeExpiredInvites()

  // Reject blocked peers (previously unpaired by parent).
  // Exception: if the hello arrives on a pendingInviteTopic, the parent has issued
  // a fresh invite and the block is obsolete — clear it and proceed. This unsticks
  // re-pair attempts when the original child:unpair never reached the child (e.g.
  // the connection dropped before the unpair flushed, so the child kept its old
  // identity and still matches the block).
  const blockedEntry = await db.get('blocked:' + peerIdentityKeyHex).catch(() => null)
  if (blockedEntry) {
    // Only a pending invite issued AFTER the block counts as "fresh". Without the
    // timestamp guard, a stale pendingInviteTopic from an earlier invite attempt
    // (e.g. the parent opened Add Child, pivoted to scanning the child's QR, and
    // never completed the host-side pair) would auto-clear every future block —
    // making unpair immediately self-reverse when the child reconnects.
    const blockedAt = blockedEntry.value?.blockedAt || 0
    const incomingTopic = (peers.get(remoteKeyHex) || {}).topicHex
    const inviteCode = typeof msg.payload?.invite === 'string' ? msg.payload.invite : undefined
    const isChildHello = msg.payload && msg.payload.mode === 'child'
    // Only clear the block on an invite demonstrably bound to THIS peer (its own
    // connection topic, declared invite code, pendingChild or pendingParent) - never on
    // "any newer pending invite", which let a blocked child steal an unrelated invite.
    const matchesFreshInvite = await isBlockClearedByFreshInvite(db, {
      peerIdentityKeyHex, incomingTopic, inviteCode, isChildHello, blockedAt,
    })
    if (matchesFreshInvite) {
      log('[bare] clearing obsolete block on fresh invite for peer:', peerIdentityKeyHex.slice(0, 8))
      await db.del('blocked:' + peerIdentityKeyHex).catch(() => {})
    } else {
      console.warn('[bare] rejected hello from blocked peer:', peerIdentityKeyHex.slice(0, 8))
      // Send 'parent:removed' to a blocked parent (never 'unpair', which could wipe
      // a pre-1.0.35 parent's identity) or 'unpair' to a blocked child, then destroy
      // the stream after a short flush window.
      try {
        const rejectionMsg = mode === 'child'
          ? {
              type: 'parent:removed',
              payload: {
                childPublicKey: b4a.toString(identity.publicKey, 'hex'),
                parentKey: peerIdentityKeyHex,
                displayName: blockedEntry.value?.displayName || null,
                removedBy: blockedEntry.value?.removedBy || null,
                removedByName: blockedEntry.value?.removedByName || null,
                removedAt: blockedEntry.value?.blockedAt || Date.now(),
              },
            }
          : { type: 'unpair', payload: {} }
        const signed = signMessage(rejectionMsg, identity)
        conn.write(Buffer.from(JSON.stringify(signed) + '\n'))
      } catch (_e) { /* connection may already be closing */ }
      setTimeout(() => { try { conn.destroy() } catch (_e) {} }, 500)
      return
    }
  }

  // Both parents share the child's swarm topic. Ignore hello from a fellow
  // parent before writing peers:*, knownPeerKeys or pendingInviteTopic:*.
  if (mode === 'parent' && msg.payload?.mode === 'parent') {
    log('[bare] ignoring hello from fellow parent:', peerIdentityKeyHex.slice(0, 12))
    return
  }

  // Store peer identity — preserve original pairedAt, update lastSeen
  const existingRecord = await db.get('peers:' + peerIdentityKeyHex).catch(() => null)

  // A device we do not know pairs only through an open invite. knownPeerKeys covers
  // a read that misses a record we do have.
  let usedInvite = null
  if (!existingRecord && !knownPeerKeys.has(peerIdentityKeyHex)) {
    const { info } = peers.get(remoteKeyHex) || {}
    usedInvite = await findOpenInvite(db, {
      mode,
      peerKey: peerIdentityKeyHex,
      topics: ((info && info.topics) || []).map((t) => b4a.toString(t, 'hex')),
      code: typeof msg.payload.invite === 'string' ? msg.payload.invite : undefined,
    })
    // No await between this check and the set below, so only one device gets it.
    if (usedInvite && usedInvite.own) {
      const takenBy = inviteTakenBy.get(usedInvite.topicHex)
      if (takenBy && takenBy !== peerIdentityKeyHex) usedInvite = null
      else inviteTakenBy.set(usedInvite.topicHex, peerIdentityKeyHex)
    }
    if (!usedInvite) {
      console.warn('[bare] refused to pair, no open invite for:', peerIdentityKeyHex.slice(0, 8))
      conn.destroy()
      return
    }
  }

  // If this is a new identity key (never seen before), clean up any stale Hyperbee
  // entry that previously claimed this noise key. This handles the case where a child
  // reinstalls / clears data and re-pairs with a fresh identity: the old peers:* entry
  // would otherwise persist and show as a duplicate in the children list (#74).
  if (!existingRecord) {
    for await (const { key, value } of db.createReadStream({ gt: 'peers:', lt: 'peers:~' })) {
      if (value && value.noiseKey === remoteKeyHex && value.publicKey !== peerIdentityKeyHex) {
        log('[bare] removing stale peer entry that claimed this noise key:', value.publicKey?.slice(0, 8))
        await db.del(key).catch(() => {})
        if (value.publicKey) knownPeerKeys.delete(value.publicKey)
      }
    }
  }

  const inMemoryPeer = peers.get(remoteKeyHex)
  // Resolve swarmTopic with fallbacks so the peer record always has it. Hyperswarm
  // can deliver a connection with empty info.topics[] (dedup / reconnect paths),
  // leaving inMemoryPeer.topicHex null; without a fallback the parent's peer record
  // gets written without swarmTopic and the topic is lost after app restart (#147).
  let resolvedTopic = usedInvite
    ? usedInvite.topicHex
    : inMemoryPeer && inMemoryPeer.topicHex
      ? inMemoryPeer.topicHex
      : (existingRecord && existingRecord.value && existingRecord.value.swarmTopic)
        || null
  if (!resolvedTopic) {
    if (msg.payload && msg.payload.mode === 'child') {
      // Parent receiving hello from a child. Prefer pendingChild (parent-accepted
      // child-hosted invite) since it's keyed by the specific child pubkey; fall
      // back to pendingInviteTopic (parent-hosted invite issuance).
      const pendingChild = await db.get('pendingChild:' + peerIdentityKeyHex).catch(() => null)
      if (pendingChild && pendingChild.value && pendingChild.value.swarmTopic) {
        resolvedTopic = pendingChild.value.swarmTopic
      } else {
        const pendingTopics = []
        for await (const { key, value } of db.createReadStream({ gt: 'pendingInviteTopic:', lt: 'pendingInviteTopic:~' })) {
          if (value && value.topicHex) pendingTopics.push({ key, ...value })
        }
        if (pendingTopics.length === 1) {
          resolvedTopic = pendingTopics[0].topicHex
        } else if (pendingTopics.length > 1) {
          pendingTopics.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
          resolvedTopic = pendingTopics[0].topicHex
        }
      }
    } else {
      // Child receiving hello from a parent. Prefer pendingParent (parent-hosted
      // invite accepted by child); fall back to pendingInviteTopic (child-hosted
      // invite published by this child — only one active topic expected).
      const pending = await db.get('pendingParent:' + peerIdentityKeyHex).catch(() => null)
      if (pending && pending.value && pending.value.swarmTopic) {
        resolvedTopic = pending.value.swarmTopic
      } else {
        const pendingTopics = []
        for await (const { key, value } of db.createReadStream({ gt: 'pendingInviteTopic:', lt: 'pendingInviteTopic:~' })) {
          if (value && value.topicHex) pendingTopics.push({ key, ...value })
        }
        if (pendingTopics.length === 1) {
          resolvedTopic = pendingTopics[0].topicHex
        } else if (pendingTopics.length > 1) {
          pendingTopics.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
          resolvedTopic = pendingTopics[0].topicHex
        }
      }
    }
  }
  const peerRecord = {
    ...(existingRecord ? existingRecord.value : {}),
    publicKey:   peerIdentityKeyHex,
    displayName: displayName ?? 'Unknown',
    avatarThumb: avatarThumb || (existingRecord ? existingRecord.value.avatarThumb : null) || null,
    pairedAt:    existingRecord ? existingRecord.value.pairedAt : Date.now(),
    lastSeen:    Date.now(),
    noiseKey:    remoteKeyHex,
    ...(resolvedTopic ? { swarmTopic: resolvedTopic } : {}),
  }
  await db.put('peers:' + peerIdentityKeyHex, peerRecord)
  knownPeerKeys.add(peerIdentityKeyHex)
  // An invite works once. Applies to both directions: parent-hosted invites (parent
  // clears on child hello) and child-hosted invites (child clears on parent hello).
  // After the record above, so a second connection from this device is not refused.
  if (resolvedTopic) {
    await db.del('pendingInviteTopic:' + resolvedTopic).catch(() => {})
  }

  // Re-check blocked status after writing - a concurrent child:unpair or parent:remove
  // could have written blocked: after our initial check above but before we stored the peer.
  const laterBlock = await db.get('blocked:' + peerIdentityKeyHex).catch(() => null)
  if (laterBlock) {
    console.warn('[bare] peer blocked during hello handshake, re-unpairing:', peerIdentityKeyHex.slice(0, 8))
    await db.del('peers:' + peerIdentityKeyHex).catch(() => {})
    knownPeerKeys.delete(peerIdentityKeyHex)
    try {
      const rejectionMsg = mode === 'child'
        ? {
            type: 'parent:removed',
            payload: {
              childPublicKey: b4a.toString(identity.publicKey, 'hex'),
              parentKey: peerIdentityKeyHex,
              displayName: laterBlock.value?.displayName || null,
              removedBy: laterBlock.value?.removedBy || null,
              removedByName: laterBlock.value?.removedByName || null,
              removedAt: laterBlock.value?.blockedAt || Date.now(),
            },
          }
        : { type: 'unpair', payload: {} }
      const signed = signMessage(rejectionMsg, identity)
      conn.write(Buffer.from(JSON.stringify(signed) + '\n'))
    } catch (_e) { /* connection may already be closing */ }
    return
  }

  // Evict any stale in-memory entry that already maps to this identity key
  // under a different noise key. This prevents duplicate "online" entries when
  // the parent restarts and establishes a new connection while an old connection
  // lingers in the peers map (#74).
  for (const [existingNoiseKey, existingPeer] of peers) {
    if (existingNoiseKey !== remoteKeyHex && existingPeer.identityKey === peerIdentityKeyHex) {
      log('[bare] evicting stale peer entry for', peerIdentityKeyHex.slice(0, 8), 'noise:', existingNoiseKey.slice(0, 8))
      peers.delete(existingNoiseKey)
      try { existingPeer.conn.destroy() } catch (_e) {}
    }
  }

  // Update the in-memory peers map with the identity key
  const peer = peers.get(remoteKeyHex)
  if (peer) {
    peer.identityKey = peerIdentityKeyHex
    peer.displayName = displayName ?? 'Unknown'
  }

  const isFirstPairing = !existingRecord
  log('[bare] paired with:', peerIdentityKeyHex.slice(0, 12), displayName, isFirstPairing ? '(new)' : '(reconnect)')
  send({ type: 'event', event: 'peer:paired', data: peerRecord })

  // Reply with our own hello BEFORE anything else goes down this connection. The
  // child registers a parent in parentPeers only when it processes the parent's
  // hello; the stored-policy push below used to go first, so the child received
  // and relayed it while it still believed no parent was connected (harness
  // scenario 09, and the phones on 2026-09-03).
  if (!conn._sentHello) {
    conn._sentHello = true
    if (peer) peer.sentHello = true
    const myIdentityHex = b4a.toString(identity.publicKey, 'hex')
    const profileRaw = await db.get('profile').catch(() => null)
    const myProfile = profileRaw ? profileRaw.value : {}
    const myDisplayName = myProfile.displayName || 'PearGuard Device'
    const myAvatarThumb = myProfile.avatar
      ? (myProfile.avatar.type === 'preset' ? 'preset:' + myProfile.avatar.id
        : myProfile.avatar.mime ? 'mime:' + myProfile.avatar.mime + ';' + (myProfile.avatar.base64 || myProfile.avatar.thumb64 || '')
        : myProfile.avatar.thumb64 || null)
      : null
    const hello = signMessage({
      type: 'hello',
      payload: { publicKey: myIdentityHex, displayName: myDisplayName, avatarThumb: myAvatarThumb, mode, invite: await acceptedInviteFrom(peerIdentityKeyHex) },
    }, identity)
    conn.write(Buffer.from(JSON.stringify(hello) + '\n'))
  }

  // If we're the child, check if this is our pending parent
  // Notify the parent UI that a child has connected
  if (mode === 'parent') {
    // Both parents share the child's swarm topic. Skip pairing if the incoming
    // peer is another parent - only pair with children.
    if (msg.payload?.mode === 'parent') {
      log('[bare] ignoring hello from fellow parent:', peerIdentityKeyHex.slice(0, 12))
      return
    }

    // Clear pendingChild record if this parent accepted a child-hosted invite.
    await db.del('pendingChild:' + peerIdentityKeyHex).catch(() => {})

    // Emit child:connected only for first-time pairings; child:reconnected for subsequent reconnects
    const eventName = isFirstPairing ? 'child:connected' : 'child:reconnected'
    send({ type: 'event', event: eventName, data: peerRecord })

    // Push the latest stored policy to the child so enforcement stays current
    const storedPolicy = await db.get('policy:' + peerIdentityKeyHex).catch(() => null)
    if (storedPolicy && storedPolicy.value) {
      try {
        sendToPeer(remoteKeyHex, { type: 'policy:update', payload: storedPolicy.value })
        log('[bare] sent stored policy to child:', peerIdentityKeyHex.slice(0, 12))
      } catch (e) {
        console.warn('[bare] could not send stored policy:', e.message)
      }
    }

    // Re-send a pending leave:cancel if the parent cancelled while the child
    // was offline or in a dead-socket window.
    try {
      const replayedCancel = await replayPendingLeaveCancel(db, peerIdentityKeyHex, sendToPeer, remoteKeyHex)
      if (replayedCancel) log('[bare] replayed leave:cancel to reconnecting child:', peerIdentityKeyHex.slice(0, 12))
    } catch (e) {
      console.warn('[bare] reconnect leave:cancel replay failed:', e.message)
    }

    // Re-send any pending co-parent removal requests if the child was offline.
    try {
      const replayedRemovals = await replayPendingParentRemovals(db, peerIdentityKeyHex, sendToPeer, remoteKeyHex)
      if (replayedRemovals > 0) log('[bare] replayed', replayedRemovals, 'parent:remove request(s) to reconnecting child:', peerIdentityKeyHex.slice(0, 12))
    } catch (e) {
      console.warn('[bare] reconnect parent:remove replay failed:', e.message)
    }

    // Re-send any active grants the child may have missed while offline. The
    // grant handlers (time:grant / time:grantGeneral) only sendToPeer at approval
    // time; if the child was offline the grant was stored parent-side but never
    // delivered and nothing replayed it, so the child got no time and its request
    // stayed pending. The child dedups by request status so an already-applied
    // grant is ignored (no double-credit).
    try {
      // Anything too old to deliver is cancelled first, with an alert, so the
      // replay below never springs stale time on the child.
      for (const alert of await lapseUndeliveredGrants(db, Date.now())) {
        send({ type: 'event', event: 'alert:grant_undelivered', data: alert })
      }
      const replayed = await replayActiveGrants(db, peerIdentityKeyHex, sendToPeer, remoteKeyHex, Date.now())
      if (replayed > 0) log('[bare] replayed', replayed, 'active grant(s) to reconnecting child:', peerIdentityKeyHex.slice(0, 12))
    } catch (e) {
      console.warn('[bare] reconnect grant replay failed:', e.message)
    }

    // Backfill notifications missed while the parent was force-stopped.
    // Scan for pending requests from this child that never had their notification
    // shown (notified: false). Re-emitting time:request:received causes index.tsx
    // to show the native notification and then call request:markNotified.
    if (!isFirstPairing) {
      try {
        const missed = []
        for await (const { value } of db.createReadStream({ gt: 'request:', lt: 'request:~' })) {
          if (value && value.childPublicKey === peerIdentityKeyHex &&
              value.status === 'pending' && value.notified === false) {
            missed.push(value)
          }
        }
        if (missed.length > 0) {
          log('[bare] backfilling', missed.length, 'unnotified request(s) for child:', peerIdentityKeyHex.slice(0, 12))
          for (const req of missed) {
            send({ type: 'event', event: 'time:request:received', data: req })
          }
        }
      } catch (e) {
        console.warn('[bare] reconnect backfill scan failed:', e.message)
      }
    }
  }

  // Send hello reply if we haven't already on THIS specific connection.
  // Track per-connection (not per-peer) because Hyperswarm dedup creates
  // multiple connections with the same remoteKeyHex. The peer entry in the
  // peers map gets overwritten, so sentHello on the peer entry is unreliable.
  // Using conn._sentHello ensures each connection gets exactly one reply (#122).
  if (mode === 'child') {
    const pendingParent = await db.get('pendingParent:' + peerIdentityKeyHex).catch(() => null)
    if (pendingParent) {
      await db.del('pendingParent:' + peerIdentityKeyHex).catch(() => {})
    }

    // Track this parent connection using the conn that delivered the hello message.
    // Hyperswarm dedup may have overwritten peers Map with a different conn; using
    // the hello conn guarantees we reference a known-working connection.
    const peerEntry = peers.get(remoteKeyHex)
    const topicHex = peerEntry ? peerEntry.topicHex : null
    if (peerEntry && peerEntry.conn !== conn) {
      peers.set(remoteKeyHex, { ...peerEntry, conn })
    }
    if (await db.get('blocked:' + peerIdentityKeyHex).catch(() => null)) {
      log('[bare] parent blocked before registration, skipping parentPeers:', peerIdentityKeyHex.slice(0, 8))
      try { conn.destroy() } catch (_e) {}
      return
    }
    parentPeers.set(peerIdentityKeyHex, {
      conn,
      remoteKeyHex,
      displayName: displayName ?? 'Parent',
      topicHex,
    })
    if (isFirstPairing) await announceNewParent(peerRecord)
    await syncParentsToAll()
    await flushPendingMessages(conn)

    // Push the child's current policy back up to this parent so a co-parent
    // that was offline during another parent's edits is brought current on
    // reconnect. Without this, sendToAllParents drops the relay (the absent
    // parent isn't in parentPeers at edit time) and the parent's local
    // policy:{childPK} stays stale (#multi-parent-sync).
    try {
      const currentPolicy = await db.get('policy').catch(() => null)
      if (currentPolicy && currentPolicy.value) {
        const signed = signMessage({ type: 'policy:update', payload: stripAppIcons(currentPolicy.value) }, identity)
        conn.write(Buffer.from(JSON.stringify(signed) + '\n'))
        log('[bare] pushed current policy to reconnecting parent', peerIdentityKeyHex.slice(0, 8), 'v' + currentPolicy.value.version)
      }
    } catch (e) {
      console.warn('[bare] could not push current policy to parent:', e.message)
    }

    // Re-send any pending time requests from the child's own Hyperbee.
    // If the parent was force-stopped while the TCP socket appeared alive, the
    // write succeeded locally but was never received — the message was NOT queued
    // in pendingMessages. Re-sending from req:* covers that gap.
    // The parent's handleIncomingTimeRequest deduplicates via request:requestId,
    // so re-sending a request the parent already has is safe (it becomes a no-op).
    try {
      const cutoff = Date.now() - 24 * 60 * 60 * 1000 // ignore requests older than 24 h
      let resent = 0
      for await (const { value } of db.createReadStream({ gt: 'req:', lt: 'req:~' })) {
        if (!value || value.status !== 'pending' || value.requestedAt < cutoff) continue
        const p2pPayload = {
          requestId: value.id,
          packageName: value.packageName,
          appName: value.appName,
          requestedAt: value.requestedAt,
          requestType: value.requestType,
        }
        // extra_time and general_time both carry a requested duration.
        if (value.requestType !== 'approval' && typeof value.extraSeconds === 'number') {
          p2pPayload.extraSeconds = value.extraSeconds
        }
        if (value.scope) p2pPayload.scope = value.scope
        const signed = signMessage({ type: 'time:request', payload: p2pPayload }, identity)
        conn.write(Buffer.from(JSON.stringify(signed) + '\n'))
        resent++
      }
      if (resent > 0) log('[bare] re-sent', resent, 'pending request(s) to parent on reconnect')
    } catch (e) {
      console.warn('[bare] pending request resend failed:', e.message)
    }

    // Backfill resolved requests so co-parents who were offline see updated statuses (#122).
    // Send all non-pending requests from the last 7 days.
    try {
      const resolvedCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000
      let backfilled = 0
      for await (const { value } of db.createReadStream({ gt: 'req:', lt: 'req:~' })) {
        if (!value || value.status === 'pending') continue
        if (value.requestedAt < resolvedCutoff) continue
        const resolved = signMessage({
          type: 'request:resolved',
          payload: { requestId: value.id, status: value.status, packageName: value.packageName, appName: value.appName, resolvedAt: value.expiresAt || Date.now() },
        }, identity)
        conn.write(Buffer.from(JSON.stringify(resolved) + '\n'))
        backfilled++
      }
      if (backfilled > 0) log('[bare] backfilled', backfilled, 'resolved request(s) to parent on reconnect')
    } catch (e) {
      console.warn('[bare] resolved request backfill failed:', e.message)
    }

    // Re-send the security events this parent may never have received.
    //
    // Everything else a child sends recovers on its own: requests are re-sent
    // just above, the app list and usage are re-gathered below. These two do
    // not, and they are the ones a parent most needs: a child writes them
    // locally and fires them at whatever parents it believes are connected. A
    // send into a socket whose peer has already gone does not throw (the same
    // property #247 stopped trusting), and the child takes around fifteen
    // seconds to notice a parent has vanished, so anything raised in that
    // window was simply gone.
    //
    // The parent files both under a key derived from the event's own timestamp,
    // so re-sending one it already has overwrites rather than duplicates. That
    // is what makes this safe to do unconditionally on every reconnect.
    try {
      const securityCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000
      let resentAlerts = 0
      for await (const { value } of db.createReadStream({ gt: 'bypass:', lt: 'bypass:~' })) {
        if (!value || !value.detectedAt || value.detectedAt < securityCutoff) continue
        const signed = signMessage({ type: 'bypass:alert', payload: { reason: value.reason, detectedAt: value.detectedAt } }, identity)
        conn.write(Buffer.from(JSON.stringify(signed) + '\n'))
        resentAlerts++
      }
      let resentPinUses = 0
      for await (const { value } of db.createReadStream({ gt: 'override:', lt: 'override:~' })) {
        // Only the child's own PIN uses. A parent-approved grant is the parent's
        // own action and it already knows.
        if (!value || value.source !== 'pin-verified') continue
        if (!value.grantedAt || value.grantedAt < securityCutoff) continue
        const signed = signMessage({
          type: 'pin:override',
          payload: { packageName: value.packageName, appName: value.appName, grantedAt: value.grantedAt, expiresAt: value.expiresAt },
        }, identity)
        conn.write(Buffer.from(JSON.stringify(signed) + '\n'))
        resentPinUses++
      }
      let resentParents = 0
      for await (const { value } of db.createReadStream({ gt: 'parentAdded:', lt: 'parentAdded:~' })) {
        // Not to the new parent itself, nor to one who joined later.
        if (!value || value.parentKey === peerIdentityKeyHex || value.addedAt < securityCutoff) continue
        if (value.addedAt < peerRecord.pairedAt) continue
        conn.write(Buffer.from(JSON.stringify(signMessage({ type: 'parent:added', payload: value }, identity)) + '\n'))
        resentParents++
      }
      let resentRemovals = 0
      for await (const { value } of db.createReadStream({ gt: 'parentRemoved:', lt: 'parentRemoved:~' })) {
        if (!value || !value.removedAt || value.removedAt < securityCutoff) continue
        if (value.removedAt < peerRecord.pairedAt) continue
        conn.write(Buffer.from(JSON.stringify(signMessage({ type: 'parent:removed', payload: value }, identity)) + '\n'))
        resentRemovals++
      }
      if (resentAlerts + resentPinUses + resentParents + resentRemovals > 0) {
        log('[bare] re-sent', resentAlerts, 'enforcement alert(s),', resentPinUses, 'PIN use(s),', resentParents, 'new parent alert(s) and', resentRemovals, 'parent removal alert(s) to parent on reconnect')
      }
    } catch (e) {
      console.warn('[bare] security event backfill failed:', e.message)
    }

    // Ask RN shell to scan installed apps and relay each as app:installed
    send({ type: 'event', event: 'apps:syncRequested', data: {} })
    // Ask RN shell to gather usage stats and send a fresh report to the parent
    send({ type: 'event', event: 'usageFlushRequested', data: {} })
  }
}

/**
 * Child: build the current non-blocked parent list and send parents:sync to connected parents.
 */
async function buildParentsList () {
  const list = []
  for await (const { value } of db.createReadStream({ gt: 'peers:', lt: 'peers:~' })) {
    if (!value || !value.publicKey) continue
    if (await db.get('blocked:' + value.publicKey).catch(() => null)) continue
    list.push({
      publicKey: value.publicKey,
      displayName: value.displayName || 'Parent',
      pairedAt: value.pairedAt || 0,
      isOnline: parentPeers.has(value.publicKey),
    })
  }
  list.sort((a, b) => (a.pairedAt || 0) - (b.pairedAt || 0))
  return list
}

async function syncParentsToAll () {
  if (mode !== 'child' || !identity) return
  const parents = await buildParentsList()
  const payload = { childPublicKey: b4a.toString(identity.publicKey, 'hex'), parents }
  const line = Buffer.from(JSON.stringify(signMessage({ type: 'parents:sync', payload }, identity)) + '\n')
  for (const [, parent] of parentPeers) {
    try { parent.conn.write(line) } catch (_e) {}
  }
}

async function sendParentsSyncTo (parentPublicKey) {
  if (mode !== 'child' || !identity) return
  const target = parentPeers.get(parentPublicKey)
  if (!target || !target.conn) return
  const parents = await buildParentsList()
  const payload = { childPublicKey: b4a.toString(identity.publicKey, 'hex'), parents }
  const line = Buffer.from(JSON.stringify(signMessage({ type: 'parents:sync', payload }, identity)) + '\n')
  try { target.conn.write(line) } catch (_e) {}
}

/**
 * Child: tell every other parent that a parent was added. Kept for 7 days and sent
 * again on reconnect (see handleHello), for a parent who is offline now.
 */
async function announceNewParent ({ publicKey, displayName }) {
  let hasOtherParent = false
  for await (const { value } of db.createReadStream({ gt: 'peers:', lt: 'peers:~' })) {
    if (value && value.publicKey !== publicKey) hasOtherParent = true
  }
  if (!hasOtherParent) return
  const added = { parentKey: publicKey, displayName, addedAt: Date.now() }
  await db.put('parentAdded:' + added.addedAt, added)
  const line = Buffer.from(JSON.stringify(signMessage({ type: 'parent:added', payload: added }, identity)) + '\n')
  for (const [key, parent] of parentPeers) {
    if (key === publicKey) continue
    try { parent.conn.write(line) } catch (_e) { /* sent again on reconnect */ }
  }
}

// ── Storage: breakdown, analyze, reclaim ──────────────────────────────────────
//
// Ported from PearCal (see p2p-wiki/wiki/concepts/hyperbee-bloat-and-reclaim.md).
// PearGuard is single-core (no Autobase) and no replication: the local Hyperbee
// is not shared via swarm, so closing/swapping `core` is safe without tearing
// down hyperswarm connections.

// Hyperbee keys that must survive a reclaim rebuild.
const MUST_KEEP_EXACT = new Set([
  'identity', 'mode', 'profile', 'parentSettings', 'policy',
  'settings:theme', 'donationReminderDismissed', 'pinLog', 'pendingMessages',
  'leaveScheduled', 'leaveAttempts', 'screenTimeBonus',
])
const MUST_KEEP_PREFIXES = [
  'peers:', 'topics:', 'policy:', 'blocked:', 'pendingParent:', 'pendingChild:',
  'pendingInviteTopic:', 'parentAdded:', 'parentRemoved:', 'childParents:', 'parentRemovePending:',
  'pref:', '_migration:', 'icon:', 'usageExclusions:', 'leavePending:', 'leaveCancelPending:',
  // Which zone each child's clock is in. Cheap, and losing it silently reverts
  // that child's history to being filed on the parent's calendar.
  'childZone:', 'policyAck:', 'appsSig:', 'policyArchive:',
  'removedApp:', 'protection:', 'alertsSeen:',
  // Messages waiting for a parent to come back. Dropping these on a rebuild
  // would silently lose a child's time requests and alerts.
  'pendingMsg:',
]
const WIPEABLE_PREFIXES = [
  'alert:', 'override:', 'usage:', 'usageReport:', 'bypass:', 'sessions:', 'dailyTotals:',
]

function classifyKey (k) {
  if (MUST_KEEP_EXACT.has(k)) return 'keep'
  for (const p of MUST_KEEP_PREFIXES) if (k.startsWith(p)) return 'keep'
  // Requests: keep only pending; drop resolved.
  if (k.startsWith('req:') || k.startsWith('request:')) return 'request'
  for (const p of WIPEABLE_PREFIXES) if (k.startsWith(p)) return 'wipe'
  return 'other'
}

// fs/path resolvers that work under both runtimes. On the Bare worklet (mobile)
// these resolve to bare-fs/bare-path; on the Electron desktop client the bare-*
// modules throw "Bare is not defined" at require time, so we fall back to Node's
// built-ins. Both expose a compatible promises API (stat/readdir/rm/rename).
let _fsMod = null
let _pathMod = null
// bare-pack (the mobile bundle builder) statically resolves every require(), and
// Node's built-in 'fs'/'path' don't exist in the Bare runtime, so a literal
// require('fs') breaks the bundle build. The Node fallback only ever runs under
// Electron (where bare-fs/bare-path throw at require time), so hide it behind an
// indirection whose argument the static traversal can't follow.
function nodeBuiltin (name) { return require(name) }
function reclaimFs () {
  if (_fsMod) return _fsMod
  try { _fsMod = require('bare-fs') } catch { _fsMod = nodeBuiltin('fs') }
  return _fsMod
}
function reclaimPath () {
  if (_pathMod) return _pathMod
  try { _pathMod = require('bare-path') } catch { _pathMod = nodeBuiltin('path') }
  return _pathMod
}

async function storageBreakdown () {
  const fs = reclaimFs()
  const path = reclaimPath()
  const root = _dataDir + '/pearguard/core'
  let total = 0
  const cats = {
    data: { size: 0, count: 0 },      // core blocks / oplog
    tree: { size: 0, count: 0 },      // hypercore tree
    bitfield: { size: 0, count: 0 },
    header: { size: 0, count: 0 },
    other: { size: 0, count: 0 },
  }
  const perDir = {}
  async function walk (dir, rel) {
    let entries
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }) }
    catch { return }
    for (const e of entries) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) { await walk(p, rel ? rel + '/' + e.name : e.name); continue }
      let size = 0
      try { size = (await fs.promises.stat(p)).size } catch { continue }
      total += size
      perDir[rel || '.'] = (perDir[rel || '.'] || 0) + size
      const n = e.name
      let cat = 'other'
      if (n === 'data' || n.startsWith('data.')) cat = 'data'
      else if (n === 'tree' || n.startsWith('tree.')) cat = 'tree'
      else if (n === 'bitfield' || n.startsWith('bitfield.')) cat = 'bitfield'
      else if (n === 'header' || n === 'oplog' || n === 'key' || n === 'signatures') cat = 'header'
      cats[cat].size += size
      cats[cat].count += 1
    }
  }
  await walk(root, '')
  return { total, cats, perDir, root }
}

async function analyzeStorage () {
  // Walk every live key and group by classification + prefix.
  // Byte estimate = key.length + JSON(value).length (rough, ignores b-tree nodes).
  const groups = { keep: 0, wipe: 0, request: 0, other: 0 }
  const byPrefix = {}
  let totalKeys = 0
  let estLiveBytes = 0
  let pendingRequests = 0
  let resolvedRequests = 0
  for await (const { key, value } of db.createReadStream()) {
    totalKeys++
    const cls = classifyKey(key)
    groups[cls] = (groups[cls] || 0) + 1
    // Derive a prefix bucket: take up to first ':' or whole key.
    const colonIdx = key.indexOf(':')
    const prefix = colonIdx === -1 ? key : key.slice(0, colonIdx + 1) + '*'
    let approx = key.length
    try { approx += JSON.stringify(value).length } catch {}
    byPrefix[prefix] = byPrefix[prefix] || { count: 0, bytes: 0, cls }
    byPrefix[prefix].count++
    byPrefix[prefix].bytes += approx
    estLiveBytes += approx
    if (cls === 'request') {
      if (value && value.status === 'pending') pendingRequests++
      else resolvedRequests++
    }
  }
  // On-disk footprint and reclaimable estimate.
  const { total: onDisk } = await storageBreakdown()
  // All historical versions are on disk; live keys are a small subset. Reclaim
  // estimate = onDisk - (estimated size of kept-key live values). This is an
  // upper bound because b-tree overhead for kept keys is also kept.
  const keepBytes = Object.entries(byPrefix)
    .filter(([, v]) => v.cls === 'keep')
    .reduce((a, [, v]) => a + v.bytes, 0)
    + Object.entries(byPrefix)
      .filter(([, v]) => v.cls === 'request')
      .reduce((a, [, v]) => a + v.bytes, 0) // pending requests are kept
  const reclaimableBytes = Math.max(0, onDisk - keepBytes)
  const pct = onDisk > 0 ? Math.round(100 * reclaimableBytes / onDisk) : 0
  return {
    onDisk,
    totalKeys,
    estLiveBytes,
    reclaimableBytes,
    pct,
    groups,
    pendingRequests,
    resolvedRequests,
    byPrefix,
  }
}

// Take what was deleted out of the storage file, in the background. When it fails, the
// next start does it (eraseLeftovers).
function eraseDeleted () {
  return rebuildLocalDb({ keepAll: true }).catch((e) => console.warn('[bare] erase failed:', e.message))
}

async function pairedChildKeys () {
  const paired = new Set(knownPeerKeys)
  for await (const { key } of db.createReadStream({ gt: 'peers:', lt: 'peers:~' })) paired.add(key.slice('peers:'.length))
  return paired
}

// At a parent's start: an erase that did not finish, and what versions before 1.0.35 left
// behind of a child that was unpaired.
async function eraseLeftovers () {
  if (mode !== 'parent') return
  try {
    if (await hasLeftovers()) await eraseDeleted()
  } catch (e) {
    console.warn('[bare] looking for leftovers failed:', e.message)
  }
}

async function hasLeftovers () {
  if (await db.get(ERASE_DELETED).catch(() => null)) return true
  const paired = await pairedChildKeys()
  for await (const { key, value } of db.createReadStream()) {
    if (isLeftover(key, value, paired)) return true
  }
  return false
}

// The swap below was cut off when there is no core but an old one. Its other folders are
// removed once the core is open, so only by the instance that holds its lock.
async function finishSwap (dataDir) {
  const fs = reclaimFs()
  const missing = async (dir) => !(await fs.promises.stat(dir).catch(() => null))
  const coreDir = dataDir + '/pearguard/core'
  if (!(await missing(coreDir)) || await missing(coreDir + '.old')) return
  // An earlier instance may still be in the middle of it.
  await new Promise((resolve) => setTimeout(resolve, 1000))
  if (await missing(coreDir)) await fs.promises.rename(coreDir + '.old', coreDir)
}

async function removeSwapFolders (dataDir) {
  const fs = reclaimFs()
  for (const ext of ['.old', '.new']) {
    await fs.promises.rm(dataDir + '/pearguard/core' + ext, { recursive: true, force: true }).catch(() => {})
  }
}

async function rebuildLocalDb (opts = {}) {
  if (_rebuildBusy) throw new Error('rebuild already running')
  if (!_dataDir) throw new Error('dataDir not set')
  let resolveBusy
  _rebuildBusy = new Promise(r => { resolveBusy = r })
  // When called from a dispatch handler (UI-triggered reclaim), that handler
  // already counts in _inflightHandlers — exclude it from the drain target.
  const selfInflight = opts.selfInflight || 0
  // Auto-reclaim passes keepAll=true so log compaction doesn't nuke
  // usageReport/sessions/alerts/etc. Only the user-facing Reclaim button
  // (which is documented as destructive) drops wipeable data.
  const keepAll = !!opts.keepAll
  // Wait for any in-flight handlers to finish their db writes before we
  // close the core; new handler entries are already blocked on _rebuildBusy.
  const drainStart = Date.now()
  while (_inflightHandlers > selfInflight) {
    if (Date.now() - drainStart > 10000) {
      console.warn('[bare] reclaim drain timeout with', _inflightHandlers, 'inflight; proceeding')
      break
    }
    await new Promise(r => setTimeout(r, 25))
  }
  const fs = reclaimFs()
  async function dirSize (dir) {
    let total = 0
    let entries
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }) }
    catch { return 0 }
    for (const e of entries) {
      const p = dir + '/' + e.name
      if (e.isDirectory()) total += await dirSize(p)
      else { try { total += (await fs.promises.stat(p)).size } catch {} }
    }
    return total
  }
  const coreDir = _dataDir + '/pearguard/core'
  const newDir  = _dataDir + '/pearguard/core.new'
  const bakDir  = _dataDir + '/pearguard/core.old'
  try {
    const before = await dirSize(coreDir)
    try { await fs.promises.rm(newDir, { recursive: true, force: true }) } catch {}
    try { await fs.promises.rm(bakDir, { recursive: true, force: true }) } catch {}

    const newCore = new Hypercore(newDir)
    let newDb = null
    let kept = 0
    let dropped = 0
    try {
      await newCore.ready()
      newDb = new Hyperbee(newCore, { keyEncoding: 'utf-8', valueEncoding: 'json' })
      await newDb.ready()

      const paired = mode === 'parent' ? await pairedChildKeys() : null
      for await (const entry of db.createReadStream()) {
        if (entry.key === ERASE_DELETED || (paired && isLeftover(entry.key, entry.value, paired))) {
          dropped++
          continue
        }
        if (keepAll) {
          await newDb.put(entry.key, entry.value)
          kept++
          continue
        }
        const cls = classifyKey(entry.key)
        if (cls === 'keep') {
          await newDb.put(entry.key, entry.value)
          kept++
        } else if (cls === 'request') {
          if (entry.value && entry.value.status === 'pending') {
            await newDb.put(entry.key, entry.value)
            kept++
          } else {
            dropped++
          }
        } else {
          // wipe or other — drop
          dropped++
        }
      }
    } catch (copyErr) {
      if (newDb) await newDb.close().catch(() => {})
      await newCore.close().catch(() => {})
      throw copyErr
    }

    await newDb.close()
    await newCore.close()
    await db.close()
    await core.close()

    // Atomic swap with rollback if rename or reopen fails.
    let movedOld = false
    try {
      await fs.promises.rename(coreDir, bakDir)
      movedOld = true
      await fs.promises.rename(newDir, coreDir)

      core = new Hypercore(coreDir)
      await core.ready()
      db = new Hyperbee(core, { keyEncoding: 'utf-8', valueEncoding: 'json' })
      await db.ready()
      // Rewire dispatch ctx so subsequent calls use the new db.
      if (_dispatchCtx) _dispatchCtx.db = db
    } catch (swapErr) {
      try {
        if (movedOld) {
          await fs.promises.rm(coreDir, { recursive: true, force: true }).catch(() => {})
          await fs.promises.rename(bakDir, coreDir)
        }
        core = new Hypercore(coreDir)
        await core.ready()
        db = new Hyperbee(core, { keyEncoding: 'utf-8', valueEncoding: 'json' })
        await db.ready()
        if (_dispatchCtx) _dispatchCtx.db = db
      } catch (_rbErr) {}
      throw swapErr
    }

    try { await fs.promises.rm(bakDir, { recursive: true, force: true }) } catch {}

    const after = await dirSize(coreDir)
    return { before, after, freed: Math.max(0, before - after), kept, dropped }
  } finally {
    const done = resolveBusy
    _rebuildBusy = null
    done()
  }
}

// iPhones: go to sleep with the app, so iOS does not end it (iosSleep.js).
if (typeof Bare !== 'undefined' && Bare.platform === 'ios') require('./iosSleep').sleepWithApp(Bare, () => swarm)

// Signal that bare.js has loaded (before init is called)
send({ type: 'event', event: 'bareReady', data: {} })