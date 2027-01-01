.pragma library

// P1 (CGST Rule 56(2)) client side of the stock-movement ledger. The SERVER builds and stamps every
// ledger row (functions/lib/movementLogic.js); the client only DESCRIBES the event: { kind, qty,
// reason }. Pure: no QML/singleton deps, so it is unit-testable and the parity test can run it in Node.
//
// MIRRORS functions/lib/movementLogic.js (KIND_DIRECTION, MAX_MOVEMENTS, MAX_REASON) and the delta
// checks in functions/lib/gatewayLogic.js validateDeltaRequest. Change both together; the Node test
// functions/test/stockMovementsParity.test.js fails when they drift.
//
// Why a client-side validator at all: the server rejects a bad `movements` with a TERMINAL 4xx. A
// terminal rejection of a queued write is parked or dropped, so a client bug here would lose a stock
// change, not just a label. Refusing before the call is queued leaves nothing half-done.

var KIND_DIRECTION = {
    opening: 1,
    receipt: 1,
    sales_return: 1,
    sale: -1,
    loss: -1,
    theft: -1,
    destroyed: -1,
    write_off: -1,
    free_sample: -1,
    gift: -1,
    adjustment: 0
}
// P1 F4a (mirror of movementLogic.js SERVER_ONLY_KINDS and STOCK_KINDS): `opening` is written only by the server, from a
// product CREATE that names it. The client never puts it in `movements` or a kind hint (validate refuses it, as the
// server does); it only says `stockKind: "opening"` on the create ("stock you already had") or `"receipt"` ("just bought").
var SERVER_ONLY_KINDS = ["opening"]
var STOCK_KINDS = ["receipt", "opening"]
var MAX_MOVEMENTS = 50
var MAX_REASON = 500
// P1 S2d-2: kinds a DERIVED row may be hinted as (mirror of movementLogic.js HINT_KINDS): the kinds that need
// neither a reason nor a stamped value. Naming loss, theft, destroyed, write_off, gift or free_sample here would
// record a reasonless, unvalued loss and bypass the S2e-1 policy, so the server refuses them.
var HINT_KINDS = ["receipt", "sales_return", "sale", "adjustment"]
// P1 S2e-1: kinds that cannot be recorded without a reason (mirror of movementLogic.js REASON_REQUIRED).
var REASON_REQUIRED = ["loss", "theft", "destroyed", "write_off", "gift"]
var MIN_REASON_LENGTH = 3
// Mirror of movementLogic.js INVISIBLE_RE (read its comment: what is and is not covered): characters that show
// nothing (whitespace, control characters, zero-width, soft hyphen, joiners, direction marks, variation selectors,
// fillers, tag characters). They do not count toward MIN_REASON_LENGTH. BMP escapes only, no `u` flag.
var _INVISIBLE_RE = /[\s\u0000-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB]|\uDB40[\uDC00-\uDFFF]/g
var EPSILON = 1e-9

function _hasKeys(obj) {
    if (!obj || typeof obj !== "object") return false
    for (var k in obj) if (Object.prototype.hasOwnProperty.call(obj, k)) return true
    return false
}

// Same floor map on both sides ({} and undefined count as equal). Compared by key and value.
function _sameFloors(a, b) {
    var fa = (a && typeof a === "object") ? a : {}
    var fb = (b && typeof b === "object") ? b : {}
    var ka = Object.keys(fa)
    if (ka.length !== Object.keys(fb).length) return false
    for (var i = 0; i < ka.length; ++i) {
        if (!Object.prototype.hasOwnProperty.call(fb, ka[i]) || fa[ka[i]] !== fb[ka[i]]) return false
    }
    return true
}

// Characters of `text` that show something (mirror of movementLogic.visibleLength).
function visibleLength(text) {
    return typeof text === "string" ? text.replace(_INVISIBLE_RE, "").length : 0
}

