"use strict";

process.env.TZ = "Asia/Kolkata";

// Atomic-ops AO3b: the WIRE of the completed-order edit. The real bodies of DataModel's adjust functions and of the store
// functions they call are extracted from the QML files and run in a vm; AdjustPlan and AdjustFlow run with their real text; the
// request goes through the REAL server (validateOperationRequest + applyOperation on the strict fake DB). Only the transport
// (Gateway/Outbox), the sign-in state and the dialogs are stand-ins. Design: docs/superpowers/specs/2026-12-06-ao3b-adjust-order-wire-design.md.
// tests/tst_DataModel_adjustOrderAtomic.qml drives the same paths through the real QML objects in CI.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const OL = require("../lib/operationLogic");
const GL = require("../lib/gatewayLogic");
const { strictDb } = require("./testSupport/strictDb");
const { load, plain, extractFunction, HELPER_DIR } = require("./testSupport/qmlHelpers");

const AF = load("AdjustFlow.js");
const AJ = load("AdjustPlan.js");
const OM = load("OrderMath.js");
const Keys = load("OperationKeys.js");

const T = "tenants/t1/";
const OID = "ORD-001";
const QML_DIR = path.join(HELPER_DIR, "..");
const src = (rel) => fs.readFileSync(path.join(QML_DIR, rel), "utf8");
const DM_FUNCTIONS = ["_adjustWaiting", "adjustHoldMessage", "adjustBlockedMessage", "_tryAdjustOrder", "_applyAdjust", "_adjustNotice",
    "_adjustProductName", "_rereadAdjust", "_onAdjustApplied", "_onAdjustRejected", "adjustOrderForImport", "_openCompletionKeyFor",
    "onAdjustOrder", "onUpdateOrder"];

// ---------------------------------------------------------------- stores: real function bodies over plain arrays

function storeContext(file, functions, state) {
    const ctx = Object.assign({ console: { warn() {}, log() {} }, Date, Qt: { formatDate: () => "2026-06-18" } }, state);
    vm.createContext(ctx);
    for (const f of functions) vm.runInContext(extractFunction(file, f), ctx);
    return ctx;
}

const PRODUCTS = () => [
    { productId: "PRD-001", name: "Tomato", stock: 20, taxable: true, taxPercent: 5, category: "Veg", price: 9 },
    { productId: "PRD-002", name: "Onion", stock: 9, taxable: false, taxPercent: 0, category: "Veg", price: 12 }];
const BATCHES = () => [
    { batchId: "B1", productId: "PRD-001", supplierId: "S-1", qtyReceived: 30, qtyRemaining: 20, unitCost: 10, receivedDate: "2026-06-01T00:00:00.000Z", poId: "", note: "" },
    { batchId: "B2", productId: "PRD-002", supplierId: "S-1", qtyReceived: 11, qtyRemaining: 9, unitCost: 15, receivedDate: "2026-06-01T00:00:00.000Z", poId: "", note: "" }];

function ordersContext() {
    const ctx = storeContext("model/OrdersStore.qml",
        ["_snap", "_rememberBase", "_beforeFor", "serverImageOf", "getById", "findIndexById", "_clone", "_normalizeOrder", "computeOrderTotals",
            "parseCurrency", "applyRemoteOrder", "buildOrderUpdate", "updateOrder", "_commit"],
        { orders: [], _serverBase: {}, revision: 0, InventoryStore: { getById: () => null } });
    ctx._setOrders = (a) => { ctx.orders = a; };
    ctx._refreshCounts = () => {};
    ctx.ActivityLog = { record() {} };
    return ctx;
}

