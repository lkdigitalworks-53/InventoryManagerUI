"use strict";

// P1 S2e-2, second review of PR #250. The REAL bodies of the QML functions over fakes (same technique as
// removeStockDialogConfirm.test.js: these dialogs import Felgo and cannot load under qmltestrunner).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { load, plain, extractFunction } = require("./testSupport/qmlHelpers");

const rd = (p) => fs.readFileSync(path.join(__dirname, "..", "..", "qml", p), "utf8");
const EDIT = "pages/EditProductDialog.qml";

// ── E: Edit Product must not put removed units back ───────────────────────

// The form as openFor left it: filled with `opened`, the store now holds `current`, the person typed `typed`.
function form(opened, current, typed) {
    const store = { p: { productId: "p1", stock: current } };
    const ctx = {
        _openStock: opened, stockField: { text: String(typed) }, root: { productId: "p1" }, productId: "p1",
        InventoryStore: { getById: () => store.p },
    };
    vm.createContext(ctx);
    vm.runInContext(extractFunction(EDIT, "_showStock"), ctx);
    vm.runInContext(extractFunction(EDIT, "_stockToSave"), ctx);
    return { ctx, store };
}

test("ES-1 nothing moved: what the person typed is saved (unchanged, raised or lowered)", () => {
    for (const typed of [7, 9, 2, 0]) {
        const { ctx } = form(7, 7, typed);
        assert.equal(ctx._stockToSave(typed), typed);
    }
});

test("ES-2 a removal landed and the stock box was not touched: the removed units are NOT put back", () => {
    const { ctx } = form(7, 4, 7);
    assert.equal(ctx._stockToSave(7), 4);
});

test("ES-3 a removal landed and the person changed the stock: refused, the box shows today's count, the next save works", () => {
    const { ctx } = form(7, 4, 6);
    assert.equal(ctx._stockToSave(6), null);
    assert.equal(ctx.stockField.text, "4");
    assert.equal(ctx._openStock, 4);
    assert.equal(ctx._stockToSave(3), 3);
});

test("ES-4 stock that went UP meanwhile (restock) is kept too, and all units gone is kept as 0", () => {
    assert.equal(form(7, 17, 7).ctx._stockToSave(7), 17);
    assert.equal(form(7, 0, 7).ctx._stockToSave(7), 0);
});

test("ES-5 a product deleted meanwhile: left to the save's own handling, nothing invented", () => {
    const f = form(7, 7, 5);
    f.store.p = null;
    assert.equal(f.ctx._stockToSave(5), 5);
});

test("ES-6 monkey: an untouched box never changes the stock, a stale change is never saved", () => {
    let seed = 11;
    const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let i = 0; i < 2000; i++) {
        const opened = rnd(20), current = rnd(20), typed = rnd(3) === 0 ? opened : rnd(20);
        const got = form(opened, current, typed).ctx._stockToSave(typed);
        if (current === opened) assert.equal(got, typed);
        else if (typed === opened) assert.equal(got, current);
        else assert.equal(got, null);
    }
});

// The real _submit(), so the helper cannot be dropped from the save path.
function submit(opened, current, typed) {
    const sent = [];
    const text = (t) => ({ text: t });
    const ctx = {
        _openStock: opened, _lockState: "granted", productId: "p1", editMode: true,
        root: { productId: "p1" }, stockField: text(String(typed)),
        nameField: text("Tomato"), skuField: text("TOM"), descField: text(""), costField: text("5"), sellField: text("8"),
        minStockField: text("1"), taxableCombo: { currentIndex: 0 }, taxPercentField: text("0"), sizeField: text(""),
        categoryCombo: { currentText: "General" }, unitCombo: { currentText: "Kg" }, reasonField: text(""),
        priceRow: { isMarkupSelected: false }, getSellingPrice: () => 8, errorLabel: text(""),
        LockManager: { release: () => {} }, close: () => {}, qsTr: (s) => ({ arg: (a) => s.replace("%1", a) }),
        InventoryStore: { getById: () => ({ productId: "p1", stock: current }), updateRefusal: () => "" },
        productUpdateRequested: (pid, fields) => sent.push(fields),
    };
    vm.createContext(ctx);
    for (const f of ["_showStock", "_stockToSave", "_submit"]) vm.runInContext(extractFunction(EDIT, f), ctx);
    ctx._submit();
    return { ctx, sent };
}

