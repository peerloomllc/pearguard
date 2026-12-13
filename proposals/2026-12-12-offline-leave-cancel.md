# Persist offline leave-cancel on the parent and replay on reconnect

**Goal** - Make cancelling a child's scheduled leave survive an offline child or a dead socket by persisting a pending cancel on the parent and re-sending `leave:cancel` when the child reconnects.

**Tier** - T2. Adds a parent-side Hyperbee key (`leaveCancelPending:{childPublicKey}`) and replays an existing wire message (`leave:cancel`) on reconnect. No wire format change.

## Today

In `src/bare-dispatch.js` (`child:cancelLeave`), the parent deletes `leavePending:{childPublicKey}` and makes one best-effort `sendToPeer(noiseKey, { type: 'leave:cancel', payload: {} })`, catching errors with a comment claiming `handleHello` re-sends the cancel on reconnect. `handleHello` does not re-send it and nothing is persisted in Hyperbee. If the child is offline (or in the ~15 s dead-socket window), the parent UI clears the banner while the child's `leaveScheduled` countdown keeps running and eventually wipes the device.

## Scope

1. **New parent key** `leaveCancelPending:{childPublicKey}` storing `{ cancelledAt: number }`.
   - Added to `MUST_KEEP_PREFIXES` in `src/bare.js` so storage reclaim preserves it.
2. **`child:cancelLeave` (`src/bare-dispatch.js`):**
   - Deletes `leavePending:{childPublicKey}` and writes `leaveCancelPending:{childPublicKey}` with `{ cancelledAt: Date.now() }` before attempting `sendToPeer`.
   - Still sends `leave:cancel` immediately when a socket is open. Keeps `leaveCancelPending:` until the next reconnect delivers it over a live socket (covering the dead-socket window too).
3. **`handleHello` (`src/bare.js`, parent side):**
   - When a child connects, checks `leaveCancelPending:{childPublicKey}`.
   - If present, sends `{ type: 'leave:cancel', payload: {} }` over the new live connection and deletes `leaveCancelPending:{childPublicKey}` once sent.
4. **Stale `leave:scheduled` guard (`src/bare.js`, parent side):**
   - When `leave:scheduled` arrives and `leaveCancelPending:{msg.from}` exists:
     - If `msg.payload.requestedAt <= cancelledAt`, ignore the stale replay and re-send `leave:cancel`.
     - If `msg.payload.requestedAt > cancelledAt`, it is a newly scheduled leave: delete `leaveCancelPending:{msg.from}` and store `leavePending:{msg.from}` as today.
5. **Child idempotency (`src/bare.js`, child side):**
   - In `case 'leave:cancel'`, only emit the `leave:cancelled` UI event if `leaveScheduled` actually existed, so a redundant reconnect replay does not flash a duplicate UI notice.
6. **Cleanup:**
   - Delete `leaveCancelPending:{childPublicKey}` in `leave:cancelled`, `leave:committed` and `child:unpair`.

Unchanged:

- Wire message types and payloads (`leave:cancel`, `leave:scheduled`, `leave:cancelled`, `leave:committed`).
- Child-side storage keys (`leaveScheduled`).
- UI components.

## Compat

- **New parent + old child:** Works with no migration. `leave:cancel` is already handled by existing child builds (`src/bare.js:822-829`), which delete `leaveScheduled`.
- **Old parent + new child:** Unchanged from today. The child's idempotency guard only suppresses duplicate local UI events when `leaveScheduled` is already absent.
- **Migration:** None needed.

## Verify

- Unit tests in `tests/bare-dispatch.test.js` covering:
  - `child:cancelLeave` writes `leaveCancelPending:{child}` even when the child is offline.
  - Reconnect helper replays `leave:cancel` and clears `leaveCancelPending:{child}`.
  - Stale `leave:scheduled` (`requestedAt <= cancelledAt`) is ignored and triggers `leave:cancel`, while a newer `leave:scheduled` clears `leaveCancelPending:` and records `leavePending:`.
  - Child `leave:cancel` when no `leaveScheduled` exists does not emit a duplicate UI event.
- `npm run verify` passes (lint, Jest, desktop smoke tests and all four bundles).

## Rollback

Revert the PR commit. Any leftover `leaveCancelPending:*` keys on a parent are harmless and ignored by older code (and dropped on the next manual storage reclaim).

## Open questions

None.
