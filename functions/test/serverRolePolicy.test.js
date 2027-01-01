"use strict";
// RA2a: functions/lib/rolePolicy.js, the server's role table and the rules that map a request to a capability. Cases SRP-01..SRP-30.
// Plan: docs/superpowers/plans/2026-12-03-ra2a-server-role-table.md. Handler-level cases: index.handlers.roleGates.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, plain } = require("./testSupport/qmlHelpers");
const SRV = require("../lib/rolePolicy");

const ROOT = path.join(__dirname, "..", "..");
const CLIENT = load("RolePolicy.js");
const ROLES = ["owner", "admin", "manager", "staff"];
const BAD_ROLES = ["", "Owner", "OWNER", " staff", "staff ", "superuser", "constructor", "__proto__", "toString", undefined, null, 0, 7, true, {}, [], ["owner"], NaN];

// ---- the table equals the phone's table ----

test("SRP-01 PARITY: every capability, every role: the server table says what the phone's table says", () => {
    assert.deepEqual(SRV.capabilities().slice().sort(), plain(CLIENT.capabilities()).sort());
    for (const cap of SRV.capabilities())
        for (const role of ROLES.concat(BAD_ROLES))
            assert.equal(SRV.can(role, cap), CLIENT.can(role, cap), String(role) + " / " + cap);
});

test("SRP-02 PARITY: the role lists themselves are equal, in the same order, so a diff in either file is visible in review", () => {
    for (const cap of SRV.capabilities()) assert.deepEqual(SRV.TABLE[cap].slice(), plain(CLIENT.TABLE[cap]), cap);
    assert.deepEqual(SRV.ROLES.slice(), plain(CLIENT.ROLES));
});

test("SRP-03 the table is the approved matrix, written out by hand (columns owner, admin, manager, staff)", () => {
    const EXPECTED = {
        manageInventory: [1, 1, 0, 0], restock: [1, 1, 1, 0], deleteOrders: [1, 1, 1, 0], adjustOrders: [1, 1, 1, 0], approveAll: [1, 1, 1, 0],
        reassignSeller: [1, 1, 1, 0], approvePending: [1, 1, 1, 1], viewSales: [1, 1, 1, 0], viewStaff: [1, 1, 1, 0], manageStaff: [1, 1, 0, 0],
        inviteMembers: [1, 1, 0, 0], viewFinancials: [1, 1, 1, 0], viewSuppliers: [1, 1, 1, 0], viewAllSales: [1, 1, 1, 0],
        openProductDetail: [1, 1, 1, 0], viewRegister: [1, 1, 1, 0], importExport: [1, 1, 1, 0]
    };
    assert.deepEqual(SRV.capabilities().sort(), Object.keys(EXPECTED).sort());
    for (const cap of Object.keys(EXPECTED)) ROLES.forEach((r, i) => assert.equal(SRV.can(r, cap), EXPECTED[cap][i] === 1, r + " / " + cap));
});

test("SRP-04 fail closed: an unknown or non-string role or capability is false, prototype names included, and nothing throws", () => {
    for (const role of BAD_ROLES) for (const cap of SRV.capabilities()) assert.equal(SRV.can(role, cap), false, String(role));
    for (const cap of ["", "nope", "toString", "constructor", "__proto__", "hasOwnProperty", "Restock", "restock ", undefined, null, 3, {}, []])
        for (const role of ROLES) assert.equal(SRV.can(role, cap), false, String(cap));
});

test("SRP-05 the table cannot be changed at run time (frozen), and can() does not change it", () => {
    assert.ok(Object.isFrozen(SRV.TABLE) && Object.isFrozen(SRV.ROLES) && Object.isFrozen(SRV.OP_TYPE_CAPABILITY));
    for (const cap of SRV.capabilities()) assert.ok(Object.isFrozen(SRV.TABLE[cap]), cap);
    const before = JSON.stringify(SRV.TABLE);
    assert.throws(() => { SRV.TABLE.restock = ["staff"]; }, TypeError);
    assert.throws(() => { SRV.TABLE.restock.push("staff"); }, TypeError);
    SRV.can("owner", "__proto__");
    assert.equal(JSON.stringify(SRV.TABLE), before);
});

// ---- canRaiseStock ----

test("SRP-06 canRaiseStock: owner, admin, manager yes; staff and anything unknown no", () => {
    for (const r of ["owner", "admin", "manager"]) assert.equal(SRV.canRaiseStock(r), true, r);
    for (const r of ["staff"].concat(BAD_ROLES)) assert.equal(SRV.canRaiseStock(r), false, String(r));
});

