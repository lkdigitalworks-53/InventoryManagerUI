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
  // PR #237 review: the server refuses an inventory `update` batch item that lowers stock without a reason, and the
  // client batch path (Gateway.recordMutations) carries no stockReason. That is safe only while every batch item built
  // in InventoryStore is a `create`. A future `update` there would be a terminal 400 for the WHOLE chunk.
  const batchActions = [...s.inventory.matchAll(/mutationItems\.push\(\{[^}]*?action:\s*\"([a-z_]+)\"/g)].map(m => m[1]);
  if (batchActions.length === 0) out.push('InventoryStore batch path: no mutationItems.push found, the guard cannot see the batch actions');
  if (batchActions.some(a => a !== 'create') && !/stockReason/.test(bodyOf(s.gateway, 'recordMutations')))
    out.push('InventoryStore batches a non-create inventory item but Gateway.recordMutations does not carry stockReason');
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
  ['inventory', 'mutationItems.push({ entityId: doc.productId, action: "create", before: null, after: doc });', 'mutationItems.push({ entityId: doc.productId, action: "update", before: null, after: doc });'],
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

test('EW-03 the batch guard is not blind and reads real batch pushes', () => {
  const s = live();
  // blind: the source has no batch push at all -> the rule must say so, not pass silently
  assert.ok(problems(Object.assign({}, s, { inventory: bodyOf(s.inventory, 'updateRefusal') })).some(p => /cannot see the batch actions/.test(p)));
  // the live source has at least the two create pushes of upsertMany
  const n = [...s.inventory.matchAll(/mutationItems\.push\(\{[^}]*?action:\s*"create"/g)].length;
  assert.ok(n >= 2, 'expected the upsertMany create pushes, saw ' + n);
  // a batch update is allowed only when recordMutations carries the reason
  const withUpdate = s.inventory.replace('mutationItems.push({ entityId: doc.productId, action: "create"', 'mutationItems.push({ entityId: doc.productId, action: "update"');
  assert.ok(problems(Object.assign({}, s, { inventory: withUpdate })).some(p => /does not carry stockReason/.test(p)));
  const carries = s.gateway.replace('after: it.after === undefined ? null : it.after\n', 'after: it.after === undefined ? null : it.after, stockReason: it.stockReason\n');
  assert.notEqual(carries, s.gateway, 'recordMutations normalizer text changed, update this test');
  assert.deepEqual(problems(Object.assign({}, s, { inventory: withUpdate, gateway: carries })), []);
});
