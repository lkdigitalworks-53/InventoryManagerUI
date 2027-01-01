"use strict";
// RA2b-1: seller binding and completed-order guard at the HTTP edge. A role without `reassignSeller` (today: staff) writes only orders
// sold by its OWN linked staff profile and only sale rows with that profile; a role without `adjustOrders` never touches a completed
// order and completes one only inside a completeOrder operation. The gate, deriveContext and the validators are REAL; the staff-profile
// read is the harness collection query (counted, and made to fail); the apply step is mocked and COUNTED: a refused request must reach
// no write. Pure rules: rolePolicy.sellerBinding.test.js. Cases SB-01..SB-16.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { installMocks, seedHappyPathAuth, mockReq, mockRes, jsonBody } = require("./testSupport/handlerHarness");

const { handlers, mockState } = installMocks();
const HOME = "home-tenant";
const UID = "caller-uid";
const STAFF_PATH = "tenants/" + HOME + "/staff";
const ROLES = ["owner", "admin", "manager", "staff"];
const calls = { mutation: 0, delta: 0, batch: 0, operation: 0 };

// The staff docs the lookup sees. Default: the caller's login is on profile S-1, and a colleague S-2 is on another login.
function reset(role, staffDocs) {
    mockState.docs = {};
    mockState.setCalls = [];
    mockState.collectionGetCalls = [];
    mockState.collectionGetError = null;
    mockState.verifyIdToken = async () => ({ uid: UID });
    for (const k of Object.keys(calls)) calls[k] = 0;
    const counted = (key, counter, value) => Object.defineProperty(mockState, key, { configurable: true, enumerable: true, get() { calls[counter]++; return value; } });
    counted("applyMutationResult", "mutation", { ok: true });
    counted("applyDeltaResult", "delta", { ok: true, after: {} });
    counted("applyMutationsBatchResult", "batch", { ok: true, results: [] });
    counted("applyOperationResult", "operation", { ok: true, results: [] });
    seedHappyPathAuth(mockState, { uid: UID, tenantId: HOME, role: role });
    mockState.collections = { [STAFF_PATH]: staffDocs || [{ id: "S-1", data: { appUid: UID } }, { id: "S-2", data: { appUid: "other-uid" } }] };
}
const lookups = () => mockState.collectionGetCalls.filter((p) => p === STAFF_PATH).length;

let seq = 0;
async function call(handler, body) {
    const res = mockRes();
    await handlers[handler](mockReq({ body: body }), res);
    return res;
}
const mutate = (entity, action, before, after, id) => call("recordMutation", { env: "test", entity: entity, entityId: id || "ORD-1", action: action, requestId: "sb-" + (++seq), before: before, after: after, clientTimestamp: 1 });
const operation = (opType, ops) => call("recordOperation", { env: "test", requestId: opType + ":sb" + (++seq), opType: opType, clientTimestamp: 1, ops: ops });
const delta = (entity, deltas) => call("recordDelta", { env: "test", entity: entity, entityId: "X1", requestId: "sb-" + (++seq), deltas: deltas, floors: {}, clamps: {}, clientTimestamp: 1 });
function expect(res, status, counter, label, wanted) {
    const body = jsonBody(res);
    assert.equal(res.statusCode, status, label + " -> " + res.statusCode + " " + JSON.stringify(body));
    if (status === 403) assert.equal(body.error, "role-not-allowed", label);
    assert.equal(calls[counter], status === 200 ? 1 : 0, label + (status === 200 ? " reaches the write once" : " reaches no write"));
    void wanted;
}

const ord = (staffId, status, extra) => Object.assign({ orderId: "ORD-1", staffId: staffId, status: status }, extra || {});
const sale = (over) => ({ kind: "mutation", entity: "transaction", entityId: "TX-1", action: "create", before: null, after: Object.assign({ txId: "TX-1", kind: "sale", staffId: "S-1", orderId: "ORD-1" }, over || {}) });
const orderOp = (before, after) => ({ kind: "mutation", entity: "order", entityId: "ORD-1", action: "update", before: before, after: after });
const stockOp = { kind: "delta", entity: "inventory", entityId: "p1", deltas: { stock: -1 }, floors: { stock: 0 } };
const completion = (over) => [stockOp, orderOp(ord("S-1", "pending"), ord("S-1", "completed")), sale()].map((op, i) => (over && over[i] !== undefined ? over[i] : op)).filter((op) => op !== null);

