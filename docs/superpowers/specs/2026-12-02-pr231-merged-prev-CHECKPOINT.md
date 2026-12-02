# CHECKPOINT: damaged return in `adjustOrder` (F3), session of 2026-12-01

Branch `fix/2026-12-01-adjust-order-damaged-return` (PR #231, base `main`; PR #211 is merged).
Previous checkpoint: `docs/superpowers/specs/2026-12-02-pr211-merged-prev-CHECKPOINT.md` (main's checkpoint at the #211 merge).
Older: `docs/superpowers/specs/2026-12-01-pr211-owner-answers-prev-CHECKPOINT.md`.
Owner authority: "If it's feasible then yes. You decide" (CA-QUESTIONS T11).

## Steps
1. [done] Feasibility: movement kinds, validators and apply engine read. Feasible; server-only; the op is dormant.
2. [done] Tests first (10 failing), then `checkAdjustOrder` change; `EPSILON` exported.
3. [done] functions 2528/2528, scripts 1234/1234; guards removed one at a time, each caught.
4. [done] E2E case, design D-AO-8 and C-AO-5, KNOWN-ISSUES 210 (server half) and 222, ATOMIC section 26, Skill 201, README, AGENTS, test plan.
5. [done] PR #231 (base = the docs branch); CI on `c50e547` green, 6220/6220; the new emulator case ran.
6. [done] 2026-12-02: REBASED (not merged) onto the rebased PR #211 (`a773160`, on `main` @ `3c18f0e`, #230) as the owner asked. Numbers:
   PR #211 = Skill 200, KNOWN-ISSUES 210-221, ATOMIC section 25; this PR = **Skill 201, KNOWN-ISSUES 222, ATOMIC section 26**.
   Backup of the old head: local branch `backup/pr231-pre-rebase` (`133be2f`). Suites after the rebase: functions 2609/2609, scripts 1254/1254.
7. [done] CI green and mergeable on the rebased heads, 2026-12-02: #211 `a773160` 6333/6333; #231 `14ce76b` 6345/6345.

8. [done] 2026-12-02: PR #211 was SQUASH-merged to `main` @ `3460805`. Rebased the 5 commits unique to this PR with
   `git rebase --onto origin/main origin/pr211` (the 12 commits of #211 are already in main as the squash, so replaying them only conflicts).
   No conflicts: #211's tip tree equals main's CA-QUESTIONS and TAX-RULES files. Numbers unchanged: **Skill 201, KNOWN-ISSUES 222, ATOMIC section 26**
   (main has Skill 200, KI 210-221, ATOMIC 25). Main's checkpoint archived as `specs/2026-12-02-pr211-merged-prev-CHECKPOINT.md`.
   Backup of the old head: local branch `backup/pr231-pre-rebase2` (the remote head before the push was `b4ba9f2`). CI on the new head: pending.

**State: PR #231 waits for CI and the owner's review.** #211 is merged; #231 targets `main` already.

## Next
- AO2 is merged (#230): `AdjustPlan.js` still plans a damaged return with NO stock op (`condition === "damaged"`, line ~310, test B-4 of `adjustPlan.test.js`).
  The follow-up slice must emit the pair (C-AO-5) and change that pin; AO3 wires the app to `recordOperation`.
- F1 (mandatory reason on an Edit Product decrease, sent to the ledger row), F15 (price includes tax, per product), and the helper note under the
  product's Taxable switch (owner said yes, 2026-12-01): each its own branch.
- Owner: review and merge #231. Merging it queues a functions deploy.

Rules: do not install Qt; do not run the app.
