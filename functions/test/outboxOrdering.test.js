"use strict";

// OB1 + KNOWN-ISSUES 268: the REAL function bodies of qml/model/OutboxStore.qml run in Node, so merge and
// drain order are checked without Qt. QML instance tests: tests/tst_OutboxStore_ordering.qml (CI).

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { load, extractFunction } = require("./testSupport/qmlHelpers");

const SM = load("StockMovements.js");
const SW = load("StuckWrites.js");
const FNS = ["_keyFor", "_keysForItem", "_loginKeys", "_lastIndexForKey", "_isItemBlocked", "markInFlight", "_markDispatched", "_mayHaveLanded", "clearInFlight",
    "enqueue", "enqueueBatch", "enqueueDelta", "enqueueOperation", "dueItems", "_claim", "nextDueInMs", "markSent"];
const SRC = FNS.map((n) => extractFunction("model/OutboxStore.qml", n)).join("\n");

function store() {
    const ctx = { StockMovements: SM, StuckWrites: SW, Date, Object, Array, items: [], _inFlightKeys: {}, _save() {} };
    vm.createContext(ctx);
    vm.runInContext(SRC, ctx);
    return ctx;
}
const edit = (o, id, rec = "p1", extra = {}) => o.enqueue(Object.assign({ requestId: id, entity: "inventory", entityId: rec,
    action: "update", before: { v: "b" + id }, after: { v: id } }, extra));
const del = (o, id, rec = "p1") => edit(o, id, rec, { action: "delete", after: null });
const delta = (o, id, rec = "p1", n = -1) => o.enqueueDelta({ requestId: id, entity: "inventory", entityId: rec, deltas: { stock: n }, floors: {}, clamps: {} });
const op = (o, id, ...recs) => o.enqueueOperation({ requestId: id, opType: "completeOrder",
    ops: recs.map((r) => ({ kind: "delta", entity: "inventory", entityId: r, deltas: { stock: -1 } })) });
const ids = (list) => Array.from(list, (i) => i.requestId).join(",");
const backOff = (o, id, ms = 60000) => { o.items = o.items.map((i) => i.requestId === id ? Object.assign({}, i, { attempts: 1, nextAttemptAt: Date.now() + ms }) : i); };
const park = (o, id) => { o.items = o.items.map((i) => i.requestId === id ? Object.assign({}, i, { stuck: true, terminal: true, failures: 5 }) : i); };

test("OB1: two edits in a row still merge; the first id and before stay, the latest after wins", () => {
    const o = store(); edit(o, "a"); edit(o, "b");
    assert.equal(ids(o.items), "a");
    assert.deepEqual([o.items[0].before.v, o.items[0].after.v], ["ba", "b"]);
});

test("OB1 (250): an edit never merges across a queued delta, operation or batch of the same record", () => {
    for (const between of [(o) => delta(o, "m"), (o) => op(o, "m", "p1"),
        (o) => o.enqueueBatch({ requestId: "m", entity: "inventory", items: [{ entityId: "p1", action: "update" }] })]) {
        const o = store(); edit(o, "a"); between(o); edit(o, "b");
        assert.equal(ids(o.items), "a,m,b");
        assert.equal(o.items[0].after.v, "a");
    }
});

test("OB1: something queued for ANOTHER record in between does not stop a merge", () => {
    const o = store(); edit(o, "a"); delta(o, "m", "p2"); edit(o, "b");
    assert.equal(ids(o.items), "a,m");
});

test("OB1 (243/252): a delete is appended after an update and after a create, never merged", () => {
    for (const action of ["update", "create"]) {
        const o = store(); edit(o, "a", "p1", { action }); del(o, "d");
        assert.equal(ids(o.items), "a,d");
        assert.deepEqual([o.items[0].action, o.items[0].after.v, o.items[1].action], [action, "a", "delete"]);
    }
});

test("OB1: nothing merges into a queued delete", () => {
    const o = store(); del(o, "d"); edit(o, "a", "p1", { action: "create" });
    assert.equal(ids(o.items), "d,a");
});

test("OB1: an in-flight last item is not touched", () => {
    const o = store(); const a = edit(o, "a"); o.markInFlight(a); edit(o, "b");
    assert.equal(ids(o.items), "a,b");
    edit(o, "c");
    assert.equal(ids(o.items), "a,b", "c joins the waiting b");
});

test("OB1: a delta never merges across a queued edit, operation or delete; adjacent deltas still sum", () => {
    for (const between of [(o) => edit(o, "m"), (o) => op(o, "m", "p1"), (o) => del(o, "m")]) {
        const o = store(); delta(o, "a"); between(o); delta(o, "b");
        assert.equal(ids(o.items), "a,m,b");
        assert.equal(o.items[0].deltas.stock, -1);
    }
    const o = store(); delta(o, "a"); delta(o, "b", "p1", -2);
    assert.equal(ids(o.items), "a");
    assert.equal(o.items[0].deltas.stock, -3);
});

