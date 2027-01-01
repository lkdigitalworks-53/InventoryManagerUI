.pragma library
.import "OperationKeys.js" as Keys
.import "OrderAdjust.js" as OA
.import "OrderMath.js" as OM
.import "StockMovements.js" as SM
.import "AddProductPlan.js" as AP
.import "AdjustPlan.js" as AJ
.import "DocLimits.js" as DocLimits

// Pure planner for reopening a completed order as ONE operation (atomic-ops RV2). Design:
// docs/superpowers/specs/2026-12-30-reopen-order-atomic-operation-design.md (section 3: the server contract, section 7: this file).
// Not wired yet (RV3). build() gives the ops functions/lib/operationLogic.js applies in one transaction (opType reopenOrder);
// reflect() reads the answer back. Nothing here reads a store, a clock or a random source, and nothing is sent.
// Underscored AJ helpers are shared with AdjustPlan on purpose: same ledger, same server limits.

var STATUSES = ["pending", "processing"]
var HEADER_FIELDS = ["customer", "email", "phone", "orderChannel", "staffId"]
var REPAIR_NOTE = "Reopen (drift repair)"
var EPSILON = 1e-9

function _refuse(reason) { return { ok: false, reason: reason } }
function _has(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key) }
function _isNum(n) { return typeof n === "number" && isFinite(n) }
function _isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v) }
function _clone(v) { return JSON.parse(JSON.stringify(v)) }
// Units of a stored line: the server's rule (checkReopenOrder), same as DataModel._lineQty.
function _units(l) { return l.quantity !== undefined && l.quantity !== null ? l.quantity : (l.qty || 0) }
function _withQuantity(l) { var c = _clone(l); c.quantity = _units(l); return c }

function _validLine(l) {
    if (!_isObj(l) || !_isNum(l.price)) return false
    var q = _units(l)
    if (!_isNum(q) || q < 0 || Math.floor(q) !== q) return false
    if (l.consumption === undefined) return true
    if (!Array.isArray(l.consumption)) return false
    return l.consumption.every(function(c) { return _isObj(c) && (c.qtyConsumed === undefined || _isNum(c.qtyConsumed)) })
}

// What the ledger still holds for the order, per productId ("" = no product): units sold minus returned, and the
// money as the reports read it (RealisedMath: sale / return by net, tax, discountShare; price_adjust by total, tax).
function _ledgerSums(ledger, orderId) {
    var byProduct = Object.create(null)
    var hasSale = false
    for (var i = 0; i < ledger.length; ++i) {
        var e = ledger[i]
        if (e.orderId !== orderId || (e.kind !== "sale" && e.kind !== "return" && e.kind !== "price_adjust")) continue
        var key = e.productId || ""
        var s = byProduct[key] || (byProduct[key] = { qty: 0, net: 0, tax: 0, discountShare: 0 })
        if (e.kind === "price_adjust") {
            s.net += e.total || 0
            s.tax += e.tax || 0
            if (e.reason === "discount") s.discountShare -= e.total || 0
        } else {
            if (e.kind === "sale") hasSale = true
            s.qty += e.quantity || 0
            s.net += e.net || 0
            s.tax += e.tax || 0
            s.discountShare += e.discountShare || 0
        }
    }
    return { byProduct: byProduct, hasSale: hasSale }
}

// `total` split by `weights` (by `units` when the weights are all zero). The last part takes the remainder, so the
// parts always add up to `total` exactly.
function _split(total, weights, units) {
    var add = function(a, b) { return a + b }
    var w = weights.reduce(add, 0) > EPSILON ? weights : units
    var sum = w.reduce(add, 0)
    var parts = []
    var used = 0
    for (var i = 0; i < w.length; ++i) {
        var part = i === w.length - 1 ? total - used : total * (w[i] / sum)
        used += part
        parts.push(part)
    }
    return parts
}

