# CHECKPOINT: 2026-12-01 AO2 (adjust-order client plan, pure and dormant) - resume here

**Branch:** `feat/2026-12-01-ao2-adjust-order-client-plan` (base `main` @ `a3d7a71`-era tip, PR #225 merged).
**Ask (2026-12-01):** take the next task of the atomic-operations roadmap after PR #225: design in-session, implement, quality and product robustness first, work split to finish in one turn, out-of-scope findings documented, done/next shown at the end. Caveman-full replies.
**Commit email:** `taher.lkdw@gmail.com` (the task prompt: every commit, "do not consider previous commits"). Q-AO-5 said `lkdigitalworks@gmail.com`; KNOWN-ISSUES 178 note and Q-AJ-3 ask the owner to confirm one.
**Previous checkpoint archived:** `docs/superpowers/specs/2026-12-01-ao2-built-prev-CHECKPOINT.md`.
**Skills invoked:** superpowers:brainstorming (design in-session, decisions D-AJ-1..12), qt-qml (helper rules, ES5, no reserved words), qt-ui-design (no UI in this slice; n/a), ponytail (smallest change: pure layer only, no store edits).

## Steps
- [x] 1. Fresh clone; roadmap (`ATOMIC-OPERATIONS-STATUS.md` section 23) says AO2 is next; no AO2 branch existed.
- [x] 2. Read the AO1 design, `checkAdjustOrder`, `_tryAdjustOrder`, `OrderAdjust`, `OrderMath`, the `TransactionStore` builders, `StockBatchStore` restore/consume/topUp, `OrdersStore.applyAdjustment`, the existing planners and their tests.
- [x] 3. Design: `specs/2026-12-01-ao2-adjust-order-client-plan-design.md` (D-AJ-1..12, Q-AJ-1..3).
- [x] 4. Keys and ids, `forAdjustOrder`, label (`OperationKeys.js`, `FailureCause.js`, `DescribeItem.js`).
- [x] 5. `qml/helper/AdjustPlan.js` (`build`, `reflect`, `totalsFromEntries`).
- [x] 6. Tests: `functions/test/adjustPlan.test.js` 40/40 RUN; drift guards vs the real store bodies; 600-edit monkey through the real server; 30/30 hand mutants (1 survivor -> B-19 -> killed); `tests/tst_AdjustPlan.qml` + 3 twins extended (harness green, real runner in CI).
- [x] 7. Two older guards updated for this event (`addProductPlan` G-1, `adjustOrder` G-2); `failureCauseCodes` C-2 widened.
- [x] 8. Docs: design, test plan, Skill 197 + index, KNOWN-ISSUES 188-192 and the 178 note, STATUS section 24, AGENTS, README.
- [x] 9. RUN: functions 2557/2557, CI scripts 1234/1234, skills index current.
- [ ] 10. Pushed; CI result to be read and recorded in the test plan section 5.
- [ ] 11. Owner: review and merge; veto D-AJ-1..12; answer Q-AJ-1 (money), Q-AJ-2, Q-AJ-3 (commit email).

## Next slice
AO3: wire `DataModel._tryAdjustOrder` (and the import path) to `AdjustPlan`: complete ledger read, one `recordOperation("adjustOrder", ..., { awaitServer: true })`, `reflect` into the stores, `forAdjustOrder` in the dialog, refuse offline (Q-AO-3) and on conflict (Q-AO-4), C-AO-3/4, replace the dormancy guard with a wiring guard. Keep parity with KNOWN-ISSUES 190/191 in AO3's first PR unless the owner rules otherwise.
