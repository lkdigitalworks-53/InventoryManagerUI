# RA1b-2 plan: unlink, relink, role-change guard, Add Staff guard

> Design: `specs/2026-11-29-role-access-audit-design.md`, section "RA1b-2 design" (D-9..D-15). Branch `feat/2026-12-02-ra1b2-unlink-and-role-guard`, stacked on RA1b (#232).

**Goal:** a wrong link can be undone (Q-RB-1), no staff login without a profile also on a role change (Q-RB-2 c), and the same login can never land on two profiles through Add Staff (Q-RB-4).
**Out of scope:** the atomic server op (RA2/RA3), server enforcement of staff writes (RA2), flipping `provisioningAvailable` (RA3).

## Files
| File | Change |
|---|---|
| `qml/helper/StaffLinkPolicy.js` | `linkRows`, `checkUnlink`, `checkRelink`, `ROLE_NEEDS_PROFILE_NOTICE`, `not-linked` |
| `qml/model/StaffStore.qml` | `unlinkAppUid` (field removed; server replaces the doc under its before-check) |
| `qml/model/AuthService.qml` | `_linkGuardError`, `relink...`, `unlink...`, `makeMemberStaff`, `updateMemberRole(uid, role, done)` refuses staff without a link, `provisionStaffCredentials` via `linkAppUid` |
| `qml/pages/LinkProfileSheet.qml` | modes link / change / role, Unlink, confirms |
| `qml/pages/MemberManagementDialog.qml` | "Staff profile links" section; role box guard |
| `qml/Main.qml` | routes the sheet modes and unlink |
| Tests | `functions/test/staffLinkChange.test.js` (48), extended `tst_StaffLinkPolicy.qml`, `tst_StaffStore_link.qml`; updated pins |

## Tasks
- [x] 1. Helper rules + monkey walk (SC-01..06). 2. Store writer (US-01..05). 3. AuthService relink/unlink/makeMemberStaff/updateMemberRole/provision (RL, UL, MS, UR, PV). 4. UI + wiring pins (WIRE-13..20). 5. 27 mutants, 27 killed; functions 2656/2656; scripts 1254/1254.
- [x] 6. Pushed. 7. Docs (this commit).
- [ ] 8. CI and the device list: owner.