function world(options) {
    const o = options || {};
    const log = { requests: [], mutations: [], rereads: [], signals: [], synced: [] };

    const orders = ordersContext();
    const first = plain(orders._normalizeOrder({
        orderId: OID, customer: "Asha", status: "completed", date: "2026-06-18", orderChannel: "Online", staffId: "S-1",
        updatedAt: "2026-06-18T09:00:00.000Z", completionEpoch: 1, products: [
            { productId: "PRD-001", name: "Tomato", price: 20, quantity: 5, taxable: true, taxPercent: 5, discountType: "flat", discountValue: 0,
                consumption: [{ batchId: "B1", supplierId: "S-1", qtyConsumed: 5, unitCost: 10 }] },
            { productId: "PRD-002", name: "Onion", price: 30, quantity: 2, taxable: false, taxPercent: 0, discountType: "flat", discountValue: 0,
                consumption: [{ batchId: "B2", supplierId: "S-1", qtyConsumed: 2, unitCost: 15 }] }]
    }));
    orders.orders = [plain(first)];
    orders._rememberBase(OID, first);

    // the sale rows the completion wrote, built by the real builder
    const txCtx = storeContext("model/TransactionStore.qml", ["_stampedCategoryFor", "buildSaleDocs"],
        { entries: [], OrderMath: OM, OperationKeys: Keys, OrdersStore: { getById: () => first },
            InventoryStore: { getById: (id) => PRODUCTS().find((p) => p.productId === id) || null }, _nextId: (k) => "tx-" + k + "-OLD", _push: (d) => d });
    const sales = plain(txCtx.buildSaleDocs(first, 1, false));

    const inventory = storeContext("model/InventoryStore.qml", ["getById", "applyRemoteStock"], { products: PRODUCTS(), listComplete: true });
    inventory._clone = () => inventory.products.map((p) => Object.assign({}, p));
    inventory.syncFromFirebase = () => log.synced.push("inventory");
    const batches = storeContext("model/StockBatchStore.qml", ["forProduct", "addLocalBatch", "applyRemoteQty"], { batches: BATCHES(), hasMore: false });
    const ledger = storeContext("model/TransactionStore.qml", ["forOrder", "addLocalEntries"], { entries: plain(sales), hasMore: false, revision: 0 });

    const docs = {};
    docs[T + "orders/" + OID] = plain(first);
    for (const p of PRODUCTS()) docs[T + "inventory/" + p.productId] = p;
    for (const b of BATCHES()) docs[T + "stock_batches/" + b.batchId] = b;
    for (const s of sales) docs[T + "transactions/" + s.txId] = plain(s);
    const db = strictDb(docs);

    const outbox = storeContext("model/OutboxStore.qml", ["hasQueuedOperationFor"], { items: [] });
    outbox.parked = new Set();      // "entity/id" of a stuck write
    outbox.hasParkedForEntity = (e, id) => outbox.parked.has(e + "/" + id);
    Object.assign(inventory, storeContext("model/InventoryStore.qml", ["hasQueuedRemoval"], { OutboxStore: outbox }));
    inventory.removalPendingMessage = "REMOVING";

    const dm = {
        console: { warn: (...a) => log.warned = a.join(" "), log() {} }, Date, Math, AdjustPlan: AJ, AdjustFlow: AF,
        OrdersStore: orders, InventoryStore: inventory, StockBatchStore: batches, TransactionStore: ledger, OutboxStore: outbox,
        AuthService: { isOnline: o.online !== false }, AuthStore: { uid: "u-1" },
        stockErrorMsg: "", _adjusts: {}, _openCompletions: {}, _completingOrderIds: {},
        _can: () => o.allowed !== false,
        _updateOrderInModel: (id) => log.signals.push(["model", id]),
        _syncOrdersModel: () => {},
        _resyncForDiscard: (entities) => { if (entities.length > 0) log.rereads.push(plain(entities)); },
        _reverseCompletedOrder: () => log.signals.push(["REVERSED"]),
        _tryCompleteOrder: () => log.signals.push(["COMPLETE"])
    };
    dm.dataModel = dm;
    dm.dispatcher = {
        errorOccurred: (c, m) => log.signals.push(["error", c, m]),
        orderAdjustNotice: (m) => log.signals.push(["notice", m]),
        orderUpdated: (id) => log.signals.push(["updated", id]),
        orderUpdateRefused: (id, m) => log.signals.push(["refused", id, m])
    };
    dm.Gateway = {
        recordOperation(opType, ops, key, opts, cb) {
            log.requests.push({ opType, ops: plain(ops), key, opts, cb });
            outbox.items.push({ requestId: key, opType, ops: plain(ops) });
            log.signals.push(["SEND"]);
            return key;
        },
        recordMutation: (entity, id, action, before, after) => log.mutations.push({ entity, id, action, before: plain(before), after: plain(after) })
    };
    orders.Gateway = dm.Gateway;
    vm.createContext(dm);
    for (const f of DM_FUNCTIONS) vm.runInContext(extractFunction("model/DataModel.qml", f), dm);
    return { dm, orders, inventory, batches, ledger, outbox, db, log, first };
}

const NOW = new Date("2026-06-20T10:00:00Z");
async function serverApply(w, req) {
    const v = OL.validateOperationRequest({ requestId: req.key, opType: req.opType, clientTimestamp: "CT", ops: req.ops });
    assert.equal(v.ok, true, "the server must accept the shape: " + JSON.stringify(v));
    return OL.applyOperation(w.db, { tenantId: "t1", actorUid: "u-actor", actorRole: "manager", requestId: v.requestId, opType: v.opType,
        ops: v.ops, clientTimestamp: v.clientTimestamp, serverTimestamp: { __transform: "serverTimestamp" }, now: NOW });
}
// Gateway._finishOperation: the outbox item is gone, the waiting caller first, then the signal.
function answer(w, req, result, live) {
    w.outbox.items = w.outbox.items.filter((i) => i.requestId !== req.key);
    if (live !== false) req.cb(result);
    if (result.ok) w.dm._onAdjustApplied(req.key, result.results || [], result.idempotentReplay === true);
    else {
        const text = w.dm._onAdjustRejected(req.key, result);
        if (text) w.dm.dispatcher.errorOccurred("order", text);
    }
}
const lines = (w, f) => { const ls = plain(w.orders.getById(OID).products).map((l) => { delete l.consumption; return l; }); f(ls); return ls; };
const returnOne = (w) => lines(w, (l) => { l[0].quantity = 4; });
const ui = (w, nl) => w.dm.onAdjustOrder(OID, nl, "customer changed mind", "restock", "");
const of = (w, kind) => w.log.signals.filter((s) => s[0] === kind);
const stock = (w, id) => w.inventory.getById(id).stock;
function assertMirrorsServer(w, why) {
    for (const p of w.inventory.products) assert.equal(p.stock, w.db.store[T + "inventory/" + p.productId].stock, why + " stock " + p.productId);
    for (const b of w.batches.batches) assert.equal(b.qtyRemaining, w.db.store[T + "stock_batches/" + b.batchId].qtyRemaining, why + " batch " + b.batchId);
    const o = w.orders.getById(OID);
    const s = w.db.store[T + "orders/" + OID];
    assert.deepEqual(plain(o.products), plain(w.orders._normalizeOrder(s).products), why + " lines");
    assert.deepEqual([o.tax, o.total], [s.tax, s.total], why + " tax and total");
    assert.equal(o.adjustments.length, (s.adjustments || []).length, why + " history");
    for (const e of w.ledger.entries) assert.ok(w.db.store[T + "transactions/" + e.txId], why + " ledger row " + e.txId);
    assert.equal(new Set(w.ledger.entries.map((e) => e.txId)).size, w.ledger.entries.length, why + " no row twice");
}

