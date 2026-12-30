"use strict";

// P1 F1 (design docs/superpowers/specs/2026-12-05-p1-f1-edit-reason-to-ledger-design.md): an inventory `update` that
// LOWERS stock needs a reason (T8/T12); the reason reaches the derived ledger row on all three write paths.
// Real logic, STRICT fake Firestore (testSupport/strictDb), real index.js handler through the harness.

const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../lib/gatewayLogic");
const B = require("../lib/batchMutationLogic");
const O = require("../lib/operationLogic");
const M = require("../lib/movementLogic");
const { TS, strictDb, rowsOf } = require("./testSupport/strictDb");
const { installMocks, seedHappyPathAuth, mockReq, mockRes } = require("./testSupport/handlerHarness");

const T = "tenants/t1/";
const mut = (over) => Object.assign({ entity: "inventory", entityId: "p1", action: "update", requestId: "req-e1",
    before: { stock: 5, name: "A" }, after: { stock: 2, name: "A" }, clientTimestamp: 1 }, over || {});

// ── checkStockReason: the table ─────────────────────────────────────────────
const CHECK = (entity, action, before, after, raw) => M.checkStockReason(entity, action, before, after, raw);

test("F1-01 a decrease needs 3 visible characters; 'recount' passes and is trimmed", () => {
    assert.deepEqual(CHECK("inventory", "update", { stock: 5 }, { stock: 2 }, "  recount  "), { ok: true, stockReason: "recount" });
    for (const bad of [undefined, null, "", "  ", "ab", " a b ", "\u200b\u200b\u200b", "\u0000\u0000\u0000"]) {
        const r = CHECK("inventory", "update", { stock: 5 }, { stock: 2 }, bad);
        assert.equal(r.ok, false, JSON.stringify(bad));
        assert.equal(r.status, 400);
        assert.equal(r.error, "movement-reason-required");
    }
});

test("F1-02 an increase or an unchanged stock never needs a reason; a given one is kept trimmed", () => {
    assert.deepEqual(CHECK("inventory", "update", { stock: 2 }, { stock: 5 }, undefined), { ok: true, stockReason: "" });
    assert.deepEqual(CHECK("inventory", "update", { stock: 2 }, { stock: 5 }, " found "), { ok: true, stockReason: "found" });
    assert.deepEqual(CHECK("inventory", "update", { stock: 5, name: "a" }, { stock: 5, name: "b" }, null), { ok: true, stockReason: "" });
});

test("F1-03 float noise is not a decrease; a real tiny decrease is", () => {
    assert.equal(CHECK("inventory", "update", { stock: 0.3 }, { stock: 0.1 + 0.2 }).ok, true);
    assert.equal(CHECK("inventory", "update", { stock: 0.3 }, { stock: 0.1 + 0.2 - 1e-6 }).error, "movement-reason-required");
});

test("F1-04 type and length are checked wherever the field appears", () => {
    for (const [entity, action] of [["inventory", "update"], ["inventory", "create"], ["inventory", "delete"], ["order", "update"]]) {
        for (const bad of [5, true, {}, [], "x".repeat(501)])
            assert.equal(CHECK(entity, action, { stock: 1 }, { stock: 1 }, bad).error, "invalid-movement-reason", entity + action);
    }
    assert.equal(CHECK("inventory", "update", { stock: 5 }, { stock: 2 }, "x".repeat(500)).ok, true);
});

test("F1-05 shapes that cannot carry a reason are never refused over it and return undefined", () => {
    const shapes = [["inventory", "create", null, { stock: 3 }], ["inventory", "delete", { stock: 3 }, null], ["inventory", "opening_balance", { stock: 3 }, { stock: 1 }],
        ["order", "update", { stock: 3 }, { stock: 1 }], ["supplier", "update", { stock: 3 }, { stock: 1 }]];
    for (const [e, a, b, af] of shapes) assert.deepEqual(CHECK(e, a, b, af, undefined), { ok: true, stockReason: undefined }, e + a);
    assert.deepEqual(CHECK("inventory", "create", null, { stock: 3 }, "kept?"), { ok: true, stockReason: undefined });
});

test("F1-06 a missing or non-numeric stock counts as 0 on either side (same as deriveForMutation)", () => {
    assert.equal(CHECK("inventory", "update", { stock: 5 }, { name: "x" }).error, "movement-reason-required");
    assert.equal(CHECK("inventory", "update", { name: "x" }, { stock: 5 }).ok, true);
    assert.equal(CHECK("inventory", "update", null, { stock: 5 }).ok, true);
});

