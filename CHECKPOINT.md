# CHECKPOINT: P1 S2e-2 (stock removal), session of 2026-12-31

**Branch:** `feat/2026-12-31-p1-s2e2a-remove-stock-server-op` (base `main` @ `1a69645`, PR #246 merged).
**Rules (owner):** branch work; push without asking; no build/run; no Qt install (CI runs QML); every commit message ends `(committer taher.lkdw@gmail.com)`.
**Previous checkpoint:** `docs/superpowers/specs/2026-12-31-pr246-merged-prev-CHECKPOINT.md`.
**Design:** `docs/superpowers/specs/2026-12-31-p1-s2e2-stock-removal-design.md`.
**Skills used:** brainstorming, ponytail, qt-qml, qt-ui-design.

**Merged during the session:** #247 RA2b-1, merged into this branch with both role rules kept.
**Also merged during the session:** #248 RV1 (`reopenOrder`), merged in; my KNOWN-ISSUES are now 315-321 and Skills 220-221.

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
- CI green at `f95ac4e` (Functions, QML, Rules, E2E). Left: owner review, functions deploy, then app build and the device steps.
- Open for the owner: KNOWN-ISSUES 318 (staff see removal notes) and 320 (delete block is phone only).
- #247 and #248 are merged into this branch. main checkpoint before this: `docs/superpowers/specs/2026-12-31-pr248-merged-prev-CHECKPOINT.md`.

## PR #250 deep review (2027-01-01)
Scope: `origin/main...d7d2ae6` (level with main, CI green at start). Same branch, no parallel agents, inline review.
- [x] R1. Read server diff, client diff, connected code. Baseline functions 3050, CI scripts 1264.
- [x] R2. Findings: (A) Dashboard recent activity has no icon/colour for `stock_removed`; (B) a queued removal was not held in the order pickers (KI 319);
  (C) a completed-order edit could be planned on stock a queued removal had not yet moved; (D) a failed stock-batch load left "Remove stock" saying "loading" until app resume.
- [x] R3. Tests first (15 red), then A-D fixed. functions 3053, CI scripts 1264.
- [x] R4. Docs written and pushed.
- [x] R5. Rebased onto `main` @ `a1cbfbc` (#251 RA2b-2). This checkpoint kept; main's is in `docs/superpowers/specs/2026-12-31-pr251-merged-prev-CHECKPOINT.md`.
  Clash renumbering: this PR's KNOWN-ISSUES are 315-323, Skills 220-222. Role rules combined in `writeDenied` (removal rule, then staff `stockOutsideSale`), RS-20 pins both.
  The rebase is linear, so the two old merge commits are gone; the last commit restores what they held. Old head: `6bac4d4`.
- [x] R6. CI green on `f6d0448` (Functions, QML, Rules, E2E); PR mergeable, clean. Left: owner review, merge. Deploy functions before the app build.

## PR #250 second deep review (2027-01-01, new session)
Scope: `origin/main...8ff0910` (level with main). Same branch, inline review, no parallel agents.
- [x] S1. Read server diff, client diff, connected code; QML linter on the diff (style rows only, qmllint not installed).
- [ ] S2. Findings: (E) Edit Product keeps the stock it opened with, so a Save after a removal (or sale, restock) landed puts the
  units back as an `adjustment`; (F) stuck-sync row names a removal by its first batch id; (G) the delete refusal tells a
  person with a wrong count to record a loss; (H) the Remove stock sheet can reopen still busy. Tests first, then fix.
- [ ] S3. Docs, push, CI.
