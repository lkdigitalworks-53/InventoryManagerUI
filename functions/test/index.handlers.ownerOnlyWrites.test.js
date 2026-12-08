"use strict";

// KNOWN-ISSUES 42 (found in the PR #199 sweep, 2026-11-15): three writes are owner/admin only, and EVERY endpoint that can carry an
// entity write must say so. recordMutation always did. recordOperation and recordMutationsBatch did not: their validators accept
// `staff` delete and the `removed_staff` tombstone, and their handlers derived the role and never looked at it, so a token with the
// lowest role could delete a staff record, or plant a tombstone, through either of them.
//
// Real vs mocked: see testSupport/handlerHarness.js. The role gate, deriveContext and the validators are REAL; the apply step is
// mocked and COUNTED (a refused request must never reach it: zero writes).

const test = require("node:test");
const assert = require("node:assert/strict");
const { installMocks, seedHappyPathAuth, mockReq, mockRes, jsonBody } = require("./testSupport/handlerHarness");
const { ENTITY_COLLECTIONS } = require("../lib/gatewayLogic");

const { handlers, mockState } = installMocks();

const HOME = "home-tenant";
const UID = "caller-uid";
const ROLES = ["owner", "admin", "manager", "staff"];
const ALLOWED = { owner: true, admin: true, manager: false, staff: false };

// Written independently of index.js on purpose: if the rule in the code drifts, this table does not move with it.
const OWNER_ONLY = (entity, action) => (entity === "staff" && action === "delete") || entity === "removed_staff" || (entity === "inventory" && action === "delete");

const calls = { mutation: 0, batch: 0, operation: 0 };
function reset(role) {
    mockState.docs = {};
    mockState.setCalls = [];
    mockState.verifyIdToken = async () => ({ uid: UID });
    calls.mutation = 0; calls.batch = 0; calls.operation = 0;
    const counted = (key, counter, value) => Object.defineProperty(mockState, key, { configurable: true, enumerable: true, get() { calls[counter]++; return value; } });
    counted("applyMutationResult", "mutation", { ok: true });
    counted("applyMutationsBatchResult", "batch", { ok: true, results: [] });
    counted("applyOperationResult", "operation", { ok: true, results: [] });
    mockState.applyDeltaResult = { ok: true };
    seedHappyPathAuth(mockState, { uid: UID, tenantId: HOME, role: role });
    // RA2b-1: the caller's login sits on staff profile S-1 (what the seller binding reads for a staff token).
    mockState.collections = { ["tenants/" + HOME + "/staff"]: [{ id: "S-1", data: { appUid: UID } }] };
}

let seq = 0;
const docs = (action) => action === "create" ? { before: null, after: { a: 1 } }
                       : action === "delete" ? { before: { a: 1 }, after: null }
                       : { before: { a: 1 }, after: { a: 2 } };

const sendMutation = (entity, action) => ({ handler: "recordMutation", counter: "mutation",
    body: Object.assign({ env: "test", entity: entity, entityId: "X1", action: action, requestId: "req-m" + (++seq), clientTimestamp: 1 }, docs(action)) });
const sendBatch = (entity, action) => ({ handler: "recordMutationsBatch", counter: "batch",
    body: { env: "test", entity: entity, requestId: "req-b" + (++seq), items: [Object.assign({ entityId: "X1", action: action }, docs(action))] } });
const sendOperation = (opType) => (entity, action) => ({ handler: "recordOperation", counter: "operation",
    body: { env: "test", requestId: opType + ":t" + (++seq), opType: opType, clientTimestamp: 1,
            ops: [Object.assign({ kind: "mutation", entity: entity, entityId: "X1", action: action }, docs(action))] } });

const ENDPOINTS = [
    { label: "recordMutation", make: sendMutation },
    { label: "recordMutationsBatch", make: sendBatch },
    { label: "recordOperation (completeOrder)", make: sendOperation("completeOrder") },
    { label: "recordOperation (restock)", make: sendOperation("restock") }
    // createOrder is not in this grid: since the PR #208 review its structure is fixed (a mint and ONE order create), so it cannot carry
    // a staff delete or a tombstone at all. The two tests at the end of this file pin that, for every role.
];

