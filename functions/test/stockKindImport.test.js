"use strict";

// P1 F4b, import path: the REAL bodies of InventoryStore._upsertManySync and Gateway.recordMutations (cut out of the QML),
// then the REAL batch server code. Gateway.recordMutations used to rebuild each item with four fields, so a stockKind set
// by the store was dropped on the way: IMP-1 is the test for that.
//
//   IMP-1..4   store -> Gateway -> server -> ledger rows
//   IMP-5      countNewStockedRows (when the dialog shows the question), with a MONKEY against the pre-scan it mirrors
//   IMP-6      the preview dialog wiring

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const B = require("../lib/batchMutationLogic");
const { strictDb } = require("./testSupport/strictDb");
const { load, plain, extractFunction } = require("./testSupport/qmlHelpers");

const IM = load("ImportMath.js");
const SM = load("StockMovements.js");
const ROOT = path.join(__dirname, "..", "..");
const DLG = fs.readFileSync(path.join(ROOT, "qml", "pages", "ImportPreviewDialog.qml"), "utf8");
const BODIES = ["_upsertManySync", "_normalizeRecord", "parseCurrency", "_idSuffixNumber"]
    .map((n) => extractFunction("model/InventoryStore.qml", n)).join("\n") + "\n" + extractFunction("model/Gateway.qml", "recordMutations");

function send(records, stockKind, existing) {
    const sent = [];
    let pid = 0;
    const ctx = {
        products: existing || [],
        _clone() { return ctx.products.slice(); },
        generateSku: () => "SKU-1",
        _bookImportedProduct() {},
        ImportMath: IM,
        maxBatchSize: 200,
        _collectionFor: () => "inventory",
        _nextRequestId: () => "req-imp",
        _chunkItems: (items) => [items],
        OutboxStore: { enqueueBatch(c) { sent.push(plain(c)); } },
        drainNow() {},
        TransactionStore: { recordCreatedMany() {} }, StockBatchStore: { addBatchMany() {} },
        console: { warn() {} }
    };
    ctx.Gateway = ctx;
    vm.createContext(ctx);
    vm.runInContext(BODIES, ctx);
    ctx._upsertManySync(records, () => "PRD-90" + (++pid), (r) => r.supplierId || "", () => "BAT-2026-900",
        { added: 0, updated: 0, skipped: 0, updatedProducts: [] }, stockKind);
    return sent;
}
async function ledger(batch) {
    const v = B.validateBatchMutationRequest({ env: "test", requestId: batch.requestId, entity: batch.entity, items: batch.items, clientTimestamp: "CT" });
    assert.equal(v.ok, true, JSON.stringify(v));
    const db = strictDb({});
    const r = await B.applyMutationsBatch(db, { tenantId: "t1", actorUid: "u1", actorRole: "owner", entity: v.entity, collection: v.collection,
        requestId: v.requestId, items: v.items, serverTimestamp: { __transform: "serverTimestamp" } });
    assert.equal(r.ok, true, JSON.stringify(r));
    return Object.keys(db.store).filter((p) => p.includes("/stock_movements/")).map((p) => db.store[p]).map((x) => [x.productId, x.kind, x.qty]);
}
const two = () => [{ name: "Soap", price: 10, sellingPrice: 15, stock: 4 }, { name: "Empty", price: 1, sellingPrice: 2, stock: 0 }];

test("IMP-1 'already had' reaches the server: one opening row for the product with stock, none for stock 0", async () => {
    const [batch] = send(two(), "opening");
    assert.equal(batch.items[0].stockKind, "opening");
    assert.equal("stockKind" in batch.items[1], false);
    assert.deepEqual(await ledger(batch), [["PRD-901", "opening", 4]]);
});

test("IMP-2 'just bought' books a receipt; no kind (an older caller) is also a receipt and adds no field", async () => {
    assert.deepEqual(await ledger(send(two(), "receipt")[0]), [["PRD-901", "receipt", 4]]);
    const [batch] = send(two(), undefined);
    assert.equal(batch.items.some((i) => "stockKind" in i), false);
    assert.deepEqual(await ledger(batch), [["PRD-901", "receipt", 4]]);
});

test("IMP-3 a renamed conflict row is a new product and is labelled; an overwrite row is not in the batch at all", async () => {
    const existing = [{ productId: "PRD-001", sku: "A", name: "Old", stock: 1 }];
    const rows = [{ productId: "PRD-001", name: "Copy", sku: "A", stock: 2, _conflictPolicy: "rename" },
        { productId: "PRD-001", name: "Old", stock: 9, _conflictPolicy: "overwrite" }];
    const [batch] = send(rows, "opening", existing);
    assert.equal(batch.items.length, 1);
    assert.deepEqual(await ledger(batch), [["PRD-901", "opening", 2]]);
});

test("IMP-4 upsertMany refuses a kind the server would refuse, before anything is minted", () => {
    const body = extractFunction("model/InventoryStore.qml", "upsertMany");
    assert.ok(body.indexOf("stockKindProblem(stockKind)") >= 0 && body.indexOf("stockKindProblem(stockKind)") < body.indexOf("mintCounterBatch"));
    assert.match(body, /_upsertManySync\(records, pullProductId, resolveSupplierForRecord, pullBatchId, counts, stockKind\)/);
    assert.equal(SM.stockKindProblem("gift"), "invalid-stock-kind");
});

test("IMP-5 countNewStockedRows: the question shows exactly when the import creates a product with stock (MONKEY against the pre-scan)", () => {
    assert.equal(IM.countNewStockedRows([]), 0);
    assert.equal(IM.countNewStockedRows(undefined), 0);
    assert.equal(IM.countNewStockedRows([null, {}, { stock: "x" }, { stock: -1 }]), 0);
    const scan = new vm.Script("(" + extractFunction("model/InventoryStore.qml", "_scanUpsertManyNeeds") + ")").runInNewContext({});
    let seed = 20261230;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    for (let i = 0; i < 1000; i++) {
        const known = { "PRD-001": true };
        const rows = [];
        for (let k = Math.floor(rnd() * 5); k > 0; k--) {
            const productId = pick(["", "PRD-001", "PRD-404"]);
            const hit = productId === "PRD-001";
            rows.push({ productId, stock: pick([0, 1, 7, -1]), _conflictWith: hit ? "PRD-001" : "", _conflictPolicy: pick(["skip", "overwrite", "rename"]) });
        }
        assert.equal(IM.countNewStockedRows(rows), scan(rows, known, () => true).neededBatchIds, JSON.stringify(rows));
    }
});

test("IMP-6 the preview: default 'already had', reset for every file, shown only for new stocked products, sent with the import", () => {
    assert.match(DLG, /property string _stockKind: "opening"/);
    assert.match(DLG, /mode === "products" \? ImportMath\.countNewStockedRows\(_readyRows\) : 0/);
    assert.match(extractFunction("pages/ImportPreviewDialog.qml", "importFromUserPath"), /_stockKind = "opening"/);
    assert.match(DLG, /StockKindChoice \{[\s\S]{0,120}visible: root\._newStocked > 0[\s\S]{0,200}value: root\._stockKind[\s\S]{0,100}root\._stockKind = kind/);
    assert.match(DLG, /\}, root\._stockKind\)/);
});
