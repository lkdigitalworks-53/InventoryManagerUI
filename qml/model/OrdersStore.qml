
pragma Singleton
import QtQuick
import QtCore
import "../components"

import "../helper/SettingsPath.js" as SettingsPath
import "../helper/OrderPlan.js" as OrderPlan
import "../helper/OrderFlow.js" as OrderFlow
import "../helper/FailureCause.js" as FailureCause

QtObject {
    id: root

    property var orders: []
    property bool autoApproveEnabled: false

    // Bounded-for-now collection (per design spec SS3.1 — full local data is
    // kept, same app behavior as before, since Dashboard KPIs, import dedup,
    // and analysis all currently assume the complete set). Fetches happen in
    // <=_pageSize chunks via FirebaseService.query() instead of one unbounded
    // FirebaseService.get(). Ordered by __name__, not `date` -- some legacy
    // orders predate that field entirely (see the "!o.date" fallback below),
    // and Firestore's orderBy silently EXCLUDES documents missing the
    // ordered field from query results.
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
    property var _cursor: null

    // The exact image of each order's document as the server holds it (decoded, never normalised) -- the
    // compare-and-swap base. applyMutation and recordOperation deep-compare `before` with the stored doc, so a
    // `before` REBUILT from the local copy (_normalizeOrder recomputes totals from the lines, drops unknown keys,
    // fills defaults) disagrees with any stored doc that is not already in that exact shape (edited by hand in
    // the console, written by an older build) and every edit and delete of that order then answers 409 forever
    // (PR #186 device test, 2026-11-10). Filled from every read of the server (load, refresh, conflict, remote
    // result) and set to the sent `after` on every local write; a missing entry falls back to the rebuilt copy.
    property var _serverBase: ({})
    property var _refreshBases: ({})    // private buffer of a refresh run; becomes _serverBase on commit
    // Deletes waiting for the server's ack: the Activity entry is written only then (same as products).
    property var _pendingDeletes: ({})

    // Every write of `orders` inside this file goes through _setOrders. A write from anywhere else (a test that
    // seeds the list, a future code path) is one this store cannot vouch for, so it drops every CAS base and
    // pending delete: the next `before` is then the rebuilt copy, exactly as it was before _serverBase existed.
    property bool _internalOrdersWrite: false
    function _setOrders(arr) {
        _internalOrdersWrite = true
        orders = arr
        _internalOrdersWrite = false
    }
    onOrdersChanged: {
        if (_internalOrdersWrite) return
        _serverBase = ({})
        _pendingDeletes = ({})
    }

    property Settings _settings: Settings {
        category: "OrdersStore"
        // See qml/helper/SettingsPath.js (SKILLS Skill 41) -- untouched
        // ("" ≡ unset) for a real app build; explicit temp-file path only
        // under qmltestrunner, so autoApprove persistence is actually
        // exercised by the test suite instead of silently no-op-ing.
        location: SettingsPath.settingsLocationOverride(
                      Application.organization,
                      StandardPaths.writableLocation(StandardPaths.TempLocation))
        property bool autoApprove: false
    }

    Component.onCompleted: {
        autoApproveEnabled = _settings.autoApprove
        // Only fetch here if tenant context is ALREADY known (lazy/warm
        // creation, well after login). On cold start with a persisted
        // session, this singleton can be created (via DashboardPage's eager
        // OrdersStore.revision binding) before AuthService's own
        // Component.onCompleted has run AuthStore.loadSession() — firing
        // here in that case would hit Firestore with an unscoped path
        // (AuthStore.tenantId still "") and get a 403. Main.qml's
        // onTenantContextReady already re-syncs every store unconditionally
        // once tenant context resolves, so it's safe to just defer to that
        // instead of racing it.
        if (AuthStore.tenantId.length > 0)
            _load()
        Gateway.mutationConflicted.connect(_onMutationConflicted)
        Gateway.mutationApplied.connect(_onMutationApplied)
        Gateway.parkedWriteDiscarded.connect(_onParkedWriteDiscarded)
        Gateway.batchMutationFailedPermanently.connect(_onBatchMutationFailedPermanently)
    }

    function _snap(doc) { return JSON.parse(JSON.stringify(doc)) }

    // `doc` null forgets the entry (the order is gone on the server).
    function _rememberBase(orderId, doc) {
        if (!orderId) return
        if (doc) _serverBase[orderId] = _snap(doc)
        else delete _serverBase[orderId]
    }

    // The `before` of a write: the server image when known, else the rebuilt copy `order` (a _clone() entry).
    // Always a fresh copy, so nothing a caller edits afterwards can reach the stored base.
    function _beforeFor(order) {
        var b = _serverBase[order.orderId]
        return b ? _snap(b) : Object.assign({}, order)
    }

    // The same base as a copy the caller may keep (the adjust planner's input, AO3b D-AW-4), or null.
    function serverImageOf(orderId) {
        var o = getById(orderId)
        return o ? _snap(_beforeFor(o)) : null
    }

    function _dropPendingDelete(orderId) {
        if (!Object.prototype.hasOwnProperty.call(_pendingDeletes, orderId)) return
        delete _pendingDeletes[orderId]
    }

    // The delete reached the server: only now does the Activity entry exist. A delete that merged into a
    // still-queued create never reaches the server, so nothing fires and nothing is logged (the order never
    // existed there).
    function _onMutationApplied(entity, entityId, action) {
        if (entity !== "order" || action !== "delete") return
        if (!Object.prototype.hasOwnProperty.call(_pendingDeletes, entityId)) return
        var info = _pendingDeletes[entityId]
        _dropPendingDelete(entityId)
        ActivityLog.record("order_deleted",
                           "Order deleted: " + (info.customer || entityId),
                           formatCurrency(info.total || 0) + (info.status ? " · " + info.status : ""),
                           entityId)
    }

    // A parked delete the person discarded never applied: no entry.
    function _onParkedWriteDiscarded(requestId, entities) {
        _pendingDeletes = ({})
    }

    // Bulk-import chunking fix: every item Gateway.recordMutations("order", ...)
    // sends is a brand-new order (action "create" — see upsertMany), so a
    // permanent rejection always means "this order was added to `orders`
    // optimistically and never actually reached Firestore" — safe to just
    // remove it.
    function _onBatchMutationFailedPermanently(entity, items, error) {
        if (entity !== "order" || !items || items.length === 0) return
        var failedIds = {}
        for (var i = 0; i < items.length; ++i) failedIds[items[i].entityId] = true
        var arr = orders.filter(function(o) { return !failedIds[o.orderId] })
        for (var fid in failedIds) _rememberBase(fid, null)
        _setOrders(arr)
        revision++
        _refreshCounts()
        Toast.show(qsTr("%1 imported order(s) couldn't be saved and were removed. Please re-check and re-import them.").arg(items.length))
        ActivityLog.record("import_error",
            qsTr("Order import failed"),
            qsTr("%1 order(s) were rejected (%2) and removed from your device.").arg(items.length).arg(error),
            "")
    }

    // Component 3's client-side half (review finding C3, 2026-08-06): a
    // recordMutation for an order was rejected because someone else's write
    // landed first (before was stale). Gateway has already dropped the
    // queued write without retrying — this reconciles the local cache with
    // the server's actual current document, same shape as a real sync
    // (_normalizeOrder), and tells the user so they don't keep looking at a
    // version that silently never saved.
    function _onMutationConflicted(entity, entityId, current, action) {
        if (entity !== "order") return
        var arr = orders.slice()
        var idx = -1
        for (var i = 0; i < arr.length; ++i) {
            if (arr[i].orderId === entityId) { idx = i; break }
        }
        // The server's own answer is the next `before`, untouched (null = gone: forget it).
        _rememberBase(entityId, current)
        if (action === "delete") _dropPendingDelete(entityId)  // never applied: no Activity entry
        if (current) {
            var normalized = _normalizeOrder(current)
            if (idx >= 0) arr[idx] = normalized
            else arr.push(normalized) // rare: conflict on what we thought was a create
        } else if (idx >= 0) {
            arr.splice(idx, 1) // deleted elsewhere
        }
        _setOrders(arr)
        revision++
        _refreshCounts()
        // A rejected delete-conflict means the order still legitimately
        // exists (someone else edited it after this client's stale
        // `before`) and was just pushed back above — "your change didn't
        // save" would be confusing for what was actually a delete attempt.
        if (action === "delete") {
            Toast.show(qsTr("Couldn't delete — this order was updated elsewhere. It's been restored with the latest version."))
        } else {
            Toast.show(qsTr("This order was updated elsewhere — your change didn't save. \nRefreshed to the latest version."))
        }
    }

    onAutoApproveEnabledChanged: {
        _settings.autoApprove = autoApproveEnabled
    }

    function _load() {
        _resetAndFetch()
    }

    function _resetAndFetch() {
        _cancelRefresh()
        if (loadingMore) { _resetPending = true; return }
        _setOrders([]);
        _serverBase = ({});
        hasMore = true;
        _cursor = null;
        _refreshCounts();
        _fetchFromFirebase();
    }

    function _normalizeOrders(arr, baseSink) {
        // Normalize backend field names to local schema
        for (var i = 0; i < arr.length; ++i) {
            var o = arr[i];
            // The server image, taken BEFORE the defaults below touch the object (see _serverBase).
            if (baseSink) {
                var rawId = o.orderId || o.order_id
                if (rawId) baseSink[rawId] = _snap(o)
            }
            if (o.order_id && !o.orderId) o.orderId = o.order_id;
            if (!o.customer) o.customer = "";
            if (o.items === undefined) o.items = 0;
            if (o.total === undefined) o.total = 0;
            if (!o.status) o.status = "pending";
            if (!o.date) o.date = o.created_at || "";
            if (!o.notes) o.notes = "";
            if (!o.email) o.email = "";
            if (!o.phone) o.phone = "";
            if (!o.products) o.products = [];
            if (o.subtotal === undefined || o.subtotal === null) o.subtotal = 0;
            if (o.tax === undefined || o.tax === null) o.tax = 0;
            if (o.discount === undefined || o.discount === null) o.discount = 0;
            if (!o.taxBreakdown) o.taxBreakdown = [];
            // Channel + staff are added by the new build going
            // forward; legacy docs default to empty so analytics
            // surface them under "(unspecified)".
            if (!o.orderChannel) o.orderChannel = "";
            if (!o.staffId) o.staffId = "";
            if (!Array.isArray(o.adjustments)) o.adjustments = [];
            if (typeof o.completionEpoch !== "number") o.completionEpoch = 0;
        }
        return arr;
    }

    function _fetchFromFirebase() {
        if (loadingMore) return;
        loadingMore = true;
        FirebaseService.query("orders", { limit: _pageSize, startAfter: _cursor }, function(ok, result) {
            loadingMore = false;
            if (_resetPending) {
                _resetPending = false;
                _resetAndFetch();
                return;
            }
            if (!ok || !result) {
                console.warn("[OrdersStore] Firestore sync failed", FirebaseService.lastStatusCode, FirebaseService.lastError)
                return;
            }
            _setOrders(orders.concat(_normalizeOrders(result.items, _serverBase)));
            revision++;
            _refreshCounts();
            hasMore = result.hasMore;
            _cursor = result.nextCursor;
            if (hasMore) {
                // Keep paging until Firestore reports no more pages, so
                // `orders` ends up complete either way -- just fetched in
                // bounded chunks instead of one unbounded request.
                _fetchFromFirebase();
            } else {
                console.log("[OrdersStore] Synced", orders.length, "orders from Firestore (all pages)");
            }
        });
    }

    // ── L4a non-blanking refresh (docs/superpowers/specs/2026-11-02-l4a-resume-refresh-design.md) ──
    // Pages the whole collection into a private buffer and replaces `orders` only if guard() still allows it.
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
        _refreshBases = ({})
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
        FirebaseService.query("orders", { limit: _pageSize, startAfter: cursor }, function(ok, result) {
            if (seq !== _refreshSeq) return
            if (!ok || !result) {
                console.warn("[OrdersStore] refresh failed, keeping the list", FirebaseService.lastStatusCode, FirebaseService.lastError)
                _finishRefresh("failed")
                return
            }
            var next = acc.concat(_normalizeOrders(result.items, _refreshBases))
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
        _setOrders(all)
        _serverBase = _refreshBases
        _refreshBases = ({})
        hasMore = false
        _cursor = nextCursor
        revision++
        _refreshCounts()
    }

    function syncFromFirebase() { _resetAndFetch(); }

    function clear() {
        _cancelRefresh()
        _setOrders([])
        _serverBase = ({})
        _pendingDeletes = ({})
        revision++
        _refreshCounts()
    }

    // Bulk import / upsert. Records carry the same shape as orders plus an
    // optional `_conflictPolicy` ("skip" | "overwrite" | "rename").
    // `inventoryByName` and `inventoryBySku` are caller-supplied lookup tables
    // so we can resolve order-line products to a stable productId.
    // Returns { added, updated, skipped, addedIds } counts.
    // Async — callback({ added, updated, skipped, addedIds, updatedOrders }).
    // Pre-scans the batch for how many fresh orderIds are needed and reserves
    // them all in ONE round-trip via FirebaseService.mintCounterBatch (see
    // InventoryStore.upsertMany's comment for why — a synchronous per-row
    // loop can't await a network call mid-iteration, and one round-trip per
    // row would be slow for a large import). New/renamed rows are collected
    // into a single Gateway.recordMutations() batch call at the end instead
    // of one recordMutation() per row, matching InventoryStore.upsertMany's pattern.
    function upsertMany(records, callback) {
        var counts = { added: 0, updated: 0, skipped: 0 };
        var addedIds = [];
        var updatedOrders = [];
        var updatedOrderFields = [];
        if (!records || records.length === 0) {
            counts.addedIds = addedIds;
            counts.updatedOrders = updatedOrders;
            counts.updatedOrderFields = updatedOrderFields;
            if (callback) callback(counts);
            return;
        }

        var byIdPre = {};
        for (var pi = 0; pi < orders.length; ++pi) byIdPre[orders[pi].orderId] = true;

        var neededOrderIds = 0;
        for (var qi = 0; qi < records.length; ++qi) {
            var rr = records[qi];
            var pol = rr._conflictPolicy || "skip";
            var existsAlready = !!(rr.orderId && byIdPre[rr.orderId]);
            if (existsAlready) {
                if (pol === "rename") neededOrderIds++;
            } else {
                // Same reasoning as InventoryStore.upsertMany's pre-scan: a
                // row that doesn't match an existing order is new, full
                // stop, and always needs a freshly minted id — trusting a
                // typed-but-unmatched orderId here is how two different
                // rows can end up with the same id.
                neededOrderIds++;
            }
        }

        var seedMax = 0;
        for (var si = 0; si < orders.length; ++si) {
            var num = parseInt(String(orders[si].orderId).split('-')[1]);
            if (!isNaN(num) && num > seedMax) seedMax = num;
        }

        FirebaseService.mintCounterBatch("counters/orders", seedMax, neededOrderIds, function(ok, start) {
            if (!ok) {
                console.warn("[OrdersStore] could not reserve order ids — import aborted");
                counts.addedIds = addedIds;
                counts.updatedOrders = updatedOrders;
                counts.updatedOrderFields = updatedOrderFields;
                if (callback) callback(counts);
                return;
            }

            var mintedIdx = 0;
            function pullOrderId() {
                mintedIdx++;
                return 'ORD-' + String(start + mintedIdx).padStart(3, '0');
            }

            var arr = _clone();
            var byId = {};
            for (var i = 0; i < arr.length; ++i)
                byId[arr[i].orderId] = i;

            var mutationItems = [];

            for (var k = 0; k < records.length; ++k) {
                var r = records[k];
                var policy = r._conflictPolicy || "skip";
                var existingIdx = (r.orderId && byId[r.orderId] !== undefined) ? byId[r.orderId] : -1;

                if (existingIdx >= 0) {
                    if (policy === "skip") { counts.skipped++; continue; }
                    if (policy === "rename") {
                        r.orderId = pullOrderId();
                        var renamedDoc = _normalizeOrder(r);
                        arr.push(renamedDoc);
                        byId[r.orderId] = arr.length - 1;
                        addedIds.push(r.orderId);
                        mutationItems.push({ entityId: renamedDoc.orderId, action: "create", before: null, after: renamedDoc });
                        counts.added++;
                        continue;
                    }
                    if (policy === "overwrite") {
                        // Envelope fields (contact/date/notes/channel) have no
                        // stock/FIFO/revenue interaction — they always update,
                        // regardless of status. Products are different: a
                        // completed order already booked stock/FIFO/revenue
                        // against its current lines, so changing them needs
                        // the stock-aware adjustment path (updatedOrders /
                        // adjustOrder, unchanged below). A non-completed
                        // order never booked anything, so its products can
                        // just be overwritten directly alongside the rest of
                        // the fields — OrdersStore.updateOrder recomputes
                        // totals from whatever products it's given.
                        var order = OrdersStore.getById(r.orderId)
                        if (!order) { counts.skipped++; continue; }
                        var envelopeFields = {
                            customer: r.customer, email: r.email, phone: r.phone,
                            date: r.date, notes: r.notes, orderChannel: r.orderChannel
                        };
                        if (order.status === "completed") {
                            updatedOrders.push({orderId: r.orderId, products: r.products})
                        } else {
                            envelopeFields.products = r.products;
                        }
                        updatedOrderFields.push({orderId: r.orderId, fields: envelopeFields})
                        counts.updated++;
                    }
                } else {
                    // New order — always mint a fresh id, same reasoning as
                    // InventoryStore's new-row branch.
                    r.orderId = pullOrderId();
                    var doc = _normalizeOrder(r);
                    arr.push(doc);
                    byId[doc.orderId] = arr.length - 1;
                    addedIds.push(doc.orderId);
                    mutationItems.push({ entityId: doc.orderId, action: "create", before: null, after: doc });
                    counts.added++;
                }
            }

            _setOrders(arr);
            for (var bi = 0; bi < mutationItems.length; ++bi) _rememberBase(mutationItems[bi].entityId, mutationItems[bi].after);
            revision++;
            _refreshCounts();
            // See InventoryStore.upsertMany's identical comment: >maxBatchSize
            // rows means the send below is split into multiple background
            // chunks, not one synchronous "already saved" write.
            counts.chunked = mutationItems.length > Gateway.maxBatchSize;
            if (mutationItems.length > 0) Gateway.recordMutations("order", mutationItems);
            counts.addedIds = addedIds;
            counts.updatedOrders = updatedOrders;
            counts.updatedOrderFields = updatedOrderFields;
            if (callback) callback(counts);
        });
    }

    // `changedOrder`, when provided, is the single order doc this mutation
    // actually touched — persisted through the gateway with one
    // recordMutation call instead of rebuilding the entire collection into
    // one bulk :commit (which hard-fails past Firestore's 500-write-per-
    // commit cap). A caller that legitimately touches several docs at once
    // would omit changedOrder here and persist via Gateway.recordMutations()
    // itself after calling this — no current caller in this file needs
    // that (the one that did, approveAllPending, was deleted 2026-08-06;
    // see the note further down), but the parameter stays optional for
    // whichever future bulk-write caller needs it.
    // `action`/`before` are the P0 gateway's audit-trail fields — "update"
    // and null before are safe defaults for existing callers that don't
    // (yet) pass them explicitly.
    // Canonical order shape — the ONE place every field an order document
    // can carry gets listed, with its default. Used both when rebuilding
    // the local cache (_clone, per order) and when constructing the
    // payload for a brand-new order (addOrder) — using two different field
    // lists for "the same object" is exactly what caused the bug this
    // fixes (see the 2026-07-30 note below), so there must only ever be
    // one.
    //
    // BUG THIS FIXES (found by Taher, 2026-07-30): addOrder's create
    // payload didn't include `adjustments`, while _clone()'s reconstruction
    // always defaulted it to `[]` — so the moment ANY subsequent operation
    // called _clone() (which every update does, to build `before`), the
    // local cache silently gained a phantom `adjustments: []` that the
    // actual Firestore document never had. Symmetrically, addOrder DID
    // send `updatedAt`, but _clone()'s reconstruction never included that
    // field at all — so it got silently DROPPED from the local cache on
    // the very next clone. Either direction produces the same failure: the
    // CAS check's whole-record compare sees a `before` with a different
    // key count than the server's actual `current` doc, and rejects a
    // completely ordinary, single-user, no-race edit as a conflict. Once
    // Component 3's CAS check is actually live (post-deployment), this
    // would have fired on nearly every order touched more than once — not
    // a rare race, a near-certainty. The fix isn't a smarter compare, it's
    // making sure `before` can never disagree with reality in the first
    // place: one normalization function, used at creation AND at every
    // later read, so the shape sent to Firestore on day one is identical
    // to what the client will ever reconstruct locally afterward.
    function _normalizeOrder(r) {
        var prods = [];
        var rawProducts = r.products || [];
        for (var i = 0; i < rawProducts.length; ++i) {
            var lp = rawProducts[i];
            // Resolve tax info from inventory if not carried on the line.
            var inv = lp.productId ? InventoryStore.getById(lp.productId) : null;
            var taxable = lp.taxable !== undefined ? !!lp.taxable : (inv ? !!inv.taxable : false);
            var taxPercent = lp.taxPercent !== undefined && lp.taxPercent !== null
                ? Number(lp.taxPercent)
                : (inv && taxable ? Number(inv.taxPercent || 0) : 0);
            var lnType = lp.discountType === "percent" ? "percent" : "flat";
            var lnVal = parseCurrency(lp.discountValue);
            // Keep productId on every line item — _tryCompleteOrder
            // uses it to deduct stock against the right inventory row.
            // Deep-copy consumption[] so consumers can mutate their
            // own clones without bleeding into the live store array.
            var consClone = [];
            if (Array.isArray(lp.consumption)) {
                for (var ci = 0; ci < lp.consumption.length; ++ci) {
                    var c = lp.consumption[ci];
                    consClone.push({
                        batchId: c.batchId || "",
                        supplierId: c.supplierId || "",
                        qtyConsumed: c.qtyConsumed || 0,
                        unitCost: c.unitCost || 0
                    });
                }
            }
            prods.push({
                productId: lp.productId || "",
                name: lp.name || "",
                price: typeof lp.price === "number" ? lp.price : parseCurrency(lp.price),
                quantity: parseInt(lp.quantity) || parseInt(lp.qty) || 0,
                taxable: taxable,
                taxPercent: isNaN(taxPercent) ? 0 : taxPercent,
                discountType: lnType,
                discountValue: lnVal,
                // FIFO batch lineage stamped by DataModel on order completion
                consumption: consClone
            });
        }

        var totals = computeOrderTotals(prods);

        return {
            orderId: r.orderId,
            customer: r.customer || "",
            email: r.email || "",
            phone: r.phone || "",
            items: prods.length > 0 ? totals.itemCount : (parseInt(r.items) || 0),
            subtotal: totals.subtotal,
            discount: totals.discount,
            tax: totals.tax,
            taxBreakdown: totals.taxBreakdown,
            total: prods.length > 0 ? totals.total : parseCurrency(r.total),
            status: r.status || "pending",
            date: r.date || Qt.formatDate(new Date(), "yyyy-MM-dd"),
            updatedAt: r.updatedAt || new Date().toISOString(),
            notes: r.notes || "",
            orderChannel: r.orderChannel || "",
            staffId: r.staffId || "",
            adjustments: Array.isArray(r.adjustments) ? r.adjustments.slice() : [],
            // Bumped once per successful completion of THIS order (atomic
            // operation outbox, C-3). Not present on orders written before
            // this field existed, so they default to 0 — their first
            // completion is epoch 1 (see OperationKeys.nextEpoch). Every
            // path that returns an order doc (this function, _clone(),
            // applyRemoteOrder) MUST carry it through, or a re-plan after a
            // rejection would silently reuse epoch 1 forever and never mint
            // a fresh operation key for a reopened order.
            completionEpoch: typeof r.completionEpoch === "number" ? r.completionEpoch : 0,
            products: prods
        };
    }

    // Compute subtotal, summed per-line discount, per-rate tax breakdown, and
    // grand total. Each line carries its own discountType/discountValue; tax is
    // taken on the discounted line net and is a pass-through (excluded from net).
    function computeOrderTotals(prods) {
        if (!prods) prods = [];
        var subtotal = 0; var itemCount = 0; var totalDiscount = 0;
        var taxByRate = {}; var totalTax = 0;
        for (var i = 0; i < prods.length; ++i) {
            var p = prods[i];
            var lineGross = p.quantity * p.price;
            subtotal += lineGross;
            itemCount += p.quantity;
            var lnType = p.discountType === "percent" ? "percent" : "flat";
            var lineDisc;
            if (lnType === "percent") {
                var pct = parseFloat(p.discountValue) || 0;
                if (pct < 0) pct = 0;
                if (pct > 100) pct = 100;
                lineDisc = lineGross * (pct / 100);
            } else {
                lineDisc = parseFloat(p.discountValue) || 0;
                if (lineDisc < 0) lineDisc = 0;
                if (lineDisc > lineGross) lineDisc = lineGross;
            }
            totalDiscount += lineDisc;
            var lineNet = lineGross - lineDisc;
            if (p.taxable && p.taxPercent && p.taxPercent > 0) {
                var lineTax = lineNet * (p.taxPercent / 100);
                taxByRate[p.taxPercent] = (taxByRate[p.taxPercent] || 0) + lineTax;
                totalTax += lineTax;
            }
        }
        var taxBreakdown = [];
        var keys = Object.keys(taxByRate).sort(function(a, b) { return parseFloat(a) - parseFloat(b); });
        for (var k = 0; k < keys.length; ++k)
            taxBreakdown.push({ rate: parseFloat(keys[k]), amount: taxByRate[keys[k]] });

        var roundedDiscount = Math.round(totalDiscount * 100) / 100;
        var roundedTax = Math.round(totalTax * 100) / 100;
        var roundedSubtotal = Math.round(subtotal * 100) / 100;
        var roundedNet = Math.round((roundedSubtotal - roundedDiscount) * 100) / 100;
        var total = Math.round((roundedNet + roundedTax) * 100) / 100;

        return {
            subtotal: roundedSubtotal,
            discount: roundedDiscount,
            tax: roundedTax,
            taxBreakdown: taxBreakdown,
            total: total,
            itemCount: itemCount
        };
    }

    function _mergeOrder(existing, incoming) {
        var merged = {};
        var keys = ["orderId", "customer", "email", "phone", "items", "total",
                    "status", "date", "notes", "products",
                    "subtotal", "discount", "tax", "taxBreakdown",
                    "orderChannel", "staffId"];
        for (var i = 0; i < keys.length; ++i) {
            var k = keys[i];
            var v = incoming[k];
            var isEmpty = v === undefined || v === null
                       || (typeof v === "string" && v.length === 0)
                       || (Array.isArray(v) && v.length === 0);
            merged[k] = isEmpty ? existing[k] : v;
        }
        return _normalizeOrder(merged);
    }

    // Reactive properties – UI binds directly to these
    property int revision: 0
    property int pendingOrderCount: 0
    property int completedOrderCount: 0
    property int outOfStockCount: 0
    readonly property int count: orders.length

    function _refreshCounts() {
        var p = 0; var c = 0; var oos = 0;
        for (var i = 0; i < orders.length; ++i) {
            if (orders[i].status === "pending") p++;
            if (orders[i].status === "completed") c++;
            if (orders[i].status === "out of stock") oos++;
        }
        pendingOrderCount = p;
        completedOrderCount = c;
        outOfStockCount = oos;
    }

    function _commit(arr, changedOrder, action, before) {
        _setOrders(arr);
        revision++;
        _refreshCounts();
        if (changedOrder) {
            _rememberBase(changedOrder.orderId, action === "delete" ? null : changedOrder)
            Gateway.recordMutation("order", changedOrder.orderId, action || "update", before || null, changedOrder);
        }
    }

    function _clone() {
        var a = [];
        for (var i = 0; i < orders.length; ++i) a.push(_normalizeOrder(orders[i]));
        return a;
    }

    function pendingCount() { return pendingOrderCount; }
    function completedThisMonth() { return completedOrderCount; }

    // Async — see FirebaseService.mintCounterValue for why max(existing)+1
    // isn't safe (id reuse after delete, concurrent-add collisions).
    // NO3a: addOrder no longer calls this (the server mints the number inside the createOrder operation). It stays only because
    // functions/test/operationLogic.createOrder.test.js R-1 pins the server counter's id format to this body; delete both together.
    function nextOrderId(callback) {
        var seedMax = 0;
        for (var i = 0; i < orders.length; ++i) {
            var num = parseInt(String(orders[i].orderId).split('-')[1]);
            if (!isNaN(num) && num > seedMax) seedMax = num;
        }
        FirebaseService.mintCounterValue("counters/orders", seedMax, function(ok, value) {
            callback(ok ? ('ORD-' + String(value).padStart(3, '0')) : "")
        })
    }

    function parseCurrency(str) {
        if (typeof str === 'number') return str;
        if (!str) return 0;
        var s = String(str).replace(/[^0-9.]/g, '');
        var n = parseFloat(s);
        return isNaN(n) ? 0 : n;
    }

    function formatCurrency(val) {
        var n = parseCurrency(val);
        // Up to 1 decimal so a fractional discount/total displays exactly
        // (₹10.5), integers stay clean (₹15) — display now matches the math.
        try { return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(n); }
        catch(e) { return 'INR ' + (Math.round(n * 10) / 10).toString(); }
    }

    function findIndexById(orderId) {
        for (var i = 0; i < orders.length; ++i)
            if (orders[i].orderId === orderId) return i;
        return -1;
    }

    function get(idx) { return idx >= 0 && idx < orders.length ? orders[idx] : null; }
    function getById(orderId) { var idx = findIndexById(orderId); return idx >= 0 ? orders[idx] : null; }

    // Count of open orders (pending/processing/out of stock) that reference
    // the given productId in their line items. Used to block product delete.
    function openOrdersForProduct(productId) {
        var open = ["pending", "processing", "out of stock"]
        var refs = []
        for (var i = 0; i < orders.length; ++i) {
            var o = orders[i]
            if (open.indexOf(o.status) < 0) continue
            var prods = o.products || []
            for (var j = 0; j < prods.length; ++j) {
                if (prods[j].productId === productId) {
                    refs.push(o.orderId)
                    break
                }
            }
        }
        return refs
    }

    // Pure half of updateOrder: computes the before/after pair and the whole
    // updated array without touching `orders` or the Gateway. Extracted for
    // the atomic order-completion operation (C-3, 2026-09-20 plan Task 9):
    // DataModel's CompletionPlan needs the order's before/after shape to
    // plan the operation BEFORE anything is sent, and must not have this
    // function's side effects (local commit, a recordMutation call) fire
    // ahead of the server's answer. Returns null for an unknown order, or
    // { before, after, arr, idx } — `arr`/`idx` are for updateOrder's own
    // use (_commit needs the whole array); callers outside this file should
    // only read `before`/`after`.
    function buildOrderUpdate(orderId, fields) {
        var idx = findIndexById(orderId);
        if (idx < 0) return null;
        var arr = _clone();
        var o = arr[idx];
        var before = _beforeFor(o);
        if (fields.status          !== undefined) o.status          = fields.status;
        if (fields.customer        !== undefined) o.customer        = fields.customer;
        if (fields.email           !== undefined) o.email           = fields.email;
        if (fields.phone           !== undefined) o.phone           = fields.phone;
        if (fields.date            !== undefined) o.date            = fields.date;
        if (fields.items           !== undefined) o.items           = fields.items;
        if (fields.notes           !== undefined) o.notes           = fields.notes;
        if (fields.products        !== undefined) o.products        = fields.products;
        if (fields.orderChannel    !== undefined) o.orderChannel    = fields.orderChannel;
        if (fields.staffId         !== undefined) o.staffId         = fields.staffId;
        if (fields.completionEpoch !== undefined) o.completionEpoch = fields.completionEpoch;

        if (fields.products !== undefined) {
            var t = computeOrderTotals(o.products || []);
            o.subtotal = t.subtotal;
            o.discount = t.discount;
            o.tax = t.tax;
            o.taxBreakdown = t.taxBreakdown;
            o.total = t.total;
            o.items = t.itemCount;
        }
        if (fields.total !== undefined) o.total = parseCurrency(fields.total);
        o.updatedAt = new Date().toISOString();
        return { before: before, after: _normalizeOrder(o), arr: arr, idx: idx };
    }

    function updateOrder(orderId, fields) {
        var r = buildOrderUpdate(orderId, fields);
        if (!r) return;
        _commit(r.arr, r.after, "update", r.before);
    }

    // Replace the local copy of an order with `doc` (the server's version —
    // typically a recordOperation result's `after`, or a synced Firestore
    // doc), WITHOUT sending anything. Used to reflect a server-confirmed
    // outcome (or reconcile a CAS conflict's `current`) into local state.
    // Returns the previous local order, or null if it isn't known locally.
    // keepStoredTotals: an adjusted order's tax and total come from the ledger (tax as booked per unit), which the lines
    // cannot always reproduce, so the server's two numbers win over _normalizeOrder's (AO3b G-E).
    function applyRemoteOrder(doc, keepStoredTotals) {
        var idx = findIndexById(doc.orderId);
        if (idx < 0) return null;
        var arr = _clone();
        var previous = arr[idx];
        _rememberBase(doc.orderId, doc)
        arr[idx] = _normalizeOrder(Object.assign({}, doc));
        if (keepStoredTotals === true) {
            if (typeof doc.tax === "number") arr[idx].tax = doc.tax;
            if (typeof doc.total === "number") arr[idx].total = doc.total;
        }
        _setOrders(arr);
        revision++;
        _refreshCounts();
        return previous;
    }

    // Apply a return/exchange/modify adjustment: set the order's lines to the
    // post-adjustment state, recompute totals, and append one immutable entry to
    // the order's adjustments[] audit log. Used by DataModel._tryAdjustOrder
    // AFTER it has already written the stock + ledger reversals. Distinct from
    // updateOrder so the normal edit path is untouched.
    //   adjustmentRecord: { date, reason, condition, lineDeltas, refundAmount, note, actorUid }
    function applyAdjustment(orderId, newLines, adjustmentRecord) {
        var idx = findIndexById(orderId);
        if (idx < 0) return;
        var arr = _clone();
        var o = arr[idx];
        var before = _beforeFor(o);
        o.products = newLines || [];
        var t = computeOrderTotals(o.products);
        o.subtotal = t.subtotal;
        o.discount = t.discount;
        o.taxBreakdown = t.taxBreakdown;
        o.items = t.itemCount;
        // A COMPLETED order's lines (one tax rate each) can't represent
        // mixed-vintage tax (originals at the booked rate + units added after a
        // tax change at the current rate). _tryAdjustOrder has already booked the
        // added units' sale events, so take the authoritative tax/net/total from
        // the immutable ledger — reconciles with the Analysis reports by
        // construction. Pending orders have no ledger yet → keep the line totals.
        if (o.status === "completed") {
            var led = (typeof TransactionStore !== "undefined" && TransactionStore)
                    ? TransactionStore.totalsForOrder(orderId) : null;
            if (led) {
                o.tax = led.tax;
                o.total = led.total;
            } else {
                o.tax = t.tax; o.total = t.total;
            }
        } else {
            o.tax = t.tax;
            o.total = t.total;
        }
        // Reassign, don't mutate in place: `before` is a SHALLOW copy of `o`
        // (Object.assign a few lines up), so before.adjustments and
        // o.adjustments start out as the exact same array reference. An
        // in-place `.push()` here would mutate that shared array, silently
        // leaking the new adjustment into `before` too — which then fails
        // the server's CAS check (applyMutation's _deepEqual(current,
        // before) in functions/lib/gatewayLogic.js) because the claimed
        // "before" no longer matches what the server actually had before
        // this write. `.concat()` builds a NEW array for o.adjustments
        // instead, leaving before.adjustments pointing at the untouched
        // original — same pattern already used everywhere else in this
        // codebase (StockBatchStore, OutboxStore, Gateway, NewOrderDialog)
        // to avoid mutating a value some other reference still holds.
        // Found via Taher's manual testing 2026-08-10: add order -> complete
        // -> edit price -> spurious "updated elsewhere" conflict toast.
        // See docs/superpowers/specs/2026-08-10-before-snapshot-aliasing-CHECKPOINT.md.
        var existingAdjustments = Array.isArray(o.adjustments) ? o.adjustments : [];
        o.adjustments = existingAdjustments.concat([adjustmentRecord]);
        o.updatedAt = new Date().toISOString();
        _commit(arr, o, "update", before);
    }

    // NOTE: there used to be an approveAllPending() here, wired to
    // Logic.approveAllPending (a signal nothing ever emitted — confirmed
    // dead via a full-repo grep, 2026-08-06 review). It flipped order
    // status straight to "completed" via one batch mutation, bypassing
    // stock deduction, FIFO consumption, sale/transaction recording,
    // locking, and CAS entirely. The real "Approve all" button
    // (OrdersPage._approveAllPending) always called
    // dataModel.tryCompleteOrder() per order directly, never this. Deleted
    // rather than fixed or guarded: it duplicated a name close enough to
    // the real path (approveAllPending vs. _approveAllPending) to be a
    // standing invitation for a future refactor to wire the button to the
    // wrong one. If a genuine "bulk approve without the full completion
    // pipeline" need shows up later, it should be designed on purpose, not
    // resurrected from here.

    // atomic-ops NO3a (design 2026-11-23-no3a-create-order-wire-design.md). One tap = ONE atomic server operation: the order number
    // is minted and the order created in one transaction (opType createOrder), so a refused or repeated tap burns no number and
    // leaves no half-made order. Needs a connection (decided by Taher, NO1 Q-NO-3): offline there is no number to show.
    // Nothing is shown locally before the server answers (no optimistic order: its id does not exist yet).
    readonly property string createOfflineMessage: OrderFlow.OFFLINE_TEXT
    function createDoneMessage(status) { return OrderFlow.doneText(status) }
    // key -> true while a live callback has already settled the operation, so the Gateway signal that always follows
    // (onCreateOrderApplied/Rejected) does not repeat the effects. key -> customer is this launch only (rejection texts).
    property var _createSettled: ({})
    property var _createNames: ({})

    // `orderChannel` (e.g. "Online" / "In-store" / "Direct") and `staffId` (the salesperson) are optional: empty strings are
    // persisted when the caller does not supply them, so the Analysis page can detect "(unspecified)" rows and bucket them out of
    // per-channel/per-staff breakdowns. `orderProducts` lines are { productId, name, price, qty (or quantity), taxable?,
    // taxPercent?, discountType?, discountValue? }; _normalizeOrder resolves tax from inventory and computes every total, so the
    // totals have ONE author. The order is always created pending (stock is taken by the completion operation, D-NO-6).
    // callback(ok, orderId, refusal, status), exactly once:
    //   (true,  id, undefined, "applied")      the server created it; the order is in the local list
    //   (true,  id, undefined, "replayed")     the server had ALREADY made it (a resend after a lost answer): not added from the
    //                                          answer (it may be stale), the list is re-read, and the caller must NOT auto-approve
    //                                          (KNOWN-ISSUES 135); the id is real, the sheet may close
    //   (true,  "", undefined, "queued")       saved but not answered yet (slow link); the order appears when the server answers
    //   (true,  "", undefined, "unconfirmed")  the server answered but the answer could not be read: the list is re-read and NO retry
    //                                          is offered (a new tap is a new key, so a second order)
    //   (false, "", message)                   nothing was saved; `message` is the cause, show it instead of "try again"
    function addOrder(customer, date, email, phone, orderProducts, orderChannel, staffId, callback) {
        function finish(ok, id, refusal, status) { if (callback) callback(ok, id, refusal, status) }
        var now = new Date()
        var doc = _normalizeOrder({ orderId: "", customer: customer, status: "pending", date: OrderFlow.localDay(date), notes: "",
                                    email: email || "", phone: phone || "", orderChannel: orderChannel || "", staffId: staffId || "",
                                    updatedAt: now.toISOString(), products: orderProducts || [] })
        // Pure checks first: a refusal queues nothing, burns no key and shows its own text even when offline.
        var plan = OrderPlan.build({ key: OrderFlow.newKey(now.getTime(), Math.random), order: doc })
        if (!plan.ok) {
            console.warn("[OrdersStore] create order refused:", plan.reason)
            var names = []
            for (var i = 0; i < doc.products.length; ++i) names.push(doc.products[i].name)
            finish(false, "", OrderFlow.refusalText(plan.reason, plan.index, names))
            return
        }
        var online = (typeof AuthService !== "undefined" && AuthService) ? AuthService.isOnline === true : false
        if (!online) { finish(false, "", createOfflineMessage); return }

        _createNames[plan.key] = doc.customer
        Gateway.recordOperation("createOrder", plan.ops, plan.key, { awaitServer: true }, function(res) {
            var kind = OrderFlow.classify(res)
            if (kind === "queued") { finish(true, "", undefined, "queued"); return }
            _createSettled[plan.key] = true
            if (kind === "applied") {
                var replay = res.idempotentReplay === true
                var out = _applyCreateOrder(plan.key, res.results, replay)
                // A replay is its own status: whether the list already holds the order depends on a race with the sync, so the
                // caller cannot tell a replay from "applied" by looking at the list (it would auto-approve some replays only).
                if (out.ok) finish(true, out.orderId, undefined, replay ? "replayed" : "applied")
                else finish(true, "", undefined, "unconfirmed")
                return
            }
            finish(false, "", _createFailureText(plan.key, res))
        })
    }

    function _createFailureText(key, rejection) {
        var customer = _createNames[key] || ""
        delete _createNames[key]
        if (rejection && rejection.discarded === true) return OrderFlow.DISCARDED_TEXT
        return FailureCause.forCreateOrder(rejection, customer).text
    }

    // The ONE place a confirmed create reaches the local list, whether the answer arrived to a waiting caller or later through
    // Gateway.operationApplied (queued, await window over, relaunch, replay). A replayed answer carries the order as of the FIRST
    // application (it may have been completed or edited since), so a replay adds nothing and the list is re-read instead. An answer
    // that cannot be read as exactly one create ({ ok: false }) changes nothing locally and re-reads the list (the server may
    // have committed it: never offer a plain retry).
    function _applyCreateOrder(key, results, replay) {
        delete _createNames[key]
        var out = applyCreateOrderResults(results, { replay: replay })
        if (out.ok && !replay) return out
        syncFromFirebase()
        return out
    }

    // Reflects a server-confirmed create into the local list WITHOUT sending anything. Returns OrderPlan.reflect's outcome; when
    // the answer is not exactly one create ({ ok: false }) NOTHING is applied. Idempotent: an order a sync already landed is kept.
    function applyCreateOrderResults(results, opts) {
        var out = OrderPlan.reflect(results)
        if (!out.ok) {
            console.warn("[OrdersStore] create order results not applied:", out.detail)
            return out
        }
        if (!(opts && opts.replay === true)) _addLocalOrder(out.order)
        return out
    }

    // Adds the server's order to the list as the CAS base, without a write (the server already has it). Same bookkeeping as
    // _commit and applyRemoteOrder.
    function _addLocalOrder(doc) {
        if (findIndexById(doc.orderId) >= 0) return false
        var arr = _clone()
        arr.push(_normalizeOrder(Object.assign({}, doc)))
        _rememberBase(doc.orderId, doc)
        _setOrders(arr)
        revision++
        _refreshCounts()
        return true
    }

    // DataModel routes Gateway.operationApplied / operationRejected for opType "createOrder" here. Both are no-ops when the live
    // callback already settled the same key.
    // -> the new order's id when THIS call added it from a first (not replayed) answer, so the caller can auto-approve it; else "".
    function onCreateOrderApplied(requestId, results, replay) {
        if (_createSettled[requestId]) { delete _createSettled[requestId]; return "" }
        var out = _applyCreateOrder(requestId, results, replay === true)
        return (out.ok && replay !== true) ? out.orderId : ""
    }

    // -> the message to announce, or "" (settled live already, or the person discarded it on purpose). Nothing exists server-side
    // after a rejection and nothing was applied locally, so there is nothing to undo.
    function onCreateOrderRejected(requestId, rejection) {
        if (_createSettled[requestId]) { delete _createSettled[requestId]; return "" }
        var text = _createFailureText(requestId, rejection)
        return (rejection && rejection.discarded === true) ? "" : "A queued order was not placed. " + text
    }

    function deleteOrder(orderId) {
        var arr = _clone();
        var found = false
        var before = null
        for (var i = 0; i < arr.length; ++i) {
            if (arr[i].orderId === orderId) { before = _beforeFor(arr[i]); arr.splice(i, 1); found = true; break; }
        }
        // Update local state without re-uploading the whole collection
        // (bulk PUT cannot delete documents — it only upserts).
        _setOrders(arr)
        revision++
        _refreshCounts()
        if (!found) return

        _rememberBase(orderId, null)
        // Activity is written when the server acks the delete (_onMutationApplied), never before: a refused
        // delete used to leave an "Order deleted" entry for an order that was still there (PR #186 device test).
        _pendingDeletes[orderId] = { customer: before.customer, total: before.total, status: before.status }
        Gateway.recordMutation("order", orderId, "delete", before, null)
    }

    function totalRevenue() {
        var t = 0;
        for (var i = 0; i < orders.length; ++i)
            if (orders[i].status === "completed")
                t += orders[i].total;
        return t;
    }

    function processingCount() {
        var c = 0;
        for (var i = 0; i < orders.length; ++i)
            if (orders[i].status === "processing") c++;
        return c;
    }
}
