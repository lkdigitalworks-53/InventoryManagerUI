"use strict";

// P1 S2e-2b: qml/helper/RemoveStockPlan.js runs here with its REAL text, and its plan goes through the REAL server code
// on the strict fake DB and back through reflect(), so "what the tap builds is what the server accepts" is proven.
// tests/tst_RemoveStockPlan.qml carries the core cases for CI's qmltestrunner.

const test = require("node:test");
const assert = require("node:assert/strict");
const OL = require("../lib/operationLogic");
const ML = require("../lib/movementLogic");
const { TS, strictDb, rowsOf } = require("./testSupport/strictDb");
const { load, plain } = require("./testSupport/qmlHelpers");

const Keys = load("OperationKeys.js");
const P = load("RemoveStockPlan.js");
const FC = load("FailureCause.js");
const DI = load("DescribeItem.js");

const T = "tenants/t1/";
const KEY = "removeStock:1781000000000-abc";
const bat = (id, n, over) => Object.assign({ batchId: id, productId: "p1", qtyRemaining: n }, over || {});
const input = (over) => Object.assign({ key: KEY, productId: "p1", productName: "Tomato", stock: 10,
    batches: [bat("B1", 2), bat("B2", 8)], kind: "theft", qty: 3, reason: "missing from shelf" }, over || {});
const build = (over) => plain(P.build(input(over)));
const takes = (plan) => plan.ops.filter((o) => o.entity === "stock_batch").map((o) => [o.entityId, -o.deltas.qtyRemaining]);
const refused = (over, reason) => assert.deepEqual(build(over), { ok: false, reason: reason }, JSON.stringify(over));

const db = () => strictDb({
    [T + "inventory/p1"]: { productId: "p1", name: "Tomato", stock: 10, price: 30 },
    [T + "stock_batches/B1"]: bat("B1", 2), [T + "stock_batches/B2"]: bat("B2", 8)
});
async function send(store, plan) {
    const v = OL.validateOperationRequest({ requestId: plan.key, opType: plan.opType, clientTimestamp: "2026-12-31T10:00:00.000Z", ops: plan.ops });
    assert.equal(v.ok, true, JSON.stringify(v));
    return OL.applyOperation(store, { tenantId: "t1", actorUid: "u", actorRole: "owner", requestId: v.requestId,
        opType: v.opType, ops: v.ops, clientTimestamp: v.clientTimestamp, serverTimestamp: TS, now: new Date("2026-12-31T10:00:00Z") });
}

test("RP-01 the picker offers exactly the server's six removal kinds, each with a label and help", () => {
    assert.deepEqual(plain(P.KINDS).map((k) => k.kind).sort(), ML.VALUE_KINDS.slice().sort());
    for (const k of plain(P.KINDS)) assert.ok(k.label.length > 2 && k.help.length > 10, k.kind);
    assert.equal(P.kindInfo("sale"), null);
});

test("RP-02 oldest batches first, only as many as needed; the feed row names the kind and the server's stock", () => {
    const p = build();
    assert.deepEqual(takes(p), [["B1", 2], ["B2", 1]]);
    assert.deepEqual(p.ops.map((o) => o.entity), ["stock_batch", "stock_batch", "inventory", "activity"]);
    assert.equal(p.ops[3].after.subtitle, "Stolen · -3 · now {{$stock}} in stock");
    assert.deepEqual(takes(build({ qty: 1 })), [["B1", 1]]);
});

test("RP-03 batches that are empty, another product's or unreadable are skipped; batches short of the stock still remove", () => {
    const junk = [null, bat("E", 0), bat("X", 5, { productId: "p2" }), bat("", 5), bat("N", "5"), bat("B1", 1)];
    assert.deepEqual(takes(build({ batches: junk })), [["B1", 1]]);
    for (const batches of [[], undefined, "no"]) assert.deepEqual(takes(build({ batches: batches })), []);
});

