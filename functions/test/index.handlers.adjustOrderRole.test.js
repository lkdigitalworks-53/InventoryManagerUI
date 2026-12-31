"use strict";

// AO1 (design D-AO-9): an order adjustment may be sent by owner, admin and manager, the rule DataModel.onAdjustOrder applies on the phone.
// The server repeats it for this op type (the other write paths stay open to staff: KNOWN-ISSUES 183). The role gate, deriveContext and the validators are REAL; the apply
// step is mocked and COUNTED (a refused request must never reach it: zero writes). See testSupport/handlerHarness.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { installMocks, seedHappyPathAuth, mockReq, mockRes, jsonBody } = require("./testSupport/handlerHarness");

const { handlers, mockState } = installMocks();
const HOME = "home-tenant";
const UID = "caller-uid";
const ROLES = ["owner", "admin", "manager", "staff"];
const ALLOWED = { owner: true, admin: true, manager: true, staff: false };

let applied = 0;
function reset(role) {
    mockState.docs = {};
    mockState.setCalls = [];
    mockState.verifyIdToken = async () => ({ uid: UID });
    applied = 0;
    Object.defineProperty(mockState, "applyOperationResult", { configurable: true, enumerable: true, get() { applied++; return { ok: true, results: [] }; } });
    seedHappyPathAuth(mockState, { uid: UID, tenantId: HOME, role: role });
    // RA2b-1: the caller's login sits on staff profile S-1 (what the seller binding reads for a staff token).
    mockState.collections = { ["tenants/" + HOME + "/staff"]: [{ id: "S-1", data: { appUid: UID } }] };
}

const ORDER = "ORD-001";
const before = () => ({ orderId: ORDER, status: "completed", adjustments: [], products: [] });
const after = () => ({ orderId: ORDER, status: "completed", adjustments: [{ reason: "return" }], products: [] });
const validOps = () => [
    { kind: "mutation", entity: "transaction", entityId: "tx-1", action: "create", before: null, after: { txId: "tx-1", kind: "return", orderId: ORDER } },
    { kind: "mutation", entity: "order", entityId: ORDER, action: "update", before: before(), after: after() }
];
let seq = 0;
const send = (opType, ops) => ({ env: "test", requestId: opType + ":t" + (++seq), opType: opType, clientTimestamp: 1, ops: ops });
async function call(body) {
    const res = mockRes();
    await handlers.recordOperation(mockReq({ body: body }), res);
    return res;
}

test("R-1 adjustOrder: owner, admin and manager reach the apply step; staff is 403 role-not-allowed and reaches no write", async () => {
    for (const role of ROLES) {
        reset(role);
        const res = await call(send("adjustOrder", validOps()));
        const label = "as " + role + " -> " + JSON.stringify(jsonBody(res));
        if (ALLOWED[role]) { assert.equal(res.statusCode, 200, label); assert.equal(applied, 1, label); }
        else { assert.equal(res.statusCode, 403, label); assert.equal(jsonBody(res).error, "role-not-allowed", label); assert.equal(applied, 0, label); }
    }
});

test("R-2 a malformed adjustOrder is refused by the validator BEFORE the role question: 400 invalid-adjustment for every role, nothing applied", async () => {
    for (const role of ROLES) {
        reset(role);
        const res = await call(send("adjustOrder", validOps().slice(1)));   // no ledger row
        assert.equal(res.statusCode, 400, role);
        assert.equal(jsonBody(res).error, "invalid-adjustment", role);
        assert.equal(applied, 0, role);
    }
});

test("R-3 REGRESSION: the staff-role phone's own operations (completion, create order) still pass; restock is now the restock capability (RA2a: staff 403, manager 200)", async () => {
    reset("staff");
    let res = await call(send("completeOrder", [{ kind: "delta", entity: "inventory", entityId: "p1", deltas: { stock: -1 }, floors: { stock: 0 } },
        { kind: "mutation", entity: "order", entityId: ORDER, action: "update", before: { staffId: "S-1", status: "pending" }, after: { staffId: "S-1", status: "completed" } }]));
    assert.equal(res.statusCode, 200, "completeOrder " + JSON.stringify(jsonBody(res)));
    assert.equal(applied, 1, "completeOrder");
    const restock = () => send("restock", [{ kind: "delta", entity: "inventory", entityId: "p1", deltas: { stock: 3 }, floors: { stock: 0 } }]);
    reset("staff");
    res = await call(restock());
    assert.equal(res.statusCode, 403, "staff restock " + JSON.stringify(jsonBody(res)));
    assert.equal(jsonBody(res).error, "role-not-allowed");
    assert.equal(applied, 0, "a refused restock reaches no write");
    reset("manager");
    res = await call(restock());
    assert.equal(res.statusCode, 200, "manager restock " + JSON.stringify(jsonBody(res)));
    assert.equal(applied, 1);
    reset("staff");
    res = await call(send("createOrder", [{ kind: "mint", counter: "order", bind: "o" },
        { kind: "mutation", entity: "order", entityId: "{{o}}", action: "create", before: null, after: { orderId: "{{o}}", status: "pending", staffId: "S-1" } }]));
    assert.equal(res.statusCode, 200, JSON.stringify(jsonBody(res)));
    assert.equal(applied, 1);
});

test("R-4 a manager's adjustment does not get the owner-only writes: the shape check leaves no staff delete or tombstone to carry (400 for every role)", async () => {
    for (const role of ROLES) {
        reset(role);
        const ops = validOps();
        ops.unshift({ kind: "mutation", entity: "removed_staff", entityId: "S1", action: "create", before: null, after: { staffId: "S1" } });
        const res = await call(send("adjustOrder", ops));
        assert.equal(res.statusCode, 400, role);
        assert.equal(jsonBody(res).error, "invalid-adjustment", role);
        assert.equal(applied, 0, role);
    }
});

test("R-5 guard (RA2a): the adjustOrder gate is the server table's adjustOrders capability, asked once, by the operation endpoint, and names exactly owner, admin, manager", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "index.js"), "utf8");
    const RP = require("../lib/rolePolicy");
    assert.equal(RP.OP_TYPE_CAPABILITY.adjustOrder, "adjustOrders");
    assert.deepEqual(RP.TABLE.adjustOrders.slice(), ["owner", "admin", "manager"]);
    assert.equal(src.split("RolePolicy.operationDenied(").length - 1, 1, "recordOperation asks the table exactly once");
    assert.equal(/canAdjustOrders|isOwnerOrAdmin/.test(src.replace(/\/\/[^\n]*/g, "")), false, "no role literal helper is left in the gateway");
});
