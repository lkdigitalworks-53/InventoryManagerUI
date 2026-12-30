# CHECKPOINT: OB1 + KNOWN-ISSUES 268 (outbox merge and ordering), session of 2026-12-29

**Branch:** `fix/2026-12-29-ob1-outbox-ordering` (base `main` @ `6b67a57`, PR #239 merged). One PR.
**Previous checkpoint:** `docs/superpowers/specs/2026-12-29-pr239-merged-prev-CHECKPOINT.md`.
**Resume:** clone, checkout the branch, read this file, do the first unchecked step.
**Scope:** OB1 (KNOWN-ISSUES 243/250/252, plan `specs/2026-12-06-ob1-im1-owner-answers-and-plan.md`) + 268. No app build, no Qt install.

- [x] 1. Read STATUS, KNOWN-ISSUES, OB1 plan, OutboxStore, Gateway drain, server validator.
- [x] 2. Design doc.
- [x] 3. Client: merge rules + drain order + QML tests (commit).
- [x] 4. Server: `invalid-after` + Node tests (commit; deploy client first).
- [x] 5. Docs, test plan, wiring guard.
- [x] 6. PR #243. First run: Rules and E2E red, same as `main` (unpinned firebase-tools, KNOWN-ISSUES 276). Pinned; QML, Functions, Rules, E2E green on the pin commit.

Owner answers: Q5 every entity; 280 fix, keep parked merge.

Node at this point: functions 2872/2872, CI scripts 1258/1258. QML and E2E only in CI. Not built or run.
Found, not fixed: KNOWN-ISSUES 281, 282.
- [x] 7. KNOWN-ISSUES 280 and Q5 built. Node: functions 2874/2874, CI scripts 1258/1258. CI result: see PR #243.

## Next
1. Owner: review PR #243, device steps in the test plan. Merging deploys functions: have the new client build ready first.
2. Then `_reverseCompletedOrder`, `completeImportedOrder`, step 4 import chunking. AO4/AP4 device passes are the owner's.

## Session 2026-12-30: PR #243 deep review
- [x] 1. Rebased on `main` @ `a8127e1` (#240), force-pushed. Renumbered: KI 270/271/272 -> 280/281/282, Skill 210 -> 212, PR's KI 273 = main's 276. Main's checkpoint archived as `specs/2026-12-30-pr240-merged-prev-CHECKPOINT.md`.
- [x] 2. Review (inline, no parallel agents): QML linter, ponytail audit of the PR's paths, server guard and Gateway traced.
- [x] 3. Fixed KI 283, 284, 285 with Node tests (red first), QML + e2e tests (CI only). Docs, Skill 213. Open: KI 286-288.
- [x] 4. First CI on `597df7f`: QML 8 of 3594 red (functions, rules, E2E green). (a) `no-tenant-context` must keep retrying: R1 had parked it. (b) 7 merge tests: `drainNow` marked unsent writes as dispatched (R4, from the 280 commit, which GitHub had not run CI on).
- [x] 5. Fixed both; CI green on `89ec749` (QML, Functions, Rules, E2E).

**Next:** owner reviews PR #243; device steps in test plan sections 4 and 5; build the client before merging (merge deploys functions).
