# Indian tax rules that touch Karobar

Checked 2026-11-30. This is a research map made by Claude acting as a CA-style reviewer. It is **not professional advice**.
Reasoning, confidence and links are in [`CA-QUESTIONS.md`](CA-QUESTIONS.md) (`CA-n` = question, `F-n` = follow-up in
its section 8, `S-n` = source in its section 9). `KI` = [`KNOWN-ISSUES.md`](KNOWN-ISSUES.md) item.

**Assumed user:** a small Indian trader or retailer with one place of business, who may be unregistered, under
composition, or regular. The app keeps stock and orders and computes order totals with tax. It issues no GST invoice,
records no payment and files no return.

## 1. GST

| Rule | What it asks | Applies to | App today (read from code) | Gap | Where |
|---|---|---|---|---|---|
| s.22(1), notifications | Register above the turnover limit | all | No registration status stored | Cannot apply any rule below by status | CA-20 (F14 declined) |
| s.32(1), s.10(4), s.31(3)(c) | Unregistered and composition vendors collect no tax | unregistered, composition | Any vendor can add 0 to 100% tax to an order; the export labels it "Tax Collected" even on pending orders | **High** | CA-20, F17, KI 217, 218. F14 declined 2026-12-01: accepted risk |
| s.35(1)(c), Rule 56(2) | Stock account: opening, receipt, supply, losses, gifts, balance | registered (Rule 56(2) not composition) | Server-written ledger; register server and phone page built | Server half of the `opening` kind built (PR #240, dormant); the add-product question and import are F4b; printed layout decided: own column between Opening balance and Receipts; no print yet; ITC-01 invoice details not captured (KI 275) | CA-1 to CA-3, F4, F6 |
| s.35(6) | Goods not accounted for are taxed as supplied (ss.73, 74, 74A) | registered | Reasonless negative adjustment; delete with stock; damaged return writes nothing; Edit Product reason is not on the ledger row | **High** | CA-4, CA-8, CA-13, F1 to F3, KI 210, 216 |
| s.17(5)(h) | Reverse credit on lost, destroyed, written off, gifted, sampled goods | regular | Value is the product's cost of unknown tax status; no purchase tax data | No credit figure | CA-9, CA-10, F7, KI 212 |
| Circular 92/11/2019, Schedule I | Gifts and samples: credit blocked unless the transfer is a taxable supply; bundled free items are not gifts | regular | Free text reason only | Helper text | CA-11, CA-12, F5 |
| Rule 56(8) | No overwriting; log of edits | registered | Append-only; no link from correction to corrected row | Add link | CA-14, F9, KI 213 |
| Rule 56(15), Rule 57 | Signed electronic records, restorable back-up, produce on demand | registered | No export of the register; no back-up setup in the repo | **High** | CA-2, CA-14, F6, F10, KI 213 |
| s.36 | Keep records 72 months from the annual-return due date | registered | Ledger never deleted | None. Any future tenant delete or expiry rule needs a retention hold | CA-14 |
| s.35(1) proviso, Rule 56(5)(c), (7) | Accounts per place of business, including godowns | multi-place | One stock figure per product | Not supported; say so | CA-17, F11, KI 214 |
| Rule 56(12), (13) | Production and service-consumption accounts | manufacturers, services | None | Not supported; say so | CA-16, F11, KI 214 |
| s.34, s.15(3)(b) (new from 1 Nov 2026) | Lower value or tax only through a credit note, buyer reverses credit; time limit | regular | Price or discount edit lowers order tax silently | Hint and separate export | CA-22, F16, KI 220 |
| s.31(7), s.143, Rule 55 | Approval, job work, challan movements and their time limits | when used | No such movement | Later | CA-18, F12 |
| Supplier credit notes (portal IMS) | Accept, hold or reject; declare credit reversed | regular | No purchase-return movement | Later | CA-19, F12 |
| s.18(1), 18(4), 29(5) | Stock figures when registration starts, switches to composition or ends | on change | No stock-on-date valuation | Later | CA-25, F18 |
| HSN digits, rate slabs | HSN on invoices and returns; rates change | registered | One free rate per line; no HSN; no CGST/SGST/IGST split | Belongs to tax-identity work (P2) | CA-21 |

## 2. Other laws that meet the same screens

| Rule | What it asks | App today | Gap | Where |
|---|---|---|---|---|
| Legal Metrology (Packaged Commodities) Rules, r.2(m), r.18(2) | MRP includes all taxes; never sell a package above it | Tax is added on top of the selling price | **High** if a vendor types the MRP | CA-21, F15 (per product, decided 2026-12-01), KI 219 |
| Income-tax Act 2025 s.62, 58, 63 | Who keeps books, presumptive option, tax audit | Not a set of books | Do not claim to be one | CA-23 |
| Income-tax Rules 2026, r.46(8), (9) | Electronic books accessible in India, daily back-up in India, 7 tax years | Database in `asia-south1`; no back-up recorded | **High** before production | CA-23, F10 |
| s.277, ICDS II | Stock at lower of cost or realisable value, taxes included; FIFO or weighted average | Analysis value reports use costs of unknown tax status | Year-end valuation report | CA-9, CA-10, F7, F18 |
| s.393 (benefit TDS) | 10% TDS on benefits above Rs 20,000 a year to a business person, if the giver is covered | Gifts are recorded without a recipient | Helper text; recipient type later | CA-12, F5 |
| s.186, s.36 (cash) | Cash receipt and expense limits | No payment capture | None now | CA-24 |
| Companies (Accounts) Rules r.3 | Audit trail, daily India back-up (companies only) | Append-only ledger; no back-up recorded | Same as F9, F10 | CA-14 |

## 3. Left to the vendor (the app does not do these)

Tax invoice or bill of supply, e-invoicing, e-way bills, GST returns, credit notes, TDS deduction, income-tax returns.
Keep it that way unless the owner changes the scope; each is a product of its own. The export and any shared order
summary should not look like a tax invoice.

## 4. Not researched or not verified

- Data protection law (customer and staff data): not part of this tax review.
- E-invoicing and e-way bill thresholds: not researched, since the app does neither.
- Sections 76 and 122, the 8-year company retention period, GST form names, where Firestore keeps back-ups: from
  general knowledge.
- Items marked "secondary" in `CA-QUESTIONS.md` section 9 rest on commentary, not the gazette.
- State GST notifications that differ by state.

## 5. Watch

| Item | State on 2026-11-30 | Action when it changes |
|---|---|---|
| s.17(5) relief for free samples and expiry write-offs required by law (GST Council, 8 Oct 2026) | Recommended, not enacted (none found) | F13, update F5 text |
| Post-sale discount rule | In force 1 Nov 2026 (secondary) | F16 |
| Optional annual-return scheme up to Rs 5 crore | Concept note | Re-read CA-15 |

**When to read this file:** before changing order totals, tax fields, import or export, stock movement kinds, product
delete, returns, or anything that deletes or expires records.
