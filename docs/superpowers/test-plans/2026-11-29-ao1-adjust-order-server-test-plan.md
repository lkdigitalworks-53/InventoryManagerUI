# Test plan — AO1: the `adjustOrder` operation (server only, dormant)

Branch `feat/2026-11-29-ao1-adjust-order-server-op`. Design: `specs/2026-11-29-adjust-order-atomic-operation-design.md` (D-AO-1..10, Q-AO-1..5). Standard format (Skill 49).
Honesty note: this slice changes NO QML component and NO rules. It adds one op type and one shape check to `functions/lib/operationLogic.js`, a role gate to `functions/index.js`, and one line to the plain JS helper `qml/helper/FailureCause.js` (the Node suite loads it). Every Node test below was RUN in the sandbox: functions suite 2486 -> 2516, all green. The four emulator cases and CI are NOT run here (no emulator in the sandbox); CI is the oracle.

## 1. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `functions/test/operationLogic.adjustOrder.test.js` (new) | 26 | RUN 26/26 | V-1 op type and `adjustOrder:` namespace, older types untouched; V-2 accepted shapes (restocked return, exchange with repair batch, damaged return with no stock op, price-only, second adjustment, order with no `adjustments[]`, many products); V-3 entities (mint, second order, order create, supplier, whole-record inventory, staff, tombstone, deltas on order/ledger/supplier, feed row); V-4 ledger append-only (update, delete, create over a before, action with no before); V-5 `stock_batch` (other field, two fields, zero, update, delete, doc naming another id or none, null doc must not throw); V-6 floors and clamps on stock and batch (no floor, negative, non-number, null, other field, clamp; PR #225 sweep: a clamp on an INCREASE, even one that would not bite, is refused, a clamp on another field is ignored); V-7 movements (missing, receipt, adjustment, six reason kinds, one bad among good, wrong direction keeps its older code, second field, zero); V-8 order stays `completed` before and after, id kept, `before` not an object; V-9 `adjustments[]` +1 exactly, history untouched, wiped, rewritten, non-object entry; V-10 ledger row required, naming this order and itself, kinds; V-11 older error codes keep precedence; V-12 REGRESSION of the older types; V-13 MONKEY 1500 corruptions (never throws; anything accepted re-checked against independent invariants); B-1..B-3 apply (return, exchange with `sale`/`sales_return` rows and a repair batch, damaged return with no movement row); B-4/B-5 ALL OR NOTHING (stock or batch short: 409 `insufficient-quantity`, zero writes); B-6 stale order 409 `conflict`, restock before it NOT applied; B-7 missing order or existing ledger id; B-8 REPLAY (same id, writes nothing, one adjustment); B-9 lying movement quantity 409; B-10 size (60-line adjustment under the write ceiling, over the op cap refused); B-11 (PR #225 sweep F1) the real engine lifts a +1 batch restore with a clamp of 500 to 500, and the validator now refuses that request; G-1 source guard; G-2 DORMANT guard (no QML file sends it). |
| `functions/test/index.handlers.adjustOrderRole.test.js` (new) | 5 | RUN 5/5 | R-1 role grid (owner, admin, manager reach apply; staff 403 `role-not-allowed`, zero writes); R-2 malformed request is 400 for every role before the role question; R-3 REGRESSION: staff still sends completion, restock and create order; R-4 owner-only writes cannot ride in an adjustment for any role; R-5 source guard of the gate |
| `functions/test/failureCauseCodes.test.js` | C-1 +1 row (PR #225 sweep), RUN | the scan finds `invalid-adjustment` in `operationLogic.js` (now pinned in C-1, so a scan that stops matching cannot pass silently); it must be an app bug code in all four cause helpers |
| `tests/tst_FailureCause.qml` | R3b +1 data row (PR #225 sweep), CI only | `invalid-adjustment` is an app bug in the real QML engine for `forRejection` and `forRestock`, with the standard wording |

Hand mutants (35 applied one at a time to `operationLogic.js`, `index.js`, `FailureCause.js`, the three related test files run, source restored): mint ban, two orders, order action, ledger before and action, batch field, batch self id, batch doc object, batch create only, one field, zero delta, decrease sign, floor value, floor type, clamp, movements required, movement kinds, other entities, before completed, after completed, id kept, odd stored history, exactly one, new entry object, history kept, one ledger row, tx id, tx order, tx kinds, call not wired, op type removed, no gate, manager excluded, owner excluded, bug code removed. **34 of 35 killed (the first round left 5 alive: 3 became test rows, 2 were redundant checks and were deleted); 1 equivalent (mint ban: a mint op names an entity that the `order`, `supplier` or `inventory` branches already refuse), kept on purpose as an explicit, one-line defence.** PR #225 sweep: the clamp rule moved out of the decrease branch; the mutant "clamp checked on decreases only" (the PR's original code) fails V-6 and B-11 (RUN, red before the fix). Two redundant checks the first round found (`kind` tests that `action` and `deltas` already imply) were deleted, not tested.

## 2. Regression tests
- `completeOrder`, `restock`, `addProduct`, `createOrder` validate and apply exactly as before (V-12, R-3; the whole older suites pass untouched).
- `ENTITY_COLLECTIONS` and `OPERATION_ONLY_ENTITIES` unchanged (V-3, G-1).
- `failureCauseCodes` drift test passes with the new code classified.

## 3. E2E (real emulator, CI only)
`test/e2e/recordOperation.e2e.test.js` +4 (each seeds its own completed order, product and batch with the `opE2E-ao` prefix, and wipes its ledger row, audit rows and movement rows in `finally`):
- happy path: batch, stock, ledger row and order land together, a `sales_return` row is derived, one marker with `opCount` 4, a replay moves nothing and adds no second adjustment;
- stale order: 409 `conflict` at op 3, and the stock and batch ops before it are not applied;
- a stock decrease below zero: 409 `insufficient-quantity` at op 1, the batch restock before it rolled back;
- shape on the real endpoint: a reopen (status `pending`), a decrease with no floor, a stock delta with no movements and (PR #225 sweep) a batch increase with a clamp are each 400 `invalid-adjustment` with the right `opIndex`, no marker, nothing written.

## 4. Rules
Unchanged (the Admin SDK write skips them).

## On-device test plan (Taher, after merge; functions deploy only, NO app build)
The app does not send `adjustOrder` yet (AO3). Prerequisites: P1 signed in as owner on the dev tenant; P2 Firestore console open on `tenants/<t>`; P3 one COMPLETED order with one product line of quantity 2, and that product with stock 5; P4 an owner ID token for `curl`; P5 (for step N3) a second login with the `staff` role.

### Happy path (regression of the shared endpoint)
1. In the app, open the completed order and return 1 unit (Edit Order, quantity 2 to 1, reason, Restock). This is the OLD path. Expect: stock +1, a return row in the product history, the order shows quantity 1 and one entry in its adjustments. Same as before the deploy.
2. Complete a new pending order and restock a product by 2 (the other operations). Expect both work.

### Smoke of the new type (optional; `curl` with the owner token; undo by hand afterwards)
3. POST `recordOperation` with `opType: "adjustOrder"`, `requestId: "adjustOrder:smoke1"` and the four ops of the design (a `stock_batch` delta +1, an `inventory` delta +1 with `movements: [{kind: "sales_return", qty: 1}]`, a `transaction` create of kind `return`, the `order` update with `before` = the stored doc and `after` = status completed, one more `adjustments[]` entry). Expect 200; the batch, stock, `transactions/<id>`, the order and `audit_log/adjustOrder:smoke1` all changed; `stock_movements/adjustOrder:smoke1~1~m0` has kind `sales_return`. Send the same body again: 200 with `idempotentReplay: true` and nothing changed.

### Negative
- `opType: "adjustorder"`: 400 `unsupported-op-type`. A request id not starting `adjustOrder:`: 400 `invalid-request-id`.
- Same smoke with the order `after.status` = `pending`: 400 `invalid-adjustment`, opIndex = the order op.
- Same smoke with no `transaction` op: 400 `invalid-adjustment`.
- Same smoke with the stock delta's movement kind `loss`: 400 `invalid-adjustment`.
- Same smoke with `clamps: {qtyRemaining: 500}` on the batch delta +1: 400 `invalid-adjustment`, opIndex 0, the batch unchanged (PR #225 sweep F1).
- Same smoke with `before` of the order edited by one letter: 409 `conflict`, nothing changed (not even the stock).
- Same smoke with a stock delta of `-99` and `floors: {stock: 0}`: 409 `insufficient-quantity`, nothing changed.
- N3: with the STAFF token, the happy smoke: 403 `role-not-allowed`, nothing changed. With the staff token, a restock and a completion smoke still pass.

### Edge cases
- An order that has never been adjusted (no `adjustments` field at all): the smoke passes with a one-entry array.
- Two smokes with DIFFERENT request ids sent against the same `before`: the second is 409 `conflict`.

### Affected areas
Order Edit/return/exchange (old path), order completion, restock, add product, new order, Activity feed (unchanged), stock movements history.

### Regression
Return one unit through the app twice in a row on two orders: both work, no toast about permissions.

### Monkey
Send the smoke 20 times with fresh request ids and a refreshed `before` while using the app normally on a second device for 2 minutes: no half-applied adjustment (every batch, stock, ledger and order change from a request is present or none is).

### Not testable on device until AO3
The app's use of the operation, the offline and conflict wording, the import path.

## 5. CI result
CI RUN green on PR #225 @ `c5736cb` (branch merged with main @ `dd67b79`): 6195/6195 (QML 3422, Functions 2516, Rules 129, E2E 128; the four AO1 emulator cases ran and passed, E2E 124 to 128). Deploy steps skipped. Later commits on the branch are docs only.

PR #225 sweep (2026-11-30): functions 2517/2517 RUN (+1 case, B-11; V-6 +6 rows), CI scripts 1199/1199 RUN. QML (+1 data row) and the emulator (+1 row in the shape case) are CI only: the sweep's CI result is read on the PR.
