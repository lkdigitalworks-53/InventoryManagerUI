"use strict";

// AO1: an order adjustment (return, exchange, quantity, price or discount change on a COMPLETED order) is ONE operation (opType
// "adjustOrder"): stock and batch deltas, the ledger rows and the order update in one transaction. Server half only; nothing in the app
// sends it yet (design 2026-11-29-adjust-order-atomic-operation-design.md, D-AO-1..9). The real server code runs on the strict fake DB.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const OL = require("../lib/operationLogic");
const ML = require("../lib/movementLogic");
const { TS, strictDb, pessimisticWrites, rowsOf } = require("./testSupport/strictDb");

const T = "tenants/t1/";
const NOW = new Date("2026-06-15T12:00:00Z");
const ORDER = "ORD-001";

// ---- builders: the shapes DataModel._tryAdjustOrder writes today (AO2 will build them; here they are written by hand) -------------
const line = (over) => Object.assign({ productId: "PRD-001", name: "Tomato", price: 50, quantity: 2, taxable: false, taxPercent: 0,
    discountType: "flat", discountValue: 0, consumption: [{ batchId: "BAT-1", supplierId: "SUP-1", qtyConsumed: 2, unitCost: 30 }] }, over || {});
const orderBefore = (over) => Object.assign({ orderId: ORDER, customer: "Asha", status: "completed", items: 2, subtotal: 100, discount: 0, tax: 5,
    taxBreakdown: [], total: 105, date: "2026-06-15", updatedAt: "2026-06-15T12:00:00.000Z", adjustments: [], products: [line()] }, over || {});
const entry = (over) => Object.assign({ date: "2026-06-16T09:00:00.000Z", reason: "customer return", condition: "restock", lineDeltas: [],
    refundAmount: 52.5, note: "", actorUid: "u1" }, over || {});
const orderAfter = (before, over) => Object.assign({}, before, { items: 1, subtotal: 50, tax: 2.5, total: 52.5,
    updatedAt: "2026-06-16T09:00:00.000Z", adjustments: (before.adjustments || []).concat([entry()]), products: [line({ quantity: 1 })] }, over || {});

const batchDelta = (id, n, over) => Object.assign({ kind: "delta", entity: "stock_batch", entityId: id, deltas: { qtyRemaining: n },
    floors: n < 0 ? { qtyRemaining: 0 } : {}, clamps: {} }, over || {});
const stockDelta = (id, n, over) => Object.assign({ kind: "delta", entity: "inventory", entityId: id, deltas: { stock: n },
    floors: n < 0 ? { stock: 0 } : {}, clamps: {},
    movements: [{ kind: n > 0 ? "sales_return" : "sale", qty: n, reason: n > 0 ? "Return - order " + ORDER : "Exchange / modify - order " + ORDER }] }, over || {});
// A damaged return (F3, CA-4): the units come back and are written off in the SAME op, so the stock does not move.
const back = (n) => ({ kind: "sales_return", qty: n, reason: "Return - order " + ORDER });
const off = (n, reason) => ({ kind: "write_off", qty: -n, reason: reason === undefined ? "Returned damaged - order " + ORDER : reason });
const sold = (n) => ({ kind: "sale", qty: -n, reason: "Exchange / modify - order " + ORDER });
const moves = (id, delta, list, over) => stockDelta(id, delta, Object.assign({ movements: list }, over || {}));
const damagedOps = () => [moves("PRD-001", 0, [back(1), off(1)]), tx("tx-r1", "return"), orderOp()];
const tx = (id, kind, over) => ({ kind: "mutation", entity: "transaction", entityId: id, action: "create", before: null,
    after: Object.assign({ txId: id, kind: kind, orderId: ORDER, productId: "PRD-001", quantity: kind === "return" ? -1 : 1, total: 50 }, over || {}) });
const orderOp = (before, after, over) => Object.assign({ kind: "mutation", entity: "order", entityId: ORDER, action: "update",
    before: before || orderBefore(), after: after || orderAfter(before || orderBefore()) }, over || {});

// A one-unit return of a two-unit line, restocked: batch +1, stock +1, a return row, the order.
const returnOps = () => [batchDelta("BAT-1", 1), stockDelta("PRD-001", 1), tx("tx-r1", "return"), orderOp()];
// An exchange: the returned unit restocks, the replacement is taken from FIFO, with a repair batch for what the batches cannot cover.
const exchangeOps = () => [
    batchDelta("BAT-1", 1), stockDelta("PRD-001", 1), tx("tx-r1", "return"),
    batchDelta("BAT-2", -3), { kind: "mutation", entity: "stock_batch", entityId: "REP-1", action: "create", before: null,
        after: { batchId: "REP-1", productId: "PRD-002", qtyReceived: 2, qtyRemaining: 0, unitCost: 0 } },
    stockDelta("PRD-002", -5), tx("tx-s1", "sale", { productId: "PRD-002" }), orderOp()
];
const body = (ops, id, opType) => ({ requestId: (opType || "adjustOrder") + ":dev1-" + (id || "a"), opType: opType || "adjustOrder", clientTimestamp: "CT", ops });
const validated = (b) => { const v = OL.validateOperationRequest(b); assert.equal(v.ok, true, JSON.stringify(v)); return v; };
const refused = (ops, code, index, why) => {
    const v = OL.validateOperationRequest(body(ops));
    assert.equal(v.ok, false, "expected a refusal: " + why);
    assert.deepEqual([v.error, v.opIndex], [code || "invalid-adjustment", index], why + " -> " + JSON.stringify(v));
};
const copy = (x) => JSON.parse(JSON.stringify(x));
async function run(db, b, extra) {
    const v = validated(b);
    return OL.applyOperation(db, Object.assign({
        tenantId: "t1", actorUid: "u-actor", actorRole: "manager", requestId: v.requestId, opType: v.opType,
        ops: v.ops, clientTimestamp: v.clientTimestamp, serverTimestamp: TS, now: NOW }, extra || {}));
}
const seeded = (more) => strictDb(Object.assign({
    [T + "orders/" + ORDER]: orderBefore(),
    [T + "inventory/PRD-001"]: { productId: "PRD-001", name: "Tomato", stock: 5, price: 30, sellingPrice: 50 },
    [T + "inventory/PRD-002"]: { productId: "PRD-002", name: "Onion", stock: 8, price: 10, sellingPrice: 20 },
    [T + "stock_batches/BAT-1"]: { batchId: "BAT-1", productId: "PRD-001", qtyRemaining: 1, qtyReceived: 3, unitCost: 30 },
    [T + "stock_batches/BAT-2"]: { batchId: "BAT-2", productId: "PRD-002", qtyRemaining: 3, qtyReceived: 3, unitCost: 10 }
}, more || {}));

