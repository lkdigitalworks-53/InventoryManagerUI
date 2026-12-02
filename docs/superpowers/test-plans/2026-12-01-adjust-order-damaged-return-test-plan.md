# Test plan: a damaged return in the `adjustOrder` operation (server only, dormant)

Branch `fix/2026-12-01-adjust-order-damaged-return` (stacked on PR #211). Design: `specs/2026-11-29-adjust-order-atomic-operation-design.md` D-AO-8, C-AO-5. Standard format (Skill 49).
Honesty note: only `functions/lib/operationLogic.js` (`checkAdjustOrder`) and one export in `movementLogic.js` change. No QML, no rules. Node tests below were RUN in the sandbox: `functions/` 2517 -> 2528 (2609 after rebasing onto `main` #230), `.github` scripts 1254, all green. The emulator case and CI are not run in the sandbox; CI is the oracle.

## 1. Unit and functional tests (`functions/test/operationLogic.adjustOrder.test.js`, 37 cases; written first, 10 failed before the change)
| Kind | Cases |
|---|---|
| Happy path | V-14 pure damaged return, partly damaged, damaged exchange, several pairs, several products; B-12 apply: stock and batch unchanged, two rows (`write_off` valued at cost, reason kept), order and ledger row, replay writes nothing |
| Negative | V-15 lone write-off, more than returned, shared return, sale as cover, split over two ops, other product; V-16 every other loss kind and `receipt`; V-17 missing or invisible reason, wrong sign, zero quantity, clamp, decrease without floor, zero delta without a write-off, extra or other field, zero batch delta; B-15 totals that do not match: 409, nothing written |
| Edge | V-18 fractional quantities and a real excess of 0.000001; B-13 server stock 0 and negative; B-14 damaged exchange with an empty shelf: 409, nothing written; B-16 82 lines fit, 83 refused |
| Monkey | V-19: 3000 random movement lists against an independent model; V-13: 1500 corruptions now include the damaged shape |
Guards removed one at a time (pair total, zero rule, float tolerance, kind list): each made at least one test fail (4, 2, 1, 3).

## 2. Regression tests
Restocked return, exchange, price change (V-2, B-1, B-2); the older no-stock-op damaged shape still accepted (V-2, B-3); lone loss kinds still refused (V-7); other operation types (V-12); no QML sends `adjustOrder` (G-2); full suites.

## 3. E2E (real emulator, CI only)
`test/e2e/recordOperation.e2e.test.js` +1: a lone write-off is 400 at its op with no marker; a damaged return lands with stock and batch unchanged, two movement rows, a replay adds nothing.

## 4. Rules
Unchanged: `stock_movements` stays server-written.

## On-device test plan (Taher, after merge; functions deploy only, NO app build)
The app sends no `adjustOrder`, so the phone must behave exactly as before.
1. Happy path: return one unit of a completed order as *restock*: stock +1, one `sales_return` row.
2. Regression: return one unit as *damaged*: stock unchanged, NO new ledger row (until AO3).
3. Negative: as staff, the return action is not offered.
4. Edge: damaged return of a product deleted after the sale completes as before.
5. Multiple scenarios: exchange (restock), exchange (damaged), price change, discount change, each saves.
6. Offline: repeat 2 in airplane mode and reconnect: no error that did not happen before.
7. Monkey: tap Save repeatedly on the return sheet; one adjustment per confirmed save.
Server check after deploy: the functions deploy job is green.

## 5. CI result
PR #231: `c50e547` 6220/6220; after the `main` merge `04a99b3` 6273/6273 (QML, functions, rules, E2E all green; the new emulator case ran).
