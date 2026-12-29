"use strict";

// The person's local day must come from the local clock, not UTC: run in a zone where they differ (node --test gives each file its own
// process, so this reaches no other file).
process.env.TZ = "Asia/Kolkata";

// Atomic-ops AO3a: qml/helper/AdjustFlow.js (the pure half of wiring DataModel._tryAdjustOrder to AdjustPlan) and the new
// FailureCause.forAdjustOrder "role-not-allowed" text. Design: docs/superpowers/specs/2026-12-01-ao3-adjust-order-wire-design.md.
// The helpers run with their REAL text (testSupport/qmlHelpers.js). makeInput is fed by the REAL store lookups
// (InventoryStore.getById, StockBatchStore.forProduct, OrdersStore._normalizeOrder/computeOrderTotals, TransactionStore.buildSaleDocs
// and forOrder, extracted from the QML files and run in a vm), and its output goes through the REAL AdjustPlan.build and the REAL
// server (validateOperationRequest + applyOperation on the strict fake DB), so "what AO3b will hand the planner is accepted end to
// end" is proven, not assumed. tests/tst_AdjustFlow.qml carries the pure rows for CI's qmltestrunner.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const OL = require("../lib/operationLogic");
const { strictDb } = require("./testSupport/strictDb");
const { load, plain, extractFunction, HELPER_DIR } = require("./testSupport/qmlHelpers");

const AF = load("AdjustFlow.js");
const AJ = load("AdjustPlan.js");
const FC = load("FailureCause.js");
const Keys = load("OperationKeys.js");
const RF = load("RestockFlow.js");
const OM = load("OrderMath.js");

const T = "tenants/t1/";
const NOW = new Date("2026-06-20T10:00:00Z");
const DAY_OF_NOW = RF.localDate(NOW);
const KEY = "adjustOrder:1781000000000-abcdefabcdef";
const OID = "ORD-001";

// ---- the REAL store bodies -------------------------------------------------------------------------------------------------
const orders = {};
{
    const ctx = { InventoryStore: { getById: () => null }, Qt: { formatDate: () => "2026-06-18" }, Date };
    vm.createContext(ctx);
    for (const f of ["parseCurrency", "computeOrderTotals", "_normalizeOrder"]) vm.runInContext(extractFunction("model/OrdersStore.qml", f), ctx);
    orders.normalize = (raw) => plain(ctx._normalizeOrder(raw));
    orders.totals = (lines) => ctx.computeOrderTotals(lines);
}
function lookups(products, batches, entries) {
    const ctx = { products, batches, entries };
    vm.createContext(ctx);
    vm.runInContext(extractFunction("model/InventoryStore.qml", "getById"), ctx);
    ctx.invGetById = ctx.getById;
    vm.runInContext(extractFunction("model/StockBatchStore.qml", "forProduct"), ctx);
    vm.runInContext(extractFunction("model/TransactionStore.qml", "forOrder"), ctx);
    return { productOf: (id) => ctx.invGetById(id), batchesOf: (id) => ctx.forProduct(id), forOrder: (id) => ctx.forOrder(id) };
}
function saleRows(order, inventory) {
    const ctx = {
        entries: [], OrderMath: OM, OperationKeys: Keys, Date,
        OrdersStore: { getById: () => order }, InventoryStore: { getById: (id) => inventory.find((p) => p.productId === id) || null },
        Qt: { formatDate: () => "2026-06-18" }, _nextId: (k) => "tx-" + k + "-OLD", _push: (doc) => doc
    };
    vm.createContext(ctx);
    for (const f of ["_stampedCategoryFor", "buildSaleDocs"]) vm.runInContext(extractFunction("model/TransactionStore.qml", f), ctx);
    return plain(ctx.buildSaleDocs(order, 1, false));
}

