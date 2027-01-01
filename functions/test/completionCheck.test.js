"use strict";

// RA2b-2 (KNOWN-ISSUES 297): lib/completionCheck.js against the phone's REAL completion code. Each request is built by
// qml/helper/CompletionPlan.js with the real OrdersStore order builder and TransactionStore sale builder (extracted from the QML),
// sent through the real validator and applied by the real engine on a strict fake db. So "an honest staff sale is never refused"
// is tested on the bytes the phone would send, and every tampered copy must be refused with zero writes. Cases CC-01..CC-15.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const OL = require("../lib/operationLogic");
const CC = require("../lib/completionCheck");
const { load, plain, extractFunction } = require("./testSupport/qmlHelpers");
const { strictDb } = require("./testSupport/strictDb");

const Plan = load("CompletionPlan.js");
const Keys = load("OperationKeys.js");
const OM = load("OrderMath.js");
const T = "tenants/t1/";

// ---- the phone --------------------------------------------------------------------------------------------------------------
function phone(order, products, batches) {
    const ctx = {
        Date, Math, JSON, OrderMath: OM, OperationKeys: Keys, entries: [],
        Qt: { formatDate: () => "2026-12-31" },
        InventoryStore: { getById: (id) => products.find((p) => p.productId === id) || null }
    };
    vm.createContext(ctx);
    for (const f of ["parseCurrency", "computeOrderTotals", "_normalizeOrder", "buildOrderUpdate"]) vm.runInContext(extractFunction("model/OrdersStore.qml", f), ctx);
    for (const f of ["_stampedCategoryFor", "buildSaleDocs"]) vm.runInContext(extractFunction("model/TransactionStore.qml", f), ctx);
    const stored = plain(ctx._normalizeOrder(order));
    ctx.findIndexById = () => 0;
    ctx._clone = () => [plain(stored)];
    ctx._beforeFor = () => plain(stored);
    const plan = (clampStock) => {
        const input = {
            orderId: stored.orderId, epoch: 1, now: "2026-12-31T10:00:00.000Z", clampStock: !!clampStock,
            lines: stored.products.map((p) => ({ line: p, productId: p.productId, name: p.name, qty: p.quantity })),
            stockByProduct: Object.fromEntries(products.map((p) => [p.productId, p.stock])),
            batchesByProduct: Object.fromEntries(products.map((p) => [p.productId, batches.filter((b) => b.productId === p.productId)]))
        };
        const built = Plan.build(input, {
            orderUpdate: (lines) => { const r = ctx.buildOrderUpdate(stored.orderId, { status: "completed", products: lines, completionEpoch: 1 }); return { before: r.before, after: r.after }; },
            saleDocs: (after) => ctx.buildSaleDocs(after, 1, false)
        });
        assert.equal(built.ok, true, JSON.stringify(built));
        return plain(built);
    };
    return { stored, plan };
}

// ---- the server -------------------------------------------------------------------------------------------------------------
function world(order, products, batches) {
    const p = phone(order, products, batches);
    const docs = { [T + "orders/" + p.stored.orderId]: plain(p.stored) };
    for (const x of products) docs[T + "inventory/" + x.productId] = plain(x);
    for (const x of batches) docs[T + "stock_batches/" + x.batchId] = plain(x);
    return Object.assign(p, { db: strictDb(docs) });
}
async function send(db, plan, ops, verify) {
    const valid = OL.validateOperationRequest({ requestId: plan.key, opType: plan.opType, clientTimestamp: 1, ops: plain(ops || plan.ops) });
    assert.equal(valid.ok, true, JSON.stringify(valid));
    return OL.applyOperation(db, {
        tenantId: "t1", actorUid: "u1", actorRole: "staff", requestId: valid.requestId, opType: valid.opType, ops: valid.ops,
        clientTimestamp: 1, serverTimestamp: "now", verify: verify === undefined ? CC.completionDenied : verify
    });
}