// P1 F1 (design 2026-12-05-p1-f1-edit-reason-to-ledger-design.md): an Edit Product that LOWERS stock needs a reason of
// MIN_REASON_LENGTH visible characters (mirror of movementLogic.checkStockReason). Numbers are read like the server's
// stockOf: anything absent or non-numeric counts as 0. "" = fine, "reason-required" = the edit must not be queued.
function _stockNum(v) { return (typeof v === "number" && isFinite(v)) ? v : 0 }
function editReasonProblem(before, after, reason) {
    if (!(_stockNum(after) - _stockNum(before) < -EPSILON)) return ""
    return visibleLength(reason) >= MIN_REASON_LENGTH ? "" : "reason-required"
}

// P1 F4a (mirror of movementLogic.checkStockKind, the TYPE half): "" when `stockKind` (what the starting stock of a new
// product is) is absent or one of STOCK_KINDS, else the server's code. A create that names something else would be refused
// with a terminal 400, so the client refuses it before it is sent.
function stockKindProblem(stockKind) {
    if (stockKind === undefined || stockKind === null) return ""
    return (typeof stockKind === "string" && STOCK_KINDS.indexOf(stockKind) >= 0) ? "" : "invalid-stock-kind"
}

// Two stock reasons of merged edits in ONE text: distinct, trimmed, joined by "; ", cut at MAX_REASON (a cut never
// leaves half of an emoji). Either side may be empty or not a string. Mirror: nothing on the server (it only
// receives the result). `a` is often a list joined by an earlier merge, so `b` is dropped when it is any one of
// a's "; " parts, not only when it equals the whole of `a` (PR #237 second sweep, KNOWN-ISSUES 253).
function joinReasons(a, b) {
    var x = (typeof a === "string") ? a.trim() : ""
    var y = (typeof b === "string") ? b.trim() : ""
    var out = x === "" ? y : (y === "" || ("; " + x + "; ").indexOf("; " + y + "; ") >= 0 ? x : x + "; " + y)
    if (out.length > MAX_REASON) {
        out = out.substring(0, MAX_REASON)
        var last = out.charCodeAt(out.length - 1)
        if (last >= 0xD800 && last <= 0xDBFF) out = out.substring(0, out.length - 1)
        out = out.trim()
    }
    return out
}

// True when this kind needs a reason before it may be recorded (the picker uses it to show the field as
// required and to keep its confirm button off).
function reasonRequired(kind) {
    return REASON_REQUIRED.indexOf(kind) >= 0
}

// "" when `reason` is enough for `kind`, else the words for the person. Counted after trim, like the server.
function reasonProblem(kind, reason) {
    if (!reasonRequired(kind)) return ""
    var text = (typeof reason === "string") ? reason.replace(_INVISIBLE_RE, "") : ""
    return text.length >= MIN_REASON_LENGTH ? "" : "Add a short reason (at least " + MIN_REASON_LENGTH + " characters)."
}

// True for a non-empty movements array (the only shape that means "explicit movements").
function hasMovements(movements) {
    return Array.isArray(movements) && movements.length > 0
}

// One movement description. `reason` is trimmed and cut to the server's limit so a long free-text
// reason can never turn a valid restock into a rejected one. valueAtCost is deliberately not sent:
// it is only meaningful for the intent kinds (loss, theft, ...) that arrive with S2e.
function make(kind, qty, reason) {
    var text = (typeof reason === "string") ? reason.trim() : ""
    if (text.length > MAX_REASON) text = text.substring(0, MAX_REASON).trim()
    return { kind: kind, qty: qty, reason: text }
}