// ---------------------------------------------------------------- happy path

test("W-1 a return: one awaited request, nothing local until the answer, then the local stores mirror the server, announced once", async () => {
    const w = world();
    ui(w, returnOne(w));
    assert.equal(w.log.requests.length, 1);
    const req = w.log.requests[0];
    assert.deepEqual([req.opType, req.opts.awaitServer], ["adjustOrder", true]);
    assert.equal(Keys.isAdjustOrderKey(req.key), true);
    assert.deepEqual(w.log.signals, [["notice", AF.SENDING_TEXT], ["SEND"]], "announced, then sent, nothing else");
    assert.equal(stock(w, "PRD-001"), 20, "nothing local before the server answers");
    assert.equal(w.orders.getById(OID).products[0].quantity, 5);
    assert.equal(w.ledger.entries.length, 2);

    const r = await serverApply(w, req);
    assert.equal(r.ok, true, JSON.stringify(r));
    answer(w, req, r);
    assert.equal(stock(w, "PRD-001"), 21);
    assert.equal(w.orders.getById(OID).products[0].quantity, 4);
    assert.equal(w.ledger.entries.length, 3);
    assertMirrorsServer(w, "W-1");
    assert.deepEqual(of(w, "notice").map((s) => s[1]), [AF.SENDING_TEXT, AF.APPLIED_TEXT]);
    assert.deepEqual(of(w, "updated"), [["updated", OID]]);
    assert.deepEqual(of(w, "model"), [["model", OID]], "the signal after the live answer did not apply a second time");
    assert.deepEqual([of(w, "error"), w.log.rereads], [[], []]);
    assert.deepEqual(plain(w.dm._adjusts), {}, "nothing left behind");
});

test("W-2 the next edit plans on the server's answer (the base moved), and the two together still mirror the server", async () => {
    const w = world();
    ui(w, returnOne(w));
    answer(w, w.log.requests[0], await serverApply(w, w.log.requests[0]));
    ui(w, lines(w, (l) => { l[0].quantity = 2; l[1].price = 25; }));
    const r = await serverApply(w, w.log.requests[1]);
    assert.equal(r.ok, true, "no conflict: " + JSON.stringify(r));
    answer(w, w.log.requests[1], r);
    assert.equal(w.orders.getById(OID).adjustments.length, 2);
    assertMirrorsServer(w, "W-2");
});

test("W-3 tax changed after completion: the order keeps the server's ledger tax and total, not the line recomputation (G-E)", async () => {
    const w = world();
    w.inventory.products[0].taxPercent = 18;
    w.db.store[T + "inventory/PRD-001"].taxPercent = 18;
    ui(w, lines(w, (l) => { l[0].quantity = 7; }));
    const r = await serverApply(w, w.log.requests[0]);
    assert.equal(r.ok, true, JSON.stringify(r));
    answer(w, w.log.requests[0], r);
    const o = w.orders.getById(OID);
    const fromLines = w.orders.computeOrderTotals(o.products);
    assert.notEqual(o.tax, fromLines.tax, "precondition: the two differ here");
    assertMirrorsServer(w, "W-3");
});

test("W-26 the edit is planned on the server's own document, not the local copy of it: a field the app does not model is no conflict", async () => {
    const w = world();
    const stored = w.db.store[T + "orders/" + OID];
    stored.externalRef = "added in the console";
    w.orders._rememberBase(OID, plain(stored));          // what a load keeps; the local row does not have the field
    assert.equal(w.orders.getById(OID).externalRef, undefined, "precondition");
    ui(w, returnOne(w));
    const r = await serverApply(w, w.log.requests[0]);
    assert.equal(r.ok, true, JSON.stringify(r));
    answer(w, w.log.requests[0], r);
    assert.equal(w.db.store[T + "orders/" + OID].externalRef, "added in the console");
});

// ---------------------------------------------------------------- refused before anything is sent

function assertRefused(w, text) {
    assert.deepEqual(w.log.requests, [], "nothing sent");
    assert.deepEqual(of(w, "error"), [["error", "order", text]]);
    assert.deepEqual(of(w, "notice"), [], "no 'saving' toast for an edit that was never sent");
    assert.equal(stock(w, "PRD-001"), 20);
    assert.equal(w.orders.getById(OID).adjustments.length, 0);
}

