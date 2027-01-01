pragma Singleton
import QtQuick

import "../helper/ProfileSettingsMath.js" as ProfileSettingsMath
import "../helper/MemberPolicy.js" as MemberPolicy
import "../helper/StaffLinkPolicy.js" as StaffLinkPolicy
import "../helper/AccessState.js" as AccessState
import "../helper/SessionRecheck.js" as SessionRecheck

QtObject {
    id: root

    readonly property string apiKey: "AIzaSyAeA5Mb6ZmtKLOb3Oxw_n-dh62_qY0r4mA"
    readonly property string authBaseUrl: "https://identitytoolkit.googleapis.com/v1"
    readonly property string tokenBaseUrl: "https://securetoken.googleapis.com/v1"

    property bool isOnline: false
    property bool busy: false
    property bool membersBusy: false
    property bool tenantCreateBusy: false
    property bool profileResolved: false
    property bool onboardingNeeded: false
    // "" while the signed-in user may use the app; otherwise why not: "removed" | "suspended" | "role" |
    // "unverified" | "moved" (AccessState). Main.qml shows AccessBlockedPage while this is non-empty (S2f-3).
    property string accessBlock: ""
    property string accessTenantName: ""
    // IE1: may this session move spreadsheet data now? The role allows it AND no access-blocked screen is up (a removed
    // or suspended member keeps the old role on the device, and an open sheet draws above that screen).
    readonly property bool mayImportExport: AuthStore.canImportExport && accessBlock.length === 0
    // Same, for the PRODUCTS import only (owner/admin; a manager exports products but does not import them).
    readonly property bool mayImportProducts: AuthStore.canImportProducts && accessBlock.length === 0
    // Bumped by every profile load and by sign-out: a late answer from an older load must not apply.
    property int _profileSeq: 0
    // True while a SILENT re-check (resume, token refresh, reconnect) is out. Unlike profileResolved it covers
    // nothing: no sign-in form, no blanked lists, no spinner on the access screen (L3 slice A, design L3-D1c).
    property bool checking: false
    // True once this sign-in has emitted tenantContextReady (the stores have synced). A silent check treats
    // the first answer as a change whatever AuthStore already holds from the saved session.
    property bool _contextSynced: false
    // Date.now() of the last automatic check and of the last resume reaction (ms, so real, not int).
    property real _lastRecheckMs: 0
    property real _lastResumeMs: 0
    property int lastStatusCode: 0
    property string lastError: ""
    property var tenantMembers: []

    signal loginSucceeded()
    signal signupSucceeded()
    signal onboardingRequired()
    signal tenantContextReady(string tenantId, string role)
    // A silent re-check found another role for the same workspace (L3-D5b): Main.qml shows a toast (role label via AccessState.roleLabel).
    signal roleChanged(string role)
    signal tenantMembersLoaded()
    signal memberOperationSucceeded(string message)
    signal memberOperationFailed(string reason)
    signal authFailed(string reason)
    signal tokenRefreshed()
    signal signedOut()
    signal profileUpdated()
    signal profileUpdateFailed(string reason)
    signal passwordResetSent(string email)

    onIsOnlineChanged: {
        if (isOnline) {
            if (!AuthStore.isAuthenticated) {
                init()
            } else if (profileResolved) {
                _recheckOrLoad()
            }
        }
    }

    // An automatic trigger (reconnect, token refresh). A session that is already open is re-checked silently
    // and throttled; any other state (cold start, onboarding, sign-in in progress) loads exactly as before,
    // because only a non-silent load always emits tenantContextReady and AuthStore already holds the saved
    // tenant and role at cold start, so a silent one would find "nothing changed" and skip the store sync.
    function _recheckOrLoad() {
        if (_sessionOpen()) requestRecheck()
        else _loadUserProfile()
    }

    // Public readers for DataModel's refresh gate (L4a): the same two facts AuthService itself uses, without
    // other files calling underscore functions.
    function isSessionOpen() { return _sessionOpen() }
    function tokenNeedsRefresh() { return _tokenExpiring() }

    function _sessionOpen() {
        return AuthStore.isAuthenticated && profileResolved && !onboardingNeeded && AuthStore.tenantId.length > 0
    }

    // The one gate for an automatic check: the session is open, the phone is online, one at a time, at least
    // 60 s apart. A trigger that does not pass is dropped, not queued. "Try again" (recheckAccess) never comes
    // through here: it always runs and supersedes whatever is in flight.
    function requestRecheck() {
        if (!isOnline || !_sessionOpen()) return false
        var now = Date.now()
        if (!SessionRecheck.canStart(checking, _lastRecheckMs, now)) return false
        _lastRecheckMs = now
        _loadUserProfile(true)
        return true
    }

    // Main.qml calls this when the app comes back to the foreground. While the app was suspended nothing ticked,
    // and an hour in the background leaves the id token expired (every read would answer 401), so an expiring
    // token is refreshed first and its success runs the check. At most one reaction per 60 s.
    function onAppResumed() {
        if (!AuthStore.isAuthenticated || !isOnline) return
        var now = Date.now()
        if (!SessionRecheck.canStart(false, _lastResumeMs, now)) return
        _lastResumeMs = now
        if (_tokenExpiring()) refreshIdToken(true)
        else requestRecheck()
    }

    function init() {
        AuthStore.loadSession()
        if (AuthStore.isAuthenticated) {
            profileResolved = false
            onboardingNeeded = false
            _loadUserProfile()
        } else if (AuthStore.refreshToken && !AuthStore.idToken)
            refreshIdToken()
        else
            profileResolved = true
    }

    Component.onCompleted: {
        init()
    }

    function _parseErrorReason() {
        try {
            var obj = JSON.parse(lastError)
            var raw = (obj && obj.error && obj.error.message) ? obj.error.message : lastError
            return _friendlyErrorMessage(raw)
        } catch (e) {
            return lastError
        }
    }

    // Map Firebase Identity Toolkit error codes to user-friendly messages.
    // Codes appear at the start of obj.error.message (e.g. "INVALID_PASSWORD : foo").
    function _friendlyErrorMessage(raw) {
        if (!raw) return raw
        var head = String(raw).split(":")[0].trim()
        switch (head) {
        case "INVALID_PASSWORD":
        case "INVALID_LOGIN_CREDENTIALS":
            return "Incorrect email or password."
        case "EMAIL_NOT_FOUND":
            return "No account exists with this email."
        case "USER_DISABLED":
            return "This account has been disabled."
        case "EMAIL_EXISTS":
            return "An account with this email already exists."
        case "WEAK_PASSWORD":
            return "Password is too weak. Use at least 6 characters."
        case "TOO_MANY_ATTEMPTS_TRY_LATER":
            return "Too many attempts. Please try again later."
        case "OPERATION_NOT_ALLOWED":
            return "Email/password sign-in is not enabled for this project."
        }
        return raw
    }

    // Look up which providers are registered for an email so the UI can guide
    // the user (e.g. "this account uses Google sign-in") before failed attempts.
    function checkEmailProviders(email, callback) {
        if (!email || email.length === 0) {
            if (callback) callback({ providers: [], registered: false })
            return
        }
        var url = authBaseUrl + "/accounts:createAuthUri?key=" + encodeURIComponent(apiKey)
        _postJson(url, {
            identifier: email,
            continueUri: "http://localhost"
        }, function(ok, data) {
            if (!ok || !data) {
                if (callback) callback({ providers: [], registered: false })
                return
            }
            if (callback) callback({
                providers: data.allProviders || [],
                registered: !!data.registered
            })
        })
    }

    function _postJson(url, body, callback) {
        var xhr = new XMLHttpRequest()
        var settled = false
        busy = true

        // 20s timeout fallback so a hung request never leaves the UI silent.
        var timer = Qt.createQmlObject(
            'import QtQuick; Timer { interval: 20000; running: true; repeat: false }',
            root, "AuthServiceTimeoutTimer")
        timer.triggered.connect(function() {
            if (settled) return
            settled = true
            busy = false
            lastStatusCode = 0
            lastError = "Request timed out"
            try { xhr.abort() } catch (e) {}
            console.warn("[AuthService] request timed out:", url)
            if (callback) callback(false, null)
        })

        xhr.onreadystatechange = function() {
            if (xhr.readyState !== XMLHttpRequest.DONE) return
            if (settled) return
            settled = true
            timer.stop()
            busy = false
            lastStatusCode = xhr.status

            var ok = xhr.status >= 200 && xhr.status < 300
            if (!ok) {
                lastError = xhr.responseText || ("HTTP " + xhr.status)
                console.warn("[AuthService] request failed:", url, "status:", xhr.status, "body:", lastError)
                if (callback) callback(false, null)
                return
            }

            try {
                lastError = ""
                var data = xhr.responseText ? JSON.parse(xhr.responseText) : {}
                if (callback) callback(true, data)
            } catch (e) {
                lastError = String(e)
                console.warn("[AuthService] response parse error:", url, e)
                if (callback) callback(false, null)
            }
        }
        xhr.open("POST", url)
        xhr.setRequestHeader("Content-Type", "application/json")
        xhr.send(JSON.stringify(body || {}))
    }

    function _nowEpochSec() {
        return Math.floor(Date.now() / 1000)
    }

    function _applyAuthResult(data) {
        var expiresIn = parseInt(data.expiresIn || "3600", 10)
        AuthStore.applyAuth({
            uid: data.localId || "",
            email: data.email || "",
            displayName: data.displayName || "",
            photoUrl: data.photoUrl || "",
            idToken: data.idToken || "",
            refreshToken: data.refreshToken || "",
            expiresAtEpochSec: _nowEpochSec() + (isNaN(expiresIn) ? 3600 : expiresIn)
        })
    }

    // The member doc is the only authority for tenant access and role (S2f-1, S2f-2); users/{uid} is only
    // a pointer to the tenant to open, writable by the user, and is never used for the role. Reads the
    // signed-in user's OWN member doc (the rules allow it even when suspended; a removed member gets 404)
    // and either opens the app with the role found there or shows the access-blocked screen.
    // Design: docs/superpowers/specs/2026-10-28-s2f3-access-wording-design.md
    function _verifyMembership(seq, tenantId, tenantName, silent) {
        FirebaseService.get("tenants/" + tenantId + "/members/" + AuthStore.uid, function(ok, data, status) {
            if (seq !== _profileSeq) return
            _applyAccess(tenantId, tenantName, ok, data, status, silent)
        })
    }

    // The one place that turns an access answer into "open the app with this role" or "show the blocked
    // screen". Reached from the member-doc answer and from an unreadable users doc (ok = false, status
    // never 404 there), so both decide the same way: only a definitive answer clears or sets a block, and
    // an inconclusive one keeps the block that is showing or lets a member this device already verified in
    // the same tenant keep working (AccessState.outcome).
    function _applyAccess(tenantId, tenantName, ok, data, status, silent) {
        var held = tenantId && AuthStore.tenantId === tenantId ? AuthStore.role : ""
        var out = AccessState.outcome(AccessState.classify(ok, status, data), held, accessBlock)
        // A silent re-check is judged against what the device holds BEFORE the answer is applied, and an answer
        // that changes nothing touches nothing: no store resync, no sign-in cover (L3-D1c). Every non-silent
        // load is "open": it applies and emits exactly as it always did.
        var kind = silent === true
            ? SessionRecheck.changeKind(AuthStore.tenantId, AuthStore.role, accessBlock.length > 0, tenantId, out, _contextSynced)
            : "open"
        // An answer that could not decide (unreadable) is not a check: it must not use up the 60 s window, or the
        // token refresh that follows an expired-token 401 would be dropped and the access change would go unseen.
        if (kind === "none" && (!out || out.verified !== true)) _lastRecheckMs = 0
        checking = false
        if (kind === "none") return
        onboardingNeeded = false
        profileResolved = true

        // Q2 (PR #180): the account now points at another workspace while the app is open. Switching the stores
        // here would let a form opened for the old shop be saved after they hold the new one, so the app waits
        // behind the "moved" screen (Main.qml also closes every form); its Continue button is a full load, which
        // applies the new workspace and syncs once. The name shown is the NEW workspace's: no fallback to the old.
        if (kind === "tenant") {
            accessTenantName = tenantName || ""
            accessBlock = AccessState.STATE_MOVED
            return
        }

        if (out.action === "block") {
            // The name shown is the workspace the answer was about. The old fallback to AuthStore.tenantName named
            // the wrong shop when the refusal was for another workspace (a "moved" screen, then suspended there).
            // A kept "moved" block (an unreadable Try again) leaves the name it already shows.
            if (out.reason !== AccessState.STATE_MOVED)
                accessTenantName = tenantName || (tenantId === AuthStore.tenantId ? AuthStore.tenantName : "")
            accessBlock = out.reason
            return
        }

        accessBlock = ""
        var name = tenantName || (data && data.tenantName) || AuthStore.tenantName
        AuthStore.applyTenantContext({ tenantId: tenantId, tenantName: name, role: out.role })
        // Backfill workspace name from canonical tenant doc when missing.
        if (!name) _ensureTenantName(tenantId)
        loadTenantMembers()
        // An unreadable answer still opens the app with the held role (and the stores try to sync), but it does not
        // count as synced: the next definitive answer must sync again, or the lists stay stale until a relaunch.
        _contextSynced = _contextSynced || out.verified === true
        tenantContextReady(AuthStore.tenantId, AuthStore.role)
        if (kind === "role") roleChanged(AuthStore.role)
    }

    // "Try again" on the access-blocked screen. Offline there is nothing to ask, and _loadUserProfile
    // would reopen the app from the saved session, so the screen stays as it is. Never throttled: it
    // supersedes an automatic check in flight, and it counts as the latest check for the 60 s spacing.
    function recheckAccess() {
        if (!isOnline) return
        _lastRecheckMs = Date.now()
        _loadUserProfile()
    }

    function loadTenantMembers() {
        if (!AuthStore.isAuthenticated || !AuthStore.tenantId) {
            tenantMembers = []
            tenantMembersLoaded()
            return
        }

        var tid = AuthStore.tenantId
        membersBusy = true
        FirebaseService.get("tenants/" + tid + "/members", function(ok, data) {
            // A roster that arrives after sign-out or a tenant change must not replace the current one
            // (names and emails of another shop). The newer load, or signOut, resets membersBusy.
            if (AuthStore.tenantId !== tid) return
            membersBusy = false
            if (!ok) {
                memberOperationFailed("Failed to load tenant members")
                return
            }

            tenantMembers = FirebaseService.toArray(data)
            tenantMembersLoaded()
        })
    }

    function _canAssignRole(targetRole) {
        return MemberPolicy.canAssignRole(AuthStore.role, targetRole)
    }

    // silent = true is the automatic re-check of a session that is already open (requestRecheck): it never
    // flips profileResolved, never opens onboarding, and ends with `checking = false` on every path.
    function _loadUserProfile(silent) {
        var quiet = silent === true
        var seq = ++_profileSeq
        checking = quiet
        if (!quiet) {
            profileResolved = false
            onboardingNeeded = false
        }
        // accessBlock is NOT cleared here: a "Try again" must keep the blocked screen up while it checks.
        // It is cleared only by a definitive answer: no uid, no tenant on the users doc, member verified.

        if (!AuthStore.uid) {
            if (quiet) { checking = false; return }
            accessBlock = ""
            onboardingNeeded = true
            profileResolved = true
            onboardingRequired()
            return
        }

        if (!isOnline) {
            checking = false
            if (!quiet) profileResolved = true
            return
        }

        FirebaseService.get("users/" + AuthStore.uid, function(ok, data, status) {
            if (seq !== _profileSeq) return
            if (!ok || !data) {
                if (!ok && status === 404) {
                    // A pointer that vanished while the app is open is no reason to leave it: only a cold
                    // start decides "Create your workspace" (design E2). The member doc stays the authority.
                    if (quiet) { checking = false; return }
                    // A block that is showing stays (D5/D13): a removed or suspended member is never offered
                    // "Create your workspace" from the blocked screen, and onboarding must not start hidden behind it.
                    if (accessBlock.length > 0) {
                        profileResolved = true
                        return
                    }
                    // Definitively no users doc: a new account, so onboarding.
                    onboardingNeeded = true
                    profileResolved = true
                    onboardingRequired()
                    return
                }
                // Could not READ it (offline blip, 5xx, expired token, empty body): that is not "no workspace".
                // Never offer to create one; decide like an unreadable member doc against the tenant this
                // device already holds: keep a verified member working, keep a showing block, else "unverified".
                _applyAccess(AuthStore.tenantId, AuthStore.tenantName, false, null, status, quiet)
                return
            }

            AuthStore.applyAuth({
                email: data.email || AuthStore.email,
                displayName: data.displayName || AuthStore.displayName,
                photoUrl: data.photoUrl || AuthStore.photoUrl
            })

            AuthStore.updateProfile({
                phone: data.phone || "",
                address: data.address || "",
                city: data.city || "",
                country: data.country || "",
                postalCode: data.postalCode || ""
            })

            var tenantId = data.tenantId || ""

            if (!tenantId) {
                if (quiet) { checking = false; return }
                accessBlock = ""
                onboardingNeeded = true
                profileResolved = true
                onboardingRequired()
                return
            }

            // Tenant and role are applied only after the member doc has been read (S2f-3).
            _verifyMembership(seq, tenantId, data.tenantName || "", quiet)
        })
    }

    function _ensureTenantName(tenantId) {
        if (!tenantId) return
        FirebaseService.get("tenants/" + tenantId, function(ok, data) {
            if (!ok || !data) return
            // A late answer must not write into a session that moved on (signed out, or another tenant).
            if (AuthStore.tenantId !== tenantId) return
            var name = data.name || data.tenantName || ""
            if (name && name.length > 0) {
                AuthStore.applyTenantContext({
                    tenantId: AuthStore.tenantId,
                    tenantName: name,
                    role: AuthStore.role
                })
            }
        })
    }

    function signInWithEmail(email, password) {
        var url = authBaseUrl + "/accounts:signInWithPassword?key=" + encodeURIComponent(apiKey)
        _postJson(url, {
            email: email,
            password: password,
            returnSecureToken: true
        }, function(ok, data) {
            if (!ok) {
                authFailed(_parseErrorReason())
                return
            }
            _applyAuthResult(data)
            profileResolved = false
            onboardingNeeded = false
            _loadUserProfile()
            loginSucceeded()
        })
    }

    function signUpWithEmail(email, password, displayName) {
        var url = authBaseUrl + "/accounts:signUp?key=" + encodeURIComponent(apiKey)
        _postJson(url, {
            email: email,
            password: password,
            returnSecureToken: true
        }, function(ok, data) {
            if (!ok) {
                authFailed(_parseErrorReason())
                return
            }
            _applyAuthResult(data)
            if (displayName && displayName.length > 0)
                updateProfile(displayName)
            onboardingNeeded = true
            profileResolved = true
            signupSucceeded()
            onboardingRequired()
        })
    }

    function signInWithGoogleIdToken(googleIdToken) {
        console.log("[AuthService] exchanging Google id_token with Firebase…")
        var url = authBaseUrl + "/accounts:signInWithIdp?key=" + encodeURIComponent(apiKey)
        var body = {
            postBody: "id_token=" + encodeURIComponent(googleIdToken) + "&providerId=google.com",
            requestUri: "http://localhost",
            returnSecureToken: true,
            returnIdpCredential: true
        }

        _postJson(url, body, function(ok, data) {
            if (!ok) {
                console.warn("[AuthService] Google token exchange failed:", lastError)
                authFailed(_parseErrorReason())
                return
            }
            console.log("[AuthService] Google sign-in OK, loading profile for uid:", data.localId)
            var isNewUser = !!data.isNewUser
            _applyAuthResult(data)
            profileResolved = false
            onboardingNeeded = false
            _loadUserProfile()
            loginSucceeded()
            if (isNewUser)
                signupSucceeded()
        })
    }

    function sendPasswordResetEmail(email) {
        if (!email || email.trim().length === 0) {
            authFailed("Email is required")
            return
        }
        var url = authBaseUrl + "/accounts:sendOobCode?key=" + encodeURIComponent(apiKey)
        _postJson(url, {
            requestType: "PASSWORD_RESET",
            email: email.trim()
        }, function(ok, data) {
            if (!ok) {
                authFailed(_parseErrorReason())
                return
            }
            passwordResetSent(email.trim())
        })
    }

    function updateProfile(displayName) {
        if (!AuthStore.idToken) return
        var url = authBaseUrl + "/accounts:update?key=" + encodeURIComponent(apiKey)
        _postJson(url, {
            idToken: AuthStore.idToken,
            displayName: displayName,
            returnSecureToken: false
        }, function(ok, data) {
            if (ok && data && data.displayName) {
                AuthStore.applyAuth({ displayName: data.displayName })
            }
        })
    }

    // silent = true is a refresh nobody asked for (the resume hook, ensureFreshToken): a failure is dropped instead of being reported
    // through authFailed, which would show a sign-in error inside whatever dialog is open (Add staff, Invite).
    function refreshIdToken(silent) {
        if (!AuthStore.refreshToken || AuthStore.refreshToken.length === 0) {
            if (silent !== true) authFailed("Missing refresh token")
            return
        }
        var url = tokenBaseUrl + "/token?key=" + encodeURIComponent(apiKey)
        var sentWith = AuthStore.refreshToken
        _postJson(url, {
            grant_type: "refresh_token",
            refresh_token: sentWith
        }, function(ok, data) {
            // An answer that arrives after sign-out, or after another account signed in, belongs to a session
            // that is gone: applying it would revive the old user. Resume makes refreshes frequent (L3 slice A).
            if (AuthStore.refreshToken !== sentWith) return
            if (!ok) {
                if (silent !== true) authFailed(_parseErrorReason())
                return
            }
            var expiresIn = parseInt(data.expires_in || "3600", 10)
            AuthStore.applyAuth({
                idToken: data.id_token || "",
                refreshToken: data.refresh_token || AuthStore.refreshToken,
                uid: data.user_id || AuthStore.uid,
                expiresAtEpochSec: _nowEpochSec() + (isNaN(expiresIn) ? 3600 : expiresIn)
            })
            _recheckOrLoad()
            tokenRefreshed()
        })
    }

    function _tokenExpiring() {
        return AuthStore.expiresAtEpochSec <= (_nowEpochSec() + 5 * 60)
    }

    // Called by the 120 s timer, Gateway, PhotoQueue, LockManager and AnalysisService before they send. None of
    // them reads a refresh failure, and authFailed would write a sign-in error into whatever dialog is open (Add
    // staff, Invite, Forgot password), so the refresh is silent (PR #180 decision Q3). A failure shows up as the
    // 401 on the request that needed the token, which each caller already handles.
    function ensureFreshToken() {
        if (!AuthStore.isAuthenticated) return
        if (_tokenExpiring()) refreshIdToken(true)
    }

    function createTenantForCurrentUser(tenantName) {
        if (tenantCreateBusy || busy) {
            authFailed("Tenant setup already in progress")
            return
        }

        if (!AuthStore.isAuthenticated || !AuthStore.uid) {
            authFailed("Not authenticated")
            return
        }
        if (!tenantName || tenantName.trim().length === 0) {
            authFailed("Tenant name is required")
            return
        }

        if (AuthStore.tenantId && AuthStore.tenantId.length > 0) {
            _loadUserProfile()   // the member doc decides the role, never a default (S2f-3)
            return
        }

        tenantCreateBusy = true
        busy = true

        var safeName = tenantName.trim()
        // Keep onboarding idempotent: retries for the same account target the same tenant doc.
        var tenantId = "t_" + AuthStore.uid
        var nowIso = new Date().toISOString()

        var tenantDoc = {
            tenantId: tenantId,
            name: safeName,
            ownerId: AuthStore.uid,
            plan: "free",
            createdAt: nowIso
        }

        var memberDoc = {
            uid: AuthStore.uid,
            role: "owner",
            email: AuthStore.email,
            displayName: AuthStore.displayName,
            tenantName: safeName,
            joinedAt: nowIso,
            status: "active"
        }

        var userDoc = {
            uid: AuthStore.uid,
            email: AuthStore.email,
            displayName: AuthStore.displayName,
            photoUrl: AuthStore.photoUrl,
            tenantId: tenantId,
            tenantName: safeName,
            role: "owner",
            tenants: [tenantId],
            // Owner profile details
            phone: "",
            address: "",
            city: "",
            country: "",
            postalCode: "",
            lastLoginAt: nowIso,
            createdAt: nowIso
        }

        FirebaseService.get("users/" + AuthStore.uid, function(okExisting, existingUser, statusExisting) {
            if (okExisting && existingUser && existingUser.tenantId) {
                busy = false
                tenantCreateBusy = false
                _loadUserProfile()   // the member doc decides the role, never a default (S2f-3)
                return
            }

            // A users doc that could not be read is not a missing one: writing now could replace the pointer
            // to the shop this user already belongs to. Only a 404 (a new account) may go on to create.
            if (!okExisting && statusExisting !== 404) {
                busy = false
                tenantCreateBusy = false
                authFailed("Could not check your account. Check your connection and try again.")
                return
            }

            FirebaseService.put("tenants/" + tenantId, tenantDoc, function(okTenant) {
                if (!okTenant) {
                    busy = false
                    tenantCreateBusy = false
                    authFailed("Failed to create tenant")
                    return
                }

                FirebaseService.put("users/" + AuthStore.uid, userDoc, function(okUser) {
                    if (!okUser) {
                        // Roll back partial onboarding writes.
                        FirebaseService.remove("tenants/" + tenantId, function() {})
                        busy = false
                        tenantCreateBusy = false
                        authFailed("Failed to persist user profile")
                        return
                    }

                    FirebaseService.put("tenants/" + tenantId + "/members/" + AuthStore.uid, memberDoc, function(okMember) {
                        if (!okMember) {
                            // Roll back partial onboarding writes.
                            FirebaseService.remove("users/" + AuthStore.uid, function() {})
                            FirebaseService.remove("tenants/" + tenantId, function() {})
                            busy = false
                            tenantCreateBusy = false
                            var membershipError = "Failed to create tenant membership. "
                            if (FirebaseService.lastStatusCode === 403)
                                membershipError += "(Firestore rules may not be deployed or are denying write access)"
                            else if (FirebaseService.lastStatusCode > 0)
                                membershipError += "(HTTP " + FirebaseService.lastStatusCode + ")"
                            if (FirebaseService.lastError && FirebaseService.lastError.length > 10)
                                membershipError += " Details: " + FirebaseService.lastError.substring(0, 200)
                            console.error("[AuthService] Membership creation failed:", membershipError)
                            authFailed(membershipError)
                            return
                        }

                        AuthStore.applyTenantContext({ tenantId: tenantId, tenantName: safeName, role: "owner" })
                        onboardingNeeded = false
                        profileResolved = true
                        busy = false
                        tenantCreateBusy = false
                        loadTenantMembers()
                        _contextSynced = true
                        tenantContextReady(AuthStore.tenantId, AuthStore.role)
                    })
                })
            })
        })
    }

    function inviteMemberToCurrentTenant(uid, email, displayName, role, staffId) {
        if (!AuthStore.isAuthenticated || !AuthStore.uid) {
            authFailed("Not authenticated")
            return
        }
        if (!AuthStore.canInviteMembers) {
            authFailed("Only owner/admin can invite members")
            return
        }
        if (!AuthStore.tenantId) {
            authFailed("Tenant context missing")
            return
        }
        if (!uid || uid.trim().length === 0) {
            authFailed("Target user UID is required")
            return
        }

        var safeUid = uid.trim()
        var safeRole = role && role.length > 0 ? role : "staff"
        var safeEmail = email || ""
        var safeName = displayName || ""

        // RA1b (Q-RA-5 A3): a staff login must name the staff profile it belongs to, because that profile is what makes
        // "my orders" work. Refused here, before anything is sent, so no staff login is ever created without one.
        const link = StaffLinkPolicy.checkInvite(safeRole, StaffStore.staff, StaffStore.listComplete, staffId, safeUid)
        if (!link.ok) {
            authFailed(link.message)
            return
        }

        // Invites also go through the server-side function. The old client path
        // tried to write the invitee's users/{uid} doc with the OWNER's token,
        // which the Firestore rules always reject (a user may only write their
        // OWN users/ doc) — that was the perpetual "Failed to update user
        // profile for invite". The Admin SDK adds the tenant to the invitee's
        // tenants[] and writes the member doc atomically.
        const request = {
            uid: safeUid,
            email: safeEmail,
            displayName: safeName,
            role: safeRole,
            staffId: link.skip ? "" : staffId   // RA2c: the server stamps the profile in the member's transaction
        }
        const answer = function(ok, data) {
            if (!ok || !data || !data.ok) {
                var reason = data && data.error ? data.error : "unknown"
                // Inviting needs the server-side function. Until it's deployed,
                // tell the user this feature is pending rather than showing a
                // raw failure — keeps the message honest and non-alarming.
                if (reason === "provisioning-unavailable") {
                    memberOperationFailed(_provisionErrorMessage(reason))
                    return
                }
                authFailed("Failed to invite member: " + _provisionErrorMessage(reason))
                memberOperationFailed("Failed to invite member: " + _provisionErrorMessage(reason))
                return
            }
            loadTenantMembers()
            if (!link.skip) StaffStore.adoptAppUid(staffId, safeUid)
            memberOperationSucceeded("Member invited")
            _contextSynced = true
            tenantContextReady(AuthStore.tenantId, AuthStore.role)
        }
        const send = function(saved) {
            if (saved) Gateway.provisionMember(request, answer)
            else answer(false, { ok: false, error: "profile-not-saved" })
        }
        // RA2c: the server judges the stored profile, so writes still queued for it (an unlink, an edit) must land first.
        if (Gateway.provisioningAvailable && !link.skip) Gateway.whenSaved("staff", staffId, send)
        else send(true)
    }

    // RA1b: the four ways to change which staff profile a login belongs to (Team members, "Staff profile links"). All are staff
    // writes, so owner/admin only (the inviteMembers capability), and only for a member of THIS workspace. "" = allowed.
    function _linkGuardError(uid) {
        if (!AuthStore.isAuthenticated || !AuthStore.uid) return "Not authenticated"
        if (!AuthStore.canInviteMembers) return "Only owner/admin can link a login to a staff profile"
        for (let i = 0; i < tenantMembers.length; ++i)
            if (tenantMembers[i].uid === uid) return ""
        return "That member is not in this workspace any more. Refresh the list."
    }

    // For a staff login that no staff profile points at (made by hand in the console, or before the picker existed).
    function linkMemberToStaffProfile(uid, staffId) {
        const guard = _linkGuardError(uid)
        if (guard) {
            memberOperationFailed(guard)
            return
        }
        const r = StaffStore.linkAppUid(staffId, uid)
        if (!r.ok) {
            memberOperationFailed(r.message)
            return
        }
        memberOperationSucceeded(r.already ? "Already linked to that staff profile" : "Login linked to the staff profile")
    }

    // RA1b-2: move a login to another profile. RA2c: one server operation, so both profiles change or neither.
    function relinkMemberToStaffProfile(uid, staffId) {
        const guard = _linkGuardError(uid)
        if (guard) {
            memberOperationFailed(guard)
            return
        }
        const r = StaffStore.relinkAppUid(uid, staffId)
        if (!r.ok) {
            memberOperationFailed(r.message)
            return
        }
        memberOperationSucceeded(r.already ? "Already linked to that staff profile" : "Login moved to the new staff profile")
    }

    // RA1b-2: take a login off its profile. A staff login left like that cannot sell until it is linked again.
    function unlinkMemberFromStaffProfile(uid) {
        const guard = _linkGuardError(uid)
        if (guard) {
            memberOperationFailed(guard)
            return
        }
        const current = StaffLinkPolicy.profileOf(StaffStore.staff, uid)
        if (!current) {
            memberOperationFailed(StaffLinkPolicy.MESSAGES["not-linked"])
            return
        }
        const r = StaffStore.unlinkAppUid(current.staffId, uid)
        if (!r.ok) {
            memberOperationFailed(r.message)
            return
        }
        memberOperationSucceeded("Login unlinked from the staff profile")
    }

    // RA1b-2 (Q-RB-2, owner chose "refuse until linked"): make a non-staff member staff. Link FIRST, then change the role, and
    // undo the link if the role write does not happen. In that order the only half-done state is a linked manager (harmless);
    // role first would leave a staff login with no profile, which is exactly what the rule exists to prevent.
    function makeMemberStaff(uid, staffId) {
        const guard = _linkGuardError(uid)
        if (guard) {
            memberOperationFailed(guard)
            return
        }
        const r = StaffStore.linkAppUid(staffId, uid)
        if (!r.ok) {
            memberOperationFailed(r.message)
            return
        }
        updateMemberRole(uid, "staff", function(ok) {
            if (!ok && !r.already) StaffStore.unlinkAppUid(staffId, uid)
        })
    }

    // `done(ok)` is optional: makeMemberStaff undoes its link when the role write does not happen.
    function updateMemberRole(uid, role, done) {
        const finish = function(ok) { if (done) done(ok) }
        if (!AuthStore.canInviteMembers) {
            memberOperationFailed("Only owner/admin can update roles")
            finish(false)
            return
        }
        if (!uid) {
            memberOperationFailed("UID is required")
            finish(false)
            return
        }
        if (!_canAssignRole(role)) {
            memberOperationFailed("Role assignment is not allowed")
            finish(false)
            return
        }
        // RA1b-2 (Q-RB-2): no staff login without a profile, enforced here, the one place a role is written, so a screen that
        // forgets the check cannot create one. Needs the whole staff list: a profile on an unloaded page may hold this login.
        if (role === "staff") {
            const state = StaffLinkPolicy.linkState({ role: "staff", uid: uid }, StaffStore.staff, StaffStore.listComplete)
            if (state !== "linked") {
                memberOperationFailed(state === "unknown" ? StaffLinkPolicy.MESSAGES["roster-incomplete"] : StaffLinkPolicy.ROLE_NEEDS_PROFILE_NOTICE)
                finish(false)
                return
            }
        }

        const write = function() { FirebaseService.get("tenants/" + AuthStore.tenantId + "/members/" + uid, function(ok, member) {
            if (!ok || !member) {
                memberOperationFailed("Member not found")
                finish(false)
                return
            }
            if (member.role === "owner") {
                memberOperationFailed("Owner role cannot be modified")
                finish(false)
                return
            }
            if (!MemberPolicy.canManageMember(AuthStore.role, member.role)) {
                memberOperationFailed("You cannot change a member with this role")
                finish(false)
                return
            }

            member.role = role
            FirebaseService.put("tenants/" + AuthStore.tenantId + "/members/" + uid, member, function(okWrite) {
                if (!okWrite) {
                    memberOperationFailed("Failed to update role")
                    finish(false)
                    return
                }
                loadTenantMembers()
                memberOperationSucceeded("Role updated")
                finish(true)
            })
        }) }

        const held = role === "staff" ? StaffLinkPolicy.profileOf(StaffStore.staff, uid) : null
        if (!held) {
            write()
            return
        }
        // RA2c: the link may still be queued, and the server may refuse it (another device took the login). Wait for the
        // answer first: a refusal takes the link off this phone, and a staff login with no profile can do nothing.
        Gateway.whenSaved("staff", held.staffId, function(saved) {
            if (saved && StaffLinkPolicy.profileOf(StaffStore.staff, uid)) {
                write()
                return
            }
            memberOperationFailed(saved ? StaffLinkPolicy.ROLE_NEEDS_PROFILE_NOTICE
                : "A change to that staff profile has not reached the server, so the role was not changed. Check your connection and try again.")
            finish(false)
        })
    }

    function setMemberStatus(uid, status) {
        if (!AuthStore.canInviteMembers) {
            memberOperationFailed("Only owner/admin can update status")
            return
        }
        if (!uid) {
            memberOperationFailed("UID is required")
            return
        }

        FirebaseService.get("tenants/" + AuthStore.tenantId + "/members/" + uid, function(ok, member) {
            if (!ok || !member) {
                memberOperationFailed("Member not found")
                return
            }
            if (member.role === "owner") {
                memberOperationFailed("Owner status cannot be changed")
                return
            }
            if (!MemberPolicy.canManageMember(AuthStore.role, member.role)) {
                memberOperationFailed("You cannot change a member with this role")
                return
            }

            member.status = status
            FirebaseService.put("tenants/" + AuthStore.tenantId + "/members/" + uid, member, function(okWrite) {
                if (!okWrite) {
                    memberOperationFailed("Failed to update status")
                    return
                }
                loadTenantMembers()
                memberOperationSucceeded("Status updated")
            })
        })
    }

    function removeMember(uid) {
        if (!AuthStore.canInviteMembers) {
            memberOperationFailed("Only owner/admin can remove members")
            return
        }
        if (!uid) {
            memberOperationFailed("UID is required")
            return
        }
        if (uid === AuthStore.uid) {
            memberOperationFailed("You cannot remove yourself")
            return
        }

        FirebaseService.get("tenants/" + AuthStore.tenantId + "/members/" + uid, function(ok, member) {
            if (!ok || !member) {
                memberOperationFailed("Member not found")
                return
            }
            if (member.role === "owner") {
                memberOperationFailed("Owner cannot be removed")
                return
            }
            if (!MemberPolicy.canManageMember(AuthStore.role, member.role)) {
                memberOperationFailed("You cannot remove a member with this role")
                return
            }

            FirebaseService.remove("tenants/" + AuthStore.tenantId + "/members/" + uid, function(okRemove) {
                if (!okRemove) {
                    memberOperationFailed("Failed to remove member")
                    return
                }
                loadTenantMembers()
                // RA1b sweep: a removed login lets go of its staff profile. Left behind, the profile reads "taken" by an account that
                // can no longer sign in (the picker hides it, no Team members row offers an unlink), and deleting that profile later
                // would run cleanupStaffAuthDocs on the uid and delete users/{uid} and members/{uid}: the access of the same
                // account if it was invited back since. Only a profile on the loaded roster can be found; see KNOWN-ISSUES 236.
                const held = StaffLinkPolicy.profileOf(StaffStore.staff, uid)
                if (held) StaffStore.unlinkAppUid(held.staffId, uid)
                memberOperationSucceeded("Member removed")
            })
        })
    }

    // NOTE: every failure branch below uses memberOperationFailed, NOT
    // authFailed, even though some of these guards read like auth checks.
    // This function is always invoked asynchronously from onStaffAdded
    // (Main.qml), by which point AddStaffDialog has already closed --
    // authFailed is only ever surfaced by inviteMemberDlg/forgotPasswordDlg
    // (see Main.qml's AuthService Connections block), so every failure here
    // was previously silent: the staff roster entry still saved, but the
    // person never got workspace access and nothing told the user why. See
    // docs/superpowers/KNOWN-ISSUES.md and CHECKPOINT.md for the writeup.
    function provisionStaffCredentials(displayName, email, password, phone, department, appRole, staffId) {
        if (!AuthStore.isAuthenticated || !AuthStore.uid) {
            memberOperationFailed("Not authenticated")
            return
        }
        if (!AuthStore.canInviteMembers) {
            memberOperationFailed("Only owner/admin can create staff login credentials")
            return
        }
        if (!AuthStore.tenantId) {
            memberOperationFailed("Tenant context missing")
            return
        }
        if (!email || email.indexOf("@") < 0) {
            memberOperationFailed("Valid staff email is required")
            return
        }
        if (!password || password.length < 6) {
            memberOperationFailed("Staff password must be at least 6 characters")
            return
        }

        var role = appRole && appRole.length > 0 ? appRole : "staff"
        var safeRole = role === "admin" || role === "manager" || role === "staff" ? role : "staff"

        // Provisioning runs server-side (Admin SDK). The function creates the
        // Auth account when the email is new, or attaches the EXISTING account
        // when it already exists — then writes users/{uid} (tenant context) and
        // the member doc in one transaction. This fixes the old client-only
        // path, which (a) couldn't write another user's users/{uid} doc under
        // the Firestore rules and (b) hard-failed on EMAIL_EXISTS, leaving the
        // staff member without workspace access.
        const request = {
            email: email,
            displayName: displayName || "",
            password: password,
            role: safeRole,
            staffId: staffId || ""   // RA2c: the server stamps the profile in the member's transaction
        }
        const answer = function(ok, data) {
            if (!ok || !data || !data.ok) {
                var reason = data && data.error ? data.error : "unknown"
                // The staff RECORD is already saved (StaffStore added it before
                // this call). When login provisioning is simply unavailable
                // (no deployed Cloud Function yet), that's not a failure of the
                // add — surface it as a soft, non-blocking notice so the user
                // sees the member was added and that login access will follow.
                if (reason === "provisioning-unavailable") {
                    memberOperationSucceeded("Staff added. " + _provisionErrorMessage(reason))
                    return
                }
                // "Try again" would be a dead end here (no login exists to invite) or a second profile, so say what works.
                if (reason === "profile-not-saved") {
                    memberOperationFailed("No login was created: the new staff profile has not reached the server. When you are online, delete that profile and add the person again.")
                    return
                }
                memberOperationFailed("Failed to create staff credentials: " + _provisionErrorMessage(reason))
                return
            }
            // The server stamped the profile (a later delete cascades from it to users/{uid} + members/{uid}).
            const verb = data.created ? "created" : "linked"
            loadTenantMembers()
            if (staffId && data.uid) StaffStore.adoptAppUid(staffId, data.uid)
            memberOperationSucceeded("Staff credentials " + verb + " for " + email)
        }
        const send = function(saved) {
            if (saved) Gateway.provisionMember(request, answer)
            else answer(false, { ok: false, error: "profile-not-saved" })
        }
        // RA2c: the server reads the new profile, so its create must have landed first.
        if (Gateway.provisioningAvailable && staffId) Gateway.whenSaved("staff", staffId, send)
        else send(true)
    }

    // Map a provisionMember error code to a user-facing message.
    function _provisionErrorMessage(code) {
        switch (code) {
        case "password-required":
            return "this email needs a password (min 6 characters) to create a login."
        case "user-not-found":
            return "no account exists for that user."
        case "role-not-allowed":
        case "not-authorized":
            return "you don't have permission to assign that role."
        case "no-tenant-context":
            return "your workspace context is missing — sign in again."
        case "member-exists":
            return "this person is already on your team. Use Team members to review their role or status."
        case "not-signed-in":
            return "you're not signed in."
        case "staff-profile-required":
            return "pick the staff profile this login belongs to."
        case "staff-not-found":
            return "the staff profile is not on the server. Check the Staff list and try again."
        case "profile-not-saved":
            return "a change to that staff profile has not reached the server yet. Check your connection and try again."
        case "staff-link-taken":
            return "that login or staff profile is already linked. Check Team members, Staff profile links."
        case "invalid-staff-id":
            return "the staff profile ID is not valid."
        case "provisioning-unavailable":
            return "Login access will be enabled once the server is set up."
        default:
            return "please try again."
        }
    }

    function signOut() {
        _lastRecheckMs = 0   // the next account starts with no spacing window left by the last one
        _lastResumeMs = 0
        _profileSeq++
        checking = false
        _contextSynced = false
        profileResolved = true
        onboardingNeeded = false
        accessBlock = ""
        accessTenantName = ""
        tenantMembers = []
        membersBusy = false
        AuthStore.clear()
        AuthStore.saveSession()
        // Clear activity log to prevent cross-tenant data leakage. The log is
        // an in-memory singleton with no tenant filtering — purging on sign-out
        // is the only way to prevent Tenant A's activities from appearing in
        // Tenant B's session.
        ActivityLog.clear()
        signedOut()
    }

    // Remove the current user from the active tenant's members collection,
    // then sign them out. Their `users/{uid}` document is intentionally left
    // alone — that record may carry ownership of other tenants. Owners cannot
    // self-leave (would orphan the workspace).
    function leaveCurrentTenant() {
        if (!AuthStore.isAuthenticated || !AuthStore.uid) {
            authFailed("Not authenticated")
            return
        }
        if (!AuthStore.tenantId || AuthStore.tenantId.length === 0) {
            authFailed("No active workspace")
            return
        }
        if (AuthStore.role === "owner") {
            authFailed("Owner cannot leave their own workspace")
            return
        }
        var tid = AuthStore.tenantId
        var uid = AuthStore.uid

        // Clear the tenant pointer on the user's OWN doc FIRST. Removing only
        // the member doc isn't enough: _loadUserProfile reads the tenantId
        // from users/{uid} on the next login and would walk straight back into
        // the (now membership-less) workspace — showing no data. We read-modify
        // -write so other fields (and other-tenant ownership) are preserved.
        FirebaseService.get("users/" + uid, function(okGet, userDoc, statusGet) {
            // A users doc that could not be READ is not a missing one: writing now would replace the whole doc
            // with blanks and lose the user's profile and the other shops they own (same rule as D12). Only a
            // 404 (nothing there to lose) may go on with an empty doc.
            var missing = !okGet && statusGet === 404
            if (!missing && !(okGet && userDoc)) {
                authFailed("Could not check your account. Check your connection and try again.")
                return
            }
            var doc = missing ? {} : userDoc
            doc.tenantId = ""
            doc.tenantName = ""
            doc.role = ""
            if (Array.isArray(doc.tenants))
                doc.tenants = doc.tenants.filter(function(t) { return t !== tid })
            doc.lastUpdatedAt = new Date().toISOString()

            FirebaseService.put("users/" + uid, doc, function(okUser) {
                if (!okUser) {
                    authFailed("Failed to leave workspace")
                    return
                }
                // Then remove the membership (rules allow self-delete of a
                // non-owner membership). Sign out regardless of this result —
                // the user doc no longer points here, so the workspace is left.
                FirebaseService.remove("tenants/" + tid + "/members/" + uid, function() {
                    signOut()
                })
            })
        })
    }

    // Cascade-cleanup for a staff member that had app-login credentials.
    // Deletes Firestore docs only — the Firebase Auth user account itself
    // requires Admin SDK / Cloud Function to remove.
    // TODO: trigger a Cloud Function from here to delete the auth account.
    function cleanupStaffAuthDocs(uid) {
        if (!uid || uid.length === 0) return
        if (!AuthStore.tenantId || AuthStore.tenantId.length === 0) return
        FirebaseService.remove("tenants/" + AuthStore.tenantId + "/members/" + uid, function(okMember) {
            if (!okMember) console.warn("[AuthService] Failed to remove member doc for", uid)
        })
        FirebaseService.remove("users/" + uid, function(okUser) {
            if (!okUser) console.warn("[AuthService] Failed to remove user doc for", uid)
        })
    }

    function saveProfileSettings(phone, address, city, country, postalCode, workspaceName) {
        if (busy) return
        if (!AuthStore.isAuthenticated || !AuthStore.uid) {
            profileUpdateFailed("Not authenticated")
            return
        }

        var current = {
            phone: AuthStore.phone, address: AuthStore.address, city: AuthStore.city,
            country: AuthStore.country, postalCode: AuthStore.postalCode,
            tenantName: AuthStore.tenantName
        }
        var draft = {
            phone: phone, address: address, city: city, country: country,
            postalCode: postalCode, tenantName: workspaceName
        }
        var changeSet = ProfileSettingsMath.buildChangeSet(current, draft, AuthStore.role)
        if (changeSet.error.length > 0) {
            profileUpdateFailed(changeSet.error)
            return
        }
        if (!changeSet.hasChanges) {
            profileUpdated()
            return
        }
        if (changeSet.workspaceChanged && (!AuthStore.tenantId || AuthStore.tenantId.length === 0)) {
            profileUpdateFailed("Workspace context is unavailable")
            return
        }

        var pending = (Object.keys(changeSet.userPatch).length > 0 ? 1 : 0)
                      + (changeSet.tenantPatch !== null ? 1 : 0)
        var failureReason = ""
        busy = true
        function settled(ok, reason) {
            if (!ok && failureReason.length === 0)
                failureReason = reason
            pending -= 1
            if (pending > 0) return
            busy = false
            if (failureReason.length > 0) {
                profileUpdateFailed(failureReason)
                return
            }
            AuthStore.updateProfile(changeSet.profileState)
            profileUpdated()
        }

        if (Object.keys(changeSet.userPatch).length > 0) {
            var userPatch = Object.assign({}, changeSet.userPatch,
                                          { lastUpdatedAt: new Date().toISOString() })
            FirebaseService.patch("users/" + AuthStore.uid, userPatch, function(ok) {
                settled(ok, "Failed to update profile")
            })
        }
        if (changeSet.tenantPatch !== null) {
            var tenantPatch = Object.assign({}, changeSet.tenantPatch,
                                            { updatedAt: new Date().toISOString() })
            FirebaseService.patch("tenants/" + AuthStore.tenantId, tenantPatch, function(ok) {
                settled(ok, "Failed to update workspace name")
            })
        }
    }
}
