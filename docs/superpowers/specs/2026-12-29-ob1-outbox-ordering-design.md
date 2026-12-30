# Design: outbox ordering (OB1 + KNOWN-ISSUES 268)

Base plan: `2026-12-06-ob1-im1-owner-answers-and-plan.md` section 4 (owner: OB1 "now"; server refusal "yes").

| Id | Decision | Trade-off |
|---|---|---|
| D-OB1-1 | Merge only into the LAST item queued for the record. Applies to `enqueue` AND `enqueueDelta` (same crossing bug, found now). | Fewer merges, a few more requests. |
| D-OB1-2 | A delete is never merged, and nothing merges into a delete. | One more request per edit-then-delete or create-then-delete. |
| D-OB1-3 | Server refuses, for every entity (Q5), a `create`/`update`/`opening_balance` whose `after` is not a plain object (400 `invalid-after`), on single, batch and operation paths (one place: `checkStockReason`). | Four operation tests now expect `invalid-after` in place of the op-specific code; same client message. Caller audit: every client send site passes an object; only deletes pass null. |
| D-268 | Every queued item claims its keys before anything else is decided. | A stuck or backing-off head now delays later writes of that record (KNOWN-ISSUES 281, 282). |

Rejected for 268: claim only for parked and backing-off items. An item waiting behind a held one would still not claim its other keys, so a multi-record operation could be overtaken.
No deadlock: an item waits only for items earlier in the queue.
D-280 (owner): no merge into a write that may already be applied (`dispatched` or `attempts > 0`), except a parked one. Rejected: refusing parked too (a correction would queue behind the refused write).
Deploy: client first, functions second. Old queued items with a bad `after` are refused and parked (dev data only; Discard).

## PR #243 review (2026-12-30)
| Decision | Why | Rejected |
|---|---|---|
| Park every definitive refusal (400/403 with our error code, except `no-tenant-context`), same threshold as `write-rejected` | 268 makes a retry-for-ever head block its record | Do not claim keys for failing items (reopens 268); add Discard to every stuck row (lets a user throw away a write that may still succeed) |
| Only a `write-rejected` park absorbs a later edit | Role and validation checks run before the replay lookup: a refusal on a retry does not prove attempt one failed | Absorb on every park (silent loss possible) |
| Combine all queued edits for the overlay | 280 allows two or more per record | Merge the items again (brings back 280) |
| 401 / 408 / 429 keep a delta or operation queued | Not a decision about the write | Refresh the token and resend inside `Gateway` (more code, same result on the next drain) |
| `drainNow` drains nothing without a token | Senders return unsent, so the 280 mark would be false | Mark inside each of the four senders (four sites to keep in step) |
