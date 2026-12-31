"use strict";
// RA2a: the role question at the HTTP edge, for the writes lib/rolePolicy.js decides (stock raises, product and staff writes, operation
// types, the import batch). The gate, deriveContext and the validators are REAL; the apply step is mocked and COUNTED: a refused request
// must never reach it (zero writes). Unit rules: serverRolePolicy.test.js. Grid over entity x action x role: index.handlers.ownerOnlyWrites.test.js.
// Cases HG-01..HG-16.
const test = require("node:test");
const assert = require("node:assert/strict");
const { installMocks, seedHappyPathAuth, mockReq, mockRes, jsonBody } = require("./testSupport/handlerHarness");

const { handlers, mockState } = installMocks();
const HOME = "home-tenant";
const UID = "caller-uid";
const ROLES = ["owner", "admin", "manager", "staff"];
const calls = { mutation: 0, delta: 0, batch: 0, operation: 0 };

function reset(role) {
    mockState.docs = {};
    mockState.setCalls = [];
    mockState.verifyIdToken = async () => ({ uid: UID });
    for (const k of Object.keys(calls)) calls[k] = 0;
    const counted = (key, counter, value) => Object.defineProperty(mockState, key, { configurable: true, enumerable: true, get() { calls[counter]++; return value; } });
    counted("applyMutationResult", "mutation", { ok: true });
    counted("applyDeltaResult", "delta", { ok: true, after: {} });
    counted("applyMutationsBatchResult", "batch", { ok: true, results: [] });
    counted("applyOperationResult", "operation", { ok: true, results: [] });
    seedHappyPathAuth(mockState, { uid: UID, tenantId: HOME, role: role });
    // RA2b-1: the caller's login sits on staff profile S-1 (what the seller binding reads for a staff token).
    mockState.collections = { ["tenants/" + HOME + "/staff"]: [{ id: "S-1", data: { appUid: UID } }] };
}

let seq = 0;
const id = () => "req-" + (++seq);
async function call(handler, body) {
    const res = mockRes();
    await handlers[handler](mockReq({ body: body }), res);
    return res;
}
const mutate = (entity, action, before, after) => call("recordMutation", { env: "test", entity: entity, entityId: "X1", action: action, requestId: id(), before: before, after: after, clientTimestamp: 1 });
const delta = (entity, deltas) => call("recordDelta", { env: "test", entity: entity, entityId: "X1", requestId: id(), deltas: deltas, floors: {}, clamps: {}, clientTimestamp: 1 });
const operation = (opType, ops) => call("recordOperation", { env: "test", requestId: opType + ":hg" + (++seq), opType: opType, clientTimestamp: 1, ops: ops });
const batch = (entity, items) => call("recordMutationsBatch", { env: "test", entity: entity, requestId: id(), items: items });

function expect(res, status, counter, label) {
    assert.equal(res.statusCode, status, label + " -> " + JSON.stringify(jsonBody(res)));
    if (status === 403) assert.equal(jsonBody(res).error, "role-not-allowed", label);
    assert.equal(calls[counter], status === 200 ? 1 : 0, label + ": the apply step is reached exactly when allowed");
}

test("HG-01 recordDelta: owner, admin, manager lower and raise; staff reach no write at all (RA2b-2: a staff sale is a completeOrder operation)", async () => {
    for (const entity of ["inventory", "stock_batch"]) {
        const field = entity === "inventory" ? "stock" : "qtyRemaining";
        for (const role of ROLES) {
            const want = role === "staff" ? 403 : 200;
            reset(role); expect0(await delta(entity, { [field]: -2 }), want, "delta", role + " lowers " + entity);
            reset(role); expect0(await delta(entity, { [field]: 0 }), want, "delta", role + " zero " + entity);
            reset(role); expect0(await delta(entity, { [field]: 2 }), want, "delta", role + " raises " + entity);
        }
    }
});
const expect0 = expect;

test("HG-02 recordDelta: a staff token cannot hide a raise next to a lowering; a delta on any entity but inventory and stock_batch is refused for EVERY role (RA2b-1, KNOWN-ISSUES 260)", async () => {
    reset("staff"); expect(await delta("inventory", { stock: -5, qtyReceived: 3 }), 403, "delta", "mixed");
    for (const role of ROLES) {
        for (const entity of ["order", "transaction", "staff", "supplier"]) {
            reset(role); expect(await delta(entity, { total: 5 }), 403, "delta", role + " " + entity + " delta");
        }
    }
});

