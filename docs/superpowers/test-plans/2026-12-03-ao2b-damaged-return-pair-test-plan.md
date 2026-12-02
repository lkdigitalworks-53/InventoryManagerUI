# Test plan: AO2b, the planner emits the damaged-return pair (client, pure, dormant)

Branch `feat/2026-12-02-ao2b-damaged-return-pair`. Design: `specs/2026-12-03-ao2b-damaged-return-pair-design.md` (D-AB-1..5).
Honesty note: one QML helper changed (`AdjustPlan.js`); nothing imports it from a component yet, so there is nothing to see on the phone. I did not build or run the app and did not install Qt. The Node tests were RUN here against the real server code (`validateOperationRequest` + `applyOperation` on the strict fake DB) and the real store bodies. The QML twin was run in a throwaway Node harness (17/17); the real `qmltestrunner` run is CI.

## 1. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `functions/test/adjustPlan.test.js` | 49 (was 43) | RUN 49/49 | B-4 (changed) pair shape, floors/clamps, predicted stock, no batch credit, server accepts, stock and batches unchanged after apply; B-4b two damaged products plus a good added unit in one operation; B-4c ledger rows net zero, write-off reason, server-stamped loss value from the product cost price; B-4d deleted product and a no-productId line get no stock op; B-4e restock and empty condition unchanged; R-9 82 damaged lines fit (495 writes, server accepts and applies), 83 refused with `(501 writes, limit 500)`, constant equals the server's, an over-budget request is refused by the server; R-10 formula equals the server's over a 300-edit monkey. The existing 600-edit real-server monkey (30 % damaged) still passes. |
| `tests/tst_AdjustPlan.qml` | 17 functions (was 14) | harness 17/17; CI is the oracle | the same rows in the QML engine |
| whole functions suite | 2640 | RUN 2640/2640 (was 2634) | regression |

**Hand mutants (13, all killed):** pair removed, write-off sign flipped, return reason changed, net -N instead of 0, pair for a deleted product, pair also on restock, budget without the marker, budget without the movement rows, budget check removed, limit 400, op count used as the budget, floor on the zero delta, damaged treated as restock.
**Old source against the new tests:** B-4, B-4b, B-4c, B-4d (pair), R-9 fail as required.

## 2. Regression tests
The other 43 planner rows and `adjustFlow.test.js` (25) pass untouched; `operationLogic.adjustOrder.test.js` (the server rules) untouched and green.

## 3. E2E
None: nothing sends the operation yet. AO3b adds the device-path e2e.

## 4. Rules
None changed.

## On-device test plan (Taher; AO2b changes nothing visible: smoke only)
Prerequisite: a build of this branch from CI.
### Happy path
1. Launch as owner. Return one unit of a completed order with condition Damaged. Expect: exactly as before (the OLD path still runs, no stock change, a return row marked damaged).
### Negative / edge
- Return more than was sold, exchange for an out-of-stock product: the dialog's own messages, as before.
### Affected areas
None by design: no component imports `AdjustPlan`.
### Regression
Add product, restock, create and complete an order, import a CSV: unchanged.
### Monkey
Two minutes of rapid return / exchange / price edits: no crash, no new warning.
### Not testable on device until AO3b
The pair in the stock register (two rows netting zero), the 83-line refusal text.

## 5. CI result
Head `3d25417` (PR #236): **ALL GREEN 6396/6396** (QML 3498, Functions 2640, Rules 129, E2E 129; Deploy jobs skipped as for any PR). The QML twin (`tst_AdjustPlan.qml`, 17 functions) passed on the real `qmltestrunner`, as the Node harness predicted.
