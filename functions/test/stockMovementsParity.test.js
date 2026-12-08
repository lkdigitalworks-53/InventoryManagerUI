'use strict';
// P1 S2d-1: the client helper qml/helper/StockMovements.js (a QML `.pragma library` file) must agree with
// the server (lib/movementLogic.js + lib/gatewayLogic.js validateDeltaRequest) on what a valid explicit
// `movements` delta is. A client that sends what the server rejects gets a TERMINAL 4xx on a queued stock
// change, so drift here loses stock writes, not just labels. Also runs the helper's own unit cases
// (the QML file tests/tst_StockMovements.qml mirrors them; this is the copy that runs without Qt).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ML = require('../lib/movementLogic');
const GL = require('../lib/gatewayLogic');

const file = path.join(__dirname, '..', '..', 'qml', 'helper', 'StockMovements.js');
const src = fs.readFileSync(file, 'utf8');
assert.match(src, /^\.pragma library\s*$/m, 'helper must stay a pragma library file');
const ctx = {};
vm.runInNewContext(src.replace(/^\.pragma library\s*$/m, '') +
  '\nthis.api = { KIND_DIRECTION, SERVER_ONLY_KINDS, STOCK_KINDS, HINT_KINDS, stockKindProblem, MAX_MOVEMENTS, MAX_REASON, EPSILON, hasMovements, make, validate, canCoalesce, mergeMovements, editReasonProblem, joinReasons };', ctx);
// values come from another realm: JSON round trip gives plain objects strict deepEqual accepts
const plain = (v) => JSON.parse(JSON.stringify(v));
const H = ctx.api;

// What the server decides for the same call, with no floors or clamps: request validation, then the
// applied-delta check (applied == requested when nothing clamps).
function serverAccepts(entity, deltas, movements) {
  const body = { entity, entityId: 'p1', requestId: 'r1', deltas, movements };
  const v = GL.validateDeltaRequest(body);
  if (!v.ok) return { ok: false, error: v.error };
  if (v.movements.length > 0 && !ML.totalsMatch(v.movements, deltas.stock)) return { ok: false, error: 'movement-qty-mismatch' };
  return { ok: true };
}

test('SM-1 constants mirror the server: kinds + directions, caps, epsilon', () => {
  assert.deepEqual(plain(H.KIND_DIRECTION), ML.KIND_DIRECTION);
  assert.deepEqual(Object.keys(plain(H.KIND_DIRECTION)), ML.MOVEMENT_KINDS, 'same kinds in the same order (the register page lists them in this order)');
  assert.deepEqual(plain(H.SERVER_ONLY_KINDS), ML.SERVER_ONLY_KINDS);
  assert.deepEqual(plain(H.STOCK_KINDS), ML.STOCK_KINDS);
  assert.equal(H.MAX_MOVEMENTS, ML.MAX_MOVEMENTS);
  assert.equal(H.MAX_REASON, ML.MAX_REASON);
});

test('SM-2 make: trims, defaults a missing/non-string reason to "", cuts to the server limit, never sends valueAtCost', () => {
  assert.deepEqual(plain(H.make('receipt', 5, '  hello  ')), { kind: 'receipt', qty: 5, reason: 'hello' });
  assert.equal(H.make('receipt', 5).reason, '');
  assert.equal(H.make('receipt', 5, null).reason, '');
  assert.equal(H.make('receipt', 5, 42).reason, '');
  const long = H.make('receipt', 5, 'x'.repeat(900));
  assert.equal(long.reason.length, ML.MAX_REASON);
  assert.equal(H.validate('inventory', { stock: 5 }, {}, [long]), '');
  // cut that lands on a space: the cut text is trimmed again, so it is still within the limit
  const spaced = H.make('receipt', 5, 'x'.repeat(ML.MAX_REASON - 1) + ' ' + 'y'.repeat(50));
  assert.equal(spaced.reason, 'x'.repeat(ML.MAX_REASON - 1));
  assert.ok(!('valueAtCost' in H.make('sale', -1, 'r')));
});

test('SM-3 validate: no movements is always fine (server derives the row)', () => {
  assert.equal(H.validate('inventory', { stock: 5 }, {}, undefined), '');
  assert.equal(H.validate('inventory', { stock: 5 }, { stock: 0 }, null), '');
  assert.equal(H.validate('stock_batch', { qtyRemaining: -1 }, {}, undefined), '');
});

