# CHECKPOINT: RV1, server `reopenOrder` operation (atomic-ops step 3)

**Branch:** `feat/2026-12-30-rv1-reopen-order-server-op` (base `main` @ `07ac62c`, PR #243 merged, deployed, device tested).
**Previous checkpoint:** `docs/superpowers/specs/2026-12-30-pr243-merged-prev-CHECKPOINT.md`.
**Resume:** clone, checkout the branch, read this file + the design, do the first unchecked step.
**Scope:** server only, dormant. No QML screens, no app build, no Qt install. Planner (RV2) and wiring (RV3) are later PRs.

- [x] 1. Read STATUS, `_reverseCompletedOrder`, server op rules.
- [x] 2. Design: `docs/superpowers/specs/2026-12-30-reopen-order-atomic-operation-design.md`.
- [x] 3. Tests first (red 20/21), `checkReopenOrder`, role gate, FailureCause code. Node 2938/2938, 33/33 mutants.
- [ ] 4. Handler role tests, emulator e2e cases.
- [ ] 5. Docs: test plan, KNOWN-ISSUES, STATUS, Skill, AGENTS, README.
- [ ] 6. PR, CI result.
