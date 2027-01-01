"use strict";
// RA2c, phone side. REAL function bodies run in Node: outbox ordering per login (OutboxStore), the refusal and conflict
// paths (StaffStore), the wait for a new profile (Gateway.whenSaved) and the stuck-writes label (DescribeItem).
// The Change operation itself and provisioning are in staffLinkChange.test.js / staffLinkPolicy.test.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { load, plain, extractFunction } = require("./testSupport/qmlHelpers");

const SM = load("StockMovements.js");
const SW = load("StuckWrites.js");
const DI = load("DescribeItem.js");

function outbox() {
    const ctx = { StockMovements: SM, StuckWrites: SW, Date, Object, Array, items: [], _inFlightKeys: {}, _save() {} };
    vm.createContext(ctx);
    vm.runInContext(["_keyFor", "_keysForItem", "_loginKeys", "_lastIndexForKey", "_isItemBlocked", "markInFlight", "_markDispatched",
        "_mayHaveLanded", "clearInFlight", "enqueue", "enqueueBatch", "enqueueOperation", "dueItems", "_claim", "markSent"]
        .map((n) => extractFunction("model/OutboxStore.qml", n)).join("\n"), ctx);
    return ctx;
}
const prof = (id, appUid, extra) => Object.assign({ staffId: id }, appUid ? { appUid } : {}, extra || {});
const write = (o, id, rec, before, after, action) => o.enqueue({ requestId: id, entity: "staff", entityId: rec,
    action: action || "update", before: before, after: after });
const link = (o, id, rec, uid) => write(o, id, rec, prof(rec), prof(rec, uid));
const unlink = (o, id, rec, uid) => write(o, id, rec, prof(rec, uid), prof(rec));
const move = (o, id, from, to, uid) => o.enqueueOperation({ requestId: id, opType: "staffLink", ops: [
    { kind: "mutation", entity: "staff", entityId: from, action: "update", before: prof(from, uid), after: prof(from) },
    { kind: "mutation", entity: "staff", entityId: to, action: "update", before: prof(to), after: prof(to, uid) }] });
const due = (o) => Array.from(o.dueItems(), (i) => i.requestId);
const ids = (o) => Array.from(o.items, (i) => i.requestId);

test("OBL-1 keys: a write that changes a login claims it; one that keeps it does not", () => {
    const o = outbox();
    assert.deepEqual(plain(o._keysForItem(unlink(o, "a", "S1", "u1"))), ["staff/S1", "login:u1"]);
    assert.deepEqual(plain(o._keysForItem({ entity: "staff", entityId: "S1", before: prof("S1", "u1"), after: prof("S1", "u1", { salary: 2 }) })), ["staff/S1"]);
    assert.deepEqual(plain(o._keysForItem({ entity: "staff", entityId: "S1", before: prof("S1", "u1"), after: null })), ["staff/S1", "login:u1"]);
    assert.deepEqual(plain(o._keysForItem({ entity: "inventory", entityId: "p", before: {}, after: { appUid: "u1" } })), ["inventory/p"]);
    assert.deepEqual(plain(o._keysForItem({ entity: "staff", entityId: "S1", deltas: { x: 1 } })), ["staff/S1"]);
    assert.deepEqual(plain(o._keysForItem({ entity: "staff", items: [{ entityId: "S1", before: prof("S1", "u1"), after: null }] })), ["staff/S1", "login:u1"]);
    assert.deepEqual(plain(o._keysForItem(move(o, "m", "S1", "S2", "u9"))), ["staff/S1", "staff/S2", "login:u9"], "each key once, or the move waits behind itself");
});

test("OBL-2 unlink on one profile is always sent before the link of that login on another, even when it is backing off", () => {
    const o = outbox();
    unlink(o, "free", "S1", "u1");
    link(o, "take", "S2", "u1");
    assert.deepEqual(due(o), ["free"]);
    o.items = o.items.map((i) => i.requestId === "free" ? Object.assign({}, i, { attempts: 1, nextAttemptAt: Date.now() + 60000 }) : i);
    assert.deepEqual(due(o), [], "the link waits");
    o.markSent("free");
    assert.deepEqual(due(o), ["take"]);
});

