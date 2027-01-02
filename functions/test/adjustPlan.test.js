"use strict";

// Atomic-ops AO2: qml/helper/AdjustPlan.js, the adjust-order ids in OperationKeys.js, FailureCause.forAdjustOrder and the
// DescribeItem label (design 2026-12-01-ao2-adjust-order-client-plan-design.md; server contract: AO1 design D-AO-1..10).
// The QML helpers run here with their REAL text (testSupport/qmlHelpers.js). The order doc and the original sale rows come from
// the REAL OrdersStore `_normalizeOrder` + `computeOrderTotals` and the REAL TransactionStore `buildSaleDocs` bodies (extracted from
// the QML files and run in a vm), the return / price_adjust rows are checked key for key and value for value against the REAL
// `recordReturn` / `recordPriceAdjust` bodies (so the planner's own builders cannot drift from the ones DataModel uses today), and
// every plan goes through the REAL server code (validateOperationRequest + applyOperation on the strict fake DB), so "the
// client plans what the server accepts" is proven, not assumed. tests/tst_AdjustPlan.qml carries the unit cases for CI's qmltestrunner.

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const OL = require("../lib/operationLogic");
const { strictDb } = require("./testSupport/strictDb");
const { load, plain, extractFunction } = require("./testSupport/qmlHelpers");

const Keys = load("OperationKeys.js");
const AJ = load("AdjustPlan.js");
const FC = load("FailureCause.js");
const DI = load("DescribeItem.js");
const OM = load("OrderMath.js");

const T = "tenants/t1/";
const NOW = new Date("2026-06-20T10:00:00Z");
const ISO = "2026-06-20T10:00:00.000Z";
const DAY = "2026-06-20";
const NONCE = "1781000000000-abcdefabcdef";
const KEY = "adjustOrder:" + NONCE;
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
    for (const f of ["_stampedCategoryFor", "recordReturn", "recordPriceAdjust", "buildSaleDocs", "firstSaleEvent", "totalsForOrder"])
        vm.runInContext(extractFunction("model/TransactionStore.qml", f), ctx);
    return ctx;
};

// ---- the world: ORD-001 completed, two products, three batches, original sale rows from the real builder ----------------------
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
const line = (over) => Object.assign({ productId: "PRD-001", name: "Tomato", price: 20, quantity: 5, taxable: true, taxPercent: 5, discountType: "flat", discountValue: 0 }, over || {});
function world(over) {
    const o = Object.assign({}, over || {});
    const lines = o.lines || [
        line({ consumption: [{ batchId: "B1", supplierId: "S-1", qtyConsumed: 3, unitCost: 10 }, { batchId: "B2", supplierId: "S-2", qtyConsumed: 2, unitCost: 12 }] }),
        line({ productId: "PRD-002", name: "Onion", price: 30, quantity: 2, taxable: false, taxPercent: 0, discountValue: 10,
               consumption: [{ batchId: "B3", supplierId: "S-1", qtyConsumed: 2, unitCost: 15 }] })];
    const order = store.normalize(Object.assign({ orderId: OID, customer: "Asha", status: "completed", date: "2026-06-18", orderChannel: "Online", staffId: "S-1",
        updatedAt: "2026-06-18T09:00:00.000Z", completionEpoch: 1, products: lines.map((l) => Object.assign({}, l)) }, o.order || {}));
    const inventory = o.inventory || inv0();
    const ledger = o.noLedger ? [] : plain(txCtx([], order, inventory).buildSaleDocs(order, 1, false)).map((t) => Object.assign(t, { timestamp: "2026-06-18T09:00:00.000Z" }));
    return { order, ledger, inventory, batches: o.batches || bat0() };
}
function inputOf(w, newLines, over) {
    return Object.assign({ key: KEY, order: w.order, newLines, reason: "customer changed mind", condition: "restock", note: "", actorUid: "u-1", now: ISO, date: DAY,
        ledger: w.ledger, ledgerComplete: true, stockComplete: true, inventory: w.inventory, batches: w.batches, computeTotals: store.totals }, over || {});
}
const edit = (w, f) => { const ls = JSON.parse(JSON.stringify(w.order.products)); f(ls); return ls; };
const plan = (w, newLines, over) => plain(AJ.build(inputOf(w, newLines, over)));

function dbOf(w) {
    const docs = {};
    docs[T + "orders/" + w.order.orderId] = JSON.parse(JSON.stringify(w.order));
    for (const id of Object.keys(w.inventory)) docs[T + "inventory/" + id] = JSON.parse(JSON.stringify(w.inventory[id]));
    for (const pid of Object.keys(w.batches)) for (const b of w.batches[pid]) docs[T + "stock_batches/" + b.batchId] = Object.assign({ batchId: b.batchId, productId: pid, qtyReceived: 100 }, b);
    for (const t of w.ledger) docs[T + "transactions/" + t.txId] = JSON.parse(JSON.stringify(t));
    return strictDb(docs);
}
async function apply(db, p, extra) {
    const v = OL.validateOperationRequest({ requestId: p.key, opType: p.opType, clientTimestamp: "CT", ops: p.ops });
    assert.equal(v.ok, true, "the server must accept the plan: " + JSON.stringify(v));
    return OL.applyOperation(db, Object.assign({ tenantId: "t1", actorUid: "u-actor", actorRole: "owner", requestId: v.requestId, opType: v.opType, ops: v.ops,
        clientTimestamp: v.clientTimestamp, serverTimestamp: { __transform: "serverTimestamp" }, now: NOW }, extra || {}));
}
const money = (x) => Math.round(x * 100) / 100;

// ---------------------------------------------------------------------------- keys and ids

test("K-1 adjustOrderNonce is the restock nonce; the key accepts a plain token only; every other key is not an adjust key", () => {
    assert.equal(Keys.adjustOrderNonce(1781000000000, () => 0.5), Keys.restockNonce(1781000000000, () => 0.5));
    assert.equal(Keys.adjustOrderKey(NONCE), KEY);
    for (const bad of ["", "a/b", "a~b", "a b", "x".repeat(101), null, undefined, 5, {}, "é"]) assert.equal(Keys.adjustOrderKey(bad), "", String(bad));
    assert.equal(Keys.isAdjustOrderKey(KEY), true);
    for (const bad of ["", "adjustOrder:", "adjustOrder:a/b", "restock:" + NONCE, "addProduct:" + NONCE, "createOrder:" + NONCE, "completeOrder:ORD-001:1", "AdjustOrder:" + NONCE, null, 5])
        assert.equal(Keys.isAdjustOrderKey(bad), false, String(bad));
    assert.equal(Keys.isCreateOrderKey(KEY), false);
    assert.equal(Keys.isRestockKey(KEY), false);
});

test("K-2 adjustTxId and adjustRepairBatchId: carry the nonce, never collide with the other id families, and are empty for junk", () => {
    assert.equal(Keys.adjustTxId(NONCE, "r", 0), "tx-r-adj-" + NONCE + "-0");
    assert.equal(Keys.adjustTxId(NONCE, "s", 2), "tx-s-adj-" + NONCE + "-2");
    assert.equal(Keys.adjustTxId(NONCE, "pa", 1), "tx-pa-adj-" + NONCE + "-1");
    assert.equal(Keys.adjustRepairBatchId(NONCE, 3), "BAT-RPR-ADJ-" + NONCE + "-3");
    for (const [n, t, i] of [["", "r", 0], ["a/b", "r", 0], [NONCE, "x", 0], [NONCE, "r", -1], [NONCE, "r", 1.5], [NONCE, "r", NaN], [NONCE, "r", "0"], [null, "r", 0]])
        assert.equal(Keys.adjustTxId(n, t, i), "", JSON.stringify([n, t, i]));
    for (const [n, i] of [["", 0], ["a b", 0], [NONCE, -1], [NONCE, 0.5], [NONCE, Infinity]]) assert.equal(Keys.adjustRepairBatchId(n, i), "", JSON.stringify([n, i]));
    // other families: completion ids have a number after the order id, old random ids a number after the tag
    assert.doesNotMatch(Keys.adjustTxId(NONCE, "s", 0), /^tx-s-ORD-/);
    assert.equal(Keys.adjustTxId(NONCE, "s", 0).startsWith("tx-s-" + OID + "-"), false);
    assert.doesNotMatch(Keys.adjustTxId(NONCE, "r", 0), /^tx-r-\d/);
    assert.notEqual(Keys.adjustRepairBatchId(NONCE, 0), Keys.repairBatchId(OID, 1, 0));
});

test("K-3 the other keys are unchanged (regression)", () => {
    assert.equal(Keys.restockKey(NONCE), "restock:" + NONCE);
    assert.equal(Keys.addProductKey(NONCE), "addProduct:" + NONCE);
    assert.equal(Keys.createOrderKey(NONCE), "createOrder:" + NONCE);
    assert.equal(Keys.completeOrderKey(OID, 2), "completeOrder:ORD-001:2");
});

test("K-4 a generated adjust key passes the server's request-id rule for opType adjustOrder, and a restock key does not", () => {
    const w = world();
    const p = plan(w, edit(w, (l) => { l[0].quantity = 4; }));
    const k = Keys.adjustOrderKey(Keys.adjustOrderNonce(Date.now(), Math.random));
    const body = (id) => ({ requestId: id, opType: "adjustOrder", clientTimestamp: "c", ops: p.ops });
    assert.equal(OL.validateOperationRequest(body(k)).ok, true);
    assert.equal(OL.validateOperationRequest(body("restock:" + NONCE)).ok, false);
});

// ---------------------------------------------------------------------------- the happy paths, each through the real server

test("B-1 return 2 of 5 (restock): the NEWEST consumed batch gets the units, stock +2 as a sales_return, one return row, order stays completed", async () => {
    const w = world();
    const p = plan(w, edit(w, (l) => { l[0].quantity = 3; }));
    assert.equal(p.ok, true);
    assert.equal(p.opType, "adjustOrder");
    assert.deepEqual(p.ops.filter((o) => o.entity === "stock_batch").map((o) => [o.entityId, o.deltas]), [["B2", { qtyRemaining: 2 }]]);
    const inv = p.ops.filter((o) => o.entity === "inventory");
    assert.equal(inv.length, 1);
    assert.deepEqual([inv[0].entityId, inv[0].deltas, inv[0].floors, inv[0].clamps, inv[0].movements],
        ["PRD-001", { stock: 2 }, {}, {}, [{ kind: "sales_return", qty: 2, reason: "Return - order ORD-001" }]]);
    assert.equal(p.txDocs.length, 1);
    const r = p.txDocs[0];
    assert.deepEqual([r.kind, r.quantity, r.total, r.reason, r.condition, r.txId], ["return", -2, -40, "customer changed mind", "restock", "tx-r-adj-" + NONCE + "-0"]);
    assert.deepEqual(r.consumption, [{ batchId: "B2", supplierId: "S-2", qtyConsumed: -2, unitCost: 12 }]);
    // refund = original sale (net 100 + tax 5) / 5 units * 2 = 42
    assert.equal(p.refundAmount, 42);
    const db = dbOf(w);
    const res = await apply(db, p);
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(db.store[T + "stock_batches/B2"].qtyRemaining, 10);
    assert.equal(db.store[T + "inventory/PRD-001"].stock, 22);
    const o = db.store[T + "orders/ORD-001"];
    assert.equal(o.status, "completed");
    assert.equal(o.adjustments.length, 1);
    assert.deepEqual([o.items, o.products[0].quantity], [5, 3]);
    assert.deepEqual(o.products[0].consumption, [{ batchId: "B1", supplierId: "S-1", qtyConsumed: 3, unitCost: 10 }]);
});

