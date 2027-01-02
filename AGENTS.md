# AGENTS.md

## Overview

This file defines specialized agents and their roles for the **BusinessManagement** App_UI project — a cross-platform inventory and business management app built with Felgo QML for Android and iOS.

Each agent is scoped to a specific domain, enabling efficient parallel development and agentic workflows.

**See also:** `docs/superpowers/KNOWN-ISSUES.md` (general deferred-issues log) and
`docs/superpowers/ASYNC-REENTRANCY-BUGS.md` (severity-ranked tracker for the async
re-entrancy/double-submit bug class — started 2026-09-15, cross-check any new async orchestration
work against it).

**Role access:** `docs/ROLE-ACCESS.md` is the per-role matrix (as built, with gaps marked); design and findings in
`docs/superpowers/specs/2026-11-29-role-access-audit-design.md`. Change a role gate => change the table in `qml/helper/RolePolicy.js` (Skill 197), the matrix, and any server/rules mirror in the same PR; `functions/test/rolePolicy.test.js` pins them.
Server role rules live in `functions/lib/rolePolicy.js` (Skill 208): a copy of the phone's table, pinned equal by `functions/test/serverRolePolicy.test.js`; every write endpoint asks it (`writeDenied`, `operationDenied`, `batchDenied`) after the context and before the apply step. Never add a role literal to `functions/index.js`. Since RA2b-1 a role without `reassignSeller` writes only its own orders, and a role without `adjustOrders` never changes a completed one (view only on the phone too, `AuthStore.canAdjustOrders`); a new order or sale-row write path for such a role must be added to `orderWriteDenied` / `transactionWriteDenied` and its screen (Skill 216). A new write path needs a line in the grid in `index.handlers.ownerOnlyWrites.test.js` and, if staff send it, a check against `CompletionPlan`. What a completion CONTAINS is checked for roles without `adjustOrders` by `functions/lib/completionCheck.js`: a change to what the phone puts in a completion (`CompletionPlan.js`, `buildSaleDocs`, order totals) must change that check and its contract test in the same PR (Skill 219). E2E tests whose "other user" writes products, staff docs or stock use `fixture.adminIdToken`, not the staff identity.
Linking a login to a staff profile goes ONLY through `StaffStore.linkAppUid` / `StaffLinkPolicy.checkLink` (Skill 203); do not call `setAppUid` from new code. A role change to staff goes through `AuthService.makeMemberStaff` / `updateMemberRole` (Skill 204); never write a role without a linked profile. Removing a member goes through `AuthService.removeMember`, which also frees the profile that held the login (Skill 205); a sheet opened inside another sheet needs `consumeBack()` on its owner and a close with it.

---

## Session & Sandbox Conventions (established 2026-08-30)

Four standing rules, written down once so they don't need repeating each session:

**1. Sandbox execution limits are not a reason to leave code unwritten.** A Cloud sandbox session
can't build the actual Felgo/Qt app (Windows/Felgo toolchain, Taher's machine only) and can't run
the Firebase Local Emulator Suite end-to-end (confirmed 2026-08-30: `firebase-tools` installs and
runs fine via `npm`, but the emulator's own jar download 403s specifically because
`storage.googleapis.com` isn't in the sandbox's network allowlist — a precise, checkable reason, not
a vague "Firebase doesn't work here"). Neither limit is a reason to skip writing QML, Cloud
Functions, or E2E test code that depends on them. Taher has the full toolchain locally, CI
(`checks.yml`) runs the real suite on every push, and either can hand back logs/output for
follow-up debugging. Write the code, push it, let CI and Taher's machine be the verification layer
— don't gate *writing* code on whether *this particular session* can prove it green.

  **Corroborating correction, same date:** a Cloud session had previously stated as fact that this
  sandbox "can't run qmltestrunner" — untested assumption, not a checked one. It was wrong: a real
  `qmltestrunner` runs directly in this sandbox via `apt` (no scratch-copy trick needed), and as of
  2026-08-30, 315 of 337 QML test files pass for real, with a known 22-file floor from a Qt-version
  API drift (6.4.2 here vs CI's 6.8), not a real failure. Run
  `scripts/setup-sandbox-qmltestrunner.sh` to install the exact `apt` package set (see SKILLS Skill
  54 for the discovery process and current failure signature). General lesson, not just a QML one: check a capability (`apt-cache
  policy`, an actual install attempt) before asserting it's unavailable — this one cost a mid-session
  correction that a five-minute check would have avoided.

**2. Don't wait for a chat-window "looks good" before pushing.** Taher's actual review loop is:
Claude pushes to a branch in the same pass → CI runs the real suite → Taher reviews the diff on
GitHub and runs on-device tests → any follow-up happens in a later session with his findings as
input. There's no chat-sandbox review step in that loop by design — waiting for one just stalls
work Taher can't act on until it's already on GitHub. This isn't new (session mechanics already
say Claude pushes autonomously); the clarification is *why*: it's not just permission to skip
asking, it's a description of where verification actually happens — GitHub CI and Taher's own
machine, not this chat.


**3. Read order (token budget).** Do NOT read `SKILLS.md` in full: it is ~300 KB (~75k tokens). Read `SKILLS-INDEX.md` (~12 KB, generated), then read the FULL text of every skill whose title touches the task (`awk -v id=104 '/^## Skill /{p=($3==id":")} p' SKILLS.md`). Before touching an area (stores, gateway, outbox, photos, tests, CI) `grep -i <area> SKILLS-INDEX.md` and open every match; skipping a matching skill repeats a mistake that was already paid for. After adding or renaming a skill heading run `node .github/scripts/skills-index.js --write` (a script test fails the PR if the index is stale). Do not read `AGENTS.md` / `README.md` end to end either: use the section map (`grep -n '^## \|^### '`) and open the section you need.


**4. There is no production. Do not ask about it, plan for it, or design around it (Taher, 2026-10-25).** No production code has been released, none is planned for the near future, and there is no real data anywhere: dev tenants only. So never raise production rollout order, app version skew, minimum-app-version gates, live-data migrations, backward compatibility with old builds, or "before the first production tenant" caveats, and do not add them to docs. When a design choice only matters for a released product, pick the simplest option and move on. This will change when Taher says a release is planned; until then it holds.

---

## Current Feature Status

