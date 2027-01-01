"use strict";

// Compliance gateway (P0). The ONLY writer to the immutable ledger tier
// (audit_log) and the server-owned working-tier collections in P0 scope
// (inventory, stock_batches, stock_movements).
//
// The QML client posts here with `Authorization: Bearer <firebaseIdToken>`,
// reusing the same XHR pattern it already uses for the Firestore REST API.
// The function verifies the token, derives the actor identity + tenant +
// role SERVER-SIDE (never trusting the client payload for those), stamps a
// server timestamp, and writes the working-tier doc together with one
// append-only audit_log entry in a single Firestore transaction.
//
// Idempotency: the client sends a stable `requestId` per logical mutation.
// The audit_log entry id IS that requestId, so a retried outbox item can
// never double-apply — a second call with the same requestId is a no-op
// that returns the same entryId.

const functions = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const logger = require("firebase-functions/logger");
const admin = require("firebase-admin");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const RealisedMath = require("./lib/realisedMath");
const BreakdownMath = require("./lib/breakdownMath");
const StockRegisterMath = require("./lib/stockRegisterMath");
const GatewayLogic = require("./lib/gatewayLogic");
const BatchMutationLogic = require("./lib/batchMutationLogic");
const OperationLogic = require("./lib/operationLogic");
const LockLogic = require("./lib/lockLogic");
const StaffLinkRule = require("./lib/staffLinkRule");
const MemberProvisionLogic = require("./lib/memberProvisionLogic");
const PhotoValidation = require("./lib/photoValidation");
const PhotoCleanup = require("./lib/photoCleanup");
const RolePolicy = require("./lib/rolePolicy");
const CompletionCheck = require("./lib/completionCheck");
const { send } = require("./lib/httpResponse");
const { classifyWriteError, UNAVAILABLE } = require("./lib/writeError");

admin.initializeApp();

// Mirrors qml/helper/EnvConfig.js's stage->env->databaseId resolution chain
// (Skill 30) so the client and every Cloud Function agree on which of the
// three per-env Firestore databases a request is scoped to. Constrained to
// exactly these 3 known values -- never a client-supplied arbitrary database
// id string -- and fails safe to prd on an unknown/missing env, same
// fail-safe EnvConfig.js itself uses. `db` is now resolved PER REQUEST from
// the client-declared `env`, not a module-level global: every handler below
// calls `scopedDb(body.env)` instead of closing over one shared instance,
// closing the gap where recordMutation/provisionMember always
// wrote to `(default)` regardless of which env the calling client was built
// for (see README "Environments" / AGENTS SS8).
// "dev" env resolves to Firestore database id "dev1" (not "dev" — Firestore
// requires database ids to be >=4 characters). Must mirror qml/helper/EnvConfig.js.
const DATABASE_ID_FOR_ENV = { dev: "dev1", test: "test", prd: "(default)" };

function scopedDb(env) {
    // Own keys only: a plain-object lookup also answers "constructor", "toString", "__proto__",
    // which are truthy and would skip the fail-safe "prd" fallback below.
    const databaseId = Object.prototype.hasOwnProperty.call(DATABASE_ID_FOR_ENV, env)
        ? DATABASE_ID_FOR_ENV[env] : DATABASE_ID_FOR_ENV.prd;
    return getFirestore(admin.app(), databaseId);
}

// Product photos (2026-09-21). Storage object paths use {env}/tenants/{t}/products/{p}/{photoId}.jpg
// -- "prd" spelled out, NOT Firestore's "(default)" database id -- so this is a second, separate
// mapping from DATABASE_ID_FOR_ENV even though the keys are identical. The client (qml/helper/
// PhotoUrl.js) must send/use this same "prd"/"test"/"dev1" form when it builds a download URL for
// a photo this server wrote, or the two will disagree about where an object lives.
// Design: docs/superpowers/specs/2026-09-21-product-photos-firebase-storage-design.md
const STORAGE_ENV_PREFIX = { dev: "dev1", test: "test", prd: "prd" };
function storageEnvPrefix(env) {
    return STORAGE_ENV_PREFIX[env] || STORAGE_ENV_PREFIX.prd;
}

const PHOTO_BUCKET_NAME = "inventorymanager-48392.firebasestorage.app";
const MAX_PHOTOS_PER_PRODUCT = 10;
const MAIN_IMAGE_MAX_BYTES = 1_500_000;
const THUMB_IMAGE_MAX_BYTES = 200_000;

function photoStoragePath(envPrefix, tenantId, productId, photoId, thumb) {
    return envPrefix + "/tenants/" + tenantId + "/products/" + productId + "/" +
        photoId + (thumb ? "_t" : "") + ".jpg";
}

// PH3 + BC1 (design Q5, Q-BC-1 d): cleans up after a committed product delete -- the product's
// stock_batches (with one audit entry each), then its Storage photo prefix -- and removes the
// pending_cleanup marker. All the decisions live in PhotoCleanup.sweepMarker (pure, never throws);
// this only binds it to Firestore/Storage. A failed sweep leaves the marker for the PH3b scheduler.
async function sweepProductCleanup(db, tenantId, marker) {
    const tenantRoot = "tenants/" + tenantId;
    const markerRef = db.doc(tenantRoot + "/pending_cleanup/" + marker.productId);
    const productRef = db.doc(tenantRoot + "/inventory/" + marker.productId);
    const bucket = admin.storage().bucket(PHOTO_BUCKET_NAME);
    return PhotoCleanup.sweepMarker({
        productExists: async () => (await productRef.get()).exists,
        sweepBatches: (productId, actor) => PhotoCleanup.sweepStockBatches({
            listBatches: async (pid) => {
                const snap = await db.collection(tenantRoot + "/stock_batches").where("productId", "==", pid).get();
                return snap.docs.map((d) => ({ id: d.id, data: d.data() }));
            },
            commitChunk: async (entries) => {
                const wb = db.batch();
                for (const e of entries) {
                    wb.delete(db.doc(tenantRoot + "/stock_batches/" + e.batchId));
                    wb.set(db.doc(tenantRoot + "/audit_log/" + e.auditId),
                        Object.assign({}, e.audit, { serverTimestamp: FieldValue.serverTimestamp() }));
                }
                await wb.commit();
            }
        }, tenantId, productId, actor),
        deleteFiles: (prefix) => bucket.deleteFiles({ prefix: prefix, force: true }),
        deleteMarker: () => markerRef.delete(),
        // update(), NOT set(..., {merge:true}) (PH3b review P3): set+merge on a marker that a
        // concurrent sweeper already deleted would RE-CREATE it as {attempts, lastError} with no
        // productId/prefix/envPrefix, a zombie that fails unsafe-sweep-prefix forever. update()
        // rejects NOT_FOUND instead, which sweepMarker's failure path already swallows.
        updateMarker: (patch) => markerRef.update(patch)
    }, tenantId, marker);
}

// Photo endpoints: the caller must be owner/admin. Returns null when allowed, else the {status, error}
// to send. Runs before any inventory/audit read or Storage write. The tenant id is concatenated into
// Storage paths; deriveContext has already refused anything that is not a safe path segment.
function photoAccessDenied(ctx) {
    if (!PhotoCleanup.canManagePhotos(ctx.role)) return { status: 403, error: "role-not-allowed" };
    return null;
}

// The roles a member doc may hold. Mirrors firestore.rules roleIsValid(): keep the two lists equal.
// Checked once here so no endpoint has to remember to: a privileged check that only tests for "owner"
// or "admin" refuses an unknown role by accident, and an endpoint with no role check lets it through.
const VALID_ROLES = ["owner", "admin", "manager", "staff"];

// One structured warning per refusal (uid + reason code), then null. The HTTP answer stays a single
// "no-tenant-context"; the reason is only in the log (S2f-1 Q3: distinct client codes come with S2f-3).
function refuseContext(uid, reason, tenantId) {
    const fields = { uid: uid, reason: reason };
    // The tenant id comes from the self-writable users doc: cap what reaches the log.
    if (tenantId !== undefined) fields.tenantId = String(tenantId).slice(0, 64);
    logger.warn("deriveContext refused", fields);
    return null;
}

async function deriveContext(db, uid) {
    // Membership is the ONLY authority for tenant, role and status. users/{uid} is a client-owned
    // pointer (firestore.rules lets a user write any field of their own doc), so it may name a
    // tenant but must never grant anything: no active member doc -> no context, and the role comes
    // from the member doc alone. Before S2f-1 a missing member doc fell back to users/{uid}.role, so
    // any signed-in account could write {tenantId: <victim>, role: "owner"} to its own doc and act
    // as that tenant's owner, and a removed member whose users doc survived kept full gateway access.
    // The status check mirrors firestore.rules' isMember(): only status "active" passes. There is no
    // legacy tolerance (S2f-6: no production data exists, every member doc is created with a status).
    const userSnap = await db.doc("users/" + uid).get();
    if (!userSnap.exists) return refuseContext(uid, "no-user-doc");
    const user = userSnap.data() || {};
    const tenantId = user.tenantId || "";
    if (!tenantId) return refuseContext(uid, "no-tenant");
    // The tenant id becomes a document path below; a "/" in it would walk to another document.
    if (!PhotoValidation.isSafePathSegment(tenantId)) return refuseContext(uid, "unsafe-tenant", tenantId);

    const memberSnap = await db.doc(
        "tenants/" + tenantId + "/members/" + uid).get();
    // A missing doc reads as {} and fails the status check; memberSnap.exists only picks the log reason.
    const member = memberSnap.data() || {};
    if (member.status !== "active") return refuseContext(uid, memberSnap.exists ? "not-active" : "no-member", tenantId);
    if (VALID_ROLES.indexOf(member.role) < 0) return refuseContext(uid, "invalid-role", tenantId);
    // Display only (audit rows also carry actorUid). Taken from the member doc, which only an
    // owner/admin or the server can write: the self-writable users doc must not name the actor in an
    // audit row (S2f-6, was finding F8).
    const actorName = member.displayName || member.name || "";
    return { tenantId: tenantId, role: member.role, actorName: actorName };
}

