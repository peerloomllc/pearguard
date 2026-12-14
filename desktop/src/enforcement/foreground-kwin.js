// KDE Plasma (KWin) foreground-window adapter. On KDE Wayland xprop cannot see
// Wayland-native windows and our GNOME Shell extension does not exist, so only
// KWin knows which window is focused. We load a KWin script
// (desktop/build/kwin-script/pearguard-focus.js) through KWin's
// org.kde.kwin.Scripting D-Bus API; it calls Update() on the D-Bus service this
// module exports every time focus or the focused window's title changes.
//
// The GNOME adapter pulls (gdbus GetFocus per poll). KWin scripts cannot
// export D-Bus methods, so this one is push: we keep the last reported window
// and hand it to ForegroundMonitor on each poll.
//
// Trust: any process in the child's session can call Update(). Only calls whose
// sender owns org.kde.KWin are accepted, so the child cannot feed us a fake
// "allowed app" window.
//
// Unloading: the child can unload the script over D-Bus. Every
// HEAL_INTERVAL_MS we check it is still loaded and load it again if not, and
// the last window is dropped in the meantime so a stale "allowed app" cannot
// stand in for whatever is focused now.
//
// Lock screen: as with GNOME (see foreground-wayland.js), the adapter must
// return null while locked or UsageTracker accrues the whole lock as usage.
// We follow org.freedesktop.ScreenSaver (ksmserver on Plasma).
const dbus = require('@homebridge/dbus-native')
const { resolveExePath } = require('./foreground-wayland')

// Must agree with desktop/build/kwin-script/pearguard-focus.js
const BUS_NAME = 'com.peerloomllc.PearGuardKWin'
const OBJECT_PATH = '/com/peerloomllc/PearGuardKWin'
const SCRIPT_NAME = 'pearguard-focus'
const HEAL_INTERVAL_MS = 10000

function isKdeSession(env = process.env) {
  return /KDE/i.test(env.XDG_CURRENT_DESKTOP || '') || env.KDE_FULL_SESSION === 'true'
}

function createKwinForeground({ scriptPath, bus = null, log = console } = {}) {
  let current = null
  let locked = false
  let live = false
  let healTimer = null
  let kwinOwner = null

  const call = (msg) => new Promise((resolve, reject) => {
    bus.invoke(msg, (err, res) => (err ? reject(new Error((err && err.message) || String(err))) : resolve(res)))
  })
  const dbusCall = (member, signature, body) => call({
    destination: 'org.freedesktop.DBus', path: '/org/freedesktop/DBus',
    interface: 'org.freedesktop.DBus', member, signature, body,
  })
  const scripting = (member, signature, body) => call({
    destination: 'org.kde.KWin', path: '/Scripting',
    interface: 'org.kde.kwin.Scripting', member,
    ...(signature ? { signature, body } : {}),
  })

  async function isKwinSender(sender) {
    if (kwinOwner && sender === kwinOwner) return true
    try {
      kwinOwner = await dbusCall('GetNameOwner', 's', ['org.kde.KWin'])
    } catch (_) {
      kwinOwner = null
    }
    return !!kwinOwner && sender === kwinOwner
  }

  function update(pidStr, title, wmClass, msg) {
    isKwinSender(msg && msg.sender).then((ok) => {
      if (!ok) {
        log.warn('[kwin] ignored focus update from', msg && msg.sender)
        return
      }
      const pid = parseInt(pidStr, 10)
      current = pid > 0 ? { pid, title: title || '', wmClass: wmClass || '' } : null
    })
  }

  async function loadScript() {
    if (await scripting('isScriptLoaded', 's', [SCRIPT_NAME])) {
      await scripting('unloadScript', 's', [SCRIPT_NAME])
    }
    await scripting('loadScript', 'ss', [scriptPath, SCRIPT_NAME])
    await scripting('start')
  }

  async function heal() {
    try {
      if (await scripting('isScriptLoaded', 's', [SCRIPT_NAME])) {
        live = true
        return
      }
      live = false
      current = null
      log.warn('[kwin] focus script was unloaded; loading it again')
      await loadScript()
      live = true
    } catch (e) {
      live = false
      current = null
      log.warn('[kwin] focus script check failed:', e.message)
    }
  }

  async function start() {
    if (!bus) bus = dbus.sessionBus()
    // 4 = DBUS_NAME_FLAG_DO_NOT_QUEUE. 1 = we are the primary owner.
    const code = await new Promise((resolve, reject) => {
      bus.requestName(BUS_NAME, 4, (err, res) => (err ? reject(new Error(String(err))) : resolve(res)))
    })
    if (code !== 1) throw new Error(`could not own ${BUS_NAME} (code ${code})`)
    bus.exportInterface({ Update: update }, OBJECT_PATH, {
      name: BUS_NAME,
      methods: { Update: ['sss', ''] },
      signals: {},
      properties: {},
    })

    bus.addMatch("type='signal',interface='org.freedesktop.ScreenSaver',member='ActiveChanged'", () => {})
    bus.connection.on('message', (msg) => {
      if (msg.interface === 'org.freedesktop.ScreenSaver' && msg.member === 'ActiveChanged') {
        locked = !!(msg.body && msg.body[0])
      }
    })
    try {
      locked = !!(await call({
        destination: 'org.freedesktop.ScreenSaver', path: '/ScreenSaver',
        interface: 'org.freedesktop.ScreenSaver', member: 'GetActive',
      }))
    } catch (_) {
      locked = false
    }

    await loadScript()
    live = true
    healTimer = setInterval(heal, HEAL_INTERVAL_MS)
    if (healTimer.unref) healTimer.unref()
  }

  // Same shape as active-win, so ForegroundMonitor does not care which backend.
  function activeWindow() {
    if (!live || locked || !current) return null
    const path = resolveExePath(current.pid)
    const slash = path.lastIndexOf('/')
    const name = slash >= 0 ? path.slice(slash + 1) : current.wmClass
    return {
      platform: 'linux',
      title: current.title,
      owner: { name, processId: current.pid, path },
    }
  }

  function stop() {
    if (healTimer) clearInterval(healTimer)
    healTimer = null
  }

  return { start, activeWindow, isLive: () => live, stop, _update: update }
}

module.exports = { isKdeSession, createKwinForeground, BUS_NAME, OBJECT_PATH, SCRIPT_NAME }
