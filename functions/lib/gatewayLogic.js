"use strict";

// Pure, testable core of the P0 compliance gateway's recordMutation handler.
// Deliberately has zero Firebase SDK dependency of its own — `db` and
// `serverTimestamp` are passed in by the caller (index.js), so this module
// can be unit tested without a real or emulated Firestore.
//
// Extracted from functions/index.js's exports.recordMutation (behavior-
// preserving refactor — see docs/superpowers/plans/2026-07-11-p0-gateway-fast-follow.md).

const StaffLinkRule = require("./staffLinkRule");
const { isCascadeEntityDelete, buildMarker, isReservedAuditId } = require("./photoCleanup");

// P0 scope. `entity` -> collection name under the tenant root.
// `stock_movements` is deliberately absent: those rows are built server-side
// by movementLogic (P1), so no client-facing endpoint can name that entity.
const ENTITY_COLLECTIONS = {
    inventory: "inventory",
    stock_batch: "stock_batches",
    transaction: "transactions",
    order: "orders",
    staff: "staff",
    supplier: "suppliers",
    // Tombstone of a hard-deleted staff record ({staffId, name, removedAt}) so
    // orders/analysis that still point at the deleted staffId keep a name and
    // the id is never re-minted. See StaffStore.deleteStaff.
    removed_staff: "removed_staff"
};

const MovementLogic = require("./movementLogic");

// D-2 (PR #146 review): ids of the single-record endpoints (recordMutation, recordDelta,
// recordMutationsBatch) share a keyspace with recordOperation's `{requestId}~{i}` audit ids and
// `...~m{j}` ledger rows, and writes use `set`, so a member could pick an id that later overwrites
// another request's audit entry and ledger row. `~` and `/` are therefore never allowed in a
// client id here (recordOperation ids legitimately carry `~`, so this is NOT in the shared
// validators), and the length is capped. Applied by the three handlers / the batch validator.
const MAX_REQUEST_ID_LENGTH = 200;
function isClientRequestId(id) {
    return typeof id === "string" && id.length > 0 && id.length <= MAX_REQUEST_ID_LENGTH
        && id.indexOf("~") < 0 && id.indexOf("/") < 0;
}

const ALLOWED_ACTIONS = ["create", "update", "delete", "opening_balance"];

// Extracts the token from an "Authorization: Bearer <token>" header.
// Returns null if the header is missing or doesn't match the scheme.
function parseBearerToken(authHeader) {
    const header = authHeader || "";
    const match = header.match(/^Bearer\s+(.+)$/i);
    return match ? match[1] : null;
}

// Validates + normalizes a recordMutation request body against the known
// entity/action allowlists. Returns { ok: true, ...normalizedFields } or
// { ok: false, status, error }.
function validateMutationRequest(body, entityCollections) {
    const collections = entityCollections || ENTITY_COLLECTIONS;
    const entity = String(body.entity || "");
    const entityId = String(body.entityId || "");
    const action = String(body.action || "");
    const requestId = String(body.requestId || "");
    const before = body.before === undefined ? null : body.before;
    const after = body.after === undefined ? null : body.after;
    const clientTimestamp = body.clientTimestamp || null;

    const collection = collections[entity];
    if (!collection) {
        return { ok: false, status: 400, error: "unsupported-entity" };
    }
    if (ALLOWED_ACTIONS.indexOf(action) < 0) {
        return { ok: false, status: 400, error: "unsupported-action" };
    }
    if (!entityId || !requestId) {
        return { ok: false, status: 400, error: "missing-fields" };
    }
    if (isReservedAuditId(requestId)) {
        return { ok: false, status: 400, error: "invalid-request-id" };
    }
    // Whole-record mutations never carry client movements: the server derives
    // the row from the before/after stock (P1 spec D11). Movements come via recordDelta.
    if (body.movements !== undefined) {
        return { ok: false, status: 400, error: "movements-not-supported" };
    }
    // Nor a kind hint (P1 S2d-2): a hint is only read by recordDelta, so accepting one here would be a silent no-op.
    if (body.kindHint !== undefined) {
        return { ok: false, status: 400, error: "kind-hint-not-supported" };
    }
    // P1 F1: the reason for an inventory stock change; required when stock goes down (movementLogic.checkStockReason).
    const sr = MovementLogic.checkStockReason(entity, action, before, after, body.stockReason);
    if (!sr.ok) return sr;
    // P1 F4a: what the starting stock of a CREATED product is (opening or receipt); typed everywhere, honoured on an inventory create.
    const sk = MovementLogic.checkStockKind(entity, action, before, after, body.stockKind);
    if (!sk.ok) return sk;

    return {
        ok: true,
        entity: entity,
        entityId: entityId,
        action: action,
        requestId: requestId,
        before: before,
        after: after,
        stockReason: sr.stockReason,
        stockKind: sk.stockKind,
        clientTimestamp: clientTimestamp,
        collection: collection
    };
}

