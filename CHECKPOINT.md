# CHECKPOINT: RA2a (server role table + write gates), session of 2026-12-03

**Branch:** `feat/2026-12-03-ra2a-server-role-table` (base `main` @ `a764a95`, after #232 RA1b and #236 AO2b). New PR.
**Ask:** take the next task of the role access audit and role logins roadmap (RA1a #228 and RA1b #232 are merged), design it in-session, implement, document anything out of scope, quality and product robustness first, one chat turn, done/next at the end, caveman FULL.
**Rules (owner):** clone each session; branch work; push without asking; do not build or run the app; no Qt install (CI runs QML); every commit message carries `dextran52@gmail.com`; PAT topic: no tokens.
**Previous checkpoint archived:** `docs/superpowers/specs/2026-12-03-pr236-merged-prev-CHECKPOINT.md` (AO2b, #236).
**Resume:** `git clone`, `git checkout feat/2026-12-03-ra2a-server-role-table`, read this file, the design section "RA2a design" in `docs/superpowers/specs/2026-11-29-role-access-audit-design.md` and the test plan. Do the first unchecked step.

## Steps
- [x] 1. Read memory, cloned, read the role-access design (RA1a/RA1b/RA1b-2 built), `docs/ROLE-ACCESS.md`, `RolePolicy.js`, the server endpoints, every client write call site, `CompletionPlan`/`RestockPlan`/`AdjustPlan` op shapes, the e2e seed.
- [x] 2. Baseline: `npm ci` in `functions/`, full functions suite 2742/2742 green before any change.
- [x] 3. Scope call: RA2 is cut in three (RA2a this turn, RA2b, RA2c). Reasons in the design section.
- [x] 4. Design section "RA2a design" (decisions D-RA2-1..), owner calls.
- [x] 5. `functions/lib/rolePolicy.js` (table, `can`, `writeDenied`, `operationDenied`, `canRaiseStock`).
- [x] 6. `functions/index.js`: every endpoint that carries a write asks the table; `isOwnerOrAdmin` / `canAdjustOrders` gone.
- [x] 7. Tests (functions 2789/2789, 10/10 mutants): parity (client table == server table), unit rules, handler tests per endpoint x role, regression (staff sales still pass), monkey; fix the tests the new gates change.
- [x] 8. E2E seed: an admin identity for the conflict-generator tests that wrote as staff (3 QML e2e files).
- [x] 9. Docs: design, test plan + index, ROLE-ACCESS rows, SECURITY.md, KNOWN-ISSUES, Skill, README, AGENTS, STATUS.
- [x] 10a. Full functions suite green (2789/2789), code pushed (`eb0303b`), docs committed.
- [x] 10b. Docs pushed (`bd6119c`), PR #238 opened, CI ALL GREEN 6592/6592, recorded in test plan section 5.
- [ ] 11. Owner: veto D-RA2-1..8, answer Q-RA2-1 (manager import) and Q-RA2-2.

## Next (after this PR)
RA2b: staff seller binding (a staff token may create/update only orders sold by its own linked profile), completed-order guard (KNOWN-ISSUES 183), supplier / transaction write shape. RA2c: `provisionMember` takes `staffId` (KNOWN-ISSUES 229, 231, 233), rules read scope. RA3: flip `provisioningAvailable`, first-login password change, workspace refusal. RA4: button pass, cross-actor E2E, two-device test plan.
