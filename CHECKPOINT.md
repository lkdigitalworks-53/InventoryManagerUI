# CHECKPOINT: P1 F4a (ledger kind `opening`, server + register read model + client mirror), session of 2026-12-08

**Branch:** `feat/2026-12-08-p1-f4a-opening-kind-server` (base `main` @ `c16f7af`, after #237 F1 and #238 RA2a). New PR.
**Ask:** take the next compliance P1 roadmap task (PR #237 merged, deployed, device tested). Check done / open / next, design in-session, implement, document out-of-scope findings, finalise open questions, commit and push often, one chat turn, robustness first, done/next at the end, caveman FULL.
**Rules (owner):** clone each session; branch work; push without asking; do not build or run the app; no Qt install (CI runs QML); every commit message ends `(committer taher.lkdw@gmail.com)`; PAT topic: no tokens.
**Previous checkpoint archived:** `docs/superpowers/specs/2026-12-08-ra2a-merged-prev-CHECKPOINT.md` (RA2a, #238).
**Resume:** `git clone`, `git checkout feat/2026-12-08-p1-f4a-opening-kind-server`, read this file, then the design `docs/superpowers/specs/2026-12-08-p1-f4a-opening-kind-design.md`. Do the first unchecked step.

## Steps
- [x] 1. Read memory, cloned, read CA-QUESTIONS (sections 1, 8), KNOWN-ISSUES 35 and 211, movementLogic, operationLogic addProduct, stockRegisterMath, StockRegisterModel.
- [x] 2. Slice choice: F4 (CA-3, `opening` kind) is the next P1 slice that needs no picker; F2 and F5 wait for S2e-2; F10 is ops. F4 is cut in F4a (server + read model + client mirror, dormant) and F4b (AddProductPlan + dialog question). Reasons in the design.
