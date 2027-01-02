# CHECKPOINT: second review of PR #250 (fixes in PR #254), 2027-01-01

**Branch:** `fix/2027-01-01-s2e2-review-fixes` (PR #254). **Previous checkpoint:** `docs/superpowers/specs/2027-01-01-pr252-merged-prev-CHECKPOINT.md`.
**Resume:** clone, checkout the branch, read this file, do the first unchecked step.
**Rules (owner):** branch work; push without asking; commits carry taher.lkdw@gmail.com; no app build, no Qt install.

- [x] 1. Review of `origin/main...8ff0910`, inline, no parallel agents.
- [x] 2. Findings: (E) Edit Product kept the stock it opened with, so a Save after a removal (or sale, restock) landed put the
  units back as an `adjustment`; (F) stuck-sync row named a removal by a batch id; (G) the delete refusal pointed only at
  recording a loss; (H) the Remove stock sheet could reopen still busy. 14 red tests, then fixed.
- [x] 3. #250 was merged mid-review without the fix commit: fixes moved to this branch. CI green on `ebaaa44` (7012/7012).
- [x] 4. Docs: test plan `2027-01-01-s2e2-second-review-test-plan.md`, KNOWN-ISSUES 338-342, Skill 226, AGENTS, README.
- [x] 5. Rebased by merge on `main` @ `17390e2` (#252): doc conflicts only; numbers moved to 338-342 and Skill 226.
- [x] 6. CI green on `c7be731`.
- [x] 7. KNOWN-ISSUES 318 rechecked: `audit_log` also exposes the reason. Options put to the owner.
- [x] 8. Owner chose A: reason left out of the feed row (`RemoveStockPlan`), 3 red tests first, e2e case, docs (343, 344, Skill 227).
- [x] 9. CI green on `a0c5212`. Nothing open on this PR: owner review and merge, deploy functions, then app build and device steps.

## Next
Owner: review and merge #254, then deploy functions, then the app build. Later: KNOWN-ISSUES 343 (a screen that shows the reason), 344 (lock `audit_log` reads). Atomic-ops track (previous checkpoint): KNOWN-ISSUES 328 before RV3; RV3 must also ask `hasQueuedRemoval`.

## Rebase on `main` @ `d27ff08` (#253), 2027-01-01
- [x] 10. Replayed onto `main`; merge commit flattened (old tip `7f6a36a`). Commits by taher.lkdw@gmail.com.
- [x] 11. `main` took KNOWN-ISSUES 331-337 and Skills 224-225: this PR is now 338-344 and Skills 226-227.
- [x] 12. `main`'s #253 checkpoint kept at `docs/superpowers/specs/2027-01-01-pr253-merged-prev-CHECKPOINT.md`.
- [x] 13. CI green on `5cd1eaf` (QML, Functions, Rules, E2E); PR mergeable clean.
