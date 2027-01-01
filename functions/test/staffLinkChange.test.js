"use strict";
// RA1b-2: unlink, relink, "no staff login without a profile" on a role change, and the guarded Add Staff stamp.
// The REAL bodies of StaffStore.linkAppUid/unlinkAppUid and AuthService.relink/unlink/makeMemberStaff/updateMemberRole/
// provisionStaffCredentials run against stubs; StaffLinkPolicy runs as written. Cases SC-01..SC-06, US-01..US-05, RL-01..RL-07,
// UL-01..UL-05, MS-01..MS-06, UR-01..UR-06, PV-01..PV-05, WIRE-13..WIRE-20.
// Plan: docs/superpowers/plans/2026-12-02-ra1b2-unlink-and-role-guard.md. QML twins: tests/tst_StaffLinkPolicy.qml, tests/tst_StaffStore_link.qml.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { load, plain, extractFunction } = require("./testSupport/qmlHelpers");

const ROOT = path.join(__dirname, "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const P = load("StaffLinkPolicy.js");
const prof = (id, name, appUid) => (appUid === undefined ? { staffId: id, name } : { staffId: id, name, appUid });
const ROSTER = () => [prof("STF-001", "Asha"), prof("STF-002", "Ravi", "uid-ravi"), prof("STF-003", "Meena")];

// ── helper ────────────────────────────────────────────────────────────────────────────────────────────────────
test("SC-01 linkRows lists every staff login and any member a profile points at, with the right state", () => {
    const members = [
        { uid: "uid-ravi", role: "staff", displayName: "Ravi" },
        { uid: "uid-new", role: "staff", email: "new@x.com" },
        { uid: "uid-mgr", role: "manager", displayName: "Mgr" },
        { uid: "uid-owner", role: "owner" },
        { role: "staff" }, null
    ];
    const roster = ROSTER();
    roster[0].appUid = "uid-mgr";           // a manager who used to be staff still holds STF-001
    const rows = plain(P.linkRows(members, roster, true));
    assert.deepEqual(rows.map((r) => [r.uid, r.state, r.staffId, r.profileName]), [
        ["uid-ravi", "linked", "STF-002", "Ravi"],
        ["uid-new", "unlinked", "", ""],
        ["uid-mgr", "linked", "STF-001", "Asha"]
    ]);
    assert.equal(rows[1].name, "new@x.com");
});

test("SC-02 linkRows claims unlinked only for a complete roster; a found profile is linked either way", () => {
    const m = [{ uid: "uid-new", role: "staff" }, { uid: "uid-ravi", role: "staff" }];
    assert.deepEqual(plain(P.linkRows(m, ROSTER(), false)).map((r) => r.state), ["unknown", "linked"]);
    assert.deepEqual(plain(P.linkRows(m, ROSTER(), undefined)).map((r) => r.state), ["unknown", "linked"]);
    assert.deepEqual(plain(P.linkRows(null, ROSTER(), true)), []);
});

test("SC-03 checkUnlink needs the profile to really hold that login", () => {
    assert.deepEqual(plain(P.checkUnlink(ROSTER(), "STF-002", "uid-ravi")), { ok: true });
    assert.equal(P.checkUnlink(ROSTER(), "STF-002", "uid-other").reason, "not-linked");
    assert.equal(P.checkUnlink(ROSTER(), "STF-001", "uid-ravi").reason, "not-linked");
    assert.equal(P.checkUnlink(ROSTER(), "STF-404", "uid-ravi").reason, "no-profile");
    assert.equal(P.checkUnlink(ROSTER(), "", "uid-ravi").reason, "no-profile");
    assert.equal(P.checkUnlink(null, "STF-002", "uid-ravi").reason, "no-profile");
    assert.equal(P.checkUnlink(ROSTER(), "STF-002", "").reason, "no-uid");
});

test("SC-04 checkRelink: free target ok with the profile it leaves; same profile already; taken target refused", () => {
    assert.deepEqual(plain(P.checkRelink(ROSTER(), true, "uid-ravi", "STF-001")), { ok: true, fromStaffId: "STF-002" });
    assert.deepEqual(plain(P.checkRelink(ROSTER(), true, "uid-ravi", "STF-002")), { ok: true, already: true, fromStaffId: "STF-002" });
    const r = ROSTER(); r[0].appUid = "uid-asha";
    assert.equal(P.checkRelink(r, true, "uid-ravi", "STF-001").reason, "profile-taken");
});

test("SC-05 checkRelink refusals: not linked yet, no uid, unknown target, roster incomplete; roster untouched", () => {
    const r = ROSTER();
    const before = JSON.stringify(r);
    assert.equal(P.checkRelink(r, true, "uid-new", "STF-001").reason, "not-linked");
    assert.equal(P.checkRelink(r, true, "", "STF-001").reason, "no-uid");
    assert.equal(P.checkRelink(r, true, "uid-ravi", "STF-404").reason, "no-profile");
    assert.equal(P.checkRelink(r, false, "uid-ravi", "STF-001").reason, "roster-incomplete");
    assert.equal(JSON.stringify(r), before);
});

test("SC-06 monkey: random link, unlink and relink never leave a profile with two logins or a login on two profiles", () => {
    let seed = 77;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let run = 0; run < 200; run++) {
        const roster = [];
        for (let i = 0; i < 2 + rnd(5); i++) roster.push(prof("STF-" + i, "P" + i));
        for (let step = 0; step < 40; step++) {
            const sid = "STF-" + rnd(roster.length), uid = "u" + rnd(5), op = rnd(3);
            const find = (id) => roster.find((p) => p.staffId === id);
            if (op === 0) { const r = P.checkLink(roster, true, sid, uid); if (r.ok && !r.already) find(sid).appUid = uid; }
            else if (op === 1) { const r = P.checkUnlink(roster, sid, uid); if (r.ok) delete find(sid).appUid; }
            else { const r = P.checkRelink(roster, true, uid, sid); if (r.ok && !r.already) { delete find(r.fromStaffId).appUid; find(sid).appUid = uid; } }
            const uids = roster.filter((p) => p.appUid).map((p) => p.appUid);
            assert.equal(new Set(uids).size, uids.length);
        }
    }
});