test("RP-04 fractions: float noise never drains an extra batch", () => {
    const p = build({ qty: 0.3, stock: 0.3, batches: [bat("A", 0.1), bat("B", 0.2), bat("C", 9)] });
    assert.deepEqual(takes(p).map((t) => t[0]), ["A", "B"]);
});

test("RP-05 refusals build nothing", () => {
    refused({ key: "restock:1-a" }, "bad-key");
    refused({ productId: "" }, "bad-product");
    refused({ kind: "sale" }, "bad-kind");
    for (const q of [0, -1, NaN, Infinity, "3"]) refused({ qty: q }, "bad-quantity");
    refused({ qty: 11 }, "not-enough-stock");
    refused({ stock: undefined }, "not-enough-stock");
    refused({ reason: "  " }, "reason-required");
    refused({ reason: "ab" }, "reason-required");
    refused({ reason: "x".repeat(501) }, "reason-too-long");
    refused({ reason: "a {{$stock}} b" }, "reserved-text");
    refused({ productName: "{{$stock}}" }, "reserved-text");
    const many = Array.from({ length: 151 }, (_, i) => bat("M" + i, 1));
    refused({ stock: 200, qty: 151, batches: many }, "too-many-batches");
    assert.equal(P.build(null).ok, false);
});

test("RP-06 a free sample needs no reason; every text a person can see is plain", () => {
    assert.equal(build({ kind: "free_sample", reason: "" }).ok, true);
    for (const r of ["bad-kind", "bad-quantity", "not-enough-stock", "reason-required", "reason-too-long", "too-many-batches", "too-large", "reserved-text"])
        assert.doesNotMatch(P.refusalText(r), /Please report/, r);
    assert.match(P.refusalText("bad-key"), /report/);
});

test("RP-07 round trip: every kind is accepted by the real server and reflected back", async () => {
    for (const k of ML.VALUE_KINDS) {
        const store = db();
        const out = await send(store, build({ kind: k }));
        assert.equal(out.ok, true, k + " " + JSON.stringify(out));
        const r = plain(P.reflect(out.results));
        assert.deepEqual([r.ok, r.productId, r.stock, r.batches], [true, "p1", 7,
            [{ batchId: "B1", qtyRemaining: 0 }, { batchId: "B2", qtyRemaining: 7 }]], k);
        assert.equal(r.activity.kind, "stock_removed");
        assert.match(r.activity.subtitle, /now 7 in stock/);
        assert.deepEqual(rowsOf(store).map((w) => [w.data.kind, w.data.qty]), [[k, -3]]);
    }
});

test("RP-08 the largest allowed batch spread is accepted by the server", async () => {
    const many = Array.from({ length: 150 }, (_, i) => bat("M" + i, 1));
    const docs = { [T + "inventory/p1"]: { productId: "p1", stock: 150, price: 1 } };
    for (const b of many) docs[T + "stock_batches/" + b.batchId] = b;
    const out = await send(strictDb(docs), build({ stock: 150, qty: 150, batches: many }));
    assert.equal(out.ok, true, JSON.stringify(out).slice(0, 200));
});

test("RP-09 reflect refuses anything that is not exactly one removal", () => {
    const d = { kind: "delta", entity: "inventory", entityId: "p1", after: { stock: 1 } };
    for (const bad of [null, {}, [], [d, d], [null], [{ kind: "mint" }], [d, { kind: "mutation", entity: "order", after: {} }]])
        assert.equal(P.reflect(bad).ok, false, JSON.stringify(bad));
});

test("RP-10 keys: only the removeStock prefix with a plain nonce", () => {
    assert.equal(Keys.removeStockKey("1-ab"), "removeStock:1-ab");
    for (const bad of ["", "a/b", "a~b", null]) assert.equal(Keys.removeStockKey(bad), "");
    for (const k of ["removeStock:", "restock:1", 5]) assert.equal(Keys.isRemoveStockKey(k), false);
});