| Feature | Status |
|---|---|
| Multi-tenant Firebase Auth (email + Google) | ✅ Done |
| 4-role RBAC (owner / admin / manager / staff) | ✅ Done |
| Tenant workspace creation & member invitation | ✅ Done |
| Orders CRUD + delete + auto-approve | ✅ Done — delete row-UI landed via `feature/product-order-delete-ui` (the backend logic pre-dated it; the button didn't exist until this branch — see Skill 58) |
| Inventory CRUD + delete | ✅ Done — same as above, row-level delete button added via `feature/product-order-delete-ui` |
| Staff CRUD + delete + credential provisioning | ✅ Delete done — row-level button added 2026-09-21 (see SKILLS Skill 68). Credential-provisioning failures were completely silent (staff roster saved, but Team Members never got the person and nothing said why) — fixed 2026-09-27, see SKILLS.md Skill 72; underlying reason provisioning was failing for Taher's specific repro is still unconfirmed pending on-device retest. |
| Sales analytics from live completed orders | ✅ Done |
| Analysis page — 6 view modes (Value/Purchased/Current/Revenue/Sold/Profit) | ✅ Done |
| Analysis — by-category & by-supplier breakdown charts on every view | ✅ Done & device-verified |
| Analysis filters (date / supplier / channel / staff / category) + xlsx export | ✅ Done |
| Staff activities from real data | ✅ Done |
| Profile Settings dialog | ✅ Done — owner-only workspace rename, coordinated multi-doc save (2026-07-31, Skill 36) |
| Member management dialog | ✅ Done |
| Empty-state UI for Analysis page | ✅ Done |
| Success toast for key operations | ✅ Done |
| QML unit-test harness (qmltestrunner, first suite landed) | ✅ Done |
| PR CI status comment (pass/fail summary + per-job failing-test breakdown + logs links, `checks.yml`) | ✅ Done, `feature/pr-ci-status-comment` — SKILLS.md Skill 56 |
| Firebase deploy on merge to `main` (functions + firestore rules + indexes, one-tap approval Environment `firebase-deploy`, `deployed-main` tag path filter, fail-closed gate check, stale-deploy guard, `mark-deployed` job) | ✅ Built + review-swept 2026-10-29, `ci/2026-10-28-deploy-on-merge` (PR #173) — script, executed-shell and wiring tests green (274/274 in the CI glob); **not run on GitHub/GCP**: Taher must do the one-time Environment (first) + WIF (last) setup in order (design `specs/2026-10-28-ci-deploy-on-merge-design.md`). |
| Fix: completed-order discount/price edit on a taxable line left tax stale (order-level AND Analysis/Reports aggregation) | ✅ Done, `fix/2026-09-02-price-adjust-tax-delta` — SKILLS.md Skill 59 (renumbered from 57 after rebasing onto main, which had independently claimed 57/58). Node-side (`functions/lib/realisedMath.js`) genuinely tested, 195/195 `functions/` suite passing; QML-side pending CI |
| Editable per-line price in New Order dialog | ✅ Done |
| Swipe left/right between Analysis report views | ✅ Done |
| Add Product advanced section open by default | ✅ Done |
| Mandatory always-visible staff app-login fields | ✅ Done |
| dev/test/prd Firestore environments (build-time via PRODUCT_STAGE) | ✅ Done |
| Cloud Functions env-awareness (all 4 functions resolve db per request) | ✅ Done — pending real deploy/emulator verification |
| Paginated reads, all 6 growing stores (fixes silent truncation past Firestore's internal page-size threshold) | ✅ Done — pending qmltestrunner run |
| Write-path fix (no more collection-wide bulk overwrite on a single mutation) | ✅ Done |
| Bulk-import chunking (>150 rows since P1 S1b, was 200, split into `Gateway.maxBatchSize`-sized batches, permanent-failure rollback + notify) | ✅ Done — pending real `qmltestrunner`/emulator run, see Skill 57 |
| `computeAnalysis` Cloud Function (server-side Revenue/Profit/Sold/Purchased aggregation) | ✅ Built, tested (Node-side) — not yet wired into SalesPage.qml, not yet deployed |
| SalesPage.qml cutover to server-side analysis | 📋 Deferred — separate future project, not a thin swap (see `docs/superpowers/specs/2026-07-06-scale-reads-writes-analytics-design.md` §9.1) |
| India compliance roadmap (design) | 📋 Approved — P0 substantially implemented, see below |
| Login as non-owner roles (staff/admin/manager) + multi-user cross-actor tests | 📋 PENDING — DRAFT design `docs/superpowers/specs/2026-10-25-multi-role-login-design.md` (decisions open, resume after compliance); `Gateway.provisioningAvailable` is still `false`, so no second login can be created from the app; see `docs/superpowers/KNOWN-ISSUES.md` ("No way to log in as staff") |

---

## India Compliance Architecture (Approved 2026-06-06)

Full design: `docs/superpowers/specs/2026-06-06-india-compliance-roadmap-design.md`.

The app is legally part of its customers' "books of account" / "electronic records" under Indian
law (Companies Act §2(13), CGST Rule 56, IT §44AA, DPDP Act) **even though it excludes billing**.
A master roadmap decomposes compliance into sub-projects P0–P7.

**Scoping decisions:** target = all segments (build to strictest common denominator → MCA-grade
immutable logging is P0); backend = add Firebase Cloud Functions gateway; sequencing =
foundation-first; manufacturing/BoM (56(12)) + digital signature (56(15)) deferred.

### The architectural spine — two-tier data model + Cloud Functions gateway

The current **client-direct Firestore REST** model cannot satisfy MCA Rule 11(g) (any member can
edit/delete; client forges identity & time). The fix:

- **Ledger tier (immutable, server-owned):** `audit_log` (new), `transactions`, `stock_batches`,
  `stock_movements` (new), plus mutation snapshots. Firestore rules = **read-only to clients**;
  the *only* writer is a Cloud Function (Admin SDK). **Append-only — no update, no delete.**
- **Working tier:** live `inventory`, `orders`, `staff`, `suppliers` the UI edits. Every mutation
  calls the gateway, which writes the doc **and** appends a ledger entry in one transaction.
  Since P1 S2c `inventory` is **gateway-write-only** in `firestore.rules` (members read it, only the
  Cloud Functions write it; `isGatewayWriteOnlyCollection`, Skill 126). `orders`, `staff`, `suppliers`
  and `removed_staff` are still client-writable at the rules level; locking them is a separate follow-up.
  **Authorization holes (PR #156 sweep, probe PR #157, S2f design `specs/2026-10-24-s2f-authz-hardening-design.md`, Skills 127-128):**
  (F3, fixed in S2f-1, PR-A) the gateway used to trust the self-writable `users/{uid}` doc: tenant, role and
  status now come from the member doc only (`deriveContext`: no member doc, a role outside owner/admin/manager/staff, non-active
  status or unsafe tenant id = 403 `no-tenant-context`, each refusal logged with a reason code); (F1) the fallback also matches `members/{uid}`,
  so any member, even `staff`, can write a membership doc; (F2) `isMember` ignores `status`. F1 and F2
  are fixed in S2f-2 (PR-B, stacked on A; `members` is excluded from the wildcard, `isMember` = active
  member with a valid role, `canAssignRole` mirrors the policy, member `uid` and tenant `ownerId` are immutable on update, an admin cannot change or remove a peer admin: `canManageTarget` in the rules, `qml/helper/MemberPolicy.js` in the client) once merged and deployed. `staff`/`removed_staff` role gates
  are no longer directly writable after S2f-4/5 (PR-C: the wildcard write guard is an allow-list, `isClientWritableCollection`; any new client-written collection must be added there with a test). Do not describe the rules as sound or the
  owner/admin gates as enforced until S2f-2 and S2f-4 are deployed.
  **S2f-3 (branch `feat/2026-10-28-s2f3-access-wording`, Skill 142):** the client no longer takes the role from `users/{uid}`. `AuthService._loadUserProfile` reads the users doc for the tenant pointer only, then `_verifyMembership` reads the OWN member doc and `qml/helper/AccessState.js` decides (`classify` -> `outcome`): ok opens the app with the member's role, removed / suspended / role / unverified set `AuthService.accessBlock` and `Main.qml` shows `AccessBlockedPage` (z 300). Rules for any change here: (1) never apply `AuthStore.applyTenantContext` or emit `tenantContextReady` before the member doc has been read; (2) never default a role (`|| "owner"`, `|| "staff"`); (3) `VALID_ROLES` exists in `AccessState.js`, `functions/index.js` and the rules' `roleIsValid`, change all three (a Node test pins it); (4) every profile load takes `_profileSeq` and every callback checks it; (5) dynamic text on the screen is `Text.PlainText`; (6) sign-out from the screen goes through `app.askLeave`; (7) a retry keeps the screen up: `accessBlock` is cleared only by a definitive answer (never at the top of `_loadUserProfile`), the page's `visible` must not depend on `profileResolved`, and `AccessState.outcome` gets the block that is showing as `prevBlock` so a failed check never lets a blocked member in. (8) `applyTenantContext` is called only from `_applyAccess`, `_ensureTenantName` and `createTenantForCurrentUser` (a source pin lists them; `setTenantContext` was deleted because it applied any role it was given); (9) every async callback of the load path that writes session state (`_ensureTenantName`, `loadTenantMembers`) drops an answer for a tenant that is no longer current, and `signOut` clears the roster; (10) `_handleBack` skips the overlay and tab steps while `accessBlockedPage` is visible; (11) only a 404 on `users/{uid}` means a new account (onboarding): any other failure reading it goes through `_applyAccess` like an unreadable member doc, and `createTenantForCurrentUser` writes nothing unless the users doc was read or was a 404; `_verifyMembership` only reads the member doc, the decision lives in `_applyAccess`; (12) a users-doc 404 while `accessBlock` is set keeps the block and never starts onboarding (D13), and `leaveCurrentTenant` writes the users doc only after a successful read or a 404 (D14), because `FirebaseService.put` replaces the whole doc. Behaviour of these functions is tested by running their real text in a sandbox (`.github/scripts/__tests__/accessBlockBehavior.test.js`); add a scenario there for any new rule, and a mutant. `FirebaseService.get` passes the HTTP status as a third callback argument. **D15 (sixth session):** `LockManager` marks a 403 `no-tenant-context` acquire `noAccess`; every `LockManager.acquire` caller maps the result with `FailureCause.lockState(result)` (`granted | denied | no-access | error`) and shows `FailureCause.forAccess().text` for `no-access`; never file a non-granted acquire under "edited elsewhere" (`lockNoAccessBehavior.test.js` pins the four callers and runs the real bulk-Approve text). The bulk loop skips the rest after the first 403 with a `while` loop (never one recursive `_next()` per order: stack depth must not grow with the batch; the test samples depth on 5000 orders). **D16 (eighth session):** `LockManager._post` has the QTBUG-49896 status snapshot and a 15 s request timeout (answer delivered once; a timeout reads as status 0 = `reason "error"`), renewal keeps the hold on status 0 or an unreadable answer (`_renewalLost`), and bulk Approve stops asking after 3 consecutive no-answers (circuit breaker, id list capped at 5); `lockTransportBehavior.test.js` runs the real `_post` against a fake XHR (Skill 144).
  **L3 session lifecycle (branch `docs/2026-10-31-l3-session-lifecycle-design`, design + test plan only, Skill 148, D1c/D2a/D5b DECIDED 2026-10-31, D3/D4/D6/D7 open, slice A unblocked):** `docs/superpowers/specs/2026-10-31-l3-session-lifecycle-design.md`. Verified: a re-check on token refresh ALREADY exists (`refreshIdToken` -> `_loadUserProfile`) but it raises the sign-in cover, blanks Orders and re-syncs every store about hourly and on every reconnect (read from code, device check = test-plan B0); there is no resume hook; the server answers one code for six causes. Slices: A silent re-check + resume (client), B additive server `reason`, C client uses it; recommended order A, L4, B, C. Do not build before the `Taher:` lines in the design are filled. Never change `deriveContext`'s `null` return (fail-open risk). **Slice A BUILT 2026-11-01 (branch `feat/2026-10-31-l3a-silent-recheck`, Skill 149, CI unverified, nothing seen on a device):** `qml/helper/SessionRecheck.js` + `AuthService` silent path (`checking` flag; `_contextSynced` makes the first answer of a sign-in count as a change, else cold start never syncs the stores; `requestRecheck` is the ONLY door to `_loadUserProfile(true)`; cold start, sign-in, onboarding and Try again stay full loads that always emit `tenantContextReady`), resume hook and role toast in `Main.qml`. A check out for 120 s counts as lost; a refresh answer after sign-out is dropped. Tests: `sessionRecheck{,Behavior,Wiring}.test.js` + `tests/tst_SessionRecheck.qml`. Open: D3, D4, D6, D7, L4, slices B and C. **PR #180 fold-in (2026-11-01):** Q1-Q4 decided by default: silent check ignores unreadable other-workspace answers, workspace change = `moved` access screen + `_closeAllForWorkspaceChange`, `ensureFreshToken` silent, `AccessState.roleLabel`; Skill 149 items 15-17.
  **L3 session lifecycle (branch `docs/2026-10-31-l3-session-lifecycle-design`, design + test plan only, Skill 148, D1c/D2a/D5b DECIDED 2026-10-31, D3/D4/D6/D7 open, slice A unblocked):** `docs/superpowers/specs/2026-10-31-l3-session-lifecycle-design.md`. Verified: a re-check on token refresh ALREADY exists (`refreshIdToken` -> `_loadUserProfile`) but it raises the sign-in cover, blanks Orders and re-syncs every store about hourly and on every reconnect (read from code, device check = test-plan B0); there is no resume hook; the server answers one code for six causes. Slices: A silent re-check + resume (client), B additive server `reason`, C client uses it; recommended order A, L4, B, C. Do not build before the `Taher:` lines in the design are filled. Never change `deriveContext`'s `null` return (fail-open risk).
  **Atomic restock, client layer R3 (branch `feat/2026-11-01-r3-restock-plan`, Skill 150, dormant):** `qml/helper/RestockPlan.js` (`build` plans the ordered ops with `{{sup}}`/`{{batch}}` mints; `reflect` reads the server's answer), restock keys in `OperationKeys.js`, `FailureCause.forRestock`, `SupplierStore.addLocalSupplier`, `InventoryStore.applyRestockResults`. R4 calls them from `InventoryStore.restock` (test P-1 now pins exactly one caller). Design `docs/superpowers/specs/2026-11-01-r3-restock-plan-design.md` (T1-T10), status `ATOMIC-OPERATIONS-STATUS.md` section 8. The key is made once at the tap; a restock answer is applied whole or not at all; a replay does not set the stock. Planner tests run the real QML helper text against the real server code (`functions/test/testSupport/qmlHelpers.js`). Review sweep of PR #181 added: `build` also refuses a non-finite total (`bad-cost`) and an oversize doc (`too-large`, `DocLimits`), `FailureCause` classifies every server validator code (guard: `functions/test/failureCauseCodes.test.js`); observations O1-O4 for R4 are in `ATOMIC-OPERATIONS-STATUS.md` section 9.
  **L4a non-blanking refresh (branch `feat/2026-11-02-l4a-resume-refresh`, Skill 151):** `qml/helper/RefreshPolicy.js` (pure: `decide` run/wait/drop, `swapOk`, `wantExpired`, `runLost`, `allCommitted`); each of the six paged stores has `refreshFromFirebase(guard, done)` (private buffer, own `refreshing` flag, never touches `hasMore`/`loadingMore`/`listComplete`, `_cancelRefresh()` is the first line of `_resetAndFetch` and `clear`); `DataModel.requestRefresh(trigger)` is the ONLY caller (pinned) and reads the live gate into one snapshot (outbox items and revision, `Gateway.inFlight`, `LockManager.anyHeld`, `PhotoQueue.pendingCount`, `AuthService.isSessionOpen()`/`checking`/`tokenNeedsRefresh()`). Triggers: `Main.qml` resume hook, `onIsOnlineChanged`; "manual" is for L4b. Rules: STALE 5 min, spacing 15 s, wait TTL 2 min, run TTL 3 min. Design `docs/superpowers/specs/2026-11-02-l4a-resume-refresh-design.md`.
  **Atomic restock, wired in R4 (branch `feat/2026-11-02-r4-restock-wire`, Skill 155):** `InventoryStore.restock(productId, amount, party, unitCost, reason, callback(ok, queued, refusal))` sends ONE `recordOperation("restock")`; pure decisions are in `qml/helper/RestockFlow.js`. The durable outbox item is the latch (`OutboxStore.hasQueuedOperationFor`, `InventoryStore.hasQueuedRestock`): a second restock of the product is refused while one is queued, the product is hidden from the New Order picker and refused at completion. An answer is applied in ONE place (`_applyRestock`): a live callback marks `_restockSettled`, the `DataModel` Connections handler (`onRestockApplied/onRestockRejected`) acts only on unmarked answers (queued, slow, relaunch, replay; a replay leaves stock alone and re-reads). `amount || 10` is gone. Design `docs/superpowers/specs/2026-11-02-r4-restock-wire-design.md` (R4-D1..D10), status `ATOMIC-OPERATIONS-STATUS.md` section 10 (open items P1-P6). Node tests run the real function bodies (`functions/test/restockWire.test.js`). The R3 line below describes the layer R4 now calls; its "nothing calls them" note is history.
  **Restock Confirm fix (branch `fix/2026-11-09-restock-confirm-noop`, Skill 156):** `RestockDialog` lacked `import "../helper/RestockFlow.js" as RestockFlow` (`qml/helper/qmldir` does not expose `.js` files), so the Confirm tap threw before `busy = true` and looked dead. Fixed, and the tap is now `RestockDialog._confirm()` (one try/catch, inputs captured at the tap). Guards: `functions/test/qmlHelperImports.guard.test.js` (every `.qml` must import each helper `.js` it uses; scanner in `testSupport/qmlImportScan.js`) and `functions/test/restockDialogConfirm.test.js` (runs the real `_confirm` body in Node). Test plan `docs/superpowers/test-plans/2026-11-09-restock-confirm-noop-test-plan.md`. When adding a helper `.js` to a QML file, import it by name.
  **Toasts above dialogs + Restock busy overlay (branch `fix/2026-11-09-toast-and-busy-above-dialogs`, Skill 158):** dialogs and sheets are drawn in the window Overlay, above the whole item tree, so `ToastHost` (an ordinary item) was always under them. `ToastHost` now moves its pill into `QQC.Overlay.overlay` (z 10000) while a toast shows and back to the host in `_release()`; `RestockDialog` declares `busyMessage` so `BottomSheet` shows `BusyOverlay` (it needs `busy` AND a non-empty message). To show anything above a dialog, parent it to the Overlay while it is visible. Guards: `functions/test/toastHostLayer.test.js`, `functions/test/restockBusyOverlay.test.js`. Test plan `docs/superpowers/test-plans/2026-11-09-toast-and-busy-above-dialogs-test-plan.md`. Session 2 added a constant `busyMessage` to `AddProductDialog`, `AddStaffDialog` and `NewOrderDialog`; `functions/test/sheetBusyOverlay.test.js` is a repo-wide ratchet (a root-`BottomSheet` file that turns `busy` on needs a `busyMessage`, or an entry with a reason in its `NO_OVERLAY` list: `StuckWritesSheet`, `ProfileSettingsDialog`). Every answer path must drop `busy` before it writes error text, because the overlay covers the error label.
  **Restock dialog, R5a (branch `feat/2026-11-10-r5a-restock-dialog-supplier-in-op`, Skill 164):** the sheet's inline "add new party" button used to mint and create a supplier BEFORE the restock (orphan supplier and a burned number if the restock was cancelled or refused). It is now "Use": the typed name is held in `dlg._newSupplierName` and sent as `{ newName }`, so the operation creates it (`RestockFlow.partyFor`, `newPartyChoice`; `supplierFor` also takes `{ id }`/`{ newName }`, where a name starting with `SUP-` is still a name). A name matching a known supplier (any case) selects that row. Limits live in `RestockFlow` (reason 500 = server `MAX_REASON`, supplier name 100, unit cost 1e9) and `AuthTextField` forwards `maximumLength` (Qt's name; pass 4 fixed it, see below). Still open: `activity_log` inside the operation, `recordPurchase` removal (R5b, notes in design `specs/2026-11-10-r5a-restock-dialog-design.md` section 5), and `AddProductDialog`'s identical inline row (add-product slice). PR #191 sweep: `costFromText` accepts only a plain decimal (no `0x10`, `1e3`), a known supplier name matches at any length, Confirm refuses a name typed in the new-supplier row but not sent with Use (`RestockFlow.unusedPartyText`), the stock line reads the typed quantity, `openFor` rewrites the SpinBox text, supplier names go through one `_cleanName` (NFC, no zero-width, folded whitespace) for storing and matching, and `RestockPlan._money` rounds the purchase total to 2 places.
  **Restock feed row, R5b (branch `feat/2026-11-12-r5b-activity-log-in-op`, Skill 166):** the activity row of a restock is the LAST op of the operation: `{ kind: "mutation", entity: "activity", entityId: "act-{{batch}}", action: "create", after: { id, kind: "product_restocked", title, subtitle, entityId, read: false, dismissed: false } }`. `activity` lives in `OPERATION_ONLY_ENTITIES` in `operationLogic.js` and must NEVER be added to `ENTITY_COLLECTIONS` (every single-record endpoint and the locks read that map; a guard pins it). The server refuses any other key (`invalid-activity`), stamps `actorUid` and an ISO `timestamp`, and replaces `{{$stock}}` in the subtitle with the stock this operation's delta left on the same product (`activity-stock-missing` when there is none before it). The client sends no actor and no time. `ActivityLog.adopt(entry)` shows the server's row (dedupe by id, 50 cap, no write); `InventoryStore._applyRestock` writes the old client row ONLY when the answer has no feed row (a restock queued by the previous build; KNOWN-ISSUES 25). `TransactionStore.recordPurchase` is deleted. Deploy functions before the client. Review sweep 1 (PR #197): `checkActivityOp` also refuses a SECOND activity op, `{{$stock}}` in the title, and a row whose `entityId` has no earlier inventory delta in the operation (`invalid-activity`; the token without a stock delta stays `activity-stock-missing`). The activity ID is deliberately NOT pinned to `act-{{batch}}` (KNOWN-ISSUES 30).
  **Add product, AP1 (branch `feat/2026-11-13-ap1-add-product-server-op`, Skill 168):** server only and DORMANT. `OP_TYPES` gains `addProduct`; `counterRegistry.js` gains `product` (`PRD-` + 3-digit pad, `counters/products`, entity `inventory`: the SAME counter doc the client mints from in `InventoryStore.nextProductId` and the bulk import, pinned by `counterRegistry.guard.test.js`). The `activity` entity is open to `restock` AND `addProduct`, each with ONE kind from `ACTIVITY_KIND_BY_OPTYPE`; an added product's row must name a product an EARLIER inventory CREATE of the same operation made, and the stock token is refused there. Restock's rules are unchanged. The opening stock is ledgered as `receipt` by `deriveForMutation` (no `opening` kind: a P1 decision, design D-AP-4). Two PR #199 sweep findings are pinned as documented-gap tests and are AP2's to build, DECIDED 2026-11-15 (design D-AP-11 = nonce in the ids, D-AP-12 = neutralise in the planner; contract in design section 9): the `created` row and feed row ids must carry the operation nonce, not only the product number (a re-issued number collides with a deleted product's surviving history: K-2, KNOWN-ISSUES 40), and typed text must have `{{` / `}}` neutralised (K-3, KNOWN-ISSUES 41). No client code may send `addProduct` until AP3; `operationLogic.addProduct.test.js` G-1 fails if any QML names it, and AP3 deletes that guard. Next: AP2 (client planner, dormant), AP3 (wire `InventoryStore.addProduct` and `AddProductDialog`; offline add is REFUSED, design D-AP-7, Taher to confirm), AP4 (device test).
  **Add product, AP2 (branch `feat/2026-11-15-ap2-add-product-client-plan`, Skill 171):** the client PLAN, pure and DORMANT (nothing imports it until AP3). `OperationKeys` gains `addProductNonce` (= the restock nonce), `addProductKey`, `isAddProductKey`, `createdTxId`, `productAddedActId`; `qml/helper/AddProductPlan.js` has `build` (ops: product mint, optional supplier mint, optional batch mint when stock > 0, optional supplier create, product create, optional batch create, `created` row, feed row; NO delta, the server derives the `receipt`), `reflect` (reads only the results, exactly one feed row and one `created` row, checks every cross-doc fact) and `neutralisePlaceholders` (lookahead, one space inside every `{{` or `}}`, D-AP-12). The `created` and feed ids carry the operation nonce (`tx-c-{{prd}}-<nonce>`, `act-{{prd}}-<nonce>`, D-AP-11). `build` REFUSES (never clips) a bad price, tax outside 0..100, bad stock, bad cost, a non-a REAL ISO `now` and `date` (shape and instant, PR #201 sweep F1), a known supplier id holding a brace pair; feed title and SKU are cut. `FailureCause.forAddProduct`; `DescribeItem` labels an add by the product name. Tests run the plan through the REAL server validator and apply (`functions/test/addProductPlan.test.js`); AP1 G-1 is narrowed to skip `qml/helper/`, and AP2 G-1 fails if anything outside the helpers refers to the planner; AP3 deletes both. AP3 checklist: design `specs/2026-11-15-ap2-add-product-client-plan-design.md` section 6 (the dialog must stop every value the planner refuses; `now` and `date` from one `Date`; resolve `unitCost` and `sellingPrice` defaults before `build`). KNOWN-ISSUES 43 (RestockPlan `now` is lenient), 44, 45.
  **Add product, AP3a (branch `feat/2026-11-16-ap3a-add-product-wire`, Skill 174):** `InventoryStore.addProduct` is ONE `Gateway.recordOperation("addProduct", plan.ops, plan.key, { awaitServer: true })`; the callback is `callback(ok, productId, refusal, status)` with status `applied`, `queued` or `unconfirmed`. Order inside the function: `AddProductFlow.makeInput` -> `AddProductPlan.build` (too-large worded by `tooLargeMessage`) -> supplier clash (`RestockFlow.queuedNewSupplierClash`, now also reads queued `addProduct` items) -> offline refusal (D-AP-7, AFTER the pure checks so a typo shows its own text) -> `_addNames[key]` -> send. Nothing is shown locally before the server answers. `_applyAddProduct` / `applyAddProductResults` reflect the answer (`AddProductPlan.reflect`), `_addSettled[key]` stops the late `operationApplied` signal from applying twice; a REPLAYED answer re-reads inventory and batches and never adds the product from the answer; `malformed-results` after commit is `unconfirmed` (no retry text, all four lists re-read). `DataModel` routes `Gateway.operationApplied/Rejected` for `addProduct` and emits `productAdded` only for `applied`. The dialog attaches the photo only when `status === "applied" && newId`. `_resolveSupplierId` is gone; `nextProductId` is dead code kept for a format pin (KNOWN-ISSUES 50). The dialog's inline supplier row is still the old one (AP3b, KNOWN-ISSUES 47). Node harness: `functions/test/addProductWire.test.js` extracts the REAL function bodies from `InventoryStore.qml` (`extractFunction`) and runs them with fake stores around the real server; QML twins `tests/tst_AddProductFlow.qml`, `tst_InventoryStore_addProduct.qml` are CI-only. e2e helpers go online inside try/finally for the add (KNOWN-ISSUES 49).
  **Add product, AP3b (branch `feat/2026-11-20-ap3b-add-product-dialog`, Skill 178):** the Add Product sheet decides everything before the store call in the pure `AddProductFlow.fromForm` (strict plain-decimal and whole-number parsing, limits, every error at once, `priceSummary` for the live pill); the typed new supplier is held by "Use" (`_newSupplierName`) and travels in the operation; `trySubmit` has the `try/catch` + `settled` shape of `RestockDialog._confirm`. Tests: `addProductForm.test.js`, `addProductDialogSubmit.test.js` (real `trySubmit` in a vm), `tests/tst_AddProductForm.qml`. Review sweep 1 of PR 207: the pill and Save share one resolver (`_resolvePrices`), the markup price is never below the cost, too-large values have their own texts, and the answer handler closes in a `finally` (KNOWN-ISSUES 67, Skill 178 rules 11 to 15). Not built: fractional stock, Edit Product sheet (KNOWN-ISSUES 62); open: money fields accept more than 2 decimals (KNOWN-ISSUES 68).
  **Create order, NO1 (branch `feat/2026-11-21-no1-create-order-server-op`, Skill 180):** server only and DORMANT. `OP_TYPES` gains `createOrder`; `counterRegistry.js` gains `order` (`ORD-` + 3-digit pad, `counters/orders`, entity `order`: the SAME counter doc `OrdersStore.nextOrderId` and the import mint from, pinned by `counterRegistry.guard.test.js`). The operation is a `mint` plus ONE order create: no feed row (an order writes none today), no ledger row, the structure is checked on the server (PR #208 review, D-NO-5b: `checkCreateOrder`, code `invalid-order`: a mint of `order` then ONE create of the bare token id whose doc names itself; nothing rides along), the order's fields are the NO2 planner's (S-1..S-5 pin it; KNOWN-ISSUES 75, 76, 79 to 82). The `activity` entity stays `restock` and `addProduct` only. Any role may send it (a new order is not owner-only). Auto-approve stays a SECOND `completeOrder` operation (D-NO-6) and offline new order will be refused (D-NO-7), both for NO3. Design `specs/2026-11-21-create-order-atomic-operation-design.md`, test plan `test-plans/2026-11-21-no1-create-order-server-test-plan.md`, KNOWN-ISSUES 74-78.
  **Create order, NO2 (branch `feat/2026-11-22-no2-create-order-client-plan`, Skill 185):** client pure layer, DORMANT. `OperationKeys.createOrderKey/isCreateOrderKey`, `qml/helper/OrderPlan.js` (`build({ key, order })` takes the doc `OrdersStore._normalizeOrder` builds and checks invariants, it does not recompute the tax and discount rules; refuses a non-pending order, an empty cart, a non-whole quantity, a unit price above `RestockFlow.MAX_UNIT_COST` (review sweep, KNOWN-ISSUES 114), totals that do not add up; neutralises `{{`/`}}` in every string; whitelists the stored keys; `reflect` reads only the server answer), `FailureCause.forCreateOrder`, `DescribeItem` "New order", `AddProductPlan.isIsoInstant/isIsoDate` shared. No store, page or dialog may name the planner or its keys until NO3 (guard G-1 in `createOrderPlan.test.js`; NO1's guard allows only `OperationKeys`, `OrderPlan`, `DescribeItem`). Whoever changes `OrdersStore.computeOrderTotals` must run `createOrderPlan.test.js` P-1 (KNOWN-ISSUES 107). Commit email: see KNOWN-ISSUES 111 and 118.
  **Create order, NO3a (branch `feat/2026-11-23-no3a-create-order-wire`, Skill 188):** the wire. `OrdersStore.addOrder(customer, date, email, phone, orderProducts, orderChannel, staffId, callback)` sends ONE `recordOperation("createOrder", ..., { awaitServer: true })` and calls back `(ok, id, refusal, status)` with `status` `applied`, `replayed` (the server already had it: no auto-approve), `queued` or `unconfirmed`; `OrderFlow.js` (pure) holds the texts, the key, `classify` and one refusal text per `OrderPlan` reason; `onCreateOrderApplied/Rejected` settle late answers and `DataModel` routes them and starts auto-approve ONLY after the answer (`_autoApproveNewOrder`; never after a replay or an unreadable answer, KNOWN-ISSUES 135). `Logic.addOrder` lost `items`, `total`, `status`; new signal `orderCreationDeferred(status)` closes `NewOrderDialog` with a toast. Offline is refused (Q-NO-3). `nextOrderId` is dead code kept for the R-1 pin (KNOWN-ISSUES 136). The three order e2e suites use `_withOnline` (guard `orderE2eHelpers.guard.test.js`). Design `docs/superpowers/specs/2026-11-23-no3a-create-order-wire-design.md`, test plan `docs/superpowers/test-plans/2026-11-23-no3a-create-order-wire-test-plan.md`. NO3b (price field cap, KNOWN-ISSUES 114) and the device pass are next.
  **Create order, NO3b (branch `feat/2026-11-24-no3b-order-price-cap`, Skill 191):** the New Order unit-price field reads text through `OrderFlow.priceEdit(text, current, shown)` -> `unchanged | set | refused(blank|invalid|large)` (Add Product's reader via the public alias `AddProductFlow.moneyState`, limit `RestockFlow.MAX_UNIT_COST`) and shows `OrderFlow.priceText(reason)` under the row (`cartRow.priceError`, red border, `Accessible.description`). `NewOrderDialog._setLinePrice` returns `null` (nothing to commit; Enter fires two handlers), `""` (set) or the text. Text equal to the stored price or the formatted display is never parsed. Index guard hardened. NOT changed: the discount field (KNOWN-ISSUES 154), the Edit Order sheet's price and discount fields (151, next slice NO3c), decimals (Q-NO3b-2). Client only, no deploy. Tests: `orderFlow` F-8..F-13, `orderPriceCap` P-1..P-7 (real dialog body, monkey), `newOrderDialog.guard` D-7..D-9, `pickerS5e3Names` S5E3-21 updated, 24 of 24 mutants killed. **Review sweep 2026-11-25 (design section 8):** refusals live in the dialog (`_priceErrors` by product id, `OrderFlow.withPriceError/prunePriceErrors`), `_setLinePrice` returns nothing, `_settlePriceEdit()` runs before `_setLineDiscount`, `changeQty` and `trySubmit`, and Place order is refused while a refusal is unread (`priceBlockedText`). Anyone adding a control that rebuilds the cart rows calls `_settlePriceEdit()` first. `orderPriceCap` P-8..P-16 run the real handlers.
  **Review pass 3 of PR #191 (same branch, Skill 164 rules 15 to 18):** CI was red because `tests/tst_RestockFlow.qml` used `var long` (reserved in QML's JavaScript: the whole file failed to compile and none of its tests ran) and because `tst_InventoryStore_movementKinds.qml` still expected a long reason to be cut. Fixed, and `functions/test/qmlReservedWords.guard.test.js` now reads every QML and helper file in the Node job. `RestockFlow._cleanName` no longer strips U+200C and U+200D (Indic and Persian names need them); `_matchKey` ignores them when comparing. Taher chose option A for the duplicate-supplier case: `InventoryStore.restock` refuses a second restock whose new supplier name equals one a still-queued restock creates (`RestockFlow.queuedNewSupplierClash`, read from `OutboxStore.items`; Skill 162 rule 19). Two phones offline (O1) is still open.
  **Review pass 4 of PR #191 (same branch, Skill 164 rule 20):** Android Felgo Cloud build exited at launch. Root cause found by reading the startup path for names: `AuthTextField.qml` had `property alias maxLength: input.maxLength`, but a `QQC.TextField` has `maximumLength` (`maxLength` is QLineEdit). The alias failed `AuthTextField.qml`, so `LoginPage.qml` and `Main.qml` (which instantiates it) did not load. Renamed to `maximumLength` (alias, two uses in `RestockDialog.qml`, test G-5). `functions/test/qmlAliasTargets.guard.test.js` now fails any alias to a property not in its `ALIAS_OK` table, any `maxLength`, and any import path with the wrong letter case. Not confirmed on a device yet (no log seen); if the build still exits, the log decides. `ProductPickerSheet` and `ProductPickerRow` were first loaded by a device through PR #194 and are a second place to look.
  **Review sweep of #188 and #183 (branch `review/2026-11-09-pr188-pr183-sweep`, Skill 157):** the Restock sheet now reads the TYPED quantity at the tap (`RestockFlow.qtyFromField`; an editable SpinBox commits text only on Enter or focus loss), `Gateway` isolates caller callbacks (`_callSafely`: a throwing callback no longer skips other waiters, the `operationApplied/Rejected` signal, `drainNow` or `_reschedule`), and `functions/test/qmlTreeResolution.guard.test.js` fails any helper `.js` or QML file that uses a name it did not import (aliases, other-directory types, `qmldir` singletons). Test plan `docs/superpowers/test-plans/2026-11-09-pr188-pr183-sweep-test-plan.md`. Never call a caller-supplied callback raw inside Gateway bookkeeping.
  **L4b refresh row (branch `feat/2026-11-04-l4b-refresh-row`, Skill 159):** `qml/helper/RefreshCaption.js` (pure: `ageText`, `view`, `accessibleName`, `requestMessage`, `unfinishedMessage`); `qml/components/RefreshRow.qml` (props + one signal, first child of the content column on Inventory, Orders, Staff, Dashboard, Sales; never on Activity); `DataModel.lastSyncMs`, `refreshState`, `manualRefresh()` (returns `{action, reason}`; `requestRefresh()` still returns the bare action), signal `manualRefreshUnfinished(why)` (`gave-up` | `partial`, manual runs only); `Main.qml` exposes `app.refreshLastSyncMs`, `app.refreshState`, `app.requestManualRefresh()` and turns the messages into toasts. The poll timer now also runs while a run is out (hung-read watchdog). Pages reach the refresh only through `app.requestManualRefresh()` (pinned by `refreshRowWiring.test.js`). A waiting manual wish is replaced only by another tap, never by a resume or reconnect request (`_request`); both toasts take `app.syncStuckCount` so a stuck write is named as the reason (PR #186 review, Skill 159 rules 8-9). Design `docs/superpowers/specs/2026-11-04-l4b-refresh-row-design.md`.
  **PR #186 device-test fixes (branch `fix/2026-11-10-pr186-order-cas-base`, Skill 160):** (a) `OrdersStore._serverBase` = exact decoded server image per order (fed by `_normalizeOrders(items, sink)` BEFORE the defaults, refresh buffer `_refreshBases` swapped in by `_commitRefresh`, `_onMutationConflicted`, `applyRemoteOrder`, set to `after` in `_commit` and upsert); `_beforeFor(order)` hands out a copy (falls back to the rebuilt copy); used by `buildOrderUpdate` (edit + completion), `applyAdjustment`, `deleteOrder`. Every internal write of `orders` is `_setOrders`; `onOrdersChanged` drops all bases and `_pendingDeletes` for an outside write. `deleteOrder` no longer logs: `_onMutationApplied` (Gateway.mutationApplied) writes the `order_deleted` Activity entry; conflict, `parkedWriteDiscarded` and `clear()` drop the pending entry. Tests `orderCasBase.test.js`. (b) `RefreshRow` replaced by `qml/components/RefreshAction.qml` (38 dp ghost `IconActionButton`, first entry of each of the five pages' `GlassHeader.actions`; caption in a non-modal Popup armed only by its own tap, hidden 3.5 s after the refresh settles); pinned by `refreshActionWiring.test.js` (replaces `refreshRowWiring.test.js`). Open: other stores still rebuild `before` (KNOWN-ISSUES).
  **Product picker v2, slice S2 (branch `feat/2026-11-04-picker-s2-sheet-component`, Skill 161, dormant):** `qml/components/ProductPickerSheet.qml` + `ProductPickerRow.qml` paint and hold state only; decisions live in `qml/helper/PickerSheetModel.js` (`build`, `categories`, `sameOrder`, `reasonTextFor`) and `PickerRowGeometry.js`, on top of the S1 helpers. The dialog (S3, S4) passes `products`, `hooks` (see `ProductPickability.js`), `orderLines` and a `revision` int, and applies the `committed(plan)` it gets with its own add-line code (adds and bumps only, ids as strings). `BottomSheet` has opt-in `scrollBody` (false: the body's own `ListView` scrolls) and `guardClose` (close paths call `closeRequested()`); only the picker sets them (pinned by `pickerSheetWiring.test.js` WIRE-04). A ListView row delegate over a ListModel names the role `canAdd`, never `enabled`. The sheet latches Add (`_committed`) so a double tap hands the plan over once, keeps the chips array unless the categories changed, and sets only changed rows (`PickerSheetModel.sameList`, `changedRows`). Open items for S3/S4: `docs/superpowers/KNOWN-ISSUES.md`, "Product picker v2: carried requirements" (items 11 to 17 are the #187 review sweep). Rows name their unit (`PickerSheetModel` defaults it to "pcs"); the search is debounced (150 ms `Timer`); `available`, `inOrder` and `reason` are no longer row roles.
  **Product picker v2, slice S3 (branch `feat/2026-11-11-picker-s3-new-order`, Skill 162):** `NewOrderDialog.qml` now holds one `ProductPickerSheet` (`id: picker`) opened by a `GhostButton`. The dialog passes `products: InventoryStore.products`, `hooks: _pickerHooks` (six closures: `hasPendingMint`, `hasQueuedRestock`, `unsyncedState` = `InventoryStore.syncStateOf`, `inOrderQty`, `availableFor`, `commitCheck`; no `isDeleting`), `orderLines: selectedProducts` and `revision: _pickerRevision` (= `InventoryStore.revision + StockBatchStore.revision + StockBatchStore.mintRevision + OutboxStore.revision`). The commit goes to `_applyPicked(plan)` -> `NewOrderPicker.applyPlan` (re-reads, clamps, refuses, reports through `Toast.show` with a short text: first product, reason, "(+N more)", names cut at 12, because `ToastHost` cannot wrap (KNOWN-ISSUES 26); one line per product, ids compared as strings; a new line needs a finite selling price >= 0). `NewOrderPicker.opsCheck` is the `commitCheck`: real `CompletionPlan.build`, stand-in hooks, refuses only `too-many-ops`, fails closed. Deleted: `productCombo`, `productNames`, `_pickerProducts`, `_rebuildPickerNames`, `_inCartQty`, `_availableStock`, `addSelectedProduct`. Edit Order (`OrderDetailDialog`) is untouched until S4; `NOW-09` pins that nothing else uses the sheet. Tests `newOrderPicker.test.js` (NOP), `newOrderPickerWiring.test.js` (NOW, runs the real hook literal and `_applyPicked`), `SHEET-32..40`.

  **Product picker v2, slice S4 (branch `feat/2026-11-12-picker-s4-edit-order`, Skill 167):** `OrderDetailDialog.qml` now holds one `ProductPickerSheet` (`id: picker`) opened by a `GhostButton` (off while `busy`, not gated on the lock). Same six hooks and the same four-counter `_pickerRevision` as New Order (EOW-03, EOW-04), but `inOrderQty`, `availableFor` and `commitCheck` go through `qml/helper/EditOrderPicker.js` with `_pickerCtx()` = `{ status: _orderStatus (SAVED status, never the combo), original: _originalLines }`. `_findOriginalLine` is `Edit.originalOf` (ids match as strings, PR #196 sweep, Skill 167 rule 12). Every hook reads the LIVE rows (`_pickerLinesNow()` = `Edit.linesOf(_lineItemArray())`); `_pickerLines` only notifies the sheet and is refreshed in `recomputeSubtotal`. `_applyPicked(plan)` -> `Edit.applyPlan` returns `{ sets: [{index, quantity}], appends: [...], skipped }`; the dialog does `products.setProperty(index, "quantity", n)` and `products.append(row)` then ONE `recomputeSubtotal()`, never removes a row and never sets price, discount or tax on an existing row. A new row on a COMPLETED order that was on it at completion gets the BOOKED tax (`seedOf`), else the current tax. `commitCheck` is a dry run only for pending and processing orders (the completed-order edit goes through `DataModel._tryAdjustOrder`, no op cap). `NewOrderPicker.applyPlan` has an optional `lookup.availableOf(id, product, lines)` hook (a bad answer is 0, absent = New Order's formula). `catalog` is built once in `openFor` for the legacy-order seed only; `catalogNames` and `_availableStock` are gone. `onClosed` closes the picker first. Tests `editOrderPicker.test.js` (EOP-01..31, twin `tst_EditOrderPicker.qml`), `editOrderPickerWiring.test.js` (EOW-01..19, runs the dialog's real functions against a fake `ListModel`). `EditOrderPicker.js` is not a facade: the dialog imports `NewOrderPicker.js` (`NP`) for `cartQty` and `skippedNote`. Do not copy `applyPlan` for a third dialog: pass a hook.
  **Product picker v2, slice S5a (branch `feat/2026-11-15-picker-s5a-no-price-and-e2e`, Skill 169):** `ProductPickability.classify` takes an optional `hasPrice(p)` hook; both dialogs pass `NP.priceOf(p) !== null` (seven hooks now, pinned by NOW-03 and EOW-03). A product that is not on the order and has no valid price (0 is valid) is disabled `no-price` ("No selling price", pill "No price"); a product already on the order stays addable. New CI-only E2E `test/e2e/pickerOrder.e2e.test.js` (PK-E1..E3) drives the shipped picker helpers and `CompletionPlan` into the real `recordOperation`; Edit Order on a COMPLETED order still has no E2E. Remaining S5 slices S5b to S5e are in `docs/superpowers/plans/2026-11-15-product-picker-v2-s5a-no-price-and-e2e.md`. PR #200 sweep (Skill 170): the sheet's display price (`PickerSheetModel.priceOf`) now follows the order line's rule (`sellingPrice`, else legacy `price` when it is missing OR null; SHEET-44), and NOP-32 pins that the row is never looser than `applyPlan` on price.
  **Product picker v2, slice S5b (branch `feat/2026-11-16-picker-s5b-one-stock-formula-delete-legacy-seed`, Skill 176):** one stock rule. `NewOrderPicker.ceilingOf(product)` = whole units on hand (0 for a non-product). `EditOrderPicker.ceilingFor(productId, product, ctx)` = that, plus on a COMPLETED order everything the order held at completion (`heldAtCompletion`: ALL original lines of the product, exactly as booked; PR #202 sweep F1; it can be fractional). Readers: `availableFor` (sheet), `stepUp` (the `+` tap, per row, whole cap, never lowers a row), `stockShortfalls` + `shortfallText` (Save, per product, a product gone from the catalog is skipped: plan Q1), New Order's `changeQty` (via `NewOrderPicker.stepQty`: `+` never lowers or removes a row; sweep F3); `trySubmit` stays on raw stock (Q3). The legacy catalog seed (`catalog`, `_rebuildCatalog`) is deleted: an order with no `products` array opens with no lines and Save sends neither `items` nor `products` for it (`Edit.lineFields`, `_noLinesStored`; sweep F2), because `OrdersStore.buildOrderUpdate` recomputes total and items when `products` is present. Save keeps whole units although completion compares raw stock (Q4). KNOWN-ISSUES 57 to 60; test plan steps 104 to 119.
  **Product picker v2, slice S5c (branch `feat/2026-11-20-picker-s5c-touch-back-toggle`, Skill 179):** cart-row steppers are `qml/components/CartStepper.qml` (48 dp touch target, 32 dp frame, spoken names, sizes from `CartStepperGeometry.js`) on their own row in `NewOrderDialog` and `OrderDetailDialog` (the latter also holds price field and remove). Android Back: `Main._handleBack` calls `BackRouter.route(_allDialogs())` (pure, `qml/helper/BackRouter.js`); a dialog may expose `consumeBack()`, and both order dialogs answer `picker.handleBack()`, so Back with the product sheet up asks "Discard?" (or answers it) instead of closing the dialog under it. `ProductPickerSheet.handleBack` uses `PickerGuards.backRoute` and a 400 ms repeat gate (`isRepeat`) because the sheet's own key handler (`BottomSheet.routesBack`, opt-in) may also deliver the same press. The in-stock accessibility actions share a 250 ms gate (`_toggleStockA11y`). Only one sheet uses `guardClose` (S5C-12 fails if another appears). Not on a device yet: checks 120 to 133, KNOWN-ISSUES 61 to 64.
  **Product picker v2, slice S5d (branch `feat/2026-11-21-picker-s5d-cart-index-and-bench`, Skill 182):** the sheet's per-product cart lookups (`inOrderQty`, `availableFor`) were N x L; now `PickerSheetModel.build` opens a scope (`beginBuild` / `endBuild`, end in a `finally`, missing or throwing hooks ignored) and both dialogs snapshot their lines ONCE and index them (`NewOrderPicker.qtyIndex(rows, field)`, `cartQty(lines, id, index)`, `availableFor(product, lines, index)`; `EditOrderPicker.scopeOf(lines, ctx)` = `{ cart, held }`, `availableFor(..., scope)`). The dialogs keep `_buildLines` / `_buildIndex` (New) and `_buildLines` / `_buildCtx` / `_buildScope` (Edit) as plain properties: the gate is set LAST and cleared FIRST, and the hooks scan the live data outside a build (nine hooks now; NOW-03 and EOW-03 were updated on purpose). An index remembers its source `rows` and `field`, and `NewOrderPicker.indexFits(index, rows, field)` trusts it only for those very rows (identity) and that key, else the hooks scan (PR #210 sweep, KNOWN-ISSUES 90). Same views, pinned by S5D-02..05; cost pinned by COUNT, not time (S5D-06). `scripts/bench/pickerBench.cjs [--json] [--quick]` measures before and after and exits 1 if the two builds differ. Nothing tuned by feel: debounce 150 ms, `categories` and the dry run stay (numbers in the plan, KNOWN-ISSUES 14, 19c, 25). Open: the rebuild floor still grows with the catalog (KNOWN-ISSUES 83), the `ListModel` appends (84), the per-product outbox scan (87).
  **Product picker v2, slice S5e-1 (branch `feat/2026-11-22-picker-s5e1-talkback-and-targets`, Skill 183):** TalkBack and touch targets of the product sheet. `qml/helper/PickerSpeech.js` (pure, `row(r, priceText)`) is the row's spoken name: name, ID, price per unit (only above zero), pill, "In this order", "N selected", "Maximum reached", the reason only when it cannot be added, each part once; `ProductPickerRow` binds it with the ten properties written out. `ChipScroller` (shared by Inventory, Orders, Sales, the stock register and the sheet): each chip is one radio button (name, checked, press action = the tap's `choose()`), the row is 48 dp and grows with the pill (`TextMetrics`). `SearchField`: the field is named, the clear button is named and 44 dp. `BottomSheet`: the X is named ("Close") and 48 dp on a 36 dp wrapper. `functions/test/pickerSpeech.test.js` (SPK-01..12, derived twin `tst_PickerSpeech.qml`) and `pickerS5e1Wiring.test.js` (S5E1-01..12; lists every `ChipScroller` consumer, guards that every `AbstractButton` of the sheet's surface is named). The rest of S5e is cut: S5e-2 ToastHost wrap (KI 26), S5e-3 font scale, themes, eight other unnamed buttons (KI 97), S5e-4 curated device pass; plan `docs/superpowers/plans/2026-11-22-product-picker-v2-s5e1-talkback-and-targets.md`, KNOWN-ISSUES 94 to 102, device checks 141 to 150.
  **Product picker v2, slice S5e-2 (branch `feat/2026-11-22-picker-s5e2-toasthost-wrap`, Skill 184):** the toast pill wraps (KNOWN-ISSUES 26). `qml/helper/ToastLayout.js` (pure) holds the sums: `pillWidth` (one-line width, rounded up, 1 px slack, capped at the layer minus 40 dp), `textWidth`, `pillHeight` (never under 40 dp), `dismissMs` (2000 ms + 60 ms a character, 5000 to 10000), `pillY`, `MAX_LINES` = 6. `ToastHost`: a hidden unwrapped `measure` Text gives the one-line width; `pillText` wraps (`Text.Wrap`, 6 lines, `ElideRight`, centred); the pill grows UPWARD from the same bottom edge; both slides animate `pill.rise` (0 parked, 1 resting, no binding on it) and `y` is derived from it by `TL.pillY`, so nothing animates `y` and the pill follows a layer that changes height. Rules for anyone touching it: the radius is `TL.pillRadius` (capped at half the one-line height; the bare 999 token cuts the text corners of a tall pill) and both texts are `Text.PlainText`; never give `measure` a width or `wrapMode` (binding loop with the pill width); never animate `y` again; the sums stay in the helper. `functions/test/toastLayout.test.js` (TLY-01..14, derived twin `tests/tst_ToastLayout.qml`, registered in `pickerTwin.js`) and `functions/test/toastHostLayer.test.js` (TL-8, TL-9, TS-8..15 added). `NewOrderPicker.skippedNote` is unchanged (KNOWN-ISSUES 105). Open: 103 (cap at 2x font), 104 (no early dismiss), 106 (toast not announced). Device checks 151 to 161.
  **Product picker v2, slice S5e-3a (branch `feat/2026-11-22-picker-s5e3-unnamed-buttons-targets`, Skill 186):** the 10 icon-only buttons are named (`Accessible.role` + `Accessible.name`: three back buttons, the supplier plus toggles of Add Product and Restock, the rename pencils of Edit Product and Profile settings, Suspend and Remove of Member management; the three FABs through `FloatingActionButton.label`). **Review sweep of PR #215:** the scan could not see wrapper components, so 12 more were named through the new `IconActionButton.label` (bell with its count, import, export, filters with an "active" state, manage members, join-date calendar, the Dashboard profile button that would have spoken the user's initial); `scanInstances` and `S5E3-25..30` pin the instances and the list of root-button components; `ListCard` and `ActionTile` are unverified and unchanged (KNOWN-ISSUES 123). "Manage channels" (New Order) is 48 dp and its own `text` is the spoken name; the four price and discount fields (New Order, Edit Order) have `Layout.minimumHeight: dp(48)`. `functions/test/testSupport/qmlButtonScan.js` is a depth-aware scanner; `pickerS5e3Names.test.js` (S5E3-01..30) holds the ratchets (no unnamed icon button under `qml/`; the 13 text-child buttons pinned for S5e-3b; the FAB users; the dead `OrderRow`). Not done: the 13 text-child buttons, unnamed number fields (KNOWN-ISSUES 120), icon buttons under 44 dp (119), `MouseArea` targets (122). Device checks 162 to 179.
  **Product picker v2, slice S5e-3b (branch `feat/2026-11-23-picker-s5e3b-names-for-text-buttons-and-fields`, Skill 187):** 11 of the 13 buttons that draw their label only in a child `Text` are named: `Accessible.name: <textId>.text` and that `Text` is `Accessible.ignored` (tab bar, Add Product "Advanced", Notifications "Clear all", Sales "See all" / "Show less", Default and Remove of Manage categories and Manage order channels as "Set Tea as default" / "Remove Tea", the Profile UID button "Copy user ID", `SettingsRow` as "Language, English"); Dashboard "See all" uses its own `text` with the chevron only drawn. Member Suspend, Activate and Remove say the member (`card.memberLabel`, KNOWN-ISSUES 124 closed). The four New Order and Edit Order price and discount fields speak `Price of %1` and `Discount of %1, percent` or `, flat amount` (KNOWN-ISSUES 120 partly closed; 3 other text fields left, pinned). The three tab labels in `Main.qml` are `qsTr`. `testSupport/qmlButtonScan.js` gained `scanFields`; `pickerS5e3bNames.test.js` (S5E3B-01..29; an order line with no name speaks "item", PR #216 sweep F-1) holds the table, the ratchets and the hostile-name monkey; `S5E3-07` now pins 2 left on purpose (`ProductCard`, KI 127; dead `SegmentedNav`, KI 128). `completionsSyncingWiring.test.js` guard scoped to its own block (KI 126). Not done: font and theme audit (S5e-3c), KI 127 to 130. Device checks 180 to 192.
  **Product picker v2, slice S5e-3c (branch `feat/2026-11-24-picker-s5e3c-font-and-theme-audit`, Skill 189):** a source audit of font scale and the system theme. `qmlThemeScaleScan.js` read all of `qml/`: the picker arc has no bare `pixelSize` and no colour literal; five typed-text fields (search box, New Order and Edit Order price and discount) left their text colour to the system palette on a fixed light fill and are now pinned (`textPrimary` enabled, `textMuted` disabled; search hint `textSecondary`). The PR review (rebase on #217, `25ea4e4`) pinned the two login fields the same way and the Restock `SpinBox` through `palette.text` (a SpinBox has no `color`, Skill 189 rule 8). Ratchets (`pickerS5e3cAudit.test.js`, 23 cases) pin what is left: no unpinned typed-text control anywhere, the three `Switch` paints and the `InlineDatePicker` popup (KI 142), 25 bare sizes and 100 colour literals mostly in dead helpers (KI 143), the 2.56:1 `textMuted` token (KI 144), two fixed 48 dp rows (KI 145). Device checks 194 to 202. Next: S5e-4 (a curated device pass, KI 29 with a number).

  **Product picker v2, slice S5f (branch `feat/2026-11-24-picker-s5f-dead-helper-cleanup`, Skill 190):** the cleanup S5e-3c recommended. Five helpers nothing used (`CardKPI`, `OrderRow`, `PlaceholderPage`, `SegmentedNav`, `StatusBadge`, 245 lines) are deleted, closing KNOWN-ISSUES 121 and 128 and four ratchet exceptions; a dead-QML scanner (`testSupport/deadQmlScan.js`, comments stripped, reachability from the C++/CMake roots so chains and dead cycles count) pins the exact set of unreachable QML files (the two Auth buttons, KI 146, and the dormant `AnalysisService`; scanner limits KI 148). `PhotoSourceSheet` text sizes now go through `sp(Constants.fsTitle|fsBodyLg|fsCaption)` (tokens equal the old numbers) and its three rows grow with their text, floor 56 (own commit, revert alone; KI 147, UNVERIFIED on a phone, checks 203 to 212). PR #220 review added commit C (revert alone): the sheet is a `Flickable` so every row stays reachable when it is taller than its 80% cap, and the labels wrap at the row width. 16 Node tests (`S5F-01..16`), hand mutants 31 (11 + 6 scanner + 14 sheet), all killed. The picker v2 code is now finished; **S5e-4** (the curated device pass, KI 29 with a number) is a phone job.
  **Product picker v2, slice S5g (branch `feat/2026-11-25-picker-s5g-auth-button-cleanup-and-final-pass`, Skill 192):** the follow-up S5f named. `AuthPrimaryButton` and `AuthSecondaryButton` (no user, 83 lines, 7 colour literals) are deleted, closing KNOWN-ISSUES 146 and shrinking 143 to 49 literals; `S5E3-29`, `S5F-03` and `S5E3C-12` changed in the same commit, `S5G-01..09` pin that the files stay gone and that `LoginPage` keeps `PrimaryButton`, `GhostButton`, `AuthTextField`, `AuthPasswordField` (11 hand mutants, all killed). The picker code is finished; **S5e-4**, the curated 20-check phone pass with the completed-order edit measurement (KNOWN-ISSUES 29: rows F8 and F9, decision rule written first), is in `docs/superpowers/test-plans/2026-11-25-picker-v2-s5e4-final-device-pass.md` and is NOT run. An agent must not code a cap for a completed order's edit before those rows have numbers. Review sweep 2026-11-26: matcher widened (JS, every `qmldir`, every folder), temp trees cleaned, `S5G-07..09`; NO second theme planned (KNOWN-ISSUES 143 won't fix, 142 and 144 still open): do not start theme work. Device pass S5e-4 DONE 2026-11-26, PASS, owner-reported without per-check detail; KNOWN-ISSUES 29 closed by owner decision (no cap), picker v2 roadmap closed.
  **S2f-7 (PR on `fix/2026-10-26-s2f7-provision-member-target-guard`, Skill 132):** `provisionMember` (Admin SDK, skips the rules) is add-only: it reads the target's member doc in the transaction and creates only when none exists; an exact repeat is 200 with no write, anything else is 409 `member-exists`. Any new Admin-SDK writer of `members/` must go through `decideProvision` (a test pins that `index.js` has one member writer). Role and status changes of existing members are the rules path only (`canManageTarget`). Caveat (PR #165 sweep, KNOWN-ISSUES): a 409 or a repeat 200 changes what the staff-add flow links (`appUid`); do not flip `provisioningAvailable` before that is decided.

`TransactionStore` / `StockBatchStore` become **read models** over the ledger tier (not writers).

### Roadmap priority (each is its own spec → plan)

- **P0** Gateway + immutable `audit_log` (MCA 11(g), CGST 56(8)) — foundation, builds the gateway.
- **P1** Stock-movement taxonomy: loss/theft/destroyed/write_off/free_sample/gift + opening/closing
  balance register (CGST 56(2)). **Design settled 2026-09-24 (rev 2): server-side atomic, complete by construction. S1a implemented 2026-10-16 (server only; merged as PR #146). S1b implemented 2026-10-18 (branch `feature/2026-10-18-p1-s1b-derived-mutations`: derived rows on `recordMutation`/batch/mutation ops, cap 150 server + `Gateway.maxBatchSize`, requestId guard D-2); Taher deploys functions to dev, runs the S1a + S1b checklists (D-1, the 150-row import and a ~60-line order, NOT YET RUN as of 2026-10-18; the app's planner stops an order at 200 ops, so the server's `operation-too-large` is not reachable by an order: KNOWN-ISSUES, SKILLS 122), then S2 is planned.** Every stock change on `inventory`
  writes a `stock_movements` row in the same transaction: explicit `movements` on `recordDelta` (sum must equal the applied
  delta), otherwise a server-derived default (`adjustment`; `sale` in `completeOrder`; `receipt` on create). `stock_movement` is
  closed to every client endpoint; batch cap 200 -> 150 (done in S1b). Everything is DEV only (no prod data). Slices: S1a `recordDelta` +
  `recordOperation`, S1b `recordMutation`/batch/mutation ops + client cap mirror, S2 split a-e (design `specs/2026-10-19-p1-s2-design.md`): S2b server `runCutover` deleted (done; deployed copy deleted by hand in the console 2026-10-23), S2a-1 client `runCutover`/`cutoverUrl`/`cutoverFinished` + `stock_movement` client mapping deleted (done, `feat/2026-10-21-p1-s2a1-client-cutover-delete`), S2a-2 `direct` mode + the `mode` property deleted (done, `feat/2026-10-23-p1-s2a2-delete-direct-mode`; 89 uses in 32 files, Skill 125), S2c lock `inventory` in rules (done, `feat/2026-10-24-p1-s2c-lock-inventory-rules`: `isGatewayWriteOnlyCollection` + wildcard write guard, Rules tests 45 -> 52, takes effect on `firebase deploy --only firestore:rules`, Skill 126), S2d-1 kinds on deltas (done on `feat/2026-10-28-p1-s2d1-movement-kinds`: `qml/helper/StockMovements.js`, `Gateway.recordDelta` 7th arg `movements`, explicit-only coalescing (equal floors; never into a parked or already-sent item, all deltas), `InventoryStore._movementsFor` degrades a bad label to a derived row, restock `receipt`, return/reopen/rollback `sales_return`, exchange `sale`; imported-order clamp stays derived until S2d-2 server kind hint, Skill 140; S2d-2 done on `feat/2026-11-18-p1-s2d2-derived-kind-hint`: optional `kindHint` on `recordDelta` only, kinds in `HINT_KINDS` = no reason and no value needed, the clamped imported-order deduction is now a `sale` row, a hint never travels with explicit movements and the other three write paths refuse it, outbox merges derived calls only with an equal hint, Skill 177; CA questions in `docs/superpowers/CA-QUESTIONS.md`), S2e pickers (the CA questions were researched 2026-11-21 and re-checked 2026-11-30, so S2e-2 is unblocked provisionally; carry F1 to F5 of `docs/superpowers/CA-QUESTIONS.md` section 8; before changing order totals, tax fields, import or export, movement kinds, returns, product delete or anything that expires records, read `docs/superpowers/TAX-RULES-APPLICABILITY.md`; the Edit Product reason does NOT reach the ledger today, KNOWN-ISSUES 216), S3 `sale` per FIFO portion (after C-3 Phase 3; NOT needed by the register), S4 register: S4a done on `feat/2026-11-11-p1-s4a-stock-register-server` (`functions/lib/stockRegisterMath.js` pure accumulator + `computeStockRegister` endpoint, read-only, owner/admin/manager, ledger streamed and capped at 250 000 rows, balances from ledger rows only, Skill 163), S4b-1 client engine done on `feat/2026-11-12-p1-s4b1-register-client-engine` (`qml/helper/StockRegisterModel.js` pure + `qml/model/StockRegisterService.qml`, dormant, fixed IST periods, on-demand only, Skill 172), S2e-1 done on `feat/2026-11-13-p1-s2e1-reason-policy-and-cost-snapshot` (stacked on S4b-1: mandatory reason for loss/theft/destroyed/write_off/gift, server-stamped `valueAtCost` from the product's cost `price`, client mirror, Skill 173), **next: S2e-2 pickers (the S4b-2 register page is built, #209; it was designed in `specs/2026-11-12-p1-s4b-register-client-design.md` section 5; columns Opening | Receipts | Supplies | Other outward | Stock correction | Closing)**, S4c CA column layout after. The old client-side branch (The S4a follow-ups, `docs/superpowers/plans/2026-11-11-p1-s4a-followups-one-pr-plan.md`, merged as #195.)
  S4b-2 (2026-11-20): stock register page on the phone (Profile row, overlay, on demand), pure glue `qml/helper/StockRegisterPage.js`, Skill 181 (a Felgo page is painting only; its function bodies run in Node; rules 9 to 12 from the #209 review).
  `feature/p1-stock-movement-taxonomy` is obsolete: never rebase it. Spec
  `specs/2026-09-24-p1-server-side-stock-movements-design.md`, plans `plans/2026-09-24-p1-server-side-stock-movements-s1a.md`
  and `...-s1b.md`.
  **P1 F4b (branch `feat/2026-12-30-p1-f4b-stock-kind-question`, PR #246, Skill 215):** both create paths say what the starting stock is. Add Product: `StockKindChoice` (no default) -> `AddProductFlow` -> `InventoryStore.addProduct(..., callback, stockKind)` -> `AddProductPlan` (`stockKind` on the inventory create op). Import: one choice per file (no default; `""` = not picked, Import off; passed as `_stockKind || undefined`) -> `upsertMany(records, callback, stockKind)` -> `Gateway.recordMutations` (forwards `stockKind` per item; anything it does not copy never reaches the server). Next in the P1 arc: S2e-2 pickers or S4c print (owner picks).
- **P2** Tax-identity fields: HSN (4/6/8-digit) on products; GSTIN on supplier/customer/tenant
  (client-only, run parallel to P0).
- **P3** Legal docs & acceptance: ToS, Privacy Policy, DPA + versioned accept-record.
- **P4** DPDP privacy core: consent capture/logs, privacy notice, grievance channel, 18+ gate,
  data-residency decision (Firestore `(default)` is `asia-south1`/Mumbai, confirmed via
  `gcloud firestore databases list` — corrected 2026-07-10 from an earlier, wrong assumption
  of `asia-southeast1`/Singapore; Cloud Functions reconfigured to also target `asia-south1` for
  consistency. Data + compute are now fully within India — see the compliance roadmap spec's
  §5 correction note; the original DPDP §7 cross-border analysis no longer applies as written
  and should be re-reviewed with whoever advised on it).
- **P5** PII erasure & retention: terminated-staff deletion, Auth-account cascade (closes the
  `AuthService.cleanupStaffAuthDocs` TODO), backup-aware delete, 6/8-yr archival.
- **P6** Breach detection & 72h notification (depends on P0).
- **P7** Warehouse/storage mapping: address, license no., item↔location, in-transit (CGST 56(5)).

**Required existing-code change:** `TransactionStore.renameParty()` mutates past entries — under
append-only that is illegal. P0 **removes it** (dead code, zero callers); the live supplier rename
already goes through `SupplierStore.updateSupplier` by stable `supplierId`, so no feature is lost.

**Sub-project specs:** P0 design is in `docs/superpowers/specs/2026-06-06-P0-compliance-gateway-design.md`
(gateway + immutable `audit_log`; transport = HTTPS-callable via existing XHR; optimistic UI + a
persisted outbox/retry; P0 scope = inventory + stock only; fresh-start cutover wipes ledger
collections and zeroes product stock).

### P0 implementation status (updated 2026-07-29)

**Code-complete, tested, LIVE.** All five working-tier stores (`InventoryStore`,
`StockBatchStore`, `OrdersStore`, `StaffStore`, `SupplierStore`) now route every mutation through
`Gateway.recordMutation` / `Gateway.recordMutations` (batch — new this session, see Skill 35 below)
— zero direct `FirebaseService.put/patch/remove/putMany` calls remain in any of them. Status:

- **Every write goes through the gateway** (`Gateway.mode` flipped to `"gateway"` 2026-07-29, commit `649046d`; the property and `direct` mode were deleted in P1 S2a-2). Cloud
  Functions and the locked Firestore rules are deployed and confirmed working (per Taher) —
  `recordMutation` calls now actually go through the gateway and write a real `audit_log` entry.
  `recordMutation` also has one narrow, entity/action-specific server-side role check
  (staff/delete and the `removed_staff` tombstone entity require owner or admin, 2026-09-21 / 2026-09-25) — every other entity/action still relies on the
  client's own role check only; see `KNOWN-ISSUES.md`.
  **Owner/admin-only writes are ONE rule on EVERY endpoint (2026-11-15, KNOWN-ISSUES 42):** `isOwnerAdminOnlyWrite(entity, action)` in `functions/index.js` (staff delete, any `removed_staff` write, product delete) is called by `recordMutation`, `recordMutationsBatch` (every item) and `recordOperation` (every mutation op) right after the membership context, so a refusal is a 403 `role-not-allowed` with zero writes and, in an operation, refuses the WHOLE operation. Until then only `recordMutation` checked it, and a lowest-role token could delete a staff record or plant a tombstone through the other two. Any NEW endpoint that can carry an entity write must call the same helper; `index.handlers.ownerOnlyWrites.test.js` is the table (4 endpoints x 4 roles x the sensitive writes, plus every other entity staying open to staff) and it keeps its own copy of the rule on purpose.
  atomically with the working-tier doc. Whether the one-time `runCutover` (irreversible — wipes
  the ledger, zeroes stock) was run as part of this same rollout has **not** been independently
  confirmed in a session — don't assume historical ledger/stock data was reset without checking.
- CF-side gateway logic (`recordMutation` and the batch endpoint
  `recordMutationsBatch`; `runCutover`/`cutoverLogic.js` were deleted in P1 S2b) was extracted into `functions/lib/{gatewayLogic,
  batchMutationLogic}.js` and has real, verified test coverage (48 tests, `node --test` — no
  emulator needed; see Skill 35).
- `mint` op (R2, 2026-10-28, `functions/lib/counterRegistry.js` + `operationLogic.js`): an operation may start with
  `{kind:"mint", counter:"supplier"|"stock_batch", bind:"x"}` and later ops use `{{x}}` in a `create` `entityId` and in
  `after` strings. The server reads the SAME counter doc the client mints from (`counters/<name>`, `{value}`) inside
  the transaction, skips occupied ids (jumps once to the highest id in use when the counter lags, then at most 20 more), refuses a mint nobody uses (`unused-mint`) and a whole-id placeholder of the wrong entity, writes the counter only if every op is accepted (a rejection burns no
  number), and stores the minted ids in the marker `results` (a replay mints nothing). `restock` is an allowed `opType`; its
  stock delta must carry an explicit `receipt` movement. The restock client sends it since R4 (the other client senders are R5/R6). Design
  `docs/superpowers/specs/2026-10-28-r2-mint-engine-design.md`, Skill 145. Registry holds only supplier + batch counters; add
  an entry plus a row in `counterRegistry.guard.test.js` per new consumer.
- `recordOperation` (2026-09-21, logic in `functions/lib/operationLogic.js`) applies delta/mutation ops
  on several docs in one Firestore transaction under one `requestId`; a rejection writes nothing, so the
  same key can be re-planned and resent; request ids must be `{opType}:...` without `/` or `~`. Emulator
  test: `test/e2e/recordOperation.e2e.test.js`. Client transport (`Gateway.recordOperation`, `OutboxStore`
  outbox items) shipped 2026-09-25 (PR #83, C-3 Phase 3 Tasks 6-8). Store-side hooks
  (`InventoryStore.applyRemoteStock`, `StockBatchStore.applyRemoteQty`/`addLocalBatch`/`removeLocalBatch`,
  `OrdersStore.buildOrderUpdate`/`applyRemoteOrder`, `TransactionStore.buildSaleDocs`/`addLocalEntries`/
  `removeLocalEntries`) shipped 2026-09-26 (Task 9). `DataModel._tryCompleteOrder` now calls all of this
  (Task 10, 2026-09-26, design check-in with Taher completed first — see `CHECKPOINT.md`): one atomic
  `completeOrder` operation replaces the old per-line delta chain; `_reverseCompletedOrder` also gained a
  small addition (design check-in decision 3, not in the original plan draft) clearing `_openCompletions`/
  `_completingOrderIds` on reopen, so a completion still open when the order is reopened can't have its late
  answer re-apply the original sale. Written and pushed; not yet confirmed green in real CI by this session
  (no `qmltestrunner` in the sandbox — see the Session & Sandbox Conventions above). Confirm `recordOperation`
  is deployed to dev before relying on Task 10 on-device.
- `tests/tst_Gateway.qml`, `tests/tst_OutboxStore.qml` — **verified in real CI** (`qmltestrunner`, PR #83),
  not just hand-traced. Root `test/firestore.rules.test.js` needs a local
  `firebase emulators:exec --only firestore "node --test test/"` pass before being trusted the same way (the
  Firestore Rules CI job covers it, but it hasn't been independently re-run in a session since 2026-09-21).
  The four new Task 9 store-hook test files (`tests/tst_{Inventory,StockBatch}Store_applyRemote.qml`,
  `tst_OrdersStore_buildOrderUpdate.qml`, `tst_TransactionStore_buildSaleDocs.qml`) are, like #83's tests
  before CI, but **verified in CI now** (PR #87, 1356/1356 green) — including catching one genuine test
  bug (`test_completionEpoch_defaults_to_zero_when_absent`, fixed same PR, see `CHECKPOINT.md`).
- Full trail: `docs/superpowers/specs/2026-07-11-p0-gateway-orders-staff-suppliers-CHECKPOINT.md`
  and `docs/superpowers/plans/2026-07-11-p0-gateway-fast-follow.md`.

---

## Core Building Blocks

### 1. Build & Infrastructure Agent

**Purpose**: Manages CMake configuration, Felgo build pipeline, and deployment packaging.  
**Scope**: Project root (`CMakeLists.txt`, `main.cpp`)

**Responsibilities**:
- Configure Felgo build: `cmake -S . -B build -G "Ninja"`
- Compile project: `cmake --build build`
- Toggle between development mode (`deploy_resources`) and publishing mode (QRC compilation)
- Manage `PRODUCT_IDENTIFIER`, `PRODUCT_VERSION_NAME`, `PRODUCT_VERSION_CODE`
- Set Android target/compile SDK versions via `set_target_properties`
- Configure `FELGO_LICENSE_KEY` for local and Cloud builds
- Enable/disable Felgo Hot Reload in `CMakeLists.txt` and `main.cpp`
- Select the Firestore environment via `PRODUCT_STAGE` (`dev`|`test`|`publish`):
  CMake emits `PRODUCT_STAGE_DEF` → `main.cpp` sets the `APP_STAGE` context
  property → `EnvConfig.js` maps it (`publish`→`(default)`, `dev`/`test`→named
  DBs) → `FirebaseService.databaseId`. Unknown/unset stage fails safe to `prd`.

**Key Files**:
- `CMakeLists.txt`
- `main.cpp`

**Example Prompts**:
- "Switch to publishing build mode"
- "Enable Felgo Hot Reload"
- "Update the Android target SDK to 35"
- "Build the app for Android"

---

### 2. App Architecture & Navigation Agent

**Purpose**: Manages the Felgo App root, layer ordering, and Navigation structure.  
**Scope**: `qml/Main.qml`

**Responsibilities**:
- Maintain the Felgo App object hierarchy: Theme → Logic → DataModel → ViewHelper → Navigation
- Add or remove `NavigationItem` / `NavigationStack` tabs
- Wire top-level dialog instances (`NewOrderDialog`, `AddProductDialog`, etc.)
- Handle app-level signals and connections (e.g. `onOrderCompletionFailed`)
- Manage the `compact` responsive breakpoint property
- Connect `Logic` signals to stock error dialogs

**Architecture Pattern**:
```
App (Main.qml)
├── CustomeTheme
├── Logic              (signal bus)
├── DataModel          (orchestrator, dispatcher: logic)
├── ViewHelper
├── Dialogs            (stockErrorDlg, profileDlg, inviteMemberDlg, memberMgmtDlg, etc.)
├── LoginPage          (z:100, visible when unauthenticated or profile unresolved)
├── TenantSetupPage    (z:101, visible only for new owner onboarding)
└── Navigation
    ├── NavigationItem "Orders"    → NavigationStack → AppPage → OrdersPage
    ├── NavigationItem "Inventory" → NavigationStack → AppPage → InventoryPage
    ├── NavigationItem "Sales"     → visible: AuthStore.canViewSales
    └── NavigationItem "Staff"     → visible: AuthStore.canViewStaff
```

**Key Files**:
- `qml/Main.qml`

**Example Prompts**:
- "Add a new Dashboard tab to the navigation"
- "Change the navigation tab order"
- "Wire a new top-level dialog into Main.qml"

---

### 3. Logic & Signal Bus Agent

**Purpose**: Manages the signal dispatcher and view helper utilities.  
**Scope**: `qml/logic/`

**Responsibilities**:
- Define and maintain signals in `Logic.qml` (all user actions and feedback events)
- Keep signal signatures consistent with how pages emit and DataModel handles them
- Add new domain signals following the UI→DataModel / DataModel→UI split convention
- Maintain `ViewHelper.qml` formatting utilities (`formatCurrency`, `formatNumber`)

**Signal Convention**:
- UI→DataModel commands: `addOrder(...)`, `completeOrder(...)`, `addProduct(...)`, `addStaff(...)`
- DataModel→UI feedback: `orderAdded(...)`, `orderCompletionFailed(...)`, `productAdded(...)`, `staffAdded(...)`
- App lifecycle: `loadData()`, `refreshData()`, `syncAllStores()`

**Key Files**:
- `qml/logic/Logic.qml`
- `qml/logic/ViewHelper.qml`

**Example Prompts**:
- "Add a signal for deleting an order"
- "Add a deleteProduct signal and its feedback signal"
- "Add a formatDate helper function to ViewHelper"

---

### 4. Data Model & Orchestration Agent

**Purpose**: Manages state orchestration, cross-store logic, and the orders model.  
**Scope**: `qml/model/DataModel.qml`

**Responsibilities**:
- Maintain the `Connections` block that handles all `Logic` signals. Inside it, always call
  `dispatcher.<signal>(...)` (the actual wired property, `property alias dispatcher:
  _logicBus.target`) — **not** `logic`, which reads like a valid reference but isn't declared
  anywhere in this file and throws `ReferenceError` at runtime, silently, the moment any guard-
  refusal or success line tries to emit through it. This was a real, long-standing bug (34 call
  sites) found only because a test finally exercised these handlers via a real signal fire
  instead of calling a private function directly — see SKILLS Skill 58.
- Orchestrate cross-store operations (e.g. `tryCompleteOrder`: stock check → deduct → mark complete → record sale)
- Any multi-step async orchestration function here (like `_tryCompleteOrder`) needs its OWN
  in-flight guard (see `_completingOrderIds`) — do not rely on the entity's own status field for
  re-entrancy, since that field only updates at the END of the chain it's meant to be guarding, and
  a second call arriving mid-chain reads the same stale value the first call started with. Do not
  rely on `LockManager`/pessimistic locking for this either — its server-side `acquireLock`
  deliberately re-grants a request from the SAME `actorUid` (needed for renewal heartbeats), so it
  answers "is someone ELSE using this," not "am I already in the middle of this myself." See SKILLS
  Skill 61.
- Not every orchestration function needs its own `_completingOrderIds`-style guard — only ones with
  a SECOND call path a bulk/background caller could also reach (completion has
  `_approveAllPending`; creation, via `onAddOrder`/`OrdersStore.addOrder`, does not). Where there's
  only one UI entry point, the `if (busy) return` + wait-for-signal guard belongs entirely in that
  dialog — don't add a `DataModel`-layer set "just in case" if nothing else can reach the same call.
  See ASYNC-REENTRANCY-BUGS.md C-2, SKILLS Skill 65.
- When a dialog needs to react to whether ITS OWN async request succeeded or failed, give the
  operation a dedicated success/failure signal PAIR (like `orderAdded`/`orderCreationFailed`,
  `orderUpdated`/`orderCompletionFailed`) rather than routing failure through the generic
  `dispatcher.errorOccurred(context, message)` bus — that bus carries no correlation to which
  specific request failed, so a dialog gating its own `busy` reset on it can be reset by a
  completely unrelated failure elsewhere. Only skip the dedicated signal for actions that never
  need dialog-side completion feedback at all (delete flows, plain non-completing field edits).
  See SKILLS Skill 65.
- `Gateway.recordDelta` can coalesce concurrent deltas for the same entity+field into one outbox
  item, and fans the merged result out to **every** caller whose delta got merged in — each
  registered callback fires independently off the one write. Fine for callbacks that just set local
  state (idempotent), but a callback with non-idempotent side effects (`ActivityLog.record`,
  `TransactionStore.recordPurchase`, anything that writes its own ledger entry) will fire once per
  ORIGINAL caller even though the server applied one merged write. Not confirmed as an active bug
  anywhere as of 2026-09-16 — flagged for whoever next adds or reviews a `recordDelta` caller with
  that kind of side effect. See SKILLS Skill 66.
- Keep `ordersModel` (ListModel) in sync with `OrdersStore.orders`
- Expose public methods: `tryCompleteOrder()`, `syncOrdersModel()`, `updateOrderInModel()`
- Handle `stockErrorMsg` for the stock error dialog in `Main.qml`
- Wire new store delegates when adding a new domain

**Key Files**:
- `qml/model/DataModel.qml`

**Example Prompts**:
- "Add handling for the deleteOrder signal in DataModel"
- "Add a new store integration for a Suppliers domain"
- "Fix the order completion flow to also update sales analytics"

---

### 5. Store & Firebase Agent

**Purpose**: Manages per-domain data stores and Firebase REST integration.  
**Scope**: `qml/model/` (stores + FirebaseService)

**Responsibilities**:
- Maintain `OrdersStore`, `InventoryStore`, `SalesStore`, `StaffStore`, `SupplierStore`,
  `TransactionStore`, `StockBatchStore`, `ActivityLog`
- Maintain Firebase REST sync (`_fetchFromFirebase`, `syncFromFirebase`) — all six growing
  collections page in bounded chunks via `FirebaseService.query()` (SKILLS Skill 32), not one
  unbounded `get()`
- Handle field normalization between Firestore schema and local schema
- Add new store files for new domains following the singleton pattern (SKILLS Skill 11)
- Register new stores in `qml/model/qmldir`
- Keep `FirebaseService` REST helpers (`get`, `query`, `put`, `putMany`, `patch`, `remove`, `toArray`)
  up to date
- `patch()` sends a real field-masked Firestore update (`updateMask.fieldPaths` per key) — it does
  **not** alias `put()` anymore (fixed 2026-07-31, see SKILLS Skill 36). Use `patch()` for a
  partial update to a document with fields the caller doesn't own or know about; use `put()` only
  when the caller intends to write/replace the whole document.
- `FirebaseService.databaseUrl`/`databaseId` are environment-aware (resolved from
  `PRODUCT_STAGE` via `EnvConfig.js`); never hard-code `databases/(default)` — it
  bypasses dev/test/prd routing. All REST calls already build URLs from these.
- **Never write a whole collection in one bulk `:commit`** on a single-record mutation — Firestore
  hard-caps a single commit at 500 writes (this was a real, confirmed bug in `OrdersStore`,
  `StaffStore.addStaff`, and `ActivityLog` — fixed; see SKILLS Skill 12's `putMany()`). Single-doc
  `put()` per changed record; `putMany()` only for a genuinely multi-doc action (e.g.
  `approveAllPending`).
- **ID minting** (updated 2026-08-27): `products`, `suppliers`, `staff`, `orders`, and now
  `stockBatches` (`counters/stockBatches-<year>` — year-scoped, see below) all mint sequential
  human-readable ids off a real Firestore-transaction-backed counter via
  `FirebaseService.mintCounterValue`/`mintCounterBatch` — never `max(existing local ids) + 1`, which
  isn't safe under concurrent access or id reuse after delete (see
  `docs/superpowers/E2E-TESTING-ROADMAP.md`'s history and SKILLS Skill 50). Each domain follows the
  same two-function split: `addX(fields, callback)` (async, mints its own id, one-at-a-time UI use)
  and `addXWithId(id, fields)` / `addXWithIdMany(docs)` (sync, given an already-reserved id — used by
  bulk-import loops that reserve a whole range up front via `mintCounterBatch` before running a
  synchronous loop against it). Adding id-minting to a new domain should follow this exact split
  rather than inventing a new shape. `StockBatchStore`'s counter is keyed **per year**
  (`BAT-<year>-NNN` resets every Jan 1 by existing design) instead of one global counter like
  `counters/suppliers` — check whether a new domain's id format has a similar reset/scoping
  requirement before assuming a single global counter is correct.
- Any new `Settings { category: "..." }` block (device-local `QSettings` persistence — all six
  stores: `AuthStore`, `OutboxStore`, `OrdersStore`, `PartyStore`, `CategoryStore`,
  `OrderChannelStore`, all fixed as of 2026-08-18) needs an explicit `location:
  SettingsPath.settingsLocationOverride(Application.organization,
  StandardPaths.writableLocation(StandardPaths.TempLocation))` — note `location` (a `url`), not
  `fileName` (a `string`, which belongs to the older deprecated `Qt.labs.settings` Settings type,
  not this app's `QtCore` one — the first version of this fix used the wrong name and broke 14 test
  files at compile time; see SKILLS Skill 41). Without it, `qmltestrunner` never satisfies the
  org-identifier `Settings` needs to resolve a real file, and every property write against it
  silently no-ops under test.

**Store Pattern** (see SKILLS Skill 11 for the full paginated version):
```qml
pragma Singleton
import QtQuick

QtObject {
    property var items: []
    property bool hasMore: true
    property bool loadingMore: false
    property var _cursor: null
    Component.onCompleted: _resetAndFetch()
    function _resetAndFetch() { items = []; hasMore = true; _cursor = null; _fetchFromFirebase() }
    function _fetchFromFirebase() { /* FirebaseService.query("path", {limit, startAfter}, cb) */ }
    function addItem(item) { /* single-doc FirebaseService.put("path/" + item.id, item, cb) -- never a bulk collection overwrite */ }
}
```

**Key Files**:
- `qml/model/OrdersStore.qml`
- `qml/model/InventoryStore.qml`
- `qml/model/SalesStore.qml` — KPIs are **derived** from OrdersStore (net revenue, completed-only); no persisted tally (see SKILLS Skill 28)
- `qml/model/StaffStore.qml` — also owns the `removed_staff` tombstones (`removedNames`, `nameOf` / `displayName` / `isRemoved`): **any reader that shows a staff name from an order/event `staffId` must go through `StaffStore.displayName`, never a raw roster lookup** (deleted members would go blank — Skill 70); `qml/helper/StaffPicker.js` builds the order "Sold by" picker
- `qml/model/SupplierStore.qml`, `qml/model/StockBatchStore.qml`, `qml/model/TransactionStore.qml`
- `qml/model/OrderChannelStore.qml`, `qml/model/CategoryStore.qml` — Firestore-backed `config/*` singleton documents (not paginated collections — a single doc has no List-Documents truncation risk)
- `qml/model/ActivityLog.qml` — Firestore-backed (`activity_log`), re-synced on login
- `qml/model/AuthService.qml`
- `qml/model/AuthStore.qml`
- `qml/model/FirebaseService.qml`
- `qml/helper/PagingHelper.js` — pure cursor-pagination bookkeeping (SKILLS Skill 32)
- `qml/helper/BulkApproveProgress.js` — pure state for the Orders banner's "Approve all pending" button (idle/running/done, `done / total`, failed and locked counts). `OrdersPage` replaces one state object per step; `canStart` is the re-entrancy guard (a double tap used to start two loops and report false "Insufficient inventory"); the banner is held open ~1.2 s by a Timer because the pending count hits 0 at completion (SKILLS Skill 117). Test: `tests/tst_BulkApproveProgress.qml` + `.github/scripts/__tests__/ordersPageApproveWiring.test.js`.
- `DataModel.syncingOrderIds` / `completionsSyncing` (Task 11) — orders whose completion is shown as done but not yet confirmed (an `_openCompletions` entry with `undo` set). Rebuilt as a NEW object by `_refreshSyncing()`; every close goes through `_closeOpen(key)`, never a raw `delete`. `OrderDetailDialog` shows "Saved. Syncing…" from it. Session-scoped (cleared on relaunch). Guarded by `.github/scripts/__tests__/completionsSyncingWiring.test.js`. Skill 120.
- `qml/helper/StuckWrites.js` — pure bookkeeping behind `Gateway.stuckCount`, the "N changes not syncing" header line (SKILLS Skill 67). Since 2026-09-21 it also understands `StuckWrites.TIMEOUT`, which counts only while `AuthService.isOnline` is true; `Gateway` does not report timeouts yet (wiring phase of the C-3 plan). Since 2026-09-28 it also tracks the server's latest `write-rejected` answer per write (`REJECTED`, `errorCodeOf`, `terminalCount`), published as `Gateway.stuckTerminalCount` for the `GlassHeader` caption; label only, never changes retry or dropping Since 2026-09-29 (P5, S2a) the state is mirrored onto each queued outbox item (`metaOf` -> `OutboxStore.setStuckMeta`: `failures`, `stuck`, `terminal`) and rebuilt at launch (`hydrate`, `Gateway.resumeStuck` from `Main.qml`, once per launch, no toast); `OutboxStore.wakeStuck` makes stuck items due once without resetting attempts (SKILLS Skill 88). Since 2026-09-30 (S2b) a stuck write whose latest answer was `write-rejected` is PARKED (`isParkedItem` = stuck && terminal, derived, not stored): `OutboxStore.dueItems` / `nextDueInMs` / `wakeStuck` skip it, it holds its record's keys so later same-record writes wait, and only `retryNow` / `Gateway.retryStuck` release it by clearing `terminal` (SKILLS Skill 89).
- **Outbox order rule (OB1 + 268, Skill 212):** every queued item holds its record keys (`OutboxStore._claim`, used by `dueItems` and `nextDueInMs`), so a later write never passes an earlier one, sendable or not. `enqueue` and `enqueueDelta` merge only into the record's LAST item; a delete is never merged, and nothing merges into a write that may already be applied (`_mayHaveLanded`; parked is the exception). The server refuses any non-delete mutation, for every entity, with a non-object `after`. Tests `functions/test/outboxOrdering.test.js` (real bodies in Node), `tests/tst_OutboxStore_ordering.qml`.
- **Outbox exits (PR #243 review, Skill 213):** a definitive refusal (`StuckWrites.isRefusal`) parks; only a `write-rejected` park absorbs a later edit; readers of the queue must handle several items per record (`UnsyncedOverlay.combine`); 401/408/429 are never final in `_classifyDeltaResponse`.
- `qml/helper/DescribeItem.js` — pure `describe(outboxItem)` -> `{title, detail}` plain-language row label for the stuck-writes sheet (single / batch / delta / operation items; never throws). `qml/pages/StuckWritesSheet.qml` lists `Gateway.stuckRows()` with a per-row "Retry now" (`Gateway.retryStuck` -> `OutboxStore.retryNow`, which resets attempts and makes the item due; it does NOT clear the stuck flag, see design D1). Opened by tapping the `GlassHeader` stuck caption via `app.openStuckWrites()` in `Main.qml`; it is first in the back-button `dialogs` list. Design: `docs/superpowers/specs/2026-09-29-stuck-writes-dialog-retry-now-design.md`. Discard and park are later slices (S2/S3) of `2026-09-29-gateway-park-retry-discard-plan.md`
- `qml/helper/SignOutGuard.js` — (wiring + store contract + "every `signOut(` caller is known": `.github/scripts/__tests__/signOutGuardWiring.test.js`, Skill 138) pure `build(outboxItems, photoItems, {inFlight, productName, maxRows, leaving})` -> `{count, rows, more, summary, consequences, hasSending}`: what signing out / leaving a workspace would discard (`Main.qml onSignedOut` clears `Gateway` and `PhotoQueue`). Drives `qml/pages/SignOutSheet.qml`; `Main.qml askLeave(opts)` is the ONE entry for Sign out, Leave workspace and the tenant-setup Sign out (plain confirm when nothing is queued). Stay is the primary button; Back / tap outside / X mean Stay. SKILLS Skill 136; design `specs/2026-10-26-signout-guard-design.md`.
- `qml/helper/SheetFooter.js` — (tests: `tests/tst_SheetFooter.qml`; wiring pins in `signOutGuardWiring.test.js`, Skill 139) pure `primaryFloor(labelWidth, padding, rowWidth)`: the width the primary button of the `BottomSheet` footer keeps so its label is not ellipsized (`PrimaryButton` has no implicit label width). `BottomSheet` measures the label with `TextMetrics` (same font as `PrimaryButton`) and binds `Layout.minimumWidth` / `Layout.preferredWidth` to it; capped at 65% of the row. Known limit: the secondary button ellipsizes first on narrow phones / Large font (Q-FW-1).
- `qml/helper/PendingMints.js` — pure tenant rules for `StockBatchStore._pendingMints` (the durable queue of failed batch-id mints): `make` (validates before queueing), `normalize` (refuses untagged/damaged items on load; the caller quarantines them via `appendRejected`), `forTenant`, `has`, `due`, `sameTenant` (also the "ledger loaded for this tenant" gate), `without`. Every item carries the tenant it was queued under (`addBatch` captures `AuthStore.tenantId` before the mint); only that tenant sees it (`hasPendingMint`), retries it, or has a result applied; the retry waits for `StockBatchStore._loadedTenant` (its ledger loaded, so the counter seed is right) and `addBatch`'s success path re-checks the tenant too. SKILLS Skill 137; design `specs/2026-10-26-pending-mints-tenant-scope-design.md`.
- `qml/helper/FailureCause.js` — pure `forRejection(rejectionBody, name)` / `forWriteError(code, status)` -> `{text, kind}` plain-language CAUSE (SKILLS Skill 118). `StuckWrites` keeps `lastError {code, status}` per stuck write (persisted by `OutboxStore.setStuckMeta`), `Gateway.stuckRows()` returns `cause`, `StuckWritesSheet` shows it. `DataModel._failCompletion(..., announce)` raises `Logic.orderCompletionReverted` (a `Toast` in `Main.qml`) when a completion the caller was already told was done fails for good. `DescribeItem` labels an operation by the ORDER op's customer, not `ops[0]`.
- `functions/lib/writeError.js` — pure `classifyWriteError(e)`: Firestore/gRPC error code -> `write-rejected` / `write-unavailable` / `write-failed` body string for the five `write-failed` catch sites in `functions/index.js`. HTTP status stays 500 (SKILLS Skill 84)
- `qml/helper/SendPolicy.js`, `qml/helper/OperationKeys.js`, `qml/helper/CompletionPlan.js` — pure helpers for the atomic order-completion operation (C-3, `docs/superpowers/plans/2026-09-20-atomic-operation-outbox.md`): send timeouts and retry jitter; deterministic operation keys and ids; the planner that turns a completion into the write list. Called from `DataModel._tryCompleteOrder` as of Task 10 (2026-09-26). `DataModel._onCompletionRejected` has a dedicated `rejection.discarded === true` branch (S3 Discard: revert, release guard, never re-plan; Skill 115)
- `functions/lib/photoCleanup.js` (2026-10-03, photos PH3) — pure logic for the product-photo cascade, no Firebase
  imports (Firestore/Storage are injected into `sweepMarker`): `canManagePhotos` (owner/admin, exact match),
  `isCascadeEntityDelete` (inventory + delete), `buildSweepPrefix` (null unless env/tenant/product all pass
  `isSafePathSegment`; always ends in `/` so `PRD-1` never sweeps `PRD-10`), `buildMarker`, `evaluateUploadPreflight`
  (F3), `sweepMarker` (never throws; refuses unless the stored prefix equals the rebuilt one; re-checks the product is
  still absent before deleting). `index.js` binds it: `photoAccessDenied` (role + safe tenant), `sweepProductCleanup` (was `sweepProductPhotos`),
  and `recordMutation` passes `cleanupPrefix`/`cleanupEnvPrefix` to `GatewayLogic.applyMutation`, which writes
  `pending_cleanup/{productId}` in the SAME transaction (after the CAS compare, so a 409 leaves no marker).
  BC1 (2026-10-05): the marker also carries `actorUid`/`actorRole`/`requestId` (null when absent, read as `system`);
  `sweepMarker` now needs a REQUIRED `deps.sweepBatches(productId, actor)` (bound in `index.js` `sweepProductCleanup`) and runs it after the exists-guard and BEFORE the Storage delete. `sweepStockBatches` deletes the
  product's `stock_batches` in chunks of `SWEEP_CHUNK = 100` (one write batch per chunk: deletes + one audit entry each,
  deterministic id `cascade~{productId}~{batchId}` so overlapping sweeps never duplicate the audit) and skips any doc whose own
  `productId` differs. `recordMutation` gates `inventory` delete to owner/admin (403 `role-not-allowed`, before the prefix build). The `cascade~` audit-id prefix is RESERVED (`PhotoCleanup.isReservedAuditId`): every endpoint that uses a client `requestId` as an `audit_log` doc id must reject it (400).
  PH3b (scheduled sweeper): slice S-A BUILT (2026-10-05: `parseMarkerPath`, `delayMs`, `selectDue`, `readAllMarkers`, `runCleanupSweep`, constants, `lastAttemptAtMs` stamp in `sweepMarker`; pure, 100% line/branch covered; `park(env, path, reason)` is addressed by PATH, not tenant+product; final sweep: a THROWN `sweep` logs ERROR `PH3B_ALERT sweep-threw` every run it persists (never parks), and a stored `prefix` that is not the rebuilt prefix is malformed `bad-prefix`, parked at once). S-B BUILT (2026-10-05, stacked on S-A): `index.js` `exports.cleanupPendingMarkers = onSchedule(every 10 minutes, asia-south1, 300 s, maxInstances 1, retryCount 0)`, `listPendingMarkers` (collection-group read through `readAllMarkers`, Timestamp -> ms via `timestampToMs`), `parkPendingMarker` (`doc(path).update({parked, parkedAtMs, lastError})`), `cleanupLog` (`firebase-functions/logger` `write`, so `message` is `jsonPayload.message`), and the P3 fix (`sweepProductCleanup.updateMarker` is `markerRef.update(patch)`, no longer `set(..., {merge:true})`). Functional tests `functions/test/index.handlers.cleanupScheduler.test.js` (the harness gained `update`, `collectionGroup`, per-database scans via `mockState.docDb`). S-C BUILT (2026-10-06, branch `feat/2026-10-06-ph3b-sweeper-e2e-docs`): `test/e2e/cleanupSweep.e2e.test.js` (E0-E6, emulator, runs `cleanupPendingMarkers.run({})` IN-PROCESS because the functions emulator has no clock; wired as a second `node --test` in the `checks.yml` e2e job; CI GREEN on its first run, run 37353249915, so E0 named databases, admin-major coexistence and the storage host all held in the emulator). NOTHING IS DEPLOYED: no scheduler exists on any project until Taher deploys ALL functions (the P3 fix is in `recordMutation`'s shared module). Design v2 in `docs/superpowers/specs/2026-09-30-photos-s3-s4-design.md` (no `nextAttemptAt`, no index; the v1 text in git history is wrong, see its review P1-P3). Marker read is paged (R1: `PAGE_SIZE` 200 x `MAX_PAGES` 10). A log-based Cloud Monitoring alert on `PH3B_ALERT` ERROR logs is REQUIRED before production data (Taher creates it, steps in `docs/superpowers/specs/2026-10-05-ph3b-alert-runbook.md`; it notifies by email + Google Cloud console mobile app, NOT inside Karobar). Un-park: set `parked` false and `attempts` 0 on the marker.
  Runbook: a `pending_cleanup/{productId}` doc that stays = a failed sweep (`attempts`, `lastError`). Once `cleanupPendingMarkers`
  is DEPLOYED (it is not yet) it retries every 10 min with backoff (10/20/30 min) and PARKS the marker at 12 failures
  (`parked: true`, ERROR `PH3B_ALERT marker-parked`); a replayed delete still does NOT sweep. To un-park: fix the cause, then set
  `parked` false and `attempts` 0 on the marker (next run sweeps it). Parked markers are never auto-deleted and count toward
  `MAX_SCAN` (see KNOWN-ISSUES, PH3b limits). UNTIL IT IS DEPLOYED there is no automatic retry: check the product is really gone,
  delete its `stock_batches` (query by `productId`) and Storage prefix by hand, then delete the marker.
  `batchMutationLogic`/`operationLogic` reject an inventory delete outright. `pending_cleanup` is server-only in
  `firestore.rules` (`isServerOnlyCollection`; a lone deny match block would NOT deny — see Skill 92).
- BC2 (2026-10-04, client half of the product-delete cascade): `Gateway.mutationApplied(entity, entityId, action)` fires from
  `_ackSingle` on a single `recordMutation` 2xx (not for batches, deltas, operations). `InventoryStore.deleteProduct` sends ONLY the
  `inventory` delete; the product's batches are just hidden in `StockBatchStore.batches` (the server sweeps them, BC1); the Activity
  entry and the queued-photo purge run in `_onMutationApplied` from the in-memory `_pendingDeletes` (dropped on a delete conflict;
  a relaunch forgets it on purpose). `DataModel._storesToResync` adds `stock_batch` after `inventory`, and a delete conflict re-reads
  batches. Never reintroduce a client `stock_batch` delete or a click-time Activity entry. Needs BC1 deployed (it is).
  D2/D3 (PR #119): a parked write holds its record key, so `InventoryStore.restock` and `deleteProduct` refuse up front when
  `OutboxStore.hasParkedForEntity("inventory", id)` (callback `(false, false, message)` / return value = `parkedWriteMessage`) and write
  nothing; `DataModel` and `RestockDialog` show the message. Since 2026-10-04 (decision B, PR #121) `DataModel._tryCompleteOrder` refuses the same way (callback `false`, `stockErrorMsg` = "<product>: <parkedWriteMessage>", order stays `pending`, no FIFO, no delta, in-flight set untouched); returns/exchanges (`_tryAdjustOrder`), `completeImportedOrder` and the `creditStockNoBatch` failure path are NOT guarded (open). In E2E files declare
  `DataModel { id: dm }`: it is not a singleton, so its Gateway `Connections` (resyncs) do not exist otherwise.
- `qml/model/PhotoQueue.qml` — durable, resumable product-photo upload queue (2026-09-21 feature),
  sibling to Gateway/OutboxStore, not an addition to either. `drainCandidates()` (gating: due time,
  identity match, `OutboxStore.hasPendingForEntity`) is deliberately separate from `_upload()`
  (native file read + XHR, untested at this level — see Testing & QA Agent). Its failure tail is ONE
  function, `_failUpload(item, uploading, status, responseText)` (non-2xx, timeout, unreadable file), which
  holds the discard rule (404 + body `product-not-found` + row gone from the COMPLETE list, PH4 R1) and IS tested. Uses the
  property-binding-watcher pattern for `AuthService.isOnline`, NOT `Connections{}` (Skill 20/68 —
  `Connections{}` inside a `pragma Singleton QtObject` crashes the whole singleton chain).
- `qml/model/StorageService.qml` — product-photo abstraction (`addProductPhoto`,
  `removeProductPhoto`, `photoDownloadUrl`). Rewritten, not extended, for the 2026-09-21 feature —
  the old single-device `useCloud`/local-file-URL model is gone entirely.
- `qml/helper/PhotoUrl.js`, `qml/helper/PhotoQueueLogic.js` — pure helpers for the photos feature
  (URL building; classification/backoff/breaker/reducer), same `.pragma library` +
  `functions/test/testSupport/*Parity.js` Node-mirror convention as `StuckWrites.js` (Skill 67) —
  see `tests/tst_PhotoUrl.qml`/`tests/tst_PhotoQueueLogic.qml` for the QML side.
- `qml/components/FailedTileOverlay.qml` + `qml/helper/FailedTileGeometry.js` — in-tile Retry/Discard for a failed photo upload (2026-09-29, PR #84 follow-up). Overlay only paints and forwards taps; hit-box geometry, scrim contrast and the none/busy/failed rule are pure and headless-tested in `tests/tst_FailedTileGeometry.qml` (SKILLS Skill 81). A failed tile keeps the normal 72dp footprint — do not reintroduce width/height growth in `ProductPhotoGallery.qml`.
- `qml/helper/EnvConfig.js` — `storagePrefixForEnv(env)` added 2026-09-21, deliberately separate
  from `databaseIdForEnv` (Storage paths spell `prd` literally where Firestore's database id is
  `(default)`) even though both share the same `dev`→`dev1` mapping.peration-outbox.md`): send timeouts and retry jitter; deterministic operation keys and ids; the planner that turns a completion into the write list. **No callers yet**
- `qml/model/qmldir`

**Example Prompts**:
- "Add a Suppliers store for vendor management"
- "Add a deleteOrder function to OrdersStore"
- "Audit every store for the bulk-overwrite write-path bug before adding a new mutation"

---

### 6. Pages & Dialogs Agent

**Purpose**: Develops and maintains all feature pages and dialogs.  
**Scope**: `qml/pages/`

**Responsibilities**:
- Maintain all four feature pages (Orders, Inventory, Analysis [`SalesPage.qml`, header reads "Analysis"], Staff)
- Build and update all dialogs (New Order, Order Detail, Add Product, Add Staff, Restock, ProfileSettings, InviteMember, MemberManagement, AnalysisFilterSheet)
- The Analysis page has six view modes — Value, Purchased, Current, Revenue, Sold, Profit — each showing a hero total + main breakdown + a **by-category** and **by-supplier** chart (all three render via the shared `BreakdownBarCard` component). The grouping math lives in `qml/helper/BreakdownMath.js` (pure, unit-tested); the page's `_breakdownByDimension()` wrapper feeds it live filter/period state. See SKILLS.md Skill 25.
- Implement responsive layouts using `compact: width < 520`
- Expose `canManage*` / `canDelete*` boolean properties on pages; never import AuthStore directly inside pages — bind from Main.qml
- Bulk actions on a page (e.g. `_approveAllPending`) need a busy state: guard first line, disabled trigger, determinate progress from a pure helper, and an end hold if the action removes its own trigger's visibility condition (Skill 117)
- Wire delete signals: `onDeleteOrderClicked`, `onDeleteProductClicked`, `onDeleteStaffClicked` → `logic.deleteX(id)`
- Wire dialog signals back to `logic` signals: e.g. `onOrderCreated: logic.addOrder(...)`
- Maintain KPI card layouts, table rows, search fields, and action buttons
- Any dialog whose save can trigger genuinely slow orchestration on the `DataModel` side (stock
  deduction, sale recording — anything routed through `_tryCompleteOrder`/`_tryAdjustOrder`) must
  set `busy`/`busyMessage` (`BottomSheet.qml`) before firing the `logic.*` signal and wait for the
  matching ack (`logic.orderUpdated`/`logic.orderCompletionFailed`, scoped to the dialog's own
  orderId — both fire for unrelated orders too) before closing. Do NOT fire-and-forget then close
  immediately: `logic.updateOrder` etc. are plain signals with no return channel, so closing right
  after emitting one tells the user "done" before the underlying write has even started, and gives
  nothing to stop them from re-triggering the same action while it's still in flight. See SKILLS
  Skill 61 (`OrderDetailDialog.qml` was the one dialog in this list that didn't follow this —
  `RestockDialog`/`AddProductDialog`/`AddStaffDialog`/`ImportPreviewDialog` already did).
  `NewOrderDialog.qml`'s "Create Order" had the same gap (no genuine orchestration, but the same
  fire-and-forget-then-close shape against a real network-mediated ID mint) — fixed 2026-09-16, see
  SKILLS Skill 65. Before building or reviewing ANY dialog whose primary action calls a
  callback-taking Store/Gateway function (directly or via `logic`), check
  `docs/superpowers/ASYNC-REENTRANCY-BUGS.md`'s checklist first — it's the running, severity-ranked
  record of which dialogs in this list are already covered and which aren't yet.
- A bug report saying "still reproduces on-device" against code whose guard already reads correctly
  is not, by itself, proof the guard is wrong — trace every layer between the tap and the write
  (button `enabled` binding, any loading-state overlay, the Store/Gateway call itself) before
  rewriting anything. `RestockDialog`'s guard read correctly at every layer checked and the report
  was flagged rather than guess-fixed, and a later on-device retest came back clean (stale-build explanation, no code changed) — see ASYNC-REENTRANCY-BUGS.md C-4,
  SKILLS Skill 66.

**Responsive Design**:
- `compact = true` when `width < 520` — 2-line compact card/row layouts
- `compact = false` — full table/multi-column layouts

**Key Files**:
- `qml/pages/OrdersPage.qml`
- `qml/pages/InventoryPage.qml`
- `qml/pages/SalesPage.qml` (the "Analysis" page)
- `qml/pages/AnalysisFilterSheet.qml`
- `qml/pages/StaffPage.qml`
- `qml/pages/LoginPage.qml`
- `qml/pages/TenantSetupPage.qml`
- `qml/pages/NewOrderDialog.qml`
- `qml/pages/OrderDetailDialog.qml`
- `qml/pages/AddProductDialog.qml`
- `qml/pages/AddStaffDialog.qml`
- `qml/pages/RestockDialog.qml`
- `qml/pages/ProfileSettingsDialog.qml`
- `qml/pages/InviteMemberDialog.qml`
- `qml/pages/MemberManagementDialog.qml`

**Example Prompts**:
- "Add a delete button to order rows in OrdersPage"
- "Create a new SupplierPage for vendor management"
- "Fix the date picker in AddStaffDialog for mobile"
- "Add a filter dropdown to InventoryPage"
- "Add a new breakdown dimension (e.g. by channel) to the Analysis page"

---

### 7. Shared Components Agent

**Purpose**: Manages reusable UI components, theming, constants, and pure helper libraries.  
**Scope**: `qml/helper/` and `qml/components/`

**Responsibilities**:
- Maintain `Constants.qml` (singleton: colors, breakpoints, Firebase URL)
- Maintain `CustomeTheme.qml` (Felgo theme color tokens)
- Develop and maintain reusable components in `qml/helper/` (`InlineDatePicker`; the five dead desktop-era helpers `CardKPI`, `StatusBadge`, `OrderRow`, `SegmentedNav`, `PlaceholderPage` were deleted in S5f, recover with `git show eaa0934:qml/helper/<Name>.qml`) and `qml/components/` (`BreakdownBarCard`, `Icon`, `ListCard`, `SegmentedPill`, `ChipScroller`, `BottomSheet`, etc.)
- Maintain pure JS helper libraries in `qml/helper/` (`.pragma library`): `BreakdownMath.js` — stateless analytics grouping math (sold/purchased unit metrics by category|supplier); `RealisedMath.js` — the single source of truth for REALISED money aggregation over the immutable event log (`byDimension`/`totals`/`bucketWalk`/`nameMerge`; scope-filtered, stamped-fields-only, reconciliation invariant Σ byDimension == totals == Σ bucketWalk — see SKILLS Skill 29); `OrderMath.js` — per-order allocation + `eventProfit`/`refundPerUnit`; `ImportMath.js` — import helpers (`renameSku`). All are QML/singleton-free so they are unit-testable headlessly.
- Register new **singleton** helpers in `qml/helper/qmldir` (plain components and `.pragma library` JS files need NO qmldir entry — they resolve via the directory import `import "../helper"` / `import "../helper/Foo.js" as Foo`).
- Ensure components import only what they need (`"../model"` for store access)

**Key Files**:
- `qml/helper/Constants.qml`
- `qml/helper/CustomeTheme.qml`
- `qml/helper/InlineDatePicker.qml`
- `qml/helper/BreakdownMath.js`
- `qml/helper/qmldir`
- `qml/components/BreakdownBarCard.qml` (reusable vertical-bar chart for the Analysis page)

**Example Prompts**:
- "Add a new ToastNotification component for success/error feedback"
- "Update InlineDatePicker to block dates in the future"
- "Add a new color to CustomeTheme for danger/warning states"
- "Create a SearchBar reusable component"
- "Add a new metric to BreakdownMath.js and a test for it"

---

### 8. Compliance & Audit Agent

**Purpose**: Owns the India compliance roadmap (P0–P7) — the immutable ledger tier, the Cloud
Functions gateway, tax-identity fields, DPDP privacy, and retention. **Adjacent, not part of P0
itself**: the gateway's concurrency-control layer (single-flight, locking, CAS, atomic deltas —
`docs/superpowers/specs/2026-07-29-async-write-sequencing-design.md`, its 2026-08-06 review at
the 2026-08-06 code review (never committed; its findings are in SKILLS Skill 36), its 2026-08-08 round-2
closure of the remaining findings at `docs/superpowers/specs/2026-08-08-review-round2-design.md`,
README's "Concurrency & Conflict Resolution", SKILLS Skill 36) lives in the same `functions/` files
but is a correctness concern, not a compliance one — don't conflate the two when reasoning about
this directory. Also adjacent, found 2026-08-10 while on-device testing the round-2 branch:
`OrdersStore.applyAdjustment` built its CAS `before` snapshot via a shallow `Object.assign`, then
mutated a nested field (`adjustments`) in place — the mutation leaked back into `before`, so the
server's CAS check rejected a completely ordinary price edit as a false conflict (see SKILLS Skill
37, `docs/superpowers/specs/2026-08-10-before-snapshot-aliasing-CHECKPOINT.md`). A full-codebase
sweep found this was the only instance of the pattern; fixed narrowly rather than rewritten broadly.
Found immediately after, testing the same fix (2026-08-11): `OrdersStore.applyAdjustment`'s
completed-order total also trusts `TransactionStore.totalsForOrder` unconditionally, which is wrong
if `TransactionStore` hasn't finished its post-cold-start paginated re-sync yet — the newest
transactions (timestamp-prefixed IDs, ascending `__name__` pagination) load last, so a just-
completed order's own sale can still be missing when a prompt return tries to net against it.
`DataModel._tryAdjustOrder` now refuses completed-order adjustments while `TransactionStore.
hasMore` is true, and `TransactionStore` now retries a failed sync page with backoff instead of
leaving `hasMore` stuck forever (see SKILLS Skill 38, `docs/superpowers/specs/
2026-08-11-ledger-sync-race-CHECKPOINT.md`). Scoped to the one caller that actually reads this
ledger — order completion and everything else here don't depend on it.
Found by Taher himself immediately after, still testing the same guard (2026-08-12): the guard
above didn't reliably fire because `TransactionStore.hasMore` could read `false` while `entries` was
genuinely still incomplete — `Component.onCompleted` and `onTenantContextReady` both call
`_resetAndFetch()` on a cold start, and since both are async, the second call could wipe `entries`/
`_cursor` out from under the first, still-in-flight fetch. Fixed with `if (loadingMore) return` at
the top of `_resetAndFetch()`, applied to every paginated store (not just `TransactionStore`) — see
SKILLS Skill 39 for the full sweep of all 21 `qml/model/*.qml` singletons, including which ones
don't need this guard and why, and a documented (not yet implemented) residual edge case around
account-switch timing.
Worth knowing regardless: the 2026-08-06 review added a `locks/**` lockdown to
`firestore.rules` (a new `isServerOnlyCollection` tier, distinct from the ledger tier below — locks
needs read AND write denied, not just write) — if touching `firestore.rules` for compliance work,
be aware this tier exists and follow the same pattern for any other collection that should never be
client-reachable. Also worth knowing: `functions/lib/batchMutationLogic.js`'s `applyMutationsBatch`
(the live path for every bulk import) now has a CAS check as of 2026-08-08 — if adding a new bulk
write path anywhere, check whether it should route through this rather than a bespoke batch write
that would reintroduce the same gap.
Found 2026-08-17, closing out the gap-list's QSettings item: `OutboxStore`'s `Settings` block never
actually persisted to a real file under `qmltestrunner` (org-identifier resolution failure — see
SKILLS Skill 41) — meaning this store's entire reason to exist, durability across a relaunch, was
silently untested by every run there has ever been. Fixed with an explicit `location` override
(not `fileName` — see SKILLS Skill 41 for that correction) that only activates when the org
identifier is unset (never true for a real launch); `tst_OutboxStore.qml`
gained the actual regression test that proves it (fails without the fix, not just documents intent).
**Scope**: Cloud Functions (`functions/` — exists, see Key Files below), `FIRESTORE_RULES.md` +
`firestore.rules`, ledger stores (`TransactionStore`, `StockBatchStore`; `AuditLogStore` /
`StockMovementStore` are still future P1 work, not yet created; P1's ledger rows are written server-side, see the P1 roadmap bullet above), all five working-tier stores
(`InventoryStore`, `StockBatchStore`, `OrdersStore`, `StaffStore`, `SupplierStore` — all migrated
to the gateway as of 2026-07-11), and the compliance design spec.

**Responsibilities**:
- Maintain the **two-tier model**: ledger tier stays append-only and server-written; working tier
  routes every mutation through the gateway's `recordMutation(entity, entityId, action, before,
  after)` callable.
- Keep ledger Firestore rules `allow write: if false` — only the Admin SDK (Cloud Function) writes.
- Never edit historical ledger rows. Relabels (e.g. supplier rename) propagate by stable id, not by
  rewriting past rows.
- Add tax-identity fields: product `hsnCode` (4/6/8-digit validated), `gstin` (15-char checksum) on
  supplier/customer/tenant.
- Implement the stock-movement taxonomy enum (`receipt|sale|loss|theft|destroyed|write_off|
  free_sample|gift|adjustment`) and the opening/closing-balance register read model.
- Build DPDP consent logs, privacy notice, grievance channel, 18+ gate; PII erasure with
  Auth-account cascade and 6/8-yr archival; breach detection.

**Invariants (do not violate)**:
- The audit trail cannot be disabled or made configurable — no `enable_audit_trail` flag anywhere.
- `serverTimestamp` (NTP-backed, set in the Cloud Function) is authoritative; `clientTimestamp` is
  forensic-only.
- `actorUid`/`actorRole` are derived server-side from the verified token, never trusted from the
  client payload.

**Environment follow-up: done, including the 3 endpoints added 2026-07-29.** All 11 Cloud
Functions (`recordMutation`, `recordDelta`, `recordOperation`, `acquireLock`, `releaseLock`,
`recordMutationsBatch`, `provisionMember`, `computeAnalysis`, `uploadProductPhoto`,
`deleteProductPhoto`, `cleanupPendingMarkers`; `runCutover` deleted in S2b) resolve their Firestore
database **per request** via `scopedDb(env)` in `functions/index.js` — see SKILLS Skill 33.
`Gateway.qml`, `LockManager.qml`, and `AnalysisService.qml` inject `env: FirebaseService.environment`
into every request body. This was confirmed as a real, already-live gap (not hypothetical) before being
fixed — `admin.firestore()` was previously called once at module load with no `databaseId`, so
every Cloud Function always targeted `(default)` (prd) regardless of the calling client's actual
env.

**Key Files**:
- `docs/superpowers/specs/2026-06-06-india-compliance-roadmap-design.md` (master design)
- `docs/superpowers/specs/2026-07-06-scale-reads-writes-analytics-design.md` (pagination,
  write-path fix, env-awareness fix, `computeAnalysis` — builds on the P0 gateway)
- `docs/superpowers/specs/2026-07-11-p0-gateway-orders-staff-suppliers-CHECKPOINT.md` +
  `docs/superpowers/plans/2026-07-11-p0-gateway-fast-follow.md` (the fast-follow session: Orders/
  Staff/Suppliers migration, batch-mutation capability, test-gap closure — full trail of what was
  found, decided, and done)
- `functions/` — Cloud Functions project: `index.js` (thin request/response handlers), `lib/`
  (`gatewayLogic.js`, `batchMutationLogic.js` — pure, dependency-injected core
  logic; see Skill 35) plus `breakdownMath.js`/`realisedMath.js`/`orderMath.js` (ported pure math),
  `test/` (48 tests, `npm test` = `node --test`, no emulator needed), `package.json`
- `test/firestore.rules.test.js` + root `package.json` — Firestore rules tests
  (`@firebase/rules-unit-testing`; needs the emulator, `firebase emulators:exec --only firestore
  "node --test test/"`)
- `tests/tst_Gateway.qml`, `tests/tst_OutboxStore.qml` — QML tests for the client-side gateway
  bridge and outbox queue (`qmltestrunner -input tests -platform offscreen`). **Every XHR call site
  in `Gateway.qml` (`_send`, `_sendBatch`, `_sendDelta`, `_sendOperation`, `provisionMember`; `runCutover` deleted in S2a-1) works
  around [QTBUG-49896](https://bugreports.qt.io/browse/QTBUG-49896) via
  `_captureBeforeStatusIsLost()`** — QML's `XMLHttpRequest` can lose `xhr.status` (reset to 0) at
  the readyState 3->4 transition for non-2xx responses. Unresolved upstream, no fix version. If you
  add a new XHR call anywhere in this file, it needs the same snapshot-and-fallback pattern, or its
  error/conflict path will silently never fire in practice — see Skill 45 for the full story.
- `FIRESTORE_RULES.md`
- `qml/model/TransactionStore.qml`, `qml/model/StockBatchStore.qml`

**Example Prompts**:
- "Add the HSN code field to products with 4/6/8-digit validation"
- "Lock the Firestore rules for ledger collections to read-only"
- "Deploy the Cloud Functions changes and verify computeAnalysis against a real tenant"

---

### 9. Testing & QA Agent

**Purpose**: Owns the QML test harness and unit coverage for pure logic.
**Scope**: `tests/`, `functions/test/`, `test/e2e/`, `test/felgo-dependent/`,
`docs/superpowers/test-plans/`

**Responsibilities**:
- Write every new test plan (automated coverage map, or an on-device manual checklist) into
  `docs/superpowers/test-plans/` directly — not `specs/` or `plans/` — and add it to that folder's
  `README.md` index (consolidated there 2026-08-22, see SKILLS Skill 48). Follow the existing
  naming convention (`YYYY-MM-DD-<branch-or-feature>-test-plan.md`, or `YYYY-MM-DD-on-device-
  test-plan-<feature>.md` for manual-only) and note in the index whether it supersedes or chains
  with an existing plan for the same feature area.
- Write Qt Quick Test (`TestCase`) suites for **pure, headless-testable logic** — primarily the
  `.pragma library` JS helpers (e.g. `qml/helper/BreakdownMath.js`). Page-level QML that needs the
  full Felgo `App` context (`dp()`/`sp()`/`Theme`/`GlassHeader`) cannot load under the "QML Tests"
  CI job — confirmed by an actual CI failure, not just this note: `GlassHeader` → `Constants.qml`
  → `import Felgo`, and that job installs plain Qt only (see SKILLS Skill 58). Check this section
  *before* deciding whether a UI change needs a page-level test — it would have saved writing two
  test files that could never compile there. If a full-Page test is worth writing anyway (e.g. for
  manual verification on a Felgo-equipped machine), put it in `test/felgo-dependent/` — no CI job's
  `qmltestrunner -input` scans that directory — not `tests/`. Otherwise keep the testable logic in
  a pure library and test that.
- Run the suite headlessly:
  ```bash
  QT_FORCE_STDERR_LOGGING=1 QT_LOGGING_TO_CONSOLE=1 \
    PATH="/c/Felgo/Felgo/mingw_64/bin:$PATH" \
    "C:/Felgo/Felgo/mingw_64/bin/qmltestrunner.exe" -platform offscreen -input tests/tst_<Name>.qml
  ```
  (On this box `qmltestrunner.exe` is silent without the two `QT_*` env vars — set them to see PASS/FAIL lines.)
- Keep `tests/` OUTSIDE `qml/` so test files are NOT globbed into the app package. There is no CMake
  test target — the runner executes the `.qml` directly.
- Assert real numeric behavior, and for analytics assert the reconciliation invariant (a breakdown's
  bars sum to the hero total under the same period/filters).

**Key Files**:
- `tests/tst_BreakdownMath.qml` (sold/purchased grouping math)
- `tests/tst_RealisedMath.qml` (realised money aggregator — `byDimension`/`totals`/`bucketWalk`/`nameMerge`; asserts the Σ byDimension == totals == Σ bucketWalk reconciliation invariant under each active filter)
- `tests/tst_OrderMath.qml` (allocation, `eventProfit`, `refundPerUnit`)
- `tests/tst_ImportMath.qml` (import SKU rename suffix)
- `tests/tst_PagingHelper.qml` (cursor-merge/hasMore logic, SKILLS Skill 32 — verified via a Node port
  of the same cases in this session, not yet run under a real `qmltestrunner`)
- `tests/tst_RealisedMathParityFixtures.qml`, `tests/tst_BreakdownMathParityFixtures.qml` — **paired**
  with `functions/test/{realisedMath,breakdownMath}.test.js` (SKILLS Skill 34). Same literal fixture
  data in both; proves the Node-ported math (`functions/lib/`) agrees with the QML original. If you
  change a scenario in one file of a pair, change it in the other too.
- `tests/tst_OrdersStore_applyAdjustment.qml` (2026-08-10, SKILLS Skill 37) — regression coverage
  for the `applyAdjustment` before/after snapshot aliasing bug: asserts `before`/`after` end up as
  independent array references (not the same shared array a `.push()` would leave them as), covers
  both the first-adjustment and second-adjustment-appended-to-existing-history cases, plus a
  functional sanity check that local order state still updates correctly.
- `tests/tst_DataModel_adjustOrderSyncGuard.qml`, `tests/tst_TransactionStore_syncRetry.qml`
  (2026-08-11, SKILLS Skill 38) — regression coverage for the ledger-sync race: the first asserts
  `DataModel._tryAdjustOrder` refuses a completed-order adjustment while `TransactionStore.hasMore`
  is true (with no side effects — no ledger entry written, no order mutation enqueued), proceeds
  normally once synced, and doesn't weaken the pre-existing pending-order-can't-be-adjusted check;
  the second covers `TransactionStore`'s new retry backoff math in isolation (first-attempt delay,
  exponential growth, the 30s cap, single-shot timer) — NOT the actual network failure/retry
  round-trip, which needs on-device verification (kill the network mid-sync, confirm it keeps
  retrying with growing delays instead of leaving `hasMore` stuck). `DataModel.qml` has no
  `pragma Singleton` (unlike the stores), so its test instantiates it directly as a child item
  rather than referencing it by name — first test coverage for this file.
- `tests/tst_TransactionStore_resetGuard.qml` (2026-08-12, SKILLS Skill 39) — regression coverage
  for the concurrent-reset race Taher found and fixed on-device: asserts `_resetAndFetch()` is a
  no-op (doesn't wipe `entries`/`_cursor`) while `loadingMore` is already true, and still resets
  normally when nothing is in flight. The "nothing in flight" case deliberately lets a real
  `_fetchFromFirebase()` call run (same no-real-network safety pattern as `tst_Gateway.qml` — empty
  `AuthStore.idToken`), so it also stops any retry timer that call schedules in `cleanup()` to avoid
  bleeding into other test files.
- `tests/tst_SettingsPath.qml` (new file), `tests/tst_AuthStore.qml` (new file — first-ever
  coverage for `AuthStore`, deliberately scoped to session persistence only, not the role/permission
  surface), and two new cases in `tests/tst_OutboxStore.qml` (2026-08-17, SKILLS Skill 41) — the
  QSettings org-identifier fix and its regression coverage. The `tst_OutboxStore.qml` durability case
  is the one that actually *proves* the fix rather than documenting intent: it fails
  (`pendingCount` comes back `0`) without the fix, because the write never reached a real file.
- `tests/tst_InventoryStore_cloneSymmetry.qml`, `tests/tst_InventoryStore_upsertMany.qml`,
  `tests/tst_StockSnapshotMath.qml` (2026-08-22, SKILLS Skill 47, review of `pr_taher_bug_fixes`) —
  first-ever direct unit coverage for `InventoryStore`'s create/clone symmetry and bulk-import SKU
  handling (previously zero tests touched `_upsertManySync`/`generateSku`/`addProduct`'s payload at
  all), plus new coverage for `SalesPage.qml`'s stock-snapshot export via a newly-extracted pure
  helper, `qml/helper/StockSnapshotMath.js` (same pattern as `ImportMath.js`/`OrderMath.js`). Verified
  clean (498 passed, 0 failed) in a throwaway scratch copy with a Qt-6.4.2 compat shim — see Skill 47
  for why this Cloud sandbox's real `qmltestrunner` run always shows 14 unrelated pre-existing
  compile failures (`Settings is not a type` under Qt 6.4.2 vs CI's 6.8) that aren't a real signal.
  [Corrected 2026-08-30: both "Skill 46" references above were wrong — that sandbox note is Skill
  47, not 46 (46 is the unrelated Firebase-functions-handler-testing skill); fixed here rather than
  left wrong. Also, that note undersold what's actually possible: **Skill 54** confirms a real
  `qmltestrunner` run (not just a throwaway scratch copy) works directly in this sandbox given the
  right `apt` package set, which needed more than Skill 47 alone lists. Current floor is 22 files
  (was 14 — suite has grown since), same root cause, not a new problem. Run
  `scripts/setup-sandbox-qmltestrunner.sh` instead of rediscovering the package list by hand.]
- 26 suites total (14 pre-existing + 3 from the 2026-08-08 session + 1 from 2026-08-10 + 2 from
  2026-08-11 + 1 from 2026-08-12 + 2 from 2026-08-17 + 3 from 2026-08-22). Historical baseline before
  those 9 new suites (pre-2026-08-22 count; the 3 newest aren't included in this older tally):
  **140 cases pass, 0 fail** — none of the 9 newest suites have been run under a real `qmltestrunner`
  yet (this repo's Cloud sessions don't have the Windows/Felgo toolchain; the 3 from 2026-08-08 have
  Node-side twins that do pass, 7/7, via `cd functions && npm test` — the other 6 have no Node-side
  twin, since the logic under test lives directly in QML singletons/components and isn't
  Node-portable the way the pure `functions/lib/` math is).
- **New, separate test surface: `functions/test/`** (`node:test`, run via `cd functions && npm
  test`) — covers the Node-ported `functions/lib/` math. Not part of the `qmltestrunner` suite; a
  different runtime, kept in parity via the paired fixture files above, not by sharing one file
  (QML has no established pattern here for reading an external JSON file synchronously in a test).
  - **Handler-level tests** (`functions/test/index.handlers.test.js`, SKILLS Skill 46 /
    Skill 53; `index.handlers.remaining.test.js`, Skill 52) cover `functions/index.js`'s exported
    HTTPS handlers themselves — auth, request wiring, and the response-building code — the layer
    none of the `lib/` unit tests above touch. All 8 endpoints now covered: `recordMutation`/
    `recordDelta`/`recordMutationsBatch` in the first file; `acquireLock`/`releaseLock`/
    `provisionMember`/`runCutover`/`computeAnalysis` in the second. As of Skill 53 the first file's
    coverage is symmetric across its three endpoints (401/403/405/500 on each, not just
    `recordMutation`) — before that, `recordDelta`/`recordMutationsBatch` were noticeably thinner,
    an artifact of the file growing across separate passes chasing `recordMutation`'s own Skill 43
    regression rather than one symmetric pass. `index.js`'s CORS-tagged `send()` response helper is
    extracted to `functions/lib/httpResponse.js` (Skill 55, same zero-Firebase-SDK extraction
    pattern as `gatewayLogic.js`), with its own `functions/test/httpResponse.test.js`
    directly covering the JSON.stringify-failure fallback added in PR #45 — previously reachable
    only through a live HTTPS round trip. Both share one harness,
    `functions/test/testSupport/handlerHarness.js`: install fakes into Node's `require.cache` (keyed
    by each dependency's resolved absolute path) for `firebase-admin`/`firebase-admin/firestore`
    *before* `index.js`'s first `require()` — index.js reads several of these at module load time,
    so a mock installed afterward has no effect on the reference index.js already holds (see Skill
    52 for the exact failure mode this causes if you get the order wrong). Mock each `lib/` module's
    Firestore-writing exports only (`applyMutation`, `acquireLock`, `deleteCollection`, ...); keep
    each module's pure `validate*`/`build*` exports real, since those already have their own
    dedicated test files. `provisionMember`/`computeAnalysis` have no `lib/` module to delegate to
    (their logic lives directly in `index.js`), so the harness's Firestore mock is a little deeper
    for those two: `runTransaction`, and `collection().orderBy().limit().startAfter().get()` with
    real doc-id cursor semantics for `readAllPaged`'s pagination.
- **New, separate test surface: `test/e2e/`** (`qmltestrunner -input test/e2e`, run in CI's
  `e2e-tests` job against the real Firebase Local Emulator Suite — Firestore + Auth + Functions,
  started via `firebase emulators:start`, seeded via `node test/e2e/seed.js`) — real code path
  (Store/DataModel → `Gateway` → the *emulated* Cloud Functions → the *emulated* Firestore), not
  a mock. Verifies via a raw REST GET against the Firestore emulator, independent of the client's
  own optimistic local state. Distinct from `tests/` in three ways worth knowing before adding a
  third scenario here:
  - **Every Cloud Function URL Gateway calls has to be pointed at the emulator explicitly** —
    `Gateway.functionUrl` (`recordMutation`), `Gateway.deltaFunctionUrl` (`recordDelta`, added
    2026-08-16 for the Orders scenario — `StockBatchStore.consumeFifo`/`InventoryStore.deductStock`
    go through this, not `recordMutation`), restored in `cleanup()`. `Gateway.batchFunctionUrl`
    is now also wired — `test/e2e/tst_BulkImportChunkingE2E.qml` (2026-08-29, bulk-import
    chunking fix) is the first file to exercise it, against `recordMutationsBatch` specifically
    (its own separate Cloud Function, its own separate cold start — see below).
  - **The Cloud Functions Emulator cold-starts each function on its own first real invocation** —
    `initTestCase()` in each file pays that cost with a dedicated warm-up POST (bypassing
    Gateway/OutboxStore) before any real test runs, sized for a one-time cold start rather than
    inflating every test's own timeout. `tst_OrdersE2E.qml`'s `recordDelta` warm-up deliberately
    expects HTTP 404 (a delta against a nonexistent entityId — confirmed against
    `functions/lib/gatewayLogic.js`'s `applyDelta()`), not 200 — a real function needs a real doc
    to move.
  - **Referencing `AuthService` for the first time triggers its `Component.onCompleted`, which
    unconditionally wipes `AuthStore`** — every file's `initTestCase()` forces that construction
    (`AuthService.ensureFreshToken()`, a harmless no-op call) before its own `init()` sets
    `AuthStore.idToken` for real, or the wipe silently lands after and every write goes out with
    an empty token. Root-caused 2026-08-14 after it cost several rounds of "doc never appeared,
    no visible reason" — see `docs/superpowers/specs/2026-08-16-e2e-testing-phase1-CHECKPOINT.md`
    for the full trace if it resurfaces somewhere this note doesn't cover.
  - Shared plumbing (`loadFixture`/`pollEmulatorDoc`/`postDirect`) lives in
    `test/e2e/E2EHelpers.js` (`.pragma library`, extracted 2026-08-16 when a second scenario
    needed it) — every function takes the calling `TestCase` instance explicitly and calls
    `tc.tryVerify`/`tc.fail`/`tc.compare` through it, since pragma-library scripts don't share the
    QML component scope a bare `tryVerify(...)` resolves against inside a `TestCase` file itself.
  - `DataModel.qml` orchestration (as opposed to a single Store) is reached the same way
    `tests/tst_DataModel_adjustOrderSyncGuard.qml` already established — instantiated directly as
    a child item, since it has no `pragma Singleton`.
  - Two scenarios so far: `tst_InventoryE2E.qml` (Phase 1 — CRUD, one Store) and
    `tst_OrdersE2E.qml` (create → complete → FIFO stock deduction, crosses `OrdersStore` →
    `DataModel` → `StockBatchStore`/`InventoryStore` → `TransactionStore`). Not yet covered here:
    the `stock_batch.qtyRemaining` doc directly, the generated transaction doc, and anything
    UI/dialog-level — that last one is Phase 2, gated on an unresolved Felgo headless-rendering
    question (do `dp()`/`sp()`/`Constants` resolve outside an `App{}` root), tracked separately
    from this test surface.
  - `tst_ProductPhotosE2E.qml` (2026-09-21/25, product photos): a third scenario, added to the
    same directory. Deliberately does NOT drive the real client upload path
    (`StorageService.addProductPhoto`/`PhotoQueue`) — that needs `NativeFile.readFileBase64`/
    `ImageProcessor.compressForUpload`, both root context properties undefined under
    `qmltestrunner`, so no automated test anywhere in this repo can exercise it (on-device is the
    only proof). Instead, raw-POSTs directly to the emulated `uploadProductPhoto`/
    `deleteProductPhoto` functions (same bypass-the-client pattern `tst_InventoryE2E.qml`'s own
    `recordMutation` diagnostic already uses), and verifies against BOTH the Firestore emulator
    (`photoIds` on the product doc) and the Storage emulator (the actual object) independently —
    two new `E2EHelpers.js` functions, `pollEmulatorStorageObject`/`pollEmulatorStorageObjectAbsent`,
    mirror `pollEmulatorDoc`'s exact polling structure against the Storage emulator's REST API
    instead of Firestore's. `uploadProductPhoto`/`deleteProductPhoto` are separate Cloud Functions
    from `recordMutation` and get their own cold-start warm-up in `initTestCase()` — warming up one
    function does not warm up another.
  - `tst_ProductLegacyPhotoUrlE2E.qml` (2026-10-12, PH5 E01-E03 + E03b): create/update/delete of a
    fresh product through the real store -> gateway path (no `photoUrl`/`photoUpdatedAt` keys, no CAS
    conflict) and a seeded pre-PH5 doc that DOES carry them 409s a client update (pins Q-P5-3 a; E03b is the
    no-legacy-keys control). Seeding a raw doc uses `E2EHelpers.createEmulatorDoc` (admin REST createDocument,
    `Authorization: Bearer owner`; value encoding `toFirestoreFields` is Node-tested in
    `functions/test/e2eHelpers.firestoreFields.test.js`). `_clone()` drops keys it does not know, so the local
    `before` lacks the legacy keys while the server `current` has them: that is what makes the 409.

- `tests/tst_PhotoUrl.qml`, `tests/tst_PhotoQueueLogic.qml` (2026-09-21, product photos) — QML side
  of the `.pragma library` + Node-parity-mirror pair for the two new pure helpers (Skill 67's
  `StuckWrites.js` convention, extended). The Node mirrors
  (`functions/test/photoUrl.parity.test.js`, `functions/test/photoQueueLogic.parity.test.js`) run
  for real in this repo's Node tooling; these two QML files prove the actual QML copies load and
  agree, but only CI can run them.
- `tests/tst_PhotoQueue.qml` (2026-09-21/25) — `PhotoQueue.qml`'s queue-management logic:
  persistence-across-relaunch, retry/discard, and `drainCandidates()`'s full gating matrix, plus
  `_failUpload()` (PR #138 sweep: discard rule, retry/failed bookkeeping, monkey against a reference model;
  needs `InventoryStore` paging flags restored in `cleanup()`), `_completeUpload()`, the in-flight guard (O2/O3: only the
  first report of an attempt counts, none after `clear()`) and `purgeOrphanedFailures()` (O1). ORDER MATTERS in the O1 tests:
  `InventoryStore.onListCompleteChanged` already runs the purge, so set the list complete BEFORE setting `PhotoQueue.items`. Does
  NOT cover `_upload()` (native + XHR) — see that file's own TESTABILITY NOTE. Two regression
  tests added during this feature's own review sweep for bugs the original tests didn't catch:
  `_load()` never having called `_reschedule()` (a photo queued last session would sit frozen
  forever — broke "survive app close" silently) and `drainNow()` never having called
  `AuthService.ensureFreshToken()`. Final sweep (2026-09-29): load-time recovery of a persisted
  `uploading` item, and drain-on-token-arrival (Skill 85). Token tests must reset `AuthStore.idToken`
  in `cleanup()` and `PhotoQueue._breaker` in `init()` (shared singleton state, see Skill 86); `NativeFile` is undefined here, so a drain that reaches `_upload` leaves `enqueued`.
- `tests/tst_InventoryStore_deleteProductCascade.qml` also covers the queued-photo purge on product
  delete (all four states, unknown id, deterministic monkey).
- `tests/tst_OutboxStore.qml` gained `hasPendingForEntity` coverage (2026-09-21, product photos) —
  the gate for `PhotoQueue`'s Trap 1 (a photo for a product created offline must wait for that
  product's own create mutation to land).
- `qml/components/ProductPhotoGallery.qml` (2026-09-21) has NO `qmltestrunner` test, deliberately —
  it `import`s `Felgo` (for `dp()`/`sp()`), which per this section's own note above about
  `GlassHeader` means it cannot load under the "QML Tests" CI job at all. Same reasoning as
  `StorageService.qml` having zero tests (it reaches `NativeFile`/`ImageProcessor`, also
  undefined under `qmltestrunner`) — check this note before assuming a missing test file for
  either is an oversight.
- "Add tests for the new breakdown metric"
- "Write a TestCase covering the week/month period windows"
- "Add a parity fixture pair for a new RealisedMath scenario, in both functions/test/fixtures/ and
  the matching tst_RealisedMathParityFixtures.qml"
- "Add an E2E scenario for [workflow] against the Firebase emulator, following the pattern in
  test/e2e/tst_OrdersE2E.qml"

---

## Agent Usage Patterns

### Adding a New Domain (e.g. Suppliers)

1. **Store & Firebase Agent** → Create `qml/model/SuppliersStore.qml`, register in `qmldir`
2. **Logic & Signal Bus Agent** → Add `addSupplier(...)`, `supplierAdded(...)` signals to `Logic.qml`
3. **Data Model Agent** → Add `onAddSupplier` handler in `DataModel.qml`
4. **Pages & Dialogs Agent** → Create `qml/pages/SuppliersPage.qml` and dialog(s)
5. **App Architecture Agent** → Add `NavigationItem` for Suppliers in `Main.qml`, wire dialog

### Adding / Changing Analysis Breakdowns

1. **Shared Components Agent** → Add/extend the grouping math in the pure libs: `RealisedMath.js` for REALISED money (revenue/profit/totals), `BreakdownMath.js` for sold/purchased units. Never aggregate realised money from live orders — use the event log (SKILLS Skill 29).
2. **Testing & QA Agent** → Add a `TestCase` asserting the new math reconciles (Σ byDimension == totals == Σ bucketWalk under the same scope).
3. **Pages & Dialogs Agent** → Wire it in `SalesPage.qml` via `InventoryStore.realisedProfitByDimension(field, scope)` / `_breakdownByDimension()` + a `BreakdownBarCard`; extend `buildAnalysisExport()` if the export should mirror it. Build the scope with `_realisedScope(periodScoped)`.

### Fixing a Data Bug

1. **Store & Firebase Agent** → Check store logic and Firebase sync
2. **Data Model Agent** → Check DataModel orchestration
3. **Logic Agent** → Verify signal signatures match

### Adding a UI Feature

1. **Shared Components Agent** → Build reusable component if needed
2. **Pages & Dialogs Agent** → Integrate into the relevant page
3. **Logic Agent** → Add signals if new user actions are introduced
4. **Data Model Agent** → Wire handlers

### Publishing to Stores

1. **Build Agent** → Switch to publishing mode (comment `deploy_resources`, uncomment `QML_FILES`)
2. **Build Agent** → Set `PRODUCT_LICENSE_KEY` and `PRODUCT_STAGE "publish"`
3. **Build Agent** → Update `main.cpp` to use `qrc:/qml/Main.qml`
4. **Build Agent** → Build for target platform and run packaging

### Adding a Compliance Feature (any data that touches books of account / PII)

1. **Compliance & Audit Agent** → Confirm which roadmap sub-project (P0–P7) it belongs to; read the
   master spec.
2. **Store & Firebase Agent** → Route the mutation through the gateway `recordMutation(...)`; never
   write the ledger tier directly from the client.
3. **Compliance & Audit Agent** → Ensure an `audit_log` entry is appended (before/after, actorUid,
   serverTimestamp) and that ledger rules stay `allow write: if false`.
4. **Pages & Dialogs Agent** → Surface required fields (HSN, GSTIN, movement reason, consent) and
   any privacy notice.
5. Never edit historical ledger rows — relabels propagate by stable id, not by rewriting past rows.
- **S3 Discard (2026-10-01, `feat/2026-10-01-s3-discard-parked-writes`):** `Gateway.discardParked(requestId)` (online, queued, `StuckWrites.isParkedItem`, not in flight) removes the item with `OutboxStore.markSent`, answers operation waiters and `recordDelta` callbacks with `{ok:false, error:"discarded"}`, emits `parkedWriteDiscarded(requestId, entities)` (`StuckWrites.entitiesOf`), `_reschedule()`. `DataModel._resyncForDiscard` re-reads each affected store once (`_resyncStoreByEntity`; `stock_movement` ignored). `StuckWritesSheet` shows Discard on rejected rows with a local `ConfirmDialog` and `busy: discardConfirm.opened`. SKILLS Skill 90. Design: `docs/superpowers/specs/2026-09-30-s3-discard-resync-design.md`. Review sweep 2026-10-01 (branch `review/2026-10-01-pr110-final-sweep`): row / header copy now says "Retry or Discard"; recordDelta callbacks answered through one helper `Gateway._answerDeltaCallbacks`; test plan section 3.0 lists device prerequisites and the unverified `write-rejected` recipe (SKILLS Skill 91).


- **Unsynced product edits (PR #121 follow-up, 2026-10-05):** `InventoryStore.updateProduct` enqueues the edit with `Gateway.recordEdit` (returns the STORED requestId); its `field_change` / `stock_adjustment` ledger rows are outbox items with `dependsOn` (held until `OutboxStore.markAcked`, deleted by `pruneOrphans` if the edit leaves unacked), and its Activity `product_updated` entry waits in `InventoryStore._pendingUpdateActivity` for `Gateway.writeAcked`. `DataModel._tryCompleteOrder` refuses a line whose product has ANY queued non-delta write (`OutboxStore.hasUnsyncedEditForEntity`, message `InventoryStore.unsyncedEditMessage`); parked keeps `parkedWriteMessage` and wins. Other ledger kinds still register at once (roadmap).  test plan `docs/superpowers/test-plans/2026-10-05-unsynced-edit-ledger-test-plan.md`. PR #122 S4 (done, CI unverified): `OutboxStore.unsyncedByEntity(entity)` -> `{id: {state: pending|parked, edit}}` feeds `UnsyncedOverlay.overlayAll` in `InventoryStore._fetchFromFirebase` (per page; replays only changed fields, parked edits too) and `InventoryStore.syncStates` (badge pills in `InventoryPage` ProductCard, note in `EditProductDialog`). `DocLimits` + `InventoryStore.updateRefusal` refuse a product doc over 1 MiB before anything is queued (`updateProduct` returns the message, `addProduct` callback 3rd arg, `DataModel` reports via `errorOccurred("inventory", ...)`, both dialogs pre-check). Other ledger kinds and queued CREATE overlay: roadmap (rolled into the atomic-operation work). SKILLS 100, 101;

## Photos PH5 (2026-10-08): legacy product `photoUrl`/`photoUpdatedAt` removed
- Removed: `InventoryStore.setPhoto`, `clearLegacyPhotoUrl`, the two fields in normalize/`_clone`/`_newProductDoc`/`_normalizeRecord`/`_mergeRecord`; `EditProductDialog` legacy property and "Sync old photo to the cloud" button (`clearPhotoSource()` stays as an empty contract stub for `Main.qml`); `InventoryPage` avatar fallback; `ImportPreviewDialog` "Photo URL" read.
- `XlsxService.cpp` product export is 14 columns (Photo URL dropped, Supplier..Tax % are columns 11-14); template has 14 rows. Guarded by `functions/test/ph5LegacyPhotoUrl.guard.test.js` (G01-G11): when you add a product column change `kProductHeaders`, the `doc.write` list, the widths AND the template row together.
- User-profile `photoUrl` (AuthStore/AuthService/ProfilePage) is a different field and must not be touched. See Skill 110, KNOWN-ISSUES "Pre-PH5 tenants".
- PR #137 review: spreadsheet import is POSITIONAL (`readSheet`), see KNOWN-ISSUES "Spreadsheet import is positional" (accepted, A). `_normalizeRecord` now emits `photoIds: []`; its key set is pinned against `_newProductDoc` in `tst_InventoryStore_cloneSymmetry`. Skill 108.

## Order money fields (NO3c, 2026-11-26)
- A price or discount typed on an order sheet is decided in `qml/helper/OrderFlow.js` (`priceEdit`, `discountEdit`, `discountSwitch`, `lineProblems`). Dialogs only apply the answer. Never parse typed money with `parseFloat` or a strip regex.
- A new submit path on either sheet calls `_settleFieldEdit()` first and `lineProblems` before sending. Edit Order `ListModel` appends must include `priceError` and `discountError`. See Skill 193.

## Dependency hygiene (DEP1, 2026-11-29)
- A Dependabot alert is ranked by manifest: `functions/package-lock.json` is shipped (a merge queues a deploy you approve), the root lock and `scripts/` are developer tools. Fix shipped code with `npm audit fix` WITHOUT `--force`; fix dev-only trees with `npm update <flagged names>` and compare the old and new lock (removed, added, changed) before keeping it. Never run `--force` (it proposed a three-major `firebase` downgrade). See Skill 194.
- A `ListView` / `GridView` delegate root never sets `x`, `y` or `anchors` (since Qt 6.7.1 a `ListView` resets the cross axis to 0 on every layout): make it `width: list.width` and put the side margin inside the row on an inner card, with the tap area and `Accessible.*` on that card. A guard test scans every view in `qml/`; `tests/tst_ListDelegatePlacement.qml` runs the behaviour. `Text` bound to data (names) is `Text.PlainText`. See Skill 195.
- Every fixed advisory gets a floor in `.github/scripts/__tests__/dependencyPatchFloor.test.js`, with the advisory's first affected version as `from` (never a guess from the major number). A Dependabot bump that fixes an advisory raises its floor in the same PR, and if nothing in the suite runs the package, adds a test through its real caller (`nodeForgeCredential.test.js`, PR #245). Open on purpose: `uuid` through `firebase-admin` 12 (not reachable, KI 175) and `grpc-js` pinned by the `firebase` web SDK (dev only, KI 176).

## Order adjustment operation (AO1, 2026-11-29)
- `adjustOrder` is a server-only operation type (nothing in `qml/` sends it until AO3). Stock deltas name their movements: `sale`, `sales_return`, or `write_off` up to the units returned in the same delta (a damaged return, which may net to 0; design D-AO-8, C-AO-5). Its structure is pinned in `functions/lib/operationLogic.js` `checkAdjustOrder` (error `invalid-adjustment`, an app bug in `FailureCause`); the planner (AO2) owns every field and amount. Only owner, admin and manager may send it (`canAdjustOrders` in `functions/index.js`). Decisions and open questions: `specs/2026-11-29-adjust-order-atomic-operation-design.md`; rules for adding a shape check: Skill 196.

## Import and export by role (IE1, 2026-11-30)
- Staff never import or export (owner decision). `AuthStore.canImportExport` reads the `importExport` row of `RolePolicy.js` (owner, admin, manager; Skill 197). Every Import/Export header button binds `visible: root.canImportExport`, each page's property defaults to `false`, and `Main.qml` wires the four pages.
- Guards and open sheets read `AuthService.mayImportExport` (the role flag AND no access block): `ImportPreviewDialog` and the export format sheet close themselves when it turns false. Every export builder is called only from `exportSheet.onFormatSelected`, which refuses first; `ImportPreviewDialog` refuses in `pickAndStart`, `importFromUserPath` and `_apply`. A manager's product overwrites are not sent (`canManageInventory`).
- A new import/export entry point or `XlsxService` caller must go through those two paths; `.github/scripts/__tests__/importExportRoleGate.test.js` fails until it does (Skill 198). The server half is open (KNOWN-ISSUES 188, 201).

## Order adjustment client plan (AO2, 2026-12-01)
- `qml/helper/AdjustPlan.js` is the pure planner for the `adjustOrder` operation (branch `feat/2026-12-01-ao2-adjust-order-client-plan`, Skill 199): `build(input)` -> `{ ok, noop }` | plan `{ ops, orderAfter, txDocs, refundAmount, notRestocked, legacyTotals, predicted }` | `{ ok: false, reason }`; `reflect(results)` reads the server's answer; `totalsFromEntries` is the ledger sum. DORMANT: nothing outside `qml/helper` imports it until AO3 (guard `operationLogic.adjustOrder.test.js` G-2).
- Ids carry the operation nonce (`OperationKeys.adjustTxId`, `adjustRepairBatchId`). The caller passes the complete ledger of the order newest first, `batches` oldest first with zeroed ones, `computeTotals` (= `OrdersStore.computeOrderTotals`) and the local day; the planner reads no clock or store.
- The ledger row builders in the planner are copies, held to the real `TransactionStore` builders by the drift guards in `functions/test/adjustPlan.test.js` (D-1..D-5). Change one side and that test fails; consolidate after AO3 (KNOWN-ISSUES 206).
- Parity decisions copied from the old path and listed for the owner: KNOWN-ISSUES 204 (refund rate reads the newest sale row) and 205 (flat discount does not scale). Do not "fix" them inside AO3's swap.
- Input flags AO3 must derive, never hard-code: `ledgerComplete` (`!TransactionStore.hasMore`) and `stockComplete` (`InventoryStore.listComplete && !StockBatchStore.hasMore`); an incomplete read is refused, not planned (Skill 199 rules 10 and 11, KNOWN-ISSUES 207). Reason and note are capped at 500 characters, an empty actor is refused, an order with two lines that have no productId is refused (208). The server does not verify `adjustments[].actorUid` (209).
- `qml/helper/AdjustFlow.js` (branch `feat/2026-12-01-ao3a-adjust-order-flow`, Skill 202) holds the pure decisions for wiring the order edit to `AdjustPlan`: `makeInput` (store lookups -> planner input; a product the lookup does not return is ABSENT, a lookup that is not a function leaves the input undefined so the planner refuses `bad-inventory`; flags only when exactly `true`), `guardText`, `opRecords` (for the parked check), `refusalText`, `productAt`, `failureText`/`deferredFailureText` (the gate answers `role-not-allowed` and `no-tenant-context` say "could not be confirmed", never "not saved"), `rereadScope`, `doneText`, `newKey` (`""` for an unusable clock or random function), `classify`. DORMANT until AO3b; `functions/test/adjustFlow.test.js` runs it through the real store bodies, planner and server. AO3b must come after AO2b (the planner must emit the damaged-return pair, C-AO-5).
- `qml/helper/AdjustPlan.js` (branch `feat/2026-12-02-ao2b-damaged-return-pair`, Skill 206) now plans a damaged return as ONE zero stock delta naming `sales_return` +N and `write_off` -N per product (no batch credit; none for a deleted product or a line with no productId) and refuses a plan over the server's 500-write budget (`too-many-ops`, `(N writes, limit 500)`) besides the 200-op cap. Still dormant: AO3b wires it. Constants `MAX_TXN_WRITES` and the `_writeBudget` formula mirror `functions/lib/movementLogic.js` and `operationLogic.js`; `functions/test/adjustPlan.test.js` R-10 to R-13 (exact 500 boundary, real write count) fail when they drift.
- **P1 F1, Edit Product stock reason (branch `feat/2026-12-05-p1-f1-edit-reason-to-ledger`, Skill 207):** a whole-record inventory `update` carries optional `stockReason` (`Gateway.recordEdit(..., stockReason)`, sent by `Gateway._send`, merged by `OutboxStore.enqueue` with `StockMovements.joinReasons`). Server: `MovementLogic.checkStockReason` (called by `validateMutationRequest` and the batch item loop) refuses a stock decrease without `MIN_REASON_LENGTH` visible characters (400 `movement-reason-required`), types the field everywhere (`invalid-movement-reason`), and `deriveForMutation(action, before, after, stockReason)` puts it on the derived `adjustment` row on all three apply paths. Client mirror `StockMovements.editReasonProblem` (parity test `SM-F1-1`), `InventoryStore.updateRefusal(productId, fields, reason)` (order: restock hold, reason, size) and `stockReasonMessage`; `EditProductDialog` shows the field as required while stock goes down. Create, delete, `opening_balance`, `after: null` are NOT enforced (F2, F4). Do not add a caller of `recordEdit` that lowers stock without a reason. Open: KNOWN-ISSUES 243 (update-then-delete merge), 244-247. `StockMovements.joinReasons` drops a reason that is already one "; " part of the earlier text (Skill 207 rules 3 and 10, tests SM-F1-3/4). Next slices decided by the owner 2026-12-06: OB1 (outbox merge correctness + server refusal of a non-object `after`), then IM1; plan `docs/superpowers/specs/2026-12-06-ob1-im1-owner-answers-and-plan.md`.
- AO3b (branch `feat/2026-12-05-ao3b-adjust-order-wire`, Skill 209) wires the completed-order edit: `DataModel._tryAdjustOrder(orderId, newLines, reason, condition, note, callback, onSent)` plans with `AdjustFlow.makeInput` + `AdjustPlan.build` on `OrdersStore.serverImageOf`, sends ONE `Gateway.recordOperation("adjustOrder", ..., { awaitServer: true })` and changes local data only from the answer (`_applyAdjust`: created batches, batch quantities, stock, ledger rows, then the order last with `applyRemoteOrder`; `_normalizeOrder` keeps the stored tax and total of a completed, adjusted order, never recompute them). `callback(ok, status, message, notRestocked)`, status `applied | noop | queued | replayed | unconfirmed | refused | rejected`. Late answers go through `DataModel`'s `Connections` on `Gateway` (`_onAdjustApplied` / `_onAdjustRejected`) with a settled latch. `_adjusts` is cleared on sign-out AFTER `LockManager.resetEditHolds()` (a wiring test pins the order). The old body of `_tryAdjustOrder` and `OrdersStore.applyAdjustment` are gone: do not bring a local write path back. Holds: `DataModel.adjustHoldMessage` / `adjustBlockedMessage` (offline or held), `onUpdateOrder` refuses a held order (`Logic.orderUpdateRefused`), `InventoryStore.hasQueuedAdjust` holds the products (`updateRefusal`, `deleteProduct`, and a sale in `_tryCompleteOrder`). `OrderDetailDialog` refuses items plus details in one save of a completed order (`_detailsKey`). Every outcome is announced: `Logic.orderAdjustNotice` (toast in `Main.qml`) or `errorOccurred`. Tests: `functions/test/adjustWire.test.js` (real function bodies against the real server), `tests/tst_DataModel_adjustOrderAtomic.qml` (CI). Open: KNOWN-ISSUES 262-267.
- **P1 F4a, ledger kind `opening` (branch `feat/2026-12-08-p1-f4a-opening-kind-server`, Skill 210):** `movementLogic.js` KIND_DIRECTION gains `opening` (+1, FIRST), `SERVER_ONLY_KINDS=[opening]`, `STOCK_KINDS=[receipt,opening]`, `checkStockKind(entity, action, before, after, raw)` (typed everywhere, honoured only on an inventory create with an object `after`), `deriveForMutation(..., stockKind)`. Plumbed through `validateMutationRequest` (so `recordMutation` and every operation), `batchMutationLogic` and `index.js`. `validateMovements` and `HINT_KINDS` refuse `opening` (400 `invalid-movement-kind` / `invalid-kind-hint`). Client mirror `StockMovements.js` (+`stockKindProblem`), `StockRegisterModel.js` (KINDS, label "Opening stock entered"), `FailureCause.js` (`invalid-stock-kind` = app bug). DORMANT: no client sends `stockKind` until F4b (AddProductPlan + dialog question). Deploy server first, never roll back after F4b. Tests `functions/test/openingKind.test.js` (31), two `F4a:` e2e cases, QML twins. Design `specs/2026-12-08-p1-f4a-opening-kind-design.md`.

## Reopen planner (RV2, 2027-01-01, pure, dormant)
- `qml/helper/ReopenPlan.js`: `build(input)` -> `{ ok, ops, orderAfter, txDocs, notRestocked, legacyMoney, predicted }` | `{ ok: false, reason }`; `reflect(results)` reads the server's answer. Design section 7 (7.6 = RV3 notes). Nothing imports it (guard RV-18).
- Return-row money = negated ledger sums per product (Skill 223), NOT a recompute of the lines. Do not "simplify" it back.
- Return rows take channel and staff from the newest sale row, not the order (H-9, H-10). The same holds for return and
  `price_adjust` rows in `AdjustPlan` and for `recordReturn` (CH-1 to CH-4). New sale rows take the order.
- Return money comes from what was booked (`OrderMath.bookedUnits` / `returnMoney`, BK-1 to BK-9, MX-1, MX-2, RM-1): an
  equal share of the product's booked balance, tax split by each unit's own rate, newest units first. Never keep price or
  discount per lot: a discount row covers the units of one save unevenly. Do not price a return from the order line unless
  the ledger does not hold the units. Channel and staff come from the newest units still held (CH-5, H-11).
- Every sale row is booked GROSS; the discount of added units (a new line too) is its own `price_adjust` row (DX-1 to DX-3).
  After any saved edit the product's ledger net equals the line net and `refundAmount` equals the ledger total before minus
  after (BK-9 asserts both).
- Shares `AdjustPlan.readResults`, `_stampedCategory`, `_writeBudget`, `_hasBraces`, and `StockMovements.visibleLength`. A change there changes reopen too.

## Reopen order operation (RV1, 2026-12-30, server only, dormant)
- `recordOperation` accepts `reopenOrder` (`checkReopenOrder` in `operationLogic.js`): one order update `completed` -> `pending`/`processing` (same `completionEpoch` and `adjustments[]`, no line consumption), `return` rows (`reason: "reopened"`, typed reason in `note`, 3+ visible characters) reversing exactly the units per product, stock and batches only up and never above the order's units (repair batches also per product); every stock credit names `sales_return` movements. Gate `adjustOrders`.
- Nothing in `qml/` sends it until RV3 (test RV-18 guards that; replace it with a wiring guard then). `DataModel._reverseCompletedOrder` is still the live path.

## Stock removal operation (P1 S2e-2a, 2026-12-31)
- `removeStock`: one product decrease with exactly one of `loss`, `theft`, `destroyed`, `write_off`, `free_sample`, `gift`, FIFO batch decreases, one `stock_removed` feed row. Owner and admin only.
- Those six kinds are refused without `manageInventory` on every write path except `adjustOrder` (damaged-return `write_off`). Design: `docs/superpowers/specs/2026-12-31-p1-s2e2-stock-removal-design.md`, Skill 220.

## Recording stock removals (P1 S2e-2, 2026-12-31)
- Flow: `RemoveStockDialog` -> `InventoryStore.removeStock` (online only) -> `RemoveStockPlan.build` -> one `recordOperation` `removeStock` -> `_applyRemoval`. No money-ledger row is written; history is the stock movement and the feed row.
- F2: `InventoryStore.deleteRefusal` is the one check for "may this product be deleted"; `DataModel.onDeleteProduct` and `Main.qml` both call it.
- A queued removal holds its product like a queued restock: pickers ask `InventoryStore.hasQueuedStockChange`, completion and completed-order edit ask `hasQueuedRemoval`. Skill 222.
- Edit Product writes the stock box only through `_showStock` and saves through `_stockToSave`, so a count that moved while the form was open is never written back. Skill 226.
- A removal's reason goes on the movement row only, never in the feed row: every member reads `activity_log` and `audit_log`. Skill 227.

## Staff profile link (RA2c, 2027-01-01)
- One rule, `functions/lib/staffLinkRule.js`: a write may not put a login on a profile that holds another, or that another profile holds. Applied by `recordMutation` (answers 409 conflict), `recordOperation` (`staff-link-taken`), the import batch (refused outright) and `provisionMember`. Any new writer of `staff.appUid` must use it.
- `recordOperation` type `staffLink` (gate `manageStaff`): one or two staff updates changing only `appUid`. The phone's Change uses it (`StaffStore.relinkAppUid`).
- `provisionMember` takes `staffId` (required for role `staff`) and stamps it in the member's transaction, also on the "unchanged" repeat. This settles the S2f-7 `appUid` caveat above. The phone mirrors it with `StaffStore.adoptAppUid` and writes nothing itself.
- Outbox: `_loginKeys` orders staff writes per login; each key once per item (Skill 224).
- A write that depends on a queued staff write waits for it: `Gateway.whenSaved` in `updateMemberRole` (role staff), Invite and Add Staff (Skill 225). Refused links re-read through `StaffStore._rereadRoster`.
- Open: KNOWN-ISSUES 331-337 (331, 335 and 336 belong to RA3).
