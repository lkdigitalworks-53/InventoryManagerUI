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

## 5. PR #243 review (2026-12-30): fixes R1 refusal parks, R2 overlay combines, R3 401 keeps the write

### Unit (run in the sandbox)
`functions/test/outboxReviewPr243.test.js`, real function bodies: status/code table (happy and negative), park at the threshold and not before, Discard releases what waits, transient never parks, merge rule per refusal code, Retry then re-park, no token marks nothing (R4), split edits, reverted field, single edit unchanged, monkey 500 rounds x 25 steps (overlay equals the local record, including lost replies), 401/408/429 non-final.

### Regression (run in the sandbox)
Full functions suite and CI scripts.

### Functional (CI only, written without Qt)
`tst_OutboxStore_ordering` (2), `tst_OutboxStore_unsyncedByEntity` (1), `tst_StuckWrites` (2), `tst_Gateway` (2).

### E2E (CI only)
`recordOperation.e2e.test.js`: `invalid-after` writes nothing; bad token on `recordDelta` is 401 `ok:false`.

### Rules
No rules change, no new rules test.

### On device
Prerequisites: build of this branch; new tenant; owner on device 1, an admin on device 2; products A and B with stock 10; "offline" = airplane mode. Allow 5 minutes for a write to pause.

**Happy path**
1. Device 2 offline: change A's price to 100. Close and reopen the app. Change A's name. -> A shows price 100 and the new name.
2. Go online. -> Device 1 shows both. Nothing stuck.

**Negative**
3. Device 2 offline: edit A's price. Device 1: change that member to staff. Device 2 online, wait. -> Stuck writes shows "Rejected by the server. Paused until you tap Retry or Discard." **Record:** whether the app refreshes the role or signs out first.
4. Restore the role, tap Retry. -> Saved, entry gone.
5. Repeat 3, tap Discard. -> Entry gone, price is the server's. A new edit of A saves.

**Edge cases**
6. Offline: set A's price 90 to 100, reopen, set it back to 90, go online. -> 90 on both devices.
7. Offline: edit A three times with reopens between, sell A once, go online. -> Last values, stock 9.

**Affected areas**
| File | Automated | On device |
|---|---|---|
| `StuckWrites.js` | Node + QML | 3-5 |
| `OutboxStore.qml` | Node + QML | 1, 6, 7 |
| `UnsyncedOverlay.js` | Node + QML | 1, 6 |
| `Gateway.qml` | Node + QML | 10 |

**Regression tests**
8. Online: edit, sell, restock, adjust an order. -> As before, nothing stuck.
9. Monkey: toggle airplane mode while editing and selling A and B for 5 minutes, then online 10 minutes. -> Nothing stuck except rows offering Retry/Discard; stock equals the register.

**Lost access**
10. Device 2 offline: edit A. Device 1: suspend that member. Device 2 online, wait. -> The entry keeps retrying and says the server no longer accepts your access; no Discard. Restore the member -> it saves by itself. **Record:** whether the app signs out first.

**Not testable on a device:** an expired token answering 401 (no reliable recipe).

### Verification status
Node run in the sandbox. QML, E2E and rules green in CI on `89ec749`. App not built or run.

