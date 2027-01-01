"use strict";

// P1 S2e-2a: goods that left without a sale (loss, theft, destroyed, write_off, free_sample, gift) as ONE operation, opType
// "removeStock": stock, FIFO batches, one ledger row, one feed row. Server only, nothing in the app sends it yet
// (design 2026-12-31-p1-s2e2-stock-removal-design.md D1..D8). Real server code on the strict fake DB.

const test = require("node:test");
const assert = require("node:assert/strict");
const OL = require("../lib/operationLogic");
const ML = require("../lib/movementLogic");
const RP = require("../lib/rolePolicy");
const Register = require("../lib/stockRegisterMath");
const { TS, strictDb, pessimisticWrites, rowsOf } = require("./testSupport/strictDb");

const T = "tenants/t1/";
const NOW = new Date("2026-06-15T12:00:00Z");
const KINDS = ["loss", "theft", "destroyed", "write_off", "free_sample", "gift"];

const move = (kind, n, reason) => ({ kind: kind, qty: -n, reason: reason === undefined ? "broken in transit" : reason });
const stock = (n, over) => Object.assign({ kind: "delta", entity: "inventory", entityId: "PRD-001", deltas: { stock: -n },
    floors: { stock: 0 }, clamps: {}, movements: [move("loss", n)] }, over || {});
const batch = (id, n, over) => Object.assign({ kind: "delta", entity: "stock_batch", entityId: id, deltas: { qtyRemaining: -n },
    floors: { qtyRemaining: 0 }, clamps: {} }, over || {});
const feed = (over, after) => Object.assign({ kind: "mutation", entity: "activity", entityId: "act-rm1", action: "create", before: null,
    after: Object.assign({ id: "act-rm1", kind: "stock_removed", title: "Stock removed: Tomato", subtitle: "Loss · stock {{$stock}}",
        entityId: "PRD-001", read: false, dismissed: false }, after || {}) }, over || {});
const good = () => [batch("BAT-1", 2), batch("BAT-2", 1), stock(3), feed()];

let n = 0;
const body = (ops, id) => ({ requestId: id || "removeStock:dev1-" + (++n), opType: "removeStock", clientTimestamp: "CT", ops });
const refused = (ops, code, index, why) => {
    const v = OL.validateOperationRequest(body(ops));
    assert.equal(v.ok, false, "expected a refusal: " + why);
    assert.deepEqual([v.error, v.opIndex], [code, index], why + " -> " + JSON.stringify(v));
};
const bad = (ops, index, why) => refused(ops, "invalid-removal", index, why);

async function run(db, b, extra) {
    const v = OL.validateOperationRequest(b);
    assert.equal(v.ok, true, JSON.stringify(v));
    return OL.applyOperation(db, Object.assign({ tenantId: "t1", actorUid: "u-actor", actorRole: "admin", requestId: v.requestId,
        opType: v.opType, ops: v.ops, clientTimestamp: v.clientTimestamp, serverTimestamp: TS, now: NOW }, extra || {}));
}
const seeded = (more) => strictDb(Object.assign({
    [T + "inventory/PRD-001"]: { productId: "PRD-001", name: "Tomato", stock: 10, price: 30, sellingPrice: 50 },
    [T + "stock_batches/BAT-1"]: { batchId: "BAT-1", productId: "PRD-001", qtyRemaining: 2, qtyReceived: 2, unitCost: 25 },
    [T + "stock_batches/BAT-2"]: { batchId: "BAT-2", productId: "PRD-001", qtyRemaining: 8, qtyReceived: 8, unitCost: 30 },
    [T + "stock_batches/BAT-9"]: { batchId: "BAT-9", productId: "PRD-002", qtyRemaining: 8, qtyReceived: 8, unitCost: 1 }
}, more || {}));

