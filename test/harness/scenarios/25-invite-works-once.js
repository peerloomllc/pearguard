// One invite pairs one device. A second device with the same link gets nowhere, and
// the paired one still finds its way back after a restart.
module.exports = {
  name: 'invite-works-once',
  async run (lib, log) {
    const { spawnInstance, respawn, call, waitEvent, init, kill, teardown } = lib
    const parent = spawnInstance('parent')
    let ann = spawnInstance('ann')
    const ben = spawnInstance('ben')
    try {
      const [, a] = await Promise.all([init(parent), init(ann), init(ben)])
      await call(parent, 'setMode', ['parent'])
      const invite = await call(parent, 'invite:generate')
      const first = waitEvent(parent, (m) => m.event === 'child:connected', 60000)
      await call(ann, 'acceptInvite', [invite.inviteLink])
      await first
      await call(ben, 'acceptInvite', [invite.inviteLink])
      // Long enough for Ben to be found on the topic: pairing takes 2 to 4 s.
      await new Promise((r) => setTimeout(r, 15000))
      const children = await call(parent, 'children:list')
      log('children after two devices used one link:', children.length)
      if (children.length !== 1 || children[0].publicKey !== a.data.publicKey) throw new Error('the second device got in')
      if ((await call(ben, 'children:list')).length) throw new Error('the second device thinks it is paired')

      await kill(ann)
      ann = respawn(ann)
      const back = waitEvent(parent, (m) => m.event === 'child:reconnected', 60000)
      await init(ann)
      await back
      log('the paired device reconnected after a restart')
    } finally {
      teardown([parent, ann, ben])
    }
  },
}