test("W-4 offline, not completed, unknown order, half-loaded ledger, products or batches, and too much stock: each refused with its own words", () => {
    let w = world({ online: false });
    ui(w, returnOne(w));
    assertRefused(w, AF.OFFLINE_TEXT);

    w = world();
    w.orders.orders = [Object.assign(plain(w.first), { status: "pending" })];
    ui(w, returnOne(w));
    assert.deepEqual(of(w, "error"), [["error", "order", AF.NOT_COMPLETED_TEXT]]);
    w.dm.onAdjustOrder("ORD-404", [], "r", "", "");
    assert.equal(of(w, "error")[1][2], AF.NOT_COMPLETED_TEXT);
    assert.deepEqual(w.log.requests, []);

    for (const [spoil, text] of [
        [(x) => { x.ledger.hasMore = true; }, AF.LEDGER_INCOMPLETE_TEXT],
        [(x) => { x.batches.hasMore = true; }, AF.STOCK_INCOMPLETE_TEXT],
        [(x) => { x.inventory.listComplete = false; }, AF.STOCK_INCOMPLETE_TEXT]]) {
        w = world();
        spoil(w);
        ui(w, returnOne(w));
        assertRefused(w, text);
    }
    w = world();
    ui(w, lines(w, (l) => { l[1].quantity = 100; }));
    assertRefused(w, "Onion: not enough stock to add 98 more (only 9 available)");
});

test("W-5 a completion of the order still queued, open or running: refused with the completion words", () => {
    for (const spoil of [
        (x) => x.outbox.items.push({ requestId: "completeOrder:ORD-001:1", opType: "completeOrder", ops: [{ entity: "order", entityId: OID }] }),
        (x) => { x.dm._openCompletions["completeOrder:ORD-001:1"] = { orderId: OID }; },
        (x) => { x.dm._completingOrderIds[OID] = true; }]) {
        const w = world();
        spoil(w);
        ui(w, returnOne(w));
        assertRefused(w, AF.COMPLETING_TEXT);
    }
});

test("W-6 a parked write on any record the plan touches: refused, nothing sent", () => {
    for (const key of ["order/" + OID, "inventory/PRD-001", "stock_batch/B1"]) {
        const w = world();
        w.outbox.parked.add(key);
        ui(w, returnOne(w));
        assertRefused(w, AF.PARKED_TEXT);
    }
    const w = world();
    w.outbox.parked.add("inventory/PRD-002");   // not touched by a Tomato-only return
    ui(w, returnOne(w));
    assert.equal(w.log.requests.length, 1);
});

test("W-6b S2e-2: a stock removal still queued for a product the edit touches: refused; another product's removal is not", () => {
    const removal = (id) => ({ requestId: "removeStock:1-a", opType: "removeStock", ops: [{ entity: "inventory", entityId: id }] });
    const w = world();
    w.outbox.items.push(removal("PRD-001"));
    ui(w, returnOne(w));
    assertRefused(w, "REMOVING");
    const other = world();
    other.outbox.items.push(removal("PRD-002"));    // not touched by a Tomato-only return
    ui(other, returnOne(other));
    assert.equal(other.log.requests.length, 1);
});

test("W-7 no change: no request, says so, no orderUpdated", () => {
    const w = world();
    ui(w, lines(w, () => {}));
    assert.deepEqual(w.log.requests, []);
    assert.deepEqual(w.log.signals, [["notice", AF.NOOP_TEXT]]);
});

test("W-8 a role that may not adjust: permission message, nothing sent (UI path)", () => {
    const w = world({ allowed: false });
    ui(w, returnOne(w));
    assert.deepEqual(w.log.requests, []);
    assert.equal(of(w, "error")[0][1], "auth");
});

test("W-9 junk lines never throw and send nothing", () => {
    for (const junk of [null, undefined, "x", 5, [null], [{}], [{ productId: "PRD-001", name: "Tomato", quantity: -1, price: 20 }]]) {
        const w = world();
        w.dm.onAdjustOrder(OID, junk, "r", "", "");
        assert.deepEqual(w.log.requests, [], JSON.stringify(junk));
        assert.equal(of(w, "error").length, 1, JSON.stringify(junk));
    }
});

test("W-10 a list that is array-like but not an Array (as it can arrive across a signal) is planned like an array", () => {
    const w = world();
    const nl = returnOne(w);
    const like = { length: nl.length };
    nl.forEach((l, i) => { like[i] = l; });
    ui(w, like);
    assert.equal(w.log.requests.length, 1);
});

// ---------------------------------------------------------------- one at a time, and nothing else writes the order (G-A)

test("W-11 while the edit waits: a second edit, a reopen and a plain save of that order are refused; after the answer they go ahead", async () => {
    const w = world();
    ui(w, returnOne(w));
    const req = w.log.requests[0];
    ui(w, lines(w, (l) => { l[0].quantity = 3; }));
    assert.equal(w.log.requests.length, 1);
    assert.equal(of(w, "error")[0][2], AF.BUSY_TEXT);
    w.dm.onUpdateOrder(OID, { status: "pending" });
    w.dm.onUpdateOrder(OID, { customer: "New name" });
    assert.deepEqual(of(w, "refused"), [["refused", OID, AF.BUSY_TEXT], ["refused", OID, AF.BUSY_TEXT]]);
    assert.deepEqual(of(w, "REVERSED"), [], "the old lines are not reversed");
    assert.deepEqual(w.log.mutations, []);
    assert.equal(w.orders.getById(OID).customer, "Asha");

    answer(w, req, await serverApply(w, req));
    w.dm.onUpdateOrder(OID, { customer: "New name" });
    assert.equal(w.log.mutations.length, 1);
    assert.equal(w.orders.getById(OID).customer, "New name");
});

