# RA2a plan: one server role table, write gates (2026-12-03)

Design: `docs/superpowers/specs/2026-11-29-role-access-audit-design.md`, section "RA2a design" (D-RA2-1..8). Server only, no QML change.

## Tasks (all done in this PR)
1. `functions/lib/rolePolicy.js`: `TABLE` (copy of `qml/helper/RolePolicy.js`), `can`, `canRaiseStock`, `mutationCapability`, `raisesStock`, `writeDenied`, `operationDenied`, `batchDenied`, `OP_TYPE_CAPABILITY`. Frozen, fail closed.
2. `functions/index.js`: `refuseRole` helper (one 403, one log line); `recordMutation`, `recordDelta`, `recordOperation`, `recordMutationsBatch` ask the table after the context and before the apply step. `isOwnerOrAdmin`, `isOwnerAdminOnlyWrite`, `canAdjustOrders` deleted.
3. Tests: `serverRolePolicy.test.js` (SRP-01..30), `index.handlers.roleGates.test.js` (HG-01..16), six old tests that pinned the open behaviour rewritten (R-3, R-5, ownerOnlyWrites grid, staff update, BC-H04, RP-14).
4. E2E: seed an admin identity (`e2e-admin`); three conflict-generator tests use it (`tst_InventoryE2E`, `tst_StaffStoreE2E`, `tst_StockBatchStoreE2E`); two new emulator cases in `recordOperation.e2e.test.js`.
5. Docs: design, this plan, test plan + index, ROLE-ACCESS, SECURITY, KNOWN-ISSUES 254-260 (231 closed, 183 narrowed), Skill 208, README, AGENTS, checkpoint.

## Order of risk
The gate touches every write. Done in this order so each step is testable alone: table (pure), then each endpoint, then the tests the gate changes, then the E2E fixtures the gate would break in CI.

## Not in this PR
Seller binding, completed-order guard, supplier/transaction/batch-cost shapes (RA2b); atomic staff link, read scope (RA2c); logins (RA3); button pass (RA4).
