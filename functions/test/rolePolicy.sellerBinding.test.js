"use strict";
// RA2b-1: the pure rules of lib/rolePolicy.js that need more than the role: seller binding, completed-order guard, the delta entity
// gate, and the staff-profile lookup predicate. The HTTP edge is index.handlers.sellerBinding.test.js. Cases RB-01..RB-14.
const test = require("node:test");
const assert = require("node:assert/strict");
const RP = require("../lib/rolePolicy");

const ROLES = ["owner", "admin", "manager", "staff"];
const BAD_ROLES = ["", "Staff", "constructor", "__proto__", null, undefined, 3, {}];
const ord = (staffId, status, extra) => Object.assign({ staffId: staffId, status: status }, extra || {});
const upd = (b, a) => ({ kind: "mutation", entity: "order", entityId: "O1", action: "update", before: b, after: a });
const cre = (a) => ({ kind: "mutation", entity: "order", entityId: "O1", action: "create", before: null, after: a });

test("RB-01 which roles are bound follows the table, not the word staff: bound = no reassignSeller, guarded = no adjustOrders; an unknown role is both (fail closed)", () => {
    for (const role of ROLES) {
        assert.equal(RP.needsSellerBinding(role), !RP.can(role, "reassignSeller"), role);
        assert.equal(RP.needsCompletedGuard(role), !RP.can(role, "adjustOrders"), role);
    }
    assert.deepEqual(ROLES.filter(RP.needsSellerBinding), ["staff"]);
    assert.deepEqual(ROLES.filter(RP.needsCompletedGuard), ["staff"]);
    for (const role of BAD_ROLES) { assert.equal(RP.needsSellerBinding(role), true, String(role)); assert.equal(RP.needsCompletedGuard(role), true, String(role)); }
});

test("RB-02 sellerLookupNeeded: only a bound role, only when an order or a transaction is written", () => {
    for (const role of ROLES) {
        assert.equal(RP.sellerLookupNeeded(role, ["order"]), role === "staff", role);
        assert.equal(RP.sellerLookupNeeded(role, ["inventory", "transaction"]), role === "staff", role);
        assert.equal(RP.sellerLookupNeeded(role, ["inventory", "stock_batch", "supplier", "staff", "activity", undefined, null]), false, role);
        assert.equal(RP.sellerLookupNeeded(role, []), false, role);
    }
    for (const junk of [undefined, null, "order", 5, {}]) assert.equal(RP.sellerLookupNeeded("staff", junk), false, String(junk));
    for (const role of BAD_ROLES) assert.equal(RP.sellerLookupNeeded(role, ["order"]), true, "unknown role " + String(role));
});

test("RB-03 ownSellerId: exactly one non-empty string id, else null (unlinked, ambiguous and junk are all 'no answer')", () => {
    assert.equal(RP.ownSellerId(["S-1"]), "S-1");
    for (const junk of [undefined, null, [], ["a", "b"], [""], [null], [7], ["S-1", "S-1"], "S-1", {}, 5])
        assert.equal(RP.ownSellerId(junk), null, JSON.stringify(junk));
});

