'use strict';
// DEP1 (2026-11-29): Dependabot alerts on the deployed functions tree, the root test tooling and scripts/sharp.
// Each floor below is the first patched version GitHub named for an advisory. The test fails if a lockfile (or the sharp pin)
// ever resolves BELOW it again (a stale merge, a lockfile regenerated from an old cache). The CHECKER lets a package that is gone from the
// tree pass (upstream dropping it is a fix); DEP1-13 then asks for its floor to be removed on purpose. A floor only applies to copies on the same major line
// (brace-expansion 1.x is a different advisory line from 2.x). Newer than the floor always passes.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..', '..', '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(REPO, rel), 'utf8'));

// "1.2.3" -> [1,2,3]; a prerelease or build suffix is cut (a prerelease of the floor is NOT treated as patched: it compares as the floor).
function parse(v) {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(v));
  return m ? [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)] : null;
}
function cmp(a, b) {
  const x = parse(a), y = parse(b);
  if (!x || !y) return NaN;
  for (let i = 0; i < 3; ++i) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}
// -> list of "path version < floor" strings for every installed copy below its floor.
function belowFloor(lock, floors) {
  const out = [];
  const pk = (lock && lock.packages) || {};
  for (const key of Object.keys(pk)) {
    const at = key.lastIndexOf('node_modules/');
    if (at < 0) continue;
    const name = key.slice(at + 'node_modules/'.length);
    for (const f of floors) {
      if (f.name !== name) continue;
      if (f.onlyUnder && !key.includes(f.onlyUnder)) continue;
      const v = pk[key].version;
      const pv = parse(v), pf = parse(f.min);
      if (!pv || pv[0] !== pf[0]) continue;
      if (cmp(v, f.min) < 0) out.push(key + ' ' + v + ' < ' + f.min);
    }
  }
  return out;
}

const FUNCTIONS = [
  { name: 'proxy-addr', min: '2.0.8' },
  { name: 'body-parser', min: '2.4.0' },
  { name: '@fastify/busboy', min: '3.2.2' },
  { name: '@grpc/grpc-js', min: '1.14.5' },
  { name: 'node-forge', min: '1.4.3' },
  { name: 'qs', min: '6.16.1' },
  { name: 'fast-xml-parser', min: '5.12.0' },
];
// Root is dev-only test tooling. The grpc copy nested under @firebase/firestore is NOT floored: it is pinned by the firebase web SDK
// and only an upstream release fixes it (KNOWN-ISSUES, DEP1). Only the copy under google-gax is floored.
const ROOT = [
  { name: '@fastify/busboy', min: '3.2.2' },
  { name: 're2js', min: '2.8.7' },
  { name: 'brace-expansion', min: '2.1.7' },
  { name: 'fast-xml-parser', min: '5.12.0' },
  { name: '@grpc/grpc-js', min: '1.14.5', onlyUnder: 'google-gax/' },
];
const SHARP_MIN = '0.35.5';

// ---- unit: the comparison ----
test('DEP1-01 happy: cmp orders by major, minor, patch and ignores a leading v', () => {
  assert.equal(cmp('2.0.8', '2.0.8'), 0);
  assert.equal(cmp('2.0.7', '2.0.8'), -1);
  assert.equal(cmp('2.1.0', '2.0.99'), 1);
  assert.equal(cmp('v3.0.0', '2.9.9'), 1);
  assert.equal(cmp('1.14.10', '1.14.5'), 1); // numeric, not string, order
});
test('DEP1-02 edge: a prerelease or build suffix is cut, a short version pads with 0, junk is NaN', () => {
  assert.equal(cmp('2.0.8-rc.1', '2.0.8'), 0);
  assert.equal(cmp('2.0', '2.0.0'), 0);
  assert.ok(Number.isNaN(cmp('abc', '1.0.0')));
  assert.ok(Number.isNaN(cmp(undefined, '1.0.0')));
  assert.equal(parse(''), null);
});

// ---- unit: the checker on fake locks ----
const lockOf = (o) => ({ packages: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { version: v }])) });
test('DEP1-03 negative: a copy below the floor is named, a copy at or above is not', () => {
  const lock = lockOf({ 'node_modules/qs': '6.16.0', 'node_modules/proxy-addr': '2.0.8', 'node_modules/body-parser': '2.9.0' });
  assert.deepEqual(belowFloor(lock, FUNCTIONS), ['node_modules/qs 6.16.0 < 6.16.1']);
});
test('DEP1-04 edge: EVERY installed copy is checked, including a nested one', () => {
  const lock = lockOf({ 'node_modules/qs': '6.17.1', 'node_modules/a/node_modules/qs': '6.10.0' });
  assert.deepEqual(belowFloor(lock, FUNCTIONS), ['node_modules/a/node_modules/qs 6.10.0 < 6.16.1']);
});
test('DEP1-05 edge: another major line is a different advisory and is skipped; a package that is gone passes', () => {
  assert.deepEqual(belowFloor(lockOf({ 'node_modules/brace-expansion': '1.1.11' }), ROOT), []);
  assert.deepEqual(belowFloor(lockOf({}), ROOT), []);
  assert.deepEqual(belowFloor({}, ROOT), []);
  assert.deepEqual(belowFloor(null, ROOT), []);
});
test('DEP1-06 edge: onlyUnder floors the grpc copy under google-gax and leaves the firebase-SDK copy alone', () => {
  const lock = lockOf({ 'node_modules/google-gax/node_modules/@grpc/grpc-js': '1.14.4', 'node_modules/@firebase/firestore/node_modules/@grpc/grpc-js': '1.9.0' });
  assert.deepEqual(belowFloor(lock, ROOT), ['node_modules/google-gax/node_modules/@grpc/grpc-js 1.14.4 < 1.14.5']);
});
test('DEP1-07 edge: entries without a version, the root entry "" and non-node_modules keys do not throw', () => {
  const lock = { packages: { '': { name: 'x' }, 'functions': {}, 'node_modules/qs': {} } };
  assert.deepEqual(belowFloor(lock, FUNCTIONS), []);
});

// ---- the repo: real lockfiles ----
test('DEP1-10 functions/package-lock.json: no copy below a patched floor', () => {
  assert.deepEqual(belowFloor(readJson('functions/package-lock.json'), FUNCTIONS), []);
});
test('DEP1-11 package-lock.json (root, dev tooling): no copy below a patched floor', () => {
  assert.deepEqual(belowFloor(readJson('package-lock.json'), ROOT), []);
});
test('DEP1-12 scripts/package.json: sharp is pinned at or above the librsvg and libheif fixes', () => {
  const v = readJson('scripts/package.json').dependencies.sharp;
  assert.match(v, /^\d+\.\d+\.\d+$/, 'sharp stays an exact pin (house style): ' + v);
  assert.ok(cmp(v, SHARP_MIN) >= 0, 'sharp ' + v + ' < ' + SHARP_MIN);
});
test('DEP1-13 the floors really apply: each floored package in the functions lock was found at least once', () => {
  const pk = readJson('functions/package-lock.json').packages;
  const names = new Set(Object.keys(pk).map((k) => k.slice(k.lastIndexOf('node_modules/') + 13)));
  for (const f of FUNCTIONS) assert.ok(names.has(f.name), f.name + ' is no longer in functions/package-lock.json: drop its floor on purpose, not by accident');
});
