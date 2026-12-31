"use strict";

// RV1: reopening a completed order is owner, admin, manager (the `adjustOrders` capability, the rule DataModel.onUpdateOrder
// applies on the phone). Role gate and validators are REAL; the apply step is mocked and COUNTED.

const test = require("node:test");
const assert = require("node:assert/strict");
const { installMocks, seedHappyPathAuth, mockReq, mockRes, jsonBody } = require("./testSupport/handlerHarness");
const RP = require("../lib/rolePolicy");

const { handlers, mockState } = installMocks();
const HOME = "home-tenant";
const UID = "caller-uid";

let applied = 0;
function reset(role) {
    mockState.docs = {};
    mockState.setCalls = [];
    mockState.verifyIdToken = async () => ({ uid: UID });
    applied = 0;
    Object.defineProperty(mockState, "applyOperationResult", { configurable: true, enumerable: true, get() { applied++; return { ok: true, results: [] }; } });
    seedHappyPathAuth(mockState, { uid: UID, tenantId: HOME, role: role });
}

const ORDER = "ORD-001";
const ops = () => [
    { kind: "mutation", entity: "order", entityId: ORDER, action: "update",
      before: { orderId: ORDER, status: "completed", products: [] }, after: { orderId: ORDER, status: "pending", products: [] } }
];
let seq = 0;
async function call(list) {
    const res = mockRes();
    await handlers.recordOperation(mockReq({ body: { env: "test", requestId: "reopenOrder:t" + (++seq), opType: "reopenOrder", clientTimestamp: 1, ops: list } }), res);
    return res;
}

test("RV-R1 owner, admin and manager reach the apply step; staff is 403 role-not-allowed and reaches no write", async () => {
    for (const role of ["owner", "admin", "manager", "staff"]) {
        reset(role);
        const res = await call(ops());
        const allowed = role !== "staff";
        assert.equal(res.statusCode, allowed ? 200 : 403, role + " " + JSON.stringify(jsonBody(res)));
        if (!allowed) assert.equal(jsonBody(res).error, "role-not-allowed");
        assert.equal(applied, allowed ? 1 : 0, role);
    }
});

test("RV-R2 a malformed reopen is 400 invalid-reopen for every role, nothing applied", async () => {
    for (const role of ["owner", "staff"]) {
        reset(role);
        const bad = ops();
        bad[0].after.status = "completed";
        const res = await call(bad);
        assert.equal(res.statusCode, 400, role);
        assert.equal(jsonBody(res).error, "invalid-reopen", role);
        assert.equal(applied, 0);
    }
});

test("RV-R3 the gate is the table's adjustOrders capability", () => {
    assert.equal(RP.OP_TYPE_CAPABILITY.reopenOrder, "adjustOrders");
});

// RA2b-1 (PR #247) added order-write gates on top of the capability: a FULL reopen (stock, ledger, order) must still pass them.
test("RV-R4 a full reopen passes the RA2b-1 order gates for owner, admin and manager, and never for staff", () => {
    const full = [
        { kind: "delta", entity: "stock_batch", entityId: "B1", deltas: { qtyRemaining: 1 } },
        { kind: "delta", entity: "inventory", entityId: "P1", deltas: { stock: 1 } },
        { kind: "mutation", entity: "transaction", entityId: "tx1", action: "create", before: null,
          after: { txId: "tx1", kind: "return", orderId: ORDER, staffId: "S9", quantity: -1 } }
    ].concat(ops());
    for (const role of ["owner", "admin", "manager"])
        assert.ok(!RP.operationDenied(role, "reopenOrder", full, []), role + " " + RP.operationDenied(role, "reopenOrder", full, []));
    for (const own of [[], ["S9"]]) assert.ok(RP.operationDenied("staff", "reopenOrder", full, own), "staff " + own);
});