test("SRP-07 canRaiseStock is exactly 'any of restock, adjustOrders, deleteOrders' (the three things that put stock back)", () => {
    for (const r of ROLES.concat(BAD_ROLES))
        assert.equal(SRV.canRaiseStock(r), SRV.can(r, "restock") || SRV.can(r, "adjustOrders") || SRV.can(r, "deleteOrders"), String(r));
});

// ---- mutationCapability ----

test("SRP-08 mutationCapability: staff docs and the tombstone need manageStaff (any action); products need manageInventory; an order delete needs deleteOrders; nothing else has a rule", () => {
    for (const action of ["create", "update", "delete", "opening_balance"]) {
        assert.equal(SRV.mutationCapability("staff", action, false), "manageStaff", action);
        assert.equal(SRV.mutationCapability("removed_staff", action, false), "manageStaff", action);
        assert.equal(SRV.mutationCapability("inventory", action, false), "manageInventory", action);
        for (const entity of ["stock_batch", "transaction", "unknown", undefined, null, ""]) assert.equal(SRV.mutationCapability(entity, action, false), null, entity + "/" + action);
        assert.equal(SRV.mutationCapability("supplier", action, false), action === "create" ? "restock" : "manageInventory", "supplier/" + action);
    }
    assert.equal(SRV.mutationCapability("order", "delete", false), "deleteOrders");
    for (const action of ["create", "update", "opening_balance", "", undefined]) assert.equal(SRV.mutationCapability("order", action, false), null, String(action));
});

test("SRP-09 the import batch (bulk) has no product exemption any more (Q-RA2-1, 2026-12-09): every product write, bulk or not, needs manageInventory, like staff docs and tombstones need manageStaff", () => {
    for (const action of ["create", "update", "opening_balance", "delete"]) for (const bulk of [true, false, undefined])
        assert.equal(SRV.mutationCapability("inventory", action, bulk), "manageInventory", action + " " + bulk);
    assert.equal(SRV.mutationCapability("staff", "update", true), "manageStaff");
    assert.equal(SRV.mutationCapability("removed_staff", "create", true), "manageStaff");
    assert.equal(SRV.mutationCapability("order", "delete", true), "deleteOrders");
});

// ---- raisesStock ----

test("SRP-10 raisesStock on a delta: a positive number on an inventory or batch field is a raise; zero, negative and other entities are not", () => {
    const d = (entity, deltas) => ({ kind: "delta", entity: entity, deltas: deltas });
    for (const entity of ["inventory", "stock_batch"]) {
        assert.equal(SRV.raisesStock(d(entity, { stock: 1 })), true, entity);
        assert.equal(SRV.raisesStock(d(entity, { qtyRemaining: 0.5 })), true);
        assert.equal(SRV.raisesStock(d(entity, { qtyReceived: 3 })), true, "any positive field, not a list of two names");
        assert.equal(SRV.raisesStock(d(entity, { stock: -1 })), false);
        assert.equal(SRV.raisesStock(d(entity, { stock: 0 })), false);
        assert.equal(SRV.raisesStock(d(entity, { stock: -5, qtyRemaining: 2 })), true, "one positive field among negatives still raises");
        assert.equal(SRV.raisesStock(d(entity, {})), false);
    }
    for (const entity of ["order", "transaction", "supplier", "staff"]) assert.equal(SRV.raisesStock(d(entity, { stock: 9 })), false, entity);
});

test("SRP-11 raisesStock on a stock_batch write: create with qtyRemaining above zero raises; zero (the repair batch) does not; update raises only when it goes above the 'before'; delete never", () => {
    const m = (action, before, after) => ({ kind: "mutation", entity: "stock_batch", action: action, before: before, after: after });
    assert.equal(SRV.raisesStock(m("create", null, { qtyRemaining: 5 })), true);
    assert.equal(SRV.raisesStock(m("create", null, { qtyRemaining: "5" })), true, "a numeric string counts");
    assert.equal(SRV.raisesStock(m("create", null, { qtyRemaining: 0 })), false, "the completion's repair batch is created already consumed");
    assert.equal(SRV.raisesStock(m("create", null, { qtyRemaining: -1 })), false);
    assert.equal(SRV.raisesStock(m("create", null, { note: "no number" })), false);
    assert.equal(SRV.raisesStock(m("create", null, null)), false);
    assert.equal(SRV.raisesStock(m("create", null, { qtyRemaining: "abc" })), false);
    assert.equal(SRV.raisesStock(m("create", null, { qtyRemaining: "" })), false, "an empty string is no quantity");
    assert.equal(SRV.raisesStock(m("update", { qtyRemaining: -1 }, { qtyRemaining: null })), false, "null writes no number");
    assert.equal(SRV.raisesStock(m("update", { qtyRemaining: 3 }, { qtyRemaining: 4 })), true);
    assert.equal(SRV.raisesStock(m("update", { qtyRemaining: 3 }, { qtyRemaining: 3 })), false);
    assert.equal(SRV.raisesStock(m("update", { qtyRemaining: 3 }, { qtyRemaining: 1 })), false);
    assert.equal(SRV.raisesStock(m("update", null, { qtyRemaining: 2 })), true, "no 'before': measured from zero");
    assert.equal(SRV.raisesStock(m("update", { qtyRemaining: "x" }, { qtyRemaining: 2 })), true, "an unreadable 'before' is zero, not a free pass");
    assert.equal(SRV.raisesStock(m("opening_balance", null, { qtyRemaining: 7 })), true);
    assert.equal(SRV.raisesStock(m("delete", { qtyRemaining: 3 }, null)), false);
    assert.equal(SRV.raisesStock(m("delete", null, { qtyRemaining: 99 })), false);
});