// ---- validation ------------------------------------------------------------------------------------------------------------
test("RS-01 the op type exists and each removal kind passes, with and without batches or a feed row", () => {
    assert.ok(OL.OP_TYPES.indexOf("removeStock") >= 0);
    for (const k of KINDS) {
        for (const ops of [[stock(3, { movements: [move(k, 3)] })], good().map((o) => o.entity === "inventory" ? stock(3, { movements: [move(k, 3)] }) : o)])
            assert.equal(OL.validateOperationRequest(body(ops)).ok, true, k);
    }
    assert.deepEqual(KINDS.slice().sort(), ML.VALUE_KINDS.slice().sort(), "the removal kinds are the value kinds");
});

test("RS-02 fractional quantities pass, including float noise in the batch split; batches may cover less than the units", () => {
    assert.equal(OL.validateOperationRequest(body([batch("BAT-1", 0.1), batch("BAT-2", 0.2), stock(0.3)])).ok, true);
    assert.equal(OL.validateOperationRequest(body([batch("BAT-1", 1), stock(3)])).ok, true);
});

test("RS-03 the product decrease: increase, zero, tiny, clamp, missing or negative floor, second field are invalid-removal", () => {
    bad([stock(3, { deltas: { stock: 3 }, movements: [{ kind: "loss", qty: -3, reason: "abc" }] })], 0, "an increase");
    refused([stock(0)], "invalid-movement-qty", 0, "zero keeps the older code");
    bad([stock(1e-12)], 0, "float noise is not a removal");
    bad([stock(3, { clamps: { stock: 0 } })], 0, "a clamp");
    bad([stock(3, { floors: {} })], 0, "no floor");
    bad([stock(3, { floors: { stock: -10 } })], 0, "a negative floor");
    refused([stock(3, { floors: { stock: "0" } })], "invalid-delta-bound", 0, "a floor that is not a number (RA2b rule, earlier)");
    bad([stock(3, { deltas: { stock: -3, minStock: -1 } })], 0, "a second field");
});

test("RS-04 the movement: none, two, a sale, a receipt, an adjustment, or a quantity other than the delta are refused", () => {
    bad([stock(3, { movements: undefined })], 0, "no movement");
    bad([stock(3, { movements: [move("loss", 2), move("theft", 1)] })], 0, "two movements");
    bad([stock(3, { movements: [move("loss", 3), { kind: "sales_return", qty: 1 }] })], 0, "a second row riding behind a matching first one");
    for (const k of ["sale", "adjustment"]) bad([stock(3, { movements: [move(k, 3)] })], 0, k);
    bad([stock(3, { movements: [move("loss", 2)] })], 0, "quantity differs from the delta");
    refused([stock(3, { movements: [{ kind: "receipt", qty: -3 }] })], "invalid-movement-qty", 0, "older rule first");
});

test("RS-05 reason rule is the S2e-1 one: required except free_sample", () => {
    for (const k of ["loss", "theft", "destroyed", "write_off", "gift"])
        refused([stock(3, { movements: [move(k, 3, "  ")] })], "movement-reason-required", 0, k);
    assert.equal(OL.validateOperationRequest(body([stock(3, { movements: [move("free_sample", 3, "")] })])).ok, true);
});

test("RS-06 batch ops: increase, zero, clamp, no floor, the same batch twice, more than the units removed", () => {
    bad([batch("BAT-1", -2), stock(3)], 0, "an increase");
    bad([batch("BAT-1", 0), stock(3)], 0, "zero");
    bad([batch("BAT-1", 1, { clamps: { qtyRemaining: 0 } }), stock(3)], 0, "clamp");
    bad([batch("BAT-1", 1, { floors: {} }), stock(3)], 0, "no floor");
    bad([batch("BAT-1", 1), batch("BAT-1", 1), stock(3)], 1, "twice");
    bad([batch("BAT-1", 2), batch("BAT-2", 2), stock(3)], 0, "batches take more than the product loses");
});