// ------------------------------------------------------------------ op type

test("V-1 adjustOrder is an operation type; its request id must carry the adjustOrder: namespace; the older types are untouched", () => {
    assert.ok(OL.OP_TYPES.indexOf("adjustOrder") >= 0);
    assert.deepEqual(OL.OP_TYPES.slice(0, 4), ["completeOrder", "restock", "addProduct", "createOrder"]);
    assert.equal(OL.validateOperationRequest({ requestId: "completeOrder:x", opType: "adjustOrder", ops: returnOps() }).error, "invalid-request-id");
    assert.equal(OL.validateOperationRequest({ requestId: "adjustOrder:a~b", opType: "adjustOrder", ops: returnOps() }).error, "invalid-request-id");
    assert.equal(OL.validateOperationRequest({ requestId: "adjustorder:x", opType: "adjustorder", ops: returnOps() }).error, "unsupported-op-type");
    assert.equal(OL.validateOperationRequest({ requestId: "adjustOrders:x", opType: "adjustOrders", ops: returnOps() }).error, "unsupported-op-type");
    assert.equal(OL.validateOperationRequest({ requestId: "adjustOrder:", opType: "adjustOrder", ops: [] }).error, "empty-operation");
});

// ------------------------------------------------------------------ what an honest planner sends is accepted

test("V-2 the honest shapes are accepted: a restocked return, an exchange with a repair batch, a damaged return (no stock), a price-only change, a discount-only change", () => {
    validated(body(returnOps()));
    validated(body(exchangeOps()));
    // damaged: units are written off, so no batch or stock op, just the ledger row and the order
    validated(body([tx("tx-r1", "return"), orderOp()]));
    // a price or discount change: one price_adjust row and the order, quantity unchanged
    const priceBefore = orderBefore();
    validated(body([tx("tx-p1", "price_adjust", { quantity: 0 }), orderOp(priceBefore, orderAfter(priceBefore, { products: [line({ price: 45 })] }))]));
    // a second adjustment: the history grows from one entry to two
    const b1 = orderBefore({ adjustments: [entry({ reason: "first" })] });
    validated(body([tx("tx-r2", "return"), orderOp(b1, orderAfter(b1))]));
    // an old order with no adjustments[] at all counts as an empty history
    const b0 = orderBefore(); delete b0.adjustments;
    validated(body([tx("tx-r3", "return"), orderOp(b0, orderAfter(b0, { adjustments: [entry()] }))]));
    // restoring and taking stock in the same operation, several products, several ledger rows
    validated(body(exchangeOps().concat([tx("tx-s2", "sale", { productId: "PRD-003" })])));
});

// ------------------------------------------------------------------ what it refuses: entities and actions (D-AO-3)

test("V-3 only the five allowed op shapes ride: a mint, a second order, an order create or delete, a supplier, a product, a feed row, a staff row are each invalid-adjustment at their own index", () => {
    const base = () => returnOps();
    const at = (extra) => base().slice(0, 3).concat([extra, base()[3]]);
    refused([{ kind: "mint", counter: "order", bind: "o" }].concat(base()), "unused-mint", 0, "an unused mint keeps its older code");
    // a USED mint (a repair batch named by a minted id) is still refused: ids of an adjustment are the planner's, never a counter's (D-AO-3)
    const minted = [{ kind: "mint", counter: "stock_batch", bind: "b" },
        { kind: "mutation", entity: "stock_batch", entityId: "{{b}}", action: "create", before: null, after: { batchId: "{{b}}", productId: "PRD-001" } }];
    refused(minted.concat(base()), null, 0, "a used mint");
    refused(base().concat([orderOp()]), null, 4, "a second order update");
    refused(at({ kind: "mutation", entity: "order", entityId: "ORD-002", action: "create", before: null, after: orderAfter(orderBefore()) }), null, 3, "an order create");
    refused([tx("tx-r1", "return"), orderOp(null, null, { action: "create", before: null })], null, 1, "the order op is a create, not an update");
    refused(at({ kind: "mutation", entity: "supplier", entityId: "SUP-9", action: "create", before: null, after: { supplierId: "SUP-9" } }), null, 3, "a supplier create");
    refused(at({ kind: "mutation", entity: "inventory", entityId: "PRD-001", action: "update", before: { stock: 5 }, after: { stock: 99 } }), null, 3, "a whole-record inventory write");
    refused(at({ kind: "mutation", entity: "staff", entityId: "S1", action: "create", before: null, after: { staffId: "S1" } }), null, 3, "a staff row");
    refused(at({ kind: "mutation", entity: "removed_staff", entityId: "S1", action: "create", before: null, after: { staffId: "S1" } }), null, 3, "a tombstone");
    refused(at({ kind: "delta", entity: "order", entityId: ORDER, deltas: { items: 1 }, floors: {}, clamps: {} }), null, 3, "a delta on an order");
    refused(at({ kind: "delta", entity: "transaction", entityId: "tx-x", deltas: { quantity: 1 }, floors: {}, clamps: {} }), null, 3, "a delta on the ledger");
    refused(at({ kind: "delta", entity: "supplier", entityId: "SUP-1", deltas: { n: 1 }, floors: {}, clamps: {} }), null, 3, "a delta on a supplier");
    const act = { kind: "mutation", entity: "activity", entityId: "act-1", action: "create", before: null,
        after: { id: "act-1", kind: "product_restocked", title: "t", subtitle: "", entityId: "PRD-001", read: false, dismissed: false } };
    refused(at(act), "unsupported-entity", 3, "the feed is not available to this op type");
    assert.deepEqual(OL.OPERATION_ONLY_ENTITIES.activity.opTypes, ["restock", "addProduct", "removeStock"]);
    assert.equal(OL.validateOperationRequest(body(at({ kind: "mutation", entity: "inventory", entityId: "PRD-001", action: "delete", before: { a: 1 }, after: null }))).error,
        "cascade-delete-not-allowed", "a product delete keeps its older code");
});

test("V-4 the ledger is append-only: a transaction update or delete, or a create over a before, is refused", () => {
    const withTx = (t) => [batchDelta("BAT-1", 1), stockDelta("PRD-001", 1), t, orderOp()];
    refused(withTx(Object.assign(tx("tx-r1", "return"), { action: "update", before: { txId: "tx-r1" } })), null, 2, "update");
    refused(withTx(Object.assign(tx("tx-r1", "return"), { action: "delete", before: { txId: "tx-r1" }, after: null })), null, 2, "delete");
    refused(withTx(Object.assign(tx("tx-r1", "return"), { before: { txId: "tx-r1" } })), null, 2, "a create over a before");
    // the validator lets an action through whatever the before says, so the action itself is checked
    refused(withTx(Object.assign(tx("tx-r1", "return"), { action: "update" })), null, 2, "an update with no before");
    refused(withTx(Object.assign(tx("tx-r1", "return"), { action: "delete" })), null, 2, "a delete with no before");
});