test("SRP-12 raisesStock never throws on junk and is false for it", () => {
    for (const junk of [undefined, null, 0, "x", [], {}, { kind: "delta" }, { kind: "delta", entity: "inventory" }, { kind: "delta", entity: "inventory", deltas: null },
        { kind: "delta", entity: "inventory", deltas: "5" }, { kind: "mutation", entity: "stock_batch" }, { entity: "inventory" }])
        assert.equal(SRV.raisesStock(junk), false, JSON.stringify(junk));
});

// ---- writeDenied ----

const NAMES = ["manageStaff", "manageInventory", "deleteOrders", "raiseStock"];

test("SRP-13 writeDenied (single mutation): the matrix by role, capability named in the answer", () => {
    const w = (entity, action, extra) => Object.assign({ kind: "mutation", entity: entity, action: action }, extra);
    const cases = [
        [w("staff", "update"), { owner: null, admin: null, manager: "manageStaff", staff: "manageStaff" }],
        [w("staff", "create"), { owner: null, admin: null, manager: "manageStaff", staff: "manageStaff" }],
        [w("staff", "delete"), { owner: null, admin: null, manager: "manageStaff", staff: "manageStaff" }],
        [w("removed_staff", "create"), { owner: null, admin: null, manager: "manageStaff", staff: "manageStaff" }],
        [w("inventory", "update"), { owner: null, admin: null, manager: "manageInventory", staff: "manageInventory" }],
        [w("inventory", "create"), { owner: null, admin: null, manager: "manageInventory", staff: "manageInventory" }],
        [w("inventory", "delete"), { owner: null, admin: null, manager: "manageInventory", staff: "manageInventory" }],
        [w("order", "delete"), { owner: null, admin: null, manager: null, staff: "deleteOrders" }],
        // RA2b-1: a bound role's order write needs the order doc (and its own profile); these bare items carry no `after`
        [w("order", "update"), { owner: null, admin: null, manager: null, staff: "orderAfter" }],
        [w("order", "create"), { owner: null, admin: null, manager: null, staff: "orderAfter" }],
        [w("supplier", "create"), { owner: null, admin: null, manager: null, staff: "restock" }],
        [w("supplier", "update"), { owner: null, admin: null, manager: "manageInventory", staff: "manageInventory" }],
        [w("supplier", "delete"), { owner: null, admin: null, manager: "manageInventory", staff: "manageInventory" }],
        [w("transaction", "create"), { owner: null, admin: null, manager: null, staff: "sellerLink" }],
        [w("stock_batch", "delete"), { owner: null, admin: null, manager: null, staff: "stockOutsideSale" }],
        [w("stock_batch", "create", { before: null, after: { qtyRemaining: 4 } }), { owner: null, admin: null, manager: null, staff: "raiseStock" }],
        [w("stock_batch", "create", { before: null, after: { qtyRemaining: 0 } }), { owner: null, admin: null, manager: null, staff: "stockOutsideSale" }]
    ];
    for (const [item, want] of cases) for (const role of ROLES) assert.equal(SRV.writeDenied(role, item), want[role], role + " " + item.entity + "/" + item.action);
});

