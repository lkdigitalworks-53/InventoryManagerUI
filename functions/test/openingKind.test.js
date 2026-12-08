"use strict";

// P1 F4a (design docs/superpowers/specs/2026-12-08-p1-f4a-opening-kind-design.md, CA-3): ledger kind `opening` (stock a
// vendor already held when the product was created) and the `stockKind` field of an inventory CREATE that names it.
// Server half plus the client mirror; nothing in the app sends `stockKind` yet (F4b does).
// Real logic, STRICT fake Firestore (testSupport/strictDb), the real index.js handlers through the harness.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const G = require("../lib/gatewayLogic");
const B = require("../lib/batchMutationLogic");
const O = require("../lib/operationLogic");
const M = require("../lib/movementLogic");
const Reg = require("../lib/stockRegisterMath");
const { TS, strictDb, rowsOf } = require("./testSupport/strictDb");
const { installMocks, seedHappyPathAuth, mockReq, mockRes } = require("./testSupport/handlerHarness");

const T = "tenants/t1/";
const NOW = new Date("2026-06-15T12:00:00Z");

// The client helpers, loaded the way the phone loads them (a `.pragma library` file, no imports).
function loadHelper(name, exportsList) {
    const src = fs.readFileSync(path.join(__dirname, "..", "..", "qml", "helper", name), "utf8");
    assert.match(src, /^\.pragma library\s*$/m, name + " must stay a pragma library file");
    const ctx = {};
    vm.runInNewContext(src.replace(/^\.pragma library\s*$/m, "") + "\nthis.api = { " + exportsList + " };", ctx);
    return ctx.api;
}
const plain = (v) => JSON.parse(JSON.stringify(v));
const SMH = loadHelper("StockMovements.js", "KIND_DIRECTION, SERVER_ONLY_KINDS, STOCK_KINDS, HINT_KINDS, stockKindProblem, validate, validateKindHint");
const SRM = loadHelper("StockRegisterModel.js", "KINDS, KIND_LABELS, detailLines");

const mut = (over) => Object.assign({ entity: "inventory", entityId: "p1", action: "create", requestId: "req-k1",
    before: null, after: { stock: 12, name: "Tomato", price: 20 }, clientTimestamp: 1 }, over || {});

// ── constants ───────────────────────────────────────────────────────────────
test("OK-01 `opening` is the first of eleven kinds, stock IN, server-only, never reasoned, valued or hintable", () => {
    assert.equal(M.MOVEMENT_KINDS.length, 11);
    assert.equal(M.MOVEMENT_KINDS[0], "opening");
    assert.equal(M.KIND_DIRECTION.opening, 1);
    assert.deepEqual(M.SERVER_ONLY_KINDS, ["opening"]);
    assert.deepEqual(M.STOCK_KINDS, ["receipt", "opening"]);
    for (const list of [M.REASON_REQUIRED, M.VALUE_KINDS, M.HINT_KINDS]) assert.equal(list.indexOf("opening"), -1);
    // the other ten kinds keep their direction (a regression pin for the whole table)
    assert.deepEqual(Object.assign({}, M.KIND_DIRECTION, { opening: undefined }), { opening: undefined, receipt: 1, sales_return: 1, sale: -1, loss: -1,
        theft: -1, destroyed: -1, write_off: -1, free_sample: -1, gift: -1, adjustment: 0 });
});

// ── checkStockKind: the table ───────────────────────────────────────────────
const CHECK = (entity, action, before, after, raw) => M.checkStockKind(entity, action, before, after, raw);

test("OK-02 an inventory create with an object doc keeps `receipt` and `opening`; absent or null is undefined (the default receipt)", () => {
    for (const k of ["receipt", "opening"]) assert.deepEqual(CHECK("inventory", "create", null, { stock: 3 }, k), { ok: true, stockKind: k });
    for (const none of [undefined, null]) assert.deepEqual(CHECK("inventory", "create", null, { stock: 3 }, none), { ok: true, stockKind: undefined });
});

