import QtQuick
import QtTest
import "../qml/helper/AdjustPlan.js" as AJ
import "../qml/helper/OperationKeys.js" as OK

// Headless tests for the pure adjust-order planner (atomic-ops AO2). Pure JS, no singletons.
// Design: docs/superpowers/specs/2026-12-01-ao2-adjust-order-client-plan-design.md
// Test plan: docs/superpowers/test-plans/2026-12-01-ao2-adjust-order-client-plan-test-plan.md
// The same planner runs in Node against the REAL server code, the REAL store builders and a 600-edit monkey in
// functions/test/adjustPlan.test.js; this file is the qmltestrunner copy, so a QML-engine difference (number formatting,
// string handling, JSON round trip) cannot hide. The fixture is written out by hand: ORD-001, completed, 5 x Tomato (batches B1 3 + B2 2,
// 20 each, 5 % tax) and 2 x Onion (batch B3, 30 each, flat discount 10), totals 160 - 10 + 5 = 155.
TestCase {
    name: "AdjustPlan"

    readonly property string key: "adjustOrder:1781000000000-abcdefabcdef"
    readonly property string iso: "2026-06-20T10:00:00.000Z"

    function _copy(v) { return JSON.parse(JSON.stringify(v)) }

    function _order() {
        return { orderId: "ORD-001", customer: "Asha", email: "", phone: "", items: 7, subtotal: 160, discount: 10, tax: 5,
                 taxBreakdown: [{ rate: 5, amount: 5 }], total: 155, status: "completed", date: "2026-06-18",
                 updatedAt: "2026-06-18T09:00:00.000Z", notes: "", orderChannel: "Online", staffId: "S-1", adjustments: [], completionEpoch: 1,
                 products: [
                     { productId: "PRD-001", name: "Tomato", price: 20, quantity: 5, taxable: true, taxPercent: 5, discountType: "flat", discountValue: 0,
                       consumption: [{ batchId: "B1", supplierId: "S-1", qtyConsumed: 3, unitCost: 10 }, { batchId: "B2", supplierId: "S-2", qtyConsumed: 2, unitCost: 12 }] },
                     { productId: "PRD-002", name: "Onion", price: 30, quantity: 2, taxable: false, taxPercent: 0, discountType: "flat", discountValue: 10,
                       consumption: [{ batchId: "B3", supplierId: "S-1", qtyConsumed: 2, unitCost: 15 }] }] }
    }
    function _ledger() {
        return [{ txId: "tx-s-ORD-001-1-1", kind: "sale", orderId: "ORD-001", productId: "PRD-002", quantity: 2, net: 50, tax: 0, category: "Veg" },
                { txId: "tx-s-ORD-001-1-0", kind: "sale", orderId: "ORD-001", productId: "PRD-001", quantity: 5, net: 100, tax: 5, category: "Veg" }]
    }
    function _inventory() {
        return { "PRD-001": { stock: 20, taxable: true, taxPercent: 5, category: "Veg" },
                 "PRD-002": { stock: 9, taxable: false, taxPercent: 0, category: "Veg" },
                 "PRD-003": { stock: 50, taxable: true, taxPercent: 12, category: "Grain" } }
    }
    function _batches() {
        return { "PRD-001": [{ batchId: "B1", supplierId: "S-1", qtyRemaining: 4, unitCost: 10 }, { batchId: "B2", supplierId: "S-2", qtyRemaining: 8, unitCost: 12 }],
                 "PRD-002": [{ batchId: "B3", supplierId: "S-1", qtyRemaining: 5, unitCost: 15 }],
                 "PRD-003": [{ batchId: "B4", supplierId: "S-3", qtyRemaining: 50, unitCost: 3 }] }
    }
    // The totals of OrdersStore.computeOrderTotals for the lines used here (pure copy; Node runs the real body).
    function _totals(lines) {
        var subtotal = 0, items = 0, disc = 0, tax = 0, byRate = {}
        for (var i = 0; i < lines.length; ++i) {
            var p = lines[i]
            var gross = p.quantity * p.price
            subtotal += gross; items += p.quantity
            var d = p.discountType === "percent" ? gross * (Math.min(100, Math.max(0, p.discountValue || 0)) / 100) : Math.min(gross, Math.max(0, p.discountValue || 0))
            disc += d
            if (p.taxable && p.taxPercent > 0) { var t = (gross - d) * (p.taxPercent / 100); tax += t; byRate[p.taxPercent] = (byRate[p.taxPercent] || 0) + t }
        }
        var rates = Object.keys(byRate).sort(function(a, b) { return parseFloat(a) - parseFloat(b) })
        var bd = []
        for (var r = 0; r < rates.length; ++r) bd.push({ rate: parseFloat(rates[r]), amount: byRate[rates[r]] })
        var rs = Math.round(subtotal * 100) / 100, rd = Math.round(disc * 100) / 100, rt = Math.round(tax * 100) / 100
        return { subtotal: rs, discount: rd, tax: rt, taxBreakdown: bd, total: Math.round((Math.round((rs - rd) * 100) / 100 + rt) * 100) / 100, itemCount: items }
    }
    function _in(f, over) {
        var lines = _copy(_order().products)
        if (f) f(lines)
        var inp = { key: key, order: _order(), newLines: lines, reason: "changed mind", condition: "restock", note: "", actorUid: "u-1", now: iso, date: "2026-06-20",
                    ledger: _ledger(), ledgerComplete: true, stockComplete: true, inventory: _inventory(), batches: _batches(), computeTotals: _totals }
        if (over) for (var k in over) inp[k] = over[k]
        return inp
    }
    function _build(f, over) { return AJ.build(_in(f, over)) }
    function _ops(plan, entity) { return plan.ops.filter(function(o) { return o.entity === entity }) }

    function test_returnAndPriceRowsFollowTheSaleChannelAndStaff() {
        var ledger = _ledger()
        for (var i = 0; i < ledger.length; ++i) { ledger[i].orderChannel = "Shop"; ledger[i].staffId = "S-9" }
        var p = _build(function(l) { l[0].quantity = 3; l[1].discountValue = 20 }, { ledger: ledger })   // the order says Online / S-1
        verify(p.ok, JSON.stringify(p))
        compare(p.txDocs.length, 2)
        for (var t = 0; t < p.txDocs.length; ++t) {
            compare(p.txDocs[t].orderChannel, "Shop")
            compare(p.txDocs[t].staffId, "S-9")
        }
    }

    // 5 Tomato sold at 5 % tax, 2 added later at 18 %: a return takes the newest units at the money booked for them
    function test_returnRefundsTheNewestBookedUnitsFirst() {
        var ledger = [{ txId: "a", kind: "sale", orderId: "ORD-001", productId: "PRD-001", quantity: 2, net: 40, tax: 7.2, timestamp: "2026-06-19T00:00:00.000Z" }].concat(_ledger())
        var order = _order()
        order.products[0].quantity = 7
        var lines = _copy(order.products)
        lines[0].quantity = 5
        var p = _build(null, { order: order, newLines: lines, ledger: ledger })
        verify(p.ok, JSON.stringify(p))
        fuzzyCompare(p.txDocs[0].net, -40, 0.001)
        fuzzyCompare(p.txDocs[0].tax, -7.2, 0.001)
        fuzzyCompare(p.refundAmount, 47.2, 0.001)
    }

    // 5 Tomato at 10 % off, 5 more added, 5 returned: the discount row of the added units must not be spread over the old ones
    function test_discountedUnitsAddedThenReturnedRefundWhatTheyCost() {
        var order = _order()
        order.products[0].quantity = 10
        order.products[0].discountType = "percent"
        order.products[0].discountValue = 10
        var ledger = [{ txId: "d", kind: "price_adjust", orderId: "ORD-001", productId: "PRD-001", total: -10, tax: -0.5, reason: "discount", timestamp: "2026-06-19T00:00:00.000Z" },
                      { txId: "a", kind: "sale", orderId: "ORD-001", productId: "PRD-001", quantity: 5, net: 100, tax: 5, timestamp: "2026-06-19T00:00:00.000Z" },
                      { txId: "o", kind: "sale", orderId: "ORD-001", productId: "PRD-001", quantity: 5, net: 90, tax: 4.5, timestamp: "2026-06-18T00:00:00.000Z" }]
        var lines = _copy(order.products)
        lines[0].quantity = 5
        var p = _build(null, { order: order, newLines: lines, ledger: ledger })
        verify(p.ok, JSON.stringify(p))
        fuzzyCompare(p.refundAmount, 94.5, 0.001)
    }

    function test_discountedLineAddedToACompletedOrderBooksItsDiscount() {
        var p = _build(function(l) { l.push({ productId: "PRD-003", name: "Rice", price: 100, quantity: 1, taxable: true, taxPercent: 12, discountType: "flat", discountValue: 20 }) })
        verify(p.ok, JSON.stringify(p))
        compare(p.txDocs.length, 2)
        compare(p.txDocs[1].total, -20)
        fuzzyCompare(p.refundAmount, -89.6, 0.001)
    }

    function test_return_restock_restores_the_newest_batch_and_credits_stock() {
        var p = _build(function(l) { l[0].quantity = 3 })
        verify(p.ok)
        compare(p.opType, "adjustOrder")
        compare(p.ops.length, 4)
        var b = _ops(p, "stock_batch")
        compare(b.length, 1); compare(b[0].entityId, "B2"); compare(b[0].deltas.qtyRemaining, 2)
        var inv = _ops(p, "inventory")[0]
        compare(inv.entityId, "PRD-001"); compare(inv.deltas.stock, 2)
        compare(inv.movements[0].kind, "sales_return"); compare(inv.movements[0].qty, 2)
        compare(p.txDocs.length, 1)
        compare(p.txDocs[0].kind, "return"); compare(p.txDocs[0].quantity, -2); compare(p.txDocs[0].total, -40)
        compare(p.txDocs[0].txId, "tx-r-adj-1781000000000-abcdefabcdef-0")
        compare(p.refundAmount, 42)
        compare(p.orderAfter.status, "completed")
        compare(p.orderAfter.adjustments.length, 1)
        compare(p.orderAfter.total, 155 - 42)
        compare(p.legacyTotals, false)
    }

    function test_damaged_return_sends_the_pair_in_one_zero_delta_and_no_batch_credit() {
        var p = _build(function(l) { l[0].quantity = 3 }, { condition: "damaged" })
        verify(p.ok)
        compare(_ops(p, "stock_batch").length, 0)
        var inv = _ops(p, "inventory")
        compare(inv.length, 1)
        compare(inv[0].entityId, "PRD-001")
        compare(inv[0].deltas.stock, 0)
        compare(Object.keys(inv[0].floors).length, 0)
        compare(Object.keys(inv[0].clamps).length, 0)
        compare(inv[0].movements.length, 2)
        compare(inv[0].movements[0].kind, "sales_return"); compare(inv[0].movements[0].qty, 2)
        compare(inv[0].movements[0].reason, "Return - order ORD-001")
        compare(inv[0].movements[1].kind, "write_off"); compare(inv[0].movements[1].qty, -2)
        compare(inv[0].movements[1].reason, "Returned damaged - order ORD-001")
        compare(p.predicted.stock["PRD-001"], 20)
        compare(p.txDocs[0].condition, "damaged")
        compare(p.refundAmount, 42)
    }

    function test_damaged_return_of_a_deleted_product_has_no_stock_op() {
        var inv = _inventory()
        delete inv["PRD-002"]
        var p = _build(function(l) { l[1].quantity = 1 }, { condition: "damaged", inventory: inv })
        verify(p.ok)
        compare(_ops(p, "inventory").length, 0)
        compare(p.notRestocked.length, 0)
        compare(p.txDocs[0].kind, "return")
    }

    function test_restock_and_empty_condition_returns_are_still_one_sales_return_delta_without_a_write_off() {
        var conditions = ["restock", ""]
        for (var c = 0; c < conditions.length; ++c) {
            var p = _build(function(l) { l[0].quantity = 3 }, { condition: conditions[c] })
            verify(p.ok)
            var inv = _ops(p, "inventory")[0]
            compare(inv.deltas.stock, 2)
            compare(inv.movements.length, 1)
            compare(inv.movements[0].kind, "sales_return")
        }
    }

    // n lines of 2 units each, one batch per line, stock 5, every line edited down to 1 unit: the crowd of the write-budget tests (AO2b).
    function _crowd(n) {
        var lines = [], inventory = {}, batches = {}
        for (var i = 0; i < n; ++i) {
            var id = "P-" + i
            lines.push({ productId: id, name: "N" + i, price: 20, quantity: 2, taxable: false, taxPercent: 0, discountType: "flat", discountValue: 0,
                         consumption: [{ batchId: "BB" + i, supplierId: "S", qtyConsumed: 2, unitCost: 1 }] })
            inventory[id] = { stock: 5, taxable: false, taxPercent: 0, category: "Veg" }
            batches[id] = [{ batchId: "BB" + i, supplierId: "S", qtyRemaining: 3, unitCost: 1 }]
        }
        var order = _order()
        order.products = lines
        var nl = _copy(lines)
        for (var j = 0; j < nl.length; ++j) nl[j].quantity = 1
        return { key: key, order: order, newLines: nl, reason: "damaged", condition: "damaged", note: "", actorUid: "u-1", now: iso, date: "2026-06-20",
                 ledger: [], ledgerComplete: true, stockComplete: true, inventory: inventory, batches: batches, computeTotals: _totals }
    }

    function test_the_write_budget_refuses_83_damaged_lines_and_accepts_82() {
        compare(AJ.MAX_TXN_WRITES, 500)
        var ok = AJ.build(_crowd(82))
        verify(ok.ok)
        compare(AJ._writeBudget(ok.ops), 495)
        var bad = AJ.build(_crowd(83))
        compare(bad.ok, false)
        compare(bad.reason, "too-many-ops")
        verify(bad.errors[0].indexOf("(501 writes, limit 500)") >= 0)
    }

    // 80 damaged lines (6 writes each) + 5 of them repriced (a price row, +2 each) + one added product (batch take, stock delta, sale row: 7)
    // + the order op and the marker (3) = 480 + 10 + 7 + 3 = 500. A `>=` in place of `>` would refuse the first plan.
    function _boundary(repriced) {
        var inp = _crowd(80)
        inp.inventory["P-NEW"] = { stock: 5, taxable: false, taxPercent: 0, category: "Veg" }
        inp.batches["P-NEW"] = [{ batchId: "BN", supplierId: "S", qtyRemaining: 3, unitCost: 1 }]
        for (var i = 0; i < repriced; ++i) inp.newLines[i].price = 19
        inp.newLines.push({ productId: "P-NEW", name: "New", price: 4, quantity: 1, taxable: false, taxPercent: 0, discountType: "flat", discountValue: 0 })
        return inp
    }

    function test_the_write_budget_accepts_exactly_500_writes_and_refuses_502() {
        var ok = AJ.build(_boundary(5))
        verify(ok.ok)
        compare(AJ._writeBudget(ok.ops), 500)
        var bad = AJ.build(_boundary(6))
        compare(bad.ok, false)
        compare(bad.reason, "too-many-ops")
        verify(bad.errors[0].indexOf("(502 writes, limit 500)") >= 0)
    }

    function test_write_budget_on_its_own_counts_rows_with_a_floor_of_one_for_an_inventory_op() {
        var m = { kind: "sale", qty: -1, reason: "r" }
        compare(AJ._writeBudget([]), 1)
        compare(AJ._writeBudget([{ entity: "order" }]), 3)
        compare(AJ._writeBudget([{ entity: "inventory", movements: [m] }]), 4)
        compare(AJ._writeBudget([{ entity: "inventory", movements: [m, m] }]), 5)
        compare(AJ._writeBudget([{ entity: "inventory", movements: [] }]), 4)
        compare(AJ._writeBudget([{ entity: "inventory" }]), 4)
        compare(AJ._writeBudget([{ entity: "stock_batch", movements: [m, m, m] }]), 3)
    }

    function test_exchange_takes_fifo_and_taxes_added_units_at_the_current_rate() {
        var p = _build(function(l) {
            l[0].quantity = 3
            l.push({ productId: "PRD-003", name: "Rice", price: 40, quantity: 2, taxable: true, taxPercent: 12, discountType: "flat", discountValue: 0 })
        })
        verify(p.ok)
        var sale = p.txDocs.filter(function(t) { return t.kind === "sale" })[0]
        compare(sale.quantity, 2); compare(sale.net, 80); compare(Math.round(sale.tax * 100) / 100, 9.6); compare(sale.category, "Grain")
        var take = _ops(p, "stock_batch").filter(function(o) { return o.entityId === "B4" })[0]
        compare(take.deltas.qtyRemaining, -2); compare(take.floors.qtyRemaining, 0)
        compare(Object.keys(take.clamps).length, 0)
        var inv = _ops(p, "inventory").filter(function(o) { return o.entityId === "PRD-003" })[0]
        compare(inv.deltas.stock, -2); compare(inv.floors.stock, 0); compare(inv.movements[0].kind, "sale")
        compare(p.orderAfter.products[2].consumption[0].batchId, "B4")
    }

    function test_uncovered_added_units_get_a_literal_repair_batch_id() {
        var b = _batches(); b["PRD-002"] = [{ batchId: "B3", supplierId: "S-1", qtyRemaining: 1, unitCost: 15 }]
        var p = _build(function(l) { l[1].quantity = 5 }, { batches: b })
        verify(p.ok)
        var rid = "BAT-RPR-ADJ-1781000000000-abcdefabcdef-0"
        var rep = _ops(p, "stock_batch").filter(function(o) { return o.action === "create" })[0]
        compare(rep.entityId, rid); compare(rep.after.batchId, rid); compare(rep.after.qtyReceived, 2); compare(rep.after.qtyRemaining, 0)
        compare(rep.after.supplierId, ""); compare(rep.before, null)
        var sale = p.txDocs.filter(function(t) { return t.kind === "sale" })[0]
        compare(sale.consumption.length, 2); compare(sale.consumption[1].batchId, rid); compare(sale.consumption[1].qtyConsumed, 2)
        compare(p.ops.filter(function(o) { return o.kind === "mint" }).length, 0)
    }

    function test_price_change_writes_one_price_adjust_row_and_no_stock_op() {
        var p = _build(function(l) { l[0].price = 18 })
        verify(p.ok)
        compare(_ops(p, "inventory").length, 0)
        compare(_ops(p, "stock_batch").length, 0)
        compare(p.txDocs.length, 1)
        compare(p.txDocs[0].kind, "price_adjust"); compare(p.txDocs[0].quantity, 0); compare(p.txDocs[0].total, -10); compare(p.txDocs[0].tax, -0.5)
        compare(p.txDocs[0].txId, "tx-pa-adj-1781000000000-abcdefabcdef-0")
        compare(p.refundAmount, 10.5)
        compare(p.orderAfter.total, 144.5)
    }

    function test_discount_change_writes_a_discount_row_and_a_tiny_one_nothing() {
        var p = _build(function(l) { l[1].discountValue = 20 })
        verify(p.ok)
        compare(p.txDocs.length, 1); compare(p.txDocs[0].reason, "discount"); compare(p.txDocs[0].total, -10)
        var tiny = _build(function(l) { l[0].discountType = "percent"; l[0].discountValue = 0.001 })
        verify(tiny.ok); verify(tiny.noop === true)
    }

    function test_nothing_to_adjust_is_a_noop_not_an_empty_adjustment() {
        var p = _build(null)
        verify(p.ok); verify(p.noop === true)
        verify(p.ops === undefined)
    }

    function test_return_of_a_deleted_product_is_written_off_and_reported() {
        var inv = _inventory(); delete inv["PRD-002"]
        var p = _build(function(l) { l[1].quantity = 1 }, { inventory: inv })
        verify(p.ok)
        compare(p.notRestocked.length, 1); compare(p.notRestocked[0], "Onion")
        compare(_ops(p, "inventory").length, 0)
        compare(_ops(p, "stock_batch").length, 0)
        var add = _build(function(l) { l[1].quantity = 4 }, { inventory: inv })
        verify(!add.ok); compare(add.reason, "product-gone")
    }

    function test_the_input_is_never_changed() {
        var inp = _in(function(l) { l[0].quantity = 3; l[0].price = 19 })
        var before = JSON.stringify([inp.order, inp.newLines, inp.ledger, inp.inventory, inp.batches])
        AJ.build(inp)
        compare(JSON.stringify([inp.order, inp.newLines, inp.ledger, inp.inventory, inp.batches]), before)
    }

    function test_refusals_each_have_their_own_reason() {
        var nl = function(l) { l[0].quantity = 4 }
        compare(_build(nl, { key: "restock:1781000000000-abcdefabcdef" }).reason, "bad-key")
        compare(_build(nl, { order: null }).reason, "bad-order")
        var pending = _order(); pending.status = "pending"
        compare(_build(nl, { order: pending }).reason, "not-completed")
        compare(_build(nl, { now: "2026-06-20" }).reason, "bad-time")
        compare(_build(nl, { reason: 5 }).reason, "bad-text")
        compare(_build(nl, { condition: "broken" }).reason, "bad-condition")
        compare(_build(nl, { ledgerComplete: false }).reason, "ledger-incomplete")
        compare(_build(nl, { stockComplete: false }).reason, "stock-incomplete")
        compare(_build(nl, { stockComplete: "yes" }).reason, "stock-incomplete")
        compare(_build(nl, { actorUid: "" }).reason, "bad-text")
        compare(_build(nl, { reason: new Array(502).join("r") }).reason, "text-too-long")
        compare(_build(nl, { note: new Array(502).join("n") }).errors[0], "The note is too long. Use at most 500 characters")
        verify(_build(nl, { note: new Array(501).join("n") }).ok)
        var twoBare = _order()
        twoBare.products = [{ name: "A", price: 10, quantity: 2, taxable: false, taxPercent: 0, discountType: "flat", discountValue: 0 },
                            { name: "B", price: 20, quantity: 3, taxable: false, taxPercent: 0, discountType: "flat", discountValue: 0 }]
        compare(_build(function(l) { l[0].quantity = 1 }, { order: twoBare }).reason, "bad-order")
        compare(_build(nl, { inventory: null }).reason, "bad-inventory")
        compare(_build(nl, { computeTotals: null }).reason, "bad-inventory")
        compare(_build(function(l) { l[0].quantity = 1.5 }).reason, "bad-lines")
        compare(_build(function(l) { l[1].productId = "PRD-001" }).reason, "bad-lines")
        compare(_build(function(l) { l[0].price = 1e9 + 1 }).reason, "bad-lines")
        var thin = _inventory(); thin["PRD-001"].stock = 0
        var r = _build(function(l) { l[0].quantity = 7 }, { inventory: thin })
        compare(r.reason, "out-of-stock")
        compare(r.errors[0], "Tomato: not enough stock to add 2 more (only 0 available)")
        var braces = _order(); braces.customer = "Mr {{X}}"
        compare(_build(nl, { order: braces }).reason, "reserved-text")
    }

    function test_typed_text_is_trimmed_and_braces_neutralised() {
        var p = _build(function(l) { l[0].quantity = 4 }, { reason: "  a {{b}} c  ", note: " n }} " })
        verify(p.ok)
        compare(p.txDocs[0].reason, "a { {b} } c")
        compare(p.txDocs[0].note, "n } }")
        compare(p.orderAfter.adjustments[0].actorUid, "u-1")
        compare(p.orderAfter.adjustments[0].date, iso)
    }

    function test_totals_helper_matches_the_ledger_rule() {
        var rows = [{ kind: "sale", orderId: "O", net: 10, tax: 0.5 }, { kind: "return", orderId: "O", net: -3, tax: -0.1 },
                    { kind: "price_adjust", orderId: "O", total: -1, tax: -0.05 }, { kind: "sale", orderId: "X", net: 99, tax: 9 }]
        var t = AJ.totalsFromEntries(rows, "O")
        compare(t.net, 6); compare(t.tax, 0.35); compare(t.total, 6.35)
        compare(AJ.totalsFromEntries(rows, "").total, 0)
        compare(AJ.totalsFromEntries("x", "O").total, 0)
    }

    function test_reflect_reads_the_answer_and_refuses_half_understood_ones() {
        var p = _build(function(l) { l[0].quantity = 3 })
        var good = [{ kind: "delta", entity: "stock_batch", entityId: "B2", after: { qtyRemaining: 10 } },
                    { kind: "delta", entity: "inventory", entityId: "PRD-001", after: { stock: 22 } },
                    { kind: "mutation", entity: "order", entityId: "ORD-001", after: p.orderAfter },
                    { kind: "mutation", entity: "transaction", entityId: p.txDocs[0].txId, after: p.txDocs[0] }]
        var r = AJ.reflect(good)
        verify(r.ok)
        compare(r.orderId, "ORD-001"); compare(r.stock["PRD-001"], 22); compare(r.batches["B2"], 10); compare(r.txDocs.length, 1)
        var bad = [null, "x", [], [good[2]], [good[3]], good.concat([good[2]]), [{ kind: "mint", id: "x" }].concat(good),
                   good.concat([{ kind: "delta", entity: "inventory", entityId: "P", after: {} }])]
        for (var i = 0; i < bad.length; ++i) {
            var x = AJ.reflect(bad[i])
            verify(!x.ok, "case " + i)
            compare(x.reason, "malformed-results")
        }
        var pending = _copy(p.orderAfter); pending.status = "pending"
        compare(AJ.reflect([{ kind: "mutation", entity: "order", entityId: "ORD-001", after: pending }, good[3]]).detail, "order-doc")
    }

    function test_junk_input_never_throws() {
        var junk = [undefined, null, 0, NaN, "", "x", [], {}, true]
        var fields = ["key", "order", "newLines", "reason", "now", "ledger", "inventory", "batches", "computeTotals"]
        for (var i = 0; i < fields.length; ++i)
            for (var j = 0; j < junk.length; ++j) {
                var inp = _in(function(l) { l[0].quantity = 3 })
                inp[fields[i]] = junk[j]
                var r = AJ.build(inp)
                verify(r.ok === false || r.noop === true || r.ops !== undefined, fields[i] + " / " + j)
            }
        verify(AJ.build(undefined).ok === false)
        verify(AJ.reflect(undefined).ok === false)
    }
}
