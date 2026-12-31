# Test plan: RV1, the `reopenOrder` operation (server only, dormant)

Branch `feat/2026-12-30-rv1-reopen-order-server-op`. Design: `specs/2026-12-30-reopen-order-atomic-operation-design.md`. Standard format (Skill 49).
Honesty note: no screen and no rule changes. Node tests were RUN in the sandbox (functions 2917 -> 2939, all green; after merging `main` with #245-#247: 3003; `operationLogic.js` 100% lines and functions). The 3 emulator cases are syntax-checked only; CI is the oracle. Nothing was built or run on a device.

## 1. Unit tests (`functions/test/operationLogic.reopenOrder.test.js`)
- RV-01..03 accepted: op type and namespace; to pending / processing; deleted product; repair batch; duplicate lines; line with no productId; fractions; no lines left; legacy `qty`; order with no epoch or history.
- RV-04..11 refused: foreign ops; status, id, epoch, history; lineage left; bad order op and unreadable lines; ledger short, long, doubled or foreign; wrong ledger shape; stock down, zero, over, clamped, wrong movement kind, split over the limit; batch down, over, clamped; bad repair batch.
- 37 hand mutants of `checkReopenOrder`, all killed (the first round left 3 alive: 2 became tests, 1 was dead code and was deleted).

- RV-20..22 (PR #248 review): a stock credit without movements (omitted, null, undefined) refused; no mint of any counter; repair batches bounded per product, float noise accepted.
- RV-04 and RV-10 now assert the exact error code and op index; RV-12 also checks movement kinds; SRP-17 now really asserts `reopenOrder`; `tst_FailureCause` has `invalid-reopen` (CI).
- 6 hand mutants of the review fixes, all killed.
- RV-19 (Q-RV-3): row `reason` must be `reopened`; `note` required, 3 to 500 visible characters, invisible text refused.

## 2. Functional (same file, real `applyOperation` on the strict fake DB)
RV-13 happy path with movement row; RV-14 replay; RV-15 second phone 409, nothing written; RV-16 all-or-nothing (completion still queued, missing batch, taken ledger id, lying movement); RV-17 stale reopen after a re-completion.
Handler (`index.handlers.reopenOrderRole.test.js`): owner, admin, manager apply; staff 403; malformed 400 for every role. RV-R4: a full reopen passes the RA2b-1 order gates for owner, admin, manager, never for staff.

## 3. Monkey
RV-12: 3000 seeded corruptions. Never throws; every accepted request is re-checked against independent invariants.

## 4. Regression
RV-18 dormancy guard; updated pins (`OP_TYPES`, `OP_TYPE_CAPABILITY`, failure-code scan); the whole older suite passes.

## 5. Rules
Unchanged (the Admin SDK write skips them).

## 6. E2E (`test/e2e/recordOperation.e2e.test.js`, CI only)
+3: happy path with replay; second phone 409 and nothing written; changed epoch, short ledger, blank reason and missing movement 400, staff 403. Cleanup now removes the seeded order, product and batch.

## 7. On-device (after merge; functions deploy only, NO app build)
Prerequisites: P1 owner signed in on the dev tenant. P2 Firestore console open on `tenants/<t>`.

### Happy path (old reopen path, must be unchanged)
1. Complete an order with 2 units of a product. Expect: stock down 2.
2. Open the order, set Status to pending, Save. Expect: stock up 2, a return row in the product history, order pending.
3. Set it to completed again. Expect: stock down 2 again.

### Negative
4. Staff login: opening a completed order and setting pending is refused with a permission text, stock unchanged.

### Edge
5. Reopen an order that had one unit returned first. Expect: only the units still on the order come back.

### Multiple scenarios
6. Order edit (return 1 unit), restock, new order and completion all still work after the deploy.

### Monkey
7. Complete and reopen the same order 5 times in a row. Expect: stock ends where it started after each pair.

### Not testable on device until RV3
The app's use of `reopenOrder`, its offline and conflict wording.

## 8. CI result
PR #248 @ `1312a09`: all green, 6802/6802 (QML 3595, Functions 2938, Rules 129, E2E 140 including the three new cases).
After merging `main` (`ac9e4da`): 6915/6915 (QML 3636, Functions 3003, Rules 129, E2E 147).
After the review fixes: Functions 3006/3006 run in the sandbox (`node --test`, Node 22; CI uses its own version). QML and emulator results: see the PR checks.
