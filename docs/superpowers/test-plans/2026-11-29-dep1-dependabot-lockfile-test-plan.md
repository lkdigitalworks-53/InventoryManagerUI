# Test plan: DEP1, Dependabot triage (functions lock, root lock, sharp pin)

Branch `chore/2026-11-29-dependabot-functions-runtime`. No design doc: the change is lockfile-only plus one pinned version (KNOWN-ISSUES 173 to 177, Skill 194). Standard format (Skill 49).
Honesty note: there is NO new application code, so the 100%-line-coverage goal is met in the only way that fits: the whole existing functions suite (2486) runs on the new tree, and a new floor test pins every patched version. Run in the sandbox on **Node 22.23.5** (`functions/package.json` says Node 24, and CI runs 24): CI is the oracle for the Node 24 result. The rules tests, the E2E suite and QML tests cannot run in the sandbox (emulator, Qt) and are CI only. Nothing was built or run as an app.

## 1. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `.github/scripts/__tests__/dependencyPatchFloor.test.js` | DEP1-01..09b (10) | RUN | version compare (major/minor/patch, numeric not string order, leading `v`, a prerelease sorts BELOW its release, build suffix ignored, short and junk input) and the checker on fake locks: below floor named, at/above passes, EVERY copy checked including nested, a copy before the advisory's first affected version (`from`) is another advisory line and passes, an OLD-major copy inside the range is caught (proxy-addr 1.x, busboy 2.x, node-forge 0.x), an unfixed prerelease of the floor is flagged, missing package passes, `onlyUnder` path rule, entries without a version do not throw |
| same file | DEP1-10..14 (5) | RUN | the REAL lockfiles: functions lock has no copy below 7 floors, root lock none below 5 floors, `sharp` is an exact pin at or above 0.35.5, EVERY floor in BOTH locks still names a package that exists (a typo cannot make a floor vacuous), the floor tables are well formed (`from` below `min`, no duplicates) |

## 2. Functional tests
The 2486 functions tests (`cd functions && npm ci && node --test`) run against the new lock: **2486/2486 before and after** (HTTP handlers, ledger, order operations, register, rules helpers). They exercise `firebase-admin` and `firebase-functions` paths that load `express`, `body-parser`, `qs`, `@grpc/grpc-js`.
**Gap, said plainly:** the handler tests mock Cloud Storage (`functions/test/testSupport/handlerHarness.js`), so they do NOT prove `@google-cloud/storage` 7.21 to 7.22 (the one bumped package on a path we use: photo upload `bucket.file().save()`, photo delete, cleanup sweep). Only the CI E2E job (storage emulator: `ProductPhotosE2E`, `cleanupSweep`) and device steps P1 to P3 below prove it.

## 3. Rules and regression
`firestore.rules` and `storage.rules` are UNCHANGED. The root lock feeds the rules tests (`@firebase/rules-unit-testing`, `firebase`, `firebase-admin`): top-level versions did not move (firebase 12.17.0, firebase-admin 14.2.0, rules-unit-testing 5.0.1, checked in the lock). CI job "Firestore + Storage Rules Tests" is the proof.

## 4. E2E (emulator, CI only)
CI runs the E2E job with the functions emulator (`firestore,auth,functions,storage`) on the new functions tree: that is the closest thing to production for this change.

## 5. Evidence
| What | Result |
|---|---|
| functions suite, old lock | 2486/2486 RUN |
| functions suite, new lock | 2486/2486 RUN |
| scripts suite | 1214/1214 RUN (1199 + 15 new) |
| `npm audit --omit=dev` in functions | 15 findings (1 critical, 3 high) down to 8 moderate, one cause (`uuid` via `firebase-admin` 12, `v4()` only: KI 175) |
| root `npm audit` | `audit fix` (REJECTED, 76 changed and 76 removed) vs `npm update` of 7 names (TAKEN, 10 changed, 0 removed); 5 high remain (`@firebase/firestore` pins grpc-js 1.9.16, KI 176) |
| `sharp` 0.35.5 | installed in a scratch folder, PNG made, SVG rasterised: OK. `gen-icons.mjs` NOT run |
| hand mutants on the floor test | M1 old functions lock, M2 old root lock, M3 old sharp pin, M4 sharp as `^0.35.5`: each killed by the one test that owns it (DEP1-10, DEP1-11, DEP1-12, DEP1-12). Review sweep added M5 typo in a ROOT floor name (DEP1-13), M6 `proxy-addr` 1.1.5 nested in the functions lock (DEP1-10), M7 `proxy-addr` 2.0.8-rc.1 (DEP1-10): the first version of the test passed M5, M6 and M7 |
| skills index | `--check` current, 195 skills |
| CI on the PR | read after the push, see the checkpoint |

## On-device test plan (Taher). Prerequisites: this branch MERGED and deployed (merging changes `functions/package-lock.json`, so Deploy Check queues a deploy to project `inventorymanager-48392` that YOU approve with one tap in GitHub Environment `firebase-deploy`; it also redeploys firestore rules and indexes, both unchanged), the app you already run, a dev or real tenant you can undo. The APP is unchanged; only the server's libraries moved.
### Happy path
1. Sign in as the owner. Dashboard, Orders, Inventory open with data.
2. New Order: pick one product, place it. The order shows in Orders with a number.
3. Complete that order. Stock falls by the quantity once.
4. Open Profile, then Stock register. It loads and the new sale row is there.
### Photos (the Cloud Storage library moved: `@google-cloud/storage` 7.22)
P1. Open a product, add one photo from the gallery. The thumbnail shows in Inventory and in the product sheet.
P2. Delete that photo. It disappears, no error toast.
P3. Delete a throw-away product that has a photo. The product is gone, no error toast. Next morning, Firebase console, Functions, Logs, filter Error: no new `photoCleanup` or `deleteProductPhoto` error.
### Negative
5. Place an order for more than the stock (if the app lets you try): it is refused with the same wording as before this branch.
6. Sign out and in again, then open a page. No "permission denied" or blank page.
### Edge cases
7. Airplane mode, place an order, go online. It syncs once, no duplicate order.
8. Edit a completed order with 3 new lines (the picker flow). Saves, stock and order agree.
### Multiple scenarios
9. Two phones signed in to the same tenant: place an order on one, see it on the other within a minute.
### Monkey (2 minutes)
10. Tap through every Profile row, open and close New Order five times, rotate once. No crash.
### Affected areas (smoke)
Anything that calls a Cloud Function: place and complete an order, restock, add a product, stock register, staff list, product photo upload and delete, the scheduled photo cleanup.
### How to read a failure
Firebase console, Functions, Logs, filter Error, for the minute of the failure. A new `Cannot find module`, `ERR_REQUIRE_ESM` or gRPC error right after the deploy means a library moved wrongly: revert the merge (one commit, lockfile only) and Functions redeploy the old tree.
### Not changed here
App code, QML, rules, indexes, `functions/package.json`, `firebase-admin` major (KI 175), the `firebase` web SDK (KI 176), icons (`gen-icons.mjs` not run).