test("SB-01 recordMutation order update: a staff token edits its OWN pending order; another seller's order, a reassigned seller, a missing before are 403 and reach no write", async () => {
    reset("staff"); expect(await mutate("order", "update", ord("S-1", "pending"), ord("S-1", "pending", { notes: "x" })), 200, "mutation", "own order");
    reset("staff"); expect(await mutate("order", "update", ord("S-2", "pending"), ord("S-2", "pending", { notes: "x" })), 403, "mutation", "a colleague's order");
    reset("staff"); expect(await mutate("order", "update", ord("S-1", "pending"), ord("S-2", "pending")), 403, "mutation", "hands its order to a colleague");
    reset("staff"); expect(await mutate("order", "update", ord("S-2", "pending"), ord("S-1", "pending")), 403, "mutation", "takes a colleague's order");
    reset("staff"); expect(await mutate("order", "update", ord("", "pending"), ord("", "pending")), 403, "mutation", "an order with no seller belongs to nobody");
    reset("staff"); expect(await mutate("order", "update", { orderId: "ORD-1", status: "pending" }, { orderId: "ORD-1", status: "pending" }), 403, "mutation", "no staffId field");
    reset("staff"); expect(await mutate("order", "update", ord(7, "pending"), ord(7, "pending")), 403, "mutation", "a non-string staffId");
});

test("SB-02 completed-order guard on recordMutation: staff cannot change a completed order, and cannot complete one outside the completion operation", async () => {
    reset("staff"); expect(await mutate("order", "update", ord("S-1", "completed"), ord("S-1", "completed", { notes: "x" })), 403, "mutation", "edit a completed order");
    reset("staff"); expect(await mutate("order", "update", ord("S-1", "completed"), ord("S-1", "pending")), 403, "mutation", "reopen a completed order");
    reset("staff"); expect(await mutate("order", "update", ord("S-1", "pending"), ord("S-1", "completed")), 403, "mutation", "complete by a plain update (no stock, no sale row)");
    reset("staff"); expect(await mutate("order", "update", ord("S-1", "pending"), ord("S-1", "out of stock")), 200, "mutation", "any other status is still the seller's own edit");
});

const createOp = (after) => operation("createOrder", [{ kind: "mint", counter: "order", bind: "o" },
    { kind: "mutation", entity: "order", entityId: "{{o}}", action: "create", before: null, after: Object.assign({}, after, { orderId: "{{o}}" }) }]);

test("SB-03 order create: a staff token creates only its own order, only through createOrder, never straight into completed; delete stays deleteOrders", async () => {
    reset("staff"); expect(await createOp(ord("S-1", "pending")), 200, "operation", "own create");
    reset("staff"); expect(await createOp(ord("S-2", "pending")), 403, "operation", "create op for a colleague");
    reset("staff"); expect(await createOp(ord("S-1", "completed")), 403, "operation", "create op already completed");
    reset("staff"); expect(await mutate("order", "create", null, ord("S-1", "pending")), 403, "mutation", "own create outside createOrder (picks its own id)");
    reset("staff"); expect(await mutate("order", "create", null, ord("S-2", "pending")), 403, "mutation", "create for a colleague");
    reset("staff"); expect(await mutate("order", "create", null, ord("S-1", "completed")), 403, "mutation", "create already completed");
    reset("staff"); expect(await mutate("order", "delete", ord("S-1", "pending"), null), 403, "mutation", "delete");
});

test("SB-04 an unlinked login and a login on two profiles are refused on every order write (whose order is mine has no answer); a stranger's profile does not count", async () => {
    const cases = {
        "no staff docs at all": [],
        "only a colleague's profile": [{ id: "S-2", data: { appUid: "other-uid" } }],
        "one login on two profiles": [{ id: "S-1", data: { appUid: UID } }, { id: "S-3", data: { appUid: UID } }],
        "a profile with an empty uid": [{ id: "S-1", data: { appUid: "" } }]
    };
    for (const name of Object.keys(cases)) {
        reset("staff", cases[name]); expect(await mutate("order", "update", ord("S-1", "pending"), ord("S-1", "pending")), 403, "mutation", name + " (update)");
        reset("staff", cases[name]); expect(await mutate("order", "create", null, ord("S-1", "pending")), 403, "mutation", name + " (create)");
        reset("staff", cases[name]); expect(await operation("completeOrder", completion()), 403, "operation", name + " (completion)");
        reset("staff", cases[name]); expect(await operation("createOrder", [{ kind: "mint", counter: "order", bind: "o" }, { kind: "mutation", entity: "order", entityId: "{{o}}", action: "create", before: null, after: ord("S-1", "pending", { orderId: "{{o}}" }) }]), 403, "operation", name + " (create op)");
    }
});

