"use strict";
// RA1b: StaffLinkPolicy (qml/helper/StaffLinkPolicy.js), the rules for tying a login to a staff profile, plus the REAL bodies of
// AuthService.inviteMemberToCurrentTenant / linkMemberToStaffProfile and StaffStore.linkAppUid run against stubs, plus source pins
// on the dialogs and Main. Cases SL-01..SL-20, INV-01..INV-10, LK-01..LK-08, WIRE-01..WIRE-12.
// Plan: docs/superpowers/plans/2026-12-01-ra1b-staff-profile-link.md. QML twin of SL-*: tests/tst_StaffLinkPolicy.qml.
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
test("SL-01 only the staff role is tied to a profile", () => {
    assert.equal(P.needsProfile("staff"), true);
    for (const r of ["owner", "admin", "manager", "", undefined, null, "Staff", "STAFF", "root"])
        assert.equal(P.needsProfile(r), false, String(r));
});

test("SL-02 choices lists only unlinked profiles, in roster order, labelled with the id", () => {
    assert.deepEqual(plain(P.choices(ROSTER())), [
        { staffId: "STF-001", name: "Asha", label: "Asha  ·  STF-001" },
        { staffId: "STF-003", name: "Meena", label: "Meena  ·  STF-003" }
    ]);
});

test("SL-03 choices keeps two people with the same name apart and survives bad input", () => {
    const r = [prof("STF-010", "Sam"), prof("STF-011", "Sam")];
    const c = plain(P.choices(r));
    assert.notEqual(c[0].label, c[1].label);
    assert.deepEqual(plain(P.choices(null)), []);
    assert.deepEqual(plain(P.choices(undefined)), []);
    assert.deepEqual(plain(P.choices([])), []);
    assert.deepEqual(plain(P.choices([null, {}, { staffId: "" , name: "x"}, prof("STF-1", "")])), [{ staffId: "STF-1", name: "STF-1", label: "STF-1  ·  STF-1" }]);
});

test("SL-04 choices treats an empty-string appUid as unlinked", () => {
    assert.deepEqual(plain(P.choices([prof("STF-1", "A", "")])).map((x) => x.staffId), ["STF-1"]);
});

test("SL-05 linkState: not a staff login is none", () => {
    for (const m of [null, undefined, {}, { role: "manager", uid: "u" }, { role: "admin", uid: "u" }, { role: "owner", uid: "u" }, { role: "staff" }, { role: "staff", uid: "" }])
        assert.equal(P.linkState(m, ROSTER(), true), "none", JSON.stringify(m));
});

test("SL-06 linkState: a profile carrying the uid is linked, even while the roster is loading", () => {
    assert.equal(P.linkState({ role: "staff", uid: "uid-ravi" }, ROSTER(), true), "linked");
    assert.equal(P.linkState({ role: "staff", uid: "uid-ravi" }, ROSTER(), false), "linked");
    assert.equal(P.linkState({ role: "staff", uid: "uid-ravi" }, ROSTER(), undefined), "linked");
});

test("SL-07 linkState: unlinked only once the whole roster has loaded, never claimed before", () => {
    const m = { role: "staff", uid: "uid-new" };
    assert.equal(P.linkState(m, ROSTER(), true), "unlinked");
    assert.equal(P.linkState(m, ROSTER(), false), "unknown");
    assert.equal(P.linkState(m, ROSTER(), undefined), "unknown");
    assert.equal(P.linkState(m, [], false), "unknown");
    assert.equal(P.linkState(m, null, true), "unlinked");
});

test("SL-08 checkLink: a free profile and a free login may be linked", () => {
    assert.deepEqual(plain(P.checkLink(ROSTER(), true, "STF-001", "uid-asha")), { ok: true });
});

test("SL-09 checkLink: the same pair again is a no-op success", () => {
    assert.deepEqual(plain(P.checkLink(ROSTER(), true, "STF-002", "uid-ravi")), { ok: true, already: true });
});

test("SL-10 checkLink refuses a profile that already holds another login", () => {
    const r = plain(P.checkLink(ROSTER(), true, "STF-002", "uid-other"));
    assert.equal(r.ok, false);
    assert.equal(r.reason, "profile-taken");
    assert.ok(r.message.length > 0);
});