// ---- the world: ORD-001 completed, Tomato (5 from B1+B2) and Onion (2 from B3); the stores hold arrays, as in the app ----------
function world() {
    const products = [
        { productId: "PRD-001", name: "Tomato", stock: 20, taxable: true, taxPercent: 5, category: "Veg", price: 9, sellingPrice: 20, minStock: 0, sku: "T" },
        { productId: "PRD-002", name: "Onion", stock: 9, taxable: false, taxPercent: 0, category: "Veg", price: 12, sellingPrice: 30, minStock: 0, sku: "O" },
        { productId: "PRD-003", name: "Rice", stock: 50, taxable: true, taxPercent: 12, category: "Grain", price: 2, sellingPrice: 5, minStock: 0, sku: "R" }];
    // store order is NOT oldest first: forProduct sorts by receivedDate
    const batches = [
        { batchId: "B2", productId: "PRD-001", supplierId: "S-2", qtyReceived: 10, qtyRemaining: 8, unitCost: 12, receivedDate: "2026-06-02T00:00:00.000Z", poId: "", note: "" },
        { batchId: "B1", productId: "PRD-001", supplierId: "S-1", qtyReceived: 7, qtyRemaining: 4, unitCost: 10, receivedDate: "2026-06-01T00:00:00.000Z", poId: "", note: "" },
        { batchId: "B3", productId: "PRD-002", supplierId: "S-1", qtyReceived: 7, qtyRemaining: 5, unitCost: 15, receivedDate: "2026-06-01T00:00:00.000Z", poId: "", note: "" },
        { batchId: "B4", productId: "PRD-003", supplierId: "S-3", qtyReceived: 60, qtyRemaining: 50, unitCost: 3, receivedDate: "2026-06-01T00:00:00.000Z", poId: "", note: "" }];
    const order = orders.normalize({ orderId: OID, customer: "Asha", status: "completed", date: "2026-06-18", orderChannel: "Online", staffId: "S-1",
        updatedAt: "2026-06-18T09:00:00.000Z", completionEpoch: 1, products: [
            { productId: "PRD-001", name: "Tomato", price: 20, quantity: 5, taxable: true, taxPercent: 5, discountType: "flat", discountValue: 0,
              consumption: [{ batchId: "B1", supplierId: "S-1", qtyConsumed: 3, unitCost: 10 }, { batchId: "B2", supplierId: "S-2", qtyConsumed: 2, unitCost: 12 }] },
            { productId: "PRD-002", name: "Onion", price: 30, quantity: 2, taxable: false, taxPercent: 0, discountType: "flat", discountValue: 10,
              consumption: [{ batchId: "B3", supplierId: "S-1", qtyConsumed: 2, unitCost: 15 }] }] });
    // another order's rows and a purchase row are in the store too: forOrder must leave them out
    const entries = saleRows(order, products).concat([
        { txId: "tx-s-OTHER", kind: "sale", orderId: "ORD-999", productId: "PRD-001", net: 99, tax: 1, quantity: 1, total: 99 },
        { txId: "tx-p-1", kind: "purchase", productId: "PRD-001", total: 50 }]);
    return { products, batches, order, entries };
}
const edit = (order, f) => { const ls = JSON.parse(JSON.stringify(order.products)); f(ls); return ls; };
function argsOf(w, newLines, over) {
    const L = lookups(w.products, w.batches, w.entries);
    return Object.assign({ key: KEY, order: w.order, newLines, reason: "customer changed mind", condition: "restock", note: "", actorUid: "u-1", now: NOW,
        ledger: L.forOrder(OID), ledgerComplete: true, stockComplete: true, productOf: L.productOf, batchesOf: L.batchesOf, computeTotals: orders.totals }, over || {});
}
function dbOf(w) {
    const docs = {};
    docs[T + "orders/" + OID] = JSON.parse(JSON.stringify(w.order));
    for (const p of w.products) docs[T + "inventory/" + p.productId] = JSON.parse(JSON.stringify(p));
    for (const b of w.batches) docs[T + "stock_batches/" + b.batchId] = JSON.parse(JSON.stringify(b));
    for (const t of w.entries) if (t.txId) docs[T + "transactions/" + t.txId] = JSON.parse(JSON.stringify(t));
    return strictDb(docs);
}
async function serverApply(db, p) {
    const v = OL.validateOperationRequest({ requestId: p.key, opType: p.opType, clientTimestamp: "CT", ops: p.ops });
    assert.equal(v.ok, true, "the server must accept the plan: " + JSON.stringify(v));
    return OL.applyOperation(db, { tenantId: "t1", actorUid: "u-actor", actorRole: "manager", requestId: v.requestId, opType: v.opType, ops: v.ops,
        clientTimestamp: v.clientTimestamp, serverTimestamp: { __transform: "serverTimestamp" }, now: NOW });
}

// ---------------------------------------------------------------------------- key, classify, ids

test("F-1 newKey is a valid adjust key, unique per tap, and not another operation's key", () => {
    const a = AF.newKey(1781000000000, () => 0.25), b = AF.newKey(1781000000000, () => 0.75);
    assert.equal(Keys.isAdjustOrderKey(a), true);
    assert.notEqual(a, b);
    assert.equal(Keys.isRestockKey(a) || Keys.isAddProductKey(a) || Keys.isCreateOrderKey(a), false);
    assert.equal(Keys.isAdjustOrderKey(AF.newKey(Date.now(), Math.random)), true);
    // review PR #233: a clock or random source that is not usable never throws mid-tap; the key is "" and the planner refuses bad-key
    for (const [t, r] of [[1781000000000, undefined], [1781000000000, null], [1781000000000, "x"], [NaN, Math.random], [Infinity, Math.random], ["1781000000000", Math.random], [undefined, Math.random]])
        assert.equal(AF.newKey(t, r), "", String(t) + " / " + String(r));
    const w = world();
    assert.equal(AJ.build(AF.makeInput(argsOf(w, w.order.products, { key: AF.newKey(NaN, Math.random) }))).reason, "bad-key");
});

