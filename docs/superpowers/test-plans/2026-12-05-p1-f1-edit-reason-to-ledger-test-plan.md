# Test plan: P1 F1, a stock decrease in Edit Product needs a reason and the reason reaches the ledger

Branch `feat/2026-12-05-p1-f1-edit-reason-to-ledger`. Design: `specs/2026-12-05-p1-f1-edit-reason-to-ledger-design.md` (D-F1-1..9).
Honesty note: server logic and the Node-side client helper tests were RUN here. QML files (`Gateway`, `OutboxStore`, `InventoryStore`, `EditProductDialog`) and the emulator cases were NOT run: no Qt in the sandbox, no emulator. CI is the oracle for those. I did not build or run the app.

## 1. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `functions/test/editReasonLedger.test.js` (new) | 14 | RUN 14/14 | F1-01..07 `checkStockReason` table (3 visible chars, trim, invisible, increase, float noise, type/length on every entity, shapes that cannot carry a reason, missing stock) and `deriveForMutation`; F1-08 `validateMutationRequest`; F1-09/10 `applyMutation` (row has the reason, replay writes nothing, stale before = 409 no row); F1-11 batch (one bad item refuses the whole batch, rows carry the reason); F1-12 operation (opIndex named, row carries it); F1-13 the real `recordMutation` handler hands `stockReason` to `applyMutation` (the index.js seam); F1-14 monkey, 4000 random inputs against an independent oracle on the single and batch validators |
| `functions/test/stockMovementsParity.test.js` | 13 (was 11) | RUN 13/13 | SM-F1-1 client `editReasonProblem` equals server `checkStockReason` on 1584 combinations; SM-F1-2 `joinReasons` cap, surrogate, and the server accepts the result |
| `tests/tst_StockMovements.qml` | +5 functions | CI | the same helper cases in the Qt engine |
| `tests/tst_InventoryStore_editReason.qml` (new) | 15 functions | CI | refusal before queue (empty, 2 chars, invisible), `updateRefusal` order, increase/unchanged/other fields need none, reason on the queued item, no reason on a non-stock edit, merge keeps both reasons, no doubling, merge into a create drops it, 500 cut with no half emoji, monkey (no decrease is queued without a reason) |
| `.github/scripts/__tests__/editReasonWiring.test.js` (new) | 2 | RUN 2/2 | EW-01 dialog -> store -> gateway -> wire -> index.js wiring; EW-02 11 mutants of that wiring each noticed |

**Hand mutants on the server logic (18, 17 killed, 1 equivalent):** threshold `< 0`, inverted comparison, min length 1, MAX_REASON x10, no trim, update-only guard removed, inventory-only guard removed, array allowed, derive without the update guard, validator result ignored in single and batch, `stockReason` dropped in the validator output, in `applyMutation`, in the batch apply, in the batch normalizer, in the operation apply, in `index.js`. The survivor (`stockReason !== ""` always true) is equivalent: an empty string copied onto an empty reason changes nothing.

## 2. Regression tests
8 existing server fixtures lowered stock with no reason and now carry one (`movementDerive`, `operationLogic.addProduct`, `productName`; one mutant text in `reasonPolicy` made exact; `restockHold` source guard text). Six QML fixtures passed `""` while lowering stock and now pass `"recount"` (`tst_InventoryStore_updateProductAfterAck` 3, `tst_InventoryStore_overlayAndCap` 3). Full functions suite RUN 2772/2772 after the fixes (baseline on `main` 2756, +14 +2). Scripts suite RUN 1256.

## 3. E2E (emulator, CI only)
`test/e2e/recordOperation.e2e.test.js` +2: a decrease with a reason lands the trimmed text on the ledger row (`adjustment`, `derived`, qty -3); a 2-letter reason is 400 `movement-reason-required` with the stock, the audit entry and the row all untouched; an increase with no reason writes a row with reason "".

## 4. Rules
None changed (`stock_movements` is still server-written only).

## On-device test plan (Taher)
Prerequisite: deploy functions (`recordMutation`, `recordMutationsBatch`, `recordOperation`) AND install the build of this branch from CI. Client first is harmless; functions first parks an old client's reasonless decrease. Sign in as owner on the dev tenant. Use a product with stock 10 and a cost price.
### Happy path
1. Edit Product, stock 10 -> 7, reason empty. The reason field label already reads "Reason for the stock decrease (required)". Tap Save. Expect: the dialog stays open and the red text says "Say why the stock went down (at least 3 characters)". Stock still 10 in the list.
2. Type "damaged in rain", Save. Expect: saved, list shows 7.
3. Open Stock register (Profile). Expect: a -3 row for the product in Other / adjustment with the reason "damaged in rain" (or check Firestore `stock_movements`: `reason`, `kind: adjustment`, `derived: true`).
4. Edit stock 7 -> 9, reason empty. Expect: saves (increase needs none); the label reads "Reason for this change (optional)".
### Negative
5. Stock 9 -> 8 with "ab" or three spaces: refused as in 1.
6. Change only the price (stock untouched), reason empty: saves.
7. Offline (airplane mode): stock 9 -> 5, reason "recount", Save; then 5 -> 3, reason "damaged". Reconnect. Expect: one product row 3 and ONE ledger row qty -6 with the reason "recount; damaged".
### Edge cases
8. Reason of 600 characters: the field stops at its limit or the server-side cut keeps 500; no crash.
9. Type 8 in the stock box then change it back to 10 before Save: the label flips back to optional.
10. A restock still queued for the product: the existing "restock still syncing" message wins over the reason message.
### Affected areas
Import: re-import a sheet that LOWERS the stock of an existing product ("Import: overwrite"). Expect: saves; the ledger row's reason is "Import: overwrite" (KNOWN-ISSUES 244). Product history screen still shows the field-change and stock-adjustment rows with the reason.
### Regression
Add product, restock, create and complete an order, delete a product, photo upload: unchanged.
### Monkey
Two minutes of rapid stock edits (up, down, empty reason, junk reason), going offline and online in between: no crash, no stuck write, every decrease row in the register has a reason.

## 5. CI result
Head `bf8408a` (PR #237): **ALL GREEN 6584/6584** (QML 3552, Functions 2772, Rules 129, E2E 131, +2 emulator cases). The QML tests I could not run here (`tst_InventoryStore_editReason`, the +5 helper cases, the six fixed fixtures) all passed on the real `qmltestrunner`.
