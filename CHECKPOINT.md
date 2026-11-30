# CHECKPOINT: 2026-11-30 RA1a built - resume here

**Branch:** `feat/2026-11-29-role-access-audit`, cut from `main` @ `ab6b944` (#222 merged).
**Ask (2026-11-29):** audit every screen/button against the 4 roles, fix bugs (staff cannot see orders etc.), write a role-access document, THEN design "login as different roles". Design in-session, implement only after the owner rules on the open decisions. Caveman chat mode. Grill the owner, trade every decision off, advise honestly.
**Commit rule:** every commit message carries `tsadmin@gmail.com` (this session's owner ask; the previous checkpoint said `lkdwtaher@gmail.com` - owner to confirm which is right).
**Rules in force:** no build or run; no Qt in the sandbox (CI is the oracle); always a branch; push without asking; PAT per command, never in `.git/config`; short scope per chat turn; remote branch must always be resumable by another account.
**Previous checkpoints archived:** `docs/superpowers/specs/2026-11-29-pr222-merged-prev-CHECKPOINT.md` (NO3c), `docs/superpowers/specs/2026-11-30-dep1-merged-prev-CHECKPOINT.md` (DEP1, PR #224 merged into `main` @ `a079775`; its checkpoint was written by another session with commit email `taher.lkdw@gmail.com`). Branch merged with `origin/main` @ `a079775` before the PR.

## Steps
- [x] 1. Cloned repo, branch cut, git identity set (`tsadmin@gmail.com`).
- [x] 2. Skills read: brainstorming (HARD GATE: no product code before design approval), ponytail, qt-qml, qt-ui-design.
- [x] 3. Recon (source reading only, nothing run): AuthStore flags, Main.qml bindings, DataModel gates, gateway `functions/index.js`, `firestore.rules`, page props, StaffScope, AuthService provisioning.
- [x] 4. `docs/ROLE-ACCESS.md` written: as-is matrix per role, with the gaps marked.
- [x] 5. `docs/superpowers/specs/2026-11-29-role-access-audit-design.md` written: findings RA-F1..F8, approaches, open decisions Q-RA-1..4, slice plan RA1..RA4. NOT approved yet.
- [x] 6. OWNER (2026-11-30) ruled: Q-RA-1 real per-role logins, no view-as switcher, no role picker at login; Q-RA-2 server enforcement IN; Q-RA-3 keep staff link + notice; Q-RA-4 manager restocks. Also asked: how does staff log in, and what if one user is in several tenants.
- [x] 6b. Existing docs found (first pass missed them): `2026-10-25-multi-role-login-design.md` (+CHECKPOINT, D1-D8, L1-L6, X1-X13, never approved), `2026-06-16-staff-role-restrictions-design.md` (approved, built), s2f authz + provision-member designs (built), KNOWN-ISSUES "No way to log in as staff". Design merged: RA2 = L2, RA3 = L1+L5.
- [x] 6c. Multi-workspace facts M1-M7 written into the design; staff-login answer written.
- [x] 6d. OWNER ruled: Q-MT-1 one workspace per login for now; Q-RA-5 A3 (pick or create profile at invite + Link to profile); Q-RA-6 writes enforced, reads documented as limit (SECURITY.md).
- [x] 7a. RA1a BUILT (design approved by those rulings): `qml/helper/RolePolicy.js` (the one table), AuthStore flags + DataModel gates read it, manager restock (card, dialog, DataModel), `AuthStore.staffUnlinked` + Orders notice + New Order refusal, name-match deleted, empty role fails closed.
- [x] 7b. Tests: `functions/test/rolePolicy.test.js` 27 cases, `tests/tst_RolePolicy.qml` 11 (CI only), 4 pin files updated. RUN: functions 2499/2499 (was 2472), scripts 1199/1199, 11/11 hand mutants killed. NOT run: QML, linter, device.
- [x] 7c. Docs: plan, test plan (+ README index row, 13-step device list), ROLE-ACCESS.md updated, Skill 195 + index, SECURITY.md reads limit, KNOWN-ISSUES + AGENTS pointers, design v3.
- [ ] 7d. OWNER: CI result for this branch, then the device list in the RA1a test plan.
- [ ] 7e. RA1b: A3 dialog work (pick or create staff profile at invite, Link to profile, provisioning-unavailable wording).
- [ ] 8. RA2 (server): gateway + rules enforcement, parity tests.
- [ ] 9. RA3: login as roles (shape depends on Q-RA-1).
- [ ] 10. RA4: remaining button-by-button pass, device test plan.

## Next
CI on PR, then RA1b. Then RA2 (writes), RA3 (logins, one-workspace refusal, flip provisioning only after RA2), RA4. No open owner question.
