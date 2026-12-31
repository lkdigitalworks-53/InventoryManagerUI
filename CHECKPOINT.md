# CHECKPOINT: RA2b-2 (write shapes: supplier, stock, completion contents), started 2026-12-31

**Branch:** `feat/2026-12-31-ra2b2-write-shapes` (base `main` @ `7b942b3`, #247 merged). One PR.
**Ask:** next role-access slice: check done / open / next, design, settle open questions with the owner, implement, document out-of-scope findings, push often, done/next at the end. Caveman FULL, ponytail, `/ponytail-review` on the diff, robustness first.
**Rules (owner):** branch work; push without asking; do not build or run the app; no Qt install (CI runs QML); commit messages carry `lkdwtaher@gmail.com`.
**Previous checkpoint:** `docs/superpowers/specs/2026-12-31-pr247-merged-prev-CHECKPOINT.md`.
**Resume:** clone, check out the branch, read this file and "RA2b-2 design" in `docs/superpowers/specs/2026-11-29-role-access-audit-design.md`. Do the first unchecked step.

## Status of the arc
Done: RA0, RA1a, RA1b, RA1b-2, RA2a, RA2b-1 (#247). Open: **RA2b-2 (this)**, RA2c (`provisionMember` takes `staffId`: 229, 231, 233; read scope), RA3 (role logins), RA4 (button pass, two-device plan).

## Steps
- [x] 1. Read design, code, phone write paths.
- [x] 2. Design written.
- [ ] 3. Owner answers on the two open questions.
- [ ] 4. Server: stock and supplier write shape (255, 256, 261).
- [ ] 5. Server: completion contents (297).
- [ ] 6. Phone: per-line sale money in `buildSaleDocs`.
- [ ] 7. Docs, test plan, KNOWN-ISSUES, Skill.
- [ ] 8. ponytail-review of the diff, PR, CI.
