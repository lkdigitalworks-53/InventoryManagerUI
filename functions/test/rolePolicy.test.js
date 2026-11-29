"use strict";
// RolePolicy (qml/helper/RolePolicy.js), the one role table, and everything pinned to it. Cases RP-01..RP-30.
// Plan: docs/superpowers/plans/2026-11-30-ra1a-role-policy-staff-link.md. QML twin: tests/tst_RolePolicy.qml.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { load, plain } = require("./testSupport/qmlHelpers");

const ROOT = path.join(__dirname, "..", "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const RP = load("RolePolicy.js");
const ROLES = ["owner", "admin", "manager", "staff"];

// The owner-approved matrix, written out by hand and independent of the implementation (docs/ROLE-ACCESS.md).
// Columns: owner, admin, manager, staff.
const EXPECTED = {
    manageInventory:   [1, 1, 0, 0],
    restock:           [1, 1, 1, 0],   // owner ruling 2026-11-30 (Q-RA-4)
    deleteOrders:      [1, 1, 1, 0],
    adjustOrders:      [1, 1, 1, 0],
    approveAll:        [1, 1, 1, 0],
    approvePending:    [1, 1, 1, 1],
    viewSales:         [1, 1, 1, 0],
    viewStaff:         [1, 1, 1, 0],
    manageStaff:       [1, 1, 0, 0],
    inviteMembers:     [1, 1, 0, 0],
    viewFinancials:    [1, 1, 1, 0],
    viewSuppliers:     [1, 1, 1, 0],
    viewAllSales:      [1, 1, 1, 0],
    openProductDetail: [1, 1, 1, 0],
    viewRegister:      [1, 1, 1, 0]
};

test("RP-01 every role x every capability matches the approved matrix", () => {
    for (const cap of Object.keys(EXPECTED))
        ROLES.forEach((role, i) =>
            assert.equal(RP.can(role, cap), EXPECTED[cap][i] === 1, role + " / " + cap));
});

test("RP-02 the table holds exactly the approved capabilities, none extra, none missing", () => {
    assert.deepEqual(plain(RP.capabilities()).sort(), Object.keys(EXPECTED).sort());
});

test("RP-03 manager can restock but cannot add, edit or delete a product (Q-RA-4)", () => {
    assert.equal(RP.can("manager", "restock"), true);
    assert.equal(RP.can("manager", "manageInventory"), false);
});

test("RP-04 owner has every capability (the owner never loses anything)", () => {
    for (const cap of RP.capabilities()) assert.equal(RP.can("owner", cap), true, cap);
});

test("RP-05 staff has exactly one capability: approving their own pending orders", () => {
    const staffCaps = plain(RP.capabilities()).filter((c) => RP.can("staff", c));
    assert.deepEqual(staffCaps, ["approvePending"]);
});

test("RP-06 least privilege only widens downward: anything staff may do, manager may; manager's, admin's; admin's, owner's", () => {
    const chain = ["staff", "manager", "admin", "owner"];
    for (const cap of RP.capabilities())
        for (let i = 0; i + 1 < chain.length; ++i)
            if (RP.can(chain[i], cap)) assert.equal(RP.can(chain[i + 1], cap), true, cap + " lost at " + chain[i + 1]);
});

test("RP-07 an empty or unknown role gets nothing (fail closed; viewFinancials used to be true for any non-staff string)", () => {
    for (const role of ["", "Owner", "OWNER", "owner ", "superuser", "guest", "constructor", "__proto__"])
        for (const cap of RP.capabilities()) assert.equal(RP.can(role, cap), false, JSON.stringify(role) + " / " + cap);
});

test("RP-08 a non-string role or capability is false and never throws", () => {
    for (const bad of [undefined, null, 0, 1, true, {}, [], ["owner"], () => "owner", NaN])
        for (const cap of RP.capabilities()) assert.equal(RP.can(bad, cap), false);
    for (const bad of [undefined, null, 0, {}, [], ["restock"], NaN])
        for (const role of ROLES) assert.equal(RP.can(role, bad), false);
});

test("RP-09 an unknown capability is false for every role, including prototype names", () => {
    for (const cap of ["", "nope", "toString", "constructor", "__proto__", "hasOwnProperty", "valueOf", "Restock", "restock "])
        for (const role of ROLES) assert.equal(RP.can(role, cap), false, role + " / " + cap);
});

test("RP-10 can() does not change the table", () => {
    const before = JSON.stringify(plain(RP.TABLE));
    for (const role of ROLES) for (const cap of RP.capabilities()) RP.can(role, cap);
    RP.can("owner", "__proto__"); RP.can({}, "restock");
    assert.equal(JSON.stringify(plain(RP.TABLE)), before);
});

test("RP-11 every role listed in the table is one of the four roles, no duplicates", () => {
    for (const cap of RP.capabilities()) {
        const roles = plain(RP.TABLE[cap]);
        assert.equal(new Set(roles).size, roles.length, cap);
        for (const r of roles) assert.ok(ROLES.includes(r), cap + " lists " + r);
    }
});

test("RP-12 monkey: 20000 seeded random (role, capability) pairs agree with the hand-written matrix and never throw", () => {
    let seed = 20261130;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const roles = ROLES.concat(["", "Owner", " staff", "constructor", "__proto__", null, undefined, 7, {}, []]);
    const caps = Object.keys(EXPECTED).concat(["", "x", "toString", "__proto__", null, undefined, 3, {}]);
    for (let n = 0; n < 20000; ++n) {
        const role = roles[Math.floor(rnd() * roles.length)];
        const cap = caps[Math.floor(rnd() * caps.length)];
        const idx = typeof role === "string" ? ROLES.indexOf(role) : -1;
        const want = typeof cap === "string" && Object.prototype.hasOwnProperty.call(EXPECTED, cap) && idx >= 0
            ? EXPECTED[cap][idx] === 1 : false;
        assert.equal(RP.can(role, cap), want, JSON.stringify([role, cap]));
    }
});

// ---- parity with the server and the rules ----

test("RP-13 viewRegister = REGISTER_ROLES on the server, in the QML register model, and isLedgerReader in the rules", () => {
    const want = ROLES.filter((r) => RP.can(r, "viewRegister"));
    assert.deepEqual(require("../lib/stockRegisterMath").REGISTER_ROLES.slice().sort(), want.slice().sort());
    assert.deepEqual(plain(load("StockRegisterModel.js").REGISTER_ROLES).sort(), want.slice().sort());
    const m = /function isLedgerReader\(tenantId\) \{[^}]*in \[([^\]]*)\]/.exec(read("firestore.rules"));
    assert.ok(m, "isLedgerReader not found in firestore.rules");
    assert.deepEqual(m[1].split(",").map((x) => x.trim().replace(/'/g, "")).sort(), want.slice().sort());
});

test("RP-14 the gateway's isOwnerOrAdmin equals manageStaff, inviteMembers and manageInventory for every role", () => {
    const m = /const isOwnerOrAdmin = \(role\) => ([^;]+);/.exec(read("functions/index.js"));
    assert.ok(m, "isOwnerOrAdmin not found in functions/index.js");
    const server = vm.runInNewContext("(role) => " + m[1]);
    for (const role of ROLES.concat(["", "x", undefined])) {
        for (const cap of ["manageStaff", "inviteMembers", "manageInventory"])
            assert.equal(RP.can(role, cap), !!server(role), role + " / " + cap);
    }
});

test("RP-15 the photo-cascade gate canManagePhotos equals manageInventory (deleting a product is what cascades)", () => {
    const PC = require("../lib/photoCleanup");
    for (const role of ROLES.concat(["", "x", undefined, null]))
        assert.equal(RP.can(role, "manageInventory"), PC.canManagePhotos(role), String(role));
});

// ---- the consumers read the table, they do not copy it ----

const authStore = read("qml/model/AuthStore.qml");
const dataModel = read("qml/model/DataModel.qml");

test("RP-16 AuthStore: each can* flag is exactly RolePolicy.can(role, <capability>), mapped as approved", () => {
    const flags = {};
    for (const m of authStore.matchAll(/readonly property bool (can\w+):\s*RolePolicy\.can\(role, "(\w+)"\)/g)) flags[m[1]] = m[2];
    assert.deepEqual(flags, {
        canManageInventory: "manageInventory", canRestock: "restock", canManageStaff: "manageStaff",
        canDeleteOrders: "deleteOrders", canApproveAll: "approveAll", canApprovePending: "approvePending",
        canViewSales: "viewSales", canViewStaff: "viewStaff", canInviteMembers: "inviteMembers",
        canViewFinancials: "viewFinancials", canViewSuppliers: "viewSuppliers", canViewAllSales: "viewAllSales",
        canOpenProductDetail: "openProductDetail"
    });
    for (const cap of Object.values(flags)) assert.ok(RP.capabilities().includes(cap), cap);
});

test("RP-17 AuthStore holds no role literal except isStaffRole", () => {
    const lines = authStore.split("\n").filter((l) => /\brole\s*[!=]==/.test(l));
    assert.equal(lines.length, 1, lines.join("\n"));
    assert.match(lines[0], /isStaffRole:\s+role === "staff"/);
});

test("RP-18 DataModel: no role literal gate is left; _can() asks RolePolicy with the signed-in role", () => {
    assert.equal(dataModel.includes("_hasAnyRole"), false);
    assert.equal(/AuthStore\.role\s*[!=]==/.test(dataModel), false);
    assert.match(dataModel, /function _can\(capability\) \{\s*return RolePolicy\.can\(AuthStore\.role, capability\)\s*\}/);
});

test("RP-19 DataModel: each of the ten action gates uses the approved capability and keeps its message", () => {
    const gates = [];
    for (const m of dataModel.matchAll(/if \(!_can\("(\w+)"\)\) \{\s*dispatcher\.errorOccurred\("auth", "([^"]*)"\)/g)) gates.push([m[1], m[2]]);
    assert.deepEqual(gates, [
        ["adjustOrders", "You do not have permission to reopen a completed order"],
        ["deleteOrders", "You do not have permission to delete orders"],
        ["adjustOrders", "You do not have permission to adjust orders"],
        ["manageInventory", "Only owner/admin can add products"],
        ["manageInventory", "Only owner/admin can update products"],
        ["restock", "Only owner, admin or manager can restock products"],
        ["manageInventory", "Only owner/admin can delete products"],
        ["manageStaff", "Only owner/admin can add staff"],
        ["manageStaff", "Only owner/admin can update staff"],
        ["manageStaff", "Only owner/admin can delete staff"]
    ]);
    for (const [cap] of gates) assert.ok(RP.capabilities().includes(cap), cap);
});

test("RP-20 the restock path is gated by canRestock in all three places: dialog, card button, DataModel", () => {
    const dlg = read("qml/pages/RestockDialog.qml");
    assert.match(dlg, /if \(!AuthStore\.canRestock\) \{\s*Toast\.show\("Only owner, admin or manager can restock products"\)/);
    assert.equal(dlg.includes("canManageInventory"), false);
    const inv = read("qml/pages/InventoryPage.qml");
    assert.match(inv, /id: restockBtn[\s\S]{0,200}visible: card\.canRestock/);
    assert.match(inv, /id: deleteBtn[\s\S]{0,300}visible: card\.canManage/);
    assert.match(inv, /canRestock: root\.canRestock/);
    assert.match(read("qml/Main.qml"), /canRestock: AuthStore\.canRestock/);
});

test("RP-21 New Order: the name-match fallback is gone and an unlinked staff login is refused", () => {
    const src = read("qml/pages/NewOrderDialog.qml");
    assert.equal(/displayName\.toLowerCase/.test(src), false);
    assert.equal(/roster\[si\]/.test(src), false);
    assert.match(src, /var preferredStaffId = AuthStore\.currentStaffId\n\s*_refreshStaff\(preferredStaffId\)/);
    assert.match(src, /if \(AuthStore\.staffUnlinked\) errs\.push\(StaffScope\.UNLINKED_NOTICE\)/);
});

test("RP-22 Orders page: the unlinked notice is bound to AuthStore.staffUnlinked and says why the list is empty", () => {
    const page = read("qml/pages/OrdersPage.qml");
    assert.match(page, /objectName: "unlinkedStaffNotice"\s*visible: root\.staffUnlinked/);
    assert.match(page, /text: StaffScope\.UNLINKED_NOTICE/);
    assert.match(read("qml/Main.qml"), /staffUnlinked:\s+AuthStore\.staffUnlinked/);
    assert.match(authStore, /readonly property bool staffUnlinked: StaffScope\.unlinkedStaff\(role, currentStaffId\)/);
});

// ---- StaffScope.unlinkedStaff ----

const SS = load("StaffScope.js");

test("RP-23 only a staff login with no linked profile is unlinked", () => {
    assert.equal(SS.unlinkedStaff("staff", ""), true);
    assert.equal(SS.unlinkedStaff("staff", undefined), true);
    assert.equal(SS.unlinkedStaff("staff", null), true);
    assert.equal(SS.unlinkedStaff("staff", "STF-001"), false);
    for (const role of ["owner", "admin", "manager", "", "x", undefined])
        for (const id of ["", "STF-001", undefined]) assert.equal(SS.unlinkedStaff(role, id), false, role + "/" + id);
});

test("RP-24 the notice is plain words, names no one, and tells the person what to do", () => {
    assert.match(SS.UNLINKED_NOTICE, /not linked to a staff profile/);
    assert.match(SS.UNLINKED_NOTICE, /ask an owner or admin/);
    assert.ok(SS.UNLINKED_NOTICE.length < 200);
});

test("RP-25 an unlinked staff login owns no orders and a linked one owns only theirs (RA-F1 fail-closed stays)", () => {
    const orders = [{ orderId: "O1", staffId: "STF-001" }, { orderId: "O2", staffId: "" }, { orderId: "O3" }];
    assert.equal(SS.ownOrders(orders, "").length, 0);
    assert.deepEqual(plain(SS.ownOrders(orders, "STF-001").map((o) => o.orderId)), ["O1"]);
});

// ---- the real trySubmit body, run with the unlinked flag on and off ----

const { extractFunction } = require("./testSupport/qmlHelpers");
function submitRig(unlinked, text) {
    const sent = [];
    const ctx = {
        AuthStore: { staffUnlinked: unlinked }, StaffScope: SS, busy: false, selectedProducts: [],
        _priceErrors: {}, _discountErrors: {}, _settleFieldEdit() {},
        customerField: { text }, errorLabel: { text: "" }, orderCreated: (o) => sent.push(o)
    };
    vm.createContext(ctx);
    vm.runInContext(extractFunction("pages/NewOrderDialog.qml", "trySubmit"), ctx);
    ctx.trySubmit();
    return { label: ctx.errorLabel.text, sent, busy: ctx.busy };
}

test("RP-26 unlinked staff: Place order shows the notice first and sends nothing, whatever else is filled in", () => {
    const r = submitRig(true, "Asha");
    assert.ok(r.label.startsWith(SS.UNLINKED_NOTICE), r.label);
    assert.equal(r.sent.length, 0);
    assert.equal(r.busy, false);
});

test("RP-27 linked (or non-staff): the notice never appears, the ordinary checks still do", () => {
    const r = submitRig(false, "");
    assert.equal(r.label.includes(SS.UNLINKED_NOTICE), false);
    assert.match(r.label, /Enter a valid customer name/);
    assert.equal(r.sent.length, 0);
});