test("SL-11 checkLink refuses a login that is already linked to another profile", () => {
    const r = plain(P.checkLink(ROSTER(), true, "STF-001", "uid-ravi"));
    assert.equal(r.ok, false);
    assert.equal(r.reason, "uid-taken");
});

test("SL-12 checkLink refuses a missing or unknown profile", () => {
    for (const id of ["", undefined, null, "STF-999"])
        assert.equal(P.checkLink(ROSTER(), true, id, "u").reason, "no-profile", String(id));
    assert.equal(P.checkLink(null, true, "STF-001", "u").reason, "no-profile");
    assert.equal(P.checkLink([], true, "STF-001", "u").reason, "no-profile");
});

test("SL-13 checkLink refuses a login with no uid", () => {
    for (const u of ["", undefined, null])
        assert.equal(P.checkLink(ROSTER(), true, "STF-001", u).reason, "no-uid", String(u));
});

test("SL-14 checkLink refuses while the roster is incomplete, even for an otherwise valid pair", () => {
    for (const c of [false, undefined, null, 0, "true"])
        assert.equal(P.checkLink(ROSTER(), c, "STF-001", "uid-asha").reason, "roster-incomplete", String(c));
});

test("SL-15 checkLink precedence: no-uid, then no-profile, then roster-incomplete, then taken checks", () => {
    assert.equal(P.checkLink(ROSTER(), false, "STF-999", "").reason, "no-uid");
    assert.equal(P.checkLink(ROSTER(), false, "STF-999", "u").reason, "no-profile");
    assert.equal(P.checkLink(ROSTER(), false, "STF-002", "uid-x").reason, "roster-incomplete");
    assert.equal(P.checkLink(ROSTER(), true, "STF-002", "uid-x").reason, "profile-taken");
});

test("SL-16 checkLink never changes the roster it reads", () => {
    const r = ROSTER();
    const before = JSON.stringify(r);
    P.checkLink(r, true, "STF-001", "uid-asha");
    P.choices(r);
    P.linkState({ role: "staff", uid: "z" }, r, true);
    assert.equal(JSON.stringify(r), before);
});

test("SL-17 checkInvite: every role but staff needs no profile", () => {
    for (const role of ["owner", "admin", "manager", "", undefined])
        assert.deepEqual(plain(P.checkInvite(role, ROSTER(), true, "", "u")), { ok: true, skip: true }, String(role));
    // a profile picked for a manager is ignored, not validated: the role decides
    assert.deepEqual(plain(P.checkInvite("manager", ROSTER(), true, "STF-002", "u")), { ok: true, skip: true });
});

test("SL-18 checkInvite: a staff login with no profile picked is refused with the need-profile text", () => {
    for (const id of ["", undefined, null]) {
        const r = plain(P.checkInvite("staff", ROSTER(), true, id, "u"));
        assert.equal(r.ok, false);
        assert.equal(r.reason, "need-profile");
        assert.equal(r.message, P.NEED_PROFILE_NOTICE);
    }
});

test("SL-19 checkInvite: a staff login defers to checkLink for the picked profile", () => {
    assert.deepEqual(plain(P.checkInvite("staff", ROSTER(), true, "STF-001", "u")), { ok: true });
    assert.equal(P.checkInvite("staff", ROSTER(), true, "STF-002", "u").reason, "profile-taken");
    assert.equal(P.checkInvite("staff", ROSTER(), false, "STF-001", "u").reason, "roster-incomplete");
    assert.equal(P.checkInvite("staff", ROSTER(), true, "STF-001", "uid-ravi").reason, "uid-taken");
});

test("SL-20 every refusal carries a distinct, non-empty plain-language message", () => {
    const seen = new Set();
    for (const reason of ["no-uid", "no-profile", "roster-incomplete", "profile-taken", "uid-taken"]) {
        const m = P.MESSAGES[reason];
        assert.ok(typeof m === "string" && m.length > 10, reason);
        assert.ok(!seen.has(m), "duplicate message for " + reason);
        seen.add(m);
    }
    assert.notEqual(P.NEED_PROFILE_NOTICE, P.NO_PROFILE_NOTICE);
});