test("OBL-3 a link never merges into an earlier edit of the target profile (that would move it ahead of the unlink)", () => {
    const o = outbox();
    write(o, "edit", "S2", prof("S2"), prof("S2", "", { salary: 2 }));
    unlink(o, "free", "S1", "u1");
    write(o, "take", "S2", prof("S2", "", { salary: 2 }), prof("S2", "u1", { salary: 2 }));
    assert.deepEqual(ids(o), ["edit", "free", "take"]);
    assert.deepEqual(due(o), ["edit", "free"]);
});

test("OBL-4 a plain edit still merges into a queued link, and the link stays where it was", () => {
    const o = outbox();
    link(o, "take", "S1", "u1");
    write(o, "edit", "S1", prof("S1", "u1"), prof("S1", "u1", { salary: 3 }));
    assert.deepEqual(ids(o), ["take"]);
    assert.equal(o.items[0].after.salary, 3);
});

test("OBL-5 a queued move holds both profiles and the login", () => {
    const o = outbox();
    move(o, "m", "S1", "S2", "u1");
    link(o, "other", "S3", "u1");
    write(o, "edit", "S1", prof("S1"), prof("S1", "", { salary: 1 }));
    link(o, "free-login", "S4", "u2");
    assert.deepEqual(due(o), ["m", "free-login"]);
});

// ── StaffStore ────────────────────────────────────────────────────────────────────────────────────────────────

function staffStore(staff) {
    const calls = { refresh: 0, cancelled: 0, toast: [], forgot: [] };
    const ctx = {
        staff: staff, calls,
        refreshFromFirebase: (guard) => { calls.refresh++; assert.equal(guard(), true); return true; },
        loadingMore: false, _resetPending: false, _cancelRefresh: () => { calls.cancelled++; },
        Toast: { show: (m) => calls.toast.push(m) }, qsTr: (s) => s, _forgetRemoved: (id) => calls.forgot.push(id)
    };
    for (const fn of ["onStaffLinkRejected", "_rereadRoster", "_onMutationConflicted", "adoptAppUid", "findIndexById", "_clone"])
        vm.runInNewContext(extractFunction("model/StaffStore.qml", fn), ctx);
    return ctx;
}

test("SSR-1 a refused move re-reads the roster and names the reason; a discard re-reads and says nothing", () => {
    for (const [rejection, pattern] of [
        [{ error: "staff-link-taken" }, /already linked to another staff profile/],
        [{ error: "conflict" }, /changed on another device/],
        [{ error: "role-not-allowed" }, /Only owner\/admin/],
        [{}, /changed on another device/],
        [null, /changed on another device/],
        [{ error: "discarded", discarded: true }, /^$/]
    ]) {
        const c = staffStore([]);
        assert.match(c.onStaffLinkRejected(rejection), pattern, JSON.stringify(rejection));
        assert.equal(c.calls.refresh, 1);
    }
});

test("SSR-2 a conflict that drops our link re-reads the roster; an ordinary conflict does not", () => {
    const row = (appUid, salary) => Object.assign({ staffId: "S1", name: "A", salary }, appUid ? { appUid } : {});
    for (const [local, current, refreshes] of [
        [row("u1", 0), row("", 0), 1], [row("", 0), row("u2", 0), 1], [row("u1", 1), row("u1", 2), 0], [row("", 1), row("", 2), 0]
    ]) {
        const c = staffStore([local]);
        c._onMutationConflicted("staff", "S1", current, "update");
        assert.equal(c.calls.refresh, refreshes, JSON.stringify([local, current]));
        assert.deepEqual(plain(c.staff[0]), current);
        assert.equal(c.calls.toast.length, 1);
    }
    for (const [list, current] of [[[], row("u1", 0)], [[row("u1", 0)], null]]) {
        const c = staffStore(list);
        c._onMutationConflicted("staff", "S1", current, "update");
        assert.equal(c.calls.refresh, 0, "a record new here, or gone on the server, is not a refused link");
    }
});

test("SSR-3 adoptAppUid sets the server's link locally and ignores an unknown profile", () => {
    const c = staffStore([{ staffId: "S1", name: "A" }]);
    c.adoptAppUid("nope", "u1");
    assert.equal(c.staff[0].appUid, undefined);
    c.adoptAppUid("S1", "u1");
    assert.equal(c.staff[0].appUid, "u1");
});

