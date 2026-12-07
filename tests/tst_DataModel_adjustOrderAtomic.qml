import QtQuick
import QtTest
import "../qml/model"
import "../qml/logic"
import "../qml/helper/AdjustFlow.js" as AdjustFlow
import "../qml/helper/SendPolicy.js" as SendPolicy

// atomic-ops AO3b: an edit of a completed order is ONE adjustOrder operation. Design:
// docs/superpowers/specs/2026-12-06-ao3b-adjust-order-wire-design.md
//
// Drives the real DataModel through the real Gateway.recordOperation and the real OutboxStore. The server's answer is simulated the
// way tst_DataModel_completeOrderAtomic.qml does it: OutboxStore.markSent, then Gateway._finishOperation. _results() builds the
// answer from the queued ops (a delta lands on the local value, a mutation echoes its `after`). The same bodies run against the
// REAL server logic in functions/test/adjustWire.test.js.
TestCase {
    id: tc
    name: "DataModel_adjustOrderAtomic"

    readonly property string oid: "ORD-ADJ-1"

    DataModel { id: dm }
    Logic { id: testLogic }
    SignalSpy { id: errorSpy; target: testLogic; signalName: "errorOccurred" }
    SignalSpy { id: noticeSpy; target: testLogic; signalName: "orderAdjustNotice" }
    SignalSpy { id: updatedSpy; target: testLogic; signalName: "orderUpdated" }
    SignalSpy { id: refusedSpy; target: testLogic; signalName: "orderUpdateRefused" }

    function init() {
        OutboxStore.clear()
        Gateway.clear()
        AuthStore.idToken = ""    // keeps Gateway._send's guard closed: no real network
        AuthStore._settings.sessionJson = ""
        AuthService.isOnline = true    // first: going online with no session reloads it and would wipe uid and role
        AuthStore.uid = "u-1"
        AuthStore.role = "manager"
        Gateway.awaitTimeoutMs = SendPolicy.TIMEOUT_AWAIT_MS
        OrdersStore._serverBase = ({})
        OrdersStore.orders = [_order()]
        InventoryStore.products = [_product("SKU-1", 10), _product("SKU-2", 5)]
        StockBatchStore.batches = [_batch("B1", "SKU-1", 3), _batch("B2", "SKU-2", 5)]
        TransactionStore.entries = [_saleRow()]
        TransactionStore.revision = 0
        _synced()
        dm.stockErrorMsg = ""
        dm._adjusts = ({})
        dm._completingOrderIds = ({})
        dm._openCompletions = ({})
        dm.dispatcher = testLogic
        errorSpy.clear(); noticeSpy.clear(); updatedSpy.clear(); refusedSpy.clear()
    }

    function cleanup() {
        dm.dispatcher = null
        Gateway.awaitTimeoutMs = SendPolicy.TIMEOUT_AWAIT_MS
        AuthService.isOnline = false
        AuthStore.role = ""
        AuthStore.uid = ""
        OutboxStore.clear()
    }

    // A re-read after a replay or a rejection restarts the paged fetches (nothing can answer here), so every test starts synced.
    function _synced() {
        var stores = [InventoryStore, StockBatchStore, TransactionStore, OrdersStore]
        for (var i = 0; i < stores.length; ++i) {
            if (stores[i]._retryTimer) stores[i]._retryTimer.stop()
            stores[i].loadingMore = false
            stores[i]._resetPending = false
            stores[i].hasMore = false
        }
    }

    function _product(id, stock) {
        return { productId: id, name: "Widget " + id, sku: id, category: "", description: "", unit: "pc",
                 price: 100, sellingPrice: 100, taxable: false, taxPercent: 0, size: "", stock: stock, minStock: 0 }
    }
    function _batch(id, pid, remaining) {
        return { batchId: id, productId: pid, supplierId: "S1", qtyReceived: 5, qtyRemaining: remaining, unitCost: 50,
                 receivedDate: "2026-09-01T00:00:00.000Z", poId: "", note: "",
                 createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z" }
    }
    function _order() {
        return { orderId: oid, customer: "Test Customer", status: "completed", date: "2026-09-02", email: "", phone: "",
                 notes: "", orderChannel: "", staffId: "", adjustments: [], completionEpoch: 1,
                 subtotal: 200, discount: 0, tax: 0, total: 200,
                 products: [{ productId: "SKU-1", name: "Widget SKU-1", price: 100, quantity: 2, taxable: false, taxPercent: 0,
                              discountType: "flat", discountValue: 0,
                              consumption: [{ batchId: "B1", supplierId: "S1", qtyConsumed: 2, unitCost: 50 }] }] }
    }
    function _saleRow() {
        return { txId: "tx-s-ORD-ADJ-1-1-0", kind: "sale", timestamp: "2026-09-02T00:00:00.000Z", date: "2026-09-02",
                 orderId: oid, productId: "SKU-1", productName: "Widget SKU-1", quantity: 2, unitPrice: 100,
                 net: 200, tax: 0, discountShare: 0, total: 200,
                 consumption: [{ batchId: "B1", supplierId: "S1", qtyConsumed: 2, unitCost: 50 }] }
    }
    function _line(pid, qty) {
        return { productId: pid, name: "Widget " + pid, price: 100, quantity: qty, taxable: false, taxPercent: 0,
                 discountType: "flat", discountValue: 0 }
    }
    function _stock(pid) { return InventoryStore.getById(pid).stock }
    function _remaining(batchId) { return StockBatchStore.getById(batchId).qtyRemaining }
    function _qtyInOrder(pid) {
        var list = OrdersStore.getById(oid).products
        for (var i = 0; i < list.length; ++i) if (list[i].productId === pid) return list[i].quantity
        return 0
    }
    function _adjustItems() {
        var out = []
        for (var i = 0; i < OutboxStore.items.length; ++i)
            if (OutboxStore.items[i].opType === "adjustOrder") out.push(OutboxStore.items[i])
        return out
    }
    function _results(ops) {
        var out = []
        for (var i = 0; i < ops.length; ++i) {
            var op = ops[i]
            if (op.kind === "delta") {
                var after = op.entity === "inventory" ? { stock: _stock(op.entityId) + op.deltas.stock }
                                                      : { qtyRemaining: _remaining(op.entityId) + op.deltas.qtyRemaining }
                out.push({ kind: "delta", entity: op.entity, entityId: op.entityId, after: after })
            } else out.push({ kind: "mutation", entity: op.entity, entityId: op.entityId, after: op.after })
        }
        return out
    }
    // Production order: the item leaves the outbox, then waiters, then the signal.
    function _answer(item, result) {
        OutboxStore.markSent(item.requestId)
        Gateway._finishOperation({ requestId: item.requestId, opType: "adjustOrder" }, result)
    }
    function _applied(item, replay) { _answer(item, { ok: true, results: _results(item.ops), idempotentReplay: replay === true }) }

    // Sends one edit and records every callback.
    function _send(newLines, reason) {
        var got = { calls: [], sent: 0 }
        dm._tryAdjustOrder(oid, newLines, reason || "return", "restock", "", function(ok, status, message, dropped) {
            got.calls.push({ ok: ok, status: status, message: message, dropped: dropped })
        }, function() { got.sent++ })
        return got
    }
    function _untouched() {
        compare(_stock("SKU-1"), 10)
        compare(_remaining("B1"), 3)
        compare(_qtyInOrder("SKU-1"), 2)
    }
    function _refusedWith(got, message) {
        compare(got.calls.length, 1)
        compare(got.calls[0].ok, false)
        compare(got.calls[0].status, "refused")
        compare(got.calls[0].message, message)
        compare(got.sent, 0)
        compare(dm.stockErrorMsg, message)
    }

    // ── happy path ───────────────────────────────────────────────────────

    function test_a_return_is_one_operation_and_nothing_local_changes_before_the_answer() {
        var got = _send([_line("SKU-1", 1)])
        compare(_adjustItems().length, 1)
        compare(OutboxStore.items.length, 1, "no separate delta or mutation writes any more")
        compare(got.sent, 1)
        compare(got.calls.length, 0, "awaiting the server")
        _untouched()
        compare(TransactionStore.entries.length, 1)

        _applied(_adjustItems()[0])
        compare(got.calls.length, 1, "the signal after the live answer does not answer twice")
        compare(got.calls[0].status, "applied")
        compare(_stock("SKU-1"), 11)
        compare(_remaining("B1"), 4)
        compare(_qtyInOrder("SKU-1"), 1)
        compare(TransactionStore.entries.length, 2)
        compare(TransactionStore.entries[0].kind, "return")
        compare(OrdersStore.getById(oid).adjustments.length, 1)
        compare(OrdersStore.getById(oid).total, 100)
        compare(dm.stockErrorMsg, "")
        compare(dm.adjustHoldMessage(oid), "")
        compare(OutboxStore.items.length, 0, "applying the answer sends nothing")
    }

    function _inventoryOps(pid) {
        return _adjustItems()[0].ops.filter(function(o) { return o.entity === "inventory" && o.entityId === pid })
    }

    function test_a_return_names_its_movement() {
        _send([_line("SKU-1", 1)])
        var ops = _inventoryOps("SKU-1")
        compare(ops.length, 1)
        compare(ops[0].deltas.stock, 1)
        compare(ops[0].movements.length, 1)
        compare(ops[0].movements[0].kind, "sales_return")
        compare(ops[0].movements[0].qty, 1)
        compare(ops[0].movements[0].reason, "Return - order ORD-ADJ-1")
    }

    function test_removing_the_whole_line_credits_the_full_quantity() {
        _send([])
        compare(_inventoryOps("SKU-1")[0].deltas.stock, 2)
        _applied(_adjustItems()[0])
        compare(_stock("SKU-1"), 12)
        compare(_remaining("B1"), 5)
        compare(OrdersStore.getById(oid).products.length, 0)
        compare(OrdersStore.getById(oid).total, 0)
    }

    function test_a_damaged_return_changes_no_stock_but_records_both_movements() {
        dm._tryAdjustOrder(oid, [_line("SKU-1", 1)], "return", "damaged", "", function() {})
        var ops = _inventoryOps("SKU-1")
        compare(ops.length, 1)
        compare(ops[0].deltas.stock, 0)
        compare(ops[0].movements.map(function(m) { return m.kind + " " + m.qty }), ["sales_return 1", "write_off -1"])
        _applied(_adjustItems()[0])
        compare(_stock("SKU-1"), 10)
        compare(_remaining("B1"), 3)
        compare(_qtyInOrder("SKU-1"), 1)
    }

    function test_an_added_unit_is_a_floored_sale_movement() {
        _send([_line("SKU-1", 2), _line("SKU-2", 1)], "exchange")
        var ops = _inventoryOps("SKU-2")
        compare(ops.length, 1)
        compare(ops[0].deltas.stock, -1)
        compare(ops[0].floors.stock, 0, "reject below zero, never clamp")
        compare(ops[0].movements[0].kind, "sale")
        compare(ops[0].movements[0].reason, "Exchange / modify - order ORD-ADJ-1")
    }

    function test_an_exchange_moves_both_products_together() {
        var got = _send([_line("SKU-1", 1), _line("SKU-2", 2)], "exchange")
        _applied(_adjustItems()[0])
        compare(got.calls[0].status, "applied")
        compare(_stock("SKU-1"), 11)
        compare(_stock("SKU-2"), 3)
        compare(_remaining("B2"), 3)
        compare(_qtyInOrder("SKU-2"), 2)
    }

    // ── refused before anything is queued ────────────────────────────────

    function test_offline_is_refused() {
        AuthService.isOnline = false
        _refusedWith(_send([_line("SKU-1", 1)]), AdjustFlow.OFFLINE_TEXT)
        compare(OutboxStore.items.length, 0)
        _untouched()
    }

    function test_an_order_that_is_not_completed_is_refused() {
        var o = _order()
        o.status = "pending"
        OrdersStore.orders = [o]
        _refusedWith(_send([_line("SKU-1", 1)]), AdjustFlow.NOT_COMPLETED_TEXT)
        compare(OutboxStore.items.length, 0)
    }

    function test_a_ledger_still_loading_is_refused() {
        TransactionStore.hasMore = true
        _refusedWith(_send([_line("SKU-1", 1)]), AdjustFlow.LEDGER_INCOMPLETE_TEXT)
        compare(OutboxStore.items.length, 0)
        _untouched()
    }

    function test_products_or_batches_still_loading_are_refused() {
        InventoryStore.hasMore = true
        _refusedWith(_send([_line("SKU-1", 1)]), AdjustFlow.STOCK_INCOMPLETE_TEXT)
        InventoryStore.hasMore = false
        StockBatchStore.hasMore = true
        _refusedWith(_send([_line("SKU-1", 1)]), AdjustFlow.STOCK_INCOMPLETE_TEXT)
        compare(OutboxStore.items.length, 0)
    }

    function test_a_queued_completion_is_refused() {
        OutboxStore.enqueueOperation({ requestId: "completeOrder:ORD-ADJ-1:2", opType: "completeOrder",
                                       ops: [{ kind: "mutation", entity: "order", entityId: oid }] })
        _refusedWith(_send([_line("SKU-1", 1)]), AdjustFlow.COMPLETING_TEXT)
        compare(_adjustItems().length, 0)
    }

    function test_a_stuck_write_on_a_product_the_edit_touches_is_refused() {
        var it = OutboxStore.enqueue({ requestId: "park-SKU-1", entity: "inventory", entityId: "SKU-1",
                                       action: "update", before: { v: 0 }, after: { v: 1 } })
        OutboxStore.setStuckMeta(it.requestId, { failures: 5, stuck: true, terminal: true })
        _refusedWith(_send([_line("SKU-1", 1)]), AdjustFlow.PARKED_TEXT)
        compare(_adjustItems().length, 0)
    }

    function test_nothing_changed_sends_nothing() {
        var got = _send([_line("SKU-1", 2)])
        compare(got.calls.length, 1)
        compare(got.calls[0].ok, true)
        compare(got.calls[0].status, "noop")
        compare(got.sent, 0)
        compare(OutboxStore.items.length, 0)
    }

    function test_adding_more_than_the_stock_names_the_product() {
        var got = _send([_line("SKU-1", 2), _line("SKU-2", 6)], "exchange")
        compare(got.calls[0].ok, false)
        verify(got.calls[0].message.indexOf("Widget SKU-2") >= 0, got.calls[0].message)
        compare(OutboxStore.items.length, 0)
    }

    // ── one edit at a time ───────────────────────────────────────────────

    function test_a_second_edit_while_the_first_waits_is_refused() {
        var first = _send([_line("SKU-1", 1)])
        _refusedWith(_send([_line("SKU-1", 0)]), AdjustFlow.BUSY_TEXT)
        compare(_adjustItems().length, 1)
        _applied(_adjustItems()[0])
        compare(first.calls[0].status, "applied")
        var next = _send([])
        compare(next.sent, 1, "released once the first is answered")
    }

    function test_the_order_and_its_products_are_held_while_the_edit_is_queued() {
        _send([_line("SKU-1", 1)])
        compare(InventoryStore.hasQueuedAdjust("SKU-1"), true)
        compare(InventoryStore.hasQueuedAdjust("SKU-2"), false)

        testLogic.updateOrder(oid, { status: "pending" })
        compare(refusedSpy.count, 1, "reopening now would reverse the OLD lines")
        compare(refusedSpy.signalArguments[0][1], AdjustFlow.BUSY_TEXT)
        compare(OrdersStore.getById(oid).status, "completed")
        compare(OutboxStore.items.length, 1)
        compare(updatedSpy.count, 0)

        _applied(_adjustItems()[0])
        compare(InventoryStore.hasQueuedAdjust("SKU-1"), false)
        compare(dm.adjustBlockedMessage(oid), "")
    }

    // ── what the server can answer ───────────────────────────────────────

    // "operation-too-large" re-reads nothing (AdjustFlow.rereadScope), so every local value can be checked afterwards.
    function test_a_rejection_changes_nothing() {
        var got = _send([_line("SKU-1", 1)])
        _answer(_adjustItems()[0], { ok: false, error: "operation-too-large" })
        compare(got.calls.length, 1)
        compare(got.calls[0].ok, false)
        compare(got.calls[0].status, "rejected")
        verify(got.calls[0].message.length > 0)
        compare(dm.stockErrorMsg, got.calls[0].message)
        _untouched()
        compare(TransactionStore.entries.length, 1)
        compare(OutboxStore.items.length, 0)
        compare(dm.adjustHoldMessage(oid), "")
    }

    // A conflict re-reads the order only: stock and batches on screen stay as they were.
    function test_a_conflict_changes_no_stock() {
        var got = _send([_line("SKU-1", 1)])
        _answer(_adjustItems()[0], { ok: false, error: "conflict", opIndex: 0 })
        compare(got.calls[0].status, "rejected")
        compare(_stock("SKU-1"), 10)
        compare(_remaining("B1"), 3)
        compare(TransactionStore.entries.length, 1)
    }

    // A replayed or unreadable answer re-reads all four stores (the lists restart empty) and books nothing from the answer.
    function test_a_replayed_answer_is_not_applied() {
        var got = _send([_line("SKU-1", 1)])
        _applied(_adjustItems()[0], true)
        compare(got.calls[0].ok, true)
        compare(got.calls[0].status, "replayed")
        compare(TransactionStore.entries.length, 0, "no return row from the stored answer")
        compare(TransactionStore.hasMore, true, "the ledger is being read again")
    }

    function test_an_unreadable_answer_is_not_applied() {
        var got = _send([_line("SKU-1", 1)])
        _answer(_adjustItems()[0], { ok: true, results: [{ kind: "nonsense" }] })
        compare(got.calls[0].ok, true)
        compare(got.calls[0].status, "unconfirmed")
        compare(TransactionStore.entries.length, 0)
        compare(TransactionStore.hasMore, true)
    }

    function test_no_answer_in_time_is_queued_and_the_late_answer_applies_once() {
        Gateway.awaitTimeoutMs = 50
        var got = _send([_line("SKU-1", 1)])
        tryVerify(function() { return got.calls.length === 1 }, 5000)
        compare(got.calls[0].status, "queued")
        compare(dm.adjustHoldMessage(oid), AdjustFlow.BUSY_TEXT)
        _untouched()

        _applied(_adjustItems()[0])
        compare(got.calls.length, 1)
        compare(_stock("SKU-1"), 11)
        compare(_qtyInOrder("SKU-1"), 1)
        compare(noticeSpy.count, 1)
        compare(noticeSpy.signalArguments[0][0], AdjustFlow.APPLIED_TEXT)
    }

    function test_a_late_rejection_is_announced_once() {
        Gateway.awaitTimeoutMs = 50
        var got = _send([_line("SKU-1", 1)])
        tryVerify(function() { return got.calls.length === 1 }, 5000)
        _answer(_adjustItems()[0], { ok: false, error: "operation-too-large" })
        compare(errorSpy.count, 1)
        compare(errorSpy.signalArguments[0][0], "order")
        verify(errorSpy.signalArguments[0][1].indexOf("A queued order edit was not saved.") === 0,
               errorSpy.signalArguments[0][1])
        _untouched()
    }

    function test_a_discarded_edit_is_silent() {
        Gateway.awaitTimeoutMs = 50
        var got = _send([_line("SKU-1", 1)])
        tryVerify(function() { return got.calls.length === 1 }, 5000)
        _answer(_adjustItems()[0], { ok: false, discarded: true })
        compare(errorSpy.count, 0)
        compare(dm.adjustHoldMessage(oid), "")
    }

    // ── the screen's route: logic.adjustOrder ────────────────────────────

    function test_the_signal_route_announces_sending_then_updated() {
        testLogic.adjustOrder(oid, [_line("SKU-1", 1)], "return", "restock", "")
        compare(noticeSpy.count, 1)
        compare(noticeSpy.signalArguments[0][0], AdjustFlow.SENDING_TEXT)
        compare(updatedSpy.count, 0)
        _applied(_adjustItems()[0])
        compare(noticeSpy.count, 2)
        compare(noticeSpy.signalArguments[1][0], AdjustFlow.APPLIED_TEXT)
        compare(updatedSpy.count, 1)
        compare(errorSpy.count, 0)
    }

    function test_the_signal_route_shows_a_refusal_as_an_error() {
        AuthService.isOnline = false
        testLogic.adjustOrder(oid, [_line("SKU-1", 1)], "return", "restock", "")
        compare(errorSpy.count, 1)
        compare(errorSpy.signalArguments[0][1], AdjustFlow.OFFLINE_TEXT)
        compare(noticeSpy.count, 0)
        compare(updatedSpy.count, 0)
    }

    function test_a_sale_of_a_product_in_a_queued_edit_waits() {
        _send([_line("SKU-1", 1)])
        OrdersStore.orders = OrdersStore.orders.concat([{ orderId: "ORD-NEW", customer: "N", status: "pending", date: "2026-09-03",
            email: "", phone: "", notes: "", orderChannel: "", staffId: "", adjustments: [], completionEpoch: 0,
            products: [_line("SKU-1", 1)] }])
        var result = null
        dm._tryCompleteOrder("ORD-NEW", function(ok) { result = ok })
        compare(result, false)
        compare(dm.stockErrorMsg, "Widget SKU-1: " + InventoryStore.adjustPendingSaleMessage)
        compare(OrdersStore.getById("ORD-NEW").status, "pending")
        compare(OutboxStore.items.length, 1, "only the edit is queued")
    }

    function test_staff_may_not_adjust() {
        AuthStore.role = "staff"
        testLogic.adjustOrder(oid, [_line("SKU-1", 1)], "return", "restock", "")
        compare(errorSpy.count, 1)
        compare(errorSpy.signalArguments[0][0], "auth")
        compare(OutboxStore.items.length, 0)
    }

    function test_the_import_route_reports_a_queued_edit() {
        Gateway.awaitTimeoutMs = 50
        var got = null
        dm.adjustOrderForImport(oid, [_line("SKU-1", 1)], "return", "restock", "", function(r) { got = r })
        tryVerify(function() { return got !== null }, 5000)
        compare(got.ok, true)
        compare(got.queued, true)
    }

    // ── monkey: random quantities, units are never created or lost ───────

    function test_monkey_random_edits_conserve_units() {
        var seed = 7
        function next(n) { seed = (seed * 48271) % 2147483647; return seed % n }
        var applied = 0
        for (var i = 0; i < 40; ++i) {
            _synced()
            var want = 1 + next(5)
            var got = _send([_line("SKU-1", want)], "exchange")
            if (_adjustItems().length === 0) {
                compare(got.calls.length, 1, "step " + i)
                compare(got.calls[0].status, "noop", "step " + i + ": " + got.calls[0].message)
                continue
            }
            _applied(_adjustItems()[0])
            applied++
            compare(got.calls[0].status, "applied", "step " + i)
            compare(_qtyInOrder("SKU-1"), want, "step " + i)
            compare(_stock("SKU-1") + want, 12, "step " + i)
            var used = 0
            var consumption = OrdersStore.getById(oid).products[0].consumption
            for (var c = 0; c < consumption.length; ++c) used += consumption[c].qtyConsumed
            compare(used, want, "step " + i + ": consumption matches the line")
            compare(_remaining("B1") + used, 5, "step " + i)
            compare(OutboxStore.items.length, 0, "step " + i)
        }
        verify(applied > 10, "the run must really have edited: " + applied)
    }
}