test("SB-05 the profile read failing is a retryable 500 write-unavailable, never a terminal 403 (a failed read says nothing about the request), and reaches no write", async () => {
    for (const run of [
        () => mutate("order", "update", ord("S-1", "pending"), ord("S-1", "pending")),
        () => operation("completeOrder", completion())
    ]) {
        reset("staff"); mockState.collectionGetError = new Error("boom");
        const res = await run();
        assert.equal(res.statusCode, 500); assert.equal(jsonBody(res).error, "write-unavailable");
        assert.deepEqual(Object.values(calls), [0, 0, 0, 0], "no write");
    }
    reset("manager"); mockState.collectionGetError = new Error("boom");
    expect(await mutate("order", "update", ord("S-1", "pending"), ord("S-9", "pending")), 200, "mutation", "a manager never reads the profile, so a failing read cannot touch it");
});

test("SB-06 the profile is read only when needed: a staff order or sale write reads once; owner, admin, manager, and a staff write of anything else read nothing", async () => {
    reset("staff"); await mutate("order", "update", ord("S-1", "pending"), ord("S-1", "pending")); assert.equal(lookups(), 1, "staff order update");
    reset("staff"); await operation("completeOrder", completion()); assert.equal(lookups(), 1, "staff completion: ONE read for the whole operation");
    reset("staff"); await mutate("supplier", "update", { a: 1 }, { a: 2 }, "SUP-1"); assert.equal(lookups(), 0, "staff supplier");
    reset("staff"); await delta("inventory", { stock: -1 }); assert.equal(lookups(), 0, "staff stock delta");
    reset("staff"); await mutate("stock_batch", "update", { qtyRemaining: 3 }, { qtyRemaining: 2 }, "B-1"); assert.equal(lookups(), 0, "staff batch");
    reset("staff"); await operation("completeOrder", [stockOp]); assert.equal(lookups(), 0, "a completion with no order or sale entity is refused without a read");
    for (const role of ["owner", "admin", "manager"]) {
        reset(role); await mutate("order", "update", ord("S-9", "completed"), ord("S-8", "pending")); assert.equal(lookups(), 0, role + " order update");
        reset(role); await operation("completeOrder", completion()); assert.equal(lookups(), 0, role + " completion");
    }
});

test("SB-07 completeOrder operation: the real staff completion passes; the order must be the caller's, pending, and end completed", async () => {
    reset("staff"); expect(await operation("completeOrder", completion()), 200, "operation", "own completion");
    reset("staff"); expect(await operation("completeOrder", completion({ 1: orderOp(ord("S-2", "pending"), ord("S-2", "completed")), 2: sale({ staffId: "S-2" }) })), 403, "operation", "a colleague's order");
    reset("staff"); expect(await operation("completeOrder", completion({ 1: orderOp(ord("S-1", "completed"), ord("S-1", "completed")) })), 403, "operation", "complete twice");
    reset("staff"); expect(await operation("completeOrder", completion({ 1: orderOp(ord("S-1", "pending"), ord("S-1", "pending")) })), 403, "operation", "a completion that does not complete");
    reset("staff"); expect(await operation("completeOrder", completion({ 1: orderOp(ord("S-1", "pending"), ord("S-2", "completed")) })), 403, "operation", "completes and hands over the order");
    reset("staff"); expect(await operation("completeOrder", completion({ 1: { kind: "mutation", entity: "order", entityId: "ORD-1", action: "create", before: null, after: ord("S-1", "pending") } })), 403, "operation", "an order create inside a completion");
});

