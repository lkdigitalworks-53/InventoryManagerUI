"use strict";

// Real-Firestore check of the recordOperation endpoint, against the Firebase
// Local Emulator Suite (firestore + auth + functions). The unit tests in
// functions/test/ run the transaction logic against an in-memory double; this
// file is the one place the SAME logic meets Firestore's real transaction
// semantics (reads before writes, retry on contention, document id rules).
//
// Run inside the same `firebase emulators:exec` as the QML E2E tests, AFTER
// test/e2e/seed.js has written .fixture.json (see .github/workflows/checks.yml):
//   firebase emulators:exec --only firestore,auth,functions \
//     "node test/e2e/seed.js && node --test test/e2e/recordOperation.e2e.test.js"
//
// Uses its own ids (prefix "opE2E") and deletes what it creates, so it cannot
// disturb the QML E2E suites that share the seeded tenant.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");

const PROJECT_ID = "inventorymanager-48392";   // must match seed.js and FirebaseService.qml
const FUNCTIONS_BASE = "http://127.0.0.1:5001/" + PROJECT_ID + "/asia-south1";

if (!process.env.FIRESTORE_EMULATOR_HOST) {
    console.error("recordOperation.e2e: FIRESTORE_EMULATOR_HOST is not set -- refusing to run " +
                  "against what might be real Firestore.");
    process.exit(1);
}

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, ".fixture.json"), "utf8"));
const T = "tenants/" + fixture.tenantId + "/";
const app = initializeApp({ projectId: PROJECT_ID });
const db = getFirestore(app);   // "(default)", like seed.js

const createdPaths = new Set();

async function seed(relPath, data) {
    await db.doc(T + relPath).set(data);
    createdPaths.add(T + relPath);
}

async function read(relPath) {
    const snap = await db.doc(T + relPath).get();
    return snap.exists ? snap.data() : null;
}

// One POST. Retries only on a network-level failure (the first call to a
// function in the emulator can be slow while it loads); retrying is safe here
// because the endpoint is idempotent per requestId, which is what is under test.
async function post(body, token, endpoint) {
    let lastError;
    for (let attempt = 0; attempt < 4; attempt++) {
        try {
            const res = await fetch(FUNCTIONS_BASE + (endpoint || "/recordOperation"), {
                method: "POST",
                headers: { "Content-Type": "application/json", "Authorization": "Bearer " + (token || fixture.idToken) },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(60000)
            });
            let json = null;
            try { json = await res.json(); } catch (e) { json = null; }
            return { status: res.status, body: json };
        } catch (e) {
            lastError = e;
            await new Promise((resolve) => setTimeout(resolve, 2000));
        }
    }
    throw lastError;
}

// What the outbox does on a 5xx: send the same request again. Firestore can abort a
// transaction that loses too many contention retries, which surfaces as a 500; the
// stable request id is exactly what makes resending that safe.
async function postWithRetryOn5xx(body, token) {
    let r = await post(body, token);
    for (let i = 0; i < 3 && r.status >= 500; i++) r = await post(body, token);
    return r;
}

function op(requestId, ops) {
    return { requestId: requestId, opType: "completeOrder", clientTimestamp: "2026-09-21T10:00:00.000Z", ops: ops };
}

const batchDelta = (id, n, floors) => ({ kind: "delta", entity: "stock_batch", entityId: id,
    deltas: { qtyRemaining: n }, floors: floors === undefined ? { qtyRemaining: 0 } : floors, clamps: {} });
const stockDelta = (id, n, floors, clamps) => ({ kind: "delta", entity: "inventory", entityId: id,
    deltas: { stock: n }, floors: floors === undefined ? { stock: 0 } : floors, clamps: clamps || {} });

test.after(async () => {
    for (const p of createdPaths) await db.doc(p).delete();
    const audits = await db.collection(T + "audit_log").listDocuments();
    for (const ref of audits) {
        if (ref.id.startsWith("completeOrder:opE2E") || ref.id.startsWith("staffLink:opE2E") || ref.id.startsWith("opE2E-sl") || ref.id.startsWith("provision~") || ref.id.startsWith("completeOrder:authE2E") || ref.id.startsWith("bcE2E-") || ref.id.startsWith("cascade~bcE2E-") || ref.id.startsWith("authE2E-") || ref.id.startsWith("removeStock:opE2E")) await ref.delete();
    }
    for (const ref of await db.collection(T + "stock_batches").listDocuments()) if (ref.id.startsWith("bcE2E-")) await ref.delete();
    for (const ref of await db.collection(T + "pending_cleanup").listDocuments()) if (ref.id.startsWith("bcE2E-")) await ref.delete();
    for (const ref of await db.collection(T + "orders").listDocuments()) if (ref.id.startsWith("authE2E-")) await ref.delete();
});

test("warm-up: an empty body is a clean 400, not a hang or a 500", async () => {
    const r = await post({});
    assert.equal(r.status, 400);
    assert.equal(r.body.error, "missing-fields");
});

test("an unsafe request id is a clean 400 (it would otherwise be a nested Firestore path)", async () => {
    const r = await post(op("completeOrder:opE2E/evil", [stockDelta("opE2E-none", -1)]));
    assert.equal(r.status, 400);
    assert.equal(r.body.error, "invalid-request-id");
});

test("a request without a token is a 401", async () => {
    const res = await fetch(FUNCTIONS_BASE + "/recordOperation", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(res.status, 401);
});

test("one operation applies every doc atomically, with a marker and one audit entry per op", async () => {
    await seed("inventory/opE2E-p1", { productId: "opE2E-p1", stock: 5, name: "Op E2E" });
    await seed("stock_batches/opE2E-b1", { batchId: "opE2E-b1", productId: "opE2E-p1", qtyRemaining: 5, unitCost: 2 });
    await seed("orders/opE2E-o1", { orderId: "opE2E-o1", status: "pending" });
    createdPaths.add(T + "transactions/opE2E-tx1");

    const r = await post(op("completeOrder:opE2E-1:1", [
        batchDelta("opE2E-b1", -2),
        stockDelta("opE2E-p1", -2),
        { kind: "mutation", entity: "order", entityId: "opE2E-o1", action: "update",
          before: { orderId: "opE2E-o1", status: "pending" }, after: { orderId: "opE2E-o1", status: "completed" } },
        { kind: "mutation", entity: "transaction", entityId: "opE2E-tx1", action: "create",
          before: null, after: { txId: "opE2E-tx1", kind: "sale" } }
    ]));

    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true);
    assert.equal(r.body.idempotentReplay, false);
    assert.equal(r.body.results.length, 4);
    assert.deepEqual(r.body.results[0].after, { qtyRemaining: 3 });
    assert.deepEqual(r.body.results[1].after, { stock: 3 });

    assert.equal((await read("stock_batches/opE2E-b1")).qtyRemaining, 3);
    assert.equal((await read("inventory/opE2E-p1")).stock, 3);
    assert.equal((await read("orders/opE2E-o1")).status, "completed");
    assert.equal((await read("transactions/opE2E-tx1")).kind, "sale");

    const marker = await read("audit_log/completeOrder:opE2E-1:1");
    assert.equal(marker.action, "operation");
    assert.equal(marker.opCount, 4);
    assert.equal(marker.results.length, 4);
    const perOp = await read("audit_log/completeOrder:opE2E-1:1~1");
    assert.equal(perOp.action, "delta");
    assert.equal(perOp.operationId, "completeOrder:opE2E-1:1");
    assert.equal(perOp.opIndex, 1);
    assert.deepEqual(perOp.before, { stock: 5 });
    assert.deepEqual(perOp.after, { stock: 3 });
});

test("the same request id again is a replay: same results, nothing applied twice", async () => {
    const r = await post(op("completeOrder:opE2E-1:1", [batchDelta("opE2E-b1", -2), stockDelta("opE2E-p1", -2)]));
    assert.equal(r.status, 200);
    assert.equal(r.body.idempotentReplay, true);
    assert.equal(r.body.results.length, 4, "the FIRST operation's results, not this (different) payload's");
    assert.equal((await read("inventory/opE2E-p1")).stock, 3);
    assert.equal((await read("stock_batches/opE2E-b1")).qtyRemaining, 3);
});

test("a floor violation rejects the WHOLE operation: nothing written, no marker", async () => {
    const r = await post(op("completeOrder:opE2E-2:1", [
        batchDelta("opE2E-b1", -1),          // fine on its own
        stockDelta("opE2E-p1", -99)          // below the floor
    ]));
    assert.equal(r.status, 409);
    assert.equal(r.body.error, "insufficient-quantity");
    assert.equal(r.body.opIndex, 1);
    assert.equal(r.body.field, "stock");
    assert.equal(r.body.current, 3);

    assert.equal((await read("stock_batches/opE2E-b1")).qtyRemaining, 3, "the valid first op must NOT have applied");
    assert.equal(await read("audit_log/completeOrder:opE2E-2:1"), null, "a rejection leaves no marker");
    assert.equal(await read("audit_log/completeOrder:opE2E-2:1~0"), null);
});

test("the rejected request id can be re-planned and resent (here: clamp instead of floor)", async () => {
    const r = await post(op("completeOrder:opE2E-2:1", [
        batchDelta("opE2E-b1", -1),
        stockDelta("opE2E-p1", -99, {}, { stock: 0 })
    ]));
    assert.equal(r.status, 200);
    assert.equal(r.body.idempotentReplay, false);
    assert.equal((await read("inventory/opE2E-p1")).stock, 0);
    assert.equal((await read("stock_batches/opE2E-b1")).qtyRemaining, 2);
});

test("a stale order `before` is a CAS conflict carrying the server's doc, nothing written", async () => {
    const r = await post(op("completeOrder:opE2E-3:1", [
        batchDelta("opE2E-b1", -1),
        { kind: "mutation", entity: "order", entityId: "opE2E-o1", action: "update",
          before: { orderId: "opE2E-o1", status: "pending" }, after: { orderId: "opE2E-o1", status: "completed" } }
    ]));
    assert.equal(r.status, 409);
    assert.equal(r.body.conflict, true);
    assert.equal(r.body.opIndex, 1);
    assert.equal(r.body.current.status, "completed");
    assert.equal((await read("stock_batches/opE2E-b1")).qtyRemaining, 2, "the first op must NOT have applied");
});

test("a delta on a doc that does not exist is a 404 naming the op", async () => {
    const r = await post(op("completeOrder:opE2E-4:1", [stockDelta("opE2E-ghost", -1)]));
    assert.equal(r.status, 404);
    assert.equal(r.body.error, "not-found");
    assert.equal(r.body.opIndex, 0);
});

test("two devices completing at the same moment: Firestore serialises them, exactly one wins", async () => {
    await seed("inventory/opE2E-q1", { productId: "opE2E-q1", stock: 3, name: "Contended" });
    await seed("stock_batches/opE2E-bq1", { batchId: "opE2E-bq1", productId: "opE2E-q1", qtyRemaining: 3, unitCost: 1 });

    const both = await Promise.all([
        postWithRetryOn5xx(op("completeOrder:opE2E-c1:1", [batchDelta("opE2E-bq1", -2), stockDelta("opE2E-q1", -2)])),
        postWithRetryOn5xx(op("completeOrder:opE2E-c2:1", [batchDelta("opE2E-bq1", -2), stockDelta("opE2E-q1", -2)]), fixture.adminIdToken)   // RA2b-1: the second device is an admin; a staff completion must carry its own order
    ]);

    const statuses = both.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 409], "one applied, one rejected on the floor: " + JSON.stringify(both.map((r) => r.body)));
    assert.equal((await read("inventory/opE2E-q1")).stock, 1, "applied exactly once");
    assert.equal((await read("stock_batches/opE2E-bq1")).qtyRemaining, 1, "applied exactly once");
    const markers = [await read("audit_log/completeOrder:opE2E-c1:1"), await read("audit_log/completeOrder:opE2E-c2:1")];
    assert.equal(markers.filter((m) => m !== null).length, 1, "exactly one marker");
});

test("many concurrent retries of ONE request id apply it exactly once (the C-3 double-apply, at the server)", async () => {
    await seed("inventory/opE2E-r1", { productId: "opE2E-r1", stock: 10, name: "Retried" });
    await seed("stock_batches/opE2E-br1", { batchId: "opE2E-br1", productId: "opE2E-r1", qtyRemaining: 10, unitCost: 1 });

    const body = op("completeOrder:opE2E-r1:1", [batchDelta("opE2E-br1", -1), stockDelta("opE2E-r1", -1)]);
    const results = await Promise.all([1, 2, 3, 4].map(() => postWithRetryOn5xx(body)));

    for (const r of results) assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(results.filter((r) => r.body.idempotentReplay === false).length, 1, "exactly one real application");
    assert.equal((await read("inventory/opE2E-r1")).stock, 9, "stock dropped once, not six times");
    assert.equal((await read("stock_batches/opE2E-br1")).qtyRemaining, 9);
});


// ---- BC1: product delete cascades to its stock batches on the server (recordMutation) -----------
// Design: docs/superpowers/specs/2026-10-04-product-delete-batch-cascade-design.md (Q-BC-1 d, Q-BC-8, Q-BC-9).
// Own ids ("bcE2E-"); no env in the body => "(default)" database and "prd" Storage prefix, the same
// pair these tests read and write. The photo half of the cascade is covered by tst_ProductPhotosE2E.
// Not coverable over HTTP: id-reuse and failing-sweep recovery (no way to run a sweep without a
// delete, no failure injection); those are unit cases BC-H10..BC-H13 / BC-U05..BC-U07 until PH3b.
const delBody = (productId, before, requestId) => ({
    entity: "inventory", entityId: productId, action: "delete", requestId: requestId,
    before: before, after: null, clientTimestamp: "2026-10-05T10:00:00.000Z"
});
const mutate = (body, token) => post(body, token, "/recordMutation");

async function seedProductWithBatches(productId, n) {
    const product = { productId: productId, name: "BC " + productId, stock: 7 };
    await seed("inventory/" + productId, product);
    const batches = [];
    for (let i = 0; i < n; i++) {
        const b = { batchId: productId + "-b" + i, productId: productId, qtyRemaining: i, unitCost: 2 };
        batches.push(b);
        await seed("stock_batches/" + b.batchId, b);
    }
    return { product: product, batches: batches };
}

async function batchesOf(productId) {
    const snap = await db.collection(T + "stock_batches").where("productId", "==", productId).get();
    return snap.docs.map((d) => d.id).sort();
}

async function cascadeAudits(productId) {
    const refs = await db.collection(T + "audit_log").listDocuments();
    return refs.map((r) => r.id).filter((id) => id.startsWith("cascade~" + productId + "~")).sort();
}

test("BC E1: owner deletes a product with 3 batches -> product, batches and marker gone; one audit per batch with actor + back-link", async () => {
    const { product, batches } = await seedProductWithBatches("bcE2E-p1", 3);
    await seed("stock_batches/bcE2E-other-b", { batchId: "bcE2E-other-b", productId: "bcE2E-p1x", qtyRemaining: 1 });

    const r = await mutate(delBody("bcE2E-p1", product, "bcE2E-del-1"));
    assert.equal(r.status, 200, JSON.stringify(r.body));

    assert.equal(await read("inventory/bcE2E-p1"), null);
    assert.deepEqual(await batchesOf("bcE2E-p1"), []);
    assert.notEqual(await read("stock_batches/bcE2E-other-b"), null, "another product's batch untouched");
    assert.equal(await read("pending_cleanup/bcE2E-p1"), null, "marker removed after a clean sweep");
    assert.deepEqual(await cascadeAudits("bcE2E-p1"), batches.map((b) => "cascade~bcE2E-p1~" + b.batchId));
    const a = await read("audit_log/cascade~bcE2E-p1~bcE2E-p1-b1");
    assert.equal(a.actorUid, "e2e-owner");
    assert.equal(a.action, "delete");
    assert.equal(a.entity, "stock_batch");
    assert.equal(a.cascadeOf, "bcE2E-del-1");
    assert.deepEqual(a.before, batches[1]);
    assert.notEqual(await read("audit_log/bcE2E-del-1"), null, "the product delete's own audit entry exists");
});

