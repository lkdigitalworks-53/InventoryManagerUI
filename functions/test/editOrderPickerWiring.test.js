"use strict";
// Picker v2, slice S4: the Edit Order dialog is wired to the picker sheet. EOW-01..19; S5b adds EOW-20..25 (one stock rule, the legacy seed gone). Plan:
// docs/superpowers/plans/2026-11-12-product-picker-v2-s4-edit-order.md. Like newOrderPickerWiring.test.js these read the
// QML text (qmltestrunner cannot load Felgo), so they pin WIRING, not painting; EOW-12..14 also RUN the dialog's real
// hook literal, its real row snapshot and its real _applyPicked body in a sandbox against the real helpers and a fake
// ListModel, so the glue between the sheet, the hooks and the order's rows is executed and not just read.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { load, extractFunction } = require("./testSupport/qmlHelpers");

const ROOT = path.join(__dirname, "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const DLG = read("qml/pages/OrderDetailDialog.qml");
const EP = load("EditOrderPicker.js");
const NPH = load("NewOrderPicker.js");
const PM = load("PickerSheetModel.js");
const PD = load("PickerDraft.js");
const plain = (v) => JSON.parse(JSON.stringify(v));
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/(\s)\/\/ .*$/gm, "$1");
const CODE = noComments(DLG);

function literal(src, head, open, close) {
    const at = src.indexOf(head);
    assert.ok(at >= 0, head + " not found");
    const start = src.indexOf(open, at);
    let depth = 0, i = start;
    for (; i < src.length; i++) { if (src[i] === open) depth++; else if (src[i] === close && --depth === 0) break; }
    return src.substring(start, i + 1);
}
const fn = (name) => noComments(extractFunction("pages/OrderDetailDialog.qml", name));
const OPEN_FOR = fn("openFor");

