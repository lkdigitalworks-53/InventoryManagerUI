# CHECKPOINT: 2026-12-01 PR #229 (IE1) swept and rebased onto #228 - resume here

**Branch:** `fix/2026-11-30-ie1-staff-no-import-export` (PR #229), rebased 2026-12-01 onto `main` @ `bb5f292` (#228 RA1a). Pre-rebase head was `d771ad3`; older SHAs below are pre-rebase.
**Ask (2026-11-30):** full deep sweep of PR #229 (superpowers code review, qt-qml-review, ponytail audit), fixes in the same PR, no parallel agents, quality and product robustness first, done/next at the end. Caveman mode.
**Commit email:** commits from the rebase on carry `allibaas1998@gmail.com` (committer and message), per the project instructions of the rebase session. Earlier commits keep `lkdigitalworks@gmail.com` (Q-AO-5, KNOWN-ISSUES 178). Owner: the two instructions disagree; say which stands.
**Previous checkpoints archived:** `docs/superpowers/specs/2026-11-30-ie1-built-prev-CHECKPOINT.md` (this branch), `docs/superpowers/specs/2026-11-30-ao1-sweep-prev-CHECKPOINT.md` (AO1), `docs/superpowers/specs/2026-12-01-ra1a-merged-prev-CHECKPOINT.md` (RA1a, `main`).

## Steps
- [x] 1. Diff read, QML linter on changed lines (0 findings), inline review (no agents): entry points, role lifecycle, import apply path, guard test, merge state.
- [x] 2. `main` merged; doc conflicts resolved (both sides kept, number order).
- [x] 3. Fixes: `AuthService.mayImportExport`, sheets self-close, picked-file guard, export refusal message, manager overwrite summary, orders double-import lock (KNOWN-ISSUES 200).
- [x] 4. Tests: scan 10, behaviour 10 (new), `tst_AuthStore` +1; 16/16 mutants killed. RUN: scripts 1254/1254, functions 2517/2517. QML lint 0 findings on changed lines.
- [x] 5. Docs: test plan (device steps 1 to 12), KNOWN-ISSUES 187 closed, 188, 200, 201, Skill (now 198), README, AGENTS, test-plan index.
- [x] 6. Pushed `e1d15a2`; CI ALL GREEN 6217/6217 (QML 3443, Functions 2517, Rules 129, E2E 128; CI scripts job passed). PR description updated.
- [x] 7. Rebase onto `bb5f292` (user ask). Conflicts: `AuthStore.qml`, `CHECKPOINT.md` (ours kept), `SKILLS*.md`, AGENTS, KNOWN-ISSUES (both kept). The old merge commit was dropped by the linear rebase; its two archived checkpoints restored. `canImportExport` is now the `importExport` row of `RolePolicy.js` (+ matrix rows in `rolePolicy.test.js`, `tst_RolePolicy.qml`, `ROLE-ACCESS.md`); our Skill renumbered 198; KNOWN-ISSUES 201g and RA1a call (e) closed.
- [x] 8. RUN after rebase: scripts 1254/1254, functions 2555/2555, 5/5 new mutants killed, skills index current. QML lint: one `var` in `tst_AuthStore.qml`, changed to `let`. QML tests: CI only.
- [x] 9. Pushed `5897436`; CI ALL GREEN 6270/6270 (QML 3458, Functions 2555, Rules 129, E2E 128).
- [ ] 10. Owner: device steps 1 to 12; decide whether managers keep products import (KNOWN-ISSUES 188).

## Merge notes
- `docs/2026-11-21-ca-questions-review` uses KNOWN-ISSUES 187-199 and Skills 195-197; it must renumber when it merges.
- Local backup of the pre-rebase head exists only in that session; the remote branch is the source of truth.
