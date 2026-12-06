# RA2a test plan: one server role table, write gates (2026-12-03)

Branch `feat/2026-12-03-ra2a-server-role-table`. Design: role-access-audit design, section "RA2a design". Standard format (Skill 49). Server only; no QML source changed.

## 1. What is covered, by layer

**Unit (Node, RUN):** `functions/test/serverRolePolicy.test.js`, SRP-01..30.
- Parity with the phone's table: every capability, every role, same list order (SRP-01, 02); the approved matrix written by hand (SRP-03); fail closed for unknown role / capability / prototype names / non-strings (SRP-04); frozen table (SRP-05).
- `canRaiseStock` = any of restock, adjustOrders, deleteOrders (SRP-06, 07).
- `mutationCapability` by entity, action and bulk (SRP-08, 09); `raisesStock` for deltas, batch create/update/delete, numeric strings, empty string, null, junk (SRP-10..12).
- `writeDenied` matrix by role (SRP-13..16), `operationDenied` (op type first, then every op, mint skipped, junk refused, prototype op-type names are not lookups: SRP-17..20), `batchDenied` (staff refused before items are read: SRP-21..24).
- Guards on `index.js`: each of the four endpoints asks once, after the context, before the apply step; no other endpoint asks; no old role helper left (SRP-25..27).
- Monkey: 30000 seeded random writes against an independent oracle (SRP-28); 5000 hostile shapes never throw (SRP-29); every name the log can carry is a real capability (SRP-30).

**Functional / handler (Node, RUN, real validators, real `deriveContext`, apply step mocked and COUNTED):** `index.handlers.roleGates.test.js`, HG-01..16.
- recordDelta raise vs lower per role, mixed deltas, other entities (HG-01, 02). recordMutation stock_batch repair batch vs invented stock (HG-03), product and staff docs (HG-04), order delete (HG-05).
- recordOperation: addProduct (HG-06), restock (HG-07), the REAL staff completion shape passes for every role (HG-08), riders inside a completion are refused (HG-09), adjustOrder (HG-14), createOrder stays open (HG-15).
- Precedence: a malformed request is a 400 for every role before the role question (HG-10); no membership is `no-tenant-context` (HG-11).
- Batch: staff never, manager imports orders / products, never staff docs or tombstones, one bad item refuses the batch (HG-12, 13).
- Monkey: 600 seeded requests; a refusal is always 403 `role-not-allowed` with zero writes, an allowance exactly one write, never a 500 (HG-16).
- Grids: `index.handlers.ownerOnlyWrites.test.js` now runs endpoint x entity x action for staff AND manager against a hand-written table.

**Rules:** no change (`firestore.rules` untouched; `rolePolicy.test.js` RP-13/15 still pin the register and photo roles; RP-14 now pins the gateway to the server table).

**E2E (emulator, CI only, not run in the sandbox):** two new cases in `test/e2e/recordOperation.e2e.test.js` (staff cannot raise stock three ways and can still sell; staff cannot edit a product, a staff doc, delete an order or import; admin can). Seed gains an admin identity; `tst_InventoryE2E`, `tst_StaffStoreE2E`, `tst_StockBatchStoreE2E` use it as their "other user", because the staff identity they used is now correctly refused.

**Regression:** the real `CompletionPlan` shape for staff (HG-08), manager restock (R-3, HG-07), manager import (HG-12), AO1 adjustOrder (HG-14), createOrder for every role (HG-15), the cascade and photo gates (BC-H04, photos suites, unchanged and green).

## 2. Evidence
- Baseline before any change: functions 2742/2742 (after `npm ci`).
- After: **2789/2789** (+47: 30 + 16 + 1 net from rewrites).
- Hand mutants against the new module (10, each run against the unit, handler, grid and old suites): raise rule always true; bulk skips product delete; order delete unruled; raise threshold `> 1`; batch without importExport; restock op type unruled; raise measured from zero; staff docs unruled; junk op skipped; `delete` counted as raise. **10/10 killed.**
- Not run: QML tests and the emulator cases (CI), the app (owner rule).
- CI result on the pushed head: see sections 5 and 6.
- Review sweep (section 6): 30 hand mutants on `rolePolicy.js` against the unit, handler, grid and old suites, all killed after SRP-31 and SRP-32 (3 survived before); 2 reintroduced role literals each fail guard SRP-27.

## 3. How to test on a device
Server code is deployed with the functions; deploy BEFORE testing (`firebase deploy --only functions`, or let CI deploy on merge). There is no app change, so these are mostly regression steps. Prerequisites: an owner login; for the role steps, a staff and a manager login made by hand in the console (`provisioningAvailable` is still false: KNOWN-ISSUES, RA3) with a `members/{uid}` doc of that role and, for staff, a staff profile whose `appUid` is that uid.