test("F-2 classify is RestockFlow's: ok+queued, ok, pending, rejected, junk", () => {
    for (const r of [{ ok: true }, { ok: true, queued: true }, { ok: false, pending: true }, { ok: false }, null, undefined, 5, "x"]) assert.equal(AF.classify(r), RF.classify(r));
    assert.deepEqual([AF.classify({ ok: true }), AF.classify({ ok: true, queued: true }), AF.classify({ ok: false, pending: true }), AF.classify({ ok: false })],
                     ["applied", "queued", "queued", "rejected"]);
});

test("F-3 productIds: the order's lines then the edited lines, each once; empty, non-string and junk ids are skipped", () => {
    const o = { products: [{ productId: "A" }, { productId: "B" }, { name: "no id" }, { productId: "" }, null, { productId: 5 }] };
    assert.deepEqual(plain(AF.productIds(o, [{ productId: "B" }, { productId: "C" }, { productId: "A" }, "x"])), ["A", "B", "C"]);
    for (const [ord, nl] of [[null, null], [undefined, undefined], [{}, {}], [{ products: "x" }, "y"], [[], []]]) assert.deepEqual(plain(AF.productIds(ord, nl)), []);
    assert.deepEqual(plain(AF.productIds(null, [{ productId: "Z" }])), ["Z"], "a new product on the edited lines only still counts");
});

// ---------------------------------------------------------------------------- makeInput

test("F-4 makeInput: the four product fields only, batches oldest first (forProduct's order), the time, and the flags strictly true", () => {
    const w = world();
    const nl = edit(w.order, (l) => { l[0].quantity = 4; l.push({ productId: "PRD-003", name: "Rice", price: 5, quantity: 1, taxable: true, taxPercent: 12 }); });
    const inp = AF.makeInput(argsOf(w, nl));
    assert.deepEqual(plain(inp.inventory), {
        "PRD-001": { stock: 20, taxable: true, taxPercent: 5, category: "Veg" },
        "PRD-002": { stock: 9, taxable: false, taxPercent: 0, category: "Veg" },
        "PRD-003": { stock: 50, taxable: true, taxPercent: 12, category: "Grain" } });
    assert.deepEqual(plain(inp.batches["PRD-001"]).map((b) => b.batchId), ["B1", "B2"], "oldest first, as the FIFO walk needs");
    assert.deepEqual(plain(inp.batches["PRD-001"][0]), { batchId: "B1", supplierId: "S-1", qtyRemaining: 4, unitCost: 10 }, "only the four fields the planner reads");
    assert.equal(inp.now, NOW.toISOString());
    assert.equal(inp.date, DAY_OF_NOW);
    // 20:00 UTC is already the next day in Kolkata: the ledger rows carry the person's day, not UTC's
    const late = AF.makeInput(argsOf(w, nl, { now: new Date("2026-06-20T20:00:00Z") }));
    assert.equal(late.date, "2026-06-21");
    assert.equal(late.now, "2026-06-20T20:00:00.000Z");
    assert.equal(inp.order, w.order, "the base is passed as given (it is the compare-and-set before)");
    assert.equal(inp.key, KEY);
    assert.equal(inp.computeTotals, orders.totals);
    for (const [k, v] of [["ledgerComplete", true], ["stockComplete", true]]) assert.equal(inp[k], v);
    for (const junk of [1, "true", {}, undefined, null]) {
        const j = AF.makeInput(argsOf(w, nl, { ledgerComplete: junk, stockComplete: junk }));
        assert.equal(j.ledgerComplete, false, String(junk));
        assert.equal(j.stockComplete, false, String(junk));
    }
});

test("F-5 makeInput: a product the lookup does not return is ABSENT (deleted), never a zero-stock stub; taxable is coerced like the old path", () => {
    const w = world();
    w.products.splice(1, 1);                         // Onion deleted
    w.products[0].taxable = 1;                      // a legacy truthy value: the old path read !!invA.taxable
    w.products[0].category = undefined;
    const inp = AF.makeInput(argsOf(w, w.order.products));
    assert.equal(Object.prototype.hasOwnProperty.call(inp.inventory, "PRD-002"), false);
    assert.deepEqual(plain(inp.inventory["PRD-001"]), { stock: 20, taxable: true, taxPercent: 5, category: "" });
    assert.deepEqual(plain(inp.batches["PRD-002"]).map((b) => b.batchId), ["B3"], "the batches of a deleted product are still known");
});

test("F-6 makeInput copies: changing the input's lists afterwards does not reach the plan input, and the stores are never written", () => {
    const w = world();
    const before = JSON.stringify([w.products, w.batches, w.order, w.entries]);
    const inp = AF.makeInput(argsOf(w, w.order.products));
    inp.inventory["PRD-001"].stock = -1;
    inp.batches["PRD-001"][0].qtyRemaining = -1;
    assert.equal(JSON.stringify([w.products, w.batches, w.order, w.entries]), before);
});

