# CHECKPOINT: KNOWN-ISSUES 330, return and price rows follow the sale's channel and staff

Branch `fix/2027-01-01-return-rows-channel-staff` from `main` @ `17390e2` (#252). Previous: `docs/superpowers/specs/2027-01-01-pr252-merged-CHECKPOINT.md`.

## Done
- [x] Tests red first (CH-1..CH-4), then the fix in `AdjustPlan.js` (return and `price_adjust` rows) and `TransactionStore.recordReturn` (old reopen path, live until RV3). Added-unit sale rows keep the order's current values.
- [x] Node `functions/` 3093/3093, scripts 1264/1264. Four mutants of the fix lines all caught.
- [x] QML cases in `tst_AdjustPlan.qml` and `tst_TransactionStore_categoryStamp.qml` (NOT run: CI only).
- [x] KNOWN-ISSUES, AGENTS, Skill 223, test plan.

## Next
- [ ] Push and open the PR (the PAT used earlier stopped working; needs a new one, or apply the patch file).
- [ ] CI green.
- [ ] Owner: decide KNOWN-ISSUES 328 (before RV3) and 329 (refund pricing).
- [ ] RV3 (design 7.6), RV4 device pass.
