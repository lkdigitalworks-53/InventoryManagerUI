import QtQuick
import QtTest
import "../qml/helper/StaffLinkPolicy.js" as P

// QML twin of functions/test/staffLinkPolicy.test.js (SL-01..SL-20): the same rules run in the QML engine, whose JS
// differs from Node's. The wiring pins and the real-body AuthService/StaffStore cases read repo files and run in Node only.
TestCase {
    name: "StaffLinkPolicy"

    function roster() {
        return [
            { staffId: "STF-001", name: "Asha" },
            { staffId: "STF-002", name: "Ravi", appUid: "uid-ravi" },
            { staffId: "STF-003", name: "Meena" }
        ]
    }

    function test_needsProfile_is_staff_only() {
        compare(P.needsProfile("staff"), true)
        const others = ["owner", "admin", "manager", "", "Staff", undefined, null]
        for (let i = 0; i < others.length; ++i)
            compare(P.needsProfile(others[i]), false, String(others[i]))
    }

    function test_choices_lists_only_unlinked_with_ids() {
        const c = P.choices(roster())
        compare(c.length, 2)
        compare(c[0].staffId, "STF-001")
        compare(c[0].label, "Asha  ·  STF-001")
        compare(c[0].name, "Asha")
        compare(c[1].staffId, "STF-003")
        compare(P.choices(null).length, 0)
        compare(P.choices([]).length, 0)
    }

    function test_linkState_matrix() {
        compare(P.linkState({ role: "manager", uid: "u" }, roster(), true), "none")
        compare(P.linkState({ role: "staff" }, roster(), true), "none")
        compare(P.linkState({ role: "staff", uid: "uid-ravi" }, roster(), false), "linked")
        compare(P.linkState({ role: "staff", uid: "uid-new" }, roster(), true), "unlinked")
        compare(P.linkState({ role: "staff", uid: "uid-new" }, roster(), false), "unknown")
        compare(P.linkState({ role: "staff", uid: "uid-new" }, roster(), undefined), "unknown")
    }

    function test_checkLink_good_pair() {
        const r = P.checkLink(roster(), true, "STF-001", "uid-asha")
        compare(r.ok, true)
        verify(r.already === undefined)
    }

    function test_checkLink_same_pair_is_already() {
        const r = P.checkLink(roster(), true, "STF-002", "uid-ravi")
        compare(r.ok, true)
        compare(r.already, true)
    }

    function test_checkLink_refusals() {
        compare(P.checkLink(roster(), true, "STF-002", "uid-x").reason, "profile-taken")
        compare(P.checkLink(roster(), true, "STF-001", "uid-ravi").reason, "uid-taken")
        compare(P.checkLink(roster(), true, "STF-404", "u").reason, "no-profile")
        compare(P.checkLink(roster(), true, "", "u").reason, "no-profile")
        compare(P.checkLink(roster(), true, "STF-001", "").reason, "no-uid")
        compare(P.checkLink(roster(), false, "STF-001", "u").reason, "roster-incomplete")
        compare(P.checkLink(roster(), undefined, "STF-001", "u").reason, "roster-incomplete")
        compare(P.checkLink(null, true, "STF-001", "u").reason, "no-profile")
    }

    function test_checkLink_precedence() {
        compare(P.checkLink(roster(), false, "STF-999", "").reason, "no-uid")
        compare(P.checkLink(roster(), false, "STF-999", "u").reason, "no-profile")
        compare(P.checkLink(roster(), false, "STF-002", "uid-x").reason, "roster-incomplete")
        compare(P.checkLink(roster(), true, "STF-002", "uid-x").reason, "profile-taken")
    }

    function test_checkInvite() {
        compare(P.checkInvite("manager", roster(), true, "", "u").skip, true)
        compare(P.checkInvite("admin", roster(), true, "", "u").skip, true)
        const none = P.checkInvite("staff", roster(), true, "", "u")
        compare(none.ok, false)
        compare(none.reason, "need-profile")
        compare(none.message, P.NEED_PROFILE_NOTICE)
        compare(P.checkInvite("staff", roster(), true, "STF-001", "u").ok, true)
        compare(P.checkInvite("staff", roster(), true, "STF-002", "u").reason, "profile-taken")
        compare(P.checkInvite("staff", roster(), false, "STF-001", "u").reason, "roster-incomplete")
    }

    function test_messages_are_distinct_and_non_empty() {
        const reasons = ["no-uid", "no-profile", "roster-incomplete", "profile-taken", "uid-taken"]
        const seen = {}
        for (let i = 0; i < reasons.length; ++i) {
            const m = P.MESSAGES[reasons[i]]
            verify(m.length > 10, reasons[i])
            verify(!seen[m], "duplicate " + reasons[i])
            seen[m] = true
        }
    }

    function test_checkLink_does_not_mutate_the_roster() {
        const r = roster()
        const before = JSON.stringify(r)
        P.checkLink(r, true, "STF-001", "uid-asha")
        P.choices(r)
        P.linkState({ role: "staff", uid: "z" }, r, true)
        compare(JSON.stringify(r), before)
    }

    // ── RA1b-2: unlink, relink, link rows (twins of SC-01..SC-05) ──
    function test_linkRows_states() {
        const members = [
            { uid: "uid-ravi", role: "staff", displayName: "Ravi" },
            { uid: "uid-new", role: "staff", email: "new@x.com" },
            { uid: "uid-mgr", role: "manager" },
            { uid: "uid-owner", role: "owner" }
        ]
        const r = roster()
        r[0].appUid = "uid-mgr"
        const rows = P.linkRows(members, r, true)
        compare(rows.length, 3)
        compare(rows[0].state, "linked")
        compare(rows[0].staffId, "STF-002")
        compare(rows[1].state, "unlinked")
        compare(rows[1].name, "new@x.com")
        compare(rows[2].uid, "uid-mgr")
        compare(rows[2].state, "linked")
        compare(P.linkRows(members, r, false)[1].state, "unknown")
        compare(P.linkRows(null, r, true).length, 0)
    }

    function test_checkUnlink() {
        compare(P.checkUnlink(roster(), "STF-002", "uid-ravi").ok, true)
        compare(P.checkUnlink(roster(), "STF-002", "uid-other").reason, "not-linked")
        compare(P.checkUnlink(roster(), "STF-001", "uid-ravi").reason, "not-linked")
        compare(P.checkUnlink(roster(), "STF-404", "uid-ravi").reason, "no-profile")
        compare(P.checkUnlink(roster(), "STF-002", "").reason, "no-uid")
    }

    function test_checkRelink() {
        const ok = P.checkRelink(roster(), true, "uid-ravi", "STF-001")
        compare(ok.ok, true)
        compare(ok.fromStaffId, "STF-002")
        compare(P.checkRelink(roster(), true, "uid-ravi", "STF-002").already, true)
        compare(P.checkRelink(roster(), true, "uid-new", "STF-001").reason, "not-linked")
        compare(P.checkRelink(roster(), true, "uid-ravi", "STF-404").reason, "no-profile")
        compare(P.checkRelink(roster(), false, "uid-ravi", "STF-001").reason, "roster-incomplete")
        const taken = roster()
        taken[0].appUid = "uid-asha"
        compare(P.checkRelink(taken, true, "uid-ravi", "STF-001").reason, "profile-taken")
    }

    function test_checkRelink_does_not_mutate_the_roster() {
        const r = roster()
        const before = JSON.stringify(r)
        P.checkRelink(r, true, "uid-ravi", "STF-001")
        P.checkUnlink(r, "STF-002", "uid-ravi")
        P.linkRows([{ uid: "uid-ravi", role: "staff" }], r, true)
        compare(JSON.stringify(r), before)
    }
}