// ── StaffStore: the REAL linkAppUid / unlinkAppUid ──────────────────────────────────────────────────────────────
function storeCtx(roster, complete) {
    const writes = [];
    const ctx = {
        staff: roster, listComplete: complete, StaffLinkPolicy: P, writes,
        Gateway: {
            recordMutation: (entity, id, action, before, after) => writes.push({ entity, id, action, before: plain(before), after: plain(after) }),
            recordOperation: (opType, ops, opKey) => writes.push({ opType, opKey, ops: plain(ops) }),
            _nextRequestId: () => "req-1-2"
        }
    };
    for (const fn of ["findIndexById", "_clone", "setAppUid", "linkAppUid", "unlinkAppUid", "relinkAppUid", "adoptAppUid"])
        vm.runInNewContext(extractFunction("model/StaffStore.qml", fn), ctx);
    return ctx;
}
const FULL = (id, name, appUid) => Object.assign({ staffId: id, name, role: "staff", department: "Sales", email: "", phone: "", joinDate: "2026-01-01", status: "active", salary: 0 }, appUid ? { appUid } : {});

test("US-01 unlinkAppUid removes the field and sends before (with it) and after (without it) to the gateway", () => {
    const c = storeCtx([FULL("STF-1", "A", "u1")], true);
    assert.equal(c.unlinkAppUid("STF-1", "u1").ok, true);
    assert.equal("appUid" in plain(c.staff[0]), false);
    assert.equal(c.writes.length, 1);
    assert.equal(c.writes[0].action, "update");
    assert.equal(c.writes[0].before.appUid, "u1");
    assert.equal("appUid" in c.writes[0].after, false);
});

test("US-02 unlinkAppUid refuses a wrong uid, an unknown profile, an unlinked profile, and writes nothing", () => {
    for (const [sid, uid] of [["STF-1", "u9"], ["STF-404", "u1"], ["STF-2", "u1"], ["STF-1", ""]]) {
        const c = storeCtx([FULL("STF-1", "A", "u1"), FULL("STF-2", "B")], true);
        assert.equal(c.unlinkAppUid(sid, uid).ok, false, sid + uid);
        assert.equal(c.writes.length, 0);
        assert.equal(c.staff[0].appUid, "u1");
    }
});

