'use strict';

// IE1 behaviour (KNOWN-ISSUES 188, 200). The Felgo import dialog and Main.qml cannot load under qmltestrunner, so the
// REAL function bodies are cut out of the QML and run here against recording stubs. The wiring scan (who may call
// these functions at all) is importExportRoleGate.test.js.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { load } = require('../../../functions/test/testSupport/qmlHelpers');
const RolePolicy = load('RolePolicy.js');   // the flags ask the one role table

const REPO = path.resolve(__dirname, '..', '..', '..');
const rd = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8').replace(/\r\n/g, '\n');
const DLG = rd('qml/pages/ImportPreviewDialog.qml');
const MAIN = rd('qml/Main.qml');

// The text from `start` to the brace that closes the first block opened after it (comments and strings skipped).
function cut(src, start) {
  const at = src.search(start);
  assert.ok(at >= 0, 'not found: ' + start);
  const code = src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, (m) => m.replace(/[^\n]/g, ' '));
  let d = 0;
  for (let i = code.indexOf('{', at); i < code.length; i++) {
    if (code[i] === '{') d++;
    else if (code[i] === '}' && --d === 0) return src.slice(at, i + 1);
  }
  throw new Error('unbalanced: ' + start);
}
// The right-hand side of a one-line `readonly property bool NAME: <expr>`.
function boolExpr(src, name) {
  const m = src.match(new RegExp('readonly property bool ' + name + '\\s*:\\s*([^\\n]+)'));
  assert.ok(m, name + ' not found');
  return m[1].replace(/\/\/.*$/, '').trim();
}
const AUTH_EXPR = boolExpr(rd('qml/model/AuthStore.qml'), 'canImportExport');
const INV_EXPR = boolExpr(rd('qml/model/AuthStore.qml'), 'canManageInventory');
const MAY_EXPR = boolExpr(rd('qml/model/AuthService.qml'), 'mayImportExport');
const PRODUCTS_EXPR = boolExpr(rd('qml/model/AuthStore.qml'), 'canImportProducts');
const MAY_PRODUCTS_EXPR = boolExpr(rd('qml/model/AuthService.qml'), 'mayImportProducts');
const ALLOWED_EXPR = boolExpr(DLG, 'allowed');   // the dialog's one question, asked by every guard
const session = { role: 'owner', accessBlock: '' };
function flags() {
  const AuthStore = {
    get canImportExport() { return vm.runInNewContext(AUTH_EXPR, { RolePolicy, role: session.role }); },
    get canManageInventory() { return vm.runInNewContext(INV_EXPR, { RolePolicy, role: session.role }); },
    get canImportProducts() { return vm.runInNewContext(PRODUCTS_EXPR, { RolePolicy, role: session.role, canImportExport: this.canImportExport }); },
  };
  const AuthService = {
    get mayImportExport() { return vm.runInNewContext(MAY_EXPR, { AuthStore, accessBlock: session.accessBlock }); },
    get mayImportProducts() { return vm.runInNewContext(MAY_PRODUCTS_EXPR, { AuthStore, accessBlock: session.accessBlock }); },
  };
  return { AuthStore, AuthService };
}

function dialog({ role = 'owner', accessBlock = '', mode = 'products', rows = [{}], counts, dataModelRef = null, roleMidImport } = {}) {
  Object.assign(session, { role, accessBlock });
  const log = [];
  const note = (name) => (...a) => { log.push([name, ...a]); };
  const ctx = vm.createContext({
    ...flags(),
    mode, dataModelRef, busy: false, busyMessage: '', _applying: false,
    _readyRows: rows, _issueRows: [], _warnRows: [], _fileName: 'old.xlsx', _stockKind: 'opening', _needsStockKind: false,
    qsTr: (s) => s,
    open: note('open'), close: note('close'), _loadFile: note('load'), _toFileUrl: (p) => 'file://' + p,
    filePickRequested: note('pick'), importCompleted: note('completed'),
    logic: { updateProduct: note('updateProduct'), updateOrder: note('updateOrder'), adjustOrder: note('adjustOrder') },
    ActivityLog: { record: note('activity') },
    InventoryStore: { upsertMany: (r, cb, kind) => { log.push(['inventory.upsertMany', kind]); if (roleMidImport) session.role = roleMidImport; cb(counts); } },
    OrdersStore: {
      upsertMany: (r, cb) => { log.push(['orders.upsertMany']); cb(counts); },
      getById: (id) => ({ orderId: id, status: 'completed' }),
    },
  });
  Object.defineProperty(ctx, 'allowed', { get: () => vm.runInContext(ALLOWED_EXPR, ctx) });
  vm.runInContext("String.prototype.arg = function (v) { return this.replace(/%[0-9]/, v) }", ctx);
  for (const fn of ['pickAndStart', 'importFromUserPath', '_effectiveCount', '_apply', '_finishApply'])
    vm.runInContext(cut(DLG, new RegExp('\\n    function ' + fn + '\\s*\\(')), ctx);   // indented: the header comment names them too
  const names = () => log.map((e) => e[0]);
  const message = () => (log.find((e) => e[0] === 'completed') || [])[1];
  return { ctx, log, names, message };
}

