import QtQuick
import QtTest
import "../qml/model"

// Ledger and feed row ids must be unique even inside one millisecond with a repeating random draw: the outbox merges
// calls that share an entity id, so a duplicate silently drops a row (found as a flaky failure on PR #240).
// The random draw is pinned to one value, so only the sequence number can keep the ids apart.
TestCase {
    name: "UniqueLedgerIds"

    function init() {
        TransactionStore.entries = []
        ActivityLog.entries = []
        InventoryStore.products = []
        OutboxStore.clear()
        AuthStore.idToken = ""
        AuthStore._settings.sessionJson = ""
        TransactionStore._rand = function() { return 0.5 }
        ActivityLog._rand = function() { return 0.5 }
    }

    function cleanup() {
        TransactionStore._rand = Math.random
        ActivityLog._rand = Math.random
        TransactionStore.entries = []
        ActivityLog.entries = []
        OutboxStore.clear()
    }

    function test_transaction_ids_never_repeat_in_a_tight_loop() {
        var seen = {}
        for (var i = 0; i < 3000; ++i) {
            var id = TransactionStore._nextId("s")
            verify(!seen[id], "duplicate " + id)
            seen[id] = true
        }
    }

    function test_transaction_id_keeps_its_kind_prefix() {
        verify(TransactionStore._nextId("pa").indexOf("tx-pa-") === 0)
    }

    function test_every_sale_line_reaches_the_outbox() {
        var line = { productId: "P1", name: "Widget", price: 100, quantity: 1, taxable: false, taxPercent: 0,
                     discountType: "flat", discountValue: 0, consumption: [] }
        var order = { orderId: "ORD-001", date: "2026-09-26", orderChannel: "store", staffId: "S1",
                      products: [line, Object.assign({}, line, { productId: "P2" })] }
        for (var i = 0; i < 25; ++i) TransactionStore.recordSaleFromOrder(order)
        compare(TransactionStore.entries.length, 50)
        compare(OutboxStore.items.length, 50)
    }

    function test_activity_ids_never_repeat_in_a_tight_loop() {
        var seen = {}
        for (var i = 0; i < 200; ++i) {
            ActivityLog.record("info", "t", "s", "e")
            var id = ActivityLog.entries[0].id
            verify(!seen[id], "duplicate " + id)
            seen[id] = true
        }
    }
}
