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

---
## Review sweep of PR #233 (session 2026-12-02/03, new account)
**Ask:** full deep review of PR #233 (skills: requesting-code-review, qt-qml-review, ponytail-audit), fixes in the SAME PR, no parallel agents, no app build or run, no Qt install, quality first, done/next at the end.
**Rules this session:** clone fresh; push to the PR branch `feat/2026-12-01-ao3a-adjust-order-flow` (fixes belong in the same PR); every commit message carries `tsadmin@gmail.com`; PAT topic: no tokens, credential helper reads it from the environment (never written to `.git/config`).
**Resume:** `git clone` the repo, `git checkout feat/2026-12-01-ao3a-adjust-order-flow`, read this file and test plan section 6. If a step below is unchecked, do it first.

- [x] R1. Read the three skills; cloned; fetched PR 233 (15 files, +948/-29, base `e68a9d7`, head `e414cb2`).
- [x] R2. Read `AdjustFlow.js`, the `FailureCause` change, `adjustFlow.test.js` (23), `tst_AdjustFlow.qml`, design D-AW-1..8, server gate order (`functions/index.js` 475-492), `AdjustPlan.build` contract, `RestockFlow.classify/localDate`, `OperationKeys`, `OutboxStore.hasParkedForEntity`. Baseline: 23/23 green.
- [x] R3. Reproduced 2 bugs in a scratch test (deleted afterwards): missing lookups -> return-only edit planned with NO stock op; deferred text "not saved" for the two gate codes.
- [x] R4. Fixed in `AdjustFlow.js`: lookups missing -> `inventory`/`batches` undefined -> `bad-inventory`; `deferredFailureText` gate codes -> "could not be confirmed"; `newKey` junk -> `""`. `FailureCause` comment corrected.
- [x] R5. Tests: F-1, F-7, F-13 widened, F-17 new (Node 24/24); QML twin widened + 1 new function (15). Old source vs new tests: 4 fail as required. 12 hand mutants, 12 killed.
- [x] R6. Full runs: functions 2633/2633 (after `npm ci`), CI scripts 1254/1254, skills index current. Lint: only house-style rows (var, id: root) on the twin.
- [x] R7. Docs: test plan section 6, Skill 202 (rules 3, 4, 7, 9), design D-AW-1/7, AGENTS, README, KNOWN-ISSUES 224.
- [x] R8. Pushed `c672df4`; CI green 6385/6385 (QML 3494, Functions 2633, Rules 129, E2E 129).
- [ ] R9. Owner: review PR #233 and KNOWN-ISSUES 224 observations (1)-(3) before AO3b.

## Next (unchanged order)
1. AO2b (planner emits the damaged-return pair). 2. AO3b (the thin caller + 7 QML + 2 e2e rewrites; use KNOWN-ISSUES 224 observations). 3. AO4 device pass (owner).

## Leftovers slice (same session, stacked branch `fix/2026-12-03-ao3a-review-leftovers`, base = `c672df4`)
- [x] L1. KNOWN-ISSUES 224 (1): `forAdjustOrder` maps `no-tenant-context` to `forAccess()`.
- [x] L2. 224 (2): `bad-text` text names reason, note and actor; F-11 counts it with the app-bug reasons.
- [x] L3. 224 (3): `opRecords` skips created records.
- [x] L4. New F-18 + QML twin test for the fixed texts (`OFFLINE_TEXT` had none).
- [x] L5. 8 hand mutants, 8 killed; Node 25/25; functions 2634/2634.
- [x] L6. Pushed; PR #235 opened with base = the PR #233 branch (stacked); CI green 6387/6387.
- [x] L7. #233 was squash-merged to `main` (`66b6f2f`, tree identical to `c672df4`). #235 rebased with `git rebase --onto origin/main c672df4` (2 commits, no conflicts), force-pushed with lease, base retargeted to `main`.
- [ ] L8. CI green on the rebased head; owner reviews and merges #235.