test("EOW-01 the combo, its names array, its stock helper and the old add button are gone, and so are the catalog and its legacy seed (S5b, KNOWN-ISSUES 30)", () => {
    for (const name of ["productCombo", "catalogNames", "_availableStock", "IconActionButton", "_rebuildCatalog"])
        assert.ok(!CODE.includes(name), name + " is still in OrderDetailDialog.qml");
    assert.ok(!/AppComboBox\s*\{\s*id:\s*product/.test(CODE));
    assert.ok(!/\bcatalog\b/.test(CODE), "the dialog still has a catalog");
    assert.ok(!/hasPendingMint\(p\.productId\)/.test(CODE), "the seed's own pending-mint skip is gone with it");
});

test("EOW-02 the dialog declares one ProductPickerSheet and binds all four inputs and the one output", () => {
    assert.equal((CODE.match(/\bProductPickerSheet\s*\{/g) || []).length, 1);
    const body = literal(CODE, "ProductPickerSheet {", "{", "}");
    for (const line of ["id: picker", "products: InventoryStore.products", "hooks: dlg._pickerHooks", "orderLines: dlg._pickerLines",
                        "revision: dlg._pickerRevision", "onCommitted: function(plan) { dlg._applyPicked(plan) }"])
        assert.ok(body.includes(line), "missing: " + line);
});

test("EOW-03 the hooks are the seven the helpers expect plus the two build-scope hooks of S5d, each wired to the store or helper that owns the rule, and no isDeleting", () => {
    const hooks = literal(CODE, "readonly property var _pickerHooks", "{", "}");
    const expected = {
        hasPendingMint: "StockBatchStore.hasPendingMint(id)",
        hasQueuedRestock: "InventoryStore.hasQueuedStockChange(id)",
        hasPrice: "NP.priceOf(p) !== null",
        unsyncedState: "InventoryStore.syncStateOf(id)",
        // S5d, ON PURPOSE: while a build runs the two read the scope made in beginBuild (the rows are read from the ListModel
        // once); outside a build they read the live rows as before
        inOrderQty: "dlg._buildScope ? NP.cartQty(dlg._buildLines, id, dlg._buildScope.cart) : NP.cartQty(dlg._pickerLinesNow(), id)",
        availableFor: "dlg._buildScope ? Edit.availableFor(p, dlg._buildLines, dlg._buildCtx, dlg._buildScope) : Edit.availableFor(p, dlg._pickerLinesNow(), dlg._pickerCtx())",
        commitCheck: "Edit.commitCheck(dlg._pickerLinesNow(), plan, dlg._pickerCtx(), dlg._pickerLookup)"
    };
    for (const k of Object.keys(expected)) assert.ok(new RegExp(k + ":\\s*function\\([a-z]+\\)\\s*\\{\\s*return " + expected[k].replace(/[().?]/g, "\\$&") + "\\s*\\}").test(hooks), k);
    assert.equal((hooks.match(/\w+:\s*function/g) || []).length, 9);
    assert.ok(!/isDeleting/.test(hooks));
    const lookup = literal(CODE, "readonly property var _pickerLookup", "{", "}");
    assert.ok(/productOf:\s*function\(id\)\s*\{\s*return InventoryStore\.getById\(id\)\s*\}/.test(lookup));
    assert.ok(/batchesOf:\s*function\(id\)\s*\{\s*return StockBatchStore\.forProduct\(id\)\s*\}/.test(lookup));
});

test("EOW-04 the revision is the same four counters as New Order: stock and catalog, batches, pending mints, the outbox", () => {
    const m = /readonly property int _pickerRevision:([^\n]*(?:\n\s*\+[^\n]*)*)/.exec(CODE);
    assert.ok(m, "_pickerRevision not found");
    const terms = m[1].split("+").map((t) => t.trim()).filter(Boolean).sort();
    assert.deepEqual(terms, ["InventoryStore.revision", "OutboxStore.revision", "StockBatchStore.mintRevision", "StockBatchStore.revision"]);
    const nod = read("qml/pages/NewOrderDialog.qml");
    const n = /readonly property int _pickerRevision:([^\n]*(?:\n\s*\+[^\n]*)*)/.exec(noComments(nod));
    assert.deepEqual(n[1].split("+").map((t) => t.trim()).filter(Boolean).sort(), terms, "Edit Order and New Order must watch the same counters");
});

test("EOW-05 _applyPicked reads the live rows, applies sets and appends to the model, recomputes once, clears the stale message and toasts what was skipped", () => {
    const f = fn("_applyPicked");
    assert.ok(f.includes("Edit.applyPlan(_pickerLinesNow(), plan, _pickerCtx(), _pickerLookup)"));
    assert.ok(/products\.setProperty\(res\.sets\[i\]\.index, "quantity", res\.sets\[i\]\.quantity\)/.test(f));
    assert.ok(/products\.append\(Object\.assign\(\{ priceError: "", discountError: "" \}, res\.appends\[j\]\)\)/.test(f), "NO3c: a new row has both error roles");
    assert.equal((f.match(/recomputeSubtotal\(\)/g) || []).length, 1, "one recompute, after both loops");
    assert.ok(f.indexOf("recomputeSubtotal()") > f.indexOf("products.append"));
    assert.ok(f.includes('stockErrorLabel.text = ""'));
    assert.ok(f.includes("const note = NP.skippedNote(res.skipped)"));
    assert.ok(/if \(note\.length > 0\) Toast\.show\(note\)/.test(f));
    assert.ok(!/products\.remove|products\.clear/.test(f), "the picker never removes a row");
    assert.ok(!/setProperty\([^)]*"(price|discountType|discountValue|taxable|taxPercent)"/.test(f), "the picker never touches an existing row's price, discount or tax");
});

test("EOW-06 the trigger is a ghost button that opens the sheet, is off while a save is in flight, and says what it does", () => {
    const btn = literal(CODE, "GhostButton {", "{", "}");
    assert.ok(btn.includes("enabled: !dlg.busy"));
    assert.ok(btn.includes("onClicked: picker.open()"));
    assert.ok(btn.includes('qsTr("Add more products")') && btn.includes('qsTr("Add products")'));
    assert.ok(btn.includes("products.count > 0"));
});

test("EOW-07 closing the dialog closes the picker first; opening it leaves the picker to reset itself", () => {
    const closed = literal(CODE, "onClosed:", "{", "}");
    assert.ok(closed.trimStart().slice(1).trimStart().startsWith("picker.close()"), "picker.close() must be the first statement");
    assert.ok(OPEN_FOR.length > 500 && !/picker/.test(OPEN_FOR));
});

test("EOW-08 the sheet is told when the rows change: recomputeSubtotal refreshes _pickerLines and no longer rebuilds the catalog", () => {
    const f = fn("recomputeSubtotal");
    assert.ok(f.includes("_pickerLines = Edit.linesOf(lineArr)"));
    assert.ok(!f.includes("_rebuildCatalog") && !f.includes("productCombo"));
    assert.ok(/property var _pickerLines: \[\]/.test(CODE));
});

test("EOW-09 the picker's stock formula and tax rule read the order's SAVED status and its lines at completion, not the status combo", () => {
    const f = fn("_pickerCtx");
    assert.ok(/return \{ status: dlg\._orderStatus, original: dlg\._originalLines \}/.test(f));
    assert.ok(!/statusCombo/.test(f));
    const open = OPEN_FOR;
    // both are set before any row is shown, because the sheet's stock formula and booked-tax rule read them
    assert.ok(open.indexOf("_orderStatus = String(o.status") >= 0 && open.indexOf("_orderStatus = String(o.status") < open.indexOf("products.clear()"));
    assert.ok(open.indexOf("_originalLines = (o.products") >= 0 && open.indexOf("_originalLines = (o.products") < open.indexOf("products.clear()"));
});

test("EOW-10 only the two order dialogs use the sheet", () => {
    const offenders = [];
    const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else if (/\.qml$/.test(e.name) && /ProductPickerSheet\s*\{/.test(fs.readFileSync(full, "utf8"))) offenders.push(path.relative(ROOT, full).split(path.sep).join("/"));
    } };
    walk(path.join(ROOT, "qml"));
    assert.deepEqual(offenders.sort(), ["qml/pages/NewOrderDialog.qml", "qml/pages/OrderDetailDialog.qml"]);
});

test("EOW-11 the guards that belong to the order stay in the dialog: lock, busy, stock check on save, history sync for completed edits; the stock rule itself lives in the helper (S5b)", () => {
    const save = fn("_save");
    for (const needle of ["_lockState", "_stockErrors()", "TransactionStore.hasMore", "adjustRequested", "busy = true"])
        assert.ok(save.includes(needle), "_save lost: " + needle);
    assert.ok(!/needFromStock|inv\.stock|InventoryStore\.getById/.test(save), "_save has its own stock formula again");
    // the completed order's ceiling is on-hand plus the units it held at completion, written once, in the helper
    assert.ok(/NP\.ceilingOf\(product\)[\s\S]*?stock \+ heldAtCompletion\(ctx\.original, productId, scope \? scope\.held : null\)/.test(read("qml/helper/EditOrderPicker.js")));
});

test("EOW-12 the changed QML and JS files are balanced: braces, parentheses and brackets", () => {
    for (const f of ["qml/pages/OrderDetailDialog.qml", "qml/helper/EditOrderPicker.js", "qml/helper/NewOrderPicker.js"]) {
        const src = noComments(read(f)).replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/\/\[[^\n]*?\/(?=\s*\})/g, "");
        for (const [open, close] of [["{", "}"], ["(", ")"], ["[", "]"]]) {
            const o = src.split(open).length - 1, c = src.split(close).length - 1;
            assert.equal(o, c, f + ": " + open + close + " unbalanced (" + o + " vs " + c + ")");
        }
    }
});