test("HG-03 recordMutation stock_batch: staff write no batch outside a completion (RA2b-2), a manager may", async () => {
    reset("staff"); expect(await mutate("stock_batch", "create", null, { batchId: "X1", qtyRemaining: 0, qtyReceived: 3 }), 403, "mutation", "repair batch outside its sale");
    reset("staff"); expect(await mutate("stock_batch", "create", null, { batchId: "X1", qtyRemaining: 999 }), 403, "mutation", "invented stock");
    reset("staff"); expect(await mutate("stock_batch", "update", { qtyRemaining: 5 }, { qtyRemaining: 6 }), 403, "mutation", "raise");
    reset("staff"); expect(await mutate("stock_batch", "update", { qtyRemaining: 5 }, { qtyRemaining: 4 }), 403, "mutation", "lower");
    reset("manager"); expect(await mutate("stock_batch", "create", null, { batchId: "X1", qtyRemaining: 999 }), 200, "mutation", "manager receives stock");
});

test("HG-04 recordMutation inventory and staff docs: owner/admin only for every action; a manager is refused too", async () => {
    for (const role of ROLES) {
        const ok = role === "owner" || role === "admin";
        for (const entity of ["inventory", "staff"]) {
            reset(role); expect(await mutate(entity, "update", { a: 1 }, { a: 2 }), ok ? 200 : 403, "mutation", role + " " + entity + " update");
            reset(role); expect(await mutate(entity, "create", null, { a: 1 }), ok ? 200 : 403, "mutation", role + " " + entity + " create");
        }
    }
});

test("HG-05 recordMutation order delete: owner, admin, manager yes; staff no; a staff order update needs the caller's own order (seller binding, index.handlers.sellerBinding.test.js)", async () => {
    for (const role of ROLES) { reset(role); expect(await mutate("order", "delete", { a: 1 }, null), role === "staff" ? 403 : 200, "mutation", role); }
    reset("staff"); expect(await mutate("order", "update", { a: 1 }, { a: 2 }), 403, "mutation", "a staff update of an order with no seller");
    reset("manager"); expect(await mutate("order", "update", { a: 1 }, { a: 2 }), 200, "mutation", "a manager may update any order");
    reset("staff"); expect(await mutate("order", "update", { staffId: "S-1", status: "pending" }, { staffId: "S-1", status: "pending", notes: "x" }), 200, "mutation", "own pending order");
});

const addProductOps = () => [
    { kind: "mint", counter: "product", bind: "p" },
    { kind: "mutation", entity: "inventory", entityId: "{{p}}", action: "create", before: null, after: { productId: "{{p}}", name: "Tomato", stock: 0 } },
    { kind: "mutation", entity: "activity", entityId: "act-{{p}}", action: "create", before: null,
      after: { id: "act-{{p}}", kind: "product_added", title: "Product added: Tomato", subtitle: "stock 0", entityId: "{{p}}", read: false, dismissed: false } }
];
const restockOps = () => [
    { kind: "mint", counter: "stock_batch", bind: "b" },
    { kind: "mutation", entity: "stock_batch", entityId: "{{b}}", action: "create", before: null, after: { batchId: "{{b}}", productId: "PRD-1", qtyRemaining: 5 } },
    { kind: "delta", entity: "inventory", entityId: "PRD-1", deltas: { stock: 5 } }
];
// What a staff completion really sends (CompletionPlan): batch lowered, repair batch at 0, stock lowered, the order, its sale rows.
const completionOps = () => [
    { kind: "delta", entity: "stock_batch", entityId: "B1", deltas: { qtyRemaining: -2 }, floors: { qtyRemaining: 0 }, clamps: {} },
    { kind: "mutation", entity: "stock_batch", entityId: "REPAIR-1", action: "create", before: null, after: { batchId: "REPAIR-1", qtyReceived: 1, qtyRemaining: 0 } },
    { kind: "delta", entity: "inventory", entityId: "PRD-1", deltas: { stock: -3 }, floors: { stock: 0 }, clamps: {} },
    { kind: "mutation", entity: "order", entityId: "ORD-1", action: "update", before: { staffId: "S-1", status: "pending" }, after: { staffId: "S-1", status: "completed" } },
    { kind: "mutation", entity: "transaction", entityId: "TX-1", action: "create", before: null, after: { txId: "TX-1", kind: "sale", staffId: "S-1", orderId: "ORD-1" } }
];

