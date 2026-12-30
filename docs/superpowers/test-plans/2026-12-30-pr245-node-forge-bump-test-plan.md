# Test plan: PR #245, node-forge 1.4.4 to 1.6.0 (`functions/`, lockfile only)

Branch `dependabot/npm_and_yarn/functions/node-forge-1.6.0`. No app or server source changed.
Only consumer: `firebase-admin` 12.7.0 `cert()` calls `forge.pki.privateKeyFromPem`.

## 1. Unit tests
| File | Cases | Result (Node 24) | Covers |
|---|---|---|---|
| `functions/test/nodeForgeCredential.test.js` (new) | NF-01..05 | 5/5 on 1.6.0; NF-03 and NF-04 FAIL on 1.4.4 | happy PKCS#8 and PKCS#1; edge CRLF, BOM, indentation, no final newline; negative escaped newlines, cut key, garbage, empty, misplaced `=`; advisory regression (truncated block before a good one); monkey 600 seeded mutations |
| `.github/scripts/__tests__/dependencyPatchFloor.test.js` | DEP1-08 edited, DEP1-09c new | all pass; DEP1-10 FAILS against `main`'s lock | floor 1.4.3 to 1.6.0, boundary versions and prerelease |

100% coverage note: this project has no code of its own in this change. The tests cover the one path by which it can reach forge, not forge's internals (upstream has its own tests).

## 2. Functional and regression
Functions suite 2922/2922, script tests 1262/1262 (after merging `main` @ `07ac62c`).

## 3. Rules and E2E
No rule, endpoint or client change, so no new cases. The existing emulator E2E job loads `firebase-admin` with the new lock (CI).

## 4. One-off checks (not committed)
- npm integrity matches the lockfile; no install scripts; same publisher as 1.4.4; tarball `lib/` identical to upstream tag `v1.6.0`. `dist/` bundles were not compared (Node does not load them).
- Differential, 1.4.4 against 1.6.0, `privateKeyFromPem`: clean PKCS#1/8, 4096-bit, CRLF, BOM, indented, one-line all identical. 18,000 seeded mutations: 0 newly accepted, 0 different key, 303 newly refused (all misplaced `=`, all refused by OpenSSL too). One hand case newly refused: a truncated block followed by a good one (intended).

## On-device test plan (Taher)
Prerequisite: merge, approve the functions deploy, wait for it to finish. No new APK needed.
### Happy path
1. Sign in, add a product with stock 5: saved. 2. Create and complete an order: stock drops, register reconciles. 3. Add a product photo, then delete that product.
### Negative
4. Signed in as staff, try an owner-only action: still refused.
### Edge cases
5. Leave the app idle for over an hour, then save something: token refresh and server verification still work.
### Multiple scenarios
6. Repeat 1 and 2 on a second account in another tenant.
### Monkey
Two minutes of rapid add/restock/sell: no error toast, no stuck write indicator.
### Server
Firebase console, Functions logs, first 15 minutes after deploy: no `invalid-credential`, no `node-forge`, no cold-start crash.
### Rollback
Revert the merge commit and approve the deploy. Stock data is untouched.
