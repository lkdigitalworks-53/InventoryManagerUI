'use strict';

// P1 S4c-1: the stock register spreadsheet. Runs the REAL helper text against bodies built by the REAL server
// read model (lib/stockRegisterMath), so the phone's columns and the server's numbers cannot drift apart.
// Design: docs/superpowers/specs/2027-01-03-p1-s4c1-register-export-design.md

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { load, plain, extractFunction } = require('./testSupport/qmlHelpers.js');
const Math4 = require('../lib/stockRegisterMath.js');
const Movement = require('../lib/movementLogic.js');

const X = load('StockRegisterExport.js');
const Model = load('StockRegisterModel.js');
const rd = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

const OFF = 19800000;
const at = (y, m0, d, h) => Date.UTC(y, m0, d, h || 0) - OFF;
const FROM = at(2026, 3, 1), TO = at(2026, 4, 1);          // April 2026 (IST)
const WIN = { fromMs: FROM, toMs: TO, text: Model.rangeText(FROM, TO), label: 'Apr 2026' };
const OPTS = { role: 'owner', businessName: 'Al-Libaas', showAll: false };

const row = (productId, kind, qty, t) => ({ productId, kind, qty, serverTimestamp: t === undefined ? FROM + 1000 : t });
function body(movements, products, extra) {
  const r = Math4.buildRegister(movements, products, { fromMs: FROM, toMs: TO });
  return Object.assign({ ok: true, window: { fromMs: FROM, toMs: TO }, readAt: TO + 1000 }, plain(r), extra || {});
}
const build = (b, o, w) => X.build(b, w === undefined ? WIN : w, Object.assign({}, OPTS, o || {}));
const register = (r) => plain(r.sheets[0].sections[1]);
const header = (r) => plain(r.sheets[0].sections[0].rows);
const headerValue = (r, k) => header(r).filter((x) => x[0] === k).map((x) => x[1]);
// one exported row as { columnName: value }
const cells = (r, i) => { const s = register(r); return Object.fromEntries(s.headers.map((h, c) => [h, s.rows[i || 0][c]])); };

const ALL_KINDS_LEDGER = [
  row('p1', 'receipt', 100, FROM - 5000),
  row('p1', 'opening', 7), row('p1', 'receipt', 50), row('p1', 'sale', -30), row('p1', 'sales_return', 4),
  row('p1', 'loss', -1), row('p1', 'theft', -2), row('p1', 'destroyed', -3), row('p1', 'write_off', -5),
  row('p1', 'gift', -6), row('p1', 'free_sample', -8), row('p1', 'adjustment', 9), row('p1', 'adjustment', -10),
];
const ALL_STOCK = 100 + 7 + 50 - 30 + 4 - 1 - 2 - 3 - 5 - 6 - 8 + 9 - 10;

test('SRX-01 every ledger kind lands in its own column and the row adds up to closing', () => {
  const r = build(body(ALL_KINDS_LEDGER, [{ productId: 'p1', name: 'Rida', stock: ALL_STOCK }]));
  assert.equal(r.ok, true);
  assert.deepEqual(register(r).headers, [
    'Product', 'Product ID', 'Opening balance', 'Opening stock entered', 'Receipts', 'Customer returns', 'Supplies',
    'Net supplies', 'Lost', 'Stolen', 'Destroyed', 'Written off', 'Gift', 'Free sample', 'Stock gain',
    'Stock shortage', 'Closing balance', 'Remarks']);
  assert.deepEqual(register(r).rows[0], ['Rida', 'p1', 100, 7, 50, 4, 30, 26, 1, 2, 3, 5, 6, 8, 9, 10, ALL_STOCK, '']);
});

test('SRX-02 the workbook has one sheet, three sections, and every row is as wide as its headers', () => {
  const r = build(body(ALL_KINDS_LEDGER, [{ productId: 'p1', name: 'Rida', stock: ALL_STOCK }]));
  assert.equal(r.sheets.length, 1);
  assert.equal(r.sheets[0].name, 'Stock register');
  assert.match(r.sheets[0].title, /56\(2\)/);
  assert.equal(r.sheets[0].sections.length, 3);
  for (const s of r.sheets[0].sections) for (const line of s.rows) assert.equal(line.length, s.headers.length);
  assert.equal(r.suggestedName, 'stock-register_2026-04-01_to_2026-04-30.xlsx');
});