test("OK-03 anything else is 400 invalid-stock-kind, on EVERY shape (a typo never silently becomes a receipt)", () => {
    const bad = [5, 0, true, false, {}, [], ["opening"], "", " ", "Opening", "OPENING", " opening", "opening ", "loss", "adjustment", "sale", "gift",
        "sales_return", "__proto__", "constructor", "toString", "opening\u0000"];
    const shapes = [["inventory", "create", null, { stock: 1 }], ["inventory", "update", { stock: 1 }, { stock: 2 }], ["inventory", "delete", { stock: 1 }, null],
        ["inventory", "create", null, null], ["inventory", "create", null, [1]], ["order", "create", null, { a: 1 }], ["supplier", "update", { a: 1 }, { a: 2 }]];
    for (const [e, a, b, af] of shapes) for (const v of bad) {
        const r = CHECK(e, a, b, af, v);
        assert.equal(r.ok, false, e + a + JSON.stringify(v));
        assert.equal(r.status, 400);
        assert.equal(r.error, "invalid-stock-kind");
    }
});

test("OK-04 a shape that cannot carry a stock kind drops it (undefined) and is never refused over it", () => {
    const shapes = [["inventory", "update", { stock: 1 }, { stock: 2 }], ["inventory", "delete", { stock: 1 }, null], ["inventory", "opening_balance", null, { stock: 1 }],
        ["inventory", "create", null, null], ["inventory", "create", null, [1, 2]], ["inventory", "create", null, "x"], ["order", "create", null, { stock: 1 }],
        ["supplier", "create", null, { name: "n" }], ["stock_batch", "create", null, { qtyReceived: 1 }]];
    for (const [e, a, b, af] of shapes) for (const k of ["receipt", "opening"])
        assert.deepEqual(CHECK(e, a, b, af, k), { ok: true, stockKind: undefined }, e + a + k);
});

// ── deriveForMutation: the row ──────────────────────────────────────────────
test("OK-05 a create that says opening derives ONE opening row: derived, no reason, no value, the doc's stock", () => {
    const rows = M.deriveForMutation("create", null, { stock: 12 }, undefined, "opening");
    assert.deepEqual(rows, [{ kind: "opening", qty: 12, reason: "", valueAtCost: 0, derived: true }]);
    assert.equal(M.deriveForMutation("create", null, { stock: 0.5 }, "", "opening")[0].qty, 0.5);
});

test("OK-06 a create that says receipt, says nothing, or says something unchecked still derives a receipt", () => {
    for (const k of ["receipt", undefined, null, "", "Opening", "loss", 7, {}]) {
        const rows = M.deriveForMutation("create", null, { stock: 4 }, undefined, k);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].kind, "receipt", JSON.stringify(k));
    }
});

test("OK-07 no stock, no row; a non-numeric or negative stock never becomes an opening row", () => {
    for (const stock of [0, undefined, "12", null, NaN, Infinity]) assert.deepEqual(M.deriveForMutation("create", null, { stock }, undefined, "opening"), [], String(stock));
    assert.deepEqual(M.deriveForMutation("create", null, {}, undefined, "opening"), []);
    // a negative starting stock goes against the kind's direction: the label degrades to `adjustment` (the stock never does)
    const neg = M.deriveForMutation("create", null, { stock: -3 }, undefined, "opening");
    assert.equal(neg.length, 1);
    assert.equal(neg[0].kind, "adjustment");
    assert.equal(neg[0].qty, -3);
});

test("OK-08 update and delete ignore a stock kind: they stay `adjustment`", () => {
    assert.equal(M.deriveForMutation("update", { stock: 1 }, { stock: 5 }, "found", "opening")[0].kind, "adjustment");
    assert.equal(M.deriveForMutation("update", { stock: 5 }, { stock: 1 }, "recount", "opening")[0].kind, "adjustment");
    assert.equal(M.deriveForMutation("delete", { stock: 5 }, null, "", "opening")[0].kind, "adjustment");
    assert.equal(M.deriveForMutation("opening_balance", { stock: 1 }, { stock: 5 }, "", "opening")[0].kind, "adjustment");
});

