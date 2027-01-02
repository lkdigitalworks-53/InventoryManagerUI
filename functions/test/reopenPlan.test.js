"use strict";

// Atomic-ops RV2: qml/helper/ReopenPlan.js and the reopen ids in OperationKeys.js (design
// 2026-12-30-reopen-order-atomic-operation-design.md section 7). The helper runs here with its REAL text. Every plan goes
// through the REAL server code (validateOperationRequest + applyOperation on the strict fake DB), the orders and sale rows
// come from the REAL OrdersStore / TransactionStore bodies, adjusted orders are made by the REAL AdjustPlan, and "the
// reports net to zero" is asked of the REAL RealisedMath. tests/tst_ReopenPlan.qml is the qmltestrunner copy.

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const OL = require("../lib/operationLogic");
const { strictDb } = require("./testSupport/strictDb");
const { load, plain, extractFunction } = require("./testSupport/qmlHelpers");

const Keys = load("OperationKeys.js");
const RP = load("ReopenPlan.js");
const AJ = load("AdjustPlan.js");
const OM = load("OrderMath.js");
const RM = load("RealisedMath.js");

const T = "tenants/t1/";
const NOW = new Date("2026-06-20T10:00:00Z");
const ISO = "2026-06-20T10:00:00.000Z";
const DAY = "2026-06-20";
const NONCE = "1781000000000-abcdefabcdef";
const KEY = "reopenOrder:" + NONCE;
const OID = "ORD-001";

// ---- the REAL store bodies -------------------------------------------------------------------------------------------------
const store = {};
{
    const ctx = { InventoryStore: { getById: () => null }, Qt: { formatDate: () => DAY }, Date };
    vm.createContext(ctx);
    for (const f of ["parseCurrency", "computeOrderTotals", "_normalizeOrder"]) vm.runInContext(extractFunction("model/OrdersStore.qml", f), ctx);
    store.normalize = (raw) => plain(ctx._normalizeOrder(raw));
    store.totals = (lines) => plain(ctx.computeOrderTotals(lines));
}
const txCtx = (entries, parent, invMap, pushed) => {
    const ctx = {
        entries, hasMore: false, OrderMath: OM, OperationKeys: Keys, Date,
        OrdersStore: { getById: () => parent }, InventoryStore: { getById: (id) => (invMap && invMap[id]) || null },
        Qt: { formatDate: () => DAY }, _nextId: (k) => "tx-" + k + "-OLD", _push: (doc) => { if (pushed) pushed.push(doc); return doc; }
    };
    vm.createContext(ctx);
    for (const f of ["_stampedCategoryFor", "recordReturn", "buildSaleDocs", "firstSaleEvent"]) vm.runInContext(extractFunction("model/TransactionStore.qml", f), ctx);
    return ctx;
};
const saleDocs = (order, inventory, epoch) => plain(txCtx([], order, inventory).buildSaleDocs(order, epoch || 1, false));

// ---- the world: ORD-001 completed, two products, three batches, sale rows from the real builder -------------------------------
const inv0 = () => ({
    "PRD-001": { productId: "PRD-001", name: "Tomato", stock: 20, taxable: true, taxPercent: 5, category: "Veg" },
    "PRD-002": { productId: "PRD-002", name: "Onion", stock: 9, taxable: false, taxPercent: 0, category: "Veg" },
    "PRD-003": { productId: "PRD-003", name: "Rice", stock: 50, taxable: true, taxPercent: 12, category: "Grain" }
});
const bat0 = () => ({
    "PRD-001": [{ batchId: "B1", supplierId: "S-1", qtyRemaining: 4, unitCost: 10 }, { batchId: "B2", supplierId: "S-2", qtyRemaining: 8, unitCost: 12 }],
    "PRD-002": [{ batchId: "B3", supplierId: "S-1", qtyRemaining: 5, unitCost: 15 }],
    "PRD-003": [{ batchId: "B4", supplierId: "S-3", qtyRemaining: 50, unitCost: 3 }]
});
const cons = (batchId, supplierId, qtyConsumed, unitCost) => ({ batchId, supplierId, qtyConsumed, unitCost });
const line = (over) => Object.assign({ productId: "PRD-001", name: "Tomato", price: 20, quantity: 5, taxable: true, taxPercent: 5,
    discountType: "flat", discountValue: 0, consumption: [cons("B1", "S-1", 3, 10), cons("B2", "S-2", 2, 12)] }, over || {});
const onion = (over) => line(Object.assign({ productId: "PRD-002", name: "Onion", price: 30, quantity: 2, taxable: false, taxPercent: 0,
    discountValue: 10, consumption: [cons("B3", "S-1", 2, 15)] }, over || {}));

function world(over) {
    const o = over || {};
    const lines = o.lines || [line(), onion()];
    const order = store.normalize(Object.assign({ orderId: OID, customer: "Asha", status: "completed", date: "2026-06-18", orderChannel: "Online",
        staffId: "S-1", updatedAt: "2026-06-18T09:00:00.000Z", completionEpoch: 1, products: JSON.parse(JSON.stringify(lines)) }, o.order || {}));
    const inventory = o.inventory || inv0();
    const ledger = o.ledger !== undefined ? o.ledger : saleDocs(order, inventory);
    return { order, ledger, inventory, batches: o.batches || bat0() };
}
const inputOf = (w, over) => Object.assign({ key: KEY, order: w.order, status: "pending", reason: "wrong customer", changes: {}, now: ISO, date: DAY,
    ledger: w.ledger, ledgerComplete: true, stockComplete: true, inventory: w.inventory, batches: w.batches, computeTotals: store.totals }, over || {});
