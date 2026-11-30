# CHECKPOINT: 2026-11-29 AO1 adjustOrder server operation - resume here

**Branch:** `feat/2026-11-29-ao1-adjust-order-server-op`, cut from `main` @ `ab6b944` (#222 merged, device tested).
**Ask (2026-11-29):** take the next atomic-ops roadmap task (`_tryAdjustOrder`), design and implement in one session, document out-of-scope findings, quality and robustness first, show done/next at the end. Caveman chat mode. Always branch, push without asking, no build/run, no Qt in the sandbox (CI is the oracle), tests for every change, test plan, docs updated.
**Commit rule:** this prompt says every commit message carries `dextran52@gmail.com` (author too). Conflicts with older notes: KNOWN-ISSUES 111/118/174; owner to pick ONE.
**Previous checkpoint archived:** `docs/superpowers/specs/2026-11-29-pr222-merged-prev-CHECKPOINT.md`.

## Steps
- [x] 1. State read: ATOMIC-OPERATIONS-STATUS section 22, #222 merged; next = `_tryAdjustOrder` as one operation. Baseline functions 2486/2486.
- [x] 2. Code read: `_tryAdjustOrder` (about a dozen independent writes, header admits no rollback), `CompletionPlan`, `operationLogic`, `movementLogic`, `OrdersStore.applyAdjustment`, `TransactionStore` ledger builders, role gates.
- [x] 3. Design `specs/2026-11-29-adjust-order-atomic-operation-design.md` (D-AO-1..10, Q-AO-1..5, slices AO1..AO4). Defaults taken, vetoable in the PR.
- [x] 4. AO1 code: `OP_TYPES` + `checkAdjustOrder` (operationLogic.js), `canAdjustOrders` gate (index.js), `invalid-adjustment` bug code (FailureCause.js). Stale OP_TYPES pin in the createOrder test updated.
- [x] 5. Tests RUN: functions 2516/2516 (+30: 25 in operationLogic.adjustOrder, 5 in index.handlers.adjustOrderRole); 34 of 35 hand mutants killed, 1 equivalent documented (KNOWN-ISSUES 178). 4 emulator cases added (CI only).
- [x] 6. Docs: test plan, test-plan index, README, AGENTS, KNOWN-ISSUES 174-178, Skill 194, SKILLS-INDEX (195), STATUS section 23.
- [x] 7. Pushed, PR #225 open (owner merged main into it, clean). CI RUN green @ `c5736cb`: 6195/6195 (QML 3422, Functions 2516, Rules 129, E2E 128, so the 4 emulator cases passed). Deploy steps skipped.
- [ ] 8. Owner: review the PR (veto D-AO-* / answer Q-AO-1..5), deploy functions when convenient (dormant, safe any time).

## Next slice
AO2: client pure layer (`OperationKeys.adjustOrderKey`, `AdjustPlan.build/reflect`, `FailureCause.forAdjustOrder`, `DescribeItem`), dormant, Node chain test against the real server (also pins the order's tax/total, KNOWN-ISSUES 177). Then AO3 (needs Q-AO-2/3/4), AO4 device pass, `_reverseCompletedOrder`, `completeImportedOrder`, step 4. AP4 device pass is still the owner's.