// Validates + normalizes a recordDelta request body. Returns
// { ok: true, ...normalizedFields } or { ok: false, status, error }.
function validateDeltaRequest(body, entityCollections) {
    const collections = entityCollections || ENTITY_COLLECTIONS;
    const entity = String(body.entity || "");
    const entityId = String(body.entityId || "");
    const requestId = String(body.requestId || "");
    const deltas = (body.deltas && typeof body.deltas === "object") ? body.deltas : null;
    const floors = (body.floors && typeof body.floors === "object") ? body.floors : {};
    const clamps = (body.clamps && typeof body.clamps === "object") ? body.clamps : {};
    const clientTimestamp = body.clientTimestamp || null;

    const collection = collections[entity];
    if (!collection) {
        return { ok: false, status: 400, error: "unsupported-entity" };
    }
    if (!entityId || !requestId) {
        return { ok: false, status: 400, error: "missing-fields" };
    }
    if (isReservedAuditId(requestId)) {
        return { ok: false, status: 400, error: "invalid-request-id" };
    }
    if (!deltas || Object.keys(deltas).length === 0) {
        return { ok: false, status: 400, error: "missing-deltas" };
    }
    for (const field in deltas) {
        if (typeof deltas[field] !== "number" || !isFinite(deltas[field])) {
            return { ok: false, status: 400, error: "invalid-delta-value" };
        }
    }

    // A bound is compared with, and a clamp is STORED as, the value sent: a string, null or array would land in the doc.
    for (const bounds of [floors, clamps]) {
        for (const field in bounds) {
            if (typeof bounds[field] !== "number" || !isFinite(bounds[field])) {
                return { ok: false, status: 400, error: "invalid-delta-bound" };
            }
        }
    }

    const mv = MovementLogic.validateMovements(body.movements);
    if (!mv.ok) return mv;
    if (mv.movements.length > 0) {
        if (entity !== "inventory") return { ok: false, status: 400, error: "movements-require-inventory" };
        if (!Object.prototype.hasOwnProperty.call(deltas, "stock"))
            return { ok: false, status: 400, error: "movements-require-stock-delta" };
    }

    // P1 S2d-2: an optional default kind for the server-derived row (see movementLogic HINT_KINDS). Never together
    // with explicit movements (they already say everything), and only for a stock delta on inventory.
    const kh = MovementLogic.validateKindHint(body.kindHint);
    if (!kh.ok) return kh;
    if (kh.kindHint !== undefined) {
        if (mv.movements.length > 0) return { ok: false, status: 400, error: "kind-hint-with-movements" };
        if (entity !== "inventory" || !Object.prototype.hasOwnProperty.call(deltas, "stock"))
            return { ok: false, status: 400, error: "invalid-kind-hint" };
    }

    return {
        ok: true,
        entity: entity,
        entityId: entityId,
        requestId: requestId,
        deltas: deltas,
        floors: floors,
        clamps: clamps,
        movements: mv.movements,
        kindHint: kh.kindHint,
        clientTimestamp: clientTimestamp,
        collection: collection
    };
}

// Order-insensitive deep equality for plain JSON-shaped objects (what every
// working-tier doc is). Deliberately not a naive JSON.stringify compare —
// key insertion order must never affect the result.
function _deepEqual(a, b) {
    if (a === b) return true;
    if (a === null || b === null) return a === b;
    if (typeof a !== "object" || typeof b !== "object") return a === b;
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    if (aKeys.length !== bKeys.length) return false;
    for (const key of aKeys) {
        if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
        if (!_deepEqual(a[key], b[key])) return false;
    }
    return true;
}