test('SRX-03 header: workspace name, blank GSTIN and address, period, read time, authentication lines', () => {
  const r = build(body(ALL_KINDS_LEDGER, [{ productId: 'p1', name: 'Rida', stock: ALL_STOCK }]));
  assert.deepEqual(headerValue(r, 'Business name'), ['Al-Libaas']);
  assert.deepEqual(headerValue(r, 'GSTIN'), [X.BLANK]);
  assert.deepEqual(headerValue(r, 'Address of place of business'), [X.BLANK]);
  assert.deepEqual(headerValue(r, 'Period'), [WIN.text]);
  assert.match(headerValue(r, 'Stock data read')[0], /1 May 2026, 12:00 am \(IST\)/);
  assert.deepEqual(plain(r.sheets[0].sections[2].rows).map((x) => x[0]),
    ['Authenticated by (name, designation)', 'Signature', 'Date']);
  assert.ok(!/digital/i.test(JSON.stringify(r.sheets)), 'no signature claim');
});

test('SRX-04 no address or person detail can reach the sheet: build takes no such input', () => {
  const r = build(body(ALL_KINDS_LEDGER, []), { address: '12 Home Street', phone: '999' });
  assert.ok(!JSON.stringify(r.sheets).includes('Home Street'));
});

test('SRX-05 a blank or missing business name prints a line to fill, not "undefined"', () => {
  for (const n of ['', '   ', undefined, null, 7]) {
    assert.deepEqual(headerValue(build(body(ALL_KINDS_LEDGER, []), { businessName: n }), 'Business name'), [X.BLANK], String(n));
  }
});

test('SRX-06 only roles with importExport may export; everyone else is told why', () => {
  const b = body(ALL_KINDS_LEDGER, []);
  for (const role of ['owner', 'admin', 'manager']) assert.equal(build(b, { role }).ok, true, role);
  for (const role of ['staff', '', 'Owner', 'toString', undefined, null, 5]) {
    const r = build(b, { role });
    assert.equal(r.ok, false, String(role));
    assert.match(r.text, /owner, an admin or a manager/);
  }
});

test('SRX-07 no answer, or an answer for another period, exports nothing', () => {
  const b = body(ALL_KINDS_LEDGER, []);
  for (const [bad, win] of [[null, WIN], [undefined, WIN], [{}, WIN], [{ ok: false }, WIN], [b, null],
    [b, { fromMs: FROM, toMs: TO + 1 }], [Object.assign({}, b, { products: 'x' }), WIN]]) {
    const r = build(bad, {}, win);
    assert.equal(r.ok, false);
    assert.match(r.text, /Load the register/);
  }
  assert.equal(X.build(b, WIN).ok, false, 'no options at all is refused, not thrown');
});

test('SRX-08 a period with nothing to list is refused', () => {
  for (const b of [body([], []), body([], [{ productId: 'p', name: 'Idle', stock: 0 }])]) {
    const r = build(b);
    assert.equal(r.ok, false);
    assert.match(r.text, /nothing to export/i);
  }
});

test('SRX-09 a product row the phone cannot read refuses the whole export', () => {
  const b = body(ALL_KINDS_LEDGER, []);
  b.products.push({ productId: 'broken' });
  const r = build(b);
  assert.equal(r.ok, false);
  assert.match(r.text, /incomplete/);
});

test('SRX-10 a quantity under a kind this app does not know refuses; a zero one is ignored', () => {
  const b = body(ALL_KINDS_LEDGER, []);
  b.products[0].kinds.purchase_return = { in: 0, out: 0 };
  assert.equal(build(b).ok, true);
  b.products[0].kinds.purchase_return = { in: 0, out: 1 };
  assert.match(build(b).text, /Update the app/);
});