test("BC E2: stale delete (409) keeps the product AND every batch; no marker, no cascade audit", async () => {
    const { product } = await seedProductWithBatches("bcE2E-p2", 3);
    const stale = Object.assign({}, product, { stock: 6 }); // server has stock 7

    const r = await mutate(delBody("bcE2E-p2", stale, "bcE2E-del-2"));
    assert.equal(r.status, 409);
    assert.equal(r.body.conflict, true);

    assert.deepEqual(await read("inventory/bcE2E-p2"), product);
    assert.deepEqual(await batchesOf("bcE2E-p2"), ["bcE2E-p2-b0", "bcE2E-p2-b1", "bcE2E-p2-b2"]);
    assert.equal(await read("pending_cleanup/bcE2E-p2"), null);
    assert.deepEqual(await cascadeAudits("bcE2E-p2"), []);
});

test("BC E4: 250 batches -> all removed across 100-doc chunks, 250 audit entries", async () => {
    const productId = "bcE2E-p4";
    const product = { productId: productId, name: "BC big", stock: 1 };
    await seed("inventory/" + productId, product);
    for (let start = 0; start < 250; start += 100) {
        const wb = db.batch();
        for (let i = start; i < Math.min(start + 100, 250); i++) {
            wb.set(db.doc(T + "stock_batches/bcE2E-p4-b" + i), { batchId: "bcE2E-p4-b" + i, productId: productId, qtyRemaining: 0 });
        }
        await wb.commit();
    }
    const r = await mutate(delBody(productId, product, "bcE2E-del-4"));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(await batchesOf(productId), []);
    assert.equal((await cascadeAudits(productId)).length, 250);
});

test("BC E6: old client sends its per-batch deletes AFTER the sweep -> each is a 409 with current null, nothing written, one audit per batch", async () => {
    const { product, batches } = await seedProductWithBatches("bcE2E-p6", 2);
    assert.equal((await mutate(delBody("bcE2E-p6", product, "bcE2E-del-6"))).status, 200);

    for (const b of batches) {
        const r = await mutate({
            entity: "stock_batch", entityId: b.batchId, action: "delete", requestId: "bcE2E-old-" + b.batchId,
            before: b, after: null, clientTimestamp: "2026-10-05T10:00:00.000Z"
        });
        assert.equal(r.status, 409, JSON.stringify(r.body));
        assert.equal(r.body.conflict, true);
        assert.equal(r.body.current, null);
        assert.equal(await read("audit_log/bcE2E-old-" + b.batchId), null, "a 409 writes no audit entry");
    }
    assert.equal((await cascadeAudits("bcE2E-p6")).length, 2);
    assert.deepEqual(await batchesOf("bcE2E-p6"), []);
});

test("BC replay: the same delete request sent twice -> 200 both times, no second sweep, no duplicate audit (Q-BC-9 = no)", async () => {
    const { product } = await seedProductWithBatches("bcE2E-p7", 2);
    const body = delBody("bcE2E-p7", product, "bcE2E-del-7");
    assert.equal((await mutate(body)).status, 200);
    // a batch another device created after the sweep (the documented late-restock orphan family)
    await seed("stock_batches/bcE2E-p7-late", { batchId: "bcE2E-p7-late", productId: "bcE2E-p7", qtyRemaining: 3 });
    assert.equal((await mutate(body)).status, 200);
    assert.deepEqual(await batchesOf("bcE2E-p7"), ["bcE2E-p7-late"], "replay returns early: it does NOT sweep (PH3b is the retry path)");
    assert.equal((await cascadeAudits("bcE2E-p7")).length, 2);
});

// KNOWN-ISSUES 42: owner/admin-only writes are one rule on EVERY endpoint. A staff token used to be accepted on recordOperation and
// recordMutationsBatch for a staff delete (only recordMutation refused it). CI-only: written against the emulator, not run in the sandbox.
test("owner-only writes: a staff token cannot delete a staff record through recordOperation or recordMutationsBatch (403, record intact, no marker); the owner still can", async () => {
    const rec = { staffId: "opE2E-stf1", name: "E2E Staff" };
    await seed("staff/opE2E-stf1", rec);
    const staffDelete = (requestId) => op(requestId, [{ kind: "mutation", entity: "staff", entityId: "opE2E-stf1", action: "delete", before: rec, after: null }]);
    try {
        const viaOp = await post(staffDelete("completeOrder:opE2E-own1:1"), fixture.secondIdToken);
        assert.equal(viaOp.status, 403, JSON.stringify(viaOp.body));
        assert.equal(viaOp.body.error, "role-not-allowed");
        assert.deepEqual(await read("staff/opE2E-stf1"), rec, "the staff record is intact");
        assert.equal(await read("audit_log/completeOrder:opE2E-own1:1"), null, "no marker");

        const viaBatch = await post({ entity: "staff", requestId: "opE2E-own-b1", items: [{ entityId: "opE2E-stf1", action: "delete", before: rec, after: null }] },
                                    fixture.secondIdToken, "/recordMutationsBatch");
        assert.equal(viaBatch.status, 403, JSON.stringify(viaBatch.body));
        assert.equal(viaBatch.body.error, "role-not-allowed");
        assert.deepEqual(await read("staff/opE2E-stf1"), rec, "still intact after the batch attempt");

        const owner = await post(staffDelete("completeOrder:opE2E-own2:1"));
        assert.equal(owner.status, 200, JSON.stringify(owner.body));
        assert.equal(await read("staff/opE2E-stf1"), null, "the owner may delete it");
    } finally {
        await db.doc(T + "staff/opE2E-stf1").delete();
        await db.doc(T + "audit_log/completeOrder:opE2E-own2:1").delete();
        await db.doc(T + "audit_log/completeOrder:opE2E-own2:1~0").delete();
    }
});

test("BC role gate: a staff token cannot delete a product (403), batches and product intact; nor a stock_batch outside a sale (256), an admin may", async () => {
    const { product, batches } = await seedProductWithBatches("bcE2E-p8", 2);

    const denied = await mutate(delBody("bcE2E-p8", product, "bcE2E-del-8"), fixture.secondIdToken);
    assert.equal(denied.status, 403);
    assert.equal(denied.body.error, "role-not-allowed");
    assert.deepEqual(await read("inventory/bcE2E-p8"), product);
    assert.equal((await batchesOf("bcE2E-p8")).length, 2);
    assert.equal(await read("pending_cleanup/bcE2E-p8"), null);
    assert.equal(await read("audit_log/bcE2E-del-8"), null);

    const dropBatch = (requestId) => ({
        entity: "stock_batch", entityId: batches[0].batchId, action: "delete", requestId: requestId,
        before: batches[0], after: null, clientTimestamp: "2026-10-05T10:00:00.000Z"
    });
    const staffBatch = await mutate(dropBatch("bcE2E-sb-8s"), fixture.secondIdToken);
    assert.equal(staffBatch.status, 403, JSON.stringify(staffBatch.body));
    assert.equal((await batchesOf("bcE2E-p8")).length, 2);
    const allowed = await mutate(dropBatch("bcE2E-sb-8"), fixture.adminIdToken);
    assert.equal(allowed.status, 200, JSON.stringify(allowed.body));
    assert.deepEqual(await batchesOf("bcE2E-p8"), ["bcE2E-p8-b1"]);
});

// ---- S2f-1: the gateway trusts the member doc, never users/{uid} (real Firestore reads) ----
// The seeded second user (staff) has a users doc pointing at the tenant AND a member doc. Each
// test breaks the member doc, calls the gateway with that user's real token, then restores it.
// The users doc is left alone on purpose: it is the client-writable pointer the old code trusted.
const MEMBER_REL = (uid) => "members/" + uid;

async function withMemberDoc(change, fn) {
    const ref = db.doc(T + MEMBER_REL(fixture.secondUid));
    const original = (await ref.get()).data();
    assert.ok(original && original.role === "staff", "seed.js must have created the staff member doc");
    try {
        await change(ref, original);
        return await fn();
    } finally {
        await ref.set(original); // always restore: the QML suites and later files share this user
    }
}

const authBody = (id) => ({
    entity: "order", entityId: "authE2E-" + id, action: "update", requestId: "authE2E-" + id,
    before: { notes: "" }, after: { notes: "x" }, clientTimestamp: "2026-10-24T10:00:00.000Z"
});

test("S2f-1 member doc deleted but users doc survives (a removed member) -> 403 no-tenant-context, no audit row", async () => {
    await withMemberDoc((ref) => ref.delete(), async () => {
        const res = await mutate(authBody("removed"), fixture.secondIdToken);
        assert.equal(res.status, 403, JSON.stringify(res.body));
        assert.equal(res.body.error, "no-tenant-context");
        assert.equal(await read("audit_log/authE2E-removed"), null);
    });
});

test("S2f-1 suspended member -> 403 on recordMutation, acquireLock and recordOperation; no audit row, no lock doc", async () => {
    await withMemberDoc((ref, original) => ref.set(Object.assign({}, original, { status: "suspended" })), async () => {
        const m = await mutate(authBody("susp"), fixture.secondIdToken);
        assert.equal(m.status, 403, JSON.stringify(m.body));
        assert.equal(m.body.error, "no-tenant-context");
        const l = await post({ entity: "order", entityId: "authE2E-susp", requestId: "authE2E-lock" }, fixture.secondIdToken, "/acquireLock");
        assert.equal(l.status, 403, JSON.stringify(l.body));
        assert.equal(l.body.error, "no-tenant-context");
        const o = await post({ requestId: "completeOrder:authE2E-op:1", opType: "completeOrder", clientTimestamp: 1, ops: [stockDelta("authE2E-p", -1)] }, fixture.secondIdToken);
        assert.equal(o.status, 403, JSON.stringify(o.body));
        assert.equal(await read("audit_log/authE2E-susp"), null);
        assert.equal(await read("audit_log/completeOrder:authE2E-op:1"), null);
    });
});

test("S2f-1 control: the same staff user with a restored member doc is no longer refused as a non-member", async () => {
    const res = await mutate(authBody("control"), fixture.secondIdToken);
    assert.notEqual(res.body && res.body.error, "no-tenant-context", JSON.stringify(res.body));
    assert.notEqual(res.status, 401);
});

// ---- S2f-7: provisionMember only ADDS members (real Firestore transaction, real Auth emulator) ----
// The Admin SDK skips firestore.rules, so this endpoint is the one place a role or status could be
// changed without the hierarchy (D-1) seeing it. The seeded owner calls; the target is the seeded
// staff user or the owner themselves. Every refusal must leave the member doc byte-for-byte as it was.
const provision = (body, token) => post(body, token, "/provisionMember");

test("S2f-7 owner re-provisions the seeded staff member as manager -> 409 member-exists, role stays staff", async () => {
    const before = await read(MEMBER_REL(fixture.secondUid));
    const res = await provision({ uid: fixture.secondUid, role: "manager" });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.error, "member-exists");
    assert.deepEqual(await read(MEMBER_REL(fixture.secondUid)), before);
});

test("S2f-7 the owner naming their own uid cannot re-role themselves -> 409, owner doc untouched", async () => {
    const before = await read(MEMBER_REL(fixture.uid));
    const res = await provision({ uid: fixture.uid, role: "admin" });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.deepEqual(await read(MEMBER_REL(fixture.uid)), before);
    assert.equal(before.role, "owner");
});

test("S2f-7 a SUSPENDED member is not re-activated by an invite -> 409, status stays suspended", async () => {
    await withMemberDoc((ref, original) => ref.set(Object.assign({}, original, { status: "suspended" })), async () => {
        // RA2c: staff needs a profile. The member refusal comes first, so the profile is never looked at.
        const res = await provision({ uid: fixture.secondUid, role: "staff", staffId: "opE2E-none" });
        assert.equal(res.status, 409, JSON.stringify(res.body));
        assert.equal((await read(MEMBER_REL(fixture.secondUid))).status, "suspended");
    });
});

test("S2f-7 a brand-new Auth account is added; an exact repeat answers 200 and keeps joinedAt and invitedBy", async () => {
    const email = "prov-e2e-" + Date.now() + "@example.com";
    const auth = getAuth(app);
    let uid = null;
    await seed("staff/opE2E-prov", { staffId: "opE2E-prov", name: "Prov E2E" });
    const invite = { email: email, password: "s3cret-pass", displayName: "Prov E2E", role: "staff", staffId: "opE2E-prov" };
    try {
        const first = await provision(invite);
        assert.equal(first.status, 200, JSON.stringify(first.body));
        assert.equal(first.body.created, true);
        uid = first.body.uid;
        createdPaths.add(T + MEMBER_REL(uid));
        createdPaths.add("users/" + uid);
        const stored = await read(MEMBER_REL(uid));
        assert.equal(stored.role, "staff");
        assert.equal(stored.status, "active");
        assert.equal(stored.invitedBy, fixture.uid);
        assert.equal((await read("staff/opE2E-prov")).appUid, uid, "RA2c: stamped in the member's own transaction");

        const again = await provision(invite);
        assert.equal(again.status, 200, JSON.stringify(again.body));
        assert.equal(again.body.created, false);
        assert.deepEqual(await read(MEMBER_REL(uid)), stored, "the repeat must not rewrite the member doc");
    } finally {
        if (uid) await auth.deleteUser(uid).catch(() => {});
    }
});

test("S2f-7 two identical invites at once: both answer 200 (one creates, one is the repeat), one member doc", async () => {
    const auth = getAuth(app);
    const user = await auth.createUser({ email: "prov-e2e-race-" + Date.now() + "@example.com", password: "s3cret-pass" });
    createdPaths.add(T + MEMBER_REL(user.uid));
    createdPaths.add("users/" + user.uid);
    try {
        const both = await Promise.all([
            provision({ uid: user.uid, role: "manager" }),
            provision({ uid: user.uid, role: "manager" })
        ]);
        assert.deepEqual(both.map((r) => r.status), [200, 200], JSON.stringify(both.map((r) => r.body)));
        const stored = await read(MEMBER_REL(user.uid));
        assert.equal(stored.role, "manager");
        assert.equal(stored.status, "active");
    } finally {
        await auth.deleteUser(user.uid).catch(() => {});
    }
});

// ---- mint op (R2): ids minted inside the transaction, against real Firestore ----
// These tests share the seeded tenant's real counter docs with the QML suites, so each one records
// the counter before and restores it after: the QML suites that mint later must see what they saw.

const CounterRegistry = require("../../functions/lib/counterRegistry");
const batchYear = CounterRegistry.yearFor(new Date());
const BATCH_COUNTER = "counters/stockBatches-" + batchYear;
const BATCH_PREFIX = "BAT-" + batchYear + "-";
const idFor = (n) => BATCH_PREFIX + String(n).padStart(3, "0");

