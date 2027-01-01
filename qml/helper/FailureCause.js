.pragma library

// Plain-language CAUSE for a failed order completion / stuck write.
// Design: docs/superpowers/specs/2026-10-13-completion-error-cause-design.md
//
// Pure: no QML, no stores, never throws. Every function returns { text, kind }
// with a non-empty `text`, so a caller can show it without a null check.
// Wording rule: never assert a cause the code cannot know. A 500 `write-rejected`
// says "usually", because the server keeps only the CLASS of the error (Q-EC-1 A).

var GENERIC_REJECT = "The server rejected this change"
var GENERIC_WRITE = "The server returned an error"

function _str(v) { return typeof v === "string" ? v.trim() : "" }

// A code is only echoed back when it is a short, plain token, so a hostile or
// garbled body can never put arbitrary text on screen.
function _safeCode(code) {
    return (typeof code === "string" && /^[a-z0-9_-]{1,40}$/i.test(code)) ? code : ""
}

// Codes that mean the app built a request the server's rules can never accept (never the user's doing,
// and retrying the same request cannot help). Includes the `mint` / placeholder codes of atomic-ops R2.
var _BUG_CODES = {
    "missing-fields": true, "unsupported-op-type": true, "invalid-request-id": true, "empty-operation": true,
    "unsupported-kind": true, "invalid-entity-id": true, "cascade-delete-not-allowed": true,
    "too-many-mints": true, "unknown-counter": true, "invalid-bind-name": true, "duplicate-bind-name": true,
    "unused-mint": true, "unbound-placeholder": true, "placeholder-not-allowed": true,
    "placeholder-entity-mismatch": true, "movement-qty-mismatch": true, "invalid-delta-bound": true,
    // R5b: the activity row of a restock (operationLogic.js checkActivityOp)
    "invalid-activity": true, "activity-stock-missing": true,
    // NO1: the structure of the new-order operation (operationLogic.js checkCreateOrder)
    "invalid-order": true,
    // AO1: the structure of the order-adjustment operation (operationLogic.js checkAdjustOrder)
    "invalid-adjustment": true,
    // RV1: the structure of the reopen operation (operationLogic.js checkReopenOrder)
    "invalid-reopen": true,
    // P1 S2e-2a: the structure of the stock-removal operation (operationLogic.js checkRemoveStock)
    "invalid-removal": true,
    // RA2c: the staff-link operation (operationLogic.js checkStaffLink). "staff-link-taken" is person-facing only for that
    // operation (StaffStore words it itself); any other write getting it back is an app problem.
    "invalid-staff-link": true, "staff-link-taken": true,
    // delta / movement / mutation validators (functions/lib/gatewayLogic.js, movementLogic.js): a request
    // the client built wrongly. functions/test/failureCauseCodes.test.js fails when the server gains a
    // code that is neither a person-facing cause below nor listed here.
    "unsupported-entity": true, "unsupported-action": true, "missing-deltas": true, "invalid-delta-value": true,
    "invalid-movements": true, "too-many-movements": true, "invalid-movement-kind": true,
    "invalid-movement-qty": true, "invalid-movement-value": true, "invalid-movement-reason": true, "movement-reason-required": true,
    "invalid-after": true,
    "movements-not-supported": true, "movements-require-inventory": true, "movements-require-stock-delta": true,
    // P1 S2d-2: the kind hint of a derived row
    "invalid-kind-hint": true, "kind-hint-with-movements": true, "kind-hint-not-supported": true,
    // P1 F4a: the `stockKind` of a product create (movementLogic.js checkStockKind)
    "invalid-stock-kind": true
}
function _isBugCode(code) { return Object.prototype.hasOwnProperty.call(_BUG_CODES, code) }
function _bug(code) {
    return { kind: "bug", text: "The server cannot accept this request. This is an app problem, please report it (" + code + ")" }
}

// An operation rejection body ({ error, opIndex, current, conflict }) as the
// server's recordOperation answers it. `name` = the product / record name the
// rejected op touches ("" when unknown).
function forRejection(rejection, name) {
    var code = (rejection && typeof rejection === "object") ? _str(rejection.error) : ""
    var who = _str(name)
    switch (code) {
    case "insufficient-quantity":
        return { kind: "stock", text: (who ? who + ": " : "") + "stock ran out before this order could complete" }
    case "conflict":
        return { kind: "conflict", text: "Another device changed this at the same time" }
    case "not-found":
        return { kind: "missing", text: "A record this order needs was deleted on another device" }
    case "operation-too-large":
        return { kind: "limit", text: "This order has too many items to complete in one step. Move some lines, or part of a line's quantity, to a second order, then complete both" }
    case "request-id-in-use":
        return { kind: "duplicate", text: "This request was already used for a different change. Try again" }
    }
    if (_isBugCode(code)) return _bug(code)
    var safe = _safeCode(code)
    return { kind: "unknown", text: safe ? GENERIC_REJECT + " (" + safe + ")" : GENERIC_REJECT }
}

