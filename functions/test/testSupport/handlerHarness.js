"use strict";

// Test harness for functions/index.js's exported HTTPS handlers.
//
// Why this exists: functions/test/*.test.js so far only covers functions/lib/
// *.js -- pure, dependency-injected logic. index.js itself (auth, request
// validation wiring, and critically the translation from a lib/ result
// object into the actual HTTP response body) had ZERO test coverage until
// this file. That untested seam is exactly where Skill 43's bug lived: a
// value (`conflict: true`) was computed correctly one function down, and
// silently dropped when index.js built the response body by hand. This
// harness exists to make that seam testable without needing a live Firebase
// emulator (this sandbox has no network access to one -- see CHECKPOINT.md).
//
// How it works: functions/index.js calls `admin.initializeApp()` and
// `require("./lib/gatewayLogic")` etc. at MODULE LOAD time, and calls
// `admin.auth()` / `getFirestore()` per request. Node's CommonJS require
// cache is keyed by each dependency's resolved absolute file path, so
// installing fake exports into `require.cache` for those exact paths BEFORE
// requiring index.js makes index.js transparently pick up the fakes -- no
// changes to index.js itself needed. `mockState` is left mutable so each
// test can reconfigure auth/Firestore-doc/GatewayLogic-result behavior
// before invoking a handler; index.js itself is only ever required once
// (module-level code, like admin.initializeApp(), only needs to run once).
//
// Deliberately mocks each lib/ module's *Firestore-writing exported
// functions* (GatewayLogic.applyMutation/applyDelta, BatchMutationLogic.
// applyMutationsBatch, LockLogic.acquireLock/releaseLock) rather than simulating a real
// Firestore transaction for each -- every one of those lib/ modules'
// Firestore-writing AND pure-validation functions already has its own
// dedicated, passing test file (gatewayLogic.test.js, batchMutationLogic.
// test.js, lockLogic.test.js). Re-deriving their
// correctness here would duplicate coverage without adding any. This
// harness's job is index.js's own logic: auth, deriveContext, request-body
// wiring, and -- the one that matters most -- building the HTTP response
// from whatever a lib/ function hands back. Each lib/ module's *pure*
// functions (validateMutationRequest, validateAcquireRequest, ...) are left REAL (not
// mocked) for exactly the same reason recordMutation's existing tests
// leave GatewayLogic.validateMutationRequest real: they're cheap to run,
// already correct, and exercising them for real here catches any future
// drift in how index.js calls them.
//
// computeAnalysis and provisionMember are different: their logic
// (readAllPaged's pagination, the product/supplier/order lookup-map
// builders, canAssignRole, findOrCreateAuthUser, the provisioning
// transaction) lives directly in index.js itself, in no lib/ file, and had
// no coverage anywhere before this file. For those two, this harness
// provides a small in-memory Firestore substitute (`collection().get()`
// with real orderBy/limit/startAfter cursor semantics, plus
// `runTransaction`) so that logic is exercised for real rather than
// stubbed out -- there is no lower layer to delegate correctness to.

const httpMocks = require("node-mocks-http");

function resolveFromFunctionsRoot(moduleId) {
    return require.resolve(moduleId, { paths: [__dirname + "/../.."] });
}