// Monkey: a seeded random walk of link attempts. The invariants must hold after every step, whatever the order.
test("SL-21 monkey: random link attempts never leave a profile with two logins or a login on two profiles", () => {
    let seed = 20261201;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let run = 0; run < 200; run++) {
        const roster = [];
        for (let i = 0; i < 1 + rnd(6); i++) roster.push(prof("STF-" + i, "P" + i, rnd(3) === 0 ? "u" + rnd(6) : undefined));
        // seed data is valid by construction: drop duplicates the walk did not create
        const seenUid = new Set();
        roster.forEach((p) => { if (p.appUid && seenUid.has(p.appUid)) delete p.appUid; else if (p.appUid) seenUid.add(p.appUid); });
        for (let step = 0; step < 30; step++) {
            const staffId = rnd(5) === 0 ? "STF-nope" : "STF-" + rnd(roster.length);
            const uid = rnd(7) === 0 ? "" : "u" + rnd(6);
            const complete = rnd(6) !== 0;
            const r = P.checkLink(roster, complete, staffId, uid);
            if (r.ok && !r.already) roster.find((p) => p.staffId === staffId).appUid = uid;
            if (r.ok) assert.equal(P.checkLink(roster, true, staffId, uid).already, true);
            const uids = roster.filter((p) => p.appUid).map((p) => p.appUid);
            assert.equal(new Set(uids).size, uids.length, "a login is on two profiles");
            assert.ok(P.choices(roster).every((c) => !roster.find((p) => p.staffId === c.staffId).appUid));
        }
    }
});

// ── AuthService.inviteMemberToCurrentTenant: the REAL body against stubs ────────────────────────────────────────
const INVITE_SRC = extractFunction("model/AuthService.qml", "inviteMemberToCurrentTenant");

function inviteCtx(over) {
    const calls = { provision: [], authFailed: [], failed: [], ok: [], link: [], loadMembers: 0, synced: 0 };
    const ctx = {
        calls,
        AuthStore: Object.assign({ isAuthenticated: true, uid: "owner-uid", canInviteMembers: true, tenantId: "t1", role: "owner" }, over && over.auth),
        StaffStore: Object.assign({
            staff: ROSTER(), listComplete: true,
            adoptAppUid: (sid, uid) => { calls.link.push([sid, uid]); }
        }, over && over.store),
        StaffLinkPolicy: P,
        Gateway: { provisionMember: (body, cb) => { calls.provision.push(body); ctx._cb = cb; if (over && over.reply) cb(over.reply.ok, over.reply.data); } },
        authFailed: (m) => calls.authFailed.push(m),
        memberOperationFailed: (m) => calls.failed.push(m),
        memberOperationSucceeded: (m) => calls.ok.push(m),
        loadTenantMembers: () => { calls.loadMembers++; },
        tenantContextReady: () => { calls.synced++; },
        _provisionErrorMessage: (c) => "ERR(" + c + ")",
        _contextSynced: false
    };
    vm.runInNewContext(INVITE_SRC, ctx);
    return ctx;
}

test("INV-01 a staff invite with no profile picked is refused and nothing is sent", () => {
    const c = inviteCtx();
    c.inviteMemberToCurrentTenant("u1", "a@b.c", "Asha", "staff", "");
    assert.deepEqual(plain(c.calls.authFailed), [P.NEED_PROFILE_NOTICE]);
    assert.equal(c.calls.provision.length, 0);
    assert.equal(c.calls.link.length, 0);
});

test("INV-02 a staff invite onto a profile that already has a login is refused and nothing is sent", () => {
    const c = inviteCtx();
    c.inviteMemberToCurrentTenant("u1", "", "", "staff", "STF-002");
    assert.deepEqual(plain(c.calls.authFailed), [P.MESSAGES["profile-taken"]]);
    assert.equal(c.calls.provision.length, 0);
});

test("INV-03 a staff invite while the staff list is still loading is refused", () => {
    const c = inviteCtx({ store: { listComplete: false } });
    c.inviteMemberToCurrentTenant("u1", "", "", "staff", "STF-001");
    assert.deepEqual(plain(c.calls.authFailed), [P.MESSAGES["roster-incomplete"]]);
    assert.equal(c.calls.provision.length, 0);
});

