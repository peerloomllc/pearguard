# Bump policy version and send policy:ack on child app:decision

**Goal** - Make single-app approve/deny decisions (`app:decision`) advance the child's `policy.version` and send `policy:ack` so co-parents accept the relayed policy and the deciding parent clears its pending indicator.

**Tier** - T2. Adds an optional `version` field to `app:decision`, bumps `policy.version` in child `handleAppDecision` and sends an existing `policy:ack` message back to the deciding parent.

## Today

When a parent approves or denies one app via `app:decide` (`src/bare-dispatch.js:2119-2141`), the parent increments its local `policy.version` (for example v5 to v6) and sends `{ type: 'app:decision', payload: { packageName, decision } }` without a version.

On the child, `handleAppDecision` (`src/bare-dispatch.js:2666-2688`) updates `policy.apps[packageName].status` without incrementing `policy.version` (it stays v5), sends no `policy:ack` and relays v5 to all parents. Co-parents reject the relay because `shouldAcceptRelayedPolicy` requires `incoming.version > local.version` (`5 > 5` is false), and the deciding parent stays stuck showing `policyPending: true` (`ackedPolicyVersion < policyVersion`) until the next full policy push.

## Scope

1. **Parent `app:decide` (`src/bare-dispatch.js`):**
   - Include `version: policy.version` in the `app:decision` payload: `{ packageName, decision: d, version: policy.version }`.
2. **Child `handleAppDecision` (`src/bare-dispatch.js` and `src/bare.js`):**
   - Accept optional `senderKey` and `replyToSender` parameters (passed from `src/bare.js` as `msg.from, sendToPeer`, matching `handlePolicyUpdate`).
   - Advance `policy.version` to `typeof payload.version === 'number' ? Math.max((policy.version || 0) + 1, payload.version) : (policy.version || 0) + 1`.
   - Persist the updated policy, push to native enforcement and emit `policy:updated`.
   - Send `{ type: 'policy:ack', payload: { version: policy.version, at: Date.now() } }` to `senderKey` via `replyToSender`.
   - Relay `stripAppIcons(policy)` via `sendToAllParents` so co-parents at v5 accept v6 (`6 > 5`).

Unchanged:

- Hyperbee key names and schema.
- `apps:decideBatch` (already sends full `policy:update`).
- `shouldAcceptRelayedPolicy` and `recordPolicyAck`.
- UI components.

## Compat

- **New parent + old child:** Safe. Existing child builds ignore the extra `version` field on `app:decision` and behave as they do today.
- **Old parent + new child:** Improved. Missing `payload.version` falls back to `(policy.version || 0) + 1`, so co-parents still accept the relay and `policy:ack` still reaches the deciding parent.
- **Migration:** None needed.

## Verify

- Unit tests in `tests/bare-dispatch.test.js` covering:
  - `app:decide` sends `version: policy.version` in `app:decision`.
  - `handleAppDecision` bumps `policy.version` (both with and without `payload.version`), relays the bumped version via `sendToAllParents` so `shouldAcceptRelayedPolicy` accepts it on a co-parent, and replies with `policy:ack` to the deciding parent.
- `npm run verify` passes (lint, Jest, desktop smoke tests and all four bundles).

## Rollback

Revert the PR commit. No persisted schema changes to undo.

## Open questions

None.