const product = (id, stock, extra) => Object.assign({ productId: id, name: id, stock: stock, category: "c", taxable: true, taxPercent: 18 }, extra || {});
const batch = (id, productId, qty, unitCost, supplierId) => ({ batchId: id, productId: productId, supplierId: supplierId || "SUP-1", qtyReceived: qty, qtyRemaining: qty, unitCost: unitCost });
const line = (productId, quantity, price, extra) => Object.assign({ productId: productId, name: productId, quantity: quantity, price: price, taxable: true, taxPercent: 18, discountType: "flat", discountValue: 0 }, extra || {});
const order = (lines) => ({ orderId: "ORD-001", customer: "A", status: "pending", staffId: "S-1", products: lines, date: "2026-12-31", updatedAt: "2026-12-31T09:00:00.000Z" });

const PRODUCTS = () => [product("P1", 20), product("P2", 9, { taxable: false, taxPercent: 0 }), product("P9", 5)];
const BATCHES = () => [batch("B1", "P1", 3, 10), batch("B2", "P1", 17, 12.5, "SUP-2"), batch("B3", "P2", 9, 7)];
const LINES = () => [line("P1", 5, 33.33, { discountType: "percent", discountValue: 12.5 }), line("P2", 2, 19.99, { taxable: false, taxPercent: 0, discountValue: 1.01 })];
const base = () => world(order(LINES()), PRODUCTS(), BATCHES());

async function accepted(w, plan, label) {
    const r = await send(w.db, plan);
    assert.equal(r.ok, true, (label || "") + " " + JSON.stringify(r));
    return r;
}

test("CC-01 an honest completion (two FIFO batches, percent and flat discounts, tax) is applied", async () => {
    const w = base();
    await accepted(w, w.plan());
    assert.equal(w.db.store[T + "inventory/P1"].stock, 15);
    assert.equal(w.db.store[T + "stock_batches/B2"].qtyRemaining, 15);
});

test("CC-02 honest edge shapes are applied: drift repair, forced (clamped) sale, one product on two lines with different discounts, free line", async () => {
    let w = world(order([line("P1", 6, 10)]), [product("P1", 6)], [batch("B1", "P1", 2, 4)]);
    await accepted(w, w.plan(), "drift repair");
    w = world(order([line("P1", 6, 10)]), [product("P1", 1)], [batch("B1", "P1", 1, 4)]);
    await accepted(w, w.plan(true), "clamped");
    assert.equal(w.db.store[T + "inventory/P1"].stock, 0);
    w = world(order([line("P1", 2, 100, { discountValue: 10 }), line("P1", 3, 90, { discountType: "percent", discountValue: 50 })]), [product("P1", 20)], [batch("B1", "P1", 3, 1), batch("B2", "P1", 9, 2)]);
    await accepted(w, w.plan(), "same product twice");
    w = world(order([line("P1", 1, 0)]), [product("P1", 5)], []);
    await accepted(w, w.plan(), "free line, no batches");
});

test("CC-03 monkey: 600 seeded honest completions are all applied", async () => {
    let seed = 20261231;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const money = () => Math.round(rnd() * 100000) / 100;
    for (let n = 0; n < 600; ++n) {
        const products = [], batches = [], lines = [];
        for (let i = 0; i < int(1, 3); ++i) {
            const id = "P" + i;
            products.push(product(id, int(30, 60)));
            for (let b = 0; b < int(0, 4); ++b) batches.push(batch("B" + i + "-" + b, id, int(0, 6), money(), rnd() < 0.3 ? "" : "SUP-" + b));
        }
        for (let i = 0; i < int(1, 6); ++i) {
            const p = products[int(0, products.length - 1)];
            lines.push(line(p.productId, int(1, 5), money(), {
                taxable: rnd() < 0.7, taxPercent: [0, 5, 12.5, 18, 28][int(0, 4)],
                discountType: rnd() < 0.5 ? "percent" : "flat", discountValue: rnd() < 0.3 ? 0 : money()
            }));
        }
        const w = world(order(lines), products, batches);
        await accepted(w, w.plan(rnd() < 0.3), "seed case " + n);
    }
});