test("RB-04 orderWriteDenied update: own order, unchanged seller, not completed, not completing", () => {
    const own = ["S-1"];
    assert.equal(RP.orderWriteDenied("staff", own, upd(ord("S-1", "pending"), ord("S-1", "pending", { n: 1 })), "mutation"), null);
    assert.equal(RP.orderWriteDenied("staff", own, upd(ord("S-1", "pending"), ord("S-1", "out of stock")), "mutation"), null);
    assert.equal(RP.orderWriteDenied("staff", own, upd(ord("S-2", "pending"), ord("S-2", "pending")), "mutation"), "sellerBinding");
    assert.equal(RP.orderWriteDenied("staff", own, upd(ord("S-1", "pending"), ord("S-2", "pending")), "mutation"), "sellerBinding");
    assert.equal(RP.orderWriteDenied("staff", own, upd(ord("S-1", "completed"), ord("S-1", "completed")), "mutation"), "completedOrder");
    assert.equal(RP.orderWriteDenied("staff", own, upd(ord("S-1", "completed"), ord("S-1", "pending")), "mutation"), "completedOrder");
    assert.equal(RP.orderWriteDenied("staff", own, upd(ord("S-1", "pending"), ord("S-1", "completed")), "mutation"), "completedOrder");
    assert.equal(RP.orderWriteDenied("staff", own, { kind: "mutation", entity: "order", action: "update", after: ord("S-1", "pending") }, "mutation"), "orderBefore");
    assert.equal(RP.orderWriteDenied("staff", own, { kind: "mutation", entity: "order", action: "update", before: ord("S-1", "pending") }, "mutation"), "orderAfter");
});

test("RB-05 orderWriteDenied inside a completion: the update must complete the caller's own pending order, and nothing else", () => {
    const own = ["S-1"];
    assert.equal(RP.orderWriteDenied("staff", own, upd(ord("S-1", "pending"), ord("S-1", "completed")), "completeOrder"), null);
    assert.equal(RP.orderWriteDenied("staff", own, upd(ord("S-1", "pending"), ord("S-1", "pending")), "completeOrder"), "completedOrder");
    assert.equal(RP.orderWriteDenied("staff", own, upd(ord("S-1", "completed"), ord("S-1", "completed")), "completeOrder"), "completedOrder");
    assert.equal(RP.orderWriteDenied("staff", own, upd(ord("S-2", "pending"), ord("S-2", "completed")), "completeOrder"), "sellerBinding");
    assert.equal(RP.orderWriteDenied("staff", own, cre(ord("S-1", "pending")), "completeOrder"), "completedOrder", "a completion only updates");
});

test("RB-06 orderWriteDenied create: only inside createOrder, own seller, never straight into completed; delete is not this rule's business", () => {
    const own = ["S-1"];
    assert.equal(RP.orderWriteDenied("staff", own, cre(ord("S-1", "pending")), "createOrder"), null);
    for (const via of ["mutation", undefined, "x"]) assert.equal(RP.orderWriteDenied("staff", own, cre(ord("S-1", "pending")), via), "orderOp", String(via));
    assert.equal(RP.orderWriteDenied("staff", own, cre(ord("S-1", "pending")), "completeOrder"), "completedOrder");
    assert.equal(RP.orderWriteDenied("staff", own, cre(ord("S-2", "pending")), "createOrder"), "sellerBinding");
    assert.equal(RP.orderWriteDenied("staff", own, cre(ord("S-1", "completed")), "createOrder"), "completedOrder");
    assert.equal(RP.orderWriteDenied("staff", own, cre(ord(undefined, "pending")), "createOrder"), "sellerBinding");
    assert.equal(RP.orderWriteDenied("staff", own, { kind: "mutation", entity: "order", action: "delete", before: ord("S-9", "completed"), after: null }, "mutation"), null);
});

test("RB-07 no usable profile (none, two, junk) refuses every non-delete order write of a bound role, before looking at the order", () => {
    for (const ids of [[], ["S-1", "S-2"], null, undefined, [""], "S-1"]) {
        assert.equal(RP.orderWriteDenied("staff", ids, upd(ord("S-1", "pending"), ord("S-1", "pending")), "mutation"), "sellerLink", JSON.stringify(ids));
        assert.equal(RP.orderWriteDenied("staff", ids, cre(ord("S-1", "pending")), "mutation"), "sellerLink", JSON.stringify(ids));
    }
});

