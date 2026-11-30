'use strict';

// Bug 2026-11-30: the stock register rows hugged the left edge after the register loaded.
// Root cause: since Qt 6.7.1 a vertical ListView positions every delegate with QPointF(0, y) each time it lays rows
// out (qtdeclarative qquicklistview.cpp, FxListItemSG::pointForPosition with resetInactiveAxis = true; up to Qt 6.7.0
// the delegate's own x was kept). So an `x:` (or anchors) set on the delegate root is overwritten with 0. The page had
// `x: dp(space4)` and `width: list.width - 2 * dp(space4)`: the cards sat at x = 0 with a double gap on the right.
// Fix: the delegate is the full list width and the row insets its own card inside.
// These tests are static (a Felgo page cannot load under qmltestrunner, Skill 155 rule 6). The ListView behaviour
// itself runs in real Qt in tests/tst_ListDelegatePlacement.qml (CI). What neither can prove (the real page painting)
// is step 1 of the device list in docs/superpowers/test-plans/2026-11-30-register-list-alignment-test-plan.md.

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

// One pass, leftmost match wins: a quote inside a comment belongs to the comment, a "//" or a brace inside a string
// belongs to the string. Length and newlines are kept so offsets stay valid.
function blank(src) {
  return src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/g,
    (m) => m.replace(/[^\n]/g, ' '));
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

// `inner` with everything inside nested braces blanked (the braces stay): the block's own level, same offsets.
function ownLevel(inner) {
  let d = 0;
  let out = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '}') d--;
    out += d > 0 && ch !== '\n' ? ' ' : ch;
    if (ch === '{') d++;
  }
  return out;
}

