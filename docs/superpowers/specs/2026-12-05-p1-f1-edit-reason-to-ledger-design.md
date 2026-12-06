# P1 F1: a stock decrease in Edit Product needs a reason, and the reason reaches the ledger

Date 2026-12-05. Branch `feat/2026-12-05-p1-f1-edit-reason-to-ledger`. Status: built (PR open), awaiting owner veto of D-F1-1..9.
Anchors: `CA-QUESTIONS.md` F1, T8, T12; KNOWN-ISSUES 210 and 216; S2e-1 design (`2026-11-13-p1-s2e1-reason-policy-and-cost-design.md`).

## 1. Problem (read from code, not seen on a device)
`EditProductDialog` lets the user lower a product's stock and type a free-text reason. `InventoryStore.updateProduct` gives the reason to the Activity feed and to `TransactionStore` (product history) only. `Gateway.recordEdit` sends no reason, so the server derives one `adjustment` row (`movementLogic.deriveForMutation`) with `reason: ""` and no value. The vendor believes the register holds the explanation. It does not. A shortage with no reason is the "goods not accounted for" case of CGST s.35(6) (KNOWN-ISSUES 210).

## 2. Decided already (owner, 2026-12-01)
T8 / T12: a decrease in Edit Product MUST have a reason (at least 3 visible characters); the loss type is NOT forced; the reason goes to the ledger row. This design only says HOW.

## 3. Scope
In: whole-record inventory `update` carrying a stock decrease, on all three server write paths (`recordMutation`, `recordMutationsBatch`, `recordOperation`), the client send path, the outbox merge, the Edit Product dialog, the import overwrite caller.
Out (own slices, listed in section 9): F2 delete with stock, F4 `opening`, F5 picker help text, S2e-2 pickers (named loss kinds), F15, S4c.

## 4. Decisions
**D-F1-1 Carrier: a new optional string `stockReason` on the mutation (and on each batch item and each operation mutation op). The server copies it onto the derived `adjustment` row. Chosen.**
- Alternative B: explicit `movements` on a whole-record mutation. Would let the client name a kind, but T12 says the type is not forced here, the server deliberately refuses `movements` on mutations (D11: the server derives WHAT, the client says WHY), and the outbox merges successive edits (merging movement lists is a new problem). Declined: more code for a capability nobody asked for in this screen. The pickers (S2e-2) send named kinds through deltas, which already carry `movements`.
- Alternative C: put the reason in the product doc. Pollutes the doc, breaks the CAS shape rule. Declined.
- Cost of A: the row stays kind `adjustment` (weaker evidence than a named loss, already accepted in T8). `derived` stays `true` (the SERVER chose the kind).

**D-F1-2 Server enforces, not only the client. Chosen.** An inventory `update` whose `after` is an object and whose stock is LOWER than `before` (by more than `EPSILON`) is refused with 400 `movement-reason-required` unless `stockReason` has at least `MIN_REASON_LENGTH` visible characters (same `visibleLength` as S2e-1). Reason: a client-only rule is bypassable (KNOWN-ISSUES 218 already says so about tax), and the register is the evidence.
- Cost: a terminal 400 loses a queued write. Mitigation: the client refuses BEFORE queuing (D-F1-6) and the outbox merge keeps every stock reason (D-F1-5). The server refusal is the backstop for a bug or a hand-made request.
- Not enforced for `create`, `delete`, `opening_balance`, or an `update` with `after: null` (see KNOWN-ISSUES, found while reading, the update-then-delete merge). Those paths are F2, F4 and an existing oddity; this slice must not turn them into new 400s.