test("HG-06 recordOperation addProduct: owner and admin reach the write; manager and staff are 403", async () => {
    for (const role of ROLES) { reset(role); expect(await operation("addProduct", addProductOps()), role === "owner" || role === "admin" ? 200 : 403, "operation", role); }
});

test("HG-07 recordOperation restock: owner, admin, manager yes; staff 403 (RA2a, was open)", async () => {
    for (const role of ROLES) { reset(role); expect(await operation("restock", restockOps()), role === "staff" ? 403 : 200, "operation", role); }
});

test("HG-08 REGRESSION: the real staff completion (batch and stock lowered, repair batch at 0, order update, sale row) passes for every role", async () => {
    for (const role of ROLES) { reset(role); expect(await operation("completeOrder", completionOps()), 200, "operation", role); }
});

test("HG-09 a staff token cannot ride a stock raise, a product write or a staff-doc write inside a completeOrder", async () => {
    const riders = [
        { kind: "delta", entity: "inventory", entityId: "PRD-9", deltas: { stock: 50 }, floors: {}, clamps: {} },
        { kind: "delta", entity: "stock_batch", entityId: "B9", deltas: { qtyRemaining: 50 }, floors: {}, clamps: {} },
        { kind: "mutation", entity: "stock_batch", entityId: "B10", action: "create", before: null, after: { batchId: "B10", qtyRemaining: 50 } },
        { kind: "mutation", entity: "inventory", entityId: "PRD-9", action: "update", before: { price: 1 }, after: { price: 0 } },
        { kind: "mutation", entity: "staff", entityId: "STF-1", action: "update", before: { a: 1 }, after: { a: 2 } }
    ];
    for (const rider of riders) {
        reset("staff"); expect(await operation("completeOrder", completionOps().concat([rider])), 403, "operation", rider.entity + "/" + (rider.action || "delta"));
    }
    reset("manager"); expect(await operation("completeOrder", completionOps().concat([riders[0], riders[1], riders[2]])), 200, "operation", "a manager may raise stock");
    reset("manager"); expect(await operation("completeOrder", completionOps().concat([riders[3]])), 403, "operation", "but not edit a product");
});

test("HG-10 PRECEDENCE: a malformed request is the validator's 400 for every role, before the role question", async () => {
    for (const role of ROLES) {
        reset(role); let res = await delta("inventory", { stock: "5" });
        assert.equal(res.statusCode, 400, role); assert.equal(calls.delta, 0);
        reset(role); res = await operation("restock", []);
        assert.equal(res.statusCode, 400, role); assert.equal(jsonBody(res).error, "empty-operation");
        reset(role); res = await batch("order", []);
        assert.equal(res.statusCode, 400, role); assert.equal(calls.batch, 0);
        reset(role); res = await mutate("nope", "update", {}, {});
        assert.equal(res.statusCode, 400, role);
    }
});

test("HG-11 PRECEDENCE: no membership is 403 no-tenant-context, not role-not-allowed", async () => {
    reset("staff");
    mockState.docs = {};
    for (const [h, res] of [["recordMutation", await mutate("staff", "update", {}, {})], ["recordDelta", await delta("inventory", { stock: 3 })],
                            ["recordOperation", await operation("restock", restockOps())], ["recordMutationsBatch", await batch("order", [{ entityId: "O1", action: "create", before: null, after: {} }])]]) {
        assert.equal(res.statusCode, 403, h);
        assert.equal(jsonBody(res).error, "no-tenant-context", h);
    }
    assert.equal(calls.mutation + calls.delta + calls.operation + calls.batch, 0);
});

