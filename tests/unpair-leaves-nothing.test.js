// After unpairing, a parent's phone keeps the rules and a block entry, and nothing else
// about that child. Another child keeps everything. Checked against the real worklet
// (see helpers/worklet.js).

const fs = require('fs')
const path = require('path')
const { startWorklet, makePeer, until, sleep } = require('./helpers/worklet')

const GAME = 'com.game'
const DAY = 24 * 60 * 60 * 1000
const KEPT = /^(blocked|policyArchive):/

async function pair (parent, name) {
  const child = makePeer(name, 'child')
  const invite = await parent.call('invite:generate', [])
  parent.connect(child, [invite.swarmTopic])
  child.hello()
  expect(await until(async () => (await parent.pairedKeys()).includes(child.key))).toBe(true)
  return child
}

const rowsAbout = (db, child) => [...db.rows]
  .filter(([key, json]) => key.includes(child.key) || json.includes(child.key) || json.includes(child.name))
  .map(([key]) => key).sort()

// One of every record the parent stores about a child.
async function fillWithData (parent, child) {
  const now = Date.now()
  const today = new Date().toISOString().slice(0, 10)
  child.say('apps:sync', { apps: [{ packageName: GAME, appName: 'Game', iconBase64: 'AAAA' }] })
  expect(await until(async () => (await parent.call('policy:get', { childPublicKey: child.key })).apps[GAME])).toBeTruthy()
  child.say('usage:report', {
    timestamp: now,
    tzOffsetMinutes: 60,
    currentApp: 'Game',
    currentAppPackage: GAME,
    apps: [{ packageName: GAME, displayName: 'Game', secondsToday: 60 }],
    sessions: [{ packageName: GAME, displayName: 'Game', startedAt: now - 60000, endedAt: now, durationSeconds: 60 }],
    dailyTotals: [{ date: today, apps: [{ packageName: GAME, displayName: 'Game', secondsToday: 60 }] }],
  })
  child.say('time:request', { requestId: 'req-' + child.name, packageName: GAME, appName: 'Game', requestedAt: now })
  child.say('bypass:alert', { reason: 'force_stopped', detectedAt: now })
  expect(await until(() => rowsAbout(parent.db, child).some((k) => k.startsWith('alert:')))).toBe(true)
  const more = {
    policyAck: { version: 1 }, protection: { ok: true }, alertsSeen: { at: now }, usageExclusions: ['com.x'],
    leavePending: { effectiveAt: now + DAY, requestedAt: now, at: now }, leaveCancelPending: { at: now },
    ['removedApp:' + child.key + ':com.old']: { status: 'blocked' },
    ['override:' + child.key + ':' + now]: { childPublicKey: child.key, packageName: GAME, grantedAt: now, expiresAt: now + DAY },
    ['screentime:grant:' + child.key + ':' + now]: { childPublicKey: child.key, seconds: 60, grantedAt: now },
  }
  for (const [kind, value] of Object.entries(more)) await parent.db.put(kind.includes(':') ? kind : kind + ':' + child.key, value)
}

async function parentWithTwo () {
  const parent = await startWorklet('parent')
  const sam = await pair(parent, 'Sam')
  sam.name = 'Sam'
  const kim = await pair(parent, 'Kim')
  kim.name = 'Kim'
  await fillWithData(parent, sam)
  await fillWithData(parent, kim)
  return { parent, sam, kim }
}

const kinds = (keys) => [...new Set(keys.map((k) => k.split(':')[0]))].sort()
const ALL_KINDS = [
  'alert', 'alertsSeen', 'childZone', 'dailyTotals', 'icon', 'leaveCancelPending', 'leavePending',
  'override', 'peers', 'policy', 'policyAck', 'protection', 'removedApp', 'request',
  'screentime', 'sessions', 'usageExclusions', 'usageReport',
]

const fileOf = (parent) => fs.readFileSync(path.join(parent.dir, 'pearguard', 'core', 'rows.json'), 'utf8')
const erased = (parent, child) => until(async () => {
  if (parent.db.rows.has('eraseDeleted')) return false
  return rowsAbout(parent.db, child).every((k) => KEPT.test(k))
})

