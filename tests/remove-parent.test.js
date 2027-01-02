// One parent removing another parent, checked against the real worklet (see helpers/worklet.js).

const { buildInviteLink } = require('../src/invite')
const { isBlockClearedByFreshInvite } = require('../src/bare-dispatch')
const { startWorklet, makePeer, until, sleep, hashOf } = require('./helpers/worklet')

let topicSeq = 0
const newTopic = () => (++topicSeq).toString(16).padStart(64, 'b')
const linkFrom = (parent, topic) => buildInviteLink({ parentPublicKey: parent.key, swarmTopic: topic, role: 'p' })

async function childWithMomAndDad ({ momPin = '8351', dadPin = '2468' } = {}) {
  const child = await startWorklet('child')
  const mom = makePeer('Mom', 'parent')
  const dad = makePeer('Dad', 'parent')
  const momTopic = newTopic()
  const dadTopic = newTopic()

  await child.call('acceptInvite', [linkFrom(mom, momTopic)])
  child.connect(mom, [momTopic])
  mom.hello()
  expect(await until(async () => (await child.pairedKeys()).includes(mom.key))).toBe(true)

  mom.say('policy:update', {
    childPublicKey: child.key,
    version: 5,
    locked: false,
    apps: { 'com.game': { status: 'blocked' } },
    pinHashes: { [mom.key]: hashOf(momPin) },
  })
  expect(await until(() => mom.received('policy:ack').length > 0)).toBe(true)

  const res = await child.call('acceptInvite', [linkFrom(dad, dadTopic), { pin: momPin }])
  expect(res.ok).toBe(true)
  child.connect(dad, [dadTopic])
  dad.hello()
  expect(await until(async () => (await child.pairedKeys()).length === 2)).toBe(true)

  dad.say('policy:update', {
    childPublicKey: child.key,
    version: 6,
    locked: false,
    apps: { 'com.game': { status: 'blocked' } },
    pinHashes: { [dad.key]: hashOf(dadPin) },
  })
  expect(await until(() => dad.received('policy:ack').length > 0)).toBe(true)
  expect(await until(() => mom.received('parents:sync').some((m) => m.payload.parents.length === 2))).toBe(true)

  return { child, mom, dad, momTopic, dadTopic }
}

