# CHECKPOINT: PR #255, return rows follow what was booked (KNOWN-ISSUES 329, 330, 345-348)

Branch `fix/2027-01-01-return-rows-channel-staff`. Previous: `docs/superpowers/specs/2027-01-03-pr254-merged-prev-CHECKPOINT.md` (main's, S2e-2 second review),
`docs/superpowers/specs/2027-01-01-pr252-merged-CHECKPOINT.md`.
**Resume:** clone, check out the branch, read this file. Do the first unchecked step.

## Built (first session)
- [x] 330 and 329 (owner: option A, newest first), tests, docs, PR #255, CI green on `0c2df77`.

## Deep review (2027-01-02), inline, no subagents
- [x] R1. Merged `main` (#253). Kept this checkpoint; dropped the stale OPEN copy of KNOWN-ISSUES 330.
- [x] R2. Read diff and connected code; QML linter (only the repo's `var` convention); qmllint not available here.
- [x] R3. Reproduced: 345 (over-refund, from this PR), 346 (new discounted line charged gross, older), 347 (refund record without tax, older), channel of held units.
- [x] R4. Fixed with tests. Node 3169/3169, `.github/scripts` 1264/1264, mutants caught, pure QML test bodies pass in a Node shim.
- [x] R5. Pushed `5b15fb0`; CI green (QML, Functions, Rules, E2E).

- [x] R6. (2027-01-03) Rebased on `main` (#254); my KNOWN-ISSUES entries renumbered 338-341 -> 345-348 (main took 338-344). Pushed with lease.

## Owner
- [ ] Review; merge. `recordReturn` and `AdjustPlan` are phone code: needs an app build.
- [ ] Accountant: tax treatment, and KNOWN-ISSUES 348.
- [ ] Decide KNOWN-ISSUES 328 before RV3. Then RV3, RV4.
- [ ] Check live data for 346 (orders undercharged on paper, i.e. ledger total higher than the order's lines).
