.pragma library
.import "OperationKeys.js" as Keys
.import "OrderAdjust.js" as OA
.import "OrderMath.js" as OM
.import "StockMovements.js" as SM
.import "AddProductPlan.js" as AP
.import "DocLimits.js" as DocLimits
.import "RestockFlow.js" as RF
.import "FailureCause.js" as FC

// Pure planner for the atomic order-adjustment operation (atomic-ops AO2). Designs:
// docs/superpowers/specs/2026-11-29-adjust-order-atomic-operation-design.md (AO1: the server contract this file must satisfy,
// D-AO-1..10 and the carried requirements C-AO-1, C-AO-2) and docs/superpowers/specs/2026-12-01-ao2-adjust-order-client-plan-design.md
// (this slice).
//
// build() turns "save this edit of a COMPLETED order" (return, exchange, quantity, price or discount change) into the ops the
// server applies in ONE transaction (functions/lib/operationLogic.js, opType adjustOrder): batch restores and takes, stock
// deltas that name their movements, one ledger row per change, and the order update. It reproduces what
// DataModel._tryAdjustOrder did before AO3b as a dozen independent calls, with the same arithmetic (OrderAdjust, OrderMath), and
// refuses what that function either rejected late or let through silently. reflect() reads the server's answer back.
//
// Nothing here reads a store, a clock or a random source, and nothing is sent. Everything the plan needs is in `input`. The
// ledger rows are built here, not by TransactionStore, because TransactionStore's builders push into the store and the
// network as they build; functions/test/adjustPlan.test.js pins every key of every row against the real builders, so the two
// cannot drift apart. DataModel._tryAdjustOrder is the one caller.

var MAX_OPS = 200
// MIRRORS functions/lib/movementLogic.js MAX_TXN_WRITES and the budget formula in operationLogic.js validateOperationRequest
// (functions/test/adjustPlan.test.js pins both). The server refuses a bigger operation with `operation-too-large`, a terminal 400 that
// FailureCause shows as an app bug; refusing here gives the person the real reason before anything is sent (AO2b, D-AB-4).
var MAX_TXN_WRITES = 500
// Our own cap, not a server limit: every ledger row of one adjustment carries a copy of the reason and note, so an unbounded
// text would multiply into the request (sweep of PR #230, KNOWN-ISSUES 207).
var MAX_TEXT = 500
var REPAIR_NOTE = "Adjustment (drift repair)"

function _refuse(reason, extra) {
    var r = { ok: false, reason: reason }
    if (extra) for (var k in extra) r[k] = extra[k]
    return r
}
function _has(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key) }
function _isNum(n) { return typeof n === "number" && isFinite(n) }
function _isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v) }
function _money(x) { return Math.round(x * 100) / 100 }
function _whole(n) { return _isNum(n) && n >= 0 && Math.floor(n) === n }
// Typed free text as stored: trimmed, `{{` / `}}` neutralised (the server refuses braces in any stored string).
function _typed(s) { return AP.neutralisePlaceholders(typeof s === "string" ? s.trim() : "") }
function _clone(v) { return JSON.parse(JSON.stringify(v)) }

// true when any string inside `node` holds `{{` or `}}`. The server answers `unbound-placeholder` for it, and a refusal
// planned here costs nothing while one queued costs a stuck write.
function _hasBraces(node, depth) {
    if (depth > 12) return true
    if (typeof node === "string") return node.indexOf("{{") >= 0 || node.indexOf("}}") >= 0
    if (Array.isArray(node)) {
        for (var i = 0; i < node.length; ++i) if (_hasBraces(node[i], depth + 1)) return true
        return false
    }
    if (_isObj(node)) {
        for (var k in node) if (_hasBraces(node[k], depth + 1)) return true
    }
    return false
}

// The line key OrderAdjust.diffLines matches by.
function _lineKey(l) { return l.productId || l.name }

function _findOld(lines, productId) {
    if (!productId) return null
    for (var i = 0; i < lines.length; ++i) if (lines[i].productId === productId) return lines[i]
    return null
}

// Same as TransactionStore.firstSaleEvent over the entries given (callers pass the store's order: newest first).
function _firstSaleEvent(entries, orderId, productId) {
    for (var i = 0; i < entries.length; ++i) {
        var e = entries[i]
        if (e.kind === "sale" && e.orderId === orderId && (e.productId || "") === (productId || "")) return e
    }
    return null
}