test('SM-4 validate: one error code per fault, same codes as the server', () => {
  const ok = [{ kind: 'receipt', qty: 5, reason: '' }];
  const cases = [
    ['inventory', { stock: 5 }, {}, [], 'invalid-movements'],
    ['inventory', { stock: 5 }, {}, 'x', 'invalid-movements'],
    ['inventory', { stock: 5 }, {}, { kind: 'receipt', qty: 5 }, 'invalid-movements'],
    ['inventory', { stock: 5 }, {}, [null], 'invalid-movements'],
    ['inventory', { stock: 5 }, {}, [5], 'invalid-movements'],
    ['inventory', { stock: 5 }, {}, new Array(51).fill({ kind: 'adjustment', qty: 1 }), 'too-many-movements'],
    ['stock_batch', { stock: 5 }, {}, ok, 'movements-require-inventory'],
    ['inventory', { qty: 5 }, {}, ok, 'movements-require-stock-delta'],
    ['inventory', undefined, {}, ok, 'movements-require-stock-delta'],
    ['inventory', { stock: '5' }, {}, ok, 'movements-require-stock-delta'],
    ['inventory', { stock: NaN }, {}, ok, 'movements-require-stock-delta'],
    ['inventory', { stock: 5 }, {}, [{ kind: 'bogus', qty: 5 }], 'invalid-movement-kind'],
    ['inventory', { stock: 5 }, {}, [{ qty: 5 }], 'invalid-movement-kind'],
    ['inventory', { stock: 5 }, {}, [{ kind: 'toString', qty: 5 }], 'invalid-movement-kind'],
    ['inventory', { stock: 0 }, {}, [{ kind: 'adjustment', qty: 0 }], 'invalid-movement-qty'],
    ['inventory', { stock: 5 }, {}, [{ kind: 'receipt', qty: '5' }], 'invalid-movement-qty'],
    ['inventory', { stock: 5 }, {}, [{ kind: 'receipt', qty: Infinity }], 'invalid-movement-qty'],
    ['inventory', { stock: -5 }, {}, [{ kind: 'receipt', qty: -5 }], 'invalid-movement-qty'],
    ['inventory', { stock: 5 }, {}, [{ kind: 'sale', qty: 5 }], 'invalid-movement-qty'],
    ['inventory', { stock: 5 }, {}, [{ kind: 'receipt', qty: 5, reason: 7 }], 'invalid-movement-reason'],
    ['inventory', { stock: 5 }, {}, [{ kind: 'receipt', qty: 5, reason: 'x'.repeat(501) }], 'invalid-movement-reason'],
    ['inventory', { stock: 5 }, { stock: 0 }, ok, 'movements-with-clamps'],
    ['inventory', { stock: 6 }, {}, ok, 'movement-qty-mismatch'],
  ];
  for (const [entity, deltas, clamps, movements, code] of cases) {
    assert.equal(H.validate(entity, deltas, clamps, movements), code, JSON.stringify([entity, deltas, clamps, movements]));
  }
});

test('SM-5 validate: accepts every kind with its own direction, a split that sums, float noise, a null reason', () => {
  for (const kind of Object.keys(ML.KIND_DIRECTION)) {
    const dir = ML.KIND_DIRECTION[kind] || 1;
    if (ML.SERVER_ONLY_KINDS.indexOf(kind) >= 0) {
      // P1 F4a: only the server writes `opening`; both sides refuse it with the same code
      assert.equal(H.validate('inventory', { stock: 3 }, {}, [{ kind, qty: 3 }]), 'invalid-movement-kind', kind);
      continue;
    }
    assert.equal(H.validate('inventory', { stock: 3 * dir }, {}, [{ kind, qty: 3 * dir, reason: 'water damage' }]), '', kind);
  }
  assert.equal(H.validate('inventory', { stock: 7 }, {}, [{ kind: 'receipt', qty: 10 }, { kind: 'sale', qty: -3 }]), '');
  assert.equal(H.validate('inventory', { stock: 0.3 }, {}, [{ kind: 'receipt', qty: 0.1 }, { kind: 'receipt', qty: 0.2 }]), '');
  assert.equal(H.validate('inventory', { stock: 5 }, {}, [{ kind: 'receipt', qty: 5, reason: null }]), '');
  assert.equal(H.validate('inventory', { stock: 5 }, { }, new Array(1).fill({ kind: 'receipt', qty: 5 })), '');
  assert.equal(H.validate('inventory', { stock: 50 }, {}, new Array(50).fill({ kind: 'receipt', qty: 1 })), '');
  // a non-object clamps is ignored, exactly as the server does (typeof body.clamps === 'object' else {})
  assert.equal(H.validate('inventory', { stock: 5 }, 'x', [{ kind: 'receipt', qty: 5 }]), '');
  assert.equal(H.validate('inventory', { stock: 5 }, null, [{ kind: 'receipt', qty: 5 }]), '');
});