test("SB-08 completeOrder operation shape: exactly one order op; no order op, two order ops and a stray order delete are 403 for a staff token", async () => {
    reset("staff"); expect(await operation("completeOrder", [stockOp]), 403, "operation", "no order op");
    reset("staff"); expect(await operation("completeOrder", [stockOp, sale()]), 403, "operation", "a sale row with no order op");
    const two = completion().concat([orderOp(ord("S-1", "pending", { orderId: "ORD-2" }), ord("S-1", "completed", { orderId: "ORD-2" }))]);
    two[3].entityId = "ORD-2";
    reset("staff"); expect(await operation("completeOrder", two), 403, "operation", "two orders in one completion");
    reset("staff"); expect(await operation("completeOrder", completion().concat([{ kind: "mutation", entity: "order", entityId: "ORD-9", action: "delete", before: ord("S-1", "pending"), after: null }])), 403, "operation", "a delete beside the completion");
});

test("SB-09 sale rows inside a completion: kind sale, sold by the caller, for the order being completed, create only", async () => {
    reset("staff"); expect(await operation("completeOrder", completion({ 2: sale({ kind: "return" }) })), 403, "operation", "a return row");
    reset("staff"); expect(await operation("completeOrder", completion({ 2: sale({ staffId: "S-2" }) })), 403, "operation", "a sale sold by a colleague");
    reset("staff"); expect(await operation("completeOrder", completion({ 2: sale({ orderId: "ORD-OTHER" }) })), 403, "operation", "a sale of another order");
    reset("staff"); expect(await operation("completeOrder", completion({ 2: Object.assign(sale(), { action: "update", before: { txId: "TX-1" } }) })), 403, "operation", "an update of a ledger row");
    reset("staff"); expect(await operation("completeOrder", completion({ 2: Object.assign(sale(), { action: "delete", before: { txId: "TX-1" }, after: null }) })), 403, "operation", "a delete of a ledger row");
    reset("staff"); expect(await operation("completeOrder", completion().concat([sale({ txId: "TX-2" })].map((t) => Object.assign(t, { entityId: "TX-2" })))), 200, "operation", "a second sale row of the same order (one per line)");
    reset("staff"); expect(await operation("completeOrder", [stockOp, orderOp(ord("S-1", "pending"), ord("S-1", "completed"))]), 200, "operation", "an order with no sale rows still completes");
});

test("SB-10 createOrder operation: a staff token creates its own pending order; a colleague's, a completed one, and an extra order op are 403", async () => {
    const mint = { kind: "mint", counter: "order", bind: "o" };
    const create = (after) => ({ kind: "mutation", entity: "order", entityId: "{{o}}", action: "create", before: null, after: after });
    reset("staff"); expect(await operation("createOrder", [mint, create(ord("S-1", "pending", { orderId: "{{o}}" }))]), 200, "operation", "own");
    reset("staff"); expect(await operation("createOrder", [mint, create(ord("S-2", "pending", { orderId: "{{o}}" }))]), 403, "operation", "for a colleague");
    reset("staff"); expect(await operation("createOrder", [mint, create(ord("S-1", "completed", { orderId: "{{o}}" }))]), 403, "operation", "already completed");
    for (const role of ["owner", "admin", "manager"]) {
        reset(role); expect(await operation("createOrder", [mint, create(ord("S-2", "pending", { orderId: "{{o}}" }))]), 200, "operation", role + " creates for a colleague");
    }
});

test("SB-11 no other operation type carries an order or a sale row for a staff token: restock and addProduct are refused by type, adjustOrder by its shape validator, and none writes", async () => {
    for (const opType of ["adjustOrder", "restock", "addProduct"]) {
        reset("staff");
        const res = await operation(opType, completion());
        assert.ok(res.statusCode === 403 || res.statusCode === 400, opType + " " + res.statusCode + " " + JSON.stringify(jsonBody(res)));
        assert.deepEqual(Object.values(calls), [0, 0, 0, 0], opType + " reaches no write");
    }
});