// ── deriveForMutation: the reason lands on the row ──────────────────────────
test("F1-07 deriveForMutation copies the reason onto an update row only", () => {
    assert.equal(M.deriveForMutation("update", { stock: 5 }, { stock: 2 }, "recount")[0].reason, "recount");
    assert.equal(M.deriveForMutation("update", { stock: 5 }, { stock: 2 }, "recount")[0].kind, "adjustment");
    assert.equal(M.deriveForMutation("update", { stock: 5 }, { stock: 2 }, "recount")[0].derived, true);
    assert.equal(M.deriveForMutation("update", { stock: 5 }, { stock: 2 })[0].reason, "");
    assert.equal(M.deriveForMutation("update", { stock: 5 }, { stock: 2 }, "")[0].reason, "");
    assert.equal(M.deriveForMutation("update", { stock: 5 }, { stock: 8 }, "found")[0].reason, "found");
    assert.deepEqual(M.deriveForMutation("update", { stock: 5 }, { stock: 5 }, "recount"), []);
    assert.equal(M.deriveForMutation("create", null, { stock: 5 }, "x")[0].reason, "");
    assert.equal(M.deriveForMutation("delete", { stock: 5 }, null, "x")[0].reason, "");
    assert.equal(M.deriveForMutation("update", { stock: 5 }, { stock: 2 }, 7)[0].reason, "");
});

// ── validateMutationRequest carries it ──────────────────────────────────────
test("F1-08 validateMutationRequest: refuses a reasonless decrease, carries the cleaned reason", () => {
    assert.equal(G.validateMutationRequest(mut()).error, "movement-reason-required");
    assert.equal(G.validateMutationRequest(mut({ stockReason: "ab" })).status, 400);
    const ok = G.validateMutationRequest(mut({ stockReason: " damaged " }));
    assert.equal(ok.ok, true);
    assert.equal(ok.stockReason, "damaged");
    assert.equal(G.validateMutationRequest(mut({ after: { stock: 9 } })).stockReason, "");
    assert.equal(G.validateMutationRequest(mut({ action: "delete", after: null })).stockReason, undefined);
    assert.equal(G.validateMutationRequest(mut({ action: "delete", after: null, stockReason: 5 })).error, "invalid-movement-reason");
});

// ── applyMutation (recordMutation) ──────────────────────────────────────────
test("F1-09 applyMutation: the typed reason is on the ledger row; a replay writes nothing more", async () => {
    const v = G.validateMutationRequest(mut({ stockReason: "damaged in rain" }));
    const params = Object.assign({}, v, { tenantId: "t1", actorUid: "u1", actorRole: "owner", serverTimestamp: TS });
    const db = strictDb({ [T + "inventory/p1"]: { stock: 5, name: "A" } });
    assert.equal((await G.applyMutation(db, params)).ok, true);
    const row = db.store[T + "stock_movements/req-e1~m0"];
    assert.equal(row.reason, "damaged in rain");
    assert.equal(row.qty, -3);
    assert.equal(row.kind, "adjustment");
    const n = db.writes.length;
    assert.equal((await G.applyMutation(db, params)).idempotentReplay, true);
    assert.equal(db.writes.length, n);
});

test("F1-10 applyMutation: a stale before is a 409 and writes no row", async () => {
    const v = G.validateMutationRequest(mut({ stockReason: "damaged" }));
    const db = strictDb({ [T + "inventory/p1"]: { stock: 4, name: "A" } });
    const r = await G.applyMutation(db, Object.assign({}, v, { tenantId: "t1", actorUid: "u1", actorRole: "owner", serverTimestamp: TS }));
    assert.equal(r.status, 409);
    assert.equal(rowsOf(db).length, 0);
});

// ── batch ───────────────────────────────────────────────────────────────────
const bBody = (items) => ({ entity: "inventory", requestId: "req-b1", items });
const bUpd = (id, over) => Object.assign({ entityId: id, action: "update", before: { stock: 4 }, after: { stock: 1 } }, over || {});

