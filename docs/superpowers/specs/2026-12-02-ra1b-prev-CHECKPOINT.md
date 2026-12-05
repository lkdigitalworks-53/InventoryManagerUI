# CHECKPOINT: 2026-12-01 RA1b (staff profile link) - resume here

**Branch:** `feat/2026-12-01-ra1b-staff-profile-link` off `main` @ `edf302b` (#229 IE1 merged; #228 RA1a merged).
**Ask (2026-12-01):** take the next task of the role-access roadmap (RA1b), design and build in one session, quality first, done/next at the end. Caveman mode. Commit email dextran52@gmail.com. No app build/run. QML tests: CI only.
**Previous checkpoint archived:** `docs/superpowers/specs/2026-12-01-pr229-merged-prev-CHECKPOINT.md`.

## Roadmap state
RA0 done. RA1a merged (#228). IE1 merged (#229). **RA1b in progress (this branch).** RA2 server write enforcement, RA3 logins + one-workspace refusal, RA4 button pass: not started.

## Steps
- [x] 1. Context read: design `specs/2026-11-29-role-access-audit-design.md`, `docs/ROLE-ACCESS.md`, invite/add-staff/member dialogs, AuthService, StaffStore.
- [x] 2. `qml/helper/StaffLinkPolicy.js` (pure): needsProfile, choices, linkState, checkLink, checkInvite.
- [x] 3. `StaffStore.linkAppUid` (check, then write; never overwrites). `AuthService.inviteMemberToCurrentTenant(..., staffId)` (check before send, stamp after) and `AuthService.linkMemberToStaffProfile`.
- [x] 4. UI: invite sheet profile picker (placeholder first, clears on real list change), `LinkProfileSheet.qml`, Team members "Staff logins without a staff profile" block, `Logic.qml`/`Main.qml` wiring.
- [x] 5. Tests: `functions/test/staffLinkPolicy.test.js` 53 cases RUN pass; functions suite 2608/2608, CI scripts 1254/1254 RUN; 26/26 hand mutants killed; QML twins `tests/tst_StaffLinkPolicy.qml`, `tests/tst_StaffStore_link.qml` written, CI only.
- [x] 6. Code pushed (first commit). CI: check after the docs push.
- [x] 7. Docs: design section (D-1..D-8, Q-RB-1..4), plan, test plan (+ index), KNOWN-ISSUES 225-231, ROLE-ACCESS, Skill 203 + index, README, AGENTS.
- [ ] 8. Owner: device steps (test plan), answer open calls.

## Decisions taken (owner may veto)
Pick-only in invite (no inline create; Add Staff by email is the create path). Link action is a block at top of Team members, not a row button. Reuses `inviteMembers` capability. `provisionStaffCredentials` untouched (still unguarded `setAppUid`). No unlink UI yet.

## Open owner calls
Unlink/relink in RA1b-2? Role change to staff requires a profile? Accept pick-only? Guard Add Staff path against one login on two profiles?
