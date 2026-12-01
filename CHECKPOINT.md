# CHECKPOINT: 2026-12-01 PR #229 (IE1) full review sweep - resume here

**Branch:** `fix/2026-11-30-ie1-staff-no-import-export` (PR #229), head before the sweep `6417ccd`; `main` @ `fe281eb` (#225 AO1) merged in.
**Ask (2026-11-30):** full deep sweep of PR #229 (superpowers code review, qt-qml-review, ponytail audit), fixes in the same PR, no parallel agents, quality and product robustness first, done/next at the end. Caveman mode.
**Commit email:** `lkdigitalworks@gmail.com` (author, committer and message; owner answer Q-AO-5, KNOWN-ISSUES 178).
**Previous checkpoints archived:** `docs/superpowers/specs/2026-11-30-ie1-built-prev-CHECKPOINT.md` (this branch), `docs/superpowers/specs/2026-11-30-ao1-sweep-prev-CHECKPOINT.md` (`main`).

## Steps
- [x] 1. Diff read, QML linter on changed lines (0 findings), inline review (no agents): entry points, role lifecycle, import apply path, guard test, merge state.
- [x] 2. `main` merged; doc conflicts resolved (both sides kept, number order).
- [x] 3. Fixes: `AuthService.mayImportExport`, sheets self-close, picked-file guard, export refusal message, manager overwrite summary, orders double-import lock (KNOWN-ISSUES 200).
- [x] 4. Tests: scan 10, behaviour 10 (new), `tst_AuthStore` +1; 16/16 mutants killed. RUN: scripts 1254/1254, functions 2517/2517. QML lint 0 findings on changed lines.
- [x] 5. Docs: test plan (device steps 1 to 12), KNOWN-ISSUES 187 closed, 188, 200, 201, Skill 197, README, AGENTS, test-plan index.
- [x] 6. Pushed `e1d15a2`; CI ALL GREEN 6217/6217 (QML 3443, Functions 2517, Rules 129, E2E 128; CI scripts job passed). PR description updated.
- [ ] 7. Owner: device steps 1 to 12; decide whether managers keep products import (KNOWN-ISSUES 201e).

## Merge notes
- PR #228 (`feat/2026-11-29-role-access-audit`) conflicts with this branch in `qml/model/AuthStore.qml`, `SKILLS.md`, `SKILLS-INDEX.md`, `CHECKPOINT.md`. Whoever merges second: move `canImportExport` into `RolePolicy.js`, update IE1-1 and the behaviour test's flag evaluation, renumber one of the two Skill 197s (KNOWN-ISSUES 201g).
- `docs/2026-11-21-ca-questions-review` uses KNOWN-ISSUES 189-199 and also a Skill 197.
