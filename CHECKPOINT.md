# CHECKPOINT: P1 F1 (Edit Product stock decrease needs a reason that reaches the ledger), session of 2026-12-05

**Branch:** `feat/2026-12-05-p1-f1-edit-reason-to-ledger` (base `main` @ `a764a95`, #236 AO2b merged). New PR.
**Ask:** take the next compliance P1 roadmap task (CA answers are in, PR #211 merged); check done / open / next; design in-session, then implement; keep scope small, document out-of-scope finds; quality and robustness first; done / next at the end; caveman FULL; ponytail; brainstorming, qt-qml, qt-ui-design.
**Rules (owner):** clone each session; branch work; push without asking; do not build or run the app; no Qt install (CI runs QML); every commit carries `taher.lkdw@gmail.com`; PAT topic: no tokens; tests + test plan for every change.
**Previous checkpoint archived:** `docs/superpowers/specs/2026-12-05-ao2b-merged-prev-CHECKPOINT.md`.
**Resume:** `git clone`, `git checkout feat/2026-12-05-p1-f1-edit-reason-to-ledger`, read this file, do the first unchecked step.

## Steps
- [x] 1. Read memory, cloned, read CHECKPOINT, ATOMIC-OPERATIONS-STATUS 24-28, CA-QUESTIONS section 8, KNOWN-ISSUES 210-221. Open PRs: #39, #29 (old only). Functions baseline on `main`: 2756/2756.
- [x] 2. Scope call: F1 (suggested order item 1; KNOWN-ISSUES 216 HIGH, 210). F2, F4, F5, F15, S4c, picker are NOT in this turn.
- [x] 3. Design doc (D-F1-*), committed and pushed.
- [x] 4. Server: reason carried on a mutation, enforced on a stock decrease, copied to the derived row (single, batch, operation).
- [x] 5. Server tests (Node, real logic) + parity.
- [x] 6. Client: `StockMovements.editReasonProblem`, `Gateway.recordEdit` + wire, `OutboxStore` merge, `InventoryStore.updateRefusal/updateProduct`, `EditProductDialog` text and check.
- [x] 7. Client tests (QML + source guards), emulator e2e case.
- [x] 8. Docs: test plan, Skill, KNOWN-ISSUES, STATUS, AGENTS, README, CA-QUESTIONS.
- [x] 9a. Pushed. [x] 9b. PR #237 opened, CI ALL GREEN 6584/6584 on `bf8408a`, recorded in the test plan section 5.
- [ ] 10. Owner review.

## Evidence (RUN here)
Functions 2772/2772 (baseline 2756, +14 new file, +2 parity), scripts 1256/1256, 18 hand mutants on the server rule (17 killed, 1 equivalent), 11 on the wiring guard. NOT run (CI only): all QML tests, the 2 emulator cases.

## Next
1. Owner: veto D-F1-1..9; answer Q5 (W8 below) and the F2 question (delete with stock).
2. **OB1 next (owner, 2026-12-06):** merge only into the last item for a key, never merge a delete, server refuses a non-object `after` (KNOWN-ISSUES 243, 250, 252). Plan: `docs/superpowers/specs/2026-12-06-ob1-im1-owner-answers-and-plan.md`.
3. Then IM1 (one typed reason per import, KNOWN-ISSUES 244), then F2 (needs owner answer), F4 `opening`, F5 + S2e-2 pickers (named loss kinds).

## Review sweep of PR #237 (session of 2026-12-06, same branch, fixes in the same PR)
**Ask:** full deep review via requesting-code-review, qt-qml-review, ponytail-audit; no parallel agents; one chat turn; fixes in the same PR; push often; decide open questions with the owner; done / next at the end.
**Rules (owner, this session):** clone each session; branch work; push without asking; do not build or run the app; no Qt install (CI runs QML); every commit message text carries `tsadmin@gmail.com` (earlier commits of this PR carry `taher.lkdw@gmail.com`, left as they are); PAT topic: no tokens; tests + test plan for every change; honest trade-offs, no blind agreement.
**Resume:** `git clone`, `git checkout feat/2026-12-05-p1-f1-edit-reason-to-ledger`, read this section, do the first unchecked step. Push target: that same branch.
- [x] V1. Cloned. Read the 3 skills. Read PR #237 body, CI comment (6584/6584 green on `9b37481`), design D-F1-1..9, PR checkpoint.
- [x] V2. Server diff read against the design; every writer of an inventory `update` traced (only `updateProduct`; operations use deltas, batches only `create`). Audit entry does not store `stockReason` (no `undefined` write). Operation path carries it via `perOp`.
- [x] V3. Client diff read (StockMovements, Gateway, InventoryStore, OutboxStore, EditProductDialog) plus DataModel/Main/Import callers. Found the merge-across-delta hole (KNOWN-ISSUES 250) and the dialog stale-stock prompt (251).
- [x] V4. RUN: functions 2773/2773, scripts 1257/1257, probe of update+after:null on real logic (empty doc, whole stock logged with no reason). QML linter on changed lines: only `var` (repo style) and `!==` false positives.
- [x] V5. Tests read for gaps. Added EW-03 (batch path create-only, not blind, +1 mutant) and F1-15 (characterizes 243). QML monkey cannot see 250 (named in the KNOWN-ISSUES test list).
- [x] V6. Docs: KNOWN-ISSUES 243 amended, 250, 251 (numbers skip 248-249: the unmerged RA2a branch already uses up to 249; renumber at merge if needed); Skill 207 rules 7-9; test plan section 6 (findings table, device gaps G1-G3, wording fix); STATUS evidence; design section 10.
- [x] V7. CI on `9b9d6ac`: ALL GREEN 6585/6585 (QML 3552, Functions 2773, Rules 129, E2E 131). Recorded in test plan section 6.
- [x] V8. OWNER DECISIONS, answered 2026-12-06 ("1 now, 2 yes, 3 typed, 4 none"): (1) OB1 now, before F2; (2) the server refuses a non-object `after` now, built inside OB1; (3) one TYPED reason per import (slice IM1, after OB1); (4) no test-plan template outside the repo, the repo plans are the template. Advice, trade-offs and designs: `docs/superpowers/specs/2026-12-06-ob1-im1-owner-answers-and-plan.md`.
- [ ] V9. Next session: branch `feat/<date>-ob1-outbox-merge-correctness` from main after #237 merges. Design gate first (ask Q5 below), then build D-OB1-1..3 of the plan doc. Flip F1-15, add the tests listed in the plan doc section 4, device cases G1/G2 become pass cases.

## Second review sweep of PR #237 (session of 2026-12-06, later, same branch, fixes in the same PR)
**Ask:** same three skills, full sweep again, fixes in the PR, no parallel agents, finalise the 4 open questions (answers above), document them, start OB1 in a new session, push often, done / next at the end.
**Rules (owner, this session):** clone each session; branch work; push without asking; do not build or run the app; no Qt install (CI runs QML); every commit message carries `lkdigitalworks@gmail.com`; PAT topic: no tokens; tests + test plan for every change; honest trade-offs. Earlier commits of this PR carry other addresses and are left as they are.
**Resume:** `git clone`, `git checkout feat/2026-12-05-p1-f1-edit-reason-to-ledger`, read this section, do the first unchecked step.
- [x] W1. Cloned, attached the repo, read the 3 skills, PR #237 (head `e0eb54b`, clean), checkpoint, design, test plan. Baseline RUN: functions 2773/2773, scripts 1257/1257.
- [x] W2. Re-read the server diff (validators, apply paths, operation `ops.push(Object.assign({kind}, v))` carries the CLEANED reason, CAS is a deep equal so before/after are trustworthy) and the client diff (predicate baseline = the list doc = `auditBefore`, same as the wire). QML linter on the changed files: only repo-style `var`, `==`, `BND-2` on lines outside the diff.
- [x] W3. Found, by reading: (a) `joinReasons` repeats a reason that is already one part of the joined text (probe on the real client file: "recount; damaged" + "damaged" gives "recount; damaged; damaged"), against D-F1-5 and Skill 207 rule 3 -> KNOWN-ISSUES 253, FIXED below. (b) the update+null shape is not inventory-only: suppliers and orders do update-then-delete through the same merge, and create-then-delete merges into `create` with `after: null` -> KNOWN-ISSUES 252, goes to OB1.
- [x] W4. Docs commit pushed: plan doc `specs/2026-12-06-ob1-im1-owner-answers-and-plan.md` (answers, advice, OB1 and IM1 designs, Q5), KNOWN-ISSUES 243/244/250 amended, 252, 253, this checkpoint.
- [x] W5. Fix 253 pushed (`f321bbb`): `StockMovements.joinReasons` drops a reason already one "; " part; Node SM-F1-3 + SM-F1-4 (monkey); QML +2 in `tst_StockMovements.qml`, +1 in `tst_InventoryStore_editReason.qml`. RUN: functions 2775/2775, scripts 1257/1257, 5 mutants killed (M4 survived once, a prefix case killed it). QML cases CI only.
- [x] W6. Docs for the fix: test plan section 7 (+ device case D1, template note closed), Skill 207 rule 3 and new rule 10, STATUS 29, design section 11, AGENTS line. `skills-index.js --check` current, scripts 1257/1257.
- [x] W7. CI on the code head `f321bbb`: ALL GREEN 6590/6590 (QML 3555, Functions 2775, Rules 129, E2E 131), recorded in test plan section 7. Heads after it are docs only (read their CI, expect the same numbers).
- [ ] W8. **OWNER, ONE OPEN QUESTION (Q5):** should the server refusal of a non-object `after` cover every entity, not only inventory? Recommended yes (plan doc section 3).
