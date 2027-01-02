# Questions for the Chartered Accountant (CGST Rule 56(2) stock register)

Status: **researched and answered by a reviewer, 2026-11-21; re-checked, corrected and extended 2026-11-30 (section 10). Still not sent to a CA.** Every "Answer" line below now holds a *research answer* written by Claude acting as a CA-style reviewer, from the sources in section 9 (the CGST Act text on India Code, Rules 55 to 57, CBIC circulars, the GST Council press release of 8 October 2026, and secondary sources where marked). The one-page map of every tax rule that touches the app is `TAX-RULES-APPLICABILITY.md`. It is **not professional advice and not a CA's answer**. Items marked "Real CA still needed: Yes" should still go to a real CA. The original draft of 2026-11-18 is in git history. The answers in section 1 are still Taher's own product decisions; the review adds a verdict on each.

How to use this document: each question says why we ask, what the app does today (our default), and which piece of work waits for the answer. Questions marked **BLOCKING** stop a feature from being built. Questions marked **VALIDATE** only ask the CA to confirm a default the app already uses; if the CA never answers, the default stays. Please put the CA's answer in the "Answer" line and the date, and keep this file as the record. How to read the research answers: each ends with a **verdict** on our default (KEEP, CHANGE or ADD), a **confidence** (High = verified in the primary text, Medium = reasoned from it, Low = not verified) and whether a **real CA is still needed**. [S1] to [S36] refer to section 9.

Background in two sentences for the CA: Karobar is a mobile inventory and order app for small vendors; it does not issue GST invoices. It keeps an append-only stock ledger (one row per stock movement, written by the server in the same transaction as the stock change, never edited or deleted) so that a stock register in the form of CGST Rule 56(2) can be produced.

What the register must show, as we read Rule 56(2): opening balance, receipts, supplies, goods lost, stolen, destroyed, written off, or disposed of by way of gift or free sample, and the closing balance, including raw materials, finished goods, scrap and wastage. Composition dealers (section 10) are excluded from the rule.

## 1. Decisions already taken (by Taher, not by a CA)

| # | Decision | Date | Note | Review verdict (2026-11-21) |
|---|---|---|---|---|
| T1 | A manual stock correction ("adjustment") is allowed and its reason is optional. | 2026-11-13 | Taher first said "not manual"; he accepted the recommendation that it keeps opening + in - out = closing. See CA-8. | **CHANGE** for negative adjustments: a reasonless shortage is the "goods not accounted for" case of section 35(6). Positive adjustments stay optional. See CA-8. |
| T2 | The value of lost or gifted goods is the product's cost price, stamped by the server. No GST detail is kept on purchases yet. | 2026-11-13 | See CA-9 and CA-10. | **Stopgap, label "approx. cost".** ITC reversal needs the purchase price excluding GST and the GST rate, which the app does not hold. See CA-9, CA-10. |
| T3 | A reason is mandatory where the event is sensitive: loss, theft, destroyed, write-off, gift (at least 3 visible characters). Free sample, adjustment, receipt, sale and return keep it optional. | 2026-11-13 | Based on section 17(5)(h). See CA-11. | **KEEP.** Verified: the 8 Oct 2026 Council recommendation is not yet law, so credit on free samples is still blocked. See CA-11. |
| T4 | The app is built for any kind of vendor, not only the first customer. | 2026-11-13 | See CA-15 and CA-16. | **KEEP with a scope statement:** traders and retailers, single place of business. Manufacturers and multi-place vendors are not supported yet. See CA-16, CA-17. |
| T5 | Imported (CSV or marketplace) orders count as `sale` in the register when the order is completed. | 2026-11-18 | New in slice S2d-2. See CA-7. | **KEEP** and add a visible shortfall flag when stock was short. See CA-7. |
| T6 | Vendors can be regular GST, composition or unregistered; the app serves all three. | 2026-12-01 | See CA-20. | F14 (a GST status setting) was recommended and **declined**, see T9: the app keeps letting all three add tax. |
| T7 | Prices can be entered either way: tax included, or tax added on top. | 2026-12-01 | See CA-21. | **Needs F15**, chosen per product (T10). Today only "added on top" exists. |
| T8 | A stock decrease made in Edit Product must have a reason. Recorded reading of "Force the reason": the reason is mandatory, the loss type is not forced. Replaces T1 for that case. | 2026-12-01 | See CA-8, KNOWN-ISSUES 216. | F1 must also put the reason on the ledger row. Trade-off: the register still shows the decrease as `adjustment`, which is weaker evidence than a named loss type. |
| T9 | No app-level tax setting. Tax stays on the product, and the vendor decides whether a product carries tax. | 2026-12-01 | See CA-20. | **Accepted risk, against the recommendation:** the app cannot stop an unregistered or composition vendor from collecting tax (sections 32(1), 10(4)). F14 declined. The one-line note under the product's *Taxable* switch is approved (built with F15). |
| T10 | Tax included or tax on top is chosen per product. | 2026-12-01 | See CA-21. | **KEEP.** Existing products must keep "on top", and every order line must store the mode it used, or old orders change meaning. |
| T11 | A damaged return records `sales_return` and `write_off`, if feasible (Taher left the call to the reviewer). | 2026-12-01 | See CA-4. | **Feasible.** The `adjustOrder` server rule changes; the app writes the rows only once it sends that operation. |
| T12 | F1: Edit Product decrease needs a reason; "go as per the correct solution" (Taher left the reading to the reviewer). | 2026-12-01 | See CA-8, F1, KNOWN-ISSUES 216. | **Reviewer's call under that delegation: reason mandatory (at least 3 visible characters) and sent to the ledger row; the loss type is NOT forced.** A lowered count can be a count correction, and forcing `loss` or `theft` would label it a loss and imply a credit reversal that did not happen. The picker (S2e-2) nudges a shortage to a named type; that is where a type is chosen. Same as T8, now settled. |

## 2. Questions that BLOCK work

### CA-1 BLOCKING: column layout of the printed register
**Ask:** Which ledger events go in which column? We propose:

| Column | Ledger kinds | Direction |
|---|---|---|
| Opening balance | (computed) | n/a |
| Receipts | `receipt` (purchase, restock, opening stock) | in |
| Customer returns | `sales_return` | in |
| Supplies | `sale` | out |
| Lost, stolen, destroyed, written off, gift, free sample | `loss`, `theft`, `destroyed`, `write_off`, `gift`, `free_sample`, each kept visible by type | out |
| Stock correction | `adjustment`, net | in or out |
| Closing balance | (computed) | n/a |

Is this the layout an officer expects? Should customer returns be a separate inward column (as above) or deducted from supplies?
**Why:** The server already returns in and out per kind, so the layout is only presentation. Building the printable register in the wrong layout means rebuilding it.
**Waits:** S4c (printable and exportable register).
**Answer (research, 2026-11-21):** No statutory layout exists. Rule 56(2) prescribes the *content* of the stock account only: opening balance, receipt, supply, goods lost / stolen / destroyed / written off / disposed of by gift or free sample, and the balance of stock including raw materials, finished goods, scrap and wastage [S1]. The proposed columns cover all of that, so the layout is acceptable. Four refinements, none of them legal requirements, all to make the register tie to the returns and survive an officer's questions:
1. Keep customer returns in their own inward column, **and** show a derived line *Net supplies = Supplies - Customer returns*. GSTR-1 lists credit notes in their own tables and GSTR-3B reports the net figure, so the net line is the one to compare with the returns. The register counts quantity and the returns state value, so an exact tie needs a valued register (F7).
2. Split *Stock correction* into two columns, *gain* and *shortage*. Never show only the net: a shortage is what an officer tests (see CA-8).
3. Add a *Returns to suppliers* column once CA-19 is built, and an *Opening stock entered* column (between Opening balance and Receipts, decided 2026-12-09, see CA-3) once F4 is built.
4. Keep every outward kind visible by type, as proposed (gift and free sample are taxed differently, see CA-11 and CA-12).
**Verdict on our default:** KEEP, with the refinements above. **Confidence:** High on content, Medium on presentation. **Real CA still needed:** No for legality; show the CA one real printout once the page exists.
**Basis:** [S1]. Unblocks S4c (print layout) provisionally.