// Each tamper edits a copy of the honest ops; the refusal must name the rule and write nothing.
const find = (ops, entity, i) => ops.filter((o) => o.entity === entity)[i || 0];
const without = (ops, op) => ops.filter((o) => o !== op);
const orderDoc = (ops) => find(ops, "order").after;
const TAMPER = [
    ["no stock delta at all", "stockMismatch", (ops) => without(ops, find(ops, "inventory"))],
    ["takes less stock than sold", "stockMismatch", (ops) => { find(ops, "inventory").deltas.stock += 1; }],
    ["takes stock of a product not sold", "stockMismatch", (ops) => ops.concat([{ kind: "delta", entity: "inventory", entityId: "P9", deltas: { stock: -1 }, floors: { stock: 0 } }])],
    ["stock delta with no floor and no clamp", "stockShape", (ops) => { find(ops, "inventory").floors = {}; }],
    ["floor below zero", "stockShape", (ops) => { find(ops, "inventory").floors = { stock: -100 }; }],
    ["relabels the ledger row", "stockShape", (ops) => { const o = find(ops, "inventory"); o.movements = [{ kind: "adjustment", qty: o.deltas.stock, reason: "x" }]; }],
    ["batch delta dropped", "batchMismatch", (ops) => without(ops, find(ops, "stock_batch"))],
    ["batch delta too small", "batchMismatch", (ops) => { find(ops, "stock_batch").deltas.qtyRemaining += 1; }],
    ["batch delta without a floor", "batchShape", (ops) => { find(ops, "stock_batch").floors = {}; }],
    ["batch delete", "batchShape", (ops) => ops.concat([{ kind: "mutation", entity: "stock_batch", entityId: "B3", action: "delete", before: Object.assign(batch("B3", "P2", 9, 7), { qtyRemaining: 7 }), after: null }])],
    ["quotes a false batch cost", "batchFacts", (ops) => { orderDoc(ops).products[0].consumption[0].unitCost = 0.01; }],
    ["quotes a false supplier", "batchFacts", (ops) => { orderDoc(ops).products[0].consumption[0].supplierId = "SUP-9"; }],
    ["consumption short of the quantity", "consumption", (ops) => { orderDoc(ops).products[0].consumption.pop(); }],
    ["no consumption list", "consumption", (ops) => { delete orderDoc(ops).products[0].consumption; }],
    ["sale row missing", "saleRows", (ops) => without(ops, find(ops, "transaction"))],
    ["extra sale row", "saleRows", (ops) => { const s = JSON.parse(JSON.stringify(find(ops, "transaction"))); s.entityId = s.after.txId = "tx-s-ORD-001-1-9"; return ops.concat([s]); }],
    ["sale row under another id", "saleRows", (ops) => { const s = find(ops, "transaction"); s.entityId = s.after.txId = "tx-s-ORD-001-9-0"; }],
    ["sale net inflated", "saleRows", (ops) => { find(ops, "transaction").after.net += 1; }],
    ["sale tax zeroed", "saleRows", (ops) => { find(ops, "transaction").after.tax = 0; }],
    ["sale discount changed", "saleRows", (ops) => { find(ops, "transaction").after.discountShare += 0.5; }],
    ["sale total changed", "saleRows", (ops) => { find(ops, "transaction").after.total -= 1; }],
    ["sale quantity changed", "saleRows", (ops) => { find(ops, "transaction").after.quantity += 1; }],
    ["sale of another product", "saleRows", (ops) => { find(ops, "transaction").after.productId = "P2"; }],
    ["sale consumption changed", "saleRows", (ops) => { find(ops, "transaction").after.consumption = []; }],
    ["sale amount as text", "saleRows", (ops) => { const a = find(ops, "transaction").after; a.net = String(a.net); }],
    ["order total changed", "orderTotals", (ops) => { orderDoc(ops).total += 5; }],
    ["order tax changed", "orderTotals", (ops) => { orderDoc(ops).tax = 0; }],
    ["order subtotal changed", "orderTotals", (ops) => { orderDoc(ops).subtotal += 5; }],
    ["order discount changed", "orderTotals", (ops) => { orderDoc(ops).discount += 5; }],
    ["zero quantity line", "lineShape", (ops) => { orderDoc(ops).products[1].quantity = 0; }],
    ["fractional quantity", "lineShape", (ops) => { orderDoc(ops).products[1].quantity = 1.5; }],
    ["negative price", "lineShape", (ops) => { orderDoc(ops).products[1].price = -1; }],
    ["line without a product", "lineShape", (ops) => { orderDoc(ops).products[1].productId = ""; }],
    ["null line", "lineShape", (ops) => { orderDoc(ops).products.push(null); }],
    ["tax rate as text", "lineShape", (ops) => { orderDoc(ops).products[0].taxPercent = "18"; }],
    ["taxable as text", "lineShape", (ops) => { orderDoc(ops).products[0].taxable = "true"; }],
    ["unknown discount type", "lineShape", (ops) => { orderDoc(ops).products[0].discountType = "Percent"; }],
    ["discount as an object", "lineShape", (ops) => { orderDoc(ops).products[0].discountValue = { toString: 1, valueOf: 1 }; }],
    ["batch cost as an object", "batchFacts", (ops) => { orderDoc(ops).products[0].consumption[0].unitCost = { toString: 1, valueOf: 1 }; }],
    ["sale batch cost as an object", "saleRows", (ops) => { find(ops, "transaction").after.consumption[0].unitCost = { toString: 1, valueOf: 1 }; }],
    ["sale backdated", "saleRows", (ops) => { find(ops, "transaction").after.date = "2020-01-01"; }],
    ["sale under another channel", "saleRows", (ops) => { find(ops, "transaction").after.orderChannel = "x"; }],
    ["wrong item count", "orderTotals", (ops) => { orderDoc(ops).items = 999; }],
    ["invented adjustment history", "adjustments", (ops) => { orderDoc(ops).adjustments = [{ reason: "refunded" }]; }],
    ["empty consumption entry", "consumption", (ops) => { orderDoc(ops).products[0].consumption[0].qtyConsumed = 0; }],
    ["sale consumption entry not an object", "saleRows", (ops) => { find(ops, "transaction").after.consumption = [1]; }],
    ["stock written as a whole document", "stockShape", (ops) => { const i = ops.indexOf(find(ops, "inventory")); ops[i] = { kind: "mutation", entity: "inventory", entityId: "P1", action: "update", before: product("P1", 20), after: product("P1", 15), stockReason: "count" }; }],
    ["no lines", "orderShape", (ops) => { orderDoc(ops).products = []; }],
    ["no completion epoch", "orderShape", (ops) => { delete orderDoc(ops).completionEpoch; }],
    ["order id inside the doc differs", "orderShape", (ops) => { orderDoc(ops).orderId = "ORD-002"; }]
];