async function counterSnapshot() { return await read(BATCH_COUNTER); }
// Every number a test minted is deleted again in that test's `finally`, together with the counter
// restore. Leaving the docs until the end of the file made the next test's "idFor(v0 + 1)" an OCCUPIED id
// (the counter is restored, the doc was not), so the server rightly skipped it and the test failed.
let mintedNow = [];
async function restoreCounter(before) {
    for (const n of mintedNow.splice(0)) {
        await db.doc(T + "stock_batches/" + idFor(n)).delete();
        await db.doc(T + "transactions/tx-p-" + idFor(n)).delete();
        await db.doc(T + "activity_log/act-" + idFor(n)).delete();      // R5b: the feed row of a restock with an activity op
    }
    if (before === null) await db.doc(T + BATCH_COUNTER).delete();
    else await db.doc(T + BATCH_COUNTER).set(before);
}
function restockOp(requestId, stockDeltaQty) {
    return { requestId: requestId, opType: "restock", clientTimestamp: "2026-10-28T10:00:00.000Z", ops: [
        { kind: "mint", counter: "stock_batch", bind: "b" },
        { kind: "mutation", entity: "stock_batch", entityId: "{{b}}", action: "create", before: null,
          after: { batchId: "{{b}}", productId: "opE2E-pm", qtyRemaining: 3, unitCost: 2 } },
        { kind: "delta", entity: "inventory", entityId: "opE2E-pm", deltas: { stock: stockDeltaQty },
          floors: { stock: 0 }, movements: [{ kind: stockDeltaQty > 0 ? "receipt" : "loss", qty: stockDeltaQty, reason: "e2e" }] },
        { kind: "mutation", entity: "transaction", entityId: "tx-p-{{b}}", action: "create", before: null,
          after: { txId: "tx-p-{{b}}", batchId: "{{b}}", kind: "purchase" } }
    ] };
}
// F10: register what a response minted THE MOMENT it is known, before any assertion can throw. Registering
// after the assertions meant one failing assertion left a doc behind (the counter is restored, the doc was
// not), and the next test then failed on an occupied id, which hid the real failure.
function trackResult(r) {
    if (!r || r.status !== 200 || !r.body || !Array.isArray(r.body.results)) return;
    for (const entry of r.body.results) {
        if (!entry || entry.kind !== "mint" || typeof entry.id !== "string") continue;
        const n = CounterRegistry.numberOf(BATCH_PREFIX, entry.id);
        if (n !== null) mintedNow.push(n);
    }
}

test.after(async () => {
    for (const ref of await db.collection(T + "stock_movements").listDocuments()) if (ref.id.startsWith("restock:opE2E") || ref.id.startsWith("addProduct:opE2E") || ref.id.startsWith("createOrder:opE2E")) await ref.delete();
    for (const ref of await db.collection(T + "audit_log").listDocuments()) if (ref.id.startsWith("restock:opE2E") || ref.id.startsWith("addProduct:opE2E") || ref.id.startsWith("createOrder:opE2E")) await ref.delete();
});

test("mint: a restock operation takes its batch id from the server counter, lands every doc, and a replay burns nothing", async () => {
    const before = await counterSnapshot();
    const v0 = before ? before.value : 0;
    try {
        await seed("inventory/opE2E-pm", { productId: "opE2E-pm", stock: 10, name: "Mint E2E" });
        const body = restockOp("restock:opE2E-m1", 3);
        const r = await post(body);
        trackResult(r);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.idempotentReplay, false);
        assert.deepEqual(r.body.results[0], { kind: "mint", counter: "stock_batch", bind: "b", id: idFor(v0 + 1) });

        assert.deepEqual(await counterSnapshot(), { value: v0 + 1 });
        assert.equal((await read("stock_batches/" + idFor(v0 + 1))).batchId, idFor(v0 + 1));
        assert.equal((await read("transactions/tx-p-" + idFor(v0 + 1))).batchId, idFor(v0 + 1));
        assert.equal((await read("inventory/opE2E-pm")).stock, 13);
        const marker = await read("audit_log/restock:opE2E-m1");
        assert.equal(marker.opType, "restock");
        assert.equal(marker.results[0].id, idFor(v0 + 1));

        const again = await post(body);
        assert.equal(again.status, 200);
        assert.equal(again.body.idempotentReplay, true);
        assert.equal(again.body.results[0].id, idFor(v0 + 1));
        assert.deepEqual(await counterSnapshot(), { value: v0 + 1 });
    } finally {
        await restoreCounter(before);
    }
});

test("mint: a rejected restock burns no number, and the retry after the fix gets the SAME id", async () => {
    const before = await counterSnapshot();
    const v0 = before ? before.value : 0;
    try {
        await seed("inventory/opE2E-pm", { productId: "opE2E-pm", stock: 1, name: "Mint E2E" });
        const rejected = await post(restockOp("restock:opE2E-m2", -5));       // floor stock >= 0 fails
        assert.equal(rejected.status, 409);
        assert.equal(rejected.body.error, "insufficient-quantity");
        assert.equal(rejected.body.opIndex, 2);
        assert.deepEqual(await counterSnapshot(), before);                    // untouched (absent stays absent)
        assert.equal(await read("stock_batches/" + idFor(v0 + 1)), null);
        assert.equal(await read("audit_log/restock:opE2E-m2"), null);

        await db.doc(T + "inventory/opE2E-pm").set({ productId: "opE2E-pm", stock: 100, name: "Mint E2E" });
        const retried = await post(restockOp("restock:opE2E-m2", -5));
        trackResult(retried);
        assert.equal(retried.status, 200, JSON.stringify(retried.body));
        assert.equal(retried.body.results[0].id, idFor(v0 + 1));
    } finally {
        await restoreCounter(before);
    }
});

test("mint: a client-style counter mint and a server mint racing on one counter never hand out the same number", async () => {
    const before = await counterSnapshot();
    const v0 = before ? before.value : 0;
    try {
        await seed("inventory/opE2E-pm", { productId: "opE2E-pm", stock: 10, name: "Mint E2E" });
        // What FirebaseService.mintCounterValue does (read, then a guarded write), as an Admin transaction.
        const clientMint = () => db.runTransaction(async (t) => {
            const ref = db.doc(T + BATCH_COUNTER);
            const snap = await t.get(ref);
            const next = (snap.exists ? snap.data().value : 0) + 1;
            t.set(ref, { value: next });
            return next;
        });
        const [serverRes, clientValue] = await Promise.all([postWithRetryOn5xx(restockOp("restock:opE2E-m3", 1)), clientMint()]);
        trackResult(serverRes);
        assert.equal(serverRes.status, 200, JSON.stringify(serverRes.body));
        const serverNumber = parseInt(serverRes.body.results[0].id.substring(BATCH_PREFIX.length), 10);
        assert.notEqual(serverNumber, clientValue);
        assert.deepEqual([serverNumber, clientValue].sort(), [v0 + 1, v0 + 2]);
        assert.deepEqual(await counterSnapshot(), { value: v0 + 2 });
    } finally {
        await restoreCounter(before);
    }
});

test("mint: a counter far behind the data heals in ONE operation, and the occupied docs are not rewritten", async () => {
    const before = await counterSnapshot();
    const v0 = before ? before.value : 0;
    const planted = [];
    try {
        await seed("inventory/opE2E-pm", { productId: "opE2E-pm", stock: 10, name: "Mint E2E" });
        // 25 occupied ids right after the counter: wider than the 20-id walk limit, so only the heal can pass them.
        for (let n = v0 + 1; n <= v0 + 25; n++) {
            planted.push(n);
            await db.doc(T + "stock_batches/" + idFor(n)).set({ batchId: idFor(n), productId: "opE2E-pm", qtyRemaining: 0, planted: true });
        }
        // The heal jumps to the highest id IN USE in the collection, and the shared tenant may hold higher ones
        // (the QML suites seed ids like BAT-<year>-900; CI run 40843573031 minted 901 for exactly that reason).
        // So the expected number is computed from the real collection, not assumed to be v0 + 26.
        const top = CounterRegistry.maxNumber(BATCH_PREFIX, (await db.collection(T + "stock_batches").listDocuments()).map((ref) => ref.id));
        assert.ok(top >= v0 + 25, "planted ids must be in the listing");
        const want = top + 1;
        const r = await post(restockOp("restock:opE2E-m4", 3));
        trackResult(r);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.results[0].id, idFor(want));
        assert.deepEqual(await counterSnapshot(), { value: want });
        assert.equal((await read("stock_batches/" + idFor(v0 + 1))).planted, true);
        // a second operation continues from the healed counter
        const second = await post(restockOp("restock:opE2E-m5", 1));
        trackResult(second);
        assert.equal(second.status, 200, JSON.stringify(second.body));
        assert.equal(second.body.results[0].id, idFor(want + 1));
    } finally {
        for (const n of planted) await db.doc(T + "stock_batches/" + idFor(n)).delete();
        await restoreCounter(before);
    }
});

test("mint: a mint nobody uses is a clean 400 and burns nothing", async () => {
    const before = await counterSnapshot();
    try {
        const r = await post({ requestId: "restock:opE2E-m6", opType: "restock", clientTimestamp: "2026-10-29T10:00:00.000Z",
                               ops: [{ kind: "mint", counter: "stock_batch", bind: "b" }] });
        assert.equal(r.status, 400);
        assert.equal(r.body.error, "unused-mint");
        assert.equal(r.body.opIndex, 0);
        assert.deepEqual(await counterSnapshot(), before);
        assert.equal(await read("audit_log/restock:opE2E-m6"), null);
    } finally {
        await restoreCounter(before);
    }
});

test("mint: a counter hand-set to 2^53-1 is damaged, not trusted: the next restock gets a sane id and heals the counter (F9, M16)", async () => {
    const before = await counterSnapshot();
    try {
        await seed("inventory/opE2E-pm", { productId: "opE2E-pm", stock: 10, name: "Mint E2E" });
        await db.doc(T + BATCH_COUNTER).set({ value: Number.MAX_SAFE_INTEGER });
        // The shared tenant may hold other ids of this year (the QML suites seed some), so the expected number
        // comes from the real collection, exactly like the heal test.
        const top = CounterRegistry.maxNumber(BATCH_PREFIX, (await db.collection(T + "stock_batches").listDocuments()).map((ref) => ref.id));
        const want = top + 1;
        const r = await post(restockOp("restock:opE2E-m7", 3));
        trackResult(r);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(r.body.results[0].id, idFor(want));
        assert.deepEqual(await counterSnapshot(), { value: want });          // no longer enormous
        const second = await post(restockOp("restock:opE2E-m7b", 1));
        trackResult(second);
        assert.equal(second.status, 200, JSON.stringify(second.body));
        assert.equal(second.body.results[0].id, idFor(want + 1));
    } finally {
        await restoreCounter(before);
    }
});

test("mint: a bind named after an Object.prototype member and never used is a clean 400 unused-mint (F8)", async () => {
    const before = await counterSnapshot();
    try {
        const r = await post({ requestId: "restock:opE2E-m8", opType: "restock", clientTimestamp: "2026-10-31T10:00:00.000Z",
                               ops: [{ kind: "mint", counter: "stock_batch", bind: "toString" }] });
        assert.equal(r.status, 400);
        assert.equal(r.body.error, "unused-mint");
        assert.deepEqual(await counterSnapshot(), before);
        assert.equal(await read("audit_log/restock:opE2E-m8"), null);
    } finally {
        await restoreCounter(before);
    }
});

// ---- R4: a plan built by the CLIENT code (RestockFlow + RestockPlan, loaded as real text) against real Firestore ----
{
    const { load, plain } = require("../../functions/test/testSupport/qmlHelpers");
    const RF = load("RestockFlow.js");
    const RP = load("RestockPlan.js");

    test("R4: the client-built new-supplier restock lands supplier, batch, stock and purchase in ONE operation; reflect reads it; a replay is identical", async () => {
        const before = await counterSnapshot();
        const supBefore = await read("counters/suppliers");
        let supplierId = null;
        try {
            const product = { productId: "opE2E-pc", name: "Client Plan E2E", category: "E2E", price: 4 };
            await seed("inventory/opE2E-pc", Object.assign({ stock: 10 }, product));
            const made = RF.makeInput({ key: "restock:opE2E-c1", product, qty: 3, unitCost: 2, reason: "e2e", party: "opE2E Newco", suppliers: [], now: new Date() });
            assert.equal(made.ok, true);
            const plan = plain(RP.build(made.input));
            assert.equal(plan.ok, true, JSON.stringify(plan));
            const body = { requestId: plan.key, opType: plan.opType, clientTimestamp: new Date().toISOString(), ops: plan.ops };
            const r = await post(body);
            trackResult(r);
            assert.equal(r.status, 200, JSON.stringify(r.body));
            const out = plain(RP.reflect(r.body.results));
            assert.equal(out.ok, true, JSON.stringify(out));
            supplierId = out.supplierId;
            assert.match(supplierId, /^SUP-\d+$/);
            assert.equal(out.stock, 13);
            assert.equal((await read("inventory/opE2E-pc")).stock, 13);
            assert.equal((await read("suppliers/" + supplierId)).name, "opE2E Newco");
            const batch = await read("stock_batches/" + out.batchId);
            assert.equal(batch.supplierId, supplierId);
            assert.equal(batch.qtyReceived, 3);
            assert.equal(batch.note, "e2e");
            const tx = await read("transactions/tx-p-" + out.batchId);
            assert.equal(tx.total, 6);
            assert.equal(tx.party, supplierId);
            assert.equal(RF.activityText(out, "opE2E Newco").subtitle, "+3 · now 13 in stock · from opE2E Newco · e2e");

            const again = await post(body);
            assert.equal(again.status, 200);
            assert.equal(again.body.idempotentReplay, true);
            const out2 = plain(RP.reflect(again.body.results));
            assert.equal(out2.batchId, out.batchId);
            assert.equal(out2.supplierId, supplierId);
            assert.equal((await read("inventory/opE2E-pc")).stock, 13, "applied once");
        } finally {
            await restoreCounter(before);
            if (supplierId) await db.doc(T + "suppliers/" + supplierId).delete();
            if (supBefore === null) await db.doc(T + "counters/suppliers").delete();
            else await db.doc(T + "counters/suppliers").set(supBefore);
        }
    });
}

test("R5b: a restock with an activity op stores the feed row with the SERVER's actor and time, the stock filled in; a replay adds no second row", async () => {
    const before = await counterSnapshot();
    const v0 = before ? before.value : 0;
    try {
        await seed("inventory/opE2E-pm", { productId: "opE2E-pm", stock: 10, name: "Mint E2E" });
        const body = restockOp("restock:opE2E-a1", 3);
        body.ops.push({ kind: "mutation", entity: "activity", entityId: "act-{{b}}", action: "create", before: null,
            after: { id: "act-{{b}}", kind: "product_restocked", title: "Restocked: Mint E2E", subtitle: "+3 \u00b7 now {{$stock}} in stock",
                     entityId: "opE2E-pm", read: false, dismissed: false } });
        const t0 = Date.now();
        const r = await post(body);
        trackResult(r);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const id = "act-" + idFor(v0 + 1);
        const doc = await read("activity_log/" + id);
        assert.equal(doc.id, id);
        assert.equal(doc.subtitle, "+3 \u00b7 now 13 in stock");
        assert.equal(typeof doc.actorUid, "string");
        assert.ok(doc.actorUid.length > 0);
        assert.equal(typeof doc.timestamp, "string", "an ISO string, so the feed's orderBy(timestamp) never mixes types");
        assert.ok(Date.parse(doc.timestamp) >= t0 - 5000 && Date.parse(doc.timestamp) <= Date.now() + 5000);
        assert.deepEqual(r.body.results[r.body.results.length - 1].after, doc);
        assert.equal((await read("audit_log/restock:opE2E-a1~4")).entity, "activity");

        const again = await post(body);
        assert.equal(again.status, 200);
        assert.equal(again.body.idempotentReplay, true);
        assert.deepEqual(await read("activity_log/" + id), doc, "the replay left the first row untouched");
    } finally {
        await restoreCounter(before);
    }
});