const plan = (w, over) => plain(RP.build(inputOf(w, over)));

function dbOf(w) {
    const docs = {};
    docs[T + "orders/" + w.order.orderId] = JSON.parse(JSON.stringify(w.order));
    for (const id of Object.keys(w.inventory)) docs[T + "inventory/" + id] = JSON.parse(JSON.stringify(w.inventory[id]));
    for (const pid of Object.keys(w.batches)) for (const b of w.batches[pid]) docs[T + "stock_batches/" + b.batchId] = Object.assign({ productId: pid, qtyReceived: 100 }, b);
    for (const t of w.ledger) docs[T + "transactions/" + t.txId] = JSON.parse(JSON.stringify(t));
    return strictDb(docs);
}
async function applyRaw(db, p) {
    const v = OL.validateOperationRequest({ requestId: p.key, opType: p.opType, clientTimestamp: "CT", ops: p.ops });
    assert.equal(v.ok, true, "the server must accept the plan: " + JSON.stringify(v));
    return OL.applyOperation(db, { tenantId: "t1", actorUid: "u-actor", actorRole: "owner", requestId: v.requestId, opType: v.opType, ops: v.ops,
        clientTimestamp: v.clientTimestamp, serverTimestamp: { __transform: "serverTimestamp" }, now: NOW });
}
async function apply(db, p) {
    const res = await applyRaw(db, p);
    assert.equal(res.ok, true, JSON.stringify(res));
    return res;
}
const rows = (db) => Object.keys(db.store).filter((k) => k.startsWith(T + "transactions/")).map((k) => db.store[k]);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, (msg || "") + " " + a + " != " + b);

// The raw money of the whole ledger is zero per product, exactly; every report dimension (which rounds each row to a
// cent) is zero to within that rounding.
function assertNetZero(ledger, msg) {
    const raw = {};
    for (const e of ledger) {
        if (["sale", "return", "price_adjust"].indexOf(e.kind) < 0) continue;
        const v = raw[e.productId || ""] = raw[e.productId || ""] || [0, 0, 0];
        const pa = e.kind === "price_adjust";
        v[0] += (pa ? e.total : e.net) || 0;
        v[1] += e.tax || 0;
        v[2] += pa ? (e.reason === "discount" ? -e.total : 0) : (e.discountShare || 0);
    }
    for (const k of Object.keys(raw)) raw[k].forEach((x, i) => near(x, 0, (msg || "") + " raw " + ["net", "tax", "discount"][i] + " " + k));
    const cent = 0.005 * ledger.length + 1e-9;
    for (const dim of ["productId", "category", "channel", "staffId"]) {
        const out = plain(RM.byDimension(dim, ledger, {}, {}));
        for (const k of Object.keys(out))
            for (const f of ["revenue", "tax", "discount"])
                assert.ok(Math.abs(out[k][f]) <= cent, (msg || "") + " " + f + " " + dim + "/" + k + " " + out[k][f]);
    }
    near(plain(AJ.totalsFromEntries(ledger, OID)).total, 0, (msg || "") + " order total");
}

// An adjusted order, made by the real AdjustPlan and applied by the real server, then read back as the phone would hold it.
async function adjusted(w, mutate, over) {
    const newLines = JSON.parse(JSON.stringify(w.order.products));
    mutate(newLines);
    const p = plain(AJ.build(Object.assign({ key: "adjustOrder:1780000000000-zzzzzzzzzzzz", order: w.order, newLines, reason: "changed", condition: "restock",
        note: "", actorUid: "u-1", now: ISO, date: DAY, ledger: w.ledger, ledgerComplete: true, stockComplete: true, inventory: w.inventory,
        batches: w.batches, computeTotals: store.totals }, over || {})));
    assert.equal(p.ok, true, JSON.stringify(p));
    if (p.noop) return { db: dbOf(w), w };
    const db = dbOf(w);
    await apply(db, p);
    return { db, w: worldFromDb(db, w, p.txDocs.concat(w.ledger)) };
}
function worldFromDb(db, w, ledger) {
    const inventory = {}, batches = {};
    for (const k of Object.keys(db.store)) {
        const d = db.store[k];
        if (k.startsWith(T + "inventory/")) inventory[k.slice((T + "inventory/").length)] = plain(d);
        else if (k.startsWith(T + "stock_batches/")) (batches[d.productId] = batches[d.productId] || []).push(plain(d));
    }
    return { order: plain(db.store[T + "orders/" + w.order.orderId]), ledger: plain(ledger), inventory, batches };
}

// ---------------------------------------------------------------------------- keys and ids

