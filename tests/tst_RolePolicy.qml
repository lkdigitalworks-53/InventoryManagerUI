import QtQuick
import QtTest
import "../qml/helper/RolePolicy.js" as RP
import "../qml/helper/StaffScope.js" as Scope

// QML twin of functions/test/rolePolicy.test.js (RP-01..RP-12, RP-23..RP-25): the same hand-written matrix run in the
// QML engine. The parity and source-pin cases (RP-13..RP-22, RP-26..27) read repo files and run in Node only.
TestCase {
    name: "RolePolicy"

    readonly property var roles: ["owner", "admin", "manager", "staff"]
    // owner, admin, manager, staff (docs/ROLE-ACCESS.md)
    readonly property var expected: ({
        manageInventory:   [1, 1, 0, 0],
        restock:           [1, 1, 1, 0],
        deleteOrders:      [1, 1, 1, 0],
        adjustOrders:      [1, 1, 1, 0],
        approveAll:        [1, 1, 1, 0],
        reassignSeller:    [1, 1, 1, 0],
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
        importExport:      [1, 1, 1, 0]
    })

    function test_matrix_every_role_and_capability() {
        var caps = Object.keys(expected)
        for (var c = 0; c < caps.length; ++c)
            for (var r = 0; r < roles.length; ++r)
                compare(RP.can(roles[r], caps[c]), expected[caps[c]][r] === 1, roles[r] + " / " + caps[c])
    }
    function test_capability_list_is_exactly_the_approved_set() {
        var got = RP.capabilities().slice().sort()
        var want = Object.keys(expected).sort()
        compare(JSON.stringify(got), JSON.stringify(want))
    }
    function test_manager_restocks_but_does_not_manage_inventory() {
        compare(RP.can("manager", "restock"), true)
        compare(RP.can("manager", "manageInventory"), false)
    }
    function test_owner_has_everything_staff_only_approves_pending() {
        var caps = RP.capabilities()
        var staffCaps = []
        for (var i = 0; i < caps.length; ++i) {
            compare(RP.can("owner", caps[i]), true, caps[i])
            if (RP.can("staff", caps[i])) staffCaps.push(caps[i])
        }
        compare(JSON.stringify(staffCaps), JSON.stringify(["approvePending"]))
    }
    function test_empty_and_unknown_roles_get_nothing() {
        var bad = ["", "Owner", "OWNER", "owner ", "superuser", "constructor", "__proto__"]
        var caps = RP.capabilities()
        for (var b = 0; b < bad.length; ++b)
            for (var c = 0; c < caps.length; ++c)
                compare(RP.can(bad[b], caps[c]), false, bad[b] + " / " + caps[c])
    }
    function test_non_string_inputs_are_false_and_never_throw() {
        var junk = [undefined, null, 0, 1, true, {}, [], ["owner"], NaN]
        for (var j = 0; j < junk.length; ++j) {
            compare(RP.can(junk[j], "restock"), false)
            compare(RP.can("owner", junk[j]), false)
        }
    }
    function test_unknown_capability_names_are_false_even_prototype_names() {
        var names = ["", "nope", "toString", "constructor", "__proto__", "hasOwnProperty", "Restock", "restock "]
        for (var n = 0; n < names.length; ++n)
            for (var r = 0; r < roles.length; ++r)
                compare(RP.can(roles[r], names[n]), false, roles[r] + " / " + names[n])
    }
    function test_monkey_seeded_pairs_agree_with_the_matrix() {
        var seed = 20261130
        function rnd() { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
        var rs = roles.concat(["", "Owner", " staff", "constructor", "__proto__", null, undefined, 7])
        var cs = Object.keys(expected).concat(["", "x", "toString", "__proto__", null, undefined, 3])
        for (var n = 0; n < 5000; ++n) {
            var role = rs[Math.floor(rnd() * rs.length)]
            var cap = cs[Math.floor(rnd() * cs.length)]
            var idx = (typeof role === "string") ? roles.indexOf(role) : -1
            var want = (typeof cap === "string" && expected.hasOwnProperty(cap) && idx >= 0) ? expected[cap][idx] === 1 : false
            compare(RP.can(role, cap), want, JSON.stringify([role, cap]))
        }
    }

    // ---- StaffScope.unlinkedStaff / linkPending (PR #228 review F1) ----
    function test_only_a_staff_login_with_no_profile_and_a_loaded_roster_is_unlinked() {
        compare(Scope.unlinkedStaff("staff", "", true), true)
        compare(Scope.unlinkedStaff("staff", undefined, true), true)
        compare(Scope.unlinkedStaff("staff", null, true), true)
        compare(Scope.unlinkedStaff("staff", "STF-001", true), false)
        var others = ["owner", "admin", "manager", "", "x"]
        for (var i = 0; i < others.length; ++i) {
            compare(Scope.unlinkedStaff(others[i], "", true), false)
            compare(Scope.unlinkedStaff(others[i], "STF-001", true), false)
            compare(Scope.linkPending(others[i], "", false), false)
        }
    }
    function test_roster_still_loading_is_pending_never_unlinked() {
        var states = [false, undefined, null, "true", 1]
        for (var i = 0; i < states.length; ++i) {
            compare(Scope.unlinkedStaff("staff", "", states[i]), false)
            compare(Scope.linkPending("staff", "", states[i]), true)
            compare(Scope.linkPending("staff", "STF-001", states[i]), false)
        }
        compare(Scope.linkPending("staff", "", true), false)
    }
    function test_pending_notice_says_to_retry() {
        verify(Scope.PENDING_NOTICE.indexOf("not loaded yet") >= 0)
        verify(Scope.PENDING_NOTICE.indexOf("try again") >= 0)
    }
    function test_notice_says_what_is_wrong_and_what_to_do() {
        verify(Scope.UNLINKED_NOTICE.indexOf("not linked to a staff profile") >= 0)
        verify(Scope.UNLINKED_NOTICE.indexOf("ask an owner or admin") >= 0)
    }
    function test_unlinked_staff_owns_no_orders() {
        var orders = [ { orderId: "O1", staffId: "STF-001" }, { orderId: "O2", staffId: "" }, { orderId: "O3" } ]
        compare(Scope.ownOrders(orders, "").length, 0)
        compare(Scope.ownOrders(orders, "STF-001").length, 1)
    }
}
