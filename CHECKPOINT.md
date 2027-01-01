# CHECKPOINT: RA2c (atomic staff profile link), started 2027-01-01

**Branch:** `feat/2027-01-01-ra2c-atomic-staff-link` (from `main` @ `a1cbfbc`, #251 merged). One PR.
**Ask:** owner says #251 is merged, deployed, device tested. Take the next role-access slice: done / open / next, design, owner decisions, implement, document out-of-scope findings, push often, done/next at the end. Caveman FULL, ponytail, robustness first.
**Rules (owner):** branch work; push without asking; do not build or run the app; no Qt install (CI runs QML); commit messages carry `lkdwtaher@gmail.com`.
**Previous checkpoint:** `docs/superpowers/specs/2027-01-01-pr251-merged-prev-CHECKPOINT.md`; main's at the rebases: `docs/superpowers/specs/2027-01-01-pr250-merged-CHECKPOINT.md`, `docs/superpowers/specs/2027-01-01-pr252-merged-prev-CHECKPOINT.md`.
**Resume:** clone, check out the branch, read this file and "RA2c design" in `docs/superpowers/specs/2026-11-29-role-access-audit-design.md`. Do the first unchecked step.

## Status of the arc
Done: RA0, RA1a, RA1b, RA1b-2, RA2a, RA2b-1 (#247), RA2b-2 (#251). Open: **RA2c (this)**, RA3 (role logins), RA4 (button pass, two-device plan).

## Steps
- [x] 1. Read design, code, link write paths.
- [x] 2. Design draft written.
- [x] 3. Owner answers Q-RC-1..4: enforce on every path; Change = queued operation; wire phone now; reads stay open.
- [x] 4. Server: link invariant (`functions/lib/staffLinkRule.js`), `staffLink` operation, `provisionMember` takes `staffId`. `cd functions && node --test`: 3049 pass, 0 fail.
- [x] 5. Phone: atomic Change, outbox ordering per login, provisioning passes `staffId`.
- [x] 6. Docs, test plan (`docs/superpowers/test-plans/2027-01-01-ra2c-atomic-staff-link-test-plan.md`), KNOWN-ISSUES 315-319, Skill 220. Node 3062 pass.
- [x] 7. Diff review; PR #253; CI green at `test(ra2c)` commit (Functions, QML, Rules, E2E). Next: owner review, merge, `firebase deploy --only functions` with the new app build, on-device steps. Then RA3.

## PR #253 deep review (2027-01-01, new session)
Inline review, no parallel agents. Caveman FULL. Commit suffix: `(committer lkdigitalworks@gmail.com)`.
- [x] R1. Rebased onto `main` @ `c11e7ec` (#250) and pushed. This checkpoint kept. Renumbered: KNOWN-ISSUES 324-328, Skill 223.
- [x] R2. Read server, client, connected code. Server: no defect found (index-range locks stop two concurrent links of one login).
- [x] R3. Findings, all phone side: (A) "make staff" wrote the role before the server accepted the link; (B) Invite did not wait for queued writes on the profile;
  (C) `whenSaved` could answer after sign-out; (D) a refused link was not re-read if a load or refresh was running; (E) "try again" dead end after Add Staff timeout.
- [x] R4. Tests first (14 red), then A-E fixed. functions 3116, CI scripts 1264.
- [x] R5. Docs, KNOWN-ISSUES 329-330, Skill 224, test plan steps 11-13.
- [x] R6. Pushed; CI green at `4b926b4` (Functions, QML, Rules, E2E). Left: owner review, merge (deploys functions after approval), app build, device steps. Then RA3.
- [x] R7. `main` moved (#252 RV2, which took KNOWN-ISSUES 324-330 and Skill 223): rebased again. Now this PR's KNOWN-ISSUES are **331-337** and its Skills **224-225**; older numbers above and in commit messages are the pre-rebase ones. Push, CI.