test("B-2 the order total equals the ledger total by construction (the number the server cannot check, G12)", async () => {
    const w = world();
    const p = plan(w, edit(w, (l) => { l[0].quantity = 3; l[1].price = 25; }));
    const all = p.txDocs.concat(w.ledger);
    const led = AJ.totalsFromEntries(all, OID);
    assert.deepEqual([p.orderAfter.tax, p.orderAfter.total], [led.tax, led.total]);
    // and it is the same number the REAL TransactionStore.totalsForOrder gives over the same rows
    const real = plain(txCtx(all, w.order, w.inventory).totalsForOrder(OID));
    assert.deepEqual([p.orderAfter.tax, p.orderAfter.total], [real.tax, real.total]);
    assert.equal(p.legacyTotals, false);
    assert.equal((await apply(dbOf(w), p)).ok, true);
});

test("B-3 a return spanning two batches restores each (newest first); two lineage entries on ONE batch merge into one delta", async () => {
    const w = world();
    const p = plan(w, edit(w, (l) => { l[0].quantity = 1; }));
    assert.deepEqual(p.ops.filter((o) => o.entity === "stock_batch").map((o) => [o.entityId, o.deltas.qtyRemaining]), [["B2", 2], ["B1", 2]]);
    assert.deepEqual(p.txDocs[0].consumption.map((c) => [c.batchId, c.qtyConsumed]), [["B2", -2], ["B1", -2]]);
    const w2 = world({ lines: [line({ consumption: [{ batchId: "B1", supplierId: "S-1", qtyConsumed: 2, unitCost: 10 }, { batchId: "B1", supplierId: "S-1", qtyConsumed: 3, unitCost: 10 }] })] });
    const p2 = plan(w2, edit(w2, (l) => { l[0].quantity = 1; }));
    assert.deepEqual(p2.ops.filter((o) => o.entity === "stock_batch").map((o) => [o.entityId, o.deltas.qtyRemaining]), [["B1", 4]]);
    assert.equal((await apply(dbOf(w2), p2)).ok, true);
});

test("B-4 DAMAGED return (C-AO-5, AO2b): no batch op; ONE stock delta per product, net 0, naming the pair sales_return +N and write_off -N; the server accepts it and the stock does not move", async () => {
    const w = world();
    const p = plan(w, edit(w, (l) => { l[0].quantity = 3; }), { condition: "damaged" });
    assert.equal(p.ok, true);
    assert.equal(p.ops.filter((o) => o.entity === "stock_batch").length, 0);
    const inv = p.ops.filter((o) => o.entity === "inventory");
    assert.equal(inv.length, 1);
    assert.deepEqual([inv[0].kind, inv[0].entityId, inv[0].deltas, inv[0].floors, inv[0].clamps, inv[0].movements],
        ["delta", "PRD-001", { stock: 0 }, {}, {}, [{ kind: "sales_return", qty: 2, reason: "Return - order ORD-001" },
                                                      { kind: "write_off", qty: -2, reason: "Returned damaged - order ORD-001" }]]);
    assert.deepEqual(p.predicted.stock, { "PRD-001": 20 });
    assert.equal(p.txDocs[0].condition, "damaged");
    assert.deepEqual(p.txDocs[0].consumption, [{ batchId: "B2", supplierId: "S-2", qtyConsumed: -2, unitCost: 12 }]);
    assert.equal(p.refundAmount, 42);
    const db = dbOf(w);
    assert.equal((await apply(db, p)).ok, true);
    assert.equal(db.store[T + "inventory/PRD-001"].stock, 20);
    assert.equal(db.store[T + "stock_batches/B1"].qtyRemaining, 4);          // no batch credit: a damaged unit is not sellable
    assert.equal(db.store[T + "stock_batches/B2"].qtyRemaining, 8);
});

test("B-4b a damaged return of TWO products and a good added unit in one edit: one pair per damaged product, the added unit its own sale delta, one operation the server accepts", async () => {
    const w = world();
    const p = plan(w, edit(w, (l) => { l[0].quantity = 4; l[1].quantity = 1; l.push(line({ productId: "PRD-003", name: "Rice", price: 4, quantity: 2, taxable: true, taxPercent: 12 })); }), { condition: "damaged" });
    assert.equal(p.ok, true);
    const inv = p.ops.filter((o) => o.entity === "inventory");
    assert.deepEqual(inv.map((o) => [o.entityId, o.deltas.stock, o.movements.map((m) => m.kind + ":" + m.qty)]),
        [["PRD-001", 0, ["sales_return:1", "write_off:-1"]], ["PRD-002", 0, ["sales_return:1", "write_off:-1"]], ["PRD-003", -2, ["sale:-2"]]]);
    assert.deepEqual(inv[2].floors, { stock: 0 });
    assert.equal(p.ops.filter((o) => o.entity === "stock_batch" && o.kind === "delta" && o.deltas.qtyRemaining > 0).length, 0);
    const db = dbOf(w);
    assert.equal((await apply(db, p)).ok, true);
    assert.deepEqual([db.store[T + "inventory/PRD-001"].stock, db.store[T + "inventory/PRD-002"].stock, db.store[T + "inventory/PRD-003"].stock], [20, 9, 48]);
});

test("B-4c a damaged return writes ledger rows that net to zero and carry the write-off as a loss row with the automatic reason", async () => {
    const w = world();
    const p = plan(w, edit(w, (l) => { l[0].quantity = 3; }), { condition: "damaged" });
    const db = dbOf(w);
    assert.equal((await apply(db, p)).ok, true);
    const rows = Object.keys(db.store).filter((k) => k.indexOf(T + "stock_movements/") === 0).map((k) => db.store[k]).filter((r) => r.productId === "PRD-001");
    assert.equal(rows.length, 2);
    const by = {}; rows.forEach((r) => { by[r.kind] = r; });
    assert.deepEqual([by.sales_return.qty, by.write_off.qty, by.sales_return.qty + by.write_off.qty], [2, -2, 0]);
    assert.equal(by.write_off.reason, "Returned damaged - order ORD-001");
    assert.deepEqual([by.write_off.opType, by.write_off.derived, by.sales_return.derived], ["adjustOrder", false, false]);
    assert.equal(by.write_off.valueAtCost, 0);                       // inv0 has no cost price; the next lines give it one
    const w2 = world(); w2.inventory["PRD-001"].price = 10;
    const p2 = plan(w2, edit(w2, (l) => { l[0].quantity = 3; }), { condition: "damaged" });
    const db2 = dbOf(w2);
    assert.equal((await apply(db2, p2)).ok, true);
    const off2 = Object.keys(db2.store).filter((k) => k.indexOf(T + "stock_movements/") === 0).map((k) => db2.store[k]).filter((r) => r.kind === "write_off")[0];
    assert.equal(Math.abs(off2.valueAtCost), 20);                    // the SERVER stamps the loss value from the product's cost price (2 x 10)
});

test("B-4d a damaged return of a DELETED product or a line with no productId: no stock op (a delta on a missing doc is 404 for the whole operation); the return row is still written and the server accepts it", async () => {
    const w = world();
    delete w.inventory["PRD-002"];
    const p = plan(w, edit(w, (l) => { l[1].quantity = 1; }), { condition: "damaged" });
    assert.equal(p.ok, true);
    assert.deepEqual(p.notRestocked, []);                              // written off anyway: nothing to report
    assert.equal(p.ops.filter((o) => o.entity === "stock_batch" || o.entity === "inventory").length, 0);
    assert.equal(p.txDocs[0].kind, "return");
    assert.equal((await apply(dbOf(w), p)).ok, true);
    const n = world({ lines: [line({ productId: "", name: "Loose", quantity: 3, consumption: [] })] });
    const q = plan(n, edit(n, (l) => { l[0].quantity = 1; }), { condition: "damaged" });
    assert.equal(q.ok, true);
    assert.equal(q.ops.filter((o) => o.entity === "inventory").length, 0);
});

test("B-4e restock and the empty condition are unchanged: one sales_return delta of +N, batch credit, no write_off", () => {
    const w = world();
    for (const condition of ["restock", ""]) {
        const p = plan(w, edit(w, (l) => { l[0].quantity = 3; }), { condition });
        const inv = p.ops.filter((o) => o.entity === "inventory");
        assert.deepEqual(inv.map((o) => [o.deltas, o.movements]), [[{ stock: 2 }, [{ kind: "sales_return", qty: 2, reason: "Return - order ORD-001" }]]]);
    }
});

test("B-5 a line removed from the list returns all its units; a line kept at quantity 0 does the same", async () => {
    const w = world();
    for (const f of [(l) => { l.splice(0, 1); }, (l) => { l[0].quantity = 0; }]) {
        const p = plan(w, edit(w, f));
        assert.equal(p.ok, true);
        assert.equal(p.txDocs[0].quantity, -5);
        assert.deepEqual(p.ops.filter((o) => o.entity === "stock_batch").map((o) => [o.entityId, o.deltas.qtyRemaining]), [["B2", 2], ["B1", 3]]);
        assert.equal((await apply(dbOf(w), p)).ok, true);
    }
});

test("B-6 EXCHANGE: return one product and add another: FIFO take, a sale row taxed at the product's CURRENT rate, stock -n as a sale, lineage on the line", async () => {
    const w = world();
    w.inventory["PRD-003"].taxPercent = 18;                     // the product's tax changed after other sales: the added units use today's rate
    const p = plan(w, edit(w, (l) => { l[0].quantity = 3; l.push(line({ productId: "PRD-003", name: "Rice", price: 40, quantity: 2, taxPercent: 12, taxable: true })); }));
    assert.equal(p.ok, true);
    const sale = p.txDocs.filter((t) => t.kind === "sale")[0];
    assert.deepEqual([sale.quantity, sale.unitPrice, sale.net, money(sale.tax), sale.total, sale.category], [2, 40, 80, 14.4, 80, "Grain"]);
    const take = p.ops.filter((o) => o.entity === "stock_batch" && o.entityId === "B4")[0];
    assert.deepEqual([take.deltas, take.floors, take.clamps], [{ qtyRemaining: -2 }, { qtyRemaining: 0 }, {}]);
    const inv = p.ops.filter((o) => o.entity === "inventory" && o.entityId === "PRD-003")[0];
    assert.deepEqual([inv.deltas, inv.floors, inv.movements], [{ stock: -2 }, { stock: 0 }, [{ kind: "sale", qty: -2, reason: "Exchange / modify - order ORD-001" }]]);
    // refund = 42 for the returned units, minus what the added ones cost WITH their tax (2 * 40 + 14.4)
    assert.equal(p.refundAmount, money(42 - 94.4));
    const db = dbOf(w);
    assert.equal((await apply(db, p)).ok, true);
    assert.equal(db.store[T + "inventory/PRD-003"].stock, 48);
    assert.equal(db.store[T + "stock_batches/B4"].qtyRemaining, 48);
    const added = db.store[T + "orders/ORD-001"].products.filter((x) => x.productId === "PRD-003")[0];
    assert.deepEqual(added.consumption, [{ batchId: "B4", supplierId: "S-3", qtyConsumed: 2, unitCost: 3 }]);
    assert.deepEqual(sale.consumption, added.consumption);
});