// ── validators carry it ─────────────────────────────────────────────────────
test("OK-09 validateMutationRequest: carries the kind on an inventory create, refuses a bad one with 400, drops it elsewhere", () => {
    assert.equal(G.validateMutationRequest(mut({ stockKind: "opening" })).stockKind, "opening");
    assert.equal(G.validateMutationRequest(mut({ stockKind: "receipt" })).stockKind, "receipt");
    assert.equal(G.validateMutationRequest(mut()).stockKind, undefined);
    const bad = G.validateMutationRequest(mut({ stockKind: "gift" }));
    assert.deepEqual([bad.ok, bad.status, bad.error], [false, 400, "invalid-stock-kind"]);
    const upd = G.validateMutationRequest(mut({ action: "update", before: { stock: 1 }, after: { stock: 2 }, stockKind: "opening" }));
    assert.equal(upd.ok, true);
    assert.equal(upd.stockKind, undefined);
    assert.equal(G.validateMutationRequest(mut({ entity: "supplier", after: { name: "S" }, stockKind: "opening" })).stockKind, undefined);
    // the F1 reason and the new kind are independent fields of one request
    const both = G.validateMutationRequest(mut({ stockKind: "opening", stockReason: "carried over" }));
    assert.equal(both.stockKind, "opening");
    assert.equal(both.stockReason, undefined);
});

test("OK-10 a client may not name `opening` as an explicit movement or a kind hint (recordDelta)", () => {
    const delta = (over) => G.validateDeltaRequest(Object.assign({ entity: "inventory", entityId: "p1", requestId: "req-d1", deltas: { stock: 3 } }, over));
    const m = delta({ movements: [{ kind: "opening", qty: 3 }] });
    assert.deepEqual([m.ok, m.status, m.error], [false, 400, "invalid-movement-kind"]);
    const h = delta({ kindHint: "opening" });
    assert.deepEqual([h.ok, h.status, h.error], [false, 400, "invalid-kind-hint"]);
    assert.equal(delta({ movements: [{ kind: "receipt", qty: 3 }] }).ok, true);
    assert.equal(delta({ kindHint: "receipt" }).ok, true);
});

// ── applyMutation (recordMutation) ──────────────────────────────────────────
const run1 = (over, seed) => {
    const v = G.validateMutationRequest(mut(over));
    assert.equal(v.ok, true, JSON.stringify(v));
    const db = strictDb(seed || {});
    const params = Object.assign({}, v, { tenantId: "t1", actorUid: "u1", actorRole: "owner", serverTimestamp: TS });
    return { db, params, v };
};

test("OK-11 recordMutation: an opening create writes the doc and ONE opening ledger row; a replay writes nothing more", async () => {
    const { db, params } = run1({ stockKind: "opening" });
    assert.equal((await G.applyMutation(db, params)).ok, true);
    assert.equal(db.store[T + "inventory/p1"].stock, 12);
    const rows = rowsOf(db);
    assert.equal(rows.length, 1);
    const row = db.store[T + "stock_movements/req-k1~m0"];
    assert.equal(row.kind, "opening");
    assert.equal(row.qty, 12);
    assert.equal(row.derived, true);
    assert.equal(row.reason, "");
    assert.equal(row.valueAtCost, 0);
    assert.equal(row.productId, "p1");
    assert.equal(row.productName, "Tomato");
    const n = db.writes.length;
    assert.equal((await G.applyMutation(db, params)).idempotentReplay, true);
    assert.equal(db.writes.length, n);
});

