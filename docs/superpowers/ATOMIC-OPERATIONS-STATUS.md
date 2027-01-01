# Atomic operations — what exists, what does not, what is next

Written 2026-10-16 from a code read of `main` @ `6c6f358` (greps are reproducible, commands at the end). Anchor for handovers between sessions; update it when a path moves from "not atomic" to "atomic".

## 1. What was built (merged)

| Piece | Where | What it gives |
|---|---|---|
| `recordMutation` | `functions/lib/gatewayLogic.js`, `Gateway.recordMutation` | one doc, compare-and-set on `before`, one audit row, idempotent per `requestId` |
| `recordDelta` | same | atomic increment with floor/clamp on the server's current value (stock, batch `qtyRemaining`), idempotent |
| `recordOperation` / `applyOperation` | `functions/lib/operationLogic.js`, `Gateway.recordOperation` | N mutation/delta ops in ONE Firestore transaction, `audit_log/<requestId>` marker makes a retry a replay, per-op audit rows, all-or-nothing |
| Outbox | `OutboxStore.qml` | durable (Settings-backed) queue, key claims so writes to one record stay ordered, parked items, retry with backoff, request timeouts (`SendPolicy`) |
| Gateway signals | `Gateway.qml` | `operationApplied` / `operationRejected` fire even if the caller's callback died; `awaitServer` option |
| Stuck-writes sheet | PR #75, #97 | Retry now / Discard for parked writes |
| `completeOrder` | `CompletionPlan.js`, `DataModel._tryCompleteOrder`, PR #90 | the one operation type in production: FIFO deltas + drift repair + stock deltas + order update + sale docs, key `completeOrder:<orderId>:<epoch>` is stable across relaunch and sign-in |
| Completion UX | #139, #144 | cause text for a failed completion; "Saved. Syncing…" caption |
| Unsynced-edit ledger | `TransactionStore` `dependsOn` | orders a ledger row after its parent edit is acked. Ordering, not atomicity |
| Pending-mint retry queue | `StockBatchStore._pendingMints` | patch for a failed client id mint (batch only) |

## 2. Gaps (each with evidence)

| # | Gap | Evidence | Closed by |
|---|---|---|---|
| G1 | **One opType only.** `OP_TYPES = ["completeOrder"]`. Every other multi-write action is still N independent calls. | `operationLogic.js`; section 3 | this arc, one consumer per PR |
| G2 | **Ids are minted by separate client calls**, outside any transaction, for five counters (`products`, `suppliers`, `stockBatches-<year>`, `orders`, `staff`). A mint can time out, be repeated (burned number) or be lost; seeds come from the client's local max. | `FirebaseService.mintCounterValue/Batch`, 5 callers listed in section 3 | `mint` op (design v2) |
| G3 | **ActivityLog is a direct client PUT** (`activity_log/<id>`), 13 call sites, not a gateway entity, lost if the app dies before the callback. | `ActivityLog._pushOneToFirebase` | `activity_log` entity in the operation (Q-A3 yes) |
| G4 | **A random-key operation is lost on sign-out.** `OutboxStore.clear()` runs on sign-out on purpose. `completeOrder` survives that because its key is derived from order + epoch, so a re-run resends the same key. A restock key created at tap is random, so a queued restock cleared by sign-out is gone while the UI said done. | `OutboxStore.clear`, `LockManager` comment, `OperationKeys.completeOrderKey` | sign-out warning popup (design 4b, Q-A6 answered); loss stays possible if the user chooses discard; per-account outbox is the real fix, deferred |
| G5 | **Product delete cannot join an operation.** `cascade-delete-not-allowed` is enforced inside `validateOperationRequest` (the PH3 cleanup marker is not written by the transaction). | `operationLogic.js` | later PR; needs the marker in the transaction or a deliberate carve-out |
| G6 | **Server limits unverified.** `MAX_OPS = 200` and the ~500-write ceiling (and whether `serverTimestamp()` counts extra) are marked unverified in the source. Bulk import can never be one operation. | source comment, BC1 review R3 | chunked operations (one `requestId` per chunk) |
| G7 | **Optimistic state and undo exist only for completion** (`_applyPredicted`). Other paths mutate the local cache directly and rely on resync. | `DataModel._applyPredicted` | each consumer PR |
| G8 | **Conflict handling only for completion.** A `mutation` op with a stale `before` returns 409 `conflict`; only completion re-plans. | `applyOperation`, `DataModel._onCompletionRejected` | each consumer PR |
| G9 | **Account and config writes are sequential puts with hand-written compensation** (tenant, user, member docs; `config/categories`; `config/orderChannels`). The compensating `remove` can itself fail. | `AuthService.qml` 558-580, 904-929; `CategoryStore`, `OrderChannelStore` | out of scope here; same bug class, needs its own design (tenant/user docs are outside the tenant-scoped gateway) |
| G10 | **Import is chunked `recordMutations`**, atomic per chunk at best, not across chunks. | `InventoryStore.upsertMany` | step (4) in the plan |

## 3. Write paths still not atomic (as of this read)

| Path | Separate calls today |
|---|---|
| Restock | supplier mint + create (new name), batch mint, batch create, stock delta, purchase tx, ActivityLog PUT |
| Add product (`InventoryStore.addProduct`) | supplier mint/create, product mint, product create, ActivityLog PUT, "created" tx, batch mint, batch create |
| New order (`OrdersStore` create) | order mint, order create (plus completion if auto-approve) |
| Adjust order / return / exchange (`_tryAdjustOrder`, C-1) | stock deltas, credit without batch, order update, tx rows |
| `completeImportedOrder`, `_reverseCompletedOrder` | stock deltas, batch restore, order update, tx rows |
| Staff create/delete | staff create/delete, `removed_staff` tombstone, auth docs (G9) |
| Supplier create/update/delete | single mutation each (atomic as one doc; only the mint is outside) |
| Price adjust, product edit | single mutation (atomic as one doc) plus ledger row via `dependsOn` |

## 4. Order of work

0. Sign-out guard (gap G4): pure helper + sheet, independent of the engine. Proposed first (Q-A7).
1. Engine (`mint`, placeholders, `activity_log` entity) + restock. Design: `specs/2026-10-16-restock-atomic-operation-design.md`.
2. Add product with opening stock.
3. New order, then `_tryAdjustOrder`, `completeImportedOrder`, `_reverseCompletedOrder`.
4. Import with chunking. Product delete (G5) and account/config writes (G9) need their own designs first.
Each step: own branch, own PR, device-tested before the next.

## 5. Re-run the evidence

```
grep -n "OP_TYPES" functions/lib/operationLogic.js
grep -rn "Gateway\.record\(Mutation\|Delta\|Operation\)" qml --include=*.qml | grep -v Gateway.qml
grep -rn "FirebaseService\.\(put\|putMany\|patch\|remove\|mintCounter\)" qml/model --include=*.qml
grep -rn "ActivityLog.record(" qml --include=*.qml | grep -v ActivityLog.qml | wc -l
```

## 6. Update 2026-10-26 (P1 standing, after #161)
- Merged and deployed: #146 (S1a), S2f-1/2/4/5 (#161); Taher confirmed rules + functions deployed, device passes N6/E4 done. Open: #165 (S2f-7). Queued P1 tail: S2f-3 (client wording), owner-demotion slice, S2d, S2e (parked on CA, do not wait for it).
- New gap **G11:** `counters` and `activity_log` are on the client-writable allow-list; they leave it only after the last mint / activity-row caller moves into an op (design 7b items 2-3).
- `mint` = S2f-6: one implementation, built in R2.
- Gates: Q-A7 answered by action (S0 started in its own session); Q-A8 answered by Taher ("yes keep it as recommended"); spec approval = merge of #147. After the merge, the only gate left for R1+ is the implementation plan. Engine work (R1+) may start after those; S0 can start right after Q-A7.

