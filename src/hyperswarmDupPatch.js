// Hyperswarm: keep a working connection until its replacement is heard from.
//
// Found 2026-12-28 (13 s silent connections, emulator + TCL). Two devices dial
// each other at once: one gets through directly, the other's dial goes through
// the relay. The direct connection reaches the relay dialler first, which drops
// its own unfinished dial. The other device does not know that: when that dial
// arrives it swaps the working connection for it, and waits 13 s on a stream
// with nobody on it. Which device dials through the relay and which has the
// smaller key decide it, so an unlucky pair keeps having it.
//
// A device that really reconnects sends its header right away, so the new
// connection only takes over once something arrived on it. If nothing does in
// HEAR_MS, it is dropped and the working one stays.

const HEAR_MS = 3000
const POLL_MS = 50
const noop = () => {}
// The secret stream's header is enough: an app may wait for the other side to
// speak first. A PearGuard parent does.
const heard = (conn) => conn.rawBytesRead > 0 || conn._setup === false

function applyDupFix (Hyperswarm) {
  const proto = Hyperswarm && Hyperswarm.prototype
  if (!proto || typeof proto._handleServerConnection !== 'function') return false
  if (proto.__peerloomDupFix) return true
  const original = proto._handleServerConnection
  // Only the code it was written for.
  if (!String(original).includes('existingIsOutdated')) return false

  proto._handleServerConnection = function (conn) {
    const existing = this._allConnections.get(conn.remotePublicKey)
    const works = existing && !existing.destroying && existing.rawBytesRead > 0 && existing.rawBytesWritten > 0
    if (this.destroyed || this.suspended || !works || heard(conn)) return original.call(this, conn)

    const start = Date.now()
    conn.on('error', noop)
    conn.sendKeepAlive() // opens the stream, so the header is read
    const timer = setInterval(() => {
      if (!conn.destroying && !heard(conn) && !existing.destroying && !this.destroyed && !this.suspended) {
        if (Date.now() - start < HEAR_MS) return
        clearInterval(timer)
        conn.destroy(new Error('Duplicate connection'))
        return
      }
      clearInterval(timer)
      if (conn.destroying) return
      conn.removeListener('error', noop)
      original.call(this, conn)
    }, POLL_MS)
  }
  proto.__peerloomDupFix = true
  return true
}

module.exports = { applyDupFix, HEAR_MS }
