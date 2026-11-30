'use strict';

// Bug 2026-11-30: the stock register rows hugged the left edge after the register loaded.
// Root cause: a vertical ListView positions every delegate with QPointF(0, y) each time it lays rows out
// (qtdeclarative qquicklistview.cpp, FxListItemSG::pointForPosition with resetInactiveAxis = true), so an `x:` (or
// anchors) set on the delegate root is overwritten with 0. The page had `x: dp(space4)` and `width: list.width - 2 *
// dp(space4)`: the cards sat at x = 0 with a double gap on the right.
// Fix: the delegate is the full list width and the row insets its own card inside.
// These tests are static (a Felgo page cannot load under qmltestrunner, Skill 155 rule 6). What no Node test can prove
// (the painting) is step 1 of the device list in docs/superpowers/test-plans/2026-11-30-register-list-alignment-test-plan.md.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..', '..', '..');
const QML_DIR = path.join(REPO, 'qml');
const rd = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const PAGE = rd('qml/pages/StockRegisterPage.qml');
const ROW = rd('qml/components/StockRegisterRow.qml');

// ---- a small QML text reader (strings and comments blanked, braces matched) ----------------------------------------

function blank(src) {
  // Strings first (a "//" inside a URL string is not a comment), then comments. Length is kept so offsets stay valid.
  let out = src.replace(/"(?:\\.|[^"\\\n])*"/g, (m) => '"' + ' '.repeat(m.length - 2) + '"');
  out = out.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  out = out.replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
  return out;
}

// Index of the "}" that closes the "{" at `open`, or -1.
function close(text, open) {
  let d = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') d++;
    else if (text[i] === '}' && --d === 0) return i;
  }
  return -1;
}

// The text of a block with every nested {...} replaced by a marker: what is left is the block's own top level.
function topLevel(inner) {
  let prev;
  let t = inner;
  do { prev = t; t = t.replace(/\{[^{}]*\}/g, '\u00a7'); } while (t !== prev);
  return t;
}

// What a delegate root may not set: its own position. Returns the offending lines.
function positionLines(inner) {
  return topLevel(inner).split('\n').map((l) => l.trim()).filter((l) => /^x\s*:/.test(l) || /^anchors\s*[.\u00a7]/.test(l));
}

let FILES = null;
function qmlFiles() {
  if (FILES) return FILES;
  FILES = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.qml')) FILES.push(p);
    }
  };
  walk(QML_DIR);
  return FILES;
}

