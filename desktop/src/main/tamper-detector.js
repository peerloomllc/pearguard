const fs = require('fs')
const path = require('path')
const { isNewer } = require('./update-verify')

// Keeps a small runtime-state file that says how the last run ended and which version ran.
// At the next start a stop that was not an update or the end of the login session goes to
// the parents as force_stopped, through bare's `bypass:detected`, as on Android.
//
//   ended: 'session'  the computer shut down, restarted or logged out: no alert
//   ended: 'quit'     PearGuard was ended in another way: alert
//   no `ended`        it was killed, or the power went off: alert when the last heartbeat
//                     is less than STALE_MS old. The watchdog restarts it within a minute,
//                     so a longer gap is a computer that was off.
//
// A paired computer has always written the file before, so a start that finds none that can be
// read is an alert too.
//
// No alert either way when this start runs a newer version. Files written before 1.0.35
// have no version, so they count as older. A run that was not marked is no alert either when
// the computer or the login session started after its last heartbeat (`sessionStartedAt`).

const HEARTBEAT_INTERVAL_MS = 30_000
const STALE_MS = 2 * 60_000

class TamperDetector {
  constructor({ userDataDir, version, onTamper, sessionStartedAt = () => 0, now = Date.now }) {
    this._path = path.join(userDataDir, 'runtime-state.json')
    this._version = version
    this._onTamper = onTamper
    this._sessionStartedAt = sessionStartedAt
    this._now = now
    this._timer = null
    this._sessionEndingAt = null
  }

  _read() {
    try {
      return JSON.parse(fs.readFileSync(this._path, 'utf8'))
    } catch (_e) {
      return null
    }
  }

  _write(ended) {
    const state = JSON.stringify({ version: this._version, lastHeartbeat: this._now(), ...(ended ? { ended } : {}) })
    try {
      // Through a second file, so a power cut leaves the old state or the new one.
      fs.writeFileSync(this._path + '.tmp', state, { flush: true })
      fs.renameSync(this._path + '.tmp', this._path)
    } catch (_e) {
      try {
        fs.writeFileSync(this._path, state)
      } catch (e) {
        console.warn('[tamper] write failed:', e.message)
      }
    }
  }

  // Judge how the previous run ended, then claim this one.
  checkOnStartup({ paired = false } = {}) {
    const prev = this._read()
    const now = this._now()
    let result = { tampered: false, reason: null, prev }

    if (!prev && paired) result = { tampered: true, reason: 'force_stopped', prev }
    if (prev && !isNewer(this._version, prev.version) && prev.ended !== 'session') {
      const age = now - prev.lastHeartbeat
      const killed = age >= 0 && age <= STALE_MS && this._sessionStartedAt() <= prev.lastHeartbeat
      if (prev.ended === 'quit' || killed) {
        result = { tampered: true, reason: 'force_stopped', prev, age }
      }
    }

    this._write()

    if (result.tampered && typeof this._onTamper === 'function') {
      try {
        this._onTamper(result)
      } catch (e) {
        console.warn('[tamper] onTamper handler failed:', e.message)
      }
    }

    return result
  }

  startHeartbeat() {
    if (this._timer) return
    this._timer = setInterval(() => this._write(), HEARTBEAT_INTERVAL_MS)
    if (typeof this._timer.unref === 'function') this._timer.unref()
  }

  stopHeartbeat() {
    if (this._timer) {
      clearInterval(this._timer)
      this._timer = null
    }
  }

  // The OS is ending the session. The heartbeat keeps running: when the shutdown is
  // cancelled, the next tick (within 30s) takes the mark away, so it can't hide a later kill.
  markSessionEnding() {
    this._sessionEndingAt = this._now()
    this._write('session')
  }

  // PearGuard is ending. `sessionEnding` says the login session ends with it.
  markQuit({ sessionEnding = false } = {}) {
    this.stopHeartbeat()
    const announced = this._sessionEndingAt !== null && this._now() - this._sessionEndingAt <= STALE_MS
    this._write(sessionEnding || announced ? 'session' : 'quit')
  }
}

module.exports = { TamperDetector, HEARTBEAT_INTERVAL_MS, STALE_MS }
