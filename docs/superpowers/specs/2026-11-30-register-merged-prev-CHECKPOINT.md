# CHECKPOINT: 2026-11-30 stock register rows left aligned after Load - resume here

**Branch:** `fix/2026-11-30-register-list-left-aligned` (base `main` @ `a079775`, DEP1 #224 merged).
**Ask (2026-11-30):** "The stock register page list view is left aligned after loading the register. Fix that bug." Skills asked for: systematic-debugging, qt-qml, qt-ui-design, ponytail. Rules in force: no build or run of the app; no Qt in the sandbox (CI is the oracle); always a branch; push without asking (PAT per command, never stored, rotation is the owner's job, not discussed); tests + test plan for every change; caveman chat; commit message carries `allibaas52@gmail.com`.
**Previous checkpoint archived:** `docs/superpowers/specs/2026-11-30-dep1-merged-prev-CHECKPOINT.md`.

## Steps
- [x] 0. Cloned, read memory (preferences, register area file) and the four skills, created the branch.
- [x] 1. Phase 1 (evidence): read `StockRegisterPage.qml` and `StockRegisterRow.qml`; the page delegate had `x: dp(space4)` + `width: list.width - 2*dp(space4)`; no other vertical ListView delegate in `qml/` sets `x`.
- [x] 2. Phase 2 (pattern) + 3 (hypothesis): fetched qtdeclarative 6.8 `qquicklistview.cpp`: `setPosition(..., resetInactiveAxis = true)` -> `pointForPosition` returns `QPointF(0, pos)`; only the footer passes false. Hypothesis: the ListView resets the delegate `x` to 0 on layout, the shrunk width stays. Fits "after loading" (`regModel` rebuilt in `_applyState`). NOT reproduced on a device.
- [x] 3. Phase 4 fix (one change): `StockRegisterRow` root is now a full-width `Item`, the card `Rectangle` inside is inset by `sideInset` on both sides; `MouseArea` and `Accessible.*` on the card; page delegate is `width: list.width` only.
- [x] 4. Tests: `.github/scripts/__tests__/listDelegatePlacement.test.js` (15 cases, whole-tree scan + pins + 10 mutants). Scanner's first version missed `anchors { }`: fixed. Scripts suite 1229/1229 (+15), functions 2486/2486 (incl. QML-text guards).
- [x] 5. Docs: test plan `test-plans/2026-11-30-register-list-alignment-test-plan.md` (+ index row), Skill 195 (+ generated index current), AGENTS rule, README update paragraph.
- [x] 6. Committed and pushed `ba89cc3`.
- [x] 7. PR #227 opened. CI on `ba89cc3`: ALL GREEN 6161/6161 (QML 3422, Functions 2486, Rules 129, E2E 124; scripts suite 1229 is run by the summary job). Deploy jobs skipped (no functions change).
- [ ] 8. OWNER: review the PR, then device step 1 of the test plan (decisive), then steps 2 to 16.

## Review sweep of PR #227 (2026-11-30, requesting-code-review + qt-qml-review + ponytail-audit, inline, no parallel agents)
- [x] R0. Read diff, PR, CI (green @ `0faae47`), Qt source at tags 5.15.2, 6.4.2 to 6.8.3, linter on the diff.
- [x] R1. Findings: (F1) docs say the x reset is "old": wrong, it starts at Qt 6.7.1; (F2) no behaviour test although CI runs Qt 6.8; (F3) guard scanner misses 7 bad delegate shapes and flags a Repeater inside a list header; (F4) product name / kind label rendered as AutoText; (F5) Skill 195 says Flow leaves `x` alone: wrong.
- [x] R2. F3: scanner rewritten (one-pass blanking, own-level delegate only, qualified / Component / by-id / inherited roots, y, GridView, unreadable = fail). F4: `Text.PlainText` on row title and kind label. F2: `tests/tst_ListDelegatePlacement.qml` (9 cases). Node: scripts 1234/1234, functions 2486/2486, scanner mutants all killed.
- [x] R3. Docs (F1, F5): Skill 195, AGENTS, README, test plan (+ steps 13a to 13c), comments, this file.
- [x] R4. Pushed `1a60689`, `a4a8394`. CI on `a4a8394` ALL GREEN 6172/6172 (QML 3433, Functions 2486, Rules 129, E2E 124); log shows the 9 `ListDelegatePlacement` cases PASS on Qt 6.8.3: the bug (delegate `x` moved to 0) is reproduced and the fixed structure holds. PR description corrected after this commit. **Next: owner review, then device step 1.**

**Seen in review, deliberately not changed (device steps 13b, 13c):** the per-kind line has no wrap/elide (large font could overlap); Qt grows a list header upwards, so chips may scroll off during a Reload; other screens still show product names as `AutoText` (app-wide follow-up).

## Open for the owner (none decided for him)
- D-1 Fix lives in the ROW (full-width `Item` + inner card). Alternative considered: a wrapper delegate in the page forwarding the nine roles (more code, repeats the role list, SRW-03 pins it). Not taken.
- D-2 If device step 1 still shows left-aligned rows, the cause is something else (suspect to check next: `list.width` at first layout; the logcat prints the Qt version). The reset exists from Qt 6.7.1; the repo records 6.8.3. Do not add a second guess before the logcat/screenshot.
- D-3 Not done on purpose: no change to `ChipScroller`, header or other pages; no date picker (S4b-3).

## If this session is cut off
Resume at the first unticked step. Re-measure before claiming: `node --test .github/scripts/__tests__/*.test.js`, `cd functions && npm ci && node --test`, `node .github/scripts/skills-index.js --check`. The remote branch always holds the latest finished step.
