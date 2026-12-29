# CHECKPOINT: RA2b-1 (staff seller binding + completed-order guard), resumed 2026-12-29

**Branch:** `feat/2026-12-08-ra2b-seller-binding` (started 2026-12-08 on `main` @ `c16f7af`; `main` @ `6b67a57`, #239 AO3b, merged in 2026-12-29). New PR.
**Ask:** finish the next role-access-audit slice: check done / open / next, design, implement, document out-of-scope findings, settle open questions with the owner, push often, done/next at the end. Caveman FULL, ponytail, quality and robustness first.
**Rules (owner):** clone each session; branch work; push without asking; do not build or run the app; no Qt install (CI runs QML); every commit message carries `lkdwtaher@gmail.com`; PAT topic: no tokens.
**Previous `main` checkpoint:** `docs/superpowers/specs/2026-12-29-ra2b-pr239-merged-prev-CHECKPOINT.md` (AO3b).
**Resume:** `git clone`, `git checkout feat/2026-12-08-ra2b-seller-binding`, read this file and "RA2b-1 design" in `docs/superpowers/specs/2026-11-29-role-access-audit-design.md`. Do the first unchecked step. Functions suite: `cd functions && npm ci && node --test`.

**Parallel work (do not touch):** #240 P1 F4a, #243 OB1 outbox ordering. Both take KNOWN-ISSUES numbers up to 276 and Skills 209-210.

## Steps
- [x] 1. Read design, code, tests from 2026-12-08 session (commits b5e5ee7..43d220b).
- [x] 2. Merged `main` (#239); only CHECKPOINT conflicted.
- [ ] 3. Functions + script suites green after merge.
- [ ] 4. Review of the RA2b-1 code against #239 (`adjustOrder` by role) and against real staff client flows.
- [ ] 5. Fixes + tests from the review.
- [ ] 6. Docs: design, test plan + index, ROLE-ACCESS, SECURITY, KNOWN-ISSUES, Skill, README, AGENTS, STATUS.
- [ ] 7. PR, CI green recorded.

## Next (after this PR)
RA2b-2: supplier write shape (KNOWN-ISSUES 255), batch cost fields (256), recordDelta lowering without an order (261). RA2c: `provisionMember` takes `staffId` (229, 231, 233), read scope. RA3: flip `provisioningAvailable`, first-login password change, workspace refusal. RA4: button pass, cross-actor E2E, two-device test plan.