test("B-7 added units that the batches cannot cover: a repair batch with a LITERAL id from the nonce, already consumed; line and row name it (C-AO-2)", async () => {
    const w = world();
    w.batches["PRD-002"] = [{ batchId: "B3", supplierId: "S-1", qtyRemaining: 1, unitCost: 15 }];
    w.inventory["PRD-002"].stock = 9;
    const p = plan(w, edit(w, (l) => { l[1].quantity = 5; }));            // +3 units, one in the batch, two uncovered
    assert.equal(p.ok, true);
    const rid = "BAT-RPR-ADJ-" + NONCE + "-0";
    const rep = p.ops.filter((o) => o.entity === "stock_batch" && o.action === "create")[0];
    assert.deepEqual([rep.entityId, rep.before, rep.after.batchId, rep.after.qtyReceived, rep.after.qtyRemaining, rep.after.unitCost, rep.after.supplierId, rep.after.note],
        [rid, null, rid, 2, 0, 0, "", "Adjustment (drift repair)"]);
    const sale = p.txDocs.filter((t) => t.kind === "sale")[0];
    assert.deepEqual(sale.consumption.map((c) => [c.batchId, c.qtyConsumed]), [["B3", 1], [rid, 2]]);
    assert.deepEqual(p.orderAfter.products[1].consumption.map((c) => [c.batchId, c.qtyConsumed]), [["B3", 2], ["B3", 1], [rid, 2]]);
    assert.equal(p.ops.some((o) => o.kind === "mint"), false);
    const db = dbOf(w);
    assert.equal((await apply(db, p)).ok, true);
    assert.equal(db.store[T + "stock_batches/" + rid].qtyRemaining, 0);
});

test("B-8 PRICE change on surviving units: one price_adjust row (quantity 0) with the tax delta, supplier slices, no stock or batch op", async () => {
    const w = world();
    const p = plan(w, edit(w, (l) => { l[0].price = 18; }));
    assert.equal(p.ops.filter((o) => o.entity === "stock_batch" || o.entity === "inventory").length, 0);
    assert.equal(p.txDocs.length, 1);
    const t = p.txDocs[0];
    assert.deepEqual([t.kind, t.quantity, t.unitPrice, t.total, t.revenueDelta, t.tax, t.reason, t.txId], ["price_adjust", 0, -2, -10, -10, -0.5, "customer changed mind", "tx-pa-adj-" + NONCE + "-0"]);
    assert.deepEqual(t.supplierSlices, [{ key: "S-1", amount: -6 }, { key: "S-2", amount: -4 }]);
    assert.equal(t.note, "price 20->18");
    assert.equal(p.refundAmount, 10.5);
    assert.equal(p.orderAfter.total, 144.5);                    // 155 booked (100 + 5 tax + the onion 50) minus the 10.5 refund
    const led = AJ.totalsFromEntries(p.txDocs.concat(w.ledger), OID);
    assert.equal(p.orderAfter.total, led.total);
    assert.equal((await apply(dbOf(w), p)).ok, true);
});

test("B-9 DISCOUNT change: a price_adjust with reason discount; a change under half a cent changes nothing and writes nothing (C-AO-1b)", async () => {
    const w = world();
    const p = plan(w, edit(w, (l) => { l[1].discountValue = 20; }), { reason: "x" });
    assert.equal(p.txDocs.length, 1);
    assert.deepEqual([p.txDocs[0].reason, p.txDocs[0].total, p.txDocs[0].tax, p.txDocs[0].note], ["discount", -10, 0, "discount 10->20 on Onion"]);
    assert.equal(p.refundAmount, 10);
    assert.equal((await apply(dbOf(w), p)).ok, true);
    const tiny = plan(w, edit(w, (l) => { l[0].discountType = "percent"; l[0].discountValue = 0.001; }));
    assert.deepEqual(tiny, { ok: true, noop: true });
});

test("B-10 NOTHING to adjust: identical lines (the import overwrite of an unchanged completed order, C-AO-1a) is a no-op, not an empty adjustment", () => {
    const w = world();
    assert.deepEqual(plan(w, edit(w, () => {})), { ok: true, noop: true });
});

test("B-11 a pre-FIFO line (no lineage): the returned units go to a clearly labelled SELLABLE repair batch, as topUpOldest did", async () => {
    const w = world({ lines: [line()] });
    const p = plan(w, edit(w, (l) => { l[0].quantity = 3; }));
    const rep = p.ops.filter((o) => o.entity === "stock_batch" && o.action === "create")[0];
    assert.deepEqual([rep.after.qtyReceived, rep.after.qtyRemaining, rep.after.productId, rep.after.note], [2, 2, "PRD-001", "Adjustment (drift repair)"]);
    assert.deepEqual(p.txDocs[0].consumption, []);
    assert.equal(p.predicted.batches["BAT-RPR-ADJ-" + NONCE + "-0"], 2);
    assert.equal((await apply(dbOf(w), p)).ok, true);
});

test("B-12 a lineage batch that is not known any more: that part of the return becomes a repair batch; the row still names the ORIGINAL batch", async () => {
    const w = world();
    w.batches["PRD-001"] = [{ batchId: "B1", supplierId: "S-1", qtyRemaining: 4, unitCost: 10 }];     // B2 is gone
    const p = plan(w, edit(w, (l) => { l[0].quantity = 1; }));
    assert.deepEqual(p.ops.filter((o) => o.entity === "stock_batch").map((o) => [o.entityId, o.action || "delta"]), [["BAT-RPR-ADJ-" + NONCE + "-0", "create"], ["B1", "delta"]]);
    assert.deepEqual(p.txDocs[0].consumption.map((c) => c.batchId), ["B2", "B1"]);
    assert.equal((await apply(dbOf(w), p)).ok, true);
});

test("B-13 a deleted product: its return is written off (nothing restocked, the caller can say so); adding units of it is refused", () => {
    const w = world();
    delete w.inventory["PRD-002"];
    const ret = plan(w, edit(w, (l) => { l[1].quantity = 1; }));
    assert.equal(ret.ok, true);
    assert.deepEqual(ret.notRestocked, ["Onion"]);
    assert.equal(ret.ops.filter((o) => o.entity === "stock_batch" || o.entity === "inventory").length, 0);
    assert.equal(ret.txDocs[0].kind, "return");
    const add = plan(w, edit(w, (l) => { l[1].quantity = 4; }));
    assert.equal(add.ok, false);
    assert.equal(add.reason, "product-gone");
    assert.match(add.errors[0], /^Onion: this product no longer exists/);
});

test("B-14 a SECOND adjustment: history untouched, one entry added, the ledger sums over BOTH, a repeat of the first return reads the newest sale row", async () => {
    const w = world();
    const first = plan(w, edit(w, (l) => { l[0].quantity = 3; }));
    const db = dbOf(w);
    assert.equal((await apply(db, first)).ok, true);
    const o1 = db.store[T + "orders/ORD-001"];
    const w2 = { order: JSON.parse(JSON.stringify(o1)), ledger: first.txDocs.concat(w.ledger), inventory: Object.assign({}, w.inventory, { "PRD-001": db.store[T + "inventory/PRD-001"] }),
        batches: { "PRD-001": [{ batchId: "B1", supplierId: "S-1", qtyRemaining: 4, unitCost: 10 }, { batchId: "B2", supplierId: "S-2", qtyRemaining: 10, unitCost: 12 }], "PRD-002": w.batches["PRD-002"], "PRD-003": w.batches["PRD-003"] } };
    const second = plan(w2, edit(w2, (l) => { l[0].quantity = 2; }), { key: "adjustOrder:" + NONCE + "2" });
    assert.equal(second.ok, true);
    assert.equal(second.orderAfter.adjustments.length, 2);
    assert.deepEqual(second.orderAfter.adjustments[0], o1.adjustments[0]);
    assert.equal(second.refundAmount, 21);                       // one unit at the original (net + tax) / qty
    const led = AJ.totalsFromEntries(second.txDocs.concat(w2.ledger), OID);
    assert.equal(second.orderAfter.total, led.total);
    assert.equal((await apply(db, second)).ok, true);
});

test("B-15 an order with NO sale row in the ledger (written before the ledger existed): totals come from the lines and the plan says so", () => {
    const w = world({ noLedger: true });
    const p = plan(w, edit(w, (l) => { l[0].quantity = 3; }));
    assert.equal(p.ok, true);
    assert.equal(p.legacyTotals, true);
    const t = store.totals(p.orderAfter.products);
    assert.deepEqual([p.orderAfter.tax, p.orderAfter.total], [t.tax, t.total]);
    assert.equal(p.refundAmount, 42);                            // no sale row to read: the live allocation, (net 100 + tax 5) / 5 * 2
});

test("B-16 typed text is trimmed and braces neutralised (reason, note); the order fields the planner keeps are the stored ones", () => {
    const w = world();
    const p = plan(w, edit(w, (l) => { l[0].quantity = 4; }), { reason: "  a {{b}} c  ", note: " n }} " });
    assert.equal(p.ok, true);
    assert.deepEqual([p.txDocs[0].reason, p.txDocs[0].note], ["a { {b} } c", "n } }"]);
    const rec = p.orderAfter.adjustments[0];
    assert.deepEqual([rec.reason, rec.note, rec.actorUid, rec.date, rec.condition], ["a { {b} } c", "n } }", "u-1", ISO, "restock"]);
    assert.deepEqual(rec.lineDeltas, [{ productId: "PRD-001", name: "Tomato", oldQty: 5, newQty: 4, returnedQty: 1, addedQty: 0, oldPrice: 20, newPrice: 20, taxable: true, taxPercent: 5 }]);
});

test("B-17 the order `before` is the stored doc exactly, `after` keeps every other key (incl. completionEpoch) and moves updatedAt; the input is never changed", () => {
    const w = world();
    const frozen = JSON.stringify(inputOf(w, edit(w, (l) => { l[0].quantity = 4; }), { computeTotals: undefined }));
    const input = inputOf(w, edit(w, (l) => { l[0].quantity = 4; }));
    const before = JSON.stringify([input.order, input.newLines, input.ledger, input.inventory, input.batches]);
    const p = plan(w, input.newLines);
    assert.equal(JSON.stringify([input.order, input.newLines, input.ledger, input.inventory, input.batches]), before);
    assert.ok(frozen.length > 10);
    const o = p.ops.filter((x) => x.entity === "order")[0];
    assert.deepEqual(o.before, w.order);
    assert.deepEqual(Object.keys(o.after), Object.keys(w.order));
    assert.deepEqual([o.after.completionEpoch, o.after.customer, o.after.date, o.after.updatedAt, o.after.status], [1, "Asha", "2026-06-18", ISO, "completed"]);
    assert.equal(o.entityId, OID);
});

