"use strict";

// RV1: reopening a COMPLETED order is ONE operation (opType "reopenOrder"): the units go back to batches and stock, the
// reversing ledger rows and the order update, in one transaction. Server half only; nothing in the app sends it yet
// (design 2026-12-30-reopen-order-atomic-operation-design.md). The real server code runs on the strict fake DB.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const OL = require("../lib/operationLogic");
const { TS, strictDb, rowsOf } = require("./testSupport/strictDb");

const T = "tenants/t1/";
const NOW = new Date("2026-06-15T12:00:00Z");
const ORDER = "ORD-001";

const line = (over) => Object.assign({ productId: "PRD-001", name: "Tomato", price: 50, quantity: 2,
    consumption: [{ batchId: "BAT-1", supplierId: "SUP-1", qtyConsumed: 2, unitCost: 30 }] }, over || {});
const orderBefore = (over) => Object.assign({ orderId: ORDER, customer: "Asha", status: "completed", completionEpoch: 1,
    total: 100, adjustments: [], products: [line()] }, over || {});
const cleared = (lines) => lines.map((l) => Object.assign({}, l, { consumption: [] }));
const orderAfter = (before, over) => Object.assign({}, before, { status: "pending", products: cleared(before.products || []) }, over || {});

const batchDelta = (id, n, over) => Object.assign({ kind: "delta", entity: "stock_batch", entityId: id,
    deltas: { qtyRemaining: n }, floors: {}, clamps: {} }, over || {});
const stockDelta = (id, n, over) => Object.assign({ kind: "delta", entity: "inventory", entityId: id, deltas: { stock: n },
    floors: {}, clamps: {}, movements: [{ kind: "sales_return", qty: n, reason: "Order reopened - order " + ORDER }] }, over || {});
const repair = (id, after) => ({ kind: "mutation", entity: "stock_batch", entityId: id, action: "create", before: null,
    after: Object.assign({ batchId: id, productId: "PRD-001", qtyReceived: 1, qtyRemaining: 1, unitCost: 0 }, after || {}) });
const tx = (id, qty, over) => ({ kind: "mutation", entity: "transaction", entityId: id, action: "create", before: null,
    after: Object.assign({ txId: id, kind: "return", orderId: ORDER, productId: "PRD-001", quantity: -qty, total: -50 * qty,
        reason: "reopened", note: "Completed by mistake" }, over || {}) });
const orderOp = (before, after, over) => Object.assign({ kind: "mutation", entity: "order", entityId: ORDER, action: "update",
    before: before || orderBefore(), after: after || orderAfter(before || orderBefore()) }, over || {});
const reopenOps = () => [batchDelta("BAT-1", 2), stockDelta("PRD-001", 2), tx("tx-r1", 2), orderOp()];

const body = (ops, id) => ({ requestId: "reopenOrder:dev1-" + (id || "a"), opType: "reopenOrder", clientTimestamp: "CT", ops });
const check = (ops) => OL.validateOperationRequest(body(ops));
const accepted = (ops, why) => { const v = check(ops); assert.equal(v.ok, true, why + " -> " + JSON.stringify(v)); return v; };
const refused = (ops, index, why, code) => {
    const v = check(ops);
    assert.equal(v.ok, false, "expected a refusal: " + why);
    assert.deepEqual([v.error, v.opIndex], [code || "invalid-reopen", index], why + " -> " + JSON.stringify(v));
};
const withOrder = (before, after) => [batchDelta("BAT-1", 2), stockDelta("PRD-001", 2), tx("tx-r1", 2), orderOp(before, after)];
const without = (i) => reopenOps().filter((_, k) => k !== i);

// ------------------------------------------------------------------ shape: accepted
test("RV-01 reopenOrder is an op type, in its own request-id namespace", () => {
    assert.ok(OL.OP_TYPES.indexOf("reopenOrder") >= 0);
    const v = OL.validateOperationRequest(Object.assign(body(reopenOps()), { requestId: "adjustOrder:x" }));
    assert.equal(v.error, "invalid-request-id");
});

