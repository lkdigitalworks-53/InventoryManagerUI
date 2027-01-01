# P1 S2e-2 test plan: recording loss, theft, destroyed, write-off, free sample and gift (2026-12-31)

Branch `feat/2026-12-31-p1-s2e2a-remove-stock-server-op`, PR #250. Design: `../specs/2026-12-31-p1-s2e2-stock-removal-design.md`. Standard format (Skill 49).

## 1. Automated coverage
| Layer | Cases | Runs |
|---|---|---|
| Unit, server | `operationLogic.removeStock.test.js` RS-01..09: kinds, fractions, every refused shape, reason rule, feed row | Node |
| Functional, server | RS-10..15: apply, replay, zero writes on shortage/missing doc, another product's batch, server cost | Node |
| Roles / rules | RS-18..20, `serverRolePolicy` SRP-17 | Node |
| Unit, phone | `removeStockPlan.test.js` RP-01..12, `tst_RemoveStockPlan.qml` | Node, CI |
| Contract | RP-07/08: the phone's plan is accepted by the real server code and read back | Node |
| Store wiring | `removeStockWire.test.js` RW-1..7: in time, late, replay, rejected, refusals, F2 | Node |
| Screen | `removeStockDialogConfirm.test.js` RD-1..5: real `_confirm` body, entry-point pins | Node |
| Regression | RS-16 register columns balance; delete-guard and parked-write QML tests; form-list and popup guards | Node, CI |
| Monkey | RS-17 (1500 server ops), RP-11 (1000 phone plans) | Node |
| Review fixes (2027-01-01) | W-6b order edit held; RW-8 failed batch load retried; RW-9 monkey (500 random outboxes) for the picker hold; RD-5 icon and colour on all three feed lists; `tst_DataModel_deleteGuards` queued removal | Node, CI |
| E2E | `recordOperation.e2e.test.js` `S2e-2a:` cases; `tst_InventoryE2E` real store removal | CI |
| Firestore/Storage rules | no rule change | n/a |

Mutants: 15 hand breaks of the server rules, all caught (script not committed). Coverage: `rolePolicy.js` 100% (see KNOWN-ISSUES 316); no uncovered branch in the new server code. QML coverage is not measured. The sheet's layout is not tested by anything automated: section 2 is the only check.

## 2. On a device (deploy functions FIRST, then build)
Setup: a product "Tomato", stock 10, cost 30. Sign in as owner.

**Happy path**
1. Stock tab, open Tomato, tap "Remove stock: lost, damaged, gift". Expected: sheet, nothing preselected.
2. Choose Destroyed, quantity 3, reason "fell off shelf", Remove. Expected: toast "Removed 3 units: Destroyed"; stock 7.
3. Activity shows "Stock removed: Tomato". Tap it: product opens.
4. Stock register for today: 3 under Destroyed, value 90, row balances.
5. Repeat once for each other kind with quantity 1. Free sample with no note: accepted.

**Negative**
6. Remove with no kind; with an empty or 2-letter reason; quantity 0, 99, 1.5 or blank: a message each time, nothing changes.
7. Airplane mode, tap the button: "Connect to the internet to remove stock", no sheet.
8. Sign in as manager, then staff: no button.
9. Delete Tomato while it has stock: "Still has stock. Use Remove stock for a real loss, or Edit...". No confirm box.

**Edge**
10. Remove all units: stock 0, button disappears, delete now works.
11. Product whose stock is higher than its batches (old data): removal succeeds.
12. Very long reason (500 characters), name with emoji: saved, feed row readable (the row does not show the reason).
13. Edit product, lower stock by 1: reason required and the "use Remove stock" hint shows; it still saves as an adjustment.

**Multiple scenarios**
14. Two phones: phone A opens the sheet (stock 7), phone B sells 6, phone A removes 3. Expected: "stock changed... Nothing was removed"; A shows the true stock.
15. Slow network (throttle): "Sent. Stock updates when the server confirms". Until then sell, restock, edit, delete and remove of that product are refused. Stock changes once.
16. Kill the app right after tapping Remove, reopen online: applied exactly once.
17. Switch workspace with the sheet open: it closes.
18. Order edit, return 1 unit as damaged, as manager: still works.

**Review fixes**
- Dashboard: the recent-activity card for a removal has the warning icon and warm colour.
- Slow network, removal still pending: New Order and Edit Order pickers hide the product ("1 product hidden while it syncs"); saving an item change on a completed order that holds it says a removal is still syncing.
- Start the app with no network, reconnect, open Tomato and tap Remove stock at once: "Stock batches are still loading"; tap again a few seconds later: the sheet opens without leaving the app.

**Monkey**
19. Tap Remove repeatedly; rotate; press Back during the busy overlay; toggle airplane mode mid-send. Expected: one removal at most, no stuck overlay, register balances.

## 3. Known gaps
KNOWN-ISSUES 315-318, 320-323.
