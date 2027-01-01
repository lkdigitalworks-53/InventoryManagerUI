"use strict";

const { VALUE_KINDS } = require("./movementLogic");   // the six removal kinds (loss .. gift)
const StaffLinkRule = require("./staffLinkRule");

// THE server role table, and the rules that turn a request into "which capability does this write need".
//
// TABLE is a copy of qml/helper/RolePolicy.js (the phone's table); functions/test/serverRolePolicy.test.js fails if the
// two ever differ (same pattern as REGISTER_ROLES). Change them together, with docs/ROLE-ACCESS.md (Skill 197, 208).
// Before RA2a the gateway held its own role literals (isOwnerOrAdmin, canAdjustOrders, canManagePhotos): three places that
// could drift from the phone's table. They now all ask `can()`.
//
// Client-side the table only decides what the UI offers. THIS file is what stops a modified client: every endpoint that
// carries a write calls writeDenied / operationDenied / batchDenied after validation and before any write, and answers
// 403 `role-not-allowed` with zero writes.
//
// Fail closed: an unknown role, an unknown capability or a non-string is false (a role from a member doc is validated
// by deriveContext, but this module must not depend on that).
//
// RA2b-1 adds the two rules that need more than the role: SELLER BINDING (a role without `reassignSeller` may write only orders
// sold by its own linked staff profile, and only sale rows with that profile) and the COMPLETED-ORDER GUARD (a role without
// `adjustOrders` never changes a completed order, and completes one only inside a completeOrder operation). Both are keyed by
// the table, not by the word \"staff\", so moving a capability later moves the rule with it. The caller supplies the profile ids
// (`ownStaffIds`, read from the staff docs by `appUid`); this module stays pure.
//
// RA2b-2: a role that cannot raise stock (today: staff) writes `inventory` and `stock_batch` only inside a completeOrder
// operation, whose contents lib/completionCheck.js then judges; supplier writes need a capability.
//
// RA2c: which login sits on which profile is lib/staffLinkRule.js's business, checked inside the write's transaction.

const ROLES = Object.freeze(["owner", "admin", "manager", "staff"]);

const OWNER_ADMIN = Object.freeze(["owner", "admin"]);
const NOT_STAFF = Object.freeze(["owner", "admin", "manager"]);

const TABLE = Object.freeze({
    manageInventory: OWNER_ADMIN,   // add / edit / delete a product
    restock: NOT_STAFF,             // restock a product (owner ruling 2026-11-30: managers receive stock)
    deleteOrders: NOT_STAFF,
    adjustOrders: NOT_STAFF,        // adjust an order, reopen a completed one
    approveAll: NOT_STAFF,
    reassignSeller: NOT_STAFF,
    approvePending: ROLES,          // staff too, scoped to their own orders by the page (RA2b moves that to the server)
    viewSales: NOT_STAFF,
    viewStaff: NOT_STAFF,
    manageStaff: OWNER_ADMIN,       // add / edit / delete staff
    inviteMembers: OWNER_ADMIN,
    viewFinancials: NOT_STAFF,
    viewSuppliers: NOT_STAFF,
    viewAllSales: NOT_STAFF,
    openProductDetail: NOT_STAFF,
    viewRegister: NOT_STAFF,        // the stock register (REGISTER_ROLES, isLedgerReader in the rules)
    importExport: NOT_STAFF         // spreadsheet import and export of any data (owner decision 2026-11-30)
});

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function can(role, capability) {
    if (typeof role !== "string" || typeof capability !== "string") return false;
    if (!has(TABLE, capability)) return false;
    return TABLE[capability].indexOf(role) >= 0;
}

function capabilities() {
    return Object.keys(TABLE);
}

// A write that puts stock on the shelf (a positive change to an inventory or batch number) is what a return, a reopened
// order, a deleted completed order and a restock all do, and what a sale never does. So it belongs to whoever may do any
// of those four things. Today that is owner, admin, manager; written as "any of" so that moving one capability later cannot
// silently lock a flow out or let staff in through the other three.
function canRaiseStock(role) {
    return can(role, "restock") || can(role, "adjustOrders") || can(role, "deleteOrders");
}

// An operation type that is, as a whole, one capability. completeOrder and createOrder are not here: staff run both (RA2b
// will bind them to the staff member's own orders).
const OP_TYPE_CAPABILITY = Object.freeze({
    addProduct: "manageInventory",
    restock: "restock",
    adjustOrder: "adjustOrders",
    reopenOrder: "adjustOrders",
    removeStock: "manageInventory",
    staffLink: "manageStaff"
});

