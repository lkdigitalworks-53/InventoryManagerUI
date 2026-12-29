# Design: outbox ordering (OB1 + KNOWN-ISSUES 268)

Base plan: `2026-12-06-ob1-im1-owner-answers-and-plan.md` section 4 (owner: OB1 "now"; server refusal "yes").

| Id | Decision | Trade-off |
|---|---|---|
| D-OB1-1 | Merge only into the LAST item queued for the record. Applies to `enqueue` AND `enqueueDelta` (same crossing bug, found now). | Fewer merges, a few more requests. |
| D-OB1-2 | A delete is never merged, and nothing merges into a delete. | One more request per edit-then-delete or create-then-delete. |
| D-OB1-3 | Server refuses inventory `create`/`update`/`opening_balance` whose `after` is not a plain object (400 `invalid-after`), on single, batch and operation paths (one place: `checkStockReason`). | Other entities wait for Q5. |
| D-268 | Every queued item claims its keys before anything else is decided. | A stuck or backing-off head now delays later writes of that record (KNOWN-ISSUES 271, 272). |

Rejected for 268: claim only for parked and backing-off items. An item waiting behind a held one would still not claim its other keys, so a multi-record operation could be overtaken.
No deadlock: an item waits only for items earlier in the queue.
Not changed: `attempts > 0` merge in `enqueue` (KNOWN-ISSUES 270, owner decides).
Deploy: client first, functions second. Old queued items with `after: null` are refused and parked (dev data only; Discard).
