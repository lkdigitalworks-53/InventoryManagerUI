# AO3b: wire the completed-order edit to one `adjustOrder` operation (design)

Status: DESIGNED 2026-12-06, being built on `feat/2026-12-05-ao3b-adjust-order-wire`. Extends section 3 of `2026-12-01-ao3-adjust-order-wire-design.md`.

## 1. Owner decisions (2026-12-06)
| Q | Answer |
|---|---|
| What happens to the confirm sheet while the server answers? | **Close and toast**: the sheet closes at once; a refusal pops up later and the person redoes the edit. (My recommendation was "sheet stays busy"; the cost accepted is that a refused edit is retyped.) |
| KNOWN-ISSUES 242 (numbers in the too-big refusal) | **Drop the numbers**; they go to the app log. |
| Are the Cloud Functions on main (adjust order, damaged return) deployed? | **Already deployed.** |

## 2. Flow
`DataModel._tryAdjustOrder(orderId, newLines, reason, condition, note, callback, onSent)`; `callback(ok, status, message)` with status `applied | noop | queued | replayed | unconfirmed` (or `ok: false`).

1. Order exists and is `completed`; online (`OFFLINE_TEXT`); `guardText` (live wait, queued/parked `adjustOrder`, queued or open completion).
2. `AdjustFlow.makeInput` from `OrdersStore.serverImageOf`, `TransactionStore.forOrder`, `InventoryStore`, `StockBatchStore`; `AdjustPlan.build`.
3. Refusal: `refusalText`. No-op: no request. A parked write on any `opRecords` entry: `PARKED_TEXT`.
4. One `Gateway.recordOperation("adjustOrder", ops, key, {awaitServer: true})`, then `onSent()`.
5. Applied: `reflect`, then batches created, batch quantities, stock, ledger rows, order (last). Replay or unreadable answer: re-read all four stores (D-AW-6). Rejected: `failureText` + `rereadScope`.
6. Answers that arrive later (queued, relaunch) go through the existing `Connections` on `Gateway`; a settled latch stops a live answer being handled twice (restock pattern).

## 3. UI ("close and toast")
New `Logic.orderAdjustNotice(message)` shown by `Main.qml` as a toast: sent ("Saving the order edit..."), applied (`doneText` or "Order updated"), no-op, queued, replayed. Unconfirmed answers and every failure use the existing "Action Blocked" dialog (`errorOccurred`).

## 4. Guards the swap makes necessary (not in the AO3 plan)
The old path changed local data at once. The new one waits for the server, so there is a window where the local order is stale.
| Id | Risk | Guard |
|---|---|---|
| G-A | Reopening an order with a queued edit reverses the OLD lines: stock, batches and ledger go wrong. | `onUpdateOrder` refuses every write of an order with an `adjustOrder` waiting, in flight or parked. New `Logic.orderUpdateRefused(orderId, message)` so the order sheet stops spinning and shows why. The sheet also checks before it opens the confirm sheet (offline, busy). |
| G-B | No feedback between Confirm and the answer. | "Saving the order edit..." toast at send. |
| G-C | Import summary says "insufficient stock" for every failed overwrite. | Summary shows the first real cause and counts edits still syncing. |
| G-D | A product edit or delete while the edit is queued changes the `before` the server compares, or batch quantities. | `InventoryStore.updateRefusal` / `deleteProduct` refuse while an `adjustOrder` touches the product (same family as the restock hold). |
| G-E | `applyRemoteOrder` recomputes totals from the lines; the server's tax and total come from the ledger and can differ (tax changed after completion). | `applyRemoteOrder(doc, keepStoredTotals)`: the adjust path keeps the server's `tax` and `total`. |

## 5. Rejected alternatives
- **Optimistic local apply with undo** (as order completion does): a second copy of the planner's effects plus an undo for each; Q-AO-3 already refuses offline, so the window is short. Not worth the risk.
- **Keep the old path as an offline fallback**: two write paths for the same money; the reason for this slice is to have one.
- **Sheet stays busy until the answer**: owner chose close and toast.

## 6. Deleted
Old body of `_tryAdjustOrder`, `OrdersStore.applyAdjustment`, `_findLine` if unused. `TransactionStore` builders stay (drift tests, reopen path).

## 7. Parity kept on purpose
KNOWN-ISSUES 204 (refund rate from the newest sale row) and 205 (flat discount not scaled) are unchanged.

## 8. Out of scope, logged in KNOWN-ISSUES
- `_clone()` re-normalises every order, so a later local write recomputes an adjusted order's tax and total from its lines (existed before this change).
- Old-shape order documents (`qty` instead of `quantity`, lines without tax fields) are refused by the planner.
- Completing another order, or later import rows, can plan on stale local batches while an edit is queued (server floors protect the data).
- KNOWN-ISSUES 241 (server side) stays open.

## 9. Changes from the PR #239 review (2026-12-07)
- **G-E was too weak.** `applyRemoteOrder(doc, true)` kept the ledger's tax and total only until the next `_clone()`. The rule now lives in `OrdersStore._normalizeOrder` (completed and adjusted: stored numbers win) and `buildOrderUpdate`; the flag is gone (KNOWN-ISSUES 262).
- **G-F (owner): a sale waits.** Completing an order with a product that a queued edit touches is refused with `adjustPendingSaleMessage`, the same family as the queued restock.
- **G-G (owner): items and details are saved separately** on a completed order (KNOWN-ISSUES 269).
- The sheet's pre-check also covers a completion that is still syncing.
