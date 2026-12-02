.pragma library

// RA1b: the pure rules for tying a login (a member's Firebase uid) to a staff profile (the roster record's `appUid`).
// The link is what makes "my orders" work for a staff login (StaffScope.ownOrders), so a wrong link hands one person
// another person's orders and a missing link leaves an empty app. One link per profile, one profile per login.
// No QML or singleton deps: Node-testable (functions/test/staffLinkPolicy.test.js) and run again in tests/tst_StaffLinkPolicy.qml.

var REASON_NOT_LINKED = "not-linked"
var REASON_NEED_PROFILE = "need-profile"
var REASON_NO_UID = "no-uid"
var REASON_NO_PROFILE = "no-profile"
var REASON_ROSTER_INCOMPLETE = "roster-incomplete"
var REASON_PROFILE_TAKEN = "profile-taken"
var REASON_UID_TAKEN = "uid-taken"

var NEED_PROFILE_NOTICE = "Pick the staff profile this login belongs to. Staff see only their own orders, and that comes from the profile."
var NO_PROFILE_NOTICE = "There is no staff profile without a login. Add the person under Staff first (Add staff member), then link the login."
var ROLE_NEEDS_PROFILE_NOTICE = "Link this login to a staff profile first. Staff see only their own orders, and that comes from the profile."
var MESSAGES = {
    "not-linked": "This login is not linked to a staff profile. Use Link to profile.",
    "no-uid": "This login has no user ID, so it cannot be linked.",
    "no-profile": "That staff profile is no longer in the list. Pick another.",
    "roster-incomplete": "The staff list is still loading. Wait a moment and try again.",
    "profile-taken": "That staff profile is already linked to another login.",
    "uid-taken": "This login is already linked to another staff profile."
}

// Only staff logins are tied to a profile (managers, admins and owners see everything; StaffScope.unlinkedStaff).
function needsProfile(role) {
    return role === "staff"
}

function _linked(p) {
    return !!(p && p.appUid)
}

// The profile a login is linked to, or null. First match, like StaffScope.findByAppUid.
function profileOf(roster, uid) {
    if (!uid || !roster) return null
    for (var i = 0; i < roster.length; ++i)
        if (roster[i] && roster[i].appUid === uid) return roster[i]
    return null
}

// The profiles still free to link, as picker rows { staffId, name, label }, in roster order.
// The label carries the id so two people with the same name stay apart; `name` is the bare name for confirm texts, so no
// caller has to cut it back out of the label (a name that itself contains the separator would be cut wrong).
function choices(roster) {
    var out = []
    if (!roster) return out
    for (var i = 0; i < roster.length; ++i) {
        var p = roster[i]
        if (!p || !p.staffId || _linked(p)) continue
        var name = p.name || p.staffId
        out.push({ staffId: p.staffId, name: name, label: name + "  ·  " + p.staffId })
    }
    return out
}

// What a Team-members row says about a member:
//   "none"     not a staff login, nothing to link
//   "linked"   a profile carries this uid (proof, so true even while the roster is still loading)
//   "unknown"  a staff login whose roster has not fully loaded: not claimed either way
//   "unlinked" a staff login and the whole roster has loaded without finding it
function linkState(member, roster, rosterComplete) {
    if (!member || member.role !== "staff" || !member.uid) return "none"
    if (profileOf(roster, member.uid)) return "linked"
    return rosterComplete === true ? "unlinked" : "unknown"
}

// May this profile take this login? { ok: true } (+ already: true when the pair is already linked, nothing to write)
// or { ok: false, reason, message }. The roster must be complete: a profile on a page not yet loaded could already
// hold this uid, and a link cannot be proven unique against a partial list.
function checkLink(roster, rosterComplete, staffId, uid) {
    if (!uid) return _refuse(REASON_NO_UID)
    var p = null
    if (staffId && roster)
        for (var i = 0; i < roster.length; ++i)
            if (roster[i] && roster[i].staffId === staffId) { p = roster[i]; break }
    if (!p) return _refuse(REASON_NO_PROFILE)
    if (rosterComplete !== true) return _refuse(REASON_ROSTER_INCOMPLETE)
    if (p.appUid === uid) return { ok: true, already: true }
    if (_linked(p)) return _refuse(REASON_PROFILE_TAKEN)
    for (var j = 0; j < roster.length; ++j)
        if (roster[j] && roster[j].appUid === uid) return _refuse(REASON_UID_TAKEN)
    return { ok: true }
}

// What the Team members "Staff profile links" section lists: every staff login (linked or not) and any other member that a
// profile points at (a manager who used to be staff still holds a profile, which only an unlink frees). One row per member:
// { uid, name, role, state: "linked" | "unlinked" | "unknown", staffId, profileName }.
function linkRows(members, roster, rosterComplete) {
    var out = []
    if (!members) return out
    for (var i = 0; i < members.length; ++i) {
        var m = members[i]
        if (!m || !m.uid) continue
        var p = profileOf(roster, m.uid)
        if (!p && m.role !== "staff") continue
        out.push({
            uid: m.uid,
            name: m.displayName || m.email || m.uid,
            role: m.role || "",
            state: p ? "linked" : (rosterComplete === true ? "unlinked" : "unknown"),
            staffId: p ? p.staffId : "",
            profileName: p ? (p.name || p.staffId) : ""
        })
    }
    return out
}

// May this profile let go of this login? Only the profile that really holds it. Needs no complete roster: nothing new is claimed.
function checkUnlink(roster, staffId, uid) {
    if (!uid) return _refuse(REASON_NO_UID)
    var p = null
    if (staffId && roster)
        for (var i = 0; i < roster.length; ++i)
            if (roster[i] && roster[i].staffId === staffId) { p = roster[i]; break }
    if (!p) return _refuse(REASON_NO_PROFILE)
    if (p.appUid !== uid) return _refuse(REASON_NOT_LINKED)
    return { ok: true }
}

// Move a login from the profile that holds it to another: { ok: true, fromStaffId } (+ already: true when it is the same one),
// or a refusal. The target is judged as if the old link were already gone, so a login can move to a free profile but never onto a taken one.
function checkRelink(roster, rosterComplete, uid, staffId) {
    var cur = profileOf(roster, uid)
    if (!uid) return _refuse(REASON_NO_UID)
    if (!cur) return _refuse(REASON_NOT_LINKED)
    if (cur.staffId === staffId) return { ok: true, already: true, fromStaffId: cur.staffId }
    var without = []
    for (var i = 0; i < roster.length; ++i) {
        var r = roster[i]
        if (r && r.staffId === cur.staffId) {
            var c = {}
            for (var k in r) if (k !== "appUid") c[k] = r[k]
            r = c
        }
        without.push(r)
    }
    var res = checkLink(without, rosterComplete, staffId, uid)
    if (!res.ok) return res
    return { ok: true, fromStaffId: cur.staffId }
}

// An invite: a staff login must name its profile (the dialog's picker); every other role needs none ({ ok: true, skip: true }).
// Checked BEFORE the invite is sent, so a refusal never leaves a member with no profile behind it.
function checkInvite(role, roster, rosterComplete, staffId, uid) {
    if (!needsProfile(role)) return { ok: true, skip: true }
    if (!staffId) return { ok: false, reason: REASON_NEED_PROFILE, message: NEED_PROFILE_NOTICE }
    return checkLink(roster, rosterComplete, staffId, uid)
}

function _refuse(reason) {
    return { ok: false, reason: reason, message: MESSAGES[reason] }
}
