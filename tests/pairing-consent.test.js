// Who may pair, checked against the real worklet (see helpers/worklet.js).

const { buildInviteLink } = require('../src/invite')
const { startWorklet, makePeer, until, sleep, hashOf, realNow, MINUTE } = require('./helpers/worklet')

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
