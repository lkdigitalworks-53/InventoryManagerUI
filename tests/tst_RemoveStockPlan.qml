import QtQuick
import QtTest

import "../qml/helper/RemoveStockPlan.js" as Plan

// CI half of functions/test/removeStockPlan.test.js (P1 S2e-2b): the same planner in the QML engine.
TestCase {
    name: "RemoveStockPlan"

    function input(over) {
        return Object.assign({ key: "removeStock:1-abc", productId: "p1", productName: "Tomato", stock: 10,
            batches: [{ batchId: "B1", productId: "p1", qtyRemaining: 2 }, { batchId: "B2", productId: "p1", qtyRemaining: 8 }],
            kind: "theft", qty: 3, reason: "missing" }, over || {})
    }

    function test_oldestFirst_thenProductAndFeed() {
        var p = Plan.build(input())
        verify(p.ok)
        compare(p.ops.length, 4)
        compare(p.ops[0].entityId, "B1")
        compare(p.ops[0].deltas.qtyRemaining, -2)
        compare(p.ops[1].deltas.qtyRemaining, -1)
        compare(p.ops[2].movements[0].kind, "theft")
        compare(p.ops[2].movements[0].qty, -3)
        compare(p.ops[3].after.kind, "stock_removed")
    }

    function test_refusals() {
        compare(Plan.build(input({ qty: 11 })).reason, "not-enough-stock")
        compare(Plan.build(input({ reason: "" })).reason, "reason-required")
        compare(Plan.build(input({ kind: "sale" })).reason, "bad-kind")
        compare(Plan.build(input({ key: "x" })).reason, "bad-key")
        verify(Plan.build(input({ kind: "free_sample", reason: "" })).ok)
    }

    function test_reflect() {
        var r = Plan.reflect([{ kind: "delta", entity: "stock_batch", entityId: "B1", after: { qtyRemaining: 0 } },
                              { kind: "delta", entity: "inventory", entityId: "p1", after: { stock: 7 } }])
        verify(r.ok)
        compare(r.stock, 7)
        compare(r.batches[0].qtyRemaining, 0)
        verify(!Plan.reflect([]).ok)
    }

    // KNOWN-ISSUES 318: staff can read the feed, so the reason stays on the movement only.
    function test_the_reason_is_not_in_the_feed_row() {
        var plan = Plan.build(input({ reason: "SECRET note" }))
        verify(plan.ok)
        var row = plan.ops[plan.ops.length - 1].after
        compare(JSON.stringify(row).indexOf("SECRET"), -1)
        compare(plan.ops[plan.ops.length - 2].movements[0].reason, "SECRET note")
    }
}
