'use strict';

// IE1 (KNOWN-ISSUES 188, owner decision 2026-11-30): staff get no spreadsheet import or export of any data.
// Before IE1 the Inventory and Orders headers showed Import and Export to every role and Main.qml opened the sheets
// with no role check: a staff products export wrote Cost Price and Supplier (hidden from staff everywhere else), a
// staff orders export held every order, a staff products import created products.
// This file is the static wiring scan (the Felgo pages cannot load under qmltestrunner); the guard behaviour runs in
// importExportRoleBehaviour.test.js. The flags run in real Qt in tests/tst_AuthStore.qml. The device check is docs/superpowers/test-plans/2026-11-30-ie1-staff-no-import-export-test-plan.md.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('../../../functions/test/testSupport/qmlHelpers');

const REPO = path.resolve(__dirname, '..', '..', '..');
const rd = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');

// Strings and comments blanked (offsets kept), so a word in a comment never counts as code.
function blank(src) {
  return src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/g,
    (m) => m.replace(/[^\n]/g, ' '));
}
// Comments only blanked: strings stay, so `iconName: "export"` can be matched. Strings are matched too, so a "//"
// inside one ("https://…") is not read as the start of a comment.
function noComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/g,
    (m) => (m[0] === '/' ? m.replace(/[^\n]/g, ' ') : m));
}
function close(text, open) {
  let d = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') d++;
    else if (text[i] === '}' && --d === 0) return i;
  }
  return -1;
}
// The body of the innermost QML object block that contains offset `at`.
function enclosingBlock(text, at) {
  const b = blank(text);
  for (let i = at; i >= 0; i--) {
    if (b[i] !== '{') continue;
    const end = close(b, i);
    if (end > at) return text.slice(i, end + 1);
  }
  return '';
}
function qmlFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...qmlFiles(p));
    else if (e.name.endsWith('.qml')) out.push(p);
  }
  return out;
}
// A function's body by name, comments blanked.
function fnBody(src, name) {
  const s = noComments(src);
  const at = s.search(new RegExp('function\\s+' + name + '\\s*\\('));
  assert.ok(at >= 0, 'function ' + name + ' not found');
  const open = s.indexOf('{', at);
  return s.slice(open + 1, close(blank(s), open));
}
const firstStatement = (body) => body.trim().split('\n')[0].trim();

// `root.canImportExport`, alone or narrowed with `&&`. `|| anything` would widen it, so it does not pass.
const GATED_RE = /^root\.canImportExport(\s*&&[^|?]+)?$/;
const BUTTON_RE = /iconName:\s*"(import|export)"/g;
const buttons = [];
for (const f of qmlFiles(path.join(REPO, 'qml'))) {
  const src = noComments(fs.readFileSync(f, 'utf8'));
  for (const m of src.matchAll(BUTTON_RE)) buttons.push({ file: path.relative(REPO, f), kind: m[1], block: enclosingBlock(src, m.index) });
}

test('IE1-1 the flag asks the one role table, which allows owner, admin and manager only (never a "not staff" test)', () => {
  const line = rd('qml/model/AuthStore.qml').split('\n').find((l) => /readonly property bool canImportExport\s*:/.test(l));
  assert.ok(line, 'AuthStore.canImportExport is missing');
  assert.equal(line.replace(/\/\/.*$/, '').replace(/\s+/g, ' ').trim(),
    'readonly property bool canImportExport: RolePolicy.can(role, "importExport")');
  const table = load('RolePolicy.js');
  assert.deepEqual(['owner', 'admin', 'manager', 'staff', '', 'auditor', 'Owner'].map((r) => table.can(r, 'importExport')),
    [true, true, true, false, false, false, false]);
});

test('IE1-2 the scan finds every import and export button (7 today: Inventory 2, Orders 2, Sales 1, Staff 1, Stock register 1)', () => {
  const by = {};
  for (const b of buttons) by[b.file] = (by[b.file] || 0) + 1;
  assert.deepEqual(by, {
    'qml/pages/InventoryPage.qml': 2, 'qml/pages/OrdersPage.qml': 2, 'qml/pages/SalesPage.qml': 1, 'qml/pages/StaffPage.qml': 1,
    'qml/pages/StockRegisterPage.qml': 1,
  }, 'a new import/export button needs the same binding and a line here');
});

