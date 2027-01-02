# DECISIONS

Per-app decision log for PearGuard. Append-only, newest on top. See `/home/tim/peerloomllc/CONSTITUTION.md` §4 for the entry format.

## 2027-01-01 - one parent can remove another parent

Tier: T3
Context: every parent hears when another parent is added, but the only way to undo it or revoke a lost parent phone was to drop supervision on the child and pair again. Parents do not connect to each other directly, and a parent device drops incoming `unpair` messages (and pre-1.0.35 parents would reset themselves on `unpair`).
Choice:
- The child device owns the authoritative parent list and pushes `parents:sync` to every paired parent on connect, add and remove.
- Any paired parent can send `parent:remove` for another parent (never for itself, and refused if it would leave fewer than one parent). Mutations on the child run under `withPolicyLock('__child_parents__', ...)` so concurrent mutual removals always leave one parent.
- Removal is immediate with a confirmation modal and no extra PIN. The child writes `blocked:{target}`, drops `peers:{target}` and `policy.pinHashes[target]`, strips blocked keys on future `policy:update` merges, notifies remaining parents with a 7-day `parent:removed` alert and sends `parent:removed` (never `unpair`) to the removed parent.
- If the removed parent is offline, the child keeps its unshared swarm topic for up to 7 days solely to deliver `parent:removed` on reconnect while `blocked:` rejects everything else, then leaves the topic. If the child is offline when removal is requested, the parent persists `parentRemovePending:` and replays on reconnect.
- When a parent receives `parent:removed` for itself, it runs `forgetChild`, keeps a 7-day alert and does not write `blocked:{child}`, so an accidental removal can re-pair through a fresh PIN-authorized invite (`isBlockClearedByFreshInvite` now checks `pendingParent:` on the child).
Alternatives: a 24-hour waiting period (like child-initiated leave) or requiring an extra PIN on the removing parent's phone. Rejected by Tim so a lost or stolen parent phone can be cut off right away.
Compat: old parents ignore `parents:sync` and `parent:removed` and are still cut off on the child without wiping themselves. Old children ignore `parent:remove` and never send `parents:sync`, so newer parents hide the Remove button for them. See `proposals/2027-01-01-remove-parent.md`.

## 2026-12-31 - on Android the engine also starts without a page

Tier: T2
Context: the engine that connects the phones started together with the page. After a restart, an update or when Android had ended the app, a phone stayed disconnected until PearGuard opened. A parent's phone may not open the app by itself, and behind a lock screen a page does not start completely.
Choice:
- The services start the engine through a React Native background task (`EngineStarter.java`, `index.js`), as PearCircle does. PearGuard no longer opens itself.
- One start at a time for the page and the task (`startEngine` in `app/index.tsx`), because the data may only be opened once. A page that opens later joins the running engine.
- The task ends when the engine is ready, at the latest after 60 seconds. There is no wake lock.
- An update of the app starts the service too (`MY_PACKAGE_REPLACED`).
Alternatives: a notification "Tap to connect again". Rejected because a parent would have to notice and tap it every time. A service of its own for the task, as in PearCircle: not needed, the running services keep the process alive.
Limits: some phone makers hold back the restart and update signals until the owner allows PearGuard to start automatically (seen on a TCL). On a child's phone the accessibility service starts PearGuard anyway.
Compat: no message or data changes. iPhone uses the same `startEngine`, always with a page.

## 2026-12-30 - a blocked program on a PC is closed, and the PC knows its own programs better

Tier: T2
Context: until now a PC only covered a blocked program, and the cover stayed when the program was gone. The rules should also hold for every program the parent decides about, and the Linux watchdog should keep looking after a user it once knew.
Choice:
- A program the parent set to blocked is closed: covered first, asked to close, ended after 5 seconds. A lock, bedtime, a limit and a new program that waits for an answer only cover, so unsaved work stays. The same goes for a blocked program that was open on extra time from the parent.
- When it cannot be closed the cover stays, with its buttons.
- The cover goes when the program behind it is gone, for every reason.
- A notification says what was closed. A click on it opens the card to ask for approval or enter the PIN. That card has a Close button and never takes the place of a cover.
- A program counts as part of Windows or Linux by its name and its folder (`system-programs.js`).
- The Linux watchdog keeps its own list of users in `/var/lib/pearguard`. Removing the package removes it.
- A paired PC that finds no readable `runtime-state.json` reports a stop. The file is written through a second one, so a power cut leaves it whole.
Alternatives: close on every reason. Rejected because a limit can hit in the middle of homework.
Compat: no message changes. Windows Store apps are looked up by name, because one Windows process hosts the windows of all of them.