test("B-18 op order: batch ops, stock ops, the order, then the ledger rows (the server accepts any order; this one reads like the story)", () => {
    const w = world();
    const p = plan(w, edit(w, (l) => { l[0].quantity = 3; l[0].price = 19; }));
    const kinds = p.ops.map((o) => o.entity);
    assert.deepEqual(kinds, ["stock_batch", "inventory", "order", "transaction", "transaction"]);
});

test("B-19 the refund is a whole number of cents (the per-unit rate is (net + tax) / qty, so the raw sum carries float noise)", () => {
    const w = world({ lines: [line({ price: 19.99, quantity: 3, consumption: [{ batchId: "B1", supplierId: "S-1", qtyConsumed: 3, unitCost: 10 }] })] });
    const p = plan(w, edit(w, (l) => { l[0].quantity = 2; }));
    assert.equal(p.refundAmount, 20.99);                              // (59.97 + 2.9985) / 3 = 20.9895 raw
    assert.equal(p.orderAfter.adjustments[0].refundAmount, 20.99);
});

// ---------------------------------------------------------------------------- channel and staff (KNOWN-ISSUES 330)

const who = (t) => [t.kind, t.orderChannel, t.staffId];
const moved = (w) => { Object.assign(w.order, { orderChannel: "Shop", staffId: "S-2" }); return w; };   // plain Save after completion

test("CH-1 channel and staff edited on the completed order: return and price rows follow the SALE row, added units take the order", async () => {
    const w = moved(world());
    const p = plan(w, edit(w, (l) => { l[0].quantity = 3; l[0].price = 18; l[1].quantity = 3; l[1].discountValue = 12; }));
    assert.equal(p.ok, true, JSON.stringify(p));
    assert.deepEqual(p.txDocs.map(who).sort(), [["price_adjust", "Online", "S-1"], ["price_adjust", "Online", "S-1"], ["return", "Online", "S-1"], ["sale", "Shop", "S-2"]]);
    for (const role of ["owner", "admin", "manager"]) await apply(dbOf(w), p, { actorRole: role });   // the server takes the rows as planned
});

test("CH-2 every unit returned after the edit: each channel and staff member nets to zero on its own", () => {
    const w = moved(world());
    const p = plan(w, edit(w, (l) => { l[0].quantity = 0; l[1].quantity = 0; }));
    const led = p.txDocs.concat(w.ledger);
    assert.deepEqual([...new Set(led.map((t) => t.orderChannel + "|" + t.staffId))], ["Online|S-1"]);
    assert.equal(money(led.reduce((s, t) => s + t.net, 0)), 0);
});

test("CH-3 no sale row (older order) falls back to the order; a blank sale channel stays blank; newest sale row wins", () => {
    const old = moved(world({ noLedger: true }));
    assert.deepEqual(who(plan(old, edit(old, (l) => { l[0].quantity = 4; })).txDocs[0]), ["return", "Shop", "S-2"]);
    const blank = moved(world());
    blank.ledger = blank.ledger.map((t) => Object.assign({}, t, { orderChannel: "", staffId: undefined }));
    assert.deepEqual(who(plan(blank, edit(blank, (l) => { l[0].quantity = 4; })).txDocs[0]), ["return", "", ""]);
    const two = moved(world());
    two.ledger = [Object.assign({}, two.ledger[0], { txId: "newer", orderChannel: "Phone", staffId: "S-3", quantity: 2, net: 40, tax: 2 })].concat(two.ledger);
    assert.deepEqual(who(plan(two, edit(two, (l) => { l[0].quantity = 4; })).txDocs[0]), ["return", "Phone", "S-3"]);
});

test("CH-4 the old reopen path (TransactionStore.recordReturn) follows the sale row too, and falls back to the order", () => {
    const w = moved(world());
    const rows = (entries, orderId) => {
        const pushed = [];
        txCtx(entries, w.order, w.inventory, pushed).recordReturn(Object.assign({}, w.order, { orderId }), { productId: "PRD-001", name: "Tomato", price: 20 }, 5, [], "reopened", "restock", "");
        return who(pushed[0]);
    };
    assert.deepEqual(rows(w.ledger.slice(), OID), ["return", "Online", "S-1"]);
    assert.deepEqual(rows([], OID), ["return", "Shop", "S-2"]);
    assert.deepEqual(rows(w.ledger.slice(), "ORD-OTHER"), ["return", "Shop", "S-2"], "another order's sale is not this order's");
});

// ---------------------------------------------------------------------------- returns refund what was booked (KNOWN-ISSUES 329)

let stepNo = 0;
// One saved edit on top of a world: the new world holds the order after it and the rows it wrote (newest first).
function step(w, mutate, over) {
    const n = ++stepNo, nl = edit(w, mutate);
    const now = "2026-07-01T" + String(Math.floor(n / 3600) % 24).padStart(2, "0") + ":" + String(Math.floor(n / 60) % 60).padStart(2, "0") + ":" + String(n % 60).padStart(2, "0") + ".000Z";
    const p = plan(w, nl, Object.assign({ key: "adjustOrder:1790000000000-" + String(n).padStart(12, "0"), now }, over || {}));
    if (p.noop) return { p, w };
    assert.equal(p.ok, true, JSON.stringify(p));
    return { p, w: Object.assign({}, w, { order: p.orderAfter, ledger: p.txDocs.slice().reverse().concat(w.ledger) }) };
}
const qty = (i, q) => (ls) => { ls[i].quantity = q; };
const held = (w, pid) => { const b = OM.bookedUnits(w.ledger, OID, pid); return [b.qty, money(b.net), money(b.tax), money(b.discountShare)].map((v) => v + 0); };   // + 0: no -0
// 5 x Tomato sold at 5 % tax, then 2 more added after the product moved to 18 %
function mixed() {
    const w = world();
    w.inventory["PRD-001"].taxPercent = 18;
    return step(w, qty(0, 7)).w;
}
const back = (p) => { const r = p.txDocs.filter((t) => t.kind === "return")[0]; return [money(r.net), money(r.tax), money(p.orderAfter.adjustments.at(-1).refundAmount)]; };

test("BK-1 a return takes the NEWEST units first, at the money booked for them", () => {
    assert.deepEqual(back(step(mixed(), qty(0, 5)).p), [-40, -7.2, 47.2]);          // both 18 % units
    assert.deepEqual(back(step(mixed(), qty(0, 6)).p), [-20, -3.6, 23.6]);
    assert.deepEqual(back(step(mixed(), qty(0, 4)).p), [-60, -8.2, 68.2]);          // 2 at 18 % + 1 at 5 %
});

test("BK-2 every unit returned, in one edit or several: nothing stays on the books and the refund is what was paid", () => {
    const one = step(mixed(), qty(0, 0));
    assert.deepEqual(back(one.p), [-140, -12.2, 152.2]);
    assert.deepEqual(held(one.w, "PRD-001"), [0, 0, 0, 0]);
    let w = mixed(), refunded = 0;
    for (const q of [6, 3, 2, 0]) { const s = step(w, qty(0, q)); w = s.w; refunded += back(s.p)[2]; }
    assert.equal(money(refunded), 152.2);
    assert.deepEqual(held(w, "PRD-001"), [0, 0, 0, 0]);
});

test("BK-3 units added, returned, added again at a third rate: the stack follows the history", () => {
    let w = step(mixed(), qty(0, 5)).w;                       // the 18 % units are gone
    w.inventory["PRD-001"].taxPercent = 12;
    w = step(w, qty(0, 6)).w;                                 // one more at 12 %
    assert.deepEqual(back(step(w, qty(0, 4)).p), [-40, -3.4, 43.4]);   // the 12 % unit, then one 5 % unit
});

test("BK-4 a price cut or a new discount is shared by the units held then: the refund is what is left, not the first price", () => {
    const cut = step(world(), (ls) => { ls[0].price = 18; }).w;
    const s = step(cut, qty(0, 0));
    assert.deepEqual(back(s.p), [-90, -4.5, 94.5]);
    assert.deepEqual(held(s.w, "PRD-001"), [0, 0, 0, 0]);
    const disc = step(world(), (ls) => { ls[0].discountValue = 10; }).w;
    const t = step(disc, qty(0, 4));
    assert.equal(back(t.p)[0], -18);
    assert.deepEqual(held(step(t.w, qty(0, 0)).w, "PRD-001"), [0, 0, 0, 0]);
});

test("BK-5 money an older build left behind is cleared by the last return", () => {
    const w = mixed();
    const stale = { txId: "old-r", kind: "return", orderId: OID, productId: "PRD-001", quantity: -2, net: -40, tax: -2, discountShare: 0, timestamp: "2026-07-02T00:00:00.000Z" };
    w.ledger = [stale].concat(w.ledger);
    w.order.products[0].quantity = 5;
    assert.deepEqual(held(w, "PRD-001"), [5, 100, 10.2, 0]);
    assert.deepEqual(held(step(w, qty(0, 0), { now: "2026-07-03T00:00:00.000Z" }).w, "PRD-001"), [0, 0, 0, 0]);
});

test("BK-6 an older order whose first units have no sale row: booked units first, the rest priced from the line", () => {
    const w = world({ noLedger: true });
    w.inventory["PRD-001"].taxPercent = 18;
    const added = step(w, qty(0, 7)).w;
    assert.deepEqual(back(step(added, qty(0, 5)).p), [-40, -7.2, 47.2]);
    assert.deepEqual(back(step(added, qty(0, 4)).p), [-60, -8.2, 68.2]);
    const legacy = world({ noLedger: true });
    assert.deepEqual(back(step(legacy, qty(0, 3)).p), [-40, -2, 42]);
});

test("BK-7 the old reopen path clears exactly what is booked, and falls back to the line when the units do not match", () => {
    const w = mixed();
    const row = (entries, n, extra) => {
        const pushed = [];
        const ctx = txCtx(entries, w.order, w.inventory, pushed);
        Object.assign(ctx, extra || {});
        ctx.recordReturn(w.order, { productId: "PRD-001", name: "Tomato", price: 20 }, n, [], "reopened", "restock", "");
        return [money(pushed[0].net), money(pushed[0].tax)];
    };
    assert.deepEqual(row(w.ledger.slice(), 7), [-140, -12.2]);
    assert.deepEqual(row([], 7), [-140, -7]);                                  // no sale row: the line, as before
    assert.deepEqual(row(w.ledger.slice(), 6), [-120, -6]);                    // units differ: the line
    assert.deepEqual(row(w.ledger.slice(), 7, { hasMore: true }), [-140, -7]); // part of the ledger not loaded
});