test("RV-02 accepted: the plain reopen, to processing, a deleted product (ledger row, no stock), a repair batch, fewer batch units", () => {
    accepted(reopenOps(), "plain");
    accepted(withOrder(orderBefore(), orderAfter(orderBefore(), { status: "processing" })), "processing");
    accepted([tx("tx-r1", 2), orderOp()], "deleted product: nothing to restock");
    accepted([batchDelta("BAT-1", 1), repair("REP-1"), stockDelta("PRD-001", 2), tx("tx-r1", 2), orderOp()], "repair batch");
    accepted([stockDelta("PRD-001", 2), tx("tx-r1", 2), orderOp()], "no batch");
});

test("RV-03 accepted: two lines of one product, two products, a line with no productId, a fractional quantity, an order with no lines left", () => {
    const two = orderBefore({ products: [line(), line({ quantity: 3, price: 40 })] });
    accepted([batchDelta("BAT-1", 5), stockDelta("PRD-001", 5), tx("a", 2), tx("b", 3), orderOp(two)], "two lines one product");
    const mixed = orderBefore({ products: [line(), line({ productId: "PRD-002", quantity: 1 }), line({ productId: "", quantity: 4 })] });
    accepted([stockDelta("PRD-001", 2), stockDelta("PRD-002", 1), tx("a", 2), tx("b", 1, { productId: "PRD-002" }),
              tx("c", 4, { productId: "" }), orderOp(mixed)], "mixed");
    const frac = orderBefore({ products: [line({ quantity: 0.1 }), line({ quantity: 0.2 })] });
    accepted([stockDelta("PRD-001", 0.3), tx("a", 0.1), tx("b", 0.2), orderOp(frac)], "0.1 + 0.2");
    accepted([orderOp(orderBefore({ products: [] }))], "every unit was already returned");
    accepted([orderOp(orderBefore({ products: [line({ quantity: 0 })] }))], "zero quantity line");
    const legacyQty = orderBefore({ products: [{ productId: "PRD-001", qty: 2 }] });
    accepted([stockDelta("PRD-001", 2), tx("a", 2), orderOp(legacyQty)], "legacy qty field");
    const noEpoch = orderBefore({ completionEpoch: undefined });
    delete noEpoch.completionEpoch;
    delete noEpoch.adjustments;
    accepted(withOrder(noEpoch, orderAfter(noEpoch, { completionEpoch: 0, adjustments: [] })), "order older than both fields");
});

// ------------------------------------------------------------------ shape: refused
test("RV-04 only order, ledger, stock and batch: no second order, mint, supplier, feed row or whole-record stock write", () => {
    refused(reopenOps().concat([orderOp()]), 4, "second order");
    refused([stockDelta("PRD-001", 2), tx("tx-r1", 2)], 0, "no order");
    for (const [what, op] of [["supplier", { kind: "mutation", entity: "supplier", entityId: "SUP-1", action: "create", before: null, after: { id: "SUP-1" } }],
                              ["staff", { kind: "mutation", entity: "staff", entityId: "S1", action: "delete", before: {}, after: null }],
                              ["whole inventory", { kind: "mutation", entity: "inventory", entityId: "PRD-001", action: "update", before: {}, after: { stock: 99 } }]])
        refused(reopenOps().concat([op]), 4, what);
    const act = { kind: "mutation", entity: "activity", entityId: "act-1", action: "create", before: null, after: {} };
    refused(reopenOps().concat([act]), 4, "feed row", "unsupported-entity");
});

test("RV-05 the order goes completed -> pending or processing and keeps its id, epoch and adjustment history", () => {
    for (const status of ["completed", "cancelled", "out of stock", "", undefined])
        refused(withOrder(orderBefore(), orderAfter(orderBefore(), { status })), 3, "after " + status);
    for (const status of ["pending", "processing", undefined])
        refused(withOrder(orderBefore({ status })), 3, "before " + status);
    refused(withOrder(orderBefore(), orderAfter(orderBefore(), { orderId: "ORD-002" })), 3, "id changed");
    for (const completionEpoch of [0, 2, "1", null, undefined])
        refused(withOrder(orderBefore(), orderAfter(orderBefore(), { completionEpoch })), 3, "epoch " + completionEpoch);
    const adj = orderBefore({ adjustments: [{ reason: "return" }] });
    accepted(withOrder(adj), "history kept");
    for (const adjustments of [[], [{ reason: "other" }], [{ reason: "return" }, {}], {}, null])
        refused(withOrder(adj, orderAfter(adj, { adjustments })), 3, "history " + JSON.stringify(adjustments));
    refused(withOrder(orderBefore(), orderAfter(orderBefore(), { adjustments: {} })), 3, "object is not an empty array");
});

