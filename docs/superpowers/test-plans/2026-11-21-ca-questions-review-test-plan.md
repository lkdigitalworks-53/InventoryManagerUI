# Test plan: CA-QUESTIONS review and Indian tax rules map (docs only)

Branch `docs/2026-11-21-ca-questions-review` (PR #211). Standard format (Skill 49). Written 2026-11-21, rewritten
2026-11-30 after the second review.

**Honesty note:** no code changed, so no new automated test exists and none could fail for this change. What can be
tested: the documents are complete and consistent, the existing guard suites still pass, and the statements the
documents make about the app can be confirmed on a phone (below). Coverage of the findings by code reading only:
nothing here was seen on a device.

## 1. Unit tests
None added (no code). Document structure check, run in the sandbox 2026-11-30: 25 `### CA-n` blocks; every one has
an answer, a verdict, a confidence and a "real CA still needed" line (CA-18 and CA-19 gained their verdict line);
0 `_(blank)_`; every `[S#]` used is defined in section 9 and every defined one is used; F ids 1 to 18.

## 2. Functional tests
None (no behaviour changed).

## 3. Rules tests
Unchanged (no `firestore.rules`, storage rules or index change).

## 4. E2E tests
Unchanged.

## 5. Regression tests
Run in the sandbox 2026-12-02 on the branch rebased onto `main` @ `3c18f0e`: functions suite 2598/2598; `.github`
scripts suite 1254/1254; `node .github/scripts/skills-index.js --check` current (201 skills). QML, rules and emulator
E2E suites run in CI only; see the PR checks.

## 6. Doc-to-code checks (read in the code)
| Statement in the docs | Where checked |
|---|---|
| Ledger kinds; five kinds need a reason of 3 visible characters; server stamps cost on six kinds | `functions/lib/movementLogic.js` |
| Delete and form edit derive `adjustment` with no reason and no value | `movementLogic.js` `deriveForMutation` |
| Edit Product reason does not reach the ledger | `InventoryStore.updateProduct`, `Gateway.recordEdit`, `deriveForMutation` |
| Damaged return: no stock credit, no ledger row | `DataModel.qml` `_tryAdjustOrder` |
| Tax added on top of discounted price, one rate per line, 0 to 100 | `OrdersStore.computeOrderTotals`, `AddProductFlow.js` |
| No GST status, HSN or tax-inclusive field | search of `qml/`, `src/`, `functions/lib/` |
| Export writes "Tax Collected" for every order | `XlsxService::writeOrders`, `Main.qml` `_exportOrders` |
| Ledger write blocked, read limited to owner, admin, manager | `firestore.rules` |

## 7. On-device checks (Taher). Optional: they confirm the findings before any fix is designed
Use a test workspace. A "ledger row" is the newest document in `stock_movements` in the Firebase console.

### Happy path (the app as it is)
1. **KI 216:** Edit a product, change stock from 10 to 8, type reason "recount shelf", save. Expected today: the product
   history shows the reason; the new ledger row is `adjustment`, qty -2, `reason` empty.
2. **KI 218:** As a vendor who is not GST registered, mark a product taxable at 18 and place an order. Expected today:
   the app allows it and adds tax.
3. **KI 219:** Selling price 100 (as an MRP), taxable 18, quantity 1. Expected today: order total 118.
4. **KI 217:** Leave one order pending with tax, export orders, open the sheet. Expected today: "Tax Collected" is filled
   for the pending order.

### Negative
5. As staff, open Profile: the stock register is refused or absent (owner, admin, manager only).
6. Enter tax 101: refused with "Enter a valid tax %".
7. Try to delete a completed order: refused with the "reopen it first" message.

### Edge cases
8. **KI 210:** Delete a product that has stock 5. Expected today: allowed after confirming; ledger row `adjustment` -5,
   no reason, no value.
9. **KI 210:** Complete an order, then return one unit as damaged. Expected today: stock unchanged, no new ledger row.
10. **KI 220:** Lower the price of a completed order. Expected today: tax and total fall; no credit-note message.
11. Edit a product's stock upward with an empty reason. Expected today: `adjustment` +n, no reason.

### Multiple scenarios
12. Repeat 1 offline, then reconnect: one ledger row, reason still empty.
13. Repeat 3 with a percentage discount: tax is on the discounted amount, still on top.
14. After S2e-2 or F15 is built, replay 1 to 4 and 8 to 10; each expected result changes as written in the matching
    CA answer.

### Monkey
15. On a test product, tap Save repeatedly while changing stock up and down for a minute; every ledger row's quantity
    must sum to the stock change, and none may carry a reason (today).

## 8. Review steps (documents)
16. Read `TAX-RULES-APPLICABILITY.md`; pick any row you doubt and open its source in `CA-QUESTIONS.md` section 9.
17. Send the ten points of `CA-QUESTIONS.md` section 6 to a CA.
18. Decided 2026-12-01: F1 (T8, settled T12), F14 declined (T9; Taxable-switch note approved), F15 per product (T10), F3 approved (T11). Decide F2.