test("K-1 reopen key and ids: accepted for a plain token only, never collide with the other families, empty for junk", () => {
    assert.equal(Keys.reopenOrderNonce(1781000000000, () => 0.5), Keys.restockNonce(1781000000000, () => 0.5));
    assert.equal(Keys.reopenOrderKey(NONCE), KEY);
    assert.equal(Keys.isReopenOrderKey(KEY), true);
    for (const bad of ["", "a/b", "a~b", "a b", "x".repeat(101), null, undefined, 5, {}]) assert.equal(Keys.reopenOrderKey(bad), "", String(bad));
    for (const bad of ["", "reopenOrder:", "adjustOrder:" + NONCE, "restock:" + NONCE, "ReopenOrder:" + NONCE, null, 5])
        assert.equal(Keys.isReopenOrderKey(bad), false, String(bad));
    assert.equal(Keys.isAdjustOrderKey(KEY), false);
    assert.equal(Keys.reopenTxId(NONCE, 0), "tx-r-reo-" + NONCE + "-0");
    assert.equal(Keys.reopenRepairBatchId(NONCE, 2), "BAT-RPR-REO-" + NONCE + "-2");
    for (const [n, i] of [["", 0], ["a/b", 0], [NONCE, -1], [NONCE, 1.5], [NONCE, NaN], [NONCE, "0"], [null, 0], [NONCE, Infinity]]) {
        assert.equal(Keys.reopenTxId(n, i), "", JSON.stringify([n, i]));
        assert.equal(Keys.reopenRepairBatchId(n, i), "", JSON.stringify([n, i]));
    }
    assert.notEqual(Keys.reopenTxId(NONCE, 0), Keys.adjustTxId(NONCE, "r", 0));
    assert.notEqual(Keys.reopenRepairBatchId(NONCE, 0), Keys.adjustRepairBatchId(NONCE, 0));
});

// ---------------------------------------------------------------------------- happy paths, through the real server

test("H-1 reopen: batches and stock get every unit back, the order is pending with no lineage, the reports net to zero", async () => {
    const w = world();
    const p = plan(w);
    assert.equal(p.ok, true, JSON.stringify(p));
    assert.deepEqual([p.opType, p.key, p.legacyMoney, p.notRestocked], ["reopenOrder", KEY, false, []]);
    assert.deepEqual(p.ops.map((o) => o.entity), ["stock_batch", "stock_batch", "stock_batch", "inventory", "inventory", "order", "transaction", "transaction"]);
    const db = dbOf(w);
    await apply(db, p);
    assert.equal(db.store[T + "stock_batches/B1"].qtyRemaining, 7);
    assert.equal(db.store[T + "stock_batches/B2"].qtyRemaining, 10);
    assert.equal(db.store[T + "stock_batches/B3"].qtyRemaining, 7);
    assert.equal(db.store[T + "inventory/PRD-001"].stock, 25);
    assert.equal(db.store[T + "inventory/PRD-002"].stock, 11);
    const o = db.store[T + "orders/" + OID];
    assert.deepEqual([o.status, o.completionEpoch, o.updatedAt], ["pending", 1, ISO]);
    assert.deepEqual(o.products.map((l) => l.consumption), [[], []]);
    assert.deepEqual([o.items, o.subtotal, o.discount, o.tax, o.total], [7, 160, 10, 5, 155]);
    const r = p.txDocs[0];
    assert.deepEqual([r.kind, r.quantity, r.unitPrice, r.total, r.net, r.tax, r.reason, r.condition, r.note, r.category, r.txId],
        ["return", -5, 20, -100, -100, -5, "reopened", "restock", "wrong customer", "Veg", "tx-r-reo-" + NONCE + "-0"]);
    assert.deepEqual(r.consumption, [cons("B2", "S-2", -2, 12), cons("B1", "S-1", -3, 10)]);
    assertNetZero(rows(db));
    assert.deepEqual(p.predicted.stock, { "PRD-001": 25, "PRD-002": 11 });
    assert.deepEqual(p.predicted.batches, { B1: 7, B2: 10, B3: 7 });
    assert.deepEqual(p.orderAfter, p.ops.find((x) => x.entity === "order").after);
});

test("H-2 a return row has exactly the keys TransactionStore.recordReturn writes", () => {
    const w = world();
    const pushed = [];
    txCtx(w.ledger, w.order, w.inventory, pushed).recordReturn(w.order, { productId: "PRD-001", name: "Tomato", price: 20 }, 5, [], "reopened", "restock", "x");
    assert.deepEqual(Object.keys(plan(w).txDocs[0]).sort(), Object.keys(plain(pushed[0])).sort());
});

test("H-3 to processing, with header changes saved in the same step; the sale's channel and staff stay on the return rows", async () => {
    const w = world();
    const p = plan(w, { status: "processing", changes: { customer: "Ravi", email: "r@x.in", phone: "99", orderChannel: "Shop", staffId: "S-2" } });
    const db = dbOf(w);
    await apply(db, p);
    const o = db.store[T + "orders/" + OID];
    assert.deepEqual([o.status, o.customer, o.email, o.phone, o.orderChannel, o.staffId], ["processing", "Ravi", "r@x.in", "99", "Shop", "S-2"]);
    assert.deepEqual([p.txDocs[0].orderChannel, p.txDocs[0].staffId], ["Online", "S-1"]);
    assertNetZero(rows(db));
});

