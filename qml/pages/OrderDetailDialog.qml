import QtQuick
import QtQuick.Controls as QQC
import QtQuick.Layouts

import "../components"
import "../helper"
import "../helper/OrderMath.js" as OrderMath
import "../helper/FailureCause.js" as FailureCause
import "../helper/OrderAdjust.js" as OrderAdjust
import "../helper/StaffPicker.js" as StaffPicker
import "../helper/EditOrderPicker.js" as Edit
import "../helper/NewOrderPicker.js" as NP
import "../helper/OrderFlow.js" as OrderFlow
import "../model"

// Order detail / edit — bottom sheet. Live product table with qty editing,
// totals (subtotal / GST 18% / total), product picker. Public contract:
// signal orderUpdated(orderId)
// openFor(id)
// property string orderId, int orderIndex
BottomSheet {
    id: dlg

    // RA2b-1: a completed order is view only for a role without adjustOrders (the server refuses every such write).
    readonly property bool viewOnly: _orderStatus === "completed" && !AuthStore.canAdjustOrders
    sheetTitle: (viewOnly ? "Order " : "Edit order ") + (orderId.length > 0 ? "#" + orderId : "")
    holdsRefresh: true   // edit form: the background list refresh waits while it is open
    primaryAction: viewOnly ? "" : "Save changes"
    secondaryAction: "Close"

    signal orderUpdated(string orderId)

    // Emitted when a COMPLETED order's lines changed — Main.qml shows the
    // confirm-on-save sheet (reason + condition) and routes to logic.adjustOrder.
    // newLines each carry their own per-line discountType/discountValue.
    signal adjustRequested(string orderId, var newLines, var originalLines)
    property string _orderStatus: ""
    property var _originalLines: []
    // True when the opened order never stored a products array (a very old order). Save then sends neither `items` nor
    // `products`: writing [] would zero the order's total and items (Edit.lineFields; PR #202 sweep F2).
    property bool _noLinesStored: false
    // What the detail fields showed at open (_detailsKey): an item edit of a completed order saves the lines only.
    property string _openDetails: ""
    function _detailsKey() {
        return JSON.stringify([customerField.text, emailField.text, phoneField.text, statusCombo.currentIndex,
                               channelCombo.currentIndex, staffCombo.currentIndex > 0 ? _staffIds[staffCombo.currentIndex] : ""])
    }

    property string orderId: ""
    property int orderIndex: -1

    // Component 2 (async-write-sequencing design §4/§7.1): a lock is
    // acquired in the background as soon as the dialog opens (viewing is
    // never gated — only _save() checks this) and released whenever the
    // dialog closes, however it closes (onClosed already covers Save,
    // Cancel, and tap-outside uniformly). "pending" is the brief window
    // before the acquire call's response comes back; _save() treats it as
    // not-yet-safe-to-save rather than silently proceeding OR falsely
    // reporting someone else holds it. "error" (added 2026-07-29, found via
    // a real bug report) is distinct from "denied" — it means we couldn't
    // get a real answer at all (network issue, endpoint not deployed),
    // not that someone else genuinely has it. Conflating the two showed a
    // lone tester "someone else is editing this" when nobody else was.
    property string _lockState: "pending" // "pending" | "granted" | "denied" | "no-access" | "error"
    property var _lockHolder: null
    // Set right before dlg.close() when handing the lock off to
    // ConfirmReturnSheet (see the linesChanged branch in _save() below) so
    // onClosed skips its normal release — ConfirmReturnSheet now owns it and
    // releases when IT closes. Reset immediately after being read.
    property bool _lockHandoffPending: false

    ListModel { id: products }

    // Mirror of StaffStore for the picker (filtered to active members).
    // Index 0 is the empty "(no staff)" row.
    property var _staffIds: [""]
    property var _staffLabels: [qsTr("Sold by (none)")]
    function _refreshStaff(preferredId) {
        // The order's current attribution stays selectable even when that
        // staff member was deleted (label from the tombstone) or is not
        // active — see StaffPicker.build.
        var built = StaffPicker.build(StaffStore.staff, preferredId, {
            noneLabel: qsTr("Sold by (none)"),
            unnamedLabel: qsTr("(unnamed)"),
            removedLabel: qsTr("(removed)"),
            labelFor: function(id) { return StaffStore.displayName(id) }
        })
        _staffIds = built.ids
        _staffLabels = built.labels
        if (typeof staffCombo !== "undefined") {
            staffCombo.model = built.labels
            staffCombo.currentIndex = built.index
        }
    }

    property real _subtotal: 0
    property real _discount: 0
    property real _tax: 0
    property var _taxBreakdown: []
    property real _total: 0

    function _lineItemArray() {
        var arr = []
        for (var i = 0; i < products.count; ++i) {
            var pr = products.get(i)
            arr.push({ productId: pr.productId, name: pr.name, price: pr.price,
                         quantity: pr.quantity,
                         discountType: pr.discountType === "percent" ? "percent" : "flat",
                         discountValue: pr.discountValue || 0,
                         taxable: !!pr.taxable, taxPercent: pr.taxPercent || 0 })
        }
        return arr
    }

    // Normalized {id, q, p, dt, dv} per line for change detection (qty, price, or
    // per-line discount changed, line added or removed).
    function _lineKeys(lines) {
        var out = []
        for (var i = 0; i < lines.length; ++i)
            out.push({ id: lines[i].productId || lines[i].name, q: lines[i].quantity,
                         p: lines[i].price,
                         dt: lines[i].discountType === "percent" ? "percent" : "flat",
                         dv: lines[i].discountValue || 0 })
        return out
    }

    // Find a line in the captured original-order snapshot (_originalLines) by
    // productId. Used by the completed-order stock guard to know how many
    // units a line already held before this edit. productId-only: names can
    // duplicate across distinct products, so a name-based fallback here would
    // risk matching the wrong line's booked quantity/tax. Ids match as STRINGS,
    // the same way the product picker matches them (EditOrderPicker.originalOf):
    // an order line may hold a numeric id, and two matchers that disagree would
    // book a re-added line at the booked tax but forecast and guard it as new.
    function _findOriginalLine(productId) { return Edit.originalOf(_originalLines, productId) }

    function recomputeSubtotal() {
        var lineArr = _lineItemArray()
        var t = OrdersStore.computeOrderTotals(lineArr)
        _subtotal = t.subtotal
        _discount = t.discount
        _tax = t.tax
        // Force reference change so the Repeater rebuilds even when
        // computeOrderTotals returns a structurally-equal array.
        _taxBreakdown = []
        _taxBreakdown = t.taxBreakdown.slice()
        _total = t.total
        // Completed order: forecast mixed-vintage tax — units present at
        // completion keep their BOOKED rate (time-of-supply); units added in this
        // edit are taxed at the product's CURRENT rate. The re-added line stores
        // the BOOKED rate, so the current rate is resolved from inventory and
        // passed explicitly. This matches what the ledger books on Save (and what
        // the Analysis reports show). Pending orders keep the single-rate total.
        if (_orderStatus === "completed") {
            var vintageTax = 0
            var dominantRate = 0   // the rate the user most recently applied (for the row label)
            for (var i = 0; i < lineArr.length; ++i) {
                var ln = lineArr[i]
                var booked = _findOriginalLine(ln.productId)
                var inv = ln.productId ? InventoryStore.getById(ln.productId) : null
                var curRate = (inv && inv.taxable) ? (inv.taxPercent || 0) : 0
                vintageTax += OrderMath.lineTax(ln, {
                        originalQty: booked ? (booked.quantity || 0) : 0,
                        bookedRate: (booked && booked.taxable) ? (booked.taxPercent || 0) : 0,
                        currentRate: curRate })
                if (curRate > dominantRate) dominantRate = curRate
            }
            vintageTax = Math.round(vintageTax * 100) / 100
            _tax = vintageTax
            // One combined Tax row (per design): the forecast figure, labelled
            // with the dominant current rate; hidden when zero.
            _taxBreakdown = vintageTax > 0 ? [{ rate: dominantRate, amount: vintageTax }] : []
            _total = Math.round((t.subtotal - t.discount + vintageTax) * 100) / 100
        }
        // The sheet re-reads when this changes (picker v2, S4). The hooks themselves read the live rows (_pickerLinesNow).
        _pickerLines = Edit.linesOf(lineArr)
    }

    // ---- Product picker (picker v2, slice S4) ----
    // The sheet knows no store: everything it reads comes in through these. What may be added, how much, with which tax
    // and whether a pending order is still small enough to complete is decided in EditOrderPicker.js, NewOrderPicker.js
    // and the sheet's helpers (tested, Skill 83); this file only wires them. The guards that HIDE a product are the same
    // as in New Order (design D2): a batch-id mint outstanding, a restock queued, a queued or parked edit. No isDeleting
    // hook: a deleted product leaves the catalog at once (ProductPickability.js header).
    // _pickerLines is the notifier for the sheet's `orderLines` binding; every decision reads the rows themselves
    // (_pickerLinesNow), so a stale copy can never decide anything.
    property var _pickerLines: []
    function _pickerLinesNow() { return Edit.linesOf(_lineItemArray()) }
    // The order's SAVED status and its lines at completion: the stock formula and the booked-tax rule need both.
    function _pickerCtx() { return { status: dlg._orderStatus, original: dlg._originalLines } }
    readonly property var _pickerLookup: ({
        productOf: function(id) { return InventoryStore.getById(id) },
        batchesOf: function(id) { return StockBatchStore.forProduct(id) }
    })
    // Scope of ONE sheet build (S5d, plan S5d-D1/D4): the rows of the order are read from the ListModel ONCE (they were read
    // twice per product), indexed, and the two hooks below read the index in between. Outside a build, or when beginBuild
    // threw before the scope was made, they read the live rows as before. The scope is set LAST and cleared FIRST: it is
    // the gate. Plain properties, not an object mutated in place.
    property var _buildLines: null
    property var _buildCtx: null
    property var _buildScope: null
    readonly property var _pickerHooks: ({
        hasPendingMint: function(id) { return StockBatchStore.hasPendingMint(id) },
        hasQueuedRestock: function(id) { return InventoryStore.hasQueuedStockChange(id) },
        unsyncedState: function(id) { return InventoryStore.syncStateOf(id) },
        hasPrice: function(p) { return NP.priceOf(p) !== null },
        beginBuild: function() { const lines = dlg._pickerLinesNow(), ctx = dlg._pickerCtx(); dlg._buildLines = lines; dlg._buildCtx = ctx; dlg._buildScope = Edit.scopeOf(lines, ctx) },
        endBuild: function() { dlg._buildScope = null; dlg._buildCtx = null; dlg._buildLines = null },
        inOrderQty: function(id) { return dlg._buildScope ? NP.cartQty(dlg._buildLines, id, dlg._buildScope.cart) : NP.cartQty(dlg._pickerLinesNow(), id) },
        availableFor: function(p) { return dlg._buildScope ? Edit.availableFor(p, dlg._buildLines, dlg._buildCtx, dlg._buildScope) : Edit.availableFor(p, dlg._pickerLinesNow(), dlg._pickerCtx()) },
        commitCheck: function(plan) { return Edit.commitCheck(dlg._pickerLinesNow(), plan, dlg._pickerCtx(), dlg._pickerLookup) }
    })
    // Every counter the hooks read; each only grows, so the sum changes whenever one does and the open sheet re-reads
    // (Skill 78). Same four as New Order (NOW-04).
    readonly property int _pickerRevision: InventoryStore.revision + StockBatchStore.revision
                                           + StockBatchStore.mintRevision + OutboxStore.revision

    // The plan from the sheet: add N more, never remove (design D4). applyPlan re-reads each product at this moment and
    // clamps or refuses, so the order never holds more than the stock allows. Existing rows get a new quantity only;
    // new rows get the booked or the current tax (EditOrderPicker.seedOf). What was not added is a toast (same as New
    // Order), and a stale stock message from an earlier Save is cleared.
    function _applyPicked(plan) {
        const res = Edit.applyPlan(_pickerLinesNow(), plan, _pickerCtx(), _pickerLookup)
        for (let i = 0; i < res.sets.length; ++i)
            products.setProperty(res.sets[i].index, "quantity", res.sets[i].quantity)
        for (let j = 0; j < res.appends.length; ++j)
            products.append(Object.assign({ priceError: "", discountError: "" }, res.appends[j]))
        recomputeSubtotal()
        stockErrorLabel.text = ""
        const note = NP.skippedNote(res.skipped)
        if (note.length > 0) Toast.show(note)
    }

    function openFor(id) {
        orderId = id
        // Defensive reset, mirroring _lockState's own reset below — busy
        // should already be false here (the sheet can't close while busy,
        // so re-opening mid-save shouldn't be reachable), but a stuck
        // `true` would silently disable Save for whatever order opens next.
        busy = false
        _pendingSaveOrderId = ""

        var allOrders = OrdersStore.orders
        var o = null
        for (var i = 0; i < allOrders.length; ++i)
            if (allOrders[i].orderId === id) { o = allOrders[i]; break }
        if (!o) return

        // Seed status + the original-lines snapshot first: the picker's stock formula and booked-tax rule
        // (_pickerCtx) read BOTH.
        _orderStatus = String(o.status || "")
        _originalLines = (o.products || []).map(function(lp) {
            return { productId: lp.productId || "", name: lp.name, price: lp.price,
                quantity: lp.quantity,
                discountType: lp.discountType === "percent" ? "percent" : "flat",
                discountValue: parseFloat(lp.discountValue) || 0,
                // Booked tax — used to re-seed a re-added line on a COMPLETED
                // order at its time-of-supply rate, not the product's current one.
                taxable: !!lp.taxable,
                taxPercent: lp.taxPercent || 0,
                consumption: lp.consumption || [] }
        })

        customerField.text = o.customer
        emailField.text = o.email || ""
        phoneField.text = o.phone || ""
        statusCombo.currentIndex = ["pending","processing","completed"].indexOf(String(o.status))
        if (statusCombo.currentIndex < 0) statusCombo.currentIndex = 0

        // Channel + staff: pre-fill from the existing order. The channel
        // string is matched against the configured list — when the order
        // referenced a channel that's since been removed, the picker falls
        // back to the default index so save doesn't accidentally clear the
        // value.
        // Keep channelCombo's declarative `model: OrderChannelStore.channels`
        // binding intact (don't reassign .model) so the dropdown reflects
        // add/remove changes live. Only set the selected index.
        var chIdx = OrderChannelStore.channels.indexOf(o.orderChannel || "")
        channelCombo.currentIndex = chIdx >= 0 ? chIdx : OrderChannelStore.indexOfDefault()
        dlg._refreshStaff(o.staffId || "")

        products.clear()
        // An order that HAS a products array (even empty, e.g. after a full
        // return) shows exactly those lines. An order that never stored a
        // products array (very old; picker v2 S5b removed the seed that invented
        // two lines for it, KNOWN-ISSUES 30) opens with no lines.
        if (Array.isArray(o.products)) {
            for (var j = 0; j < o.products.length; ++j) {
                var lp = o.products[j]
                var inv = lp.productId ? InventoryStore.getById(lp.productId) : null
                var taxable = lp.taxable !== undefined ? !!lp.taxable : (inv ? !!inv.taxable : false)
                var taxPercent = lp.taxPercent !== undefined && lp.taxPercent !== null
                        ? Number(lp.taxPercent)
                        : (inv && taxable ? Number(inv.taxPercent || 0) : 0)
                products.append({
                                    productId: lp.productId || "",
                                    name: lp.name,
                                    price: lp.price,
                                    quantity: lp.quantity,
                                    discountType: lp.discountType === "percent" ? "percent" : "flat",
                                    discountValue: parseFloat(lp.discountValue) || 0,
                                    taxable: taxable,
                                    taxPercent: isNaN(taxPercent) ? 0 : taxPercent,
                                    // Why the last typed price / discount was refused ("" = none). A row role, so it moves and
                                    // dies with its row; never saved (_lineItemArray and _save pick their fields).
                                    priceError: "",
                                    discountError: ""
                                })
            }
        }
        _noLinesStored = !Array.isArray(o.products)
        _openDetails = _detailsKey()
        recomputeSubtotal()
        stockErrorLabel.text = ""

        // Acquire in the background — the dialog opens and shows the order
        // immediately either way (reads are never gated). Only _save()
        // actually checks _lockState; a denial here just means Save will
        // report it when the user gets there, not that viewing is blocked.
        _lockState = "pending"
        _lockHolder = null
        var openedOrderId = id
        if (!viewOnly) {   // a viewer must not lock a manager out of the order
            LockManager.acquire("order", id, function(result) {
                if (dlg.orderId !== openedOrderId) return // dialog moved on to a different order
                _lockState = FailureCause.lockState(result)
                _lockHolder = result.holder
            })
        }

        open()
    }

    // Clear all per-order edit state when the dialog closes (Save, Cancel, or
    // tap-outside) so a cancelled edit never bleeds into the next order opened —
    // notably the available-stock count, which derives from products +
    // _originalLines + _orderStatus.
    onClosed: {
        picker.close()   // a picker still fading out must not outlive the order it was reading
        if (_lockHandoffPending) {
            _lockHandoffPending = false // ConfirmReturnSheet now owns this lock
        } else {
            LockManager.release("order", orderId)
        }
        _lockState = "pending"
        _lockHolder = null
        products.clear()
        _pickerLines = []   // the sheet's notifier must not keep the closed order's rows
        _originalLines = []
        _noLinesStored = false
        _orderStatus = ""
        stockErrorLabel.text = ""
    }

    // review I4: fires from _save() when the user taps Save while not
    // granted. Doesn't auto-continue the save on success — deliberately
    // requires a second tap, so a slow/late acquire response can never save
    // on the user's behalf without them re-confirming. Same
    // openedOrderId guard as the initial acquire in onOpened, for the same
    // reason: the dialog may have moved on to a different order by the time
    // this resolves.
    function _retryLockAcquire() {
        if (_lockState === "granted") return
        var openedOrderId = orderId
        LockManager.acquire("order", orderId, function(result) {
            if (dlg.orderId !== openedOrderId) return
            _lockState = FailureCause.lockState(result)
            _lockHolder = result.holder
        })
    }

    onPrimaryClicked: _save()

    // Which orderId the in-flight save below is for — read by the
    // Connections block further down to tell a genuine completion ack
    // for THIS save apart from logic.orderUpdated/orderCompletionFailed
    // firing for some unrelated order elsewhere in the app (both signals
    // are on the shared `logic` dispatcher, not scoped to this dialog).
    property string _pendingSaveOrderId: ""

    // The save-time stock check, one sentence per product that holds more than the stock allows. Pending order: the whole
    // units on hand. COMPLETED order: its original units already left stock at completion, so on-hand plus those units;
    // a return or reduction never trips it, even when on-hand is now low. Same ceiling as the sheet and the + stepper
    // (EditOrderPicker.ceilingFor, picker v2 S5b). A product that left the catalog is skipped here and refused by
    // completion later (KNOWN-ISSUES 6, 28c).
    function _stockErrors() {
        return Edit.stockShortfalls(_pickerLinesNow(), _pickerCtx(), _pickerLookup.productOf).map(Edit.shortfallText)
    }

    // ---- The price and discount fields (NO3c; the decisions are OrderFlow's, shared with New Order) ----
    // The ₹/% pill takes no focus, and a button is not promised to take it on every platform: Save asks first.
    function _settleFieldEdit() {
        for (var i = 0; i < lineRepeater.count; ++i) {
            var row = lineRepeater.itemAt(i)
            if (row && row.settleField()) return
        }
    }

    function _setRowError(idx, role, message) {
        if (OrderFlow.isRow(idx, products.count)) products.setProperty(idx, role, message)
    }

    function _setLinePrice(idx, text) {
        if (!OrderFlow.isRow(idx, products.count)) return   // the row was removed while its field committed
        var cur = products.get(idx)
        var r = OrderFlow.priceEdit(text, cur.price, OrdersStore.formatCurrency(cur.price))
        if (r.kind === "unchanged") return
        _setRowError(idx, "priceError", r.kind === "refused" ? OrderFlow.priceText(r.reason) : "")
        if (r.kind !== "set" || r.price === cur.price) return
        products.setProperty(idx, "price", r.price)
        recomputeSubtotal()
    }

    function _setLineDiscountValue(idx, text) {
        if (!OrderFlow.isRow(idx, products.count)) return
        var cur = products.get(idx)
        var gross = cur.price * cur.quantity
        var r = OrderFlow.discountEdit(text, cur.discountValue, cur.discountType, gross)
        if (r.kind === "unchanged") return
        _setRowError(idx, "discountError",
                     r.kind === "refused" ? OrderFlow.discountText(r.reason, OrdersStore.formatCurrency(gross)) : "")
        if (r.kind !== "set" || r.value === (cur.discountValue || 0)) return
        products.setProperty(idx, "discountValue", r.value)
        recomputeSubtotal()
    }

    // `typed`: this row's discount text when the person is still in that field, else null. -> true when the type changed (the
    // caller then shows the new value; on a tap of the side already selected the typed text must stay, design D-NO3c-4).
    function _setLineDiscountType(idx, type, typed) {
        if (typed === null) _settleFieldEdit()
        if (!OrderFlow.isRow(idx, products.count)) return false
        var cur = products.get(idx)
        var next = type === "percent" ? "percent" : "flat"
        if ((cur.discountType === "percent" ? "percent" : "flat") === next) return false
        var gross = cur.price * cur.quantity
        var r = OrderFlow.discountSwitch(typed, cur.discountValue, next, gross, OrdersStore.formatCurrency(gross))
        _setRowError(idx, "discountError", r.message)
        products.setProperty(idx, "discountType", next)
        products.setProperty(idx, "discountValue", r.value)
        recomputeSubtotal()
        return true
    }

    // Why Save must wait: unread refusals, and changed lines whose discount no longer fits.
    function _lineProblems() {
        var out = []
        for (var i = 0; i < products.count; ++i) {
            var p = products.get(i)
            out = out.concat(OrderFlow.lineProblems(p, { price: p.priceError, discount: p.discountError },
                                                    OrdersStore.formatCurrency, _originalLines))
        }
        return out
    }

    function _save() {
        // Bug found 2026-09-14: this dialog used to fire logic.updateOrder
        // (a fire-and-forget signal) and close immediately, with no
        // indication that completing an order is a genuinely slow,
        // multi-step write (stock validation, FIFO deduction, sale
        // recording — see DataModel._tryCompleteOrder). Nothing stopped
        // the same user from reopening the order and hitting Save again
        // before the first save had actually finished, which re-ran the
        // whole completion a second time — see DataModel._completingOrderIds
        // for the full writeup and why the lock alone doesn't catch this.
        // `busy` (BottomSheet.qml) is the fix already used by
        // RestockDialog/AddProductDialog/AddStaffDialog/ImportPreviewDialog
        // for exactly this: it disables the primary button and blocks
        // tap-outside/Cancel/X, so a second click physically can't fire
        // while a save is in flight. This `if (busy) return` is
        // defense-in-depth to match those dialogs' own idiom — it should
        // be unreachable in practice since the button it would guard is
        // itself disabled while busy.
        if (busy || viewOnly) return
        _settleFieldEdit()
        if (_lockState !== "granted") {
            if (_lockState === "denied") {
                stockErrorLabel.text = _lockHolder && _lockHolder.name
                    ? qsTr("%1 is currently updating this order — try again shortly").arg(_lockHolder.name)
                    : qsTr("This order is currently being updated elsewhere — try again shortly")
            } else if (_lockState === "no-access") {
                // 403 no-tenant-context: removed / suspended. "Try again" would be wrong advice.
                stockErrorLabel.text = FailureCause.forAccess().text
            } else if (_lockState === "error") {
                stockErrorLabel.text = qsTr("Couldn't confirm this order is free to edit (connection issue) — try again")
            } else {
                stockErrorLabel.text = qsTr("Still confirming this order is free to edit — try again in a moment")
            }
            // review I4: "try again" used to mean nothing — tapping Save again
            // just re-showed the same stale message forever. Actually retry the
            // acquisition in the background so the NEXT tap has a fresh answer.
            _retryLockAcquire()
            return
        }
        var itemCount = 0
        var prods = []
        for (var i = 0; i < products.count; ++i) {
            var p = products.get(i)
            itemCount += p.quantity
            // Keep the line's tax as the order booked it. For a COMPLETED order,
            // units added after a product tax change are taxed at the CURRENT
            // rate — but that's booked on a SEPARATE sale event in
            // DataModel._tryAdjustOrder (the original units must stay at their
            // booked tax). Re-seeding the whole line here would retroactively
            // re-tax the originals, which is wrong; so the order line keeps its
            // existing tax flags. (Pending orders: lines carry the tax picked at
            // creation, refreshed via the catalog when a product is added.)
            var taxable = !!p.taxable, taxPercent = p.taxPercent || 0
            prods.push({ productId: p.productId || "", name: p.name, price: p.price,
                           quantity: p.quantity,
                           discountType: p.discountType === "percent" ? "percent" : "flat",
                           discountValue: p.discountValue || 0,
                           taxable: taxable, taxPercent: taxPercent })
        }
        // Stock check: only units that must come OUT of on-hand stock on save count, per PRODUCT (all its lines
        // together), against the same ceiling as the product sheet and the + stepper (_stockErrors).
        // _lineProblems: a refused price or discount, or a discount that stopped fitting, is never saved unseen (NO3c).
        var stockErrors = _lineProblems().concat(_stockErrors())
        if (stockErrors.length > 0) {
            stockErrorLabel.text = stockErrors.join("\n")
            return
        }
        stockErrorLabel.text = ""

        // A completed order's line edits are returns/exchanges/modifications —
        // route through the confirm-on-save sheet (Main.qml) instead of a plain
        // update, so stock + sale ledger get reversed correctly. Only when the
        // lines actually changed; other field edits (customer, channel) on a
        // completed order still use the normal update path below.
        if (_orderStatus === "completed") {
            // _lineKeys now folds per-line discount (dt/dv) into the comparison,
            // so a discount-only edit on a surviving line is detected here too and
            // routed through the adjust/ledger path (per-line discount event).
            var linesChanged = JSON.stringify(_lineKeys(prods)) !== JSON.stringify(_lineKeys(_originalLines))
            if (linesChanged) {
                // The adjust route writes the lines only: anything else typed here would be dropped without a word.
                if (_detailsKey() !== _openDetails) {
                    stockErrorLabel.text = qsTr("Items and order details can't be saved together on a completed order. "
                        + "Put the details back, save the items, then change the details.")
                    return
                }
                // Same guard as DataModel._tryAdjustOrder, checked here too so the
                // user finds out BEFORE filling out ConfirmReturnSheet's reason/
                // condition/note fields, not after (2026-08-11 — see SKILLS Skill 38).
                if (TransactionStore.hasMore) {
                    stockErrorLabel.text = qsTr("Still syncing transaction history from a recent restart — "
                        + "please wait a few seconds and try again.")
                    return
                }
                // AO3b: same idea for the other refusals the person can act on (offline, an edit or the completion still syncing).
                var notNow = dataModel.adjustBlockedMessage(dlg.orderId)
                if (notNow !== "") {
                    stockErrorLabel.text = notNow
                    return
                }
                // Lock-span fix (known gap, review round 2): ConfirmReturnSheet
                // needs the order locked through its own confirm/cancel, not
                // just until THIS dialog closes. Hand off ownership instead of
                // releasing here — _lockHandoffPending tells onClosed below to
                // skip its release, and ConfirmReturnSheet.onClosed releases
                // once the handoff sheet itself closes (confirm, cancel, or
                // tap-outside-dismiss, alike).
                _lockHandoffPending = true
                dlg.adjustRequested(dlg.orderId, prods, dlg._originalLines)
                dlg.close()
                return
            }
        }

        var statuses = ["pending","processing","completed"]

        if (products.count === 0 && _orderStatus !== "completed" &&
                statuses[Math.max(0, statusCombo.currentIndex)] === "completed") {
            stockErrorLabel.text = qsTr("At least add one item in the order to complete.")
            return
        }
        var chIdx = channelCombo.currentIndex
        var channel = (chIdx >= 0 && chIdx < OrderChannelStore.channels.length)
                ? OrderChannelStore.channels[chIdx]
                : ""
        var staffId = staffCombo.currentIndex > 0
                ? dlg._staffIds[staffCombo.currentIndex]
                : ""
        var willComplete = _orderStatus !== "completed" &&
                (statuses[Math.max(0, statusCombo.currentIndex)] || "pending") === "completed"
        busy = true
        busyMessage = willComplete
                ? qsTr("Completing order — this can take a few seconds")
                : qsTr("Saving changes")
        _pendingSaveOrderId = dlg.orderId
        // Bug fix 2026-08-20: a plain save (this branch only runs
        // when lines are UNCHANGED — see the linesChanged guard
        // above) must not touch consumption[], the FIFO batch
        // lineage stamped at completion. `prods` never carries it
        // (not a user-editable field), so sending it straight to
        // OrdersStore.updateOrder's full products replace was
        // silently wiping it on every save — including this one,
        // triggered by nothing more than a customer-name edit.
        // See OrderAdjust.reconcileConsumptionOnSave and
        // tests/tst_OrderAdjust.qml for the full writeup.
        // The line part (items, products) goes through Edit.lineFields: an order that never stored a products array and
        // still has no rows sends neither, so Save can not zero its total and items (PR #202 sweep F2).
        logic.updateOrder(dlg.orderId, Object.assign({
                              customer: customerField.text,
                              email: emailField.text,
                              phone: phoneField.text,
                              status: statuses[Math.max(0, statusCombo.currentIndex)] || "pending",
                              orderChannel: channel,
                              staffId: staffId
                          }, Edit.lineFields(_noLinesStored, products.count, itemCount,
                                             OrderAdjust.reconcileConsumptionOnSave(prods, _originalLines))))
        // dlg.orderUpdated + dlg.close() now happen in the Connections
        // block below, once logic actually confirms this specific save —
        // not here, synchronously, before the real write has even started.
    }

    // Searchable product sheet with a quantity stepper per row (picker v2). Declared here, opened by "Add products".
    // The app's Back router (Main.qml, BackRouter.js) asks the open dialog first. With the product sheet up, Back belongs
    // to the sheet (it asks "Discard these items?" when a draft exists); without this the router would close THIS dialog
    // under the sheet and the draft would be lost without a question. false = not ours, the router closes the dialog.
    function consumeBack() { return picker.handleBack() }

    ProductPickerSheet {
        id: picker
        products: InventoryStore.products
        hooks: dlg._pickerHooks
        orderLines: dlg._pickerLines
        revision: dlg._pickerRevision
        onCommitted: function(plan) { dlg._applyPicked(plan) }
    }

    // Scoped to _pendingSaveOrderId so this only reacts to the save THIS
    // dialog instance just issued — logic is a shared dispatcher and both
    // signals fire for order updates from anywhere in the app (bulk
    // approve, imports, etc).
    Connections {
        target: logic
        function onOrderUpdated(orderId) {
            if (!dlg.busy || orderId !== dlg._pendingSaveOrderId) return
            dlg.busy = false
            dlg._pendingSaveOrderId = ""
            dlg.orderUpdated(orderId)
            dlg.close()
        }
        function onOrderCompletionFailed(orderId, errorMessage) {
            if (!dlg.busy || orderId !== dlg._pendingSaveOrderId) return
            dlg.busy = false
            dlg._pendingSaveOrderId = ""
            stockErrorLabel.text = errorMessage || qsTr("Could not complete order — try again")
        }
        function onOrderUpdateRefused(orderId, message) {
            if (!dlg.busy || orderId !== dlg._pendingSaveOrderId) return
            dlg.busy = false
            dlg._pendingSaveOrderId = ""
            stockErrorLabel.text = message
        }
    }

    Text {
        Layout.fillWidth: true
        visible: dlg.viewOnly
        text: qsTr("This order is completed. Ask a manager to change it.")
        color: Constants.textSecondary
        font.pixelSize: sp(Constants.fsSmall)
        wrapMode: Text.Wrap
        Accessible.role: Accessible.StaticText
        Accessible.name: text
    }

    ColumnLayout {
        Layout.fillWidth: true
        spacing: dp(Constants.space3)
        enabled: !dlg.viewOnly

        // Customer block
        Text {
            text: "Customer"
            color: Constants.textSecondary
            font.pixelSize: sp(Constants.fsSmall)
            font.bold: true
        }

        AuthTextField {
            id: customerField
            Layout.fillWidth: true
            label: "Name"
            placeholderText: "Customer name"
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: dp(Constants.space2)
            AuthTextField {
                id: emailField
                Layout.fillWidth: true
                label: "Email"
                placeholderText: "name@example.com"
                inputMethodHints: Qt.ImhEmailCharactersOnly
            }
            AuthTextField {
                id: phoneField
                Layout.fillWidth: true
                label: "Phone"
                placeholderText: "+91 98765 43210"
            }
        }

        ColumnLayout {
            Layout.fillWidth: true
            spacing: dp(4)
            Text {
                text: "Status"
                color: Constants.textSecondary
                font.pixelSize: sp(Constants.fsSmall)
                font.bold: true
            }
            AppComboBox {
                id: statusCombo
                Layout.fillWidth: true
                model: ["pending", "processing", "completed"]
                font.pixelSize: sp(Constants.fsBody)
            }
            // Task 11: completion shown as done but not yet confirmed by the server. Quiet caption only.
            Text {
                id: syncingHint
                Layout.fillWidth: true
                visible: dataModel.syncingOrderIds[dlg.orderId] === true
                text: qsTr("Saved. Syncing…")
                color: Constants.textSecondary
                font.pixelSize: sp(Constants.fsSmall)
                Accessible.role: Accessible.StaticText
                Accessible.name: qsTr("Saved. Syncing with the server")
            }
        }

        // Order channel + staff (sold-by). Read-only fields would normally
        // sit in a banner, but the dialog is a single edit form so the
        // pickers live alongside Status. A `dlg.staffId` getter feeds _save.
        Text {
            text: qsTr("Channel & sold by")
            color: Constants.textSecondary
            font.pixelSize: sp(Constants.fsSmall)
            font.bold: true
            Layout.topMargin: dp(Constants.space2)
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: dp(Constants.space2)
            AppComboBox {
                id: channelCombo
                Layout.fillWidth: true
                model: OrderChannelStore.channels
                font.pixelSize: sp(Constants.fsBody)
            }
            AppComboBox {
                id: staffCombo
                Layout.fillWidth: true
                model: dlg._staffLabels
                font.pixelSize: sp(Constants.fsBody)
                // Staff can't reassign who sold an order — matches the lock in
                // NewOrderDialog so the attribution can't be changed after the
                // fact from a staff account.
                enabled: AuthStore.canReassignSeller
                displayText: currentIndex > 0
                             ? currentText
                             : qsTr("Sold by (none)")
            }
        }

        // Products block
        Text {
            text: "Items"
            color: Constants.textSecondary
            font.pixelSize: sp(Constants.fsSmall)
            font.bold: true
            Layout.topMargin: dp(Constants.space2)
        }

        // Product picker: opens the searchable sheet (picker v2). Off while a save is in flight.
        GhostButton {
            Layout.fillWidth: true
            text: products.count > 0 ? qsTr("Add more products") : qsTr("Add products")
            enabled: !dlg.busy
            onClicked: picker.open()
        }

        // Line items as cards (Repeater, not ListView, to avoid nested-scroll
        // conflicts with the BottomSheet's outer ScrollView).
        ColumnLayout {
            Layout.fillWidth: true
            spacing: dp(Constants.space2)

            Repeater {
                id: lineRepeater
                model: products
                delegate: ColumnLayout {
                    id: row
                    property int rowIdx: index
                    property string priceError: model.priceError || ""
                    property string discountError: model.discountError || ""
                    // Commits the field of this row the person is still in. -> true when there was one.
                    function settleField() {
                        if (priceField.activeFocus) { priceField._commitPrice(); return true }
                        if (lineDiscountField.activeFocus) { lineDiscountField._commitDiscount(); return true }
                        return false
                    }
                    // Capture the delegate model's discount fields here so the
                    // per-line SegmentedPill (whose own `model` property shadows
                    // the delegate `model`) can still read them.
                    property string lineDiscType: model.discountType === "percent" ? "percent" : "flat"
                    property real lineDiscValue: model.discountValue || 0
                    Layout.fillWidth: true
                    spacing: dp(4)

                  ListCard {
                    Layout.fillWidth: true
                    title: model.name
                    subtitle: {
                        var inv = model.productId ? InventoryStore.getById(model.productId) : null
                        var sku = inv && inv.sku ? inv.sku + " · " : ""
                        return model.productId + " | " + sku + OrdersStore.formatCurrency(model.price) + " × " + model.quantity
                                + " = " + OrdersStore.formatCurrency(model.price * model.quantity)
                    }

                    leading: AvatarBadge {
                        label: (model.name || "?").charAt(0).toUpperCase()
                        palette: index % 4 === 0 ? Constants.grad1
                                                 : index % 4 === 1 ? Constants.grad2
                                                                   : index % 4 === 2 ? Constants.grad3
                                                                                     : Constants.grad4
                    }

                  }

                  // ── Per-line controls on their own row (picker v2 S5c): unit price, quantity stepper, remove.
                  // They sat in the ListCard's trailing slot at 28 dp; as 48 dp targets they need about 250 dp,
                  // which would leave the title no room on a phone, so they get a row under the card.
                  RowLayout {
                      Layout.fillWidth: true
                      Layout.leftMargin: dp(14)
                      Layout.rightMargin: dp(14)
                      spacing: dp(4)

                      Item { Layout.fillWidth: true }
                      // Editable per-line unit price. Commits on focus-loss /
                      // accept (never per-keystroke) so the subtitle's
                      // model.price binding and this field don't form a loop.
                      // Shows a plain number while focused for easy typing,
                      // formatted currency otherwise. The delegate is rebuilt
                      // per row, so seeding `text` from model.price is safe.
                      QQC.TextField {
                          id: priceField
                          Accessible.name: qsTr("Price of %1").arg(model.name || qsTr("item"))
                          Accessible.description: row.priceError
                          Layout.minimumHeight: dp(48)
                          Layout.preferredWidth: dp(64)
                          Layout.alignment: Qt.AlignVCenter
                          text: OrdersStore.formatCurrency(model.price)
                          inputMethodHints: Qt.ImhFormattedNumbersOnly
                          font.pixelSize: sp(Constants.fsBody)
                          // S5e-3c: the typed text is pinned (the fill is a fixed light colour; a palette colour would follow the system theme)
                          color: priceField.enabled ? Constants.textPrimary : Constants.textMuted
                          horizontalAlignment: Text.AlignRight
                          verticalAlignment: TextInput.AlignVCenter
                          selectByMouse: true
                          padding: 0
                          leftPadding: dp(6)
                          rightPadding: dp(6)
                          topPadding: dp(6)
                          bottomPadding: dp(6)
                          background: Rectangle {
                              radius: dp(8)
                              color: priceField.enabled ? Constants.cardBg : Constants.subtleBg
                              border.color: row.priceError.length > 0 ? Constants.danger : (priceField.activeFocus ? Constants.primaryBlue : Constants.borderColor)
                              border.width: (priceField.activeFocus || row.priceError.length > 0) ? 2 : 1
                          }
                          // Tapping the field acknowledges a refusal: the person now sees the real price in it.
                          onActiveFocusChanged: {
                              if (activeFocus) { dlg._setRowError(row.rowIdx, "priceError", ""); text = String(model.price); selectAll() }
                              // Format only the untouched plain number: if this runs before editingFinished, typed text must survive
                              else if (text === String(model.price)) { text = OrdersStore.formatCurrency(model.price) }
                          }
                          onTextEdited: if (activeFocus) dlg._setRowError(row.rowIdx, "priceError", "")
                          function _commitPrice() {
                              dlg._setLinePrice(row.rowIdx, text)
                              var cur = products.get(row.rowIdx)
                              if (!cur) return
                              // Enter commits with the field still focused: it keeps the plain number, selected, ready to retype
                              text = activeFocus ? String(cur.price) : OrdersStore.formatCurrency(cur.price)
                              if (activeFocus) selectAll()
                          }
                          onEditingFinished: _commitPrice()
                          onAccepted: _commitPrice()
                      }

                      CartStepper {
                          removable: true
                          value: model.quantity
                          itemName: model.name
                          onDecrement: {
                              var q = model.quantity - 1
                              if (q <= 0) {
                                  Qt.callLater(dlg.recomputeSubtotal)
                                  // Removing the row destroys THIS delegate (and
                                  // its JS context), so a recompute called inline
                                  // right after may not run — defer it to the event
                                  // loop where it executes in the dialog's context.
                                  products.remove(row.rowIdx)
                              } else {
                                  products.setProperty(row.rowIdx, "quantity", q)
                                  dlg.recomputeSubtotal()
                              }
                          }
                          onIncrement: {
                              // One + tap: the ceiling is the same one the product sheet and Save use
                              // (Edit.ceilingFor): whole units on hand, plus on a COMPLETED order the
                              // units it already took out of stock. A product that left the catalog has
                              // no stock, so its row can not go up. Picker v2, S5b.
                              var inv = model.productId ? InventoryStore.getById(model.productId) : null
                              var q = Edit.stepUp(model.quantity, model.productId, inv, dlg._pickerCtx(), dlg._pickerLinesNow())
                              products.setProperty(row.rowIdx, "quantity", q)
                              dlg.recomputeSubtotal()
                          }
                          onRemoveRequested: { Qt.callLater(dlg.recomputeSubtotal); products.remove(row.rowIdx) }
                      }
                  }

                  Text {
                      Layout.fillWidth: true
                      Layout.leftMargin: dp(14)
                      Layout.rightMargin: dp(14)
                      visible: row.priceError.length > 0
                      text: row.priceError
                      color: Constants.danger
                      font.pixelSize: sp(Constants.fsSmall)
                      wrapMode: Text.Wrap
                  }

                  // ── Per-line discount (₹ / %) ───────────────────────────
                  // Edits this working line's discountType/discountValue.
                  // Mirrors how qty/price commit back into the products model;
                  // recompute keeps the summed totals (dlg._discount) in sync.
                  RowLayout {
                      Layout.fillWidth: true
                      Layout.leftMargin: dp(14)
                      Layout.rightMargin: dp(14)
                      Layout.bottomMargin: dp(Constants.space2)
                      spacing: dp(Constants.space2)

                      Text {
                          text: qsTr("Discount")
                          color: Constants.textSecondary
                          font.pixelSize: sp(Constants.fsSmall)
                          font.bold: true
                      }
                      SegmentedPill {
                          id: lineDiscountTypeToggle
                          Layout.preferredWidth: dp(72)
                          model: ["₹", "%"]
                          selected: row.lineDiscType === "percent" ? 1 : 0
                          onSegmentSelected: function(idx, label) {
                              // The field's `text` binding is gone after its first commit, so show the result by hand
                              if (dlg._setLineDiscountType(row.rowIdx, idx === 1 ? "percent" : "flat",
                                                           lineDiscountField.activeFocus ? lineDiscountField.text : null))
                                  lineDiscountField.text = String(row.lineDiscValue || 0)
                          }
                      }
                      QQC.TextField {
                          id: lineDiscountField
                          Accessible.name: row.lineDiscType === "percent" ? qsTr("Discount of %1, percent").arg(model.name || qsTr("item")) : qsTr("Discount of %1, flat amount").arg(model.name || qsTr("item"))
                          Accessible.description: row.discountError
                          Layout.minimumHeight: dp(48)
                          Layout.fillWidth: true
                          text: String(row.lineDiscValue || 0)
                          inputMethodHints: Qt.ImhFormattedNumbersOnly
                          font.pixelSize: sp(Constants.fsBody)
                          // S5e-3c: the typed text is pinned (the fill is a fixed light colour; a palette colour would follow the system theme)
                          color: lineDiscountField.enabled ? Constants.textPrimary : Constants.textMuted
                          horizontalAlignment: Text.AlignRight
                          verticalAlignment: TextInput.AlignVCenter
                          selectByMouse: true
                          padding: 0
                          leftPadding: dp(6); rightPadding: dp(6)
                          topPadding: dp(6); bottomPadding: dp(6)
                          background: Rectangle {
                              radius: dp(8)
                              color: lineDiscountField.enabled ? Constants.cardBg : Constants.subtleBg
                              border.color: row.discountError.length > 0 ? Constants.danger : (lineDiscountField.activeFocus ? Constants.primaryBlue : Constants.borderColor)
                              border.width: (lineDiscountField.activeFocus || row.discountError.length > 0) ? 2 : 1
                          }
                          // Tapping the field acknowledges a refusal: the person now sees the real discount in it.
                          onActiveFocusChanged: if (activeFocus) { dlg._setRowError(row.rowIdx, "discountError", ""); selectAll() }
                          onTextEdited: if (activeFocus) dlg._setRowError(row.rowIdx, "discountError", "")
                          function _commitDiscount() {
                              dlg._setLineDiscountValue(row.rowIdx, text)
                              var cur = products.get(row.rowIdx)
                              if (!cur) return
                              text = String(cur.discountValue || 0)
                              if (activeFocus) selectAll()
                          }
                          onEditingFinished: _commitDiscount()
                          onAccepted: _commitDiscount()
                      }
                  }

                  Text {
                      Layout.fillWidth: true
                      Layout.leftMargin: dp(14)
                      Layout.rightMargin: dp(14)
                      Layout.bottomMargin: dp(Constants.space2)
                      visible: row.discountError.length > 0
                      text: row.discountError
                      color: Constants.danger
                      font.pixelSize: sp(Constants.fsSmall)
                      wrapMode: Text.Wrap
                  }
                }
            }
        }

        // Stock errors
        Text {
            id: stockErrorLabel
            Layout.fillWidth: true
            visible: text.length > 0
            text: ""
            color: Constants.danger
            font.pixelSize: sp(Constants.fsSmall)
            wrapMode: Text.Wrap
        }

        // Totals strip
        // Per-line discounts are edited on each line row above; the summed
        // discount (dlg._discount) shows in the Discount total below.
        Rectangle {
            Layout.fillWidth: true
            Layout.preferredHeight: totalsCol.implicitHeight + dp(Constants.space4 * 2)
            radius: dp(Constants.radius)
            color: Constants.subtleBg
            border.color: Constants.borderColor
            border.width: 1

            ColumnLayout {
                id: totalsCol
                anchors.fill: parent
                anchors.margins: dp(Constants.space4)
                spacing: dp(4)

                RowLayout {
                    Layout.fillWidth: true
                    Text { text: qsTr("Subtotal"); color: Constants.textSecondary; font.pixelSize: sp(Constants.fsBody); Layout.fillWidth: true }
                    Text { text: OrdersStore.formatCurrency(dlg._subtotal); color: Constants.textPrimary; font.pixelSize: sp(Constants.fsBody) }
                }
                RowLayout {
                    Layout.fillWidth: true
                    visible: dlg._discount > 0
                    Text { text: qsTr("Discount"); color: Constants.textSecondary; font.pixelSize: sp(Constants.fsBody); Layout.fillWidth: true }
                    Text { text: "− " + OrdersStore.formatCurrency(dlg._discount); color: Constants.success; font.pixelSize: sp(Constants.fsBody) }
                }
                Repeater {
                    model: dlg._taxBreakdown
                    delegate: RowLayout {
                        Layout.fillWidth: true
                        Text {
                            text: qsTr("Tax (%1%)").arg(modelData.rate)
                            color: Constants.textSecondary
                            font.pixelSize: sp(Constants.fsBody)
                            Layout.fillWidth: true
                        }
                        Text {
                            text: OrdersStore.formatCurrency(modelData.amount)
                            color: Constants.textPrimary
                            font.pixelSize: sp(Constants.fsBody)
                        }
                    }
                }
                Rectangle { Layout.fillWidth: true; height: 1; color: Constants.borderColor }
                RowLayout {
                    Layout.fillWidth: true
                    Text { text: qsTr("Total"); color: Constants.textPrimary; font.pixelSize: sp(Constants.fsBodyLg); font.bold: true; Layout.fillWidth: true }
                    Text { text: OrdersStore.formatCurrency(dlg._total); color: Constants.textPrimary; font.pixelSize: sp(Constants.fsBodyLg); font.bold: true }
                }
            }
        }

        // ── Order history / timeline (bug 18) ───────────────────────────
        // The sell-cycle events for THIS order: original sale lines, plus
        // returns / exchanges / price modifies / discount adjustments /
        // reopen reversals. Previously this lived only in the product
        // dialog; the order is the natural place to audit an order's life.
        Text {
            text: qsTr("Order history")
            color: Constants.textSecondary
            font.pixelSize: sp(Constants.fsSmall)
            font.bold: true
            Layout.topMargin: dp(Constants.space2)
            visible: orderHistory._events.length > 0
        }
        ColumnLayout {
            id: orderHistory
            Layout.fillWidth: true
            spacing: dp(Constants.space2)
            visible: _events.length > 0

            // Binding (re-evaluates on revision bump or order switch).
            property var _events: {
                var w = TransactionStore.revision // refresh dependency
                return dlg.orderId.length > 0
                        ? TransactionStore.forOrder(dlg.orderId)
                        : []
            }

            function _iconFor(e) {
                if (e.kind === "sale") return "sale"
                if (e.kind === "return") return "sale"
                return "field_change" // price_adjust / discount
            }

            function _titleFor(e) {
                if (e.kind === "sale")
                    return qsTr("Sold %1 × %2").arg(e.quantity || 0).arg(e.productName || qsTr("item"))
                if (e.kind === "return") {
                    var q = Math.abs(e.quantity || 0)
                    var verb = e.reason === "exchange" ? qsTr("Exchanged")
                                                       : e.reason === "modify" ? qsTr("Modified")
                                                                               : e.reason === "reopened" ? qsTr("Reversed")
                                                                                                         : e.reason === "other" ? qsTr("Adjusted")
                                                                                                                                : qsTr("Returned")
                    var head = verb + qsTr(" %1 × %2").arg(q).arg(e.productName || qsTr("item"))
                    if (e.condition === "damaged") head += qsTr(" · damaged")
                    return head
                }
                // price_adjust: discount edit (productName "Discount") or a
                // per-line price modify.
                if (e.reason === "discount")
                    return qsTr("Discount changed")
                return qsTr("Price adjusted · %1").arg(e.productName || qsTr("item"))
            }

            function _detailFor(e) {
                var parts = []
                if (e.kind === "price_adjust" || e.kind === "return") {
                    if (e.reason)
                        parts.push(e.reason.charAt(0).toUpperCase() + e.reason.slice(1))
                }
                if (e.note && e.note.length > 0) parts.push(e.note)
                return parts.join(" · ")
            }

            Repeater {
                model: orderHistory._events
                delegate: Rectangle {
                    id: ohRow
                    Layout.fillWidth: true
                    radius: dp(Constants.radius)
                    color: Constants.cardBg
                    border.color: Constants.borderColor
                    border.width: 1
                    Layout.preferredHeight: ohCol.implicitHeight + dp(Constants.space3 * 2)

                    readonly property string _detail: orderHistory._detailFor(modelData)
                    readonly property string _sku: {
                        if (!modelData.productId) return ""
                        var inv = InventoryStore.getById(modelData.productId)
                        return inv && inv.sku ? inv.sku : ""
                    }

                    ColumnLayout {
                        id: ohCol
                        anchors.fill: parent
                        anchors.margins: dp(Constants.space3)
                        spacing: dp(2)

                        RowLayout {
                            Layout.fillWidth: true
                            spacing: dp(Constants.space2)
                            Icon {
                                name: orderHistory._iconFor(modelData)
                                size: sp(16)
                                color: Constants.textSecondary
                            }
                            Text {
                                Layout.fillWidth: true
                                text: orderHistory._titleFor(modelData)
                                color: Constants.textPrimary
                                font.pixelSize: sp(Constants.fsBody)
                                font.bold: true
                                elide: Text.ElideRight
                                wrapMode: Text.Wrap
                            }
                            Text {
                                text: ActivityLog.timeAgo(modelData.timestamp)
                                color: Constants.textMuted
                                font.pixelSize: sp(Constants.fsCaption)
                            }
                        }
                        Text {
                            visible: modelData.productId && modelData.productId.length > 0
                            // Gating visibility on productId (rather than SKU, as
                            // before this fix) means this row can now render for a
                            // product that legitimately has no SKU — don't leave a
                            // dangling "SKU: " label with nothing after it in that case.
                            text: ohRow._sku.length > 0
                                    ? qsTr("%1 | SKU: %2 | ₹%3").arg(modelData.productId).arg(ohRow._sku).arg(modelData.unitPrice)
                                    : qsTr("%1 | ₹%2").arg(modelData.productId).arg(modelData.unitPrice)
                            color: Constants.textSecondary
                            font.pixelSize: sp(Constants.fsCaption)
                        }
                        Text {
                            visible: ohRow._detail.length > 0
                            text: ohRow._detail
                            color: Constants.textSecondary
                            font.pixelSize: sp(Constants.fsCaption)
                            Layout.fillWidth: true
                            wrapMode: Text.Wrap
                        }
                    }
                }
            }
        }
    }
}
