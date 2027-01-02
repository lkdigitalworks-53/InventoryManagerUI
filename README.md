# BusinessManagement – Felgo QML App

A cross-platform inventory and business management application built with **Felgo SDK** and **QML**, targeting Android and iOS (with desktop support during development).

---

## Features

| Module | Capabilities |
|--------|-------------|
| **Orders** | Create, view, approve, and track customer orders; stock-checked order completion; batch approval ("Approve all pending" banner: pressed colour, one run at a time, `done / total` progress bar and a short "All approved" hold; logic in `qml/helper/BulkApproveProgress.js`); an order completion that is queued or unconfirmed shows a quiet "Saved. Syncing…" caption in the order dialog until the server answers |
| **Inventory** | Product catalog, stock level tracking, low-stock alerts, restock workflows; multi-photo product gallery synced via Cloud Storage (see "Firebase Configuration" for `storage.rules`) |
| **Sales** | Revenue analytics, order volume charts, top-selling products, cumulative sales metrics |
| **Staff** | Team member management, department distribution, activity feed, leave tracking |

Data is synced to **Cloud Firestore** via a REST API layer (`FirebaseService.qml`), with one
Firestore database per environment (dev/test/prd — see "Environments" below).

---

## Tech Stack

- **Framework**: Felgo SDK (Qt-based cross-platform)
- **Language**: QML + JavaScript
- **Database**: Cloud Firestore (REST, one database per env — dev/test/prd)
- **Build**: CMake 3.16+, Ninja
- **Targets**: Android (min SDK 28, target SDK 34), iOS, Desktop

---

## Project Structure

```
App_UI/
├── CMakeLists.txt          # Felgo build configuration
├── main.cpp                # Felgo application bootstrap
├── assets/                 # Static assets (images, fonts)
├── src/
│   └── main.cpp            # (legacy Qt bootstrap – superseded)
└── qml/
    ├── Main.qml            # Felgo App root: theme → logic → dataModel → navigation
    ├── model/              # Data layer (singletons + orchestrator)
    │   ├── qmldir
    │   ├── DataModel.qml   # Orchestrator, cross-store coordination
    │   ├── OrdersStore.qml
    │   ├── InventoryStore.qml
    │   ├── SalesStore.qml
    │   ├── StaffStore.qml
    │   └── FirebaseService.qml
    ├── logic/              # Signal bus and view utilities
    │   ├── Logic.qml       # Pure signal relay (action dispatcher)
    │   └── ViewHelper.qml  # Formatting helpers
    ├── helper/             # Reusable UI components and constants
    │   ├── qmldir
    │   ├── Constants.qml   # Singleton: colors, breakpoints, URLs
    │   ├── CustomeTheme.qml
    │   └── InlineDatePicker.qml
    └── pages/              # Feature pages and dialogs
        ├── OrdersPage.qml
        ├── InventoryPage.qml
        ├── SalesPage.qml
        ├── StaffPage.qml
        ├── NewOrderDialog.qml
        ├── OrderDetailDialog.qml
        ├── AddProductDialog.qml
        ├── AddStaffDialog.qml
        └── RestockDialog.qml
```

---

## Architecture

The app follows a layered architecture aligned with the **InventoryManagerUI** Felgo pattern:

```
App (Main.qml)
├── CustomeTheme          – global style/color tokens
├── Logic                 – signal bus (pure dispatcher, no logic)
├── DataModel             – state orchestrator, wired to Logic
│   ├── OrdersStore       – order CRUD + Firebase sync
│   ├── InventoryStore    – product CRUD + stock management
│   ├── SalesStore        – aggregated sales metrics
│   └── StaffStore        – staff CRUD
├── ViewHelper            – formatting utilities (currency, numbers)
└── Navigation            – Felgo tabbed navigation
    ├── NavigationItem: Orders   → NavigationStack → OrdersPage
    ├── NavigationItem: Inventory → NavigationStack → InventoryPage
    ├── NavigationItem: Sales     → NavigationStack → SalesPage
    └── NavigationItem: Staff     → NavigationStack → StaffPage
```

### Data Flow

```
User action on Page
  → emits signal via Logic (e.g. logic.addOrder(...))
    → DataModel Connections handler receives signal
      → delegates to appropriate Store
        → Store updates local state + persists to Settings + pushes to Firebase
          → UI binding updates reactively
```

---

## Building

### Prerequisites