test("SRP-14 writeDenied (delta): staff may lower stock and batches only inside a completion, never raise them; manager, admin, owner may do both", () => {
    const d = (entity, deltas) => ({ kind: "delta", entity: entity, deltas: deltas });
    for (const entity of ["inventory", "stock_batch"]) {
        for (const role of ROLES) {
            const field = entity === "inventory" ? "stock" : "qtyRemaining";
            assert.equal(SRV.writeDenied(role, d(entity, { [field]: -3 })), role === "staff" ? "stockOutsideSale" : null, role + " lowers " + entity);
            assert.equal(SRV.writeDenied(role, d(entity, { [field]: -3 }), { inCompletion: true }), null, role + " lowers " + entity + " in a completion");
            assert.equal(SRV.writeDenied(role, d(entity, { [field]: 3 })), role === "staff" ? "raiseStock" : null, role + " raises " + entity);
        }
    }
    // RA2b-1 (KNOWN-ISSUES 260): a delta names stock or a batch and nothing else, for every role
    for (const role of ROLES) for (const entity of ["order", "transaction", "staff", "supplier", "x"]) assert.equal(SRV.writeDenied(role, d(entity, { total: 5 })), "deltaEntity", role + " " + entity);
});

test("SRP-15 writeDenied treats a missing kind as a mutation (single endpoint and batch items carry none) and refuses junk without throwing", () => {
    assert.equal(SRV.writeDenied("staff", { entity: "staff", action: "update" }), "manageStaff");
    assert.equal(SRV.writeDenied("owner", { entity: "staff", action: "update" }), null);
    for (const junk of [undefined, null, 0, "x", [], [{ entity: "staff" }], true]) assert.equal(SRV.writeDenied("owner", junk), "invalid-write", JSON.stringify(junk));
});

test("SRP-16 writeDenied for an unknown role is denied wherever a rule exists (fail closed), allowed only where no rule exists", () => {
    for (const role of BAD_ROLES) {
        assert.notEqual(SRV.writeDenied(role, { kind: "mutation", entity: "staff", action: "update" }), null, String(role));
        assert.notEqual(SRV.writeDenied(role, { kind: "mutation", entity: "inventory", action: "update" }), null);
        assert.notEqual(SRV.writeDenied(role, { kind: "mutation", entity: "order", action: "delete" }), null);
        assert.notEqual(SRV.writeDenied(role, { kind: "delta", entity: "inventory", deltas: { stock: 1 } }), null);
    }
});

// ---- operationDenied ----

test("SRP-17 the operation types: addProduct needs manageInventory, restock needs restock, adjustOrder and reopenOrder need adjustOrders, removeStock needs manageInventory, staffLink needs manageStaff; completeOrder and createOrder have no capability (a bound role's completeOrder is judged by its ops)", () => {
    assert.deepEqual(plain(SRV.OP_TYPE_CAPABILITY), { addProduct: "manageInventory", restock: "restock", adjustOrder: "adjustOrders", reopenOrder: "adjustOrders", removeStock: "manageInventory", staffLink: "manageStaff" });
    const none = [];
    for (const role of ROLES) {
        assert.equal(SRV.operationDenied(role, "addProduct", none), role === "owner" || role === "admin" ? null : "manageInventory", role);
        assert.equal(SRV.operationDenied(role, "restock", none), role === "staff" ? "restock" : null, role);
        assert.equal(SRV.operationDenied(role, "adjustOrder", none), role === "staff" ? "adjustOrders" : null, role);
        assert.equal(SRV.operationDenied(role, "reopenOrder", none), role === "staff" ? "adjustOrders" : null, role);
        assert.equal(SRV.operationDenied(role, "completeOrder", none), role === "staff" ? "orderOp" : null, role);   // RA2b-1: a staff completion carries exactly one order op
        assert.equal(SRV.operationDenied(role, "createOrder", none), null, role);
        assert.equal(SRV.operationDenied(role, "removeStock", none), role === "owner" || role === "admin" ? null : "manageInventory", role);
        assert.equal(SRV.operationDenied(role, "staffLink", none), role === "owner" || role === "admin" ? null : "manageStaff", role);
    }
});

test("SRP-18 an unknown op type, or a prototype name, is not a capability lookup (own properties only)", () => {
    for (const t of ["constructor", "__proto__", "toString", "hasOwnProperty", "", undefined, null, 5])
        assert.equal(SRV.operationDenied("staff", t, []), null, String(t));
});