test("BK-8 UNIT bookedUnits and takeNewest: junk, no order, other products, rows of one save, rows without a time", () => {
    const empty = { qty: 0, net: 0, tax: 0, discountShare: 0, hasSale: false, lots: [] };
    for (const bad of [null, undefined, "x", [], [null, 5, {}, { orderId: OID, kind: "restock", productId: "P" }]])
        assert.deepEqual(plain(OM.bookedUnits(bad, OID, "P")), empty);
    const r = (kind, q, net, timestamp, more) => Object.assign({ orderId: OID, productId: "P", kind, quantity: q, net, tax: 0, discountShare: 0, timestamp }, more || {});
    const lots = (b) => b.lots.map((l) => [l.qty, l.rate, l.row.timestamp]);
    assert.deepEqual(plain(OM.bookedUnits([r("sale", 1, 10, "t")], "", "P")), empty);
    assert.deepEqual(plain(OM.bookedUnits([r("sale", 1, 10, "t")], OID, "Q")), empty);
    // one save: return, price change, sale, discount change, whatever order the rows arrive in
    const first = r("sale", 2, 20, "t1", { tax: 1 });
    const save = [r("price_adjust", 0, undefined, "t2", { total: -2, reason: "price" }), r("price_adjust", 0, undefined, "t2", { total: -4, reason: "discount" }),
                  r("sale", 1, 30, "t2", { tax: 5.4 }), r("return", -1, -10, "t2", { tax: -0.5 })];
    for (const rows of [save, save.slice().reverse()]) {
        const b = plain(OM.bookedUnits(rows.concat([first]), OID, "P"));
        assert.deepEqual(lots(b).map((l) => [l[0], money(l[1]), l[2]]), [[1, 0.05, "t1"], [1, 0.18, "t2"]]);
        assert.deepEqual([b.qty, money(b.net), money(b.tax), money(b.discountShare)], [2, 34, 5.9, 4]);
    }
    const untimed = plain(OM.bookedUnits([r("sale", 1, 30), r("return", -1, -10), r("sale", 1, 10)], OID, "P"));
    assert.deepEqual([untimed.qty, untimed.lots.length, untimed.lots[0].row.net], [1, 1, 30], "no time: the store order, newest first");
    assert.equal(OM.bookedUnits([r("sale", 1, 0, "t")], OID, "P").lots[0].rate, null, "booked at 0: the rate is unknown, not 0 %");
    const stack = [{ qty: 2, rate: 0.05 }, { qty: 3, rate: 0.18 }];
    assert.deepEqual(plain(OM.takeNewest(stack, 4)), [{ qty: 3, rate: 0.18 }, { qty: 1, rate: 0.05 }]);
    assert.deepEqual(plain(OM.takeNewest(stack, 5)), [{ qty: 1, rate: 0.05 }]);
    assert.deepEqual(plain(OM.takeNewest(stack, 1)), []);
    assert.equal(OM.newestHeldSale({ lots: [] }), null);
});

test("BK-9 MONKEY: 300 random histories (quantity, price, flat and percent discount, tax rate, channel, lines added and removed): after EVERY save the books match the lines and the refund matches the ledger; returning everything clears them", () => {
    let seed = 7;
    const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.05, what + ": " + a + " != " + b);
    const total = (w) => AJ.totalsFromEntries(w.ledger, OID).total;
    const pids = ["PRD-001", "PRD-002", "PRD-003"];
    for (let run = 0; run < 300; ++run) {
        let w = world();
        for (let e = 0; e < 1 + rnd(6); ++e) {
            w.inventory["PRD-001"].taxPercent = [0, 5, 12, 18][rnd(4)];
            w.order.orderChannel = ["Online", "Shop"][rnd(2)];
            const before = total(w);
            const s = step(w, (ls) => {
                const what = rnd(7);
                if (what === 5 && !ls.some((l) => l.productId === "PRD-003"))
                    return void ls.push(line({ productId: "PRD-003", name: "Rice", price: 10 + rnd(50), quantity: 1 + rnd(3), taxPercent: 12, discountType: rnd(2) ? "flat" : "percent", discountValue: rnd(9), consumption: [] }));
                if (what === 6 && ls.length > 1) return void ls.splice(rnd(ls.length), 1);
                const i = rnd(ls.length);
                if (what < 2) ls[i].quantity = rnd(9);
                else if (what === 2) ls[i].price = 15 + rnd(20);
                else { ls[i].discountType = what === 3 ? "flat" : "percent"; ls[i].discountValue = rnd(15); }
            });
            w = s.w;
            if (s.p.noop) continue;
            near(money(before - total(w)), s.p.refundAmount, "run " + run + " refund");
            const want = OM.allocate(w.order).perLine;
            for (const pid of pids) {
                const l = want.filter((x) => x.productId === pid)[0];
                // a line taken to 0 and left on the order keeps its flat discount clamped to 0: nothing booked either way
                near(held(w, pid)[1], l ? l.net : 0, "run " + run + " " + pid + " books");
                assert.equal(held(w, pid)[0], l ? l.qty : 0, "run " + run + " " + pid + " units");
            }
        }
        const done = step(w, (ls) => ls.forEach((l) => { l.quantity = 0; })).w;
        for (const pid of pids) {
            const left = held(done, pid);
            assert.equal(left[0], 0, "run " + run);
            assert.ok(Math.abs(left[1]) < 0.011 && Math.abs(left[2]) < 0.011, "run " + run + " " + pid + " " + left);
        }
    }
});

// ---------------------------------------------------------------------------- mixed lots under a discount, discounted new lines, channel of the units (PR #255 review)

const disc = (type, value) => world({ lines: world().order.products.map((l, i) => i === 0 ? Object.assign({}, l, { discountType: type, discountValue: value }) : l) });

test("MX-1 percent discount, units added, then returned: refunds exactly what they cost, not more", () => {
    const more = step(disc("percent", 10), qty(0, 10)).w;
    assert.deepEqual(held(more, "PRD-001"), [10, 180, 9, 20]);
    const s = step(more, qty(0, 5));
    assert.deepEqual(back(s.p), [-90, -4.5, 94.5]);
    assert.deepEqual(held(s.w, "PRD-001"), [5, 90, 4.5, 10]);
});

test("MX-2 flat line discount, units added, then returned: books end on the line, refund is the difference", () => {
    for (const start of [disc("flat", 10), step(world(), (ls) => { ls[0].discountValue = 10; }).w]) {
        const more = step(start, qty(0, 10)).w;
        const s = step(more, qty(0, 5));
        assert.equal(s.p.refundAmount, 105);                    // line net 190 -> 90, plus 5 % tax
        assert.deepEqual(held(s.w, "PRD-001"), [5, 90, 4.5, 10]);
    }
});

test("DX-1 a discounted product added to a completed order is charged its discounted price, with its supplier", async () => {
    const w = world();
    const p = plan(w, edit(w, (l) => { l.push(line({ productId: "PRD-003", name: "Rice", price: 100, quantity: 1, taxPercent: 12, discountValue: 20, consumption: [] })); }));
    assert.equal(p.ok, true, JSON.stringify(p));
    const d = p.txDocs.filter((t) => t.kind === "price_adjust")[0];
    assert.deepEqual([d.productId, d.reason, d.total, money(d.tax), d.supplierSlices], ["PRD-003", "discount", -20, -2.4, [{ key: "S-3", amount: -20 }]]);
    assert.equal(p.orderAfter.total, money(w.order.total + 89.6));
    assert.equal(p.refundAmount, -89.6);
    await apply(dbOf(w), p);
});

test("DX-2 a discounted line added, then removed: the money nets to zero", () => {
    const added = step(world(), (l) => { l.push(line({ productId: "PRD-003", name: "Rice", price: 100, quantity: 2, taxPercent: 12, discountType: "percent", discountValue: 25, consumption: [] })); });
    const gone = step(added.w, (l) => { l.pop(); });
    assert.equal(gone.p.refundAmount, 168);
    assert.deepEqual(held(gone.w, "PRD-003"), [0, 0, 0, 0]);
});

test("DX-3 NEGATIVE: a new line with no discount, or one under half a cent, writes no discount row", () => {
    for (const v of [0, 0.004]) {
        const w = world();
        const p = plan(w, edit(w, (l) => { l.push(line({ productId: "PRD-003", name: "Rice", price: 100, quantity: 1, discountValue: v, consumption: [] })); }));
        assert.deepEqual(p.txDocs.map((t) => t.kind), ["sale"]);
    }
});

test("CH-5 added units returned first, then the originals: each return sits under the channel that sold THOSE units, in the planner and the old reopen path", () => {
    const w = moved(world());                                           // sold Online / S-1, order now says Shop / S-2
    const added = step(w, qty(0, 7));
    const first = step(added.w, qty(0, 5));
    assert.deepEqual(who(first.p.txDocs[0]), ["return", "Shop", "S-2"]);
    const rest = step(first.w, qty(0, 2));
    assert.deepEqual(who(rest.p.txDocs[0]), ["return", "Online", "S-1"]);
    const cut = step(first.w, (l) => { l[0].price = 18; });
    assert.deepEqual(who(cut.p.txDocs[0]), ["price_adjust", "Online", "S-1"]);
    const pushed = [];
    txCtx(first.w.ledger.slice(), first.w.order, w.inventory, pushed).recordReturn(first.w.order, { productId: "PRD-001", name: "Tomato", price: 20 }, 5, [], "reopened", "restock", "");
    assert.deepEqual(who(pushed[0]), ["return", "Online", "S-1"]);
    const led = rest.w.ledger.filter((t) => t.productId === "PRD-001" && t.orderChannel === "Shop");
    assert.equal(money(led.reduce((s, t) => s + (t.net || 0), 0)), 0, "Shop nets to zero");
});

test("RM-1 UNIT returnMoney: ledger holds all units, some, or none; unknown rate; untaxed; no line", () => {
    const sale = (q, net, tax, ts) => ({ orderId: OID, productId: "P", kind: "sale", quantity: q, net, tax, discountShare: 0, timestamp: ts });
    const book = (rows) => OM.bookedUnits(rows, OID, "P");
    const ln = { qty: 4, net: 40, tax: 2, discountShare: 4 };
    assert.deepEqual(plain(OM.returnMoney(book([sale(2, 20, 3.6, "b"), sale(2, 20, 1, "a")]), ln, 4, 2)), { net: 20, tax: 3.6, discountShare: 0 });
    assert.deepEqual(plain(OM.returnMoney(book([sale(4, 40, 0, "a")]), ln, 4, 1)), { net: 10, tax: 0, discountShare: 0 });
    assert.deepEqual(plain(OM.returnMoney(book([sale(2, 0, 0, "a"), sale(2, 20, 1, "0")]), ln, 4, 2)), { net: 10, tax: 0.5, discountShare: 0 }, "unknown rate: the line's");
    assert.deepEqual(plain(OM.returnMoney(book([sale(1, 10, 1.8, "a")]), ln, 4, 2)), { net: 20, tax: 2.3, discountShare: 2 }, "one unit booked, one from the line");
    assert.deepEqual(plain(OM.returnMoney(book([]), ln, 4, 4)), { net: 40, tax: 2, discountShare: 4 });
    for (const none of [undefined, { qty: 0, net: 0, tax: 0, discountShare: 0 }])
        assert.deepEqual(plain(OM.returnMoney(book([]), none, 4, 2)), { net: 0, tax: 0, discountShare: 0 });
    // a skewed phone clock stamped the return BEFORE its sale: removing the line still clears the whole balance
    const skew = book([sale(5, 50, 2.5, "b"), Object.assign(sale(-1, -10, -0.5, "a"), { kind: "return" })]);
    assert.deepEqual(plain(OM.returnMoney(skew, ln, 4, 4)), { net: 40, tax: 2, discountShare: 0 });
    const b = book([sale(4, 40, 2, "a")]);
    OM.returnMoney(b, ln, 4, 2);
    assert.equal(b.lots[0].qty, 4, "the book is not changed");
});

