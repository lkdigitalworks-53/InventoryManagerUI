# CHECKPOINT: 2026-12-02 RA1b-2 (unlink, role-change guard, Add Staff guard) - resume here

**Branch:** `feat/2026-12-02-ra1b2-unlink-and-role-guard`, STACKED on `feat/2026-12-01-ra1b-staff-profile-link` (PR #232, unmerged when this started). Base the PR on #232's branch; if #232 is squash-merged, `git rebase --onto origin/main <old #232 tip>` and `--force-with-lease`.
**Ask:** owner answered RA1b calls: Q-RB-1 unlink/relink yes (this task); Q-RB-3 pick-only accepted; Q-RB-2 chose option (c) refuse a role change to staff until linked, "correct solution, no shortcuts"; Q-RB-4 guard Add Staff path (recommended). Commit email dextran52@gmail.com. No app build/run. QML tests CI only.
**Previous checkpoint:** `docs/superpowers/specs/2026-12-02-ra1b-prev-CHECKPOINT.md`.

## Steps
- [x] 1. Helper: linkRows, checkUnlink, checkRelink, ROLE_NEEDS_PROFILE_NOTICE, not-linked message.
- [x] 2. `StaffStore.unlinkAppUid`; AuthService `_linkGuardError`, `relinkMemberToStaffProfile` (clear old FIRST), `unlinkMemberFromStaffProfile`, `makeMemberStaff` (link FIRST, undo if role write fails), `updateMemberRole(uid, role, done)` refuses staff without a link, `provisionStaffCredentials` stamps through `linkAppUid`.
- [x] 3. UI: `LinkProfileSheet` modes link/change/role + Unlink; Team members "Staff profile links" section (all staff logins + anyone a profile points at); role box opens the sheet for an unlinked member and restores the real role.
- [x] 4. Tests: `functions/test/staffLinkChange.test.js` 48 cases RUN; functions suite 2656/2656, scripts 1254/1254 RUN; 27/27 mutants killed; QML twins extended (CI only). Existing pins updated (staffLinkPolicy WIRE-06/07/08/11, pickerS5e3b memberLabel count 3->4).
- [x] 5. Code pushed. PR (base = #232 branch) and CI: see below.
- [x] 6. Docs: design D-9..D-15, plan, test plan (+index), KNOWN-ISSUES 202/203/205 fixed, 204 decided, 209-211 new, ROLE-ACCESS, Skill 200 + index, README, AGENTS.
- [ ] 7. Owner: device steps, CI.

## Residual risks named
Not atomic (server `provisionMember`/role op with `staffId` is the real fix, RA2/RA3). Link writes are client staff-doc updates (RA2). Role combo for a member whose roster state is "unknown" goes the plain confirm path and the service refuses with the loading text.
