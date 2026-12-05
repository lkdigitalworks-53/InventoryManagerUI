# Test plan: AO2b, the planner emits the damaged-return pair (client, pure, dormant)

Branch `feat/2026-12-02-ao2b-damaged-return-pair`. Design: `specs/2026-12-03-ao2b-damaged-return-pair-design.md` (D-AB-1..5).
Honesty note: one QML helper changed (`AdjustPlan.js`); nothing imports it from a component yet, so there is nothing to see on the phone. I did not build or run the app and did not install Qt. The Node tests were RUN here against the real server code (`validateOperationRequest` + `applyOperation` on the strict fake DB) and the real store bodies. The QML twin was run in a throwaway Node harness (17/17); the real `qmltestrunner` run is CI.

## 1. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `functions/test/adjustPlan.test.js` | 51 (was 43) | RUN 51/51 | B-4 (changed) pair shape, floors/clamps, predicted stock, no batch credit, server accepts, stock and batches unchanged after apply; B-4b two damaged products plus a good added unit in one operation; B-4c ledger rows net zero, write-off reason, server-stamped loss value from the product cost price; B-4d deleted product and a no-productId line get no stock op; B-4e restock and empty condition unchanged; R-10 82 damaged lines fit (495 writes, server accepts and applies, the fake DB wrote exactly 495), 83 refused with `(501 writes, limit 500)`, constant equals the server's, an over-budget request is refused by the server; R-11 over a 300-edit monkey the server accepts every plan and `_writeBudget` is never below the fake DB's real write count (review sweep: it used to compare the formula with a copy of itself); R-12 the exact limit: a plan of 500 writes is built, accepted and applied (500 written), 502 is refused by planner and server (review sweep); R-13 `_writeBudget` on its own, floor of one row per inventory op (review sweep). The existing 600-edit real-server monkey (30 % damaged) still passes. |
| `tests/tst_AdjustPlan.qml` | 19 functions (was 14) | harness 19/19; CI is the oracle | the same rows in the QML engine |
| whole functions suite | 2756 | RUN 2756/2756 (was 2748; main moved with #232) | regression |

**Hand mutants (13, all killed):** pair removed, write-off sign flipped, return reason changed, net -N instead of 0, pair for a deleted product, pair also on restock, budget without the marker, budget without the movement rows, budget check removed, limit 400, op count used as the budget, floor on the zero delta, damaged treated as restock.
**Old source against the new tests:** B-4, B-4b, B-4c, B-4d (pair), R-10 fail as required.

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

## 6. Review sweep of PR #236 (session of 2026-12-02; requesting-code-review, qt-qml-review, ponytail-audit; no parallel agents)
Checked: the planner against the server (`checkAdjustOrder`, `validateOperationRequest` budget, `movementLogic` kinds and reason rule), the damaged pair, the budget arithmetic (82 fit, 83 refused), every doc number and id, the QML linter on the diff (only `JS-1 var` and one `ORD-1` false positive, both the file's existing style), 16 distinct hand mutants on the budget and the pair. Node and QML-harness runs are in the table above; the real `qmltestrunner` run is CI.

| # | Sev | Finding | Fix |
|---|---|---|---|
| F-1 | Important (test gap) | No test sat on the limit itself. The mutant `writes >= MAX_TXN_WRITES` survived: 495 fits and 501 is refused either way, so a plan of exactly 500 could have been refused for nothing. | R-12 (and a QML twin function): 80 damaged lines + 5 repriced + 1 added product = exactly 500 writes, built, accepted, applied; 502 refused by the planner and the server. |
| F-2 | Important (test gap) | The mutant `Math.max(0, ...)` survived: the floor of one row for an inventory op is unreachable through `build` (every inventory op carries a movement), so only a direct call can pin it. | R-13 (and a QML twin function). |
| F-3 | Important (weak oracle) | Old R-10 compared `_writeBudget` with a copy of its own formula, which cannot fail. | R-11: the server accepts every plan of the 300-edit monkey and the budget is never below the fake DB's real write count; a guard fails the test if the monkey stops reaching the damaged branch. R-10 also asserts the 82-line plan wrote exactly 495. |
| F-4 | Minor (names) | Two tests were called `R-9` and the AO2b ones sat before R-8. | AO2b tests are R-10 to R-13; AGENTS and this plan say so. |
| F-5 | Minor (docs) | The AO3 wire design still said "`AdjustPlan` still plans a damaged return with NO stock op" right after "DONE". Empty condition was not in the QML twin. | Sentence made historical; the QML restock test also runs the empty condition. |
| F-6 | Minor (ponytail) | A comment repeated the 4 lines above it. | Deleted (net -1 line of code). |

**Not changed, owner decisions** (KNOWN-ISSUES 242): the refusal text shows `(501 writes, limit 500)` to the person through `AdjustFlow.refusalText`; D-AB-1..5 and KNOWN-ISSUES 241 are still open for you. **Noted, not rewritten:** the two original commits carry `taher.lkdw@gmail.com`; the review commits carry `allibaas52@gmail.com`.

**Mutants of the sweep:** 16 distinct (pair sign, return reason, damaged guard, floor, message, cap 499/500/501, `>=`, marker, rows, ops-only count, one write per op, rows counted on batches, check removed, empty condition as damaged). 2 survived the original tests (F-1, F-2); all die now in Node, 4 re-run on the QML twin die too.
**CI result of the review head `bc29d7e`:** all green, 6400/6400 (QML 3500, functions 2642, rules 129, E2E 129); +4 over the earlier 6396, matching the 2 Node and 2 QML rows added by the sweep.