// The `Type { ... }` object that starts at `from` (qualified names such as QQC.ItemDelegate included), or null.
function objectAt(t, from) {
  const m = /^\s*([A-Za-z_][\w.]*)\s*\{/.exec(t.slice(from));
  if (!m) return null;
  const open = from + m[0].length - 1;
  const end = close(t, open);
  return end < 0 ? null : { type: m[1], inner: t.slice(open + 1, end) };
}

// The first object declared directly inside a block (what a Component wraps).
function childObject(inner) {
  const m = /(?<![\w.])(?:[A-Z]\w*\.)?[A-Z]\w*\s*\{/.exec(ownLevel(inner));
  return m ? objectAt(inner, m.index) : null;
}

// What a delegate root may not set: its own position. Returns the offending statements.
function positionLines(inner) {
  return ownLevel(inner).split(/[\n;}]/).map((l) => l.trim()).filter((l) => /^[xy]\s*:/.test(l) || /^anchors\s*[.{]/.test(l));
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

// The root object of a QML file (the first "Type {" that starts a line).
function rootObject(src) {
  const t = blank(src);
  const m = /^[A-Z][\w.]*\s*\{/m.exec(t);
  return m ? objectAt(t, m.index) : null;
}

// The object inside `Component { id: <id> ... }` declared in the same file, or null.
function componentById(t, id) {
  const own = new RegExp('(?<![\\w.])id\\s*:\\s*' + id + '\\b');
  for (const c of t.matchAll(/\bComponent\s*\{/g)) {
    const o = objectAt(t, c.index);
    if (o && own.test(ownLevel(o.inner))) return childObject(o.inner);
  }
  return null;
}

// The delegate of every ListView / GridView block: { type, inner }, or { unresolved } when the text cannot show it.
// Only the view's OWN `delegate:` counts: a Repeater inside the list's header is free to position its items.
// shortcut: a delegate handed to a view through `delegateModel` (ComboBox) or set on a custom component that wraps a
// view is not scanned; extend this when the app gets one that matters.
function viewDelegates(src) {
  const t = blank(src);
  const found = [];
  for (const v of t.matchAll(/\b(?:ListView|GridView)\s*\{/g)) {
    const view = objectAt(t, v.index);
    if (!view) continue;
    for (const d of ownLevel(view.inner).matchAll(/(?<![\w.])delegate\s*:/g)) {
      const at = d.index + d[0].length;
      let obj = objectAt(view.inner, at);
      if (!obj) {
        const id = /^\s*([A-Za-z_]\w*)[ \t]*(?=[\n;}]|$)/.exec(view.inner.slice(at));
        obj = id ? componentById(t, id[1]) : null;
      }
      if (obj && obj.type === 'Component') obj = childObject(obj.inner);
      found.push(obj || { unresolved: view.inner.slice(at).split('\n')[0].trim() });
    }
  }
  return found;
}

// A local component's root, and the root of whatever local component that one is built from.
function componentProblems(type, resolve, seen) {
  if (!resolve || seen.has(type)) return [];
  seen.add(type);
  const src = resolve(type);
  const root = src ? rootObject(src) : null;
  if (!root) return [];
  return positionLines(root.inner).map((l) => 'delegate component ' + type + ' sets its own position: ' + l)
    .concat(componentProblems(root.type, resolve, seen));
}

// Problems with view delegates in one QML text. `resolve(type)` returns the source of a local component or null.
function delegateProblems(src, resolve) {
  const problems = [];
  for (const d of viewDelegates(src)) {
    if (d.unresolved !== undefined) {
      problems.push('view delegate cannot be checked (write it inline or as a Component with an id in this file): ' + d.unresolved);
      continue;
    }
    for (const l of positionLines(d.inner)) problems.push('view delegate ' + d.type + ' sets its own position: ' + l);
    problems.push(...componentProblems(d.type, resolve, new Set()));
  }
  return problems;
}

const byName = () => {
  const m = {};
  for (const f of qmlFiles()) m[path.basename(f, '.qml')] = f;
  return (type) => (m[type] ? fs.readFileSync(m[type], 'utf8') : null);
};

// ---- the guard, on the real tree --------------------------------------------------------------------------------

test('LDP-01 no ListView or GridView delegate in the app places itself (x, y or anchors on the delegate root)', () => {
  const resolve = byName();
  const all = [];
  const withLists = [];
  for (const f of qmlFiles()) {
    const src = fs.readFileSync(f, 'utf8');
    if (viewDelegates(src).length) withLists.push(path.basename(f));
    for (const p of delegateProblems(src, resolve)) all.push(path.relative(REPO, f) + ': ' + p);
  }
  // Not vacuous: the three lists the app has today are among the scanned ones.
  for (const f of ['ProductPhotoGallery.qml', 'ProductPickerSheet.qml', 'StockRegisterPage.qml']) assert.ok(withLists.includes(f), f + ' was not scanned');
  assert.deepEqual(all, []);
});

const BAD = {
  'x on the delegate': 'Item { ListView { delegate: Foo {\n x: dp(8)\n width: list.width - 16\n } } }',
  'anchors.': 'Item { ListView { delegate: Foo {\n anchors.left: parent.left\n } } }',
  'anchors group': 'Item { ListView { delegate: Foo {\n anchors { left: parent.left }\n } } }',
  'anchors group over several lines': 'Item { ListView { delegate: Foo {\n anchors {\n  left: parent.left\n }\n } } }',
  'qualified delegate type': 'Item { ListView { delegate: QQC.ItemDelegate {\n x: 8\n } } }',
  'delegate wrapped in Component': 'Item { ListView { delegate: Component { Rectangle {\n x: 8\n } } } }',
  'one line with semicolons': 'Item { ListView { delegate: Foo { width: 1; x: 8 } } }',
  'after a nested block on the same line': 'Item { ListView { delegate: Foo { Text {} x: 8 } } }',
  'y on a horizontal list': 'Item { ListView { orientation: ListView.Horizontal\n delegate: Foo {\n y: 4\n } } }',
  'GridView': 'Item { GridView { delegate: Foo {\n x: 4\n } } }',
  'delegate by Component id': 'Item { Component { id: d\n Rectangle {\n x: 3\n } } ListView { delegate: d } }',
  'a brace in a single quoted string': "Item { ListView { delegate: Foo {\n property string s: '}'\n x: 3\n } } }",
  'a URL in a single quoted string': "Item { ListView { delegate: Foo { property url u: 'https://a'; x: 3 } } }",
  'second of two lists': 'Item { ListView { delegate: A { width: 1 } } ListView { delegate: B { x: 1 } } }',
  'delegate that cannot be read': 'Item { ListView { delegate: root.rowDelegate } }',
};

const GOOD = {
  'full width, positions only inside': 'Item { ListView { delegate: Foo {\n width: list.width\n Rectangle { x: 5; anchors.fill: parent }\n } } }',
  'comment and string look like x': 'Item { ListView { delegate: Foo {\n // x: dp(8)\n /* y: 1 */\n text: "x: 3 // not a comment"\n width: list.width\n } } }',
  'a multi line comment with x and a brace': 'Item { ListView { delegate: Foo {\n /*\n x: 1\n }\n */\n width: list.width\n } } }',
  'JS body and object literal': 'Item { ListView { delegate: Foo {\n function f() { var x = 1; return { x: x } }\n property var m: ({ y: 2 })\n } } }',
  'names that only contain x or y': 'Item { ListView { delegate: Foo {\n property real maxX: 1\n implicitHeight: 2\n xScale: 1\n } } }',
  'Repeater outside a list': 'Item { Repeater { delegate: A { x: 1 } } }',
  'Repeater inside a list header': 'Item { ListView { header: Column { Repeater { delegate: Text {\n x: 4\n } } }\n delegate: A { width: 1 } } }',
  'section.delegate is not the row delegate': 'Item { ListView { section.delegate: A { x: 1 } delegate: B { width: 1 } } }',
  'Component id with a clean root': 'Item { Component { id: d\n Rectangle { width: 1 } } ListView { delegate: d } }',
};

test('LDP-02 the scanner finds every bad shape', () => {
  for (const [name, src] of Object.entries(BAD)) assert.equal(delegateProblems(src, null).length, 1, name);
});

test('LDP-05 the scanner passes every good shape', () => {
  for (const [name, src] of Object.entries(GOOD)) assert.deepEqual(delegateProblems(src, null), [], name);
});

test('LDP-06 a component root is checked through the delegate that uses it, also through the component it is built on', () => {
  const lib = { Bar: 'import QtQuick\nBase {\n width: 1\n }', Base: 'Rectangle {\n x: 4\n }', Loop: 'Loop {\n width: 1\n }' };
  const resolve = (t) => lib[t] || null;
  const use = (t) => 'Item { ListView { delegate: ' + t + ' { width: 1 } } }';
  assert.equal(delegateProblems(use('Base'), resolve).length, 1, 'direct');
  assert.equal(delegateProblems(use('Bar'), resolve).length, 1, 'inherited');
  assert.deepEqual(delegateProblems(use('Loop'), resolve), [], 'a self-named root ends');
  assert.deepEqual(delegateProblems(use('Unknown'), resolve), []);
});

test('LDP-07 monkey: 400 random delegate bodies, flagged exactly when a position statement is on the root', () => {
  let seed = 20261130;
  const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const fine = ['width: list.width', 'height: 4', 'text: "x: 1"', "property string s: '{'", '// x: 2\n', 'Rectangle { x: 1; y: 2 }', 'onClicked: { var y = 1 }', '/* anchors.fill: p */'];
  const wrong = ['x: 1', 'y: dp(2)', 'anchors.fill: parent', 'anchors { top: parent.top }'];
  for (let i = 0; i < 400; i++) {
    const parts = [];
    for (let k = rnd(6); k > 0; k--) parts.push(fine[rnd(fine.length)]);
    const bad = rnd(2) === 1;
    if (bad) parts.splice(rnd(parts.length + 1), 0, wrong[rnd(wrong.length)]);
    const body = parts.map((p) => p + (rnd(2) ? '\n' : '; ')).join('');
    const src = 'Item { ListView { delegate: Foo {\n' + body + '\n} } }';
    assert.equal(delegateProblems(src, null).length > 0, bad, src);
  }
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
    const own = ownLevel(inner);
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
    const rootOwn = ownLevel(rowCode.slice(rowCode.indexOf('{') + 1, rowCode.lastIndexOf('}')));
    if (/\bMouseArea\b|\bColumnLayout\b/.test(rootOwn)) p.push('content sits outside the card');
  }
  // Names that come from data (product name; a ledger kind the app does not know) are never read as markup.
  for (const bound of ['row.title', 'modelData.label']) {
    const re = new RegExp('text:\\s*' + bound.replace('.', '\\.') + '\\s*\\n\\s*textFormat:\\s*Text\\.PlainText');
    if (!re.test(rowCode)) p.push(bound + ' is not shown as plain text');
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
  ['the product name is read as markup again',
    (p, r) => [p, r.replace(/(text: row\.title)\n\s*textFormat: Text\.PlainText/, '$1')]],
  ['the kind label is read as markup again',
    (p, r) => [p, r.replace(/(text: modelData\.label)\n\s*textFormat: Text\.PlainText/, '$1')]],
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