// ---- the glue, executed ----
function fakeModel(rows) {
    const a = rows.map((r) => Object.assign({}, r));
    return { rows: a, get count() { return a.length; }, get: (i) => a[i], setProperty: (i, k, v) => { a[i][k] = v; }, append: (o) => { a.push(Object.assign({}, o)); } };
}
function fakeWorld(over) {
    const w = Object.assign({
        products: [
            { productId: "A", name: "Alpha", sku: "SKU-A", category: "X", stock: 5, sellingPrice: 10, price: 4, taxable: true, taxPercent: 18 },
            { productId: "B", name: "Beta", sku: "SKU-B", category: "X", stock: 0, sellingPrice: 20, price: 8, taxable: false, taxPercent: 0 },
            { productId: "C", name: "Gamma", sku: "SKU-C", category: "Y", stock: 9, sellingPrice: 5, price: 2, taxable: true, taxPercent: 12 },
            { productId: "D", name: "Delta", sku: "SKU-D", category: "Y", stock: 9, sellingPrice: 7, price: 3 },
            { productId: "E", name: "Eps", sku: "SKU-E", category: "Y", stock: 9, sellingPrice: 7, price: 3 }
        ],
        pendingMint: {}, queuedRestock: {}, syncState: {}, batches: {}
    }, over || {});
    const InventoryStore = {
        getById: (id) => w.products.filter((p) => p.productId === id)[0] || null,
        hasQueuedStockChange: (id) => !!w.queuedRestock[id],
        syncStateOf: (id) => w.syncState[id] || ""
    };
    const StockBatchStore = { hasPendingMint: (id) => !!w.pendingMint[id], forProduct: (id) => w.batches[id] || [] };
    return { w, InventoryStore, StockBatchStore };
}
const row = (id, q, over) => Object.assign({ productId: id, name: "Name " + id, price: 10, quantity: q, discountType: "flat", discountValue: 0, taxable: false, taxPercent: 0 }, over || {});

// The dialog's real functions and literals, in one sandbox. `status` and `original` are the dialog's saved-order state.
function dialogGlue(world, rows, status, original) {
    const model = fakeModel(rows);
    const toasts = [];
    const recomputes = [];
    const label = { text: "stale" };
    const dlg = { _orderStatus: status, _originalLines: original || [] };
    const sandbox = { products: model, Edit: EP, NP: NPH, dlg, Toast: { show: (m) => toasts.push(m) }, stockErrorLabel: label,
                      recomputeSubtotal: () => recomputes.push(model.rows.length),
                      InventoryStore: world.InventoryStore, StockBatchStore: world.StockBatchStore };
    const script = ["_lineItemArray", "_pickerLinesNow", "_pickerCtx", "_applyPicked", "_stockErrors"].map((n) => extractFunction("pages/OrderDetailDialog.qml", n)).join("\n")
        + "\nvar _pickerLookup = (" + literal(CODE, "readonly property var _pickerLookup", "{", "}") + ");"
        + "\nvar _pickerHooks = (" + literal(CODE, "readonly property var _pickerHooks", "{", "}") + ");";
    vm.createContext(sandbox);
    vm.runInContext(script, sandbox);
    dlg._pickerLinesNow = sandbox._pickerLinesNow;
    dlg._pickerCtx = sandbox._pickerCtx;
    dlg._pickerLookup = sandbox._pickerLookup;
    return { model, toasts, recomputes, label, dlg, apply: sandbox._applyPicked, hooks: sandbox._pickerHooks, stockErrors: () => plain(sandbox._stockErrors()) };
}
function viewOf(g, world, draft, extra) {
    return PM.build(Object.assign({ products: world.w.products, hooks: g.hooks, orderLines: g.dlg._pickerLinesNow(),
                                    draft: draft || {}, query: "", category: "All", inStockOnly: false }, extra || {}));
}