// Shared doc-ref construction for both applyMutation and applyDelta.
function _refs(db, params) {
    const tenantRoot = "tenants/" + params.tenantId;
    return {
        auditRef: db.doc(tenantRoot + "/audit_log/" + params.requestId),
        workingRef: db.doc(tenantRoot + "/" + params.collection + "/" + params.entityId)
    };
}

// Applies one mutation atomically: writes (or deletes) the working-tier doc
// and appends exactly one audit_log entry, in a single transaction. The
// audit_log doc id IS the requestId, so a retried call with the same
// requestId is a no-op (idempotent retry protection for the outbox).
//
// Backstop CAS check: rejects (writes nothing) if the record's current
// server state doesn't match the mutation's claimed `before` — defense in
// depth against a stale client, on top of locking (Component 2) which is
// meant to make this the rare, exceptional path rather than the norm.
//
// PH3 (photo cascade, design Q5): an inventory DELETE also writes a `pending_cleanup/{productId}`
// marker in the SAME transaction, after the CAS compare passes -- so a conflict (409) writes no
// marker and the handler sweeps nothing (the destroy-before-ack bug), and an idempotent replay
// returns early (the marker already exists from the first commit). The handler supplies the
// validated sweep prefix as params.cleanupPrefix/cleanupEnvPrefix; a cascade delete without a
// usable prefix THROWS before the transaction rather than deleting a product we can never clean up.
async function applyMutation(db, params) {
    const { auditRef, workingRef } = _refs(db, params);

    let marker = null;
    let markerRef = null;
    if (isCascadeEntityDelete(params.entity, params.action)) {
        marker = buildMarker({
            productId: params.entityId,
            envPrefix: params.cleanupEnvPrefix,
            tenantId: params.tenantId,
            prefix: params.cleanupPrefix,
            createdAt: params.serverTimestamp,
            actorUid: params.actorUid,
            actorRole: params.actorRole,
            requestId: params.requestId
        });
        if (!marker) throw new Error("missing-cleanup-prefix");
        markerRef = db.doc("tenants/" + params.tenantId + "/pending_cleanup/" + params.entityId);
    }

    return db.runTransaction(async (txn) => {
        const existing = await txn.get(auditRef);
        if (existing.exists) return { ok: true, idempotentReplay: true }; // idempotent retry

        const currentSnap = await txn.get(workingRef);
        const current = currentSnap.exists ? currentSnap.data() : null;
        if (!_deepEqual(current, params.before)) {
            console.log("[gatewayLogic]: applyMutation conflict, before: ", JSON.stringify(params.before));
            console.log("[gatewayLogic]: applyMutation conflict, current: ", JSON.stringify(current));
            return { ok: false, status: 409, conflict: true, current: current };
        }

        // RA2c: one login per profile. Answered as the ordinary conflict (D-RC-2): every shipped phone already reconciles it.
        if (params.entity === "staff" && await StaffLinkRule.linkViolation(
                [{ staffId: params.entityId, before: current, after: params.action === "delete" ? null : params.after }],
                StaffLinkRule.holdersIn(db, txn, params.tenantId)) !== null) {
            console.log("[gatewayLogic]: applyMutation refused, staff link taken:", params.entityId);
            return { ok: false, status: 409, conflict: true, current: current };
        }

        // Inventory stock can only change through a transaction that also writes its ledger
        // row (P1 spec D11): derive one from the stock before/after. `current` equals
        // params.before here (the CAS above), so the row explains exactly this change.
        const movements = params.entity === "inventory"
            ? MovementLogic.deriveForMutation(params.action, current, params.after, params.stockReason, params.stockKind) : [];

        if (params.action === "delete") {
            txn.delete(workingRef);
        } else {
            txn.set(workingRef, params.after || {}, { merge: false });
        }
        if (marker) txn.set(markerRef, marker);
        const rows = MovementLogic.buildRows(movements, {
            baseId: params.requestId,
            productId: params.entityId,
            productName: MovementLogic.nameFor(current, params.action === "delete" ? null : params.after),
            actorUid: params.actorUid,
            actorRole: params.actorRole,
            serverTimestamp: params.serverTimestamp,
            clientTimestamp: params.clientTimestamp,
            requestId: params.requestId
        });
        for (const row of rows) txn.set(db.doc("tenants/" + params.tenantId + "/stock_movements/" + row.id), row.data);

        txn.set(auditRef, {
            entryId: params.requestId,
            tenantId: params.tenantId,
            actorUid: params.actorUid,
            actorRole: params.actorRole,
            action: params.action,
            entity: params.entity,
            entityId: params.entityId,
            before: params.before,
            after: params.after,
            serverTimestamp: params.serverTimestamp,
            clientTimestamp: params.clientTimestamp,
            requestId: params.requestId
        });
        return { ok: true };
    });
}

