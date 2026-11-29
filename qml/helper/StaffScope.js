.pragma library

// Pure staff-scoping helpers. No QML/singleton deps so they're unit-testable.
// StaffStore.findByAppUid and the page-level own-scoping delegate here.

// Resolve a Firebase Auth uid to its staffId via the roster's appUid field.
// Returns "" when roster is empty/null, uid is empty, or no record matches.
function findByAppUid(roster, uid) {
    if (!uid || !roster) return ""
    for (var i = 0; i < roster.length; ++i)
        if (roster[i].appUid === uid) return roster[i].staffId || ""
    return ""
}

// Keep only orders belonging to staffId. Fail-closed: an empty staffId yields
// an empty list (an unlinked staff sees nothing, never everything).
function ownOrders(orders, staffId) {
    if (!orders || !staffId) return []
    var out = []
    for (var i = 0; i < orders.length; ++i)
        if ((orders[i].staffId || "") === staffId) out.push(orders[i])
    return out
}

// A staff login with no staff profile linked to it (RA-F1). Such a person owns no orders by definition: the Orders list
// is empty and a new order could not be attributed to them, so the app says so instead of showing an empty page.
// Only the staff role is ever "unlinked"; everyone else is not tied to a profile.
var UNLINKED_NOTICE = "Your login is not linked to a staff profile yet, so your orders cannot show. If this stays, ask an owner or admin to link it."

function unlinkedStaff(role, currentStaffId) {
    return role === "staff" && !currentStaffId
}
