# AO2: the adjust-order client plan (pure helpers, dormant)

Branch `feat/2026-12-01-ao2-adjust-order-client-plan`. Server contract: `specs/2026-11-29-adjust-order-atomic-operation-design.md` (AO1, merged in PR #225; D-AO-1..10 and the carried requirements C-AO-1..4). This slice is the client's PURE layer only, in the shape of NO2 (create order) and R2 (restock): nothing sends the operation, no QML component or store changes, so nothing visible changes on a phone. AO3 wires `DataModel._tryAdjustOrder` to it.

## 1. What is built

| Piece | File | What |
|---|---|---|
| Keys and ids | `qml/helper/OperationKeys.js` | `adjustOrderNonce`, `adjustOrderKey`, `isAdjustOrderKey`, `adjustTxId(nonce, "r"/"s"/"pa", n)`, `adjustRepairBatchId(nonce, n)` (C-AO-2: literal ids from the operation nonce, so a replay produces the same ids and two adjustments never collide) |
| Planner | `qml/helper/AdjustPlan.js` | `build(input)`, `reflect(results)`, `totalsFromEntries(entries, orderId)` |
| Wording | `qml/helper/FailureCause.js` | `forAdjustOrder(rejection, name)` |
| Label | `qml/helper/DescribeItem.js` | `adjustOrder` reads "Order edit" |
| Tests | `functions/test/adjustPlan.test.js` (40), `tests/tst_AdjustPlan.qml` (14), +4 rows in existing twins | see the test plan |

`build()` reproduces what `DataModel._tryAdjustOrder` does as about a dozen independent calls, with the SAME arithmetic (`OrderAdjust.diffLines/restorePlan/survivingConsumption`, `OrderMath.allocate/refundPerUnit/spread*`), as ONE op list: batch restores and takes, stock deltas that NAME their movements (`sales_return`, `sale`), one ledger row per change, the order update. It returns `{ ok, noop }`, a plan, or a refusal with a reason.

## 2. Decisions (all vetoable in the PR; defaults are what is built)

| # | Decision | Chosen | Alternative and why not |
|---|---|---|---|
| D-AJ-1 | Order totals (subtotal, discount, tax breakdown) | The caller injects `computeTotals` (AO3 passes `OrdersStore.computeOrderTotals`) | Extract `computeOrderTotals` into a helper now. Cleaner (one author) but it edits a production write path I cannot run here; do it in its own slice. Tests run the REAL store body through the hook, so parity is proven |
| D-AJ-2 | Ledger row builders | Pure builders inside `AdjustPlan.js`, pinned key for key and value for value to the REAL `recordReturn`, `recordPriceAdjust`, `buildSaleDocs` (tests D-1..D-3) | Refactor `TransactionStore` to expose pure halves. Same reason as D-AJ-1. Cost: two authors until a consolidation slice, held honest by the drift guards |
| D-AJ-3 | `refundAmount` | Rounded to cents | Keep the raw float of today. The raw sum of `(net + tax) / qty * n` carries noise (20.9895 for 20.99) and is stored on the order's `adjustments[]`; rounding is the number the cashier hands over |
| D-AJ-4 | Return of a deleted product | Written off: the ledger row is written, nothing is restocked, `notRestocked` names the product so AO3 can say so. Adding units of a deleted product is REFUSED (`product-gone`) | Refuse both. Today the return is written off and the add is silently skipped (nothing deducted: units given away free). Refusing the add fixes a real hole; refusing the return would trap an order |
| D-AJ-5 | A lineage batch that is gone, or a pre-FIFO line | A clearly labelled SELLABLE repair batch with a literal id (what `restoreFifo` / `topUpOldest` made, now with a deterministic id) | Skip the restore: stock would exceed the batch total forever |
| D-AJ-6 | Order with no `sale` row in the ledger | `tax` and `total` come from the lines and `legacyTotals: true` is returned | Today `totalsForOrder` always returns an object, so the order's total becomes the sum of the NEW rows only (see KNOWN-ISSUES 189). Dev state has no such orders; the fallback costs 3 lines |
| D-AJ-7 | Inputs the old path let through | Refused with a reason: duplicate or key-less lines, fractional or negative quantities, price above 1e9, bad discount, condition other than "", restock, damaged, braces in any stored string (`reserved-text`), stock too low (the old wording), a ledger not fully read | Keep lenient. Each of these either throws late on the server (a stuck write after the screen said done) or stores something the app cannot read back |
| D-AJ-8 | Nothing to adjust | `{ ok: true, noop: true }`, nothing is sent (C-AO-1: the server refuses an adjustment with no ledger row) | Send and let the server refuse |
| D-AJ-9 | `reflect(results)` | Reads ONLY the server's answer (works after a relaunch, when the plan is gone); refuses anything that is not exactly one order update plus at least one ledger row | Trust the plan. A half-understood answer must never reach the local store |
| D-AJ-10 | One batch restored by two lineage entries | One delta (merged) | Two deltas on one doc: the server accepts it, but fewer ops stay under the 200 cap |
| D-AJ-11 | Ledger rows' `date` | The caller passes the person's local day; the planner reads no clock | Format a date inside: not pure |
| D-AJ-12 | Op count | Over 200 refused here (`too-many-ops`, the person-facing text plus a count) | Let the server answer `operation-too-large` |

## 3. Input contract

`build({ key, order, newLines, reason, condition, note, actorUid, now, date, ledger, ledgerComplete, inventory, batches, computeTotals })`.
`order` is the stored order exactly as the store holds it (it is the compare-and-set `before`). `ledger` is that order's entries in the store's order (NEWEST FIRST: `firstSaleEvent` depends on it). `ledgerComplete` is true only when the whole ledger was read (`TransactionStore.hasMore` false): the order's tax and total are summed from it. `batches[productId]` is oldest first and includes zeroed batches. The input is never modified.

## 4. Things the sweep of the old path showed (not fixed here; KNOWN-ISSUES 188..193)

The planner copies four behaviours of the old code on purpose, for parity, and the tests pin them: the refund rate reads the NEWEST sale row of the product (190), a flat line discount does not scale when quantity drops (191), `_stampedCategoryFor` is first-match (harmless), and the order's tax and total come from the ledger sum. They are listed so AO3 and the owner can decide with the money in view.

## 5. Questions for the owner (defaults in bold; none blocks the merge)

- Q-AJ-1 (money): AO3 should keep parity with 190 in its first PR **(yes)**, then a separate slice changes the refund to the weighted average of ALL sale rows of the product, if you rule that the current rate is wrong.
- Q-AJ-2: a return of a deleted product is written off, not restocked, and AO3 says so in a toast **(yes)**.
- Q-AJ-3 (process): the task prompt of this session says every commit carries `taher.lkdw@gmail.com` and "do not consider previous commits"; Q-AO-5 (2026-11-30) said `lkdigitalworks@gmail.com`. This slice follows the newer, explicit instruction. Please confirm one for good (KNOWN-ISSUES 178).

## 6. Next: AO3

Wire `DataModel._tryAdjustOrder` to `AdjustPlan.build`: build the input from the live stores (a ledger read that must be complete, batches via `forProduct`), one `Gateway.recordOperation("adjustOrder", plan.ops, plan.key, { awaitServer: true })`, `reflect` into the stores, `FailureCause.forAdjustOrder` in the dialog, refuse offline (Q-AO-3) and on conflict (Q-AO-4), C-AO-3/4, and replace the dormancy guard `G-2` with a wiring guard.
