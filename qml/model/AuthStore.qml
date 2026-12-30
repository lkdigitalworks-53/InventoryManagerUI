pragma Singleton
import QtQuick
import QtCore

import "../helper/SettingsPath.js" as SettingsPath
import "../helper/RolePolicy.js" as RolePolicy
import "../helper/StaffScope.js" as StaffScope

QtObject {
    id: root

    property bool isAuthenticated: false
    property bool isInitialized: false

    property string uid: ""
    property string email: ""
    property string displayName: ""
    property string photoUrl: ""

    property string idToken: ""
    property string refreshToken: ""
    property int expiresAtEpochSec: 0

    property string tenantId: ""
    property string tenantName: ""
    property string role: ""

    // Owner profile details
    property string phone: ""
    property string address: ""
    property string city: ""
    property string country: ""
    property string postalCode: ""

    // Every flag reads RolePolicy.js, the one role table (docs/ROLE-ACCESS.md). No role literal belongs here.
    readonly property bool canManageInventory: RolePolicy.can(role, "manageInventory")
    readonly property bool canRestock: RolePolicy.can(role, "restock")
    readonly property bool canManageStaff: RolePolicy.can(role, "manageStaff")
    readonly property bool canDeleteOrders: RolePolicy.can(role, "deleteOrders")
    readonly property bool canApproveAll: RolePolicy.can(role, "approveAll")
    readonly property bool canReassignSeller: RolePolicy.can(role, "reassignSeller")
    // Change a completed order in any way (adjust, reopen, correct its details). Without it the order is view only.
    readonly property bool canAdjustOrders: RolePolicy.can(role, "adjustOrders")
    // Approving PENDING orders. Includes staff so they can clear their own
    // backlog when auto-approve is off, but the Orders page scopes the action
    // to each role's visible order set, so staff only ever approve their own.
    readonly property bool canApprovePending: RolePolicy.can(role, "approvePending")
    readonly property bool canViewSales: RolePolicy.can(role, "viewSales")
    readonly property bool canViewStaff: RolePolicy.can(role, "viewStaff")
    readonly property bool canInviteMembers: RolePolicy.can(role, "inviteMembers")
    // Spreadsheet import and export of any data (owner decision 2026-11-30, KNOWN-ISSUES 188): never staff.
    readonly property bool canImportExport: RolePolicy.can(role, "importExport")
    // Importing PRODUCTS adds and updates products, which is owner/admin work like every other product write (owner decision
    // 2026-12-09, Q-RA2-1, KNOWN-ISSUES 188): a manager may export products but not import them. Orders import is unchanged.
    readonly property bool canImportProducts: canImportExport && RolePolicy.can(role, "manageInventory")

    // ── Staff-role restriction flags ─────────────────────────────────────
    // Fail closed: an empty or unknown role (signed out, profile still loading) gets none of these, where they used to
    // be true for anything that was not exactly "staff". Client-side UI gating; the server boundary is RA2.
    readonly property bool canViewFinancials:    RolePolicy.can(role, "viewFinancials")  // Value/Purchased/Revenue/Profit, cost
    readonly property bool canViewSuppliers:     RolePolicy.can(role, "viewSuppliers")   // supplier names anywhere
    readonly property bool canViewAllSales:      RolePolicy.can(role, "viewAllSales")    // others' sales; staff see only their own
    readonly property bool canOpenProductDetail: RolePolicy.can(role, "openProductDetail") // the product detail/edit dialog

    // The logged-in user's own staffId, resolved from the staff roster by
    // appUid. "" for non-staff / unlinked users. Referencing StaffStore.staff
    // directly makes this re-resolve when the roster array is reassigned
    // (StaffStore has no `revision` property).
    readonly property string currentStaffId: {
        var _s = StaffStore.staff   // reactivity tie — re-resolve on roster change
        return StaffStore.findByAppUid(uid)
    }

    // A staff login with no staff profile linked (RA-F1): the Orders page shows a notice, New Order refuses.
    // Only claimed once the staff roster has fully loaded; before that it is staffLinkPending (never both).
    readonly property bool staffUnlinked: StaffScope.unlinkedStaff(role, currentStaffId, StaffStore.listComplete)
    readonly property bool staffLinkPending: StaffScope.linkPending(role, currentStaffId, StaffStore.listComplete)

    property Settings _settings: Settings {
        category: "AuthStore"
        // See qml/helper/SettingsPath.js -- "" under a real app build
        // (Application.organization is set, defers to normal QSettings
        // resolution, untouched); an explicit temp-file path only when it
        // isn't (qmltestrunner), so session persistence is actually
        // exercised by the test suite instead of silently no-op-ing.
        location: SettingsPath.settingsLocationOverride(
                      Application.organization,
                      StandardPaths.writableLocation(StandardPaths.TempLocation))
        property string sessionJson: ""
    }

    function clear() {
        isAuthenticated = false
        uid = ""
        email = ""
        displayName = ""
        photoUrl = ""
        idToken = ""
        refreshToken = ""
        expiresAtEpochSec = 0
        tenantId = ""
        tenantName = ""
        role = ""
        phone = ""
        address = ""
        city = ""
        country = ""
        postalCode = ""
    }

    function loadSession() {
        clear()
        if (_settings.sessionJson && _settings.sessionJson.length > 2) {
            try {
                var s = JSON.parse(_settings.sessionJson)
                uid = s.uid || ""
                email = s.email || ""
                displayName = s.displayName || ""
                photoUrl = s.photoUrl || ""
                idToken = s.idToken || ""
                refreshToken = s.refreshToken || ""
                expiresAtEpochSec = s.expiresAtEpochSec || 0
                tenantId = s.tenantId || ""
                tenantName = s.tenantName || ""
                role = s.role || ""
                phone = s.phone || ""
                address = s.address || ""
                city = s.city || ""
                country = s.country || ""
                postalCode = s.postalCode || ""
                isAuthenticated = !!idToken
            } catch (e) {
                clear()
            }
        }
        isInitialized = true
    }

    function saveSession() {
        _settings.sessionJson = JSON.stringify({
            uid: uid,
            email: email,
            displayName: displayName,
            refreshToken: refreshToken,
            expiresAtEpochSec: expiresAtEpochSec,
            tenantId: tenantId,
            tenantName: tenantName,
            role: role,
            phone: phone,
            address: address,
            city: city,
            country: country,
            postalCode: postalCode,
            photoUrl: photoUrl,
            idToken: idToken
        })
    }

    function applyAuth(auth) {
        uid = auth.uid || uid
        email = auth.email || email
        displayName = auth.displayName || displayName
        photoUrl = auth.photoUrl || photoUrl
        idToken = auth.idToken || idToken
        refreshToken = auth.refreshToken || refreshToken
        expiresAtEpochSec = auth.expiresAtEpochSec || expiresAtEpochSec
        isAuthenticated = !!idToken
        saveSession()
    }

    function applyTenantContext(context) {
        tenantId = context.tenantId || ""
        tenantName = context.tenantName || ""
        role = context.role || ""
        saveSession()
    }

    function updateProfile(profileData) {
        if (profileData.phone !== undefined) phone = profileData.phone
        if (profileData.address !== undefined) address = profileData.address
        if (profileData.city !== undefined) city = profileData.city
        if (profileData.country !== undefined) country = profileData.country
        if (profileData.postalCode !== undefined) postalCode = profileData.postalCode
        if (profileData.tenantName !== undefined) tenantName = profileData.tenantName
        saveSession()
    }
}