// The caller's context, or null (refused), or CONTEXT_FAILED when the membership read itself threw
// (a transient Firestore error). An async handler that throws before its own try is an unhandled
// rejection: no JSON body and no CORS headers, so the client cannot tell why. Each handler maps
// CONTEXT_FAILED to ITS OWN 500 code. Never map it to a terminal code (write-rejected parks a write
// for good): the failure says nothing about the request, so the client must retry.
const CONTEXT_FAILED = Object.freeze({ failed: true });
async function deriveContextSafe(db, uid) {
    try {
        return await deriveContext(db, uid);
    } catch (e) {
        logger.error("deriveContext failed", { uid: uid, message: e && e.message, code: e && e.code });
        return CONTEXT_FAILED;
    }
}

// RA2b-1: the staff profile id(s) the caller's login sits on (staff docs carry `appUid`), read ONLY when the request needs them: a
// seller-bound role (no `reassignSeller`) writing an order or a sale row. Returns null (not needed), an array of ids (0 = unlinked,
// 2+ = one login on two profiles; rolePolicy refuses both), or CONTEXT_FAILED when the read threw (a retryable 500 at the caller,
// never a terminal code: a failed read says nothing about the request). Not inside the write's transaction: a staff doc can only be
// re-linked by owner/admin (RA2a manageStaff gate), and the one-login-one-profile rule makes a race with a sale a non-event.
async function loadOwnStaffIds(db, ctx, actorUid, entities) {
    if (!RolePolicy.sellerLookupNeeded(ctx.role, entities)) return null;
    try {
        const snap = await db.collection("tenants/" + ctx.tenantId + "/staff").where("appUid", "==", actorUid).limit(2).get();
        return snap.docs.map((d) => d.id);
    } catch (e) {
        logger.error("loadOwnStaffIds failed", { uid: actorUid, message: e && e.message, code: e && e.code });
        return CONTEXT_FAILED;
    }
}

// RA2a: ONE role table for every write. lib/rolePolicy.js holds it (a copy of the phone's qml/helper/RolePolicy.js, pinned equal by
// test) and the rules that map a request to the capability it needs: staff docs and the removed_staff tombstone (manageStaff),
// product writes and the product delete cascade (manageInventory), order delete (deleteOrders), anything that RAISES stock
// (restock, adjust, delete-order roles only), an operation type's own capability (addProduct, restock, adjustOrder, reopenOrder), and the import
// batch endpoint (importExport). This replaced isOwnerAdminOnlyWrite (KNOWN-ISSUES 42), isOwnerOrAdmin and canAdjustOrders, which
// only covered a staff delete, the tombstone, a product delete and one op type. stock_batch deletes stay ungated: the restock and
// FIFO paths use them for non-owner roles. What is still open (staff sellers, completed orders, suppliers, transactions) is RA2b.
//
// One 403 for every refusal, sent after validation (a malformed request is still a 400 for every role) and before any read or write
// of the target: zero writes. The reason is only in the log (uid, role, endpoint, the missing capability); the client sees nothing more.
function refuseRole(res, ctx, actorUid, endpoint, missing, what) {
    logger.warn("role refused", { uid: actorUid, role: ctx.role, endpoint: endpoint, needs: missing, what: what });
    send(res, 403, { ok: false, error: "role-not-allowed" });
}

exports.recordMutation = functions.onRequest(
    { region: "asia-south1", cors: true },
    async (req, res) => {
        if (req.method === "OPTIONS") { send(res, 204, {}); return; }
        if (req.method !== "POST") {
            send(res, 405, { ok: false, error: "method-not-allowed" });
            return;
        }

        const token = GatewayLogic.parseBearerToken(req.get("Authorization"));
        if (!token) {
            send(res, 401, { ok: false, error: "missing-token" });
            return;
        }

        let decoded;
        try {
            decoded = await admin.auth().verifyIdToken(token);
        } catch (e) {
            send(res, 401, { ok: false, error: "invalid-token" });
            return;
        }
        const actorUid = decoded.uid;

        const body = req.body || {};
        const db = scopedDb(body.env);

        const validated = GatewayLogic.validateMutationRequest(body);
        if (!validated.ok) {
            send(res, validated.status, { ok: false, error: validated.error });
            return;
        }
        // D-2: the shared validator also serves recordOperation (ids with `~`), so the guard lives here.
        if (!GatewayLogic.isClientRequestId(validated.requestId)) {
            send(res, 400, { ok: false, error: "invalid-request-id" });
            return;
        }

        const ctx = await deriveContextSafe(db, actorUid);
        if (ctx === CONTEXT_FAILED) { send(res, 500, { ok: false, error: UNAVAILABLE }); return; }
        if (!ctx) {
            send(res, 403, { ok: false, error: "no-tenant-context" });
            return;
        }

        // RA2a: the role table (lib/rolePolicy.js) decides here, before the prefix build and any transaction: 403, zero writes, no
        // marker, no sweep. It covers staff docs (a staff delete can cascade-revoke a teammate's login, see
        // AuthService.cleanupStaffAuthDocs) and the removed_staff tombstone (else a low token could burn staff ids or plant names),
        // product writes and the product delete that also destroys the product's stock batches (BC1, Q-BC-8), order delete, and
        // anything that raises stock. stock_batch deletes stay ungated (restock / FIFO paths use them for non-owner roles).
        const isProductDelete = PhotoCleanup.isCascadeEntityDelete(validated.entity, validated.action);
        const ownStaffIds = await loadOwnStaffIds(db, ctx, actorUid, [validated.entity]);
        if (ownStaffIds === CONTEXT_FAILED) { send(res, 500, { ok: false, error: UNAVAILABLE }); return; }
        const mutationDenied = RolePolicy.writeDenied(ctx.role, validated, { ownStaffIds: ownStaffIds });
        if (mutationDenied) {
            refuseRole(res, ctx, actorUid, "recordMutation", mutationDenied, validated.entity + "/" + validated.action);
            return;
        }

        // PH3: a product delete leaves a pending_cleanup marker (written in the same transaction)
        // and sweeps the product's Storage prefix after the commit. The prefix is built here, from
        // whitelisted segments only; an unsafe id must never reach a prefix delete.
        const isCascade = isProductDelete;
        const cascadeEnvPrefix = storageEnvPrefix(body.env);
        const cascadePrefix = isCascade
            ? PhotoCleanup.buildSweepPrefix(cascadeEnvPrefix, ctx.tenantId, validated.entityId)
            : null;
        if (isCascade && cascadePrefix === null) {
            send(res, 400, { ok: false, error: "invalid-entity-id" });
            return;
        }

        let result;
        try {
            result = await GatewayLogic.applyMutation(db, {
                tenantId: ctx.tenantId,
                actorUid: actorUid,
                actorRole: ctx.role,
                entity: validated.entity,
                entityId: validated.entityId,
                action: validated.action,
                requestId: validated.requestId,
                before: validated.before,
                after: validated.after,
                stockReason: validated.stockReason,
                stockKind: validated.stockKind,
                clientTimestamp: validated.clientTimestamp,
                collection: validated.collection,
                serverTimestamp: FieldValue.serverTimestamp(),
                cleanupPrefix: cascadePrefix,
                cleanupEnvPrefix: cascadeEnvPrefix
            });
        } catch (e) {
            console.error("recordMutation write failed", e);
            send(res, 500, { ok: false, error: classifyWriteError(e) });
            return;
        }

        // Component 3 (async-write-sequencing design): applyMutation now
        // returns a result instead of always succeeding — a CAS conflict
        // must actually reach the client as a 409, or the whole backstop
        // is silently inert. That comment was already here, but the fix it
        // describes was itself incomplete: this handler forwarded `current`
        // but silently dropped `result.conflict` -- the exact boolean field
        // Gateway.qml's _parseMutationConflict (qml/model/Gateway.qml) checks
        // for (`body.conflict !== true`). applyMutation's only ok:false
        // branch always sets conflict:true (see functions/lib/gatewayLogic.js),
        // so this was a pure serialization drop, not a logic gap -- the 409
        // arrived, parsed as valid JSON, and was still silently misread as a
        // generic failure, sent through the normal retry/backoff path with a
        // permanently-stale `before`, forever. Confirmed via
        // docs/superpowers/specs (E2E testing phase 2 followup, ninth round)
        // this was neutering mutationConflicted's reconciliation path for
        // every store that connects to it (Orders/Inventory/Staff/Supplier/
        // StockBatch), not just the one test that happened to exercise it.
        // `result.conflict === true` (not a bare `result.conflict` truthy
        // check, and not a hardcoded `true`) so this stays correct if
        // applyMutation ever grows a second, non-conflict ok:false branch.
        if (result && result.ok === false) {
            send(res, result.status || 409, {
                ok: false, error: "conflict", conflict: result.conflict === true, current: result.current
            });
            return;
        }

        // PH3 + BC1: committed product delete (not a CAS conflict, not an idempotent replay) -> sweep
        // its batches and photos now, AWAITED (Cloud Functions CPU is throttled after the response).
        // A failed sweep never fails the delete: the marker stays and the PH3b scheduler retries it.
        // A replay deliberately does NOT re-sweep (Q-BC-9 = no): PH3b is the retry path.
        if (cascadePrefix !== null && result && result.ok === true && !result.idempotentReplay) {
            try {
                const sweep = await sweepProductCleanup(db, ctx.tenantId, {
                    productId: validated.entityId, envPrefix: cascadeEnvPrefix,
                    prefix: cascadePrefix, attempts: 0,
                    actorUid: actorUid, actorRole: ctx.role, requestId: validated.requestId
                });
                if (!sweep.ok) console.error("recordMutation: cleanup sweep failed, marker kept", sweep.error);
            } catch (e) {
                console.error("recordMutation: cleanup sweep threw, marker kept", e);
            }
        }

        send(res, 200, { ok: true, entryId: validated.requestId });
    });