test("INV-04 a staff invite names the profile in the request, then mirrors the server's link locally", () => {
    const c = inviteCtx({ reply: { ok: true, data: { ok: true } } });
    c.inviteMemberToCurrentTenant("u1", "a@b.c", "Asha", "staff", "STF-001");
    assert.equal(c.calls.provision.length, 1);
    assert.equal(c.calls.provision[0].role, "staff");
    assert.equal(c.calls.provision[0].uid, "u1");
    assert.equal(c.calls.provision[0].staffId, "STF-001");
    assert.deepEqual(plain(c.calls.link), [["STF-001", "u1"]]);
    assert.deepEqual(plain(c.calls.ok), ["Member invited"]);
    assert.equal(c.calls.failed.length, 0);
    assert.equal(c.calls.authFailed.length, 0);
});

test("INV-05 a manager or admin invite needs no profile and never links", () => {
    for (const role of ["manager", "admin"]) {
        const c = inviteCtx({ reply: { ok: true, data: { ok: true } } });
        c.inviteMemberToCurrentTenant("u1", "", "", role, "");
        assert.equal(c.calls.provision.length, 1, role);
        assert.equal(c.calls.link.length, 0, role);
        assert.equal(c.calls.provision[0].staffId, "", role);
        assert.deepEqual(plain(c.calls.ok), ["Member invited"], role);
    }
});

test("INV-06 a server refusal of the link is a failed invite: nothing is linked locally, no success", () => {
    const c = inviteCtx({ reply: { ok: false, data: { error: "staff-link-taken" } } });
    c.inviteMemberToCurrentTenant("u1", "", "", "staff", "STF-001");
    assert.equal(c.calls.link.length, 0);
    assert.equal(c.calls.ok.length, 0);
    assert.deepEqual(plain(c.calls.failed), ["Failed to invite member: ERR(staff-link-taken)"]);
});

test("INV-07 a failed provision never attempts the link", () => {
    const c = inviteCtx({ reply: { ok: false, data: { error: "user-not-found" } } });
    c.inviteMemberToCurrentTenant("u1", "", "", "staff", "STF-001");
    assert.equal(c.calls.link.length, 0);
    assert.equal(c.calls.ok.length, 0);
    assert.equal(c.calls.failed.length, 1);
});

test("INV-08 not owner/admin is refused before any profile check", () => {
    const c = inviteCtx({ auth: { canInviteMembers: false } });
    c.inviteMemberToCurrentTenant("u1", "", "", "staff", "");
    assert.deepEqual(plain(c.calls.authFailed), ["Only owner/admin can invite members"]);
    assert.equal(c.calls.provision.length, 0);
});

test("INV-09 the uid is trimmed before it is checked, sent and linked", () => {
    const c = inviteCtx({ reply: { ok: true, data: { ok: true } } });
    c.inviteMemberToCurrentTenant("  u1  ", "", "", "staff", "STF-001");
    assert.equal(c.calls.provision[0].uid, "u1");
    assert.deepEqual(plain(c.calls.link), [["STF-001", "u1"]]);
});

test("INV-10 an empty role defaults to staff and so also needs a profile", () => {
    const c = inviteCtx();
    c.inviteMemberToCurrentTenant("u1", "", "", "", "");
    assert.deepEqual(plain(c.calls.authFailed), [P.NEED_PROFILE_NOTICE]);
    assert.equal(c.calls.provision.length, 0);
});

test("INV-11 with provisioning on, the invite waits for the profile's queued writes before the server judges it", () => {
    const c = inviteCtx({ reply: { ok: true, data: { ok: true } } });
    const order = [];
    c.Gateway.provisioningAvailable = true;
    c.Gateway.whenSaved = (entity, id, done) => { order.push("wait " + entity + " " + id); done(true); order.push("sent " + c.calls.provision.length); };
    c.inviteMemberToCurrentTenant("u1", "", "", "staff", "STF-001");
    assert.deepEqual(order, ["wait staff STF-001", "sent 1"]);
    assert.equal(c.calls.ok.length, 1);
});