test("EOW-13 the real hooks, run against the real sheet model: hidden by the three store guards, sold out disabled, the pill counts the order's rows, a completed order frees its own units", () => {
    const world = fakeWorld();
    world.w.pendingMint.C = true; world.w.queuedRestock.D = true; world.w.syncState.E = "parked";
    const g = dialogGlue(world, [row("A", 2)], "pending");
    const v = viewOf(g, world, {});
    assert.deepEqual(plain(v.rows.map((r) => [r.productId, r.canAdd, r.maxQty])), [["A", true, 3], ["B", false, 0]]);
    assert.equal(v.hiddenCount, 3);
    assert.equal(v.rows[0].inOrderLabel, "In this order: 2 pcs");
    // the same product on a COMPLETED order that held 3 at completion: on-hand 5 + 3 - 2 now = 6
    const done = dialogGlue(fakeWorld(), [row("A", 2)], "completed", [{ productId: "A", quantity: 3, taxable: true, taxPercent: 5 }]);
    const w2 = fakeWorld();
    assert.equal(viewOf(done, w2, {}).rows.filter((r) => r.productId === "A")[0].maxQty, 6);
    // a pending order ignores that history
    const pend = dialogGlue(fakeWorld(), [row("A", 2)], "pending", [{ productId: "A", quantity: 3, taxable: true, taxPercent: 5 }]);
    assert.equal(viewOf(pend, w2, {}).rows.filter((r) => r.productId === "A")[0].maxQty, 3);
});

test("EOW-14 the real _applyPicked on a PENDING order: new rows get the current tax, a bump changes only the quantity, drift is clamped and toasted, one recompute per pick", () => {
    const world = fakeWorld();
    const g = dialogGlue(world, [row("A", 1, { price: 7.5, taxable: true, taxPercent: 18, discountType: "percent", discountValue: 10 })], "pending");
    const v = viewOf(g, world, PD.step(PD.step({}, "A", 2, 4), "C", 2, 9));
    assert.deepEqual(plain(v.canCommit), { ok: true, reason: "" });
    g.apply(PD.commitPlan(v.draft, g.dlg._pickerLinesNow()));
    assert.deepEqual(plain(g.model.rows[0]), plain(row("A", 3, { price: 7.5, taxable: true, taxPercent: 18, discountType: "percent", discountValue: 10 })), "bump: quantity only");
    assert.deepEqual(plain(g.model.rows[1]), { productId: "C", name: "Gamma", price: 5, quantity: 2, discountType: "flat", discountValue: 0, taxable: true, taxPercent: 12,
        priceError: "", discountError: "" });
    assert.deepEqual(g.recomputes, [2]);
    assert.equal(g.label.text, "");
    assert.deepEqual(g.toasts, []);
    // drift: A sold down to 3 elsewhere (the order already holds 3), E left the catalog
    world.w.products[0].stock = 3;
    world.w.products = world.w.products.filter((p) => p.productId !== "E");
    g.apply({ adds: [{ productId: "E", qty: 1 }], bumps: [{ productId: "A", qty: 1 }] });
    assert.deepEqual(plain(g.model.rows.map((r) => [r.productId, r.quantity])), [["A", 3], ["C", 2]]);
    assert.deepEqual(g.toasts, ["Alpha: out of stock (+1 more)"]);
    assert.equal(g.recomputes.length, 2, "still one recompute per pick, even when nothing was added");
});

test("EOW-15 the real _applyPicked on a COMPLETED order: a removed line returns at its BOOKED tax, a new product at the current tax, a bump is capped by on-hand plus the original units", () => {
    const world = fakeWorld();
    const original = [{ productId: "A", quantity: 3, taxable: true, taxPercent: 5 }, { productId: "C", quantity: 2, taxable: false, taxPercent: 0 }];
    // the order now holds only C (A was removed in this edit); A's current tax is 18, its booked tax is 5
    const g = dialogGlue(world, [row("C", 2, { taxable: false, taxPercent: 0 })], "completed", original);
    g.apply({ adds: [{ productId: "A", qty: 4 }, { productId: "D", qty: 1 }], bumps: [{ productId: "C", qty: 20 }] });
    assert.deepEqual(plain(g.model.rows.map((r) => [r.productId, r.quantity, r.taxable, r.taxPercent])),
        [["C", 11, false, 0], ["A", 4, true, 5], ["D", 1, false, 0]]);   // C: stock 9 + 2 held at completion = 11 now on the order
    assert.deepEqual(g.toasts, ["Gamma: only 9 of 20 added"]);
});