test("RS-07 one product only, nothing else may ride: second product, mint, order, ledger, record mutation, no product", () => {
    bad([stock(3), stock(1, { entityId: "PRD-002" })], 1, "two products");
    bad([batch("BAT-1", 1)], 0, "batches without a product decrease");
    bad([stock(3), { kind: "delta", entity: "order", entityId: "O1", deltas: { items: -1 }, floors: {}, clamps: {} }], 1, "an order delta");
    bad([stock(3), { kind: "mutation", entity: "transaction", entityId: "tx1", action: "create", before: null, after: {} }], 1, "a ledger row");
    bad([stock(3), { kind: "mutation", entity: "inventory", entityId: "PRD-001", action: "update", before: { stock: 7 }, after: { stock: 7, price: 1 } }], 1, "a record write");
    bad([stock(3), { kind: "mutation", entity: "stock_batch", entityId: "B2", action: "create", before: null, after: {} }], 1, "a new batch");
    bad([{ kind: "mint", counter: "stock_batch", bind: "b" },
        { kind: "mutation", entity: "stock_batch", entityId: "{{b}}", action: "create", before: null, after: {} }, stock(3)], 0, "a mint");
});

test("RS-08 the feed row: its own kind, about the removed product, one only, after the product op", () => {
    for (const k of ["product_restocked", "product_added", "order"]) refused([stock(3), feed(null, { kind: k })], "invalid-activity", 1, k);
    refused([stock(3), feed(null, { entityId: "PRD-002" })], "activity-stock-missing", 1, "another product, with the stock token");
    refused([stock(3), feed(null, { entityId: "PRD-002", subtitle: "x" })], "invalid-activity", 1, "another product");
    refused([feed(), stock(3)], "activity-stock-missing", 0, "before the product op");
    refused([stock(3), feed(), feed({ entityId: "act-rm2" }, { id: "act-rm2" })], "invalid-activity", 2, "two rows");
});

test("RS-09 other operation types do not gain the stock_removed feed kind", () => {
    for (const t of ["restock", "addProduct", "completeOrder"]) {
        const v = OL.validateOperationRequest({ requestId: t + ":x", opType: t, ops: [stock(3), feed()] });
        assert.equal(v.ok, false, t);
    }
});

// ---- apply -----------------------------------------------------------------------------------------------------------------
test("RS-10 happy path: stock, batches, ONE ledger row (kind, qty, reason, cost value, actor, op) and one stamped feed row", async () => {
    const db = seeded();
    const out = await run(db, body(good(), "removeStock:dev1-h"));
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.equal(db.store[T + "inventory/PRD-001"].stock, 7);
    assert.equal(db.store[T + "stock_batches/BAT-1"].qtyRemaining, 0);
    assert.equal(db.store[T + "stock_batches/BAT-2"].qtyRemaining, 7);
    const rows = rowsOf(db).map((w) => w.data);
    assert.equal(rows.length, 1);
    const r = rows[0];
    assert.deepEqual([r.kind, r.qty, r.reason, r.valueAtCost, r.productId, r.productName, r.actorUid, r.actorRole, r.opType, r.derived],
        ["loss", -3, "broken in transit", 90, "PRD-001", "Tomato", "u-actor", "admin", "removeStock", false]);
    const act = db.store[T + "activity_log/act-rm1"];
    assert.deepEqual([act.subtitle, act.actorUid, act.timestamp], ["Loss · stock 7", "u-actor", NOW.toISOString()]);
    assert.ok(pessimisticWrites(db.writes) <= ML.MAX_TXN_WRITES);
});

test("RS-11 the same request again is a replay: same results, nothing moves twice", async () => {
    const db = seeded();
    const b = body(good(), "removeStock:dev1-replay");
    const first = await run(db, b);
    const writes = db.writes.length;
    const again = await run(db, b);
    assert.deepEqual([again.ok, again.idempotentReplay, again.results], [true, true, first.results]);
    assert.equal(db.writes.length, writes);
});

const nothingWritten = async (db, ops, error, status, opIndex, why) => {
    const out = await run(db, body(ops));
    assert.deepEqual([out.ok, out.error, out.status, out.opIndex], [false, error, status, opIndex], why + " -> " + JSON.stringify(out));
    assert.equal(db.writes.length, 0, why + ": zero writes");
};