test("W-12 the hold survives a relaunch (outbox only), and a parked edit says it is stuck", () => {
    const w = world();
    ui(w, returnOne(w));
    w.dm._adjusts = {};                     // relaunch: memory gone, the outbox item is not
    assert.equal(w.dm.adjustHoldMessage(OID), AF.BUSY_TEXT);
    w.dm.onUpdateOrder(OID, { status: "pending" });
    assert.deepEqual(of(w, "REVERSED"), []);
    w.outbox.parked.add("order/" + OID);
    assert.equal(w.dm.adjustHoldMessage(OID), AF.PARKED_TEXT);
    assert.equal(w.dm.adjustHoldMessage("ORD-002"), "", "another order is free");
});

test("W-13 adjustBlockedMessage (the sheet asks before the confirm step): offline, waiting, or nothing", () => {
    assert.equal(world().dm.adjustBlockedMessage(OID), "");
    assert.equal(world({ online: false }).dm.adjustBlockedMessage(OID), AF.OFFLINE_TEXT);
    const w = world();
    ui(w, returnOne(w));
    assert.equal(w.dm.adjustBlockedMessage(OID), AF.BUSY_TEXT);
    const c = world();
    c.dm._completingOrderIds[OID] = true;
    assert.equal(c.dm.adjustBlockedMessage(OID), AF.COMPLETING_TEXT, "told before the confirm sheet, not after it");
});

// ---------------------------------------------------------------- the server says no, or says something odd

test("W-14 conflict: the order changed on the server; said once, the order re-read, nothing applied", async () => {
    const w = world();
    ui(w, returnOne(w));
    w.db.store[T + "orders/" + OID].customer = "Edited elsewhere";
    const req = w.log.requests[0];
    const r = await serverApply(w, req);
    assert.equal(r.ok, false);
    answer(w, req, r);
    assert.equal(of(w, "error").length, 1);
    assert.match(of(w, "error")[0][2], /changed on another device/);
    assert.deepEqual(w.log.rereads, [["order"]]);
    assert.equal(stock(w, "PRD-001"), 20);
    assert.equal(w.ledger.entries.length, 2);
    assert.deepEqual(of(w, "updated"), []);
});

test("W-15 stock ran out on the server: the product is named and stock and batches are re-read", async () => {
    const w = world();
    ui(w, lines(w, (l) => { l[0].quantity = 8; }));
    w.db.store[T + "inventory/PRD-001"].stock = 0;
    const req = w.log.requests[0];
    const r = await serverApply(w, req);
    assert.equal(r.ok, false);
    assert.equal(r.error, "insufficient-quantity");
    answer(w, req, r);
    assert.match(of(w, "error")[0][2], /^Tomato: stock ran out/);
    assert.deepEqual(w.log.rereads, [["inventory", "stock_batch"]]);
});

// The gate lives in the handler (index.handlers.adjustOrderRole.test.js), which answers 403 with exactly this body.
test("W-16 the role gate (403 role-not-allowed): all four re-read, never 'nothing was saved'", () => {
    const w = world();
    ui(w, returnOne(w));
    answer(w, w.log.requests[0], { ok: false, error: "role-not-allowed" });
    assert.doesNotMatch(of(w, "error")[0][2], /nothing was saved/i);
    assert.deepEqual(w.log.rereads, [["order", "inventory", "stock_batch", "transaction"]]);
});

test("W-17 an answer that cannot be read: said, all four re-read, nothing applied", () => {
    const w = world();
    ui(w, returnOne(w));
    answer(w, w.log.requests[0], { ok: true, results: [{ kind: "delta" }] });
    assert.deepEqual(of(w, "error"), [["error", "order", AF.UNCONFIRMED_TEXT]]);
    assert.deepEqual(w.log.rereads, [["order", "inventory", "stock_batch", "transaction"]]);
    assert.equal(w.orders.getById(OID).products[0].quantity, 5);
    assert.deepEqual(of(w, "updated"), []);
});

test("W-18 a replayed answer (live): said, all four re-read, the stored results NOT applied", async () => {
    const w = world();
    ui(w, returnOne(w));
    const req = w.log.requests[0];
    await serverApply(w, req);
    const again = await serverApply(w, req);
    assert.equal(again.idempotentReplay, true, JSON.stringify(again));
    answer(w, req, again);
    assert.equal(of(w, "notice").at(-1)[1], AF.REPLAYED_TEXT);
    assert.equal(stock(w, "PRD-001"), 20, "not applied from the replay");
    assert.equal(w.log.rereads.length, 1);
});

// ---------------------------------------------------------------- answers that come later

function sendQueued(w, nl) {
    ui(w, nl || returnOne(w));
    const req = w.log.requests.at(-1);
    req.cb({ ok: true, queued: true });      // the 10 s wait ran out; the item stays in the outbox
    return req;
}