// The SALE being reversed or corrected names channel and staff: both can be edited on a completed order, and the reports must
// net to zero under each. Newest units still out first; else the newest sale row.
// shortcut: one row per product, so units under two channels follow the newer; split the row if reports need it.
function _bookedSale(entries, orderId, productId) {
    return OM.newestHeldSale(OM.bookedUnits(productId ? entries : [], orderId, productId)) || _firstSaleEvent(entries, orderId, productId)
}

// Same as TransactionStore._stampedCategoryFor, with the live product's category as the fallback.
function _stampedCategory(entries, inventory, productId, orderId) {
    if (!productId) return ""
    for (var i = 0; i < entries.length; ++i) {
        var e = entries[i]
        if (e.kind === "sale" && e.productId === productId && e.orderId === orderId && e.category) return e.category
    }
    var p = _has(inventory, productId) ? inventory[productId] : null
    return (p && p.category) ? p.category : ""
}

// Same as TransactionStore.totalsForOrder over `entries` (already limited to one order, or not: it filters).
function totalsFromEntries(entries, orderId) {
    var net = 0, tax = 0
    if (!orderId || !Array.isArray(entries)) return { net: 0, tax: 0, total: 0 }
    for (var i = 0; i < entries.length; ++i) {
        var e = entries[i]
        if (!_isObj(e) || e.orderId !== orderId) continue
        if (e.kind === "sale" || e.kind === "return") {
            net += (e.net !== undefined && e.net !== null) ? e.net : 0
            tax += (e.tax !== undefined && e.tax !== null) ? e.tax : 0
        } else if (e.kind === "price_adjust") {
            net += (e.total || 0)
            tax += (e.tax !== undefined && e.tax !== null) ? e.tax : 0
        }
    }
    net = _money(net)
    tax = _money(tax)
    return { net: net, tax: tax, total: _money(net + tax) }
}

// Same as DataModel._tryAdjustOrder's local _lineDiscAmt.
function _lineDiscAmt(ln) {
    var gross = (ln.quantity || 0) * (ln.price || 0)
    var d
    if (ln.discountType === "percent") {
        var p = parseFloat(ln.discountValue) || 0
        if (p < 0) p = 0
        if (p > 100) p = 100
        return gross * (p / 100)
    }
    d = parseFloat(ln.discountValue) || 0
    if (d < 0) d = 0
    if (d > gross) d = gross
    return d
}