// A quantity as the stored number: a number, or a non-empty numeric string; anything else is NaN (no value is being written).
function num(v) {
    if (typeof v === "number") return v;
    if (typeof v === "string" && v.trim() !== "") return Number(v);
    return NaN;
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// The capability one entity write needs, or null when RA2a puts no role rule on it.
// RA2b-1 (owner decision 2026-12-09, Q-RA2-1): the import batch endpoint gets NO exemption any more. Importing products is a
// product write like any other, so inventory create/update/delete needs `manageInventory` (owner, admin) there too; a manager
// exports products but does not import them.
function mutationCapability(entity, action) {
    if (entity === "staff" || entity === "removed_staff") return "manageStaff";
    if (entity === "inventory") return "manageInventory";
    if (entity === "order" && action === "delete") return "deleteOrders";
    // RA2b-2: the screens' own rule. A restock (manager and up) may name a new supplier; renaming lives in Edit Product.
    if (entity === "supplier") return action === "create" ? "restock" : "manageInventory";
    return null;
}

// Does this validated write raise stock? `item` is a validated op / request: { kind, entity, action, before, after, deltas }.
function raisesStock(item) {
    if (!isObject(item)) return false;
    if (item.entity !== "inventory" && item.entity !== "stock_batch") return false;
    if (item.kind === "delta") {
        const d = item.deltas;
        if (!d || typeof d !== "object") return false;
        const clamps = isObject(item.clamps) ? item.clamps : {};
        // The engine lifts a result below a clamp up to it, so a clamp above zero raises stock even on a negative delta.
        // Zero is the only clamp the phone sends.
        for (const field of Object.keys(d)) if (d[field] > 0 || clamps[field] > 0) return true;
        return false;
    }
    if (item.kind === "mutation" && item.entity === "stock_batch" && item.action !== "delete") {
        const after = isObject(item.after) ? num(item.after.qtyRemaining) : NaN;
        const was = isObject(item.before) ? num(item.before.qtyRemaining) : 0;
        return after > (Number.isFinite(was) ? was : 0);
    }
    return false;
}

// RA2b-1. The only entity and field pairs a numeric delta may name. The phone sends a delta for stock and batch quantities and
// nothing else; any other "delta" is a write with no caller (KNOWN-ISSUES 260, 300) and would skip the product gate (a delta on
// `price`) or turn a text field into "name-1", so it is refused for EVERY role.
const DELTA_FIELDS = Object.freeze({ inventory: "stock", stock_batch: "qtyRemaining" });
const DELTA_ENTITIES = Object.freeze(Object.keys(DELTA_FIELDS));

// The reasons (besides a capability name, "raiseStock" and "invalid-write") the RA2b-1 rules can answer with. They only reach the
// log: the client always sees "role-not-allowed".
const RB_REASONS = Object.freeze(["deltaEntity", "deltaField", "quantityShape", "orderId", "sellerLink", "sellerBinding", "completedOrder", "orderOp", "orderAfter", "orderBefore", "transactionShape", "stockOutsideSale", "staffLink"]);

// Roles bound to their own orders (no `reassignSeller`) and roles kept off completed orders (no `adjustOrders`). An unknown role
// has neither capability, so both apply: fail closed.
const needsSellerBinding = (role) => !can(role, "reassignSeller");
const needsCompletedGuard = (role) => !can(role, "adjustOrders");

// Does this request need the caller's staff profile id(s)? Only a bound role, only when an order or a sale row is written.
function sellerLookupNeeded(role, entities) {
    if (!needsSellerBinding(role)) return false;
    const list = Array.isArray(entities) ? entities : [];
    return list.indexOf("order") >= 0 || list.indexOf("transaction") >= 0;
}

// The one profile a bound login sits on: exactly one id or null. Zero (no profile, the unlinked login the phone already refuses)
// and two or more (one login on two profiles, which the phone's link rule forbids but a console edit can make) are both null:
// "whose order is mine" has no answer, so every order write is refused rather than guessed.
function ownSellerId(ownStaffIds) {
    if (!Array.isArray(ownStaffIds) || ownStaffIds.length !== 1) return null;
    const id = ownStaffIds[0];
    return typeof id === "string" && id !== "" ? id : null;
}

const isOwn = (value, own) => typeof value === "string" && value !== "" && value === own;

// One order write, for a role the rules above apply to. `via` says where the write sits: "createOrder" or "completeOrder" (inside
// that operation) or "mutation" (anything else). A bound role creates an order ONLY inside createOrder, which mints the id on the
// server (a create through recordMutation could squat on ids the counter will hand out), and completes one ONLY inside
// completeOrder. The phone sends nothing else. Delete is decided by `deleteOrders`, not here. Returns the reason or null.
function orderWriteDenied(role, ownStaffIds, item, via) {
    const bound = needsSellerBinding(role);
    const guarded = needsCompletedGuard(role);
    if (!bound && !guarded) return null;
    if (!isObject(item) || item.entity !== "order") return null;
    if (item.action === "delete") return null;
    const before = isObject(item.before) ? item.before : null;
    const after = isObject(item.after) ? item.after : null;
    if (!after) return "orderAfter";
    if (guarded && via === "completeOrder" && item.action !== "update") return "completedOrder";   // a completion only ever updates
    let own = null;
    if (bound) {
        own = ownSellerId(ownStaffIds);
        if (own === null) return "sellerLink";
    }
    if (item.action === "create") {
        if (bound && via !== "createOrder") return "orderOp";
        if (bound && !isOwn(after.staffId, own)) return "sellerBinding";
        if (guarded && after.status === "completed") return "completedOrder";   // a create straight into completed books no stock
        return null;
    }
    if (!before) return "orderBefore";
    // The doc path is fixed but `orderId` inside it is what every screen keys on: a changed one shadows another order.
    if (before.orderId !== undefined && after.orderId !== before.orderId) return "orderId";
    if (bound && (!isOwn(before.staffId, own) || after.staffId !== before.staffId)) return "sellerBinding";
    if (guarded) {
        if (before.status === "completed") return "completedOrder";
        const completing = after.status === "completed";
        if (completing !== (via === "completeOrder")) return "completedOrder";
    }
    return null;
}

// A sale row, for a bound role: ONLY inside a completeOrder operation (via "completeOrder"), create only, kind "sale", sold by the
// caller's own profile, for the order that operation completes. The phone writes a sale row no other way for such a role; anywhere
// else it would be a forged ledger row with no order behind it (KNOWN-ISSUES 254, 255).
function transactionWriteDenied(role, ownStaffIds, item, via, orderId) {
    if (!needsSellerBinding(role)) return null;
    if (!isObject(item) || item.entity !== "transaction") return null;
    const own = ownSellerId(ownStaffIds);
    if (own === null) return "sellerLink";
    if (via !== "completeOrder") return "transactionShape";
    if (item.action !== "create" || (item.before !== null && item.before !== undefined)) return "transactionShape";
    const after = isObject(item.after) ? item.after : null;
    if (!after || after.kind !== "sale") return "transactionShape";
    if (!isOwn(after.staffId, own)) return "sellerBinding";
    if (after.orderId !== orderId) return "transactionShape";
    return null;
}

// P1 S2e-2a D8: recording goods as lost, stolen, destroyed, written off, given away or sampled writes their value off for
// good, so it needs the right to edit a product, on EVERY door (recordDelta and any operation type).
function recordsRemoval(item) {
    return Array.isArray(item.movements) && item.movements.some((m) => isObject(m) && VALUE_KINDS.indexOf(m.kind) >= 0);
}

// null when `role` may make this write, else the name of the missing capability (for the log; the client only sees 403).
// Items without a `kind` are mutations (the batch and the single endpoint do not carry one).
// opts.opType: the operation the item belongs to. adjustOrder is exempt from the removal rule (P1 S2e-2a D8): its one such
// kind is the damaged-return write_off, paired with a sales_return (checkAdjustOrder), gated by adjustOrders.
function writeDenied(role, item, opts) {
    if (!isObject(item)) return "invalid-write";
    const kind = item.kind === "delta" ? "delta" : "mutation";
    if (kind === "delta") {
        if (!has(DELTA_FIELDS, item.entity)) return "deltaEntity";
        if (isObject(item.deltas) && Object.keys(item.deltas).some((f) => f !== DELTA_FIELDS[item.entity])) return "deltaField";
    }
    // `true` or `[1000]` is no number to raisesStock but still counts as one in the app's arithmetic.
    if (kind === "mutation" && item.entity === "stock_batch" && isObject(item.after)) {
        const q = item.after.qtyRemaining;
        if (typeof q === "boolean" || (q !== null && typeof q === "object")) return "quantityShape";
    }
    if (kind === "mutation") {
        const cap = mutationCapability(item.entity, item.action);
        if (cap && !can(role, cap)) return cap;
        // opts.noSeller: the caller (operationDenied) judges order and sale ops itself, knowing the operation type.
        if (!(opts && opts.noSeller)) {
            const ownIds = opts && opts.ownStaffIds;
            const orderDenied = orderWriteDenied(role, ownIds, item, "mutation");
            if (orderDenied) return orderDenied;
            const txDenied = transactionWriteDenied(role, ownIds, item, "mutation");
            if (txDenied) return txDenied;
        }
    }
    if (raisesStock(Object.assign({}, item, { kind: kind })) && !canRaiseStock(role)) return "raiseStock";
    if (!(opts && opts.opType === "adjustOrder") && recordsRemoval(item) && !can(role, "manageInventory")) return "manageInventory";
    // RA2b-2 (261, 256): such a role touches stock only as part of a sale.
    if (has(DELTA_FIELDS, item.entity) && !canRaiseStock(role) && !(opts && opts.inCompletion)) return "stockOutsideSale";
    return null;
}

// recordOperation: the operation type's own capability first, then every op in it. `mint` ops carry no entity write.
// RA2b-1: for a bound role the order and sale ops are judged by what the operation is. createOrder: its order create must be sold
// by the caller. completeOrder: exactly ONE order op, an update of the caller's own not-yet-completed order to completed, and only
// sale rows of that order sold by the caller. No other operation type may carry an order or a sale row for such a role.
function operationDenied(role, opType, ops, ownStaffIds) {
    if (has(OP_TYPE_CAPABILITY, opType)) {
        const cap = OP_TYPE_CAPABILITY[opType];
        if (!can(role, cap)) return cap;
    }
    const list = Array.isArray(ops) ? ops : [];
    const gated = needsSellerBinding(role) || needsCompletedGuard(role);
    const orderOps = gated ? list.filter((op) => isObject(op) && op.entity === "order") : [];
    if (orderOps.length > 0 && opType !== "createOrder" && opType !== "completeOrder") return "orderOp";
    if (gated && opType === "completeOrder" && orderOps.length !== 1) return "orderOp";
    const via = opType === "completeOrder" || opType === "createOrder" ? opType : "mutation";
    for (const op of list) {
        if (isObject(op) && op.kind === "mint") continue;
        const denied = writeDenied(role, op, { noSeller: true, opType: opType, inCompletion: opType === "completeOrder" });   // a non-object entry is "invalid-write": validated ops are objects, so junk is refused, not skipped
        if (denied) return denied;
        if (!isObject(op) || op.kind === "delta") continue;
        const orderDenied = orderWriteDenied(role, ownStaffIds, op, via);
        if (orderDenied) return orderDenied;
        const txDenied = transactionWriteDenied(role, ownStaffIds, op, via, orderOps.length === 1 ? orderOps[0].entityId : undefined);
        if (txDenied) return txDenied;
    }
    return null;
}

// recordMutationsBatch is the spreadsheet import (ImportPreviewDialog is its only caller): the whole endpoint is the
// importExport capability, then each item as a mutation.
function batchDenied(role, entity, items) {
    if (!can(role, "importExport")) return "importExport";
    const list = Array.isArray(items) ? items : [];
    for (const it of list) {
        // RA2c: an import never puts a login on a staff profile (the batch path has no one-login-one-profile check, and no caller).
        if (entity === "staff" && isObject(it) && StaffLinkRule.takesLogin(it.before, it.after)) return "staffLink";
        const denied = isObject(it)
            ? writeDenied(role, Object.assign({}, it, { kind: "mutation", entity: entity }))
            : "invalid-write";
        if (denied) return denied;
    }
    return null;
}

module.exports = {
    ROLES, TABLE, OP_TYPE_CAPABILITY,
    DELTA_ENTITIES, DELTA_FIELDS, RB_REASONS,
    can, capabilities, canRaiseStock, mutationCapability, raisesStock,
    needsSellerBinding, needsCompletedGuard, sellerLookupNeeded, ownSellerId, orderWriteDenied, transactionWriteDenied,
    writeDenied, operationDenied, batchDenied
};