test('SRX-11 a row that does not add up is never written: tampered closing, wrong-direction or junk quantity', () => {
  const spoil = [
    (p) => { p.closing += 1; },
    (p) => { p.opening -= 0.5; },
    (p) => { p.kinds.sale.in = 5; },                       // a sale that ADDS stock has no column
    (p) => { p.kinds.receipt.out = 5; },
    (p) => { p.kinds.loss.out = '1'; },
    (p) => { p.kinds.loss = null; },
    (p) => { delete p.kinds; },
  ];
  spoil.forEach((f, i) => {
    const b = body(ALL_KINDS_LEDGER, []);
    f(b.products[0]);
    const r = build(b);
    assert.equal(r.ok, false, 'case ' + i);
    assert.match(r.text, /do not add up/, 'case ' + i);
  });
});

test('SRX-12 an older server with no opening kind still exports (column 0)', () => {
  const b = body([row('p', 'receipt', 5)], []);
  delete b.products[0].kinds.opening;
  assert.equal(cells(build(b))['Opening stock entered'], 0);
});

test('SRX-13 hidden quiet products follow the screen switch and the sheet says so', () => {
  const b = body([row('p', 'receipt', 5)], [{ productId: 'p', name: 'A', stock: 5 }, { productId: 'q', name: 'B', stock: 0 }]);
  b.products.push(Object.assign({}, b.products[0], { productId: 'q', name: 'B', opening: 0, closing: 0, inTotal: 0, outTotal: 0,
    currentStock: 0, ledgerStock: 0, movementCount: 0, reconciles: true, kinds: {} }));
  const off = build(b);
  assert.equal(register(off).rows.length, 1);
  assert.match(headerValue(off, 'Note').join(' '), /1 product with no stock history is not listed/);
  const on = build(b, { showAll: true });
  assert.equal(register(on).rows.length, 2);
  assert.ok(!/not listed/.test(headerValue(on, 'Note').join(' ')));
});

test('SRX-14 ledger/stock mismatch and unreadable ledger rows are warned, not refused', () => {
  const b = body([row('p', 'receipt', 5), row('p', 'nonsense', 1)], [{ productId: 'p', name: 'A', stock: 9 }]);
  const r = build(b);
  assert.equal(r.ok, true);
  const warnings = headerValue(r, 'WARNING');
  assert.equal(warnings.length, 2);
  assert.match(warnings.join(' '), /disagree/);
  assert.match(warnings.join(' '), /1 ledger row could not be read/);
  assert.match(cells(r).Remarks, /Ledger 5 vs stock 9/);
});

test('SRX-15 a deleted product stays in the register and is marked', () => {
  const r = build(body([row('abcdef123', 'receipt', 5), row('abcdef123', 'sale', -5)], []));
  assert.equal(cells(r).Product, 'Product abcdef');
  assert.equal(cells(r)['Product ID'], 'abcdef123');
  assert.equal(cells(r).Remarks, 'Deleted product');
});

test('SRX-16 an unfinished period is labelled; a finished one is not; no read time says so', () => {
  const ledger = [row('p', 'receipt', 5)];
  const running = build(body(ledger, [], { readAt: TO - 1 }));
  assert.match(headerValue(running, 'Note').join(' '), /had not ended/);
  const done = build(body(ledger, [], { readAt: TO }));
  assert.ok(!/had not ended/.test(headerValue(done, 'Note').join(' ')));
  const unknown = build(body(ledger, [], { readAt: 0 }));
  assert.deepEqual(headerValue(unknown, 'Stock data read'), ['time not reported']);
});

test('SRX-17 net supplies can be negative and is not part of closing', () => {
  const r = build(body([row('p', 'sale', -2, FROM - 10), row('p', 'sales_return', 2)], []));
  assert.equal(cells(r)['Net supplies'], -2);
  assert.equal(cells(r)['Closing balance'], 0);
});

test('SRX-18 quantities are numbers, float noise is cleaned, large values stay exact', () => {
  const r = build(body([row('p', 'receipt', 0.1), row('p', 'receipt', 0.2), row('p', 'opening', 123456789.125)], []));
  const c = cells(r);
  assert.equal(c.Receipts, 0.3);
  assert.equal(c['Opening stock entered'], 123456789.125);
  assert.ok(Object.is(c.Supplies, 0), 'no -0 and no string');
  assert.equal(typeof c['Closing balance'], 'number');
});

