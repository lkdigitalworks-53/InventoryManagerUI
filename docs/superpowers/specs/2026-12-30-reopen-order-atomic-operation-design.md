# Design: reopen a completed order as ONE operation (`reopenOrder`)

Atomic-ops step 3, after `adjustOrder` (status doc section 31). Slice **RV1 = server only, dormant**.

## 1. Today (`DataModel._reverseCompletedOrder` + `onUpdateOrder` revert branch)
Reopen = status combo on a completed order set to pending / processing. It sends N independent writes: one batch restore
per FIFO portion, one stock credit per line, one `return` ledger row per line, then the order update.

| # | Defect | Effect |
|---|---|---|
| 1 | Not atomic | app death / refused write leaves stock back but order still completed (or the reverse) |
| 2 | Deltas do not depend on the order write | two devices reopening: order compare-and-set fails for one, its stock and ledger writes still land: phantom stock |
| 3 | Dialog sends `products` WITH `consumption`, so the "clear consumption" branch is skipped | the pending order keeps stale lineage (no double restore today: completion overwrites it) |
| 4 | `recordReturn` takes net/tax from the FIRST line with that productId | two lines of one product: the reversal does not net to zero |
| 5 | Stock credit dropped silently for a product not in the local cache | ledger says returned, stock not credited |

Reopen cannot simply be removed: `onDeleteOrder` refuses a completed order and tells the user to reopen it first.

## 2. Approaches
- **A (chosen): new opType `reopenOrder`** with its own shape check. One transaction, all or nothing, replay safe.
- B: loosen `adjustOrder` to allow a status change. Rejected: weakens both rules; reopen appends no `adjustments[]` entry.
- C: generic `recordOperation` with no check. Rejected: any client bug becomes a general write.
- D: delete reopen, use "return everything" instead. Rejected: blocks deleting a completed order (above).

## 3. Server contract (`checkReopenOrder`)
Allowed ops, nothing else (no mint, no feed row, no delete):
- exactly one `order` **update**: `before.status == "completed"`, `after.status` in `pending`, `processing`; `after.orderId` = id;
  `completionEpoch` unchanged (else a re-completion reuses `completeOrder:<id>:<epoch>`, is answered as a replay and moves
  no stock); `adjustments[]` unchanged; `after.products` an array whose lines carry no `consumption`.
- `transaction` creates, kind `return`, `quantity < 0`, naming this order and itself, with `reason == "reopened"` (the
  history view shows "Reversed" from it) and the typed reason in `note` (3 to 500 visible characters, Q-RV-3). **Per product, the returned units
  equal the units on the `before` lines**, so the reports net to zero. Lines with no productId count under `""`.
- `inventory` deltas: `stock > 0`, at least one movement and all `sales_return` (none named = the engine would derive `adjustment`), per product at most the units on the order
  (less is legal: a deleted product is not restocked).
- `stock_batch`: `qtyRemaining > 0` delta, or a repair-batch create with `qtyRemaining > 0` for a product on the order.
  All batch credit together at most the units on the order; repair creates also at most that product's units.
- no clamps.

Gate: `adjustOrders` (owner, admin, manager), same as today's client check. New code `invalid-reopen` = app bug.
Compare-and-set on the order gives: second reopen 409; reopen of an order whose completion has not reached the server 409.
Quantities in `before` can be trusted because `before` must equal the stored doc.

## 4. Not verified by the server
Money on the return rows (same limit as adjustments, KNOWN-ISSUES 181). Which batch a batch DELTA goes to (KNOWN-ISSUES 308). That stock is
credited at all (a deleted product is legal, and the validator cannot tell it from a forgotten op). That the other
write endpoints refuse the same transition (RA2b, KNOWN-ISSUES 183).

## 5. Next slices
- **RV2** `ReopenPlan.js` (pure): per LINE allocation (defect 4), consumption cleared (3), half-loaded stores refused (5),
  repair batch for units `consumption` does not cover. Must run in Node against this server code.
- **RV3** wire `onUpdateOrder`, `OperationKeys.reopenOrderKey`, hold guards, delete `_reverseCompletedOrder`, QML tests.

## 6. Owner answers (2026-12-31)
- **Q-RV-1: refuse both.** No reopen offline; a conflict is refused, never re-planned behind the user's back (RV3).
- **Q-RV-3: typed reason required.** Server enforces it on every return row (above). RV2 takes it as planner input,
  RV3 adds the field to the dialog.
- ~~Q-RV-2~~ closed by reading the code: `OrderDetailDialog` already refuses line edits saved together with a status
  change on a completed order (`_detailsKey` includes the status). RV2 builds the plan from the stored lines.

**Limit:** a completed order with no units left (everything returned) has no return row, so its reopen stores no typed
reason. Nothing financial is reversed there. An order-level field was not added: a field the client's normaliser drops
would make every later compare-and-set on that order fail.

