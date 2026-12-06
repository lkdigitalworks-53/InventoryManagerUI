import QtQuick
import QtTest
import "../qml/model"

// P1 F1 (design 2026-12-05-p1-f1-edit-reason-to-ledger-design.md): Edit Product that LOWERS stock needs a typed
// reason, and the reason rides on the queued edit (OutboxStore merge keeps every one). Offline harness (no idToken):
// nothing is sent. NOT RUN IN THIS SANDBOX: CI runs it.
TestCase {
    name: "InventoryStore_editReason"

    function init() {
        AuthStore.idToken = ""
        OutboxStore.clear()
        ActivityLog.clear()
        TransactionStore.entries = []
        InventoryStore._pendingUpdateActivity = ({})
        InventoryStore.products = [InventoryStore._newProductDoc(
            "PRD-001", "Widget", "SKU-1", "General", 10, 2, 100, 120, false, 0, "", "pc", "A widget", "SUP-001")]
    }
    function cleanup() { OutboxStore.clear(); ActivityLog.clear() }

    function _edit() { return OutboxStore.items.filter(function(i) { return i.entity === "inventory" })[0] }
    function _stock() { return InventoryStore.getById("PRD-001").stock }

    // ── refusal before anything is queued ────────────────────────────────
    function test_decrease_without_reason_is_refused_and_nothing_changes() {
        var r = InventoryStore.updateProduct("PRD-001", { stock: 7 }, "")
        compare(r, InventoryStore.stockReasonMessage)
        compare(_stock(), 10)
        compare(OutboxStore.items.length, 0)
        compare(TransactionStore.entries.length, 0)
    }
    function test_two_visible_characters_are_not_enough() {
        compare(InventoryStore.updateProduct("PRD-001", { stock: 7 }, " ab "), InventoryStore.stockReasonMessage)
        compare(OutboxStore.items.length, 0)
    }
    function test_invisible_characters_do_not_count() {
        compare(InventoryStore.updateProduct("PRD-001", { stock: 7 }, "\u200b\u200b\u200b"), InventoryStore.stockReasonMessage)
    }
    function test_updateRefusal_says_the_same_without_side_effects_edge() {
        compare(InventoryStore.updateRefusal("PRD-001", { stock: 7 }, ""), InventoryStore.stockReasonMessage)
        compare(InventoryStore.updateRefusal("PRD-001", { stock: 7 }, "recount"), "")
        compare(InventoryStore.updateRefusal("PRD-001", { stock: 7 }), InventoryStore.stockReasonMessage, "no reason argument = no reason")
        compare(_stock(), 10)
    }
    function test_unknown_product_is_not_a_reason_problem_edge() {
        compare(InventoryStore.updateRefusal("NOPE", { stock: 1 }, ""), "")
    }

    // ── what does not need a reason ──────────────────────────────────────
    function test_increase_unchanged_and_other_fields_need_no_reason() {
        verify(InventoryStore.updateProduct("PRD-001", { stock: 12 }, "") === undefined)
        verify(InventoryStore.updateProduct("PRD-001", { sellingPrice: 150 }, "") === undefined)
        verify(InventoryStore.updateProduct("PRD-001", { stock: 12 }, "") === undefined, "same stock again")
        compare(_stock(), 12)
    }

    // ── the reason rides on the queued edit ──────────────────────────────
    function test_the_typed_reason_is_on_the_queued_edit() {
        verify(InventoryStore.updateProduct("PRD-001", { stock: 7 }, "  damaged in rain ") === undefined)
        compare(_edit().stockReason, "damaged in rain")
        compare(_edit().action, "update")
    }
    function test_an_edit_that_does_not_touch_stock_carries_no_stock_reason() {
        InventoryStore.updateProduct("PRD-001", { sellingPrice: 150 }, "price fix")
        compare(_edit().stockReason, undefined)
        compare("stockReason" in _edit(), false)
    }
    function test_an_increase_keeps_its_optional_reason() {
        InventoryStore.updateProduct("PRD-001", { stock: 12 }, "found a box")
        compare(_edit().stockReason, "found a box")
    }
    function test_two_edits_merge_and_keep_both_reasons() {
        InventoryStore.updateProduct("PRD-001", { stock: 8 }, "recount")
        InventoryStore.updateProduct("PRD-001", { stock: 6 }, "damaged")
        compare(OutboxStore.items.filter(function(i) { return i.entity === "inventory" }).length, 1)
        compare(_edit().stockReason, "recount; damaged")
        compare(_edit().before.stock, 10)
        compare(_edit().after.stock, 6)
    }
    function test_a_later_price_only_edit_keeps_the_earlier_stock_reason() {
        InventoryStore.updateProduct("PRD-001", { stock: 8 }, "recount")
        InventoryStore.updateProduct("PRD-001", { sellingPrice: 150 }, "price fix")
        compare(_edit().stockReason, "recount")
    }
    function test_the_same_reason_twice_is_not_doubled() {
        InventoryStore.updateProduct("PRD-001", { stock: 8 }, "recount")
        InventoryStore.updateProduct("PRD-001", { stock: 6 }, "recount")
        compare(_edit().stockReason, "recount")
    }
    // PR #237 second sweep, KNOWN-ISSUES 253: the stored text is already "recount; damaged", a third edit says "damaged" again
    function test_the_same_reason_in_a_later_edit_is_not_doubled() {
        InventoryStore.updateProduct("PRD-001", { stock: 8 }, "recount")
        InventoryStore.updateProduct("PRD-001", { stock: 6 }, "damaged")
        InventoryStore.updateProduct("PRD-001", { stock: 5 }, "damaged")
        compare(OutboxStore.items.filter(function(i) { return i.entity === "inventory" }).length, 1)
        compare(_edit().stockReason, "recount; damaged")
        compare(_edit().before.stock, 10)
        compare(_edit().after.stock, 5)
    }
    function test_a_merge_into_a_non_update_item_drops_the_reason_edge() {
        OutboxStore.clear()
        OutboxStore.enqueue({ requestId: "c1", entity: "inventory", entityId: "PRD-001", action: "create", before: null, after: {} })
        OutboxStore.enqueue({ requestId: "e1", entity: "inventory", entityId: "PRD-001", action: "update", before: {}, after: {}, stockReason: "recount" })
        compare(OutboxStore.items.length, 1)
        compare(OutboxStore.items[0].action, "create")
        compare("stockReason" in OutboxStore.items[0], false)
    }
    function test_a_long_merged_reason_is_cut_at_500_without_half_an_emoji_edge() {
        var a = ""; for (var i = 0; i < 499; ++i) a += "a"
        OutboxStore.enqueue({ requestId: "e1", entity: "inventory", entityId: "PRD-001", action: "update", before: {}, after: {}, stockReason: a })
        OutboxStore.enqueue({ requestId: "e2", entity: "inventory", entityId: "PRD-001", action: "update", before: {}, after: {}, stockReason: "\ud83d\ude00 x" })
        var out = OutboxStore.items[0].stockReason
        verify(out.length <= 500)
        var last = out.charCodeAt(out.length - 1)
        verify(!(last >= 0xD800 && last <= 0xDBFF), "no lone high surrogate")
    }
    function test_the_reason_survives_a_reload_of_the_outbox() {
        InventoryStore.updateProduct("PRD-001", { stock: 7 }, "recount")
        var saved = JSON.parse(JSON.stringify(OutboxStore.items))
        compare(saved[0].stockReason, "recount")
    }

    // ── monkey: every accepted decrease leaves a >=3 visible-char reason on the item ──
    function test_monkey_no_decrease_is_ever_queued_without_a_reason() {
        var seed = 7
        function rnd(n) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
        var reasons = ["", " ", "ab", "abc", "\u200b\u200b\u200b", "recount", "  x y z  "]
        for (var step = 0; step < 60; ++step) {
            OutboxStore.clear()
            InventoryStore.products = [InventoryStore._newProductDoc(
                "PRD-001", "Widget", "SKU-1", "General", 10, 2, 100, 120, false, 0, "", "pc", "A widget", "SUP-001")]
            var edits = 1 + rnd(4)
            for (var e = 0; e < edits; ++e)
                InventoryStore.updateProduct("PRD-001", { stock: rnd(15) }, reasons[rnd(reasons.length)])
            var item = _edit()
            if (!item) continue
            if (item.after.stock < item.before.stock)
                verify(item.stockReason !== undefined && item.stockReason.replace(/[\s\u200b]/g, "").length >= 3, "step " + step)
        }
    }
}