test("CC-04 every tampered completion is refused with its reason and writes nothing", async () => {
    for (const [label, reason, edit] of TAMPER) {
        const w = base();
        const plan = w.plan();
        const ops = JSON.parse(JSON.stringify(plan.ops));
        const r = await send(w.db, plan, edit(ops) || ops);
        assert.deepEqual(r, { ok: false, reason: reason }, label + " -> " + JSON.stringify(r));
        assert.equal(w.db.writes.length, 0, label);
    }
});

test("CC-05 a repair batch must be empty, free and from no supplier", async () => {
    for (const [field, value] of [["unitCost", 99], ["supplierId", "SUP-1"], ["qtyRemaining", 1]]) {
        const w = world(order([line("P1", 6, 10)]), [product("P1", 6)], [batch("B1", "P1", 2, 4)]);
        const plan = w.plan();
        const ops = JSON.parse(JSON.stringify(plan.ops));
        ops.find((o) => o.kind === "mutation" && o.entity === "stock_batch").after[field] = value;
        assert.deepEqual(await send(w.db, plan, ops), { ok: false, reason: "batchShape" }, field);
    }
});

test("CC-12 a repair batch cannot pose as another batch, or take an id outside the repair format", async () => {
    const short = () => world(order([line("P1", 6, 10)]), [product("P1", 6)], [batch("B1", "P1", 2, 4)]);
    const rid = "BAT-RPR-ORD-001-1-0";
    let w = short(), plan = w.plan();
    let ops = JSON.parse(JSON.stringify(plan.ops));
    ops.find((o) => o.kind === "mutation" && o.entity === "stock_batch").after.batchId = "B1";
    assert.deepEqual(await send(w.db, plan, ops), { ok: false, reason: "batchShape" }, "inner id of a real batch");
    assert.equal(w.db.writes.length, 0);
    // Renamed consistently everywhere (batch, order line, sale row): only the format rule can catch it.
    for (const other of ["BAT-000500", "BAT-RPR-ORD-001-1-9", "BAT-RPR-ORD-002-1-0"]) {
        w = short(); plan = w.plan();
        ops = JSON.parse(JSON.stringify(plan.ops).split(rid).join(other));
        assert.deepEqual(await send(w.db, plan, ops), { ok: false, reason: "batchShape" }, other);
        assert.equal(w.db.writes.length, 0, other);
    }
});

