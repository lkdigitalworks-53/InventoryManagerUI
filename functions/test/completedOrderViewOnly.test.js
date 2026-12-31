"use strict";
// RA2b-1 (owner decision 2026-12-30): a completed order is VIEW ONLY for a role without adjustOrders (today: staff). The server
// refuses every such write (index.handlers.sellerBinding.test.js), so the sheet must not offer one. The sheet cannot load under
// qmltestrunner, so its real expressions and its real _save / openFor guards are run or pinned here; the DataModel twin runs in
// tests/tst_DataModel_deleteGuards.qml and the flag in tests/tst_AuthStore.qml.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { load } = require("./testSupport/qmlHelpers");

const RolePolicy = load("RolePolicy.js");
const read = (rel) => fs.readFileSync(path.join(__dirname, "..", "..", rel), "utf8").replace(/\r\n/g, "\n");
const sheet = read("qml/pages/OrderDetailDialog.qml");
const model = read("qml/model/DataModel.qml");
const expr = (src, re) => { const m = src.match(re); assert.ok(m, "not found: " + re); return m[1]; };
const viewOnlyExpr = expr(sheet, /readonly property bool viewOnly: ([^\n]+)/);
const adjustFlag = expr(read("qml/model/AuthStore.qml"), /readonly property bool canAdjustOrders: ([^\n]+)/);

function viewOnly(role, status) {
    const canAdjustOrders = vm.runInNewContext(adjustFlag, { RolePolicy, role });
    return vm.runInNewContext(viewOnlyExpr, { _orderStatus: status, AuthStore: { canAdjustOrders } });
}

test("VO-01 view only exactly when the order is completed AND the role cannot adjust orders (every role against every status)", () => {
    for (const role of ["owner", "admin", "manager", "staff", "", "auditor", "Staff"])
        for (const status of ["pending", "processing", "completed", "out of stock", ""])
            assert.equal(viewOnly(role, status), status === "completed" && !["owner", "admin", "manager"].includes(role), role + " / " + status);
});

test("VO-02 a view-only sheet offers no Save, disables the whole form, and says why", () => {
    const primary = expr(sheet, /\n    primaryAction: ([^\n]+)/);
    assert.equal(vm.runInNewContext(primary, { viewOnly: true }), "");
    assert.equal(vm.runInNewContext(primary, { viewOnly: false }), "Save changes");
    const title = expr(sheet, /\n    sheetTitle: ([^\n]+)/);
    assert.equal(vm.runInNewContext(title, { viewOnly: true, orderId: "ORD-1" }), "Order #ORD-1");
    assert.equal(vm.runInNewContext(title, { viewOnly: false, orderId: "ORD-1" }), "Edit order #ORD-1");
    assert.match(sheet, /ColumnLayout \{\n        Layout\.fillWidth: true\n        spacing: dp\(Constants\.space3\)\n        enabled: !dlg\.viewOnly\n\n        \/\/ Customer block/);
    assert.match(sheet, /visible: dlg\.viewOnly\n        text: qsTr\("This order is completed\. Ask a manager to change it\."\)/);
});

test("VO-03 a view-only open takes no edit lock (a viewer must not lock a manager out); an editable open takes one", () => {
    const at = sheet.indexOf("        if (!viewOnly) {");
    assert.ok(at >= 0);
    const block = sheet.slice(at, sheet.indexOf("\n        open()", at));
    for (const only of [true, false]) {
        const taken = [];
        vm.runInNewContext(block, { viewOnly: only, id: "ORD-1", openedOrderId: "ORD-1", dlg: { orderId: "ORD-1" },
            LockManager: { acquire: (e, i) => taken.push(e + "/" + i) }, FailureCause: {}, _lockState: "", _lockHolder: null });
        assert.deepEqual(taken, only ? [] : ["order/ORD-1"], "viewOnly " + only);
    }
    assert.equal(sheet.split("LockManager.acquire(").length - 1, 2, "open and the retry from Save, which view only never reaches");
});

test("VO-04 _save writes nothing on a view-only sheet, and the guard is its first statement", () => {
    const body = sheet.slice(sheet.indexOf("function _save()"));
    const first = body.slice(body.indexOf("{") + 1).split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("//"))[0];
    assert.equal(first, "if (busy || viewOnly) return");
});

test("VO-05 DataModel refuses every write to a completed order without adjustOrders, before any store write, on the signal the sheet listens to", () => {
    const body = model.slice(model.indexOf("function onUpdateOrder("), model.indexOf("function onCompleteOrder("));
    const gate = body.indexOf('if (wasCompleted && !_can("adjustOrders")) {');
    assert.ok(gate >= 0);
    assert.match(body.slice(gate, gate + 250), /dispatcher\.orderUpdateRefused\(orderId, [^\n]*\)\n\s*return/);
    for (const writer of ["OrdersStore.updateOrder(", "_tryCompleteOrder(", "_reverseCompletedOrder("])
        assert.ok(body.indexOf(writer) > gate, writer + " must come after the gate");
    assert.match(sheet, /function onOrderUpdateRefused\(orderId, message\)/);
});
