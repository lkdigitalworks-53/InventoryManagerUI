"use strict";

// Seeds a minimal tenant + membership + auth user directly into the
// Firebase Local Emulator Suite (Firestore + Auth), then mints a real
// (emulator-signed) ID token for that user and writes it — plus the ids
// the QML e2e test needs — to test/e2e/.fixture.json.
//
// Must run BEFORE qmltestrunner, inside the same `firebase emulators:exec`
// invocation that starts firestore+auth+functions — see
// .github/workflows/checks.yml's e2e-tests job, or run locally with:
//   firebase emulators:exec --only firestore,auth,functions \
//     "node test/e2e/seed.js && qmltestrunner -input test/e2e -platform offscreen"
//
// NOT RUN IN THIS SANDBOX before its first real CI attempt — no network
// egress here to Firebase's emulator distribution, so the emulator-facing
// parts (everything past the two env-var guards below) are still only
// verified by matching documented Local Emulator Suite conventions, not by
// executing them. First real CI run (2026-08-10) failed with
// "admin.firestore is not a function" — firebase-admin@14.x dropped the
// namespaced compat API (admin.firestore()/admin.auth()) entirely in favor
// of modular imports; fixed by switching to firebase-admin/app,
// firebase-admin/firestore, firebase-admin/auth. That fix was reproducible
// in the sandbox (a pure require()-shape issue, no emulator needed) and is
// applied below. Still unverified: the Auth-emulator token exchange itself,
// and whether `firebase emulators:exec` propagates
// FIREBASE_AUTH_EMULATOR_HOST to this script as documented.

const fs = require("node:fs");
const path = require("node:path");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");

const PROJECT_ID = "inventorymanager-48392"; // MUST match FirebaseService.qml's
                                              // hardcoded projectId — the emulator
                                              // namespaces data by projectId, and
                                              // the QML client can't override that,
                                              // only which host it talks to.
const TENANT_ID = "e2e-tenant";
const TEST_UID = "e2e-owner";
const SECOND_UID = "e2e-staff";
const ADMIN_UID = "e2e-admin";
const SUPPLIER_ID = "SUP-001";
const SUPPLIER_NAME = "E2E Supplier";
const AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || "";

if (!process.env.FIRESTORE_EMULATOR_HOST) {
    console.error("seed.js: FIRESTORE_EMULATOR_HOST is not set — refusing to run " +
                   "against what might be real Firestore.");
    process.exit(1);
}
if (!AUTH_EMULATOR_HOST) {
    console.error("seed.js: FIREBASE_AUTH_EMULATOR_HOST is not set — refusing to run " +
                   "against what might be real Firebase Auth.");
    process.exit(1);
}

const app = initializeApp({ projectId: PROJECT_ID });
const auth = getAuth(app);
const db = getFirestore(app);

async function mintIdToken(uid) {
    // Admin SDK can only mint a *custom* token. Exchanging it for a real ID
    // token that Cloud Functions' verifyIdToken() and the Firestore
    // emulator's rules evaluation will both accept is done via the Auth
    // emulator's identitytoolkit-compatible REST endpoint — documented
    // Local Emulator Suite behavior; any non-empty string works as the API
    // key, the emulator doesn't check it.
    const customToken = await auth.createCustomToken(uid);
    const url = "http://" + AUTH_EMULATOR_HOST
        + "/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key";
    const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: customToken, returnSecureToken: true })
    });
    if (!res.ok) {
        throw new Error("signInWithCustomToken failed: " + res.status + " " + await res.text());
    }
    const data = await res.json();
    return data.idToken;
}

async function main() {
    await auth.createUser({ uid: TEST_UID, email: "e2e@example.com" })
        .catch((e) => {
            if (e.code !== "auth/uid-already-exists") throw e;
        });

    await db.doc("users/" + TEST_UID).set({
        tenantId: TENANT_ID,
        tenantName: "E2E Test Co",
        role: "owner",
        name: "E2E Owner"
    });
    await db.doc("tenants/" + TENANT_ID).set({
        ownerId: TEST_UID,
        name: "E2E Test Co"
    });
    await db.doc("tenants/" + TENANT_ID + "/members/" + TEST_UID).set({
        uid: TEST_UID,
        role: "owner",
        status: "active",
        name: "E2E Owner"
    });
    // Pre-seeded so the pilot's addProduct() call resolves the supplier
    // name synchronously (InventoryStore._resolveSupplierId ->
    // SupplierStore.findByName) instead of also exercising supplier
    // creation through the gateway — keeps the pilot scoped to inventory
    // CRUD only, per the approved spec.
    await db.doc("tenants/" + TENANT_ID + "/suppliers/" + SUPPLIER_ID).set({
        supplierId: SUPPLIER_ID,
        name: SUPPLIER_NAME
    });

    // Second identity, for genuine multi-user scenarios (e.g.
    // tst_OrdersStoreE2E.qml's conflict test) -- a real second Auth user
    // and tenant member, not two requests from the same session standing
    // in for one.
    await auth.createUser({ uid: SECOND_UID, email: "e2e-staff@example.com" })
        .catch((e) => {
            if (e.code !== "auth/uid-already-exists") throw e;
        });

    await db.doc("users/" + SECOND_UID).set({
        tenantId: TENANT_ID,
        tenantName: "E2E Test Co",
        role: "staff",
        name: "E2E Staff"
    });
    await db.doc("tenants/" + TENANT_ID + "/members/" + SECOND_UID).set({
        uid: SECOND_UID,
        role: "staff",
        status: "active",
        name: "E2E Staff"
    });

    // Third identity (RA2a): an ADMIN, for the conflict tests whose "other user" must write something the server now reserves to owner/admin
    // (a product update, a staff-doc update, a stock_batch create above zero). The staff identity above stays staff on purpose: it is what the
    // role-gate E2E cases use to prove the refusals.
    await auth.createUser({ uid: ADMIN_UID, email: "e2e-admin@example.com" })
        .catch((e) => {
            if (e.code !== "auth/uid-already-exists") throw e;
        });
    await db.doc("users/" + ADMIN_UID).set({ tenantId: TENANT_ID, tenantName: "E2E Test Co", role: "admin", name: "E2E Admin" });
    await db.doc("tenants/" + TENANT_ID + "/members/" + ADMIN_UID).set({ uid: ADMIN_UID, role: "admin", status: "active", name: "E2E Admin" });

    const idToken = await mintIdToken(TEST_UID);
    const adminIdToken = await mintIdToken(ADMIN_UID);
    const secondIdToken = await mintIdToken(SECOND_UID);

    const fixture = {
        idToken: idToken,
        uid: TEST_UID,
        secondIdToken: secondIdToken,
        secondUid: SECOND_UID,
        adminIdToken: adminIdToken,
        adminUid: ADMIN_UID,
        tenantId: TENANT_ID,
        supplierId: SUPPLIER_ID,
        supplierName: SUPPLIER_NAME
    };
    const outPath = path.join(__dirname, ".fixture.json");
    fs.writeFileSync(outPath, JSON.stringify(fixture, null, 2));
    console.log("seed.js: wrote", outPath);
}

main().catch((e) => {
    console.error("seed.js failed:", e);
    process.exit(1);
});