test("SRP-19 operationDenied checks every op: one raise or one staff write among legal ones refuses the whole operation; mint ops are skipped, junk entries are refused (fail closed)", () => {
    const sale = [
        { kind: "delta", entity: "stock_batch", entityId: "b1", deltas: { qtyRemaining: -2 } },
        { kind: "mutation", entity: "stock_batch", entityId: "r1", action: "create", before: null, after: { qtyRemaining: 0 } },
        { kind: "delta", entity: "inventory", entityId: "p1", deltas: { stock: -2 } },
        { kind: "mutation", entity: "order", entityId: "o1", action: "update", before: { staffId: "s1", status: "pending" }, after: { staffId: "s1", status: "completed" } },
        { kind: "mutation", entity: "transaction", entityId: "t1", action: "create", before: null, after: { kind: "sale", staffId: "s1", orderId: "o1" } }
    ];
    const OWN = ["s1"];
    assert.equal(SRV.operationDenied("staff", "completeOrder", sale, OWN), null, "the real shape of a staff completion passes");
    const withRaise = sale.concat([{ kind: "delta", entity: "inventory", entityId: "p2", deltas: { stock: 1 } }]);
    assert.equal(SRV.operationDenied("staff", "completeOrder", withRaise, OWN), "raiseStock");
    assert.equal(SRV.operationDenied("manager", "completeOrder", withRaise), null);
    const withStaffDoc = [{ kind: "mutation", entity: "staff", entityId: "s1", action: "update", before: {}, after: {} }].concat(sale);
    assert.equal(SRV.operationDenied("staff", "completeOrder", withStaffDoc, OWN), "manageStaff");
    assert.equal(SRV.operationDenied("manager", "completeOrder", withStaffDoc), "manageStaff");
    assert.equal(SRV.operationDenied("admin", "completeOrder", withStaffDoc), null);
    assert.equal(SRV.operationDenied("staff", "createOrder", [{ kind: "mint", counter: "order", bind: "o" }]), null);
    for (const junk of [null, undefined, 5, "x", []]) assert.equal(SRV.operationDenied("owner", "createOrder", [{ kind: "mint", bind: "o" }, junk]), "invalid-write", String(junk));
    assert.equal(SRV.operationDenied("staff", "completeOrder", null, OWN), "orderOp", "no ops is no completion for a bound role");
    assert.equal(SRV.operationDenied("staff", "completeOrder", "x", OWN), "orderOp");
    assert.equal(SRV.operationDenied("manager", "completeOrder", null), null);
    assert.equal(SRV.operationDenied("manager", "completeOrder", "x"), null);
});

test("SRP-20 the op type is judged before the ops: a staff restock is 'restock', not whatever its first op is", () => {
    const ops = [{ kind: "delta", entity: "inventory", entityId: "p1", deltas: { stock: 3 } }];
    assert.equal(SRV.operationDenied("staff", "restock", ops), "restock");
    assert.equal(SRV.operationDenied("manager", "restock", ops), null);
    const ownOrder = { kind: "mutation", entity: "order", entityId: "o1", action: "update", before: { staffId: "s1", status: "pending" }, after: { staffId: "s1", status: "completed" } };
    assert.equal(SRV.operationDenied("staff", "completeOrder", ops.concat([ownOrder]), ["s1"]), "raiseStock", "the same op inside a sale is a raise");
    assert.equal(SRV.operationDenied("staff", "completeOrder", ops, ["s1"]), "orderOp", "a staff completion with no order op is refused before its deltas");
});

// ---- batchDenied ----

test("SRP-21 batchDenied: the import endpoint is importExport (staff never), then each item as a bulk write", () => {
    const inv = [{ entityId: "p1", action: "create", before: null, after: { name: "x" } }, { entityId: "p2", action: "update", before: {}, after: { name: "y" } }];
    for (const role of ROLES) {
        // Q-RA2-1: a manager's product import is refused on the capability of the first product write
        assert.equal(SRV.batchDenied(role, "inventory", inv), role === "staff" ? "importExport" : role === "manager" ? "manageInventory" : null, role);
        assert.equal(SRV.batchDenied(role, "order", [{ entityId: "o1", action: "create", before: null, after: {} }]), role === "staff" ? "importExport" : null, role);
    }
    assert.equal(SRV.batchDenied("staff", "inventory", []), "importExport", "even an empty batch is refused to staff");
});

test("SRP-22 batchDenied: a manager's import cannot carry staff docs, tombstones, a product delete or an order delete; an owner's can", () => {
    const one = (action) => [{ entityId: "X", action: action, before: action === "create" ? null : {}, after: action === "delete" ? null : {} }];
    for (const action of ["create", "update", "delete"]) {
        assert.equal(SRV.batchDenied("manager", "staff", one(action)), "manageStaff", "staff/" + action);
        assert.equal(SRV.batchDenied("manager", "removed_staff", one(action)), "manageStaff");
        assert.equal(SRV.batchDenied("admin", "staff", one(action)), null);
        assert.equal(SRV.batchDenied("owner", "removed_staff", one(action)), null);
    }
    assert.equal(SRV.batchDenied("manager", "inventory", one("delete")), "manageInventory");
    assert.equal(SRV.batchDenied("manager", "order", one("delete")), null, "manager may delete orders");
    assert.equal(SRV.batchDenied("admin", "inventory", one("delete")), null);
});

