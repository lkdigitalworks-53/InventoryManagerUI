import QtQuick
import QtTest
import "../qml/model"

// OB1 + KNOWN-ISSUES 268: merge and drain order on the real OutboxStore singleton. The wider table and the
// monkey are in functions/test/outboxOrdering.test.js (same function bodies, run in Node).
TestCase {
    name: "OutboxStoreOrdering"

    function init() {
        OutboxStore.clear()
        OutboxStore._rand = function() { return 0.5 }
    }
    function cleanupTestCase() { OutboxStore.clear() }

    function _edit(id, action) {
        return OutboxStore.enqueue({ requestId: id, entity: "inventory", entityId: "p1",
                                     action: action || "update", before: {}, after: action === "delete" ? null : { v: id } })
    }
    function _delta(id) {
        return OutboxStore.enqueueDelta({ requestId: id, entity: "inventory", entityId: "p1", deltas: { stock: -1 } })
    }
    function _ids(list) { return list.map(function(i) { return i.requestId }).join(",") }

    function test_an_edit_does_not_merge_across_a_queued_delta() {
        _edit("a"); _delta("m"); _edit("b")
        compare(_ids(OutboxStore.items), "a,m,b")
    }

    function test_a_delta_does_not_merge_across_a_queued_edit() {
        _delta("a"); _edit("m"); _delta("b")
        compare(_ids(OutboxStore.items), "a,m,b")
    }

    function test_a_delete_is_never_merged() {
        _edit("a"); _edit("d", "delete"); _edit("c", "create")
        compare(_ids(OutboxStore.items), "a,d,c")
        compare(OutboxStore.items[0].after.v, "a")
    }

    function test_a_backing_off_write_holds_its_record() {
        _edit("a"); _delta("b")
        OutboxStore.markFailed("a")
        compare(_ids(OutboxStore.dueItems()), "")
        verify(OutboxStore.nextDueInMs() > 1000, "the timer waits for the head, not for what is behind it")
        verify(OutboxStore.retryNow("a"))
        compare(_ids(OutboxStore.dueItems()), "a")
        OutboxStore.markSent("a")
        compare(_ids(OutboxStore.dueItems()), "b")
    }

    function test_an_edit_does_not_merge_into_a_write_that_was_sent_and_failed() {
        OutboxStore.markInFlight(_edit("a"))
        OutboxStore.clearInFlight(OutboxStore.items[0])
        OutboxStore.markFailed("a")
        _edit("b"); _edit("c")
        compare(_ids(OutboxStore.items), "a,b")
        compare(OutboxStore.items[1].after.v, "c")
    }

    function test_the_sent_mark_survives_an_app_kill_mid_request() {
        OutboxStore.markInFlight(_edit("a"))
        OutboxStore.items = []
        OutboxStore._inFlightKeys = ({})
        OutboxStore._load()
        _edit("b")
        compare(_ids(OutboxStore.items), "a,b")
    }

    function test_the_hold_survives_a_relaunch() {
        _edit("a"); _delta("b")
        OutboxStore.markFailed("a")
        OutboxStore.items = []
        OutboxStore._load()
        compare(_ids(OutboxStore.dueItems()), "")
    }

    // PR #243 review, R1
    function _parkAs(code, status) {
        OutboxStore.markInFlight(_edit("a"))
        OutboxStore.clearInFlight(OutboxStore.items[0])
        OutboxStore.setStuckMeta("a", { failures: 5, stuck: true, terminal: true, lastError: { code: code, status: status } })
        _edit("b")
    }

    function test_a_role_refusal_park_does_not_absorb_a_later_edit() {
        _parkAs("role-not-allowed", 403)
        compare(_ids(OutboxStore.items), "a,b")
        compare(_ids(OutboxStore.dueItems()), "")
    }

    function test_a_write_rejected_park_still_absorbs_a_correction() {
        _parkAs("write-rejected", 500)
        compare(_ids(OutboxStore.items), "a")
        compare(OutboxStore.items[0].after.v, "b")
    }

    // ── RA2c: one login on one profile ──
    function _staff(id, rec, fromUid, toUid) {
        return OutboxStore.enqueue({ requestId: id, entity: "staff", entityId: rec, action: "update",
                                     before: fromUid ? { appUid: fromUid } : {}, after: toUid ? { appUid: toUid } : {} })
    }

    function test_a_link_waits_for_the_unlink_of_the_same_login() {
        _staff("free", "S1", "u1", "")
        _staff("take", "S2", "", "u1")
        OutboxStore.markFailed("free")
        compare(_ids(OutboxStore.dueItems()), "")
    }

    function test_a_queued_move_is_due_although_both_of_its_ops_name_the_login() {
        OutboxStore.enqueueOperation({ requestId: "m", opType: "staffLink", ops: [
            { kind: "mutation", entity: "staff", entityId: "S1", action: "update", before: { appUid: "u1" }, after: {} },
            { kind: "mutation", entity: "staff", entityId: "S2", action: "update", before: {}, after: { appUid: "u1" } }] })
        compare(_ids(OutboxStore.dueItems()), "m")
    }
}
