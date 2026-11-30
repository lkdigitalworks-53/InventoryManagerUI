'use strict';

// IE1 (KNOWN-ISSUES 188, owner decision 2026-11-30): staff get no spreadsheet import or export of any data.
// Before IE1 the Inventory and Orders headers showed Import and Export to every role and Main.qml opened the sheets
// with no role check: a staff products export wrote Cost Price and Supplier (hidden from staff everywhere else), a
// staff orders export held every order, a staff products import created products.
// These tests are static (the Felgo pages cannot load under qmltestrunner). The flag itself runs in real Qt in
// tests/tst_AuthStore.qml (role grid). The device check is docs/superpowers/test-plans/2026-11-30-ie1-staff-no-import-export-test-plan.md.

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
// Comments only blanked: strings stay, so `iconName: "export"` can be matched.
function noComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '));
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

test('IE1-2 the scan finds every import and export button (6 today: Inventory 2, Orders 2, Sales 1, Staff 1)', () => {
  const by = {};
  for (const b of buttons) by[b.file] = (by[b.file] || 0) + 1;
  assert.deepEqual(by, {
    'qml/pages/InventoryPage.qml': 2, 'qml/pages/OrdersPage.qml': 2, 'qml/pages/SalesPage.qml': 1, 'qml/pages/StaffPage.qml': 1,
  }, 'a new import/export button needs the same binding and a line here');
});

test('IE1-3 every import or export button is visible only with root.canImportExport', () => {
  for (const b of buttons) {
    const vis = b.block.match(/^\s*visible\s*:\s*([^\n]+)$/m);
    assert.ok(vis, b.file + ': the ' + b.kind + ' button has no visible binding');
    assert.match(vis[1].trim(), /^root\.canImportExport\b/, b.file + ': the ' + b.kind + ' button must bind visible to root.canImportExport');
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
  for (const page of ['OrdersPage', 'InventoryPage', 'SalesPage', 'StaffPage']) {
    const at = main.search(new RegExp('\\b' + page + '\\s*\\{'));
    assert.ok(at >= 0, page + ' not instantiated in Main.qml');
    const body = main.slice(at, close(main, main.indexOf('{', at)));
    assert.match(body, /canImportExport\s*:\s*AuthStore\.canImportExport\b/, page + ' is not wired');
  }
});

test('IE1-6 the one export choke point (exportSheet.onFormatSelected) refuses first, before any export builder runs', () => {
  const main = noComments(rd('qml/Main.qml'));
  const at = main.search(/onFormatSelected\s*:\s*function\s*\(/);
  assert.ok(at >= 0);
  const open = main.indexOf('{', at);
  const body = main.slice(open + 1, close(blank(main), open));
  assert.match(firstStatement(body), /^if\s*\(\s*!\s*AuthStore\.canImportExport\s*\)\s*return\b/);
  // every export builder is reached only from there
  for (const fn of ['_exportProducts', '_exportOrders', '_exportSalesReport', '_exportStaff']) {
    const calls = (blank(rd('qml/Main.qml')).match(new RegExp('\\b' + fn + '\\s*\\(', 'g')) || []).length;
    assert.equal(calls, 2, fn + ': its definition plus the one call in onFormatSelected');
  }
});

test('IE1-7 the import dialog refuses at pick time and again at write time, writing nothing', () => {
  const dlg = rd('qml/pages/ImportPreviewDialog.qml');
  assert.match(firstStatement(fnBody(dlg, 'pickAndStart')), /^if\s*\(\s*!\s*AuthStore\.canImportExport\s*\)\s*return\b/);
  const apply = fnBody(dlg, '_apply');
  assert.match(firstStatement(apply), /^if\s*\(\s*!\s*AuthStore\.canImportExport\s*\)\s*\{/);
  const guard = apply.slice(0, close(blank(apply), apply.indexOf('{')) + 1);
  assert.match(guard, /\breturn\b/, 'the write-time guard must return');
  assert.doesNotMatch(guard, /upsertMany|logic\.|OrdersStore\.|InventoryStore\./, 'the guard must not write');
  assert.ok(apply.indexOf('upsertMany') > apply.indexOf('return'), 'the guard runs before the first write');
});
