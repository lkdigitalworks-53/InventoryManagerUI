# CHECKPOINT: AO3a (adjust-order wiring decisions), session of 2026-12-01/02

**Branch:** `feat/2026-12-01-ao3a-adjust-order-flow` (base `main` after #230 and #231, merged in). New PR.
**Ask:** take the next atomic-ops task after PR #230, design and implement in this session, document out-of-scope findings, quality and robustness first, done/next at the end, caveman mode FULL, ponytail full.
**Rules (owner):** clone each session; branch work; push without asking; do not build or run the app; no Qt install (CI runs QML); commit message carries `lkdigitalworks@gmail.com`; PAT topic: no tokens.
**Previous checkpoint archived:** `docs/superpowers/specs/2026-12-02-pr231-merged-prev-CHECKPOINT.md` (F3 damaged return, server).

## Steps
- [x] 1. Read STATUS, AO1/AO2 designs, `_tryAdjustOrder`, NO3a wiring, stores, outbox, gateway.
- [x] 2. Scope call: full AO3 also rewrites 7 QML tests and 2 e2e suites that only CI can run -> split AO3a (pure helper) / AO3b (caller + rewrites). Design written (D-AW-1..8).
- [x] 3. `AdjustFlow.js` + `FailureCause.forAdjustOrder` `role-not-allowed`. Node 23/23, 25 hand mutants (1 equivalent), QML twin written (CI).
- [x] 4. Merged `main` (#231). Renumbered: KNOWN-ISSUES 223, Skill 202, ATOMIC section 27. Functions 2632/2632, scripts 1254/1254.
- [x] 5. Docs: design, test plan + index, KNOWN-ISSUES 223, Skill 202 (+ index), AGENTS, README, STATUS.
- [x] 6. Pushed, PR #233 opened, CI on `f5c9372` ALL GREEN 6383/6383 (QML 3493 incl. twin, Functions 2632, Rules 129, E2E 129). Result recorded in the test plan section 5.
- [ ] 7. Owner: review PR #233, veto D-AW-1..8.

## Next
1. **AO2b:** `AdjustPlan` emits the damaged-return pair (C-AO-5: `sales_return` +N and `write_off` -N in one stock delta, net 0, no batch op, auto reason). Change pin B-4. Prerequisite for AO3b (found at the #231 merge).
2. **AO3b:** `DataModel._tryAdjustOrder` + `adjustOrderForImport` call `AdjustFlow` and `recordOperation("adjustOrder", ..., { awaitServer: true })`; delete the old path; rewrite `tst_DataModel_movementKinds`, `tst_DataModel_discountEditTax`, `tst_DataModel_adjustOrderSyncGuard`, `tst_AdjustDiscountRepro`, `tst_OrderMetadataEditPreservesConsumption`, `tst_OrdersStore_applyAdjustment`, `tst_DataModel_deleteGuards`, e2e `tst_ReturnAfterMetadataEditE2E`, `pickerOrder.e2e.test.js`; replace guard G-2 with a wiring guard; re-prove C-AO-3 with a queued-import-then-adjust test; parity with KNOWN-ISSUES 204/205.
3. AO4 device pass (yours), then `_reverseCompletedOrder`, `completeImportedOrder`, step 4. AP4 still yours.
