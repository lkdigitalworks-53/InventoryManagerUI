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

    // ── RA1b-2: unlinkAppUid ──
    function test_unlink_removes_the_field_and_queues_one_write() {
        StaffStore.staff = [_member({ appUid: "uid-1" })]
        const r = StaffStore.unlinkAppUid("S-1", "uid-1")
        compare(r.ok, true)
        verify(!StaffStore.staff[0].appUid)
        compare("appUid" in StaffStore.staff[0], false)
        compare(StaffStore.findByAppUid("uid-1"), "")
        compare(_staffWrites().length, 1)
    }

    function test_unlink_refuses_a_wrong_login_or_an_unlinked_profile() {
        StaffStore.staff = [_member({ appUid: "uid-1" }), _member({ staffId: "S-2", name: "Bea" })]
        compare(StaffStore.unlinkAppUid("S-1", "uid-9").reason, "not-linked")
        compare(StaffStore.unlinkAppUid("S-2", "uid-1").reason, "not-linked")
        compare(StaffStore.unlinkAppUid("S-404", "uid-1").reason, "no-profile")
        compare(StaffStore.staff[0].appUid, "uid-1")
        compare(_staffWrites().length, 0)
    }

    function test_unlink_then_link_to_another_profile_moves_the_login() {
        StaffStore.staff = [_member({ appUid: "uid-1" }), _member({ staffId: "S-2", name: "Bea" })]
        compare(StaffStore.unlinkAppUid("S-1", "uid-1").ok, true)
        compare(StaffStore.linkAppUid("S-2", "uid-1").ok, true)
        compare(StaffStore.findByAppUid("uid-1"), "S-2")
        compare(_staffWrites().length, 2)
    }

    function test_unlink_works_while_the_list_is_loading() {
        StaffStore.staff = [_member({ appUid: "uid-1" })]
        StaffStore.hasMore = true
        compare(StaffStore.unlinkAppUid("S-1", "uid-1").ok, true)
    }

    // ── RA2c: atomic Change, server-stamped link ──
    function test_relink_queues_one_staffLink_operation_for_both_profiles() {
        StaffStore.staff = [_member({ appUid: "uid-1" }), _member({ staffId: "S-2", name: "Bea" })]
        const r = StaffStore.relinkAppUid("uid-1", "S-2")
        compare(r.ok, true)
        compare(StaffStore.findByAppUid("uid-1"), "S-2")
        compare("appUid" in StaffStore.staff[0], false)
        compare(OutboxStore.items.length, 1)
        compare(OutboxStore.items[0].opType, "staffLink")
        compare(OutboxStore.items[0].ops.length, 2)
        compare(OutboxStore.items[0].ops[0].before.appUid, "uid-1")
        compare(OutboxStore.items[0].ops[1].after.appUid, "uid-1")
        verify(OutboxStore.hasPendingForEntity("staff", "S-1") && OutboxStore.hasPendingForEntity("staff", "S-2"))
    }

    function test_relink_refusal_or_same_profile_queues_nothing() {
        StaffStore.staff = [_member({ appUid: "uid-1" }), _member({ staffId: "S-2", name: "Bea", appUid: "uid-2" })]
        compare(StaffStore.relinkAppUid("uid-1", "S-2").reason, "profile-taken")
        compare(StaffStore.relinkAppUid("uid-9", "S-2").reason, "not-linked")
        compare(StaffStore.relinkAppUid("uid-1", "S-1").already, true)
        compare(OutboxStore.items.length, 0)
    }

    function test_adopt_sets_the_link_without_a_write() {
        StaffStore.staff = [_member()]
        StaffStore.adoptAppUid("S-404", "uid-1")
        StaffStore.adoptAppUid("S-1", "uid-1")
        compare(StaffStore.findByAppUid("uid-1"), "S-1")
        compare(OutboxStore.items.length, 0)
    }
}
