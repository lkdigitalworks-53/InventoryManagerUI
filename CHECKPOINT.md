# CHECKPOINT: P1 F1 (Edit Product stock decrease needs a reason that reaches the ledger), session of 2026-12-05

**Branch:** `feat/2026-12-05-p1-f1-edit-reason-to-ledger` (base `main` @ `a764a95`, #236 AO2b merged). New PR.
**Ask:** take the next compliance P1 roadmap task (CA answers are in, PR #211 merged); check done / open / next; design in-session, then implement; keep scope small, document out-of-scope finds; quality and robustness first; done / next at the end; caveman FULL; ponytail; brainstorming, qt-qml, qt-ui-design.
**Rules (owner):** clone each session; branch work; push without asking; do not build or run the app; no Qt install (CI runs QML); every commit carries `taher.lkdw@gmail.com`; PAT topic: no tokens; tests + test plan for every change.
**Previous checkpoint archived:** `docs/superpowers/specs/2026-12-05-ao2b-merged-prev-CHECKPOINT.md`.
**Resume:** `git clone`, `git checkout feat/2026-12-05-p1-f1-edit-reason-to-ledger`, read this file, do the first unchecked step.

## Steps
- [x] 1. Read memory, cloned, read CHECKPOINT, ATOMIC-OPERATIONS-STATUS 24-28, CA-QUESTIONS section 8, KNOWN-ISSUES 210-221. Open PRs: #39, #29 (old only). Functions baseline on `main`: 2756/2756.
- [x] 2. Scope call: F1 (suggested order item 1; KNOWN-ISSUES 216 HIGH, 210). F2, F4, F5, F15, S4c, picker are NOT in this turn.
- [ ] 3. Design doc (D-F1-*), committed and pushed.
- [ ] 4. Server: reason carried on a mutation, enforced on a stock decrease, copied to the derived row (single, batch, operation).
- [ ] 5. Server tests (Node, real logic) + parity.
- [ ] 6. Client: `StockMovements.editReasonProblem`, `Gateway.recordEdit` + wire, `OutboxStore` merge, `InventoryStore.updateRefusal/updateProduct`, `EditProductDialog` text and check.
- [ ] 7. Client tests (QML + source guards), emulator e2e case.
- [ ] 8. Docs: test plan, Skill, KNOWN-ISSUES, STATUS, AGENTS, README, CA-QUESTIONS.
- [ ] 9. Push, open PR, read CI, record result.
- [ ] 10. Owner: veto D-F1-*, answer open questions.