test("H-9 channel and staff edited on the completed order: the return rows follow the SALE rows, so every report still nets to zero", async () => {
    const w = world();
    Object.assign(w.order, { orderChannel: "Shop", staffId: "S-2" });   // plain Save after completion; the sale rows keep Online / S-1
    const p = plan(w);
    assert.deepEqual(p.txDocs.map((t) => [t.orderChannel, t.staffId]), [["Online", "S-1"], ["Online", "S-1"]]);
    const db = dbOf(w);
    await apply(db, p);
    assertNetZero(rows(db));
});

test("H-10 several sale generations: the NEWEST sale row of the product names channel and staff; no sale row falls back to the order", () => {
    const w = world();
    const older = w.ledger.map((t) => Object.assign({}, t, { txId: t.txId + "-old", orderChannel: "Old", staffId: "S-0" }));
    const undone = older.map((t) => Object.assign({}, t, { txId: t.txId + "-r", kind: "return", quantity: -t.quantity, net: -t.net, tax: -t.tax, discountShare: -t.discountShare }));
    const p = plan(w, { ledger: w.ledger.concat(undone, older) });          // newest first, as the store holds it
    assert.deepEqual([p.txDocs[0].orderChannel, p.txDocs[0].staffId], ["Online", "S-1"]);
    const legacy = plan(w, { ledger: [] });
    assert.deepEqual([legacy.txDocs[0].orderChannel, legacy.txDocs[0].staffId], ["Online", "S-1"]);
    const blank = plan(w, { ledger: w.ledger.map((t) => Object.assign({}, t, { orderChannel: "", staffId: undefined })) });
    assert.deepEqual([blank.txDocs[0].orderChannel, blank.txDocs[0].staffId], ["", ""], "a sale booked under no channel is reversed under no channel");
});

test("H-11 units added under a new channel and already returned: the reopen sits under the channel that sold the units still held", () => {
    const w = world();
    const added = { txId: "t-add", kind: "sale", orderId: OID, productId: "PRD-001", quantity: 2, net: 40, tax: 2, orderChannel: "Shop", staffId: "S-2", timestamp: "2026-07-01T00:00:00.000Z" };
    const back = Object.assign({}, added, { txId: "t-back", kind: "return", quantity: -2, net: -40, tax: -2, timestamp: "2026-07-02T00:00:00.000Z" });
    const p = plan(w, { ledger: [back, added].concat(w.ledger) });
    assert.equal(p.ok, true, JSON.stringify(p));
    assert.deepEqual([p.txDocs[0].orderChannel, p.txDocs[0].staffId], ["Online", "S-1"]);
});

test("H-4 an adjusted order (price cut, part return, exchange at a newer tax rate, discount) nets to zero; recomputing from the lines would not", async () => {
    const start = world();
    start.inventory["PRD-001"].taxPercent = 18;      // the rate rose after the sale: added units are taxed at 18, the line says 5
    const { db, w } = await adjusted(start, (ls) => { ls[0].quantity = 7; ls[0].price = 18; ls[1].quantity = 1; ls[1].discountValue = 3; });
    const p = plan(w);
    assert.equal(p.ok, true, JSON.stringify(p));
    await apply(db, p);
    assertNetZero(rows(db));
    assert.equal(db.store[T + "inventory/PRD-001"].stock, 25);
    assert.equal(db.store[T + "inventory/PRD-002"].stock, 11);
    const o = db.store[T + "orders/" + OID];
    assert.deepEqual(o.adjustments, w.order.adjustments);
    // a pending order shows what its lines say, not the completed order's booked ledger tax
    assert.equal(o.tax, store.totals(o.products).tax);
    assert.notEqual(o.tax, w.order.tax);
    // evidence for design 7.3: option A (allocate the current lines) leaves a residue on this same order
    const a = plain(OM.allocate(w.order)).perLine;
    const fromLines = w.ledger.concat(a.map((l, i) => ({ kind: "return", orderId: OID, net: -l.net, tax: -l.tax, txId: "a" + i })));
    assert.ok(Math.abs(plain(AJ.totalsFromEntries(fromLines, OID)).total) > 0.5, "the fixture must separate A from B");
});

test("H-5 after a damaged return only the units still on the order come back", async () => {
    const { db, w } = await adjusted(world(), (ls) => { ls[0].quantity = 3; }, { condition: "damaged" });
    const p = plan(w);
    await apply(db, p);
    assert.equal(db.store[T + "inventory/PRD-001"].stock, 23);
    assert.equal(p.txDocs[0].quantity, -3);
    assertNetZero(rows(db));
});

test("H-6 two lines of one product (KNOWN-ISSUES 305): one stock delta, one row per line with its own money, net zero", async () => {
    const w = world({ lines: [line({ quantity: 3, consumption: [cons("B1", "S-1", 3, 10)] }),
        line({ quantity: 2, price: 50, discountType: "percent", discountValue: 10, consumption: [cons("B2", "S-2", 2, 12)] })] });
    const p = plan(w);
    assert.equal(p.ops.filter((o) => o.entity === "inventory").length, 1);
    near(p.txDocs[0].net, -60); near(p.txDocs[1].net, -90); near(p.txDocs[1].discountShare, -10);
    const db = dbOf(w);
    await apply(db, p);
    assert.equal(db.store[T + "inventory/PRD-001"].stock, 25);
    assertNetZero(rows(db));
});

