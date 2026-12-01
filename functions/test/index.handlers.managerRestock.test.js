"use strict";

// RA1a (owner ruling 2026-11-30: managers receive stock) lets a manager's client send a restock. This is the SERVER half of
// that ruling, read from the real gateway handler: a manager's restock operation is NOT refused, and the owner/admin-only
// writes (a product delete, a staff delete) stay refused for a manager even when carried inside an operation.
// The client has no say here: RA2 will add real per-role write rules; until then these pin today's behaviour.
// Cases MR-1..MR-4 (with MR-3b) (review of PR #228, finding 6).

const test = require("node:test");
const assert = require("node:assert/strict");
const { installMocks, seedHappyPathAuth, mockReq, mockRes, jsonBody } = require("./testSupport/handlerHarness");

const { handlers, mockState } = installMocks();

const mint = (counter, bind) => ({ kind: "mint", counter: counter, bind: bind });
const restockOps = () => [
    mint("stock_batch", "b"),
    { kind: "mutation", entity: "stock_batch", entityId: "{{b}}", action: "create", before: null, after: { batchId: "{{b}}", productId: "PRD-1", quantity: 5 } },
    { kind: "delta", entity: "inventory", entityId: "PRD-1", deltas: { stock: 5 } }
];
const body = (ops, id) => ({ env: "test", requestId: id || "restock:dev1-1", opType: "restock", clientTimestamp: 1, ops: ops });

async function send(role, ops, id) {
    seedHappyPathAuth(mockState, { role: role });
    mockState.applyOperationResult = { ok: true, results: [] };
    const res = mockRes();
    await handlers.recordOperation(mockReq({ body: body(ops, id) }), res);
    return res;
}

test("MR-1 a manager's restock operation reaches the transaction and is answered 200", async () => {
    const res = await send("manager", restockOps());
    assert.equal(res.statusCode, 200, JSON.stringify(jsonBody(res)));
    assert.equal(jsonBody(res).ok, true);
});

test("MR-2 the same restock is answered the same for owner, admin and manager (no role is singled out by the restock path)", async () => {
    const codes = [];
    for (const role of ["owner", "admin", "manager"]) codes.push((await send(role, restockOps())).statusCode);
    assert.deepEqual(codes, [200, 200, 200]);
});

test("MR-3 a product delete cannot ride inside an operation for ANY role (400 cascade-delete-not-allowed): a manager cannot delete a product through restock", async () => {
    const ops = [{ kind: "mutation", entity: "inventory", entityId: "PRD-1", action: "delete", before: { name: "W" }, after: null }];
    for (const role of ["owner", "admin", "manager", "staff"]) {
        const res = await send(role, ops, "restock:dev1-2");
        assert.equal(res.statusCode, 400, role);
        assert.equal(jsonBody(res).error, "cascade-delete-not-allowed", role);
    }
});

test("MR-3b a staff delete carried inside an operation is refused 403 role-not-allowed for a manager and a staff login, not for owner and admin", async () => {
    const ops = [{ kind: "mutation", entity: "staff", entityId: "STF-1", action: "delete", before: { name: "S" }, after: null }];
    for (const role of ["manager", "staff"]) {
        const res = await send(role, ops, "restock:dev1-3");
        assert.equal(res.statusCode, 403, role);
        assert.equal(jsonBody(res).error, "role-not-allowed", role);
    }
    for (const role of ["owner", "admin"]) assert.notEqual((await send(role, ops, "restock:dev1-5")).statusCode, 403, role);
});

test("MR-4 a stock_batch delete (FIFO and restock use it for non-owner roles) is not refused for a manager", async () => {
    const ops = [{ kind: "mutation", entity: "stock_batch", entityId: "BAT-1", action: "delete", before: { batchId: "BAT-1" }, after: null }];
    assert.notEqual((await send("manager", ops, "restock:dev1-4")).statusCode, 403);
});