test("US-03 unlink needs no complete roster (it claims nothing new)", () => {
    const c = storeCtx([FULL("STF-1", "A", "u1")], false);
    assert.equal(c.unlinkAppUid("STF-1", "u1").ok, true);
});

test("US-04 after an unlink the profile is free again and the login reads as unlinked", () => {
    const c = storeCtx([FULL("STF-1", "A", "u1")], true);
    c.unlinkAppUid("STF-1", "u1");
    assert.deepEqual(plain(P.choices(c.staff)).map((x) => x.staffId), ["STF-1"]);
    assert.equal(P.linkState({ role: "staff", uid: "u1" }, c.staff, true), "unlinked");
    assert.equal(c.linkAppUid("STF-1", "u2").ok, true);
});

test("US-05 unlink then link to another profile reproduces one clean move (two writes, in that order)", () => {
    const c = storeCtx([FULL("STF-1", "A", "u1"), FULL("STF-2", "B")], true);
    c.unlinkAppUid("STF-1", "u1");
    c.linkAppUid("STF-2", "u1");
    assert.deepEqual(c.writes.map((w) => [w.id, "appUid" in w.after]), [["STF-1", false], ["STF-2", true]]);
});

// ── AuthService: the REAL bodies ───────────────────────────────────────────────────────────────────────────────
const SVC_FNS = ["_linkGuardError", "linkMemberToStaffProfile", "relinkMemberToStaffProfile", "unlinkMemberFromStaffProfile", "makeMemberStaff", "updateMemberRole", "provisionStaffCredentials"];

function svc(over) {
    over = over || {};
    const calls = { failed: [], ok: [], events: [], fb: [], put: [], provision: [], loadMembers: 0 };
    const store = storeCtx(over.roster || ROSTER(), over.complete === undefined ? true : over.complete);
    const origRecord = store.Gateway.recordMutation;
    store.Gateway.recordMutation = (e, id, a, b, af) => { calls.events.push((af && af.appUid ? "link " : "unlink ") + id); origRecord(e, id, a, b, af); };
    const StaffStore = {
        get staff() { return store.staff; },
        get listComplete() { return store.listComplete; },
        linkAppUid: (s, u) => (over.linkOverride ? over.linkOverride(store, s, u, calls) : store.linkAppUid(s, u)),
        unlinkAppUid: (s, u) => store.unlinkAppUid(s, u),
        relinkAppUid: (u, s) => {
            const r = store.relinkAppUid(u, s);
            if (r.ok && !r.already) calls.events.push("move " + r.fromStaffId + " " + s);
            return r;
        },
        adoptAppUid: (s, u) => { calls.events.push("adopt " + s); store.adoptAppUid(s, u); }
    };
    const ctx = {
        calls, store, StaffStore, StaffLinkPolicy: P,
        AuthStore: Object.assign({ isAuthenticated: true, uid: "owner-uid", canInviteMembers: true, tenantId: "t1", role: "owner" }, over.auth),
        tenantMembers: over.members || [{ uid: "uid-ravi", role: "staff" }, { uid: "uid-new", role: "staff" }, { uid: "uid-mgr", role: "manager" }],
        memberOperationFailed: (m) => calls.failed.push(m),
        memberOperationSucceeded: (m) => calls.ok.push(m),
        loadTenantMembers: () => { calls.loadMembers++; },
        _canAssignRole: () => true,
        MemberPolicy: { canManageMember: () => true },
        _provisionErrorMessage: (c) => "ERR(" + c + ")",
        FirebaseService: {
            get: (p, cb) => { calls.fb.push(p); cb(true, over.member === undefined ? { role: "manager" } : over.member); },
            put: (p, body, cb) => { calls.put.push(plain(body)); calls.events.push("role " + body.role); cb(over.putOk !== false); }
        },
        Gateway: {
            provisioningAvailable: over.available === true,
            whenSaved: (entity, id, done) => { calls.events.push("wait " + id); if (over.duringWait) over.duringWait(store, id); done(over.saved !== false); },
            provisionMember: (body, cb) => {
                calls.provision.push(plain(body));
                const reply = over.provisionReply || { ok: true, uid: "uid-new", created: true };
                cb(reply.ok !== false, reply);
            }
        }
    };
    for (const fn of SVC_FNS) vm.runInNewContext(extractFunction("model/AuthService.qml", fn), ctx);
    return ctx;
}

