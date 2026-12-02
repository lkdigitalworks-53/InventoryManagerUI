# AO2b: the planner emits the damaged-return pair (client, pure, dormant)

Branch `feat/2026-12-02-ao2b-damaged-return-pair`. Server contract: AO1 design D-AO-8 and C-AO-5 (PR #231, merged). Wiring decisions: `2026-12-01-ao3-adjust-order-wire-design.md` section 3 (AO2b is its prerequisite). Nothing calls `AdjustPlan` yet; AO3b wires it.

## 1. Why this slice exists
The server (#231) accepts a damaged return as ONE stock delta that names `sales_return` +N and `write_off` -N (net 0). `AdjustPlan.build` still planned a damaged return with NO stock op, so a wired planner would have booked the return row and lost the write-off row: the stock register would show the unit never came back, and the loss never appears (CA-QUESTIONS T11, owner-approved 2026-12-01). Wiring AO3b on top of that would have shipped a ledger gap.

## 2. Decisions (vetoable in the PR)
| # | Decision | Trade-off, and what was rejected |
|---|---|---|
| D-AB-1 | One inventory delta per damaged product: `deltas.stock` = 0, no floor, no clamp, movements `[sales_return +N "Return - order X", write_off -N "Returned damaged - order X"]`. | Server D-AO-8 already rejected two deltas (+N then -N): a check across ops, two more writes per line, and a negative server stock would refuse the return. |
| D-AB-2 | The write-off reason is automatic and fixed, not the person's reason text. The person's reason, condition and note stay on the `return` ledger row and the order's adjustment record. | Copying the typed reason would give 3 rows the same free text and the server counts a reason of 3 visible characters minimum, so an empty typed reason would be refused. The fixed text is always valid. Cost: the loss row cannot say WHY it was damaged; the return row beside it can. |
| D-AB-3 | A damaged return of a DELETED product (no stock doc) or a line with no productId gets no stock op: only the return row is written. `notRestocked` stays empty for a damaged return (it is written off, not "not restocked"). | A delta on a missing doc is 404 and refuses the whole adjustment. Cost: no write-off row for that unit; the stock register cannot show it. Alternative (keep a tombstone to book against) is a data-model change, not this slice. |
| D-AB-4 | Mirror the server's WRITE budget in the planner: `2 per op + 1 marker + one movement row per movement on an inventory op`, limit `MAX_TXN_WRITES` = 500, refusal `too-many-ops` with the count `(N writes, limit 500)`. | Before AO2b only the 200-op cap was mirrored. A damaged return now costs two ops and two movement rows per product, so 82 products fill 500 writes while 200 ops is far away; 83 would have been a terminal 400 that `FailureCause` shows as an app bug. The same gap existed for ordinary edits with many batches per line; this closes it too. A drift test pins the constant and the formula to the server. |
| D-AB-5 | `predicted.stock[productId]` is set to the unchanged value for a pair (net 0). | Harmless to apply, and AO3b can treat every inventory op the same. Rejected: omit the key (a special case for the caller). |

## 3. What did not change
Batches (a damaged unit is not sellable: no credit), the `return` ledger row, the refund arithmetic, restock and empty-condition returns, exchanges, price and discount rows, the order doc, `reflect`. Old B-4 changed; every other planner test passed untouched.

## 4. Found, not fixed (KNOWN-ISSUES 225-227)
The loss row's value comes from the product's cost price (`price` on the inventory doc, server-stamped); a product with no cost price books a 0-value loss. The server still does not compare the pair's quantity with the order (222a). AO3b's UI must not say "not restocked" for a damaged return.
