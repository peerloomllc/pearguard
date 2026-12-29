// A second parent scans the child's own code. The code is shown only after the PIN,
// and the parent's hello names it, so it works whichever side dialled.
module.exports = {
  name: 'child-code-second-parent',
  async run (lib, log) {
    const { spawnInstance, call, waitEvent, init, pair, teardown } = lib
    const mom = spawnInstance('mom')
    const dad = spawnInstance('dad')
    const child = spawnInstance('child')
    try {
      await Promise.all([init(mom), init(dad), init(child)])
      // The usual order: Mom sets a PIN during setup. It reaches the child with the
      // first rules, after the child reports its apps.
      await call(mom, 'setMode', ['parent'])
      await call(mom, 'pin:set', { pin: '4321' })
      await pair(mom, child, { parentName: 'Mom', childName: 'Sam' })
      const applied = waitEvent(child, (m) => m.event === 'policy:updated' && Object.keys(m.data.pinHashes || {}).length, 20000)
      await call(child, 'apps:sync', { apps: [{ packageName: 'com.a', appName: 'A' }], installedAll: ['com.a'] })
      await applied
      const refused = await call(child, 'child-invite:generate', [])
      if (refused.reason !== 'pin-required') throw new Error('the code was shown without a PIN')
      const invite = await call(child, 'child-invite:generate', [{ pin: '4321' }])
      await call(dad, 'setMode', ['parent'])
      await call(dad, 'identity:setName', { name: 'Dad' })
      const told = waitEvent(mom, (m) => m.event === 'alert:parent_added', 60000)
      const paired = waitEvent(dad, (m) => m.event === 'child:connected', 60000)
      await call(dad, 'acceptChildInvite', [invite.inviteLink])
      await paired
      log('Dad paired by the child\'s code; Mom is told:', (await told).data.appDisplayName)
    } finally {
      teardown([mom, dad, child])
    }
  },
}
