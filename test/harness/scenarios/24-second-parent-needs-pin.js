// A child that has a parent takes on another one only with a paired parent's PIN,
// and the parent who was already there hears about it, also when they were offline.
module.exports = {
  name: 'second-parent-needs-pin',
  async run (lib, log) {
    const { spawnInstance, respawn, call, waitEvent, init, kill, pair, teardown } = lib
    let mom = spawnInstance('mom')
    const dad = spawnInstance('dad')
    const child = spawnInstance('child')
    try {
      const [, d, c] = await Promise.all([init(mom), init(dad), init(child)])
      await pair(mom, child, { parentName: 'Mom', childName: 'Sam' })
      const applied = waitEvent(child, (m) => m.event === 'policy:updated' && m.data.pinHashes, 20000)
      await call(mom, 'pin:set', { pin: '4321' })
      await applied

      await call(dad, 'setMode', ['parent'])
      await call(dad, 'identity:setName', { name: 'Dad' })
      const invite = await call(dad, 'invite:generate')
      const without = await call(child, 'acceptInvite', [invite.inviteLink])
      const wrong = await call(child, 'acceptInvite', [invite.inviteLink, { pin: '0000' }])
      log('without a PIN:', without.reason, '| wrong PIN:', wrong.reason)
      if (without.ok || wrong.ok) throw new Error('a second parent was accepted without the right PIN')

      // Mom's phone goes off before Dad is added.
      await kill(mom)
      const paired = waitEvent(dad, (m) => m.event === 'child:connected' && m.data.publicKey === c.data.publicKey, 60000)
      const right = await call(child, 'acceptInvite', [invite.inviteLink, { pin: '4321' }])
      if (!right.ok) throw new Error('the right PIN was refused: ' + JSON.stringify(right))
      await paired
      const parents = (await call(child, 'children:list')).map((p) => p.displayName).sort()
      log('the child now lists', parents.join(', '))
      if (parents.length !== 2) throw new Error('expected two parents, got ' + parents.length)

      mom = respawn(mom)
      const told = waitEvent(mom, (m) => m.event === 'alert:parent_added', 60000)
      await init(mom)
      log('Mom, back online, is told:', (await told).data.appDisplayName)
      if (dad.events.some((m) => m.event === 'alert:parent_added')) throw new Error('Dad was told about himself')
      if (!d.data.publicKey) throw new Error('no key')
    } finally {
      teardown([mom, dad, child])
    }
  },
}