// ---------------------------------------------------------------------------- DRIFT GUARDS against the real store builders

test("D-1 DRIFT GUARD: the planned return row equals what the real TransactionStore.recordReturn builds for the same call, key for key", () => {
    const w = world();
    const p = plan(w, edit(w, (l) => { l[0].quantity = 2; }), { reason: "wrong size", note: "n1" });
    const pushed = [];
    const ctx = txCtx(w.ledger.slice(), w.order, w.inventory, pushed);
    const d = plain(load("OrderAdjust.js").diffLines(w.order.products, edit(w, (l) => { l[0].quantity = 2; })))[0];
    const reversed = plain(load("OrderAdjust.js").restorePlan(w.order.products[0].consumption, 3)).map((x) => ({ batchId: x.batchId, supplierId: x.supplierId, qtyConsumed: -x.qty, unitCost: x.unitCost }));
    ctx.recordReturn(w.order, { productId: d.productId, name: d.name, price: d.oldPrice }, d.returnedQty, reversed, "wrong size", "restock", "n1");
    const real = plain(pushed[0]);
    const mine = p.txDocs[0];
    for (const k of ["txId", "timestamp", "date"]) { delete real[k]; delete mine[k]; }
    assert.deepEqual(Object.keys(mine), Object.keys(real));
    assert.deepEqual(mine, real);
});

test("D-2 DRIFT GUARD: the planned price_adjust rows (price and discount) equal what the real recordPriceAdjust builds", () => {
    const w = world();
    const nl = edit(w, (l) => { l[0].price = 18; l[1].discountValue = 20; });
    const p = plan(w, nl, { reason: "r", note: "" });
    assert.deepEqual(p.txDocs.map((t) => t.reason), ["r", "discount"]);
    const pushed = [];
    const ctx = txCtx(w.ledger.slice(), w.order, w.inventory, pushed);
    ctx.recordPriceAdjust(w.order, { productId: "PRD-001", name: "Tomato" }, 5, 2, "r", "price 20->18", 5);
    ctx.recordPriceAdjust(w.order, { productId: "PRD-002", name: "Onion" }, 1, 10, "discount", "discount 10->20 on Onion", 0);   // discDelta = +10: the discount grew by 10
    p.txDocs.forEach((mine, i) => {
        const real = plain(pushed[i]);
        const m = JSON.parse(JSON.stringify(mine));
        for (const k of ["txId", "timestamp", "date"]) { delete real[k]; delete m[k]; }
        assert.deepEqual(Object.keys(m), Object.keys(real));
        assert.deepEqual(m, real);
    });
});

test("D-3 DRIFT GUARD: the planned sale row for added units equals the real buildSaleDocs on the same one-line order", () => {
    const w = world();
    const p = plan(w, edit(w, (l) => { l.push(line({ productId: "PRD-003", name: "Rice", price: 40, quantity: 2, taxPercent: 12 })); }));
    const sale = JSON.parse(JSON.stringify(p.txDocs.filter((t) => t.kind === "sale")[0]));
    const real = plain(txCtx([], w.order, w.inventory).buildSaleDocs({ orderId: OID, date: w.order.date, orderChannel: w.order.orderChannel, staffId: w.order.staffId,
        products: [{ productId: "PRD-003", name: "Rice", price: 40, quantity: 2, consumption: sale.consumption, taxable: true, taxPercent: 12 }] }, 0, true)[0]);
    for (const k of ["txId", "timestamp"]) { delete real[k]; delete sale[k]; }
    assert.deepEqual(Object.keys(sale), Object.keys(real));
    assert.deepEqual(sale, real);
});

test("D-4 DRIFT GUARD: totalsFromEntries equals the real totalsForOrder over mixed rows, and ignores other orders' rows", () => {
    const rows = [{ kind: "sale", orderId: OID, net: 10.005, tax: 0.5 }, { kind: "return", orderId: OID, net: -3.333, tax: -0.1 }, { kind: "price_adjust", orderId: OID, total: -1.2, tax: -0.06 },
                  { kind: "price_adjust", orderId: OID, total: -1 }, { kind: "sale", orderId: "ORD-9", net: 999, tax: 99 }, { kind: "purchase", orderId: OID, net: 5 }, { kind: "sale", orderId: OID }];
    const real = plain(txCtx(rows, {}, {}).totalsForOrder(OID));
    assert.deepEqual(plain(AJ.totalsFromEntries(rows, OID)), real);
    assert.deepEqual(plain(AJ.totalsFromEntries(rows, "")), { net: 0, tax: 0, total: 0 });
    assert.deepEqual(plain(AJ.totalsFromEntries([], OID)), { net: 0, tax: 0, total: 0 });
    assert.deepEqual(plain(AJ.totalsFromEntries("x", OID)), { net: 0, tax: 0, total: 0 });
});

test("D-5 the refund reads the ORIGINAL sale row (the newest sale row of the product on this order, as firstSaleEvent does), not the live allocation", () => {
    const w = world();
    w.order.products[0].discountType = "percent"; w.order.products[0].discountValue = 50;   // a later discount edit changed the live line; the sale row did not (a percent keeps the per-unit discount, so no discount row either)
    const p = plan(w, edit(w, (l) => { l[0].quantity = 3; }));
    assert.equal(p.refundAmount, 42);
});

// ---------------------------------------------------------------------------- refusals

const refused = (w, newLines, over) => plain(AJ.build(inputOf(w, newLines, over)));

test("R-1 bad key, bad order, not completed, bad time, bad text, bad condition, incomplete ledger, missing helpers: each refused with its own reason", () => {
    const w = world();
    const nl = edit(w, (l) => { l[0].quantity = 4; });
    assert.equal(refused(w, nl, { key: "restock:" + NONCE }).reason, "bad-key");
    assert.equal(refused(w, nl, { key: undefined }).reason, "bad-key");
    for (const bad of [null, "x", [], { orderId: "", products: [] }, { orderId: OID }]) assert.equal(refused(w, nl, { order: bad }).reason, "bad-order", JSON.stringify(bad));
    assert.equal(refused(w, nl, { order: Object.assign({}, w.order, { status: "pending" }) }).reason, "not-completed");
    assert.equal(refused(w, nl, { now: "2026-06-20" }).reason, "bad-time");
    assert.equal(refused(w, nl, { date: ISO }).reason, "bad-time");
    for (const f of ["reason", "note", "actorUid"]) assert.equal(refused(w, nl, { [f]: 5 }).reason, "bad-text", f);
    assert.equal(refused(w, nl, { actorUid: "" }).reason, "bad-text", "an adjustment nobody is accountable for is not recorded");
    assert.equal(refused(w, nl, { condition: "broken" }).reason, "bad-condition");
    for (const bad of [false, undefined, "yes"]) assert.equal(refused(w, nl, { ledgerComplete: bad }).reason, "ledger-incomplete");
    assert.equal(refused(w, nl, { ledger: null }).reason, "ledger-incomplete");
    for (const f of ["inventory", "batches"]) assert.equal(refused(w, nl, { [f]: null }).reason, "bad-inventory", f);
    assert.equal(refused(w, nl, { computeTotals: null }).reason, "bad-inventory");
    assert.equal(refused(w, nl, { computeTotals: () => ({}) }).reason, "bad-inventory");
    assert.equal(AJ.build(undefined).reason, "bad-key");
    assert.equal(AJ.build("x").reason, "bad-key");
});

test("R-2 bad lines: duplicates, fractions, negatives, over-the-limit price, bad discount, a line with no key, not a list; reported with the index", () => {
    const w = world();
    const base = () => edit(w, () => {});
    assert.deepEqual([refused(w, "x").reason, refused(w, "x").index], ["bad-lines", -1]);
    const cases = [
        [(l) => { l[1].productId = "PRD-001"; }, 1], [(l) => { l[0].quantity = 1.5; }, 0], [(l) => { l[0].quantity = -1; }, 0], [(l) => { l[0].quantity = "2"; }, 0],
        [(l) => { l[1].price = -1; }, 1], [(l) => { l[1].price = 1e9 + 1; }, 1], [(l) => { l[0].price = NaN; }, 0], [(l) => { l[0].discountValue = -5; }, 0],
        [(l) => { l[0].discountValue = "5"; }, 0], [(l) => { l[0].discountType = "weird"; }, 0], [(l) => { l[0] = null; }, 0], [(l) => { l[0].productId = ""; l[0].name = ""; }, 0]
    ];
    for (const [f, index] of cases) {
        const l = base(); f(l);
        const r = refused(w, l);
        assert.deepEqual([r.reason, r.index], ["bad-lines", index], f.toString());
    }
    // a corrupt stored order is a different refusal: nothing the person typed can fix it
    const w2 = world(); w2.order.products[0].quantity = 1.5;
    assert.equal(refused(w2, edit(w2, () => {})).reason, "bad-order");
    const w3 = world(); w3.order.products[1].productId = "PRD-001";
    assert.equal(refused(w3, edit(w3, () => {})).reason, "bad-order");
});

test("R-3 not enough stock for the added units: the OLD wording, every product listed, demand checked before anything is planned", () => {
    const w = world();
    w.inventory["PRD-002"].stock = 1;
    w.inventory["PRD-001"].stock = 0;
    const r = refused(w, edit(w, (l) => { l[0].quantity = 7; l[1].quantity = 5; }));
    assert.equal(r.reason, "out-of-stock");
    assert.deepEqual(r.errors, ["Tomato: not enough stock to add 2 more (only 0 available)", "Onion: not enough stock to add 3 more (only 1 available)"]);
    const w2 = world(); w2.inventory["PRD-001"].stock = "many";
    assert.equal(refused(w2, edit(w2, (l) => { l[0].quantity = 6; })).reason, "bad-inventory");
});

test("R-4 braces anywhere in a stored string: refused as reserved-text (the server would answer unbound-placeholder after the screen said done)", () => {
    const w = world();
    const nl = edit(w, (l) => { l[0].quantity = 4; });
    const w1 = world(); w1.order.customer = "Mr {{X}}";
    assert.equal(refused(w1, edit(w1, (l) => { l[0].quantity = 4; })).reason, "reserved-text");
    const w2 = world(); w2.inventory["PRD-003"].name = "{{r}}";
    const add = edit(w2, (l) => { l.push(line({ productId: "PRD-003", name: "Ri{{ce", price: 4, quantity: 1 })); });
    assert.equal(refused(w2, add).reason, "reserved-text");
    assert.equal(refused(w, nl, { reason: "ok {{" }).ok, true);          // typed text is neutralised, not refused
});

