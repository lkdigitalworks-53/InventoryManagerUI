# Step 3 design: an order adjustment is ONE atomic operation (slice AO1 = server, dormant)

Written 2026-11-29 from a code read of `main` @ `ab6b944` (PR #222 merged and device tested). Roadmap anchor: `ATOMIC-OPERATIONS-STATUS.md` section 4 step 3, "`_tryAdjustOrder`" (Q-NO3-1: the first of the stock-touching paths). All decisions below are defaults taken because the owner asked for design and build in one turn; each is vetoable in the PR.

## 0. Where the roadmap stood

Done and merged: `completeOrder`, `restock`, `addProduct`, `createOrder` as operations (server and client); picker v2; order money fields (NO3c). Open for the owner: AP4 (device pass of the add arc), review of #222. Next on the roadmap: `_tryAdjustOrder`, then `_reverseCompletedOrder`, then `completeImportedOrder`, then step 4 (import chunking; G5 and G9 need their own designs). Owner result of 2026-11-26: the Edit Order F8/F9 device checks passed, and a half-applied edit "stays an accepted, unobserved risk", so this was NOT forced to the front by evidence; it is next because it is the roadmap's recommended first stock-touching path and the only one a normal user reaches daily.

## 1. Problem (evidence, read from `main`)

`DataModel._tryAdjustOrder` (qml/model/DataModel.qml, ~270 lines) turns one tap of "Save" on a completed order (return, exchange, quantity, price or discount change) into many independent writes:

| Step | Call | Atomic with the rest? |
|---|---|---|
| returned units, restock | `StockBatchStore.restoreFifo` once per batch of the line's lineage (own `recordDelta` each) | no |
| returned units, restock | `InventoryStore.creditStockNoBatch` (own `recordDelta`; a failure is only a `console.warn`) | no |
| pre-FIFO line | `topUpOldest` | no |
| added units | `consumeFifo` + shortfall `topUpOldest` + `deductStock` (own deltas) | no |
| ledger | `TransactionStore.recordReturn / recordSaleFromOrder / recordPriceAdjust` (a `_push` PUT per row) | no |
| the order | `OrdersStore.applyAdjustment` (one CAS mutation) | no |

The function's own header admits the consequence: if an added-unit deduction is rejected, "the RETURN and PRICE-ADJUST side effects that already ran earlier in this same call are NOT rolled back". `_finishAdjustment` then tries compensating writes (`_restoreFifoSafe`, `creditStockNoBatch`) that are themselves single calls that can fail. Failure modes with a real cause: a connection lost between two of the calls (stock restored, no ledger row, order not updated: the stock, the Analysis reports and the order disagree), another phone selling the added units between the local pre-check and the delta, the app killed mid-sequence. Totals are also read from the LOCAL ledger (`TransactionStore.totalsForOrder`), which is why the function refuses while `TransactionStore.hasMore` (Skill 38).

## 2. The operation (what the server will accept)

`opType: "adjustOrder"`, request id `adjustOrder:<nonce>` (AO2 chooses the nonce). One transaction holding, in any order:

- zero or more `stock_batch` deltas on `qtyRemaining` (restore the lineage of returned units, or take added units FIFO) and `stock_batch` creates (a drift-repair batch for added units the batches cannot cover),
- zero or more `inventory` deltas on `stock`, each naming its movements (`sales_return` for a restock, `sale` for an added unit; a damaged return is `sales_return` +N and `write_off` -N in the same delta, D-AO-8),
- one or more `transaction` creates (`return`, `sale`, `price_adjust` rows, ids chosen by the planner),
- exactly one `order` update (`before` is the compare-and-set).

A damaged return (changed 2026-12-01, F3) has no batch op, and its stock delta nets to 0: the units come back and are written off, so the register shows both. The older shape (no stock op at all) is still accepted. A price or discount change is a `price_adjust` row plus the order. Everything lands or nothing does; a resend of the same request id is a replay.

## 3. Decisions (all vetoable in the PR)

| # | Decision | Alternative and why not |
|---|---|---|
| D-AO-1 | ONE op type for return, exchange, quantity, price and discount. They are one function today and one `adjustments[]` entry. | `returnOrder` + `exchangeOrder`: two shape checks and two client keys for the same writes. |
| D-AO-2 | Key per tap, random nonce (AO2). The order's `before` is the cross-device guard. | A key derived from order + `adjustments.length` (like `completeOrder`'s epoch): two phones adjusting the same order would share a key and the second would be told "replay: done" for a change that never applied. Cost of the random key: G4 (sign-out clears a queued op). |
| D-AO-3 | The server checks STRUCTURE (`checkAdjustOrder`, code `invalid-adjustment`): the four entities above, no mint, no feed row, no delete, no whole-record inventory write. The planner owns every field and every money value. | No shape check (like `completeOrder`, design D5): any member could use the type as a general write. Rejected on the same grounds as `checkCreateOrder`. |
| D-AO-4 | The order is `completed` before AND after and keeps its id. A reopen (`completed` to pending) is NOT an adjustment: it is `_reverseCompletedOrder`, its own later slice. | Letting status change: one op type, two meanings. |
| D-AO-5 | `adjustments[]` grows by exactly one object and the history is untouched. | Unchecked: a buggy planner could truncate the audit log of what was refunded. |
| D-AO-6 | At least one ledger row; each names this order, its own id, and a `sale`, `return` or `price_adjust` kind. Create-only. | An order edit with no ledger row is exactly the "order says one thing, reports say another" bug this arc exists to remove. |
| D-AO-7 | A decrease (stock or batch) carries a floor of 0 or more, and NO delta carries a clamp on its field, in either direction (PR #225 sweep F1: the engine lifts any result below a clamp up to it, so on an increase a clamp stores a quantity nobody planned, and a batch has no movement row to catch it). An adjustment can be refused; it can never silently cut or inflate a quantity. | Clamp (as `completeImportedOrder` does on purpose): that would hide the very disagreement the operation prevents. Today's `_tryAdjustOrder` also rejects (`deductStock(..., false)`). |
| D-AO-8 | Stock deltas name their movements: `sale`, `sales_return`, and (2026-12-01, F3, CA-QUESTIONS T11) `write_off` up to the units returned IN THE SAME delta. A delta of 0 is allowed only when it carries a `write_off` (the one exception to D-AO-7's "never zero"). Rejected: two deltas (+N, then -N): the check would span ops and depend on their order, each line would cost one more op and two more writes (about 62 damaged lines instead of 82), and a negative server stock would refuse the return. `destroyed` stays refused until a screen offers it. | Server default kind by direction (extend `DEFAULT_KIND_BY_OPTYPE`): an unnamed delta would then look legitimate and `loss`/`gift` rows could not be told apart from it by a check. Explicit is verifiable in one rule. |
| D-AO-9 | Only owner, admin and manager may send `adjustOrder` (server 403 `role-not-allowed`), the rule `DataModel.onAdjustOrder` applies on the phone. The existing grids are untouched; the gate is after validation, so a malformed request is 400 for every role. | No server gate. Scope, corrected in the PR #225 sweep: the gate closes THIS op type only. A staff token can still change a completed order through `recordMutation`, `recordDelta` or a `completeOrder` operation (no shape check), so it is consistency with the phone, not yet a security boundary (KNOWN-ISSUES 183). See Q-AO-2 for the import path. |
| D-AO-10 | AO1 ships DORMANT: no client sends it. Deploy-safe in any order; AO3 needs the server first. | Building the planner in the same PR: two reviews' worth of code in one diff, and a device-untestable half. |

## 4. Slices

| Slice | What | Deploy |
|---|---|---|
| **AO1 (this PR)** | server: `adjustOrder` op type, `checkAdjustOrder`, role gate, `FailureCause` bug code, 30 Node cases, 4 emulator cases | functions |
| AO2 | client pure layer: `OperationKeys.adjustOrderKey`, `AdjustPlan.build/reflect` (plans from the SAME helpers: `OrderAdjust`, `OrderMath`, `TransactionStore` doc builders; runs in Node against the real server), `FailureCause.forAdjustOrder`, `DescribeItem` | none |
| AO3 | wire `_tryAdjustOrder` to one `recordOperation`; `DataModel` route for `operationApplied/Rejected`; import path (`adjustOrderForImport`); delete the rollback code that can no longer run; predicted state and undo (G7) | functions first |
| AO4 | owner device pass (return, exchange, price, discount, conflict, offline, airplane mid-send) | none |
Then `_reverseCompletedOrder`, `completeImportedOrder` (each reuses AO2's restore/take primitives), then step 4.

## 5. What AO1 changes

`functions/lib/operationLogic.js` (`OP_TYPES`, `checkAdjustOrder`, one call in `validateOperationRequest`), `functions/index.js` (`canAdjustOrders` and one gate in `recordOperation`), `qml/helper/FailureCause.js` (`invalid-adjustment` is an app bug), tests, docs. No rules, no QML component.

## 6. Not in this slice (and why)

The planner, keys, totals, damaged-vs-restock, deleted-product handling, optimistic apply, UI wording, the import path, offline behaviour, conflict handling: all AO2/AO3. The server cannot verify the order's `tax`/`total` (they come from ledger rows the transaction does not read); like every field of every operation they stay the planner's, pinned by AO2's Node chain test against the real server.

### Carried into AO2/AO3 (PR #225 sweep; each is a requirement, not a choice)
- **C-AO-1 an adjustment with no ledger row must never be sent.** The server refuses it as an app bug (`invalid-adjustment`, D-AO-6). Two real paths produce one today: (a) every import overwrite row of a COMPLETED order goes to `adjustOrderForImport`, even when its products are identical (`OrdersStore` import, `updatedOrders`), and today appends an empty `adjustments[]` entry; (b) a discount change under half a cent (`_tryAdjustOrder` skips it, `Math.abs(discDelta) < 0.005`) changes the lines with no row. AO2 returns a "nothing to adjust" result for both and AO3 treats it as done without a request (KNOWN-ISSUES 185a).
- **C-AO-2 a drift-repair batch gets a LITERAL id derived from the request nonce,** the way `CompletionPlan` uses `OperationKeys.repairBatchId`; a mint is refused (D-AO-3, test V-3). The returned-units path needs a sellable batch (`qtyRemaining` = the units), the added-units shortfall an already-consumed one (`qtyRemaining` 0), and the ledger row's `consumption[]` and the order line must name that id (185b).
- **C-AO-3 import overwrite writes the order twice.** The envelope (customer, date, notes, channel) goes as its own order update and the products as the adjustment, so the adjustment's `before` can be stale and refused as `conflict`. AO3 folds the envelope fields into the adjustment's order `after`, or plans only after the envelope write has landed (185c).
- **C-AO-4 the role gate runs before the replay check.** A resend of a request that DID land, by a user whose role was lowered in between, answers 403. AO3 must refresh the order from the server on a 403 for a resend, never roll back its predicted state (185d).
- **C-AO-5 (2026-12-01) a damaged return sends the pair:** one stock delta per product, `deltas.stock` = the net change (0 for a pure damaged return), movements `sales_return` +N and `write_off` -N with an automatic reason ("Returned damaged - order X", 3 visible characters at least), no batch op. For a DELETED product the planner omits the delta (a delta on a missing doc is 404 and refuses the whole adjustment). A pure damaged return fits 82 distinct products (500-write ceiling). KNOWN-ISSUES 200.

## 7. Questions for Taher (default taken above; veto in the PR)

- **Q-AO-1** Is the server gate (manager and above) right? Default: yes, mirrors the phone. **ANSWERED 2026-11-30: yes (as recommended).**
- **Q-AO-2** Can a staff-role user run the spreadsheet import with overwrite rows? `adjustOrderForImport` deliberately skips the role check ("import-level access is gated at the import entry point"), and a read of `qml/` found no such gate. If staff can import, AO3 must either send import adjustments under the importer's role (and staff overwrites of completed orders will be refused) or the import entry point must be gated. Needs your answer before AO3. **ANSWERED 2026-11-30: NO. Staff get no import or export of any data.** Import is manager-and-up, so `adjustOrderForImport` never runs for staff and the server gate never refuses a real import. The app does not enforce it yet: slice IE1 (KNOWN-ISSUES 187) hides and guards Import/Export for staff.
- **Q-AO-3** Offline: queue an adjustment (like completion and restock) or refuse it (like add product and new order)? Default for AO3: refuse, because the plan depends on live stock and batches and a queued one can be refused later after the screen said done. **ANSWERED 2026-11-30: refuse offline (as recommended).**
- **Q-AO-4** On a 409 `conflict` (the order changed elsewhere) AO3 shows "changed elsewhere, reopen the order" and re-plans nothing (completion re-plans). Default: refuse; a re-plan can silently change what the person confirmed. **ANSWERED 2026-11-30: refuse on conflict, no re-plan (as recommended).**
- **Q-AO-5** Commit email: this prompt says `dextran52@gmail.com`, the previous checkpoint says `lkdwtaher@gmail.com`, KNOWN-ISSUES 111/118 list two more. This PR follows the prompt in front of the session. Say ONE address (KNOWN-ISSUES 178). **PR #225 sweep (2026-11-30): the Project instructions in force name `lkdigitalworks@gmail.com`; the sweep commits use it. Confirm, and the item closes.** **ANSWERED 2026-11-30: every commit carries `lkdigitalworks@gmail.com` in its message (standing instruction).**