test("R5b: a client that sends its own actorUid or timestamp in the feed row is refused (400 invalid-activity), nothing written", async () => {
    const before = await counterSnapshot();
    try {
        await seed("inventory/opE2E-pm", { productId: "opE2E-pm", stock: 10, name: "Mint E2E" });
        const body = restockOp("restock:opE2E-a2", 3);
        body.ops.push({ kind: "mutation", entity: "activity", entityId: "act-{{b}}", action: "create", before: null,
            after: { id: "act-{{b}}", kind: "product_restocked", title: "t", subtitle: "s", entityId: "opE2E-pm", read: false, dismissed: false,
                     actorUid: "someone-else", timestamp: "1999-01-01T00:00:00.000Z" } });
        const r = await post(body);
        trackResult(r);
        assert.equal(r.status, 400);
        assert.equal(r.body.error, "invalid-activity");
        assert.equal(r.body.opIndex, 4);
        assert.equal((await read("inventory/opE2E-pm")).stock, 10);
        assert.equal(await read("audit_log/restock:opE2E-a2"), null);
        assert.deepEqual(await counterSnapshot(), before);
    } finally {
        await restoreCounter(before);
    }
});

test("R5b review F1-F3: two feed rows, a row about another product and the stock token in the title are each refused (400 invalid-activity), nothing written", async () => {
    const before = await counterSnapshot();
    try {
        await seed("inventory/opE2E-pm", { productId: "opE2E-pm", stock: 10, name: "Mint E2E" });
        const row = (id, over) => ({ kind: "mutation", entity: "activity", entityId: id, action: "create", before: null,
            after: Object.assign({ id: id, kind: "product_restocked", title: "Restocked: Mint E2E", subtitle: "plain",
                                   entityId: "opE2E-pm", read: false, dismissed: false }, over || {}) });
        const cases = [
            ["two", [row("act-{{b}}"), row("act-e2e-second")], 5],
            ["other product", [row("act-{{b}}", { entityId: "opE2E-other" })], 4],
            ["token in the title", [row("act-{{b}}", { title: "{{$stock}}" })], 4]
        ];
        let n = 0;
        for (const [label, extra, index] of cases) {
            const body = restockOp("restock:opE2E-f" + (++n), 3);
            for (const op of extra) body.ops.push(op);
            const r = await post(body);
            trackResult(r);
            assert.equal(r.status, 400, label + " " + JSON.stringify(r.body));
            assert.equal(r.body.error, "invalid-activity", label);
            assert.equal(r.body.opIndex, index, label);
            assert.equal((await read("inventory/opE2E-pm")).stock, 10, label + ": stock unchanged");
            assert.equal(await read("audit_log/restock:opE2E-f" + n), null, label + ": no marker");
            assert.equal(await read("activity_log/act-e2e-second"), null, label + ": no stray row");
        }
        assert.deepEqual(await counterSnapshot(), before, "no number burned");
    } finally {
        await restoreCounter(before);
    }
});

// ---- AP1: add product with opening stock as ONE operation, against real Firestore (design 2026-11-13-add-product-atomic-operation-design.md) ----
// The server half only: nothing in the app sends this yet. Like the mint tests above, each case records the two counter docs it can
// move and restores them, and deletes every doc it minted, in its own `finally`.

const PRODUCT_COUNTER = "counters/products";
function addProductOp(requestId) {
    return { requestId: requestId, opType: "addProduct", clientTimestamp: "2026-11-13T10:00:00.000Z", ops: [
        { kind: "mint", counter: "product", bind: "p" },
        { kind: "mint", counter: "stock_batch", bind: "b" },
        { kind: "mutation", entity: "inventory", entityId: "{{p}}", action: "create", before: null,
          after: { productId: "{{p}}", name: "opE2E Added", sku: "OE-1", category: "e2e", stock: 4, minStock: 1, price: 2, sellingPrice: 3,
                   taxable: false, taxPercent: 0, size: "", unit: "pcs", description: "", photoIds: [], supplierId: "" } },
        { kind: "mutation", entity: "stock_batch", entityId: "{{b}}", action: "create", before: null,
          after: { batchId: "{{b}}", productId: "{{p}}", supplierId: "", qtyReceived: 4, qtyRemaining: 4, unitCost: 2, note: "Initial stock" } },
        { kind: "mutation", entity: "transaction", entityId: "tx-c-{{p}}", action: "create", before: null,
          after: { txId: "tx-c-{{p}}", kind: "created", productId: "{{p}}", quantity: 4 } },
        { kind: "mutation", entity: "activity", entityId: "act-{{p}}", action: "create", before: null,
          after: { id: "act-{{p}}", kind: "product_added", title: "Product added: opE2E Added", subtitle: "OE-1 \u00b7 stock 4",
                   entityId: "{{p}}", read: false, dismissed: false } }
    ] };
}
// Deletes what a (successful) response minted and restores both counter docs, so the QML suites that mint later see what they saw.
async function wipeAddProduct(res, productBefore, batchBefore) {
    if (res && res.body && Array.isArray(res.body.results)) {
        for (const e of res.body.results) {
            if (!e || e.kind !== "mint") continue;
            if (e.counter === "product") {
                await db.doc(T + "inventory/" + e.id).delete();
                await db.doc(T + "transactions/tx-c-" + e.id).delete();
                await db.doc(T + "activity_log/act-" + e.id).delete();
            } else if (e.counter === "stock_batch") {
                await db.doc(T + "stock_batches/" + e.id).delete();
            }
        }
    }
    if (productBefore === null) await db.doc(T + PRODUCT_COUNTER).delete(); else await db.doc(T + PRODUCT_COUNTER).set(productBefore);
    if (batchBefore === null) await db.doc(T + BATCH_COUNTER).delete(); else await db.doc(T + BATCH_COUNTER).set(batchBefore);
}

test("AP1: an addProduct operation takes its product and batch ids from the server, lands every doc, derives ONE receipt row, stamps the feed row; a replay adds nothing", async () => {
    const productBefore = await read(PRODUCT_COUNTER);
    const batchBefore = await counterSnapshot();
    let r = null;
    try {
        const t0 = Date.now();
        r = await post(addProductOp("addProduct:opE2E-ap1"));
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const mint = r.body.results[0];
        assert.deepEqual([mint.kind, mint.counter, mint.bind], ["mint", "product", "p"]);
        assert.match(mint.id, /^PRD-\d{3,}$/);
        const id = mint.id;
        const inv = await read("inventory/" + id);
        assert.deepEqual([inv.productId, inv.stock, inv.name], [id, 4, "opE2E Added"]);
        assert.equal((await read("stock_batches/" + r.body.results[1].id)).productId, id);
        assert.equal((await read("transactions/tx-c-" + id)).productId, id);
        const feed = await read("activity_log/act-" + id);
        assert.equal(feed.entityId, id);
        assert.equal(typeof feed.actorUid, "string");
        assert.ok(feed.actorUid.length > 0);
        assert.ok(Date.parse(feed.timestamp) >= t0 - 5000 && Date.parse(feed.timestamp) <= Date.now() + 5000);
        // the ledger row is derived by the server from the inventory create (op index 2)
        const row = await read("stock_movements/addProduct:opE2E-ap1~2~m0");
        assert.deepEqual([row.kind, row.qty, row.productId, row.opType, row.operationId], ["receipt", 4, id, "addProduct", "addProduct:opE2E-ap1"]);
        const productAfter = await read(PRODUCT_COUNTER);
        assert.equal(productAfter.value, Number(id.substring(4)));

        const again = await post(addProductOp("addProduct:opE2E-ap1"));
        assert.equal(again.status, 200);
        assert.equal(again.body.idempotentReplay, true);
        assert.equal(again.body.results[0].id, id, "a replay answers the first id");
        assert.deepEqual(await read(PRODUCT_COUNTER), productAfter, "a replay burns no number");
        assert.deepEqual(await read("activity_log/act-" + id), feed, "and leaves the first feed row untouched");
    } finally {
        await wipeAddProduct(r, productBefore, batchBefore);
    }
});

test("AP1: a rejected addProduct (a literal create over an existing doc: 409 conflict) burns no number and writes nothing; the retry after the fix succeeds", async () => {
    const productBefore = await read(PRODUCT_COUNTER);
    const batchBefore = await counterSnapshot();
    let ok = null;
    try {
        await seed("transactions/opE2E-ap-blocker", { txId: "opE2E-ap-blocker", kind: "created" });
        const body = addProductOp("addProduct:opE2E-ap2");
        body.ops.splice(5, 0, { kind: "mutation", entity: "transaction", entityId: "opE2E-ap-blocker", action: "create", before: null,
                                after: { txId: "opE2E-ap-blocker", kind: "created" } });
        const r = await post(body);
        assert.equal(r.status, 409, JSON.stringify(r.body));
        assert.equal(r.body.error, "conflict");
        assert.deepEqual(await read(PRODUCT_COUNTER), productBefore, "no product number was burned");
        assert.deepEqual(await counterSnapshot(), batchBefore, "no batch number was burned");
        assert.equal(await read("audit_log/addProduct:opE2E-ap2"), null, "no marker");
        assert.equal(await read("transactions/opE2E-ap-blocker").then((d) => d.kind), "created", "the existing doc was not overwritten");

        await db.doc(T + "transactions/opE2E-ap-blocker").delete();
        ok = await post(body);
        assert.equal(ok.status, 200, JSON.stringify(ok.body));
        assert.equal((await read(PRODUCT_COUNTER)).value, Number(ok.body.results[0].id.substring(4)));
    } finally {
        await wipeAddProduct(ok, productBefore, batchBefore);
        await db.doc(T + "transactions/opE2E-ap-blocker").delete();
    }
});

test("AP1: the feed row is tied to the op type and to a product the operation creates: wrong kind, another product and the stock token are each 400 invalid-activity, nothing written", async () => {
    const productBefore = await read(PRODUCT_COUNTER);
    const batchBefore = await counterSnapshot();
    try {
        const cases = [
            ["a restock kind in an addProduct", (a) => { a.kind = "product_restocked"; }],
            ["a row about another product", (a) => { a.entityId = "PRD-opE2E-other"; }],
            ["the stock token", (a) => { a.subtitle = "now {{$stock}}"; }]
        ];
        for (const [label, mutate] of cases) {
            const body = addProductOp("addProduct:opE2E-ap3");
            mutate(body.ops[5].after);
            const r = await post(body);
            assert.equal(r.status, 400, label + ": " + JSON.stringify(r.body));
            assert.equal(r.body.error, "invalid-activity", label);
            assert.equal(r.body.opIndex, 5, label);
            assert.equal(await read("audit_log/addProduct:opE2E-ap3"), null, label + ": no marker");
            assert.deepEqual(await read(PRODUCT_COUNTER), productBefore, label + ": no number burned");
        }
    } finally {
        await wipeAddProduct(null, productBefore, batchBefore);
    }
});

// ---- NO1: a new order as ONE operation, against real Firestore (design 2026-11-21-create-order-atomic-operation-design.md) ----
// Server half only: nothing in the app sends this yet. Each case records the order counter doc and restores it, and deletes the order it minted.

const ORDER_COUNTER = "counters/orders";
function createOrderOp(requestId) {
    return { requestId: requestId, opType: "createOrder", clientTimestamp: "2026-11-21T10:00:00.000Z", ops: [
        { kind: "mint", counter: "order", bind: "o" },
        { kind: "mutation", entity: "order", entityId: "{{o}}", action: "create", before: null,
          after: { orderId: "{{o}}", customer: "opE2E Buyer", items: 1, subtotal: 10, discount: 0, tax: 0, taxBreakdown: [], total: 10,
                   status: "pending", date: "2026-11-21", notes: "", email: "", phone: "", orderChannel: "", staffId: "",
                   updatedAt: "2026-11-21T10:00:00.000Z", adjustments: [], products: [] } }
    ] };
}
test("RA2b-1: a staff token creates its own order only through createOrder; the same create, or an own sale row, through recordMutation is 403 and writes nothing", async () => {
    await rbSeedProfile();
    const before = await read(ORDER_COUNTER);
    let r = null;
    try {
        const mineOnly = { orderId: "opE2E-rb-own", staffId: RB_PROF, status: "pending" };
        let m = await rbMutate("order", "opE2E-rb-own", "create", null, mineOnly, "opE2E-rb-m10");
        assert.equal(m.status, 403, "own create outside createOrder: " + JSON.stringify(m.body));
        assert.equal(await read("orders/opE2E-rb-own"), null);
        m = await rbMutate("transaction", "opE2E-rb-tx3", "create", null, { txId: "opE2E-rb-tx3", kind: "sale", staffId: RB_PROF, orderId: "opE2E-rb-own" }, "opE2E-rb-m11");
        assert.equal(m.status, 403, "own sale row with no completion: " + JSON.stringify(m.body));
        assert.equal(await read("transactions/opE2E-rb-tx3"), null);

        const body = createOrderOp("createOrder:opE2E-rb-co1");
        body.ops[1].after.staffId = RB_PROF;
        r = await post(body, fixture.secondIdToken);
        assert.equal(r.status, 200, "own createOrder: " + JSON.stringify(r.body));
    } finally {
        await wipeCreateOrder(r, before);
        await db.doc(T + "staff/" + RB_PROF).delete().catch(() => {});
    }
});

async function wipeCreateOrder(res, counterBefore) {
    if (res && res.body && Array.isArray(res.body.results)) {
        for (const e of res.body.results) if (e && e.kind === "mint" && e.counter === "order") await db.doc(T + "orders/" + e.id).delete();
    }
    if (counterBefore === null) await db.doc(T + ORDER_COUNTER).delete(); else await db.doc(T + ORDER_COUNTER).set(counterBefore);
}

test("NO1: a createOrder operation takes its order id from the server, lands the order and ONE audit row, writes no ledger or feed row; a replay adds nothing", async () => {
    const before = await read(ORDER_COUNTER);
    let r = null;
    try {
        r = await post(createOrderOp("createOrder:opE2E-no1"));
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const mint = r.body.results[0];
        assert.deepEqual([mint.kind, mint.counter, mint.bind], ["mint", "order", "o"]);
        assert.match(mint.id, /^ORD-\d{3,}$/);
        const id = mint.id;
        const stored = await read("orders/" + id);
        assert.deepEqual([stored.orderId, stored.customer, stored.status], [id, "opE2E Buyer", "pending"]);
        const audit = await read("audit_log/createOrder:opE2E-no1~1");
        assert.deepEqual([audit.action, audit.entity, audit.entityId, audit.opType], ["create", "order", id, "createOrder"]);
        assert.equal(await read("stock_movements/createOrder:opE2E-no1~1~m0"), null, "an order moves no stock");
        assert.equal(await read("activity_log/act-" + id), null, "and writes no feed row");
        const after = await read(ORDER_COUNTER);
        assert.equal(after.value, Number(id.substring(4)));

        const again = await post(createOrderOp("createOrder:opE2E-no1"));
        assert.equal(again.status, 200);
        assert.equal(again.body.idempotentReplay, true);
        assert.equal(again.body.results[0].id, id, "a replay answers the first id");
        assert.deepEqual(await read(ORDER_COUNTER), after, "a replay burns no number");
    } finally {
        await wipeCreateOrder(r, before);
    }
});

