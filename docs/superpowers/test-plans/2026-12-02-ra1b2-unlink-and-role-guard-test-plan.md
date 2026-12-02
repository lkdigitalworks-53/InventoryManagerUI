# Test plan: RA1b-2, unlink and relink, no staff login without a profile on a role change, guarded Add Staff stamp

Branch `feat/2026-12-02-ra1b2-unlink-and-role-guard` (stacked on RA1b, #232). Standard format (Skill 49). Design: `specs/2026-11-29-role-access-audit-design.md`, "RA1b-2 design". Honesty: Node tests RUN against the real QML text and function bodies; QML twins and the sheets run in real Qt in CI only; nothing was built or seen on a device. Invite and Add Staff cannot send a request yet (`provisioningAvailable` is `false`), so the device part is the Team members section and the role box, using logins made by hand.

## 0. What was wrong
- A wrong "Link to profile" could not be undone in the app.
- Changing a login to staff in Team members left a staff login with no profile.
- Add Staff stamped the profile with whatever uid came back, so the same account added twice sat on two profiles (first match wins; deleting the duplicate removes the login's workspace access).

## 1. The change
- Team members "Staff profile links": every staff login and anyone a profile points at, with Link to profile or Change; the Change sheet moves the login (confirm names both profiles) or unlinks it (confirm).
- Role box: an unlinked member picked as staff opens the pick sheet; the role changes only after the pick is confirmed. `updateMemberRole` itself refuses staff without a link.
- Add Staff stamps through the guarded writer; a taken login or a loading list leaves the new profile unlinked with a message.
- Order of writes is chosen for the failure: Change clears first; Make staff links first and undoes the link if the role write fails.

## 2. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `functions/test/staffLinkChange.test.js` | 48 | RUN 48/48 | SC-01..06 helper incl. a seeded monkey walk of link/unlink/relink; US-01..05 real `unlinkAppUid` (field gone, before/after sent, refusals write nothing, loading list ok); RL-01..07 real relink (order, taken, same, not linked, guard, restore-on-failure, loading); UL-01..05; MS-01..06 real `makeMemberStaff` (order, undo on role failure, no undo if already linked, refusal means no role write, owner row); UR-01..06 real `updateMemberRole` (refuses staff with no link, loading text, manager/admin free, `done` exactly once on 7 paths, no network on refusal); PV-01..05 real `provisionStaffCredentials` (taken login not stamped, free login stamped, loading list, no uid/no id, failed provision); WIRE-13..20 pins incl. write order by index and "only StaffStore writes appUid" |
| `functions/test/staffLinkPolicy.test.js` | 53 | RUN, pins updated | RA1b cases still pass |

Mutants (RUN, 27 of 27 killed): unlink identity check, not-linked, same-profile no-op, relink target judged with the old link still on, rows hide managers or claim unlinked early, unlink writes `""` or skips its check, relink order flipped, restore removed, role-failure undo removed or made unconditional, role guard removed or widened or loses the loading text, `done(true)` lost, Add Staff stamp bypassed, owner/admin guard removed, unlink of an unlinked login allowed, make-staff skips the link result, Unlink button always visible, first link asks nothing and change does too, role box guard disabled or not restored, row button shown while loading, Main routes make-staff to the wrong function or drops unlink.

## 3. Functional tests
`tests/tst_StaffLinkPolicy.qml` (+4: linkRows, checkUnlink, checkRelink, no mutation) and `tests/tst_StaffStore_link.qml` (+4: unlink removes the field and queues one write, refusals write nothing, unlink then link moves the login, unlink works while loading). CI only.

## 4. Rules, E2E, regression
Rules and server untouched. The staff doc is replaced whole under the gateway's before-check (`applyMutation`), so a removed field really disappears and a stale second device gets a conflict. E2E: none. Regression RUN: functions **2656/2656**, scripts **1254/1254**.

## 5. On-device test plan (owner). Build of this branch.
Prerequisites: dev tenant, owner login. Staff profiles Asha, Ravi, Meena (Add staff member, login access later is expected). In the console: Auth users `staff1@test`, `staff2@test` and a manager `mgr@test`, each with `users/{uid}` and `tenants/{t}/members/{uid}` (`role: staff` / `manager`, `status: active`, a `displayName`). None linked.
### Happy path
1. Owner: Profile, Team members. "Staff profile links" lists Staff One and Staff Two as "Not linked: cannot see orders" (red), each with **Link to profile**. The manager is not listed.
2. Link Staff One to Asha (sheet, pick, Link): toast, row now "Linked to Asha  ·  STF-..." with **Change**.
3. **Change** on Staff One: the sheet says it is linked to Asha. Pick Meena, **Change profile**: a confirm names both ("will stop seeing the orders of Asha and see only the orders of Meena"). Confirm: toast "Login moved to the new staff profile", row shows Meena, and Asha is free again (offered in the next picker).
4. **Change**, then **Unlink from Meena**: confirm ("cannot sell or see orders until a profile is linked again"). Confirm: row goes red "Not linked". Sign in as `staff1@test`: the unlinked notice is back.
5. **Make staff:** on the manager's role box choose **staff**. The sheet "Make staff: pick a profile" opens and the box is back on **manager**. Pick Asha, **Make staff**, confirm: role becomes staff, the manager now sits in the section linked to Asha.
### Negative
6. In step 5 tap **Make staff** with no profile chosen: the "Pick the staff profile..." message shows, nothing changes. Cancel the sheet: the role stays manager.
7. A manager login that was linked once (after step 5, set the role back to manager): still listed with its profile and **Change**; **Unlink** frees the profile.
8. Role box on a member who is already linked (Staff One after relinking), manager to staff: plain confirm, no sheet.
9. Change the role to staff for a member while the staff list is loading (cold start, slow network, tap at once): refused with "The staff list is still loading" (or the plain confirm then that text). Never a staff login with no profile.
10. As a **manager** login, open Team members if reachable: no section.
11. Two devices: on both open Change for Staff One. Device A moves it to Meena. Device B (stale) moves it to Ravi: the result is a refusal or a conflict, never a login on two profiles. Observe and report the message.
### Edge
12. Staff One linked, delete Asha's profile under Staff while still linked: Staff One loses workspace access (existing behaviour, KNOWN-ISSUES 211). Unlink first to keep the login.
13. No free profile left: the sheet says there is no profile without a login; **Change** can still Unlink.
14. Add Staff (when logins are live, RA3) with the email of an account already on a profile: the new profile is saved WITHOUT a link and the toast says so and points at Team members. Until RA3 this cannot be run.
15. TalkBack names: "Link Staff One to a staff profile", "Change or unlink the staff profile of Staff One". Largest font: section and sheet do not clip.
### Monkey
16. Rapid taps on Change, Unlink, Change profile: at most one move, one toast each, no crash. Rotate with the sheet open and a pick made: the pick is kept or cleared, never a different person. Flip the role box between roles 20 times on an unlinked staff row: the sheet opens for staff only, the box always returns to the real role.
