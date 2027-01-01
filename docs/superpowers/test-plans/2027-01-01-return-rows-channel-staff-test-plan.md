# Test plan: return rows follow what was booked (KNOWN-ISSUES 329 and 330)

## Change
Editing channel or staff on a completed order does not move its `sale` rows. Return and `price_adjust` rows written later now
copy channel and staff from the product's newest sale row (no sale row: from the order). New units still use the order.

KNOWN-ISSUES 329: a return's money and the shown refund are what was booked for those units, newest first; the last units
clear the whole balance. Units with no sale row are priced from the line.

## Automated
| Level | Where | Covers |
|---|---|---|
| Unit | `functions/test/adjustPlan.test.js` CH-1, CH-3; `tst_AdjustPlan.qml`; `tst_TransactionStore_categoryStamp.qml` | happy path; no sale row; blank channel; several sale rows; another order's sale |
| Functional | CH-2 (net zero per channel and staff), CH-4 (old reopen path) | every unit returned after the edit |
| Unit (329) | `adjustPlan.test.js` BK-1, BK-3, BK-8; `tst_AdjustPlan.qml` newest-first case | mixed tax rates; junk rows; rows of one save; rows with no time |
| Functional (329) | BK-2, BK-4, BK-5, BK-6, BK-7 | all returned; price cut and discount; money left by older builds; older orders; old reopen path |
| Monkey (329) | BK-9, 300 random histories | returning everything leaves under one paisa |
| Rules | none needed | no rule or server change; CH-1 runs the plan through the real server code as owner, admin, manager |
| E2E | none added | row contents only; existing suites are the regression |
| Regression | D-1 to D-3 drift guards, monkey in `adjustPlan.test.js`, full Node suite | planner still equals the store builders |
| Monkey | existing 600-edit monkey | it does not edit channel or staff; CH cases do |

## On device
Setup: owner account, two channels, two staff members. Complete an order under channel A, staff A.

### Happy path
1. Open the order, change to channel B and staff B, Save. Reopen the dialog, return 1 unit, Save. Analysis by channel and by staff: the return is under A, nothing under B.
2. Change a price on another such order -> the difference is under A.

### Negative
3. As staff, open the completed order -> view only, no change possible.

### Edge cases
4. Return every unit -> channel A and staff A net to zero.
5. Order completed with no channel, channel added later, then return -> the return stays under no channel.

### Multiple scenarios
6. Reopen the order (old path) after the channel edit -> channel A nets to zero, B shows nothing.
7. Edit channel, then add units -> the new units are under B. A later return of that product counts under B (known limit).

### Monkey
8. Switch channel and staff several times with a return between saves -> no crash, one history row per save.

### Affected areas
Analysis by channel and by staff, order History.

### Refund amounts (329)
10. Order 5 units at tax 5 %. Change the product to 18 %, add 2 units, Save. Return 2 -> refund is at 18 %. Return the rest ->
    order totals and Analysis net to zero for the product.
11. Lower the price of a completed order, Save, then return all -> refund equals the lowered amount, not the first price.
12. Change the discount, then return 1 -> refund is the discounted amount.
13. Negative: offline or History still loading -> the return is refused as before. Monkey: alternate add and return ten
    times with rate changes, then remove everything -> zero.

### Regression
9. Without any channel edit: return, price change, discount change, exchange -> totals as before.