// Same as forRejection, for a rejected RESTOCK operation (atomic-ops R3). A rejection writes nothing, so every
// text here may say "nothing was added". `name` = the product name ("" when unknown).
function forRestock(rejection, name) {
    var code = (rejection && typeof rejection === "object") ? _str(rejection.error) : ""
    var who = _str(name)
    switch (code) {
    case "not-found":
        return { kind: "missing", text: (who ? who + ": " : "") + "this product is no longer on the server (probably deleted on another device). Nothing was added" }
    case "conflict":
        return { kind: "conflict", text: "Another device changed this at the same time. Nothing was added. Try again" }
    case "mint-exhausted":
        return { kind: "limit", text: "The server could not reserve a new batch number. Nothing was added. Try again in a moment; if it keeps failing, please report it (mint-exhausted)" }
    case "request-id-in-use":
        return { kind: "duplicate", text: "This request was already used for a different change. Try again" }
    case "insufficient-quantity":
    case "operation-too-large":
        return _bug(code)
    }
    return forRejection(rejection, name)
}

// Same as forRejection, for a rejected ADD PRODUCT operation (atomic-ops AP2). A rejection writes nothing, so every
// text here may say "nothing was added". `name` = the typed product name ("" when unknown). An add reads no existing
// record and consumes no stock, so not-found, insufficient-quantity and operation-too-large mean an app bug.
function forAddProduct(rejection, name) {
    var code = (rejection && typeof rejection === "object") ? _str(rejection.error) : ""
    var who = _str(name)
    switch (code) {
    case "conflict":
        return { kind: "conflict", text: (who ? who + ": " : "") + "another device added something with the same number at the same time. Nothing was added. Try again" }
    case "mint-exhausted":
        return { kind: "limit", text: "The server could not reserve a new product number. Nothing was added. Try again in a moment; if it keeps failing, please report it (mint-exhausted)" }
    case "request-id-in-use":
        return { kind: "duplicate", text: "This request was already used for a different change. Try again" }
    case "not-found":
    case "insufficient-quantity":
    case "operation-too-large":
        return _bug(code)
    }
    return forRejection(rejection, name)
}

// Same as forRejection, for a rejected CREATE ORDER operation (atomic-ops NO2). A rejection writes nothing, so every
// text here may say "nothing was saved". `name` = the typed customer name ("" when unknown). A new order reads no
// existing record and consumes no stock, so not-found, insufficient-quantity and operation-too-large mean an app bug.
function forCreateOrder(rejection, name) {
    var code = (rejection && typeof rejection === "object") ? _str(rejection.error) : ""
    var who = _str(name)
    switch (code) {
    case "conflict":
        return { kind: "conflict", text: (who ? who + ": " : "") + "another device created an order with the same number at the same time. Nothing was saved. Try again" }
    case "mint-exhausted":
        return { kind: "limit", text: "The server could not reserve a new order number. Nothing was saved. Try again in a moment; if it keeps failing, please report it (mint-exhausted)" }
    case "request-id-in-use":
        return { kind: "duplicate", text: "This request was already used for a different change. Try again" }
    case "not-found":
    case "insufficient-quantity":
    case "operation-too-large":
        return _bug(code)
    }
    return forRejection(rejection, name)
}

// Same as forRejection, for a rejected ADJUST ORDER operation (atomic-ops AO2; return, exchange, quantity, price or discount
// change of a COMPLETED order). A rejection writes nothing, so the texts here may say "nothing was saved", except
// role-not-allowed (the gate runs before the replay check, so a resend of an edit that landed gets it too). `name` = the
// product the rejected op touches ("" when unknown). A conflict means the order itself changed elsewhere: the edit is refused
// and the person reopens the order, nothing is re-planned (owner answer Q-AO-4). An adjustment mints nothing, so
// mint-exhausted is an app bug here.
function forAdjustOrder(rejection, name) {
    var code = (rejection && typeof rejection === "object") ? _str(rejection.error) : ""
    var who = _str(name)
    switch (code) {
    case "conflict":
        return { kind: "conflict", text: "This order was changed on another device. Nothing was saved. Close it, open it again and redo the edit" }
    case "not-found":
        return { kind: "missing", text: "The order, a product or a stock batch this edit needs was deleted on another device. Nothing was saved" }
    case "insufficient-quantity":
        return { kind: "stock", text: (who ? who + ": " : "") + "stock ran out before this edit could be saved. Nothing was saved" }
    case "operation-too-large":
        return { kind: "limit", text: "This edit changes too many lines to save in one step. Nothing was saved. Edit fewer lines at a time" }
    case "request-id-in-use":
        return { kind: "duplicate", text: "This request was already used for a different change. Try again" }
    case "role-not-allowed":
        // AO1 D-AO-9 gate (manager and up). The gate runs BEFORE the replay check (C-AO-4), so a resend of an edit that already
        // landed answers this too: never claim "nothing was saved"; the caller re-reads the order (AdjustFlow.rereadScope).
        return { kind: "role", text: "Your role no longer allows editing completed orders. The order is being re-read from the server: check it before asking a manager to redo the edit" }
    case "no-tenant-context":
        // The membership gate also runs BEFORE the replay check: no "nothing was saved" here either (the shared access text makes no claim).
        return forAccess()
    case "mint-exhausted":
        return _bug(code)
    }
    return forRejection(rejection, name)
}

