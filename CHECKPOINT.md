# CHECKPOINT: 2026-11-29 NO3c PR #222 rebase + second review sweep - resume here

**Branch:** `feat/2026-11-26-no3c-edit-order-money-fields`, cut from `main` @ `5c41b8f` (#219); REBASED 2026-11-29 onto `main` @ `dee4697` (#220, #221 merged).
**Ask (2026-11-29):** rebase on main (keep our CHECKPOINT, merge other conflicts), push at once, then full review sweep of PR #222 (requesting-code-review, qt-qml-review, ponytail-audit). Caveman mode.
**Ask (2026-11-26):** take the next atomic-ops roadmap task, design and implement in one session, document out-of-scope findings, quality and robustness first, show done/next at the end. Caveman chat mode.
**Commit rule:** every commit message carries the account email (`lkdwtaher@gmail.com`).
**Rules in force:** no build or run; no Qt in the sandbox (CI is the oracle); always a branch; push without asking; PAT per command, never in `.git/config`.
**Previous checkpoints archived:** `docs/superpowers/specs/2026-11-26-pr219-merged-prev-CHECKPOINT.md`; main's S5g checkpoint (replaced by ours in the rebase) at `docs/superpowers/specs/2026-11-29-pr221-merged-prev-CHECKPOINT.md`.

## Steps
- [x] 1. State read: #219 merged and device tested; CI on `main` green; baseline functions 2437/2437.
- [x] 2. Design `specs/2026-11-26-no3c-edit-order-money-fields-design.md` (D-NO3c-1..8, Q-NO3c-1..2, defaults taken).
- [x] 3. Code: `OrderFlow.js` helpers, `NewOrderDialog.qml`, `OrderDetailDialog.qml`.
- [x] 4. Tests RUN: functions 2475/2475, scripts 1199/1199, 48/48 hand mutants. QML twins (+6) are CI only (green, step 6).
- [x] 5. Docs: test plan (19 device checks), test-plan index, README, KNOWN-ISSUES 165-173 (151, 154, 158 fixed; were 162-170 before the 2026-11-29 rebase), Skill 193 (was 192), SKILLS-INDEX, AGENTS, STATUS section 22.
- [x] 6. Pushed, PR #222 open. CI RUN green @ `150f2f7`: 6150/6150 (QML 3422, Functions 2475, Rules 129, E2E 124). Later commits on the branch are docs only.
- [x] 6b. Review sweep (2026-11-26, owner ask: full deep review, fixes in this PR; superpowers review + qt-qml-review six domains run in sequence + ponytail audit of the PR's code). Fixed: **F1** Edit Order pill handler rewrote the discount field after every tap, so a tap on the side already selected wiped the typed number (D-NO3c-4 says it does nothing): `_setLineDiscountType` now returns true only when the type changed and the handler refreshes the field only then. **F2** New Order `_applyPicked` replaced the cart without `_settleFieldEdit()`, so a price or discount still being typed died with its row when Add products came back (158 class): it settles first. Tests: M-7 widened to both sheets and all focus orders, M-16 new, NOW harness stub; functions 2476/2476 RUN; 4 hand mutants killed. Device checks 11 (reworded) and 20 (new). Not fixed, noted: lint style hits (`var`, `property var`) match the files' existing style.
- [x] 8. 2026-11-29 rebase onto `main` @ `dee4697`: conflicts in docs only (README, SKILLS, SKILLS-INDEX, ATOMIC status, KNOWN-ISSUES, test-plans index) merged keeping both sides; CHECKPOINT kept ours. No code file conflicted. RENUMBERED ours: KNOWN-ISSUES 162-170 -> 165-173 (S5g owns 162-164), Skill 192 -> 193 (S5g owns 192); skills-index regenerated (194). Pushed (force-with-lease).
- [x] 9. Second review sweep on the rebased tree: baseline functions 2485/2485. Fresh reviewer subagent (requesting-code-review) + qt-qml-review (linter: 40 hits on changed lines, all JS-1/BND-2/ORD-1/JS-2 house style + 4 DEL-1 `model.role` matching the file's 18 existing; not mass-fixed, a `required property` switch changes every delegate role and needs a device) + six domains and ponytail audit inline. No Critical/Important. **F3** fixed (`OrderFlow.discountSwitch` checks the stored number as a number; a stored `1e-7` was refused as "not plain"), DF-8b + QML twin rows, mutant killed. **F4** KNOWN-ISSUES 169 corrected (stored text is normalised by `OrdersStore`). Device check 21 added. functions 2486/2486, scripts 1199/1199, skills-index current.
- [x] 10. CI RUN green @ `de38cb2`: 6161/6161 (QML 3422, Functions 2486, Rules 129, E2E 124; F3 twin rows sit inside an existing QML test function, so the QML count is unchanged). Deploy steps skipped. PR mergeable `clean`.
- [ ] 11. Owner: review the PR (veto D-NO3c-4 / D-NO3c-6 if wanted), device checks 1 to 21.

## Next slice
Design `_tryAdjustOrder` as one operation (Q-NO3-1; needs owner rulings), then `_reverseCompletedOrder`, `completeImportedOrder`, step 4 (import chunking, with KNOWN-ISSUES 167). Optional small: planner/server discount limits (166). AP4 device pass is the owner's.