## 2026-12-29 - the child's PC app reports how it ended and installs only signed updates

Tier: T3 (updates), T2 (the rest)
Context: a parent should hear when PearGuard was stopped on a PC, and not when the PC was shut down or PearGuard was updated. An update changes the whole computer, so the app has to know who made it.
Choice:
- `runtime-state.json` records how the last run ended and which version ran. No alert after a shutdown, restart, logout, power cut or start of a newer version. An alert after any other quit, and after a kill when the last heartbeat is less than 2 minutes old, as before.
- On Linux a logout and a `kill` send the same signal. A waiting stop of `graphical-session.target` tells them apart. The screen can also go away first and end PearGuard without a mark, so a computer or login session that started after the last heartbeat counts as a shutdown.
- The cover never opens again once PearGuard is ending.
- The window gets only the commands the child screens send (`child-methods.js`), runs apart from the page's code (`contextIsolation`) and in the browser sandbox. The AppImage cannot use the sandbox.
- electron-updater still finds and downloads an update. PearGuard then checks our Ed25519 signature on the checksum file, the file name with its version and the checksum (`update-verify.js`, copied from PearTune). On Linux a helper checks the same again as root on its own copy.
- PearGuard keeps running until the administrator has agreed to the update, so a cancelled prompt leaves it on. After a .deb or .rpm update a small shell command starts it again: `app.relaunch()` takes away a right that the sandbox needs on Ubuntu.
- The release script signs with the shared `release_sign_checksum` and stops without the key.
Alternatives: electron-updater's own signature check. Rejected because it needs a Windows certificate and does not cover Linux.
Compat: 1.0.34 and older update as before. From this version on, every release needs the `.sha256.sig` files.

## 2026-12-29 - a family's data stays on its own phones, and unpairing deletes it

Tier: T2
Context: what a phone stores about a child belongs only on the paired devices, and not longer than the pairing lasts.
Choice:
- Nothing of the app is in a cloud backup or in Android's direct move to a new phone (`data_extraction_rules.xml`, `backup_rules.xml`, `modules/backup-exclusion` on iOS). A copied key would make two devices with one identity.
- Unpairing deletes every record about the child on the parent's phone (`CHILD_RECORDS` in `bare-dispatch.js`). The rules stay in `policyArchive:`. `blocked:` stays, so a child that was offline is told later.
- Deleted records stay in an append-only store, so the store is rewritten after each unpairing. An `eraseDeleted` record marks that this still has to happen, and the next start does it. The first start of this version also deletes what older versions left behind.
- A rewrite that was cut off between its two renames is repaired at the next start.
- A connection that sends more than 32 MB without a line end is closed.
Alternatives: keep the data in the direct move between Android phones. Rejected because the old phone can stay in use with the same key. A parent moves with PearGuard's own backup file.
Compat: no message changes. A connection from an older version is not affected, its largest message is about 16 MB.

## 2026-12-29 - an app's rules, and the state of the protection, are kept and reported

