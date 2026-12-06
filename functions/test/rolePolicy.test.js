"use strict";
// RolePolicy (qml/helper/RolePolicy.js), the one role table, and everything pinned to it. Cases RP-01..RP-32.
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
    reassignSeller:    [1, 1, 1, 0],   // review of PR #228 F2: replaces the fail-open !isStaffRole
    approvePending:    [1, 1, 1, 1],
    viewSales:         [1, 1, 1, 0],
    viewStaff:         [1, 1, 1, 0],
    manageStaff:       [1, 1, 0, 0],
    inviteMembers:     [1, 1, 0, 0],
    viewFinancials:    [1, 1, 1, 0],
    viewSuppliers:     [1, 1, 1, 0],
    viewAllSales:      [1, 1, 1, 0],
    openProductDetail: [1, 1, 1, 0],
    viewRegister:      [1, 1, 1, 0],
    importExport:      [1, 1, 1, 0]    // IE1, owner decision 2026-11-30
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

test("RP-14 the gateway answers from the server table: for every role and every capability it equals the phone's table (RA2a; the old isOwnerOrAdmin literal is gone)", () => {
    const SRV = require("../lib/rolePolicy");
    const src = read("functions/index.js").replace(/\/\/[^\n]*/g, "");
    assert.equal(/isOwnerOrAdmin|canAdjustOrders/.test(src), false, "no role helper of its own is left in index.js");
    assert.deepEqual(SRV.capabilities().sort(), plain(RP.capabilities()).sort());
    for (const role of ROLES.concat(["", "x", undefined, null, 5]))
        for (const cap of RP.capabilities())
            assert.equal(SRV.can(role, cap), RP.can(role, cap), String(role) + " / " + cap);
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
        canDeleteOrders: "deleteOrders", canApproveAll: "approveAll", canReassignSeller: "reassignSeller", canApprovePending: "approvePending",
        canViewSales: "viewSales", canViewStaff: "viewStaff", canInviteMembers: "inviteMembers",
        canViewFinancials: "viewFinancials", canViewSuppliers: "viewSuppliers", canViewAllSales: "viewAllSales",
        canOpenProductDetail: "openProductDetail",
        canImportExport: "importExport"
    });
    for (const cap of Object.values(flags)) assert.ok(RP.capabilities().includes(cap), cap);
});

test("RP-17 AuthStore holds no role literal at all, and no flag is true for an empty role by default (isStaffRole is gone)", () => {
    const lines = authStore.split("\n").filter((l) => /\brole\s*[!=]==/.test(l));
    assert.equal(lines.length, 0, lines.join("\n"));
    for (const rel of ["qml/model/AuthStore.qml", "qml/pages/NewOrderDialog.qml", "qml/pages/OrderDetailDialog.qml", "qml/Main.qml"])
        assert.equal(read(rel).includes("isStaffRole"), false, rel);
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
    assert.match(authStore, /readonly property bool staffUnlinked: StaffScope\.unlinkedStaff\(role, currentStaffId, StaffStore\.listComplete\)/);
});

// ---- StaffScope.unlinkedStaff ----

const SS = load("StaffScope.js");

test("RP-23 only a staff login with no linked profile AND a fully loaded roster is unlinked; with the roster still loading it is pending", () => {
    for (const role of ["owner", "admin", "manager", "staff", "", "x", undefined, null])
        for (const id of ["", "STF-001", undefined, null])
            for (const complete of [true, false, undefined, null, "true", 1]) {
                const staffNoLink = role === "staff" && !id;
                assert.equal(SS.unlinkedStaff(role, id, complete), staffNoLink && complete === true, [role, id, complete].join("/"));
                assert.equal(SS.linkPending(role, id, complete), staffNoLink && complete !== true, [role, id, complete].join("/"));
                assert.equal(SS.unlinkedStaff(role, id, complete) && SS.linkPending(role, id, complete), false, "never both");
            }
    assert.equal(SS.unlinkedStaff("staff", "", true), true);
    assert.equal(SS.unlinkedStaff("staff", "", false), false);   // F1: roster still loading, or its load failed
    assert.equal(SS.linkPending("staff", "", false), true);
    assert.equal(SS.linkPending("staff", "STF-001", false), false);
});