test("RL-01 a relink is ONE staffLink operation: both profiles, before and after, changing only appUid", () => {
    const c = svc();
    c.relinkMemberToStaffProfile("uid-ravi", "STF-001");
    assert.deepEqual(plain(c.calls.events), ["move STF-002 STF-001"]);
    assert.equal(c.store.writes.length, 1);
    const w = c.store.writes[0];
    assert.equal(w.opType, "staffLink");
    assert.match(w.opKey, /^staffLink:[^\/~]+$/);
    assert.deepEqual(w.ops.map((o) => [o.kind, o.entity, o.entityId, o.action]),
        [["mutation", "staff", "STF-002", "update"], ["mutation", "staff", "STF-001", "update"]]);
    assert.equal(w.ops[0].before.appUid, "uid-ravi");
    assert.equal("appUid" in w.ops[0].after, false);
    assert.equal("appUid" in w.ops[1].before, false);
    assert.equal(w.ops[1].after.appUid, "uid-ravi");
    assert.deepEqual(plain(c.calls.ok), ["Login moved to the new staff profile"]);
});

test("RL-01b the server's own shape check accepts exactly what the phone sends", () => {
    const OL = require("../lib/operationLogic");
    const c = svc();
    c.relinkMemberToStaffProfile("uid-ravi", "STF-001");
    const w = c.store.writes[0];
    assert.equal(OL.validateOperationRequest({ requestId: w.opKey, opType: w.opType, ops: w.ops }).ok, true);
});

test("RL-02 a relink onto a profile that has another login is refused and nothing is written", () => {
    const r = ROSTER(); r[0].appUid = "uid-asha";
    const c = svc({ roster: r });
    c.relinkMemberToStaffProfile("uid-ravi", "STF-001");
    assert.deepEqual(plain(c.calls.failed), [P.MESSAGES["profile-taken"]]);
    assert.equal(c.calls.events.length, 0);
});

test("RL-03 a relink to the profile it already holds writes nothing", () => {
    const c = svc();
    c.relinkMemberToStaffProfile("uid-ravi", "STF-002");
    assert.deepEqual(plain(c.calls.ok), ["Already linked to that staff profile"]);
    assert.equal(c.calls.events.length, 0);
});

test("RL-04 a login that has no profile yet cannot be 'changed': use Link to profile", () => {
    const c = svc();
    c.relinkMemberToStaffProfile("uid-new", "STF-001");
    assert.deepEqual(plain(c.calls.failed), [P.MESSAGES["not-linked"]]);
    assert.equal(c.calls.events.length, 0);
});

test("RL-05 not owner/admin, or not a member of this workspace: refused, nothing written", () => {
    let c = svc({ auth: { canInviteMembers: false } });
    c.relinkMemberToStaffProfile("uid-ravi", "STF-001");
    assert.match(c.calls.failed[0], /Only owner\/admin/);
    c = svc();
    c.relinkMemberToStaffProfile("uid-stranger", "STF-001");
    assert.match(c.calls.failed[0], /not in this workspace/);
    assert.equal(c.calls.events.length, 0);
});

test("RL-07 a relink while the staff list is still loading is refused", () => {
    const c = svc({ complete: false });
    c.relinkMemberToStaffProfile("uid-ravi", "STF-001");
    assert.deepEqual(plain(c.calls.failed), [P.MESSAGES["roster-incomplete"]]);
    assert.equal(c.calls.events.length, 0);
});

test("UL-01 an unlink removes the link and tells the owner", () => {
    const c = svc();
    c.unlinkMemberFromStaffProfile("uid-ravi");
    assert.deepEqual(plain(c.calls.events), ["unlink STF-002"]);
    assert.deepEqual(plain(c.calls.ok), ["Login unlinked from the staff profile"]);
});

