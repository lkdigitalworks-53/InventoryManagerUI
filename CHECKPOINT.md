# CHECKPOINT: AO2b (planner emits the damaged-return pair), session of 2026-12-03

**Branch:** `feat/2026-12-02-ao2b-damaged-return-pair` (base `main` @ `9b13e61`, after #233 and #235). New PR.
**Ask:** take the next atomic-ops task after PR #233, design in-session, implement, document out-of-scope findings, quality and robustness first, done/next at the end, caveman FULL, ponytail.
**Rules (owner):** clone each session; branch work; push without asking; do not build or run the app; no Qt install (CI runs QML); every commit message carries `allibaas52@gmail.com` (the two original commits of this PR carry `taher.lkdw@gmail.com`, left as they are); PAT topic: no tokens.
**Previous checkpoint archived:** `docs/superpowers/specs/2026-12-03-pr235-merged-prev-CHECKPOINT.md` (AO3a, #233 review sweep, #235 leftovers).
**Resume:** `git clone`, `git checkout feat/2026-12-02-ao2b-damaged-return-pair`, read this file and test plan section 5. Do the first unchecked step.

## Steps
- [x] 1. Read memory, cloned, read STATUS (sections 23-27), CHECKPOINT, AO1/AO2/AO3a designs, `AdjustPlan.js`, server `checkAdjustOrder`, F3 server tests. Open PRs: #232 (RA1b, other session), #39, #29 (old). #233 and #235 are on `main`.
- [x] 2. Scope call: next in arc order is AO2b (prerequisite of AO3b). AO3b (7 QML tests + 2 e2e rewrites, CI-only) is NOT in this turn: money and stock path, needs its own PR.
- [x] 3. Design written (D-AB-1..5), including the write-budget gap found while tracing the new op shape.
- [x] 4. `AdjustPlan.js`: pair per damaged product (zero delta, no floor, no batch credit), none for deleted product or no productId; `_writeBudget` + `MAX_TXN_WRITES`.
- [x] 5. Tests: B-4 changed, B-4b..e, R-9, R-10 (Node 49/49 against the real server); QML twin +3 functions (harness 17/17). 13 hand mutants, 13 killed. Full functions suite 2640/2640.
- [x] 6. Docs: design, test plan + index, Skill 206 (+ index), KNOWN-ISSUES 239-241, STATUS section 28, AGENTS, README, AO3a design prerequisite marked done.
- [x] 7. Pushed `3d25417`, PR #236 opened, CI ALL GREEN 6396/6396 (QML 3498, Functions 2640, Rules 129, E2E 129), recorded in the test plan section 5.
- [ ] 8. Owner: review the PR, veto D-AB-1..5, decide KNOWN-ISSUES 241.

## Next
1. **AO3b** (own PR): wire `DataModel._tryAdjustOrder` + `adjustOrderForImport` to `AdjustFlow` + `recordOperation("adjustOrder", ..., { awaitServer: true })`; delete the old path; rewrite `tst_DataModel_movementKinds`, `tst_DataModel_discountEditTax`, `tst_DataModel_adjustOrderSyncGuard`, `tst_AdjustDiscountRepro`, `tst_OrderMetadataEditPreservesConsumption`, `tst_OrdersStore_applyAdjustment`, `tst_DataModel_deleteGuards`, e2e `tst_ReturnAfterMetadataEditE2E`, `pickerOrder.e2e.test.js`; wiring guard replaces G-2; re-prove C-AO-3. Deploy functions (incl. #231) BEFORE it. Suggested split: AO3b-1 caller + unit-test rewrites, AO3b-2 e2e rewrites.
2. AO4 device pass (yours), then `_reverseCompletedOrder`, `completeImportedOrder`, step 4. AP4 still yours.

## Review sweep of PR #236 (session of 2026-12-02, same branch, fixes in the same PR)
**Ask:** full deep review via requesting-code-review, qt-qml-review, ponytail-audit; no parallel agents; one chat turn; fixes in the PR; done/next at the end. Details and finding table: test plan section 6.
**Resume:** `git clone`, `git checkout feat/2026-12-02-ao2b-damaged-return-pair`, read this section and test plan section 6. Do the first unchecked step.
- [x] R1. Read the planner diff against the server (`checkAdjustOrder`, budget formula, movement kinds, reason rule): logic matches; 82 fit, 83 refused.
- [x] R2. Ran the Node planner file (49/49) and 11 hand mutants: 2 survived (`>=` at the exact limit, floor of one row).
- [x] R3. Tests: R-10..R-13 (renamed, real write-count oracle, exact 500, `_writeBudget` alone), QML twin +2 functions and the empty condition. Node 51/51, QML harness 19/19, full functions suite 2642/2642, 16 mutants all killed.
- [x] R4. Ponytail: one redundant comment deleted. QML linter on the diff: only the file's existing `var` style and one false-positive `ORD-1`.
- [x] R5. Docs: test plan section 6, KNOWN-ISSUES 242, Skill 206 rules and counts, STATUS section 28 evidence, test-plan index, AGENTS test ids, AO3 wire design sentence.
- [x] R6. Pushed `bc29d7e`; CI green 6400/6400 (test plan section 6, last line). PR body numbers refreshed.
- [ ] R7. Owner: veto D-AB-1..5, decide KNOWN-ISSUES 241 and 242.

## Rebase on main (session of 2026-12-03)
- [x] Rebased the 4 commits of this PR onto main `b21f0a7` (#232 RA1b merged). Conflicts were docs only; CHECKPOINT kept ours. #232 took KNOWN-ISSUES 225-238 and Skills 203-205, so this PR's items are renumbered: KNOWN-ISSUES 225-228 -> 239-242, Skill 203 -> 206. SKILLS-INDEX regenerated (207 skills). Force-with-lease pushed.
- [x] Renumbered every reference (design, test plan, STATUS, AGENTS, CHECKPOINT).
- [ ] CI on the rebased head not yet read.
