"use strict";

// P1 S2e-2: the REAL InventoryStore removeStock / deleteRefusal bodies over fake stores, answered by the REAL server code.

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const OL = require("../lib/operationLogic");
const { TS, strictDb } = require("./testSupport/strictDb");
const { load, plain, extractFunction } = require("./testSupport/qmlHelpers");

const P = load("RemoveStockPlan.js");
const FC = load("FailureCause.js");
const RF = load("RestockFlow.js");
const Keys = load("OperationKeys.js");

const T = "tenants/t1/";
const FNS = ["restockHoldMessage", "adjustHoldMessage", "removalHoldMessage", "removeStockRefusal", "removeStock",
    "_removalFailureText", "_applyRemoval", "onRemoveStockApplied", "onRemoveStockRejected", "deleteRefusal"];

function sandbox(over) {
    const o = Object.assign({ online: true, admin: true, parked: false, restock: false, adjust: false, removal: false,
        unsynced: false, loading: false, hasMore: false, mint: false, stock: 10 }, over || {});
    const log = { sent: [], stock: [], batch: [], adopted: [], resync: [] };
    const product = { productId: "p1", name: "Tomato", stock: o.stock };
    const ctx = {
        RemoveStockPlan: P, FailureCause: FC, RestockFlow: RF, OperationKeys: Keys, qsTr: (s) => s, console: console,
        AuthService: { isOnline: o.online }, AuthStore: { canManageInventory: o.admin },
        getById: (id) => (id === "p1" ? product : null),
        hasParkedWrite: () => o.parked, hasQueuedRestock: () => o.restock, hasQueuedAdjust: () => o.adjust,
        hasQueuedRemoval: () => o.removal, hasUnsyncedEdit: () => o.unsynced,
        parkedWriteMessage: "PARKED", restockPendingMessage: "RESTOCK", adjustPendingMessage: "ADJUST", unsyncedEditMessage: "UNSYNCED",
        removalPendingMessage: "REMOVING", removalOfflineMessage: "OFFLINE", batchesLoadingMessage: "LOADING",
        stockNotZeroMessage: "HAS-STOCK", _removalSettled: {}, _removalNames: {},
        StockBatchStore: { loadingMore: o.loading, hasMore: o.hasMore, hasPendingMint: () => o.mint,
            forProduct: () => [{ batchId: "B1", productId: "p1", qtyRemaining: 10 }],
            refreshing: !!o.refreshing, applyRemoteQty: (id, q) => log.batch.push([id, q]), syncFromFirebase: () => log.resync.push("batch") },
        ActivityLog: { adopt: (d) => log.adopted.push(d.id) },
        applyRemoteStock: (id, s) => log.stock.push([id, s]), syncFromFirebase: () => log.resync.push("inventory"),
        Gateway: { recordOperation: (opType, ops, key, options, cb) => log.sent.push({ opType, ops: plain(ops), key, options: plain(options), cb }) },
    };
    vm.createContext(ctx);
    for (const f of FNS) vm.runInContext(extractFunction("model/InventoryStore.qml", f), ctx);
    const tap = (args) => {
        const calls = [];
        ctx.removeStock("p1", ...(args || ["theft", 3, "missing"]), (ok, queued, refusal) => calls.push([ok, queued, refusal || ""]));
        return calls;
    };
    return { ctx, log, o, tap };
}

async function serverAnswer(sent) {
    const db = strictDb({ [T + "inventory/p1"]: { productId: "p1", stock: 10, price: 4 },
        [T + "stock_batches/B1"]: { batchId: "B1", productId: "p1", qtyRemaining: 10 } });
    const v = OL.validateOperationRequest({ requestId: sent.key, opType: sent.opType, clientTimestamp: "c", ops: sent.ops });
    return OL.applyOperation(db, { tenantId: "t1", actorUid: "u", actorRole: "admin", requestId: v.requestId, opType: v.opType,
        ops: v.ops, clientTimestamp: "c", serverTimestamp: TS, now: new Date() });
}

test("RW-1 answered in time: one operation, applied once even though the signal follows", async () => {
    const h = sandbox(), calls = h.tap();
    const sent = h.log.sent[0];
    assert.deepEqual([sent.opType, sent.options], ["removeStock", { awaitServer: true }]);
    assert.ok(Keys.isRemoveStockKey(sent.key));
    assert.deepEqual(h.log.stock, [], "nothing moves before the server answers");
    const out = await serverAnswer(sent);
    sent.cb({ ok: true, results: out.results });
    h.ctx.onRemoveStockApplied(sent.key, out.results, false);
    assert.deepEqual(calls, [[true, false, ""]]);
    assert.deepEqual([h.log.stock, h.log.batch, h.log.adopted.length, h.log.resync], [[["p1", 7]], [["B1", 7]], 1, []]);
});

test("RW-2 slow link: told it is pending, then the late answer applies it once; a replay re-reads instead", async () => {
    for (const replay of [false, true]) {
        const h = sandbox(), calls = h.tap(), sent = h.log.sent[0];
        sent.cb({ ok: false, pending: true });
        assert.deepEqual(calls, [[true, true, ""]]);
        const out = await serverAnswer(sent);
        h.ctx.onRemoveStockApplied(sent.key, out.results, replay);
        assert.deepEqual(h.log.stock, replay ? [] : [["p1", 7]]);
        assert.deepEqual(h.log.resync, replay ? ["inventory", "batch"] : []);
    }
});

