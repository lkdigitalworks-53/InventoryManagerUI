# Test plan: P1 F4b, "stock you already had / just bought"

Branch `feat/2026-12-30-p1-f4b-stock-kind-question`, PR #246. Design: `../specs/2026-12-30-p1-f4b-stock-kind-question-design.md`. Client only: no function, rule or index changed.

## 1. Automated coverage

"Run" = run in the writing session (Node). "CI" = needs Qt or the emulator; first ran in CI on this PR.

### Unit
| File | Cases | Where |
|---|---|---|
| `tests/tst_AddProductForm.qml` | stock > 0 needs a kind, stock 0 needs none, `needsStockKind` edges | CI |
| `tests/tst_AddProductFlow.qml` | kind passes through `makeInput` to the plan; `bad-stock-kind` text | CI |
| `tests/tst_AddProductPlan.qml` | kind on the product op only, absent adds no field, junk refused | CI |
| `tests/tst_InventoryStore_addProduct.qml` | kind reaches the queued op; bad kind queues nothing | CI |
| `tests/tst_InventoryStore_upsertMany.qml` | kind on batch items with stock only; bad kind imports nothing | CI |
| `tests/tst_ImportMath.qml` | `countNewStockedRows` | CI |
| `functions/test/addProductForm.test.js`, `addProductFlow.test.js` | form rule inside the existing 4000-form monkey with an independent oracle; refusal text | Run |

### Functional (real helper and QML bodies, real server code)
| File | Cases | Where |
|---|---|---|
| `functions/test/stockKindClient.test.js` | F4B-1..5: ledger kind and quantity for each choice, stock 0, no kind, replay, 300-form monkey. F4B-6..8: dialog and component source checks | Run |
| `functions/test/stockKindImport.test.js` | IMP-1..4: store -> `Gateway.recordMutations` -> batch server -> ledger rows. IMP-5: question visibility vs the id pre-scan, 1000 random files. IMP-6: dialog wiring. IMP-7: button state and label, all 108 combinations. IMP-8: real `_apply`, nothing sent until picked, double tap, never `""`. IMP-9: real `upsertMany` refuses `""`. IMP-10: batch note | Run |
| `.github/scripts/__tests__/importExportRoleBehaviour.test.js` | the import sends the kind | Run |
| `functions/test/addProductDialogSubmit.test.js`, `sheetBusyOverlay.test.js`, `pickerS5e3bNames.test.js` | updated for the new argument, the reopened Advanced section, the new named button | Run |

### Rules
None: `firestore.rules` and `storage.rules` unchanged. Existing suite runs in CI.

### E2E (emulator, CI)
`test/e2e/recordOperation.e2e.test.js`, two `F4b:` cases: an `addProduct` operation with `opening` writes one `opening` row and a replay adds none; an import batch writes `opening` and `receipt` rows.

### Regression
Full suites on head `4c1541b`, CI: QML 3596, Functions 2907, Rules 129, E2E 137, all pass. Scripts 1261/1261 run in session.
After the review sweep (run in session): Functions 2911/2911, scripts 1261/1261. QML, rules and E2E: read the CI run of the head.

### Hand mutants (run)
Removing the `stockKind` line from `Gateway.recordMutations` fails 2 import cases; removing it from `AddProductPlan` fails 3.

### Not covered by any automated test
Rendering of `StockKindChoice.qml`, `AddProductDialog.qml`, `ImportPreviewDialog.qml` (they import Felgo). Section 2 is the only check.

## 2. On-device test plan
Prerequisites: app built from this branch; signed in as owner; server already live (`deployed-main` = `a8127e1`). Check ledger rows in Firestore console (`stock_movements`, newest) or the Stock Register page, period "This month".

### Happy path
1. [ ] Add product, open Advanced, stock 10. Two rows appear under "Where is this stock from?", neither selected.
2. [ ] Pick "Stock I already had", save. Ledger row `opening`, qty 10. Register lists it as "Opening stock entered".
3. [ ] Add another, stock 5, "Just bought". Ledger row `receipt`, qty 5.
4. [ ] Import a file with 2 new products with stock. One block "New products with stock: 2", neither row selected; the button is off and reads "Pick stock source". Pick "Stock I already had": the button reads "Import 2 rows". Import. Both ledger rows `opening`.
5. [ ] Import another new file, pick "Just bought". Rows `receipt`; the batches' note is "Imported stock".

### Negative
6. [ ] Stock 10, do not pick, Save: message "Say whether this stock is new or you already had it", sheet stays, nothing added.
7. [ ] Same with Advanced collapsed before Save: Advanced opens and shows the question.
8. [ ] Airplane mode, pick a kind, Save: the usual "needs an internet connection" text, nothing added.
9. [ ] Manager account: import with existing-product overwrite still refused as before; new products booked with the chosen kind.

### Edge
10. [ ] Stock 0 or blank: no question; save works; no ledger row.
11. [ ] Stock 10, pick, clear the field, type 3: question returns with the pick kept.
12. [ ] Close and reopen the sheet: nothing selected.
13. [ ] Import: pick "Just bought", load another file: nothing selected again, button off.
14. [ ] Import file whose rows all exist: no block, button enabled, import works. Change one conflict to "rename": block appears with 1 and the button turns off. Back to "skip": gone, button on. A file of new products with stock 0 or blank: no block, and the products ARE imported.
15. [ ] Largest font size and a narrow phone: both rows wrap, nothing cut off; "Pick stock source" is not ellipsized.
16. [ ] Dark theme: selected row is visible (dot and thicker border).
17. [ ] TalkBack: each row reads label, detail, radio button, checked state; double tap selects.
18. [ ] Import a file over 200 products with stock: every chunk's rows have the chosen kind.

### Affected areas
19. [ ] Add product with photo and new supplier: unchanged.
20. [ ] Activity feed and product History after an add and an import: unchanged wording.
21. [ ] Orders import: no new block.

### Regression
22. [ ] Restock, sell, edit stock down with a reason: ledger kinds as before (`receipt`, `sale`, `adjustment`).
23. [ ] Export then re-import the same file with "skip": nothing changes.

### Monkey
24. [ ] Tap both rows rapidly, then Save twice fast: one product, one row.
25. [ ] Type and delete stock while tapping rows; rotate if allowed; background and resume mid-form. No crash, no wrong kind.
