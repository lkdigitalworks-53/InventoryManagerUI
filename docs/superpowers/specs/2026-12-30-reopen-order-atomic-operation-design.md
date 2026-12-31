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