## 7. RV2 design: `qml/helper/ReopenPlan.js` (pure, dormant, 2027-01-01)
Same shape as `AdjustPlan.js`: no store, clock or random; `build(input)` returns the ops or a refusal, `reflect(results)`
reads the server's answer. No screen or `DataModel` change.

### 7.1 Input
`key` (`reopenOrder:<nonce>`), `order` (server image), `status` (`pending` | `processing`), `reason` (typed), `changes`
(header fields saved with the status: `customer`, `email`, `phone`, `orderChannel`, `staffId`), `now`, `date`, `ledger` +
`ledgerComplete`, `inventory` + `batches` + `stockComplete`, `computeTotals`.

### 7.2 What is written
- **Units** per line from the stored lines (`quantity ?? qty`, the server's rule). Newest consumption is returned first.
- **Batches:** one delta per known batch; a repair batch for a missing batch or units no lineage covers.
- **Stock:** one delta per product, movement `sales_return`.
- **Deleted product** (complete stores, not in inventory) **and name-only line:** no batch, no stock; name in `notRestocked`.
- **Return rows:** one per line, `reason "reopened"`, typed reason in `note`, `consumption` = the negated lineage. Channel and
  staff come from the product's newest sale row (both can be edited on a completed order); with no sale row, from the order.
  Mixed channels under one product stay a limit (KNOWN-ISSUES 330).
- **Order:** new status, header `changes`, consumption cleared, totals recomputed from the lines (a pending order has no
  "booked" ledger totals), `updatedAt`. `completionEpoch` and `adjustments[]` untouched.

### 7.3 Money on the return rows (refines section 5, defect 4)
| Option | Reports after reopen | Verdict |
|---|---|---|
| A. Recompute from the current lines (`OrderMath.allocate`, old code and `AdjustPlan` returns) | Residue when added units were taxed at a newer rate, after old first-line reversals (305), or float drift | rejected |
| **B. Negate what the ledger holds for each product** (sale + return + price_adjust), split over its lines with `allocate` as weights | net, tax and discount of the order are zero | **chosen** |

B matters beyond the reports: the next completion's adjustments sum the WHOLE ledger of the order
(`AdjustPlan.totalsFromEntries`), so any residue would move into the next order total.

B trusts the ledger, so the planner checks it: per product the ledger's sold-minus-returned units must equal the units on
the order, else `ledger-mismatch` (stale or half-written ledger, nothing sent). An order with **no** sale row (pre-ledger)
falls back to A and is flagged `legacyMoney`. Money booked under a product that holds no units any more is spread over the
remaining lines, so the order still nets to zero. If no line holds units, there is no return row and nothing is reversed.

### 7.4 Refusals
`bad-key`, `bad-order`, `not-completed`, `bad-status`, `bad-time`, `bad-changes`, `reason-required`, `text-too-long`,
`ledger-incomplete`, `stock-incomplete`, `bad-inventory`, `ledger-mismatch`, `reserved-text`, `too-large`,
`too-many-ops`. A refusal builds nothing and never changes the input.

### 7.5 Known limits
- Under a supplier filter, a price-adjust slice and the return's lineage split can differ by supplier. The sum over
  suppliers is zero.
- The typed reason is not stored when no units are left (section 6).

### 7.6 Notes for RV3 (wiring)
- Pass `OrdersStore.serverImageOf` as `order`, as the adjust path does.
- Pass only `customer`, `email`, `phone`, `orderChannel`, `staffId` as `changes`. The dialog also sends `status`,
  `products` and `items`; any of these in `changes` is refused (`bad-changes`).
- Every refusal in 7.4 needs a plain message (`FailureCause.forReopenOrder`), and `notRestocked` names shown.
- `stockComplete` = `InventoryStore.listComplete && !StockBatchStore.hasMore`; `ledgerComplete` = `!TransactionStore.hasMore`.
- Add the reason field, refuse offline (Q-RV-1), delete `_reverseCompletedOrder`, turn guard RV-18 into a wiring guard.
- A queued reopen must join every hold (SKILLS Skill 222): order edit, complete, delete, product delete and edit, and the
  feed and pickers if they draw its result. `removeStock` landed after RV2 was written: decide both directions.
- Decide KNOWN-ISSUES 328 (older orders that `ledger-mismatch` for ever) before deleting the old path.

### 7.7 Owner decisions (2027-01-01)
- **Q-RV2-1:** return-row money comes from the ledger (7.3 option B, as built).
- **Q-RV2-2:** KNOWN-ISSUES 308 (server: batch delta not tied to a product) is a later server slice, not a blocker for RV3.
- **Q-RV2-3:** the server does not lock order lines during a reopen. The planner never changes them.