test('SRX-19 safeText: nothing user-typed becomes a formula or a link', () => {
  for (const s of ['=1+1', '=HYPERLINK("http://x")', '+91 98', '-cmd', '@SUM(A1)']) {
    assert.equal(X.safeText(s).charAt(0), ' ', s);
  }
  // QXlsx turns these into hyperlinks (its urlPattern, copied here)
  const qxlsx = /^([fh]tt?ps?:\/\/)|(mailto:)|(file:\/\/)/;
  for (const s of ['http://a.com', 'https://a.com', 'ftp://a', 'write mailto:x@y.com', 'see file:///etc', 'HTTP://A']) {
    assert.ok(!qxlsx.test(X.safeText(s)), s);
    assert.ok(!qxlsx.test(X.safeText(s).toLowerCase()), s);
  }
  assert.equal(X.safeText('a\u0000b\u0007c\u001Fd\uFFFE'), 'abcd');
  assert.equal(X.safeText('a\r\n\tb'), 'a b');
  assert.equal(X.safeText('\u0001=2'), ' =2', 'stripping must not uncover a formula');
  assert.equal(X.safeText('Rida 2:1 – रिदा'), 'Rida 2:1 – रिदा');
  assert.equal(X.safeText(null), '');
  assert.equal(X.safeText(undefined), '');
});

test('SRX-20 every text cell of the workbook goes through safeText', () => {
  const b = body([row('=id', 'receipt', 1)], [{ productId: '=id', name: '=cmd|calc', stock: 1 }]);
  const r = build(b, { businessName: '=evil' });
  const all = r.sheets[0].sections.flatMap((s) => s.rows.flat()).filter((v) => typeof v === 'string');
  assert.ok(all.every((v) => v.charAt(0) !== '='), JSON.stringify(all));
});

test('SRX-21 two products with one name stay two rows', () => {
  const r = build(body([row('a', 'receipt', 1), row('b', 'receipt', 2)],
    [{ productId: 'a', name: 'Same', stock: 1 }, { productId: 'b', name: 'Same', stock: 2 }]));
  assert.deepEqual(register(r).rows.map((x) => [x[0], x[1]]), [['Same', 'a'], ['Same', 'b']]);
});

test('SRX-22 monkey: 300 random ledgers through the real server math always export and always tie', () => {
  let seed = 20270103;
  const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let run = 0; run < 300; run++) {
    const ids = Array.from({ length: 1 + rnd(5) }, (_, i) => 'p' + i);
    const moves = [], stock = {};
    for (let i = 0; i < rnd(60); i++) {
      const id = ids[rnd(ids.length)], kind = Movement.MOVEMENT_KINDS[rnd(Movement.MOVEMENT_KINDS.length)];
      const dir = Movement.KIND_DIRECTION[kind] || (rnd(2) ? 1 : -1);
      const qty = dir * (1 + rnd(5000)) / (rnd(3) ? 1 : 1000);
      stock[id] = (stock[id] || 0) + qty;
      moves.push(row(id, kind, qty, FROM - 3000000000 + rnd(2000000000) * 3));
    }
    const b = body(moves, ids.map((id) => ({ productId: id, name: '=n' + id, stock: stock[id] || 0 })));
    const r = build(b, { showAll: true });
    if (!moves.length) { assert.equal(r.ok, false); continue; }
    assert.equal(r.ok, true, 'run ' + run + ' ' + r.text);
    register(r).rows.forEach((_, i) => {
      const c = cells(r, i);
      const sum = c['Opening balance'] + c['Opening stock entered'] + c.Receipts + c['Customer returns'] + c['Stock gain']
        - c.Supplies - c.Lost - c.Stolen - c.Destroyed - c['Written off'] - c.Gift - c['Free sample'] - c['Stock shortage'];
      assert.ok(Math.abs(sum - c['Closing balance']) < 0.01, 'run ' + run + ' ' + sum + ' ' + c['Closing balance']);
      assert.equal(c['Net supplies'], Math.round((c.Supplies - c['Customer returns']) * 1000) / 1000);
    });
  }
});

test('SRX-23 a kind added on the server must be given a column', () => {
  assert.deepEqual(plain(X.COLUMN_KINDS).sort(), [...Movement.MOVEMENT_KINDS].sort());
});

// ---- F6 on the phone -------------------------------------------------------------------------------------

