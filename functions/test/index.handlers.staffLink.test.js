"use strict";

// RA2c: provisionMember stamps the staff profile in the member's own transaction, and the gateway endpoints answer the
// link refusals. Same harness as the other handler tests (the transaction double has no isolation or rollback).

const test = require("node:test");
const assert = require("node:assert/strict");
const { installMocks, seedHappyPathAuth, mockReq, mockRes, jsonBody } = require("./testSupport/handlerHarness");

const { handlers, mockState } = installMocks();

const TENANT = "home-tenant";
const ACTOR = "actor-uid";
const TARGET = "target-uid";
const STAFF = (id) => "tenants/" + TENANT + "/staff/" + id;
const MEMBER = "tenants/" + TENANT + "/members/" + TARGET;

// staff: [[id, doc]]. The holder query reads mockState.collections, the doc reads mockState.docs: seed both.
function reset(staff) {
    mockState.docs = {};
    mockState.setCalls = [];
    mockState.logWarnings.length = 0;
    mockState.runTransactionError = null;
    for (const [id, doc] of staff || []) mockState.docs[STAFF(id)] = doc;
    mockState.collections = { ["tenants/" + TENANT + "/staff"]: (staff || []).map(([id, doc]) => ({ id: id, data: doc })) };
    mockState.getUserByEmail = async () => { throw Object.assign(new Error("none"), { code: "auth/user-not-found" }); };
    mockState.getUser = async (uid) => ({ uid: uid, email: uid + "@example.com" });
    mockState.createUser = async () => { throw new Error("createUser must not be reached"); };
}

async function provision(body, actorRole) {
    seedHappyPathAuth(mockState, { uid: ACTOR, tenantId: TENANT, role: actorRole || "owner" });
    const res = mockRes();
    await handlers.provisionMember(mockReq({ body: Object.assign({ env: "test", uid: TARGET, role: "staff", staffId: "S1" }, body || {}) }), res);
    return res;
}

const writesUnder = (part) => mockState.setCalls.filter((c) => c.path.indexOf(part) >= 0);

test("PL-1 a staff invite stamps the profile and audits it in the same call", async () => {
    reset([["S1", { staffId: "S1", name: "Asha" }]]);
    const res = await provision();
    assert.equal(res.statusCode, 200, JSON.stringify(jsonBody(res)));
    assert.deepEqual(mockState.docs[STAFF("S1")], { staffId: "S1", name: "Asha", appUid: TARGET });
    const audit = writesUnder("/audit_log/");
    assert.equal(audit.length, 1);
    assert.match(audit[0].path, new RegExp("/audit_log/provision~" + TARGET + "~\\d+$"));
    assert.equal(audit[0].data.entity, "staff");
    assert.equal(audit[0].data.entityId, "S1");
    assert.equal(audit[0].data.actorUid, ACTOR);
    assert.equal(audit[0].data.before.appUid, undefined);
    assert.equal(audit[0].data.after.appUid, TARGET);
    assert.ok(mockState.docs[MEMBER], "member written");
});

test("PL-2 role staff without a profile is 400 staff-profile-required, before any account is created", async () => {
    for (const staffId of ["", "   ", undefined]) {
        reset();
        const res = await provision({ staffId: staffId, uid: "", email: "new@example.com", password: "s3cret!" });
        assert.equal(res.statusCode, 400, String(staffId));
        assert.equal(jsonBody(res).error, "staff-profile-required");
        assert.equal(mockState.setCalls.length, 0);
    }
});

test("PL-3 an unsafe staff id is 400 invalid-staff-id with zero writes", async () => {
    for (const staffId of ["a/b", "..", "x".repeat(2000)]) {
        reset();
        const res = await provision({ staffId: staffId });
        assert.equal(res.statusCode, 400, staffId.slice(0, 20));
        assert.equal(jsonBody(res).error, "invalid-staff-id");
        assert.equal(mockState.setCalls.length, 0);
    }
});