// Component 4 (async-write-sequencing design). Atomic server-side numeric
// deltas — see functions/lib/gatewayLogic.js's applyDelta for why this is a
// separate mutation kind from recordMutation rather than a CAS variant.
exports.recordDelta = functions.onRequest(
    { region: "asia-south1", cors: true },
    async (req, res) => {
        if (req.method === "OPTIONS") { send(res, 204, {}); return; }
        if (req.method !== "POST") {
            send(res, 405, { ok: false, error: "method-not-allowed" });
            return;
        }

        const token = GatewayLogic.parseBearerToken(req.get("Authorization"));
        if (!token) {
            send(res, 401, { ok: false, error: "missing-token" });
            return;
        }

        let decoded;
        try {
            decoded = await admin.auth().verifyIdToken(token);
        } catch (e) {
            send(res, 401, { ok: false, error: "invalid-token" });
            return;
        }
        const actorUid = decoded.uid;

        const body = req.body || {};
        const db = scopedDb(body.env);

        const validated = GatewayLogic.validateDeltaRequest(body);
        if (!validated.ok) {
            send(res, validated.status, { ok: false, error: validated.error });
            return;
        }
        // D-2: the shared validator also serves recordOperation (ids with `~`), so the guard lives here.
        if (!GatewayLogic.isClientRequestId(validated.requestId)) {
            send(res, 400, { ok: false, error: "invalid-request-id" });
            return;
        }

        const ctx = await deriveContextSafe(db, actorUid);
        if (ctx === CONTEXT_FAILED) { send(res, 500, { ok: false, error: UNAVAILABLE }); return; }
        if (!ctx) {
            send(res, 403, { ok: false, error: "no-tenant-context" });
            return;
        }

        const deltaDenied = RolePolicy.writeDenied(ctx.role, Object.assign({ kind: "delta" }, validated));
        if (deltaDenied) {
            refuseRole(res, ctx, actorUid, "recordDelta", deltaDenied, validated.entity);
            return;
        }

        let result;
        try {
            result = await GatewayLogic.applyDelta(db, {
                tenantId: ctx.tenantId,
                actorUid: actorUid,
                actorRole: ctx.role,
                entity: validated.entity,
                entityId: validated.entityId,
                requestId: validated.requestId,
                deltas: validated.deltas,
                floors: validated.floors,
                clamps: validated.clamps,
                movements: validated.movements,
                kindHint: validated.kindHint,
                clientTimestamp: validated.clientTimestamp,
                collection: validated.collection,
                serverTimestamp: FieldValue.serverTimestamp()
            });
        } catch (e) {
            console.error("recordDelta write failed", e);
            send(res, 500, { ok: false, error: classifyWriteError(e) });
            return;
        }

        if (result && result.ok === false) {
            send(res, result.status || 409, {
                ok: false, error: result.error, field: result.field, current: result.current
            });
            return;
        }

        send(res, 200, { ok: true, entryId: validated.requestId, after: result.after });
    });

// Atomic multi-write operation (order completion today). One request carries a
// list of delta/mutation ops for several working-tier docs; they are applied in
// ONE Firestore transaction, all-or-nothing, keyed by a stable requestId so a
// retry is a no-op. See lib/operationLogic.js and
// docs/superpowers/specs/2026-09-20-atomic-operation-outbox-design.md.
exports.recordOperation = functions.onRequest(
    { region: "asia-south1", cors: true },
    async (req, res) => {
        if (req.method === "OPTIONS") { send(res, 204, {}); return; }
        if (req.method !== "POST") {
            send(res, 405, { ok: false, error: "method-not-allowed" });
            return;
        }

        const token = GatewayLogic.parseBearerToken(req.get("Authorization"));
        if (!token) {
            send(res, 401, { ok: false, error: "missing-token" });
            return;
        }

        let decoded;
        try {
            decoded = await admin.auth().verifyIdToken(token);
        } catch (e) {
            send(res, 401, { ok: false, error: "invalid-token" });
            return;
        }
        const actorUid = decoded.uid;

        const body = req.body || {};
        const db = scopedDb(body.env);

        const validated = OperationLogic.validateOperationRequest(body);
        if (!validated.ok) {
            send(res, validated.status, { ok: false, error: validated.error, opIndex: validated.opIndex });
            return;
        }

        const ctx = await deriveContextSafe(db, actorUid);
        if (ctx === CONTEXT_FAILED) { send(res, 500, { ok: false, error: UNAVAILABLE }); return; }
        if (!ctx) {
            send(res, 403, { ok: false, error: "no-tenant-context" });
            return;
        }
        // RA2a: the operation type's own capability, then the same per-write rules as recordMutation / recordDelta on EVERY op (403,
        // zero writes, whole operation refused). A mint op carries no write. KNOWN-ISSUES 42 and AO1's adjustOrder gate are inside it.
        const ownStaffIds = await loadOwnStaffIds(db, ctx, actorUid,
            validated.ops.map((op) => (op && typeof op === "object" ? op.entity : undefined)));
        if (ownStaffIds === CONTEXT_FAILED) { send(res, 500, { ok: false, error: UNAVAILABLE }); return; }
        const opDenied = RolePolicy.operationDenied(ctx.role, validated.opType, validated.ops, ownStaffIds);
        if (opDenied) {
            refuseRole(res, ctx, actorUid, "recordOperation", opDenied, validated.opType);
            return;
        }

        let result;
        try {
            result = await OperationLogic.applyOperation(db, {
                tenantId: ctx.tenantId,
                actorUid: actorUid,
                actorRole: ctx.role,
                requestId: validated.requestId,
                opType: validated.opType,
                ops: validated.ops,
                clientTimestamp: validated.clientTimestamp,
                serverTimestamp: FieldValue.serverTimestamp(),
                verify: validated.opType === "completeOrder" && RolePolicy.needsCompletedGuard(ctx.role) ? CompletionCheck.completionDenied : null
            });
        } catch (e) {
            console.error("recordOperation write failed", e);
            send(res, 500, { ok: false, error: classifyWriteError(e) });
            return;
        }

        if (result && result.ok === false) {
            if (result.reason) { refuseRole(res, ctx, actorUid, "recordOperation", result.reason, validated.opType); return; }
            send(res, result.status || 409, {
                ok: false, error: result.error, opIndex: result.opIndex,
                field: result.field, current: result.current, conflict: result.conflict
            });
            return;
        }

        send(res, 200, {
            ok: true, entryId: validated.requestId, results: result.results,
            idempotentReplay: result.idempotentReplay === true
        });
    });

// Component 2 (async-write-sequencing design). Pessimistic record locking —
// see functions/lib/lockLogic.js for the acquire/renew/reject semantics and
// why this needs no cleanup job (TTL expiry is the safety net, not an
// explicit release). Both endpoints are intentionally symmetric with
// recordMutation/recordDelta's auth+parsing shape.
const LOCK_TTL_MS = 90000; // 90s, with a client-side ~30s renewal heartbeat

