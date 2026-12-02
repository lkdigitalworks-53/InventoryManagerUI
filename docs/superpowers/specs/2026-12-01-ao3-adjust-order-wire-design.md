# AO3: wire the order edit to the one `adjustOrder` operation (design, split AO3a / AO3b)

Status: AO3a BUILT (pure helper, dormant). AO3b DESIGNED here, not built. Follows `2026-11-29-adjust-order-atomic-operation-design.md` (AO1, server) and `2026-12-01-ao2-adjust-order-client-plan-design.md` (AO2, planner). Owner answers already given: Q-AO-1 manager and up may adjust; Q-AO-2 staff get no import/export of any data; Q-AO-3 an edit of a completed order is refused offline; Q-AO-4 a conflict is refused, never re-planned.

## 1. Why two slices
AO3 swaps `DataModel._tryAdjustOrder` (a dozen separate store calls) for one `Gateway.recordOperation("adjustOrder", ...)`. Reading the callers showed the swap also rewrites 7 QML test files and 2 e2e suites that drive the old local path. None can run in the sandbox (CI is the only QML runner). One turn cannot carry the helper, the rewire, and the rewrite of those tests at the quality bar, so:
- **AO3a (this PR):** every decision the wire needs, as one pure file `qml/helper/AdjustFlow.js`, run in Node against the REAL store bodies, the REAL planner and the REAL server. Dormant: nothing outside `qml/helper` imports it.
- **AO3b (next):** `DataModel._tryAdjustOrder` calls the helper, the old local path is deleted, the tests that drove it are rewritten, the dormancy guard is replaced by a wiring guard, device plan for the owner.

## 2. AO3a decisions
| Id | Decision | Why |
|---|---|---|
| D-AW-1 | `makeInput` copies only the four product fields and four batch fields the planner reads. A product the lookup does not return is ABSENT from `inventory`, never a zero-stock stub. | With `stockComplete` true, absent means deleted: the planner writes the return off and refuses adding units (Q-AJ-2). A stub would turn "deleted" into "out of stock". A lookup that is not a function is NOT "absent": `inventory` and `batches` stay undefined and the planner refuses `bad-inventory` (review of PR #233). |
| D-AW-2 | `ledgerComplete` / `stockComplete` pass through only when exactly `true`. The caller derives them from the stores' own flags (`!TransactionStore.hasMore`, `InventoryStore.listComplete && !StockBatchStore.hasMore`). | Skill 199 rule 10. |
| D-AW-3 | A `now` that is not a valid Date becomes `""`, so the planner refuses `bad-time`. The helper never invents a time. The ledger day is `RestockFlow.localDate` (the person's day, not UTC). | Same day rule as every other op; tested in a UTC+5:30 zone. |
| D-AW-4 | The order handed to the planner is OrdersStore's server image `_serverBase`. It already includes this device's queued writes, and the outbox sends per record in order, so an import's queued envelope is sent before the adjustment that was planned on top of it (C-AO-3 solved with no import rewrite). | Verified by reading `_serverBase` and the outbox ordering; AO3b must re-prove it with a test that queues an import then an adjust. |
| D-AW-5 | Guards BEFORE planning: one edit of an order at a time (live wait or an `adjustOrder` in the outbox), no edit while the order's completion is still queued or open, no edit while a record the plan touches is parked (`opRecords` lists them). | A second plan on the same `before` only returns a conflict; a parked record means the operation would wait behind it forever. |
| D-AW-6 | After a committed answer that `reflect` cannot read: say so, re-read all four stores, offer NO plain retry (`UNCONFIRMED_TEXT`). A replayed answer also re-reads all four. | A new tap is a new key, so a retry would be a second adjustment on top of the first (same rule as D-AP2-7). |
| D-AW-7 | New server code `role-not-allowed` gets its own kind (`role`) and text for adjust only. The text never says "nothing was saved": the role gate runs before the replay check (C-AO-4), so a resend of an edit that DID land also answers 403. A 403 re-reads all four stores. The deferred toast (`deferredFailureText`) says "could not be confirmed", not "was not saved", for `role-not-allowed` and `no-tenant-context`, the two answers that come before the replay check (review of PR #233). | Found while mapping every server code: it fell to the generic "unknown" text. |
| D-AW-8 | Refusal wording: reasons a person can fix show the planner's own `errors` text; app-bug reasons (`bad-key`, `bad-order`, `bad-time`, `bad-condition`, `bad-inventory`, `too-large`) say "please report this". A drift test scans `AdjustPlan.js` for every `_refuse(...)` reason. | A new planner reason cannot ship without a text. |

## 3. AO3b plan (not built)
**Prerequisite, found at the merge with #231: AO2b. DONE 2026-12-03 (`2026-12-03-ao2b-damaged-return-pair-design.md`).** The server now accepts a damaged return as a PAIR (C-AO-5: `sales_return` +N and `write_off` -N in one stock delta, net 0, no batch op). Before AO2b `AdjustPlan` planned a damaged return with NO stock op (`condition === "damaged"`, test B-4 pinned it); since AO2b it emits the pair. AO3b must not wire a planner that drops the damaged return's ledger rows, so the order is: **AO2b** (planner emits the C-AO-5 pair, B-4 changes, the real-server monkey keeps passing) -> **AO3b**. `AdjustFlow` needs no change for it (it passes the condition through; the planner owns the ops).
1. `DataModel._tryAdjustOrder`: online check (Q-AO-3 text `OFFLINE_TEXT`), `guardText`, flags from the stores, `makeInput` -> `AdjustPlan.build`; refusal -> `refusalText`; no-op -> close with no request (C-AO-1); parked check over `opRecords`; then one `recordOperation("adjustOrder", ops, key, { awaitServer: true })`.
2. Result: `classify` -> applied: `reflect` into OrdersStore, InventoryStore, StockBatchStore, TransactionStore, toast `doneText`; queued: `QUEUED_TEXT`; rejected: `failureText(rejection, name)` with `productAt`, then `rereadScope` decides which stores to read again. Deferred rejections (after relaunch) use `deferredFailureText`.
3. Role: staff cannot reach the edit sheet (RolePolicy) and the import path (Q-AO-2); AO3b re-checks both buttons and the sinks with a scan, as Skill 198 does.
4. `adjustOrderForImport` goes through the same function (one path).
5. Delete the old path (`OrdersStore.applyAdjustment` callers, the per-call stock and ledger writes) once nothing else names them; rewrite `tst_DataModel_movementKinds`, `tst_DataModel_discountEditTax`, `tst_DataModel_adjustOrderSyncGuard`, `tst_AdjustDiscountRepro`, `tst_OrderMetadataEditPreservesConsumption`, `tst_OrdersStore_applyAdjustment`, `tst_DataModel_deleteGuards` and the e2e `tst_ReturnAfterMetadataEditE2E` and `pickerOrder.e2e.test.js` adjust rows to the operation path (stub `Gateway.recordOperation` as `tst_DataModel_completeOrderAtomic` does).
6. Replace guard G-2 (no non-helper file names the op) with a wiring guard: exactly `DataModel.qml` names `AdjustPlan` and `AdjustFlow`.
7. Keep parity with KNOWN-ISSUES 204/205 (refund rate, flat discount): do not fix inside the swap.

## 4. Out of scope, logged
- KNOWN-ISSUES 223 (below in that file): the old path's local stock and ledger writes are non-atomic; AO3b removes them, so no separate fix.
- The server does not verify the adjustment entry's actor, refund or text (209, owner call, unchanged).

## 5. Questions for the owner
None new. AO3b needs no further answers; it needs the AO3a PR merged.
