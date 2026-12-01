# CHECKPOINT: 2026-12-01 RA1a built, PR #228 review sweep fixed - resume here

**Branch:** `feat/2026-11-29-role-access-audit`, cut from `main` @ `ab6b944` (#222 merged).
**Ask (2026-11-29):** audit every screen/button against the 4 roles, fix bugs (staff cannot see orders etc.), write a role-access document, THEN design "login as different roles". Design in-session, implement only after the owner rules on the open decisions. Caveman chat mode. Grill the owner, trade every decision off, advise honestly.
**Commit rule:** the 2026-12-01 review session used `dextran52@gmail.com` in every commit message (owner's ask in that session). The RA1a commits before it say `tsadmin@gmail.com`; the owner has not settled which address is right (KNOWN-ISSUES 111/118/174, Q-AO-5).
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
- [x] 7c. Docs: plan, test plan (+ README index row, 13-step device list), ROLE-ACCESS.md updated, Skill 197 + index, SECURITY.md reads limit, KNOWN-ISSUES + AGENTS pointers, design v3.
- [x] 7d. 2026-12-01 REVIEW SWEEP of PR #228 (skills: requesting-code-review, qt-qml-review, ponytail-audit; inline, no parallel agents). CI on the old head was green 6201/6201. Merged `origin/main` (#227 took Skill 195): this Skill is now **196**, checkpoints combined, main's archived as `specs/2026-11-30-register-align-merged-prev-CHECKPOINT.md`. Pushed `ead756d`.
- [x] 7e. Linter on the changed lines: only ORD-1 style and `var` (repo convention). `qmllint` not available. Findings and fixes (all in this PR):
  - F1 (must): `staffUnlinked` was true while the staff roster loaded or after a failed load, so a linked staff saw a false "not linked" card and a wrong New Order refusal. Fix: `StaffStore.listComplete` (like `InventoryStore`), `hasMore = true` before blanking and in `clear()`, `StaffScope.linkPending` + `PENDING_NOTICE`, `AuthStore.staffLinkPending`.
  - F2 (must): both Sold-by combos were `enabled: !AuthStore.isStaffRole` (true for an empty role). Fix: capability `reassignSeller`, `AuthStore.canReassignSeller`, `isStaffRole` deleted.
  - F3 (must): `NewOrderDialog._refreshStaff` was a hand copy that skipped non-active staff, so a linked staff on leave booked "Sold by (none)" (invisible order). Fix: reuse `StaffPicker.build`; a login that may not reassign books `currentStaffId` read from the link.
  - F4/F5: ROLE-ACCESS.md stale (`_hasAnyRole`, garbled intro) fixed; test header count fixed.
  - F6: server proof `functions/test/index.handlers.managerRestock.test.js` (5): manager restock passes the gateway; product delete in an operation is 400 for all; staff delete in an operation is 403 for manager and staff.
- [x] 7f. RUN: functions 2510/2510, `.github/scripts` 1234/1234, skills index current (196). 12/12 hand mutants for the fixes + 1 gateway mutant killed. NOT run: QML twin (13 cases), linter, device.
- [x] 7g. Docs: Skill 197 rules 1, 8, 9 + check line; ROLE-ACCESS.md (new row, `_can`); KNOWN-ISSUES review-sweep paragraph (open owner calls a-e); test plan (counts, RP-28..32, MR, device steps 14-17, evidence); test-plans README row.
- [x] 7f2. Remote branch had moved while the sweep ran: another session merged `main` (AO1 #225) into the PR branch (`f011c3b`, Skill renumbered to **197**, commit email `allibaas52@gmail.com`). Merged that into the sweep, kept both README entries, renumbered the role skill refs to 197. Functions 2541/2541, `.github/scripts` 1234/1234, skills index current. Branch `fix/2026-11-30-ie1-staff-no-import-export` (not mine, not merged) exists and looks like the fix for open call (e).
- [ ] 7h. OWNER: CI on the new head, then the device list in the RA1a test plan (steps 14-17 are new). Owner calls still open: KNOWN-ISSUES review-sweep (a) offline cold start, (b) on-leave staff selling, (c) page defaults, (d) role literals in profile pages, (e) import button for staff.
- [ ] 7i. RA1b: A3 dialog work (pick or create staff profile at invite, Link to profile, provisioning-unavailable wording).
- [ ] 8. RA2 (server): gateway + rules enforcement, parity tests.
- [ ] 9. RA3: login as roles (shape depends on Q-RA-1).
- [ ] 10. RA4: remaining button-by-button pass, device test plan.

## Next
CI on the PR head, owner device list, owner calls (a)-(e) in KNOWN-ISSUES, then RA1b. Then RA2 (writes), RA3 (logins, one-workspace refusal, flip provisioning only after RA2), RA4. No open owner question.
