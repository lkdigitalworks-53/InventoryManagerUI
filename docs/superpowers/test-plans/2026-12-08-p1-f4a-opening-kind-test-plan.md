# Test plan: P1 F4a, ledger kind `opening` (server, register read model, client mirror; dormant)

Branch `feat/2026-12-08-p1-f4a-opening-kind-server`. Design: `specs/2026-12-08-p1-f4a-opening-kind-design.md` (D-F4-1..9).
Honesty note: server logic, the Node-run client helper tests, the guard scripts and the hand mutants were RUN here. QML tests and the two emulator e2e cases were written but NOT run (no Qt, no emulator in the sandbox); CI is their first run. Nothing in the app sends `stockKind` yet, so there is almost nothing to see on a phone (device section says so).

## 1. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `functions/test/openingKind.test.js` (new) | 31 | RUN 31/31 | OK-01 kind table, order, direction, lists; OK-02..04 `checkStockKind` (carry, 23 bad values x 7 shapes, shapes that drop it); OK-05..08 `deriveForMutation` (opening row, receipt default, unchecked string never becomes opening, no stock, negative stock degrades to adjustment, update/delete ignore); OK-09 `validateMutationRequest`; OK-10 explicit `movements` and `kindHint` refuse `opening`; OK-11..14 `recordMutation` apply (row fields, replay writes nothing, stock 0 no row, update stays adjustment); OK-15..16 batch (per-item kinds, one bad kind refuses all); OK-17..21 `addProduct`/other operations (opening row inside the same transaction, regression receipt, bad kind 400 with opIndex, update op never labels opening, restock cannot post opening); OK-22 real handler hands `stockKind` to `applyMutation`; OK-23..26 register (before period inside Opening balance, inside period own line, corrupt opening row skipped, end to end on the real writer); OK-27..30 client parity (kinds+order, server-only, stock kinds, hint kinds, `stockKindProblem` vs server on a table, register model kinds + labels + line order); OK-31 monkey 6000 draws vs a plain oracle |
| `functions/test/movementLogic.test.js`, `kindHint.test.js`, `stockMovementsParity.test.js`, `index.handlers.stockRegister.test.js` | edited | RUN | eleven kinds; `opening` refused as movement and hint; SM-10 monkey 4000 -> 6000 draws |
| `tests/tst_StockMovements.qml` | +2 functions, 2 edited | CI | the same constants, server-only refusal, `stockKindProblem` in the Qt engine |
| `tests/tst_StockRegisterModel.qml` | +1 function | CI | opening line first with its label, eleven kinds |

**Hand mutants (18, 18 killed):** `stockKind` truthy instead of `=== "opening"`, empty server-only list, extra stock kind, type check without the allow-list, shape guard removed, direction flipped, hint filter without the server-only clause, create-only guard removed, and removal of `stockKind` at each of the plumbing sites (gateway validate, gateway apply, batch validate, batch apply, operation apply, `index.js`), client movement refusal, client stock kinds, register label, register order.

## 2. Regression tests
Whole functions suite RUN 2856/2856; scripts suite RUN 1257/1257. The existing C-2 guard (every server code classified) forced `invalid-stock-kind` into `FailureCause.js`. Existing add-product, restock, import and register tests pass unchanged except the kind count (10 -> 11) and the SM-10 draw count.

## 3. E2E (emulator, CI only)
`test/e2e/recordOperation.e2e.test.js` +2: (a) a create with `stockKind: "opening"` writes the product and ONE `opening` ledger row (derived, no reason), a create without a kind writes a `receipt`; (b) `stockKind: "gift"` is 400 `invalid-stock-kind` with no product and no audit row; `recordDelta` with an explicit `opening` movement is 400 `invalid-movement-kind`; with `kindHint: "opening"` is 400 `invalid-kind-hint`; stock untouched.

## 4. Rules
None changed (`stock_movements` is server-written only; no rule lists kinds).

## On-device test plan (Taher)
Prerequisite: deploy functions (`recordMutation`, `recordMutationsBatch`, `recordOperation`, `getStockRegister`) and install this branch's CI build (register page labels). The app sends no `stockKind` yet, so the device checks below are REGRESSION checks that the new kind broke nothing, plus one optional manual call for the new row.
### Happy path
1. Add a product with stock 5. Expect: saved, list shows 5. Stock register (Profile): the product's Received line shows 5 (still a receipt, by design until F4b).
2. Restock +3, sell 1: register lines Received 8 and Sold 1 as before.
### Negative
3. Edit Product, lower stock with no reason: still refused (F1 unchanged).
### Edge cases
4. Optional, needs a REST client and your token: POST `/recordMutation` for a new product with `"stockKind":"opening"`, stock 4. Expect 200, then in the register page the product shows a line "Opening stock entered 4" listed ABOVE "Received". In Firestore `stock_movements/<requestId>~m0`: `kind: opening`, `derived: true`, `reason: ""`. Same call with `"stockKind":"gift"`: 400 `invalid-stock-kind`.
5. Register period that starts AFTER that product was created: its Opening balance includes the 4 and there is no Opening-entered line.
### Affected areas
Stock register page (eleven kinds now); Product history; Import (still receipt, KNOWN-ISSUES 272); Activity feed.
### Regression
Add product, restock, create/complete/edit/cancel order, delete product, photo upload, offline add (refused as before).
### Monkey
Two minutes of rapid add/restock/sell/edit-stock with airplane mode toggled: no crash; the register page opens and every product reconciles.

## 5. CI result
Head `a87278c` (PR #240): **ALL GREEN 6678/6678** (QML 3558, Functions 2856, Rules 129, E2E 135). So the QML twins and the two `F4a:` emulator cases, written blind here, passed on their first CI run.

## 6. Review fixes (2026-12-30): unique row ids, pinned CI tool
**Unit (QML, CI only):** `tests/tst_UniqueLedgerIds.qml`, random draw pinned: 3000 transaction ids in a loop are unique; the kind prefix is kept; 25 two-line sales put 50 entries and 50 outbox items; 200 feed ids are unique.
**Unit (Node):** `.github/scripts/__tests__/ciToolPin.test.js`: both installs pinned and equal; bare, `latest`, range and major-only forms are caught; comments ignored.
**E2E / Rules:** no new cases. The existing jobs must produce a report again.
**Not covered:** two devices drawing the same millisecond, sequence and random number (about one in a million).

### On device (only when a build is asked for)
- Happy: complete an order with 5 lines; the transaction list and the server both hold 5 sale rows.
- Negative: complete it offline, then reconnect; still 5, none doubled.
- Edge: import 200+ products with stock; the count of server rows equals the count of products; the feed shows no missing row among the newest 50.
- Multiple: complete three orders quickly; restart the app and complete another; all rows present.
- Regression: restock, price change and payment rows still appear.
- Monkey: tap Complete repeatedly and switch network on and off; no missing or doubled row.

Result of CI for these fixes: see the PR summary comment.
2026-12-30, head `8fdfc7d`: ✅ **All CI checks passed** — 6736/6736 tests passed
