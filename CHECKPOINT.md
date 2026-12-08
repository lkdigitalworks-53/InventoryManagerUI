# CHECKPOINT: RA2b-1 (staff seller binding + completed-order guard), session of 2026-12-08

**Branch:** `feat/2026-12-08-ra2b-seller-binding` (base `main` @ `c16f7af`, after #238 RA2a merged, deployed, device tested). New PR.
**Ask:** take the next task of the role access audit and role logins roadmap, check done / open / next, design in-session, implement, document out-of-scope findings, finalise open questions, commit and push often, quality and robustness first, one chat turn, done/next at the end, caveman FULL.
**Rules (owner):** clone each session; branch work; push without asking; do not build or run the app; no Qt install (CI runs QML); every commit message carries `dextran52@gmail.com`; PAT topic: no tokens.
**Previous checkpoint archived:** `docs/superpowers/specs/2026-12-08-pr238-merged-prev-CHECKPOINT.md` (RA2a, #238).
**Resume:** `git clone`, `git checkout feat/2026-12-08-ra2b-seller-binding`, read this file and the section "RA2b-1 design" in `docs/superpowers/specs/2026-11-29-role-access-audit-design.md`. Do the first unchecked step. Functions suite: `cd functions && npm ci && node --test` (never run Qt).

## Steps
- [x] 1. Read memory, cloned, read RA2a design, `rolePolicy.js`, the 3 write endpoints, `applyMutation` (CAS already compares `before` with the stored doc), `CompletionPlan`, `OrderPlan`, `DataModel` order paths, harness.
- [x] 2. Baseline: `npm ci`, functions suite 2824/2824 green before any change.
- [ ] 3. Scope call: RA2b cut in RA2b-1 (this PR: orders) and RA2b-2 (suppliers, batch cost, KNOWN-ISSUES 261, owner calls). Reasons in the design section.
- [ ] 4. Design section "RA2b-1 design" (decisions D-RB-1..), owner calls.
- [ ] 5. `functions/lib/rolePolicy.js`: `needsSellerBinding`, `needsCompletedGuard`, `orderWriteDenied`, `operationOrderDenied`, `deltaEntityDenied`.
- [ ] 6. `functions/index.js`: `loadOwnStaffIds`, wired in recordMutation / recordOperation / recordDelta.
- [ ] 7. Tests: unit, handler grid, regression (a real staff sale and a real staff order still pass), monkey, mutants; fix tests the new gates change.
- [ ] 8. Docs: design, plan, test plan + index, ROLE-ACCESS, SECURITY.md, KNOWN-ISSUES (262+), Skill 209, README, AGENTS, STATUS.
- [ ] 9. Push, open PR, CI green recorded.

## Next (after this PR)
RA2b-2: supplier write shape (255), batch cost fields (256), recordDelta lowering without an order (261), manager import (Q-RA2-1). RA2c: `provisionMember` takes `staffId` (229, 231, 233), read scope. RA3: flip `provisioningAvailable`, first-login password change, workspace refusal. RA4: button pass, cross-actor E2E, two-device test plan.