exports.acquireLock = functions.onRequest(
    { region: "asia-south1", cors: true },
    async (req, res) => {
        if (req.method === "OPTIONS") { send(res, 204, {}); return; }
        if (req.method !== "POST") {
            send(res, 405, { ok: false, error: "method-not-allowed" });
            return;
        }

        const token = GatewayLogic.parseBearerToken(req.get("Authorization"));
        if (!token) {
            send(res, 401, { ok: false, error: "missing-token" });
            return;
        }

        let decoded;
        try {
            decoded = await admin.auth().verifyIdToken(token);
        } catch (e) {
            send(res, 401, { ok: false, error: "invalid-token" });
            return;
        }
        const actorUid = decoded.uid;

        const body = req.body || {};
        const db = scopedDb(body.env);

        // TTL is server-decided, never client-supplied — a client can ask to
        // acquire, but not dictate how long it gets to hold the lock for.
        const validated = LockLogic.validateAcquireRequest(
            Object.assign({}, body, { ttlMs: LOCK_TTL_MS }));
        if (!validated.ok) {
            send(res, validated.status, { ok: false, error: validated.error });
            return;
        }

        const ctx = await deriveContextSafe(db, actorUid);
        if (ctx === CONTEXT_FAILED) { send(res, 500, { ok: false, error: "lock-failed" }); return; }
        if (!ctx) {
            send(res, 403, { ok: false, error: "no-tenant-context" });
            return;
        }

        let result;
        try {
            result = await LockLogic.acquireLock(db, {
                tenantId: ctx.tenantId,
                entity: validated.entity,
                entityId: validated.entityId,
                requestId: validated.requestId,
                ttlMs: validated.ttlMs,
                actorUid: actorUid,
                actorName: ctx.actorName,
                actorRole: ctx.role,
                now: Date.now()
            });
        } catch (e) {
            send(res, 500, { ok: false, error: "lock-failed" });
            return;
        }

        if (!result.ok) {
            send(res, result.status || 409, { ok: false, holder: result.holder });
            return;
        }

        send(res, 200, { ok: true, expiresAt: result.expiresAt });
    });

exports.releaseLock = functions.onRequest(
    { region: "asia-south1", cors: true },
    async (req, res) => {
        if (req.method === "OPTIONS") { send(res, 204, {}); return; }
        if (req.method !== "POST") {
            send(res, 405, { ok: false, error: "method-not-allowed" });
            return;
        }

        const token = GatewayLogic.parseBearerToken(req.get("Authorization"));
        if (!token) {
            send(res, 401, { ok: false, error: "missing-token" });
            return;
        }

        let decoded;
        try {
            decoded = await admin.auth().verifyIdToken(token);
        } catch (e) {
            send(res, 401, { ok: false, error: "invalid-token" });
            return;
        }
        const actorUid = decoded.uid;

        const body = req.body || {};
        const db = scopedDb(body.env);

        const validated = LockLogic.validateReleaseRequest(body);
        if (!validated.ok) {
            send(res, validated.status, { ok: false, error: validated.error });
            return;
        }

        const ctx = await deriveContextSafe(db, actorUid);
        if (ctx === CONTEXT_FAILED) { send(res, 500, { ok: false, error: "release-failed" }); return; }
        if (!ctx) {
            send(res, 403, { ok: false, error: "no-tenant-context" });
            return;
        }

        try {
            await LockLogic.releaseLock(db, {
                tenantId: ctx.tenantId,
                entity: validated.entity,
                entityId: validated.entityId,
                holderUid: actorUid
            });
        } catch (e) {
            send(res, 500, { ok: false, error: "release-failed" });
            return;
        }

        send(res, 200, { ok: true });
    });

// New in this session (not in the original P0 spec — see
// functions/lib/batchMutationLogic.js for the design rationale/cap).
// One atomic transaction covering up to MAX_BATCH_SIZE items of the same
// entity, e.g. OrdersStore.approveAllPending. One outbox entry on the
// client represents the whole batch.
exports.recordMutationsBatch = functions.onRequest(
    { region: "asia-south1", cors: true },
    async (req, res) => {
        if (req.method === "OPTIONS") { send(res, 204, {}); return; }
        if (req.method !== "POST") {
            send(res, 405, { ok: false, error: "method-not-allowed" });
            return;
        }

        const token = GatewayLogic.parseBearerToken(req.get("Authorization"));
        if (!token) {
            send(res, 401, { ok: false, error: "missing-token" });
            return;
        }

        let decoded;
        try {
            decoded = await admin.auth().verifyIdToken(token);
        } catch (e) {
            send(res, 401, { ok: false, error: "invalid-token" });
            return;
        }
        const actorUid = decoded.uid;

        const body = req.body || {};
        const db = scopedDb(body.env);

        const validated = BatchMutationLogic.validateBatchMutationRequest(body);
        if (!validated.ok) {
            send(res, validated.status, { ok: false, error: validated.error });
            return;
        }

        const ctx = await deriveContextSafe(db, actorUid);
        if (ctx === CONTEXT_FAILED) { send(res, 500, { ok: false, error: UNAVAILABLE }); return; }
        if (!ctx) {
            send(res, 403, { ok: false, error: "no-tenant-context" });
            return;
        }
        // RA2a: the batch endpoint is the spreadsheet import, so it needs importExport, then the per-item rules (KNOWN-ISSUES 42: a staff
        // delete, a tombstone, a product delete) on EVERY item (403, zero writes).
        const batchDenied = RolePolicy.batchDenied(ctx.role, validated.entity, validated.items);
        if (batchDenied) {
            refuseRole(res, ctx, actorUid, "recordMutationsBatch", batchDenied, validated.entity);
            return;
        }

        let result;
        try {
            result = await BatchMutationLogic.applyMutationsBatch(db, {
                tenantId: ctx.tenantId,
                actorUid: actorUid,
                actorRole: ctx.role,
                entity: validated.entity,
                collection: validated.collection,
                requestId: validated.requestId,
                items: validated.items,
                serverTimestamp: FieldValue.serverTimestamp()
            });
        } catch (e) {
            console.error("recordMutationsBatch write failed", e);
            send(res, 500, { ok: false, error: classifyWriteError(e) });
            return;
        }

        // review I1: applyMutationsBatch's return value used to be ignored
        // entirely here — a CAS conflict (nothing written, transaction
        // correctly refused) would still get reported to the client as
        // `200 {ok:true}`. Actually check it now.
        if (result && result.ok === false) {
            send(res, result.status || 409, { ok: false, error: "conflict", conflicts: result.conflicts });
            return;
        }

        send(res, 200, { ok: true, requestId: validated.requestId, count: validated.items.length });
    });

// ── Member provisioning (Admin SDK) ─────────────────────────────────────────
// Adds a teammate to the caller's tenant, handling all three cases the client
// cannot do itself:
//   1. brand-new account  — create the Auth user (email + password)
//   2. existing account   — look it up by email (no duplicate signUp)
//   3. invite-by-uid      — caller already has the target's uid
//
// Why server-side: Firestore rules only let a user write their OWN
// users/{uid} doc (request.auth.uid == uid), but login resolves a member's
// tenant/role from THAT doc — so an owner/admin physically cannot grant tenant
// access from the client. The Admin SDK bypasses the rules, so this function
// writes both users/{uid} (tenant context) AND tenants/{t}/members/{uid} in
// one place. The caller's identity, tenant, and role are derived server-side
// (never trusted from the body), mirroring recordMutation.

// Owner may assign admin/manager/staff; admin may assign manager/staff.
// Mirrors AuthService._canAssignRole so client and server agree.
function canAssignRole(actorRole, targetRole) {
    if (actorRole === "owner")
        return ["admin", "manager", "staff"].indexOf(targetRole) >= 0;
    if (actorRole === "admin")
        return ["manager", "staff"].indexOf(targetRole) >= 0;
    return false;
}

// Resolve an email to an existing Auth user, or create one. `password` is only
// used when creating. Returns { uid, created }.
async function findOrCreateAuthUser(email, password, displayName) {
    try {
        const existing = await admin.auth().getUserByEmail(email);
        return { uid: existing.uid, created: false };
    } catch (e) {
        if (e.code !== "auth/user-not-found") throw e;
    }
    if (!password || password.length < 6) {
        const err = new Error("password-required");
        err.code = "password-required";
        throw err;
    }
    const created = await admin.auth().createUser({
        email: email,
        password: password,
        displayName: displayName || undefined
    });
    return { uid: created.uid, created: true };
}