test("V-5 stock_batch: a delta only on qtyRemaining, a create only for a doc that names itself; no update, no delete", () => {
    // OB1: a doc that is not a plain object is refused by the shape rule first, at the same op
    const shapeRefused = (ops, at) => { const v = OL.validateOperationRequest(body(ops)); assert.deepEqual([v.ok, v.error, v.opIndex], [false, "invalid-after", at]); };
    const withBatch = (b) => [b, stockDelta("PRD-001", 1), tx("tx-r1", "return"), orderOp()];
    refused(withBatch(batchDelta("BAT-1", 1, { deltas: { qtyReceived: 1 } })), null, 0, "another field");
    refused(withBatch(batchDelta("BAT-1", 1, { deltas: { qtyRemaining: 1, qtyReceived: 1 } })), null, 0, "two fields");
    refused(withBatch(batchDelta("BAT-1", 0)), null, 0, "a zero delta");
    refused(withBatch({ kind: "mutation", entity: "stock_batch", entityId: "BAT-1", action: "update", before: { qtyRemaining: 1 }, after: { qtyRemaining: 9 } }), null, 0, "an update");
    refused(withBatch({ kind: "mutation", entity: "stock_batch", entityId: "BAT-1", action: "delete", before: { qtyRemaining: 1 }, after: null }), null, 0, "a delete");
    refused(withBatch({ kind: "mutation", entity: "stock_batch", entityId: "REP-1", action: "create", before: null, after: { batchId: "REP-2" } }), null, 0, "a doc that names another id");
    refused(withBatch({ kind: "mutation", entity: "stock_batch", entityId: "REP-1", action: "create", before: null, after: { productId: "P" } }), null, 0, "a doc that names no id");
    shapeRefused(withBatch({ kind: "mutation", entity: "stock_batch", entityId: "REP-1", action: "create", before: null, after: [1] }), 0); // a doc that is not an object
    shapeRefused(withBatch({ kind: "mutation", entity: "stock_batch", entityId: "REP-1", action: "create", before: null, after: null }), 0); // a create with no doc (must not throw)
    refused(withBatch({ kind: "mutation", entity: "stock_batch", entityId: "REP-1", action: "update", before: null, after: { batchId: "REP-1" } }), null, 0, "an update with no before");
    refused(withBatch({ kind: "mutation", entity: "stock_batch", entityId: "REP-1", action: "create", before: { batchId: "REP-1" }, after: { batchId: "REP-1" } }), null, 0, "a create over a before");
});

// ------------------------------------------------------------------ floors, clamps, movements (D-AO-7, D-AO-8)

test("V-6 a decrease carries a floor of 0 or more and NO clamp, on stock and on a batch; an increase needs neither", () => {
    for (const make of [(n, o) => batchDelta("BAT-1", n, o), (n, o) => stockDelta("PRD-001", n, o)]) {
        const field = make(-1).entity === "inventory" ? "stock" : "qtyRemaining";
        const ops = (d) => d.entity === "inventory" ? [d, tx("tx-r1", "return"), orderOp()] : [d, stockDelta("PRD-001", 1), tx("tx-r1", "return"), orderOp()];
        refused(ops(make(-1, { floors: {} })), null, 0, field + ": no floor");
        refused(ops(make(-1, { floors: { [field]: -1 } })), null, 0, field + ": a negative floor");
        refused(ops(make(-1, { floors: { [field]: "0" } })), "invalid-delta-bound", 0, field + ": a floor that is not a number");
        refused(ops(make(-1, { floors: { [field]: null } })), "invalid-delta-bound", 0, field + ": a null floor");
        refused(ops(make(-1, { floors: { other: 0 } })), null, 0, field + ": a floor on another field");
        refused(ops(make(-1, { clamps: { [field]: 0 } })), null, 0, field + ": a clamp turns a refusal into a silent cut");
        validated(body(ops(make(-1, { floors: { [field]: 2 } }))));   // a floor above 0 is stricter, still fine
        validated(body(ops(make(2, { floors: {}, clamps: {} }))));    // an increase: nothing to floor
        // PR #225 sweep F1: a clamp RAISES any result below it, so on an increase it silently replaces the planned quantity (B-11)
        refused(ops(make(2, { clamps: { [field]: 500 } })), null, 0, field + ": a clamp on an increase");
        refused(ops(make(2, { clamps: { [field]: 0 } })), null, 0, field + ": even a clamp that would not bite today");
        validated(body(ops(make(2, { clamps: { other: 500 } }))));    // a clamp on a field this op does not change is never read
    }
});

test("B-11 PR #225 sweep F1: why a clamp is refused on an increase too: the engine lifts the result UP to the clamp, so a +1 restore becomes +499 with no movement to catch it on a batch", async () => {
    const db = seeded();
    const v = validated(body(returnOps()));
    const raised = copy(v.ops); raised[0].clamps = { qtyRemaining: 500 };   // the batch restore of 1 unit, with a clamp the shape check now refuses
    const r = await OL.applyOperation(db, { tenantId: "t1", actorUid: "u", actorRole: "manager", requestId: "adjustOrder:dev1-clamp", opType: "adjustOrder",
        ops: raised, clientTimestamp: "CT", serverTimestamp: TS, now: NOW });
    assert.equal(r.ok, true, "the engine itself accepts it: only checkAdjustOrder stands in the way");
    assert.equal(db.store[T + "stock_batches/BAT-1"].qtyRemaining, 500, "1 + 1 was planned; the clamp stored 500");
    const b = body(returnOps()); b.ops[0].clamps = { qtyRemaining: 500 };
    refused(b.ops, null, 0, "the same request through the validator");
});

