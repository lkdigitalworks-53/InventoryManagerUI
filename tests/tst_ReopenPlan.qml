import QtQuick
import QtTest
import "../qml/helper/ReopenPlan.js" as RP
import "../qml/helper/OperationKeys.js" as OK

// Headless tests for the pure reopen planner (atomic-ops RV2). Pure JS, no singletons.
// Design: docs/superpowers/specs/2026-12-30-reopen-order-atomic-operation-design.md section 7.
// The same planner runs in Node against the REAL server code, store builders and report math, with a 300-order monkey
// (functions/test/reopenPlan.test.js); this is the qmltestrunner copy, so a QML-engine difference (Object.create(null),
// for-in order, number handling) cannot hide. ORD-001: completed, 5 x Tomato (B1 3 + B2 2, 20 each, 5 % tax) and
// 2 x Onion (B3, 30 each, flat discount 10).
TestCase {
    name: "ReopenPlan"

    readonly property string key: "reopenOrder:1781000000000-abcdefabcdef"
    readonly property string iso: "2026-06-20T10:00:00.000Z"

    function _order() {
        return { orderId: "ORD-001", customer: "Asha", status: "completed", date: "2026-06-18", orderChannel: "Online", staffId: "S-1",
                 items: 7, subtotal: 160, discount: 10, tax: 5, taxBreakdown: [{ rate: 5, amount: 5 }], total: 155, completionEpoch: 1, adjustments: [],
                 products: [
                     { productId: "PRD-001", name: "Tomato", price: 20, quantity: 5, taxable: true, taxPercent: 5, discountType: "flat", discountValue: 0,
                       consumption: [{ batchId: "B1", supplierId: "S-1", qtyConsumed: 3, unitCost: 10 }, { batchId: "B2", supplierId: "S-2", qtyConsumed: 2, unitCost: 12 }] },
                     { productId: "PRD-002", name: "Onion", price: 30, quantity: 2, taxable: false, taxPercent: 0, discountType: "flat", discountValue: 10,
                       consumption: [{ batchId: "B3", supplierId: "S-1", qtyConsumed: 2, unitCost: 15 }] }] }
    }
    function _ledger() {
        return [{ kind: "sale", orderId: "ORD-001", productId: "PRD-002", quantity: 2, net: 50, tax: 0, discountShare: 10, category: "Veg" },
                { kind: "sale", orderId: "ORD-001", productId: "PRD-001", quantity: 5, net: 100, tax: 5, discountShare: 0, category: "Veg" }]
    }
    function _input(over) {
        var input = { key: key, order: _order(), status: "pending", reason: "wrong customer", changes: {}, now: iso, date: "2026-06-20",
                      ledger: _ledger(), ledgerComplete: true, stockComplete: true,
                      inventory: { "PRD-001": { stock: 20, category: "Veg" }, "PRD-002": { stock: 9, category: "Veg" } },
                      batches: { "PRD-001": [{ batchId: "B1", qtyRemaining: 4 }, { batchId: "B2", qtyRemaining: 8 }], "PRD-002": [{ batchId: "B3", qtyRemaining: 5 }] },
                      computeTotals: function(lines) { return { subtotal: 160, discount: 10, tax: 5, taxBreakdown: [], total: 155, itemCount: 7 } } }
        for (var k in over) input[k] = over[k]
        return input
    }

    function test_keys() {
        compare(OK.reopenOrderKey("1781000000000-abcdefabcdef"), key)
        verify(OK.isReopenOrderKey(key))
        verify(!OK.isReopenOrderKey("adjustOrder:1-a"))
        compare(OK.reopenTxId("n", 0), "tx-r-reo-n-0")
        compare(OK.reopenRepairBatchId("n", 1), "BAT-RPR-REO-n-1")
        compare(OK.reopenTxId("n", -1), "")
        compare(OK.reopenRepairBatchId("", 0), "")
    }

    function test_happyPath() {
        var p = RP.build(_input())
        verify(p.ok, JSON.stringify(p))
        compare(p.opType, "reopenOrder")
        compare(p.ops.map(function(o) { return o.entity }).join(), "stock_batch,stock_batch,stock_batch,inventory,inventory,order,transaction,transaction")
        compare(JSON.stringify(p.predicted.stock), JSON.stringify({ "PRD-001": 25, "PRD-002": 11 }))
        compare(p.predicted.batches.B1, 7)
        compare(p.predicted.batches.B2, 10)
        compare(p.orderAfter.status, "pending")
        compare(p.orderAfter.products[0].consumption.length, 0)
        compare(p.orderAfter.completionEpoch, 1)
        compare(p.txDocs[0].quantity, -5)
        compare(p.txDocs[0].net, -100)
        compare(p.txDocs[0].tax, -5)
        compare(p.txDocs[0].reason, "reopened")
        compare(p.txDocs[0].note, "wrong customer")
        compare(p.txDocs[1].discountShare, -10)
        compare(p.legacyMoney, false)
    }

    function test_headerChangesAndProcessing() {
        var p = RP.build(_input({ status: "processing", changes: { customer: "Ravi" } }))
        verify(p.ok)
        compare(p.orderAfter.customer, "Ravi")
        compare(p.orderAfter.status, "processing")
    }

    function test_ledgerMoneyWinsOverTheLines() {
        var ledger = _ledger()
        ledger.push({ kind: "price_adjust", orderId: "ORD-001", productId: "PRD-001", quantity: 0, total: -10, tax: -0.5, reason: "modify" })
        var p = RP.build(_input({ ledger: ledger }))
        compare(p.txDocs[0].net, -90)
        compare(p.txDocs[0].tax, -4.5)
    }

    function test_returnRowsFollowTheSale() {
        var ledger = _ledger()
        for (var i = 0; i < ledger.length; ++i) { ledger[i].orderChannel = "Shop"; ledger[i].staffId = "S-9" }
        var p = RP.build(_input({ ledger: ledger }))     // the order itself now says Online / S-1
        compare(p.txDocs[0].orderChannel, "Shop")
        compare(p.txDocs[1].staffId, "S-9")
        var legacy = RP.build(_input({ ledger: [] }))
        compare(legacy.txDocs[0].orderChannel, "Online")
        compare(legacy.txDocs[0].staffId, "S-1")
    }

    function test_missingBatchAndDeletedProduct() {
        var input = _input()
        input.batches["PRD-001"] = [{ batchId: "B1", qtyRemaining: 4 }]
        delete input.inventory["PRD-002"]
        var p = RP.build(input)
        verify(p.ok)
        compare(p.predicted.created.length, 1)
        compare(p.predicted.created[0].qtyRemaining, 2)
        compare(p.notRestocked.join(), "Onion")
    }

    function test_refusals_data() {
        return [
            { tag: "key", over: { key: "x" }, reason: "bad-key" },
            { tag: "order", over: { order: null }, reason: "bad-order" },
            { tag: "status", over: { status: "completed" }, reason: "bad-status" },
            { tag: "time", over: { now: "now" }, reason: "bad-time" },
            { tag: "changes", over: { changes: { total: 1 } }, reason: "bad-changes" },
            { tag: "changes-status", over: { changes: { status: "cancelled" } }, reason: "bad-changes" },
            { tag: "reason", over: { reason: "no" }, reason: "reason-required" },
            { tag: "invisible", over: { reason: "\u200b\u200b\u200b" }, reason: "reason-required" },
            { tag: "ledger", over: { ledgerComplete: false }, reason: "ledger-incomplete" },
            { tag: "stock", over: { stockComplete: false }, reason: "stock-incomplete" },
            { tag: "inventory", over: { inventory: null }, reason: "bad-inventory" },
            { tag: "mismatch", over: { ledger: [{ kind: "sale", orderId: "ORD-001", productId: "PRD-001", quantity: 1 }] }, reason: "ledger-mismatch" },
            { tag: "braces", over: { changes: { customer: "{{x}}" } }, reason: "reserved-text" }
        ]
    }
    function test_refusals(data) {
        var p = RP.build(_input(data.over))
        compare(p.ok, false)
        compare(p.reason, data.reason)
    }

    function test_reflect() {
        var order = { kind: "mutation", entity: "order", entityId: "ORD-001", after: { orderId: "ORD-001", status: "pending", products: [] } }
        verify(RP.reflect([order]).ok)
        compare(RP.reflect([]).reason, "malformed-results")
        compare(RP.reflect("x").reason, "malformed-results")
    }
}
