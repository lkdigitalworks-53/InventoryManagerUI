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

## If this session is cut off
Resume at the first unticked step. Re-measure before claiming: `cd functions && npm ci && node --test`, `node --test .github/scripts/__tests__/*.test.js`, `node .github/scripts/skills-index.js --check`. The remote branch always holds the latest finished step.