test('SM-6 hasMovements: only a non-empty array counts', () => {
  assert.equal(H.hasMovements([{}]), true);
  for (const v of [undefined, null, [], {}, 'x', 0]) assert.equal(H.hasMovements(v), false);
});

test('SM-7 canCoalesce: derived+derived keeps the old rule; explicit mixed with derived never merges', () => {
  const ex = (n, clamps) => ({ movements: new Array(n).fill({ kind: 'adjustment', qty: 1 }), clamps: clamps || {} });
  assert.equal(H.canCoalesce({}, {}), true);
  assert.equal(H.canCoalesce({ clamps: { stock: 0 } }, { clamps: {} }), true);
  assert.equal(H.canCoalesce(undefined, undefined), true);
  assert.equal(H.canCoalesce(ex(1), {}), false);
  assert.equal(H.canCoalesce({}, ex(1)), false);
  assert.equal(H.canCoalesce(ex(1), { movements: [] }), false);
  assert.equal(H.canCoalesce(ex(1), ex(1)), true);
  assert.equal(H.canCoalesce(ex(25), ex(25)), true);
  assert.equal(H.canCoalesce(ex(25), ex(26)), false);
  assert.equal(H.canCoalesce(ex(1, { stock: 0 }), ex(1)), false);
  assert.equal(H.canCoalesce(ex(1), ex(1, { stock: 0 })), false);
});

test('SM-11 canCoalesce: explicit items need EQUAL floors (a merged item keeps one floor map); derived keeps the old rule', () => {
  const ex = (floors, n, clamps) => ({ movements: new Array(n || 1).fill({ kind: 'adjustment', qty: 1 }), floors, clamps: clamps || {} });
  // equal: same keys and values, absent counts as empty
  assert.equal(H.canCoalesce(ex({}), ex({})), true);
  assert.equal(H.canCoalesce(ex(undefined), ex({})), true);
  assert.equal(H.canCoalesce(ex(null), ex(undefined)), true);
  assert.equal(H.canCoalesce(ex({ stock: 0 }), ex({ stock: 0 })), true);
  // a non-object floors value is treated as empty, never throws
  assert.equal(H.canCoalesce(ex('x'), ex({})), true);
  assert.equal(H.canCoalesce(ex(5), ex(undefined)), true);
  // different: a floored sale never merges with an unfloored restock, either order
  assert.equal(H.canCoalesce(ex({ stock: 0 }), ex({})), false);
  assert.equal(H.canCoalesce(ex({}), ex({ stock: 0 })), false);
  assert.equal(H.canCoalesce(ex({ stock: 0 }), ex({ stock: 1 })), false);
  assert.equal(H.canCoalesce(ex({ stock: 0 }), ex({ qty: 0 })), false);
  assert.equal(H.canCoalesce(ex({ stock: 0, qty: 0 }), ex({ stock: 0 })), false);
  assert.equal(H.canCoalesce(ex({ stock: undefined }), ex({ qty: undefined })), false); // same count, key absent on one side
  // the other rules still apply with equal floors
  assert.equal(H.canCoalesce(ex({ stock: 0 }, 1, { stock: 0 }), ex({ stock: 0 })), false);
  assert.equal(H.canCoalesce(ex({ stock: 0 }, 25), ex({ stock: 0 }, 26)), false);
  assert.equal(H.canCoalesce(ex({ stock: 0 }, 25), ex({ stock: 0 }, 25)), true);
  // derived + derived: floors never mattered here, rule unchanged (legacy behaviour pinned elsewhere)
  assert.equal(H.canCoalesce({ floors: { stock: 0 } }, { floors: {} }), true);
});

