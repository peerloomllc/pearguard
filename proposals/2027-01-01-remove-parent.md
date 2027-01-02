# Remove another parent

**Goal** - Let a paired parent remove another paired parent from a child device without dropping supervision or re-pairing the child.

**Tier** - T3. Changes authorization, revocation semantics, peer-block handling and wire messages.

## Current state (verified in code)

- Parents never connect directly to each other. `src/bare.js` (lines 1544-1551) ignores `hello` from a fellow parent.
- The child device stores every authorized parent under `peers:{parentPublicKey}` and emits `parent:added` on new pairings (`src/bare.js`, lines 1962-1976).
- Parents have no stored list of co-parents. `parent:added` only creates a 7-day `alert:` row without storing `parentKey` (`src/bare.js`, lines 1237-1263).
- `PARENT_ONLY_MESSAGES` (`src/bare.js`, line 74) drops `unpair` on parents. Sending `unpair` to a pre-1.0.35 parent would be worse: its `unpair` handler had no `mode` guard (`src/bare.js`, lines 1286-1340) and could call `resetChildDevice()`, wiping that parent's identity and settings when it only had one child.
- `handlePolicyUpdate` (`src/bare-dispatch.js`, lines 2787-2789) merges `pinHashes` from existing and incoming policies, so a stale push can restore a removed parent's PIN hash unless blocked keys are filtered out.

## Scope

What changes:

- **New wire messages:**
  - `parents:sync` (child to each paired parent): `{ childPublicKey, parents: [{ publicKey, displayName, pairedAt, isOnline }] }`. Sent on parent `hello`/reconnect and after any parent add or remove.
  - `parent:remove` (parent to child): `{ targetParentKey, requestedAt }`.
  - `parent:removed` (child to removed parent and remaining parents): `{ childPublicKey, parentKey, displayName, removedBy, removedByName, removedAt }`. To the removed parent it means "you were removed"; to remaining parents it creates a 7-day alert and refreshes the parent list.
- **New parent dispatch methods:**
  - `child:listParents` (reads `childParents:{childPublicKey}`).
  - `parent:remove` (stores `parentRemovePending:{childPublicKey}:{targetParentKey}`, sends `parent:remove` if the child is online and replays on reconnect).
- **New Hyperbee keys** (all added to `MUST_KEEP_PREFIXES` in `src/bare.js` and `CHILD_RECORDS` in `src/bare-dispatch.js`):
  - Parent: `childParents:{childPublicKey}` and `parentRemovePending:{childPublicKey}:{targetParentKey}`.
  - Child: `parentRemoved:{removedAt}:{parentKey}` (7-day replay record matching `parentAdded:`), plus reusing `blocked:{targetParentKey}` with `{ parentKey, blockedAt, removedBy, removedByName }`.
- **Child enforcement:**
  - Add `parent:remove` to `PARENT_ONLY_MESSAGES` so a parent drops it, and guard the child `parent:remove` handler with `if (mode !== 'child') break`.
  - Serialize `parent:remove`, `unpair` and parent-adding `handleHello` mutations on the child with `withPolicyLock('__child_parents__', ...)`.
  - On removal: delete `peers:{target}`, `appsSig:{target}`, `pendingParent:{target}` and `parentPeers.get(target)`; write `blocked:{target}`; delete `policy.pinHashes[target]` and bump `policy.version`; leave `parentTopic` only if no remaining `peers:` record uses it; destroy the target connection after sending `parent:removed`; send updated `parents:sync` and `parent:removed` to remaining parents; call `eraseDeleted()`.
  - Filter out any `blocked:{key}` entry inside `handlePolicyUpdate` when merging `pinHashes`.
  - When `handleHello` in child mode rejects a blocked parent, send only `parent:removed` (never `unpair`).
  - When a parent receives `parent:removed` for its own key from `msg.from`, delete `knownPeerKeys` and call `forgetChild(db, msg.from)`, leave the topic if unused, keep a 7-day `parent_removed` alert (same `isLeftover` exception as `leave_committed` in `src/bare-dispatch.js`, lines 3440-3450), do not write `blocked:{childPublicKey}` (same choice as `leave:committed`), call `eraseDeleted()` and emit `child:unpaired` to the UI.