test("OK-12 regression: the same create without a kind, or with receipt, still writes a receipt row", async () => {
    for (const over of [{}, { stockKind: "receipt" }]) {
        const { db, params } = run1(over);
        assert.equal((await G.applyMutation(db, params)).ok, true);
        assert.equal(db.store[T + "stock_movements/req-k1~m0"].kind, "receipt", JSON.stringify(over));
    }
});

test("OK-13 recordMutation: an opening create with stock 0 leaves no row at all", async () => {
    const { db, params } = run1({ stockKind: "opening", after: { stock: 0, name: "Empty" } });
    assert.equal((await G.applyMutation(db, params)).ok, true);
    assert.equal(rowsOf(db).length, 0);
});

test("OK-14 recordMutation: an update that names a kind stays an adjustment row (nothing re-labels an edit)", async () => {
    const v = G.validateMutationRequest(mut({ action: "update", before: { stock: 5, name: "T" }, after: { stock: 9, name: "T" }, stockKind: "opening" }));
    const db = strictDb({ [T + "inventory/p1"]: { stock: 5, name: "T" } });
    assert.equal((await G.applyMutation(db, Object.assign({}, v, { tenantId: "t1", actorUid: "u1", actorRole: "owner", serverTimestamp: TS }))).ok, true);
    assert.equal(db.store[T + "stock_movements/req-k1~m0"].kind, "adjustment");
});

// ── batch ───────────────────────────────────────────────────────────────────
const bItem = (id, over) => Object.assign({ entityId: id, action: "create", before: null, after: { stock: 2, name: id } }, over || {});
const bBody = (items) => ({ entity: "inventory", requestId: "req-b1", items });

test("OK-15 batch: each create names its own kind; one bad kind refuses the WHOLE batch with nothing written", async () => {
    const bad = B.validateBatchMutationRequest(bBody([bItem("p1", { stockKind: "opening" }), bItem("p2", { stockKind: "gift" })]));
    assert.deepEqual([bad.ok, bad.status, bad.error], [false, 400, "invalid-stock-kind"]);
    const v = B.validateBatchMutationRequest(bBody([bItem("p1", { stockKind: "opening" }), bItem("p2", { stockKind: "receipt" }), bItem("p3"),
        bItem("p4", { action: "update", before: { stock: 1 }, after: { stock: 3 }, stockKind: "opening" })]));
    assert.equal(v.ok, true);
    assert.deepEqual(v.items.map((i) => i.stockKind), ["opening", "receipt", undefined, undefined]);
    const db = strictDb({ [T + "inventory/p4"]: { stock: 1 } });
    const r = await B.applyMutationsBatch(db, { tenantId: "t1", actorUid: "u1", actorRole: "manager", entity: "inventory", collection: "inventory",
        requestId: "req-b1", items: v.items.map((i) => Object.assign({ clientTimestamp: null }, i)), serverTimestamp: TS });
    assert.equal(r.ok, true);
    assert.equal(db.store[T + "stock_movements/req-b1:p1~m0"].kind, "opening");
    assert.equal(db.store[T + "stock_movements/req-b1:p2~m0"].kind, "receipt");
    assert.equal(db.store[T + "stock_movements/req-b1:p3~m0"].kind, "receipt");
    assert.equal(db.store[T + "stock_movements/req-b1:p4~m0"].kind, "adjustment");
});

test("OK-16 batch: a refused batch never reaches the transaction (the validator is the gate)", () => {
    for (const k of [5, "OPENING", {}, "adjustment"]) assert.equal(B.validateBatchMutationRequest(bBody([bItem("p1", { stockKind: k })])).error, "invalid-stock-kind", JSON.stringify(k));
});

// ── operation (addProduct) ──────────────────────────────────────────────────
const mint = (counter, bind) => ({ kind: "mint", counter, bind });
const create = (entity, entityId, after) => ({ kind: "mutation", entity, entityId, action: "create", before: null, after });
const productDoc = (over) => Object.assign({ productId: "{{prd}}", name: "Tomato", sku: "TO-1", category: "Veg", stock: 12, minStock: 2, price: 20,
    sellingPrice: 30, taxable: false, taxPercent: 0, size: "", unit: "kg", description: "", photoIds: [], supplierId: "" }, over || {});
