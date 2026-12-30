'use strict';
// CI must never install "whatever firebase-tools is newest": a new major broke the Rules and E2E jobs (KNOWN-ISSUES 276).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const yml = fs.readFileSync(path.join(__dirname, '..', '..', 'workflows', 'checks.yml'), 'utf8');

// Every command that fetches firebase-tools (npm install / npx) that is not pinned to an exact x.y.z.
function unpinned(text) {
    return text.split('\n')
        .map((l) => l.replace(/(^|\s)#.*$/, ''))
        .filter((l) => /\b(npm (install|i)|npx)\b.*\bfirebase-tools\b/.test(l))
        .filter((l) => !/\bfirebase-tools@\d+\.\d+\.\d+(\s|$)/.test(l));
}

test('every firebase-tools fetch in checks.yml is pinned to an exact version', () => {
    assert.deepEqual(unpinned(yml), []);
    assert.equal((yml.match(/npm install -g firebase-tools@/g) || []).length, 2, 'the rules job and the e2e job');
});

test('the rules and e2e jobs install the same version', () => {
    const v = [...yml.matchAll(/npm install -g firebase-tools@([\d.]+)/g)].map((m) => m[1]);
    assert.equal(new Set(v).size, 1, v.join(', '));
});

test('the check catches bare, tag, range and major-only installs, and ignores comments', () => {
    for (const bad of ['firebase-tools', 'firebase-tools@latest', 'firebase-tools@^15.0.0', 'firebase-tools@15'])
        assert.equal(unpinned('      run: npm install -g ' + bad).length, 1, bad);
    assert.equal(unpinned('      run: npx --yes firebase-tools deploy').length, 1);
    assert.equal(unpinned('      # npm install -g firebase-tools').length, 0);
    assert.equal(unpinned('      run: npm install -g firebase-tools@15.38.1   # why').length, 0);
});