test("NO1: a createOrder with anything riding along (an extra row, a stock delta) is 400 invalid-order at the first extra op, burns no number and writes nothing; the valid request after it succeeds (PR #208 review: the structure is checked)", async () => {
    const before = await read(ORDER_COUNTER);
    let ok = null;
    try {
        const extras = [
            { kind: "mutation", entity: "transaction", entityId: "opE2E-no-extra", action: "create", before: null, after: { txId: "opE2E-no-extra", kind: "created" } },
            { kind: "delta", entity: "inventory", entityId: "opE2E-no-extra", deltas: { stock: -1 }, floors: { stock: 0 } }
        ];
        for (const extra of extras) {
            const body = createOrderOp("createOrder:opE2E-no2");
            body.ops.push(extra);
            const r = await post(body);
            assert.equal(r.status, 400, JSON.stringify(r.body));
            assert.equal(r.body.error, "invalid-order");
            assert.equal(r.body.opIndex, 2);
            assert.deepEqual(await read(ORDER_COUNTER), before, "no order number was burned");
            assert.equal(await read("audit_log/createOrder:opE2E-no2"), null, "no marker");
            assert.equal(await read("transactions/opE2E-no-extra"), null, "the extra row was not written");
        }
        ok = await post(createOrderOp("createOrder:opE2E-no2"));
        assert.equal(ok.status, 200, JSON.stringify(ok.body));
        assert.equal((await read(ORDER_COUNTER)).value, Number(ok.body.results[0].id.substring(4)));
    } finally {
        await wipeCreateOrder(ok, before);
    }
});

test("NO1: the minted id is bound to the ORDER space: an inventory create named {{o}} is 400 placeholder-entity-mismatch, nothing written, no number burned", async () => {
    const before = await read(ORDER_COUNTER);
    try {
        const body = createOrderOp("createOrder:opE2E-no3");
        body.ops[1].entity = "inventory";
        const r = await post(body);
        assert.equal(r.status, 400, JSON.stringify(r.body));
        assert.equal(r.body.error, "placeholder-entity-mismatch");
        assert.equal(r.body.opIndex, 1);
        assert.equal(await read("audit_log/createOrder:opE2E-no3"), null);
        assert.deepEqual(await read(ORDER_COUNTER), before);
    } finally {
        await wipeCreateOrder(null, before);
    }
});

// ---- AO1: an order adjustment as ONE operation, against real Firestore (design 2026-11-29-adjust-order-atomic-operation-design.md) ----
// Server half only: nothing in the app sends this yet. Each case seeds its own completed order, product and batch (prefix opE2E-ao) and wipes everything.

const AO_ORDER = "opE2E-ao-ord";
const aoOrderDoc = (over) => Object.assign({ orderId: AO_ORDER, customer: "opE2E Buyer", status: "completed", items: 2, subtotal: 100, discount: 0, tax: 0, taxBreakdown: [],
    total: 100, date: "2026-11-29", updatedAt: "2026-11-29T10:00:00.000Z", adjustments: [], products: [{ productId: "opE2E-ao-prd", name: "AO item", price: 50, quantity: 2 }] }, over || {});
async function seedAdjust() {
    await seed("orders/" + AO_ORDER, aoOrderDoc());
    await seed("inventory/opE2E-ao-prd", { productId: "opE2E-ao-prd", name: "AO item", stock: 5, price: 30, sellingPrice: 50 });
    await seed("stock_batches/opE2E-ao-bat", { batchId: "opE2E-ao-bat", productId: "opE2E-ao-prd", qtyRemaining: 1, qtyReceived: 3, unitCost: 30 });
}
function adjustOp(requestId, over) {
    const before = aoOrderDoc();
    const after = Object.assign({}, before, { items: 1, subtotal: 50, total: 50, updatedAt: "2026-11-29T11:00:00.000Z",
        adjustments: [{ date: "2026-11-29T11:00:00.000Z", reason: "return", condition: "restock", lineDeltas: [], refundAmount: 50, note: "", actorUid: "e2e" }],
        products: [{ productId: "opE2E-ao-prd", name: "AO item", price: 50, quantity: 1 }] });
    return { requestId: requestId, opType: "adjustOrder", clientTimestamp: "2026-11-29T11:00:00.000Z", ops: [
        { kind: "delta", entity: "stock_batch", entityId: "opE2E-ao-bat", deltas: { qtyRemaining: 1 }, floors: {}, clamps: {} },
        Object.assign({ kind: "delta", entity: "inventory", entityId: "opE2E-ao-prd", deltas: { stock: 1 }, floors: {}, clamps: {},
                        movements: [{ kind: "sales_return", qty: 1, reason: "Return - order " + AO_ORDER }] }, over && over.stock),
        { kind: "mutation", entity: "transaction", entityId: "opE2E-ao-tx", action: "create", before: null,
          after: { txId: "opE2E-ao-tx", kind: "return", orderId: AO_ORDER, productId: "opE2E-ao-prd", quantity: -1, total: -50 } },
        { kind: "mutation", entity: "order", entityId: AO_ORDER, action: "update", before: before, after: after }
    ] };
}
async function wipeAdjust() {
    await db.doc(T + "transactions/opE2E-ao-tx").delete();
    for (const coll of ["audit_log", "stock_movements"])
        for (const ref of await db.collection(T + coll).listDocuments()) if (ref.id.startsWith("adjustOrder:opE2E")) await ref.delete();
}

test("AO1: an adjustOrder lands the batch, the stock, the ledger row and the order in one transaction, derives a sales_return row, and a replay changes nothing", async () => {
    try {
        await seedAdjust();
        const r = await post(adjustOp("adjustOrder:opE2E-ao1"));
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal((await read("stock_batches/opE2E-ao-bat")).qtyRemaining, 2);
        assert.equal((await read("inventory/opE2E-ao-prd")).stock, 6);
        assert.equal((await read("transactions/opE2E-ao-tx")).kind, "return");
        const order = await read("orders/" + AO_ORDER);
        assert.deepEqual([order.status, order.adjustments.length, order.items], ["completed", 1, 1]);
        const row = await read("stock_movements/adjustOrder:opE2E-ao1~1~m0");
        assert.deepEqual([row.kind, row.qty, row.productId, row.opType], ["sales_return", 1, "opE2E-ao-prd", "adjustOrder"]);
        const marker = await read("audit_log/adjustOrder:opE2E-ao1");
        assert.deepEqual([marker.opType, marker.opCount], ["adjustOrder", 4]);

        const again = await post(adjustOp("adjustOrder:opE2E-ao1"));
        assert.equal(again.status, 200);
        assert.equal(again.body.idempotentReplay, true);
        assert.equal((await read("inventory/opE2E-ao-prd")).stock, 6, "the stock moved once");
        assert.equal((await read("orders/" + AO_ORDER)).adjustments.length, 1, "one adjustment, not two");
    } finally { await wipeAdjust(); }
});

test("AO1: a stale order (changed since the phone read it) is 409 conflict and NOTHING is written, not even the stock and batch ops before it", async () => {
    try {
        await seedAdjust();
        await db.doc(T + "orders/" + AO_ORDER).set(aoOrderDoc({ customer: "Changed elsewhere" }));
        const r = await post(adjustOp("adjustOrder:opE2E-ao2"));
        assert.equal(r.status, 409, JSON.stringify(r.body));
        assert.equal(r.body.error, "conflict");
        assert.equal(r.body.opIndex, 3);
        assert.equal((await read("inventory/opE2E-ao-prd")).stock, 5);
        assert.equal((await read("stock_batches/opE2E-ao-bat")).qtyRemaining, 1);
        assert.equal(await read("transactions/opE2E-ao-tx"), null);
        assert.equal(await read("audit_log/adjustOrder:opE2E-ao2"), null, "no marker: the retry after a re-read is a fresh request");
    } finally { await wipeAdjust(); }
});

test("AO1: a stock delta that would go below zero (another phone sold the units first) is 409 insufficient-quantity, whole adjustment refused, nothing written", async () => {
    try {
        await seedAdjust();
        const body = adjustOp("adjustOrder:opE2E-ao3", { stock: { deltas: { stock: -9 }, floors: { stock: 0 }, movements: [{ kind: "sale", qty: -9, reason: "" }] } });
        const r = await post(body);
        assert.equal(r.status, 409, JSON.stringify(r.body));
        assert.equal(r.body.error, "insufficient-quantity");
        assert.equal(r.body.opIndex, 1);
        assert.equal((await read("stock_batches/opE2E-ao-bat")).qtyRemaining, 1, "the batch restock before it was rolled back");
        assert.equal(await read("transactions/opE2E-ao-tx"), null);
    } finally { await wipeAdjust(); }
});

test("F3: a damaged return writes sales_return and write_off in one op, stock and batch unchanged, a replay adds nothing; a lone write-off is 400", async () => {
    try {
        await seedAdjust();
        const moves = [{ kind: "sales_return", qty: 1, reason: "Return - order " + AO_ORDER }, { kind: "write_off", qty: -1, reason: "Returned damaged - order " + AO_ORDER }];
        const lone = adjustOp("adjustOrder:opE2E-ao8", { stock: { deltas: { stock: -1 }, floors: { stock: 0 }, movements: [moves[1]] } });
        const no = await post(lone);
        assert.equal(no.status, 400, JSON.stringify(no.body));
        assert.deepEqual([no.body.error, no.body.opIndex], ["invalid-adjustment", 1]);
        assert.equal(await read("audit_log/adjustOrder:opE2E-ao8"), null);

        const damaged = adjustOp("adjustOrder:opE2E-ao9", { stock: { deltas: { stock: 0 }, movements: moves } });
        damaged.ops.shift();                                   // no batch op: the units do not go back on the shelf
        const r = await post(damaged);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal((await read("inventory/opE2E-ao-prd")).stock, 5);
        assert.equal((await read("stock_batches/opE2E-ao-bat")).qtyRemaining, 1);
        assert.equal((await read("orders/" + AO_ORDER)).adjustments.length, 1);
        const rows = [await read("stock_movements/adjustOrder:opE2E-ao9~0~m0"), await read("stock_movements/adjustOrder:opE2E-ao9~0~m1")];
        assert.deepEqual(rows.map((x) => [x.kind, x.qty, x.valueAtCost, x.reason]),
            [["sales_return", 1, 0, moves[0].reason], ["write_off", -1, 30, moves[1].reason]]);
        assert.equal((await post(damaged)).body.idempotentReplay, true);
        assert.equal(await read("stock_movements/adjustOrder:opE2E-ao9~0~m2"), null);
    } finally { await wipeAdjust(); }
});

test("AO1: the shape is enforced on the real endpoint: a reopen (status pending), a delta with no floor, a stock delta without movements and a clamped increase are each 400 invalid-adjustment, nothing written", async () => {
    try {
        await seedAdjust();
        const reopen = adjustOp("adjustOrder:opE2E-ao4"); reopen.ops[3].after.status = "pending";
        const noFloor = adjustOp("adjustOrder:opE2E-ao5", { stock: { deltas: { stock: -1 }, floors: {}, movements: [{ kind: "sale", qty: -1, reason: "" }] } });
        const noMoves = adjustOp("adjustOrder:opE2E-ao6"); delete noMoves.ops[1].movements;
        const clamped = adjustOp("adjustOrder:opE2E-ao7"); clamped.ops[0].clamps = { qtyRemaining: 500 };   // PR #225 sweep F1: an increase with a clamp
        for (const [body, index] of [[reopen, 3], [noFloor, 1], [noMoves, 1], [clamped, 0]]) {
            const r = await post(body);
            assert.equal(r.status, 400, JSON.stringify(r.body));
            assert.equal(r.body.error, "invalid-adjustment");
            assert.equal(r.body.opIndex, index);
            assert.equal(await read("audit_log/" + body.requestId), null);
        }
        assert.equal((await read("inventory/opE2E-ao-prd")).stock, 5);
        assert.equal((await read("orders/" + AO_ORDER)).status, "completed");
    } finally { await wipeAdjust(); }
});

// ── P1 F1: Edit Product stock decrease needs a reason that reaches the ledger row (real recordMutation endpoint) ──
const F1_ID = "opE2E-f1-prd";
const f1Doc = (stock) => ({ productId: F1_ID, name: "F1 Widget", sku: "SKU-F1", stock: stock, price: 10, sellingPrice: 15 });
async function f1Wipe() {
    await db.doc(T + "inventory/" + F1_ID).delete();
    for (const coll of ["audit_log", "stock_movements"])
        for (const ref of await db.collection(T + coll).listDocuments()) if (ref.id.startsWith("req-opE2E-f1")) await ref.delete();
}

test("F1: a stock decrease WITH a reason lands the typed reason on the ledger row (adjustment, derived)", async () => {
    try {
        await seed("inventory/" + F1_ID, f1Doc(10));
        const r = await post({ entity: "inventory", entityId: F1_ID, action: "update", requestId: "req-opE2E-f1-a",
            before: f1Doc(10), after: f1Doc(7), stockReason: " damaged in rain ", clientTimestamp: "2026-12-05T10:00:00.000Z" }, undefined, "/recordMutation");
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal((await read("inventory/" + F1_ID)).stock, 7);
        const row = await read("stock_movements/req-opE2E-f1-a~m0");
        assert.equal(row.kind, "adjustment");
        assert.equal(row.qty, -3);
        assert.equal(row.reason, "damaged in rain");
        assert.equal(row.derived, true);
    } finally { await f1Wipe(); }
});

test("F1: a stock decrease WITHOUT a reason is 400 movement-reason-required and nothing is written; an increase needs none", async () => {
    try {
        await seed("inventory/" + F1_ID, f1Doc(10));
        const bad = await post({ entity: "inventory", entityId: F1_ID, action: "update", requestId: "req-opE2E-f1-b",
            before: f1Doc(10), after: f1Doc(7), stockReason: "ab", clientTimestamp: "2026-12-05T10:00:00.000Z" }, undefined, "/recordMutation");
        assert.equal(bad.status, 400, JSON.stringify(bad.body));
        assert.equal(bad.body.error, "movement-reason-required");
        assert.equal((await read("inventory/" + F1_ID)).stock, 10);
        assert.equal(await read("audit_log/req-opE2E-f1-b"), null);
        assert.equal(await read("stock_movements/req-opE2E-f1-b~m0"), null);
        const up = await post({ entity: "inventory", entityId: F1_ID, action: "update", requestId: "req-opE2E-f1-c",
            before: f1Doc(10), after: f1Doc(12), clientTimestamp: "2026-12-05T10:00:00.000Z" }, undefined, "/recordMutation");
        assert.equal(up.status, 200, JSON.stringify(up.body));
        const row = await read("stock_movements/req-opE2E-f1-c~m0");
        assert.equal(row.qty, 2);
        assert.equal(row.reason, "");
    } finally { await f1Wipe(); }
});

