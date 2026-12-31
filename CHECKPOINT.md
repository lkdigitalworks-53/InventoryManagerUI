# CHECKPOINT: P1 S2e-2 (stock removal), session of 2026-12-31

**Branch:** `feat/2026-12-31-p1-s2e2a-remove-stock-server-op` (base `main` @ `1a69645`, PR #246 merged).
**Rules (owner):** branch work; push without asking; no build/run; no Qt install (CI runs QML); every commit message ends `(committer taher.lkdw@gmail.com)`.
**Previous checkpoint:** `docs/superpowers/specs/2026-12-31-pr246-merged-prev-CHECKPOINT.md`.
**Design:** `docs/superpowers/specs/2026-12-31-p1-s2e2-stock-removal-design.md`.
**Skills used:** brainstorming, ponytail, qt-qml, qt-ui-design.

**Merged during the session:** #247 RA2b-1, merged into this branch with both role rules kept.
**Other open work (do not duplicate):** #248 RV1 `reopenOrder` (edits `operationLogic.js` OP_TYPES, `rolePolicy.js`, `FailureCause.js`; claims KNOWN-ISSUES 289-293 and Skill 214, so it renumbers on merge).

## Steps
- [x] 1. Read status. Next P1 slice = S2e-2 pickers (recommended in PR #246's checkpoint).
- [x] 2. Design S2e-2, slice into 2a server / 2b client pure / 2c UI / 2d F2.
- [x] 3. Server: op type, shape check, batch ownership check, role gate, loss-kind doors closed.
- [x] 4. Client mirror: `FailureCause.js` code `invalid-removal`.
- [x] 5. Tests (unit, handler, parity, monkey, mutants, e2e in CI).
- [x] 6. Docs: test plan, KNOWN-ISSUES, SKILLS, AGENTS, README, ATOMIC-OPERATIONS-STATUS.
- [x] 7. PR #250 opened; CI green at `4e437c6` (Functions, QML, Rules, E2E). Waiting for owner review.

## 2026-12-31, later: owner said keep ALL of S2e-2 in PR #250; Q1-Q4 picks accepted
Q1 owner/admin only. Q2 refused offline. Q3 "Remove stock" on the product details sheet (Restock is on the card, not the sheet). Q4 Edit Product decrease stays `adjustment` + reason, with a hint.
- [x] 8. 2b client planner `qml/helper/RemoveStockPlan.js` + FailureCause + DescribeItem + tests
- [x] 9. store wiring (online only), rejection handling
- [x] 10. 2c sheet, button, hint, feed row
- [x] 11. 2d F2: refuse deleting a product with stock
- [x] 12. test plan, docs, CI

## Resume notes (final, S2e-2 complete)
- Built 2a-2d. Node: functions 3024, CI scripts 1264, all pass. Test plan: `docs/superpowers/test-plans/2026-12-31-p1-s2e2-stock-removal-test-plan.md`.
- Left: CI on the last commit, owner review, functions deploy, then app build and the device steps.
- Open for the owner: KNOWN-ISSUES 306 (staff see removal notes) and 308 (delete block is phone only).
- #248 will conflict in `operationLogic.js` and renumbers its KNOWN-ISSUES and Skill entries.
