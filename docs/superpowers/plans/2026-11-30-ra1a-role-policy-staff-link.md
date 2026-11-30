# RA1a plan: one role table, manager restock, staff-link guard rails

> Executed in the same session it was written (owner asked for design and build in one turn). Design: `specs/2026-11-29-role-access-audit-design.md` (v2). Branch `feat/2026-11-29-role-access-audit`.

**Goal:** every role gate reads one table; managers can restock; a staff login with no staff profile sees why instead of an empty list and cannot sell; the name-match guess is gone.
**Out of scope (RA1b):** the invite/add dialog that picks or creates the staff profile (Q-RA-5 A3), a "Link to profile" action, the provisioning-unavailable wording. Server enforcement (RA2). Logins and workspaces (RA3).

## Files
| File | Change |
|---|---|
| `qml/helper/RolePolicy.js` (new) | `TABLE`, `can(role, capability)`, `capabilities()`; fail closed |
| `qml/helper/StaffScope.js` | `unlinkedStaff(role, staffId)`, `UNLINKED_NOTICE` |
| `qml/model/AuthStore.qml` | every `can*` flag reads the table; new `canRestock`, `staffUnlinked` |
| `qml/model/DataModel.qml` | `_hasAnyRole([...])` x10 -> `_can("capability")`; restock message names the manager |
| `qml/pages/RestockDialog.qml`, `InventoryPage.qml`, `Main.qml` | restock button, dialog check and binding use `canRestock` |
| `qml/pages/NewOrderDialog.qml` | name-match deleted; unlinked staff refused with the notice |
| `qml/pages/OrdersPage.qml` + `Main.qml` | unlinked notice card |
| Tests | `functions/test/rolePolicy.test.js` (27), `tests/tst_RolePolicy.qml`, pins updated in 4 files |

## Tasks (each ended green)
- [x] 1. RolePolicy + 25 table, parity and pin cases; QML twin.
- [x] 2. AuthStore and DataModel read the table (RP-16..19).
- [x] 3. Manager restock in three places (RP-20).
- [x] 4. Name-match removed, unlinked refusal + notice (RP-21..27, real `trySubmit` body run).
- [x] 5. Pins updated: `restockDialogConfirm`, `restockR5a`, `orderMoneyFields`, `orderPriceCap`.
- [x] 6. 11 hand mutants, 11 killed. Full suites green. Skill 196, index regenerated.
- [ ] 7. CI (QML twin, linter) and the device list in the test plan: owner.
