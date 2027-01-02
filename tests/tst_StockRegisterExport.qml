import QtQuick
import QtTest
import "../qml/helper/StockRegisterExport.js" as X
import "../qml/helper/StockRegisterModel.js" as M

// P1 S4c-1: the spreadsheet builder in the real QML engine. The long list (server parity, monkey, wiring) is
// functions/test/stockRegisterExport.test.js.
TestCase {
    name: "StockRegisterExport"

    readonly property var win: ({ fromMs: 1774981800000, toMs: 1777573800000, text: "April", label: "Apr" })

    function product(over) {
        var p = { productId: "p1", name: "Rida", deleted: false, opening: 10, closing: 12, inTotal: 5, outTotal: 3,
                  currentStock: 12, ledgerStock: 12, reconciles: true, movementCount: 3,
                  kinds: { receipt: { in: 5, out: 0 }, sale: { in: 0, out: 3 } } }
        for (var k in over) p[k] = over[k]
        return p
    }
    function body(products) {
        return { ok: true, window: { fromMs: win.fromMs, toMs: win.toMs }, readAt: win.toMs, products: products, counts: {} }
    }
    function opts(role) { return { role: role, businessName: "Shop", showAll: false } }

    function test_happy() {
        var r = X.build(body([product({})]), win, opts("owner"))
        verify(r.ok)
        var s = r.sheets[0].sections[1]
        compare(s.headers.length, 18)
        compare(s.rows[0].length, 18)
        compare(s.rows[0][2], 10)
        compare(s.rows[0][4], 5)
        compare(s.rows[0][6], 3)
        compare(s.rows[0][16], 12)
        compare(r.suggestedName, "stock-register_2026-04-01_to_2026-04-30.xlsx")
    }
    function test_refusals_data() {
        return [
            { tag: "staff", products: [product({})], role: "staff" },
            { tag: "empty", products: [], role: "owner" },
            { tag: "unreadable row", products: [{ productId: "x" }], role: "owner" },
            { tag: "does not add up", products: [product({ closing: 99 })], role: "owner" },
            { tag: "unknown kind", products: [product({ kinds: { mystery: { in: 1, out: 0 } } })], role: "owner" }
        ]
    }
    function test_refusals(data) {
        var r = X.build(body(data.products), win, opts(data.role))
        verify(!r.ok)
        verify(r.text.length > 0)
    }
    function test_safeText() {
        compare(X.safeText("=1+1"), " =1+1")
        compare(X.safeText("http://a"), "http ://a")
        compare(X.safeText("a\u0000b"), "ab")
        compare(X.safeText(null), "")
    }
    function test_netSuppliesLine() {
        var lines = M.detailLines({ kinds: { sale: { in: 0, out: 5 }, sales_return: { in: 2, out: 0 } } })
        compare(lines.length, 3)
        compare(lines[2].netText, "3")
    }
}