test("RP-11 monkey: 1000 random removals build a plan the server accepts, or are refused", async () => {
    let seed = 11, built = 0, no = 0;
    const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    for (let i = 0; i < 1000; i++) {
        const a = rnd(4), b = rnd(6), stock = a + b + rnd(3);
        const p = build({ stock: stock, qty: rnd(12) - 1, kind: ML.VALUE_KINDS[rnd(6)], reason: rnd(6) === 0 ? "" : "counted",
            batches: [bat("B1", a), bat("B2", b)] });
        if (!p.ok) { no++; continue; }
        built++;
        const store = strictDb({ [T + "inventory/p1"]: { productId: "p1", stock: stock, price: 2 },
            [T + "stock_batches/B1"]: bat("B1", a), [T + "stock_batches/B2"]: bat("B2", b) });
        const out = await send(store, p);
        assert.equal(out.ok, true, JSON.stringify(out));
        const q = -p.ops.find((o) => o.entity === "inventory").deltas.stock;
        assert.equal(takes(p).reduce((s, t) => s + t[1], 0), Math.min(q, a + b));
    }
    assert.ok(built > 100 && no > 100, built + " built, " + no + " refused");
});

test("RP-12 rejection texts and the stuck-write label", () => {
    const kinds = { "insufficient-quantity": "stock", "not-found": "missing", conflict: "conflict", "request-id-in-use": "duplicate",
        "role-not-allowed": "role", "operation-too-large": "limit" };
    for (const code in kinds) assert.equal(FC.forRemoveStock({ error: code }, "Tomato").kind, kinds[code], code);
    assert.doesNotMatch(FC.forRemoveStock({ error: "role-not-allowed" }, "").text, /Nothing was/);
    assert.equal(FC.forRemoveStock({ error: "no-tenant-context" }, "").kind, "access");
    assert.equal(FC.forRemoveStock({ error: "invalid-removal" }, "").kind, FC.forRejection({ error: "invalid-removal" }, "").kind);
    assert.ok(FC.forRemoveStock(null, "").text.length > 0);
    assert.equal(DI.describe({ opType: "removeStock", ops: build().ops }).title, "Stock removal");
});

// KNOWN-ISSUES 318: every member can read activity_log and audit_log; only owner, admin and manager can read
// stock_movements. So the reason (a theft note) may reach the movement row and nothing else.
const MARK = "SECRET-7f3a";
const holding = (docs) => docs.filter((d) => JSON.stringify(d).indexOf(MARK) >= 0);

test("RP-09 the reason is on the movement and nowhere in the feed row, for every kind and any wording", () => {
    for (const k of ML.VALUE_KINDS) {
        for (const reason of [MARK, "  " + MARK + " · took it  ", MARK + " \u{1F625}\nsecond line", MARK + "x".repeat(450)]) {
            const plan = build({ kind: k, reason: reason });
            assert.equal(plan.ok, true, k + " " + plan.reason);
            const row = plan.ops.find((o) => o.entity === "activity").after;
            assert.deepEqual(holding([row]), [], k);
            assert.equal(holding(plan.ops.map((o) => o.movements || [])).length, 1, k);
        }
    }
});

test("RP-10 through the real server: only stock_movements holds the reason (not audit_log, activity_log or a working doc)", async () => {
    for (const k of ML.VALUE_KINDS) {
        const store = db();
        const out = await send(store, build({ kind: k, reason: MARK }));
        assert.equal(out.ok, true, JSON.stringify(out));
        const paths = holding(store.writes).map((w) => w.path);
        assert.equal(paths.length, 1, k + " " + paths.join());
        assert.match(paths[0], /\/stock_movements\//);
        assert.ok(store.writes.some((w) => w.path.indexOf("/audit_log/") >= 0), "the audit entries were written");
        assert.deepEqual(holding([out.results]), [], "the answer that reflect() reads");
    }
});