// Money each held line gives back (positive numbers), design 7.3. `held` = [{ key, qty, alloc }].
function _lineMoney(held, sums) {
    var fields = ["net", "tax", "discountShare"]
    var money = held.map(function(h) { return { net: h.alloc.net, tax: h.alloc.tax, discountShare: h.alloc.discountShare } })
    if (!sums.hasSale) return money
    var units = held.map(function(h) { return h.qty })
    for (var f = 0; f < fields.length; ++f) {
        var name = fields[f]
        var spare = 0      // booked under a product that holds no unit any more
        var groups = Object.create(null)
        for (var i = 0; i < held.length; ++i) (groups[held[i].key] || (groups[held[i].key] = [])).push(i)
        for (var key in sums.byProduct) if (!groups[key]) spare += sums.byProduct[key][name]
        for (var k in groups) {
            var at = groups[k]
            var parts = _split(sums.byProduct[k][name], at.map(function(j) { return held[j].alloc[name] }),
                               at.map(function(j) { return held[j].qty }))
            for (var p = 0; p < at.length; ++p) money[at[p]][name] = parts[p]
        }
        if (held.length > 0) {
            var extra = _split(spare, units, units)
            for (var h = 0; h < held.length; ++h) money[h][name] += extra[h]
        }
    }
    return money
}