test("PL-4 a missing profile is 404 staff-not-found: no member, no users doc", async () => {
    reset();
    const res = await provision();
    assert.equal(res.statusCode, 404);
    assert.equal(jsonBody(res).error, "staff-not-found");
    assert.equal(mockState.setCalls.length, 0);
});

test("PL-5 a profile holding another login, or a login held by another profile, is 409 staff-link-taken with zero writes", async () => {
    for (const staff of [
        [["S1", { staffId: "S1", appUid: "someone" }]],
        [["S1", { staffId: "S1" }], ["S2", { staffId: "S2", appUid: TARGET }]]
    ]) {
        reset(staff);
        const res = await provision();
        assert.equal(res.statusCode, 409);
        assert.equal(jsonBody(res).error, "staff-link-taken");
        assert.equal(mockState.setCalls.length, 0);
        assert.equal(mockState.docs[MEMBER], undefined);
    }
});

test("PL-6 a retry after success writes nothing; an existing member with a free profile is linked, the member doc untouched", async () => {
    reset([["S1", { staffId: "S1" }]]);
    await provision();
    mockState.setCalls = [];
    assert.equal((await provision()).statusCode, 200);
    assert.equal(mockState.setCalls.length, 0);

    reset([["S1", { staffId: "S1" }]]);
    mockState.docs[MEMBER] = { uid: TARGET, role: "staff", status: "active", joinedAt: "j" };
    const res = await provision();
    assert.equal(res.statusCode, 200);
    assert.equal(mockState.docs[STAFF("S1")].appUid, TARGET);
    assert.equal(writesUnder("/members/").length, 0);
    assert.equal(writesUnder("users/").length, 0);
});

test("PL-7 a refused member (owner, suspended, other role) never gets a profile stamped", async () => {
    for (const member of [{ role: "owner", status: "active" }, { role: "staff", status: "suspended" }, { role: "manager", status: "active" }]) {
        reset([["S1", { staffId: "S1" }]]);
        mockState.docs[MEMBER] = Object.assign({ uid: TARGET }, member);
        const res = await provision();
        assert.equal(res.statusCode, 409, JSON.stringify(member));
        assert.equal(jsonBody(res).error, "member-exists");
        assert.equal(mockState.setCalls.length, 0);
    }
});

test("PL-8 other roles: staffId is optional; without it no staff doc is read or written, with it the profile is stamped", async () => {
    reset();
    assert.equal((await provision({ role: "manager", staffId: "" })).statusCode, 200);
    assert.equal(writesUnder("/staff/").length, 0);
    reset([["S1", { staffId: "S1" }]]);
    assert.equal((await provision({ role: "manager" })).statusCode, 200);
    assert.equal(mockState.docs[STAFF("S1")].appUid, TARGET);
});

test("PL-9 a manager or staff caller is refused before the profile is looked at", async () => {
    for (const role of ["manager", "staff"]) {
        reset([["S1", { staffId: "S1" }]]);
        assert.equal((await provision({}, role)).statusCode, 403, role);
        assert.equal(mockState.setCalls.length, 0);
    }
});

// ---------------------------------------------------------------- the gateway endpoints

test("PL-10 recordOperation: a manager's staffLink is 403 role-not-allowed; a malformed one is 400 for every role", async () => {
    const op = { kind: "mutation", entity: "staff", entityId: "S1", action: "update", before: { staffId: "S1" }, after: { staffId: "S1", appUid: "u1" } };
    for (const [role, ops, status, error] of [
        ["manager", [op], 403, "role-not-allowed"],
        ["staff", [op], 403, "role-not-allowed"],
        ["owner", [Object.assign({}, op, { after: { staffId: "S1", appUid: "u1", salary: 9 } })], 400, "invalid-staff-link"]
    ]) {
        reset();
        seedHappyPathAuth(mockState, { uid: ACTOR, tenantId: TENANT, role: role });
        const res = mockRes();
        await handlers.recordOperation(mockReq({ body: { env: "test", requestId: "staffLink:k", opType: "staffLink", ops: ops } }), res);
        assert.equal(res.statusCode, status, role);
        assert.equal(jsonBody(res).error, error);
        assert.equal(mockState.setCalls.length, 0);
    }
});
