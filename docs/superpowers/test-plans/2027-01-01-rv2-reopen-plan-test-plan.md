# RV2 test plan: pure `ReopenPlan.js` (dormant)

Design: `../specs/2026-12-30-reopen-order-atomic-operation-design.md` section 7. Branch `feat/2027-01-01-rv2-reopen-plan`.

## Verification status
- Run in the sandbox: `node --test` in `functions/` 3089/3089 (after the rebase on #250); 37/37 hand mutants of `ReopenPlan.js` killed; 100% line and
  function coverage of `ReopenPlan.js` (measured with `c8`; 98% branches, some `|| ""` / `|| 0` fallbacks unhit). The 37 mutants were run before the PR review; the review's
  change was checked red first (H-9, H-10).
- CI only: `tests/tst_ReopenPlan.qml`, the emulator E2E case. The E2E body was dry-run on the fake DB.
- Not run: no app build, no device.

## 1. Unit tests
| File | Cases |
|---|---|
| `functions/test/reopenPlan.test.js` | keys and ids (K-1), row key set against `recordReturn` (H-2), every refusal (N-1), input never modified (N-2), reason limits (N-3), size limits (N-4), `reflect` (R-1, R-2), exact split (E-11) |
| `tests/tst_ReopenPlan.qml` | same behaviours on the QML engine: keys, happy path, header changes, ledger money, missing batch and deleted product, 13 refusal rows, `reflect`, return rows follow the sale row's channel and staff |

## 2. Functional (real server code on the strict fake DB, same Node file)
- Happy: plain reopen, to `processing`, header changes (H-1, H-3); every report dimension nets to zero.
- Multiple scenarios: price cut + part return + exchange at a newer tax rate + discount (H-4); damaged return (H-5); two lines
  of one product (H-6); everything already returned (H-7); reopen, complete again, reopen (H-8); channel and staff edited on
  the completed order (H-9); several sale generations, no sale row, blank channel (H-10).
- Edge: deleted product, missing batch, no lineage, name-only line, shared batch, no sale rows, `qty` field, zero-unit line,
  money under a product with no units, free lines, foreign ledger rows, sparse data (E-1 to E-11).
- Negative: replay, second device, changed order, unconfirmed completion (S-1, S-2).
- Monkey: 300 seeded orders, randomly adjusted by the real `AdjustPlan` (M-1); junk in every input field (M-2).

## 3. Rules
None: no rules change.

## 4. E2E (`test/e2e/recordOperation.e2e.test.js`, CI only)
RV2: planner ops built from documents read back from real Firestore, posted to the real endpoint: accepted, stock, batch,
repair batch, order, exact money on the return row, replay moves nothing.

## 5. Regression
| Pinned | Where |
|---|---|
| Two lines of one product netted wrong (KNOWN-ISSUES 305) | H-6 |
| `consumption` left on a reopened order (304) | H-1 |
| Half-loaded stores (306) | N-1 `stock-incomplete`, `ledger-incomplete` |
| `AdjustPlan.reflect` unchanged after the shared `readResults` | `adjustPlan.test.js`, `adjustWire.test.js` |
| Return rows stamped with the edited channel/staff (review of PR #252) | H-9, H-10, QML `test_returnRowsFollowTheSale` |
| Nothing imports the planner yet | RV-18 in `operationLogic.reopenOrder.test.js` |

## On-device test plan
Nothing new is reachable on a device: no screen calls the planner. The one thing to check is that the code it shares with
the completed-order edit still behaves.

Prerequisites: app built from this branch, online, owner account, one product with stock, one completed order of 3 units.

### Happy path
1. Open the completed order, change the quantity to 2, save, confirm return (restock) -> "Order updated"; stock +1.
### Negative
2. Lower the quantity again, go offline before Save -> refused before the confirm sheet; stock unchanged.
### Edge cases
3. Edit Product: lower stock with a reason of 2 characters -> refused; with 3 characters -> saved (`visibleLength` is now shared).
### Multiple scenarios
4. Open a completed order, change only channel and staff, save -> saved. Reopen it (old path) -> Analysis by channel may show a
   split between the two channels. Expected today (KNOWN-ISSUES 330), not caused by this branch.
5. Edit one completed order (return 1), then a second one (change price) -> both save; history rows correct.
### Monkey
6. Tap Save repeatedly on an order edit, switch tabs while it sends, go offline and online -> one adjustment in History.
### Affected areas
| File | Automated | On device |
|---|---|---|
| `ReopenPlan.js` (new) | Node, QML, E2E | not reachable |
| `OperationKeys.js` (reopen keys; adjust ids now share `_indexed`) | Node, QML | steps 1, 5 |
| `AdjustPlan.js` (`readResults` extracted) | Node, QML | steps 1, 2 |
| `StockMovements.js` (`visibleLength`) | Node, QML | step 3 |
### Regression tests
7. Reopen the order from step 1 (status -> pending) -> same behaviour as on `main` (old path, unchanged).
