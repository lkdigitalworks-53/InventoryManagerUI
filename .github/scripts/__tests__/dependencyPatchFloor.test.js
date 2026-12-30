'use strict';
// DEP1 (2026-11-29): Dependabot alerts on the deployed functions tree, the root test tooling and scripts/sharp.
// Each floor below is the first patched version GitHub named for an advisory. The test fails if a lockfile (or the sharp pin)
// ever resolves BELOW it again (a stale merge, a lockfile regenerated from an old cache). The CHECKER lets a package that is gone from the
// tree pass (upstream dropping it is a fix); DEP1-13 then asks for its floor to be removed on purpose.
// A floor applies to a copy when from <= version < min. `from` is the advisory's FIRST AFFECTED version (the lower bound of GitHub's
// vulnerable_version_range; default 0.0.0). It is NOT a guess from the major number: proxy-addr (>= 1.1.0), @fastify/busboy and node-forge
// (0.x) are affected on older majors too, while brace-expansion 1.x and qs 6.5.x are a different advisory line and are skipped.
// A prerelease sorts BELOW its release (2.0.8-rc.1 < 2.0.8, as in semver), so an unfixed prerelease of the floor is flagged. Newer than the floor always passes.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..', '..', '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(REPO, rel), 'utf8'));

// "1.2.3" -> [1,2,3,0]; "2.0.8-rc.1" -> [2,0,8,1] (last slot: 1 = prerelease). A build suffix (+x) is ignored.
function parse(v) {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(-[0-9A-Za-z])?/.exec(String(v));
  return m ? [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0), m[4] ? 1 : 0] : null;
}
function cmp(a, b) {
  const x = parse(a), y = parse(b);
  if (!x || !y) return NaN;
  for (let i = 0; i < 3; ++i) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return x[3] === y[3] ? 0 : (x[3] ? -1 : 1);
}
// -> list of "path version < floor" strings for every installed copy that is affected (from <= v) and below its floor.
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
      if (!parse(v)) continue;
      if (cmp(v, f.from || '0.0.0') < 0) continue; // before the advisory's first affected version: another advisory line
      if (cmp(v, f.min) < 0) out.push(key + ' ' + v + ' < ' + f.min);
    }
  }
  return out;
}