test("RV-06 the reopened lines hold no batch lineage", () => {
    for (const products of [[line()], [line({ consumption: "x" })], [null], ["x"], "x", undefined, null])
        refused(withOrder(orderBefore(), orderAfter(orderBefore(), { products })), 3, JSON.stringify(products));
    accepted(withOrder(orderBefore(), orderAfter(orderBefore(), { products: [{ productId: "PRD-001", quantity: 9 }] })), "no field at all");
});

test("RV-07 order op must be an update with object before/after, and unreadable lines are refused, never thrown", () => {
    refused(withOrder().slice(0, 3).concat([orderOp(null, null, { action: "create", before: null })]), 3, "create");
    refused(withOrder().slice(0, 3).concat([orderOp(null, null, { action: "create" })]), 3, "create carrying a before");
    refused(withOrder().slice(0, 3).concat([orderOp(null, null, { action: "delete" })]), 3, "delete carrying before and after");
    for (const bad of [[], "x", 5]) {
        refused(withOrder().slice(0, 3).concat([orderOp(null, null, { after: bad })]), 3, "after " + bad, "invalid-after");
    }
    for (const products of ["x", {}, [null], [5], [line({ quantity: "2" })], [line({ quantity: NaN })], [line({ quantity: null, qty: {} })]])
        refused(withOrder(orderBefore({ products }), orderAfter(orderBefore())), 3, "before lines " + JSON.stringify(products));
});

test("RV-08 the ledger reverses EXACTLY the units on the order, per product", () => {
    refused(without(2), 2, "no ledger row");
    refused([batchDelta("BAT-1", 2), stockDelta("PRD-001", 2), tx("tx-r1", 1), orderOp()], 3, "too few units");
    refused([batchDelta("BAT-1", 2), stockDelta("PRD-001", 2), tx("tx-r1", 3), orderOp()], 3, "too many units");
    refused(reopenOps().slice(0, 3).concat([tx("tx-r2", 2), orderOp()]), 4, "reversed twice");
    refused([tx("tx-r1", 2), tx("x", 1, { productId: "PRD-009" }), orderOp()], 2, "a product that is not on the order");
    refused([tx("tx-r1", 2), tx("x", 1), orderOp(orderBefore({ products: [] }))], 2, "rows for an order with no lines");
});

test("RV-09 a ledger row is an append of a return naming this order and itself", () => {
    for (const [what, over] of [["kind sale", { kind: "sale" }], ["kind price_adjust", { kind: "price_adjust" }], ["other order", { orderId: "ORD-002" }],
                                ["other id", { txId: "zz" }], ["positive", { quantity: 2 }], ["zero", { quantity: 0 }], ["string", { quantity: "-2" }],
                                ["object productId", { productId: {} }]])
        refused([tx("tx-r1", 2, over), orderOp()], 0, what);
    for (const over of [{ action: "update", before: {} }, { action: "delete", before: {}, after: null }, { before: {} }])
        refused([Object.assign(tx("tx-r1", 2), over), orderOp()], 0, JSON.stringify(over));
    for (const after of [null, []])   // the older generic guard answers first
        refused([Object.assign(tx("tx-r1", 2), { after }), orderOp()], 0, "after " + JSON.stringify(after), "invalid-after");
});

test("RV-10 stock only goes UP, by sales_return, never above what the order held", () => {
    const rows = [tx("tx-r1", 2), orderOp()];
    const noRows = (n, over) => { const op = stockDelta("PRD-001", n, over); delete op.movements; return op; };
    const mv = (...list) => ({ movements: list.map(([kind, qty]) => ({ kind, qty, reason: "because" })) });
    for (const [what, op, code] of [
        ["down", stockDelta("PRD-001", -1, Object.assign({ floors: { stock: 0 } }, mv(["sale", -1])))],
        ["zero", stockDelta("PRD-001", 0, mv(["sales_return", 1], ["adjustment", -1]))],
        ["over", stockDelta("PRD-001", 3)],
        ["product not on the order", stockDelta("PRD-002", 1)],
        ["empty movements", stockDelta("PRD-001", 2, { movements: [] }), "invalid-movements"],
        ["other field", noRows(1, { deltas: { price: 1 } })],
        ["two fields", stockDelta("PRD-001", 2, { deltas: { stock: 2, price: 1 } })],
        ["clamp", stockDelta("PRD-001", 2, { clamps: { stock: 500 } })],
        ["adjustment row", stockDelta("PRD-001", 2, mv(["adjustment", 2]))],
        ["receipt row", stockDelta("PRD-001", 2, mv(["receipt", 2]))],
        ["write_off mixed in", stockDelta("PRD-001", 2, mv(["sales_return", 3], ["write_off", -1]))]])
        refused([op].concat(rows), 0, what, code);
    refused([stockDelta("PRD-001", 1), stockDelta("PRD-001", 1), stockDelta("PRD-001", 1)].concat(rows), 2, "split ops cannot exceed the order");
});

