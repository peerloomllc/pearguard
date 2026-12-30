// Unpairing deletes what a parent's phone knows about that child, also from the storage
// file, which only appends. The other child keeps everything. It is finished at the next
// start when the app is stopped in the middle of it.
const fs = require('fs')
const path = require('path')

function filesContain (dir, text) {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .some((e) => fs.readFileSync(path.join(e.parentPath || e.path, e.name)).includes(text))
}

async function until (check, what, ms = 30000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('waited too long: ' + what)
}

module.exports = {
  name: 'unpair-leaves-nothing',
  async run (lib, log) {
    const { spawnInstance, respawn, kill, call, waitEvent, init, teardown } = lib
    let parent = spawnInstance('parent')
    const sam = spawnInstance('child')
    const kim = spawnInstance('child')
    try {
      const [p, s, k] = await Promise.all([init(parent), init(sam), init(kim)])
      await call(parent, 'setMode', ['parent'])
      for (const [child, name, key] of [[sam, 'Sam', s.data.publicKey], [kim, 'Kim', k.data.publicKey]]) {
        await call(child, 'setMode', ['child'])
        await call(child, 'identity:setName', { name })
        const invite = await call(parent, 'invite:generate')
        const paired = waitEvent(parent, (m) => m.event === 'peer:paired' && m.data.publicKey === key, 90000)
        await call(child, 'acceptInvite', [invite.inviteLink])
        await paired
        await waitEvent(child, (m) => m.event === 'peer:paired', 90000)
        const packageName = 'com.marker.of.' + name.toLowerCase()
        await call(child, 'time:request', { packageName, appName: name + ' game' })
        await until(() => filesContain(parent.dataDir, packageName), 'the request of ' + name)
      }
      log('both children paired, with a request each in the storage of the parent')

      await call(parent, 'child:unpair', { childPublicKey: s.data.publicKey })
      await until(() => !filesContain(parent.dataDir, 'com.marker.of.sam'), 'the data of Sam to be gone')
      if (!filesContain(parent.dataDir, 'com.marker.of.kim')) throw new Error('the data of Kim is gone too')
      const left = await call(parent, 'children:list', {})
      if (left.length !== 1 || left[0].publicKey !== k.data.publicKey) throw new Error('expected only Kim, got ' + left.length)
      log('Sam unpaired: nothing in the storage, Kim still there')

      await call(parent, 'child:unpair', { childPublicKey: k.data.publicKey })
      await kill(parent)
      parent = respawn(parent)
      const again = await init(parent)
      if (again.data.publicKey !== p.data.publicKey) throw new Error('the parent has a new identity')
      await until(() => !filesContain(parent.dataDir, 'com.marker.of.kim'), 'the data of Kim to be gone')
      log('Kim unpaired and the parent stopped at once: finished at the next start')
    } finally {
      teardown([parent, sam, kim])
    }
  },
}
