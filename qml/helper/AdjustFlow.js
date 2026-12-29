.pragma library
.import "OperationKeys.js" as Keys
.import "RestockFlow.js" as RF
.import "FailureCause.js" as FC

// Pure decisions around the adjust-order wiring (atomic-ops AO3a). Design:
// docs/superpowers/specs/2026-12-01-ao3-adjust-order-wire-design.md. AO3b's DataModel._tryAdjustOrder stays thin and asks this
// file; every branch here runs in Node (functions/test/adjustFlow.test.js) and in tests/tst_AdjustFlow.qml. Nothing here reads a
// store, a clock or a random source: the caller passes the store lookups and the time. The answer classification and the date
// format are RestockFlow's, so the flows cannot drift.

// Decided by Taher (AO1, Q-AO-3): an edit of a completed order needs a connection. The plan reads live stock and batches, and a
// queued one could be refused later, after the screen said done.
var OFFLINE_TEXT = "Editing a completed order needs an internet connection. Connect and try again"
// Online at the tap, but the answer did not come in time: the operation stays queued; the order changes when the server answers.
var QUEUED_TEXT = "Order edit saved. The order updates when it syncs"
// The server committed something but its answer could not be read (AdjustPlan.reflect refused it): the four stores are re-read,
// and NO plain retry is offered (a new tap is a new key, so a second adjustment on top of the first).
var UNCONFIRMED_TEXT = "The server may have saved this edit, but its answer could not be read. The order is being re-read: check it before editing again"
// A resend of a request that had already landed: the stored answer may be older than the order, so it is re-read instead.
var REPLAYED_TEXT = "This edit had already been saved. The order is being re-read from the server"
var DISCARDED_TEXT = "This order edit was discarded, so nothing was saved"
// One adjustment of an order at a time: a second one planned on the same `before` would only come back as a conflict.
var BUSY_TEXT = "An edit of this order is still being saved. Wait until it syncs, then try again"
// The completion is still queued or open: the server may not hold the order as completed yet, so a plan made now is refused.
var COMPLETING_TEXT = "This order's completion is still syncing. Wait until it syncs, then edit it"
// A parked write (the server refused it, waiting for Retry or Discard) holds a record this edit needs: the edit would queue behind
// it and never be sent.
var PARKED_TEXT = "A change to this order or one of its products is stuck in the sync sheet. Retry or discard it there first. Nothing was saved"
var STOCK_INCOMPLETE_TEXT = "Still loading products and stock batches. Please wait a few seconds and try again"
// The same words DataModel._tryAdjustOrder showed before (TransactionStore.hasMore).
var LEDGER_INCOMPLETE_TEXT = "Still syncing transaction history from a recent restart — please wait a few seconds and try again."
var NOT_COMPLETED_TEXT = "Only completed orders can be adjusted"
// AO3b, owner "close and toast": the confirm sheet closes at once, so the send itself is announced.
var SENDING_TEXT = "Saving the order edit..."
var APPLIED_TEXT = "Order updated"
var NOOP_TEXT = "Nothing to change on this order"
// The server's own answers for "too big", without the planner's counts (KNOWN-ISSUES 242, owner: drop the numbers).
var _TOO_LARGE = { error: "operation-too-large" }

function _isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v) }
function _isDate(d) { return Object.prototype.toString.call(d) === "[object Date]" && !isNaN(d.getTime()) }

// The key made at the tap. "" when the clock or the random source is not usable (a missing function would throw in the middle of
// the tap and leave the busy flag set), so the planner refuses bad-key; also "" if the nonce is not a plain token (cannot happen
// with adjustOrderNonce).
function newKey(nowMs, random) {
    if (typeof random !== "function" || typeof nowMs !== "number" || !isFinite(nowMs)) return ""
    return Keys.adjustOrderKey(Keys.adjustOrderNonce(nowMs, random))
}

// How a Gateway.recordOperation callback result is treated: "applied" | "queued" | "rejected" (RestockFlow.classify).
function classify(res) {
    return RF.classify(res)
}

// Every product id the edit can touch: the order's lines, then the edited lines, each once, in that order.
function productIds(order, newLines) {
    var out = []
    var seen = {}
    var lists = [(_isObj(order) && Array.isArray(order.products)) ? order.products : [], Array.isArray(newLines) ? newLines : []]
    for (var l = 0; l < lists.length; ++l)
        for (var i = 0; i < lists[l].length; ++i) {
            var pid = _isObj(lists[l][i]) ? lists[l][i].productId : ""
            if (typeof pid === "string" && pid.length > 0 && !seen[pid]) { seen[pid] = true; out.push(pid) }
        }
    return out
}

