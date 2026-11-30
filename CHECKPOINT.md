# CHECKPOINT: 2026-11-30 PR #225 (AO1 adjustOrder) full review sweep - resume here

**Branch:** `feat/2026-11-29-ao1-adjust-order-server-op` (PR #225), head before the sweep `127aedf`.
**Ask (2026-11-30):** full deep sweep of PR #225 (superpowers code review, qt-qml-review, ponytail audit), fixes in the same PR, no parallel agents, quality and product robustness first, done/next at the end. Caveman mode.
**Commit email:** `lkdigitalworks@gmail.com` (Project instructions in force; KNOWN-ISSUES 174 awaits the owner's confirmation).
**Previous checkpoint archived:** `docs/superpowers/specs/2026-11-30-ao1-built-prev-CHECKPOINT.md`.

## Steps
- [x] 1. Fresh clone; PR read (5 commits, 17 files). Baseline functions 2516/2516.
- [x] 2. Read `checkAdjustOrder` against the engine (`applyOperation`), the shared validators, `movementLogic`, the real client writers (`_tryAdjustOrder`, `TransactionStore` builders, `StockBatchStore` restore/consume/topUp, `CompletionPlan` repair ids, `OrdersStore` import), the role gate and every new test.
- [x] 3. F1 FIXED: clamp on an increase passed and stored an unplanned quantity. Test first (V-6 +6 rows, B-11 red), then a one-line fix in `deltaOk`; monkey invariant tightened; emulator shape case +1 row.
- [x] 4. Gate wording corrected (index.js comment, handler test header, design D-AO-9); KNOWN-ISSUES 179.
- [x] 5. `invalid-adjustment` pinned in `failureCauseCodes` C-1 and `tst_FailureCause` R3b.
- [x] 6. Docs: design (D-AO-7, D-AO-9, section 6 C-AO-1..4, Q-AO-5 note), KNOWN-ISSUES 174 note + 179-182, test plan, Skill 194 (rule 4, rule 9), STATUS section 23.
- [x] 7. RUN: functions 2517/2517, CI scripts 1199/1199. QML and emulator rows are CI only.
- [ ] 8. Push; read CI on the PR.
- [ ] 9. Owner: review, answer Q-AO-1..5 (Q-AO-2 needed before AO3), confirm the email, deploy functions when convenient (dormant).

## Next slice
AO2 client pure layer, now with the carried requirements C-AO-1 (no empty adjustment is ever sent) and C-AO-2 (nonce-derived repair-batch ids) built and tested; C-AO-3/4 belong to AO3.
