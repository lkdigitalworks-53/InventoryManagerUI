import QtQuick
import QtTest
import "../qml/helper/AdjustFlow.js" as AF
import "../qml/helper/AdjustPlan.js" as AJ
import "../qml/helper/OperationKeys.js" as OK
import "../qml/helper/RestockFlow.js" as RF
import "../qml/helper/FailureCause.js" as FC

// Headless tests for the pure adjust-order wiring helper (atomic-ops AO3a). Pure JS, no singletons.
// Design: docs/superpowers/specs/2026-12-01-ao3-adjust-order-wire-design.md
// The same rows (plus the end-to-end rows through the real store bodies and the real server) run in Node in
// functions/test/adjustFlow.test.js; this file is the qmltestrunner copy, so QML-engine differences in string, number and Date
// handling cannot hide. NOT RUN IN THIS SANDBOX: CI is the oracle.
TestCase {
    name: "AdjustFlow"

    function _order() {
        return { orderId: "ORD-1", status: "completed", products: [
            { productId: "P1", name: "Tomato", price: 20, quantity: 5, consumption: [] },
            { productId: "P2", name: "Onion", price: 30, quantity: 2, consumption: [] }] }
    }

    function test_newKey_is_a_valid_adjust_key_and_unique_per_random() {
        var a = AF.newKey(1781000000000, function() { return 0.25 })
        var b = AF.newKey(1781000000000, function() { return 0.75 })
        compare(OK.isAdjustOrderKey(a), true)
        verify(a !== b)
        compare(OK.isCreateOrderKey(a), false)
        compare(OK.isRestockKey(a), false)
        // review PR #233: an unusable clock or random source never throws mid-tap; the key is "" and the planner refuses bad-key
        compare(AF.newKey(1781000000000, undefined), "")
        compare(AF.newKey(1781000000000, null), "")
        compare(AF.newKey(NaN, function() { return 0.5 }), "")
        compare(AF.newKey("1781000000000", function() { return 0.5 }), "")
    }
    function test_classify_is_restockflows() {
        compare(AF.classify({ ok: true }), "applied")
        compare(AF.classify({ ok: true, queued: true }), "queued")
        compare(AF.classify({ ok: false, pending: true }), "queued")
        compare(AF.classify({ ok: false }), "rejected")
        compare(AF.classify(null), RF.classify(null))
    }
    function test_productIds_order_then_edited_each_once() {
        var o = { products: [{ productId: "A" }, { productId: "B" }, { name: "no id" }, { productId: "" }, null, { productId: 5 }] }
        compare(AF.productIds(o, [{ productId: "B" }, { productId: "C" }, { productId: "A" }]), ["A", "B", "C"])
        compare(AF.productIds(null, null), [])
        compare(AF.productIds({ products: "x" }, "y"), [])
        compare(AF.productIds(null, [{ productId: "Z" }]), ["Z"])
    }
    function test_makeInput_projects_four_fields_and_keeps_lookup_order() {
        var products = { P1: { productId: "P1", stock: 7, taxable: 1, taxPercent: 5, category: undefined, sellingPrice: 99 } }
        var batches = { P1: [{ batchId: "B1", productId: "P1", supplierId: "S", qtyRemaining: 3, unitCost: 2, receivedDate: "x" }] }
        var now = new Date("2026-06-20T10:00:00Z")
        var inp = AF.makeInput({ key: "k", order: _order(), newLines: [], reason: "r", condition: "restock", note: "", actorUid: "u", now: now,
                                 ledger: [], ledgerComplete: true, stockComplete: true,
                                 productOf: function(id) { return products[id] || null },
                                 batchesOf: function(id) { return batches[id] || [] }, computeTotals: null })
        compare(inp.inventory.P1.stock, 7)
        compare(inp.inventory.P1.taxable, true)
        compare(inp.inventory.P1.category, "")
        compare(inp.inventory.P1.sellingPrice, undefined)
        compare(inp.inventory.hasOwnProperty("P2"), false)      // absent = deleted, never a zero-stock stub
        compare(inp.batches.P1.length, 1)
        compare(inp.batches.P1[0].receivedDate, undefined)
        compare(inp.batches.P2.length, 0)
        compare(inp.now, now.toISOString())
        compare(inp.date, RF.localDate(now))
        compare(inp.ledgerComplete, true)
        compare(inp.stockComplete, true)
        inp.inventory.P1.stock = -1
        compare(products.P1.stock, 7)                          // a copy, never the store's object
    }
    function test_makeInput_flags_are_strictly_true_and_junk_never_throws() {
        var inp = AF.makeInput({ ledgerComplete: 1, stockComplete: "true", now: "2026-06-20T10:00:00.000Z" })
        compare(inp.ledgerComplete, false)
        compare(inp.stockComplete, false)
        compare(inp.now, "")
        compare(inp.date, "")
        compare(AJ.build(AF.makeInput(null)).ok, false)
        compare(AJ.build(AF.makeInput(5)).ok, false)
        compare(AJ.build(AF.makeInput(undefined)).ok, false)
    }
    function test_makeInput_missing_lookups_are_refused_not_read_as_all_deleted() {
        // review PR #233: a lookup that is not a function used to leave inventory = {} with stockComplete true, which the planner
        // read as "every product deleted": a return-only edit was planned with every returned unit written off and no stock restored
        var lines = [{ productId: "P1", name: "Tomato", price: 20, quantity: 3, consumption: [] }, { productId: "P2", name: "Onion", price: 30, quantity: 2, consumption: [] }]
        var key = AF.newKey(1781000000000, function() { return 0.5 })
        var totals = function(l) { return { subtotal: 0, discount: 0, tax: 0, taxBreakdown: [], total: 0, itemCount: 0 } }
        var some = function(id) { return { productId: id, stock: 5, taxable: false, taxPercent: 0, category: "" } }
        var none = function(id) { return [] }
        var variants = [[undefined, none], [some, undefined], [undefined, undefined], ["x", none], [some, 5], [null, null]]
        for (var i = 0; i < variants.length; ++i) {
            var inp = AF.makeInput({ key: key, order: _order(), newLines: lines, reason: "r", condition: "restock", note: "", actorUid: "u",
                                     now: new Date("2026-06-20T10:00:00Z"), ledger: [], ledgerComplete: true, stockComplete: true,
                                     productOf: variants[i][0], batchesOf: variants[i][1], computeTotals: totals })
            compare(inp.inventory, undefined)
            compare(inp.batches, undefined)
            var p = AJ.build(inp)
            compare(p.ok, false)
            compare(p.reason, "bad-inventory")
        }
        compare(AF.makeInput({}).inventory, undefined)
    }
    function test_makeInput_feeds_the_planner_a_noop_for_an_unchanged_order() {
        var o = { orderId: "ORD-1", status: "completed", products: [{ productId: "P1", name: "Tomato", price: 20, quantity: 2, consumption: [] }] }
        var inp = AF.makeInput({ key: AF.newKey(1781000000000, function() { return 0.5 }), order: o, newLines: JSON.parse(JSON.stringify(o.products)),
                                 reason: "", condition: "", note: "", actorUid: "u", now: new Date("2026-06-20T10:00:00Z"), ledger: [],
                                 ledgerComplete: true, stockComplete: true,
                                 productOf: function(id) { return { productId: id, stock: 5, taxable: false, taxPercent: 0, category: "" } },
                                 batchesOf: function(id) { return [] },
                                 computeTotals: function(l) { return { subtotal: 0, discount: 0, tax: 0, taxBreakdown: [], total: 0, itemCount: 0 } } })
        var p = AJ.build(inp)
        compare(p.ok, true)
        compare(p.noop, true)
    }
    function test_guardText() {
        compare(AF.guardText({ liveBusy: true }), AF.BUSY_TEXT)
        compare(AF.guardText({ adjustQueued: true, completionQueued: true }), AF.BUSY_TEXT)
        compare(AF.guardText({ completionQueued: true }), AF.COMPLETING_TEXT)
        compare(AF.guardText({}), "")
        compare(AF.guardText(null), "")
        compare(AF.guardText({ liveBusy: 1, adjustQueued: "true" }), "")
    }
    function test_opRecords() {
        var ops = [{ entity: "stock_batch", entityId: "B1" }, { entity: "inventory", entityId: "P" }, { entity: "stock_batch", entityId: "B1" }, null,
                   { entity: "order", entityId: 5 }, { entity: "order", entityId: "O" }]
        var r = AF.opRecords(ops)
        compare(r.length, 3)
        compare(r[0].entity + "/" + r[0].entityId, "stock_batch/B1")
        compare(r[2].entity + "/" + r[2].entityId, "order/O")
        compare(AF.opRecords(null).length, 0)
        // review leftover: a record the plan creates (create, no before) cannot be parked, so it is not listed
        var mixed = [{ kind: "mutation", entity: "transaction", entityId: "T1", action: "create", before: null },
                     { kind: "mutation", entity: "stock_batch", entityId: "R1", action: "create" },
                     { kind: "mutation", entity: "order", entityId: "O", action: "update", before: { a: 1 } },
                     { kind: "delta", entity: "inventory", entityId: "P" },
                     { kind: "mutation", entity: "order", entityId: "O2", action: "create", before: { a: 1 } }]
        var m = AF.opRecords(mixed)
        compare(m.length, 3)
        compare(m[0].entityId, "O")
        compare(m[1].entityId, "P")
        compare(m[2].entityId, "O2")
    }
    function test_fixed_texts_are_set_different_and_honest() {
        var names = ["OFFLINE_TEXT", "QUEUED_TEXT", "UNCONFIRMED_TEXT", "REPLAYED_TEXT", "DISCARDED_TEXT", "BUSY_TEXT", "COMPLETING_TEXT",
                     "PARKED_TEXT", "STOCK_INCOMPLETE_TEXT", "LEDGER_INCOMPLETE_TEXT", "NOT_COMPLETED_TEXT"]
        var seen = {}
        for (var i = 0; i < names.length; ++i) {
            var t = AF[names[i]]
            compare(typeof t, "string")
            verify(t.length > 10)
            verify(seen[t] !== true)
            seen[t] = true
        }
        verify(AF.OFFLINE_TEXT.indexOf("needs an internet connection") >= 0)
        var may = ["QUEUED_TEXT", "UNCONFIRMED_TEXT", "REPLAYED_TEXT"]
        for (var j = 0; j < may.length; ++j) compare(AF[may[j]].toLowerCase().indexOf("nothing was saved"), -1)
        verify(AF.UNCONFIRMED_TEXT.indexOf("may have saved") >= 0)
        verify(/Nothing was saved$/.test(AF.PARKED_TEXT))
        verify(/nothing was saved$/.test(AF.DISCARDED_TEXT))
    }
    function test_refusalText_rows() {
        compare(AF.refusalText({ reason: "not-completed" }), "Only completed orders can be adjusted")
        compare(AF.refusalText({ reason: "ledger-incomplete" }), AF.LEDGER_INCOMPLETE_TEXT)
        compare(AF.refusalText({ reason: "stock-incomplete" }), AF.STOCK_INCOMPLETE_TEXT)
        compare(AF.refusalText({ reason: "out-of-stock", errors: ["A", "", "B"] }), "A\nB")
        verify(/Please report this$/.test(AF.refusalText({ reason: "out-of-stock" })))
        compare(AF.refusalText({ reason: "bad-lines", index: 1 }, ["Tomato", "Onion"]),
                "Line 2 (Onion): the quantity must be a whole number of 0 or more, the price at most 1000000000 and the discount a valid amount")
        verify(AF.refusalText({ reason: "bad-lines", index: -1 }).indexOf("could not be read") > 0)
        compare(AF.refusalText({ reason: "bad-key" }), "Could not save the order edit (bad-key). Please report this")
        verify(/reason, the note or who is making this edit.*sign in again.*Please report this$/.test(AF.refusalText({ reason: "bad-text" })))
        verify(/Please report this$/.test(AF.refusalText(null)))
    }
    function test_productAt() {
        var ops = [{ entity: "stock_batch", entityId: "B1" }, { entity: "inventory", entityId: "P1" }]
        compare(AF.productAt({ opIndex: 1 }, ops), "P1")
        compare(AF.productAt({ opIndex: 0 }, ops), "")
        compare(AF.productAt({ opIndex: "1" }, ops), "")
        compare(AF.productAt(null, ops), "")
        compare(AF.productAt({ opIndex: 1 }, null), "")
    }
    function test_failure_texts() {
        compare(AF.failureText({ discarded: true }), AF.DISCARDED_TEXT)
        compare(AF.deferredFailureText({ discarded: true }), "")
        compare(AF.failureText({ error: "insufficient-quantity" }, "Tomato").indexOf("Tomato: stock ran out"), 0)
        var role = AF.failureText({ error: "role-not-allowed" })
        verify(role.indexOf("no longer allows editing completed orders") > 0)
        compare(role.indexOf("Nothing was saved"), -1)
        compare(AF.deferredFailureText({ error: "conflict" }).indexOf("A queued order edit was not saved. "), 0)
        // review PR #233: the role and membership gates run before the replay check, so "was not saved" would be a guess for them
        var gates = ["role-not-allowed", "no-tenant-context"]
        for (var g = 0; g < gates.length; ++g) {
            var t = AF.deferredFailureText({ error: gates[g] }, "")
            compare(t.indexOf("A queued order edit could not be confirmed. "), 0)
            compare(t.indexOf("not saved"), -1)
            compare(t, "A queued order edit could not be confirmed. " + AF.failureText({ error: gates[g] }, ""))
        }
        compare(AF.deferredFailureText({ error: "constructor" }).indexOf("A queued order edit was not saved. "), 0)
        compare(FC.forAdjustOrder({ error: "role-not-allowed" }, "").kind, "role")
        compare(FC.forRejection({ error: "role-not-allowed" }, "").kind, "unknown")
        // review leftover: the membership gate shows the shared access text for adjust only
        compare(FC.forAdjustOrder({ error: "no-tenant-context" }, "").kind, "access")
        compare(FC.forAdjustOrder({ error: "no-tenant-context" }, "").text, FC.forAccess().text)
        compare(FC.forRejection({ error: "no-tenant-context" }, "").kind, "unknown")
        compare(AF.deferredFailureText({ error: "no-tenant-context" }, ""), "A queued order edit could not be confirmed. " + FC.forAccess().text)
    }
    function test_rereadScope() {
        compare(AF.rereadScope("replayed"), { orders: true, inventory: true, batches: true, ledger: true })
        compare(AF.rereadScope("unconfirmed"), { orders: true, inventory: true, batches: true, ledger: true })
        compare(AF.rereadScope({ error: "role-not-allowed" }), { orders: true, inventory: true, batches: true, ledger: true })
        compare(AF.rereadScope({ error: "conflict" }), { orders: true, inventory: false, batches: false, ledger: false })
        compare(AF.rereadScope({ error: "not-found" }), { orders: true, inventory: true, batches: true, ledger: false })
        compare(AF.rereadScope({ error: "insufficient-quantity" }), { orders: false, inventory: true, batches: true, ledger: false })
        compare(AF.rereadScope("applied"), { orders: false, inventory: false, batches: false, ledger: false })
        compare(AF.rereadScope({ error: "conflict", discarded: true }), { orders: false, inventory: false, batches: false, ledger: false })
        compare(AF.rereadScope(null), { orders: false, inventory: false, batches: false, ledger: false })
    }
    function test_doneText() {
        compare(AF.doneText("queued"), AF.QUEUED_TEXT)
        compare(AF.doneText("unconfirmed"), AF.UNCONFIRMED_TEXT)
        compare(AF.doneText("replayed"), AF.REPLAYED_TEXT)
        compare(AF.doneText("applied", []), "")
        compare(AF.doneText("applied", ["Onion", "Onion", ""]), "Saved. Not put back in stock, because the product no longer exists: Onion, a deleted product")
        compare(AF.doneText("rejected", ["Onion"]), "")
    }
}