test("RV-11 batches only get units back, together at most the order's, and a repair batch names a product on the order", () => {
    const rows = [tx("tx-r1", 2), orderOp()];
    for (const [what, op] of [
        ["down", batchDelta("BAT-1", -1, { floors: { qtyRemaining: 0 } })], ["zero", batchDelta("BAT-1", 0)], ["over", batchDelta("BAT-1", 3)],
        ["clamp", batchDelta("BAT-1", 1, { clamps: { qtyRemaining: 9 } })],
        ["other field", batchDelta("BAT-1", 1, { deltas: { qtyReceived: 1 } })],
        ["repair other product", repair("R", { productId: "PRD-002" })], ["repair no product", repair("R", { productId: "" })],
        ["repair empty", repair("R", { qtyRemaining: 0 })], ["repair negative", repair("R", { qtyRemaining: -1 })],
        ["repair string", repair("R", { qtyRemaining: "1" })], ["repair too big", repair("R", { qtyRemaining: 3 })],
        ["repair other id", repair("R", { batchId: "Q" })],
        ["batch update", Object.assign(repair("R"), { action: "update", before: {} })],
        ["batch delete", Object.assign(repair("R"), { action: "delete", before: {}, after: null })]])
        refused([op].concat(rows), 0, what);
    refused([Object.assign(repair("R"), { after: null })].concat(rows), 0, "repair null", "invalid-after");
    const loose = orderBefore({ products: [line(), line({ productId: "", quantity: 1 })] });
    refused([repair("R", { productId: "" }), tx("a", 2), tx("b", 1, { productId: "" }), orderOp(loose)], 0, "repair for the no-product line");
    refused([batchDelta("BAT-1", 2), repair("R")].concat(rows), 1, "delta plus repair over the order");
});

test("RV-12 MONKEY: 3000 corrupted requests never throw, and whatever is accepted still keeps every invariant", () => {
    let seed = 20261230;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
    const junk = [undefined, null, 0, 1, -1, 2, 99, "", "completed", "pending", "PRD-001", "sales_return", "return", {}, [], [null], true];
    const paths = (o, at, out) => {
        for (const k of Object.keys(o)) { out.push(at.concat(k)); if (o[k] && typeof o[k] === "object") paths(o[k], at.concat(k), out); }
        return out;
    };
    let ok = 0;
    for (let i = 0; i < 3000; i++) {
        const ops = JSON.parse(JSON.stringify(reopenOps()));
        for (let m = 1 + rnd(2); m > 0; m--) {
            const all = paths(ops, [], []);
            const p = all[rnd(all.length)];
            let node = ops;
            for (const k of p.slice(0, -1)) node = node[k];
            node[p[p.length - 1]] = junk[rnd(junk.length)];
        }
        let v;
        assert.doesNotThrow(() => { v = check(ops); }, "case " + i);
        if (!v.ok) continue;
        ok++;
        const order = v.ops.filter((o) => o.entity === "order");
        assert.equal(order.length, 1, "case " + i);
        assert.equal(order[0].before.status, "completed");
        assert.ok(["pending", "processing"].indexOf(order[0].after.status) >= 0);
        const held = (order[0].before.products || []).reduce((s, l) => s + Math.max(0, l.quantity !== undefined && l.quantity !== null ? l.quantity : (l.qty || 0)), 0);
        const back = v.ops.filter((o) => o.entity === "transaction").reduce((s, o) => s - o.after.quantity, 0);
        assert.ok(Math.abs(held - back) < 1e-6, "case " + i + " ledger " + held + " " + back);
        for (const o of v.ops) if (o.entity === "transaction") assert.ok(o.after.reason === "reopened" && o.after.note.trim().length >= 3, "case " + i);
        for (const o of v.ops) if (o.kind === "delta") assert.ok(Object.values(o.deltas).every((n) => n > 0 && n <= held), "case " + i);
        for (const o of v.ops) if (o.entity === "inventory")
            assert.ok(o.movements.length > 0 && o.movements.every((m) => m.kind === "sales_return"), "case " + i + " movements " + JSON.stringify(o.movements));
    }
    assert.ok(ok > 30, "the harness accepts some harmless corruptions: " + ok);
});