test("UL-02 unlinking a login that has no profile is refused", () => {
    const c = svc();
    c.unlinkMemberFromStaffProfile("uid-new");
    assert.deepEqual(plain(c.calls.failed), [P.MESSAGES["not-linked"]]);
    assert.equal(c.calls.events.length, 0);
});

test("UL-03 not owner/admin or not a member: refused", () => {
    let c = svc({ auth: { canInviteMembers: false } });
    c.unlinkMemberFromStaffProfile("uid-ravi");
    assert.equal(c.calls.events.length, 0);
    c = svc({ auth: { isAuthenticated: false } });
    c.unlinkMemberFromStaffProfile("uid-ravi");
    assert.deepEqual(plain(c.calls.failed), ["Not authenticated"]);
    c = svc();
    c.unlinkMemberFromStaffProfile("uid-stranger");
    assert.equal(c.calls.events.length, 0);
});

test("UL-04 unlink works while the staff list is loading (it claims nothing new)", () => {
    const c = svc({ complete: false });
    c.unlinkMemberFromStaffProfile("uid-ravi");
    assert.deepEqual(plain(c.calls.ok), ["Login unlinked from the staff profile"]);
});

test("UL-05 unlink, then link to the same or another profile, is a clean round trip", () => {
    const c = svc();
    c.unlinkMemberFromStaffProfile("uid-ravi");
    c.linkMemberToStaffProfile("uid-ravi", "STF-003");
    assert.equal(c.store.staff.find((p) => p.staffId === "STF-003").appUid, "uid-ravi");
    assert.equal(c.calls.failed.length, 0);
});

test("MS-01 making a member staff links FIRST, then writes the role", () => {
    const c = svc();
    c.makeMemberStaff("uid-mgr", "STF-001");
    assert.deepEqual(plain(c.calls.events), ["link STF-001", "wait STF-001", "role staff"]);
    assert.deepEqual(plain(c.calls.ok), ["Role updated"]);
    assert.equal(c.calls.failed.length, 0);
});

test("MS-02 if the role write fails the link it just made is undone", () => {
    const c = svc({ putOk: false });
    c.makeMemberStaff("uid-mgr", "STF-001");
    assert.deepEqual(plain(c.calls.events), ["link STF-001", "wait STF-001", "role staff", "unlink STF-001"]);
    assert.equal(c.store.staff.find((p) => p.staffId === "STF-001").appUid, undefined);
    assert.deepEqual(plain(c.calls.failed), ["Failed to update role"]);
});

test("MS-03 if the member was already on that profile and the role write fails, the old link stays", () => {
    const c = svc({ putOk: false, members: [{ uid: "uid-ravi", role: "manager" }], member: { role: "manager" } });
    c.makeMemberStaff("uid-ravi", "STF-002");
    assert.equal(c.store.staff.find((p) => p.staffId === "STF-002").appUid, "uid-ravi");
    assert.ok(!c.calls.events.includes("unlink STF-002"));
});

test("MS-04 a refused link (profile taken) means no role write at all", () => {
    const c = svc();
    c.makeMemberStaff("uid-mgr", "STF-002");
    assert.deepEqual(plain(c.calls.failed), [P.MESSAGES["profile-taken"]]);
    assert.equal(c.calls.put.length, 0);
    assert.equal(c.calls.fb.length, 0);
});

test("MS-05 not owner/admin or a stranger: nothing is linked or written", () => {
    let c = svc({ auth: { canInviteMembers: false } });
    c.makeMemberStaff("uid-mgr", "STF-001");
    assert.equal(c.calls.events.length, 0);
    c = svc();
    c.makeMemberStaff("uid-stranger", "STF-001");
    assert.equal(c.calls.events.length, 0);
});

test("MS-06 the owner's own row cannot be turned into staff (the role write is refused for an owner)", () => {
    const c = svc({ members: [{ uid: "uid-mgr", role: "owner" }], member: { role: "owner" } });
    c.makeMemberStaff("uid-mgr", "STF-001");
    assert.deepEqual(plain(c.calls.events), ["link STF-001", "wait STF-001", "unlink STF-001"]);
    assert.ok(c.calls.failed.includes("Owner role cannot be modified"));
});