// AdjustPlan.build's input from what the stores hold. `a` = {
//   key, order (the compare-and-set base: OrdersStore's server image, which already includes this device's queued writes, so the
//   outbox's per-record order makes it right, C-AO-3), newLines, reason, condition, note, actorUid,
//   now           a Date (the tap time; not a Date -> "" and the planner refuses bad-time instead of this file inventing one)
//   ledger        TransactionStore.forOrder(orderId) (newest first), ledgerComplete, stockComplete (the stores' own flags)
//   productOf(pid)   InventoryStore.getById: the product, or null when it is not in the (complete) list
//   batchesOf(pid)   StockBatchStore.forProduct: oldest first, zeroed ones included
//   computeTotals    OrdersStore.computeOrderTotals
// }
// A product the lookup does not return is left OUT of `inventory`: with stockComplete true, absent means deleted (AdjustPlan
// writes off its return and refuses adding units of it). Only the four fields the planner reads are copied, so nothing a store
// holds is shared with the plan. Never throws on junk: a missing piece reaches build() as junk and build() refuses it. A lookup that
// is not a function is a missing piece, NOT "every product is absent": inventory and batches are then left undefined, so build()
// refuses bad-inventory. (Read as absent, a return-only edit was planned as "every product deleted": every returned unit written
// off, no stock restored, and the server accepts that plan.)
function makeInput(a) {
    var x = _isObj(a) ? a : {}
    var inventory = {}
    var batches = {}
    var haveLookups = typeof x.productOf === "function" && typeof x.batchesOf === "function"
    var pids = haveLookups ? productIds(x.order, x.newLines) : []
    for (var i = 0; i < pids.length; ++i) {
        var pid = pids[i]
        var p = x.productOf(pid)
        if (_isObj(p)) inventory[pid] = { stock: p.stock, taxable: !!p.taxable, taxPercent: p.taxPercent, category: p.category || "" }
        var list = x.batchesOf(pid)
        var copy = []
        if (Array.isArray(list))
            for (var b = 0; b < list.length; ++b) {
                var bt = list[b]
                if (!_isObj(bt)) { copy.push(bt); continue }        // build() refuses a junk batch (bad-inventory)
                copy.push({ batchId: bt.batchId, supplierId: bt.supplierId, qtyRemaining: bt.qtyRemaining, unitCost: bt.unitCost })
            }
        batches[pid] = copy
    }
    var okNow = _isDate(x.now)
    return {
        key: x.key, order: x.order, newLines: x.newLines,
        reason: x.reason, condition: x.condition, note: x.note, actorUid: x.actorUid,
        now: okNow ? x.now.toISOString() : "", date: okNow ? RF.localDate(x.now) : "",
        ledger: x.ledger, ledgerComplete: x.ledgerComplete === true, stockComplete: x.stockComplete === true,
        inventory: haveLookups ? inventory : undefined, batches: haveLookups ? batches : undefined, computeTotals: x.computeTotals
    }
}

// Why the edit cannot start yet, or "" when it can. Checked BEFORE planning, so nothing is built for a busy order.
//   liveBusy          this device is still waiting on a live answer for an edit of this order
//   adjustQueued      an adjustOrder operation for this order is in the outbox (waiting, in flight or parked)
//   completionQueued  a completeOrder operation for this order is in the outbox, or its completion is still open
function guardText(flags) {
    var f = _isObj(flags) ? flags : {}
    if (f.liveBusy === true || f.adjustQueued === true) return BUSY_TEXT
    if (f.completionQueued === true) return COMPLETING_TEXT
    return ""
}

// The records a plan's ops touch, each once, in op order: the caller asks OutboxStore.hasParkedForEntity for each and refuses
// with PARKED_TEXT when one is parked (the operation would wait behind the park forever). A record the plan CREATES (`create` with
// no `before`: its id carries this edit's own nonce) cannot be parked yet, so it is left out: fewer outbox scans, same answer.
function opRecords(ops) {
    var out = []
    var seen = {}
    if (!Array.isArray(ops)) return out
    for (var i = 0; i < ops.length; ++i) {
        var op = ops[i]
        if (!_isObj(op) || typeof op.entity !== "string" || typeof op.entityId !== "string") continue
        if (op.action === "create" && (op.before === null || op.before === undefined)) continue
        var k = op.entity + "/" + op.entityId
        if (seen[k]) continue
        seen[k] = true
        out.push({ entity: op.entity, entityId: op.entityId })
    }
    return out
}

function _joined(errors) {
    if (!Array.isArray(errors)) return ""
    var parts = []
    for (var i = 0; i < errors.length; ++i) if (typeof errors[i] === "string" && errors[i].length > 0) parts.push(errors[i])
    return parts.join("\n")
}

