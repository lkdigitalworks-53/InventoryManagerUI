# CHECKPOINT: RA2b-2 (write shapes: supplier, stock, completion contents), started 2026-12-31

**Branch:** `feat/2026-12-31-ra2b2-write-shapes` (started on `main` @ `7b942b3`; rebased onto `352b37b`, #248 RV1 merged). One PR.
**Ask:** next role-access slice: check done / open / next, design, settle open questions with the owner, implement, document out-of-scope findings, push often, done/next at the end. Caveman FULL, ponytail, `/ponytail-review` on the diff, robustness first.
**Rules (owner):** branch work; push without asking; do not build or run the app; no Qt install (CI runs QML); commit messages carry `lkdwtaher@gmail.com`.
**Previous checkpoint:** `docs/superpowers/specs/2026-12-31-pr247-merged-prev-CHECKPOINT.md`.
**Resume:** clone, check out the branch, read this file and "RA2b-2 design" in `docs/superpowers/specs/2026-11-29-role-access-audit-design.md`. Do the first unchecked step.

## Status of the arc
Done: RA0, RA1a, RA1b, RA1b-2, RA2a, RA2b-1 (#247). Open: **RA2b-2 (this)**, RA2c (`provisionMember` takes `staffId`: 229, 231, 233; read scope), RA3 (role logins), RA4 (button pass, two-device plan).

## Steps
- [x] 1. Read design, code, phone write paths.
- [x] 2. Design written.
- [x] 3. Owner answers on the two open questions.
- [x] 4. Server: stock and supplier write shape (255, 256, 261).
- [x] 5. Server: completion contents (297).
- [x] 6. Phone: per-line sale money in `buildSaleDocs`.
- [x] 7. Docs, test plan, KNOWN-ISSUES, Skill.
- [x] 8. ponytail-review of the diff, PR #251, CI green on `aeb26ac` (Functions, QML, Rules, E2E).

Owner rulings (2026-12-31): Q-RB-6 "match screens", Q-RB-7 "full check".
Diff review found one hole (repair batch could pose as a real batch): fixed, test CC-12.
Server tests 2995/2995. QML, rules, emulator E2E: CI only. App not built or run.

## Next
1. Nothing open in this slice.
2. Owner: review, `firebase deploy --only functions`, 15-step device test in the test plan.
3. Then RA2c, RA3, RA4.

## Review sweep of #251 (2026-12-31, second session)
- [x] R1. Lint + read server diff, trace against phone payloads.
- [x] R2. Probe suspected holes with node scripts.
- [x] R3. Fix + tests, docs.
- [x] R4. Pushed `a201123`; CI green (Functions, QML, Rules, E2E).
Found and fixed (KNOWN-ISSUES 312); 313, 314 open. Server tests 2998/2998. Deploy functions together with the new app build.

## Rebase onto #248 (2027-01-01)
Conflicts: this checkpoint kept (main's RV1 one archived as `docs/superpowers/specs/2026-12-31-pr248-merged-prev-CHECKPOINT.md`); e2e tests, SKILLS, index and KNOWN-ISSUES keep both sides. Mine renumbered: issues 303-308 are now 309-314, Skill 218 is now 219.
