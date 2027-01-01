"use strict";

// PR #243 review: the REAL bodies of the client code run in Node, so these are checked without Qt.
// R1 a write the server refuses for good must park (Retry/Discard), not hold its record for ever (268).
// R2 the unsynced overlay must show every queued edit of a record, not only the last (280 splits them).
// R3 a 401/408/429 answer to a delta or operation is not a decision about the write: keep it queued.

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { load, extractFunction } = require("./testSupport/qmlHelpers");

const SM = load("StockMovements.js");
const SW = load("StuckWrites.js");
const UO = load("UnsyncedOverlay.js");
const FNS = ["_keyFor", "_keysForItem", "_loginKeys", "_lastIndexForKey", "_isItemBlocked", "markInFlight", "_markDispatched", "_mayHaveLanded",
    "clearInFlight", "enqueue", "dueItems", "_claim", "markSent", "markFailed", "setStuckMeta", "retryNow", "isInFlight", "unsyncedByEntity"];
const SRC = FNS.map((n) => extractFunction("model/OutboxStore.qml", n)).join("\n");

function store() {
    const ctx = { StockMovements: SM, StuckWrites: SW, UnsyncedOverlay: UO, SendPolicy: { jittered: (d) => d },
        _backoffMs: [0], _rand: () => 0.5, Date, Object, Array, JSON, items: [], _inFlightKeys: {}, _save() {} };
    vm.createContext(ctx);
    vm.runInContext(SRC, ctx);
    return ctx;
}
const edit = (o, id, before, after) => o.enqueue({ requestId: id, entity: "inventory", entityId: "p1", action: "update", before, after });
const ids = (list) => Array.from(list, (i) => i.requestId).join(",");
// What Gateway does with a failed send.
function fail(o, state, id, status, code) {
    const it = o.items.find((i) => i.requestId === id);
    o.markInFlight(it);
    o.markFailed(id);
    SW.noteFailure(state, id, status, true, code);
    o.setStuckMeta(id, SW.metaOf(state, id));
    o.clearInFlight(it);
}
const parked = (o, id) => SW.isParkedItem(o.items.find((i) => i.requestId === id));
const plain = (v) => JSON.parse(JSON.stringify(v));

// ── R1 ───────────────────────────────────────────────────────────────────

const REFUSALS = [[400, "invalid-after"], [400, "movement-reason-required"], [403, "role-not-allowed"],
    [400, "unsupported-entity"], [500, "write-rejected"]];
const NOT_REFUSALS = [[500, "write-failed"], [500, "write-unavailable"], [503, "x"], [401, "invalid-token"], [408, "x"],
    [409, "conflict"], [429, "x"], [403, "no-tenant-context"], [403, ""], [404, undefined], [400, 7], ["timeout", "x"], [0, "x"], [200, ""]];

test("R1: a definitive refusal parks after the threshold; anything else never does", () => {
    for (const [status, code] of REFUSALS) assert.equal(SW.isRefusal(status, code), true, status + " " + code);
    for (const [status, code] of NOT_REFUSALS) assert.equal(SW.isRefusal(status, code), false, status + " " + code);
});

test("R1: a refused head parks instead of freezing its record; discarding it releases what waits", () => {
    for (const [status, code] of REFUSALS) {
        const o = store(), state = SW.newState();
        edit(o, "a", { v: 0 }, { v: 1 });
        for (let i = 0; i < SW.THRESHOLD - 1; i++) fail(o, state, "a", status, code);
        assert.equal(parked(o, "a"), false, "below the threshold");
        fail(o, state, "a", status, code);
        assert.equal(parked(o, "a"), true, status + " " + code);
        o.markSent("a"); // Discard
        edit(o, "b", { v: 0 }, { v: 2 });
        assert.equal(ids(o.dueItems()), "b");
    }
});

test("R1: a transient failure never parks", () => {
    for (const [status, code] of [[500, "write-failed"], [503, ""], [404, ""]]) {
        const o = store(), state = SW.newState();
        edit(o, "a", {}, { v: 1 });
        for (let i = 0; i < 12; i++) fail(o, state, "a", status, code);
        assert.equal(parked(o, "a"), false);
    }
});

test("R1: only a write-rejected park absorbs a later edit; other refusals queue it behind (no silent replay loss)", () => {
    for (const [status, code] of REFUSALS) {
        const o = store(), state = SW.newState();
        edit(o, "a", { v: 0 }, { v: 1 });
        for (let i = 0; i < SW.THRESHOLD; i++) fail(o, state, "a", status, code);
        edit(o, "b", { v: 1 }, { v: 2 });
        assert.equal(ids(o.items), code === "write-rejected" ? "a" : "a,b", code);
    }
});