// ── P1 F4a (CI-only, written against the emulator, not run in the sandbox): ledger kind `opening` on the real recordMutation / recordDelta endpoints ──
const F4_ID = "opE2E-f4-prd";
const f4Doc = (stock) => ({ productId: F4_ID, name: "F4 Widget", sku: "SKU-F4", stock: stock, price: 10, sellingPrice: 15 });
async function f4Wipe() {
    await db.doc(T + "inventory/" + F4_ID).delete();
    for (const coll of ["audit_log", "stock_movements"])
        for (const ref of await db.collection(T + coll).listDocuments()) if (ref.id.startsWith("req-opE2E-f4")) await ref.delete();
}
const f4Create = (requestId, stockKind) => ({ entity: "inventory", entityId: F4_ID, action: "create", requestId: requestId, before: null, after: f4Doc(8),
    stockKind: stockKind, clientTimestamp: "2026-12-08T10:00:00.000Z" });

test("F4a: a product create that says opening lands ONE opening ledger row (derived, no reason); without a kind it is a receipt", async () => {
    try {
        const r = await post(f4Create("req-opE2E-f4-a", "opening"), undefined, "/recordMutation");
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal((await read("inventory/" + F4_ID)).stock, 8);
        const row = await read("stock_movements/req-opE2E-f4-a~m0");
        assert.equal(row.kind, "opening");
        assert.equal(row.qty, 8);
        assert.equal(row.derived, true);
        assert.equal(row.reason, "");
        await f4Wipe();
        const plain = await post(f4Create("req-opE2E-f4-b", undefined), undefined, "/recordMutation");
        assert.equal(plain.status, 200, JSON.stringify(plain.body));
        assert.equal((await read("stock_movements/req-opE2E-f4-b~m0")).kind, "receipt");
    } finally { await f4Wipe(); }
});

test("F4a: a bad stock kind is 400 invalid-stock-kind with nothing written; a client cannot post an opening movement or hint (400)", async () => {
    try {
        const bad = await post(f4Create("req-opE2E-f4-c", "gift"), undefined, "/recordMutation");
        assert.equal(bad.status, 400, JSON.stringify(bad.body));
        assert.equal(bad.body.error, "invalid-stock-kind");
        assert.equal(await read("inventory/" + F4_ID), null);
        assert.equal(await read("audit_log/req-opE2E-f4-c"), null);
        await seed("inventory/" + F4_ID, f4Doc(10));
        const mv = await post({ entity: "inventory", entityId: F4_ID, requestId: "req-opE2E-f4-d", deltas: { stock: 3 }, floors: {}, clamps: {},
            movements: [{ kind: "opening", qty: 3 }], clientTimestamp: "2026-12-08T10:00:00.000Z" }, undefined, "/recordDelta");
        assert.equal(mv.status, 400, JSON.stringify(mv.body));
        assert.equal(mv.body.error, "invalid-movement-kind");
        const hint = await post({ entity: "inventory", entityId: F4_ID, requestId: "req-opE2E-f4-e", deltas: { stock: 3 }, floors: {}, clamps: {},
            kindHint: "opening", clientTimestamp: "2026-12-08T10:00:00.000Z" }, undefined, "/recordDelta");
        assert.equal(hint.status, 400, JSON.stringify(hint.body));
        assert.equal(hint.body.error, "invalid-kind-hint");
        assert.equal((await read("inventory/" + F4_ID)).stock, 10, "stock untouched");
    } finally { await f4Wipe(); }
});

// ── P1 F4b (CI-only, written against the emulator, not run in the sandbox): the two shapes the app now sends ──
test("F4b: an addProduct operation that says opening derives ONE opening row; a replay adds none", async () => {
    const productBefore = await read(PRODUCT_COUNTER);
    const batchBefore = await counterSnapshot();
    const key = "addProduct:opE2E-f4b";
    let r = null;
    try {
        const body = addProductOp(key);
        body.ops[2].stockKind = "opening";
        r = await post(body);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const row = await read("stock_movements/" + key + "~2~m0");
        assert.deepEqual([row.kind, row.qty, row.productId, row.derived], ["opening", 4, r.body.results[0].id, true]);
        const again = await post(body);
        assert.equal(again.body.idempotentReplay, true);
        assert.equal(await read("stock_movements/" + key + "~2~m1"), null);
    } finally {
        await db.doc(T + "stock_movements/" + key + "~2~m0").delete();
        await wipeAddProduct(r, productBefore, batchBefore);
    }
});

test("F4b: an import batch books each create by its stockKind (opening, receipt)", async () => {
    const req = "req-opE2E-f4b-batch";
    const item = (id, stockKind) => ({ entityId: id, action: "create", before: null, after: { productId: id, name: id, stock: 6 }, stockKind: stockKind });
    const ids = ["opE2E-f4b-open", "opE2E-f4b-bought"];
    try {
        const r = await post({ entity: "inventory", requestId: req, items: [item(ids[0], "opening"), item(ids[1], "receipt")] }, undefined, "/recordMutationsBatch");
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal((await read("stock_movements/" + req + ":" + ids[0] + "~m0")).kind, "opening");
        assert.equal((await read("stock_movements/" + req + ":" + ids[1] + "~m0")).kind, "receipt");
    } finally {
        for (const id of ids) {
            await db.doc(T + "inventory/" + id).delete();
            await db.doc(T + "stock_movements/" + req + ":" + id + "~m0").delete();
            await db.doc(T + "audit_log/" + req + ":" + id).delete();
        }
    }
});

// RA2a (CI-only, written against the emulator, not run in the sandbox): the server role table on the real endpoints. fixture.secondIdToken is
// the seeded STAFF member, fixture.adminIdToken the seeded ADMIN. A refusal is 403 role-not-allowed with the document untouched and no audit row.
test("RA2a: a staff token cannot raise stock (recordDelta, a restock operation, a stock_batch create above zero); it can still lower stock in a sale", async () => {
    await seed("inventory/opE2E-ra-prd", { productId: "opE2E-ra-prd", name: "RA2a", stock: 10 });
    const stockOf = async () => (await read("inventory/opE2E-ra-prd")).stock;

    const viaDelta = await post({ entity: "inventory", entityId: "opE2E-ra-prd", requestId: "opE2E-ra-d1", deltas: { stock: 50 }, floors: {}, clamps: {}, clientTimestamp: "2026-12-03T10:00:00.000Z" },
                                fixture.secondIdToken, "/recordDelta");
    assert.equal(viaDelta.status, 403, JSON.stringify(viaDelta.body));
    assert.equal(viaDelta.body.error, "role-not-allowed");
    assert.equal(await stockOf(), 10, "stock untouched");

    const viaRestock = await post({ requestId: "restock:opE2E-ra-r1", opType: "restock", clientTimestamp: "2026-12-03T10:00:00.000Z", ops: [stockDelta("opE2E-ra-prd", 50)] }, fixture.secondIdToken);
    assert.equal(viaRestock.status, 403, JSON.stringify(viaRestock.body));
    assert.equal(await stockOf(), 10);

    const viaSale = await post(op("completeOrder:opE2E-ra-s1", [stockDelta("opE2E-ra-prd", 50)]), fixture.secondIdToken);
    assert.equal(viaSale.status, 403, "a raise hidden inside a completion is still a raise: " + JSON.stringify(viaSale.body));
    assert.equal(await stockOf(), 10);

    const batch = await post({ entity: "stock_batch", entityId: "opE2E-ra-b1", action: "create", requestId: "opE2E-ra-m1", before: null,
                               after: { batchId: "opE2E-ra-b1", productId: "opE2E-ra-prd", qtyReceived: 99, qtyRemaining: 99 }, clientTimestamp: "2026-12-03T10:00:00.000Z" },
                             fixture.secondIdToken, "/recordMutation");
    assert.equal(batch.status, 403, JSON.stringify(batch.body));
    assert.equal(await read("stock_batches/opE2E-ra-b1"), null, "no invented batch");

    // RA2b-1: a staff sale is the real shape: the caller's own pending order completed, stock lowered, a sale row of that order
    await rbSeedProfile();
    const s2 = await rbHonestSale("opE2E-ra-ord-s2", "opE2E-ra-prd", "opE2E-ra-bat", 4);
    const sale = await post(op("completeOrder:opE2E-ra-s2", s2), fixture.secondIdToken);
    assert.equal(sale.status, 200, "staff sales still work: " + JSON.stringify(sale.body));
    assert.equal(await stockOf(), 6);
    assert.equal((await read("orders/opE2E-ra-ord-s2")).status, "completed");
    await db.doc(T + "staff/" + RB_PROF).delete();

    const admin = await post({ requestId: "restock:opE2E-ra-r2", opType: "restock", clientTimestamp: "2026-12-03T10:00:00.000Z", ops: [stockDelta("opE2E-ra-prd", 5)] }, fixture.adminIdToken);
    assert.equal(admin.status, 200, "admin restock: " + JSON.stringify(admin.body));
    assert.equal(await stockOf(), 11);
    for (const id of ["restock:opE2E-ra-r2", "completeOrder:opE2E-ra-s2"]) for (const sfx of ["", "~0", "~1", "~2", "~3"]) await db.doc(T + "audit_log/" + id + sfx).delete().catch(() => {});
});

test("RA2a: a staff token cannot edit a product, write a staff doc, delete an order or use the import endpoint; the admin can edit the product", async () => {
    const prod = { productId: "opE2E-ra-prd2", name: "Before", price: 5 };
    const stf = { staffId: "opE2E-ra-stf", name: "Ravi", salary: 100 };
    await seed("inventory/opE2E-ra-prd2", prod);
    await seed("staff/opE2E-ra-stf", stf);
    await seed("orders/opE2E-ra-ord", { orderId: "opE2E-ra-ord", status: "pending" });
    const m = (entity, id, action, before, after, rid) => post({ entity: entity, entityId: id, action: action, requestId: rid, before: before, after: after, clientTimestamp: "2026-12-03T10:00:00.000Z" }, fixture.secondIdToken, "/recordMutation");

    let r = await m("inventory", "opE2E-ra-prd2", "update", prod, Object.assign({}, prod, { price: 0 }), "opE2E-ra-m2");
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal((await read("inventory/opE2E-ra-prd2")).price, 5, "price untouched");
    r = await m("staff", "opE2E-ra-stf", "update", stf, Object.assign({}, stf, { salary: 999999 }), "opE2E-ra-m3");
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal((await read("staff/opE2E-ra-stf")).salary, 100, "salary untouched");
    r = await m("order", "opE2E-ra-ord", "delete", { orderId: "opE2E-ra-ord", status: "pending" }, null, "opE2E-ra-m4");
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.ok(await read("orders/opE2E-ra-ord"), "order still there");
    r = await post({ entity: "order", requestId: "opE2E-ra-b2", items: [{ entityId: "opE2E-ra-ord2", action: "create", before: null, after: { orderId: "opE2E-ra-ord2" } }] }, fixture.secondIdToken, "/recordMutationsBatch");
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal(await read("orders/opE2E-ra-ord2"), null, "nothing imported");

    r = await post({ entity: "inventory", entityId: "opE2E-ra-prd2", action: "update", requestId: "opE2E-ra-m5", before: prod, after: Object.assign({}, prod, { price: 7 }), clientTimestamp: "2026-12-03T10:00:00.000Z" },
                   fixture.adminIdToken, "/recordMutation");
    assert.equal(r.status, 200, "admin edit: " + JSON.stringify(r.body));
    assert.equal((await read("inventory/opE2E-ra-prd2")).price, 7);
    await db.doc(T + "audit_log/opE2E-ra-m5").delete().catch(() => {});
});

// PR #243 review: the two wire answers the client's queue depends on.
test("OB1: a non-delete whose after is not an object is 400 invalid-after with nothing written", async () => {
    const prod = { productId: "opE2E-ob1-prd", name: "Kept", stock: 4 };
    await seed("inventory/opE2E-ob1-prd", prod);
    const r = await post({ entity: "inventory", entityId: "opE2E-ob1-prd", action: "update", requestId: "opE2E-ob1-m1",
        before: prod, after: null, clientTimestamp: "2026-12-30T10:00:00.000Z" }, null, "/recordMutation");
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.error, "invalid-after");
    assert.deepEqual(await read("inventory/opE2E-ob1-prd"), prod);
});

test("OB1: a bad token on recordDelta is 401 ok:false (the client must keep the delta queued)", async () => {
    const r = await post({ entity: "inventory", entityId: "opE2E-ob1-prd", deltas: { stock: -1 }, requestId: "opE2E-ob1-d1" },
        "not-a-token", "/recordDelta");
    assert.equal(r.status, 401, JSON.stringify(r.body));
    assert.deepEqual(r.body, { ok: false, error: "invalid-token" });
});

// ---- RA2b-1 (CI-only, written against the emulator, not run in the sandbox): seller binding and the completed-order guard ----
// fixture.secondIdToken is the seeded STAFF member (uid fixture.secondUid). The seeded fixture has NO staff profile for it, so each case
// links one (staff/opE2E-rb-prof, appUid = that uid) and removes it again. Refusals are 403 role-not-allowed with the docs untouched.
const RB_PROF = "opE2E-rb-prof";
async function rbSeedProfile() { await seed("staff/" + RB_PROF, { staffId: RB_PROF, name: "RB Staff", appUid: fixture.secondUid }); }
const rbOrder = (id, staffId, status) => ({ orderId: id, staffId: staffId, status: status });
const rbCompleteOp = (id) => ({ kind: "mutation", entity: "order", entityId: id, action: "update", before: rbOrder(id, RB_PROF, "pending"), after: rbOrder(id, RB_PROF, "completed") });
const rbMutate = (entity, id, action, before, after, rid, token) => post({ entity: entity, entityId: id, action: action, requestId: rid, before: before, after: after, clientTimestamp: "2026-12-09T10:00:00.000Z" }, token || fixture.secondIdToken, "/recordMutation");