const FUNCTIONS = [
  { name: 'proxy-addr', from: '1.1.0', min: '2.0.8' },
  { name: 'body-parser', from: '2.0.0', min: '2.4.0' },
  { name: '@fastify/busboy', min: '3.2.2' },
  { name: '@grpc/grpc-js', from: '1.14.0', min: '1.14.5' },
  // 1.6.0 (PR #245): 1.5.0 and 1.6.0 each fix advisories that 1.4.x has. Taken from the upstream changelog.
  { name: 'node-forge', min: '1.6.0' },
  { name: 'qs', from: '6.7.0', min: '6.16.1' },
  { name: 'fast-xml-parser', min: '5.12.0' },
];
// Root is dev-only test tooling. The grpc copy nested under @firebase/firestore is NOT floored: it is pinned by the firebase web SDK
// and only an upstream release fixes it (KNOWN-ISSUES, DEP1). Only the copy under google-gax is floored.
const ROOT = [
  { name: '@fastify/busboy', min: '3.2.2' },
  { name: 're2js', from: '2.2.0', min: '2.8.7' },
  { name: 'brace-expansion', from: '2.0.0', min: '2.1.7' },
  { name: 'fast-xml-parser', min: '5.12.0' },
  { name: '@grpc/grpc-js', from: '1.14.0', min: '1.14.5', onlyUnder: 'google-gax/' },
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
test('DEP1-02 edge: a prerelease sorts below its release, a build suffix is ignored, a short version pads with 0, junk is NaN', () => {
  assert.equal(cmp('2.0.8-rc.1', '2.0.8'), -1);
  assert.equal(cmp('2.0.8', '2.0.8-rc.1'), 1);
  assert.equal(cmp('2.0.9-rc.1', '2.0.8'), 1);
  assert.equal(cmp('2.0.8-rc.1', '2.0.8-rc.2'), 0); // two prereleases of one version are not ordered: both are below the release
  assert.equal(cmp('2.0.8+build.5', '2.0.8'), 0);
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

test('DEP1-08 negative: an OLD-major copy inside the advisory range is caught (proxy-addr 1.x, busboy 2.x, node-forge 0.x)', () => {
  const lock = lockOf({
    'node_modules/a/node_modules/proxy-addr': '1.1.5',
    'node_modules/b/node_modules/@fastify/busboy': '2.0.0',
    'node_modules/c/node_modules/node-forge': '0.10.0',
  });
  assert.deepEqual(belowFloor(lock, FUNCTIONS), [
    'node_modules/a/node_modules/proxy-addr 1.1.5 < 2.0.8',
    'node_modules/b/node_modules/@fastify/busboy 2.0.0 < 3.2.2',
    'node_modules/c/node_modules/node-forge 0.10.0 < 1.6.0',
  ]);
});
test('DEP1-09 edge: a copy BEFORE the first affected version is another advisory line and passes; the version at `from` is checked', () => {
  const lock = lockOf({ 'node_modules/a/node_modules/qs': '6.5.3', 'node_modules/b/node_modules/@grpc/grpc-js': '1.13.6', 'node_modules/c/node_modules/proxy-addr': '1.0.10' });
  assert.deepEqual(belowFloor(lock, FUNCTIONS), []);
  assert.deepEqual(belowFloor(lockOf({ 'node_modules/qs': '6.7.0' }), FUNCTIONS), ['node_modules/qs 6.7.0 < 6.16.1']);
});
test('DEP1-09b negative: an unfixed prerelease of the floor version is below the floor', () => {
  assert.deepEqual(belowFloor(lockOf({ 'node_modules/proxy-addr': '2.0.8-rc.1' }), FUNCTIONS), ['node_modules/proxy-addr 2.0.8-rc.1 < 2.0.8']);
  assert.deepEqual(belowFloor(lockOf({ 'node_modules/proxy-addr': '2.0.9-rc.1' }), FUNCTIONS), []);
});

test('DEP1-09c negative: node-forge releases between the old floor and 1.6.0 are flagged, 1.6.0 and newer pass', () => {
  for (const v of ['1.4.3', '1.4.4', '1.4.6', '1.5.0', '1.6.0-rc.1']) {
    assert.deepEqual(belowFloor(lockOf({ 'node_modules/node-forge': v }), FUNCTIONS), ['node_modules/node-forge ' + v + ' < 1.6.0'], v);
  }
  for (const v of ['1.6.0', '1.6.1', '2.0.0']) assert.deepEqual(belowFloor(lockOf({ 'node_modules/node-forge': v }), FUNCTIONS), [], v);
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
test('DEP1-13 the floors really apply: every floor in BOTH locks was found at least once (a typo or a dropped package must be removed on purpose)', () => {
  for (const [rel, floors] of [['functions/package-lock.json', FUNCTIONS], ['package-lock.json', ROOT]]) {
    const keys = Object.keys(readJson(rel).packages);
    for (const f of floors) {
      const hit = keys.some((k) => k.slice(k.lastIndexOf('node_modules/') + 13) === f.name && (!f.onlyUnder || k.includes(f.onlyUnder)));
      assert.ok(hit, f.name + (f.onlyUnder ? ' (under ' + f.onlyUnder + ')' : '') + ' is not in ' + rel + ': fix the name, or drop the floor on purpose');
    }
  }
});
test('DEP1-14 the floor tables are well formed: min and from parse, from is below min, no duplicate (name, onlyUnder)', () => {
  for (const floors of [FUNCTIONS, ROOT]) {
    const seen = new Set();
    for (const f of floors) {
      assert.ok(parse(f.min), f.name + ' min does not parse');
      assert.ok(!f.from || parse(f.from), f.name + ' from does not parse');
      assert.ok(cmp(f.from || '0.0.0', f.min) < 0, f.name + ' from must be below min');
      const id = f.name + '|' + (f.onlyUnder || '');
      assert.ok(!seen.has(id), 'duplicate floor ' + id);
      seen.add(id);
    }
  }
});
