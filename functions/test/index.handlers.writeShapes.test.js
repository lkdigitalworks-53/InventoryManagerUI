"use strict";

// RA2b-2 at the HTTP edge: which recordOperation calls carry the content check (lib/completionCheck.js), and how its refusal is
// answered. The rules themselves: completionCheck.test.js. Supplier and stock write gates: the grids in ownerOnlyWrites,
// roleGates and serverRolePolicy tests. Cases WS-01..WS-03.
const test = require("node:test");
const assert = require("node:assert/strict");
const { installMocks, seedHappyPathAuth, mockReq, mockRes, jsonBody } = require("./testSupport/handlerHarness");

const { handlers, mockState } = installMocks();
const CC = require("../lib/completionCheck");
const UID = "caller-uid";

function reset(role, result) {
    mockState.docs = {};
    mockState.setCalls = [];
    mockState.lastApplyOperationParams = null;
    mockState.verifyIdToken = async () => ({ uid: UID });
    mockState.applyOperationResult = result || { ok: true, results: [] };
    seedHappyPathAuth(mockState, { uid: UID, tenantId: "home-tenant", role: role });
    mockState.collections = { "tenants/home-tenant/staff": [{ id: "S-1", data: { appUid: UID } }] };
}
const order = (status) => ({ orderId: "ORD-1", staffId: "S-1", status: status });
const completion = [{ kind: "mutation", entity: "order", entityId: "ORD-1", action: "update", before: order("pending"), after: order("completed") }];
let seq = 0;
async function send(opType, ops) {
    const res = mockRes();
    await handlers.recordOperation(mockReq({ body: { env: "test", requestId: opType + ":ws" + (++seq), opType: opType, clientTimestamp: 1, ops: ops } }), res);
    return res;
}

test("WS-01 a staff completion is applied with the content check; a role that may adjust orders is applied without it", async () => {
    for (const role of ["staff", "manager", "admin", "owner"]) {
        reset(role);
        const res = await send("completeOrder", completion);
        assert.equal(res.statusCode, 200, role + " " + JSON.stringify(jsonBody(res)));
        assert.equal(mockState.lastApplyOperationParams.verify, role === "staff" ? CC.completionDenied : null, role);
    }
});

test("WS-02 no other operation type carries the check", async () => {
    reset("staff");
    const res = await send("createOrder", [{ kind: "mint", counter: "order", bind: "o" },
        { kind: "mutation", entity: "order", entityId: "{{o}}", action: "create", before: null, after: { orderId: "{{o}}", staffId: "S-1", status: "pending" } }]);
    assert.equal(res.statusCode, 200, JSON.stringify(jsonBody(res)));
    assert.equal(mockState.lastApplyOperationParams.verify, null);
});

test("WS-03 a content refusal is the same 403 as every role refusal: the reason stays in the log", async () => {
    reset("staff", { ok: false, reason: "saleRows" });
    const res = await send("completeOrder", completion);
    assert.equal(res.statusCode, 403);
    assert.deepEqual(jsonBody(res), { ok: false, error: "role-not-allowed" });
});
