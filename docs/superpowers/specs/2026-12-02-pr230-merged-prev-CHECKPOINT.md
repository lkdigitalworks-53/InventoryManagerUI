# CHECKPOINT: 2026-12-01 PR #230 (AO2) full sweep - resume here

**Branch:** `feat/2026-12-01-ao2-adjust-order-client-plan` (PR #230). Fixes go on this same branch (owner: "add fixes in the same PR"), no new branch.
**Ask (2026-12-01):** full deep sweep of PR #230 (superpowers requesting-code-review, qt-qml-review, ponytail-audit), fixes in the same PR, no parallel agents, decide open questions (document what does not fit), quality and product robustness first, done/next at the end. Caveman-full replies.
**Session rules (owner):** clone repo each session; push without asking; branch work; do NOT build or run the app; do NOT install Qt tools (CI is the QML verifier); every commit message contains `tsadmin@gmail.com`; tests + test plan for every change; docs/skills/agents/readme updated as needed; scope small so another account can resume from the remote branch.
**Commit email:** this session `tsadmin@gmail.com` (in the message text and git identity). Earlier PR commit used `taher.lkdw@gmail.com`; before that `lkdigitalworks@gmail.com`, `allibaas1998@gmail.com`. Four emails now: owner must pick one (KNOWN-ISSUES 178 note, Q-AJ-3).
**Previous checkpoints archived:** `docs/superpowers/specs/2026-12-01-ao2-sweep-prev-CHECKPOINT.md` (AO2 as built, pre-sweep), `2026-12-01-ie1-merged-prev-CHECKPOINT.md` (main after #229), `2026-12-01-ao2-built-prev-CHECKPOINT.md` (older).
**Skills used:** requesting-code-review (inline, no subagent: owner said no parallel agents), qt-qml-review (linter + 6 missions done in sequence by hand), ponytail-audit (report format), ponytail full.

## Steps
- [x] 1. Clone, read AGENTS rules, PR #230 metadata: 1 commit, 22 files, +1767/-22, `mergeable_state: dirty` (branch based on #225, main moved by #228 RA1a and #229 IE1).
- [x] 2. Merge `origin/main` into the branch (merge, not rebase: no force-push). Code files merged clean; 6 doc files conflicted.
- [x] 3. Doc conflicts resolved, both sides kept. COLLISIONS renumbered: AO2 Skill 197 -> **199** (main owns 197 RolePolicy, 198 IE1); AO2 KNOWN-ISSUES 188-192 -> **202-206** (main owns 188, 200, 201). References fixed in AGENTS, README, STATUS section 24, design doc. Skills index regenerated.
- [x] 4. Pushed merge commit `8f970c3` (PR mergeable again).
- [x] 5. RUN on merged tree: scripts 1254/1254, functions 2595/2595 (baseline).
- [x] 6. Deep review done (planner read in full, small helpers, tests, twins, linter on changed lines, server limits). Findings: F1 a half-loaded inventory/batch store reads as "deleted product" (return written off) or "gone batch" (cost-0 repair batch); F2 no cap on reason/note and empty actorUid accepted (400 KB note built a 1.6 MB request); F3 two lines with no productId share one `OrderMath.allocate` entry (second line gets the first's money; `buildSaleDocs` has the same hole, pre-existing); F4 dead `_str`; F5 server does not verify `adjustments[n].actorUid` (AO1, documented only); F6 test plan not in the test-plans index, stale counts. QML linter hits on changed lines are all test-twin style (65 `var`, TestCase root): accepted, repo convention, a blind `var`->`let` could break a redeclared name that only CI can see.
- [x] 7a. CODE fixes F1-F4 in `AdjustPlan.js` (`stockComplete` flag, `MAX_TEXT` 500, empty actor refused, name-only duplicate refused, dead `_str` deleted) + tests R-7, R-8, R-9, R-1 extended, QML twin extended. RUN: adjustPlan 43/43, functions 2598/2598, scripts 1254/1254, 6/6 new hand mutants killed.
- [x] 7b. DOCS (RUN: skills index current, scripts re-run after): design D-AJ-13..15 + owner questions decided, test plan counts + index row, KNOWN-ISSUES 207-209, Skill 199 rules, AGENTS, README, STATUS.
- [x] 8a. Pushed docs. Owner questions Q-AJ-1..3 DECIDED in design section 5 (parity first; write-off yes; email = session prompt, no repo rule).
- [x] 8b. Docs pushed `1532e31`; CI ALL GREEN 6333/6333 (QML 3478, Functions 2598, Rules 129, E2E 128); recorded in test plan section 5; PR description updated.
- [ ] 9. Owner: veto D-AJ-1..15; decide KNOWN-ISSUES 209 (server stamps the adjustment actor/refund/text) and the weighted-average refund slice (204); pick ONE commit email.

## Next slice (AO3), scope kept small so another account can resume
Wire `DataModel._tryAdjustOrder` to `AdjustPlan` (design section 6, AGENTS AO2 bullets). `stockComplete` and `ledgerComplete` come from the stores' own flags. Keep parity with KNOWN-ISSUES 204/205 in AO3's first PR.

## Notes for the next session
- If this file still shows step 4 open, the merge commit may not be on the remote: run `git fetch` and compare.
- Open owner questions stay in `specs/2026-12-01-ao2-adjust-order-client-plan-design.md` (Q-AJ-1..3) until decided in step 7.