exports.provisionMember = functions.onRequest(
    { region: "asia-south1", cors: true },
    async (req, res) => {
        if (req.method === "OPTIONS") { send(res, 204, {}); return; }
        if (req.method !== "POST") {
            send(res, 405, { ok: false, error: "method-not-allowed" });
            return;
        }

        const authHeader = req.get("Authorization") || "";
        const match = authHeader.match(/^Bearer\s+(.+)$/i);
        if (!match) { send(res, 401, { ok: false, error: "missing-token" }); return; }

        let decoded;
        try {
            decoded = await admin.auth().verifyIdToken(match[1]);
        } catch (e) {
            send(res, 401, { ok: false, error: "invalid-token" });
            return;
        }

        const body = req.body || {};
        const db = scopedDb(body.env);
        const ctx = await deriveContextSafe(db, decoded.uid);
        if (ctx === CONTEXT_FAILED) { send(res, 500, { ok: false, error: "auth-failed" }); return; }
        if (!ctx) { send(res, 403, { ok: false, error: "no-tenant-context" }); return; }
        if (!RolePolicy.can(ctx.role, "inviteMembers")) {
            send(res, 403, { ok: false, error: "not-authorized" });
            return;
        }

        const email = String(body.email || "").trim().toLowerCase();
        const displayName = String(body.displayName || "").trim();
        const password = body.password ? String(body.password) : "";
        const targetUid = String(body.uid || "").trim();
        let role = String(body.role || "staff");
        if (["admin", "manager", "staff"].indexOf(role) < 0) role = "staff";
        // RA2c: the staff profile to stamp with the new login, in the member's own transaction.
        const staffId = String(body.staffId || "").trim();

        if (!canAssignRole(ctx.role, role)) {
            send(res, 403, { ok: false, error: "role-not-allowed" });
            return;
        }
        if (!email && !targetUid) {
            send(res, 400, { ok: false, error: "email-or-uid-required" });
            return;
        }
        if (role === "staff" && !staffId) {
            send(res, 400, { ok: false, error: "staff-profile-required" });
            return;
        }
        if (staffId && !PhotoValidation.isSafePathSegment(staffId)) {
            send(res, 400, { ok: false, error: "invalid-staff-id" });
            return;
        }

        // Resolve the target uid: explicit uid wins (invite-by-uid), else
        // find-or-create by email (add-staff). Surface the two recoverable
        // cases — duplicate email vs. missing password — with clear codes.
        let uid, created = false, resolvedEmail = email;
        try {
            if (targetUid) {
                uid = targetUid;
                const u = await admin.auth().getUser(targetUid);
                resolvedEmail = u.email || email;
            } else {
                const r = await findOrCreateAuthUser(email, password, displayName);
                uid = r.uid;
                created = r.created;
            }
        } catch (e) {
            if (e.code === "password-required") {
                send(res, 400, { ok: false, error: "password-required" });
                return;
            }
            if (e.code === "auth/user-not-found") {
                send(res, 404, { ok: false, error: "user-not-found" });
                return;
            }
            console.error("provisionMember auth resolve failed", e);
            send(res, 500, { ok: false, error: "auth-failed" });
            return;
        }

        const nowIso = new Date().toISOString();
        const userRef = db.doc("users/" + uid);
        const memberRef = db.doc(
            "tenants/" + ctx.tenantId + "/members/" + uid);

        try {
            // Tenant display name stamped into the new member/user docs. Read here, not in
            // deriveContext: provisionMember is the only endpoint that uses it. It comes from the
            // tenant doc only; the self-writable users doc never names the tenant for someone else.
            const tenantSnap = await db.doc("tenants/" + ctx.tenantId).get();
            const tenantDoc = tenantSnap.exists ? (tenantSnap.data() || {}) : {};
            const tenantName = tenantDoc.name || tenantDoc.tenantName || "";

            const verdict = await db.runTransaction(async (txn) => {
                // S2f-7: read the target's member doc FIRST and let it decide. This endpoint only
                // adds members; an existing doc is never merged into (see lib/memberProvisionLogic.js).
                // Read inside the transaction so two concurrent calls cannot both "create".
                const memberSnap = await txn.get(memberRef);
                const decision = MemberProvisionLogic.decideProvision(
                    memberSnap.exists ? (memberSnap.data() || {}) : null, role);
                if (decision.action === "refuse") return decision;

                // RA2c: judge the staff profile before any write, so a refusal leaves no member behind. It runs on "unchanged"
                // too: a retry finds the profile stamped (no write), and an existing member with a free profile is linked, as
                // Add Staff has always done. The member doc itself is still never changed.
                let stampProfile = () => {};
                if (staffId) {
                    const staffRef = db.doc("tenants/" + ctx.tenantId + "/staff/" + staffId);
                    const staffSnap = await txn.get(staffRef);
                    if (!staffSnap.exists) return { action: "staff", status: 404, error: "staff-not-found" };
                    const before = staffSnap.data() || {};
                    const after = Object.assign({}, before, { appUid: uid });
                    if (await StaffLinkRule.linkViolation([{ staffId: staffId, before: before, after: after }],
                            StaffLinkRule.holdersIn(db, txn, ctx.tenantId)) !== null)
                        return { action: "staff", status: 409, error: "staff-link-taken" };
                    if (StaffLinkRule.takesLogin(before, after)) stampProfile = () => {
                        // Same audit shape as a phone's staff write. The id cannot collide with a client's ("req-..." or "{opType}:...").
                        const entryId = "provision~" + uid + "~" + Date.now();
                        txn.set(staffRef, after, { merge: false });
                        txn.set(db.doc("tenants/" + ctx.tenantId + "/audit_log/" + entryId), {
                            entryId: entryId, tenantId: ctx.tenantId, actorUid: decoded.uid, actorRole: ctx.role,
                            action: "update", entity: "staff", entityId: staffId, before: before, after: after,
                            serverTimestamp: FieldValue.serverTimestamp(), clientTimestamp: null, requestId: entryId
                        });
                    };
                }
                if (decision.action !== "create") {   // "unchanged"
                    stampProfile();
                    return decision;
                }

                const userSnap = await txn.get(userRef);
                const existing = userSnap.exists ? (userSnap.data() || {}) : {};
                const tenants = Array.isArray(existing.tenants)
                    ? existing.tenants.slice() : [];
                if (tenants.indexOf(ctx.tenantId) < 0) tenants.push(ctx.tenantId);

                // Land the member in this tenant on next login. We set the
                // active tenant context to the inviting tenant for a brand-new
                // account; for an existing account we only add to tenants[] and
                // fill role/tenant if absent, so we never yank a user out of
                // a workspace they're already active in.
                const userDoc = {
                    uid: uid,
                    email: existing.email || resolvedEmail,
                    displayName: existing.displayName || displayName,
                    photoUrl: existing.photoUrl || "",
                    tenants: tenants,
                    tenantId: created ? ctx.tenantId : (existing.tenantId || ctx.tenantId),
                    tenantName: created ? tenantName : (existing.tenantName || tenantName),
                    role: created ? role : (existing.role || role),
                    createdAt: existing.createdAt || nowIso,
                    lastLoginAt: existing.lastLoginAt || nowIso,
                    status: "active"
                };
                txn.set(userRef, userDoc, { merge: true });

                txn.set(memberRef, {
                    uid: uid,
                    role: role,
                    email: resolvedEmail,
                    displayName: displayName,
                    tenantName: tenantName,
                    joinedAt: nowIso,
                    invitedBy: decoded.uid,
                    status: "active"
                }, { merge: true });
                stampProfile();
                return decision;
            });
            if (verdict.action === "staff") {
                send(res, verdict.status, { ok: false, error: verdict.error });
                return;
            }
            if (verdict.action === "refuse") {
                // One structured warning per refusal (who asked, about whom, why). The caller only
                // learns `member-exists`: it already knows the uid or email it sent.
                logger.warn("provisionMember refused", {
                    actor: decoded.uid, target: uid, reason: verdict.reason,
                    tenantId: String(ctx.tenantId).slice(0, 64)
                });
                send(res, 409, { ok: false, error: "member-exists" });
                return;
            }
        } catch (e) {
            console.error("provisionMember write failed", e);
            send(res, 500, { ok: false, error: classifyWriteError(e) });
            return;
        }

        send(res, 200, { ok: true, uid: uid, created: created });
    });

// ── Analysis compute (Phase 2 of the scale-reads-writes-analytics design) ──
// Runs the Revenue/Profit/Sold/Purchased aggregation server-side instead of
// requiring the full transaction ledger resident in the QML client. Reuses
// the SAME math as the client -- functions/lib/{orderMath,realisedMath,
// breakdownMath}.js are ports of qml/helper/{OrderMath,RealisedMath,
// BreakdownMath}.js, parity-tested against shared fixtures (functions/test/).
//
// Honest note on "paginated, not streaming": readAllPaged() below paginates
// the READS (Admin SDK, <=500 docs per internal page) so a huge ledger never
// hits a single-query response-size/timeout limit -- but the accumulated
// result is still one in-memory array by the time RealisedMath/BreakdownMath
// run, because those functions take a full `entries` array as their contract
// (same as the QML originals). This is a deliberate, simpler first cut: even
// fully materialized, a tenant's lifetime transaction history fits
// comfortably in a Cloud Function's memory (far more headroom than a phone),
// and the actual failure mode this fixes -- an unbounded read tripping
// Firestore's response limits -- is solved either way. A true streaming/
// incremental-reducer version of the math is a possible future refinement if
// a ledger ever grows large enough for even server-side memory to matter;
// not needed for this pass.

const ANALYSIS_PAGE_SIZE = 500;

async function readAllPaged(db, collectionPath, pageSize) {
    pageSize = pageSize || ANALYSIS_PAGE_SIZE;
    const out = [];
    const base = db.collection(collectionPath).orderBy("__name__").limit(pageSize);
    let lastDoc = null;
    for (;;) {
        const q = lastDoc ? base.startAfter(lastDoc) : base;
        const snap = await q.get();
        if (snap.empty) break;
        for (const doc of snap.docs) out.push(doc.data());
        if (snap.docs.length < pageSize) break;
        lastDoc = snap.docs[snap.docs.length - 1];
    }
    return out;
}