## 7. Update 2026-10-28 (R1+R2 built)
- Merged since section 6: #167 (S0 sign-out guard), #168 (pending-mint tenant scope), #170 (S2d-1 kinds on deltas). In flight: #171 (S2f-3).
- **Built (branch `feat/2026-10-28-r2-mint-engine`, server only):** `mint` op, `{{name}}` substitution, `counterRegistry.js` (supplier + stock_batch), collision skip, seed from ids, `restock` opType, replay results. G2 is closed on the SERVER only: no client calls it. Design `specs/2026-10-28-r2-mint-engine-design.md`.
- R1 evidence (counter doc shape, formats, doc id = entity id) is in that design, section 1; a source guard test pins it.
- Next: R3 (`OperationKeys.restockKey`, pure `RestockPlan.build`, apply-from-results hooks), then R4 (`InventoryStore.restock` rewrite + latch + picker hide), R5 (dialog, `FailureCause`, `activity_log` id). Deploy functions BEFORE the client.


## 8. Update 2026-11-01 (R3 built, dormant)
- Merged and deployed since section 7: #172 (R1+R2 server `mint` op; Taher confirmed deploy and device test), #175 (L3 design), #176 (Node 24), #177 (IAM docs).
- **Built (branch `feat/2026-11-01-r3-restock-plan`, client pure layer, nothing calls it):** `OperationKeys.restockNonce/restockKey/isRestockKey/purchaseTxId`, `qml/helper/RestockPlan.js` (`build` and `reflect`), `FailureCause.forRestock` (+ the R2 codes as app problems in `forRejection`), the restock label in `DescribeItem`, `SupplierStore.addLocalSupplier`, `InventoryStore.applyRestockResults`. Design `specs/2026-11-01-r3-restock-plan-design.md` (T1-T10, vetoable in the PR), test plan `test-plans/2026-11-01-r3-restock-plan-test-plan.md`, Skill 150.
- Evidence: the planner runs in Node against the REAL server code (`functions/test/testSupport/qmlHelpers.js` loads the `.pragma library` helpers), so "the client plans what the server accepts" is tested, not assumed. QML tests are CI-only.
- G4 still open (sign-out clears the outbox, so a queued restock abandoned by sign-out is gone); R4 decides how the sign-out sheet reports it.
- Next: R4 (`InventoryStore.restock` rewrite with the key made at the tap, a synchronous per-product latch, picker hide for a queued restock, a `DataModel` route for `operationApplied` with opType `restock` into `applyRestockResults(results, {replay})`; refresh the product's stock after a replay), then R5 (dialog wording, `activity_log` entity inside the operation, `ActivityLog.record` id parameter), then R6 (docs and device test). Deploy status: functions already deployed.

## 9. Review sweep of PR #181 (2026-11-01): fixed in the PR, and roadmap observations
- **Fixed in PR #181 (same branch, no stacked PR):** F1 overflowing `qty * unitCost` is refused (`bad-cost`, T12); F2 a doc over Firestore's 1 MiB is refused (`too-large`, T11); F3 thirteen server validator codes are app problems in `FailureCause`, with a drift test over the server's whole code list; F4 `OperationKeys` entropy comment; F5 design T7 wording. Evidence: functions 985/985, scripts 470/470, six of six hand mutants killed; QML twins run in a throwaway Node harness, CI is the QML oracle.
- **Observations for R4 (not done here, by scope):**
  - O1 supplier resolution: `{ id }` vs `{ newName }` must follow `_resolveSupplierId` (a `SUP-` prefix is an id, a known name matches case-insensitively). Two offline devices typing the same new name still make two suppliers; the server does not dedupe by name and the old path had the same race. Decide whether a server-side name check belongs to a later slice.
  - O2 `amount || 10`: the old `restock` turned amount 0 into 10; the planner refuses 0. R4 decides.
  - O3 a replayed answer carries the batch and supplier as of the first application; R4 re-reads the product and must not trust a replayed `qtyRemaining` for FIFO figures until the next sync.
  - O4 `now` and `date` are format-checked only; R4's caller test pins that both come from one `new Date()`.
- **Observations for R5 (wording and field limits):** person-facing texts for `too-large`, `reserved-text` and an overflowing `bad-cost`; a `maximumLength` on the restock reason field on top of the planner guard; the cost field accepts `1e308` through `parseFloat`.

## 10. Update 2026-11-02 (R4 built: restock is one operation)
- Merged since section 9: #181 (R3 planner), deployed and device-tested by Taher.
- **Built (branch `feat/2026-11-02-r4-restock-wire`):** `InventoryStore.restock` plans with `RestockPlan` and sends ONE `recordOperation("restock", ...)`; `qml/helper/RestockFlow.js` (supplier resolution O1, one `Date` O4, outcome classification, refusal and Activity texts); `OutboxStore.hasQueuedOperationFor` as the durable per-product latch; `InventoryStore.onRestockApplied/onRestockRejected` called from the `DataModel` Connections for opType `restock` (late answers, relaunch, replay with a re-read, O3); the product is hidden from the New Order picker and refused at completion while a restock is queued (Q-A2); `amount || 10` removed (O2); callback `(ok, queued, refusal)`. Design `specs/2026-11-02-r4-restock-wire-design.md` (R4-D1 to R4-D10, vetoable), test plan `test-plans/2026-11-02-r4-restock-wire-test-plan.md`, Skill 155.
- Evidence (after the review sweep and the merge of L4a): functions 1043/1043, scripts 905/905; the real bodies of the new `InventoryStore` functions run in Node against the real server code; 23 of 23 hand mutants killed. QML tests and one emulator e2e case are CI-only.
- **Observations found while building, NOT done (scope):**
  - P1 The restock dialog's "add new party" still creates the supplier through the old separate mint (`SupplierStore.addSupplier`) BEFORE the restock. A restock that then fails leaves an orphan supplier. R5 should pass the typed name so the supplier joins the operation.
  - P2 `TransactionStore.recordPurchase` has no production caller now. It stays only for its own tests and the R3 doc-shape drift guard (D-1); remove it when R5 moves the guard to the planner.
  - P3 G4 is unchanged: sign-out clears the outbox, so a queued restock abandoned by sign-out is gone. The sign-out sheet describes it (R3 `DescribeItem` label) but does not block it; decide in R5 or a sign-out slice.
  - P4 The New Order picker rebuilds on open and on cart change only. A restock that settles while the sheet is open stays hidden until the next rebuild; the completion guard is the backstop. A binding on `OutboxStore.items` would fix it; not done to keep the slice small.
  - P5 Two offline devices typing the same NEW supplier name still make two suppliers (O1, unchanged).
  - P7 A replayed or unreadable answer re-reads the inventory with `syncFromFirebase`, which empties the list until the fetch answers (same as the discard resync), so the inventory list can flash empty in that rare case. A merge-in-place re-read would avoid it; not done.
  - P8 FIXED in the review sweep (design section 6, D-1): an edit or delete of a product with a queued restock was sent with a stale `before` and got 409. Now refused while the restock is queued.
  - P9 FIXED in the review sweep (design section 6, D-2): the restock dialog booked a blank or mistyped cost as 0; now blank = recorded cost, junk = refused.
  - P6 `_restockSettled` keeps a few bytes for a key whose signal never comes (sign-out mid-flight).
- Next: R5 (dialog wording and `maximumLength`, the typed name passed into the operation (P1), `activity_log` entity inside the operation with an id parameter on `ActivityLog.record`, P2), then R6 (docs and device test of the whole arc). Taher's veto window for R4-D1 (one open restock per product) and R4-D4 (hidden from sales while queued) is the PR.

## 11. Update 2026-11-10 (R5a built: the dialog's new supplier joins the operation)
- Merged since section 10: #183 (R4) with its review sweeps, #188, #190 (toasts above dialogs, busy overlays).
- **R5 was split** (design `specs/2026-11-10-r5a-restock-dialog-design.md`, D-R5-1). **Built (branch `feat/2026-11-10-r5a-restock-dialog-supplier-in-op`, client only, no deploy):** P1 closed (the sheet's "Save" that minted and created a supplier BEFORE the restock is now "Use": the name is held and travels in the operation, so a refused or cancelled restock leaves no orphan supplier and burns no number); `RestockFlow.supplierFor` accepts `{ id }` and `{ newName }`, `partyFor`, `newPartyChoice`; field limits (reason 500 = the server's movement-reason limit, supplier name 100, unit cost 1e9) in the dialog and again at the tap; texts for the three new refusals; `AuthTextField.maxLength`. Test plan `test-plans/2026-11-10-r5a-restock-dialog-test-plan.md`, Skill 164. Evidence: functions 1327/1327, scripts 905/905, 26 of 26 hand mutants killed; QML twin and the dialog itself are CI and on-device.
- **Found while building, fixed here:** the reason was cut at 500 characters in the ledger row only, whole in the batch note and the purchase row (one restock, three reasons). The field limit makes them equal.
- **Still open (R5b, next branch):** the `activity_log` entry inside the operation (Q-A3) with an operation-only server entity map (do NOT add it to `ENTITY_COLLECTIONS`, five other endpoints read that map), server-stamped `actorUid` and timestamp, `ActivityLog.record` id parameter; P2 (`TransactionStore.recordPurchase` removal, doc-shape guard moved to the planner). Server deploy BEFORE the client. Then R6 (docs and device test of the whole arc).
- **Still open, other slices:** `AddProductDialog` has the same inline "add new party" row and still creates the supplier by the separate mint (belongs to step 2, add product with opening stock); P3/G4 sign-out; O1 two offline devices typing one new name; P4, P6, P7 of section 10.
- **PR #191 review sweep (same branch):** nine defects fixed with tests (functions 1327 -> 1343, QML twins +11): `costFromText` read hex, binary, octal and exponent text as a price and kept a negative zero; a known supplier name over 100 characters was refused; a name typed but never sent with "Use" was dropped at Confirm; the stock line and the SpinBox text could differ from what Confirm books; supplier names had no single spelling (accent forms, zero-width, whitespace); the purchase total was not rounded to 2 places. Details: test plan section 8, Skill 164 rules 8 to 14.
- **PR #191 review pass 3 (2026-11-11, CI red: 2 of 2944 QML tests):** `tst_RestockFlow.qml` did not compile (`var long` is a reserved word in QML's JavaScript, so none of its tests ran) and `tst_InventoryStore_movementKinds` still expected the old cut at 500; both fixed, plus `functions/test/qmlReservedWords.guard.test.js` so the Node job catches a reserved word first. Product fix: U+200C and U+200D (needed by Indic and Persian scripts) are no longer stripped from a stored supplier name (D-R5-13). **Decided by Taher (option A, built, D-R5-14):** a restock whose NEW supplier name equals the name a still-queued restock creates is refused (`RestockFlow.queuedNewSupplierClash` over `OutboxStore.items`), so one phone cannot create the same supplier twice; two-phone case (O1) stays open. Functions 1413 -> 1434 (+8 pass 3 earlier, +13 option A).

## 12. Update 2026-11-11 (P1 compliance: S4a register read model)
- Not an atomic-operations change; recorded here because this file is the P1 anchor too (sections 6 and 7). P1 standing: S1a, S1b, S2a-c, S2d-1, S2f-1..7 merged; S2d-2, S2e, S3 open; S4 split into S4a (built now: `computeStockRegister`, server, read-only), S4b (client page), S4c (CA column layout).
- Nothing in the app reads the ledger yet. `stock_movements` read is still `isMember` in the rules (KNOWN-ISSUES, P1 S4a item 1): restrict it before S2e writes real `valueAtCost`.
- NEXT TASK after #193 merges: the S4a follow-ups in one PR, `plans/2026-11-11-p1-s4a-followups-one-pr-plan.md` (older-handler context `try`, ledger `productName`, ledger read rule, `count()` pre-check).
- Design `specs/2026-11-11-p1-s4a-stock-register-design.md`; the R5a PR (#191) and R5b are independent of it.

## 13. Update 2026-11-12 (R5b built: the feed row is inside the restock operation)
- Merged since section 12: #191 (R5a), #193 (S4a), #194 (picker S3), #195 (S4a follow-ups).
- **Built (branch `feat/2026-11-12-r5b-activity-log-in-op`):** an operation-only entity `activity` in `operationLogic.js` (NOT in `ENTITY_COLLECTIONS`; create-only, `restock` only, one fixed seven-key shape, the server stamps `actorUid` and an ISO `timestamp`, `{{$stock}}` filled from the same operation's delta); `RestockPlan` builds the row last (id `act-{{batch}}`) and `reflect` reads it; `ActivityLog.adopt` shows the server's row without a second write; `InventoryStore` adopts it and keeps the old client row only for an answer to a restock queued by the previous build; P2 closed (`TransactionStore.recordPurchase` deleted, doc-shape guard pinned to a key list). Design `specs/2026-11-12-r5b-activity-in-operation-design.md` (D-R5b-1..8), test plan `test-plans/2026-11-12-r5b-activity-in-operation-test-plan.md`, Skill 166.
- Evidence: functions 1711/1711, scripts 1049/1049, 16 of 16 hand mutants killed; QML twins and two emulator cases are CI-only.
- **Deploy order: functions FIRST.** A new client against an old server gets 400 `unsupported-entity` for the feed op. Rules unchanged.
- G3 is closed for the restock path only: 12 other `ActivityLog.record` call sites are still direct client PUTs (they move with their own operations). `activity_log` stays on the rules allow-list (KNOWN-ISSUES 27).
- **Next (arc order):** R6 (docs and device test of the whole restock arc), then step 2 (add product with opening stock, which also takes `AddProductDialog`'s inline supplier row), step 3 (new order, `_tryAdjustOrder`, imported completion, reverse), step 4 (import chunking; product delete G5 and account writes G9 need designs). P3/G4 sign-out is unchanged.

## 14. Update 2026-11-13 (step 2 started: AP1, add product, server only)
- Merged and deployed since section 13: #197 (R5b; `deployed-main` = `024a6f6`, read 2026-11-13), so the restock arc is fully on the server and R6 (device test of the whole restock arc, test plan sections 7 and 10) is Taher's and unblocked. KNOWN-ISSUES 33 (restock toast "server cannot accept this request") was a sequencing problem of the open PR, not a code defect: the deploy that carries R5b's server half has now happened.
- **Built (branch `feat/2026-11-13-ap1-add-product-server-op`, server only, dormant):** opType `addProduct`, registry key `product`, the feed entity open to two op types with one kind each. G2 is now closed on the server for products too (no client calls it yet). Design `specs/2026-11-13-add-product-atomic-operation-design.md` (D-AP-1..10), test plan `test-plans/2026-11-13-ap1-add-product-server-test-plan.md`, Skill 168. Evidence: functions 1754/1754 (+34), 100% line/branch/function on both changed files, 16 of 16 hand mutants killed; the three emulator cases are CI-only.
- **Step 2 is sliced (design D-AP-1):** AP1 server (this) -> AP2 client pure layer (`OperationKeys.addProductKey`, `AddProductPlan.build/reflect`, `FailureCause`, `DescribeItem`; dormant) -> AP3 wire `InventoryStore.addProduct` + `AddProductDialog` (takes the dialog's inline supplier row: the R5a "Use" pattern) + the `DataModel` route -> AP4 docs and device test.
- **Gates for AP3: DECIDED 2026-11-15 (Taher, "go with recommended"):** D-AP-7 offline add is refused with a clear text (the id is server-minted so offline there is nothing to show or attach a photo to) and D-AP-8 the photo is attached from the live answer only. Also decided for AP2: D-AP-4 opening stock stays a `receipt`, D-AP-11 the operation nonce goes into the `created` and feed row ids, D-AP-12 typed `{{`/`}}` is neutralised in the planner (design section 9).
- **Gap lines:** G1 now has two op types beside `completeOrder` (`restock`, `addProduct`); G3 stays closed for restock only (`product_added` still a client PUT until AP3); G2 closed on the server for suppliers, batches and products.
- **Next (arc order):** AP2, AP3, AP4, then step 3 (new order, `_tryAdjustOrder`, imported completion, reverse), step 4 (import chunking; G5 and G9 need designs). P3/G4 sign-out unchanged.

## 15. Update 2026-11-15 (step 2, AP2 built: the add-product client plan, dormant)
- Merged since section 14: #199 (AP1 server, with the owner/admin write gate found in its sweep).
- **Built (branch `feat/2026-11-15-ap2-add-product-client-plan`, client pure layer, nothing calls it):** `OperationKeys.addProductNonce/addProductKey/isAddProductKey/createdTxId/productAddedActId`, `qml/helper/AddProductPlan.js` (`build`, `reflect`, `neutralisePlaceholders`), `FailureCause.forAddProduct`, the `DescribeItem` label. D-AP-11 (nonce in the history ids) and D-AP-12 (typed `{{`/`}}` neutralised) are built and tested; KNOWN-ISSUES 40 and 41 are closed for the new path (the old path never had it: plain writes do no substitution, corrected in the PR #201 sweep). Design `specs/2026-11-15-ap2-add-product-client-plan-design.md` (D-AP2-1..11), test plan `test-plans/2026-11-15-ap2-add-product-client-plan-test-plan.md`, Skill 170.
- Evidence: functions 1882/1882 RUN on the branch rebased onto #200 (43 tests in `addProductPlan.test.js`); the planner runs through the real server validator and apply, and a 4000-input chain probe (build, validate, apply, reflect, stored-doc round trip) had 0 failures; 39 hand mutants (38 killed, 1 proven equivalent); QML twins CI-only (harness-checked, 191 rows). PR #201 sweep: F1 (real instants only) fixed, F2 (old-path claim) corrected, see KNOWN-ISSUES 46.
- Found, not fixed: KNOWN-ISSUES 43 (`RestockPlan` accepts any non-empty `now`), 44 (dialog values the planner refuses; AP3's checklist).
- **Next (arc order):** AP3 (wire `InventoryStore.addProduct`, `AddProductDialog` with the inline supplier row as R5a's "Use", the `DataModel` route, offline refusal D-AP-7, photo from the live answer D-AP-8; deletes both dormancy guards), AP4 (docs + device test of the whole arc), then step 3 (new order, `_tryAdjustOrder`, imported completion, reverse), step 4 (import chunking; G5, G9 need designs). R6 (device test of the restock arc) is still Taher's.

## 16. Update 2026-11-16 (step 2, AP3a built: Add Product is ONE operation)
- Merged since section 15: #201 (AP2 client plan), device tested by Taher together with everything before it.
- **Built (branch `feat/2026-11-16-ap3a-add-product-wire`):** `InventoryStore.addProduct` now sends ONE `recordOperation("addProduct", ..., { awaitServer: true })`; the id, the supplier, the batch, the `created` row and the Activity row all come from the server transaction. New pure `qml/helper/AddProductFlow.js`; `DataModel` routes `operationApplied/Rejected` for `addProduct`; the dialog handles the callback `status` (`applied`, `queued`, `unconfirmed`). Offline add is refused with a clear text (D-AP-7); the photo is attached from the live answer only (D-AP-8); `malformed-results` after commit is `unconfirmed`, never a plain retry (D-AP3-4); a replay re-reads the lists and adds no product (D-AP3-5). Design `specs/2026-11-16-ap3a-add-product-wire-design.md` (D-AP3-1..10), test plan `test-plans/2026-11-16-ap3a-add-product-wire-test-plan.md`, Skill 174.
- **Gap lines:** G1 now has `completeOrder`, `restock` and `addProduct` on the client; G3 closed for `product_added` (the feed row is inside the operation); G2 closed for products on the client too. Still open for add: the dialog's own supplier row (AP3b, KNOWN-ISSUES 47).
- Evidence: functions suite RUN 1918/1918, `addProductFlow.test.js` 17 and `addProductWire.test.js` 19 new (the wire test runs the REAL store function bodies and the real server). QML twins and the six e2e files are CI-only.
- **Next (arc order):** AP3b (dialog inline supplier "Use" row, strict parsing and limits, submit body in Node), AP4 (device test of the whole add arc), then step 3 (new order, `_tryAdjustOrder`, imported completion, reverse), step 4 (import chunking; G5 and G9 need designs). R6 (restock device test) was covered by Taher's full device pass.

## 17. Update 2026-11-18 (P1 S2d-2 built: a kind hint for server-derived stock rows)
- Merged since section 16: #203 (AP3a) and #204 (P1 S2e-1 reason policy and server-stamped cost).
- **Built (branch `feat/2026-11-18-p1-s2d2-derived-kind-hint`):** `recordDelta` accepts an optional `kindHint` (`receipt`, `sales_return`, `sale`, `adjustment`: the kinds needing neither a reason nor a stamped value). The clamped imported-order deduction (`DataModel.completeImportedOrder` -> `InventoryStore.deductStock(..., true, "sale")`) now writes a `sale` row of the quantity the server applied instead of an `adjustment`. `recordMutation`, `recordMutationsBatch` and `recordOperation` refuse a hint (400 `kind-hint-not-supported`); a hint with explicit movements is 400 `kind-hint-with-movements`; a hint whose direction contradicts the applied change degrades to `adjustment` and never refuses the stock change. The outbox merges derived calls only with an equal hint.
- **Gap lines:** this is step 3 groundwork for imported completion only in the ledger sense; the imported completion itself is still NOT one atomic operation (step 3). No gap line closed.
- Evidence: functions suite RUN 1999/1999 (36 new in `kindHint.test.js` and `kindHintClient.test.js`, the latter runs the real Gateway/OutboxStore/InventoryStore bodies against the real server), 21 of 21 hand mutants killed. QML twins CI only.
- **Next:** deploy functions to dev, device-test (test plan step 8 checks the deploy order); send `docs/superpowers/CA-QUESTIONS.md`; then S4b-2 register page or S2e-2 pickers (after the CA); atomic-ops queue unchanged: AP3b, AP4, step 3.

## 17. Update 2026-11-20 (step 2, AP3b built: the Add Product sheet)
- Merged since section 16: #202 (picker S5b), #203 (AP3a), #204 (P1 S2e-1). Open elsewhere: #205 (P1 S2d-2).
- **Built (branch `feat/2026-11-20-ap3b-add-product-dialog`, client only, no deploy):** `AddProductFlow.fromForm` (strict parsing, limits, all errors at once), `priceSummary`, the dialog's "Use" supplier row (closes KNOWN-ISSUES 47, supplier part), `try/catch` submit, dead signal removed. KNOWN-ISSUES 44, 47 (supplier part), 51 and 56(b) are closed. Design `specs/2026-11-20-ap3b-add-product-dialog-design.md`, test plan `test-plans/2026-11-20-ap3b-add-product-dialog-test-plan.md`, Skill 178.
- Evidence: functions suite RUN 2021/2021 (31 new), 12 hand mutants (11 killed, 1 equivalent removed); review sweep 1 of PR 207 then fixed 5 findings (KNOWN-ISSUES 67) and ran 2065/2065 with 6 more tests and 10 more mutants, all killed; the QML twin ran in a Node harness (10/10), the real QML run is CI.
- **Gap lines:** G1 unchanged (three op types on the client); step 2 is complete except AP3c below.
- **Next (arc order):** AP4 (Taher's device pass of the whole add arc, test plan steps 1 to 21 plus the AP3a plan), then step 3 (new order, `_tryAdjustOrder`, imported completion, reverse), step 4 (import chunking; G5 and G9 need designs). Small follow-ups found: Edit Product sheet has the same lenient parsing (KNOWN-ISSUES 62), seed `SupplierStore` in two e2e suites (KNOWN-ISSUES 54), delete `nextProductId` with its pin (50). Two questions wait for Taher (KNOWN-ISSUES 61): fractional stock, selling below cost.

## 18. Update 2026-11-21 (step 3 started: NO1, a new order, server only, dormant)
- Merged since section 17: #205 (P1 S2d-2), #206 (picker S5c), #207 (AP3b). Step 2 is complete in code; AP4 (your device pass of the whole add arc) is the only open item of it. D-AP3b-2 and D-AP3b-9 were not vetoed in #207 and stand.
- **Built (branch `feat/2026-11-21-no1-create-order-server-op`, server only):** opType `createOrder`, registry key `order` (`counters/orders`, `ORD-nnn`). Operation = a mint and one order create; no feed row, no ledger row. G2 is closed on the SERVER for orders (no client calls it yet). Design `specs/2026-11-21-create-order-atomic-operation-design.md` (D-NO-1..9, Q-NO-1..4), test plan `test-plans/2026-11-21-no1-create-order-server-test-plan.md`, Skill 180, KNOWN-ISSUES 74-78.
- Evidence: functions 2149/2149 RUN (+41 over main) after the PR #208 review, 100% line/branch/function on both changed files, 8 of 8 original hand mutants killed and the 13 review mutants of `checkCreateOrder` accounted for (5 equivalent, see the test plan); three emulator cases are CI-only.
- **PR #208 review (2026-11-21):** the open op type was lax (an empty order doc, a stock delta or an owner-only write could ride along). Fixed with `checkCreateOrder` (`invalid-order`, D-NO-5b). Q-NO-3 answered by the owner: no new order offline (option A); the code shows restock and completion DO queue offline, so that is not a global rule (KNOWN-ISSUES 79).
- **Gap lines:** G1 now four op types on the server (`completeOrder`, `restock`, `addProduct`, `createOrder`), three on the client. G2 closed on the server for suppliers, batches, products and orders. G11 unchanged: the import and staff still mint `counters/orders` / `counters/staff` from the client.
- **Next (arc order):** NO2 (client planner: `OperationKeys.createOrderKey`, `OrderPlan.build/reflect`, `FailureCause.forCreateOrder`, `DescribeItem`; dormant; typed-brace neutralising, KNOWN-ISSUES 75), NO3 (wire `addOrder`, offline refusal, auto-approve as a second operation after the answer), NO4 (device test), then `_tryAdjustOrder` + `_reverseCompletedOrder` + `completeImportedOrder` (each needs a design and your rulings), then step 4. Open question for you: do the risky stock paths come before NO2/NO3 (design Q-NO-1)?


## 13. Update 2026-11-20 (P1 S4b-2: register page on the phone)
- Not an atomic-operations change; P1 anchor. P1 standing: S1a, S1b, S2a-c, S2d-1, S2d-2, S2f-1..7, S4a, S4b-1 merged (#205 S2d-2 client merged); S4b-2 built on `feat/2026-11-20-p1-s4b2-register-page` (page, Profile row, Main overlay; design section 8; Skill 181). Open: S2e-2 pickers and S4c export (wait for the CA answers, `CA-QUESTIONS.md`), S3 `batchRef` per FIFO portion (behind C-3 Phase 3), S4b-3 emulator e2e + date picker.
- NEXT after human review and a device pass of the test plan: S4b-3 (first emulator case QML to `computeStockRegister`, date picker for the custom range), then S3 or whatever the CA answers unblock.

## 19. Update 2026-11-22 (step 3, NO2 built: the create-order client plan, dormant)
- Merged since section 18: #208 (NO1, server `createOrder` with `checkCreateOrder`). Q-NO-1, Q-NO-2 and Q-NO-4 were not vetoed in the merged PR, so the recommended answers stand (new order first, auto-approve a second operation, no feed row); Q-NO-3 was answered (no new order offline).
- **Built (branch `feat/2026-11-22-no2-create-order-client-plan`, client pure layer, nothing calls it):** `OperationKeys.createOrderNonce/createOrderKey/isCreateOrderKey`, `qml/helper/OrderPlan.js` (`build`, `reflect`), `FailureCause.forCreateOrder`, the `DescribeItem` label "New order"; `AddProductPlan.js` exports its two time checks so both planners share one. The planner wraps the doc `OrdersStore._normalizeOrder` builds, checks the money as invariants (not rules), neutralises every typed string (KNOWN-ISSUES 75 closed for the new path) and refuses a non-pending order. Design `specs/2026-11-22-no2-create-order-client-plan-design.md` (D-NO2-1..9, Q-NO2-1..3), test plan `test-plans/2026-11-22-no2-create-order-client-plan-test-plan.md`, Skill 185, KNOWN-ISSUES 107-118.
- Evidence: functions 2258/2258 RUN (+34 on main's 2224), scripts 1199/1199 (RUN 2026-11-23 on the branch rebased onto #214, after the review fix); a 2500-cart chain probe runs the REAL store normaliser, the planner, the real validator and apply and the reader with 0 failures; 56 of 56 hand mutants killed (12 first survivors became 9 test rows and 3 deleted or simplified lines). QML twins are CI-only (harness-checked).
- **Gap lines:** unchanged. G1 still four op types on the server, three on the client; G2 closed on the server for orders, not yet used by the client; G11 unchanged.
- **Next (arc order):** NO3 (wire `OrdersStore.addOrder`, offline refusal, `DataModel` route, auto-approve after the answer, delete the dead no-lines branch, KNOWN-ISSUES 110), NO4 (device test), then `_tryAdjustOrder` + `_reverseCompletedOrder` + `completeImportedOrder` (each needs a design and your rulings), then step 4. Review sweep (2026-11-22): one fix (a unit price above 1e9 is refused, KNOWN-ISSUES 114) and the doc numbers corrected; NO3 owes a price cap in the dialog and texts for the planner's refusals (KNOWN-ISSUES 114, 115). Open for you: Q-NO2-1 (do the stock-touching paths come before NO3? recommendation: `_tryAdjustOrder` first if you only want one more risky change), Q-NO2-2 (do you ever create an already-completed order?), the commit email (KNOWN-ISSUES 111), and AP4 (your device pass of the add arc).


## 20. Update 2026-11-23 (step 3, NO3a built: a new order is ONE operation)
- Merged since section 19: #212 (NO2 planner), #213 and #214 (picker S5e).
- **Built (branch `feat/2026-11-23-no3a-create-order-wire`, client only):** `OrdersStore.addOrder` sends ONE `createOrder` operation (`OrderFlow.js` pure helper, `onCreateOrderApplied/Rejected`, `DataModel` route, auto-approve after the answer only), offline refused, a text for every planner refusal (KNOWN-ISSUES 115 closed), the no-lines branch and the `items`/`total`/`status` arguments deleted (110 closed), `NewOrderDialog` closes with a toast on a slow or unreadable answer. Design `specs/2026-11-23-no3a-create-order-wire-design.md` (D-NO3-1..11, Q-NO3-1..3), test plan `test-plans/2026-11-23-no3a-create-order-wire-test-plan.md`, Skill 188, KNOWN-ISSUES 135-140.
- Review sweep 2026-11-24 (same PR): a live replayed answer now has its own status `replayed` and never auto-approves (it used to depend on a race with the orders sync); `newOrderDialog.guard.test.js` pins the real dialog source (KNOWN-ISSUES 139 partly closed); KNOWN-ISSUES 141 lists what was judged and left. Functions 2338/2338 RUN.
- Evidence: functions 2332/2332 RUN (+32 on main's 2300), scripts 1199/1199, 28 of 28 hand mutants killed (the first run left 3 alive, all in `DataModel`; they became tests); QML twins and the three rewired e2e suites are CI-only.
- **Gap lines:** G1 now four op types on the client (`completeOrder`, `restock`, `addProduct`, `createOrder`). G2 closed for orders on the client too (the number is server-minted); `counters/orders` still has the import and `nextOrderId` (dead) as other minters. G11 unchanged.
- **Deploy order:** the server half (NO1) must be live BEFORE this client, or Place order fails with `unsupported-op-type`.
- **Next (arc order):** NO3b (price field cap with a message, KNOWN-ISSUES 114), NO4 (your device pass, test plan steps 1 to 21), then `_tryAdjustOrder` (recommended first among the stock-touching paths, Q-NO3-1), `_reverseCompletedOrder`, `completeImportedOrder`, then step 4. AP4 (device pass of the add arc) is still yours.

## 21. Update 2026-11-24 (step 3, NO3b built: the New Order price field)
- Merged since section 20: #217 (NO3a), device tested by the owner (NO4 for the new-order arc is done; the add arc's AP4 is still the owner's).
- **Built (branch `feat/2026-11-24-no3b-order-price-cap`, client only, no deploy):** `OrderFlow.priceEdit/priceText`, `AddProductFlow.moneyState` (public alias), `NewOrderDialog._setLinePrice` through them with a visible reason under the row. KNOWN-ISSUES 114 closed (150). Design `specs/2026-11-24-no3b-order-price-cap-design.md` (D-NO3b-1..8, Q-NO3b-1..3), test plan `test-plans/2026-11-24-no3b-order-price-cap-test-plan.md`, Skill 191, KNOWN-ISSUES 150-155.
- Evidence: functions 2383/2383 RUN (+16 over main's 2367; after `npm ci`), 24 of 24 hand mutants killed, a 20 000-text monkey proves every committed price is plannable. QML twin rows and the delegate are CI and device only.
- **Gap lines:** unchanged (G1 four op types; G2 and G3 as in section 20). No atomicity gap moved: this slice is input hygiene on the NO3 path.
- **Found, not fixed:** the Edit Order sheet's line price and discount fields have the same lenient reading and NO cap (KNOWN-ISSUES 151, recommended NO3c: reuse `priceEdit`).
- **Next (arc order):** NO3c (Edit Order price and discount fields, optional and small, before `_tryAdjustOrder` rewrites that path or together with it), then `_tryAdjustOrder` (recommended first among the stock-touching paths, Q-NO3-1; needs a design and your rulings), `_reverseCompletedOrder`, `completeImportedOrder`, then step 4. AP4 is still yours.
- **Review sweep 2026-11-25 (PR #219, #218 merged in):** KNOWN-ISSUES 156 fixed (a refused or uncommitted price could reach, or miss, the order), 157-161 logged. Functions 2420/2420, scripts 1199/1199, 29/29 sweep mutants. Owner questions taken at the defaults (design section 8).

- **Note from the picker arc (2026-11-25, S5g):** the picker's S5e-4 pass (`test-plans/2026-11-25-picker-v2-s5e4-final-device-pass.md`, rows F8 and F9) measures a completed order's edit (`_tryAdjustOrder`, KNOWN-ISSUES 29) with many new lines and with a dropped connection. If F9 shows order and stock disagreeing, that is the evidence for answering Q-NO3-1 with "`_tryAdjustOrder` first"; a lower line cap would not fix a half-applied edit. No code here changed. **Result 2026-11-26 (owner-reported):** F8 and F9 passed (60 added lines about 5 s normal, about 2 minutes on airplane mode, the edit finished; order and stock agreement was not written down). KNOWN-ISSUES 29 is closed by owner decision with no cap; a half-applied edit stays an accepted, unobserved risk, so `_tryAdjustOrder` is NOT forced to the front of the queue.
## 22. Update 2026-11-26 (step 3, NO3c built: both order sheets read money strictly)
- Merged since section 21: #218, #220, #219 (NO3b), device tested by the owner. CI on `main` @ `5c41b8f` green.
- **Built (branch `feat/2026-11-26-no3c-edit-order-money-fields`, client only, no deploy):** `OrderFlow.isRow/discountFits/discountEdit/discountText/discountSwitch/lineProblems`; Edit Order price and discount and New Order discount go through them; Save / Place order commit the field in use and refuse while a refusal is unread. KNOWN-ISSUES 151, 154, 158 closed (165). Design `specs/2026-11-26-no3c-edit-order-money-fields-design.md`, test plan `test-plans/2026-11-26-no3c-order-money-fields-test-plan.md`, Skill 192, KNOWN-ISSUES 162-170.
- **Gap lines:** unchanged (input hygiene, no atomicity gap moved).
- **Next (arc order):** design `_tryAdjustOrder` as one operation (Q-NO3-1; needs the owner's rulings), then `_reverseCompletedOrder`, `completeImportedOrder`, then step 4 import chunking (take KNOWN-ISSUES 167 with it). Small optional: planner and server discount limits (166). AP4 is still the owner's.

## 23. Update 2026-11-29 (step 3, AO1 built: an order adjustment is ONE operation, server only, dormant)
- Merged since section 22: #222 (NO3c), device tested by the owner. CI on `main` @ `ab6b944` green.
- **Built (branch `feat/2026-11-29-ao1-adjust-order-server-op`, server only, nothing sends it):** opType `adjustOrder` (return, exchange, quantity, price, discount on a COMPLETED order), `checkAdjustOrder` (entities, order stays completed, `adjustments[]` +1 with history intact, at least one ledger row, floors and no clamps on decreases, explicit `sale`/`sales_return` movements), owner/admin/manager gate in `recordOperation`, `invalid-adjustment` classified in `FailureCause`. Design `specs/2026-11-29-adjust-order-atomic-operation-design.md` (D-AO-1..10, Q-AO-1..5), test plan `test-plans/2026-11-29-ao1-adjust-order-server-test-plan.md`, Skill 196, KNOWN-ISSUES 178-182.
- Evidence: functions 2516/2516 RUN (+30 over 2486), 34 of 35 hand mutants killed (1 equivalent, documented); four emulator cases are CI-only.
- **Gap lines:** G1 now five op types on the server (`completeOrder`, `restock`, `addProduct`, `createOrder`, `adjustOrder`), four on the client. G7 and G8 (optimistic state, conflict handling) still only for completion until AO3. G4 unchanged. New G12: the server cannot verify an adjusted order's money (KNOWN-ISSUES 181).
- **Deploy order:** functions can ship any time (dormant); AO3 needs them first.
- **PR #225 sweep (2026-11-30):** fixed: a clamp on an INCREASE passed the shape check and stored an unplanned quantity (KNOWN-ISSUES 184). Corrected: the role gate is not yet a security boundary, since staff can make the same writes through other endpoints (183). Carried into AO2/AO3: C-AO-1..4 (design section 6, KNOWN-ISSUES 185). Functions 2517/2517.
- **Next (arc order):** AO2 (client planner `AdjustPlan`, `OperationKeys.adjustOrderKey`, `FailureCause.forAdjustOrder`, `DescribeItem`; dormant; runs in Node against the real server), AO3 (wire `_tryAdjustOrder` and the import path; needs your answers to Q-AO-2/3/4), AO4 (your device pass), then `_reverseCompletedOrder`, `completeImportedOrder`, step 4. AP4 is still yours.

## 24. Update 2026-12-01 (step 3, AO2 built: the adjust-order client plan, pure and dormant)
- Merged since section 23: #225 (AO1, server). Owner answers of 2026-11-30 are in the AO1 design (Q-AO-1 yes, Q-AO-2 no staff import/export, Q-AO-3 refuse offline, Q-AO-4 refuse on conflict).
- **Built (branch `feat/2026-12-01-ao2-adjust-order-client-plan`, pure helpers, nothing imports them):** `OperationKeys.adjustOrderKey/isAdjustOrderKey/adjustTxId/adjustRepairBatchId` (C-AO-2), `qml/helper/AdjustPlan.js` (`build`, `reflect`, `totalsFromEntries`), `FailureCause.forAdjustOrder`, the "Order edit" label. `build` makes one op list from the old `_tryAdjustOrder` arithmetic; a no-op edit sends nothing (C-AO-1); refuses what the old path let through or threw late on (D-AJ-7).
- Evidence: functions 2557/2557 RUN (+40), CI scripts 1234/1234, 30/30 hand mutants killed (one survivor became a test), a 600-edit monkey through the REAL server, drift guards against the REAL `recordReturn`, `recordPriceAdjust`, `buildSaleDocs`, `totalsForOrder`. QML twin and CI rows: CI only.
- **Gap lines:** G1 and G7/G8 unchanged (AO3). G12 (the server cannot verify an adjusted order's money) is now covered on the client by test: the order's tax and total equal the ledger sum for every planned edit. New observations from reading the old path: KNOWN-ISSUES 202-206 (204 is money: the refund rate reads the NEWEST sale row; owner ruling Q-AJ-1).
- **Next (arc order):** AO3 (wire `_tryAdjustOrder` and the import path to `AdjustPlan`; needs a complete ledger read, Q-AO-3/4 behaviour, C-AO-3/4, replace the dormancy guard), AO4 (your device pass), then `_reverseCompletedOrder`, `completeImportedOrder`, step 4. AP4 is still yours.
- **PR #230 sweep (2026-12-01):** `main` merged (RA1a, IE1: AO2 Skill 197 -> 199, KNOWN-ISSUES 188-192 -> 202-206). Fixed: a half-loaded inventory/batch store read as a deleted product or a gone batch (`stockComplete`, D-AJ-13), no text cap and empty actor (D-AJ-14), two productId-less lines sharing one allocation (D-AJ-15). Logged: KNOWN-ISSUES 208 (`buildSaleDocs` same hole), 209 (server does not verify the adjustment entry's actor, refund or text). Owner questions Q-AJ-1..3 decided in the design (section 5). Functions 2598/2598, scripts 1254/1254.



## 25. Update 2026-11-30 (P1: CA-QUESTIONS researched, re-checked and extended; docs only)
- Branch `docs/2026-11-21-ca-questions-review` (PR #211). No code changed. `CA-QUESTIONS.md` holds 25 answered questions; `TAX-RULES-APPLICABILITY.md` maps every tax rule to the app. Not a CA's advice.
- **Effect on the P1 queue:** S2e-2 and S4c are no longer parked on the CA. S2e-2 should carry F1 (reason on a negative adjustment, AND the Edit Product reason on the ledger row, KNOWN-ISSUES 216), F2 (delete with stock), F3 (damaged return = `sales_return` + `write_off`, one operation) and F5 (picker help text). `opening` (F4) and the register refinements (F6) come before S4c.
- **Gap lines:** unchanged (no code). F3 is a two-row operation, so it belongs to this document's operation arc.
- **Outside this arc:** F15 (tax-inclusive prices, per product), F10 (India back-up, owner decision needed). F14 declined. KNOWN-ISSUES 210 to 221.
- **Owner answers 2026-12-01:** all three GST statuses are served with NO app-level tax setting (T9, F14 declined); tax-included or on-top is chosen per product (F15, T10); mandatory reason on an Edit Product decrease (F1, T8); damaged-return pair approved (F3, T11). CA-QUESTIONS section 1. Later the same day: the note under the Taxable switch is approved (with F15), and F1 is settled as reason mandatory, type not forced (T12).
- **Touches AO:** F3 needs `write_off` in an order adjustment; `checkAdjustOrder` (section 23, dormant) allows only `sale` and `sales_return`. Approved to change before AO2.
- **Next:** the F3 server rule (its own branch), then F1 and F15; each is its own branch.

## 26. Update 2026-12-01 (F3: a damaged return in `adjustOrder`, server only, dormant)
- Branch `fix/2026-12-01-adjust-order-damaged-return`, stacked on PR #211. `checkAdjustOrder` accepts `write_off` up to the units returned in the same stock delta; that delta may be 0. Design D-AO-8 and C-AO-5; KNOWN-ISSUES 210 (server half) and 222; Skill 201.
- **Gap lines:** unchanged. The app still sends nothing (`_tryAdjustOrder` writes no ledger row for a damaged return until AO3).
- **Deploy:** functions only, before AO3. **Next:** AO2 planner (carry C-AO-1..5), AO3 wiring.

## 27. Update 2026-12-02 (step 3, AO3a built: the adjust-order wiring decisions, pure and dormant)
- Branch `feat/2026-12-01-ao3a-adjust-order-flow`. `qml/helper/AdjustFlow.js` + `FailureCause.forAdjustOrder` `role-not-allowed` text. Design `specs/2026-12-01-ao3-adjust-order-wire-design.md` (D-AW-1..8). Skill 202, KNOWN-ISSUES 223.
- **Why split:** the swap also rewrites 7 QML tests and 2 e2e suites that only CI can run; AO3b is the thin caller plus those rewrites.
- **Gap lines:** G1, G7, G8 unchanged (the app still sends nothing for an edit). C-AO-3 (import envelope then adjustment) is solved by planning on `_serverBase` (D-AW-4), to be re-proved in AO3b.
- **Found at the merge with #231:** the server accepts the damaged-return pair, but `AdjustPlan` still emits no stock op for a damaged return. New slice **AO2b** (planner emits the C-AO-5 pair) comes BEFORE AO3b.
- **Next (arc order):** AO2b, AO3b (wire `_tryAdjustOrder` + `adjustOrderForImport`, rewrite the old-path tests, wiring guard), AO4 (your device pass), then `_reverseCompletedOrder`, `completeImportedOrder`, step 4. AP4 is still yours.

## 28. Update 2026-12-03 (step 3, AO2b built: the planner emits the damaged-return pair, pure and dormant)
- Merged since section 27: #233 (AO3a) and #235 (its review leftovers), on `main` @ `9b13e61`.
- **Built (branch `feat/2026-12-02-ao2b-damaged-return-pair`, `AdjustPlan.js` only, nothing imports it):** a damaged return plans ONE inventory delta per product, `deltas.stock` 0, movements `sales_return` +N and `write_off` -N (C-AO-5); no batch credit; none for a deleted product or a line with no productId. The planner now also mirrors the server's write budget (500) beside the 200-op cap. Design `specs/2026-12-03-ao2b-damaged-return-pair-design.md` (D-AB-1..5), test plan `test-plans/2026-12-03-ao2b-damaged-return-pair-test-plan.md`, Skill 206, KNOWN-ISSUES 239-241.
- Evidence: functions 2756/2756 RUN (+8, after the rebase on #232), planner file 51/51 against the real server, 13 hand mutants killed plus 2 survivors found by the review sweep (exact 500 boundary, floor of one row) and killed; QML twin 19/19 in a Node harness, CI is the oracle.
- **Gap lines:** G1, G7, G8 unchanged (the app still sends nothing for an edit). The AO3b prerequisite is met.
- **Next (arc order):** AO3b (wire `_tryAdjustOrder` + `adjustOrderForImport` to `AdjustFlow` and `recordOperation("adjustOrder", ..., { awaitServer: true })`; 7 QML tests + 2 e2e suites rewritten; wiring guard; deploy functions with #231 BEFORE it), AO4 (your device pass), then `_reverseCompletedOrder`, `completeImportedOrder`, step 4. AP4 is still yours.

## 29. Update 2026-12-05 (P1 F1: an Edit Product stock decrease needs a reason that reaches the ledger)
- Not an atomic-operations change; P1 anchor. P1 standing: S1a, S1b, S2a-c, S2d-1, S2d-2, S2e-1, S2f-1..7, S4a, S4b-1, S4b-2 merged; **F1 built** on `feat/2026-12-05-p1-f1-edit-reason-to-ledger` (design `specs/2026-12-05-p1-f1-edit-reason-to-ledger-design.md` D-F1-1..9, test plan `test-plans/2026-12-05-p1-f1-edit-reason-to-ledger-test-plan.md`, Skill 207, KNOWN-ISSUES 243-247).
- Behaviour: a whole-record inventory `update` may carry `stockReason`; if stock goes down the server refuses (400 `movement-reason-required`) without 3 visible characters, otherwise it copies the reason onto the derived `adjustment` row. Same rule on `recordMutation`, `recordMutationsBatch` and operation mutation ops. The client refuses first (`InventoryStore.updateRefusal`), the dialog shows the field as required, the outbox merge keeps every reason.
- Evidence: functions 2773/2773 RUN (+17, incl. F1-15 from the PR #237 review sweep; 2775/2775 after the second sweep), scripts 1257 RUN, 18 hand mutants on the server rule (17 killed, 1 equivalent), 12 on the wiring guard. Review sweep found 2 open merge holes (KNOWN-ISSUES 250, and 243 now proven on the server side) and a dialog stale-stock prompt (251); none fixed here, owner decision pending. QML and emulator cases are CI only.
- **Second review sweep + owner answers (2026-12-06):** `joinReasons` duplicate fixed (KNOWN-ISSUES 253, functions 2775/2775 RUN); the update-then-delete merge shape is wider than inventory (252). Owner: OB1 now, server refusal of a non-object `after` inside it, one typed reason per import (IM1), no external template; open question Q5 (refusal scope). Plan `specs/2026-12-06-ob1-im1-owner-answers-and-plan.md`.
- **Deploy:** client first is harmless; functions first parks an old client's reasonless decrease (dev data only).
- **Still open in P1:** F2 (delete with stock, owner decision), F4 `opening`, F5 picker help text, S2e-2 pickers (named loss kinds with value), F6, S4b-3, S4c, S3. Not P1: F10 back-up (HIGH before production), F15.

## 30. Update 2026-12-06 (step 3, AO3b built: a completed-order edit is ONE `adjustOrder` operation)
- Merged since section 28: #236 (AO2b) on `main`.
- **Built (branch `feat/2026-12-05-ao3b-adjust-order-wire`):** `DataModel._tryAdjustOrder` and `adjustOrderForImport` plan with `AdjustFlow` + `AdjustPlan`, send ONE `Gateway.recordOperation("adjustOrder", ..., { awaitServer: true })` and change local data only from the server's answer (batches created, batch quantities, stock, ledger rows, then the order last, keeping the server's tax and total). The old local path (`_tryAdjustOrder` body, `OrdersStore.applyAdjustment`) is deleted. Design `specs/2026-12-06-ao3b-adjust-order-wire-design.md`; owner decisions: the sheet closes at once and a toast tells the result ("close and toast"), numbers dropped from the too-big text (KNOWN-ISSUES 242 fixed), functions already deployed.
- **Guards the swap needed (design section 4):** G-A an order with an edit waiting, in flight or parked refuses every write (`orderUpdateRefused`); G-B a "Saving the order edit..." toast at send; G-C the import summary shows the real cause; G-D a product touched by a queued edit cannot be edited or deleted (same family as the restock hold); G-E an adjusted order keeps the ledger's tax and total (moved into `_normalizeOrder` by the review).
- Late answers (queued, slow link, relaunch) reach the same code through the `Connections` on `Gateway`; a settled latch stops a live answer being handled twice. Replayed or unreadable answers re-read all four stores (D-AW-6).
- Evidence: CI green on `6055ec8` (QML, E2E, Functions, Rules); functions 2847/2847 and CI scripts 1258/1258 run in the sandbox. Nothing run on a device.
- **PR #239 review (2026-12-07):** merged `main` (#237, #238); fixed 262 (totals), 269 (dropped details), a sale now waits for a queued edit, the sheet pre-check covers a syncing completion, QML test auth setup. Design section 9.
- **Gap lines:** G1 (adjustOrder is now the second production opType, after completeOrder) and G8 (an edit that hits a CAS conflict is refused and re-read, no re-plan, by owner decision) closed for the order edit. G7 stays: the edit applies nothing locally before the server answers (no optimistic state, by design: offline edits are refused).
- **Left open (KNOWN-ISSUES 263-268):** a backing-off write does not hold its record (268, MEDIUM, existing); old-shape orders refused (263); reserved-text message names the wrong field (264); stale-plan windows (265); dead-looking TransactionStore helpers kept for drift tests (266); 241 unchanged (267).
- **Next (arc order):** AO4 (your device pass of the edit), the outbox ordering slice (268), then `_reverseCompletedOrder`, `completeImportedOrder`, step 4 (import chunking). AP4 (device pass of add product) is still yours. Later: the refund-rate slice (KNOWN-ISSUES 204).

## 31. Update 2026-12-29 (outbox ordering: OB1 and KNOWN-ISSUES 268)
- #239 (AO3b) is merged.
- **Built (branch `fix/2026-12-29-ob1-outbox-ordering`):** writes of one record leave the outbox in queue order; merges only into the record's last item (plain and delta); a delete is never merged; the server refuses a non-object `after` for every entity (`invalid-after`); 280 (no merge into a possibly applied write). Design `specs/2026-12-29-ob1-outbox-ordering-design.md`. **Deploy the client first, functions second.**
- **Owner answers 2026-12-29:** Q5 = every entity, after a caller audit (done); 280 = fix, keep the parked merge (done).
- **Next (arc order):** `_reverseCompletedOrder`, `completeImportedOrder`, step 4 (import chunking). AO4 and AP4 device passes are the owner's. P1 arc: IM1.
- **PR #243 review (2026-12-30):** fixed KNOWN-ISSUES 283 (refused write froze its record), 284 (overlay showed one of several queued edits), 285 (401 dropped a delta/operation). Open: 286-288.

## 32. Update 2026-12-30 (step 3, RV1: reopening a completed order, server only, dormant)
- #243 (outbox ordering) merged, deployed, device tested.
- **Built (branch `feat/2026-12-30-rv1-reopen-order-server-op`):** opType `reopenOrder`, `checkReopenOrder`, `adjustOrders` gate, `invalid-reopen` classified in `FailureCause`. Design `specs/2026-12-30-reopen-order-atomic-operation-design.md`, test plan `test-plans/2026-12-30-rv1-reopen-order-server-test-plan.md`, Skill 218, KNOWN-ISSUES 303-308.
- **PR #248 review:** fixed 307 (missing movements wrote `adjustment`), repair batches bounded per product, weak tests tightened. Open: 308.
- **Gap lines:** G1 six op types on the server, five on the client. `_reverseCompletedOrder` still open until RV3.
- **Next (arc order):** RV2 (pure `ReopenPlan.js`; owner answered 2026-12-31: refuse offline and on conflict, typed reason required, sent as row `note`), RV3 (wire, delete `_reverseCompletedOrder`), RV4 device pass, then `completeImportedOrder`, step 4 (import chunking). AO4 and AP4 device passes are the owner's.
- **Deploy:** functions can ship any time (dormant); RV3 needs them first.

## P1 S2e-2 (2026-12-31): `removeStock`
- Server, phone planner, store wiring, sheet and the F2 delete block built in PR #250. Not deployed, not tried on a device.
- `removeStock` joins the atomic operation types (stock, batches, ledger row, feed row). Deploy functions before the app build.
- Owner decisions: owner/admin only; online only; button on the product sheet; Edit Product decrease stays `adjustment`.

## 33. Update 2027-01-01 (step 3, RV2: the reopen planner, pure and dormant)
- #248 (RV1) merged, deployed, device tested. #251 (RA2b-2) merged.
- **Built (branch `feat/2027-01-01-rv2-reopen-plan`, PR #252):** `qml/helper/ReopenPlan.js` (`build`, `reflect`), reopen key and ids. Return-row money is negated from the ledger, per product, with a `ledger-mismatch` refusal (design section 7.3). Test plan `test-plans/2027-01-01-rv2-reopen-plan-test-plan.md`, Skill 223, KNOWN-ISSUES 324-327.
- PR #252 review: rebased on #250; return rows now take channel and staff from the sale row; KNOWN-ISSUES 328-330 added (328 needs an owner decision before RV3).
- KNOWN-ISSUES 304-306 are handled in the planner; they stay open for users until RV3 wires it.
- **Next (arc order):** RV3 (wire: reason field, refuse offline, refusal texts, delete `_reverseCompletedOrder`, notes in design 7.6), RV4 device pass, then `completeImportedOrder`, step 4 (import chunking). AO4 and AP4 device passes are the owner's.
- **Deploy:** nothing to deploy for RV2. RV3 needs the RV1 functions (deployed).