describe('child-side parent removal', () => {
  test('removes target parent, revokes PIN hash, blocks reconnect and never sends unpair', async () => {
    const { child, mom, dad, dadTopic } = await childWithMomAndDad()

    mom.say('parent:remove', { targetParentKey: dad.key, requestedAt: Date.now() })

    expect(await until(() => dad.received('parent:removed').length > 0)).toBe(true)
    expect(await until(() => dad.conn.closed)).toBe(true)
    expect(dad.received('unpair')).toEqual([])
    expect(await child.pairedKeys()).toEqual([mom.key])
    expect(child.swarm.joined.has(dadTopic)).toBe(false)

    // Remaining parent receives parent:removed and updated parents:sync with only itself.
    expect(await until(() => mom.received('parent:removed').some((m) => m.payload.parentKey === dad.key))).toBe(true)
    expect(await until(() => {
      const syncs = mom.received('parents:sync')
      const last = syncs[syncs.length - 1]
      return last && last.payload.parents.length === 1 && last.payload.parents[0].publicKey === mom.key
    })).toBe(true)

    // Dad's PIN is revoked; Mom's PIN still works.
    const policy = (await child.db.get('policy')).value
    expect(policy.pinHashes[dad.key]).toBeUndefined()
    expect(policy.pinHashes[mom.key]).toBe(hashOf('8351'))

    // A stale policy push carrying Dad's PIN hash cannot restore it.
    mom.say('policy:update', {
      childPublicKey: child.key,
      version: policy.version + 1,
      locked: false,
      apps: { 'com.game': { status: 'blocked' } },
      pinHashes: { [mom.key]: hashOf('8351'), [dad.key]: hashOf('2468') },
    })
    expect(await until(async () => (await child.db.get('policy')).value.version === policy.version + 1)).toBe(true)
    expect((await child.db.get('policy')).value.pinHashes[dad.key]).toBeUndefined()

    // Dad trying to reconnect is rejected with parent:removed, never unpair.
    dad.got.length = 0
    dad.reconnect()
    child.connect(dad, [dadTopic])
    expect(await until(() => dad.received('parent:removed').length > 0)).toBe(true)
    expect(dad.received('unpair')).toEqual([])
  })

  test('enforces self-removal, last-parent, unknown-peer and idempotent retry guards', async () => {
    const { child, mom, dad } = await childWithMomAndDad()
    const stranger = makePeer('Stranger', 'parent')

    // Unknown peer cannot remove anyone.
    child.connect(stranger, [])
    stranger.say('parent:remove', { targetParentKey: dad.key, requestedAt: Date.now() })
    await sleep(100)
    expect(await child.pairedKeys()).toHaveLength(2)

    // Self-removal via parent:remove is refused.
    mom.say('parent:remove', { targetParentKey: mom.key, requestedAt: Date.now() })
    await sleep(100)
    expect(await child.pairedKeys()).toHaveLength(2)

    // Remove Dad, then retry removing Dad (idempotent) and verify Mom cannot be removed as last parent.
    mom.say('parent:remove', { targetParentKey: dad.key, requestedAt: Date.now() })
    expect(await until(async () => (await child.pairedKeys()).length === 1)).toBe(true)

    const syncsBefore = mom.received('parents:sync').length
    mom.say('parent:remove', { targetParentKey: dad.key, requestedAt: Date.now() })
    expect(await until(() => mom.received('parents:sync').length > syncsBefore)).toBe(true)
    expect(await child.pairedKeys()).toEqual([mom.key])

    // Child mode refuses parent:remove dispatch directly.
    await expect(child.call('parent:remove', { childPublicKey: 'x', targetParentKey: dad.key }))
      .rejects.toThrow('parent mode')
  })

  test('concurrent mutual removal keeps exactly one parent', async () => {
    const { child, mom, dad } = await childWithMomAndDad()
    const now = Date.now()
    mom.say('parent:remove', { targetParentKey: dad.key, requestedAt: now })
    dad.say('parent:remove', { targetParentKey: mom.key, requestedAt: now })

    expect(await until(async () => (await child.pairedKeys()).length === 1)).toBe(true)
    await sleep(150)
    const remaining = await child.pairedKeys()
    expect(remaining).toHaveLength(1)
  })

  test('offline removed parent gets parent:removed on reconnect and topic is then left', async () => {
    const { child, mom, dad, dadTopic } = await childWithMomAndDad()

    // Take Dad offline first.
    dad.conn.emit('close')
    await sleep(50)
    expect(child.swarm.joined.has(dadTopic)).toBe(true)

    mom.say('parent:remove', { targetParentKey: dad.key, requestedAt: Date.now() })
    expect(await until(async () => (await child.pairedKeys()).length === 1)).toBe(true)
    // Topic stays joined while pendingDelivery is true so Dad can hear about removal on reconnect.
    expect(child.swarm.joined.has(dadTopic)).toBe(true)
    const blockBefore = (await child.db.get('blocked:' + dad.key)).value
    expect(blockBefore.pendingDelivery).toBe(true)

    // Dad reconnects later without sending hello first (parents wait for child hello).
    dad.got.length = 0
    dad.reconnect()
    child.connect(dad, [dadTopic])
    expect(await until(() => dad.received('parent:removed').length > 0)).toBe(true)
    expect(dad.received('unpair')).toEqual([])
    expect(await until(() => !child.swarm.joined.has(dadTopic))).toBe(true)
    expect((await child.db.get('blocked:' + dad.key)).value.pendingDelivery).toBe(false)
  })

  test('removed parent can re-pair through a fresh PIN-authorized invite, not an unrelated one', async () => {
    const { child, mom, dad } = await childWithMomAndDad()

    mom.say('parent:remove', { targetParentKey: dad.key, requestedAt: Date.now() })
    expect(await until(async () => (await child.pairedKeys()).length === 1)).toBe(true)

    const blockedAt = (await child.db.get('blocked:' + dad.key)).value.blockedAt
    // An unrelated invite for another parent does not clear Dad's block.
    const aunt = makePeer('Aunt', 'parent')
    const auntTopic = newTopic()
    await child.call('acceptInvite', [linkFrom(aunt, auntTopic), { pin: '8351' }])
    expect(await isBlockClearedByFreshInvite(child.db, {
      peerIdentityKeyHex: dad.key, incomingTopic: null, isChildHello: false, blockedAt,
    })).toBe(false)

    // Fresh invite for Dad authorized with Mom's PIN clears Dad's block and re-pairs cleanly.
    await sleep(5)
    const freshTopic = newTopic()
    const accepted = await child.call('acceptInvite', [linkFrom(dad, freshTopic), { pin: '8351' }])
    expect(accepted.ok).toBe(true)
    dad.reconnect()
    child.connect(dad, [freshTopic])
    dad.hello()
    expect(await until(async () => (await child.pairedKeys()).includes(dad.key))).toBe(true)
    expect(await child.db.get('blocked:' + dad.key)).toBeNull()
  })
})

