// One parent can remove another parent (online, offline target, offline child) and re-invite them.
module.exports = {
  name: 'parent-removes-parent',
  async run (lib, log) {
    const { spawnInstance, respawn, call, waitEvent, init, kill, pair, teardown } = lib
    let mom = spawnInstance('mom')
    let dad = spawnInstance('dad')
    let child = spawnInstance('child')
    try {
      const [m, d, c] = await Promise.all([init(mom), init(dad), init(child)])
      await pair(mom, child, { parentName: 'Mom', childName: 'Sam' })
      const pinApplied = waitEvent(child, (ev) => ev.event === 'policy:updated' && ev.data.pinHashes, 20000)
      await call(mom, 'pin:set', { pin: '4321' })
      await pinApplied

      async function addDad () {
        mom.events.length = 0
        dad.events.length = 0
        await call(dad, 'setMode', ['parent'])
        await call(dad, 'identity:setName', { name: 'Dad' })
        const inv = await call(dad, 'invite:generate')
        const dadPaired = waitEvent(dad, (ev) => ev.event === 'child:connected' && ev.data.publicKey === c.data.publicKey, 60000)
        const momSynced = waitEvent(mom, (ev) => ev.event === 'parents:updated' && ev.data.parents && ev.data.parents.length === 2, 60000)
        const accepted = await call(child, 'acceptInvite', [inv.inviteLink, { pin: '4321' }])
        if (!accepted.ok) throw new Error('acceptInvite for Dad failed: ' + JSON.stringify(accepted))
        await Promise.all([dadPaired, momSynced])
      }

      // 1. Online removal: Mom removes Dad while Dad is connected.
      await addDad()
      mom.events.length = 0
      dad.events.length = 0
      const dadUnpaired1 = waitEvent(dad, (ev) => ev.event === 'child:unpaired' && ev.data.childPublicKey === c.data.publicKey, 30000)
      const momSynced1 = waitEvent(mom, (ev) => ev.event === 'parents:updated' && ev.data.parents && ev.data.parents.length === 1, 30000)
      const res1 = await call(mom, 'parent:remove', { childPublicKey: c.data.publicKey, targetParentKey: d.data.publicKey })
      if (!res1.ok) throw new Error('online parent:remove failed: ' + JSON.stringify(res1))
      await Promise.all([dadUnpaired1, momSynced1])
      log('1. online removal succeeded; Dad unpaired and Mom sees 1 parent')

      // Self-removal via parent:remove is refused.
      const selfRes = await call(mom, 'parent:remove', { childPublicKey: c.data.publicKey, targetParentKey: m.data.publicKey })
      if (selfRes.ok) throw new Error('self removal should have been refused')

      // 2. Re-pair Dad, take Dad offline, Mom removes Dad, bring Dad back online.
      await addDad()
      await kill(dad)
      mom.events.length = 0
      const momSynced2 = waitEvent(mom, (ev) => ev.event === 'parents:updated' && ev.data.parents && ev.data.parents.length === 1, 30000)
      await call(mom, 'parent:remove', { childPublicKey: c.data.publicKey, targetParentKey: d.data.publicKey })
      await momSynced2

      dad = respawn(dad)
      const dadUnpaired2 = waitEvent(dad, (ev) => ev.event === 'child:unpaired' && ev.data.childPublicKey === c.data.publicKey, 60000)
      await init(dad)
      await dadUnpaired2
      log('2. offline target removal delivered on Dad reconnect')

      // 3. Re-pair Dad, take Sam offline, Mom queues removal, bring Sam back online.
      await addDad()
      await kill(child)
      mom.events.length = 0
      dad.events.length = 0
      const queued = await call(mom, 'parent:remove', { childPublicKey: c.data.publicKey, targetParentKey: d.data.publicKey })
      if (!queued.ok) throw new Error('offline-child parent:remove failed: ' + JSON.stringify(queued))

      child = respawn(child)
      const dadUnpaired3 = waitEvent(dad, (ev) => ev.event === 'child:unpaired' && ev.data.childPublicKey === c.data.publicKey, 60000)
      const momSynced3 = waitEvent(mom, (ev) => ev.event === 'parents:updated' && ev.data.parents && ev.data.parents.length === 1, 60000)
      await init(child)
      await Promise.all([dadUnpaired3, momSynced3])
      const finalParents = await call(mom, 'child:listParents', { childPublicKey: c.data.publicKey })
      if (finalParents.parents.length !== 1 || finalParents.parents[0].publicKey !== m.data.publicKey) {
        throw new Error('unexpected final parents: ' + JSON.stringify(finalParents))
      }
      log('3. offline child replay removed Dad and cleared pending state')
    } finally {
      teardown([mom, dad, child])
    }
  },
}
