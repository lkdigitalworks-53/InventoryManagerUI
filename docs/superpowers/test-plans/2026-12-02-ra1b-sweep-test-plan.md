# Test plan: PR #232 review sweep (RA1b + RA1b-2 fixes)

Branch `feat/2026-12-01-ra1b-staff-profile-link` (PR #232). Standard format (Skill 49). Plan: `plans/2026-12-02-ra1b-sweep.md`. Honesty: Node tests RUN against the real QML text and function bodies; QML twins and the sheets run in real Qt in CI only; nothing was built or seen on a device.

## 0. What was wrong
- Removing a member left its staff profile linked: the profile could never be picked again, and deleting it later deleted the account docs of the same uid (even after an invite back). KNOWN-ISSUES 235.
- The role box showed a role the member did not have after a cancelled confirm or a refused change.
- Android Back with the link sheet open closed the Team members sheet under it and left the link sheet floating; a workspace change did the same.
- The confirm text got the profile name by splitting the picker label.

## 1. The change
`removeMember` frees the profile after the member doc is removed; the role box rebinds on every pick; `consumeBack` / `handleBack` / close-with-parent for the link sheet; picker rows carry `name`.

## 2. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `functions/test/staffLinkSweep.test.js` | 13 | RUN 13/13 | RM-01..06 real `removeMember` (frees the profile with before/after sent, picker offers it at once, other link untouched, no profile = no write, seven refusals keep the link, unloaded or null list does not crash, order and "only after the member doc is gone"); CH-01..02 bare name incl. a name with the separator; WIRE-21..25 role box rebind (one place), Back and close-with-parent, `handleBack` behaviour in a vm, BackRouter contract, only AuthService removes a `members/` doc |
| `functions/test/staffLinkChange.test.js`, `staffLinkPolicy.test.js` | 101 | RUN, pins updated | WIRE-15, SL-02, SL-03 follow the new shapes |

Mutants (RUN, 7 of 7 killed): release removed, role-box rebind removed, `consumeBack` removed, `onClosed` removed, confirm-first Back removed, label split back, `name` dropped from rows.

## 3. Functional tests
`tests/tst_StaffLinkPolicy.qml` (+1 assert: rows carry `name`). CI only.

## 4. Rules, E2E, regression
Rules and server untouched. E2E: none. Regression RUN: functions **2669/2669**, scripts **1254/1254**.

## 5. On-device test plan (owner). Build of this branch.
Prerequisites: as the RA1b-2 plan (dev tenant, owner, profiles Asha, Ravi, Meena, staff logins linked to Asha and Ravi).
### Happy path
1. Team members, remove the login linked to Asha (confirm twice, existing). Toast "Member removed". Open Invite, role staff: Asha is offered in the picker again.
2. Role box on an unlinked member: choose staff. The pick sheet opens and the box shows the real role. Cancel the sheet: still the real role.
### Negative
3. Role box on a linked manager: choose staff, then **No** on the confirm: the box goes back to manager. Choose staff, **Yes**: the role becomes staff after the reload.
4. Role box choose staff while the staff list is loading (cold start): refused text, box shows the real role.
5. Open Change, press Android Back: only the sheet closes, Team members stays. With the confirm open: Back closes the confirm first.
### Edge
6. Staff name containing " · " (for example `A · B`): the Change confirm names `A · B`, not `A`.
7. Remove a login while the staff list is still loading (right after sign-in): removal succeeds; the profile may stay linked (KNOWN-ISSUES 236). Report what the Team members section shows.
8. Switch workspace (access "moved") with the link sheet open: it closes with the rest.
### Monkey
9. Flip the role box between roles 20 times on linked, unlinked and manager rows: the box always ends on the real role, at most one sheet or confirm open, no crash. Remove two members quickly: both profiles freed, no crash.