- **Re-pair support on the child:**
  - Update `isBlockClearedByFreshInvite` (`src/bare-dispatch.js`, lines 4169-4181) so child mode clears `blocked:{parentPublicKey}` when `pendingParent:{parentPublicKey}` exists with `ts > blockedAt` (written by `acceptInvite` only after passing `checkAddParent` and the remaining parent's PIN).
- **UI:**
  - Add a "Parents" section in `src/ui/components/AdvancedTab.jsx` showing synced co-parents with a Remove button and confirmation modal (stating that removing takes effect immediately and reminding the parent to change their PIN if shared). If no `parents:sync` has arrived yet (older child), show no remove buttons.
  - Handle `parent_removed` alert rendering in `src/ui/components/ActivityTab.jsx` and `src/ui/components/Dashboard.jsx`.

What does not change:

- No parent-to-parent direct connections.
- No child-side "remove a parent" button (the child keeps its existing PIN-gated `Remove supervision` flow in `src/ui/components/Profile.jsx`).
- No changes to `child:unpair` or `policyArchive:`.
- No desktop UI changes (`desktop/` shares `src/bare.js` and `src/bare-dispatch.js`, so it gets the child-side logic automatically; `desktop/src/main/child-methods.js` stays unchanged).

## Authorization rules

- All paired parents hold equal authority today (no owner role exists in `peers:`).
- Any currently paired, non-blocked parent (`msg.from` in `peers:` and absent from `blocked:`) may send `parent:remove` for another parent (`targetParentKey !== msg.from`).
- Self-removal through `parent:remove` is rejected; removing oneself stays on `child:unpair`.
- Removal is immediate once the child processes the signed request (no waiting period and no extra PIN check), so a lost or stolen parent phone can be revoked right away. Remaining parents receive a 7-day `parent_removed` alert naming who removed whom, plus a reminder to change shared PINs.
- Concurrent mutual removal: serializing under `withPolicyLock('__child_parents__', ...)` ensures the first request processed wins. The second request arrives after its sender has been deleted from `peers:` and written to `blocked:`, so it is rejected and the child cannot end up with zero parents.

## Last-parent guard

- The child refuses `parent:remove` if deleting `targetParentKey` would leave fewer than 1 paired parent (`remaining.length < 1`).
- If `targetParentKey` is already absent from `peers:` (retry after a lost confirmation), the child treats it as idempotent and replies with the current `parents:sync` (and `parent:removed` if `blocked:{target}` records the removal) without failing or removing anyone else.
- Deleting a stale duplicate record left by a past re-pair (`#151`) leaves the real parent intact; the guard still blocks removing the last remaining `peers:` record.

## Edge cases

- **Offline target parent:** Removed immediately on the child. When it reconnects later, `handleHello` sees `blocked:{target}`, sends `parent:removed` and destroys the socket after 500 ms.
- **Offline child:** The requesting parent persists `parentRemovePending:{child}:{target}`, shows "Removal pending" in the UI, replays `parent:remove` on reconnect in `handleHello` and clears the pending key when `parents:sync` confirms `target` is absent (or `parent:removed` arrives).
- **Removed parent's PIN:** Deleting `policy.pinHashes[target]` on the child and stripping `blocked:` keys inside `handlePolicyUpdate` revokes that parent's PIN hash immediately and stops stale policy pushes from restoring it. If both parents shared the same PIN string, the remaining parent's alert prompts them to change it.
- **Shared swarm topic:** The child leaves `parentTopic` only when no remaining `peers:` record references it.
- **Accidental removal and re-pair:** Re-inviting the removed parent via a fresh parent-hosted `/join` invite (with a remaining parent's PIN on the child) creates `pendingParent:{target}` with `ts > blockedAt`, clearing `blocked:{target}` in `isBlockClearedByFreshInvite`. Child-hosted QR invites already clear `blocked:` via `pendingInviteTopic:` matching `incomingTopic`. Because the removed parent did not write `blocked:{child}`, it can rejoin cleanly.
- **Child only has 1 real parent plus 1 stale dead record from an old re-pair:** Removing the stale record works. Removing the real parent while only a stale record exists would lock parents out until the child uses PIN-gated `Remove supervision` or reinstalls; the confirmation modal warns to confirm the right parent entry (showing `pairedAt` and online status).

## Backward compatibility

- **Old parent + new child:** Old parents ignore `parents:sync` and `parent:removed`. If a new parent removes an old parent, the child deletes `peers:{old}` and writes `blocked:{old}`, so the old parent is fully cut off on the child even though its own UI keeps a stale row until cleared or updated. It never receives `unpair`, so it will not wipe itself.
- **New parent + old child:** Old children ignore `parent:remove` (falls into `peer:message`) and never send `parents:sync`, so the new parent shows no Remove button for that child.
- **Migrations:** None. Existing pairings receive `parents:sync` on their next reconnect.

## Rollback

- Revert the commit and ship a patch.
- No existing Hyperbee keys change shape.
- Extra `childParents:`, `parentRemovePending:` and `parentRemoved:` keys are harmlessly ignored by older code.
- Any parent already removed before rollback stays in `blocked:` on the child; re-pairing via a fresh invite on a reverted child works through a child-hosted QR invite (or `child:clearBlocked` if needed).

## Verify

- **Jest** (wrapped in `systemd-run --user --scope -q -p MemoryMax=20G -p MemorySwapMax=0`):
  - Authorization rejects unknown peers, `mode === 'parent'`, self-removal and last-parent removal.
  - Idempotent retry when target is already gone.
  - Concurrent mutual `parent:remove` keeps exactly one parent.
  - `policy.pinHashes[target]` is removed and not restored by a stale `policy:update` push.
  - `handleHello` sends `parent:removed` (never `unpair`) to a blocked parent.
  - `isBlockClearedByFreshInvite` clears `blocked:{target}` only on a newer `pendingParent:{target}` (child mode) and not on unrelated invites.
  - `forgetChild` and `isLeftover` handle new keys and keep `parent_removed` alerts for 7 days.
  - Parent UI tests for `AdvancedTab` (list, pending state, confirmation, last-parent disabled) and `ActivityTab`.
- **P2P harness** (`npm run test:harness`, new scenario `29-parent-removes-parent.js`):
  - Mom and Dad paired with Sam (child).
  - Mom removes Dad while Dad is online: Dad loses Sam and sees the alert; Mom cannot remove herself as last parent.
  - Re-pair Dad, take Dad offline, Mom removes Dad, bring Dad back online: Dad receives `parent:removed` and is rejected.
  - Take Sam offline, Mom queues removal, bring Sam back: replay removes Dad and clears `parentRemovePending:`.
  - Mom removes Dad, then re-invites Dad with Mom's PIN: Dad rejoins cleanly.
- **Devices** (after merge hold clears and shared devices are free):
  - Two parents plus child (Android emulator + TCL for real LAN peer, plus iOS Simulator/iPhone SE for iOS parent) confirming UI copy, alert banner and reconnect behavior. Check `free -g` and `nvidia-smi` first and run `/home/tim/peerloomllc/reap-gradle.sh` after Gradle builds.
- **Canonical gate:** `npm run verify` wrapped in the 20 GB `systemd-run` scope.
- **Docs after ship:** Add `DECISIONS.md` entry, `reviews/YYYY-MM-DD-remove-parent.md` and update `p2p-wiki/` per Constitution §6 and §7.

## Open questions

None blocking. Decided on 2027-01-01 by Tim: immediate removal (no waiting period) and confirmation modal only (no extra PIN prompt on the removing parent's phone).