const ROLES = ['owner', 'admin', 'manager', 'staff', '', 'Owner', 'removed'];
const BLOCKS = ['', 'removed', 'suspended', 'role', 'unverified', 'moved'];

test('IB-1 mayImportExport: owner, admin or manager AND no access block (every role against every block state)', () => {
  for (const role of ROLES) for (const accessBlock of BLOCKS) {
    Object.assign(session, { role, accessBlock });
    assert.equal(flags().AuthService.mayImportExport, ['owner', 'admin', 'manager'].includes(role) && accessBlock === '',
      `role "${role}", block "${accessBlock}"`);
  }
});

const REFUSED = [{ role: 'staff' }, { role: '' }, { role: 'manager', accessBlock: 'suspended' }, { role: 'owner', accessBlock: 'removed' }];
const REFUSED_PRODUCTS = REFUSED.concat([{ role: 'manager' }]);   // Q-RA2-1: a manager exports products, never imports them
const refused = (mode) => (mode === 'products' ? REFUSED_PRODUCTS : REFUSED);

test('IB-2 pickAndStart opens the file picker only when allowed; a refusal keeps the dialog state', () => {
  for (const who of REFUSED_PRODUCTS) {
    const d = dialog(who);
    d.ctx.pickAndStart();
    assert.deepEqual(d.names(), []);
    assert.equal(d.ctx._fileName, 'old.xlsx');
  }
  const d = dialog({ role: 'admin' });
  d.ctx.pickAndStart();
  assert.deepEqual(d.names(), ['pick']);
  assert.equal(d.ctx._fileName, '');
});

test('IB-3 a file picked after the role dropped is never opened or read, and the user is told', () => {
  for (const who of REFUSED_PRODUCTS) {
    const d = dialog(who);
    d.ctx.importFromUserPath('/tmp/a.xlsx');
    assert.deepEqual(d.names(), ['completed']);
    assert.equal(d.message(), 'Import is not available for your account');
  }
  const d = dialog();
  d.ctx._applying = true;   // an earlier orders import that never reported must not lock out the next file
  d.ctx.importFromUserPath('/tmp/a.xlsx');
  assert.deepEqual(d.names(), ['open', 'load']);
  assert.equal(d.ctx._applying, false);
  const empty = dialog({ role: 'staff' });
  empty.ctx.importFromUserPath('');
  assert.deepEqual(empty.names(), []);
});

test('IB-10 manager: the orders import is allowed, the products import is not (pick, file read and Import)', () => {
  const orders = dialog({ role: 'manager', mode: 'orders' });
  orders.ctx.pickAndStart();
  assert.deepEqual(orders.names(), ['pick']);
  const products = dialog({ role: 'manager', mode: 'products' });
  products.ctx.pickAndStart();
  assert.deepEqual(products.names(), []);
});

test('IB-4 Import after the role dropped writes nothing (both modes)', () => {
  for (const mode of ['products', 'orders']) for (const who of refused(mode)) {
    const d = dialog({ ...who, mode });
    d.ctx._apply();
    assert.deepEqual(d.names(), ['close', 'completed']);
    assert.equal(d.message(), 'Import is not available for your account');
    assert.equal(d.ctx.busy, false);
    assert.equal(d.ctx._applying, false);
  }
});

const productCounts = () => ({
  added: 2, updated: 2, skipped: 1,
  updatedProducts: [{ productId: 'PRD-001', fields: {} }, { productId: 'PRD-002', fields: {} }],
});

test('IB-5 owner and admin: product overwrites are applied and counted', () => {
  for (const role of ['owner', 'admin']) {
    const d = dialog({ role, counts: productCounts() });
    d.ctx._apply();
    assert.deepEqual(d.log.filter((e) => e[0] === 'updateProduct').map((e) => e[1]), ['PRD-001', 'PRD-002']);
    assert.equal(d.message(), 'Imported 4 rows · 1 skipped');
    assert.equal(d.ctx._applying, false);
    assert.equal(d.log.find((e) => e[0] === 'inventory.upsertMany')[1], 'opening', 'P1 F4b: the file\'s stock kind goes with the import');
  }
});

