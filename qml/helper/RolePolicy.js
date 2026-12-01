.pragma library

// THE role table: one capability -> the roles that have it. No QML/singleton deps, so it is unit-testable.
// AuthStore's can* flags and DataModel's gates read it (neither may hold a role literal of its own); the parity test
// functions/test/rolePolicy.test.js pins that, and pins this table against the server (isOwnerOrAdmin,
// canManagePhotos, REGISTER_ROLES) and firestore.rules (isLedgerReader). Change them together (Skill 197).
// Client-side this only decides what the UI offers and refuses early; the boundary is the server (RA2).
// Matrix for humans: docs/ROLE-ACCESS.md. Fail closed: an unknown role, an unknown capability or a non-string is false.

var ROLES = ["owner", "admin", "manager", "staff"]

var OWNER_ADMIN = ["owner", "admin"]
var NOT_STAFF = ["owner", "admin", "manager"]

var TABLE = {
    manageInventory: OWNER_ADMIN,   // add / edit / delete a product
    restock: NOT_STAFF,             // restock a product (owner ruling 2026-11-30: managers receive stock)
    deleteOrders: NOT_STAFF,
    adjustOrders: NOT_STAFF,        // adjust an order, reopen a completed one
    approveAll: NOT_STAFF,          // bulk approve every pending order
    reassignSeller: NOT_STAFF,      // change who an order is sold by (New Order and order detail "Sold by" pickers)
    approvePending: ROLES,          // staff too, scoped to their own orders by the page
    viewSales: NOT_STAFF,
    viewStaff: NOT_STAFF,
    manageStaff: OWNER_ADMIN,       // add / edit / delete staff
    inviteMembers: OWNER_ADMIN,
    viewFinancials: NOT_STAFF,      // value, purchased, revenue, profit, cost
    viewSuppliers: NOT_STAFF,
    viewAllSales: NOT_STAFF,        // staff see their own sales only
    openProductDetail: NOT_STAFF,
    viewRegister: NOT_STAFF,        // the stock register (ledger)
    importExport: NOT_STAFF         // spreadsheet import and export of any data (owner decision 2026-11-30)
}

function can(role, capability) {
    if (typeof role !== "string" || typeof capability !== "string") return false
    if (!Object.prototype.hasOwnProperty.call(TABLE, capability)) return false
    return TABLE[capability].indexOf(role) >= 0
}

// The capability names, for tests and for a UI that must list them.
function capabilities() {
    return Object.keys(TABLE)
}
