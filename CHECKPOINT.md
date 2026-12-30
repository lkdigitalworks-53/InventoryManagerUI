# CHECKPOINT: P1 F4b ("stock you already had / just bought"), session of 2026-12-30

**Branch:** `feat/2026-12-30-p1-f4b-stock-kind-question` (base `main` @ `a8127e1`, after #240 F4a). New PR.
**Ask:** take the next P1 roadmap task, design if needed, implement, commit/push often, done/next at the end, caveman FULL.
**Rules (owner):** branch work; push without asking; no build/run; no Qt install (CI runs QML); every commit message ends `(committer taher.lkdw@gmail.com)`.
**Previous checkpoint:** `docs/superpowers/specs/2026-12-30-p1-f4a-merged-prev-CHECKPOINT.md`.
**Resume:** clone, checkout this branch, read this file and `docs/superpowers/specs/2026-12-30-p1-f4b-stock-kind-question-design.md`, do the first unchecked step.

**Other open work (do not duplicate):** PR #243 (OB1 outbox ordering), branch `feat/2026-12-08-ra2b-seller-binding` (RA2b-1, touches `ImportPreviewDialog.qml`). Both will collide with this PR on docs (CHECKPOINT, KNOWN-ISSUES numbers, Skill numbers): the later merge renumbers.

## Steps
- [x] 1. State check, design (import path found: `Gateway.recordMutations` dropped `stockKind`).
- [x] 2. Planner + flow helpers + Node tests (functions 2901/2901 run).
- [x] 3. `StockKindChoice` component + Add Product dialog + store param.
- [x] 4. Import: choice, `upsertMany`, Gateway passthrough (functions 2907/2907, mutants checked).
- [ ] 5. QML tests + e2e.
- [ ] 6. Design, test plan, KNOWN-ISSUES, Skill, README, AGENTS, CA-QUESTIONS, TAX-RULES.
- [ ] 7. PR + CI green.