test("INV-12 a profile whose writes never land: nothing is sent and the owner is told; a non-staff invite never waits", () => {
    const c = inviteCtx();
    c.Gateway.provisioningAvailable = true;
    c.Gateway.whenSaved = (entity, id, done) => done(false);
    c.inviteMemberToCurrentTenant("u1", "", "", "staff", "STF-001");
    assert.equal(c.calls.provision.length + c.calls.link.length + c.calls.ok.length, 0);
    assert.deepEqual(plain(c.calls.failed), ["Failed to invite member: ERR(profile-not-saved)"]);
    c.Gateway.whenSaved = () => assert.fail("a manager invite names no profile");
    c.inviteMemberToCurrentTenant("u2", "", "", "manager", "");
    assert.equal(c.calls.provision.length, 1);
});

// ── AuthService.linkMemberToStaffProfile ────────────────────────────────────────────────────────────────────────
const LINK_SRC = extractFunction("model/AuthService.qml", "linkMemberToStaffProfile");
const GUARD_SRC = extractFunction("model/AuthService.qml", "_linkGuardError");

function linkCtx(over) {
    const calls = { failed: [], ok: [], link: [] };
    const ctx = {
        calls,
        AuthStore: Object.assign({ isAuthenticated: true, uid: "owner-uid", canInviteMembers: true }, over && over.auth),
        StaffStore: Object.assign({ linkAppUid: (sid, uid) => { calls.link.push([sid, uid]); return { ok: true }; } }, over && over.store),
        tenantMembers: (over && over.members) || [{ uid: "uid-new", role: "staff" }],
        memberOperationFailed: (m) => calls.failed.push(m),
        memberOperationSucceeded: (m) => calls.ok.push(m)
    };
    vm.runInNewContext(LINK_SRC + "\n" + GUARD_SRC, ctx);
    return ctx;
}

test("LK-01 a signed-out caller is refused", () => {
    const c = linkCtx({ auth: { isAuthenticated: false } });
    c.linkMemberToStaffProfile("uid-new", "STF-001");
    assert.deepEqual(plain(c.calls.failed), ["Not authenticated"]);
    assert.equal(c.calls.link.length, 0);
});

test("LK-02 only owner/admin may link; a manager and staff are refused", () => {
    const c = linkCtx({ auth: { canInviteMembers: false } });
    c.linkMemberToStaffProfile("uid-new", "STF-001");
    assert.equal(c.calls.failed.length, 1);
    assert.match(c.calls.failed[0], /Only owner\/admin/);
    assert.equal(c.calls.link.length, 0);
});

test("LK-03 a uid that is not a member of this workspace is refused", () => {
    const c = linkCtx();
    c.linkMemberToStaffProfile("uid-stranger", "STF-001");
    assert.equal(c.calls.link.length, 0);
    assert.match(c.calls.failed[0], /not in this workspace/);
});

test("LK-04 an empty member list refuses too (no crash)", () => {
    const c = linkCtx({ members: [] });
    c.linkMemberToStaffProfile("uid-new", "STF-001");
    assert.equal(c.calls.link.length, 0);
    assert.equal(c.calls.failed.length, 1);
});

test("LK-05 the store's refusal is shown as is and nothing is reported as linked", () => {
    const c = linkCtx({ store: { linkAppUid: () => ({ ok: false, reason: "uid-taken", message: P.MESSAGES["uid-taken"] }) } });
    c.linkMemberToStaffProfile("uid-new", "STF-001");
    assert.deepEqual(plain(c.calls.failed), [P.MESSAGES["uid-taken"]]);
    assert.equal(c.calls.ok.length, 0);
});

test("LK-06 a good link reports success once and writes exactly one pair", () => {
    const c = linkCtx();
    c.linkMemberToStaffProfile("uid-new", "STF-003");
    assert.deepEqual(plain(c.calls.link), [["STF-003", "uid-new"]]);
    assert.deepEqual(plain(c.calls.ok), ["Login linked to the staff profile"]);
    assert.equal(c.calls.failed.length, 0);
});

test("LK-07 linking a pair that is already linked says so", () => {
    const c = linkCtx({ store: { linkAppUid: () => ({ ok: true, already: true }) } });
    c.linkMemberToStaffProfile("uid-new", "STF-003");
    assert.deepEqual(plain(c.calls.ok), ["Already linked to that staff profile"]);
});