function installMocks() {
    const adminPath = resolveFromFunctionsRoot("firebase-admin");
    const firestorePath = resolveFromFunctionsRoot("firebase-admin/firestore");
    const gatewayLogicPath = require.resolve("../../lib/gatewayLogic");
    const batchMutationLogicPath = require.resolve("../../lib/batchMutationLogic");
    const operationLogicPath = require.resolve("../../lib/operationLogic");
    const lockLogicPath = require.resolve("../../lib/lockLogic");

    const mockState = {
        verifyIdToken: async () => { throw new Error("mockState.verifyIdToken not configured for this test"); },
        docs: {}, // path -> plain data object (undefined/missing = "does not exist")
        collections: {}, // path -> [{ id, data }] ordered array, for readAllPaged (computeAnalysis)
        setCalls: [], // { path, data, opts } for every doc.set()/txn.set(), any collection -- assertion aid
        countCalls: [], // collPath for every collection(...).count().get() (D-R3)
        countError: null, // when set, count().get() throws this
        countValue: null, // when a number, count().get() answers it instead of the seeded length
        countHang: false, // when true, count().get() never settles (a hung aggregation)
        collectionGetCalls: [], // collPath for every collection(...).get() actually executed
        firestoreDbIds: [], // databaseId passed to every getFirestore(app, databaseId) call (scopedDb env resolution)
        collectionGetError: null, // when set, every collection(...).get() throws this (computeAnalysis 500 path)
        applyMutationResult: null,
        applyDeltaResult: null,
        lastApplyDeltaParams: null,
        applyMutationsBatchResult: null,
        applyOperationResult: null,
        lastApplyOperationParams: null,
        acquireLockResult: null,
        acquireLockError: null,
        acquireLockCalls: [],
        releaseLockResult: { ok: true },
        releaseLockError: null,
        releaseLockCalls: [],
        runTransactionError: null, // provisionMember's db.runTransaction() failing
        // admin.storage() mock for uploadProductPhoto/deleteProductPhoto (2026-09-21 photos
        // feature). storageFiles: path -> Buffer (what was actually .save()'d), so a test can
        // assert on real content, not just call count. storageSaveCalls/storageDeleteCalls:
        // [{path, contentType?}] in call order. storageSaveError/storageDeleteError: when set,
        // every bucket.file(...).save()/.delete() throws it (tests the write-failed and the
        // best-effort-delete-swallows-errors paths without needing per-path granularity).
        storageFiles: {},
        storageSaveCalls: [],
        storageDeleteCalls: [],
        storageSaveError: null,
        storageDeleteError: null,
        // PH3 (2026-10-03). onStorageSave(path): optional hook run inside every bucket.file().save(),
        // lets a test change Firestore state "between" the upload preflight and the transaction.
        // storageDeleteFilesCalls: [{prefix, force}] for bucket.deleteFiles; storageDeleteFilesError
        // makes it throw. docDeleteCalls/docDeleteError: DocumentReference.delete() (marker removal).
        // applyMutationCalls: the params object recordMutation handed to GatewayLogic.applyMutation.
        onStorageSave: null,
        storageDeleteFilesCalls: [],
        storageDeleteFilesError: null,
        onStorageDeleteFiles: null, // PH3b: optional hook run inside every bucket.deleteFiles(), before the error check
        docDeleteCalls: [],
        docDeleteError: null,
        applyMutationCalls: [],
        // PH3b S-B (2026-10-05). docUpdateCalls: [{path, patch}] for DocumentReference.update();
        // update() rejects NOT_FOUND (code 5) on a missing doc like the real SDK (the P3 regression
        // relies on it); docUpdateError makes it throw. collectionGroupCalls: [{db, group, limit,
        // afterPath}] one per executed query. collectionGroupErrors: {databaseId: Error} makes that
        // database's collectionGroup().get() throw (env-level failure). docDb: {docPath: databaseId}
        // says which database holds a doc for collectionGroup scans; a path NOT listed is treated
        // as being in "test" (every other handler test uses env "test"). mockState.docs itself stays
        // ONE store shared by all databases (doc()/collection() do not look at the database id).
        docUpdateCalls: [],
        docUpdateError: null,
        collectionGroupCalls: [],
        collectionGroupErrors: {},
        docDb: {},
        // BC1 (2026-10-05): db.batch() write batches used by the product-delete batch sweep.
        // batchCommits: [[{type:"delete"|"set", path, data?}]] one entry per committed batch, in
        // order. batchCommitError: when set, every wb.commit() throws it (nothing is applied).
        batchCommits: [],
        batchCommitError: null,
        storageBucketError: null, // admin.storage().bucket() itself throwing (handler sweep catch path)
        // admin.auth() extensions needed by provisionMember. Same
        // "throw until configured" default as verifyIdToken above, so a
        // test that forgets to configure one fails loudly, not silently.
        getUserByEmail: async () => { throw Object.assign(new Error("no such user"), { code: "auth/user-not-found" }); },
        getUser: async () => { throw Object.assign(new Error("no such user"), { code: "auth/user-not-found" }); },
        createUser: async () => { throw new Error("mockState.createUser not configured for this test"); },
        // S2f-1 (2026-10-25): deriveContext logs one structured warning per refusal. The stub below
        // captures them here ([{msg, ...fields}]) so tests can assert the reason and the CI log stays
        // quiet. Tests that care clear it themselves (mockState.logWarnings.length = 0).
        logWarnings: [],
        // Slice 1 follow-up: deriveContextSafe logs one logger.error when the membership read throws.
        logErrors: []
    };
    require(resolveFromFunctionsRoot("firebase-functions/logger")).warn = (msg, data) => {
        mockState.logWarnings.push(Object.assign({ msg: msg }, data));
    };
    require(resolveFromFunctionsRoot("firebase-functions/logger")).error = (msg, data) => {
        mockState.logErrors.push(Object.assign({ msg: msg }, data));
    };

    function _writeDoc(docPath, data, opts) {
        if (opts && opts.merge && mockState.docs[docPath] !== undefined) {
            mockState.docs[docPath] = Object.assign({}, mockState.docs[docPath], data);
        } else {
            mockState.docs[docPath] = data;
        }
        mockState.setCalls.push({ path: docPath, data: data, opts: opts || null });
    }

    function docRef(docPath) {
        return {
            path: docPath,
            get: async () => {
                const data = mockState.docs[docPath];
                return { exists: data !== undefined, data: () => data };
            },
            set: async (data, opts) => _writeDoc(docPath, data, opts),
            update: async (patch) => {
                mockState.docUpdateCalls.push({ path: docPath, patch: patch });
                if (mockState.docUpdateError) throw mockState.docUpdateError;
                if (mockState.docs[docPath] === undefined) {
                    throw Object.assign(new Error("5 NOT_FOUND: No document to update: " + docPath), { code: 5 });
                }
                mockState.docs[docPath] = Object.assign({}, mockState.docs[docPath], patch);
            },
            delete: async () => {
                mockState.docDeleteCalls.push(docPath);
                if (mockState.docDeleteError) throw mockState.docDeleteError;
                delete mockState.docs[docPath];
            }
        };
    }

    // Minimal query builder covering exactly what readAllPaged (computeAnalysis)
    // needs: .orderBy(...).limit(n) then repeated .startAfter(lastDoc).get()
    // cursor pagination, keyed on doc id (matches readAllPaged's own
    // `lastDoc = snap.docs[snap.docs.length - 1]` / `startAfter(lastDoc)` usage).
    function collectionQuery(collPath, state) {
        return {
            orderBy: () => collectionQuery(collPath, state),
            // BC1: single-field equality filter only (what the batch sweep uses), applied to the
            // mockState.collections array for this path.
            where: (field, op, value) => {
                if (op !== "==") throw new Error("harness where(): only == is supported");
                return collectionQuery(collPath, Object.assign({}, state, { where: (state.where || []).concat([[field, value]]) }));
            },
            limit: (n) => collectionQuery(collPath, Object.assign({}, state, { limit: n })),
            // Aggregation: collection().count().get() -> snap.data().count. Reads NO documents, so it is
            // recorded in countCalls, never in collectionGetCalls. mockState.countValue overrides the
            // answer (a ledger too long to seed); countError makes it throw.
            count: () => ({
                get: async () => {
                    mockState.countCalls.push(collPath);
                    if (mockState.countHang) return new Promise(() => {});
                    if (mockState.countError) throw mockState.countError;
                    const n = mockState.countValue !== null ? mockState.countValue : (mockState.collections[collPath] || []).length;
                    return { data: () => ({ count: n }) };
                }
            }),
            startAfter: (afterDoc) => collectionQuery(collPath, Object.assign({}, state, { afterId: afterDoc.id })),
            get: async () => {
                mockState.collectionGetCalls.push(collPath);
                if (mockState.collectionGetError) throw mockState.collectionGetError;
                let all = mockState.collections[collPath] || [];
                for (const w of (state.where || [])) {
                    all = all.filter((d) => d.data && d.data[w[0]] === w[1]);
                }
                let startIdx = 0;
                if (state.afterId !== undefined) {
                    const idx = all.findIndex((d) => d.id === state.afterId);
                    startIdx = idx >= 0 ? idx + 1 : 0;
                }
                const limit = state.limit || all.length;
                const page = all.slice(startIdx, startIdx + limit);
                return {
                    empty: page.length === 0,
                    size: all.length,
                    docs: page.map((d) => ({ id: d.id, data: () => d.data }))
                };
            }
        };
    }

    // Minimal collection-group query for PH3b's marker read: .limit(n) and .startAfter(snapshot)
    // then .get(). Default order is document path (no orderBy, like the real default). Matches any
    // doc whose parent collection id is `groupId`, at any depth, and scopes by docDb (see above).
    function collectionGroupQuery(databaseId, groupId, state) {
        return {
            limit: (n) => collectionGroupQuery(databaseId, groupId, Object.assign({}, state, { limit: n })),
            startAfter: (snap) => collectionGroupQuery(databaseId, groupId, Object.assign({}, state, { afterPath: snap.ref.path })),
            get: async () => {
                mockState.collectionGroupCalls.push({
                    db: databaseId, group: groupId, limit: state.limit || null, afterPath: state.afterPath || null
                });
                const failure = mockState.collectionGroupErrors[databaseId];
                if (failure) throw failure;
                let paths = Object.keys(mockState.docs).filter((pth) => {
                    const segs = pth.split("/");
                    return segs.length >= 2 && segs[segs.length - 2] === groupId &&
                        (mockState.docDb[pth] || "test") === databaseId;
                }).sort();
                if (state.afterPath !== undefined) paths = paths.filter((pth) => pth > state.afterPath);
                const page = state.limit ? paths.slice(0, state.limit) : paths;
                return {
                    empty: page.length === 0,
                    size: page.length,
                    docs: page.map((pth) => ({
                        id: pth.slice(pth.lastIndexOf("/") + 1),
                        ref: { path: pth },
                        data: () => mockState.docs[pth]
                    }))
                };
            }
        };
    }

    require.cache[adminPath] = {
        id: adminPath, filename: adminPath, loaded: true,
        exports: {
            initializeApp: () => {},
            app: () => ({}),
            auth: () => ({
                verifyIdToken: (token) => mockState.verifyIdToken(token),
                getUserByEmail: (email) => mockState.getUserByEmail(email),
                getUser: (uid) => mockState.getUser(uid),
                createUser: (opts) => mockState.createUser(opts)
            }),
            storage: () => ({
                bucket: () => {
                    if (mockState.storageBucketError) throw mockState.storageBucketError;
                    return {
                    deleteFiles: async (opts) => {
                        mockState.storageDeleteFilesCalls.push({ prefix: opts && opts.prefix, force: opts && opts.force });
                        if (mockState.onStorageDeleteFiles) mockState.onStorageDeleteFiles(opts && opts.prefix);
                        if (mockState.storageDeleteFilesError) throw mockState.storageDeleteFilesError;
                        for (const key of Object.keys(mockState.storageFiles)) {
                            if (opts && opts.prefix && key.startsWith(opts.prefix)) delete mockState.storageFiles[key];
                        }
                    },
                    file: (filePath) => ({
                        save: async (buf, opts) => {
                            if (mockState.storageSaveError) throw mockState.storageSaveError;
                            mockState.storageSaveCalls.push({ path: filePath, contentType: opts && opts.contentType });
                            mockState.storageFiles[filePath] = buf;
                            if (mockState.onStorageSave) mockState.onStorageSave(filePath);
                        },
                        delete: async () => {
                            mockState.storageDeleteCalls.push({ path: filePath });
                            if (mockState.storageDeleteError) throw mockState.storageDeleteError;
                            delete mockState.storageFiles[filePath];
                        }
                    })
                    };
                }
            })
        }
    };

    require.cache[firestorePath] = {
        id: firestorePath, filename: firestorePath, loaded: true,
        exports: {
            getFirestore: (app, databaseId) => (mockState.firestoreDbIds.push(databaseId), {
                doc: docRef,
                collection: (collPath) => collectionQuery(collPath, {}),
                collectionGroup: (groupId) => collectionGroupQuery(databaseId || "(default)", groupId, {}),
                batch: () => {
                    const ops = [];
                    return {
                        delete: (ref) => { ops.push({ type: "delete", path: ref.path }); },
                        set: (ref, data) => { ops.push({ type: "set", path: ref.path, data: data }); },
                        commit: async () => {
                            if (mockState.batchCommitError) throw mockState.batchCommitError;
                            mockState.batchCommits.push(ops.map((o) => Object.assign({}, o)));
                            for (const o of ops) {
                                if (o.type === "set") { _writeDoc(o.path, o.data); continue; }
                                delete mockState.docs[o.path];
                                const cut = o.path.lastIndexOf("/");
                                const coll = o.path.slice(0, cut);
                                const id = o.path.slice(cut + 1);
                                if (mockState.collections[coll]) {
                                    mockState.collections[coll] = mockState.collections[coll].filter((d) => d.id !== id);
                                }
                            }
                        }
                    };
                },
                // txn.get/txn.set/txn.delete delegate straight to the same
                // synchronous mockState.docs store docRef() uses -- sufficient
                // for provisionMember's single read-then-write transaction;
                // this mock has no real isolation/rollback semantics.
                runTransaction: async (fn) => {
                    if (mockState.runTransactionError) throw mockState.runTransactionError;
                    const txn = {
                        get: async (ref) => ref.get(),
                        set: (ref, data, opts) => _writeDoc(ref.path, data, opts),
                        delete: (ref) => { delete mockState.docs[ref.path]; }
                    };
                    return fn(txn);
                }
            }),
            FieldValue: { serverTimestamp: () => "MOCK_SERVER_TIMESTAMP" }
        }
    };

    // Real GatewayLogic/BatchMutationLogic/LockLogic for their
    // pure validate*/build* exports (already covered by their own test
    // files) -- only the actual Firestore-writing functions get stubbed.
    const realGatewayLogic = require(gatewayLogicPath);
    require.cache[gatewayLogicPath] = {
        id: gatewayLogicPath, filename: gatewayLogicPath, loaded: true,
        exports: Object.assign({}, realGatewayLogic, {
            applyMutation: async (db, params) => {
                mockState.applyMutationCalls.push(params);
                return mockState.applyMutationResult;
            },
            applyDelta: async (db, params) => { mockState.lastApplyDeltaParams = params; return mockState.applyDeltaResult; }
        })
    };
    const realBatchMutationLogic = require(batchMutationLogicPath);
    require.cache[batchMutationLogicPath] = {
        id: batchMutationLogicPath, filename: batchMutationLogicPath, loaded: true,
        exports: Object.assign({}, realBatchMutationLogic, {
            applyMutationsBatch: async () => mockState.applyMutationsBatchResult
        })
    };
    const realOperationLogic = require(operationLogicPath);
    require.cache[operationLogicPath] = {
        id: operationLogicPath, filename: operationLogicPath, loaded: true,
        exports: Object.assign({}, realOperationLogic, {
            applyOperation: async (db, params) => { mockState.lastApplyOperationParams = params; return mockState.applyOperationResult; }
        })
    };
    const realLockLogic = require(lockLogicPath);
    require.cache[lockLogicPath] = {
        id: lockLogicPath, filename: lockLogicPath, loaded: true,
        exports: Object.assign({}, realLockLogic, {
            acquireLock: async (db, params) => {
                mockState.acquireLockCalls.push(params);
                if (mockState.acquireLockError) throw mockState.acquireLockError;
                return mockState.acquireLockResult;
            },
            releaseLock: async (db, params) => {
                mockState.releaseLockCalls.push(params);
                if (mockState.releaseLockError) throw mockState.releaseLockError;
                return mockState.releaseLockResult;
            }
        })
    };

    const handlers = require("../../index.js");
    return { handlers: handlers, mockState: mockState };
}

