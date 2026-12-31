# Test plan: RA2b-2, server checks on write shapes

Change: staff change stock only by completing a sale, the server checks what that completion contains, supplier writes need a role, and the phone books each line's own amounts.

Before testing: `firebase deploy --only functions`, then install a new app build.

## Automated coverage

| Layer | Covers | Where |
|---|---|---|
| Unit | role table: supplier capability, stock only inside a completion | `functions/test/serverRolePolicy.test.js`, `rolePolicy.sellerBinding.test.js` |
| Contract and monkey | real phone builders against the server check; 600 seeded honest sales; 50 tampers; repair-batch id; reopened order keeps its history | `functions/test/completionCheck.test.js` |
| Functional (handlers) | every write endpoint per role; check runs for staff completions only | `functions/test/index.handlers*.test.js` |
| E2E (emulator, CI) | honest staff sale applied; clamp and tamper refused | `test/e2e/recordOperation.e2e.test.js`, `tst_SupplierStoreE2E.qml` |
| Rules | unchanged (no rules edit) | CI |
| QML | unchanged tests run in CI; no new QML test (one-line lookup change, covered by the contract test) | CI |

## On device

Use two logins: owner, and staff linked to a profile. Have one product with two deliveries at different costs.

| # | Who | Do | Expect |
|---|---|---|---|
| 1 | staff | Sell 1 unit, approve | Completed, stock down by 1 |
| 2 | staff | Sell more than the older delivery holds | Completed; both deliveries used |
| 3 | staff | Sell with percent discount and tax | Completed; totals as shown before approving |
| 4 | staff | Same product on two lines with different discounts | Completed; each sale row has its own amounts |
| 5 | staff | Three products in one order | Completed |
| 6 | staff | Free item (price 0) | Completed |
| 7 | staff | Approve offline, then reconnect | Syncs; stays completed |
| 8 | staff + owner | Owner sells the last units first, staff approves offline then reconnects | Staff sees the stock message, not "not allowed" |
| 9 | owner | Turn auto-approve on; staff creates an order | Completed |
| 10 | staff | Bulk "Approve all" | All own orders complete |
| 11 | staff | Order whose stock exceeds the deliveries recorded (imported or edited stock) | Completed |
| 12 | manager | Restock with a new supplier name | Supplier and batch saved |
| 13 | owner | Rename a supplier in Edit Product | Saved |
| 14 | staff | Double-tap Approve | One sale, one stock change |
| 15 | staff | Kill the app during approval, reopen | One sale, no duplicate |
| 16 | owner then staff | Complete an order, owner returns one unit (edit), owner reopens it, staff approves again | Completed; earlier return still in the order history |
| 17 | staff | Order with a sales channel, dated yesterday | Completed; report counts it yesterday, under that channel |
| 18 | staff | Order made before this build (still pending), approve | Completed |

A "your account is not allowed to complete it" message in steps 1-11 or 14-18 is a failure. Note the order id and check the `role refused` log line: its `needs` value names the rule.

## Known gaps

KNOWN-ISSUES 302, 310, 311, 313, 314.

## Evidence

`cd functions && npm test`: 2998/2998 (`completionCheck.js` 100% lines and branches). `node --test .github/scripts/__tests__/*.test.js`: 1264/1264. QML, rules and emulator E2E run in CI only.