test("UR-01 changing a role to staff is refused for a login with no profile, at the single place a role is written", () => {
    const c = svc();
    let done = null;
    c.updateMemberRole("uid-new", "staff", (ok) => { done = ok; });
    assert.deepEqual(plain(c.calls.failed), [P.ROLE_NEEDS_PROFILE_NOTICE]);
    assert.equal(c.calls.fb.length, 0);
    assert.equal(c.calls.put.length, 0);
    assert.equal(done, false);
});

test("UR-02 a login that already has a profile may become staff", () => {
    const c = svc();
    let done = null;
    c.updateMemberRole("uid-ravi", "staff", (ok) => { done = ok; });
    assert.equal(c.calls.put.length, 1);
    assert.deepEqual(plain(c.calls.ok), ["Role updated"]);
    assert.equal(done, true);
});

test("UR-03 while the staff list is loading the change to staff is refused with the loading text", () => {
    const c = svc({ complete: false });
    c.updateMemberRole("uid-new", "staff");
    assert.deepEqual(plain(c.calls.failed), [P.MESSAGES["roster-incomplete"]]);
    assert.equal(c.calls.put.length, 0);
});

test("UR-04 the profile rule is for the staff role only: manager and admin need none", () => {
    for (const role of ["manager", "admin"]) {
        const c = svc();
        c.updateMemberRole("uid-new", role);
        assert.equal(c.calls.put.length, 1, role);
        assert.equal(c.calls.put[0].role, role);
    }
});

test("UR-05 done(ok) is called exactly once on every path, and optional", () => {
    const paths = [
        [{ auth: { canInviteMembers: false } }, "uid-ravi", "staff"],
        [{}, "", "staff"],
        [{}, "uid-new", "staff"],
        [{ member: null }, "uid-ravi", "staff"],
        [{ member: { role: "owner" } }, "uid-ravi", "staff"],
        [{ putOk: false }, "uid-ravi", "staff"],
        [{}, "uid-ravi", "staff"]
    ];
    for (const [over, uid, role] of paths) {
        const c = svc(over);
        let n = 0;
        c.updateMemberRole(uid, role, () => { n++; });
        assert.equal(n, 1, JSON.stringify([over, uid]));
        const c2 = svc(over);
        c2.updateMemberRole(uid, role);   // no callback: must not throw
    }
});

test("UR-06 a refusal never reaches the network", () => {
    const c = svc();
    c.updateMemberRole("uid-new", "staff");
    c.updateMemberRole("", "staff");
    assert.equal(c.calls.fb.length + c.calls.put.length, 0);
});

test("PV-01 Add Staff: the server refuses a login already on another profile; nothing is stamped and the owner is told", () => {
    const r = ROSTER(); r.push(prof("STF-009", "Ravi K"));
    const c = svc({ roster: r, provisionReply: { ok: false, error: "staff-link-taken" } });
    c.provisionStaffCredentials("Ravi K", "r@x.com", "secret1", "", "Sales", "staff", "STF-009");
    assert.equal(c.store.staff.find((p) => p.staffId === "STF-009").appUid, undefined);
    assert.equal(c.calls.ok.length, 0);
    assert.equal(c.store.writes.length, 0);
    assert.deepEqual(plain(c.calls.failed), ["Failed to create staff credentials: ERR(staff-link-taken)"]);
});

test("PV-02 Add Staff: the request names the profile, the server's link is mirrored without a write", () => {
    const r = ROSTER(); r.push(prof("STF-009", "Neha"));
    const c = svc({ roster: r });
    c.provisionStaffCredentials("Neha", "n@x.com", "secret1", "", "Sales", "staff", "STF-009");
    assert.equal(c.calls.provision[0].staffId, "STF-009");
    assert.equal(c.store.staff.find((p) => p.staffId === "STF-009").appUid, "uid-new");
    assert.equal(c.store.writes.length, 0);
    assert.deepEqual(plain(c.calls.ok), ["Staff credentials created for n@x.com"]);
    assert.equal(c.calls.failed.length, 0);
});

