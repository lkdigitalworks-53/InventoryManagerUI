# CHECKPOINT: AO3b (wire the completed-order edit to one `adjustOrder` operation), session of 2026-12-05

**Branch:** `feat/2026-12-05-ao3b-adjust-order-wire` (base `main` @ `a764a95`, PR #236 merged). One PR.
**Ask:** take the next atomic-ops task, check done/open/next, settle open questions with the owner, design, implement in this session, push often, document out-of-scope findings, done/next at the end. Caveman FULL, ponytail, quality and product robustness first.
**Rules (owner):** clone each session; branch work; push without asking; do not build or run the app; no Qt install (CI runs QML); every commit message carries `lkdwtaher@gmail.com`; PAT topic: no tokens.
**Previous checkpoint:** `docs/superpowers/specs/2026-12-05-pr236-merged-prev-CHECKPOINT.md` (AO2b).
**Resume:** `git clone`, `git checkout feat/2026-12-05-ao3b-adjust-order-wire`, read this file. Do the first unchecked step.

## Status at start
- Done: AO1 (server op), AO2 (planner), AO2b (damaged-return pair), AO3a (wiring decisions, `AdjustFlow.js`). All dormant.
- Next: **AO3b**, plan in `docs/superpowers/specs/2026-12-01-ao3-adjust-order-wire-design.md` section 3.
- After: AO4 device pass (owner), `_reverseCompletedOrder`, `completeImportedOrder`, step 4 import chunking. AP4 still the owner's.

## Found while reading, not covered by the AO3 section 3 plan (handled in the AO3b design)
- **G-A (data corruption if ignored):** the edit is now answered by the server, so the local order stays stale while it is queued. Reopening that order then reverses the OLD lines (stock, batches, ledger sent at once). AO3b must refuse reopen and every other write of an order with an `adjustOrder` queued or in flight.
- **G-B:** no feedback between Confirm and the answer (up to `SendPolicy.TIMEOUT_AWAIT_MS` = 10 s); the confirm sheet closes at once today.
- **G-C:** the import summary says "insufficient stock" for every failed overwrite; AO3b adds offline, conflict and busy causes.

## Steps
- [x] 1. Cloned, read memory, STATUS 23-28, CHECKPOINT, AO3 design, `AdjustFlow.js`, `AdjustPlan.js`, `DataModel.qml`, stores, callers.
- [x] 2. Owner decisions (2026-12-06): save wait = **Close and toast**; KNOWN-ISSUES 242 = **drop numbers** (log them); Cloud Functions on main = **already deployed**.
- [x] 3. Design: `docs/superpowers/specs/2026-12-06-ao3b-adjust-order-wire-design.md` (test plan written with the tests, step 5).
- [x] 4. Implementation done (92e7f75, 3609e8b): store hooks, wire + guards, UI, old path deleted, wiring guard.
- [x] 5. Tests: Node suites, QML rewrites, e2e rewrites, wiring guard (QML and e2e unverified until CI).
- [x] 6. Docs: STATUS section 30, KNOWN-ISSUES 242 fixed + 262-267, Skill 209 + index, AGENTS, README, test plan + index.
- [ ] 7. PR, CI green.

Also found: `applyRemoteOrder` recomputes totals (design G-E).

Step 5 progress: [x] Node wire tests `functions/test/adjustWire.test.js` (29; functions 2787 pass, .github scripts 1255 pass at 3609e8b) | [x] QML tests of the old path rewritten/removed (movementKinds trimmed to reopen, discountEditTax, OrderMetadataEditPreservesConsumption rewritten; adjustOrderSyncGuard deleted) | [x] new QML test `tests/tst_DataModel_adjustOrderAtomic.qml` (written, UNVERIFIED until CI) | [x] e2e `tst_ReturnAfterMetadataEditE2E.qml` moved to the operation (UNVERIFIED until CI) | [x] test plan `docs/superpowers/test-plans/2026-12-06-ao3b-adjust-order-wire-test-plan.md`.

## Review sweep (2026-12-07, requesting-code-review + qt-qml-review + ponytail-audit, inline, no parallel agents)
Previous `main` checkpoint archived: `docs/superpowers/specs/2026-12-07-ra2a-merged-prev-CHECKPOINT.md`.
- [x] R1. Found: PR head had NO CI run at all (merge conflicts stop `pull_request` workflows). Merged `main` (c16f7af, #237 + #238); renumbered this PR to KNOWN-ISSUES 262-267, Skill 209, STATUS section 30.
- [ ] R2. Deep review of the diff + interaction with #237 / #238.
- [ ] R3. Fixes with tests, one commit and push each.
- [ ] R4. Docs, owner questions.
- [ ] R5. CI green.