test("RW-3 rejected while waiting and rejected later: cause shown once, lists re-read, discard is silent", () => {
    const live = sandbox(), calls = live.tap(), sent = live.log.sent[0];
    sent.cb({ ok: false, error: "insufficient-quantity" });
    assert.equal(calls[0][0], false);
    assert.match(calls[0][2], /Tomato: the stock changed/);
    assert.equal(live.ctx.onRemoveStockRejected(sent.key, { error: "insufficient-quantity" }), "");
    assert.deepEqual(live.log.resync, ["inventory", "batch"]);

    const late = sandbox();
    late.tap();
    late.log.sent[0].cb({ ok: false, pending: true });
    assert.match(late.ctx.onRemoveStockRejected(late.log.sent[0].key, { error: "not-found" }), /^A stock removal was not saved\. Tomato/);
    assert.equal(late.ctx.onRemoveStockRejected("removeStock:other", { discarded: true }), "");
});

test("RW-4 an unreadable answer applies nothing and re-reads", () => {
    const h = sandbox();
    h.tap();
    h.log.sent[0].cb({ ok: true, results: [{ nonsense: 1 }] });
    assert.deepEqual([h.log.stock, h.log.batch, h.log.resync], [[], [], ["inventory", "batch"]]);
});

test("RW-5 every refusal sends nothing and says why, once", () => {
    const cases = [[{ online: false }, "OFFLINE"], [{ admin: false }, "Only owner or admin can remove stock"], [{ parked: true }, "PARKED"],
        [{ restock: true }, "RESTOCK"], [{ adjust: true }, "ADJUST"], [{ removal: true }, "REMOVING"], [{ unsynced: true }, "UNSYNCED"],
        [{ loading: true }, "LOADING"], [{ hasMore: true }, "LOADING"], [{ mint: true }, "LOADING"]];
    for (const [over, why] of cases) {
        const h = sandbox(over);
        assert.deepEqual(h.tap(), [[false, false, why]], JSON.stringify(over));
        assert.equal(h.log.sent.length, 0, JSON.stringify(over));
    }
    const h = sandbox();
    assert.match(h.tap(["theft", 11, "missing"])[0][2], /more than the stock/);
    assert.match(h.tap(["theft", 1, ""])[0][2], /short reason/);
    assert.equal(h.log.sent.length, 0);
});

test("RW-6 F2: a product with stock cannot be deleted; sync holds are reported first", () => {
    assert.equal(sandbox().ctx.deleteRefusal("p1"), "HAS-STOCK");
    assert.equal(sandbox({ stock: 0.5 }).ctx.deleteRefusal("p1"), "HAS-STOCK");
    assert.equal(sandbox({ stock: 0 }).ctx.deleteRefusal("p1"), "");
    assert.equal(sandbox({ stock: -1 }).ctx.deleteRefusal("p1"), "", "a negative figure holds no goods");
    for (const [over, why] of [[{ parked: true }, "PARKED"], [{ restock: true }, "RESTOCK"], [{ adjust: true }, "ADJUST"], [{ removal: true }, "REMOVING"]])
        assert.equal(sandbox(over).ctx.deleteRefusal("p1"), why);
    assert.equal(sandbox().ctx.deleteRefusal("gone"), "");
});

test("RW-7 wiring pins: signal routing, the delete gate, the sale guard", () => {
    const fs = require("node:fs"), path = require("node:path");
    const rd = (f) => fs.readFileSync(path.join(__dirname, "..", "..", "qml", f), "utf8");
    const dm = rd("model/DataModel.qml");
    assert.match(dm, /InventoryStore\.onRemoveStockApplied\(requestId, results, replay\)/);
    assert.match(dm, /InventoryStore\.onRemoveStockRejected\(requestId, rejection\)/);
    assert.match(dm, /InventoryStore\.deleteRefusal\(productId\) \|\| InventoryStore\.deleteProduct\(productId\)/);
    assert.match(dm, /InventoryStore\.hasQueuedRemoval\(parkedInv\.productId\)/);
    assert.match(rd("Main.qml"), /InventoryStore\.deleteRefusal\(pid\)/);
});

test("RW-8 a failed batch load is started again by the refusal; a running or finished one is left alone", () => {
    for (const [over, reloads] of [[{ hasMore: true }, 1], [{ hasMore: true, loading: true }, 0], [{ hasMore: true, refreshing: true }, 0],
        [{ mint: true }, 0], [{ loading: true }, 0], [{}, 0]]) {
        const h = sandbox(over);
        h.ctx.removeStockRefusal("p1");
        assert.equal(h.log.resync.length, reloads, JSON.stringify(over));
    }
});

test("RW-9 MONKEY: the picker hold is exactly 'a restock or a removal of THIS product is queued', over random outboxes", () => {
    let seed = 7;
    const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
    const types = ["restock", "removeStock", "adjustOrder", "completeOrder", undefined], ids = ["p1", "p2", "p3"], ents = ["inventory", "stock_batch"];
    const outbox = { items: [] };
    vm.createContext(outbox);
    vm.runInContext(extractFunction("model/OutboxStore.qml", "hasQueuedOperationFor"), outbox);
    const inv = { OutboxStore: outbox };
    vm.createContext(inv);
    for (const f of ["hasQueuedRestock", "hasQueuedRemoval", "hasQueuedStockChange"]) vm.runInContext(extractFunction("model/InventoryStore.qml", f), inv);
    for (let round = 0; round < 500; round++) {
        outbox.items = Array.from({ length: rnd(4) }, () => ({ opType: types[rnd(types.length)],
            ops: rnd(5) === 0 ? undefined : Array.from({ length: rnd(3) }, () => ({ entity: ents[rnd(2)], entityId: ids[rnd(3)] })) }));
        const want = outbox.items.some((i) => (i.opType === "restock" || i.opType === "removeStock")
            && (i.ops || []).some((o) => o.entity === "inventory" && o.entityId === "p1"));
        assert.equal(inv.hasQueuedStockChange("p1"), want, JSON.stringify(outbox.items));
    }
});
