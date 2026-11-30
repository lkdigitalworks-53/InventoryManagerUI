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

## Open for the owner (none decided for him)
- D-1 Fix lives in the ROW (full-width `Item` + inner card). Alternative considered: a wrapper delegate in the page forwarding the nine roles (more code, repeats the role list, SRW-03 pins it). Not taken.
- D-2 If device step 1 still shows left-aligned rows, the cause is something else (suspects to check next: the Felgo-bundled Qt version differs from 6.8; `list.width` is 0 at first layout). Do not add a second guess before the logcat/screenshot.
- D-3 Not done on purpose: no change to `ChipScroller`, header or other pages; no date picker (S4b-3).

## If this session is cut off
Resume at the first unticked step. Re-measure before claiming: `node --test .github/scripts/__tests__/*.test.js`, `cd functions && npm ci && node --test`, `node .github/scripts/skills-index.js --check`. The remote branch always holds the latest finished step.