test("LK-08 an empty uid or staffId never reaches a write", () => {
    const store = { linkAppUid: (sid, uid) => P.checkLink(ROSTER(), true, sid, uid) };
    for (const [uid, sid] of [["", "STF-001"], ["uid-new", ""], [undefined, undefined]]) {
        const c = linkCtx({ store, members: [{ uid: "uid-new" }, { uid: "" }, { uid: undefined }] });
        c.linkMemberToStaffProfile(uid, sid);
        assert.equal(c.calls.ok.length, 0, JSON.stringify([uid, sid]));
        assert.equal(c.calls.failed.length, 1, JSON.stringify([uid, sid]));
    }
});

// ── StaffStore.linkAppUid: the REAL body ────────────────────────────────────────────────────────────────────────
const STORE_LINK = extractFunction("model/StaffStore.qml", "linkAppUid");

function storeCtx(roster, complete) {
    const writes = [];
    const ctx = { staff: roster, listComplete: complete, StaffLinkPolicy: P, setAppUid: (s, u) => writes.push([s, u]), writes };
    vm.runInNewContext(STORE_LINK, ctx);
    return ctx;
}

test("LK-09 StaffStore.linkAppUid writes once for a good pair", () => {
    const c = storeCtx(ROSTER(), true);
    assert.equal(c.linkAppUid("STF-001", "uid-asha").ok, true);
    assert.deepEqual(plain(c.writes), [["STF-001", "uid-asha"]]);
});

test("LK-10 StaffStore.linkAppUid never writes for a refusal or for an already-linked pair", () => {
    for (const [roster, complete, sid, uid] of [
        [ROSTER(), true, "STF-002", "uid-x"], [ROSTER(), true, "STF-001", "uid-ravi"], [ROSTER(), false, "STF-001", "u"],
        [ROSTER(), true, "STF-404", "u"], [ROSTER(), true, "STF-001", ""], [ROSTER(), true, "STF-002", "uid-ravi"]
    ]) {
        const c = storeCtx(roster, complete);
        c.linkAppUid(sid, uid);
        assert.equal(c.writes.length, 0, JSON.stringify([sid, uid, complete]));
    }
});

// ── source pins: the wiring cannot drift without a test failing ─────────────────────────────────────────────────
test("WIRE-01 the invite dialog carries the staff id as its fifth argument and starts on a placeholder, never a profile", () => {
    const s = read("qml/pages/InviteMemberDialog.qml");
    assert.match(s, /signal memberInviteRequested\(string uid, string email, string displayName, string role, string staffId\)/);
    assert.match(s, /\[qsTr\("Choose a staff profile"\)\]\.concat/);
    assert.match(s, /profileBox\.currentIndex > 0 \? profiles\[profileBox\.currentIndex - 1\]\.staffId : ""/);
    assert.match(s, /onOpened: \{[^}]*profileBox\.currentIndex = 0/);
});

test("WIRE-02 the invite picker shows only for the staff role and says why", () => {
    const s = read("qml/pages/InviteMemberDialog.qml");
    assert.match(s, /readonly property bool needsProfile: StaffLinkPolicy\.needsProfile\(roleBox\.currentText\)/);
    assert.match(s, /visible: root\.needsProfile/);
    assert.ok(s.includes("StaffLinkPolicy.NO_PROFILE_NOTICE") && s.includes("StaffLinkPolicy.NEED_PROFILE_NOTICE"));
});