test("H-7 every unit already returned: only the order is written, the server accepts, nothing moves", async () => {
    const { db, w } = await adjusted(world({ lines: [line()] }), (ls) => { ls[0].quantity = 0; });
    const p = plan(w);
    assert.deepEqual(p.ops.map((o) => o.entity), ["order"]);
    assert.deepEqual(p.txDocs, []);
    await apply(db, p);
    assert.equal(db.store[T + "orders/" + OID].status, "pending");
    assert.equal(db.store[T + "inventory/PRD-001"].stock, 25);
});

test("H-8 reopen, complete again, reopen again: the second reversal nets the whole ledger to zero", async () => {
    const w = world();
    const db = dbOf(w);
    await apply(db, plan(w));
    const again = worldFromDb(db, w, rows(db));
    again.order = Object.assign(again.order, { status: "completed", completionEpoch: 2, products: w.order.products });
    db.store[T + "orders/" + OID] = JSON.parse(JSON.stringify(again.order));
    again.ledger = saleDocs(again.order, again.inventory, 2).concat(again.ledger);
    for (const t of again.ledger) db.store[T + "transactions/" + t.txId] = JSON.parse(JSON.stringify(t));
    const p = plan(again, { key: "reopenOrder:1781000000001-abcdefabcdef" });
    assert.equal(p.ok, true, JSON.stringify(p));
    await apply(db, p);
    assertNetZero(rows(db));
});

// ---------------------------------------------------------------------------- edges

test("E-1 a deleted product is not restocked and is named; its money is still reversed", async () => {
    const w = world();
    delete w.inventory["PRD-002"];
    delete w.batches["PRD-002"];
    const p = plan(w);
    assert.deepEqual(p.notRestocked, ["Onion"]);
    assert.deepEqual(p.ops.filter((o) => o.entity === "inventory").map((o) => o.entityId), ["PRD-001"]);
    assert.equal(p.ops.some((o) => o.entityId === "B3"), false);
    const db = dbOf(w);
    await apply(db, p);
    assertNetZero(rows(db));
});

test("E-2 a missing batch and units no lineage covers get repair batches", async () => {
    const w = world({ lines: [line({ consumption: [cons("GONE", "S-9", 2, 7)] }), onion({ consumption: [] })] });
    const p = plan(w);
    assert.equal(p.ok, true, JSON.stringify(p));
    assert.deepEqual(p.predicted.created.map((b) => [b.batchId, b.productId, b.qtyRemaining, b.unitCost, b.supplierId]), [
        ["BAT-RPR-REO-" + NONCE + "-0", "PRD-001", 2, 0, ""],
        ["BAT-RPR-REO-" + NONCE + "-1", "PRD-001", 3, 0, ""],
        ["BAT-RPR-REO-" + NONCE + "-2", "PRD-002", 2, 0, ""]]);
    const db = dbOf(w);
    await apply(db, p);
    assert.equal(db.store[T + "inventory/PRD-001"].stock, 25);
    assert.equal(db.store[T + "stock_batches/BAT-RPR-REO-" + NONCE + "-1"].qtyRemaining, 3);
    assert.deepEqual(p.txDocs[1].consumption, []);
});

test("E-3 a line with no product id moves no stock and no batch", async () => {
    const w = world({ lines: [line(), line({ productId: "", name: "Bag", price: 5, quantity: 1, consumption: [cons("B3", "S-1", 1, 15)] })] });
    const p = plan(w);
    assert.deepEqual(p.notRestocked, ["Bag"]);
    assert.equal(p.ops.some((o) => o.entityId === "B3"), false);
    const db = dbOf(w);
    await apply(db, p);
    assertNetZero(rows(db));
});

test("E-4 one batch used by two lines gets one delta", async () => {
    const w = world({ lines: [line({ quantity: 2, consumption: [cons("B1", "S-1", 2, 10)] }), line({ quantity: 1, consumption: [cons("B1", "S-1", 1, 10)] })] });
    const p = plan(w);
    assert.deepEqual(p.ops.filter((o) => o.entity === "stock_batch").map((o) => [o.entityId, o.deltas.qtyRemaining]), [["B1", 3]]);
    assert.equal(p.predicted.batches.B1, 7);
    await apply(dbOf(w), p);
});

test("E-5 no sale row at all (older order): money from the lines, flagged", async () => {
    const w = world({ ledger: [] });
    const p = plan(w);
    assert.deepEqual([p.ok, p.legacyMoney], [true, true]);
    near(p.txDocs[0].net, -100); near(p.txDocs[0].tax, -5); near(p.txDocs[1].discountShare, -10);
    assert.equal(p.txDocs[0].category, "Veg");
    await apply(dbOf(w), p);
});