Tier: T2
Context: rules, alerts and permission checks should hold while apps come and go, while PearGuard sleeps and across a restart.
Choice:
- The rules of a removed app are kept apart from the policy (`removedApp:` records, on the child and on each parent) and used again when the app comes back. They are never deleted on return, only replaced at the next removal, so a late copy of the policy cannot lose them. Unpairing deletes them.
- Android keeps each alert in a list with its own time (`BypassAlertHelper`) until the worklet has stored it. That time is the alert's name, so sending it twice is harmless.
- Usage access is checked with Accessibility. While it is off, apps with an own, category or total time limit stay closed. Settings, phone and text apps stay open.
- Setup asks for Device Admin, with an empty policy list. Every child device without it is sent to that step when PearGuard is opened. Leaving supervision releases it.
- At its start the enforcement service compares clock and time zone with its last saved values. After a restart it also compares with Android's network time (API 33 and up). Only a change made with automatic time off counts.
- The default phone and text apps are exempt only if they came with the device.
- The heartbeat carries `protection: { blocking, usage, admin }`. The dashboard shows it, together with unread alerts, open approvals and time requests, until Activity is opened.
Alternatives: keep a removed app in the policy, marked as removed. Rejected because older versions would list it as installed. Use the parent's clock as the reference. Rejected because a parent's clock can be wrong too, and the child must hold offline. Only alert when Usage access is off, without closing apps. Rejected by Tim: time limits would then not hold until a parent reacts.
Compat: no message changes its meaning. `protection` and `keptStatus` are optional and older versions ignore them. Kept rules need the new version on the parent. A child on 1.0.34 with a new parent works. An older parent shows the Usage access alert with its general text.

## 2026-12-29 - pairing needs consent, and a second parent needs a parent's PIN

Tier: T3
Context: pairing defines who can see and control a child's device, so the rules for it belong in one place, the worklet, and not in each screen.
Choice:
- A device pairs with an unknown device only while an invite is open: one it made or one it accepted. An invite works for one device and for 15 minutes. A device has one own invite at a time.
- Opening a link only asks. `invite:check` reads the link and changes nothing; `acceptInvite` and `acceptChildInvite` run after the person agrees.
- A child with a parent takes on another one, by link, scan, paste or its own code, only with the PIN of a paired parent. Without a PIN set it is refused.
- The other parents get `parent:added`, stored on the child for 7 days and sent again on reconnect.
- All PIN prompts in the worklet share one count of wrong tries and one wait.
- A parent device ignores messages only a parent may send, and files what a child sends under that child's key.
- The unused `/coparent` link type is gone. Co-parents always used `/join`.
Alternatives: dropping the invite topic after pairing. Rejected because the two devices also use it to find each other again. Asking the paired parent to approve on their own phone. Rejected for now because it fails when that phone is offline.
Compat: `hello` gains an optional `invite` field, and `parent:added` is a new message that older parents ignore. Paired devices are not affected. Every first pairing between 1.0.34 and this version works. A second parent still on 1.0.34 pairs with their own link or code; the child's code needs the new version on that parent's phone.

## 2026-12-17 - keep the default dead-peer timeout; re-send lossy events on reconnect