test("PV-03 Add Staff with provisioning on waits for the profile to be saved BEFORE it provisions; off, it does not wait", () => {
    const on = svc({ available: true });
    on.provisionStaffCredentials("N", "n@x.com", "secret1", "", "Sales", "staff", "STF-001");
    assert.deepEqual(plain(on.calls.events), ["wait STF-001", "adopt STF-001"]);
    const off = svc();
    off.provisionStaffCredentials("N", "n@x.com", "secret1", "", "Sales", "staff", "STF-001");
    assert.deepEqual(plain(off.calls.events), ["adopt STF-001"]);
});

test("PV-03b Add Staff whose profile never reaches the server does not provision and says why", () => {
    const c = svc({ available: true, saved: false });
    c.provisionStaffCredentials("N", "n@x.com", "secret1", "", "Sales", "staff", "STF-001");
    assert.equal(c.calls.provision.length, 0);
    assert.equal(c.calls.ok.length, 0);
    assert.equal(c.calls.failed.length, 1);
    assert.match(c.calls.failed[0], /delete that profile and add the person again/);
});

test("PV-04 Add Staff with no staffId or no uid in the reply still reports success and links nothing", () => {
    for (const [reply, sid] of [[{ ok: true, created: true }, "STF-001"], [{ ok: true, uid: "uid-new", created: true }, ""]]) {
        const c = svc({ provisionReply: reply });
        c.provisionStaffCredentials("N", "n@x.com", "secret1", "", "Sales", "staff", sid);
        assert.equal(c.calls.events.length, 0);
        assert.equal(c.calls.ok.length, 1);
    }
});

test("PV-05 Add Staff: a failed provision never touches the roster", () => {
    const c = svc();
    c.Gateway.provisionMember = (b, cb) => cb(false, { error: "weak-password" });
    c.provisionStaffCredentials("N", "n@x.com", "secret1", "", "Sales", "staff", "STF-001");
    assert.equal(c.calls.events.length, 0);
    assert.equal(c.calls.failed.length, 1);
});

test("MS-07 the server refuses the queued link: the role is NOT changed (no staff login without a profile)", () => {
    const refuse = (store, id) => { delete store.staff.find((p) => p.staffId === id).appUid; };   // what the conflict handler does
    const c = svc({ duringWait: refuse });
    c.makeMemberStaff("uid-mgr", "STF-001");
    assert.equal(c.calls.put.length + c.calls.fb.length, 0);
    assert.deepEqual(plain(c.calls.failed), [P.ROLE_NEEDS_PROFILE_NOTICE]);
    assert.equal(c.calls.ok.length, 0);
});

test("MS-08 the link cannot reach the server: the role is not changed, the new link is undone, and the owner is told", () => {
    const c = svc({ saved: false });
    c.makeMemberStaff("uid-mgr", "STF-001");
    assert.equal(c.calls.put.length + c.calls.fb.length, 0);
    assert.deepEqual(plain(c.calls.events), ["link STF-001", "wait STF-001", "unlink STF-001"]);
    assert.match(c.calls.failed[0], /role was not changed/);
});

test("UR-07 the role picker waits for the held profile too; manager and admin do not wait", () => {
    const c = svc();
    c.updateMemberRole("uid-ravi", "staff");
    assert.deepEqual(plain(c.calls.events), ["wait STF-002", "role staff"]);
    for (const role of ["manager", "admin"]) {
        const m = svc();
        m.updateMemberRole("uid-ravi", role);
        assert.deepEqual(plain(m.calls.events), ["role " + role]);
    }
});

// ── source pins ────────────────────────────────────────────────────────────────────────────────────────────────
test("WIRE-13 Main routes the three sheet modes and the unlink to the right AuthService function", () => {
    const m = read("qml/Main.qml");
    assert.ok(m.includes('if (mode === "change") AuthService.relinkMemberToStaffProfile(uid, staffId)'));
    assert.ok(m.includes('else if (mode === "role") AuthService.makeMemberStaff(uid, staffId)'));
    assert.ok(m.includes("else AuthService.linkMemberToStaffProfile(uid, staffId)"));
    assert.ok(m.includes("onUnlinkRequested: function(uid) { AuthService.unlinkMemberFromStaffProfile(uid) }"));
});

