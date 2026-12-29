# CHECKPOINT: OB1 + KNOWN-ISSUES 268 (outbox merge and ordering), session of 2026-12-29

**Branch:** `fix/2026-12-29-ob1-outbox-ordering` (base `main` @ `6b67a57`, PR #239 merged). One PR.
**Previous checkpoint:** `docs/superpowers/specs/2026-12-29-pr239-merged-prev-CHECKPOINT.md`.
**Resume:** clone, checkout the branch, read this file, do the first unchecked step.
**Scope:** OB1 (KNOWN-ISSUES 243/250/252, plan `specs/2026-12-06-ob1-im1-owner-answers-and-plan.md`) + 268. No app build, no Qt install.

- [x] 1. Read STATUS, KNOWN-ISSUES, OB1 plan, OutboxStore, Gateway drain, server validator.
- [ ] 2. Design doc.
- [ ] 3. Client: merge rules + drain order + QML tests (commit).
- [ ] 4. Server: `invalid-after` + Node tests (commit; deploy client first).
- [ ] 5. Docs, test plan, wiring guard.
- [ ] 6. PR, CI result.

Open for owner: Q5 (server `invalid-after` for every entity, not only inventory).
