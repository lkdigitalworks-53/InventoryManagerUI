# CHECKPOINT: P1 S2e-2a (server `removeStock` operation), session of 2026-12-31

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

## Resume notes
- Full Node suite 3000/3000. QML and emulator e2e run only in CI.
- After 2a merges: deploy functions. Next slice 2b (client planner, not wired). Ask the owner Q1-Q4 (design spec, section 5) before 2c.
- #248 will conflict in `operationLogic.js` (OP_TYPES and its test pins) and must renumber its KNOWN-ISSUES and Skill entries.

## 2026-12-31, later: owner said keep ALL of S2e-2 in PR #250; Q1-Q4 picks accepted
Q1 owner/admin only. Q2 refused offline. Q3 "Remove stock" on the product sheet beside Restock. Q4 Edit Product decrease stays `adjustment` + reason, with a hint.
- [ ] 8. 2b client planner `qml/helper/RemoveStockPlan.js` + FailureCause + DescribeItem + tests
- [ ] 9. store wiring (online only), rejection handling
- [ ] 10. 2c sheet, button, hint, feed row
- [ ] 11. 2d F2: refuse deleting a product with stock
- [ ] 12. test plan, docs, CI
