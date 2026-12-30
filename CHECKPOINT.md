# CHECKPOINT: P1 F4b ("stock you already had / just bought"), session of 2026-12-30

**Branch:** `feat/2026-12-30-p1-f4b-stock-kind-question` (base `main` @ `a8127e1`). **PR #246.**
**Rules (owner):** branch work; push without asking; no build/run; no Qt install (CI runs QML); every commit message ends `(committer taher.lkdw@gmail.com)`.
**Previous checkpoint:** `docs/superpowers/specs/2026-12-30-p1-f4a-merged-prev-CHECKPOINT.md`.
**Resume:** nothing left to build. Read the CI result of the head, then the owner's review / device results.

**Other open work (do not duplicate):** PR #243 (OB1 outbox ordering), branch `feat/2026-12-08-ra2b-seller-binding` (RA2b-1, touches `ImportPreviewDialog.qml`). Both collide with this PR on docs (CHECKPOINT, KNOWN-ISSUES numbers, Skill numbers): the later merge renumbers. This PR used KNOWN-ISSUES 280-284 and Skill 212.

## Steps
- [x] 1. State check, design (import path: `Gateway.recordMutations` dropped `stockKind`).
- [x] 2. Planner + flow helpers + Node tests.
- [x] 3. `StockKindChoice` component + Add Product dialog + store parameter.
- [x] 4. Import: choice, `upsertMany`, Gateway passthrough.
- [x] 5. QML tests + 2 e2e cases. CI on `4c1541b`: QML 3596, Functions 2907, Rules 129, E2E 137, all pass.
- [x] 6. Design, test plan, KNOWN-ISSUES, Skill 212, README, AGENTS, CA-QUESTIONS, TAX-RULES.
- [x] 7. PR opened. Deploy order already satisfied (`deployed-main` = `a8127e1`).

## Waiting on the owner
- Veto D-F4b-1..6 (chiefly D-F4b-2: import preselects "already had").
- Device test plan, 25 steps.
- Pick the next P1 slice: S2e-2 pickers (recommended) or S4c print.
