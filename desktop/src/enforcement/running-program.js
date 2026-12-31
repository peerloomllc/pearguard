// Says whether the program behind a window still runs, and closes it.
const { execFile } = require('child_process')
const fs = require('fs')
const { baseName } = require('./system-programs')

// Resolves with the output, also when the command fails: "not found" and "access denied" both
// show in the next isRunning().
function run(file, args) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout: 10_000 }, (_err, stdout) => resolve(String(stdout || '')))
  })
}

// The window of a Store app can belong to ApplicationFrameHost.exe, which hosts all of them, so
// its process id says nothing about the app. These are looked up by name.
function isStoreApp(exePath) {
  return /^[a-z]:\\.*\\windowsapps\\/i.test(exePath)
}

class RunningProgram {
  constructor({ platform = process.platform, exec = run } = {}) {
    this._platform = platform
    this._exec = exec
    this._session = null
  }

  // The number of the Windows session PearGuard runs in. Another user can be signed in too.
  async _sessionFilter() {
    if (this._session === null) {
      const own = await this._exec('tasklist.exe', ['/fi', `pid eq ${process.pid}`, '/fo', 'csv', '/nh'])
      const m = /^"[^"]*","\d+","[^"]*","(\d+)"/m.exec(own)
      if (!m) return []
      this._session = m[1]
    }
    return ['/fi', `session eq ${this._session}`]
  }

  async isRunning({ exePath, pid }) {
    if (this._platform === 'win32' && isStoreApp(exePath)) {
      const out = await this._exec('tasklist.exe', ['/fi', `imagename eq ${baseName(exePath)}`, ...await this._sessionFilter(), '/fo', 'csv', '/nh'])
      return /^"/m.test(out)
    }
    try {
      // On Linux a program that ended keeps its process id until its parent has noticed.
      if (this._platform === 'win32') process.kill(pid, 0)
      else fs.readlinkSync(`/proc/${pid}/exe`)
      return true
    } catch (e) {
      return e.code !== 'ENOENT' && e.code !== 'ESRCH'
    }
  }

  // Asks the program to close, or ends it with `force`. `mainName` is the file name of the
  // program that started it, for a helper that would be started again.
  async close({ exePath, pid }, { force = false, mainName = null } = {}) {
    if (this._platform === 'win32') {
      const how = force ? ['/f'] : []
      const byName = async (name) => this._exec('taskkill.exe', ['/im', name, ...await this._sessionFilter(), ...how])
      if (mainName) await byName(mainName)
      if (isStoreApp(exePath)) await byName(baseName(exePath))
      else await this._exec('taskkill.exe', ['/pid', String(pid), ...how])
      return
    }
    const signal = force ? 'SIGKILL' : 'SIGTERM'
    if (mainName) await this._exec('pkill', [`-${signal.slice(3)}`, '-u', String(process.getuid()), '-x', mainName])
    try {
      process.kill(pid, signal)
    } catch (_e) { /* gone already, or not ours: isRunning() tells */ }
  }
}

module.exports = { RunningProgram }
