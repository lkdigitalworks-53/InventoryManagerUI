# Test plan: AO3b, a completed-order edit is one `adjustOrder` operation (the wire)

Branch `feat/2026-12-05-ao3b-adjust-order-wire`. Design: `specs/2026-12-06-ao3b-adjust-order-wire-design.md` (owner decisions in its section 1, guards G-A..G-E in section 4). Builds on AO1 (server), AO2/AO2b (planner), AO3a (`AdjustFlow`).
Honesty note: this slice changes what the app sends and what a person sees. The Node tests RAN in the sandbox: they execute the real function bodies of `DataModel.qml` and the stores inside a vm against the real server code (`functions/lib/operationLogic.js`) with a fake database. The QML tests were NOT run (no Qt in the sandbox, by rule): CI is the oracle, and the result is recorded in section 5 once read. Nothing was built or run on a device.

## 1. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `functions/test/adjustWire.test.js` (new) | 29 | RUN 29/29 | W-1 a return is one awaited request, nothing local before the answer, then every store mirrors the server, announced once; W-2 the next edit plans on the answer; W-3 tax changed after completion keeps the ledger tax and total (G-E); W-26 a field the app does not model is no conflict; W-4..W-6 refusals send nothing (offline, not completed, unknown order, ledger or stock loading, too much stock, queued completion, parked write); W-7 no change; W-8 role; W-9/W-10 junk and array-like lines; W-11/W-12/W-13 the hold (second edit, reopen, plain save; survives a relaunch; the sheet's pre-check); W-14..W-18 conflict, stock ran out, role gate 403, unreadable answer, replay; W-19..W-21 queued, queued then rejected, discard, relaunch; W-22 deleted product; W-23 import route; W-24 envelope write then edit; W-25 monkey (200 rounds); P-1..P-3 source pins (late answers routed, sign-out clears, hold before `onUpdateOrder`; the screens listen; the import summary) |
| `functions/test/restockHold.test.js` | A-1, A-2 added | RUN | a queued edit holds its products like a queued restock |
| `functions/test/adjustFlow.test.js` | KI 242 case | RUN | the too-big text has no counts |
| `functions/test/operationLogic.adjustOrder.test.js` | G-2 now "wired" | RUN | only `DataModel.qml` sends the operation and reaches `AdjustPlan` and `AdjustFlow` |
| `.github/scripts/__tests__/orderCasBase.test.js` | CB-18, CB-18b, CB-24 | RUN | `serverImageOf` is a copy, `applyRemoteOrder(doc, true)` keeps the server's tax and total |
| `tests/tst_DataModel_adjustOrderAtomic.qml` (new, CI) | 28 functions | not run here | the same behaviours through the real QML `DataModel`, `Gateway` and `OutboxStore`: return, damaged return (both movements), exchange, whole-line removal, added unit as a floored sale movement; every refusal; one edit at a time; the hold on `updateOrder`; rejection, conflict, replay, unreadable answer; no answer in time then a late answer (applied once), a late rejection, a discard; the signal route (`logic.adjustOrder`), staff refused, the import route; a 40-step monkey that checks units are conserved |
| `tests/tst_DataModel_discountEditTax.qml`, `tests/tst_OrderMetadataEditPreservesConsumption.qml`, `tests/tst_DataModel_movementKinds.qml` | 3, 6, 2 | not run here | the three old-path tests now answer the operation (or keep only the reopen cases) |
| `tests/tst_DataModel_adjustOrderSyncGuard.qml`, `tests/tst_OrdersStore_applyAdjustment.qml` | deleted | | their guards are cases of the new file; the method they tested is deleted |

**Hand mutants** (Node wire file): checked by removing or inverting one decision at a time; all caught, and the one first-run survivor (`serverImageOf` replaced by `getById`) became W-26.
**The monkey:** W-25 runs 200 random rounds of edits and server answers and checks that local state mirrors the server after every applied answer, one edit is in flight at a time and nothing is applied twice. The QML monkey (`test_monkey_random_edits_conserve_units`) checks units are conserved over 40 random quantities.