function addOps(createOver, opOver) {
    return [mint("product", "prd"), mint("stock_batch", "batch"),
        Object.assign(create("inventory", "{{prd}}", productDoc(createOver)), opOver || {}),
        create("stock_batch", "{{batch}}", { batchId: "{{batch}}", productId: "{{prd}}", supplierId: "", qtyReceived: 12, qtyRemaining: 12, unitCost: 20, note: "Initial stock" }),
        create("transaction", "tx-c-{{prd}}", { txId: "tx-c-{{prd}}", kind: "created", productId: "{{prd}}", quantity: 12 }),
        create("activity", "act-{{prd}}", { id: "act-{{prd}}", kind: "product_added", title: "Product added: Tomato", subtitle: "TO-1 · stock 12", entityId: "{{prd}}", read: false, dismissed: false })];
}
const opBody = (ops, opType) => ({ requestId: (opType || "addProduct") + ":dev1-a", opType: opType || "addProduct", clientTimestamp: "CT", ops });
async function applyAdd(ops, opType) {
    const v = O.validateOperationRequest(opBody(ops, opType));
    assert.equal(v.ok, true, JSON.stringify(v));
    const db = strictDb({ [T + "counters/products"]: { value: 4 }, [T + "counters/stock_batches"]: { value: 9 } });
    const r = await O.applyOperation(db, { tenantId: "t1", actorUid: "u-actor", actorRole: "owner", requestId: v.requestId, opType: v.opType, ops: v.ops,
        clientTimestamp: v.clientTimestamp, serverTimestamp: TS, now: NOW });
    return { r, db };
}
const movementRows = (db) => Object.keys(db.store).filter((k) => k.indexOf("/stock_movements/") >= 0).map((k) => db.store[k]);

test("OK-17 addProduct: the create names opening -> one opening ledger row inside the same transaction; batch, created row and feed row are unchanged", async () => {
    const { r, db } = await applyAdd(addOps({}, { stockKind: "opening" }));
    assert.equal(r.ok, true, JSON.stringify(r));
    const rows = movementRows(db);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].kind, "opening");
    assert.equal(rows[0].qty, 12);
    assert.equal(rows[0].opType, "addProduct");
    assert.equal(rows[0].derived, true);
    assert.ok(Object.keys(db.store).some((k) => k.indexOf("/stock_batches/") >= 0), "the initial batch is still written");
    assert.ok(Object.keys(db.store).some((k) => k.indexOf("act-") >= 0), "the feed row is still written");
});

test("OK-18 addProduct: no kind, or receipt, is the receipt row it always was (regression)", async () => {
    for (const opOver of [undefined, { stockKind: "receipt" }]) {
        const { r, db } = await applyAdd(addOps({}, opOver));
        assert.equal(r.ok, true);
        assert.deepEqual(movementRows(db).map((x) => x.kind), ["receipt"], JSON.stringify(opOver));
    }
});

test("OK-19 addProduct: a bad kind is 400 invalid-stock-kind naming the op, whole operation, nothing written", () => {
    const ops = addOps({}, { stockKind: "write_off" });
    const v = O.validateOperationRequest(opBody(ops));
    assert.equal(v.ok, false);
    assert.equal(v.status, 400);
    assert.equal(v.error, "invalid-stock-kind");
    assert.equal(v.opIndex, ops.findIndex((o) => o.entity === "inventory"));
});

