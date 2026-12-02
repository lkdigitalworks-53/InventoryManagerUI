# Test plan: AO3a, the adjust-order wiring decisions (pure helper, dormant)

Branch `feat/2026-12-01-ao3a-adjust-order-flow`. Design: `specs/2026-12-01-ao3-adjust-order-wire-design.md` (D-AW-1..8).
Honesty note: no component, store, rules or server file changed. One QML helper line set changed (`FailureCause.forAdjustOrder`, one new case). The Node tests were RUN in the sandbox against the real server code and the real function bodies of `OrdersStore`, `InventoryStore`, `StockBatchStore` and `TransactionStore` (extracted into a vm). The QML twin was NOT run (no Qt in the sandbox, by rule); CI is the oracle.

## 1. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `functions/test/adjustFlow.test.js` (new) | 24 | RUN 24/24 | F-1 key; F-2 classify; F-3 productIds; F-4..F-7 makeInput (four fields only, oldest-first batches, strict flags, UTC+5:30 day, absent = deleted, copies, junk never throws); E-1..E-7 makeInput -> REAL planner -> REAL server (return+exchange+price, no-op, half-read flags, deleted product write-off, out of stock, record list, 300-edit monkey); F-8 guards; F-9 opRecords; F-10/F-11 refusal text per reason + scan of `AdjustPlan.js` reasons; F-12 productAt; F-13 failure texts; F-14 role kind and the other ops unchanged; F-15 re-read scope; F-16 done texts; F-17 (review sweep) missing store lookups refused on the return, add and no-op paths, plus a 60-edit monkey |
| `tests/tst_AdjustFlow.qml` (new, CI) | 15 functions | not run here | the pure rows in the QML engine |
| `functions/test/failureCauseCodes.test.js` | unchanged, passes | RUN | every code still has an adjust text |

**Hand mutants of `AdjustFlow.js`:** 25. 24 killed on the first or second run; the two first-run survivors became a deleted redundant default and a timezone test (UTC 20:00 = next day in Kolkata); 1 equivalent mutant remains (`qtyRemaining || 0`: the planner already defaults a missing batch quantity).
**The monkey (E-7):** 300 seeded edits (quantities, prices, discounts, exchange, deleted product, missing batch, half-read flags, 600-character note). Every plan is a refusal with a text, a no-op, or accepted by the real server and read back by `reflect`.

## 2. Regression tests
Whole functions suite after merging `main` (#231) and the review sweep (section 6): 2633/2633. CI scripts 1254/1254. The old keys and the other `forX` role answers are asserted unchanged (F-14).

## 3. E2E
None: nothing sends the operation yet. AO3b adds the device-path e2e.

## 4. Rules
None changed.

## On-device test plan (Taher; AO3a changes nothing visible, so this is a smoke of a build that contains the helper)
Prerequisite: a build of this branch (CI builds it; I did not build or run the app).
### Happy path
1. Launch, sign in as owner. Expect: no new toast or console warning mentioning `AdjustFlow`.
2. Return one unit of a completed order. Expect: exactly as before (the OLD path still runs).
### Negative / edge
- Return more than was sold; exchange for a product with too little stock: the dialog's own messages, as before.
### Affected areas
None by design: no component imports the helper.
### Regression
Add product, restock, create and complete an order, import a CSV: unchanged.
### Monkey
Two minutes of rapid return / exchange / price edits: no crash, no new warning.
### Not testable on device until AO3b
Refusals offline, one-edit-at-a-time, the stuck-change refusal, the role refusal text.

## 5. CI result
Head `f5c9372` (PR #233): **ALL GREEN 6383/6383** (QML 3493 including the new twin `tst_AdjustFlow.qml`, Functions 2632, Rules 129, E2E 129). The QML twin ran on the real `qmltestrunner` for the first time here and passed without changes.

## 6. Review sweep of PR #233 (fixes added to this PR)
Method: read `AdjustFlow.js`, the `FailureCause` change, both test files and the server gate order (`functions/index.js` recordOperation) end to end, then reproduced each suspicion in a scratch test before changing code.
| # | Finding | Proof | Fix | New test |
|---|---|---|---|---|
| 1 | MUST: `makeInput` with a store lookup that is not a function left `inventory = {}` and `stockComplete = true`. The planner reads absent as deleted, so a RETURN-only edit became `ok: true` with `notRestocked: ["Tomato"]` and NO stock op, which the server accepts. Silent stock loss from a caller bug; the old test covered only the add path (which refuses by accident). | scratch repro: with lookups the plan has `stock_batch/B2` + `inventory/PRD-001`; without them only the order and the ledger row | `inventory` and `batches` stay `undefined` when either lookup is not a function; `build()` refuses `bad-inventory` ("please report this") | F-7 changed, F-17 new (6 broken variants x return, add, no-op; control with real lookups still restores stock; 60-edit monkey); QML `test_makeInput_missing_lookups_are_refused_not_read_as_all_deleted` |
| 2 | MUST: `deferredFailureText` put "A queued order edit was not saved." in front of EVERY rejection. For `role-not-allowed` and `no-tenant-context` the gate runs before the replay check (`index.js` lines 475-486, `applyOperation` at 492), so a resend of an edit that already landed gets them too; the toast contradicted itself ("not saved ... check it before asking a manager to redo the edit"). | scratch repro of the three texts | those two codes get "A queued order edit could not be confirmed." instead; every other code keeps the true "was not saved". Table lookup uses `hasOwnProperty` | F-13 widened (both gate codes, 7 other codes, 4 prototype names); QML `test_failure_texts` |
| 3 | SHOULD: `newKey(nowMs, random)` threw a TypeError for a missing `random` (mid-tap, the busy flag would stay set) and accepted `NaN` as the clock (`adjustOrder:NaN-...`). `makeInput` promised "never throws on junk", `newKey` did not. | read | returns `""` for an unusable clock or random function; the planner refuses `bad-key` | F-1 widened (7 junk pairs + the planner refusal); QML `test_newKey_...` |
| 4 | NICE: the `forAdjustOrder` comment said every text may say "nothing was saved"; no longer true since the role text. | read | comment now names the exception | none (comment) |
**Hand mutants of the new code:** 12 (lookup check dropped for each of the two lookups or both, `newKey` guards dropped one by one, each gate code removed, plain-index gate lookup, wording swapped, `inventory`/`batches` returned without lookups). 12 killed. Old source against the new tests: F-1, F-7, F-13, F-17 fail (4 of 24), as they must.
**Not fixed, logged as KNOWN-ISSUES 224** (owner or AO3b decision, no wrong result today because nothing calls the helper).
**Lint:** `qt_qml_lint.py` on `tests/tst_AdjustFlow.qml`: only `JS-1 var`, `STY-1 id: root`, `ORD-1`, `JS-2`: the house style of all 149 `tests/tst_*.qml` (none uses `let` or `id: root`); not changed. No qmllint here (no Qt, by rule).
**Full runs after the fixes:** `adjustFlow.test.js` 24/24; functions 2633/2633 (after `npm ci`); CI scripts 1254/1254; `skills-index.js --check` current. QML twin NOT run here: CI is the oracle (new head, result recorded below once read).
**CI on the review-sweep head:** pending.