test("R-5 too many ops: more than the server's 200 is refused here with the person-facing wording and a count; 200 exactly is fine", () => {
    function many(n) {
        const lines = []; const inventory = {}; const batches = {};
        for (let i = 0; i < n; i++) {
            const id = "P-" + i;
            lines.push(line({ productId: id, name: "N" + i, quantity: 2, consumption: [{ batchId: "BB" + i, supplierId: "S", qtyConsumed: 2, unitCost: 1 }] }));
            inventory[id] = { productId: id, name: "N" + i, stock: 5, taxable: false, taxPercent: 0 };
            batches[id] = [{ batchId: "BB" + i, supplierId: "S", qtyRemaining: 3, unitCost: 1 }];
        }
        return world({ lines, inventory, batches });
    }
    const w = many(67);                                              // 3 ops per line (batch, stock, row) + the order = 202
    const r = refused(w, edit(w, (l) => l.forEach((x) => { x.quantity = 1; })));
    assert.equal(r.reason, "too-many-ops");
    assert.match(r.errors[0], /too many lines to save in one step.*\(202 changes, limit 200\)/);
    const w2 = many(66);                                             // 199
    const ok = plain(AJ.build(inputOf(w2, edit(w2, (l) => l.forEach((x) => { x.quantity = 1; })))));
    assert.equal(ok.ok, true);
    assert.equal(ok.ops.length, 199);
});

test("R-6 a doc over Firestore's size limit is refused here", () => {
    const w = world();
    w.order.notes = "x".repeat(1100000);
    assert.equal(refused(w, edit(w, (l) => { l[0].quantity = 4; })).reason, "too-large");
});

// ---------------------------------------------------------------------------- reflect

test("R-7 (sweep of PR #230) reason and note are capped at 500 characters AFTER trimming and brace neutralising; every ledger row would carry a copy", () => {
    const w = world();
    const nl = edit(w, (l) => { l[0].quantity = 4; });
    assert.equal(refused(w, nl, { reason: "r".repeat(500), note: "n".repeat(500) }).ok, true, "exactly 500 is fine");
    assert.equal(refused(w, nl, { reason: "  " + "r".repeat(500) + "  " }).ok, true, "spaces around the text do not count");
    const a = refused(w, nl, { reason: "r".repeat(501) });
    assert.equal(a.reason, "text-too-long");
    assert.deepEqual(a.errors, ["The reason is too long. Use at most 500 characters"]);
    const b = refused(w, nl, { note: "n".repeat(501) });
    assert.deepEqual(b.errors, ["The note is too long. Use at most 500 characters"]);
    const both = refused(w, nl, { reason: "r".repeat(501), note: "n".repeat(501) });
    assert.equal(both.errors.length, 2, "both are reported at once");
    assert.equal(refused(w, nl, { note: "x".repeat(400000) }).reason, "text-too-long", "the 400 KB note that used to build a 1.6 MB request");
});

// n completed-order lines of 2 units each, one batch per line, stock 5: the crowd the write-budget tests (R-10 to R-12) edit (AO2b).
function crowd(n) {
    const lines = []; const inventory = {}; const batches = {};
    for (let i = 0; i < n; i++) {
        const id = "P-" + i;
        lines.push(line({ productId: id, name: "N" + i, quantity: 2, consumption: [{ batchId: "BB" + i, supplierId: "S", qtyConsumed: 2, unitCost: 1 }] }));
        inventory[id] = { productId: id, name: "N" + i, stock: 5, taxable: false, taxPercent: 0 };
        batches[id] = [{ batchId: "BB" + i, supplierId: "S", qtyRemaining: 3, unitCost: 1 }];
    }
    return world({ lines, inventory, batches });
}
const everyLineToOne = (w) => edit(w, (l) => l.forEach((x) => { x.quantity = 1; }));

test("R-10 (AO2b, D-AB-4) the server's WRITE budget is mirrored: the constant equals the server's, 82 damaged lines fit and 83 are refused here, with a count", async () => {
    const ML = require("../lib/movementLogic");
    assert.equal(AJ.MAX_TXN_WRITES, ML.MAX_TXN_WRITES);
    const w = crowd(82);
    const ok = plain(AJ.build(inputOf(w, everyLineToOne(w), { condition: "damaged" })));
    assert.equal(ok.ok, true);
    assert.equal(AJ._writeBudget(ok.ops), 495);
    const v = OL.validateOperationRequest({ requestId: ok.key, opType: ok.opType, clientTimestamp: "CT", ops: ok.ops });
    assert.equal(v.ok, true, JSON.stringify(v));
    const db = dbOf(w);
    assert.equal((await apply(db, ok)).ok, true);
    assert.equal(db.writes.length, 495, "the budget is exactly what the server wrote");
    const w2 = crowd(83);
    const r = refused(w2, everyLineToOne(w2), { condition: "damaged" });
    assert.equal(r.reason, "too-many-ops");
    assert.match(r.errors[0], /too many lines to save in one step.*\(501 writes, limit 500\)/);
    // what the planner refuses, the server refuses too: the same 82-line plan with one more damaged line spliced in by hand
    const inv = ok.ops.filter((o) => o.entity === "inventory")[0];
    const tx = ok.ops.filter((o) => o.entity === "transaction")[0];
    const extraTx = JSON.parse(JSON.stringify(tx)); extraTx.entityId = "tx-extra"; extraTx.after.txId = "tx-extra";
    const over = OL.validateOperationRequest({ requestId: ok.key, opType: ok.opType, clientTimestamp: "CT", ops: ok.ops.concat([inv, extraTx]) });
    assert.equal(over.ok, false);
    assert.equal(over.error, "operation-too-large");
});

test("R-11 (AO2b) over a 300-edit monkey, damaged or not: the server accepts every plan, and _writeBudget never counts fewer writes than the server really made", async () => {
    let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    let checked = 0, damaged = 0;
    for (let n = 0; n < 300; n++) {
        const w = world();
        const cond = ["", "restock", "damaged"][Math.floor(rnd() * 3)];
        const p = plain(AJ.build(inputOf(w, edit(w, (l) => { l[0].quantity = Math.floor(rnd() * 8); l[1].quantity = Math.floor(rnd() * 5); if (rnd() < 0.3) l.push(line({ productId: "PRD-003", name: "Rice", price: 4, quantity: 1 + Math.floor(rnd() * 4), taxable: true, taxPercent: 12 })); }), { condition: cond })));
        if (!p.ok || p.noop) continue;
        const db = dbOf(w);
        assert.equal((await apply(db, p)).ok, true);                  // apply() runs validateOperationRequest first: the server accepts the plan
        // the oracle is the fake DB's own write list, not a second copy of the formula: a budget below it would let the server write past its ceiling
        assert.ok(db.writes.length <= AJ._writeBudget(p.ops), "wrote " + db.writes.length + ", budget " + AJ._writeBudget(p.ops));
        assert.ok(AJ._writeBudget(p.ops) <= AJ.MAX_TXN_WRITES);
        checked++; if (cond === "damaged") damaged++;
    }
    assert.ok(checked > 150 && damaged > 30, "the monkey must reach the damaged branch: " + checked + " plans, " + damaged + " damaged");
});

test("R-12 (AO2b review) the budget boundary is exact: a plan of exactly 500 writes is built, accepted by the server and applied; a 502-write plan is refused by both", async () => {
    // 80 damaged lines (6 writes each) + 5 of them repriced (a price row, +2 each) + one added product (batch take, stock delta, sale row: 7)
    // + the order op and the marker (3) = 480 + 10 + 7 + 3 = 500. A `>=` in place of `>` would refuse this plan.
    const w = crowd(80);
    w.inventory["P-NEW"] = { productId: "P-NEW", name: "New", stock: 5, taxable: false, taxPercent: 0, category: "Veg" };
    w.batches["P-NEW"] = [{ batchId: "BN", supplierId: "S", qtyRemaining: 3, unitCost: 1 }];
    const shaped = (repriced) => edit(w, (l) => {
        l.forEach((x, i) => { x.quantity = 1; if (i < repriced) x.price = 19; });
        l.push(line({ productId: "P-NEW", name: "New", price: 4, quantity: 1, taxable: false, taxPercent: 0 }));
    });
    const ok = plan(w, shaped(5), { condition: "damaged" });
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal(AJ._writeBudget(ok.ops), 500);
    const db = dbOf(w);
    assert.equal((await apply(db, ok)).ok, true);
    assert.equal(db.writes.length, 500);
    const r = refused(w, shaped(6), { condition: "damaged" });
    assert.equal(r.reason, "too-many-ops");
    assert.match(r.errors[0], /\(502 writes, limit 500\)/);
    const tx = ok.ops.filter((o) => o.entity === "transaction")[0];
    const extraTx = JSON.parse(JSON.stringify(tx)); extraTx.entityId = "tx-extra"; extraTx.after.txId = "tx-extra";
    const over = OL.validateOperationRequest({ requestId: ok.key, opType: ok.opType, clientTimestamp: "CT", ops: ok.ops.concat([extraTx]) });
    assert.equal(over.error, "operation-too-large");
});

test("R-13 (AO2b review) _writeBudget on its own: 1 for nothing, 3 for the order op, an inventory op costs its movement rows with a floor of one, other entities add no rows", () => {
    const m = { kind: "sale", qty: -1, reason: "r" };
    assert.equal(AJ._writeBudget([]), 1);
    assert.equal(AJ._writeBudget([{ entity: "order" }]), 3);
    assert.equal(AJ._writeBudget([{ entity: "inventory", movements: [m] }]), 4);
    assert.equal(AJ._writeBudget([{ entity: "inventory", movements: [m, m] }]), 5);
    assert.equal(AJ._writeBudget([{ entity: "inventory", movements: [] }]), 4);           // the server's floor of one row
    assert.equal(AJ._writeBudget([{ entity: "inventory" }]), 4);
    assert.equal(AJ._writeBudget([{ entity: "stock_batch", movements: [m, m, m] }]), 3);
    assert.equal(AJ._writeBudget([{ entity: "order" }, { entity: "transaction" }, { entity: "inventory", movements: [m, m] }]), 2 * 3 + 1 + 2);
});

test("R-8 (sweep of PR #230) stockComplete must be exactly true: a half-loaded inventory or batch store would turn a live product into a deleted one", () => {
    const w = world();
    const nl = edit(w, (l) => { l[0].quantity = 3; });
    for (const bad of [false, undefined, null, "yes", 1, {}]) assert.equal(refused(w, nl, { stockComplete: bad }).reason, "stock-incomplete", String(bad));
    // The reason this flag exists: with the product missing from a PARTIAL inventory the return is planned as a write-off.
    const partial = world(); delete partial.inventory["PRD-001"];
    const wrong = plan(partial, edit(partial, (l) => { l[0].quantity = 3; }));
    assert.deepEqual(wrong.notRestocked, ["Tomato"], "complete store, product really gone: written off (Q-AJ-2)");
    assert.equal(refused(partial, edit(partial, (l) => { l[0].quantity = 3; }), { stockComplete: false }).reason, "stock-incomplete", "partial store: refused, not written off");
    // the check comes after the ledger check and before any line work, so an incomplete store never reaches the lines
    assert.equal(refused(w, [], { stockComplete: false }).reason, "stock-incomplete");
    assert.equal(refused(w, nl, { stockComplete: false, ledgerComplete: false }).reason, "ledger-incomplete");
});