test("SB-12 sale rows: a staff token writes none outside a completion (own or not); owner, admin, manager write any ledger row", async () => {
    const tx = (over) => Object.assign({ txId: "TX-1", kind: "sale", staffId: "S-1", orderId: "ORD-1" }, over || {});
    reset("staff"); expect(await mutate("transaction", "create", null, tx(), "TX-1"), 403, "mutation", "own sale with no order behind it");
    reset("staff"); expect(await mutate("transaction", "create", null, tx({ kind: "return" }), "TX-1"), 403, "mutation", "a return");
    reset("staff"); expect(await mutate("transaction", "create", null, tx({ staffId: "S-2" }), "TX-1"), 403, "mutation", "a colleague's sale");
    reset("staff"); expect(await mutate("transaction", "update", tx(), tx({ amount: 1 }), "TX-1"), 403, "mutation", "update a ledger row");
    reset("staff"); expect(await mutate("transaction", "delete", tx(), null, "TX-1"), 403, "mutation", "delete a ledger row");
    reset("staff"); expect(await operation("completeOrder", completion()), 200, "operation", "the sale row inside its completion");
    for (const role of ["owner", "admin", "manager"]) { reset(role); expect(await mutate("transaction", "create", null, tx({ kind: "return", staffId: "S-2" }), "TX-1"), 200, "mutation", role + " writes any ledger row"); }
});

test("SB-13 owner, admin, manager are untouched by the binding: any seller, completed orders, reassign, create completed, any completion shape (their own rules live in RA2a)", async () => {
    for (const role of ["owner", "admin", "manager"]) {
        reset(role); expect(await mutate("order", "update", ord("S-2", "completed"), ord("S-1", "completed")), 200, "mutation", role + " reassigns a completed order");
        reset(role); expect(await mutate("order", "create", null, ord("S-2", "completed")), 200, "mutation", role + " creates a completed order");
        reset(role); expect(await operation("completeOrder", [stockOp]), 200, "operation", role + " completion without an order op");
        reset(role, []); expect(await mutate("order", "update", ord("S-2", "pending"), ord("S-3", "pending")), 200, "mutation", role + " needs no profile");
    }
});

test("SB-14 recordDelta names stock or a batch and nothing else, for EVERY role (KNOWN-ISSUES 260): order, transaction, staff and supplier deltas are 403 with no write", async () => {
    for (const role of ROLES) {
        for (const entity of ["order", "transaction", "staff", "supplier", "removed_staff"]) { reset(role); expect(await delta(entity, { total: 5 }), 403, "delta", role + " " + entity); }
        const want = role === "staff" ? 403 : 200;   // RA2b-2: staff have no recordDelta at all
        reset(role); expect(await delta("inventory", { stock: -1 }), want, "delta", role + " lowers stock");
        reset(role); expect(await delta("stock_batch", { qtyRemaining: -1 }), want, "delta", role + " lowers a batch");
    }
});

test("SB-15 monkey: 400 random staff order and sale bodies never 500 and write exactly when they are an update of the caller's own non-completed order (a create outside createOrder never writes)", async () => {
    let seed = 20261209;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const sellers = ["S-1", "S-2", "", null, 7, undefined];
    const statuses = ["pending", "completed", "out of stock", "", undefined];
    let allowed = 0, refused = 0;
    for (let n = 0; n < 400; ++n) {
        const action = pick(["create", "update"]);
        const bs = pick(sellers), as = rnd() < 0.7 ? bs : pick(sellers);
        const b = ord(bs, pick(statuses)), a = ord(as, pick(statuses));
        if (bs === undefined) delete b.staffId;
        if (as === undefined) delete a.staffId;
        reset("staff");
        const res = await mutate("order", action, action === "create" ? null : b, a);
        assert.ok(res.statusCode === 200 || res.statusCode === 403 || res.statusCode === 400, "status " + res.statusCode + " " + JSON.stringify(jsonBody(res)));
        const ok = action === "create"
            ? false
            : b.staffId === "S-1" && a.staffId === b.staffId && b.status !== "completed" && a.status !== "completed";
        if (res.statusCode === 400) continue;   // the validator's own shape rule (e.g. a status the order doc may not carry)
        assert.equal(res.statusCode === 200, ok, JSON.stringify([action, b, a]));
        assert.equal(calls.mutation, ok ? 1 : 0);
        if (ok) allowed++; else refused++;
    }
    assert.ok(allowed > 10 && refused > 100, allowed + " / " + refused);
});

