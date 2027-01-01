# Test plan: S2e-2 second review fixes (2027-01-01)

Branch `fix/2027-01-01-s2e2-review-fixes`. Fixes for code already merged by PR #250. Format: Skill 49.
No server change, no rule change: nothing to deploy beyond the app build.

## Unit tests
| Cases | What | Runs |
|---|---|---|
| ES-1..6 (`functions/test/removeStockReview.test.js`) | `_stockToSave`: nothing moved, untouched box after a removal or restock, changed box after a move is refused, deleted product, 2000-round monkey | Node, run |
| SR-1..3 | `DescribeItem` removal row: quantity and name, no batches, long name, junk input | Node, run |
| `tst_DescribeItem.test_removeStock_label_...` | same label in the QML engine | CI |
| DM-1 | delete refusal names both routes to zero stock | Node, run |
| RO-1 | `openFor` clears a stale busy flag | Node, run |

## Regression tests
| Cases | Pins |
|---|---|
| ES-2, ES-7 | a save after a landed removal put the removed units back |
| SR-1 | stuck row read "Stock removal - BAT-..." |
| `tst_DataModel_deleteGuards` (existing) | delete still refused with `stockNotZeroMessage` |
| full `functions` and CI script suites | nothing else moved |

## E2E, functional, rules
Functional: ES-7, ES-8 run the real `_submit` body over fake stores. E2E: no new case; the emulator suite (CI) covers the removal itself.
The dialog needs Felgo and cannot load in CI, so the edit form has no on-screen automated test. Rules: no rule change.

## On-device test plan
Setup: product "Tomato", stock 10. Owner. Network throttle tool (or very weak signal).

### Happy path
1. Open Tomato, Edit, change the name only, Save: stock stays 10.
2. Edit, lower stock to 9 with a reason, Save: stock 9.

### Negative
3. Delete a product with stock: the new message ("Use Remove stock for a real loss, or Edit to fix a wrong count"), no confirm box.
4. On a slow network Remove 3 (toast "Sent..."). Reopen Tomato, view. Wait for the Activity row. Tap Edit: the box shows the new count.
5. Same, but tap Edit and change stock BEFORE the removal confirms, then Save after it confirms: "Stock changed to N while this was open", box shows N, nothing saved. Save again: saved.

### Edge cases
6. As 5 but change only the name: saved, stock stays at the new count, register shows no adjustment.
7. Same as 6 with a restock instead of a removal: restocked units are kept.
8. Remove all units while nothing else changes: delete then works.

### Multiple scenarios and monkey
9. Start a removal on a very slow link, then open Settings, stuck/pending changes (if it parks): row reads "3 x Tomato".
10. Tap Edit/Cancel/Save repeatedly while a removal confirms: final stock equals 10 minus removed, never higher.
11. Tap Remove, switch workspace at once, come back, tap Remove stock again: sheet opens without a stuck overlay.

### Affected areas
| File | Automated | On device |
|---|---|---|
| `EditProductDialog.qml` | ES-1..9 (function bodies) | 1-2, 4-7, 10 |
| `DescribeItem.js` | SR-1..3, QML case | 9 |
| `InventoryStore.qml` (message) | DM-1, delete guards | 3 |
| `RemoveStockDialog.qml` | RO-1, RD-1..5 | 11 |

### Regression (by hand)
If a removed quantity ever comes back after editing the product, fix E came back.
