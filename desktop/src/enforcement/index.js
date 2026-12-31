const EventEmitter = require('events')
const { PolicyCache } = require('./policy-cache')
const { ExeMap, UWP_HOST_BASENAMES } = require('./exe-map')
const { ForegroundMonitor } = require('./foreground-monitor')
const { OverridesStore } = require('./overrides-store')
const { UsageTracker } = require('./usage-tracker')
const { evaluate } = require('./block-evaluator')
const { verifyPin } = require('./pin-verify')
const { PinLockoutStore } = require('./pin-lockout')
const { WarningChecker } = require('./warning-checker')
const { rulePath, baseName } = require('./system-programs')

const DEFAULT_OVERRIDE_SECONDS = 3600
// Matches Android's AppBlockerModule PIN picker (15/30/60/120 min). Used
// as the allowlist when policy.settings.timeRequestMinutes is missing.
const DEFAULT_PIN_DURATION_MINUTES = [15, 30, 60, 120]
// Window in which a PIN verification stays good for a subsequent
// applyPinOverride call. Long enough for a kid to pick a duration button,
// short enough that a forgotten overlay can't be exploited later.
const PIN_VERIFY_TTL_MS = 30_000
// How long a blocked program gets to close by itself, and then to end.
const CLOSE_WAIT_MS = 5000

// Wires the enforcement primitives together. The controller is intentionally
// I/O-free: it doesn't open BrowserWindows itself. The host (main/index.js)
// passes show/hide callbacks for the blocking overlay so the controller stays
// testable with a fake overlay.
class EnforcementController extends EventEmitter {
  constructor({
    activeWin,
    intervalMs,
    seenExesPath = null,   // persistence path for first-seen dedupe
    policyCachePath = null, // persistence path for the last-known policy
    overridesStore = new OverridesStore(),
    pinLockoutStore = new PinLockoutStore(),
    usageTracker = new UsageTracker(),
    overlay = null,        // { show({packageName, appName, reason, category}), hide(), takeKeyboard() }
    sodium = null,         // sodium-native, optional — required only for PIN verification
    isOwnWindow = null,    // (info) => bool — used to ignore our own electron windows
    warningChecker = new WarningChecker(),
    exeMap = null,         // pre-seeded ExeMap; host picks platform defaults
    runningProgram = null, // RunningProgram; without it a blocked program is only covered
    closeWaitMs = CLOSE_WAIT_MS,
    logger = console,
  } = {}) {
    super()
    this._sodium = sodium
    // Hydrates from disk when a path is given, so enforcement is live from the
    // first foreground tick rather than from whenever a parent next connects.
    this.policyCache = new PolicyCache({ filePath: policyCachePath })
    // Default to the Windows seed map when no instance is supplied so existing
    // unit tests (which `new EnforcementController({...})` without an exeMap)
    // keep their original behavior. The Linux host always passes its own.
    this.exeMap = exeMap || new ExeMap()
    this.overrides = overridesStore
    this.pinLockout = pinLockoutStore
    this.usage = usageTracker
    this.monitor = new ForegroundMonitor({ activeWin, intervalMs, seenExesPath })
    this._warningChecker = warningChecker
    this._overlay = overlay
    this._isOwnWindow = typeof isOwnWindow === 'function' ? isOwnWindow : () => false
    this._logger = logger
    this._runningProgram = runningProgram
    this._closeWaitMs = closeWaitMs
    this._closing = new Set()    // programKey() of the programs being closed now
    // Programs that are covered although the parent blocked them: they were open on extra
    // time from the parent, so there may be unsaved work, or they could not be closed.
    this._coverOnly = new Set()
    this._getUsageSeconds = (pkg) => this.usage.getDailyUsageSeconds(pkg)
    // Everything used today, so the device-wide screen-time cap can sum real
    // usage instead of walking the parent's app catalog (which silently missed
    // any app not in it).
    this._getAllUsage = () => this.usage.getDailyUsageAll()

    // Track the latest foreground signal so applyGrant / setPolicyJson can
    // re-evaluate without waiting for the next monitor tick. This mirrors
    // Android's behavior of dismissing the overlay the moment a grant arrives.
    this._lastForeground = null  // { packageName, exeBasename, title }
    // Last "<pkg>|allow" / "<pkg>|block:<reason>" we logged, so the 5s
    // re-evaluate tick doesn't re-emit an identical decision line every time.
    this._lastDecisionKey = null
    // Visibility tracking for the overlay. We can't use _currentOverlayKey ===
    // null as the "hidden" sentinel because unmapped exes legitimately have
    // packageName === null when blocked by lock or schedule.
    this._overlayVisible = false
    this._currentOverlayKey = null  // packageName || exeBasename of currently shown block
    // Set by verifyPinOnly on successful PIN, consumed by applyPinOverride.
    // null when no PIN has been verified (or window expired).
    this._pinVerified = null  // { expiresAt }

    this.monitor.on('foreground-changed', (info) => this._onForegroundChanged(info))
    // Every poll, not just changes: keeps the usage tracker's observation clock
    // fresh so it can tell "still in the foreground" from "we stopped looking".
    this.monitor.on('tick', (info) => this._onMonitorTick(info))
    // The foreground vanished (workstation locked / screen off) — stop accruing.
    this.monitor.on('foreground-lost', () => this.usage.noteObserved({ packageName: null }))
    this.monitor.on('error', (err) => this._logger.warn('[enforcement] active-win error:', err.message))
    // The foreground poll is wedged (active-win hanging). Blocking is inert
    // while this lasts, so surface it rather than letting it die quietly - the
    // host relays it to the parent as a bypass alert.
    this.monitor.on('stalled', (info) => {
      this._logger.error('[enforcement] *** foreground monitor stalled ***', info)
      this.emit('monitor-stalled', info)
    })
    this.monitor.on('recovered', () => {
      this._logger.warn('[enforcement] foreground monitor recovered')
      this.emit('monitor-recovered')
    })
    // The wall clock walked back into a day or week window we had already
    // served. Counters are restored by the tracker so no budget is handed back,
    // but enforcement still reads that same clock for schedules and blackout
    // windows, so the parent needs to know the clock is not to be trusted.
    if (this.usage && typeof this.usage.on === 'function') {
      this.usage.on('clock-tamper', (info) => {
        this._logger.warn('[enforcement] clock tamper detected', info)
        this.emit('clock-tamper', info)
      })
    }

    // Re-evaluate when policy changes — a parent toggling status, lock, or
    // schedule should immediately reflect on the child without waiting for
    // a focus change.
    this.policyCache.on('change', () => this._reevaluateCurrent())

    // Periodic re-evaluation so a daily-limit crossing flips a live session to
    // blocked even while the kid stays in the same app. Started lazily in
    // start() so tests that never call start() don't leave a dangling timer.
    this._limitCheckTimer = null
    this._screenTimeBonus = null
  }