// Applies one or more numeric-field deltas atomically: reads the current
// stored value(s) inside the transaction and writes current+delta, so it's
// safe regardless of what else changed the doc concurrently — no comparison
// against a client `before` (see applyMutation for that). Same idempotency
// guarantee via the requestId-keyed audit_log entry.
async function applyDelta(db, params) {
    const { auditRef, workingRef } = _refs(db, params);

    return db.runTransaction(async (txn) => {
        const existing = await txn.get(auditRef);
        if (existing.exists) return { ok: true, idempotentReplay: true, after: existing.data().after };

        const currentSnap = await txn.get(workingRef);
        if (!currentSnap.exists) return { ok: false, status: 404, error: "not-found" };
        const current = currentSnap.data();

        const before = {};
        const after = {};
        const floors = params.floors || {};
        const clamps = params.clamps || {};
        for (const field in params.deltas) {
            const curVal = current[field] || 0;
            var nextVal = curVal + params.deltas[field];
            if (Object.prototype.hasOwnProperty.call(floors, field) && nextVal < floors[field]) {
                return { ok: false, status: 409, error: "insufficient-quantity", field: field, current: curVal };
            }
            if (Object.prototype.hasOwnProperty.call(clamps, field) && nextVal < clamps[field]) {
                nextVal = clamps[field];
            }
            before[field] = curVal;
            after[field] = nextVal;
        }

        // Every stock change on inventory leaves a ledger row: the client's
        // movements if it sent any, else one server-derived row (kind = the client's hint, else "adjustment").
        let movements = params.movements || [];
        if (movements.length === 0 && params.entity === "inventory" && Object.prototype.hasOwnProperty.call(after, "stock"))
            movements = MovementLogic.deriveMovement(after.stock - before.stock, params.kindHint || "adjustment");
        if (movements.length > 0 && !MovementLogic.totalsMatch(movements, after.stock - before.stock)) {
            return { ok: false, status: 409, error: "movement-qty-mismatch", field: "stock", current: before.stock };
        }

        txn.set(workingRef, Object.assign({}, current, after), { merge: false });
        const rows = MovementLogic.buildRows(movements, {
            baseId: params.requestId,
            productId: params.entityId,
            // The delta touches stock fields only, so the name is the stored doc's (unchanged by it).
            productName: MovementLogic.nameFor(null, current),
            actorUid: params.actorUid,
            actorRole: params.actorRole,
            serverTimestamp: params.serverTimestamp,
            clientTimestamp: params.clientTimestamp,
            requestId: params.requestId,
            unitCost: MovementLogic.unitCostOf(current)
        });
        for (const row of rows) txn.set(db.doc("tenants/" + params.tenantId + "/stock_movements/" + row.id), row.data);
        txn.set(auditRef, {
            entryId: params.requestId,
            tenantId: params.tenantId,
            actorUid: params.actorUid,
            actorRole: params.actorRole,
            action: "delta",
            entity: params.entity,
            entityId: params.entityId,
            before: before,
            after: after,
            serverTimestamp: params.serverTimestamp,
            clientTimestamp: params.clientTimestamp,
            requestId: params.requestId
        });
        return { ok: true, after: after };
    });
}

module.exports = {
    ENTITY_COLLECTIONS,
    ALLOWED_ACTIONS,
    parseBearerToken,
    validateMutationRequest,
    validateDeltaRequest,
    applyMutation,
    applyDelta,
    isClientRequestId,
    MAX_REQUEST_ID_LENGTH,
    _deepEqual
};