async function call(req) {
    const res = mockRes();
    await handlers[req.handler](mockReq({ body: req.body }), res);
    return res;
}

// What a request for (entity, action) must do on this endpoint. The product delete is refused earlier, by the validator, inside an
// operation and a batch (cascade-delete-not-allowed, 400 for every role); recordMutation's own product-delete path has its own tests.
function expectedFor(label, entity, action, role) {
    if (entity === "inventory" && action === "delete" && label !== "recordMutation") return { status: 400, error: "cascade-delete-not-allowed", reaches: false };
    if (OWNER_ONLY(entity, action) && !ALLOWED[role]) return { status: 403, error: "role-not-allowed", reaches: false };
    return { status: 200, reaches: true };
}

const SENSITIVE = [["staff", "delete"], ["removed_staff", "create"], ["removed_staff", "update"], ["removed_staff", "delete"]];

for (const ep of ENDPOINTS) {
    test("owner-only writes on " + ep.label + ": staff delete and the removed_staff tombstone are 403 role-not-allowed for manager and staff, allowed for owner and admin, and a refusal reaches no write", async () => {
        for (const [entity, action] of SENSITIVE) {
            for (const role of ROLES) {
                reset(role);
                const req = ep.make(entity, action);
                const res = await call(req);
                const want = expectedFor(ep.label, entity, action, role);
                const label = ep.label + " " + entity + ":" + action + " as " + role;
                assert.equal(res.statusCode, want.status, label + " -> " + JSON.stringify(jsonBody(res)));
                if (want.error) assert.equal(jsonBody(res).error, want.error, label);
                assert.equal(calls[req.counter], want.reaches ? 1 : 0, label + ": the apply step is reached exactly when the request is allowed");
            }
        }
    });
}

test("owner-only writes: the product delete inside an operation or a batch is refused for EVERY role, before any role question (unchanged)", async () => {
    for (const ep of ENDPOINTS.filter((e) => e.label !== "recordMutation")) {
        for (const role of ROLES) {
            reset(role);
            const req = ep.make("inventory", "delete");
            const res = await call(req);
            assert.equal(res.statusCode, 400, ep.label + " as " + role);
            assert.equal(jsonBody(res).error, "cascade-delete-not-allowed");
            assert.equal(calls[req.counter], 0);
        }
    }
});

// RA2a: what the LOWEST role may still write on each endpoint, written by hand and independent of lib/rolePolicy.js. Staff do the sales
// (order create/update, stock and batch decrements, transactions, supplier and stock_batch rows a completion needs); they may not touch
// staff docs, the tombstone, products, an order delete, anything on the restock operation type, or anything on the import batch endpoint.
const STAFF_MAY = (endpoint, entity, action) => {
    if (endpoint === "recordMutationsBatch") return false;                          // the import endpoint is importExport
    if (endpoint === "recordOperation (restock)") return false;                     // the restock operation type is restock
    // RA2b-1: a staff completion must carry exactly ONE order op (its own order, completed); these one-op bodies carry none, or a generic one.
    if (endpoint === "recordOperation (completeOrder)") return false;
    if (entity === "staff" || entity === "removed_staff" || entity === "inventory") return false;
    if (entity === "order" && action === "delete") return false;
    // RA2b-1: these generic bodies are not the caller's own order or a sale row sold by the caller, so the seller binding refuses them.
    // What staff MAY write there is pinned with real shapes in index.handlers.sellerBinding.test.js.
    if (entity === "order" || entity === "transaction") return false;
    return true;
};

