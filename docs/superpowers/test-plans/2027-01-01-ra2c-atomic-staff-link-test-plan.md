# Test plan: RA2c, atomic staff profile link

Change: the server holds one login per staff profile on every write path, "Change" is one `staffLink` operation, and `provisionMember` stamps the profile itself.

## Unit tests (RUN, Node)

| Covers | Where |
|---|---|
| The rule: free, held, overwrite, move, delete, non-string, old duplicates | `functions/test/staffLinkRule.test.js` SL-1..SL-6 |
| `staffLink` shape and role | SL-12, SL-13 |
| Import batch cannot set a login | SL-14 |
| Monkey: 600 seeded writes never leave one login on two profiles | SL-15 |
| Outbox order per login, no merge of a link, keys once each | `functions/test/staffLinkClient.test.js` OBL-1..OBL-5 |
| Phone: refusal messages, conflict re-read, local mirror, `whenSaved`, label | SSR-1..3, WS-1..3, DI-1 |
| Change sends one operation the server accepts; Invite and Add Staff | `staffLinkChange.test.js`, `staffLinkPolicy.test.js` |
| Role to staff waits for the server's answer on the link; a refused or unsent link changes no role | MS-07, MS-08, UR-07 |
| Invite waits for the profile's queued writes | INV-11, INV-12 |
| A refused link re-reads the roster even during a load or refresh | SSR-4 |
| A sign-out ends a wait silently | WS-4 |

Functional (handlers): `functions/test/index.handlers.staffLink.test.js` PL-1..PL-10.

## Regression tests

| Bug | Test |
|---|---|
| A move named the login in both ops, so the outbox item waited behind itself and was never sent (found by OBL-5 while building) | OBL-1, OBL-5, `tst_OutboxStore_ordering.qml` |
| KNOWN-ISSUES 229: invite then link in two writes | PL-1, INV-04, INV-06 |
| KNOWN-ISSUES 233: Change in two writes | SL-9, RL-01 |
| Review: "make staff" wrote the role even when the server then refused the link | MS-07, MS-08 |
| Review: a wait answered after sign-out | WS-4 |
| Review: a refused move stayed on screen if a load or refresh was running | SSR-4 |

## E2E

Emulator (CI): `test/e2e/recordOperation.e2e.test.js`, "staffLink moves a login atomically". Rules: unchanged. QML: `tst_StaffStore_link.qml`, `tst_OutboxStore_ordering.qml` (CI only, not run in the session).

## On-device test plan

Prerequisites: `firebase deploy --only functions`, then a new app build on both phones. Log in as owner. Have three staff profiles (A, B, C) and one staff login linked to A. A second device logged in as owner for steps 7-9. Screen: Team members, "Staff profile links".

Invite and Add Staff with a login are **not testable on a device**: provisioning is off until RA3.

### Happy path
1. Change the login from A to B, confirm -> "Login moved to the new staff profile"; B shows linked, A is free. Staff device shows B's orders.
2. Unlink, then Link to profile on C -> linked to C.
3. Airplane mode, Change C to A -> message as in 1; header shows one pending change. Reconnect -> it syncs; restart the app -> still on A.

### Negative
4. Log in as manager -> no "Staff profile links" actions.
5. Change onto a profile that has another login -> not offered in the picker.

### Edge cases
6. Offline: Unlink from A, then Link the same login to B, reconnect -> ends on B, no conflict toast.
7. Device 2 offline on an old list: link a second staff login to B while device 1 already moved the first one to B; reconnect -> device 2 says the record was updated elsewhere and its list refreshes; B keeps the first login.
8. Device 2 offline: Change the login from A to C while device 1 moves it to B; reconnect -> device 2 shows "The login was not moved: ..."; list shows B only.
9. Device 2 offline: edit B's salary after device 1 linked B -> "updated elsewhere", list refreshes. **Record** whether the salary edit must be redone.
10. Monkey: 10 quick Change / Unlink / Link taps, offline and online -> at the end the login is on at most one profile on both devices.

### Role change after a link (review fixes)
11. Device 2 offline on an old list. Device 1 links a second staff login to C. On device 2, reconnect, then at once use "role -> staff" on a manager and pick C -> the role does **not** change; the message says to link a profile first, and the list refreshes.
12. Normal case: "role -> staff" on a manager, pick a free profile -> "Role updated", the profile shows linked.
13. Airplane mode, "role -> staff" and pick a free profile -> after about 15 s: "...the role was not changed"; reconnect -> the profile is free again and the member is still a manager.

### Affected areas

| File | Automated | On device |
|---|---|---|
| `functions/lib/staffLinkRule.js`, `gatewayLogic.js`, `operationLogic.js`, `rolePolicy.js`, `index.js` | Node, E2E | 1-9 |
| `OutboxStore.qml` | Node, QML | 3, 6, 10 |
| `StaffStore.qml`, `AuthService.qml` | Node, QML (store) | 1-3 |
| `Gateway.qml` `whenSaved` | Node only | 11-13 |
| `DataModel.qml` rejection branch | not automated | 8 |
| `DescribeItem.js` | Node | 3, if the stuck list opens |

### Regression tests
- A Change that stays "pending" for ever while online is the key-repeat bug back.
- One login shown on two profiles is the server rule broken.
- Staff: completing an own order still works after a Change.

## Verification status
Node after rebase and review fixes: `cd functions && node --test` 3116 pass, 0 fail; CI scripts 1264 pass; `staffLinkRule.js` 100% lines and branches. E2E, rules, QML: CI. Device: not run.
