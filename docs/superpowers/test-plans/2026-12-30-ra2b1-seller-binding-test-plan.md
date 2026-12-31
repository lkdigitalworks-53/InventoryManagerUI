# RA2b-1 test plan: seller binding, completed-order guard (2026-12-30)

Branch `feat/2026-12-08-ra2b-seller-binding`. Design: role-access-audit design, section "RA2b-1 design". Standard format (Skill 49).

## 1. What is covered, by layer

**Unit (Node, run):** `functions/test/rolePolicy.sellerBinding.test.js` RB-01..14 (which roles are bound follows the table; profile lookup predicate; own-seller id; order create/update/delete rules; sale rows; operation shapes; delta entities; log reason names; 40000-case seeded oracle). `serverRolePolicy.test.js` (parity with the phone's table, import batch without product exemption). `rolePolicy.test.js` (AuthStore flags including `canAdjustOrders`, DataModel gates). `completedOrderViewOnly.test.js` VO-01..05 (real `viewOnly`, title and primary-button expressions; no lock on a view-only open; `_save` guard; DataModel gate before any writer).

**Functional / handler (Node, run; real validators and `deriveContext`, apply step counted):** `index.handlers.sellerBinding.test.js` SB-01..16 (own vs colleague's order, completed guard, create only through `createOrder`, unlinked and double-linked logins, failed profile read is a retryable 500, sale rows only in a completion, other roles untouched, delta entities, 400-case monkey, source guard on the two read sites).

**Wiring (Node, run):** `.github/scripts/__tests__/importExportRole*.test.js` (manager: orders import yes, products import no; role dropping mid-import).

**QML (CI only):** `tst_AuthStore.qml` (`canImportProducts`, `mayImportProducts`, `canAdjustOrders` grids); `tst_DataModel_deleteGuards.qml` (staff refused on a completed order: details, reopen, no status, unchanged; pending still editable; manager still corrects).

**Rules:** no change.

**E2E (emulator, CI only):** `test/e2e/recordOperation.e2e.test.js`, the `RA2b-1:` cases (own edit and completion succeed; colleague's, completed, reassigned, plain-update completion refused; unlinked and double-linked; delta on an order; own create only through `createOrder`; no sale row outside a completion).

**Regression:** the real staff completion shape, createOrder, manager restock, AO1/AO3b adjust (handler grids).

## 2. How to test on a device
Deploy the functions first. Prerequisites: owner login; a staff and a manager login made by hand in the console (`provisioningAvailable` is still false) with a `members/{uid}` doc of that role; for staff, link a staff profile (Team members, Staff profile links).

Happy path
1. Staff: new order, approve it. Expected: completed, stock falls.
2. Staff: edit own PENDING order (phone number), Save. Expected: saved.
3. Staff: open own COMPLETED order. Expected: title "Order #...", note "This order is completed. Ask a manager to change it.", fields greyed, no Save, Close works.
4. Manager: open the same order. Expected: editable as before; change the phone, Save.
5. Manager: Inventory shows Export and no Import; Orders shows both. Import an orders file. Expected: works.
6. Owner and admin: products Import still works.

Negative
7. Staff with NO linked profile: New Order. Expected: refused on the phone with the unlinked notice.
8. Link one login to two profiles (console). Staff approves an order. Expected: refused, nothing sold. Unlink one in Team members: works.
9. (REST tool, staff token) `recordMutation` update of a colleague's order; of a completed order; create of an order; create of a sale row. Expected: 403 `role-not-allowed`, nothing written.
10. (REST tool, any token) `recordDelta` on `order`. Expected: 403.

Edge
11. Staff opens a PENDING order; manager completes it; staff then taps Save. Expected: the sheet shows "completed, ask a manager", is not stuck busy, nothing changes.
12. Staff has a completed order open. Manager opens the same order. Expected: no "being edited by" message.
13. Owner changes a manager to staff while that person has the import sheet open. Expected: sheet closes.
14. Staff offline: approve own order, reconnect. Expected: syncs, no parked write.

Multiple scenarios
15. Two staff, each with own orders, sell at the same time. Expected: both succeed.
16. Turn auto-approve on; staff creates an order. Expected: completes.

Monkey
17. As staff, for two minutes: open and close pending and completed orders fast, double-tap Approve, rotate, background and resume. Expected: no 403 toast, no parked write, no stuck spinner.

Affected areas to check: Orders list and detail, New Order, Approve, Inventory header (Import), Import sheet, Edit order as manager (items change goes to the confirm sheet as before).

## 3. Known gaps (KNOWN-ISSUES 255, 256, 259, 261, 262, 297, 298)

## 4. Evidence
Sandbox: functions 2928/2928, `.github/scripts` 1263/1263. QML and emulator cases: CI. App not built or run (owner rule).

## 5. CI
PR #247, run 2 (2026-12-30): QML Tests, Functions Tests, Firestore + Storage Rules Tests and E2E Tests all passed. E2E: 71 QML cases, then 58 + 7 + 3 Node cases, 0 failed; the RA2b-1 emulator cases ran. Run 1 failed on one old E2E conflict test that used staff to edit another seller's order. On-device steps: not run.

## 3. Added by the PR #247 review (KNOWN-ISSUES 300, 301)
**Handler (Node, run):** SB-17 clamp as a raise (staff 403, the clamp of 0 passes, owner may); SB-18 non-number bounds 400 for every role; SB-19 only the two quantity fields, every role; SB-20 the same inside a completion; SB-21 batch quantity shape, `orderId` inside the doc. `serverRolePolicy.test.js` SRP-28 oracle now covers delta fields and clamps.
**QML (CI only):** `tst_DataModel_completeOrderAtomic.qml` role and membership refusal (awaiting and queued): not re-sent, no "out of stock" write, shown sale undone, one toast.
**E2E (emulator, CI only):** staff raising clamp, text bound and price delta change nothing; clamped sale still lands.
**Device:** 13. Staff approves an order with the phone offline; before reconnecting, unlink that login in Team members; reconnect. Expected: one toast "not completed ... not allowed", the order is NOT "out of stock", stock unchanged. 14. Sell, return, restock and import an orders file as owner and manager: no new "server cannot accept" or "role" messages.
