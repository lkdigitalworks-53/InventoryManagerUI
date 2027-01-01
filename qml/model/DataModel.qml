import QtQuick
import "../helper/StockReconcile.js" as StockReconcile
import "../helper/OrderAdjust.js" as OrderAdjust
import "../helper/AdjustPlan.js" as AdjustPlan
import "../helper/AdjustFlow.js" as AdjustFlow
import "../helper/CompletionPlan.js" as CompletionPlan
import "../helper/OperationKeys.js" as OperationKeys
import "../helper/FailureCause.js" as FailureCause
import "../helper/RefreshPolicy.js" as RefreshPolicy
import "../helper/RolePolicy.js" as RolePolicy

// ─────────────────────────────────────────────────────────────────────────────
// DataModel.qml  –  Orchestrator / single source of truth
//
// Listens to Logic signals and delegates to the appropriate store.
// Moves cross-store orchestration (e.g. order completion with stock checks)
// out of Main.qml and into a dedicated layer.
// ─────────────────────────────────────────────────────────────────────────────
Item {
    id: dataModel

    // ── Public interface ──────────────────────────────────────────────────────

    property alias dispatcher: _logicBus.target

    // Reactive ordersModel kept in sync for ListModel-based UI binding
    property ListModel ordersModel: ListModel {}

    // Stock error info for UI dialogs
    property string stockErrorMsg: ""

    // ── Public methods for direct page access ──────────────────────────────

    function tryCompleteOrder(orderId, callback) {
        _tryCompleteOrder(orderId, callback)
    }

    function syncOrdersModel() {
        _syncOrdersModel()
    }

    function updateOrderInModel(orderId) {
        _updateOrderInModel(orderId)
    }

    // The role gate: asks RolePolicy.js (the one role table, docs/ROLE-ACCESS.md) whether the signed-in role has the
    // capability. No role literal belongs in this file.
    function _can(capability) {
        return RolePolicy.can(AuthStore.role, capability)
    }

    // StockBatchStore.restoreFifo/topUpOldest both fall through to
    // synthesizing a brand-new "Adjustment (drift repair)" batch at
    // unitCost 0 when no batch exists for the productId anymore
    // (topUpOldest's own comment: "assumption: drift came from an
    // unrecorded restock or import"). That's the right call for genuine
    // drift between product.stock and the batch ledger for a PRODUCT THAT
    // STILL EXISTS. It's the wrong call when the product was deleted --
    // deleteProduct()'s cascade removed every batch for it on purpose (see
    // KNOWN-ISSUES.md), and any of the 11 reversal/adjustment call sites
    // below reaching that same empty-batches state for a deleted product
    // would resurrect exactly the orphaned-batch problem that cascade was
    // built to prevent, except now with the wrong (zero) cost basis. These
    // two wrappers are the one place that decision gets made -- every call
    // site below routes through them instead of calling StockBatchStore
    // directly, rather than repeating the same guard 11 times.
    function _restoreFifoSafe(batchId, productId, qty, callback) {
        if (productId && !InventoryStore.getById(productId)) {
            console.warn("[DataModel] skipping stock restoration for deleted product", productId)
            // Guarded rather than a bare dispatcher.stockRestorationSkipped(...):
            // real Logic instances always have this signal, but a handful of
            // pre-existing tests wire `DataModel { id: dm }` with no
            // `dispatcher` at all -- QML's Connections defaults `target` to
            // its parent when unset, so `dispatcher` silently resolves to
            // the DataModel instance itself, which has no such function.
            // Found via a real CI failure (tst_OrderMetadataEditPreserves
            // Consumption.qml), not assumed.
            if (dispatcher && typeof dispatcher.stockRestorationSkipped === "function") {
                dispatcher.stockRestorationSkipped(productId)
            }
            if (callback) callback()
            return
        }
        StockBatchStore.restoreFifo(batchId, productId, qty, callback)
    }

    function _topUpOldestSafe(productId, deficit, callback) {
        if (productId && !InventoryStore.getById(productId)) {
            console.warn("[DataModel] skipping stock top-up for deleted product", productId)
            if (dispatcher && typeof dispatcher.stockRestorationSkipped === "function") {
                dispatcher.stockRestorationSkipped(productId)
            }
            if (callback) callback()
            return
        }
        StockBatchStore.topUpOldest(productId, deficit, callback)
    }

    // ── Action dispatcher ─────────────────────────────────────────────────────

    Connections {
        id: _logicBus

        // ── App lifecycle ─────────────────────────────────────────────────────
        function onLoadData() {
            _syncOrdersModel()
        }

        function onSyncAllStores() {
            OrdersStore.syncFromFirebase()
            InventoryStore.syncFromFirebase()
            SalesStore.syncFromFirebase()
            StaffStore.syncFromFirebase()
            TransactionStore.syncFromFirebase()
            SupplierStore.syncFromFirebase()
            StockBatchStore.syncFromFirebase()
            _syncOrdersModel()
        }

        // ── Orders ────────────────────────────────────────────────────────────
        // NO3a: the order is ONE createOrder operation; the callback says how it ended (OrdersStore.addOrder). Auto-approve
        // starts only after the server has answered (a completion needs the order to exist), never before.
        function onAddOrder(customer, date, email, phone, products, orderChannel, staffId) {
            OrdersStore.addOrder(customer, date, email, phone, products, orderChannel, staffId,
                function(ok, newOrderId, refusal, status) {
                    if (!ok) {
                        // Dedicated signal (not the generic errorOccurred bus) so
                        // NewOrderDialog can reset its own busy state precisely on
                        // ITS OWN failed request, instead of reacting to any
                        // unrelated errorOccurred firing elsewhere while it happens
                        // to be open — mirrors orderCompletionFailed's role for the
                        // completion flow. See ASYNC-REENTRANCY-BUGS.md C-2.
                        // `refusal` is the cause in words (nothing was saved).
                        dispatcher.orderCreationFailed(refusal || "Could not add order — try again")
                        return
                    }
                    if (status === "queued" || status === "unconfirmed") {
                        // Saved but not confirmed to this caller: the sheet closes with a toast saying so; a queued order
                        // arrives (and auto-approves) through the Gateway signal below.
                        dispatcher.orderCreationDeferred(status)
                        return
                    }
                    _syncOrdersModel()
                    dispatcher.orderAdded(newOrderId)
                    // "replayed": the server already had this order (a resend after a lost answer), the list is being re-read, and
                    // auto-approve never starts for a replay (KNOWN-ISSUES 135), whether or not a sync already landed the order.
                    if (status !== "replayed") _autoApproveNewOrder(newOrderId)
                })
        }

        function onUpdateOrder(orderId, fields) {
            // AO3b G-A: a queued edit is not applied locally yet. Reopening now would reverse the OLD lines, and any other
            // write would change the record the server compares the edit against.
            var held = dataModel.adjustHoldMessage(orderId)
            if (held !== "") {
                dispatcher.orderUpdateRefused(orderId, held)
                return
            }
            var cur = OrdersStore.getById(orderId)
            var wasCompleted = cur && cur.status === "completed"
            var toCompleted = fields.status === "completed"

            // RA2b-1: the server refuses EVERY write to a completed order from a role without adjustOrders. Refuse here too, on
            // the signal the detail sheet listens to (it may have been opened while the order was still pending), so nothing is
            // queued that would only be parked.
            if (wasCompleted && !_can("adjustOrders")) {
                dispatcher.orderUpdateRefused(orderId, qsTr("This order is completed. Ask a manager to change it."))
                return
            }

            // If status is changing to "completed", route through the full
            // completion flow (stock validation + FIFO deduction + sales record).
            if (toCompleted) {
                if (cur && !wasCompleted) {
                    // First persist all non-status fields so the order snapshot
                    // is complete when _tryCompleteOrder reads it back.
                    var nonStatusFields = {}
                    for (var k in fields) {
                        if (k !== "status") nonStatusFields[k] = fields[k]
                    }
                    if (Object.keys(nonStatusFields).length > 0)
                        OrdersStore.updateOrder(orderId, nonStatusFields)
                    // Now delegate to the orchestrated completion path.
                    // _tryCompleteOrder already calls _updateOrderInModel
                    // internally on both the success and failure paths — not
                    // repeated here.
                    _tryCompleteOrder(orderId, function(success) {
                        if (!success) {
                            dispatcher.orderCompletionFailed(orderId, dataModel.stockErrorMsg)
                            return
                        }
                        dispatcher.orderUpdated(orderId)
                    })
                    return
                }
            } else if (wasCompleted && fields.status !== undefined) {
                // Reverting a COMPLETED order back to pending/processing (or any
                // non-completed status) reverses booked stock/FIFO/sale events;
                // the role gate for it is the completed-order refusal above.
                // The completion deducted stock and booked sale events;
                // reopening MUST reverse both or the inventory and the
                // analysis reports permanently overcount (bug 1). This also
                // makes a later re-completion a clean, fresh deduction instead of
                // a second one stacked on top (bug 2). Reversal reads the order's
                // current consumption[] lineage, so it MUST run before the
                // updateOrder below (which may strip consumption from products).
                _reverseCompletedOrder(cur)
                // Persist the new status with consumption cleared off every line —
                // a reopened order holds no booked lineage until it completes again.
                var revertFields = {}
                for (var rk in fields) revertFields[rk] = fields[rk]
                if (revertFields.products === undefined) {
                    var cleared = []
                    var cp = cur.products || []
                    for (var ci = 0; ci < cp.length; ++ci) {
                        var lc = {}
                        for (var lk in cp[ci]) lc[lk] = cp[ci][lk]
                        lc.consumption = []
                        cleared.push(lc)
                    }
                    revertFields.products = cleared
                }
                OrdersStore.updateOrder(orderId, revertFields)
                _updateOrderInModel(orderId)
                dispatcher.orderUpdated(orderId)
                return
            }
            // Normal update path (status not changing completed↔non-completed).
            OrdersStore.updateOrder(orderId, fields)
            _updateOrderInModel(orderId)
            dispatcher.orderUpdated(orderId)
        }

        function onCompleteOrder(orderId) {
            _tryCompleteOrder(orderId, function(success) {
                if (!success) {
                    dispatcher.orderCompletionFailed(orderId, dataModel.stockErrorMsg)
                }
            })
        }

        function onDeleteOrder(orderId) {
            if (!_can("deleteOrders")) {
                dispatcher.errorOccurred("auth", "You do not have permission to delete orders")
                return
            }
            var order = OrdersStore.getById(orderId)
            if (order && order.status === "completed") {
                // A completed order has booked stock/FIFO/sale events —
                // deleting it outright would orphan all of that with no
                // reversal. Reopening (which already reverses everything,
                // see onUpdateOrder's revert branch) before delete is the
                // safe path; reject rather than silently cascade-reverse as
                // a side effect of what the user asked for as a plain delete.
                dispatcher.errorOccurred("order", "Completed orders can't be deleted directly — reopen it to pending first, then delete")
                return
            }
            OrdersStore.deleteOrder(orderId)
            _syncOrdersModel()
            dispatcher.orderDeleted(orderId)
        }

        function onAdjustOrder(orderId, newLines, reason, condition, note) {
            if (!_can("adjustOrders")) {
                dispatcher.errorOccurred("auth", "You do not have permission to adjust orders")
                return
            }
            // Owner "close and toast": the confirm sheet is already gone, so every outcome is announced here.
            _tryAdjustOrder(orderId, newLines, reason, condition, note, function(ok, status, message, dropped) {
                if (!ok) {
                    dispatcher.errorOccurred("order", message)
                    return
                }
                if (status === "applied") dispatcher.orderUpdated(orderId)
                if (status === "unconfirmed") dispatcher.errorOccurred("order", AdjustFlow.UNCONFIRMED_TEXT)
                else dataModel._adjustNotice(status, dropped)
            }, function() { dispatcher.orderAdjustNotice(AdjustFlow.SENDING_TEXT) })
        }

        // ── Inventory ─────────────────────────────────────────────────────────
        function onAddProduct(name, sku, category, description, price, unit, stock, minStock, sellingPrice, taxable, taxPercent) {
            if (!_can("manageInventory")) {
                dispatcher.errorOccurred("auth", "Only owner/admin can add products")
                return
            }
            InventoryStore.addProduct(name, sku, category, description, price, unit, stock, minStock, sellingPrice, taxable, taxPercent,
                undefined, undefined, undefined, function(ok, productId, refusal, status) {
                    if (!ok) {
                        // refusal = the cause (offline, over the 1 MiB doc limit, a value the planner refuses, a server
                        // refusal); nothing was queued, so there is nothing to retry blindly.
                        if (refusal) dispatcher.errorOccurred("inventory", refusal)
                        else dispatcher.errorOccurred("network", "Could not add product — try again")
                        return
                    }
                    // AP3a: queued = saved, the product appears when the server answers (onOperationApplied settles it), so no
                    // productAdded yet. unconfirmed = the server may have saved it: say so, offer no retry.
                    if (status === "unconfirmed") { dispatcher.errorOccurred("inventory", InventoryStore.addUnconfirmedMessage); return }
                    if (status === "applied") dispatcher.productAdded(productId)
                })
        }

        function onUpdateProduct(productId, fields, reason) {
            if (!_can("manageInventory")) {
                dispatcher.errorOccurred("auth", "Only owner/admin can update products")
                return
            }
            // Capture the pre-edit stock so we can reconcile the FIFO batch
            // ledger after the product update. A manual stock edit only touches
            // product.stock; without this the batch ledger (which backs the
            // Value / Potential-profit / by-supplier Analysis reports) drifts.
            var before = InventoryStore.getById(productId)
            var oldStock = before ? before.stock : undefined
            var refusal = InventoryStore.updateProduct(productId, fields, reason)
            if (refusal) {
                // Over the 1 MiB doc limit, or a restock of this product is still queued (review D-1): nothing
                // changed, so no batch reconcile and no productUpdated. The dialogs pre-check, this is the
                // backstop (e.g. import).
                dispatcher.errorOccurred("inventory", refusal)
                return
            }
            _reconcileBatchesForStockEdit(productId, oldStock, fields.stock)
            dispatcher.productUpdated(productId)
        }

        function onRestockProduct(productId, amount) {
            if (!_can("restock")) {
                dispatcher.errorOccurred("auth", "Only owner, admin or manager can restock products")
                return
            }
            InventoryStore.restock(productId, amount, undefined, undefined, undefined, function(ok, queued, refusal) {
                if (!ok) {
                    if (refusal) dispatcher.errorOccurred("inventory", refusal)
                    else dispatcher.errorOccurred("network", "Could not restock — try again")
                    return
                }
                // Queued: not applied yet, so no "restocked" signal; onOperationApplied settles it later.
                if (!queued) dispatcher.productRestocked(productId)
            })
        }

        function onDeleteProduct(productId) {
            if (!_can("manageInventory")) {
                dispatcher.errorOccurred("auth", "Only owner/admin can delete products")
                return
            }
            // Refuse delete while any open order still references this product;
            // historical (completed/cancelled) orders keep their line-item snapshot.
            var openRefs = OrdersStore.openOrdersForProduct(productId)
            if (openRefs.length > 0) {
                dispatcher.errorOccurred("inventory",
                    "Cannot delete: " + openRefs.length + " open order"
                    + (openRefs.length === 1 ? "" : "s")
                    + " reference this product (" + openRefs.slice(0, 3).join(", ")
                    + (openRefs.length > 3 ? "…" : "")
                    + "). Complete or cancel them first.")
                return
            }
            var refusal = InventoryStore.deleteRefusal(productId) || InventoryStore.deleteProduct(productId)
            if (refusal) {
                dispatcher.errorOccurred("inventory", refusal)
                return
            }
            dispatcher.productDeleted(productId)
        }

        // ── Sales ─────────────────────────────────────────────────────────────
        function onRecordSale(amount, itemCount) {
            SalesStore.recordSale(amount, itemCount)
        }

        // ── Staff ─────────────────────────────────────────────────────────────
        function onAddStaff(name, email, phone, role, department, joinDate, status, salary) {
            if (!_can("manageStaff")) {
                dispatcher.errorOccurred("auth", "Only owner/admin can add staff")
                return
            }
            StaffStore.addStaff(name, email, phone, role, department, joinDate, status, salary,
                function(ok, staffId) {
                    if (!ok) {
                        dispatcher.errorOccurred("network", "Could not add staff — try again")
                        return
                    }
                    dispatcher.staffAdded(staffId)
                })
        }

        function onUpdateStaff(staffId, fields) {
            if (!_can("manageStaff")) {
                dispatcher.errorOccurred("auth", "Only owner/admin can update staff")
                return
            }
            StaffStore.updateStaff(staffId, fields)
            dispatcher.staffUpdated(staffId)
        }

        function onDeleteStaff(staffId) {
            if (!_can("manageStaff")) {
                dispatcher.errorOccurred("auth", "Only owner/admin can delete staff")
                return
            }
            // Dormant until Gateway.provisioningAvailable is true (no staff
            // record has appUid yet), but once login provisioning is live an
            // admin with their own login could otherwise delete their own
            // staff record and cascade-remove their own tenant membership —
            // see AuthService.cleanupStaffAuthDocs. AuthStore.currentStaffId
            // is "" for a caller with no linked staff record, so this never
            // fires for an owner/admin who isn't also staff.
            if (AuthStore.currentStaffId && staffId === AuthStore.currentStaffId) {
                dispatcher.errorOccurred("staff", "You can't delete your own staff record — ask another owner or admin")
                return
            }
            StaffStore.deleteStaff(staffId)
            dispatcher.staffDeleted(staffId)
        }
    }

    // ── L4a: non-blanking data refresh (resume / reconnect / later pull-to-refresh) ─────────────────────────
    // Design: docs/superpowers/specs/2026-11-02-l4a-resume-refresh-design.md. The decisions (when to start, when the
    // fetched copy may replace the lists, how long a waiting refresh lives) are the pure RefreshPolicy.js; this block
    // only reads live state into a snapshot and drives the six stores' refreshFromFirebase().
    property real _lastSyncMs: 0          // lists last known complete and current (login sync start, or a refresh in which every store committed)
    property real _lastRefreshStartMs: 0
    property real _wantSinceMs: 0
    property string _wantTrigger: ""
    property bool _wantRearmed: false     // a discarded refresh may wait again once per trigger, so a stream of writes cannot loop it
    property bool _refreshRunning: false
    property int _refreshOutstanding: 0
    property var _refreshResults: []
    property string _refreshTrigger: ""
    property int lastRefreshAction: 0     // bumped when a refresh run ends (tests and later UI read it)
    property string lastRefreshOutcome: "" // "committed" | "partial" | ""

    // L4b refresh row (docs/superpowers/specs/2026-11-04-l4b-refresh-row-design.md). Read-only views of the engine's state
    // so a page can say how old the lists are and whether a refresh is on its way, plus the one thing it may ask for.
    readonly property real lastSyncMs: _lastSyncMs
    readonly property string refreshState: _refreshRunning ? "running" : (_wantTrigger !== "" ? "waiting" : "idle")
    // A manual refresh ended without the lists being updated: why = "gave-up" | "partial". Main.qml shows a toast.
    signal manualRefreshUnfinished(string why)
    property bool _lostCancelled: false   // the current run was cancelled as lost (a hung read), not by a reset

    function _refreshStoreList() {
        return [OrdersStore, InventoryStore, StockBatchStore, SupplierStore, StaffStore, TransactionStore]
    }

    function _refreshSnapshot() {
        var stores = _refreshStoreList()
        var busy = false
        for (var i = 0; i < stores.length; ++i)
            if (stores[i].loadingMore === true || stores[i]._resetPending === true || stores[i].refreshing === true) busy = true
        return {
            online: AuthService.isOnline === true,
            sessionOpen: AuthService.isSessionOpen(),
            accessBlock: AuthService.accessBlock,
            // A silent access check, or a token about to expire (its refresh runs a check), decides first.
            checking: AuthService.checking === true || AuthService.tokenNeedsRefresh(),
            refreshing: _refreshRunning,
            storeBusy: busy,
            outboxPending: OutboxStore.items.length,
            outboxRevision: OutboxStore.revision,
            gatewayInFlight: Gateway.inFlight,
            lockHeld: LockManager.anyHeld,
            editOpen: LockManager.anyEditing,
            photoPending: PhotoQueue.pendingCount
        }
    }

    // trigger: "resume" | "reconnect" | "manual". Returns { action: "run" | "wait" | "drop", reason }.
    function _request(trigger) {
        var now = Date.now()
        _cancelLostRun(now)
        var d = RefreshPolicy.decide(trigger, _refreshSnapshot(), now, _lastSyncMs, _lastRefreshStartMs)
        if (d.action === "run") {
            _clearWant()
            _wantRearmed = false   // a fresh request earns its own single retry; only the retry run itself (via _pollWant) keeps the flag (review 2 of #186)
            _startRefresh(trigger)
        } else if (d.action === "wait") {
            // A waiting MANUAL wish is only replaced by another manual tap: only a manual wish tells the user how it
            // ended, and a form closing (_onEditHoldsChanged) makes an automatic request that would swallow it (review #186).
            if (_wantTrigger !== "manual" || trigger === "manual") {
                _wantTrigger = trigger
                _wantSinceMs = now
                _wantRearmed = false
            }
            _refreshWaitTimer.restart()
        }
        return d
    }

    // Returns "run" | "wait" | "drop" (the automatic triggers and the L4a tests read only this).
    function requestRefresh(trigger) { return _request(trigger).action }

    // The refresh row's tap (L4b): ignores the 5 minute staleness rule, keeps the spacing and the whole gate.
    // Returns { action, reason } so the caller can say why a refresh is waiting or was refused.
    function manualRefresh() { return _request("manual") }

    function _clearWant() {
        _wantTrigger = ""
        _wantSinceMs = 0
        if (!_refreshRunning) _refreshWaitTimer.stop()   // while a run is out the timer also watches for a hung read
    }

    // A wish that ends without a run. Only a MANUAL one tells the user (resume and reconnect stay silent).
    function _abandonWant() {
        var manual = _wantTrigger === "manual"
        _clearWant()
        if (manual) manualRefreshUnfinished("gave-up")
    }

    // FirebaseService has no request timeout, so a hung read would leave "refreshing" up for good. A run older than
    // RUN_TTL_MS is cancelled: each store answers "superseded" and the run ends without marking the lists current.
    function _cancelLostRun(now) {
        if (!_refreshRunning || !RefreshPolicy.runLost(_lastRefreshStartMs, now)) return
        _lostCancelled = true
        var stores = _refreshStoreList()
        for (var i = 0; i < stores.length; ++i) stores[i]._cancelRefresh()
    }

    function _pollWant() {
        var now = Date.now()
        _cancelLostRun(now)
        if (_wantTrigger === "") { _clearWant(); return }   // nothing waiting; the timer only stays while a run is out
        if (RefreshPolicy.wantExpired(_wantSinceMs, now)) { _abandonWant(); return }
        var d = RefreshPolicy.decide(_wantTrigger, _refreshSnapshot(), now, _lastSyncMs, _lastRefreshStartMs)
        if (d.action === "run") {
            var t = _wantTrigger
            _clearWant()
            _startRefresh(t)
        } else if (d.action === "drop" && d.reason !== "too-soon") {
            _abandonWant()   // blocked, offline, or the lists became fresh another way: nothing left to wait for
        }
    }

    function _startRefresh(trigger) {
        _lastRefreshStartMs = Date.now()
        _refreshTrigger = trigger
        _refreshRunning = true
        _lostCancelled = false
        _refreshResults = []
        _refreshWaitTimer.restart()   // polls for a hung read (runLost) while the run is out
        var rev = OutboxStore.revision
        var guard = function() { return RefreshPolicy.swapOk(rev, _refreshSnapshot()) }
        var stores = _refreshStoreList()
        _refreshOutstanding = stores.length   // counted up front: an answer can never reach zero early
        for (var i = 0; i < stores.length; ++i) {
            if (!stores[i].refreshFromFirebase(guard, _onStoreRefreshed))
                _onStoreRefreshed("skipped")
        }
    }

    function _onStoreRefreshed(kind) {
        _refreshResults.push(kind)
        _refreshOutstanding--
        if (_refreshOutstanding > 0) return
        _refreshRunning = false
        var all = RefreshPolicy.allCommitted(_refreshResults)
        if (all) _lastSyncMs = Date.now()
        lastRefreshOutcome = all ? "committed" : "partial"
        lastRefreshAction++
        // A copy dropped because writes happened meanwhile is worth one more try once things are quiet.
        var rearm = false
        if (!all && _refreshResults.indexOf("discarded") !== -1 && !_wantRearmed && _refreshTrigger !== "") {
            _wantTrigger = _refreshTrigger
            _wantSinceMs = Date.now()
            _wantRearmed = true
            rearm = true
            _refreshWaitTimer.restart()
        }
        if (_wantTrigger === "") _refreshWaitTimer.stop()   // run over, nothing waiting: the watchdog is not needed
        // A manual refresh that ended without the lists updated tells the user, unless a retry is coming or a reset /
        // sign-out cancelled it (those load everything themselves; a hung read cancelled as lost is a real failure).
        var cancelledByReset = _refreshResults.indexOf("superseded") !== -1 && !_lostCancelled
        if (!all && !rearm && _refreshTrigger === "manual" && !cancelledByReset && AuthService.isSessionOpen())
            manualRefreshUnfinished("partial")
    }

    // The last edit form closed: the refresh that was held off (or forgotten after WANT_TTL_MS) gets one chance now.
    // Treated as a resume, so the 5 minute staleness and 15 s spacing rules still apply; a form that saved leaves the
    // outbox busy, so the gate then waits for the write to be acknowledged.
    function _onEditHoldsChanged() { if (LockManager.editHolds === 0) requestRefresh("resume") }

    Connections {
        target: LockManager
        function onEditHoldsChanged() { dataModel._onEditHoldsChanged() }
    }

    Timer {
        id: _refreshWaitTimer
        interval: RefreshPolicy.POLL_MS
        repeat: true
        running: false
        onTriggered: dataModel._pollWant()
    }

    Connections {
        target: AuthService
        // A full sync just started (sign-in, cold start, workspace change): treat the lists as current from now.
        // If that sync fails the lists stay stale for up to STALE_MS; a manual refresh covers it.
        function onTenantContextReady(tenantId, role) { dataModel._lastSyncMs = Date.now() }
        function onSignedOut() {
            dataModel._clearWant()
            dataModel._lastSyncMs = 0
            LockManager.resetEditHolds()
            dataModel._adjusts = ({})
        }
        function onIsOnlineChanged() { if (AuthService.isOnline) dataModel.requestRefresh("reconnect") }
    }

    // ── Discarded parked write -> re-read the affected stores (S3, P2) ──────────
    // docs/superpowers/specs/2026-09-30-s3-discard-resync-design.md. Gateway tells us
    // which entities the discarded write touched; each owning store does its existing
    // full syncFromFirebase() once (staff + removed_staff share StaffStore).
    // An entity with no client store (or an unknown one) is ignored. `stock_movement` can no longer
    // reach here: Gateway refuses it (P1 S2a-1). Keep in step with Gateway._collections
    // (tst_DataModel_discardResync checks every entity).
    readonly property var _resyncStoreByEntity: ({
        "inventory": "inventory",
        "stock_batch": "stock_batch",
        "order": "order",
        "staff": "staff",
        "removed_staff": "staff",
        "supplier": "supplier",
        "transaction": "transaction"
    })

    // Pure: the distinct store keys to re-read for `entities`, in order.
    function _storesToResync(entities) {
        var out = []
        var seen = {}
        var list = Array.isArray(entities) ? entities : []
        for (var i = 0; i < list.length; ++i) {
            var key = Object.prototype.hasOwnProperty.call(_resyncStoreByEntity, list[i]) ? _resyncStoreByEntity[list[i]] : ""
            if (key === "" || seen[key] === true) continue
            seen[key] = true
            out.push(key)
            // BC2 (design R1): a product delete drops the product's batches locally and no longer
            // sends batch deletes, so ANY inventory re-read must re-read batches too, or a
            // discarded parked delete restores the product without its cost layers.
            if (key === "inventory" && seen["stock_batch"] !== true) {
                seen["stock_batch"] = true
                out.push("stock_batch")
            }
        }
        return out
    }

    function _resyncForDiscard(entities) {
        var keys = _storesToResync(entities)
        for (var i = 0; i < keys.length; ++i) {
            if (keys[i] === "inventory") InventoryStore.syncFromFirebase()
            else if (keys[i] === "stock_batch") StockBatchStore.syncFromFirebase()
            else if (keys[i] === "order") OrdersStore.syncFromFirebase()
            else if (keys[i] === "staff") StaffStore.syncFromFirebase()
            else if (keys[i] === "supplier") SupplierStore.syncFromFirebase()
            else if (keys[i] === "transaction") TransactionStore.syncFromFirebase()
        }
    }

    Connections {
        target: Gateway
        function onParkedWriteDiscarded(requestId, entities) { _resyncForDiscard(entities) }
        // BC2: a rejected product delete (409) leaves the product on the server with all its
        // batches, but deleteProduct hid them locally. InventoryStore restores the product
        // itself; the batches come back by re-read. Also right when current is null (product
        // already gone elsewhere): the sweep removed the batches, the re-read confirms it.
        function onMutationConflicted(entity, entityId, current, action) {
            if (entity === "inventory" && action === "delete") _resyncForDiscard(["stock_batch"])
        }
    }

    // ── OrdersStore revision tracking ─────────────────────────────────────────

    Connections {
        target: OrdersStore
        function onRevisionChanged() { _syncOrdersModel() }
    }

    // C-3 (2026-09-26, Task 10): the deferred half of order completion —
    // reconciles a completion that was shown as done optimistically (queued
    // offline, or the await window ran out) once the server actually
    // answers. Only acts when an open completion has `undo` set (i.e. it was
    // shown as done already); a caller still waiting on recordOperation's
    // own callback gets its answer that way instead, and a re-plan reuses
    // the same key, so handling it here too would run the outcome twice.
    Connections {
        target: Gateway
        function onOperationApplied(requestId, opType, results, replay) {
            var open = dataModel._openCompletions[requestId]
            if (opType === "completeOrder" && open && open.undo) dataModel._settleApplied(requestId, results)
            // R4: a restock confirmed after its caller left (queued offline, slow, relaunch, replay).
            else if (opType === "restock") InventoryStore.onRestockApplied(requestId, results, replay)
            // AP3a: an add confirmed after its caller left (slow link, relaunch, replay).
            else if (opType === "addProduct") InventoryStore.onAddProductApplied(requestId, results, replay)
            else if (opType === "removeStock") InventoryStore.onRemoveStockApplied(requestId, results, replay)
            // AO3b: an order edit confirmed after its caller left (queued, slow link, relaunch).
            else if (opType === "adjustOrder") dataModel._onAdjustApplied(requestId, results, replay)
            // NO3a: an order confirmed after its caller left (queued, slow link, relaunch). A replay adds nothing (the list is re-read).
            else if (opType === "createOrder") dataModel._autoApproveNewOrder(OrdersStore.onCreateOrderApplied(requestId, results, replay))
        }
        function onOperationRejected(requestId, opType, rejection) {
            var open = dataModel._openCompletions[requestId]
            if (opType === "completeOrder" && open && open.undo) dataModel._onCompletionRejected(requestId, rejection)
            else if (opType === "restock") {
                var failure = InventoryStore.onRestockRejected(requestId, rejection)
                if (failure.length > 0 && dispatcher && typeof dispatcher.errorOccurred === "function")
                    dispatcher.errorOccurred("inventory", failure)
            }
            else if (opType === "addProduct") {
                var addFailure = InventoryStore.onAddProductRejected(requestId, rejection)
                if (addFailure.length > 0 && dispatcher && typeof dispatcher.errorOccurred === "function")
                    dispatcher.errorOccurred("inventory", addFailure)
            }
            else if (opType === "removeStock") {
                var removalFailure = InventoryStore.onRemoveStockRejected(requestId, rejection)
                if (removalFailure.length > 0 && dispatcher && typeof dispatcher.errorOccurred === "function")
                    dispatcher.errorOccurred("inventory", removalFailure)
            }
            else if (opType === "staffLink") {
                var linkFailure = StaffStore.onStaffLinkRejected(rejection)
                if (linkFailure.length > 0 && dispatcher && typeof dispatcher.errorOccurred === "function")
                    dispatcher.errorOccurred("staff", linkFailure)
            }
            else if (opType === "adjustOrder") {
                var adjustFailure = dataModel._onAdjustRejected(requestId, rejection)
                if (adjustFailure.length > 0 && dispatcher && typeof dispatcher.errorOccurred === "function")
                    dispatcher.errorOccurred("order", adjustFailure)
            }
            else if (opType === "createOrder") {
                var orderFailure = OrdersStore.onCreateOrderRejected(requestId, rejection)
                if (orderFailure.length > 0 && dispatcher && typeof dispatcher.errorOccurred === "function")
                    dispatcher.errorOccurred("order", orderFailure)
            }
        }
        // A write got parked, or Retry/Discard/prune un-parked one: the caption must follow.
        function onStuckTerminalCountChanged() { dataModel._refreshSyncing() }
    }

    // ── Private helpers ───────────────────────────────────────────────────────

    function _syncOrdersModel() {
        ordersModel.clear()
        for (var i = 0; i < OrdersStore.orders.length; ++i) {
            var o = OrdersStore.orders[i]
            ordersModel.append({
                orderId: o.orderId || "", customer: o.customer || "",
                items: o.items || 0, total: o.total || 0,
                status: o.status || "", date: o.date || ""
            })
        }
    }

    function _updateOrderInModel(orderId) {
        var o = OrdersStore.getById(orderId)
        if (!o) return
        for (var i = 0; i < ordersModel.count; ++i) {
            if (ordersModel.get(i).orderId === orderId) {
                ordersModel.set(i, {
                    orderId: o.orderId || "", customer: o.customer || "",
                    items: o.items || 0, total: o.total || 0,
                    status: o.status || "", date: o.date || ""
                })
                break
            }
        }
    }

    // Resolve an order line item back to an inventory record by productId
    // only. No name-based fallback: product names can legitimately duplicate
    // across distinct products, so matching by name here could silently
    // deduct stock from / attribute a sale to the wrong product. Every
    // current order-creation path (NewOrderDialog, OrderDetailDialog,
    // ImportPreviewDialog) always sets productId on a line item — a line
    // missing it is either truly pre-productId legacy data or a data bug,
    // and either way should surface as "not found" rather than be silently
    // guessed at by name.
    function _resolveInventory(lineItem) {
        if (!lineItem.productId) return null
        return InventoryStore.getById(lineItem.productId)
    }

    function _lineQty(lineItem) {
        if (lineItem.quantity !== undefined && lineItem.quantity !== null)
            return lineItem.quantity
        return lineItem.qty || 0
    }

    // Cross-store orchestration: validate stock, deduct via FIFO batch
    // consumption, and persist the sale.
    //
    // Key invariant: `product.stock` is the validation source of truth.
    // If the batch ledger drifts below product.stock (manual edit, import,
    // legacy data), we top up the oldest batch silently so the sale still
    // succeeds — never fail a customer-facing flow on a bookkeeping mismatch.
    //
    // ASYNC as of the async-write-sequencing design (round 4): stock
    // deduction now goes through Gateway.recordDelta, which can be
    // genuinely rejected server-side (another device already sold the last
    // units since step 1's local pre-check ran) — so this can no longer
    // return a synchronous true/false the way it used to. `callback(ok)`
    // fires once every line's deduction has actually resolved. On a
    // deduction rejection: the order is set to "out of stock" (same as
    // step 1's synchronous pre-check path) and stockErrorMsg is populated,
    // exactly like the old synchronous-failure path — callers that already
    // handled `if (!success) { ...stockErrorMsg... }` need no changes
    // beyond reading that result from the callback instead of a return
    // value. This is also where the ORIGINAL ask that started this whole
    // design — synchronized calls with a real busy indicator instead of a
    // decorative one — actually gets delivered, for this one flow: the
    // caller now has a genuine "still working" window to show one in.
    // orderId -> true while a completion for that order is between this
    // function's entry and its callback. Exists because the check right
    // above (`o.status === "completed"`) reads OrdersStore's LOCAL cache,
    // which only flips to "completed" at the very end of this function
    // (inside _afterAllDeltas, after every line's deduction has actually
    // resolved) — so a second call for the same order arriving before the
    // first one finishes sees the exact same stale "pending" status and
    // sails past that check, re-running the whole stock deduction + sale
    // recording from scratch. Bug found 2026-09-14: pressing Approve
    // twice (no indicator existed to say the first press was still
    // working — see OrderDetailDialog._save()) deducted stock twice and
    // doubled every Transaction History / Product History / Sales
    // Analysis entry, while the order's own product-line quantity looked
    // fine (it's never itself duplicated — only these side effects are).
    //
    // Deliberately NOT relying on LockManager for this: acquireLock's
    // server-side "sameHolder" check (functions/lib/lockLogic.js) always
    // re-grants a request from the SAME actorUid — required so a lock
    // renewal heartbeat can re-acquire its own lock — which means it does
    // NOT stop the same logged-in user from re-entering while their own
    // previous request is still in flight. This guard is orthogonal to
    // that: it protects this one entity id in THIS client process,
    // regardless of who's calling it or how many times the lock was
    // (re-)granted, so it covers every caller of this function —
    // OrderDetailDialog's save, OrdersPage._approveAllPending's bulk
    // loop, and onAddOrder's auto-approve branch alike.
    property var _completingOrderIds: ({})

    // C-3 fix (2026-09-26): order completion is now ONE atomic, replay-safe
    // operation sent through Gateway.recordOperation, replacing the per-line
    // FIFO-consume + deductStock chain (and its _afterAllDeltas compensation)
    // this function used before — the server transaction is atomic, so there
    // is nothing left to compensate. See docs/superpowers/specs/2026-09-20-
    // atomic-operation-outbox-design.md (D1-D5) and the 2026-09-20 plan's
    // Task 10. Design check-in decisions (2026-09-26, Taher): maxReplans
    // stays 3; a queued/offline completion keeps showing as `completed`
    // immediately (Task 11 layers a "Saved, syncing…" caption on top, it
    // does not gate this); reopening an order with an open completion is
    // fixed here too (see _reverseCompletedOrder below), not deferred.
    readonly property int maxReplans: 3

    // key -> { orderId, attempt, clampStock, plan, undo, callback }: operations
    // whose outcome is still open (queued, awaiting, or shown-completed-but-
    // unconfirmed). In-memory on purpose — the outbox is what is durable; this
    // is just bookkeeping for reconciling THIS client's local state when the
    // server eventually answers. Cleared on settle, permanent failure, or the
    // order being reopened before either happens (_reverseCompletedOrder).
    property var _openCompletions: ({})

    // Task 11 ("Saved, syncing"): orders whose completion is shown as done but not yet confirmed by
    // the server (an _openCompletions entry with undo !== null) AND whose write is not parked (a parked
    // write waits for Retry/Discard in the Stuck writes sheet; calling it "syncing" would contradict the
    // header line). A write that is stuck but still retrying (not server-rejected) stays "syncing". _openCompletions is a plain map QML
    // cannot observe, so _refreshSyncing() assigns a NEW object each time; bindings then re-evaluate.
    // Session-scoped on purpose (design D-2): after a relaunch the order is shown as it is on the server.
    property var syncingOrderIds: ({})
    property int completionsSyncing: 0

    function _refreshSyncing() {
        var ids = {}
        var n = 0
        for (var k in _openCompletions) {
            var open = _openCompletions[k]
            if (open && open.undo && !Gateway.isParkedKey(k) && !ids[open.orderId]) { ids[open.orderId] = true; ++n }
        }
        syncingOrderIds = ids
        completionsSyncing = n
    }

    // The ONLY way an open completion is dropped, so the syncing state can never go stale.
    function _closeOpen(key) {
        delete _openCompletions[key]
        _refreshSyncing()
    }

    // Auto-approve for a NEW order, after the server's answer (NO3a, D-NO-6). "" = nothing to approve (a replayed or unreadable
    // answer, a settled-live call, or the order is not in the list). The completion refusal is announced like a manual approve.
    function _autoApproveNewOrder(orderId) {
        if (!orderId || !OrdersStore.autoApproveEnabled || !OrdersStore.getById(orderId)) return
        _tryCompleteOrder(orderId, function(success) {
            if (!success)
                dispatcher.orderCompletionFailed(orderId, dataModel.stockErrorMsg)
        })
    }

    function _tryCompleteOrder(orderId, callback) {
        var o = OrdersStore.getById(orderId)
        if (!o) { if (callback) callback(false); return }
        if (o.status === "completed") { if (callback) callback(true); return }
        if (dataModel._completingOrderIds[orderId]) {
            dataModel.stockErrorMsg = "This order is already being completed — please wait"
            if (callback) callback(false)
            return
        }
        // Refuse up front when a line's product has a PARKED write (server rejected it, waiting for
        // Retry/Discard). The parked item holds `inventory/<id>` in OutboxStore.dueItems, so the stock
        // delta below would never be sent, its callback never fires, this order stays "already being
        // completed" and the FIFO deltas (other keys) drift from product.stock. Checked BEFORE the
        // in-flight set is touched and before any FIFO consumption, so a refusal has nothing to undo.
        // Same message as restock/delete (D2/D3). The order stays "pending" (not "out of stock").
        // PR #121 follow-up (Q1 = Z): a line whose product has ANY queued, unsynced edit is refused
        // too (price/stock on this device may not be what the server will hold). Parked wins when
        // both apply (it needs the user's action; a plain unsynced edit just needs to finish).
        var parkedNames = []
        var unsyncedNames = []
        var restockNames = []
        var adjustNames = []
        var removalNames = []
        var parkedSeen = {}
        var checkLines = o.products || []
        for (var pi = 0; pi < checkLines.length; ++pi) {
            var parkedInv = _resolveInventory(checkLines[pi])
            if (!parkedInv || parkedSeen[parkedInv.productId]) continue
            if (InventoryStore.hasParkedWrite(parkedInv.productId)) {
                parkedSeen[parkedInv.productId] = true
                parkedNames.push(checkLines[pi].name)
            } else if (InventoryStore.hasUnsyncedEdit(parkedInv.productId)) {
                parkedSeen[parkedInv.productId] = true
                unsyncedNames.push(checkLines[pi].name)
            } else if (InventoryStore.hasQueuedRestock(parkedInv.productId)) {
                // R4 (Q-A2): a queued restock has no local batch yet, so the stock figure on this device
                // is not what the server will hold. Same family as the unsynced-edit refusal.
                parkedSeen[parkedInv.productId] = true
                restockNames.push(checkLines[pi].name)
            } else if (InventoryStore.hasQueuedRemoval(parkedInv.productId)) {
                // S2e-2: a removal still on its way has not moved local stock or batches.
                parkedSeen[parkedInv.productId] = true
                removalNames.push(checkLines[pi].name)
            } else if (InventoryStore.hasQueuedAdjust(parkedInv.productId)) {
                // AO3b, owner 2026-12-07: same family. A queued order edit has not moved local stock or batches yet.
                parkedSeen[parkedInv.productId] = true
                adjustNames.push(checkLines[pi].name)
            }
        }
        if (parkedNames.length > 0 || unsyncedNames.length > 0 || restockNames.length > 0 || adjustNames.length > 0
                || removalNames.length > 0) {
            var msgs = []
            if (parkedNames.length > 0) msgs.push(parkedNames.join(", ") + ": " + InventoryStore.parkedWriteMessage)
            if (unsyncedNames.length > 0) msgs.push(unsyncedNames.join(", ") + ": " + InventoryStore.unsyncedEditMessage)
            if (restockNames.length > 0) msgs.push(restockNames.join(", ") + ": " + InventoryStore.restockPendingSaleMessage)
            if (adjustNames.length > 0) msgs.push(adjustNames.join(", ") + ": " + InventoryStore.adjustPendingSaleMessage)
            if (removalNames.length > 0) msgs.push(removalNames.join(", ") + ": " + InventoryStore.removalPendingMessage)
            dataModel.stockErrorMsg = msgs.join("; ")
            if (callback) callback(false)
            return
        }

        dataModel._completingOrderIds[orderId] = true
        _completeAttempt(orderId, false, 0, callback)
    }

    // Gathers exactly what CompletionPlan.build needs from the order + the
    // current local stock/batch state, and nothing else — kept separate from
    // _completeAttempt so the "what goes into a plan" concern stays readable
    // on its own.
    function _completionInput(o, epoch, clampStock) {
        var lines = []
        var stockByProduct = {}
        var batchesByProduct = {}
        var products = o.products || []
        for (var i = 0; i < products.length; ++i) {
            var p = products[i]
            var inv = _resolveInventory(p)
            lines.push({ line: p, productId: inv ? inv.productId : "", name: p.name, qty: _lineQty(p) })
            if (!inv) continue
            stockByProduct[inv.productId] = inv.stock
            if (!(inv.productId in batchesByProduct))
                batchesByProduct[inv.productId] = StockBatchStore.forProduct(inv.productId)
        }
        return { orderId: o.orderId, epoch: epoch, now: new Date().toISOString(), clampStock: clampStock,
                 lines: lines, stockByProduct: stockByProduct, batchesByProduct: batchesByProduct }
    }

    // The two things CompletionPlan.build needs from the store layer but must
    // not read itself (it's pure) — building the order's post-completion doc
    // and the sale docs that follow from it, via Task 9's pure builders.
    function _completionHooks(orderId, epoch) {
        return {
            orderUpdate: function(lines) {
                var r = OrdersStore.buildOrderUpdate(orderId, { status: "completed", products: lines, completionEpoch: epoch })
                return { before: r.before, after: r.after }
            },
            saleDocs: function(orderAfter) { return TransactionStore.buildSaleDocs(orderAfter, epoch) }
        }
    }

    // One attempt at completing `orderId`: plan, send, wire the result back to
    // _onCompletionResult. `attempt` counts prior re-plans (0 for the first
    // try); `clampStock` is true once a rejection has told us the sale must be
    // applied anyway (D3) rather than re-validated against a stock floor.
    function _completeAttempt(orderId, clampStock, attempt, callback) {
        var o = OrdersStore.getById(orderId)
        var epoch = OperationKeys.nextEpoch(o)
        var plan = CompletionPlan.build(_completionInput(o, epoch, clampStock), _completionHooks(orderId, epoch))
        if (!plan.ok) {
            // callback === null: the caller was already told "done" (a re-plan after a queued
            // completion), so this failure must be announced here or nobody ever hears of it.
            var planMsg = plan.errors.join("\n")
            _failCompletion(orderId, planMsg, plan.reason === "out-of-stock", callback, callback === null ? planMsg : "")
            return
        }
        var open = { orderId: orderId, attempt: attempt, clampStock: clampStock, plan: plan, undo: null, callback: callback }
        _openCompletions[plan.key] = open
        var online = (typeof AuthService !== "undefined" && AuthService) ? AuthService.isOnline === true : false
        Gateway.recordOperation("completeOrder", plan.ops, plan.key, { awaitServer: online }, function(res) {
            _onCompletionResult(plan.key, res)
        })
    }

    // Terminal, local-validation-or-permanent failure: release the guard,
    // optionally flag the order `out of stock`, and tell the caller.
    // `announce` = the cause text to toast, or "" for none. Non-empty only when nobody is waiting for
    // this answer any more (the caller was told "done" when the completion was queued), so the person
    // is told once, with the cause (Q-EC-2 A).
    function _failCompletion(orderId, message, markOutOfStock, callback, announce) {
        delete dataModel._completingOrderIds[orderId]
        if (markOutOfStock) OrdersStore.updateOrder(orderId, { status: "out of stock" })
        dataModel.stockErrorMsg = message
        _updateOrderInModel(orderId)
        if (callback) callback(false)
        if (typeof announce === "string" && announce.length > 0) _announceReverted(orderId, announce)
    }

    // One toast signal per finished-and-failed completion whose caller already left. Guarded like
    // stockRestorationSkipped above: headless tests run DataModel without a dispatcher.
    function _announceReverted(orderId, cause) {
        var o = OrdersStore.getById(orderId)
        var who = (o && o.customer) ? o.customer : orderId
        if (dispatcher && typeof dispatcher.orderCompletionReverted === "function")
            dispatcher.orderCompletionReverted(orderId, qsTr("Order for %1 was not completed:").arg(who) + " " + cause)
    }

    // recordOperation's callback fires exactly once per _completeAttempt call
    // with one of: the server answered in time (res.ok && !res.queued); it's
    // queued (offline, or not awaiting) or the await window ran out
    // (res.pending) — both shown to the user as done, optimistically; or a
    // rejection, handled by _onCompletionRejected.
    function _onCompletionResult(key, res) {
        var open = _openCompletions[key]
        if (!open) return // reopened (or otherwise superseded) before this answer arrived
        if (res.ok && !res.queued) { _settleApplied(key, res.results); return }
        if (res.ok || res.pending) {            // queued, offline, or the wait ran out: show it as done
            if (!open.undo) { open.undo = _applyPredicted(open.plan); _refreshSyncing() }
            _updateOrderInModel(open.orderId)
            if (open.callback) { var cb = open.callback; open.callback = null; cb(true) }
            return
        }
        _onCompletionRejected(key, res)
    }

    // The server's answer is the truth: overwrite whatever was predicted (or
    // apply directly, if nothing was predicted because the server answered
    // before the await window elapsed).
    function _settleApplied(key, results) {
        var open = _openCompletions[key]
        if (!open) return
        _reflectResults(results)
        _closeOpen(key)
        delete dataModel._completingOrderIds[open.orderId]
        _updateOrderInModel(open.orderId)
        if (open.callback) { var cb = open.callback; open.callback = null; cb(true) }
    }

    function _onCompletionRejected(key, rejection) {
        var open = _openCompletions[key]
        if (!open) return
        // S3 Discard (Gateway.discardParked answers { ok:false, error:"discarded", discarded:true },
        // no opIndex). The user chose to throw this completion away: it is NOT a server verdict to
        // repair and re-send (the generic path below would re-plan it clamped and queue the same
        // sale again, which the server rejects again, so Discard would never end). Undo what was
        // shown, release the guard, stop. The parkedWriteDiscarded resync re-reads the stores.
        if (rejection.discarded === true) {
            if (open.undo) { _revertPredicted(open.undo); open.undo = null }
            _closeOpen(key)
            if (open.callback) {
                _failCompletion(open.orderId, qsTr("This order's completion was discarded, so it was not completed"), false, open.callback)
            } else {
                delete dataModel._completingOrderIds[open.orderId]
                _updateOrderInModel(open.orderId)
            }
            return
        }
        var op = open.plan.ops[rejection.opIndex]
        if (open.undo) { _revertPredicted(open.undo); open.undo = null }
        // RA2b-1: the server refused WHO, not the stock. A re-plan gets the same answer, and the generic path would end by
        // flagging the order "out of stock". The gate runs before the replay check, so never claim "nothing was saved";
        // re-read instead.
        if (rejection.error === "role-not-allowed" || rejection.error === "no-tenant-context") {
            var refusal = rejection.error === "no-tenant-context" ? FailureCause.forAccess().text
                    : qsTr("your account is not allowed to complete it. Ask a manager to check the order")
            var queued = open.callback === null
            _closeOpen(key)
            _failCompletion(open.orderId, "Could not complete this order: " + refusal, false, open.callback, queued ? refusal : "")
            OrdersStore.syncFromFirebase()
            return
        }
        // Someone else already completed it: the operation's job is done.
        if (rejection.conflict && op && op.entity === "order" && rejection.current && rejection.current.status === "completed") {
            OrdersStore.applyRemoteOrder(rejection.current)
            _settleApplied(key, [])
            return
        }
        var wasQueued = open.callback === null      // the caller was already told "done"
        var onStockOp = op && op.entity === "inventory"
        if (onStockOp && !wasQueued && rejection.error === "insufficient-quantity") {
            _closeOpen(key)
            _failCompletion(open.orderId, FailureCause.forRejection(rejection, _nameForProduct(op.entityId)).text, true, open.callback)
            return
        }
        if (open.attempt >= maxReplans) {
            _closeOpen(key)
            var failName = (op && op.entity === "inventory") ? _nameForProduct(op.entityId) : ""
            var cause = FailureCause.forRejection(rejection, failName).text
            _failCompletion(open.orderId, "Could not complete this order: " + cause, true, open.callback, wasQueued ? cause : "")
            return
        }
        _reconcileFromRejection(op, rejection)
        _closeOpen(key)
        // D3: a sale that already happened is applied anyway (clamp + repair batch).
        _completeAttempt(open.orderId, open.clampStock || wasQueued, open.attempt + 1, open.callback)
    }

    function _reconcileFromRejection(op, rejection) {
        if (!op || rejection.current === undefined || rejection.current === null) return
        if (op.entity === "stock_batch") StockBatchStore.applyRemoteQty(op.entityId, rejection.current)
        else if (op.entity === "inventory") InventoryStore.applyRemoteStock(op.entityId, rejection.current)
        else if (op.entity === "order") OrdersStore.applyRemoteOrder(rejection.current)
    }

    function _nameForProduct(productId) {
        var inv = InventoryStore.getById(productId)
        return inv ? inv.name : productId
    }

    // Apply the plan's predicted post-state locally and remember how to undo
    // it (used for the optimistic "shown as completed" case only — a
    // server-confirmed result is reflected via _reflectResults instead).
    function _applyPredicted(plan) {
        var undo = { batches: {}, stock: {}, createdBatches: [], order: null, txIds: [] }
        for (var b in plan.predicted.batches) undo.batches[b] = StockBatchStore.applyRemoteQty(b, plan.predicted.batches[b])
        for (var p in plan.predicted.stock) undo.stock[p] = InventoryStore.applyRemoteStock(p, plan.predicted.stock[p])
        for (var c = 0; c < plan.predicted.created.length; ++c) {
            if (StockBatchStore.addLocalBatch(plan.predicted.created[c])) undo.createdBatches.push(plan.predicted.created[c].batchId)
        }
        undo.order = OrdersStore.applyRemoteOrder(plan.orderAfter)
        var docs = []
        for (var o = 0; o < plan.ops.length; ++o)
            if (plan.ops[o].entity === "transaction") docs.push(plan.ops[o].after)
        TransactionStore.addLocalEntries(docs)
        for (var d = 0; d < docs.length; ++d) undo.txIds.push(docs[d].txId)
        return undo
    }

    function _revertPredicted(undo) {
        for (var b in undo.batches) if (undo.batches[b] !== undefined) StockBatchStore.applyRemoteQty(b, undo.batches[b])
        for (var p in undo.stock) if (undo.stock[p] !== undefined) InventoryStore.applyRemoteStock(p, undo.stock[p])
        for (var c = 0; c < undo.createdBatches.length; ++c) StockBatchStore.removeLocalBatch(undo.createdBatches[c])
        if (undo.order) OrdersStore.applyRemoteOrder(undo.order)
        TransactionStore.removeLocalEntries(undo.txIds)
    }

    // results: the server's [{ entity, entityId, kind, after }]. Note:
    // SalesStore.recordSale() is deliberately not called from this path —
    // per its own doc comment it's a no-op wrapper kept for the Logic signal,
    // superseded by OrdersStore.revision's own recompute (applyRemoteOrder /
    // buildOrderUpdate's commit both bump it already).
    function _reflectResults(results) {
        var docs = []
        for (var i = 0; i < results.length; ++i) {
            var r = results[i]
            if (r.entity === "stock_batch") {
                if (r.kind === "delta") StockBatchStore.applyRemoteQty(r.entityId, r.after.qtyRemaining)
                else StockBatchStore.addLocalBatch(r.after)
            } else if (r.entity === "inventory") {
                InventoryStore.applyRemoteStock(r.entityId, r.after.stock)
            } else if (r.entity === "order") {
                OrdersStore.applyRemoteOrder(r.after)
            } else if (r.entity === "transaction") {
                docs.push(r.after)
            }
        }
        if (docs.length > 0) TransactionStore.addLocalEntries(docs)
    }

    // Find the open completion (if any) for `orderId` — _openCompletions is
    // keyed by operation key (order+epoch), not orderId, and only one can be
    // open per order at a time (guarded by _completingOrderIds), so a linear
    // scan of this small, in-memory, per-session map is the whole cost of not
    // keeping a second index nobody else needs.
    function _openCompletionKeyFor(orderId) {
        for (var k in dataModel._openCompletions) {
            if (dataModel._openCompletions[k].orderId === orderId) return k
        }
        return null
    }

    // Complete an imported order that arrived with status "completed".
    // Mirrors _tryCompleteOrder's FIFO consumption + sale recording, but never
    // FAILS on insufficient stock (owner decision "complete + report shortfall"):
    // it consumes what's available, tops up the deficit so the sale still books
    // with correct lineage, deducts product.stock, and reports the shortfall to
    // the caller. The import flow (ImportPreviewDialog) calls this for each
    // freshly-added order whose status is "completed".
    //   returns { ok: bool, understocked: bool }
    // review round 2: was synchronous (`return {ok, understocked}`) — its
    // ImportPreviewDialog caller looped over every newly-completed imported
    // order and used the return value immediately. consumeFifo's async
    // rewrite forced this to become callback-based too. Mirrors
    // adjustOrderForImport's existing precedent just below (already made
    // async in round 4 of the original async-write-sequencing project) —
    // same shape, not a new pattern for this file.
    function completeImportedOrder(orderId, callback) {
        var o = OrdersStore.getById(orderId)
        if (!o) { if (callback) callback({ ok: false, understocked: false }); return }
        var understocked = false
        var linesWithConsumption = []
        var products = o.products || []

        function _finish() {
            OrdersStore.updateOrder(orderId, {
                products: linesWithConsumption.length > 0 ? linesWithConsumption : undefined
            })
            SalesStore.recordSale(o.total, o.items)
            TransactionStore.recordSaleFromOrder(OrdersStore.getById(orderId))
            _updateOrderInModel(orderId)
            if (callback) callback({ ok: true, understocked: understocked })
        }

        var idx = 0
        function _nextLine() {
            if (idx >= products.length) { _finish(); return }
            var pp = products[idx]
            idx++
            var qqty = _lineQty(pp)
            var invP = _resolveInventory(pp)

            function _pushLine(consumption) {
                var line = {}
                for (var k in pp) line[k] = pp[k]
                line.consumption = consumption
                linesWithConsumption.push(line)
                _nextLine()
            }

            if (invP && qqty > 0) {
                if ((invP.stock || 0) < qqty) understocked = true
                StockBatchStore.consumeFifo(invP.productId, qqty, function(fifoResult) {
                    var consumption = fifoResult.consumption
                    function _afterConsumption() {
                        // Fire-and-forget by design here (unlike
                        // _tryCompleteOrder): this function's contract never
                        // branches on the deduction's outcome —
                        // `understocked` is already decided above from the
                        // pre-check, and clamp mode (not reject) means the
                        // delta is never rejected anyway.
                        InventoryStore.deductStock(invP.productId, qqty, function(result) {
                            if (!result || !result.ok)
                                console.warn("[DataModel] completeImportedOrder: deductStock did not confirm", JSON.stringify(result))
                        }, true /* clamp, don't reject — "complete + report shortfall" business rule */,
                        "sale" /* P1 S2d-2: a hint, the server types the derived row from the quantity it applied */)
                        _pushLine(consumption)
                    }
                    if (fifoResult.shortfall > 0) {
                        _topUpOldestSafe(invP.productId, fifoResult.shortfall, function() {
                            StockBatchStore.consumeFifo(invP.productId, fifoResult.shortfall, function(retryResult) {
                                for (var r = 0; r < retryResult.consumption.length; ++r)
                                    consumption.push(retryResult.consumption[r])
                                _afterConsumption()
                            })
                        })
                    } else {
                        _afterConsumption()
                    }
                })
            } else {
                if (!invP) console.warn("[DataModel] completeImportedOrder: line not resolved to inventory:", JSON.stringify(pp))
                _pushLine([])
            }
        }
        _nextLine()
    }

    // Import-facing counterpart to onAdjustOrder's signal handler. The
    // signal path (logic.adjustOrder -> onAdjustOrder -> _tryAdjustOrder)
    // is fire-and-forget: a bulk import applying several overwrite rows in
    // a loop would have no way to know which ones failed a stock check, so
    // failures would silently vanish into a single, likely-overwritten
    // global error toast instead of the import's own per-row summary.
    // Mirrors completeImportedOrder's existing precedent of calling
    // straight into DataModel instead of through the signal for exactly
    // this reason -- no RBAC check here either, matching that precedent,
    // since import-level access is gated at the import entry point, not
    // per adjustment operation.
    // callback({ ok, queued, message }): queued = saved, the server has not answered yet; message = why not (ok false), or that the
    // saved edit could not be read back.
    function adjustOrderForImport(orderId, newLines, reason, condition, note, callback) {
        _tryAdjustOrder(orderId, newLines, reason, condition, note, function(ok, status, message) {
            if (!callback) return
            callback({ ok: ok, queued: status === "queued",
                       message: status === "unconfirmed" ? AdjustFlow.UNCONFIRMED_TEXT : message })
        })
    }

    // Reverse a COMPLETED order back to an un-booked state. Mirrors a full
    // return on every line: restores each line's consumed batches to sellable
    // stock, credits product.stock, and appends a negating ledger event so the
    // sold/revenue/profit reports net the original sale back to zero. Used when
    // a completed order is reopened (status → pending/processing). Idempotent at
    // the call site: onUpdateOrder only invokes this on the completed→non-completed
    // edge, and clears consumption[] afterwards so a re-revert is a no-op.
    function _reverseCompletedOrder(o) {
        if (!o || !o.products) return
        // C-3 follow-up (2026-09-26, Task 10 design check-in decision 3): if
        // this order's completion is still open (queued offline, or shown as
        // completed while the await window ran out — see _openCompletions),
        // reopening it here must not leave that bookkeeping behind. Every
        // settle/reject handler above already treats a missing
        // _openCompletions[key] entry as "nothing to do" (its very first
        // line is `if (!open) return`), so clearing it is the whole fix: the
        // deferred operationApplied/operationRejected for the superseded
        // completion becomes a safe no-op instead of re-applying the
        // original sale's stock delta onto an order that's since been
        // reopened (and possibly already re-completed under a new epoch).
        var openKey = _openCompletionKeyFor(o.orderId)
        if (openKey) dataModel._closeOpen(openKey)
        delete dataModel._completingOrderIds[o.orderId]
        for (var i = 0; i < o.products.length; ++i) {
            var line = o.products[i]
            var qty = _lineQty(line)
            if (qty <= 0) continue
            var consumption = Array.isArray(line.consumption) ? line.consumption : []
            // Reverse-FIFO plan over the WHOLE line (return every unit).
            var plan = OrderAdjust.restorePlan(consumption, qty)
            var reversed = []
            for (var p = 0; p < plan.length; ++p)
                reversed.push({ batchId: plan[p].batchId, supplierId: plan[p].supplierId,
                                qtyConsumed: -plan[p].qty, unitCost: plan[p].unitCost })
            // Restore sellable stock (batch ledger + product.stock).
            if (plan.length > 0) {
                for (var pr = 0; pr < plan.length; ++pr)
                    _restoreFifoSafe(plan[pr].batchId, line.productId, plan[pr].qty)
            } else if (line.productId) {
                // Pre-FIFO line: no lineage — repair via topUpOldest.
                _topUpOldestSafe(line.productId, qty)
            }
            if (line.productId)
                InventoryStore.creditStockNoBatch(line.productId, qty, "sales_return",
                                                  "Order reopened - sale reversed - order " + o.orderId)
            // Negating ledger event so realised revenue/sold/profit unwind exactly
            // what completion booked. Reason "reopened" surfaces it in history.
            TransactionStore.recordReturn(o, { productId: line.productId, name: line.name, price: line.price },
                                          qty, reversed, "reopened", "restock",
                                          qsTr("Order reopened — sale reversed"))
        }
    }

    // ── Completed-order edit: one atomic operation (atomic-ops AO3b) ──────────
    // docs/superpowers/specs/2026-12-06-ao3b-adjust-order-wire-design.md. The decisions are AdjustFlow's and AdjustPlan's;
    // this only reads the stores, sends ONE operation and applies the server's answer. Nothing local changes before that.
    // key -> { orderId, ops, notRestocked, waiting, settled }, this launch only: after a relaunch the outbox still sends the
    // operation, and a late answer is applied or reported without the product name and the not-restocked list.
    property var _adjusts: ({})

    function _adjustWaiting(orderId) {
        for (var k in _adjusts)
            if (_adjusts[k].waiting && _adjusts[k].orderId === orderId) return true
        return false
    }

    // "" = the order may be written. Otherwise an edit of it is waiting for the server (or is stuck).
    function adjustHoldMessage(orderId) {
        if (!_adjustWaiting(orderId) && !OutboxStore.hasQueuedOperationFor("adjustOrder", "order", orderId)) return ""
        return OutboxStore.hasParkedForEntity("order", orderId) ? AdjustFlow.PARKED_TEXT : AdjustFlow.BUSY_TEXT
    }

    // Why an edit of this order cannot be sent right now, or "". The order sheet asks before it opens the confirm sheet.
    function adjustBlockedMessage(orderId) {
        if (AuthService.isOnline !== true) return AdjustFlow.OFFLINE_TEXT
        return adjustHoldMessage(orderId) || AdjustFlow.guardText({
            completionQueued: OutboxStore.hasQueuedOperationFor("completeOrder", "order", orderId)
                || _openCompletionKeyFor(orderId) !== null || _completingOrderIds[orderId] === true
        })
    }

    // callback(ok, status, message, notRestocked), exactly once:
    //   ok true:  status "applied" | "noop" | "queued" (saved, not answered) | "replayed" | "unconfirmed"
    //   ok false: status "refused" (nothing queued) or "rejected" (the server said no); message = why
    // onSent() runs just before the request goes out.
    function _tryAdjustOrder(orderId, newLines, reason, condition, note, callback, onSent) {
        function finish(ok, status, message, dropped) {
            dataModel.stockErrorMsg = ok ? "" : message
            if (callback) callback(ok, status, message, dropped || [])
        }
        function refuse(message) { finish(false, "refused", message) }
        var o = OrdersStore.getById(orderId)
        if (!o || o.status !== "completed") { refuse(AdjustFlow.NOT_COMPLETED_TEXT); return }
        var held = adjustBlockedMessage(orderId)
        if (held !== "") { refuse(held); return }

        // A plain array: the planner checks Array.isArray, and a list that crossed a signal may not pass it.
        var lines = newLines
        if (newLines && typeof newLines.length === "number") {
            lines = []
            for (var i = 0; i < newLines.length; ++i) lines.push(newLines[i])
        }
        var plan = AdjustPlan.build(AdjustFlow.makeInput({
            key: AdjustFlow.newKey(Date.now(), Math.random),
            order: OrdersStore.serverImageOf(orderId), newLines: lines,
            reason: reason || "", condition: condition || "", note: note || "",
            actorUid: AuthStore.uid || "", now: new Date(),
            ledger: TransactionStore.forOrder(orderId), ledgerComplete: !TransactionStore.hasMore,
            stockComplete: InventoryStore.listComplete && !StockBatchStore.hasMore,
            productOf: function(pid) { return InventoryStore.getById(pid) },
            batchesOf: function(pid) { return StockBatchStore.forProduct(pid) },
            computeTotals: function(list) { return OrdersStore.computeOrderTotals(list) }
        }))
        if (!plan.ok) {
            console.warn("[DataModel] order edit refused:", orderId, plan.reason, plan.errors ? plan.errors.join(" | ") : "")
            var names = []
            for (var n = 0; Array.isArray(lines) && n < lines.length; ++n) names.push(lines[n] ? lines[n].name : "")
            refuse(AdjustFlow.refusalText(plan, names))
            return
        }
        if (plan.noop) { finish(true, "noop", ""); return }
        var records = AdjustFlow.opRecords(plan.ops)
        for (var r = 0; r < records.length; ++r) {
            if (OutboxStore.hasParkedForEntity(records[r].entity, records[r].entityId)) { refuse(AdjustFlow.PARKED_TEXT); return }
            // S2e-2: a removal still on its way has not moved local stock or batches, so this plan was built on old ones.
            if (records[r].entity === "inventory" && InventoryStore.hasQueuedRemoval(records[r].entityId)) {
                refuse(InventoryStore.removalPendingMessage)
                return
            }
        }

        var entry = { orderId: orderId, ops: plan.ops, notRestocked: plan.notRestocked, waiting: true, settled: false }
        _adjusts[plan.key] = entry
        if (onSent) onSent()
        Gateway.recordOperation("adjustOrder", plan.ops, plan.key, { awaitServer: true }, function(res) {
            entry.waiting = false
            var kind = AdjustFlow.classify(res)
            if (kind === "queued") { finish(true, "queued", ""); return }
            // The Gateway signal for the same answer follows this callback: it must not do the work twice.
            entry.settled = true
            if (kind === "applied") {
                finish(true, _applyAdjust(res.results, res.idempotentReplay === true), "", entry.notRestocked)
                return
            }
            var text = AdjustFlow.failureText(res, _adjustProductName(res, entry.ops))
            _rereadAdjust(res)
            finish(false, "rejected", text)
        })
    }

    // The server's answer into the local stores, WITHOUT sending anything -> "applied" | "replayed" | "unconfirmed".
    // A replayed answer may be older than what this device holds, and an unreadable one says nothing: both re-read (D-AW-6).
    function _applyAdjust(results, replay) {
        if (replay) { _rereadAdjust("replayed"); return "replayed" }
        var out = AdjustPlan.reflect(results)
        if (!out.ok) {
            console.warn("[DataModel] order edit answer not applied:", out.detail)
            _rereadAdjust("unconfirmed")
            return "unconfirmed"
        }
        for (var c = 0; c < out.created.length; ++c) StockBatchStore.addLocalBatch(out.created[c])
        for (var batchId in out.batches) StockBatchStore.applyRemoteQty(batchId, out.batches[batchId])
        for (var productId in out.stock) InventoryStore.applyRemoteStock(productId, out.stock[productId])
        TransactionStore.addLocalEntries(out.txDocs)
        OrdersStore.applyRemoteOrder(out.order)    // last: whoever watches the order sees the stock already updated
        _updateOrderInModel(out.orderId)
        return "applied"
    }

    function _adjustNotice(status, notRestocked) {
        if (!dispatcher || typeof dispatcher.orderAdjustNotice !== "function") return
        var text = AdjustFlow.doneText(status, notRestocked)
        if (text === "") text = status === "noop" ? AdjustFlow.NOOP_TEXT : AdjustFlow.APPLIED_TEXT
        dispatcher.orderAdjustNotice(text)
    }

    function _adjustProductName(rejection, ops) {
        var p = InventoryStore.getById(AdjustFlow.productAt(rejection, ops))
        return p ? p.name : ""
    }

    function _rereadAdjust(outcome) {
        var scope = AdjustFlow.rereadScope(outcome)
        var entities = []
        if (scope.orders) entities.push("order")
        if (scope.inventory) entities.push("inventory")
        if (scope.batches) entities.push("stock_batch")
        if (scope.ledger) entities.push("transaction")
        _resyncForDiscard(entities)
    }

    // DataModel's Gateway connection routes late answers here; both do nothing when the live callback already settled the key.
    function _onAdjustApplied(requestId, results, replay) {
        var entry = _adjusts[requestId]
        delete _adjusts[requestId]
        if (entry && entry.settled) return
        var status = _applyAdjust(results, replay)
        if (status === "replayed" || !dispatcher) return    // the re-read shows it
        if (status === "unconfirmed") { dispatcher.errorOccurred("order", AdjustFlow.UNCONFIRMED_TEXT); return }
        _adjustNotice(status, entry ? entry.notRestocked : [])
    }

    // -> the message to announce, or "" (settled live already, or discarded on purpose).
    function _onAdjustRejected(requestId, rejection) {
        var entry = _adjusts[requestId]
        delete _adjusts[requestId]
        if (entry && entry.settled) return ""
        _rereadAdjust(rejection)
        return AdjustFlow.deferredFailureText(rejection, _adjustProductName(rejection, entry ? entry.ops : null))
    }

    // Reconcile a manual product.stock edit into the FIFO batch ledger so the
    // batch-derived Analysis reports (Value, Potential profit, by-supplier) stay
    // in sync with product.stock. A decrease drains oldest batches first
    // (consumeFifo); an increase tops up the newest batch (topUpOldest). The
    // decision is the pure StockReconcile.delta; the side effects reuse the same
    // primitives the order-completion flow uses. `fieldsStock` is undefined when
    // the edit didn't touch stock — delta() returns "none" in that case.
    function _reconcileBatchesForStockEdit(productId, oldStock, fieldsStock) {
        var d = StockReconcile.delta(oldStock, fieldsStock)
        if (d.action === "consume") {
            // Drain oldest batches. If the ledger had drifted below
            // product.stock and can't fully cover the decrease, that's
            // fine — consumeFifo's per-batch floor rejects rather than
            // partially applies (review round 2 async rewrite), so any
            // shortfall here just means fewer batches got touched; the
            // already-missing units simply aren't there to drain. Result
            // ignored — this is a best-effort ledger reconciliation, not a
            // decision any caller branches on.
            StockBatchStore.consumeFifo(productId, d.qty, function() {})
        } else if (d.action === "topup") {
            _topUpOldestSafe(productId, d.qty)
        }
    }
}