test("RS-12 refused at apply, with ZERO writes: not enough stock, not enough in a batch, missing batch or product", async () => {
    await nothingWritten(seeded(), [stock(11)], "insufficient-quantity", 409, 0, "stock");
    await nothingWritten(seeded(), [batch("BAT-1", 3), stock(3)], "insufficient-quantity", 409, 0, "batch");
    await nothingWritten(seeded(), [batch("NOPE", 1), stock(3)], "not-found", 404, 0, "batch gone");
    await nothingWritten(seeded(), [stock(1, { entityId: "NOPE" })], "not-found", 404, 0, "product gone");
});

test("RS-13 D4: another product's batch, or a batch with no productId, is refused and nothing is written", async () => {
    await nothingWritten(seeded(), [batch("BAT-1", 1), batch("BAT-9", 1), stock(3)], "invalid-removal", 400, 1, "other product");
    await nothingWritten(seeded({ [T + "stock_batches/OLD"]: { batchId: "OLD", qtyRemaining: 5 } }),
        [batch("OLD", 1), stock(3)], "invalid-removal", 400, 0, "no productId");
});

test("RS-14 apply without a product op (applyOperation called alone) drains no batch", async () => {
    const db = seeded();
    const out = await OL.applyOperation(db, { tenantId: "t1", actorUid: "u", actorRole: "admin", requestId: "removeStock:x",
        opType: "removeStock", serverTimestamp: TS, ops: [Object.assign({ collection: "stock_batches" }, batch("BAT-1", 1))] });
    assert.equal(out.error, "invalid-removal");
    assert.equal(db.writes.length, 0);
});

test("RS-15 value uses the product cost, not the client's figure or the batch cost; no cost stamps 0", async () => {
    const db = seeded();
    await run(db, body([batch("BAT-1", 1), stock(1, { movements: [Object.assign(move("theft", 1), { valueAtCost: 99999 })] })]));
    assert.equal(rowsOf(db)[0].data.valueAtCost, 30);
    const free = seeded({ [T + "inventory/PRD-001"]: { productId: "PRD-001", name: "Tomato", stock: 10 } });
    await run(free, body([stock(1)]));
    assert.equal(rowsOf(free)[0].data.valueAtCost, 0);
});

test("RS-16 the stock register reads the row back under its own kind and still balances", async () => {
    const held = { id: "r0", productId: "PRD-001", kind: "receipt", qty: 10, serverTimestamp: "2026-05-01T00:00:00.000Z" };
    for (const kind of KINDS) {
        const db = seeded();
        await run(db, body([batch("BAT-1", 2), stock(2, { movements: [move(kind, 2)] })]));
        const row = Object.assign({}, rowsOf(db)[0].data, { serverTimestamp: NOW });
        const win = Register.parseWindow("2026-06-01T00:00:00.000Z", "2026-07-01T00:00:00.000Z");
        const p = Register.buildRegister([held, row], [db.store[T + "inventory/PRD-001"]], win).products[0];
        assert.deepEqual([p.opening, p.kinds[kind].out, p.closing, p.reconciles], [10, 2, 8, true], kind);
    }
});