test("F-7 makeInput never throws on junk; build() then refuses what is missing (bad-time, bad-key, bad-order, bad-inventory)", () => {
    for (const a of [undefined, null, 5, "x", [], {}]) {
        const inp = AF.makeInput(a);
        assert.equal(inp.inventory, undefined, "no lookups given: nothing to project, build() refuses (never an empty = all-deleted inventory)");
        assert.equal(AJ.build(inp).ok, false, String(a));
    }
    const w = world();
    assert.equal(AJ.build(AF.makeInput(argsOf(w, w.order.products, { now: new Date(NaN) }))).reason, "bad-time");
    assert.equal(AJ.build(AF.makeInput(argsOf(w, w.order.products, { now: "2026-06-20T10:00:00.000Z" }))).reason, "bad-time", "a string is not a Date");
    assert.equal(AJ.build(AF.makeInput(argsOf(w, w.order.products, { key: "restock:1781000000000-abcdefabcdef" }))).reason, "bad-key");
    // lookups that are not functions are a MISSING piece, not "every product is absent": build() refuses bad-inventory
    // (review PR #233: read as absent, a return-only edit was planned as "every product deleted", see F-17)
    const noLookups = AF.makeInput(argsOf(w, edit(w.order, (l) => { l[0].quantity = 6; }), { productOf: "x", batchesOf: null }));
    assert.equal(noLookups.inventory, undefined);
    assert.equal(noLookups.batches, undefined);
    assert.equal(AJ.build(noLookups).reason, "bad-inventory");
    const junkBatch = AF.makeInput(argsOf(w, edit(w.order, (l) => { l[0].quantity = 6; }), { batchesOf: () => [null] }));
    assert.equal(AJ.build(junkBatch).reason, "bad-inventory", "a junk batch reaches build() and is refused there");
});

// ---------------------------------------------------------------------------- makeInput -> REAL planner -> REAL server

test("E-1 return + exchange + price: makeInput -> build -> the real server accepts and applies it; stock and batches move as planned", async () => {
    const w = world();
    const nl = edit(w.order, (l) => { l[0].quantity = 3; l[1].price = 25; l.push({ productId: "PRD-003", name: "Rice", price: 5, quantity: 2, taxable: true, taxPercent: 12 }); });
    const p = plain(AJ.build(AF.makeInput(argsOf(w, nl))));
    assert.equal(p.ok, true, JSON.stringify(p));
    assert.equal(p.noop, undefined);
    const db = dbOf(w);
    const r = await serverApply(db, p);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(db.store[T + "inventory/PRD-001"].stock, 22, "2 Tomatoes back");
    assert.equal(db.store[T + "inventory/PRD-003"].stock, 48, "2 Rice taken");
    assert.equal(db.store[T + "stock_batches/B4"].qtyRemaining, 48);
    const back = plain(AJ.reflect(r.results));
    assert.equal(back.ok, true);
    assert.equal(back.order.adjustments.length, 1);
    assert.equal(back.order.adjustments[0].actorUid, "u-1");
});

test("E-2 a no-op edit plans nothing (C-AO-1): the caller sends no request", () => {
    const w = world();
    assert.deepEqual(plain(AJ.build(AF.makeInput(argsOf(w, w.order.products)))), { ok: true, noop: true });
});

test("E-3 the stores' flags gate the plan: a half-read ledger or stock store is refused with the text AO3b shows", () => {
    const w = world();
    const nl = edit(w.order, (l) => { l[0].quantity = 4; });
    const a = plain(AJ.build(AF.makeInput(argsOf(w, nl, { ledgerComplete: false }))));
    assert.equal(a.reason, "ledger-incomplete");
    assert.equal(AF.refusalText(a), AF.LEDGER_INCOMPLETE_TEXT);
    const b = plain(AJ.build(AF.makeInput(argsOf(w, nl, { stockComplete: false }))));
    assert.equal(b.reason, "stock-incomplete");
    assert.equal(AF.refusalText(b), AF.STOCK_INCOMPLETE_TEXT);
});

test("E-4 a deleted product's return is written off end to end, and doneText names it (Q-AJ-2)", async () => {
    const w = world();
    const kept = w.products.splice(1, 1)[0];        // Onion deleted locally ...
    const nl = edit(w.order, (l) => { l.splice(1, 1); });
    const p = plain(AJ.build(AF.makeInput(argsOf(w, nl))));
    assert.equal(p.ok, true, JSON.stringify(p));
    assert.deepEqual(p.notRestocked, ["Onion"]);
    assert.equal(p.ops.some((o) => o.entity === "inventory" && o.entityId === "PRD-002"), false, "no stock op for a product that is gone");
    w.products.push(kept);                          // ... the server still has the doc in this fixture: the plan must not touch it
    const r = await serverApply(dbOf(w), p);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(AF.doneText("applied", p.notRestocked), "Saved. Not put back in stock, because the product no longer exists: Onion");
});

