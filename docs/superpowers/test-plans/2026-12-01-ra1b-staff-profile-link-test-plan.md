# Test plan: RA1b, a staff login must name its staff profile; Link to profile

Branch `feat/2026-12-01-ra1b-staff-profile-link`. Standard format (Skill 49). Design: `specs/2026-11-29-role-access-audit-design.md` section "RA1b design". Honesty note: Node tests RUN here against the real QML text and function bodies; the QML twins and the sheets run in real Qt in CI only (no Qt in the sandbox); nothing was built or seen on a device. Invite-by-UID cannot send a request yet (`Gateway.provisioningAvailable` is `false`), so the device-testable part is **Link to profile** on logins made by hand.

## 0. What was wrong
- A staff login with no staff profile sees an empty app (RA-F1). Invite by UID made exactly such logins, and so does a login made by hand in the console.
- Nothing in the app could link a login to a profile afterwards, and `setAppUid` overwrote silently.

## 1. The change
- `StaffLinkPolicy.checkLink`: one profile holds one login, one login sits on one profile, same pair again is a no-op, refused until the whole staff list has loaded.
- Invite for role staff must pick a free profile (checked before the request, stamped after). Manager and admin invites need none.
- Team members: block "Staff logins without a staff profile" with **Link to profile** (owner, admin). Sheet starts on a placeholder, never a person.
- Not in this slice: inline create, unlink, Add Staff guard, provisioning wording (design D-1, D-6, D-7, D-8).

## 2. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `functions/test/staffLinkPolicy.test.js` | 53 | RUN 53/53 | SL-01..21 helper incl. a 200-run seeded monkey walk (no profile with two logins, no login on two profiles); INV-01..10 the real `inviteMemberToCurrentTenant` body (no profile, taken, list loading, good, manager/admin, link refused after, provision failed, not owner/admin, trimmed uid, empty role = staff); LK-01..10 real `linkMemberToStaffProfile` and `StaffStore.linkAppUid` bodies; WIRE-01..12 source pins |

Mutants (RUN, 26 of 26 killed): each refusal removed (list loading, profile taken, login taken, no uid), `needsProfile` widened, `linkState` claims unlinked early, `choices` lists linked profiles, need-profile removed, `already` removed, preflight removed, stamp for non-staff, success claimed on failure, owner/admin guard removed, member check removed, already text lost, store writes on already, placeholder accepted (two places), sheet emits before close, picker always visible, block shown to non-linkers, block shows linked rows, `canLink: true`, `rosterComplete: true`, `staffId` dropped from the signal.

## 3. Functional tests
`tests/tst_StaffLinkPolicy.qml` (10 cases, the helper in the QML engine) and `tests/tst_StaffStore_link.qml` (7 cases, real store and outbox: good link queued once, taken profile not overwritten, login on another profile refused, same pair writes nothing, unknown id, list still loading, `findByAppUid` follows). CI only.

## 4. Rules, E2E, regression
Rules, server, deploy: untouched (QML only; the link is a staff-doc update through the existing gateway path). E2E: none (no server or data shape change). Regression RUN: functions **2608/2608**, scripts **1254/1254**.

## 5. On-device test plan (owner). Build of this branch.
Prerequisites: a dev tenant, owner login. Under Staff add two people with **Add staff member**: "Asha" and "Ravi" (the toast says login access comes later; that is expected). In the Firebase console make an Auth user `staff1@test` and write `users/{uid}` = `{tenantId, role: "staff"}` and `tenants/{tenantId}/members/{uid}` = `{role: "staff", status: "active", displayName: "Staff One", email}`. Do the same for `staff2@test`. Do NOT link either to a profile.
### Happy path
1. **Baseline.** Sign in as `staff1@test`: Orders shows the "not linked to a staff profile" notice, New Order refuses. Sign out.
2. Sign in as **owner**: Profile, **Team members**. Above the list: "Staff logins without a staff profile" with Staff One and Staff Two, each with **Link to profile**.
3. Tap **Link to profile** for Staff One. The sheet names Staff One. The picker shows "Choose a staff profile" and lists Asha and Ravi with their ids (STF-...).
4. Tap **Link** without choosing: the message "Pick the staff profile this login belongs to..." shows and the sheet stays open.
5. Choose **Asha**, tap **Link**: the sheet closes, toast "Login linked to the staff profile", Staff One leaves the block, Staff Two stays.
6. Sign in as `staff1@test` (or pull to refresh): no notice. New Order opens with Sold by Asha, locked. Place an order: it appears in Orders.
### Negative
7. As owner open the sheet for Staff Two: **Asha is not offered** (already linked); Ravi is.
8. Open the sheet for Staff Two, then on a second device (owner) link Staff Two to Ravi. Back on the first phone, wait for the list to refresh: the pick clears to "Choose a staff profile" (it never silently shows a different person). Observe and report.
9. Sign in as a **manager** login (if you have one) and open Team members, if reachable: no "Staff logins without a staff profile" block. If not reachable, note it.
10. Open **Invite team member**: with role **staff** the Staff profile picker shows; switch the role to manager or admin: the picker hides. With staff and no profile chosen, tap **Send invite**: the "Pick the staff profile..." message shows (nothing is sent). With a profile chosen: "Login access will be enabled once the server is set up."
### Edge
11. Link both logins so no free profile remains, then open the Invite sheet with role staff: the picker is disabled and the text says there is no profile without a login and to add the person under Staff first.
12. Cold start on a slow connection, open Team members at once: the block is not shown until the staff list has loaded (never a false "no profile").
13. TalkBack: the button is announced "Link Staff One to a staff profile"; the pickers "Staff profile for this login". At the largest font size the block and sheet do not clip.
14. Airplane mode, then Link: report what happens (the write is queued by the gateway); on reconnect Staff One sees their orders.
### Monkey
15. Double-tap **Link** quickly: one link, one toast. Rotate with the sheet open and the pick made: pick kept or cleared, never a different person. Flip the Invite role combo 20 times: no crash, picker follows the role.