  setPolicyJson(json) {
    const result = this.policyCache.setPolicyJson(json)
    // Re-seed ExeMap from the fresh policy. Policy entries carry exeBasename
    // for apps we learned via first-sighting (see bare-dispatch app:installed
    // handler); without this pass, a restart where apps:sync hasn't yet
    // completed would leave those apps unresolvable and the evaluator would
    // allow them regardless of the pending/blocked status on record.
    try {
      const policy = this.policyCache.getPolicy()
      const apps = policy && policy.apps
      if (apps) {
        for (const pkg of Object.keys(apps)) {
          const entry = apps[pkg]
          if (entry && entry.exeBasename) this.exeMap.learn(entry.exeBasename, pkg)
        }
      }
    } catch (_e) {}
    return result
  }

  // Apply a general-time grant from native:setScreenTimeBonus (#179). Stored as
  // { date, seconds } so it lapses at midnight; the overlay clears right away
  // because the budget it was enforcing just grew.
  setScreenTimeBonus(bonus) {
    this._screenTimeBonus = bonus && typeof bonus.seconds === 'number'
      ? { date: bonus.date, seconds: bonus.seconds }
      : null
    this._reevaluateCurrent()
  }

  // Today's granted top-up, or 0 if absent or stamped with another date.
  _bonusSecondsForToday() {
    const b = this._screenTimeBonus
    if (!b || typeof b.seconds !== 'number' || b.seconds <= 0) return 0
    const d = new Date()
    const pad = (n) => String(n).padStart(2, '0')
    const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    return b.date === today ? b.seconds : 0
  }

  // Apply a grant from native:grantOverride. Re-evaluates the current
  // foreground app so the overlay dismisses immediately if the grant covers
  // the blocked app.
  applyGrant(grant) {
    const expiry = this.overrides.applyGrant(grant)
    if (expiry !== null) this._reevaluateCurrent()
    return expiry
  }