// Same paging as readAllPaged but hands each doc to `onDoc` and keeps none of them, so memory
// stays flat however long the collection is (the stock ledger only ever grows). Stops with a
// tagged error once `maxDocs` docs were read, so a runaway ledger answers 413 instead of
// running into the function timeout.
//
// `deadlineMs` (epoch ms, optional): checked before every page. Once passed, the scan stops with a
// tagged "scan-timeout" error. Without it a long ledger runs into the platform timeout, which kills
// the request with no JSON body and no CORS headers, so the app sees "no answer" instead of a code.
async function streamAllPaged(db, collectionPath, onDoc, maxDocs, pageSize, deadlineMs) {
    pageSize = pageSize || ANALYSIS_PAGE_SIZE;
    const base = db.collection(collectionPath).orderBy("__name__").limit(pageSize);
    let lastDoc = null;
    let seen = 0;
    for (;;) {
        if (deadlineMs !== undefined && Date.now() > deadlineMs) {
            throw Object.assign(new Error("scan-timeout"), { code: "scan-timeout" });
        }
        const q = lastDoc ? base.startAfter(lastDoc) : base;
        const snap = await q.get();
        if (snap.empty) break;
        for (const doc of snap.docs) {
            seen += 1;
            if (seen > maxDocs) throw Object.assign(new Error("too-many-docs"), { code: "too-many-docs" });
            onDoc(doc.data());
        }
        if (snap.docs.length < pageSize) break;
        lastDoc = snap.docs[snap.docs.length - 1];
    }
    return seen;
}

function buildProductCategoryMap(products) {
    const map = {};
    for (const p of products) if (p && p.productId) map[p.productId] = p.category || "";
    return map;
}

function buildSupplierNameMap(suppliers) {
    const map = {};
    for (const s of suppliers) if (s && s.supplierId) map[s.supplierId] = s.name || "";
    return map;
}

function buildOrderLookup(orders) {
    const map = {};
    for (const o of orders) if (o && o.orderId) map[o.orderId] = o;
    return function(orderId) { return map[orderId] || null; };
}

const ANALYSIS_VIEW_MODES = ["revenue", "profit", "sold", "purchased"];

exports.computeAnalysis = functions.onRequest(
    { region: "asia-south1", cors: true },
    async (req, res) => {
        if (req.method === "OPTIONS") { send(res, 204, {}); return; }
        if (req.method !== "POST") {
            send(res, 405, { ok: false, error: "method-not-allowed" });
            return;
        }

        const authHeader = req.get("Authorization") || "";
        const match = authHeader.match(/^Bearer\s+(.+)$/i);
        if (!match) { send(res, 401, { ok: false, error: "missing-token" }); return; }

        let decoded;
        try {
            decoded = await admin.auth().verifyIdToken(match[1]);
        } catch (e) {
            send(res, 401, { ok: false, error: "invalid-token" });
            return;
        }

        const body = req.body || {};
        const db = scopedDb(body.env);
        const ctx = await deriveContextSafe(db, decoded.uid);
        if (ctx === CONTEXT_FAILED) { send(res, 500, { ok: false, error: "compute-failed" }); return; }
        if (!ctx) { send(res, 403, { ok: false, error: "no-tenant-context" }); return; }

        const viewMode = String(body.viewMode || "");
        if (ANALYSIS_VIEW_MODES.indexOf(viewMode) < 0) {
            send(res, 400, { ok: false, error: "unsupported-view-mode" });
            return;
        }
        const period = Number.isInteger(body.period) ? body.period : 0;
        const dims = Array.isArray(body.dims) && body.dims.length > 0
            ? body.dims : ["category", "supplier"];
        const scope = body.scope || {};
        const periodScoped = !!body.periodScoped;

        const tenantRoot = "tenants/" + ctx.tenantId;
        const needsOrders = (viewMode === "revenue" || viewMode === "profit");

        try {
            const [entries, orders, products, suppliers] = await Promise.all([
                readAllPaged(db, tenantRoot + "/transactions"),
                needsOrders ? readAllPaged(db, tenantRoot + "/orders") : Promise.resolve([]),
                readAllPaged(db, tenantRoot + "/inventory"),
                readAllPaged(db, tenantRoot + "/suppliers")
            ]);

            const productCategoryMap = buildProductCategoryMap(products);
            const supplierNameMap = buildSupplierNameMap(suppliers);
            const categoryOf = function(pid) { return productCategoryMap.hasOwnProperty(pid) ? productCategoryMap[pid] : null; };
            const orderLookup = buildOrderLookup(orders);

            const now = new Date();
            const periodWin = BreakdownMath.periodWindow(period, now);
            const explicitWin = (scope.window && scope.window.from && scope.window.to)
                ? { from: new Date(scope.window.from), to: new Date(scope.window.to) }
                : null;
            const win = periodScoped
                ? BreakdownMath.intersect(periodWin, explicitWin)
                : explicitWin;

            const realisedScope = {
                window: win,
                channel: scope.channel || "",
                staffId: scope.staffId || "",
                category: scope.category || "",
                supplierId: scope.supplierId || ""
            };
            const lookups = { categoryOf: categoryOf, orderLookup: orderLookup };

            let totals = null;
            const byDimension = {};
            const bucketWalk = {};

            if (viewMode === "revenue" || viewMode === "profit") {
                totals = RealisedMath.totals(entries, realisedScope, lookups);
                for (const dim of dims) {
                    const field = (dim === "supplier") ? "supplierId" : dim;
                    byDimension[dim] = RealisedMath.byDimension(field, entries, realisedScope, lookups);
                }
                const metric = (viewMode === "revenue") ? "net" : "profit";
                bucketWalk[metric] = RealisedMath.bucketWalk(
                    metric, period, entries, realisedScope, now, lookups);
            } else {
                // sold / purchased -- unit metrics via BreakdownMath.
                for (const dim of dims) {
                    byDimension[dim] = BreakdownMath.breakdown({
                        metric: viewMode, dim: dim,
                        orders: orders, entries: entries, window: win,
                        channel: realisedScope.channel, staffId: realisedScope.staffId,
                        category: realisedScope.category, supplierId: realisedScope.supplierId,
                        productCategory: productCategoryMap,
                        supplierName: supplierNameMap
                    });
                }
            }

            send(res, 200, { ok: true, totals: totals, byDimension: byDimension, bucketWalk: bucketWalk });
        } catch (e) {
            console.error("computeAnalysis failed", e);
            send(res, 500, { ok: false, error: "compute-failed" });
        }
    });

// P1 S4a: the CGST Rule 56(2) stock register. Read-only. Streams the whole stock_movements
// ledger once (opening balances need every row before the period) and folds it into one row per
// product with StockRegisterMath; nothing is written. Roles owner/admin/manager only: the ledger
// carries cost values. Design: docs/superpowers/specs/2026-11-11-p1-s4a-stock-register-design.md
const REGISTER_MAX_LEDGER_ROWS = 250000;
// 1000 rows per page (computeAnalysis uses 500): the cap above is then 250 sequential reads, not 500.
const REGISTER_PAGE_SIZE = 1000;
// The function timeout is 120 s. The scan stops starting new pages after this budget so the answer
// is a clean 504 `ledger-scan-timeout` with CORS headers, with 20 s left to send it.
const REGISTER_SCAN_BUDGET_MS = 100000;
// count() is only a cheap pre-check, so it never gets to eat the scan budget: after this long it is treated
// like a failed count (logged, the stream runs and its own cap stays the backstop). Without it a hung
// count() would run into the 120 s function timeout and the client would get a platform 504 with no JSON
// body and no CORS headers (PR #195 review).
const REGISTER_COUNT_TIMEOUT_MS = 15000;

// Rejects with { code } if `promise` has not settled after `ms`. The timer is always cleared, and the
// losing promise stays handled by Promise.race, so a late rejection is never unhandled.
function withTimeout(promise, ms, code) {
    let timer;
    const limit = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error(code), { code: code })), ms);
    });
    return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