test("OK-20 a stock kind on an update op inside another operation never labels its row opening", async () => {
    const ops = [{ kind: "mutation", entity: "inventory", entityId: "p1", action: "update", before: { stock: 5 }, after: { stock: 9 }, stockKind: "opening" }];
    const v = O.validateOperationRequest({ requestId: "completeOrder:o1:1", opType: "completeOrder", ops, clientTimestamp: 7 });
    assert.equal(v.ok, true);
    const db = strictDb({ [T + "inventory/p1"]: { stock: 5 } });
    const r = await O.applyOperation(db, { tenantId: "t1", actorUid: "u1", actorRole: "owner", requestId: v.requestId, opType: v.opType, ops: v.ops,
        clientTimestamp: v.clientTimestamp, serverTimestamp: TS });
    assert.equal(r.ok, true);
    assert.deepEqual(movementRows(db).map((x) => x.kind), ["adjustment"]);
});

test("OK-21 an operation delta naming an opening movement (a restock cannot post opening stock) is 400 invalid-movement-kind with its opIndex", () => {
    const ops = [{ kind: "delta", entity: "inventory", entityId: "p1", deltas: { stock: 5 }, movements: [{ kind: "opening", qty: 5 }] }];
    const v = O.validateOperationRequest({ requestId: "restock:dev1-a", opType: "restock", ops, clientTimestamp: 7 });
    assert.equal(v.ok, false);
    assert.equal(v.error, "invalid-movement-kind");
    assert.equal(v.opIndex, 0);
});

// ── handler seam ────────────────────────────────────────────────────────────
const { handlers, mockState } = installMocks();
test("OK-22 recordMutation handler: hands stockKind to applyMutation; a bad kind is 400 and applies nothing", async () => {
    mockState.docs = {};
    mockState.verifyIdToken = async () => ({ uid: "caller-uid" });
    seedHappyPathAuth(mockState, { uid: "caller-uid", tenantId: "home-tenant", role: "admin" });
    mockState.applyMutationResult = { ok: true };
    mockState.applyMutationCalls.length = 0;
    const send = async (body) => { const res = mockRes(); await handlers.recordMutation(mockReq({ body: Object.assign({ env: "test", entity: "inventory", entityId: "p1",
        action: "create", before: null, after: { stock: 3, name: "A" }, clientTimestamp: 1 }, body) }), res); return res; };
    const refused = await send({ requestId: "req-h1", stockKind: "gift" });
    assert.equal(refused.statusCode, 400);
    assert.equal(mockState.applyMutationCalls.length, 0);
    const okRes = await send({ requestId: "req-h2", stockKind: "opening" });
    assert.equal(okRes.statusCode, 200);
    assert.equal(mockState.applyMutationCalls.length, 1);
    assert.equal(mockState.applyMutationCalls[0].stockKind, "opening");
    const plainRes = await send({ requestId: "req-h3" });
    assert.equal(plainRes.statusCode, 200);
    assert.equal(mockState.applyMutationCalls[1].stockKind, undefined);
});

// ── register read model ─────────────────────────────────────────────────────
const DAY = 24 * 3600 * 1000;
const T0 = Date.parse("2026-04-01T00:00:00Z");
const WIN = { fromMs: T0 + 10 * DAY, toMs: T0 + 20 * DAY };
const row = (productId, kind, qty, atMs) => ({ productId, kind, qty, serverTimestamp: new Date(atMs) });
const find = (reg, id) => reg.products.find((p) => p.productId === id);

test("OK-23 register: an opening row BEFORE the period sits inside the Opening balance and in no kind line", () => {
    const reg = Reg.buildRegister([row("p1", "opening", 40, WIN.fromMs - 1), row("p1", "sale", -5, WIN.fromMs + 5)], [{ productId: "p1", name: "P1", stock: 35 }], WIN);
    const p = find(reg, "p1");
    assert.equal(p.opening, 40);
    assert.deepEqual(p.kinds.opening, { in: 0, out: 0 });
    assert.equal(p.closing, 35);
    assert.equal(p.reconciles, true);
});

