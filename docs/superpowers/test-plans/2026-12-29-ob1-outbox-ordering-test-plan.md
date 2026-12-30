# Test plan: outbox ordering (OB1 + KNOWN-ISSUES 268)

Design: `specs/2026-12-29-ob1-outbox-ordering-design.md`.

## 1. Unit
| File | Run? | Covers |
|---|---|---|
| `functions/test/outboxOrdering.test.js` | RUN | real `OutboxStore.qml` bodies: merge rules, delete, in-flight, hold by backoff/park/in-flight over multi-record items, timer, monkey (200 rounds x 60 steps: no overtaking, no delta lost, queue drains) |
| `tests/tst_OutboxStore_ordering.qml` | CI | same rules on the singleton, retry, relaunch |
| `functions/test/editReasonLedger.test.js` F1-05/13/14/15 | RUN | `invalid-after` table on single, batch, operation, handler |

No coverage tool measures QML, so no percentage is claimed.
280: `outboxOrdering.test.js` (app kill mid request, lost reply, Retry now, parked correction, monkey with lost replies) and two QML tests. Q5: F1-15 runs 7 entities.
## 2. Regression
Functions suite and CI scripts run in the sandbox; QML, E2E, rules in CI. `tst_OutboxStore` parked monkey oracle updated to the new hold rule.
## 3. E2E and rules
No rules change. No new E2E: the change is queue order on the device and request validation, both covered above. The existing E2E suite must stay green.

## 4. On device
Prerequisite: build of this branch, new tenant, owner account, products A and B with stock 10. "Offline" = airplane mode. Deploy functions only after step 4.1 to 4.6 pass on the new client.
1. Happy: offline, edit A's price; sell 1 A (complete an order); edit A's price again. Go online. Expect: nothing stuck, stock 9, second price kept.
2. Delete after edit: offline, edit A's name, then delete A. Go online. Expect: A gone on both devices, no empty product.
3. Create then delete: offline, add product C (no opening stock), delete it. Go online. Expect: no C, no blank row.
4. Same as 2 for a supplier, and for an order (edit, then delete).
5. Negative: offline, edit A, sell A, then force close and reopen, go online. Expect: same result as step 1.
6. Edge: offline for more than 10 minutes with several edits of A and B, go online. Expect: A's and B's writes arrive in order. They may wait up to 10 minutes (known, 282); Stuck writes "Retry now" sends at once.
7. Affected: restock A while an earlier edit of A is queued. Expect: the existing refusal or queued message, stock correct after sync.
8. Regression: online, edit price, complete an order, restock, adjust an order. Expect: as before, no new delay.
9. Lost edit (280): edit A's price to 100, switch to airplane mode at once, edit it to 120, force close, reopen, go online. Expect: final price 120 on a second device.
10. Parked correction: make a write get refused (Stuck writes), edit the same record again, Retry. Expect: one stuck entry, the corrected value saved.
11. Monkey: toggle airplane mode while editing, selling and deleting A and B for 5 minutes, then go online and wait 10 minutes. Expect: no stuck writes, stock equals the register.
