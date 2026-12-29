// Rules and alerts that must outlive an uninstall, a reload or a second alert, checked
// against the real worklet on both sides (see helpers/worklet.js).

const { buildInviteLink } = require('../src/invite')
const { startWorklet, makePeer, until, realNow, MINUTE } = require('./helpers/worklet')

const TOPIC = 'b'.repeat(64)
const GAME = 'com.game'
const RULE = { status: 'blocked', appName: 'Game', dailyLimitSeconds: 1800, addedAt: 1 }

async function childWithMom (apps, settings = {}) {
  const child = await startWorklet('child')
  const mom = makePeer('Mom', 'parent')
  await child.call('acceptInvite', [buildInviteLink({ parentPublicKey: mom.key, swarmTopic: TOPIC, role: 'p' })])
  child.connect(mom, [TOPIC])
  mom.hello()
  expect(await until(async () => (await child.pairedKeys()).includes(mom.key))).toBe(true)
  mom.say('policy:update', { childPublicKey: child.key, version: 5, apps, settings })
  expect(await until(() => mom.received('policy:ack').length > 0)).toBe(true)
  return { child, mom }
}

async function parentWithSam () {
  const parent = await startWorklet('parent')
  const sam = makePeer('Sam', 'child')
  const invite = await parent.call('invite:generate', [])
  parent.connect(sam, [invite.swarmTopic])
  sam.hello()
  expect(await until(async () => (await parent.pairedKeys()).includes(sam.key))).toBe(true)
  const card = async () => (await parent.call('children:list', {})).find((c) => c.publicKey === sam.key)
  const rules = async () => (await parent.call('policy:get', { childPublicKey: sam.key })).apps
  return { parent, sam, card, rules }
}

const enforced = (child) => JSON.parse(child.out.filter((m) => m.method === 'native:setPolicy').pop().args.json)
const alertsSentTo = (peer) => peer.received('bypass:alert').map((m) => m.payload.reason)

describe('the child keeps the rule of an app that was removed', () => {
  for (const autoApproveNewApps of [true, false]) {
    test('and uses it when the app is back, with automatic approval ' + (autoApproveNewApps ? 'on' : 'off'), async () => {
      const { child } = await childWithMom({ [GAME]: RULE, 'com.a': { status: 'allowed' } }, { autoApproveNewApps })
      const others = [{ packageName: 'com.a', appName: 'A' }]
      await child.call('apps:sync', { apps: others, installedAll: ['com.a'] })
      expect(enforced(child).apps[GAME]).toBeUndefined()
      await child.call('apps:sync', { apps: [...others, { packageName: GAME, appName: 'Game' }], installedAll: ['com.a', GAME] })
      expect(enforced(child).apps[GAME]).toEqual(RULE)
      // The single-app messages, as the PC sends them.
      await child.call('app:uninstalled', { packageName: GAME })
      expect(enforced(child).apps[GAME]).toBeUndefined()
      expect(await child.call('app:installed', { packageName: GAME, appName: 'Game' })).toEqual({ status: 'blocked' })
      expect(enforced(child).apps[GAME]).toEqual(RULE)
    })
  }

  test('an app it never knew still waits for approval', async () => {
    const { child } = await childWithMom({ 'com.a': { status: 'allowed' } })
    expect(await child.call('app:installed', { packageName: GAME, appName: 'Game' })).toEqual({ status: 'pending' })
  })
})

describe('the parent keeps the rule of an app that was removed', () => {
  const back = {
    'in a list of apps': (sam) => sam.say('apps:sync', { apps: [{ packageName: GAME, appName: 'Game' }] }),
    'on its own': (sam) => sam.say('app:installed', { packageName: GAME, appName: 'Game' }),
  }
  for (const [how, reinstall] of Object.entries(back)) {
    test('and sends it to the child when the app is back ' + how, async () => {
      const { parent, sam, rules } = await parentWithSam()
      await parent.call('settings:save', { settings: { autoApproveNewApps: true } })
      sam.say('apps:sync', { apps: [{ packageName: GAME, appName: 'Game' }, { packageName: 'com.a', appName: 'A' }] })
      expect(await until(async () => (await rules())[GAME])).toBeTruthy()
      await parent.call('app:decide', { childPublicKey: sam.key, packageName: GAME, decision: 'deny' })
      sam.say('app:uninstalled', { packageName: GAME })
      expect(await until(async () => !(await rules())[GAME])).toBe(true)
      sam.got.length = 0
      reinstall(sam)
      const pushed = await until(() => sam.received('policy:update').pop())
      expect(pushed.payload.apps[GAME].status).toBe('blocked')
      // Nothing to decide, and the Activity row says why.
      const activity = await until(async () => {
        const list = await parent.call('alerts:list', { childPublicKey: sam.key })
        return list.some((a) => a.keptStatus) && list
      })
      expect(activity.find((a) => a.keptStatus)).toMatchObject({ type: 'app_installed', keptStatus: 'blocked' })
      expect(activity.filter((a) => a.type === 'time_request' && !a.resolved)).toEqual([])
    })
  }

  test('also when a co-parent heard about the removal first', async () => {
    const { parent, sam, rules } = await parentWithSam()
    const relay = (version, apps) => sam.say('policy:update', { childPublicKey: sam.key, version, apps })
    relay(50, { [GAME]: RULE, 'com.a': { status: 'allowed' } })
    expect(await until(async () => (await rules())[GAME])).toEqual(RULE)
    relay(51, { 'com.a': { status: 'allowed' } })
    expect(await until(async () => !(await rules())[GAME])).toBe(true)
    sam.say('app:uninstalled', { packageName: GAME })
    sam.say('app:installed', { packageName: GAME, appName: 'Game' })
    expect(await until(async () => (await rules())[GAME])).toEqual(RULE)
    expect((await until(() => parent.events('app:installed').pop())).data.keptStatus).toBe('blocked')
  })

  test('until the child is removed', async () => {
    const { parent, sam, rules } = await parentWithSam()
    sam.say('apps:sync', { apps: [{ packageName: GAME, appName: 'Game' }] })
    expect(await until(async () => (await rules())[GAME])).toBeTruthy()
    sam.say('app:uninstalled', { packageName: GAME })
    expect(await until(async () => !(await rules())[GAME])).toBe(true)
    await parent.call('child:unpair', { childPublicKey: sam.key })
    expect([...parent.db.rows.keys()].filter((k) => k.includes(sam.key) && !/^(blocked|policyArchive):/.test(k))).toEqual([])
  })
})