test('F6-01 a product with returns shows net supplies; without returns no extra line', () => {
  const lines = (moves) => plain(Model.detailLines(body(moves, []).products[0]));
  const net = lines([row('p', 'sale', -5), row('p', 'sales_return', 2)]).filter((l) => l.kind === 'net_supplies');
  assert.deepEqual(net, [{ kind: 'net_supplies', label: 'Net supplies (sold less returns)', inText: '', outText: '', netText: '3' }]);
  assert.equal(lines([row('p', 'sale', -5)]).filter((l) => l.kind === 'net_supplies').length, 0);
  assert.equal(lines([row('p', 'sales_return', 2)]).slice(-1)[0].netText, '-2');
});

// ---- wiring (a Felgo page cannot load headless: run its real function body, pin the rest) ----------------

function tap(state) {
  const ctx = Object.assign({ _busy: false, status: 'ok', _body: body(ALL_KINDS_LEDGER, []), shownWin: WIN,
    showAll: false, exportText: 'old', AuthStore: { role: 'owner', tenantName: 'Shop' }, Export: X }, state);
  vm.createContext(ctx);
  const out = vm.runInContext(extractFunction('pages/StockRegisterPage.qml', '_buildExport') + '; _buildExport()', ctx);
  return { ctx, out };
}

test('SRX-30 the tap builds from what is on screen', () => {
  const t = tap({});
  assert.equal(t.out.ok, true);
  assert.equal(t.out.sheets.length, 1);
  assert.equal(t.ctx.exportText, '');
});

test('SRX-31 nothing is built while loading or with no answer shown', () => {
  for (const s of [{ _busy: true }, { status: 'idle' }, { status: 'error' }]) {
    const t = tap(s);
    assert.equal(t.out, null);
    assert.equal(t.ctx.exportText, 'old');
  }
});

test('SRX-32 a refusal shows its words and hands nothing over', () => {
  const t = tap({ AuthStore: { role: 'staff', tenantName: 'Shop' } });
  assert.equal(t.out, null);
  assert.match(t.ctx.exportText, /manager/);
});

// The real Main.qml writer with a fake file service.
function write(pending) {
  const calls = [];
  const ctx = { _pendingRegisterExport: pending, qsTr: (s) => s,
    XlsxService: { writeAnalysisWorkbook: (sheets, name) => { calls.push(['write', name]); return 'file:///r.xlsx'; } },
    _deliverExport: (url, label) => calls.push(['deliver', url, label]) };
  vm.createContext(ctx);
  vm.runInContext(extractFunction('Main.qml', '_exportStockRegister') + '; _exportStockRegister()', ctx);
  return { ctx, calls };
}

test('SRX-33 the writer writes the pending register once and forgets it', () => {
  const w = write({ sheets: [{}], suggestedName: 'r.xlsx' });
  assert.deepEqual(w.calls, [['write', 'r.xlsx'], ['deliver', 'file:///r.xlsx', 'Stock register']]);
  assert.equal(w.ctx._pendingRegisterExport, null);
});

test('SRX-34 with nothing pending nothing is written and the person is told it failed', () => {
  assert.deepEqual(write(null).calls, [['deliver', '', 'Stock register']]);
});

test('SRX-35 page, Main and row are wired through the one gated export sheet', () => {
  const page = rd('qml/pages/StockRegisterPage.qml');
  assert.match(page, /^import "\.\.\/helper\/StockRegisterExport\.js" as Export$/m);
  assert.match(page, /property bool canImportExport: false/);
  assert.match(page, /visible: root\.canImportExport && root\.status === "ok"/);
  assert.match(extractFunction('pages/StockRegisterPage.qml', '_applyState'), /exportText = ""/);
  const main = rd('qml/Main.qml');
  assert.match(main, /app\._pendingRegisterExport = payload\s*exportSheet\.kind = "stockRegister"\s*exportSheet\.open\(\)/);
  assert.match(main, /case "stockRegister": app\._exportStockRegister\(\); break/);
  assert.match(main, /canImportExport: AuthStore\.canImportExport\s*onExportRequested/);
  assert.match(rd('qml/components/StockRegisterRow.qml'), /modelData\.netText/);
});
