# Role access audit and role logins - design (v3, 2026-11-30; every question ruled; RA1a built)

Date 2026-11-29. Branch `feat/2026-11-29-role-access-audit`. Target matrix: `docs/ROLE-ACCESS.md`.
Evidence below is from reading source; nothing was built or run (owner rule). Confirm each finding on a device or in
CI before calling it fixed.

## Existing docs (checked 2026-11-30; the first pass of this audit missed them)
| Doc | What it holds | Status |
|---|---|---|
| `specs/2026-06-16-staff-role-restrictions-design.md` | APPROVED: what staff may and may not see; `appUid` link; client-only enforcement, server gap stated on purpose | Built. It is the source of the staff rows in `ROLE-ACCESS.md`. |
| `specs/2026-06-12-staff-add-invite-uid-design.md` | Add Staff vs Invite by UID, copy-your-UID row | Built |
| `specs/2026-10-24-s2f-authz-hardening-design.md`, `2026-10-26-s2f7-provision-member-design.md` | Member doc is the authority; provisionMember rules; peer-admin hierarchy | Built (#160-#165) |
| `specs/2026-10-25-multi-role-login-design.md` + `-CHECKPOINT.md` | DRAFT, D1-D8 open, slices L1-L6, cross-actor matrix X1-X13, questions Q0-Q7. Owner said "after compliance features". | **Not approved, not built.** L3 (session lifecycle, #180) and L4a (refresh, #182) shipped from its sibling designs. |
| `KNOWN-ISSUES.md` "No way to log in as staff / admin / manager" | `Gateway.provisioningAvailable` is still `false` (`Gateway.qml` L42) | Open |

So: RA2 below IS slice L2 and RA3 contains L1 + L5. This doc does not replace the multi-role-login design; it
supplies the owner rulings it was waiting for and adds what it lacked (the RA-F1/F2 staff-link bug, multi-workspace).
Its non-goal "multi-tenant switching UI" is what this doc now challenges (section "Multi-workspace").

## Owner rulings (2026-11-30)
- Q-RA-1: real logins per role, created in the app. NO "view as role" switcher. No role picker on the login screen
  (the role comes from the server's member doc, never from the user). RULED (owner: "correct").
- Q-RA-2: server enforcement IN (= slice L2). RULED yes.
- Q-RA-3: keep the staff-record link, guarantee it, show a visible unlinked notice, delete the name-match fallback. RULED yes.
- Q-RA-4: manager may restock; may not add, edit or delete products. RULED yes.
- Q-MT-1: ONE workspace per login for now (option a). RULED. Multi-workspace stays a separate future design.
- Q-RA-5: A3. A staff login must be tied to a staff profile at invite time (pick an unlinked one or create one), plus a one-time "Link to profile" action. RULED.
- Q-RA-6: server enforcement covers WRITES; reads stay open and are documented as a known limit. RULED ("go with limit").

## Status (2026-11-30)
- RA0 done. **RA1a built** (plan `plans/2026-11-30-ra1a-role-policy-staff-link.md`, test plan `test-plans/2026-11-30-ra1a-role-policy-test-plan.md`, Skill 197): one role table, manager restock, unlinked-staff notice and refusal, name-match deleted, fail-closed empty role.
- **RA1b built 2026-12-01** (branch `feat/2026-12-01-ra1b-staff-profile-link`, section "RA1b design" below): a staff invite must name a free profile; "Link to profile" for existing staff logins. Create-in-invite, unlink and the provisioning wording are NOT in it (see the section).
- **RA2a built 2026-12-03** (branch `feat/2026-12-03-ra2a-server-role-table`, section "RA2a design" below): one server role table and the write gates that cannot break a staff sale. RA2b (seller binding, completed orders, supplier and transaction shapes) and RA2c (atomic staff link, read scope) are next.
- RA2 writes-only enforcement, RA3 logins + the one-workspace refusal (`already-in-another-workspace`, leave and cleanup fixes), RA4 rest of the button pass.
- Correction to RA-F8: the "Staff added" message does say login access is not enabled yet (`_provisionErrorMessage`), so it is not silent. The real gap is that nothing links the login later; that is RA1b's "Link to profile". RA-F7 (manager sees salary?) is still unchecked (RA4). M5 is already in KNOWN-ISSUES ("users delete denied by rules").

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

## Decisions (ruled above; text kept for the trade-offs)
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

## How a staff member logs in after being added (Q1 answered)
Today: **they cannot.** `provisioningAvailable = false` stops both Add Staff (with email + password) and Invite by UID before any
request is sent; the staff record saves, the login does not (KNOWN-ISSUES, `Gateway.qml` L42). Dev workaround: create the Auth
user and the `users/{uid}` + `members/{uid}` docs by hand in the console.
After L1 (flip the flag, and only after L2 per the old design's R1): owner adds staff with email + temporary password -> the staff
member opens the SAME login screen, signs in with email + password -> `_loadUserProfile` reads `users/{uid}`, then the member doc
-> role and workspace come from the member doc. There is deliberately no role-based login screen: a role chosen by the user is
either cosmetic or an escalation request. What we add is a role badge on landing, the visible "login not linked" notice, and a
forced password change on first login (old design D2/L5).

## Multi-workspace: what happens when one login belongs to several tenants
Facts (read from source, not run):
- M1. `users/{uid}` holds `tenants[]` but ONE active `tenantId`. There is no workspace picker or switcher anywhere (grep found none).
- M2. `provisionMember` on an EXISTING account adds the tenant to `tenants[]` but keeps the old active `tenantId`
  (`functions/index.js` ~L866: "never yank a user out of a workspace they're already active in"). So a person already in shop A who
  is added to shop B as staff signs in, lands in A, and can never reach B. The member doc exists, the access is dead.
- M3. `leaveCurrentTenant` sets `tenantId = ""` even when `tenants[]` still lists other shops. The next sign-in goes to
  "Create your workspace", not to the other shop.
- M4. A member suspended or removed in the shop their pointer names sees the blocked screen with only Retry/Sign out
  (`AccessBlockedPage`), even if they are active in another shop. VERIFY on device.
- M5. Staff delete calls `cleanupStaffAuthDocs`, which tries to delete `users/{uid}`; rules say `users` delete is `false`, so
  that call can only fail (a console warning). VERIFY; if true it is dead code that reads as protection.
- M6. Safe by design: the `users/{uid}` pointer is user-writable but only for navigation; the member doc decides authority
  (Skill 142). So a client-driven switch is not a privilege hole as long as every switch re-verifies the member doc.
- M7. Open cost of switching: stores, outbox and pending mints are per session. `2026-10-26-pending-mints-tenant-scope-design.md`
  exists, and Skill 142 rule 11 records two earlier cross-shop leaks (name, roster) from late answers. A switch must flush
  every store, drop stale callbacks and scope the outbox, or one shop's data shows in another.

**Q-MT-1. One workspace per login, or several?**
- (a) ONE per login for now. `provisionMember` refuses an email that already has an active membership elsewhere
  (`already-in-another-workspace`, shown in plain words); an account with no workspace may be added. Fix M3 (leave goes to
  onboarding only when `tenants[]` is empty), M5 (delete dead cleanup). Small, closes M2 loudly instead of silently. Cost: an owner
  cannot be staff elsewhere with the same email; a consultant needs one email per shop.
- (b) SEVERAL, with a picker at sign-in when `tenants[]` has more than one, and "Switch workspace" in Profile. Cost: a full feature
  (picker UI, flush-on-switch, outbox and mint scoping, blocked-screen escape per M4, cross-shop leak tests). Benefit: matches what
  the server already half-does.
- (c) Several, but the last-used shop opens and you switch from Profile; no sign-in picker. Smaller than (b), same flush cost.
My pick: (a) now, because the product has no production and no stated multi-shop user (AGENTS rule 4), and (b)/(c) is an
independent project that would swallow this feature's slice budget. I would write (b) up as its own design, not build it here.
Push back if you already know a person must work in two shops.

**Q-RA-5. A staff login must be tied to a staff profile (Q-RA-3). How is the tie made at invite time?**
- A1: Invite stays access-only; an admin links the login to a roster entry afterwards. Risk: forgetting it leaves the person
  with an empty app (the notice makes it visible, not impossible).
- A2: Invite auto-creates a minimal staff record. Risk: duplicates when the roster entry already exists (owner added the person
  first, then invited).
- A3: When the role is staff, the Invite/Add dialog must pick an existing unlinked profile or create one; no staff login without a
  profile. Plus a one-time "Link to profile" action for logins that already exist. More dialog work, no empty state.
My pick: A3.

Defaults I am taking unless you veto: temporary password + forced change at first login (old D2/L5); staff keep the Analysis tab
(own Current + Sold only, per the approved 2026-06-16 design); server table lives in `functions/lib/rolePolicy.js` with a client
mirror and a parity test (same pattern as `REGISTER_ROLES`), which replaces my earlier "client-only RolePolicy.js".

## Approaches for RA1 (client)
1. Patch each gate in place. Smallest diff, leaves RA-F5 to drift again.
2. `RolePolicy.js` (pure, `.pragma library`, same shape as `MemberPolicy.js` / `StockRegisterModel.js`), `AuthStore` flags and `DataModel` gates read it, parity test pins gateway + rules. Medium diff, kills the drift class. **Pick.**
3. Generate flags from a JSON matrix shared with the functions. Cleanest, but a build step the repo does not have.

## Slices (each fits one chat turn; order matters)
- RA0 (done): audit + this design.
- RA1 client, no server change: RA-F1/F2/F8 (A3 link, notice, delete name-match, no silent "Staff added"), manager restock (Q-RA-4),
  client `RolePolicy.js` mirror + `AuthStore`/`DataModel` read it, button pass on screens already read, tests + test plan.
- RA2 server (= old L2): `functions/lib/rolePolicy.js`, `authorize()` in every endpoint, `role-not-allowed`, staffId binding for
  staff sales, rules review for orders/stock_batches/staff reads (old D4: decide read scope, see Q-RA-6 below), parity + handler + rules tests.
- RA3 logins (= old L1 + L5 + Q-MT-1): flip `provisioningAvailable` only after RA2; first-login password change; role badge;
  workspace behaviour per Q-MT-1; emulator E2E "owner provisions staff -> staff signs in".
- RA4: remaining button-by-button pass, cross-actor matrix X1-X13 as emulator E2E, two-device test plan.

**Q-RA-6 (needed before RA2).** Old design D4: rules let every active member READ orders, cost and staff. Accept and write it in
`SECURITY.md` (UI-only hiding), or filter reads server-side? Given you answered "yes" to server enforcement for writes I need
to know if reads are included. Filtering reads is a rewrite of how the app loads orders and stock batches (direct Firestore
REST today); my pick is writes enforced now, reads documented as a known limit, reads in a later slice. Reversible, but
say if you want it in.

## Out of scope, noticed
- Previous checkpoint named `lkdwtaher@gmail.com` as commit email; this session uses `tsadmin@gmail.com`. Owner to confirm.
- Remote branch `feature/staff-login-provisioning` may overlap RA3; not reviewed.
- Old multi-role-login design assumed PRs #159-#161 merged; they are (#160-#165). Its Q0 is already answered in-file (2026-10-31).
- Rules comment says `stock_batches` (cost prices) is readable by every member (KNOWN-ISSUES, P1 S4a item 19): overlaps RA-F3.


## RA1b design (2026-12-01)
Scope: Q-RA-5 A3, client only, dormant parts and one part testable now. Plan `plans/2026-12-01-ra1b-staff-profile-link.md`, test plan `test-plans/2026-12-01-ra1b-staff-profile-link-test-plan.md`, Skill 203.

**What is true today (read from source):** Add Staff already creates the profile and the login together and stamps `appUid` after the server answers. Invite by UID makes a member with no profile, which is how RA-F1 happens. A login made by hand in the console has no profile either. `StaffStore.setAppUid` overwrites silently, and `findByAppUid` takes the first match, so two profiles with one login would pick one at random.

**Rule built:** one profile holds one login, one login sits on one profile (`StaffLinkPolicy.checkLink`). It refuses until the WHOLE staff list has loaded, because a profile on an unloaded page may already hold that uid.

| ID | Decision (taken by default, owner may veto) | Trade-off |
|---|---|---|
| D-1 | Invite for role staff picks an existing free profile. No inline "create one". | Ruling Q-RA-5 said pick or create. Add Staff with the person's email already creates the profile and attaches an existing account, so inline create would copy that form and add an async mint-then-provision order. Cost: two screens for "new person who already has an account". |
| D-2 | The link action is a block at the top of Team members listing staff logins with no profile, not a button on each row. | The row has no width left on a phone (role box + two icons). Cost: one more section above the list; it also puts the problem first. |
| D-3 | The invite is checked BEFORE the request, the link stamped AFTER it. A refusal after the member exists says so in words. | Cannot be one atomic step without a server change (`provisionMember` taking a `staffId` and stamping in its transaction). That is the robust fix and belongs to RA2/RA3. |
| D-4 | Pickers start on a "Choose a staff profile" placeholder and clear when the free list really changes. | One more tap, but a default pick would link the login to the wrong person. |
| D-5 | Reuses the `inviteMembers` capability (owner, admin). No new table row. | A new row needs a server mirror and parity test for no behaviour gain. |
| D-6 | No unlink or relink UI. | Left out to fit one turn. A wrong link is fixable only in the console. Owner call Q-RB-1. |
| D-7 | `provisionStaffCredentials` keeps using unguarded `setAppUid`. | Dormant (flag false) and covered by existing tests; guarding it needs a rule for "list not loaded yet" that must not break Add Staff. Owner call Q-RB-4. |
| D-8 | The provisioning-unavailable wording is unchanged. | Both messages already say login access comes later. Revisit in RA3 when the flag flips. |

**Owner calls:** Q-RB-1 unlink/relink in RA1b-2? Q-RB-2 changing a login to staff in Team members requires a profile (today only the notice covers it)? Q-RB-3 accept pick-only (D-1)? Q-RB-4 guard the Add Staff path against one login on two profiles?

## RA1b-2 design (2026-12-02)
Owner answers to the RA1b calls: **Q-RB-1** unlink/relink yes; **Q-RB-3** pick-only invite accepted; **Q-RB-2** option (c), refuse a role change to staff until linked ("correct solution, no shortcuts"); **Q-RB-4** guard the Add Staff path. Branch `feat/2026-12-02-ra1b2-unlink-and-role-guard`, stacked on RA1b (#232). Plan `plans/2026-12-02-ra1b2-unlink-and-role-guard.md`, test plan `test-plans/2026-12-02-ra1b2-unlink-and-role-guard-test-plan.md`, Skill 204.

**Honest note on (c).** A role change and a link are two documents in two places (Firestore member doc, staff doc), so "refuse until linked" cannot be one atomic step on the client. It is built as: the rule lives in the ONE place a role is written (`updateMemberRole` refuses `staff` unless a profile points at the login and the roster is complete), and the Team members flow satisfies it by **linking first, then writing the role, and undoing the link if the role write fails**. Failure states: link first leaves a linked manager (harmless, listed in the section, freed by Unlink); role first would leave a staff login with no profile, the exact state the rule exists to prevent. The atomic fix is a server op that takes the role and the `staffId` together (RA2/RA3, KNOWN-ISSUES 229).

| ID | Decision | Trade-off |
|---|---|---|
| D-9 | One section "Staff profile links" lists every staff login (linked or not) and any member a profile points at, each with Link to profile or Change. Replaces the RA1b "without a profile" block. | Always visible when there is a staff login, so one more section; but it answers "who is linked to whom", and a manager who used to be staff keeps a profile only this section can free. |
| D-10 | Change = clear the OLD link first, then set the new one; a refusal after the first write restores the old link. | Two writes. Clear-first leaves, at worst, an unlinked login (visible, Orders notice, red row). Set-first could leave one login on two profiles (wrong orders, and a profile delete would remove the login's access). The target is checked as free before anything is written. |
| D-11 | Unlink, Change and Make staff ask for a confirmation naming both sides; a first Link does not. | A first link starts from "nothing"; the sheet already names the login and the picker starts on a placeholder. The others take something away or change who sees whose orders. |
| D-12 | Unlink needs no complete roster; Link, Change and Make staff do. | Letting go claims nothing new; taking a profile cannot be proven free on a partial list. |
| D-13 | Add Staff stamps through `linkAppUid`; if the login is already on another profile, or the list is loading, the new profile is saved WITHOUT a link and the owner is told where to finish (Team members, Staff profile links). | The duplicate profile stays unlinked until the owner deletes it (safe: it holds no login). Stamping anyway would put one login on two profiles. |
| D-14 | The role box for an unlinked member opens the sheet in "role" mode and puts the box back on the real role. A member whose state is "unknown" (list loading) takes the plain confirm and the service refuses with the loading text. | Confirm-then-refuse in a rare window, instead of a second special path. |
| D-15 | The writer of `appUid` is `setAppUid` (fresh profile only, kept for its own tests) plus the guarded `linkAppUid` / `unlinkAppUid`; a source pin fails if any other file writes it. | A pin is only as good as its regex; it also catches `.appUid =` anywhere in `qml/`. |

**Still open (KNOWN-ISSUES 229, 231 stay; 232 to 234 new).**



## RA2a design (2026-12-03)
Scope: Q-RA-2 and Q-RA-6 (server enforcement of WRITES; reads stay open). RA2 as one slice does not fit a turn and the second half needs owner calls, so it is cut in three. **RA2a (this):** `functions/lib/rolePolicy.js`, a copy of the phone's table pinned equal by test, and every write endpoint asks it. **RA2b:** staff may touch only orders sold by their own linked profile (needs a staff-doc lookup by `appUid` inside the write), completed-order guard (KNOWN-ISSUES 183), supplier / transaction / batch-cost write shapes. **RA2c:** `provisionMember` takes `staffId` (229, 233), read scope. Plan `plans/2026-12-03-ra2a-server-role-table.md`, test plan `test-plans/2026-12-03-ra2a-server-role-table-test-plan.md`, Skill 208.

**What is true today (read from source):** the gateway held four separate role literals (`isOwnerOrAdmin`, `isOwnerAdminOnlyWrite`, `canAdjustOrders`, `canManagePhotos`) and only a staff delete, the tombstone, a product delete and one op type were gated. A staff token could edit a product price, a salary, an `appUid`, delete an order, or add stock through `recordDelta`, a restock operation or a batch create. `recordMutationsBatch` (the import, caller: `ImportPreviewDialog` only) had no role check beyond that list.

| ID | Decision (taken by default, owner may veto) | Trade-off |
|---|---|---|
| D-RA2-1 | Cut RA2 in three (above). | Longer arc, but each cut is verifiable; RA2b needs the seller-binding design and the staff lookup inside a transaction, a different risk. |
| D-RA2-2 | The server table is a copy of `RolePolicy.js`, pinned equal by `serverRolePolicy.test.js` (every capability, every role, same order). | Two files to edit per change, but a drift fails a test. A shared JSON needs a build step the repo does not have (design approach 3). |
| D-RA2-3 | The write rule is by entity and action, not by screen: staff docs and `removed_staff` need `manageStaff`, `inventory` needs `manageInventory`, an order delete needs `deleteOrders`. | Coarse on purpose: it matches the matrix rows. Finer rules (which fields) are RA2b. |
| D-RA2-4 | "Raises stock" = any positive delta on `inventory` or `stock_batch`, or a `stock_batch` write whose `qtyRemaining` goes above its `before`. Needs ANY of restock, adjustOrders, deleteOrders. | A sale only lowers, so staff sales are untouched (checked against `CompletionPlan`). Any-of means moving one capability later cannot lock a flow out or let staff in through the other two. Cost: over-blocks a hypothetical staff flow that raises stock (none found; device step D-12). |
| D-RA2-5 | Operation types carry their own capability: `addProduct` manageInventory, `restock` restock, `adjustOrder` adjustOrders. `completeOrder` and `createOrder` have none yet. | The type check is cheap and early; the per-op rules still run on every op, so a staff completion cannot carry a rider. |
| D-RA2-6 | `recordMutationsBatch` needs `importExport`, then per-item rules, EXCEPT a product create or update stays allowed (a manager's import still adds products). | Keeps the open owner call KNOWN-ISSUES 188 honest: the server cannot tell an import from an edit on that endpoint. The edit path (`recordMutation`, operations) is closed. |
| D-RA2-7 | One 403 `role-not-allowed` for every refusal, after validation (a malformed request is a 400 for every role), before any read or write. The missing capability goes to the log only. | The client learns nothing new; the log has uid, role, endpoint, capability. |
| D-RA2-8 | A non-object entry in an op list or a batch is refused (`invalid-write`), not skipped. | Validated requests never hold one; fail closed. |

**Owner calls:** Q-RA2-1 should a manager's products import be refused too (the server then needs a client change: managers lose product import)? Q-RA2-2 `recordDelta` for `order` and `transaction` is still open to every role: accept until RA2b?

## RA2b-1 design (2026-12-09, finished 2026-12-30)
Scope: the order half of RA2b, writes only. Test plan `test-plans/2026-12-30-ra2b1-seller-binding-test-plan.md`, Skill 216. RA2b is cut in two: **RA2b-1** (this: which order, completed orders, sale rows) and **RA2b-2** (supplier shape 255, batch cost fields 256, lowering with no order 261). Reason: RA2b-1 needs a staff-profile read and a new phone behaviour; RA2b-2 is field-shape rules and owner calls of its own.

**Rules built** (`functions/lib/rolePolicy.js`; keyed by capability, not by the word "staff"):
- Bound role (no `reassignSeller`): every order create/update must be sold by the caller's OWN staff profile (`staff` docs where `appUid` = caller), before and after. No profile, or two, refuses all.
- Guarded role (no `adjustOrders`): a completed order is never changed; pending becomes completed only inside `completeOrder` (exactly one order op).
- Bound role: an order is created only inside `createOrder`; a sale row is written only inside `completeOrder`, create only, kind `sale`, own seller, that order.
- Every role: `recordDelta` names `inventory` or `stock_batch` only.
- Import: the batch endpoint has no product exemption; a manager's products import is refused (Q-RA2-1).
- Phone: a completed order is view only without `adjustOrders` (sheet: no Save, form disabled, no edit lock; `DataModel.onUpdateOrder` refuses on `orderUpdateRefused`). Managers export products, do not import them.

| ID | Decision | Trade-off |
|---|---|---|
| D-RB-1 | The profile read is outside the write's transaction. | Staff docs change only through owner/admin writes; a relink that races one sale is harmless. A transaction read would couple all three endpoints to the apply step. |
| D-RB-2 | A failed profile read is a retryable 500 `write-unavailable`, never a 403. | A terminal code would park a good sale. |
| D-RB-3 | Two profiles on one login refuse all order writes. | The phone takes the first match; the server will not guess. The fix is Team members, Staff profile links. |
| D-RB-4 | The gate trusts the client `before`. | Safe: every apply path compares `before` with the stored doc (deep equality) and answers 409 on any difference. |
| D-RB-5 | Order create and sale row only through their operations (added 2026-12-30 by default, owner may veto). | The phone sends neither any other way. Before this a staff token could write a sale row with no order, and pick its own order id (squatting on ids the counter hands out). |
| D-RB-6 | Phone refuses first, on the signal the sheet listens to. | A sheet opened while the order was pending would otherwise stay busy, or queue a write the server parks. |

**Owner calls:** Q-RA2-1 (2026-12-09): manager products import refused. Q-RB-5 (2026-12-30): completed order is **view only** for staff (rejected: a contact-details allow-list on the server, more rules, and staff could rewrite who a past sale was to).

**Not closed** (KNOWN-ISSUES 297, 255, 256, 261, 262): what a completion contains (amounts, row count, whether stock moves) is still the client's word.

## RA2b-2 design (2026-12-31)
Scope: the last write gaps of RA2: KNOWN-ISSUES 255 (supplier half), 256, 261, 297. Writes only; reads stay open (Q-RA-6).

**What the phone sends (read from source).** Staff lower stock only inside a `completeOrder` operation (stock delta, batch delta, sometimes an already-consumed repair batch, the order update, sale rows). The plain `recordDelta` sale paths (`deductStock`, `consumeFifo`) are reached only by a completed-order import and a product stock edit, both closed to staff already. Suppliers are created by restock, Add Product and import; renamed only in Edit Product edit mode (owner, admin).

**Rules (keyed by capability, not by the word "staff"):**
- A role that cannot raise stock (`restock`, `adjustOrders`, `deleteOrders` all false) writes `inventory` or `stock_batch` only inside `completeOrder`: no `recordDelta`, no plain batch write, no delta in any other operation (261, 256). Inside a completion the only batch mutation is a create of a repair batch (`qtyRemaining` 0, `unitCost` 0, no supplier).
- Supplier create needs `restock` (owner, admin, manager). Supplier update and delete need `manageInventory` (owner, admin). Both match the screens (255). Owner ruling Q-RB-6, 2026-12-31: "match screens".
- Completion contents (297), for a role without `adjustOrders`, checked inside the write transaction after every compare-and-set passed (so a stale phone still gets 409 and re-plans, never a terminal 403). Owner ruling Q-RB-7, 2026-12-31: "full check".
  - every line has a `productId`, a finite price >= 0 and a whole quantity >= 1;
  - the stock delta of each product equals minus the sum of its line quantities, with a floor or clamp at 0; no other product moves;
  - each line's `consumption` sums to its quantity; the batch ops equal the consumption per batch;
  - each consumption entry matches the stored batch (`productId`, `supplierId`, `unitCost`);
  - exactly one sale row per line, id `tx-s-{orderId}-{epoch}-{line}`, with that line's product, quantity, price, net, tax, discount and consumption;
  - the order's `subtotal`, `discount`, `tax`, `total` equal what its lines give (`lib/orderMath.allocate`).

| ID | Decision | Trade-off |
|---|---|---|
| D-RB-7 | No "lines unchanged between before and after" check. | The seller may already edit price and discount on a pending order, so it adds no safety and could refuse legacy documents that the phone re-normalises. |
| D-RB-8 | The content check runs inside the transaction. | Batch cost facts need the stored batch, and running after compare-and-set keeps conflicts retryable. |
| D-RB-9 | Fix `buildSaleDocs` to take each line's own allocation (it took the last line of the same product). | One phone line; without it the server would refuse an honest sale with two rows of one product. |

**Not closed, by design:** price and discount are the seller's choice (no catalogue price check); FIFO order is not verified (a modified client may skip older batches or book units to a repair batch, which overstates profit).

**Added in the diff review (2026-12-31).** A repair batch's inner `batchId` equals its document id, and the id is one of this completion's `BAT-RPR-{orderId}-{epoch}-{line}` ids. Phones key batches on the inner id, so a crafted record could otherwise pose as a real batch.

**Added in the PR #251 review (2026-12-31).** Line `taxable`, `taxPercent`, `discountType`, `discountValue` must have the types the phone's `_normalizeOrder` writes; each sale row's `date` and `orderChannel` equal the order's; the order's `items` equals its units; `adjustments` equals the stored history (KNOWN-ISSUES 312). Not done on purpose: comparing a line's tax rate with the product's (an order keeps the rate it was made with).

**Built:** `functions/lib/completionCheck.js`, called from `operationLogic.applyOperation` through `params.verify`; the supplier and stock rules are in `rolePolicy.js`. Skill 219.

## RA2c design (2027-01-01)
Status: APPROVED by the owner 2027-01-01 (all four answers below).

**Owner rulings.** Q-RC-1: the server enforces one login per profile on EVERY write path. Q-RC-2: Change is a queued operation (works offline), not a new endpoint. Q-RC-3: wire the phone now (Invite and Add Staff), though dormant until RA3. Q-RC-4: reads stay open (Q-RA-6 stands); nothing to build.

Scope: KNOWN-ISSUES 229 (invite then link is two writes), 233 (Change is two writes), "read scope".

**What is true today (read from source).**
- Change profile = two separate outbox writes (clear old, set new). A lost second write leaves the login unlinked.
- The server never checks "one login on one profile". Each staff write only compare-and-sets its own document, so two devices can put one login on two profiles; RA2b-1 then refuses every order write of that login (D-RB-3).
- `provisionMember` takes no `staffId`. Every phone path to it is dormant (`Gateway.provisioningAvailable = false`).
- Staff documents are gateway-write-only in `firestore.rules`, so a server check cannot be bypassed by a direct write.

**Proposed.**
1. Server invariant: a write that puts a login (`appUid`) on a staff profile is refused when the profile holds another login or another profile holds this one. Checked inside the same transaction, on `recordMutation`, `recordOperation` and `provisionMember`; the import batch may not change `appUid` at all.
2. New operation type `staffLink` (one or two staff updates that differ only in `appUid`). The phone's Change sends it: both documents change or neither.
3. Outbox: writes that touch the same login are sent in queue order (an unlink always lands before the next link).
4. `provisionMember` takes `staffId` (required for role `staff`) and stamps it in the member's own transaction, with an audit row.

| ID | Decision | Trade-off |
|---|---|---|
| D-RC-1 | The invariant is judged only for a write that CHANGES `appUid`. Other edits of an already duplicated profile pass. | A console-made duplicate stays until an owner unlinks one side; editing salary must not be blocked by it. |
| D-RC-2 | A refused single write answers the ordinary 409 conflict (`conflict: true`, `current`). | Every shipped phone already reconciles that shape; a new code would retry for ever. |
| D-RC-3 | Role `staff` in `provisionMember` without `staffId` is 400 `staff-profile-required`. | The server now holds Q-RA-5; Add Staff must wait for the profile create to be acked before it provisions. |
| D-RC-4 | Role change to staff stays link-then-role (two writes). | Out of scope: the only half state is a linked manager, which is harmless and visible. |

**As built.** `functions/lib/staffLinkRule.js` is the one rule, used by `recordMutation`, `recordOperation` and `provisionMember`; `batchDenied` refuses a batch item that takes a login (reason `staffLink`). Phone: `StaffStore.relinkAppUid` sends `staffLink`; `OutboxStore._loginKeys` orders writes per login and stops a login change merging into an earlier write; `Gateway.whenSaved` holds Add Staff provisioning until the profile create left the outbox; `StaffStore.adoptAppUid` mirrors the server's stamp. Found on the way: a move names the login in both ops, and a repeated key in one outbox item made it wait behind itself for ever. Open items: KNOWN-ISSUES 315-319.