test("E-6 stored lines with `qty` and no `quantity`, and a zero-unit line", async () => {
    const w = world();
    w.order.products[0].qty = w.order.products[0].quantity;
    delete w.order.products[0].quantity;
    w.order.products.push(Object.assign({}, w.order.products[1], { productId: "PRD-003", name: "Rice", quantity: 0, consumption: [] }));
    const p = plan(w);
    assert.equal(p.ok, true, JSON.stringify(p));
    assert.deepEqual(p.txDocs.map((t) => t.quantity), [-5, -2]);
    assert.equal(p.ops.some((o) => o.entityId === "PRD-003"), false);
    await apply(dbOf(w), p);
});

test("E-7 money booked under a product with no units left is spread over the remaining lines: the order still nets to zero", async () => {
    const w = world();
    w.ledger = w.ledger.concat([{ txId: "tx-pa-old", kind: "price_adjust", orderId: OID, productId: "", total: -8, tax: -0.4, quantity: 0, reason: "discount" }]);
    const p = plan(w);
    assert.equal(p.ok, true, JSON.stringify(p));
    const t = plain(AJ.totalsFromEntries(p.txDocs.concat(w.ledger), OID));
    near(t.net, 0); near(t.tax, 0);
    near(p.txDocs[0].discountShare + p.txDocs[1].discountShare, -18);     // 10 on the sale + 8 booked by the old row
});

test("E-8 lines that are all free still net to zero (weights fall back to units)", () => {
    const w = world({ lines: [line({ price: 0 }), onion({ price: 0, discountValue: 0 })] });
    w.ledger = w.ledger.concat([{ txId: "tx-pa-x", kind: "price_adjust", orderId: OID, productId: "PRD-001", total: 7, tax: 0, quantity: 0 }]);
    const p = plan(w);
    assert.equal(p.ok, true, JSON.stringify(p));
    near(p.txDocs[0].net, -7);
});

test("E-9 rows of other orders and non-money rows are ignored", () => {
    const w = world();
    w.ledger = w.ledger.concat([{ kind: "sale", orderId: "ORD-002", productId: "PRD-001", quantity: 9, net: 999 },
        { kind: "purchase", orderId: OID, productId: "PRD-001", quantity: 9, net: 999 }, null, 7]);
    near(plan(w).txDocs[0].net, -100);
});

test("E-10 sparse stored data (no name, channel, staff, epoch, history, lineage or ledger money) plans and is accepted", async () => {
    const w = world();
    for (const k of ["orderChannel", "staffId", "completionEpoch", "adjustments"]) delete w.order[k];
    delete w.order.products[1].name;
    delete w.order.products[1].consumption;
    delete w.inventory["PRD-002"];
    w.batches = { "PRD-001": [{ batchId: "B1" }, { batchId: "B2", qtyRemaining: 8 }] };
    w.ledger = [{ txId: "s1", kind: "sale", orderId: OID, productId: "PRD-001", quantity: 5 },
        { txId: "s2", kind: "sale", orderId: OID, productId: "PRD-002", quantity: 2 },
        { txId: "p1", kind: "price_adjust", orderId: OID }];
    const p = plan(w);
    assert.equal(p.ok, true, JSON.stringify(p));
    assert.deepEqual(p.notRestocked, ["PRD-002"]);
    assert.deepEqual([p.txDocs[1].productName, p.txDocs[1].orderChannel, p.txDocs[1].staffId, p.txDocs[1].consumption], ["", "", "", []]);
    assert.deepEqual(p.txDocs.map((t) => [t.net, t.tax, t.discountShare]), [[0, 0, 0], [0, 0, 0]]);
    assert.equal(p.predicted.batches.B1, 3);
    const db = dbOf(w);
    db.store[T + "stock_batches/B1"].qtyRemaining = 0;
    await apply(db, p);
});

test("E-11 money split over several lines of one product adds up to the ledger EXACTLY (the last line takes the remainder)", () => {
    const w = world({ lines: [1, 2, 3, 4, 5, 6].map(() => line({ price: 1, quantity: 1, taxable: false, consumption: [] })) });
    w.ledger = [{ txId: "s", kind: "sale", orderId: OID, productId: "PRD-001", quantity: 6, net: 1 }];
    const p = plan(w);
    assert.equal(p.ok, true, JSON.stringify(p));
    assert.equal(p.txDocs.reduce((sum, t) => sum + t.net, 0), -1);
});

// ---------------------------------------------------------------------------- refusals