// input = {
//   key       from Keys.reopenOrderKey(...), made at the tap
//   order     the server image of the completed order (the compare-and-set `before`)
//   status    "pending" | "processing"
//   reason    why it is reopened, typed by the person (3 to 500 visible characters)
//   changes   optional header fields saved with the status (HEADER_FIELDS, strings)
//   now       Date.toISOString()   date  "yyyy-MM-dd"
//   ledger    the ledger entries of this order, newest first;  ledgerComplete  true only when the whole ledger was read
//   stockComplete  true only when inventory AND batches were read in full (unknown is not absent)
//   inventory { productId: { stock, category } }   batches { productId: [ { batchId, qtyRemaining } ] }
//   computeTotals(lines) -> { subtotal, discount, tax, taxBreakdown, total, itemCount }   OrdersStore.computeOrderTotals
// }
// -> { ok: true, key, opType, ops, orderAfter, txDocs, notRestocked: [name], legacyMoney, predicted: { stock, batches, created } }
//  | { ok: false, reason }  (design 7.4). A refused input builds nothing; the input is never modified.
function build(input) {
    var inp = _isObj(input) ? input : {}
    if (!Keys.isReopenOrderKey(inp.key)) return _refuse("bad-key")
    var nonce = inp.key.substring(12)
    var order = inp.order
    if (!_isObj(order) || typeof order.orderId !== "string" || order.orderId.length === 0 || !Array.isArray(order.products)
            || !order.products.every(_validLine) || (order.adjustments !== undefined && !Array.isArray(order.adjustments))) return _refuse("bad-order")
    if (order.status !== "completed") return _refuse("not-completed")
    if (STATUSES.indexOf(inp.status) < 0) return _refuse("bad-status")
    if (!AP.isIsoInstant(inp.now) || !AP.isIsoDate(inp.date)) return _refuse("bad-time")
    var changes = inp.changes === undefined || inp.changes === null ? {} : inp.changes
    if (!_isObj(changes)) return _refuse("bad-changes")
    for (var c in changes) if (HEADER_FIELDS.indexOf(c) < 0 || typeof changes[c] !== "string") return _refuse("bad-changes")
    var reason = AP.neutralisePlaceholders(typeof inp.reason === "string" ? inp.reason.trim() : "")
    if (SM.visibleLength(reason) < SM.MIN_REASON_LENGTH) return _refuse("reason-required")
    if (reason.length > SM.MAX_REASON) return _refuse("text-too-long")
    if (inp.ledgerComplete !== true || !Array.isArray(inp.ledger)) return _refuse("ledger-incomplete")
    if (inp.stockComplete !== true) return _refuse("stock-incomplete")
    if (!_isObj(inp.inventory) || !_isObj(inp.batches) || typeof inp.computeTotals !== "function") return _refuse("bad-inventory")

    var orderId = order.orderId
    var ledger = inp.ledger.filter(_isObj)
    var known = Object.create(null)      // productId -> batchId -> qtyRemaining
    for (var pid in inp.batches) {
        if (!Array.isArray(inp.batches[pid])) return _refuse("bad-inventory")
        known[pid] = Object.create(null)
        for (var b = 0; b < inp.batches[pid].length; ++b) {
            var bt = inp.batches[pid][b]
            if (!_isObj(bt) || typeof bt.batchId !== "string" || bt.batchId.length === 0) return _refuse("bad-inventory")
            known[pid][bt.batchId] = _isNum(bt.qtyRemaining) ? bt.qtyRemaining : 0
        }
    }

    // ---- the lines that hold units, and what each gives back ----
    var lines = order.products.map(_withQuantity)
    var alloc = OM.allocate({ products: lines }).perLine
    var held = []
    var unitsOf = Object.create(null)
    var i
    for (i = 0; i < lines.length; ++i) {
        if (lines[i].quantity <= 0) continue
        var key = lines[i].productId || ""
        unitsOf[key] = (unitsOf[key] || 0) + lines[i].quantity
        held.push({ line: lines[i], key: key, qty: lines[i].quantity, alloc: alloc[i] })
    }
    var sums = _ledgerSums(ledger, orderId)
    if (sums.hasSale) {
        // a ledger that disagrees with the order is stale or half written: money taken from it would be wrong
        for (var lk in sums.byProduct) if (Math.abs(sums.byProduct[lk].qty - (unitsOf[lk] || 0)) > EPSILON) return _refuse("ledger-mismatch")
        for (var uk in unitsOf) if (!sums.byProduct[uk]) return _refuse("ledger-mismatch")
    }
    var money = _lineMoney(held, sums)

    var batchOps = []
    var batchAt = Object.create(null)    // batchId -> index in batchOps, so one batch gets one delta
    var stockOf = Object.create(null)    // productId -> units going back
    var txDocs = []
    var created = []
    var predicted = { stock: {}, batches: {}, created: created }
    var notRestocked = []

    function repair(productId, qty) {
        var id = Keys.reopenRepairBatchId(nonce, created.length)
        var doc = { batchId: id, productId: productId, supplierId: "", qtyReceived: qty, qtyRemaining: qty, unitCost: 0,
                    receivedDate: inp.now, poId: "", note: REPAIR_NOTE, createdAt: inp.now, updatedAt: inp.now }
        batchOps.push({ kind: "mutation", entity: "stock_batch", entityId: id, action: "create", before: null, after: doc })
        created.push(doc)
        predicted.batches[id] = qty
    }

    for (var n = 0; n < held.length; ++n) {
        var line = held[n].line
        var qty = held[n].qty
        var productId = held[n].key
        var plan = OA.restorePlan(line.consumption || [], qty)
        var reversed = []
        for (var r = 0; r < plan.length; ++r)
            reversed.push({ batchId: plan[r].batchId, supplierId: plan[r].supplierId, qtyConsumed: -plan[r].qty, unitCost: plan[r].unitCost })

        if (productId !== "" && _has(inp.inventory, productId)) {
            if (!_isObj(inp.inventory[productId]) || !_isNum(inp.inventory[productId].stock)) return _refuse("bad-inventory")
            var uncovered = qty
            for (var q = 0; q < plan.length; ++q) {
                var batchId = plan[q].batchId
                uncovered -= plan[q].qty
                // only a batch of THIS product is credited (the server does not check that, KNOWN-ISSUES 308)
                if (!known[productId] || known[productId][batchId] === undefined) {
                    repair(productId, plan[q].qty)
                    continue
                }
                if (batchAt[batchId] === undefined) {
                    batchAt[batchId] = batchOps.length
                    batchOps.push({ kind: "delta", entity: "stock_batch", entityId: batchId, deltas: { qtyRemaining: 0 }, floors: {}, clamps: {} })
                    predicted.batches[batchId] = known[productId][batchId]
                }
                batchOps[batchAt[batchId]].deltas.qtyRemaining += plan[q].qty
                predicted.batches[batchId] += plan[q].qty
            }
            if (uncovered > 0) repair(productId, uncovered)
            stockOf[productId] = (stockOf[productId] || 0) + qty
        } else {
            var name = line.name || productId
            if (notRestocked.indexOf(name) < 0) notRestocked.push(name)
        }

        var unitPrice = line.price
        // channel and staff of the SALE being reversed: both can be edited on a completed order, and the reports must net to zero
        var booked = AJ._firstSaleEvent(ledger, orderId, productId) || order
        txDocs.push({
            txId: Keys.reopenTxId(nonce, n), kind: "return", timestamp: inp.now, date: inp.date,
            productId: productId, productName: line.name || "",
            category: AJ._stampedCategory(ledger, inp.inventory, productId, orderId),
            quantity: -qty, unitCost: 0, unitPrice: unitPrice,
            net: 0 - money[n].net, tax: 0 - money[n].tax, discountShare: 0 - money[n].discountShare, total: 0 - qty * unitPrice,
            orderId: orderId, orderChannel: booked.orderChannel || "", staffId: booked.staffId || "",
            consumption: reversed, reason: "reopened", condition: "restock", note: reason
        })
    }

    var invOps = []
    for (var sp in stockOf) {
        invOps.push({ kind: "delta", entity: "inventory", entityId: sp, deltas: { stock: stockOf[sp] }, floors: {}, clamps: {},
                      movements: [SM.make("sales_return", stockOf[sp], "Order reopened - sale reversed - order " + orderId)] })
        predicted.stock[sp] = inp.inventory[sp].stock + stockOf[sp]
    }

    // ---- the order after the reopen: a pending order holds no lineage and no "booked" ledger totals ----
    var before = _clone(order)
    var after = _clone(before)
    for (var h in changes) after[h] = changes[h]
    after.status = inp.status
    after.products = order.products.map(function(l) { var copy = _clone(l); copy.consumption = []; return copy })
    var totals = inp.computeTotals(after.products.map(_withQuantity))
    if (!_isObj(totals) || !_isNum(totals.subtotal) || !_isNum(totals.discount) || !_isNum(totals.itemCount) || !Array.isArray(totals.taxBreakdown)
        || !_isNum(totals.tax) || !_isNum(totals.total)) return _refuse("bad-inventory")
    after.subtotal = totals.subtotal
    after.discount = totals.discount
    after.tax = totals.tax
    after.taxBreakdown = totals.taxBreakdown
    after.total = totals.total
    after.items = totals.itemCount
    after.updatedAt = inp.now

    if (AJ._hasBraces(after, 0) || AJ._hasBraces(before, 0) || AJ._hasBraces(txDocs, 0) || AJ._hasBraces(created, 0)) return _refuse("reserved-text")
    if (DocLimits.exceedsDoc(after)) return _refuse("too-large")

    var ops = batchOps.concat(invOps)
    ops.push({ kind: "mutation", entity: "order", entityId: orderId, action: "update", before: before, after: after })
    for (var t = 0; t < txDocs.length; ++t)
        ops.push({ kind: "mutation", entity: "transaction", entityId: txDocs[t].txId, action: "create", before: null, after: txDocs[t] })
    if (ops.length > AJ.MAX_OPS || AJ._writeBudget(ops) > AJ.MAX_TXN_WRITES) return _refuse("too-many-ops")

    return { ok: true, key: inp.key, opType: "reopenOrder", ops: ops, orderAfter: after, txDocs: txDocs,
             notRestocked: notRestocked, legacyMoney: !sums.hasSale, predicted: predicted }
}

// The server's answer (live or replayed) as what the phone must store. No ledger row is legal: every unit was already
// returned before the reopen.
function reflect(results) {
    var r = AJ.readResults(results)
    if (!r.ok) return r
    var order = r.order
    if (order === null || order.orderId !== r.orderId || STATUSES.indexOf(order.status) < 0 || !Array.isArray(order.products))
        return AJ.badResults("order-doc")
    return r
}