test("W-19 queued: says so, nothing applied; the later answer applies once and says 'Order updated'", async () => {
    const w = world();
    const req = sendQueued(w);
    assert.equal(of(w, "notice").at(-1)[1], AF.QUEUED_TEXT);
    assert.equal(w.orders.getById(OID).products[0].quantity, 5);
    assert.equal(w.dm.adjustHoldMessage(OID), AF.BUSY_TEXT, "still held");
    answer(w, req, await serverApply(w, req), false);
    assert.equal(of(w, "notice").at(-1)[1], AF.APPLIED_TEXT);
    assertMirrorsServer(w, "W-19");
    assert.equal(w.dm.adjustHoldMessage(OID), "");
});

test("W-20 queued then rejected: the queued wording; discarded by the person: silent", () => {
    let w = world();
    let req = sendQueued(w);
    answer(w, req, { ok: false, error: "conflict", opIndex: 0 }, false);
    assert.match(of(w, "error")[0][2], /^A queued order edit was not saved\. /);
    assert.deepEqual(w.log.rereads, [["order"]]);

    w = world();
    req = sendQueued(w);
    answer(w, req, { ok: false, error: "discarded", discarded: true }, false);
    assert.deepEqual(of(w, "error"), []);
    assert.deepEqual(w.log.rereads, [], "Gateway's own discard re-read covers it");
});

test("W-21 after a relaunch: an applied answer is applied and announced; a replay only re-reads; a rejection is announced", async () => {
    let w = world();
    let req = sendQueued(w);
    w.dm._adjusts = {};
    w.log.signals.length = 0;
    answer(w, req, await serverApply(w, req), false);
    assert.deepEqual(of(w, "notice"), [["notice", AF.APPLIED_TEXT]]);
    assertMirrorsServer(w, "W-21");

    w = world();
    req = sendQueued(w);
    w.dm._adjusts = {};
    w.log.signals.length = 0;
    answer(w, req, { ok: true, results: [], idempotentReplay: true }, false);
    assert.deepEqual(w.log.signals, []);
    assert.equal(w.log.rereads.length, 1);

    w = world();
    req = sendQueued(w);
    w.dm._adjusts = {};
    answer(w, req, { ok: false, error: "insufficient-quantity", opIndex: 99 }, false);
    assert.match(of(w, "error")[0][2], /^A queued order edit was not saved\. stock ran out/);
});

test("W-22 a deleted product's return: the toast names it, live and queued", async () => {
    for (const live of [true, false]) {
        const w = world();
        w.inventory.products.splice(1, 1);
        const nl = lines(w, (l) => { l.splice(1, 1); });
        if (live) ui(w, nl); else sendQueued(w, nl);
        const req = w.log.requests[0];
        answer(w, req, await serverApply(w, req), live);
        assert.equal(of(w, "notice").at(-1)[1], "Saved. Not put back in stock, because the product no longer exists: Onion", "live=" + live);
    }
});

// ---------------------------------------------------------------- the import's entry point

function importAdjust(w, nl) {
    const got = [];
    w.dm.adjustOrderForImport(OID, nl, "import orders", "", "Import: overwrite", (r) => got.push(plain(r)));
    return got;
}

test("W-23 import: same path, one callback { ok, queued, message }; applied, queued, no change, offline, conflict, unreadable", async () => {
    let w = world();
    let got = importAdjust(w, returnOne(w));
    answer(w, w.log.requests[0], await serverApply(w, w.log.requests[0]));
    assert.deepEqual(got, [{ ok: true, queued: false, message: "" }]);
    assert.deepEqual(of(w, "notice"), [], "no toast per imported row");

    w = world();
    got = importAdjust(w, returnOne(w));
    w.log.requests[0].cb({ ok: true, queued: true });
    assert.deepEqual(got, [{ ok: true, queued: true, message: "" }]);

    assert.deepEqual(importAdjust(world(), lines(world(), () => {})), [{ ok: true, queued: false, message: "" }]);
    assert.deepEqual(importAdjust(world({ online: false }), returnOne(world())), [{ ok: false, queued: false, message: AF.OFFLINE_TEXT }]);

    w = world();
    got = importAdjust(w, returnOne(w));
    answer(w, w.log.requests[0], { ok: false, error: "conflict", opIndex: 0 });
    assert.equal(got[0].ok, false);
    assert.match(got[0].message, /changed on another device/);

    w = world();
    got = importAdjust(w, returnOne(w));
    answer(w, w.log.requests[0], { ok: true, results: null });
    assert.deepEqual(got, [{ ok: true, queued: false, message: AF.UNCONFIRMED_TEXT }]);
});

test("W-24 D-AW-4 an import's envelope write then the edit: the edit is planned on the written order and the server takes both in order", async () => {
    const w = world();
    w.dm.onUpdateOrder(OID, { customer: "From the file", notes: "n" });
    assert.equal(w.log.mutations.length, 1);
    importAdjust(w, returnOne(w));
    const m = w.log.mutations[0];
    const sent = await GL.applyMutation(w.db, { tenantId: "t1", actorUid: "u", actorRole: "manager", entity: "order", entityId: OID, action: m.action,
        requestId: "envelope-1", before: m.before, after: m.after, clientTimestamp: 1, collection: "orders", serverTimestamp: { __transform: "serverTimestamp" } });
    assert.equal(sent.ok, true, JSON.stringify(sent));
    const r = await serverApply(w, w.log.requests[0]);
    assert.equal(r.ok, true, "no conflict: " + JSON.stringify(r));
});

