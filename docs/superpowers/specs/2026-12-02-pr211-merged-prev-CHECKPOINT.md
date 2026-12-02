# CHECKPOINT: PR #211 deep review + Indian tax research (sessions of 2026-11-29 to 12-01)

Branch `docs/2026-11-21-ca-questions-review` (PR #211, base `main`). Resume from here.
Request: full deep review of PR #211, fix in the same PR; research Indian tax rules that apply to
this app as an expert CA would; answer and document the open questions; no parallel agents.

## Steps
1. [done] PR read and checked against the code; web research.
2. [done] `CA-QUESTIONS.md` corrected and extended (CA-20 to CA-25, F14 to F18); `TAX-RULES-APPLICABILITY.md`;
   KNOWN-ISSUES, README, AGENTS, Skill, ATOMIC status, test plan.
3. [done] 2026-12-01: rebased onto `main` @ `fe281eb` (#225) as the owner asked, and force-pushed with a pinned lease
   (`5710497` to `34565c8`). Merge commits were dropped by the rebase. Renumbered: **Skill 198 (was 197), KNOWN-ISSUES 188-199,
   ATOMIC section 24**. Main's checkpoint archived as `specs/2026-11-30-pr225-merged-prev-CHECKPOINT.md`.
4. [done] Owner answers recorded (CA-QUESTIONS T6 to T8). Suites: functions 2517/2517, scripts 1234/1234, index current.
5. [done] CI on `c05f5eb`: all green, 6208/6208; PR #211 mergeable (clean) and its description updated.

6. [done] 2026-12-01 09:16 IST: the owner answered the three open points; docs updated (T9 to T11).
7. [done] 2026-12-02: REBASED (not merged) onto `main` @ `3c18f0e` (#230) as the owner asked; the two merge commits of 12-01 were dropped.
   Main took Skill 198-199, KNOWN-ISSUES to 209 and ATOMIC section 24, so this PR is now **Skill 200, KNOWN-ISSUES 210-221 (were 188-199),
   ATOMIC section 25**. Every number below that reads 188-199 means the OLD number unless it says otherwise.
   Main's checkpoint archived as `specs/2026-12-02-pr230-merged-prev-CHECKPOINT.md`. Backup of the old head: local branch `backup/pr211-pre-rebase2` (`7746c08`).

**State: this PR waits for the owner's review.** The F3 server rule is PR #231, stacked on this one.

Rules: no app code without an owner go-ahead (F3 server rule has one); do not install Qt; do not run the app.

## Owner decisions 2026-12-01
- Vendors can be regular GST, composition or unregistered (T6).
- "No app level tax, keep it at product level and let user figure out whether to add tax or not at product level."
  F14 declined; accepted risk recorded (T9, KNOWN-ISSUES 218, was 196). The one-line note under the product's Taxable switch is approved ("yes", 2026-12-01), built with F15.
- Tax included or on top: "Choice per product" (F15, T10). Design: default "on top"; store the mode on each order line.
- "Force the reason": Edit Product stock decrease needs a reason; no forced loss type (F1, T8). Confirmed 2026-12-01: "go as per the correct solution" = the reviewer decides; settled as T12 (a lowered count can be a correction, not a loss).
- F3 `write_off` in `checkAdjustOrder`: "If it's feasible then yes. You decide" (T11). Feasible.

## Open
- F2 (delete a product that still has stock), F10 (India back-up): owner decision.

## Review findings on the PR as it was (all handled in the docs)
- A. CA-12 wrong: gift/sample credit is not blocked "either way". Circular 92/11/2019: credit IS available where the
  free supply is itself a supply under Schedule I (then tax is due on it).
- B. CA-14(c) wrong: Rule 57 does not ask for an audit trail, source-document links, record layout, data dictionary or counts.
- C. CA-14 "server in India: unconfirmed" is now answered: IT Rules 2026 r.46(8) and Companies (Accounts) Rules r.3(5)
  require a daily backup on servers in India. F10 becomes HIGH.
- D. s.35(6) now reads "section 73 or 74 or 74A" (Act 15 of 2024, from 1 Nov 2024).
- E. CA-4 can cite Circular 72/46/2018.
- F. "Not re-verified" items now verified: s.31(1)(a), 31(7), 34(2), 143, Rule 55, FIFO / weighted average (ICDS II).
- G. Stale: S4b-2 is built (#209); `DataModel.qml` line numbers; AGENTS "next".
- H. Missing topics: unregistered and composition vendors must not collect tax (s.32(1), s.10(4)); MRP includes all
  taxes (Legal Metrology) but the app adds tax on top; post-sale discount law changed 1 Nov 2026; Income-tax Act 2025
  books, retention, inventory value, cash limits; Excel export "Tax Collected" counts uncollected orders.
- I. CA-1: GSTR-1 lists credit notes separately, GSTR-3B nets them.
- J. PR commits carry taher.lkdw@gmail.com; the project instruction says lkdwtaher@gmail.com (history not rewritten).

## Code facts (merged tree)
- `functions/lib/movementLogic.js`: reason required for loss/theft/destroyed/write_off/gift (3 visible chars);
  `valueAtCost` = qty x product `price` on 6 kinds; derived delete = negative `adjustment`; create = `receipt`.
- `qml/model/OrdersStore.qml` `computeOrderTotals`: tax is ADDED on top of price minus discount; one free rate per
  line; no CGST/SGST/IGST split. No GST registration/composition setting, tax-inclusive option or payment method.
- `qml/model/DataModel.qml`: `restock = (condition !== "damaged")`; damaged return writes no ledger row.
  Completed-order delete refusal is client only.
- `src/XlsxService.cpp`: "Order Tax" and "Tax Collected" written for every order; help text says line tax is on
  quantity x price but the code taxes the discounted net.
- VERIFIED: the Edit Product reason does not reach the ledger row (KNOWN-ISSUES 184).

## Research (checked 2026-11-29/30; "secondary" = not an official text)
- GST Council 57th, 8 Oct 2026, para 9: RECOMMENDS lifting the 17(5) block on free samples and on goods destroyed or
  written off on expiry as required by law. Not law yet. https://gstcouncil.gov.in/sites/default/files/2026-10/press_release_0.pdf
- CGST Act (India Code): ss.10(4), 16(2), 16(4), 17(5)(h), 31(1), 31(7), 32, 34(2), 35(1), 35(6) with 74A, 36 (72 months),
  143, Schedule I entries 1 and 2. https://www.indiacode.nic.in/indiacode/bitstream/123456789/15689/1/A2017-12.pdf
  (this copy still shows the old 15(3)(b)).
- Rule 56 (1)-(18) https://cggst.com/uploads/document/1754037068-rule-56.pdf ; Rule 57, 3 sub-rules only
  https://cggst.com/wp-content/uploads/2023/07/Rule-57-3.pdf ; Rule 55 https://cggst.com/wp-content/uploads/2023/07/Rule-55-1.pdf
- Circular 92/11/2019 https://gstcouncil.gov.in/sites/default/files/2024-06/circular-cgst-92.pdf
- Circular 72/46/2018 https://gstcouncil.gov.in/sites/default/files/2024-06/circular-no-72_new.pdf
- Finance Act 2026 ss.153-155, Notification 03/2026-CT (26 Oct 2026), from 1 Nov 2026: post-sale discount excluded
  from value if a s.34 credit note is issued and the recipient reverses ITC (secondary)
  https://taxguru.in/goods-and-service-tax/gst-amendments-effective-1-november-2026-discounts-credit-notes-refunds.html
- HSN digits, Notification 78/2020 (secondary) https://www.barmeto.com/blog/hsn-code-digit-limit/
- GST rates from 22 Sep 2025: 0/5/18/40 main slabs (secondary) https://tallysolutions.com/gst/new-gst-rate-structure/
- Composition dealer issues a bill of supply https://gstcouncil.gov.in/sites/default/files/e-version-gst-flyers/Tax_Invoice_and_other_new.pdf
- Legal Metrology (Packaged Commodities) Rules 2011 r.2(m), r.18(2)
  https://www.khaitanco.com/sites/default/files/2026-03/Legal%20Metrology%20%28Packaged%20Commodities%29%20Rules%202011.pdf
- IT Act 2025 s.62 who keeps books (secondary text) https://www.incometaxindia.gov.in/w/section-62-134
- IT Rules 2026 r.46 (Notification 22/2026, from 1 Apr 2026): 46(8) India access + daily India backup; 46(9) 7 tax
  years (secondary; official gazette text NOT read) https://www.lawspedia.in/rule-46-of-income-tax-rules-2026
  https://taxguru.in/income-tax/rule-468-mandates-daily-india-based-backup-electronic-books-1-april-2026.html
- Companies (Accounts) Rules r.3(1) audit trail, r.3(5) daily India backup https://ca2013.com/rule-3-companies-accounts-rules2014/
- IT Act 2025 s.277: inventory at lower of cost or NRV, including taxes https://www.taxheal.com/section-277-income-tax-act-2025.html
- ICDS II: FIFO / weighted average / specific identification, no LIFO https://taxguru.in/income-tax/income-computation-and-disclosure-standards-icds.html
- Cash limits: s.186 (old 269ST) 2 lakh receipt; s.36 (old 40A(3)) 10,000 expense (secondary)
  https://economiclawspractice.com/income-tax-act-2025-8-cash-transaction-limits-that-can-trigger-100-penalty-or-loss-of-tax-deduction/
- Normal process loss is not "lost" goods under 17(5)(h) (ARS Steels, Madras HC) https://www.taxmann.com/post/blog/itc-would-be-available-on-invisible-loss-of-inputs-caused-during-manufacturing-process-hc/
- Later finds (s.18, s.29(5), IMS, s.393, s.58, s.63, GSTAT shortage order of 19 Nov 2026) and the full list:
  `docs/superpowers/CA-QUESTIONS.md` section 9.