// Same as forRejection, for a rejected REMOVE STOCK operation (P1 S2e-2b). A rejection writes nothing, except that
// role-not-allowed runs before the replay check, so it must not claim that. `name` = the product ("" when unknown).
function forRemoveStock(rejection, name) {
    var code = (rejection && typeof rejection === "object") ? _str(rejection.error) : ""
    var who = _str(name)
    var lead = who ? who + ": " : ""
    switch (code) {
    case "insufficient-quantity":
        return { kind: "stock", text: lead + "the stock changed before this could be saved. Nothing was removed. Check the stock and try again" }
    case "not-found":
        return { kind: "missing", text: lead + "the product or a stock batch was deleted on another device. Nothing was removed" }
    case "conflict":
        return { kind: "conflict", text: "Another device changed this at the same time. Nothing was removed. Try again" }
    case "request-id-in-use":
        return { kind: "duplicate", text: "This request was already used for a different change. Try again" }
    case "role-not-allowed":
        return { kind: "role", text: lead + "your role no longer allows removing stock. Check the stock, then ask an owner or admin" }
    case "no-tenant-context":
        return forAccess()
    case "operation-too-large":
        return { kind: "limit", text: "Too many stock batches for one step. Nothing was removed. Remove fewer units at a time" }
    }
    return forRejection(rejection, name)
}

// The one wording for "the server refused your membership" (HTTP 403 `no-tenant-context`), shared by a
// stuck write (forWriteError) and a lock acquire (lockState below) so the two can never drift. Never
// "try again": retrying cannot help until an owner or admin restores the member.
var ACCESS_TEXT = "The server no longer accepts your access to this shop. It was most likely removed or suspended. Ask the shop owner or an admin to restore it"
function forAccess() { return { kind: "access", text: ACCESS_TEXT } }

// State name an edit dialog / bulk action keeps for a LockManager.acquire result:
// "granted" | "denied" (a real other holder) | "no-access" (membership refused, result.noAccess) |
// "error" (anything else: network, 5xx, malformed). Anything that is not clearly one of the first
// three is "error", so a junk result can never read as "someone else is editing this".
function lockState(result) {
    if (result === null || typeof result !== "object") return "error"
    if (result.granted === true) return "granted"
    if (result.noAccess === true) return "no-access"
    return result.reason === "denied" ? "denied" : "error"
}

// A failed SEND of a queued write: `code` = the 500 body's `error` string ("" when
// none), `status` = HTTP status number, or "timeout" (StuckWrites.TIMEOUT).
function forWriteError(code, status) {
    var c = _str(code)
    if (c === "write-rejected")
        return { kind: "rejected", text: "The server refused to save this. Usually a permission change, invalid data, or a record deleted elsewhere" }
    // HTTP 403 `no-tenant-context`: the gateway refused the caller's membership. Almost always the
    // member doc is gone (removed) or its status is not "active" (suspended); the same code also
    // covers an invalid role, a missing users doc and an unsafe tenant id, and the client cannot tell
    // which, so the text says "most likely" (never assert a cause the code cannot know). S2f-3.
    if (c === "no-tenant-context")
        return forAccess()
    if (c === "write-unavailable")
        return { kind: "transient", text: "The server is temporarily unavailable" }
    if (c === "write-failed")
        return { kind: "unknown", text: "The server hit an unexpected error" }
    if (status === "timeout")
        return { kind: "timeout", text: "The server did not answer in time" }
    if (typeof status === "number" && isFinite(status) && status >= 400)
        return { kind: "unknown", text: GENERIC_WRITE + " (HTTP " + Math.floor(status) + ")" }
    return { kind: "unknown", text: GENERIC_WRITE }
}