// ---------------------------------------------------------------- monkey

test("W-25 MONKEY: 200 random rounds of edits and answers: local state mirrors the server after every applied answer, one edit in flight, nothing twice", async () => {
    let seed = 20261206;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const pick = (n) => Math.floor(rnd() * n);
    const seen = { applied: 0, rejected: 0, queued: 0, refused: 0 };
    let w = world();
    for (let i = 0; i < 200; i++) {
        if (i % 20 === 0) w = world();
        const before = w.log.requests.length;
        ui(w, lines(w, (l) => {
            if (l[0] && rnd() < 0.8) l[0].quantity = pick(9);
            if (l[1] && rnd() < 0.5) l[1].quantity = pick(5);
            if (l[0] && rnd() < 0.3) l[0].price = 1 + pick(40);
        }));
        if (w.log.requests.length === before) { seen.refused++; continue; }
        const req = w.log.requests.at(-1);
        const live = rnd() < 0.6;
        if (!live) { req.cb({ ok: true, queued: true }); seen.queued++; }
        ui(w, returnOne(w));
        assert.equal(w.log.requests.length, before + 1, "round " + i + ": one edit of an order at a time");
        const r = rnd() < 0.15 ? { ok: false, error: "conflict", opIndex: 0 } : await serverApply(w, req);
        answer(w, req, r, live);
        if (r.ok) { seen.applied++; assertMirrorsServer(w, "round " + i); } else seen.rejected++;
        assert.deepEqual(plain(w.dm._adjusts), {}, "round " + i);
        assert.equal(w.dm.adjustHoldMessage(OID), "", "round " + i);
    }
    for (const k of Object.keys(seen)) assert.ok(seen[k] > 0, "the monkey reached " + k + ": " + JSON.stringify(seen));
});

// ---------------------------------------------------------------- the ledger's tax and total outlive later writes (KNOWN-ISSUES 262)

// Tax raised after completion, then two units added: the ledger (5% on the old units, 18% on the new) and the lines disagree.
async function adjustedWithOwnTotals() {
    const w = world();
    w.inventory.products[0].taxPercent = 18;
    w.db.store[T + "inventory/PRD-001"].taxPercent = 18;
    ui(w, lines(w, (l) => { l[0].quantity = 7; }));
    answer(w, w.log.requests[0], await serverApply(w, w.log.requests[0]));
    const o = w.orders.getById(OID);
    assert.notEqual(o.tax, w.orders.computeOrderTotals(o.products).tax, "precondition: the two differ here");
    return { w, booked: [o.tax, o.total] };
}

test("W-30 a later save of the adjusted order (the sheet sends the unchanged lines too) keeps tax and total, locally and in the write", async () => {
    const { w, booked } = await adjustedWithOwnTotals();
    const same = plain(w.orders.getById(OID).products);
    w.dm.onUpdateOrder(OID, { customer: "New name", status: "completed", products: same });
    const o = w.orders.getById(OID);
    assert.deepEqual([o.customer, o.tax, o.total], ["New name", ...booked]);
    const m = w.log.mutations.at(-1);
    assert.deepEqual([m.after.tax, m.after.total], booked, "the server is not sent the recomputed numbers");
    assert.deepEqual([m.before.tax, m.before.total], booked);
});

test("W-31 a write of ANOTHER order (it clones the whole list) does not move the adjusted order's tax and total", async () => {
    const { w, booked } = await adjustedWithOwnTotals();
    w.orders.orders = w.orders.orders.concat([plain(w.orders._normalizeOrder({ orderId: "ORD-002", customer: "B", status: "pending", products: [] }))]);
    w.orders.updateOrder("ORD-002", { customer: "C" });
    w.orders.updateOrder(OID, { notes: "no products in this write" });
    const o = w.orders.getById(OID);
    assert.deepEqual([o.tax, o.total], booked);
});

test("W-32 reopening the adjusted order goes back to line totals (nothing is booked any more), and so does its next completion", async () => {
    const { w } = await adjustedWithOwnTotals();
    const open = w.orders.buildOrderUpdate(OID, { status: "pending", products: plain(w.orders.getById(OID).products) });
    const fromLines = w.orders.computeOrderTotals(open.after.products);
    assert.deepEqual([open.after.tax, open.after.total], [fromLines.tax, fromLines.total]);
    w.orders.updateOrder(OID, { status: "pending", products: plain(w.orders.getById(OID).products) });
    const lines2 = plain(w.orders.getById(OID).products);
    lines2[0].quantity = 1;
    const done = w.orders.buildOrderUpdate(OID, { status: "completed", products: lines2 });
    const t2 = w.orders.computeOrderTotals(done.after.products);
    assert.deepEqual([done.after.tax, done.after.total], [t2.tax, t2.total], "a fresh completion is not stuck on old numbers");
});

test("W-33 an order never adjusted still takes its totals from the lines, whatever the document says", () => {
    const w = world();
    const n = w.orders._normalizeOrder(Object.assign(plain(w.first), { tax: 999, total: 999 }));
    assert.deepEqual([n.tax, n.total], [w.first.tax, w.first.total]);
});

// ---------------------------------------------------------------- owner calls of the PR #239 review

