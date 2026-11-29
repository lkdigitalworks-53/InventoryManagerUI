# Test plan: RA1a, one role table, manager restock, unlinked-staff guard rails

Branch `feat/2026-11-29-role-access-audit`. Design `specs/2026-11-29-role-access-audit-design.md`; plan `plans/2026-11-30-ra1a-role-policy-staff-link.md`. Standard format (Skill 49).
Honesty note: Node tests RUN in the sandbox against the real `RolePolicy.js`, `StaffScope.js`, the real `trySubmit` body of New Order, and the real text of the QML files and `firestore.rules` / `functions/index.js` for the parity cases. The QML twin, the qt-qml linter and everything a person sees: CI and device only (no Qt in the sandbox, by owner rule). Nothing was built or run as an app. No server, rules or deploy change.

## 1. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `functions/test/rolePolicy.test.js` (new) | 27 | RUN | RP-01 matrix 4 roles x 15 capabilities, hand-written; RP-02 exact capability set; RP-03 manager restock yes / manage no; RP-04 owner has all; RP-05 staff has only `approvePending`; RP-06 privilege chain staff < manager < admin < owner; RP-07 empty / unknown / wrong-case / `constructor` / `__proto__` roles get nothing; RP-08 non-string role or capability; RP-09 unknown and prototype capability names; RP-10 table not mutated; RP-11 table sanity; RP-12 monkey 20 000 seeded pairs; RP-23..25 `unlinkedStaff`, notice text, `ownOrders` with no link |
| `tests/tst_RolePolicy.qml` (new) | 11 | CI | the same matrix, edge, monkey (5 000) and `unlinkedStaff` in the QML engine |

## 2. Functional tests (real code)
- RP-26 / RP-27: the real `trySubmit` of `NewOrderDialog` runs with `AuthStore.staffUnlinked` on and off: on, the notice comes first and `orderCreated` is never called; off, only the ordinary checks speak.
- Existing New Order suites (`orderMoneyFields` M-1..16, `orderPriceCap` P-1..16, 43 cases) still pass with the new `AuthStore` / `StaffScope` symbols in their rigs.

## 3. Rules and regression (parity pins)
- RP-13: `viewRegister` equals `REGISTER_ROLES` (server), `StockRegisterModel.REGISTER_ROLES` (QML) and `isLedgerReader` (parsed from `firestore.rules`).
- RP-14: the gateway's `isOwnerOrAdmin` (parsed from `functions/index.js`) equals `manageStaff`, `inviteMembers` and `manageInventory` for every role.
- RP-15: `PhotoCleanup.canManagePhotos` equals `manageInventory`.
- RP-16..22: AuthStore flag -> capability map exact (13 flags); no role literal left in AuthStore except `isStaffRole`; no `_hasAnyRole` in DataModel; the ten gates map to the approved capability with their message; restock gated in dialog, card button and DataModel; name-match gone; unlinked notice bound.
- Updated pins: `restockDialogConfirm` CF-*, `restockR5a` (rig symbol and message).
- Behaviour change worth knowing: an EMPTY or unknown role now gets no financial, supplier or product-detail rights (was: everything except exactly "staff"). It only matters in the instant between sign-in and the profile answer.

## 4. E2E
None added: no document shape, rule or endpoint changed. Existing e2e suites are the regression. RA2/RA4 add the emulator cross-actor cases.

## 5. Evidence
- Functions suite RUN: before 2472/2472 on `main` @ `ab6b944` (glob `test/*.test.js`); after 2499/2499 (+27). Scripts suite 1199/1199 (skills index regenerated, 195 skills).
- Hand mutants: 11 of 11 killed (restock narrowed; staff gains deleteOrders; `hasOwnProperty` guard dropped; string guard dropped; AuthStore flag back to `role !== "staff"` (first attempt used a wrong anchor and was redone); DataModel restock gate widened; dialog back to `canManageInventory`; name-match restored; unlinked refusal removed; `unlinkedStaff` true for owner; card button back to `canManage`). The mutated tree was a copy restored after each run.
- NOT run: QML twin, qt-qml-review linter, any device. Read from code only: the Orders notice layout, its colours, the Restock button for a manager.

## 6. On device (owner). Three real accounts: owner, manager, staff (staff created in the console until RA3 turns provisioning on)
Happy path
1. Manager, Stock tab: **Restock** shows on every product card; **delete** icon does not. Tap Restock, restock 5 units: toast "Restocked +5 units", stock rises.
2. Owner and admin: Restock and delete both show; both work.
3. Staff with a linked profile: Orders shows only their orders; **no** notice card. New order books and the order appears in their list.
Negative
4. Staff, Stock tab: no Restock, no delete, no product detail opens.
5. Staff with NO linked profile: Orders shows the amber card "Your login is not linked to a staff profile yet...", list empty. Tap the + button, fill a valid order, Place order: the same sentence is shown as the error and nothing is created (check Activity and Orders as the owner).
6. Link that staff in the console (set `appUid` on their staff doc), pull to refresh: the card disappears, the order can be placed.
Edge
7. Owner or admin with no staff profile and a display name equal to a staff member's name: New Order starts on "Sold by (none)", not on the namesake.
8. Manager, Restock dialog opened, role changed to staff by the owner on another phone: after the next resume, Confirm is refused with "Only owner, admin or manager can restock products" (or the screen closes).
9. Sign out and in as the next account on the same phone: no Restock button from the previous role, no notice carried over.
Multiple scenarios
10. Same product restocked by owner and manager one after the other: two batches, both visible in the stock register; totals add up.
11. Staff A unlinked, staff B linked on two phones: A sees the card, B sees orders; A's attempt to sell changes nothing for B.
Monkey
12. Manager: tap Restock, Back, Restock, change quantity fast, Confirm twice: one restock. Rotate the phone while the sheet is open.
13. Staff unlinked: open and close New Order 20 times, switch tabs while the card shows, background and resume the app: card stays correct, no crash, no order created.