test("E-5 adding units beyond stock is refused with the planner's own words, shown as they are", () => {
    const w = world();
    const p = plain(AJ.build(AF.makeInput(argsOf(w, edit(w.order, (l) => { l[1].quantity = 20; })))));
    assert.equal(p.reason, "out-of-stock");
    assert.equal(AF.refusalText(p), "Onion: not enough stock to add 18 more (only 9 available)");
});

test("E-6 opRecords of a real plan: every record once, so the parked check asks the outbox once per record", () => {
    const w = world();
    const p = plain(AJ.build(AF.makeInput(argsOf(w, edit(w.order, (l) => { l[0].quantity = 7; })))));
    assert.equal(p.ok, true);
    const recs = plain(AF.opRecords(p.ops));
    const keys = recs.map((r) => r.entity + "/" + r.entityId);
    assert.equal(new Set(keys).size, keys.length);
    for (const want of ["order/" + OID, "inventory/PRD-001", "stock_batch/B1"]) assert.ok(keys.includes(want), want);
    // records the plan CREATES (ledger rows, repair batches) carry this edit's nonce and cannot be parked: not listed
    assert.equal(keys.some((k) => k.startsWith("transaction/")), false);
    assert.ok(p.ops.some((o) => o.entity === "transaction" && o.action === "create"), "the plan does create a ledger row");
});

test("E-7 MONKEY: 300 random edits through the REAL lookups: makeInput never throws; every plan is a refusal with a text, a no-op, or accepted by the real server", async () => {
    let seed = 20261201;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const pick = (n) => Math.floor(rnd() * n);
    const seen = { ok: 0, noop: 0, refused: 0 };
    for (let i = 0; i < 300; i++) {
        const w = world();
        w.products[0].stock = pick(8);
        w.products[1].stock = pick(8);
        if (rnd() < 0.15) w.products.splice(2, 1);
        if (rnd() < 0.1) w.products.splice(1, 1);
        if (rnd() < 0.15) w.batches.splice(2, 1);
        const nl = edit(w.order, (l) => {
            if (rnd() < 0.7) l[0].quantity = pick(9);
            if (rnd() < 0.5) l[1].quantity = pick(7);
            if (rnd() < 0.3) l[0].price = Math.round(rnd() * 5000) / 100;
            if (rnd() < 0.3) { l[1].discountType = rnd() < 0.5 ? "flat" : "percent"; l[1].discountValue = Math.round(rnd() * 2000) / 100; }
            if (rnd() < 0.3) l.push({ productId: "PRD-003", name: "Rice", price: 1 + pick(60), quantity: 1 + pick(4), taxable: true, taxPercent: 12 });
            if (rnd() < 0.05) l[0].quantity = -1;
        });
        const over = { condition: ["", "restock", "damaged"][pick(3)], ledgerComplete: rnd() > 0.05, stockComplete: rnd() > 0.05, note: rnd() < 0.05 ? "x".repeat(600) : "n" };
        const p = plain(AJ.build(AF.makeInput(argsOf(w, nl, over))));
        if (!p.ok) {
            seen.refused++;
            const text = AF.refusalText(p, nl.map((l) => l.name));
            assert.ok(typeof text === "string" && text.length > 0, JSON.stringify(p));
            continue;
        }
        if (p.noop) { seen.noop++; continue; }
        const r = await serverApply(dbOf(w), p);
        assert.equal(r.ok, true, "case " + i + ": " + JSON.stringify(r));
        assert.equal(AJ.reflect(r.results).ok, true, "case " + i);
        seen.ok++;
    }
    assert.ok(seen.ok > 50 && seen.refused > 10 && seen.noop > 0, JSON.stringify(seen));
});

// ---------------------------------------------------------------------------- guards, texts, re-read

test("F-8 guardText: a live or queued edit of the order wins over a syncing completion; nothing busy is ''", () => {
    assert.equal(AF.guardText({ liveBusy: true }), AF.BUSY_TEXT);
    assert.equal(AF.guardText({ adjustQueued: true, completionQueued: true }), AF.BUSY_TEXT);
    assert.equal(AF.guardText({ completionQueued: true }), AF.COMPLETING_TEXT);
    for (const f of [{}, null, undefined, 5, { liveBusy: 1, adjustQueued: "true", completionQueued: {} }]) assert.equal(AF.guardText(f), "", JSON.stringify(f));
});