test("280: nothing merges into a write that may already be applied, and the newer edit survives", () => {
    const sentThenKilled = (o, it) => { o.markInFlight(it); o._inFlightKeys = {}; };
    const lostReply = (o, it) => { o.markInFlight(it); o.clearInFlight(it); backOff(o, it.requestId); };
    const retried = (o, it) => { lostReply(o, it); o.items = o.items.map((i) => Object.assign({}, i, { attempts: 0 })); };
    for (const happened of [sentThenKilled, lostReply, retried]) {
        for (const make of [edit, delta]) {
            const o = store(); happened(o, make(o, "a")); make(o, "b");
            assert.equal(ids(o.items), "a,b");
            make(o, "c");
            assert.equal(ids(o.items), "a,b", "the unsent follower still absorbs, so the queue grows by one");
        }
    }
});

test("280: a parked (refused) write still absorbs a correction", () => {
    const o = store(); o.markInFlight(edit(o, "a")); o._inFlightKeys = {}; park(o, "a"); edit(o, "b");
    assert.equal(ids(o.items), "a");
    assert.equal(o.items[0].after.v, "b");
});

test("268: a backing-off write holds its record; other records still go out", () => {
    const o = store(); edit(o, "a"); delta(o, "b"); edit(o, "c", "p2");
    backOff(o, "a");
    assert.equal(ids(o.dueItems()), "c");
    backOff(o, "a", -1);
    assert.equal(ids(o.dueItems()), "a,c");
    o.markSent("a");
    assert.equal(ids(o.dueItems()), "b,c");
});

test("268: the hold follows multi-record items, from a backing-off, parked or in-flight head", () => {
    for (const hold of [(o) => backOff(o, "a"), (o) => park(o, "a"), (o) => o.markInFlight(o.items[0])]) {
        const o = store(); edit(o, "a", "x"); op(o, "b", "x", "y"); edit(o, "c", "y"); edit(o, "d", "z");
        hold(o);
        assert.equal(ids(o.dueItems()), "d");
    }
});

test("268: the drain timer sleeps until the head is due, never spinning on what waits behind it", () => {
    const o = store(); edit(o, "a"); delta(o, "b");
    backOff(o, "a", 60000);
    assert.ok(o.nextDueInMs() > 59000);
    park(o, "a");
    assert.equal(o.nextDueInMs(), -1);
});

test("monkey: per record, only the oldest item is ever sent, no delta is lost and the queue drains", () => {
    let seed = 2026;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.floor((seed / 0x80000000) * n); };
    const recs = ["p1", "p2", "p3"];
    for (let round = 0; round < 200; round++) {
        const o = store(); let queuedSum = 0, sentSum = 0;
        const stockOf = (it) => it.ops ? 0 : (it.deltas ? it.deltas.stock : 0);
        const applied = new Set(); // requestIds the server holds: a replay changes nothing
        const apply = (it) => { if (!applied.has(it.requestId)) { applied.add(it.requestId); sentSum += stockOf(it); } };
        const send = (it) => { o.markInFlight(it); apply(it); o.markSent(it.requestId); o.clearInFlight(it); };
        const loseReply = () => { for (const it of Array.from(o.dueItems())) { o.markInFlight(it); apply(it); o.clearInFlight(it); } };
        for (let step = 0; step < 60; step++) {
            const rec = recs[rnd(3)], id = "r" + round + "-" + step, roll = rnd(9);
            if (roll === 0) edit(o, id, rec);
            else if (roll === 1) del(o, id, rec);
            else if (roll === 2) { delta(o, id, rec); queuedSum -= 1; }
            else if (roll === 3) op(o, id, rec, recs[rnd(3)]);
            else if (o.items.length) {
                const it = o.items[rnd(o.items.length)];
                if (roll === 4) backOff(o, it.requestId, rnd(2) ? 60000 : -1);
                else if (roll === 5) { if (!it.dispatched) park(o, it.requestId); } // refused means never applied
                else if (roll === 6) loseReply();
                else for (const d of o.dueItems()) send(d);
            }
            const due = o.dueItems();
            for (const d of due) {
                const at = o.items.findIndex((x) => x.requestId === d.requestId);
                for (const key of o._keysForItem(d))
                    assert.ok(!o.items.slice(0, at).some((x) => o._keysForItem(x).includes(key)), "overtook at " + id);
            }
            const wait = o.nextDueInMs();
            assert.equal(wait === 0, due.length > 0, "timer vs due at " + id);
        }
        o.items = o.items.map((i) => Object.assign({}, i, { stuck: false, terminal: false, nextAttemptAt: 0 }));
        while (o.items.length) { const due = o.dueItems(); assert.ok(due.length > 0, "deadlock"); for (const d of Array.from(due)) send(d); }
        assert.equal(sentSum, queuedSum, "a delta was lost or doubled");
    }
});
