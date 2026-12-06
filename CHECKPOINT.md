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
1. CI is green; nothing to fix unless the owner vetoes a decision.
2. Owner: veto D-F1-1..9; answer the open questions in the PR (F2 delete with stock; import reason column).
3. Next slice candidates: F2 (needs owner answer), F4 `opening` + product-creation question, F5 + S2e-2 pickers (named loss kinds), KNOWN-ISSUES 243 (emulator run of update-then-delete merge).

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
- [ ] V8. OWNER DECISIONS (see final report of the session): (1) fix 250+243 as own slice OB1 now vs after F2; (2) server refuses `update` with non-object `after` for inventory now vs after the client fix; (3) import reason: keep "Import: overwrite" vs one typed reason per import; (4) send the test-plan template if one exists outside the repo.
- [ ] V9. Next session, if OB1 is approved: branch `feat/<date>-ob1-outbox-merge-correctness` from main after #237 merges. Flip F1-15, add the tests listed in KNOWN-ISSUES 250, device cases G1/G2 become pass cases.