test("V-7 an inventory delta names its movements, and only sale, sales_return or a paired write_off (V-14..V-19); a lone loss, gift, receipt or adjustment cannot ride in", () => {
    const ops = (d) => [d, tx("tx-r1", "return"), orderOp()];
    refused(ops(stockDelta("PRD-001", 1, { movements: undefined })), null, 0, "no movements: the server would derive an adjustment row");
    for (const kind of ["receipt", "adjustment"])
        refused(ops(stockDelta("PRD-001", 1, { movements: [{ kind: kind, qty: 1, reason: "x" }] })), null, 0, kind);
    for (const kind of ["loss", "theft", "destroyed", "write_off", "free_sample", "gift"])
        refused(ops(stockDelta("PRD-001", -1, { movements: [{ kind: kind, qty: -1, reason: "because" }] })), null, 0, kind);
    refused(ops(stockDelta("PRD-001", 2, { movements: [{ kind: "sales_return", qty: 1, reason: "" }, { kind: "receipt", qty: 1, reason: "" }] })), null, 0, "one bad kind among good ones");
    assert.equal(OL.validateOperationRequest(body(ops(stockDelta("PRD-001", 1, { movements: [{ kind: "sales_return", qty: -1, reason: "" }] })))).error,
        "invalid-movement-qty", "a wrong direction keeps its older code");
    refused([stockDelta("PRD-001", 1, { deltas: { stock: 1, minStock: 1 } }), tx("tx-r1", "return"), orderOp()], null, 0, "a second field on inventory");
    refused([stockDelta("PRD-001", 1, { deltas: { minStock: 1 }, movements: undefined }), tx("tx-r1", "return"), orderOp()], null, 0, "a stock-less inventory delta");
    refused([stockDelta("PRD-001", 0, { movements: undefined }), tx("tx-r1", "return"), orderOp()], null, 0, "a zero stock delta");
});

// ------------------------------------------------------------------ damaged returns (D-AO-8, F3 / T11)

test("V-14 a damaged return is accepted: returned and written off in one op (stock unchanged), partly damaged, a damaged exchange, several products", () => {
    validated(body(damagedOps()));
    const accept = (op) => validated(body([op, tx("tx-r1", "return"), orderOp()]));
    accept(moves("PRD-001", 1, [back(2), off(1)]));                       // two came back, one is damaged
    accept(moves("PRD-001", -1, [back(1), off(1), sold(1)]));             // damaged item exchanged for a good one
    accept(moves("PRD-001", 0, [back(2), off(1), sold(1)]));              // net zero through a replacement
    accept(moves("PRD-001", 0, [off(1), back(1)]));                       // order inside one op is free: one transaction
    accept(moves("PRD-001", 0, [back(1), back(2), off(3)]));
    accept(moves("PRD-001", 0, [back(3), off(1), off(2)]));
    validated(body([moves("PRD-001", 0, [back(1), off(1)]), moves("PRD-002", 0, [back(4), off(4)]), tx("tx-r1", "return"), orderOp()]));
    const v = validated(body(damagedOps()));
    assert.deepEqual(v.ops[0].movements.map((m) => [m.kind, m.qty, m.reason]),
        [["sales_return", 1, "Return - order " + ORDER], ["write_off", -1, "Returned damaged - order " + ORDER]]);
});

test("V-15 a write-off only for units that came back IN THE SAME OP: alone, too many, split over two ops, another product's return, a sale as cover", () => {
    const run1 = (ops, index, why) => refused(ops.concat([tx("tx-r1", "return"), orderOp()]), null, index, why);
    run1([moves("PRD-001", -1, [off(1)])], 0, "a lone write-off");
    run1([moves("PRD-001", -1, [back(1), off(2)])], 0, "more written off than returned");
    run1([moves("PRD-001", -1, [back(2), off(2), off(1)])], 0, "two write-offs sharing one return");
    run1([moves("PRD-001", -2, [sold(1), off(1)])], 0, "a sale is not a return");
    run1([moves("PRD-001", 1, [back(1)]), moves("PRD-001", -1, [off(1)])], 1, "split over two ops");
    run1([moves("PRD-001", -1, [off(1)]), moves("PRD-001", 1, [back(1)])], 0, "split, write-off first");
    run1([moves("PRD-001", 1, [back(1)]), moves("PRD-002", -1, [off(1)])], 1, "the return was another product's");
    run1([moves("PRD-001", 0, [back(1), off(1)]), moves("PRD-002", -1, [off(1)])], 1, "a good pair does not cover a second op");
});

test("V-16 the other loss kinds stay refused even beside a return that would cover them", () => {
    const ops = (list, delta) => [moves("PRD-001", delta, list), tx("tx-r1", "return"), orderOp()];
    for (const kind of ["loss", "theft", "destroyed", "free_sample", "gift", "adjustment"]) {
        refused(ops([back(1), { kind: kind, qty: -1, reason: "because" }], 0), null, 0, kind);
        refused(ops([back(1), off(1), { kind: kind, qty: -1, reason: "because" }], -1), null, 0, kind + " next to a good pair");
    }
    refused(ops([back(1), off(1), { kind: "receipt", qty: 1, reason: "" }], 1), null, 0, "receipt");
});

test("V-17 the other rules still hold on the pair: a reason, the signs, no clamp, a floor on a decrease, and zero ONLY with a write-off", () => {
    const ops = (op) => body([op, tx("tx-r1", "return"), orderOp()]);
    const code = (op) => OL.validateOperationRequest(ops(op)).error;
    for (const reason of ["", "  ", "ab", "​​​", null])
        assert.equal(code(moves("PRD-001", 0, [back(1), off(1, reason)])), "movement-reason-required", JSON.stringify(reason));
    assert.equal(code(moves("PRD-001", 0, [back(1), { kind: "write_off", qty: 1, reason: "damaged" }])), "invalid-movement-qty");
    assert.equal(code(moves("PRD-001", 0, [back(1), { kind: "write_off", qty: 0, reason: "damaged" }])), "invalid-movement-qty");
    refused([moves("PRD-001", 0, [back(1), off(1)], { clamps: { stock: 0 } }), tx("tx-r1", "return"), orderOp()], null, 0, "a clamp");
    refused([moves("PRD-001", -1, [back(1), off(1), sold(1)], { floors: {} }), tx("tx-r1", "return"), orderOp()], null, 0, "a decrease without floor");
    refused([moves("PRD-001", 0, [back(1), sold(1)]), tx("tx-r1", "return"), orderOp()], null, 0, "zero without a write-off");
    refused([moves("PRD-001", 0, [back(1), off(1)], { deltas: { stock: 0, minStock: 0 } }), tx("tx-r1", "return"), orderOp()], null, 0, "a second field");
    refused([moves("PRD-001", 0, [back(1), off(1)], { deltas: { minStock: 0 } }), tx("tx-r1", "return"), orderOp()], "movements-require-stock-delta", 0, "zero on another field keeps its older code");
    refused([batchDelta("BAT-1", 0), tx("tx-r1", "return"), orderOp()], null, 0, "a zero batch delta stays refused");
});