test("F-9 opRecords: each entity/id once in op order; junk ops skipped; junk input gives []", () => {
    const ops = [{ entity: "stock_batch", entityId: "B1" }, { entity: "inventory", entityId: "P" }, { entity: "stock_batch", entityId: "B1" }, null,
                 { entity: "order", entityId: 5 }, { entityId: "x" }, { entity: "order", entityId: "O" }];
    assert.deepEqual(plain(AF.opRecords(ops)), [{ entity: "stock_batch", entityId: "B1" }, { entity: "inventory", entityId: "P" }, { entity: "order", entityId: "O" }]);
    for (const j of [null, undefined, "x", {}, 5]) assert.deepEqual(plain(AF.opRecords(j)), []);
    // a create with no before is a new record (skipped); an UPDATE, a delta, and a create that names a before are kept
    const mixed = [{ kind: "mutation", entity: "transaction", entityId: "T1", action: "create", before: null }, { kind: "mutation", entity: "stock_batch", entityId: "R1", action: "create" },
                   { kind: "mutation", entity: "order", entityId: "O", action: "update", before: { a: 1 } }, { kind: "delta", entity: "inventory", entityId: "P" },
                   { kind: "mutation", entity: "order", entityId: "O2", action: "create", before: { a: 1 } }];
    assert.deepEqual(plain(AF.opRecords(mixed)), [{ entity: "order", entityId: "O" }, { entity: "inventory", entityId: "P" }, { entity: "order", entityId: "O2" }]);
});

test("F-10 refusalText: one text per planner reason; a person-fixable one never asks for a report, an app one always does", () => {
    assert.equal(AF.refusalText({ reason: "not-completed" }), "Only completed orders can be adjusted");
    assert.match(AF.refusalText({ reason: "bad-text" }), /reason, the note or who is making this edit.*sign in again.*Please report this$/);
    assert.match(AF.refusalText({ reason: "reserved-text" }), /\{\{ or \}\}/);
    assert.match(AF.refusalText({ reason: "too-large" }), /Nothing was saved/);
    // KNOWN-ISSUES 242 (owner: drop the numbers): the too-big text never carries the planner's counts.
    const big = AF.refusalText({ reason: "too-many-ops", errors: ["... Edit fewer lines at a time (501 writes, limit 500)"] });
    assert.match(big, /too many lines to save in one step\. Nothing was saved\. Edit fewer lines at a time$/);
    assert.doesNotMatch(big, /\d|limit|writes|changes, /);
    assert.equal(AF.refusalText({ reason: "too-many-ops" }), big, "same words with or without errors");
    for (const r of ["text-too-long", "product-gone", "out-of-stock"]) {
        assert.equal(AF.refusalText({ reason: r, errors: ["A", "", 5, "B"] }), "A\nB", r);
        assert.match(AF.refusalText({ reason: r }), /Please report this$/, r + " with no errors falls back to the report text");
    }
    assert.equal(AF.refusalText({ reason: "bad-lines", index: 1 }, ["Tomato", "Onion"]),
                 "Line 2 (Onion): the quantity must be a whole number of 0 or more, the price at most 1000000000 and the discount a valid amount");
    assert.match(AF.refusalText({ reason: "bad-lines", index: 3 }, ["A"]), /^Line 4: /);
    for (const idx of [-1, undefined, null, "0", NaN]) assert.match(AF.refusalText({ reason: "bad-lines", index: idx }), /could not be read/, String(idx));
    for (const r of ["bad-key", "bad-order", "bad-time", "bad-condition", "bad-inventory", "weird", undefined])
        assert.match(AF.refusalText({ reason: r }), /^Could not save the order edit \(.*\)\. Please report this$/, String(r));
    for (const j of [null, undefined, 5]) assert.match(AF.refusalText(j), /Please report this$/);
});