test('SM-8 mergeMovements: call order, no mutation of either input, tolerates an empty side', () => {
  const a = [{ kind: 'receipt', qty: 10 }];
  const b = [{ kind: 'sale', qty: -3 }];
  const m = plain(H.mergeMovements(a, b));
  assert.deepEqual(m, [{ kind: 'receipt', qty: 10 }, { kind: 'sale', qty: -3 }]);
  assert.equal(a.length, 1);
  assert.equal(b.length, 1);
  assert.deepEqual(plain(H.mergeMovements(undefined, b)), plain(b));
  assert.deepEqual(plain(H.mergeMovements(a, undefined)), plain(a));
  assert.deepEqual(plain(H.mergeMovements(undefined, undefined)), []);
});

test('SM-9 parity matrix: client validate agrees with the server on every kind x sign x total', () => {
  const kinds = Object.keys(ML.KIND_DIRECTION);
  let compared = 0;
  for (const kind of kinds) {
    for (const qty of [-2.5, -1, 1, 4]) {
      for (const stock of [qty, qty + 1, 0]) {
        const movements = [{ kind, qty, reason: 'r' }];
        const s = serverAccepts('inventory', { stock }, movements);
        const c = H.validate('inventory', { stock }, {}, movements);
        assert.equal(c === '', s.ok, JSON.stringify({ kind, qty, stock, c, s }));
        if (!s.ok) assert.equal(c, s.error, JSON.stringify({ kind, qty, stock }));
        compared++;
      }
    }
  }
  assert.equal(compared, kinds.length * 12);
});

test('SM-10 seeded monkey: 6000 random delta calls, client and server never disagree on accept vs reject', () => {
  let seed = 20261028;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const kinds = Object.keys(ML.KIND_DIRECTION).concat(['bogus', undefined, 7]);
  const qtys = [1, -1, 2, -2, 0.5, -0.5, 0, NaN, '3', null, 10, -10];
  let accepted = 0;
  // 6000, was 4000 (P1 F4a): `opening` is a kind both sides always refuse, which thinned the accept branch below its floor.
  for (let i = 0; i < 6000; ++i) {
    const n = 1 + Math.floor(rnd() * 4);
    const movements = [];
    let sum = 0;
    for (let j = 0; j < n; ++j) {
      const m = { kind: pick(kinds), qty: pick(qtys) };
      if (rnd() < 0.3) m.reason = pick(['', 'x', 'y'.repeat(500), 'z'.repeat(501), 5, null]);
      movements.push(m);
      if (typeof m.qty === 'number' && isFinite(m.qty)) sum += m.qty;
    }
    const stock = rnd() < 0.7 ? sum : pick([sum + 1, 0, 5]);
    const entity = rnd() < 0.9 ? 'inventory' : 'stock_batch';
    const deltas = rnd() < 0.95 ? { stock } : { qty: stock };
    const s = serverAccepts(entity, deltas, movements);
    const c = H.validate(entity, deltas, {}, movements);
    assert.equal(c === '', s.ok, JSON.stringify({ entity, deltas, movements, c, s }));
    if (s.ok) accepted++;
  }
  assert.ok(accepted > 100, 'monkey must reach the accept branch (' + accepted + ')');
});

// ── P1 F1: Edit Product stock decrease needs a reason. The client refuses BEFORE queuing because the server's 400
// would be terminal and lose the queued edit, so the two predicates must agree on every input.
test('SM-F1-1 editReasonProblem agrees with the server checkStockReason on a table of (before, after, reason)', () => {
  const stocks = [0, 1, 2, 5, 5.5, 0.1 + 0.2, 0.3, -1, undefined, null, NaN, '5'];
  const reasons = [undefined, null, '', ' ', 'ab', 'abc', ' abc ', '\u200b\u200b\u200b', '\u0000\u0000\u0000', 'a b', 'x'.repeat(500)];
  let n = 0;
  for (const b of stocks) for (const a of stocks) for (const r of reasons) {
    const server = ML.checkStockReason('inventory', 'update', { stock: b }, { stock: a }, r);
    const client = H.editReasonProblem(b, a, r);
    assert.equal(client === '', server.ok, JSON.stringify({ b, a, r }));
    n++;
  }
  assert.ok(n > 1000);
});