// input = {
//   key          from Keys.adjustOrderKey(...), made at the tap
//   order        the stored order exactly as the store holds it (it is the compare-and-set `before`). Must be completed.
//   newLines     the edited lines (OrderDetailDialog), whole quantities, one line per product
//   reason, condition ("" | "restock" | "damaged"), note, actorUid
//   now          Date.toISOString()   date  "yyyy-MM-dd" (the person's local day, for the new ledger rows)
//   ledger       the ledger entries of this order, in the store's order (newest first)
//   ledgerComplete  true only when the whole ledger has been read (TransactionStore.hasMore is false); the order's
//                tax and total are summed from it
//   stockComplete   true only when inventory AND batches have been read in full (InventoryStore.listComplete and no
//                StockBatchStore.hasMore). A product missing from a half-loaded store would read as DELETED (its return
//                written off, nothing restocked) and a missing batch as GONE (a cost-0 repair batch): unknown is not absent
//   inventory    { productId: { stock, taxable, taxPercent, category } } for every product of the order
//   batches      { productId: [ { batchId, supplierId, qtyRemaining, unitCost } ] } oldest first, zeroed ones included
//   computeTotals(lines) -> { subtotal, discount, tax, taxBreakdown, total, itemCount }   OrdersStore.computeOrderTotals
// }
// Returns { ok: true, noop: true }                       nothing to adjust: no row would be written (C-AO-1); send nothing
//      or { ok: true, key, opType, ops, orderAfter, txDocs, refundAmount, notRestocked: [name], legacyTotals,
//           predicted: { stock, batches, created } }
//      or { ok: false, reason, errors?, index? } with reason one of: bad-key, bad-order, not-completed, bad-time, bad-text,
//         bad-condition, text-too-long, ledger-incomplete, stock-incomplete, bad-lines, bad-inventory, product-gone, out-of-stock,
//         reserved-text, too-many-ops (more than 200 ops or more than 500 server writes), too-large. A refused input builds nothing and changes nothing (the input is never modified).
function build(input) {
    var inp = _isObj(input) ? input : {}
    if (!Keys.isAdjustOrderKey(inp.key)) return _refuse("bad-key")
    var nonce = inp.key.substring(12)
    var order = inp.order
    if (!_isObj(order) || typeof order.orderId !== "string" || order.orderId.length === 0 || !Array.isArray(order.products)) return _refuse("bad-order")
    if (order.status !== "completed") return _refuse("not-completed")
    if (!AP.isIsoInstant(inp.now) || !AP.isIsoDate(inp.date)) return _refuse("bad-time")
    if (typeof inp.reason !== "string" || typeof inp.note !== "string" || typeof inp.actorUid !== "string" || inp.actorUid.length === 0) return _refuse("bad-text")
    var condition = typeof inp.condition === "string" ? inp.condition : ""
    if (condition !== "" && condition !== "restock" && condition !== "damaged") return _refuse("bad-condition")
    if (inp.ledgerComplete !== true || !Array.isArray(inp.ledger)) return _refuse("ledger-incomplete")
    if (inp.stockComplete !== true) return _refuse("stock-incomplete")
    if (!_isObj(inp.inventory) || !_isObj(inp.batches) || typeof inp.computeTotals !== "function") return _refuse("bad-inventory")
    var orderId = order.orderId
    var now = inp.now
    var reason = _typed(inp.reason)
    var note = _typed(inp.note)
    var longText = []
    if (reason.length > MAX_TEXT) longText.push("The reason is too long. Use at most " + MAX_TEXT + " characters")
    if (note.length > MAX_TEXT) longText.push("The note is too long. Use at most " + MAX_TEXT + " characters")
    if (longText.length > 0) return _refuse("text-too-long", { errors: longText })
    var actorUid = inp.actorUid
    var ledger = []
    for (var li = 0; li < inp.ledger.length; ++li) if (_isObj(inp.ledger[li])) ledger.push(inp.ledger[li])

    // ---- the lines: whole quantities, sane prices, one line per product (diffLines keys by productId, then name) ----
    var oldLines = order.products
    var newLines = inp.newLines
    if (!Array.isArray(newLines)) return _refuse("bad-lines", { index: -1 })
    var seen = {}
    var idx
    var nameOnly = 0
    for (idx = 0; idx < oldLines.length; ++idx) {
        var ol = oldLines[idx]
        if (!_isObj(ol) || !_whole(ol.quantity) || !_isNum(ol.price)) return _refuse("bad-order")
        if (!_lineKey(ol) || _has(seen, _lineKey(ol))) return _refuse("bad-order")
        // OrderMath.allocate results are looked up by productId below (as TransactionStore.buildSaleDocs does): two lines with
        // no productId would share one entry and the second would get the first's money. One such line is safe, two are not.
        if (!ol.productId && ++nameOnly > 1) return _refuse("bad-order")
        seen[_lineKey(ol)] = true
    }
    seen = {}
    for (idx = 0; idx < newLines.length; ++idx) {
        var nl = newLines[idx]
        if (!_isObj(nl) || !_lineKey(nl) || _has(seen, _lineKey(nl))) return _refuse("bad-lines", { index: idx })
        seen[_lineKey(nl)] = true
        if (!_whole(nl.quantity) || !_isNum(nl.price) || nl.price < 0 || nl.price > RF.MAX_UNIT_COST) return _refuse("bad-lines", { index: idx })
        if (nl.discountValue !== undefined && (!_isNum(nl.discountValue) || nl.discountValue < 0)) return _refuse("bad-lines", { index: idx })
        if (nl.discountType !== undefined && nl.discountType !== "flat" && nl.discountType !== "percent") return _refuse("bad-lines", { index: idx })
    }

    var deltas = OA.diffLines(oldLines, newLines)
    var allocByPid = {}
    var alloc = OM.allocate(order)
    for (var ai = 0; ai < alloc.perLine.length; ++ai) allocByPid[alloc.perLine[ai].productId] = alloc.perLine[ai]

    // ---- stock pre-check for the added units (what _tryAdjustOrder checked, plus a deleted product, which it skipped) ----
    var errors = []
    var pi
    for (pi = 0; pi < deltas.length; ++pi) {
        var pd = deltas[pi]
        if (pd.addedQty <= 0) continue
        var label = pd.name || pd.productId
        if (!pd.productId || !_has(inp.inventory, pd.productId) || !_isObj(inp.inventory[pd.productId])) {
            errors.push(label + ": this product no longer exists, so units cannot be added")
            continue
        }
        var stockNow = inp.inventory[pd.productId].stock
        if (!_isNum(stockNow)) return _refuse("bad-inventory")
        if (stockNow < pd.addedQty)
            errors.push(label + ": not enough stock to add " + pd.addedQty + " more (only " + Math.max(0, stockNow) + " available)")
    }
    if (errors.length > 0) {
        var gone = false
        for (var ei = 0; ei < errors.length; ++ei) if (errors[ei].indexOf("no longer exists") >= 0) gone = true
        return _refuse(gone ? "product-gone" : "out-of-stock", { errors: errors })
    }

    // ---- which batches exist (a restore onto a missing one cannot be a delta) ----
    var known = {}
    var avail = {}
    var pidKey
    for (pidKey in inp.batches) {
        if (!_has(inp.batches, pidKey) || !Array.isArray(inp.batches[pidKey])) return _refuse("bad-inventory")
        for (var bi = 0; bi < inp.batches[pidKey].length; ++bi) {
            var bt = inp.batches[pidKey][bi]
            if (!_isObj(bt) || typeof bt.batchId !== "string" || bt.batchId.length === 0) return _refuse("bad-inventory")
            known[bt.batchId] = true
        }
    }

    var batchOps = []
    var invOps = []
    var txDocs = []
    var created = []
    var predicted = { stock: {}, batches: {}, created: created }
    var counts = { r: 0, s: 0, pa: 0 }
    var repairN = 0
    var refundAmount = 0
    var restock = (condition !== "damaged")
    var notRestocked = []
    var addedConsByPid = {}
    var restoreIdx = {}            // batchId -> index in batchOps, so one batch gets one delta

    function nextTx(tag) { var id = Keys.adjustTxId(nonce, tag, counts[tag]); counts[tag]++; return id }
    function repairDoc(productId, qtyReceived, qtyRemaining) {
        var id = Keys.adjustRepairBatchId(nonce, repairN++)
        var doc = { batchId: id, productId: productId, supplierId: "", qtyReceived: qtyReceived, qtyRemaining: qtyRemaining, unitCost: 0,
                    receivedDate: now, poId: "", note: REPAIR_NOTE, createdAt: now, updatedAt: now }
        batchOps.push({ kind: "mutation", entity: "stock_batch", entityId: id, action: "create", before: null, after: doc })
        created.push(doc)
        if (qtyRemaining > 0) predicted.batches[id] = qtyRemaining
        return doc
    }
    // One stock delta per product, naming its movements (D-AO-1). `signed` is the NET change; `movements` sum to it.
    function addStockDelta(productId, signed, movements) {
        invOps.push({ kind: "delta", entity: "inventory", entityId: productId, deltas: { stock: signed },
                      floors: signed < 0 ? { stock: 0 } : {}, clamps: {}, movements: movements })
        var base = _has(predicted.stock, productId) ? predicted.stock[productId] : inp.inventory[productId].stock
        predicted.stock[productId] = base + signed
    }

    // ---- per changed line, in diffLines order (the order _tryAdjustOrder used) ----
    for (var i = 0; i < deltas.length; ++i) {
        var d = deltas[i]
        var inv = (d.productId && _has(inp.inventory, d.productId) && _isObj(inp.inventory[d.productId])) ? inp.inventory[d.productId] : null

        // returned or removed units
        if (d.returnedQty > 0) {
            var line = _findOld(oldLines, d.productId)
            var consumption = line && Array.isArray(line.consumption) ? line.consumption : []
            var plan = OA.restorePlan(consumption, d.returnedQty)
            var reversed = []
            for (var p = 0; p < plan.length; ++p)
                reversed.push({ batchId: plan[p].batchId, supplierId: plan[p].supplierId, qtyConsumed: -plan[p].qty, unitCost: plan[p].unitCost })
            if (restock) {
                if (inv) {
                    var uncovered = d.returnedQty
                    for (var pr = 0; pr < plan.length; ++pr) {
                        uncovered -= plan[pr].qty
                        if (known[plan[pr].batchId] === true) {
                            if (_has(restoreIdx, plan[pr].batchId)) {
                                batchOps[restoreIdx[plan[pr].batchId]].deltas.qtyRemaining += plan[pr].qty
                            } else {
                                restoreIdx[plan[pr].batchId] = batchOps.length
                                batchOps.push({ kind: "delta", entity: "stock_batch", entityId: plan[pr].batchId,
                                                deltas: { qtyRemaining: plan[pr].qty }, floors: {}, clamps: {} })
                            }
                        } else {
                            // the original batch is gone: same repair restoreFifo made (a clearly labelled batch)
                            repairDoc(d.productId, plan[pr].qty, plan[pr].qty)
                        }
                    }
                    // pre-FIFO line, or a lineage that does not cover every returned unit: repair the rest, as topUpOldest did
                    if (uncovered > 0) repairDoc(d.productId, uncovered, uncovered)
                    addStockDelta(d.productId, d.returnedQty, [SM.make("sales_return", d.returnedQty, "Return - order " + orderId)])
                } else {
                    notRestocked.push(d.name || d.productId || "")
                }
            } else if (inv) {
                // C-AO-5 (AO2b): a damaged return is the PAIR in ONE delta: `sales_return` +N and `write_off` -N, net 0. The stock already
                // lost these units at the sale, so the number does not move; the ledger shows the unit coming back and going out as a
                // loss (CA-QUESTIONS T11). No batch credit: a damaged unit is not sellable. A deleted product has no stock doc, and a delta
                // on a missing doc is 404 for the WHOLE operation, so it gets no delta (the return row alone is written, as before).
                addStockDelta(d.productId, 0, [SM.make("sales_return", d.returnedQty, "Return - order " + orderId),
                                               SM.make("write_off", -d.returnedQty, "Returned damaged - order " + orderId)])
            }
            // The refund is what was BOOKED for these units (KNOWN-ISSUES 329, OrderMath.returnMoney).
            var got = OM.returnMoney(OM.bookedUnits(d.productId ? ledger : [], orderId, d.productId), allocByPid[d.productId], d.oldQty, d.returnedQty)
            var rNet = 0 - got.net, rTax = 0 - got.tax, rDisc = 0 - got.discountShare
            var rid = nextTx("r")
            var booked = _bookedSale(ledger, orderId, d.productId) || order
            txDocs.push({
                txId: rid, kind: "return", timestamp: now, date: inp.date,
                productId: d.productId || "", productName: d.name || "",
                category: _stampedCategory(ledger, inp.inventory, d.productId || "", orderId),
                quantity: -d.returnedQty, unitCost: 0, unitPrice: typeof d.oldPrice === "number" ? d.oldPrice : 0,
                net: rNet, tax: rTax, discountShare: rDisc, total: -(d.returnedQty * (typeof d.oldPrice === "number" ? d.oldPrice : 0)),
                orderId: orderId, orderChannel: booked.orderChannel || "", staffId: booked.staffId || "",
                consumption: reversed, reason: reason, condition: condition, note: note
            })
            refundAmount += got.net + got.tax
        }

        // added units (exchange replacement, quantity up): FIFO take, a repair batch for what the batches cannot cover
        if (d.addedQty > 0) {
            var remaining = d.addedQty
            var cons = []
            var list = _has(inp.batches, d.productId) ? inp.batches[d.productId] : []
            for (var b = 0; b < list.length && remaining > 0; ++b) {
                var bat = list[b]
                var have = _has(avail, bat.batchId) ? avail[bat.batchId] : (_isNum(bat.qtyRemaining) ? bat.qtyRemaining : 0)
                avail[bat.batchId] = have
                if (have <= 0) continue
                var take = Math.min(have, remaining)
                batchOps.push({ kind: "delta", entity: "stock_batch", entityId: bat.batchId,
                                deltas: { qtyRemaining: -take }, floors: { qtyRemaining: 0 }, clamps: {} })
                avail[bat.batchId] = have - take
                predicted.batches[bat.batchId] = have - take
                cons.push({ batchId: bat.batchId, supplierId: bat.supplierId || "", qtyConsumed: take, unitCost: bat.unitCost || 0 })
                remaining -= take
            }
            if (remaining > 0) {
                var rep = repairDoc(d.productId, remaining, 0)
                cons.push({ batchId: rep.batchId, supplierId: "", qtyConsumed: remaining, unitCost: 0 })
            }
            addStockDelta(d.productId, -d.addedQty, [SM.make("sale", -d.addedQty, "Exchange / modify - order " + orderId)])
            // the added units are taxed at the product's CURRENT setting (bug 3)
            var saleLine = { productId: d.productId, name: d.name, price: d.newPrice, quantity: d.addedQty, consumption: cons,
                             taxable: !!inv.taxable, taxPercent: inv.taxable ? (inv.taxPercent || 0) : 0 }
            var sa = OM.allocate({ products: [saleLine] }).perLine[0] || { net: d.addedQty * d.newPrice, tax: 0, discountShare: 0 }
            txDocs.push({
                txId: nextTx("s"), kind: "sale", timestamp: now, date: order.date || inp.date,
                productId: d.productId || "", productName: d.name || "", category: inv.category || "",
                quantity: d.addedQty, unitPrice: d.newPrice, net: sa.net, tax: sa.tax, discountShare: sa.discountShare,
                total: d.addedQty * d.newPrice, orderId: orderId, orderChannel: order.orderChannel || "", staffId: order.staffId || "",
                consumption: cons.slice()
            })
            addedConsByPid[d.productId] = cons
            refundAmount -= sa.net + sa.tax
        }

        // price change on the surviving units: a revenue correction, quantity 0
        if (d.oldPrice !== d.newPrice && d.newQty > 0 && d.oldQty > 0) {
            var survivingQty = Math.min(d.oldQty, d.newQty)
            var perUnitDelta = d.oldPrice - d.newPrice
            if (survivingQty > 0 && perUnitDelta !== 0) {
                var taxRate = (d.taxable && d.taxPercent > 0) ? d.taxPercent : 0
                var adj = _priceAdjustDoc(nextTx("pa"), order, orderId, ledger, inp.inventory, now, inp.date,
                                          { productId: d.productId, name: d.name }, survivingQty, perUnitDelta, reason,
                                          (note ? note + " · " : "") + "price " + d.oldPrice + "->" + d.newPrice, taxRate)
                txDocs.push(adj)
                refundAmount += -(adj.revenueDelta + adj.tax)
            }
        }
    }

    // ---- surviving consumption re-stamped on the adjusted lines, plus the lineage of added units ----
    var enriched = []
    for (var ni = 0; ni < newLines.length; ++ni) {
        var nline = newLines[ni]
        var orig = null
        for (var oi = 0; oi < oldLines.length; ++oi) if (_lineKey(oldLines[oi]) === _lineKey(nline)) { orig = oldLines[oi]; break }
        var origCons = orig && Array.isArray(orig.consumption) ? orig.consumption : []
        var oldQ = orig ? (orig.quantity || 0) : 0
        var newQ = nline.quantity || 0
        var surv = OA.survivingConsumption(origCons, Math.max(0, oldQ - newQ))
        var added = addedConsByPid[nline.productId]
        if (Array.isArray(added) && added.length > 0) surv = surv.concat(added)
        var copy = _clone(nline)
        copy.consumption = surv
        enriched.push(copy)
    }

    // ---- per-line discount: a change on surviving units, and the discount of added units (their sale row is booked gross) ----
    var newByKey = {}
    for (var nb = 0; nb < newLines.length; ++nb) newByKey[_lineKey(newLines[nb])] = newLines[nb]
    var wasByKey = {}
    for (var wb = 0; wb < oldLines.length; ++wb) wasByKey[_lineKey(oldLines[wb])] = true
    var discLines = oldLines.concat(newLines.filter(function(l) { return !_has(wasByKey, _lineKey(l)) }))
    for (var di = 0; di < discLines.length; ++di) {
        var ol2 = discLines[di]
        var nl2 = _has(newByKey, _lineKey(ol2)) ? newByKey[_lineKey(ol2)] : null
        if (!nl2) continue
        var oldQ2 = _has(wasByKey, _lineKey(ol2)) ? (ol2.quantity || 0) : 0
        var newQ2 = nl2.quantity || 0
        if (newQ2 <= 0) continue
        var oldDisc = oldQ2 > 0 ? _lineDiscAmt(ol2) : 0
        var oldPerUnitDisc = oldQ2 > 0 ? oldDisc / oldQ2 : 0
        var newPerUnitDisc = _lineDiscAmt(nl2) / newQ2
        var survQ = Math.min(oldQ2, newQ2)
        var addedQ2 = Math.max(0, newQ2 - oldQ2)
        var discDelta = survQ * (newPerUnitDisc - oldPerUnitDisc) + addedQ2 * newPerUnitDisc
        if (Math.abs(discDelta) < 0.005) continue      // C-AO-1: under half a cent changes the lines but writes no row
        var discTaxRate = (nl2.taxable && nl2.taxPercent > 0) ? nl2.taxPercent : 0
        // a line with no units before is not on the old order: its supplier lineage is on the edited lines
        var dadj = _priceAdjustDoc(nextTx("pa"), oldQ2 > 0 ? order : Object.assign({}, order, { products: enriched }), orderId, ledger, inp.inventory, now, inp.date,
                                   { productId: ol2.productId || "", name: ol2.name }, 1, discDelta, "discount",
                                   (note ? note + " · " : "") + "discount " + _money(oldDisc) + "->" + _money(_lineDiscAmt(nl2)) + " on " + ol2.name,
                                   discTaxRate)
        txDocs.push(dadj)
        refundAmount += -(dadj.revenueDelta + dadj.tax)
    }

    // C-AO-1: an adjustment with no ledger row must never be sent (the server refuses it as an app bug).
    if (txDocs.length === 0) return { ok: true, noop: true }

    // ---- the order after the edit ----
    var totals = inp.computeTotals(enriched)
    if (!_isObj(totals) || !_isNum(totals.subtotal) || !_isNum(totals.discount) || !_isNum(totals.itemCount) || !Array.isArray(totals.taxBreakdown)
        || !_isNum(totals.tax) || !_isNum(totals.total)) return _refuse("bad-inventory")
    var hasOriginalSale = false
    for (var hs = 0; hs < ledger.length; ++hs) if (ledger[hs].orderId === orderId && ledger[hs].kind === "sale") { hasOriginalSale = true; break }
    var tax = totals.tax
    var total = totals.total
    var legacyTotals = !hasOriginalSale
    if (!legacyTotals) {
        var led = totalsFromEntries(txDocs.concat(ledger), orderId)
        tax = led.tax
        total = led.total
    }
    var record = { date: now, reason: reason, condition: condition, lineDeltas: deltas, refundAmount: _money(refundAmount), note: note, actorUid: actorUid }
    var before = _clone(order)
    var was = Array.isArray(before.adjustments) ? before.adjustments : []
    var after = _clone(before)
    after.products = enriched
    after.subtotal = totals.subtotal
    after.discount = totals.discount
    after.taxBreakdown = totals.taxBreakdown
    after.items = totals.itemCount
    after.tax = tax
    after.total = total
    after.adjustments = was.concat([record])
    after.updatedAt = now

    if (_hasBraces(after, 0) || _hasBraces(before, 0) || _hasBraces(txDocs, 0) || _hasBraces(created, 0)) return _refuse("reserved-text")
    if (DocLimits.exceedsDoc(after)) return _refuse("too-large")

    var ops = batchOps.concat(invOps)
    ops.push({ kind: "mutation", entity: "order", entityId: orderId, action: "update", before: before, after: after })
    for (var t = 0; t < txDocs.length; ++t)
        ops.push({ kind: "mutation", entity: "transaction", entityId: txDocs[t].txId, action: "create", before: null, after: txDocs[t] })
    if (ops.length > MAX_OPS)
        return _refuse("too-many-ops", { errors: [FC.forAdjustOrder({ error: "operation-too-large" }, "").text + " (" + ops.length + " changes, limit " + MAX_OPS + ")"] })
    // AO2b D-AB-4: the server also counts WRITES (one doc and one audit row per op, a movement row per movement, one marker). A damaged
    // return costs two ops and two movement rows per product, so about 82 of them fill it long before 200 ops.
    var writes = _writeBudget(ops)
    if (writes > MAX_TXN_WRITES)
        return _refuse("too-many-ops", { errors: [FC.forAdjustOrder({ error: "operation-too-large" }, "").text + " (" + writes + " writes, limit " + MAX_TXN_WRITES + ")"] })

    return { ok: true, key: inp.key, opType: "adjustOrder", ops: ops, orderAfter: after, txDocs: txDocs, refundAmount: record.refundAmount,
             notRestocked: notRestocked, legacyTotals: legacyTotals, predicted: predicted }
}

