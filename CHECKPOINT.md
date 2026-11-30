# CHECKPOINT: 2026-11-29 DEP1 Dependabot triage and lockfile fix - resume here

**Branch:** `chore/2026-11-29-dependabot-functions-runtime` (base `main` @ `ab6b944`, #222 NO3c merged). Two commits: (1) lockfiles + sharp pin, (2) floor test, docs, checkpoint.
**Ask (2026-11-29):** "check the Dependabot task" (27 open alerts, KNOWN-ISSUES 173). Rules in force: no build or run of the app; no Qt in the sandbox (CI is the oracle); always a branch; push without asking (PAT per command, never stored); tests + test plan for every change; caveman chat; commit message carries `taher.lkdw@gmail.com`.
**Previous checkpoint archived:** `docs/superpowers/specs/2026-11-29-pr222-merged-prev-CHECKPOINT.md` (same name and content as PR #223 archives, so the two merge cleanly; `CHECKPOINT.md` itself will conflict between #223 and this PR: keep the newer one).

## Steps
- [x] 0. Cloned, read memory, read picker roadmap (closed), PR #223 (docs-only) pushed earlier this session.
- [x] 1. Pulled the alerts API: 27 open = 14 `functions/` (shipped), 11 root lock (dev), 2 `scripts/` sharp. PR #178 is stale (base `2c713ee`, unstable).
- [x] 2. Functions: `npm ci`, baseline 2486/2486, `npm audit fix` (no force): 7 packages to patched versions, `package.json` untouched, 2486/2486 after. Audit 15 findings to 8 moderate (one cause, `uuid`, unreachable: `v4()` only, KI 175).
- [x] 3. Root: `audit fix` REJECTED (76 changed, 76 removed, rolls firebase and firebase-admin); targeted `npm update` of 7 names TAKEN (10 changed, 0 removed, top-level firebase versions unchanged). 5 high remain (firebase web SDK pins grpc-js 1.9.16, KI 176). `--force` proposes a firebase 9.14.0 downgrade: never.
- [x] 4. `scripts/package.json`: sharp 0.35.2 to 0.35.5; imported and rasterised an SVG in a scratch folder. `gen-icons.mjs` NOT run.
- [x] 5. `dependencyPatchFloor.test.js` (11 cases), 4 hand mutants each killed by the owning test. Scripts suite 1210/1210, functions 2486/2486.
- [x] 6. Docs: Skill 194 (+ index current, 195), KNOWN-ISSUES 173 updated and 174 to 177 added, README, AGENTS, test plan `test-plans/2026-11-29-dep1-dependabot-lockfile-test-plan.md`.
- [x] 7. Pushed, PR #224 opened. CI on `afcf9bc` (before the review sweep): ALL GREEN 6161/6161 on Node 24 (QML 3422, Functions 2486, Rules 129, E2E 124 incl. the storage-emulator photo suites).
- [ ] 8. OWNER: review, merge, then ONE order flow after the Functions deploy (test plan device steps 1 to 4). Merging deploys Functions to production.

## Not done, on purpose (owner decisions)
- `firebase-admin` 12 to 14 in `functions/` (clears the last `uuid` finding; a major, own slice).
- Plain `npm audit fix` in the root lock (closes `uuid` and `minimatch` there; rolls 76 entries).
- Closing Dependabot PR #178 (stale, superseded for these packages; owner's list).

## Review sweep 2026-11-30 (requesting-code-review + qt-qml-review + ponytail-audit, one pass, no parallel agents, fixes in THIS PR)
Rules: no build/run, no Qt in sandbox, push without asking (PAT per command, never stored), commit message carries `taher.lkdw@gmail.com`, caveman chat.
- [x] R0. Cloned, read memory + the 3 skills, checked out this branch (on top of `main` @ `dd67b79`, no conflict).
- [x] R1. Re-measured on the PR tree (Node 22): `npm ci` in `functions/` clean (lock in sync), functions 2486/2486, scripts 1210/1210 before my edits, skills index current.
- [x] R2. Lock diff by script: functions 14 entries changed (7 flagged + 7 transitive incl. `@google-cloud/storage` 7.21 to 7.22), root 10 changed, 0 added, 0 removed, every `resolved` from registry.npmjs.org, every `engines` fits Node 24 (functions runtime `nodejs24`).
- [x] R3. Alerts API (27 open): every floor matches `first_patched_version`; `npm audit` reproduces the claims (functions 8 moderate, one cause `uuid`; root 15 = 5 high firebase-SDK chain + 10 moderate).
- [x] R4. Deploy path: a `functions/` change makes `needsDeploy` true, but the deploy job waits for the `firebase-deploy` Environment approval (one tap). Docs said "merging deploys": reworded.
- [x] R5. FIXED in the floor test (the first version passed all three mutants M5, M6, M7): (a) the major-line skip hid old-major copies inside the advisory range (proxy-addr 1.x critical, busboy 2.x, node-forge 0.x): each floor now has `from` = the advisory's first affected version; (b) a prerelease of the floor compared EQUAL (its own comment said the opposite): now sorts below; (c) DEP1-13 guarded only the functions floors: now both locks, so a typo cannot make a floor vacuous; (d) DEP1-14 table sanity. 11 to 15 cases, scripts 1214/1214, M1..M7 each killed by the owning test.
- [x] R6. Test plan: honest gap (handler tests mock Storage) + device steps P1..P3 (photo upload, delete, cleanup); docs fixed (README, AGENTS, KNOWN-ISSUES 174/175/177, Skill 194, test plan).
- [x] R7. PR #178 verdict: NOT only stale. It bumps `firebase-admin` 12 to 14 in `functions/package.json` (+ storage 7 to 8, firestore 7 to 9, gax 4 to 6) and its E2E was RED on 2026-11-01 (10 of 20 suites, `initTestCase` warm-up `invalid-token`). Do not merge; close it (owner). Lead recorded in KNOWN-ISSUES 175. Job log unreachable from the sandbox (blocked host): cause unverified.
- [x] R8. qt-qml-review: the diff has zero `.qml` files, so the lint and agents had nothing to review (not run).
- [x] R9. Pushed `e21acac`; CI ALL GREEN (QML, Functions, Rules, E2E, PR Test Summary Comment = scripts suite 1214). PR body corrected (deploy wording, #178, review note).
- [ ] R10. OWNER: close #178, merge #224, approve the deploy, run order flow + P1..P3.

## Open for the owner (none decided for him)
- D-1 close #178 now (recommended) vs leave open (risk: one accidental merge ships firebase-admin 14 with a known red E2E).
- D-2 the firebase-admin 12 to 14 slice: when, with the `invalid-token` lead first.
- D-3 root `@grpc/grpc-js` 1.9.16 (dev only): leave (recommended) vs an npm `overrides` pin (changes the rules-test client; own slice).

## If this session is cut off
Resume at the first unticked step. Re-measure before claiming: `cd functions && npm ci && node --test`, `node --test .github/scripts/__tests__/*.test.js`, `node .github/scripts/skills-index.js --check`. The remote branch always holds the latest finished step.
