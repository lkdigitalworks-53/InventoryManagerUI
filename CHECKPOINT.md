# CHECKPOINT: 2026-11-30 PR #225 (AO1 adjustOrder) full review sweep - resume here

**Branch:** `feat/2026-11-29-ao1-adjust-order-server-op` (PR #225), head before the sweep `127aedf`.
**Ask (2026-11-30):** full deep sweep of PR #225 (superpowers code review, qt-qml-review, ponytail audit), fixes in the same PR, no parallel agents, quality and product robustness first, done/next at the end. Caveman mode.
**Commit email:** `lkdigitalworks@gmail.com` (Project instructions in force; KNOWN-ISSUES 178 awaits the owner's confirmation).
**Previous checkpoint archived:** `docs/superpowers/specs/2026-11-30-ao1-built-prev-CHECKPOINT.md`.

## Steps
- [x] 1. Fresh clone; PR read (5 commits, 17 files). Baseline functions 2516/2516.
- [x] 2. Read `checkAdjustOrder` against the engine (`applyOperation`), the shared validators, `movementLogic`, the real client writers (`_tryAdjustOrder`, `TransactionStore` builders, `StockBatchStore` restore/consume/topUp, `CompletionPlan` repair ids, `OrdersStore` import), the role gate and every new test.
- [x] 3. F1 FIXED: clamp on an increase passed and stored an unplanned quantity. Test first (V-6 +6 rows, B-11 red), then a one-line fix in `deltaOk`; monkey invariant tightened; emulator shape case +1 row.
- [x] 4. Gate wording corrected (index.js comment, handler test header, design D-AO-9); KNOWN-ISSUES 183.
- [x] 5. `invalid-adjustment` pinned in `failureCauseCodes` C-1 and `tst_FailureCause` R3b.
- [x] 6. Docs: design (D-AO-7, D-AO-9, section 6 C-AO-1..4, Q-AO-5 note), KNOWN-ISSUES 178 note + 183-186, test plan, Skill 196 (rule 4, rule 9), STATUS section 23.
- [x] 7. RUN: functions 2517/2517, CI scripts 1199/1199. QML and emulator rows are CI only.
- [x] 8. Pushed; merged main twice (#224 DEP1: AO1 known issues 174-182 to 178-186; #227: AO1 skill to 196). CI on `398a670` ALL GREEN 6208/6208 (QML 3434, Functions 2517, Rules 129, E2E 128 incl. the clamp row); CI scripts 1234/1234 local.
- [x] 9a. Owner answers 2026-11-30: Q-AO-1 yes, Q-AO-2 NO staff import/export of any data, Q-AO-3 refuse offline, Q-AO-4 refuse on conflict, Q-AO-5 `lkdigitalworks@gmail.com` in every commit message. Recorded in the design, KNOWN-ISSUES 178/179, new 187 (staff can import/export today: slice IE1, own PR).
- [ ] 9b. Owner: review and merge; deploy functions when convenient (dormant).

## Next slice
AO2 client pure layer, now with the carried requirements C-AO-1 (no empty adjustment is ever sent) and C-AO-2 (nonce-derived repair-batch ids) built and tested; C-AO-3/4 belong to AO3.