test("RA2b-1: a staff token edits its OWN pending order and completes it; a colleague's order, a completed order, a reassignment and a plain-update completion are 403 with the order untouched", async () => {
    await rbSeedProfile();
    await seed("inventory/opE2E-rb-prd", { productId: "opE2E-rb-prd", name: "RB", stock: 10 });
    const mine = rbOrder("opE2E-rb-o1", RB_PROF, "pending"), theirs = rbOrder("opE2E-rb-o2", "opE2E-rb-other", "pending"), done = rbOrder("opE2E-rb-o3", RB_PROF, "completed");
    await seed("orders/opE2E-rb-o1", mine); await seed("orders/opE2E-rb-o2", theirs); await seed("orders/opE2E-rb-o3", done);
    try {
        let r = await rbMutate("order", "opE2E-rb-o1", "update", mine, Object.assign({}, mine, { notes: "n" }), "opE2E-rb-m1");
        assert.equal(r.status, 200, "own edit: " + JSON.stringify(r.body));
        const mineNow = await read("orders/opE2E-rb-o1");

        r = await rbMutate("order", "opE2E-rb-o2", "update", theirs, Object.assign({}, theirs, { notes: "x" }), "opE2E-rb-m2");
        assert.equal(r.status, 403, "a colleague's order: " + JSON.stringify(r.body)); assert.equal(r.body.error, "role-not-allowed");
        assert.deepEqual(await read("orders/opE2E-rb-o2"), theirs, "colleague's order untouched");
        r = await rbMutate("order", "opE2E-rb-o1", "update", mineNow, Object.assign({}, mineNow, { staffId: "opE2E-rb-other" }), "opE2E-rb-m3");
        assert.equal(r.status, 403, "handing the order over: " + JSON.stringify(r.body));
        r = await rbMutate("order", "opE2E-rb-o3", "update", done, Object.assign({}, done, { notes: "x" }), "opE2E-rb-m4");
        assert.equal(r.status, 403, "a completed order: " + JSON.stringify(r.body));
        assert.deepEqual(await read("orders/opE2E-rb-o3"), done, "completed order untouched");
        r = await rbMutate("order", "opE2E-rb-o1", "update", mineNow, Object.assign({}, mineNow, { status: "completed" }), "opE2E-rb-m5");
        assert.equal(r.status, 403, "completing by a plain update: " + JSON.stringify(r.body));
        assert.equal((await read("orders/opE2E-rb-o1")).status, "pending");

        const colleagueSale = await post(op("completeOrder:opE2E-rb-s0", [stockDelta("opE2E-rb-prd", -1),
            Object.assign(rbCompleteOp("opE2E-rb-o2"), { before: theirs, after: Object.assign({}, theirs, { status: "completed" }) })]), fixture.secondIdToken);
        assert.equal(colleagueSale.status, 403, "completing a colleague's order: " + JSON.stringify(colleagueSale.body));
        assert.equal((await read("inventory/opE2E-rb-prd")).stock, 10, "no stock moved");

        const s1 = await rbHonestSale("opE2E-rb-o1", "opE2E-rb-prd", "opE2E-rb-bat", 2, mineNow);
        const sale = await post(op("completeOrder:opE2E-rb-s1", s1), fixture.secondIdToken);
        assert.equal(sale.status, 200, "own completion: " + JSON.stringify(sale.body));
        assert.equal((await read("inventory/opE2E-rb-prd")).stock, 8);
        assert.equal((await read("orders/opE2E-rb-o1")).status, "completed");
        assert.equal((await read("transactions/tx-s-opE2E-rb-o1-1-0")).staffId, RB_PROF);
    } finally {
        for (const rel of ["staff/" + RB_PROF, "orders/opE2E-rb-o1", "orders/opE2E-rb-o2", "orders/opE2E-rb-o3", "inventory/opE2E-rb-prd",
                           "audit_log/opE2E-rb-m1", "audit_log/completeOrder:opE2E-rb-s1", "audit_log/completeOrder:opE2E-rb-s1~0", "audit_log/completeOrder:opE2E-rb-s1~1", "audit_log/completeOrder:opE2E-rb-s1~2", "audit_log/completeOrder:opE2E-rb-s1~3"])
            await db.doc(T + rel).delete().catch(() => {});
    }
});

test("RA2b-1: a staff login with no linked profile, and one on two profiles, is refused on an order write; a sale row sold by a colleague or a return row is refused", async () => {
    const o = rbOrder("opE2E-rb-o4", RB_PROF, "pending");
    await seed("orders/opE2E-rb-o4", o);
    try {
        let r = await rbMutate("order", "opE2E-rb-o4", "update", o, Object.assign({}, o, { notes: "x" }), "opE2E-rb-m6");
        assert.equal(r.status, 403, "no profile linked: " + JSON.stringify(r.body));
        await rbSeedProfile();
        await seed("staff/opE2E-rb-prof2", { staffId: "opE2E-rb-prof2", name: "RB Staff 2", appUid: fixture.secondUid });
        r = await rbMutate("order", "opE2E-rb-o4", "update", o, Object.assign({}, o, { notes: "x" }), "opE2E-rb-m7");
        assert.equal(r.status, 403, "one login on two profiles: " + JSON.stringify(r.body));
        assert.deepEqual(await read("orders/opE2E-rb-o4"), o, "order untouched");
        await db.doc(T + "staff/opE2E-rb-prof2").delete();
        r = await rbMutate("transaction", "opE2E-rb-tx2", "create", null, { txId: "opE2E-rb-tx2", kind: "return", staffId: RB_PROF, orderId: "opE2E-rb-o4" }, "opE2E-rb-m8");
        assert.equal(r.status, 403, "a return row: " + JSON.stringify(r.body));
        r = await rbMutate("transaction", "opE2E-rb-tx2", "create", null, { txId: "opE2E-rb-tx2", kind: "sale", staffId: "opE2E-rb-other", orderId: "opE2E-rb-o4" }, "opE2E-rb-m9");
        assert.equal(r.status, 403, "a colleague's sale row: " + JSON.stringify(r.body));
        assert.equal(await read("transactions/opE2E-rb-tx2"), null, "no ledger row written");
    } finally {
        for (const rel of ["staff/" + RB_PROF, "staff/opE2E-rb-prof2", "orders/opE2E-rb-o4"]) await db.doc(T + rel).delete().catch(() => {});
    }
});

test("RA2b-1: recordDelta on an order is refused for every role (the owner included), and no number is invented on the order", async () => {
    await seed("orders/opE2E-rb-o5", rbOrder("opE2E-rb-o5", RB_PROF, "pending"));
    try {
        for (const [i, token] of [fixture.idToken, fixture.adminIdToken, fixture.secondIdToken].entries()) {
            const r = await post({ entity: "order", entityId: "opE2E-rb-o5", requestId: "opE2E-rb-d" + i, deltas: { total: 5 }, floors: {}, clamps: {}, clientTimestamp: "2026-12-09T10:00:00.000Z" }, token, "/recordDelta");
            assert.equal(r.status, 403, JSON.stringify(r.body)); assert.equal(r.body.error, "role-not-allowed");
        }
        assert.equal((await read("orders/opE2E-rb-o5")).total, undefined, "no number invented on the order");
    } finally { await db.doc(T + "orders/opE2E-rb-o5").delete().catch(() => {}); }
});

test("PR #247 review: recordDelta on the emulator: a staff raising clamp, a text bound and a price delta change nothing; since RA2b-2 staff cannot lower either, the owner can", async () => {
    await seed("inventory/opE2E-rb-clamp", { productId: "opE2E-rb-clamp", name: "RB", stock: 5, price: 10 });
    const send = (rid, deltas, clamps, token) => post({ entity: "inventory", entityId: "opE2E-rb-clamp", requestId: rid, deltas: deltas, floors: {}, clamps: clamps, clientTimestamp: "2026-12-09T10:00:00.000Z" }, token || fixture.secondIdToken, "/recordDelta");
    try {
        let r = await send("opE2E-rb-c1", { stock: -1 }, { stock: 1000 });
        assert.equal(r.status, 403, JSON.stringify(r.body));
        r = await send("opE2E-rb-c2", { stock: -1 }, { stock: "1000" });
        assert.equal(r.status, 400, JSON.stringify(r.body)); assert.equal(r.body.error, "invalid-delta-bound");
        r = await send("opE2E-rb-c3", { price: -9 }, {});
        assert.equal(r.status, 403, JSON.stringify(r.body));
        let doc = await read("inventory/opE2E-rb-clamp");
        assert.deepEqual([doc.stock, doc.price], [5, 10], "nothing changed");
        r = await send("opE2E-rb-c4", { stock: -9 }, { stock: 0 });
        assert.equal(r.status, 403, "no order behind it: " + JSON.stringify(r.body));
        assert.equal((await read("inventory/opE2E-rb-clamp")).stock, 5);
        r = await send("opE2E-rb-c5", { stock: -9 }, { stock: 0 }, fixture.idToken);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal((await read("inventory/opE2E-rb-clamp")).stock, 0);
    } finally { await db.doc(T + "inventory/opE2E-rb-clamp").delete().catch(() => {}); }
});

// P1 S2e-2a (CI-only, written against the emulator, not run in the sandbox): the removeStock operation on the real endpoint.
const rmMove = (id, n, kind) => Object.assign(stockDelta(id, -n), { movements: [{ kind: kind || "theft", qty: -n, reason: "e2e missing from shelf" }] });
const rmOp = (rid, ops) => ({ requestId: rid, opType: "removeStock", clientTimestamp: "2026-12-31T10:00:00.000Z", ops: ops });
const rmRows = async (id) => (await db.collection(T + "stock_movements").where("productId", "==", id).get()).docs.map((d) => d.data());

test("S2e-2a: removeStock lowers stock and batch, books ONE costed row; a replay adds nothing", async () => {
    await seed("inventory/opE2E-rm-prd", { productId: "opE2E-rm-prd", name: "RM", stock: 10, price: 30 });
    await seed("stock_batches/opE2E-rm-bat", { batchId: "opE2E-rm-bat", productId: "opE2E-rm-prd", qtyRemaining: 10, unitCost: 30 });
    const body = rmOp("removeStock:opE2E-rm1", [batchDelta("opE2E-rm-bat", -3), rmMove("opE2E-rm-prd", 3)]);
    let r = await post(body);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await post(body);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await read("inventory/opE2E-rm-prd")).stock, 7);
    assert.equal((await read("stock_batches/opE2E-rm-bat")).qtyRemaining, 7);
    const rows = await rmRows("opE2E-rm-prd");
    assert.deepEqual(rows.map((x) => [x.kind, x.qty, x.valueAtCost, x.opType]), [["theft", -3, 90, "removeStock"]]);
    for (const d of (await db.collection(T + "stock_movements").where("productId", "==", "opE2E-rm-prd").get()).docs) await d.ref.delete();
});

test("S2e-2a: too many units, another product's batch and a staff token change nothing", async () => {
    await seed("inventory/opE2E-rm-no", { productId: "opE2E-rm-no", name: "RM", stock: 2, price: 30 });
    await seed("stock_batches/opE2E-rm-other", { batchId: "opE2E-rm-other", productId: "opE2E-rm-else", qtyRemaining: 5, unitCost: 1 });
    let r = await post(rmOp("removeStock:opE2E-rm2", [rmMove("opE2E-rm-no", 3)]));
    assert.equal(r.status, 409, JSON.stringify(r.body)); assert.equal(r.body.error, "insufficient-quantity");
    r = await post(rmOp("removeStock:opE2E-rm3", [batchDelta("opE2E-rm-other", -1), rmMove("opE2E-rm-no", 1)]));
    assert.equal(r.status, 400, JSON.stringify(r.body)); assert.equal(r.body.error, "invalid-removal");
    r = await post(rmOp("removeStock:opE2E-rm4", [rmMove("opE2E-rm-no", 1)]), fixture.secondIdToken);
    assert.equal(r.status, 403, JSON.stringify(r.body)); assert.equal(r.body.error, "role-not-allowed");
    r = await post({ entity: "inventory", entityId: "opE2E-rm-no", requestId: "opE2E-rm5", deltas: { stock: -1 }, floors: { stock: 0 }, clamps: {},
        movements: [{ kind: "theft", qty: -1, reason: "e2e side door" }], clientTimestamp: "2026-12-31T10:00:00.000Z" }, fixture.secondIdToken, "/recordDelta");
    assert.equal(r.status, 403, JSON.stringify(r.body));
    assert.equal((await read("inventory/opE2E-rm-no")).stock, 2);
    assert.equal((await read("stock_batches/opE2E-rm-other")).qtyRemaining, 5);
    assert.deepEqual(await rmRows("opE2E-rm-no"), []);
});

// ---- RV1: reopening a completed order as ONE operation, against real Firestore (design 2026-12-30-reopen-order-atomic-operation-design.md) ----
// Server half only: nothing in the app sends this yet. Each case seeds its own completed order, product and batch (prefix opE2E-rv) and wipes everything.

const RV_ORDER = "opE2E-rv-ord";
const rvLine = { productId: "opE2E-rv-prd", name: "RV item", price: 50, quantity: 2,
    consumption: [{ batchId: "opE2E-rv-bat", supplierId: "", qtyConsumed: 2, unitCost: 30 }] };
const rvOrderDoc = (over) => Object.assign({ orderId: RV_ORDER, customer: "opE2E Buyer", status: "completed", completionEpoch: 1, items: 2, total: 100,
    adjustments: [], products: [rvLine] }, over || {});
async function seedReopen(order) {
    await seed("orders/" + RV_ORDER, order || rvOrderDoc());
    await seed("inventory/opE2E-rv-prd", { productId: "opE2E-rv-prd", name: "RV item", stock: 5, price: 30 });
    await seed("stock_batches/opE2E-rv-bat", { batchId: "opE2E-rv-bat", productId: "opE2E-rv-prd", qtyRemaining: 1, qtyReceived: 3, unitCost: 30 });
}
function reopenOp(requestId, txId) {
    const after = rvOrderDoc({ status: "pending", products: [Object.assign({}, rvLine, { consumption: [] })] });
    return { requestId: requestId, opType: "reopenOrder", clientTimestamp: "2026-12-30T10:00:00.000Z", ops: [
        { kind: "delta", entity: "stock_batch", entityId: "opE2E-rv-bat", deltas: { qtyRemaining: 2 }, floors: {}, clamps: {} },
        { kind: "delta", entity: "inventory", entityId: "opE2E-rv-prd", deltas: { stock: 2 }, floors: {}, clamps: {},
          movements: [{ kind: "sales_return", qty: 2, reason: "Order reopened - order " + RV_ORDER }] },
        { kind: "mutation", entity: "transaction", entityId: txId, action: "create", before: null,
          after: { txId: txId, kind: "return", orderId: RV_ORDER, productId: "opE2E-rv-prd", quantity: -2, total: -100,
            reason: "reopened", note: "Completed by mistake" } },
        { kind: "mutation", entity: "order", entityId: RV_ORDER, action: "update", before: rvOrderDoc(), after: after }
    ] };
}
async function wipeReopen() {
    for (const id of ["transactions/opE2E-rv-tx1", "transactions/opE2E-rv-tx2", "orders/" + RV_ORDER,
                      "inventory/opE2E-rv-prd", "stock_batches/opE2E-rv-bat"]) await db.doc(T + id).delete();
    for (const coll of ["audit_log", "stock_movements"])
        for (const ref of await db.collection(T + coll).listDocuments()) if (ref.id.startsWith("reopenOrder:opE2E")) await ref.delete();
}

test("RV1: a reopenOrder restores batch and stock, writes the return row and reopens the order together; a replay changes nothing", async () => {
    try {
        await seedReopen();
        const r = await post(reopenOp("reopenOrder:opE2E-rv1", "opE2E-rv-tx1"));
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal((await read("stock_batches/opE2E-rv-bat")).qtyRemaining, 3);
        assert.equal((await read("inventory/opE2E-rv-prd")).stock, 7);
        assert.equal((await read("orders/" + RV_ORDER)).status, "pending");
        assert.equal((await read("transactions/opE2E-rv-tx1")).quantity, -2);
        const row = await read("stock_movements/reopenOrder:opE2E-rv1~1~m0");
        assert.deepEqual([row.kind, row.qty, row.opType], ["sales_return", 2, "reopenOrder"]);

        const again = await post(reopenOp("reopenOrder:opE2E-rv1", "opE2E-rv-tx1"));
        assert.equal(again.body.idempotentReplay, true);
        assert.equal((await read("inventory/opE2E-rv-prd")).stock, 7, "the stock moved once");
    } finally { await wipeReopen(); }
});