test("RV-19 every return row is marked \"reopened\" (the history label) and carries the typed reason in note (Q-RV-3)", () => {
    const rows = (over) => [tx("tx-r1", 2, over), orderOp()];
    for (const note of [undefined, null, "", "   ", "ab", " a b ", "\u200b\u200b\u200b\u200b", 12345, ["typed"], "x".repeat(501)])
        refused(rows({ note }), 0, "note " + JSON.stringify(note));
    for (const reason of [undefined, "", "Reopened", "return", "Completed by mistake"])
        refused(rows({ reason }), 0, "reason " + reason);
    for (const note of ["abc", "गलती से", "x".repeat(500)])
        accepted(rows({ note }), "note length " + note.length);
    refused([tx("a", 1), tx("b", 1, { note: "" }), orderOp()], 1, "the second row too");
});

// PR #248 review: without `movements` the engine derives the ledger row itself, and for this op type that row is `adjustment`
test("RV-20 a stock credit must name its sales_return movement: omitted, null or undefined is refused", () => {
    for (const movements of [undefined, null]) {
        const op = stockDelta("PRD-001", 2, { movements });
        refused([op, tx("tx-r1", 2), orderOp()], 0, "movements " + movements);
    }
    const omitted = stockDelta("PRD-001", 2);
    delete omitted.movements;
    refused([batchDelta("BAT-1", 2), omitted, tx("tx-r1", 2), orderOp()], 1, "omitted");
});

test("RV-21 no mint of any counter rides along", () => {
    for (const counter of ["order", "product", "supplier", "stock_batch"]) {
        const mint = { kind: "mint", counter, bind: "x" };
        refused([mint, tx("tx-r1", 2, { note: "because {{x}}" }), orderOp()], 0, counter);
    }
});

test("RV-22 repair batches are bounded per product, not only in total", () => {
    const two = orderBefore({ products: [line(), line({ productId: "PRD-002", quantity: 3 })] });
    const rows = [tx("a", 2), tx("b", 3, { productId: "PRD-002" }), orderOp(two)];
    accepted([repair("R1", { qtyRemaining: 2 }), repair("R2", { productId: "PRD-002", qtyRemaining: 3 })].concat(rows), "each at its own units");
    refused([repair("R1", { qtyRemaining: 3 })].concat(rows), 0, "one repair over its product");
    refused([repair("R1", { qtyRemaining: 2 }), repair("R2", { qtyRemaining: 1 })].concat(rows), 1, "two repairs of one product");
    const frac = orderBefore({ products: [line({ quantity: 0.3 })] });   // 0.1 + 0.2 is a hair ABOVE 0.3
    accepted([repair("R1", { qtyRemaining: 0.1 }), repair("R2", { qtyRemaining: 0.2 }), tx("a", 0.3), orderOp(frac)], "float noise");
});

// ------------------------------------------------------------------ apply: one transaction
const seeded = (more) => strictDb(Object.assign({
    [T + "orders/" + ORDER]: orderBefore(),
    [T + "inventory/PRD-001"]: { name: "Tomato", stock: 5, price: 30 },
    [T + "stock_batches/BAT-1"]: { batchId: "BAT-1", productId: "PRD-001", qtyRemaining: 1, unitCost: 30 }
}, more || {}));
const run = (db, b) => {
    const v = OL.validateOperationRequest(b);
    assert.equal(v.ok, true, JSON.stringify(v));
    return OL.applyOperation(db, { tenantId: "t1", actorUid: "u", actorRole: "manager", requestId: v.requestId, opType: v.opType,
        ops: v.ops, clientTimestamp: v.clientTimestamp, now: NOW, serverTimestamp: TS });
};
const stock = (db) => db.store[T + "inventory/PRD-001"].stock;
const batch = (db) => db.store[T + "stock_batches/BAT-1"].qtyRemaining;