test("SRP-23 batchDenied: one bad item among good ones refuses the whole batch; junk items and junk input do not throw", () => {
    const items = [{ entityId: "a", action: "create", before: null, after: {} }, { entityId: "b", action: "delete", before: {}, after: null }];
    assert.equal(SRV.batchDenied("manager", "inventory", items), "manageInventory");
    assert.equal(SRV.batchDenied("manager", "supplier", items), "manageInventory", "the delete item");
    assert.equal(SRV.batchDenied("manager", "supplier", items.slice(0, 1)), null);
    assert.equal(SRV.batchDenied("manager", "supplier", null), null);
    assert.equal(SRV.batchDenied("manager", "supplier", "x"), null);
    for (const junk of [null, undefined, 5, "x", []]) assert.equal(SRV.batchDenied("owner", "supplier", [junk]), "invalid-write", String(junk));
    assert.equal(SRV.batchDenied("manager", "staff", [{ entityId: "a", action: "update" }]), "manageStaff", "the entity of the batch counts for every item");
    assert.equal(SRV.batchDenied("manager", "supplier", [{ entityId: "a", action: "create", entity: "staff" }]), null, "an item cannot rename the batch's entity");
});

test("SRP-24 batchDenied: a staff-role caller is refused before items are even read (no iteration over a hostile list)", () => {
    let touched = 0;
    const hostile = new Proxy([], { get(t, k) { touched++; return t[k]; } });
    assert.equal(SRV.batchDenied("staff", "inventory", hostile), "importExport");
    assert.equal(touched, 0);
});

// ---- the gateway really asks the table ----

const indexSrc = fs.readFileSync(path.join(ROOT, "functions", "index.js"), "utf8");
function handlerBlock(name) {
    const at = indexSrc.indexOf("exports." + name + " = ");
    assert.ok(at >= 0, name + " not found");
    const next = indexSrc.indexOf("\nexports.", at + 10);
    return indexSrc.slice(at, next < 0 ? indexSrc.length : next);
}

test("SRP-25 GUARD: each of the four write endpoints asks the table AFTER the context and BEFORE its apply step, once", () => {
    const sites = [
        ["recordMutation", "RolePolicy.writeDenied(", "GatewayLogic.applyMutation("],
        ["recordDelta", "RolePolicy.writeDenied(", "GatewayLogic.applyDelta("],
        ["recordOperation", "RolePolicy.operationDenied(", "OperationLogic.applyOperation("],
        ["recordMutationsBatch", "RolePolicy.batchDenied(", "BatchMutationLogic.applyMutationsBatch("]
    ];
    for (const [name, ask, apply] of sites) {
        const b = handlerBlock(name);
        assert.equal(b.split(ask).length - 1, 1, name + " asks exactly once");
        const iAsk = b.indexOf(ask), iApply = b.indexOf(apply), iCtx = b.indexOf("deriveContextSafe(");
        assert.ok(iCtx >= 0 && iApply >= 0, name);
        assert.ok(iCtx < iAsk && iAsk < iApply, name + ": context, then the role question, then the write");
    }
});