test("RA2a grid: on every endpoint x entity x action the lowest role gets exactly what the hand-written table says (200 reaches the write, 403 role-not-allowed reaches none)", async () => {
    let allowed = 0, refused = 0;
    for (const ep of ENDPOINTS) {
        for (const entity of Object.keys(ENTITY_COLLECTIONS)) {
            for (const action of ["create", "update", "delete"]) {
                // The product delete is refused by the validator inside an operation or a batch (400 for every role): not a role question.
                if (entity === "inventory" && action === "delete" && ep.label !== "recordMutation") continue;
                reset("staff");
                const req = ep.make(entity, action);
                const res = await call(req);
                const label = ep.label + " " + entity + ":" + action + " as staff -> " + JSON.stringify(jsonBody(res));
                if (STAFF_MAY(ep.label, entity, action)) {
                    assert.equal(res.statusCode, 200, label);
                    assert.equal(calls[req.counter], 1, label);
                    allowed++;
                } else {
                    assert.equal(res.statusCode, 403, label);
                    assert.equal(jsonBody(res).error, "role-not-allowed", label);
                    assert.equal(calls[req.counter], 0, label + ": a refused write reaches no apply step");
                    refused++;
                }
            }
        }
    }
    assert.ok(allowed >= 6 && refused >= 40, "the loop really ran both ways: " + allowed + " allowed, " + refused + " refused");
});

test("RA2a grid: a manager gets what staff get PLUS order delete and the restock operation, and still no staff doc, tombstone or product write on the single endpoints", async () => {
    const MANAGER_MAY = (endpoint, entity, action) => {
        if (entity === "staff" || entity === "removed_staff") return false;
        if (entity === "inventory" && !(endpoint === "recordMutationsBatch" && action !== "delete")) return false;   // import may still add/update products (KNOWN-ISSUES 188)
        return true;
    };
    for (const ep of ENDPOINTS) {
        for (const entity of Object.keys(ENTITY_COLLECTIONS)) {
            for (const action of ["create", "update", "delete"]) {
                if (entity === "inventory" && action === "delete" && ep.label !== "recordMutation") continue;
                reset("manager");
                const req = ep.make(entity, action);
                const res = await call(req);
                const label = ep.label + " " + entity + ":" + action + " as manager -> " + JSON.stringify(jsonBody(res));
                if (MANAGER_MAY(ep.label, entity, action)) { assert.equal(res.statusCode, 200, label); assert.equal(calls[req.counter], 1, label); }
                else { assert.equal(res.statusCode, 403, label); assert.equal(calls[req.counter], 0, label); }
            }
        }
    }
});

test("REGRESSION: the real operations a staff-role phone sends today (an order completion delta) still pass the role gate; a restock is the restock capability", async () => {
    reset("staff");
    let res = await call({ handler: "recordOperation", counter: "operation", body: { env: "test", requestId: "completeOrder:real1", opType: "completeOrder", clientTimestamp: 1,
        ops: [{ kind: "delta", entity: "inventory", entityId: "p1", deltas: { stock: -1 }, floors: { stock: 0 } },
              { kind: "mutation", entity: "order", entityId: "ORD-1", action: "update", before: { staffId: "S-1", status: "pending" }, after: { staffId: "S-1", status: "completed" } },
              { kind: "mutation", entity: "transaction", entityId: "TX-1", action: "create", before: null, after: { txId: "TX-1", kind: "sale", staffId: "S-1", orderId: "ORD-1" } }] } });
    assert.equal(res.statusCode, 200, JSON.stringify(jsonBody(res)));
    assert.equal(calls.operation, 1);
    for (const [role, status] of [["staff", 403], ["manager", 200], ["admin", 200], ["owner", 200]]) {
        reset(role);
        res = await call({ handler: "recordOperation", counter: "operation", body: { env: "test", requestId: "restock:real1", opType: "restock", clientTimestamp: 1,
            ops: [{ kind: "delta", entity: "inventory", entityId: "p1", deltas: { stock: 3 }, floors: { stock: 0 } }] } });
        assert.equal(res.statusCode, status, role + " " + JSON.stringify(jsonBody(res)));
        assert.equal(calls.operation, status === 200 ? 1 : 0, role);
    }
});

