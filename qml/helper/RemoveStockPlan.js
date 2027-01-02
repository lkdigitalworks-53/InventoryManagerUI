.pragma library
.import "OperationKeys.js" as Keys
.import "StockMovements.js" as SM
.import "DocLimits.js" as DocLimits

// Pure planner for the atomic "remove stock" operation (P1 S2e-2b, design 2026-12-31-p1-s2e2-stock-removal-design.md).
// build() turns "these units are gone" into the op list the server applies in ONE transaction: the FIFO batch
// decreases, the product decrease with its ledger movement, and the feed row. reflect() reads the answer back.
// Nothing here reads a store or sends anything.

// Order = the order the picker shows. `help` is the plain-words line under the picker (CA-QUESTIONS F5).
var KINDS = [
    { kind: "destroyed",   label: "Destroyed",   help: "Broken, burnt or spoiled beyond use" },
    { kind: "theft",       label: "Stolen",      help: "Taken without permission" },
    { kind: "loss",        label: "Lost",        help: "Missing, and you do not know why" },
    { kind: "write_off",   label: "Written off", help: "Still here but cannot be sold: expired, faded, damaged" },
    { kind: "gift",        label: "Gift",        help: "Given away with no payment" },
    { kind: "free_sample", label: "Free sample", help: "Given to try, with no payment" }
]

// The server takes at most 200 ops; this leaves room for the product op and the feed row.
var MAX_BATCHES = 150

var TOK_STOCK = "{{$stock}}"
var _EPS = 1e-9

function _refuse(reason) { return { ok: false, reason: reason } }
function _isNum(n) { return typeof n === "number" && isFinite(n) }
function _text(v) { return typeof v === "string" ? v : "" }
// Cosmetic text is cut, never refused. Never splits a surrogate pair.
function _clip(s, n) {
    if (s.length <= n) return s
    var last = s.charCodeAt(n - 1)
    return s.substring(0, (last >= 0xD800 && last <= 0xDBFF) ? n - 1 : n)
}
// 0.3 - 0.1 - 0.1 must not leave 0.09999999999999998 to be drained as a fourth batch
function _round(n) { return Math.round(n * 1e6) / 1e6 }

function kindInfo(kind) {
    for (var i = 0; i < KINDS.length; ++i) if (KINDS[i].kind === kind) return KINDS[i]
    return null
}

// input = { key, productId, productName, stock, batches (this product's, OLDEST FIRST), kind, qty, reason }
// Returns { ok: true, key, opType: "removeStock", ops } or { ok: false, reason }.
function build(input) {
    var inp = (input && typeof input === "object") ? input : {}
    if (!Keys.isRemoveStockKey(inp.key)) return _refuse("bad-key")
    if (typeof inp.productId !== "string" || inp.productId.length === 0) return _refuse("bad-product")
    var info = kindInfo(inp.kind)
    if (info === null) return _refuse("bad-kind")
    if (!_isNum(inp.qty) || !(inp.qty > _EPS)) return _refuse("bad-quantity")
    if (!_isNum(inp.stock) || inp.qty > inp.stock + _EPS) return _refuse("not-enough-stock")

    var reason = _text(inp.reason).trim()
    if (reason.length > SM.MAX_REASON) return _refuse("reason-too-long")
    if (SM.reasonProblem(inp.kind, reason) !== "") return _refuse("reason-required")
    var name = _text(inp.productName)
    if (name.indexOf(TOK_STOCK) >= 0 || reason.indexOf(TOK_STOCK) >= 0) return _refuse("reserved-text")

    // Oldest batches first, the order sales consume them. Batches can hold less than the stock (older data): what
    // they cannot cover is removed from the product only.
    var ops = []
    var left = inp.qty
    var list = Array.isArray(inp.batches) ? inp.batches : []
    for (var i = 0; i < list.length && left > _EPS; ++i) {
        var b = list[i]
        if (!b || typeof b.batchId !== "string" || b.batchId.length === 0 || b.productId !== inp.productId
                || !_isNum(b.qtyRemaining) || !(b.qtyRemaining > _EPS)) continue
        var take = Math.min(b.qtyRemaining, left)
        left = _round(left - take)
        ops.push({ kind: "delta", entity: "stock_batch", entityId: b.batchId, deltas: { qtyRemaining: -take },
                   floors: { qtyRemaining: 0 }, clamps: {} })
    }
    if (ops.length > MAX_BATCHES) return _refuse("too-many-batches")

    ops.push({ kind: "delta", entity: "inventory", entityId: inp.productId, deltas: { stock: -inp.qty },
               floors: { stock: 0 }, clamps: {}, movements: [SM.make(inp.kind, -inp.qty, reason)] })
    var actId = "act-" + inp.key.substring(12)
    // No reason in the feed row (KNOWN-ISSUES 318): every member reads activity_log, and audit_log copies this row.
    // A theft note stays on the movement above, which only owner, admin and manager can read.
    var row = { id: actId, kind: "stock_removed", title: "Stock removed: " + _clip(name, 150),
                subtitle: info.label + " · -" + inp.qty + " · now " + TOK_STOCK + " in stock",
                entityId: inp.productId, read: false, dismissed: false }
    if (DocLimits.exceedsDoc(row)) return _refuse("too-large")
    ops.push({ kind: "mutation", entity: "activity", entityId: actId, action: "create", before: null, after: row })
    return { ok: true, key: inp.key, opType: "removeStock", ops: ops }
}

// The server's results (live or replayed) read into what the stores need. Uses only the results, never the plan,
// so it works after a relaunch. Anything that is not exactly one removal is refused.
// -> { ok: true, productId, stock, batches: [{ batchId, qtyRemaining }], activity (doc or null) } | { ok: false, detail }
function reflect(results) {
    function bad(detail) { return { ok: false, detail: detail } }
    if (!Array.isArray(results)) return bad("not-a-list")
    var out = { ok: true, productId: "", stock: NaN, batches: [], activity: null }
    var products = 0
    for (var i = 0; i < results.length; ++i) {
        var r = results[i]
        if (!r || typeof r !== "object" || !r.after || typeof r.after !== "object") return bad("entry-" + i)
        if (r.kind === "delta" && r.entity === "inventory" && _isNum(r.after.stock)) {
            products++
            out.productId = String(r.entityId)
            out.stock = r.after.stock
        } else if (r.kind === "delta" && r.entity === "stock_batch" && _isNum(r.after.qtyRemaining)) {
            out.batches.push({ batchId: String(r.entityId), qtyRemaining: r.after.qtyRemaining })
        } else if (r.kind === "mutation" && r.entity === "activity" && out.activity === null) {
            out.activity = r.after
        } else return bad("entry-" + i)
    }
    return products === 1 ? out : bad("shape")
}

// Person-facing text for a refusal made BEFORE anything is sent.
function refusalText(reason) {
    switch (reason) {
    case "bad-kind": return "Choose what happened to the stock"
    case "bad-quantity": return "Quantity must be greater than zero"
    case "not-enough-stock": return "You cannot remove more than the stock you have"
    case "reason-required": return "Add a short reason (at least " + SM.MIN_REASON_LENGTH + " characters)"
    case "reason-too-long": return "The reason is too long. Use at most " + SM.MAX_REASON + " characters"
    case "too-many-batches": return "Too many stock batches for one step. Remove fewer units at a time"
    case "too-large": return "The note is too long to save. Shorten it and try again"
    case "reserved-text": return "Remove any {{ or }} from the text and try again"
    }
    return "Could not remove stock (" + String(reason) + "). Please report this"
}
