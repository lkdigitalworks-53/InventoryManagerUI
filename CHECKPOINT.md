# CHECKPOINT: KNOWN-ISSUES 329 + 330, return rows follow what was booked

Branch `fix/2027-01-01-return-rows-channel-staff` from `main` @ `17390e2` (#252). Previous: `docs/superpowers/specs/2027-01-01-pr252-merged-CHECKPOINT.md`.

## Done
- [x] Tests red first (CH-1..CH-4), then the fix in `AdjustPlan.js` (return and `price_adjust` rows) and `TransactionStore.recordReturn` (old reopen path, live until RV3). Added-unit sale rows keep the order's current values.
- [x] Node `functions/` 3093/3093, scripts 1264/1264. Four mutants of the fix lines all caught.
- [x] QML cases in `tst_AdjustPlan.qml` and `tst_TransactionStore_categoryStamp.qml` (NOT run: CI only).
- [x] KNOWN-ISSUES, AGENTS, Skill 223, test plan.

## 329 (owner: option A, newest first)
- [x] BK-1..BK-9 red first; `OrderMath.bookedUnits` / `takeNewest`; used by `AdjustPlan` (money and refund) and `recordReturn`.
- [x] Node 3102/3102, scripts 1264/1264, 11/11 mutants. `tst_AdjustPlan.qml` and `tst_OrderMath.qml` bodies run in a Node shim.
- [x] Docs, test plan.

## Next
- [x] Pushed, PR #255 open. (An earlier "credential no longer valid" stop was the session's, not the PAT's.)
- [ ] #253 and #254 also edit CHECKPOINT and KNOWN-ISSUES: whoever merges later rebases those two docs.
- [x] CI green on `0c2df77`: 7068/7068 (QML 3670, Functions 3116, Rules 129, E2E 153), mergeable clean.
- [ ] Owner: confirm the tax treatment with an accountant; decide KNOWN-ISSUES 328 before RV3.
- [ ] RV3 (design 7.6), RV4 device pass.
