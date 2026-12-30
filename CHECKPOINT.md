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
- [x] 6. Docs: design, test plan + index, ROLE-ACCESS, SECURITY, KNOWN-ISSUES 280-281, Skill 212, README, AGENTS.
- [x] 7. PR #247 opened; CI run 2 green: QML, Functions, Rules, E2E (71 QML E2E, Node 58 + 7 + 3, 0 failed; RA2b-1 emulator cases ran). Waiting for owner review and merge. Device test not done.

Local: functions 2928/2928, `.github/scripts` 1263/1263.
CI run 1 on PR #247: QML, Functions, Rules green. E2E red: `tst_OrdersStoreE2E` conflict test used staff to edit someone else's order; moved to the admin token. The Node E2E files did not run in that run (`&&` chain).

## Seen, out of scope
- PR #243 (OB1) also numbers KNOWN-ISSUES 270-273, taken on `main` by #240: renumber there before merge.

## Next
RA2b-2: supplier write shape (255), batch cost fields (256), lowering with no order (261), completion contents (280). RA2c: `provisionMember` takes `staffId` (229, 231, 233), read scope. RA3: flip `provisioningAvailable`, first-login password change, workspace refusal. RA4: button pass, cross-actor E2E, two-device test plan.