test('IB-6 role drops to manager while ids are reserved: overwrites are not sent, not counted as imported, and the summary says why', () => {
  const late = (counts) => dialog({ role: 'admin', roleMidImport: 'manager', counts });
  const d = late(productCounts());
  d.ctx._apply();
  assert.ok(!d.names().includes('updateProduct'));
  assert.equal(d.message(), 'Imported 2 rows · 1 skipped · 2 existing products not changed (only owner or admin can change a product)');
  const one = late({ added: 0, updated: 1, skipped: 0, updatedProducts: [{ productId: 'PRD-001', fields: {} }] });
  one.ctx._apply();
  assert.equal(one.message(), 'Imported 0 rows · 1 existing product not changed (only owner or admin can change a product)');
  const none = late({ added: 3, updated: 0, skipped: 0, updatedProducts: [] });
  none.ctx._apply();
  assert.equal(none.message(), 'Imported 3 rows');
});

test('IB-7 orders import: no second write while stock booking is still running', () => {
  let finish;
  const d = dialog({
    mode: 'orders',
    counts: { added: 1, updated: 0, skipped: 0, addedIds: ['ORD-001'], updatedOrders: [], updatedOrderFields: [] },
    dataModelRef: { completeImportedOrder: (id, cb) => { finish = cb; } },
  });
  d.ctx._apply();
  assert.equal(d.ctx.busy, false, 'the sheet stays dismissable');
  assert.equal(d.ctx._applying, true);
  d.ctx._apply();
  assert.equal(d.names().filter((n) => n === 'orders.upsertMany').length, 1);
  assert.equal(d.message(), undefined);
  finish({ understocked: false });
  assert.equal(d.message(), 'Imported 1 row');
  assert.equal(d.ctx._applying, false);
  assert.match(cut(DLG, /BottomSheet \{/), /primaryEnabled: [^\n]*&& !_applying\b/);
});

test('IB-8 the open import sheet closes itself when no longer allowed, but not in the middle of reserving ids', () => {
  assert.equal(ALLOWED_EXPR, 'mode === "products" ? AuthService.mayImportProducts : AuthService.mayImportExport');
  const handler = DLG.match(/\n\s*onAllowedChanged: ([^\n]+)/)[1];
  for (const [allowed, busy, closes] of [[false, false, 1], [false, true, 0], [true, false, 0], [true, true, 0]]) {
    let n = 0;
    vm.runInNewContext(handler, { allowed, busy, close: () => n++ });
    assert.equal(n, closes, `allowed ${allowed}, busy ${busy}`);
  }
});

const SHEET = cut(MAIN, /ExportSheet \{\n\s*id: exportSheet/);

test('IB-9 the open export sheet closes itself when no longer allowed', () => {
  assert.equal(boolExpr(SHEET, 'allowed'), 'AuthService.mayImportExport');
  const handler = SHEET.match(/\n\s*onAllowedChanged: ([^\n]+)/)[1];
  for (const [allowed, closes] of [[false, 1], [true, 0]]) {
    let n = 0;
    vm.runInNewContext(handler, { allowed, close: () => n++ });
    assert.equal(n, closes);
  }
});

test('IB-10 picking a format: refused builds no file and says so; allowed runs exactly the chosen export', () => {
  const body = cut(SHEET, /onFormatSelected: function/).replace(/^onFormatSelected:\s*/, '');
  const kinds = { products: '_exportProducts', orders: '_exportOrders', sales: '_exportSalesReport', staff: '_exportStaff', stockRegister: '_exportStockRegister' };
  for (const who of [{ role: 'owner', accessBlock: '' }, ...REFUSED]) {
    for (const [kind, fn] of Object.entries(kinds)) {
      Object.assign(session, { accessBlock: '' }, who);
      const ran = [];
      const app = { successMessage: '' };
      for (const f of Object.values(kinds)) app[f] = () => ran.push(f);
      const ctx = vm.createContext({ ...flags(), kind, app, qsTr: (s) => s, successToastTimer: { restart: () => ran.push('toast') } });
      vm.runInContext('(' + body + ')("xlsx")', ctx);
      const allowed = who.role === 'owner' && !who.accessBlock;
      assert.deepEqual(ran, allowed ? [fn] : ['toast'], `${who.role} ${who.accessBlock || ''} ${kind}`);
      assert.equal(app.successMessage, allowed ? '' : 'Export is not available for your account');
    }
  }
});
