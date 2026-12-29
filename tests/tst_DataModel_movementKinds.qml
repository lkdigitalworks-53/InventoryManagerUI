import QtQuick
import QtTest
import "../qml/model"

// P1 S2d-1: DataModel call sites that move product.stock say WHY to the ledger. Left here: order reopened ->
// sales_return "Order reopened - sale reversed - order <id>". The completed-order edit's movements (return, exchange)
// are part of its one adjustOrder operation since atomic-ops AO3b: see tst_DataModel_adjustOrderAtomic.qml.
// The network stays shut: AuthStore.idToken is empty. NOT RUN IN THIS SANDBOX: CI runs it.
TestCase {
    name: "DataModel_movementKinds"

    DataModel { id: dm }

    function init() {
        OrdersStore.orders = []
        TransactionStore.entries = []
        TransactionStore.revision = 0
        TransactionStore.hasMore = false
        InventoryStore.products = [_prod("SKU-1", 10), _prod("SKU-2", 5), _prod("SKU-3", 5)]
        StockBatchStore.batches = [_batch("B1", "SKU-1", 0), _batch("B2", "SKU-2", 5), _batch("B3", "SKU-3", 5)]
        OutboxStore.clear()
        Gateway.clear()
        AuthStore.idToken = ""
        AuthStore._settings.sessionJson = ""
        AuthStore.isAuthenticated = false
        AuthService.isOnline = true
        dm.stockErrorMsg = ""
    }
    function cleanup() { OutboxStore.clear() }

    function _prod(id, stock) {
        return { productId: id, name: "Widget " + id, sku: id, category: "", description: "", unit: "pc",
                 price: 100, sellingPrice: 100, taxable: false, taxPercent: 0, size: "", stock: stock, minStock: 0 }
    }
    function _batch(id, pid, remaining) {
        return { batchId: id, productId: pid, supplierId: "S1", qtyReceived: 5, qtyRemaining: remaining, unitCost: 50,
                 receivedDate: "2026-08-01T00:00:00.000Z", poId: "", note: "",
                 createdAt: "2026-08-01T00:00:00.000Z", updatedAt: "2026-08-01T00:00:00.000Z" }
    }
    function _order() {
        return {
            orderId: "ORD-SYNC-1", customer: "Test Customer", status: "completed", date: "2026-08-11",
            email: "", phone: "", notes: "", orderChannel: "", staffId: "", adjustments: [],
            products: [{ productId: "SKU-1", name: "Widget", price: 100, quantity: 2,
                         consumption: [{ batchId: "B1", supplierId: "S1", qtyConsumed: 2, unitCost: 50 }] }]
        }
    }
    function _inv(id) {
        return OutboxStore.items.filter(function(i) { return i.entity === "inventory" && i.entityId === id && i.deltas })
    }
    // ── reopen ───────────────────────────────────────────────────────────
    function test_reopening_a_completed_order_queues_a_sales_return_per_line() {
        dm._reverseCompletedOrder(_order())
        var items = _inv("SKU-1")
        compare(items.length, 1)
        compare(items[0].deltas.stock, 2)
        compare(items[0].movements[0].kind, "sales_return")
        compare(items[0].movements[0].qty, 2)
        compare(items[0].movements[0].reason, "Order reopened - sale reversed - order ORD-SYNC-1")
    }
    function test_reopening_an_order_without_a_product_id_queues_no_stock_row() {
        var o = _order()
        o.products[0].productId = ""
        dm._reverseCompletedOrder(o)
        compare(OutboxStore.items.filter(function(i) { return i.entity === "inventory" }).length, 0)
    }
}