// "" when the delta call is acceptable, else the error code. Same codes as the server where one
// exists; `movements-with-clamps` is client-only (the server's own check is the applied-delta
// mismatch, which the client cannot predict, so any clamp next to explicit movements is refused).
// `movements` undefined/null means "no explicit movements": the server derives the row. That is
// always valid here.
function validate(entity, deltas, clamps, movements) {
    if (movements === undefined || movements === null) return ""
    if (!Array.isArray(movements) || movements.length === 0) return "invalid-movements"
    if (movements.length > MAX_MOVEMENTS) return "too-many-movements"
    if (entity !== "inventory") return "movements-require-inventory"
    if (!deltas || typeof deltas.stock !== "number" || !isFinite(deltas.stock))
        return "movements-require-stock-delta"
    if (_hasKeys(clamps)) return "movements-with-clamps"

    var sum = 0
    for (var i = 0; i < movements.length; ++i) {
        var m = movements[i]
        if (!m || typeof m !== "object") return "invalid-movements"
        if (!Object.prototype.hasOwnProperty.call(KIND_DIRECTION, m.kind) || SERVER_ONLY_KINDS.indexOf(m.kind) >= 0)
            return "invalid-movement-kind"
        if (typeof m.qty !== "number" || !isFinite(m.qty) || m.qty === 0) return "invalid-movement-qty"
        var direction = KIND_DIRECTION[m.kind]
        if (direction !== 0 && (m.qty > 0 ? 1 : -1) !== direction) return "invalid-movement-qty"
        if (m.reason !== undefined && m.reason !== null
                && (typeof m.reason !== "string" || m.reason.length > MAX_REASON))
            return "invalid-movement-reason"
        if (reasonProblem(m.kind, m.reason) !== "") return "movement-reason-required"
        sum += m.qty
    }
    if (Math.abs(sum - deltas.stock) > EPSILON) return "movement-qty-mismatch"
    return ""
}

// "" when `kindHint` (the default kind of a server-derived row, P1 S2d-2) is acceptable for this delta call, else
// the server's error code. undefined/null = no hint, always fine. Call it AFTER validate(): a hint never travels
// with explicit movements (they already say everything) and only makes sense for a stock delta on inventory.
// Why it exists: a CLAMPED deduction cannot carry explicit movements (the applied quantity is only known on the
// server), but it can still say "this is a sale".
function validateKindHint(entity, deltas, movements, kindHint) {
    if (kindHint === undefined || kindHint === null) return ""
    if (typeof kindHint !== "string" || HINT_KINDS.indexOf(kindHint) < 0) return "invalid-kind-hint"
    if (hasMovements(movements)) return "kind-hint-with-movements"
    if (entity !== "inventory" || !deltas || typeof deltas !== "object"
            || !Object.prototype.hasOwnProperty.call(deltas, "stock"))
        return "invalid-kind-hint"
    return ""
}

function _hintOf(x) { return (x && typeof x.kindHint === "string") ? x.kindHint : "" }

// May two held delta calls for the same record become ONE outbox item? The server needs
// sum(movements.qty) == the delta it applies, so:
//   - neither side explicit: the old rule (sum the deltas), unchanged for stock_batch and the
//     clamped imported-order deduction;
//   - one side explicit, the other derived: NO (merging would leave part of the delta unexplained);
//   - both explicit: yes, movements concatenate, unless a clamp is present, the floors differ, or
//     the total would pass the server's per-request cap (then a second item is queued instead).
//     Floors must match because a merged item keeps ONE floor map: a sale's `stock >= 0` floor
//     would be dropped by a later restock (stock could go negative), or a restock would be rejected
//     together with a floored sale it never depended on (batch written, stock not raised).
// `a` and `b` are outbox items / calls: { movements?, clamps?, floors? }.
//   - a kind hint labels the WHOLE merged delta, so two derived calls merge only when their hints are equal
//     (none counts as equal to none): merging a "sale" with an unlabelled call would mislabel one of them.
function canCoalesce(a, b) {
    if (_hintOf(a) !== _hintOf(b)) return false
    var aExplicit = hasMovements(a && a.movements)
    var bExplicit = hasMovements(b && b.movements)
    if (!aExplicit && !bExplicit) return true
    if (aExplicit !== bExplicit) return false
    if (_hasKeys(a.clamps) || _hasKeys(b.clamps)) return false
    if (!_sameFloors(a.floors, b.floors)) return false
    return a.movements.length + b.movements.length <= MAX_MOVEMENTS
}

// Movements of two coalesced calls, in call order. Only meaningful when canCoalesce() was true.
function mergeMovements(a, b) {
    var out = hasMovements(a) ? a.slice() : []
    return hasMovements(b) ? out.concat(b) : out
}
