# CHECKPOINT: RV2, pure `ReopenPlan.js` (atomic-ops step 3), started 2027-01-01

**Branch:** `feat/2027-01-01-rv2-reopen-plan` (base `main` @ `a1cbfbc`; #248 RV1 and #251 RA2b-2 merged).
**Previous checkpoint:** `docs/superpowers/specs/2027-01-01-pr251-merged-prev-CHECKPOINT.md`.
**Resume:** clone, checkout the branch, read this file and "RV2 design" (section 7) in
`docs/superpowers/specs/2026-12-30-reopen-order-atomic-operation-design.md`. Do the first unchecked step.
**Scope:** pure helper + key + tests + docs. Dormant. No screens, no `DataModel` change, no app build, no Qt install (CI runs QML). RV3 (wiring) is a later PR.
**Rules (owner):** branch work; push without asking; commits carry dextran52@gmail.com.

- [x] 1. Read design, `AdjustPlan.js`, server `checkReopenOrder`, report math. Baseline `node --test` 3024/3024.
- [x] 2. Design section 7.
- [x] 3. Tests first (Node against the real server code), red before the helper existed.
- [x] 4. `ReopenPlan.js` + `reopenOrderKey`; `AJ.readResults`, `SM.visibleLength` shared. Node 3052/3052.
- [x] 5. QML cases, coverage (100% lines/functions), 37/37 mutants, emulator e2e case. Node 3054/3054.
- [x] 6. Docs: test plan, KNOWN-ISSUES 324-327, STATUS 33, Skill 223, AGENTS, README. PR #252.
- [x] 7. CI green on PR #252 (`a4e3a24`): 6991/6991 (QML 3658, Functions 3054, Rules 129, E2E 150), mergeable.

## Next
Owner: review and merge PR #252. Open before RV3: KNOWN-ISSUES 328 (older orders the planner refuses).
Then **RV3** (design 7.6), RV4 device pass, `completeImportedOrder`, step 4.

## PR #252 deep review (2027-01-01, new session)
Commits carry tsadmin@gmail.com from here (owner's current instruction).
- [x] R0. Rebased on `main` @ `c11e7ec` (#250), pushed. Conflicts: CHECKPOINT (ours), OperationKeys and docs (kept both). #250 took Skill 220-222 and issues 315-323, so RV2's are now Skill 223 and issues 324-327. Commit subjects still show the old numbers. #250's checkpoint: `docs/superpowers/specs/2027-01-01-pr250-merged-CHECKPOINT.md`.
- [x] R1. Correctness review of `ReopenPlan.js`, `AdjustPlan.js`/`StockMovements.js` diff, keys, against server `checkReopenOrder`.
- [x] R2. QML lint and QML rules (tests file, helper).
- [x] R3. Ponytail audit of the PR's code and tests.
- [x] R4. Fixes, test first: return rows take channel/staff from the sale row (H-9, H-10, red first); adjust ids reuse `_indexed`. Node 3089/3089.
- [x] R5. QML case, test plan, design 7.2/7.6, KNOWN-ISSUES 328-330, Skill 223, AGENTS, STATUS. Push.
- [x] R6. CI green on `311fa2e`: 7052/7052 (QML 3667, Functions 3103, Rules 129, E2E 153), mergeable clean.