test("SB-16 guard (RA2b-1): the profile read exists at exactly the two write sites that need it, answers a failed read with the retryable code, and recordDelta never reads", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "index.js"), "utf8").replace(/\/\/[^\n]*/g, "");
    assert.equal(src.split("await loadOwnStaffIds(db").length - 1, 2, "recordMutation and recordOperation");
    assert.equal(src.split("ownStaffIds === CONTEXT_FAILED").length - 1, 2);
    const delta = src.slice(src.indexOf("exports.recordDelta"), src.indexOf("exports.recordOperation"));
    assert.equal(delta.indexOf("loadOwnStaffIds"), -1, "no read for a delta");
    assert.ok(/appUid", "==", actorUid\)\.limit\(2\)/.test(src), "looks the caller up by login, two rows are enough to see an ambiguity");
});

// ---- PR #247 review: the delta doors around "staff may not raise stock" and "products are owner/admin work" ----
const rawDelta = (entity, deltas, clamps) => call("recordDelta", { env: "test", entity: entity, entityId: "X1", requestId: "sb-" + (++seq), deltas: deltas, floors: {}, clamps: clamps || {}, clientTimestamp: 1 });

test("SB-17 recordDelta: a positive clamp is refused for staff and allowed for owner; since RA2b-2 even the clamp of 0 is refused for staff", async () => {
    reset("staff"); expect(await rawDelta("inventory", { stock: -1 }, { stock: 1000 }), 403, "delta", "clamp lifts the stock to 1000");
    reset("staff"); expect(await rawDelta("stock_batch", { qtyRemaining: -1 }, { qtyRemaining: 1000 }), 403, "delta", "same on a batch");
    reset("staff"); expect(await rawDelta("inventory", { stock: -1 }, { stock: 0 }), 403, "delta", "a clamped sale outside a completion");
    reset("owner"); expect(await rawDelta("inventory", { stock: -1 }, { stock: 1000 }), 200, "delta", "the owner may raise");
});

test("SB-18 recordDelta: a bound that is not a finite number is 400 before any write, for every role", async () => {
    for (const bad of ["1000", null, [1000], true, {}]) {
        reset("owner");
        const res = await rawDelta("inventory", { stock: -1 }, { stock: bad });
        assert.equal(res.statusCode, 400, JSON.stringify(bad));
        assert.equal(jsonBody(res).error, "invalid-delta-bound");
        assert.equal(calls.delta, 0);
    }
});

test("SB-19 recordDelta: only stock on a product and qtyRemaining on a batch, for every role (price, name, unitCost are refused)", async () => {
    for (const role of ROLES) {
        for (const deltas of [{ price: -100 }, { name: -1 }, { stock: -1, price: -1 }]) {
            reset(role); expect(await rawDelta("inventory", deltas), 403, "delta", role + " " + JSON.stringify(deltas));
        }
        reset(role); expect(await rawDelta("stock_batch", { unitCost: -5 }), 403, "delta", role + " unitCost");
        reset(role); expect(await rawDelta("stock_batch", { qtyRemaining: -1 }), role === "staff" ? 403 : 200, "delta", role + " batch quantity");
    }
});

test("SB-20 recordOperation: a staff completion with a raising clamp or a price delta is refused whole", async () => {
    reset("staff"); expect(await operation("completeOrder", completion({ 0: Object.assign({}, stockOp, { floors: {}, clamps: { stock: 1000 } }) })), 403, "operation", "clamp inside a completion");
    reset("staff"); expect(await operation("completeOrder", completion({ 0: Object.assign({}, stockOp, { deltas: { price: -1 }, floors: {} }) })), 403, "operation", "price inside a completion");
    reset("staff"); expect(await operation("completeOrder", completion({ 0: Object.assign({}, stockOp, { floors: {}, clamps: { stock: 0 } }) })), 200, "operation", "the clamped completion the phone sends");
});

test("SB-21 a batch quantity that is not a number or a string is refused; a staff order update cannot rename the order inside the doc", async () => {
    for (const q of [[1000], true, { v: 1 }]) {
        reset("staff"); expect(await mutate("stock_batch", "update", { qtyRemaining: 1 }, { qtyRemaining: q }, "B1"), 403, "mutation", JSON.stringify(q));
    }
    reset("staff"); expect(await mutate("order", "update", ord("S-1", "pending"), ord("S-1", "pending", { orderId: "ORD-2" })), 403, "mutation", "takes another order's id");
});
