"use strict";

// RA2c: one login on one staff profile. The pure rule, then the three places that apply it through a transaction
// (recordMutation, recordOperation "staffLink", the import batch). provisionMember is in index.handlers.staffLink.test.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const Rule = require("../lib/staffLinkRule");
const GL = require("../lib/gatewayLogic");
const OL = require("../lib/operationLogic");
const RP = require("../lib/rolePolicy");
const { strictDb } = require("./testSupport/strictDb");

const T = "tenants/t1/";
const STAFF = T + "staff/";
const p = (id, appUid, extra) => Object.assign({ staffId: id, name: "N " + id }, appUid === undefined ? {} : { appUid: appUid }, extra || {});
const holders = (map) => async (uid) => map[uid] || [];
const violation = (changes, map) => Rule.linkViolation(changes, holders(map || {}));

// strictDb plus the one query the rule makes, answered from the same store.
function db(staff) {
    const docs = {};
    for (const d of staff) docs[STAFF + d.staffId] = d;
    const base = strictDb(docs);
    base.collection = (path) => ({
        where: (field, op, value) => ({ path: path, field: field, value: value })
    });
    const run = base.runTransaction.bind(base);
    base.runTransaction = (fn) => run((txn) => fn(Object.assign({}, txn, {
        async get(ref) {
            if (ref.field === undefined) return txn.get(ref);
            await txn.get({ path: ref.path + "/_query" });   // keeps strictDb's "no read after write" rule for queries too
            const found = Object.keys(base.store).filter((k) => k.indexOf(ref.path + "/") === 0 && base.store[k][ref.field] === ref.value);
            return { docs: found.map((k) => ({ id: k.substring(ref.path.length + 1), data: () => base.store[k] })) };
        }
    })));
    return base;
}

// ---------------------------------------------------------------- pure rule

test("SL-1 takesLogin: only a write that puts a NEW login on the profile counts", () => {
    assert.equal(Rule.takesLogin(p("a"), p("a", "u1")), true);
    assert.equal(Rule.takesLogin(null, p("a", "u1")), true, "a create that carries a login");
    assert.equal(Rule.takesLogin(p("a", "u0"), p("a", "u1")), true);
    assert.equal(Rule.takesLogin(p("a", "u1"), p("a", "u1", { salary: 5 })), false, "unchanged login");
    for (const blank of [undefined, null, ""]) assert.equal(Rule.takesLogin(p("a", "u1"), p("a", blank)), false, String(blank));
    assert.equal(Rule.takesLogin(p("a", "u1"), null), false, "a delete");
});

test("SL-2 a free login on a free profile passes; a login held elsewhere is refused; the index names the change", async () => {
    assert.equal(await violation([{ staffId: "a", before: p("a"), after: p("a", "u1") }]), null);
    assert.equal(await violation([{ staffId: "a", before: p("a"), after: p("a", "u1") }], { u1: ["b"] }), 0);
    assert.equal(await violation([{ staffId: "a", before: p("a"), after: p("a", "u1") }], { u1: ["a"] }), null, "a stored self-hit is not a second holder");
});

test("SL-3 a profile that holds another login is never overwritten", async () => {
    assert.equal(await violation([{ staffId: "a", before: p("a", "u0"), after: p("a", "u1") }]), 0);
});

test("SL-4 a move passes only when the other profile really lets go in the same transaction", async () => {
    const take = { staffId: "b", before: p("b"), after: p("b", "u1") };
    const free = { staffId: "a", before: p("a", "u1"), after: p("a") };
    assert.equal(await violation([free, take], { u1: ["a"] }), null);
    assert.equal(await violation([take, free], { u1: ["a"] }), null, "order inside the transaction does not matter");
    assert.equal(await violation([take], { u1: ["a"] }), 0);
    assert.equal(await violation([{ staffId: "a", before: p("a", "u1"), after: null }, take], { u1: ["a"] }), null, "deleting the holder frees it");
    assert.equal(await violation([free, take], { u1: ["a", "c"] }), 1, "a third holder still blocks");
});

test("SL-5 two profiles taking one login in one transaction are refused; a non-string login is refused", async () => {
    assert.equal(await violation([{ staffId: "a", before: p("a"), after: p("a", "u1") }, { staffId: "b", before: p("b"), after: p("b", "u1") }]), 0);
    for (const bad of [5, {}, ["u1"], true]) assert.equal(await violation([{ staffId: "a", before: p("a"), after: p("a", bad) }]), 0, JSON.stringify(bad));
});

test("SL-6 editing an already duplicated profile, unlinking and deleting always pass, without reading anything", async () => {
    const boom = async () => { throw new Error("must not query"); };
    assert.equal(await Rule.linkViolation([{ staffId: "a", before: p("a", "u1"), after: p("a", "u1", { salary: 2 }) }], boom), null);
    assert.equal(await Rule.linkViolation([{ staffId: "a", before: p("a", "u1"), after: p("a") }], boom), null);
    assert.equal(await Rule.linkViolation([{ staffId: "a", before: p("a", "u1"), after: null }], boom), null);
});