test("R-9 (sweep of PR #230) two lines with no productId would share one allocation (the second gets the first's money): refused; one such line is safe", async () => {
    const mk = (extra) => [Object.assign({ name: "Custom A", price: 10, quantity: 2, taxable: false, taxPercent: 0, discountType: "flat", discountValue: 0 }, extra),
                           { name: "Custom B", price: 20, quantity: 3, taxable: false, taxPercent: 0, discountType: "flat", discountValue: 0 }];
    const two = world({ lines: mk() });
    assert.equal(refused(two, edit(two, (l) => { l[0].quantity = 1; })).reason, "bad-order", "return from A would be priced as B");
    assert.equal(refused(two, edit(two, (l) => { l[1].quantity = 2; })).reason, "bad-order", "even the line that happens to come out right");
    const one = world({ lines: [mk()[0], line({ productId: "PRD-002", name: "Onion", price: 30, quantity: 2, taxable: false, taxPercent: 0 })] });
    const p = plan(one, edit(one, (l) => { l[0].quantity = 1; }));
    assert.equal(p.ok, true, JSON.stringify(p));
    const ret = p.txDocs.find((d) => d.kind === "return");
    assert.equal(ret.net, -10, "one name-only line: the unit is priced at its own 10");
    assert.deepEqual(p.notRestocked, ["Custom A"]);
    assert.equal((await apply(dbOf(one), p)).ok, true, "the real server accepts it");
});

test("F-1 reflect reads the server's own answer into the stored order, rows, stock and batches", async () => {
    const w = world();
    const p = plan(w, edit(w, (l) => { l[0].quantity = 3; l.push(line({ productId: "PRD-003", name: "Rice", price: 40, quantity: 2, taxPercent: 12 })); }));
    const res = await apply(dbOf(w), p);
    const r = plain(AJ.reflect(res.results));
    assert.equal(r.ok, true);
    assert.equal(r.orderId, OID);
    assert.deepEqual(r.order.products.map((x) => x.quantity), [3, 2, 2]);
    assert.deepEqual(r.txDocs.map((t) => t.kind).sort(), ["return", "sale"]);
    assert.deepEqual(r.stock, p.predicted.stock);
    assert.deepEqual(Object.keys(r.batches).sort(), ["B2", "B4"]);
    for (const id of Object.keys(p.predicted.batches)) assert.equal(r.batches[id], p.predicted.batches[id], id);
});

test("F-2 reflect refuses every half-understood answer", () => {
    const w = world();
    const p = plan(w, edit(w, (l) => { l[0].quantity = 3; }));
    const good = [{ kind: "mutation", entity: "order", entityId: OID, after: p.orderAfter }, { kind: "mutation", entity: "transaction", entityId: "t1", after: p.txDocs[0] }];
    assert.equal(plain(AJ.reflect(good)).ok, true);
    const bad = (rs) => plain(AJ.reflect(rs));
    for (const rs of [null, "x", {}, [], [null], [good[0]], [good[1]], good.concat([good[0]]), [{ kind: "mint", id: "x" }].concat(good), [{ kind: "zzz" }].concat(good),
        good.concat([{ kind: "delta", entity: "inventory", entityId: "P", after: {} }]), good.concat([{ kind: "delta", entity: "other", entityId: "P", after: { stock: 1 } }]),
        good.concat([{ kind: "delta", entity: "stock_batch", entityId: "B", after: { qtyRemaining: "x" } }]), good.concat([{ kind: "delta", entityId: "B" }]),
        good.concat([{ kind: "mutation", entity: "supplier", entityId: "S", after: {} }]), good.concat([{ kind: "mutation", entity: "transaction", entityId: "t", after: null }])]) {
        const r = bad(rs);
        assert.equal(r.ok, false, JSON.stringify(rs).slice(0, 80));
        assert.equal(r.reason, "malformed-results");
    }
    const notDone = Object.assign({}, p.orderAfter, { status: "pending" });
    assert.equal(bad([{ kind: "mutation", entity: "order", entityId: OID, after: notDone }, good[1]]).detail, "order-doc");
    const noAdj = Object.assign({}, p.orderAfter, { adjustments: [] });
    assert.equal(bad([{ kind: "mutation", entity: "order", entityId: OID, after: noAdj }, good[1]]).detail, "order-doc");
    assert.equal(bad([{ kind: "mutation", entity: "order", entityId: "OTHER", after: p.orderAfter }, good[1]]).detail, "order-doc");
});

// ---------------------------------------------------------------------------- wording, labels

test("W-1 forAdjustOrder: a cause for every code the operation can meet, an app-bug text for the rest; the other planners' wording is unchanged", () => {
    const f = (code, name) => plain(FC.forAdjustOrder({ error: code }, name));
    assert.deepEqual(f("conflict").kind, "conflict");
    assert.match(f("conflict").text, /changed on another device.*Nothing was saved/);
    assert.deepEqual([f("not-found").kind, f("insufficient-quantity", "Tomato").kind, f("operation-too-large").kind, f("request-id-in-use").kind], ["missing", "stock", "limit", "duplicate"]);
    assert.match(f("insufficient-quantity", "Tomato").text, /^Tomato: stock ran out/);
    for (const code of ["mint-exhausted", "invalid-adjustment", "unbound-placeholder"]) {
        assert.equal(f(code).kind, "bug", code);
        assert.ok(f(code).text.indexOf("(" + code + ")") > 0, code);
    }
    assert.equal(f("brand-new").kind, "unknown");
    for (const junk of [null, undefined, "x", 5, {}]) assert.ok(plain(FC.forAdjustOrder(junk, null)).text.length > 0);
    assert.equal(plain(FC.forCreateOrder({ error: "conflict" }, "A")).kind, "conflict");
});

test("W-2 the outbox/sheet label names the operation", () => {
    const w = world();
    const p = plan(w, edit(w, (l) => { l[0].quantity = 3; }));
    assert.deepEqual(plain(DI.describe({ opType: "adjustOrder", ops: p.ops })), { title: "Order edit", detail: "Asha" });
    assert.deepEqual(plain(DI.describe({ opType: "adjustOrder", ops: [] })), { title: "Order edit", detail: "" });
    assert.equal(plain(DI.describe({ opType: "createOrder", ops: [] })).title, "New order");
});

// ---------------------------------------------------------------------------- monkey: random edits, planner -> real server -> invariants

function prng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

test("M-1 MONKEY: 600 random edits (return, exchange, qty, price, discount, condition, thin stock): never throws; every non-noop plan is accepted by the real server and keeps the invariants", async () => {
    const rnd = prng(20261201);
    const pick = (n) => Math.floor(rnd() * n);
    let applied = 0, noop = 0, refusedN = 0;
    for (let i = 0; i < 600; i++) {
        const w = world();
        w.inventory["PRD-001"].stock = pick(8);
        w.inventory["PRD-002"].stock = pick(8);
        if (rnd() < 0.15) w.batches["PRD-002"] = [{ batchId: "B3", supplierId: "S-1", qtyRemaining: pick(3), unitCost: 15 }];
        if (rnd() < 0.1) delete w.inventory["PRD-003"];
        const nl = edit(w, (l) => {
            if (rnd() < 0.7) l[0].quantity = pick(9);
            if (rnd() < 0.5) l[1].quantity = pick(7);
            if (rnd() < 0.3) l[0].price = money(rnd() * 50);
            if (rnd() < 0.3) { l[1].discountType = rnd() < 0.5 ? "flat" : "percent"; l[1].discountValue = money(rnd() * 20); }
            if (rnd() < 0.3) l.push(line({ productId: "PRD-003", name: "Rice", price: money(1 + rnd() * 60), quantity: 1 + pick(4), taxPercent: 12 }));
            if (rnd() < 0.1) l.splice(pick(l.length), 1);
        });
        const cond = rnd() < 0.3 ? "damaged" : (rnd() < 0.2 ? "" : "restock");
        const p = plan(w, nl, { condition: cond, key: "adjustOrder:m" + i });
        if (!p.ok) { refusedN++; assert.ok(p.reason, "a refusal always has a reason"); continue; }
        if (p.noop) { noop++; continue; }
        const db = dbOf(w);
        const res = await apply(db, p);
        assert.equal(res.ok, true, "edit " + i + ": " + JSON.stringify(res) + " " + JSON.stringify(nl));
        applied++;
        const o = db.store[T + "orders/ORD-001"];
        const led = AJ.totalsFromEntries(p.txDocs.concat(w.ledger), OID);
        if (!p.legacyTotals) assert.deepEqual([o.tax, o.total], [led.tax, led.total], "order = ledger, edit " + i);
        assert.equal(o.status, "completed");
        for (const pid of Object.keys(p.predicted.stock)) assert.equal(db.store[T + "inventory/" + pid].stock, p.predicted.stock[pid], "stock " + pid);
        for (const id of Object.keys(p.predicted.batches)) assert.equal(db.store[T + "stock_batches/" + id].qtyRemaining, p.predicted.batches[id], "batch " + id);
        for (const k of Object.keys(db.store)) if (k.indexOf("/stock_batches/") >= 0) assert.ok(db.store[k].qtyRemaining >= 0, k);
        for (const pid of Object.keys(w.inventory)) assert.ok(db.store[T + "inventory/" + pid].stock >= 0, pid);
        const reflected = plain(AJ.reflect(res.results));
        assert.equal(reflected.ok, true, "reflect, edit " + i);
        assert.deepEqual(reflected.order, o);
        // every row names this order and ids are unique across the whole ledger
        const ids = new Set(w.ledger.map((t) => t.txId));
        for (const t of p.txDocs) { assert.equal(t.orderId, OID); assert.equal(ids.has(t.txId), false); ids.add(t.txId); }
        // the same plan replayed is the same plan (pure): ids and ops identical
        assert.deepEqual(plan(w, nl, { condition: cond, key: "adjustOrder:m" + i }).ops, p.ops);
    }
    assert.ok(applied > 150, "the monkey must exercise real plans, got " + applied);
    assert.ok(noop > 0 && refusedN > 0, "and see no-ops and refusals too: " + noop + "/" + refusedN);
});

test("M-2 MONKEY: junk inputs never throw and never produce an ok plan", () => {
    const rnd = prng(7);
    const junk = [undefined, null, 0, -1, NaN, "", "x", "{{", [], {}, [[]], { products: 5 }, () => 1, true, 1e308, { a: { b: [1, 2, { c: null }] } }];
    const w = world();
    const fields = ["key", "order", "newLines", "reason", "condition", "note", "actorUid", "now", "date", "ledger", "ledgerComplete", "stockComplete", "inventory", "batches", "computeTotals"];
    for (let i = 0; i < 400; i++) {
        const inp = inputOf(w, edit(w, (l) => { l[0].quantity = 3; }));
        const n = 1 + Math.floor(rnd() * 3);
        for (let j = 0; j < n; j++) inp[fields[Math.floor(rnd() * fields.length)]] = junk[Math.floor(rnd() * junk.length)];
        let r;
        assert.doesNotThrow(() => { r = AJ.build(inp); }, JSON.stringify(Object.keys(inp)));
        if (r.ok === true && !r.noop) assert.equal(OL.validateOperationRequest({ requestId: r.key, opType: r.opType, clientTimestamp: "c", ops: plain(r.ops) }).ok, true);
    }
    assert.doesNotThrow(() => AJ.reflect(undefined));
    assert.doesNotThrow(() => AJ.totalsFromEntries(undefined, OID));
});
