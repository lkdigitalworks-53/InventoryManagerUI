# Test plan: AO3a, the adjust-order wiring decisions (pure helper, dormant)

Branch `feat/2026-12-01-ao3a-adjust-order-flow`. Design: `specs/2026-12-01-ao3-adjust-order-wire-design.md` (D-AW-1..8).
Honesty note: no component, store, rules or server file changed. One QML helper line set changed (`FailureCause.forAdjustOrder`, one new case). The Node tests were RUN in the sandbox against the real server code and the real function bodies of `OrdersStore`, `InventoryStore`, `StockBatchStore` and `TransactionStore` (extracted into a vm). The QML twin was NOT run (no Qt in the sandbox, by rule); CI is the oracle.

## 1. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `functions/test/adjustFlow.test.js` (new) | 23 | RUN 23/23 | F-1 key; F-2 classify; F-3 productIds; F-4..F-7 makeInput (four fields only, oldest-first batches, strict flags, UTC+5:30 day, absent = deleted, copies, junk never throws); E-1..E-7 makeInput -> REAL planner -> REAL server (return+exchange+price, no-op, half-read flags, deleted product write-off, out of stock, record list, 300-edit monkey); F-8 guards; F-9 opRecords; F-10/F-11 refusal text per reason + scan of `AdjustPlan.js` reasons; F-12 productAt; F-13 failure texts; F-14 role kind and the other ops unchanged; F-15 re-read scope; F-16 done texts |
| `tests/tst_AdjustFlow.qml` (new, CI) | 14 functions | not run here | the pure rows in the QML engine |
| `functions/test/failureCauseCodes.test.js` | unchanged, passes | RUN | every code still has an adjust text |

**Hand mutants of `AdjustFlow.js`:** 25. 24 killed on the first or second run; the two first-run survivors became a deleted redundant default and a timezone test (UTC 20:00 = next day in Kolkata); 1 equivalent mutant remains (`qtyRemaining || 0`: the planner already defaults a missing batch quantity).
**The monkey (E-7):** 300 seeded edits (quantities, prices, discounts, exchange, deleted product, missing batch, half-read flags, 600-character note). Every plan is a refusal with a text, a no-op, or accepted by the real server and read back by `reflect`.

## 2. Regression tests
Whole functions suite after merging `main` (#231): 2632/2632. CI scripts 1254/1254. The old keys and the other `forX` role answers are asserted unchanged (F-14).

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
