# P1 F4a: ledger kind `opening` (server, register read model, client mirror; dormant)

Branch `feat/2026-12-08-p1-f4a-opening-kind-server`. Roadmap row F4 of `CA-QUESTIONS.md` section 8 ("New kind `opening`; product creation asks 'stock you already had' or 'just bought'", from CA-3, "before S4c"). This PR is the first half; F4b (below) is the client question.

## 1. Why this slice, and what was weighed
| Candidate | Verdict | Why |
|---|---|---|
| **F4a** (this) | DO | No picker needed. Cheap now (dev data only, no migration), costly after the first production tenant because every earlier receipt row would be wrong forever. Unblocks S4c, whose "Opening" column is not trustworthy while starting stock is booked as purchases (CA-3). |
| F2 (delete with stock) | WAIT | Refusing delete "until stock is cleared through a classified movement" needs the S2e-2 pickers (loss, theft, gift) to exist. Building the refusal first would strand people with no way to clear. |
| F5 (adjustment reason picker) | WAIT | Lands with the S2e-2 pickers. |
| F10 (backup to an India bucket) | OWNER OPS | HIGH before any production tenant, but it is GCP console work (bucket, schedule, IAM), not repo code. Not forgotten: see section 7. |
| S4c (print/export register) | BLOCKED | Needs F4 and the F6 columns first. |

Why split F4 in two: F4a is server and read model, fully testable here, deployable alone and harmless (nothing sends the new field). F4b is `AddProductPlan` plus a new question in the add dialog: QML that cannot run in the sandbox, so it should land alone and be reviewed alone.

## 2. Decisions (veto any)
- **D-F4-1 `opening` is a real ledger kind**, direction +1, FIRST in `KIND_DIRECTION`, so every list that follows the ledger order (register detail page) shows "Opening stock entered" before "Received". Alternative rejected: a flag on a `receipt` row. A flag is invisible to every kind-keyed sum and would be forgotten by the next reader.
- **D-F4-2 The client says WHAT the stock is, the server writes the row.** The create carries `stockKind: "receipt" | "opening"`; `deriveForMutation` makes the row. The client cannot name `opening` in explicit `movements` or `kindHint` (400 `invalid-movement-kind` / `invalid-kind-hint`): an `opening` row on a restock would put purchases in the Opening stock and recreate the very mismatch CA-3 removes. Same shape as F1 (`stockReason`).
- **D-F4-3 Typed everywhere, honoured only on an inventory `create` with an object `after`.** Anything outside `["receipt","opening"]` is 400 `invalid-stock-kind` on every shape, so a typo never silently becomes a receipt. On shapes that cannot carry it (update, delete, order, an array `after`) it is dropped, never refused: a label must not lose a queued write (the F1 rule). Cost: a client bug that sends it on an update stays invisible. Veto point C in the PR.
- **D-F4-4 Absent means `receipt`.** Every existing client keeps working; `receipt` stays the safe default.
- **D-F4-5 A starting stock the direction does not fit degrades the LABEL, never the stock** (negative stock on create becomes an `adjustment` row), the existing `deriveMovement` fallback. No new branch.
- **D-F4-6 One new code, `invalid-stock-kind`, classed as an app bug** in `FailureCause.js` (a person cannot cause it: the dialog offers two buttons). The C-2 test fails the build for any server code the client does not classify.
- **D-F4-7 Register read model needs no new math.** `opening` before the period is already inside the Opening balance (sum of earlier rows); inside the period it is its own `kinds.opening` line and counts as IN. `stockRegisterMath.KINDS` follows `MOVEMENT_KINDS`, so the response simply has eleven keys. The client page lists it as "Opening stock entered", first.
- **D-F4-8 Old data is not touched.** Existing `receipt` rows from product creation stay receipts. No backfill (nothing is in production, and a backfill would invent history).
- **D-F4-9 Deploy order is part of the design.** Server first (this PR), then F4b. Never roll the server back after F4b has written an `opening` row: an older `computeStockRegister` skips unknown kinds as `badKind` and would understate stock.

## 3. Paths touched (all three writers of a create)
`recordMutation` (`gatewayLogic.validateMutationRequest` returns `stockKind`, `index.js` hands it on, `applyMutation` derives), `recordMutationsBatch` (`batchMutationLogic`, per item), `recordOperation` (`operationLogic` reuses `validateMutationRequest`, so `addProduct` gets it free). `recordDelta` is NOT changed except that it now refuses `opening` (D-F4-2).

## 4. Client mirror
`StockMovements.js`: `KIND_DIRECTION.opening`, `SERVER_ONLY_KINDS`, `STOCK_KINDS`, `validate` refuses a server-only kind, `stockKindProblem(stockKind)` (type half of `checkStockKind`, for F4b to refuse before sending). `StockRegisterModel.js`: `KINDS` and `KIND_LABELS`. Parity: `openingKind.test.js` OK-27..30.

## 5. Not in scope (named so nobody assumes it)
- The add-product question and `AddProductPlan` sending `stockKind` (F4b).
- Import creating products with starting stock (still `receipt`, KNOWN-ISSUES 272).
- The S4c print layout of an opening line inside a period (owner question B in the PR).
- F2, F5, S2e-2, F10.

## 6. F4b outline (next session)
1. `AddProductPlan`: take `stockKind` (default `"receipt"`), refuse with `stockKindProblem`, put it on the inventory create op; planner tests (op shape, key stays stable across a retry).
2. `AddProductDialog`: when stock above 0, two-choice question "Stock you already had" / "Just bought" (the CA-3 words), default NONE selected and Save blocked until chosen (a default would silently reintroduce the problem). Hidden when stock is 0.
3. Product list/feed text if it says "received"; the Activity row subtitle.
4. Import: decide KNOWN-ISSUES 272 first.
5. Device test plan, QML tests, e2e through `recordOperation` with `stockKind`.

## 7. Owner answers (2026-12-09), all closed
- **A (D-F4-10): import books its starting stock as `opening`**, one choice for the whole import, as recommended. Built in F4b or its own slice.
- **B (D-F4-11): S4c prints an `Opening stock entered` column between Opening balance and Receipts**, not inside Receipts and not folded into Opening balance (the owner left this to research; reasoning in CA-QUESTIONS CA-3 "Re-checked 2026-12-09"). The phone page already shows it as its own line.
- **C (D-F4-3 confirmed):** a stray `stockKind` on a shape that cannot carry it is dropped, not refused.
- **D (D-F4-9 relaxed):** there is no production environment and every test run creates a fresh tenant, so no stock row of an older kind exists and the rollback hazard is moot today. It becomes real at the first production tenant: until then keep the line in the release note.
- **E (D-F4-12): the reversal of D-AP-4 stands.** Re-researched: Rule 56(2) separates opening balance from receipt, accounting software books go-live stock as an opening balance, and the only cost of the old way was a Receipts column that no longer ties to purchases. Not a signed CA opinion; a short CA look at the printed layout before the first production tenant is the remaining control and does not block F4b.
- **D-F4-13:** the dialog wording must say the count is as of now ("Stock you have right now that you already owned"), because the row is dated when it is entered.