test('SM-F1-2 joinReasons: distinct, trimmed, joined, capped at the server limit, no lone surrogate', () => {
  assert.equal(H.joinReasons('a b', 'c d'), 'a b; c d');
  assert.equal(H.joinReasons('x y', 'x y'), 'x y');
  assert.equal(H.joinReasons(undefined, ' x '), 'x');
  const cut = H.joinReasons('a'.repeat(499), '\ud83d\ude00 more');
  assert.ok(cut.length <= ML.MAX_REASON);
  assert.ok(!/[\ud800-\udbff]$/.test(cut));
  // whatever it returns, the server takes it
  assert.equal(ML.checkStockReason('inventory', 'update', { stock: 5 }, { stock: 1 }, cut).ok, true);
});

// PR #237 second sweep, KNOWN-ISSUES 253: `a` is a list joined by an earlier merge; `b` is dropped when it is ANY one of its parts.
test('SM-F1-3 joinReasons: a reason that is already one part of the joined text is not repeated', () => {
  assert.equal(H.joinReasons('recount; damaged', 'damaged'), 'recount; damaged');
  assert.equal(H.joinReasons('recount; damaged', 'recount'), 'recount; damaged');
  assert.equal(H.joinReasons('recount; damaged', ' damaged '), 'recount; damaged');
  assert.equal(H.joinReasons('recount; damaged', 'water'), 'recount; damaged; water');
  // a part must match WHOLE: a word inside another reason is a different reason
  assert.equal(H.joinReasons('damaged in rain', 'rain'), 'damaged in rain; rain');
  assert.equal(H.joinReasons('recount; damaged', 'count'), 'recount; damaged; count');
  // ... and a PREFIX of a part is a different reason too (a missing closing "; " in the check would drop it)
  assert.equal(H.joinReasons('recount; damaged', 'dam'), 'recount; damaged; dam');
  assert.equal(H.joinReasons('damaged in rain', 'damaged'), 'damaged in rain; damaged');
  // three edits with the same two reasons end as two parts, in the order first typed
  let t = H.joinReasons('', 'recount');
  for (const r of ['damaged', 'damaged', 'recount', 'damaged']) t = H.joinReasons(t, r);
  assert.equal(t, 'recount; damaged');
  // known limit (KNOWN-ISSUES 253): a typed reason that itself holds "; " is matched as one whole text
  assert.equal(H.joinReasons('a b', 'a b; c d'), 'a b; a b; c d');
});

test('SM-F1-4 joinReasons monkey: never repeats a part, never over the cap, never empty from a non-empty side, the server takes it', () => {
  let seed = 4242;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const words = ['recount', 'damaged', 'lost', 'water', 'expired', ' recount ', '', ' ', 'x'.repeat(300), '😀 hi'];
  for (let run = 0; run < 400; run++) {
    let t = '';
    const seen = [];
    for (let i = 0, n = 1 + rnd(8); i < n; i++) {
      const w = words[rnd(words.length)];
      t = H.joinReasons(t, w);
      if (w.trim() !== '') seen.push(w.trim());
      assert.ok(t.length <= ML.MAX_REASON, 'cap');
      assert.ok(!/[\ud800-\udbff]$/.test(t), 'no lone surrogate');
      assert.equal(t, t.trim(), 'trimmed');
    }
    if (seen.length > 0) assert.notEqual(t, '', 'a typed reason is never lost to an empty text');
    // a short joined text never holds the same part twice
    if (t.length < ML.MAX_REASON - 10) {
      const parts = t.split('; ');
      assert.equal(new Set(parts).size, parts.length, JSON.stringify(t));
    }
    if (t !== '') assert.equal(ML.checkStockReason('inventory', 'update', { stock: 5 }, { stock: 1 }, t).ok, visibleOk(t));
  }
  function visibleOk(t) { return ML.visibleLength(t.trim()) >= ML.MIN_REASON_LENGTH; }
});