// Root block text of a QML file (the first top-level "Type {").
function rootInner(src) {
  const t = blank(src);
  const m = /^[A-Z]\w*(?:\.\w+)*\s*\{/m.exec(t);
  if (!m) return null;
  const open = t.indexOf('{', m.index);
  const end = close(t, open);
  return end < 0 ? null : t.slice(open + 1, end);
}

// Every inline `delegate: Type { ... }` that sits inside a ListView block, as { type, inner }.
function listViewDelegates(src) {
  const t = blank(src);
  const found = [];
  for (const lv of t.matchAll(/\bListView\s*\{/g)) {
    const open = lv.index + lv[0].length - 1;
    const end = close(t, open);
    if (end < 0) continue;
    const body = t.slice(open, end + 1);
    for (const d of body.matchAll(/\bdelegate\s*:\s*([A-Z]\w*)\s*\{/g)) {
      const dOpen = body.indexOf('{', d.index);
      const dEnd = close(body, dOpen);
      if (dEnd > 0) found.push({ type: d[1], inner: body.slice(dOpen + 1, dEnd) });
    }
  }
  return found;
}

// Problems with ListView delegates in one QML text. `resolve(type)` returns the source of a local component or null.
function delegateProblems(src, resolve) {
  const problems = [];
  for (const d of listViewDelegates(src)) {
    for (const l of positionLines(d.inner)) problems.push('ListView delegate ' + d.type + ' sets its own position: ' + l);
    const compSrc = resolve ? resolve(d.type) : null;
    const inner = compSrc ? rootInner(compSrc) : null;
    if (inner) for (const l of positionLines(inner)) problems.push('delegate component ' + d.type + ' sets its own position: ' + l);
  }
  return problems;
}

const byName = () => {
  const m = {};
  for (const f of qmlFiles()) m[path.basename(f, '.qml')] = f;
  return (type) => (m[type] ? fs.readFileSync(m[type], 'utf8') : null);
};

// ---- the guard, on the real tree --------------------------------------------------------------------------------

test('LDP-01 no ListView delegate in the app places itself (x or anchors on the delegate root, inline or in its component)', () => {
  const resolve = byName();
  const all = [];
  let scanned = 0;
  for (const f of qmlFiles()) {
    const src = fs.readFileSync(f, 'utf8');
    const n = listViewDelegates(src).length;
    scanned += n;
    for (const p of delegateProblems(src, resolve)) all.push(path.relative(REPO, f) + ': ' + p);
  }
  assert.ok(scanned >= 3, 'the scan found the ListView delegates (found ' + scanned + ')');
  assert.deepEqual(all, []);
});

test('LDP-02 the scanner itself: it finds a bad delegate, passes a good one, ignores comments and strings', () => {
  const bad = 'Item { ListView { delegate: Foo {\n x: dp(8)\n width: list.width - 16\n } } }';
  assert.equal(delegateProblems(bad, null).length, 1);
  const badAnchors = 'Item { ListView { delegate: Foo {\n anchors.left: parent.left\n } } }';
  assert.equal(delegateProblems(badAnchors, null).length, 1);
  const badGroup = 'Item { ListView { delegate: Foo {\n anchors { left: parent.left }\n } } }';
  assert.equal(delegateProblems(badGroup, null).length, 1);
  const good = 'Item { ListView { delegate: Foo {\n width: list.width\n Rectangle { x: 5; anchors.fill: parent }\n } } }';
  assert.deepEqual(delegateProblems(good, null), []);
  const commented = 'Item { ListView { delegate: Foo {\n // x: dp(8)\n text: "x: 3 // not a comment"\n width: list.width\n } } }';
  assert.deepEqual(delegateProblems(commented, null), []);
  // A bad component root is caught through the delegate that uses it.
  const comp = 'Rectangle {\n x: 4\n }';
  assert.equal(delegateProblems('Item { ListView { delegate: Bar { width: 1 } } }', (t) => (t === 'Bar' ? comp : null)).length, 1);
  // Two ListViews, one bad: still found. A non-ListView delegate (Repeater) is not this bug.
  assert.equal(delegateProblems('Item { ListView { delegate: A { width: 1 } } ListView { delegate: B { x: 1 } } }', null).length, 1);
  assert.deepEqual(delegateProblems('Item { Repeater { delegate: A { x: 1 } } }', null), []);
});

// ---- the register page and its row -------------------------------------------------------------------------------

// All the pins in one function so the mutants below can run it on altered text.
function registerProblems(page, row) {
  const p = [];
  const pageCode = blank(page);
  const rowCode = blank(row);

  // Page: the delegate is the full list width, nothing else about position.
  const dm = /delegate\s*:\s*StockRegisterRow\s*\{/.exec(pageCode);
  if (!dm) p.push('page delegate not found');
  else {
    const open = pageCode.indexOf('{', dm.index);
    const inner = pageCode.slice(open + 1, close(pageCode, open));
    if (!/^\s*width\s*:\s*list\.width\s*$/m.test(inner)) p.push('page delegate width is not exactly list.width');
    if (positionLines(inner).length) p.push('page delegate positions itself');
    if (/dp\(\s*Constants\.space4\s*\)/.test(inner)) p.push('page delegate carries the side inset (the row owns it)');
  }

  // Row: root is a plain Item; the inset lives on the inner card, the same on both sides.
  if (!/^Item\s*\{\s*\n\s*id:\s*row\b/m.test(rowCode)) p.push('row root is not an Item with id row');
  if (/^Rectangle\s*\{/m.test(rowCode)) p.push('row root is a Rectangle again');
  if (!/readonly property real sideInset:\s*dp\(Constants\.space4\)/.test(rowCode)) p.push('sideInset is not dp(Constants.space4)');
  if (!/implicitHeight:\s*card\.implicitHeight/.test(rowCode)) p.push('row height does not come from the card');
  const cm = /Rectangle\s*\{\s*\n\s*id:\s*card\b/.exec(rowCode);
  if (!cm) p.push('card not found');
  else {
    const open = rowCode.indexOf('{', cm.index);
    const end = close(rowCode, open);
    const inner = rowCode.slice(open + 1, end);
    const own = topLevel(inner);
    if (!/anchors\.fill:\s*parent/.test(own)) p.push('card does not fill the row');
    if (!/anchors\.leftMargin:\s*row\.sideInset/.test(own)) p.push('card left inset missing');
    if (!/anchors\.rightMargin:\s*row\.sideInset/.test(own)) p.push('card right inset missing');
    const lm = /anchors\.leftMargin:\s*([^\n]+)/.exec(own);
    const rm = /anchors\.rightMargin:\s*([^\n]+)/.exec(own);
    if (lm && rm && lm[1].trim() !== rm[1].trim()) p.push('card insets differ left and right');
    for (const needle of ['ColumnLayout {', 'MouseArea {', 'Accessible.role: Accessible.Button']) {
      if (!inner.includes(needle)) p.push('card does not hold: ' + needle);
    }
    // Nothing of the row's content may be a direct child of the root any more.
    const rootOwn = topLevel(rowCode.slice(rowCode.indexOf('{') + 1, rowCode.lastIndexOf('}')));
    if (/\bMouseArea\b|\bColumnLayout\b/.test(rootOwn)) p.push('content sits outside the card');
  }
  return p;
}

test('LDP-03 the register page and row are as the fix needs them (full width delegate, card inset inside the row)', () => {
  assert.deepEqual(registerProblems(PAGE, ROW), []);
});

test('LDP-04 the row still declares its roles and keeps its tap and accessibility wiring (nothing lost in the move)', () => {
  const code = blank(ROW);
  for (const r of ['productId', 'title', 'note', 'reconciles', 'openingText', 'inText', 'outText', 'closingText', 'rowName']) {
    assert.match(code, new RegExp('required property (?:string|bool) ' + r + '\\b'), r);
  }
  assert.equal((code.match(/row\.toggled\(row\.productId\)/g) || []).length, 2, 'tap and press action');
  assert.match(code, /Accessible\.name:\s*row\.rowName/);
  // The tap area is the card, not the empty side gaps.
  const card = code.slice(code.indexOf('id: card'));
  assert.match(card, /MouseArea\s*\{\s*anchors\.fill:\s*parent/);
});

// ---- mutants: each one is the bug (or a near miss) put back, and must be caught ------------------------------------

const MUTANTS = [
  ['the old page delegate (x and a shrunk width) comes back',
    (p, r) => [p.replace('width: list.width\n            open:', 'width: list.width - dp(Constants.space4) * 2\n            x: dp(Constants.space4)\n            open:'), r]],
  ['page delegate keeps the full width but adds x',
    (p, r) => [p.replace('width: list.width\n            open:', 'width: list.width\n            x: dp(Constants.space4)\n            open:'), r]],
  ['page delegate anchors itself',
    (p, r) => [p.replace('width: list.width\n            open:', 'width: list.width\n            anchors.left: parent.left\n            open:'), r]],
  ['row root is a Rectangle again',
    (p, r) => [p, r.replace('\nItem {\n    id: row', '\nRectangle {\n    id: row')]],
  ['card loses its right inset',
    (p, r) => [p, r.replace('        anchors.rightMargin: row.sideInset\n', '')]],
  ['card loses its left inset',
    (p, r) => [p, r.replace('        anchors.leftMargin: row.sideInset\n', '')]],
  ['card insets differ',
    (p, r) => [p, r.replace('anchors.rightMargin: row.sideInset', 'anchors.rightMargin: dp(2)')]],
  ['inset constant changed away from the page margin',
    (p, r) => [p, r.replace('readonly property real sideInset: dp(Constants.space4)', 'readonly property real sideInset: dp(Constants.space3)')]],
  ['row height no longer follows the card',
    (p, r) => [p, r.replace('implicitHeight: card.implicitHeight', 'implicitHeight: 0')]],
  ['page delegate width is the shrunk width without x',
    (p, r) => [p.replace('width: list.width\n            open:', 'width: list.width - dp(Constants.space4) * 2\n            open:'), r]],
];

for (const [name, apply] of MUTANTS) {
  test('LDP-M ' + name + ' is killed', () => {
    const [p, r] = apply(PAGE, ROW);
    assert.ok(p !== PAGE || r !== ROW, 'mutant text present');
    assert.ok(registerProblems(p, r).length > 0, 'mutant survived: ' + name);
  });
}

test('LDP-M the tree scan kills the old page text too', () => {
  const old = PAGE.replace('width: list.width\n            open:', 'width: list.width - dp(Constants.space4) * 2\n            x: dp(Constants.space4)\n            open:');
  assert.notEqual(old, PAGE);
  assert.ok(delegateProblems(old, byName()).length > 0);
});