test("WIRE-03 a really changed profile list clears the pick in both sheets", () => {
    for (const f of ["qml/pages/InviteMemberDialog.qml", "qml/pages/LinkProfileSheet.qml"]) {
        const s = read(f);
        assert.match(s, /onProfilesChanged: \{[\s\S]*?JSON\.stringify\(profiles\)[\s\S]*?profileBox\.currentIndex = 0/, f);
    }
});

test("WIRE-04 Logic and Main pass the staff id all the way to AuthService", () => {
    assert.match(read("qml/logic/Logic.qml"), /signal inviteMember\(string uid, string email, string displayName, string role, string staffId\)/);
    const m = read("qml/Main.qml");
    assert.ok(m.includes("function onInviteMember(uid, email, displayName, role, staffId) {"));
    assert.ok(m.includes("AuthService.inviteMemberToCurrentTenant(uid, email, displayName, role, staffId)"));
    assert.ok(m.includes("logic.inviteMember(uid, email, displayName, role, staffId)"));
});

test("WIRE-05 Main hands the invite and member dialogs the free-profile list, re-read when the roster changes", () => {
    const m = read("qml/Main.qml");
    assert.equal((m.match(/profiles: StaffLinkPolicy\.choices\(StaffStore\.staff\)/g) || []).length, 2);
    assert.ok(m.includes('import "helper/StaffLinkPolicy.js" as StaffLinkPolicy'));
});

test("WIRE-06 the Team members dialog gets the roster, its completeness and the owner/admin gate from the real sources", () => {
    const m = read("qml/Main.qml");
    assert.ok(m.includes("roster: StaffStore.staff"));
    assert.ok(m.includes("rosterComplete: StaffStore.listComplete"));
    assert.ok(m.includes("canLink: AuthStore.canInviteMembers"));
    assert.ok(m.includes("else AuthService.linkMemberToStaffProfile(uid, staffId)"));
});

test("WIRE-07 the unlinked block shows only to a user who may link, only for rows linkState calls unlinked", () => {
    const s = read("qml/pages/MemberManagementDialog.qml");
    assert.match(s, /visible: root\.canLink && root\.linkRows\.length > 0/);
    assert.match(s, /StaffLinkPolicy\.linkRows\(members, roster, rosterComplete\)/);
    assert.match(s, /GhostButton \{\s*objectName: "linkProfileButton"/);
    assert.match(s, /implicitHeight: dp\(48\)/);
});

test("WIRE-08 the link sheet refuses the placeholder and closes before it emits the link", () => {
    const s = read("qml/pages/LinkProfileSheet.qml");
    assert.match(s, /if \(profileBox\.currentIndex < 1\) \{\s*errorText\.text = StaffLinkPolicy\.NEED_PROFILE_NOTICE\s*return\s*\}/);
    assert.match(s, /function _finish\(staffId\) \{\s*close\(\)\s*pickConfirmed\(mode, memberUid, staffId\)/);
    assert.match(s, /if \(mode === "link"\) \{\s*_finish\(picked\.staffId\)/);
});

test("WIRE-09 StaffStore.linkAppUid is the only new writer, and it checks before it writes", () => {
    const body = extractFunction("model/StaffStore.qml", "linkAppUid");
    assert.ok(body.indexOf("StaffLinkPolicy.checkLink(staff, listComplete, staffId, appUid)") < body.indexOf("setAppUid("));
    const store = read("qml/model/StaffStore.qml");
    assert.equal((store.match(/\bsetAppUid\(/g) || []).length, 2, "definition + the one call inside linkAppUid");
});

test("WIRE-10 AuthService checks the invite BEFORE the network call, names the profile, and writes no link itself", () => {
    const body = extractFunction("model/AuthService.qml", "inviteMemberToCurrentTenant");
    const pre = body.indexOf("StaffLinkPolicy.checkInvite(");
    const net = body.indexOf("Gateway.provisionMember(");
    assert.ok(pre > 0 && pre < net);
    assert.ok(body.includes('staffId: link.skip ? "" : staffId'));
    assert.ok(body.indexOf("StaffStore.adoptAppUid(staffId, safeUid)") > body.indexOf("!data.ok"), "only a successful answer mirrors the link");
    assert.ok(!body.includes("linkAppUid("));
});

test("WIRE-11 (RA2c) the Add Staff path names the profile to the server and writes no link itself", () => {
    const body = extractFunction("model/AuthService.qml", "provisionStaffCredentials");
    assert.ok(body.includes('staffId: staffId || ""'));
    assert.ok(body.includes('Gateway.whenSaved("staff", staffId, send)'));
    assert.ok(!body.includes("linkAppUid(") && !body.includes("setAppUid("));
});

test("WIRE-12 the new files exist and the helper is a pragma library", () => {
    for (const f of ["qml/helper/StaffLinkPolicy.js", "qml/pages/LinkProfileSheet.qml", "tests/tst_StaffLinkPolicy.qml"])
        assert.ok(fs.existsSync(path.join(ROOT, f)), f);
    assert.match(read("qml/helper/StaffLinkPolicy.js"), /^\.pragma library/m);
});