test("W-34 a sale of a product whose order edit is still queued is refused with its own words; other products sell", () => {
    const w = world();
    ui(w, returnOne(w));                        // queued: moves PRD-001 only
    Object.assign(w.inventory, storeContext("model/InventoryStore.qml", ["hasQueuedAdjust"], { OutboxStore: w.outbox }));
    const run = (productId) => {
        const ctx = {
            OrdersStore: { getById: () => ({ orderId: "ORD-009", status: "pending", products: [{ productId, name: "N" }] }) },
            InventoryStore: { hasQueuedAdjust: w.inventory.hasQueuedAdjust, hasParkedWrite: () => false, hasUnsyncedEdit: () => false,
                hasQueuedRestock: () => false, hasQueuedRemoval: () => false, adjustPendingSaleMessage: "WAIT" },
            _resolveInventory: (l) => ({ productId: l.productId }), _completeAttempt: () => { ctx.attempted = true; },
            _completingOrderIds: {}, stockErrorMsg: ""
        };
        ctx.dataModel = ctx;
        vm.createContext(ctx);
        vm.runInContext(extractFunction("model/DataModel.qml", "_tryCompleteOrder"), ctx);
        let ok = null;
        ctx._tryCompleteOrder("ORD-009", (r) => { ok = r; });
        return [ok, ctx.stockErrorMsg, ctx.attempted === true];
    };
    assert.deepEqual(run("PRD-001"), [false, "N: WAIT", false]);
    assert.deepEqual(run("PRD-002"), [null, "", true]);
});

test("W-35 the sheet refuses an item edit that also changed a detail, before the confirm step", () => {
    const ctx = { customerField: { text: "A" }, emailField: { text: "" }, phoneField: { text: "1" }, statusCombo: { currentIndex: 2 },
        channelCombo: { currentIndex: 0 }, staffCombo: { currentIndex: 1 }, _staffIds: ["", "S-1", "S-2"], JSON };
    vm.createContext(ctx);
    vm.runInContext(extractFunction("pages/OrderDetailDialog.qml", "_detailsKey"), ctx);
    const open = ctx._detailsKey();
    assert.equal(ctx._detailsKey(), open, "nothing typed, nothing different");
    for (const [field, prop, value] of [["customerField", "text", "B"], ["emailField", "text", "x@y"], ["phoneField", "text", "2"],
        ["statusCombo", "currentIndex", 0], ["channelCombo", "currentIndex", 1], ["staffCombo", "currentIndex", 2]]) {
        const was = ctx[field][prop];
        ctx[field][prop] = value;
        assert.notEqual(ctx._detailsKey(), open, field);
        ctx[field][prop] = was;
    }
    const sheet = src("pages/OrderDetailDialog.qml");
    const check = sheet.indexOf("_detailsKey() !== _openDetails");
    assert.ok(check > 0 && check < sheet.indexOf("dlg.adjustRequested("), "asked before the confirm sheet opens");
    assert.ok(sheet.indexOf("_openDetails = _detailsKey()") > sheet.indexOf("dlg._refreshStaff(o.staffId"), "snapshot after every field is filled");
});

// ---------------------------------------------------------------- pins on the parts a vm cannot run

test("P-1 DataModel routes late adjust answers, clears them on sign-out, and checks the hold before onUpdateOrder does anything", () => {
    const dm = src("model/DataModel.qml");
    assert.match(dm, /opType === "adjustOrder"\) dataModel\._onAdjustApplied\(requestId, results, replay\)/);
    assert.match(dm, /var adjustFailure = dataModel\._onAdjustRejected\(requestId, rejection\)/);
    assert.match(dm, /dataModel\._adjusts = \(\{\}\)/);
    const update = extractFunction("model/DataModel.qml", "onUpdateOrder");
    assert.ok(update.indexOf("adjustHoldMessage(orderId)") < update.indexOf("OrdersStore.getById"), "the hold is the first thing");
});

test("P-2 the screens listen: both new signals exist, Main toasts the notice, the order sheet handles a refusal and asks before the confirm step", () => {
    const logic = src("logic/Logic.qml");
    assert.match(logic, /signal orderUpdateRefused\(string orderId, string message\)/);
    assert.match(logic, /signal orderAdjustNotice\(string message\)/);
    assert.match(src("Main.qml"), /function onOrderAdjustNotice\(message\) \{\s*Toast\.show\(message\)/);
    const sheet = src("pages/OrderDetailDialog.qml");
    assert.match(sheet, /function onOrderUpdateRefused\(orderId, message\)/);
    assert.ok(sheet.indexOf("dataModel.adjustBlockedMessage(dlg.orderId)") > 0);
    assert.ok(sheet.indexOf("dataModel.adjustBlockedMessage(dlg.orderId)") < sheet.indexOf("dlg.adjustRequested("), "asked before the confirm sheet opens");
});

test("P-3 the import summary gives the real cause and counts edits still syncing; it no longer blames stock", () => {
    const imp = src("pages/ImportPreviewDialog.qml");
    const finish = extractFunction("pages/ImportPreviewDialog.qml", "_finishApply");
    assert.doesNotMatch(finish, /could not be applied \(insufficient stock\)/);
    assert.match(finish, /still syncing/);
    assert.match(finish, /firstAdjustProblem/);
    assert.match(imp, /else if \(adjRes\.queued\) syncingAdjustments\+\+/);
});