  // Verify a PIN against the cached policy without applying a grant. Marks
  // the controller as "PIN-verified" for a short window so a subsequent
  // applyPinOverride can use the caller-supplied durationSeconds.
  //
  // Consecutive wrong PINs escalate into a persisted lockout; only 'wrong-pin'
  // counts against the child, since a missing policy or unset PIN isn't a guess.
  // Returns:
  //   { ok: true }                                                    on success
  //   { ok: false, reason: 'locked', retryAfterMs }                   while already locked
  //   { ok: false, reason: 'locked', retryAfterMs, justLocked: true, failCount }
  //                                                                    on a freshly triggered lockout
  //   { ok: false, reason: 'wrong-pin', attemptsRemaining }           on a wrong guess
  //   { ok: false, reason: 'no-policy'|'no-pin'|'no-sodium' }
  //
  // justLocked distinguishes a new lockout (worth alerting the parent once) from
  // a submit that arrives while already locked (which would otherwise re-alert).
  verifyPinOnly({ pin }) {
    const locked = this.pinLockout.remainingMs()
    if (locked > 0) return { ok: false, reason: 'locked', retryAfterMs: locked }

    if (!this._sodium) return { ok: false, reason: 'no-sodium' }
    const policy = this.policyCache.getPolicy()
    const result = verifyPin({ sodium: this._sodium, policy, pin })

    if (!result.ok) {
      if (result.reason !== 'wrong-pin') return result
      const lockMs = this.pinLockout.recordFailure()
      if (lockMs > 0) {
        return { ok: false, reason: 'locked', retryAfterMs: lockMs, justLocked: true, failCount: this.pinLockout.failCount() }
      }
      return { ...result, attemptsRemaining: this.pinLockout.attemptsRemaining() }
    }

    this.pinLockout.clear()
    this._pinVerified = { expiresAt: Date.now() + PIN_VERIFY_TTL_MS }
    return { ok: true }
  }

  // Apply the override grant for a PIN that verifyPinOnly has already
  // validated within PIN_VERIFY_TTL_MS. durationSeconds must be one of the
  // allowed options so a malicious renderer can't forge an arbitrary grant
  // even if it bypasses the UI. Returns:
  //   { ok: true, expiresAt, durationSeconds }                  on success
  //   { ok: false, reason: 'pin-not-verified'|'invalid-duration' }
  applyPinOverride({ packageName, durationSeconds }) {
    const now = Date.now()
    if (!this._pinVerified || this._pinVerified.expiresAt < now) {
      this._pinVerified = null
      return { ok: false, reason: 'pin-not-verified' }
    }
    const allowedSeconds = getAllowedPinDurationSeconds(this.policyCache.getPolicy())
    if (!allowedSeconds.includes(durationSeconds)) {
      return { ok: false, reason: 'invalid-duration' }
    }
    this._pinVerified = null
    const expiresAt = now + durationSeconds * 1000
    if (packageName) {
      this.applyGrant({ packageName, expiresAt })
    } else {
      this._reevaluateCurrent()
    }
    return { ok: true, expiresAt, durationSeconds }
  }

  // Duration options surfaced to the renderer for the post-PIN picker.
  getPinDurationSeconds() {
    return getAllowedPinDurationSeconds(this.policyCache.getPolicy())
  }

  setOverlay(overlay) {
    this._overlay = overlay
  }

  start() {
    this.monitor.start()
    if (!this._limitCheckTimer) {
      this._limitCheckTimer = setInterval(() => {
        this._reevaluateCurrent()
        this._checkCoveredProgram()
        this._checkWarnings()
      }, 5000)
      if (typeof this._limitCheckTimer.unref === 'function') this._limitCheckTimer.unref()
    }
  }

  // Compute countdown-warning events for the current foreground and policy,
  // then emit each as a `warning` event. main/index.js subscribes and turns
  // the event into an Electron toast. Separate method so tests can tick it
  // without spinning up the 5s timer.
  _checkWarnings() {
    const policy = this.policyCache.getPolicy()
    if (!policy) return
    const fg = this._lastForeground
    const events = this._warningChecker.check({
      policy,
      foregroundPackage: fg ? fg.packageName : null,
      getUsageSeconds: this._getUsageSeconds,
    })
    for (const ev of events) this.emit('warning', ev)
  }

  stop() {
    this.monitor.stop()
    if (this._limitCheckTimer) {
      clearInterval(this._limitCheckTimer)
      this._limitCheckTimer = null
    }
    this.usage.endActive()
  }

