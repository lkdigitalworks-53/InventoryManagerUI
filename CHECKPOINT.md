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
# CHECKPOINT: RA2b-1 (staff seller binding + completed-order guard), resumed 2026-12-29, finished 2026-12-30

**Branch:** `feat/2026-12-08-ra2b-seller-binding` (started 2026-12-08; `main` @ `a8127e1`, #240, merged in). One PR.
**Ask:** finish the next role-access-audit slice: check done / open / next, design, implement, document out-of-scope findings, settle open questions with the owner, push often, done/next at the end. Caveman FULL, ponytail, quality and robustness first.
**Rules (owner):** clone each session; branch work; push without asking; do not build or run the app; no Qt install (CI runs QML). Commit email line: a privacy guard in the 2026-12-30 session refused commands carrying the address, so later commits go without it (add it in the squash-merge message).
**Previous `main` checkpoints:** `docs/superpowers/specs/2026-12-29-ra2b-pr239-merged-prev-CHECKPOINT.md`, `2026-12-30-ra2b-pr240-merged-prev-CHECKPOINT.md`.
**Resume:** `git clone`, `git checkout feat/2026-12-08-ra2b-seller-binding`, read this file and "RA2b-1 design" in `docs/superpowers/specs/2026-11-29-role-access-audit-design.md`. Do the first unchecked step.

## Steps
- [x] 1. Read design, code, tests of the 2026-12-08 session.
- [x] 2. Merged `main` (#239, then #240); only CHECKPOINT conflicted.
- [x] 3. Fixed 9 red wiring tests under `.github/scripts` (never run on 2026-12-08).
- [x] 4. Review: closed two server holes (sale row with no completion; order create with a chosen id); dead `bulk` flag removed.
- [x] 5. Owner decision (Q-RB-5): completed order view only for staff. Built and tested.
- [x] 6. Docs: design, test plan + index, ROLE-ACCESS, SECURITY, KNOWN-ISSUES 297-298, Skill 216, README, AGENTS.
- [x] 7. PR #247 opened; CI run 2 green: QML, Functions, Rules, E2E (71 QML E2E, Node 58 + 7 + 3, 0 failed; RA2b-1 emulator cases ran). Waiting for owner review and merge. Device test not done.

Local: functions 2928/2928, `.github/scripts` 1263/1263.
CI run 1 on PR #247: QML, Functions, Rules green. E2E red: `tst_OrdersStoreE2E` conflict test used staff to edit someone else's order; moved to the admin token. The Node E2E files did not run in that run (`&&` chain).

## PR #247 deep review (2026-12-30, second session)
- [x] R1. Read diff, gate call sites, gateway and operation engines, rules, phone write paths. CI was green at `29e8854`.
- [x] R2. Fixed KNOWN-ISSUES 300 (clamp and delta-field bypass, batch quantity shape, `orderId` in doc) and 301 (403 completion flagged "out of stock"). Skill 217.
- [x] R3. Local: functions 2933/2933, `.github/scripts` 1263/1263. New QML and emulator cases run in CI only.
- [x] R3b. Merged `main` (#243, #245, #246) into the branch. Branch IDs renumbered to avoid clashes: KNOWN-ISSUES 280-285 -> 297-302, Skill 212/213 -> 216/217. `ImportPreviewDialog._apply` keeps both `_needsStockKind` (main) and `allowed` (branch); two test stubs updated to match.
- [x] R4. CI green on `fe14f7c`: 6889/6889 (QML 3636, Functions 2980, Rules 129, E2E 144).
- [ ] R5. Functions deploy first, then device test (test plan steps 1-14). Owner merge. Next slice: RA2b-2.

## Seen, out of scope
- PR #243 (OB1) also numbers KNOWN-ISSUES 270-273, taken on `main` by #240: renumber there before merge.

## Next
RA2b-2: supplier write shape (255), batch cost fields (256), lowering with no order (261), completion contents (297). RA2c: `provisionMember` takes `staffId` (229, 231, 233), read scope. RA3: flip `provisioningAvailable`, first-login password change, workspace refusal. RA4: button pass, cross-actor E2E, two-device test plan.
