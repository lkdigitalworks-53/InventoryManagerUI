# CHECKPOINT: P1 F4b ("stock you already had / just bought"), review sweep of 2026-12-30

**Branch:** `feat/2026-12-30-p1-f4b-stock-kind-question` (base `main` @ `07ac62c`, rebased 2026-12-30 after #243 merged). **PR #246.**
**Rules (owner):** branch work; push without asking; no build/run; no Qt install (CI runs QML); every commit message ends `(committer taher.lkdw@gmail.com)`.
**Previous checkpoint:** `docs/superpowers/specs/2026-12-30-p1-f4a-merged-prev-CHECKPOINT.md`; main's at the rebase: `2026-12-30-pr243-merged-prev-CHECKPOINT.md`.
**Resume:** nothing left to build. Read the CI result of the head, then the owner's device results.

**Other open work (do not duplicate):** branch `feat/2026-12-08-ra2b-seller-binding` (RA2b-1, touches `ImportPreviewDialog.qml`). It collides with this PR on docs (CHECKPOINT, KNOWN-ISSUES numbers, Skill numbers): the later merge renumbers. This PR uses KNOWN-ISSUES 290-296 and Skill 215 (renumbered at the rebase).

## Steps
- [x] 1-7. F4b built, tested, documented, PR opened. CI on `4c1541b`: QML 3596, Functions 2907, Rules 129, E2E 137, all pass.
- [x] 8. Review sweep (lint, QML review, audit, by hand, no parallel agents).
- [x] 9. Owner decision D-F4b-2 = B: import preselects nothing; button off until picked. `""` passed on as `undefined`.
- [x] 10. KNOWN-ISSUES 291 fixed (batch note), 296 logged. IMP-7..10. Docs.
- [x] 11. Rebased onto `main` (#243). Docs conflicts: both sides kept, this PR renumbered. Read CI on the pushed head.
- [x] 12. Rebased onto `main` @ `f696a41` (#245). #245 had taken Skill 214 and KNOWN-ISSUES 289, so this PR is now **Skill 215, KNOWN-ISSUES 290-296** (supersedes numbers in older commit messages). Main's checkpoint archived as `docs/superpowers/specs/2026-12-30-pr245-merged-prev-CHECKPOINT.md`. New commits use taher.lkdw53@gmail.com. Read CI on the pushed head.

## Waiting on the owner
- Veto D-F4b-1, 3..6 (D-F4b-2 decided).
- Device test plan, 25 steps.
- Pick the next P1 slice: S2e-2 pickers (recommended) or S4c print.
