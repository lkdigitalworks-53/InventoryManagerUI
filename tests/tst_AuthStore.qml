import QtQuick
import QtTest
import "../qml/model"

// First test coverage for AuthStore -- deliberately scoped to session
// persistence only (loadSession/saveSession/applyAuth round-tripping
// through Settings), which is what the QSettings org-identifier fix
// (SKILLS Skill 41) makes actually testable for the first time. AuthStore's
// large surface of role/permission readonly properties (canManageInventory,
// canViewFinancials, etc.) has NO coverage here (except canImportExport, IE1) -- that's a separate,
// unscoped gap, not silently done or silently skipped, just out of scope
// for this file.
//
// NOT RUN IN THIS SANDBOX -- no Qt/qmltestrunner toolchain available.
// Written to convention and manually reviewed; needs a local `qmltestrunner`
// pass before merge (same status as tst_EnvConfig.qml).
TestCase {
    name: "AuthStore"

    function init() {
        // Mirrors AuthService.signOut()'s exact clear()+saveSession()
        // sequence -- start every case from a clean, blanked, PERSISTED
        // state (not just clean in-memory state; clear() alone doesn't
        // touch _settings.sessionJson, only saveSession() after it does).
        AuthStore.clear()
        AuthStore.saveSession()
    }

    function cleanupTestCase() {
        // init() only guarantees a clean slate BEFORE each test in THIS
        // file. Nothing guaranteed a clean slate after the LAST one --
        // and test_applyAuth_persists_session_and_loadSession_restores_it
        // deliberately leaves a real idToken ("tok-1") persisted to prove
        // persistence works. SettingsPath.js intentionally routes every
        // store to the SAME on-disk file under qmltestrunner (mirrors
        // production, where they all resolve to one default QSettings
        // file). Since QtQuickTest doesn't guarantee declared function
        // order (documented gap, 2026-08 checkpoint) OR declared FILE
        // order across a directory run, if this file's last-executed test
        // happens to be the persistence one, it leaves "tok-1" on disk for
        // whichever file next triggers AuthService's lazy construction
        // (AuthService.init() calls AuthStore.loadSession(), which reads
        // straight from that shared file) -- silently flipping that file's
        // AuthStore.idToken from empty to "tok-1" out from under it. This
        // is exactly what broke tst_Gateway.qml's no-auth-guard test.
        // Leave this file clean regardless of internal run order.
        AuthStore.clear()
        AuthStore.saveSession()
    }

    function test_applyAuth_persists_session_and_loadSession_restores_it_after_a_simulated_relaunch() {
        AuthStore.applyAuth({
            uid: "u1", email: "a@example.com", displayName: "Ann",
            idToken: "tok-1", refreshToken: "refresh-1", expiresAtEpochSec: 9999999999
        })
        AuthStore.applyTenantContext({ tenantId: "t1", tenantName: "Ann's Shop", role: "owner" })
        compare(AuthStore.isAuthenticated, true)

        // Simulate relaunch: loadSession() is exactly what
        // AuthService.Component.onCompleted calls on a real launch -- it
        // clears in-memory state itself, then reloads from Settings.
        AuthStore.loadSession()

        compare(AuthStore.isAuthenticated, true,
                "must reload as authenticated after a simulated relaunch -- if this is false, " +
                "Settings never actually wrote to a real file")
        compare(AuthStore.uid, "u1")
        compare(AuthStore.idToken, "tok-1")
        compare(AuthStore.tenantId, "t1")
        compare(AuthStore.role, "owner")
    }

    function test_updateProfile_fields_survive_a_simulated_relaunch_too() {
        AuthStore.applyAuth({ uid: "u1", email: "a@example.com", idToken: "tok-1" })
        AuthStore.updateProfile({ phone: "555-1234", city: "Bengaluru", country: "IN" })

        AuthStore.loadSession()

        compare(AuthStore.phone, "555-1234")
        compare(AuthStore.city, "Bengaluru")
        compare(AuthStore.country, "IN")
    }

    function test_signOut_pattern_persists_a_blanked_session_not_the_stale_one() {
        // The exact sequence AuthService.signOut() runs: clear() then
        // saveSession() -- confirms sign-out actually erases the PERSISTED
        // session, not just the in-memory one (a stale persisted token would
        // silently "un-sign-out" the user on the next launch otherwise).
        AuthStore.applyAuth({ uid: "u1", email: "a@example.com", idToken: "tok-1" })
        compare(AuthStore.isAuthenticated, true)

        AuthStore.clear()
        AuthStore.saveSession()

        AuthStore.loadSession()
        compare(AuthStore.isAuthenticated, false,
                "a signed-out session must not silently come back authenticated after relaunch")
        compare(AuthStore.idToken, "")
    }

    // IE1 (KNOWN-ISSUES 188, owner decision 2026-11-30): staff never import or export. An allow-list, so an empty or
    // unknown role (signed out, a role string from a newer server) gets nothing either.
    function test_canImportExport_role_grid_data() {
        return [
            { tag: "owner",   role: "owner",   want: true  },
            { tag: "admin",   role: "admin",   want: true  },
            { tag: "manager", role: "manager", want: true  },
            { tag: "staff",   role: "staff",   want: false },
            { tag: "empty",   role: "",        want: false },
            { tag: "unknown", role: "auditor", want: false },
            { tag: "case",    role: "Owner",   want: false }
        ]
    }
    function test_canImportExport_role_grid(d) {
        AuthStore.role = d.role
        compare(AuthStore.canImportExport, d.want)
    }

    function test_canImportExport_follows_a_role_change_at_runtime() {
        AuthStore.role = "manager"
        verify(AuthStore.canImportExport)
        AuthStore.role = "staff"   // a lowered role mid-session: buttons and guards read the live binding
        verify(!AuthStore.canImportExport)
        AuthStore.role = "admin"
        verify(AuthStore.canImportExport)
    }

    // IE1: the guards and the open sheets read AuthService.mayImportExport (role AND no access block).
    function test_mayImportExport_needs_the_role_and_no_access_block() {
        AuthService.accessBlock = ""   // touch AuthService first: its construction calls AuthStore.loadSession()
        AuthStore.role = "manager"
        verify(AuthService.mayImportExport)
        const blocks = ["removed", "suspended", "role", "unverified", "moved"]
        for (let i = 0; i < blocks.length; ++i) {
            AuthService.accessBlock = blocks[i]   // the device still holds the old role
            verify(AuthStore.canImportExport)
            verify(!AuthService.mayImportExport, blocks[i])
        }
        AuthService.accessBlock = ""
        verify(AuthService.mayImportExport)
        AuthStore.role = "staff"
        verify(!AuthService.mayImportExport)
    }

    // RA2b-1 (Q-RA2-1, owner decision 2026-12-09): importing PRODUCTS is owner/admin work like every other product write. A manager
    // still exports products and imports orders (canImportExport stays true for them); staff and any unknown role get nothing.
    function test_canImportProducts_role_grid_data() {
        return [
            { tag: "owner",   role: "owner",   want: true  },
            { tag: "admin",   role: "admin",   want: true  },
            { tag: "manager", role: "manager", want: false },
            { tag: "staff",   role: "staff",   want: false },
            { tag: "empty",   role: "",        want: false },
            { tag: "unknown", role: "auditor", want: false },
            { tag: "case",    role: "Owner",   want: false }
        ]
    }
    function test_canImportProducts_role_grid(d) {
        AuthStore.role = d.role
        compare(AuthStore.canImportProducts, d.want)
    }

    // RA2b-1: who may change a completed order at all. False makes the order view only.
    function test_canAdjustOrders_role_grid_data() {
        return [
            { tag: "owner",   role: "owner",   want: true  },
            { tag: "admin",   role: "admin",   want: true  },
            { tag: "manager", role: "manager", want: true  },
            { tag: "staff",   role: "staff",   want: false },
            { tag: "empty",   role: "",        want: false },
            { tag: "unknown", role: "auditor", want: false }
        ]
    }
    function test_canAdjustOrders_role_grid(d) {
        AuthStore.role = d.role
        compare(AuthStore.canAdjustOrders, d.want)
    }

    function test_a_manager_exports_products_and_imports_orders_but_does_not_import_products() {
        AuthStore.role = "manager"
        verify(AuthStore.canImportExport)
        verify(!AuthStore.canImportProducts)
        AuthStore.role = "admin"   // a raised role mid-session: the button and the sheet read the live binding
        verify(AuthStore.canImportProducts)
        AuthStore.role = "manager"
        verify(!AuthStore.canImportProducts)
    }

    function test_mayImportProducts_needs_owner_or_admin_and_no_access_block() {
        AuthService.accessBlock = ""   // touch AuthService first: its construction calls AuthStore.loadSession()
        AuthStore.role = "manager"
        verify(AuthService.mayImportExport)
        verify(!AuthService.mayImportProducts)
        AuthStore.role = "owner"
        verify(AuthService.mayImportProducts)
        const blocks = ["removed", "suspended", "role", "unverified", "moved"]
        for (let i = 0; i < blocks.length; ++i) {
            AuthService.accessBlock = blocks[i]   // the device still holds the old role
            verify(AuthStore.canImportProducts)
            verify(!AuthService.mayImportProducts, blocks[i])
        }
        AuthService.accessBlock = ""
        verify(AuthService.mayImportProducts)
        AuthStore.role = "staff"
        verify(!AuthService.mayImportProducts)
    }

    function test_loadSession_with_no_persisted_data_starts_unauthenticated() {
        AuthStore.loadSession()

        compare(AuthStore.isAuthenticated, false)
        compare(AuthStore.isInitialized, true)
    }
}