// The server's write budget for an operation (operationLogic.js validateOperationRequest): 2 per op, 1 marker, and at least one
// movement row for every inventory op. No mint op is ever planned here.
function _writeBudget(ops) {
    var work = 0
    var rows = 0
    for (var i = 0; i < ops.length; ++i) {
        work++
        if (ops[i].entity === "inventory") rows += Math.max(1, Array.isArray(ops[i].movements) ? ops[i].movements.length : 0)
    }
    return 2 * work + 1 + rows
}

// One price_adjust row, built like TransactionStore.recordPriceAdjust (and returns the same two numbers as properties).
function _priceAdjustDoc(txId, order, orderId, ledger, inventory, now, date, line, survivingQty, perUnitDelta, reason, note, taxRate) {
    var revenueDelta = -(survivingQty * perUnitDelta)
    var rate = (typeof taxRate === "number" && taxRate > 0) ? taxRate : 0
    var taxDelta = revenueDelta * (rate / 100)
    var slices = line.productId ? OM.spreadLineDeltaBySupplier(order, line.productId, revenueDelta) : OM.spreadOrderDelta(order, revenueDelta, "supplierId", null)
    var booked = _bookedSale(ledger, orderId, line.productId) || order   // corrects booked units, so their channel and staff
    return {
        txId: txId, kind: "price_adjust", timestamp: now, date: date,
        productId: line.productId || "", productName: line.name || "",
        category: line.productId ? _stampedCategory(ledger, inventory, line.productId, orderId) : "",
        quantity: 0, unitCost: 0, unitPrice: -perUnitDelta, total: revenueDelta, tax: taxDelta,
        orderId: orderId, orderChannel: booked.orderChannel || "", staffId: booked.staffId || "",
        consumption: [], supplierSlices: slices, revenueDelta: revenueDelta,
        reason: reason || "modify", note: note || ""
    }
}

