# P1 S2e-2a test plan: server `removeStock` operation (2026-12-31)

Branch `feat/2026-12-31-p1-s2e2a-remove-stock-server-op`. Design: `../specs/2026-12-31-p1-s2e2-stock-removal-design.md`. Standard format (Skill 49).

## 1. What is covered, by layer
| Layer | Cases | Run? |
|---|---|---|
| Unit: validation | `functions/test/operationLogic.removeStock.test.js` RS-01..09: six kinds, fractions, every refused shape, reason rule, feed row | Node, passed |
| Functional: apply on the strict fake DB | RS-10..15: happy path, replay, zero writes on shortage or missing doc, another product's batch, server cost value | Node, passed |
| Regression: stock register | RS-16: each kind lands in its own column and balances | Node, passed |
| Monkey | RS-17: 1500 seeded random removals, units conserved or nothing written | Node, passed |
| Roles | RS-18..20, `serverRolePolicy.test.js` SRP-17 | Node, passed |
| Drift pins | op type lists, activity kinds, failure codes | Node, passed |
| Mutants | 15 deliberate breaks of the new rules, all caught (run by hand, script not committed) | done |
| QML | `tst_FailureCause.qml`: `invalid-removal` is classified | CI only |
| E2E | `recordOperation.e2e.test.js`, cases `S2e-2a:` (stock, batch, one costed row, replay; shortage, foreign batch, staff, `recordDelta` side door) | CI only |
| Rules | no Firestore or Storage rule change | n/a |

Coverage: `rolePolicy.js` 100% lines and branches (skip `SRP-3[2-9]` when measuring, KNOWN-ISSUES 304). `operationLogic.js`: no uncovered branch in the new code.

## 2. How to test on a device
Nothing on screen sends `removeStock`. Deploy functions, then check nothing regressed:
1. Owner: add a product with stock, restock it, sell it. Expected: all succeed, register balances.
2. Manager: edit a completed order, return one unit as damaged. Expected: saved; register shows one sales return and one write-off.
3. Staff: complete own order. Expected: succeeds.
4. Staff: Orders and Inventory screens load as before; no new error banner.

Negative, edge, multiple-scenario and monkey cases for removal itself have no screen yet; they are the automated cases above. On-device versions belong to the 2c test plan.

## 3. Known gaps
KNOWN-ISSUES 303, 304. No concurrency test against real Firestore (two removals racing the same batch); floors are checked inside the transaction.
