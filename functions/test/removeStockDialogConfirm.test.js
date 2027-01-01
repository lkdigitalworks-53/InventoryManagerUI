"use strict";

// P1 S2e-2c: the REAL body of RemoveStockDialog._confirm() over fake stores (same technique as
// restockDialogConfirm.test.js: the dialog imports Felgo and cannot load under qmltestrunner).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { load, extractFunction } = require("./testSupport/qmlHelpers");

const SRC = extractFunction("pages/RemoveStockDialog.qml", "_confirm");
const RF = load("RestockFlow.js");
const P = load("RemoveStockPlan.js");

function rig(over) {
    const o = Object.assign({ kind: P.KINDS[1], typed: "3", busy: false, answer: [true, false] }, over || {});
    const log = { toasts: [], calls: [], closed: 0 };
    const ctx = {
        busy: o.busy, productId: "p1", dlg: { _kind: o.kind, close: () => log.closed++ }, RestockFlow: RF, RemoveStockPlan: P,
        Toast: { show: (t) => log.toasts.push(t) }, console: { warn: () => {} },
        qsTr: (s) => ({ toString: () => s, arg(a) { return ctx.qsTr(s.replace(/%\d/, a)); } }),
        qtyField: { from: 1, to: 10, value: 1, locale: {}, contentItem: { text: o.typed }, valueFromText: (t) => Number(t) },
        reasonField: { text: "  torn  " },
        InventoryStore: { removeStock: (pid, kind, qty, reason, cb) => {
            log.calls.push([pid, kind, qty, reason]);
            if (o.boom) throw new Error("boom");
            if (o.answer) cb(...o.answer);
        } }
    };
    vm.createContext(ctx);
    vm.runInContext(SRC, ctx);
    ctx._confirm();
    log.toasts = log.toasts.map(String);
    return { log, ctx };
}

test("RD-1 applied: the typed quantity and kind are sent, the sheet closes and says what happened", () => {
    const { log, ctx } = rig();
    assert.deepEqual(log.calls, [["p1", "theft", 3, "torn"]]);
    assert.deepEqual([log.toasts, log.closed, ctx.busy], [["Removed 3 units: Stolen"], 1, false]);
});

test("RD-2 queued closes with a pending note; a refusal stays open with the store's text", () => {
    assert.match(rig({ answer: [true, true] }).log.toasts[0], /when the server confirms/);
    const no = rig({ answer: [false, false, "OFFLINE"] });
    assert.deepEqual([no.log.toasts, no.log.closed, no.ctx.busy], [["OFFLINE"], 0, false]);
    assert.match(rig({ answer: [false, false] }).log.toasts[0], /Could not remove stock/);
});

test("RD-3 nothing is sent while busy, without a kind, or with a quantity the field cannot book", () => {
    assert.equal(rig({ busy: true }).log.calls.length, 0);
    assert.match(rig({ kind: null }).log.toasts[0], /Choose what happened/);
    for (const typed of ["0", "11", "1.5", "", "x"]) assert.equal(rig({ typed: typed }).log.calls.length, 0, typed);
});

test("RD-4 a throw clears busy and tells the person to check the stock", () => {
    const { log, ctx } = rig({ boom: true });
    assert.equal(ctx.busy, false);
    assert.match(log.toasts[0], /Check the stock/);
});

test("RD-5 entry points: owner/admin with stock only, refusal before opening, feed kind routed and drawn", () => {
    const rd = (f) => fs.readFileSync(path.join(__dirname, "..", "..", "qml", f), "utf8");
    assert.match(rd("pages/EditProductDialog.qml"), /visible: AuthStore\.canManageInventory && !!_product && _product\.stock > 0/);
    assert.match(rd("Main.qml"), /InventoryStore\.removeStockRefusal\(pid\)/);
    assert.match(rd("Main.qml"), /RemoveStockDialog \{ id: removeStockDlg \}/);
    assert.match(rd("Main.qml"), /"stock_removed"/);
    // every list that draws the feed gives the row an icon AND a colour
    for (const f of ["pages/DashboardPage.qml", "pages/ActivityPage.qml", "pages/NotificationsSheet.qml"]) {
        assert.match(rd(f), /k === "stock_removed"\) return "warn"/, f);
        assert.match(rd(f), /k === "stock_removed"\) return Constants\.gradWarm/, f);
    }
});