test("RV1: a second phone reopening the same order is 409 conflict and writes nothing, not even its stock", async () => {
    try {
        await seedReopen();
        assert.equal((await post(reopenOp("reopenOrder:opE2E-rv2", "opE2E-rv-tx1"))).status, 200);
        const r = await post(reopenOp("reopenOrder:opE2E-rv3", "opE2E-rv-tx2"));
        assert.equal(r.status, 409, JSON.stringify(r.body));
        assert.equal(r.body.error, "conflict");
        assert.equal((await read("inventory/opE2E-rv-prd")).stock, 7);
        assert.equal((await read("stock_batches/opE2E-rv-bat")).qtyRemaining, 3);
        assert.equal(await read("transactions/opE2E-rv-tx2"), null);
        assert.equal(await read("audit_log/reopenOrder:opE2E-rv3"), null);
    } finally { await wipeReopen(); }
});

test("RV1: shape on the real endpoint: a changed epoch, a short ledger, a blank reason and a missing movement are 400 invalid-reopen; staff is 403; nothing written", async () => {
    try {
        await seedReopen();
        const epoch = reopenOp("reopenOrder:opE2E-rv4", "opE2E-rv-tx1");
        epoch.ops[3].after.completionEpoch = 0;
        const short = reopenOp("reopenOrder:opE2E-rv5", "opE2E-rv-tx1");
        short.ops[2].after.quantity = -1;
        const noReason = reopenOp("reopenOrder:opE2E-rv7", "opE2E-rv-tx1");
        noReason.ops[2].after.note = "  ";
        const noMovement = reopenOp("reopenOrder:opE2E-rv8", "opE2E-rv-tx1");
        delete noMovement.ops[1].movements;
        for (const [body, index] of [[epoch, 3], [short, 3], [noReason, 2], [noMovement, 1]]) {
            const r = await post(body);
            assert.equal(r.status, 400, JSON.stringify(r.body));
            assert.deepEqual([r.body.error, r.body.opIndex], ["invalid-reopen", index]);
        }
        const staff = await post(reopenOp("reopenOrder:opE2E-rv6", "opE2E-rv-tx1"), fixture.secondIdToken);
        assert.equal(staff.status, 403, JSON.stringify(staff.body));
        assert.equal(staff.body.error, "role-not-allowed");
        assert.equal((await read("inventory/opE2E-rv-prd")).stock, 5);
        assert.equal((await read("orders/" + RV_ORDER)).status, "completed");
    } finally { await wipeReopen(); }
});

// ---- RV2: the ops the phone's planner builds (qml/helper/ReopenPlan.js), from documents read back from real Firestore ----
test("RV2: ReopenPlan's own ops are accepted by the real endpoint, every unit comes back and the ledger nets to zero", async () => {
    const { load, plain } = require("../../functions/test/testSupport/qmlHelpers");
    const RP = load("ReopenPlan.js"), OM = load("OrderMath.js");
    const oid = "opE2E-rp-ord", pid = "opE2E-rp-prd", bid = "opE2E-rp-bat", key = "reopenOrder:opE2E-rp1";
    const totals = (lines) => {
        const t = plain(OM.allocate({ products: lines })).totals;
        return { subtotal: t.gross, discount: t.discount, tax: t.tax, taxBreakdown: [], total: t.total, itemCount: t.itemCount };
    };
    const docs = ["orders/" + oid, "inventory/" + pid, "stock_batches/" + bid, "transactions/opE2E-rp-sale",
        "transactions/tx-r-reo-opE2E-rp1-0", "stock_batches/BAT-RPR-REO-opE2E-rp1-0"];
    try {
        const line = { productId: pid, name: "RP item", price: 33.33, quantity: 3, taxable: true, taxPercent: 18, discountType: "percent", discountValue: 7,
            consumption: [{ batchId: bid, supplierId: "", qtyConsumed: 2, unitCost: 10.5 }, { batchId: "opE2E-rp-gone", supplierId: "", qtyConsumed: 1, unitCost: 9 }] };
        const sale = plain(OM.allocate({ products: [line] })).perLine[0];
        const t = totals([line]);
        await seed(docs[0], { orderId: oid, customer: "E2E", status: "completed", completionEpoch: 1, adjustments: [], products: [line],
            subtotal: t.subtotal, discount: t.discount, tax: t.tax, taxBreakdown: [], total: t.total, items: 3 });
        await seed(docs[1], { productId: pid, name: "RP item", stock: 5, price: 20 });
        await seed(docs[2], { batchId: bid, productId: pid, qtyRemaining: 1, qtyReceived: 3, unitCost: 10.5 });
        await seed(docs[3], { txId: "opE2E-rp-sale", kind: "sale", orderId: oid, productId: pid, quantity: 3,
            net: sale.net, tax: sale.tax, discountShare: sale.discountShare });

        const p = plain(RP.build({ key: key, order: await read(docs[0]), status: "pending", reason: "Completed by mistake", changes: { customer: "E2E 2" },
            now: "2027-01-01T10:00:00.000Z", date: "2027-01-01", ledger: [await read(docs[3])], ledgerComplete: true, stockComplete: true,
            inventory: { [pid]: await read(docs[1]) }, batches: { [pid]: [await read(docs[2])] }, computeTotals: totals }));
        assert.equal(p.ok, true, JSON.stringify(p));
        const body = { requestId: p.key, opType: p.opType, clientTimestamp: "2027-01-01T10:00:00.000Z", ops: p.ops };
        const r = await post(body);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal(plain(RP.reflect(r.body.results)).ok, true);
        assert.equal((await read(docs[1])).stock, 8);
        assert.equal((await read(docs[2])).qtyRemaining, 3);
        assert.equal((await read(docs[5])).qtyRemaining, 1, "repair batch for the missing one");
        const order = await read(docs[0]);
        assert.deepEqual([order.status, order.customer, order.products[0].consumption], ["pending", "E2E 2", []]);
        const back = await read(docs[4]);
        for (const f of ["net", "tax", "discountShare"]) assert.ok(Math.abs(back[f] + sale[f]) < 1e-9, f);
        assert.equal((await post(body)).body.idempotentReplay, true);
        assert.equal((await read(docs[1])).stock, 8, "the stock moved once");
    } finally {
        for (const id of docs) await db.doc(T + id).delete();
        for (const coll of ["audit_log", "stock_movements"])
            for (const ref of await db.collection(T + coll).listDocuments()) if (ref.id.startsWith(key)) await ref.delete();
    }
});

// ---- RA2b-2 (CI-only, written against the emulator): what a staff completion contains, and supplier writes ----
// The exact shape the phone's CompletionPlan sends for one line, one batch, no tax or discount. Seeds the batch, and the order
// unless `stored` (the order as the server holds it now) is given.
async function rbHonestSale(orderId, productId, batchId, qty, stored) {
    const line = { productId: productId, name: "RB", quantity: qty, price: 10, taxable: false, taxPercent: 0, discountType: "flat", discountValue: 0, consumption: [] };
    const before = Object.assign({}, stored || rbOrder(orderId, RB_PROF, "pending"), { products: [line], items: qty, subtotal: qty * 10, discount: 0, tax: 0, total: qty * 10 });
    await seed("orders/" + orderId, before);
    await seed("stock_batches/" + batchId, { batchId: batchId, productId: productId, supplierId: "", qtyReceived: 50, qtyRemaining: 50, unitCost: 4 });
    const used = [{ batchId: batchId, supplierId: "", qtyConsumed: qty, unitCost: 4 }];
    const after = Object.assign({}, before, { status: "completed", completionEpoch: 1, products: [Object.assign({}, line, { consumption: used })] });
    const txId = "tx-s-" + orderId + "-1-0";
    createdPaths.add(T + "transactions/" + txId);
    return [batchDelta(batchId, -qty), stockDelta(productId, -qty),
        { kind: "mutation", entity: "order", entityId: orderId, action: "update", before: before, after: after },
        { kind: "mutation", entity: "transaction", entityId: txId, action: "create", before: null,
          after: { txId: txId, kind: "sale", staffId: RB_PROF, orderId: orderId, productId: productId, quantity: qty, unitPrice: 10,
                   net: qty * 10, tax: 0, discountShare: 0, total: qty * 10, consumption: used } }];
}

test("RA2b-2: a staff completion whose batch cost, sale amount or stock does not match its order is 403 with nothing written; the honest one then lands", async () => {
    await rbSeedProfile();
    await seed("inventory/opE2E-r2-prd", { productId: "opE2E-r2-prd", name: "R2", stock: 10 });
    try {
        const honest = await rbHonestSale("opE2E-r2-o1", "opE2E-r2-prd", "opE2E-r2-bat", 3);
        const tampered = [
            ["cost", (ops) => { ops[2].after.products[0].consumption[0].unitCost = 0; ops[3].after.consumption[0].unitCost = 0; }],
            ["sale amount", (ops) => { ops[3].after.net = 999; }],
            ["stock", (ops) => { ops[1].deltas.stock = -1; }]
        ];
        for (const [i, [label, edit]] of tampered.entries()) {
            const ops = JSON.parse(JSON.stringify(honest));
            edit(ops);
            const r = await post(op("completeOrder:opE2E-r2-bad" + i, ops), fixture.secondIdToken);
            assert.equal(r.status, 403, label + ": " + JSON.stringify(r.body));
            assert.equal(r.body.error, "role-not-allowed", label);
        }
        assert.equal((await read("inventory/opE2E-r2-prd")).stock, 10);
        assert.equal((await read("stock_batches/opE2E-r2-bat")).qtyRemaining, 50);
        assert.equal((await read("orders/opE2E-r2-o1")).status, "pending");
        assert.equal(await read("transactions/tx-s-opE2E-r2-o1-1-0"), null);

        const r = await post(op("completeOrder:opE2E-r2-good", honest), fixture.secondIdToken);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.equal((await read("stock_batches/opE2E-r2-bat")).qtyRemaining, 47);
        assert.equal((await read("orders/opE2E-r2-o1")).status, "completed");
    } finally {
        const rels = ["staff/" + RB_PROF, "inventory/opE2E-r2-prd"];
        for (let i = 0; i < 4; i++) rels.push("audit_log/completeOrder:opE2E-r2-good~" + i);
        rels.push("audit_log/completeOrder:opE2E-r2-good");
        for (const rel of rels) await db.doc(T + rel).delete().catch(() => {});
    }
});

test("RA2b-2: a staff token cannot create, rename or delete a supplier, and cannot lower a batch outside a sale", async () => {
    const sup = { supplierId: "opE2E-r2-sup", name: "Kept" };
    await seed("suppliers/opE2E-r2-sup", sup);
    await seed("stock_batches/opE2E-r2-bat2", { batchId: "opE2E-r2-bat2", productId: "x", qtyRemaining: 5, qtyReceived: 5, unitCost: 4 });
    try {
        let r = await rbMutate("supplier", "opE2E-r2-sup2", "create", null, { supplierId: "opE2E-r2-sup2", name: "New" }, "opE2E-r2-m1");
        assert.equal(r.status, 403, JSON.stringify(r.body));
        r = await rbMutate("supplier", "opE2E-r2-sup", "update", sup, { supplierId: "opE2E-r2-sup", name: "Renamed" }, "opE2E-r2-m2");
        assert.equal(r.status, 403, JSON.stringify(r.body));
        r = await rbMutate("supplier", "opE2E-r2-sup", "delete", sup, null, "opE2E-r2-m3");
        assert.equal(r.status, 403, JSON.stringify(r.body));
        assert.deepEqual(await read("suppliers/opE2E-r2-sup"), sup);
        assert.equal(await read("suppliers/opE2E-r2-sup2"), null);
        r = await post({ entity: "stock_batch", entityId: "opE2E-r2-bat2", requestId: "opE2E-r2-d1", deltas: { qtyRemaining: -5 }, floors: {}, clamps: {},
                         clientTimestamp: "2026-12-31T10:00:00.000Z" }, fixture.secondIdToken, "/recordDelta");
        assert.equal(r.status, 403, JSON.stringify(r.body));
        assert.equal((await read("stock_batches/opE2E-r2-bat2")).qtyRemaining, 5);
    } finally {
        for (const rel of ["suppliers/opE2E-r2-sup", "stock_batches/opE2E-r2-bat2"]) await db.doc(T + rel).delete().catch(() => {});
    }
});

// RA2c: one login on one staff profile, on real Firestore (the holder lookup is a query inside the transaction).
test("staffLink moves a login atomically, and no write path can put it on a second profile", async () => {
    const prof = (id, appUid) => Object.assign({ staffId: id, name: id }, appUid ? { appUid: appUid } : {});
    const linkOp = (id, before, after) => ({ kind: "mutation", entity: "staff", entityId: id, action: "update", before: before, after: after });
    const link = (key, ops) => post({ requestId: "staffLink:opE2E-" + key, opType: "staffLink", ops: ops, clientTimestamp: "2027-01-01T00:00:00.000Z" });
    await seed("staff/opE2E-s1", prof("opE2E-s1", "opE2E-login"));
    await seed("staff/opE2E-s2", prof("opE2E-s2"));
    await seed("staff/opE2E-s3", prof("opE2E-s3"));

    const moved = await link("move", [linkOp("opE2E-s1", prof("opE2E-s1", "opE2E-login"), prof("opE2E-s1")),
        linkOp("opE2E-s2", prof("opE2E-s2"), prof("opE2E-s2", "opE2E-login"))]);
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal((await read("staff/opE2E-s1")).appUid, undefined);
    assert.equal((await read("staff/opE2E-s2")).appUid, "opE2E-login");

    const second = await link("second", [linkOp("opE2E-s3", prof("opE2E-s3"), prof("opE2E-s3", "opE2E-login"))]);
    assert.equal(second.status, 409);
    assert.equal(second.body.error, "staff-link-taken");

    const single = await post({ requestId: "opE2E-sl-single", entity: "staff", entityId: "opE2E-s3", action: "update",
        before: prof("opE2E-s3"), after: prof("opE2E-s3", "opE2E-login"), clientTimestamp: "2027-01-01T00:00:00.000Z" }, null, "/recordMutation");
    assert.equal(single.status, 409);
    assert.equal(single.body.conflict, true);
    assert.equal((await read("staff/opE2E-s3")).appUid, undefined);
});

// KNOWN-ISSUES 318: the planner the app runs, sent to the real endpoint. Members read audit_log and activity_log.
test("S2e-2: a planned removal keeps its reason on the movement row only", async () => {
    const { load, plain } = require("../../functions/test/testSupport/qmlHelpers");
    const plan = plain(load("RemoveStockPlan.js").build({ key: "removeStock:opE2E-rm5", productId: "opE2E-rm-why", productName: "RM why",
        stock: 5, batches: [], kind: "theft", qty: 1, reason: "SECRET-e2e-note" }));
    assert.equal(plan.ok, true, JSON.stringify(plan));
    const act = "activity_log/" + plan.ops[plan.ops.length - 1].entityId;
    createdPaths.add(T + act);
    await seed("inventory/opE2E-rm-why", { productId: "opE2E-rm-why", name: "RM why", stock: 5, price: 30 });
    const r = await post(rmOp(plan.key, plan.ops));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.doesNotMatch(JSON.stringify(await read(act)), /SECRET-e2e-note/);
    const audits = (await db.collection(T + "audit_log").listDocuments()).filter((d) => d.id.startsWith(plan.key));
    assert.ok(audits.length > 1, "marker and per-op entries");
    for (const ref of audits) assert.doesNotMatch(JSON.stringify((await ref.get()).data()), /SECRET-e2e-note/, ref.id);
    const rows = await rmRows("opE2E-rm-why");
    assert.deepEqual(rows.map((x) => x.reason), ["SECRET-e2e-note"]);
    for (const d of (await db.collection(T + "stock_movements").where("productId", "==", "opE2E-rm-why").get()).docs) await d.ref.delete();
});

