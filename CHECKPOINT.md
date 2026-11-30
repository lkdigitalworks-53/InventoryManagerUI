# CHECKPOINT: 2026-11-30 IE1 staff get no import or export - resume here

**Branch:** `fix/2026-11-30-ie1-staff-no-import-export` (base `main` @ `fcb2fe2`, #227 merged). Separate from PR #225 (AO1), which recorded the decision.
**Ask (2026-11-30):** owner answer to Q-AO-2: "NO staff should not have access to import/export to any of the data". A read of `qml/` showed staff could import and export today (KNOWN-ISSUES 188), so this slice enforces it. Rules in force: branch per change, no build/run, no Qt in the sandbox (CI is the oracle), tests + test plan, push without asking, caveman chat, every commit message carries `lkdigitalworks@gmail.com`.
**Previous checkpoint archived:** `docs/superpowers/specs/2026-11-30-register-merged-prev-CHECKPOINT.md` (byte-identical to the archive PR #225 adds, so the two merge cleanly).

## Steps
- [x] 1. Found every entry point: 6 header buttons (Inventory 2, Orders 2, Analysis 1, Staff 1), one export choke point (`exportSheet.onFormatSelected`), import through `importDlg` only.
- [x] 2. `AuthStore.canImportExport` (allow-list), page properties default `false`, buttons bound, Main wired, three guards (export choke point, import pick, import write).
- [x] 3. Tests: `importExportRoleGate.test.js` 7 cases, 8 mutants killed, tree clean; `tst_AuthStore` +2 (role grid, runtime change). Lint clean on changed lines; bracket balance unchanged.
- [x] 4. RUN: scripts 1241/1241 (was 1234), functions 2486/2486.
- [x] 5. Docs: test plan, KNOWN-ISSUES 188, Skill 197 (196 is AO1's on #225), README, AGENTS.
- [x] 6. Pushed, PR #229. CI on `adceea3` ALL GREEN 6180/6180 (QML 3441 incl. the 8 new AuthStore rows, Functions 2486, Rules 129, E2E 124). A stray `qml/Main.qml.bak` from an aborted mutant run landed in `be862f9` and is removed in `adceea3` (identical copy, never loaded).
- [ ] 7. Owner: device steps 1 to 8; say whether managers keep products import (`canManageInventory` is owner/admin).

## Merge notes
- PR #225 adds KNOWN-ISSUES 178-187 and Skill 196; this PR adds 188 and Skill 197. Both append at the file end: keep both, in number order. `CHECKPOINT.md` will conflict: keep the newer.
