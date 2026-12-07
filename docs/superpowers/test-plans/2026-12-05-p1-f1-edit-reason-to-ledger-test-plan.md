# Test plan: P1 F1, a stock decrease in Edit Product needs a reason and the reason reaches the ledger

Branch `feat/2026-12-05-p1-f1-edit-reason-to-ledger`. Design: `specs/2026-12-05-p1-f1-edit-reason-to-ledger-design.md` (D-F1-1..9).
Honesty note: server logic and the Node-side client helper tests were RUN here. QML files (`Gateway`, `OutboxStore`, `InventoryStore`, `EditProductDialog`) and the emulator cases were NOT run: no Qt in the sandbox, no emulator. CI is the oracle for those. I did not build or run the app.

## 1. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `functions/test/editReasonLedger.test.js` (new) | 15 | RUN 15/15 | F1-01..07 `checkStockReason` table (3 visible chars, trim, invisible, increase, float noise, type/length on every entity, shapes that cannot carry a reason, missing stock) and `deriveForMutation`; F1-08 `validateMutationRequest`; F1-09/10 `applyMutation` (row has the reason, replay writes nothing, stale before = 409 no row); F1-11 batch (one bad item refuses the whole batch, rows carry the reason); F1-12 operation (opIndex named, row carries it); F1-13 the real `recordMutation` handler hands `stockReason` to `applyMutation` (the index.js seam); F1-14 monkey, 4000 random inputs against an independent oracle on the single and batch validators; F1-15 (review sweep) characterizes KNOWN-ISSUES 243 |
| `functions/test/stockMovementsParity.test.js` | 13 (was 11) | RUN 13/13 | SM-F1-1 client `editReasonProblem` equals server `checkStockReason` on 1584 combinations; SM-F1-2 `joinReasons` cap, surrogate, and the server accepts the result |
| `tests/tst_StockMovements.qml` | +5 functions | CI | the same helper cases in the Qt engine |
| `tests/tst_InventoryStore_editReason.qml` (new) | 15 functions | CI | refusal before queue (empty, 2 chars, invisible), `updateRefusal` order, increase/unchanged/other fields need none, reason on the queued item, no reason on a non-stock edit, merge keeps both reasons, no doubling, merge into a create drops it, 500 cut with no half emoji, monkey (no decrease is queued without a reason) |
| `.github/scripts/__tests__/editReasonWiring.test.js` (new) | 3 | RUN 3/3 | EW-01 dialog -> store -> gateway -> wire -> index.js wiring; EW-02 12 mutants of that wiring each noticed; EW-03 (review sweep) the client batch path stays `create`-only for inventory, and the guard is not blind |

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
8. Reason of 600 characters: the field stops at its limit, or the CLIENT keeps the first 500 when it queues the edit (`StockMovements.joinReasons`); the server does not cut, it refuses over 500 (400 `invalid-movement-reason`), so the ledger row must never show a refusal here. No crash.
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

## 6. Review sweep of PR #237 (session of 2026-12-06, same branch)
Method: read the server diff against the design, traced every writer of an inventory `update` (only `InventoryStore.updateProduct`; inventory operations use deltas, batches only `create`), ran the Node suites, ran the QML linter on the changed lines, read every new test for gaps, probed the server with the real logic. No app build, no Qt. QML behaviour is CI only.

| # | Finding | Kind | Evidence | State |
|---|---|---|---|---|
| 1 | An edit can be merged across a queued delta or operation; the merged whole can be a decrease with no reason, then a terminal 400 loses the edits (KNOWN-ISSUES 250) | Risk, MEDIUM | read, NOT run (QML) | OPEN, needs an owner decision (own slice) |
| 2 | An `update` with `after: null` (edit then delete merge) is accepted, empties the product and logs the whole stock with no reason (KNOWN-ISSUES 243) | Bug, MEDIUM | server half RUN (F1-15) | OPEN, pinned by F1-15, same slice as 1 |
| 3 | Nothing stopped a future inventory `update` in the client batch path, which carries no reason (a 400 for a whole chunk) | Missing test | read | FIXED: EW-03 + 1 mutant |
| 4 | The dialog compares with the stock at save time, so a remote rise makes it ask for a reason the person did not owe (KNOWN-ISSUES 251) | UX, LOW | read | OPEN, documented |
| 5 | Test plan said the 500-character cut is server-side; it is client-side, the server refuses | Doc error | read | FIXED here |
| 6 | The QML monkey repeats edits only; it cannot find finding 1 | Missing test | read | OPEN, named in KNOWN-ISSUES 250 (test list), added with the fix |
| 7 | `EditProductDialog` calls `getById` twice in one binding | Lean, nice to have | read | NOT changed: no QML instance test, the gain is nil, the risk is not |

Checked and fine: server rule and client predicate agree (parity 1584 cases re-read); the audit entry does not store `stockReason`, so no `undefined` reaches Firestore; the operation path carries `stockReason` because `perOp` copies the raw op; the outbox keeps unknown fields on reload (no whitelist); lint hits on changed lines are `var` (repo style) and `!==` flagged as loose by the linter (false positive); no other caller of `updateProduct` or `recordEdit` lowers stock without a reason (the import sends one).