// The one narrower button (Q-RA2-1): importing PRODUCTS is owner/admin, so it binds canImportProducts instead.
const PRODUCTS_IMPORT = (b) => b.file === 'qml/pages/InventoryPage.qml' && b.kind === 'import';

test('IE1-3 every import or export button is visible only with root.canImportExport (products import: root.canImportProducts)', () => {
  for (const b of buttons) {
    const vis = b.block.match(/^\s*visible\s*:\s*([^\n]+)$/m);
    assert.ok(vis, b.file + ': the ' + b.kind + ' button has no visible binding');
    if (PRODUCTS_IMPORT(b)) assert.equal(vis[1].trim(), 'root.canImportProducts', 'the products import button');
    else assert.match(vis[1].trim(), GATED_RE, b.file + ': the ' + b.kind + ' button must bind visible to root.canImportExport');
  }
});

test('IE1-4 every page with such a button declares canImportExport defaulting to false', () => {
  for (const file of new Set(buttons.map((b) => b.file))) {
    const src = blank(rd(file));
    assert.match(src, /property bool canImportExport\s*:\s*false\b/, file + ' must default canImportExport to false');
  }
});

test('IE1-5 Main.qml passes AuthStore.canImportExport to all four pages', () => {
  const main = blank(rd('qml/Main.qml'));
  for (const page of ['OrdersPage', 'InventoryPage', 'SalesPage', 'StaffPage', 'StockRegisterPage']) {
    const at = main.search(new RegExp('\\b' + page + '\\s*\\{'));
    assert.ok(at >= 0, page + ' not instantiated in Main.qml');
    const body = main.slice(at, close(main, main.indexOf('{', at)));
    assert.match(body, /canImportExport\s*:\s*AuthStore\.canImportExport\b/, page + ' is not wired');
  }
});

test('IE1-5b the products import flag: table-driven, off by default on the page, wired by Main.qml', () => {
  const line = rd('qml/model/AuthStore.qml').split('\n').find((l) => /readonly property bool canImportProducts\s*:/.test(l));
  assert.equal(line.replace(/\/\/.*$/, '').replace(/\s+/g, ' ').trim(),
    'readonly property bool canImportProducts: canImportExport && RolePolicy.can(role, "manageInventory")');
  assert.match(blank(rd('qml/pages/InventoryPage.qml')), /property bool canImportProducts\s*:\s*false\b/);
  assert.match(blank(rd('qml/Main.qml')), /canImportProducts\s*:\s*AuthStore\.canImportProducts\b/);
});