test("OK-24 register: an opening row INSIDE the period is its own line, counts as IN, and the closing balance still adds up", () => {
    const reg = Reg.buildRegister([row("p1", "opening", 40, WIN.fromMs + 1), row("p1", "receipt", 10, WIN.fromMs + 2), row("p1", "sale", -5, WIN.fromMs + 3)],
        [{ productId: "p1", name: "P1", stock: 45 }], WIN);
    const p = find(reg, "p1");
    assert.equal(p.opening, 0);
    assert.deepEqual(p.kinds.opening, { in: 40, out: 0 });
    assert.deepEqual(p.kinds.receipt, { in: 10, out: 0 });
    assert.equal(p.inTotal, 50);
    assert.equal(p.outTotal, 5);
    assert.equal(p.closing, 45);
    assert.equal(p.reconciles, true);
    assert.deepEqual(reg.kinds, M.MOVEMENT_KINDS);
});

test("OK-25 register: a corrupt opening row (negative or zero qty) is left out of every balance like any row against its direction", () => {
    const reg = Reg.buildRegister([row("p1", "opening", -4, WIN.fromMs + 1), row("p1", "opening", 0, WIN.fromMs + 2), row("p1", "opening", 6, WIN.fromMs + 3)],
        [{ productId: "p1", name: "P1", stock: 6 }], WIN);
    assert.equal(find(reg, "p1").kinds.opening.in, 6);
    assert.equal(find(reg, "p1").kinds.opening.out, 0);
    assert.equal(reg.counts.skipped.badQty, 2);
});

test("OK-26 end to end on the REAL builders: a row the server writes for an opening create folds into the register as opening-entered", async () => {
    const { db, params } = run1({ stockKind: "opening", after: { stock: 7, name: "Widget" } });
    await G.applyMutation(db, params);
    const written = movementRows(db)[0];
    assert.equal(written.kind, "opening");
    const at = WIN.fromMs + 1000;
    const reg = Reg.buildRegister([Object.assign({}, written, { serverTimestamp: new Date(at) })], [{ productId: "p1", name: "Widget", stock: 7 }], WIN);
    assert.deepEqual(find(reg, "p1").kinds.opening, { in: 7, out: 0 });
    assert.equal(find(reg, "p1").closing, 7);
});

// ── client mirror ───────────────────────────────────────────────────────────
test("OK-27 client StockMovements mirrors the server: kinds in order, server-only kinds, stock kinds, hint kinds", () => {
    assert.deepEqual(Object.keys(plain(SMH.KIND_DIRECTION)), M.MOVEMENT_KINDS);
    assert.deepEqual(plain(SMH.SERVER_ONLY_KINDS), M.SERVER_ONLY_KINDS);
    assert.deepEqual(plain(SMH.STOCK_KINDS), M.STOCK_KINDS);
    assert.deepEqual(plain(SMH.HINT_KINDS), M.HINT_KINDS);
});

test("OK-28 client refuses opening as a movement and as a hint with the server's own codes", () => {
    assert.equal(SMH.validate("inventory", { stock: 3 }, {}, [{ kind: "opening", qty: 3 }]), "invalid-movement-kind");
    assert.equal(SMH.validateKindHint("inventory", { stock: 3 }, undefined, "opening"), "invalid-kind-hint");
});

test("OK-29 stockKindProblem agrees with the server's TYPE rule on a table", () => {
    const table = [undefined, null, "receipt", "opening", "", " ", "Opening", "loss", "adjustment", "gift", 5, true, {}, [], "__proto__", "opening\u0000"];
    for (const v of table) {
        const server = M.checkStockKind("inventory", "create", null, { stock: 1 }, v);
        assert.equal(SMH.stockKindProblem(v) === "", server.ok, JSON.stringify(v));
        if (!server.ok) assert.equal(SMH.stockKindProblem(v), server.error);
    }
});

