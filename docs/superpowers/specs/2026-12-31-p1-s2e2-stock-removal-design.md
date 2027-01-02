# P1 S2e-2: recording loss, theft, destroyed, write-off, free sample and gift

Status: **2a to 2d built** in PR #250. Not deployed, not tried on a device. Parent: `2026-11-13-p1-s2e1-reason-policy-and-cost-design.md`, `../CA-QUESTIONS.md` (F2, F5).

## 1. Problem
CGST Rule 56(2) wants these six events shown in the stock account; 17(5)(h) blocks their ITC. The server has known the kinds since S2e-1, but no screen can record one. Today a theft is typed as a lower stock in Edit Product and lands as `adjustment`.

## 2. Approach (chosen: A)
| | Approach | For | Against |
|---|---|---|---|
| **A** | New opType `removeStock`: stock delta + FIFO batch deltas + ledger row + feed row, one transaction | All or nothing; batch value drops with the stock; one gated door | Server deploy; three slices |
| B | `recordDelta` with explicit movements, batches drained by follow-up calls | No server change | Not atomic: a failure between calls leaves inventory value overstated. That is the class of bug the atomic arc removes |
| C | Kind picker inside Edit Product on a decrease | Smallest UI | Mixes "edit fields" with "stock event"; the edit path reconciles batches after the write, not atomically |

## 3. Slices
| Slice | Content | State |
|---|---|---|
| **2a** | Server `removeStock`, role gate, `invalid-removal` | built |
| 2b | Pure client planner (`RemoveStockPlan.js`: FIFO allocation, op list, key, reflect), `FailureCause.forRemoveStock`, `DescribeItem` label | built |
| 2c | "Remove stock" sheet, wiring, F5 helper text, feed icon for `stock_removed` | built |
| 2d | F2: refuse deleting a product that still has stock | built, phone only |

## 4. Server rules (2a)
- D1 Exactly one `inventory` delta: only `stock`, negative, floor >= 0, no clamp. Never goes below zero.
- D2 Exactly one movement on it: `loss`, `theft`, `destroyed`, `write_off`, `free_sample` or `gift`, qty = the delta. Reason rule and cost stamp are the existing S2e-1 ones.
- D3 Zero or more `stock_batch` deltas: only `qtyRemaining`, negative, floor >= 0, no clamp, each batch once, together no more than the units removed. Fewer is allowed (batches can lag stock: older data).
- D4 Each drained batch must belong to the removed product (checked inside the transaction).
- D5 At most one feed row, kind `stock_removed` (amended 2027-01-01, KNOWN-ISSUES 318: the row carries no reason). Nothing else: no order, ledger transaction, mint or record mutation.
- D6 One product and one kind per operation. A mixed event is two operations.
- D7 Role: `manageInventory` (owner, admin), the same people who can lower stock in Edit Product today.
- D8 The six kinds are refused from anyone without `manageInventory` on every other path (`recordDelta`, other operations). One exception: `adjustOrder` (its `write_off` is the damaged-return pair, gated by `adjustOrders`).

## 5. Decisions (owner accepted all four defaults, 2026-12-31; 2b-2d ship in PR #250 too)
- **Q1 who records?** Default owner/admin. A manager who can write off stock can hide theft. Cost: a manager-run shop cannot log a breakage. Loosening is a few lines.
- **Q2 offline (needed for 2b)?** Recommend refuse, like add product and order edit. A queued removal carries a batch plan from stale batches; a sale in between makes it a terminal 409 and the record is lost. Cost: no write-off without signal.
- **Q3 entry point (2c)?** Recommend a "Remove stock" button on the product sheet, beside Restock. Alternative (row swipe) is faster and easier to hit by mistake.
- **Q4 lowering stock in Edit Product (2c)?** Recommend keep as `adjustment` with reason (count correction), with a hint pointing to Remove stock. Forcing a loss kind would label miscounts as losses.

## 6. Not in scope
Value at FIFO batch cost (E8: product cost is used), ITC figure (needs purchase GST), S3 `batchRef`, S4c print, undoing a removal (today: restock or Edit Product; neither says "found again").