test("ES-7 e2e of the save: a rename after a landed removal sends today's stock, not the stale one", () => {
    const { sent } = submit(7, 4, 7);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].stock, 4);
});

test("ES-8 e2e of the save: a stale stock change is refused with the new count and nothing is sent", () => {
    const { ctx, sent } = submit(7, 4, 6);
    assert.equal(sent.length, 0);
    assert.match(String(ctx.errorLabel.text), /Stock changed to 4/);
    assert.equal(ctx.editMode, true);
});

test("ES-9 the form is filled through _showStock when it opens and again when Edit is tapped", () => {
    assert.match(extractFunction(EDIT, "openFor"), /_showStock\(/);
    assert.match(extractFunction(EDIT, "_enterEditMode"), /_showStock\(/);
    assert.match(rd(EDIT), /property real _openStock/);
});

// ── F: the stuck-sync row names the product, not a batch id ───────────────

const DI = load("DescribeItem.js");
const PLAN = load("RemoveStockPlan.js");
const KEYS = load("OperationKeys.js");
const ops = (over) => PLAN.build(Object.assign({
    key: KEYS.removeStockKey("abc123"), productId: "p1", productName: "Tomato", stock: 10, kind: "theft", qty: 3, reason: "gone",
    batches: [{ batchId: "BAT-1", productId: "p1", qtyRemaining: 10 }],
}, over || {})).ops;
const row = (o) => plain(DI.describe({ opType: "removeStock", ops: o }));

test("SR-1 a planned removal reads as quantity and product name", () => {
    assert.deepEqual(row(ops()), { title: "Stock removal", detail: "3 \u00d7 Tomato" });
});

test("SR-2 no batches, a long name and a name with the prefix in it still read sensibly", () => {
    assert.equal(row(ops({ batches: [] })).detail, "3 \u00d7 Tomato");
    assert.equal(row(ops({ productName: "x".repeat(300) })).detail, "3 \u00d7 " + "x".repeat(150));
    assert.equal(row(ops({ productName: "Stock removed: A" })).detail, "3 \u00d7 Stock removed: A");
});

test("SR-3 junk never throws: no feed row shows the product id, nothing usable shows blank", () => {
    assert.equal(row(ops().filter((o) => o.entity !== "activity")).detail, "3 \u00d7 p1");
    for (const junk of [[], [null], [1, "x", {}], [{ entity: "inventory" }], [{ entity: "activity", after: {} }]])
        assert.equal(row(junk).detail, "");
});

// ── G: the delete refusal must not push a person into a false loss record ──

test("DM-1 the message offers both honest routes to zero stock", () => {
    const line = rd("model/InventoryStore.qml").split("\n").find((l) => l.includes("property string stockNotZeroMessage"));
    assert.match(line, /Remove stock/);
    assert.match(line, /real loss/);
    assert.match(line, /Edit/);
    assert.match(line, /wrong count/);
});

// ── H: the sheet never reopens stuck busy ─────────────────────────────────

test("RO-1 openFor clears a busy flag left by an answer that never came (sign-out, workspace change)", () => {
    const ctx = {
        busy: true, productId: "", productName: "", currentStock: 0, kindCombo: {}, qtyField: {}, reasonField: {},
        InventoryStore: { getById: () => ({ productId: "p1", name: "Tomato", stock: 5 }) }, dlg: { open: () => {} },
    };
    vm.createContext(ctx);
    vm.runInContext(extractFunction("pages/RemoveStockDialog.qml", "openFor"), ctx);
    ctx.openFor("p1");
    assert.equal(ctx.busy, false);
});
