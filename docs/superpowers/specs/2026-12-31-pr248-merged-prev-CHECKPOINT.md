# CHECKPOINT: RV1, server `reopenOrder` operation (atomic-ops step 3)

**Branch:** `feat/2026-12-30-rv1-reopen-order-server-op` (base `main` @ `07ac62c`, PR #243 merged, deployed, device tested).
**Previous checkpoint:** `docs/superpowers/specs/2026-12-30-pr243-merged-prev-CHECKPOINT.md`.
**Resume:** clone, checkout the branch, read this file + the design, do the first unchecked step.
**Scope:** server only, dormant. No QML screens, no app build, no Qt install. Planner (RV2) and wiring (RV3) are later PRs.

- [x] 1. Read STATUS, `_reverseCompletedOrder`, server op rules.
- [x] 2. Design: `docs/superpowers/specs/2026-12-30-reopen-order-atomic-operation-design.md`.
- [x] 3. Tests first (red 20/21), `checkReopenOrder`, role gate, FailureCause code. Node 2938/2938, 33/33 mutants.
- [x] 4. Handler role tests, emulator e2e cases (CI only).
- [x] 5. Docs: test plan, KNOWN-ISSUES 303-306, STATUS 32, Skill 218, AGENTS, README.
- [x] 6. PR #248. CI on `1312a09`: 6802/6802 (QML 3595, Functions 2938, Rules 129, E2E 140).
- [x] 7. Owner answers applied; `main` (#245-#247) merged in, KI renumbered 303-306, Skill 218. Functions 3003/3003. CI on `ac9e4da`: 6915/6915 (QML 3636, Functions 3003, Rules 129, E2E 147), PR mergeable.

## Next
Owner answered 2026-12-31: Q-RV-1 refuse offline and on conflict; Q-RV-3 typed reason required (server rule added to this PR).
1. Owner: review and merge PR #248, deploy functions, run the test plan's device steps.
2. **RV2 (not started)** `qml/helper/ReopenPlan.js`, pure and dormant, Node tests against this server code. Input includes the
   typed reason (row `note`, `reason: "reopened"`). Fixes KNOWN-ISSUES 304-306. Start from `qml/helper/AdjustPlan.js`.
3. RV3 wire: reason field in the dialog, refuse offline, delete `_reverseCompletedOrder`, replace guard RV-18.

## PR #248 deep review (2026-12-31)
Scope: `origin/main...27ae169`. No `.qml` in the diff (one `.js` change), so the QML lint has no input. Same branch, no parallel agents.
- [x] R1. Read diff and connected code. `node --test` 3003/3003 before any change.
- [x] R2. Findings: (A) inventory delta WITHOUT `movements` accepted, ledger gets `adjustment` (reproduced on the fake DB);
  (B) SRP-17 passes "reopenOrder" as the ops argument, so it asserts nothing about reopen; (C) repair batches not bounded per
  product; (D) weak asserts (RV-04, RV-10, RV-12), no mint test, no QML case for `invalid-reopen`; (E) e2e wipe leaves docs.
- [x] R3. Tests first (RV-12, 20, 22 red), fixed A and C, then B, D, E. `node --test` 3006/3006, 6/6 new mutants killed.
- [x] R4. Docs (design, test plan, Skill 218 rules 5-6, KNOWN-ISSUES 307-308, STATUS, AGENTS), pushed.
- [x] R5. CI green on `665a190`: 6919/6919 tests passed (QML, Functions, Rules, E2E).

Owner decisions open: (1) KNOWN-ISSUES 308, fix before RV3? (2) pin reopened lines to the old lines? Recommended: no.