describe('unpairing one of two children', () => {
  test('leaves the rules and the block of that child, and all of the other', async () => {
    const { parent, sam, kim } = await parentWithTwo()
    expect(kinds(rowsAbout(parent.db, sam))).toEqual(expect.arrayContaining(ALL_KINDS))
    const before = rowsAbout(parent.db, kim).map((k) => [k, parent.db.rows.get(k)])

    await parent.call('child:unpair', { childPublicKey: sam.key })
    expect(await erased(parent, sam)).toBe(true)
    expect(kinds(rowsAbout(parent.db, sam))).toEqual(['blocked', 'policyArchive'])
    expect(rowsAbout(parent.db, kim).map((k) => [k, parent.db.rows.get(k)])).toEqual(before)
    // The storage file was rewritten without it.
    expect(fileOf(parent)).toContain(kim.key)
    expect(await parent.pairedKeys()).toEqual([kim.key])
  })

  test('the same when the child ended supervision itself, with one alert about it', async () => {
    const { parent, sam, kim } = await parentWithTwo()
    const before = rowsAbout(parent.db, kim).map((k) => [k, parent.db.rows.get(k)])
    sam.say('leave:committed', {})
    expect(await until(() => parent.events('child:left').length > 0)).toBe(true)
    expect(await until(() => !parent.db.rows.has('eraseDeleted'))).toBe(true)
    const left = rowsAbout(parent.db, sam)
    expect(kinds(left)).toEqual(['alert'])
    expect(left).toHaveLength(1)
    expect(JSON.parse(parent.db.rows.get(left[0])).type).toBe('leave_committed')
    expect(rowsAbout(parent.db, kim).map((k) => [k, parent.db.rows.get(k)])).toEqual(before)
  })

  test('what an older version left behind goes at the next start', async () => {
    const { parent, sam, kim } = await parentWithTwo()
    // As before: only the pairing and a few records were removed.
    for (const kind of ['peers', 'policy', 'protection', 'alertsSeen', 'leavePending']) await parent.db.del(kind + ':' + sam.key)
    await parent.db.put('blocked:' + sam.key, { childPublicKey: sam.key, blockedAt: 1 })
    await parent.db.close()
    const again = await startWorklet(null, parent.dir)
    expect(await erased(again, sam)).toBe(true)
    expect(kinds(rowsAbout(again.db, sam))).toEqual(['blocked'])
    expect(kinds(rowsAbout(again.db, kim))).toEqual(expect.arrayContaining(ALL_KINDS))
  })
})

describe('a rewrite of the storage that was cut short', () => {
  const folder = (parent, ext = '') => path.join(parent.dir, 'pearguard', 'core' + ext)

  test('between the two renames: the old folder is used again and the erase is finished', async () => {
    const { parent, sam, kim } = await parentWithTwo()
    for (const key of rowsAbout(parent.db, sam)) await parent.db.del(key)
    await parent.db.put('eraseDeleted', true)
    await parent.db.close()
    fs.renameSync(folder(parent), folder(parent, '.old'))
    fs.mkdirSync(folder(parent, '.new'))
    const again = await startWorklet(null, parent.dir)
    expect(again.key).toBe(parent.key)
    expect(await again.pairedKeys()).toEqual([kim.key])
    expect(await until(() => !again.db.rows.has('eraseDeleted'))).toBe(true)
    await sleep(50)
    expect(fs.existsSync(folder(again, '.old'))).toBe(false)
    expect(fs.existsSync(folder(again, '.new'))).toBe(false)
  })

  test('after them: the old folder is removed', async () => {
    const { parent } = await parentWithTwo()
    await parent.db.close()
    fs.cpSync(folder(parent), folder(parent, '.old'), { recursive: true })
    const again = await startWorklet(null, parent.dir)
    expect(again.key).toBe(parent.key)
    expect(fs.existsSync(folder(again, '.old'))).toBe(false)
  })
})

describe('a message that never ends', () => {
  test('closes the connection', async () => {
    const parent = await startWorklet('parent')
    const sam = await pair(parent, 'Sam')
    const chunk = Buffer.alloc(1024 * 1024, 'a')
    for (let i = 0; i < 32; i++) sam.conn.emit('data', chunk)
    expect(sam.conn.closed).toBe(false)
    sam.conn.emit('data', chunk)
    expect(sam.conn.closed).toBe(true)
  })
})