test("F-11 drift: every reason AdjustPlan.build can give has a text; the ones a person can fix never say 'report this'", () => {
    const src = fs.readFileSync(path.join(HELPER_DIR, "AdjustPlan.js"), "utf8");
    const reasons = new Set();
    for (const m of src.matchAll(/_refuse\("([a-z-]+)"/g)) reasons.add(m[1]);
    for (const m of src.matchAll(/\? "([a-z-]+)" : "([a-z-]+)"/g)) { reasons.add(m[1]); reasons.add(m[2]); }
    for (const r of ["product-gone", "out-of-stock", "stock-incomplete", "ledger-incomplete", "too-many-ops"]) assert.ok(reasons.has(r), "the scan must see " + r);
    // bad-text is both: a person can sign in again, but a non-string reason or note is the app's (review leftover), so it ends with the report line too
    const appBugs = new Set(["bad-key", "bad-order", "bad-time", "bad-condition", "bad-inventory", "bad-text"]);
    for (const r of reasons) {
        const text = AF.refusalText({ reason: r, errors: ["E"], index: 0 }, ["N"]);
        assert.ok(text.length > 0, r);
        if (appBugs.has(r)) assert.match(text, /Please report this$/, r);
        else if (r !== "too-large") assert.doesNotMatch(text, /report this/, r);
    }
});

test("F-12 productAt: the inventory op the rejection's opIndex points at, else ''", () => {
    const ops = [{ entity: "stock_batch", entityId: "B1" }, { entity: "inventory", entityId: "PRD-001" }];
    assert.equal(AF.productAt({ opIndex: 1 }, ops), "PRD-001");
    assert.equal(AF.productAt({ opIndex: 0 }, ops), "");
    for (const [rej, o] of [[{ opIndex: 9 }, ops], [{ opIndex: "1" }, ops], [{}, ops], [null, ops], [{ opIndex: 1 }, null]]) assert.equal(AF.productAt(rej, o), "");
});

test("F-13 failureText / deferredFailureText: discard, role (C-AO-4), conflict, stock with a name, junk", () => {
    assert.equal(AF.failureText({ discarded: true }), AF.DISCARDED_TEXT);
    assert.equal(AF.deferredFailureText({ discarded: true }), "", "a discard on purpose is not announced");
    assert.equal(AF.failureText({ error: "conflict" }), FC.forAdjustOrder({ error: "conflict" }, "").text);
    assert.equal(AF.failureText({ error: "insufficient-quantity" }, "Tomato").indexOf("Tomato: stock ran out"), 0);
    const role = AF.failureText({ error: "role-not-allowed" });
    assert.match(role, /no longer allows editing completed orders/);
    assert.doesNotMatch(role, /Nothing was saved/, "a resend of an edit that landed answers 403 too: never claim nothing was saved");
    assert.equal(AF.deferredFailureText({ error: "conflict" }), "A queued order edit was not saved. " + FC.forAdjustOrder({ error: "conflict" }, "").text);
    for (const j of [null, undefined, 5, {}]) assert.ok(AF.failureText(j).length > 0);
    // review PR #233: the membership and role gates run BEFORE the replay check, so a queued edit that already landed gets them on
    // its resend: the deferred toast must never say it "was not saved" for them (it said so, one sentence before "check it")
    for (const code of ["role-not-allowed", "no-tenant-context"]) {
        const t = AF.deferredFailureText({ error: code }, "");
        assert.equal(t.indexOf("A queued order edit could not be confirmed. "), 0, code);
        assert.doesNotMatch(t, /not saved|Nothing was saved/, code);
        assert.equal(t, "A queued order edit could not be confirmed. " + AF.failureText({ error: code }, ""), code);
    }
    // everything else a deferred rejection can be keeps the old, true claim: the server wrote nothing
    for (const code of ["conflict", "not-found", "insufficient-quantity", "operation-too-large", "request-id-in-use", "invalid-adjustment", "weird"])
        assert.equal(AF.deferredFailureText({ error: code }, "").indexOf("A queued order edit was not saved. "), 0, code);
    // a prototype name is not a gate code
    for (const code of ["constructor", "hasOwnProperty", "__proto__", "toString"])
        assert.equal(AF.deferredFailureText({ error: code }, "").indexOf("A queued order edit was not saved. "), 0, code);
});

test("F-14 FailureCause.forAdjustOrder role-not-allowed has its own kind; the other op types keep their old answer (regression)", () => {
    assert.equal(FC.forAdjustOrder({ error: "role-not-allowed" }, "").kind, "role");
    for (const f of ["forRejection", "forRestock", "forAddProduct", "forCreateOrder"]) assert.equal(FC[f]({ error: "role-not-allowed" }, "").kind, "unknown", f);
    // no-tenant-context (review leftover): adjust shows the shared access text; the membership gate also runs before the replay check
    const acc = FC.forAdjustOrder({ error: "no-tenant-context" }, "");
    assert.equal(acc.kind, "access");
    assert.equal(acc.text, FC.forAccess().text);
    assert.doesNotMatch(acc.text, /not saved|Nothing was saved/);
    for (const f of ["forRejection", "forRestock", "forAddProduct", "forCreateOrder"]) assert.equal(FC[f]({ error: "no-tenant-context" }, "").kind, "unknown", f);
    assert.equal(AF.deferredFailureText({ error: "no-tenant-context" }, ""), "A queued order edit could not be confirmed. " + FC.forAccess().text);
});

test("F-15 rereadScope: what each outcome makes stale", () => {
    const all = { orders: true, inventory: true, batches: true, ledger: true };
    const none = { orders: false, inventory: false, batches: false, ledger: false };
    assert.deepEqual(plain(AF.rereadScope("replayed")), all);
    assert.deepEqual(plain(AF.rereadScope("unconfirmed")), all);
    assert.deepEqual(plain(AF.rereadScope({ error: "role-not-allowed" })), all);
    assert.deepEqual(plain(AF.rereadScope({ error: "conflict" })), { orders: true, inventory: false, batches: false, ledger: false });
    assert.deepEqual(plain(AF.rereadScope({ error: "not-found" })), { orders: true, inventory: true, batches: true, ledger: false });
    assert.deepEqual(plain(AF.rereadScope({ error: "insufficient-quantity" })), { orders: false, inventory: true, batches: true, ledger: false });
    for (const o of ["applied", "queued", { error: "conflict", discarded: true }, { error: "invalid-adjustment" }, {}, null, undefined, 5])
        assert.deepEqual(plain(AF.rereadScope(o)), none, JSON.stringify(o));
});

test("F-16 doneText: queued, unconfirmed, replayed; applied names each written-off product once; nothing else says anything", () => {
    assert.equal(AF.doneText("queued"), AF.QUEUED_TEXT);
    assert.equal(AF.doneText("unconfirmed"), AF.UNCONFIRMED_TEXT);
    assert.equal(AF.doneText("replayed"), AF.REPLAYED_TEXT);
    assert.equal(AF.doneText("applied", []), "");
    assert.equal(AF.doneText("applied"), "");
    assert.equal(AF.doneText("applied", ["Onion", "Onion", "", null]), "Saved. Not put back in stock, because the product no longer exists: Onion, a deleted product");
    for (const s of ["rejected", "", undefined, 5]) assert.equal(AF.doneText(s, ["Onion"]), "", String(s));
    assert.match(AF.UNCONFIRMED_TEXT, /check it before editing again/, "never a plain retry: a new tap is a second adjustment");
});

test("F-17 (review PR #233) a store lookup that is missing is refused, never planned as 'every product deleted' (return path, add path, monkey)", async () => {
    const w = world();
    const ret = edit(w.order, (l) => { l[0].quantity = 3; });                       // 2 Tomatoes come back
    const add = edit(w.order, (l) => { l[0].quantity = 6; });                       // 1 more Tomato leaves
    const noop = w.order.products;
    const variants = [{ productOf: undefined }, { batchesOf: undefined }, { productOf: undefined, batchesOf: undefined },
                      { productOf: "x" }, { batchesOf: 5 }, { productOf: null, batchesOf: null }];
    for (const lines of [ret, add, noop])
        for (const v of variants) {
            const inp = AF.makeInput(argsOf(w, lines, v));
            assert.equal(inp.inventory, undefined, JSON.stringify(Object.keys(v)));
            assert.equal(inp.batches, undefined);
            const p = plain(AJ.build(inp));
            assert.equal(p.ok, false, "never a plan: " + JSON.stringify(p));
            assert.equal(p.reason, "bad-inventory");
            assert.match(AF.refusalText(p), /Please report this$/, "an app problem, not something the person can fix");
        }
    // the control: the same return edit with the real lookups is a plan that PUTS THE UNITS BACK (a batch and the stock move)
    const good = plain(AJ.build(AF.makeInput(argsOf(w, ret))));
    assert.equal(good.ok, true);
    assert.deepEqual(good.notRestocked, []);
    assert.ok(good.ops.some((o) => o.entity === "inventory" && o.entityId === "PRD-001"), "the stock op that the broken input used to lose");
    // monkey: 60 random edits x every broken variant never give a plan
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let i = 0; i < 60; i++) {
        const ww = world();
        const nl = edit(ww.order, (l) => { l[0].quantity = Math.floor(rnd() * 9); l[1].quantity = Math.floor(rnd() * 7); });
        const v = variants[Math.floor(rnd() * variants.length)];
        assert.equal(AJ.build(AF.makeInput(argsOf(ww, nl, v))).ok, false, "case " + i);
    }
});