test("REGRESSION (NO1): a staff-role phone can create an order through createOrder (a mint plus one order create is not owner-only)", async () => {
    for (const role of ROLES) {
        reset(role);
        const res = await call({ handler: "recordOperation", counter: "operation", body: { env: "test", requestId: "createOrder:real1", opType: "createOrder", clientTimestamp: 1,
            ops: [{ kind: "mint", counter: "order", bind: "o" },
                  { kind: "mutation", entity: "order", entityId: "{{o}}", action: "create", before: null, after: { orderId: "{{o}}", staffId: "S-1", status: "pending" } }] } });
        assert.equal(res.statusCode, 200, role + " " + JSON.stringify(jsonBody(res)));
        assert.equal(calls.operation, 1, role);
    }
});

test("NO1 review: a createOrder that carries a staff delete or a removed_staff tombstone is refused for EVERY role (400 invalid-order, nothing applied): the op type cannot smuggle the owner-only writes", async () => {
    const order = [{ kind: "mint", counter: "order", bind: "o" },
                   { kind: "mutation", entity: "order", entityId: "{{o}}", action: "create", before: null, after: { orderId: "{{o}}" } }];
    for (const [entity, action] of SENSITIVE) {
        for (const role of ROLES) {
            reset(role);
            const extra = Object.assign({ kind: "mutation", entity: entity, entityId: "X1", action: action }, docs(action));
            const res = await call({ handler: "recordOperation", counter: "operation", body: { env: "test", requestId: "createOrder:smuggle" + (++seq), opType: "createOrder", clientTimestamp: 1, ops: order.concat([extra]) } });
            const label = entity + ":" + action + " as " + role + " -> " + JSON.stringify(jsonBody(res));
            assert.equal(res.statusCode, 400, label);
            assert.equal(jsonBody(res).error, "invalid-order", label);
            assert.equal(jsonBody(res).opIndex, 2, label);
            assert.equal(calls.operation, 0, label);
        }
    }
});

test("a mixed operation is refused as a whole: one staff delete among harmless ops is 403 and NOTHING is applied", async () => {
    reset("staff");
    const res = await call({ handler: "recordOperation", counter: "operation", body: { env: "test", requestId: "completeOrder:mixed", opType: "completeOrder", clientTimestamp: 1, ops: [
        { kind: "delta", entity: "inventory", entityId: "p1", deltas: { stock: -1 }, floors: { stock: 0 } },
        Object.assign({ kind: "mutation", entity: "order", entityId: "ORD-1", action: "update" }, docs("update")),
        Object.assign({ kind: "mutation", entity: "staff", entityId: "S1", action: "delete" }, docs("delete"))
    ] } });
    assert.equal(res.statusCode, 403);
    assert.equal(jsonBody(res).error, "role-not-allowed");
    assert.equal(calls.operation, 0);
});

test("a batch refuses on ANY item: one staff delete among ordinary updates is 403 for a non-owner and nothing is applied", async () => {
    reset("manager");
    const res = await call({ handler: "recordMutationsBatch", counter: "batch", body: { env: "test", entity: "staff", requestId: "req-mixedbatch", items: [
        Object.assign({ entityId: "S1", action: "update" }, docs("update")),
        Object.assign({ entityId: "S2", action: "delete" }, docs("delete"))
    ] } });
    assert.equal(res.statusCode, 403);
    assert.equal(jsonBody(res).error, "role-not-allowed");
    assert.equal(calls.batch, 0);
});

test("the role is the MEMBER doc's, never users/{uid}'s: a staff member whose users doc claims owner is still refused on all three endpoints", async () => {
    for (const ep of ENDPOINTS) {
        reset("staff");
        mockState.docs["users/" + UID].role = "owner";   // the lie (S2f-1)
        const req = ep.make("staff", "delete");
        const res = await call(req);
        assert.equal(res.statusCode, 403, ep.label);
        assert.equal(jsonBody(res).error, "role-not-allowed", ep.label);
        assert.equal(calls[req.counter], 0, ep.label);
    }
});