test('IE1-6 the one export choke point (exportSheet.onFormatSelected) refuses first, before any export builder runs', () => {
  const main = noComments(rd('qml/Main.qml'));
  const at = main.search(/onFormatSelected\s*:\s*function\s*\(/);
  assert.ok(at >= 0);
  const open = main.indexOf('{', at);
  const body = main.slice(open + 1, close(blank(main), open));
  assert.match(firstStatement(body), /^if\s*\(\s*!\s*AuthService\.mayImportExport\s*\)\s*\{/);
  const guard = body.slice(0, close(blank(body), body.indexOf('{')) + 1);
  assert.match(guard, /\breturn\b/, 'the guard must return');
  assert.doesNotMatch(guard, /_export|XlsxService/, 'the guard must not export');
  // every export builder is reached only from there
  for (const fn of ['_exportProducts', '_exportOrders', '_exportSalesReport', '_exportStaff', '_exportStockRegister']) {
    const calls = (blank(rd('qml/Main.qml')).match(new RegExp('\\b' + fn + '\\s*\\(', 'g')) || []).length;
    assert.equal(calls, 2, fn + ': its definition plus the one call in onFormatSelected');
  }
});

test('IE1-7 the import dialog refuses at pick, at file read and at write time, before anything else', () => {
  const dlg = rd('qml/pages/ImportPreviewDialog.qml');
  assert.match(noComments(dlg), /readonly property bool allowed: mode === "products" \? AuthService\.mayImportProducts : AuthService\.mayImportExport/);
  assert.match(firstStatement(fnBody(dlg, 'pickAndStart')), /^if\s*\(\s*!\s*allowed\s*\)\s*return\b/);
  const pick = fnBody(dlg, 'importFromUserPath');
  assert.ok(pick.indexOf('!allowed') >= 0 && pick.indexOf('!allowed') < pick.indexOf('open()'));
  const apply = fnBody(dlg, '_apply');
  assert.ok(apply.indexOf('!allowed') >= 0 && apply.indexOf('!allowed') < apply.indexOf('upsertMany'));
});

// Every place in qml/ where `re` matches code (comments and strings ignored), as "file" or "file:function".
function codeSites(re) {
  const out = [];
  for (const f of qmlFiles(path.join(REPO, 'qml'))) {
    const code = blank(fs.readFileSync(f, 'utf8'));
    const fns = [...code.matchAll(/\bfunction\s+(\w+)\s*\(/g)].map((m) => ({
      name: m[1], from: m.index, to: close(code, code.indexOf('{', m.index)),
    }));
    for (const m of code.matchAll(re)) {
      if (/function\s+$/.test(code.slice(0, m.index))) continue;   // the definition itself
      if (/signal\s+$/.test(code.slice(0, m.index))) continue;     // the signal declaration
      const owner = fns.filter((x) => x.from < m.index && x.to > m.index).pop();   // innermost
      out.push(path.relative(REPO, f) + (owner ? ':' + owner.name : ''));
    }
  }
  return out.sort();
}

test('IE1-8 spreadsheet files are written and read only behind the two choke points', () => {
  assert.deepEqual(codeSites(/\bXlsxService\.write\w*\s*\(/g), [
    'qml/Main.qml:_exportOrders', 'qml/Main.qml:_exportProducts', 'qml/Main.qml:_exportSalesReport',
    'qml/Main.qml:_exportSalesReport', 'qml/Main.qml:_exportStaff', 'qml/Main.qml:_exportStockRegister',
  ], 'a new writer must go through exportSheet.onFormatSelected');
  assert.deepEqual(codeSites(/\bXlsxService\.read\w*\s*\(/g), ['qml/pages/ImportPreviewDialog.qml:_loadFile']);
  assert.deepEqual(codeSites(/\b_loadFile\s*\(/g), ['qml/pages/ImportPreviewDialog.qml:importFromUserPath']);
  assert.deepEqual(codeSites(/\b(?:InventoryStore|OrdersStore)\.upsertMany\s*\(/g),
    ['qml/pages/ImportPreviewDialog.qml:_apply', 'qml/pages/ImportPreviewDialog.qml:_apply']);
});

test('IE1-9 the sheets are opened only from the gated page signals', () => {
  // Main.qml is the only opener; each opener sits in a page's onImportRequested / onExportRequested handler.
  assert.deepEqual(codeSites(/\bimportDlg\.(?:pickAndStart|open)\s*\(/g), ['qml/Main.qml', 'qml/Main.qml']);
  assert.deepEqual(codeSites(/\bimportDlg\.importFromUserPath\s*\(/g).length, 1);
  assert.equal(codeSites(/\bexportSheet\.open\s*\(/g).length, 5);
  // and each of those signals is emitted only by a button the scan above checks
  assert.equal(codeSites(/\b(?:import|export)Requested\s*\(/g).length, buttons.length);
  for (const b of buttons) assert.match(blank(b.block), new RegExp('\\.' + b.kind + 'Requested\\s*\\('), b.file);
});

test('IE1-10 scanner self-check: a widened binding, a URL string and a comment are read correctly', () => {
  assert.match('root.canImportExport', GATED_RE);
  assert.match('root.canImportExport && root.ready', GATED_RE);
  assert.doesNotMatch('root.canImportExport || true', GATED_RE);
  assert.doesNotMatch('root.canImportExport && a || true', GATED_RE);
  assert.doesNotMatch('!root.canImportExport', GATED_RE);
  assert.equal(noComments('a: "https://x" // gone').trimEnd(), 'a: "https://x"');
});