test("F-18 (review leftover) the fixed texts: all set, all different, the offline one asks for a connection, and only the ones that can say it say 'nothing was saved'", () => {
    const names = ["OFFLINE_TEXT", "QUEUED_TEXT", "UNCONFIRMED_TEXT", "REPLAYED_TEXT", "DISCARDED_TEXT", "BUSY_TEXT", "COMPLETING_TEXT", "PARKED_TEXT",
                   "STOCK_INCOMPLETE_TEXT", "LEDGER_INCOMPLETE_TEXT", "NOT_COMPLETED_TEXT"];
    const seen = new Set();
    for (const n of names) {
        assert.equal(typeof AF[n], "string", n);
        assert.ok(AF[n].length > 10, n);
        assert.ok(!seen.has(AF[n]), "duplicate text " + n);
        seen.add(AF[n]);
    }
    assert.match(AF.OFFLINE_TEXT, /needs an internet connection/);
    // an edit that may have landed, or is queued, or was answered from an older copy never claims that nothing was saved
    for (const n of ["QUEUED_TEXT", "UNCONFIRMED_TEXT", "REPLAYED_TEXT"]) assert.doesNotMatch(AF[n], /nothing was saved/i, n);
    assert.match(AF.UNCONFIRMED_TEXT, /may have saved/);
    // a guard that stops BEFORE anything is sent says so, or tells the person what to do first
    assert.match(AF.PARKED_TEXT, /Nothing was saved$/);
    assert.match(AF.DISCARDED_TEXT, /nothing was saved$/);
});