### CA-2 BLOCKING: period and form of the register
**Ask:** (a) Which periods must be producible: month, quarter, financial year, any date range? (b) Is one register per product enough, or must it be grouped by HSN code or by goods category? (c) Is a PDF or a spreadsheet export acceptable, and does it need a signature or a certification line?
**Why:** The app computes a per-product register for any date range using fixed IST midnights. Grouping or a different form changes what S4c builds.
**Waits:** S4c. (The phone register page, S4b-2, was built on 2026-11-20, PR #209: Opening, In, Out and Closing per product. F6 changes apply to it as well.)
**Answer (research, 2026-11-21):** (a) No period is prescribed. What the law needs is an account that can be produced on demand (Rule 56(18), Rule 57(2)) [S1][S2]. Month and quarter match GSTR-3B and the quarterly option, the financial year matches the annual return, and a custom range is what an audit asks for, so keep all four. (b) Per product is the right working unit. Rule 56(2) is not organised by HSN code or category. HSN grouping is useful because the annual-return summaries are HSN based, so offer HSN as a column and filter, not as the structure; it needs the pending tax-identity work (P2) to hold the HSN. (c) No form is prescribed, so a PDF for printing and a spreadsheet for data are both fine. One point to add: electronic records must be authenticated by a digital signature (Rule 56(15)), and on demand must be produced "duly authenticated" in hard copy or any electronically readable format (Rule 57(2)) [S1][S2]. Rule 56(15) literally asks for a digital signature, so a hand-signed printout alone does not meet its words. Cheapest safe design: the app exports an ordinary PDF that the vendor can sign with their own digital signature certificate in any PDF signer; the app needs no certificate handling. Also put a line *Authenticated by (name, designation), date* on the printout and a header with legal name, GSTIN, address of the place of business (Rule 56(5)(c)), period, time generated and page n of N.
**Verdict on our default:** KEEP (a) and (b); ADD the authentication line and header to (c). **Confidence:** High on (a) and (b), Medium on (c). **Real CA still needed:** Yes, one narrow point: is a signed printout accepted in practice instead of a digital signature certificate on every export?
**Basis:** [S1][S2]. Unblocks S4b-2 layout and S4c provisionally.

### CA-9 BLOCKING (for valuing losses): is the cost tax-inclusive or tax-exclusive?
**Ask:** To reverse input tax credit on lost, stolen, destroyed or gifted goods, which value do you need: the purchase price excluding GST, or including it? Does the register need the GST rate and the tax amount per row, or only the taxable value?
**Why:** Purchases in the app carry no GST detail today, so the product "cost price" may or may not include tax. We stamp that figure on loss rows. If the CA needs tax-exclusive value and rate, the product and purchase screens need a tax field first.
**Waits:** S2e-2 (pickers that record loss and gift) and the value column of the register.
**Answer (research, 2026-11-21):** Section 17(5)(h) blocks input tax credit on goods lost, stolen, destroyed, written off or disposed of by gift or free sample, so credit already taken on those goods must be reversed. The amount reversed is the credit *actually availed* on the purchase, a tax amount per tax head (CGST, SGST, IGST, cess), declared in GSTR-3B Table 4(B)(1) [S10]. Therefore the base is the purchase price **excluding GST**, and the GST rate (or the tax amount) of the purchase invoice is needed. If the vendor bought without credit (unregistered supplier, composition supplier, or credit not claimed) the reversal is nil. For stock valuation the same split applies: cost excludes GST when the credit is claimed and includes it when it is not. Rule 56(2) itself needs no value, rate or tax amount per row; those are for the reversal.
Income tax uses a different base: inventory is valued at the lower of cost and net realisable value, and section 277 of the Income-tax Act 2025 requires the figure to include taxes and duties [S26]. The two laws therefore need the same three facts kept apart (price before tax, GST rate, whether credit was claimed), from which both figures can be derived.
So a single "cost price" of unknown tax status cannot produce the reversal figure. It is fine as an *approximate cost* label; it must not be presented as "ITC to reverse". Partial damage (value reduced, not zero) is litigated: reversal "to the extent of the loss in value" has been upheld in a recent ruling [S13]; this is the one part to put to a CA.
**Verdict on our default (T2):** CHANGE, later. Keep the cost stamp as a stopgap labelled "approx. cost"; add a purchase GST rate and an "ITC claimed" flag on the purchase batch before any ITC figure is shown. **Confidence:** High on the law, Medium on partial-loss cases. **Real CA still needed:** Only for partial loss and expiry cases.
**Basis:** [S10][S13][S26]. Blocks S2e-2 only for the ITC figure, not for recording the events.

### CA-10 BLOCKING (for valuing losses): which cost method?
**Ask:** For valuing goods lost or gifted, is it acceptable to use the product's current cost price, or must it be the actual purchase cost of the batch (FIFO), or a weighted average?
**Why:** Today the value is the product's current cost, which is approximate when the same product was bought at different prices. The FIFO batch cost is available in the app but not wired to the ledger.
**Waits:** S2e-2, S3 (`batchRef`: linking each sale to the batch it consumed).
**Answer (research, 2026-11-21):** GST law prescribes no costing method for the register; Rule 56(2) is quantity led [S1]. For the reversal, what matters is the tax on the invoice(s) the lost units came from. So the batch the units came from (FIFO or specific identification) is closest to "actual"; weighted average is the usual accounting fallback when units cannot be traced to an invoice (for income tax, ICDS II allows specific identification, FIFO or weighted average, not LIFO, used consistently; it does not bind an individual or HUF who is not liable to tax audit) [S27]. The product's current cost price is only an estimate: it moves whenever the vendor re-prices.
**Verdict on our default:** CHANGE, later. Stamp the value from the FIFO batch(es) the units belong to, in the same server transaction, and fall back to the product cost when no batch exists. This needs the batch to carry the purchase GST rate (CA-9). **Confidence:** Medium. **Real CA still needed:** Yes if the CA prefers weighted average; whichever is chosen must be used consistently and written down.
**Basis:** [S1][S27]. Unblocks S2e-2 with the product-cost stopgap.

## 3. Questions that VALIDATE a default

### CA-3 VALIDATE: opening stock of a new product
**Ask:** When a vendor creates a product with starting stock, is it acceptable to show that quantity inside "Receipts", or must it be a separate "Opening balance" entry?
**Why:** The ledger has no `opening` kind, so it is stored as a `receipt` (same as before). The register cannot tell it from a purchase. A separate kind is a small server change, but it must be decided before the register is printed.
**Default:** `receipt`.
**Answer (research, 2026-11-21):** Rule 56(2) lists *opening balance* and *receipt* as separate particulars [S1]. Stock a vendor already had when they started using the app is not a purchase of the period. If it is booked as a receipt, the Receipts column exceeds the purchases in the purchase register and inward returns, and the first period shows a difference an officer will ask about. This is a reconciliation argument, not a statutory one. A dated stock figure is also needed on a change of registration status: credit on stock held when registration starts (section 18(1), claimed in FORM ITC-01), and payment on stock when moving to composition (section 18(4)) or on cancellation (section 29(5)) [S15] (see CA-25).
**Verdict on our default:** CHANGE. Add a ledger kind `opening` (stock in). Product creation asks one question: "Stock you already had" (opening) or "Just bought" (receipt). In the register, `opening` dated before the period start sits inside the Opening balance; inside the period it is a separate line *Opening stock entered*. Cost today is low: the app is still in dev state, so there is no existing data to migrate. **Confidence:** Medium. **Real CA still needed:** Yes, a quick confirmation. Note this reverses the earlier design decision Q2 ("initial stock is a receipt").
**Basis:** [S1]; reconciliation reasoning.
**Re-checked 2026-12-09 (owner asked for the CA's view; sources [S1], CBIC Rule 56 text, Rule 40 and FORM GST ITC-01, section 18, accounting-software migration practice):**
- *Is the reversal of Q2 right?* Yes. Rule 56(2) names "opening balance" and "receipt" as separate particulars (CBIC portal text). Stock brought in at go-live is a balance brought forward on a date, not a purchase. No rule forbids booking it as a receipt, so this is a defensibility argument, not a prohibition: the Receipts column should equal purchases plus inward returns when an officer or the CA ties it to the purchase register and GSTR-2B. Accounting software does the same (Tally's migration steps enter opening stock as an opening balance at the start date). Confidence raised from Medium to Medium-High. It is research, not a signed opinion of a practising CA; a five-minute look at the printed layout (not the build) before the first production tenant is still the right control, and it no longer blocks F4b.
- *Layout of an opening line inside a period (S4c), owner question B:* **its own column, "Opening stock entered", placed between Opening balance and Receipts. Not inside Receipts, not folded into Opening balance.** Arithmetic: Opening + Opening entered + Receipts + Customer returns - Supplies - Other outwards +/- Correction = Closing. Reasons: (1) Receipts then still ties to purchases, the whole point of CA-3. (2) Folding it into the period's Opening balance would make that balance differ from the previous period's closing (there is none) and hide a figure the vendor typed in mid-period. (3) The column is zero for almost every row after a product's first period, so it costs print width only on the first page of a new business. (4) It matches CA-1 refinement 3 ("an *Opening stock entered* line"). This keeps the owner's layout rule ("Receipt = one column holding several types") true: `opening` is not a type of receipt. The phone page already lists it as its own line.
- *Date of the line:* the row carries the server time of entry. "Stock you already had" therefore means the count at the moment the product is created; say that in the dialog (F4b).
- *Not covered by `opening` (new, KNOWN-ISSUES 275):* credit on stock held when registration starts (section 18(1), FORM GST ITC-01, within 30 days) needs invoice-wise details (supplier, invoice number and date, quantity, tax), inputs only on invoices not older than one year, and a CA or cost-accountant certificate above Rs 2 lakh of credit [S15]. The app stores none of that per opening line. `opening` gives the dated quantity; it is not an ITC-01 workpaper.

### CA-4 VALIDATE: damaged customer returns
**Ask:** A customer returns goods and they are damaged. Do we record (1) a return in and then a destroyed or written-off row out, or (2) nothing?
**Why:** Today nothing is recorded for the damaged part (design item K10). Stock is not raised for a damaged return, so the register does not show stock that is not on the shelf (the first draft said it did; corrected in the 2026-11-21 review), but supplies stay gross and the written-off units never appear.
**Default:** no row.
**Waits:** S2e-2 (return screen choice).
**Answer (research, 2026-11-21):** Record (1): a return in, then a write-off out, with a reason. Correction to the question's own "Why": the code does **not** credit stock for a damaged return (DataModel.qml, `restock = condition !== "damaged"`; stock "already reflects the sale"), so the register does not show stock that is not on the shelf. The real gaps are different: (a) Supplies stay gross although the customer got a refund or credit note, so the register no longer ties to GSTR-1 net supplies; (b) the damaged units never appear in the *written off* column, so there is no evidence for the credit reversal that section 17(5)(h) may require on written-off goods.
Right record: `sales_return` +N, then `write_off` (or `destroyed`) -N, valued at cost, reason filled by the app ("Returned damaged - order X"). Closing stock is unchanged, supplies net correctly, and the loss is visible.
Credit effect: CBIC Circular 72/46/2018 (return of time-expired goods) says that when returned goods are destroyed, the credit on them must be reversed under section 17(5)(h) [S17]. It was written for expired drugs, but the reasoning is general. Goods that come back damaged and are repaired or sold at a lower price are not destroyed, and a plain reversal does not follow from the circular.
**Verdict on our default (no row):** CHANGE. **Confidence:** High on the register logic and on destroyed returns, Low on partly damaged goods. **Real CA still needed:** Only for partly damaged goods that are kept or sold cheaper.
**Basis:** code check (`DataModel.qml`, `_tryAdjustOrder`, `restock = (condition !== "damaged")`); [S4][S17]. This is slice S2e-2 (return screen).

### CA-5 VALIDATE: reopened order and rolled-back exchange
**Ask:** When a completed order is reopened, the sale is reversed. Should that appear as a customer return (stock in, supplies reduced) or as a stock correction? The same question for an exchange that failed halfway and was rolled back.
**Why:** We record both as `sales_return`, which keeps supplies correct. If the CA wants them under stock correction, one string changes in each path.
**Default:** `sales_return`.
**Answer (research, 2026-11-21):** Keep `sales_return`. Reversing a completed order cancels the sale: supplies fall, goods come back (or never left), and returns net against supplies the same way a credit note does in GSTR-1. A sale followed by a return nets to nil, which is what the register should show for a rolled-back exchange. Refinement: keep the reason text explicit ("Order reopened", "Exchange rolled back") and show the *Net supplies* line (CA-1). A reopening after the invoice is reported needs a credit note, not a silent cancellation (section 34(1): goods returned, or value or tax found too high). The tax can be reduced only if the credit note is declared by 30 November after the financial year, or the date of the annual return if earlier, and only if the buyer has reversed the credit or the tax was not passed on (section 34(2)) [S15].
**Verdict on our default:** KEEP. **Confidence:** Medium-High. **Real CA still needed:** No (low priority).
**Basis:** [S1]; reasoning.

### CA-6 VALIDATE: when does a sale leave stock?
**Ask:** Is stock considered supplied when the bill or order is completed (our rule), or at dispatch or delivery?
**Why:** The ledger row is written when the order is completed. Orders that stay open for days would be counted on a different date than a dispatch-based register.
**Default:** at completion.
**Answer (research, 2026-11-21):** Keep "at completion", with an operating rule the app should state in its help text: complete the order when the goods are handed over or dispatched. The law requires the invoice before or at the time of removal of goods (section 31(1)(a)) [S15], so a bill raised at hand-over or dispatch and a stock-out at completion agree. The two diverge only when a vendor completes late (register lags the physical removal) or bills early (register shows goods gone that are still in the shop). Goods sent on approval or for job work are a separate case (CA-18).
**Verdict on our default:** KEEP, plus a one-line hint in the Complete flow. **Confidence:** Medium. **Real CA still needed:** No.
**Basis:** [S15]; reasoning.

### CA-7 VALIDATE: imported orders
**Ask:** Orders imported from a file or a marketplace and then completed: do they count as supplies on the completion date, like any other order?
**Why:** Until slice S2d-2 these were recorded as stock corrections, understating supplies. S2d-2 now records them as `sale`. The quantity that actually left stock can be smaller than the order when stock was short; the register records what actually left, not the order quantity.
**Default:** `sale`, actual quantity.
**Answer (research, 2026-11-21):** T5 is right: a completed imported order is a supply, recorded as `sale`. The caveat the question already notes is the important one. When stock is short the code deducts only what exists, so the invoice says N units and the register says fewer. That is a mismatch between supplies per the invoice (what GSTR-1 shows) and supplies per the register, and it also means goods were sold that the books never received (an unrecorded purchase). Negative or short stock is a classic audit flag.
**Verdict on our default:** KEEP `sale` at the actual quantity, **ADD** a visible shortfall: a flag on the completed order ("short by X units, stock was not enough") and a register exception line, so the vendor fixes the missing receipt instead of the gap staying silent. **Confidence:** Medium. **Real CA still needed:** Yes: must register supplies equal the invoiced quantity even if stock would go negative?
**Basis:** [S1]; reasoning; the clamp behaviour is in the S2d-2 design.

### CA-8 VALIDATE: stock corrections
**Ask:** Is a net "stock correction" column with an optional reason acceptable, or must each correction be classified (for example excess or shortage found on physical verification), with a reason always?
**Why:** Taher chose optional. A product edited in the form produces a correction row without a reason, and deleting a product that still has stock writes an unvalued correction (known limit).
**Default:** optional reason, net column.
**Answer (research, 2026-11-21):** This is the most important finding of the review. Section 35(6) says: *subject to section 17(5)(h)*, where a registered person fails to account for goods, the proper officer determines the tax on the goods not accounted for **as if they had been supplied** [S4]. Goods that are lost, stolen, destroyed, written off, gifted or given as free samples are carved out by that "subject to" and only lose their credit. A shortage that is booked as a bare, reasonless `adjustment` is exactly the "not accounted for" case. The sub-section sends the demand to section 73, 74 or 74A (74A added by Act 15 of 2024, from 1 November 2024) [S15]. Courts have used those routes rather than confiscation under section 130 [S12]. The exposure is not theoretical: on 19 November 2026 the GST Appellate Tribunal (Prayagraj) upheld tax under section 35(6) on a 5.3 tonne shortage found in a survey, under section 74 with a penalty equal to the tax; the trader had produced no stock register on the day and gave no explanation of the quantity gap [S19] (read through a summarising fetch tool; a CA should read the order).
So optional-reason adjustments (T1) are the weakest point of the current design. Recommendation:
1. A **negative** adjustment needs a reason (at least 3 visible characters, as for the five mandatory kinds).
2. The picker nudges a shortage to the proper kind (`loss`, `theft`, `destroyed`, `write_off`) with a value. `adjustment` stays for count corrections found on physical verification and data-entry errors, with the reason "Physical verification, date".
3. A **positive** adjustment (excess found) stays optional but is nudged to "record a purchase instead".
4. The register shows gains and shortages separately, not net (CA-1).
5. **Code gap found 2026-11-30:** a reason typed in Edit Product does not reach the stock ledger. `InventoryStore.updateProduct` passes it only to the Activity feed and the product history; `Gateway.recordEdit` sends no movement, so the server derives an `adjustment` row with an empty reason and no value. The vendor believes the register holds the explanation and it does not (KNOWN-ISSUES 216). Fix inside F1.

Normal, unavoidable process loss has been treated differently from lost goods for a manufacturer (ARS Steels, Madras High Court) [S34]. Whether that helps a retailer's moisture or handling loss is open; record such a loss with that exact reason so it can be argued.
**Verdict on our default (T1):** CHANGE for negative adjustments; KEEP for positive. **Confidence:** High on section 35(6), Medium on the product design. **Real CA still needed:** Yes: should a shortage found on physical verification be booked as "goods lost" (CA's view) or as a correction?
**Basis:** [S4][S12][S15][S19][S34]; code check. Affects S2e-2.

### CA-11 VALIDATE: which events need a reason
**Ask:** We require a reason for loss, theft, destroyed, written off and gift, because input tax credit is blocked on those under section 17(5)(h), and keep it optional for free samples. Is that the right list? We understand the GST Council recommended on 8 October 2026 removing the block for free samples; is that in force now?
**Why:** If free samples are still ITC-blocked, the reason should be mandatory for them too.
**Default:** mandatory for five kinds, optional for free sample.
**Answer (research, 2026-11-21):** The claim in the question is **verified, and it is not in force**. The 57th GST Council met on 8 October 2026. Its press release (para 9) recommends amending section 17(5) to remove the credit restriction on, among others, **free samples** and on **goods destroyed or written off on expiry of shelf life as required by law** [S6]. The same release says recommendations take effect only through circulars, notifications or law amendments. Section 17(5) is in the Act itself, so it needs an Act amendment; as of 30 November 2026 I found none enacted, and commentary says the same, adding that no relief is expressly proposed for gifts and that the interaction with Schedule I is left open [S7][S35]. Until the Act changes, credit on free samples, gifts and written-off goods stays blocked and no one should claim it in advance.
Two points the draft missed: (i) the expiry relief is narrow, only where destruction is required by law (for example food or drug rules), not every expired item; (ii) no GST provision requires a "reason" as such. The reason is our evidence policy.
**Verdict on our default (T3):** KEEP: reason mandatory for loss, theft, destroyed, write-off and gift; optional for free sample. The trade-off to decide: free-sample credit is still blocked today, so by the policy's own logic the reason could be mandatory; the cost is friction on a high-volume event. A one-tap preset reason ("Sample distribution") would give both. When the amendment is enacted, add a structured sub-reason for expiry write-offs ("expired, destruction required by law") because only those would get relief. **Confidence:** High (primary source). **Real CA still needed:** Only for the effective date once enacted.
**Basis:** [S6][S7][S35].

### CA-12 VALIDATE: gifts
**Ask:** Does a gift row need the recipient as a separate field (employee, related person, customer) and the value limits that decide whether the gift is a taxable supply, or is a free-text reason enough?
**Why:** Gifts to related persons can be supply under Schedule I, and gifts to employees up to Rs 50,000 a year are outside it. A structured recipient field is a screen and schema change.
**Default:** free-text reason.
**Waits:** S2e-2.
**Answer (research, 2026-11-21, corrected 2026-11-30):** For the *register*, a free-text reason is enough: Rule 56(2) only needs "gift" as a category [S1]. The tax questions sit around it:
- **Normal rule:** a gift or free sample made without consideration is not a supply, so no output tax, and the credit on it is blocked (section 17(5)(h); Circular 92/11/2019) [S9][S15].
- **Exception (the first version of this answer missed it):** where the free transfer is itself a supply under Schedule I, tax is payable on it and the credit **is** available [S9]. Schedule I covers a permanent transfer of business assets on which credit was availed (entry 1) and supplies between related persons (entry 2) [S15]. How entry 1 applies to ordinary stock given away is open, and commentary on the 57th Council asks for it to be clarified [S35].
- Gifts by an employer to an employee up to Rs 50,000 in a financial year are not a supply (proviso to Schedule I, entry 2). Above that the **whole** value is treated as a supply on the prevailing reading, because employer and employee are related persons [S11][S15].
- **Income-tax TDS (not GST):** a benefit given to a business person, such as a dealer gift or free goods, above Rs 20,000 in a year attracts 10% TDS, deducted by the giver [S28]. As we read the definition, an individual or HUF giver is covered only if the previous year's turnover exceeded Rs 1 crore (business) or Rs 50 lakh (profession) [S28]. Gifts to ordinary consumers are outside it.
- **Free items bundled with a sale are not gifts.** Buy-one-get-one and free-with-purchase offers are one supply (composite or mixed) and the credit is *not* blocked (Circular 92/11/2019) [S9]. If a vendor records such an item as `gift`, it wrongly suggests a reversal. Free items given with a sale belong on the order as lines.
**Verdict on our default:** KEEP free text; ADD (now) helper text on the gift picker covering the points above; ADD (later) an optional recipient type (employee, business contact, customer, other) so yearly per-person totals can be shown. **Confidence:** High on the circular and the Act, Medium on TDS, Low on Schedule I entry 1 for stock. **Real CA still needed:** Yes: Schedule I entry 1, gifts above Rs 50,000, related persons, TDS.
**Basis:** [S1][S9][S11][S15][S28][S35]. Affects S2e-2.

### CA-13 VALIDATE: deleting a product that still has stock
**Ask:** If a vendor deletes a product with stock on hand, should the app force a classification (written off, destroyed, other) and a reason, with a value?
**Why:** Today the disappearance is recorded as an unvalued correction. Valuing it is needed for any credit reversal.
**Default:** unvalued correction.
**Answer (research, 2026-11-21):** Yes, force a classification. A product with stock that is deleted makes goods disappear; booked as an unvalued `adjustment` it is the "not accounted for" case of section 35(6) (see CA-8) [S4]. Recommendation: refuse to delete while stock is above zero until the vendor clears it through a classified movement (sold, written off, destroyed, lost, stolen, gifted, returned to supplier) with a reason and the cost value; deleting a product with zero stock stays one tap. This is the simplest robust rule and avoids a second picker inside the delete flow.
**Verdict on our default (unvalued correction):** CHANGE. **Confidence:** High on the principle. **Real CA still needed:** No.
**Basis:** [S4]. Lands in S2e-2.

## 4. Scope questions (may change which vendors the app supports)

### CA-14: records, corrections and retention
**Ask:** (a) How long must the stock register be kept? We believe 72 months from the due date of the annual return; please confirm. (b) Rule 56 says entries are not erased and a wrong entry is struck out under attestation and replaced. The ledger is append-only; a mistake is fixed by a new opposite row with a reason. Does that satisfy the rule? (c) Is an electronic register acceptable if it can be printed on demand?
**Default:** append-only, corrections by a new row.
**Answer (research, 2026-11-21):**
(a) Confirmed. Records must be kept until 72 months from the **due date of furnishing the annual return** for the year of the accounts (section 36) [S3]. Example: the annual return for FY 2026-27 is due 31 December 2027, so keep to 31 December 2033 (an extension of the due date moves it). If an appeal, revision, proceeding or investigation is pending, keep until one year after final disposal or the 72 months, whichever is later. The app never deletes ledger rows (rules block writes, no delete function, no expiry rule, checked). Do not add a tenant-delete or an expiry rule without an export and a retention hold.
(b) Rule 56(8): entries must not be erased or overwritten; an incorrect entry other than a clerical one is scored out under attestation and the correct entry recorded; for electronic records a log of every entry edited or deleted is kept [S1]. Append-only with a correcting opposite row satisfies this in substance. Strengthen it: store on the correcting row a link to the row it corrects (`reversesRowId`; no such field exists today) plus who, when and why, and print a corrections annex.
(c) Yes: an electronic register is allowed (section 35 proviso, Rule 56(15), Rule 57) [S1][S14]. Rule 57 has three sub-rules: keep a proper electronic back-up that can restore the records in reasonable time; produce them on demand, authenticated, in hard copy or a readable electronic format; and on demand give file details, passwords, an explanation of codes, access information and a printed sample [S14]. **Correction 2026-11-30:** the first version said Rule 57 also asks for an audit trail with links to source documents, a record layout, a data dictionary and record counts. It does not; the edit and delete log is Rule 56(8). **Server location, now answered:** GST rules do not require it, but the Income-tax Rules 2026, rule 46(8), require electronic books to stay accessible in India with a back-up on servers physically in India, updated daily [S24], and the Companies (Accounts) Rules say the same for companies, together with an audit trail that cannot be switched off [S25]. The database region is `asia-south1` (Mumbai); no back-up or point-in-time recovery setup is recorded in the repo (KNOWN-ISSUES 213).
Income tax and company law can require longer retention than GST (7 tax years under rule 46(9) [S24]; 8 years for companies, from my knowledge). The longest period that applies wins.
**Verdict on our default:** KEEP, with the additions above. **Confidence:** High on the text, Medium on practice. **Real CA still needed:** Yes, one point: the digital-signature wording (CA-2).
**Basis:** [S1][S3][S14][S24][S25]; code check.

### CA-15: composition dealers
**Ask:** Composition dealers are excluded from Rule 56(2). Should the register stay available to them (optional use) or be hidden?
**Default:** stays available.
**Answer (research, 2026-11-21):** Keep the register available. Rule 56(2) excludes persons paying tax under section 10, but section 35(1)(c) still requires *every* registered person to keep a true and correct account of stock of goods [S5]. A composition vendor therefore needs a stock account, just not in the Rule 56(2) form by rule. Watch item: the 57th Council approved in principle an optional annual-return-quarterly-payment scheme for taxpayers up to Rs 5 crore selling only to unregistered buyers; it is a concept note, not law, and nothing in it changes record keeping yet [S6].
A composition dealer must not collect tax from customers or claim credit (section 10(4)) [S15]: see CA-20, which matters more to the app than the register does. Entry into composition needs a stock figure (section 18(4), CA-25).
**Verdict on our default:** KEEP. **Confidence:** High. **Real CA still needed:** No.
**Basis:** [S1][S5][S6][S15].

### CA-16: manufacturers and service-only businesses
**Ask:** The rule also names raw materials, finished goods, scrap and wastage. Do we need a product class (raw material, finished goods, scrap) for manufacturers, and should a service-only vendor with no stock see no register?
**Default:** one product class, register shown to everyone.
**Answer (research, 2026-11-21):** Be explicit that the first release is for traders and retailers. Rule 56(2) names raw materials, finished goods, scrap and wastage; Rule 56(12) additionally requires a manufacturer to keep monthly production accounts (raw material used, goods made, waste and by-products); Rule 56(13) requires a service provider to record goods used per service [S1]. Karobar has no production or consumption movement, so manufacturing support is a new design (kinds such as `consumption`, `production`, `scrap`, plus a product class), not a setting. A service-only vendor holds no stock, so show the register only when at least one stock-tracked product exists, otherwise an empty state.
**Verdict on our default:** CHANGE the *claim*, not the code: T4 ("any kind of vendor") should read "any kind of vendor that trades goods; manufacturers are not supported yet", in the README and onboarding. **Confidence:** High on the rule. **Real CA still needed:** No.
**Basis:** [S1].

### CA-17: more than one place of business
**Ask:** If a vendor has more than one place of business (shop and godown), must the register be kept per place?
**Why:** The ledger and the stock figure are per product, not per location. Per-location stock is a large design, so we ask before it becomes urgent.
**Default:** one register per business.
**Answer (research, 2026-11-21):** Yes, for any vendor with more than one place of business in the registration certificate. Section 35(1) first proviso: where more than one place is specified, the accounts of each place are kept at that place [S5]. Rule 56(5)(c) requires the address of each premises where goods are stored with the particulars of the stock stored there, Rule 56(7) requires books at the principal and every additional place, and goods found at an undeclared place without valid documents are treated as supplied by the registered person (Rule 56(6)) [S1]. The definition of place of business includes a warehouse or godown (section 2(85)) [S15]. A godown must therefore be declared as an additional place of business, and its stock accounted for separately.
**Verdict on our default (one register per business):** KEEP only for single-place vendors: state that limit now in the README and onboarding. Per-location stock plus a stock-transfer movement is a large design; schedule it before any multi-place vendor is onboarded. **Confidence:** High. **Real CA still needed:** No.
**Basis:** [S1][S5].

## 5. What each answer unlocks

| Work | Needs | Status after the 2026-11-21 review |
|---|---|---|
| S4c printable register | CA-1, CA-2, CA-3 | Unblocked provisionally: layout in CA-1 with its refinements; add the `opening` kind (CA-3) first |
| S4b-2 register page | CA-2 (layout only) | Built 2026-11-20 (PR #209); the F6 refinements are open |
| S2e-2 loss, theft, gift pickers | CA-4, CA-9, CA-10, CA-12, CA-13 | Unblocked for recording events (reasons, damaged-return pair, delete-with-stock rule); the ITC figure waits for the purchase GST fields (CA-9) |
| S3 batch link per sale | CA-10 | Unblocked: FIFO batch is the preferred valuation base |
| Defaults stay or change | CA-3, CA-5 to CA-8, CA-11, CA-14 to CA-17 | Answered; changes are listed in section 8 |
| Order totals, export, back-up (section 7a) | CA-20 to CA-25 | Answered; F14 declined (T9), F15 per product (T10), F16 to F18 owner decides; nothing built |

## 6. Suggested way to ask
Only the points below need a CA. Send them as one page; everything else was checked against the sources and can wait.
1. CA-2: is a hand-signed printout accepted instead of a digital signature on the export?
2. CA-3: opening stock entered as its own line.
3. CA-4: credit on partly damaged returned goods that are kept or sold cheaper.
4. CA-7: must register supplies equal the invoiced quantity when stock was short?
5. CA-8: how to book a shortage found on physical verification, and normal handling loss.
6. CA-9, CA-10: partial loss of value; costing method.
7. CA-12: Schedule I entry 1 for stock given away; gifts above Rs 50,000; related persons; TDS on dealer gifts.
8. CA-18, CA-19: presentation of goods out on challan; timing of supplier credit notes.
9. CA-22: how to show post-sale reductions.
10. CA-23: do the app's records count as books under Income-tax rule 46?

## 7. Questions the first draft missed (added by the review, 2026-11-21)

### CA-18 VALIDATE: goods out but not yet supplied (approval, job work, in transit)
**Ask:** Vendors send goods on approval or sale-or-return, to a job worker, or in transit under a delivery challan. Where do these appear in the stock register while no invoice exists yet?
**Why:** Goods sent on approval must be invoiced within six months of removal or at supply, whichever is earlier (section 31(7)); a job worker holds the principal's goods and they come back within one year (inputs) or three years (capital goods) or are treated as supplied (section 143); a challan moves goods without a sale (Rule 55). Checked against the Act and Rule 55 on 2026-11-30 [S15][S16] (job-work periods can be extended by the Commissioner by one and two years). The app has no way to mark goods as "with someone else": they either stay in stock (shelf count differs from the register) or are recorded as a sale too early.
**Default:** record a sale only when the invoice is issued; until then the goods stay in stock.
**Answer (research, 2026-11-21):** The default is safe but incomplete. A later `out_on_challan` movement (stock leaves the shelf, not a supply, comes back or converts to `sale`) would be the clean answer. Low priority for retail, important for job-work and sale-or-return businesses. Rule 56(5)(c) also wants stock in transit to be traceable [S1]. 
**Verdict on our default:** KEEP for now; ADD the movement later. **Confidence:** High on the law, Medium on the design. **Real CA still needed:** Yes, on the register presentation.

### CA-19 VALIDATE: goods returned to a supplier
**Ask:** When goods are sent back to a supplier (wrong item, defect), is a separate *Returns to suppliers* column acceptable, and does the supplier's credit note reduce our input credit in the same period?
**Why:** There is no ledger kind for it. Today it would be booked as `adjustment` or `loss`, both of which misdescribe it and, for `loss`, would wrongly suggest a credit reversal.
**Default:** none (gap).
**Answer (research, 2026-11-21, extended 2026-11-30):** Add a kind `purchase_return` (stock out, optional reason, no credit reversal by itself) with its own register column, and later fields for the supplier's credit note number and date. On the tax side, the supplier's credit note appears in the buyer's Invoice Management System on the GST portal; since the October 2025 tax period the buyer can hold a credit note pending for one tax period and declares how much credit was actually availed and is reversed [S20]. That happens on the portal, not in this app. 
**Verdict:** ADD. **Confidence:** Medium. **Real CA still needed:** Yes, for timing. Not blocked by anything; schedule after S2e-2.

## 7a. Questions about order totals, income tax and registration (added 2026-11-30)

The register is only part of the app's tax surface. The app also computes order totals with tax and exports them. These affect every sale.

### CA-20 BLOCKING (recommended): who may add tax to an order?
**Ask:** May a vendor who is not registered, or who is under composition, show and collect GST on an order?
**Today:** the app has no registration setting. Any vendor can mark a product taxable with any rate from 0 to 100, and the order total adds it (`OrdersStore.computeOrderTotals`).
**Answer (research):** No. An unregistered person shall not collect any amount as tax (section 32(1)), a registered person may collect only as the Act provides (section 32(2)), and a composition dealer shall not collect tax (section 10(4)); a composition dealer issues a bill of supply, not a tax invoice (section 31(3)(c)) [S15]. Tax collected anyway must be paid over to the government and attracts penalty (from my knowledge, sections 76 and 122). Registration thresholds, for the onboarding wording: Rs 20 lakh by section 22(1) (Rs 10 lakh in special category states) [S15]; Rs 40 lakh for goods-only suppliers in many states and a composition limit of Rs 1.5 crore for goods (lower in some states) under later notifications [S33].
**Recommendation:** a workspace setting *GST status: not registered / composition / regular*, asked once. For the first two, tax fields are hidden and order tax is forced to zero (also on import and export). Trade-off: one more onboarding question and a rule in order math, import and the server order checks; without it the app helps a small vendor break section 32. A helper text alone is cheaper and does not stop the error.
**Verdict:** ADD. **Confidence:** High on the law. **Real CA still needed:** No.
**Owner decision 2026-12-01 (T9):** not adopted. No app-level setting; the vendor decides per product. The legal position above does not change: tax collected by someone who may not collect it is payable to the government and open to penalty. A one-line note under the product's *Taxable* switch ("Only a GST-registered, non-composition vendor may charge tax") is the cheapest partial guard. **Approved by Taher 2026-12-01 ("yes"); built together with F15.** It warns; it does not block.

### CA-21 BLOCKING (recommended): are prices tax-inclusive?
**Ask:** When a vendor types a selling price, does it already include GST?
**Today:** tax is always added on top of price minus discount; there is no inclusive option; one rate per line, with no CGST, SGST or IGST split.
**Answer (research):** For pre-packaged goods the printed MRP already includes all taxes (Legal Metrology (Packaged Commodities) Rules 2011, rule 2(m)) and no one may sell such a package above it (rule 18(2)) [S30]. A retailer who types the MRP as the selling price and sets 18% tax gets an order total 18% above the MRP. GST law itself allows either style of pricing.
**Recommendation:** a *prices include tax* switch (default on for retail), tax computed backwards as price x rate / (100 + rate), stored on the order so old orders never change meaning. Trade-off: it touches order math in two places, both order sheets, import, export and tests (size L); the interim step (XS) is a helper text under the price and tax fields saying the tax is added on top. Related and later: the CGST+SGST or IGST split and HSN codes (4 digits for turnover up to Rs 5 crore, 6 above, Notification 78/2020 [S31]) belong to the tax-identity work (P2); the main rate slabs since 22 September 2025 are 0, 5, 18 and 40 percent, with special rates besides [S32], so do not hard-code a slab list without a way to change it.
**Verdict:** ADD. **Confidence:** High on the law, Medium on the design. **Real CA still needed:** No.
**Owner decision 2026-12-01 (T10):** the choice is per product, not one shop switch. Design points still to settle: a product field defaulting to *on top* (so existing products keep their meaning, which replaces the "default on" above); the mode copied onto every order line; one order may mix both modes, so totals and the export must add line by line; the product import and export need the column.

### CA-22 VALIDATE: price or discount changed after a sale
**Ask:** The app lets a completed order's price or discount be lowered, and the order tax falls with it. Is that enough for GST?
**Answer (research):** No, the app changes its own figures only. A reduction after the invoice needs a credit note within the section 34(2) time limit, with the buyer reversing credit where it was taken [S15]. For discounts, the law changed on 1 November 2026 (Finance Act 2026, notified by 03/2026-Central Tax): a post-sale discount leaves the taxable value if a section 34 credit note is issued and the buyer reverses the matching credit; the earlier need for a prior agreement and an invoice link was dropped [S18] (secondary sources; the India Code copy read still shows the old wording).
**Recommendation:** say on the adjustment screen "For GST, issue a credit note for this change", keep the date of the change, and show such adjustments separately in the export. No tax logic.
**Verdict:** ADD. **Confidence:** Medium. **Real CA still needed:** Yes.

### CA-23 VALIDATE: income-tax books, stock value, back-up
**Ask:** Does income tax add duties for a vendor who keeps stock records in the app?
**Answer (research):** Yes, for many. Who must keep books is set by section 62 of the Income-tax Act 2025: specified professions always; others above income of Rs 1.2 lakh or turnover of Rs 10 lakh (Rs 2.5 lakh and Rs 25 lakh for an individual or HUF) in any of the three preceding years [S21]. A small business may instead declare presumptive profit (section 58: turnover up to Rs 2 crore, or Rs 3 crore if cash receipts are at most 5%; 6% of banked and 8% of other turnover); declaring less brings back books and audit [S22]. Tax audit (section 63) starts above Rs 1 crore of business turnover (Rs 10 crore if cash receipts and payments are at most 5%) or Rs 50 lakh of professional receipts [S23]. Electronic books: accessible in India, daily back-up on servers in India, kept 7 tax years (Income-tax Rules 2026, rule 46) [S24]. Closing stock: lower of cost and net realisable value, including taxes (section 277), by FIFO, weighted average or specific identification (ICDS II) [S26][S27].
**Effect on the app:** it is not a full set of books and must not claim to be. If a vendor relies on it for stock records, it needs the India daily back-up (F10), no deletion, and a year-end stock valuation (F18).
**Verdict:** ADD. **Confidence:** Medium (several figures from secondary or summarised text; the gazette text of rule 46 was not read). **Real CA still needed:** Yes: do the app's records count as books under rule 46?

### CA-24 VALIDATE: cash
**Ask:** Should the app warn about large cash amounts?
**Answer (research):** Receiving Rs 2 lakh or more in cash (per day, transaction or event) is barred (section 186, formerly 269ST) with a penalty equal to the amount; a business cash expense above Rs 10,000 in a day to one person is not deductible (section 36, formerly 40A(3)) [S29]. The app records no payment method, so it can neither detect nor cause this.
**Verdict:** KEEP (nothing now). If payment capture is ever added, add the two warnings. **Confidence:** Medium (secondary). **Real CA still needed:** No.

### CA-25 VALIDATE: stock statement when registration changes
**Ask:** Which stock report does a vendor need on starting, switching or cancelling GST registration?
**Answer (research):** Credit on stock held at the start of registration (section 18(1), within the limits of 18(2): invoices not older than one year); payment of the credit on stock and capital goods on moving to composition or to exempt supply (18(4)); and on cancellation, the higher of the credit on stock and capital goods or the output tax on them (section 29(5)) [S15]. The forms (ITC-01, ITC-03, final return GSTR-10) are from my knowledge.
**Recommendation:** a *stock on date* report with quantity, cost before tax, GST rate and credit flag. It needs F7.
**Verdict:** ADD, later. **Confidence:** High on the Act. **Real CA still needed:** No for the report; yes for the filing.

## 8. What the review changes in the product (proposals, nothing built; each needs Taher's decision)

| ID | Change | From | Size | Lands in |
|---|---|---|---|---|
| F1 | A negative `adjustment` needs a reason (3 visible characters); the picker nudges a shortage to `loss`, `theft`, `destroyed` or `write_off` with a value; the Edit Product reason is sent to the ledger row. Decided (T8, settled T12): mandatory reason, type not forced | CA-8, T1 | M: server rule, client sends an explicit movement, delete and import paths decided, parity test | **F1 built 2026-12-05** (branch `feat/2026-12-05-p1-f1-edit-reason-to-ledger`, design D-F1-1..9); the picker nudge to a named loss type stays in S2e-2 |
| F2 | Delete of a product with stock is refused until the stock is cleared by a classified movement | CA-13 | S | S2e-2, built 2026-12-31 (PR #250), phone only: KNOWN-ISSUES 320 |
| F3 | Damaged return writes two rows in one operation: `sales_return` +N and `write_off` -N with an automatic reason. Approved (T11): the `adjustOrder` server rule changes first; the client sends the pair when it moves to that operation (AO2, AO3) | CA-4 | M | server rule built 2026-12-01 (design D-AO-8), client with AO2/AO3 |
| F4 | New kind `opening`; product creation asks "stock you already had" or "just bought"; imports book their starting stock as `opening` (owner, 2026-12-09; changed 2026-12-30: the import asks, nothing preselected) | CA-3 | S server and client, M with the picker | before S4c. **BUILT: F4a (server, read model, mirror) 2026-12-08; F4b (add-product question and import choice) 2026-12-30, PR #246, device check pending** |
| F5 | Helper text on the gift and free-sample pickers (credit blocked unless the gift is a taxable supply, Rs 50,000 employee limit, dealer TDS, free-with-purchase is not a gift); optional one-tap preset reason for free samples | CA-11, CA-12 | XS | S2e-2: one plain help line per kind built 2026-12-31 (PR #250). The tax wording (ITC block, Rs 50,000, TDS) and the preset reason are NOT built |
| F6 | Register layout: net supplies line, gain and shortage columns, authentication line and header (legal name, GSTIN, address, period, page n of N). **BUILT 2027-01-03 in the spreadsheet (PR #256); GSTIN and address are blank lines, page numbers wait for the PDF** | CA-1, CA-2 | S; the header needs the pending tax-identity work (P2) | S4b-2, S4c |
| F7 | Purchase GST rate and "ITC claimed" flag on the batch; value from the FIFO batch; later an "ITC to reverse" helper | CA-9, CA-10 | L | after S3 `batchRef` |
| F8 | Visible shortfall flag on an imported order completed with short stock, plus a register exception line | CA-7 | S | after S2d-2 |
| F9 | `reversesRowId` link on correcting rows and a corrections annex in the print | CA-14(b) | M | later |
| F10 | **HIGH.** Daily database back-up kept in India, a tested restore, and a short description of stored fields and codes (Rule 57(3)) | CA-14(c), CA-23 | S ops | before the first production tenant |
| F11 | State the scope in the README and onboarding: traders and retailers, one place of business | CA-16, CA-17, T4 | XS docs | now |
| F12 | Kinds `purchase_return` (CA-19) and `out_on_challan` (CA-18) | CA-18, CA-19 | M | later |
| F13 | Watch: when the section 17(5) amendment is enacted, add a structured "expired, destruction required by law" sub-reason | CA-11 | XS | when the law changes |
| F14 | ~~Workspace GST status; no tax for not-registered and composition vendors~~ **Declined by Taher 2026-12-01 (T9)** | CA-20 | - | not built |
| F15 | **HIGH.** *Price includes tax* choice **per product** (T10); helper text first | CA-21 | XS text, then L | text now, option with P2 |
| F16 | Credit-note hint on post-sale price or discount changes; separate in export | CA-22 | S | later |
| F17 | Export: do not label tax on uncollected orders "Tax Collected"; fix the "Line Tax" help text (the code taxes the discounted amount) | KNOWN-ISSUES 217 | XS | next export change |
| F18 | Stock-on-date report with cost before tax, GST rate and credit flag | CA-23, CA-25 | M | after F7 |

Suggested order (a recommendation, the owner decides): (1) F1, the cheapest way the app can today leave a vendor exposed (a shortage with no reason); (2) the F15 helper text and F2; F3 follows the order-adjustment operation (AO2, AO3); (3) F10 before any production tenant; (4) F4, F6; (5) F7, F18 and the full F15 with the tax-identity work (P2). The trade-off: F15 is outside the P1 stock-ledger arc and delays S2e-2; leaving it means a total above the MRP for a vendor who types the MRP, while the P1 gaps surface only at audit.

## 9. Sources

Primary or near-primary text first. A source is cited as [S#] in the answers.

- [S1] Rule 56, CGST Rules 2017, current text (18 sub-rules). Read from a state GST site mirror (Chhattisgarh), which matches the CGST text: https://cggst.com/uploads/document/1754037068-rule-56.pdf . **Do not use CBIC's own page https://cbic-gst.gov.in/accnt-record-rules.html as the numbering reference:** it is an archived draft whose sub-rule numbers are shifted by one.
- [S2] Rule 57 (electronic records): https://cggst.com/wp-content/uploads/2023/07/Rule-57-3.pdf . The training slides cited here on 2026-11-21 (https://icmai.in/upload/Taxation/Courses/MAR_0701_2021.pdf) are not relied on any more: the audit-trail and data-dictionary limb is not in the rule (see S14).
- [S3] Section 36, CGST Act (retention, 72 months): https://cggst.com/wp-content/uploads/2023/06/Section-36-1.pdf
- [S4] Section 35(6), CGST Act (unaccounted goods, "subject to section 17(5)(h)"): https://future.indiankanoon.org/doc/7452987 and ICMAI slides https://icmai.in/upload/Taxation/Courses/ACGAAP11_PPT_1411_25_2.pdf
- [S5] Section 35(1), first proviso (accounts of each place of business kept at that place) and section 35(1)(c) (stock of goods): https://taxguru.in/?p=743910
- [S6] GST Council, press release on the 57th meeting, 8 October 2026 (PIB release 2320934), para 9 (section 17(5)) and para 17 (optional scheme concept note): https://gstcouncil.gov.in/sites/default/files/2026-10/press_release_0.pdf
- [S7] Commentary, November 2026, that the recommendation is not enacted: https://taxgst.in/gst-gifts-free-samples-customers-itc/ and https://calcguru.in/diwali-gifts-gst-itc-194r-tds-deduction/
- [S8] Circular 172/04/2022-GST (perquisites under an employment contract): https://gstcouncil.gov.in/sites/default/files/2024-06/cir-172-04-2022-cgst.pdf
- [S9] Circular 92/11/2019-GST (sales promotion schemes; buy-one-get-one is not a gift): https://gstcouncil.gov.in/sites/default/files/2024-06/circular-cgst-92.pdf
- [S10] GSTR-3B Table 4: section 17(5) reversals go in 4(B)(1), not 4(D) (CBIC Circular 170/02/2022-GST; read through the Goa State Tax mirror https://statetax.goa.gov.in/PDF/state_notif/Circulars/No.01-2022-23-GST.pdf )
- [S11] Gifts to employees, Schedule I entry 2 and the Rs 50,000 limit, whole value taxable above it: https://www.taxscan.in/gst/gst-on-diwali-gifts-50000-employee-gift-limit-client-gifts-and-itc-rules-explained and https://taxguru.in/?p=1097308
- [S12] Case law: unaccounted or excess stock goes through sections 73 or 74, not section 130: https://taxguru.in/?p=1093126
- [S13] Partial damage and credit reversal "to the extent of the loss in value": https://taxguru.in/?p=1093177 ; time-expired goods ambiguity: https://www.taxmann.com/post/blog/analysis-itc-reversal-for-time-expired-goods-under-the-cgst-act

Added 2026-11-30:
- [S14] Rule 57, three sub-rules: https://cggst.com/wp-content/uploads/2023/07/Rule-57-3.pdf and https://studycafe.in/rule-57-cgst-rules-generation-maintenance-electronic-records-16504.html
- [S15] CGST Act, India Code (sections 2(85), 10, 18, 22, 29(5), 31, 32, 34, 35, 36, 143, Schedule I): https://www.indiacode.nic.in/indiacode/bitstream/123456789/15689/1/A2017-12.pdf
- [S16] Rule 55, delivery challan: https://cggst.com/wp-content/uploads/2023/07/Rule-55-1.pdf
- [S17] Circular 72/46/2018-GST: https://gstcouncil.gov.in/sites/default/files/2024-06/circular-no-72_new.pdf
- [S18] Post-sale discount change from 1 November 2026 (secondary): https://taxguru.in/goods-and-service-tax/gst-amendments-effective-1-november-2026-discounts-credit-notes-refunds.html and https://www.taxscan.in/gst/most-important-new-provisions-relating-to-post-sale-discounts-credit-notes-and-refunds-applicable-from-1st-november-govt-notifies
- [S19] GSTAT Prayagraj, Raj Trading Company, APL/74/ALB/2026, 19 November 2026: https://www.livelawbiz.com/pdf_upload/2026/11/19/raj-trading-company-712992.pdf
- [S20] Invoice Management System, credit notes (secondary): https://www.ey.com/en_in/technical/alerts-hub/2025/09/gstn-issues-advisory-on-the-changes-introduced-in-the-invoice-management-system
- [S21] Income-tax Act 2025, section 62: https://www.incometaxindia.gov.in/w/section-62-134
- [S22] Section 58: https://www.incometaxindia.gov.in/w/section-58-138
- [S23] Section 63: https://www.incometaxindia.gov.in/w/section-63-134
- [S24] Income-tax Rules 2026, rule 46 (secondary): https://www.lawspedia.in/rule-46-of-income-tax-rules-2026 and https://taxguru.in/income-tax/rule-468-mandates-daily-india-based-backup-electronic-books-1-april-2026.html
- [S25] Companies (Accounts) Rules 2014, rule 3: https://ca2013.com/rule-3-companies-accounts-rules2014/
- [S26] Section 277, inventory valuation (secondary): https://www.taxheal.com/section-277-income-tax-act-2025.html
- [S27] ICDS II (secondary): https://taxguru.in/income-tax/income-computation-and-disclosure-standards-icds.html
- [S28] TDS on benefits and the "specified person" definition: https://www.incometaxindia.gov.in/w/section-393-6 and https://www.incometaxindia.gov.in/w/section-402-5
- [S29] Cash limits (secondary): https://economiclawspractice.com/income-tax-act-2025-8-cash-transaction-limits-that-can-trigger-100-penalty-or-loss-of-tax-deduction/
- [S30] Legal Metrology (Packaged Commodities) Rules 2011: https://www.khaitanco.com/sites/default/files/2026-03/Legal%20Metrology%20%28Packaged%20Commodities%29%20Rules%202011.pdf
- [S31] HSN digits (secondary): https://www.barmeto.com/blog/hsn-code-digit-limit/
- [S32] Rate slabs from 22 September 2025 (secondary): https://tallysolutions.com/gst/new-gst-rate-structure/
- [S33] Registration and composition limits (secondary): https://cleartax.in/s/gst-registration-limits-increased
- [S34] ARS Steels, manufacturing loss (secondary): https://www.taxmann.com/post/blog/itc-would-be-available-on-invisible-loss-of-inputs-caused-during-manufacturing-process-hc/
- [S35] 57th Council, free samples, practical impact, 22 October 2026 (secondary): https://taxguru.in/goods-and-service-tax/57th-gst-council-free-samples-itc-section-17-5-eligibility-practical-impact.html
- [S36] Composition dealer issues a bill of supply (CBIC flyer): https://gstcouncil.gov.in/sites/default/files/e-version-gst-flyers/Tax_Invoice_and_other_new.pdf

**Still from my own knowledge, not re-verified (a CA should confirm):** sections 76 and 122 (tax collected but not paid, penalty), the 8-year company retention period, the form names ITC-01, ITC-03 and GSTR-10, and where Firestore keeps its back-ups. "Secondary" sources are commentary or summaries, not the gazette. Official pages and PDFs were read through a fetch tool that summarises, so quote the originals before relying on exact wording. The compliance roadmap row P5 (`specs/2026-06-06-india-compliance-roadmap-design.md`) still cites section 44AA, Rule 6F and "6/8 years" of the old law; read it with CA-23.

## 10. Review log (2026-11-21)

Claims in the first draft that were checked, and the result:

| Claim in the draft | Result |
|---|---|
| Reading of Rule 56(2) and the composition exclusion | Correct [S1]; add section 35(1)(c) for composition dealers (CA-15) |
| Retention: 72 months from the due date of the annual return | Correct [S3] |
| GST Council recommended on 8 Oct 2026 removing the free-sample block | Correct, not in force [S6][S7]; the draft missed the second relief (expiry write-offs required by law) |
| Gifts to employees up to Rs 50,000 a year are outside supply | Correct; above the limit the whole value is a supply [S11] |
| CA-4 "register shows stock that is not on the shelf" | **Wrong**, corrected: stock is not raised for a damaged return; the real gaps are gross supplies and a missing write-off row |
| Counts: 17 questions, 4 blocking | Correct (now 19 questions) |
| Deleting a product with stock writes an unvalued correction (CA-13), a form edit writes a reasonless one (CA-8) | Correct: `movementLogic.js` derives `adjustment` for update and delete, a delete counts as stock going to 0, no reason, no value |
| Code claims: ledger kinds, five mandatory-reason kinds with 3 visible characters, server-stamped cost on six kinds, ledger write blocked and read limited to owner, admin and manager, fixed IST periods, no `opening` kind | All match the code (`functions/lib/movementLogic.js`, `firestore.rules`, `qml/helper/StockRegisterModel.js`) |

Not done in this review: no code was changed and nothing was built or run. The `qt-qml-review` pass has nothing to review because no QML changed.

### Second review, 2026-11-30 (this document checked again)

| What the 2026-11-21 version said | Result |
|---|---|
| CA-12: credit on gifts is blocked "either way" | **Wrong.** Available where the free transfer is a taxable supply under Schedule I (Circular 92/11/2019) |
| CA-14(c) and F10: Rule 57 needs an audit trail, source links, record layout, data dictionary, record counts | **Wrong.** Rule 57 has three sub-rules and none of that |
| CA-14: server in India "unconfirmed" | Answered: required for income-tax books (rule 46(8)) and companies; not by the GST rules |
| CA-8: demand under "sections 73 or 74" | Incomplete: 73, 74 or 74A; 2026 tribunal ruling added |
| CA-5, CA-6, CA-10, CA-18: points "from my knowledge" | Checked against the Act, Rule 55 and ICDS II; wording updated |
| CA-1: "GSTR-1 supplies are net of credit notes" | Imprecise; corrected |
| S4b-2 treated as unbuilt; `DataModel.qml` line numbers | Stale (built in #209); line numbers replaced by the function name |
| Intro: "inventory and billing app" | Wrong: the app does not issue GST invoices |
| Order totals, export, income tax, cash, registration change | Not covered; now CA-20 to CA-25 |
| CA-8 assumed a typed reason reaches the register | Not for Edit Product: the reason never reaches the ledger row (code gap) |
