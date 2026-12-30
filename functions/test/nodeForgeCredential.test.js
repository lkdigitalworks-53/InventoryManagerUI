'use strict';
// PR #245: node-forge reaches this project only through firebase-admin's cert(), which parses the
// service-account private key with forge.pki.privateKeyFromPem. index.js uses initializeApp() with no
// argument (default credentials), so no other test loads that path: a forge bump could break it unseen.
// Keys are generated at run time; none is committed.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { cert } = require('firebase-admin/app');

const keyOf = (type) => crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type, format: 'pem' },
}).privateKey;
const PKCS8 = keyOf('pkcs8'); // the format of a Google service-account JSON
const PKCS1 = keyOf('pkcs1');

const load = (privateKey) => cert({ projectId: 'p', clientEmail: 'a@p.iam.gserviceaccount.com', privateKey });
const rejects = (privateKey, label) => assert.throws(() => load(privateKey), (e) => e.code === 'app/invalid-credential', label);

test('NF-01 happy: a PKCS#8 and a PKCS#1 key load', () => {
  assert.ok(load(PKCS8));
  assert.ok(load(PKCS1));
});

test('NF-02 edge: CRLF, no final newline, byte order mark, leading blank lines and indentation still load', () => {
  const variants = {
    crlf: PKCS8.replace(/\n/g, '\r\n'),
    noFinalNewline: PKCS8.trim(),
    bom: '\ufeff' + PKCS8,
    leadingBlank: '\n\n' + PKCS8,
    indented: PKCS8.replace(/^/gm, '  '),
    trailingText: PKCS8 + 'junk',
  };
  for (const [name, pem] of Object.entries(variants)) assert.doesNotThrow(() => load(pem), name);
});

test('NF-03 negative: escaped newlines, a cut key, garbage and a key with a misplaced "=" are refused', () => {
  rejects(PKCS8.replace(/\n/g, '\\n'), 'escaped newlines');
  rejects(PKCS8.slice(0, 600), 'cut');
  rejects('not a key', 'garbage');
  rejects('-----BEGIN PRIVATE KEY-----\n-----END PRIVATE KEY-----\n', 'empty body');
  const lines = PKCS8.split('\n');
  lines[3] = '=' + lines[3].slice(1);
  rejects(lines.join('\n'), 'misplaced =');
  rejects('', 'empty string');
});

test('NF-04 security regression (GHSA-2c5r-wgj8-9fr5): a truncated block is not skipped in favour of a later one', () => {
  rejects(PKCS8.slice(0, 200) + '\n' + PKCS8, 'node-forge below 1.5.0 is installed');
});

test('NF-05 monkey: 600 seeded mutations either load or fail as app/invalid-credential, never anything else', () => {
  let seed = 245;
  const rand = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const alphabet = 'Az09+/=- \n\r\\';
  let loaded = 0;
  let refused = 0;
  for (let i = 0; i < 600; i++) {
    let pem = PKCS8;
    for (let j = rand(3); j >= 0; j--) {
      const at = rand(pem.length);
      const op = rand(3); // 0 delete, 1 insert, 2 replace
      pem = pem.slice(0, at) + (op ? alphabet[rand(alphabet.length)] : '') + pem.slice(at + (op === 1 ? 0 : 1));
    }
    try {
      load(pem);
      loaded++;
    } catch (e) {
      assert.equal(e.code, 'app/invalid-credential', 'draw ' + i + ': ' + e);
      refused++;
    }
  }
  assert.ok(loaded > 0 && refused > 0, 'both outcomes occurred: ' + loaded + '/' + refused);
});