// The results of an order operation (adjust, reopen) sorted into what the phone must store.
// -> { ok: true, orderId, order | null, txDocs, stock, batches, created }  |  { ok: false, reason: "malformed-results", detail }
function readResults(results) {
    if (!Array.isArray(results)) return badResults("not-a-list")
    var order = null
    var orderId = ""
    var txDocs = []
    var stock = {}
    var batches = {}
    var createdDocs = []
    for (var i = 0; i < results.length; ++i) {
        var r = results[i]
        if (!_isObj(r)) return badResults("entry-" + i)
        if (r.kind === "delta") {
            if (!_isObj(r.after) || typeof r.entityId !== "string") return badResults("delta")
            if (r.entity === "inventory" && _isNum(r.after.stock)) stock[r.entityId] = r.after.stock
            else if (r.entity === "stock_batch" && _isNum(r.after.qtyRemaining)) batches[r.entityId] = r.after.qtyRemaining
            else return badResults("delta")
        } else if (r.kind === "mutation") {
            if (!_isObj(r.after) || typeof r.entityId !== "string") return badResults("mutation")
            if (r.entity === "order") {
                if (order !== null) return badResults("two-orders")
                order = r.after
                orderId = r.entityId
            } else if (r.entity === "transaction") {
                txDocs.push(r.after)
            } else if (r.entity === "stock_batch") {
                createdDocs.push(r.after)
                if (_isNum(r.after.qtyRemaining)) batches[r.entityId] = r.after.qtyRemaining
            } else return badResults("mutation")
        } else return badResults("kind-" + i)
    }
    return { ok: true, orderId: orderId, order: order, txDocs: txDocs, stock: stock, batches: batches, created: createdDocs }
}
function badResults(detail) { return { ok: false, reason: "malformed-results", detail: detail } }

// Reads the server's results for an adjustment (a live answer or a stored replay) into what the phone must store. It uses only
// what the results say, never the plan, so it works after a relaunch when the plan is gone. Anything that is not exactly one
// order update plus at least one ledger create is refused: a half-understood answer must never reach the local store.
// -> { ok: true, orderId, order, txDocs: [doc], stock: { productId: stock }, batches: { batchId: qtyRemaining }, created: [batch doc] }
//  | { ok: false, reason: "malformed-results", detail }
function reflect(results) {
    var r = readResults(results)
    if (!r.ok) return r
    var order = r.order
    if (order === null || r.txDocs.length === 0) return badResults("shape")
    if (order.orderId !== r.orderId || order.status !== "completed" || !Array.isArray(order.products) || !Array.isArray(order.adjustments) || order.adjustments.length === 0)
        return badResults("order-doc")
    return r
}
