# P1 F4b: ask what a new product's starting stock is

Second half of F4 (CA-3). F4a (#240) built the ledger kind `opening` and the server half; nothing sent `stockKind` (KNOWN-ISSUES 270, 272). This slice sends it from the two create paths the app has: the Add Product sheet and the product import.

## Paths
| Path | Writer | Change |
|---|---|---|
| Add Product | `AddProductDialog` -> `AddProductFlow` -> `InventoryStore.addProduct` -> `AddProductPlan` -> `recordOperation` | question + `stockKind` on the inventory create op |
| Import | `ImportPreviewDialog` -> `InventoryStore.upsertMany` -> `Gateway.recordMutations` -> `recordMutationsBatch` | one choice per import + `stockKind` on create items |

**Found while tracing:** `Gateway.recordMutations` rebuilds each item with four fields, so `stockKind` set by the store would have been dropped silently and every import would have stayed `receipt`. It now carries the field.

## Decisions (veto any)
- **D-F4b-1 Add sheet: nothing preselected.** Two full-width rows (title + one sentence), shown only when the typed opening stock is a whole number above 0. Save refuses with a message until one is picked, and reopens Advanced so the question is visible. A default would rebuild the CA-3 mistake silently. Rejected: `SegmentedPill` (no room for the "right now" wording, elides at large font, no keyboard or screen-reader support).
- **D-F4b-2 Import: one choice per import, nothing preselected** (owner, 2026-12-30, after review; replaces the first build's preselected "already had"). Asked only when the import will CREATE at least one product with stock. Until picked, the primary button is off and reads "Pick stock source", so the reason is visible even when the question is scrolled away. `""` means "not picked" in the dialog only: it is passed on as `undefined`, because `upsertMany` refuses `""` (an import with no stocked new product would otherwise do nothing). Trade-off: one extra tap on every import that adds stock; in return freshly bought goods are never booked as opening by not looking.
- **D-F4b-3 `stockKind` stays optional below the UI.** Planner, store and Gateway accept its absence (server default `receipt`): `DataModel.onAddProduct` and queued writes from an older build keep working. The planner refuses any value other than the two (`bad-stock-kind`); the flow requires one only when stock > 0.
- **D-F4b-4 Positional parameter added LAST** (`addProduct(..., callback, stockKind)`, `upsertMany(records, callback, stockKind)`), the `recordDelta` convention: no existing caller changes.
- **D-F4b-5 Per-row kind in the sheet: not built.** A vendor with mixed rows imports two files. A column is the upgrade if someone asks.
- **D-F4b-6 Nothing else changes:** history row, Activity text and batch note stay as they are.

## Deploy order
F4a functions must be live before this client. They are: `deployed-main` = `a8127e1` (the F4a merge) and its "Deploy to Firebase" job succeeded. This PR changes no function, rule or index. An older server would ignore `stockKind`: rows stay `receipt`, nothing fails, nothing warns.

## Not in this slice
S4c (printable register with the "Opening stock entered" column), S2e-2 pickers, F2, IM1, raised stock on import overwrite (KNOWN-ISSUES 292).