  _onForegroundChanged(info) {
    // Skip our own electron windows (main + overlay). When the kid clicks
    // "Enter PIN" the overlay window takes focus and active-win reports it as
    // electron.exe; without this guard the controller would re-show the
    // overlay against itself and clobber the PIN view.
    if (this._isOwnWindow(info)) {
      this._logger.log('[enforcement] skip own window', { exe: info.exePath, pid: info.pid })
      return
    }
    const knownPath = rulePath(info.exePath, info.pid)
    let exeBasename = baseName(knownPath)
    let packageName = this.exeMap.resolve(knownPath)

    // UWP host fallback. ApplicationFrameHost.exe is the foreground owner
    // whenever the kid focuses a UWP app (Calculator, Store, Xbox, etc.) and
    // is in SYSTEM_EXEMPT_BASENAMES, so the evaluator would short-circuit if
    // we passed the host's basename through. Resolve the hosted UWP via the
    // title map and substitute a synthetic non-exempt exeBasename so
    // evaluate() treats this like a normal app foreground.
    if (!packageName && exeBasename && UWP_HOST_BASENAMES.has(exeBasename.toLowerCase())) {
      const uwp = this.exeMap.resolveUwpByTitle(info.title)
      if (uwp) {
        packageName = uwp.packageName
        exeBasename = uwp.exeBasename || ('uwp:' + packageName)
      }
    }

    // Feed the usage tracker. Unmapped exes are recorded as null so the
    // previous session closes cleanly without accruing to an unknown bucket.
    const policy = this.policyCache.getPolicy()
    const appName = (packageName && policy && policy.apps && policy.apps[packageName] && policy.apps[packageName].appName)
      || info.ownerName || exeBasename || null

    this._lastForeground = {
      exePath: info.exePath,
      exeBasename,
      pid: info.pid,
      title: info.title,
      packageName,
      appName,
    }
    this.usage.noteForeground({ packageName, appName })
    this._evaluateAndApply()
  }

  // Fired on every monitor poll. Refreshes the usage tracker's observation
  // clock, and lets it reopen a session that the stale guard or a screen-lock
  // closed while the same app stayed focused (foreground-changed only fires on
  // a *change*, so nothing else would ever restart accrual).
  _onMonitorTick(info) {
    const fg = this._lastForeground
    this.usage.noteObserved({
      packageName: fg ? fg.packageName : null,
      appName: fg ? fg.appName : null,
    })
    // The program is in front again although it is covered.
    if (this._overlayVisible && fg && info.pid === fg.pid && info.exePath === fg.exePath) {
      this._overlay.takeKeyboard()
    }
  }

  // Re-run the evaluator against whatever exe is currently in the foreground,
  // without waiting for the next monitor tick. Driven by the 5s limit-check
  // timer, policy changes, grant arrivals, and any external caller that needs
  // to reflect a state change synchronously.
  reevaluate() {
    this._reevaluateCurrent()
  }

  _reevaluateCurrent() {
    if (this._lastForeground) this._evaluateAndApply()
  }

  _evaluate(fg) {
    return evaluate({
      policy: this.policyCache.getPolicy(),
      packageName: fg.packageName,
      exeBasename: fg.exeBasename,
      overrides: this.overrides.asMap(),
      getUsageSeconds: this._getUsageSeconds,
      bonusSeconds: this._bonusSecondsForToday(),
      getAllUsage: this._getAllUsage,
    })
  }

  _evaluateAndApply() {
    const fg = this._lastForeground
    if (!fg) return
    const decision = this._evaluate(fg)

    // Log transitions, not ticks. _evaluateAndApply runs on the 5s re-evaluate
    // timer (and on every policy change), not just on focus changes, so logging
    // unconditionally emitted the same "allow" line ~17k times a day. That spam
    // dominated pearguard.log on real children and, since the file rotates at
    // 5 MB, actively evicted the crash forensics the rotation is there to keep.
    // Re-log only when the app or the verdict actually changes.
    const decisionKey = (fg.packageName || fg.exeBasename || '') + '|' +
      (decision ? 'block:' + (decision.reason || '') : 'allow')
    const changed = decisionKey !== this._lastDecisionKey
    this._lastDecisionKey = decisionKey

    const closes = this._closes(fg, decision)
    if (decision) {
      if (changed) {
        this._logger.log('[enforcement] BLOCK', {
          exe: fg.exeBasename, pid: fg.pid, packageName: fg.packageName, title: fg.title, ...decision,
        })
      }
      this._showOverlay(fg, decision, closes)
      if (closes) this._closeProgram(fg)
    } else {
      if (changed) {
        this._logger.log('[enforcement] allow', {
          exe: fg.exeBasename, pid: fg.pid, packageName: fg.packageName || '(unmapped)',
        })
      }
      this._hideOverlayIfShown()
    }
  }

  // Is this program to be closed, and not only covered?
  _closes(fg, decision) {
    if (!this._runningProgram) return false
    const extraTime = fg.packageName && this.overrides.asMap().get(fg.packageName)
    if (extraTime && extraTime > Date.now()) this._coverOnly.add(programKey(fg))
    return !!decision && !!decision.close && !this._coverOnly.has(programKey(fg))
  }

