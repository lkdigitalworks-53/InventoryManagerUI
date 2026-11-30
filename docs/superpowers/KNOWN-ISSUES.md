# Known Issues

Running log of accepted, non-blocking issues deferred for later. Each entry: what's
broken, where, why it was deferred, and leads for a future fix.

---

## Three sheets show no full-sheet busy overlay while saving — FOUND 2026-11-09 (Restock overlay report), FIXED in PR #190 session 2

**Where:** `AddProductDialog`, `AddStaffDialog`, `NewOrderDialog` set `busy = true` and never `busyMessage`. **Fixed:** each declares a constant `busyMessage` at its root. A ratchet in `functions/test/sheetBusyOverlay.test.js` fails any new root-`BottomSheet` file that turns `busy` on without one.
**Residual:** the wording says "this can take a few seconds". Order, product and staff saves first mint an id (GET plus commit, up to 8 attempts) and `FirebaseService._request` has no app-level timeout, so on a network that accepts the connection and then stalls the wait is whatever Qt's own transfer timeout is (not checked against the Felgo Qt). While busy the sheet cannot be closed (no cancel, no back, no tap outside). Not changed: a timeout and an escape hatch are a design call, see the next two entries.

---

## ProfileSettingsDialog shows no busy card while saving — FOUND 2026-11-09 (ratchet in PR #190 session 2), NOT FIXED

**Where:** `ProfileSettingsDialog` binds `busy: AuthService.busy`. `AuthService.busy` is also set by other flows (12 assignments), so a constant message would show on any of them while this sheet is open; a wording and timing call per flow.
**Lead:** a message that depends on what `AuthService` is doing (a `busyReason` string), or the sheet's own `busy` set at its Save tap. Listed in `NO_OVERLAY` in `sheetBusyOverlay.test.js` with this reason; the test fails when the entry goes stale.

---

## MemberManagementDialog redeclares `busy` and is driven from Main.qml — NOTED 2026-11-09 (PR #190 session 2 review), UNVERIFIED, not fixed

**Where:** `qml/pages/MemberManagementDialog.qml` is a root `BottomSheet` and declares its own `property bool busy: false` (line 26) although `BottomSheet` already has `busy`; `Main.qml` sets it with `busy: AuthService.membersBusy`. Two consequences by reading the text: (1) the busy-overlay ratchet in `sheetBusyOverlay.test.js` reads only a sheet's own file, so a `busy` driven from an instance in `Main.qml` is invisible to it; (2) whether `BottomSheet`'s own `closePolicy`, close-button guard and overlay gate (all `root.busy`) see the shadowing property or the base one depends on how Qt resolves a shadowed name (compiled QML may bind to the base type). Not checked in Qt; the sheet shows its own "Loading…" label instead of the card.
**Lead:** device check: open Member management, tap Refresh, press Back while "Loading…" shows. If the sheet closes, the shadowing bypasses the busy lock. Fix would be to delete the redeclaration and decide on a `busyMessage`.

---

## A sheet that is busy has no escape if its answer never comes — NOTED 2026-11-09 (PR #190 session 2 review), design call

**Where:** `BottomSheet.closePolicy` is `NoAutoClose` while `busy`, the close button and Cancel are guarded by `!busy`, and `Main.qml`'s Back honours `busy`. Every path found in `AddProductDialog`, `AddStaffDialog` and `NewOrderDialog` answers (the callback or `orderAdded` / `orderCreationFailed` / `errorOccurred`), so no stuck path was found; a stalled network is the only way to wait long. The new overlay makes the lock obvious ("Don't close the app or press back").
**Lead:** a per-sheet wait timeout that drops `busy` and shows "Still trying; check the list before retrying" would need care: a late answer after a timeout must not double-create (the order and product paths are idempotent only through their minted id).

---

## ToastHost pill `y` is a binding that an animation does not remove — NOTED 2026-11-09 (PR #190 session 2 review), UNVERIFIED; REMOVED BY CONSTRUCTION in picker S5e-2 (2026-11-22)

**Where:** `ToastHost.pill` has `y: parent ? parent.height : 600` and is moved by `NumberAnimation` on `y`. Qt animations write with the "keep the binding" flag (from memory of the Qt source, not re-read this session), so if the parent's height changes while a toast shows (soft keyboard hiding on a dialog close, rotation) the binding re-evaluates and the pill jumps to the bottom edge and out of sight for the rest of its 5 s. The binding is older than this PR (the diff does not touch it); the move into the Overlay changes the parent but not the exposure.
**Lead:** device check D1 in the test plan (toast right as a keyboard closes). If it reproduces: set `y` imperatively in `_showInternal` (start below the layer, animate up) and drop the binding.
**S5e-2 (2026-11-22):** nothing animates `y` any more. The slides animate `rise` (no binding on it) and `y` is derived from `rise`, the pill height and the layer height (`ToastLayout.pillY`), so a layer that changes height while a toast shows moves the pill with it. Proven in Node (`TLY-12`, `TS-8`, `TS-9`); on a device it is check 158.

---


## Toast pill covers the lower part of a bottom sheet's footer buttons — NOTED 2026-11-09, design call

**Where:** `ToastHost` places the pill 110 dp above the bottom of the window (`tabbarClearance`). Now that toasts are drawn above dialogs, on a bottom sheet the pill lies over the lower part of the Cancel/Confirm buttons for about 5 s. Taps pass through the pill (it has no input handler), so nothing is blocked; it is visual only.
**Lead:** if it looks wrong on device, anchor the pill near the top while a modal popup is open (`Overlay` knows its popups), or raise it above the sheet footer. Not changed: a position change is a design decision.
**S5e-2 (2026-11-22):** the pill now grows UPWARD from the same bottom edge for a wrapped message (up to 6 lines, about 120 dp at the normal font) and stays up to 10 s for a long one, so on a sheet it covers more of the footer for longer. Still visual only. Device check 156 looks at exactly this.

---

## Restock quantity: typed text may not be committed when Confirm is tapped — FOUND 2026-11-09 (Confirm-fix review), FIXED in the #188/#183 review sweep (branch `review/2026-11-09-pr188-pr183-sweep`)

**Where:** `RestockDialog.qtyField` (`QQC.SpinBox`, `editable: true`). A Qt editable SpinBox updates `value` from its text on `editingFinished` (focus loss or Enter), and a `Button` may not take focus on a tap (focus policy depends on the platform and style). If so, typing 25 and tapping Confirm at once would send the previous value (10).
**Fix (review sweep):** the tap now reads the typed text with the SpinBox's own parser (`RestockFlow.qtyFromField`), refuses empty/junk/fraction/out-of-range instead of clamping, and brings `qtyField.value` up to date; whether Qt would have committed on its own is still unverified, and no longer matters. Device case H2 in `docs/superpowers/test-plans/2026-11-09-pr188-pr183-sweep-test-plan.md`. This is the only editable SpinBox in the app (`grep -rn SpinBox qml`).
**Why it was deferred first:** nothing shows it happening; it cannot be checked without a device, and a change made without evidence is a guess (systematic-debugging). It is the device-test case E-SB1 in `docs/superpowers/test-plans/2026-11-09-restock-confirm-noop-test-plan.md`.
**Lead:** if E-SB1 shows +10, read the text at the tap: `qtyField.valueFromText(qtyField.contentItem.text, qtyField.locale)`, clamp to `from`/`to`, and test it in `restockDialogConfirm.test.js`. The same pattern may exist in other dialogs with an editable SpinBox (`grep -rn "SpinBox" qml/pages`).

---

## Bulk Approve: a `tryCompleteOrder` that never calls back keeps the banner "running" — FOUND 2026-10-31 (PR #174 sweep), NOT FIXED