**Device cases added by the sweep (Taher), expected to FAIL today (KNOWN-ISSUES 250, 243, 251), do not count them as regressions:**
- G1. Offline: edit the price of a product (stock untouched), sell one unit of it, edit the price again, go online. Today: the second edit merges across the sale, the server refuses (net decrease of 1, no reason), both price edits sit in Stuck writes. Wanted: both edits arrive, stock correct.
- G2. Offline: change the price of a product, then delete the product, go online. Today (by reading): the product may survive as an empty record. Wanted: it is deleted.
- G3. Open Edit Product, leave it open, raise that product's stock from a second phone, save without touching the stock box. Today: the dialog asks for a reason for a decrease. Wanted: no question, newer stock kept.

Template note: the repo has no test-plan template file; this plan follows the structure of the existing plans (unit, regression, e2e, rules, on-device: happy, negative, edge, affected, regression, monkey). **Owner 2026-12-06: no template exists outside the repo; these plans are the template. Closed.**

Review evidence RUN: functions 2773/2773 (2772 + F1-15), scripts 1257/1257 (+EW-03). CI result of the review head `9b9d6ac`: **ALL GREEN 6585/6585** (QML 3552, Functions 2773, Rules 129, E2E 131; +1 over `bf8408a` is F1-15). The scripts suite (EW-03) is not in the CI total, it ran here only. No QML changed in the review, so the QML count is unchanged and findings 1 and 4 stay unproven by any test.

## 7. Second review sweep of PR #237 (session of 2026-12-06, later, same branch)
Method: single-threaded, no agents. Baseline RUN on the PR head `e0eb54b`: functions 2773/2773, scripts 1257/1257. Read the whole server diff against the design and the client diff against the server, traced the operation path (`ops.push(Object.assign({kind}, v))` carries the CLEANED reason), the CAS (a deep equal, so before and after are trustworthy), the baseline the client predicate compares (the list doc, the same doc sent as `before`), every other caller that could lower stock (none), and the new tests for gaps. Probed the real client file in Node. No app build, no Qt: QML is CI only.

| # | Finding | Kind | Evidence | State |
|---|---|---|---|---|
| 1 | `joinReasons("recount; damaged", "damaged")` returned "recount; damaged; damaged": only a whole-string match was dropped (D-F1-5 says distinct) | Bug, LOW | probe on the real file, then RUN tests | FIXED (KNOWN-ISSUES 253) |
| 2 | The existing "not doubled" test only fed `join(a, a)`, never the joined output back in | Missing test | read | FIXED: SM-F1-3 (table incl. word and prefix cases), SM-F1-4 (monkey), QML x3 |
| 3 | The `update` with `after: null` shape is not inventory-only: `SupplierStore` and `OrdersStore` queue update then delete through the same merge; create-then-delete merges into `create` with `after: null` (server writes `{}`) | Risk, MEDIUM | read, NOT run (QML merge) | OPEN, goes to OB1 (KNOWN-ISSUES 252); scope of the server refusal is the owner question Q5 |
| 4 | Lint on the changed files: `var`, `==`, `BND-2` hits sit on lines outside the diff (repo style); none on the new lines | Style | RUN | nothing to fix |

Checked and fine (not changed): server rule and client predicate stay in parity (1584 cases, SM-F1-1); the audit entry does not store `stockReason`; no other caller of `recordEdit` or `updateProduct` lowers stock without a reason (the import sends one, KNOWN-ISSUES 244); `EditProductDialog` and `updateRefusal` read the same typed stock; no legitimate caller sends a non-object `after` on `create` or `update` (needed for Q5).

**Owner answers (V8, 2026-12-06): "1 now, 2 yes, 3 typed, 4 none".** OB1 next with the server refusal inside it; IM1 (one typed reason per import) after it; no external template. Plan, advice and designs: `specs/2026-12-06-ob1-im1-owner-answers-and-plan.md`. Open: Q5 only.

**Device case added (Taher), expected to PASS after this fix:**
- D1. Offline: Edit Product, stock 10 -> 8 reason "recount", Save; 8 -> 6 reason "damaged", Save; 6 -> 5 reason "damaged", Save. Reconnect. Expect: one product row 5 and ONE ledger row qty -5 with the reason "recount; damaged" (before the fix: "recount; damaged; damaged").
Cases for OB1 (G1, G2 of section 6, plus supplier and order edit-then-delete offline) are written when OB1 is built.

Evidence RUN: functions 2775/2775 (+2: SM-F1-3, SM-F1-4), scripts 1257/1257, 5 hand mutants of the dedupe (old whole-string match, off by one, substring match, no closing delimiter, never dedupe) all killed (the missing-delimiter one first survived, a prefix case killed it). CI result is the last line of this section.

CI result of the code head `f321bbb` (second sweep fix): **ALL GREEN 6590/6590** (QML 3555, Functions 2775, Rules 129, E2E 131; +5 over `9b9d6ac`: +3 QML cases, +2 Node cases). The three new QML cases (`test_joinReasons_drops_a_reason_that_is_already_one_part_of_the_list`, `test_joinReasons_keeps_a_word_or_a_prefix_of_a_part_edge`, `test_the_same_reason_in_a_later_edit_is_not_doubled`) all passed on the real `qmltestrunner`. Later heads of this PR only change docs.
