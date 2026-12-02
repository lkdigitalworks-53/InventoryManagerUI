"use strict";
// PR #232 review sweep (RA1b + RA1b-2): the defects the sweep found and fixed in the same PR.
//   RM-01..RM-06  removing a member frees the staff profile it held (REAL AuthService.removeMember body against stubs)
//   CH-01..CH-02  picker rows carry the bare name (no cutting it out of the label)
//   WIRE-21..WIRE-25  source pins for the QML-only fixes (role box rebind, Back, closing with the parent sheet)
// Plan: docs/superpowers/plans/2026-12-02-ra1b-sweep.md. QML twin for the helper change: tests/tst_StaffLinkPolicy.qml.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { load, plain, extractFunction } = require("./testSupport/qmlHelpers");

const ROOT = path.join(__dirname, "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const P = load("StaffLinkPolicy.js");
const FULL = (id, name, appUid) => Object.assign({ staffId: id, name, role: "staff", status: "active" }, appUid ? { appUid } : {});

function rig(over) {
    over = over || {};
    const calls = { failed: [], ok: [], writes: [], removed: [], loadMembers: 0, order: [] };
    const store = {
        staff: over.roster || [FULL("STF-1", "Asha", "uid-asha"), FULL("STF-2", "Ravi"), FULL("STF-3", "Meena", "uid-meena")],
        listComplete: over.complete === undefined ? true : over.complete,
        StaffLinkPolicy: P,
        Gateway: { recordMutation: (e, id, a, b, af) => calls.writes.push({ id, before: plain(b), after: plain(af) }) }
    };
    for (const fn of ["findIndexById", "_clone", "unlinkAppUid"]) vm.runInNewContext(extractFunction("model/StaffStore.qml", fn), store);
    const ctx = {
        calls, StaffStore: store, StaffLinkPolicy: P,
        AuthStore: Object.assign({ canInviteMembers: true, uid: "owner-uid", tenantId: "t1", role: "owner" }, over.auth),
        MemberPolicy: { canManageMember: () => over.canManage !== false },
        memberOperationFailed: (m) => { calls.failed.push(m); calls.order.push("failed"); },
        memberOperationSucceeded: (m) => { calls.ok.push(m); calls.order.push("ok"); },
        loadTenantMembers: () => { calls.loadMembers++; calls.order.push("load"); },
        FirebaseService: {
            get: (p, cb) => cb(over.getOk !== false, over.member === undefined ? { role: "staff" } : over.member),
            remove: (p, cb) => { calls.removed.push(p); cb(over.removeOk !== false); }
        }
    };
    vm.runInNewContext(extractFunction("model/AuthService.qml", "removeMember"), ctx);
    return ctx;
}

test("RM-01 removing a member that holds a staff profile frees that profile, with before (linked) and after (free) sent", () => {
    const c = rig();
    c.removeMember("uid-asha");
    assert.deepEqual(plain(c.calls.removed), ["tenants/t1/members/uid-asha"]);
    assert.equal(c.calls.writes.length, 1);
    assert.equal(c.calls.writes[0].id, "STF-1");
    assert.equal(c.calls.writes[0].before.appUid, "uid-asha");
    assert.equal("appUid" in c.calls.writes[0].after, false);
    assert.deepEqual(plain(c.calls.ok), ["Member removed"]);
    assert.deepEqual(plain(P.choices(c.StaffStore.staff)).map((x) => x.staffId), ["STF-1", "STF-2"]);
});

test("RM-02 the freed profile can be picked for a new login at once, and the other link is untouched", () => {
    const c = rig();
    c.removeMember("uid-asha");
    assert.equal(P.checkLink(c.StaffStore.staff, true, "STF-1", "uid-new").ok, true);
    assert.equal(c.StaffStore.staff[2].appUid, "uid-meena");
});

test("RM-03 removing a member with no profile writes no staff doc", () => {
    const c = rig();
    c.removeMember("uid-nobody");
    assert.equal(c.calls.writes.length, 0);
    assert.deepEqual(plain(c.calls.ok), ["Member removed"]);
});

test("RM-04 a removal that does not happen keeps the link: refused, member not found, owner, remove failed", () => {
    const cases = [
        ["not owner/admin", { auth: { canInviteMembers: false } }, "uid-asha"],
        ["yourself", {}, "owner-uid"],
        ["no uid", {}, ""],
        ["member not found", { getOk: false }, "uid-asha"],
        ["the owner", { member: { role: "owner" } }, "uid-asha"],
        ["cannot manage this role", { canManage: false }, "uid-asha"],
        ["the delete failed", { removeOk: false }, "uid-asha"]
    ];
    for (const [why, over, uid] of cases) {
        const c = rig(over);
        c.removeMember(uid);
        assert.equal(c.calls.writes.length, 0, why);
        assert.equal(c.StaffStore.staff[0].appUid, "uid-asha", why);
        assert.equal(c.calls.failed.length, 1, why);
        assert.equal(c.calls.ok.length, 0, why);
    }
});

test("RM-05 the staff list not loaded or empty: no crash, no write, the removal still succeeds", () => {
    for (const roster of [[], null, undefined]) {
        const c = rig({ roster: roster === undefined ? undefined : roster, complete: false });
        if (roster === null) c.StaffStore.staff = null;
        assert.doesNotThrow(() => c.removeMember("uid-asha"));
        assert.deepEqual(plain(c.calls.ok), ["Member removed"], String(roster));
    }
});

test("RM-06 the member list is re-read and the profile is freed BEFORE the success message", () => {
    const c = rig();
    c.removeMember("uid-meena");
    assert.deepEqual(plain(c.calls.order), ["load", "ok"]);
    assert.equal(c.calls.writes.length, 1);
    const body = extractFunction("model/AuthService.qml", "removeMember");
    assert.ok(body.indexOf("StaffStore.unlinkAppUid(held.staffId, uid)") < body.indexOf('memberOperationSucceeded("Member removed")'));
    assert.ok(body.indexOf("StaffStore.unlinkAppUid(") > body.indexOf("FirebaseService.remove("), "never before the member doc is really removed");
});

test("CH-01 picker rows carry the bare name, even when the name holds the label separator", () => {
    const rows = plain(P.choices([{ staffId: "STF-9", name: "A  ·  B" }, { staffId: "STF-8" }]));
    assert.deepEqual(rows, [
        { staffId: "STF-9", name: "A  ·  B", label: "A  ·  B  ·  STF-9" },
        { staffId: "STF-8", name: "STF-8", label: "STF-8  ·  STF-8" }
    ]);
});

test("CH-02 the link sheet uses the row's name and never cuts the label", () => {
    const s = read("qml/pages/LinkProfileSheet.qml");
    assert.ok(s.includes("const name = picked.name"));
    assert.equal(s.includes('.split("  ·  ")'), false);
});

// ── source pins ────────────────────────────────────────────────────────────────────────────────────────────────
test("WIRE-21 the role box goes back to the real role on EVERY pick, after the sheet or the confirm is opened", () => {
    const s = read("qml/pages/MemberManagementDialog.qml");
    const at = s.indexOf("onActivated: {\n                                const wanted = currentText");
    assert.ok(at > 0, "onActivated captures the wanted role first");
    const block = s.substring(at, s.indexOf("\n                            }", at));
    assert.match(block, /linkSheet\.openFor\("role", modelData\.uid \|\| "", card\.memberLabel, "", ""\)\s*else\s*root\._openConfirm\("role", modelData\.uid \|\| "", wanted, ""\)\s*currentIndex = Qt\.binding\(function\(\) \{ return card\.roleIndex \}\)/);
    assert.equal((s.match(/currentIndex = Qt\.binding\(/g) || []).length, 1, "one rebind, on the shared path, not one per branch");
});

test("WIRE-22 Back reaches the link sheet first (consumeBack) and the link sheet closes with the Team members sheet", () => {
    const s = read("qml/pages/MemberManagementDialog.qml");
    assert.ok(s.includes("function consumeBack() { return linkSheet.handleBack() }"));
    assert.ok(s.includes("onClosed: { if (linkSheet.opened) linkSheet.close() }"));
    assert.ok(read("qml/Main.qml").includes("memberMgmtDlg,"), "the Team members sheet is still in the Back list");
});

test("WIRE-23 the link sheet's Back closes its confirm first, else itself, else says it did nothing", () => {
    const sheet = read("qml/pages/LinkProfileSheet.qml");
    const body = extractFunction("pages/LinkProfileSheet.qml", "handleBack");
    assert.ok(body.indexOf("confirm.opened") < body.indexOf("if (opened)"));
    assert.match(sheet, /ConfirmDialog \{ id: confirm \}/);
    const run = (confirmOpen, open) => {
        const log = [];
        const ctx = { confirm: { opened: confirmOpen, close: () => log.push("confirm") }, opened: open, close: () => log.push("sheet") };
        vm.runInNewContext(body, ctx);
        return [ctx.handleBack(), log];
    };
    assert.deepEqual(plain(run(true, true)), [true, ["confirm"]]);
    assert.deepEqual(plain(run(false, true)), [true, ["sheet"]]);
    assert.deepEqual(plain(run(false, false)), [false, []]);
});

test("WIRE-24 BackRouter lets a dialog's consumeBack answer before it closes the dialog (the contract the fix relies on)", () => {
    const BR = load("BackRouter.js");
    const log = [];
    const dlg = { opened: true, busy: false, close: () => log.push("closed"), consumeBack: () => true };
    assert.equal(BR.route([dlg]), "consumed");
    assert.deepEqual(log, []);
    dlg.consumeBack = () => false;
    assert.equal(BR.route([dlg]), "closed");
    assert.deepEqual(log, ["closed"]);
});

test("WIRE-25 only AuthService removes a members/ doc: removeMember and the delete-the-profile cascade, so the profile release has one home", () => {
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    const re = /FirebaseService\.remove\("tenants\/" \+ AuthStore\.tenantId \+ "\/members\//g;
    const hits = {};
    for (const f of walk(path.join(ROOT, "qml")).filter((x) => x.endsWith(".qml"))) {
        const n = (fs.readFileSync(f, "utf8").match(re) || []).length;
        if (n) hits[path.relative(ROOT, f)] = n;
    }
    assert.deepEqual(hits, { "qml/model/AuthService.qml": 2 });
});
