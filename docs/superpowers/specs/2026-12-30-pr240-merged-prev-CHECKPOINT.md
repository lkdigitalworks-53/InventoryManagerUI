# CHECKPOINT: P1 F4a (ledger kind `opening`, server + register read model + client mirror), session of 2026-12-08

**Branch:** `feat/2026-12-08-p1-f4a-opening-kind-server` (base `main` @ `c16f7af`, after #237 F1 and #238 RA2a). New PR.
**Ask:** take the next compliance P1 roadmap task (PR #237 merged, deployed, device tested). Check done / open / next, design in-session, implement, document out-of-scope findings, finalise open questions, commit and push often, one chat turn, robustness first, done/next at the end, caveman FULL.
**Rules (owner):** clone each session; branch work; push without asking; do not build or run the app; no Qt install (CI runs QML); every commit message ends `(committer taher.lkdw@gmail.com)`; PAT topic: no tokens.
**Previous checkpoint archived:** `docs/superpowers/specs/2026-12-08-ra2a-merged-prev-CHECKPOINT.md` (RA2a, #238).
**Resume:** `git clone`, `git checkout feat/2026-12-08-p1-f4a-opening-kind-server`, read this file, then the design `docs/superpowers/specs/2026-12-08-p1-f4a-opening-kind-design.md`. Do the first unchecked step.

## Steps
- [x] 1. Read memory, cloned, read CA-QUESTIONS (sections 1, 8), KNOWN-ISSUES 35 and 211, movementLogic, operationLogic addProduct, stockRegisterMath, StockRegisterModel.
- [x] 2. Slice choice: F4 (CA-3, `opening` kind) is the next P1 slice that needs no picker; F2 and F5 wait for S2e-2; F10 is ops. F4 is cut in F4a (server + read model + client mirror, dormant) and F4b (AddProductPlan + dialog question). Reasons in the design.
- [x] 3. Server: `opening` kind, `checkStockKind`, `deriveForMutation(stockKind)`, plumbing (gateway, batch, operation, index.js), `opening` refused as movement and hint. Pushed.
- [x] 4. Client mirror (`StockMovements.js`, `StockRegisterModel.js`, `FailureCause.js`). Pushed.
- [x] 5. Tests: `openingKind.test.js` 31/31, 7 existing tests moved, QML twins, 2 e2e (CI only), 18/18 hand mutants. Functions 2856/2856, scripts 1257/1257 RUN.
- [x] 6. Docs: design, test plan, KNOWN-ISSUES 270-274, Skill 210 (+index), README, AGENTS, CA-QUESTIONS F4 row.
- [x] 7. PR #240 opened; CI head `a87278c` ALL GREEN 6678/6678 (QML 3558, Functions 2856, Rules 129, E2E 135).
- [x] 8. Owner answers A-E received 2026-12-09 and recorded (design section 7, CA-3 re-check, KI 271/272, TAX-RULES row): A import = opening; B own column between Opening balance and Receipts; C keep dropping; D no production so rollback moot; E reversal stands.
- [x] 9. (closed by R3/R5 below) CI: Rules and E2E jobs fail on `main` itself since #239 merged (KI 276), not F4a; QML 3573 and Functions 2893 pass. Someone must read the E2E job log (blob host is blocked in the sandbox).
- [ ] 10. F4b (design section 6 + D-F4-10..13): AddProductPlan takes `stockKind`, dialog question with nothing pre-selected and the "right now" wording, import books `opening`.
- Next after F4b: S2e-2 pickers (unblocks F2, F5), then F6 + S4c. F10 backup is owner ops and HIGH before the first production tenant.

## PR #240 review session (2026-12-30)
- [x] R1. Deep review of the F4a diff: three create writers, movement and hint doors, register math, client mirror, tests. No defect found in F4a's own code.
- [x] R2. Fixed: duplicate transaction / feed ids (KI 277), `tests/tst_UniqueLedgerIds.qml`.
- [x] R3. Fixed (confirmed by CI): unpinned `firebase-tools` (KI 276, 279), `ciToolPin.test.js`. Node script tests 1261/1261.
- [x] R4. Docs: KI 277-279, Skill 211, test plan section 6.
- [x] R5. CI on `8fdfc7d`: QML, Functions, Rules, E2E all passed. KI 276 closed. PR #240 is ready for owner review.
- Next: merge #240, then F4b (design section 6).