describe('parent-side parent removal', () => {
  async function pairParentWithChild (parent, childName = 'Sam') {
    const child = makePeer(childName, 'child')
    const invite = await parent.call('invite:generate', [])
    parent.connect(child, [invite.swarmTopic])
    child.hello()
    expect(await until(async () => (await parent.pairedKeys()).includes(child.key))).toBe(true)
    return child
  }

  test('syncs parent list, queues offline removal, replays on reconnect and clears pending on sync', async () => {
    const mom = await startWorklet('parent')
    const sam = await pairParentWithChild(mom, 'Sam')
    const dadKey = 'd'.repeat(64)

    expect(await mom.call('child:listParents', { childPublicKey: sam.key })).toMatchObject({ synced: false, parents: [] })

    sam.say('parents:sync', {
      childPublicKey: sam.key,
      parents: [
        { publicKey: mom.key, displayName: 'Mom', pairedAt: 1000, isOnline: true },
        { publicKey: dadKey, displayName: 'Dad', pairedAt: 2000, isOnline: false },
      ],
    })
    expect(await until(async () => (await mom.call('child:listParents', { childPublicKey: sam.key })).parents.length === 2)).toBe(true)

    // Self-removal is rejected by dispatch.
    expect(await mom.call('parent:remove', { childPublicKey: sam.key, targetParentKey: mom.key }))
      .toEqual({ ok: false, reason: 'cannot-remove-self' })

    // Take Sam offline, request Dad's removal.
    sam.conn.emit('close')
    await sleep(50)
    const res = await mom.call('parent:remove', { childPublicKey: sam.key, targetParentKey: dadKey })
    expect(res).toEqual({ ok: true, pending: true })
    const listed = await mom.call('child:listParents', { childPublicKey: sam.key })
    expect(listed.parents.find((p) => p.publicKey === dadKey).removalPending).toBe(true)

    // Sam reconnects: Mom replays parent:remove.
    sam.got.length = 0
    sam.reconnect()
    mom.connect(sam, [])
    sam.hello()
    expect(await until(() => sam.received('parent:remove').some((m) => m.payload.targetParentKey === dadKey))).toBe(true)

    // Sam confirms via parents:sync without Dad -> pending cleared.
    sam.say('parents:sync', {
      childPublicKey: sam.key,
      parents: [{ publicKey: mom.key, displayName: 'Mom', pairedAt: 1000, isOnline: true }],
    })
    expect(await until(async () => (await mom.call('child:listParents', { childPublicKey: sam.key })).parents.length === 1)).toBe(true)
    expect(await mom.db.get('parentRemovePending:' + sam.key + ':' + dadKey)).toBeNull()
  })

  test('removed parent wipes child data, keeps alert and does not block child', async () => {
    const dad = await startWorklet('parent')
    const sam = await pairParentWithChild(dad, 'Sam')
    const momKey = 'a'.repeat(64)

    // Parent ignores parent:remove sent to it (PARENT_ONLY_MESSAGES).
    sam.say('parent:remove', { targetParentKey: momKey, requestedAt: Date.now() })
    await sleep(50)
    expect(await dad.pairedKeys()).toEqual([sam.key])

    const removedAt = Date.now()
    sam.say('parent:removed', {
      childPublicKey: sam.key,
      parentKey: dad.key,
      displayName: 'Dad',
      removedBy: momKey,
      removedByName: 'Mom',
      removedAt,
    })

    expect(await until(() => dad.events('child:unpaired').some((e) => e.data.childPublicKey === sam.key))).toBe(true)
    expect(dad.events('alert:parent_removed').some((e) => e.data.appDisplayName.includes('Mom removed you'))).toBe(true)
    expect(await dad.pairedKeys()).toEqual([])
    expect(await dad.db.get('blocked:' + sam.key)).toBeNull()
    expect(await dad.db.get('alert:' + sam.key + ':' + removedAt)).not.toBeNull()
  })

  test('actor gets silent removal alert while a third parent gets unread alert notification', async () => {
    const mom = await startWorklet('parent')
    const sam = await pairParentWithChild(mom, 'Sam')
    const dadKey = 'd'.repeat(64)
    const grandmaKey = 'e'.repeat(64)

    // Mom removed Dad -> silent alert for Mom.
    sam.say('parent:removed', {
      childPublicKey: sam.key,
      parentKey: dadKey,
      displayName: 'Dad',
      removedBy: mom.key,
      removedByName: 'Mom',
      removedAt: Date.now() - 1000,
    })
    expect(await until(() => mom.events('alert:parent_removed').length === 1)).toBe(true)
    expect(mom.events('alert:parent_removed')[0].data.silent).toBe(true)
    expect((await mom.call('children:list'))[0].bypassAlerts).toBe(0)

    // Grandma removed someone else -> non-silent alert for Mom, increments unread badge.
    sam.say('parent:removed', {
      childPublicKey: sam.key,
      parentKey: 'f'.repeat(64),
      displayName: 'Uncle',
      removedBy: grandmaKey,
      removedByName: 'Grandma',
      removedAt: Date.now(),
    })
    expect(await until(() => mom.events('alert:parent_removed').length === 2)).toBe(true)
    expect(mom.events('alert:parent_removed')[1].data.silent).toBe(false)
    expect((await mom.call('children:list'))[0].bypassAlerts).toBe(1)
  })
})