**D-F1-3 An increase or an unchanged stock: the reason is optional.** On an increase a given reason is stored on the row (trimmed, at most 500). On net zero change there is no row, so the reason is ignored and the request is NOT refused (a merge of "-3 then +3" must not lose the product's other edits to a 400 about a reason).

**D-F1-4 Wire shape and validation.** `stockReason`: absent or null means none; a non-string, or longer than `MAX_REASON` (500), is 400 `invalid-movement-reason` on any entity/action (a typed field is checked wherever it appears). Sent for a non-inventory entity, or for `create` / `delete`: ignored, not refused (the merge can leave one on a create item; losing the write over a label is worse). Stored text is `trim()`med, like movement reasons.

**D-F1-5 Outbox merge.** `OutboxStore.enqueue` merges a later edit of the same record into an older not-in-flight item (earliest `before`, latest `after`). The merged item keeps ALL stock reasons: distinct non-empty reasons joined with `"; "`, cut at 500 without splitting a surrogate pair (`StockMovements.joinReasons`). If the merged item's action is not `update`, `stockReason` is dropped. Known limit: "+2 (no reason) then -1 ('damaged')" nets +1 with the reason "damaged" on a positive row; accepted, the row is `adjustment`, the text is what the user typed.

**D-F1-6 Client rule and message.** `StockMovements.editReasonProblem(before, after, reason)` returns `""` or `"reason-required"`, the same predicate as the server (parity test over a table of cases). `InventoryStore.updateRefusal(productId, fields, reason)` order: restock hold, reason, document size. `updateProduct` returns the message too (callers treat any string as a refusal; `DataModel` shows it). Text: `stockReasonMessage` = "Say why the stock went down (at least 3 characters)".

**D-F1-7 Dialog.** The reason field label switches to "Reason for the stock decrease (required)" with the placeholder "e.g. damaged, lost, recount" while the typed stock is below the product's stock; otherwise unchanged ("Reason for this change (optional)"). The Save tap checks through `updateRefusal` (already there) and keeps the dialog open with the message. No new component, no new screen (ponytail).

**D-F1-8 Import overwrite.** `ImportPreviewDialog` already sends the reason `"Import: overwrite"` for every overwritten product; it passes the rule, so a bulk overwrite that lowers stock leaves an `adjustment` row with that text. Honest limit: the text says HOW, not WHY. A per-row reason column is a later import change (KNOWN-ISSUES).

**D-F1-9 Deploy order.** Client first is harmless (an old server ignores the unknown field). Functions first would park an OLD client's reasonless decrease (terminal 400). Dev data only, so no migration; deploy both together.

## 5. Server contract
`MovementLogic.checkStockReason(entity, action, before, after, raw)` -> `{ ok: true, stockReason }` or `{ ok: false, status: 400, error }`. Called from `validateMutationRequest` (single and operation ops) and the batch item loop; the cleaned `stockReason` travels in the normalized request. `deriveForMutation(action, before, after, stockReason)` puts it on the derived row; the three apply paths pass it (`params.stockReason`, `item.stockReason`, `op.stockReason`).

## 6. Failure modes
| Case | Result |
|---|---|
| decrease, reason "recount" | row `adjustment`, qty -n, reason "recount" |
| decrease, no or 2-letter or invisible-only reason | 400 `movement-reason-required`, nothing written |
| decrease queued twice (merge) | one row, reasons joined |
| +n then -n merged | no row, no refusal |
| increase with reason | row `adjustment`, qty +n, reason stored |
| `stockReason` 501 chars, or a number | 400 `invalid-movement-reason` |
| delete / create with `stockReason` | ignored |
| idempotent replay | unchanged: audit entry exists, nothing rewritten |

## 7. Tests (see the test plan)
Node against the real logic: validator table, derive, apply paths with the fake Firestore, batch, operation, parity with the client file, a monkey over random before/after/reason, hand mutants. QML: `tst_StockMovements`-style cases for `editReasonProblem` and `joinReasons`, `tst_OutboxStore` merge, `tst_InventoryStore` refusal. Source guards for the dialog and the wire. Emulator e2e: one decrease with a reason (row has it), one without (400, product unchanged).

## 8. Honest limits
1. An `adjustment` with a free-text reason is evidence, not a classification. A theft or write-off still needs the picker (S2e-2) to land in the register's loss column and carry a stamped value. This slice closes "unexplained", not "unclassified".
2. The server cannot tell a real reason from "abc". Three visible characters is a speed bump, the same bar as S2e-1.
3. Stock is parsed as an integer in the dialog; fractional stock changed by deltas still compares correctly (the rule compares numbers, not text).

## 9. What stays open (documented, not built)
F2 (delete with stock), F4 (`opening`), F5 (picker help text), S2e-2 pickers, F6/S4c register refinements, F10 back-up (HIGH before production), F15 tax-inclusive prices. New: KNOWN-ISSUES 243 (update-then-delete merge), 244 (import reason text), 245 (merged reason on a net increase), 246 (free text is not a classification), 247 (old queued edits after deploy).

## 10. Review sweep of PR #237 (2026-12-06)
No decision D-F1-1..9 was overturned by the sweep. Two holes sit NEXT to the rule, in the outbox merge: 250 (an edit merged across a queued delta or operation can make the merged item a reasonless decrease, then a terminal 400) and 243 (update-then-delete, now proven on the server side by F1-15). D-F1-2 says "this slice must not turn those paths into new 400s"; 250 shows the rule can create a new 400 for a path that is not on the list, and it is reachable as soon as the server rule is live, with the old or the new client, because the client's per-edit check cannot see the merged whole. Dev data only; fix before production (own slice). Details: test plan section 6.

## 11. Second review sweep and owner answers (2026-12-06)
No D-F1 decision overturned. One defect in D-F1-5: the joined reasons were deduplicated only against the WHOLE earlier text, so a reason already inside a list reappeared ("recount; damaged; damaged"). Fixed (KNOWN-ISSUES 253): a reason equal to any one "; " part of the earlier text is dropped. The update-then-delete merge hole (243) is wider than D-F1-2 assumed: it exists for suppliers and orders too, and create-then-delete merges into `create` with `after: null` (KNOWN-ISSUES 252). Owner answers on the open questions: OB1 now, server refusal of a non-object `after` now (inside OB1), one typed reason per import (IM1), no external test-plan template. Plan: `2026-12-06-ob1-im1-owner-answers-and-plan.md`. D-F1-2's line "this slice must not turn those paths into new 400s" is superseded by that plan: OB1 makes the 400 the intended answer for a non-object `after`, after the client stops producing it.