test("RP-24 the notice is plain words, names no one, and tells the person what to do", () => {
    assert.match(SS.UNLINKED_NOTICE, /not linked to a staff profile/);
    assert.match(SS.UNLINKED_NOTICE, /ask an owner or admin/);
    assert.ok(SS.UNLINKED_NOTICE.length < 200);
    assert.match(SS.PENDING_NOTICE, /not loaded yet/);
    assert.match(SS.PENDING_NOTICE, /try again/);
    assert.ok(SS.PENDING_NOTICE.length < 200);
    assert.notEqual(SS.PENDING_NOTICE, SS.UNLINKED_NOTICE);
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
        AuthStore: { staffUnlinked: unlinked === true, staffLinkPending: unlinked === "pending" }, StaffScope: SS, busy: false, selectedProducts: [],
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

test("RP-28 roster still loading: Place order shows the PENDING notice (not the unlinked one) and sends nothing", () => {
    const r = submitRig("pending", "Asha");
    assert.ok(r.label.startsWith(SS.PENDING_NOTICE), r.label);
    assert.equal(r.label.includes(SS.UNLINKED_NOTICE), false);
    assert.equal(r.sent.length, 0);
    assert.equal(r.busy, false);
});

// ---- who the order is sold by: read from the link for anyone who cannot reassign (F2, F3) ----

const OF = load("OrderFlow.js");
function sendRig(auth, comboIndex, staffIds) {
    const sent = [];
    const ctx = {
        AuthStore: Object.assign({ staffUnlinked: false, staffLinkPending: false }, auth), StaffScope: SS, OrderFlow: OF,
        busy: false, _priceErrors: {}, _discountErrors: {}, _settleFieldEdit() {}, _staffIds: staffIds || [""],
        selectedProducts: [{ productId: "P1", name: "Tea", price: 10, qty: 1, discountType: "flat", discountValue: 0 }],
        InventoryStore: { getById: () => ({ stock: 100, taxable: false }), formatCurrency: (n) => String(n) },
        customerField: { text: "Asha" }, emailField: { text: "" }, phoneField: { text: "" }, errorLabel: { text: "" },
        channelCombo: { currentIndex: -1 }, staffCombo: { currentIndex: comboIndex }, OrderChannelStore: { channels: [] },
        Object, Number, String, Math, Array, JSON, isNaN, isFinite, orderCreated: (o) => sent.push(plain(o))
    };
    vm.createContext(ctx);
    vm.runInContext(extractFunction("pages/NewOrderDialog.qml", "trySubmit"), ctx);
    ctx.trySubmit();
    return { sent, label: ctx.errorLabel.text };
}

test("RP-29 a login that may not reassign the seller books as its own linked profile, whatever the locked combo shows", () => {
    for (const idx of [0, 1, 2]) {
        const r = sendRig({ canReassignSeller: false, currentStaffId: "STF-001" }, idx, ["", "STF-009", "STF-010"]);
        assert.equal(r.sent.length, 1, r.label);
        assert.equal(r.sent[0].staffId, "STF-001", "combo index " + idx);
    }
    assert.equal(sendRig({ canReassignSeller: false, currentStaffId: "" }, 1, ["", "STF-009"]).sent[0].staffId, "");   // empty role, no link
});

test("RP-29b a login that may reassign the seller books the one picked in the combo (none stays none)", () => {
    assert.equal(sendRig({ canReassignSeller: true, currentStaffId: "STF-001" }, 1, ["", "STF-009"]).sent[0].staffId, "STF-009");
    assert.equal(sendRig({ canReassignSeller: true, currentStaffId: "STF-001" }, 0, ["", "STF-009"]).sent[0].staffId, "");
});

function pickerRig(roster, preferred) {
    const ctx = {
        StaffPicker: load("StaffPicker.js"), StaffStore: { staff: roster, displayName: (id) => "name-of-" + id }, qsTr: (x) => x,
        _staffIds: [""], _staffLabels: [""], staffCombo: {}
    };
    vm.createContext(ctx);
    vm.runInContext(extractFunction("pages/NewOrderDialog.qml", "_refreshStaff"), ctx);
    ctx._refreshStaff(preferred);
    return { ids: plain(ctx._staffIds), index: ctx.staffCombo.currentIndex, labels: plain(ctx._staffLabels) };
}

test("RP-30 New Order's Sold-by list keeps the signed-in person's own profile selectable even when it is on leave or suspended (F3)", () => {
    const roster = [{ staffId: "STF-001", name: "Asha", status: "on_leave" }, { staffId: "STF-002", name: "Ravi", status: "active" },
                    { staffId: "STF-003", name: "Meera", status: "suspended" }];
    const own = pickerRig(roster, "STF-001");
    assert.deepEqual(own.ids, ["", "STF-002", "STF-001"]);
    assert.equal(own.ids[own.index], "STF-001");
    const other = pickerRig(roster, "");
    assert.deepEqual(other.ids, ["", "STF-002"]);     // someone else's inactive profile is still not offered
    assert.equal(other.index, 0);
    assert.equal(pickerRig(roster, "STF-002").ids[pickerRig(roster, "STF-002").index], "STF-002");
    assert.deepEqual(pickerRig([], "STF-001").ids, ["", "STF-001"]);   // roster not here yet: the link is still selected, never "none"
});

test("RP-31 both Sold-by combos are locked by the capability, not by a staff-role literal (F2)", () => {
    for (const rel of ["qml/pages/NewOrderDialog.qml", "qml/pages/OrderDetailDialog.qml"])
        assert.match(read(rel), /id: staffCombo[\s\S]{0,600}enabled: AuthStore\.canReassignSeller/, rel);
    assert.match(authStore, /readonly property bool canReassignSeller: RolePolicy\.can\(role, "reassignSeller"\)/);
});

// ---- the staff roster says when it is complete (F1) ----

const staffStore = read("qml/model/StaffStore.qml");

test("RP-32 StaffStore.listComplete is true only when nothing is loading or pending, and a reset or sign-out reads as not complete", () => {
    assert.match(staffStore, /readonly property bool listComplete: !hasMore && !loadingMore && !_resetPending/);
    const complete = (hasMore, loadingMore, pending) => !hasMore && !loadingMore && !pending;
    assert.equal(complete(false, false, false), true);
    for (const t of [[true, false, false], [false, true, false], [false, false, true]]) assert.equal(complete(...t), false);
    const reset = extractFunction("model/StaffStore.qml", "_resetAndFetch");
    assert.ok(reset.indexOf("hasMore = true") >= 0 && reset.indexOf("hasMore = true") < reset.indexOf("staff = []"),
        "hasMore must be set before the roster is blanked");
    const clr = extractFunction("model/StaffStore.qml", "clear");
    assert.ok(clr.indexOf("hasMore = true") >= 0 && clr.indexOf("hasMore = true") < clr.indexOf("staff = []"));
    assert.match(authStore, /readonly property bool staffLinkPending: StaffScope\.linkPending\(role, currentStaffId, StaffStore\.listComplete\)/);
});