// Sets up a realistic "authenticated, active member of an existing tenant"
// baseline. Tests override mockState.docs directly for 403/no-tenant-context
// scenarios, or mockState.verifyIdToken for 401 scenarios.
function seedHappyPathAuth(mockState, opts) {
    const o = opts || {};
    const uid = o.uid || "test-uid";
    const tenantId = o.tenantId || "test-tenant";
    mockState.verifyIdToken = async () => ({ uid: uid });
    mockState.docs["users/" + uid] = { tenantId: tenantId, role: o.role || "owner", name: o.name || "Test User" };
    mockState.docs["tenants/" + tenantId + "/members/" + uid] = { role: o.role || "owner", name: o.name || "Test User", status: "active" };
    mockState.docs["tenants/" + tenantId] = { name: o.tenantName || "Test Co" };
}

function mockReq(overrides) {
    const base = {
        method: "POST",
        headers: { authorization: "Bearer faketoken", origin: "http://localhost" }
    };
    return httpMocks.createRequest(Object.assign(base, overrides || {}));
}

function mockRes() {
    return httpMocks.createResponse();
}

function jsonBody(res) {
    return JSON.parse(res._getData());
}

module.exports = { installMocks: installMocks, seedHappyPathAuth: seedHappyPathAuth, mockReq: mockReq, mockRes: mockRes, jsonBody: jsonBody };