test("HG-12 recordMutationsBatch (the import): staff always 403; manager may import orders but NO products (Q-RA2-1, 2026-12-09); a manager's import cannot carry staff docs or a product write", async () => {
    const one = (action) => [{ entityId: "X1", action: action, before: action === "create" ? null : { a: 1 }, after: action === "delete" ? null : { a: 2 } }];
    reset("staff"); expect(await batch("order", one("create")), 403, "batch", "staff orders");
    reset("staff"); expect(await batch("supplier", one("create")), 403, "batch", "staff suppliers");
    for (const entity of ["order", "supplier", "stock_batch", "transaction"]) {
        reset("manager"); expect(await batch(entity, one("create")), 200, "batch", "manager " + entity);
    }
    for (const action of ["create", "update"]) {   // a batch product delete never reaches the role gate: the validator refuses it for everyone (cascade-delete-not-allowed)
        reset("manager"); expect(await batch("inventory", one(action)), 403, "batch", "manager product import " + action);
        for (const role of ["owner", "admin"]) { reset(role); expect(await batch("inventory", one(action)), 200, "batch", role + " product import " + action); }
    }
    reset("manager"); expect(await batch("staff", one("update")), 403, "batch", "manager staff docs");
    reset("manager"); expect(await batch("removed_staff", one("create")), 403, "batch", "manager tombstone");
    reset("admin"); expect(await batch("staff", one("update")), 200, "batch", "admin staff docs");
});

test("HG-13 recordMutationsBatch: one refused item refuses the whole batch, nothing applied", async () => {
    reset("manager");
    const res = await batch("staff", [{ entityId: "A", action: "create", before: null, after: {} }, { entityId: "B", action: "update", before: {}, after: {} }]);
    expect(res, 403, "batch", "all-or-nothing");
});

test("HG-14 adjustOrder through the table: still owner/admin/manager only, with a positive stock delta inside it allowed for those roles", async () => {
    const before = { orderId: "ORD-1", status: "completed", adjustments: [], products: [] };
    const after = { orderId: "ORD-1", status: "completed", adjustments: [{ reason: "return" }], products: [] };
    const ops = () => [
        { kind: "mutation", entity: "transaction", entityId: "tx-1", action: "create", before: null, after: { txId: "tx-1", kind: "return", orderId: "ORD-1" } },
        { kind: "mutation", entity: "order", entityId: "ORD-1", action: "update", before: before, after: after }
    ];
    for (const role of ROLES) { reset(role); expect(await operation("adjustOrder", ops()), role === "staff" ? 403 : 200, "operation", role); }
});

test("HG-15 createOrder stays open to every role (a staff create must be sold by the caller: RA2b-1); lock endpoints are untouched", async () => {
    const ops = () => [{ kind: "mint", counter: "order", bind: "o" },
        { kind: "mutation", entity: "order", entityId: "{{o}}", action: "create", before: null, after: { orderId: "{{o}}", status: "pending", staffId: "S-1" } }];
    for (const role of ROLES) { reset(role); expect(await operation("createOrder", ops()), 200, "operation", role); }
});

test("HG-16 MONKEY: 600 seeded random (endpoint, role, entity, action) requests: a refusal is always 403 role-not-allowed with zero writes, an allowance always exactly one write, and nothing is ever a 500", async () => {
    let seed = 20261203;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const entities = ["inventory", "stock_batch", "staff", "removed_staff", "order", "supplier", "transaction"];
    let refused = 0, allowed = 0;
    for (let n = 0; n < 600; ++n) {
        const role = pick(ROLES), entity = pick(entities), action = pick(["create", "update", "delete"]);
        const before = action === "create" ? null : { qtyRemaining: 3 }, after = action === "delete" ? null : { qtyRemaining: pick([0, 2, 9]) };
        reset(role);
        let res, counter;
        const which = pick(["m", "d", "b"]);
        if (which === "m") { res = await mutate(entity, action, before, after); counter = "mutation"; }
        else if (which === "d") { if (entity !== "inventory" && entity !== "stock_batch") continue; res = await delta(entity, { x: pick([-1, 0, 4]) }); counter = "delta"; }
        else { res = await batch(entity, [{ entityId: "X1", action: action, before: before, after: after }]); counter = "batch"; }
        assert.ok(res.statusCode !== 500, which + " " + entity + " " + action + " " + role);
        if (res.statusCode === 403) { assert.equal(jsonBody(res).error, "role-not-allowed"); assert.equal(calls[counter], 0); refused++; }
        else if (res.statusCode === 200) { assert.equal(calls[counter], 1); allowed++; }
    }
    assert.ok(refused > 50 && allowed > 50, refused + " / " + allowed);
});