test("RS-17 monkey: 1500 seeded random removals. Accepted ones conserve units exactly; refused ones write nothing", async () => {
    let seed = 7;
    const rnd = (k) => { seed = (seed * 48271) % 2147483647; return seed % k; };
    let applied = 0, rejected = 0;
    for (let i = 0; i < 1500; i++) {
        const units = rnd(14) - 1, a = rnd(4) - (rnd(9) === 0 ? 1 : 0), b = rnd(10);
        const ops = [];
        if (a !== 0) ops.push(batch("BAT-1", a));
        if (b !== 0) ops.push(batch(rnd(20) === 0 ? "BAT-9" : "BAT-2", b));
        const reason = rnd(8) === 0 ? "" : "counted short";
        ops.push(stock(units, { movements: [move(KINDS[rnd(6)], rnd(12) === 0 ? units + 1 : units, reason)] }));
        const db = seeded();
        const v = OL.validateOperationRequest(body(ops));
        const out = v.ok ? await run(db, body(ops)) : v;
        if (!out.ok) { rejected++; assert.equal(db.writes.length, 0, JSON.stringify(ops)); continue; }
        applied++;
        const left = db.store[T + "inventory/PRD-001"].stock;
        const taken = (2 - db.store[T + "stock_batches/BAT-1"].qtyRemaining) + (8 - db.store[T + "stock_batches/BAT-2"].qtyRemaining);
        assert.equal(left, 10 - units);
        assert.ok(left >= 0 && taken <= units && taken >= 0, JSON.stringify(ops));
        assert.equal(db.store[T + "stock_batches/BAT-9"].qtyRemaining, 8);
        assert.deepEqual(rowsOf(db).map((w) => w.data.qty), [-units]);
    }
    assert.ok(applied > 150 && rejected > 150, applied + " applied, " + rejected + " refused: both sides are exercised");
});

// ---- role (D7, D8) ---------------------------------------------------------------------------------------------------------
test("RS-18 removeStock needs manageInventory: owner and admin only, fail closed", () => {
    const ops = OL.validateOperationRequest(body(good())).ops;
    for (const role of ["owner", "admin"]) assert.equal(RP.operationDenied(role, "removeStock", ops), null, role);
    for (const role of ["manager", "staff", "", "root", undefined]) assert.equal(RP.operationDenied(role, "removeStock", ops), "manageInventory", String(role));
});

test("RS-19 D8: a removal kind is refused on every other door without manageInventory", () => {
    // the seller's own order completing: legal in every way, so only the removal rule is left to refuse the delta before it
    const order = { kind: "mutation", entity: "order", entityId: "O1", action: "update", before: { orderId: "O1", staffId: "s1", status: "pending" },
        after: { orderId: "O1", staffId: "s1", status: "completed" } };
    for (const k of KINDS) {
        const delta = { kind: "delta", entity: "inventory", entityId: "PRD-001", deltas: { stock: -1 }, movements: [move(k, 1)] };
        for (const role of ["owner", "admin"]) assert.equal(RP.writeDenied(role, delta), null, role + " " + k);
        for (const role of ["manager", "staff", "junk"]) {
            assert.equal(RP.writeDenied(role, delta), "manageInventory", role + " " + k);
            for (const t of ["completeOrder", "createOrder", "brandNew"])
                assert.equal(RP.operationDenied(role, t, [delta, order], ["s1"]), t === "brandNew" && role !== "manager" ? "orderOp" : "manageInventory", role + " " + k + " " + t);
        }
    }
});

test("RS-20 what stays open: a sale, a derived row, a return, and a manager's damaged-return write_off inside adjustOrder", () => {
    const d = (movements) => ({ kind: "delta", entity: "inventory", entityId: "p", deltas: { stock: -1 }, movements });
    for (const role of ["owner", "admin", "manager", "staff"]) {
        for (const m of [undefined, [], [move("sale", 1)], [null]]) {
            // RA2b-2: staff touch stock only as part of a completion; the removal rule adds nothing to these rows
            assert.equal(RP.writeDenied(role, d(m), { inCompletion: true }), null, role + " " + JSON.stringify(m));
            assert.equal(RP.writeDenied(role, d(m)), role === "staff" ? "stockOutsideSale" : null, role + " " + JSON.stringify(m));
        }
    }
    const pair = [{ kind: "delta", entity: "inventory", entityId: "p", deltas: { stock: 0 }, movements: [{ kind: "sales_return", qty: 1 }, move("write_off", 1)] }];
    assert.equal(RP.operationDenied("manager", "adjustOrder", pair), null);
    assert.equal(RP.operationDenied("staff", "adjustOrder", pair), "adjustOrders");
});