- [Felgo SDK](https://felgo.com/download) installed
- CMake 3.16+
- Ninja build system
- Android NDK (for Android builds)

### Development Build (Desktop)

```bash
cmake -S . -B build -G "Ninja"
cmake --build build
```

### Android Build

```bash
cmake -S . -B build-android -G "Ninja" \
  -DCMAKE_TOOLCHAIN_FILE=$ANDROID_NDK/build/cmake/android.toolchain.cmake \
  -DANDROID_ABI=arm64-v8a \
  -DANDROID_PLATFORM=android-28
cmake --build build-android
```

### Publishing Mode

Before publishing to app stores:

1. Set your Felgo license key in `CMakeLists.txt`:
   ```cmake
   set(PRODUCT_LICENSE_KEY "your-key-here")
   ```
2. In `CMakeLists.txt`, comment `deploy_resources(...)` and uncomment `QML_FILES`/`RESOURCES`
3. In `main.cpp`, switch to the `qrc:/` path:
   ```cpp
   felgo.setMainQmlFileName(QStringLiteral("qrc:/qml/Main.qml"));
   ```
4. Set `PRODUCT_STAGE "publish"` in `CMakeLists.txt`

---

## Firebase Configuration

Cloud Firestore is accessed via its v1 REST API (`FirebaseService.qml`), env-aware — see
"Environments" below for the full dev/test/prd resolution chain.

The database URL is built in `FirebaseService.qml` from the resolved `databaseId`:
```qml
readonly property string databaseUrl:
    "https://firestore.googleapis.com/v1/projects/" + projectId + "/databases/" + databaseId + "/documents"
```

Top-level collections (all tenant-scoped under `tenants/{tenantId}/...`):
- `orders/` – order records
- `inventory/` – product records
- `staff/` – staff member records
- `suppliers/` – supplier records
- `transactions/` – immutable ledger event log (see `AGENTS.md`'s Compliance & Audit Agent)
- `stock_batches/` – FIFO stock batches
- `audit_log/` – compliance gateway's append-only mutation ledger, server-written only
  (`Gateway.recordMutation`/`recordMutations`/`recordDelta` → Cloud Functions). All 5 working-tier
  stores route through it, and it's live — every write goes through it (the `direct` fallback mode was deleted in P1 S2a-2). See
  AGENTS.md §8's "P0 implementation status."
- `locks/` – short-lived pessimistic locks (Component 2 of the async-write-sequencing design,
  below), server-written only. Not part of P0's compliance scope — a concurrency-control aid, not
  ledger data.
- `activity_log/` – staff activity feed
- `config/categories`, `config/orderChannels` – single-document settings, not paginated collections

All six growing collections (`orders`/`inventory`/`staff`/`suppliers`/`transactions`/
`stock_batches`) are read via bounded, cursor-paginated queries — see "Scaling" above and
`SKILLS.md` Skill 32.

**Cloud Storage** (added 2026-09-21, product photos): a product's photos live in Cloud Storage,
not as a URL string on the product doc — `tenants/{t}/inventory/{id}.photoIds` holds up to 10
photo ids (first = cover); the download URL is computed at display time (`qml/helper/PhotoUrl.js`)
from `{env}/tenants/{t}/products/{p}/{photoId}[_t].jpg`, never stored. `storage.rules` (repo root)
allows public read by path (the id is an unguessable random string, and there's no path listing)
and denies every client write — uploads and deletes go through two Cloud Functions,
`uploadProductPhoto`/`deleteProductPhoto`, the same idempotent-on-`requestId` pattern as
`recordMutation`. Deploy `storage.rules` and both functions before this does anything in
production; neither is automatic on merge. Full design:
`docs/superpowers/specs/2026-09-21-product-photos-firebase-storage-design.md`.
Local photo paths (2026-09-28): `ImageProcessor.persistLocalCopy` returns a `file://` URL, not a bare
path. `PhotoUrl.toLocalPath` (for `NativeFile.readFileBase64`) and `PhotoUrl.toFileUrl` (for QML
`Image.source`) accept either form; never concatenate `"file://" +` onto a stored path.
Gallery behaviour (2026-09-29): tiles live in a horizontal `ListView` filmstrip (`qml/components/
ProductPhotoGallery.qml`) with a `+` tile pinned outside it at a fixed position, so it's always
reachable without scrolling — a wrapping `Flow` was tried first (2026-09-28) but its square image
corners visibly overran the rounded tile frame (`clip: true` clips to the bounding box, not the
`radius`); thumbnails are now clipped to their rounded shape with a `MultiEffect` mask
(`qml/components/RoundedThumb.qml`). Only the first confirmed tile shows the cover badge (now a
small corner pill, not a full-width banner); the Edit dialog re-reads
`InventoryStore.photoIdsFor()` on every `InventoryStore.revision` change so a photo that finishes
uploading appears without reopening the dialog.

---

## Configuration

| CMake Variable | Default | Description |
|----------------|---------|-------------|
| `PRODUCT_IDENTIFIER` | `com.lkdigitalworks.business.management.app` | App bundle ID |
| `PRODUCT_VERSION_NAME` | `1.0.0` | Human-readable version |
| `PRODUCT_VERSION_CODE` | `1` | Numeric version for stores |
| `PRODUCT_STAGE` | `test` | `test` or `publish` |
| `PRODUCT_LICENSE_KEY` | _(empty)_ | Felgo license key |

---

## Development Tips

- **Hot Reload**: Uncomment `FelgoHotReload` lines in `CMakeLists.txt` and `main.cpp` for fast QML iteration without recompiling C++
- **Offline seed data**: Each store contains seed data so the app works without Firebase on first launch
- **Responsive design**: `compact: width < 520` breakpoint adapts layouts for mobile screen widths
- **Breakpoints and colors**: Centralised in `qml/helper/Constants.qml` — change once, applies everywhere

---

## Testing

Four independent layers, each with its own CI job in `.github/workflows/checks.yml`:

| Layer | Location | Runner |
|---|---|---|
| QML unit tests (pure logic) | `tests/` | `qmltestrunner -input tests -platform offscreen` |
| Cloud Functions logic | `functions/test/` | `cd functions && npm test` (`node:test`) |
| Firestore + Storage security rules | `test/firestore.rules.test.js`, `test/storage.rules.test.js` (see `FIRESTORE_RULES.md`, `storage.rules`) | `firebase emulators:exec --only firestore,storage` |
| End-to-end (real Store/DataModel code against the real Firebase Local Emulator Suite) | `test/e2e/` | `qmltestrunner -input test/e2e`, seeded via `node test/e2e/seed.js` |

See `AGENTS.md`'s **Testing & QA Agent** section for what each layer actually covers, and
`SKILLS.md` Skill 40 for the E2E layer's specific gotchas (Cloud Functions cold starts, singleton
construction order, per-function emulator URLs) before adding a new scenario there.

**PR status comment:** a fifth job, `pr-comment`, runs after the four above finish (`if: always()`,
`pull_request` events only) and posts a single PR comment summarizing results — pass/fail counts on
green, per-job failing-test name + reason + a direct link to that job's logs on red. Re-pushes
update the same comment (matched via an HTML marker) rather than piling up duplicates. Logic lives
in `.github/scripts/` (`parse-junit.js`, `resolve-job-url.js`, `build-summary.js`,
`post-ci-comment.js`, `skills-index.js`), unit/functional tested independently of any real GitHub Actions run — see
`SKILLS.md` Skill 56, `SKILLS-INDEX.md` (generated from SKILLS.md; `node .github/scripts/skills-index.js --write`) and `docs/superpowers/test-plans/2026-09-02-pr-ci-status-comment-test-plan.md`.

**Update 2026-12-30 (atomic ops RV1, reopening a completed order as one operation, server only):** the server now accepts a `reopenOrder` operation, so the stock, batches, reversing history rows and the order status can change together or not at all. The app does not use it yet: reopening behaves as before until the next slices. **Update 2027-01-01 (RV2):** the phone side that prepares this operation is written and tested (`qml/helper/ReopenPlan.js`) but not yet connected to any screen.

**Update 2027-01-01 (RA2c, staff profile links):** one login can sit on only one staff profile, checked by the server. "Change" moves it in one step. Deploy `firebase deploy --only functions` together with the new app build.

**Update 2026-08-29:** all 8 `functions/index.js` HTTPS handlers now have handler-level test
coverage (auth, request wiring, response-building — not just the `lib/` pure-logic layer the table
above already listed). `recordMutation`/`recordDelta`/`recordMutationsBatch` were covered first
(`functions/test/index.handlers.test.js`, Skill 46); `acquireLock`/`releaseLock`/`provisionMember`/
`runCutover`/`computeAnalysis` — the 5 explicitly deferred at the time — are now covered too
(`index.handlers.remaining.test.js`, Skill 52). `functions/` suite: 164 tests, all passing.
`provisionMember`/`computeAnalysis` had zero coverage anywhere before this, since their logic lives
directly in `index.js` rather than a testable `lib/` module.

**Update 2026-08-30:** `index.handlers.test.js`'s coverage across `recordMutation`/`recordDelta`/
`recordMutationsBatch` is now symmetric (Skill 53) — each has its own 401/403/405/500 case, not
just `recordMutation`. `functions/` suite: 174 tests, all passing. `index.js` line coverage
95.32% → 99.32%; the only two remaining uncovered lines are pre-existing, already-documented
unreachable code (`canAssignRole`'s dead `else` branch, `send()`'s unreachable serialization-failure
catch), not new gaps.

**Update 2026-09-01:** landed PR #49 — `index.js`'s `send()` response helper extracted to
`functions/lib/httpResponse.js` (Skill 55, same pattern as `gatewayLogic.js`),
with direct unit coverage (`functions/test/httpResponse.test.js`, 4 tests) for the
serialization-failure fallback that was previously only reachable via a live HTTPS round trip.
`functions/` suite: 178 tests, all passing. `index.js` line coverage 99.32% → 99.88% — those lines
now live (and are 100% covered) in `httpResponse.js` instead. The one remaining `index.js` gap
(`canAssignRole`'s dead `else`) is unchanged, out of scope here.

**Update 2026-09-02:** fixed a bug — a discount or price edit on a completed order's *taxable*
line left the order's authoritative tax stale (`TransactionStore.recordPriceAdjust` booked revenue
only, no tax delta), and a subsequent full return left a residual fraction of unreconciled
tax/revenue in the order. Bundled in a second, same-root-cause bug found while investigating the
first: `RealisedMath.js`'s Analysis/Reports aggregation (`_accumulatePriceAdjust`) had the
identical gap — a `price_adjust` event contributed revenue/profit/discount to every dimension but
never tax. Both fixed together, in both the QML original and its Node port
(`functions/lib/realisedMath.js`) to keep them byte-identical as designed. 26 new/extended test
cases total across 6 files (11 + 3 new files, 1 + 4 + 3 + 4 extended into existing ones — counted
via `git diff | grep -c`, not carried forward from memory, per Skill 49's own lesson about
re-checking a number rather than trusting it). The Node side could actually be executed in this session (unlike
QML): `node --test test/realisedMath.test.js` → 9/9 passing (4 new), and the full `functions/`
suite → **195/195 passing**, confirming no regression in `computeAnalysis` (the only other
`RealisedMath` consumer). QML-side tests (`tests/tst_TransactionStore_priceAdjustTax.qml`,
`tests/tst_DataModel_discountEditTax.qml`, extended `tests/tst_AdjustDiscountRepro.qml`,
`tests/tst_RealisedMath.qml`, `tests/tst_RealisedMathParityFixtures.qml`) written and hand-traced
against the implementation, plus a `node --check` syntax pass on the stripped `.js` helper files —
still pending a real `qmltestrunner` run via CI, same status as every other QML test in this repo.
See `SKILLS.md` Skill 59 (renumbered from 57 after rebasing onto main) and
`docs/superpowers/test-plans/2026-09-02-price-adjust-tax-delta-test-plan.md`.

---

**Update 2026-09-21:** added the `recordOperation` endpoint (`functions/index.js`, logic in
`functions/lib/operationLogic.js`): it applies a list of delta and mutation ops across several
working-tier docs in ONE Firestore transaction, all-or-nothing, with floors and CAS checked inside,
keyed by a stable `requestId`. A repeat of the same `requestId` returns the first result; a rejection
leaves no trace (no write, no audit entry, no marker), so the same key can be re-planned and resent.
Up to 200 ops per request (401 writes at most); `opType` is allowlisted (`completeOrder`). The
`requestId` must be `{opType}:...` (no `/` or `~`, at most 200 characters) and every entity id must be a
safe document id, so a bad id is a clean 400 rather than a write that fails and is retried forever;
per-op audit entries are `{requestId}~{index}`, which can never equal a marker id. Called from
`DataModel._tryCompleteOrder` as of C-3 phase 3 Task 10 (`docs/superpowers/plans/2026-09-20-atomic-operation-outbox.md`,
spec in `docs/superpowers/specs/`) — the function must be deployed to dev/prod for the client to reach it.
37 new unit tests (`operationLogic.test.js` 23, `index.handlers.recordOperation.test.js` 14);
`functions/` suite: 232 tests, all passing. `operationLogic.js` is 100% line/branch/function covered;
`index.js` stays at 99.89% (the one pre-existing uncovered line, unchanged). Also
`test/e2e/recordOperation.e2e.test.js` (10 tests, run in the E2E job after the QML tests): the same
endpoint against the Firestore emulator's real transaction semantics, including two devices completing at
once (exactly one wins) and concurrent retries of one request id (applied exactly once). Its results are
written next to the QML ones (`results-recordOperation.xml`), so they are counted in the E2E check.

**Update 2026-10-28 (R2, server only):** `recordOperation` gained a `mint` op: the server hands out counter ids
(`SUP-NNN`, `BAT-<year>-NNN`) inside the operation transaction, so a rejected operation burns no number and a replay
returns the same ids. `restock` is now an allowed `opType`. Nothing in the app calls it yet (client work is R3-R5 of the
atomic-operations arc). Design `docs/superpowers/specs/2026-10-28-r2-mint-engine-design.md`; deploy with
`firebase deploy --only functions`. 60 new Node tests (functions suite 937), 7 emulator e2e cases (CI). Review sweep 2026-10-29 (design section 7): a skipped id is no longer rewritten, a counter far behind the data heals in one operation, an unused mint or a cross-entity id is a 400. Second sweep 2026-10-31 (design section 8): a bind named like an `Object.prototype` member can no longer dodge the unused-mint check, and ids/counters above 999,999,999 are treated as damaged (a counter hand-set to 2^53-1 used to kill minting for the tenant).

**Update 2026-11-02 (R4, restock is one operation):** `InventoryStore.restock` now plans with `RestockPlan` and sends ONE `recordOperation("restock")`
(supplier, batch, stock, purchase and ledger row in one server transaction; the server mints the ids). The queued outbox item is the per-product latch,
and the product is hidden from the New Order picker and refused at completion until the restock settles. A late answer (offline, slow, relaunch,
replay) is applied once through the `DataModel` route. The restock toast says "Restock saved. Stock updates when it syncs" when it is only queued;
the old silent default quantity of 10 is gone. Review sweep (PR #183): while a restock of a product is queued its edit and delete are refused (a stale `before` would get 409 and park), and a blank restock cost now means the product's recorded cost while a mistyped one is refused instead of booked as 0. Design `docs/superpowers/specs/2026-11-02-r4-restock-wire-design.md`, test plan
`docs/superpowers/test-plans/2026-11-02-r4-restock-wire-test-plan.md`, open items in `docs/superpowers/ATOMIC-OPERATIONS-STATUS.md` section 10. Next: R5.

**Update 2026-11-10 (R5a, the Restock sheet's new supplier):** typing a new supplier name in the Restock sheet and tapping **Use** no longer creates the supplier at once; it is created inside the restock operation when you confirm, so cancelling or a refused restock leaves no stray supplier. A name that matches an existing supplier (any case) picks that supplier. The reason is limited to 500 characters, the supplier name to 100, and the unit cost to 1,000,000,000, each with its own message. Tests and device steps: `docs/superpowers/test-plans/2026-11-10-r5a-restock-dialog-test-plan.md`. Review sweep: a name typed but not sent with Use is refused with a message, supplier names are matched ignoring accent form, extra spaces and invisible characters, and the purchase total is rounded to 2 places. Next: R5b (`activity_log` inside the operation), then R6.

**Update 2026-11-12 (R5b, the Restock feed row):** the "Restocked: ..." row in Activity is now written by the server inside the same transaction as the stock, batch and purchase, so it can no longer be lost if the app closes after the answer, a replay cannot add it twice, and the actor and time come from the server (an offline restock shows the time it synced). Functions must be deployed before this client. Tests and device steps: `docs/superpowers/test-plans/2026-11-12-r5b-activity-in-operation-test-plan.md`. `TransactionStore.recordPurchase` (no caller since R4) is removed. Review sweep 1 of PR #197 (2026-11-13): the server now also refuses a second feed row in one operation, a row about a product the operation did not change, and the stock token in the title (all `400 invalid-activity`; a normal restock is unaffected). Next: R6 (device test of the whole restock arc), then add product with opening stock.
**Update 2026-11-13 (AP1, add product as one operation, server only):** the server now accepts an `addProduct` operation (product id minted inside the transaction from `counters/products`, opening batch, `created` history row and the Activity row in one transaction; the opening stock is ledgered as a `receipt` row by the existing derivation). The app does not send it yet, so nothing visible changes; a guard test fails the day any QML mentions it. Later slices (AP2 client planner, AP3 wire the Add Product dialog, AP4 device test) are in `docs/superpowers/specs/2026-11-13-add-product-atomic-operation-design.md`. Tests and device steps: `docs/superpowers/test-plans/2026-11-13-ap1-add-product-server-test-plan.md`.

**Update 2026-11-15 (AP2, the add-product client plan):** the pure client half of that operation is built and tested but not wired: the keys, `AddProductPlan.js` (plan and read-back), the failure texts and the outbox label. Nothing in the app calls it yet, so nothing visible changes. It turns typed `{{` / `}}` into `{ {` / `} }` and puts a per-operation nonce into the history ids, so the two known dead ends of the server half cannot happen. AP3 wires the Add Product dialog, AP4 is the device test. Design `docs/superpowers/specs/2026-11-15-ap2-add-product-client-plan-design.md`; tests and device steps `docs/superpowers/test-plans/2026-11-15-ap2-add-product-client-plan-test-plan.md`.

**Update 2026-11-16 (AP3a, Add Product is one operation):** adding a product now sends ONE request to the server (id, supplier, opening batch, history row and Activity row in one transaction), so a half-saved product cannot happen. Adding needs a connection (the id comes from the server); offline shows "Adding a product needs an internet connection". On a slow link the add finishes later ("Product saved. It appears in your list when it syncs") and a photo has to be added from the product page. The dialog's own supplier row is unchanged until AP3b. The functions are already deployed (AP1). Design `docs/superpowers/specs/2026-11-16-ap3a-add-product-wire-design.md`; tests and device steps `docs/superpowers/test-plans/2026-11-16-ap3a-add-product-wire-test-plan.md`.

**Update 2026-11-20 (AP3b, the Add Product sheet):** the sheet now reads numbers strictly (plain decimals and whole numbers only: `12abc`, `1e3`, `1,5` and stock `2.5` are refused instead of being read as 12, 1000, 1 and 2), has limits (price at most 1e9, stock at most 1,000,000, name 100, SKU 40, size 40, description 500 characters), shows every problem at once, and the inline "new supplier" button is now "Use": the supplier is created inside the add, so a failed add leaves no orphan supplier. All of it is `AddProductFlow.fromForm`, tested in Node with the real tap body. Design `docs/superpowers/specs/2026-11-20-ap3b-add-product-dialog-design.md`, test plan `docs/superpowers/test-plans/2026-11-20-ap3b-add-product-dialog-test-plan.md`, Skill 178.

**Update 2026-11-11 (PR #191 review pass 3):** the QML job was red for two reasons, both in tests (`var long` in `tst_RestockFlow.qml` stopped the whole file from compiling; `tst_InventoryStore_movementKinds.qml` still expected an old reason cut). Fixed, with a Node guard (`functions/test/qmlReservedWords.guard.test.js`) so a reserved word used as a name fails in the fast Node job. Supplier names now keep the zero-width joiners that Hindi, Malayalam and Persian need. Taher chose to refuse a second offline restock that would create the same new supplier while the first is still queued, so one phone no longer makes duplicate suppliers (two phones offline still can): `docs/superpowers/KNOWN-ISSUES.md`.

**Update 2026-11-09 (restock Confirm fix):** the Restock sheet's Confirm button did nothing on the PR #183 device test: the dialog used `RestockFlow` without importing `RestockFlow.js` (the helper directory import does not expose `.js` files), so the tap threw before anything showed. Fixed; the tap now shows any unexpected error instead of failing silently, and a CI guard fails any QML file that uses a helper it did not import. Test plan `docs/superpowers/test-plans/2026-11-09-restock-confirm-noop-test-plan.md`.

**Update 2026-11-09 (toasts above dialogs):** toasts were drawn under every open dialog and sheet, and the Restock sheet showed no full-sheet busy card while saving. Toasts are now drawn above dialogs (the toast moves into the window's popup layer while it shows), and Restock, Add Product, Add Staff and New Order show the busy card like the order and import sheets (a test now fails if a new sheet goes busy without one). Test plan `docs/superpowers/test-plans/2026-11-09-toast-and-busy-above-dialogs-test-plan.md`.

**Update 2026-11-09 (review sweep of the restock fix):** a quantity typed in the Restock sheet and confirmed at once is now the quantity booked (before, the last committed number could be sent); an empty, fractional or out-of-range quantity is refused with a message instead of being clamped. A failing toast or dialog can no longer stop the app's background sync bookkeeping, and a second CI guard fails any file that uses a name it did not import. Test plan `docs/superpowers/test-plans/2026-11-09-pr188-pr183-sweep-test-plan.md`.

**Update 2026-09-24 (design only, no code, rev 2):** P1 stock movements (CGST 56(2)) will be written **server-side**, inside the
same transaction as every stock change on `inventory`: explicit `movements` on `recordDelta` (signed quantities must sum to the
applied delta) or a server-derived default row (`adjustment`; `sale` inside `completeOrder`; `receipt` on create), so product create,
edit, bulk import and delete cannot bypass the ledger. The `stock_movement` entity will be closed to every client endpoint and
`MAX_BATCH_SIZE` / `Gateway.maxBatchSize` drop 200 -> 150. Everything is dev-only today. Spec:
`docs/superpowers/specs/2026-09-24-p1-server-side-stock-movements-design.md`; plans (S1a, S1b):
`docs/superpowers/plans/2026-09-24-p1-server-side-stock-movements-s1a.md` and `...-s1b.md`; test plan:
`docs/superpowers/test-plans/2026-09-24-p1-stock-movements-test-plan.md`. Roadmap status is in `CHECKPOINT.md`.

**Update 2026-10-16 (P1 slice S1a implemented, server only):** `functions/lib/movementLogic.js` (validate, derive, sum-check, row build) and its
wiring: `recordDelta` and `recordOperation` delta ops now write a server-built `stock_movements` row in the same transaction (client `movements`
must sum to the applied delta, else `409 movement-qty-mismatch`; no `movements` derives one `adjustment`, or `sale` inside `completeOrder`),
operations obey a 500-write budget (`operation-too-large`), `recordMutation` rejects `movements`, and `stock_movement` is no longer a client
entity. Nothing in QML changed. **Needs `firebase deploy --only functions` to dev before any row appears (R3).** Next: S1b (derived rows for
`recordMutation`, batch, mutation ops; batch cap 150).

**Update 2026-10-18 (P1 slice S1b implemented; server + client cap mirror):** `recordMutation`, `recordMutationsBatch` and `recordOperation`
mutation ops on `inventory` now also write a server-derived `stock_movements` row (create -> `receipt`, update/delete -> `adjustment`, a delete
counts as stock going to 0, no stock change = no row), in the same transaction, after the `before` conflict check. So every inventory write
path leaves a ledger row; the rules still let a member write `inventory` directly until S2 (R2). `MAX_BATCH_SIZE` and `Gateway.maxBatchSize`
are now 150 (inventory batch = 3 writes per item = 450). Review decision D-2 is in: `recordMutation`, `recordDelta` and `recordMutationsBatch`
reject a requestId containing `~` or `/` or longer than 200 chars (and the batch rejects such an entityId) with `400 invalid-request-id` /
`invalid-entity-id`, so none can forge a `recordOperation` audit or ledger id (those carry `~`). **Needs `firebase deploy --only functions`
to dev.** S1a/S1b on-device checklists done 2026-10-21 (Taher). S2a-2 done (`direct` mode + `Gateway.mode` deleted, on `feat/2026-10-23-p1-s2a2-delete-direct-mode`). S2c done (`inventory` is read-only to clients in `firestore.rules`, on `feat/2026-10-24-p1-s2c-lock-inventory-rules`; takes effect on `firebase deploy --only firestore:rules`, Rules tests 45 -> 52). S2d-1 done on `feat/2026-10-28-p1-s2d1-movement-kinds` (typed kinds on client deltas; design `docs/superpowers/specs/2026-10-28-p1-s2d-kinds-on-deltas-design.md`). PR #170 review sweep: a delta never merges into a parked or already-sent outbox item, explicit items merge only with equal floors, a bad movement label degrades to the server-derived row instead of dropping the stock change (K11-K14). Next: S2d-2 (kind hint for the clamped imported-order deduction, needs a server deploy), S2e. S2 design (split S2a-S2e, Q1-Q3 approved): `docs/superpowers/specs/2026-10-19-p1-s2-design.md`. **S2f authz hardening (2026-10-24): gateway now trusts the member doc only (S2f-1, PR-A), rules fix for `members` + suspended members (S2f-2, PR-B); plan and findings in `docs/superpowers/specs/2026-10-24-s2f-authz-hardening-design.md`.** **S2b done (server `runCutover` + `cutoverLogic.js` deleted; the client `Gateway.runCutover` was deleted in S2a-1 on `feat/2026-10-21-p1-s2a1-client-cutover-delete`; `direct` mode was deleted in S2a-2). The deployed `runCutover` was deleted by hand in the Firebase console on 2026-10-23 (Taher), so `firebase deploy --only functions` will not ask about it; check with a POST to the old URL, expect `404`.**

**Update 2026-10-26 (S2f-7: `provisionMember` only adds members):** the function that creates staff and invited members writes with the Admin SDK, so `firestore.rules` could not stop it from merging into a member doc that already existed: an admin could demote the owner or a peer admin, a suspended member came back active, and `joinedAt` / `invitedBy` were overwritten. It now reads the target's member doc inside the transaction and only creates; an exact repeat (same role, already active) answers 200 with no write, anything else answers 409 `member-exists`. Role and status changes of an existing member stay on the Team Members path (rules `canManageTarget`). The app cannot reach this endpoint yet (`Gateway.provisioningAvailable` is `false`), so nothing changes on the phone except one clearer message. Needs `firebase deploy --only functions`. Design `docs/superpowers/specs/2026-10-26-s2f7-provision-member-design.md`, test plan `docs/superpowers/test-plans/2026-10-26-s2f7-provision-member-test-plan.md`, Skill 132. Open: membership changes leave no `audit_log` row (KNOWN-ISSUES).

**Update 2026-10-28 (S2f-3: a removed or suspended member sees a clear screen):** at login the app used to take the role from the `users/{uid}` doc the user can write, and never read the member doc, so a suspended or removed member got the full app with empty lists and writes stuck on HTTP 403. Now every profile load reads the signed-in user's own member doc (the rules allow it even when suspended): active with a valid role opens the app with THAT role (no default); removed (doc missing), suspended (status not `active`) or an invalid role shows a full-screen **Your access was removed / is suspended / Your role is not valid** with **Try again** and **Sign out**; an unreadable answer keeps a member this device already verified and otherwise shows **Could not check your access**. **Try again** keeps the blocked screen up with a spinner on the button (no login screen flashing through), and a failed retry keeps the block that is showing instead of letting a just-suspended member back in. The stuck-write text for 403 `no-tenant-context` now says the access "was most likely removed or suspended". Client only, no deploy. Not done: mid-session detection (L3), distinct server codes, closing dialogs that are open when the block appears. Design `docs/superpowers/specs/2026-10-28-s2f3-access-wording-design.md`, test plan `docs/superpowers/test-plans/2026-10-28-s2f3-access-blocked-test-plan.md`, Skill 142. Review sweep (third session): the app could also show another shop's roster or shop name after a quick sign-out / sign-in (a late answer was applied to whatever tenant was current); both now drop late answers and sign-out clears the roster. Dead `AuthService.setTenantContext` (it applied any role) deleted. Android Back on the blocked screen no longer closes pages or switches tabs behind it. New behaviour tests run the real `AuthService` functions in a sandbox. A failed read of the users doc no longer shows "Create your workspace" to someone who already has a shop (only a 404, a new account, does); it shows "Could not check your access" with Try again, or keeps a verified member working, and create-workspace refuses to write after a read it could not make. Fifth-session sweep: Try again after the users doc was deleted no longer starts onboarding hidden behind the blocked screen, and **Leave workspace** no longer replaces the users doc with blanks (profile, other shops) when the doc could not be read.

**Update 2026-11-01 (L3 slice A: a signed-in session is re-checked quietly, and when the app comes back to the foreground):** the hourly token refresh and every reconnect used to raise the sign-in form and blank the Orders list for the length of two reads (read from code, not yet seen on a device). Now an already-open session is checked silently: nothing flashes, and the stores are re-synced only when the workspace or role changed, or when an access screen was showing and the person is let back in. Returning to the foreground triggers the same check (at most one every 60 seconds, one at a time; a check that never answers is replaced after 2 minutes). A member who was suspended or removed meanwhile sees the access screen at the next resume instead of at the next failed write; a changed role shows "Your role is now ..." and closes the Staff screen if the new role may not see it. Also fixed: a token-refresh answer arriving after sign-out no longer brings the old user back. Client only, no deploy. Cost: an owner using two phones loses the accidental hourly refresh until the resume sync (L4). **PR #180 fold-in (owner took the defaults):** a flaky network no longer locks an open session out when the account points at a shop this phone has not verified (a silent check ignores it); a workspace change while the app is open now shows "Your workspace changed" with a Continue button and closes open forms, instead of switching under them; background token refreshes stay silent inside open dialogs; the role toast says "Admin" / "Manager". Design `docs/superpowers/specs/2026-10-31-l3-session-lifecycle-design.md` (section 8), test plan `docs/superpowers/test-plans/2026-10-31-l3-session-lifecycle-test-plan.md`, Skill 149.

**Update 2026-11-02 (L4a: the lists refresh quietly when you come back or the network returns):** coming back to the foreground or reconnecting now re-reads orders, inventory, stock batches, suppliers, staff and transactions in the background and swaps them in only when it is safe: the lists are at least 5 minutes old, nothing is waiting to be sent, no order or record is being edited under a lock, no photo is uploading and the account is not blocked. Nothing blanks, flashes or scrolls. A refresh that finds new activity while it was reading throws its copy away and tries once more later. Pull-to-refresh and a "last updated" caption are the next slice (L4b). Design `docs/superpowers/specs/2026-11-02-l4a-resume-refresh-design.md`, test plan `docs/superpowers/test-plans/2026-11-02-l4a-resume-refresh-test-plan.md`, Skill 151. Not built or run on a device yet.
**Update 2026-11-03 (product picker v2, slice S1: three dormant helpers):** New Order and Edit Order will get a searchable product sheet with a quantity stepper per row (design `docs/superpowers/specs/2026-11-03-product-picker-v2-design.md`, approved by Taher). S1 adds only the pure logic, and nothing calls it yet: `qml/helper/ProductSearch.js` (literal, ranked search), `ProductPickability.js` (one place that decides whether a product can be added: hidden while it syncs, disabled when out of stock or the order is full, fail closed) and `PickerDraft.js` (draft, whole-number quantities, commit plan that only adds, `MAX_LINES = 60`). 132 new Node tests (functions suite 1119), all run, after a review sweep on 2026-11-04 that made the helpers fail closed on a missing guard hook, string-only product ids, and added `PickerDraft.canCommit` (the cap is only an early stop: the dialogs must also dry-run `CompletionPlan`, see KNOWN-ISSUES); the three QML twins (`tests/tst_ProductSearch.qml`, `tst_ProductPickability.qml`, `tst_PickerDraft.qml`) are derived from the Node files by `functions/test/testSupport/pickerTwin.js` and run only in CI. Test plan `docs/superpowers/test-plans/2026-11-03-product-picker-v2-test-plan.md`. Next: S2 (the sheet component and `BottomSheet.scrollBody`), then S3 New Order, S4 Edit Order.

**Update 2026-11-04 (L4b: you can see how fresh the lists are and refresh them yourself):** Inventory, Orders, Staff, Dashboard and Sales now start with a small row, "Updated 4 min ago". Tap it to re-read the lists right now: it turns into "Refreshing..." and back, and your rows never blank or jump. If you are offline it says so and does nothing; if changes are still being sent or you are editing, a short message says the refresh will follow; if the refresh could not finish you get a message to tap again. Pull-down was not used on purpose (the page scroll is pinned and a custom pull cannot be tested here); a tap row sits where the pull indicator would. Dashboard's activity feed is not part of the refresh yet. Design `docs/superpowers/specs/2026-11-04-l4b-refresh-row-design.md`, test plan `docs/superpowers/test-plans/2026-11-04-l4b-refresh-row-test-plan.md`.

**Update 2026-11-10 (PR #186 device test):** (1) The "Updated 4 min ago" row is gone. Inventory, Orders, Staff, Dashboard and Sales now have a small muted refresh icon first in the page header. Tap it: a short caption under it says "Refreshing...", then "Updated just now", and fades about 3.5 seconds later. The caption never appears by itself (not on resume or reconnect). Offline or busy taps still get their short message. (2) An order edited by hand in the Firestore console (for example a changed quantity) can be edited, completed and deleted again after a refresh; before, every save said "updated elsewhere" for ever. The first save from the app recomputes the order's totals from its lines. A delete now appears in Activity only after the server confirmed it, so a refused delete leaves no entry.

**Update 2026-11-04 (product picker v2, slice S2: the sheet itself, still not reachable):** the searchable product sheet with a quantity stepper per row is built but no dialog opens it yet (S3 wires New Order, S4 wires Edit Order). `qml/components/ProductPickerSheet.qml` and `ProductPickerRow.qml` only paint and hold state; every decision is in tested pure helpers: `qml/helper/PickerSheetModel.js` (rows, hidden-product note, empty-state words, totals, commit gate, draft clean-up when stock changes) and `PickerRowGeometry.js` (48 dp touch targets, a field wide enough for six digits, pills that wrap on a narrow phone or a large font). `BottomSheet.qml` gained two opt-in properties that change nothing for the other sheets: `scrollBody: false` lets a list own the scrolling with the footer pinned, and `guardClose: true` turns the X, Cancel, a tap outside and Back into a "Discard N items?" question. 57 new Node tests and an 80-mutant hand run; the two derived QML twins, the Felgo layer and the Back key are CI or device only. Plan `docs/superpowers/plans/2026-11-04-product-picker-v2-s2-sheet-component.md`, test plan section "Slice S2 checks", Skill 161. Review sweep 2026-11-09: a double tap on Add no longer sends the plan twice, the category chips and the list stop being rebuilt on every tap, and the in-stock row works with TalkBack. The rows now name the unit (kg, pcs) next to the price, the stock and the quantity, and the search waits 150 ms after the last key.

**Update 2026-11-11 (product picker v2, slice S3: New Order uses the sheet):** the combo and the plus button in New Order are replaced by one "Add products" button that opens the searchable sheet (quantity stepper per row, one "Add to order"). Products with a batch-id mint outstanding, a queued restock or a queued or parked edit are hidden, out-of-stock ones are shown disabled, and the sheet re-reads when any of those change (new `StockBatchStore.mintRevision`). At the Add tap the order is changed by `qml/helper/NewOrderPicker.js` (`applyPlan`): it re-reads each product, never adds more than is left, refuses a product that is gone or has no selling price, never removes or reprices a line, and a short toast says what was not added (the first product and why, plus a count). Before "Add to order" turns on, a dry run of the order's completion (`opsCheck`, the real `CompletionPlan`) refuses an order that would not fit in one atomic operation, with the planner's own words. Plan `docs/superpowers/plans/2026-11-11-product-picker-v2-s3-new-order.md`, Skill 162, device checks 54 to 66 in the test plan, open items 22 to 25 in `docs/superpowers/KNOWN-ISSUES.md`. Nothing was built or run on a device.

**Update 2026-11-12 (product picker v2, slice S4: Edit Order uses the sheet):** the combo and the plus button in Edit Order are replaced by the same "Add products" button and sheet as New Order, with the same hide rules (mint outstanding, queued restock, queued or parked edit) and the same plan-then-apply flow. What differs is decided in `qml/helper/EditOrderPicker.js`: a pending or processing order offers on-hand minus what it holds; a COMPLETED order offers on-hand plus the units it held at completion minus what it holds now (its units are already out of stock); a line of a completed order that was removed and picked again returns at its BOOKED tax, anything new at the current tax; and the size dry run applies to pending and processing orders only, because a completed order's edit goes through the legacy adjust chain, which has no cap. The plan is applied to the order's rows in place (quantity of an existing row, or a new row), so an existing row's price, discount and tax are never touched. `NewOrderPicker.applyPlan` gained one optional hook (`availableOf`); New Order behaves as before. Plan `docs/superpowers/plans/2026-11-12-product-picker-v2-s4-edit-order.md`, Skill 167, device checks 67 to 96 in the test plan, open items 28 to 39 in `docs/superpowers/KNOWN-ISSUES.md`. Review sweeps of PR #196 (2026-11-12 and 2026-11-13) fixed a numeric-id matcher drift, fractional quantities, junk rows, a NaN-quantity row, and removed two pass-through wrappers.
**Update 2026-11-15 (product picker v2, slice S5a: no-price rows and an emulator E2E):** a product with no valid selling price now shows in the product sheet disabled, with the words "No selling price" and a "No price" pill, instead of looking addable and being refused after Add (a product already on the order can still be raised; a price of 0 is allowed). A new CI-only end-to-end test builds orders with the picker code and completes them on the real server. The rest of the polish (touch targets, stock formula, accessibility, performance) follows in S5b to S5e.

**Update 2026-11-16 (product picker v2, slice S5b: one stock rule):** the product sheet, the `+` on a cart row and the stock check on Save now use the same limit: the whole units on hand (2.5 in stock means 2), plus, on a completed order, the units it already took out of stock. Save checks all lines of one product together. A product that left the catalog can no longer be raised with `+`. An old order that never stored a lines list now opens with no lines instead of two invented ones, and saving it keeps its total and item count. A completed order can always be saved unchanged, also when it holds two lines of one product or a quantity such as 2.5, whatever is on hand (PR #202 review). Design and open questions: `docs/superpowers/plans/2026-11-16-product-picker-v2-s5b-one-stock-rule.md`; device steps 104 to 114 in the picker test plan.

**Update 2026-11-12 (PR #196 sweep):** a deep review of S4 fixed five robustness gaps in the Edit Order picker, no new feature. Ids are now matched the same way everywhere (an old order line with a numeric id keeps its booked tax and its freed stock), a bump keeps a fractional quantity a line already holds and the stock limit is always whole units, a junk row can no longer make the plan throw, and the sheet no longer remembers the previous order after the dialog closes. Details: `docs/superpowers/KNOWN-ISSUES.md` items 36 and 37, `SKILLS.md` Skill 167 rules 12-14.

**Update 2026-11-13 (P1 S2e-1: reasons and cost value for sensitive stock events, server contract only):** recording a **loss, theft, destroyed, written-off or gift** stock movement now requires a reason of at least 3 visible characters (spaces, control characters and invisible characters such as zero-width or Unicode tag characters do not count; free sample, adjustment, sales and receipts keep it optional), enforced by the server on both stock endpoints and mirrored in `qml/helper/StockMovements.js` (`reasonRequired`, `reasonProblem`) so a picker can stop the person before anything is queued. The server also stamps the cost value of those six non-supply outward events itself (quantity x the product's cost price, to the paisa, at the moment of the event); a value sent by the client is ignored. No screen sends these kinds yet (the pickers are S2e-2), so nothing changes in the app today. Review sweeps of PR #204 closed two holes in the reason rule (zero-width text, then control and tag characters) and recorded the open decisions in KNOWN-ISSUES S2e-1 items 17-19. Design `docs/superpowers/specs/2026-11-13-p1-s2e1-reason-policy-and-cost-design.md`, test plan `docs/superpowers/test-plans/2026-11-13-p1-s2e1-reason-policy-and-cost-test-plan.md`, Skill 173.

**Update 2026-11-20 (P1 S4b-2: the stock register is now visible on the phone):** owners, admins and managers get a **Stock register** row in Profile. It opens a full-screen page with period chips (this/last month, quarter, financial year, or a custom range typed as `YYYY-MM-DD`), all in IST. Nothing is read until you tap **Load register**; a chip tap shows the answer already in memory for that period, or nothing. Each product shows Opening, In, Out and Closing; tap a product for its per-kind lines. Products with no stock history are hidden with a count and a **Show all products** switch. A "Check these numbers" card appears when the ledger and the stock count disagree or rows could not be read. Closing the page keeps the answer; changing workspace or role clears it. Staff and viewers do not see the row. Code: `qml/helper/StockRegisterPage.js` (all decisions, pure), `qml/pages/StockRegisterPage.qml` and `qml/components/StockRegisterRow.qml` (painting), Main overlay. Not here yet: emulator end-to-end case, date picker, share/print/export (KNOWN-ISSUES, P1 S4b-2). Test plan `docs/superpowers/test-plans/2026-11-20-p1-s4b2-register-page-test-plan.md`. Review sweep (2026-11-21): the page clock is refreshed when the overlay opens, a forced sign-out closes the overlay, quantities shrink instead of being cut off, and a read time past the Date range shows no line (Skill 181 rules 9 to 12).

**Update 2026-11-18 (P1 S2d-2: imported-order sales count as `sale` in the stock register):** completing an imported order used to leave a stock correction (`adjustment`) in the ledger, so the register understated supplies. The stock deduction for it (which is cut to what exists when stock is short) now tells the server it is a sale (`kindHint`), and the server writes a `sale` row of the quantity that actually left. Only the kinds that need no reason and no cost value can be named this way, so a hint can never record a loss or a gift without a reason. It needs the functions deployed; until then the row stays `adjustment` and nothing breaks. Orders completed before the deploy keep their old rows (the ledger is never edited). Questions for the accountant that decide the printed register and the loss/gift screens are in `docs/superpowers/CA-QUESTIONS.md`. Design `docs/superpowers/specs/2026-11-18-p1-s2d2-derived-kind-hint-design.md`, test plan `docs/superpowers/test-plans/2026-11-18-p1-s2d2-derived-kind-hint-test-plan.md`, Skill 177.

**Update 2026-11-12 (P1 S4b-1: stock register client engine, dormant):** the phone side of the stock register is built but not yet visible. `qml/helper/StockRegisterModel.js` holds every decision as pure functions: Indian periods in fixed IST (this/last month, quarter, financial year, or a custom range of days), the epoch-ms request body, wording per error, a check that the server echoed the requested window, and flat display rows (Indian digit grouping, quiet rows hidden with a count, a warning flag for skipped rows and mismatches). `qml/model/StockRegisterService.qml` sends one request at a time, answers its callback exactly once, never refreshes on its own (one request reads the whole ledger, billed per row), and drops an answer if the workspace or role changed meanwhile. Nothing calls it until the page (S4b-2). Design `docs/superpowers/specs/2026-11-12-p1-s4b-register-client-design.md`, test plan `docs/superpowers/test-plans/2026-11-12-p1-s4b1-register-client-engine-test-plan.md`, Skill 172.

**Update 2026-11-11 (P1 S4a follow-ups, slice 4):** `computeStockRegister` now asks Firestore for the ledger row COUNT before it streams. A ledger over the 250 000-row cap answers 413 `ledger-too-large` without reading a single row (before, it read all 250 000 first, and every retry repeated that). A count that fails or answers something that is not a number is ignored and the stream runs as before, with its own cap as the backstop. 12 new tests (8 handler, 1 guard, harness `count()`), 6 hand mutants killed. KNOWN-ISSUES P1 S4a item 14 closed.

**Update 2026-11-12 (PR #195 review sweep):** the `count()` pre-check is cut off after 15 s (a hung count falls through to the stream instead of ending in a platform 504), and a failed count logs one structured warning. `uploadProductPhoto` now guards its three reads before the Storage write (a transient Firestore error answers a JSON 500 `write-failed` instead of an unhandled rejection). A product name capped at 200 characters never splits an emoji. Functions suite 1586/1586; the 22 rules cases still only run in CI.

**Update 2026-11-11 (P1 S4a follow-ups, slice 3):** `stock_movements` read in `firestore.rules` is now `isLedgerReader` (active owner, admin or manager), the same roles as `computeStockRegister`; staff can no longer read the raw ledger over Firestore. The app never reads that collection. The rules deploy rides the merge deploy step. `stock_batches` (cost prices) is still `isMember`: KNOWN-ISSUES item 19.

**Update 2026-11-11 (P1 S4a follow-ups, slice 2):** every `stock_movements` row now carries a `productName` snapshot (`movementLogic.nameFor`, the four writers), and the stock register names a deleted product from its latest row instead of returning `null`. Rows written before this have no name. Skill 163 rule 15.

**Update 2026-11-11 (P1 S4a follow-ups, slice 1):** the ten older handlers now resolve the caller through `deriveContextSafe`: a transient Firestore error while reading the membership answers a JSON 500 with the handler's own code (`write-unavailable`, `lock-failed`, `release-failed`, `auth-failed`, `compute-failed`, `write-failed`) instead of an unhandled rejection. Never `write-rejected`, so the client retries and never parks a write on it. Skill 165, test plan `2026-11-11-p1-s4a-followups-test-plan.md`.

**Update 2026-11-11 (P1 S4a: the stock register read model, server only):** until now the `stock_movements` ledger was written on every stock change and read by nothing. `computeStockRegister` (POST, owner/admin/manager) streams the whole ledger once and returns, per product and for a period `[from, to)`, the opening balance, quantity IN and OUT per movement kind (all ten kinds) and the closing balance, plus a `reconciles` cross-check against the inventory stock. Balances come from the ledger rows only (`functions/lib/stockRegisterMath.js`, pure); rows it cannot read are skipped and counted, never folded in; a ledger past 250 000 rows answers 413. Nothing in the app calls it yet: the Stock Register page is slice S4b, the CA's printed column layout is S4c. 29 + 17 + 8 tests, a 300-ledger monkey run against a brute-force oracle and 25 hand mutants. Functions change, so merging asks for the deploy approval. Design `docs/superpowers/specs/2026-11-11-p1-s4a-stock-register-design.md` (SR-D1..SR-D13, vetoable), test plan `docs/superpowers/test-plans/2026-11-11-p1-s4a-stock-register-test-plan.md` (on-device steps are `curl` checks), Skill 163, limits in KNOWN-ISSUES "P1 S4a stock register". Next: S4b (page), S2d-2 (kind hint for imported orders), S2e (pickers, wait for the CA), S3 only if per-batch traceability is asked for. Review sweep of the PR (same day): period bounds that are not real calendar instants (`2026-02-30`) are refused instead of rolled over, the scan has a 100 s budget and answers a JSON 504 `ledger-scan-timeout` instead of a platform kill, and `scopedDb` (all handlers) no longer treats `constructor` / `toString` as an env name.

## Qt Skills Cheat Sheet

This repository now includes local Copilot agents mapped from the Qt skills repo:

- `.github/agents/qt-qml.agent.md`
- `.github/agents/qt-qml-review.agent.md`
- `.github/agents/qt-qml-docs.agent.md`
- `.github/agents/qt-cpp-review.agent.md`

Use these ready-to-paste prompts in chat.

### QML implementation prompts

```text
Use @qt-qml to update qml/pages/OrdersPage.qml and add a compact-friendly filter row for Pending/Approved/Completed orders. Keep existing project conventions.
```

```text
Use @qt-qml to implement a reusable low-stock warning banner in qml/helper and integrate it in qml/pages/InventoryPage.qml.
```

### Store + DataModel prompts

```text
Use @qt-qml to add delete-order flow across qml/logic/Logic.qml, qml/model/DataModel.qml, and qml/model/OrdersStore.qml, then wire the action in qml/pages/OrdersPage.qml.
```

```text
Use @qt-qml to add supplier support with a new store and DataModel wiring, following the existing singleton + logic-signal pattern.
```

### Review prompts

```text
Use @qt-qml-review to review all changed QML files in this branch and report only high-confidence findings with file and line references.
```

```text
Use @qt-cpp-review to review CMakeLists.txt and main.cpp for Qt/Felgo correctness and integration risks.
```

### Documentation prompts

```text
Use @qt-qml-docs to generate Markdown docs for qml/pages/OrdersPage.qml and qml/pages/NewOrderDialog.qml.
```

```text
Use @qt-qml-docs to document all components listed in qml/pages/DOCS_CHECKLIST.md and update completion checkboxes.
```

---

## Changed-Files Review Template

Use this helper to auto-generate a review prompt based on currently changed QML files:

```powershell
powershell -ExecutionPolicy Bypass -File .vscode/process/review-changed-qml.ps1
```

Outputs:

- Changed QML file list (staged + unstaged)
- A ready-to-paste `@qt-qml-review` prompt

Optional flags:

```powershell
powershell -ExecutionPolicy Bypass -File .vscode/process/review-changed-qml.ps1 -StagedOnly
powershell -ExecutionPolicy Bypass -File .vscode/process/review-changed-qml.ps1 -UnstagedOnly
```

---

## QML Pages Docs Checklist

Documentation checklist for all page/dialog components is tracked in:

- `qml/pages/DOCS_CHECKLIST.md`

Use it during feature completion to keep docs coverage consistent.

---

## Deploy on merge (Firebase functions + Firestore rules + indexes)

After a PR is merged, `checks.yml` can deploy `functions`, `firestore:rules` and `firestore:indexes` to Firebase after **one tap of approval** (GitHub Environment `firebase-deploy`, reviewer = Taher). Jobs: `Deploy Check` (did a deployable file change since the last deployed commit, git tag `deployed-main`?), `Deploy` (needs all four test jobs green, `main` only; first verifies the Environment really has a required reviewer and refuses otherwise, refuses a commit older than the last deployed one, `npm ci --ignore-scripts`, keyless GCP login), `Record Deployed Commit` (the only job with write access; moves the tag forward only). Docs/QML-only merges never prompt. `storage.rules`, hosting, and the `test`/`dev1` databases stay manual; there is no `--force`, so deleting a function must be done by hand. Manual re-run: Actions -> Checks -> Run workflow on `main`. The functions runtime is pinned in three places that must agree (`firebase.json` runtime, `functions/package.json` engines.node, every `node-version` in `checks.yml`; now Node 24, guarded by `.github/scripts/__tests__/runtimeVersion.test.js`); Google decommissioned Node 20 on 2026-10-30 and deploys fail on a decommissioned runtime. The first live deploy also needed `iam.serviceAccountUser` on the App Engine default SA and `roles/firebase.viewer` (details in the design doc). Rollback = merge a revert PR. **One-time GitHub + GCP setup is Taher's and ORDER MATTERS: create the Environment with a reviewer FIRST, GCP login LAST** (a missing Environment is auto-created with no reviewers; commands, the WIF condition and the unverified-assumption list in `docs/superpowers/specs/2026-10-28-ci-deploy-on-merge-design.md`); until it is done the first deploy fails and deploys nothing. Test plan: `docs/superpowers/test-plans/2026-10-28-ci-deploy-on-merge-test-plan.md`.

## Environments (dev / test / prd)

The app selects its Firestore database at **build time** from `PRODUCT_STAGE` in
`CMakeLists.txt`:

| PRODUCT_STAGE | env  | Firestore database |
|---------------|------|--------------------|
| `dev`         | dev  | `dev`              |
| `test`        | test | `test`             |
| `publish`     | prd  | `(default)`        |

Unknown/unset stage falls back to **prd** (`(default)`), so a misconfigured
release never points at an empty dev database. The resolution chain is
`PRODUCT_STAGE` → `PRODUCT_STAGE_DEF` (CMake compile def) → `APP_STAGE` (QML
context property, set in `main.cpp`) → `EnvConfig.js` → `FirebaseService.databaseId`.
On non-production builds a `DEV`/`TEST` badge shows in Profile settings.

### One-time backend setup (per non-default database)

> **Requires the Blaze (pay-as-you-go) billing plan.** The free Spark plan allows
> only the single `(default)` database; creating named databases returns HTTP 403
> "This API method requires billing to be enabled". Until Blaze is on, build with
> `PRODUCT_STAGE "publish"` (uses `(default)`).
>
> **Region: `asia-south1` (Mumbai), consistently across the whole project.**
> Confirmed via `gcloud firestore databases list --project=inventorymanager-48392`
> that `(default)` is genuinely in `asia-south1` — not `asia-southeast1` as an
> earlier version of this doc and `AGENTS.md` assumed. Cloud Functions
> (`recordMutation`, `provisionMember`, `computeAnalysis`,
> `recordMutationsBatch`; `runCutover` was deleted in P1 S2b) are not yet deployed and have been reconfigured to
> also target `asia-south1`, so DB, Functions, and every named environment
> database live in the same region — data never leaves India, and no
> cross-region latency between Functions and
> Firestore. (A non-default database's region does *not* have to match
> `(default)`'s per Firestore's own rules — we're choosing to match here for
> residency/latency consistency, not because it's required.)
>
> Note: `android/google-services.json`'s `firebase_url` field
> (`...asia-southeast1.firebasedatabase.app`) is the **Realtime Database**
> URL, an unrelated Firebase product this app doesn't use. It was the likely
> source of the earlier asia-southeast1 confusion — ignore it when reasoning
> about Firestore's region.
>
> **Database ids are 4–63 chars** (`[a-z0-9-]`), so `dev` (3 chars) is rejected —
> we use `dev1`. `test` is fine. The `PRODUCT_STAGE`→env→databaseId mapping in
> `qml/helper/EnvConfig.js` (and its mirror in `functions/index.js`) already maps
> the `dev` env to database id `dev1` — if you change the id again, update both.

```bash
firebase firestore:databases:create test --location=asia-south1
firebase firestore:databases:create dev1 --location=asia-south1   # 'dev' is too short
```

Then apply the same security rules (`FIRESTORE_RULES.md`) to each database
(Firebase console → Firestore → select database → Rules, or
`firebase deploy --only firestore:rules` targeting each database).

Auth users, Storage, and Cloud Functions are **shared** across environments —
only the Firestore database differs. `test`/`dev1` start empty (MVP fresh-data).
Since Storage itself has no per-environment split the way Firestore does, product photos rely on
an `{env}` path prefix (`prd`/`test`/`dev1`, via `EnvConfig.storagePrefixForEnv` — see "Firebase
Configuration" above) to keep the three environments' objects from colliding in the one shared
bucket; this is the reason that prefix exists, not an arbitrary choice.

All Cloud Functions (`recordMutation`, `provisionMember`, `computeAnalysis`,
`recordMutationsBatch`; `runCutover` deleted in P1 S2b) resolve their Firestore database **per request** from a client-declared
`env` field (`scopedDb(env)` in `functions/index.js`), mirroring this exact resolution chain — see
`SKILLS.md` Skill 33. This closes a real, confirmed gap: before this fix, every Cloud Function
always read/wrote the `(default)` (prd) database regardless of which env the calling client was
built for.

---

## Scaling: pagination & server-side analytics

Two problems, fixed separately (full design: `docs/superpowers/specs/
2026-07-06-scale-reads-writes-analytics-design.md`):

- **Reads** — every growing collection (`inventory`, `orders`, `staff`, `suppliers`,
  `transactions`, `stock_batches`) now pages in bounded chunks via `FirebaseService.query()`
  (Firestore's `:runQuery`, cursor-based) instead of one unbounded `get()`, which silently
  truncated once a collection crossed Firestore's internal response-size threshold. All six
  currently auto-page to exhaustion (full local data, same app behavior — several of them are read
  by correctness-critical logic today, like FIFO stock consumption and Dashboard KPIs, that assumes
  the complete set; see the spec §3.1 for why a "recent window" isn't safe for those yet). See
  `SKILLS.md` Skill 32.
- **Writes** — `OrdersStore`, `StaffStore.addStaff`, and `ActivityLog` used to rebuild their entire
  collection into one bulk Firestore commit on every single-record mutation, which hard-fails past
  Firestore's 500-write-per-commit cap. Fixed to single-doc writes. See `SKILLS.md` Skill 12.
  **Superseded 2026-07-11**: every store's mutations (`Inventory`/`StockBatch`/`Orders`/`Staff`/
  `Supplier`) now route through the compliance gateway (`Gateway.recordMutation`/`recordMutations`
  — see AGENTS.md §8, `SKILLS.md` Skill 35) instead of calling `FirebaseService` directly.
  `approveAllPending`'s bulk update specifically now uses `Gateway.recordMutations` (one atomic
  transaction, capped at 150 items since P1 S1b) — the old `FirebaseService.putMany()` call there is gone.
  Functionally live as of 2026-07-29 (the only mode; `direct` was deleted in P1 S2a-2), and this is the current code
  path, not the one described just above. As of the async-write-sequencing design (below),
  `InventoryStore.deductStock`/`StockBatchStore`'s FIFO functions route through
  `Gateway.recordDelta` instead — an atomic server-side delta, not a client-computed absolute value
  — for the same reason `approveAllPending` needed a batch endpoint: naive per-write races.
- **Analytics** — a new `computeAnalysis` Cloud Function runs Revenue/Profit/Sold/Purchased
  aggregation server-side (ported `RealisedMath`/`BreakdownMath`, parity-tested against the QML
  originals via shared fixtures), so this no longer needs the full transaction ledger resident on
  the phone. `AnalysisService.qml` is the client for it. **Not yet wired into `SalesPage.qml`** —
  that page currently calls the local `InventoryStore.realisedProfitByDimension`/etc. adapters
  synchronously at 15+ call sites, and `AnalysisService.compute` is necessarily async, so the
  cutover is a real rewrite of that page's data flow, deferred as its own future project (spec §9.1).
  See `SKILLS.md` Skill 34.

---

## Concurrency & Conflict Resolution

Full design: `docs/superpowers/specs/2026-07-29-async-write-sequencing-design.md`. Four pieces,
addressing three separate bugs found while investigating one reported symptom (an order silently
reverting from "completed" to "pending"):

- **Queue order per record** (2026-12-29) — a later write never passes an earlier one of the same record (parked, backing off or in flight), merges happen only into the record's last queued item, and a delete is never merged. An edit is never merged into a write that may already have reached the server.
- **Client single-flight-per-record** (`OutboxStore`/`Gateway.qml`) — a device's own outbox no
  longer fires overlapping writes at itself for the same record; a second write arriving while the
  first is still in flight coalesces into a held follow-up instead of racing it.
- **Pessimistic record locking** (`locks/` collection, `Gateway.acquireLock`/`releaseLock` Cloud
  Functions, `LockManager.qml`) — proactive cross-device conflict avoidance: opening an editable
  dialog (product, staff, order) acquires a lock first, so a second device finds out immediately
  rather than doing real edit work only to be rejected at save time. TTL + client renewal, no
  cleanup job — an abandoned session just expires. Lock requests have a 15 s timeout and the QTBUG-49896
  status snapshot; a renewal that gets no answer keeps the lock, and bulk Approve stops asking after 3
  consecutive no-answers (PR #174 sweep, design D16).
- **Server-side compare-and-swap** (`applyMutation` in `gatewayLogic.js`) — a backstop, not the
  primary mechanism now that locking exists: rejects a mutation whose `before` doesn't match the
  record's actual current state, instead of blindly overwriting.
- **Atomic server-side deltas** (`applyDelta`, `Gateway.recordDelta`) — quantity fields
  (`inventory.stock`, `stock_batch.qtyRemaining`/`qtyReceived`) are adjusted by a server-computed
  delta inside the Firestore transaction, not a client-computed absolute value — two legitimate
  concurrent stock movements on the same product both apply correctly instead of one clobbering
  the other. Supports either rejecting (`floors`) or clamping (`clamps`) at a boundary, per caller.

**Update 2026-08-08:** the 5 Important findings from the 2026-08-06 review (I1-I5) plus 2 known
gaps and 1 newly-discovered gap are now all closed too (`fix/async-write-sequencing-review-fixes`
branch, design: `docs/superpowers/specs/2026-08-08-review-round2-design.md`):
- `functions/lib/batchMutationLogic.js`'s `applyMutationsBatch` now has a CAS check, matching
  `applyMutation`'s — this is the live path for every bulk import (Supplier/Order/StockBatch/
  Inventory/Transaction), not dead code as it first appeared. Whole batch rejects on any item
  conflicting, matching the module's own all-or-nothing design. The client (`Gateway._sendBatch`)
  now handles the resulting 409 the same way `_send` already handles a single-item conflict, reusing
  the same `mutationConflicted` signal every store already listens to.
- `StockBatchStore.consumeFifo`/`topUpOldest`/`restoreFifo` are now `recordDelta`-based (full async
  rewrite, not the smaller mechanical-swap alternative — chosen to close the per-batch attribution
  race under concurrency, not just the CAS-clobber risk). Rippled into `DataModel.qml`'s three
  retry-loop call sites and forced `completeImportedOrder` off its prior synchronous
  `return {ok, understocked}` contract.
- Bulk order approval (`OrdersPage._approveAllPending`) now acquires the per-order lock before
  completing each order, same as `OrderDetailDialog`.
- `acquireLock`/`releaseLock` now validate `entity` against the known allowlist (previously any
  string was accepted).
- All 3 dialogs' (`OrderDetailDialog`, `EditProductDialog`, `StaffDetailDialog`) "try again"
  lock-denial message now actually retries the lock acquisition, instead of re-showing the same
  stale message forever.

**Update 2026-08-27:** `StockBatchStore`'s batch-id minting (`BAT-<year>-NNN`) now closes the same
class of gap Staff/Supplier/Order/Product ids already had closed — a real Firestore-transaction-backed
counter (`counters/stockBatches-<year>`, year-scoped so the existing per-year reset stays intact)
instead of a local-array max-scan, which wasn't safe under concurrent access. Design:
`docs/superpowers/specs/2026-08-27-async-stock-batch-id-minting-design.md`; lesson: SKILLS Skill 50.
- `ConfirmReturnSheet` now holds the order lock through the user's actual confirm/cancel decision,
  not just until `OrderDetailDialog` closes.
- The partial-multi-line-completion gap (one line's successful stock deduction staying applied when
  a sibling line's fails) is fixed at both sites it occurs: `_tryCompleteOrder` and
  `_tryAdjustOrder`'s exchange path.

See SKILLS Skill 36's 2026-08-08 section for the reusable lessons from this round.

_Removed 2026-10-06 (each lesson lives in SKILLS.md, original text in git history): the 2026-08-06/10/12 concurrency fix notes (post-restart sync race, dual-trigger reset: Skills 36-39), the 2026-08-29 bulk-import chunking, 2026-09-14 order-completion double-submit, 2026-08-11 ledger-sync, 2026-09-16 busy-guard retest, 2026-09-19 stuck-writes and 2026-09-25 deleted-staff notes (Skills 57, 61, 38, 66, 67, 70). Find any skill with `grep -i keyword SKILLS-INDEX.md`._

**Update 2026-07-30:** `DataModel._tryAdjustOrder` (order returns/exchanges) now gets the same
async-await treatment `_tryCompleteOrder` got — added-unit stock deductions are confirmed before
the adjustment is finalized, reported honestly via callback instead of always claiming success.
Returns and price/discount changes stay synchronous (no network dependency). Known limitation kept
from the original scoping, **narrowed as of 2026-08-06**: the FIFO batch consumption itself now
rolls back correctly on a rejected delta (see above) — what's still explicitly out of scope is the
broader order-level side effects (refund amounts, price-adjustment ledger entries) not rolling
back; full compensating-write rollback across the whole multi-step flow remains a separate
initiative (§2 of the design doc), not something either fix round attempts.

**Resolved, list corrected 2026-10-13** (each item was re-read in the code that owns it; this block still called them open):
- `StockBatchStore.consumeFifo` / `topUpOldest` / `restoreFifo` go through `Gateway.recordDelta` (the only `recordMutation` left in the store is the batch `create`). Fixed 2026-08-26.
- `recordMutationsBatch` (`functions/lib/batchMutationLogic.js`) has a CAS check: it compares every item's `before` and returns 409 with all conflicts.
- Bulk order approval locks each order (`OrdersPage._approveAllPending` calls `LockManager.acquire("order", ...)`).
- `ConfirmReturnSheet` owns the order lock until it closes (`onClosed` releases; `OrderDetailDialog` hands the lock off).
- A sibling-line stock failure no longer leaves the successful line applied: `_tryCompleteOrder` is one atomic operation (PR #90) and `_tryAdjustOrder`'s exchange path has its own compensation.

**Also found and fixed 2026-07-30 (Taher's own testing, then confirmed via
`/superpowers:systematic-debugging`):** two real bugs, more serious than either sounds in
isolation —
1. `LockManager`/`Gateway._sendDelta` treated ANY failed request (including an undeployed Cloud
   Function's 404) as if the server had made a real decision, showing a lone tester a false
   "someone else is editing this" message and silently stranding orders at "pending" forever.
   Fixed by extracting pure `_classify*Response()` functions that only treat a response as
   decisive when it's actually valid JSON matching this app's own envelope shape.
2. `OrdersStore._clone()`'s field-reconstruction whitelist didn't match `addOrder`'s create
   payload — `adjustments` got silently added, `updatedAt` got silently dropped, on the very next
   clone after any order was created. This meant Component 3's CAS check would reject a
   completely ordinary single-user edit as a false conflict on the second touch of nearly every
   order, once live — not a rare race, closer to a certainty. Fixed with a single
   `_normalizeOrder()` used by both functions; audited all 4 other stores for the same pattern
   (only Orders had it — see SKILLS Skill 36 for the full mechanism and why the other stores were
   already safe).

**Update 2026-09-16 (NewOrderDialog double-submit, C-2):** after fixing the completion instance
above, a sweep for the same bug *pattern* elsewhere in the app
(`docs/superpowers/ASYNC-REENTRANCY-BUGS.md`) found the same shape on order **creation**:
`NewOrderDialog.trySubmit()` had no `busy` guard at all and called `dlg.close()` immediately after
firing the `orderCreated` signal — no wait for `OrdersStore.nextOrderId`'s real, server-coordinated
mint to resolve. Easier to hit than the original bug: a plain fast double-tap on "Place order" (no
need to reopen anything, no slow connection required) minted two separate orders, and — with
auto-approve on — double-deducted stock too, since both duplicates got auto-completed. Unlike
completion, there's no second call path into `OrdersStore.addOrder` for a `DataModel`-layer guard to
protect (no `_approveAllPending`-equivalent for creation), so this fix is entirely UI-layer:
`if (busy) return` + `busy = true` before the emit, and a `Connections { target: logic }` block
waiting for a real `orderAdded` (success) or the newly added `orderCreationFailed` (failure) signal
before closing — mirroring `OrderDetailDialog`'s PR #70 pattern. `orderCreationFailed` is new
(`Logic.qml`): the prior failure path used the shared generic `errorOccurred` bus, which carries no
correlation to which request failed and so isn't safe to gate a dialog's own `busy` reset on. See
SKILLS Skill 65 and the tracker doc's F-2 entry.

**Update 2026-09-21 (staff delete button, plus two adjacent gaps found while tracing it):**
`StaffPage` had the identical missing-row-button gap products and orders had before
`feature/product-order-delete-ui` — every piece of plumbing (`deleteStaffClicked`, the confirm dialog,
`DataModel.onDeleteStaff`, `StaffStore.deleteStaff`) already existed, so this is the same proven fix a third
time (`DELETE-FEATURE-ROADMAP` item 2). Along the way: `StaffStore._onMutationConflicted` gained the
delete-specific toast wording products/orders already have (deliberately deferred earlier since it was
unreachable without this button); a guard now blocks deleting your own staff record (dormant until login
provisioning ships — `Gateway.provisioningAvailable` is still `false` — but a self-lockout otherwise becomes
possible the day it does); and `functions/index.js`'s `recordMutation` now checks role for staff/delete
specifically, since the client-side check alone was not a trust boundary. That last fix is narrow on purpose —
every other entity/action still has no server-side role check, tracked as its own `KNOWN-ISSUES.md` entry
rather than fixed piecemeal here. See SKILLS Skill 68 and
`docs/superpowers/specs/2026-09-21-staff-delete-ui-design.md`.

**Update 2026-09-26 (Sales Analysis stops mislabeling a deleted product's history):** Purchased, Sold, Revenue
and Profit's Realised sub-mode used to dump a deleted product's historical rows into "(uncategorised)" and a raw
product id instead of its real category/name (`DELETE-FEATURE-ROADMAP` item 3, first documented 2026-09-02).
Traced to two different-sized bugs: `productName` was already stamped on every `TransactionStore` entry at
creation time, so the by-name half was a small read-side fix; `category` was genuinely never stamped anywhere,
so that half got the write-path change originally scoped — `recordPurchase`/`recordCreated`/`recordSaleFromOrder`
now stamp it, and `recordReturn`/`recordPriceAdjust` reuse the *original sale's* stamped category, since the
product a return references may already be deleted by return time. Read side (`BreakdownMath.js`/
`RealisedMath.js`) prefers the stamp only once the live product is confirmed gone — a still-existing,
recategorized product's history keeps showing its current category, unchanged. Applied identically to the
server-side parity port (`functions/lib/`), which had the same bug and is a live Cloud Function
(`computeAnalysis`) reading the same Firestore collections. A real precedence bug in the first pass of this fix
was caught by the Node test suite actually failing, not by tracing — see SKILLS Skill 72. Design:
`docs/superpowers/specs/2026-09-26-sales-analysis-deleted-product-labels-design.md`; test plan:
`docs/superpowers/test-plans/2026-09-26-sales-analysis-deleted-product-labels-test-plan.md`.

**Update 2026-09-29 (stuck state survives a relaunch, part B slice S2a):** the stuck-write state was in memory only, so closing the app hid the header line and the dialog rows, and because the outbox keeps its 10-minute backoff the alarm could stay dark for 40+ minutes. `Gateway` now saves each write's failure count, stuck flag and rejected label on its queued outbox item, restores them at launch (`Gateway.resumeStuck`, header line back before any retry, no toast), and re-checks stuck writes once at launch instead of waiting out the backoff. Park / Discard are still to come (S2b, S3). See SKILLS Skill 88 and `docs/superpowers/test-plans/2026-09-29-stuck-state-persist-s2a-test-plan.md`.

**Update 2026-09-28 (server write-error classification, roadmap item 1 part C):** every failed Firestore write is
now classified by `functions/lib/writeError.js` (`classifyWriteError`) into `write-rejected` (invalid-argument,
not-found, already-exists, permission-denied, failed-precondition: retrying can never succeed), `write-unavailable`
(deadline-exceeded, resource-exhausted, aborted, internal, unavailable) or `write-failed` (anything else). The HTTP
status stays 500 on purpose: the delta and operation senders drop a write on any 4xx (SKILLS Skill 84). `Gateway`
reads `body.error` only to label: `StuckWrites` tracks the server's latest answer per write, `Gateway.stuckTerminalCount`
feeds `syncStuckTerminalCount` in `Main.qml`, and `GlassHeader` shows "N change(s) rejected by the server. Still
retrying." Retry, backoff and dropping are unchanged. Test plan:
`docs/superpowers/test-plans/2026-09-28-gateway-write-error-classification-test-plan.md`.

**Update 2026-10-13 (cause of a failed order completion):** the stuck-writes sheet now shows WHY a write is stuck
(`FailureCause.forWriteError`, from the latest `{code, status}` that `StuckWrites` keeps and `OutboxStore` persists), and a
completion that was shown as done while offline but later fails for good raises one toast naming the customer and the cause
(`Logic.orderCompletionReverted`). Completion rows are labelled by customer, not by a stock batch id. Client-only: no server
change, no deploy. Design: `docs/superpowers/specs/2026-10-13-completion-error-cause-design.md`; test plan:
`docs/superpowers/test-plans/2026-10-13-completion-error-cause-test-plan.md`.

**Update 2026-10-26 (pending batch-id mints are tenant-scoped):** the durable queue of failed batch-id mints survived
sign-out but did not know its tenant, so a retry after another account signed in could write a batch into the wrong
tenant and hide the wrong product from order pickers. Items now carry their tenant (`qml/helper/PendingMints.js`),
only that tenant retries or sees them, and a result that arrives under another tenant is dropped (the success path of `addBatch` too). The retry waits until the tenant's batch ledger is loaded, and items the loader cannot replay are quarantined, not destroyed. Client-only. Design:
`docs/superpowers/specs/2026-10-26-pending-mints-tenant-scope-design.md`; test plan:
`docs/superpowers/test-plans/2026-10-26-pending-mints-tenant-scope-test-plan.md`.

**Update 2026-10-27 (review of #167):** the sheet title now follows the live count (it said "with unsynced work" after the queue drained); a Node wiring test pins that every sign-out path goes through `askLeave` and that `signOut(` has exactly two callers (Skill 138). Merge `fix/2026-10-26-pending-mints-tenant-scope` before relying on "nothing replays under the next account".

**Update 2026-10-26 (sign-out guard, S0):** signing out or leaving a workspace used to drop every queued write and photo
upload with no word (`Main.qml onSignedOut` clears `Gateway` and `PhotoQueue`). `Main.qml askLeave()` now shows
`SignOutSheet` when anything is queued: the rows (labels from `DescribeItem`, state Waiting / Sending / Needs attention),
what is lost, **Stay signed in** as the primary button and a red **Sign out and discard**; with nothing queued the plain
confirm is unchanged. Warn-and-allow, not block (Taher, Q-A6). Client-only, no deploy. Design:
`docs/superpowers/specs/2026-10-26-signout-guard-design.md`; test plan:
`docs/superpowers/test-plans/2026-10-26-signout-guard-test-plan.md`. The footer of every two-button `BottomSheet` keeps the primary button at least as wide as its own label (`qml/helper/SheetFooter.js`): `PrimaryButton` reports no label width, so a long secondary label used to squeeze "Stay signed in" to "S...".

**Update 2026-09-29 (stuck-writes dialog + Retry now, part B slice S1):** the `GlassHeader` stuck caption is now
underlined and tappable while online. It opens `StuckWritesSheet` (`qml/pages/`), one row per stuck write
(`Gateway.stuckRows()`, labels from `qml/helper/DescribeItem.js`) with a "Retry now" button. `Gateway.retryStuck`
calls `OutboxStore.retryNow` (attempts reset to 0, due immediately) and drains; the write stays flagged stuck until it
actually leaves the outbox, so a retry the server rejects again keeps the header line up and never re-toasts. No
parking, persistence or Discard yet (slices S2/S3). Design:
`docs/superpowers/specs/2026-09-29-stuck-writes-dialog-retry-now-design.md`; test plan:
`docs/superpowers/test-plans/2026-09-29-stuck-writes-dialog-retry-now-test-plan.md`.

**Update 2026-09-21 (C-3 phase 2, pure helpers):** added `qml/helper/SendPolicy.js` (10s foreground / 30s
background timeout starting values, not measured, and +-20% retry jitter), `OperationKeys.js`
(deterministic operation key and ids) and `CompletionPlan.js` (the pure planner that turns an order
completion into the write list), and taught `StuckWrites` that a timeout counts while the device is
online. Nothing calls them yet; `Gateway` and `DataModel` are wired once `recordOperation` (PR #78) is
deployed. 47 new headless tests. Plan: `docs/superpowers/plans/2026-09-20-atomic-operation-outbox.md`.

**Update 2026-09-25 (C-3 phase 3 PR 1, transport, PR #83):** `OutboxStore.enqueueOperation` + per-key
`dueItems()` ordering/jitter, and `Gateway.recordOperation` (await mode, `operationApplied`/
`operationRejected` signals, a settled-flag `Timer` per sender for the send timeout — not the phase 2 plan's
original shared-`_xhrPost` design, which was rejected as too risky against the real, more elaborate
`_send`/`_sendBatch`/`_sendDelta`). 32 new tests, verified in real CI. **Still nothing calls `recordOperation`
from `DataModel`** — see the next entry and `CHECKPOINT.md`.

**Update 2026-09-26 (C-3 phase 3 Task 9, store hooks):** added the local-only hooks each store needs so a
future atomic completion can plan against current state and later reconcile a server result, without any of
them sending anything themselves: `InventoryStore.applyRemoteStock`, `StockBatchStore.applyRemoteQty` /
`addLocalBatch` / `removeLocalBatch`, `OrdersStore.buildOrderUpdate` (the pure half of `updateOrder`, plus a
new `completionEpoch` order field) / `applyRemoteOrder`, `TransactionStore.buildSaleDocs` (the pure half of
`recordSaleFromOrder`, with a deterministic-id mode) / `addLocalEntries` / `removeLocalEntries`. 56 new tests.
Found and fixed one real bug while extracting these: `OrdersStore._normalizeOrder` silently drops any field
not in its literal, which would have quietly discarded `completionEpoch` on every order edit after the one
that set it (SKILLS Skill 71).

**Update 2026-09-26 (C-3 phase 3 Task 10, `DataModel._tryCompleteOrder` rewrite), after a design check-in
with Taher:** `_tryCompleteOrder` now sends one atomic `completeOrder` operation instead of the old per-line
FIFO-consume + deduct-stock chain (and its compensation logic — nothing left to compensate once the server
transaction is atomic). Keeps its signature, guard, and `stockErrorMsg`/`out of stock` behaviour. `maxReplans`
stays 3; a completion queued offline (or whose await window elapses) still shows as `completed` immediately,
per Taher's call in the check-in. One addition beyond the original plan draft, also from that check-in:
reopening an order while its completion is still open is now handled — `_reverseCompletedOrder` clears the
open-completion bookkeeping so a deferred server answer for a superseded completion can't re-apply the
original sale onto the reopened order. 20 test functions (`tests/tst_DataModel_completeOrderAtomic.qml`, counted with grep; the last 3 added in the 2026-10-13 sweep pin the Discard-of-a-parked-completion fix, Skill 115); the
existing `tst_DataModel_completeOrderReentrancy.qml` needed its "still in flight" test setup changed (not
just re-verified) since the new code resolves synchronously in cases where the old per-XHR chain used to hang
forever in this harness — see that file's header and SKILLS Skill 114. Written and pushed; CI result not yet
seen by this session (see `CHECKPOINT.md`).

---

**Update 2026-09-30 (rejected writes are parked, part B slice S2b):** a write the server has rejected (`write-rejected`) and that is already stuck no longer retries on its own: it is paused, the header says "N change(s) rejected by the server. Tap to retry.", and the dialog row has a Retry button. A rejected retry parks it again after one attempt; other stuck writes (outages) keep retrying. Later writes for the same record wait behind a parked one. Discard comes next (S3). See SKILLS Skill 89 and `docs/superpowers/test-plans/2026-09-30-s2b-park-terminal-writes-test-plan.md`.

**Update 2026-10-01 (rejected writes can be discarded, part B slice S3):** a parked write (the server rejected it) now has a Discard button in the "Changes not syncing" sheet, shown only for rejected rows and enabled only while online. A confirm explains that the change and any later edits to the same record are removed for good; then the app reloads the affected lists from the server so they match it again. Anything waiting on that write is told it was discarded. Known gaps: the name cache of a discarded staff removal refreshes on relaunch; queued photos of a discarded product create fail (roadmap item 4); there is still no verified way to force a real rejection on a device. Design: `docs/superpowers/specs/2026-09-30-s3-discard-resync-design.md`; test plan: `docs/superpowers/test-plans/2026-10-01-s3-discard-parked-writes-test-plan.md`.

**Update 2026-10-01 (final sweep of PR #110, Discard):** review found no functional bug in the discard path; fixes were copy only (the sheet row and the header line now say "Retry or Discard") plus one internal refactor. The device test plan now starts with a prerequisites section (environment, data, how to make a write get stuck, wait times) and the way to force a real server rejection (oversize Description) is now confirmed on device. See SKILLS Skill 91 and `docs/superpowers/test-plans/2026-10-01-s3-discard-parked-writes-test-plan.md`.


**Update 2026-10-05 (unsynced product edits, PR #121 follow-up):** when you edit a product, its history rows ("Selling: 25 to 30", stock adjustments) and the "Product updated" activity entry now appear only after the server has accepted the edit; if the server rejects the edit they never appear. While a product has an edit that has not synced yet, an order containing it cannot be completed ("This product has a change that hasn't synced yet. Wait for it to sync first").  Test plan: `docs/superpowers/test-plans/2026-10-05-unsynced-edit-ledger-test-plan.md`.

**Update 2026-10-05 (PR #122):** a product edit that has not synced now stays visible after you close and reopen the app, the product card shows a "Not synced" (or "Rejected", if the server refused it and it needs Retry or Discard) badge, and the edit dialog says so. A product bigger than 1 MiB (in practice a very long description) is refused on the spot with a message instead of being queued and retried. Still to do: the same history-row rule for the other kinds (restock, photo, sale, return, price adjustment), which is planned together with the atomic-operation work.

**Update 2026-11-21 (NO1, a new order as one operation, server only):** the server now accepts a `createOrder` operation: the order id is minted inside the transaction from `counters/orders` (`ORD-` + 3-digit pad, the same counter doc the app and the import mint from) and the order doc is created in the same transaction, so a refused request burns no number and a retry is a replay. The server accepts exactly one shape (a number plus ONE order whose id is that number), so nothing else can ride along. The app does not send it yet, so nothing visible changes; a guard test fails the day any QML mentions it. Decided: a new order will need a connection (it is refused offline with a clear text); a restock and an order completion keep queueing offline as today. Later slices (NO2 client planner, NO3 wire the New Order flow, NO4 device test) and the open questions are in `docs/superpowers/specs/2026-11-21-create-order-atomic-operation-design.md`. Tests and device steps: `docs/superpowers/test-plans/2026-11-21-no1-create-order-server-test-plan.md`.

**Update 2026-11-20 (product picker v2, slice S5c: bigger buttons and a safe Back key):** the plus, minus and remove buttons on a cart line in New Order and Edit Order are now large touch targets (48 dp; the drawn frame is unchanged) and sit on their own row under the product name, and screen readers read their names. Pressing the phone's Back key while the product sheet is open now asks "Discard these items?" when you picked something, or closes just the sheet; before, it could close the whole order screen underneath. The in-stock row can no longer flip twice from one screen-reader double tap. Not yet tried on a phone: see checks 120 to 133 in `docs/superpowers/test-plans/2026-11-03-product-picker-v2-test-plan.md`.

**Update 2026-11-21 (product picker v2, slice S5d: the product sheet answers sooner when an order is big):** every time you tap `+` or type in the product sheet, the app re-checks how much of each product is already on the order. It did that by walking the whole order once per product, so a 60-line order in a shop with 5 000 products took about 127 ms of work per tap (158 ms in Edit Order), and Edit Order also re-read its lines from the screen list twice per product. The order is now read once per refresh and looked up in a small table: the same 60-line case takes about 35 ms in both dialogs (Node figures; a phone is slower, the ratio is what carries over). What the sheet shows does not change: the same rows, the same "In this order" and "left" numbers. A small benchmark (`scripts/bench/pickerBench.cjs`) is in the repo; the plan says what it measured and what it does not. Not changed on purpose: the 150 ms search delay (a question of feel, device check 136), the category chips and the size check (both measured as cheap). Still open and written down: the work that grows with the number of products (KNOWN-ISSUES 83), adding every row to the list at once for a very large catalog (84), and the per-product scan of queued changes (87). Device checks 134 to 140 are in the test plan.

**Update 2026-11-22 (product picker v2, slice S5e-1: the product sheet works with a screen reader and has bigger targets):** with TalkBack on, each product row now says its name, ID, price per unit, how many are left and how many you picked; the category chips are real selectable controls (they could only be read before), the search box has a named "Clear search" button, and every sheet's close button is named "Close". The chips, the clear button and the close button are bigger to hit (chip rows are a little taller on the Inventory, Orders, Sales and stock register screens). Nothing about stock or prices changed. Still to come in S5: long messages that wrap (toasts), a font-size and theme pass, the other unlabeled buttons, and one short checked pass on a phone.
**Update 2026-11-22 (product picker v2, slice S5e-2: long messages in the little pop-up no longer get cut off):** the dark message pill that appears at the bottom of the screen after you save, delete or import used to show one line only, so a long message (for example "This product was updated elsewhere - your change didn't save...") was cut at both edges and its last half, often what to do next, was lost. It now wraps onto up to six lines, grows upward so it never covers the tab bar, and stays on screen a little longer when the message is long (5 seconds for a short one, up to 10 for a long one). Short messages look and sit exactly as before. Not done yet: the message cannot be tapped away, and a screen reader does not announce it on its own (both written down in `docs/superpowers/KNOWN-ISSUES.md`, 104 and 106). Review sweep of the same PR: the pill's rounded corners no longer grow with a tall message (they used to cut the end of the first and last line), and a message is always shown as plain text. Device checks 151 to 161 are in the product picker test plan.

**Update 2026-11-22 (NO2, the new-order plan, pure and dormant):** the app now has the code that will turn "save this new order" into ONE server operation (the server half shipped in the previous update): a key made at the tap, a planner that wraps the order the store builds and refuses what can never be a good new order (not pending, an empty cart, a half quantity, a unit price above the app's 1e9 limit, money that does not add up, a blank customer), `{{`/`}}` typed in any text neutralised, and a reader for the server's answer. Nothing calls it yet, so nothing visible changes; a guard test fails the day a store or page names it. Next: NO3 wires the New Order flow (a new order will need a connection, refused offline with a clear text), then the three stock-touching order paths. Design `docs/superpowers/specs/2026-11-22-no2-create-order-client-plan-design.md`, test plan `docs/superpowers/test-plans/2026-11-22-no2-create-order-client-plan-test-plan.md`.
**Update 2026-11-23 (NO3a, placing an order is now one server step):** New order no longer asks the server for a number and then saves the order as two separate steps. Tapping Place order sends ONE request; the server picks the next number and saves the order together, so a failed or repeated tap can no longer burn a number or leave half an order. What changes for you: Place order needs an internet connection (offline it says so and keeps your cart, it does not queue); if the connection is slow the sheet closes with \"Order saved. It appears in your list when it syncs\" and the order arrives (and auto-approves, if that setting is on) when the server answers; every reason an order is refused now has its own message (a line with a bad quantity or a price above 1000000000 names the product); the customer name and notes are saved without leading and trailing spaces. Auto-approve now starts only after the server has confirmed the order. Not done yet: the price field itself does not stop a huge number (NO3b), and the device pass is yours. Details: `docs/superpowers/specs/2026-11-23-no3a-create-order-wire-design.md`; on-device steps 1 to 21 are in its test plan.

**Update 2026-11-22 (product picker v2, slice S5e-3a: twenty-two more buttons now speak, three small tap areas grow):** a screen reader (TalkBack) said "unlabeled button" on ten icon-only buttons: the back arrows on Activity, Profile and Staff, the round add-button on Inventory, Orders and Staff, the "+" next to the supplier list in Add Product and Restock, the pencils that rename a supplier or the workspace, and the Suspend and Remove buttons in Member management. Each now says what a tap does (a "+" that turns into a cross says "Close new supplier" while it is open). The "Manage channels" link in New Order is taller to hit (48 dp, was 28), and the price and discount boxes in New Order and Edit Order are 48 dp tall (were about 31) and still grow with a large font. A review of the same change then found twelve more icon-only buttons that the first count had missed because they are built from a shared header button: the bell (it now also says how many things are waiting), import and export on Inventory, Orders, Staff and Analysis, the filter buttons (they say when a filter is on), the staff-management button, the calendar next to the join date, and the round profile button on the Dashboard (a screen reader would have read out just the user's first letter). They now speak too. Not done yet, written down in `docs/superpowers/KNOWN-ISSUES.md`: 13 more buttons whose label is only a child text (97), whether list rows and Dashboard tiles are read aloud correctly (123), the Suspend and Remove buttons do not say which member (124), the number boxes have no spoken name (120), the back and member buttons are still under 44 dp (119), and plain tap areas are not scanned (122). Nothing was run on a phone; device checks 162 to 179 are in the test plan.

**Update 2026-11-23 (product picker v2, slice S5e-3b: more buttons and the price boxes speak):** a screen reader (TalkBack) had no clear name for eleven buttons whose label is only drawn text: the four bottom tabs, "Advanced" in Add Product, "See all" on the Dashboard and in Analysis (it flips to "Show less"), "Clear all" in Notifications, the "Default" and "Remove" buttons in Manage categories and Manage order channels, the ID button on Profile, and the rows of the Profile settings list. Each now speaks once, as its words; the row buttons say which row ("Remove Tea", "Set Walk-in as default"), and the Profile rows read as one line ("Language, English"). In Member management the Suspend, Activate and Remove buttons now say which member ("Suspend Asha"). The price and discount boxes in New Order and Edit Order say what they are ("Price of Soap", "Discount of Soap, percent" or "flat amount"); a line with no name says "item" instead of leaving a gap. Nothing looks different and no tap changes. Written down in `docs/superpowers/KNOWN-ISSUES.md`, not done: the Inventory list row has no name (127, same question as 123), five Profile rows do nothing when tapped (129), the tab bar does not say which tab is selected (130), three other text boxes have no name (120), and the font-size and dark-theme audit is the next slice. Nothing was run on a phone; device checks 180 to 192 are in the test plan.

**Update 2026-11-24 (product picker v2, slice S5e-3c: typed text stays readable in a dark system theme):** the app has one light palette, so a phone set to dark mode can only change what the app leaves to the system: the letters you type into a text box and its hint. Five boxes of the product picker arc (and, after the PR review, the two login boxes and the Restock number box) (the search box, and the price and discount boxes of New Order and Edit Order) sit on a fixed white fill and left their text colour to the system; they now set it (dark text while enabled, grey while saving), and the search hint is the secondary grey; the login boxes set their text and hint the same way, and the Restock number box sets its text colour. Nothing else looks different in the light theme. A scan of the whole app found no bare font size and no hard-coded colour in the picker; what is left (the three switch paints, the date-picker popup, 25 fixed font sizes mostly in unused helpers, a pale grey that is 2.56:1 on white, two fixed-height rows) is written down in KNOWN-ISSUES 142 to 145 with the test that fails when it moves. Whether a real phone clips anything at the largest font, or shows a dark theme the way the source suggests, is device checks 194 to 202 in the test plan. See `docs/superpowers/plans/2026-11-24-product-picker-v2-s5e3c-font-and-theme-audit.md`, Skill 189.

**Update 2026-11-24 (product picker v2, slice S5f: dead code out, photo sheet follows the system font):** five UI helpers that nothing in the app used (`CardKPI`, `OrderRow`, `PlaceholderPage`, `SegmentedNav`, `StatusBadge`) are deleted; they are still in git history (`git show eaa0934:qml/helper/OrderRow.qml`). A new test now fails if any other QML file is unreachable from the app's entry files without a written reason (a file used only by a dead file counts as dead; two more are known: `AuthPrimaryButton`, `AuthSecondaryButton`; `AnalysisService` is unused on purpose). The "Set product photo" sheet (Add and Edit Product) now sizes its text with the system font like the rest of the app, and its three rows grow when the text needs more room instead of clipping; PR review added scrolling (the sheet no longer loses its bottom row when it is taller than 80% of the screen) and word-wrapping of long labels. Nothing changes at the normal font size by design (UNVERIFIED on a phone, KNOWN-ISSUES 147). Plan: `docs/superpowers/plans/2026-11-24-product-picker-v2-s5f-dead-helper-cleanup.md`. Device checks 203 to 212. After this the picker v2 code is finished; the curated device pass (S5e-4) is the last item.

**Update 2026-11-25 (atomic ops NO3b, the New Order price field):** a line price is read as a plain number up to 1,000,000,000 (`1,200`, `-5`, `1e5` are refused with a reason under the row instead of being stored as another number). Place order first saves the price still being typed, and does not send the order while a refused price has not been looked at (tap the field). Client only. Design `docs/superpowers/specs/2026-11-24-no3b-order-price-cap-design.md`, test plan `docs/superpowers/test-plans/2026-11-24-no3b-order-price-cap-test-plan.md`, Skill 191.

**Update 2026-11-25 (product picker v2, slice S5g: two more unused files out, the final phone pass written):** `AuthPrimaryButton` and `AuthSecondaryButton` (login-style buttons that nothing used; the login screen uses `PrimaryButton` and `GhostButton`) are deleted, 83 lines and 7 colour literals; they are in git history (`git show 4ce6a48:qml/components/AuthPrimaryButton.qml`). The only unreachable QML file left is `AnalysisService`, unused on purpose (not yet wired into `SalesPage`). Nothing changes on screen. The picker v2 roadmap has one row left, **S5e-4**, and it needs a phone: `docs/superpowers/test-plans/2026-11-25-picker-v2-s5e4-final-device-pass.md` lists 20 checks (about 75 minutes) with a result line each, and two of them measure how a completed order's edit behaves with many new lines and with a dropped connection (KNOWN-ISSUES 29). Plan: `docs/superpowers/plans/2026-11-25-product-picker-v2-s5g-auth-buttons-and-final-pass.md`. Device checks 213, 214. **Review sweep 2026-11-26:** the matcher that proves the files stay gone now reads JS helpers, every `qmldir` and every `qml/` folder, and its tests clean up their temp folders. Owner decision: NO second theme is planned, so the colour-literal migration (KNOWN-ISSUES 143) is WON'T FIX; the phone's own dark mode (142) and low contrast (144) are NOT closed by that decision. **Device pass 2026-11-26: DONE, PASS, owner-reported** (F1 to F20, no per-check detail; the pass file says so). 60 added lines took about 5 s on the normal network and about 2 minutes on airplane mode and finished; KNOWN-ISSUES 29 is closed by owner decision with no cap (accepted risk: a connection lost mid-edit is not observed to leave a half-applied edit, but order and stock agreement was not written down). The picker v2 roadmap is closed.

**Update 2026-11-26 (atomic ops NO3c, order price and discount):** Edit Order now reads a price like New Order does, and both sheets read a discount strictly (percent 0 to 100, rupees up to the line amount). A refused entry keeps the old value and says why under the row; Save / Place order first commit the field being typed in and wait until a refusal has been seen. Switching a discount between rupees and percent can no longer turn it into 100% (a free line). Client only. Design `docs/superpowers/specs/2026-11-26-no3c-edit-order-money-fields-design.md`.

**Update 2026-11-30 (stock register: cards hugged the left edge after Load):** after you tapped **Load register**, the product cards sat against the left edge of the screen with a double gap on the right, while the chips and buttons above were fine. Since Qt 6.7.1 a list resets each row's left position to 0 whenever it lays rows out, and the page had placed the rows with a left offset, which was thrown away. The rows are now full width and each row keeps its own side margin inside, so left and right gaps are equal. Tapping the gap beside a card does nothing; the screen reader's focus box is the card. A new test (`listDelegatePlacement.test.js`) fails if any list or grid in the app sets a row's own position, and `tests/tst_ListDelegatePlacement.qml` reproduces the bug and the fix in a real list in CI. Product names on the register are now shown as plain text, so a name with `<` `>` in it is never read as formatting. The cause is established from the Qt source and CI's Qt, not yet seen fixed on a device: **step 1 of the test plan decides** (`test-plans/2026-11-30-register-list-alignment-test-plan.md`), Skill 195. Code: `qml/components/StockRegisterRow.qml`, `qml/pages/StockRegisterPage.qml`.

**Update 2026-11-30 (IE1, staff get no import or export):** the owner decided staff must not import or export any data. Before this, the Inventory and Orders headers showed **Import** and **Export** to staff too, and a staff products export carried Cost Price and Supplier, which staff cannot see anywhere else; an orders export held every order, not just their own. Now only owner, admin and manager see the Import/Export icons (Inventory, Orders, Analysis, Staff). If the role is lowered, or the member is removed or suspended, an open import or export sheet closes and nothing new is started (writes already under way finish). A manager's products import adds new products; rows that would overwrite a product are not applied and the summary now says so (before, they were counted as imported). An orders import can no longer be tapped twice while it is still booking stock. This is a phone-side gate: the server half (what a staff login may write or read through the normal endpoints) is logged as KNOWN-ISSUES 188. Device steps: `test-plans/2026-11-30-ie1-staff-no-import-export-test-plan.md`, Skill 198. Code: `qml/helper/RolePolicy.js` (`importExport`), `qml/model/AuthStore.qml` (`canImportExport`), the four pages, `qml/Main.qml`, `qml/pages/ImportPreviewDialog.qml`.

**Update 2026-11-29 (dependency hygiene DEP1, 27 Dependabot alerts triaged):** the alerts were three separate things. The server (`functions/`) had 14, including 1 critical (`proxy-addr`) and 3 high; they are fixed by a lockfile-only `npm audit fix` (7 flagged packages plus 7 they pull in moved, 14 lock entries, among them `@google-cloud/storage` 7.21 to 7.22 which the photo upload and delete use; `package.json` unchanged, 2486 of 2486 server tests pass before and after). The root lock (test tooling, never shipped) had 11; seven are fixed with a targeted `npm update` (10 packages). `sharp` in `scripts/` moves to 0.35.5. Still open, on purpose: one `uuid` advisory on the server (not reachable: the libraries only call `v4()`; the fix is `firebase-admin` 12 to 14, a separate slice) and `grpc-js` pinned inside the `firebase` web SDK (dev only, waits for an upstream release). `npm audit fix --force` suggests downgrading `firebase` to 9.14.0 and must never be run. A new test (`dependencyPatchFloor.test.js`) fails if any lockfile goes back below a patched version. **Merging queues a server deploy that you approve with one tap** (the lockfile changed): run one order flow and one photo upload afterwards. Dependabot PR #178 is not just stale: it also carries the `firebase-admin` 12 to 14 major and its E2E was red (KI 175); do not merge it. KNOWN-ISSUES 173 to 177, Skill 194, test plan `test-plans/2026-11-29-dep1-dependabot-lockfile-test-plan.md`.

**Update 2026-12-30 (node-forge 1.4.4 to 1.6.0, PR #245):** server lockfile only. `firebase-admin` uses node-forge for one thing, reading a service-account private key in `cert()`, which this app does not call (`initializeApp()` uses default credentials), so no runtime behaviour changes. The dependency floor is now 1.6.0 and `nodeForgeCredential.test.js` covers that one path. Still open: KNOWN-ISSUES 289. Merging queues a server deploy that you approve with one tap.

**Update 2026-11-29 (atomic ops AO1, an order adjustment as one operation, server only):** the server now accepts an `adjustOrder` operation: the batch and stock changes, the ledger rows and the order update of a return, exchange, quantity, price or discount change on a completed order land in ONE transaction or not at all (today `_tryAdjustOrder` makes about a dozen separate calls and can half-apply). The app does not send it yet (AO2 builds the planner, AO3 wires it). The server pins the structure (the order stays `completed`, one new `adjustments[]` entry with the history intact, at least one ledger row, no negative stock or batch, only `sale`, `sales_return` and a damaged return's paired `write_off` as movements), refuses the staff role (owner, admin and manager only, like the phone), and answers `invalid-adjustment` for a malformed request. Design `docs/superpowers/specs/2026-11-29-adjust-order-atomic-operation-design.md`, test plan `docs/superpowers/test-plans/2026-11-29-ao1-adjust-order-server-test-plan.md`, Skill 196. Deploy functions before AO3.

**Update 2026-11-30 (Indian tax rules researched, docs only):** two documents. `docs/superpowers/TAX-RULES-APPLICABILITY.md` is the one-page map of every tax rule that touches the app; `docs/superpowers/CA-QUESTIONS.md` answers 25 questions with a verdict, confidence and sources. It is not a CA's advice, and the items marked "Real CA still needed" should go to one. **What the app gets wrong or leaves open today:** any vendor can add tax to an order, although unregistered and composition vendors may not collect it; tax is added on top of the selling price, so a typed MRP produces a total above the MRP; the reason typed in Edit Product does not reach the stock register; a stock shortage, a deleted product with stock and a damaged return are not classified; there is no recorded India back-up. **Scope today:** traders and retailers with one place of business; manufacturers and multi-place vendors are not supported. Owner decisions 2026-12-01: serve regular, composition and unregistered vendors, with no app-level tax setting (the vendor decides tax per product; accepted risk, KNOWN-ISSUES 218); let each product say whether its price includes tax, with a one-line note under the Taxable switch; require a reason when Edit Product lowers stock; record a damaged return as a return plus a write-off. Nothing was built; the proposals are F1 to F18, KNOWN-ISSUES 210 to 221, Skill 200.

**Update 2026-12-01 (roles: one table, managers restock, staff link):** every "who may do what" check in the app now asks one table, `qml/helper/RolePolicy.js` (matrix in `docs/ROLE-ACCESS.md`); an empty or unknown role gets nothing. Managers can restock (they still cannot add, edit or delete products). A staff login with no linked staff profile sees a notice on Orders and cannot place an order; while the staff list is still loading the app says "not loaded yet, try again" instead of claiming the login is unlinked. A staff member sells as their own linked profile even if it is on leave. Two "Sold by" pickers are locked by the new `reassignSeller` capability. The seller is no longer guessed from the display name. Server enforcement of writes is the next slice (RA2). Test plan: `docs/superpowers/test-plans/2026-11-30-ra1a-role-policy-test-plan.md`.

**Update 2026-12-01 (atomic ops AO2, the order-adjustment plan, pure and dormant):** the app now has the code that will turn "save this return, exchange, quantity, price or discount edit of a completed order" into ONE server operation (the server half shipped in AO1). It builds the batch and stock changes, the ledger rows and the order update with the same arithmetic as today's code, refuses an edit that cannot be saved as a whole (a deleted product, too many lines, text with `{{`), sends nothing when nothing changed, and reads the server's answer back. Nothing calls it yet, so nothing changes on the phone; the next step (AO3) connects the Edit Order screen to it. Reading today's code for this showed two money rules worth your decision: which sale price a later return refunds at, and whether a flat discount scales when part of a line is returned (`docs/superpowers/KNOWN-ISSUES.md` 204 and 205). The review sweep of this change added three refusals to the planner: a half-loaded stock store (so a live product is never mistaken for a deleted one), an over-long note, and an order with two lines that have no product link.

**Update 2026-12-02 (atomic ops AO3a, the order-edit wiring decisions, pure and dormant):** the app now has the code that will decide, for an edit of a completed order, what the planner is given, when to refuse (an order already being edited, a completion still syncing, a stuck change), what to tell the person for each refusal or server answer, and which data to re-read afterwards. Nothing calls it yet, so nothing visible changes. One wording fix: a server refusal because the person's role no longer allows editing completed orders now has its own text instead of a generic one. Review fixes in the same PR: a store lookup that goes missing is now refused (it could be read as "every product deleted" and write off a return), and the late message for a refused role or lost access no longer claims the edit was not saved, because it may have landed. AO3b will connect it, after a small planner slice for damaged returns.


**Update 2026-12-01 (damaged returns in the order adjustment operation, server only):** `adjustOrder` now accepts a damaged return as one stock change that nets to zero, with a `sales_return` row and a `write_off` row (reason required, never more written off than returned in that change). The app does not send it yet, so nothing changes on a phone. Test plan `docs/superpowers/test-plans/2026-12-01-adjust-order-damaged-return-test-plan.md`, KNOWN-ISSUES 222, Skill 201. Deploy functions before AO3.

**Update 2026-12-01 (RA1b, staff login must name its staff profile):** a staff invite now has to pick a free staff profile (the link is what makes "my orders" work), and Team members lists staff logins with no profile above the members, each with **Link to profile** (owner and admin). One profile holds one login; a link is refused until the whole staff list has loaded. Inline "create profile" in the invite, unlink, and an atomic invite are not built (KNOWN-ISSUES 225-231). Rules: `qml/helper/StaffLinkPolicy.js` (Skill 203), test plan `docs/superpowers/test-plans/2026-12-01-ra1b-staff-profile-link-test-plan.md`.

**Update 2026-12-02 (RA1b-2, unlink and role guard):** Team members now has a "Staff profile links" section: every staff login with the profile it belongs to, **Link to profile** for one with none, and **Change** to move it to another profile or unlink it (both confirm). Changing a login to staff needs a profile: the role box opens a pick sheet and the role changes only after the pick is confirmed (`updateMemberRole` refuses otherwise). Add Staff no longer stamps a login that is already on another profile. Moves are not atomic yet (KNOWN-ISSUES 229, 233). Rules `qml/helper/StaffLinkPolicy.js` (Skills 203, 200), test plan `docs/superpowers/test-plans/2026-12-02-ra1b2-unlink-and-role-guard-test-plan.md`.

**Update 2026-12-02 (PR #232 review sweep):** removing a member now frees the staff profile its login held, so the profile can be linked again (before, it stayed "taken" and a later profile delete removed the account's docs). The role box in Team members always shows the member's real role after a cancelled or refused change. Android Back closes the link sheet before the Team members sheet, and the link sheet closes with it. KNOWN-ISSUES 235-238, Skill 205.

**Update 2026-12-03 (atomic ops AO2b, the damaged-return pair in the order-edit plan, pure and dormant):** the planner for editing a completed order now plans a damaged return the way the server accepts it: the unit comes back and goes out as a loss in the same step, so the stock number does not move and the stock register can show both rows. It also refuses an edit that is too big for the server's write limit (about 82 damaged-return lines) with a clear message instead of a late failure. Nothing in the app calls the planner yet (AO3b does), so there is nothing to see on the phone. Design `docs/superpowers/specs/2026-12-03-ao2b-damaged-return-pair-design.md`.

**Update 2026-12-06 (atomic ops AO3b, editing a completed order is one step):** returning, exchanging or changing the price or discount of a line on a completed order now goes to the server as ONE change: the stock, the batches, the order and the stock register either all change or none do, and nothing on the phone changes until the server answers. It needs a connection (offline you are told before the confirm step). After Confirm the sheet closes and a message tells the result: "Saving the order edit...", then "Order updated", or why it was refused. While an edit is waiting (slow link), that order and its products cannot be edited, reopened or deleted, and those products cannot be sold. On a completed order, change the items or the order details in one save, not both. An edit that clashes with a change from another device is refused and the order is re-read; redo the edit. The old local path is removed. Design `docs/superpowers/specs/2026-12-06-ao3b-adjust-order-wire-design.md`; device plan `docs/superpowers/test-plans/2026-12-06-ao3b-adjust-order-wire-test-plan.md`.

**Update 2026-12-05 (P1 F1, a stock decrease in Edit Product needs a reason):** lowering a product's stock in Edit Product now asks for a reason (at least 3 characters; the field says "required" while the number goes down). The reason is saved on the stock register row, so a shortage is no longer an unexplained `adjustment`. Raising stock, or changing anything else, still needs no reason; an import that lowers stock records "Import: overwrite". The server refuses a decrease with no reason, so deploy the functions and the app together. What this does NOT do: it does not name the loss (theft, write-off); that is the picker work (S2e-2). Design `docs/superpowers/specs/2026-12-05-p1-f1-edit-reason-to-ledger-design.md`, test plan `docs/superpowers/test-plans/2026-12-05-p1-f1-edit-reason-to-ledger-test-plan.md`.

**Update 2026-12-03 (RA2a, the server enforces the role table on writes):** the Cloud Functions now ask one role table (`functions/lib/rolePolicy.js`, kept equal to the phone's `RolePolicy.js` by a test) before every write. A staff or manager token can no longer edit products or staff records, a staff token can no longer delete orders, restock, import, or raise stock through any endpoint; sales, order creation and manager restock/import work as before. Still open (RA2b): which order a staff token may update, completed orders, supplier and transaction writes; a manager's import can still add products. No app change; deploy the functions before testing. Test plan `docs/superpowers/test-plans/2026-12-03-ra2a-server-role-table-test-plan.md`, Skill 208, KNOWN-ISSUES 254-260.

**Update 2026-12-08 (P1 F4a, ledger kind `opening`, server half, nothing visible yet):** the stock ledger has an eleventh kind, `opening`: stock a vendor already held when the product was created, so it is not counted as bought. A product create can now say `stockKind: "opening"` (or `"receipt"`, the default); the server writes the row on `recordMutation`, the batch endpoint and the `addProduct` operation. A phone cannot post an `opening` row or hint itself (400). The stock register response and the register page know the kind and list it first as "Opening stock entered". The screens ask it since F4b (below). Deploy the server before F4b and do not roll it back after. Design `docs/superpowers/specs/2026-12-08-p1-f4a-opening-kind-design.md`, test plan `docs/superpowers/test-plans/2026-12-08-p1-f4a-opening-kind-test-plan.md`, KNOWN-ISSUES 270-274, Skill 210.

**Update 2026-12-30 (PR #243 review):** a change the server refuses now pauses with Retry / Discard instead of blocking later changes to the same record; all unsynced edits of a product are shown; an expired sign-in token no longer drops a queued stock change.

**Update 2026-12-30 (P1 F4b, starting stock):** adding a product with stock now asks "Stock I already had" or "Just bought" (nothing preselected, Save waits for the answer). The first is booked as `opening`, the second as `receipt`. A product import asks the same once per file, nothing preselected: the button reads "Pick stock source" and is off until picked. No server change. Design `docs/superpowers/specs/2026-12-30-p1-f4b-stock-kind-question-design.md`, test plan `docs/superpowers/test-plans/2026-12-30-p1-f4b-stock-kind-question-test-plan.md`, KNOWN-ISSUES 290-296, Skill 215.
**Update 2026-12-30 (RA2b-1, staff write only their own orders):** the server now lets a staff token write only orders sold by its own linked profile, never a completed one, and a sale row only while completing its own order. A completed order is view only for staff on the phone. Managers export products but no longer import them. Deploy the functions before testing. Test plan `docs/superpowers/test-plans/2026-12-30-ra2b1-seller-binding-test-plan.md`, Skill 216.

**Update 2026-12-08 (P1 F4a, ledger kind `opening`, server half, nothing visible yet):** the stock ledger has an eleventh kind, `opening`: stock a vendor already held when the product was created, so it is not counted as bought. A product create can now say `stockKind: "opening"` (or `"receipt"`, the default); the server writes the row on `recordMutation`, the batch endpoint and the `addProduct` operation. A phone cannot post an `opening` row or hint itself (400). The stock register response and the register page know the kind and list it first as "Opening stock entered". No screen asks the question yet: that is F4b (add-product dialog), deliberately a separate PR. Deploy the server before F4b and do not roll it back after. Design `docs/superpowers/specs/2026-12-08-p1-f4a-opening-kind-design.md`, test plan `docs/superpowers/test-plans/2026-12-08-p1-f4a-opening-kind-test-plan.md`, KNOWN-ISSUES 270-274, Skill 210.

**Update 2026-12-31 (RA2b-2, server checks what a staff sale contains):** a staff token now changes stock and batches only by completing a sale, and the server checks that completion against the order's own lines. Creating a supplier needs a manager or above; renaming or deleting one needs owner or admin. An order with two lines of one product now books each line's own amounts. Deploy the functions before testing. Test plan `docs/superpowers/test-plans/2026-12-31-ra2b2-write-shapes-test-plan.md`, Skill 219, KNOWN-ISSUES 309-311.

**Update 2027-01-03 (P1 S4c-1, stock register export):** owner, admin and manager can export the shown register as a spreadsheet (CGST Rule 56(2) columns, net supplies, blank GSTIN, address and authentication lines to fill by hand). It refuses rather than write a register that would be incomplete or not add up. PDF is not built yet.

**Update 2026-12-31 (P1 S2e-2, recording stock losses):** a new `removeStock` operation records goods lost, stolen, destroyed, written off, sampled or gifted, lowering stock and its batches and booking one ledger row together. Owners and admins only. On the product details sheet, "Remove stock" asks what happened, how many and why. It needs a connection. A product that still has stock can no longer be deleted. If stock changes while Edit Product is open, the app keeps the new count instead of writing the old one back. The reason typed for a removal is kept on the stock ledger only (staff cannot read it); it is not shown in Activity, and no screen shows it yet.