## 2. Regression tests
Whole functions suite: 2787/2787. CI scripts: 1255/1255. The old `_tryAdjustOrder` expectations that still hold (return, exchange, discount tax, consumption after a metadata edit, reopen movements) were moved, not dropped. The completion path, restock, add product and create order are untouched (their suites pass unchanged).

## 3. E2E
`test/e2e/tst_ReturnAfterMetadataEditE2E.qml` now sends the return as one operation to the emulator (waits for the queued rename first, goes online for the call, expects `applied`, no CAS conflict, order total 0 in the emulator, revenue and profit net to 0). `recordOperation.e2e.test.js` AO1 cases (server side) unchanged. CI only.

## 4. Rules
None changed.

## On-device test plan (Taher). Prerequisite: a build of this branch (CI builds it; I did not build or run the app). The Cloud Functions for adjust order are already deployed (your answer 2026-12-06).
Use an owner or manager account. A completed order with 3 lines (A x2, B x1, C x3) helps; note each product's stock first (Inventory list) and open the Stock register for A.
### Happy path
1. Orders > open the completed order > "-" on A once > Save > Confirm (reason Return, Restock). Expect: the sheet closes at once, toast "Saving the order edit...", then toast "Order updated". The order shows A x1, new total, one entry in the adjustment history. A's stock is +1; the Stock register has one `sales_return` row "Return - order <id>".
2. Same with condition Damaged. Expect: stock does NOT change; the register shows a `sales_return` +1 and a `write_off` -1 row ("Returned damaged - order <id>").
3. Exchange: remove one A, add one D. Expect: A +1, D -1, a `sale` row "Exchange / modify - order <id>".
4. Change a price and a discount on one line. Expect: total and tax move; no stock change; Analysis revenue follows the new total.
5. Remove the last line of a line (to 0). Expect: line gone, stock back, the order total drops by that line.
### Negative
- Turn on airplane mode, open a completed order, change a line, Save. Expect: before the confirm sheet, "Editing a completed order needs an internet connection. Connect and try again". Nothing changes.
- Add more units of a product than its stock. Expect: a message naming the product and the stock; nothing sent.
- Sign in as staff: no edit of a completed order is offered, or the tap says you have no permission.
- Two devices: open the same order on both, edit on the first, then on the second (without reopening). Expect: an "Action Blocked" message that the order changed; reopen shows the first device's edit; nothing doubled.
### Edge cases
- Slow link (throttle to a bad connection) so the answer takes longer than a few seconds. Expect: toast "Order edit saved. The order updates when it syncs"; while it waits, opening the same order again and tapping Save shows "An edit of this order is still being saved. Wait until it syncs, then try again"; reopening it (status to pending) is refused with the same words; editing or deleting product A in Inventory is refused. When it syncs: "Order updated" and the numbers change once.
- Kill the app while the edit is queued, relaunch online. Expect: the edit is delivered once; the order, stock and register change once; a toast says "Order updated". A repeated launch changes nothing.
- A product deleted after the sale: return its line. Expect: "Saved. Not put back in stock, because the product no longer exists: <name>", no stock change for it.
- A product's tax changed after the sale, then return one unit: the order tax and total stay at what the ledger booked, not a recomputed number (design G-E).
- Reason or note containing `{{`: expect the "Remove any {{ or }} from the reason and the note" refusal.
- Import overwrite of a completed order (Import preview > Overwrite): the summary lists failed edits with the first real cause, and counts edits still syncing; no "insufficient stock" for other causes.
### Affected areas
Orders list and detail, Confirm sheet, Inventory (stock and the product hold), Stock register, Analysis (revenue, profit, sold), Import summary, the sync sheet (a stuck edit shows there: Retry or Discard).
### Regression
Complete a pending order; reopen a completed order that has no queued edit (stock returns); add a product; restock; create an order; delete a pending order; CSV import of new orders. All as before.
### Monkey
Two minutes of rapid return / exchange / price / discount edits on three orders, toggling airplane mode now and then, force-closing once. Expect: no crash; every Stock register row matches a toast; after everything syncs, stock and totals match what the register adds up to; no order is edited twice.

## 5. CI result
Recorded once read (QML is unverified until then).
