'use strict';

// P1 F1 wiring guard. The QML files cannot be instantiated here (Felgo imports), so the rules that carry the Edit
// Product stock reason from the dialog to the ledger row are pinned by reading the sources. Behaviour is in
// tests/tst_InventoryStore_editReason.qml (CI) and functions/test/editReasonLedger.test.js.
// Plan: docs/superpowers/test-plans/2026-12-05-p1-f1-edit-reason-to-ledger-test-plan.md

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..', '..', '..');
const read = (...p) => fs.readFileSync(path.join(REPO, ...p), 'utf8');

function bodyOf(src, name) {
  const at = src.indexOf(`function ${name}(`);
  if (at < 0) return '';
  const open = src.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    if (src[i] === '}' && --depth === 0) return src.slice(open + 1, i);
  }
  return '';
}

// Broken rules (empty = wired). Takes the sources so a mutant can be proved.
function problems(s) {
  const out = [];
  if (!/function recordEdit\([^)]*stockReason\)/.test(s.gateway)) out.push('Gateway.recordEdit does not take stockReason');
  if (!/stockReason: stockReason,/.test(bodyOf(s.gateway, 'recordEdit'))) out.push('Gateway.recordEdit does not enqueue stockReason');
  if (!/stockReason: item\.stockReason,/.test(s.gateway)) out.push('Gateway send does not put item.stockReason on the wire');
  const enq = bodyOf(s.outbox, 'enqueue');
  if (!/StockMovements\.joinReasons\(candidate\.stockReason, call\.stockReason\)/.test(enq)) out.push('OutboxStore merge does not join the reasons');
  if (!/candidate\.action === "update"/.test(enq)) out.push('OutboxStore merge keeps a reason on a non-update item');
  if (!/call\.action === "update" \? StockMovements\.joinReasons\(""/.test(enq)) out.push('OutboxStore new item does not store the reason');
  const refusal = bodyOf(s.inventory, 'updateRefusal');
  if (!/StockMovements\.editReasonProblem\(products\[idx\]\.stock, fields\.stock, reason\)/.test(refusal)) out.push('updateRefusal does not check the stock reason');
  if (refusal.indexOf('restockHoldMessage') > refusal.indexOf('editReasonProblem')) out.push('updateRefusal: the restock hold must come first');
  if (refusal.indexOf('editReasonProblem') > refusal.indexOf('DocLimits')) out.push('updateRefusal: the reason check must come before the size check');
  const upd = bodyOf(s.inventory, 'updateProduct');
  if (!/updateRefusal\(productId, fields, reason\)/.test(upd)) out.push('updateProduct does not pass the reason to updateRefusal');
  if (!/Gateway\.recordEdit\("inventory", productId, "update", auditBefore, p, stockChange \? reasonText : ""\)/.test(upd)) out.push('updateProduct does not send the reason only with a stock change');
  if (!/InventoryStore\.updateRefusal\(root\.productId, fields, reasonField\.text\.trim\(\)\)/.test(s.dialog)) out.push('EditProductDialog does not pass the reason to updateRefusal');
  if (!/stockGoesDown \? qsTr\("Reason for the stock decrease \(required\)"\)/.test(s.dialog)) out.push('EditProductDialog label does not say the reason is required');
  if (!/stockReason: validated\.stockReason,/.test(s.index)) out.push('index.js recordMutation does not hand stockReason to applyMutation');
  return out;
}

const live = () => ({
  gateway: read('qml', 'model', 'Gateway.qml'), outbox: read('qml', 'model', 'OutboxStore.qml'),
  inventory: read('qml', 'model', 'InventoryStore.qml'), dialog: read('qml', 'pages', 'EditProductDialog.qml'),
  index: read('functions', 'index.js'),
});

test('EW-01 the stock reason is wired from the dialog to the server', () => {
  assert.deepEqual(problems(live()), []);
});

// Every rule above is proved by removing it.
const MUTANTS = [
  ['gateway', 'stockReason: stockReason,', ''],
  ['gateway', 'stockReason: item.stockReason,', ''],
  ['outbox', 'StockMovements.joinReasons(candidate.stockReason, call.stockReason)', 'call.stockReason'],
  ['outbox', 'candidate.action === "update"', 'true'],
  ['outbox', 'call.action === "update" ? StockMovements.joinReasons("", call.stockReason)', '""'],
  ['inventory', 'StockMovements.editReasonProblem(products[idx].stock, fields.stock, reason)', '""'],
  ['inventory', 'var refusal = updateRefusal(productId, fields, reason)', 'var refusal = updateRefusal(productId, fields)'],
  ['inventory', 'stockChange ? reasonText : ""', '""'],
  ['dialog', 'InventoryStore.updateRefusal(root.productId, fields, reasonField.text.trim())', 'InventoryStore.updateRefusal(root.productId, fields)'],
  ['dialog', 'stockGoesDown ? qsTr("Reason for the stock decrease (required)")', 'false ? qsTr("Reason for the stock decrease (required)")'],
  ['index', 'stockReason: validated.stockReason,', ''],
];
test('EW-02 each wiring rule fails when it is removed', () => {
  const survivors = [];
  for (const [key, from, to] of MUTANTS) {
    const s = live();
    const n = s[key].split(from).length - 1;
    assert.ok(n >= 1, `mutant does not match: ${key} ${from}`);
    s[key] = s[key].replace(from, to);
    if (problems(s).length === 0) survivors.push(`${key}: ${from}`);
  }
  assert.deepEqual(survivors, []);
});
