# Test plan: return and price rows follow the sale's channel and staff (KNOWN-ISSUES 330)

## Change
Editing channel or staff on a completed order does not move its `sale` rows. Return and `price_adjust` rows written later now
copy channel and staff from the product's newest sale row (no sale row: from the order). New units still use the order.

## Automated
| Level | Where | Covers |
|---|---|---|
| Unit | `functions/test/adjustPlan.test.js` CH-1, CH-3; `tst_AdjustPlan.qml`; `tst_TransactionStore_categoryStamp.qml` | happy path; no sale row; blank channel; several sale rows; another order's sale |
| Functional | CH-2 (net zero per channel and staff), CH-4 (old reopen path) | every unit returned after the edit |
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

### Regression
9. Without any channel edit: return, price change, discount change, exchange -> totals as before.