test("OK-30 client register model lists the same eleven kinds in the same order as the ledger and labels every one", () => {
    assert.deepEqual(plain(SRM.KINDS), M.MOVEMENT_KINDS);
    for (const k of M.MOVEMENT_KINDS) assert.equal(typeof SRM.KIND_LABELS[k], "string", k);
    assert.equal(SRM.KIND_LABELS.opening, "Opening stock entered");
    const lines = plain(SRM.detailLines({ kinds: { receipt: { in: 4, out: 0 }, opening: { in: 9, out: 0 }, sale: { in: 0, out: 2 } } }));
    assert.deepEqual(lines.map((l) => l.kind), ["opening", "receipt", "sale"], "opening is listed before the receipt line, whatever the order the server sent");
    assert.equal(lines[0].label, "Opening stock entered");
    assert.equal(lines[0].inText, "9");
});

// ── monkey ──────────────────────────────────────────────────────────────────
test("OK-31 monkey: 6000 random (entity, action, after, stockKind) agree with a plain oracle on the single and the batch validator, and the derived kind", () => {
    let seed = 20261208;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const kinds = [undefined, undefined, null, "receipt", "opening", "opening", "", "Opening", "loss", 5, true, {}, [], "opening\u0000", "__proto__"];
    const afters = [{ stock: 3 }, { stock: 3 }, { stock: 7.5 }, { stock: 4 }, { stock: 0 }, { stock: -2 }, { stock: "3" }, {}, null, [1], "x"];
    let opening = 0, refused = 0;
    for (let i = 0; i < 6000; i++) {
        const entity = pick(["inventory", "inventory", "inventory", "order"]);
        const action = pick(["create", "create", "create", "update", "delete"]);
        const after = action === "delete" ? null : pick(afters);
        const before = action === "create" ? null : { stock: 1 };
        const raw = pick(kinds);
        const typeBad = raw !== undefined && raw !== null && !(raw === "receipt" || raw === "opening");
        const carries = entity === "inventory" && action === "create" && after !== null && typeof after === "object" && !Array.isArray(after);
        const expectedKind = typeBad ? "invalid-stock-kind" : "";
        const single = G.validateMutationRequest({ entity, entityId: "p", action, requestId: "req-1", before, after, stockKind: raw });
        // an order create / update with these random docs may be refused for another reason; only compare when it reaches the stock-kind check
        if (!single.ok && single.error !== "invalid-stock-kind") continue;
        assert.equal(single.ok ? "" : single.error, expectedKind, JSON.stringify({ entity, action, after, raw }));
        if (single.ok) {
            assert.equal(single.stockKind, carries && raw !== undefined && raw !== null ? raw : undefined);
            if (entity === "inventory") {
                const rows = M.deriveForMutation(action, before, action === "delete" ? null : after, undefined, single.stockKind);
                const num = (d) => (d && typeof d.stock === "number" && isFinite(d.stock)) ? d.stock : 0;
                const delta = (action === "delete" ? 0 : num(after)) - num(before);
                if (action === "create" && raw === "opening" && carries && delta > 1e-9) {
                    assert.deepEqual(rows.map((r) => r.kind), ["opening"]);
                    opening++;
                } else if (action === "create" && delta > 1e-9) {
                    assert.deepEqual(rows.map((r) => r.kind), ["receipt"]);
                } else if (action !== "create" && Math.abs(delta) > 1e-9) {
                    assert.deepEqual(rows.map((r) => r.kind), ["adjustment"]);
                }
            }
        } else refused++;
        if (entity === "inventory" && action === "create") {
            const batch = B.validateBatchMutationRequest({ entity, requestId: "req-1", items: [{ entityId: "p", action, before, after, stockKind: raw }] });
            if (batch.ok || batch.error === "invalid-stock-kind") assert.equal(batch.ok ? "" : batch.error, expectedKind);
        }
    }
    assert.ok(opening > 100, "the monkey must reach the opening branch (" + opening + ")");
    assert.ok(refused > 100, "the monkey must reach the refusal branch (" + refused + ")");
});