test("RB-08 a role with both capabilities is never touched by orderWriteDenied; the other entities are never its business", () => {
    for (const role of ["owner", "admin", "manager"]) {
        for (const ids of [[], null, ["a", "b"]]) {
            assert.equal(RP.orderWriteDenied(role, ids, upd(ord("S-2", "completed"), ord("S-3", "pending")), "mutation"), null, role);
            assert.equal(RP.orderWriteDenied(role, ids, cre(ord("S-2", "completed")), "mutation"), null, role);
        }
    }
    for (const entity of ["inventory", "stock_batch", "supplier", "transaction", "staff", "x"]) assert.equal(RP.orderWriteDenied("staff", ["S-1"], { kind: "mutation", entity: entity, action: "update", before: {}, after: {} }, "mutation"), null, entity);
    for (const junk of [undefined, null, 0, "x", []]) assert.equal(RP.orderWriteDenied("staff", ["S-1"], junk, "mutation"), null, JSON.stringify(junk));
});

test("RB-09 transactionWriteDenied: a bound role writes a sale row ONLY inside a completion, sold by itself, create only, for THAT order", () => {
    const own = ["S-1"];
    const tx = (over, extra) => Object.assign({ kind: "mutation", entity: "transaction", entityId: "T1", action: "create", before: null, after: Object.assign({ kind: "sale", staffId: "S-1", orderId: "O1" }, over || {}) }, extra || {});
    const run = (item, via, orderId) => RP.transactionWriteDenied("staff", own, item, via || "completeOrder", orderId === undefined ? "O1" : orderId);
    assert.equal(run(tx()), null);
    for (const via of ["mutation", "createOrder", "x"]) assert.equal(run(tx(), via), "transactionShape", "a sale row outside a completion: " + via);
    assert.equal(run(tx(), "completeOrder", "O2"), "transactionShape");
    assert.equal(RP.transactionWriteDenied("staff", own, tx(), "completeOrder"), "transactionShape", "no completed order to match");
    assert.equal(run(tx({ kind: "return" })), "transactionShape");
    assert.equal(run(tx({ kind: undefined })), "transactionShape");
    assert.equal(run(tx({ staffId: "S-2" })), "sellerBinding");
    assert.equal(run(tx({ staffId: "" })), "sellerBinding");
    assert.equal(run(tx({}, { action: "update", before: { kind: "sale" } })), "transactionShape");
    assert.equal(run(tx({}, { action: "delete", after: null })), "transactionShape");
    assert.equal(run(tx({}, { before: { kind: "sale" } })), "transactionShape", "a create that claims a before");
    assert.equal(run(tx({}, { after: null })), "transactionShape");
    assert.equal(RP.transactionWriteDenied("staff", [], tx(), "completeOrder", "O1"), "sellerLink");
    for (const role of ["owner", "admin", "manager"]) assert.equal(RP.transactionWriteDenied(role, [], tx({ kind: "return", staffId: "x" }, { action: "delete" }), "mutation"), null, role);
});

test("RB-10 operationDenied completeOrder for a bound role: exactly one order op, an own completion, own sale rows of that order", () => {
    const own = ["S-1"];
    const sale = { kind: "mutation", entity: "transaction", entityId: "T1", action: "create", before: null, after: { kind: "sale", staffId: "S-1", orderId: "O1" } };
    const good = upd(ord("S-1", "pending"), ord("S-1", "completed"));
    assert.equal(RP.operationDenied("staff", "completeOrder", [good, sale], own), null);
    assert.equal(RP.operationDenied("staff", "completeOrder", [good], own), null);
    assert.equal(RP.operationDenied("staff", "completeOrder", [], own), "orderOp");
    assert.equal(RP.operationDenied("staff", "completeOrder", [sale], own), "orderOp");
    assert.equal(RP.operationDenied("staff", "completeOrder", [good, good], own), "orderOp");
    assert.equal(RP.operationDenied("staff", "completeOrder", [good, Object.assign({}, sale, { after: { kind: "sale", staffId: "S-1", orderId: "O2" } })], own), "transactionShape");
    assert.equal(RP.operationDenied("staff", "completeOrder", [good, sale], []), "sellerLink");
    assert.equal(RP.operationDenied("staff", "completeOrder", [good, sale], ["S-2"]), "sellerBinding");
    assert.equal(RP.operationDenied("staff", "completeOrder", [good, null], own), "invalid-write", "junk is refused, not skipped");
    for (const role of ["owner", "admin", "manager"]) assert.equal(RP.operationDenied(role, "completeOrder", [], []), null, role);
});

