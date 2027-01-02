# P1 S4c-1: export the stock register as a spreadsheet (plus F6 net supplies)

Parent: `../CA-QUESTIONS.md` CA-1, CA-2, CA-3, rows F6 and S4c. Server unchanged.

## 1. Why this slice
PR #254 closed S2e-2. Open P1 rows: S4c print/export, F6, F8, F11, F17, S3 `batchRef` then F7. The repo's own
order after S2e-2 is "F6 + S4c" (F4 design notes). CGST Rule 56(2) is only met if the register can be produced on
demand; today it can only be looked at on a phone.

| Option | Verdict |
|---|---|
| Spreadsheet (.xlsx) through the existing `XlsxService.writeAnalysisWorkbook` | **This PR.** No C++, no server, logic fully testable. CA-2 accepts a spreadsheet as the electronic form. |
| PDF in the same PR | **S4c-2, later.** Needs new C++ (QPdfWriter). CI runs no C++ tests and the session may not build, so it would ship unverified. |
| F6 only | Too small; nothing new can be produced on demand. |

Cost of the split: no "page n of N" and no fixed print layout until the PDF. To print today: open the file, print
landscape.

## 2. Decisions (veto any)
- **D1 Export what is on screen.** Same period, same "Show all products" switch, same server answer. No second
  read of the ledger, so it works offline. The sheet says when the data was read.
- **D2 Columns:** Product, Product ID, Opening balance, Opening stock entered, Receipts, Customer returns,
  Supplies, Net supplies (supplies less returns), Lost, Stolen, Destroyed, Written off, Gift, Free sample, Stock
  gain, Stock shortage, Closing balance, Remarks. Net supplies is derived and is not part of the closing sum.
  Product ID separates two products with one name. No totals row (units differ between products).
- **D3 Header:** business name = workspace name. **GSTIN and address are blank lines to fill by hand.** The app
  has no GSTIN field, and the only stored address is the signed-in person's own profile, which would be wrong on a
  manager's export. A wrong address on a statutory record is worse than a blank.
- **D4 Authentication:** blank "Authenticated by (name, designation)", "Signature", "Date". The app claims no
  digital signature (Rule 56(15) stays the vendor's step).
- **D5 Refuse rather than export a wrong register:** role without `importExport`; no answer on screen; nothing to
  list; a product row the phone could not read; a quantity under a ledger kind this app version does not know; a
  row whose columns do not add up to its closing balance.
- **D6 Warn, do not refuse:** ledger rows the server could not classify (permanent, refusing would block the
  register for ever) and products where ledger and stock count differ. Both are written on the sheet, the second
  also in Remarks.
- **D7 Unfinished period:** if the data was read before the period ended, the sheet says so.
- **D8 Text cells are made inert.** QXlsx turns a string starting `=` into a formula and `mailto:`/`http://` into a
  link. Product and business names are user data: prefix a space on a leading `= + - @`, split link schemes, drop
  control characters.
- **D9 Quantities are numbers** (3 decimals at most), so the sheet can be summed and filtered.
- **D10 F6 on the phone:** an opened product row with returns also shows "Net supplies". Gain and shortage are
  already separate there (In / Out of Adjustment), never netted.

## 3. Shape
`qml/helper/StockRegisterExport.js` (pure): `build(body, win, opts)` -> `{ ok, sheets, suggestedName }` or
`{ ok:false, text }`. `StockRegisterPage.qml` adds one button and emits `exportRequested(payload)`.
`Main.qml` writes the workbook and reuses `_deliverExport` (share sheet on phone, open on desktop).

## 4. Not in this PR
PDF and page numbers (S4c-2), HSN column and tenant GSTIN/address (P2), value columns (F7), F8, F11, F17, and the
same formula hole in the older exports (C++, see KNOWN-ISSUES).
