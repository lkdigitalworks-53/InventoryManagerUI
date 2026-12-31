"use strict";

// P1 F4b (design docs/superpowers/specs/2026-12-30-p1-f4b-stock-kind-question-design.md): the Add Product sheet says what the
// starting stock is, and the REAL server code books it. The helpers run with their real text (testSupport/qmlHelpers.js);
// the dialog is checked at source level (it cannot load under qmltestrunner). Import path: stockKindImport.test.js.
//
//   F4B-1..3   planner + flow -> real server -> the ledger row's kind
//   F4B-4      replay of the same key writes one row
//   F4B-5      MONKEY: random stock and kind, the ledger always matches the choice
//   F4B-6..8   the dialog and the choice component

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const OL = require("../lib/operationLogic");
const { strictDb } = require("./testSupport/strictDb");
const { load, plain } = require("./testSupport/qmlHelpers");

const AF = load("AddProductFlow.js");
const AP = load("AddProductPlan.js");
const NOW = new Date("2026-06-15T12:00:00Z");
const KEY = "addProduct:1781000000000-abcdefabcdef";
const ROOT = path.join(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const form = (over) => Object.assign({
    name: "Tomato", sku: "TO-1", size: "", description: "", category: "Veg", categoryIndex: 0, unit: "Kg", costText: "20", priceText: "30",
    markup: false, stockText: "5", minStockText: "", taxable: false, taxPercentText: "0", pendingPartyText: "", newSupplierName: "",
    partyIndex: 0, supplierIds: [""], stockKind: "opening"
}, over || {});

function planFor(args) {
    const made = plain(AF.makeInput(Object.assign({ key: KEY, suppliers: [], now: NOW }, args)));
    assert.equal(made.ok, true, JSON.stringify(made));
    return plain(AP.build(made.input));
}
async function serve(db, plan) {
    const v = OL.validateOperationRequest({ requestId: plan.key, opType: plan.opType, clientTimestamp: "CT", ops: plan.ops });
    assert.equal(v.ok, true, JSON.stringify(v));
    return OL.applyOperation(db, { tenantId: "t1", actorUid: "u", actorRole: "owner", requestId: v.requestId, opType: v.opType,
        ops: v.ops, clientTimestamp: v.clientTimestamp, serverTimestamp: { __transform: "serverTimestamp" }, now: NOW });
}
const rows = (db) => Object.keys(db.store).filter((p) => p.includes("/stock_movements/")).map((p) => db.store[p]);
const run = async (over) => {
    const db = strictDb({});
    const r = plain(AF.fromForm(form(over)));
    assert.equal(r.ok, true, JSON.stringify(r));
    await serve(db, planFor(r.args));
    return { db, args: r.args };
};

test("F4B-1 'already had' writes ONE opening row with the typed quantity; 'just bought' writes one receipt row", async () => {
    for (const kind of ["opening", "receipt"]) {
        const { db } = await run({ stockKind: kind });
        const all = rows(db);
        assert.equal(all.length, 1, kind);
        assert.equal(all[0].kind, kind);
        assert.equal(all[0].qty, 5);
    }
});

test("F4B-2 stock 0 writes no ledger row, whatever was tapped before the stock was cleared", async () => {
    const { db, args } = await run({ stockText: "0", stockKind: "opening" });
    assert.equal(args.stockKind, undefined);
    assert.equal(rows(db).length, 0);
});

test("F4B-3 a plan without a kind (older build, DataModel path) is still a receipt", async () => {
    const db = strictDb({});
    const r = plain(AF.fromForm(form()));
    delete r.args.stockKind;
    await serve(db, planFor(r.args));
    assert.equal(rows(db)[0].kind, "receipt");
});

test("F4B-4 the same key sent twice (lost answer, retry) books ONE opening row", async () => {
    const { db, args } = await run({});
    await serve(db, planFor(args));
    assert.equal(rows(db).length, 1);
    assert.equal(rows(db)[0].kind, "opening");
});

test("F4B-5 MONKEY: 300 random forms; the ledger kind and quantity always match what was picked, or nothing is sent", async () => {
    let seed = 20261230;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    let booked = 0, refused = 0, none = 0;
    for (let i = 0; i < 300; i++) {
        const stockText = pick(["0", "1", "5", "1000000", "", "2.5", "-3"]);
        const stockKind = pick(["opening", "receipt", "", undefined, "adjustment", "Opening"]);
        const r = plain(AF.fromForm(form({ stockText, stockKind })));
        const good = /^\d+$/.test(stockText) && (stockText === "0" || stockKind === "opening" || stockKind === "receipt");
        assert.equal(r.ok, good, stockText + "/" + stockKind);
        if (!r.ok) { refused++; continue; }
        const db = strictDb({});
        await serve(db, planFor(r.args));
        if (stockText === "0") { none++; assert.equal(rows(db).length, 0); continue; }
        booked++;
        assert.deepEqual(rows(db).map((x) => [x.kind, x.qty]), [[stockKind, Number(stockText)]]);
    }
    assert.ok(booked > 30 && refused > 30 && none > 10, [booked, refused, none].join("/"));
});

test("F4B-6 the sheet: the question shows only with stock, starts empty on every open, and Save sends what was picked", () => {
    const d = read("qml/pages/AddProductDialog.qml");
    assert.match(d, /StockKindChoice \{\s*id: stockKindChoice[\s\S]{0,200}visible: AddProductFlow\.needsStockKind\(stockField\.text\)/);
    assert.match(d, /onPicked: function\(kind\) \{ value = kind \}/);
    assert.match(d, /onOpened: \{[\s\S]*?stockKindChoice\.value = ""[\s\S]*?\n    \}/);
    assert.match(d, /stockKind: stockKindChoice\.value \}\)/);
    assert.match(d, /\}, a\.stockKind\)/);
    assert.match(d, /indexOf\(AddProductFlow\.STOCK_KIND_TEXT\) >= 0\) advToggle\.open = true/);
});

test("F4B-7 the choice: two options, nothing preselected, controlled, a 48 dp target and a spoken radio button", () => {
    const c = read("qml/components/StockKindChoice.qml");
    assert.match(c, /property string value: ""/);
    assert.deepEqual([...c.matchAll(/kind: "([a-z]+)"/g)].map((m) => m[1]), ["opening", "receipt"]);
    assert.doesNotMatch(c, /root\.value\s*=[^=]/, "the component never writes its own value (it would break the parent binding)");
    assert.match(c, /Math\.max\(dp\(48\)/);
    assert.match(c, /Accessible\.role: Accessible\.RadioButton/);
    assert.match(c, /Accessible\.onPressAction: root\.picked\(modelData\.kind\)/);
    assert.match(c, /Stock you have right now that you already owned/, "D-F4-13: the count is as of now");
});

test("F4B-8 every kind the choice can emit is one the client and the server accept", () => {
    const SM = load("StockMovements.js");
    const kinds = [...read("qml/components/StockKindChoice.qml").matchAll(/kind: "([a-z]+)"/g)].map((m) => m[1]);
    assert.deepEqual(kinds.slice().sort(), plain(SM.STOCK_KINDS).slice().sort());
});
