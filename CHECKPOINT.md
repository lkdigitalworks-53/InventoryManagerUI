# CHECKPOINT: 2026-11-29 RA0 role-access audit - resume here

**Branch:** `feat/2026-11-29-role-access-audit`, cut from `main` @ `ab6b944` (#222 merged).
**Ask (2026-11-29):** audit every screen/button against the 4 roles, fix bugs (staff cannot see orders etc.), write a role-access document, THEN design "login as different roles". Design in-session, implement only after the owner rules on the open decisions. Caveman chat mode. Grill the owner, trade every decision off, advise honestly.
**Commit rule:** every commit message carries `tsadmin@gmail.com` (this session's owner ask; the previous checkpoint said `lkdwtaher@gmail.com` - owner to confirm which is right).
**Rules in force:** no build or run; no Qt in the sandbox (CI is the oracle); always a branch; push without asking; PAT per command, never in `.git/config`; short scope per chat turn; remote branch must always be resumable by another account.
**Previous checkpoint archived:** `docs/superpowers/specs/2026-11-29-pr222-merged-prev-CHECKPOINT.md`.

## Steps
- [x] 1. Cloned repo, branch cut, git identity set (`tsadmin@gmail.com`).
- [x] 2. Skills read: brainstorming (HARD GATE: no product code before design approval), ponytail, qt-qml, qt-ui-design.
- [x] 3. Recon (source reading only, nothing run): AuthStore flags, Main.qml bindings, DataModel gates, gateway `functions/index.js`, `firestore.rules`, page props, StaffScope, AuthService provisioning.
- [x] 4. `docs/ROLE-ACCESS.md` written: as-is matrix per role, with the gaps marked.
- [x] 5. `docs/superpowers/specs/2026-11-29-role-access-audit-design.md` written: findings RA-F1..F8, approaches, open decisions Q-RA-1..4, slice plan RA1..RA4. NOT approved yet.
- [ ] 6. OWNER: rule on Q-RA-1..4 (or say "go with picks").
- [ ] 7. RA1 (client): RolePolicy.js single source, fix RA-F1/F2, button pass on the approved matrix, tests, test plan.
- [ ] 8. RA2 (server): gateway + rules enforcement, parity tests.
- [ ] 9. RA3: login as roles (shape depends on Q-RA-1).
- [ ] 10. RA4: remaining button-by-button pass, device test plan.

## Next
Owner answers Q-RA-1..4 in the design doc. Then RA1. Do not start code before that (brainstorming gate).