test("V-18 fractional quantities: float noise does not refuse an exact write-off, a real excess does", () => {
    const ops = (list, delta) => body([moves("PRD-001", delta, list), tx("tx-r1", "return"), orderOp()]);
    assert.equal(OL.validateOperationRequest(ops([back(0.3), off(0.1), off(0.2)], 0)).ok, true);
    assert.equal(OL.validateOperationRequest(ops([back(0.1), back(0.2), off(0.3)], 0)).ok, true);
    assert.equal(OL.validateOperationRequest(ops([back(0.3), off(0.300001)], -0.000001)).error, "invalid-adjustment");
});

test("V-19 monkey: 3000 random movement lists are accepted exactly when an independent model allows them", () => {
    let seed = 1201;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 16) % n; };
    const kinds = ["sale", "sales_return", "write_off", "write_off", "sales_return", "loss", "gift"];
    const sign = { sale: -1, sales_return: 1, write_off: -1, loss: -1, gift: -1 };
    const seen = { yes: 0, no: 0, zeroYes: 0 };
    for (let i = 0; i < 3000; i++) {
        const list = [];
        for (let j = 0, len = 1 + rnd(4); j < len; j++) {
            const kind = kinds[rnd(kinds.length)];
            list.push({ kind: kind, qty: sign[kind] * (1 + rnd(3)), reason: "random" });
        }
        const sum = list.reduce((a, m) => a + m.qty, 0);
        const total = (k) => list.filter((m) => m.kind === k).reduce((a, m) => a + Math.abs(m.qty), 0);
        const allowed = list.every((m) => ["sale", "sales_return", "write_off"].indexOf(m.kind) >= 0)
            && total("write_off") <= total("sales_return") && (sum !== 0 || total("write_off") > 0);
        const v = OL.validateOperationRequest(body([moves("PRD-001", sum, list), tx("tx-r1", "return"), orderOp()], "m" + i));
        assert.equal(v.ok, allowed, "case " + i + " " + JSON.stringify(list));
        if (v.ok) { seen.yes++; if (sum === 0) seen.zeroYes++; } else seen.no++;
    }
    assert.ok(seen.yes > 200 && seen.no > 200 && seen.zeroYes > 20, JSON.stringify(seen));
});

// ------------------------------------------------------------------ the order (D-AO-4, D-AO-5)

test("V-8 the order stays completed and keeps its id: a pending before, a pending after, a reopen to processing, a changed id, a missing status are each refused at the order op", () => {
    const ops = (b, a) => [tx("tx-r1", "return"), orderOp(b, a)];
    for (const status of ["pending", "processing", "cancelled", "", undefined, null, "Completed", "completed "]) {
        const b = orderBefore({ status });
        refused(ops(b, orderAfter(b, { status: "completed" })), null, 1, "before.status " + status);
        refused(ops(orderBefore(), orderAfter(orderBefore(), { status })), null, 1, "after.status " + status);
    }
    refused(ops(orderBefore(), orderAfter(orderBefore(), { orderId: "ORD-002" })), null, 1, "after.orderId is another order");
    const noId = orderAfter(orderBefore()); delete noId.orderId;
    refused(ops(orderBefore(), noId), null, 1, "after names no order");
    for (const bad of [null, "x", 5, [1], undefined])
        assert.equal(OL.validateOperationRequest(body([tx("tx-r1", "return"), Object.assign(orderOp(), { before: bad })])).ok, false, "before " + JSON.stringify(bad));
});

test("V-9 adjustments[] grows by EXACTLY one object and the history before it is untouched", () => {
    const ops = (b, a) => [tx("tx-r1", "return"), orderOp(b, a)];
    const old = orderBefore({ adjustments: [entry({ reason: "first" }), entry({ reason: "second" })] });
    validated(body(ops(old, orderAfter(old))));
    refused(ops(old, orderAfter(old, { adjustments: old.adjustments })), null, 1, "no new entry");
    refused(ops(old, orderAfter(old, { adjustments: old.adjustments.concat([entry(), entry()]) })), null, 1, "two new entries");
    refused(ops(old, orderAfter(old, { adjustments: old.adjustments.slice(0, 1).concat([entry()]) })), null, 1, "history cut and replaced");
    refused(ops(old, orderAfter(old, { adjustments: [entry({ reason: "forged" }), old.adjustments[1], entry()] })), null, 1, "history rewritten");
    refused(ops(old, orderAfter(old, { adjustments: [] })), null, 1, "history wiped");
    refused(ops(old, orderAfter(old, { adjustments: old.adjustments.concat(["x"]) })), null, 1, "the new entry is not an object");
    refused(ops(old, orderAfter(old, { adjustments: old.adjustments.concat([null]) })), null, 1, "the new entry is null");
    refused(ops(old, orderAfter(old, { adjustments: old.adjustments.concat([[1]]) })), null, 1, "the new entry is an array");
    refused(ops(old, orderAfter(old, { adjustments: "x" })), null, 1, "after.adjustments is not an array");
    refused(ops(old, orderAfter(old, { adjustments: undefined })), null, 1, "after.adjustments is missing");
    const odd = orderBefore({ adjustments: "x" });
    refused(ops(odd, orderAfter(odd, { adjustments: [entry()] })), null, 1, "a stored history that is not an array cannot be extended");
});

// ------------------------------------------------------------------ the ledger (D-AO-6)

test("V-10 at least one ledger row, each naming this order, its own id and a sale, return or price_adjust kind", () => {
    // OB1: a doc that is not a plain object is refused by the shape rule first, at the same op
    const shapeRefused = (ops, at) => { const v = OL.validateOperationRequest(body(ops)); assert.deepEqual([v.ok, v.error, v.opIndex], [false, "invalid-after", at]); };
    refused([batchDelta("BAT-1", 1), stockDelta("PRD-001", 1), orderOp()], null, 2, "stock moved and nothing booked");
    refused([orderOp()], null, 0, "an order edit with no ledger row is not an adjustment");
    const withTx = (t) => [batchDelta("BAT-1", 1), stockDelta("PRD-001", 1), t, orderOp()];
    refused(withTx(tx("tx-r1", "return", { orderId: "ORD-002" })), null, 2, "a row about another order");
    refused(withTx(tx("tx-r1", "return", { orderId: undefined })), null, 2, "a row about no order");
    refused(withTx(tx("tx-r1", "return", { txId: "tx-other" })), null, 2, "a row whose txId is not its doc id");
    refused(withTx(tx("tx-r1", "return", { txId: undefined })), null, 2, "a row with no txId");
    for (const kind of ["purchase", "created", "restock", "Sale", "", undefined, null, 5])
        refused(withTx(tx("tx-r1", kind)), null, 2, "kind " + kind);
    for (const k of ["sale", "return", "price_adjust"]) validated(body(withTx(tx("tx-" + k, k))));
    shapeRefused(withTx(Object.assign(tx("tx-r1", "return"), { after: "x" })), 2); // a row that is not an object
});