// ---------------------------------------------------------------- recordMutation

const mutation = (id, before, after, action) => ({
    tenantId: "t1", actorUid: "boss", actorRole: "owner", entity: "staff", entityId: id, action: action || "update",
    requestId: "req-" + id + "-" + JSON.stringify(after), before: before, after: after, collection: "staff", serverTimestamp: "ts", clientTimestamp: "ct"
});

test("SL-7 recordMutation: linking a free login writes; linking a held one answers the ordinary conflict with zero writes", async () => {
    const free = db([p("a"), p("b")]);
    assert.equal((await GL.applyMutation(free, mutation("a", p("a"), p("a", "u1")))).ok, true);
    assert.equal(free.store[STAFF + "a"].appUid, "u1");

    const held = db([p("a"), p("b", "u1")]);
    const r = await GL.applyMutation(held, mutation("a", p("a"), p("a", "u1")));
    assert.deepEqual(r, { ok: false, status: 409, conflict: true, current: p("a") });
    assert.equal(held.writes.length, 0);
});

test("SL-8 recordMutation: a create carrying a held login is refused; the replay of a landed link still answers ok", async () => {
    const held = db([p("b", "u1")]);
    assert.equal((await GL.applyMutation(held, mutation("z", null, p("z", "u1"), "create"))).ok, false);
    const once = db([p("a")]);
    await GL.applyMutation(once, mutation("a", p("a"), p("a", "u1")));
    assert.deepEqual(await GL.applyMutation(once, mutation("a", p("a"), p("a", "u1"))), { ok: true, idempotentReplay: true });
});

// ---------------------------------------------------------------- recordOperation "staffLink"

const op = (id, before, after) => ({ kind: "mutation", entity: "staff", entityId: id, action: "update", before: before, after: after });
const body = (ops, opType, key) => ({ requestId: (opType || "staffLink") + ":" + (key || "k1"), opType: opType || "staffLink", ops: ops });
const apply = async (store, ops) => {
    const v = OL.validateOperationRequest(body(ops));
    assert.equal(v.ok, true, JSON.stringify(v));
    return OL.applyOperation(store, { tenantId: "t1", actorUid: "boss", actorRole: "owner", requestId: v.requestId, opType: v.opType, ops: v.ops, serverTimestamp: "ts", clientTimestamp: "ct" });
};
const move = [op("a", p("a", "u1"), p("a")), op("b", p("b"), p("b", "u1"))];

test("SL-9 a move changes both profiles or neither", async () => {
    const ok = db([p("a", "u1"), p("b")]);
    assert.equal((await apply(ok, move)).ok, true);
    assert.equal(ok.store[STAFF + "a"].appUid, undefined);
    assert.equal(ok.store[STAFF + "b"].appUid, "u1");

    const stale = db([p("a", "u1"), p("b", undefined, { salary: 9 })]);   // b changed on another device
    const r = await apply(stale, move);
    assert.equal(r.error, "conflict");
    assert.equal(stale.writes.length, 0);
    assert.equal(stale.store[STAFF + "a"].appUid, "u1", "the login stays where it was");
});

test("SL-10 a move or a link onto a login a third profile holds is refused whole", async () => {
    const three = db([p("a", "u1"), p("b"), p("c", "u1")]);
    assert.deepEqual(await apply(three, move), { ok: false, status: 409, error: "staff-link-taken", opIndex: 1 });
    assert.equal(three.writes.length, 0);
    const one = db([p("a"), p("c", "u1")]);
    assert.equal((await apply(one, [op("a", p("a"), p("a", "u1"))])).error, "staff-link-taken");
    assert.equal(one.writes.length, 0);
});

test("SL-11 any other operation type carrying a staff write is judged too", async () => {
    const ops = [op("a", p("a"), p("a", "u1")), { kind: "delta", entity: "inventory", entityId: "x", deltas: { stock: 1 }, floors: {}, clamps: {} }];
    const store = db([p("a"), p("b", "u1")]);
    store.store[T + "inventory/x"] = { stock: 1 };
    const v = OL.validateOperationRequest(body(ops, "completeOrder"));
    const r = await OL.applyOperation(store, { tenantId: "t1", actorUid: "boss", actorRole: "owner", requestId: v.requestId, opType: v.opType, ops: v.ops, serverTimestamp: "ts", clientTimestamp: "ct" });
    assert.equal(r.error, "staff-link-taken");
    assert.equal(store.writes.length, 0);
});