test("R1: Retry on a refused park sends again, and one more refusal parks it at once", () => {
    const o = store(), state = SW.newState();
    edit(o, "a", {}, { v: 1 });
    for (let i = 0; i < SW.THRESHOLD; i++) fail(o, state, "a", 403, "role-not-allowed");
    assert.equal(ids(o.dueItems()), "");
    assert.equal(o.retryNow("a"), true);
    SW.clearTerminal(state, "a");
    assert.equal(ids(o.dueItems()), "a");
    fail(o, state, "a", 403, "role-not-allowed");
    assert.equal(parked(o, "a"), true);
});

// ── R2 ───────────────────────────────────────────────────────────────────

const shown = (o, server) => plain(UO.overlayAll([server], o.unsyncedByEntity("inventory"))[0]);
const sent = (o) => { const it = o.items[o.items.length - 1]; o.markInFlight(it); o.clearInFlight(it); };

test("R2: after a split, the overlay shows the changes of every queued edit", () => {
    const o = store();
    const v0 = { productId: "p1", price: 90, name: "a" }, v1 = { ...v0, price: 100 }, v2 = { ...v1, name: "b" };
    edit(o, "a", v0, v1); sent(o); edit(o, "b", v1, v2);
    assert.equal(ids(o.items), "a,b");
    assert.deepEqual(shown(o, v0), v2);
    assert.equal(o.unsyncedByEntity("inventory").p1.edit.requestId, "b");
});

test("R2: a field a later edit put back is shown put back, even when the server already has the first edit", () => {
    const o = store();
    const v0 = { productId: "p1", price: 90 }, v1 = { ...v0, price: 100 };
    edit(o, "a", v0, v1); sent(o); edit(o, "b", v1, v0);
    assert.deepEqual(shown(o, v0), v0);
    assert.deepEqual(shown(o, v1), v0);
});

test("R2: a single queued edit is returned as it was queued", () => {
    const o = store(); edit(o, "a", { v: 1 }, { v: 2 });
    assert.equal(o.unsyncedByEntity("inventory").p1.edit, o.items[0]);
});

test("R2 monkey: whatever is queued, sent or applied, the overlay equals the local record", () => {
    let seed = 243;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return Math.floor((seed / 0x80000000) * n); };
    const fields = ["price", "name", "size"];
    for (let round = 0; round < 500; round++) {
        const o = store();
        const origin = { productId: "p1", price: 0, name: 0, size: 0 };
        let local = origin, server = origin;
        for (let step = 0; step < 25; step++) {
            const roll = rnd(5);
            if (roll <= 2) {
                const next = { ...local, [fields[rnd(3)]]: rnd(3) };
                edit(o, "r" + step, local, next);
                local = next;
            } else if (roll === 3 && o.items.length) {
                sent(o);
            } else if (o.items.length && o.items[0].dispatched) {
                server = o.items[0].after; // applied by the server, reply lost
            }
            assert.deepEqual(shown(o, server), local, "round " + round + " step " + step);
        }
    }
});

// ── R3 ───────────────────────────────────────────────────────────────────

test("R3: an expired token, a request timeout or rate limiting keeps a delta / operation queued", () => {
    const ctx = vm.createContext({});
    vm.runInContext(extractFunction("model/Gateway.qml", "_classifyDeltaResponse"), ctx);
    const body = { ok: false, error: "invalid-token" };
    for (const status of [401, 408, 429, 500, 503, 0])
        assert.equal(ctx._classifyDeltaResponse(status, body).terminal, false, String(status));
    for (const status of [400, 403, 404, 409, 422])
        assert.equal(ctx._classifyDeltaResponse(status, body).terminal, true, String(status));
    assert.equal(ctx._classifyDeltaResponse(200, { ok: true }).terminal, true);
});

// ── R4 ───────────────────────────────────────────────────────────────────

test("R4: without a token drainNow marks nothing, so later edits still merge; with one it sends and marks", () => {
    for (const idToken of ["", undefined, "t"]) {
        const o = store(), sends = [];
        const ctx = vm.createContext({ AuthStore: { idToken }, OutboxStore: o, Array, _reschedule() {},
            _send: (i) => sends.push(i.requestId), _sendBatch() {}, _sendDelta() {}, _sendOperation() {} });
        vm.runInContext(extractFunction("model/Gateway.qml", "drainNow"), ctx);
        edit(o, "a", { v: 0 }, { v: 1 });
        ctx.drainNow();
        o._inFlightKeys = {}; // the app was closed, or the request ended
        edit(o, "b", { v: 1 }, { v: 2 });
        assert.equal(sends.join(), idToken ? "a" : "");
        assert.equal(ids(o.items), idToken ? "a,b" : "a");
        assert.equal(o.items[0].dispatched, idToken ? true : undefined);
    }
});

