pragma Singleton
import QtQuick
import QtCore

import "../helper/SettingsPath.js" as SettingsPath
import "../helper/SendPolicy.js" as SendPolicy
import "../helper/StuckWrites.js" as StuckWrites
import "../helper/StockMovements.js" as StockMovements
import "../helper/UnsyncedOverlay.js" as UnsyncedOverlay

// Durable outbox for compliance-gateway calls (P0). Every mutation routed
// through Gateway is enqueued here FIRST (persisted to QSettings), then sent.
// On success the item is dequeued; on failure it stays and is retried with
// exponential backoff. This is what turns the old fire-and-forget Firestore
// writes into a guarantee that a books-of-account ledger entry is never
// silently lost — it survives app relaunch, offline periods, and crashes.
//
// Per the singleton constraint (SKILLS.md Skill 20) this QtObject holds no
// Timer/Connections — Gateway owns the drain timer and calls drainDue()/
// markSent()/markFailed() against this store.
//
// Queue item shape (single mutation):
//   { requestId, entity, entityId, action, before, after,
//     clientTimestamp, enqueuedAt, attempts, nextAttemptAt }
// Queue item shape (batch mutation, via enqueueBatch — backs
// Gateway.recordMutations):
//   { requestId, entity, items: [{entityId, action, before, after}, ...],
//     clientTimestamp, enqueuedAt, attempts, nextAttemptAt }
// Queue item shape (delta mutation, via enqueueDelta — new this session,
// backs Gateway.recordDelta, Component 4 of the async-write-sequencing
// design): { requestId, entity, entityId, deltas: {field: numericDelta},
//   floors: {field: minValue}, clientTimestamp, enqueuedAt, attempts,
//   nextAttemptAt } — distinguished from a plain item by having `deltas`
// instead of `before`/`after`.
// Any item may also carry the stuck-write state (P5, see StuckWrites.js):
//   failures (server-side failure count), stuck: true, terminal: true,
//   lastError: { code, status } (the latest failing answer, shown by the stuck sheet)
//   dispatched: true once it was handed to the network (280); such an item absorbs no later write
// Absent = never failed that way; old saved items load without them.
// S2b: an item that is stuck AND terminal is PARKED (StuckWrites.isParkedItem):
// dueItems/nextDueInMs/wakeStuck skip it and it holds its keys, so later writes
// for the same record wait behind it. Only retryNow() releases it.
// Any item may carry `dependsOn: <requestId of another queued item>` (PR #121 follow-up):
// a HELD item. dueItems/nextDueInMs never send it while dependsOn is set. markAcked(parent)
// clears it (releases the dependents) in the same save that removes the parent; any other way
// the parent leaves the queue (discard, conflict, permanent drop) orphans the dependents and
// pruneOrphans() deletes them, so a ledger row is never sent for an edit the server never took.
// dueItems/markSent/markFailed/nextDueInMs only key off requestId, so all
// three shapes flow through them unchanged — only enqueue/enqueueBatch/
// enqueueDelta differ, in how they build the item and (new this session)
// how they coalesce with an existing not-in-flight item for the same key.
QtObject {
    id: root

    property var items: []
    property int pendingCount: 0
    property int revision: 0

    // In-flight tracking (Component 1, async-write-sequencing design §3).
    // Ephemeral — deliberately NOT persisted to Settings, since a real
    // in-flight XHR doesn't survive a relaunch anyway; on restart every item
    // in `items` is just "due" again, safely, via the Cloud Function's
    // requestId-keyed idempotency. Maps "entity/entityId" -> the requestId
    // of whichever item is currently dispatched for that key, so enqueue()
    // can tell "this candidate IS the in-flight one, don't touch its
    // payload" apart from "this key merely HAS something in flight, block
    // sending but coalescing elsewhere for this key is still fine".
    property var _inFlightKeys: ({})

    // Backoff schedule (ms): 2s, 8s, 30s, 2m, 10m, then capped.
    readonly property var _backoffMs: [2000, 8000, 30000, 120000, 600000]

    // Random source for retry jitter (SendPolicy.jittered); tests swap it for a
    // fixed value so a jittered delay is still assertable.
    property var _rand: Math.random

    property Settings _settings: Settings {
        category: "OutboxStore"
        // See qml/helper/SettingsPath.js -- "" under a real app build
        // (Application.organization is set, defers to normal QSettings
        // resolution, untouched); an explicit temp-file path only when it
        // isn't (qmltestrunner), so the whole reason this store exists --
        // durability across a relaunch -- is actually exercised by the test
        // suite instead of silently no-op-ing.
        location: SettingsPath.settingsLocationOverride(
                      Application.organization,
                      StandardPaths.writableLocation(StandardPaths.TempLocation))
        property string itemsJson: ""
    }

    Component.onCompleted: _load()

    function _load() {
        if (_settings.itemsJson && _settings.itemsJson.length > 2) {
            try {
                var arr = JSON.parse(_settings.itemsJson)
                if (Array.isArray(arr)) items = arr
            } catch (e) {
                items = []
            }
        }
        _refresh()
        pruneOrphans()
    }

    function _save() {
        _settings.itemsJson = JSON.stringify(items)
        _refresh()
    }

    function _refresh() {
        pendingCount = items.length
        revision++
    }

    function _keyFor(entity, entityId) {
        return entity + "/" + entityId
    }

    // Every key an item touches — one for a single call, one per member
    // entityId for a batch. Delta items ("deltas" present) key the same way
    // a single call does, since they're always single-entity.
    function _keysForItem(item) {
        var logins = _loginKeys(item)
        if (item.ops) {
            var seen = {}
            var opKeys = []
            for (var o = 0; o < item.ops.length; ++o) {
                var k = _keyFor(item.ops[o].entity, item.ops[o].entityId)
                if (!seen[k]) { seen[k] = true; opKeys.push(k) }
            }
            return opKeys.concat(logins)
        }
        if (item.items) {
            var out = []
            for (var i = 0; i < item.items.length; ++i)
                out.push(_keyFor(item.entity, item.items[i].entityId))
            return out.concat(logins)
        }
        return [_keyFor(item.entity, item.entityId)].concat(logins)
    }

    // RA2c: a staff write that changes a login also claims that login, so "free this login" is always sent before
    // "give it to another profile" (the server refuses one login on two profiles).
    function _loginKeys(item) {
        var out = []
        var add = function(w, entity) {
            if (entity !== "staff") return
            var from = (w.before && w.before.appUid) || ""
            var to = (w.after && w.after.appUid) || ""
            if (from === to) return
            // Each key once: _claim reads a repeat as "behind an earlier item" and the write would never be sent.
            var claim = function(uid) { if (uid && out.indexOf("login:" + uid) === -1) out.push("login:" + uid) }
            claim(from)
            claim(to)
        }
        if (item.ops) item.ops.forEach(function(o) { add(o, o.entity) })
        else if (item.items) item.items.forEach(function(i) { add(i, item.entity) })
        else if (!item.deltas) add(item, item.entity)
        return out
    }

    // Is ANYTHING in flight for any key this item touches? Used by
    // dueItems() — blocks both re-sending the actual in-flight item AND
    // sending a waiting sibling for the same key before its predecessor
    // clears.
    function _isItemBlocked(item) {
        var keys = _keysForItem(item)
        for (var i = 0; i < keys.length; ++i)
            if (_inFlightKeys[keys[i]]) return true
        return false
    }

    // Called by Gateway right before it fires the network request for
    // `item` (single, batch, or delta — all pass their stored item object,
    // not just a requestId, so this never needs to re-look-up an item that
    // may already have been removed by markSent by the time it's called).
    function markInFlight(item) {
        var keys = _keysForItem(item)
        var map = Object.assign({}, _inFlightKeys)
        for (var i = 0; i < keys.length; ++i) map[keys[i]] = item.requestId
        _inFlightKeys = map
        _markDispatched(item.requestId)
    }

    // KNOWN-ISSUES 280: saved with the item, because _inFlightKeys dies with the app. A write that
    // left the device may be applied even though no answer (or failure) was ever recorded.
    function _markDispatched(requestId) {
        var arr = items.slice()
        for (var i = 0; i < arr.length; ++i) {
            if (arr[i].requestId !== requestId || arr[i].dispatched === true) continue
            arr[i] = Object.assign({}, arr[i], { dispatched: true })
            items = arr
            _save()
            return
        }
    }

    // True when the server may already hold this write: a retry reuses the requestId, is answered as a
    // replay, and anything merged in since would be dropped. A write parked as `write-rejected` may absorb
    // (owner decision, KNOWN-ISSUES 280). Other refusals (role, validation) are checked BEFORE the replay
    // lookup, so they do not prove an earlier attempt never landed: those never absorb.
    function _mayHaveLanded(item) {
        var code = item.lastError ? item.lastError.code : ""
        if (StuckWrites.isParkedItem(item) && (code === "" || code === StuckWrites.REJECTED)) return false
        return item.dispatched === true || (item.attempts || 0) > 0
    }

    // Called by Gateway once `item`'s request has resolved, success or
    // failure — frees its keys for both draining and future coalescing.
    // Only clears entries this exact item owns (matched by requestId), so a
    // stale/duplicate call can't accidentally free a DIFFERENT item's hold.
    function clearInFlight(item) {
        var keys = _keysForItem(item)
        var map = Object.assign({}, _inFlightKeys)
        for (var i = 0; i < keys.length; ++i) {
            if (map[keys[i]] === item.requestId) delete map[keys[i]]
        }
        _inFlightKeys = map
    }

    // OB1: index of the LAST queued item touching `key`, or -1. Only that item may absorb a new call:
    // merging into an older one moves the change in front of whatever was queued in between.
    function _lastIndexForKey(arr, key) {
        for (var i = arr.length - 1; i >= 0; --i)
            if (_keysForItem(arr[i]).indexOf(key) !== -1) return i
        return -1
    }

    // Append a new call. `requestId` is the idempotency key — the gateway
    // dedupes on it, so re-enqueuing the same id is harmless. It merges into the
    // LAST queued item for the same entity+entityId (keeps that item's
    // before/action, takes the latest after) when that item is a plain,
    // not-in-flight write. Otherwise it is appended. A delete is never merged, in
    // either direction (OB1: a merged delete kept the old action and was sent as
    // `update` with `after: null`, which empties the record on the server).
    // Returns the stored (possibly merged) item.
    function enqueue(call) {
        var nowMs = Date.now()
        var arr = items.slice()
        var key = _keyFor(call.entity, call.entityId)

        // A call that depends on another item is never merged into anything (it is a held
        // ledger row with its own identity), and nothing merges into it (unique entityId).
        // RA2c: nor is a write that changes a login: merged, it would jump ahead of the write that frees that login.
        var at = (call.dependsOn || call.action === "delete" || _loginKeys(call).length > 0) ? -1 : _lastIndexForKey(arr, key)
        var candidate = at < 0 ? null : arr[at]
        if (candidate && !candidate.items && !candidate.deltas && !candidate.ops && !candidate.dependsOn
                && candidate.action !== "delete" && _inFlightKeys[key] !== candidate.requestId
                && !_mayHaveLanded(candidate)) {
            var mergedItem = Object.assign({}, candidate, {
                after: call.after === undefined ? null : call.after
            })
            // P1 F1 (D-F1-5): the stock reasons of every merged edit are kept, joined; only an `update` carries one.
            var mergedReason = candidate.action === "update" ? StockMovements.joinReasons(candidate.stockReason, call.stockReason) : ""
            if (mergedReason !== "") mergedItem.stockReason = mergedReason
            arr[at] = mergedItem
            items = arr
            _save()
            return arr[at]
        }

        var item = {
            requestId: call.requestId,
            entity: call.entity,
            entityId: call.entityId,
            action: call.action,
            before: call.before === undefined ? null : call.before,
            after: call.after === undefined ? null : call.after,
            clientTimestamp: call.clientTimestamp || new Date().toISOString(),
            enqueuedAt: nowMs,
            attempts: 0,
            nextAttemptAt: nowMs
        }
        if (call.dependsOn) item.dependsOn = call.dependsOn
        var newReason = call.action === "update" ? StockMovements.joinReasons("", call.stockReason) : ""
        if (newReason !== "") item.stockReason = newReason
        arr.push(item)
        items = arr
        _save()
        return item
    }

    // Append a new batch call (Gateway.recordMutations) — one outbox item
    // represents the WHOLE batch; it's retried as a unit, not per-sub-item.
    function enqueueBatch(call) {
        var nowMs = Date.now()
        var item = {
            requestId: call.requestId,
            entity: call.entity,
            items: call.items || [],
            clientTimestamp: call.clientTimestamp || new Date().toISOString(),
            enqueuedAt: nowMs,
            attempts: 0,
            nextAttemptAt: nowMs
        }
        var arr = items.slice()
        arr.push(item)
        items = arr
        _save()
        return item
    }

    // Append a new delta call (Gateway.recordDelta — Component 4). Unlike
    // enqueue(), coalescing SUMS the deltas for a matching not-in-flight key
    // instead of taking the latest — two queued stock deductions for the
    // same batch should both apply, not one clobber the other. Floors are
    // taken from the LATEST call (they're a property of the call site, not
    // something that accumulates). Optional `movements` (P1 S2d, inventory
    // stock only) are explicit ledger kinds: see StockMovements.canCoalesce
    // for when two such calls may share one item (a P1 S2d-2 `kindHint`, the default kind of the derived row,
    // joins only an equal hint, same place). Only the record's last item, never
    // sent and not parked, is a merge target.
    function enqueueDelta(call) {
        var nowMs = Date.now()
        var arr = items.slice()

        // OB1: only the last queued item for this record is a merge target (see _lastIndexForKey).
        var key = _keyFor(call.entity, call.entityId)
        var at = _lastIndexForKey(arr, key)
        var candidate = at < 0 ? null : arr[at]
        if (candidate && candidate.deltas && _inFlightKeys[key] !== candidate.requestId
                // Never merge into an item that was already sent or was rejected. A parked item
                // (rejected, waits for the user) would drag the new change down with it, and one that
                // may already be applied would lose it (_mayHaveLanded). Either way: its own item.
                && !StuckWrites.isParkedItem(candidate) && !_mayHaveLanded(candidate)
                // P1 S2d: the server needs sum(movements.qty) == the delta it applies, so a call
                // with explicit stock movements only joins another explicit one (movements
                // concatenate); mixed or clamped or over-cap calls queue as their own item.
                && StockMovements.canCoalesce(candidate, call)) {

            var summed = Object.assign({}, candidate.deltas)
            var callDeltas = call.deltas || {}
            for (var field in callDeltas)
                summed[field] = (summed[field] || 0) + callDeltas[field]

            var merged = {
                deltas: summed,
                floors: call.floors || candidate.floors,
                clamps: call.clamps || candidate.clamps
            }
            if (StockMovements.hasMovements(call.movements))
                merged.movements = StockMovements.mergeMovements(candidate.movements, call.movements)
            arr[at] = Object.assign({}, candidate, merged)
            items = arr
            _save()
            return arr[at]
        }

        var item = {
            requestId: call.requestId,
            entity: call.entity,
            entityId: call.entityId,
            deltas: call.deltas || {},
            floors: call.floors || {},
            clamps: call.clamps || {},
            clientTimestamp: call.clientTimestamp || new Date().toISOString(),
            enqueuedAt: nowMs,
            attempts: 0,
            nextAttemptAt: nowMs
        }
        if (StockMovements.hasMovements(call.movements)) item.movements = call.movements
        if (call.kindHint) item.kindHint = call.kindHint
        arr.push(item)
        items = arr
        _save()
        return item
    }

    // Append one atomic multi-write operation (Gateway.recordOperation, C-3:
    // docs/superpowers/specs/2026-09-20-atomic-operation-outbox-design.md). Never
    // coalesced. `call.requestId` IS the operation key: the whole point is that the
    // SAME key always means the SAME operation, so if it's already queued that item
    // is returned unchanged and nothing new is added.
    function enqueueOperation(call) {
        for (var i = 0; i < items.length; ++i)
            if (items[i].requestId === call.requestId) return items[i]

        var nowMs = Date.now()
        var item = {
            requestId: call.requestId,
            opType: call.opType,
            ops: call.ops || [],
            clientTimestamp: call.clientTimestamp || new Date().toISOString(),
            enqueuedAt: nowMs,
            attempts: 0,
            nextAttemptAt: nowMs
        }
        var arr = items.slice()
        arr.push(item)
        items = arr
        _save()
        return item
    }

    // Items whose nextAttemptAt is due, oldest first. Writes of one record go out in queue
    // order: EVERY queued item claims its keys, whether or not it can be sent now (parked,
    // backing off, in flight, or itself waiting), so a later write never passes an earlier one
    // (Q-S2b-2 A, KNOWN-ISSUES 268). Gateway sends what is returned.
    function dueItems() {
        var nowMs = Date.now()
        var out = []
        var claimed = {}
        for (var i = 0; i < items.length; ++i) {
            var behind = _claim(claimed, items[i])
            if (behind || StuckWrites.isParkedItem(items[i])) continue
            if (items[i].dependsOn) continue // held behind its parent edit (or orphaned, see pruneOrphans)
            if ((items[i].nextAttemptAt || 0) > nowMs) continue
            if (_isItemBlocked(items[i])) continue
            out.push(items[i])
        }
        return out
    }

    // Marks `item`'s keys in `claimed`; true when an earlier item already held any of them.
    function _claim(claimed, item) {
        var keys = _keysForItem(item)
        var behind = false
        for (var k = 0; k < keys.length; ++k) {
            if (claimed[keys[k]]) behind = true
            claimed[keys[k]] = true
        }
        return behind
    }

    function hasPending() { return items.length > 0 }

    // Is any queued outbox item (single, batch, or delta) still pending for
    // this entity+entityId, in flight or not? Added for PhotoQueue.qml
    // (2026-09-21 photos feature, Trap 1 in the design spec): a photo for a
    // product created offline must wait until that product's own "create"
    // mutation has actually landed server-side, or uploadProductPhoto would
    // 404. Deliberately checks the WHOLE queue (not just dueItems()) — an
    // item that's due-but-blocked or not-yet-due for this entity still means
    // "not landed yet" just as much as one currently in flight.
    function hasPendingForEntity(entity, entityId) {
        var key = _keyFor(entity, entityId)
        for (var i = 0; i < items.length; ++i) {
            var keys = _keysForItem(items[i])
            if (keys.indexOf(key) !== -1) return true
        }
        return false
    }

    // D2/D3 (PR #119): is a PARKED item (stuck + the server said "rejected", waiting for the
    // user to Retry or Discard) queued for this entity+entityId, in a single, batch, delta or
    // operation item? Same keying as hasPendingForEntity. Anything written for that record now
    // would queue behind the park and cannot be sent until the user clears it.
    function hasParkedForEntity(entity, entityId) {
        var key = _keyFor(entity, entityId)
        for (var i = 0; i < items.length; ++i) {
            if (StuckWrites.isParkedItem(items[i]) && _keysForItem(items[i]).indexOf(key) !== -1) return true
        }
        return false
    }

    // R4: is an operation item of `opType` still queued (waiting, in flight or parked) that touches this
    // entity+entityId? Derived from the durable outbox on purpose: it survives a relaunch and needs no
    // second copy of "what is in flight" that could drift. InventoryStore uses it as the restock latch
    // and for the picker/sale hide (design R4-D1, R4-D4).
    function hasQueuedOperationFor(opType, entity, entityId) {
        for (var i = 0; i < items.length; ++i) {
            var it = items[i]
            if (it.opType !== opType || !it.ops) continue
            for (var j = 0; j < it.ops.length; ++j)
                if (it.ops[j].entity === entity && it.ops[j].entityId === entityId) return true
        }
        return false
    }

    // Soonest nextAttemptAt across all items, or -1 if empty. Gateway uses
    // this to schedule its drain timer without busy-polling.
    function nextDueInMs() {
        if (items.length === 0) return -1
        var nowMs = Date.now()
        var soonest = -1
        var claimed = {} // same order rule as dueItems(): what waits behind an earlier item is not due
        for (var i = 0; i < items.length; ++i) {
            var behind = _claim(claimed, items[i])
            if (behind || StuckWrites.isParkedItem(items[i])) continue
            if (items[i].dependsOn) continue // held: not due until its parent is acked (no timer spin)
            var due = Math.max(0, (items[i].nextAttemptAt || 0) - nowMs)
            if (soonest < 0 || due < soonest) soonest = due
        }
        return soonest
    }

    function markSent(requestId) {
        var arr = []
        for (var i = 0; i < items.length; ++i)
            if (items[i].requestId !== requestId) arr.push(items[i])
        items = arr
        _save()
    }

    // The server ACKED `requestId`: remove it AND release every item held behind it
    // (dependsOn cleared), in ONE items assignment and ONE _save(). Atomic on purpose: two
    // saves would let a crash between them leave dependents whose parent is gone, which
    // load-time pruneOrphans() would then delete (a silently lost ledger row).
    function markAcked(requestId) {
        var arr = []
        for (var i = 0; i < items.length; ++i) {
            var it = items[i]
            if (it.requestId === requestId) continue
            if (it.dependsOn === requestId) {
                it = Object.assign({}, it)
                delete it.dependsOn
            }
            arr.push(it)
        }
        items = arr
        _save()
    }

    // Delete held items whose parent is no longer queued and was not acked (discarded,
    // conflicted, permanently dropped, or signed out). Returns the dropped items so the
    // caller can undo any optimistic local copy. Saves only when something was dropped.
    function pruneOrphans() {
        var live = {}
        for (var i = 0; i < items.length; ++i) live[items[i].requestId] = true
        var keep = []
        var dropped = []
        for (var j = 0; j < items.length; ++j) {
            var it = items[j]
            if (it.dependsOn && !live[it.dependsOn]) dropped.push(it)
            else keep.push(it)
        }
        if (dropped.length === 0) return dropped
        items = keep
        _save()
        return dropped
    }

    // Is a single-record WRITE (create/update/delete, not a stock delta, batch member or
    // operation, and not a held ledger row) still queued for this entity+entityId, in flight
    // or parked? The sale guard uses this: a queued edit means the server and this device
    // may disagree about the record, so it must not be sold yet. Deltas are excluded on
    // purpose: back-to-back sales of one product each queue a stock delta.
    function hasUnsyncedEditForEntity(entity, entityId) {
        for (var i = 0; i < items.length; ++i) {
            var it = items[i]
            if (it.deltas || it.items || it.ops || it.dependsOn) continue
            if (it.entity === entity && it.entityId === entityId) return true
        }
        return false
    }

    // PR #122 S4: what is still unsynced for each record of `entity`, for the overlay and the
    // "not synced" badge. -> { entityId: { state: "pending" | "parked", edit: item | null } }
    //  - state "parked" if ANY item touching the record is parked (S2b: needs Retry/Discard),
    //    else "pending" if a single-record write (create/update/delete) is queued. Same rule as
    //    hasUnsyncedEditForEntity / hasParkedForEntity, so badge and sale guard never disagree.
    //  - `edit` = the queued plain UPDATEs for the record (parked or not), combined oldest first
    //    (R2: there can be more than one, 280), the only kind the overlay replays; creates, deletes, deltas, batches, operations and held ledger rows
    //    give a state but no edit (Q3 = product edit only; the rest is roadmap).
    function unsyncedByEntity(entity) {
        var out = {}
        var prefix = entity + "/"
        for (var i = 0; i < items.length; ++i) {
            var it = items[i]
            if (it.dependsOn) continue // held ledger row: its parent carries the state
            var parked = StuckWrites.isParkedItem(it)
            var isDeltaLike = !!(it.deltas || it.items || it.ops)
            var keys = _keysForItem(it)
            for (var k = 0; k < keys.length; ++k) {
                if (keys[k].indexOf(prefix) !== 0) continue
                var id = keys[k].substring(prefix.length)
                var cur = out[id] || { state: "", edit: null }
                if (parked) cur.state = "parked"
                else if (!isDeltaLike && cur.state === "") cur.state = "pending"
                if (!isDeltaLike && it.action === "update" && it.entity === entity && it.entityId === id)
                    cur.edit = cur.edit ? UnsyncedOverlay.combine(cur.edit, it) : it
                if (cur.state !== "") out[id] = cur
            }
        }
        return out
    }

    // Bump attempts and push out nextAttemptAt per the backoff schedule.
    function markFailed(requestId) {
        var arr = items.slice()
        for (var i = 0; i < arr.length; ++i) {
            if (arr[i].requestId !== requestId) continue
            var attempts = (arr[i].attempts || 0) + 1
            var idx = Math.min(attempts - 1, _backoffMs.length - 1)
            var delay = SendPolicy.jittered(_backoffMs[idx], _rand())
            arr[i] = Object.assign({}, arr[i], {
                attempts: attempts,
                nextAttemptAt: Date.now() + delay
            })
            break
        }
        items = arr
        _save()
    }

    // Persist one write's stuck state onto its queued item (StuckWrites.metaOf).
    // Falsy fields are removed, not stored as false/0, so an item that never failed
    // server-side stays byte-identical to what older builds saved. Saves only when
    // something changed. Returns false when the id is not queued (it left the outbox).
    function setStuckMeta(requestId, meta) {
        var m = meta || {}
        var failures = (typeof m.failures === "number" && m.failures > 0) ? Math.floor(m.failures) : 0
        var arr = items.slice()
        for (var i = 0; i < arr.length; ++i) {
            if (arr[i].requestId !== requestId) continue
            var next = Object.assign({}, arr[i])
            if (failures > 0) next.failures = failures; else delete next.failures
            if (m.stuck === true) next.stuck = true; else delete next.stuck
            if (m.terminal === true) next.terminal = true; else delete next.terminal
            var le = StuckWrites.cleanLastError(m.lastError)   // one validator for hydrate and save (Skill 118 rule 3)
            if (le) next.lastError = le; else delete next.lastError
            if (JSON.stringify(next) === JSON.stringify(arr[i])) return true
            arr[i] = next
            items = arr
            _save()
            return true
        }
        return false
    }

    // Make every stuck, backed-off, not-in-flight item due now, once, WITHOUT
    // resetting attempts: Gateway calls this at launch so a stale "not syncing"
    // flag is re-checked immediately, and if the write still fails the next backoff
    // is the long step it had already reached. (retryNow is the other one: fresh
    // attempts, for a person's tap.) Returns how many items it moved.
    function wakeStuck() {
        var nowMs = Date.now()
        var arr = items.slice()
        var moved = 0
        for (var i = 0; i < arr.length; ++i) {
            if (arr[i].stuck !== true) continue
            if (StuckWrites.isParkedItem(arr[i])) continue // parked waits for the user, not the launch
            if ((arr[i].nextAttemptAt || 0) <= nowMs) continue
            if (isInFlight(arr[i].requestId)) continue
            arr[i] = Object.assign({}, arr[i], { nextAttemptAt: nowMs })
            moved++
        }
        if (moved > 0) { items = arr; _save() }
        return moved
    }

    // Is `requestId` the item currently dispatched (for any key it touches)?
    function isInFlight(requestId) {
        for (var k in _inFlightKeys)
            if (_inFlightKeys[k] === requestId) return true
        return false
    }

    // How many items are dispatched right now. Public and reactive, so a view can
    // re-read isInFlight() when it changes without reaching for _inFlightKeys.
    readonly property int inFlightCount: Object.keys(_inFlightKeys).length

    // Make one queued item due immediately with a fresh backoff (attempts = 0, so
    // a failed retry waits 2s again, not 10 min). Used by the stuck-writes
    // dialog's "Retry now". Returns false, changing nothing, when the item is
    // unknown or already in flight (it is being sent; a second send would only
    // race it). Does NOT send: Gateway.drainNow() does.
    function retryNow(requestId) {
        if (isInFlight(requestId)) return false
        var arr = items.slice()
        for (var i = 0; i < arr.length; ++i) {
            if (arr[i].requestId !== requestId) continue
            var next = Object.assign({}, arr[i], { attempts: 0, nextAttemptAt: Date.now() })
            delete next.terminal // S2b: releases a parked write; a new "rejected" answer re-parks it
            arr[i] = next
            items = arr
            _save()
            return true
        }
        return false
    }

    // Drop the whole queue. Used on sign-out so a pending tenant's writes
    // never replay under the next account.
    function clear() {
        items = []
        _settings.itemsJson = ""
        _inFlightKeys = ({})
        _refresh()
    }
}
