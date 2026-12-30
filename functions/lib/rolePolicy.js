"use strict";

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
// What RA2a does NOT decide (RA2b, see the design): whose order a staff token may touch (seller binding), who may change a
// completed order (KNOWN-ISSUES 183), supplier and transaction write shapes, the `appUid` stamp on a staff doc.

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
    reopenOrder: "adjustOrders"
});

// A quantity as the stored number: a number, or a non-empty numeric string; anything else is NaN (no value is being written).
function num(v) {
    if (typeof v === "number") return v;
    if (typeof v === "string" && v.trim() !== "") return Number(v);
    return NaN;
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// The capability one entity write needs, or null when RA2a puts no role rule on it.
// `bulk` = the import batch endpoint: a manager's products import may still add and update products (owner call, KNOWN-ISSUES
// 188), so inventory create/update is left to `importExport` there; deleting a product (the photo cascade) never is.
function mutationCapability(entity, action, bulk) {
    if (entity === "staff" || entity === "removed_staff") return "manageStaff";
    if (entity === "inventory") {
        if (bulk && action !== "delete") return null;
        return "manageInventory";
    }
    if (entity === "order" && action === "delete") return "deleteOrders";
    return null;
}

// Does this validated write raise stock? `item` is a validated op / request: { kind, entity, action, before, after, deltas }.
function raisesStock(item) {
    if (!isObject(item)) return false;
    if (item.entity !== "inventory" && item.entity !== "stock_batch") return false;
    if (item.kind === "delta") {
        const d = item.deltas;
        if (!d || typeof d !== "object") return false;
        for (const field of Object.keys(d)) if (d[field] > 0) return true;
        return false;
    }
    if (item.kind === "mutation" && item.entity === "stock_batch" && item.action !== "delete") {
        const after = isObject(item.after) ? num(item.after.qtyRemaining) : NaN;
        const was = isObject(item.before) ? num(item.before.qtyRemaining) : 0;
        return after > (Number.isFinite(was) ? was : 0);
    }
    return false;
}

// null when `role` may make this write, else the name of the missing capability (for the log; the client only sees 403).
// opts.bulk: the item arrived through recordMutationsBatch. Items without a `kind` are mutations (the batch and the single
// endpoint do not carry one).
function writeDenied(role, item, opts) {
    if (!isObject(item)) return "invalid-write";
    const kind = item.kind === "delta" ? "delta" : "mutation";
    if (kind === "mutation") {
        const cap = mutationCapability(item.entity, item.action, !!(opts && opts.bulk));
        if (cap && !can(role, cap)) return cap;
    }
    if (raisesStock(Object.assign({}, item, { kind: kind })) && !canRaiseStock(role)) return "raiseStock";
    return null;
}

// recordOperation: the operation type's own capability first, then every op in it. `mint` ops carry no entity write.
function operationDenied(role, opType, ops) {
    if (has(OP_TYPE_CAPABILITY, opType)) {
        const cap = OP_TYPE_CAPABILITY[opType];
        if (!can(role, cap)) return cap;
    }
    const list = Array.isArray(ops) ? ops : [];
    for (const op of list) {
        if (isObject(op) && op.kind === "mint") continue;
        const denied = writeDenied(role, op);   // a non-object entry is "invalid-write": validated ops are objects, so junk is refused, not skipped
        if (denied) return denied;
    }
    return null;
}

// recordMutationsBatch is the spreadsheet import (ImportPreviewDialog is its only caller): the whole endpoint is the
// importExport capability, then each item as a bulk write.
function batchDenied(role, entity, items) {
    if (!can(role, "importExport")) return "importExport";
    const list = Array.isArray(items) ? items : [];
    for (const it of list) {
        const denied = isObject(it)
            ? writeDenied(role, Object.assign({}, it, { kind: "mutation", entity: entity }), { bulk: true })
            : "invalid-write";
        if (denied) return denied;
    }
    return null;
}

module.exports = {
    ROLES, TABLE, OP_TYPE_CAPABILITY,
    can, capabilities, canRaiseStock, mutationCapability, raisesStock,
    writeDenied, operationDenied, batchDenied
};