test("F1-11 batch: one reasonless decrease refuses the WHOLE batch; with a reason the row carries it", async () => {
    assert.equal(B.validateBatchMutationRequest(bBody([bUpd("p1", { stockReason: "ok one" }), bUpd("p2")])).error, "movement-reason-required");
    assert.equal(B.validateBatchMutationRequest(bBody([bUpd("p1", { stockReason: "x".repeat(501) })])).error, "invalid-movement-reason");
    const v = B.validateBatchMutationRequest(bBody([bUpd("p1", { stockReason: " lost " }), bUpd("p2", { after: { stock: 9 } }),
        { entityId: "p3", action: "create", before: null, after: { stock: 2 }, stockReason: "ignored" }]));
    assert.equal(v.ok, true);
    assert.deepEqual(v.items.map((i) => i.stockReason), ["lost", "", undefined]);
    const db = strictDb({ [T + "inventory/p1"]: { stock: 4 }, [T + "inventory/p2"]: { stock: 4 } });
    const r = await B.applyMutationsBatch(db, { tenantId: "t1", actorUid: "u1", actorRole: "manager", entity: "inventory", collection: "inventory",
        requestId: "req-b1", items: v.items.map((i) => Object.assign({ clientTimestamp: null }, i)), serverTimestamp: TS });
    assert.equal(r.ok, true);
    assert.equal(db.store[T + "stock_movements/req-b1:p1~m0"].reason, "lost");
    assert.equal(db.store[T + "stock_movements/req-b1:p2~m0"].reason, "");
    assert.equal(db.store[T + "stock_movements/req-b1:p3~m0"].reason, "");
});

// ── operation ───────────────────────────────────────────────────────────────
const RID = "completeOrder:o1:1";
test("F1-12 operation: a mutation op that lowers stock needs a reason (opIndex named) and the row carries it", async () => {
    const op = (over) => Object.assign({ kind: "mutation", entity: "inventory", entityId: "p1", action: "update", before: { stock: 5 }, after: { stock: 2 } }, over || {});
    const bad = O.validateOperationRequest({ requestId: RID, opType: "completeOrder", ops: [op()], clientTimestamp: 7 });
    assert.equal(bad.error, "movement-reason-required");
    assert.equal(bad.opIndex, 0);
    const v = O.validateOperationRequest({ requestId: RID, opType: "completeOrder", ops: [op({ stockReason: "recount" })], clientTimestamp: 7 });
    assert.equal(v.ok, true);
    const db = strictDb({ [T + "inventory/p1"]: { stock: 5 } });
    const r = await O.applyOperation(db, { tenantId: "t1", actorUid: "u1", actorRole: "staff", requestId: v.requestId, opType: v.opType, ops: v.ops,
        clientTimestamp: v.clientTimestamp, serverTimestamp: TS });
    assert.equal(r.ok, true);
    assert.equal(db.store[T + "stock_movements/completeOrder:o1:1~0~m0"].reason, "recount");
});

// ── handler seam: index.js must hand the reason to applyMutation ────────────
const { handlers, mockState } = installMocks();
test("F1-13 recordMutation handler: 400 for a reasonless decrease (nothing applied), reason handed to applyMutation otherwise", async () => {
    mockState.docs = {};
    mockState.verifyIdToken = async () => ({ uid: "caller-uid" });
    seedHappyPathAuth(mockState, { uid: "caller-uid", tenantId: "home-tenant", role: "admin" });   // RA2a: only owner/admin edit a product, so the fixture caller is an admin (a manager is 403 role-not-allowed)
    mockState.applyMutationResult = { ok: true };
    mockState.applyMutationCalls.length = 0;
    const send = async (body) => { const res = mockRes(); await handlers.recordMutation(mockReq({ body: Object.assign({ env: "test", entity: "inventory", entityId: "p1", action: "update",
        before: { stock: 5 }, after: { stock: 2 }, clientTimestamp: 1 }, body) }), res); return res; };
    const refused = await send({ requestId: "req-h1" });
    assert.equal(refused.statusCode, 400);
    assert.equal(mockState.applyMutationCalls.length, 0);
    const okRes = await send({ requestId: "req-h2", stockReason: " recount " });
    assert.equal(okRes.statusCode, 200);
    assert.equal(mockState.applyMutationCalls.length, 1);
    assert.equal(mockState.applyMutationCalls[0].stockReason, "recount");
    const emptied = await send({ requestId: "req-h3", after: null, stockReason: "recount" });
    assert.deepEqual([emptied.statusCode, mockState.applyMutationCalls.length], [400, 1], "OB1: refused, nothing applied");
});