test("RB-11 operationDenied createOrder for a bound role: its order create must be sold by the caller; an order op in any OTHER type is 'orderOp' (reachable only if a type capability is ever granted to a bound role)", () => {
    const own = ["S-1"];
    const mint = { kind: "mint", counter: "order", bind: "o" };
    assert.equal(RP.operationDenied("staff", "createOrder", [mint, cre(ord("S-1", "pending"))], own), null);
    assert.equal(RP.operationDenied("staff", "createOrder", [mint, cre(ord("S-2", "pending"))], own), "sellerBinding");
    assert.equal(RP.operationDenied("staff", "createOrder", [mint, cre(ord("S-1", "completed"))], own), "completedOrder");
    assert.equal(RP.operationDenied("staff", "createOrder", [mint], own), null);
    const row = { kind: "mutation", entity: "transaction", entityId: "T1", action: "create", before: null, after: { kind: "sale", staffId: "S-1", orderId: "O1" } };
    assert.equal(RP.operationDenied("staff", "createOrder", [mint, cre(ord("S-1", "pending")), row], own), "transactionShape", "no sale row rides on a create");
    // a synthetic type with no capability: only a type unknown to the table reaches the order-op rule for a bound role
    assert.equal(RP.operationDenied("staff", "somethingElse", [cre(ord("S-1", "pending"))], own), "orderOp");
    assert.equal(RP.operationDenied("manager", "somethingElse", [cre(ord("S-9", "completed"))], []), null);
});

test("RB-12 delta entities: only inventory and stock_batch, for every role including an unknown one; a mutation is not a delta", () => {
    assert.deepEqual(RP.DELTA_ENTITIES.slice(), ["inventory", "stock_batch"]);
    for (const role of ROLES.concat(BAD_ROLES)) {
        for (const entity of ["order", "transaction", "staff", "supplier", "removed_staff", "x", "", undefined, null, 5, "__proto__"])
            assert.equal(RP.writeDenied(role, { kind: "delta", entity: entity, deltas: { stock: -1 } }), "deltaEntity", String(role) + " " + String(entity));
    }
    for (const role of ROLES) for (const entity of ["inventory", "stock_batch"]) assert.equal(RP.writeDenied(role, { kind: "delta", entity: entity, deltas: { [RP.DELTA_FIELDS[entity]]: -1 } }, { inCompletion: true }), null);
});

