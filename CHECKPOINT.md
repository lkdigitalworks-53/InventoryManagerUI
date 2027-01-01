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
- [x] 6. Docs: test plan, KNOWN-ISSUES 315-318, STATUS 33, Skill 220, AGENTS, README. PR #252.
- [x] 7. CI green on PR #252 (`a4e3a24`): 6991/6991 (QML 3658, Functions 3054, Rules 129, E2E 150), mergeable.

## Next
Owner: review PR #252. Open decisions: (1) money source, design 7.3 (built: ledger); (2) KNOWN-ISSUES 308 server fix before RV3 or later.
Then **RV3** (design 7.6), RV4 device pass, `completeImportedOrder`, step 4.