// Person-facing text for a refusal made BEFORE anything is queued (AdjustPlan.build's reasons). `names` = the edited lines'
// names in order (for bad-lines). The reasons a person can act on have their own words; the planner's own `errors` are already
// person-facing and are shown as they are. The rest are app problems (the dialog guarantees them) and ask for a report.
function refusalText(plan, names) {
    var p = _isObj(plan) ? plan : {}
    var listed = _joined(p.errors)
    switch (p.reason) {
    case "not-completed": return NOT_COMPLETED_TEXT
    case "ledger-incomplete": return LEDGER_INCOMPLETE_TEXT
    case "stock-incomplete": return STOCK_INCOMPLETE_TEXT
    // The planner gives bad-text for an empty actor AND for a reason or note that is not a string: the text names both, so a person is
    // never sent to sign in again for something only the app can fix.
    case "bad-text": return "Could not read the reason, the note or who is making this edit. Sign out and sign in again, then retry. Still failing? Please report this"
    case "reserved-text": return "Remove any {{ or }} from the reason and the note, then try again"
    case "too-large": return "This order has grown too large to save one more edit. Nothing was saved. Please report this"
    case "too-many-ops": return FC.forAdjustOrder(_TOO_LARGE, "").text     // the caller logs plan.errors (the counts)
    case "text-too-long":
    case "product-gone":
    case "out-of-stock":
        if (listed.length > 0) return listed
        break
    case "bad-lines":
        if (typeof p.index === "number" && p.index >= 0) {
            var n = (Array.isArray(names) && typeof names[p.index] === "string" && names[p.index].length > 0) ? " (" + names[p.index] + ")" : ""
            return "Line " + (p.index + 1) + n + ": the quantity must be a whole number of 0 or more, the price at most "
                + RF.MAX_UNIT_COST + " and the discount a valid amount"
        }
        return "The edited lines could not be read. Close the order, open it again and redo the edit"
    }
    return "Could not save the order edit (" + String(p.reason) + "). Please report this"
}

// The product an operation rejection points at (the server's `opIndex` into the ops sent), for the "<name>: stock ran out" text.
// "" when the ops are gone (a relaunch) or the op is not a product's.
function productAt(rejection, ops) {
    if (!_isObj(rejection) || typeof rejection.opIndex !== "number" || !Array.isArray(ops)) return ""
    var op = ops[rejection.opIndex]
    return (_isObj(op) && op.entity === "inventory" && typeof op.entityId === "string") ? op.entityId : ""
}

// Text for a server rejection the person is waiting on. `name` = the product the rejection points at ("" when unknown).
function failureText(rejection, name) {
    if (_isObj(rejection) && rejection.discarded === true) return DISCARDED_TEXT
    return FC.forAdjustOrder(rejection, name).text
}

// Answers the server gives BEFORE it looks at the request id (membership, role gate): a resend of an edit that already landed gets
// them too (C-AO-4), so "was not saved" would be a guess for these.
var _GATE_CODES = { "role-not-allowed": true, "no-tenant-context": true }

// The same for a rejection that arrives after the person left (queued, relaunch): "" when they discarded it on purpose.
function deferredFailureText(rejection, name) {
    if (_isObj(rejection) && rejection.discarded === true) return ""
    var gate = _isObj(rejection) && typeof rejection.error === "string" && Object.prototype.hasOwnProperty.call(_GATE_CODES, rejection.error)
    return (gate ? "A queued order edit could not be confirmed. " : "A queued order edit was not saved. ") + failureText(rejection, name)
}

// Which stores to read again after an outcome, so the next attempt plans on what the server holds.
// outcome: "applied" | "queued" | "replayed" | "unconfirmed" | a rejection object ({ error, discarded? }).
// -> { orders, inventory, batches, ledger } booleans
//   replayed / unconfirmed   all four: the stored answer is stale, or could not be read, and the edit may have landed
//   conflict                 the order (the local base is stale; "open it again" must show the server's order)
//   not-found                the order, products and batches (something this edit needed was deleted)
//   insufficient-quantity    products and batches (the local stock was higher than the server's)
//   role-not-allowed         all four (C-AO-4: the role gate runs before the replay check, so a resend of an edit that DID land
//                            answers 403 too; only a re-read can tell)
//   anything else            nothing (applied is reflected from the answer; queued has no answer yet; a discard or an app bug
//                            changed nothing on the server)
function rereadScope(outcome) {
    var none = { orders: false, inventory: false, batches: false, ledger: false }
    var all = { orders: true, inventory: true, batches: true, ledger: true }
    if (outcome === "replayed" || outcome === "unconfirmed") return all
    if (!_isObj(outcome) || outcome.discarded === true) return none
    switch (outcome.error) {
    case "conflict": return { orders: true, inventory: false, batches: false, ledger: false }
    case "not-found": return { orders: true, inventory: true, batches: true, ledger: false }
    case "insufficient-quantity": return { orders: false, inventory: true, batches: true, ledger: false }
    case "role-not-allowed": return all
    }
    return none
}

// The toast after the edit was accepted (status "applied" | "queued" | "replayed" | "unconfirmed"). `notRestocked` = the plan's
// names of products that no longer exist, whose returned units were written off (Q-AJ-2, owner: say so). "" = nothing to say.
function doneText(status, notRestocked) {
    if (status === "queued") return QUEUED_TEXT
    if (status === "unconfirmed") return UNCONFIRMED_TEXT
    if (status === "replayed") return REPLAYED_TEXT
    if (status !== "applied" || !Array.isArray(notRestocked)) return ""
    var names = []
    for (var i = 0; i < notRestocked.length; ++i) {
        var s = typeof notRestocked[i] === "string" && notRestocked[i].length > 0 ? notRestocked[i] : "a deleted product"
        if (names.indexOf(s) < 0) names.push(s)
    }
    if (names.length === 0) return ""
    return "Saved. Not put back in stock, because the product no longer exists: " + names.join(", ")
}