// ── monkey: the rule against an oracle written independently ────────────────
test("F1-14 monkey: 4000 random (before, after, reason) agree with a plain oracle on all three validators", () => {
    let seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const nums = [0, 1, 2, 5, 5.5, 0.1 + 0.2, 0.3, -1, "7", null, undefined, NaN];
    const reasons = [undefined, null, "", " ", "ab", "abc", " abc ", "\u200b\u200b\u200b", "x".repeat(500), "x".repeat(501), 7, {}];
    const entities = ["inventory", "inventory", "inventory", "order"];
    const actions = ["update", "update", "update", "create", "delete"];
    const num = (v) => (typeof v === "number" && isFinite(v)) ? v : 0;
    for (let i = 0; i < 4000; i++) {
        const entity = entities[Math.floor(rnd() * entities.length)], action = actions[Math.floor(rnd() * actions.length)];
        const before = rnd() < 0.1 ? null : { stock: nums[Math.floor(rnd() * nums.length)] };
        const after = action === "delete" ? null : (rnd() < 0.1 ? null : { stock: nums[Math.floor(rnd() * nums.length)] });
        const raw = reasons[Math.floor(rnd() * reasons.length)];
        const badType = raw !== undefined && raw !== null && (typeof raw !== "string" || raw.length > 500);
        const down = entity === "inventory" && action === "update" && after !== null && num(after.stock) - num(before && before.stock) < -1e-9;
        const visible = typeof raw === "string" ? raw.replace(/[\s\u200b\u0000]/g, "").length : 0;
        const badAfter = action !== "delete" && after === null;
        const expected = badAfter ? "invalid-after" : badType ? "invalid-movement-reason" : (down && visible < 3 ? "movement-reason-required" : "");
        const single = G.validateMutationRequest({ entity, entityId: "p", action, requestId: "req-1", before, after, stockReason: raw });
        assert.equal(single.ok ? "" : single.error, expected, JSON.stringify({ entity, action, before, after, raw }));
        if (entity === "inventory") {
            const batch = B.validateBatchMutationRequest({ entity, requestId: "req-1", items: [{ entityId: "p", action, before, after, stockReason: raw }] });
            if (action === "delete") continue;   // a product delete is refused in a batch for another reason
            assert.equal(batch.ok ? "" : batch.error, expected);
        }
    }
});

// ── KNOWN-ISSUES 243 (characterization, RUN in the PR #237 review sweep) ────────────────────────────────────────────
// OutboxStore.enqueue merges "edit, then delete" of one product into `{ action: "update", after: null }`. Today the
// server ACCEPTS that shape: F1 deliberately does not enforce on `after: null` (design D-F1-2), applyMutation does
// `txn.set(ref, params.after || {})`, so the product becomes an EMPTY doc (not deleted, no cleanup marker) and one
// adjustment row logs the WHOLE stock with NO reason. This test pins today's behaviour so the real fix (the client
// OB1 (KNOWN-ISSUES 243/250/252): `after` of every non-delete, for every entity, must be a plain object, on all three paths.
test("F1-15 / OB1: a non-object `after` is refused on single, batch and operation mutations; delete is untouched", () => {
    for (const entity of ["inventory", "order", "supplier", "staff", "transaction", "stock_batch", "removed_staff"]) {
        for (const after of [null, undefined, [], [1], 7, 0, "x", "", true, false]) {
            for (const action of ["create", "update", "opening_balance"]) {
                const what = entity + " " + action + " " + JSON.stringify(after);
                const single = G.validateMutationRequest(mut({ requestId: "req-243", entity, action, before: { stock: 5 }, after }));
                assert.deepEqual([single.ok, single.status, single.error], [false, 400, "invalid-after"], what);
                const batch = B.validateBatchMutationRequest({ entity, requestId: "req-1",
                    items: [{ entityId: "ok", action: "create", after: { stock: 1 } }, { entityId: "p", action, before: null, after }] });
                assert.equal(batch.error, "invalid-after", "batch " + what);
            }
        }
        assert.equal(G.validateMutationRequest(mut({ entity, action: "delete", after: null })).ok, true, entity);
    }
    assert.equal(G.validateMutationRequest(mut({ action: "delete", after: null })).ok, true);
    assert.equal(G.validateMutationRequest(mut({ action: "create", before: null, after: {} })).ok, true, "an empty object is still an object");
    const op = O.validateOperationRequest({ requestId: "completeOrder:o1:1", opType: "completeOrder",
        ops: [{ kind: "mutation", entity: "inventory", entityId: "p", action: "update", before: {}, after: null }] });
    assert.deepEqual([op.ok, op.error, op.opIndex], [false, "invalid-after", 0]);
});
