pragma Singleton
import QtQuick
import "../components"
import "../helper/OrderMath.js" as OrderMath
import "../helper/RealisedMath.js" as RealisedMath
import "../helper/ImportMath.js" as ImportMath
import "../helper/DocLimits.js" as DocLimits
import "../helper/UnsyncedOverlay.js" as UnsyncedOverlay
import "../helper/PhotoQueueLogic.js" as PQL
import "../helper/StockMovements.js" as StockMovements
import "../helper/RestockPlan.js" as RestockPlan
import "../helper/RemoveStockPlan.js" as RemoveStockPlan
import "../helper/OperationKeys.js" as OperationKeys
import "../helper/RestockFlow.js" as RestockFlow
import "../helper/AddProductPlan.js" as AddProductPlan
import "../helper/AddProductFlow.js" as AddProductFlow
import "../helper/FailureCause.js" as FailureCause

QtObject {
    id: root

    property var products: []

    // Bounded collection (capped by realistic business size) — the UI needs
    // the full set for search/dropdowns, so we page to exhaustion rather than
    // exposing a partial list. Fetches happen in <=_pageSize chunks via
    // FirebaseService.query() instead of one unbounded FirebaseService.get(),
    // which is what silently truncated past Firestore's internal
    // response-size threshold (confirmed: 250 products -> 170 fetched).
    readonly property int _pageSize: 50
    property bool hasMore: true
    property bool loadingMore: false

    // Set instead of the reset being silently dropped when _resetAndFetch()
    // arrives while a fetch is already in flight (see the guard below) --
    // e.g. a genuine account switch mid-sync. Consumed by _fetchFromFirebase's
    // callback the moment loadingMore goes back to false: that in-flight
    // fetch chain is abandoned (its result is for the stale tenant/account)
    // and a fresh _resetAndFetch() runs immediately instead. Design: SKILLS.md
    // Skill 39's "residual trade-off" note.
    property bool _resetPending: false
    // True once EVERY page is loaded (nothing more to fetch, no fetch or reset in flight). Only then can a
    // row missing from `products` be called absent; before that the list is a partial 50-per-page view.
    readonly property bool listComplete: !hasMore && !loadingMore && !_resetPending
    property var _cursor: null
    // BC2: product deletes sent but not yet acked: productId -> { name, sku, stock }. In memory
    // only (a relaunch forgets them on purpose, see _onMutationApplied).
    property var _pendingDeletes: ({})

    // Bumped whenever `products` is reassigned. Consumers (DashboardPage,
    // InventoryPage) bind a watcher property to this to trigger their own
    // recomputation — Repeater/ColumnLayout sometimes lags on a bare
    // products-change signal, but a numeric revision flips reliably.
    property int revision: 0
    onProductsChanged: revision++

    // Only fetch here if tenant context is ALREADY known (lazy/warm
    // creation). On cold start with a persisted session this singleton can
    // be created (via DashboardPage's eager InventoryStore.revision binding)
    // before AuthStore.loadSession() has run, which would hit Firestore with
    // an unscoped path and 403. Main.qml's onTenantContextReady already
    // re-syncs every store once tenant context resolves — defer to that.
    Component.onCompleted: {
        if (AuthStore.tenantId.length > 0)
            _load()
        Gateway.mutationConflicted.connect(_onMutationConflicted)
        Gateway.mutationApplied.connect(_onMutationApplied)
        OutboxStore.itemsChanged.connect(_refreshSyncStates)
        _refreshSyncStates()
        Gateway.writeAcked.connect(_onWriteAcked)
        Gateway.parkedWriteDiscarded.connect(_onParkedWriteDiscarded)
        Gateway.batchMutationFailedPermanently.connect(_onBatchMutationFailedPermanently)
    }

    // Bulk-import chunking fix: every item Gateway.recordMutations("inventory", ...)
    // ever sends is a brand-new row (action "create" — see upsertMany, overwrites
    // of existing products route through the single-item updateProduct path
    // instead), so a permanent rejection always means "this row was added to
    // `products` optimistically and never actually reached Firestore" — safe to
    // just remove it, never a "revert someone else's edit" case.
    function _onBatchMutationFailedPermanently(entity, items, error) {
        if (entity !== "inventory" || !items || items.length === 0) return
        var failedIds = {}
        for (var i = 0; i < items.length; ++i) failedIds[items[i].entityId] = true
        var arr = products.filter(function(p) { return !failedIds[p.productId] })
        products = arr
        Toast.show(qsTr("%1 imported row(s) couldn't be saved and were removed. Please re-check and re-import them.").arg(items.length))
        ActivityLog.record("import_error",
            qsTr("Product import failed"),
            qsTr("%1 row(s) were rejected (%2) and removed from your device.").arg(items.length).arg(error),
            "")
    }

    // Component 3's client-side half (review finding C3, 2026-08-06) — see
    // OrdersStore._onMutationConflicted for the full explanation. Only
    // applies to plain recordMutation edits (name/price/category/etc via
    // updateProduct); deductStock/restock/creditStockNoBatch already go
    // through recordDelta, which doesn't use CAS and can't conflict this way.
    function _onMutationConflicted(entity, entityId, current, action) {
        if (entity !== "inventory") return
        var arr = products.slice()
        var idx = -1
        for (var i = 0; i < arr.length; ++i) {
            if (arr[i].productId === entityId) { idx = i; break }
        }
        if (current) {
            var normalized = _normalizeProducts([current])[0]
            if (idx >= 0) arr[idx] = normalized
            else arr.push(normalized)
        } else if (idx >= 0) {
            arr.splice(idx, 1)
        }
        products = arr
        // Taher 2026-10-06: the server row is gone (`current` null) -> nothing can ever consume the photos still
        // queued for this product, so discard them (and their local files). With a `current` the product still
        // exists, so its queued photos stay (a missing `photoIds` there just means a first photo, see below).
        if (!current) _purgeQueuedPhotos(entityId)
        // A rejected delete-conflict means the product still legitimately
        // exists (someone else edited it after this client's stale
        // `before`) and was just pushed back above — "your change didn't
        // save" would be confusing for what was actually a delete attempt.
        _dropPendingUpdateActivity(entityId, "")  // the edit never applied: no Activity entry
        if (action === "delete") {
            _dropPendingDelete(entityId)  // never applied: no Activity entry; the ack-time purge is skipped (the null-current case purges above)
            // Q13 (PH4 item 5): `current` null = the server row is already gone (deleted on another device),
            // so nothing was "restored" -- the local row stays removed above.
            if (current)
                Toast.show(qsTr("Couldn't delete — this product was updated elsewhere. It's been restored with the latest version."))
            else
                Toast.show(qsTr("This product was already deleted elsewhere."))
        } else {
            Toast.show(qsTr("This product was updated elsewhere — your change didn't save. Refreshed to the latest version."))
        }
    }

    function _load() {
        _resetAndFetch();
    }

    function _resetAndFetch() {
        _cancelRefresh()
        if (loadingMore) { _resetPending = true; return }
        products = [];
        hasMore = true;
        _cursor = null;
        _fetchFromFirebase();
    }

    function _normalizeProducts(arr) {
        // Normalize backend field names to local schema
        for (var i = 0; i < arr.length; ++i) {
            var p = arr[i];
            if (p.product_id && !p.productId) p.productId = p.product_id;
            if (p.currentStock !== undefined && p.stock === undefined) p.stock = p.currentStock;
            if (p.minimumStock !== undefined && p.minStock === undefined) p.minStock = p.minimumStock;
            if (!p.sku) p.sku = "";
            if (!p.category) p.category = "";
            if (!p.unit) p.unit = "pcs";
            if (!p.description) p.description = "";
            // `price` is COST. `sellingPrice` is what customers pay.
            // Default sellingPrice to cost for legacy docs that pre-date this field.
            if (p.sellingPrice === undefined || p.sellingPrice === null) p.sellingPrice = p.price || 0;
            if (p.taxable === undefined || p.taxable === null) p.taxable = false;
            if (p.taxPercent === undefined || p.taxPercent === null) p.taxPercent = 0;
            if (!p.size) p.size = "";
            if (!Array.isArray(p.photoIds)) p.photoIds = [];
            if (!p.supplierId) p.supplierId = "";
        }
        return arr;
    }

    function _fetchFromFirebase() {
        if (loadingMore) return;
        loadingMore = true;
        FirebaseService.query("inventory", { limit: _pageSize, startAfter: _cursor }, function(ok, result) {
            loadingMore = false;
            if (_resetPending) {
                _resetPending = false;
                _resetAndFetch();
                return;
            }
            if (!ok || !result) {
                console.warn("[InventoryStore] Firestore sync failed", FirebaseService.lastStatusCode, FirebaseService.lastError)
                return;
            }
            // S4: lay still-queued (pending or parked) product edits over the server copy.
            products = products.concat(_overlayUnsynced(_normalizeProducts(result.items)));
            hasMore = result.hasMore;
            _cursor = result.nextCursor;
            if (hasMore) {
                // Bounded collection: keep paging until Firestore reports no
                // more pages, so `products` ends up complete either way —
                // just fetched in bounded chunks instead of one unbounded
                // request.
                _fetchFromFirebase();
            } else {
                console.log("[InventoryStore] Synced", products.length, "products from Firestore (all pages),",
                            products.filter(function(p) { return p.photoIds.length > 0 }).length, "with photoIds");
            }
        });
    }

    // ── L4a non-blanking refresh (docs/superpowers/specs/2026-11-02-l4a-resume-refresh-design.md) ──
    // Pages the whole collection into a private buffer and replaces `products` only if guard() still allows it.
    // The list on screen is never blanked; loadingMore / hasMore are not touched (listComplete stays true).
    // done(kind): "committed" | "discarded" (guard said no) | "failed" (read failed, live list kept) |
    // "superseded" (a reset or clear took over). Returns false when it did not start.
    property bool refreshing: false
    property int _refreshSeq: 0
    property var _refreshDone: null

    function refreshFromFirebase(guard, done) {
        if (refreshing || loadingMore || _resetPending) return false
        refreshing = true
        _refreshDone = done
        _refreshPage(++_refreshSeq, [], null, guard)
        return true
    }

    function _finishRefresh(kind) {
        refreshing = false
        var d = _refreshDone
        _refreshDone = null
        if (typeof d === "function") d(kind)
    }

    function _cancelRefresh() {
        if (!refreshing) return
        _refreshSeq++
        _finishRefresh("superseded")
    }

    function _refreshPage(seq, acc, cursor, guard) {
        FirebaseService.query("inventory", { limit: _pageSize, startAfter: cursor }, function(ok, result) {
            if (seq !== _refreshSeq) return
            if (!ok || !result) {
                console.warn("[InventoryStore] refresh failed, keeping the list", FirebaseService.lastStatusCode, FirebaseService.lastError)
                _finishRefresh("failed")
                return
            }
            var next = acc.concat(_overlayUnsynced(_normalizeProducts(result.items)))
            if (result.hasMore) { _refreshPage(seq, next, result.nextCursor, guard); return }
            // A load that started while this copy was being read (a Transaction retry, a reset that raced the cancel)
            // is appending pages to the live list. Swapping now and letting its next page land on top would
            // duplicate rows, so the copy is dropped; the refresh asks again once the store is idle (review F1).
            if (loadingMore || _resetPending) { _finishRefresh("discarded"); return }
            var allowed = false
            try { allowed = (typeof guard === "function") ? guard() === true : false } catch (e) { allowed = false }
            if (!allowed) { _finishRefresh("discarded"); return }
            _commitRefresh(next, result.nextCursor)
            _finishRefresh("committed")
        })
    }

    function _commitRefresh(all, nextCursor) {
        products = all
        hasMore = false
        _cursor = nextCursor
    }

    function syncFromFirebase() { _resetAndFetch(); }

    // PR #122 S4. { productId: "pending" | "parked" } for products with an unsynced write,
    // rebuilt whenever the outbox changes. Drives the "Not synced" / "Rejected" badge. Same rule
    // as the sale guard (OutboxStore.unsyncedByEntity), so the two never disagree.
    property var syncStates: ({})

    function syncStateOf(productId) { return syncStates[productId] || "" }

    function _refreshSyncStates() {
        var next = UnsyncedOverlay.statesOf(OutboxStore.unsyncedByEntity("inventory"))
        // Only publish a real change: this runs on EVERY outbox write (each sale delta).
        if (JSON.stringify(next) !== JSON.stringify(syncStates)) syncStates = next
    }

    function _overlayUnsynced(arr) {
        return UnsyncedOverlay.overlayAll(arr, OutboxStore.unsyncedByEntity("inventory"))
    }

    // PR #121 device obs 1 + PR #122: Firestore rejects a doc over 1 MiB, so refuse BEFORE
    // anything is queued (nothing local changes, no ledger row, no retry loop).
    readonly property string tooLargeMessage: "This product is too large to save (over 1 MiB). Shorten the description."

    // "" = the edit may go ahead, otherwise the message to show: a restock or an order edit of this product is still
    // queued (restockHoldMessage, review D-1; adjustHoldMessage, AO3b) or the product is over the doc limit. Used by the dialogs before they
    // close and by updateProduct as the last line of defence.
    // P1 F1 (T8/T12): lowering stock in Edit Product needs a typed reason; the server refuses it otherwise (a terminal
    // 400 would lose the queued edit), so this says no BEFORE anything is queued. Order: restock hold, reason, size.
    readonly property string stockReasonMessage: qsTr("Say why the stock went down (at least 3 characters)")
    function updateRefusal(productId, fields, reason) {
        var idx = findIndexById(productId)
        if (idx < 0) return ""
        var held = restockHoldMessage(productId) || adjustHoldMessage(productId) || removalHoldMessage(productId)
        if (held !== "") return held
        if (fields && fields.stock !== undefined
                && StockMovements.editReasonProblem(products[idx].stock, fields.stock, reason) !== "") return stockReasonMessage
        return DocLimits.exceedsDoc(Object.assign({}, products[idx], fields || {})) ? tooLargeMessage : ""
    }

    function clear() {
        _cancelRefresh()
        products = []
        hasMore = true   // nothing is loaded now, so hasProduct() must answer "unknown", not "absent"
    }

    // INVARIANT (added 2026-07-30, after a real bug found in OrdersStore's
    // equivalent function): this field list must exactly match every field
    // addProduct's `doc` sends at creation — no more, no less. If they ever
    // drift (a field this whitelist defaults that creation doesn't send, or
    // vice versa), the very next clone silently reshapes the local cache
    // away from what's actually in Firestore, and the CAS backstop in
    // applyMutation (Component 3, async-write-sequencing design) will
    // reject a completely ordinary single-user edit as a false conflict —
    // not a rare race, a near-certainty on the second touch of any record.
    // Verified consistent as of this date; re-check both functions together
    // whenever either one changes. AP3a: the doc addProduct sends is now built by
    // AddProductPlan.build (server-minted ids); a drift test pins its key list to this one.
    function _clone() {
        var a = [];
        for (var i = 0; i < products.length; ++i) {
            var p = products[i];
            a.push({ productId: p.productId, name: p.name, sku: p.sku, category: p.category,
                      stock: p.stock, minStock: p.minStock,
                      price: p.price, sellingPrice: p.sellingPrice !== undefined ? p.sellingPrice : p.price,
                      taxable: !!p.taxable,
                      taxPercent: typeof p.taxPercent === "number" ? p.taxPercent : 0,
                      size: p.size || "",
                      unit: p.unit, description: p.description,
                      photoIds: Array.isArray(p.photoIds) ? p.photoIds.slice() : [],
                      supplierId: p.supplierId || ""});
        }
        return a;
    }

    // The other half of the _clone() invariant above: the exact shape
    // addProduct() sends on create. Pulled out to a standalone pure
    // function (no async args — id/supplierId are already-resolved values
    // by the time addProduct calls this) so tst_InventoryStore_cloneSymmetry.qml
    // can assert the two field lists match without needing the emulator
    // that addProduct's own async id/supplier minting requires end to end.
    // This is a narrower fix than OrdersStore's _normalizeOrder (which also
    // folds in the update/bulk-import paths) — see review notes on
    // pr_taher_bug_fixes for the trade-off; _normalizeRecord (bulk import)
    // still builds its own doc shape independently; its key set is pinned against this one
    // by tst_InventoryStore_cloneSymmetry (PR #136 review).
    function _newProductDoc(id, name, sku, category, stock, minStock,
                             price, sellingPrice, taxable, taxPercent,
                             size, unit, description, supplierId) {
        return { productId: id, name: name, sku: sku, category: category,
                 stock: stock, minStock: minStock,
                 price: price, sellingPrice: sellingPrice,
                 taxable: taxable, taxPercent: taxPercent,
                 size: size,
                 unit: unit, description: description || "",
                 photoIds: [],
                 supplierId: supplierId };
    }

    function totalProducts() { return products.length; }

    function lowStockCount() {
        var c = 0;
        for (var i = 0; i < products.length; ++i)
            if (products[i].stock <= products[i].minStock) c++;
        return c;
    }

    function totalItems() {
        var c = 0;
        for (var i = 0; i < products.length; ++i)
            c += products[i].stock;
        return c;
    }

    // Batches whose product still exists. Every function below that
    // reports on or totals batch data reads through this instead of
    // StockBatchStore.batches directly. Introduced 2026-09-02 to replace
    // four duplicated `if (!getById(b.productId)) continue` guards (added
    // one at a time while fixing two separate bugs -- Potential profit
    // going negative, Inventory Value not moving -- both caused by a
    // deleted product's orphaned batches) with one place to get it right.
    // See docs/superpowers/KNOWN-ISSUES.md and
    // docs/superpowers/specs/2026-09-02-cleanup-batches-photo-on-product-delete.md.
    function _activeBatches() {
        var bs = (typeof StockBatchStore !== "undefined" && StockBatchStore)
                ? (StockBatchStore.batches || []) : []
        var out = []
        for (var i = 0; i < bs.length; ++i) {
            if (getById(bs[i].productId)) out.push(bs[i])
        }
        return out
    }

    // FIFO inventory value. Walks open batches (qtyRemaining > 0) and
    // multiplies each by its captured unit cost — survives multi-supplier
    // restocking + price-change scenarios correctly. Falls back to the
    // legacy `stock × price` formula when no batches exist yet (e.g. at
    // the moment of first launch before the FIFO migration completes).
    function totalValue() {
        var bs = (typeof StockBatchStore !== "undefined" && StockBatchStore)
                ? (StockBatchStore.batches || [])
                : []
        if (bs.length === 0) {
            var legacy = 0
            for (var i = 0; i < products.length; ++i)
                legacy += (products[i].stock || 0) * (products[i].price || 0)
            return legacy
        }
        var v = 0
        var active = _activeBatches()
        for (var bi = 0; bi < active.length; ++bi) {
            var b = active[bi]
            v += (b.qtyRemaining || 0) * (b.unitCost || 0)
        }
        return v
    }

    // ── Value & profit aggregator helpers ────────────────────────────────
    // All of these return a `{ key → value }` map. They walk the batch
    // ledger or the transaction log without any allocation churn — fine to
    // call from a binding because the result map is recreated each call;
    // the page consumes it through a `_invWatcher` revision trigger.

    // Inventory value by productId (current snapshot).
    function valueByProduct() {
        var out = {}
        var bs = _activeBatches()
        for (var i = 0; i < bs.length; ++i) {
            var b = bs[i]
            var v = (b.qtyRemaining || 0) * (b.unitCost || 0)
            if (v <= 0) continue
            out[b.productId] = (out[b.productId] || 0) + v
        }
        return out
    }

    // Inventory value by supplierId. Empty key "" rolls up batches with no
    // recorded supplier so the report still balances against totalValue().
    function valueBySupplier() {
        var out = {}
        var bs = _activeBatches()
        for (var i = 0; i < bs.length; ++i) {
            var b = bs[i]
            var v = (b.qtyRemaining || 0) * (b.unitCost || 0)
            if (v <= 0) continue
            out[b.supplierId || ""] = (out[b.supplierId || ""] || 0) + v
        }
        return out
    }

    // Inventory value by category — joins batches → product → category.
    function valueByCategory() {
        var out = {}
        var bs = _activeBatches()
        for (var i = 0; i < bs.length; ++i) {
            var b = bs[i]
            var v = (b.qtyRemaining || 0) * (b.unitCost || 0)
            if (v <= 0) continue
            var p = getById(b.productId)
            var cat = p.category ? p.category : "(uncategorised)"
            out[cat] = (out[cat] || 0) + v
        }
        return out
    }

    // Realised profit over completed sales, grouped on the requested
    // dimension. Returns `{ key → { revenue, cogs, profit, tax, discount, margin } }`.
    // `field` ∈ "productId" | "supplierId" | "category" | "channel" | "staffId".
    //
    // Thin adapter over RealisedMath.byDimension (the single source of truth for
    // realised money aggregation). Reads STAMPED event net/tax/discount only — a
    // missing net fails closed to 0, never re-allocates the live order (SITE 4).
    // Multi-batch FIFO splits are remainder-reconciled (C). Margin is the markup
    // over cost: `profit / cogs`.
    //
    // `opts` (optional) carries the active filter scope so the by-dimension
    // sections honour the page's filters (A):
    //   { window:{from,to}|null, channel, staffId, category, supplierId }
    // Omitting opts (or passing nothing) sums the whole ledger — byte-for-byte
    // the legacy behaviour, so existing callers are unaffected.
    function realisedProfitByDimension(field, opts) {
        var entries = (typeof TransactionStore !== "undefined" && TransactionStore)
                ? (TransactionStore.entries || []) : []
        var lookups = {
            categoryOf: function(pid) { var p = getById(pid); return p ? (p.category || "") : null },
            orderLookup: function(oid) {
                return (typeof OrdersStore !== "undefined" && oid) ? OrdersStore.getById(oid) : null
            }
        }
        return RealisedMath.byDimension(field, entries, opts || null, lookups)
    }

    // Filtered realised totals block (gross/discount/net/tax/cogs/profit) over the
    // event log — the single reconciling source for the Revenue/Profit hero and
    // the export Totals block (SITE 5, D). `opts` is the same scope shape as
    // realisedProfitByDimension; omitting it sums the whole ledger.
    function realisedTotals(opts) {
        var entries = (typeof TransactionStore !== "undefined" && TransactionStore)
                ? (TransactionStore.entries || []) : []
        var lookups = {
            categoryOf: function(pid) { var p = getById(pid); return p ? (p.category || "") : null },
            orderLookup: function(oid) {
                return (typeof OrdersStore !== "undefined" && oid) ? OrdersStore.getById(oid) : null
            }
        }
        return RealisedMath.totals(entries, opts || null, lookups)
    }

    // Period-bucketed realised event walk for the on-screen chart / export
    // period tables. metric ∈ "net" | "profit". Both Revenue and Profit bins
    // now walk the SAME event log (SITE 5), so they reconcile to realisedTotals.
    // `opts` is the filter scope (date/channel/staff/category/supplier).
    function realisedBucketWalk(metric, periodIdx, opts) {
        var entries = (typeof TransactionStore !== "undefined" && TransactionStore)
                ? (TransactionStore.entries || []) : []
        var lookups = {
            categoryOf: function(pid) { var p = getById(pid); return p ? (p.category || "") : null }
        }
        return RealisedMath.bucketWalk(metric, periodIdx, entries, opts || null, new Date(), lookups)
    }

    // Potential profit on open stock — for each open batch, value at the
    // product's current sellingPrice minus the batch's captured unitCost.
    // Same return shape as realisedProfitByDimension. `field` ∈
    // "productId" | "supplierId" | "category".
    //
    // `opts` (optional) gates the batch walk by the active filter scope so the
    // export matches the on-screen Potential view. Only supplier + category
    // apply — Potential is a batch snapshot with no date/channel/staff lineage.
    //   { supplierId: "", category: "" }   ("" = all)
    function potentialProfitByDimension(field, opts) {
        var out = {}
        var filterSup = (opts && opts.supplierId) ? opts.supplierId : ""
        var filterCat = (opts && opts.category) ? opts.category : ""
        var bs = _activeBatches()
        for (var i = 0; i < bs.length; ++i) {
            var b = bs[i]
            var qty = b.qtyRemaining || 0
            if (qty <= 0) continue
            if (filterSup && (b.supplierId || "") !== filterSup) continue
            var p = getById(b.productId)
            if (filterCat) {
                var pcat = (p && p.category) ? p.category : "(uncategorised)"
                if (pcat !== filterCat) continue
            }
            var sell = p ? (p.sellingPrice !== undefined ? p.sellingPrice : (p.price || 0)) : 0
            var cost = b.unitCost || 0
            var revenue = qty * sell
            var cogs = qty * cost
            var key
            if (field === "productId")      key = b.productId || ""
            else if (field === "supplierId") key = b.supplierId || ""
            else if (field === "category")   key = (p && p.category) ? p.category : "(uncategorised)"
            else                              key = ""
            if (!out[key]) out[key] = { revenue: 0, cogs: 0, profit: 0, tax: 0, discount: 0, margin: 0 }
            out[key].revenue += revenue
            out[key].cogs    += cogs
            out[key].profit  += (revenue - cogs)
        }
        var keys = Object.keys(out)
        for (var k = 0; k < keys.length; ++k) {
            var row = out[keys[k]]
            row.margin = row.cogs > 0 ? (row.profit / row.cogs) * 100 : 0
        }
        return out
    }

    function formatCurrency(val) {
        var n = typeof val === 'number' ? val : parseFloat(String(val).replace(/[^0-9.]/g, ''));
        if (isNaN(n)) n = 0;
        // Up to 1 decimal so fractional discounts/taxes display exactly (₹4.5),
        // integers stay clean (₹15). Avoids "rounded display ≠ stored value".
        try { return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(n); }
        catch(e) { return '₹' + (Math.round(n * 10) / 10).toString(); }
    }

    // Async — see FirebaseService.mintCounterValue for why max(existing)+1
    // isn't safe (id reuse after delete, concurrent-add collisions).
    // AP3a: NO production caller any more (addProduct's id is minted inside the server transaction). Kept only because
    // operationLogic.addProduct.test.js R-1 pins the server counter's id format to this body; delete it and repoint
    // that test when the bulk import (step 4) moves to the server mint too.
    function nextProductId(callback) {
        var seedMax = 0;
        for (var i = 0; i < products.length; ++i) {
            var num = parseInt(String(products[i].productId).split('-')[1]);
            if (!isNaN(num) && num > seedMax) seedMax = num;
        }
        FirebaseService.mintCounterValue("counters/products", seedMax, function(ok, value) {
            callback(ok ? ('PRD-' + String(value).padStart(3, '0')) : "")
        })
    }

    function generateSku(name, numOfProducts = 0) {
        if (!name || name.length < 2) return "";
        var words = name.trim().split(/\s+/);
        var prefix = "";
        for (var i = 0; i < Math.min(words.length, 2); ++i)
            prefix += words[i].charAt(0).toUpperCase();
        var year = new Date().getFullYear();
        // numOfProducts always has a value (default param above), so the
        // only thing that decides the fallback is whether it's > 0.
        var num = numOfProducts > 0 ? numOfProducts : products.length + 1;
        var numStr = String(num).padStart(3, '0');
        return prefix + "-" + year + "-" + numStr;
    }

    // Shared by every _upsertManySync branch that needs a per-row-unique
    // SKU suffix during bulk import: the numeric tail of a "PRD-###"
    // productId. Using each row's own (already-unique) productId instead
    // of `products.length` is what fixes the original bug this branch was
    // built for — `products.length` is read from the *outer* `products`
    // property, which stays frozen at its pre-import value for the whole
    // loop (it's only reassigned once, after the loop, via `products =
    // arr`), so every row lacking a SKU in a batch used to collide on the
    // exact same generated suffix.
    function _idSuffixNumber(productId) {
        return parseInt(String(productId).split('-')[1]);
    }

    // atomic-ops AP3a (design 2026-11-16-ap3a-add-product-wire-design.md). One tap = ONE atomic server operation: the product, its
    // opening batch (only when stock > 0), a NEW supplier (only for a new name), the "created" history row and the Activity
    // row are written in one transaction and the server mints every id. A refused or repeated add burns no number and leaves
    // no orphan supplier or batch-less product. Needs a connection (D-AP-7): offline there is no id to show.
    readonly property string addOfflineMessage: AddProductFlow.OFFLINE_TEXT
    readonly property string addQueuedMessage: AddProductFlow.QUEUED_TEXT
    readonly property string addUnconfirmedMessage: AddProductFlow.UNCONFIRMED_TEXT
    readonly property string addDiscardedMessage: AddProductFlow.DISCARDED_TEXT
    function addDoneMessage(status, photoSkipped) { return AddProductFlow.doneText(status, photoSkipped) }
    // key -> true while a live callback has already settled the operation, so the Gateway signal that always follows
    // (onAddProductApplied/Rejected) does not repeat the effects. key -> typed name is this launch only.
    property var _addSettled: ({})
    property var _addNames: ({})

    // `party` may be "", a supplierId, an existing supplier name, a brand-new name, or the structured { id } / { newName }
    // (RestockFlow.supplierFor decides; a new supplier is created INSIDE the operation). `sellingPrice`, `unitCost`,
    // `taxPercent` and `minStock` default as AddProductFlow.makeInput says.
    // callback(ok, productId, refusal, status), exactly once:
    //   (true,  id, undefined, "applied")      the server applied it; the product, batch, history and Activity are in the local stores
    //   (true,  "", undefined, "queued")       saved but not answered yet (slow link); the product appears when the server answers
    //   (true,  "", undefined, "unconfirmed")  the server answered but the answer could not be read: the lists are re-read and NO retry is
    //                                          offered (a new tap is a new key, so a second product)
    //   (false, "", message)                   nothing was saved; `message` is the cause, show it instead of "try again"
    // `stockKind` (optional, LAST so no existing caller changes; P1 F4b): "opening" | "receipt", see AddProductPlan.build.
    function addProduct(name, sku, category, description, price, unit, stock, minStock, sellingPrice, taxable, taxPercent, party, unitCost, size, callback, stockKind) {
        function finish(ok, id, refusal, status) { if (callback) callback(ok, id, refusal, status) }
        // Pure checks first: a refusal queues nothing, burns no key and (D-AP3-2) shows its own text even when offline.
        var made = AddProductFlow.makeInput({
            key: AddProductFlow.newKey(Date.now(), Math.random), name: name, sku: sku, category: category, unit: unit, size: size,
            description: description, price: price, sellingPrice: sellingPrice, taxable: taxable, taxPercent: taxPercent, stock: stock,
            minStock: minStock, unitCost: unitCost, party: party, suppliers: SupplierStore.suppliers, now: new Date(),
            stockKind: stockKind })
        var plan = made.ok ? AddProductPlan.build(made.input) : made
        if (!plan.ok) {
            console.warn("[InventoryStore] add product refused:", plan.reason)
            finish(false, "", plan.reason === "too-large" ? tooLargeMessage : AddProductFlow.refusalText(plan.reason))
            return
        }
        // A supplier a queued restock or add creates is unknown to SupplierStore until the server answers, and the server does not
        // dedupe by name: the same new name now would make a second supplier. Known suppliers and "none" are not affected.
        var newSupplier = made.input.supplier
        if (newSupplier && typeof newSupplier.newName === "string"
                && RestockFlow.queuedNewSupplierClash(newSupplier.newName, OutboxStore.items)) {
            finish(false, "", AddProductFlow.supplierPendingText(newSupplier.newName))
            return
        }
        var online = (typeof AuthService !== "undefined" && AuthService) ? AuthService.isOnline === true : false
        if (!online) { finish(false, "", addOfflineMessage); return }

        _addNames[plan.key] = String(name === undefined || name === null ? "" : name).trim()
        Gateway.recordOperation("addProduct", plan.ops, plan.key, { awaitServer: true }, function(res) {
            var kind = AddProductFlow.classify(res)
            if (kind === "queued") { finish(true, "", undefined, "queued"); return }
            _addSettled[plan.key] = true
            if (kind === "applied") {
                var out = _applyAddProduct(plan.key, res.results, res.idempotentReplay === true)
                if (out.ok) finish(true, out.productId, undefined, "applied")
                else finish(true, "", undefined, "unconfirmed")
                return
            }
            finish(false, "", _addFailureText(plan.key, res))
        })
    }

    function _addFailureText(key, rejection) {
        var typed = _addNames[key] || ""
        delete _addNames[key]
        if (rejection && rejection.discarded === true) return addDiscardedMessage
        return FailureCause.forAddProduct(rejection, typed).text
    }

    // The ONE place a confirmed add reaches the local stores, whether the answer arrived to a waiting caller or later through
    // Gateway.operationApplied (queued, await window over, relaunch, replay). A replayed answer carries the product as of the
    // FIRST application, which can be older than the server's (sales since), so a replay adds nothing to the list and re-reads
    // the inventory instead. An answer that cannot be read as exactly one add ({ ok: false }) changes nothing locally and re-reads
    // everything the operation could have written (D-AP3-4: the server may have committed it; never offer a plain retry).
    function _applyAddProduct(key, results, replay) {
        delete _addNames[key]
        var out = applyAddProductResults(results, { replay: replay })
        if (out.ok && !replay) return out
        syncFromFirebase()
        StockBatchStore.syncFromFirebase()
        if (!out.ok) { SupplierStore.syncFromFirebase(); TransactionStore.syncFromFirebase() }
        return out
    }

    // Reflects a server-confirmed add into the local stores WITHOUT sending anything. Returns AddProductPlan.reflect's outcome;
    // when the answer is not exactly one add ({ ok: false }) NOTHING is applied. Idempotent: the supplier, batch, history row and
    // Activity row are skipped when already present, and the product is not added twice (a sync may have landed it first).
    // `opts.replay === true` leaves the product out (see _applyAddProduct).
    function applyAddProductResults(results, opts) {
        var out = AddProductPlan.reflect(results)
        if (!out.ok) {
            console.warn("[InventoryStore] add product results not applied:", out.detail)
            return out
        }
        if (out.supplier) SupplierStore.addLocalSupplier(out.supplier)
        if (out.batch) StockBatchStore.addLocalBatch(out.batch)
        TransactionStore.addLocalEntries([out.created])
        ActivityLog.adopt(out.activity)
        if (!(opts && opts.replay === true)) _addLocalProduct(out.product)
        return out
    }

    // The same field list _clone() reads and addProduct has always sent (see the _clone() invariant above).
    function _addLocalProduct(doc) {
        if (findIndexById(doc.productId) >= 0) return false
        var arr = _clone()
        arr.push(_newProductDoc(doc.productId, doc.name, doc.sku, doc.category, doc.stock, doc.minStock, doc.price, doc.sellingPrice,
                                !!doc.taxable, doc.taxPercent, doc.size || "", doc.unit, doc.description, doc.supplierId || ""))
        products = arr
        return true
    }

    // DataModel routes Gateway.operationApplied / operationRejected for opType "addProduct" here. Both are no-ops when the live
    // callback already settled the same key.
    function onAddProductApplied(requestId, results, replay) {
        if (_addSettled[requestId]) { delete _addSettled[requestId]; return }
        _applyAddProduct(requestId, results, replay === true)
    }

    // -> the message to announce, or "" (settled live already, or the person discarded it on purpose). Nothing exists server-side
    // after a rejection and nothing was applied locally, so there is nothing to undo.
    function onAddProductRejected(requestId, rejection) {
        if (_addSettled[requestId]) { delete _addSettled[requestId]; return "" }
        var text = _addFailureText(requestId, rejection)
        return (rejection && rejection.discarded === true) ? "" : "A queued product was not added. " + text
    }

    // Book the ledger side-effects for an imported product so analytics
    // (Value / Purchased / Profit / by-supplier) populate exactly as if the
    // product had been created in-app. Opening batch only when stock > 0.
    // transactionItems/stockBatchItems: caller-provided arrays this pushes
    // the built (but not-yet-written) docs into, instead of each call firing
    // its own individual Gateway write — see addBatchMany/recordCreatedMany.
    // pullBatchId: caller-supplied closure pulling from a pre-reserved
    // batch-id range (see upsertMany) — StockBatchStore.addBatch can't be
    // used here any more since it's async (mints its own id); this loop is
    // synchronous, same reason pullProductId/nameToSupplierId exist.
    function _bookImportedProduct(doc, transactionItems, stockBatchItems, pullBatchId) {
        var supplierId = doc.supplierId || "";
        var batchCost = (typeof doc.price === "number" && !isNaN(doc.price)) ? doc.price : 0;
        var txDoc = TransactionStore.recordCreated(doc.productId, doc.name, doc.stock, batchCost, {
            sku: doc.sku || "", category: doc.category || "", unit: doc.unit || "",
            sellingPrice: doc.sellingPrice, taxable: doc.taxable, taxPercent: doc.taxPercent,
            size: doc.size || "",
            minStock: doc.minStock || 0, description: doc.description || "",
            supplierId: supplierId, origin: "imported"
        }, supplierId, true);
        if (txDoc) transactionItems.push(txDoc);
        if (doc.stock > 0) {
            var batchDoc = StockBatchStore.addBatchWithId(pullBatchId(), doc.productId, supplierId, doc.stock, batchCost, "Imported stock", true);
            if (batchDoc) stockBatchItems.push(batchDoc);
        }
    }

    // Update a product's photoIds LOCALLY after the server has already confirmed an upload or
    // removal. uploadProductPhoto/deleteProductPhoto (functions/index.js) write photoIds
    // server-side directly, NOT through Gateway.recordMutation/applyMutation -- neither fits an
    // array-append/remove against a doc the handler itself reads (design spec, "Server" section) --
    // so this function does NOT call Gateway.recordMutation either; it only keeps the local cache
    // in sync so the UI doesn't wait for the next Firestore snapshot. Call on PhotoQueue.photoUploaded
    // (changeKind "add") and on a successful StorageService.removeProductPhoto callback for a
    // server-known photo (changeKind "remove"). Logs the same photo_change ledger entry setPhoto
    // used to -- one entry per photo now, rather than one per whole-array change, since a product
    // can have many photos (EditProductDialog.qml's "photo_change" case only checks
    // before/after non-emptiness to pick "added"/"removed" wording, so a photoId standing in for
    // the old URL string renders correctly unchanged).
    function applyPhotoIds(productId, photoIds, changedPhotoId, changeKind) {
        var idx = findIndexById(productId);
        if (idx < 0) return;
        var arr = _clone();
        arr[idx].photoIds = Array.isArray(photoIds) ? photoIds.slice() : [];
        products = arr;
        if (!changedPhotoId) return;
        if (changeKind === "add")
            TransactionStore.recordPhotoChange(productId, arr[idx].name, "", changedPhotoId);
        else if (changeKind === "remove")
            TransactionStore.recordPhotoChange(productId, arr[idx].name, changedPhotoId, "");
    }

    // Bulk import / upsert. Records carry the same shape as products plus an
    // optional `_conflictPolicy` string ("skip" | "overwrite" | "rename").
    // Returns { added, updated, skipped } counts.
    // Bulk import / upsert. Records carry the same shape as products plus an
    // optional `_conflictPolicy` string ("skip" | "overwrite" | "rename").
    // Async — callback({ added, updated, skipped, updatedProducts }).
    //
    // A synchronous per-row loop can't call the (now-async) id minters
    // mid-iteration, and minting one id per row over the network would be
    // slow for a big import anyway — so this pre-scans the batch for how
    // many fresh productIds and NEW supplier names it needs, reserves both
    // in ONE round-trip each via FirebaseService.mintCounterBatch, then runs
    // the original loop synchronously again against those pre-reserved
    // pools. All new/renamed rows are collected into a single
    // Gateway.recordMutations() call at the end instead of one
    // recordMutation() per row, matching SupplierStore.upsertMany's pattern.
    // Pure — no FirebaseService/network calls, and no reliance on the
    // singletons directly (existingProductIds/supplierNameExists are
    // passed in) — extracted specifically so this counting logic is
    // unit-testable without a live emulator. This is the correctness-
    // critical piece of the reservation scheme: an undercount here means
    // the loop below runs out of pre-reserved ids mid-way; an overcount
    // just wastes a few counter values, harmlessly.
    //
    // neededBatchIds mirrors neededProductIds' exact branching (a row
    // creates a new product doc iff it doesn't match an existing one, OR
    // it does and the conflict policy is "rename") — a companion FIFO
    // batch only exists for those same rows, and only when incoming stock
    // is positive (see _bookImportedProduct).
    function _scanUpsertManyNeeds(records, existingProductIds, supplierNameExists) {
        var neededProductIds = 0;
        var neededBatchIds = 0;
        var newSupplierNames = []; // unique, first-seen order
        var seenNames = {};
        for (var qi = 0; qi < records.length; ++qi) {
            var rr = records[qi];
            var pol = rr._conflictPolicy || "skip";
            var existsAlready = !!(rr.productId && existingProductIds[rr.productId]);
            var willCreateNewRow;
            if (existsAlready) {
                willCreateNewRow = (pol === "rename");
                if (willCreateNewRow) neededProductIds++;
            } else {
                // A row that doesn't match an existing product is a new
                // product, full stop — always needs a freshly minted id,
                // whether the productId column was left blank (the normal
                // case) or happened to have something typed in it that
                // doesn't match anything yet. Trusting a typed-but-unknown
                // id here is how two different rows can end up minting/
                // keeping the exact same number.
                willCreateNewRow = true;
                neededProductIds++;
            }
            if (willCreateNewRow && (parseInt(rr.stock) || 0) > 0) neededBatchIds++;

            if (!rr.supplierId && rr.supplier) {
                var key = String(rr.supplier).trim().toLowerCase();
                if (key.length > 0 && !seenNames[key] && !supplierNameExists(rr.supplier)) {
                    seenNames[key] = true;
                    newSupplierNames.push(String(rr.supplier).trim());
                }
            }
        }
        return { neededProductIds: neededProductIds, neededBatchIds: neededBatchIds, newSupplierNames: newSupplierNames };
    }

    // `stockKind` (optional, LAST; P1 F4b): "opening" | "receipt" for every product this import CREATES with stock.
    // Absent = the server's default (receipt). A value the server would refuse stops the import before anything is minted.
    function upsertMany(records, callback, stockKind) {
        var counts = { added: 0, updated: 0, skipped: 0, updatedProducts: [] };
        if (!records || records.length === 0 || StockMovements.stockKindProblem(stockKind) !== "") { if (callback) callback(counts); return; }

        var byIdPre = {};
        for (var pi = 0; pi < products.length; ++pi) byIdPre[products[pi].productId] = true;

        var scan = _scanUpsertManyNeeds(records, byIdPre, function(name) { return !!SupplierStore.findByName(name); });
        var neededProductIds = scan.neededProductIds;
        var neededBatchIds = scan.neededBatchIds;
        var newSupplierNames = scan.newSupplierNames;

        var seedProductMax = 0;
        for (var si = 0; si < products.length; ++si) {
            var n1 = parseInt(String(products[si].productId).split('-')[1]);
            if (!isNaN(n1) && n1 > seedProductMax) seedProductMax = n1;
        }
        var seedSupplierMax = 0;
        for (var sj = 0; sj < SupplierStore.suppliers.length; ++sj) {
            var n2 = parseInt(String(SupplierStore.suppliers[sj].supplierId).split('-')[1]);
            if (!isNaN(n2) && n2 > seedSupplierMax) seedSupplierMax = n2;
        }
        // Batch ids are year-scoped (BAT-<year>-NNN resets every year — see
        // StockBatchStore.nextBatchId) so both the seed scan and the
        // counter path itself are keyed off the current year, captured
        // once here (see the design doc's note on the accepted midnight-
        // rollover edge case).
        var currentYear = new Date().getFullYear();
        var batchPrefix = "BAT-" + currentYear + "-";
        var seedBatchMax = 0;
        for (var bk = 0; bk < StockBatchStore.batches.length; ++bk) {
            var bid = String(StockBatchStore.batches[bk].batchId || "");
            if (bid.indexOf(batchPrefix) !== 0) continue;
            var n3 = parseInt(bid.substring(batchPrefix.length));
            if (!isNaN(n3) && n3 > seedBatchMax) seedBatchMax = n3;
        }

        FirebaseService.mintCounterBatch("counters/products", seedProductMax, neededProductIds,
            function(prodOk, prodStart) {
            if (!prodOk) {
                console.warn("[InventoryStore] could not reserve product ids — import aborted");
                if (callback) callback(counts);
                return;
            }
            FirebaseService.mintCounterBatch("counters/suppliers", seedSupplierMax, newSupplierNames.length,
                function(supOk, supStart) {
                if (!supOk) {
                    console.warn("[InventoryStore] could not reserve supplier ids — import aborted");
                    if (callback) callback(counts);
                    return;
                }
                FirebaseService.mintCounterBatch("counters/stockBatches-" + currentYear, seedBatchMax, neededBatchIds,
                    function(batchOk, batchStart) {
                    if (!batchOk) {
                        console.warn("[InventoryStore] could not reserve stock batch ids — import aborted");
                        if (callback) callback(counts);
                        return;
                    }

                    var nameToSupplierId = {};
                    var supplierItems = [];
                    for (var ni = 0; ni < newSupplierNames.length; ++ni) {
                        var newSupId = 'SUP-' + String(supStart + ni + 1).padStart(3, '0');
                        var supDoc = SupplierStore.addSupplierWithId(newSupId, newSupplierNames[ni], true);
                        if (supDoc) supplierItems.push(supDoc);
                        nameToSupplierId[newSupplierNames[ni].toLowerCase()] = newSupId;
                    }
                    if (supplierItems.length > 0) SupplierStore.addSupplierWithIdMany(supplierItems);

                    var mintedProductIdx = 0;
                    function pullProductId() {
                        mintedProductIdx++;
                        return 'PRD-' + String(prodStart + mintedProductIdx).padStart(3, '0');
                    }
                    var mintedBatchIdx = 0;
                    function pullBatchId() {
                        mintedBatchIdx++;
                        return batchPrefix + String(batchStart + mintedBatchIdx).padStart(3, '0');
                    }
                    function resolveSupplierForRecord(r) {
                        if (r.supplierId) return r.supplierId;
                        if (!r.supplier) return "";
                        var byId = _resolveSupplierIdSyncKnown(r.supplier);
                        if (byId) return byId;
                        return nameToSupplierId[String(r.supplier).trim().toLowerCase()] || "";
                    }

                    _upsertManySync(records, pullProductId, resolveSupplierForRecord, pullBatchId, counts, stockKind);
                    if (callback) callback(counts);
                });
            });
        });
    }

    // Resolves `party` synchronously using ONLY already-known suppliers (an
    // existing SUP- id, or a name that already matches an existing
    // supplier) — never mints. Used by the upsertMany batch path, where
    // brand-new names are resolved from the pre-minted nameToSupplierId map
    // instead (see resolveSupplierForRecord above).
    function _resolveSupplierIdSyncKnown(party) {
        if (!party) return "";
        var raw = String(party);
        if (raw.indexOf("SUP-") === 0) {
            var byId = SupplierStore.getById(raw);
            return byId ? byId.supplierId : raw;
        }
        var byName = SupplierStore.findByName(raw);
        return byName ? byName.supplierId : "";
    }

    // The original synchronous upsert loop, pulling ids from the pools
    // upsertMany already reserved instead of minting inline. Collects every
    // new/renamed row into `mutationItems` and fires ONE
    // Gateway.recordMutations() call at the end instead of one
    // recordMutation() per row.
    function _upsertManySync(records, pullProductId, resolveSupplierForRecord, pullBatchId, counts, stockKind) {
        var arr = _clone();
        var byId = {};
        var updatedProducts = counts.updatedProducts;
        var mutationItems = [];
        var transactionItems = [];
        var stockBatchItems = [];
        for (var i = 0; i < arr.length; ++i) {
            byId[arr[i].productId] = i;
        }

        for (var k = 0; k < records.length; ++k) {
            var r = records[k];
            var policy = r._conflictPolicy || "skip";
            r.supplierId = resolveSupplierForRecord(r);

            // Match an existing product by productId only — never by name
            // or SKU (both can legitimately duplicate across products).
            var existingIdx = -1;
            if (r.productId && byId[r.productId] !== undefined)
                existingIdx = byId[r.productId];

            if (existingIdx >= 0) {
                if (policy === "skip") { counts.skipped++; continue; }
                if (policy === "rename") {
                    // Treat as new: assign fresh id (pre-reserved) and unique SKU
                    r.productId = pullProductId();

                    if (r.sku) { r.sku = ImportMath.renameSku(r.sku, counts.added); }
                    else {
                        r.sku = generateSku(r.name, _idSuffixNumber(r.productId));
                    }

                    var renamedDoc = _normalizeRecord(r);
                    arr.push(renamedDoc);
                    byId[r.productId] = arr.length - 1;
                    mutationItems.push({ entityId: renamedDoc.productId, action: "create", before: null, after: renamedDoc });
                    _bookImportedProduct(renamedDoc, transactionItems, stockBatchItems, pullBatchId);
                    counts.added++;
                    continue;
                }

                // overwrite — this is an EXISTING product (matched by
                // productId), not a new one. A blank sku on the incoming
                // row almost always just means "the CSV export/edit round
                // trip didn't carry the sku column" — it does not mean the
                // product itself has no SKU. Falling straight to
                // generateSku() here (as new-row/rename correctly do,
                // since those really are new products with nothing to
                // preserve) would silently replace the product's real,
                // already-correct SKU with a synthetic one on every bulk
                // edit that happens to omit that column. Preserve the
                // existing value first; only synthesize one if the stored
                // product itself somehow also has none (legacy data).
                if (!r.sku || r.sku.length === 0) {
                    r.sku = arr[existingIdx].sku || generateSku(r.name, _idSuffixNumber(r.productId));
                }
                // For overwrite operation we have to send it through logic and data model layer to update details.
                updatedProducts.push({productId: r.productId, fields: {
                                  name: r.name,
                                  sku: r.sku,
                                  category: r.category,
                                  description: r.description,
                                  unit: r.unit,
                                  price: r.price,
                                  sellingPrice: r.sellingPrice,
                                  taxable: !!r.taxable,
                                  taxPercent: r.taxable
                                      ? (typeof r.taxPercent === "number" ? r.taxPercent : parseCurrency(r.taxPercent))
                                      : 0,
                                  size: r.size || "",
                                  stock: r.stock,
                                  minStock: r.minStock,
                                  supplierId: r.supplierId
                              }})
                counts.updated++;
            } else {
                // New row — always mint a fresh id (see the pre-scan above
                // for why a typed-but-unmatched value in this column can't
                // be trusted as authoritative).
                r.productId = pullProductId();
                if (!r.sku || r.sku.length === 0) {
                    // Generate SKU if empty, for a new row
                    r.sku = generateSku(r.name, _idSuffixNumber(r.productId));
                }

                var doc = _normalizeRecord(r);
                arr.push(doc);
                byId[doc.productId] = arr.length - 1;
                mutationItems.push({ entityId: doc.productId, action: "create", before: null, after: doc });
                _bookImportedProduct(doc, transactionItems, stockBatchItems, pullBatchId);
                counts.added++;
            }
        }

        products = arr;
        // P1 F4b: every create above is a new product; label the ones that start with stock.
        for (var m = 0; stockKind && m < mutationItems.length; ++m)
            if (mutationItems[m].after.stock > 0) mutationItems[m].stockKind = stockKind;
        // >maxBatchSize rows means recordMutations() below splits into
        // multiple background sends (see Gateway._chunkItems) — the caller's
        // completion message should say so rather than imply everything is
        // already durably saved server-side the instant this function returns.
        counts.chunked = mutationItems.length > Gateway.maxBatchSize;
        if (mutationItems.length > 0) Gateway.recordMutations("inventory", mutationItems);
        if (transactionItems.length > 0) TransactionStore.recordCreatedMany(transactionItems);
        if (stockBatchItems.length > 0) StockBatchStore.addBatchMany(stockBatchItems);
    }

    function _normalizeRecord(r) {
        return {
            productId: r.productId,
            name: r.name || "",
            sku: r.sku || "",
            category: r.category || "",
            unit: r.unit || "Units (pcs)",
            description: r.description || "",
            price: typeof r.price === "number" ? r.price : parseCurrency(r.price),
            sellingPrice: typeof r.sellingPrice === "number"
                ? r.sellingPrice
                : (r.sellingPrice ? parseCurrency(r.sellingPrice) : 0),
            taxable: !!r.taxable,
            taxPercent: typeof r.taxPercent === "number"
                ? r.taxPercent
                : (r.taxPercent ? parseCurrency(r.taxPercent) : 0),
            size: r.size || "",
            stock: parseInt(r.stock) || 0,
            minStock: parseInt(r.minStock) || 0,
            // Already resolved (existing id/name, or pre-minted-for-this-batch
            // name) by _upsertManySync before _normalizeRecord is called.
            supplierId: r.supplierId || "",
            // Must exist at creation like _newProductDoc: _clone() always emits photoIds, and the
            // server CAS compares key sets, so an imported doc without it 409s on its first edit.
            photoIds: []
        };
    }

    function _mergeRecord(existing, incoming) {
        var merged = {};
        var keys = ["productId", "name", "sku", "category", "unit", "description",
                    "price", "sellingPrice", "taxable", "taxPercent",
                    "stock", "minStock", "supplierId"];
        for (var i = 0; i < keys.length; ++i) {
            var k = keys[i];
            // Empty incoming values fall back to existing — empty cells in the
            // import sheet shouldn't blow away data.
            var v = incoming[k];
            var isEmpty = v === undefined || v === null
                       || (typeof v === "string" && v.length === 0);
            merged[k] = isEmpty ? existing[k] : v;
        }
        // Recompute numeric fields safely
        merged.price = typeof merged.price === "number" ? merged.price : parseCurrency(merged.price);
        merged.sellingPrice = typeof merged.sellingPrice === "number"
            ? merged.sellingPrice
            : parseCurrency(merged.sellingPrice);
        merged.taxable = !!merged.taxable;
        merged.taxPercent = typeof merged.taxPercent === "number"
            ? merged.taxPercent
            : parseCurrency(merged.taxPercent);
        merged.stock = parseInt(merged.stock) || 0;
        merged.minStock = parseInt(merged.minStock) || 0;
        return merged;
    }

    function parseCurrency(val) {
        if (typeof val === "number") return val;
        if (!val) return 0;
        var n = parseFloat(String(val).replace(/[^0-9.\-]/g, ""));
        return isNaN(n) ? 0 : n;
    }

    // Markup % = (selling - cost) / cost — the retailer's "I price 30% above
    // what I paid" framing. Returns 0 when cost is 0 (can't divide).
    function averageMarkupPercent() {
        var sum = 0; var n = 0;
        for (var i = 0; i < products.length; ++i) {
            var p = products[i];
            var cost = p.price || 0;
            var sp = p.sellingPrice !== undefined ? p.sellingPrice : cost;
            if (!cost || cost <= 0) continue;
            sum += (sp - cost) / cost;
            n++;
        }
        return n > 0 ? Math.round((sum / n) * 100) : 0;
    }

    function markupPercentFor(p) {
        var cost = p.price || 0;
        var sp = p.sellingPrice !== undefined ? p.sellingPrice : cost;
        if (!cost || cost <= 0) return 0;
        return Math.round(((sp - cost) / cost) * 100);
    }

    // D2/D3 (PR #119): a write for this product the server rejected is PARKED in the outbox
    // until the user retries or discards it. A restock delta or a delete queued behind it
    // cannot be sent: the restock dialog would hang and drift (batch written, stock not), the
    // delete would hide the product locally and later 409 on a stale `before`. So both refuse
    // up front with this message and write nothing.
    readonly property string parkedWriteMessage: "Fix or discard the stuck change for this product first"
    function hasParkedWrite(productId) { return OutboxStore.hasParkedForEntity("inventory", productId) }

    // PR #121 follow-up (Taher, Q1 = Z): a product with ANY queued edit (retrying, in flight or
    // parked) is not sold: this device and the server may disagree on its price/stock. Stock
    // deltas from earlier sales do not count (OutboxStore.hasUnsyncedEditForEntity).
    readonly property string unsyncedEditMessage: "This product has a change that hasn't synced yet. Wait for it to sync first"
    function hasUnsyncedEdit(productId) { return OutboxStore.hasUnsyncedEditForEntity("inventory", productId) }

    // P1 F2 (CA-13): goods must leave through a sale or a named removal, never by deleting the record that holds them.
    // "" = the person may delete. Checked where the person asks (DataModel, Main), after the sync holds.
    readonly property string stockNotZeroMessage: qsTr("Still has stock. Use Remove stock for a real loss, or Edit to fix a wrong count, then delete")
    function deleteRefusal(productId) {
        var held = (hasParkedWrite(productId) ? parkedWriteMessage : "") || restockHoldMessage(productId)
                || adjustHoldMessage(productId) || removalHoldMessage(productId)
        if (held !== "") return held
        var p = getById(productId)
        return p && p.stock > 0 ? stockNotZeroMessage : ""
    }

    // Returns parkedWriteMessage or restockPendingMessage when refused (nothing changed), otherwise undefined.
    function deleteProduct(productId) {
        if (hasParkedWrite(productId)) return parkedWriteMessage
        if (hasQueuedRestock(productId)) return restockPendingMessage   // review D-1, see restockHoldMessage
        var adjusting = adjustHoldMessage(productId) || removalHoldMessage(productId)
        if (adjusting !== "") return adjusting
        var arr = _clone();
        var before = null
        var found = false
        for (var i = 0; i < arr.length; ++i) {
            if (arr[i].productId === productId) { before = arr[i]; arr.splice(i, 1); found = true; break; }
        }
        products = arr
        if (!found) return

        Gateway.recordMutation("inventory", productId, "delete", before, null)

        // BC2 (docs/superpowers/specs/2026-10-04-product-delete-batch-cascade-design.md): nothing
        // below the product delete itself is destroyed or logged before the server acks it. The
        // Activity entry and the queued-photo purge wait in _onMutationApplied; the batches are
        // removed by the server sweep (BC1). Keep what that entry needs until then.
        var pd = Object.assign({}, _pendingDeletes)
        pd[productId] = { name: before.name, sku: before.sku, stock: before.stock }
        _pendingDeletes = pd

        // Local-only: hide the product's batches (open AND exhausted) so valuation and pickers
        // show no ghosts. NOTHING is sent: a client batch delete ran before the ack and destroyed
        // the cost layers of a product whose delete was then rejected (PR #118 device test,
        // 2026-10-04). A 409 or a discarded parked delete restores them (DataModel resync).
        if (typeof StockBatchStore !== "undefined" && StockBatchStore && StockBatchStore.batches) {
            StockBatchStore.batches = StockBatchStore.batches.filter(function(b) { return b.productId !== productId })
        }
    }

    // BC2 (Q-BC-3 A): the server acked a recordMutation. Only a product delete we still remember
    // acts; after a relaunch between click and ack the memory is gone, so the Activity entry and
    // the photo purge are skipped (accepted: design R7, the server audit entry still exists).
    // Activity entries for product edits wait for the server's ack (same idea as the ledger rows,
    // which wait in the outbox via `dependsOn`). In-memory only, like _pendingDeletes: Activity is
    // a feed, not books-of-account, so an app death between edit and ack loses the entry, not the
    // ledger. { productId: [ { parentId, title, subtitle } ] }
    property var _pendingUpdateActivity: ({})

    function _queueUpdateActivity(productId, parentId, title, subtitle) {
        var map = Object.assign({}, _pendingUpdateActivity)
        var list = (map[productId] || []).slice()
        list.push({ parentId: parentId, title: title, subtitle: subtitle })
        map[productId] = list
        _pendingUpdateActivity = map
    }

    // parentId "" = drop every pending entry for the product; otherwise only that edit's.
    function _dropPendingUpdateActivity(productId, parentId) {
        var list = _pendingUpdateActivity[productId]
        if (!list) return []
        var keep = []
        var gone = []
        for (var i = 0; i < list.length; ++i) {
            if (parentId === "" || list[i].parentId === parentId) gone.push(list[i])
            else keep.push(list[i])
        }
        var map = Object.assign({}, _pendingUpdateActivity)
        if (keep.length > 0) map[productId] = keep
        else delete map[productId]
        _pendingUpdateActivity = map
        return gone
    }

    function _onParkedWriteDiscarded(requestId, entities) {
        var ids = Object.keys(_pendingUpdateActivity)
        for (var i = 0; i < ids.length; ++i) _dropPendingUpdateActivity(ids[i], requestId)
    }

    function _onWriteAcked(requestId, entity, entityId, action) {
        if (entity !== "inventory") return
        // Any acked action except delete: an edit made while the product's own create was still
        // queued merges INTO that create (OutboxStore.enqueue), so the ack says "create". A merged
        // delete drops the entry silently: the product is gone, there is nothing to report.
        var due = _dropPendingUpdateActivity(entityId, requestId)
        if (action === "delete") return
        for (var d = 0; d < due.length; ++d)
            ActivityLog.record("product_updated", due[d].title, due[d].subtitle, entityId)
    }

    function _onMutationApplied(entity, entityId, action) {
        if (entity !== "inventory" || action !== "delete") return
        if (!Object.prototype.hasOwnProperty.call(_pendingDeletes, entityId)) return
        var info = _pendingDeletes[entityId]
        _dropPendingDelete(entityId)
        ActivityLog.record("product_deleted",
                           "Product deleted: " + info.name,
                           (info.sku ? info.sku + " · " : "") + "stock " + (info.stock || 0),
                           entityId)
        _purgeQueuedPhotos(entityId)
    }

    function _dropPendingDelete(productId) {
        if (!Object.prototype.hasOwnProperty.call(_pendingDeletes, productId)) return
        var pd = Object.assign({}, _pendingDeletes)
        delete pd[productId]
        _pendingDeletes = pd
    }

    // Local photo cleanup after a committed delete. Best-effort, must never block or fail the
    // caller. PhotoQueue.discard reaches the native ImageProcessor singleton (registered only by
    // the real app's main.cpp), undefined in a headless test environment (same failure class as
    // Skill 58), hence the guard. Photos still in PhotoQueue (any state) never reached photoIds:
    // left alone they 404 once the delete lands, park as "failed" with no UI and keep their local
    // files. discard() replaces PhotoQueue.items, so filter() first and iterate the snapshot.
    // Confirmed photos are NOT removed here: the server sweeps the product's Storage prefix after
    // a committed delete (PH3 `pending_cleanup`). A client-side deleteProductPhoto loop ran before
    // the ack and wiped photos of a product that survived (PR #113 device test, 2026-10-04).
    // Do not reintroduce it.
    function _purgeQueuedPhotos(productId) {
        try {
            PhotoQueue.items.filter(function(q) { return q.productId === productId })
                .forEach(function(q) { PhotoQueue.discard(q.photoId) })
        } catch (e) {
            console.warn("[InventoryStore] queued-photo purge threw for", productId, e)
        }
    }

    // Shown when a restock quantity is not a positive number (callback's 3rd argument, so the
    // dialog and the dispatcher show it instead of "try again": retrying cannot help).
    readonly property string restockQtyRefusal: RestockFlow.refusalText("bad-quantity")

    // P1 S2d: the ledger LABEL may degrade, the stock change may not. Builds the one-row
    // `movements` for a stock delta of `signedQty`, or undefined (the server then derives an
    // `adjustment` row) when there is no kind or the pair is not acceptable: unknown kind, wrong
    // direction for the kind, zero or non-finite qty. Needed because Gateway.recordDelta refuses a
    // bad `movements` BEFORE queueing (the server's rejection would be terminal), so passing a bad
    // label through would drop the stock change itself, silently for the fire-and-forget credit.
    // CAUTION (P1 S2e-1): a kind that REQUIRES a reason (StockMovements.reasonRequired) sent without one is dropped
    // HERE too, so the stock change becomes an unreasoned derived `adjustment`. A caller of such a kind must check
    // StockMovements.reasonProblem BEFORE calling (KNOWN-ISSUES S2e-1 item 17, pinned in tst_InventoryStore_movementKinds).
    function _movementsFor(kind, signedQty, reason) {
        if (!kind) return undefined
        var movements = [StockMovements.make(kind, signedQty, reason)]
        var error = StockMovements.validate("inventory", { stock: signedQty }, {}, movements)
        if (error !== "") {
            console.warn("[InventoryStore] movement label dropped, stock change kept:", kind, signedQty, error)
            return undefined
        }
        return movements
    }

    // P1 S2d-2: the kind to send as a derived row's default, or undefined (the server then derives an
    // `adjustment`). Same principle as _movementsFor: a label the server would refuse is dropped here, never sent,
    // because Gateway.recordDelta refuses a bad hint BEFORE queueing and that would lose the stock change.
    function _kindHintFor(kind) {
        if (!kind) return undefined
        var error = StockMovements.validateKindHint("inventory", { stock: -1 }, undefined, kind)
        if (error !== "") {
            console.warn("[InventoryStore] kind hint dropped, stock change kept:", kind, error)
            return undefined
        }
        return kind
    }

    // atomic-ops R4 (design 2026-11-02-r4-restock-wire-design.md). A queued restock is not a second copy of
    // state: the durable outbox item IS the latch. The product stays out of the order picker and out of sales
    // until it applies or is discarded (Q-A2), and a second restock of it is refused meanwhile (R4-D1).
    readonly property string restockPendingMessage: "A restock for this product is still syncing. Wait for it to finish first"
    readonly property string restockPendingSaleMessage: "A restock for this product is still syncing. Sell it after it syncs"
    readonly property string restockDiscardedMessage: "This restock was discarded, so nothing was added"
    function hasQueuedRestock(productId) { return OutboxStore.hasQueuedOperationFor("restock", "inventory", productId) }

    // Review D-1 (PR #183 sweep). An edit or a delete of the product is a whole-record write: its `before` is the
    // local copy, which does not hold a queued restock's stock yet (nothing is applied locally until the server
    // answers). Queued behind the restock, it is sent after the restock landed, the server's compare-and-swap
    // (applyMutation, deep equality on `before`) no longer matches and answers 409, and the person is left with a
    // stuck change. So both are refused up front while the restock is queued, the same family as the sale hide
    // (R4-D4). "" = no hold. A restock that is itself parked is a stuck change: say so, waiting will not clear it.
    function restockHoldMessage(productId) {
        if (!hasQueuedRestock(productId)) return ""
        return hasParkedWrite(productId) ? parkedWriteMessage : restockPendingMessage
    }

    // AO3b (G-D): the same hold while a completed-order edit that moves this product's stock is queued. The edit is
    // applied locally only when the server answers, so a whole-record edit or delete would carry the old stock.
    readonly property string adjustPendingMessage: "An edit of an order with this product is still syncing. Wait for it to finish first"
    readonly property string adjustPendingSaleMessage: "An edit of an order with this product is still syncing. Sell it after it syncs"
    function hasQueuedAdjust(productId) { return OutboxStore.hasQueuedOperationFor("adjustOrder", "inventory", productId) }
    function adjustHoldMessage(productId) {
        if (!hasQueuedAdjust(productId)) return ""
        return hasParkedWrite(productId) ? parkedWriteMessage : adjustPendingMessage
    }

    // key -> true while a live callback has already settled the operation, so the Gateway signal that
    // always follows (see onRestockApplied/onRestockRejected) does not repeat the effects. key -> name is
    // this launch only: after a relaunch a rejection text simply has no product name.
    property var _restockSettled: ({})
    property var _restockNames: ({})

    // One tap = one atomic operation (supplier + batch + stock + purchase in ONE server transaction, the
    // server mints the ids). `party` may be "", a supplierId, an existing supplier name or a brand-new name, or
    // the structured { id } / { newName } the restock dialog sends (RestockFlow.supplierFor decides; a new
    // supplier is created INSIDE the operation, never before it). `unitCost` that is not a number defaults to the product's cost.
    // callback(ok, queued, refusal), exactly once:
    //   (true,  false)           the server applied it; stock, batch, purchase and Activity are updated
    //   (true,  true)            saved but not answered yet (offline or slow); nothing changes locally until
    //                            the server confirms, the product is held back from sales meanwhile
    //   (false, false, message)  nothing was saved; `message` is the cause, show it instead of "try again"
    function restock(productId, amount, party, unitCost, reason, callback) {
        function finish(ok, queued, refusal) { if (callback) callback(ok, queued, refusal) }
        var current = getById(productId)
        if (!current) { finish(false, false); return }
        // Pure checks first: a refusal queues nothing and burns no key.
        var made = RestockFlow.makeInput({
            key: RestockFlow.newKey(Date.now(), Math.random), product: current, qty: amount, unitCost: unitCost,
            reason: reason, party: party, suppliers: SupplierStore.suppliers, now: new Date() })
        var plan = made.ok ? RestockPlan.build(made.input) : made
        if (!plan.ok) {
            console.warn("[InventoryStore] restock refused:", plan.reason, amount)
            finish(false, false, RestockFlow.refusalText(plan.reason))
            return
        }
        // D2: a parked write for this product would hold `inventory/<id>` and the restock could never be
        // sent. R4-D1: nor can a second restock start while one is still queued or in flight.
        if (hasParkedWrite(productId)) { finish(false, false, parkedWriteMessage); return }
        if (hasQueuedRestock(productId)) { finish(false, false, restockPendingMessage); return }
        if (hasQueuedRemoval(productId)) { finish(false, false, removalPendingMessage); return }
        // Review pass 3, option A: a new supplier is created inside a queued restock and unknown to SupplierStore until
        // the server answers, so the same new name on a second restock would make a second supplier. Refused; known
        // suppliers and "no supplier" are not affected.
        var newSupplier = made.input.supplier
        if (newSupplier && typeof newSupplier.newName === "string"
                && RestockFlow.queuedNewSupplierClash(newSupplier.newName, OutboxStore.items)) {
            finish(false, false, RestockFlow.supplierPendingText(newSupplier.newName))
            return
        }

        _restockNames[plan.key] = current.name
        var online = (typeof AuthService !== "undefined" && AuthService) ? AuthService.isOnline === true : false
        Gateway.recordOperation("restock", plan.ops, plan.key, { awaitServer: online }, function(res) {
            var kind = RestockFlow.classify(res)
            if (kind === "queued") { finish(true, true); return }
            _restockSettled[plan.key] = true
            if (kind === "applied") {
                _applyRestock(plan.key, res.results, res.idempotentReplay === true)
                finish(true, false)
                return
            }
            finish(false, false, _restockFailureText(plan.key, res))
        })
    }

    function _restockFailureText(key, rejection) {
        var name = _restockNames[key] || ""
        delete _restockNames[key]
        if (rejection && rejection.discarded === true) return restockDiscardedMessage
        return FailureCause.forRestock(rejection, name).text
    }

    // The ONE place a confirmed restock reaches the local stores, whether the answer arrived to a waiting
    // caller or later through Gateway.operationApplied (queued offline, await window over, or after a
    // relaunch). A replayed answer carries the stock as of the FIRST application (review O3), so it leaves
    // stock alone and re-reads the inventory and the batches. An answer that cannot be read as exactly one
    // restock changes nothing locally and re-reads everything the operation could have touched.
    function _applyRestock(key, results, replay) {
        delete _restockNames[key]
        var out = applyRestockResults(results, { replay: replay })
        // R5b D-R5b-7, legacy only: a restock queued by a build that sent no feed op is answered without a feed row, so
        // this device writes it the old way. Every answer to a restock sent by this build carries the server's row,
        // which applyRestockResults has already adopted. shortcut: remove with the next release after R5b is deployed.
        if (out.ok && !out.activity) {
            var text = RestockFlow.activityText(out, out.supplierId ? SupplierStore.nameOf(out.supplierId) : "")
            ActivityLog.record("product_restocked", text.title, text.subtitle, out.productId)
        }
        if (out.ok && !replay) return
        syncFromFirebase()
        StockBatchStore.syncFromFirebase()
        if (!out.ok) { SupplierStore.syncFromFirebase(); TransactionStore.syncFromFirebase() }
    }

    // DataModel routes Gateway.operationApplied / operationRejected for opType "restock" here. Both are
    // no-ops when the live callback already settled the same key.
    function onRestockApplied(requestId, results, replay) {
        if (_restockSettled[requestId]) { delete _restockSettled[requestId]; return }
        _applyRestock(requestId, results, replay === true)
    }

    // -> the message to announce, or "" (settled live already, or the person discarded it on purpose).
    // Nothing exists server-side after a rejection and nothing was applied locally, so there is nothing to undo.
    function onRestockRejected(requestId, rejection) {
        if (_restockSettled[requestId]) { delete _restockSettled[requestId]; return "" }
        var text = _restockFailureText(requestId, rejection)
        return (rejection && rejection.discarded === true) ? "" : "A queued restock was not saved. " + text
    }

    // ── Remove stock (P1 S2e-2: loss, theft, destroyed, write-off, gift, free sample) ────────────
    readonly property string removalPendingMessage: qsTr("A stock removal of this product is still syncing. Wait for it to finish first")
    readonly property string removalOfflineMessage: qsTr("Connect to the internet to remove stock")
    readonly property string batchesLoadingMessage: qsTr("Stock batches are still loading. Try again in a moment")
    function hasQueuedRemoval(productId) { return OutboxStore.hasQueuedOperationFor("removeStock", "inventory", productId) }
    // The order pickers hide a product whose stock is about to change: this phone's count and batches are not yet the server's.
    function hasQueuedStockChange(productId) { return hasQueuedRestock(productId) || hasQueuedRemoval(productId) }
    function removalHoldMessage(productId) {
        if (!hasQueuedRemoval(productId)) return ""
        return hasParkedWrite(productId) ? parkedWriteMessage : removalPendingMessage
    }

    // Same two-path settling as restock: key -> true once a live callback answered; key -> name for this launch.
    property var _removalSettled: ({})
    property var _removalNames: ({})

    // "" = stock of this product may be removed now. Online only (owner, 2026-12-31): the plan drains the batches this
    // phone knows, so a removal queued for later would be built on old batches and be refused for good.
    function removeStockRefusal(productId) {
        if (!(typeof AuthService !== "undefined" && AuthService && AuthService.isOnline === true)) return removalOfflineMessage
        var held = (hasParkedWrite(productId) ? parkedWriteMessage : "") || restockHoldMessage(productId)
                || adjustHoldMessage(productId) || removalHoldMessage(productId)
        if (held !== "") return held
        if (hasUnsyncedEdit(productId)) return unsyncedEditMessage
        // An incomplete batch list would leave their value on the books for goods that are gone.
        if (StockBatchStore.loadingMore || StockBatchStore.hasMore || StockBatchStore.hasPendingMint(productId)) {
            // A page that failed to load leaves hasMore set with nothing fetching: start it again, so "try again" is true.
            if (StockBatchStore.hasMore && !StockBatchStore.loadingMore && !StockBatchStore.refreshing) StockBatchStore.syncFromFirebase()
            return batchesLoadingMessage
        }
        return ""
    }

    // One tap = one atomic operation (batches + stock + ledger row + feed row). callback(ok, queued, refusal), once:
    //   (true,  false)          applied; stock, batches and Activity are updated
    //   (true,  true)           sent but not answered in time; nothing changes locally until the server confirms
    //   (false, false, message) nothing was saved
    function removeStock(productId, kind, qty, reason, callback) {
        function finish(ok, queued, refusal) { if (callback) callback(ok, queued, refusal) }
        var current = getById(productId)
        if (!current) { finish(false, false); return }
        if (!AuthStore.canManageInventory) { finish(false, false, qsTr("Only owner or admin can remove stock")); return }
        var held = removeStockRefusal(productId)
        if (held !== "") { finish(false, false, held); return }
        var plan = RemoveStockPlan.build({
            key: OperationKeys.removeStockKey(OperationKeys.restockNonce(Date.now(), Math.random)),
            productId: productId, productName: current.name, stock: current.stock,
            batches: StockBatchStore.forProduct(productId), kind: kind, qty: qty, reason: reason })
        if (!plan.ok) { finish(false, false, RemoveStockPlan.refusalText(plan.reason)); return }

        _removalNames[plan.key] = current.name
        Gateway.recordOperation("removeStock", plan.ops, plan.key, { awaitServer: true }, function(res) {
            var outcome = RestockFlow.classify(res)
            if (outcome === "queued") { finish(true, true); return }
            _removalSettled[plan.key] = true
            if (outcome === "applied") {
                _applyRemoval(plan.key, res.results, res.idempotentReplay === true)
                finish(true, false)
                return
            }
            finish(false, false, _removalFailureText(plan.key, res))
        })
    }

    function _removalFailureText(key, rejection) {
        var name = _removalNames[key] || ""
        delete _removalNames[key]
        // The server saw something this phone did not (stock, batches, product): read it again.
        syncFromFirebase()
        StockBatchStore.syncFromFirebase()
        if (rejection && rejection.discarded === true) return qsTr("The stock removal was discarded. Nothing was removed")
        return FailureCause.forRemoveStock(rejection, name).text
    }

    // A replayed answer carries the quantities of the FIRST application, so it re-reads instead of writing them.
    function _applyRemoval(key, results, replay) {
        delete _removalNames[key]
        var out = RemoveStockPlan.reflect(results)
        if (out.ok) {
            if (out.activity) ActivityLog.adopt(out.activity)
            if (!replay) {
                for (var i = 0; i < out.batches.length; ++i)
                    StockBatchStore.applyRemoteQty(out.batches[i].batchId, out.batches[i].qtyRemaining)
                applyRemoteStock(out.productId, out.stock)
                return
            }
        }
        syncFromFirebase()
        StockBatchStore.syncFromFirebase()
    }

    // DataModel routes Gateway.operationApplied / operationRejected for "removeStock" here.
    function onRemoveStockApplied(requestId, results, replay) {
        if (_removalSettled[requestId]) { delete _removalSettled[requestId]; return }
        _applyRemoval(requestId, results, replay === true)
    }
    function onRemoveStockRejected(requestId, rejection) {
        if (_removalSettled[requestId]) { delete _removalSettled[requestId]; return "" }
        var text = _removalFailureText(requestId, rejection)
        return (rejection && rejection.discarded === true) ? "" : qsTr("A stock removal was not saved. ") + text
    }

    function stockStatus(p) {
        return p.stock <= p.minStock ? "Low Stock" : "In Stock";
    }

    function stockPercent(p) {
        var maxStock = Math.max(p.minStock * 3, 100);
        return Math.min(1.0, p.stock / maxStock);
    }

    // Deducts qty from product.stock via an atomic server-side delta
    // (Component 4, async-write-sequencing design) — NOT the old optimistic-
    // local-then-fire-and-forget pattern. Local `products[]` is updated only
    // once the callback confirms the real, server-computed outcome, using
    // the server's authoritative new value (result.after.stock) rather than
    // recomputing locally — avoids drifting from whatever else may have
    // touched this product concurrently.
    //
    // `clampInsteadOfReject` (default false — reject): order completion
    // wants insufficient stock to FAIL the deduction (Taher's round-4
    // decision: reject the order, don't silently under-sell). Pass true for
    // completeImportedOrder's deliberately different "complete + report
    // shortfall" business rule, which must keep succeeding the way it
    // always has — same atomicity/race-safety either way, only the
    // floor-crossing behavior differs.
    //
    // `kind` + `reason` (P1 S2d, optional): the ledger kind of this deduction (e.g. "sale").
    // In clamp mode the server cannot match an explicit row to a clamped quantity (it would reject with
    // movement-qty-mismatch and the deduction would be lost), so `kind` travels as a HINT (P1 S2d-2): the server
    // still derives the row from the quantity it applied, with this kind (a hint it cannot use, e.g. a kind the
    // hint list refuses, is dropped and the row stays an `adjustment`). `reason` is not used in clamp mode: a
    // derived row carries none.
    function deductStock(productId, qty, callback, clampInsteadOfReject, kind, reason) {
        var arr = _clone();
        var exists = false;
        for (var i = 0; i < arr.length; ++i) {
            if (arr[i].productId === productId) { exists = true; break; }
        }
        if (!exists) {
            console.warn("[InventoryStore] deductStock: no product with id", productId)
            if (callback) callback({ ok: false, error: "not-found" })
            return
        }
        var floors = clampInsteadOfReject ? {} : { stock: 0 }
        var clamps = clampInsteadOfReject ? { stock: 0 } : {}
        var movements = clampInsteadOfReject ? undefined : _movementsFor(kind, -qty, reason)
        var kindHint = clampInsteadOfReject ? _kindHintFor(kind) : undefined
        Gateway.recordDelta("inventory", productId, { stock: -qty }, floors, clamps, function(result) {
            if (result && result.ok && result.after && result.after.stock !== undefined) {
                var arr2 = _clone()
                for (var j = 0; j < arr2.length; ++j) {
                    if (arr2[j].productId === productId) {
                        arr2[j].stock = result.after.stock
                        break
                    }
                }
                products = arr2
            }
            if (callback) callback(result)
        }, movements, kindHint)
    }

    // Increment product.stock WITHOUT creating a batch or purchase event. Used by
    // the returns flow, where StockBatchStore.restoreFifo has ALREADY credited the
    // batch ledger — this just keeps product.stock in lockstep. (Distinct from
    // restock(), which is a supplier receipt that DOES create a batch.)
    // `kind` + `reason` (P1 S2d, optional): ledger kind of this credit, "sales_return" for
    // every current caller (customer return, reopened order, rollback of a failed edit).
    function creditStockNoBatch(productId, qty, kind, reason) {
        if (!qty || qty <= 0) return
        var arr = _clone()
        var exists = false
        for (var i = 0; i < arr.length; ++i) {
            if (arr[i].productId === productId) { exists = true; break }
        }
        if (!exists) {
            console.warn("[InventoryStore] creditStockNoBatch: no product with id", productId)
            return
        }
        // Atomic server-side delta (Component 4) instead of a whole-record
        // CAS mutation computed from a possibly-stale local snapshot — same
        // fix and reasoning as restock() above (review finding C4,
        // 2026-08-06, folded in alongside restock's fix since it's the
        // identical bug). Stays fire-and-forget from the caller's
        // perspective (no callback param, matching restoreFifo/consumeFifo's
        // existing convention in the returns flow this feeds) — local
        // products[] is just patched from result.after.stock once the
        // server confirms, instead of being mutated optimistically.
        Gateway.recordDelta("inventory", productId, { stock: qty }, {}, {}, function(result) {
            if (!result || !result.ok || !result.after || result.after.stock === undefined) {
                console.warn("[InventoryStore] creditStockNoBatch: recordDelta failed for", productId, result && result.error)
                return
            }
            var arr2 = _clone()
            for (var j = 0; j < arr2.length; ++j) {
                if (arr2[j].productId === productId) { arr2[j].stock = result.after.stock; break }
            }
            products = arr2
        }, _movementsFor(kind, qty, reason))
    }

    // Replace product.stock with a server-confirmed value, WITHOUT sending
    // anything (used to reflect a recordOperation result or a CAS conflict's
    // `current` into local state — atomic order-completion operation, C-3,
    // 2026-09-20 plan Task 9). Returns the previous stock, or undefined if
    // the product isn't known locally.
    function applyRemoteStock(productId, stock) {
        var arr = _clone();
        for (var i = 0; i < arr.length; ++i) {
            if (arr[i].productId !== productId) continue;
            var previous = arr[i].stock;
            arr[i].stock = stock;
            products = arr;
            return previous;
        }
        return undefined;
    }

    // atomic-ops R3/R4: reflects a server-confirmed restock, a live answer or a stored
    // replay, into the local stores WITHOUT sending anything. Returns RestockPlan.reflect's outcome; when the
    // answer is not exactly one restock ({ ok: false }) NOTHING is applied. Idempotent: the supplier, batch and
    // purchase are skipped when already present. `opts.replay === true` leaves product.stock alone: a replayed
    // answer carries the stock as of the FIRST application, which can be older than what this device already
    // knows; the caller (R4) re-reads the inventory instead.
    function applyRestockResults(results, opts) {
        var out = RestockPlan.reflect(results)
        if (!out.ok) {
            console.warn("[InventoryStore] restock results not applied:", out.detail)
            return out
        }
        if (out.supplier) SupplierStore.addLocalSupplier(out.supplier)
        StockBatchStore.addLocalBatch(out.batch)
        TransactionStore.addLocalEntries([out.purchase])
        // R5b: the feed row the SERVER wrote inside the operation (null for an answer to a legacy restock).
        // adopt() ignores an id it already holds, so a replayed answer adds nothing twice.
        if (out.activity) ActivityLog.adopt(out.activity)
        if (!(opts && opts.replay === true)) applyRemoteStock(out.productId, out.stock)
        return out
    }

    function findIndexById(productId) {
        for (var i = 0; i < products.length; ++i)
            if (products[i].productId === productId) return i
        return -1
    }

    // Returns the refusal text (tooLargeMessage, restock hold or stockReasonMessage) when refused (nothing changed), otherwise undefined.
    function updateProduct(productId, fields, reason) {
        var idx = findIndexById(productId)
        if (idx < 0) return
        var refusal = updateRefusal(productId, fields, reason)
        if (refusal !== "") return refusal
        var arr = _clone()
        var prev = arr[idx]
        var p = arr[idx]
        // Full pre-mutation snapshot for the audit_log `before` (taken before
        // any field is reassigned through the shared `p` reference).
        var auditBefore = Object.assign({}, prev)
        // Snapshot prev values BEFORE we mutate `p`, since some fields below
        // assign through to the same object reference.
        var prevSnap = {
            name: prev.name, sku: prev.sku, category: prev.category,
            description: prev.description, unit: prev.unit,
            price: prev.price, sellingPrice: prev.sellingPrice,
            taxable: !!prev.taxable, taxPercent: prev.taxPercent || 0,
            size: prev.size || "",
            stock: prev.stock, minStock: prev.minStock
        }
        // Per-field events recorded after the local mutation succeeds. The
        // stock field uses recordStockAdjustment to distinguish a manual
        // edit from a Restock-dialog flow (a restock is one operation since R4).
        var fieldChanges = []   // { field, before, after }
        var stockChange = null  // { before, after }
        function _maybe(field, after) {
            if (after === undefined) return
            var before = prevSnap[field]
            if (before === after) return
            if (field === "stock") { stockChange = { before: before, after: after }; return }
            fieldChanges.push({ field: field, before: before, after: after })
        }
        if (fields.name         !== undefined) { _maybe("name", fields.name); p.name = fields.name }
        if (fields.sku          !== undefined) { _maybe("sku", fields.sku); p.sku = fields.sku }
        if (fields.category     !== undefined) { _maybe("category", fields.category); p.category = fields.category }
        if (fields.description  !== undefined) { _maybe("description", fields.description); p.description = fields.description }
        if (fields.unit         !== undefined) { _maybe("unit", fields.unit); p.unit = fields.unit }
        if (fields.price        !== undefined) { _maybe("price", fields.price); p.price = fields.price }
        if (fields.sellingPrice !== undefined) { _maybe("sellingPrice", fields.sellingPrice); p.sellingPrice = fields.sellingPrice }
        if (fields.taxable      !== undefined) { _maybe("taxable", !!fields.taxable); p.taxable = !!fields.taxable }
        if (fields.taxPercent   !== undefined) { _maybe("taxPercent", fields.taxPercent); p.taxPercent = fields.taxPercent }
        if (fields.size         !== undefined) { _maybe("size", fields.size); p.size = fields.size }
        if (fields.stock        !== undefined) { _maybe("stock", fields.stock); p.stock = fields.stock }
        if (fields.minStock     !== undefined) { _maybe("minStock", fields.minStock); p.minStock = fields.minStock }
        products = arr
        var reasonText = (reason || "").trim()
        // Enqueue the edit FIRST: its stored requestId is what the ledger rows and the Activity
        // entry wait for. The product exists (checked above), so this is never "".
        var parentId = Gateway.recordEdit("inventory", productId, "update", auditBefore, p, stockChange ? reasonText : "")
        var activityTitle = "Product updated: " + p.name
        var activitySubtitle = (p.sku ? p.sku + " · " : "") + "stock " + p.stock
                               + (reasonText ? " · " + reasonText : "")
        _queueUpdateActivity(productId, parentId, activityTitle, activitySubtitle)
        for (var ci = 0; ci < fieldChanges.length; ++ci) {
            var c = fieldChanges[ci]
            TransactionStore.recordFieldChange(productId, p.name, c.field, c.before, c.after, reasonText, parentId)
        }
        if (stockChange)
            TransactionStore.recordStockAdjustment(productId, p.name, stockChange.before, stockChange.after, reasonText, parentId)
    }

    function getById(productId) {
        for (var i = 0; i < products.length; ++i)
            if (products[i].productId === productId) return products[i];
        return null;
    }

    // PR #138 sweep, O1: the moment the product list becomes COMPLETE, drop `failed` queued photos whose product is
    // gone (PhotoQueue.purgeOrphanedFailures judges only the signed-in identity's items). Never runs on a partial list.
    onListCompleteChanged: {
        if (!listComplete) return
        try { PhotoQueue.purgeOrphanedFailures() }
        catch (e) { console.warn("[InventoryStore] orphaned photo purge threw", e) }
    }

    // true = the row is in the local list; false = the list is complete and the row is not in it;
    // undefined = cannot tell yet (partial list, or an empty/non-string id). PhotoQueue discards a photo
    // on a server 404 with body `product-not-found` only for `false` (PQL.shouldDiscardOnFailure), so an unknown answer never discards.
    function hasProduct(productId) {
        if (typeof productId !== "string" || productId === "") return undefined
        return PQL.productPresence(getById(productId) !== null, listComplete)
    }

    // Confirmed photo ids for a product, as a fresh array ([] for an unknown product or a doc with
    // no/invalid photoIds). EditProductDialog re-reads this on every revision so a photo that
    // finishes uploading while the dialog is open shows up without closing and reopening it.
    function photoIdsFor(productId) {
        var p = getById(productId);
        return (p && Array.isArray(p.photoIds)) ? p.photoIds.slice() : [];
    }
}