test("SSR-4 a refusal during a load or a refresh still ends with a fresh read of the roster", () => {
    const loading = staffStore([]);
    loading.loadingMore = true;
    loading.onStaffLinkRejected({ error: "staff-link-taken" });
    assert.equal(loading._resetPending, true, "the running load restarts when its page returns");
    assert.equal(loading.calls.refresh, 0);
    const refreshing = staffStore([]);
    refreshing.onStaffLinkRejected({ error: "conflict" });
    assert.deepEqual([refreshing.calls.cancelled, refreshing.calls.refresh], [1, 1], "an older refresh (whose guard may refuse) is replaced");
});

// ── Gateway.whenSaved ─────────────────────────────────────────────────────────────────────────────────────────

function gateway(pendingAnswers) {
    const log = { done: [], timers: [], drains: 0 };
    const answers = pendingAnswers.slice();
    const ctx = {
        log, awaitTimeoutMs: 1000, _clearSeq: 0, root: {},
        OutboxStore: { hasPendingForEntity: () => answers.length > 1 ? answers.shift() : answers[0] },
        drainNow: () => { log.drains++; },
        Qt: { createQmlObject: () => {
            const t = { interval: 250, stopped: false, destroyed: false, handlers: [],
                triggered: { connect: (f) => t.handlers.push(f) }, start() {}, stop() { t.stopped = true; }, destroy() { t.destroyed = true; },
                tick() { t.handlers.forEach((f) => f()); } };
            log.timers.push(t);
            return t;
        } }
    };
    vm.runInNewContext(extractFunction("model/Gateway.qml", "whenSaved"), ctx);
    return ctx;
}

test("WS-1 nothing queued: done(true) at once, no timer", () => {
    const g = gateway([false]);
    g.whenSaved("staff", "S1", (ok) => g.log.done.push(ok));
    assert.deepEqual(g.log.done, [true]);
    assert.equal(g.log.timers.length, 0);
});

test("WS-2 queued: drains, waits, answers true once when the write leaves, and cleans the timer up", () => {
    const g = gateway([true, true, false]);
    g.whenSaved("staff", "S1", (ok) => g.log.done.push(ok));
    assert.equal(g.log.drains, 1);
    const t = g.log.timers[0];
    t.tick();
    assert.deepEqual(g.log.done, []);
    t.tick();
    assert.deepEqual(g.log.done, [true]);
    assert.ok(t.stopped && t.destroyed);
});

test("WS-3 never leaves: done(false) after awaitTimeoutMs, not before", () => {
    const g = gateway([true]);
    g.whenSaved("staff", "S1", (ok) => g.log.done.push(ok));
    const t = g.log.timers[0];
    t.tick(); t.tick(); t.tick();
    assert.deepEqual(g.log.done, []);
    t.tick();
    assert.deepEqual(g.log.done, [false]);
    assert.ok(t.stopped && t.destroyed);
});

test("WS-4 a sign-out during the wait: the caller is never answered and the timer is cleaned up", () => {
    const g = gateway([true, false]);
    g.whenSaved("staff", "S1", (ok) => g.log.done.push(ok));
    g._clearSeq++;   // what clear() does
    const t = g.log.timers[0];
    t.tick();
    assert.deepEqual(g.log.done, []);
    assert.ok(t.stopped && t.destroyed);
    assert.match(extractFunction("model/Gateway.qml", "clear"), /_clearSeq\+\+/);
});

// ── DescribeItem ──────────────────────────────────────────────────────────────────────────────────────────────

test("DI-1 a queued move is labelled with the profile it moves to, and never throws on a bad item", () => {
    const item = { opType: "staffLink", ops: [{ after: { name: "Old" } }, { after: { name: "Neha" } }] };
    assert.deepEqual(plain(DI.describe(item)), { title: "Staff profile link", detail: "Neha" });
    for (const ops of [[], [null], [{}]])
        assert.deepEqual(plain(DI.describe({ opType: "staffLink", ops })), { title: "Staff profile link", detail: "" });
});