test("N-1 every refusal has its own reason and builds nothing", () => {
    const w = world();
    const ord = (f) => { const o = JSON.parse(JSON.stringify(w.order)); f(o); return o; };
    const cases = [
        ["bad-key", { key: "adjustOrder:" + NONCE }], ["bad-key", { key: undefined }],
        ["bad-order", { order: null }], ["bad-order", { order: ord((o) => { o.orderId = ""; }) }], ["bad-order", { order: ord((o) => { o.products = "x"; }) }],
        ["bad-order", { order: ord((o) => { o.products = [null]; }) }], ["bad-order", { order: ord((o) => { o.products[0].quantity = 1.5; }) }],
        ["bad-order", { order: ord((o) => { o.products[0].quantity = -1; }) }], ["bad-order", { order: ord((o) => { o.products[0].price = "20"; }) }],
        ["bad-order", { order: ord((o) => { o.adjustments = "x"; }) }],
        ["not-completed", { order: ord((o) => { o.status = "pending"; }) }],
        ["bad-status", { status: "completed" }], ["bad-status", { status: "cancelled" }], ["bad-status", { status: undefined }],
        ["bad-time", { now: "today" }], ["bad-time", { date: "20/06/2026" }],
        ["bad-changes", { changes: { total: 1 } }], ["bad-changes", { changes: { status: "cancelled" } }], ["bad-changes", { changes: { products: "x" } }],
        ["bad-changes", { changes: { customer: 5 } }], ["bad-changes", { changes: "x" }],
        ["reason-required", { reason: undefined }], ["reason-required", { reason: "no" }], ["reason-required", { reason: "   ok   " }],
        ["reason-required", { reason: "\u200b\u200b\u200b" }],
        ["text-too-long", { reason: "x".repeat(501) }], ["text-too-long", { reason: "{".repeat(300) }],
        ["ledger-incomplete", { ledgerComplete: false }], ["ledger-incomplete", { ledger: null }],
        ["stock-incomplete", { stockComplete: false }],
        ["bad-inventory", { inventory: null }], ["bad-inventory", { batches: null }], ["bad-inventory", { computeTotals: null }],
        ["bad-inventory", { inventory: Object.assign(inv0(), { "PRD-001": { stock: "20" } }) }],
        ["bad-inventory", { batches: { "PRD-001": "x" } }], ["bad-inventory", { batches: { "PRD-001": [{}] } }],
        ["bad-inventory", { computeTotals: () => null }], ["bad-inventory", { computeTotals: () => ({ subtotal: 1 }) }],
        ["ledger-mismatch", { ledger: w.ledger.slice(1) }],
        ["ledger-mismatch", { ledger: w.ledger.concat([{ kind: "return", orderId: OID, productId: "PRD-001", quantity: -1 }]) }],
        ["ledger-mismatch", { ledger: w.ledger.concat([{ kind: "sale", orderId: OID, productId: "PRD-003", quantity: 1 }]) }],
        ["reserved-text", { changes: { customer: "{{ord}}" } }]
    ];
    for (const [reason, over] of cases) {
        const p = plan(w, over);
        assert.equal(p.ok, false, reason + " " + JSON.stringify(over));
        assert.equal(p.reason, reason, JSON.stringify(over) + " -> " + JSON.stringify(p));
        assert.equal(p.ops, undefined);
    }
    assert.equal(plain(RP.build(null)).reason, "bad-key");
});

test("N-2 the input is never modified", () => {
    const w = world();
    const input = inputOf(w, { changes: { customer: "Ravi" } });
    const before = JSON.stringify(input);
    assert.equal(RP.build(input).ok, true);
    assert.equal(JSON.stringify(input), before);
});

test("N-3 the typed reason: 3 visible characters and 500 are accepted, placeholders are neutralised, the server takes both", async () => {
    for (const reason of ["abc", "x".repeat(500), "  {{prd}} mistake  "]) {
        const w = world();
        const p = plan(w, { reason });
        assert.equal(p.ok, true, reason);
        assert.equal(p.txDocs[0].note.indexOf("{{"), -1);
        await apply(dbOf(w), p);
    }
});

test("N-4 an order too big for one operation or one document is refused before it is sent", () => {
    const lines = [], inventory = {}, batches = {};
    for (let i = 0; i < 70; i++) {
        const pid = "P" + i;
        inventory[pid] = { stock: 1, category: "" };
        batches[pid] = [{ batchId: "B" + i, supplierId: "", qtyRemaining: 0, unitCost: 1 }];
        lines.push(line({ productId: pid, name: pid, quantity: 1, consumption: [cons("B" + i, "", 1, 1)] }));
    }
    assert.equal(plan(world({ lines, inventory, batches })).reason, "too-many-ops");
    assert.equal(plan(world(), { changes: { customer: "x".repeat(2000000) } }).reason, "too-large");
});

// ---------------------------------------------------------------------------- the server's guards, with the planner's ops

test("S-1 the same plan sent twice is answered as a replay: stock moves once", async () => {
    const w = world();
    const p = plan(w);
    const db = dbOf(w);
    await apply(db, p);
    const again = await apply(db, p);
    assert.equal(again.idempotentReplay, true);
    assert.equal(db.store[T + "inventory/PRD-001"].stock, 25);
});

test("S-2 a second device, a changed order and an unconfirmed completion are all conflicts that write nothing", async () => {
    const w = world();
    const second = plan(w, { key: "reopenOrder:1781000000002-abcdefabcdef" });
    for (const change of [null, (o) => { o.customer = "Someone else"; }, (o) => { o.status = "pending"; }]) {
        const db = dbOf(w);
        if (change) change(db.store[T + "orders/" + OID]); else await apply(db, plan(w));
        const stock = db.store[T + "inventory/PRD-001"].stock, n = rows(db).length;
        const res = await applyRaw(db, second);
        assert.deepEqual([res.ok, res.status], [false, 409], JSON.stringify(res));
        assert.deepEqual([db.store[T + "inventory/PRD-001"].stock, rows(db).length], [stock, n]);
    }
});