test("V-11 the older error codes keep their precedence (a bad entity id, a delta on nothing, an over-long operation)", () => {
    assert.equal(OL.validateOperationRequest(body([stockDelta("a/b", 1), tx("tx-r1", "return"), orderOp()])).error, "invalid-entity-id");
    assert.equal(OL.validateOperationRequest(body([{ kind: "x" }])).error, "unsupported-kind");
    assert.equal(OL.validateOperationRequest(body([{ kind: "delta", entity: "inventory", entityId: "P", deltas: {} }])).error, "missing-deltas");
    const many = []; for (let i = 0; i < OL.MAX_OPS + 1; i++) many.push(tx("t" + i, "return"));
    assert.equal(OL.validateOperationRequest(body(many)).error, "operation-too-large");
});

test("V-12 REGRESSION: completeOrder, restock, addProduct and createOrder validate exactly as before (adjustOrder's rules are not theirs)", () => {
    const delta = { kind: "delta", entity: "inventory", entityId: "p1", deltas: { stock: -1 }, floors: { stock: 0 } };
    assert.equal(OL.validateOperationRequest({ requestId: "completeOrder:o1:1", opType: "completeOrder", ops: [delta] }).ok, true);
    assert.equal(OL.validateOperationRequest({ requestId: "restock:r1", opType: "restock", ops: [Object.assign({}, delta, { deltas: { stock: 3 } })] }).ok, true);
    // the same ops that adjustOrder refuses (no ledger row, no order) are fine for completeOrder, which has no shape check
    assert.equal(OL.validateOperationRequest({ requestId: "adjustOrder:o1:1", opType: "adjustOrder", ops: [delta] }).error, "invalid-adjustment");
    const orderUpd = { kind: "mutation", entity: "order", entityId: "o1", action: "update", before: { a: 1 }, after: { a: 2 } };
    assert.equal(OL.validateOperationRequest({ requestId: "completeOrder:o1:2", opType: "completeOrder", ops: [orderUpd] }).ok, true);
    assert.equal(OL.validateOperationRequest({ requestId: "adjustOrder:o1:2", opType: "adjustOrder", ops: [orderUpd] }).error, "invalid-adjustment");
});

test("V-13 monkey: 1500 random single-field corruptions never throw, and anything accepted still satisfies every invariant (checked here independently)", () => {
    let seed = 29;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const junk = [null, undefined, 0, -1, 1.5, "", " ", "{{", "completed", "x", "a/b", "..", [], {}, [1], true, "x".repeat(300), "\u0000", NaN, Infinity];
    const templates = [returnOps, exchangeOps, damagedOps];
    let accepted = 0;
    for (let i = 0; i < 1500; i++) {
        const ops = copy(templates[i % templates.length]());
        const target = ops[rnd(ops.length)];
        const keys = Object.keys(target);
        const key = keys[rnd(keys.length)];
        const j = junk[rnd(junk.length)];
        // half the time corrupt one level down instead (a delta field, a doc field)
        const inner = target[key];
        if (rnd(2) === 0 && inner && typeof inner === "object" && !Array.isArray(inner) && Object.keys(inner).length) {
            const ik = Object.keys(inner)[rnd(Object.keys(inner).length)];
            if (j === undefined) delete inner[ik]; else inner[ik] = j;
        } else if (j === undefined) delete target[key]; else target[key] = j;
        let v;
        assert.doesNotThrow(() => { v = OL.validateOperationRequest(body(ops, "m" + i)); }, "case " + i);
        assert.equal(typeof v.ok, "boolean");
        if (!v.ok) continue;
        accepted++;
        const orders = v.ops.filter((o) => o.entity === "order");
        assert.equal(orders.length, 1, "case " + i);
        assert.equal(v.ops.filter((o) => o.kind === "mint").length, 0, "case " + i);
        const o = orders[0];
        assert.equal(o.action, "update"); assert.equal(o.before.status, "completed"); assert.equal(o.after.status, "completed");
        assert.equal(o.after.orderId, o.entityId);
        assert.equal(o.after.adjustments.length, (o.before.adjustments || []).length + 1, "case " + i);
        assert.ok(v.ops.some((x) => x.entity === "transaction"), "case " + i);
        for (const x of v.ops) {
            assert.ok(["order", "transaction", "stock_batch", "inventory"].indexOf(x.entity) >= 0, "case " + i + " " + x.entity);
            if (x.entity === "transaction") assert.equal(x.after.orderId, o.entityId, "case " + i);
            if (x.kind === "delta") {
                const f = Object.keys(x.deltas); assert.equal(f.length, 1);
                const mv = x.movements || [], sumOf = (k) => mv.filter((m) => m.kind === k).reduce((a, m) => a + Math.abs(m.qty), 0);
                if (x.deltas[f[0]] === 0) assert.ok(x.entity === "inventory" && sumOf("write_off") > 0, "case " + i + ": zero only for a damaged return");
                if (x.entity === "inventory") assert.ok(sumOf("write_off") <= sumOf("sales_return"), "case " + i);
                if (x.deltas[f[0]] < 0) assert.ok(x.floors[f[0]] >= 0, "case " + i);
                assert.ok(!Object.prototype.hasOwnProperty.call(x.clamps, f[0]), "case " + i + ": no clamp on the changed field, either direction");
                if (x.entity === "inventory") for (const m of x.movements) assert.ok(["sale", "sales_return", "write_off"].indexOf(m.kind) >= 0, "case " + i);
            }
        }
    }
    assert.ok(accepted > 50, "the harness really accepts some corrupted-but-harmless requests: " + accepted);
});

// ------------------------------------------------------------------ apply: one transaction

test("B-1 a restocked return lands as ONE transaction: batch, stock, the ledger row, the order, one audit row per op, the marker, two ledger movements", async () => {
    const db = seeded();
    const r = await run(db, body(returnOps()));
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(db.store[T + "stock_batches/BAT-1"].qtyRemaining, 2);
    assert.equal(db.store[T + "inventory/PRD-001"].stock, 6);
    assert.equal(db.store[T + "orders/" + ORDER].adjustments.length, 1);
    assert.equal(db.store[T + "orders/" + ORDER].status, "completed");
    assert.equal(db.store[T + "transactions/tx-r1"].kind, "return");
    const marker = db.store[T + "audit_log/adjustOrder:dev1-a"];
    assert.equal(marker.opType, "adjustOrder");
    assert.equal(marker.opCount, 4);
    const rows = rowsOf(db);
    assert.equal(rows.length, 1, "one stock movement: the restock");
    assert.deepEqual([rows[0].data.kind, rows[0].data.qty, rows[0].data.opType, rows[0].data.productId], ["sales_return", 1, "adjustOrder", "PRD-001"]);
    assert.ok(pessimisticWrites(db.writes) <= ML.MAX_TXN_WRITES);
});