test("CC-06 a batch of another product cannot stand in", async () => {
    const w = world(order([line("P1", 2, 10)]), [product("P1", 6)], [batch("B1", "P1", 6, 4)]);
    w.db.store[T + "stock_batches/B1"].productId = "P2";
    assert.deepEqual(await send(w.db, w.plan()), { ok: false, reason: "batchFacts" });
});

test("CC-07 a stale phone keeps its retryable 409, even if the content would also be refused", async () => {
    const w = base();
    const plan = w.plan();
    const ops = JSON.parse(JSON.stringify(plan.ops));
    orderDoc(ops).total += 5;
    w.db.store[T + "orders/ORD-001"].notes = "changed elsewhere";
    const r = await send(w.db, plan, ops);
    assert.equal(r.status, 409);
    assert.equal(r.error, "conflict");
});

test("CC-08 a short batch is still 409 insufficient-quantity (the phone re-plans), not a role refusal", async () => {
    const w = base();
    const plan = w.plan();
    w.db.store[T + "stock_batches/B1"].qtyRemaining = 1;
    const r = await send(w.db, plan);
    assert.equal(r.error, "insufficient-quantity");
});

test("CC-09 a replay of an applied completion answers from the marker", async () => {
    const w = base();
    const plan = w.plan();
    await accepted(w, plan);
    const again = await accepted(w, plan);
    assert.equal(again.idempotentReplay, true);
});

test("CC-10 without verify (a role that may adjust orders) the engine applies as before", async () => {
    const w = base();
    const plan = w.plan();
    const ops = JSON.parse(JSON.stringify(plan.ops));
    orderDoc(ops).total += 5;
    assert.equal((await send(w.db, plan, ops, null)).ok, true);
});

test("CC-13 a reopened order completes with its adjustment history and channel intact; dropping the history is refused", async () => {
    const past = Object.assign(order(LINES()), { orderChannel: "Shop", adjustments: [{ adjustmentId: "adj-1", reason: "return" }] });
    let w = world(past, PRODUCTS(), BATCHES());
    await accepted(w, w.plan());
    w = world(past, PRODUCTS(), BATCHES());
    const plan = w.plan();
    const ops = JSON.parse(JSON.stringify(plan.ops));
    orderDoc(ops).adjustments = [];
    assert.deepEqual(await send(w.db, plan, ops), { ok: false, reason: "adjustments" });
});

test("CC-14 a repair batch quantity that is not a number is refused, not thrown on", async () => {
    const w = world(order([line("P1", 6, 10)]), [product("P1", 6)], [batch("B1", "P1", 2, 4)]);
    const plan = w.plan();
    const ops = JSON.parse(JSON.stringify(plan.ops));
    ops.find((o) => o.kind === "mutation" && o.entity === "stock_batch").after.qtyReceived = { toString: 1, valueOf: 1 };
    assert.deepEqual(await send(w.db, plan, ops), { ok: false, reason: "batchShape" });
});

test("CC-15 an honest sale from a batch with no supplier, and an order stored without an adjustments field, pass the check", () => {
    const b = batch("B1", "P1", 6, 4);
    delete b.supplierId;
    const w = world(order([line("P1", 2, 10)]), [product("P1", 6)], [b]);
    const ops = JSON.parse(JSON.stringify(w.plan().ops));
    const o = ops.find((x) => x.entity === "order");
    delete o.before.adjustments;
    assert.equal(CC.completionDenied(ops, () => b), null);
    delete o.before;
    assert.equal(CC.completionDenied(ops, () => b), null, "a missing before reads as no history; the engine has already compared it");
});

test("CC-11 junk never throws", () => {
    for (const junk of [[], [{ kind: "mint" }], [{ entity: "order" }], [{ entity: "order", entityId: "x", after: null }], [{ entity: "order", entityId: "x", after: { orderId: "x", products: [{}] } }]])
        assert.equal(typeof CC.completionDenied(junk, () => undefined), "string", JSON.stringify(junk));
});
