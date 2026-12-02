# RA1b plan: a staff login must name its staff profile; Link to profile

> Designed and built in one session (owner asked for both). Design: `specs/2026-11-29-role-access-audit-design.md`, section "RA1b design". Branch `feat/2026-12-01-ra1b-staff-profile-link`.

**Goal:** no staff login without a profile (Q-RA-5 A3), and a way to fix a staff login that has none (made by hand, or before this slice).
**Out of scope:** inline create in the invite (D-1), unlink/relink (D-6), the Add Staff guard (D-7), provisioning wording (D-8), server enforcement (RA2), flipping `provisioningAvailable` (RA3).

## Files
| File | Change |
|---|---|
| `qml/helper/StaffLinkPolicy.js` (new) | needsProfile, choices, linkState, checkLink, checkInvite, messages |
| `qml/model/StaffStore.qml` | `linkAppUid` = check, then `setAppUid` |
| `qml/model/AuthService.qml` | invite takes `staffId` (check before send, stamp after); `linkMemberToStaffProfile` |
| `qml/pages/InviteMemberDialog.qml` | staff-profile picker, placeholder first |
| `qml/pages/LinkProfileSheet.qml` (new) | the pick sheet |
| `qml/pages/MemberManagementDialog.qml` | "Staff logins without a staff profile" block |
| `qml/logic/Logic.qml`, `qml/Main.qml` | `staffId` through; roster, completeness, free profiles, `canLink` bound from the real sources |
| Tests | `functions/test/staffLinkPolicy.test.js` (53), `tests/tst_StaffLinkPolicy.qml`, `tests/tst_StaffStore_link.qml` |

## Tasks
- [x] 1. Pure helper + 21 cases incl. a seeded monkey walk.
- [x] 2. Store writer, AuthService invite + link (real bodies run against stubs: INV-01..10, LK-01..10).
- [x] 3. Dialogs and wiring, source pins WIRE-01..12.
- [x] 4. 26 hand mutants, 26 killed. Functions 2608/2608, scripts 1254/1254.
- [x] 5. Pushed; docs (this commit).
- [ ] 6. CI (QML twins, linter) and the device list in the test plan: owner.
