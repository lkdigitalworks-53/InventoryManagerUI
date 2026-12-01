# Test plan: AO2, the adjust-order client plan (pure helpers, dormant)

Branch `feat/2026-12-01-ao2-adjust-order-client-plan`. Design: `specs/2026-12-01-ao2-adjust-order-client-plan-design.md` (D-AJ-1..12) on top of `specs/2026-11-29-adjust-order-atomic-operation-design.md` (the server rules). Standard format (Skill 49).
Honesty note: no QML component, no store, no rules, no server file changed. Node tests were RUN in the sandbox against the real server code, the real `OrdersStore` / `TransactionStore` function bodies and the real helpers. QML twins (`tests/tst_*.qml`) were run only in a throwaway Node harness (no Qt in the sandbox); the real qmltestrunner runs in CI.

## 1. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `functions/test/adjustPlan.test.js` (new) | 43 | RUN 43/43 | K-1..K-4 keys and ids (nonce, key, `isAdjustOrderKey` against every other op's key, id families never collide, server accepts the key for `adjustOrder`); B-1..B-19 build: partial return, ledger = order total, two-batch and merged-batch returns, damaged, removed line, exchange, repair batch (literal id), price, discount, sub-half-cent discount, no-op, pre-FIFO, missing batch, deleted product, second adjustment, no-ledger order, text neutralised, input untouched, op order, cent rounding; D-1..D-5 drift guards against the REAL `recordReturn`, `recordPriceAdjust`, `buildSaleDocs`, `totalsForOrder` and the refund rate; R-1..R-6 refusals (every reason, bad lines with index, stock wording, braces, 200-op cap and 199 ok, doc size); F-1, F-2 `reflect`; W-1, W-2 wording and label; M-1 monkey, M-2 junk |
| `functions/test/failureCauseCodes.test.js` | C-2 widened | RUN | every server code has an adjust text; the kind equals the completion's for each code it explains, and is a bug for the rest (incl. `mint-exhausted`) |
| `functions/test/operationLogic.adjustOrder.test.js` | G-2 widened | RUN | the dormancy guard now also forbids any non-helper file from naming `AdjustPlan`, the keys or `forAdjustOrder` (AO3 replaces it) |
| `functions/test/addProductPlan.test.js` | G-1 narrowed | RUN | skips `AdjustPlan.js` (it imports `AddProductPlan.js` for the shared time checks) |
| `tests/tst_AdjustPlan.qml` (new, CI) | 14 functions | harness 14/14 | the main cases for the QML engine (number formatting, JSON round trip, string handling) |
| `tests/tst_OperationKeys.qml`, `tst_FailureCause.qml`, `tst_DescribeItem.qml` (CI) | +2, +1, +1 | harness green | keys and ids, `forAdjustOrder`, the label |

Totals RUN after merging `main` (#228, #229) and the PR #230 sweep: functions 2598/2598 (2555 on `main` + 43), CI scripts 1254/1254, `skills-index.js --check` current.
**Sweep cases (PR #230):** R-7 reason/note cap (500 exact, 501 refused, trimmed spaces, both reported, the 400 KB note), R-8 `stockComplete` must be exactly `true` (six bad values) and the deleted-product story it protects, R-9 two lines with no productId refused / one is safe and the real server accepts its plan, R-1 extended (empty actor). QML twin: the same refusals in `test_refusals_each_have_their_own_reason`. M-2 (monkey) now also junks `stockComplete`. 6 more hand mutants (flag check removed, actor check removed, both caps off by one, name-only limit off by one, text refusal removed): 6/6 killed.
**Hand mutants of `AdjustPlan.js`:** 30 (restock flag, return sign, stock sign, missing floor, clamp on an increase, no-op guard, half-cent guard, merge of one batch, uncovered repair, repair batch remaining, ledger totals, legacy fallback, truncated history, rounding, added-unit tax, deleted-product check, stock off-by-one, braces check, op cap, ledger-complete, condition check, duplicate lines, price cap, refund rate, price tax sign, surviving lineage, added lineage, `reflect` shape x2, movement kind). 29 killed on the first run; the survivor (rounding removed) led to B-19, then it was killed. 30/30.
**The monkey (M-1):** 600 seeded random edits (quantities, prices, discounts, exchange, damaged, thin stock, missing batch, deleted product). Every non-no-op plan is accepted by the REAL server and keeps: order tax and total = ledger sum, stock and batch quantities equal `predicted`, nothing negative, `reflect` equals the stored order, ids unique, the same input gives the same ops.

## 2. Regression tests
The whole functions suite (2598) passes. The old keys (`restock`, `addProduct`, `createOrder`, `completeOrder`) are asserted unchanged (K-3). `forCreateOrder`, `forRestock`, `forAddProduct` are untouched (W-1 asserts one).

## 3. E2E
None. Nothing sends the operation; AO1's emulator cases already cover the server. AO3 adds the device-path e2e.

## 4. Rules
None changed.

## On-device test plan (Taher; AO2 changes nothing visible, so this is a smoke of a build that contains the helpers)
Prerequisite: a build of this branch (CI builds it; I did not build or run the app).
### Happy path
1. Launch, sign in as owner on the dev tenant. Expect: no new toast, no console warning mentioning `AdjustPlan`.
2. Complete an order, then open it and return one unit (restock). Expect: exactly as before (the OLD path still runs): stock up, a History return row.
3. Stuck-writes sheet (Settings): existing items keep their labels ("Order completion", "Restock", "Add product", "New order").
### Negative
- Return more units than the order has: the dialog's own message, nothing saved.
- Exchange for a product with too little stock: the dialog's own "not enough stock" message.
### Edge cases
- A customer named `{{x}}` (typed through the old path) can still be returned against through the OLD path; after AO3 it will be refused as reserved text (the planner already says so).
- Price change and discount change on a completed order: History shows a price adjustment row, as before.
### Affected areas
None by design: the helpers are imported by no component.
### Regression
Add a product, restock it, create and complete an order, import a CSV: unchanged.
### Monkey
Two minutes of rapid return / exchange / price edits on completed orders: no crash, no new console warning.
### Not testable on device until AO3
The plan itself, the single atomic save, the refusals offline and on a conflict.

## 5. CI result
Head `1532e31` (PR #230 sweep + merge of `main`): **ALL GREEN 6333/6333** (QML 3478 including the new twin cases, Functions 2598, Rules 129, E2E 128; CI scripts job passed). The QML twin ran on the real `qmltestrunner` for the first time here.