exports.computeStockRegister = functions.onRequest(
    { region: "asia-south1", cors: true, timeoutSeconds: 120 },
    async (req, res) => {
        if (req.method === "OPTIONS") { send(res, 204, {}); return; }
        if (req.method !== "POST") {
            send(res, 405, { ok: false, error: "method-not-allowed" });
            return;
        }

        const authHeader = req.get("Authorization") || "";
        const match = authHeader.match(/^Bearer\s+(.+)$/i);
        if (!match) { send(res, 401, { ok: false, error: "missing-token" }); return; }

        let decoded;
        try {
            decoded = await admin.auth().verifyIdToken(match[1]);
        } catch (e) {
            send(res, 401, { ok: false, error: "invalid-token" });
            return;
        }

        const body = req.body || {};
        // Inside a try: a transient Firestore error while resolving the membership must answer
        // 500 with CORS headers, not escape as an unhandled rejection (no JSON, no code).
        let db;
        let ctx;
        try {
            db = scopedDb(body.env);
            ctx = await deriveContext(db, decoded.uid);
        } catch (e) {
            console.error("computeStockRegister context failed", e);
            send(res, 500, { ok: false, error: "compute-failed" });
            return;
        }
        if (!ctx) { send(res, 403, { ok: false, error: "no-tenant-context" }); return; }
        if (!StockRegisterMath.canViewRegister(ctx.role)) {
            send(res, 403, { ok: false, error: "role-not-allowed" });
            return;
        }

        const win = StockRegisterMath.parseWindow(body.from, body.to);
        if (!win.ok) { send(res, 400, { ok: false, error: win.error }); return; }

        const tenantRoot = "tenants/" + ctx.tenantId;
        try {
            const acc = StockRegisterMath.createAccumulator(win);
            const readAt = Date.now();
            const deadlineMs = readAt + REGISTER_SCAN_BUDGET_MS;
            // D-R3: ask Firestore for the row COUNT first (an aggregation: about one read per 1000 index
            // entries). A ledger over the cap answers 413 before a single row is read, so every retry
            // stays cheap. A count that fails is NOT a failed request: log it and fall through to the
            // stream, whose own cap below stays the backstop (rows can arrive between the two).
            // The count is capped at REGISTER_COUNT_TIMEOUT_MS: a hung count must not eat the scan budget.
            let ledgerCount = null;
            try {
                const agg = await withTimeout(db.collection(tenantRoot + "/stock_movements").count().get(),
                    REGISTER_COUNT_TIMEOUT_MS, "count-timeout");
                ledgerCount = agg.data().count;
            } catch (countErr) {
                logger.warn("computeStockRegister count failed, scanning instead",
                    { message: countErr && countErr.message, code: countErr && countErr.code });
            }
            if (typeof ledgerCount === "number" && ledgerCount > REGISTER_MAX_LEDGER_ROWS) {
                send(res, 413, { ok: false, error: "ledger-too-large" });
                return;
            }
            // Ledger first, inventory second, both outside one transaction: a sale landing between
            // the two reads can show one product as not reconciling for this answer only
            // (`reconciles` is a cross-check, never an input to a balance). Run it again.
            const [, products] = await Promise.all([
                streamAllPaged(db, tenantRoot + "/stock_movements", acc.add, REGISTER_MAX_LEDGER_ROWS,
                    REGISTER_PAGE_SIZE, deadlineMs),
                readAllPaged(db, tenantRoot + "/inventory")
            ]);
            const register = acc.finish(products);
            send(res, 200, {
                ok: true,
                window: { fromMs: win.fromMs, toMs: win.toMs },
                readAt: readAt,
                kinds: register.kinds,
                products: register.products,
                counts: register.counts
            });
        } catch (e) {
            if (e && e.code === "too-many-docs") {
                send(res, 413, { ok: false, error: "ledger-too-large" });
                return;
            }
            if (e && e.code === "scan-timeout") {
                send(res, 504, { ok: false, error: "ledger-scan-timeout" });
                return;
            }
            console.error("computeStockRegister failed", e);
            send(res, 500, { ok: false, error: "compute-failed" });
        }
    });

// Product photos (2026-09-21). Two handlers: uploadProductPhoto writes both Storage objects then
// appends the id in one Firestore transaction; deleteProductPhoto removes the id and best-effort
// deletes the objects. Neither goes through GatewayLogic.applyMutation -- that helper replaces a
// whole working-tier doc from a client-supplied `after`, which doesn't fit an array-append/remove
// against a doc this handler itself reads. The idempotency mechanism (audit_log/{requestId}) and
// overall shape still mirror applyMutation deliberately.
// Design: docs/superpowers/specs/2026-09-21-product-photos-firebase-storage-design.md

exports.uploadProductPhoto = functions.onRequest(
    { region: "asia-south1", cors: true },
    async (req, res) => {
        if (req.method === "OPTIONS") { send(res, 204, {}); return; }
        if (req.method !== "POST") {
            send(res, 405, { ok: false, error: "method-not-allowed" });
            return;
        }

        const token = GatewayLogic.parseBearerToken(req.get("Authorization"));
        if (!token) {
            send(res, 401, { ok: false, error: "missing-token" });
            return;
        }

        let decoded;
        try {
            decoded = await admin.auth().verifyIdToken(token);
        } catch (e) {
            send(res, 401, { ok: false, error: "invalid-token" });
            return;
        }
        const actorUid = decoded.uid;

        const body = req.body || {};
        const db = scopedDb(body.env);

        const productId = String(body.productId || "");
        const photoId = String(body.photoId || "");
        const requestId = String(body.requestId || photoId || "");
        if (!productId || !photoId || !requestId || PhotoCleanup.isReservedAuditId(requestId)) {
            send(res, 400, { ok: false, error: "invalid-request" });
            return;
        }
        if (!PhotoValidation.isSafePathSegment(productId) || !PhotoValidation.isSafePathSegment(photoId)) {
            send(res, 400, { ok: false, error: "invalid-request" });
            return;
        }

        const ctx = await deriveContextSafe(db, actorUid);
        if (ctx === CONTEXT_FAILED) { send(res, 500, { ok: false, error: "write-failed" }); return; }
        if (!ctx) {
            send(res, 403, { ok: false, error: "no-tenant-context" });
            return;
        }
        const denied = photoAccessDenied(ctx);
        if (denied) {
            send(res, denied.status, { ok: false, error: denied.error });
            return;
        }

        const mainBuf = Buffer.from(String(body.imageBase64 || ""), "base64");
        const thumbBuf = Buffer.from(String(body.thumbBase64 || ""), "base64");

        const mainCheck = PhotoValidation.validateImage(mainBuf, { maxBytes: MAIN_IMAGE_MAX_BYTES });
        if (!mainCheck.ok) {
            send(res, mainCheck.code === "image-too-large" ? 413 : 400, { ok: false, error: mainCheck.code });
            return;
        }
        const thumbCheck = PhotoValidation.validateImage(thumbBuf, { maxBytes: THUMB_IMAGE_MAX_BYTES });
        if (!thumbCheck.ok) {
            send(res, thumbCheck.code === "image-too-large" ? 413 : 400, { ok: false, error: thumbCheck.code });
            return;
        }

        const tenantRoot = "tenants/" + ctx.tenantId;
        const auditRef = db.doc(tenantRoot + "/audit_log/" + requestId);
        const productRef = db.doc(tenantRoot + "/inventory/" + productId);

        // Idempotency check up front, before touching Storage at all -- a retried call with the
        // same requestId must not re-upload.
        //
        // F3 (PH3, design Q1): read the product BEFORE any Storage write, so a missing product (404)
        // or a full gallery (409) never leaves orphan objects. The transaction below stays the final
        // authority; the tiny race between this read and the Storage write is accepted (documented
        // in the design: a product deleted in that window can leave one orphan pair).
        //
        // Both reads sit inside ONE try (PR #195 review): a transient Firestore error here used to escape
        // as an unhandled rejection (no JSON body, no CORS headers), the very failure D-R4 closes for the
        // context read. Nothing is written yet, so the client may retry: write-failed, never a terminal code.
        let replayPhotoIds = null;
        let preflight = null;
        try {
            const existingAudit = await auditRef.get();
            if (existingAudit.exists) {
                const productSnap = await productRef.get();
                replayPhotoIds = productSnap.exists ? (productSnap.data().photoIds || []) : [];
            } else {
                const preflightSnap = await productRef.get();
                preflight = PhotoCleanup.evaluateUploadPreflight(
                    preflightSnap.exists ? (preflightSnap.data() || {}) : null, photoId, MAX_PHOTOS_PER_PRODUCT);
            }
        } catch (e) {
            console.error("uploadProductPhoto preflight read failed", e);
            send(res, 500, { ok: false, error: "write-failed" });
            return;
        }
        if (replayPhotoIds !== null) {
            send(res, 200, { ok: true, already: true, photoId: photoId, photoIds: replayPhotoIds });
            return;
        }
        if (!preflight.ok) {
            send(res, preflight.status, { ok: false, error: preflight.error });
            return;
        }

        const envPrefix = storageEnvPrefix(body.env);
        const mainPath = photoStoragePath(envPrefix, ctx.tenantId, productId, photoId, false);
        const thumbPath = photoStoragePath(envPrefix, ctx.tenantId, productId, photoId, true);
        const bucket = admin.storage().bucket(PHOTO_BUCKET_NAME);

        try {
            await bucket.file(mainPath).save(mainBuf, { contentType: "image/jpeg" });
            await bucket.file(thumbPath).save(thumbBuf, { contentType: "image/jpeg" });
        } catch (e) {
            console.error("uploadProductPhoto: Storage write failed", e);
            send(res, 500, { ok: false, error: "storage-write-failed" });
            return;
        }

        // Storage writes above are outside this transaction -- Storage has no transactional join
        // with Firestore. If this transaction throws after the writes above succeeded, the objects
        // are orphaned but unreferenced (no id points at missing bytes, only the reverse) --
        // accepted risk, see the design spec.
        let txnResult;
        try {
            txnResult = await db.runTransaction(async (txn) => {
                const existing = await txn.get(auditRef);
                if (existing.exists) {
                    const productSnap = await txn.get(productRef);
                    const photoIds = productSnap.exists ? (productSnap.data().photoIds || []) : [];
                    return { ok: true, already: true, photoIds: photoIds };
                }

                const productSnap = await txn.get(productRef);
                if (!productSnap.exists) return { ok: false, status: 404, error: "product-not-found" };
                const product = productSnap.data() || {};
                const photoIds = Array.isArray(product.photoIds) ? product.photoIds.slice() : [];
                if (photoIds.indexOf(photoId) === -1) {
                    if (photoIds.length >= MAX_PHOTOS_PER_PRODUCT) {
                        return { ok: false, status: 409, error: "photo-limit" };
                    }
                    photoIds.push(photoId);
                }

                txn.set(productRef, Object.assign({}, product, { photoIds: photoIds }), { merge: true });
                txn.set(auditRef, {
                    entryId: requestId, tenantId: ctx.tenantId, actorUid: actorUid, actorRole: ctx.role,
                    action: "photo-upload", entity: "product-photo", entityId: productId,
                    before: null, after: { photoId: photoId },
                    serverTimestamp: FieldValue.serverTimestamp(),
                    clientTimestamp: body.clientTimestamp || null, requestId: requestId
                });
                return { ok: true, photoIds: photoIds };
            });
        } catch (e) {
            console.error("uploadProductPhoto write failed", e);
            send(res, 500, { ok: false, error: "write-failed" });
            return;
        }

        if (txnResult && txnResult.ok === false) {
            send(res, txnResult.status || 500, { ok: false, error: txnResult.error });
            return;
        }

        send(res, 200, {
            ok: true, already: !!txnResult.already, photoId: photoId, photoIds: txnResult.photoIds
        });
    });