test("WIRE-14 the sheet asks for confirmation (naming both sides) for change, role and unlink, and not for a first link", () => {
    const s = read("qml/pages/LinkProfileSheet.qml");
    assert.match(s, /if \(mode === "link"\) \{\s*_finish\(picked\.staffId\)\s*return\s*\}\s*const name/);
    assert.ok(s.includes("will stop seeing the orders of %2 and see only the orders of %3"));
    assert.ok(s.includes("becomes staff and sees only the orders of %2"));
    assert.match(s, /onConfirm: function\(\) \{ root\.close\(\); root\.unlinkConfirmed\(root\.memberUid\) \}/);
    assert.match(s, /visible: root\.mode === "change"/);
});

test("WIRE-15 the role box sends an unlinked member to the sheet; a linked one keeps the plain confirm; the box is restored either way (sweep: WIRE-21)", () => {
    const s = read("qml/pages/MemberManagementDialog.qml");
    assert.match(s, /wanted === "staff" && StaffLinkPolicy\.linkState\(\{ role: "staff", uid: modelData\.uid \}, root\.roster, root\.rosterComplete\) === "unlinked"/);
    assert.ok(s.includes('linkSheet.openFor("role", modelData.uid || "", card.memberLabel, "", "")'));
    assert.ok(s.includes('root._openConfirm("role", modelData.uid || "", wanted, "")'));
    assert.ok(s.includes("currentIndex = Qt.binding(function() { return card.roleIndex })"));
});

test("WIRE-16 updateMemberRole checks the profile BEFORE any network call", () => {
    const body = extractFunction("model/AuthService.qml", "updateMemberRole");
    assert.ok(body.indexOf("StaffLinkPolicy.linkState(") > 0 && body.indexOf("StaffLinkPolicy.linkState(") < body.indexOf("FirebaseService.get("));
});

test("WIRE-17 relink has no two-write path left; makeMemberStaff links before it writes the role", () => {
    const rl = extractFunction("model/AuthService.qml", "relinkMemberToStaffProfile");
    assert.ok(rl.includes("StaffStore.relinkAppUid(uid, staffId)"));
    assert.ok(!/\b(linkAppUid|unlinkAppUid)\(/.test(rl));
    const ms = extractFunction("model/AuthService.qml", "makeMemberStaff");
    assert.ok(ms.indexOf("StaffStore.linkAppUid(staffId, uid)") < ms.indexOf('updateMemberRole(uid, "staff"'));
});

test("WIRE-18 the section lists for owner/admin only, shows each row's state, and has one button whose label follows it", () => {
    const s = read("qml/pages/MemberManagementDialog.qml");
    assert.match(s, /objectName: "staffLinksBlock"\s*visible: root\.canLink && root\.linkRows\.length > 0/);
    assert.ok(s.includes('modelData.state === "linked" ? qsTr("Change") : qsTr("Link to profile")'));
    assert.ok(s.includes('visible: modelData.state !== "unknown"'));
    assert.ok(s.includes("implicitHeight: dp(48)"));
});

test("WIRE-19 the only writers of appUid in the store are the guarded or documented ones", () => {
    const store = read("qml/model/StaffStore.qml");
    assert.equal((store.match(/arr\[idx\]\.appUid = /g) || []).length, 2, "setAppUid, and adoptAppUid mirroring the server's own stamp");
    assert.equal((store.match(/arr\[to\]\.appUid = /g) || []).length, 1, "relinkAppUid, after checkRelink");
    assert.equal((store.match(/delete arr\[idx\]\.appUid/g) || []).length, 1, "unlinkAppUid only");
    assert.equal((store.match(/delete arr\[from\]\.appUid/g) || []).length, 1, "relinkAppUid");
    const calls = (re) => (read("qml/model/AuthService.qml").match(re) || []).length;
    assert.equal(calls(/StaffStore\.setAppUid\(/g), 0, "AuthService never calls the unguarded writer");
});

test("WIRE-20 no other QML file writes a link behind the guard's back", () => {
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    const hits = walk(path.join(ROOT, "qml")).filter((f) => f.endsWith(".qml") || f.endsWith(".js"))
        .filter((f) => /\bsetAppUid\(|\.appUid\s*=[^=]/.test(fs.readFileSync(f, "utf8"))).map((f) => path.relative(ROOT, f));
    assert.deepEqual(hits, ["qml/model/StaffStore.qml"]);
});
