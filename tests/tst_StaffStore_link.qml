import QtQuick
import QtTest
import "../qml/model"
import "../qml/components"

// StaffStore.linkAppUid (RA1b): the guarded writer behind "Link to profile" and the staff invite. Real store, real outbox.
// NOT RUN IN THIS SANDBOX: no Qt toolchain here, CI runs it.
TestCase {
    name: "StaffStore_link"

    function init() {
        StaffStore.staff = []
        StaffStore.hasMore = false
        OutboxStore.clear()
    }

    function _member(overrides) {
        return Object.assign({ staffId: "S-1", name: "Alex", email: "alex@example.com", phone: "", role: "staff",
                 department: "Sales", joinDate: "2026-01-01", status: "active", salary: 0 }, overrides || {})
    }

    function _staffWrites() {
        return OutboxStore.items.filter(function(i) { return i.entity === "staff" })
    }

    function test_a_free_pair_is_linked_and_queued_once() {
        StaffStore.staff = [_member()]
        const r = StaffStore.linkAppUid("S-1", "uid-1")
        compare(r.ok, true)
        compare(StaffStore.staff[0].appUid, "uid-1")
        compare(StaffStore.findByAppUid("uid-1"), "S-1")
        compare(_staffWrites().length, 1)
    }

    function test_a_profile_that_has_a_login_is_not_overwritten() {
        StaffStore.staff = [_member({ appUid: "uid-1" })]
        const r = StaffStore.linkAppUid("S-1", "uid-2")
        compare(r.reason, "profile-taken")
        compare(StaffStore.staff[0].appUid, "uid-1")
        compare(_staffWrites().length, 0)
    }

    function test_a_login_already_on_another_profile_is_refused() {
        StaffStore.staff = [_member({ appUid: "uid-1" }), _member({ staffId: "S-2", name: "Bea" })]
        const r = StaffStore.linkAppUid("S-2", "uid-1")
        compare(r.reason, "uid-taken")
        verify(StaffStore.staff[1].appUid === undefined || StaffStore.staff[1].appUid === "")
        compare(_staffWrites().length, 0)
    }

    function test_the_same_pair_again_writes_nothing() {
        StaffStore.staff = [_member({ appUid: "uid-1" })]
        const r = StaffStore.linkAppUid("S-1", "uid-1")
        compare(r.already, true)
        compare(_staffWrites().length, 0)
    }

    function test_an_unknown_profile_writes_nothing() {
        StaffStore.staff = [_member()]
        compare(StaffStore.linkAppUid("S-404", "uid-1").reason, "no-profile")
        compare(_staffWrites().length, 0)
    }

    function test_a_roster_still_loading_refuses_and_writes_nothing() {
        StaffStore.staff = [_member()]
        StaffStore.hasMore = true
        compare(StaffStore.linkAppUid("S-1", "uid-1").reason, "roster-incomplete")
        verify(!StaffStore.staff[0].appUid)
        compare(_staffWrites().length, 0)
    }

    function test_linking_makes_the_staff_login_own_orders_instead_of_none() {
        StaffStore.staff = [_member()]
        compare(StaffStore.findByAppUid("uid-1"), "")
        StaffStore.linkAppUid("S-1", "uid-1")
        compare(StaffStore.findByAppUid("uid-1"), "S-1")
    }
}