describe('alerts from the child', () => {
  test('two in a row both reach the parent with their own time', async () => {
    const { child, mom } = await childWithMom({})
    const at = Date.now() - 5 * MINUTE
    await child.call('bypass:detected', { reason: 'clock_changed', detectedAt: at })
    await child.call('bypass:detected', { reason: 'usage_access_disabled', detectedAt: at })
    expect(alertsSentTo(mom)).toEqual(['clock_changed', 'usage_access_disabled'])
    const times = mom.received('bypass:alert').map((m) => m.payload.detectedAt)
    expect(times).toEqual([at, at + 1])
  })

  test('the same one handed over twice is sent once', async () => {
    const { child, mom } = await childWithMom({})
    const alert = { reason: 'clock_changed', detectedAt: Date.now() }
    await child.call('bypass:detected', alert)
    expect(await child.call('bypass:detected', alert)).toEqual({ logged: false })
    expect(alertsSentTo(mom)).toEqual(['clock_changed'])
  })
})

describe('the parent dashboard', () => {
  test('keeps an alert until the child\'s Activity was opened', async () => {
    const { parent, sam, card } = await parentWithSam()
    expect((await card()).bypassAlerts).toBe(0)
    // The time in it is the child's clock, which may be far off.
    sam.say('bypass:alert', { reason: 'clock_changed', detectedAt: Date.now() - 30 * 24 * 60 * MINUTE })
    expect(await until(async () => (await card()).bypassAlerts === 1)).toBe(true)
    expect((await card()).bypassAlerts).toBe(1)
    const list = await parent.call('alerts:list', { childPublicKey: sam.key })
    expect(list.map((a) => a.reason)).toEqual(['clock_changed'])
    await parent.call('alerts:markSeen', { childPublicKey: sam.key })
    expect((await card()).bypassAlerts).toBe(0)
    Date.now = () => realNow() + MINUTE
    sam.say('bypass:alert', { reason: 'accessibility_disabled', detectedAt: Date.now() })
    expect(await until(async () => (await card()).bypassAlerts === 1)).toBe(true)
  })

  test('counts what still waits for an answer', async () => {
    const { parent, sam, card } = await parentWithSam()
    const ask = (requestId, requestType, packageName) => sam.say('time:request', { requestId, requestType, packageName, appName: packageName, requestedAt: Date.now(), extraSeconds: 900 })
    ask('req:1', 'approval', GAME)
    ask('req:2', 'extra_time', 'com.a')
    expect(await until(async () => { const c = await card(); return c.pendingApprovals === 1 && c.pendingTimeRequests === 1 })).toBe(true)
    await parent.call('time:deny', { childPublicKey: sam.key, requestId: 'req:2', packageName: 'com.a' })
    expect(await card()).toMatchObject({ pendingApprovals: 1, pendingTimeRequests: 0 })
  })

  test('remembers which protection is off until the child says it is back', async () => {
    const { sam, card } = await parentWithSam()
    expect((await card()).protection).toBeNull()
    sam.say('heartbeat', { isOnline: true, enforcementActive: false, protection: { blocking: false, usage: true, admin: false } })
    expect(await until(async () => (await card()).protection)).toEqual({ blocking: false, usage: true, admin: false })
    // A PC or an older version does not say.
    sam.say('heartbeat', { isOnline: true, enforcementActive: null })
    sam.say('heartbeat', { isOnline: true, enforcementActive: true, protection: { blocking: true, usage: true, admin: false } })
    expect(await until(async () => (await card()).protection.blocking)).toBe(true)
  })
})

test('the child\'s heartbeat says which protection is on', async () => {
  const { child, mom } = await childWithMom({})
  await child.call('heartbeat:send', {})
  expect(mom.received('heartbeat').pop().payload).toMatchObject({ enforcementActive: null, protection: null })
  await child.call('heartbeat:updateData', { protection: { blocking: true, usage: false, admin: true } })
  await child.call('heartbeat:send', {})
  expect(mom.received('heartbeat').pop().payload).toMatchObject({ enforcementActive: true, protection: { blocking: true, usage: false, admin: true } })
})