test("B-2 an exchange: the replacement leaves stock as a `sale` row, a repair batch is created, everything lands together", async () => {
    const db = seeded();
    const r = await run(db, body(exchangeOps()));
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(db.store[T + "inventory/PRD-001"].stock, 6);
    assert.equal(db.store[T + "inventory/PRD-002"].stock, 3);
    assert.equal(db.store[T + "stock_batches/BAT-2"].qtyRemaining, 0);
    assert.deepEqual(db.store[T + "stock_batches/REP-1"], { batchId: "REP-1", productId: "PRD-002", qtyReceived: 2, qtyRemaining: 0, unitCost: 0 });
    assert.equal(db.store[T + "transactions/tx-s1"].kind, "sale");
    const kinds = rowsOf(db).map((w) => [w.data.productId, w.data.kind, w.data.qty]).sort();
    assert.deepEqual(kinds, [["PRD-001", "sales_return", 1], ["PRD-002", "sale", -5]]);
});

test("B-3 the pre-F3 damaged shape is still accepted: no stock op, ledger row and order only, no movement row", async () => {
    const db = seeded();
    const r = await run(db, body([tx("tx-r1", "return"), orderOp()]));
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(db.store[T + "inventory/PRD-001"].stock, 5);
    assert.equal(db.store[T + "stock_batches/BAT-1"].qtyRemaining, 1);
    assert.equal(rowsOf(db).length, 0);
    assert.equal(db.store[T + "transactions/tx-r1"].kind, "return");
});

test("B-4 ALL OR NOTHING: added units beyond the stock on the server (another phone sold it first) refuse the WHOLE adjustment, 409 insufficient-quantity at that op, zero writes", async () => {
    const db = seeded({ [T + "inventory/PRD-002"]: { productId: "PRD-002", name: "Onion", stock: 2, price: 10 } });
    const before = JSON.stringify(db.store);
    const r = await run(db, body(exchangeOps()));
    assert.deepEqual([r.ok, r.status, r.error, r.opIndex, r.field], [false, 409, "insufficient-quantity", 5, "stock"]);
    assert.equal(db.writes.length, 0, "not one doc written, not even the restock before it");
    assert.equal(JSON.stringify(db.store), before);
});

test("B-5 a batch that cannot cover its take is refused the same way (floor 0 on qtyRemaining), zero writes", async () => {
    const db = seeded({ [T + "stock_batches/BAT-2"]: { batchId: "BAT-2", productId: "PRD-002", qtyRemaining: 1, qtyReceived: 3, unitCost: 10 } });
    const r = await run(db, body(exchangeOps()));
    assert.deepEqual([r.ok, r.status, r.error, r.opIndex, r.field], [false, 409, "insufficient-quantity", 3, "qtyRemaining"]);
    assert.equal(db.writes.length, 0);
});

test("B-6 a stale order (another phone adjusted or edited it first) is a 409 conflict on the order op, nothing written; the stock restock before it is NOT applied", async () => {
    const db = seeded({ [T + "orders/" + ORDER]: orderBefore({ customer: "Someone else", adjustments: [entry({ reason: "earlier" })] }) });
    const r = await run(db, body(returnOps()));
    assert.deepEqual([r.ok, r.status, r.error, r.conflict, r.opIndex], [false, 409, "conflict", true, 3]);
    assert.equal(db.writes.length, 0);
    assert.equal(db.store[T + "inventory/PRD-001"].stock, 5, "the restock was rolled back with the rest");
});

test("B-7 an order that is no longer on the server, or a ledger row id that already exists, is refused whole", async () => {
    const noOrder = seeded(); delete noOrder.store[T + "orders/" + ORDER];
    const r1 = await run(noOrder, body(returnOps()));
    assert.equal(r1.ok, false); assert.equal(noOrder.writes.length, 0);
    const dupe = seeded({ [T + "transactions/tx-r1"]: { txId: "tx-r1", kind: "return" } });
    const r2 = await run(dupe, body(returnOps(), "dupe"));
    assert.equal(r2.ok, false); assert.equal(dupe.writes.length, 0);
});

test("B-8 REPLAY: the same request id answers the first result and writes nothing (a lost answer resent after a relaunch)", async () => {
    const db = seeded();
    const first = await run(db, body(returnOps()));
    assert.equal(first.ok, true);
    const writesAfterFirst = db.writes.length;
    const stock = db.store[T + "inventory/PRD-001"].stock;
    const again = await run(db, body(returnOps()));
    assert.equal(again.ok, true);
    assert.equal(again.idempotentReplay, true);
    assert.deepEqual(again.results, first.results);
    assert.equal(db.writes.length, writesAfterFirst, "a replay writes nothing");
    assert.equal(db.store[T + "inventory/PRD-001"].stock, stock, "the stock moved once");
    assert.equal(db.store[T + "orders/" + ORDER].adjustments.length, 1, "one adjustment, not two");
});

test("B-9 a lying movement quantity (the ledger must agree with the stock the server APPLIED) is 409 movement-qty-mismatch, zero writes", async () => {
    const db = seeded();
    const ops = returnOps();
    ops[1] = stockDelta("PRD-001", 1);
    const v = validated(body(ops));
    // 1 unit restocked, but the validator-passed movement says 1 while the delta applied would be... forced apart by a floor clamp on the doc:
    const lie = copy(v.ops); lie[1].movements = [{ kind: "sales_return", qty: 1, reason: "", valueAtCost: 0, derived: false }]; lie[1].deltas = { stock: 2 };
    const r = await OL.applyOperation(db, { tenantId: "t1", actorUid: "u", actorRole: "manager", requestId: "adjustOrder:dev1-lie", opType: "adjustOrder",
        ops: lie, clientTimestamp: "CT", serverTimestamp: TS, now: NOW });
    assert.deepEqual([r.ok, r.status, r.error], [false, 409, "movement-qty-mismatch"]);
    assert.equal(db.writes.length, 0);
});

test("B-10 size: a 60-line exchange stays under the write ceiling and the op cap; one op over the cap is refused with operation-too-large", () => {
    const ops = [];
    for (let i = 0; i < 60; i++) { ops.push(batchDelta("B" + i, 1)); ops.push(stockDelta("P" + i, 1)); ops.push(tx("t" + i, "return")); }
    ops.push(orderOp());
    const big = OL.validateOperationRequest(body(ops));
    assert.equal(big.ok, true, JSON.stringify(big));
    const writes = ops.length * 2 + 1 + ops.filter((o) => o.entity === "inventory").length;
    assert.ok(writes <= ML.MAX_TXN_WRITES, String(writes));
    for (let i = 60; i < 70; i++) { ops.splice(ops.length - 1, 0, batchDelta("B" + i, 1), stockDelta("P" + i, 1), tx("t" + i, "return")); }
    const tooBig = OL.validateOperationRequest(body(ops));
    assert.equal(tooBig.ok, false);
    assert.equal(tooBig.error, "operation-too-large");
});