test("EOW-16 a row removed from the model is seen at once: the hooks and _applyPicked read the rows, never a copy", () => {
    const world = fakeWorld();
    const g = dialogGlue(world, [row("A", 2), row("C", 1)], "pending");
    assert.equal(g.hooks.inOrderQty("A"), 2);
    g.model.rows.splice(0, 1);                 // the delete button, before its deferred recompute has run
    assert.equal(g.hooks.inOrderQty("A"), 0);
    assert.equal(g.hooks.availableFor({ productId: "A", stock: 5 }), 5);
    g.apply({ adds: [{ productId: "A", qty: 1 }], bumps: [] });
    assert.deepEqual(plain(g.model.rows.map((r) => [r.productId, r.quantity])), [["C", 1], ["A", 1]]);
});

test("EOW-17 PR #196 sweep: _findOriginalLine is EditOrderPicker.originalOf, so the tax forecast and the stock rule (ceilingFor: sheet, + stepper, save check) match ids the same way; run for real with a numeric id", () => {
    const body = fn("_findOriginalLine");
    assert.ok(/^function _findOriginalLine\(productId\)\s*\{\s*return Edit\.originalOf\(_originalLines, productId\)\s*\}$/.test(body.trim()), body);
    assert.ok(!/\.productId\s*===\s*productId/.test(CODE), "no second id matcher is left in the dialog");
    const original = [{ productId: 7, name: "Seven", quantity: 2, taxable: true, taxPercent: 18 }, { productId: "A", quantity: 3, taxable: false, taxPercent: 0 }];
    const run = (id, orig) => vm.runInNewContext(body + "; _findOriginalLine(id)", { Edit: EP, _originalLines: orig, id });
    assert.equal(run("7", original).quantity, 2);
    assert.equal(run(7, original).quantity, 2);
    assert.equal(run("A", original).quantity, 3);
    for (const blank of ["", undefined, null, "Z"]) assert.equal(run(blank, original), null);
    assert.equal(run("7", []), null);
    assert.equal(run("7", undefined), null);
    // the one reader left in the dialog (the tax forecast) goes through it; the stock rule reads originalOf inside the helper (S5b)
    assert.equal((CODE.match(/_findOriginalLine\(/g) || []).length, 2, "the definition and the tax forecast");
});

test("EOW-18 PR #196 sweep: closing the dialog also empties the sheet's notifier, after the picker is closed and before the order's state is cleared", () => {
    const closed = literal(CODE, "onClosed:", "{", "}");
    const at = (s) => closed.indexOf(s);
    assert.ok(at("picker.close()") >= 0 && at("_pickerLines = []") > at("picker.close()"), "_pickerLines is emptied after picker.close()");
    assert.ok(at("_pickerLines = []") > at("products.clear()") && at("_pickerLines = []") < at("_originalLines = []"));
});

test("EOW-19 PR #196 second sweep: the dialog imports both helpers once each, EditOrderPicker no longer wraps cartQty or skippedNote, the header comment no longer hides openFor from extractFunction, and a row with a NaN quantity is left alone by the real _applyPicked", () => {
    assert.equal((CODE.match(/import "\.\.\/helper\/EditOrderPicker\.js" as Edit/g) || []).length, 1);
    assert.equal((CODE.match(/import "\.\.\/helper\/NewOrderPicker\.js" as NP/g) || []).length, 1);
    assert.ok(!/\bEdit\.(cartQty|skippedNote)\b/.test(CODE), "the dialog calls NewOrderPicker for those two, directly");
    assert.deepEqual(Object.keys(EP).filter((k) => /^(cartQty|skippedNote)$/.test(k)), [], "EditOrderPicker.js is not a facade for NewOrderPicker.js");
    const whole = extractFunction("pages/OrderDetailDialog.qml", "openFor");
    assert.ok(whole.length > 500 && whole.length < 9000 && /_originalLines = \(o\.products/.test(whole) && !/function recomputeSubtotal/.test(whole), "extractFunction bounds the real openFor");
    const world = fakeWorld();
    const g = dialogGlue(world, [row("A", NaN), row("C", 1)], "pending");
    g.apply({ adds: [], bumps: [{ productId: "C", qty: 1 }] });
    assert.deepEqual(plain(g.model.rows.map((r) => [r.productId, Number.isNaN(r.quantity) ? "NaN" : r.quantity])), [["A", "NaN"], ["C", 2]]);
});

// ---- S5a (2026-11-15): the no-price row reason, run through the dialog's real hook literal ----
test("EOW-20 S5a: the real hooks disable a product that cannot start a line, on a pending and on a completed order, and a row already on the order can still be bumped", () => {
    const base = { category: "X", stock: 5, sku: "S" };
    const world = fakeWorld({ products: [
        Object.assign({ productId: "OK", name: "Ok", sellingPrice: 10 }, base),
        Object.assign({ productId: "FREE", name: "Free", sellingPrice: 0 }, base),
        Object.assign({ productId: "OLD", name: "Old", price: 4 }, base),
        Object.assign({ productId: "NONE", name: "None" }, base),
        Object.assign({ productId: "NAN", name: "Nan", sellingPrice: NaN }, base)
    ] });
    for (const status of ["pending", "completed"]) {
        const g = dialogGlue(world, [], status, []);
        const v = viewOf(g, world, {});
        assert.deepEqual(plain(v.rows.map((r) => [r.productId, r.canAdd, r.reasonText])), [
            ["OK", true, ""], ["FREE", true, ""], ["OLD", true, ""], ["NONE", false, "No selling price"], ["NAN", false, "No selling price"]], status);
    }
    const g2 = dialogGlue(world, [row("NONE", 1, { price: 3 })], "pending");
    assert.deepEqual(plain(viewOf(g2, world, {}).rows.filter((r) => r.productId === "NONE").map((r) => [r.canAdd, r.maxQty])), [[true, 4]]);
    g2.apply({ adds: [], bumps: [{ productId: "NONE", qty: 2 }] });
    assert.deepEqual(plain(g2.model.rows.map((r) => [r.productId, r.quantity, r.price])), [["NONE", 3, 3]]);
});

// ---- S5b: one stock rule ----
test("EOW-20 the legacy seed is gone: an order with no products array opens with no lines, nothing reads o.items, and the products block has no else branch", () => {
    assert.ok(!/\bo\.items\b|itemCount\s*=\s*o\.items|catalog\[/.test(OPEN_FOR));
    const at = OPEN_FOR.indexOf("Array.isArray(o.products)");
    assert.ok(at >= 0);
    const block = OPEN_FOR.substring(at, OPEN_FOR.indexOf("recomputeSubtotal()", at));
    assert.ok(!/\belse\b/.test(block), "the seed's else branch is back");
    assert.ok(/products\.append\(\{\s*productId: lp\.productId/.test(block), "the stored lines are still appended");
});

test("EOW-21 the real _stockErrors: per product, whole units, the saved status decides, a product that left the catalog is skipped", () => {
    const run = (rows, status, original, mutate) => {
        const world = fakeWorld();
        if (mutate) mutate(world);
        return dialogGlue(world, rows, status, original).stockErrors();
    };
    assert.deepEqual(run([row("A", 5)], "pending"), []);
    assert.deepEqual(run([row("A", 6)], "pending"), ["Name A: only 5 in stock, need 1 more"]);
    // two lines of one product share the stock (the old per-line check passed both)
    assert.deepEqual(run([row("A", 3), row("A", 3)], "pending"), ["Name A: only 5 in stock, need 1 more"]);
    // fractional stock: 2.5 is 2 units, as the sheet says
    assert.deepEqual(run([row("A", 3)], "pending", [], (w) => { w.w.products[0].stock = 2.5; }), ["Name A: only 2 in stock, need 1 more"]);
    // completed: the order's own units are already out of stock; a return never trips the check, a raise beyond on-hand plus held does
    const held3 = [{ productId: "A", quantity: 3, taxable: false, taxPercent: 0 }];
    assert.deepEqual(run([row("A", 3)], "completed", held3, (w) => { w.w.products[0].stock = 0; }), []);
    assert.deepEqual(run([row("A", 1)], "completed", held3, (w) => { w.w.products[0].stock = 0; }), []);
    assert.deepEqual(run([row("A", 5)], "completed", held3, (w) => { w.w.products[0].stock = 1; }), ["Name A: only 1 in stock, need 1 more"]);
    // gone: skipped here, refused by completion later
    assert.deepEqual(run([row("E", 9)], "pending", [], (w) => { w.w.products = w.w.products.filter((p) => p.productId !== "E"); }), []);
    assert.deepEqual(run([], "pending"), []);
});

test("EOW-22 regression: for orders with one line per product and whole stock the new _stockErrors says exactly what the old per-line check said, 400 seeded orders, both statuses", () => {
    let seed = 22;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const ids = ["A", "B", "C", "D", "E"];
    for (let i = 0; i < 400; i++) {
        const world = fakeWorld();
        for (const p of world.w.products) p.stock = Math.floor(rnd() * 8);
        if (rnd() < 0.3) world.w.products = world.w.products.filter((p) => p.productId !== ids[Math.floor(rnd() * 5)]);
        const status = rnd() < 0.5 ? "pending" : "completed";
        const original = status === "completed" ? ids.filter(() => rnd() < 0.5).map((id) => ({ productId: id, quantity: 1 + Math.floor(rnd() * 5), taxable: false, taxPercent: 0 })) : [];
        const rows = ids.filter(() => rnd() < 0.6).map((id) => row(id, 1 + Math.floor(rnd() * 8)));
        // the check as _save() had it before S5b
        const old = [];
        for (const p of rows) {
            const inv = world.InventoryStore.getById(p.productId);
            let need = p.quantity;
            if (status === "completed") {
                const o = original.filter((x) => x.productId === p.productId)[0];
                need = Math.max(0, p.quantity - (o ? (o.quantity || 0) : 0));
            }
            if (inv && need > inv.stock) old.push(p.name + ": only " + inv.stock + " in stock, need " + (need - inv.stock) + " more");
        }
        assert.deepEqual(dialogGlue(world, rows, status, original).stockErrors(), old, JSON.stringify({ status, rows, original }));
    }
});

test("EOW-23 the real + stepper: one more up to the one ceiling; a fractional stock, a product that left the catalog and a blank id cannot be pushed past it; a completed order goes back to what it held", () => {
    const body = (() => {
        const at = CODE.indexOf("Edit.stepUp(");
        assert.ok(at >= 0, "the + stepper no longer calls Edit.stepUp");
        const start = CODE.lastIndexOf("onIncrement: {", at);   // CartStepper (S5c): the + tap is its onIncrement handler
        return literal(CODE.slice(start), "onIncrement:", "{", "}");
    })();
    assert.ok(!/inv\.stock|maxQ|onHand/.test(body), "the stepper has its own stock formula again");
    const tap = (rows, idx, status, original, mutate) => {
        const world = fakeWorld();
        if (mutate) mutate(world);
        const g = dialogGlue(world, rows, status, original);
        const dlg = Object.assign({}, g.dlg, { recomputeSubtotal: () => g.recomputes.push("r") });
        const box = { Edit: EP, InventoryStore: world.InventoryStore, products: g.model, dlg, row: { rowIdx: idx }, model: Object.assign({}, g.model.rows[idx]) };
        vm.createContext(box);
        vm.runInContext(body, box);
        return { qty: g.model.rows[idx].quantity, recomputes: g.recomputes.length };
    };
    assert.deepEqual(tap([row("A", 2)], 0, "pending"), { qty: 3, recomputes: 1 });
    assert.equal(tap([row("A", 5)], 0, "pending").qty, 5);
    assert.equal(tap([row("A", 2)], 0, "pending", [], (w) => { w.w.products[0].stock = 2.5; }).qty, 2, "2.5 in stock is 2 units; the old stepper reached 3");
    assert.equal(tap([row("A", 1)], 0, "pending", [], (w) => { w.w.products[0].stock = 2.5; }).qty, 2);
    // the other line of the same product shares the ceiling
    assert.equal(tap([row("A", 2), row("A", 3)], 0, "pending").qty, 2);
    // left the catalog
    assert.equal(tap([row("E", 2)], 0, "pending", [], (w) => { w.w.products = w.w.products.filter((p) => p.productId !== "E"); }).qty, 2);
    const held3 = [{ productId: "E", quantity: 3, taxable: false, taxPercent: 0 }];
    const gone = (w) => { w.w.products = w.w.products.filter((p) => p.productId !== "E"); };
    assert.equal(tap([row("E", 1)], 0, "completed", held3, gone).qty, 2);
    assert.equal(tap([row("E", 3)], 0, "completed", held3, gone).qty, 3);
    // a blank id
    assert.equal(tap([row("", 2)], 0, "pending").qty, 2);
    // completed: on-hand 5 plus 3 held
    const held = [{ productId: "A", quantity: 3, taxable: false, taxPercent: 0 }];
    assert.equal(tap([row("A", 7)], 0, "completed", held).qty, 8);
    assert.equal(tap([row("A", 8)], 0, "completed", held).qty, 8);
});

test("EOW-24 one rule: the sheet, the + stepper and the save check all bottom out in ceilingFor (and New Order's availableFor and stepper in ceilingOf); no dialog reads a raw stock for a limit", () => {
    const edit = noComments(read("qml/helper/EditOrderPicker.js"));
    const np = noComments(read("qml/helper/NewOrderPicker.js"));
    const body = (src, name) => extractFunction(src === edit ? "helper/EditOrderPicker.js" : "helper/NewOrderPicker.js", name);
    for (const name of ["stepUp", "stockShortfalls"]) assert.ok(/ceilingFor\(/.test(noComments(body(edit, name))), name + " does not read ceilingFor");
    const avail = noComments(body(edit, "availableFor"));
    assert.ok(/ceilingFor\(/.test(avail) && /NP\.availableFor\(/.test(avail), "Edit.availableFor: completed reads ceilingFor, pending is NP.availableFor");
    assert.ok(/NP\.ceilingOf\(/.test(noComments(body(edit, "ceilingFor"))));
    assert.ok(/ceilingOf\(/.test(noComments(body(np, "availableFor"))));
    assert.ok(!/\binv\.stock\b/.test(CODE), "Edit Order reads a raw stock again");
    const changeQty = noComments(extractFunction("pages/NewOrderDialog.qml", "changeQty"));
    assert.ok(/Picker\.stepQty\(/.test(changeQty) && !/inv\.stock/.test(changeQty));
    assert.ok(/ceilingOf\(/.test(noComments(body(np, "stepQty"))), "New Order's stepQty does not read ceilingOf");
});

test("EOW-25 the changed files stay balanced after the S5b edit: braces, parentheses and brackets of the dialogs and both helpers", () => {
    for (const f of ["qml/pages/OrderDetailDialog.qml", "qml/pages/NewOrderDialog.qml", "qml/helper/EditOrderPicker.js", "qml/helper/NewOrderPicker.js"]) {
        const src = noComments(read(f)).replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/\/\[[^\n]*?\/(?=\s*\})/g, "");
        for (const [open, close] of [["{", "}"], ["(", ")"], ["[", "]"]]) {
            const o = src.split(open).length - 1, c = src.split(close).length - 1;
            assert.equal(o, c, f + ": " + open + close + " unbalanced (" + o + " vs " + c + ")");
        }
    }
});

test("EOW-26 PR #202 sweep F1: the real _stockErrors never refuses a COMPLETED order saved with its lines unchanged or smaller, also with two lines of one product or a line of 2.5, stock 0, 0.5 or negative; the pre-S5b per-line check agreed except for negative stock", () => {
    const held = (id, quantity) => ({ productId: id, quantity, taxable: false, taxPercent: 0 });
    const oldCheck = (world, rows, original) => {
        const out = [];
        for (const p of rows) {
            const inv = world.InventoryStore.getById(p.productId);
            const o = original.filter((x) => x.productId === p.productId)[0];
            const need = Math.max(0, p.quantity - (o ? (o.quantity || 0) : 0));
            if (inv && need > inv.stock) out.push(p.name + ": only " + inv.stock + " in stock, need " + (need - inv.stock) + " more");
        }
        return out;
    };
    const shapes = [
        { rows: [row("A", 3), row("A", 2)], original: [held("A", 3), held("A", 2)] },
        { rows: [row("A", 2.5)], original: [held("A", 2.5)] },
        { rows: [row("A", 3), row("A", 2.5), row("C", 1)], original: [held("A", 3), held("A", 2.5), held("C", 1)] },
        { rows: [row("A", 1), row("A", 2)], original: [held("A", 3), held("A", 2)] },
        { rows: [row("A", 2)], original: [held("A", 2.5)] }
    ];
    for (const stock of [0, 0.5, 1, 2.5, -3]) {
        for (const shape of shapes) {
            const world = fakeWorld();
            world.w.products[0].stock = stock;
            assert.deepEqual(dialogGlue(world, shape.rows, "completed", shape.original).stockErrors(), [], JSON.stringify({ stock, shape }));
            if (stock >= 0) assert.deepEqual(oldCheck(world, shape.rows, shape.original), [], "the old check agreed: " + JSON.stringify({ stock, shape }));
        }
    }
    // a real raise is still refused, with the right count
    const world = fakeWorld();
    world.w.products[0].stock = 1;
    assert.deepEqual(dialogGlue(world, [row("A", 3), row("A", 2), row("A", 2)], "completed", [held("A", 3), held("A", 2)]).stockErrors(), ["Name A: only 1 in stock, need 1 more"]);
});

test("EOW-27 PR #202 sweep F2: the real save payload of an order that never stored a products array and still has no rows carries neither items nor products (OrdersStore.buildOrderUpdate would turn its money into 0); every other order carries both; the flag is set on open and cleared on close", () => {
    const save = fn("_save");
    assert.ok(/Edit\.lineFields\(\s*_noLinesStored,\s*products\.count,\s*itemCount,/.test(save), "the line part of the payload no longer goes through Edit.lineFields");
    assert.ok(!/items:\s*itemCount|products:\s*OrderAdjust/.test(save), "the payload writes items or products on its own again");
    assert.ok(/_noLinesStored\s*=\s*!Array\.isArray\(o\.products\)/.test(OPEN_FOR), "openFor no longer records that the order stored no lines");
    assert.ok(/onClosed:\s*\{[\s\S]*?_noLinesStored\s*=\s*false/.test(CODE), "onClosed no longer clears the flag");
    const call = literal(save, "logic.updateOrder", "(", ")");
    const run = (noLines, count, prodsArr) => {
        const sent = [];
        const box = {
            dlg: { orderId: "O1" }, logic: { updateOrder: (id, f) => sent.push([id, f]) },
            customerField: { text: "Zed" }, emailField: { text: "z@x.io" }, phoneField: { text: "99" },
            statuses: ["pending", "processing", "completed"], statusCombo: { currentIndex: 1 },
            channel: "web", staffId: "S1", itemCount: count, prods: prodsArr, products: { count },
            _noLinesStored: noLines, _originalLines: [], OrderAdjust: { reconcileConsumptionOnSave: (p) => p }, Edit: EP
        };
        vm.createContext(box);
        vm.runInContext("logic.updateOrder" + call, box);
        assert.equal(sent.length, 1);
        assert.equal(sent[0][0], "O1");
        return plain(sent[0][1]);
    };
    const base = { customer: "Zed", email: "z@x.io", phone: "99", status: "processing", orderChannel: "web", staffId: "S1" };
    assert.deepEqual(run(true, 0, []), base);
    const line = { productId: "A", name: "Name A", price: 10, quantity: 2 };
    assert.deepEqual(run(true, 1, [line]), Object.assign({}, base, { items: 1, products: [line] }));
    assert.deepEqual(run(false, 0, []), Object.assign({}, base, { items: 0, products: [] }));
    assert.deepEqual(run(false, 1, [line]), Object.assign({}, base, { items: 1, products: [line] }));
});