Happy path
1. Owner: Add Product with opening stock. Expected: saved, stock shows. (addProduct operation)
2. Owner: edit that product's price. Expected: saved. (recordMutation inventory update)
3. Owner: Restock it. Expected: stock rises, ledger row. (restock operation, raises stock)
4. Owner: new order for 2 units, approve it. Expected: completed, stock falls by 2. (completeOrder)
5. Owner: Add Staff (name only). Expected: profile saved. (staff create)
6. Owner: delete a pending order. Expected: gone. (order delete)
7. Owner: import a small products file. Expected: added. (batch)
8. Staff login: create an order and approve it. Expected: completes, stock falls. (the sale path under the new rule)
9. Manager login: restock a product. Expected: works. Adjust (return) a completed order. Expected: works. Import orders. Expected: works.

Negative (need a modified client, a REST tool, or `curl` with the user's ID token; skip if you only have the app)
10. Staff token, POST `recordDelta` `{entity: inventory, deltas: {stock: 50}}`. Expected: 403 `role-not-allowed`, stock unchanged.
11. Staff token, POST `recordMutation` update of a product price. Expected: 403, price unchanged.
12. Staff token, POST `recordMutation` update of a staff doc. Expected: 403, doc unchanged.
13. Staff token, POST `recordMutationsBatch`. Expected: 403.
14. Manager token, POST `recordMutation` update of a product. Expected: 403.
Edge
15. Staff completes an order whose batches cannot cover the quantity (oversell). Expected: completes (the repair batch is created at quantity 0; it must NOT be refused).
16. Staff approves two of their own orders back to back. Expected: both complete.
17. Manager restocks a product that has no batches. Expected: works.
Multiple scenarios
18. Owner edits a product on phone A while staff sells it on phone B. Expected: sale completes, edit applies or shows the normal conflict message.
Monkey
19. Rapidly open and close Restock, Add Product, New Order as owner for one minute. Expected: no 403 toast for the owner, no crash.
Affected areas to eyeball: Inventory list and detail, Orders, Staff page (Add / Link to profile), Import sheet, Activity feed.

D-12 (the over-block check): as staff, try every button you can reach that touches stock (Approve, Approve all if visible, cancel a pending order). Expected: nothing is refused. Any 403 here means a staff flow raises stock and must be reported.

## 4. Known gaps this PR does not close (see KNOWN-ISSUES 254-261)
Staff can still update any order including completed ones; supplier, transaction and batch-cost writes are unchecked; a manager's import can add and update products; any role can still lower stock through `recordDelta` with no order, and call it a sale (KNOWN-ISSUES 261); reads are open.

## 5. CI
PR #238, head `bd6119c`: **ALL GREEN 6592/6592** (QML 3529, Functions 2803, Rules 129, E2E 131). E2E was 129 before this PR: the two new emulator cases ran and passed, and the three conflict tests that now use the admin identity passed. (CI reports Functions 2803, my local run of `functions/test/*.test.js` 2789; I did not check what the 14 extra are.)

## 6. Review sweep (PR #238, 2026-12-06)
Rebased on main 39281c7 (#237). Findings and fixes, all in this PR:
| # | Finding | Fix | Test |
|---|---|---|---|
| 0 | #237's F1-13 handler test posted a product edit as manager; RA2a refuses that | the test's caller is an admin (the rule stays) | editReasonLedger F1-13 |
| 1 | `canManagePhotos` and the `provisionMember` gate kept their own role literals while a comment said none were left | both ask `can()` (`manageInventory`, `inviteMembers`) | SRP-27 widened: fails on a `ctx.role` literal in `index.js` or a role literal in `photoCleanup.js` (both proven) |
| 2 | `can()` with an array or object capability that coerces to a real key survived a mutant | none needed, test added | SRP-31 |
| 3 | `canRaiseStock` "any of" could not be told from "all of" through the real table (the three sets are equal today) | none needed, test added: the module is reloaded with one capability open to managers and the other two owner/admin only | SRP-32 |
| 4 | Stale comment in `recordMutation` ("no general per-entity matrix yet") | rewritten | none (comment) |
| 5 | Staff can lower stock via `recordDelta` with no order and label it `sale` | documented, owner call in RA2b | KNOWN-ISSUES 261; HG-01 already pins today's behaviour |
Checked and fine (not changed): the server compares the client's `before` with the stored doc before applying, so a gate that reads `before` cannot be fooled by a claimed value; the real staff completion, restock and adjust planner op shapes pass; the gate sits after validation and context and before any write on all four endpoints; the QML linter on the 3 changed E2E files has 0 findings.
Ponytail: lean. `capabilities()` is the one export only tests call (the parity test), kept because it keeps the parity test free of `Object.keys(TABLE)` coupling.
Evidence: local functions 2808/2808 before the sweep tests (+2 SRP-31/32, CI counts 14 more than local, as before); guard scripts 1257/1257. CI on `d3532e2`: ALL GREEN 6641/6641 (QML 3555, Functions 2824, Rules 129, E2E 133).