test("SRP-26 GUARD: the endpoints that cannot carry an entity write (locks, analysis, register, provisioning, photos) do not ask the write rules", () => {
    for (const name of ["acquireLock", "releaseLock", "computeAnalysis", "computeStockRegister", "provisionMember", "uploadProductPhoto", "deleteProductPhoto"])
        assert.equal(/RolePolicy\.(writeDenied|operationDenied|batchDenied)\(/.test(handlerBlock(name)), false, name);
});

test("SRP-27 GUARD: the gateway holds no role literal helper of its own any more, and every refusal goes through refuseRole (one 403 shape, one log line)", () => {
    const code = indexSrc.replace(/\/\/[^\n]*/g, "");
    assert.equal(/isOwnerOrAdmin|isOwnerAdminOnlyWrite|canAdjustOrders/.test(code), false);
    // RA2a review: no role comparison against a role literal anywhere in the gateway (the provisioning hierarchy compares `actorRole`, a
    // different question: who may create whom, not what a role may do) and none in the photo helper either.
    assert.equal(/\bctx\.role\s*[!=]==?\s*["']/.test(code), false, "index.js compares ctx.role with a literal");
    assert.equal(/\brole\s*[!=]==?\s*["'](owner|admin|manager|staff)["']/.test(fs.readFileSync(path.join(__dirname, "..", "lib", "photoCleanup.js"), "utf8").replace(/\/\/[^\n]*/g, "")), false, "photoCleanup.js compares a role with a literal");
    assert.match(code, /function refuseRole\(res, ctx, actorUid, endpoint, missing, what\)/);
    assert.equal(code.split(/(?<!function )refuseRole\(res, ctx, actorUid,/).length - 1, 5, "one call per endpoint, plus the completion content refusal");
    assert.match(code, /logger\.warn\("role refused"/);
});

test("SRP-31 can() fails closed on a role or capability that is not a plain string (an array or object that coerces to a real key is not that key)", () => {
    const sneaky = { toString() { return "restock"; } };
    for (const cap of [["restock"], sneaky, 5, null, undefined, {}]) for (const role of ["owner", "admin", "manager", "staff"]) assert.equal(SRV.can(role, cap), false, String(role) + " / " + JSON.stringify(cap));
    for (const role of [["owner"], { toString() { return "owner"; } }, 0, null, undefined, {}]) assert.equal(SRV.can(role, "restock"), false, JSON.stringify(role));
    assert.equal(SRV.can("manager", "restock"), true, "the plain strings still work");
});

// canRaiseStock is "any of restock, adjustOrders, deleteOrders" (Skill 208 rule 3). Today the three are the same set, so no call through the real table can
// tell "any of" from "all of" or from "two of three". Load the module again with ONE of the three left open to managers and the other two owner/admin only.
const Module = require("module");
function loadWith(edit) {
    const file = path.join(__dirname, "..", "lib", "rolePolicy.js");
    const m = new Module(file); m.filename = file; m.paths = Module._nodeModulePaths(path.dirname(file));
    m._compile(edit(fs.readFileSync(file, "utf8")), file);
    return m.exports;
}
test("SRP-32 canRaiseStock is ANY of restock, adjustOrders, deleteOrders: one capability moved to a lower role is enough, all three moved away is not", () => {
    const caps = ["restock", "adjustOrders", "deleteOrders"];
    const lock = (src, list) => list.reduce((s, c) => { assert.equal(s.split(c + ": NOT_STAFF,").length - 1, 1, c); return s.replace(c + ": NOT_STAFF,", c + ": OWNER_ADMIN,"); }, src);
    for (const open of caps) {
        const R = loadWith((src) => lock(src, caps.filter((c) => c !== open)));
        assert.equal(R.canRaiseStock("manager"), true, "only " + open + " open to managers");
        assert.equal(R.canRaiseStock("staff"), false, "only " + open + " open: staff still no");
        assert.equal(R.canRaiseStock("admin"), true);
    }
    const none = loadWith((src) => lock(src, caps));
    assert.equal(none.canRaiseStock("manager"), false, "all three owner/admin only");
    assert.equal(none.canRaiseStock("owner"), true);
    // and the unmodified load really is the module under test
    assert.equal(loadWith((s) => s).canRaiseStock("manager"), SRV.canRaiseStock("manager"));
});

// ---- monkey ----

function oracle(role, it, bulk) {
    const OA = ["owner", "admin"], NS = ["owner", "admin", "manager"];
    const isOA = OA.includes(role), isNS = NS.includes(role);
    const kind = it.kind === "delta" ? "delta" : "mutation";
    if (kind === "delta" && it.entity !== "inventory" && it.entity !== "stock_batch") return "deltaEntity";   // RA2b-1, every role
    if (kind === "delta") {
        const only = it.entity === "inventory" ? "stock" : "qtyRemaining";
        if (Object.keys(it.deltas || {}).some((f) => f !== only)) return "deltaField";
    }
    if (kind === "mutation") {
        if ((it.entity === "staff" || it.entity === "removed_staff") && !isOA) return "manageStaff";
        if (it.entity === "inventory" && !isOA) return "manageInventory";
        if (it.entity === "order" && it.action === "delete" && !isNS) return "deleteOrders";
        if (it.entity === "supplier" && !(it.action === "create" ? isNS : isOA)) return it.action === "create" ? "restock" : "manageInventory";   // RA2b-2
        // RA2b-1: no profile ids are passed in this test, so a seller-bound role (everyone but owner, admin, manager) has no "own" order or sale row
        if (!isNS && it.entity === "order" && it.action !== "delete") return it.after && typeof it.after === "object" ? "sellerLink" : "orderAfter";
        if (!isNS && it.entity === "transaction") return "sellerLink";
    }
    let raise = false;
    if (it.entity === "inventory" || it.entity === "stock_batch") {
        if (kind === "delta") raise = Object.entries(it.deltas || {}).some(([f, v]) => v > 0 || Number((it.clamps || {})[f]) > 0);
        else if (it.entity === "stock_batch" && it.action !== "delete") {
            const asNum = (v) => (typeof v === "number" ? v : (typeof v === "string" && v.trim() !== "" ? Number(v) : NaN));
            const a = it.after && typeof it.after === "object" ? asNum(it.after.qtyRemaining) : NaN;
            const b = it.before && typeof it.before === "object" ? asNum(it.before.qtyRemaining) : 0;
            raise = a > (Number.isFinite(b) ? b : 0);
        }
    }
    if (isNS) return null;
    if (raise) return "raiseStock";
    return it.entity === "inventory" || it.entity === "stock_batch" ? "stockOutsideSale" : null;   // RA2b-2
}

test("SRP-28 monkey: 30000 seeded random writes (role x entity x action x kind x numbers) agree with an independent oracle and never throw", () => {
    let seed = 20261203;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const roles = ROLES.concat(["", "Staff", "constructor", null, undefined, 3]);
    const entities = ["inventory", "stock_batch", "staff", "removed_staff", "order", "supplier", "transaction", "x", "__proto__"];
    const actions = ["create", "update", "delete", "opening_balance", "nope", undefined];
    const nums = [-5, -1, 0, 0.25, 1, 7, "3", "0", "-2", "abc", null, undefined, NaN];
    let denied = 0, allowed = 0;
    for (let n = 0; n < 30000; ++n) {
        const bulk = rnd() < 0.3;
        const delta = rnd() < 0.4;
        const item = delta
            ? { kind: "delta", entity: pick(entities), deltas: rnd() < 0.2 ? { stock: pick(nums), qtyRemaining: pick(nums) } : { stock: pick(nums) },
                clamps: rnd() < 0.3 ? { stock: pick([0, -1, 4]), qtyRemaining: pick([0, 4]) } : {} }
            : { kind: "mutation", entity: pick(entities), action: pick(actions),
                before: rnd() < 0.3 ? null : { qtyRemaining: pick(nums) }, after: rnd() < 0.2 ? null : { qtyRemaining: pick(nums) } };
        if (delta) for (const k of Object.keys(item.deltas)) if (typeof item.deltas[k] !== "number") delete item.deltas[k];
        if (delta && item.entity === "stock_batch" && "stock" in item.deltas) { item.deltas = { qtyRemaining: item.deltas.stock }; }
        const role = pick(roles);
        const got = SRV.writeDenied(role, item, { bulk: bulk });
        const want = oracle(role, item, bulk);
        // An unknown role is refused wherever the oracle (which only knows the four roles) found a rule; where the oracle finds none the
        // table has no rule either.
        assert.equal(got, want, JSON.stringify([role, bulk, item]));
        if (got) denied++; else allowed++;
    }
    assert.ok(denied > 3000 && allowed > 3000, "both outcomes were exercised: " + denied + " / " + allowed);
});

test("SRP-29 monkey: operationDenied and batchDenied survive 5000 random shapes, including hostile ones, without throwing", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
    const junk = [undefined, null, 0, 1, "", "x", [], {}, [null], [{}], [{ kind: "mint" }], [{ kind: "delta" }], [{ kind: "mutation", entity: 5 }], { length: 3 }, () => 1];
    const types = ["addProduct", "restock", "adjustOrder", "reopenOrder", "completeOrder", "createOrder", "constructor", "", undefined, null, 4];
    for (let n = 0; n < 5000; ++n) {
        const role = ROLES.concat(BAD_ROLES)[Math.floor(rnd() * (ROLES.length + BAD_ROLES.length))];
        const r1 = SRV.operationDenied(role, types[Math.floor(rnd() * types.length)], junk[Math.floor(rnd() * junk.length)]);
        assert.ok(r1 === null || typeof r1 === "string");
        const r2 = SRV.batchDenied(role, types[Math.floor(rnd() * types.length)], junk[Math.floor(rnd() * junk.length)]);
        assert.ok(r2 === null || typeof r2 === "string");
    }
});

test("SRP-30 every name writeDenied can return is a capability in the table, 'raiseStock' or 'invalid-write' (the log never carries a made-up name)", () => {
    const seen = new Set();
    for (const role of ROLES) for (const entity of ["staff", "inventory", "order", "stock_batch", "supplier"]) for (const action of ["create", "update", "delete"])
        for (const extra of [{}, { after: { qtyRemaining: 3 }, before: null }]) {
            const r = SRV.writeDenied(role, Object.assign({ kind: "mutation", entity: entity, action: action }, extra));
            if (r) seen.add(r);
        }
    for (const name of seen) assert.ok(SRV.capabilities().includes(name) || name === "raiseStock" || SRV.RB_REASONS.includes(name), name);
    for (const must of NAMES) assert.ok(seen.has(must), must + " was reachable");
});