  // Close a program behind the cover: ask first, end it when it is still there after a while.
  async _closeProgram(fg) {
    const key = programKey(fg)
    if (this._closing.has(key)) return
    this._closing.add(key)
    const main = this.exeMap.mainProgramOf(fg.exePath)
    const mainName = main && this.exeMap.resolve(main) === fg.packageName ? main : null
    try {
      for (const force of [false, true]) {
        // The parent can have allowed it in the meantime.
        if (!this._closes(fg, this._evaluate(fg))) return
        await this._runningProgram.close(fg, { force, mainName })
        if (await this._waitUntilGone(fg)) {
          this._logger.log('[enforcement] closed', { exe: fg.exeBasename, pid: fg.pid, force })
          this._programGone(fg)
          this.emit('program-closed', { packageName: fg.packageName, appName: this._appLabel(fg) })
          return
        }
      }
      this._logger.warn('[enforcement] could not close', { exe: fg.exeBasename, pid: fg.pid })
      this._coverOnly.add(key)
      this._reevaluateCurrent()
    } finally {
      this._closing.delete(key)
    }
  }

  async _waitUntilGone(fg) {
    const until = Date.now() + this._closeWaitMs
    while (await this._runningProgram.isRunning(fg)) {
      if (Date.now() >= until) return false
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    return true
  }

  // Take the cover away when the program behind it ended by itself.
  async _checkCoveredProgram() {
    const fg = this._lastForeground
    if (!this._runningProgram || !this._overlayVisible || !fg) return
    if (!await this._runningProgram.isRunning(fg)) this._programGone(fg)
  }

  _programGone(fg) {
    this._coverOnly.delete(programKey(fg))
    if (!this._lastForeground || programKey(this._lastForeground) !== programKey(fg)) return
    this._lastForeground = null
    this._hideOverlayIfShown()
    this.monitor.forget()
  }

  _appLabel(fg) {
    const policy = this.policyCache.getPolicy()
    const appEntry = (policy && policy.apps && policy.apps[fg.packageName]) || {}
    return appEntry.appName || fg.packageName || fg.exeBasename
  }

  _showOverlay(fg, decision, closing = false) {
    if (!this._overlay) return
    // Key on the DECISION, not just the app. Keying on app identity alone meant
    // an overlay already up for one reason never refreshed when the reason
    // changed underneath it: a daily-limit overlay kept its "ask for more time"
    // recovery buttons after the parent locked the device, offering the kid a
    // way out of a lock that should have none. Include reason and category so
    // any change in the verdict re-renders, while a genuinely identical
    // decision on the 5s tick still short-circuits and doesn't churn the window.
    const key = [fg.packageName || fg.exeBasename || '', decision.category || '', decision.reason || '', closing].join('|')
    if (this._overlayVisible && this._currentOverlayKey === key) return
    const policy = this.policyCache.getPolicy()
    const settings = (policy && policy.settings) || {}
    this._overlay.show({
      packageName: fg.packageName,
      appName: this._appLabel(fg),
      reason: decision.reason,
      category: decision.category,
      ...(decision.deviceWide && { deviceWide: true }),
      ...(closing && { closing: true }),
      timeRequestMinutes: Array.isArray(settings.timeRequestMinutes) ? settings.timeRequestMinutes : null,
    })
    this._overlayVisible = true
    this._currentOverlayKey = key
  }

  _hideOverlayIfShown() {
    if (!this._overlay || !this._overlayVisible) return
    this._overlay.hide()
    this._overlayVisible = false
    this._currentOverlayKey = null
  }
}

function programKey(fg) {
  return fg.pid + '|' + fg.exeBasename
}

function getAllowedPinDurationSeconds(policy) {
  const settings = (policy && policy.settings) || {}
  const raw = Array.isArray(settings.timeRequestMinutes) && settings.timeRequestMinutes.length
    ? settings.timeRequestMinutes
    : DEFAULT_PIN_DURATION_MINUTES
  const seen = new Set()
  const out = []
  for (const m of raw) {
    const n = Number(m)
    if (!Number.isFinite(n) || n <= 0) continue
    const seconds = Math.round(n * 60)
    if (seen.has(seconds)) continue
    seen.add(seconds)
    out.push(seconds)
  }
  return out.length ? out : DEFAULT_PIN_DURATION_MINUTES.map((m) => m * 60)
}

module.exports = { EnforcementController, getAllowedPinDurationSeconds, DEFAULT_PIN_DURATION_MINUTES }