// ---------------------------------------------------------------------------- reflect

test("R-1 reflect reads the live answer and the replayed answer back", async () => {
    const w = world({ lines: [line({ consumption: [cons("B1", "S-1", 3, 10)] }), onion()] });
    const p = plan(w);
    const db = dbOf(w);
    for (const res of [await apply(db, p), await apply(db, p)]) {
        const r = plain(RP.reflect(res.results));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.deepEqual([r.orderId, r.order.status, r.txDocs.length, r.created.length], [OID, "pending", 2, 1]);
        assert.deepEqual(r.stock, { "PRD-001": 25, "PRD-002": 11 });
        assert.equal(r.batches.B1, 7);
    }
});

test("R-2 reflect refuses a half-understood answer", () => {
    const order = { kind: "mutation", entity: "order", entityId: OID, after: { orderId: OID, status: "pending", products: [] } };
    assert.equal(RP.reflect([order]).ok, true);
    for (const bad of [null, [], [null], [{ kind: "x" }], [order, order], [Object.assign({}, order, { after: null })],
        [Object.assign({}, order, { after: { orderId: "other", status: "pending", products: [] } })],
        [Object.assign({}, order, { after: { orderId: OID, status: "completed", products: [] } })],
        [Object.assign({}, order, { after: { orderId: OID, status: "pending" } })],
        [order, { kind: "delta", entity: "inventory", entityId: "P", after: {} }], [order, { kind: "mutation", entity: "activity", entityId: "a", after: {} }]]) {
        const r = plain(RP.reflect(bad));
        assert.deepEqual([r.ok, r.reason], [false, "malformed-results"], JSON.stringify(bad));
    }
});

// ---------------------------------------------------------------------------- monkey

function rng(seed) { let s = seed; return (n) => { s = (s * 48271) % 2147483647; return s % n; }; }

test("M-1 300 random orders, adjusted at random by the real AdjustPlan, reopen: accepted, every unit back, reports zero", async () => {
    let adjustments = 0;
    for (let seed = 1; seed <= 300; seed++) {
        const r = rng(seed * 7919 + 13);
        const mk = (base) => {
            const q = 1 + r(9);
            const a = 1 + r(q);         // a sale with NO lineage is invisible to RealisedMath (E-2 covers that shape)
            const c = [];
            if (a > 0) c.push(cons(base.productId === "PRD-001" ? "B1" : "B3", "S-1", a, 10));
            if (q - a > 0) c.push(cons(r(2) ? "B2" : "LOST", "S-2", q - a, 12));
            const pct = r(2);
            return Object.assign(base, { quantity: q, price: (1 + r(5000)) / 100, taxable: !!r(2), taxPercent: [0, 5, 12, 18][r(4)],
                discountType: pct ? "percent" : "flat", discountValue: pct ? r(50) : r(3), consumption: c });
        };
        let w = world({ lines: [mk(line()), mk(onion())] });
        let db = dbOf(w);
        if (r(3) > 0) {
            w.inventory["PRD-001"].taxPercent = [0, 5, 18][r(3)];
            db = null;
            const condition = r(2) ? "damaged" : "restock";
            const edit = (ls) => { for (const l of ls) { if (r(2)) l.quantity = r(12); if (r(2)) l.price = (1 + r(5000)) / 100; if (r(2)) l.discountValue = r(3); } ls[0].quantity += 1; };
            try { const a = await adjusted(w, edit, { condition }); w = a.w; db = a.db; adjustments++; }
            catch (e) { if (!/"reason":"(out-of-stock|product-gone)"/.test(e.message)) throw e; db = dbOf(w); }
        }
        const p = plan(w);
        assert.equal(p.ok, true, "seed " + seed + " " + JSON.stringify(p));
        const held = (pid) => w.order.products.filter((l) => l.productId === pid).reduce((s, l) => s + l.quantity, 0);
        const total = (pid) => Object.keys(db.store).filter((k) => k.startsWith(T + "stock_batches/") && db.store[k].productId === pid)
            .reduce((s, k) => s + db.store[k].qtyRemaining, 0);
        const stock0 = db.store[T + "inventory/PRD-001"].stock, batch0 = total("PRD-001") + total("PRD-002");
        await apply(db, p);
        assert.equal(db.store[T + "inventory/PRD-001"].stock, stock0 + held("PRD-001"), "seed " + seed);
        assert.equal(total("PRD-001") + total("PRD-002"), batch0 + held("PRD-001") + held("PRD-002"), "seed " + seed);
        assertNetZero(rows(db), "seed " + seed);
    }
    assert.ok(adjustments > 100, "the monkey must really adjust: " + adjustments);
});

test("M-2 junk in any input field never throws", () => {
    const junk = [undefined, null, 0, -1, 1.5, NaN, "", "x", true, [], [null], [1], {}, { a: 1 }];
    const w = world();
    for (const k of Object.keys(inputOf(w))) for (const v of junk) {
        const p = RP.build(inputOf(w, { [k]: v }));
        assert.equal(typeof p.ok, "boolean", k + "=" + String(v));
    }
    for (const v of junk) { assert.equal(RP.build(v).ok, false); assert.equal(RP.reflect(v).ok, false); }
});