test("B-12 a damaged return: stock and batch unchanged, the ledger shows sales_return and write_off at cost, one transaction, replay adds nothing", async () => {
    const db = seeded();
    const b = body(damagedOps());
    const r = await run(db, b);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(db.store[T + "inventory/PRD-001"].stock, 5);
    assert.equal(db.store[T + "stock_batches/BAT-1"].qtyRemaining, 1);
    assert.equal(db.store[T + "orders/" + ORDER].adjustments.length, 1);
    assert.equal(db.store[T + "transactions/tx-r1"].kind, "return");
    const rows = rowsOf(db).map((w) => w.data);
    assert.deepEqual(rows.map((x) => [x.id, x.kind, x.qty, x.valueAtCost, x.reason, x.opType]), [
        ["adjustOrder:dev1-a~0~m0", "sales_return", 1, 0, "Return - order " + ORDER, "adjustOrder"],
        ["adjustOrder:dev1-a~0~m1", "write_off", -1, 30, "Returned damaged - order " + ORDER, "adjustOrder"]]);
    assert.equal(db.store[T + "audit_log/adjustOrder:dev1-a"].opCount, 3);
    assert.ok(pessimisticWrites(db.writes) <= ML.MAX_TXN_WRITES);
    const writes = db.writes.length;
    const again = await run(db, b);
    assert.deepEqual([again.ok, again.idempotentReplay], [true, true]);
    assert.equal(db.writes.length, writes);
});

test("B-13 a damaged return lands when the server stock is zero or already negative (the stock does not move)", async () => {
    for (const stock of [0, -2]) {
        const db = seeded({ [T + "inventory/PRD-001"]: { productId: "PRD-001", name: "Tomato", stock: stock, price: 30 } });
        const r = await run(db, body(damagedOps()));
        assert.equal(r.ok, true, JSON.stringify(r));
        assert.equal(db.store[T + "inventory/PRD-001"].stock, stock);
        assert.equal(rowsOf(db).length, 2);
    }
});

test("B-14 a damaged exchange needs the replacement on the shelf: stock 0 refuses the whole adjustment, no pair is written", async () => {
    const db = seeded({ [T + "inventory/PRD-001"]: { productId: "PRD-001", name: "Tomato", stock: 0, price: 30 } });
    const ops = [moves("PRD-001", -1, [back(1), off(1), sold(1)]), tx("tx-r1", "return"), tx("tx-s1", "sale"), orderOp()];
    const r = await run(db, body(ops));
    assert.deepEqual([r.ok, r.status, r.error, r.opIndex], [false, 409, "insufficient-quantity", 0]);
    assert.equal(db.writes.length, 0);
});

test("B-15 a pair whose quantities do not add up to the stock change is 409 movement-qty-mismatch, zero writes", async () => {
    for (const op of [moves("PRD-001", 0, [back(2), off(1)]), moves("PRD-001", 1, [back(1), off(1)])]) {
        const db = seeded();
        const r = await run(db, body([op, tx("tx-r1", "return"), orderOp()]));
        assert.deepEqual([r.ok, r.status, r.error], [false, 409, "movement-qty-mismatch"]);
        assert.equal(db.writes.length, 0);
    }
});

test("B-16 size: 82 damaged lines fit under the write ceiling; one more line is refused", () => {
    const build = (n) => {
        const ops = [];
        for (let i = 0; i < n; i++) ops.push(moves("P" + i, 0, [back(1), off(1)]), tx("t" + i, "return"));
        return ops.concat([orderOp()]);
    };
    const fits = build(82);
    assert.equal(OL.validateOperationRequest(body(fits)).ok, true);
    assert.ok(2 * fits.length + 1 + 2 * 82 <= ML.MAX_TXN_WRITES);
    assert.equal(OL.validateOperationRequest(body(build(83))).error, "operation-too-large");
});

// ------------------------------------------------------------------ guards

test("G-1 the order-only rules live in operationLogic.js, not in the shared validators, and no other endpoint can carry the feed or the op type", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "lib", "operationLogic.js"), "utf8");
    assert.ok(src.indexOf("function checkAdjustOrder(") > 0);
    assert.ok(/if \(opType === "adjustOrder"\) \{\s*const badAdjust = checkAdjustOrder\(ops\);/.test(src), "the check is wired into validateOperationRequest");
    const gateway = fs.readFileSync(path.join(__dirname, "..", "lib", "gatewayLogic.js"), "utf8");
    assert.ok(gateway.indexOf("adjustOrder") < 0, "the single-record validators know nothing of it");
});

test("G-2 WIRED (AO3b): exactly DataModel.qml sends the adjustOrder op and reaches the planner and the flow helper; the old local path is gone", () => {
    const root = path.join(__dirname, "..", "..", "qml");
    const hits = [];
    const reach = [];
    const old = [];
    (function walk(dir) {
        for (const name of fs.readdirSync(dir)) {
            const p = path.join(dir, name);
            if (fs.statSync(p).isDirectory()) walk(p);
            else if (/\.(qml|js)$/.test(name) && path.relative(root, dir).split(path.sep)[0] !== "helper") {
                // comments may name things; only code counts
                const text = fs.readFileSync(p, "utf8").replace(/^\s*\/\/.*$/gm, "");
                const rel = path.relative(root, p).split(path.sep).join("/");
                if (/recordOperation\(\s*["']adjustOrder["']/.test(text)) hits.push(rel);
                if (/AdjustPlan|AdjustFlow/.test(text)) reach.push(rel);
                if (/applyAdjustment|recordPriceAdjust\(\s*o,|OrderMath\.refundPerUnit/.test(text.replace(/function \w+\(/g, "("))) old.push(rel);
            }
        }
    })(root);
    assert.deepEqual(hits, ["model/DataModel.qml"], "one sender");
    assert.deepEqual(reach, ["model/DataModel.qml"], "one caller of the planner and the flow helper");
    assert.deepEqual(old, [], "no second write path for a completed-order edit");
    const dm = fs.readFileSync(path.join(root, "model", "DataModel.qml"), "utf8");
    assert.equal((dm.match(/recordOperation\(\s*["']adjustOrder["']/g) || []).length, 1, "sent from one place: the sheet and the import share it");
});
