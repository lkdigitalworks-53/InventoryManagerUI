# CHECKPOINT: damaged return in `adjustOrder` (F3), session of 2026-12-01

Branch `fix/2026-12-01-adjust-order-damaged-return`, stacked on `docs/2026-11-21-ca-questions-review` (PR #211).
Previous checkpoint: `docs/superpowers/specs/2026-12-01-pr211-owner-answers-prev-CHECKPOINT.md`.
Owner authority: "If it's feasible then yes. You decide" (CA-QUESTIONS T11).

## Steps
1. [done] Feasibility: movement kinds, validators and apply engine read. Feasible; server-only; the op is dormant.
2. [done] Tests first (10 failing), then `checkAdjustOrder` change; `EPSILON` exported.
3. [done] functions 2528/2528, scripts 1234/1234; guards removed one at a time, each caught.
4. [done] E2E case, design D-AO-8 and C-AO-5, KNOWN-ISSUES 188/200, ATOMIC section 25, Skill 199, README, AGENTS, test plan.
5. [done] PR #231 (base = the docs branch); CI on `c50e547` green, 6220/6220; the new emulator case ran.
6. [done] `main` @ `bb5f292` (#228) made #211 conflict: merged into both branches (no force push). Skills renumbered:
   PR #211 = **198**, this PR = **199**.
7. [done] CI green and mergeable: #211 `7746c08` 6261/6261; #231 `04a99b3` 6273/6273.

**State: both PRs wait for the owner's review.** Merge #211 first, then retarget #231 to `main`.

## Next (not asked yet)
- AO2 planner (C-AO-1..5), AO3 wiring. F1 (reason on an Edit Product decrease, to the ledger), F15 (price includes tax, per product).
- Owner: merge order is PR #211 first, then this one (retarget to `main`). Merging this one queues a functions deploy.

Rules: do not install Qt; do not run the app.