test("SL-12 shape: a staffLink is one or two staff updates that change appUid and nothing else", () => {
    const bad = (ops, why) => assert.equal(OL.validateOperationRequest(body(ops)).error, "invalid-staff-link", why);
    assert.equal(OL.validateOperationRequest(body([op("a", p("a"), p("a", "u1"))])).ok, true, "link");
    assert.equal(OL.validateOperationRequest(body([op("a", p("a", "u1"), p("a"))])).ok, true, "unlink");
    assert.equal(OL.validateOperationRequest(body(move)).ok, true, "move");
    bad([op("a", p("a"), p("a", "u1", { salary: 1 }))], "another field rides along");
    bad([op("a", p("a"), p("a"))], "nothing changes");
    bad([op("a", p("a", "u0"), p("a", "u1"))], "overwrite");
    bad([op("a", p("a"), p("a", 5))], "non-string login");
    bad([op("a", p("a", "u1"), p("a")), op("b", p("b"), p("b", "u2"))], "a different login");
    bad([op("a", p("a", "u1"), p("a")), op("a", p("a"), p("a", "u1"))], "the same profile twice");
    bad([op("a", p("a"), p("a", "u1")), op("b", p("b"), p("b", "u1"))], "two takers");
    bad([op("a", p("a", "u1"), p("a")), op("b", p("b", "u2"), p("b"))], "two unlinks");
    bad(move.concat([op("c", p("c"), p("c", "u3"))]), "three ops");
    bad([{ kind: "mutation", entity: "staff", entityId: "a", action: "delete", before: p("a", "u1"), after: null }], "delete");
    bad([{ kind: "mutation", entity: "staff", entityId: "a", action: "create", before: null, after: p("a", "u1") }], "create");
    bad([{ kind: "mutation", entity: "order", entityId: "o", action: "update", before: {}, after: { appUid: "u1" } }], "not a staff doc");
});

test("SL-13 role: staffLink is manageStaff, so only an owner or an admin", () => {
    const v = OL.validateOperationRequest(body(move));
    for (const role of ["owner", "admin"]) assert.equal(RP.operationDenied(role, "staffLink", v.ops, null), null, role);
    for (const role of ["manager", "staff", "", undefined, "root"]) assert.equal(RP.operationDenied(role, "staffLink", v.ops, null), "manageStaff", String(role));
});

// ---------------------------------------------------------------- import batch

test("SL-14 the import batch never puts a login on a profile; other staff items pass for an owner", () => {
    const item = (before, after, action) => ({ entityId: "a", action: action || "update", before: before, after: after });
    assert.equal(RP.batchDenied("owner", "staff", [item(p("a"), p("a", "u1"))]), "staffLink");
    assert.equal(RP.batchDenied("owner", "staff", [item(null, p("a", "u1"), "create")]), "staffLink");
    assert.equal(RP.batchDenied("owner", "staff", [item(p("a", "u1"), p("a", "u1", { salary: 2 }))]), null);
    assert.equal(RP.batchDenied("owner", "staff", [item(null, p("a"), "create")]), null);
    assert.equal(RP.batchDenied("owner", "staff", [item(p("a", "u1"), null, "delete")]), null);
});

// ---------------------------------------------------------------- monkey

test("SL-15 seeded monkey: 600 random writes never leave one login on two profiles", async () => {
    let seed = 20270101;
    const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
    const ids = ["a", "b", "c"], uids = [undefined, "u1", "u2"];
    const store = db(ids.map((id) => p(id)));
    let landed = 0, refused = 0;
    for (let i = 0; i < 600; i++) {
        const one = ids[rnd(3)], two = ids[rnd(3)];
        const cur = (id) => store.store[STAFF + id];
        if (rnd(2)) {
            const r = await GL.applyMutation(store, Object.assign(mutation(one, cur(one), p(one, uids[rnd(3)], { n: i })), { requestId: "r" + i }));
            r.ok ? landed++ : refused++;
        } else {
            const uid = cur(one).appUid;
            const v = OL.validateOperationRequest(body([op(one, cur(one), p(one, undefined, cur(one).n === undefined ? {} : { n: cur(one).n })),
                op(two, cur(two), Object.assign({}, cur(two), { appUid: uid }))], "staffLink", "m" + i));
            if (!v.ok) continue;
            const r = await OL.applyOperation(store, { tenantId: "t1", actorUid: "boss", actorRole: "owner", requestId: v.requestId, opType: v.opType, ops: v.ops, serverTimestamp: "ts", clientTimestamp: "ct" });
            r.ok ? landed++ : refused++;
        }
        const held = ids.map((id) => store.store[STAFF + id].appUid).filter((u) => u !== undefined);
        assert.equal(new Set(held).size, held.length, "step " + i + ": " + JSON.stringify(held));
    }
    assert.ok(landed > 50 && refused > 50, landed + "/" + refused);
});
