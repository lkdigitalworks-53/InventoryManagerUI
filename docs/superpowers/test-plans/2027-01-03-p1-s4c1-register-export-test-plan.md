# Test plan: P1 S4c-1, stock register spreadsheet export (2027-01-03)

Branch `feat/2027-01-03-p1-s4c1-register-export`, PR #256. Format: Skill 49. Design:
`../specs/2027-01-03-p1-s4c1-register-export-design.md`. No server, rules or C++ change: nothing to deploy beyond
the app build.

## Unit tests
| Cases | What | Runs |
|---|---|---|
| SRX-01..03, 05, 17, 18, 21 (`functions/test/stockRegisterExport.test.js`) | columns, sums, sheet shape, header, authentication lines, numbers, two products with one name | Node, run |
| SRX-06..11 | refusals: role, no or stale answer, nothing to list, unreadable row, unknown kind, row that does not add up (7 ways) | Node, run |
| SRX-12..16 | older server, hidden products, warnings, deleted product, unfinished period | Node, run |
| SRX-19, 20 | text cells never become a formula or link; control characters | Node, run |
| F6-01 | net supplies line, with, without, negative | Node, run |
| `tests/tst_StockRegisterExport.qml` | the same builder in the QML engine | CI |

## Functional, monkey, multiple scenarios
| Cases | What |
|---|---|
| SRX-22 | 300 random ledgers through the real server read model (`lib/stockRegisterMath`): every row exports and ties, using only exported cells |
| SRX-23 | a ledger kind added on the server without a column fails the build |
| SRX-30..35 | real `_buildExport` and `_exportStockRegister` bodies; wiring of page, Main and row |

## Regression tests
| Cases | Pins |
|---|---|
| IE1-2..9, IB-10 | the new export goes through the one gated export sheet; staff get no icon and no file |
| S5E3-26, 27 | the new icon has a spoken name |
| SRW-13, SRW-M | register page callers and state behaviour unchanged |
| full `functions` (3195) and script (1264) suites | nothing else moved |

## E2E, rules
E2E: no new case; no server change, and the endpoint's emulator cases are unchanged. Rules: none changed.
Not covered by any automated test: QXlsx writing the file, the share sheet, and how the page looks.

## On-device test plan
Setup: owner account with at least 3 products. In the current month do one restock, one sale, one return, one
Remove stock (theft) and one Edit Product correction downwards. A spreadsheet app on the phone.

### Happy path
1. Profile, Stock register, This month, Load. An export icon appears top right.
2. Tap it, Excel (.xlsx), save or send it. File name `stock-register_<from>_to_<to>.xlsx`.
3. Open it: header (business name, blank GSTIN and address, period, read time), one row per product, authentication
   lines at the end.
4. For each product: Closing equals the phone's Closing; Opening + in columns - out columns = Closing (use a sum).
5. Open a product with a return on the phone: "Net supplies (sold less returns)" equals Supplies - Customer returns.

### Negative
6. Before Load, and after a failed load: no export icon.
7. Log in as staff: no Stock register row at all (unchanged).
8. Period with no stock history (Last FY in a new shop), Load, export: "There is nothing to export for this period."
9. Have the owner suspend the exporting manager while the export sheet is open: the sheet closes, no file.

### Edge cases
10. Name a product `=1+1`, another `www.x.com mailto:a@b.com`, another in Hindi: cells show text, nothing computes,
    no live link, Hindi readable.
11. Delete a product that had movement (stock 0): it is in the file, Remarks "Deleted product".
12. "Show all products" off then on: the file follows the switch and says how many are not listed.
13. This month (unfinished): header says the period had not ended. Last month: no such note.
14. Airplane mode after Load: export still works.

### Multiple scenarios and monkey
15. Load This FY, switch chip to This month (cached answer), export: the file is for This month.
16. Custom range one day, export; then 2 years back to today.
17. Tap export icon and chips very fast; rotate; background the app with the share sheet open and return.
18. Largest data you have (hundreds of products): note how long the tap takes to open the share sheet.

### Affected areas
| File | Automated | On device |
|---|---|---|
| `StockRegisterExport.js` | SRX-01..23 | 3, 4, 10-13 |
| `StockRegisterPage.qml` | SRX-30..32, SRX-35, SRW | 1, 6, 8, 14-17 |
| `Main.qml` (writer, sheet case) | SRX-33..35, IE1, IB-10 | 2, 9 |
| `StockRegisterRow.qml`, `StockRegisterModel.js` | F6-01 | 5 |

### Regression (by hand)
Orders, Products, Staff and Analysis exports still open the same sheet and produce their files.