test("RB-13 every reason the new rules answer with is listed in RB_REASONS (the log never carries a made-up name); the list has no spare names", () => {
    assert.equal(Object.isFrozen(RP.RB_REASONS), true);
    const seen = new Set();
    const own = ["S-1"];
    const stat = ["pending", "completed"], who = ["S-1", "S-2", undefined];
    for (const via of ["mutation", "createOrder", "completeOrder"]) for (const ids of [own, [], ["a", "b"]]) for (const action of ["create", "update", "delete"])
        for (const bs of who) for (const as of who) for (const bst of stat) for (const ast of stat) for (const hasB of [true, false]) for (const hasA of [true, false]) {
            const r = RP.orderWriteDenied("staff", ids, { kind: "mutation", entity: "order", action: action, before: hasB ? ord(bs, bst) : null, after: hasA ? ord(as, ast) : null }, via);
            if (r) seen.add(r);
        }
    for (const k of ["sale", "return", undefined]) for (const sid of ["S-1", "S-2"]) for (const action of ["create", "update"]) for (const ids of [own, []]) {
        const r = RP.transactionWriteDenied("staff", ids, { entity: "transaction", action: action, before: null, after: { kind: k, staffId: sid, orderId: "O1" } }, "completeOrder", "O2");
        if (r) seen.add(r);
    }
    seen.add(RP.writeDenied("manager", { kind: "delta", entity: "order", deltas: {} }));
    seen.add(RP.writeDenied("manager", { kind: "delta", entity: "inventory", deltas: { price: -1 } }));
    seen.add(RP.writeDenied("staff", { kind: "mutation", entity: "stock_batch", action: "update", after: { qtyRemaining: [9] } }));
    seen.add(RP.orderWriteDenied("staff", own, { entity: "order", action: "update", before: Object.assign(ord("S-1", "pending"), { orderId: "A" }), after: Object.assign(ord("S-1", "pending"), { orderId: "B" }) }, "mutation"));
    seen.add(RP.operationDenied("staff", "completeOrder", [], own));
    seen.add(RP.writeDenied("staff", { kind: "delta", entity: "inventory", deltas: { stock: -1 } }));
    seen.add(RP.batchDenied("owner", "staff", [{ before: {}, after: { appUid: "u1" } }]));
    for (const name of seen) assert.ok(RP.RB_REASONS.includes(name), name);
    for (const name of RP.RB_REASONS) assert.ok(seen.has(name), name + " is reachable");
});

// An oracle written from the rules in the design, sharing no code with the module.
function oracle(role, own, item, via) {
    const bound = role === "staff" || !ROLES.includes(role), guarded = bound;
    if (!bound) return null;
    if (item.action === "delete") return null;
    if (!item.after) return "orderAfter";
    if (via === "completeOrder" && item.action !== "update") return "completedOrder";
    if (!(Array.isArray(own) && own.length === 1 && typeof own[0] === "string" && own[0] !== "")) return "sellerLink";
    const me = own[0];
    if (item.action === "create") return via !== "createOrder" ? "orderOp" : item.after.staffId !== me ? "sellerBinding" : item.after.status === "completed" ? "completedOrder" : null;
    if (!item.before) return "orderBefore";
    if (item.before.staffId !== me || item.after.staffId !== item.before.staffId) return "sellerBinding";
    if (item.before.status === "completed") return "completedOrder";
    return (item.after.status === "completed") !== (via === "completeOrder") ? "completedOrder" : null;
}

test("RB-14 monkey: 40000 seeded random order writes agree with an independent oracle and never throw", () => {
    let seed = 1209;
    const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296;
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const roles = ROLES.concat(["", "Staff", null, undefined]);
    const ids = [["S-1"], [], ["S-1", "S-2"], [""], null, undefined, "S-1"];
    const sellers = ["S-1", "S-2", "", null, 5, undefined], status = ["pending", "completed", "x", undefined];
    let allowed = 0, refused = 0;
    for (let n = 0; n < 40000; ++n) {
        const doc = () => (rnd() < 0.1 ? pick([null, undefined, 5, "x", [], {}]) : ord(pick(sellers), pick(status)));
        const item = { kind: "mutation", entity: "order", action: pick(["create", "update", "delete", undefined, "nope"]), before: doc(), after: doc() };
        const role = pick(roles), via = pick(["mutation", "createOrder", "completeOrder"]), idl = pick(ids);
        const asObj = (d) => (d !== null && typeof d === "object" && !Array.isArray(d) ? d : null);
        const norm = Object.assign({}, item, { before: asObj(item.before), after: asObj(item.after) });
        if (item.action !== "create" && item.action !== "update" && item.action !== "delete") {
            // an action the validators never let through: only require that it does not throw
            RP.orderWriteDenied(role, idl, item, via);
            continue;
        }
        const got = RP.orderWriteDenied(role, idl, item, via);
        assert.equal(got, oracle(role, idl, norm, via), JSON.stringify([role, idl, via, item]));
        if (got) refused++; else allowed++;
    }
    assert.ok(allowed > 500 && refused > 5000, allowed + " / " + refused);
});
