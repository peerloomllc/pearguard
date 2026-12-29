// The parent blocks an app, the child removes it and installs it again. The rule is back
// on both sides, with automatic approval on, and the parent's dashboard keeps the alert
// about the child's protection until Activity is opened.
module.exports = {
  name: 'rule-survives-reinstall',
  async run (lib, log) {
    const { spawnInstance, call, waitEvent, init, pair, teardown } = lib
    const mom = spawnInstance('mom', process.env.PARENT_ENTRY)
    const child = spawnInstance('child', process.env.CHILD_ENTRY)
    try {
      await Promise.all([init(mom), init(child)])
      await call(mom, 'setMode', ['parent'])
      await call(mom, 'settings:save', { settings: { autoApproveNewApps: true } })
      await pair(mom, child, { parentName: 'Mom', childName: 'Sam' })
      const cards = await call(mom, 'children:list', {})
      const childPublicKey = cards[0].publicKey
      const ruleOn = (inst, want) => waitEvent(inst, (m) => m.event === 'policy:updated' && want((m.data.apps || {})['com.game']), 20000)
      const game = { packageName: 'com.game', appName: 'Game' }
      const other = { packageName: 'com.a', appName: 'A' }
      const known = waitEvent(mom, (m) => m.event === 'apps:synced', 20000)
      await call(child, 'apps:sync', { apps: [game, other], installedAll: ['com.game', 'com.a'] })
      await known
      const blocked = ruleOn(child, (r) => r && r.status === 'blocked')
      await call(mom, 'app:decide', { childPublicKey, packageName: 'com.game', decision: 'deny' })
      await blocked

      const gone = waitEvent(mom, (m) => m.event === 'app:uninstalled', 20000)
      await call(child, 'apps:sync', { apps: [other], installedAll: ['com.a'] })
      await gone
      if ((await call(mom, 'policy:get', { childPublicKey })).apps['com.game']) throw new Error('the removed app is still listed')
      const back = waitEvent(mom, (m) => m.event === 'app:installed', 20000)
      await call(child, 'apps:sync', { apps: [game, other], installedAll: ['com.game', 'com.a'] })
      log('Mom hears:', JSON.stringify((await back).data.keptStatus))
      await new Promise((resolve) => setTimeout(resolve, 1500))
      const hers = (await call(mom, 'policy:get', { childPublicKey })).apps['com.game']
      const his = (await call(child, 'policy:getCurrent', {})).policy.apps['com.game']
      log('rule at Mom:', hers.status, '- at the child:', his.status)
      if (hers.status !== 'blocked') throw new Error('the rule was lost at the parent')
      if (his.status !== 'blocked') throw new Error('the rule was lost at the child')

      const alert = waitEvent(mom, (m) => m.event === 'alert:bypass', 20000)
      await call(child, 'bypass:detected', { reason: 'usage_access_disabled', detectedAt: Date.now() })
      await alert
      const unread = async () => (await call(mom, 'children:list', {}))[0].bypassAlerts
      if (await unread() !== 1 || await unread() !== 1) throw new Error('the alert is not kept as unread')
      await call(mom, 'alerts:markSeen', { childPublicKey })
      if (await unread() !== 0) throw new Error('the alert is still unread')
    } finally {
      teardown([mom, child])
    }
  },
}