exports.deleteProductPhoto = functions.onRequest(
    { region: "asia-south1", cors: true },
    async (req, res) => {
        if (req.method === "OPTIONS") { send(res, 204, {}); return; }
        if (req.method !== "POST") {
            send(res, 405, { ok: false, error: "method-not-allowed" });
            return;
        }

        const token = GatewayLogic.parseBearerToken(req.get("Authorization"));
        if (!token) {
            send(res, 401, { ok: false, error: "missing-token" });
            return;
        }

        let decoded;
        try {
            decoded = await admin.auth().verifyIdToken(token);
        } catch (e) {
            send(res, 401, { ok: false, error: "invalid-token" });
            return;
        }
        const actorUid = decoded.uid;

        const body = req.body || {};
        const db = scopedDb(body.env);

        const productId = String(body.productId || "");
        const photoId = String(body.photoId || "");
        const requestId = String(body.requestId || (photoId ? "del-" + photoId : ""));
        if (!productId || !photoId || !requestId || PhotoCleanup.isReservedAuditId(requestId)) {
            send(res, 400, { ok: false, error: "invalid-request" });
            return;
        }
        if (!PhotoValidation.isSafePathSegment(productId) || !PhotoValidation.isSafePathSegment(photoId)) {
            send(res, 400, { ok: false, error: "invalid-request" });
            return;
        }

        const ctx = await deriveContextSafe(db, actorUid);
        if (ctx === CONTEXT_FAILED) { send(res, 500, { ok: false, error: "write-failed" }); return; }
        if (!ctx) {
            send(res, 403, { ok: false, error: "no-tenant-context" });
            return;
        }
        const denied = photoAccessDenied(ctx);
        if (denied) {
            send(res, denied.status, { ok: false, error: denied.error });
            return;
        }

        const tenantRoot = "tenants/" + ctx.tenantId;
        const auditRef = db.doc(tenantRoot + "/audit_log/" + requestId);
        const productRef = db.doc(tenantRoot + "/inventory/" + productId);

        // Deliberately tolerant of a missing product doc, unlike uploadProductPhoto's 404 --
        // the product-delete cascade (InventoryStore.deleteProduct) may call this either before
        // or after the product's own delete mutation has landed, and Storage cleanup should
        // proceed either way. Removing an id that's already absent from the array is a no-op,
        // not an error, for the same "best-effort" reason.
        let txnResult;
        try {
            txnResult = await db.runTransaction(async (txn) => {
                const existing = await txn.get(auditRef);
                if (existing.exists) return { ok: true, already: true };

                const productSnap = await txn.get(productRef);
                let photoIds = null;
                if (productSnap.exists) {
                    const product = productSnap.data() || {};
                    photoIds = (Array.isArray(product.photoIds) ? product.photoIds : [])
                        .filter((id) => id !== photoId);
                    txn.set(productRef, Object.assign({}, product, { photoIds: photoIds }), { merge: true });
                }
                txn.set(auditRef, {
                    entryId: requestId, tenantId: ctx.tenantId, actorUid: actorUid, actorRole: ctx.role,
                    action: "photo-delete", entity: "product-photo", entityId: productId,
                    before: { photoId: photoId }, after: null,
                    serverTimestamp: FieldValue.serverTimestamp(),
                    clientTimestamp: body.clientTimestamp || null, requestId: requestId
                });
                return { ok: true, photoIds: photoIds };
            });
        } catch (e) {
            console.error("deleteProductPhoto write failed", e);
            send(res, 500, { ok: false, error: "write-failed" });
            return;
        }

        // Best-effort Storage cleanup -- errors are logged and swallowed. A leftover unreferenced
        // object is a storage-cost issue, not a correctness one (design spec). Skipped entirely on
        // an idempotent replay (txnResult.already) -- the first call already deleted these objects;
        // deleting again is harmless to Storage itself but pointless work, and more importantly
        // was firing on EVERY replay call with no bound, which a retried outbox item could do
        // indefinitely (caught by the "idempotent retry ... no re-delete on replay" test below).
        if (!txnResult.already) {
            const envPrefix = storageEnvPrefix(body.env);
            const mainPath = photoStoragePath(envPrefix, ctx.tenantId, productId, photoId, false);
            const thumbPath = photoStoragePath(envPrefix, ctx.tenantId, productId, photoId, true);
            const bucket = admin.storage().bucket(PHOTO_BUCKET_NAME);
            try { await bucket.file(mainPath).delete(); } catch (e) { console.error("deleteProductPhoto: main object delete failed", e); }
            try { await bucket.file(thumbPath).delete(); } catch (e) { console.error("deleteProductPhoto: thumb object delete failed", e); }
        }

        send(res, 200, { ok: true, already: !!txnResult.already, photoIds: txnResult.photoIds });
    });

// PH3b (design v2, S-B): scheduled drain of `pending_cleanup` markers whose handler sweep failed or
// crashed. All decisions (due time, backoff, park at PARK_AT, budget, alert logs) live in
// PhotoCleanup.runCleanupSweep (pure, unit-tested); this only binds it to the three databases, the
// collection-group read, the shared sweep and the logger. No index: the collection-group read has
// no filter and no orderBy (design Q-K), the due time is computed in code.
const CLEANUP_ENVS = ["dev", "test", "prd"].map((name) => ({ name: name, envPrefix: storageEnvPrefix(name) }));

// One env's whole marker collection group, paged (R1). `env` is {name, envPrefix}. Cursor = the
// previous page's last snapshot; NO orderBy, so Firestore's default document-path order applies.
async function listPendingMarkers(env) {
    const db = scopedDb(env.name);
    const read = await PhotoCleanup.readAllMarkers(async (cursor) => {
        let q = db.collectionGroup("pending_cleanup").limit(PhotoCleanup.PAGE_SIZE);
        if (cursor) q = q.startAfter(cursor);
        return (await q.get()).docs;
    });
    return {
        backlog: read.backlog,
        entries: read.docs.map((d) => {
            const data = d.data();
            return { path: d.ref.path, data: data, createdAtMs: PhotoCleanup.timestampToMs(data.createdAt) };
        })
    };
}

// Parks a marker (kept, never deleted by code). The path came from a snapshot's ref, so it is a
// real document path even for a malformed marker. Un-park runbook: AGENTS.md.
async function parkPendingMarker(env, path, reason) {
    await scopedDb(env.name).doc(path).update({
        parked: true,
        parkedAtMs: Date.now(),
        lastError: String(reason).slice(0, PhotoCleanup.MAX_LAST_ERROR_CHARS)
    });
}

// Structured log; `message` becomes jsonPayload.message, the field the PH3B_ALERT log filter matches.
function cleanupLog(severity, obj) {
    logger.write(Object.assign({ severity: severity }, obj));
}

exports.cleanupPendingMarkers = onSchedule(
    { schedule: "every 10 minutes", region: "asia-south1", timeoutSeconds: 300, maxInstances: 1, retryCount: 0 },
    async () => {
        const out = await PhotoCleanup.runCleanupSweep({
            envs: CLEANUP_ENVS,
            listMarkers: listPendingMarkers,
            sweep: (env, tenantId, marker) => sweepProductCleanup(scopedDb(env.name), tenantId, marker),
            park: parkPendingMarker,
            now: () => Date.now(),
            log: cleanupLog
        });
        // Per-marker failures never throw (design Q-G): they are in the logs and the retry is the
        // next run. Only an env-level failure (cannot read a database) fails the run, so Cloud
        // Scheduler / Logging show it, after every other env has been processed.
        if (out.envFailures > 0) {
            throw new Error("PH3b cleanup: " + out.envFailures + " env(s) failed, see PH3B_ALERT logs");
        }
    }
);