Tier: T2
Context: a child keeps a vanished parent in `parentPeers` for ~15 s (15,497 ms in harness scenario 19) until `peer:disconnected` fires. Messages sent in that window go into a socket nobody reads and are not queued.
Choice: leave the transport timeout alone. The two events that were lost (bypass alerts and PIN uses) are re-sent on every reconnect (#256), and the parent ignores copies it already has (#336). Everything else is re-derived on reconnect.
Alternatives: shorten the dead-peer timeout. Rejected because hyperdht keepalive is 5 s, and a shorter timeout would drop healthy links on flaky mobile networks.
Compat: no change. Revisit only if a new message type appears that cannot be re-derived on reconnect.

## 2026-12-12 - bump policy.version and send policy:ack on child app:decision

Tier: T2
Context: `app:decide` bumped `policy.version` on the deciding parent and sent `app:decision` without a version. Child `handleAppDecision` kept the old version and sent no `policy:ack`, so co-parents rejected the relayed policy (`version > local.version` was false) and the deciding parent stayed stuck on `policyPending: true`.
Choice: include `version: policy.version` in `app:decision`; in `handleAppDecision`, advance `policy.version` to `Math.max((policy.version || 0) + 1, payload.version)` (or `+ 1` when omitted), reply with `policy:ack` to `senderKey` and relay `stripAppIcons(policy)` to all parents.
Alternatives: replace `app:decision` with a full `policy:update` push (loses per-app request-resolution and notification behavior on older children).
Compat: optional `version` field is ignored by older children; older parents omitting `version` still get the `+ 1` bump on new children and already handle `policy:ack`. See `proposals/2026-12-12-app-decision-version-sync.md`.

## 2026-12-12 - persist leaveCancelPending on parent for offline leave-cancel replay

Tier: T2
Context: `child:cancelLeave` deleted `leavePending:{child}` and sent one best-effort `leave:cancel` with no persisted record, so cancelling a scheduled leave while the child was offline (or in a dead-socket window) left the child's `leaveScheduled` countdown running until it wiped the device.
Choice: store `leaveCancelPending:{child}` = `{ cancelledAt }` on the parent before attempting `sendToPeer`, replay `leave:cancel` from `handleHello` on reconnect and clear the key once sent. Reject stale `leave:scheduled` replays with `requestedAt <= cancelledAt`, and make child `leave:cancel` skip emitting duplicate UI events when `leaveScheduled` is already absent.
Alternatives: require an explicit `leave:cancel:ack` message from the child (breaks older child builds that do not send one).
Compat: no wire format change; older children already handle `leave:cancel` by deleting `leaveScheduled`. See `proposals/2026-12-12-offline-leave-cancel.md`.

## 2026-09-03 - a day of usage belongs to the child's calendar

Tier: T2
Context: `dailyTotals` rows were keyed by the CHILD's calendar (the Android
aggregate builds its date from a `Calendar` in the child's zone) but read by the
PARENT's (`usage:getDailySummaries` and `usage:getCategorySummary` built their
windows from the parent's `localDateStr()`), while sessions from the same report
were re-keyed into parent-local dates by `groupSessionsByLocalDate`. One store,
two calendars, read with a third assumption. Proved with the harness running the
child in Pacific/Kiritimati against a parent on this machine: on main the parent
asked for 2026-09-03/02/01, never asked for the child's own day 2026-09-04, and
filed the child's 1800 s onto 09-03.
Choice: the child's calendar owns the day. It is their screen time and their
midnight that resets the daily budget, so `usage:report` now carries `localDate`
and `tzOffsetMinutes`; the parent stores the offset as `childZone:{child}` and
uses `dateStrInZone` for session keys, for both summary windows, and for the
"is this the current day" test that decides whether to prefer sessions over the
native daily bucket.
Rejected: the parent's calendar. It makes the parent's dates always match their
own phone, but a child's evening would land on the parent's next day and it
disagrees with the budget reset the child actually lives through.
Compat and migration: an older child sends neither field, `childZoneOffset`
returns null, and `dateStrInZone` with no offset is exactly `localDateStr`, so
that pairing behaves as it always did. No migration is run over existing rows:
sessions already written under parent-local dates stay where they are, which for
a same-zone family (every pairing today) is the same string anyway. A family
already split across zones will see its old rows settle onto the child's
calendar as new reports arrive.
Tim approved building this without a separate proposal on 2026-09-03, having
seen the evidence that the originally reported bug (a distant parent seeing
today's usage zeroed by `dateGateReport`) does not exist.

## 2026-09-03 - child-initiated leave: PIN plus a 24 hour countdown, no block on commit

Tier: T3
Context: a child device only resets when a parent sends `unpair`. If the only
parent's phone is lost, stolen or wiped with no backup, the device stays
enforced forever and the sole exit is uninstalling, which on Android also means
fighting the accessibility service the app installed. A family that loses a
phone should not have to factory-reset a child's tablet.
Choice: `leave:request` takes any parent's PIN (`policy.pinHashes`, plus the
pre-#122 `pinHash`) and schedules the leave 24 hours out rather than acting on
it. The parent is told immediately and on every reconnect, sees it on the child
card and in Activity, and can cancel from the child's screen. The child can
cancel too, with the PIN. On commit the child tells its parents (`leave:committed`),
wipes every key, rotates its identity and destroys the swarm.
Rejected: an immediate leave (a child who learns the PIN frees the device on the
spot, with no chance for the parent to object); a separate leave PIN (one more
secret for a parent to lose, and this exists for a parent who has already lost
something); gating on 7 days of no parent contact (tighter, but a parent on a
long holiday would trip it).
Correction (same day): the entry below claimed wrong PINs at the leave screen
feed the overlay's brute-force ladder. They did not: that ladder is native, in
AppBlockerModule, and a WebView screen cannot reach it, so the leave screen
shipped with no throttle on either platform. Found while auditing whether the
desktop client had kept up with the day's child-side changes. Fixed by keeping
the counter and the same ladder in the worklet (5 free attempts, then 30 s /
2 min / 10 min / 1 h, persisted as `leaveAttempts`, a backward clock serving the
full remaining wait), which has the side benefit of behaving identically on
desktop, where there is no native lockout at all. A fresh lockout relays the
existing `pin:failure` alert to the parent, so guessing is visible.
Clock: the countdown is checked on the existing heartbeat tick, never timed, so
it survives force-stop and reboot. Winding the clock forward is the obvious
attack, so the commit also requires an hour of *observed* running, accumulated
in capped 5-minute credits per tick; a backward jump credits nothing and cannot
cancel the leave.
The parent does NOT write `blocked:` on `leave:committed`, unlike `child:unpair`.
This was not a removal and the family may well want to pair again; the child has
rotated its identity anyway, so it returns as a new peer. Proven by the harness
re-pairing immediately after a commit.
Proposal: proposals/2026-09-03-child-initiated-leave.md

## 2026-06-29 - cumulative daily screen-time cap (policy.dailyScreenTimeLimitSeconds)
Tier: T2 (proposal: proposals/2026-06-29-cumulative-screen-time-limit.md, issue #175)
Context: parents could blanket-block by schedule or cap per-app/per-category time, but had no way to cap total device use per day. Requested in #175.
Choice: new optional top-level policy field dailyScreenTimeLimitSeconds (seconds; absent or <=0 = off). Enforced device-wide once total foreground time for the day crosses the cap. Gate sits after the active-override check and before the schedule check in all three engines (AppBlockerModule.getBlockReason, desktop block-evaluator.evaluate, src/policy.js isAppBlocked reference). Block category "screen_time" reuses the daily_limit downstream path (Request More Time + per-package override bypass). Standard exemptions (PearGuard, phone/messaging, system shells) never count toward the total and stay reachable. Android sums all foreground sessions in a single event pass; desktop/reference sum reported per-app usage.
Alternatives: count phone/messaging toward the cap (rejected - matches device-lock exemptions); a separate Hyperbee key for the limit (rejected - rides inside the existing policy value, no new key, transparently forwarded by policy:update).
Consequences: additive and backward-compatible - old peers ignore the unknown field and do not enforce. A granted time request for the foreground app bypasses the cap for that app by design. Minor cross-platform total-counting difference noted in the proposal's open questions.

## 2026-06-08 - block overlay fully suppressed while screen off or locked
Tier: T1
Context: a schedule block (e.g. Bedtime) firing while the screen was off left the fullscreen accessibility overlay stuck over the lock screen; the child could not enter their device PIN, request more time or reach the restart option, and a PearGuard PIN override was accepted but the overlay re-appeared. Root cause: the only gate was KeyguardManager.isKeyguardLocked(), which reads false on non-secure locks and during the delay before the keyguard engages after sleep, and nothing re-checked it on screen-off.
Choice: gate overlay display on screen-interactive AND keyguard AND an awaiting-unlock flag; register a runtime BroadcastReceiver that tears the overlay down on ACTION_SCREEN_OFF and resumes only after USER_PRESENT (or SCREEN_ON on non-secure devices).
Alternatives: keyguard-only check with a shorter poll interval (still leaks on non-secure/delayed locks); key the PIN override to the schedule rule instead of the package (does not fix the lock-screen lockout).
Consequences: enforcement is intentionally inactive while the screen is off or the lock screen is up; apps cannot be launched from those states anyway, so no bypass. Android-local only, no Hyperbee/IPC/wire change.

<!-- No decisions recorded yet. First entry goes above this comment. -->