test("RV-13 a reopen lands the batch, the stock, the ledger row and the order together, with one sales_return movement", async () => {
    const db = seeded();
    const r = await run(db, body(reopenOps()));
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual([stock(db), batch(db)], [7, 3]);
    const o = db.store[T + "orders/" + ORDER];
    assert.deepEqual([o.status, o.completionEpoch, o.products[0].consumption], ["pending", 1, []]);
    assert.equal(db.store[T + "transactions/tx-r1"].quantity, -2);
    assert.equal(db.store[T + "audit_log/reopenOrder:dev1-a"].opCount, 4);
    assert.deepEqual(rowsOf(db).map((w) => [w.data.kind, w.data.qty, w.data.opType]), [["sales_return", 2, "reopenOrder"]]);
});

test("RV-14 REPLAY of the same request id moves nothing twice", async () => {
    const db = seeded();
    await run(db, body(reopenOps()));
    const again = await run(db, body(reopenOps()));
    assert.equal(again.ok, true);
    assert.equal(again.idempotentReplay, true);
    assert.deepEqual([stock(db), batch(db)], [7, 3]);
});

test("RV-15 a second phone reopening the same order is 409 conflict and writes NOTHING, not even its stock (the phantom-stock bug)", async () => {
    const db = seeded();
    await run(db, body(reopenOps(), "phone1"));
    const r = await run(db, body([batchDelta("BAT-1", 2), stockDelta("PRD-001", 2), tx("tx-r2", 2), orderOp()], "phone2"));
    assert.deepEqual([r.ok, r.status, r.error, r.opIndex], [false, 409, "conflict", 3]);
    assert.deepEqual([stock(db), batch(db)], [7, 3]);
    assert.equal(db.store[T + "transactions/tx-r2"], undefined);
});

test("RV-16 ALL OR NOTHING: an order the server never saw completed, a missing batch, a taken ledger id, a lying movement", async () => {
    const cases = [
        ["completion still queued", seeded({ [T + "orders/" + ORDER]: orderBefore({ status: "pending" }) }), reopenOps(), "conflict"],
        ["missing batch", seeded(), [batchDelta("GONE", 2), stockDelta("PRD-001", 2), tx("tx-r1", 2), orderOp()], "not-found"],
        ["taken ledger id", seeded({ [T + "transactions/tx-r1"]: { txId: "tx-r1" } }), reopenOps(), "conflict"],
        ["lying movement", seeded(), [stockDelta("PRD-001", 2, { movements: [{ kind: "sales_return", qty: 1, reason: "r" }] }), tx("tx-r1", 2), orderOp()], "movement-qty-mismatch"]];
    for (const [what, db, ops, error] of cases) {
        const r = await run(db, body(ops));
        assert.equal(r.ok, false, what);
        assert.equal(r.error, error, what);
        assert.deepEqual([stock(db), batch(db), rowsOf(db).length], [5, 1, 0], what);
        assert.equal(db.store[T + "audit_log/reopenOrder:dev1-a"], undefined, what);
    }
});

test("RV-17 reopen, then the other phone's stale reopen after a re-completion, is still refused", async () => {
    const db = seeded();
    await run(db, body(reopenOps(), "first"));
    db.store[T + "orders/" + ORDER] = orderBefore({ completionEpoch: 2 });
    const r = await run(db, body(reopenOps(), "late"));
    assert.equal(r.error, "conflict");
    assert.equal(stock(db), 7);
});

test("RV-18 DORMANT guard: only the planner and its keys name reopenOrder, and nothing imports the planner (replace with a wiring guard in RV3)", () => {
    const hits = [], importers = [];
    (function walk(dir) {
        for (const name of fs.readdirSync(dir)) {
            const p = path.join(dir, name);
            if (fs.statSync(p).isDirectory()) { walk(p); continue; }
            if (!/\.(qml|js)$|^qmldir$/.test(name)) continue;
            const text = fs.readFileSync(p, "utf8");
            if (["FailureCause.js", "ReopenPlan.js", "OperationKeys.js"].indexOf(name) < 0 && text.indexOf("reopenOrder") >= 0) hits.push(name);
            if (name !== "ReopenPlan.js" && text.indexOf("ReopenPlan") >= 0) importers.push(name);
        }
    })(path.join(__dirname, "..", "..", "qml"));
    assert.deepEqual([hits, importers], [[], []]);
});
