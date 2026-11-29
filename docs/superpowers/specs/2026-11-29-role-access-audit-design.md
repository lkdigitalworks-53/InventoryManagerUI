# Role access audit and role logins - design (DRAFT, not approved)

Date 2026-11-29. Branch `feat/2026-11-29-role-access-audit`. Target matrix: `docs/ROLE-ACCESS.md`.
Evidence below is from reading source; nothing was built or run (owner rule). Confirm each finding on a device or in
CI before calling it fixed.

## Intent
Make each of the four roles see and do exactly what the matrix says, on every screen and button, and make that hold
even against a modified client. Then let people log in as each role without hand-editing. Why: staff report an empty
Orders list; the role rules live in several places that can drift; role logins put real people behind those rules.

Goals: one role table; staff always see their own orders; every button matches the matrix; server enforces what the UI hides.
Non-goals: new roles, per-user custom permissions, production rollout (AGENTS rule 4: there is no production).
Anti-goal: a UI that hides things the server still hands out (looks safe, is not).

## Findings
| ID | Sev | Finding | Evidence |
|---|---|---|---|
| RA-F1 | High | Staff see no orders when their login is not linked to a staff record. Link (`appUid`) is stamped only on the success path of `provisionStaffCredentials`. A member created through Invite Member, a failed provision, or a missing roster never gets it. `currentStaffId` is `""`, `ownOrders` returns `[]` (fail-closed), so Orders, Activity and the Profile count are all empty with no message. Matches the reported bug. | `AuthStore.currentStaffId`, `StaffScope.ownOrders`, `AuthService.qml` ~968, `InviteMemberDialog.qml` (no staffId) |
| RA-F2 | High | Two definitions of "my order". New Order picks the staff by `currentStaffId`, then by a display-name match; the Orders page filters by `currentStaffId` only. An unlinked staff's order is stamped with a namesake or with `""` and is invisible to its author. | `NewOrderDialog.qml` ~140-150 vs `OrdersPage.qml` ~436 |
| RA-F3 | High (security) | Role limits are mostly UI + `DataModel` only. Gateway enforces only: staff delete, `removed_staff`, photo cascade deletes, member provisioning, stock register. Not enforced server-side: delete/adjust/reopen order, add/update/restock product, add/update staff. Rules let any active member read orders, stock batches (cost) and staff. A staff token can do all of it through the endpoints. "Staff see own orders" is cosmetic. | `functions/index.js` `isOwnerAdminOnlyWrite`, `firestore.rules` generic read |
| RA-F4 | Med | Manager can delete and adjust orders but cannot add or restock products. A gateway comment says restock paths are used by "non-owner roles". Intended or accidental? | `AuthStore.qml` flags, `DataModel.qml` gates, `functions/index.js` L190 |
| RA-F5 | Med | Role lists are retyped in `AuthStore`, ~12 `_hasAnyRole` literals in `DataModel`, the gateway and the rules. Only the stock register has a parity test (`REGISTER_ROLES`). | Skill 142 rule 7 |
| RA-F6 | Low | Tabs are not role-gated; staff reach Analysis (scoped to own sales). Fine if intended, but undocumented. | `Main.qml` ~370 comment |
| RA-F7 | Low, verify | Manager sees the Staff roster. Is salary shown to a manager? Not checked. | `StaffPage`, `StaffDetailDialog` |
| RA-F8 | Med | `provisioning-unavailable` shows "Staff added" and moves on: a staff record with no login and no retry, which feeds RA-F1. | `AuthService.qml` ~958 |

## Decisions needed (owner)
**Q-RA-1. What does "login as different roles" mean?**
- (a) Owner creates a login per role from inside the app (Add Staff / Invite) - already half-built; mostly RA-F1/F8 fixes plus a role picker.
- (b) A role-aware login: after sign-in the app lands on a role home screen and shows who/what role you are.
- (c) "View as role" switcher for the owner, to test the matrix without three accounts.
Trade-off: (a) is real access, small. (b) is UX polish, small. (c) is the cheapest way to test but is a privilege-escalation surface if the client alone decides (a modified client could switch itself). My pick: (a) first, (b) cheap add-on, (c) NOT in the app; test with three real accounts. Say which you meant.

**Q-RA-2. Is server enforcement (RA-F3) in this feature?**
- In: gateway + rules + tests. Cost: biggest slice, touches restock/FIFO paths the gateway comment says non-owners use, needs a deploy to prove. Benefit: the matrix becomes true.
- Out: UI fixes only. Cost: any staff token can still delete orders and read cost. Fine only while there are no real users.
My pick: IN, as its own slice RA2, BEFORE role logins ship to real people. Fix the UI first (RA1, small, fast), then enforce.

**Q-RA-3. How is a staff login tied to "my orders" (RA-F1/F2)?**
- A: keep the staff-record link. Guarantee a record exists for every staff login (create or link at invite), delete the name-match fallback, and show a visible "your login is not linked, ask an admin" notice instead of an empty list. Keeps the business meaning "sold by me", including orders a manager books for you.
- B: scope by the creator's uid on each order. Needs no roster, survives record deletion. But it changes the meaning: orders a manager attributes to staff X become invisible to X, and orders X books for someone else stay visible.
- C: both (creator OR attributed). Most complete, most schema and test cost.
My pick: A. The root defect is a silent fail-closed lookup; A fixes the lookup and makes the failure loud. B quietly changes what "mine" means.

**Q-RA-4. Manager scope (RA-F4).** Can a manager add and restock products? Today no. In a shop the manager is usually the one who receives stock. If yes, `canManageInventory` and 4 DataModel gates change; if no, the gateway comment about non-owner restock needs checking. My pick: yes for restock only, no for add/edit/delete product. Your call.

Defaults I took without asking (veto any): RolePolicy.js becomes the single role table with a parity test against the gateway and rules; staff keep the Analysis tab (own sales only); no new roles; commit email `tsadmin@gmail.com`.

## Approaches for RA1 (client)
1. Patch each gate in place. Smallest diff, leaves RA-F5 to drift again.
2. `RolePolicy.js` (pure, `.pragma library`, same shape as `MemberPolicy.js` / `StockRegisterModel.js`), `AuthStore` flags and `DataModel` gates read it, parity test pins gateway + rules. Medium diff, kills the drift class. **Pick.**
3. Generate flags from a JSON matrix shared with the functions. Cleanest, but a build step the repo does not have.

## Slices (each fits one chat turn)
- RA0 (done): this audit.
- RA1: RolePolicy.js, RA-F1/F2/F8 fixes, matrix button pass for the screens already read, tests (unit, QML twin, rules/negative, edge, monkey), test plan.
- RA2: gateway + rules enforcement, parity tests, emulator-free handler tests.
- RA3: role logins per Q-RA-1.
- RA4: remaining button-by-button pass (see ROLE-ACCESS.md "Not yet audited"), device test plan.

## Out of scope, noticed
- Previous checkpoint named `lkdwtaher@gmail.com` as commit email; this session uses `tsadmin@gmail.com`. Owner to confirm.
- Existing branch `feature/staff-login-provisioning` may overlap RA3; not reviewed.
- Rules comment says `stock_batches` (cost prices) is readable by every member (KNOWN-ISSUES, P1 S4a item 19): overlaps RA-F3.