**Where:** `OrdersPage._approveAllPending` + `BulkApproveProgress` (the `shortcut: no watchdog` comment). The lock request can no longer hang (D16: 15 s timeout, circuit breaker after 3 no-answers), but the completion step (`DataModel.tryCompleteOrder`, the Gateway write) has no watchdog of its own here: if its callback never fires the state stays "running" and the Approve button stays disabled until the page is rebuilt.
**Why deferred:** nothing shows it hanging (Gateway's own send timeouts, 10 s / 30 s, answer every request), and a page-level watchdog would need a cancel/abandon design for an in-flight write.
**Lead:** if a device ever shows the banner stuck, add a per-order timer in the loop that records the order as failed after `SendPolicy.TIMEOUT_AWAIT_MS` x 2 and ignores the late callback (answer-once guard, Skill 144 rule 2).
**Also unmeasured:** `LockManager.requestTimeoutMs` (15 s) is a starting value; read `acquireLock` latency (cold start) and tune.

---

## Access-blocked screen: a failed "Try again" says nothing — FOUND 2026-10-28 (S2f-3 review pass), NOT FIXED

**Where:** `AuthService._verifyMembership` / `AccessState.outcome` (D11). When the retry cannot reach the server the spinner ends and the same screen stays; nothing tells the user the check failed (offline is covered by a toast, a server error is not). **Why not fixed:** it needs AuthService to report the outcome of a recheck (a signal or a `lastCheckFailed` flag) and a second wording; the safe behaviour (stay blocked) is already right. **Lead:** emit one signal from the `unverified`-while-blocked branch and let Main show the same toast style as the offline case.

## Cold start vs retry differ when BOTH the member doc and the users doc are gone — FOUND 2026-10-29 (S2f-3 fifth-session sweep), by design (D13), NOT FIXED
A removed member whose `users/{uid}` doc was also deleted (the staff cleanup `cleanupStaffAuthDocs` deletes both) sees \"Create your workspace\" on a cold start (a 404 on the users doc is indistinguishable from a brand-new account) but keeps the \"Your access was removed\" screen when they tap Try again while already blocked (D13). Both are safe: the new workspace is the idempotent `t_<uid>` of their own, never the old shop. Fix would need a server-side marker of \"was removed\" (L1/L3 of the multi-role design). Test plan E12.

## Mid-session membership changes are noticed late — KNOWN 2026-10-28 (S2f-3), L3 of the multi-role design

A member suspended or removed while the app is open keeps the old UI until the next token refresh (about hourly: `refreshIdToken` re-runs the profile load), reconnect (`onIsOnlineChanged`) or launch; **not** at an app resume (nothing listens to `Qt.application.state`). **Update 2026-10-31 (D15):** the first thing such a member does that needs the lock service (Approve on Orders, Edit on an order, product or staff) now shows the removed-or-suspended sentence instead of "edited elsewhere" / "connection issue", but the access-blocked screen still does NOT open on that 403: opening it from a lock or write 403 (a `recheckAccess` trigger with storm control for bulk actions) belongs to L3. **Corrected 2026-10-31:** this entry used to say there is no re-check on token refresh; there is (F1 of `specs/2026-10-31-l3-session-lifecycle-design.md`), but it is not silent (see the next entry). There is no re-check on app resume, and the server answers one code (`no-tenant-context`) for every cause, so the 403 text says "most likely". Dialogs and sheets that are open when the access-blocked screen appears stay above it (Qt popups draw above every item); they cannot expose data (reads are refused) and their writes are refused. A cold start OFFLINE after being blocked reopens the app from the saved session (the block is in memory only); it is re-applied at the next online profile load. **Update 2026-11-01 (L3 slice A, CI unverified, device steps H3-H5 pending):** returning to the foreground now re-checks silently (60 s throttle, one in flight) and a refused member sees the access screen at the next resume instead of at the next failed write; the 403-triggered re-check (L3-D4, slice C) and distinct server reasons (slice B) are still open.

---

## A healthy re-check shows the sign-in form and blanks lists — FOUND 2026-10-31 (L3 design, read from code, NOT seen on a device), FIXED IN L3 SLICE A (CI unverified; device steps B0 and H1 pending)

**Where:** `AuthService._loadUserProfile` (`profileResolved = false`), `Main.qml` L693 (`LoginPage` at z 100 while `!profileResolved`), `Main.qml` L314 (`onTenantContextReady` re-syncs about ten stores), `OrdersStore._resetAndFetch` (`orders = []` before the refetch). **Trigger:** every token refresh (about hourly, from the 120 s timer in `Main.qml` or any gateway call near expiry) and every offline to online flip, for EVERY signed-in user including owners.
**Effect (expected from the code):** the sign-in form and empty lists show for the length of two Firestore reads plus the refetch, mid-task; the same path is the app's only periodic data refresh, so a fix removes that side effect unless the resume sync (L4) lands with it. Test-plan step B0 confirms or refutes this on a device before any fix.
**Fix:** slice A of `specs/2026-10-31-l3-session-lifecycle-design.md` (decision L3-D1c), built 2026-11-01: an open session is re-checked silently (own `checking` flag, no cover, no resync unless tenant or role changed or the screen was blocked). **Cost accepted by Taher (L3-D1c):** an owner on two phones loses the accidental hourly refresh until L4 (resume sync, pull to refresh) lands.

---

## The Staff overlay is not gated by role — FOUND 2026-11-01 (L3 slice A, read from code), NOT FIXED

**Where:** `Main.qml` `staffPageOverlay` (opened by Home "navigateToStaff", Profile "Team members" and `_routeActivity` for `staff_added` / `staff_updated`), `AuthStore.canViewStaff`. **Effect:** `canViewStaff` (owner, admin, manager) has no consumer in `qml/`; a staff-role user can open the overlay through activity routing. The server and rules still refuse what staff may not read or write. L3 slice A closes the overlay when a role change leaves `!canViewStaff`, nothing more. **Lead:** gate `_routeActivity` and the Home tile on `canViewStaff`, then decide what the overlay shows for staff.

---

## A read with no answer leaves the sign-in cover up for good — FOUND 2026-11-01 (L3 slice A, read from code), NOT FIXED

**Where:** `FirebaseService._request` sets no `xhr.timeout` (Skill 144), so a Firestore read can fail to call back at all. A FULL profile load (cold start, sign-in, Try again) that hits one leaves `profileResolved = false`, so `LoginPage` stays at z 100. **Silent re-checks are protected:** a check out for 120 s is replaced (`SessionRecheck.STALE_MS`) and its late answer dropped. **Lead:** a timeout in `_request` with the same answer-once guard as `LockManager._post`; every caller then needs a look at what an error does (Skill 144 rule 3).

---

## Staff add: link lost on 409, and two roster entries can share one login — FOUND 2026-10-26 (PR #165 sweep), NOT FIXED

**Where:** `AuthService.provisionStaffCredentials` (stamps `appUid` only when the call returns `ok`), `StaffStore.setAppUid`, `AuthService.cleanupStaffAuthDocs`, `functions/index.js` `provisionMember` (409 `member-exists`, no `uid` in the body). Dormant: `Gateway.provisioningAvailable` is `false`.
**Case A:** the owner adds a staff entry whose email is already a member with a different role, or is suspended. The roster record saves, the call answers 409, no `appUid` is stamped. The person keeps a working login but is unlinked: `StaffScope.ownOrders` fails closed (they see no orders), and deleting the roster entry does NOT remove their member doc, so their access outlives the entry.
**Case B:** there is no duplicate-email check when adding staff. A second entry with the email of an already linked, active, same-role member gets the exact-repeat 200 (with `uid`), so both entries carry the same `appUid`. Deleting the second entry runs `cleanupStaffAuthDocs` and removes the member doc and `users/{uid}` of the person the first entry still describes. (Before S2f-7 the old merge linked them too; it is not new, it is now explicit.)
**Leads:** (1) refuse a second roster entry with an email already on the roster (client, one check); (2) on 409 show the toast AND offer to remove the just-saved roster entry; (3) never cascade from an entry whose `appUid` is also on another entry. **Decided 2026-10-27: fix in L1, before the flag flips (design "L1 gate").**

---

## Invite-by-uid adds any Auth account without consent, and probes uid existence — FOUND 2026-10-26 (PR #165 sweep), NOT FIXED

**Where:** `provisionMember` with `body.uid` (`getUser(uid)` then member doc + `users/{uid}.tenants` push). Test plan row DE3 pins it.
**Why it matters:** an owner/admin who knows any uid (for example of someone who left their workspace) can put that account into their own tenant as `admin`/`manager`/`staff` with no accept step; the member doc stores that account's Auth email, which the roster then shows; and 404 `user-not-found` vs 200 tells the caller whether a uid exists in the whole Firebase project. Needs an owner/admin token and the uid. Relevant to the DPDP consent work (P4).
**Leads:** an invitation doc the invitee accepts (multi-role slice L1), or at least do not copy the Auth email into the member doc. **Decided 2026-10-27: accept step in L1, before the flag flips (design "L1 gate").**

---

## Membership changes leave no `audit_log` row — FOUND 2026-10-26 (S2f-7 design), NOT FIXED

**Where:** `provisionMember` (Admin SDK) and the Team Members role/status edits (client writes to `tenants/{t}/members/{uid}` under `canManageTarget`). Neither writes to `audit_log`, and the gateway's `ENTITY_COLLECTIONS` map (`functions/lib/gatewayLogic.js`) has no `member` entity.
**Why it matters:** an auditor asking "who made Ravi an admin, and when" cannot be answered from the ledger; the member doc only holds the latest state plus `invitedBy` / `joinedAt` for the first add. It is an access-control record, adjacent to Rule 11(g) rather than part of the books of account.
**Leads:** a server-side membership endpoint (the client cannot be trusted to write its own audit row), or a Firestore trigger on `members/**` that appends the row. Decide before staff login goes live (multi-role slice L1). Do not forget the rules-path edits, they bypass any function.

---

## `provisionMember` turns an unknown role string into `staff` — FOUND 2026-10-26, NOT FIXED

**Where:** `functions/index.js` `provisionMember` (`if ([...].indexOf(role) < 0) role = "staff"`), pinned by `index.handlers.remaining.test.js` ("an unrecognized role string silently falls back to staff"). Also: `body.uid` is not run through `isSafePathSegment` (not exploitable: `getUser` must succeed first).
**Why deferred:** behaviour change on a dormant endpoint (`Gateway.provisioningAvailable` is `false`); safer answer is 400 `invalid-role`. Asked in the S2f-7 design, Q2.

---

## Pending batch-id mints replayed under the wrong tenant — FOUND + FIXED 2026-10-26 (stacked PR on the sign-out guard)

`StockBatchStore._pendingMints` (E2E roadmap item 1, Decision 1) survived sign-out and was tenant-blind: after a failed mint under tenant A, signing in as B and going online minted B's counter and wrote a `stock_batch` into B for A's product id; `hasPendingMint` also hid B's same-id product from B's pickers. Read from code, not reproduced on a device. Fixed by tagging items with their tenant (`PendingMints.js`), Skill 137, design `specs/2026-10-26-pending-mints-tenant-scope-design.md`. **Residual:** an item owed to a tenant nobody signs into again stays on the device (tiny, harmless); the whole queue is retired when the restock design (server-side mint inside the operation, PR #147) lands. Older-build or damaged items are quarantined on load (`rejectedJson`, newest 50, never replayed), not destroyed. PR #168 sweep (2026-10-27) also fixed: the success path of `addBatch` wrote into the NEW tenant when the account switched while the mint was out, and the retry could mint before the tenant's batch ledger had loaded (counter seed from an empty ledger). **Status: fixed in code, headless tests green; the store wiring is device-verification pending** (test plan H/N/E rows). **Open (Taher):** quarantine vs adopt-into-first-tenant for pre-fix items, see the design doc section 6.

---

## Owner can mint a second owner via `ownerId` — RESOLVED (fixed by #164 / R3, found in the PR #161 review 2026-10-25)

The `tenants/{t}` update rule now requires `request.resource.data.ownerId == resource.data.ownerId`, so the bootstrap rule can no longer be fed a new owner id. Covered by the rules test "R3 tenant ownerId is immutable". Fix option B (bootstrap only when the tenant has no members) was not needed and is not planned. Kept as a pointer; delete when convenient.

---

## Client cleanup writes the rules refuse (`users` delete, tenant rollback) — FOUND 2026-10-25 (PR #161 review), NOT FIXED

**Where:** `AuthService.qml` `cleanupStaffAuthDocs` (about line 923) and the onboarding rollback (about lines 575-580) call `FirebaseService.remove("users/<uid>")`, but `firestore.rules` has `allow delete: if false` on `users/{uid}`, so these get 403 and only `console.warn`. The rollback `remove("tenants/<id>")` also fails when the member doc was never created, because `isOwner` needs the member doc: a failed onboarding can leave an orphan `tenants/<id>` and `users/<uid>` doc. Read from the code and rules, not run.

**Why it is harmless today:** since PR #159 the gateway ignores `users/{uid}`, so a leftover doc grants nothing. It is dirt, not a hole.

**Leads:** move the cleanup into a Cloud Function (Admin SDK), the same fix as the `TODO` already in `cleanupStaffAuthDocs`; do it together with the staff-login work.

---

## No way to log in as staff / admin / manager: `Gateway.provisioningAvailable` is still `false` — FOUND 2026-10-25 (PR #159 device test), NOT BUILT

**What is missing:** the app can only ever run as the **owner**. Both ways to create another login go through `Gateway.provisionMember` (`AuthService.provisionStaffCredentials` for Add Staff, `AuthService.inviteMember` for Invite by UID, `qml/model/AuthService.qml` ~L637 and ~L806). `provisionMember` returns `provisioning-unavailable` at once while `Gateway.provisioningAvailable` is `false` (`qml/model/Gateway.qml` L41, `provisionMember` ~L1076), so no request is sent and no Auth account / `users/{uid}` / member doc is created. The staff RECORD is saved, the login is not.

**Why it is `false`:** hard-coded pre-Blaze (design `specs/2026-06-26-five-features-design.md`, "The Blaze reconciliation"). The comment on the flag says "flip the day functions/ is deployed". Functions ARE deployed now (`provisionMember` exists, `functions/index.js` ~L710), the flag was never flipped. Earlier docs call this "dormant until login provisioning ships" (README staff-delete note, this file's staff-delete entry, `AGENTS.md`), but there was no entry of its own until now.

**Consequence for tests:** every non-owner path is untestable on device: role guards in `DataModel.on*`, the server-side `staff/delete` role check, PR #159/#160 (member doc authority, suspended/removed members), `canAssignRole`. They are covered only by unit / handler / rules / emulator tests, never by a real second login. Cross-user flows (staff sells, owner restocks, staff set to leave, owner removes staff while staff is signed in) have never been run against two real sessions.

**Dev-only workaround to device-test PR #159 today (no code change):** in the Firebase console create an Auth user (email + password), then write `users/{uid}` = `{tenantId, role}` and `tenants/{tenantId}/members/{uid}` = `{role, status: "active", displayName, email}`. Email sign-in already exists (`AuthService.signInWithEmail`). Do NOT do this on a project that holds real data.

**Status 2026-10-25:** full DRAFT design written, decisions OPEN, to be picked up AFTER the compliance features: `specs/2026-10-25-multi-role-login-design.md` (decisions D1-D8, slices L1-L6, cross-actor matrix X1-X13, resume questions Q0-Q7). Do NOT enable provisioning on prod before slice L2 (server RBAC): see the "no server-side role check" entry below, which becomes exploitable once a real non-owner can log in.

**Scope when built (see the design above and `specs/2026-10-25-multi-role-login-CHECKPOINT.md`):** (1) turn provisioning on and prove it with the emulator + a device run, (2) role-aware first screen / sign-in for non-owner roles, (3) a multi-actor test matrix across tenant users (staff sale, owner stock update, staff status change to leave / suspended, removal while signed in), with realtime/sync behaviour on the second device.

---

## A server `operation-too-large` for an order completion is mishandled, but the app cannot reach it today — FOUND 2026-10-18 (PR #149 review), NOT BUILT

**Question (Taher):** what happens when an order's lines hit the server's 166 cap and it answers `operation-too-large`?

**Answer (code reading, plus the Node pin `movementWiring.test.js` "write budget accepts the largest order the client planner can send"):**
- The app never gets there. `CompletionPlan.build` refuses more than `MAX_OPS` = 200 ops BEFORE sending (about 66 lines: batch op + stock op + sale op each, plus the order op). The person sees "This order is too large to complete in one step (N changes, limit 200)", the order stays `pending`, and nothing reaches the server (`tst_DataModel_completeOrderAtomic` case 12).
- 166 is the server ceiling for an operation made only of inventory ops. A planner order has at least 2 ops per stock line plus the order op, so at most 99 inventory ops: 2 x 200 + 1 + 99 = 500 writes, inside the budget.

**Latent defect, only if the two caps ever drift** (a changed `MAX_OPS`, or an older / foreign client): the 400 carries no `opIndex`, so `DataModel._onCompletionRejected` re-plans and re-sends the same oversized operation `maxReplans` (3) times, then calls `_failCompletion(..., markOutOfStock = true)`. The order is then flagged `out of stock`, which is the wrong reason (Skill 118 rule 6, the same misnomer), and the cause toast is right ("too large"). Fix when needed: treat `FailureCause` kind `limit` as terminal at once (no re-plan, no `out of stock`).

**Decision (Taher, 2026-10-19):** the app targets B2C retail counters, so the 200-op limit is accepted for now and the order is not completed in chunks (chunking would give up all-or-nothing completion and needs its own design). The refusal now tells the person what to do: "...Move some lines, or part of a line's quantity, to a second order, then complete both (N lines, M changes, limit 200)" (`CompletionPlan.js` via `FailureCause.js`, pinned in `tst_CompletionPlan`, `tst_FailureCause`, `tst_DataModel_completeOrderAtomic`).

**Open risk (Taher: batches per product are unbounded):** the cap counts one op per stock BATCH consumed, not per line, so a product bought often in small lots can reach 200 ops with very few lines (one line over 199 batches = 202 ops). Splitting the quantity gets round it, but a busy shop will meet it. Leads when it hurts: merge exhausted / same-cost batches of one product, or consume at most N batches per line and book the rest as one repair batch (changes FIFO cost, needs a decision). Not built.

**Why the server path is not reworked now:** unreachable with the current constants, and the Node pin fails first if either cap moves. Code for it would be untestable from the app and CI-only on the QML side.

## Restock is two independent writes: a 4xx drops the stock delta but keeps the batch — DECIDED 2026-09-30, NOT BUILT

**Status 2026-11-10:** R3, R4 and R5a are built (R4: restock is one operation; R5a: the sheet's new supplier is created inside it, field limits). The original bug below is closed for restock. Still open: the `activity_log` entry inside the operation (R5b), and `AddProductDialog`'s inline "add new party" row, which still creates the supplier by the separate mint before the product is saved (an orphan supplier if the product is then cancelled or refused; fix belongs to the add-product slice).

**Decided by Taher (option A) and built in PR #191 review pass 3: a second restock cannot create the same new supplier while the first is still queued.** The cause: restock product A offline with the new supplier "Acme", then product B offline typing "Acme" again; `SupplierStore` only learns a restock's new supplier when the server answers, so the second was a second NEW supplier and the server does not dedupe by name (two suppliers called "Acme", purchases split). Now `InventoryStore.restock` asks `RestockFlow.queuedNewSupplierClash(newName, OutboxStore.items)` (a pure helper over the stored queue, same match key as the sheet: case, spacing and invisible characters ignored) and refuses with `RestockFlow.supplierPendingText` ("... is still waiting to sync. Restock this product after it syncs, or leave the supplier out"); nothing is queued, no id minted, nothing remembered. Known suppliers, other new names and "no supplier" are not held. **Accepted cost:** the second to fifth product from a brand-new supplier must wait for the first sync or go without a supplier; a PARKED restock (rejected, waiting for retry or discard) keeps holding its name until it is retried or discarded. **Still open (O1):** two phones offline, each adding the same new supplier, still create two; that needs a server-side rule. Tests: `restockR5a.test.js` K-1..K-7, `restockWire.test.js` W-15..W-20, QML twins in `tst_InventoryStore_movementKinds.qml`.

**Status 2026-10-28:** server half built (R2: `mint` op, `restock` opType, PR on `feat/2026-10-28-r2-mint-engine`). The client rewrite (R3 `RestockPlan`, R4 `InventoryStore.restock`, R5 dialog and `activity_log`) is still NOT BUILT, so this bug is still live in the app.

**Found on-device (Taher, PR #97 test).** Member `status` set to suspended, then restock a product: toast "Could not
restock", the stuck list showed one write. After setting the member active and tapping Retry now, the stock batch
appeared but the product's `stock` in Firestore did not change. Batch and stock disagree.

**Cause (code reading, plus Taher's two on-device confirmations: the toast, and `stock` unchanged in Firestore).**
`InventoryStore.restock` sends two unrelated writes in parallel: `StockBatchStore.addBatch` (`Gateway.recordMutation`,
sender `_send`) and `Gateway.recordDelta` (sender `_sendDelta`). A suspended member gets 403
`{ok:false, error:"no-tenant-context"}` on both. `_send` retries any non-2xx that is not a CAS conflict, so the batch
stays queued and stuck. `_classifyDeltaResponse` treats a 4xx with a well-formed `ok:false` body as a definitive
rejection, so the delta is removed from the outbox and its callback gets the failure (which is the toast). Retry now
then lands only the batch. Not caused by the stuck-writes dialog or state persistence (PR #97 / S2a); those only made it
visible. Any 4xx on the delta produces the same batch-without-stock state, not just a suspended member.

**Also lost in that path:** the ActivityLog "Restocked" entry and the purchase `TransactionStore` record, because they
run inside the delta callback. That callback lives in memory (`Gateway._deltaCallbacks`), so even a delta that is only
retried and then succeeds after a relaunch lands on the server without them.

**Decision (Taher, 2026-09-30): make batch + stock delta ONE atomic operation** (`Gateway.recordOperation`, the C-3
atomic outbox), so both land or neither does. Documented only; nothing built. Rejected for now: (A) retrying deltas on
403, which fixes this one path but leaves the two writes independent and the callback loss unchanged.

**Leads for whoever builds it** (not verified, open questions):
- `functions/lib/operationLogic.js` has `OP_TYPES = ["completeOrder"]`; a `restock` opType needs server logic and a
  deterministic `opKey` (`OperationKeys.js` has the pattern) so a re-run is exactly-once. This also bears on the
  RestockDialog double-submit item (ASYNC-REENTRANCY-BUGS C-4).
- The batch id comes from `StockBatchStore.nextBatchId`, a network mint that can itself fail (`_queuePendingMint`). Decide
  whether the id is minted before the operation or by the server.
- The ActivityLog / purchase record should follow the operation's applied signal, not an in-memory callback, or the
  relaunch loss stays.
- Supplier resolution (`_resolveSupplierId`) stays a separate step before the operation; its failure handling is unchanged.
- Not checked: other places that pair `addBatch` with `recordDelta` (for example product create with opening stock) and
  may have the same shape.

**Design written 2026-10-16, refreshed 2026-10-26** (v2: ids minted inside the transaction, awaiting spec approval): `docs/superpowers/specs/2026-10-16-restock-atomic-operation-design.md`; test plan `docs/superpowers/test-plans/2026-10-16-restock-atomic-operation-test-plan.md`; standing `docs/superpowers/ATOMIC-OPERATIONS-STATUS.md`. Still NOT BUILT. #146 is merged; restock sends an explicit `receipt` movement. `mint` also delivers S2f-6.

**Until built:** to force a stuck write in device tests use a single-write action (edit a product name), not Restock.

---

## Async re-entrancy / double-submit bug class — tracked separately, severity-ranked

Found via the 2026-09-14 order-completion double-submit fix (PR #70): a whole *class* of bugs where
a fire-and-forget signal into an async `DataModel` orchestration function, with no busy state and
no re-entrancy guard, lets a repeated user action (double-tap, reopen-and-retry) run the same
mutation twice against stale local state. A full-codebase sweep (2026-09-15) found two more
Critical instances (`ConfirmReturnSheet`/`_tryAdjustOrder` exchanges, `NewOrderDialog` duplicate
order creation) and one Medium (`InviteMemberDialog`). Full trace, severity ranking, and the
checklist used to find them: `docs/superpowers/ASYNC-REENTRANCY-BUGS.md` — kept separate from this
file since it's one specific, well-defined pattern with its own severity structure, not a grab-bag
entry.

---

## Leave-workspace: self-leave rule staged but not deployed

**Status:** Update (2026-07-29) — the deploy this entry was blocked on has now happened.
`Gateway.mode` flipped to `"gateway"` (commit `649046d`), and Taher confirms Cloud Functions +
`firestore.rules` are deployed and working. Since `firestore.rules` ships as one unit, the
self-leave clause described below should now be live for free. **Not independently re-verified
in a session** (i.e. nobody has confirmed the leaver's member doc actually gets auto-removed
post-deploy) — treat as likely-resolved, not confirmed-resolved, until someone checks it on
live data.

**Original issue (2026-06-12), kept for context:** Re-login bug was fixed in code from the start
(`leaveCurrentTenant()` clears the tenant pointer on the leaver's own `users/{uid}` doc — a
self-write allowed even under the old rules). What was blocked on this deploy specifically: a
`firestore.rules` clause letting a member delete their OWN non-owner membership
(`tenants/{tid}/members/{uid}` where `uid == request.auth.uid`); before this deploy, that
self-delete was denied (403) and the leaver's member doc lingered as `status: active` (cosmetic
only — the owner could always remove the ghost member manually via Member Management).

---

## Order returns: cross-period temporal netting mismatch

When a completed order is returned/modified in a *different month* than the original sale, the
Analysis reports net the reversal in **different periods** depending on the surface:

- **Sold / Profit** are ledger-sourced (`TransactionStore` sale + return events). A return event is
  dated when the return happens, so Sold/Profit reduce the **return-month** bucket.
- **Revenue** is order-sourced (`OrdersStore.orders`, bucketed by `order.date`). `applyAdjustment`
  updates the order's lines/total but not `order.date`, so Revenue reduces the **original-sale-month**
  bucket retroactively.

Net effect for a sale in month A returned in month B: month A's Revenue drops while its Sold/Profit
stay full; month B shows the Sold/Profit reversal with no Revenue change. The "this year" hero and
all-time totals reconcile correctly; only narrower period buckets (and period-scoped exports) show
the split.

**Decision:** Accepted limitation for now (chosen during the returns/exchange brainstorm — the
"preserve consumption[] on adjusted lines" fix closed the by-supplier ₹0 bug; the temporal split was
explicitly logged here rather than re-sourcing Revenue from the ledger). Revisit when Revenue moves
to a ledger-sourced read (natural fit with the P0 immutable-ledger roadmap), at which point all three
surfaces would net in the same period.

**Related, 2026-08-20:** a second, different site of the same consumption-loss bug class was found
and fixed — `OrderDetailDialog._save()`'s plain metadata-edit path (customer/email/phone/status/
channel/staff, no line changes) was silently dropping `consumption[]` on every save to a completed
order, independent of the adjustment path referenced above. See SKILLS.md Skill 42 for the full
writeup.

---

## Delete: `Gateway._send` terminal-failure black hole applies to deletes too — RESOLVED 2026-10-13 (slices C, S1, S2a, S2b, S3 all merged)

`feature/product-order-delete-ui` (2026-08-30) added the missing row-level UI for the
already-implemented product/order delete logic. Tracing the full failure surface for that ticket
surfaced this: a delete is applied **optimistically** to local state the moment the user confirms,
before the network call resolves. `Gateway._send`'s non-conflict failure path
(`OutboxStore.markFailed()`) retries with backoff **indefinitely** — no terminal-vs-transient
classification, no signal back to any caller, ever. If a delete hits a persistent failure (bad
Firestore rules, a bug, a genuinely-terminal 403/5xx), the item is gone from the UI forever while
the server-side working doc — and the compliance `audit_log` entry — may still exist, silently
diverging from what the user believes happened.

**Not delete-specific** — this is the same latent infinite-retry bug already named as an
out-of-scope follow-up during the `fix/bulk-import-chunking-durable-status` work (chunked-batch
imports hit the identical `_send` code path). A real fix touches shared retry/classification logic
used by every mutation of every entity, not just deletes.

**Decision:** deferred again, same reasoning as the chunked-import branch's original deferral —
should ride together with (or immediately after) whatever session finally rewrites `_send`'s
retry/terminal-classification behavior, as one piece of work rather than two partial ones. Full
trace: `docs/superpowers/specs/2026-08-30-product-order-delete-ui.md`.

**Update 2026-09-19 (PR #75) — surfaced, not resolved.** The *silent* half is fixed: `Gateway` now counts
server-side failures per queued write in all three senders (`_send`, `_sendBatch`, `_sendDelta`) and, after
5, shows one toast and a persistent `GlassHeader` caption line until the write leaves the outbox (spec:
`docs/superpowers/specs/2026-09-19-gateway-stuck-write-indicator-design.md`). Taher chose surface-only over
drop + rollback, park, or server-side classification, so the *diverged* half remains: retry, backoff and
dropping are unchanged, local state still differs from the server while a write is stuck, and there is no
in-app Retry/Discard. Follow-ups, in the order they would pay off: (B) park a stuck write and offer
Retry/Discard, with Discard rolling back to the outbox item's `before`; (C) have `functions/index.js` map
Firestore error codes to distinct HTTP statuses (today every exception is `500 write-failed`) so the client
can classify precisely instead of counting.

**Update 2026-09-28 (part C landed, branch `fix/2026-09-28-gateway-write-error-classification`):** (C) is done, but
NOT as distinct statuses: the status stays 500 and the body `error` is `write-rejected` / `write-unavailable` /
`write-failed` (a 4xx would make the delta and operation senders drop the write, SKILLS Skill 74). The client labels
stuck writes the server rejected ("N change(s) rejected by the server. Still retrying."). Still open: (B) park +
Retry/Discard (Taher's Q2-Q4: re-pull on Discard, persisted parked flag, tappable caption -> dialog).

**Update 2026-10-13: RESOLVED.** Every slice is on `main`: C error classification (#93), S1 Retry now and S2a persisted stuck flag (#97), S2b park rejected writes (#106), S3 Discard + resync (#110; #109 was its design). A rejected write is parked and listed, never dropped; the user chooses Retry or Discard (re-pull from Firestore). A delete behind a parked write is refused up front (PR #119 D2/D3). Roadmap item 1 closed in `DELETE-FEATURE-ROADMAP.md`.

---

## Delete: staff delete has the identical missing-UI gap as products/orders had — RESOLVED 2026-09-21

Same root cause `feature/product-order-delete-ui` fixed for products and orders:
`StaffPage.qml` declares `signal deleteStaffClicked(string staffId)` and `Main.qml` already has a
confirm-dialog handler wired to it (`onDeleteStaffClicked` → `confirmDlg.ask(...)` →
`logic.deleteStaff(...)`) — but no visible element in the row template ever emitted it. Fixed
(`feat/2026-09-21-staff-delete-ui`) with the same trash-icon `Rectangle`+`MouseArea` idiom already
used in the orders row and `InventoryPage`.

`StaffStore._onMutationConflicted` also gained the `action` param and delete-specific toast wording
it was deliberately left without during the products/orders fix (it was unreachable from the UI
until this gap closed). Along the way, two adjacent findings: a client-side guard now blocks
deleting your own staff record (dormant until login provisioning ships, see the entry below), and
`recordMutation` gained a narrow server-side role check for staff/delete specifically (see "Delete:
recordMutation has no server-side role check for any entity/action" below — staff/delete is now the
one exception).

Design: `docs/superpowers/specs/2026-09-21-staff-delete-ui-design.md`.

### Follow-up found on-device, fixed on the same branch (2026-09-25): a deleted staff member's name vanished from history

Taher's on-device pass of PR #80 found what the "resolved" note above missed: orders and sale events keep only
a `staffId`, and every display path re-looked it up in the live roster. After a delete, the order detail
showed "Sold by (none)", the exported Orders sheet had a blank Staff column, and Sales Analysis showed a bare
"(removed)". Worse, `OrderDetailDialog`'s picker only offered *active* staff, so opening and saving such an
order **silently cleared `staffId`** (same for staff on leave / suspended), and re-adding a staff member with
the same name made the old order read as the new person's. The test plan's original case 8 had asserted the
blank/"(removed)" outcome was fine — an assumption from reading code, never exercised; corrected.

Fix: a `removed_staff` tombstone `{staffId, name, removedAt}` written through the Gateway when a staff
record is deleted, one resolver (`StaffStore.displayName` → `Name (removed)`) for the picker, export and
analysis, `nextStaffId` refuses a tombstoned id, and the picker keeps the order's current attribution
selectable. See test plan section 5 and Skill 70. **Still open:** orders attributed to a member deleted
*before* this fix have no tombstone (test data only — there was no delete UI before PR #80); a tombstone
freezes the name at deletion time; a low-priority follow-up would be to also stamp `staffName` on
orders/events at write time (the same schema-level change DELETE-FEATURE-ROADMAP item 3 describes for
products) if history must survive without the tombstone collection.

---

## Security: `recordMutation` has no server-side role check for any entity/action except staff/delete

Found while closing the staff-delete gap above (2026-09-21). `functions/index.js`'s `recordMutation`
derives `actorRole` from the caller's own tenant membership doc for the audit trail, but never uses
it to authorize the mutation itself — only `provisionMember` checks role
(`canAssignRole`/`role-not-allowed`). Every `DataModel.on*` role guard (`onDeleteOrder`,
`onDeleteProduct`, `onAdjustOrder`, etc.) is client-side only; a signed-in tenant member with a valid
ID token can call the gateway directly and bypass every one of them. Confirmed by a passing test:
`functions/test/index.handlers.test.js`'s "an ORDER delete by a non-owner/admin is unaffected" case
returns 200 for a `manager` role, by design of the current (unfixed) behavior.

Staff delete got a narrow, targeted fix (2026-09-21) because it carries real security weight — it
can cascade-revoke a teammate's Firebase Auth login via `AuthService.cleanupStaffAuthDocs`. Every
other entity/action is unfixed.

**Update 2026-10-25:** becomes exploitable the day non-owner login ships (`Gateway.provisioningAvailable` flip). Planned as slice L2 of `specs/2026-10-25-multi-role-login-design.md` (D3), a hard prerequisite for real staff accounts on prod.

**Decision:** not built — a general authorization matrix (deriving the allowed actions per role,
server-side, for every entity) is a bigger design than any single delete-UI ticket should absorb
piecemeal; each narrow fix duplicates logic that belongs in one place. Needs its own session:
probably a shared `authorize(ctx.role, entity, action)` check called once per handler, sourced from
the same role/action rules `DataModel.qml`'s guards already encode client-side, so the two stay in
sync by construction rather than by two people remembering to update both.

**Update 2026-09-30 (photos design session):** the two product-photo endpoints (`uploadProductPhoto`,
`deleteProductPhoto`) get a narrow owner/admin gate, mirroring `AuthStore.canManageInventory`. This is partial
hardening only: a staff token can still edit or delete the product itself through `recordMutation`. When the general
`authorize(ctx.role, entity, action)` check above is built, replace the photo gate with it instead of keeping two copies.

---

## Delete: product delete doesn't clean up stock batches or the product photo — RESOLVED 2026-09-02

`InventoryStore.deleteProduct()` splices the product from the local array and routes the delete
through `Gateway.recordMutation`, but does **not** clean up that product's `StockBatchStore`
entries or call `StorageService.deleteProductPhoto()`. Both become orphaned after a product delete
— a stock batch pointing at a productId that no longer resolves to anything, and an unreferenced
image left in Firebase Storage.

**Original decision:** not touched by `feature/product-order-delete-ui` — this changes the blast
radius of what "delete a product" actually does (cascading deletes across two more subsystems)
and deserves its own review, not a drive-by inside a UI ticket that was scoped to "add the
missing button."

**Resolved.** Three candidate designs (do-nothing, centralize-the-read-filter, cascade-delete-
with-audit) were compared via `superpowers:brainstorming` + `ponytail:ponytail-audit` on three
throwaway branches (deleted after the decision — see
`docs/superpowers/specs/2026-09-02-cleanup-batches-photo-on-product-delete.md` for the full
comparison and the final, decided design). Cascade-delete was chosen. `deleteProduct()` now
removes every batch for the deleted product (audit-preserved via
`Gateway.recordMutation("stock_batch", ..., "delete", ...)`, mirroring the product's own delete)
and calls `StorageService.deleteProductPhoto()`, guarded in a `try/catch` since that call falls
through to a native singleton unavailable outside the real compiled app — same failure class as
the `logic`/`dispatcher` bug (Skill 58), guarded against directly this time rather than found the
hard way. The shared `InventoryStore._activeBatches()` filter (from the comparison's middle
tier) was implemented alongside it as a defensive backstop, replacing the four duplicated inline
guards added while fixing the two Sales Analysis bugs above. Full test plan:
`docs/superpowers/test-plans/2026-09-02-batch-cleanup-on-delete-test-plan.md`.

**Still open, not decided**: backfill for batches already orphaned by deletes that happened
before this shipped, and final confirm-dialog copy — both flagged in the spec doc, not blocking.

---

## CI ran `feature/product-order-delete-ui`'s tests — one real bug found and fixed, two tests reclassified

Update, 2026-09-01, to the entry that used to be here: this session flagged that qmltestrunner
*can* run (Skill 54) and recommended actually running this branch's new tests before merge.
That happened — real CI run, real `results.xml` — and it was worth doing:

**Real bug found and fixed:** all 9 `DataModel_deleteGuards` tests failed with
`ReferenceError: logic is not defined`, thrown from inside `DataModel.qml`'s own dispatcher
Connections block (`onDeleteOrder`, `onDeleteProduct`, and by the same pattern every other
handler in that block — `onAddOrder`, `onAdjustOrder`, `onUpdateStaff`, `onDeleteStaff`, etc.,
34 call sites total). `logic` was never declared anywhere in that file; the correctly-wired
property is `dispatcher` (`property alias dispatcher: _logicBus.target`, set from `Main.qml`'s
`DataModel { dispatcher: logic }`). This is **pre-existing on `main`**, not introduced by this
branch — `DataModel.qml` isn't part of this branch's diff. It went uncaught because no test had
ever exercised these handlers via a real signal dispatch before this branch's tests did; every
prior test either called a deeper private function directly (bypassing the buggy line, like the
existing `_tryAdjustOrder` precedent) or didn't touch this file at all.

**What this means beyond the test failure:** because the guard-refusal lines throw *before*
emitting anything, a blocked delete (wrong role, open-order reference, completed-order status)
was very likely failing **silently** in the real running app too — no crash, no error modal,
nothing visible, just a console `ReferenceError` nobody sees on a device. This directly
contradicts what this document's spec doc and test plan claimed about the permission/business-
rule error path being "already fully handled, verified" — that verification was a static code
trace, and a trace reading `logic.errorOccurred(...)` has no way to notice `logic` doesn't
resolve. Fixed: all 34 real call sites renamed `logic.` → `dispatcher.` in
`qml/model/DataModel.qml`.

**Two tests reclassified, not fixed as tests:** `tst_InventoryPage_deleteButton.qml` and
`tst_OrdersPage_deleteButton.qml` failed to *compile* — `InventoryPage.qml` → `GlassHeader` →
`Constants.qml` → `import Felgo`, and `.github/workflows/checks.yml`'s "QML Tests" job installs
plain Qt 6.8 only, confirmed by reading the workflow file rather than guessing. No full-Page QML
test can compile under that job, for any page, ever — not something fixable by editing the test.
Moved to `test/felgo-dependent/` (no CI job scans it; see that directory's README) rather than
deleted or left silently failing.

**Decision:** both closed out this session — bug fixed, tests relocated with their content
intact for manual runs on a Felgo-equipped machine. Full detail:
`docs/superpowers/test-plans/2026-08-30-product-order-delete-ui-test-plan.md`.

---

## Housekeeping: a memory-recorded active branch doesn't exist on the remote

Noticed, not chased down: prior-session memory records `fix/chunked-batch-import-over-200-rows` as
an active branch. It isn't on `origin` — the closest match by name and apparent scope is
`fix/bulk-import-chunking-durable-status`. Worth Taher confirming which one is actually current;
unrelated to `feature/product-order-delete-ui`, not investigated further here.


## Delete: Sales Analysis "Potential profit" went negative, "Inventory Value" didn't move at all — both fixed. Five other tabs' breakdown labels — RESOLVED 2026-09-26

Bug report (2026-09-02): after deleting a product, a value in Sales Analysis wasn't updating
correctly. Followed `superpowers:systematic-debugging` — traced all 6 `SalesPage.qml` view
modes (Value, Purchased, Current, Revenue, Sold, Profit×2 sub-modes) rather than guessing at
the one tab mentioned, since the report asked for exactly that.

**Root cause, confirmed and fixed**: `InventoryStore.deleteProduct()` doesn't clean up that
product's `StockBatchStore` entries (already documented above, deliberately deferred). The
orphaned batch then gets walked by both `InventoryStore.potentialProfitByDimension()` (feeds the
xlsx export's Potential section) and `SalesPage.qml`'s on-screen "Potential" tab, which duplicates
that walk inline rather than calling the store function. Both priced the batch's revenue at 0
(`getById(productId)` returns nothing) while still charging its real `cogs` — a phantom loss that
dragged the "Potential profit on open stock" hero total down by the deleted product's full COGS,
for stock that, from the user's perspective, no longer exists.

**Fixed**: both places now skip a batch entirely once its product no longer resolves, instead of
pricing it at 0. Failing test written first (`tests/tst_InventoryStore_potentialProfitOrphanedBatch.qml`,
4 cases) against the store function — same import tier as `tst_InventoryStore_mutationConflicted.qml`,
which passed on a real CI run this session, so no reason to expect this one can't. The
`SalesPage.qml` mirror isn't independently tested (Felgo page, can't run in this CI job) — verified
by code symmetry with the tested fix instead, same discipline as the rest of this session.

**Follow-up report, same session (2026-09-02): "Inventory Value" tab wasn't affected by a delete
at all — not the total, not any chart.** Confirmed and fixed. Same upstream root cause (orphaned
`StockBatchStore` entries), different symptom: `totalValue()`, `valueByProduct()`, and
`valueBySupplier()` never called `getById()` at all — they only need `qtyRemaining × unitCost`
from the batch's own stamped fields, no live product required, so a deleted product's remaining
stock kept counting in full, forever, with zero visible effect. `valueByCategory()` did call
`getById()`, but only to pick the category label (falling back to "(uncategorised)") — it still
included the value either way, never excluded it. Fixed all four with the same defensive skip:
exclude a batch entirely once `getById(productId)` returns nothing. This also makes the Value tab
consistent with "Current," which already excludes a deleted product's stock (it walks
`InventoryStore.products` directly) — before this fix the two tabs disagreed with each other about
whether a deleted product's stock still existed. `SalesPage.qml`'s filtered `_valueMaps()` walk had
the identical unguarded pattern and got the same fix; the unfiltered path already delegates to the
now-fixed store functions. Failing test first: `tests/tst_InventoryStore_valueOrphanedBatch.qml`
(5 cases). Note: `totalValue()` itself currently has no live caller anywhere in the QML codebase
(checked) — fixed anyway since it's part of the same function group and is exercised by the new
test, but the actual user-visible path is the `_valueMaps` → `valueByProduct/valueBySupplier/
valueByCategory` chain.

**A bigger question this raised — answered 2026-09-02**: should deleting a product with
remaining stock (`qtyRemaining > 0` in any batch) even be allowed in the first place? Answered:
yes, allowed, with a warning — see the resolved entry above. `deleteProduct()` now shows the
remaining quantity and value in the confirm dialog and cascades the delete through the stock
batches rather than leaving them orphaned. Blocking the delete outright was considered and
rejected — there's no existing way to write off a batch's quantity to zero otherwise, which would
have trapped a user wanting to remove a discontinued or mis-entered product.

**Reconsidered again, 2026-09-14, on-device review**: proposed blocking delete until *every*
transaction referencing the product has been "reverted." Re-examined rather than implemented:
this doesn't actually solve the trapped-user problem it's aimed at, for two reasons. First,
there's no way to revert a *purchase* (a received batch) at all — `StockBatchStore` has no
"return to supplier" or remove-a-batch function — so this would make delete permanently
impossible for any product that was ever restocked, which is most of them. Second, reverting a
*sale* (reopening or reversing a completed order) increases remaining stock — it undoes the
consumption — it doesn't provide any path to reduce stock to zero. A product with genuinely
excess or unsellable stock would never become deletable under this rule, recreating the exact
problem blocking delete outright was rejected for the first time around. The actual fix for the
underlying concern — dangling references surviving a delete — is what shipped this same day: see
the entry below, which found and fixed a concrete instance of exactly that risk in the order-
reversal path, using the same "guard every consumer, don't block the action" approach rather than
restricting when delete is allowed.

**Second finding, audited but explicitly not fixed here — different, bigger root cause**: the
other five tabs (Value, Purchased, Revenue, Sold, Profit's Realised sub-mode) keep correct
*totals* after a delete — those walk the immutable event/batch ledger directly, no live-product
dependency for the number itself. But their **by-category** breakdown silently reclassifies a
deleted product's historical contribution into an "(uncategorised)" bucket, and their **by-name**
breakdown shows the raw `productId` instead of the product's name, because both resolve
category/name via a live lookup (`InventoryStore.getById`/`.products`) rather than data stamped on
the transaction record at the time of the sale/purchase. This is correct-by-design for the
"Current" tab (a live stock snapshot — a deleted product correctly vanishing from it is not a
bug) but wrong for anything meant to be permanent history. Real fix would mean stamping
category/name onto each transaction/consumption record at creation time — a schema-level change
across every write path that creates one, not a one-line defensive check, and a different root
cause from what's fixed above. Not attempted this pass — flagging it here rather than bundling a
second, much larger fix into the same change (Iron Law: one fix at a time).

**Decision**: fixed the total-corrupting bug (Potential profit). Documented, not fixed, the
breakdown-mislabeling issue across the other five tabs — worth its own dedicated design pass.

**Follow-up, RESOLVED 2026-09-26 (`fix/2026-09-26-sales-analysis-deleted-product-labels`)**: the
"schema-level change" framing above turned out to only be half true once traced to source.
`productName` was already stamped on every `TransactionStore` entry at creation time — the by-name
half was a small, contained **read-side** fix (`BreakdownMath._productNameKey` /
`SalesPage._namedProductMap` re-derived the name live instead of using what was already on the
entry). `category` genuinely was never stamped anywhere — that half needed the write-path change
as originally scoped: `recordPurchase` / `recordCreated` / `recordSaleFromOrder` now stamp
`category` at time-of-transaction; `recordReturn` / `recordPriceAdjust` reuse the *original sale's*
stamped category via a new `_stampedCategoryFor()` lookup, since the product referenced by a return
may already be deleted by return time. Read side (`BreakdownMath`/`RealisedMath`) now prefers the
stamped value **only** when the live product no longer exists — a still-existing, recategorized
product's history keeps showing its current category, unchanged. A real, pre-merge bug in this fix
itself is worth recording: the first pass got the precedence backwards for `RealisedMath` (used
`e.category || categoryOf(...)`, which let a stale stamp override a still-live product's *current*
category) — caught by the Node parity suite's `bydimension_category_live_product_wins_over_stale_stamp`
test actually failing (real `node --test` run, not a trace), fixed with a `_resolvedCategory()`
helper that checks live-product-existence first. See
`docs/superpowers/specs/2026-09-26-sales-analysis-deleted-product-labels-design.md` for full detail.
Also applied to the server-side parity port (`functions/lib/breakdownMath.js` / `realisedMath.js`),
which had the identical bug and is a live Cloud Function (`computeAnalysis`) reading the same
Firestore collections — would otherwise have kept mislabeling server-generated reports/exports
after the client-side fix shipped.

**Two adjacent, related findings — audited, deliberately not fixed here (Iron Law: one fix at a
time)**:
1. The category **filter** dropdown (`RealisedMath._passesScope`'s `scope.category` matching) is a
   separate mechanism from the breakdown **label** fixed above and stays live-only. A deleted
   product can no longer be chosen in the filter dropdown in the first place, so this doesn't
   reproduce the mislabeling bug — but if a *still-live* product is filtered by category while a
   *different, now-deleted* product's history should logically also match, that history is silently
   excluded from the filtered total. Low severity, no user report against it.
2. An order-wide price adjustment (no single `line.productId`) spreads its delta across every
   product in the order via `OrderMath.spreadOrderDelta(..., categoryOf)`, which is inherently
   per-split-product and doesn't have a single value to stamp — genuinely deleted-product entries
   from that path still resolve category live and can still show "(uncategorised)". Narrow: only
   affects an order-wide (not per-line) adjustment touching an already-deleted product.

## Delete: cascade-deleting stock batches created a NEW dangling-reference path — found on-device review, fixed

Found during Taher's on-device review of the Tier C cascade-delete PR (2026-09-14), not by a test
— a real regression introduced by that same PR's own fix.

**The chain**: `deleteProduct()`'s cascade (see the entry above) correctly removes every batch for
a deleted product. But `StockBatchStore.restoreFifo`/`topUpOldest` — called from **11 places** in
`DataModel.qml` whenever a completed order gets reopened, reversed, or adjusted (a return or
exchange with restock, for instance) — fall through to synthesizing a brand-new
`"Adjustment (drift repair)"` batch at `unitCost: 0` when no batch exists for the productId
anymore. That fallback is correct for genuine drift on a product that still exists (its original,
intended purpose). It's wrong once the product has been deleted: it resurrects exactly the
orphaned-batch problem the cascade was built to prevent, except now with the wrong (zero) cost
basis, for a product a user explicitly removed. Concretely: sell 1 of 5 units via a completed
order, delete the product (batch correctly cascades away), later process a return/exchange or
reopen that order — a phantom batch reappears for a product that no longer exists in the catalog.

**Fixed**: two shared wrappers in `DataModel.qml` (`_restoreFifoSafe`, `_topUpOldestSafe`) check
`InventoryStore.getById(productId)` first and skip the call entirely — rather than letting it fall
through to the synthesize-a-batch path — when the product no longer exists. All 11 call sites
route through these instead of calling `StockBatchStore` directly, rather than guarding each one
individually (same "one place to get it right" reasoning as `_activeBatches()`). Test:
`tests/tst_DataModel_restoreFifoSafeGuards.qml` — only the skip path is independently testable;
the "product still exists, delegates through normally" path chains into a real network round-trip
to mint a batch id, same untestable-without-mock-HTTP territory as the rest of this session's
`Gateway`-adjacent tests.

**Worth naming as a pattern, not just this one instance**: this is the second time a fix aimed at
one symptom (orphaned batches breaking Sales Analysis) needed tracing into a completely different,
non-obvious corner of the codebase (order reversal/adjustment) to find where the SAME underlying
resource (a deleted product's batch data) gets touched again. A change that looks contained to
"what happens at delete time" can have consumers anywhere a productId outlives the product record
— reversal flows, exports, reports, anything that persists a productId and looks it up later.
Worth a deliberate sweep for other such consumers before considering this fully closed, not
assumed complete after one round.

## Delete: batch stays in Firestore after product delete — CAS-check failure, pre-existing bug found via on-device repro

Reported on-device, exactly reproducible: create a product with stock 10, sell 1 via a
completed order (batch now `qtyRemaining: 9`), delete the product — product disappears, batch
stays in Firestore at `qtyRemaining: 9`, confirmed directly in the Firestore console.

**Root cause, pre-existing, not introduced by the cascade-delete feature**: `StockBatchStore`'s
`consumeFifo`/`restoreFifo`/`topUpOldest` success handlers stamped a fresh, client-generated
`updatedAt: new Date().toISOString()` onto the local batch cache after every successful
`Gateway.recordDelta` call. Server-side, `applyDelta` never touches `updatedAt` at all — only the
delta's target field. So the local cache's `updatedAt` diverges from Firestore's actual stored
value the moment any batch is first consumed against, restored, or topped up, and stays diverged
forever. The cascade-delete feature was the first thing to ever send that locally-cached batch as
a CAS `before` for a delete — the server's `_deepEqual(current, before)` check fails on that one
field, the delete gets silently rejected as a 409 conflict (conflicts are never retried), and
`StockBatchStore._onMutationConflicted` quietly restores the batch to the local array with no
toast (by design) — invisible unless someone checks Firestore directly, exactly what happened
here. Full trace and the general lesson: SKILLS.md Skill 60.

**Fixed**: removed the synthetic `updatedAt` bump from all three success handlers — the field now
correctly stays whatever it was, matching what the server's delta-apply path actually does.

**Not independently unit tested** — verifying it needs a real `Gateway.recordDelta` network
round-trip to fire the success callback, same untestable-without-mock-HTTP territory as every
other Gateway-adjacent path this session. Verified by exact code trace instead; on-device
re-test of the original repro is the real confirmation, recommended before considering this
closed.

## Delete: reversal/reopen silently skipping stock restoration needed to be visible, not just safe

Follow-up report, on-device (2026-09-15): the Skill 60 fix (batch actually gets deleted now) was
confirmed working. But testing the *other* direction — reopening a completed order back to
pending, or reducing its quantities, when the product it referenced has since been deleted —
looked wrong: "it just vanishes... there's no product or batch to handle the return or revert of
status." That's `_restoreFifoSafe`/`_topUpOldestSafe` (see the entry above) doing exactly what
they were built to do — correctly refusing to resurrect a phantom batch — but doing it with only
a `console.warn`, invisible to whoever's actually processing the reversal. The order's own
status/quantity change still completes; the stock side of it silently becomes a no-op with no
indication why.

**Fixed**: both wrappers now also emit a new `Logic.stockRestorationSkipped(productId)` signal
(via `dispatcher.stockRestorationSkipped(...)`, the correct property post-Skill-58), which
`Main.qml` turns into a Toast — "Stock wasn't restored — a product on this order was deleted and
no longer exists." The reversal/reopen still completes either way (blocking it was already
considered and rejected, see the entry further above); this only makes the consequence visible
instead of silent. Test: `tests/tst_DataModel_restoreFifoSafeGuards.qml`, extended with 2 cases
verifying the signal fires with the right productId, using `SignalSpy` on the real `Logic`
signal — not a repeat of the `Gateway.recordMutation` monkey-patch mistake from earlier.

## Delete: the Activity feed never showed a delete happening at all

Reported same review pass: `product_added`/`product_updated`/`product_restocked`/`staff_added`/
`staff_updated` all call `ActivityLog.record(...)`; none of the three delete functions
(`InventoryStore.deleteProduct`, `OrdersStore.deleteOrder`, `StaffStore.deleteStaff`) ever did.
Deleting something left zero trace in the one place this app already shows a history of what
happened.

**Fixed**: added the same `ActivityLog.record(...)` call already used by every other mutation in
each of those three functions (`"product_deleted"`, `"order_deleted"`, `"staff_deleted"`), plus
matching icon/gradient entries in `ActivityPage.qml` for the three new kinds — reusing the
`"delete"` icon name, which already existed in `Constants.colorIconSet` for exactly this kind of
history-feed entry (the same lookup this session avoided for the row-level delete *buttons*,
which needed a different, tintable icon instead — see the `feature/product-order-delete-ui`
work). Test: `tests/tst_ActivityLog_deleteEntries.qml` (4 cases) — `ActivityLog.record`'s local
`entries` update is synchronous, only the Firestore push is fire-and-forget, so this one is
cleanly and fully testable, unlike most of this session's Gateway-adjacent fixes.

## Delete: pushing the stock-restoration-visibility fix broke a pre-existing, unrelated test on CI

The `Logic.stockRestorationSkipped` fix (entry above) shipped a bare
`dispatcher.stockRestorationSkipped(productId)` call inside `_restoreFifoSafe`/`_topUpOldestSafe`.
Real CI run: `tst_OrderMetadataEditPreservesConsumption.qml` failed with `Property
'stockRestorationSkipped' of object DataModel... is not a function`. That test (and 3 others —
`tst_DataModel_discountEditTax.qml`, `tst_DataModel_completeOrderReentrancy.qml`,
`tst_DataModel_adjustOrderSyncGuard.qml`) instantiate `DataModel { id: dm }` with no `dispatcher`
set at all. QML's `Connections` defaults `target` to its parent when unset — so `dispatcher`
there silently resolves to the `DataModel` instance itself, which has no such function. Real
production code is unaffected; `Main.qml` always wires a real `Logic` instance as `dispatcher`.

**Fixed**: guarded the call with `if (dispatcher && typeof dispatcher.stockRestorationSkipped ===
"function")` in both wrappers, rather than touching any of the 4 unrelated pre-existing test
files. New regression test added to `tests/tst_DataModel_restoreFifoSafeGuards.qml` reproducing
the exact no-dispatcher setup.

---

## Photos PH3: accepted limits of the server cascade — BUILT 2026-10-03, PH3b merged and deployed (Taher 2026-10-12), PH4 client BUILT 2026-10-06 (items 1, 4, 5; item 2 dropped, `Qt.uuid` missing; see the photos design)

Built: owner/admin gate on both photo endpoints (the narrow gate from the 2026-09-30 update above), `pending_cleanup`
marker written in the product-delete transaction, post-commit prefix sweep, F3 upload preflight (no orphan objects on
404/409), strict id whitelist. Design: `specs/2026-09-30-photos-s3-s4-design.md`. Accepted, on purpose:

1. **F5 (strict CAS includes `photoIds`).** An edit whose `before.photoIds` is stale (a photo was confirmed on the
   server between edit and drain) gets 409 and the user's edit is parked. Pinned by F37-F39. Relaxing it needs the
   server to preserve `photoIds` itself; not done.
2. **Residual upload race.** A product deleted between the F3 preflight read and the Storage write can leave one orphan
   object pair (the transaction then returns 404). Pinned by F10. The marker sweep does not catch it (the marker was
   written before the upload). PH3b's scheduled sweeper is the intended fix.
3. **Failed sweep is only retried by PH3b.** Until the scheduled function is DEPLOYED (built 2026-10-05, see "PH3b scheduled sweeper: accepted limits"), a sweep that fails (Storage outage)
   leaves the marker with `attempts` and `lastError` and nothing re-drains it.
4. **Batch/ops reject inventory deletes** (400 `cascade-delete-not-allowed`, whole request, zero writes): they cannot
   write the marker without breaking their write-ceiling arithmetic. No client sends one today (bulk import is
   create-only). Revisit when an atomic product delete is built.
5. **Existing e2e `test_upload_rejects_a_productId_containing_a_path_traversal_slash`** still expects `invalid-request`;
   the whitelist did not change that error code.
6. **E2E helper vacuity (found 2026-10-03, PR #113 CI).** `E2EHelpers.pollEmulatorDoc` starts with `latest = null`, so a
   `d === null` ("doc is absent") predicate passed on the first tick, before any response arrived. It hid a real failure:
   the cascade test deleted from a client cache with no `photoIds` (photos were uploaded by direct POST), the server
   returned 409 and the Gateway dropped the delete as stale (same family as item 1). Fixed for the photos tests via the new
   optional `requireResponse` argument (absence checks must pass `true`). **Still vacuous, deliberately not touched in this
   PR:** `tst_InventoryE2E.qml` (the product-delete check, ~line 262) and `tst_BulkImportChunkingE2E.qml` (~line 154). Making
   `requireResponse` the default would make them honest but could turn them red; do it as its own small PR.

---

## Product delete is destroy-before-ack (found 2026-10-04, PR #113 device test) — FIXED: photos (PR #113 branch), batches (BC1 #118 server + BC2 #119 client), Activity and queued photos (BC2, ack-gated)

**Symptom:** device A uploads a photo while device B deletes the product (9 photos). Result: product still listed, 3 photos shown,
4 objects in Storage, Activity says deleted, batches gone.

**Root cause:** `InventoryStore.deleteProduct` starts irreversible side effects without waiting for the server's answer to the
product delete. A's upload changes `photoIds`, B's CAS `before` is stale, the delete 409s and the product survives (the
`_onMutationConflicted` restore is the "reappeared"). Meanwhile B had already sent one `deleteProductPhoto` per cached photo
(PH4 item 3 of the design, not yet built in PH3-only PR #113), which removed ids and objects from the surviving product. The
server upload path is NOT at fault: it 404s on a missing product.

**Fixed (branch `fix/2026-10-04-pr113-upload-delete-race`):** removed the client photo loop; photos are removed only by the server
sweep after a committed delete. Pinned by e2e `test_stale_delete_409_keeps_the_product_and_every_photo`.

**BC1 (server) implemented 2026-10-05 (branch `feat/2026-10-05-bc1-server-batch-sweep`, not yet deployed):** after a committed
product delete the server now also removes the product's `stock_batches` (queried server side by `productId`, chunks of 100,
one `cascade~{productId}~{batchId}` audit entry per batch) before it sweeps the Storage prefix, driven by the same
`pending_cleanup` marker. The marker now carries `actorUid`/`actorRole`/`requestId`. `recordMutation` gained an owner/admin gate
on `inventory` delete (403 `role-not-allowed`). Items 1-3 below stay open until BC2 (client) lands AND BC1 is deployed.
**PH3b review 2026-10-05 (design only, nothing changed in code):** `index.js` `updateMarker` uses `set(patch, {merge:true})`, which re-creates a marker another sweeper just deleted as a partial doc. Dormant today (one sweeper); it becomes real the moment PH3b runs beside the handler, so the PH3b slice S-B fixes it with `update()`. Do not deploy a scheduler without that fix.
**PH3b second review 2026-10-05 (PR #125):** (R1, fixed in design) a single unordered `limit(500)` read would let parked markers starve new ones; now paged (`PAGE_SIZE` 200 x `MAX_PAGES` 10). (R2) PRODUCTION BLOCKER: the Cloud Monitoring alert on `PH3B_ALERT` logs must exist and pass test DV-9 before any production data (runbook `specs/2026-10-05-ph3b-alert-runbook.md`). Alerts reach email / Google Cloud console mobile app, not the Karobar app.
**New limits created by BC1:** (a) a failed batch sweep leaves the marker and WAITS for PH3b (no replay re-sweep, Q-BC-9 = no);
batches are money data, so PH3b must not silently abandon a capped marker. (b) Until BC2 ships, an old client still sends its own
`stock_batch` deletes; they answer 409 `current: null` after the sweep (harmless, no toast). (c) A direct token call by
manager/staff to delete a product now gets 403 (the UI never sends it). (d) PR #118 review C1: the `cascade~` audit-id prefix is reserved (400 `invalid-request-id`); `recordMutation` / `recordDelta` still do NOT validate the rest of `requestId` / `entityId` (no `/` or length check, unlike `operationLogic.isSafeDocId`): pre-existing, flagged here, fix on its own branch.

**Status 2026-10-13: items 1-3 CLOSED by BC2 (#119, merged).** `InventoryStore.deleteProduct` sends only the product delete; the server sweeps batches and photos after the commit, and the Activity entry and queued-photo purge wait for the ack (`_onMutationApplied`); a 409 or a discarded parked delete resyncs. Item 4 stays accepted. The text below is the original problem list.

**Original list (items 1-3 closed with BC2):**
1. Batch deletes are sent before the product delete is acked -> after a 409 the product has no stock batches. Options: (a) gate
   batch deletes on a Gateway "applied" signal (new ack plumbing, per-mutation); (b) one atomic `recordOperation` for product +
   batches (the delete roadmap item, larger, also removes the `photoIds` CAS problem); (c) accept for dev. (b) is correct, (a) is a patch.
2. `ActivityLog.record("product_deleted")` is written locally at click time even when the delete is rejected.
3. `PhotoQueue.discard` of this device's queued photos runs before the ack: a rejected delete loses the user's pending photos.
4. A delete 409s on any concurrent `photoIds` change (F5 family); the user retries after the restored row appears.

## PR #118 device test (2026-10-04): four observations. Root causes from CODE READ, not reproduced on a device

**Setup:** add a product with a description over 1 MiB; edit it; wait 3 min; restock it; delete it.

1. **Edit of a >1 MiB description is rejected 3 min later and the glass header shows the rejected list.** Not a new bug: the client has no size cap on `description` (nor on any text field) and the server write is refused (Firestore documents are capped at about 1 MiB; exact status/response UNVERIFIED), so the write is parked as a server rejection (S2b) and listed. Open: decision D1 (cap length client-side and server-side).
2. **Restock confirm: dialog never closes, Confirm and Cancel dead, other fields still editable.** `RestockDialog.onPrimaryClicked` sets `busy = true` and clears it only in the callback of `InventoryStore.restock` -> `Gateway.recordDelta`. The parked edit from (1) HOLDS the key `inventory/{productId}` (`OutboxStore.dueItems`: a parked item claims its keys; later writes for the same record wait behind it), so the restock delta is never due, its callback never fires, `busy` stays true. Meanwhile `StockBatchStore.addBatch` runs in parallel on a different key and DOES land: **a batch exists but the product's stock was never incremented** (stock vs batch ledger drift). Open: decision D2.
3. **Delete while the edit is parked: batches deleted, product and rejected list intact.** Same held key: the product delete waits behind the parked edit and is never sent, while the per-batch `stock_batch` deletes (other keys) go out at once. This is exactly the destroy-before-ack bug; BC2 (this branch) stops sending batch deletes, so nothing is destroyed on the server any more. New consequence (decision D3): the product vanishes from the local list while its delete sits behind the parked write; if the user then discards the parked edit, the delete goes out with the stale local `before` (which still contains the rejected edit) and answers 409, so the product returns (with its batches, after the resync) and the user must delete again.
4. **Rejected list stays after the delete.** By design: a parked write is released only by Retry or Discard (S2b/S3), and a later delete of the same record does not touch it.

**Status (updated 2026-10-04, PR #119):** (3) fixed in the batch part by BC2 (BC1 deployed per Taher). (1) **accepted as is** (D1: no size cap in the app). (2) and (3-consequence) **fixed by refusing up front** (D2, D3, commit `2362d9d`): restock and delete show "Fix or discard the stuck change for this product first" while the product has a parked write, and write nothing. **Order completion (2026-10-04, PR #121, decision B):** `_tryCompleteOrder` now refuses up front when a line's product has a parked write (same message; order stays `pending`; nothing consumed or queued). Cause (code read, repro = red-by-design E2E in `tst_OrdersE2E.qml`): the parked item claims `inventory/<id>` in `OutboxStore.dueItems`, so `deductStock`'s delta never sends, its callback never fires, `_completingOrderIds` stays set and FIFO batches drift from `product.stock`. Cost accepted by Taher: a counter sale is blocked until the parked edit is Retried or Discarded (advice was to bypass). **Still open (same hang, UNVERIFIED, not guarded):** `_tryAdjustOrder` (returns/exchanges: `deductStock`, `creditStockNoBatch`), `completeImportedOrder`, and the `creditStockNoBatch` failure-path credit inside `_afterAllDeltas`. A product with a parked write cannot be restocked, deleted or sold until the user Retries or Discards it (intended).


## Unsynced product edit (PR #121 follow-up, 2026-10-05)
- **Fixed in `feat/2026-10-05-unsynced-edit-ledger` (CI unverified):** a product edit's `field_change` / `stock_adjustment` rows and its Activity entry no longer register when the server rejects the edit; a sale is refused while the product has any queued edit.
- **S4 done in PR #122 (CI unverified):** server reads overlay queued AND parked edits (changed fields only) and the product card / edit dialog show a "Not synced" / "Rejected" badge. A queued CREATE is not injected into a read after a relaunch (the product is missing from the list until the create syncs): roadmap.
- **Open (roadmap, decision Q3):** `created`, `purchase`, `photo_change`, `sale`, `return`, `price_adjust` ledger rows still register before their parent write is acked (same bug as device observation 1). Needs `recordEdit` + `dependsOn` per call site.
- **Open:** Activity `product_updated` for an edit is in-memory until the ack; an app death between edit and ack drops the entry (the ledger rows survive).
- **Fixed in PR #122 (CI unverified):** a product doc over 1 MiB (`DocLimits`, estimate with a 4 KiB reserve) is refused before anything is queued; the dialogs pre-check. Gap: bulk import (`ImportPreviewDialog`, `recordMutations`) has no size check; an oversize row is still rejected by the server and removed by `_onBatchMutationFailedPermanently`.
- **Verified by code read (PR #122):** every send path (single, batch, delta, operation) ends in `Gateway._reschedule()` after a conflict or permanent drop, so `pruneOrphans` runs. Not run.
- **Open (found in PR #121 final sweep, 2026-10-05):** (a) the sale guard counts a queued CREATE and a queued edit made OFFLINE as "unsynced": an offline edit, or a product added offline, cannot be sold offline until it syncs (decision Q1 = Z, accepted; real cost for an offline-first counter). (b) Device-test cases 4.2, 4.3, 4.4, 4.10 of `2026-10-05-unsynced-edit-ledger-test-plan.md` forced a server rejection with a > 1 MiB description; the client cap now refuses that up front, so no verified on-device way to force a rejection exists. Pick one before testing.


## PH3b scheduled sweeper: accepted limits (BUILT 2026-10-05/06; deployed, DV-1..DV-9 reported done by Taher 2026-10-12)

Code: S-A #126, S-B #127 (merged); e2e S-C (this branch). Found in the PR #126/#127 final sweeps; none changed in code on purpose.

- **M1 env order.** Envs run `dev`, `test`, `prd` and share ONE 240 s budget. Many slow dev/test sweeps in a single run could defer `prd` markers to the next run. Needs many slow sweeps at once; backoff caps retries at 30 min. One-line fix exists (`["prd","test","dev"]`, plus edits to ~17 order-sensitive test assertions). Decision: keep, reopen if `deferred` is ever non-zero for `prd` in the logs.
- **M2 no per-sweep timeout.** One sweep started at ~239 s can reach the 300 s function timeout. Safe: every step is idempotent, `attempts` is not bumped, the next run retries.
- **M3 parked markers are never deleted** and count toward `MAX_SCAN` (2000). Only an unrealistic number could hide new ones; ERROR `PH3B_ALERT backlog` fires first. Humans clear parked markers (un-park or delete).
- **M4 false `park-failed` alert.** If `updateMarker` hits NOT_FOUND at attempt 11 (a concurrent sweeper deleted the marker) `park` also NOT_FOUNDs and raises a false alert. Needs 11 failures plus a race.
- **M5 summary `parked`** counts already-parked + capped markers, not newly parked malformed ones (those are in `malformed`).
- **E2E cannot prove (DV-1..DV-9 on a real project do):** the no-index claim, cursor-without-`orderBy` on the real Admin SDK, structured-log field names in Cloud Logging, Cloud Scheduler location for `asia-south1`, `maxInstances` on a scheduled function, the alert policy.
- **Deploy drift:** the P3 `update()` fix is in `recordMutation`'s shared module. Deploy ALL functions, not only the new one.
- **Production blocker (Q-L):** the log-based alert (runbook `specs/2026-10-05-ph3b-alert-runbook.md`) must exist and DV-9 pass before production data relies on the sweeper.

## PR #133 review (2026-10-07): two accepted limits of "row gone -> discard queued photos"

1. **RESOLVED 2026-10-08 (Taher chose option b, this PR): a 404 is no longer judged by status only.** The text below is the original limit, kept for the record; `PQL.shouldDiscardOnFailure` now also requires the body error `product-not-found` (`PQL.errorCodeOf`). The decision now lives in `PhotoQueue._failUpload` (unit-tested since the PR #138 sweep); only the XHR plumbing is device-only.
   **Accepted limit introduced by R1 (PR #138 sweep):** a 404 WITHOUT the `product-not-found` body (misrouted/undeployed endpoint, or a body lost by the QTBUG-49896 status snapshot) for a product whose row is gone from the COMPLETE local list parks a `failed` queue item that no tile shows (`ProductPhotoGallery` only lives in the product dialog, nothing listens to `photoUploadFailed`). It kept its local files until sign-out (`PhotoQueue.clear()`). **FIXED 2026-10-12 (PR #138 sweep part 2, O1, Taher asked for it):** `PhotoQueue.purgeOrphanedFailures()` discards `failed` items of the signed-in identity whose row is absent, run by `InventoryStore.onListCompleteChanged` only when the list is complete (never during paging, a fetch in flight or a reset). Accepted trade-off: R1's body check still governs the immediate 404 answer, but the later purge relies on the row-gone check alone, so a bad local list that reports complete without a live product could lose a failed photo (its local file included). The log line `404 without product-not-found, keeping photo` and `[PhotoQueue] purged N failed photo(s) whose product is gone from the complete list` show it on device. Same sweep fixed O2 (a late 2xx or failure report after `PhotoQueue.clear()` could emit `photoUploaded` under the next account: both paths now require the item to still be `uploading`) and O3 (a timeout firing both `onreadystatechange` and `ontimeout` counted the breaker twice: same guard).
   Original: **A 404 is judged by status only.** `PQL.shouldDiscardOnFailure(404, hasProduct === false)` never reads the response body. The server's real answer is `{error: "product-not-found"}` (`functions/lib/photoCleanup.js`, `functions/index.js`), but a misrouted or undeployed endpoint also answers 404. `InventoryStore` pages 50 rows at a time and the queue drains at startup, so a product that is queued but not yet loaded counts as "gone": the photo and its local file would be discarded and cannot be recovered. (That partial-list case was closed on 2026-10-07 by `listComplete`, PH4 follow-up 2; what R1 still protects against is a misrouted endpoint plus a row truly absent from the complete list.) Accepted while everything is dev state. Fix before production: also require the body error `product-not-found` (about 3 lines in `PhotoQueueLogic.js` plus the Node mirror and cases). Decision for Taher, see the review note.
2. **`current: null` on a conflict means "row gone".** Server side that is exact (`gatewayLogic.js`: `currentSnap.exists ? data : null`). Client side `Gateway._parseMutationConflict` also maps a malformed 409 body with no `current` key to null, which would purge queued photos and show the "already deleted" toast. The server always sends the key, so only a proxy or hand-built response could trigger it. Gateway.qml's header comment now states the real contract.

## Pre-PH5 tenants are unusable after PH5 (accepted, Taher 2026-10-08)
PH5 removed the product `photoUrl`/`photoUpdatedAt` fields from the client. Server CAS compares whole documents, so any product doc created before PH5 (all carry `photoUrl:""`, `photoUpdatedAt:""`) 409s on every edit or delete. Dev environment only; every PR is tested on a new tenant. If an old tenant ever matters: either recreate it or add server-side tolerance for the two keys (design Q-P5-3 option d). Pinned by `functions/test/gatewayLogic.test.js` F42. Spreadsheet exports from before PH5 have a 15th "Photo URL" column; the importer ignores it silently.

## Spreadsheet import is positional; a pre-PH5 15-column file or template imports shifted (accepted, Taher 2026-10-08)
`XlsxService.cpp` `readSheet` reads column N and labels it `kProductHeaders[N-1]`; the file's header row is never read and there is no column-count check. After PH5 a file exported or a template downloaded BEFORE PH5 (Photo URL in column 11) imports with Supplier = the URL text (a bogus supplier is created on confirm), Size = Supplier, Taxable = Size, Tax % = Taxable, old Tax % ignored. No warning. Accepted: dev only, fresh install each time, always export first and import later from the same build. Rule for users: never import a file or template made by an older build. If this ever matters: header-row check in `readSheet` (rejects a mismatched file; also covers the orders and staff sheets that share it). Review PR #137, finding R1.

## `OutboxStore.enqueueDelta` could coalesce a new delta into a PARKED or already-sent item: FIXED in PR #170 sweep (2026-10-28)

Found while reading the coalescing loop for P1 S2d-1: it skipped only the in-flight item. Two holes, both silent: (1) a PARKED item (rejected, waits for the user) took the new change down with it; (2) an item with `attempts > 0` was sent at least once and its reply may have been lost AFTER the server applied it, so the retry (same requestId) got the old answer back (idempotent replay) and any quantity merged in since was dropped while the caller was told ok. Fixed for ALL deltas (derived too): such an item is never a merge target (`StuckWrites.isParkedItem(candidate) || attempts > 0`), the new call queues as its own item. Tests in `tst_OutboxStore_movements.qml` (parked explicit/derived, sent-and-failed explicit/derived, skip does not hide a later fresh item) and `tst_InventoryStore_movementKinds.qml`. Cost: while offline with a failed first send, each tap queues its own item (same total, more requests). Status: fixed in code, CI is the oracle, not device-verified.

## Derived (non-explicit) deltas still merge across different floors (open, found 2026-10-28)

Explicit movements only merge when their floors are equal (K12). The OLD derived rule is untouched: `enqueueDelta` keeps the LATEST call's floors, so a derived `deductStock` with `floors {stock: 0}` followed by a derived credit (floors `{}`) merges into one item without the floor, and a derived restock-like credit followed by a floored deduction merges and is rejected as one. Reachable today only for derived callers (clamped `completeImportedOrder` uses clamps, not floors; no shipped caller mixes a floored derived deduction with another derived call on the same product within one outbox window). Fix when needed: apply the same equal-floors rule to derived pairs (changes `tst_OutboxStore` coalescing expectations, so it is its own slice).

## ~~Imported-order completion is typed `adjustment`, not `sale`~~ CLOSED by P1 S2d-2 (PR #205, takes effect when functions are deployed)

Was: a clamped deduction cannot carry explicit movements (server 409 on a clamped quantity would lose the deduction). S2d-2 added a server-side kind hint for derived rows (Skill 177); see the "P1 S2d-2 kind hint" section below. Rows written before the deploy stay `adjustment` (immutable ledger).
## BottomSheet footer: the secondary button ellipsizes first on narrow phones and at Large font (open, Q-FW-1, 2026-10-28)
Since PR #167's footer fix the primary button keeps its full label (`SheetFooter.primaryFloor`) and the secondary button gives way. When both labels cannot fit side by side (somewhere between about 340 and 370 dp wide, the real glyph widths were estimated not measured; or Large system font; H2 in the footer test plan records the real number) the secondary label ends in "..." (sign-out sheet: "Sign out and disc..."). Nothing is lost: the title and the consequence lines already say that the work is discarded. Fix if a 340 dp phone matters: stack the two buttons vertically when their label widths do not fit (primary on top); needs a `GridLayout` footer and a second `TextMetrics`. Not done: it changes the footer pattern, which the bug report did not ask for.
Related, same cause class: `PrimaryButton` draws its busy spinner at the left edge over the centred label, so a busy primary that sits exactly at its floor (long primary label next to a long secondary) has no room for it. No shipped sheet pairs the two today.

## CI deploy-on-merge (PR #173 sweep, 2026-10-29): accepted, not fixed
- `firebase-tools@15.25.1` is fetched by `npx` at deploy time: pinned by version, no lockfile integrity. Moving it into a lockfile would turn every CLI bump into a functions-dependency change.
- Tag `deployed-main` is movable by anyone with write access. The forward-only move and the stale guard protect against our own runs only.
- No `dependabot.yml` for `github-actions`: the SHA-pinned `google-github-actions/auth` (`v2.1.13`) is bumped by hand.
- `main` has no branch protection (API check 2026-10-29). The approval gate protects the deploy, not the merge.
- The root `firestore-rules-tests` job still runs an unpinned `npm install -g firebase-tools` (pre-existing, not in this PR).
## `mint` placeholders replace user text that equals a bound name — FOUND 2026-10-28 (R2 design M6), ACCEPTED

In an operation with a mint op, a string inside `after` that contains `{{name}}` for a name bound EARLIER is replaced by the minted id, even when a user typed it (a supplier called `{{batch}}` gets the batch id in its name). Cosmetic, same caller, never another tenant or counter. Other brace text is kept as typed. Cost of the alternative (reject any brace text): a supplier typed `{{x}}` could never be restocked.

## Server mint registry holds only supplier and batch counters — BY DESIGN 2026-10-28

`counters` stays client-writable and product / order / staff ids are still minted by the client until each consumer migrates (atomic design 7b). F7 (a member can burn ids) stays open until the last caller moves; then the rules pin flips in its own PR.

## Mint seed lists the whole collection once per counter per year — FOUND 2026-10-31 (R2 sweep 2), ACCEPTED

When a counter doc is missing or damaged (first restock ever, and every January for the year-scoped batch counter) the server lists all doc ids of `suppliers` or `stock_batches` once to seed the counter. For a tenant with tens of thousands of batches that is that many document reads, once. A document-id range query on the year prefix would cut it, but could not be verified without the emulator in the chat sandbox. Revisit if a tenant ever passes ~10k batches.

## A member can still set a counter to any value up to 999,999,999 — FOUND 2026-10-31, OPEN until the rules pin

F9 closed the worst case (a value near 2^53 killed minting for the tenant). A member can still move a counter forward by hand, burning ids up to the ceiling; they cannot lock the tenant out any more because an out-of-range value is re-seeded. The real fix remains the `counters` rules pin at the end of the atomic arc (F7 above).

## `firebase-functions` is pinned to a release candidate (`^7.3.2-rc.0`) — FOUND 2026-11-01, OPEN

Seen while moving the runtime to Node 24; not changed in that PR. A pre-release in the deployed functions can change without a version bump of ours. Fix is its own PR: move to the current stable `firebase-functions` 7.x, run the full functions suite and the emulator e2e, then deploy.

## Deploy IAM role list — CLOSED 2026-11-01

Two gaps were found by the first live deploys (actAs on the App Engine default SA, `roles/firebase.viewer`); after both grants and the Node 24 runtime the deploy succeeded end to end, so no further role was needed. Left open as a choice, not a bug: the compute-SA `serviceAccountUser` grant may be unnecessary (see the design doc).

---

## Automatic token refreshes report failure inside open dialogs — FOUND 2026-11-01 (PR #180 review, read from code), FIXED 2026-11-01 (Q3)

**Where:** `AuthService.refreshIdToken` raised `authFailed` on every failure. `AddStaffDialog` listens while `_provisioning` (shows the error and frees the busy flag, so the owner can submit again mid-provisioning); `Main.qml` `onAuthFailed` writes into the Invite and Forgot-password dialogs when they are visible. **Fixed in the review sweep:** the refresh that a resume starts is silent (`refreshIdToken(true)`). **Fixed (Q3, owner took the default):** `ensureFreshToken()` now passes `true`, so the 120 s timer, `Gateway`, `PhotoQueue`, `LockManager` and `AnalysisService` refresh silently; wiring rules pin every caller. **Cost:** a refresh that keeps failing is invisible until the request that needed the token gets a 401, which each caller already handles. The explicit `onRefreshAuthToken` in `Main.qml` still reports.

---

## A silent check can switch workspace under open screens — FOUND 2026-11-01 (PR #180 review, read from code), FIXED 2026-11-01 (Q2)

**Fixed (Q2, owner took the default):** a silent workspace change now shows the "Your workspace changed" access screen (`accessBlock = "moved"`) and switches nothing; `Main.qml` closes every dialog, sheet and overlay first; Continue is a full load that applies the new workspace and syncs once. **Costs:** unsaved input in a closed form is lost; a write already sent when the pointer changed is still decided by the server from the users doc (not fixable client side). **Was:** `SessionRecheck.changeKind` returns `"tenant"`, `_applyAccess` resyncs every store through `tenantContextReady`, nothing closes open forms or tells the user. **Effect:** if `users/{uid}.tenantId` changes while the app is open (an invite accepted on another phone), an order form for workspace A can be saved after the stores already hold workspace B. **Lead:** treat a silent workspace change like a block (a screen that says the workspace changed, then reopen), or at least close overlays and toast. 

---

## An unreadable member doc for a DIFFERENT workspace blocks "unverified" even in a silent check — FOUND 2026-11-01 (PR #180 review), CHANGED 2026-11-01 (Q1)

**Changed (Q1, owner took the default):** a SILENT check ignores an unreadable member answer for a workspace this device never verified (nothing applied, 60 s window freed); full loads (sign-in, Try again) still block "unverified". A block that is already showing is kept. The old scenario was rewritten, not loosened. **Was:**

**Where (before):** `AccessState.outcome` has no held role for a workspace the device has not verified, and a silent check applies its answer. **Effect:** a flaky network at that moment puts an open session behind the access screen until "Try again". **Trade-off:** blocking is safe (server and rules decide every request anyway) but contradicts "a failed check never locks out a verified member"; ignoring it keeps the member working in the old workspace while the pointer says otherwise. Q4 (role toast printed the raw id) is fixed too: `AccessState.roleLabel` gives "Admin", "Manager"..., and "a new role" for any other value.

---

## Back does not close `confirmReturnSheet` and `staffActionSheet` — FOUND 2026-11-01 (PR #180 Q2 fold-in, read from code), NOT FIXED

**Where:** `Main.qml` `_allDialogs()` (the Back list) lacks these two popups, so a Back press with one open falls through to the overlays under it. **Not changed** (a Back behaviour change needs its own device check). The workspace change closes both (`_closeAllForWorkspaceChange`), and wiring rule `main-popups-complete` fails when any popup declared in `Main.qml` is in neither list. **Lead:** add both to `_allDialogs()` and run the Back steps on a device.

---

## A write sent just before a workspace change is decided by the server — FOUND 2026-11-01 (PR #180 Q2), NOT FIXED

**Effect:** closing a busy form does not cancel its request; the gateway derives the workspace from the users doc, so a request sent in the seconds around a change can land in the new workspace. Rare (an invite accepted on another phone at that moment). **Lead:** send the workspace id with gateway writes and refuse a mismatch on the server (a server slice, own design).

---

## Resume and reconnect now refresh the lists quietly — BUILT 2026-11-02 (L4a, CI unverified, device steps pending)

**What changed:** returning to the app, or the network coming back, re-reads the six paged lists (orders, inventory, stock batches, suppliers, staff, transactions) into a private buffer and replaces the lists in one step, only when the lists are at least 5 minutes old, nothing is queued, in flight or locked, no photo is uploading and the account is not blocked. Nothing blanks or flashes. Design `specs/2026-11-02-l4a-resume-refresh-design.md` (L4-D1..D8), test plan `test-plans/2026-11-02-l4a-resume-refresh-test-plan.md`.
**Limits (known, by design):** (1) A parked write blocks automatic refresh for that user until Retry or Discard. (2) If the sign-in sync fails, the lists count as current for up to 5 minutes. (3) `ActivityLog`, categories and order channels are not refreshed. (4) Every refresh re-reads every document (no incremental read). All four are L4c. (5) Pull-to-refresh and a "last updated" caption are L4b.

## Sign-in sync and discard resync still blank the list and drop rows that exist only on this device — FOUND 2026-11-02 (L4a design, read from code), NOT FIXED

**Where:** every store's `_resetAndFetch` (`orders = []`, then paging), used by `onTenantContextReady` and the discard resync. **Effect:** a row created offline and still queued is missing from the list until it is sent and a later sync reads it back; the data is safe in the outbox. A sign-in sync with queued writes is rare (queued writes survive a restart, so it is possible). L4a deliberately does NOT use this path on resume (the reason for the shadow fetch). **Fix idea:** move the sign-in sync to the same shadow fetch once L4a has been seen on a device (needs a decision on what the sign-in cover shows during the fetch).

## A read with no answer can hold a refresh for up to 3 minutes — FOUND 2026-11-02 (L4a, read from code), MITIGATED

`FirebaseService` sets no request timeout. A hung refresh read keeps `refreshing` up; since L4b the 5 s poll timer also runs while a run is out, so the run is cancelled by its own watchdog about 3 minutes after it started (`RefreshPolicy.runLost`), and a manual one tells the user (before L4b only the next trigger cancelled it). The older sign-in sync has no such watchdog (existing issue, unchanged).

## L4a review: three unconfirmed risks, left on purpose — FOUND 2026-11-03 (review sweep of PR #182), NOT FIXED

(1) The refresh swap does not compare the workspace id; it relies on every workspace change resetting the stores, which cancels a running refresh first. (2) A resume refresh that waits for a token refresh can run out its 2 minute wait if the token refresh is late; the next trigger covers it. (3) Swapping a whole list may reset a list's scroll position; only a device shows it. Details and the reasons they were not fixed: design doc section 6 (I1 to I3). The duplicate-row race between a Transaction retry and a refresh commit WAS fixed in the same PR (L4-D9).

## An open edit form stops the automatic list refresh while it is open — BY DESIGN 2026-11-03 (L4-D10, Taher's decision)

Nine forms hold the refresh (Add/Edit product, New order, Order detail, Restock, Add staff, Staff detail, Import preview, Confirm return). A form left open for a long time means lists under it can be older than the server's; closing the last form asks for one refresh (resume rules: 5 minute staleness, 15 s spacing, waits for the outbox). Read-only sheets, the staff action sheet and the category and channel managers do not hold. If a form is ever missed, a wiring test lists the exact set.

---

## Product picker v2: carried requirements for S3 and S4 — FOUND 2026-11-04 (S1 review sweep of PR #185, read from code), NOT FIXED (dormant helpers only)

**Where:** `qml/helper/PickerDraft.js` (`MAX_LINES`), `ProductPickability.js` (hook contract), the future wiring in `NewOrderDialog` and `OrderDetailDialog`.
1. **`MAX_LINES = 60` is only an early stop.** A line that spans two FIFO batches costs 4 operations, so 50 such lines give 201 and `CompletionPlan` refuses with `too-many-ops` (pinned by `FLOW-09`). The dialogs must run `CompletionPlan.build` as a dry run (it is pure) before enabling "Add to order", and keep `PickerDraft.canCommit` as the cheap first gate. The audit brief said the cap "asks CompletionPlan"; the code hard-codes 60 until S3.
2. **Completed-order edit does not use `CompletionPlan`** (`DataModel._tryAdjustOrder` uses the legacy per-line deduct), so the 60-line cap is only an early stop there; S4 decides whether to apply it.
3. **Parity gap to verify before S3:** `OutboxStore.hasParkedForEntity` counts held `dependsOn` rows, `unsyncedByEntity` skips them. If a held row can be parked, completion refuses a product the picker shows enabled.
4. **Guards that stay in the dialogs** because they are about the order, not the row: the order lock, `busy`, the `TransactionStore.hasMore` refusal for completed-order edits, the booked-tax rule on re-add, and a valid selling price (`PickerDraft.totals` counts a missing price as 0).
5. **Ids:** draft and plan ids are strings; an order line may hold a numeric id. Match plan entries to lines with `String(line.productId) === entry.productId`.
6. **Pre-existing, not S1:** `NewOrderDialog` skips the stock check at submit when the product is gone (`inv` null), so it fails open there.
7. **Answered in S2 (read from code):** `InventoryStore.revision` (ticks on every `products` change), `StockBatchStore.revision` (batches) and `OutboxStore.revision` exist. `InventoryStore.syncStates` is a property, so it emits its own change signal when the outbox changes. **`StockBatchStore._pendingMints` has NO revision counter:** adding or retiring a pending mint emits only `_pendingMintsChanged`, and `hasPendingMint` reads it. S3 must give the sheet a `revision` that also changes when `_pendingMints` changes (a small public counter on the store bumped from `onPendingMintsChanged`, or a `Connections` on `on_PendingMintsChanged`), otherwise a product whose mint lands while the sheet is open stays hidden until something else ticks.
8. **S2 (2026-11-04): `BottomSheet` Back key not verified.** With `guardClose` the popup's `closePolicy` is `NoAutoClose`, so the system Back key is handled only by the `Keys.onBackPressed` handler on the sheet's content item. It needs the content item to hold focus; the sheet sets `focus: true` but this was never run. If Back does nothing with a draft, nothing is lost, but it must be fixed in S5 (a `Shortcut` or a focus fix). On-device check 39. **S5c (2026-11-20): premise corrected and fixed in code, device check 122 to 126 open.** The Back key does not reach that handler first: the app routes it through Felgo's global `_handleBack` in `Main.qml`, which closed the first open dialog (the parent of the sheet) and could lose the draft without a question. Now `BackRouter` asks the dialog, the dialog asks the sheet (`handleBack`), with a repeat gate for the case that both routes fire. Plan `plans/2026-11-20-product-picker-v2-s5c-touch-back-toggle.md`.
9. **S2: the quantity field's `Accessible` label and the in-stock toggle's `Accessible.checked` are set but never read by a screen reader here.** TalkBack is step 25 of the test plan; S5 owns it.
10. **S2: `ProductPickerRow` reads `AuthService.isOnline` and `StorageService` directly** (to decide whether to ask for a thumbnail), while the sheet itself knows no store. Fine for now; if the row is ever reused outside the app, pass the photo URL in as a role instead.
11. **S2 review sweep of #187 (2026-11-09), FIXED on the branch:** double tap on Add handed the plan over twice (latch `_committed`); every tap rebuilt all chips (`sameList`); every refresh set every row (`changedRows`); the in-stock row had no accessibility action. Skill 161 rules 10 to 13.
12. **S2: the row showed no unit, FIXED 2026-11-09 (Taher: yes).** The price line reads "₹120 / kg", the pills "5 kg left" and "In this order: 2 kg", the quantity field is named "Quantity of X, in kg"; a blank or non-text unit is "pcs" (the store's default). Long units ("dozen boxes") make the pill wrap on a narrow card: check on a device. Original finding: `InventoryPage` shows stock as "12 pcs"; the picker row never reads `unit` (the role is built and unused), so a quantity of 5 has no unit on screen. Wrong-unit orders are a money error. Show it next to the price and the quantity field, or delete the role.
13. **S2: the list filled only in `onOpened`, after the slide-in, FIXED 2026-11-10 (sweep 3 of #187).** `Popup.opened` is true only once the enter transition has finished, so the sheet slid up with an empty list and filled in at the end (and `_later` and the debounce, gated on `opened`, dropped every refresh during the slide-in). Now a `Connections` on the sheet runs `_reset()`, sets `_live` and builds on `aboutToShow`, clears `_live` on `aboutToHide`; `rebuild` is a no-op unless live and not committed, so a late refresh or a late debounce cannot repaint a sheet that is leaving. A `Connections` and not `onAboutToShow:` because a handler here would replace BottomSheet's own slide-up. A reopen during the fade of a discarded sheet also starts clean now (before, only a committed one did). Device check 45 and 51. WIRE-19, 22, 23.
14. **S2: search debounce ADDED 2026-11-09 (Taher: yes), still measure (step 46).** The query is taken at once, the list is rebuilt 150 ms after the last key, Clear search and close act at once. The 150 ms is a guess: tune it from the device measurement. Original finding: Each key runs `Model.build` over the catalog and, when the list changes, `clear()` plus `append` of every match. Measure with the scale catalog on a low-end phone; add a short `Timer` only if it janks. **S5d (2026-11-21): the 150 ms stays.** It is a feel question only a hand answers (device check 136). What it hides is now much smaller: one rebuild at 5 000 products and 60 cart lines went from 127 to 35 ms in Node (item 74).
15. **S2: no soft-keyboard handling in the sheet (device step 41).** Quantity fields in the lower rows may sit under the keyboard; same behaviour as other sheets with inputs, but this one has a list of them.
16. **S2: model words are plain English** (reason text, pills "N left", "In this order: N", empty-state text, hidden note) inside a pure helper, so `qsTr` cannot translate them. Same as other pure helpers; matters only if the app is localised.
17. **S2 ponytail audit, PARTLY APPLIED 2026-11-09 (Taher: delete now).** Deleted: the row roles `available`, `inOrder`, `reason` (`unit` is used now) and the geometry outputs `ok`, `fits`, `photo`, `pills`, `stepper` (tests compute the pill width from the sizes that remain; the old `fits` boundary test is gone, nothing read it). Still open: `_ids` duplicates `_rows`, the triple digit guard (kept on purpose, WIRE-13), `flickableDirection`. Original list: `delete:` four row roles never read by `ProductPickerRow` (`unit`, `available`, `inOrder`, `reason`; decide `unit` first, item 12); `delete:` five geometry outputs never read by QML (`ok`, `fits`, `photo`, `pills`, `stepper`; tests read them); `yagni:` `_ids` in the sheet duplicates `_rows` (derive ids from `_rows`, changes `sameOrder`'s argument and SHEET-21); `shrink:` `maximumLength`, the `RegularExpressionValidator` and `ImhDigitsOnly` state one rule three times (WIRE-13 pins all three on purpose); `delete:` `flickableDirection: Flickable.VerticalFlick` is the ListView default and does not do what its comment says. net: about -45 lines, 0 deps possible; not applied because the row shape changes S3's contract.
18. **S2 sweep 3 (2026-11-10), FIXED on the branch:** the in-stock row exposed a second, unnamed accessibility stop (the inner `Switch`) and the switch could take focus and flip away from the filter; it now only paints (`focusPolicy: Qt.NoFocus`, `Accessible.ignored: true`, WIRE-24). Device check 53.
19. **S2 sweep 3, OPEN, device only:** (a) if a platform sends both `pressAction` and `toggleAction` for one TalkBack double tap, the in-stock row would toggle twice (net nothing); check 49 and 53 decide it, fix is to drop one of the two handlers. (b) The Android Back key reaching `BottomSheet`'s `Keys` handler is still unproven (item 6 of Skill 161); with `guardClose` Back does nothing rather than lose data, which is safe but may feel dead. (c) `Model.categories` runs on every rebuild, including each stepper tap, although the chips change only with the catalog; it is dwarfed by the catalog filter in the same call, so it is left until check 46 shows a real cost. **S5d: measured, NOT cached.** 0.7 ms at 2 000 products, 6.1 ms at 20 000 (Node), about 5% of a rebuild. A cache keyed on the catalog array would go stale on an in-place change for a gain that small; revisit only if the rebuild floor is attacked (item 83). **S5c:** (a) a 250 ms gate on the two accessibility actions now makes a double fire impossible; check 131 decides whether the gate is needed at all. (b) see item 8: Back now has a second, tested route. (c) unchanged.
20. **CI, OPEN, not a test:** the `PR Test Summary Comment` job exits 1 on `4461cb9` while Functions, Rules, QML and E2E are all green. Its log was not read (annotation: `Process completed with exit code 1`). Probably the comment-posting step; look at it once on GitHub.
21. **S2 ponytail audit, sweep 3: nothing new to delete.** `_ids` beside `_rows` (item 17) stays: removing it changes `sameOrder`'s argument and SHEET-21 for three lines. The lint output has no defect (the BottomSheet hits are older code).
22. **S3 (2026-11-11): carried requirements closed on `feat/2026-11-11-picker-s3-new-order`.** Item 1: the dry run is the optional `commitCheck` hook, answered by `NewOrderPicker.opsCheck` (size only, best effort: batches change before approval, `CompletionPlan` stays the final check). Item 3: verified by reading, no code (a held `dependsOn` row is never sent, so it cannot fail, so it cannot be parked; the two outbox queries differ only for a damaged saved row, and then completion refuses with a message). Item 4: a new line needs a finite selling price >= 0 (item 23). Item 5: every id comparison is `String(...)`. Item 7: `StockBatchStore.mintRevision`. `isDeleting` is not supplied (redundant). Items 2 and 6 stay open (2 is S4's; 6 below).
23. **S3, FIXED in S5a 2026-11-15 (Taher 2026-11-11: no price must not be allowed, 0 is allowed; so the refusal stands): a product with no valid selling price shows as addable and is refused after Add.** The sheet row does not know prices; `applyPlan` skips it and the red label says "has no selling price". Before S3 it became a line with an undefined price and a NaN total, so this is better, not good. Fix: a `no-price` reason on the row (`ProductPickability`), disabled with words. Small, but it changes the S2 row contract, so it was not folded into S3. **S5a fix:** `ProductPickability.classify` takes an optional `hasPrice(p)` hook (the dialogs pass `NP.priceOf(p) !== null`, the rule `applyPlan` uses); a product that is not on the order yet and has no valid price is disabled `no-price` with "No selling price" and the pill "No price"; a product already on the order stays addable (a bump never needs a price); 0 stays allowed. PICK-35..42, SHEET-41..43, NOW-17, EOW-20; device checks 97 to 101.
24. **S3, OPEN, found in `NewOrderDialog`, not changed (out of scope):** (a) the cart-row stepper buttons are 28 dp, below the 44 to 48 dp this app uses elsewhere (S5 polish); (b) the red error label sits at the bottom of the scrolling body (it no longer carries the picker message, which is a toast since Taher's answer of 2026-11-11; it still carries submit errors); (c) `changeQty` clamps to `inv.stock`, which is right only because one product has one line; (d) a cart line whose product left the catalog is skipped by the dry run and by the submit stock check (carried item 6, still fail-open there; completion later refuses it); (e) after the picker commits, nothing scrolls the order body to the new lines. **S5c:** (a) fixed: 48 dp targets on their own row (`CartStepper`), check 120.
25. **S3, OPEN, unmeasured: cost of the dry run.** `Model.build` runs `commitCheck` on every rebuild while the draft is committable, and each call scans and sorts the whole batch ledger once per product on the order (`StockBatchStore.forProduct`), up to 60 times. Fine on a small shop by reasoning, unknown on a big ledger on a low-end phone (device check 64). Fallback if it janks: memoise by the plan's content, or check only at the Add tap. **S5d: measured, NOT a problem.** `opsCheck` costs 0.1 ms (5 plan lines) to 7 ms (60 lines) on a 20 000 batch ledger in Node. Not memoised.

26. **ToastHost cannot wrap, FIXED in picker S5e-2 (2026-11-22, branch `feat/2026-11-22-picker-s5e2-toasthost-wrap`; device checks 151 to 161 not run yet). Found in S3 review sweep R1, 2026-11-11.** *Fix as built: a hidden unwrapped copy measures the width, the text wraps at most 6 lines then an ellipsis, the pill grows upward, the slides animate a progress property `rise` (not `slideUp.to`, plan S5e2-D1), the pill stays 5 to 10 s depending on length; the sums are `qml/helper/ToastLayout.js`. Review sweep added: the corner radius is capped (`pillRadius`) and both texts are plain. The text below is the original report.* The pill in `qml/components/ToastHost.qml` is one `Text`, no `wrapMode`, no `elide`, a fixed 40 dp height, width capped at the window minus 40 dp. About 40 to 44 characters fit on a 360 dp phone (13 sp); a longer message is clipped on both sides, centred. Many existing toasts are 80 to 120 characters (stores, `OrdersStore` even embeds a `\n`). S3 worked around it for its own message (`skippedNote`: first product, reason, \"(+N more)\", names cut at 12). Fix, in its own PR with a device check: a hidden unwrapped `Text` to measure the width (no binding loop), `pillText` with `width: pill.width - dp(32)`, `wrapMode`, `maximumLineCount`, `height: Math.max(dp(40), contentHeight + dp(16))`, and `slideUp.to` raised by the extra height. Pin with source tests like `toastHostLayer.test.js`.
27. **S3 review sweep R1 ponytail list (2026-11-11), nothing applied:** `delete:` the 117 `docs/superpowers/specs/*-prev-CHECKPOINT.md` archives (git history keeps them); `yagni:` the `isDeleting` hook and `deleting` reason in `ProductPickability.js` / `PickerSheetModel.js` (no accessor exists, nothing supplies it); `shrink:` `changeQty` and `_setLine*` copy cart lines field by field, `NewOrderPicker._copyLines` already does; `shrink:` two near-equal fallback texts (`CANNOT_CHECK_TEXT`, `CHECK_FAILED_TEXT`). Whole-repo audit not done. Also open: REASON_TEXT and the notes are English-only (a `.pragma library` file has no `qsTr`).

28. **S4 (2026-11-12), OPEN, found in `OrderDetailDialog`, not changed (out of scope):** (a) the cart-row `+` stepper has its own raw stock formula (`inv.stock`, or `inv.stock + original quantity` on a completed order), not the picker's whole-unit one, so a fractional stock such as 2.5 lets the stepper reach 3.5 while the picker offers 2; (b) the cart-row stepper buttons are 28 dp (same as item 24a); (c) `_save()` skips the stock check for a line whose product left the catalog (`if (inv && ...)`), the Edit Order twin of carried item 6; (d) after the picker commits nothing scrolls the body to the new lines (item 24e). **S5c:** (b) fixed (check 121).
29. **S4, CLOSED by owner decision 2026-11-26 (partly measured): a completed order's edit has no operation cap, and none is added.** The size dry run is ok by design for a completed order (S4-D2): its edit goes `adjustRequested` then `ConfirmReturnSheet` then `DataModel._tryAdjustOrder`, a sequential per-line chain (FIFO consume, stock deduct, sale events) with compensations and no transaction. `MAX_LINES = 60` is the only early stop. What that chain does with 60 new lines on a slow connection is unknown (device check 82). Fix if it hurts: a lower line cap for completed edits, or move the adjust onto an atomic operation (its own design). **Result (device pass F7 to F9, owner-reported):** the 60-row cap works; 60 added lines finished in about 5 s on the normal network and about 2 minutes on the airplane-mode network; the edit finished. NOT measured: rows 1 to 4, stock of the added products afterwards, whether the app stayed usable, what the order and stock looked like in the middle of a drop. The pre-written rule asked for 10 s or less on the slow network and a written agreement of order and stock; the 2-minute figure is above it, and the owner accepted that and chose no cap and no atomic move now. Accepted risk: a connection lost mid-edit can in principle leave a half-applied edit (per-line chain, no transaction); reopen if a user ever reports order and stock disagreeing, then `_tryAdjustOrder` moves onto an atomic operation.
30. **S4, OPEN, pre-existing, found while reading `openFor`:** an order that has no `products` array is seeded with its item count split over `catalog[0]` and `catalog[1]`, the first two products of the shop, whatever they are, and Save would store them as real lines. Only very old orders can be affected; whether any exist is not known (everything is still in dev state, so probably none). Not changed. Decision for Taher: delete the seed (such an order opens empty) or keep it. If deleted, `catalog` and `_rebuildCatalog` go too.
31. **S4, OPEN (S4-D7):** the "Add products" button is off only while `busy`; it is not gated on the order lock. With the lock denied or not yet answered a person can build edits and learns at Save. Same as before S4 (the old plus button), and the dialog says on purpose that reads are never gated. Say if you want it gated.
32. **S4, behaviour change, on purpose (S4-D6):** a completed order's availability now counts WHOLE units and sums all lines of a product. Before, the combo used the raw stock and the last row's quantity. Only a fractional stock or a duplicate line shows a difference.
33. **S4, trivial, FIXED in the PR #196 second sweep (2026-11-13), and the diagnosis was wrong:** `extractFunction` could not bound `openFor` NOT because of an unbalanced brace but because the header comment `// function openFor(id)` (line 17) is the first match of `function openFor(`. The comment now reads `// openFor(id)`, the wiring tests use the real body (`fn("openFor")`), EOW-19 pins it.
34. **S4, PARTLY FIXED in S5a 2026-11-15 (New Order and Edit Order on a PENDING order are covered by `test/e2e/pickerOrder.e2e.test.js`, CI only; Edit Order on a COMPLETED order is still open: a QML-only sequential chain, no Node path): the emulator E2E from the picker design (section 10) is still not written** (neither S3 nor S4): build an order from a `PickerDraft` commit and complete it through the real gateway path, and one for Edit Order on a completed order. CI is the only oracle (no emulator here), so it was not written blind. First item of S5.
35. **S4 ponytail list (nothing applied):** `shrink:` `EditOrderPicker.linesOf` and the dialog's `_lineItemArray` both copy every row field by field (`_lineItemArray` also feeds the totals); `shrink:` `NewOrderPicker._copyLines` and `EditOrderPicker.linesOf` are the same shape; `delete:` `catalog` and `_rebuildCatalog` if item 30 is decided as delete. Whole-repo audit not done.
36. **PR #196 sweep (2026-11-12), FIXED in the PR:** (a) `OrderDetailDialog._findOriginalLine` matched ids with `===` while the picker matched them as strings, so a numeric id on an old order was booked at the booked tax by the picker but forecast and stock-guarded as a new line; now one function, `EditOrderPicker.originalOf`, used by all four readers (EOP-27, EOW-17). (b) A bump floored a FRACTIONAL quantity the line already held (2.5 + 1 gave 3): `NewOrderPicker._held` keeps it (NOP-31, EOP-28). (c) Without the hook `NewOrderPicker._capOf` returned a fractional limit (stock 5, line 2.5 gave a cap of 2.5, so `take` could be fractional); now whole units on both paths (NOP-31). (d) `EditOrderPicker.applyPlan` threw on a junk row INSIDE `lines` (EOP-20 only fed non-lists); a junk row is now a blank line that keeps its index (EOP-29, EOP-30 monkey). (e) `_pickerLines` kept the closed order's rows; emptied in `onClosed` (EOW-18). (f) `EditOrderPicker._has` was dead; deleted.
37. **PR #196 sweep, OPEN, not changed (decide or schedule):** (a) `_save()` and the cart-row `+` stepper still use their own raw stock formulas, see item 28; the picker and `_save()` can disagree on a fractional stock (picker offers whole units, `_save()` compares the raw stock). Cheapest real fix: the stepper and `_save()` both ask `Edit.availableFor`. (b) FIXED in the second sweep: `EditOrderPicker.cartQty` and `.skippedNote` were pass-through wrappers; deleted, the dialog calls `NewOrderPicker` directly (EOP-24 went, EOW-19). (c) `_originalOf` takes the FIRST original line of a product; an order that held the same product on two lines (legacy) frees only the first line's units for a re-add (under-offers, never over-offers: fail closed). (d) `_applyPicked` does not check that the dialog still shows the order it was opened for; unreachable today because `onClosed` closes the picker first and `committed` is synchronous.
38. **PR #196 second sweep (2026-11-13), FIXED in the PR:** (a) `EditOrderPicker.applyPlan` put a `set` for an untouched row whose quantity is NaN (`NaN !== NaN`); now only a row above 0 can be a set (EOP-31, EOW-19). Reachable only with corrupt data; found by a seeded fuzz of 40,000 orders. (b) the two pass-through wrappers and the wrong item 33 (see there and 37b). (c) `docs/superpowers/E2E-TESTING-ROADMAP.md` still said `OrderDetailDialog._rebuildCatalog()` feeds the picker; it only seeds a legacy order now.
39. **PR #196 second sweep, OPEN, read and judged, not changed:** (a) item 37a stays open on purpose: stock and quantities are whole numbers everywhere (`_isQty`), so picker, stepper and `_save()` agree today; a shared formula would also change the stepper for a product that left the catalog (now unlimited +1, then fail-closed) and `_save()` per line versus per product, a behaviour change in the money path that nothing on a device has confirmed yet. Recommended: do it with S5, with its own device checks. (b) 37c, 37d unchanged: 37c fails closed, 37d is unreachable (the picker is closed first and `committed` is synchronous). (c) Not reachable from here and device-only: the sheet over the order sheet, `_applyPicked` on a real `ListModel`, the Felgo layer. Device checks 67 to 96 are still the oracle.
40. **S5a, note: the real server writes one `stock_movements` row per stock change in a completion, keyed by the request id (`completeOrder:<orderId>:<epoch>~<n>~m0`).** Found while dry-running the picker E2E offline; its cleanup now deletes `audit_log` and `stock_movements` by the `completeOrder:pkE2E` prefix. The E2E does not assert the movement rows (P1 operation tests own them).
41. **S5a, CLOSED in the PR #200 sweep (2026-11-15): `pickerOrder.e2e.test.js` ran on the CI emulator, PK-E1..E3 3/3 green (run 43677546922, E2E job 117/117).** Before that it was dry-run only against the in-memory double plus the real `applyOperation`. If it ever goes red, read the junit `results-pickerOrder.xml` first: the likeliest causes are a Firestore-only behaviour the double does not model (field-masked update, timestamp type) or the shared seeded tenant.
42. **S5a, OPEN, carried to later S5 slices (plan `plans/2026-11-15-product-picker-v2-s5a-no-price-and-e2e.md`):** S5b stock formula (28a, 37a, 39a) and the legacy seed (30), S5c touch targets, Back key, in-stock double toggle (24a, 28b, 8, 19b, 19a), S5d measure then tune (19c, 25, 14), S5e TalkBack, themes, font scale, ToastHost wrap (26), KI 29 cap. Open questions Q1 to Q3 are in the plan; Taher has not decided them. **S5d (2026-11-21) closed its part:** 19c, 25 and 14 answered by numbers, plus a real cost the list did not name (the cart scan, N x L, items 74 and 77). S5e keeps the rest.
43. **PR #200 sweep (2026-11-15).** FIXED in the PR: (a) `PickerSheetModel.priceOf` ignored the legacy `price` when `sellingPrice` was `null` (only `undefined` fell back), so the row and the sheet total showed 0 for a product whose order line is priced at the legacy price (SHEET-44). OPEN, not changed: (b) a no-price row still shows "0.00 / pcs" on its price line (Taher 2026-11-15: keep it as it is, he will check on a device and decide later) (the row's `price` is a flat number; hiding it needs a new flat field and a layout change nobody has seen, so it waits for S5c with a build); (c) `OrderDetailDialog._rebuildCatalog` has the same `!== undefined` pattern, but it only seeds a legacy order with no lines and goes with item 30 if Q2 is decided as delete; (d) the row is stricter than the commit for a cart line with no usable quantity (plan, S5a-D1; NOP-32 pins it). PROCESS: both S5a commits and the PR body carry `dextran52@gmail.com`; the project rule is `lkdwtaher@gmail.com` in every commit message. History was not rewritten (a force push on a PR under review is worse); the sweep commit carries the right one.
44. **S5 decisions (Taher 2026-11-15, "as recommended"):** Q1 (items 28a, 37a, 39a) yes: the cart `+` stepper and `_save()` both ask `availableFor`, in S5b with its own device checks. Q2 (item 30) delete the legacy catalog seed, `catalog` and `_rebuildCatalog` with it (this also removes the `null` pattern in item 43c). Q3 (item 29) measure device check 82 first; no cap until there is a number. Built in S5b (item 57).

---

## L4b refresh button (was a row until 2026-11-10): BUILT 2026-11-04, reshaped 2026-11-10 (CI unverified, device steps pending); four known limits
**2026-11-10:** the always-visible row was too loud, so it is now `RefreshAction`, a ghost icon, first entry of each page's header actions; its caption shows only after a tap and fades 3.5 s after the refresh settles (design addendum A-D1..A-D4). Orders' header now has four icons: check a narrow phone. The text below describes the original row; "row" = the button, "pull gesture" was still not built (too much effort, Taher).
`RefreshRow` (first child of the content column on Inventory, Orders, Staff, Dashboard, Sales) shows "Updated N min ago" and a tap starts a manual refresh (`DataModel.manualRefresh()`). Design `specs/2026-11-04-l4b-refresh-row-design.md`, test plan `test-plans/2026-11-04-l4b-refresh-row-test-plan.md`.
- **A tap, not a pull gesture (B-D1).** Pages scroll in `AppScrollView`, pinned to `StopAtBounds` on purpose (Android free-drag bug), so an overscroll pull has nothing to read; a custom gesture cannot be verified in the sandbox or in CI and competes with `SalesPage`'s swipe handler. The row sits where a pull indicator would. A pull gesture can be added later on `manualRefresh()` if the device test says the row is not enough.
- **Dashboard's recent-activity feed is not refreshed (B-D2).** Its KPIs and orders are; the `ActivityLog` rows catch up at the next sign-in sync until L4c adds `ActivityLog` to the refresh. The row says "Updated" for the whole page.
- **"Updated" can be the sign-in sync start even if that sync failed (B-D3, L4a limit).** A manual tap fixes it.
- **Strings are English literals** in `RefreshCaption.js` and `RefreshAction.qml`, like `FailureCause.js`; not in `qsTr`.
- **The row is not unit-testable in CI** (needs Felgo `dp`, `sp`, `Icon`); it is pinned by `refreshActionWiring.test.js` and checked on a device.
- **A stuck or parked write blocks a manual refresh until the user fixes it (found in the PR #186 review).** The gate counts every outbox item, parked ones included (L4a, by design), so a tap waits and gives up after 2 minutes however often it is repeated. Before the review the toast said "Sending your changes first", which is not true for a stuck write; with `Gateway.stuckCount > 0` it now says the changes are not syncing and to fix or discard them. Not changed: the gate itself (a refresh swapping lists under an unsent write is what L4a prevents).
- **A tap that is ended by a reset (not by a failure) is silent (PR #186 review, confidence 65; DECIDED: leave as is).** If a discard-resync or another reset supersedes one store while a manual run is out, the run ends partial without a toast and `lastSyncMs` stays old (the other stores did commit). The row shows the old age after a tap with no explanation. Not fixed: rare, and changing `allCommitted` to count a reset store as current needs an L4a decision. Verify on a device by discarding a parked write while a manual refresh runs.
- **Disabled rows give no answer to a tap (PR #186 review; DECIDED: keep disabled).** Offline, "Waiting" and "Refreshing" make the row non-tappable (neutral text), so the offline toast, "Already refreshing." and the other `requestMessage` branches are only reachable by a race (a state flipping between render and tap) and by tests. Kept: a muted row that does nothing is the usual disabled look and the spinner is its own answer. If the device test shows people tapping the offline row, make offline tappable (a `tappable` field in `view`, the toast already exists).
- **FIXED in review 2 of PR #186: the discard retry (`_wantRearmed`) was never re-armed after its first use.** It was cleared only when a request had to wait, so after one retry cycle a request that ran at once got no retry if its copy was dropped (a manual tap then ended in the "could not be updated" toast). `_request` now clears it on a direct run; the retry run itself keeps it, so a stream of writes still cannot loop the refresh.

## Order CAS base: FIXED 2026-11-10 (CI unverified, device steps pending); five known limits
After a hand edit in the Firestore console (a changed `quantity`, an extra field), every edit, completion and delete of that order answered 409 for ever, and a refused delete still wrote an "Order deleted" Activity entry. Cause: `before` was rebuilt from the local copy while the server deep-compares it with the stored doc. Fix: `OrdersStore._serverBase` keeps the exact server image per order and `before` is a copy of it. Design `specs/2026-11-10-order-cas-base-design.md`, test plan `test-plans/2026-11-10-order-cas-base-and-refresh-button-test-plan.md`, Skill 160.
- **The first app save of a hand-edited order recomputes its totals** from the lines (D-2); a hand-edited total or an unknown field does not survive it.
- **An offline delete shows no Activity entry until the server confirms** (D-4, same as products).
- **Other stores still rebuild `before`** (inventory, suppliers, staff, batches). Not reported; each store's stored shape against its rebuild needs its own check.
- **A Timestamp typed by hand in the console** decodes to null on the client, so that doc still cannot match. Not covered.
- **Each order is held twice in memory** (the list and its base).

## P1 S4a stock register (2026-11-11): findings and limits, open unless marked

1. ~~Every member can read the raw ledger, cost values included.~~ CLOSED 2026-11-11 (follow-up PR slice 3): `stock_movements` read is `isLedgerReader` (owner, admin, manager), equal to `REGISTER_ROLES`; a guard test parses both. Needs the rules deploy (the merge deploy step ships `firestore:rules` together with functions). CI is the only oracle for the emulator cases.
2. **The register reads the whole ledger on every request and Firestore bills each row.** About one read per row; capped at 250 000 rows (413 `ledger-too-large` past it, for every period). Fine for dev and a few opens a month; S4b must fetch on demand only. Fix when volume arrives: a running per-product balance written in the same transaction as the rows (design section 5). Not started; needs its own design because it touches every write path.
3. **`reconciles` is advisory, not transactional.** The ledger and the inventory are read separately; a write landing between them can flag one product for one answer. The register's balances never use the inventory doc, so they are not affected.
4. **Period boundaries are the client's job.** The endpoint wants offset-aware instants and treats `to` as exclusive. S4b must send local midnights with the phone's offset (and the end of a month as the first instant of the next one), not `23:59:59`. **Amended 2026-11-12 (S4b-1, decision D2): the client sends fixed IST (+05:30) midnights, not the phone's offset, so a phone set to another zone cannot move a statutory boundary.** See the S4b-1 section below, item 2.
5. **Column layout of the printed register is undecided** (which kinds count as receipts, supplies, returns; P1 design section 8). The endpoint returns IN and OUT per kind and the layout is a presentation choice, to confirm with the CA before S4c.
6. **`valueAtCost` is not in the register** until S2e writes real values (SR-D11).
7. ~~**Imported-order completion still counts as `adjustment`**~~ CLOSED 2026-11-18 by P1 S2d-2 (branch `feat/2026-11-18-p1-s2d2-derived-kind-hint`): the clamped deduction now sends `kindHint: "sale"` and the server writes a `sale` row of the applied quantity. Takes effect when functions are deployed to the tenant's project. Imported orders completed BEFORE the deploy stay `adjustment` in the ledger (immutable, not backfilled): see S2d-2 item 1.
8. **P1 design table said S4 depends on S3.** It does not for the register; S3 (`batchRef`) is only needed for per-batch traceability. Corrected in the S4a design, SR-D13.
9. **No emulator e2e for the endpoint.** The handler is proven against the in-memory double. The first real call is the on-device `curl` step 1 of the test plan; S4b adds a QML-to-endpoint case.
10. **The harness cannot test an OPTIONS preflight** (the mock response never ends it), so the 204 path of `computeStockRegister` is untested, like every other handler (see `index.handlers.test.js`). The line is the same one-liner all handlers share.
11. ~~Commit identity.~~ CLOSED 2026-11-11: Taher confirmed `taher.lkdw@gmail.com` for every commit of this PR and its review sweep (git user and last line of the message).
12. **Staff/admin/manager device checks cannot run yet.** No second login can be created from the app (`Gateway.provisioningAvailable` is `false`, AGENTS "Login as non-owner roles"), so test-plan steps 8 and 20 are BLOCKED. The role gate is proven in the sandbox by SRH-05 and the membership matrix; run those two steps when the multi-role login feature lands.
13. ~~A deleted product shows only its id in the register.~~ CLOSED 2026-11-11 (follow-up PR slice 2): every ledger row carries `productName` (`movementLogic.nameFor`, four writers) and the register names a deleted product from its latest row. Rows written before the field have no name (dev data only, no backfill, AGENTS rule 4).
14. ~~**An over-cap request still pays for the reads it makes.**~~ **CLOSED 2026-11-11 (follow-up PR, slice 4, D-R3): `computeStockRegister` asks `count()` first and answers 413 with zero document reads; a failed or junk count falls through to the stream, whose cap stays as the backstop. Limits: `count()` is billed (about one read per 1000 index entries) on EVERY call, and is cut off after 15 s (`REGISTER_COUNT_TIMEOUT_MS`, PR #195 review: a hung count would end in a bodiless platform 504) and then treated like a failed count; it has never run on real Firestore (watch the logs for `count failed, scanning instead` after the deploy). Drop it with the running balance (item 2).** Original finding:  A ledger past 250 000 rows answers 413, but only after reading 250 000 documents (about 15 US cents, unverified for the region) and every retry repeats it. A `collection.count()` pre-check would answer 413 for about 250 reads. Not done: dev ledgers are far from the cap and the running-balance design replaces the scan. Revisit with item 2.
15. **No throttle on the endpoint.** Any owner, admin or manager can call it in a loop and each call bills a full ledger scan. Only an authenticated, role-checked member can do it, to their own tenant. Add a per-tenant cooldown (a doc with the last start time, checked in a transaction) only if it is ever seen in billing.
16. ~~Older handlers resolve the membership outside a `try`.~~ CLOSED 2026-11-11 (follow-up PR slice 1): ten handlers go through `deriveContextSafe`, each answering a JSON 500 with its own code (never `write-rejected`). Pinned by the table in `index.handlers.membershipAuthority.test.js`.
17. **Register rows for products with no activity in the period.** A product created after `to` (or one with rows only before `from` and zero stock) comes back as a row with opening = closing = 0 and every IN/OUT 0. The endpoint keeps them (a hole must show); S4b should hide all-zero rows by default and offer "show all".
18. **Dependabot reports 20 vulnerabilities on the default branch (1 critical, 10 high, 6 moderate, 3 low)** (seen in the push response, 2026-11-11). Not looked at in this review: unrelated to the register. Open the Security tab, check whether they are `functions/` runtime dependencies or test/dev tooling, and fix the critical one first.

19. **`stock_batches` is readable by every member and holds cost prices** (`firestore.rules`: `allow read: if isMember`). Found while narrowing `stock_movements` (slice 3): the same exposure D-R1 closed for the ledger exists for batches (`costPrice`, supplier). Not widened into that slice on purpose (the app DOES read it: `StockBatchStore.qml` queries `stock_batches` for every signed-in member, so narrowing the rule breaks staff screens until the store fetches by role or the cost fields move server-side). Own PR.
20. **PR #195 review, OPEN, unverified: `audit_log` is still `isMember` and may hold cost fields.** `audit_log` rows carry the full `before` / `after` inventory document of every mutation. `InventoryStore.qml` mentions cost fields, so if the inventory document carries them the exposure item 19 describes for `stock_batches` also exists here, and D-R1 (narrowing `stock_movements`) does not close it. Not checked (needs the real document shape on a device or a prod export). Same fix family as item 19: fetch by role, or move cost server-side.
21. **PR #195 review, OPEN, minor: a LIVE product whose inventory `name` is blank shows `""` in the register.** The inventory document wins while the product exists (PN-19), and a blank string is still a string, so the ledger's snapshot is not used. A data defect, not a register defect; fixing it would make the document no longer authoritative.
22. **PR #195 review, OPEN, minor: some rules guards read `firestore.rules` with regexes tied to its layout** (`SRG-08e` expects the wildcard block to close with a line indented six spaces). A reformat fails the guard with a clear message, never silently passes (it asserts the block was found), so it is left as is.
23. **PR #195 review, note: the last three commits on the branch (`519f2ba`, `298988d`, `fe3a997`) carry the old `lkdwtaher@gmail.com` as the last message line** (they came from a parallel session). The current rule is `allibaas52@gmail.com`. History was NOT rewritten (a force-push on an open PR breaks the reviewer's view); the review-sweep commit carries the right one. Squash-merge, or accept.

**Scheduled:** items 1, 13, 14 and 16 are planned as ONE PR (four commits) in `docs/superpowers/plans/2026-11-11-p1-s4a-followups-one-pr-plan.md`, to be taken right after PR #193 merges. Items 15, 17 and 18 are deliberately not in it (reasons in the plan).

## Atomic ops R5b (2026-11-12): findings and limits, open unless marked

24. **The single-record validators accept `toString`, `constructor` and `__proto__` as an entity name.** Found while writing the R5b tests: `ENTITY_COLLECTIONS[entity]` is a plain object lookup, so `validateMutationRequest`, `validateDeltaRequest` and the lock validators get a function (or `Object.prototype`) back and answer `ok: true` with a non-string `collection`. The request then fails later at `db.collection(...)` and answers a 500 instead of a clean 400. Not exploitable for a write (no such path exists) and the R5b entity lookup uses `hasOwnProperty`. Fix is one line per lookup (`Object.prototype.hasOwnProperty.call`) plus tests; not in this slice (scope).
25. **R5b legacy fallback in `InventoryStore._applyRestock`.** A restock queued by a build that sent no feed op is answered without a feed row, so the device writes the old client row. Remove the `!out.activity` branch (and `RestockFlow.activityText`'s second use) one release after R5b is deployed, then pin that `record` is gone from `_applyRestock`. Marked with a `shortcut:` comment.
26. **The feed row's time is the SERVER's time (D-R5b-2).** A restock queued offline at 09:00 and applied at 17:00 shows 17:00 in the feed; the purchase ledger row keeps the tap time. A phone clock can no longer pin a row at the top. Flip `stampActivity` if the tap time matters more.
27. **`activity_log` still has client writers** (`record` for every other kind, `dismiss`, `markAllRead`, the prune deletes), so it stays on the rules allow-list. It leaves only after add-product, staff and order feed rows also move into operations.
28. **The feed row is skipped when the list is full of newer rows.** `ActivityLog.adopt` refuses a row older than all 50 held (it would be pruned at once). The Firestore doc still exists; the next sync shows it if it is within the newest 50.
29. **PR #197 review: the older `W-20` pair in `functions/test/restockWire.test.js`** ("DataModel routes both Gateway signals..." and "a first restock that is discarded frees the name") share one label. Cosmetic (node:test keys on the whole name). The three R5b cases that made it a triple are renamed W-23..W-25. Rename the pair the next time the file is touched; Skill 163 rule 7 means the first.
30. **PR #197 review, decision left open: the activity ID is not pinned.** The server pins the row's shape, count, product and title, but any literal `act-...` id (and `act-{{sup}}`) passes. It is create-only (an existing doc is a 409, never overwritten) and any member can already write `activity_log` through the rules (item 27), so pinning the id to exactly `act-{{batch}}` would add no protection and would make the server know the client's bind name. A-8 pins "a literal id needs no mint". Revisit when `activity_log` leaves the rules allow-list.
31. **PR #197 review, unverified (confidence 62): the adopted row can vanish until the next sync.** `ActivityLog._fetchFromFirebase` replaces `entries` with its snapshot; a fetch started BEFORE the server wrote the row and answered AFTER `adopt` drops the row from memory (the doc exists in Firestore, the next sync shows it). `record()` has the same window. Needs device timing to confirm; fix would be to merge by id instead of replacing. **Sweep 2 (2026-11-13, by reading the code): confidence 62 -> 85.** `_fetchFromFirebase` assigns `entries = result.items` with no merge, so the window is real. It is NOT new in R5b: `record()` put the row in memory the same way and a stale fetch dropped it the same way, and both versions have the row in Firestore. Not fixed in this PR (a change to the sync path, QML-only tests, out of R5b scope). Proposed small PR: keep a held row that is missing from the snapshot and newer than the snapshot's oldest row.
32. **PR #197 review, qt-qml-review Phase 1 on the changed lines (24 hits, 0 real):** 22 JS-1 (`var`) rejected on purpose, the repo uses `var` 1452 times against 5 `let`/`const` in `qml/model`, and a single converted function would be the odd one out; JS-2 (`!==` read as `!=`) and ORD-1 (an object literal inside a function read as a child object) are linter false positives. Recorded so the next sweep does not redo it.
33. **PR #197 device test: Restock fails with "The server cannot accept this request. This is an app problem" while the PR is open (FOUND 2026-11-13, reproduced by script, root cause confirmed in code; which build was on the phone is not).** The branch's client sends an `activity` op; the server that accepts it is in the same PR and deploys only from `main` after merge and approval. The deployed server (`deployed-main` = `66d3f8d`) answers 400 `unsupported-entity`, a code `FailureCause` words as an app problem. Nothing is written. Main alone is fine. **The wording is misleading, not wrong:** the client did send something the server does not know. **Options (trade-offs in the chat reply of 2026-11-13):** A merge #197, approve the deploy, rebuild (fast; the server change is additive, so old clients keep working and a revert is safe); B manual `firebase deploy` of the branch (one project shared by dev/test/prd, bypasses the approval and the `deployed-main` tag; not recommended); C split #197 into a dormant server PR first, then the client PR (how R2 went before R3/R4; one more cycle; gives a real device test before the client merges); D client replans without the activity op on `unsupported-entity` (rejected by advice: AGENTS rule 4 says never design around version skew, and it adds a permanent branch for a temporary state). **Not changed in code yet: waiting for the choice.**


## Atomic ops AP1, add product (2026-11-13): findings and limits, open unless marked

34. **The inventory doc shape is not validated server-side, so a create with a non-numeric `stock` leaves no ledger row.** `MovementLogic.stockOf` counts a non-number as 0, so `deriveForMutation("create", null, { stock: "12" })` derives nothing, and the doc is stored with the string. Found while writing AP1 (test K-1 pins today's behaviour). Not new: `recordMutation` has the same hole. The app writes numbers (`parseInt`), so only a hand-edited or buggy client can do it. Fix is a shape check for the inventory entity in the shared validators (its own slice, touches every inventory write path); AddProductPlan (AP2) will send a number and its tests prove it.
35. **Opening stock is a `receipt` in the stock register.** The P1 spec has no `opening` kind, and today's add path already writes `receipt` for the same create, so nothing changed (design D-AP-4). The register's receipts column therefore includes the opening stock of products created in the app, and `computeStockRegister` cannot tell it from a purchase. Decide with the CA (P1 design section 8) before S4c whether the printed register needs it apart; the fix is a new kind in `KIND_DIRECTION`, an explicit movement on the create, and a label in the app.
36. **Two products can share a name or SKU.** The SKU generator is client-only (`generateSku`) and there is no uniqueness check on the server or in the dialog (design D-AP-9). Not changed in this arc.
37. **`AddProductDialog` still creates a typed new supplier through the old separate mint** (`SupplierStore.addSupplier` from the inline "add new party" row), exactly the orphan-supplier problem R5a closed for Restock. AP3 takes it (the R5a "Use" pattern); until then it is unchanged.
38. **A product add in flight cannot be refused offline today either.** The REST mint fails and the add aborts with "Could not add product". AP3 keeps that behaviour on purpose (design D-AP-7 option A) and words it; if Taher prefers option B (queue it), the photo and the id shown to the user need their own design.
39. **Two other sessions' branches claim Skill 167** (`feat/2026-11-12-p1-s4b1-register-client-engine` and `feat/2026-11-12-picker-s4-edit-order`). AP1 took 168. Whichever of the two merges second needs a renumber; not done here (not this branch's files). **Resolved in PR #198 (2026-11-16): the register skill is now 172.**
40. **A re-issued product number can collide with a deleted product's surviving history rows, and then every "Add product" fails on the same id** (PR #199 sweep; test K-2, with B-12 and B-13). Nothing deletes a product's `created` transaction or its feed row when the product is deleted (`InventoryStore.deleteProduct` keeps history). If `counters/products` is damaged or deleted (the rules let any member write `counters`) the server re-seeds from the inventory ids; when the deleted product was the highest number, that number is handed out again, and the design's deterministic `tx-c-{{prd}}` and `act-{{prd}}` hit the old rows: 409 `conflict`, nothing written, the counter stays damaged, and the retry mints the same number again. The data is never overwritten, but the user cannot add any product until someone deletes two docs by hand in the console. Needs a decision before AP2 builds the ids: design D-AP-11 (recommended: derive both ids from the operation nonce as well). Not a server change. **DECIDED 2026-11-15 (Taher): the nonce goes into both ids (D-AP-11 = A); AP2 builds and tests it, design section 9. BUILT in AP2 (branch `feat/2026-11-15-ap2-add-product-client-plan`, test S-5: the dead end no longer happens); live only when AP3 wires the client.**
41. **Typed text is not escaped in an `addProduct` operation** (PR #199 sweep; test K-3). Every string of the product doc and the feed row goes through the `{{bind}}` substitution (M6 keeps unbound ones as typed), so a name or description typed with a bound token (`{{prd}}`) is stored as the minted id, and a name typed with `{{$stock}}` puts the token into the feed title, which the server refuses (400 `invalid-activity`), so that whole add fails. Very unlikely by hand, possible by paste. Fix belongs to the AP2 planner (neutralise `{{` and `}}` in typed strings, with a planner test); a server-side escape would change M6 for every op type. **DECIDED 2026-11-15 (Taher): neutralise in the planner (D-AP-12). BUILT in AP2 (`AddProductPlan.neutralisePlaceholders`, tests N-1..N-4 and the monkey M-1); live only when AP3 wires the client. The old path (`InventoryStore.addProduct`) NEVER had this hole (corrected in the PR #201 sweep): it writes with plain `recordMutation` calls and only `operationLogic.js` substitutes `{{...}}`, so a `{{prd}}` name through the old path is stored exactly as typed. The risk exists only once AP3 sends the add as an operation, which is what the neutralise makes safe. Side effect to expect after AP3: a brace pair typed in a name is stored with one inserted space by the new path and byte-identical by the old one.**

## Owner/admin-only writes on every endpoint (2026-11-15, found in the PR #199 sweep)

42. **FIXED in PR #199 (commit `fix(auth)`): `recordOperation` and `recordMutationsBatch` had no role check, `recordMutation` had three.** `recordMutation` refuses a `staff` delete, any `removed_staff` write and an `inventory` delete for every role except owner/admin. The other two handlers derived the role and never looked at it, and their validators accept `staff` delete and `removed_staff` (verified with the real validators: `completeOrder`, `restock` and `addProduct` all accepted them). A token with the lowest role could therefore delete a staff record or plant a tombstone with one POST. Exists since the first operation (September), so it is not new in AP1, and AP1's checkpoint line "no role gate on `recordOperation` (same as `recordMutation`)" was wrong for these three writes. A product delete was already refused inside an operation and a batch (`cascade-delete-not-allowed`), so only staff delete and the tombstone were open. Fix: ONE helper, `isOwnerAdminOnlyWrite`, called by all three endpoints; a refused operation or batch writes nothing. Impact on the app: none (no client sends a staff delete in an operation or a batch; the app deletes staff through `recordMutation`). Test table: `functions/test/index.handlers.ownerOnlyWrites.test.js`, run RED on the unfixed code first (6 of 10 failed), then GREEN. Still open (not this fix): `recordMutation` has no role matrix for every other entity and action (older note above), e.g. a staff role can still create or update inventory, orders and suppliers by design.

## Atomic ops AP2, add product client plan (2026-11-15): findings and limits, open unless marked

43. **`RestockPlan.build` only checks that `now` is a non-empty string.** Found by the AP2 monkey test (M-1): `now: "{{{"` was stored in four docs by the add planner until AP2 required an ISO timestamp. The restock planner has the same shape: `now` goes into the batch, the supplier, the purchase row and (via the server) nothing is checked, and a `now` containing `{{batch}}` would be rewritten into an id. Practically unreachable (`InventoryStore.restock` passes `new Date().toISOString()`), so not fixed here. Fix when RestockPlan is next touched: the same `_ISO` pattern and a refusal `bad-time` (it already has that reason). **PR #201 sweep addition:** a shape regex is not enough even for an ISO string (`2026-13-45T25:61:61Z` has the shape); the fix recipe is AP2's `_realTime` (the value parses AND round-trips to the same second), with the same refusal cases as test R-1 in `addProductPlan.test.js`.
44. **The Add Product dialog may let through values the AP2 planner refuses** (negative or non-numeric price, stock, min stock or cost; tax outside 0..100). Today the old path stores them as typed. Not a bug in AP2 (the planner is dormant); it is AP3's checklist (design section 6): the dialog must stop them with its own message first. **CLOSED 2026-11-20 by AP3b (item 61).**
45. **Skill numbers: FIXED at the PR #201 rebase (2026-11-15).** `main` took 169 and 170 (picker S5a and its #200 sweep), so AP2's entry is Skill 171 in SKILLS.md, SKILLS-INDEX.md and AGENTS.md. Whichever PR merges second renumbers its own entry (same rule as issue 39).
46. **PR #201 sweep (2026-11-15; code review, QML review, ponytail audit, single-threaded).** FIXED in the PR: (F1) `AddProductPlan.build` accepted a timestamp or day that only had the right SHAPE (`2026-13-45T25:61:61Z`, `24:00`, 31 February), so it reached four stored docs; `now` and `date` must now be a real instant and a real day (`_realTime`, tests R-1 +12, R-6, monkey invariant, 3 of 3 effective mutants killed, the fourth proven equivalent over 259203 inputs). (F2) KNOWN-ISSUES 41, the status doc and the test plan said the OLD add path stores a `{{prd}}` name as the minted id; it stores it as typed (only `operationLogic.js` substitutes), and the on-device step that expected the opposite was corrected. OPEN, read and judged, NOT changed: (a) `reflect` can refuse an answer the server has ALREADY committed, and `forAddProduct` says "Nothing was added" for rejections only; **DECIDED 2026-11-16 (Taher, recommended):** on `malformed-results` AP3 refreshes the product list from the server and offers no plain retry (design section 6), and `reflect` must not get stricter to be safe. (b) The restock planner REFUSES text equal to a token while the add planner NEUTRALISES it: two policies for one hazard (D-AP-12 is decided; only worth unifying if a third op type appears). (c) The `qt_qml_lint.py` rule JS-2 reports `!==` as loose equality (3 false positives on this PR); JS-1 (`var`) and STY-1 (no `id: root`) match the house style of 118 of 132 test files and were left. (d) Process: the four commits of this PR carry the committer email `allibaas52@gmail.com` (older instruction); the rebase onto #200 rewrote their SHAs with `--force-with-lease` on explicit instruction, against the checkpoint's own "never force-push" rule. From this sweep on, commits carry `lkdigitalworks@gmail.com`.**

## P1 S4b-1 stock register client engine (2026-11-12): findings and limits, open unless marked

Built: `StockRegisterModel.js` (pure) + `StockRegisterService.qml` (dormant). Design `specs/2026-11-12-p1-s4b-register-client-design.md`, test plan `test-plans/2026-11-12-p1-s4b1-register-client-engine-test-plan.md`.

1. **Nothing is visible yet.** No page and no entry point until S4b-2; the service is pinned dormant by `SRS-04`.
2. **Register and Analysis can disagree on "this month".** The register uses fixed IST (D2); `BreakdownMath.periodWindow` (Analysis) uses the phone's local time. Identical for a phone set to India, different near midnight for any other zone. Every register window prints "(IST)". There is no tenant time-zone setting.
3. **A running period's window ends at the period end, not now (D4).** "This month" says "to 30 Nov" on 12 Nov. Closing equals the balance now because nothing is later. The page must show "as of" from `readAt` so it is not read as a month-end figure.
4. **A 401 may repeat.** On 401 the service calls `ensureFreshToken()` (the one silent door), which refreshes only when the local clock says the token is near expiry. A token the server rejects but the clock trusts (revoked, clock skew) keeps answering 401 on every tap until the session recheck runs. Unverified on a device; it is the cost of not adding a second refresh path (D12).
5. **Up to about two minutes of waiting.** Client timeout 125 s (D10). The page needs a Cancel button; Cancel frees the screen but the server keeps scanning and billing.
6. **The cache is memory only (D9).** An app restart loses it, so the first Load after a cold start always scans the ledger.
7. **The QML test `tests/tst_StockRegisterModel.qml` has not run in the real engine.** Shim-run in Node (13/13). CI is the oracle; a reserved word or builtin difference can only show there (Skill 153 rule 6).
8. **No cross-product totals (D6).** Units differ. A value total waits for `valueAtCost` (S2e) and the CA's layout (S4c).
9. **No emulator e2e from QML to the endpoint yet** (S4a item 9 said S4b adds one): moved to S4b-2, where there is a caller.
10. **`CHECKPOINT.md` on `main` still showed step 7 of the S4a follow-ups unticked although #195 is merged.** Archived with the previous checkpoint; no action.
11. **Dependabot now reports 22 vulnerabilities (1 critical, 10 high, 6 moderate, 5 low)** on the default branch (push response, 2026-11-12; item 18 above said 20). Out of scope here and still not looked at. Open the Security tab; the open PR #178 bumps npm groups.
12. **PR #198 review sweep (2026-11-16), fixed in the PR:** `load()` could strand `loading` on a throw; the status snapshot copied 2xx bodies per chunk; `_fail("window")` was retryable; a stale guard-file comment; the Skill 167 collision with main (now 172). **Unverified on a device:** the per-chunk cost in (2) is reasoned from how Qt's `responseText` works, not measured; first thing to time in S4b-2 with a large register.
13. **S4b-2 must (carried from the sweep):** call `StockRegisterService.cancel()` when the workspace or role changes while a load is in flight (the service drops the answer but stays `loading` until the old request ends, up to 125 s); call `clear()` on sign-out and workspace switch (the cache holds a workspace's whole register in memory); never label `moved` as "moved this period" (it is all-time; use `inTotal` / `outTotal`).
14. **The first four commits of PR #198 carry `taher.lkdw@gmail.com`**, not the current `lkdigitalworks@gmail.com`. History was NOT rewritten (a force-push on an open PR breaks the reviewer's view); the sweep commits carry the right one. Squash-merge, or accept.
15. **Dependabot count on the 2026-11-16 push response: 27 (1 critical, 10 high, 10 moderate, 6 low)**, up from 22 on 2026-11-12. Still not looked at; needs its own PR (dependencies are out of scope for a register slice).

## P1 S2e-1 reason policy + server-stamped cost value (2026-11-13): findings and limits, open unless marked

Built: mandatory reason for loss/theft/destroyed/write_off/gift, `valueAtCost` stamped by the server for the six non-supply outward kinds. Design `specs/2026-11-13-p1-s2e1-reason-policy-and-cost-design.md`, test plan `test-plans/2026-11-13-p1-s2e1-reason-policy-and-cost-test-plan.md`.

1. **The value uses the product's CURRENT cost (`price`), not the FIFO batch cost layer actually consumed.** For stock bought at several prices it is approximate. The right basis needs the purchase-order design Taher deferred.
2. **A missing or invalid cost stamps 0, indistinguishable from a genuinely zero-cost item.** A loss is never refused for it (E6). The register (S4b-2/S4c) must show "value not known" before anyone computes an ITC reversal from these rows; that needs either the unit cost saved on the row or a flag. Not built.
3. **Is the cost GST-inclusive?** Purchases carry no GST detail today, so `price` may or may not include tax. An ITC reversal needs the tax-exclusive value and the rate. Ask the CA; belongs with the P2 tax-identity work.
4. **Reason quality is visible length only.** At least 3 VISIBLE characters after trim: whitespace, every control character (C0 including NUL, DEL, C1 including NEL) and invisible characters (zero-width space/joiner, soft hyphen, word joiner, direction marks, variation selectors, Hangul filler, braille blank, Unicode TAG characters U+E0000-U+E03FF) do not count. History: PR #204 review D-1 (three U+200B used to pass and were stored as an invisible "reason"); second sweep D-1b (the D-1 fix still let three NULs, DEL, C1 controls and runs of tag characters through; probed on the real module before fixing). The rule is a LIST of known invisible code points, not "letters and digits only", and RP-06 pins it over every code unit against an independently written table. Still passing: "xxx", "..." and "---" (a content check would be a guess); a few astral format characters (musical, shorthand and hieroglyph controls); unassigned and private-use code points; a reason made only of lone combining marks (a whitelist needs Unicode property escapes the phone's JS engine may lack, unverified). Free text that has no visible characters is the only thing refused.
5. **Length counts UTF-16 units**, so one emoji counts as 2. Client and server count the same way (parity test), so they cannot disagree.
6. **Derived adjustments have no reason.** A stock edit in the product form is recorded as a server-derived `adjustment` with an empty reason (Taher chose optional). In the register those corrections show without a why.
7. **Nothing sends the required kinds yet (S2e-2).** The policy has run only in tests; the client refuses before queuing, and a server rejection is classed as an app problem. S2 design Q4/Q5 (which screens; whether a manual edit splits into "edit fields" and "change stock") are still open.
8. **The policy is global, not per tenant.** One list in two files plus the parity test. A per-tenant override waits for a real vendor that needs it.
9. **Free-sample ITC may change.** The 57th GST Council (8 Oct 2026) recommended removing the block; my sources say it is not law yet. Re-check before relying on free_sample being a reversal kind; the kind stays valued and optional.
10. **Old rows are not backfilled.** Ledger rows written before this change keep `valueAtCost` 0 or the old value; the ledger is immutable.
11. **`computeStockRegister` does not return `valueAtCost` yet** (S4c).
12. **Not every business is covered by the register law or the model.** Composition dealers (Rule 56(2) excludes them; the feature stays on), manufacturers (the rule also names raw materials, finished goods, scrap and wastage; no product class exists), service-only vendors (no stock; the S4b-2 entry should hide without inventory), vendors outside India (fixed IST periods), per-tenant business type (none).
13. **Skill numbering.** #198 (Skill 172) is merged to `main`; this slice is Skill 173. Rebased onto `main` @ `db64115` on 2026-11-17 with no conflict (only this branch's own three commits were replayed; the squash of #198 has the identical tree).
14. **17 existing tests needed their fixtures fixed** (7 lines in 6 files) because they recorded a required kind without a reason; any open branch with a new test doing the same will fail until it adds one.
15. **The server still validates a client `valueAtCost` it then ignores.** A negative or non-number value is refused with `invalid-movement-value` (a terminal 400 that loses a queued write) although the stamped kinds overwrite it anyway. Kept for old clients; the S2e-2 pickers must send NO `valueAtCost` for the six stamped kinds. Found in the PR #204 review sweep.
16. **A derived row has value 0 even when stock leaves.** Deleting a product that still has stock writes a server-derived `adjustment` of minus the stock with `valueAtCost` 0 and no reason, so a bulk disappearance is not valued for an ITC reversal. The register (S4c) must show those as "not valued"; S2e-2 should decide whether a delete with stock asks for a reason and a kind. Found in the PR #204 review sweep.
17. **DECISION for S2e-2: a required kind sent without a real reason is silently DEGRADED by `InventoryStore._movementsFor`, not refused** (PR #204 second sweep). That function drops any movement the validator rejects and lets the server derive a reasonless `adjustment` (S2d principle: the label may degrade, the stock change may not). With S2e-1 the validator also rejects `movement-reason-required`, so `deductStock(id, 2, cb, false, "theft", "")` would deduct the stock and record an unreasoned adjustment: the theft loses its classification and never reaches the ITC-reversal view. Nobody sends such a kind today (grep: no caller), and the picker is meant to block first, so it is latent. Pinned by `test_movementsFor_a_required_kind_without_a_real_reason_degrades_today` and a CAUTION comment at the function. **Recommendation: refuse in the store** (callback `{ ok: false, error: "reason-required" }`, nothing queued) for kinds where `StockMovements.reasonRequired` is true, because a silent downgrade of a loss is worse than asking again. Cost: the person cannot book the deduction until they type a reason; a fire-and-forget caller (`creditStockNoBatch`) has no callback to tell. Taher decides with the S2e-2 design.
18. **UNVERIFIED: how Firestore stores a reason with a lone surrogate or an embedded NUL** (PR #204 second sweep). (a) `StockMovements.make` trims and cuts a long reason with `substring(0, 500)` (predates this PR), which can split an emoji pair and leave a lone high surrogate; the server only checks `length`. (b) A reason such as `"\u0000abc"` now passes the validator (3 visible letters) and is stored with the NUL inside (the server stores the trimmed text as typed). Whether Firestore through the Admin SDK rejects, repairs or stores either string was NOT checked here, and a rejection would be a failed transaction on a queued stock change (a 5xx, retried). Needs a two-case emulator test (a reason ending in `\ud83d`; a reason with a NUL inside). If either fails: drop a trailing high surrogate in `make`, and on the server store the text with control characters removed (decision: the policy would then store what a person can see). Low likelihood both ways (an emoji exactly at the 500-unit cut; a NUL needs a hand-made request).
19. **The first five commits of PR #204 carry `taher.lkdw@gmail.com`**, not the current `lkdigitalworks@gmail.com`; the second-sweep commits carry the right one. History was NOT rewritten (a force-push on an open PR breaks the reviewer's view). Squash-merge, or accept.

## Atomic ops AP3a, add product wired to the operation (2026-11-16): findings and limits, open unless marked

47. **The Add Product dialog's inline supplier row still mints the supplier BEFORE the add** (`SupplierStore.addSupplier` on the dialog's old "Save"). The add itself is now atomic and creates a supplier typed as a NEW name inside the operation, but a supplier saved through the dialog's own row first is a separate write: if the add then fails, that supplier stays. AP3b replaces the row with R5a's "Use" pattern (nothing minted until the add). Related limit: a QUEUED add (slow link) gets no photo, because the photo needs the product id and an id exists only in a live answer (design D-AP-8); the toast says "Add its photo from the product page". **CLOSED 2026-11-20 by AP3b (item 61).**
48. **Fractional opening stock in the Purchased analytics (design D-AP2-7).** The new `created` history row stores the exact stock (2.5), where the old row showed `parseInt` (2). Anything that sums `created` quantities now sees the fraction. Found while wiring; not changed: the exact value is the correct one and the old rounding hid a mismatch with the product and batch. Check the analytics screens once on a device.
49. **e2e emulator suites go online for the add and point `Gateway.operationFunctionUrl` at the emulator** (design D-AP3-10). Six files changed. FIRST RUN WAS RED (29 of 71): the scoped `AuthService.isOnline = true` flip runs `AuthService.init()` when `AuthStore.isAuthenticated` is false (the e2e files set `idToken`/`uid`/`tenantId` directly), `init()` -> `AuthStore.loadSession()` -> `clear()` wiped the fixture, and `Gateway._sendOperation` returned silently on the empty token. FIXED in the PR #203 sweep (2026-11-16): each helper saves the three fields, flips, restores at once; `functions/test/addProductE2eHelpers.guard.test.js` pins it (E2E green on 83ed1e0). The flip stays a test-side workaround for D-AP-7; a shared e2e helper that does it once would replace six copies.
50. **`InventoryStore.nextProductId` has no production caller any more** and is kept only because `operationLogic.addProduct.test.js` R-1 pins the server counter's id format to its body. Delete both together (a small cleanup, any time).
51. **KNOWN-ISSUES 44 is still open** until AP3b: the dialog can still send a value the planner refuses (negative or non-numeric price, stock, min stock or cost; tax outside 0..100). AP3a shows the planner's own text for it (design D-AP3-2), so nothing is stored wrongly and nothing fails silently, but the person learns it after the tap. **CLOSED 2026-11-20 by AP3b (item 61).**
52. **Skill numbers.** `main` had Skill 171 as the last one when AP3a was cut; AP3a first used 172 and 173. `main` then took 172 (PR #198) and 173 (PR #204), so when this branch was rebased onto `main` (2026-11-17) AP3a was renumbered to Skills 174 (wire) and 175 (chat PR and CI). Whichever PR merges second renumbers its own entry (same rule as issues 39 and 45).
53. **Replayed live answer and the photo (PR #203 sweep).** When the live answer is an idempotent replay, `applyAddProductResults` leaves the product out and re-reads the inventory, but the dialog still starts the photo upload for the returned id. The server has the product, so the upload succeeds; `PhotoQueue.photoUploaded` -> `applyPhotoIds` may find no local row until the re-read lands, so the photo id shows after the next sync. Rare (needs a lost answer inside the await window), self-healing, not changed.
54. **`ProductPhotosE2E` and `StockBatchStoreE2E` do not seed `SupplierStore`** (PR #203 sweep), so their `_createProduct*` adds by `fixture.supplierName` create a NEW supplier doc on the first add (the old code did too). Seeding could change batch-supplier assertions in StockBatchStoreE2E, so it was left; seed both in AP4 together with a CI run.
55. **PR #203 sweep tool notes.** qt-qml-review lint on the changed lines: `JS-1` (`var`, 89) and `BND-1` (`property var` maps `_addSettled`/`_addNames`, same as `_restockSettled`/`_restockNames`) match the codebase convention, not changed; `ORD-1` in `tests/tst_AddProductFlow.qml:171` is a false positive (object literals in a function). ponytail-audit: `nextProductId` (issue 50) is the only dead production code left; kept on purpose while bulk import still client-mints, delete with the R-1 pin when it moves.
56. **PR #203 sweep 2 (fresh session, same day).** FIXED in the PR: a picked photo was dropped silently when the add came back queued, unconfirmed, or the photo queue refused it (only a `console.warn`); the toast now says so through `AddProductFlow.doneText` (pure, tested in Node and in the QML twin; the dialog and store wiring is pinned by `addProductFlow.test.js` G-2). Also FIXED: the red `PR Test Summary Comment` job (stale `SKILLS-INDEX.md`, Skill 175 rule 7). NOT fixed, accepted: (a) `InventoryStore._addSettled[key]` is set on every live answer that is not queued, and is cleared only when Gateway's signal for the same key follows; a `bad-request` answer (no item queued, no signal) leaves one small entry for the launch. Never reachable from `addProduct` today (it always sends one to 12 ops); delete the entry in the callback if that ever changes. (b) `AddProductDialog.productCreated()` has no listener anywhere in `qml/` (dead signal since before AP3a); harmless, remove with the dialog rework in AP3b.
57. **S5b (2026-11-16, plan `plans/2026-11-16-product-picker-v2-s5b-one-stock-rule.md`).** FIXED: 28a, 37a, 39a (the sheet, the `+` stepper and the Save check read one ceiling, `Edit.ceilingFor` over `NP.ceilingOf`), 24c (New Order's stepper reads `NP.ceilingOf`), 30 and 43c (the legacy catalog seed, `catalog` and `_rebuildCatalog` are deleted). OPEN, judged, not changed: (a) a product that left the catalog is skipped by the Save check on purpose (completion refuses it later, items 6 and 28c); DECIDED (Taher, 2026-11-16, "as recommended"): skip (plan Q1). (b) Save on an order that has no `products` array stored `products: []` and `items: 0`; FIXED in the PR #202 sweep (item 58 F2); the rest of it is item 59 (plan Q2 DECIDED: accept and track). (c) New Order `trySubmit` still compares raw `inv.stock`; the same answer for whole quantities (plan Q3 DECIDED: stays raw). (d) A row with a blank product id can no longer be raised with `+`. (e) Process: the reserved-word guard caught `short` as a field name; a new helper name must not be a JS reserved word. (f) Commit email: the task prompt says `dextran52@gmail.com`, item 45-era notes say `lkdwtaher@gmail.com` / `lkdigitalworks@gmail.com`; S5b commits carry the prompt's.
58. **PR #202 sweep 1 (2026-11-16; code review, QML review, ponytail audit, single-threaded; commit email `tsadmin@gmail.com`).** FIXED in the PR: (F1) Save of an UNCHANGED completed order was refused with "need N more" when the order held two lines of one product (3+2, stock 0) or a line of 2.5 (stock 0 or 0.5): `ceilingFor` read only the FIRST original line and floored it while the save check groups per product (S5b-D4); the pre-S5b per-line check passed all of these. Now `heldAtCompletion` adds ALL original lines exactly as booked, `stepUp` floors its cap (EOP-32 had pinned `2.5 + 2.5 = 4`, now 4.5; EOP-30, EOP-33 and EOW-11 followed; new EOP-40..43, EOW-26). (F2) Save of an order that never stored a `products` array wrote `products: []`, and `OrdersStore.buildOrderUpdate` recomputes total and items whenever that key is present, so its total and items became 0 on any save. Now `Edit.lineFields` makes the dialog send neither key for such an order that still has no rows (EOP-44, EOW-27, two QML cases in `tst_OrdersStore_mutations`). Why the S5b replay missed both: EOW-22 generated one line per product and whole numbers only. DECIDED (Taher, 2026-11-16, "as recommended"): Q1 skip a gone product at Save; Q2 accept the lineless-order rest and track it (item 59); Q3 `trySubmit` stays on raw stock; (F3) New Order's cart stepper: a `+` on a row whose product just ran out DELETED the row and its discount (the clamp gave 0, 0 removes), and a `+` on a row above a fallen ceiling pulled it down, silently; both broke Skill 176 rule 3 and Edit Order's `stepUp`. Now `NP.stepQty`: `+` never lowers or removes a row (trySubmit still refuses an over-stock cart), `-` takes exactly one off (before it jumped down to the ceiling); NOP-36, NOP-37, NOW-18, EOW-24. Q4 (F4) Save keeps the whole-unit rule although completion compares RAW stock, so a pending line of 2.5 with stock 2.5 completes but cannot be saved untouched until it is lowered to 2 (only orders made by the pre-S5b stepper can hold such a line). Numbers: this PR was rebased onto `main@591077e` (2026-11-16) after #198, #203 and #204 took Skill 172 to 175 and items up to 56, so its skill is **176** and its items **57 to 60** (they were 172 and 47 to 50 while the branch was written).
59. **OPEN, pre-existing, found in the PR #202 sweep (F2):** `OrdersStore._normalizeOrder` recomputes subtotal, discount, tax and taxBreakdown from the lines on EVERY update, so an order with no lines (never stored, or empty after a full return) gets them zeroed by any `updateOrder`, even a status change; only total and items are kept (the `prods.length > 0` fallbacks). Not touched: a fully returned completed order has empty lines on purpose and its totals come from the ledger, so a fix (keep the stored values when there are no lines) needs its own slice with tests over both shapes.
60. **PR #202 sweep 1, judged, not changed:** (a) `NewOrderPicker.availableFor` returns a fraction when the cart holds a fractional quantity (stock 5, cart 0.5 gives 4.5); no bad outcome found (the sheet steps whole units and `applyPlan` re-checks), only the comment "whole units" is loose. (b) was New Order `changeQty` lowering or deleting a row: FIXED, see F3 in item 58. (c) The Save check fails OPEN for a product the catalog reader cannot return (gone, or a throwing reader), `stepUp` fails closed; both follow plan Q1 and completion refuses later (items 6, 28c). (d) A line with a blank product id cannot be raised with `+` (S5b-D3); it can still be lowered or removed.


## P1 S2d-2 kind hint for server-derived rows (2026-11-18): findings and limits, open unless marked

Built: optional `kindHint` on `recordDelta`, so a clamped imported-order deduction is a `sale` in the ledger. Design `specs/2026-11-18-p1-s2d2-derived-kind-hint-design.md`, test plan `test-plans/2026-11-18-p1-s2d2-derived-kind-hint-test-plan.md`, Skill 177.

1. **Old rows stay `adjustment`.** Imported orders completed before the functions deploy are `adjustment` in the immutable ledger and show as stock corrections in the register. Not backfilled (a correcting pair of rows would invent history). Visible as `adjustment.out` for dates before the deploy.
2. **The hint is dropped silently by an old server.** Until functions are deployed, the row is still `adjustment`; nothing fails and nothing warns. Deploy functions first.
3. **A hinted call whose direction does not match the applied change becomes `adjustment`** (never refused, by design H3). If a future caller passes the wrong kind, only the register's column reveals it. The wiring tests pin the one caller today (`completeImportedOrder`, `"sale"`).
4. **Client and server report different codes for a faulty movement.** The client checks the pieces of a movement in a different order from the server, so a monkey case with two faults gets two codes. Both sides refuse; found while writing KC-3, pre-existing, test relaxed to "both refuse". Not fixed (a code difference changes nothing a person sees).
5. **The hint is used only in clamp mode.** Exact mode keeps explicit movements. A future clamped caller with another kind (for example a clamped return) must pass its kind to `deductStock`/`creditStockNoBatch` and the hint list must allow it.
6. **Two clamped deductions with different hints do not merge** (one outbox item each). Today only one caller exists, so this never happens; it matters if a second clamped kind is added.
7. **Commit identity.** The first three commits of this branch carry `lkdwtaher@gmail.com` (the task prompt of that session). The review sweep of 2026-11-20 and every later commit carry `tsadmin@gmail.com` in the message, as the task prompt of that session says. The repo's older notes name other addresses (item 14 of the S4b-1 section: `lkdigitalworks@gmail.com`). Taher to say which one stays; history is not rewritten.
8. **CA questions are written but not sent.** `docs/superpowers/CA-QUESTIONS.md` lists 17 questions (4 blocking). Until a CA answers, S2e-2 pickers and S4c print layout stay unbuilt, and these defaults stand: opening stock as `receipt`, optional reason for free sample and adjustment, cost = product cost price.

9. **A clamp can RAISE a stock that is already below its bound (found in review sweep 1, KH-21).** `applyDelta` clamps `stock + delta` up to 0, so a deduction of 3 on a stock of -2 ends at 0: the applied change is +2. A `sale` hint then contradicts the direction and the row degrades to `adjustment` +2 (correct, pinned by KH-21). Stock below 0 cannot come from the app (every path floors or clamps at 0); only hand edits or very old data. Not fixed: the clamp is the shared rule for every clamped delta, and raising to 0 is its existing behaviour.
10. **`kindHint: null` is accepted on a delta call and a delta op, refused on `recordMutation`, the batch and mutation ops (judged, sweep 1, pinned by KH-22 and KH-15).** Refusing a null on the op would turn a harmless null into a lost atomic order completion; the client never sends one (JSON drops `undefined`). Left asymmetric on purpose.



## P1 S4b-2 stock register page on the phone (2026-11-20): findings and limits, open unless marked

Built: Profile "Stock register" row (owner, admin, manager), overlay page, period chips, on-demand load, per-product rows with per-kind detail, warnings, "Show all products". Design `specs/2026-11-12-p1-s4b-register-client-design.md` section 8. Test plan `test-plans/2026-11-20-p1-s4b2-register-page-test-plan.md`. Nothing here was built or run (rules of the project); CI runs the QML twin, the Node suites run in the sandbox.

1. **No emulator e2e from QML to the endpoint yet.** The page, the service and the engine are proven in pieces (Node vm, fake XHR, real server math in S4a); the first end-to-end case that signs in on the emulator and loads a register is still missing. Next slice.
2. **Custom range is two typed `YYYY-MM-DD` fields.** Chosen over a date picker to keep the slice provable in Node; clumsy on a phone keyboard. A date picker (`InlineDatePicker`) is a follow-up; the engine already takes days, so only the page changes.
3. **The page was never painted by a human.** Layout, truncation of long product names (`elide`), the nested horizontal chip scroller inside the vertical list header, the Switch scale (copied from OrdersPage) and the Back key are device-only checks (test plan, on-device section).
4. **The whole answer is turned into a ListModel in one loop.** A shop with several thousand products may stall the UI for a moment on load or on "Show all products". Not measured. If it shows, append in chunks or page the answer.
5. **Closing the page does not cancel a running load** (judged). The scan is billed anyway and the answer is kept by the service for the next open. Cost: the person can come back to a spinner. Workspace or role change does cancel and clear.
6. **Role check is client-side too.** The row and the page are hidden for roles the server would refuse; the server stays the authority. A role that changes while the page is open resets it and closes the overlay (Main `onRoleChanged`). Not provable on a device without a non-owner login.
7. **Memory use.** The service keeps the last answer per window until sign-out or a workspace change (`clear()` is now called on sign-out). Several large windows in one session stay in memory.
8. **Value columns, share, print and export are not here** (S2e cost snapshot is not shown, S4c waits for the CA answers).
9. **The overlay page is created at app start** (like the staff overlay). It does no work until used, but it is one more item in the start-up tree.
10. **Commit identity.** This branch uses `allibaas52@gmail.com` (the session prompt); earlier PRs used other addresses and were not rewritten.
11. **Skill number.** This PR uses Skill 181 (it was written as 178, then 180; main took 178 to 180 and was rebased onto on 2026-11-21). If `main` takes 181 meanwhile, renumber only the register skill's own references, run `node .github/scripts/skills-index.js --write`, and grep `Skill 18[01]` in AGENTS.md, README.md and docs.
12. **The page file is still about 420 lines** (the header block of chips, custom fields, buttons, error, warnings and summary lives in one `ListView.header`). The row was split out (`StockRegisterRow.qml`); splitting the header into `StockRegisterHeader.qml` is the next tidy-up, deferred because every extra file is another unpainted wiring risk this slice.
13. **qt-qml-review lint was not run** (the skill needs its own tooling; sandbox rule: no Qt tools). Reviewed by hand against the qt-qml rules: no `QtQuick.Window` import, no import versions, `required property` on delegates, named handler functions, no `Layout` anchors mixed. CI QML tests do not load this page; only the device pass does.

14. **Other overlays can cover the login page after a forced sign-out (found in the #209 review, not fixed here).** Profile, Staff and Activity overlays are `z: 200`, the login page `z: 100`, and none closes on `onSignedOut`. A forced sign-out (revoked session) with one of them open leaves it on top. The register overlay is fixed (it closes in `onSignedOut`). Fix for the others: close them in the same handler, or call `_closeAllForWorkspaceChange()`; needs its own wiring pin and a device check (test plan step 24).
15. **The register page's clock was set once at app start (fixed in #209).** `refreshPeriod()` is now called by Main when the overlay opens. A shown answer keeps its own period caption until the next Load, by design: it states which dates it covers and when it was read.
16. **Typing `-` on the Custom date fields is unverified on Android.** The fields use `Qt.ImhPreferNumbers`; iOS shows numbers and punctuation, Android may show a plain numeric pad. Test plan step 26. Date picker follow-up if it fails.
17. **A failed or refused reload replaces the answer on screen (decision, pinned by SRW-24/25).** The old answer is still in the service memory: choose another chip and come back, or reload. Judged better than showing old numbers beside an error in a statutory report.
18. **Review sweep also fixed:** quantities were elided on narrow phones (now shrink to fit), `asOfText` could print "NaN" for a read time past the Date range, and a skill renumber after a merge can rewrite another skill's references (seen in this PR; Skill 181 rule 12).

## Atomic ops AP3b, the Add Product sheet (2026-11-20): findings and limits, open unless marked

61. **AP3b closes items 44, 47 (the supplier part) and 51, and 56(b).** `AddProductFlow.fromForm` stops every value the planner refuses; the typed new supplier is held by "Use" and created inside the add operation; the dead `productCreated` signal and `getSellingPrice` are gone. STILL OPEN from 47: a queued add gets no photo (needs an id). Design `specs/2026-11-20-ap3b-add-product-dialog-design.md`. **Decisions waiting for Taher (vetoable in the PR):** D-AP3b-2 whole-number stock (do you sell by weight or volume?), D-AP3b-9 selling below cost refused (clearance items?).
62. **The Edit Product sheet still reads numbers leniently and has no limits** (`EditProductDialog.qml` `parseFloat` / `parseInt` in the pills and in the save, around lines 220, 430, 452, 1061, 1066): `12abc` is 12, `2.5` stock is cut to 2, a 30-digit price is kept. Same bug class as item 44, found while reading for AP3b, NOT changed (scope). Fix: reuse `AddProductFlow.moneyFromText`, `wholeFromText` and the limits in an `EditProductFlow`, with the same vm test.
63. **`AddProductDialog` has no role guard of its own** (`RestockDialog._confirm` has one as defense in depth). The Add button is hidden by `InventoryPage.canManageInventory` and the server refuses a non-owner/admin write (AP1 sweep), so nothing is reachable today. Not changed.
64. **UNVERIFIED on a device:** that `maximumLength` cuts a PASTED text on every platform (RestockFlow's own comment says it may not), and that `Qt.ImhDigitsOnly` is only a keyboard hint (a desktop keyboard can type anything). `fromForm` refuses an over-long text or a non-digit anyway, so the worst case is a message, not bad data. Test plan steps 13 and 14.
65. **Pre-existing add-sheet rules kept as they were:** a selling price below cost is refused; markup mode rounds the price to a whole rupee, but (sweep 1 of PR 207, item 67) never below the cost, so a cost of 0.40 with 0% markup now gives 0.40 instead of a refused price of 0; a selling price of 0 is refused. See D-AP3b-9.
66. **Process notes (AP3b).** The sandbox lacks `node-mocks-http`, so 11 handler suites fail to LOAD there (also on `main`); `npm i node-mocks-http --no-save --no-package-lock` in `functions/` lets the whole suite run locally (2021/2021). `sheetBusyOverlay.test.js` SB-4 pinned the old submit text and was updated to the new equivalent invariant. Skill and item numbers: `main` was at Skill 176 / item 60; PR #205 took Skill 177, so this PR's skill is 178 and its items 61 to 66; whichever PR merges second renumbers its own.
67. **Review sweep 1 of PR 207 (2026-11-20), fixed in the PR:** (a) the markup pill showed a selling price that Save refused as over the limit (cost 1000 at a markup of 100000000 showed 1000001000); (b) markup mode could round a price BELOW the cost (cost 10.40 at 0% gave 10, Save said "Price < cost" for a zero markup); (c) a stock, reorder, cost or price over its limit was reported as "not a whole number" or "not valid" with no hint about the limit; (d) the answer handler is outside the try/catch around the call, so a throw in `setLastUsed`, the photo queue or the toast skipped the toast and the close, leaving the form filled for a second, duplicate add; (e) `qsTr("New: ") + name` could not be translated as one string. Now: one resolver (`_resolvePrices`) feeds Save and the pill (a grid test proves they agree), the markup price is floored at the cost, "too large" has its own texts that name the limit, each side effect is guarded and the close is in a `finally`, and the label is `qsTr("New: %1")`. Tests FM-12b, FM-12c, FM-12d, FM-13b, SB-17, SB-18 and two QML twin functions; 10 hand mutants, all killed. Decision for Taher (vetoable, D-AP3b-10): the floor changes only results that were refused before; the alternative `Math.ceil` would change accepted prices (cost 100 at 10.4% would become 111 instead of 110).
68. **OPEN, for Taher and the CA: money fields accept more than 2 decimals.** Cost "1.23456" and price "2.34567" pass `moneyFromText` and are stored as typed; nothing downstream rounds them (checked `AddProductPlan` and the server apply). Stock value is then quantity times a 5-decimal cost, a fraction of a paisa in the ledger and in reports, and the pill (`toFixed(2)`) shows a different number from the one stored. Options: (A) refuse more than 2 decimals (clean books; refuses a price of 0.125 per gram); (B) round to 2 decimals at Save (silent change, the thing AP3b removed elsewhere); (C) keep (no change; fractions of a paisa in totals). Not changed here because it is an accounting decision. Recommended: A, once the weight/volume question (item 61) is answered, since both decide how small a price can be.
69. **Not checked in sweep 1 of PR 207:** the cost and price fields have no `maximumLength` or numeric keyboard hint (only stock and reorder got them), so a 400-digit paste is accepted into the field and refused at Save with the new "too large" text; the real dialog and every on-device behaviour (no Qt here, CI and a device are the oracle).

## Product picker S5c (2026-11-20): findings and limits, open unless marked

70. **S5c (2026-11-20), OPEN, not changed (out of scope):** other touch targets under 44 dp found while moving the steppers: (a) the "Manage channels  ›" link in `NewOrderDialog` is 28 dp tall; (b) the Edit Order price field and the New Order price and discount fields are about 31 dp tall (a text field, so tapping needs care, but it is a thumb target); (c) the sheet's category chips and filter pills were sized in S2, not re-measured on a device. Goes to S5e with the font-scale pass. **S5e-3a (2026-11-22): (a) FIXED** (the link is 48 dp; its own `text` is the spoken name without the chevron), **(b) FIXED** (`Layout.minimumHeight: dp(48)` and a centred number on the four fields; they still grow with the font). (c) was closed for the chips in S5e-1. Not seen on a device: checks 169 to 171.
71. **S5c, OPEN, pre-existing, not changed:** `_allDialogs()` is a list, not a stack. When two listed dialogs are open at once (for example `stockErrorDlg` over `newOrderDlg`) Back closes the one earlier in the list, which may be the one underneath. `confirmReturnSheet` and `staffActionSheet` are appended by hand in the caller that handles them. A real stack (push on open, pop on Back) is a bigger change with a wide blast radius; left for its own slice.
72. **S5c, device only, OPEN:** the Edit Order controls row (price, stepper, remove) is the largest layout change of the slice and was never seen on a screen. Check 121 at 360 dp and at the largest system font. If the row overflows at a large font, the fix is a wrap (price field above the stepper), not smaller targets. Also unmeasured: card height growth with 20 lines (about 56 dp per New Order line, about 50 dp per Edit Order line).
73. **S5c, judged:** `PickerGuards.isRepeat` uses wall-clock time (`Date.now()`); a backwards clock jump never swallows a press (PGD-04), a forward jump simply ends the window. A monotonic timer would need a `Timer` or `Qt.callLater` object per gate: more code for no observable gain.

## Atomic ops NO1, create order server operation (2026-11-21): findings and limits, open unless marked

74. **NO1, OPEN, not changed (judged):** the order mint seeds by listing the whole `orders` collection when the counter doc is damaged or an id collides (`seedFromIds`, `listDocuments`). A healthy counter never lists (test B-8). A tenant with tens of thousands of orders pays that listing once per damaged counter. A counter-only heal would change the engine for every op type; not worth it until a tenant is that large.
75. **NO1, OPEN, for NO2:** the server checks the STRUCTURE of a createOrder but not the order's fields (D-NO-5b, tests S-1 to S-5; K-1 and K-3 are closed), and typed text with a bound token is substituted (B-16: a customer typed `{{ord}}` is stored as the id). The NO2 planner must pass every typed string (customer, notes, email, phone, line names, channel) through the same `neutralisePlaceholders` as AP2 and its tests must run the real validator.
76. **NO1, FIXED in the PR #208 review (was: judged):** an order id with an embedded token (`X-{{ord}}`) was accepted (K-4), and so were an empty doc (K-1) and stock deltas riding along (K-3). `checkCreateOrder` (D-NO-5b) now refuses all three with `invalid-order`; the earlier "second source of truth" worry does not apply because only the structure is checked, never the order's fields.
77. **NO1, OPEN, product question (design Q-NO-4):** a new order writes no Activity feed row today; `order_deleted` is the only order kind. Left as is; the operation must not invent one.
78. **NO1, OPEN until step 4:** the bulk order import still mints `ORD-` numbers from `counters/orders` over REST (`mintCounterBatch`). It writes the same counter doc as the server mint; the collision probe and one-jump heal cover the race (B-5, B-6, B-11). The guard pins its format. `counters` leaves the client-writable allow-list only after import, staff and the single add have all moved (ATOMIC-OPERATIONS-STATUS G11).
79. **NO1 review, OPEN, product question (owner 2026-11-21, Q-NO-3):** the owner answered "currently there is no activity allowed in offline". Read from the code that day: true for a new order (the REST mint fails) and for add product (D-AP-7, `AddProductFlow.OFFLINE_TEXT`), NOT true for a restock or an order completion: `Gateway.recordOperation` returns `queued` when offline and `OutboxStore` keeps the item until the phone is online. NO3 refuses only the new order offline (decided, option A). If the owner wants NO offline activity at all, that is a separate, larger change: the queued restock and completion items of phones already in the field would have to be drained or migrated first, and a shop with a weak signal could no longer sell. Needs an explicit decision, not an assumption.
80. **NO1 review, process, FIXED going forward:** the three first commits of PR #208 carry `dextran52@gmail.com` (CHECKPOINT line 4 cited a task prompt of 2026-11-21); the project rule is `allibaas1998@gmail.com`. History is not rewritten (a force-push on a PR under review hides the reviewer's view); the review commit and every later one use the project email; CHECKPOINT now says so. If the PR is squash-merged, set the email in the squash message.
81. **NO1 review, judged:** `qt_qml_lint.py` was run on the files NO3 will touch (`OrdersStore.qml`, `Gateway.qml`, `OutboxStore.qml`): 339 JS-1 (`var`), 14 BND-2 (`items =` on a `property var`), 13 ORD-1, 13 BND-1, 3 LDR-3. All are the project's established style or intended patterns; nothing was changed and no QML is in this PR. Lint only: the deep QML analysis of those files belongs to the NO3 review, where the wiring is written. `qmllint` is not installed in the sandbox (rule: no Qt tools here).
82. **NO1 review, judged:** after D-NO-5b a VALID createOrder cannot be made to fail inside the transaction, so the real-Firestore e2e can no longer show a rolled-back order number with a valid request. Rollback of the engine is proven on the strict fake DB (B-12, via `runUnchecked`) and on the emulator for the restock and add-product operations, which share `applyOperation`.
## Product picker S5d (2026-11-21): findings and limits, open unless marked

83. **S5d, OPEN, decided by device check 134 to 136: the rebuild floor still grows with the catalog.** After the cart index, one sheet rebuild is about 3 ms at 500 products, 12 ms at 2 000, 32 ms at 5 000 and 130 ms at 20 000 (Node, any cart size; before S5d with 60 lines: 13, 54, 127, 514 ms). A stepper tap rebuilds ALL of it although it changes one row. QML's V4 is slower than V8, so 5 000 products may cost 150 to 350 ms per tap on a low-end phone. The next lever is a delta path for a tap (re-classify only the touched product, refresh totals, `canCommit`, the draft clamp and the line limit for the disabled rows). It has a wide blast radius, so it is NOT built before a device says it is needed: build it if check 134 shows a tap slower than about 100 ms at the shop's real catalog size.
84. **S5d, OPEN, unmeasured: the first open and every filter change append EVERY row to the `ListModel`** (`_syncList`: `clear()` plus `append` per row; only taps use the cheap `set` of changed rows). At 20 000 products that is 20 000 appends before the slide-in. The bench has no ListModel in it, so there is no number. If a device shows it, the fix is a row cap with a "search to see more" line, not windowing. Same device checks.
85. **S5d, judged: limits of the bench (`scripts/bench/pickerBench.cjs`).** (a) V8, not V4: floors, not phone figures; ratios carry over. (b) Edit Order's "before" is understated: the real pre-S5d hooks called `ListModel.get` twice per product per rows, which allocates QML wrappers; the bench copies rows from a JS array. (c) The outbox scan and the batch scan copy the SHAPE of the store lookups, not their data. (d) It is a tool, not a CI gate: a time threshold would flake on shared runners. The gate is a count (S5D-06). (e) It exits 1 if the indexed and the scanned build ever return different views, so it also checks correctness.
86. **S5d, FIXED here: the cart scan.** `inOrderQty` and `availableFor` walked the whole cart for every product, twice (N x L, 83% of a 60-line rebuild); Edit Order also rebuilt its line list from the `ListModel` on every call and walked the original lines of a completed order. Now one index per build (plan S5d-D1). Fallback to the scan outside a build or when the scope cannot be made.
87. **S5d, OPEN, found while measuring, NOT fixed (shared store): `OutboxStore.hasQueuedOperationFor` is scanned per product.** The sheet calls `hasQueuedRestock(id)` for every product, and each call walks every queued outbox item. 5 000 products with 200 queued items cost 5 ms; with 1 000 items 26 ms; with 3 000 items 85 ms (Node), 294 ms at 20 000 products. A shop that has been offline for days queues thousands. Same shape as item 86 and the same fix (one index per build, here "ids with a queued restock"), but the store is shared by other screens, so it is its own PR. Not on the critical path of any current device report.
88. **S5d, judged: `endBuild` runs in a `finally`; `beginBuild` always rebuilds the index.** A scope can therefore not outlive a build or carry one build's order into the next (S5D-07, SHEET-47). The two properties of each dialog are plain `property var`, not an object mutated in place, so QML's own change tracking stays out of it. Never confirmed by a QML run in this chat (CI runs the twins; the glue runs in a Node sandbox against the real text).
89. **S5d, judged: the three survivors of the first mutant run.** NP-3 was a real gap (fixed, S5d test plan). NP-10 and PM-5 are equivalent and named in the test plan.
90. **PR #210 sweep (2026-11-21), FIXED here (F1): an index was trusted for ANY rows.** `cartQty(lines, id, index)` and `heldAtCompletion(original, id, index)` used whatever index they were handed, so an index of another list, a stale one, one made for the other quantity key (cart `qty` versus original `quantity`), or `{ qtyIndex: true, sums: [] }` (`typeof [] === "object"`) answered with a wrong number, and a too-low "in the order" count means the sheet offers MORE stock than there is (probe: 7 and 9 instead of 5 and 4). The dialogs never pass such an index today, so nothing was wrong on a device; the precondition was written in a comment and not enforced, in the stock path. Now `qtyIndex` remembers `rows` and `field`, `NewOrderPicker.indexFits(index, rows, field)` trusts it only for those very rows (identity) and that key, an array `sums` is refused, and every other case scans exactly as before S5d. Tests: NOP-41 rewritten, NOP-43 new, EOP-45 and EOP-46 updated ON PURPOSE (they pinned "the index answers over different lines"); 7 hand mutants on the guard, 7 killed. Trade-off, accepted: the guard fails toward the SCAN, so if the QML engine ever returned a different array object for a read of a `property var`, the speed-up would vanish silently and the numbers stay right. Not expected, and S5D-06 (counts) proves the fast path is taken in the Node glue; device checks 134 and 135 would show it (a 20-line order as slow as before S5d).
91. **PR #210 sweep, judged: QML.** `qt_qml_lint.py` on the two dialogs: over `main`, five new `BND-1 property var` (a JS array or object has no typed property; the project's pattern) and nothing else (+2 New Order, +3 Edit Order, whole-file counts 73 to 75 and 127 to 130, the rest is older code). No binding calls `Model.build` (`rebuild` runs from handlers, the debounce `Timer` and `Qt.callLater`), so the hooks reading `_buildIndex` / `_buildScope` add no binding dependency and `beginBuild` / `endBuild` writing them cannot loop. `const` in a function literal has precedent (`InlineDatePicker.qml`). No layout, Loader, delegate or state code is touched. `qmllint` not run (no Qt in the sandbox).
92. **PR #210 sweep, ponytail audit (nothing deleted):** `shrink:` `_buildLines` in `NewOrderDialog.qml` repeats `selectedProducts`; KEPT, it guarantees the array that was indexed and the array the hooks pass are one object, which `indexFits` now checks. `yagni:` the bench copies the hook literals; KEPT (item 85, the tests run the real ones). `--json` and `--quick` of the bench are both used by S5D-09. Net: 0 lines, 0 deps.
93. **PR #210 sweep, OPEN, process: which commit email?** KNOWN-ISSUES 80 says the project rule is `allibaas1998@gmail.com`; this session's instruction says `allibaas52@gmail.com` (used for the sweep commits and now in CHECKPOINT and the PR body); the first five commits of this PR carry `lkdwtaher@gmail.com`. History is not rewritten. Taher: confirm one, then item 80 and the older checkpoints can be left as history.
94. **S5e-1 (2026-11-22), OPEN, not changed: a free item (price 0) is not spoken as free.** The product sheet's row model gives `price: 0` both for "no selling price" and for a free item (`PickerSheetModel.priceOf`), so `PickerSpeech.row` speaks a price only above zero (saying "0.00" for a product with NO price would be false, KI 43). A free item's row reads without a price; the pill, the order total and the receipt still show 0. Fix if it ever matters: a `priceKnown` role on every row (touches the exact-key tests of the model and its twin). Also closes KI 70 (c) for the chips only: the filter pills in the sheet are the same `ChipScroller` and are now 48 dp; KI 70 (a) (the 28 dp "Manage channels" link) and (b) (31 dp price fields) are NOT changed and go to S5e-3.
95. **S5e-1, device only, OPEN: does TalkBack read a row twice?** The row is one `ListItem` with a long spoken name, and its children (the two stepper buttons, the quantity field, the pills' text) are exposed as their own stops. On some Android versions a parent with a name is merged into one stop, on others the children are read after it. Cannot be known from source. Checks 141 and 142. If it reads twice, the fix is `Accessible.ignored` on the pills' text or a different row role, in S5e-3.
96. **S5e-1, device only, OPEN: three shared components changed in place (plan D1, D3, D7, D8).** Chip rows are 8 dp taller on Inventory, Orders, Sales, the stock register and the sheet (all five pin no height, S5E1-07; the row also grows with a big font). The search field's clear button is 44 dp and the text field is 16 dp narrower while text is present. The sheet X is 48 dp centred on a 36 dp wrapper and reaches 6 dp past it; whether Android delivers a touch outside the wrapper is unseen (if not, the X is 36 dp as before). Checks 145, 147, 148. A fifth chip consumer or a page that sets a chip height now fails S5E1-07 until looked at.
97. **S5e-1, OPEN, not changed: eight more unnamed buttons.** A source scan (`AbstractButton {` blocks with no `Accessible.name` and no `text:`, counted over `qml/**/*.qml`: 32 blocks, 8 unnamed) finds them in `FloatingActionButton`, `ActivityPage`, `AddProductDialog`, `EditProductDialog`, `ProfilePage`, `ProfileSettingsDialog`, `RestockDialog` and `StaffPage`, one each. TalkBack says "unlabeled button" on them. S5E1-10 guards only the sheet's own surface (five files, the exact count of blocks), not these. Goes to S5e-3 (the Add Product and Restock ones are on the atomic arc's screens). **S5e-3a (2026-11-22), CORRECTED and PARTLY FIXED:** the scan above took any `text:` line in a block as a name, so a `ToolTip.text:` hid two buttons: the true count was 10 icon-only buttons with no spoken name (the eight listed plus the Suspend and Remove buttons of `MemberManagementDialog`). All 10 now have `Accessible.role` and `Accessible.name` (the three FABs through a new `FloatingActionButton.label`). A depth-aware scanner (`functions/test/testSupport/qmlButtonScan.js`) is a ratchet: `S5E3-05`. **STILL OPEN:** 13 buttons whose label lives only in a child `Text` and whose own `text` is empty (pinned by file in `S5E3-07`); Qt speaks the button's own `text`, so they are probably unlabeled too (UNVERIFIED, the Android bridge was not checked). Goes to S5e-3b with the recipe in plan S5e3a-D3 (an own `text` that the picture reuses, so there is one `qsTr`). The scanner sees only raw `AbstractButton`, `ToolButton`, `RoundButton` and `Button`; see 122 for what it cannot see. **S5e-3b (2026-11-23): the 13 text-child buttons: 11 NAMED** (each name points at its drawn `Text`, which is now `Accessible.ignored`, or is its own `text`; `S5E3B-01..11`); **2 left on purpose** (`InventoryPage` `ProductCard`, KI 127; dead `SegmentedNav`, KI 128), pinned by `S5E3-07` and `S5E3B-21`. **Review sweep of PR #215 (2026-11-23):** the scan also skips a component whose ROOT is a button, so the instances of `IconActionButton` were never counted: 11 icon-only buttons (bell, import, export, filters, manage members, join-date calendar) had no spoken name and the Dashboard profile button would have spoken the user's initial. **FIXED** (`IconActionButton.label`, 12 labels, `scanInstances`, `S5E3-25..30`). `ListCard` and `ActionTile` are the same shape and are NOT changed: 123.
98. **S5e-1, OPEN, UNVERIFIED: no spoken feedback when a tap changes the totals.** The footer lines ("N items · Rs ...", the hidden note, the commit note) are plain `Text`; after "One more of X" a TalkBack user hears nothing about the new total until they swipe to the footer. Qt 6.8 has an announcement event in C++; whether QML exposes a live region was not verified and no claim is made. Option when someone wants it: a small C++ shim or a focusable footer that the row action moves focus to. Not built.
99. **S5e-1, process: the commit email question (KI 93) has a fourth answer.** This session's instruction names `lkdigitalworks@gmail.com`; the PR #210 sweep used `allibaas52@gmail.com`, KI 80 says `allibaas1998@gmail.com`, five earlier commits carry `lkdwtaher@gmail.com`. S5e-1 commits carry `lkdigitalworks@gmail.com`. History is not rewritten. Taher: confirm one address for the project and I will stop recording this item.

**KI 93 and 99 CLOSED (2026-11-22, owner instruction in the PR #213 sweep prompt):** the project commit email is `allibaas52@gmail.com`, in every commit message. Commit `d90ac3b` (S5e-1 first commit) carries `lkdigitalworks@gmail.com`; history is not rewritten (a force push on a reviewed PR costs more than a wrong address in one message). Every commit after it carries `allibaas52@gmail.com`. KI 80's `allibaas1998` is superseded.
100. **PR #213 sweep (2026-11-22; code review, QML review, ponytail audit, one agent, no parallel agents). FIXED in the PR:** (F1) `ChipScroller` chip `choose()` now returns at once when the chip is not enabled. A tap never reaches a disabled chip, but the new `Accessible.onPressAction` calls `choose()` directly, and `StockRegisterPage` dims its period chips while a load runs (`enabled: !root._busy`); a screen-reader press during a load would have changed the period while the answer belonged to the old one. Whether Qt already blocks the press action on a disabled item is not verified from source, so the guard is the same code for both paths (S5E1-05 updated, S5E1-12 new, 3 of 3 mutants killed). (F2) `ChipScroller` had `TextMetrics` (a child) before its property lines, a new ORD-1 lint finding; moved below them. (F3) test plan check 141 expected "Rs 120.00 per kg" but `InventoryStore.formatCurrency` gives "₹120 per kg" (en-IN, up to one decimal, no "Rs"); text corrected so a tester does not fail a correct build. (F4) plan section 8 said the lint findings were all old; one was new (F2), stated now.
101. **S5e-1, OPEN, not changed: a tiny price is spoken as "₹0".** `formatCurrency` keeps one decimal, so a price of 0.04 shows and is spoken as "₹0 per kg" while the row also says it can be added. The visible line (`ProductPickerRow` line 119) already shows the same text, so speech matches the screen; the fix is a display-wide rounding decision, not a speech one. Seen only with prices under 0.05.
102. **S5e-1, OPEN, not changed: the spoken words are English literals.** `PickerSpeech.row` says "per", "selected" and "Maximum reached" and the pill and reason words come from the model in English; only "Close" and "Clear search" go through `qsTr`. Consistent with the rest of the sheet (nothing in the picker helpers is translated), so no regression, but a translated build would speak half English. Fix with the whole-app translation pass, not here. Considered and NOT done in this sweep: one shared `_priceText` property for the shown and the spoken price (the S2 wiring test pins the shown line; the saving is one cheap call per row).

103. **S5e-2, OPEN, not changed: past 2.0x font scale a 134-character toast loses its end.** The pill shows at most 6 lines (`ToastLayout.MAX_LINES`) and then an ellipsis. At the normal font the longest message takes 4 lines, at 1.3x 5 (an estimate with a 0.52 em glyph, `TS-15`), at 2.0x about 7. The visible text is then not the whole message; the part cut is the end of the sentence, which is often the action ("Please re-check and re-import them"). **Lead:** shorten the eleven long messages (the cheapest fix), or raise the cap with the font scale. Device check 159 looks at largest font.
104. **S5e-2, OPEN, not changed: a toast cannot be dismissed or paused, and its time is capped.** It stays 5 to 10 s (2000 ms plus 60 ms a character) and goes by itself; no tap closes it and a slow reader or a screen-reader user cannot hold it (WCAG 2.2.1 asks for a way to extend or turn off a timed message). The pill has no input handler on purpose (taps pass through to the sheet under it). **Lead:** a tap-to-dismiss would need an input handler that does not steal the taps meant for the sheet footer under it; decide with the device pass (check 156).
105. **S5e-2, OPEN, not changed: the picker's skipped note could name more than one product.** `NewOrderPicker.skippedNote` names one product, reasons of two to three words and cuts names at 12 characters because the pill held one line of about 40 characters. It wraps now, so the note could list two or three. Not changed: its wording is pinned by the S3 tests and a longer toast stays longer on screen (104). **Lead:** a separate small slice once the device pass shows how a 3-line toast feels over the sheet.
106. **S5e-2, OPEN, UNVERIFIED: a toast is not announced to a screen reader.** The pill is a plain `Text` in the Overlay; TalkBack reads it only when focus lands on it, which a 5 to 10 s message may never allow. Qt 6.8's QML API for a live announcement was not checked (no build, no docs read this session). **Lead:** check what `Accessible` offers for an alert or announcement in the project's Qt version; related to 98 (no spoken feedback when a tap changes totals). Device check 160 (TalkBack on, trigger a toast) shows what happens today.
107. **NO2, OPEN, judged (D-NO2-1):** `OrderPlan.build` checks the order's money as INVARIANTS (items = sum of quantities, subtotal = sum of quantity x price, 0 <= discount <= subtotal, total = subtotal - discount + tax, each to cents) and does not know the discount and tax rules; `OrdersStore.computeOrderTotals` stays their only author and is still QML, not a pure `.js`. If its rounding ever changes (per-line rounding, a new tax rule), the planner would refuse EVERY order (`bad-totals`): loud, nothing queued. Whoever changes `computeOrderTotals` must run `createOrderPlan.test.js` P-1 (it runs the REAL function body). Moving it into a shared pure helper is the clean fix and is deferred: it rewrites live code every order path uses.
108. **NO2, judged:** the new path trims customer, email, phone, notes, channel, staff id, line name and product id; the old `addOrder` stored them raw. Orders made before and after NO3 can differ by leading and trailing spaces only. Intended, same as add product (AP2).
109. **NO2, OPEN, design consequence (D-NO2-2):** `createOrder` only creates `pending` orders (a completed create would skip stock and the ledger). Anything that must create a non-pending order (the bulk import, step 4) cannot use this operation; it needs its own design.
110. **NO2, CLOSED by NO3a (the no-lines branch and the `items`/`total`/`status` arguments are deleted):** `OrdersStore.addOrder` still has a no-lines branch (`items` and `total` arguments, `prods.length === 0`). The dialog requires at least one product and the planner refuses an empty cart (`bad-line`, index -1), so the branch is dead for the app. NO3 deletes it with its tests (check the tests that call `addOrder` with no lines first).
111. **NO2 process, OPEN, needs the owner:** the task prompt of 2026-11-22 says every commit carries `dextran52@gmail.com`; `CHECKPOINT.md` of the previous session and KNOWN-ISSUES 80 say the project rule is `allibaas1998@gmail.com` and that `dextran52` was a mistake. This PR follows the prompt in front of the session (`dextran52@gmail.com`, in the author and the message). Say which one is right and the next session records it in `ways-of-working` and here; history is not rewritten.
112. **NO2, judged:** `AddProductPlan.js` now exports `isIsoInstant` and `isIsoDate` (additive; `build` calls them). `OrderPlan.js` imports `AddProductPlan.js` for them and for `neutralisePlaceholders`, so the add-product wiring guard (AP G-1) skips `OrderPlan.js`. If a third planner appears, move the three shared functions to their own helper instead of importing planner from planner.
113. **NO2 review sweep (2026-11-22), judged: QML lint and ponytail audit.** `qt_qml_lint.py` on the five changed QML tests: 206 hits = 200 JS-1 `var` and 5 STY-1 (the project's test style; the twins match their neighbours) and 1 ORD-1 at `tst_OrderPlan.qml:20`, a FALSE POSITIVE (the multi-line `return { ... }` literal inside `_order()` is not a child object; no change). The PR touches no component, binding, layout, loader, delegate, state or image, so the six QML review domains found nothing to review. `qmllint` not run (no Qt in the sandbox). Ponytail: nothing to delete. KEPT: `OrderPlan` imports `AddProductPlan` (item 112); `_isNum`, `_isObj` and `_refuse` are one-liners repeated in two planners (merge into one helper when a third planner appears, not before).
114. **NO2 review, FIXED + OPEN for NO3 (unit price):** `NewOrderDialog._setLinePrice` accepts digits only and has NO upper bound; a 20-digit paste is the finite number 1e20 and used to pass the planner (consistent totals), then every revenue sum would carry it. The app already has ONE price rule (`RestockFlow.MAX_UNIT_COST` = 1e9, reused by Add Product). Fixed here: `OrderPlan._line` refuses a price above it (`bad-line`); tests pin it and pin `AddProductFlow.MAX_MONEY` as the same constant (R-3). OPEN for NO3: cap `_setLinePrice` at the same constant with a visible message, so the person sees why instead of only the planner's refusal. Not changed now: the dialog is untouched until NO3 (dormant slice, nothing visible changes). **CLOSED in NO3b (2026-11-24, `specs/2026-11-24-no3b-order-price-cap-design.md`):** the field reads a plain decimal through `OrderFlow.priceEdit` (Add Product's reading, the same 1e9 limit) and shows `OrderFlow.priceText(reason)` under the row; a test pins that the field and `OrderPlan.build` agree on the limit.
115. **NO2 review, CLOSED by NO3a (`OrderFlow.refusalText` words every planner reason, a bad line names itself; `malformed-results` is `unconfirmed`):** `FailureCause.forCreateOrder` words the SERVER's codes only. The planner's own refusals (`bad-key`, `bad-order`, `bad-customer`, `bad-status`, `bad-time`, `bad-line` + index, `bad-totals`, `too-large`) and `reflect`'s `malformed-results` have no person-facing text yet. NO3 must give each one (a bad line names its product by index) BEFORE it wires `addOrder`, or a refused order is silent. After a commit, `malformed-results` is "unconfirmed" (re-read the orders), as AP did.
116. **NO2 review, judged, NOT changed (each is a decision, vetoable):** (a) `tax` is not cross-checked against the sum of `taxBreakdown` amounts: no server code and no report reads the stored breakdown (the dialogs recompute it from the lines), and a half-cent tolerance rule would be a second author of rounding for no reader; revisit the day a report reads it. (b) A percent discount over 100, or a flat discount over the line gross, is stored raw on the line while the totals clamp it (R-3 pins it; the old path did the same). (c) There is no cap on quantity except the 1 MiB doc check and the dialog's stock check; cents stay exact only below about 9e13 per money field, and a cart that big needs a price near the 1e9 cap times 90 000 units. (d) The `conflict` text ("another device created an order with the same number") is true to the server: the mint skips taken ids and re-seeds a drifted counter, so a conflict can only be a concurrent create.
117. **NO2 review, FIXED (docs):** "KNOWN-ISSUES 94-88" in `ATOMIC-OPERATIONS-STATUS.md` and `CHECKPOINT.md` (is 94-99); the PR body's "KNOWN-ISSUES 87" for the commit-email conflict (is 98); totals 2183 and 1061 in the status, the test plan and the PR body were from before the rebase onto #210 (2206 and 1199 are what the suites run); the test plan said 47 refusal inputs where the file had 52 (55 now); the AGENTS entry sat at the end of the file under the PR #137 bullet, now next to its NO1 sibling. (NOTE 2026-11-23: after #213 and #214 took 94-106 this file's NO2 items moved up by 13, so the "94-99" and "98" written here are today's 107-112 and 111.)
118. **NO2 process, OPEN, email:** the project's standing instruction (the project settings, re-read at this review) says every commit carries `allibaas1998@gmail.com`, so the review sweep commits use it as author and in the message. PR #212's first three commits carry `dextran52@gmail.com` (the task prompt of that day, item 111), item 80 names a second, and main's KI 93/99 closure (2026-11-22, PR #213 sweep prompt) names a third, `allibaas52@gmail.com`, for every commit after `d90ac3b`; history is not rewritten. The rebase onto main (2026-11-23) and its follow-up commit also use `allibaas1998@gmail.com`. Taher: confirm ONE address so the next session records it in `ways-of-working` and closes this item and 111.
119. **S5e-3a (2026-11-22), OPEN, not changed: other icon buttons are under 44 dp.** The back buttons of Activity, Profile and Staff are 40 dp, every `IconActionButton` (13 uses, the header actions of all main screens and the join-date calendar) is 38 dp, the Suspend and Remove buttons of Member management are 32 dp, the workspace rename pencil in Profile settings is 28 dp. They now speak (97) but are small thumb targets. Not changed on purpose: the back buttons sit in the header's leading slot and the Member buttons are sized to fit two of them, a role box and a name in a phone-width card ("so the row fits", the file says), so growing them changes layouts nobody has seen since a build. **Lead:** one device look at the header slot and the member card, then 48 dp targets with a transparent hit padding; or move the Member actions into a row menu.
120. **S5e-3a (2026-11-22), OPEN, not changed: the number fields have no spoken name.** The price and discount fields of New Order and Edit Order (four `QQC.TextField`, now 48 dp) have no `Accessible.name`; TalkBack says the number and "edit box", and the word "Price" is a separate stop. The sheet's quantity field is already named ("Quantity of X, in kg"). **Lead:** "Price of %1" and "Discount of %1" with the product name, `qsTr` with `%1`, a test like `S5E3-22`; the other `TextField` blocks under `qml/` have not been counted (scan them in S5e-3b). **S5e-3b (2026-11-23), PARTLY FIXED:** the four order fields now speak `Price of %1` and `Discount of %1, percent` or `, flat amount` (`S5E3B-14..17`). The other `TextField` blocks were counted with `scanFields` (9 in the tree, 7 unnamed before this slice, 3 now): `AuthTextField`, `AuthPasswordField` (login screens; a visible label sits above, a separate stop; **Lead:** `Accessible.name: root.label.length > 0 ? root.label : placeholderText`) and the workspace field in `ProfileSettingsDialog` (**Lead:** `Accessible.name: qsTr("Workspace name")`). Pinned by `S5E3B-18`; a `placeholderText` is not counted as a name (UNVERIFIED whether TalkBack speaks it).
121. **S5e-3a (2026-11-22), FIXED in S5f (2026-11-24), was dead code: `qml/helper/OrderRow.qml` had no user.** Nothing instantiates it (`S5E3-06` fails if something does). Its two 28 dp icon buttons (Approve, Edit) have only a `ToolTip` and no spoken name; they are the only exception in the ratchet `S5E3-05`. **Lead:** delete the file (a desktop-era table row) in a cleanup PR, then drop the exception. **Fixed:** deleted in S5f together with `StatusBadge` (only it used it); the exception in `S5E3-05` is gone (the list is empty) and `S5E3-06` now pins that the file stays deleted.
122. **S5e-3a (2026-11-22), OPEN, UNMEASURED: tap targets built from a `MouseArea` are outside the scan.** The scanner reads buttons only. `MouseArea { onClicked: ... }` blocks (30 in 23 files at this commit, `grep -rn "MouseArea {" qml`) can be tappable rows, cards or icons with no `Accessible.role` or `Accessible.name`; how many of them are the only way to do something is not known. **Lead:** a second scan (a `MouseArea` that has `onClicked` and whose parent has no `Accessible.role`), then a decision per file; TalkBack users reach a plain `MouseArea` not at all.
123. **S5e-3a review sweep (2026-11-23), OPEN, UNVERIFIED: `ListCard` and `ActionTile` have no spoken name.** Both are components whose root is an `AbstractButton` (every list row of Activity, Staff, Orders, Inventory, Dashboard; the Dashboard quick-action tiles) and draw their words only in a child `Text` (`title` and `subtitle`; `caption`); neither sets `Accessible.name` and neither uses its own `text`. Qt speaks a button's own `text`, so a TalkBack user may hear "unlabeled button" or only the child texts as separate stops; the Android bridge was not checked and no build ran. Not changed on purpose: a name on a card that holds other buttons (the Member card, order rows with trailing actions) could make a screen reader say the title twice, and a wrong guess changes every list in the app. `S5E3-29` pins the list of root-button components and fails if either gains a name. **Lead:** device checks 176 to 179 (TalkBack on a list row and a tile); if rows are silent or double, give `ListCard` `Accessible.name: title + subtitle` and `Accessible.ignored` on its text children, and `ActionTile` `Accessible.name: caption`; with the 13 text-child buttons of S5e-3b.
124. **S5e-3a review sweep (2026-11-23), OPEN, not changed: Suspend, Activate and Remove do not say which member.** Every card of Member management speaks "Suspend member" and "Remove member". A TalkBack user swiping in order hears the card's title first, so the context is there, but a user who jumps straight to a button (or a screen-reader list of controls) hears the same words for every member, and Remove is destructive (a confirm sheet follows). **Lead:** `qsTr("Remove %1").arg(name)` and the same for Suspend and Activate with the member's display name, and relax `S5E3-22`'s no-`%1` rule for those three on purpose. **FIXED in S5e-3b (2026-11-23):** `Suspend %1`, `Activate %1`, `Remove %1` with the display name, else the email, else "member" (`S5E3B-13`, `S5E3-15/16`).
125. **S5e-3a review sweep (2026-11-23), process, OPEN: the commit email.** This sweep's commits carry `lkdigitalworks@gmail.com`, which is what the project instructions say today and what the owner named for the session. PR #215's three earlier commits carry `tsadmin@gmail.com`; KNOWN-ISSUES 99, 111 and 118 record other addresses. History is not rewritten. Owner: confirm one address in the project settings and I will stop recording this. **Update (PR #216 sweep, 2026-11-24):** the owner named `tsadmin@gmail.com` for this sweep; its commits carry that address. Which address is the standing one is still the owner's to say.
126. **S5e-3b (2026-11-23), FIXED: a wiring guard hid its own mutant.** `completionsSyncingWiring.test.js` looked for `Accessible.name: qsTr(` anywhere from the "Saved. Syncing" caption to the END of `OrderDetailDialog.qml`, so any later name in that file satisfied it; adding two field names made the mutant "accessible name removed" survive (the test failed, which is how it was found). Scoped to the caption's own block. **Lead:** other guards of the form "search from marker to end of file" (`grep -n "src.slice(src.indexOf" .github/scripts/__tests__ functions/test`) have not been audited.
127. **S5e-3b (2026-11-23), OPEN, UNVERIFIED, not changed: `ProductCard` (Inventory list row) has no spoken name.** `InventoryPage.qml` `component ProductCard: QQC.AbstractButton` draws the product's name, id, price, stock and a Low/Not synced pill in child `Text`s and holds Restock, Edit and Delete buttons. Same class as `ListCard` (123): a name on a card that holds buttons may be read twice; no name may read "unlabeled button" or the child texts as separate stops. Pinned by `S5E3B-21` (fails if it gains a name, so the decision is made on purpose) and `S5E3-07`. **Lead:** decide with 123 after device checks 176 to 179 and 189.
128. **S5e-3b (2026-11-23), FIXED in S5f (2026-11-24), was dead code: `qml/helper/SegmentedNav.qml` had no user.** One `Button` with its label in child `Text`s, no importer (`S5E3B-21` fails if something uses it). Same class as `OrderRow` (121). **Lead:** delete in a cleanup PR with `OrderRow` and drop the exception from `S5E3-07`. **Fixed:** deleted in S5f; `S5E3-07` and `S5E3B-21` now list only the ProductCard (KI 123).
129. **S5e-3b (2026-11-23), OPEN, not changed: five Profile rows are buttons that do nothing.** `SettingsRow { label: "Security & passkeys" }`, `"Notifications"`, and the three display rows "Appearance", "Language", "Currency" (`ProfilePage.qml`) have no `onClicked`. Before this slice TalkBack probably said "unlabeled button" (UNVERIFIED); now it should say "Language, English, button" and a double tap does nothing. Their `label` and `trailingText` are also bare strings, not `qsTr`. **Lead:** give the display rows `enabled: false` (TalkBack says "dimmed") or drop the button type; wrap the strings in `qsTr`; decide with the owner what Security and Notifications will open.
130. **S5e-3b (2026-11-23), OPEN, UNVERIFIED, not changed: the bottom tab bar does not say which tab is selected.** `FloatingTabbar` marks the active tab with colour and bold only; the tab button is not `checkable` and sets no `Accessible.checked` / selected state, so a screen reader says "Home, button" for all four. **Lead:** `checkable: true` with `checked: isActive` (a click still sets `currentIndex`) or `Accessible.selected`; device check 181.
131. **PR #216 sweep (2026-11-24), FIXED: an order line with no name spoke "Price of ".** The four field names built from `modelData.name` / `model.name` had no fallback, the member buttons had one. Fixed with `|| qsTr("item")` (the word `OrderDetailDialog` already uses for its activity text), `S5E3B-28`, `S5E3B-29`, the monkey `S5E3B-24` now feeds an empty name (before, `out.includes("")` passed for any string). 6 hand mutants, 6 killed. Check 193 (device, not run).
132. **PR #216 sweep, OPEN, not changed: two members with the same display name speak the same "Remove Asha".** `card.memberLabel` is the name, else the email, else "member". Adding the email to every name makes every swipe longer; decide on a device (check 186) whether duplicates are real in your workspaces.
133. **PR #216 sweep, OPEN, pre-existing, not changed: `MemberManagementDialog` ToolTips are bare strings** (`"Activate"`, `"Suspend"`, `"Remove member"`, lines 198 and 224), not `qsTr`. They show on hover only (desktop), not on a phone. Wrap them in a cleanup that also covers the other hard-coded dialog titles (`"Confirm action"`). Also: `OrderDetailDialog` reads `model.name` and friends in the line delegate with no `required property` (lint DEL-1: 18 hits in that file, 2 of them the new field names of this PR); a rewrite of that delegate is its own slice.
134. **PR #216 sweep, OPEN, fragile by design: the KI 126 guard ends the caption block at the first line that is exactly 12 spaces then `}`** (`completionsSyncingWiring.test.js`). If the caption is re-indented the guard reads a different range (it fails closed when no such line follows, but can read too much when one does). A brace-matching helper would fix it; the scripts suite cannot import `functions/test/testSupport`, so it needs a copy or a shared module. Not worth it until the block moves.
135. **NO3a, OPEN, judged (D-NO3-5; review sweep 2026-11-24 made it hold for a LIVE replay too, status `replayed`):** after a REPLAYED or UNREADABLE answer the order is not added from the answer (it may be stale) and the list is re-read, so auto-approve is NOT started: the order sits pending until approved by hand. Rare (a lost response, then a resend). Fix needs a callback after `OrdersStore.syncFromFirebase`; not worth a mechanism now. The re-read also empties the list for a moment (same as restock P7).
136. **NO3a, OPEN, dead code kept on purpose (D-NO3-9):** `OrdersStore.nextOrderId` has no caller; `operationLogic.createOrder.test.js` R-1 pins the server counter's format to its body, and `tst_OrdersStore_mutations.qml` has a smoke test of it. Delete the function, the pin and the smoke test together.
137. **NO3a, OPEN, unproven locally (D-NO3-10):** the three order e2e suites (`tst_OrdersE2E`, `tst_ReturnAfterMetadataEditE2E`, `tst_OrdersStoreE2E`) were rewired blind (`_withOnline`, operation URL). The source guard `orderE2eHelpers.guard.test.js` pins the shape that AP3a learned the hard way; CI's E2E job is the oracle. If it is red, read the first failing `addOrder callback never fired` before anything else.
138. **NO3a, OPEN, decision (D-NO3-6, Q-NO3-2):** a LATE answer (queued, slow link) auto-approves the order when the setting is on, with nobody looking. The completion checks stock and announces a refusal, but the person did not see the sale happen. Alternative: live answers only.
139. **NO3a, OPEN, observation (not changed):** `tst_NewOrderDialogSubmitGuard.qml` tests a hand-written replica of `trySubmit`, not the real dialog, so a change to the real submit or Connections is not covered by it (the real dialog has no headless test; its behaviour is on-device only). A real-dialog test needs the Felgo `App` context (see the dp/sp probe). **Review sweep 2026-11-24:** partly closed: `functions/test/newOrderDialog.guard.test.js` pins the real source (busy guard, emit order, payload, the three answer handlers and the `finally` close, the `DataModel` routing); behaviour on a screen is still device-only.
140. **NO3a, OPEN, observation (not changed):** `DataModel.onAddOrder` still calls `_syncOrdersModel()` on success although `OrdersStore.revision` already triggers it through `onRevisionChanged`; it is harmless (one redundant rebuild of a small model) and kept so a replay (no local add) still refreshes the model. Remove with the next change to that handler if a test pins the revision path.
141. **NO3a review sweep (2026-11-24), judged, NOT changed (each is small and vetoable):** (a) `OrdersStore._createSettled[key]` is set before `_applyCreateOrder`; when `Gateway.recordOperation` itself refuses (`bad-request`, nothing enqueued, so no signal follows) the one key stays in the map for the launch. Only an app bug reaches it. (b) `OrderFlow.classify` and `OrderFlow.newKey` are thin pass-throughs to `RestockFlow` and `OperationKeys`, and `OrdersStore.createOfflineMessage` is an alias used once; each is a seam the tests and the QML twins use, so deleting them is churn for a few lines. (c) `SKILLS.md` lines 116-125 still show a pre-atomic `logic.addOrder(orderId, customerName, product, qty, total, date, status)` example from the first skills; it was already wrong before NO3a. (d) A sign-out while the busy overlay waits drops the outbox (the sign-out guard, KNOWN-ISSUES from S0, warns about queued writes) and the waiter then reports `queued` after its 10 s; the same for restock and add product, not specific to orders. (e) The toast for a slow link says "saved" while the server has not confirmed (Q-NO3-3 stands). (f) Commit email: this sweep's commits carry `lkdigitalworks@gmail.com` (what the project instructions say today); PR #217's nine commits carry `dextran52@gmail.com`; see 111, 118 and 125. History is not rewritten.
142. **S5e-3c (2026-11-24), OPEN, UNVERIFIED, partly FIXED in the PR review: palette-driven paint outside the picker arc.** The five picker fields were pinned first (`color:`, S5E3C-01..05). The PR review then pinned the two login fields (`AuthTextField.qml`, `AuthPasswordField.qml`: `color` enabled/disabled pair and `placeholderTextColor: textSecondary`; `S5E3C-07` now allows ZERO unpinned `TextField`/`TextArea`) and the Restock `SpinBox` (`RestockDialog.qml`: `palette.text: qtyField.enabled ? textPrimary : textMuted`; `S5E3C-23`). **Correction:** this entry first advised `color:` for the SpinBox; a `SpinBox` has no `color` property (its inner `TextInput` reads `palette.text`, Qt `basic/SpinBox.qml`), so `color:` would be a QML error; `S5E3C-23` fails on it. **Still open:** the three paint-only `Switch` (`ProductPickerSheet`, `OrdersPage`, `StockRegisterPage`, track and knob follow the palette; pair-consistent, so a different look in a dark theme, not unreadable text) and the live `InlineDatePicker` popup (Add Staff: no `background`, whole popup, buttons, day grid and header on the palette; also pair-consistent), plus the SpinBox `+`/`-` indicators (palette `button`/`buttonText`, pair-consistent). Whether Felgo's controls follow the system dark scheme on this Qt and Felgo version was never looked at (nothing in the repo forces a scheme); it is UNVERIFIED either way, and under a Material style `palette.text` may be ignored (harmless). Device checks 200 and 201 decide the rest; 201 now verifies the login and Restock pins. **Sweep 2026-11-26 (PR #221):** the owner plans NO second theme, which does not answer this entry: the question is the PHONE's dark mode repainting palette-driven controls, not an app theme. Nothing forces a light scheme and `main.cpp` was not changed (Qt is not pinned in `CMakeLists.txt`, CI compiles no C++, so a blind change would be unverified). Device check F14 (dark phone) is the evidence; if it fails, the fix is a QML root palette pin, decided then. **Device 2026-11-26:** the owner reports F14 (dark phone) PASSED; no screenshot or detail recorded. Treated as verified on that phone and that Android version only.
143. **S5e-3c (2026-11-24), PARTLY FIXED in S5f, WON'T FIX for the colour literals (owner decision 2026-11-26: no second theme planned, focus is pending features): 49 colour literals outside `Constants.qml` (56 before S5g).** The bare pixel sizes are closed: the seven on `PhotoSourceSheet` go through `sp(Constants.fs*)` (tokens equal the old numbers) and the 18 in five dead helpers went with the helpers (`S5E3C-10` now pins zero). Colour literals left: `PhotoSourceSheet` 15, the two Auth fields 24 (the two dead Auth buttons held the other 7 and were deleted in S5g, KI 146), `ProductPhotoGallery` 4, `StockProgressBar` 2, `AlertDialog` 2, `StaffStore` 2. The picker arc has none (`S5E3C-09`). Ratchet `S5E3C-12` fails when any count moves. **Lead:** move them to `Constants` tokens one file at a time; none is a defect on a light theme, they only keep a future theme from reaching those screens. **Sweep 2026-11-26:** the migration is not scheduled. The ratchet `S5E3C-12` stays (it costs nothing and stops NEW literals), so the counts above stay true; reopen this entry only if a theme is ever planned.
144. **S5e-3c, OPEN, design call, not changed: `Constants.textMuted` (`#94a3b8`) is 2.56:1 on white** (2.36 on `appBg`, 2.45 on `subtleBg`), below WCAG AA 4.5 for text. It is used 42 times in 23 files; the picker arc uses it twice (`S5E3C-14`). `textSecondary` (7.58:1) and `textPrimary` (17.85:1) pass. Darkening the token changes every screen, so it is a design decision, not a slice fix; the search hint was moved to `textSecondary` for this reason (plan D4). **Sweep 2026-11-26:** NOT closed by the no-theme decision. Contrast is an accessibility fact on the light theme (see also 159, `danger` 3.76:1); it needs a design call on the two tokens, not a theme.
145. **S5e-3c, OPEN, device only: two fixed 48 dp rows hold unwrapped text in the picker arc** (the "In stock only" row, `ProductPickerSheet.qml:232`; the "Manage channels  ›" link, `NewOrderDialog.qml:215`). Both are one short line, so they are not a source defect, but at 2.0x font (or a long translation) a line that wraps would draw past a fixed row. Checks 197 and 198. `S5E3C-15` fails if a third such row appears in the arc.
146. **S5f (2026-11-24), FIXED in S5g (2026-11-25), dead code: `AuthPrimaryButton.qml` and `AuthSecondaryButton.qml` had no user.** The dead-QML scanner of S5f found them; a tree-wide grep in S5g confirmed that only test pins, docs and a scanner comment named them, and `LoginPage` builds its buttons from `PrimaryButton` and `GhostButton`. Deleted (83 lines, 7 colour literals) in S5g commit A; `S5E3-29`, `S5F-03` and `S5E3C-12` were updated in the same commit and `S5G-01..09` pin that they stay gone and that the login screen keeps its live buttons. Recover with `git show 4ce6a48:qml/components/AuthPrimaryButton.qml`. The owner never answered S5f's Q3; S5g took its default (yes). Device: checks 213, 214 (S5e-4 F17). Veto = revert S5g commit A alone.
147. **S5f (2026-11-24, reviewed 2026-11-25), OPEN, UNVERIFIED, device only: `PhotoSourceSheet` look at the system font.** Its seven text sizes use `sp(Constants.fs*)` with tokens equal to the old bare numbers, so the look at scale 1.0 should not change, but Felgo's `sp()` factor on a real phone was never measured here; the sheet may look a little bigger or smaller than before. The three `Icon`s keep a bare `size: 20` (glyphs, not text). **PR #220 review found two holes in commit B and closed them in commit C:** (1) the three rows grow with the font but the sheet was capped at 80% of the window and NOT scrollable (an old comment claimed a ScrollView that never existed), so sideways (the manifest is `screenOrientation=user`) from about 1.3x the Remove row left the screen; the content is now a `Flickable` (vertical, StopAtBounds). (2) The label texts did not wrap, so "Choose from gallery" (bold 28 at 2.0x, about 290 px by my estimate, not measured) would run past the roughly 276 px left of the row on a 360 px phone; the label column now has the width `row - icon - spacing` and the texts wrap. Both fixes are source-tested (`S5F-14..16`) and UNVERIFIED on a phone: the first open must not jump (the rows read the wrapped height), a drag on a row must not fire its tap, the sheet must still sit on the bottom edge. Checks 203 to 205, 209 to 212. If the look is wrong, revert commit `b5e36b2` (and C with it); to keep B but drop the scrolling, revert C alone.
148. **S5f review (2026-11-25), OPEN, scanner limits: `testSupport/deadQmlScan.js` is conservative by design.** (a) It counts a name as a use when it appears as a whole word anywhere in the CODE of a live file, strings included, so a common word (`Card`, `Icon`) can keep a dead file alive: it can miss a dead file, never delete a live one. (b) Roots are only `main.cpp`, `CMakeLists.txt` and `src/**` (no `3rdparty`); `qmldir` lines are not uses (`AnalysisService` is a registered singleton and still reported, on purpose) and QML tests under `tests/` do not keep a file alive, so a component written test-first fails `S5F-03` until a page uses it. (c) A type loaded from a computed string (`"../helper/" + name`) is invisible: check 207 is the proof, the grep found none. (d) A regex literal that contains `//` or a quote could confuse the comment stripper; none exists today. **Lead:** none needed now; revisit when a fourth case shows up.
149. **S5f review (2026-11-25), OPEN, low: `PhotoSourceSheet.qml` still has 16 pre-existing style findings from the qt-qml-review linter** (6 ORD-1 attribute order, 5 JS-2 `==`, 4 JS-1 `var`, 1 PRF-3 `clip: true` on the new Flickable, which is needed to cut scrolled content). None is a defect and none is on a line the PR changed, except the `clip` which is deliberate. **Lead:** fix with KI 143 when that file is next touched.

## Atomic ops NO3b, the New Order price field (2026-11-24): findings and limits, open unless marked

150. **NO3b, FIXED here (was part of 114):** the unit-price field stored `-5` as 5, `1e5` as 15, `12abc` as 12, `1.2.3` as 1.2 and `1,5` as 15, and dropped a blank or over-limit entry with no message. Now one reading and a visible reason. Evidence: `orderPriceCap.test.js` P-2, P-7 (20 000 random texts) and the table in the design, section 1.
151. **FIXED 2026-11-26 (NO3c, see 165).** **NO3b, OPEN, FOUND, not changed (recommended next small slice, NO3c):** `OrderDetailDialog` (the Edit Order sheet) has the SAME lenient reading with NO cap, in two places: the line price `_commitPrice` (`parseFloat(String(text).replace(/[^0-9.]/g, ""))`, around line 759) and the line discount `_commitDiscount` (around line 854, a negative or junk entry becomes 0). A 20-digit price typed there is a finite 1e20 on the edit path, and the create-order planner does not guard that path. Fix shape: call `OrderFlow.priceEdit` / `priceText` in `_commitPrice` with a row-level message, exactly as New Order now does (the helper is built and tested). Why not folded into NO3b: a different dialog, a different write path (`_tryAdjustOrder` and the order update), and Q-NO3-1 may redesign that path first. Cost of waiting: the edit sheet can still book 1e20 until NO3c.
152. **NO3b, OPEN, decisions with a default (D-NO3b-4, D-NO3b-5, Q-NO3b-1..3):** a price of 0 is allowed on an order line; no decimal-places limit (a stored `10.999` shows as `₹11` because `formatCurrency` shows one decimal); `1,200` is refused. Veto in the PR. **2026-11-25:** taken at the recommended default (0 allowed, comma refused, 2-decimal limit later as its own three-field slice).
153. **NO3b, OPEN, unproven locally:** the message `Text`, the red border, `Accessible.description` and the focus handling live in the QML delegate, which cannot load headless (Felgo). The source is pinned (`newOrderDialog.guard.test.js` D-7..D-9) and the logic runs for real (`orderPriceCap.test.js`), but the order of `editingFinished` and `activeFocusChanged` on a real focus loss and the TalkBack reading of the description are for CI and the device (test plan checks 10 to 13). The design does not depend on that order (D-NO3b-2), so a surprise there should show as a missing message, not a lost price. **Review sweep 2026-11-25:** the sentence about a missing message and not a lost price was WRONG for the first version (156, fixed). Now both orders are run in Node; the real Qt order and TalkBack are still for the device (checks 10 to 13, 21 to 25).
154. **FIXED 2026-11-26 (NO3c, see 165).** **NO3b, OPEN, observation (D-NO3b-6, not changed):** the New Order DISCOUNT field has the same lenient reading (`-5` stores 5 as a discount, `1e2` stores 12). Bounded: `computeOrderTotals` clamps a percentage to 0..100 and a flat amount to the line's gross, so the result is a wrong discount, not a corrupt total or a refused order. Needs its own limits (percent vs amount) and a message; same helper family. Do it together with 151's discount half.
155. **NO3b, OPEN, observation:** `InventoryStore.formatCurrency`, `SalesStore`'s copy and `ViewHelper`'s copy all strip with `/[^0-9.]/g` and `parseFloat`. They FORMAT stored numbers (input is a number), so the lenient reading cannot misprice anything today; if one of them is ever fed typed text it will. Not changed.
156. **NO3b review sweep (2026-11-25), FIXED:** (a) a price refused by the Place order tap itself was ordered at the old price, unseen; (b) a typed price was lost when the %/rupee pill (no focus) rebuilt the rows; (c) the refusal message died with the row on any cart change; (d) the focus handler could overwrite typed text if it ran before `editingFinished`; (e) Enter left a focused field showing the formatted price; (f) a stale comment in `OrderPlan._line` said the field had no cap. Design section 8, tests `orderPriceCap` P-8..P-16, P-14b.
157. **NO3b sweep, OPEN, pre-existing, device only:** a commit that changes the cart rebuilds every row (the Repeater's model is a JS array). So when the tap that moves the focus is itself on a row (the stepper, another row's field), that control can be destroyed under the finger and need a second tap. No wrong data (the price is committed first). Fix shape: a `ListModel` updated in place (as Edit Order does). Checks 23 and 25.
158. **FIXED 2026-11-26 (NO3c, see 165).** **NO3b sweep, OPEN:** the New Order DISCOUNT field is not settled by `_settlePriceEdit`: on a platform where Place order does not take the focus (macOS desktop) a typed, uncommitted discount is not in the order; on Android and iOS the button takes the focus. Do it with 154.
159. **NO3b sweep, OPEN, design call:** `Constants.danger` (`#ef4444`) is 3.76:1 on white, under WCAG AA 4.5 for small text. Every error line in the app uses it (the new price message too). One token change, beside item 144.
160. **NO3b sweep, OPEN, observation:** the unit-price field is 72 dp wide; the formatted display of a very large price (`₹1,00,00,00,000`) does not fit. The line under the product name shows the same price in full.
161. **NO3b sweep, judged, NOT changed (ponytail audit of the diff):** `AddProductFlow.moneyState` stays a one-line alias (renaming `_moneyState` touches Add Product for nothing); `priceText` keeps its `""` default; `newOrderDialog.guard` D-7/D-8 still pin source text beside the behaviour tests, because they are what fails if a handler is unwired. Not checked by the audit: everything outside the New Order price path.

## Picker v2 S5g (2026-11-25): findings, open unless marked

162. **S5g (2026-11-25), OPEN, docs, low: "KNOWN-ISSUES 29" names two different entries.** Numbering restarts inside each section of this file, so there are two entries 29: the S4 one under "Product picker v2: carried requirements for S3 and S4" (a completed order's edit has no operation cap, the one the picker plans, the test plan and the S5e-4 file mean) and an R5b one under "Atomic ops R5b (2026-11-12): findings and limits" (the older `W-20` test pair). Nothing is wrong in either; a reader who searches for "29" lands on whichever comes first. **Lead:** cite the section with the number ("picker carried item 29"), or renumber with a section prefix in one docs-only PR. Not done here: renumbering would touch every citation in the repo. The same S5g pass found the S5e-4 curated pass was still "PLANNED" with no file; it now exists (`test-plans/2026-11-25-picker-v2-s5e4-final-device-pass.md`) and KNOWN-ISSUES 29 is decided by its rows F8 and F9, not by a number invented here (plan 2026-11-25, S5g-D4).
163. **S5g PR review sweep (2026-11-26), FIXED:** the S5g matcher missed JS helpers, a `qmldir` outside `components/helper/model`, tests in sub-folders and files named in `qml/logic` or the `qml/` root (a future `Qt.createComponent("...AuthPrimaryButton.qml")` in a helper would have passed), and its tests left 303 `s5g-*` temp folders per run. Matcher widened, `S5G-07..09`, 6 hand mutants killed, leak 303 to 0 (Skill 192 rule 7).
164. **S5g PR review sweep, CLOSED 2026-11-26 by owner report:** the owner reported all of F1 to F20 PASS on a device and asked for them to be marked passed. Per-check results and the F8 table were not recorded by the owner's choice (time). What exists: the owner's word, plus two figures (60 lines about 5 s normal, about 2 minutes on airplane mode). The pass file says exactly that; nothing was invented.
## Atomic ops NO3c, order price and discount fields (2026-11-26): findings and limits, open unless marked

165. **NO3c, FIXED here (151, 154, 158):** Edit Order read a line price as `-5` = 5, `1e5` = 15 with no cap; both sheets read a discount as `-5` = 5, `1e2` = 12; a flat 500 switched to `%` was clamped to 100% (**a free line, with no word**); an uncommitted discount could miss New Order; Edit Order Save did not commit the field in use and its price focus handler could overwrite typed text. Now one reading, limits (percent 0..100, flat 0..line amount), a reason on the row, and Save / Place order refuse while one is unread. Evidence: `orderDiscountFlow.test.js`, `orderMoneyFields.test.js`; design `specs/2026-11-26-no3c-edit-order-money-fields-design.md`.
166. **NO3c, OPEN, FOUND, not changed (no last line of defence for a discount):** `OrderPlan._line` and the server accept any `discountValue` >= 0 (a percent of 150, a flat above the line); `computeOrderTotals` clamps it. Only the two sheets enforce the limits. Fix shape: `OrderFlow.discountFits` in the planner (`bad-line`) plus the same rule in `checkCreateOrder`; server deploy needed.
167. **NO3c, OPEN, FOUND, not changed (spreadsheet import is lenient):** `ImportPreviewDialog` reads "Unit Price", "Tax %" and "Discount Value" with `parseFloat`: `-5`, `1e30` and `12abc` (as 12) pass, with no cap and no negative check. Fix shape: `AddProductFlow.moneyState` + `discountFits` with a row warning; do it with step 4 (import chunking).
168. **NO3c, OPEN, decisions with a default (D-NO3c-4, D-NO3c-6, Q-NO3c-1, Q-NO3c-2):** a switched discount that does not fit becomes 0; on a completed order, lowering units under a large flat discount now needs the discount lowered before Save (before: the line silently became free). Veto in the PR.
169. **NO3c, OPEN, judged:** an Edit Order line identical to the saved one is never checked, so an old order with a price above 1e9 or a discount above the line stays saveable (and stays wrong) until someone edits that line. (Corrected in the 2026-11-29 review: `OrdersStore` turns a saved `price` and `discountValue` stored as text into numbers before the sheet opens, so such a line IS identical and is skipped like any other.)
170. **NO3c, OPEN, unproven locally (device only):** both dialogs cannot load headless (Felgo). The real handler text runs in Node over stand-in rows in both focus-loss orders; Qt's real signal order, what a destroyed New Order field emits, the red borders, the message layout in Edit Order and TalkBack are device checks.
171. **NO3c, OPEN, pre-existing, observation:** when Enter refused an entry the field keeps focus; if the person then taps that same field no focus change happens, so the refusal stays until they type or tap elsewhere and back. Both sheets, price since NO3b. Fix shape: also clear on `onPressed`.
172. **NO3c, OPEN, observation:** the four money fields repeat about 30 lines of styling and wiring each. A `MoneyField.qml` component is the clean fix (design approach B); not done inside a money fix.
173. **Observed 2026-11-26 on push, OPEN, not investigated (security):** GitHub reported 27 Dependabot alerts on the default branch (1 critical, 10 high, 10 moderate, 6 low). Which packages and whether they reach deployed Functions was not checked. Lead: read `/security/dependabot` and triage the critical and high ones as their own slice. **TRIAGED and mostly FIXED in DEP1 (2026-11-29): see 174 to 177.**

## Dependency hygiene DEP1 (2026-11-29): findings and limits, open unless marked

174. **DEP1, FIXED (173, functions, shipped code):** 14 alerts in `functions/package-lock.json` (1 critical `proxy-addr`, 3 high `body-parser`, `@fastify/busboy`, `@grpc/grpc-js`, plus `node-forge`, `qs`, `fast-xml-parser`, `uuid`). `npm audit fix` (no force) moved 14 lock entries: the 7 flagged packages listed here plus 7 they pull in (`@google-cloud/storage` 7.21.0 to 7.22.0, `@nodable/entities`, `content-type` under body-parser, `fast-xml-builder`, `is-unsafe`, `strnum`, `xml-naming`): `proxy-addr` 2.0.7 to 2.0.8, `body-parser` 2.3.0 to 2.4.0, `@fastify/busboy` 3.2.0 to 3.2.6, `@grpc/grpc-js` 1.14.4 to 1.14.7, `node-forge` 1.4.2 to 1.4.4, `qs` 6.16.0 to 6.17.1, `fast-xml-parser` 5.10.1 to 5.12.1. `functions/package.json` is UNCHANGED. Our code never reads `req.ip` or uses these libraries directly (grep of `functions/index.js` and `lib/`), so the exposure was through `firebase-functions` and `firebase-admin`, not our handlers. Functions 2486/2486 before and after. `@google-cloud/storage` is the bumped package on a path we use (`bucket.file().save()` and `.delete()` in the photo upload and delete handlers and the cleanup sweep); the unit tests mock Storage, so only the CI E2E (storage emulator) and the device photo steps prove it.
175. **DEP1, OPEN, low (one `uuid` advisory stays in functions):** `uuid` below 11.1.1 (moderate: a v3/v5/v6 call that passes a buffer). It comes from `google-gax`, `gaxios`, `teeny-request` and `retry-request`, all under `firebase-admin` 12.x. Read in `node_modules`: each calls `uuid.v4()` with no buffer, so the advisory is not reachable. The fix is `firebase-admin` 12 to 14 (a MAJOR; the root test tooling already runs 14). Not done inside a security patch: it needs its own slice with the deploy and the emulator tests as the oracle. Recommended, not urgent. **Lead for that slice (added in the #224 sweep):** Dependabot PR #178 already proposes it (`functions/package.json` `firebase-admin` ^12.6.0 to ^14.5.0; `@google-cloud/storage` 7 to 8, `@google-cloud/firestore` 7 to 9, `google-gax` 4 to 6). Its CI on 2026-11-01 (base `2c713ee`): QML, Functions and Rules green, E2E RED: 10 of 20 E2E suites fail in `initTestCase` warm-up with `{"ok":false,"error":"invalid-token"}` (BulkImportChunking, Inventory, Orders, OrdersStore, ProductLegacyPhotoUrl, ProductPhotos, ReturnAfterMetadataEdit, StaffStore, StockBatchStore, SupplierStore). Cause NOT verified: the job log is not reachable from the sandbox (the log host is blocked). First guess to test: ID-token verification against the Auth emulator changed in `firebase-admin` 14.
176. **DEP1, OPEN (root lock, dev only, partly fixed):** the root lock is test tooling (rules tests), never shipped. Fixed with `npm update` of seven names (10 packages, 35 lock lines, 0 added, 0 removed): `@fastify/busboy`, `brace-expansion`, `re2js`, `fast-xml-parser` and the `google-gax` copy of `@grpc/grpc-js`. Still open: `@grpc/grpc-js` 1.9.16 pinned by `@firebase/firestore` (5 high in `npm audit`, one cause; only a `firebase` web SDK release fixes it), and `minimatch` and `uuid` chains (moderate). `npm audit fix --force` is NOT an answer: it proposes `firebase` 9.14.0, a downgrade across three majors. Plain `npm audit fix` closes more (it reaches `uuid` and `minimatch`) but rolls `firebase` 12.17 to 12.19 and `firebase-admin` 14.2 to 14.5.1 with 76 lock entries changed and 76 removed. Not taken: too wide for a dev-only lock. Say the word and it is a separate small PR.
177. **DEP1, FIXED / OPEN (scripts, local tool):** `sharp` pinned `0.35.2` to `0.35.5` (librsvg and libheif advisories). Imported and rasterised an SVG with 0.35.5 in a scratch folder. NOT run: `gen-icons.mjs` itself (it writes `assets/`; owner runs it next time icons change). Dependabot PR #178 (base `2c713ee`, `mergeable_state` unstable, 5 files) is superseded for the patched packages, but it is NOT only stale: it is the one branch that also bumps `firebase-admin` to 14 (see 175) and its E2E was red. Do not merge it. Closing it is the owner's call (recommended, with the note in 175); I did not close it. GitHub's alert count updates only after the merge: expected to fall from 27 to the `uuid` (functions) and `grpc-js` (root, firebase SDK) groups plus `minimatch`, `uuid` (root).

## Atomic ops AO1, order adjustment server operation (2026-11-29): findings and limits, open unless marked

178. **AO1 process, OPEN, email, needs the owner:** the task prompt of 2026-11-29 says every commit carries `dextran52@gmail.com`; `CHECKPOINT.md` of the previous session (PR #222) says `lkdwtaher@gmail.com`; items 111 and 118 name `allibaas1998@gmail.com` and `allibaas52@gmail.com`. This PR follows the prompt in front of the session (`dextran52@gmail.com`, author and message). Say ONE address; the next session records it in `ways-of-working` and here. History is not rewritten. **PR #225 sweep (2026-11-30):** the Project instructions in force name `lkdigitalworks@gmail.com`, and the sweep commits use it (author and message). Owner to confirm; then this closes.
179. **AO1, OPEN, needs the owner (Q-AO-2):** the new server gate refuses `adjustOrder` for the `staff` role (mirrors `DataModel.onAdjustOrder`). `DataModel.adjustOrderForImport` skips that role check on purpose ("import-level access is gated at the import entry point"), and a read of `qml/` found no such gate. If a staff user can import with overwrite rows, AO3 must decide: send those adjustments (they would be refused for staff) or gate the import. No behaviour changes until AO3 (nothing sends the op).
180. **AO1, OPEN, FOUND, not changed (closes in AO3):** `InventoryStore.creditStockNoBatch` is fire-and-forget: if its `recordDelta` fails the only trace is a `console.warn`, so a restocked return can leave the order and ledger saying "returned" with the stock unchanged. The `adjustOrder` operation removes the call from this path.
181. **AO1, OPEN, FOUND, not changed:** the server cannot verify an adjusted order's `tax` and `total` (they come from ledger rows the transaction does not read). They stay the planner's; AO2 must pin them with a Node chain test (plan, real validator, real apply, read back) like NO2.
182. **AO1, judged, NOT changed:** (a) the explicit `kind === "mint"` refusal in `checkAdjustOrder` is a mutant-equivalent line (a mint op names an entity the branches below already refuse); kept as a one-line defence that states the rule. (b) The `kind` checks on the order, ledger and inventory branches were deleted as redundant (`action`, `before` and `deltas` exist only on one kind). (c) Server default kind by direction (`DEFAULT_KIND_BY_OPTYPE`) was rejected for explicit, pinned movements (design D-AO-8).

## PR #225 sweep (2026-11-30, AO1): code review, QML review, ponytail audit, single-threaded

183. **AO1 sweep, OPEN, FOUND (pre-existing, security scope):** the `adjustOrder` role gate is NOT a security boundary yet. A staff token can still make every write an adjustment makes through other doors: `recordMutation` (an `order` update on a completed order, a `transaction` create), `recordDelta` (any stock or batch increase), or a `completeOrder` operation (no shape check, no role gate). Only the screen (`DataModel.onAdjustOrder`) stops it today. The gate stays (cheap, matches the phone, and it is the one door AO3 will use); the code comment and design D-AO-9 claimed more and were corrected. Closing it needs its own design: server rules for who may change a `completed` order and for ledger creates, across all write endpoints.
184. **AO1 sweep F1, FIXED in the PR:** `checkAdjustOrder` refused a clamp only on a DECREASE. The engine lifts any result below a clamp up to it, so an increase with a clamp stored a quantity nobody planned: a +1 batch restore with `clamps: {qtyRemaining: 500}` stored 500 (test B-11 shows it on the real engine). A batch has no movement row, so nothing else caught it; on stock the planner's movements would have failed `movement-qty-mismatch` instead. Now a clamp on the changed field is refused in either direction (V-6 +6 rows, B-11, monkey invariant tightened, one emulator row). Other op types are unchanged on purpose: they have no shape check, and an uncapped increase is already possible there without a clamp.
185. **AO1 sweep, OPEN, carried requirements for AO2/AO3** (design section 6, C-AO-1..4): (a) never send an adjustment with no ledger row: an identical import overwrite row of a completed order, and a discount change under half a cent, produce one today and the server refuses it as an app bug; (b) a drift-repair batch takes a literal, nonce-derived id (no mint, like `CompletionPlan`), sellable for returned units and already consumed for an added-units shortfall; (c) an import overwrite sends the envelope as a separate `logic.updateOrder` just before the adjustment, so the adjustment's `before` can be stale: fold the envelope into the adjustment or plan after it lands; (d) a resend that answers 403 because the user's role was lowered in between may have landed: refresh, never roll back.
186. **AO1 sweep, judged, NOT changed:** (a) the role gate runs before the replay check (185d), the same order as the older owner/admin gate; moving it would read the marker before the role for every op type, for a case AO3 can handle on the client. (b) `checkAdjustOrder` does not pin a repair batch's fields (`qtyReceived`, `unitCost`, `note`): any member can already create a `stock_batch` with `recordMutation`, so a pin adds no protection here; the planner owns them (D-AO-3). (c) Mixed movements on one delta (`sale` -5 and `sales_return` +2 for -3) pass: every row has its real direction and the sum must equal the applied delta. (d) qt-qml-review: the PR's only QML-side change is two plain-JS lines; lint on the touched `tests/tst_FailureCause.qml` reports JS-1 (`var`) on untouched lines only (house style). (e) ponytail: no dead code, no new dependency; `canAdjustOrders` stays a named one-liner because the guard test pins it.
