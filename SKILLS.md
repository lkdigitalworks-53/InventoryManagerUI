# SKILLS.md

## Overview

This file documents reusable component patterns, signal conventions, and domain-specific knowledge for the **BusinessManagement** App_UI Felgo QML project. Use these skills as reference when building or modifying features.

**Reading this file:** do not read it end to end (~75k tokens). Start from `SKILLS-INDEX.md` (generated from the headings below), then open only the skills you need: `awk -v id=104 '/^## Skill /{p=($3==id":")} p' SKILLS.md`. Every skill heading must be `## Skill <n>: <title>` with a unique id (a letter suffix such as `89b` is allowed); after adding or renaming one run `node .github/scripts/skills-index.js --write`.

---

## Skill 1: Using CardKPI

**File**: `qml/helper/CardKPI.qml`  
**Purpose**: Displays a metric card with a gradient background, label, and value.

```qml
CardKPI {
    label: "Total Revenue"
    value: viewHelper.formatCurrency(salesStore.totalRevenue)
    gradient: Gradient {
        GradientStop { position: 0.0; color: Constants.primaryBlue }
        GradientStop { position: 1.0; color: "#1565C0" }
    }
}
```

**Common Properties**:
- `label`: string — displayed above the value
- `value`: string — the main metric value (format with `viewHelper.formatCurrency` or `viewHelper.formatNumber`)
- `gradient`: Gradient — background gradient; use color tokens from `Constants`
- `compact`: bool — set from parent to switch to compact layout

---

## Skill 2: Using StatusBadge

**File**: `qml/helper/StatusBadge.qml`  
**Purpose**: Renders a color-coded pill badge for order/item status.

```qml
StatusBadge {
    status: "Pending"     // "Pending" | "Approved" | "Completed" | "Cancelled"
}
```

**Status → Color Mapping** (defined internally):
- `"Pending"` → amber/orange
- `"Approved"` → blue
- `"Completed"` → green
- `"Cancelled"` → red

---

## Skill 3: Using OrderRow

**File**: `qml/helper/OrderRow.qml`  
**Purpose**: Renders one row in the orders list — responsive between compact and full layout.

```qml
OrderRow {
    order: modelData            // single order object from OrdersStore.orders
    compact: root.width < 520   // responsive mode
    onApprove:  logic.updateOrder(order.id, "Approved")
    onComplete: dataModel.tryCompleteOrder(order.id)
    onEdit:     orderDetailDlg.open(order)
}
```

---

## Skill 4: Using SegmentedNav

**File**: `qml/helper/SegmentedNav.qml`  
**Purpose**: Renders a row of segmented tab buttons — useful for sub-navigation within a page.

```qml
SegmentedNav {
    id: nav
    tabs: ["All", "Pending", "Completed"]
    onTabSelected: function(index) {
        filterIndex = index
    }
}
```

**Properties**:
- `tabs`: `var` (array of strings)
- `currentIndex`: int — bind to local filter state
- Signal `tabSelected(int index)`

---

## Skill 5: Using InlineDatePicker

**File**: `qml/helper/InlineDatePicker.qml`  
**Purpose**: An inline date selection control that works on mobile and desktop.

```qml
InlineDatePicker {
    id: datePicker
    label: "Order Date"
    onDateSelected: function(dateStr) {
        orderDate = dateStr   // ISO string "YYYY-MM-DD"
    }
}
```

---

## Skill 6: Emitting Logic Signals

**Pattern**: Pages and dialogs **never** call store functions directly. All actions go through `Logic.qml` signals. DataModel listens and delegates.

```qml
// CORRECT: emit a Logic signal
logic.addOrder(orderId, customerName, product, qty, total, date, status)

// WRONG: call store directly from a page
OrdersStore.addOrder(...)
```

**Signal call reference**:
```qml
// Orders
logic.addOrder(id, customer, product, qty, total, date, status)
logic.updateOrder(orderId, newStatus)
logic.completeOrder(orderId)
logic.approveAllPending()

// Inventory
logic.addProduct(id, name, category, qty, reorderLevel, unitCost, unitPrice)
logic.restockProduct(productId, qty)

// Sales
logic.recordSale(orderId, productName, qty, revenue, date, customer)

// Staff
logic.addStaff(id, name, role, email, phone, department, startDate, salary, status)

// Lifecycle
logic.loadData()
logic.refreshData()
logic.syncAllStores()
```

---

## Skill 7: Singleton Store Access

All stores are registered as QML singletons via `qml/model/qmldir`. Access them by ID directly — **no import statement needed** when you already import `"../model"` or `"model"`.

```qml
import "../model"

// These IDs are globally available within any file that imports "../model":
OrdersStore.orders          // var (array)
InventoryStore.products     // var (array)
SalesStore.totalRevenue     // real
StaffStore.staff            // var (array)
FirebaseService.get(path, callback)
```

**DataModel is NOT a singleton** — it is instantiated as `id: dataModel` in `Main.qml` and accessed via QML dynamic scoping from child pages.

---

## Skill 8: Accessing DataModel from Pages

`DataModel` is instantiated in `Main.qml` as `id: dataModel`. Pages nested under `NavigationStack → AppPage` can access it via QML dynamic scoping without any import.

```qml
// In any page file:
ListView {
    model: dataModel.ordersModel    // ListModel maintained by DataModel
}

// Trigger cross-store action:
Button {
    onClicked: dataModel.tryCompleteOrder(orderId)
}
```

---

## Skill 9: Accessing ViewHelper from Pages

`ViewHelper` is instantiated in `Main.qml` as `id: viewHelper`. Access directly:

```qml
Text {
    text: viewHelper.formatCurrency(1234.5)    // → "$1,234.50"
    text: viewHelper.formatNumber(9500)         // → "9,500"
}
```

---

## Skill 10: Adding a New Tab/Page

1. Create a new page file: `qml/pages/MyNewPage.qml`
2. Add a `NavigationItem` to `Main.qml`:

```qml
NavigationItem {
    title: "My Tab"
    iconType: IconType.star   // see Felgo IconType for all icons

    NavigationStack {
        AppPage {
            title: "My Tab"
            MyNewPage {}
        }
    }
}
```

3. Add signals to `Logic.qml` if the page introduces new user actions.
4. Add signal handlers in `DataModel.qml` under the `Connections` block.

---

## Skill 11: Adding a New Store

1. Create `qml/model/NewDomainStore.qml`:

```qml
pragma Singleton
import QtQuick

QtObject {
    id: root
    property var items: []

    // Bounded-for-now collection -- auto-pages to exhaustion (Skill 32) so it
    // doesn't hit Firestore's List-Documents response-size truncation once it
    // grows. Full local data, same app behavior as a plain fetch-everything
    // store, just pagination-safe fetch mechanics.
    readonly property int _pageSize: 50
    property bool hasMore: true
    property bool loadingMore: false
    property var _cursor: null

    Component.onCompleted: _resetAndFetch()

    function _resetAndFetch() {
        items = []
        hasMore = true
        _cursor = null
        _fetchFromFirebase()
    }

    function _fetchFromFirebase() {
        if (loadingMore) return
        loadingMore = true
        // orderBy defaults to Firestore's __name__ (always present on every
        // doc) unless you've confirmed some OTHER field is present on
        // literally every existing document -- see Skill 32's gotcha.
        FirebaseService.query("newdomain", { limit: _pageSize, startAfter: _cursor }, function(ok, result) {
            loadingMore = false
            if (!ok || !result) {
                console.warn("[NewDomainStore] Firestore sync failed", FirebaseService.lastStatusCode, FirebaseService.lastError)
                return
            }
            items = items.concat(result.items)
            hasMore = result.hasMore
            _cursor = result.nextCursor
            if (hasMore) _fetchFromFirebase()
        })
    }

    function syncFromFirebase() { _resetAndFetch() }

    function addItem(item) {
        var arr = items.slice()
        arr.push(item)
        items = arr
        // Single-doc PUT -- never rebuild the whole collection into one
        // write (Firestore hard-caps a single :commit at 500 writes; see
        // Skill 12's putMany() for the rare genuinely-multi-doc case).
        FirebaseService.put("newdomain/" + item.id, item, function(ok) {
            if (!ok) console.warn("[NewDomainStore] Firestore write failed for", item.id)
        })
    }
}
```

2. Register in `qml/model/qmldir`:

```
singleton NewDomainStore 1.0 NewDomainStore.qml
```

3. Add signals in `qml/logic/Logic.qml`:

```qml
signal addNewDomainItem(var item)
signal newDomainItemAdded(var item)
```

4. Add handler in `qml/model/DataModel.qml`:

```qml
onAddNewDomainItem: function(item) {
    NewDomainStore.addItem(item)
    logic.newDomainItemAdded(item)
}
```

---

## Skill 12: Firebase REST Pattern

**File**: `qml/model/FirebaseService.qml`
**Base URL**: `databaseUrl` — Firestore v1 REST, `https://firestore.googleapis.com/v1/projects/<project-id>/databases/<databaseId>/documents` (env-aware; see Skill 30 for how `databaseId` is resolved. This is **not** Realtime Database — the app migrated off RTDB before the env-config/P0 work, and callbacks are two-argument `(ok, data)`, not the older single-arg `function(data)` shape.)

```qml
// GET a whole collection (small/bounded collections only -- see query() below
// for anything that can grow past a few hundred docs)
FirebaseService.get("orders", function(ok, arr) {
    if (ok) { /* arr is already a decoded JS array */ }
})

// GET a single document
FirebaseService.get("orders/" + id, function(ok, doc) { ... })

// query() -- cursor-paginated read via Firestore's :runQuery structured-query
// endpoint. See Skill 32 for the full pagination pattern and the __name__
// default-ordering gotcha.
FirebaseService.query("orders", { limit: 50, startAfter: cursor }, function(ok, result) {
    // result = { items, nextCursor, hasMore }
})

// PUT (full overwrite of ONE document -- never a whole collection; see Skill 32's
// write-path note)
FirebaseService.put("orders/" + order.id, order, function(ok) {
    if (!ok) console.warn("save failed", FirebaseService.lastStatusCode, FirebaseService.lastError)
})

// putMany() -- the ONLY sanctioned way to write several docs from one user
// action (e.g. approveAllPending). Chunks into <=500-write commits internally
// -- Firestore hard-caps a single :commit at 500 writes.
FirebaseService.putMany("orders", changedDocsById, function(ok, errorInfo) {
    // errorInfo = { failedAtChunk: n } on failure, so the caller can retry
    // just that slice instead of the whole batch.
})

// PATCH (partial update of one document)
FirebaseService.patch("orders/" + id, { status: "Completed" }, null)

// DELETE
FirebaseService.remove("orders/" + id, null)
```

**`toArray(obj)`**: Normalizes a Firestore-decoded value into a flat JS array (safe to call on an
already-decoded array too — it's a no-op passthrough in that case).

---

## Skill 13: Responsive Layout Pattern

Pages use a `compact` property bound to page width:

```qml
AppPage {
    id: root
    property bool compact: width < Constants.compactBreakpoint  // 520

    // Compact column layout vs. full row layout:
    Flow {
        width: parent.width
        spacing: compact ? 8 : 16

        CardKPI {
            width: compact ? root.width : (root.width - 48) / 4
        }
    }
}
```

---

## Skill 14: PlaceholderPage

**File**: `qml/helper/PlaceholderPage.qml`  
**Purpose**: Shows a label and an icon for pages under construction.

```qml
PlaceholderPage {
    title: "Reports"
    message: "Coming soon"
    iconType: IconType.piechart
}
```

---

## Skill 15: Constants Color Tokens

All color values live in `Constants.qml` (singleton). Use these in components instead of hardcoded hex values:

| Token | Purpose |
|---|---|
| `Constants.primaryBlue` | Primary brand blue |
| `Constants.ordersTab` | Orders tab accent |
| `Constants.inventoryTab` | Inventory tab accent |
| `Constants.salesTab` | Sales tab accent |
| `Constants.staffTab` | Staff tab accent |
| `Constants.pageBg` | Page/scaffold background |
| `Constants.cardBg` | Card background |
| `Constants.borderColor` | Border and divider |
| `Constants.compactBreakpoint` | `520` — responsive breakpoint |
| `Constants.firebaseDatabaseUrl` | Firebase DB root URL |

---

## Skill 16: Auth & Session (AuthStore / AuthService)

**Files**: `qml/model/AuthStore.qml`, `qml/model/AuthService.qml`  
**Both are `pragma Singleton`** — access by name anywhere.

### Reading session state

```qml
AuthStore.isAuthenticated    // bool
AuthStore.uid                // string — Firebase UID
AuthStore.email              // string
AuthStore.displayName        // string
AuthStore.role               // "owner" | "admin" | "manager" | "staff"
AuthStore.tenantId           // string
AuthStore.tenantName         // string
```

### RBAC permission flags (all `readonly bool`)

```qml
AuthStore.canManageInventory  // owner | admin
AuthStore.canManageStaff      // owner | admin
AuthStore.canDeleteOrders     // owner | admin | manager
AuthStore.canApproveAll       // owner | admin | manager
AuthStore.canViewSales        // owner | admin | manager
AuthStore.canViewStaff        // owner | admin | manager
AuthStore.canInviteMembers    // owner | admin
```

### Triggering auth actions

Auth actions are triggered via `logic` signals handled by DataModel, which delegates to AuthService:

```qml
logic.signInWithEmail(email, password)
logic.signUpWithEmail(email, password, displayName)
logic.signInWithGoogleToken(googleIdToken)
logic.signOutRequested()
logic.inviteMember(uid, email, displayName, role)
```

### Listening to auth feedback signals (in Main.qml Connections)

```qml
Connections {
    target: logic
    function onAuthLoginSucceeded()  { /* navigate */ }
    function onAuthFailed(reason)    { authErrorMessage = reason }
    function onAuthSignedOut()       { /* clear UI */ }
}
```

### Gating UI by role

```qml
// Tab visibility
NavigationItem {
    visible: AuthStore.canViewSales
    ...
}

// Button visibility
Button {
    visible: AuthStore.canManageInventory
    onClicked: logic.addProduct(...)
}
```

---

## Skill 17: RBAC-Gated Pages — Property Pattern

Each page that has role-restricted actions exposes `canManage*` boolean properties. The parent (`Main.qml`) binds `AuthStore` flags to them.

```qml
// In the page file:
Item {
    property bool canManageInventory: false  // default off
    property bool canDeleteOrders: false
    signal deleteOrderClicked(string orderId)
    ...
    Button {
        visible: canDeleteOrders
        onClicked: deleteOrderClicked(model.orderId)
    }
}

// In Main.qml:
InventoryPage {
    canManageInventory: AuthStore.canManageInventory
    onDeleteProductClicked: function(pid) { logic.deleteProduct(pid) }
}
```

This keeps pages dumb (no direct AuthStore import) and makes permissions testable.

---

## Skill 18: Delete Operations Pattern

The delete flow for any domain follows:

1. **Logic signal** → `logic.deleteOrder(orderId)` / `logic.deleteProduct(productId)` / `logic.deleteStaff(staffId)`
2. **DataModel handler** → validates RBAC role, calls store `deleteX()`, emits feedback signal
3. **Store function** → filters the array, calls `_commit()` (which pushes the single changed/
   removed doc — see Skill 32's write-path note; never a whole-collection `_pushAllToFirebase()`,
   that pattern was a confirmed bug, removed)
4. **UI** → reactive `model` or `Repeater` binding auto-refreshes

```qml
// Store pattern (OrdersStore example):
function deleteOrder(orderId) {
    var arr = _clone()
    for (var i = 0; i < arr.length; ++i) {
        if (arr[i].orderId === orderId) { arr.splice(i, 1); break }
    }
    _commit(arr)
}

// DataModel (RBAC guard + delegation):
function onDeleteOrder(orderId) {
    if (!_hasAnyRole(["owner", "admin", "manager"])) {
        logic.errorOccurred("auth", "Permission denied")
        return
    }
    OrdersStore.deleteOrder(orderId)
    _syncOrdersModel()
    logic.orderDeleted(orderId)
}
```

---

## Skill 19: Profile Settings

**File**: `qml/pages/ProfileSettingsDialog.qml`  
**Purpose**: View/edit the current user's contact details. Reaches `AuthService.updateUserProfile()`.

```qml
ProfileSettingsDialog {
    id: profileDlg
    onProfileSaved: {
        successMessage = "Profile updated"
        successToastTimer.restart()
    }
}

// Open from anywhere:
Button { onClicked: profileDlg.open() }
```

The dialog auto-populates from `AuthStore` on `onOpened`, and writes back via `AuthService.updateUserProfile(phone, address, city, country, postalCode)`.

---

## Skill 20: Connections in Singletons (Critical Constraint)

**`Connections {}` cannot be used inside a `pragma Singleton` `QtObject` root.** This causes a runtime `Cannot assign to non-existent default property` error, which crashes the entire singleton chain.

**WRONG (crashes)**:
```qml
// SalesStore.qml
pragma Singleton
QtObject {
    Connections {   // ← INVALID in QtObject
        target: OrdersStore
        function onRevisionChanged() { _rebuildData() }
    }
}
```

**CORRECT (property binding watcher)**:
```qml
pragma Singleton
QtObject {
    property int _ordersWatcher: OrdersStore.revision
    on_OrdersWatcherChanged: _rebuildData()
}
```

`Timer {}`, `Rectangle {}`, and other visual/non-visual Item types also cannot be used as children of `QtObject`. Only other `QtObject`-derived non-visual types and plain property/signal/function declarations are valid.

---

## Skill 21: India Compliance — Two-Tier Data Model

**Design**: `docs/superpowers/specs/2026-06-06-india-compliance-roadmap-design.md`
**Agent**: Compliance & Audit Agent (`AGENTS.md` §8)

The app is legally part of customers' "books of account" under Indian law. Compliance data is split
into two tiers — get this wrong and you break MCA Rule 11(g) / CGST 56(8).

| Tier | Collections | Who writes | Client rules |
|---|---|---|---|
| **Ledger (immutable)** | `audit_log`, `transactions`, `stock_batches`, `stock_movements` | **Only** the Cloud Functions gateway (Admin SDK) | `allow read: if isMember; allow write: if false` |
| **Working (mutable)** | `inventory`, `orders`, `staff`, `suppliers` | Client via gateway | read/write per RBAC |

**Rule**: a page/store **never** writes the ledger tier directly. It calls the gateway, which writes
the working doc **and** appends the ledger entry atomically.

```js
// CORRECT — route the mutation through the gateway (P0 onward)
Gateway.recordMutation("inventory", productId, "update", beforeSnapshot, afterSnapshot)

// WRONG — direct client write to a ledger collection (rules reject it; breaks immutability)
FirebaseService.put("audit_log/" + id, entry, null)
```

`TransactionStore` and `StockBatchStore` are **read models** over the ledger — read from them freely,
but they no longer own writes once P0 lands.

**Current status (updated 2026-07-29):** all working-tier stores call the gateway, and
`Gateway.mode` now defaults to `"gateway"` (flipped 2026-07-29, `649046d`) — Cloud Functions +
the locked Firestore rules are deployed and confirmed working. `audit_log` entries are now
actually being written for every `recordMutation`/`recordMutations` call. Whether `runCutover`
(the one-time ledger wipe / stock zero-out) was also run as part of this rollout was not
independently confirmed this session — verify before assuming historical ledger data was reset.
See AGENTS.md §8's "P0 implementation status" for the full picture.

---

## Skill 22: Audit Log Entry Shape

Every books-of-account mutation appends one append-only `audit_log` doc. Never edit or delete one.

```js
{
  entryId, tenantId,
  actorUid, actorRole,            // derived SERVER-side from the verified token — never client-supplied
  action: "create" | "update" | "delete",
  entity: "inventory" | "order" | "staff" | "supplier"
        | "stock_movement" | "consent" | "tos_accept",
  entityId,
  before: {…} | null,             // full V(n-1)
  after:  {…} | null,             // full V(n)
  serverTimestamp,                // NTP-backed, set in the Cloud Function — AUTHORITATIVE
  clientTimestamp,                // forensic compare only
  requestId                       // idempotency
}
```

**Invariants**: no `enable_audit_trail` flag anywhere; `serverTimestamp` wins over `clientTimestamp`;
relabels (e.g. supplier rename) propagate by stable id (`SupplierStore.updateSupplier`), never by
editing historical rows. Note: `TransactionStore.renameParty()` violated this and is **removed in
P0** (dead code, zero callers).

---

## Skill 23: Stock-Movement Taxonomy (CGST 56(2))

Non-sales stock changes need distinct immutable tags — a bare decrement is non-compliant. Use the
`stock_movements` ledger with this `kind` enum:

```
receipt | sale | loss | theft | destroyed | write_off | free_sample | gift | adjustment
```

Each row: `{ id, productId, kind, qty, reason, valueAtCost, batchRef?, serverTimestamp, actorUid }`.
The opening-balance / receipts / supplies / closing-balance register is a **derived read model**
over these rows.

---

## Skill 24: Tax-Identity Fields (HSN / GSTIN)

- **Product `hsnCode`** — string, validated as **4, 6, or 8 digits** (variable-length per turnover
  tier). Empty is allowed for sub-₹1.5cr merchants — validate format only when non-empty.
- **`gstin`** on supplier / order-customer / tenant — 15-char GSTIN with checksum validation.

These are **client-only** (P2) — no gateway needed — so they can ship in parallel with the P0
backend work. Add the field to the store's `_clone()` / normalizer and the relevant dialog
(`AddProductDialog`, `EditProductDialog`, supplier/tenant forms).

---

## Skill 25: Analysis Page — view modes & breakdown charts

**File**: `qml/pages/SalesPage.qml` (the "Analysis" page) + `qml/components/BreakdownBarCard.qml`

The Analysis page has six view modes selected by a `SegmentedPill`:

```
_MODE_VALUE=0  _MODE_PURCHASED=1  _MODE_CURRENT=2  _MODE_REVENUE=3  _MODE_SOLD=4  _MODE_PROFIT=5
```

Each view renders three charts, all via the shared `BreakdownBarCard`:
1. **Main breakdown** (`_breakdown`) — time series (Revenue/Sold/Purchased), top-N (Value/Profit), or stock-health (Current).
2. **By category** (`_breakdownByCategory`).
3. **By supplier** (`_breakdownBySupplier`).

`_rebuildBreakdown()` recomputes all three on any period/view/filter/store-revision change. For
Value/Current the category & supplier maps come from existing `InventoryStore` aggregators
(`valueByCategory`, etc.). For **Profit and Revenue** they come from the event-log aggregator
`InventoryStore.realisedProfitByDimension(field, scope)` / `realisedTotals(scope)` /
`realisedBucketWalk(...)` — one source of truth, scope-aware so the sections honour the active filters
(Skill 29). For Sold/Purchased (unit metrics) they come from `_breakdownByDimension(metric, dim,
ignorePeriod)` → `BreakdownMath.breakdown(...)` (Skill 26). The money metrics inside
`_breakdownByDimension` (revenue/tax/discount) also route through `realisedProfitByDimension`.

**Reconciliation invariant:** the *category* breakdown always sums to the hero `_periodTotal` under
the same filters. The *supplier* breakdown can undercount for pre-FIFO / unresolved-inventory sales
(no supplier lineage) — surfaced via the card's "No supplier data for this period" empty-state.
Category is the safe reconciling axis.

### Using BreakdownBarCard

```qml
import "../components"

BreakdownBarCard {
    title: root._breakdownTitles().category   // per-view title
    model: root._breakdownByCategory          // [{ label, value, fullLabel }]
    currency: root._isCurrency                // ₹ prefix on axis + tips
    barTop: Constants.brand3
    barBottom: Constants.brand2
    chartHeight: dp(180)        // default
    showValueTips: false        // per-bar value caption
    emptyText: ""               // centered message when model is empty
}
```

Pure presentation — it computes its own max and renders gradient bars + a y-axis (max / max÷2 / 0).
It is a plain component (no qmldir entry); `import "../components"` makes it available.

---

## Skill 26: BreakdownMath.js — pure analytics grouping

**File**: `qml/helper/BreakdownMath.js` (`.pragma library` — stateless, no QML/singleton deps)

Groups a metric by a dimension into a `{ key -> number }` map. All inputs are injected, which is
what makes it unit-testable headlessly (Skill 27).

```qml
import "../helper/BreakdownMath.js" as BreakdownMath

var win = BreakdownMath.intersect(
            BreakdownMath.periodWindow(_period, new Date()),  // period [from,to)
            _dateWindow())                                    // date-filter [from,to) or null
var byCat = BreakdownMath.breakdown({
    metric: "revenue",          // "revenue" | "sold" | "purchased"
    dim: "category",            // "category" | "supplier"
    orders: OrdersStore.orders, // revenue source
    entries: TransactionStore.entries, // sold/purchased source
    window: win,                // null = unbounded
    channel: "", staffId: "", category: "", supplierId: "",  // "" = no filter
    productCategory: { productId: category, ... },   // lookup maps (injected)
    supplierName:    { supplierId: name, ... }
})
```

- `periodWindow(idx, now)` — Day(0, today) / Week(1, Mon–Sun) / Month(2) / Year(3) → `{from,to}`.
- `intersect(a, b)` — `[from,to)` intersection; `null` = unbounded; both `null` → `null`.
- Category keys fall back to `"(uncategorised)"`; supplier keys: `""` → `"Unknown"`, unknown id → `"(removed)"`.

On the page, wrap the result with `_topNFromMap(map, 8)` to get chart-ready `[{label, value, fullLabel}]`.
The page method `_breakdownByDimension(metric, dim, ignorePeriod)` builds the opts bundle from live
filter state; pass `ignorePeriod=true` for the export (filter-scoped totals, not single-period).

---

## Skill 27: QML unit tests (qmltestrunner)

**Files**: `tests/tst_*.qml` (e.g. `tests/tst_BreakdownMath.qml`)

Test **pure logic** — the `.pragma library` JS helpers. Page-level QML can't load headlessly (needs
the full Felgo `App` context), so keep testable math in a pure library and test that.

```qml
import QtQuick
import QtTest
import "../qml/helper/BreakdownMath.js" as BM

TestCase {
    name: "BreakdownMath"
    function test_revenue_category_sum_equals_supplier_sum() {
        var byCat = BM.breakdown({ metric:"revenue", dim:"category", /* ...fixtures... */ })
        var bySup = BM.breakdown({ metric:"revenue", dim:"supplier", /* ...fixtures... */ })
        compare(_sum(byCat), _sum(bySup))   // reconciliation invariant
    }
}
```

Run headlessly (set the two `QT_*` vars — the runner is silent without them on this box):

```bash
QT_FORCE_STDERR_LOGGING=1 QT_LOGGING_TO_CONSOLE=1 \
  PATH="/c/Felgo/Felgo/mingw_64/bin:$PATH" \
  "C:/Felgo/Felgo/mingw_64/bin/qmltestrunner.exe" -platform offscreen -input tests/tst_BreakdownMath.qml
```

`tests/` lives OUTSIDE `qml/` so it is not packaged into the app, and there is no CMake test target —
the runner executes the `.qml` directly. `Object.assign` is available in the engine (Qt 6.8).

---

## Skill 28: Order adjustments, KPI derivation & multi-sheet export

**Files**: `qml/helper/OrderMath.js`, `qml/model/DataModel.qml`, `qml/model/SalesStore.qml`,
`qml/model/InventoryStore.qml`, `qml/pages/SalesPage.qml`, `src/XlsxService.cpp`,
`qml/model/OrderChannelStore.qml`, `qml/model/CategoryStore.qml`

Lessons baked in after the device-bug pass — follow these to avoid re-introducing fixed defects:

- **Revenue = net, everywhere.** Subtotal − discount, **tax excluded**. `SalesStore` KPIs
  (`totalRevenue`/`totalOrders`/`activeCustomers`) are **derived** from `OrdersStore` via
  `_rebuildDerivedData` (sum `OrderMath.allocate(o).totals.net` over completed orders) — never an
  independently-persisted running tally. Currency formatters use `maximumFractionDigits: 1` so a
  fractional discount (₹4.5) reconciles with the total instead of rounding to ₹5.

- **Reopening a completed order must reverse it.** `DataModel.onUpdateOrder` calls
  `_reverseCompletedOrder` (restore batches + product.stock, append a negating `return` event,
  reason `"reopened"`) BEFORE persisting and clears `consumption[]`. Reversal reads lineage, so it
  must run before any updateOrder that strips it. Re-completing is then a clean fresh deduction.

- **`price_adjust` event spreading.** An order-wide discount edit has `productId:""`; a per-line
  modify has a real productId but empty `consumption[]`. For the supplier/category/product axes use
  `OrderMath.spreadOrderDelta(order, total, dim, categoryOf)` (order-wide) and
  `OrderMath.spreadLineDeltaBySupplier(order, productId, total)` (per-line) so the delta nets across
  REAL keys, not a bogus "(unspecified)"/"Unknown" row. `dim` accepts `"supplier"` AND `"supplierId"`
  (callers pass the field name — a mismatch silently falls through to the product branch).

- **Added units on a completed-order adjust** are booked as a SEPARATE sale event carrying the
  product's CURRENT tax (`taxable`/`taxPercent` from inventory); the original completion event is
  immutable. A single order line stores one tax rate, so a mixed-rate line is correct in the event
  ledger/reports but the order-line summary shows the original rate (known display limitation).

- **Multi-sheet Analysis export.** `XlsxService.writeAnalysisWorkbook(sheets, name)` writes ONE
  workbook with one sheet per report view; `SalesPage.buildAnalysisWorkbook()` builds the payload by
  briefly switching `_viewMode`/`_profitMode` and reusing `buildAnalysisExport()` per view. Sheet
  names are sanitized + de-duped server-side (≤31 chars, no `:\/?*[]`).

- **Config stores** (`OrderChannelStore`, `CategoryStore`) persist to Firestore under
  `config/{orderChannels|categories}` (tenant-scoped) AND cache to QSettings, with exactly one pinned
  default (`setDefault`; `setLastUsed` is a back-compat alias). Re-synced on `onTenantContextReady`.
  Picker dropdowns bind `model:` directly — never reassign `.model` imperatively (freezes the binding).

- **`ActivityLog`** is Firestore-backed (`activity_log`, tenant-scoped) and re-syncs on login so
  non-order activity survives sign-out; `clear()` stays an in-memory-only sign-out wipe.

- **Desktop file import.** The Felgo desktop picker returns a malformed 2-slash `file://C:/…` URL;
  `ImportPreviewDialog._toFileUrl` normalizes any `file:` URL to a valid `file:///C:/…`. Only
  `content://` (Android) is routed through `NativeFile.toReadablePath` — a desktop path through its
  QUrl round-trip mangles the drive letter.

---

## Skill 29: RealisedMath.js — one source of truth for realised money

**File**: `qml/helper/RealisedMath.js` (`.pragma library`, `.import`s `OrderMath.js`). The single home
for REALISED money aggregation over the immutable transaction event log. Pure, headless-testable
(`tests/tst_RealisedMath.qml`).

**The rule it enforces (SITE 5):** the Analysis Revenue hero, the export Totals block, the Revenue
period bins, and every realised by-dimension section all aggregate the **immutable event log** — NEVER
the live order via `OrderMath.allocate`. The live order is mutated by returns/discount edits
(`OrdersStore.applyAdjustment` rewrites `o.products`), so allocating it double-counts. Reading the
ledger (sale + return + price_adjust rows) nets adjusted orders correctly, so Revenue and Profit views
reconcile to the same number.

```qml
import "../helper/RealisedMath.js" as RealisedMath
// scope mirrors _passesCrossFilters: { window:{from,to}|null, channel, staffId, category, supplierId }
var rows = RealisedMath.byDimension("supplierId", entries, scope, lookups) // {key->{revenue,cogs,profit,tax,discount,margin}}
var t    = RealisedMath.totals(entries, scope, lookups)                    // {gross,discount,net,tax,cogs,profit}
var bins = RealisedMath.bucketWalk("net", periodIdx, entries, scope, now, lookups) // "net" | "profit"
var named = RealisedMath.nameMerge(rows, function(id){return nameOf(id)}, "Unknown")
```

- **Invariant (locked):** for any scope, `Σ byDimension(any field) == totals == Σ bucketWalk`. New
  tests must assert it. The `tst_RealisedMath` reconciliation cases exist for exactly this.
- **Stamped-only / fail-closed (SITE 4):** reads `e.net/e.tax/e.discountShare`; a missing `net`
  contributes **0**, never re-allocates the live order.
- **Cent-exact splits (C/D):** multi-batch FIFO uses remainder-to-largest; `gross = round(net+disc)`
  once.
- **price_adjust under a supplier filter** is excluded from BOTH `totals` and `bucketWalk` (no clean
  supplier lineage) so the invariant holds; with no supplier filter it's spread via
  `OrderMath.spreadOrderDelta`/`spreadLineDeltaBySupplier` (SITES 2/3).
- **On the page:** `InventoryStore.realisedProfitByDimension(field, opts)` / `realisedTotals(opts)` /
  `realisedBucketWalk(metric, period, opts)` are thin adapters that inject `entries` + lookups. Build
  `opts` from `SalesPage._realisedScope(periodScoped)` — `true` intersects the selected period (the
  on-screen hero/chart), `false` is the whole filter window (the export sections). `opts` is OPTIONAL
  everywhere; omitting it sums the whole ledger (legacy behaviour).
- **Other extractions:** `OrderMath.refundPerUnit(saleEvent)` (refund returned units at the
  original-sale rate, SITE 6) and `ImportMath.renameSku(sku, addedCount)` (import rename suffix, E).

**Coverage ceiling:** `SalesPage.qml` and the C++ `XlsxService` still can't load under `qmltestrunner`.
The pure libs are fully tested; the page WIRING (which map feeds which `BreakdownBarCard`) and the
xlsx column-writer stay verified by the manual export→unzip→decode→reconcile procedure.

---

## Skill 30: Build-time environments (dev / test / prd)

**Files**: `qml/helper/EnvConfig.js` (`.pragma library`), `qml/model/FirebaseService.qml`,
`CMakeLists.txt`, `main.cpp`, `tests/tst_EnvConfig.qml`

The app talks to an isolated Firestore database per environment, selected at **build time** —
no runtime switcher. Each env is a **named Firestore database in the one project**
(`inventorymanager-48392`, region `asia-south1`, confirmed via `gcloud firestore databases
list` — corrected 2026-07-10 from an earlier wrong `asia-southeast1` assumption); Auth,
Storage, and Cloud Functions are **shared**, and Cloud Functions now target `asia-south1` too
for regional consistency.

**Resolution chain (single source of truth):**

```
PRODUCT_STAGE (CMakeLists.txt)
  → PRODUCT_STAGE_DEF  (target_compile_definitions)
  → APP_STAGE          (engine.rootContext()->setContextProperty in main.cpp)
  → EnvConfig.envForStage(APP_STAGE)  → "prd" | "test" | "dev"
  → EnvConfig.databaseIdForEnv(env)   → "(default)" | "test" | "dev1"
  → FirebaseService.databaseId / .databaseUrl   (every REST call builds off this)
```

| `PRODUCT_STAGE` | env  | database    |
|-----------------|------|-------------|
| `dev`           | dev  | `dev1`      |
| `test`          | test | `test`      |
| `publish`       | prd  | `(default)` |

Note the **env name** (`dev`) and the **Firestore database id** (`dev1`) differ — Firestore
database ids must be >=4 characters, so the 3-char `dev` is invalid and the actual database is
named `dev1`. `databaseIdForEnv` is the only place this divergence lives; never assume env name
== database id.

```qml
// FirebaseService.qml — env resolved once; all get/put/patch/remove switch here.
readonly property string environment: EnvConfig.envForStage(
    (typeof APP_STAGE !== "undefined" && APP_STAGE) ? APP_STAGE : "")
readonly property string databaseId: EnvConfig.databaseIdForEnv(environment)
```

- **Fail-safe = prd:** unknown/empty stage → `envForStage` returns `"prd"` → `(default)` db, so a
  misconfigured/unflagged build never silently hits an empty dev database.
- **Never hard-code `databases/(default)`** anywhere — it bypasses routing. The only acceptable
  `(default)` literal is the `databaseIdForEnv` ternary in `EnvConfig.js`.
- **Pure + headless-tested:** `EnvConfig.js` has no QML deps; `tests/tst_EnvConfig.qml` asserts the
  stage→env→databaseId mapping incl. the fail-safe.
- **Env badge:** `ProfileSettingsDialog` shows a `DEV`/`TEST` pill bound to
  `FirebaseService.environment`, hidden on `prd`.
- **Cloud Functions are env-aware too (done):** all 4 functions (`recordMutation`, `provisionMember`,
  `runCutover`, `computeAnalysis`) resolve their Firestore database **per request** via
  `scopedDb(env)` in `functions/index.js`, mirroring this exact resolution chain (fail-safe to prd
  on unknown/missing `env`). The client sends `env: FirebaseService.environment` in every request
  body — `Gateway.qml` injects it for its 3 endpoints, `AnalysisService.qml` for `computeAnalysis`.
  See Skill 33 for the Cloud Functions side of this pattern.

---

## Skill 31: New Order editable price + Analysis swipe navigation

Two small page interactions added alongside the env work:

- **Editable per-line price in `NewOrderDialog`** — mirrors the `OrderDetailDialog` price field
  (blur/accept commit, plain number while focused, formatted currency otherwise). The helper
  `_setLinePrice(idx, value)` does an immutable `selectedProducts` replace (same shape as
  `_setLineDiscount`), so `_totalsCache` and the `orderCreated` payload pick up the new price with
  no signal/store change. Rejects empty/NaN/negative by keeping the old price.
- **Swipe between Analysis views** — `SalesPage._stepViewMode(dir)` (`dir = -1` swipe-left/prev,
  `+1` swipe-right/next) steps within `_allowedViewModes()` (staff: Current↔Sold; others: all six)
  and clamps at both ends (no wrap). Driven by a `DragHandler { yAxis.enabled: false }` over the
  `AppScrollView` so vertical scroll and control taps pass through; horizontal threshold `dp(60)`.
  Touch-gesture behaviour differs Android vs desktop — device-verify (see the
  `scrollview_touch_freedrag` note).

---

## Skill 32: Paginated reads — `FirebaseService.query()` + `PagingHelper.js`

**Files**: `qml/model/FirebaseService.qml` (`query()`), `qml/helper/PagingHelper.js`,
`tests/tst_PagingHelper.qml`

A plain `FirebaseService.get("collection", ...)` fetches the whole collection in one request.
Firestore's List-Documents endpoint paginates **internally** once a collection crosses an internal
response-size threshold, and `get()` follows `nextPageToken` to still return everything — but for a
collection that's genuinely growing (not just occasionally large), fetching it all in one shot on
every launch doesn't scale. `query()` fetches bounded pages instead:

```qml
FirebaseService.query("inventory", { limit: 50, startAfter: cursor }, function(ok, result) {
    // result = { items, nextCursor, hasMore }
    if (!ok || !result) { /* handle failure, keep already-loaded items on screen */ return }
    items = items.concat(result.items)
    hasMore = result.hasMore
    cursor = result.nextCursor
    if (hasMore) /* auto-page-to-exhaustion, or wait for explicit loadMore() */
})
```

**`opts`**: `{ orderBy, direction ("ASCENDING"|"DESCENDING", default ASCENDING), limit (default 50),
startAfter (opaque cursor from a previous page, omit for the first page) }`.

**The `orderBy` default-field gotcha (important, easy to get wrong):** `query()` defaults to
ordering by Firestore's `__name__` (the document's resource name — always present on every
document, immune to schema drift) when `opts.orderBy` is omitted. **Don't order by an app-level
timestamp/date field unless you've confirmed it's present on literally every existing document.**
Firestore's `orderBy` silently **excludes** documents missing the ordered field from query results
— ordering by a sometimes-missing field reintroduces a truncation-shaped bug, just via a different
mechanism than the original unpaginated-`get()` bug. **The tell:** a defensive `field || ""` /
`field || fallback` fallback already present in a store's existing normalization code is strong
evidence some documents lack that field. This was caught for `SupplierStore.createdAt`,
`OrdersStore.date`, `TransactionStore.timestamp`, and `StockBatchStore.receivedDate` — all four
default to `__name__` instead of the "obvious" timestamp field.

**Auto-page-to-exhaustion vs. explicit `loadMore()`:** all six existing stores
(`InventoryStore`/`StaffStore`/`SupplierStore`/`OrdersStore`/`TransactionStore`/`StockBatchStore`)
currently auto-page to exhaustion — full local data, same app behavior as a plain fetch-everything
store, just pagination-safe fetch mechanics (see `docs/superpowers/specs/
2026-07-06-scale-reads-writes-analytics-design.md` §3.1 for why: several of these stores are read
directly by correctness-critical logic — FIFO consumption, Dashboard KPIs, import dedup, the live
Analysis page — that assumes the complete local set today; a "recent window" would silently
miscompute those, not just under-display a list). A genuine windowed/on-demand-`loadMore()` UI is
possible for any of these but isn't built yet — that's deferred, unscheduled future work (same spec,
§9 Phase 3).

**`PagingHelper.js`** (`.pragma library`, pure, no QML deps — same convention as `BreakdownMath.js`):
`mergePage(existingItems, newItems, limit) -> {items, hasMore}` and `cursorFrom(items, orderByField)
-> value|null`. `query()` uses these internally (over-fetches `limit+1` and trims, so `hasMore` is
exact at the page boundary — never guessed from "got a full page back").

**Write side — the matching gotcha:** pagination fixes the READ side. The equivalent write-side
bug (a store rebuilding its *entire* collection into one bulk `:commit` on every single-record
change) is a different, separately-fixed problem — see Skill 12's `putMany()` and the same design
spec's §2.2 audit. Don't assume a store using `query()` correctly also means its writes are safe;
check both independently.

---

## Skill 33: Cloud Functions env-awareness — `scopedDb(env)`

**File**: `functions/index.js`

Every Cloud Function (`recordMutation`, `provisionMember`, `runCutover`, `computeAnalysis`) resolves
its Firestore database **per request**, not from a module-level global:

```js
const DATABASE_ID_FOR_ENV = { dev: "dev1", test: "test", prd: "(default)" };

function scopedDb(env) {
    const databaseId = DATABASE_ID_FOR_ENV[env] || DATABASE_ID_FOR_ENV.prd;  // fail-safe to prd
    return getFirestore(admin.app(), databaseId);
}

exports.someFunction = functions.onRequest({ region: "asia-south1", cors: true }, async (req, res) => {
    const body = req.body || {};
    const db = scopedDb(body.env);              // <-- parse body FIRST, before anything needing db
    const ctx = await deriveContext(db, decoded.uid);  // deriveContext takes db explicitly
    // ...
});
```

**Why this exists:** a Cloud Functions deployment is shared across dev/test/prd (Skill 30 — Auth,
Storage, and Cloud Functions are shared; only the Firestore database differs per env), so a Cloud
Function has no way to know which database to use except being told. Before this, `admin.firestore()`
was called once at module load with no `databaseId`, meaning every Cloud Function always read/wrote
the `(default)` (prd) database regardless of which env the calling client was built for — confirmed
in the actual deployed code, not hypothetical.

**Client side:** every request body includes `env: FirebaseService.environment`. `Gateway.qml`
injects it into all 3 of its outgoing bodies (`_send`/`recordMutation`, `runCutover`,
`provisionMember`) in one place, so no caller (a store, `AuthService.qml`) needs to remember to add
it. `AnalysisService.qml` does the same for `computeAnalysis`.

**Constrained enum, not a free-form string:** `scopedDb` maps exactly 3 known values, never trusts an
arbitrary client-supplied database id — a malformed/malicious `env` value just falls back to prd via
`DATABASE_ID_FOR_ENV[env] || DATABASE_ID_FOR_ENV.prd`, same fail-safe philosophy as `EnvConfig.js`'s
`envForStage`.

**`deleteCollection(db, path)` and `deriveContext(db, uid)`** both take `db` as an explicit first
parameter (not a closure over a shared global) for the same reason — whichever database a given
request is scoped to must flow through consistently to every read/write that request makes.

---

## Skill 34: `computeAnalysis` — ported math + shared-fixture parity

**Files**: `functions/index.js` (`computeAnalysis` export), `functions/lib/{orderMath,realisedMath,
breakdownMath}.js`, `functions/test/{realisedMath,breakdownMath}.test.js`,
`functions/test/fixtures/*.js`, paired QML tests `tests/tst_{RealisedMath,BreakdownMath}
ParityFixtures.qml`

`computeAnalysis` runs Revenue/Profit/Sold/Purchased aggregation server-side instead of requiring the
full transaction ledger resident in QML. It reuses the **same math** as the client — but "reuses"
means *ported*, not literally shared: `qml/helper/{OrderMath,RealisedMath,BreakdownMath}.js` use
QML's `.pragma library` + `.import`, which aren't valid Node/CommonJS syntax. The Node versions in
`functions/lib/` have byte-identical function bodies, only the module boilerplate differs
(`require`/`module.exports` instead of `.pragma library`/`.import`).

**Parity is proven by shared fixtures, not file identity.** Since there are now two copies of the
same logic, drift between them is the risk. `functions/test/fixtures/*.js` holds scenario data
lifted directly from already-verified cases in `tests/tst_RealisedMath.qml`/`tst_BreakdownMath.qml`
(not invented fresh) — run against the Node port via `functions/test/*.test.js` (`node:test`, `cd
functions && npm test`), **and** manually mirrored (same literal data, not loaded from a shared
file — QML has no established pattern in this repo for reading an external JSON file synchronously
in a test) into paired QML test files that assert the same expected values against the QML
original. **If you change a scenario in one fixture file, change it in its pair too** — the paired
files say so in their header comments.

**Request contract** (see `docs/superpowers/specs/2026-07-06-scale-reads-writes-analytics-design.md`
§6.5 for the full spec): `{ env, period, viewMode, dims, scope, periodScoped }` →
`{ totals, byDimension, bucketWalk }`. `env` per Skill 33. Reads the tenant's `transactions`/
`orders`/`inventory`/`suppliers` via a Firestore-`orderBy(__name__)`-paginated internal loop
(`readAllPaged`, ≤500 docs/page — never one unbounded query), then runs the ported math.

**Honest scope note (also in the code):** reads are paginated, but the result is still one
in-memory array by the time `RealisedMath`/`BreakdownMath` run — those functions take a full
`entries` array, same contract as the QML originals; no streaming/incremental rewrite was
attempted. This still fixes the actual failure mode (an unbounded read tripping Firestore's
response-size limits) and moves the memory burden from a phone to a Cloud Function with far more
headroom. A true streaming version is a possible future refinement, not required for this to be
useful today.

**Not yet wired into `SalesPage.qml`.** `AnalysisService.qml` (the client for this endpoint) exists
and works, but `InventoryStore.realisedProfitByDimension`/`realisedTotals`/`realisedBucketWalk` are
still local synchronous `RealisedMath`/`BreakdownMath` calls — cutting `SalesPage.qml` over is **not**
a thin passthrough (those three functions are called synchronously at 15+ sites; `AnalysisService.
compute` is necessarily async), and is deferred as its own separate, undesigned future project. See
the design spec §9.1 before assuming this is a quick swap.

---

## Skill 35: Testable Cloud Functions — `lib/` extraction + dependency injection

**Files**: `functions/lib/{gatewayLogic,cutoverLogic,batchMutationLogic}.js`,
`functions/test/{gatewayLogic,cutoverLogic,batchMutationLogic}.test.js`

`functions/index.js`'s exported handlers (`recordMutation`, `runCutover`, `recordMutationsBatch`)
are thin: parse the request, verify the token, call into a `lib/*.js` function, shape the
response. All the actual decision logic — request validation, the transactional read/write, the
audit_log shape — lives in `lib/`, has **zero Firebase SDK dependency of its own**, and is unit
tested with `node --test` against hand-rolled fakes. No emulator, no real Firestore, no network.

```js
// lib/gatewayLogic.js — db and serverTimestamp are PARAMETERS, not module-level admin.* calls
async function applyMutation(db, params) {
    await db.runTransaction(async (txn) => { /* ... */ })
}

// test/gatewayLogic.test.js — a fake satisfying just the .doc()/.runTransaction() shape used
function makeFakeDb(existingAuditPaths) {
    const writes = []
    return { writes, doc(path) { return { path } }, async runTransaction(fn) { /* ... */ } }
}
```

**Why this matters beyond style**: this pattern is what makes P0's compliance logic (which is
exactly the code you most need to trust) actually verifiable in a plain CI runner or a sandbox
with no Google Cloud network access — see the 2026-07-11 checkpoint, where this caught two real
bugs (a collapsed error-code distinction in `runCutover`, and a test fixture using an
unregistered entity) before either shipped.

**When adding a new entity or Cloud Function to the gateway**: put the decision logic in `lib/`
first, write its test first (watch it fail on the missing module — this is the actual Iron Law,
not a suggestion), then wire `index.js` to call it. Don't add logic directly to an `exports.*`
handler if it can be expressed as a pure/injected function instead — untestable-by-construction
compliance code is a standing liability, not a shortcut.

**Batch-mutation cap (`batchMutationLogic.js`)**: `MAX_BATCH_SIZE = 200` — not from the spec (P0's
`recordMutation` contract is singular only; batch was added 2026-07-11 for
`OrdersStore.approveAllPending`). Each item is 2 writes (working doc + audit_log), so 200 items =
400 writes/transaction, safely under Firestore's ~500-write transaction ceiling. A caller needing
more must split into multiple `recordMutations` calls client-side — atomicity holds within each
chunk, not across chunks. This is a documented trade-off; don't raise the cap without re-deriving
the arithmetic against Firestore's actual limit.

## Skill 36: Async write sequencing — single-flight, locking, CAS, and atomic deltas

**Files**: `qml/model/{OutboxStore,Gateway,LockManager,OrdersStore,InventoryStore,StaffStore,
SupplierStore,StockBatchStore}.qml`, `functions/lib/{gatewayLogic,lockLogic}.js`, `firestore.rules`,
full design: `docs/superpowers/specs/2026-07-29-async-write-sequencing-design.md`, review:
the 2026-08-06 code review (never committed)

Four related but distinct correctness mechanisms, easy to conflate — know which one actually
fixes which bug before reaching for any of them:

**1. Single-flight-per-record (`OutboxStore`)** — fixes a device racing its OWN sequential writes.
`enqueue()` coalesces a second call for the same `entity+entityId` into an existing NOT-in-flight
item (keeps earliest `before`/`action`, takes latest `after`); if the existing item IS in flight,
the new call is held separately rather than mutating a payload already on the wire. Client-only,
no server involvement, no deploy risk.

**2. Pessimistic locking (`LockManager` + `acquireLock`/`releaseLock`)** — fixes wasted work: lets
a second device find out a record's being edited BEFORE doing any work, not after. A lock is just
another Firestore document (`locks/{entity}_{entityId}`), acquired/released via the same
transaction primitive as everything else — no custom mutex machinery. TTL (90s) + client renewal
heartbeat (30s) means an abandoned/crashed session self-heals via expiry; there is no cleanup job
and there shouldn't need to be one. Gates the EDIT entry point only (entering edit mode / opening
directly into it) — never a plain view, reads are always unrestricted.

**3. Server-side compare-and-swap (`applyMutation`'s CAS check)** — the actual correctness
backstop for whole-record writes, independent of whether locking "worked": rejects if the record's
current server state doesn't match the mutation's claimed `before`. With locking in place this
should fire rarely — if it fires often, that's a signal locking isn't actually being acquired
somewhere it should be, not a reason to remove the check. **The client half matters just as much as
the server half** (see the 2026-08-06 section below): a server that correctly rejects a stale write
is only a real backstop if the client actually stops retrying it and reconciles — `Gateway.
mutationConflicted(entity, entityId, current)` is that other half, and every store that calls
`recordMutation` needs to be connected to it, not just the one or two that happen to get exercised
in testing.

**4. Atomic server-side deltas (`applyDelta`, `Gateway.recordDelta`)** — a DIFFERENT mutation kind
for quantity fields, not a CAS variant. Reads the current value INSIDE the transaction and computes
`current + delta`, so it's correct regardless of what else touched the doc concurrently — two
legitimate concurrent stock deductions on the same product both apply. `floors` (reject) vs
`clamps` (cap and still succeed) — pick based on the caller's actual business rule
(`InventoryStore.deductStock` rejects for order completion, `completeImportedOrder` clamps because
its whole point is "complete anyway, report the shortfall"). **Don't use CAS/locking for a
quantity field a delta could handle instead** — whole-record CAS on a stock field would spuriously
reject two perfectly-compatible concurrent decrements; that's not a conflict, it's ordinary
concurrent business, and rejecting it is a correctness regression, not caution.

```js
// gatewayLogic.js — the actual bug that motivated #4: computing a new value
// from a possibly-stale LOCAL read is unsafe no matter how carefully it's
// guarded client-side. The fix reads inside the SAME transaction that writes:
async function applyDelta(db, params) {
    return db.runTransaction(async (txn) => {
        const current = (await txn.get(workingRef)).data()
        const next = (current[field] || 0) + params.deltas[field]   // computed HERE, not client-side
        txn.set(workingRef, Object.assign({}, current, { [field]: next }))
    })
}
```

**A subtlety that cost a genuine near-bug**: naive "coalesce a queued mutation into an existing
item" (mechanism #1) is unsafe if it doesn't distinguish QUEUED from IN-FLIGHT — merging into an
item whose payload was already serialized onto an outbound request silently discards whatever the
merge was supposed to add, once that in-flight request's own completion handler removes the
(now-corrupted) entry by its original requestId. `OutboxStore.markInFlight(item)`/`clearInFlight(item)`
take the item object itself (not a requestId) specifically to sidestep a related bug: looking an
item back up by requestId AFTER `markSent` has already deleted it silently leaks the in-flight key
forever.

**Test-tooling note**: `functions/test/gatewayLogic.test.js`'s fake Firestore double
(`makeFakeDbWithData`) tracks real document DATA per path, not just existence — needed once
`applyMutation`/`applyDelta` actually read current state to decide anything. The original
`makeFakeDb` (existence-only, Skill 35's example above) is still fine for logic that never reads
before writing, but silently breaks anything that does (caught this converting 2 pre-existing
`applyMutation` tests when adding the CAS check — they used `makeFakeDb` with a non-null `before`,
which read as a false conflict once the function started actually checking current state).

**Two real bugs found post-implementation (2026-07-30), both worth internalizing as patterns, not
just as one-off fixes:**

1. **Never let "the request failed" and "the server decided no" share a code path.** The original
   `LockManager.acquire`/`Gateway._sendDelta` treated any non-2xx HTTP response as a genuine server
   decision. An undeployed Cloud Function's 404 has no real body — but the code couldn't tell that
   apart from a real `409 someone-else-has-this`, so a lone tester saw "someone else is editing
   this" with nobody else on the system. The fix pattern: a real decision from YOUR OWN code is
   only ever valid JSON matching YOUR OWN response envelope (here, a boolean `ok` field) — anything
   else, regardless of HTTP status number, is infrastructure noise and must never be presented to a
   user as a business outcome. Extract this as a pure `_classify*Response(status, body)` function
   so it's unit-testable without a mock HTTP layer (see `_classifyDeltaResponse`/
   `_classifyAcquireResponse`).

2. **Whole-record CAS is only as safe as your create-vs-reconstruct symmetry.** `OrdersStore`'s
   `_clone()` (used to build `before` for every update) had a field whitelist that DIDN'T match
   `addOrder`'s create payload — `adjustments` got silently added by `_clone()`'s defaulting,
   `updatedAt` got silently dropped since `_clone()`'s whitelist never listed it. Every clone after
   creation reshaped the local cache away from the real Firestore document, so `applyMutation`'s
   CAS check would reject a completely ordinary single-user edit as a false conflict — not a rare
   race, close to guaranteed on the second touch of any record. **The lesson generalizes past
   orders**: any store with a reconstructing `_clone()`-style function (explicit field list with
   defaults) needs that list to be IDENTICAL to what its create function sends — extract one
   `_normalizeX(raw)` function and use it in both places, don't maintain two field lists that have
   to be kept in sync by hand. Stores that instead build `before`/`after` via a plain shallow copy
   of the live array element (`arr.slice()` + `Object.assign`) — `SupplierStore`, `StockBatchStore`
   — are structurally immune to this specific bug, since there's no separate defaulting step that
   can diverge from creation. When auditing a store for this, check which pattern it uses first;
   only the reconstructing kind needs the create/clone symmetry check at all. **Caveat added
   2026-08-10, see Skill 37**: "shallow copy" immunizes against *this* bug (create/clone field-list
   drift) but is not a general safety property — `Object.assign` only copies top-level fields, so a
   shallow-copied `before` still shares any nested array/object by reference with `after`, and stays
   vulnerable to a *different* bug if that nested field is later mutated in place rather than
   reassigned. `OrdersStore.applyAdjustment` was exactly this: shallow-copy-immune to the bug above,
   but not to the one Skill 37 covers.
**2026-08-06: full code review + fix round.** A dedicated review of the whole feature (`docs/
superpowers/specs/2026-08-06-async-write-sequencing-code-review.md`, 8 Critical + 5 Important
findings) found the design was individually correct in every piece but had never actually been
wired end-to-end — several mechanisms above were server-tested but client-inert, or converted for
one caller and silently not another. All 8 Critical findings are now fixed (`fix/
async-write-sequencing-review-fixes` branch). Patterns worth internalizing, not just the specific
bugs:

1. **A mechanism "existing" server-side and being "wired up" client-side are two different claims
   — verify both separately.** Component 3's CAS check (#3 above) was fully implemented and
   unit-tested in `gatewayLogic.js`, but `Gateway._send`/`_sendBatch` never actually handled a 409
   conflict response — it fell into the exact same retry-forever bucket as a plain network
   timeout, defeating the entire point of the backstop. Fixed with a narrow, deliberately-scoped
   `_parseMutationConflict(status, responseText)` (pure, unit-tested) that only special-cases the
   specific `409 + conflict:true` shape — every OTHER failure (400/401/403/5xx/network error) keeps
   going through the existing retry path unchanged, since those might genuinely resolve on retry
   (token refresh, transient infra) where a real conflict never will. Then wired
   `Gateway.mutationConflicted(entity, entityId, current)` into **every** store that calls
   `recordMutation` (`OrdersStore`, `InventoryStore`, `StaffStore`, `SupplierStore`,
   `StockBatchStore`) — each patches its local array for that `entityId` from `current` (removing
   it if `current` is null — deleted elsewhere) and shows a `Toast`, except `StockBatchStore`,
   which patches silently since batch writes are an internal accounting side effect of an action
   the user already got feedback on elsewhere.

2. **"Converted caller X and Y" in a checkpoint is a claim to re-verify, not a fact to inherit.**
   The prior checkpoint asserted `InventoryStore.deductStock`/`restock` were both converted to
   `recordDelta` (#4 above) — only `deductStock` actually was; `restock` (and, found during this
   fix, `creditStockNoBatch`, same bug) were still computing the new stock value from a local
   snapshot and sending it via the old whole-record CAS path. `grep -rn "recordDelta(" qml/` is the
   fast way to independently confirm a delta-conversion claim rather than trusting prose about it.

3. **A "reject on rejection" delta path needs the SAME care about what already ran before it as a
   "reject on rejection" mutation path does.** `StockBatchStore.consumeFifo`/`topUpOldest` run
   synchronously and unconditionally, before the corresponding `deductStock` delta call resolves,
   in both `_tryCompleteOrder` and `_tryAdjustOrder`. On a genuine rejection (the exact scenario
   `floors` exists to produce), the FIFO batches had already been decremented with no rollback.
   Fixed by calling the already-existing `StockBatchStore.restoreFifo` on every already-touched
   batch when the delta fails — no new primitive needed, the returns flow already had one for
   exactly this purpose. **Left open, flagged rather than silently expanded into**: when one line
   item's delta succeeds and a sibling's fails, the successful line's `product.stock` delta stays
   applied even though the whole order reports failure — a partial-completion gap beyond FIFO,
   needing a compensating delta call, out of scope for the FIFO-specific fix.

4. **A sibling function needs the SAME fix as its twin, not just a similar one.** The 2026-07-30
   `_classify*Response` fix (lesson 1 above) was applied to `_classifyDeltaResponse` but
   `LockManager._classifyAcquireResponse` never got the equivalent status-range check — it treated
   every well-formed `{ok:false}` body as `"denied"` regardless of status, so a 400/401/403/500
   (none of which mean "someone else holds this lock") produced a fabricated "someone else is
   editing this" message. When a bug's fix pattern applies to more than one function, grep for
   every function that shares the pattern, not just the one that was reported.

5. **`firestore.rules` needing a lockdown and `firestore.rules` HAVING a lockdown are two different
   git commits — check the actual diff, not just the design doc's intent.** The design doc called
   for `locks/**` to be denied to clients the same way `audit_log`/`transactions`/etc. are — this
   was never actually done; `git log` confirmed the rules file was untouched across the entire
   13-commit branch. Fixed with a new `isServerOnlyCollection` tier, distinct from the existing
   `isLedgerCollection` tier: the ledger tier is readable-but-write-locked (clients display that
   data), `locks` needs BOTH denied since no client ever has a legitimate reason to touch it.
   **Subtlety worth remembering**: Firestore grants access if ANY matching rule allows it — the
   generic wildcard fallback's `allow read` line isn't gated by `isLedgerCollection` at all, so
   adding a name to that list alone would NOT have blocked reads. The fallback's read rule needed
   its own explicit carve-out.

6. **A "fix by consolidating two duplicate functions into one" commit needs the same scrutiny as
   any other fix.** `OrdersStore._normalizeOrder` existed as two drifted-apart copies (the root
   cause of lesson 2's bug above); consolidating them into one was the right instinct, but the
   merge read `inv.consumption` (the just-looked-up inventory/product record, which never has a
   `consumption` field) instead of `lp.consumption` (the order line itself) — silently wiping FIFO
   lineage on every order, and crashing with a TypeError whenever a line's product was deleted from
   inventory (`InventoryStore.getById` returns `null`; `null.consumption` throws). The existing
   `tests/tst_OrdersStore_normalization.qml` (added specifically for the OTHER bug this same commit
   fixed) caught this by accident, via an unseeded `InventoryStore` in its test fixture — not by
   design. Two explicit regression tests were added for both failure modes so it's no longer an
   accident that this is covered.

**Still genuinely open after the 2026-08-06 round** (Important-severity findings, not Critical —
tracked, not silently dropped): none — see 2026-08-08 below. All five were closed, plus the two
new/known gaps also tracked here (StockBatchStore recordDelta conversion, ConfirmReturnSheet
lock-span) and one more discovered mid-round (partial-multi-line-completion, lesson 3 above).

**2026-08-08: round 2 — I1–I4 + 3 known/new gaps, all closed** (`fix/
async-write-sequencing-review-fixes` branch, design doc: `docs/superpowers/specs/
2026-08-08-review-round2-design.md`). Scoped via `/superpowers:brainstorming` — Taher was shown the
real blast radius of the StockBatchStore option (5 call sites, 3 with retry-loop coupling) before
choosing the full rewrite over the smaller mechanical-swap alternative. New patterns worth
internalizing, distinct from the 2026-08-06 lessons above (see there first — several round-2 bugs
are second instances of those same lesson categories, cross-referenced rather than re-derived):

1. **`floors` and `clamps` are not interchangeable "don't go negative" options — they have opposite
   failure semantics, and picking wrong quietly reintroduces the attribution gap you're trying to
   close.** `floors` on `applyDelta` REJECTS the whole delta if it would cross the floor (ok:false,
   zero applied) — the delta either fully lands or doesn't happen at all, no partial state.
   `clamps` caps the result at the boundary and still succeeds — a partial amount can silently
   apply. `StockBatchStore.consumeFifo`'s async rewrite deliberately uses `floors`, not `clamps`,
   specifically because exact-or-nothing per batch is what makes the returned `consumption[]`
   trustworthy — with `clamps`, a successful response could still mean "less than planned was
   actually taken," reintroducing ambiguity about which batch really contributed what.

2. **(Second instance of the 2026-08-06 lesson 2 pattern — "verify caller-conversion claims,
   don't inherit them.")** The round-2 design doc scoped `completeImportedOrder`'s `consumeFifo`
   conversion as "simpler — no failure path." That was true for the failure-handling logic, but
   missed that the function had a synchronous `return {ok, understocked}` contract its
   `ImportPreviewDialog` caller depended on in a tight loop — converting the function to async
   forced restructuring that loop too. **A function's own body being simple doesn't mean its
   conversion is small — check what its RETURN VALUE'S caller does with it before scoping.**

3. **A "hand off ownership" fix needs the actual event ordering traced, not assumed.** First
   instinct for the `ConfirmReturnSheet` lock-span gap was having the sheet re-acquire its own
   lock in `openFor()` — simpler, self-contained. Wrong: `openFor()` runs SYNCHRONOUSLY, inside the
   same call stack as `OrderDetailDialog._save()`'s `adjustRequested` handler, which fires BEFORE
   `dlg.close()` on the next line. A re-acquire there would resolve, then `OrderDetailDialog`'s own
   release (fired moments later by `close()`) would delete the SAME lock document the re-acquire
   just claimed — the two are both async network calls racing on one doc, and there's no ordering
   guarantee release loses. Fixed with an explicit handoff flag instead (`_lockHandoffPending`) so
   the original owner's `onClosed` skips its release rather than relying on a second acquire
   winning a race it might not win. **When two components both touch the same server-side
   resource across an async boundary, trace the actual call-stack ordering before assuming a
   "simpler" independent-acquire design is safe.**

4. **(Second instance of 2026-08-06 lesson 1 — "existing" and "wired up" are different claims.)**
   The Cloud Function endpoint (`functions/index.js`'s `recordMutationsBatch`) was calling
   `applyMutationsBatch` and discarding its return value entirely, always sending `200 {ok:true}`
   regardless of what the transaction did. Adding the CAS check itself (I1) would have been
   silently inert without also fixing this — the transaction would correctly refuse to write, but
   the client would be told it succeeded, which is WORSE than doing nothing (a caller that thinks
   an import landed when it didn't is a worse bug than the original no-CAS-check gap). Grep for
   every place a function's result is called and check whether the CALLER actually branches on it,
   not just whether the function itself returns something meaningful.

5. **A fake DB double built for one query shape breaks silently once the code starts reading a
   DIFFERENT ref.** `batchMutationLogic.test.js`'s `makeFakeDb` only ever modeled `auditRef`
   existence (all `applyMutationsBatch` needed to check before I1). Adding the CAS check meant
   reading `workingRef`s too — the existing 5 tests would have started reporting false conflicts
   (fake working docs "don't exist" by default, but `validItem()`'s fixture `before` claims
   `{status:"pending"}`) had the fake not been extended to model working-doc state and the existing
   tests updated to pass matching state. Same root pattern as the 2026-07-30 `makeFakeDbWithData`
   note above — a fake that's "good enough" for what the code currently reads needs re-auditing
   every time the code starts reading something new, not assumed to still be sufficient.

All 7 remaining findings from the 2026-08-06 review are closed as of this round: I1 (batch CAS,
plus the endpoint wiring gap it surfaced), I2 (bulk-approve locking), I3 (lock entity allowlist),
I4 (dialogs' dead "try again" retry, all 3), StockBatchStore's full async rewrite, the
`ConfirmReturnSheet` lock-span handoff, and the partial-multi-line-completion gap (found mid-round
during the 2026-08-06 fix, fixed at two sites: `_tryCompleteOrder` and `_tryAdjustOrder`'s exchange
path — the second site wasn't in any prior finding list, found while implementing the first).



**Files**: `qml/helper/ProfileSettingsMath.js`, `tests/tst_ProfileSettingsMath.qml`,
`qml/model/AuthService.qml` (`saveProfileSettings`), `qml/model/FirebaseService.qml` (`patch`)

When one user action must write to two documents (here: `users/{uid}` and `tenants/{tenantId}`)
and the UI should only see one success/failure, don't fire two independent requests with two
independent success signals — that's a race. Instead:

1. A pure helper (no QML, no singletons) computes the **full change set** up front: what changed,
   whether the request is even authorized (owner-only workspace rename), and the exact per-document
   patch payloads. It returns `null`/`error` for invalid input instead of letting a bad write reach
   the network.
2. The orchestrating function counts how many writes are actually needed, issues them all, and
   only emits the terminal success/failure signal once every issued write has settled — first
   failure wins, but every callback still runs.
3. The local store (`AuthStore.updateProfile`) applies fields with `!== undefined` presence checks,
   not `value || fallback`. `||` silently keeps the old value when a field is legitimately cleared
   to `""` — a real, non-obvious bug distinct from a `.pragma library` re-export bug.

**`FirebaseService.patch()` was dead code before this**: it aliased straight to `put()`, and
`put()`'s Firestore REST call is a `PATCH` **without** `updateMask.fieldPaths`, which Firestore
treats as "replace the document with exactly these fields" — not a partial update. Grep for
callers before trusting `patch()`'s name; here there were zero, so redefining it to send real
`updateMask.fieldPaths` per key was zero-risk. If a future `patch()` caller exists, confirm it
actually wanted masked semantics before changing it again.

**Verify `Constants.qml` tokens exist before writing them into a design doc or plan.** A prior plan
for this feature specified `Constants.brand` for an active-edit-state border; no such property
exists (only `brand1`..`brand5` and semantic aliases like `primaryBlue: brand1`). Referencing an
undefined singleton property doesn't fail to compile — it silently binds `undefined`, which is a
much harder bug to spot than a QML syntax error. `grep -n "property color" qml/helper/Constants.qml`
before using any `Constants.*` token you haven't seen used elsewhere first.

## Skill 37: Before/after snapshot aliasing — shallow copy vs. in-place mutation

**Files**: `qml/model/OrdersStore.qml` (`applyAdjustment`), `tests/tst_OrdersStore_applyAdjustment.qml`,
full investigation + fix: `docs/superpowers/specs/2026-08-10-before-snapshot-aliasing-CHECKPOINT.md`

Found by Taher's own manual testing (2026-08-10, on `fix/async-write-sequencing-review-fixes`):
add an order, complete it, open it, adjust the price, save — spurious "This order was updated
elsewhere — your change didn't save" toast, even though nothing else touched the order. The price
edit was silently discarded (server rejected the whole write, nothing persisted — see Skill 36 §3
for what the CAS check does and why a rejection there is all-or-nothing, not just the field that
triggered it).

**Root cause**: `Object.assign({}, o)` is a SHALLOW copy — it copies top-level properties only.
Any nested array or object field is copied BY REFERENCE, not by value. `applyAdjustment` took
`before` this way, then did `o.adjustments.push(adjustmentRecord)` — an IN-PLACE mutation of that
same shared array. `before.adjustments` and `o.adjustments` were never two arrays; they were one
array with two names, so the push leaked forward into `before` too. That corrupted `before` is
exactly what fails `applyMutation`'s `_deepEqual(current, before)` check in
`functions/lib/gatewayLogic.js` — the server's real prior state didn't have the new adjustment, the
client's claimed "before" now did, mismatch, reject.

```js
// BUGGY
var before = Object.assign({}, o);   // before.adjustments IS o.adjustments (same array)
o.adjustments.push(adjustmentRecord); // mutates the array both names point to — before is corrupted

// FIXED
var existingAdjustments = Array.isArray(o.adjustments) ? o.adjustments : [];
o.adjustments = existingAdjustments.concat([adjustmentRecord]); // NEW array; before's reference untouched
```

**The fix is `.concat()` over `.push()`, not "stop using shallow copy."** A full-codebase sweep (25
`Object.assign` call sites across every store, `Gateway`, `OutboxStore`, `AuthService`,
`NewOrderDialog`) found this was the ONLY instance of the pattern in the project — every other site
either only reassigns primitive fields after the shallow copy (safe — no shared reference is ever
mutated), or already builds a brand-new object/array and replaces the array slot rather than
mutating in place (`StockBatchStore`, `OutboxStore`, `Gateway`, `NewOrderDialog` — this is the
correct, established convention). Rewriting all of those to a full deep-clone (e.g.
`JSON.parse(JSON.stringify())`, confirmed safe for this codebase's data shapes — no `Date`/
Timestamp/function fields ever live in a store's persisted shape, `new Date()` only appears in
transient calculations) was considered and deliberately rejected: it would have touched 6+ working
files to guard against a bug that, after the sweep, exists nowhere else, which is exactly the
"bundled refactoring while fixing a root cause" anti-pattern `superpowers:systematic-debugging`
warns against.

**The general rule** (this is the actual takeaway, not "avoid `Object.assign`" — it's used safely
in a dozen other places in this file alone): once you've taken a `before` snapshot — shallow copy
OR the reconstructing `_normalizeOrder`/`_clone()` kind, doesn't matter which — every subsequent
change to the live object must be a REASSIGNMENT (`o.field = newValue`, `o.arr = oldArr.concat(x)`,
`o.arr = oldArr.filter(...)`) never an IN-PLACE MUTATION of a nested field (`.push`, `.splice`,
`.sort`, `.reverse`, or `obj.nested.prop = x`) — reassignment produces a new reference the old
snapshot doesn't share; in-place mutation changes the value at an address the snapshot is still
looking at. `grep -rn "[a-zA-Z_][a-zA-Z0-9_]*\.[a-zA-Z_][a-zA-Z0-9_]*\.push(\|...\.splice(" qml/` is
the fast way to re-check this project-wide — it should keep returning nothing outside intentional,
reviewed cases.

**A related, currently-dormant fragility, left alone rather than fixed**: `_normalizeOrder`'s
`adjustments: r.adjustments.slice()` is itself only a shallow ARRAY copy — the individual past
adjustment record OBJECTS inside are still shared by reference across every snapshot taken from
that array. Nothing in this codebase currently mutates a past adjustment record after creation (grep
confirmed), so this isn't live, but it's the same fragility pattern lying dormant one call away. Not
fixed here — no evidence it's needed, and "fix it in case something mutates it later" is scope creep
without a concrete bug behind it. Worth checking first if a future change ever needs to edit a past
adjustment record in place instead of appending a new one.

**Test-tooling note**: `Gateway.recordMutation` in `mode: "gateway"` enqueues into `OutboxStore`
without touching the network as long as `AuthStore.idToken` stays empty (`_send`'s guard closes
before any XHR — see Skill 36 / `tests/tst_Gateway.qml`'s header note). That makes the real,
production `before`/`after` objects directly inspectable via `OutboxStore.items[0].before`/`.after`
in a test — no mock/fake layer needed to catch this class of bug; asserting on object identity
(`before.adjustments !== after.adjustments`) is the most direct regression check available.

## Skill 38: Ledger-sync race — acting on a paginated store before it's complete

**Files**: `qml/model/TransactionStore.qml` (`_fetchFromFirebase`, `_scheduleRetry`), `qml/model/
DataModel.qml` (`_tryAdjustOrder`), `qml/pages/OrderDetailDialog.qml` (`_save`), `tests/
tst_DataModel_adjustOrderSyncGuard.qml`, `tests/tst_TransactionStore_syncRetry.qml`, full
investigation: `docs/superpowers/specs/2026-08-11-ledger-sync-race-CHECKPOINT.md`

Found by Taher immediately after the Skill 37 fix shipped, testing the very branch that fix
unblocked: complete an order, verify it in Firestore, close the app, reopen it, and — promptly —
return an item. The return "succeeded" (product-level history recorded it), but the order's total
in the Orders list didn't reduce, and order-level history looked incomplete. Confirmed by Taher's
own follow-up test: same sequence but with the app left running (no restart) — works perfectly.
Same sequence with a restart, but waiting long enough before returning — also works perfectly. The
one variable that matters is whether `TransactionStore` has finished its post-restart sync.

**Root cause**: `TransactionStore` re-fetches its entire transaction history from Firestore on
every cold start, 50 docs at a time, via `FirebaseService.query("transactions", { limit, startAfter
}, ...)` — no `orderBy` override, so it defaults to ascending `__name__` (document ID). Transaction
IDs are locally generated as `"tx-" + kind + "-" + Date.now() + "-" + rand` (`_nextId`) — an
ever-increasing, timestamp-prefixed string. Ascending-by-ID is therefore ascending-by-creation-time:
the OLDEST transactions load first, page by page, and the NEWEST — including the sale from an order
you just completed — load LAST. On a dev/test database with a lot of accumulated history (this
project has plenty, from every review round's testing), that's several sequential round trips, not
one.

`OrdersStore.applyAdjustment`, for a completed order, trusts `TransactionStore.totalsForOrder(orderId)`
unconditionally:
```js
var led = TransactionStore.totalsForOrder(orderId);
if (led) { o.tax = led.tax; o.total = led.total; }   // led is ALWAYS an object -- this always wins
else { o.tax = t.tax; o.total = t.total; }            // dead code, totalsForOrder never returns null
```
If the return happens before that last page (containing the order's own sale entry) has synced,
`totalsForOrder` sums an incomplete ledger — the return entry is there (it's written locally and
immediately, independent of any fetch), the sale entry isn't, and the resulting total is wrong. I
verified this isn't an arithmetic bug — I Node-ported the actual `OrderMath.allocate`/
`TransactionStore.totalsForOrder`/`forOrder` logic (both files are plain, portable JS — no QML/
singleton deps per their own header comments) and ran it against three realistic scenarios
(simple, tax+discount+multi-line, sequential double-return) — all computed correctly given a
complete ledger. The bug is entirely about *what the ledger contains at the moment it's read*, not
how it's summed.

**The fix has two parts, and both matter — one without the other creates a worse bug:**

1. **Refuse the action, don't silently degrade.** `DataModel._tryAdjustOrder` now refuses to adjust
   a completed order while `TransactionStore.hasMore` is true, with a clear message telling the
   user to wait — checked both in `DataModel` (the authoritative gate — `onAdjustOrder` and
   `adjustOrderForImport` both route through `_tryAdjustOrder`, so one check covers both) and
   proactively in `OrderDetailDialog._save()` (so the user finds out before filling out
   ConfirmReturnSheet's reason/condition/note fields, not after). Scoped deliberately narrow: `grep
   -rn "totalsForOrder(" qml/` turns up exactly one caller (`applyAdjustment`'s completed-order
   branch) — nothing else in the app reads this ledger, so nothing else needed gating. Order
   completion itself is unaffected (`recordSaleFromOrder`'s allocation comes from the order's own
   `products`, never from `TransactionStore.entries`), and blocking the whole app until a
   potentially-large paginated historical fetch completes — which was the instinctive first ask —
   would have been a real regression for any business with meaningful order history. "Block the
   user" only where the actual dependency is.

2. **Fix the failure path the block now depends on.** Before this, a single failed sync page left
   `TransactionStore.hasMore` stuck at `true` FOREVER — `_fetchFromFirebase`'s failure branch just
   logged a warning and returned, no retry, nothing else in the file ever flips `hasMore` back down
   on its own. Once (1) ships, that gap stops being a cosmetic loose end and becomes a real problem:
   one dropped request during a cold-start sync would permanently block every completed-order return
   until the app restarts. Added `_scheduleRetry()` — exponential backoff (3s, 6s, 12s, 24s, capped
   at 30s), single-shot `Timer` created via `Qt.createQmlObject` the same way `Gateway._drainTimer`
   already does it in this codebase (same `LDR-3` lint finding as that existing, shipped code —
   not a new anti-pattern, matching established precedent). Point 1 without point 2 trades a subtle
   wrong-number bug for an occasional hard, unrecoverable lockout — worse, not better.

**The general rule**: a `property bool hasMore` (or equivalent "is this collection fully loaded"
flag) on a paginated store is not just a loading-spinner concern — anything that trusts that
store's data to be *complete* (a sum, a lookup-by-key expected to always hit, an aggregate) needs to
either check that flag or have its own reason to be sure the relevant subset is already loaded.
`grep -rn "\.hasMore\b" qml/model/` is the fast way to find which stores have this shape at all;
right now that's `TransactionStore` and `OrdersStore` — worth the same scrutiny if a similar
"trust an aggregate over the whole collection" pattern shows up reading from `OrdersStore.orders`
somewhere.

**Left alone, not fixed here**: `OrdersStore.orders` has the identical paginated/`hasMore` shape
(same grep). Nothing today aggregates *across* orders the way `totalsForOrder` aggregates across
transactions — `OrdersPage`'s list, counts, and filters all operate per-row on whatever's loaded,
which degrades gracefully (a syncing order list just looks incomplete, it doesn't compute a wrong
number) rather than silently wrong. No evidence of a live bug here; flagging so a future aggregate
built on `OrdersStore.orders` doesn't reintroduce this same class of bug without the same guard.

## Skill 39: Concurrent-reset race — two async resyncs, one paginated store

**Files**: `qml/model/TransactionStore.qml`, `qml/model/InventoryStore.qml`, `qml/model/
OrdersStore.qml`, `qml/model/StaffStore.qml`, `qml/model/StockBatchStore.qml`, `qml/model/
SupplierStore.qml` (all `_resetAndFetch`, Taher's fix, 2026-08-12), `qml/model/ActivityLog.qml`,
`qml/model/CategoryStore.qml`, `qml/model/OrderChannelStore.qml` (`Component.onCompleted`, this
session's follow-up fix), `tests/tst_TransactionStore_resetGuard.qml`. Full narrative:
`docs/superpowers/specs/2026-08-11-ledger-sync-race-CHECKPOINT.md`.

Taher found this himself, on-device, immediately after the Skill 38 guard shipped and still didn't
reliably catch the sync-incomplete window: no "still syncing" message on a prompt post-restart
return, and Orders/Inventory screens showing inconsistent data that self-resolved given enough time.
His diagnosis, in his own words: `TransactionStore.Component.onCompleted` calls `_resetAndFetch()`,
and separately `Main.qml`'s `onTenantContextReady` handler ALSO calls it (via `syncFromFirebase()`)
— both async, both real, on the same cold start. Whichever's page-1 request lands first sets
`loadingMore = true` and starts accumulating pages; the second call still ran to completion anyway
(nothing was gating it), wiping `entries` back to `[]` and resetting `_cursor` out from under the
FIRST, still-in-flight fetch. That first fetch's eventual page-1 response then concatenated onto the
just-wiped array and its `_cursor` got clobbered, corrupting the rest of that pagination chain —
`hasMore` could end up `false` with `entries` still genuinely incomplete, which is exactly why
Skill 38's guard (which only checks `hasMore`) didn't catch it: `hasMore` was lying.

This is a materially different bug from Skill 38, even though the visible symptom (return doesn't
fully take effect after a restart) looked similar. Skill 38 was about *what* the ledger sum trusted;
this is about *whether the sync that populates the ledger can even complete correctly* when two
triggers fire close together. Worth internalizing as two separate lessons because a fix for one
doesn't imply the other is covered — Skill 38's guard, by itself, was necessary but not sufficient.

**Why `Component.onCompleted`'s existing `AuthStore.tenantId.length > 0` check didn't prevent
this**: that guard was written (see `OrdersStore`'s own comment on the same pattern) assuming
`tenantId` is normally still empty at singleton-creation time on a cold start, deferring the actual
first fetch to `onTenantContextReady`. On-device, that assumption didn't hold reliably — `tenantId`
CAN already be populated by the time these singletons are created (session restore timing varies),
so BOTH triggers fire. Static reading of the "normal" case predicted this couldn't happen; the
actual device proved otherwise. Lesson: a guard justified by "this shouldn't normally be true yet"
is a hope, not a guarantee — the two-async-callers problem needs its own guard regardless of how
unlikely the overlap seems from reading the trigger order in isolation.

**The fix**: `_resetAndFetch()` now starts with `if (loadingMore) return` — a second reset call
arriving while a fetch is already in flight is a no-op instead of wiping state out from under it.
Applied to `_resetAndFetch()` itself (not each caller), so it protects against ANY current or future
caller pairing, not just the two known ones — confirmed by finding a third, currently-dead trigger
(`Logic.syncAllStores` / `DataModel.onSyncAllStores`, declared and handled but never actually
emitted anywhere in the app today) that would hit the exact same race the moment something wires it
up to a UI action (e.g. a future pull-to-refresh) — already covered, no separate fix needed if/when
that happens.

**Residual trade-off, not fixed, worth a decision before it's needed**: `if (loadingMore) return`
also silently drops a *legitimate* reset that happens to arrive mid-fetch — e.g. a user switching
accounts while the previous account's very own initial sync is still in flight. The in-flight fetch
would complete with the OLD account's data, and the new account's reset request — the one case
`onTenantContextReady`'s own comment says it exists FOR ("a re-login after switching accounts") —
would just be discarded, leaving the store showing the wrong account's data until some other trigger
resyncs it. Lower probability than the cold-start double-fire (needs a deliberate fast account
switch, not just normal app launch timing) and not something Taher's on-device testing has hit, but
it's a real gap in the current fix, not a hypothetical. A more complete fix is a "pending reset"
flag: if `_resetAndFetch()` is called while `loadingMore` is true, set `_resetPending = true` instead
of silently returning; when the in-flight fetch's callback completes, check the flag and immediately
re-run `_resetAndFetch()` (which will now proceed, since `loadingMore` is false) rather than
continuing that now-stale fetch chain. Not implemented — flagging for a decision on whether the
probability of hitting this in practice justifies the added complexity, rather than deciding
unilaterally either way.

**Full sweep of every `qml/model/*.qml` singleton** (Taher's fix covered six stores; this session
checked the other fifteen for the same shape — a reset-like function clearing accumulator state and
kicking off an async fetch, reachable from more than one trigger):

| Store | Verdict | Why |
|---|---|---|
| `TransactionStore`, `InventoryStore`, `OrdersStore`, `StaffStore`, `StockBatchStore`, `SupplierStore` | **Fixed** (Taher, 2026-08-12) | Multi-page pagination (`entries`/`hasMore`/`_cursor`), dual-triggered (`Component.onCompleted` + `onTenantContextReady`) — exactly the vulnerable shape. |
| `ActivityLog`, `CategoryStore`, `OrderChannelStore` | **Structurally immune to the corruption; fixed a smaller, separate issue** (this session) | Dual-triggered same as above, but each does a single bounded fetch (`ActivityLog`: top-50 query, no cursor; `CategoryStore`/`OrderChannelStore`: single-document `get()`) — no multi-page accumulation to corrupt. A duplicate concurrent call just re-fetches the same correct data; whichever response lands last harmlessly overwrites with an equally-correct result. They DID have a different, minor issue: unlike every dual-triggered store above, none guarded `Component.onCompleted` with the `AuthStore.tenantId.length > 0` check — meaning they fired an unscoped, guaranteed-to-fail Firestore request on every cold start before `onTenantContextReady`'s real sync. Fixed for consistency (same one-line guard the six already had) — not the same bug, but the same missing defense, found while checking the same trigger pair. |
| `SalesStore` | **N/A** | No Firestore fetch at all — `syncFromFirebase()`/`_load()` both just call `_rebuildDerivedData()`, a synchronous, idempotent recompute over `OrdersStore.orders` already in memory. `Component.onCompleted` happens to call `_load()` then `_rebuildDerivedData()` redundantly (harmless double-recompute at startup, not worth touching). |
| `AuthStore` | **N/A** | `loadSession()` is a synchronous local `QSettings` read, no network I/O at all, called from exactly one place (`AuthService.Component.onCompleted`). No async, no second trigger, no race possible. |
| `OutboxStore`, `PartyStore` | **N/A** | Each has exactly one call site for its load function (its own `Component.onCompleted`) — grepped the whole `qml/` tree to confirm neither is in `onTenantContextReady`'s resync list or called from anywhere else. Safe by construction: a race needs two callers, and these only have one. `PartyStore` is additionally device-local (`QSettings`, not Firestore-tenant-scoped) per its own `onSignedOut` handling. |
| `AnalysisService`, `GoogleAuthService`, `LockManager`, `MigrationService`, `StorageService` | **N/A** | No `Component.onCompleted`, no `FirebaseService.query`/`.get()` call anywhere in any of these five files — they don't do startup fetching at all (pure computation, auth-flow helpers, in-memory coordination, or invoked on demand). Nothing for this bug class to attach to. |

**The general rule**: any store with a "reset and (re)fetch from scratch" function reachable from
more than one trigger point needs that function itself to refuse re-entry while a fetch it already
started is still in flight — guard the shared function, not each caller, since callers get added
over time and each one re-deriving "is this safe" independently is how this kind of gap survives a
review. The `if (loadingMore) return` guard is `_resetAndFetch()`-specific (a resettable, multi-page
pagination cycle); a store instead using `FirebaseService.query`/`.get()` for a bounded, single-call,
directly-overwritten fetch (see the `ActivityLog`/`CategoryStore`/`OrderChannelStore` row above)
doesn't need it — a second concurrent call there just re-fetches the same correct answer. Before
adding a NEW dual-triggered store, check which of these two shapes it is before assuming it needs
the guard.

---

## Skill 40: Real-emulator E2E testing — cold starts, singleton construction order, and per-function URLs

**Files**: `test/e2e/tst_InventoryE2E.qml`, `test/e2e/tst_OrdersE2E.qml`, `test/e2e/E2EHelpers.js`,
`test/e2e/seed.js`, `qml/model/Gateway.qml`, `.github/workflows/checks.yml` (`e2e-tests` job). Full
narrative of Phase 1's 13 CI-debugging rounds: the archived
`docs/superpowers/specs/2026-08-16-e2e-testing-phase1-CHECKPOINT.md`. Design boundary (what's in
scope vs. deferred to Phase 2): `docs/superpowers/specs/2026-08-09-e2e-testing-phase1-design.md`.

This suite drives real Store/`DataModel` code against the real Firebase Local Emulator Suite —
Firestore + Auth + Functions — and verifies via a raw REST GET against the Firestore emulator,
independent of the client's own optimistic in-memory state. That's the whole point of it (a mock
would only prove the client agrees with itself), but it means every gap between "looks right
locally" and "the server actually agrees" is a real bug this suite can catch that `tests/`
structurally cannot. Four gaps specifically cost real CI rounds; worth internalizing before adding
a third scenario here rather than rediscovering each one:

**1. The Cloud Functions Emulator lazily cold-starts each function on its own first real
invocation.** Not per test run, per *function* — warming up `recordMutation` does nothing for
`recordDelta`'s first call. `initTestCase()` in each file pays this cost once, deliberately, with a
dedicated raw POST warm-up sized for a one-time cold start (15000ms), before any real test's
5000ms-budget poll can eat it. `tst_OrdersE2E.qml`'s `recordDelta` warm-up targets a nonexistent
`entityId` and asserts HTTP 404, not 200 — confirmed against `functions/lib/gatewayLogic.js`'s
`applyDelta()`, which returns `{ok:false, status:404}` for a missing document. A real function
still needs a real doc to move; 404 there proves the worker responded, which is all a warm-up
needs.

**2. Referencing a QML singleton for the first time triggers its `Component.onCompleted`** — for
`AuthService` specifically, that unconditionally wipes `AuthStore` before checking whether there's
a session to restore. `AuthService` is never referenced directly anywhere in either test file; its
actual first reference in a real run is buried inside `Gateway.drainNow()`
(`if (typeof AuthService !== 'undefined' && AuthService) AuthService.ensureFreshToken()`) — meaning
the FIRST test to call any `Gateway.recordMutation`/`recordDelta` path is also the first thing to
construct `AuthService`, and it does so from *inside* that call, after its own `init()` already set
`AuthStore.idToken` for real. The wipe lands in between, silently no-op-ing every request until an
unrelated later call happens to re-set the token. Both files' `initTestCase()` forces the
construction explicitly (`AuthService.ensureFreshToken()`, a harmless no-op while unauthenticated)
before `init()` ever runs — cheap insurance against a bug that took four CI rounds to root-cause
the first time, and applies to ANY new E2E file that touches `Gateway`, not just these two.

**3. Each Cloud Function `Gateway` calls has its own URL property, and wiring one doesn't wire the
others.** `functionUrl` (`recordMutation`), `deltaFunctionUrl` (`recordDelta`), `batchFunctionUrl`
(`recordMutationsBatch`) are three independent properties. Phase 1 only needed the first. The
Orders scenario needed the second (`StockBatchStore.consumeFifo`/`InventoryStore.deductStock` go
through `recordDelta`, not `recordMutation`) — a scenario exercising a deferred-write batch path
would need the third. Before writing a new scenario, trace which Store methods it actually calls
and check each one's `Gateway.*` call against this list rather than assuming the existing
`functionUrl` override covers it.

**4. QtQuickTest does not preserve a file's declared function order.** `tst_InventoryE2E.qml`'s own
`test_recordMutation_function_accepts_seeded_credentials` was originally written assuming it'd run
first (as a fast-fail credentials probe) — it didn't; actual order was alphabetical. Don't design a
test around "this one runs before the others" without `initTestCase()`/explicit sequencing; use
`initTestCase()` for anything that must happen exactly once before every test, not test declaration
order.

**Sharing code across test files, given #1–#4 mean every new scenario needs the same
fixture-loading/polling/warm-up machinery**: `test/e2e/E2EHelpers.js` (`.pragma library`) holds
`loadFixture`/`pollEmulatorDoc`/`postDirect`, extracted from `tst_InventoryE2E.qml` when
`tst_OrdersE2E.qml` needed the same logic verbatim. Every function takes the calling `TestCase`
instance explicitly (`tc`) and calls `tc.tryVerify`/`tc.fail`/reads `tc.fixture`/`tc.lastConflict`
through it — a `.pragma library` script doesn't share the QML component scope a bare
`tryVerify(...)` call resolves against inside a `TestCase` file itself, so every QtTest primitive
has to arrive as an explicit call on the passed-in object instead of an unqualified reference. New
pattern for this codebase (`BreakdownMath.js`/`OrderMath.js`/`ImportMath.js` are pure math, no
`TestCase` involved) — passed first CI attempt, but flagging the pattern itself as worth watching
if a future E2E file's helpers start failing in a way that looks like a scoping issue.

**Reaching `DataModel` orchestration** (as opposed to a single Store's own method): `DataModel.qml`
has no `pragma Singleton`, so it's instantiated directly as a child item inside the `TestCase`
(`DataModel { id: dm }`) and its functions called directly (`dm._tryCompleteOrder(...)`) — same
pattern `tests/tst_DataModel_adjustOrderSyncGuard.qml` already established, bypassing the
Logic/dispatcher signal bus entirely rather than trying to drive it through `Logic.qml`'s signals.

---

## Skill 41: QSettings org-identifier fix — making a Settings-backed store's persistence actually testable under qmltestrunner

**Files**: `qml/helper/SettingsPath.js` (new), all six `Settings`-backed stores (`AuthStore`,
`OutboxStore`, `OrdersStore`, `PartyStore`, `CategoryStore`, `OrderChannelStore`),
`tests/tst_SettingsPath.qml`, `tests/tst_AuthStore.qml`, `tests/tst_PartyStore.qml`,
`tests/tst_CategoryStore.qml`, `tests/tst_OrderChannelStore.qml` (all new), plus new cases in
`tests/tst_OutboxStore.qml`. Carried forward from the archived
`2026-08-16-e2e-testing-phase1-CHECKPOINT.md`'s gap list as "QSettings org-identifier warnings under
`qmltestrunner`".

**The bug, precisely**: `Settings { category: "..." }` resolves its underlying storage file from
`QCoreApplication`'s organization identifier when no explicit override is set. `qmltestrunner` is a
generic Qt-provided binary — it never runs this app's own `main.cpp`, so
`FelgoApplication::initialize()` (which sets `Application.organization` for a real launch) never
runs either. The identifier stays empty, `Settings` logs a warning, and — this is the part that
actually matters, not just noise — every property write against it no-ops instead of persisting.
For `OutboxStore`, whose entire reason to exist is durability across a relaunch, this meant that
guarantee was silently untested by every `qmltestrunner` run there has ever been.

**Correction, 2026-08-18 — the first version of this fix was itself wrong.** It targeted a property
called `fileName` (string) — that's the OLD, deprecated `Qt.labs.settings` Settings type's property
name. This app imports `QtCore`'s Settings (Qt 6.5+, `import QtCore`), whose equivalent property is
called **`location`** and is typed **`url`**, not `string`. Confirmed by an actual `qmltestrunner`
run on Qt 6.8.3 (results.xml Taher supplied): `qml/model/PartyStore.qml:22,9: Cannot assign to
non-existent property "fileName"` — and because one QML singleton failing to compile breaks the
whole `qml/model` qmldir module for every file that transitively imports any of it, this cascaded
into **14 failing test files** (`tst_ActivityLog`, `tst_Gateway`, `tst_LockManager`, and others that
never touch `PartyStore` directly), not just the six actually-changed store files. This was the
exact assumption flagged in the first version of this entry as "needs checked on a real build,
unverified in this sandbox" — it was wrong, and this sandbox genuinely could not have caught it
(no Qt toolchain here to compile against). Lesson: a plausible, doc-shaped assumption about a QML
type's API surface is still a guess until something actually compiles it — the honest flag doesn't
substitute for the check, it just means the check has to happen on a real build, which it now has.

**The fix, corrected**: a pure helper, `SettingsPath.settingsLocationOverride(orgName, tempDir)` —
returns `""` (identical to leaving `location` unset — per QtCore's own docs: *"If this property is
empty (the default), then QSettings::defaultFormat() will be used"*) when `orgName` is non-empty, an
explicit `StandardPaths.writableLocation(StandardPaths.TempLocation)`-rooted path when it's empty.
Wired into each store's `Settings` block as `location:
SettingsPath.settingsLocationOverride(Application.organization,
StandardPaths.writableLocation(StandardPaths.TempLocation))`. `StandardPaths.writableLocation()`
already returns a `url`; the helper's string concatenation coerces it via `toString()`, producing
another valid URL string, which QML accepts for a `url`-typed property the same way it accepts a
plain string for one. `Application` (the QtQuick singleton, not the older `Qt.application`
global-object property) and `StandardPaths` (QtCore) are both already in scope via each store's
existing `import QtQuick`/`import QtCore` — no new imports needed beyond the helper itself.

**Why untouched for real users, not just "probably fine"**: the override only fires when
`orgName` is falsy. In a real app build, Felgo sets it before `Main.qml` even loads — so
`settingsLocationOverride` returns `""` on every real invocation, unconditionally. There's no
runtime flag or stage check gating this; it's structurally impossible for a real launch to take the
temp-file branch. This is a real behavioral change to production persistence code (the file this
function lives in is loaded by the real app too — it's not a test-only shim in a test-only
location), but the branch that changes anything only executes where `Application.organization` is
empty, which never happens outside `qmltestrunner` or a similarly-init-skipping harness.

**One file, not one per store**: the override path is the same literal filename regardless of which
store calls it — mirrors production, where every `Settings` block using this pattern already shares
ONE default-resolved QSettings file, differentiated only by each block's own `category`. Splitting
it per-store under test would test a file layout that doesn't match production.

**The regression test that actually proves the fix, not just documents it**:
`tst_OutboxStore.qml`'s `test_persists_and_reloads_via_settings_across_a_simulated_relaunch` —
can't literally destroy/reconstruct a `pragma Singleton` within one `qmltestrunner` process, so
"relaunch" is simulated by wiping only the in-memory `items` (`OutboxStore.items = []`) while
leaving the persisted `_settings.itemsJson` untouched, then calling `OutboxStore._load()` directly —
the same function `Component.onCompleted` calls on a real launch. Without the fix, this test would
fail (`pendingCount` comes back `0`, not `1`) because the write never reached a real file in the
first place — this is the concrete, executable difference between "fixed" and "still broken", not
just a warning going away.

**Scope, final state**: all six stores using this pattern are fixed — `AuthStore`, `OutboxStore`
first (Taher's original decision), then `OrdersStore`, `PartyStore`, `CategoryStore`,
`OrderChannelStore` (Taher: "cover all", 2026-08-17) after grepping `qml/model/*.qml` for the same
`Settings {` pattern turned up four more instances the original gap-list item didn't name.
`PartyStore`/`CategoryStore`/`OrderChannelStore` also got comprehensive new test coverage
(`tst_PartyStore.qml` fully complete — no Firestore calls in that store at all;
`tst_CategoryStore.qml`/`tst_OrderChannelStore.qml` complete for every local/synchronous path,
excluding the actual `FirebaseService` network callbacks, which have no mock layer available to QML
singletons anywhere in this codebase). `OrdersStore`'s own broader test-coverage gap (764 lines, 27
functions, 4 already covered elsewhere) is separate, larger, unscoped work — not yet started.

**Correction, 2026-08-18 (second) — the `location` rename (commit `4d8c5aa`) missed one caller.**
That commit renamed `SettingsPath.js`'s exported function and updated all six stores' `Settings`
blocks plus this doc, but not `tests/tst_SettingsPath.qml` — the one file that unit-tests the helper
function directly rather than through a store. All four of its test functions still called
`SettingsPath.settingsFileNameOverride(...)`, which no longer exists post-rename. Found by grepping
the whole tree for the old name (not from a CI log — GitHub's raw job logs and artifact downloads
both redirect to `*.blob.core.windows.net`, outside this sandbox's egress allowlist, so the actual
CI failure text for this run was never directly readable) and confirmed deterministically via the
same `node`-vm harness this skill has used throughout: calling the old name against the renamed
module throws `TypeError: ... is not a function`. Fixed by updating the six call sites in
`tests/tst_SettingsPath.qml` to `settingsLocationOverride`, no other change. Lesson, stated plainly:
a rename's completeness has to be checked with a repo-wide grep for the old name, every time — "I
updated the callers I remembered" is not the same claim as "I updated every caller," and the second
one is the only one that's actually true after a rename.

## Skill 42: Returns/analysis-revenue bug — a rebuild of `order.products` silently dropped `consumption[]` on ANY save, not just edits

**Files**: `qml/pages/OrderDetailDialog.qml` (`_save`), `qml/helper/OrderAdjust.js`
(`reconcileConsumptionOnSave`), `qml/model/OrdersStore.qml` (`updateOrder`, `_normalizeOrder`),
`qml/helper/RealisedMath.js` (`byDimension`, `totals`), `tests/tst_ReconcileConsumptionOnSave.qml`,
`tests/tst_OrderMetadataEditPreservesConsumption.qml`, `test/e2e/tst_ReturnAfterMetadataEditE2E.qml`

Found by Taher 2026-08-19: complete an order with one item, return the item — Order and Inventory
pages show the return correctly, every Sales Analysis tab updates correctly *except* Revenue and
Profit, which stay exactly where they were before the return. Same stale numbers in the exported
XLSX. Static tracing of the entire return pipeline (`ConfirmReturnSheet` -> `_tryAdjustOrder` ->
`TransactionStore.recordReturn` -> `RealisedMath.byDimension`/`totals` -> the `InventoryStore`
wrappers both the hero display and export call) read correct on paper, and a Node.js `vm` harness
replaying the exact repro through the actual math files netted revenue and profit to 0 as expected
- the pure math wasn't the bug. Root cause only surfaced from Taher's device logs (temporary
`console.log` instrumentation, one build/run cycle): for the specific order that failed, its line's
`consumption` array - the FIFO batch lineage stamped at completion - was already `[]` *before* the
return even started.

**Root cause**: `OrderDetailDialog._save()` rebuilds a `prods` array from the dialog's editable
`products` ListModel - a ListModel that never carries `consumption` at all, because it isn't a
user-editable field (nothing in the UI shows or edits FIFO batch lineage). For a **completed** order
whose lines are unchanged (`linesChanged === false` - the branch that runs for ANY metadata-only
edit: customer name, email, phone, status, channel, staff - nothing that touches quantity/price/
discount), `_save()` falls straight through to `logic.updateOrder(orderId, {..., products: prods,
...})`. `OrdersStore.updateOrder` does a full, unconditional `o.products = fields.products` - no
merge, no per-field patch - so any save from this dialog on a completed order silently wiped
`consumption` off every line, even a save triggered by nothing more than fixing a typo in the
customer's name.

The reason this stayed invisible until an actual return: `RealisedMath.byDimension`/`totals` need a
non-empty `consumption[]` to attribute a sale or return event's revenue/profit to any dimension -
the per-row split is driven by `qtyConsumed` fractions of the stamped line total. With
`consumption: []`, the row loop never runs and the event contributes **nothing**, silently, no error.
`TransactionStore.bucketsFor` (backs Sold/Purchased) doesn't touch `consumption` at all - it just
nets `quantity` - which is exactly why those tabs, and the Order/Inventory pages (neither of which
reads `consumption` for their own status display), stayed correct while only Revenue/Profit went
wrong. The bug was dormant on the *original sale* too (completion always writes `consumption`
correctly - this class of bug only fires on a LATER save) - it only became visible on a return,
because a return is the only thing that reads `consumption` back out of the order to reverse it.

**Same bug class, different site than the existing "preserve consumption[] on adjusted lines" fix**
(referenced in `docs/superpowers/KNOWN-ISSUES.md`'s cross-period-netting entry) - that one covers the
`_tryAdjustOrder`/quantity-and-price adjustment path, which derives `consumption` correctly on its
own and was never at risk here. This is the OTHER save path in the same dialog: the plain-metadata-
edit branch, which has no adjustment math at all and simply forwards whatever `prods` it built.

**The fix**: `OrderAdjust.reconcileConsumptionOnSave(newLines, originalLines)` - a small, pure,
`.pragma library` function (matches `diffLines`/`restorePlan`'s existing shape in the same file) that
merges each surviving line's *original* `consumption[]` back in by `productId` (falling back to
`name`, same invariant `diffLines` already uses) before the array is sent to `updateOrder`. Wired
into `OrderDetailDialog._save()` **only** on the plain-`updateOrder` branch - deliberately left the
`adjustRequested`/adjust-path branch untouched, since `_tryAdjustOrder` already derives consumption
correctly there and touching it would have been unnecessary blast radius for a bug that only exists
in the metadata-only-edit branch.

**The general rule**: any place that rebuilds an `order.products`-shaped array from UI/editable state
and then does a *full replace* write (as opposed to a per-field patch) has to explicitly carry
forward every field the UI state doesn't represent - `consumption` here, matching the exact same
class of bug as `InventoryStore._clone()`'s field whitelist (Key structural discoveries, top of this
doc). `grep -rn "products:\s" qml/model/DataModel.qml` is the fast way to audit every call site that
sends a `products` field through `updateOrder`; each one needs to either derive `consumption` itself
(`_tryCompleteOrder`, `_tryAdjustOrder` - do) or explicitly preserve it from the original
(`OrderDetailDialog._save()` - now does, via this fix). A field that isn't shown or edited in a form
is the easiest one to forget when that form's save path does a full-object rebuild - the rebuild
itself is the risk, not the specific field.

**Left alone, not audited here**: `DataModel.adjustOrderForImport` (the import-correction twin of
`_tryAdjustOrder`) wasn't checked for the same pattern - different function, different caller,
outside Taher's reported repro. Worth the same grep if an import-correction path ever shows the same
symptom.

**Addendum, first real CI run (2026-08-21):** the initial version of
`tests/tst_OrderMetadataEditPreservesConsumption.qml`'s negative/characterization test assumed
`OrdersStore._normalizeOrder`'s consumption-coercion (`Array.isArray(p.consumption) ? p.consumption :
[]`) applies to whatever ends up in LOCAL state after `updateOrder`. It doesn't:
`OrdersStore._commit(arr, changedOrder, ...)` does `orders = arr` - the raw cloned array, mutated
directly (`arr[idx] = o`) - and only passes the SEPARATE `_normalizeOrder(o)` result to
`Gateway.recordMutation` for the outbound Firestore write. So local state and the outbound payload
can genuinely diverge: skip `reconcileConsumptionOnSave` and the LOCAL order carries
`consumption: undefined` on a line, while Firestore would get `consumption: []`. This never surfaced
as a crash because every downstream reader (`_tryAdjustOrder`'s
`Array.isArray(line.consumption) ? line.consumption : []` guard) already tolerates `undefined`
defensively - which is itself worth remembering: reading `_normalizeOrder`'s behavior tells you what
gets WRITTEN to Firestore, not what's readable from `OrdersStore.getById()` a moment later. The real
qmltestrunner CI run caught this wrong assumption on the first attempt (499/500 passed, the one
failure was this test, not the fix) - a genuine case of "written to convention, not run in this
sandbox" catching a real gap once it actually ran.

## Skill 43: Dropped-field response contract — a client parser and a server response builder that never got diffed against each other

**Symptom**: `test/e2e/tst_OrdersStoreE2E.qml`'s
`test_two_users_editing_the_same_order_produces_a_real_conflict` failed identically across 8
debugging rounds (full trail: `CHECKPOINT.md`, "E2E testing phase 2 followup") -
`Gateway.mutationConflicted` never fired, `tryVerify`/its later manual-poll replacement always timed
out. Eight rounds ruled out wrong URL, empty/wrong token, parameter-order mismatch, heavy-test
adjacency, date-handling, env/database routing, raw-POST-vs-Gateway-path, request-never-reaching-
the-server, server crash, server hang, and the CAS logic itself - all with real evidence, all correct
eliminations. None of them found the actual bug.

**Root cause**: `functions/lib/gatewayLogic.js`'s `applyMutation` computes a CAS conflict correctly -
`{ ok: false, status: 409, conflict: true, current }` - well covered by
`functions/test/gatewayLogic.test.js`. But `functions/index.js:155` (the actual HTTP handler that
turns that result into a response body) forwarded `current` and reconstructed everything else by
hand, dropping `result.conflict` and substituting an unrelated `error: "conflict"` string. The 409
arrived at the client, parsed as valid JSON, and `Gateway.qml`'s `_parseMutationConflict` - which
checks specifically for `body.conflict !== true` - still returned `isConflict: false` every time,
because the one field it depends on was never actually on the wire. The mutation fell into the
generic retry/backoff path with a permanently-stale `before`, rejected identically forever - which
is exactly the "identical failure every round" symptom that made this look like a transport/timing
problem rather than a data-shape one.

**Why 8 rounds missed it, and why the unit tests didn't catch it either**: `_parseMutationConflict`
had unit coverage (`tests/tst_Gateway.qml`) - but the test's fixture was `{ ok: false, status: 409,
conflict: true, current }`, which is `gatewayLogic.js`'s *internal result object* shape, not the
actual serialized HTTP body `functions/index.js` sends. The two shapes are close enough to look
interchangeable at a glance and different enough that one has the field the parser needs and the
other doesn't. The batch-mutation path (`_parseBatchMutationConflict` / `applyMutationsBatch`'s 409
body) uses a different, internally-consistent shape that happens to line up correctly, which is part
of why grepping either single-mutation file in isolation looked fine - the break only shows up by
holding the client parser and the server response builder side by side, line by line, which none of
the 8 rounds (reasoning about transport/timing/environment) nor the original test-authoring session
(reasoning about `gatewayLogic.js`'s return value, not the HTTP layer's re-serialization of it) did.

**Fixed**: `functions/index.js:155` now forwards `conflict: result.conflict === true` alongside the
existing `error`/`current` fields - additive, no removal, doesn't touch the batch path. Chose
`result.conflict === true` over a hardcoded `true` so this stays correct if `applyMutation` ever
grows a second, non-conflict `ok:false` branch (currently it has exactly one). Fixed the QML unit
test's fixture to match the real wire shape, and added a regression test pinned to the literal
pre-fix body, documenting the actual failure mode rather than an idealized one.

**Real production impact, not just a test artifact**: `mutationConflicted` is connected by five
production stores - `OrdersStore`, `InventoryStore`, `StaffStore`, `SupplierStore`,
`StockBatchStore` - each with its own correctly-written reconciliation handler. Every one of those
handlers has been unreachable in practice since this shipped: a real user hitting a genuine CAS
conflict on any of those five entities would have had their conflicting write silently retried
forever against a permanently-stale snapshot, with no reconciliation and no user-visible signal,
rather than hitting the Component 3 backstop that was specifically built to catch this. Not
confirmed to have caused a real support ticket, but the code path existed with zero live coverage
until this fix.

**General principle**: when a value crosses a serialization boundary (an internal result object -> a
hand-built HTTP response body -> a client-side parser reading specific field names), a passing unit
test on either side of that boundary proves nothing about the boundary itself unless one side's
fixture is actually derived from - or diffed against - the other side's real output. Two files that
each look internally consistent can still disagree with each other. When a bug reproduces
identically across many attempts with a fully-parseable, correctly-arriving response, treat "the two
ends might be using different field names for the same concept" as a first-class hypothesis, not a
last resort after transport/timing theories are exhausted.

**Correction (2026-08-24, eleventh round)**: this bug is real and the fix is real, but it was NOT
the cause of `tst_OrdersStoreE2E.qml`'s conflict-test failure. A fresh CI run against the fix commit
failed identically. The tell was in evidence already on record: the client-side failure log reads
`recordMutation failed 0`, not `recordMutation failed 409` -- `xhr.status` is literally `0`, meaning
no response ever arrived at all, which makes a dropped-field-inside-a-parsed-body theory impossible
regardless of how well it explains everything else. See Skill 44.

## Skill 44: A fix that explains every symptom except the one status code is still the wrong fix

**What happened**: Skill 43's diagnosis fit almost everything about
`test_two_users_editing_the_same_order_produces_a_real_conflict`'s failure -- server completes
normally, CAS correctly rejects, `mutationConflicted` never fires, identical failure every retry.
The one piece of evidence it never squared against itself was already sitting in `CHECKPOINT.md`
from four rounds earlier: `xhr.status` on every failing attempt is `0`, not `409`, with an empty
`responseText`. A theory built on "the 409 arrives but is misparsed" cannot be reconciled with
"no response arrives at all" -- those are mutually exclusive, not two framings of the same fact. The
fix got implemented, tested (with a unit test that, correctly, tests the parser logic in isolation
and says nothing about whether a real 409 ever reaches it), and pushed, before that contradiction got
checked.

**The general lesson**: a diagnosis that produces a clean narrative explaining most of the symptoms
is not the same as a diagnosis that's been checked against literally all of them, especially the
most specific, most mechanical piece of evidence available (an exact status code, an exact byte
count, an exact error string) -- those are cheap to check and disproportionately likely to falsify a
theory that otherwise "reads" correctly. Before implementing a fix for a bug with an existing
diagnostic trail, re-derive the trail's own most concrete data points and confirm the new theory is
compatible with each one, not just consistent with the trail's prose summary of itself. This is the
same failure class the whole `test/e2e` debugging trail already teaches (Skills 40/42/43) from a
different angle: prose summaries compress away the detail that falsifies a plausible-looking theory,
and the fix is always to go back to the primary evidence, not the summary of it -- including your
own summary, written two paragraphs ago in the same document.

## Skill 45: QTBUG-49896 — QML's XMLHttpRequest can lose `status` (reset to 0) at the readyState 3->4 transition

**What happened**: `test_two_users_editing_the_same_order_produces_a_real_conflict` failed
identically across 13 rounds. Rounds 1-11 exhausted server-side theories (transport, timing, dropped
response fields, serialization) with real evidence, including two working repros (Skill 43/44's
writeup) that proved the server sends a completely clean 409. Round 12 added `xhr.statusText` and
header logging — still no answer on its own, but it captured something new: a partial header
(`x-powered-by: Express?`, cut off immediately after) that proved a response really had started
arriving, rather than nothing at all. That reopened the question productively instead of settling for
"transport failure, cause unknown."

**Root cause**: [QTBUG-49896](https://bugreports.qt.io/browse/QTBUG-49896) — QML's
`XMLHttpRequest` implementation can lose `xhr.status` (reset to `0`) during the readyState 3->4
(LOADING -> DONE) transition, for certain {HTTP method, response status} combinations. Unresolved,
no fix version. The original reporter's own minimal repro used a **409** response and observed
`status: 409` correctly at readyState 2 and 3, `status: 0` at readyState 4 — the exact status code
and exact transition this codebase's CAS-conflict path hits. A real, longstanding Qt engine bug, not
anything in this codebase.

**How it was found**: a targeted web search once the evidence was specific enough to search for —
"the client receives real response headers but ends up with status 0 specifically for a 409" is a
search-able signature; "recordMutation intermittently fails" is not. The lesson isn't "search
earlier" in general (most of rounds 1-11's server-side elimination was necessary and correctly done
via code reading and real repros, not guessable via search) — it's that once evidence narrows to
something with a *specific, unusual shape* (an exact status code, an exact protocol-level symptom),
that shape is often exactly what an external tool's bug tracker would also describe, and is worth
searching verbatim rather than continuing to reason from this codebase's logs alone.

**Fixed**: not a server change (the server was already proven clean) — a client-side workaround.
`_captureBeforeStatusIsLost(xhr, snapshot)` in `qml/model/Gateway.qml` snapshots status/responseText/
headers at HEADERS_RECEIVED/LOADING, before DONE's potential loss, and every one of the file's five
XHR call sites falls back to that snapshot via an `effStatus`/`effResponseText` pair. All five call
sites had the identical vulnerable pattern — this bug isn't specific to conflict responses or to
`recordMutation`; it can hit any non-2xx response from any of them.

**Discipline point**: every failure log now prints the raw (possibly-lost) status *and* the effective
(recovered) one side by side, specifically so the next real run can confirm or refute this rather than
taking it on faith. Thirteen rounds in, a plausible-sounding root cause with strong circumstantial
support (Skill 44's own lesson) still isn't the same as a confirmed one until a real run says so.

## Skill 46: Testing a real firebase-functions v2 HTTPS handler without a live emulator

**Problem**: `functions/index.js`'s exported HTTPS handlers (`recordMutation`, `recordDelta`,
`recordMutationsBatch`, etc.) had zero direct test coverage — only `functions/lib/*.js`'s pure logic
was tested. That untested seam is exactly where Skill 43's bug lived: a value computed correctly one
function down, silently dropped when the HTTP response got built by hand. No live Firebase emulator
is available in this environment (or in most quick local iteration) to test against.

**Approach that works**: `functions.onRequest(opts, handler)`'s exported result is directly callable
as `(req, res) => {...}` — confirmed by actually invoking it through the real
`@google-cloud/functions-framework` CLI (Skill 45's investigation). This means the real handler can
be tested directly, with two things mocked:

1. **`firebase-admin` / `firebase-admin/firestore`, and any local `./lib/*.js` dependency you want
   to stub** — inject fakes into Node's `require.cache` (keyed by each dependency's *resolved
   absolute path*, via `require.resolve(...)`) *before* requiring `index.js`. Since `index.js` calls
   `admin.initializeApp()` at module load time, the mock must be in place first. This works
   identically across Node versions (unlike `node:test`'s newer `mock.module()`), and needs no
   changes to `index.js` itself.
2. **`req`/`res`** — use `node-mocks-http` rather than hand-rolling a mock response object.
   firebase-functions v2's wrapper does more than a thin passthrough (it runs `cors` middleware and
   waits on the response stream's real `'finish'` event before resolving) — a hand-rolled mock either
   needs to be a real `EventEmitter` emitting `'finish'`, or hits confusing hangs. `node-mocks-http`
   already handles this correctly; not worth re-deriving.

**What to mock vs. what to keep real**: mock the *data-touching* functions from `lib/gatewayLogic.js`/
`lib/batchMutationLogic.js` (`applyMutation`, `applyDelta`, `applyMutationsBatch`) so tests can inject
canned results including the exact conflict shape (`{ conflict: true, current: {...} }`) — but keep
the *pure* functions from those same modules real (`parseBearerToken`, `validateMutationRequest`,
etc.), since those already have their own dedicated test files and re-mocking them would just
duplicate that coverage while hiding real validation bugs. The goal is testing `index.js`'s own logic
(auth, `deriveContext`, and — the one that matters — translating a `lib/` result into an HTTP
response), not re-testing `lib/`'s own correctness.

**One thing not worth chasing**: an OPTIONS-preflight test hung indefinitely — `cors` middleware
intercepts and completes OPTIONS requests itself, and `node-mocks-http`'s mock doesn't reliably
propagate that middleware's own completion path to a resolved promise. Since OPTIONS handling here is
unmodified `cors` package behavior, not this codebase's own logic, it wasn't worth fighting that
mock/middleware interaction for — dropped, with a comment explaining why, rather than either silently
omitted or endlessly debugged.

## Skill 47: Reviewing `pr_taher_bug_fixes` — a `_clone()`/create-payload drift, a SKU-clobber, and an export column shift

**Files**: `qml/model/InventoryStore.qml` (`_newProductDoc()` new, `_idSuffixNumber()` new,
`generateSku()`, `_upsertManySync()`), `qml/helper/StockSnapshotMath.js` (new),
`qml/pages/SalesPage.qml`, `qml/pages/OrderDetailDialog.qml`,
`tests/tst_InventoryStore_cloneSymmetry.qml` (new), `tests/tst_InventoryStore_upsertMany.qml`
(new), `tests/tst_StockSnapshotMath.qml` (new).

**Context**: Taher had already pushed 8 commits to `pr_taher_bug_fixes` (branched off `main` @
`bc0a8fb`) fixing real bugs in bulk-import SKU generation, the inventory search field, an order-
history display, and an analysis export. The PR's CI showed QML/Functions/Firestore-Rules Tests
green but **E2E Tests failing**; none of the eight commits added a single test. This session's job
was to find why E2E failed and cover the untested surface — not to re-litigate the eight fixes
themselves, most of which were correct.

**Bug 1 (the actual CI failure) — `_clone()`/create-payload drift, same failure class as Skill 20-
ish's OrdersStore incident** (see `tests/tst_OrdersStore_normalization.qml`'s own header comment for
that precedent). One of the eight commits added `supplierId` to `InventoryStore._clone()`'s field
whitelist — correctly, it's needed so the bulk-import/overwrite path can carry it — but never added
it to `addProduct()`'s create payload. `functions/lib/gatewayLogic.js`'s CAS check (`_deepEqual`)
bails out on `aKeys.length !== bKeys.length` before comparing a single value, so: create a product
via `addProduct()` (doc has no `supplierId` key) → any later edit reads it back through `_clone()`
first (`updateProduct`/`deleteProduct` both start with `var arr = _clone()`) → that clone now carries
`supplierId: ""`, a key the real Firestore doc doesn't have → key-count mismatch → false 409
conflict. `test/e2e/tst_InventoryE2E.qml`'s `test_updateProduct_persists_to_emulator` and
`test_deleteProduct_removes_from_emulator` both create-then-touch-again, which is exactly this.
Confirmed against the actual GitHub Checks API (`gh`/`curl` weren't available; used
`api.github.com/repos/.../commits/{sha}/check-runs` directly with a session PAT) rather than
guessed — QML/Functions/Firestore-Rules all green, only E2E red, matching this theory exactly (a
CAS/emulator-only failure mode, invisible to the offline QML unit suite).

**Fix**: extracted `addProduct`'s doc-building into `_newProductDoc()` — a pure function (no async
args; `id`/`supplierId` are already-resolved values by the time `addProduct` calls it) — and added
`supplierId` there. Deliberately **not** the full `_normalizeOrder`-style unification OrdersStore
uses (one canonical shape function called by every path, including bulk-import) — `_normalizeRecord`
(bulk-import's own doc-builder) still independently duplicates this shape and has to be checked by
hand against `_newProductDoc`/`_clone()` if any of the three changes. Flagged to Taher as a
trade-off (smaller/faster fix now vs. the structurally-safer unification as a follow-up), not
decided unilaterally. `tests/tst_InventoryStore_cloneSymmetry.qml` locks the fields-match invariant
down directly (`Object.keys(_newProductDoc(...))` vs `Object.keys(_clone()[0])`) instead of by
inspection, mirroring `tst_OrdersStore_normalization.qml`'s approach for the same bug class.

**Bug 2 — SKU clobber on overwrite**: `_upsertManySync`'s "overwrite" branch (existing product,
matched by `productId`) generated a brand-new SKU whenever the imported row's `sku` column was
blank — but a blank `sku` on an *overwrite* row just means the CSV round-trip didn't carry that
column, not that the product's real SKU should be replaced; `updateProduct`'s merge only skips
`undefined` fields, so the synthetic SKU silently overwrote the real one every time. New-row/rename
are correct to generate fresh (nothing to preserve there). Fixed to prefer
`arr[existingIdx].sku`, only falling back to `generateSku()` if the stored product itself also has
none (legacy-data edge case). `tests/tst_InventoryStore_upsertMany.qml` covers this plus the
original generate-unique-SKU-per-batch fix directly (calling `_upsertManySync`/`generateSku` with
stub `pullProductId`/`resolveSupplierForRecord` functions — both already plain synchronous
functions by design, so no Gateway/network mocking needed for the overwrite-only scenarios).

**Bug 3 — `SalesPage.qml`'s stock-snapshot export column shift**: one of the eight commits added a
leading "Product ID" column plus three trailing ones (Cost Price/Selling Price/Tax%) to
`snapHeaders` without updating every `snapRows.push(...)` to match — the non-supplier-view data row
kept its old field count against the new header, shifting every value one column left (Name lands
under "Product ID", ..., Status ends up blank), and both views' Total rows were short several
trailing columns. `src/XlsxService.cpp`'s `renderAnalysisSections()` loops
`col < headers.size() && col < line.size()`, so this never crashes or fails anything — it just
silently writes a wrong spreadsheet. Nothing caught it because nothing tested it: `SalesPage.qml` is
a UI page, not unit-tested under this project's existing convention (`tests/` only covers
`.pragma library` helpers — see the Testing & QA Agent section of `AGENTS.md`). Fix: extracted the
row/column shaping (not the `qsTr()` headers, not the `TransactionStore`/`SupplierStore` lookups —
just the pure array-building) into `qml/helper/StockSnapshotMath.js`, following the exact
`ImportMath.js`/`OrderMath.js` pattern this codebase already uses for testable pure logic, rather
than either leaving it untestable in-page or over-extracting the whole export function (which would
have dragged in translation-context and singleton-mocking complexity for no real benefit — the bug
was purely in the array shaping, not the lookups). `tests/tst_StockSnapshotMath.qml` asserts
row/header column-count parity for both `showSup` branches plus the total row, and specifically
locks down "the non-supplier row leads with `productId`" as its own case.

**Sandbox environment note, worth knowing before trusting a "tests pass" claim from a Cloud
session on this repo**: this Cloud sandbox's `apt`-installable Qt is **6.4.2**; CI runs **6.8**.
Concretely, `Settings` moved from `Qt.labs.settings` to `QtCore` partway through Qt 6's life —
`import QtCore; Settings { ... }` (what every store in this app actually uses) fails to compile
under 6.4.2 with `Settings is not a type`, and since one failed-to-compile singleton breaks the
whole `qml/model` qmldir for every file that transitively imports it, this shows up as **14 files
failing at `compile()`** with zero relation to whatever the actual diff touches (confirmed
identical on `main` — not something this PR or this session caused). A real `qmltestrunner -input
tests` run in this sandbox will always show that exact 14-file signature as a floor; anything
beyond those 14 is a real signal. To verify new/changed test files anyway without waiting for CI,
this session did the verification in a **throwaway scratch copy only** (`Qt.labs.settings` compat
shim swapped in, `location:` properties stripped — neither change touched the real working tree),
confirmed **498 passed, 0 failed** across the whole suite there, then discarded the scratch copy.
Don't "fix" the real `AuthStore.qml`/etc. for this — they're already correct for Qt 6.8; the gap is
this sandbox's Qt version, not the code.

## Skill 48: Consolidating scattered test plans into `docs/superpowers/test-plans/`, and the `pr_taher_bug_fixes` test plan

**Files**: `docs/superpowers/test-plans/` (new folder, 9 files moved into it via `git mv` + 1 new
one), `docs/superpowers/test-plans/README.md` (new — the combined index), plus every file that
referenced a moved path by name (`docs/superpowers/plans/2026-07-10-product-tax-export-size-
field.md`, `.../2026-07-11-product-adjustment-reason.md`, and four files under `specs/` —
`2026-08-11-ledger-sync-race-CHECKPOINT.md`, `2026-07-10-product-tax-export-size-field-
CHECKPOINT.md`, `2026-07-10-product-tax-export-size-field-design.md`,
`2026-08-08-review-round2-design.md`, `2026-07-29-async-write-sequencing-design.md`). Also 2 new
test cases in `tests/tst_InventoryStore_upsertMany.qml` (found missing while writing the test
plan below — see the last paragraph).

**The mess, found by grep**: before this session, "test plan" documents existed in three
different places — `docs/superpowers/` root (3 on-device manual checklists), `docs/superpowers/
specs/` (6 automated-coverage plans, interleaved with unrelated design docs and session
checkpoints), and 2 more `docs/superpowers/plans/` design docs that have a test-plan *section*
inline rather than being standalone plans (those two were left where they are — a design doc
with an embedded test-plan section isn't the same artifact as a standalone plan file, and moving
it would separate the plan from the design decisions it's testing). Nothing indicated which of
the 9 standalone files was current for a given feature versus superseded by a later one for the
same feature — e.g. `2026-07-14-test-plan.md` says outright, in its own addendum, "don't treat
this document as complete on its own anymore," but you'd only find that by opening it.

**The fix**: one new folder, `docs/superpowers/test-plans/`, holding all 9 standalone plans
(moved with `git mv`, preserving blame/history) plus a `README.md` that indexes every one of them
newest-first with its branch/feature, a one-line description of what kind of coverage it actually
represents (automated-and-run / automated-but-unverified-in-that-session / on-device-only), and an
explicit "chains" section calling out the two multi-part sequences (`2026-07-14` →
`2026-07-17-part2` for order-import-stock; `2026-07-29` → `2026-08-08-in-detail` →
`2026-08-08-review-round2` for async-write-sequencing) so a reader doesn't stop at the first file
in a chain and miss that it's out of date. Every file elsewhere in the repo that referenced one of
the 9 by its old path was grepped for and updated — checked afterward with the same grep pattern
returning zero hits, not just assumed clean after one pass.

**The new `pr_taher_bug_fixes` test plan** (`2026-08-22-pr_taher_bug_fixes-test-plan.md`, the first
plan seeded directly into the new folder) follows the same three-tier structure
`2026-08-08-review-round2-test-plan.md` established: what's genuinely been run (25 new cases, via
the Skill 42 scratch-copy workaround — 531/531 passing), what a real Qt 6.8 + Firebase emulator CI
run will confirm that this sandbox structurally cannot (the actual E2E tests that failed pre-fix),
and what has zero automated coverage with a static trace instead (`InventoryPage.qml`'s two UI-page
changes, `OrderDetailDialog.qml`'s dialog text, and `XlsxService.cpp`'s order-channel column — this
last one re-checked specifically for the same "inserted column, index shift not fully propagated"
bug class as Bug 3, and found to have been done correctly and completely, unlike the SalesPage bug).

**Writing this plan surfaced a real, cheap-to-close gap in the prior session's own tests**: the
`rename` and `skip` branches of `_upsertManySync`'s conflict-policy dispatch had no direct test at
all, even though `rename` is exactly what `e571ed3` (one of the three bugs Skill 42 fixed) touches.
Closed immediately rather than just noted — `tests/tst_InventoryStore_upsertMany.qml` gained
`test_rename_policy_with_blank_sku_generates_a_fresh_unique_sku`,
`test_rename_policy_with_provided_sku_gets_a_renamed_suffix_not_a_fresh_one` (asserts the rename
path calls `ImportMath.renameSku`, not `generateSku`, for a row that already has a sku — a
distinction the code gets right but nothing previously pinned down), and
`test_skip_policy_leaves_the_existing_product_untouched`. Caught a real mistake writing the second
of these: an `str_replace` edit dropped the `TestCase {}` block's own closing brace, and the
scratch-copy run (which this session runs before ever claiming "done," not after) caught it
immediately as a compile error rather than a silent no-op test file — the fix was one line, but the
catch is the point: static review of a diff doesn't substitute for actually running it, even for a
change that "obviously" just adds test functions.

## Skill 49: Standard test plan structure (Taher's convention) — UT / Regression / E2E, then an on-device plan with 5 fixed sections

**Files**: `docs/superpowers/test-plans/2026-08-22-pr_taher_bug_fixes-test-plan.md` (restructured
to this format), memory edit #9 (records the convention for future sessions).

**The convention, stated once so it doesn't have to be re-derived each time**: every test plan
going forward opens with three sections listing what's already covered by a test that's genuinely
been *run* — Unit Tests, Regression Tests, and E2E — each as its own section, not folded together.
Unit and regression are a real distinction worth keeping separate even when the same test file
holds both kinds: a unit test checks a piece of logic is correct on its own terms (would exist even
if nothing had ever broken); a regression test exists *because* something broke, and pins down the
specific defect. The same file can have both — `tst_InventoryStore_upsertMany.qml` has 6 unit cases
and 3 regression cases — and conflating them loses the "why does this test exist" information a
reviewer actually wants. After those three sections, a separate **On-Device Test Plan** follows
with five fixed sections regardless of feature: Happy Path, Negative, Edge Cases, Affected Areas,
Regression Tests. "Affected Areas" is where a file-by-file coverage table belongs (what used to be
called a "gap list" in earlier plans in this folder) — every file the change touches, whether it
has automated coverage, and where to look on-device if it doesn't. The on-device "Regression Tests"
section is the manual-click-through counterpart to the automated regression section above it, not
a duplicate of it — same bugs, phrased as "how would you notice if this came back" rather than as
assertions.

**A miscounted claim, found and fixed while doing this restructure**: the `pr_taher_bug_fixes`
test plan had been asserting "31 new cases" since it was first written, repeated verbatim into this
folder's `README.md` and into Skill 47's own write-up. Actually counting each file's
`function test_...` declarations (`grep -oE "function test_[a-zA-Z0-9_]+" tests/tst_*.qml`) instead
of trusting the carried-forward number: 4 + 9 + 12 = **25**, not 31. All three places corrected in
the same pass as the restructure — a wrong number copied three times isn't three independent
confirmations of it, it's one mistake with three symptoms. Recounting a real artifact (test
functions in a file) is cheap; re-asserting a remembered number is not the same as checking it.

**2026-10-15 addendum (PR #139 test-plan review): a test plan is a plan, not a diary, and on-device steps are a script.** Two rules, both from Taher's review of the completion-error-cause plan. (1) The plan holds *what is covered and how*, plus ONE short "Verification status" block (what was run, what is CI-only, what is not written). Implementation history, CI-round narratives and "planned vs written" arithmetic go to the PR description, `CHECKPOINT.md` or a Skill, otherwise the plan contradicts itself (that plan said 34, 49 and 48 in three places). Recount from the `function test_` declarations before writing a number. (2) On-device steps always carry: a prerequisites table (build, device, account and role, console access, settings, seed data, the reset between scenarios, how long to wait), numbered steps each written as *action -> expected outcome*, the exact on-screen strings quoted from the code, a **Record** marker where the code cannot say which of two correct outcomes will occur, and a "not testable on a device" list when no verified recipe exists. Before writing the expected result, trace what the recipe really produces in the code (here: an `inactive` member gives a 403 `no-tenant-context`, which is "stuck, retrying", not the "Rejected" row that a 500 `write-rejected` gives).

## Skill 50: Converting a sync id-minter to async without touching its bulk-import loop's actual shape

**What happened**: `docs/superpowers/E2E-TESTING-ROADMAP.md` left `StockBatchStore._nextBatchId()`'s
async conversion "blocked on a decision, not effort" — the doc's own estimate was that Option A
(full parity with Staff/Supplier's real Firestore counter) forces "a real change to a working,
sensitive bulk-import feature, unrelated to anything else in this effort," and leaned toward Option B
(retry-on-conflict, no `addBatch()` contract change) for that reason. Taher's instruction named
Option A explicitly.

**What reading the code first found**: `InventoryStore.upsertMany` already solves this exact shape of
problem — reserve N ids in one round-trip before a synchronous loop runs — twice over, for products
and for suppliers, via `FirebaseService.mintCounterBatch` plus a pre-scan and a `pullXId()` closure.
`SupplierStore` already has the exact sync/async split this needed: `addSupplier()` (async, mints its
own id, one-at-a-time UI use) vs. `addSupplierWithId()`/`addSupplierWithIdMany()` (sync, given a
pre-reserved id, bulk-import use). Converting `StockBatchStore.addBatch()` to async and adding
`addBatchWithId()` for the bulk path isn't novel restructuring of the loop — it's adding a *third*
reservation of a shape the file already has twice, using a split the codebase already has a working
precedent for. That's a materially smaller risk than "unrelated restructuring of a sensitive loop."

**The actual lesson**: a roadmap/backlog entry's own risk estimate is itself a claim worth re-checking
against the current code before treating it as settled, not just before implementing the option it
didn't recommend. The entry wasn't wrong given what was known when it was written; it was written
before anyone had traced exactly how much of the target shape (reserve-then-loop, sync/async split)
the file already had. "The doc says this is risky" and "reading the code says this is risky" turned
out to be different findings — worth stating that difference honestly rather than either silently
overriding the doc's framing or silently deferring to it without re-checking.

**Fixed**: `StockBatchStore.nextBatchId(callback)` mints off a real, **year-scoped**
(`counters/stockBatches-<year>`) Firestore counter — year-scoped specifically because `BAT-<year>-35`
resets every year by existing design, and a single global counter (like `counters/suppliers`) would
silently break that contract. `addBatch()` is now async; `addBatchWithId()` (sync, pre-reserved id)
handles the bulk-import path. `upsertMany`'s pre-scan gained `neededBatchIds`, computed by a newly
extracted pure helper (`_scanUpsertManyNeeds`) specifically so the one genuinely new,
correctness-critical piece — does the reserved range size match what the loop actually consumes? — is
unit-testable without a live emulator, rather than buried where only an E2E run could ever catch an
off-by-one. See `docs/superpowers/specs/2026-08-27-async-stock-batch-id-minting-design.md` for the
full design.

## Skill 51: A sync-to-async conversion didn't create a bug — it surfaced one a coincidence was hiding

**What happened**: first real CI run after Skill 50's change failed 2 tests.
`InventoryStore_upsertMany::test_scan_sums_batch_ids_across_multiple_qualifying_rows` (Actual 3,
Expected 2) was simply my own new test's expected value being wrong — I'd miscounted, forgetting a
zero-stock new row still needs a product id (only the *batch* id is stock-gated). Fixed the test.

The other, `DataModel_adjustOrderSyncGuard::test_proceeds_normally_once_transaction_history_is_synced`
(Actual 3, Expected 4, missing exactly the `stock_batch` mutation), was worth tracing all the way
through rather than patching the count. Full trace: test → `DataModel._tryAdjustOrder` →
`StockBatchStore.restoreFifo("B1", "SKU-1", 1)` → `getById("B1")`. This test's `init()` never seeded
`StockBatchStore.batches` — `getById` has *always* returned `null` here, so `restoreFifo` has always
fallen through to `topUpOldest`'s synthetic-batch-creation fallback, never the normal existing-batch
`recordDelta` path the test's own header comment describes and clearly intends
(`StockBatchStore.restoreFifo -> Gateway.recordDelta("stock_batch", B1, ...)` — naming a direct delta
on an existing batch, not a synthesized one). This was invisible before Skill 50's change only because
`topUpOldest`→`addBatch` used to be fully synchronous (local-array scan) — either code path produced
exactly one `stock_batch` mutation before the test's assertion ran, so the missing fixture never
mattered. Once `addBatch` mints its id over a real network round-trip, the fallback path's mutation
is still in flight when the assertion runs (this is a bare unit test, no Firestore backend) — the
coincidence that made two different code paths look identical stopped holding, and only then did the
gap show up.

**The actual lesson**: when a fix changes timing (sync → async) and a previously-passing test starts
failing on a *count*, the reflex to bump the expected count or add a `tryVerify` wait is a symptom
patch — it doesn't ask *which code path produced the count before*, only whether the new number can be
made to match. Tracing backward through the exact call stack (not just to the failing assertion, but
through every function it called) found that the test was never exercising the path its own comments
say it exercises. The fix is the same size as a symptom patch (one added fixture value) but is a
different fix: it makes the test exercise its actually-documented scenario, and doing so happens to
sidestep the async gap entirely (`recordDelta` on a known id never mints anything, so it stays
synchronous regardless of Skill 50). A stray `tryVerify` would have "fixed" the assertion while leaving
the test silently testing the wrong path (and pointlessly waiting on a mint call that will never
resolve without a real backend, in a file that has none).

**Fixed**: seeded `StockBatchStore.batches` in `tst_DataModel_adjustOrderSyncGuard.qml`'s `init()`
with a batch matching the fixture's own consumption record (`B1`, `SKU-1`, `qtyConsumed: 2`), so
`restoreFifo` takes the path the test already claimed to cover.

## Skill 52: Extending Skill 46's handler-test harness to endpoints with no `lib/` module to mock

**Problem**: `docs/superpowers/E2E-TESTING-ROADMAP.md`'s "explicitly scoped out" backlog item —
handler-level tests for `acquireLock`/`releaseLock`/`provisionMember`/`runCutover`/`computeAnalysis`,
the 5 of 8 `functions/index.js` endpoints `index.handlers.test.js` (Skill 46) deliberately left
uncovered. Two different shapes hid inside one backlog line:

1. **`acquireLock`/`releaseLock`/`runCutover`** delegate their actual Firestore work to a `lib/`
   module (`lockLogic.js`, `cutoverLogic.js`) that already has its own full, passing pure-logic test
   file — exactly Skill 46's `GatewayLogic`/`BatchMutationLogic` shape. Extended the same
   `require.cache`-injection harness to mock `LockLogic.acquireLock`/`releaseLock` and
   `CutoverLogic.deleteCollection`/`zeroInventoryStock` (the Firestore-writing exports), while keeping
   `validateAcquireRequest`/`validateReleaseRequest`/`validateCutoverRequest`/`buildCutoverMarker` real
   — same "mock the seam that's actually untested, not the logic something else already proves" rule
   Skill 46 established.
2. **`provisionMember`/`computeAnalysis`** are a genuinely different shape: their logic (`canAssignRole`,
   `findOrCreateAuthUser`, the provisioning transaction, `readAllPaged`'s pagination, the product/
   supplier/order lookup-map builders) lives directly in `index.js`, in no `lib/` file, with zero
   coverage anywhere before this arc — there's no lower layer to delegate correctness to. These needed
   the harness's Firestore mock itself extended: `db.doc().set()`, `db.runTransaction()` (txn.get/set/
   delete delegating to the same synchronous doc store), and `db.collection().orderBy().limit()
   .startAfter().get()` with real cursor semantics keyed on doc id (matching `readAllPaged`'s own
   `startAfter(lastDoc)` usage) — enough to exercise that logic for real, not stub it out.

**Reused rather than re-derived**: `computeAnalysis`'s revenue/profit path (`RealisedMath.totals`) was
tested with the SAME fixture (`sale_plus_return_nets_down`) `realisedMath.test.js` already trusts,
asserting the endpoint's response matches that fixture's already-proven `expected.totals` — proves
*this endpoint's wiring* (Firestore doc → `readAllPaged` → `RealisedMath`) without re-deriving
`RealisedMath`'s own math a second time in a different file.

**A pagination bug class this harness makes newly testable**: `ANALYSIS_PAGE_SIZE` is 500, and every
other computeAnalysis test fixture fits in a single page — none of them would ever touch the
`startAfter` cursor branch at all. Added one dedicated test seeding 501 synthetic transaction docs,
asserting both that the total count across pages is exactly 501 (no doc dropped or double-counted at
the page boundary) and that `collection().get()` was actually called 2+ times (proving the second page
was fetched, not silently short-circuited). This is the one test in the new file whose absence would
have let a real off-by-one at the pagination boundary ship silently.

**One `require.cache` pattern that does NOT work, and why**: tried swapping
`require.cache[firestorePath].exports.getFirestore` mid-test (after `installMocks()` already ran) to
simulate `provisionMember`'s `db.runTransaction()` failing. Failed with the response still `200`, not
the expected `500`. Root cause: `index.js` does `const { getFirestore } = require("firebase-admin/
firestore")` — a plain destructure — at MODULE LOAD time. That copies the *function reference* into
`index.js`'s own local `const` once; it is not a live binding to `module.exports`, so any later
mutation of `require.cache[...].exports` has zero effect on the reference `index.js` already holds.
This is the same load-order constraint Skill 46 already worked around for `GatewayLogic`/
`BatchMutationLogic` (install the mock into `require.cache` *before* `index.js`'s first `require()`)
— the difference here is a fix attempted *after* that first require, which is exactly the case that
constraint rules out. Fixed properly: added a `mockState.runTransactionError` flag read *inside* the
one `runTransaction` closure `index.js` actually holds a reference to (read live, at call time, from
the shared mutable `mockState` object — the same mechanism every other error-injection flag in this
harness already uses), rather than trying to swap the module out from under an already-bound
reference.

**Two honest, not-fixed findings surfaced by chasing coverage numbers rather than trusting them**:
`index.js`'s `canAssignRole()` has an `else return false` branch (line ~506) that is unreachable via
its only call site — `provisionMember` already rejects any caller whose role isn't `owner`/`admin`
before `canAssignRole` is ever invoked, so it's only ever called with one of those two actor roles.
Not exported, so not directly unit-testable either. Likely-dead defensive code, not a bug — flagged in
the roadmap rather than deleted speculatively or force-tested via an artificial export. Similarly,
`send()`'s `catch` block (the `JSON.stringify`-failure safety net documented in its own header comment
as "not currently proven to be the cause of" a *different*, already-closed investigation) has no
reachable trigger through any current handler's real response-construction code — every response body
in this file is built from plain, non-circular fields by hand. Both are pre-existing, not introduced by
this arc's changes, and both apply equally to the 3 endpoints Skill 46 already covered, not just the 5
this arc added.

## Skill 53: Closing a coverage asymmetry that was an authoring artifact, not a scope decision

**Problem**: `docs/superpowers/E2E-TESTING-ROADMAP.md` flagged, but didn't fix, an asymmetry in
`functions/test/index.handlers.test.js`: `recordMutation` had a full auth/error matrix (401
missing-token, 401 invalid-token, 403 no-tenant-context, 400 invalid-body, 500 write-failed) but
`recordDelta` only had 3 tests and `recordMutationsBatch` only 3, missing most of that matrix, and
none of the three had a 405 method-not-allowed test. All three endpoints share the exact same
`OPTIONS` → method-check → token-parse → `verifyIdToken` → validate → `deriveContext` → lib-call →
response-translation shape, so there was no structural reason for one to be covered better than the
other two.

**Root cause**: not a deliberate scope decision. The file's own header comment says its purpose is
catching Skill 43's bug class (a `lib/` result silently mis-forwarded into the HTTP response) —
Skill 43's actual bug lived specifically in `recordMutation`'s conflict-forwarding, so that's the
endpoint that got the full investigative pass. `recordDelta`/`recordMutationsBatch` each got just
enough to prove the same response-forwarding pattern once (their own conflict-shape regression
test) plus a happy path, not because anyone decided they needed less coverage, but because the file
grew across several separate sessions each focused on whatever bug or feature motivated that
session, never a single symmetric coverage pass across all three.

**Fix**: added the missing cells — `recordMutation` gained a 405 test (the one thing it was
missing); `recordDelta` gained 401 invalid-token, 403, 400, 405, and 500 tests; `recordMutationsBatch`
gained 401 missing-token, 401 invalid-token, 403, 405, and 500 tests. 11 new tests total, all
mirroring `recordMutation`'s existing test bodies verbatim in structure (same `mockState.
verifyIdToken` override for 401, same `mockState.docs = {}` for 403, same `mockReq({ method: "GET"
})` for 405, same `require.cache`-swap-then-restore pattern for the 500 write-failed case — applied
to `GatewayLogic.applyDelta` and `BatchMutationLogic.applyMutationsBatch` respectively instead of
`GatewayLogic.applyMutation`). No harness changes needed — `testSupport/handlerHarness.js` already
exposed everything required, confirming the roadmap's own "no new mocking needed" note.

**Result**: `functions/` suite 163 → 174 tests, 0 failures. `index.js` line coverage 95.32% →
99.32%. The two lines still uncovered (`send()`'s `JSON.stringify`-failure catch, `canAssignRole`'s
unreachable `else` branch) are the same two pre-existing, already-documented findings from Skill 52
— confirmed still true, not rediscovered as new gaps, and deliberately not touched here: there is no
legitimate code path that reaches either one, so a test forcing them would be exercising test-only
scaffolding, not real behavior.

**Lesson, generalized**: a file's own justification comment ("this file exists to catch bug class
X") is worth re-reading with a skeptical eye once the file has grown past its original single
motivating bug — it can explain *why* coverage is asymmetric across the things the file nominally
covers equally, without anyone having decided that asymmetry was correct. Worth checking any test
file that grew incrementally across several unrelated sessions for the same pattern: does its
current coverage match its stated scope, or just its history?

## Skill 54: Verifying sandbox execution capability instead of asserting it — real `qmltestrunner` works here, the Firebase emulator specifically doesn't (and exactly why)

**Problem**: stated to Taher, mid-session, that this Cloud sandbox "can't run qmltestrunner" and
"can't run the Firebase emulator" as a blanket justification for scoping a task to Cloud-Functions-
only work. Both claims were assumptions carried over from general priors about the sandbox
(restricted network egress, no Qt toolchain by default), not something actually checked against
*this* sandbox's real capabilities. Taher pushed back: sandbox execution limits — real or assumed —
shouldn't gate what code gets written, since CI and his own machine are the actual verification
layer regardless. That pushback is what prompted actually checking instead of continuing to assert.

**What checking found — qmltestrunner**: `apt-cache policy qt6-declarative-dev` shows a real,
installable `6.4.2+dfsg-4build3` candidate from `archive.ubuntu.com` (already on this sandbox's
network allowlist). Installed it plus every `qml6-module-*` package the actual test suite's imports
needed — this took several rounds of install-run-read-the-next-missing-module, not one shot:

```
qt6-declarative-dev qml6-module-qttest qml6-module-qtquick qml6-module-qtqml \
qml6-module-qtquick-controls qml6-module-qtqml-workerscript qml6-module-qt-labs-platform \
qml6-module-qt-labs-qmlmodels qml6-module-qt-labs-folderlistmodel qml6-module-qtquick-layouts \
qml6-module-qtquick-dialogs qml6-module-qtquick-shapes qml6-module-qtqml-models \
qml6-module-qtquick-window
```

Run headless with `QT_QPA_PLATFORM=offscreen /usr/lib/qt6/bin/qmltestrunner -input tests -platform
offscreen` (note: the binary is at `/usr/lib/qt6/bin/qmltestrunner`, not on `PATH` by default).
Result: **315 passed, 22 failed** — every failure is `Type AuthStore unavailable`, all from the
same root cause Skill 47 already documented (`AuthStore.qml` does `import QtCore; Settings { ... }`,
and `Settings` didn't move into the `QtCore` QML module until a later Qt 6 minor than this
sandbox's apt-installable 6.4.2 — CI runs 6.8, where it's fine). One failed-to-compile singleton
breaks the whole `qml/model` qmldir for every file that transitively imports it, so this shows up as
a fixed-size floor unrelated to whatever a given session's diff touches — confirmed by running on
an unmodified `main` checkout too, same 22. (Skill 47's version of this note said 14 files, from
2026-08-22 — the suite has grown since; same root cause, bigger blast radius, not a new problem.)

**What checking found — Firebase emulator**: `npm install -g firebase-tools` succeeds (npm registry
is allowlisted) and `firebase emulators:start` runs — gets past config parsing, port-checking, all
of it — right up to `firestore: downloading cloud-firestore-emulator-v1.22.0.jar...`, which fails
with `Error: download failed, status 403: Host not in allowlist: storage.googleapis.com`. Precise,
not vague: it's specifically the emulator JAR download that's blocked, nothing upstream of it. If
this sandbox's network allowlist ever adds `storage.googleapis.com`, the emulator itself may well
start — untested past that point, since it wasn't reachable to test further.

**Fix (to the two prior sessions' documentation, not to any code)**: `AGENTS.md`'s Testing & QA
Agent section had two separate wrong "Skill 46" cross-references (should've been Skill 47 both
times — Skill 46 is the unrelated Firebase-functions-handler-testing skill) — both corrected in
place rather than left wrong, with a forward-pointer to this skill for the current package list and
count. Also added `scripts/setup-sandbox-qmltestrunner.sh` — the package list above as a runnable
script, so the next Cloud session doesn't repeat the several rounds of trial and error it took to
find it.

**Lesson, generalized, and the actual point of writing this down**: "the sandbox can't do X" is a
claim like any other technical claim — it needs a check, not a recollection. The check here (`apt-
cache policy`, an actual install-and-run attempt, reading the exact 403 message instead of stopping
at "it failed") took a handful of tool calls and turned a vague, overly broad limitation into two
precise, different findings: one capability that was simply never tried before (qmltestrunner — now
usable directly, no scratch-copy trick needed) and one that's genuinely blocked, with the exact
missing allowlist entry named. Vague unverified limitations are worse than either outcome on its
own: they make a real block ("Firebase emulator needs `storage.googleapis.com` allowlisted") sound
the same as a solvable one ("nobody had checked whether `apt` has Qt"), and Taher can't act on
either without knowing which is which.
## Skill 55: A PR flagged as "likely conflicts" for 6 days turned out to have exactly one conflicting
line, and it wasn't in the code

PR #49 (`review/post-pr45-qml-audit`) sat since 2026-08-26 flagged in the roadmap as `mergeable:
false` / `dirty`, with a coordination note guessing it overlapped Skill 52/53's handler-test work on
the same function. Guess wasn't checked before this session — it was checked now, on explicit
instruction to resolve it. `git merge --no-commit --no-ff` against current `main` surfaced exactly
one conflict: `CHECKPOINT.md`, which conflicts on every branch older than a session or two by design
(it's rewritten every session). `functions/index.js`, the new `lib/httpResponse.js`, and its test
file all merged clean — the extraction touched the same function Skill 52/53 later added tests for,
but at the call-site/wiring level, not the same lines, so no actual collision.

**Verification before completion, not instead of it**: ran the full `functions/` suite after
resolving (178/178, up from 174 on `main` — the 4 new `httpResponse.test.js` tests), checked
coverage before claiming the extraction improved anything (`index.js` 99.32% → 99.88%, the two
try/catch lines move out of `index.js` entirely and land at 100% coverage in their new home,
confirmed by direct measurement not by trusting the PR body's description of its own tests).

**Generalized point**: "mergeable: false" from the GitHub API doesn't say what conflicts, only that
something does — a stale checkpoint doc and a genuine logic collision produce the identical API
response. A 6-day-old dirty flag on a small, well-scoped, well-tested PR was worth 90 seconds of
`git merge --no-commit` to actually look at, rather than continuing to defer it on the strength of a
plausible-sounding guess from a different session that never checked either.

## Skill 56: PR CI status comment — researching QML coverage tooling first surfaced why "just add
% coverage gates" wasn't the ask that got acted on

Taher first asked about generating test-coverage reports (unit/PR-diff/overall) across all three
test suites. Research (web search, not assumption) found the three layers are not equally tractable:
Node's built-in `--experimental-test-coverage` and the Firestore emulator's native
`ruleCoverage` endpoint are mature, free, and near-zero CI-time cost; QML/JS coverage has no mature
free tool for Qt6 — Coco is commercial, `qoverage` (Qt6-native, `qmldom`-based) is pre-alpha. Recommendation
given to Taher: don't gate CI on a pre-alpha instrumenter's numbers — a wrong number is worse than
no number, since it gets treated as ground truth in merge decisions. Deferred rather than
implemented, on Taher's call — a case of surfacing the tooling gap and recommending against
building on it rather than proceeding just because a tool technically exists.

**What got implemented instead, same session**: a `pr-comment` job in `checks.yml` that posts (and
upserts, not duplicates) a single PR comment summarizing all four test jobs — success counts on
green, per-job failing-test name+reason+logs-link on red. Deliberately thin I/O glue
(`post-ci-comment.js`) around three pure, independently-unit-tested modules:
- `parse-junit.js` — dependency-free JUnit XML parser. Scoped narrowly to the two generators this
  repo actually produces (`qmltestrunner -o results.xml,junitxml` and
  `node --test --test-reporter=junit`), not a general XML parser.
- `resolve-job-url.js` — matches a job's display name against the GitHub "list jobs for run" API
  response to get its direct log-page URL, so every row/failure links straight to that job's logs
  instead of just the overall run.
- `build-summary.js` — pure markdown-builder function, network/filesystem-free, so comment format
  changes can be verified with plain assertions.

**Real bug caught by the test suite, not by inspection**: the first `extractAttr` regex for pulling
`name="..."` had no word boundary, so it matched inside `classname="..."` and returned the
classname's value as the test's name. A test titled "unnamed testcase falls back to placeholder
name" failed with `actual: 'c'` instead of the expected placeholder — caught immediately by running
`node --test` locally (pure Node, no Qt/Firebase toolchain needed, so this one didn't have to wait
on CI to catch). Fixed with a `\b` boundary: `classname=` and `name=` share the substring `name=`,
but `\b` correctly refuses to match at the `s`/`n` boundary inside `classname` (both word chars) while
still matching after a space or `<testcase `.

**Design decisions worth remembering if this needs extending**:
- Uses the built-in `GITHUB_TOKEN` scoped via job-level `permissions:` (`pull-requests: write`,
  `actions: read`), not Taher's PAT — works on forked-PR CI runs (a PAT wouldn't/shouldn't be
  exposed there) and follows least-privilege, matching the existing per-job `permissions:` pattern
  already in `checks.yml`.
- Upsert via a marker comment (`<!-- ci-status-comment:checks.yml -->`) — finds and `PATCH`es the
  existing comment on re-push instead of accumulating a new comment per push.
- `continue-on-error: true` on the artifact-download step and defensive `null`-parsed handling for
  any job with no `results.xml` — a job that crashed before its own upload step (npm ci failure, Qt
  install failure) is a real, reportable state ("produced no test results"), not a reason to crash
  the comment job and lose the report entirely.
- Runs the comment script's own unit tests (`node --test .github/scripts/__tests__/*.test.js`) as a
  CI step *before* trusting the script to post — a bug in the parser/builder should fail loudly, not
  silently post a garbled comment.

**Follow-up fix, same day, first real PR run:** the quoted form
(`node --test "./.github/scripts/__tests__/*.test.js"`) passed locally in this sandbox (Node
v22.22.2) but failed on CI (`actions/setup-node@v4` pinned to `node-version: '20'`) with
`Could not find '.../__tests__/*.test.js'` — Node 22's test runner accepts a glob pattern as a
literal CLI argument and expands it itself; Node 20's does not, and with the argument quoted the
shell never got a chance to expand it either, so Node just looked for a file literally named
`*.test.js`. Fix: drop the quotes (`node --test .github/scripts/__tests__/*.test.js`) so **bash**
expands the glob into separate literal file arguments before Node ever sees it — portable across
any Node version, since at that point Node is just given explicit file paths, not a pattern it has
to interpret itself. General lesson: a script verified only in this sandbox's Node version isn't
verified against CI's pinned version — check what CI actually runs before treating a local pass as
proof, especially for anything touching CLI argument/glob-expansion semantics that differ by
runtime version.
## Skill 57: Bulk-import chunking — an oversized batch retried forever in silence, and the fix was mostly deletion, not addition

**Files**: `qml/model/Gateway.qml` (`maxBatchSize`, `_chunkItems`, `_classifyBatchMutationFailure`,
`batchMutationFailedPermanently` signal, `recordMutations()`, `_sendBatch()`),
`qml/model/InventoryStore.qml` / `OrdersStore.qml` / `SupplierStore.qml`
(`_onBatchMutationFailedPermanently`), `qml/pages/ImportPreviewDialog.qml` (`_finishApply`),
`functions/lib/batchMutationLogic.js` (comment only, no behavior change), 33 new test cases across
`tests/tst_Gateway.qml`, `tests/tst_InventoryStore_upsertMany.qml`, `tests/tst_OrdersStore_mutations.qml`,
new `tests/tst_SupplierStore_batchMutationFailedPermanently.qml`, new
`test/e2e/tst_BulkImportChunkingE2E.qml`, plus 1 pinning test in `functions/test/batchMutationLogic.test.js`.

**The bug**: `Gateway.recordMutations()` sent an arbitrarily large `items` array as ONE outbox
entry / ONE HTTP call, with zero awareness of `functions/lib/batchMutationLogic.js`'s
`MAX_BATCH_SIZE=200`. Past that cap the server correctly rejects the whole batch with 400
`batch-too-large` — but `_sendBatch()`'s failure branch treated that identically to a transient
5xx/network blip (`OutboxStore.markFailed()`), and `OutboxStore`'s backoff schedule caps at 10
minutes but never terminates. A >200-row import retried the exact same doomed request every 10
minutes, forever, completely silently, while `InventoryStore._upsertManySync()` (and the identical
pattern in `OrdersStore.upsertMany()`) had already committed every row to local state and reported
success before the HTTP round-trip even started. Local and remote state diverged permanently with
zero user-visible signal — reported as "import finishes but nothing past row 200 actually saved."

**The fix, in one sentence**: chunk once, at the single choke point (`Gateway.recordMutations()`),
so all 3 callers (`InventoryStore`/`OrdersStore`/`SupplierStore`) get fixed by one change; classify
batch failures as terminal (never-will-succeed payload-shape errors) vs. transient (keep retrying)
instead of treating every non-conflict failure the same; reconcile a terminal failure through the
exact same signal-driven pattern this file already uses for CAS conflicts
(`mutationConflicted` → `_onMutationConflicted`), reusing `Toast`/`ActivityLog` rather than
inventing new UI.

**Where "survives interruption" came from for free — the actual point of this skill entry**: the
first full design pass (see this session's checkpoint) planned a brand-new `ImportSessionStore`
singleton — a Settings-backed ledger tracking which chunks of a logical import were pending/failed,
specifically to satisfy "save status so an import survives interruption." A `/ponytail` pass on
that design before writing any code cut it entirely. Reasoning: `OutboxStore.enqueueBatch()`
already persists to Settings *before* `recordMutations()` returns — chunking into N
`enqueueBatch()` calls instead of 1 oversized one means all N chunks are durably on disk before the
caller's local commit even happens, and `OutboxStore`'s existing drain loop already resumes them
automatically on relaunch. The server's `requestId:entityId` audit-log dedup (already implemented
in `applyMutationsBatch`, no client change needed) makes a chunk that partially committed before a
crash safe to blindly retry, as long as its `requestId` stays stable across retries — which it
already does, since `OutboxStore` never regenerates a queued item's `requestId`. A parallel session
ledger would have been tracking a fact `OutboxStore` already tracks, for a durability guarantee
that already existed structurally the moment chunking landed. The lesson isn't "ponytail cut scope"
in the generic sense — it's that *the explicitly-requested durability requirement was already
satisfied by an existing subsystem*, and the design draft almost duplicated it out of momentum
(having just designed the chunking piece, a tracking-store felt like the natural next component to
build) rather than actual need. Checking "does something already give me this" before writing a new
persistence layer would have skipped an entire design phase.

**Narrow terminal-vs-transient classification, not "any 4xx"**: `_classifyBatchMutationFailure`
only treats the five specific `validateBatchMutationRequest` error strings (`unsupported-entity`,
`missing-fields`, `empty-batch`, `batch-too-large`, `unsupported-action`) as terminal — deliberately
narrower than "any 4xx is definitive." 401/403 describe caller *state* (token, tenant context) that
legitimately changes between retries without the payload changing at all; the five listed errors
describe the *payload itself*, which is identical on every retry. This mirrors reasoning
`_parseMutationConflict`'s own header comment already stated for the single-item send path — same
philosophy, not a new one invented for batches. An unrecognized 4xx error string (e.g. a future
validation error added to `batchMutationLogic.js` without updating this allowlist) falls through to
the conservative default (keep retrying), not a silent give-up.

**Every item this path ever sends is `action: "create"`** — confirmed via `grep`, not assumed,
across all 3 callers. Overwrite/update rows route through the single-item `Gateway.recordMutation`
via `DataModel.updateProduct`/`updateOrder` instead, which already has working CAS-conflict
handling and never touches this batch path. This is why the rollback handlers are safe to
unconditionally *remove* a failed entityId from local state rather than needing to distinguish
"remove a row that never existed" from "revert someone else's edit" — the latter case structurally
cannot occur on this path.

**Known, documented gap, not silently ignored**: `SupplierStore`'s rollback doesn't cascade into
`InventoryStore` — if a product-import CSV discovers a new supplier and that supplier's own batch
chunk fails permanently while some of the SAME import's product rows (referencing that supplier by
id) already succeeded, those products are left pointing at a now-locally-removed supplier until the
next full re-sync. Judged out of proportion for this fix (requires the size cap not to be the
cause, post-chunking-fix, so a real validation bug in `addSupplierWithIdMany`'s payload — expected
to be rare) — noted in `SupplierStore.qml`'s handler comment for whoever hits it next, not fixed
speculatively.

## Skill 58: `DataModel.qml`'s dispatcher Connections block called an undeclared `logic` — and AGENTS.md already said not to write the tests that found it

**What happened**: `feature/product-order-delete-ui` added row-level delete buttons for products
and orders. Its new test, `tst_DataModel_deleteGuards.qml`, was the first test ever to fire
`logic.deleteOrder(...)`/`logic.deleteProduct(...)` as real signals into a real `DataModel`
instance rather than calling a private function directly. First CI run: all 9 of its tests
failed, `ReferenceError: logic is not defined`, thrown from every
`logic.errorOccurred(...)`/`logic.orderDeleted(...)`/etc. call inside `DataModel.qml`'s
`_logicBus` Connections block. `logic` was never declared anywhere in that file — the correctly
wired property is `dispatcher` (`property alias dispatcher: _logicBus.target`, set from
`Main.qml`'s `DataModel { dispatcher: logic }`). Pre-existing on `main`, not introduced by that
branch — `DataModel.qml` wasn't part of its diff. All 34 real call sites in the block were
`logic.` and needed renaming to `dispatcher.` (one further mention is a code comment describing
the correct *external* call pattern from `Main.qml`, left alone).

**Production implication, not just a test artifact**: the guard-refusal lines (role check,
open-order-reference check, completed-order check) hit `logic.errorOccurred(...)` *before*
emitting anything, so a blocked delete has very likely been failing completely silently in the
real running app too — no crash, no error modal, nothing a user would see, just a console
`ReferenceError`. This directly contradicted an earlier claim in that branch's own spec doc that
the permission-error path was "already fully handled, verified" — that verification was reading
the code and confirming `logic.errorOccurred(...)` looked like a normal signal emission, which is
exactly the failure mode a static trace can't catch. Only real execution surfaced it, and no
test had ever provided that execution before.

**The second finding, arguably more instructive**: the same CI run also failed to *compile* two
other new test files (`tst_InventoryPage_deleteButton.qml`, `tst_OrdersPage_deleteButton.qml`) —
`Type InventoryPage unavailable`, traced through `GlassHeader` → `Constants.qml` → `import
Felgo`, which the "QML Tests" CI job's plain-Qt install can never satisfy. This document already
says exactly that, in the Testing & QA Agent section, written before this branch existed: *"Page-
level QML that needs the full Felgo `App` context (`dp()`/`sp()`/`Theme`/`GlassHeader`) cannot
load under the runner."* Writing those two test files was avoidable rework — the answer was
already sitting in this file, one section away from the test-writing conventions being followed,
and wasn't checked first.

**The actual lesson**: two different kinds of "trust but verify" failure in one CI run. The
`logic`/`dispatcher` bug is a reminder that reading code carefully is not the same as running it
— an undefined-identifier bug reads perfectly normally in isolation, because `logic.foo(...)`
*looks* like every other correct signal emission in the file. Only execution (or, short of that,
a grep for where the identifier is actually declared) catches it. The Felgo-compile failure is a
reminder that this project's own architecture docs are a first stop, not a formality — the exact
constraint that would have prevented writing two doomed test files was already documented, and
checking AGENTS.md's Testing & QA Agent scope before deciding *what kind* of test to write for a
UI change would have caught it for free.

**Fixed**: all 34 real `logic.` call sites in `DataModel.qml`'s Connections block renamed to
`dispatcher.`. The two Felgo-dependent test files were moved (not deleted) to new
`test/felgo-dependent/` — no CI job's `qmltestrunner -input` points at it, confirmed by reading
`.github/workflows/checks.yml` rather than assuming; see that directory's README. Full writeup:
`docs/superpowers/KNOWN-ISSUES.md`, correction notes in
`docs/superpowers/specs/2026-08-30-product-order-delete-ui.md` and that branch's test plan.

## Skill 59: A "revenue-only" ledger event needs a tax delta too, whenever the line it adjusts is taxable

**Bug, reported by Taher 2026-09-02**: product cp 50 / sp 60 / tax 5%, complete a 1-unit order
(tax 3, total 63). Add a 5% discount, no quantity change — expected tax 2.85 / total 59.85 per
Taher's own worked math, app showed tax still 3. Return the item afterward — expected the order
to net to exactly 0, app left a 0.15 phantom residual.

**Root cause, traced statically (no Qt toolchain in this sandbox — see Skill 54/this file's
standing rule about relying on CI)**: `OrdersStore.applyAdjustment` deliberately sources a
*completed* order's tax/total from `TransactionStore.totalsForOrder(orderId)` rather than a live
recompute, because a completed order's own line objects (single tax rate each) can't represent
mixed-vintage tax when units were added at a different rate after the fact — a real, intentional
design choice, not the bug. `totalsForOrder` summed tax from `sale`/`return` events only;
`TransactionStore.recordPriceAdjust` — the function both the discount-rate-edit scanner and the
price-only-modify block in `DataModel._tryAdjustOrder` call to book a post-completion line change
— wrote a `price_adjust` event carrying a signed **revenue** delta and explicitly **no tax field**,
by prior design (the old header comment said so outright: "price_adjust has NO tax field →
contributes 0 (revenue-only)"). That's correct for a genuinely tax-free adjustment, but a discount
or price edit on a *taxable* line changes net without ever touching the immutable original sale
event's stamped `tax` field — so the order's authoritative tax stayed frozen at its pre-edit value
forever. A later full return then correctly reverses tax at the *live*, post-edit rate (via
`OrderMath.allocate` on the current persisted order — that half of the pipeline was never wrong),
which is exactly what turned a silent staleness into a visible, non-zero residual: the return
reverses more tax than the frozen sale-event tax minus zero price_adjust contribution ever
accounted for.

**Two call sites, one root cause — found by tracing the function, not by grepping for "discount"**:
searching for the literal word "discount" would have found only the discount-rate-edit scanner.
`recordPriceAdjust` has a second caller (`DataModel.qml`'s price-only-modify block, unit-price
corrections on already-completed units) that already had access to the line's `taxable`/
`taxPercent` fields (via `OrderAdjust.diffLines`'s delta objects, which already carry them — no new
lookup needed) but, like the discount site, never used them for tax. Same defect, same fix,
one shared root: `recordPriceAdjust` itself is where the fix belongs, not either caller
individually — fixing only the reported call site would have left the second one's report bug
un-reported but just as real, waiting to surface on its own.

**Fix**: `recordPriceAdjust` gained an optional `taxRate` parameter and now computes
`taxDelta = revenueDelta * (taxRate/100)` internally (single source of truth for the sign
relationship, rather than duplicating that formula at each call site), writes it to the event's new
`tax` field, and **returns** `{ revenueDelta, taxDelta }` so each caller can fold the *full*
customer-owed amount (net delta + its tax) into its own `refundAmount` without re-deriving the sign
math a second time — previously the function returned nothing at all, since nothing needed its
output before this. `totalsForOrder` now sums `price_adjust.tax` alongside `sale`/`return` tax. Both
callers pass the line's own current `taxable`/`taxPercent` — the same fields every other tax
computation in this codebase already reads (`OrderMath.lineTax`, `computeOrderTotals`), so this
isn't a new convention, just extending an existing one to a call site that had been silently
exempt.

**Scope boundary — raised, then bundled in on Taher's explicit call**: `qml/helper/RealisedMath.js`
(and its Node port, `functions/lib/realisedMath.js`) aggregates Analysis/Reports totals from the
same event log, and its `_accumulatePriceAdjust` helper had the identical gap — it read `e.total`
for revenue/profit but never `e.tax` for any event kind including `price_adjust`. Flagged to Taher
as a separate decision rather than silently bundled in the first pass, since it's a different code
path with its own reconciliation invariants (`byDimension` vs `totals`, supplier-filter behavior).
Taher's answer: bundle it in, and add tests for both bugs. Fixed the same way as the order-level
fix — a new `_priceAdjustTaxShare(e, revenueShare)` helper (`revenueShare / e.total` recovers the
exact proportional tax, since `e.tax/e.total` is a constant ratio per event by construction of
`recordPriceAdjust`) is now folded into all FIVE places `_accumulatePriceAdjust`/`byDimension`
distribute a `price_adjust` event's revenue: the order-wide slice loop, the supplier-lineage slice
loop, the no-lineage "Unknown" bucket, the default single-key branch, and `byDimension`'s own
scope-filtered branch. `bucketWalk` untouched — it only ever reports `"net"`/`"profit"` metrics,
never a `"tax"` time series, so there's nothing there to fix.

**The Node port could actually be run and verified for real, unlike the QML side** — 9 tests in
`functions/test/realisedMath.test.js` (5 pre-existing + 4 new: the two sliced-distribution paths,
the no-lineage fallback, and a tax-specific reconciliation invariant), executed via
`node --test test/realisedMath.test.js`, genuinely 9/9 passing. Ran the FULL `functions/` suite
too (`npm install` then `npm test`) to check for regressions elsewhere that touch RealisedMath
(`index.js`'s `computeAnalysis` handler is the only other consumer) — 195/195 passing, no
regressions. This is real, executed proof for the Node port; the QML port (`qml/helper/
RealisedMath.js`) got the byte-identical fix and a byte-identical `node --check` syntax pass on
the stripped `.js` file (valid JS, not a QML/Qt-API check), plus the same 4 scenarios mirrored into
`tests/tst_RealisedMath.qml` and `tests/tst_RealisedMathParityFixtures.qml` — still pending a real
`qmltestrunner` run via CI, same status as every other QML test in this repo.

**Test-writing note**: found the existing `tests/tst_AdjustDiscountRepro.qml` already covered the
NET side of this exact discount-scanner code path — but only ever with `taxable: false` fixtures,
which is precisely why a tax-side gap in the same code could sit unnoticed through a session that
had *already* fixed and tested the net-side version of this bug class. Extended that file with a
`taxable: true` companion case using its own established "hand-mirror the formula" convention,
rather than treating it as fully covered because *a* test with a similar name already existed —
"there's a test for this area" and "there's a test for this specific combination of fields" are
different claims, and the gap here was entirely in which fixture values got exercised, not in
whether the code path was reachable at all.

## Skill 60: Finding every instance of a bug pattern — a checklist beats re-deriving the trace from scratch each time

**Context, 2026-09-15**: after fixing the order-completion double-submit bug (see this file's Skill
61/62/63, from the branch this one was rebased onto — numbering renumbered on merge per this file's
own append-only convention), Taher asked for a full-codebase sweep for the same *pattern*, not just
the one instance. Found two more Critical instances (`ConfirmReturnSheet`/`_tryAdjustOrder` for
exchanges, `NewOrderDialog` for duplicate order creation) and one Medium (`InviteMemberDialog`) —
full detail in the new `docs/superpowers/ASYNC-REENTRANCY-BUGS.md`.

**The reusable method, distilled into a 4-question checklist** (see that file's own "How to tell if
a given action is actually at risk" section for the full version):
1. Does the action's `DataModel` handler call a callback-TAKING Store/Gateway function
   (`deductStock`, `recordDelta`/`recordMutation`, an ID-minting call)? Those depend on a real
   network round trip. A callback-LESS local-apply helper resolves synchronously in this
   codebase's offline-first design and isn't at risk.
2. Does the triggering dialog/page wait for a real completion signal before allowing the action
   again, or does it fire-and-close/reset immediately?
3. Is there a `DataModel`-layer in-flight guard independent of the UI, or is the UI gap the *only*
   thing standing between this and a duplicate write?
4. Is anything relying on `LockManager` for protection here? It doesn't provide any against the
   SAME user re-entering their own still-resolving action — its server-side `acquireLock`
   deliberately re-grants the same `actorUid` (needed for renewal heartbeats).

**How the sweep was actually done, mechanically**: `grep`'d every `BottomSheet`-derived dialog
(`grep -rl "^BottomSheet {"`) for `onPrimaryClicked` presence vs `busy`-usage absence, producing a
short list of candidates in one pass rather than opening all 20 files cold. Then traced each
candidate's signal chain (`grep`'ing `Main.qml` for the dialog's own signal name, then the
resulting `logic.*` signal, then its `DataModel.on*` handler) to answer question 1 above — most
candidates turned out to call callback-less local-apply Store functions (`EditProductDialog`,
`StaffDetailDialog`, delete flows) and were **not** actually at risk despite superficially matching
"has `onPrimaryClicked`, lacks `busy`." Recording those negative results (the "Checked, not
affected" section) is as valuable as the positive findings — it's the difference between "we
looked and it's fine" and "we didn't look," which matters the next time someone touches one of
those files and wonders whether this pattern applies to it too.

**General lesson**: once a bug turns out to be an instance of a *pattern* rather than a one-off,
the highest-leverage next step is turning the diagnosis into a checklist and running it
systematically (grep first, trace only the candidates that survive the grep), rather than either
(a) declaring the one fix done and moving on, or (b) re-deriving the full architectural trace from
scratch for each file by reading it top to bottom. The checklist itself is the reusable artifact —
put it in the tracking doc, not just in this session's head.

## Skill 61: A local-cache status check can't guard against re-entrancy — the field it reads only updates at the END of the async chain it's supposed to be guarding

**Bug, reported by Taher 2026-09-14 via `/superpowers:systematic-debugging`**: approve a pending
order, then press Approve again before the first completion's write actually resolves (no busy
indicator existed to say one was in flight) — stock got deducted twice and the sale recorded
twice. Order cart still showed the correct 1 item (the order's own product-line quantity is never
itself duplicated), but Transaction History, Product History, and Sales Analysis all doubled.

**Root cause, traced statically (no Qt toolchain in this sandbox — see Skill 54/this file's
standing rule about relying on CI)**: `DataModel._tryCompleteOrder`'s only "already completing"
guard was `if (o.status === "completed") return`, reading `OrdersStore.getById(orderId)` — the
LOCAL cache. That field only flips to `"completed"` at the very end of the function (inside
`_afterAllDeltas`, after every line's FIFO consumption + `InventoryStore.deductStock` has actually
resolved). A second call for the same order arriving before the first one finishes sees the exact
same stale `"pending"` status, sails straight past the guard, and re-runs the entire stock
deduction + `SalesStore.recordSale` + `TransactionStore.recordSaleFromOrder` from scratch.
`SalesStore`'s own dashboard KPI is self-correcting (it recomputes from `OrdersStore` on demand
rather than accumulating — see its header comment, itself a fix for a near-identical prior bug
where a summary "was never decremented" on re-completion), so it didn't show the doubling; the
DISCRETE ledger writes (`TransactionStore.entries`) and stock deltas did, which is exactly what
Transaction History / Product History / Sales Analysis read from.

**The lock didn't save this, and can't be relied on to**: `LockManager`'s server-side
`acquireLock` (`functions/lib/lockLogic.js`) grants automatically when `current.holderUid ===
params.actorUid` ("sameHolder") — required so a renewal heartbeat can re-acquire its own lock, but
it means the SAME logged-in user re-entering while their own previous request is still in flight
sails through too. `OrdersPage._approveAllPending()` wraps each completion in a real
`LockManager.acquire`/`release` pair and still isn't protected against a same-user double-click for
this reason. Pessimistic locking (this codebase's existing mechanism) answers "is someone ELSE
using this," not "am I already in the middle of this myself" — those are different questions and
need different guards.

**Fix — two layers, one root cause ("no in-flight tracking for order completion, at any layer")**:
1. `DataModel.qml` gained `_completingOrderIds`, an explicit orderId → true in-flight set, set
   synchronously at `_tryCompleteOrder`'s entry (before any async call) and cleared on every one of
   its exit paths (stock-validation failure, delta failure, success). Independent of
   `OrdersStore`'s own stale status field, and independent of who's calling — it protects
   `OrderDetailDialog`'s save, `OrdersPage._approveAllPending`'s bulk loop, and `onAddOrder`'s
   auto-approve branch alike, for free.
2. `OrderDetailDialog.qml` — the dialog used to fire `logic.updateOrder` (a fire-and-forget signal)
   and call `dlg.close()` on the very next line, with zero connection to whether the underlying
   write had even started resolving. `BottomSheet.qml` already has a complete `busy`/`busyMessage`
   mechanism (disables the primary button, blocks tap-outside/Cancel/X) used correctly by
   `RestockDialog`/`AddProductDialog`/`AddStaffDialog`/`ImportPreviewDialog` — this dialog was the
   one holdout that never wired it up. Now sets `busy = true` before firing the update and waits
   for `logic.orderUpdated`/`logic.orderCompletionFailed` (scoped to the order this dialog issued
   the save for, since both are on the shared `logic` dispatcher and fire for unrelated orders too)
   before clearing `busy` and closing/showing the error. Notably, `_tryCompleteOrder`'s own header
   comment already said this exact design ("round 4," made genuinely async specifically so a
   caller could show a real busy indicator) was the "ORIGINAL ask" behind making the function async
   at all — the infrastructure was built for this and simply never got wired up on this one caller.

**Test-writing note**: every store call in this test suite resolves its callback SYNCHRONOUSLY (no
real network latency in the harness — see `tst_DataModel_adjustOrderSyncGuard.qml`'s header), which
means a second `_tryCompleteOrder` call issued *after* the first one returns can never actually
race it in a test. The only way to get a genuinely "still in flight" first call is to have the
SECOND call originate from INSIDE the first call's own still-executing callback chain — both new
tests in `tst_DataModel_completeOrderReentrancy.qml` temporarily stub
`StockBatchStore.consumeFifo` to fire the reentrant call from partway through the first call's FIFO
step, which is the direct in-process analogue of "second click arrives before the first click's
write resolves." Restored via a `TestCase`-declared property, not an expando property tacked onto
the (shared, pragma Singleton) store itself — no other test in this suite does the latter, and it's
not guaranteed storage.

**Still open, not fixed this pass (flagged to Taher, not bundled in)**: `OrdersPage.qml`'s
"Approve all pending" banner button has no busy/disabled state of its own either — a double-click
there is now safe from a DATA-correctness standpoint (Skill 61's `_completingOrderIds` guard
covers it), but still gives no visual feedback while it's working, same underlying UX gap as this
bug's report asked about for the single-order path. Left as a follow-up rather than pulled into
this fix — it's a different file, different UI surface, and the correctness issue (the actual
reported bug) doesn't depend on it.

## Skill 62: A QML `function` declaration is a compiled, read-only member — it can't be monkey-patched from a test the way a plain JS object's method can

**Found via real CI, same session as Skill 61** (`tests/tst_DataModel_completeOrderReentrancy.qml`,
first version): to simulate a second `_tryCompleteOrder` call arriving while the first is still
mid-flight, in a test harness where every store call resolves its callback SYNCHRONOUSLY (no real
network latency — see `tst_DataModel_adjustOrderSyncGuard.qml`'s header), the only apparent way to
get a genuinely "still in flight" first call is to have a stubbed dependency fire the second call
from partway through the first call's own execution. Reached for the obvious JS technique:
`StockBatchStore.consumeFifo = function(...) { ...fire reentrant call...; real.call(...) }`.

**This throws at runtime: `Cannot assign to read-only property "consumeFifo"`.** A `function
name(...) { }` declared at the top level of a QML `Item`/singleton is compiled into that type's
meta-object as an invokable method — a fundamentally different thing from a `property var name:
function(...) {}`, which WOULD be a mutable property holding a function value. Only the latter can
be reassigned from outside; every store in this codebase (`StockBatchStore`, `InventoryStore`,
`OrdersStore`, etc.) declares its methods the first way, so **none of them can be stubbed by
reassignment from a test**, however natural that pattern feels coming from plain JS/Node testing
(where this project's `functions/` suite uses exactly this kind of stubbing freely, via dependency
injection into plain modules — see `functions/lib/*.js`'s constructor-injected dependencies).

**Fix — test the guard directly instead of orchestrating a race the harness can't produce**: rather
than trying to make two REAL calls genuinely overlap, seed the guard's own internal state
(`dm._completingOrderIds = { orderId: true }`) to the exact condition a racing first call would
have left behind, then call `_tryCompleteOrder` once and assert it's rejected with no side effects.
This is the same style `tst_DataModel_adjustOrderSyncGuard.qml` already uses for its own guard
(`TransactionStore.hasMore = true`, set directly rather than orchestrating a real in-progress
paginated fetch) — recognized only after CI forced a rewrite, not applied by default the first
time. Also caught by the same failure: `dm._completingOrderIds` was never reset in `init()` — since
`DataModel { id: dm }` is instantiated ONCE for the whole `TestCase`, not per test function, any
property that isn't explicitly reset in `init()` leaks its value across every test in the file. A
"control" test with no stubbing at all (`test_still_short_circuits_sequential_non_overlapping_completions`)
failed for exactly this reason — a stale `true` left by an earlier (differently-failing) test in
the same run.

**General lesson for writing any future QML test that wants to intercept a dependency**: check
whether the thing you want to stub is a `property var` (stubbable) or a `function` declaration
(not stubbable by reassignment) before designing the test around interception at all. If it's the
latter and no test seam already exists, either (a) test the guard/state directly rather than
re-creating the exact call sequence that would produce it, matching the convention above, or (b)
flag to Taher that a dependency-injection seam may be worth adding to the production code
specifically for testability — do not silently work around it with something that only happens to
compile.

## Skill 63: `DataModel._tryCompleteOrder`'s happy path can't resolve synchronously in plain `qmltestrunner` — its callback is wired straight to a real Gateway/XHR round trip, unlike the callback-less local-apply helpers `_tryAdjustOrder` uses

**Found via real CI, same session as Skill 61/62** (`tests/tst_DataModel_completeOrderReentrancy.qml`,
second version): after fixing the read-only-property mistake (Skill 62), one test still failed —
`compare(first, true, ...)` on the most "ordinary" case in the file, a single unraced
`_tryCompleteOrder` call with no stubbing involved at all. Every other `DataModel` test in this
suite (`tst_DataModel_adjustOrderSyncGuard.qml` etc.) checks its result synchronously right after
the call and that works — so the natural assumption, uncorrected, was that this one would too.

**It doesn't, and can't in this harness.** Traced `InventoryStore.deductStock` (`qml/model/
InventoryStore.qml`): its callback parameter is invoked directly inside `Gateway.recordDelta`'s own
callback — `Gateway.recordDelta("inventory", productId, {stock: -qty}, floors, clamps, function(result)
{ ...; if (callback) callback(result) })`. `Gateway.recordDelta` (`qml/model/Gateway.qml`) enqueues
onto `OutboxStore` and calls `drainNow()` → `_sendDelta(item)`, which opens a real
`XMLHttpRequest` to the Cloud Function endpoint; the registered callback only fires from inside
`xhr.onreadystatechange` once `_classifyDeltaResponse` sees an actual, well-formed response body
(`_classifyDeltaResponse`'s `isRealResponse` check) — genuinely async, no synchronous shortcut. With
`AuthStore.idToken` empty (this suite's "offline" convention, used everywhere including the sibling
file), `_sendDelta` returns immediately at its very first line (`if (!AuthStore.idToken ...)
{ OutboxStore.clearInFlight(item); return }`) — **without ever invoking the callback at all**, not
even with a failure result. So in a harness with no live Firebase emulator, `deductStock`'s callback
simply never fires, and neither does anything downstream of it in `_tryCompleteOrder`.

**Why `_tryAdjustOrder`'s sibling tests don't hit this**: returns/adjustments use
`StockBatchStore.restoreFifo` / `InventoryStore.creditStockNoBatch` — both take NO callback
parameter at all (fire-and-forget local applies; see `creditStockNoBatch`'s signature and comment:
"Atomic server-side delta... instead of a whole-record CAS mutation"). `_tryAdjustOrder`'s own
success determination never waits on a Gateway round trip, so it resolves synchronously regardless
of `AuthStore.idToken`. `_tryCompleteOrder` is architecturally different on purpose — see Skill 61's
note that making it genuinely async (waiting on the real deduction) was the whole point of a prior
design round, specifically so a caller could show a real busy indicator. That same property that
makes the UI fix meaningful also makes its happy path untestable without a live backend.

**Fix — stop trying to reach the happy path, and use the "never resolves here" property directly**:
a call to `_tryCompleteOrder` in this harness sets `_completingOrderIds[orderId] = true` at entry
and then genuinely never reaches ANY of its own cleanup points (no live server to respond) — which
is, usefully, an exact stand-in for "still resolving," the real condition the reported bug's second
click walked into. Two REAL, sequential `_tryCompleteOrder` calls for the same order — no
monkey-patching, no manual state seeding — reproduce the guard's rejection behavior directly. The
already-completed short-circuit is tested by seeding `OrdersStore.orders` with `status: "completed"`
directly (a pure, synchronous, local read — no Gateway involved), matching
`tst_DataModel_adjustOrderSyncGuard.qml`'s own convention of seeding a guard's precondition rather
than orchestrating history to produce it. The stock-validation-failure path is also purely local/
synchronous (a plain `InventoryStore.getById(...).stock` comparison, no XHR) and is the one branch
in this file that gives genuine, CI-verified proof the guard-cleanup code executes at all — the
Gateway-dependent success-path cleanup is documented as tested by code review only, not by a
runtime assertion, with the true happy path deferred to E2E/on-device (same tier as
`OrderDetailDialog`'s own busy-state UI — see Skill 61 — which needs Felgo/a real device for the
same underlying reason: this is real backend-dependent behavior, not something `qmltestrunner
-platform offscreen` alone can exercise).

**General lesson**: before assuming a `DataModel` orchestration function's result is available
synchronously in a test (the default assumption in this suite, and usually correct), check whether
every one of its async legs goes through a callback-TAKING Gateway/Store call (`deductStock`,
`recordDelta`/`recordMutation` directly) or a callback-LESS local-apply helper
(`creditStockNoBatch`, `restoreFifo`). Only the latter resolves synchronously with `AuthStore.idToken`
empty in this harness; the former requires either a live emulator (E2E tier) or testing the
in-flight/rejected state directly rather than the eventual success state.

## Skill 64: `git checkout --ours`/`--theirs` mean the OPPOSITE of what they mean in a merge, during a `git rebase`

**Found while rebasing `fix/2026-09-14-order-completion-double-submit` onto `main` after PR #71
merged, 2026-09-15**: this repo's established rule is "`CHECKPOINT.md` conflict resolution rule:
keep the branch version automatically." In a normal `git merge`, `--ours` is the branch you're
currently on (here, the feature branch) and `--theirs` is the branch being merged in — so `--ours`
would correctly mean "keep the branch version." **During `git rebase`, this is reversed**: at each
replayed commit, `HEAD` is the commit being built on top of the new base, so `--ours` means "the
new base" (`main`, in this case) and `--theirs` means "the commit from the branch being replayed" —
the exact opposite of the merge convention, despite using identical flag names.

Ran `git checkout --ours CHECKPOINT.md` twice during this rebase (once per conflicting commit),
intending to keep the branch's own checkpoint content per the established rule — both times it
silently kept `main`'s content instead (the *other* session's checkpoint, for an unrelated audit
PR). The mistake wasn't caught by the rebase itself (no error, no warning — it's a fully valid,
silent resolution) — only by checking the actual restored file's content immediately after
(`head -3 CHECKPOINT.md` showed the wrong title) rather than trusting that the flag name matched
its merge-time meaning.

**Fix applied**: recovered the correct branch content via `git show <pre-rebase-branch-tip-sha>:
<path>` (the original branch tip is still reachable from its own ref/reflog, or from `origin` if
not yet force-pushed over) and manually restored it as a working-tree fixup, then amended it into
the rebase's own tip commit rather than adding a separate "oops" commit — keeps the log clean, and
is the same "squash rebase-induced duplicate commits" preference this file already states.

**General lesson — verify the mechanically "obvious" resolution, don't just trust it**: `--ours`/
`--theirs` are genuinely one of the most commonly misremembered pieces of git semantics precisely
*because* they invert between merge and rebase with zero syntax difference to signal it. Any
conflict-resolution rule written in terms of "ours"/"theirs" (as opposed to "keep branch version" /
"keep main's version" stated plainly) needs to be re-derived for whichever operation is actually in
progress, not pattern-matched from habit. After ANY automated or flag-based conflict resolution —
not just this one — check the actual resulting file content against what you expected before
moving on, the same way CI results get checked via the API rather than assumed from "it should have
worked."

## Skill 65: Fixing a UI-only re-entrancy gap needs a dedicated feedback signal, not the shared generic error bus — even when nothing here needs an entity-ID scope the way completion did

**Context**: `NewOrderDialog`'s double-submit fix (ASYNC-REENTRANCY-BUGS.md C-2) is a UI-only fix —
unlike completion (PR #70, Skill 61), there's no second call path into `OrdersStore.addOrder` for a
`DataModel`-layer guard to protect against, so `if (busy) return` + waiting for a real completion
signal in `trySubmit()` closes the whole gap on its own. But "wait for a real completion signal"
needed a signal to wait for, and `DataModel.onAddOrder`'s existing failure branch only emitted the
generic `dispatcher.errorOccurred(context, message)` — the same bus roughly a dozen unrelated
handlers across products/staff/orders/auth all fire onto.

**Why that generic bus isn't safe to gate a dialog's own `busy` reset on**: `errorOccurred` carries
no correlation back to which specific request failed — just a `context` string ("network", "auth",
"order", "inventory") reused across many call sites. Wiring `NewOrderDialog`'s
`Connections.onErrorOccurred` handler to reset `busy` on ANY `context === "network"` firing would
have "worked" in the sense of compiling and passing a casual manual test, but it's structurally
unsound: some OTHER handler's unrelated network failure firing while this dialog happens to be open
and busy would incorrectly clear this dialog's guard mid-flight — reopening the exact double-submit
window the fix exists to close, just via a different trigger than a second tap.

**The fix**: added a new, dedicated `orderCreationFailed(string errorMessage)` signal
(`Logic.qml`) and pointed `DataModel.onAddOrder`'s failure branch at it instead of the generic bus —
completing a success/failure PAIR that already existed for completion (`orderUpdated`/
`orderCompletionFailed`) but was only half-built for creation (`orderAdded` existed; no failure
counterpart did, because nothing needed dialog-side failure feedback for creation before this fix).
Deliberately did NOT add an orderId parameter the way `orderCompletionFailed(orderId, message)` has
one — there IS no order yet when creation itself fails, so there's nothing to scope by. This is safe
specifically because exactly one `NewOrderDialog` instance exists app-wide (declared once in
`Main.qml`) and `BottomSheet`'s own busy-driven close guards make it impossible to close this sheet
and start a genuinely independent second submission while the first is still in flight — the
"which request does this answer belong to" ambiguity that scoping exists to resolve for
`orderCompletionFailed` simply doesn't arise here. Don't copy the orderId-scoping pattern reflexively
onto every dedicated failure signal; scope by whatever the actual overlap risk requires, not by
habit from the nearest precedent.

**General lesson**: when a fix needs a dialog to react to "this specific request I just made either
succeeded or failed," check whether the failure path already has a signal scoped tightly enough to
answer that — a shared generic error bus almost never does, even if reusing it would compile and
pass a quick manual check. Adding the missing half of an already-existing success/failure pair is
usually a small, low-risk change (one signal, one emit-site swap) and is the actual "correct fix,
not a shortcut" call here, not scope creep.

## Skill 66: A structurally-correct `busy` guard reported as still-broken on-device is a reason to trace deeper and ask, not to rewrite blind — and `Gateway.recordDelta` fans a coalesced write out to every registered callback

**Context**: Taher on-device-tested `RestockDialog` (double-press Confirm → stock added twice) and
`NewOrderDialog` with auto-approve on (double-press Submit → order placed and completed twice),
right after this session's C-2/F-2 fix for the latter had already been pushed. Instructed to apply
"mark busy true immediately after the check, then execute logic" "everywhere."

**What the investigation actually found**: `RestockDialog.onPrimaryClicked` already has that exact
shape — `if (busy) return` first, `busy = true` set synchronously right before the one call to
`InventoryStore.restock(...)`. Traced every layer that could plausibly defeat it: `BottomSheet`'s
primary button (`enabled: primaryEnabled && !busy`, correctly bound), `PrimaryButton.qml` (its
`loading` state is a `BusyIndicator` inside the button's own `contentItem`, not a separate overlay
with its own hit-testing — no secondary click surface to swallow/forward taps), `_resolveSupplierId`
(never double-invokes its callback in any branch, sync or async), and `Gateway.recordDelta`. None of
it showed a code-level defect. In a single-threaded QML event loop, a second `onPrimaryClicked`
dispatch cannot interleave with the first's synchronous body — it necessarily observes
`busy === true` and bails, the same reasoning that makes the C-2/F-2 fix work at all. Applying the
literal suggested rewrite here would have been a no-op: `busy = true` is already positioned
immediately before the one place that needs it, not buried after some earlier state-mutating step.

**Real, reusable finding surfaced along the way** (not the bug's cause, but worth knowing):
`Gateway.recordDelta` routes every delta through `OutboxStore.enqueueDelta`, which can *coalesce*
concurrent deltas for the same entity+field into one surviving outbox item — and `recordDelta`
registers each caller's callback in an array keyed by the *surviving* `requestId`
(`_deltaCallbacks[item.requestId].push(callback)`), so when a coalesced write resolves, **every**
caller whose delta got merged into it has its own callback invoked with the same result. A
`DataModel`/Store handler that fires per-callback side effects with real consequences beyond
updating local state (`ActivityLog.record`, a store's own ledger writer (the old `TransactionStore.recordPurchase`, removed in R5b), anything that writes
a ledger entry rather than just setting a property) needs to know this: two *independent, legitimate*
deltas on the same field close together — not a double-tap on one dialog, but e.g. a restock and a
sale landing around the same moment — will each get their own side-effect firing even though the
server only applied one merged write. Not evaluated for whether it's an actual problem anywhere
today; flagged for whoever next touches a `recordDelta` caller with non-idempotent callback side
effects to check.

**The actual lesson**: "the user reproduced it on-device, so the code must be wrong" is not a safe
inference when the code has already been read carefully and is structurally sound. Rewriting
already-correct guard logic based on a guess about which layer failed can "fix" nothing (if the real
cause is elsewhere) while adding complexity — the same "correct fix, not a shortcut" standard this
repo holds for everything else applies to *accepting* a bug report's proposed mechanism, not just to
writing code. Two things distinguish a legitimate "investigated and genuinely can't find it, needs
runtime data" conclusion from ducking the report: doing the full trace first (every layer between
the tap and the write, not just the one function that "should" guard it), and asking the one
question that actually disambiguates rather than guessing — here, whether the retest ran against the
just-pushed fix or a build that predates it, which fully resolves the `NewOrderDialog` half of the
report on its own.

## Skill 89b: a client-side "optimistic timestamp bump" that the server-side delta path never actually sets — silently broke every CAS-protected delete of a previously-touched batch

**What happened**: on-device testing of the Tier C cascade-delete feature found a precisely
reproducible bug: create a product with stock 10, sell 1 via a completed order, delete the
product — the product disappears, but the batch stays in Firestore with `qtyRemaining: 9`,
confirmed directly in the Firestore console, not just the app's own UI. Traced end to end rather
than guessed at:

`deleteProduct()`'s cascade sends `Gateway.recordMutation("stock_batch", batchId, "delete", b,
null)`, where `b` is the *locally cached* batch object. Server-side, `applyMutation` does a CAS
check: it reads Firestore's actual current document and rejects the delete with a 409 if
`_deepEqual(current, before)` fails — a legitimate concurrency-safety feature, not the bug. The
bug: `StockBatchStore.consumeFifo`'s (and `restoreFifo`'s, and `topUpOldest`'s) success handler,
after a `Gateway.recordDelta` call succeeds, rebuilt the local batch object as
`Object.assign({}, b, { qtyRemaining: result.after.qtyRemaining, updatedAt: new
Date().toISOString() })` — stamping a fresh, client-generated timestamp onto `updatedAt`. But
server-side `applyDelta`'s working-doc write is `Object.assign({}, current, after)` where `after`
contains *only* the delta fields (`qtyRemaining` here) — it never touches `updatedAt` at all. So
after the very first FIFO consumption against any batch, the local cache's `updatedAt` diverges
from Firestore's actual stored value *permanently* — the server's copy stays frozen at the
batch's original creation timestamp, the local copy claims a new one on every delta success.
Any later CAS-protected mutation against that batch — in this case, a delete — fails the
`_deepEqual` check on that one field, gets silently dropped as a "conflict" (conflicts are never
retried), and `StockBatchStore._onMutationConflicted` — which does exist and does fire — quietly
puts the batch back into the local array using the server's actual (still-existing) document,
with no toast (by design, for batch-level reconciliation). Net effect: looks like nothing went
wrong, the batch just... stays.

**This predates Tier C.** `consumeFifo`/`restoreFifo`/`topUpOldest` are pre-existing functions;
this exact `updatedAt` drift has presumably existed since whichever commit first added that line.
Nothing before Tier C ever attempted a CAS-protected write against a batch that had previously
been delta-updated in a way that would expose the drift — updates and creates go through their
own, unrelated code paths. The cascade-delete feature was simply the first thing to actually do
"read a locally-cached, previously-delta-touched batch, then send it as a CAS `before`."

**The actual lesson**: an "optimistic local update" that adds a field the server-side write path
doesn't touch isn't optimistic, it's wrong — and it can sit completely inert for a long time,
because most consumers of that data don't do a byte-exact comparison against server truth.
CAS-protected deletes and updates do, by design (it's the whole point of a CAS check), which is
exactly why this specific class of drift only becomes visible the first time something tries to
delete or update a record that delta-mutations have touched. When adding a client-side "mirror
what the server just did" update after any `recordDelta`/`recordMutation` success callback, the
mirrored fields must be *exactly* the fields the server-side apply function actually writes —
copying the delta's target field is right; adding anything else "for freshness" that the server
doesn't also set is a guaranteed, permanent divergence waiting for the first CAS check to find it.

**Not independently unit tested**: verifying this fix would need `consumeFifo`'s (or
`restoreFifo`'s/`topUpOldest`'s) real success callback to fire, which only happens after a real
`Gateway.recordDelta` network round-trip — same untestable-without-mock-HTTP territory as every
other Gateway-adjacent test this session. Verified by exact code trace (reading the client
success handler and the server's `applyDelta` side by side, confirming which fields each one
actually touches) instead. On-device re-test of the exact reported repro is the real
verification here, not a unit test.

**Fixed**: removed the synthetic `updatedAt: new Date().toISOString()` from all three success
handlers in `StockBatchStore.qml` (`consumeFifo`, `restoreFifo`, `topUpOldest`'s restock-newest-
batch path) — `Object.assign`'s base object already preserves the field unchanged, matching what
the server actually does. Not audited elsewhere in the codebase for the same pattern (scope) —
worth watching for wherever a `recordDelta` success handler synthesizes any field beyond the
delta target itself.

---

## Skill 67: A retry loop that never gives up is right offline — the defect was that it never said anything

**Files**: `qml/helper/StuckWrites.js`, `qml/model/Gateway.qml`, `qml/Main.qml`,
`qml/components/GlassHeader.qml`, `tests/tst_StuckWrites.qml`, `tests/tst_Gateway.qml`. PR #75.
(Numbered 67 because `main` already had two entries numbered 66 when this was merged in; that duplicate predates this PR and was left alone.)

**What was wrong** (`DELETE-FEATURE-ROADMAP` item 1): `_send`, `_sendBatch` and `_sendDelta` sent every failure
that wasn't a recognised terminal case to `OutboxStore.markFailed()`, which retries forever, while the stores
had already applied the change locally. Nobody was ever told. Taher chose to fix the silence only (surface,
keep retrying), not to drop, roll back or park the write.

**Decisions the trace forced**

1. **Count, don't classify.** `functions/index.js` turns every `applyMutation` exception into
   `500 write-failed`, so a poison write and a deploy blip look identical to the client. The only client-side
   signal is how many times a write has failed, so the indicator fires on the 5th server-side failure
   (about 3 minutes with the backoff `[2s, 8s, 30s, 2m, 10m]`).
2. **Offline and 401 must never count.** Status 0 is offline-first working as designed, 401 is the token
   refresh path, 409 is already dropped and reported. Everything from 400 up that isn't 401 or 409 counts.
3. **Prune from the source of truth, don't clear at every exit.** `Gateway` has six `OutboxStore.markSent`
   sites, plus coalescing and sign-out. `_pruneStuck()` instead rebuilds the live `requestId` set from
   `OutboxStore.items` at the top of `_reschedule()`, which every send handler already ends with. One site, and
   a future exit path is covered without anyone remembering to touch this code.
4. **Look for an existing surface before designing one.** I priced "one new component" for the indicator and
   only after Taher had chosen it found that `GlassHeader` already has a caption line showing a danger-coloured
   offline message; reusing it was about 10 lines in two files. `ActivityLog` looked like the obvious channel
   and is a trap for this event: `record()` defaults `actorUid` to the current account and `_isOwn()` hides own
   entries from the bell and Notifications sheet; a non-own actor would show on every other staff member's
   device because `activity_log` is tenant-wide; and it is a direct Firestore write, not the outbox, so it can
   fail during the very outage it reports.
5. **Components read app-level state through `app.`** (`app.isOnline`), and no component imports `../model`.
   New state goes through a `Main.qml` root property (`syncStuckCount`), not a new import.

**Technique: run QML test bodies in Node when there is no Qt.** Strip the `.pragma library` line from the helper
and load it with `new Function`. Take the text between `TestCase {` and the last `}` of the `.qml` test file,
delete the `name:` line, build a function from it with `compare` / `verify` shims in scope that returns every
`test_*` function found by regex, and run each in try/catch. Then copy the helper, apply a one-line `sed`
mutation per behaviour, and require the harness to fail each time (this change: 21/21 green, 8/8 mutations
caught). It proves the algorithm and the test logic only, not QML syntax, singleton wiring or `SignalSpy`, so CI
stays the verdict for the `.qml` files. It only works for tests that touch a pure helper; anything that needs a
QML singleton (`OutboxStore`, `Toast`) still needs the real runner.

**Limits, stated so they aren't rediscovered**: the `onreadystatechange` handlers that call `_noteFailure` can't
run under `qmltestrunner` (no mock HTTP layer, see the scope note in `tests/tst_Gateway.qml`) and `GlassHeader`
needs Felgo `dp()` / `sp()`, so those lines are on-device coverage only. The counter is in memory: it restarts
with the app. If the QTBUG-49896 workaround fails to recover a status, `effStatus` reads 0 and detection never
fires; the sender logs print raw and effective status to make that visible.

**Follow-ups, in the order they would pay off**: park a stuck write and offer Retry / Discard (Discard rolls
back to the outbox item's `before`); map Firestore error codes to distinct HTTP statuses in
`functions/index.js` so the client can classify instead of counting.

---

## Skill 68: A proven UI fix pattern can hide two adjacent bugs that only surface once you re-trace the whole path — check both before shipping the third repeat of a pattern

**Files**: `qml/pages/StaffPage.qml`, `qml/model/StaffStore.qml`, `qml/model/DataModel.qml`, `qml/Main.qml`,
`functions/index.js`, `tests/tst_DataModel_deleteGuards.qml`, `tests/tst_StaffStore_delete.qml`,
`test/felgo-dependent/tst_StaffPage_deleteButton.qml`, `functions/test/index.handlers.test.js`. Branch
`feat/2026-09-21-staff-delete-ui`, `DELETE-FEATURE-ROADMAP` item 2.

**The trap this session avoided**: staff delete was the third entity to hit "row-level delete button missing,
plumbing already exists" (products, orders, now staff). The pattern was proven twice over, which is exactly
the condition under which it's tempting to copy the fix and move on without re-reading the surrounding code.
Re-tracing the whole path anyway — `StaffPage` → `Main.qml` → `Logic` → `DataModel` → `StaffStore` →
`Gateway.recordMutation` → `functions/index.js` → `firestore.rules` — surfaced two real, unrelated bugs that a
copy-paste fix would have shipped past:

1. **A dormant self-lockout.** `firestore.rules` lets a non-owner member delete their own `members/{uid}` doc
   (voluntary leave). `StaffStore.deleteStaff` cascades to that same doc via `AuthService.cleanupStaffAuthDocs`
   when the deleted record has `appUid`. Chain three unremarkable facts together — an admin can have their own
   login (`appUid`), an admin can delete any staff record, deleting a staff record with `appUid` cascades to
   the membership doc — and an admin can delete their own access. Unreachable today only because
   `Gateway.provisioningAvailable` is `false`; it activates on someone else's deploy day, with no code change
   here to remind them. `AuthStore.currentStaffId` already existed for exactly this comparison — the fix was
   three lines in `DataModel.onDeleteStaff`, once the chain was traced.
2. **No server-side role check, on any entity or action.** `recordMutation` derives `actorRole` for the audit
   log but never uses it to authorize the mutation — only `provisionMember` checks role. Every `DataModel.on*`
   guard is decorative from the server's point of view: a valid ID token is enough to call the gateway
   directly and skip all of them. Confirmed by writing a test that *documents the gap rather than closing it*
   (`"an ORDER delete by a non-owner/admin is unaffected"`, asserting 200) — proving a negative by locking in
   today's actual behavior, not by asserting an absence.

**Decision, and why it wasn't "fix everything found"**: (1) got fixed inline — three lines, already-existing
plumbing, no new abstraction. (2) got a *narrow* fix — staff/delete only, `functions/index.js`, one `if` — not
a general authorization matrix, and not left completely alone either. A repo-wide authorization matrix is a
different-sized problem than a delete-button ticket, and patching it broadly here would mean designing that
matrix under the cover of an unrelated MEDIUM ticket, with no dedicated review of the design. But staff/delete
specifically carries real security weight (cascades to a login), so "log it and move on" for that one specific
case would leave a known, reachable hole shipped a second time in the same session that found it. The rest of
the gap is now a named `KNOWN-ISSUES.md` entry with a concrete design pointer (a shared `authorize(role,
entity, action)` sourced from the same rules `DataModel.qml` already encodes), not a vague "todo".

**Testing technique worth repeating**: `functions/` dependencies installed cleanly from the sandbox's
npm-registry allowlist (no Firebase emulator needed — `node --test` against the real exported handlers, see
`testSupport/handlerHarness.js`), so the server-side fix got **real** red/green: revert the fix, rerun (`199
pass, 1 fail` — the new test, and only that one), restore, rerun (`200/200`). That is stronger evidence than
this repo's usual QML-side "written and traced, CI-pending" — worth reaching for `npm install` in `functions/`
before assuming "no toolchain" applies to the server side too.

**Follow-up**: the authorization-matrix design (`KNOWN-ISSUES.md`, "Security: `recordMutation` has no
server-side role check…") is its own session, not a fast-follow patch.

---

## Skill 69: `node --test`'s own reported total isn't stable across Node versions — pin the version before trusting a local count against CI's

**Files**: none changed; a documentation-only finding from `feat/2026-09-21-staff-delete-ui` / PR #80.

Ran `functions/`'s real test suite in the sandbox all session (`npm test`, no emulator needed — see Skill 67's
functions-side cross-reference), reported 195 → 200 → 237 as the branch progressed. CI's own summary for the
exact same final commit reported **171**. Same code, same test files, same `node --test
--test-reporter=junit` invocation (copied verbatim from `.github/workflows/checks.yml`) — reproduced 237
locally again just to be sure. The one real difference: `functions/package.json`'s `engines.node` pins `"20"`,
CI's workflow installs Node 20, and this sandbox has Node 22.22.2. Both runs report 0 failures — this is not a
hidden bug, and every individual test still ran and passed either way — but the *count* Node reports for the
same suite is not the same across major versions, likely from a change in how `node:test` enumerates or
reports subtests between 20 and 22.

**Practical effect**: a "local N/N, all green" claim from this sandbox is solid evidence that the tests pass,
but the N itself cannot be compared against a CI comment's N, or against an earlier PR's CI-reported N, without
checking both were produced by the same Node major version. `docs/superpowers/test-plans/2026-09-21-staff-
delete-ui-test-plan.md` originally stated "200/200" and a commit message said "237/237" — both true statements
about what ran in the sandbox at the time, but superseded by CI's 171/171 once the branch was pushed and
merged. The test plan was corrected in place rather than left with the stale number, since a reader comparing
it against the PR's CI comment would otherwise see two different totals for what looks like the same fact and
have no way to tell it apart from an actual missing/duplicated test.

**Practical fix, if this needs to be trusted more precisely later**: pin the sandbox to Node 20 before running
`functions/` tests locally (`nvm install 20 && nvm use 20`, if `nvm` is available in the sandbox network
allowlist — not verified this session), rather than comparing a Node-22 count against CI's Node-20 count.

**Footnote, added during the code-review pass on this same branch**: PR #81 (merged into `main` while this
review was in progress) fixed a real, separate CI-counting bug: `post-ci-comment.js`'s `readResultsFile()` read
only one hardcoded `results.xml`, so a job producing two JUnit files (the new multi-file E2E job) silently
dropped the second file's tests from the PR comment, while the check itself still reported green. That bug is
specific to multi-file jobs; the Functions Tests job here writes exactly one `results.xml`, so it isn't the
same bug and doesn't retroactively explain the 171-vs-237 gap this skill documents. The reason to mention it at
all: it's now a confirmed fact, not a hypothesis, that this repo's CI-comment counts have had real undercounting
bugs. Treat "CI says N" as the best available number, not an unquestionable one — which is exactly the
hedged phrasing this skill and the corresponding test plan/checkpoint entries already used, rather than a
flat "CI is right, the sandbox is wrong."

---

## Skill 70: Hard-deleting a record that history points at needs a name-keeping plan *and* an id-reuse guard — and "the test plan says it's fine" is not evidence

**Symptom (found on-device, PR #80):** delete a staff member → their orders show no name in the order detail and
the exported sheet; re-add a staff member with the same name → the old order looks like the new person's.

**Root cause:** orders and sale events store only `staffId`. Every display path did a live roster lookup, which
returns nothing the moment the record is hard-deleted. Two second-order bugs rode along: (1) the order picker
listed only *active* staff, so an order whose staff was deleted / on leave / suspended opened on "none" and
**saving silently wrote `staffId: ""`**; (2) nothing prevented a deleted id from ever being handed to a new
hire, which would attribute the old member's whole history to them.

**What went wrong in the process:** PR #80's first test plan (case 8) asserted "Sales Analysis and exports show
'(removed)' / blank" as acceptable. That was inferred from reading `SalesPage._namedStaffMap` and never run;
the order detail and export paths were not traced at all. A DELETE ticket must trace *every* reader of the id
being deleted, not just the one already known to have a fallback.

**Fix shape (chosen over stamping the name on every order/event):** a tombstone `{staffId, name, removedAt}` in
its own `removed_staff` collection, written by `StaffStore.deleteStaff` through `Gateway.recordMutation`
(offline-safe, queued *before* the delete so an interrupted sync can't strand the delete without it), merged
(not replaced) into memory on sync, wiped on `clear()`. One resolver — `StaffStore.displayName(id)` — is used
by every reader; deleted members render as `Name (removed)` so a removed and a new same-name member never
merge in a by-name breakdown. `nextStaffId` treats a tombstoned id as burned and re-mints (bounded).
`StaffPicker.build` always keeps the order's *current* attribution selectable. Why not snapshot the name on
each order/event instead: it only protects records written after the fix, so every pre-existing order would
still go blank on delete — exactly what a retest would hit; it also needs changes in 8+ write sites.
Trade-off accepted: the name is frozen at deletion, and a tombstone written by a client is not authoritative
history (server-side role check restricts it to owner/admin, same as staff delete).

**Rules of thumb:**
- Before shipping any delete of an entity other than a leaf, `grep` every reader of its id and test each one
  with the record gone. A fallback in one reader says nothing about the others.
- A picker that filters its options (active only) must still include the record's *current* value, or "open,
  Save" becomes a silent data-wipe.
- A monotonic counter is a policy, not a guarantee (a missing/reseeded counter doc goes backwards); guard the
  invariant ("never reuse an id history points at") where the id is consumed.
- A ledger-style collection written through the Gateway needs three edits kept in sync: `ENTITY_COLLECTIONS`
  (`functions/lib/gatewayLogic.js`), `Gateway._collections`, and — if the entity carries privilege — the
  role check in `functions/index.js`.
- Async singleton paths with no mock layer (`FirebaseService.mintCounterValue`): extract the decision into
  pure functions (`_seedMax`, `_isBurned`, `_mergeRemoved`) and test those.


---

## Skill 71: A normalize/clone function that returns a fixed-field object literal silently drops any new field you add — check it before adding one, not after

**Files**: `qml/model/OrdersStore.qml` (`_normalizeOrder`, `_normalizeOrders`) — found and fixed on
`feat/2026-09-26-completion-store-hooks` (C-3 Phase 3, plan Task 9), before it caused a problem, not after.

Task 9 needed a new `completionEpoch` field on orders (the atomic-operation-outbox plan, D-series design).
The plan document's draft code for the hook that sets it (`buildOrderUpdate`) just did
`o.completionEpoch = fields.completionEpoch` and assumed that was the whole job. It would not have been: this
codebase already has a documented instance of the general shape of this bug (`_clone()`'s field whitelist vs.
a `create` payload, see the CAS-shape-mismatch lesson from OrdersStore's async-write-sequencing work), and
`_normalizeOrder` is the exact same failure mode wearing different clothes — it builds and returns a fixed
`{ orderId: ..., status: ..., ... }` object literal, so any field not in that literal is silently dropped, not
passed through. `_clone()` runs every order through `_normalizeOrder`, and `_clone()` runs on every mutation
(`updateOrder`, `deleteOrder`, everything that reads the array to change it). So `completionEpoch` would have
survived exactly one round — the write that set it — and then vanished on the very next unrelated
`updateOrder` call on that same order, resetting it to the "absent" default. The bug would not show up in a
test that only exercises the write and immediate read; it needs a *second*, unrelated mutation afterward to
surface, which is precisely the kind of thing a plan-doc-driven implementation skips writing a test for
(the plan's own test spec for this hook didn't call for one either — added anyway, see below).

**The generalizable check, before adding any field to code that has both a "build the record" function and a
separate "normalize/clone the record" function**: grep the normalize/clone function for the field name before
assuming setting it upstream is sufficient. If the function returns a `return { a: ..., b: ..., ... }` object
literal (rather than starting from `Object.assign({}, input)` or a spread), it is a whitelist, and a whitelist
silently drops anything not listed — there is no error, no warning, just quietly-wrong data one hop later. Two
places needed the same fix here: `_normalizeOrder` (whitelist function, used by `_clone()`) and
`_normalizeOrders` (the Firestore-sync path, which mutates the raw doc in place rather than building a new
literal — not actually broken, but given a matching default for consistency since it's the only other place
order shape gets normalized).

**Test added specifically to pin this**: not "does `buildOrderUpdate` set the field" (that would have passed
before the fix, since the bug only manifests one call later) but "does the field survive an *unrelated*
`updateOrder` call afterward" (`test_completionEpoch_survives_an_unrelated_updateOrder_call` in
`tst_OrdersStore_buildOrderUpdate.qml`). Worth naming as a pattern for any future field addition to a
normalized record: the test that actually catches a whitelist-drop bug is a *second*, unrelated mutation, not
the mutation that sets the field.

**Separately flagged, not fixed (out of scope for this task)**: while re-reading `TransactionStore
.recordSaleFromOrder` to extract `buildSaleDocs`, found that its `allocByProduct` lookup is keyed by
`productId`, so two order lines for the same product silently collide — the second's `OrderMath.allocate`
result overwrites the first's, and both lines end up reporting the second line's tax/discount allocation.
Pre-existing (predates this task), not previously covered by any test, not touched by this refactor (fixing
GST-relevant tax allocation math deserves its own reviewed decision, not a drive-by inside an unrelated
extraction PR). Flagged in a code comment at the site and in `CHECKPOINT.md` for Taher to decide on
separately.

## Skill 72: A background async continuation's failure signal must be checked against WHICH UI element is actually still open when it fires — not assumed to still be the one that started it

Bug: "add a new staff member with a role + app login → Team Members still only shows Owner, even after
refresh." `AuthService.provisionStaffCredentials` is invoked from `Main.qml`'s `onStaffAdded`, itself fired
asynchronously once `StaffStore.addStaff`'s Firestore counter-mint completes — by which point
`AddStaffDialog`, the dialog that *started* this whole chain, has already closed. Every failure branch
inside `provisionStaffCredentials` called `authFailed(...)`, a signal `Main.qml` only ever surfaces into
`inviteMemberDlg.errorMessage` or `forgotPasswordDlg`'s equivalent (`if (dlg.visible) dlg.errorMessage =
...`). Neither dialog is ever open during this flow. Result: total silence on every failure — no toast, no
popup, nothing — while the staff roster entry itself had already saved, making the whole operation look
successful.

**The generalizable check**: when a function is called from inside an `on<Something>Async...Completed`-style
handler rather than directly from the UI action that triggered the surrounding flow, don't assume its error
signal reaches whatever dialog the user thinks they're still looking at. Trace forward to the ACTUAL signal
consumer(s) and ask "is this ever visible/connected at the moment this specific function's callback fires,
given everything that could have happened in between (dialog closed, user navigated away, another dialog
opened)?" A signal with only `if (specificDialog.visible)` gating and no `else` branch is the tell — it means
failures occurring while that one specific dialog isn't open go nowhere. Grep every signal a background/async
function emits and check each one has an unconditional fallback (a toast, a persistent notice), not just a
conditional inline one.

This is a sibling pattern to the async re-entrancy bug class in `ASYNC-REENTRANCY-BUGS.md` (same root
cause shape — an async continuation firing after its originating UI context has moved on — but a silent
*failure-routing* gap rather than a double-submit). Worth checking other `_pending*`-style deferred
continuations in this codebase (`Main.qml`) for the same gap: anything that stashes a payload to act on
later, off of a signal fired well after its originating dialog would normally have closed.

**Fix applied**: routed every failure branch in `provisionStaffCredentials` through the already-existing,
purpose-built `memberOperationFailed` signal instead, and gave `Main.qml`'s `onMemberOperationFailed` an
unconditional fallback — reusing the existing `successMessage` → `Toast` bridge (already used for other
background notices like "Export failed") for the case where neither `inviteMemberDlg` nor `memberMgmtDlg`
is open. See `docs/superpowers/test-plans/2026-09-27-silent-staff-provisioning-failure-test-plan.md`.

## Skill 73: A falsy-value lookup function can't distinguish "doesn't exist" from "exists but empty" — and a stamped-fallback fix silently inverts if you don't fix that first

**Symptom (caught by the Node parity test suite before merge, `fix/2026-09-26-sales-analysis-deleted-product-labels`):**
adding a "prefer the value stamped on this entry when the live product is deleted" fallback to `RealisedMath.js`'s
category resolution (`e.category || categoryOf(e.productId) || "(uncategorised)"`) actually let a STALE stamped
value silently override a still-live product's CURRENT category — the opposite of the intended behavior, and a
real regression for any recategorized product.

**Root cause:** `categoryOf(productId)` returned `""` for BOTH "product no longer exists" and "product exists but
has no category set" — an inherently ambiguous single falsy value. `stamped || live || placeholder` can't tell
those two cases apart, so it always preferred the stamped value whenever one existed, regardless of whether the
live product was actually gone. `BreakdownMath.js`'s equivalent fix was fine because its lookup is a **map**
(`productCategory.hasOwnProperty(productId)` cleanly separates "has a key" from "value is empty"); `RealisedMath.js`'s
lookup is a **function**, which has no equivalent free existence-check unless the function itself exposes one.

**Fix:** changed `categoryOf`'s contract to return `null` for "doesn't exist" and `""` (or the real value) for
"exists" — `getById(pid)` already distinguishes this for free, the three QML definitions and the one Node
definition just weren't surfacing it. Added a small `_resolvedCategory(categoryOf, productId, stamped)` helper
(ported to both the QML and Node files) that checks `live === null || live === undefined` explicitly, live wins
whenever the product exists (even with an empty category), stamped is only ever a fallback for a genuinely
deleted product.

**Generalize:** before adding a "fall back to X when the live thing is gone" fix around any lookup, check what a
"gone" result actually returns. If it's the same falsy value as a legitimate "exists but empty" result, the
lookup's contract needs an explicit existence signal (`null`/`undefined` vs. `""`) before the fallback logic can
be written correctly — a map's `hasOwnProperty` gives this for free; a function usually doesn't, and needs its
callers checked/updated everywhere it's constructed.

---

## Skill 74: Cross-system "atomicity" is a lie you tell precisely, not a property you achieve — and a `pragma Singleton QtObject` can't host `Connections{}` even when nothing else about it looks singleton-specific

**Found while building the product-photos-in-Firebase-Storage feature, 2026-09-21/25** (design:
`docs/superpowers/specs/2026-09-21-product-photos-firebase-storage-design.md`): Taher asked for
"atomic upload and id creation." Firebase Storage and Firestore have no shared transaction — nothing
makes this literally true. What's actually achievable: write the bytes first, then one Firestore
transaction that both records the id and its idempotency marker, so an id is never visible without
its bytes. The only failure mode left is an orphaned, unreferenced Storage object — a cost issue,
not a correctness one. Stating this precisely in the design spec (not softening "atomic" into a
vague promise, and not refusing the word either) mattered more than any specific implementation
choice: it's the difference between a documented, bounded risk and a claim that turns out false the
first time a Cloud Function crashes mid-request.

**Two traps found by reading the existing code, not by writing new code and hoping**: (1) a photo
for a product created offline can arrive at the server before that product's own create mutation
has landed, since both go through the same outbox but independently — gated by a new
`OutboxStore.hasPendingForEntity(entity, entityId)`, reusing the existing `_keysForItem`/`_keyFor`
helpers rather than re-deriving the plain/batch/delta item-shape branching. (2) product ids are
counter-minted per tenant, so the same id can exist in two tenants — a queued upload is bound to the
`uid`/`tenantId` active when it was enqueued and only drains under that exact identity; the server
independently rejects a mismatch. Neither trap is hypothetical hardening — both are direct
consequences of structures (the outbox, the counter-minted id scheme) that already existed in this
codebase before this feature, found by reading `OutboxStore.qml` and the tenant-provisioning code
before writing `PhotoQueue.qml`, not discovered afterward by a bug report.

**A `pragma Singleton QtObject` cannot host a `Connections{}` block, at all, regardless of how
ordinary the code inside it looks** (Skill 20 already establishes this for `Timer{}`; this feature
found the identical constraint applies to `Connections{}` too, and it is easy to miss because
nothing about a `Connections{}` block *looks* like it should collide with singleton semantics the
way an app-lifetime `Timer{}` obviously might). `PhotoQueue.qml`'s first draft used
`Connections { target: AuthService; function onIsOnlineChanged() { ... } }` to watch online status —
syntactically ordinary, and it would have crashed the entire singleton chain at runtime the moment
`PhotoQueue.qml` loaded, breaking every screen in the app, not just photos. Caught by re-reading
Skill 20 before writing the file, not by a test (nothing in this environment can run `qmltestrunner`
to catch it empirically). Fixed with the property-binding-watcher pattern Skill 20 already
prescribes for the `Timer{}` case: `property bool _onlineWatcher: AuthService.isOnline` +
`on_OnlineWatcherChanged: { ... }`. **The generalizable check, not just the specific fix**: before
adding ANY declarative child object (not just `Timer{}`) to a `pragma Singleton QtObject` root, ask
whether it's a plain `QtObject`-derived non-visual type (safe) or anything else (not safe) — the
unsafe category is broader than "things that obviously look like Timer."

**Parity-test convention, extended**: `StuckWrites.js`'s technique (strip `.pragma library`, run the
underlying logic through plain Node for a real pass) already existed for QML helper modules. This
feature applied it three more times — `PhotoUrl.js`, `PhotoQueueLogic.js`, and (implicitly, via the
existing `handlerHarness.js` mock extended with a Storage backend) the server handlers themselves —
and in every case the *first* real test run against the parity copy caught something a purely
"written, reviewed by eye" pass would have missed: a test's own off-by-one in `PhotoUrl.js`'s
separator-count assertion; a reducer bug in `PhotoQueueLogic.js` where a stale `'failed'` event
against an already-`failed` item kept incrementing `attempts` past the cap (found by a monkey test,
not a hand-written case); and, via the extended `handlerHarness.js`, a Storage-cleanup call that ran
on every idempotent replay of `deleteProductPhoto`, unbounded. **The pattern generalizes past QML**:
wherever a piece of pure logic exists that a live network/native call would otherwise make
untestable in this sandbox, strip it down to the smallest form that runs in plain Node and actually
run it — "I traced through this by hand and it looks right" is not the same claim as "296/296,
stable across 3 runs."

**Review-sweep addendum (2026-09-25)**: running `qt-development-skills:qt-qml-review`'s deterministic
linter against a large existing file's WHOLE content, rather than filtering to only the lines a
given PR actually added, produces mostly noise on a codebase with an established style the generic
linter doesn't know about (this project uses `var` everywhere, `property var` for list-shaped state,
anchors dot-notation, and `Qt.createQmlObject` as the Skill-20 timer workaround — all correct real-
existing-code precedent, none of them things a fresh PR should "fix" in isolation). Diff-filter
first; a linter run against whole files will bury the one or two real findings (in this feature's
case, missing `Image.sourceSize` on new thumbnail tiles) under 200+ true-for-generic-QML-but-false-
for-this-codebase hits. Separately, that same review pass — done by hand, no subagent-dispatch tool
available in this environment — found four real, independent bugs purely by grepping for whether a
function this session had just written was actually CALLED anywhere: `PhotoQueue.clear()` existed
for sign-out hygiene but was never wired into the sign-out handler; `AuthService.ensureFreshToken()`
was documented as being called from `PhotoQueue.drainNow()` but never actually was; and
`PhotoQueue._load()` (`Component.onCompleted` on every real app launch) never called
`_reschedule()`, meaning a photo queued in a previous session would sit frozen forever unless
something else happened to trigger a drain — silently breaking "survive app close," a requirement
stated explicitly at the start of the session. **None of these were caught by the unit tests written
alongside the original code, because the tests exercised the functions in isolation and never asked
"is this actually wired to anything."** A grep for a new function's own call sites, done once near
the end of a feature rather than assumed complete because it compiles and its own unit test passes,
is cheap and catches a class of bug that no amount of testing the function in isolation will ever
surface.

---

## Skill 75: A new E2E test file that calls Gateway only *indirectly* (through a store helper) can silently skip the emulator-URL override every sibling file has

**Found:** `test/e2e/tst_ProductPhotosE2E.qml`'s first real CI run (2026-09-27, on the merge commit
that also brought in PR #83/#87) -- 6 of 7 tests failed with "product doc never appeared" polling
the Firestore emulator, all 6 being exactly the tests that call `_createProduct()`. The 7th test
(no `_createProduct()` call) passed.

**Root cause:** `_createProduct()` calls `InventoryStore.addProduct()`, which calls
`Gateway.recordMutation()`. Every other E2E file that touches `Gateway` sets
`Gateway.functionUrl = emulatorFunctionsBase + "/recordMutation"` in `init()` (and restores
`realFunctionUrl` in `cleanup()`) — `tst_InventoryE2E.qml`, `tst_StaffStoreE2E.qml`,
`tst_SupplierStoreE2E.qml`, `tst_StockBatchStoreE2E.qml`, `tst_OrdersE2E.qml`,
`tst_OrdersStoreE2E.qml`, `tst_ReturnAfterMetadataEditE2E.qml`, `tst_BulkImportChunkingE2E.qml` (for
its own batch URL). This file's `init()` only set `FirebaseService.emulatorHost` (for direct
Firestore/Storage REST polling) and posted its own `uploadProductPhoto`/`deleteProductPhoto` calls
straight at `emulatorFunctionsBase` — neither of which touches `Gateway` at all. The one Gateway
call in the whole file was buried inside a store helper, easy to miss precisely because it isn't a
literal `_postDirect(...)` line you can see and pattern-match against the file's own convention.
Without the override, `Gateway.recordMutation` posted to the real production URL; nothing ever
landed in the local Firestore emulator the test was polling, so the poll always timed out.

**The generalizable check**: before writing a new E2E test file, grep the *store functions* it calls
(not just its own direct `_postDirect` lines) for any `Gateway.record*` call, and set every
`Gateway.*Url` property that path touches in `init()`/`cleanup()`, exactly matching whichever
sibling file exercises the same store function already. A file can look complete — it warms up its
own functions, sets the Firestore emulator host, follows every other convention correctly — and
still silently talk to production because one call is one indirection away from the file's own
visible network calls. The same class of bug bit this branch once already, one layer down:
`PhotoQueue.uploadUrl`/`StorageService.deleteUrl` had to be made overridable in the first place
(commit `80874f7`, this branch) before any test could point them at the emulator at all —
overridable is necessary but not sufficient if a new test then forgets to actually override one.

---

## Skill 76: A new raw-XHR test helper needs the QTBUG-49896 snapshot too — and check the repo's own trail for a status-code symptom *before* theorizing

**Found:** `test_upload_rejects_an_eleventh_photo` failed on three consecutive CI runs
(2026-09-27). The third run's diagnostic `verify()` finally showed `got 0 -- response: ` — status 0,
empty body — for the one call that should return **409**.

**Root cause:** QTBUG-49896 (Skill 45): QML's `XMLHttpRequest` resets `xhr.status` to 0 at the
readyState 3->4 transition for some responses; a 409 is the original bug report's own repro.
`Gateway` (`_captureBeforeStatusIsLost`) and `PhotoQueue` already snapshot status/body at
HEADERS_RECEIVED/LOADING and fall back to it. `test/e2e/E2EHelpers.js`'s `postDirect` — written for
the photos e2e test's direct function calls — read `xhr.status` once at DONE, so it silently
reported 0 for exactly the 409 the test was asserting on. **Production was never affected**
(`PhotoQueue` had the workaround from the start); only the test helper was.

**The mistake worth recording:** the first reading of "status 0" was "transient connection flake
under a 11-call burst," and a retry-on-0 was written and pushed on that theory before checking
whether this repo had ever seen `status 0` before. It had, at length (Skills 43-45, a 13-round
investigation with this exact signature). The retry failed identically — deterministic, not
transient — which is what finally sent the search into SKILLS.md. Skill 44's own lesson applied
verbatim: an exact, mechanical symptom (status 0 on a specific status code) is cheap to grep the
repo's own history for, and disproportionately likely to already have an answer. The retry was
removed since its premise was wrong.

**The check:** any new raw `XMLHttpRequest` in this codebase (test helper or production) that
inspects `xhr.status` needs the HEADERS_RECEIVED/LOADING snapshot fallback. Grep for
`new XMLHttpRequest` and confirm each site has it; `StorageService.deleteUrl`'s delete XHR still
doesn't, harmlessly (any non-2xx already maps to `ok=false`, and only the error-message text says
"status 0"), noted rather than changed.


## Skill 77: A value crossing the C++/QML boundary needs ONE representation, and a "file gone" branch mapped to HTTP 400 disguises a local bug as a server bug

**Found on-device, PR #84 (product photos), 2026-09-28.** Four symptoms (spinner forever, nothing in
Storage, instant "failed", `Cannot open: file://file///C:/...`), two root causes. (1)
`ImageProcessor.persistLocalCopy` returns `QUrl::fromLocalFile().toString()` (a `file:///` URL) but one
consumer read it as a bare path (`NativeFile.readFileBase64` -> `QFile("file:///..")` never exists ->
"file gone" -> terminal 400, XHR never sent) and another blindly prepended `"file://"`. (2)
`PhotoQueue`'s one-shot drain timer fired while the item was still gated on its product's OutboxStore
create, found nothing to do, and never re-armed.

**Lessons.** (a) Tolerate both forms in every consumer through one tested, idempotent helper
(`PhotoUrl.toLocalPath` / `toFileUrl`); items persisted by older builds keep the old form forever. (b)
Report local failures as local (log line), not as an HTTP status that sends you to server logs. (c)
Every gate in a drain function needs a wake-up on the thing it waits for (`OutboxStore.revision`); a
timer that only fires "when due" cannot know a gate opened. (d) `RowLayout` vertically CENTERS children
by default: once one tile can be taller (failed tile + button row), give every child
`Layout.alignment: Qt.AlignTop`.

**The check:** grep stored paths for `"file://" +`, and any `readFileBase64(` / `QFile(` fed from a
stored value; for each gate in a drain function, name the event that re-runs it.


## Skill 78: A delegate with `required property` loses the implicit `index`; a fixed-count RowLayout of user data must wrap; a dialog that copies store data goes stale; and when two surfaces share a helper, log the failure before theorising

**Found on-device, PR #84 (product photos), 2026-09-28, second round.** (1) "Cover" showed on every photo tile:
the delegate declared `required property string modelData` but read `index`. Once a delegate has any required
property Qt no longer injects `index`/`modelData`, so `visible: index === 0` threw a ReferenceError, the binding
never ran, and `visible` stayed at its default `true`. A failed binding does not fail loudly on screen — it just
leaves the default. (2) The strip was a `RowLayout`: more than ~4 tiles ran off-screen, and the + tile with them.
(3) `EditProductDialog.photoIds` was copied once in `openFor()`, so a photo confirmed while the dialog was open
never appeared. (4) The Inventory list cover is still unproven (see the test plan) — the same URL helper feeds the
gallery and the list, so the fix was diagnostics, not a guess.

**Lessons.** (a) Declare `required property int index` (and `modelData`) together, always; grep every delegate that
has one `required property` for a bare `index`/`modelData` read. (b) Any row whose length is user data needs `Flow`
(or a `Flickable` with the trailing action pinned) — never `RowLayout`. Inside a `Flow`, size with `width`/`height`,
not `Layout.*`. (c) A dialog that copies a store field on open must re-read on the store's `revision` signal, through
a tested store function (`InventoryStore.photoIdsFor`). (d) Add `Image.onStatusChanged` Error logging before
theorising about why an image doesn't render — it turns "no cover" into a URL you can open in a browser.

**The check:** for every `delegate:` with a `required property`, confirm every `index`/`modelData` read in its body is
declared; for every `RowLayout` fed by a `Repeater` over user data, name the maximum count and the overflow story;
for every `property var x` assigned once in an `openFor()`, name the signal that refreshes it.


## Skill 79: A test that asserts "nothing was enqueued" must name WHAT must not be enqueued — a ledger row is a legitimate second write

**Found in CI, PR #84, 2026-09-28.** `test_applyPhotoIds_never_enqueues_a_gateway_mutation` asserted
`OutboxStore.pendingCount === 0`, but `applyPhotoIds(..., "add")` also records a `photo_change` ledger row
(`TransactionStore.recordPhotoChange` -> `Gateway.recordMutation("transaction", ...)`), so pendingCount is 1. The
production code was right; the test's claim was too broad. It also cost a CI round because the test was written
without tracing what the function calls.

**Lesson.** Assert the specific entity (`OutboxStore.hasPendingForEntity("inventory", id)` false) plus the exact
expected count of the intended side effect (1 ledger row; 0 when no `changedPhotoId`). Before writing a "never
writes" test, grep the function body for every `Gateway.`/`TransactionStore.`/`ActivityLog.` call it reaches.

**The check:** for each "nothing enqueued" assertion, list the side-effect calls of the function under test and
confirm the asserted count equals the sum of the intended ones.

## Skill 80: `clip: true` clips to the bounding box, not `radius` — a rounded-corner thumbnail needs a `MultiEffect` mask, not just `clip`

**Found on-device, PR #84, 2026-09-29.** `ProductPhotoGallery.qml`'s tiles were `Rectangle { radius: ...; clip:
true }` with a `PreserveAspectCrop` `Image` filling them — reported as "the photos goes out of the rectangle."
`clip: true` only clips children to the item's axis-aligned bounding box; it does not use `radius` as a clip path.
The `Image` is genuinely inside its parent's box the whole time — it just isn't rounded, so its square corners
visually overlap the parent's rounded corners.

**Fix.** `MultiEffect { source: <hidden Image>; maskEnabled: true; maskSource: <hidden Rectangle radius=N> }` (Qt
6.5+, `QtQuick.Effects`). Both the source and the mask can be `visible: false` — Qt Quick still renders them to an
offscreen texture for the effect; they don't need to be on-screen themselves. Factored into a small reusable
`RoundedThumb.qml` since it's needed at 2+ call sites — the moment a rounded-image mask is needed twice, extract it
rather than duplicating the source+mask+MultiEffect trio.

**Not tested by this repo's CI.** `qmltestrunner`'s CI job can't load anything that imports Felgo, and this
component only exists inside a Felgo-importing file — so a masking bug here is on-device-only, discovered by
looking, not by a red test. Say so plainly in the checkpoint/test plan rather than implying automated coverage
exists.

**The check:** any `Rectangle { radius: N; clip: true }` with an `Image`/`Item` child that visually fills it is a
rounded-corner *candidate*, not a proven one — check whether the child's own shape is masked to `radius`, not just
clipped to the box, before trusting a "rounded" thumbnail to actually render rounded.

## Skill 81: Rejecting a scrollable "+" tile once doesn't mean rejecting scrolling — pin the fixed action outside the Flickable, not instead of it

**Found on-device, PR #84, 2026-09-29.** The 2026-09-28 round rejected a horizontal `Flickable` for the photo strip
because it would hide the `+` tile until scrolled, and chose `Flow` instead (wraps to rows). That fixed the
"hidden +" problem but reintroduced a different one: reflowing rows read as boxy and grew the dialog vertically as
photos were added — the actual complaint this round responds to.

**Resolution, not a reversal.** The two decisions aren't actually in tension: `RowLayout { ListView
(Layout.fillWidth) ; + tile (Layout.preferredWidth, fixed) }` puts the fixed action OUTSIDE the scrollable region
entirely, so it's allocated by the outer layout, not scrolled content — always reachable, same guarantee the
2026-09-28 round wanted, while the photos themselves scroll instead of wrapping. Skill 76 already named this exact
shape ("a `Flickable` with the trailing action pinned") as the alternative to `Flow`; this round is that alternative,
built.

**The check:** before switching a horizontal `Flow`/`RowLayout`/`Flickable` for user-data-length content, check
whether a fixed action (an add button, a "done" affordance) needs to stay reachable regardless of scroll position —
if so, it goes in a sibling outside the scrollable item's own model, not inside it.

## Skill 82: `visible: false` is not enough to feed a `MultiEffect` source/mask — it needs `layer.enabled: true`

**Found on-device, PR #84 round 5, 2026-09-29 — a regression I introduced in round 4 and had
already flagged as unverified.** `RoundedThumb.qml` fed `MultiEffect.source`/`maskSource` from an
`Image` and a `Rectangle`, both `visible: false`, on the assumption that Qt Quick still renders
invisible items to a texture for effect sampling. It doesn't: `visible: false` means the item
contributes no scenegraph render node at all, so there's nothing for the effect to sample — the
masked output is blank/transparent. Everything else on the tile that WAS `visible: true` (the grey
background, the cover/remove badges) rendered fine, which is exactly what made the bug look like
"the photo is just missing" rather than "the whole tile is broken."

**Fix:** add `layer.enabled: true` to the source and mask items. This forces Qt to render that item
into an offscreen texture regardless of whether it's composited on-screen — the actual mechanism
`MultiEffect`/`ShaderEffectSource`-style sampling needs. `visible: false` + `layer.enabled: true`
together is the correct pattern for a hidden effect source; `visible: false` alone is not.

**The check:** if a `MultiEffect`, `ShaderEffect`, or anything else sampling an `Item` as a texture
source produces a blank/transparent result and the source item is `visible: false`, check for
`layer.enabled: true` before looking anywhere else — this is the first thing to rule out, not the
last.

## Skill 83: A Felgo-importing component can't be loaded by `qmltestrunner` — put its geometry in a pure `.js` helper, and make the container hand it the width it was designed for

**PR #84 follow-up, 2026-09-29 (failed-upload photo tile: in-tile Retry/Discard).** Two targets (36dp
Retry, 28dp Discard) have to share a 72dp tile without overlapping. `FailedTileOverlay.qml` uses
Felgo-provided `dp()/sp()/Icon`, so CI can't instantiate it (same limit as `ProductPhotoGallery.qml`).
Instead of testing a mirror, the positions/sizes, the scrim-contrast claim and the none/busy/failed
rule live in `qml/helper/FailedTileGeometry.js` (`.pragma library`) and the QML component only paints
what the helper returns. Then "hit boxes never overlap, never leave the tile, meet the size floor, at
every dp scale" is a real, headless assertion (`tests/tst_FailedTileGeometry.qml`), including a
1000-case deterministic monkey test. A contrast claim is only worth writing down if a too-weak value
fails it: the test asserts a 30% scrim is rejected.

**Bug caught in review before it shipped:** the first wiring put `anchors.margins: dp(2)` on the
`Loader` hosting the overlay, so the overlay saw a 68dp tile, and the helper (correctly) scaled every
target down to 94%. Geometry that is designed against a specific container size must be given that
size: inset only the decoration (the scrim, via `scrimInset`), never the item the geometry reads
`width` from.

**Also decided, not observed:** no creation-time entrance animation on the overlay. The gallery model is
a JS array reassigned on every `PhotoQueue.revisionChanged`, which resets the `ListView` and recreates
delegates, so `NumberAnimation on opacity` would replay on every unrelated queue change. Reasoned from
the code; verify on device if an entrance animation is ever wanted (it would need per-photoId "already
shown" state, not a delegate-local animation).

**The check:** when a QML component can't be loaded headless, ask what inside it has a right/wrong
answer (sizes, overlaps, thresholds, state mapping) and move exactly that into a pure helper before
writing tests. And after wiring, re-derive the size the helper actually receives.
## Skill 84: Don't encode a new failure class in the HTTP status when existing client paths already treat every 4xx as a final decision

**Found while designing** `fix/2026-09-28-gateway-write-error-classification` (roadmap item 1, part C). The plan was
"map terminal Firestore errors to 4xx, transient to 503". Tracing the client first showed `Gateway._classifyDeltaResponse`
and `_sendOperation` treat any 4xx with an `ok:false` body as a definitive server decision: the write is removed from
the outbox and its callback fires. A poison write answered 4xx would have been DROPPED, the opposite of the PR's own
"client never drops" rule. The batch sender already had the safer pattern: `_classifyBatchMutationFailure` allowlists
`body.error` strings and ignores status.

**Fix:** status stays 500; the body carries `write-rejected` / `write-unavailable` / `write-failed`
(`functions/lib/writeError.js`). Old clients see the same 500 and behave as before. The client reads `body.error` only
to label (`StuckWrites.errorCodeOf`, `terminalCount`).

**Generalize:** before changing what status a server endpoint returns, grep every client branch on `status >= 400` /
`< 500` for that endpoint. A status is shared vocabulary; a new body string is not. Also: the Admin SDK bypasses
security rules, so `permission-denied` is rare from Cloud Functions; do not build on it being common.

## Skill 85: A state that is only true while a request is in flight must be repaired at load time — and "delete the parent" must reach the queue that points at it

**PR #84 final sweep, 2026-09-29 (F1/F2/F4).** `PhotoQueue._upload` persists `state: "uploading"` *before*
the XHR. That value only means something inside one process. Kill or suspend the app in that window and
the next launch loads an item that no code path will ever pick up (drain and reschedule only take
`enqueued`/`retrying`), and the UI offers no Retry/Discard because it isn't `failed`: an eternal spinner
that still counts toward the 10-photo cap. Fix at the source, in `_load()`: `uploading` found on disk
becomes `enqueued`, attempts unchanged (a crash is not a failed attempt). Safe to resend because the
server dedupes by `requestId`. It must stay a load-time rule; in-session `uploading` still means "in
flight, do not drain".

Same sweep, same shape: `deleteProduct` cleaned confirmed `photoIds` but never the queue items that
*point at* the product, so they later 404 (terminal) into a failed state with no UI. And `_upload`
returned quietly on an empty `idToken` while nothing re-armed the drain when the token arrived; the fix
is a property watcher (event-driven, empty token is not a trigger), not a retry timer, which would poll.

**Known ceiling, not fixed:** an upload already in flight when the product is deleted can still land
server-side; its Storage objects are orphaned until roadmap item 4 (server-side cleanup).

**The check:** for every persisted state, ask "what does this mean after a restart?"; for every delete,
grep who else holds the id (queues, outboxes, caches).


## Skill 86: A property-change handler runs synchronously in the middle of the setter's function — and singleton state leaks between test files

**PR #99 full-sweep review, 2026-09-30.** Two lessons from one review of the token watcher and its tests.

1. `AuthStore.applyAuth` assigns `idToken` *then* `expiresAtEpochSec`. An `on_TokenWatcherChanged` handler
   fires synchronously at the first assignment, so anything it calls sees the **new** token with the **old**
   expiry. `drainNow()` → `AuthService.ensureFreshToken()` therefore judged the just-refreshed token
   expired and fired a redundant second refresh (+ `_loadUserProfile`, `tokenRefreshed`). Not infinite (the
   second pass sees the fresh expiry), but wasteful and a flicker risk. Fix at the consumer:
   `drainNow(skipTokenRefresh)`; the token watcher passes `true` (a token that just arrived needs no
   refresh). Timer and online triggers keep the refresh. **The check:** when a handler reacts to one field
   of a multi-field update, ask what the *other* fields hold at that instant.
2. `PhotoQueue._breaker` is singleton state shared by every test file in one `qmltestrunner` process. Under
   `qmltestrunner` a drain that reaches `_upload()` ends in the "file unreadable" branch, which records a
   breaker failure; 5 of those trip the breaker open for 60 s and every later drain returns early. Tests
   that assert "the drain ran" then fail depending on file order. `init()` must reset `_breaker`.
   **The check:** any test asserting a side effect of a singleton must reset *all* the singleton's gating
   state in `init()`, not only its data.

Also: a "monkey" test is only a monkey test if you prove the generator reaches every branch. The LCG in
`tst_InventoryStore_deleteProductCascade` used `1103515245 * seed`, which exceeds 2^53 in JS doubles, lost
its low bits, and `rnd(4)` returned 0 forever (only `"enqueued"` was ever exercised; verified in Node).
Use `a*m < 2^53` (`1664525`, `1013904223`, `% 2^32`) and assert the generator hit every state.

## Skill 87: "Retry now" on a write already flagged stuck must not clear the flag, or the only alarm goes dark right after the user asked about it

**Found while designing** part B slice S1 (`feat/2026-09-29-stuck-writes-dialog-retry-now`). The plan said Retry should "drop
the requestId from `StuckWrites` state". For a *parked* item that is right. For a write that is merely stuck (still
auto-retrying), it hides the header line and the dialog row the moment the user taps Retry; if the server rejects it
again the user sees nothing for ~3 minutes (5 more failures to re-tip). `StuckWrites.noteFailure` only reports the failure
that hits `THRESHOLD` exactly, so keeping the flag also means no second toast.

**Fix:** `Gateway.retryStuck` -> `OutboxStore.retryNow` (attempts 0, `nextAttemptAt` now) and leaves `stuck` / `terminal`
alone; only leaving the outbox clears them (`_pruneStuck`). `retryNow` refuses an in-flight item.

**Generalize:** a manual "retry" should reset the *schedule*, not the *evidence*. Clear a warning only when the thing it
warns about is gone. Also: a test that feeds `noteFailure` a raw response body instead of the parsed error code passes
the wrong type silently (found by running the pure-JS test bodies in Node; `errorCodeOf` does the parsing in `Gateway`).

## Skill 88: A "stuck" flag that lives only in memory is forgotten on relaunch, and the persisted backoff makes the alarm stay dark far longer than the in-session ~3 minutes

**Found on device** reviewing PR #97 (S1): after force-closing the app the dialog was empty. `StuckWrites` state was in-memory
by design, but `OutboxStore` persists `attempts`, so a write that had already failed 5 times resumes at the **10-minute** backoff
step, and the 5 new failures the counter then needs take roughly 40+ minutes (traced from `_backoffMs`, not run). A user who
reopens the app every few minutes never sees the alarm for a permanently broken write.

**Fix (P5, S2a):** mirror the evidence onto the queued item (`failures`, `stuck`, `terminal` via `OutboxStore.setStuckMeta`),
rebuild it at launch (`StuckWrites.hydrate`, `Gateway.resumeStuck`, before the first drain), and make stuck items due **once**
(`OutboxStore.wakeStuck`, attempts kept). Because the state rides on the outbox item it is pruned for free when the item leaves
the outbox.

**Generalize:** (1) if the retry *schedule* survives a restart, the alarm's *evidence* must survive with it, or the two disagree.
(2) Repair impossible persisted combinations on load (`stuck` with a low count, count at threshold without `stuck`), or a bad
save can hide the alarm or toast twice. (3) Load persisted state before anything can write to it (`_noteFailure` calls
`resumeStuck` first), or an early failure overwrites what was about to be restored. (4) A relaunch is not a new event: no toast.

## Skill 89: Derive "parked" from the evidence you already persist, and make the parked item hold its keys, or the drain timer spins and siblings overtake it

**Context (S2b):** a stuck write the server *rejected* must stop auto-retrying until the user taps Retry. The tempting design
is a stored `parked` flag plus `parkedAt`. But `stuck` and `terminal` were already persisted (Skill 88), so `stuck && terminal`
*is* the answer (`StuckWrites.isParkedItem`): nothing to migrate, nothing that can disagree with its inputs, and Retry is just
"forget `terminal`" (a new rejection re-parks after one attempt).

**Two traps the skip-it fix misses:** (1) `dueItems` must *claim the parked item's keys* before skipping it, or a later write for
the same record (queued while the first was in flight) is sent ahead of it and Retry then loses the CAS race. (2) `nextDueInMs`
must ignore the parked item **and whatever waits behind it**, or a blocked sibling reports "due now" and the drain timer spins at
its 250 ms floor forever.

**Generalize:** (1) prefer a derived flag over a stored one when its inputs are already persisted. (2) "Skip" in a scheduler is
three places, not one: what is handed out, when to wake next, and what the launch re-check wakes. (3) A state that stops a retry
loop needs a release path in the same change, and the release must be able to fail back into the state without new bookkeeping.
(4) Copy that promised "keeps retrying" is a bug the moment the behaviour changes; grep the strings.

## Skill 90: Removing a queued write must answer everyone waiting on it, and its "is it still allowed" check must be made at execution time, from the persisted item

**Context (S3 Discard):** dropping a parked write is one `markSent` plus a resync, but three things around it go wrong if you stop there.

**Traps:** (1) A queued item can have callers waiting: `recordOperation` waiters AND `recordDelta` callbacks (several, when deltas coalesced). Removing the item silently leaves them hanging until relaunch; answer both with `{ok:false, error:"discarded"}` in the same change. (2) The button was drawn when the row was parked; by the time the confirm is accepted it may have been retried, sent, or the device offline. Re-check everything inside the Gateway function (mode, online, still queued, still parked, not in flight) and tell the user when it refuses. (3) Decide "parked" from the persisted item (`isParkedItem`), not the in-memory state: right after a relaunch the state has not been rebuilt yet and would wrongly refuse.

**UI / tests:** a confirm that must sit over a `BottomSheet` should be local to the sheet (a global one is hidden by it), with `busy: confirm.opened` so Back / Close / tap-outside cannot close the sheet underneath. To test "this store was asked to re-read" without network, force `loadingMore = true`: `_resetAndFetch` then only sets `_resetPending`.

**Generalize:** (1) every place that removes a queued item must ask "who is waiting on it?". (2) A destructive action re-validates at the moment of effect. (3) Merged edits share the parked item's requestId, so a discard removes them too: say so in the confirm copy.

## Skill 91: Review a state change by grepping the words that describe the state, and by checking what an error recipe really throws

**Context (PR #110 final sweep):** S3 added a second exit (Discard) to the parked state, but the row text still said "Paused until you tap Retry" and the header still said "Tap to retry". Same trap as Skill 89 (4), found again in review.

**Traps:** (1) Adding an exit to a state makes every string that describes the state stale: grep the old wording across `qml/` and `docs/` in the same change. (2) A test recipe for a server error must produce a gRPC status code on the server. Errors the Admin SDK throws itself before the RPC (invalid document shape, nested arrays) carry no code, so `classifyWriteError` answers `write-failed`, not `write-rejected`; an oversize document is refused by the backend (INVALID_ARGUMENT) and does carry one. Reasoned from the code first, then observed on device: an oversize Description parks the row. (3) A helper named for one path (`_failDeltaCallbacks`) that a second path should reuse needs a neutral name first, then the old inline copy is deleted.

**Generalize:** (1) new exit -> grep the state's copy. (2) A recipe is a claim: say "reasoned" or "observed". (3) Extract, rename neutrally, replace the duplicate in the same commit.

## Skill 92: In Firestore rules a deny-all `match` block does not deny if a wildcard also matches; list server-only collections in the helper the wildcard consults

**Context (photos PH3):** the new `pending_cleanup` markers must be writable only by the Cloud Function. The obvious change,
`match /pending_cleanup/{id} { allow read, write: if false; }`, grants nothing and denies nothing: Firestore allows a request
if ANY matching rule allows it, and `tenants/{t}/{collection}/{doc}` still matches and allows members. `locks` already had this
bug once. The fix is to add the name to `isServerOnlyCollection`, which the wildcard rule checks.

**Generalize:** (1) a new server-only collection means editing the exclusion list, then proving it with a rules test that
a member AND the owner are both denied all four operations (R05). (2) Also pin that an ordinary wildcard collection still
works (R08) so a too-broad exclusion is caught.

## Skill 93: Never derive a prefix delete from a client-reachable id without a whitelist, a trailing slash, and a re-check

**Context (photos PH3):** the product-delete sweep deletes everything under `{env}/tenants/{t}/products/{p}/`. Three ways it
widens: an empty/odd product id (`.../products/` deletes every product's photos), a missing trailing slash (`PRD-1` also
matches `PRD-10`), and a marker whose stored prefix was edited. So: ids pass `^[A-Za-z0-9_-]{1,64}$`; the prefix is built in one
function that returns null otherwise; the sweep recomputes it from the doc path and refuses unless the stored one is identical;
and it re-reads the product so a reused id is never swept.

**Mutation-check trap:** when you scripted a mutation as a string replace, `replace(old, new, 1)` hit a doc COMMENT that quoted
the same regex first, and the "mutation" survived because nothing changed. Anchor the pattern on the full code line, and
treat any surviving mutation as a bug in the mutation until proven otherwise.

## Skill 94: A design's "intermediate states are safe" claim is a hypothesis; the side effect lives where it is called, not where the fix is planned

**Context (photos PH3, device bug 2026-10-04):** the design said building the server cascade (PH3) before the client change
(PH4) keeps every intermediate state free of destroy-before-ack. False: the destructive call is the client's per-photo
`deleteProductPhoto` loop inside `deleteProduct`, and PH3 does not touch it. With a concurrent upload the delete 409s, the product
survives, and the loop had already stripped its photos.

**Generalize:** (1) For any delete/cascade, list EVERY side effect `deleteProduct` fires and mark each as before-ack or after-ack;
only after-ack ones are safe. Here: photos (fixed), batches, activity log, queue purge (still before-ack). (2) When slicing server
vs client work, a slice order claim needs the destructive caller removed in the FIRST slice, or it is not a safety claim. (3) A
CAS whose `before` is the whole record makes unrelated concurrent edits (a photo upload) reject a delete; expect 409 on every
two-device test of a delete. (4) A test that asserts "nothing was destroyed" needs a wait after the 409 signal, or it passes
before the forbidden calls land.

## Skill 95: A money-data sweep needs a defence filter below the query, deterministic ids, and a test harness that can express "bad input"

**Context (BC1, 2026-10-05):** server sweep deleting a deleted product's `stock_batches` (cost layers).

**Generalize:** (1) Do not trust the query alone: the pure sweep skips any doc whose own `productId` differs, so a wrong or widened query cannot delete another product's batches (mutation "drop the filter" fails 2 tests; "wrong query value" 9). (2) Deterministic audit ids (`cascade~{productId}~{batchId}`) make two overlapping sweeps (handler + the future scheduler) and any retry idempotent without a lease. (3) One write batch per chunk of 100 docs holds the deletes AND their audits: a failed commit leaves neither. (4) Harness traps: `seedHappyPathAuth` maps role `""` to owner, so a "no role" test silently ran as owner until the role was forced on both the user and member docs; a test helper default (`productId || "PRD-5"`) turned an "empty productId" fixture into a valid one. When a negative test passes on the first try, check the fixture actually expressed the bad input. (5) A required dependency (`sweepBatches`) that is missing must fail the sweep loudly (marker kept), never skip money cleanup silently.

## Skill 96: A server-minted id in a shared keyspace needs its namespace reserved against client-chosen ids

**Context (PR #118 review, 2026-10-05):** BC1 wrote deterministic audit ids `cascade~{productId}~{batchId}` into `audit_log`, whose other ids are client-chosen `requestId`s that three endpoints accepted unvalidated.

**Generalize:** (1) Determinism buys idempotency but also makes the id predictable: any client who can pick a doc id in the same collection can pre-claim it. Either the writer uses `create()` (and accepts a stuck retry) or the namespace is reserved and rejected at EVERY endpoint that accepts a client id for that collection. Reserving beats `create()` here: a poisoned id would otherwise block the money cleanup forever. (2) Find every endpoint by grepping the collection path (`audit_log/`), not by remembering which handlers you touched: the photo endpoints used `requestId` too and were not in the diff. (3) Keep the reservation in ONE helper next to the id builder (`isReservedAuditId` beside `buildCascadeAuditId`) and test the pair: every id the builder can produce is reserved. (4) A design note that says "the scheduler needs no extra code" is a claim about wiring: check where the required dependency is bound before writing it.

## Skill 97: A per-record ordering rule (parked write holds its key) must be checked against every caller that AWAITS and every sibling entity the same action writes

**Context (PR #118 device test, 2026-10-04; root cause from code read, not yet reproduced):** a rejected product edit is parked and holds `inventory/{id}`. A restock waited on a delta for that key (`busy` forever, dialog dead) while its batch write, on another key, went through (stock vs ledger drift); a delete queued behind it while the per-batch deletes went out at once.

**Generalize:** (1) Holding one key back is safe only if nothing that waits on it has a UI waiting on the answer: every `callback`-style await (`recordDelta`) needs a path for "cannot be sent now", not just "sent" and "failed". (2) One user action that writes several keys is ordered per key, not per action: when one key is held, the others still move. Either refuse the whole action up front or make it one atomic write. (3) Decide it in one shared place (a `hasParkedFor(entity, id)` check) rather than per dialog; grep every awaiting caller before choosing. (4) A fix that removes the destructive sibling write (BC2) makes the state recoverable but not pleasant: say so and decide the UX (design D2/D3) instead of declaring done.

## Skill 98: A behaviour that lives in a non-singleton model object (DataModel) does not exist in a test that never instantiates it

**Context (PR #119 CI, 2026-10-04):** BC2's E2E "stale delete 409" failed with "did not bring the hidden batches back by re-read". The re-read is `DataModel`'s `Connections { target: Gateway }`, and `DataModel` is created by `Main.qml`, not a `pragma Singleton`. `tst_StockBatchStoreE2E.qml` never declared one, so the production behaviour under test simply was not wired. The product-restore half passed because `InventoryStore` IS a singleton, which made the failure look like a logic bug.

**Generalize:** (1) Before debugging production code for a missing side effect in a test, check WHO wires it and whether the test creates that object (`qmldir` `singleton` vs a declared item). (2) When a feature adds a reaction in a non-singleton, add `DataModel { id: dm }` (or the owner) to every test file that asserts the reaction, and say why in a comment. (3) A half-passing sequence (first assertion green, second red) is a hint that two different owners are involved.

## Skill 99: A "held key" ordering rule that blocks a write must be answered at the entry point of every flow that awaits it, before any side effect

**Context (2026-10-04, PR #121):** a parked edit holds `inventory/<id>` in `OutboxStore.dueItems`. Order completion awaited a stock delta for that key, so the delta never went out, `deductStock`'s callback never fired, `_completingOrderIds[orderId]` stayed set and the FIFO deltas (other keys) drifted from `product.stock`. Restock and delete had been fixed the same way one PR earlier (Skill 97); completion was the next caller that awaits.

**Generalize:** (1) Put the refusal at the TOP of the orchestration function, before the in-flight set is touched and before the first side effect, so a refusal has nothing to undo (a guard placed after FIFO consumption needs `restoreFifo` and credit-back paths of its own). (2) A refusal must answer through the same callback the flow already uses (`orderCompletionFailed` via `stockErrorMsg`), not a new channel, and must not change the record's status (the order stays `pending`, not "out of stock"). (3) After guarding one caller, grep every other caller of the same primitive (`deductStock`, `creditStockNoBatch`) and list the unguarded ones as open instead of assuming. (4) A red-by-design E2E commit first, then the fix, proves the bug on CI before the guard hides it.


## Skill 100: A ledger row that belongs to an optimistic edit must be held in the OUTBOX until that edit is acked, and the dependency must name the STORED item

Symptom (device, PR #121): an edit the server rejected (description > 1 MiB) still registered its `field_change` row, and a sale inside the ~3 min retry window sold at the unsynced price (or at the old one after a relaunch re-read Firestore).
Rules learned, in order of how easy they are to get wrong:
1. `Gateway.recordMutation` returns the NEW call's requestId, but `OutboxStore.enqueue` may MERGE the call into an older queued item that keeps ITS requestId. A dependent must hang off the stored item: use `Gateway.recordEdit`, which returns `stored.requestId`.
2. `markSent` is used for ack, discard, conflict and permanent drop. Only the ack path may release dependents: `markAcked` removes the parent and clears `dependsOn` on its dependents in ONE `_save()` (two saves + a crash = dependents orphaned = lost ledger rows). Every other exit orphans them and `pruneOrphans` (from `Gateway._reschedule` and at load) deletes them.
3. A held item must be invisible to `dueItems` AND `nextDueInMs`: held items are "due now", so a timer that only skips them in `dueItems` spins every 250 ms forever.
4. Optimistic local ledger rows need an undo when the held row is dropped (`heldWritesDropped` -> `TransactionStore.removeLocal`), or a ghost row lives until the next refetch.
5. "Any unsynced edit" for a sale guard must exclude stock DELTAS: back-to-back sales of one product each queue a delta and must not block each other.
6. Do not change the arity of an existing signal (`mutationApplied`): QML throws on an emit with fewer arguments than declared and tests emit it by hand. Add a new signal (`writeAcked`) instead.
S4 done in PR #122, see Skill 101.


## Skill 101: Overlay a queued edit by replaying only the fields the user CHANGED, and derive the badge from the same function as the sale guard

Context (PR #122): a relaunch inside the retry window re-read Firestore and showed the old price while the edit was still queued; and a > 1 MiB description was queued and retried for nothing.
Rules:
1. Replay the diff of the queued item's `before` vs `after` (`UnsyncedOverlay.changedFields`), never the whole `after`. `after` is the full doc as of edit time; replaying it undoes a stock change made since (a sale on another device). A merged item keeps the earliest `before` and the latest `after`, so the diff is the net change.
2. Overlay each PAGE of a paged read (`_fetchFromFirebase` concatenates pages); overlaying only the first page or only `products` at the end misses rows or double-applies.
3. Do NOT overlay in the conflict handler: a conflicted edit has already left the outbox, `current` from the server is the truth.
4. Badge state, overlay input and sale guard must come from ONE outbox pass (`OutboxStore.unsyncedByEntity`) or they drift: batch members, operations and held ledger rows are excluded from "unsynced edit" but a PARKED one of any kind still marks the product parked. A monkey test compares the three.
5. Publish `syncStates` only when it really changed: the outbox changes on every sale delta, and a bound `StatusPill` per product card re-evaluates on every assignment.
6. Size caps: Firestore stores string bytes + 1, field name bytes + 1, number 8, boolean/null 1, + 32 per doc. Measure UTF-8 BYTES (Devanagari is 3 bytes per char, emoji 4), not characters, and keep a reserve (`DocLimits.RESERVE_BYTES`, 4 KiB) for the doc name and server-added fields. The cap is an estimate; the server stays the authority. Refuse before anything is queued, and pre-check in the dialog BEFORE it closes or the user loses the edit.
7. QML has no `TextEncoder`; `DocLimits.utf8Bytes` counts surrogate pairs by hand.

## Skill 102: Review a "decided" schedule design against the docs ALREADY in the database and the deploy plumbing before building it

Context (PH3b review, 2026-10-05): the v1 design scheduled retries with a new `nextAttemptAt` field and a collection-group index. Reading `buildMarker`, `firebase.json` and the README found three defects before any code existed.
Rules:
1. A range filter on a field that old docs lack returns NONE of them. Before adding a schedule field, list which docs already exist in the wild (here: markers from #113 and BC1, exactly the failed ones the sweeper is for). Prefer a due time computed in code from fields every doc already has.
2. Collection-group queries that filter or order need an index with collection-group scope; ones that do neither need none (Firebase docs). When the set is small by construction, read it all and filter in code instead of owning an index.
3. This repo has three Firestore databases and `firebase.json` has one `firestore` entry with no `database` key: `firebase deploy --only firestore:indexes` reaches `(default)` only. The emulator does not prove an index exists, so CI would be green while `dev1`/`test` fail. Check the deploy path of ANY index or rules change per database.
4. `docRef.set(patch, {merge: true})` on a doc another process just deleted re-creates it as a partial doc. When two actors can touch one doc (handler sweep + scheduler), use `update()` for patches and let NOT_FOUND mean "someone else finished".
5. A due-time check against a fixed-cadence tick needs slack: the retry time is stamped seconds AFTER the tick, so a strict `now >= due` slips every wait by one whole tick (PH3b: ~300 min vs ~410 min to park). Add slack of about one sweep duration.
6. A decision recorded as "ok to the advised defaults" binds only the text that was shown. When a later read finds the text wrong, reopen it explicitly (Q-E -> Q-K) instead of building to the old wording.
7. A "read the first N rows" cap on a set that only ever GROWS (parked markers are never deleted) silently starves new rows once it fills; page the read or delete what is finished, and make the alert fire on the cap. Cost check: every row read each run x runs/day vs the free read quota.
8. "Alert me" has two halves: the signal (an ERROR log with a stable marker string, only for conditions a human must act on; transient retries stay WARNING) and the channel (Cloud Monitoring -> email / Google Cloud console mobile app / Slack, never your own app without new push code). A sandbox with no cloud access cannot create the policy: ship a runbook + a planted-failure test (DV-9), not a claim that it exists.
9. When a classifier splits records into groups, order the checks by what must NOT repeat. PH3b `selectDue` tests `parked === true` BEFORE the malformed checks: a malformed marker is parked once, and if the malformed check came first it would be re-parked and re-alerted every 10 minutes forever. Address a doc you act on by its PATH (`park(env, path, ...)`), not by ids parsed from it: the records that fail parsing are exactly the ones you must still be able to reach.
10. A catch-all that logs at WARNING and returns without touching the retry counter is a silent infinite retry: the item never backs off and never reaches the park cap, and the alert filter (ERROR only) never sees it. Every path out of a retry loop must either advance the counter or raise the alert. Likewise, a failure that is deterministic from data that never changes (a stored prefix that cannot match its rebuilt value) belongs in the classifier, not behind N retries. Found in the final sweep of PH3b S-A (PR #126), not in the first review: re-read each `catch` against the counter and the alert filter together.

## Skill 103: A test that passes on its first run proves nothing until a deliberate bug makes it fail; and a fake that merges N backends needs explicit per-query visibility

Context (PH3b S-B, 2026-10-05): 25 new tests were green on the first run. Before trusting them, five bugs were injected into the binding one at a time (`set`+merge instead of `update`, no paging cursor, `parked` flag dropped, run never throws on an env failure, scan always on the wrong database) and each made the suite fail.
Rules:
1. After writing tests for new wiring, mutate the wiring (one line, one bug, run, restore with a saved copy) and confirm a test names the failure. A test that survives its mutation is decoration. Cheap in Node (a second per run); do it before the commit, not after review.
2. When a harness fake collapses several backends into ONE store (here: three Firestore databases share `mockState.docs`), give every query that must be scoped an explicit visibility rule (`mockState.docDb[path]`, default = the backend every older test already uses) and say so in the harness header. Otherwise a three-database scan returns every doc three times and the tests assert on noise.
3. To test "the failure time is stamped after the tick" the clock must move INSIDE the failing call (a hook on the fake delete), not between ticks. Stepping the clock only between ticks never exercises the slack and would pass with or without it.
4. To test "a concurrent sweeper deleted the doc mid-flight", hook the step the loser is blocked on (the Storage delete) and delete the doc there; then assert both that no `set()` touched the path and that `update()` WAS attempted, so the test cannot pass by never reaching the write.
5. A monkey test over a stateful job needs invariants, not expected values: protected data survives, parked docs byte-identical, no doc written by the wrong primitive, counters never exceed their cap, every destructive call targets a prefix that was seeded as sweepable. Seed the PRNG and run several seeds so a failure reproduces.

## Skill 104: An emulator e2e for a scheduled function runs the function in-process; refuse to start unless every emulator host is set

Context (PH3b S-C, 2026-10-06): the functions emulator has no clock, so a scheduler cannot be triggered by it. Written without an emulator in the sandbox; CI green on its first run (2026-10-05, run 37353249915), so rules 1-7 are verified.
Rules:
1. Call the exported `onSchedule` function's `.run({})` in the test process (`require("functions/index.js")`). That is the exact entry Cloud Scheduler calls; HTTP-invoking is impossible for it.
2. A test that deletes Storage objects must `process.exit(1)` unless BOTH `FIRESTORE_EMULATOR_HOST` and `FIREBASE_STORAGE_EMULATOR_HOST` are set; one missing host silently targets the real bucket.
3. The root and `functions/` packages may pin different `firebase-admin` majors (here 14 vs 12). Give the test its own named app (`initializeApp(opts, "name")`) and require shared singletons (the logger) with `require.resolve(x, {paths:[functionsDir]})`, or a spy attaches to the wrong module instance. Verify in the sandbox that the file at least loads (`node` with fake emulator hosts) before pushing.
4. Spy on the log the code already emits (`logger.write`) to read the run summary instead of adding a test-only return value.
5. Seed with the SAME builder production uses (`buildMarker`) and override fields, so a schema change breaks the test instead of drifting from it. Register every created doc/object for `afterEach` deletion, including docs the code under test creates (audit entries).
6. Assert a count equality (`scanned == collection size`), not only "everything was swept": equality catches both a skipped and a repeated page.
7. Before trusting E2E that cannot run locally, run what you can: `node --check`, bracket balance, the module-load check, the guard exit. Say plainly what is unverified.

## Skill 105: Count JUnit testcases, never tags by `[^>]*`; a test count that does not move when tests are added is a defect signal

Context (2026-10-06, found reviewing PR #128): the PR comment showed E2E 63 before AND after 7 tests were added, and Functions 370 where a local run gave 585 (open item O1 for weeks).
Rules:
1. node's JUnit reporter does NOT escape `>` in attribute values (`name="x -> 400"`). Match tags quote-aware (`(?:[^>"]|"[^"]*")*`), never `[^>]*`. A lazy variant is needed where `/>` must still end the tag.
2. Count `<testcase>` over the whole document. Do not scope by `<testsuite>`: node emits none for flat `test()` calls, and a concatenated qmltestrunner file made the scan skip every bare testcase.
3. When a number is "stable" after you add tests, or differs from a local run, stop and reproduce with the real tool output (`node --test --test-reporter=junit`) and feed it to the parser. Here it took ~10 lines and gave the exact answer (585 - 215 names with `>` = 370).
4. A regression test is only proven when it FAILS on the old code: run the new tests against `git show HEAD~:path` once (7 of 9 failed here), without ever touching the working tree with `git stash` (a `stash drop` lost the fix once; recovery was `git fsck --unreachable`).
5. Job exit codes gate CI; the PR comment is only a report. Fix reports in their own stacked PR so the feature PR stays reviewable.
6. A quote-aware tag regex must also refuse a raw `<` in the tag body: XML forbids it there, and without the ban every unterminated `<testcase` scans to end of input (quadratic: 320 KB of truncated tags took 20 s, 2 ms after). Prove a hardening test by timing it against the old code, and say which new tests were only guards (one of three here passed on both).

## Skill 106: Give a big reference file a GENERATED index and test it, instead of a hand-written summary; trim docs only by a rule you can run

Context (2026-10-06): `SKILLS.md` reached 306 KB (about 75k tokens) and was read in full at every session start on a token-limited plan.
Rules:
1. Build the index from the headings (`.github/scripts/skills-index.js`), never by hand: a hand-written line can drift, can hide an entry, and every new entry needs two edits. A generated file has neither failure.
2. Make drift a failing test in a job that already runs on every PR (the script tests), with the fix command in the message. Do not add line numbers or sizes to the index: they change on every edit above them and turn parallel sessions into merge conflicts. Read one entry with `awk -v id=N '/^## Skill /{p=($3==id":")} p' SKILLS.md`.
3. A generator that parses headings must fail on duplicate ids and on malformed headings (the file already had two `Skill 89`, found only when the generator ran) and must ignore headings inside code fences.
4. Trim docs only by a rule that can be executed and repeated: cut a dated block only if it cites a skill that exists AND most of its backticked identifiers occur in that skill (5 of 25 README blocks passed at 85%). List what failed the rule as candidates, do not delete on judgement. Git history keeps the rest.
5. A status row can be false: verify against the code (`StaffPage.qml` had the delete button the table said was missing) before copying a doc claim into a new doc.

## Skill 107: A design item marked UNVERIFIED becomes a test that fails loudly on CI (it did: `Qt.uuid` does not exist); a timer fix is split into a pure helper plus one QML line

Context (2026-10-06, PH4 client): the design said `Qt.uuid()` under headless `qmltestrunner` was UNVERIFIED, and the L1 breaker-cooldown fix lives in `PhotoQueue._reschedule` (a Timer, no unit tests by design).
Rules:
1. Do not stub an unverified platform call to keep CI green. Write the test against the REAL call so the first CI run answers the question. It answered: `Property 'uuid' of object Qt is not a function`. Had the code shipped, every photo add would have thrown on device. Result: item 2 dropped, old id scheme kept, nothing lost. A design decision that rests on an unverified API is a hypothesis, not a decision: say so in the PR.
2. When a fix sits inside a Timer/XHR file that cannot be unit-tested, move the arithmetic into `PhotoQueueLogic.js` (`breakerWaitMs`), test it there and in the Node mirror, and leave exactly one line in the QML file. The design's "fold only if <= 3 lines" rule is met by the QML diff, not by the helper.
3. `PhotoQueueLogic.js` has a hand-kept Node mirror (`functions/test/testSupport/photoQueueLogicParity.js`): every constant or function change goes into both, and the Node run is the only proof available in the sandbox (23 -> 29 cases here).
4. A planned test file can be impossible (`tst_StorageServicePhotoId.qml`: `StorageService` needs the `ImageProcessor` context property). Say so in the plan; do not leave a planned file that can never load.
5. Reading code for a small UI change can expose a gap the design did not list (the Q13 path skipped the queued-photo purge). Write it into the design and the PR as a question; do not widen the change without asking. Taher answered with a rule ("row gone -> discard; row present -> keep, a missing `photoIds` is a first photo"): before coding a rule like that, grep both ends (server `Array.isArray(product.photoIds)`, client `_normalizeProducts`) because half of it may already be true, then pin that half with a test instead of new code.
6. A decision that depends on two facts (HTTP status and local row) belongs in a pure function with a strict truth table (`shouldDiscardOnFailure`, `=== false` so unknown never discards); the XHR file keeps one `if`.

## Skill 108: "Not in the loaded list" is not "not there": a paginated store may answer `false` only when the list is COMPLETE

Context (2026-10-07, PR #133): `InventoryStore.hasProduct()` returned `false` for any product missing from `products`. The store pages 50 at a time (`_pageSize`), so a row on page 2+, a failed page, or a reset in flight looked "gone", and `PhotoQueue` discarded a live queued photo on a server 404. Taher: "check the full data only, not the first 50".
Rules:
1. Any existence check over a paged/partial list is three-state: `true` (found), `false` (list COMPLETE and absent), `undefined` (cannot tell). Completeness is `!hasMore && !loadingMore && !_resetPending`; a failed page leaves `hasMore` true, so the answer stays "unknown" (the safe side).
2. A destructive decision (discard, delete, purge) acts only on a strict `=== false`; `undefined` never acts. Keep the rule in a pure function (`PQL.productPresence`, `PQL.shouldDiscardOnFailure`) mirrored in Node, because the sandbox cannot run QML.
3. `clear()` on sign-out must put the paging flags back (`hasMore = true`), otherwise an emptied store with `hasMore === false` looks like a complete list with no rows.
4. Do not reach for "just load everything first" (extra Firestore reads for one 404): the three-state answer costs nothing and the photo stays as a failed tile with Retry/Discard.
5. When the reviewer says a check was scoped wrong, grep every caller of the helper and every flag it should depend on before editing, and add an end-to-end rule test (here: a simulated 130-row, 3-page list) so the original wrong behaviour is the failing case.

## Skill 109: A review sweep checks that an inserted function did not orphan the comment above it, that a changed contract is stated where the contract lives, and that a test calls shipped code

Context (2026-10-07, PR #133 final sweep): three Minor defects were all introduced by the same habit of adding a helper "next to where it is used".
Rules:
1. Inserting a function directly under a `//` block silently re-attaches that block to the new function. After adding a helper, re-read the 3 lines above its insertion point (`hasProduct` split `photoIdsFor`'s comment, `_productExistsLocally` split `_upload`'s). Put the helper above the comment block, not between it and its function.
2. When a PR starts to rely on a value meaning something new (`current: null` = row gone), grep the producer AND the doc comment on the signal (`Gateway.mutationConflicted` still said null = malformed edge case). Server truth wins: `gatewayLogic.js` returns `current: currentSnap.exists ? data : null`. Update the comment in the same PR.
3. A test that re-implements the formula inline (`Math.max(250, Math.max(0, breakerWaitMs(...)))`) never calls the shipped function and gives false assurance. Delete it; say plainly which lines stay device-only (`_reschedule` L1 line, the `_upload` discard `if`).
4. A test that nulls a shared singleton property must restore it in `cleanup()`, not at the end of the test: `compare()` aborts the test function and skips the restore.
5. A rule keyed on an HTTP status alone is only as safe as the status is unambiguous. 404 is also what a misrouted endpoint answers; when the action is destructive and unrecoverable (discard a local photo file), check the body (`error: "product-not-found"`) or accept the risk in KNOWN-ISSUES with the fix named. (Done in PH4 R1: `PQL.errorCodeOf` + a 3rd argument; a caller that forgets the argument never discards, so the new parameter fails safe.)
6. After a test is removed, grep every doc for the old count (`34/34`, `29/29`) and fix them; count with the runner, do not carry numbers forward.

## Skill 110: Removing a field the client writes from a CAS-compared document 409s every stored doc that still has it; decide that on purpose

Context (2026-10-08, PH5 design): the server compares WHOLE documents (`gatewayLogic._deepEqual`, identical key sets). Product docs were all stored with `photoUrl:""` and `photoUpdatedAt:""`. Dropping the two keys from the client `_clone()` makes `before` two keys short of the stored doc: every update and delete of every pre-change product 409s, the 409 handler restores the row from the server, `_clone()` strips the keys again, and the next attempt 409s again, under a toast that says "restored". Fresh tenants are unaffected.
Rules:
1. Before removing or renaming a field the client writes, read the server's compare (`_deepEqual`) and ask whether stored docs still carry it. Whole-doc CAS means a removed field is a breaking change for old docs.
2. Decide it explicitly: fresh tenants only (state it in the PR and KNOWN-ISSUES), server-side tolerance for the named keys, or a migration. Never leave it implicit.
3. Pin the consequence with a server test (`F42`: `before` without the keys vs a stored doc with them -> 409, nothing written) so nobody "fixes" the comparator or re-adds the keys unnoticed.
4. `test/felgo-dependent/` does NOT run in CI (only `qmltestrunner -input tests`). Do not plan automated cases for a dialog/page there. Cover what you can with Node source guards (case-sensitive token scan, C++ column counts) and put the rest on the device plan.
5. A source guard needs its own self-test (CRLF, comments, allowed aliases like `PhotoUrl`, random junk) and a mutation check (re-add the thing, the guard must fail).
6. Mutation checks: never restore with `git checkout <path>` while you have uncommitted work in that path; it reverts to HEAD and silently deletes your edit (happened here, re-applied). Copy to /tmp first, restore from the copy.

## Skill 111: Verify a design "fact" by reading the code that owns it; a document has more than one creation path, and a shared reader may be positional

Context (2026-10-08, PR #136 review): the PH5 design said "import is keyed by header text, so old exports keep importing". The C++ reader `readSheet` is positional (column N is labelled `kProductHeaders[N-1]`, the header row is never read), so removing a column shifts every later one. Two decisions were taken on that wrong fact. Separately, bulk import builds docs through `_normalizeRecord`, a second creation path that omitted `photoIds`, so imported products 409'd on their first edit (server `_deepEqual` compares key counts). The `_newProductDoc` comment said "check by hand"; nothing enforced it.
Rules:
1. A design "fact" that drives a decision gets read in the owning function before the decision, not copied from an earlier doc. Name the function and line in the fact.
2. Before removing or reordering a spreadsheet column, check how the READER finds columns (position or header text) and whether any header check exists.
3. Every code path that creates a CAS-compared document must have its key set pinned against `_newProductDoc` and `_clone()` by a test (`tst_InventoryStore_cloneSymmetry`). "Check by hand" comments are not a guard.
4. When a decision is accepted on a known risk (here R1 = A), write the risk and the user rule into KNOWN-ISSUES in the same change.

## Skill 112: A monkey test must prove its generator reaches the case it guards; copies of a failure tail are one function so the decision is testable

Context (2026-10-09, PR #138 final sweep): the R1 discard rule (404 + body `product-not-found` + row gone) had a seeded monkey test that passed with the rule removed, and its decision sat in the one XHR callback no test can reach.
Rules:
1. A seeded monkey test asserts that its generator hit the interesting case at least once (`assert.ok(discards > 0)`). `(st * 1103515245 + 12345) & 0x7fffffff` then `st % n` uses the LCG's LOW bits, which cycle with a tiny period: 17 distinct triples in 1000 draws and 0 discards. Use `Math.floor(st / 65536) % n` (259 distinct, 6 discards).
2. Run a mutation on the monkey on its own: remove one condition from the production expression and check that the MONKEY fails, not only the hand-written cases. The old D5 passed with the code check removed.
3. When one function ends in the same failure tail in several places (non-2xx, timeout, unreadable file), make it ONE function that takes `(item, status, responseText)`. The rule then exists once and a qmltestrunner test can call it; only the native/XHR plumbing stays device-only. Check call-site equivalence first: emit condition, order of calls, early return, who calls `_reschedule`.
4. A recovery path that leaves an item with no UI (`failed` for a product whose row is gone, no tile) is a decision: write it into KNOWN-ISSUES with the fix named, and log it so a device run can see it. A PR text that says "visible, Retry/Discard" for it is wrong.
5. A review finding that adds a doc claim ("the counts", "device step") gets re-checked by running it: `node --test` count, SKILLS-INDEX `--check`, and a grep for every old number (`608`, `23/23`).

## Skill 113: An async callback acts only on the state it was started for; a store trigger that fires inside a test pre-empts direct calls

Context (2026-10-12, PR #138 sweep part 2): three open items shared one root. A late XHR report (a 2xx after `PhotoQueue.clear()` on sign-out, or a timeout where Qt fires both `onreadystatechange` and `ontimeout`) acted on an item that was no longer in flight: it emitted `photoUploaded` under the next account (O2) or counted the circuit breaker twice (O3). A `failed` item with no tile and no row stayed until sign-out (O1).
Rules:
1. Every callback of an async attempt starts with "is this attempt still the live one?" against the STORED item (`_isInFlight(photoId)`: the stored item exists and its state is still `uploading`), not against the closure's copy. The first report moves the item out of that state, so any second or late report is a no-op. One guard covers the double-fire, the late-after-clear and the late-after-discard cases.
2. A success path gets the same guard and the same single function as the failure path (`_completeUpload` beside `_failUpload`). Parse the response body in a try/catch and fall back to an empty list: a 2xx with a junk body is still a confirmed upload.
3. Run the logic under Node before trusting it: extract the shipped function text from the `.qml` into a `vm` context with stub singletons (`AuthStore`, `InventoryStore`, signal spies). It catches ordering mistakes QML tests can only show in CI. Compare arrays from a `vm` context through `JSON.stringify` (`assert.deepEqual` fails with "same structure but not reference-equal").
4. A signal handler on a store (`InventoryStore.onListCompleteChanged` runs the purge) fires inside tests too. In a direct-call test set the state that makes the trigger fire FIRST (list complete), THEN the data the handler reads (`PhotoQueue.items`), or the handler runs the code under test before the test does. Set related flags in the order that never passes through a complete state (`loadingMore = true` before `hasMore = false`, `_resetPending = true` before `loadingMore = false`).
5. Purging "an item nothing can consume" (O1) is a decision with a trade-off: it removes a safety signal (R1's second check). Gate it on the strongest available condition (complete list, same identity, `failed` only), log the count, and write the trade-off into KNOWN-ISSUES.
6. Do not insert a new function between a comment and the function it describes (Skill 109): put it above the comment block.

## Skill 114: Simulating a Gateway.recordOperation server answer in a test needs `OutboxStore.markSent()` too, not just `Gateway._finishOperation()` — or a re-plan under the same key silently coalesces into the first, already-rejected payload

**Files**: `tests/tst_DataModel_completeOrderAtomic.qml` (new, C-3 Phase 3 Task 10) — found while writing the
re-plan test cases (4, 5, 8, 10), before they had a chance to be flaky in CI, by re-reading `Gateway.qml`'s
real `_sendOperation` rather than assuming `tst_Gateway.qml`'s own `_finishOperation({requestId, opType},
result)` pattern was the complete story for a *sequence* of answers under one key.

`tst_Gateway.qml`'s own `recordOperation` tests call `Gateway._finishOperation({requestId, opType}, result)`
directly to simulate a server answer, since a real XHR round trip can't run headlessly here. That's the right
technique for a *single* answer. Task 10's re-plan logic needed something those tests never exercise: a
*second* `recordOperation` call for the SAME key, after the first was rejected — and `OutboxStore`'s own
"same key twice" behaviour (`tst_OutboxStore.qml`, `enqueueOperation`) is first-payload-wins: if an item with
that `requestId` is still sitting in `OutboxStore.items`, a second `enqueueOperation` call keeps the ORIGINAL
ops, silently dropping the corrected re-plan. In production this never bites, because `_sendOperation`'s real
XHR completion handler calls `OutboxStore.markSent(item.requestId)` *before* calling `_finishOperation` —
win or lose, the item is gone from the outbox by the time anything could re-enqueue under that key.
`_finishOperation` called directly, on its own, does not do this — it only fires the callback/signal, so a
test that calls just `_finishOperation` leaves the stale item sitting in `OutboxStore.items`, and the next
`recordOperation` call for the same key coalesces into it instead of sending the new plan.

**The fix, and the generalizable pattern**: any test that simulates a *terminal* Gateway answer (applied or a
permanent rejection — not a "queued" callback, which isn't an answer at all) for an operation that might be
re-sent under the same key must reproduce BOTH of `_sendOperation`'s side effects, in the same order:
`OutboxStore.markSent(key)` then `Gateway._finishOperation({requestId: key, opType}, result)`. Wrap this in
one helper (`_answer()` in the new test file) rather than inlining both calls at every call site — a single
`_finishOperation()` call without the `markSent()` companion will pass for a test that only checks the FIRST
answer's effects and only reveal itself on a re-plan's *second* request, which is exactly the kind of
one-call-later bug this SKILLS.md file already has a name for (Skill 71, same shape, different layer: a
convenience helper that looks complete for the single-shot case quietly isn't for the sequential one).

## Skill 115: A new consumer of a channel must handle EVERY terminal result shape the channel can already produce, including the ones a later feature added

Context (2026-10-13, PR #90 final sweep): `DataModel._onCompletionRejected` was written when `Gateway.recordOperation` could finish only as applied, conflict, floor rejection or timeout. S3 (merged later) added `Gateway.discardParked`, which finishes a parked operation with `{ ok:false, error:"discarded", discarded:true }` and NO `opIndex`. The S3 design said "an operation item can only be parked once C-3 lands" and stopped there. The C-3 wire-up fell into the generic rejection path: revert, then re-plan clamped and re-send. The user pressed Discard and the same sale was queued again; the server rejects it again, so Discard could never end. Git merged the branch cleanly and CI stayed green, because nothing exercised the combination.
Rules:
1. When a PR adds the FIRST production caller of an existing channel, grep the channel's code for every place that builds a terminal result (`_finishOperation(`, `{ ok: false`) and list each shape next to the consumer's branches. A shape with no branch is a bug.
2. A feature built before its consumer existed (S3 before C-3) owes a note in the consumer's plan, not only in its own design. "Handled later" must name the branch that will handle it.
3. A user-initiated terminal result (Discard) is not a server verdict. Never route it through repair-and-retry logic: undo what was shown, release guards, stop.
4. Test the combination by feeding the producer's REAL result shape to the consumer (`_answer(key, { ok:false, error:"discarded", discarded:true })`), and assert "nothing was re-sent" by counting outbox items for that key (Skill 79).
5. A clean `git merge` and green CI on a merged tree prove textual and existing-test health only. Re-read the merged function against what `main` changed around it.

## Skill 116: A roadmap's "still open" list is a claim, not a fact; re-read each item in the code that owns it before you schedule it

Context (2026-10-13, S4 cleanup): the README and `DELETE-FEATURE-ROADMAP.md` still listed five items as open, some for 10 weeks. All five were already fixed: `StockBatchStore` FIFO on `recordDelta` (2026-08-26), CAS in `recordMutationsBatch`, a lock in bulk approve, `ConfirmReturnSheet` lock handoff, and the partial multi-line completion compensation. The fixes had updated their own design notes, but nobody had gone back to the list that named them. Picking from the list unchecked would have started a "fix" for code that was already right.
Rules:
1. Before picking a roadmap item, open the function the item names and read it. One grep (`grep -n recordMutation qml/model/StockBatchStore.qml`) is enough to settle most of them. Write the file and line in the status line you add.
2. When a fix lands, edit the "open" list that named it in the same PR (README block, roadmap, KNOWN-ISSUES). A fix recorded only in its own design note leaves the list wrong.
3. A comment in the code that says "this claim in another doc is wrong" (the 2026-08-26 note in `StockBatchStore._onMutationConflicted`) is a sign the other doc was never fixed. Grep for what it contradicts.
4. A docs-only cleanup still gets a test plan: list the claims it makes and the command that proved each one, with the output.

## Skill 117: A bulk action needs its own busy state, and a banner that shows only while there is work left hides its own "done" state

**Request (Taher, 2026-10-13)**: the Orders banner's Approve button gave no sign it was pressed or working. Wanted a pressed colour and a simple progress bar.

**What reading `OrdersPage._approveAllPending` found** (no run, no device):
1. No busy flag. A double tap started two loops. `DataModel._completingOrderIds` refused the second completion of each order with `callback(false)`, and the second loop listed those orders as `failed`, so the user saw "Insufficient inventory" for orders that were fine. Data was safe; the message was wrong. Same family as Skill 61, one layer up: the per-order guard held, the bulk caller had none.
2. The banner is `visible` while `_scopedPendingCount() > 0`. Each completed order lowers that count, so the banner vanished the instant the last order finished. A progress bar inside it would never have shown 100% or a success text. Fix: keep the banner while the run state is not idle, and clear that state from a 1.2 s Timer.

**What was built**: `qml/helper/BulkApproveProgress.js` (pure: `start`, `step`, `fraction`, `canStart`, ...), replaced not mutated, so QML bindings update. `canStart` doubles as the re-entrancy guard (first line of `_approveAllPending`) and as the button's `enabled`. Button colours: idle 22% white, pressed 38%, disabled 12%.

**Testing constraint that shaped it**: `OrdersPage.qml` cannot load under `qmltestrunner` (Constants imports Felgo). Logic therefore lives in the helper (29 QML cases incl. a seeded monkey run) and the page wiring is pinned by a source-reading script test (`ordersPageApproveWiring.test.js`, one mutant per rule). The QML cases were also run in node against the helper with 12 hand-made mutants, all caught; one survived at first (`fraction` idle guard) because the tests never built an idle state with a non-zero total, and a new case was added. A surviving mutant is a missing test, not a lucky pass.

**Rules**:
1. Any bulk action that loops over async calls gets a busy flag checked in its first line; the trigger is disabled from the same state.
2. If a banner's visibility depends on the work the action consumes, hold it open for the end state.
3. When a page cannot be loaded in CI, move the logic to a pure helper and pin the wiring with a source-shape test that fails when a line is removed.
4. Known limit (`shortcut:` in the helper): no watchdog; a callback that never fires leaves the button disabled until the page is rebuilt.
5. Left alone on purpose: the loop approves `pending` and `processing`, the banner counts only `pending`.
## Skill 118: An operation whose caller was already told "done" must announce its own failure, and a failure text must name a cause the code can actually know

PR #90 sweep follow-up (2026-10-13). A completion queued offline calls `callback(true)` at once and later may be rejected for good. `_failCompletion` had nobody to tell: `callback` was already consumed, so the order silently flipped back to `pending`. Separately, the stuck sheet showed `ops[0].entityId` for a completion, which is a stock batch id, and `StuckWrites` kept only a boolean `terminal`, so the server's reason was thrown away on arrival.
Rules:
1. Every path that undoes something the user was already shown as done needs its own message channel (here `Logic.orderCompletionReverted` -> `Toast`), exactly one per finished completion, never one per re-plan attempt. Test with the real re-plan loop and a seeded monkey that counts signals.
2. Distinguish "no callback" (`undefined`, old behaviour, silent) from "callback already answered" (`null`). Use `callback === null` only where that second meaning is certain, and pin both with tests.
3. Keep the cause, not only the verdict: store `{code, status}` of the latest failing answer next to the stuck flag and persist it with the outbox item (`OutboxStore.setStuckMeta`). Validate it on every read (`StuckWrites.cleanLastError`): an old saved item simply has none.
4. Cause text lives in one pure helper (`qml/helper/FailureCause.js`). Never assert a cause the server did not state: a 500 `write-rejected` carries only the class, so the text says "usually". Echo a server code only when it is a short plain token.
5. A row label for a multi-op item must come from the op the person recognises (the order's customer), not from `ops[0]`.
6. Not done here, on purpose: the exhausted-re-plan branch still flags the order `out of stock` whatever the cause (`conflict`, `not-found`). Revisit when Task 11 touches the status.
7. QML's JS parser still rejects the old ES3 future-reserved words (`long`, `short`, `int`, `char`, `byte`, `float`, `double`, `final`, `native`...) as variable names; modern Node accepts them, so a Node shim run does NOT prove a `.qml` test compiles. CI showed it as `tst_X::compile — Expected token identifier`. Before pushing a new test file, grep it for `var (long|short|int|char|byte|float|double|final|native)\b`.


**2026-10-15 addendum (D-2):** a recipe's real server answer must be traced before the cause text is finalised. An `inactive` member answers 403 `no-tenant-context` on every endpoint, which is stuck-and-retrying (not parked) and showed only "HTTP 403". It now has its own hedged text in `FailureCause.forWriteError`; a 403 stays non-terminal on purpose, because re-activating the member makes the retry succeed.

## Skill 119: A doc that calls a branch "unreachable" must be proven against the callee's own error paths, and one validator must serve both the read and the save of a persisted field

PR #139 final sweep (2026-10-14). The test plan called `_completeAttempt`'s `callback === null` announce "unreachable" because a clamped re-plan cannot run out of stock. It can fail another way: `CompletionPlan.build` checks `not found in inventory` BEFORE the clamp, so a product deleted locally between the queued completion and its re-plan reaches the branch (reason is still labelled `out-of-stock`). The branch had no test. Separately `OutboxStore.setStuckMeta` re-implemented `StuckWrites.cleanLastError`, which Skill 118 rule 3 says to use "on every read" (hydrate), so save and load could drift.
Rules:
1. Before writing "unreachable" or "cannot happen", open every `return { ok: false ... }` / `errors.push` of the callee and list the ones that survive the guard you rely on. Then either write the test or write down which input reaches it.
2. A persisted field gets ONE cleaning function (`StuckWrites.cleanLastError`), called by hydrate AND by the store's save path. Never copy the shape check into the store.
3. A message that exists in a pure helper (`FailureCause`) must not be re-typed in `DataModel`; call the helper so the wording changes in one place.
4. A reason label can be a misnomer (`out-of-stock` for "product not found"). Do not branch UI status on it without checking every producer of that label.

## Skill 120: Observable state over a plain map needs one funnel for every write, and a new object per change

Task 11 (2026-10-14). `DataModel._openCompletions` is a plain `var` map: QML bindings cannot see it change, and it was edited at 7 scattered sites. The "Saved. Syncing…" caption needs to react, per order.
Rules:
1. To expose state kept in a plain map, derive it in ONE function (`_refreshSyncing`) that assigns a NEW object (and a count) to `property var` / `property int`. Mutating the old object in place does not notify.
2. Route every close through one function (`_closeOpen`) and every "now shown" through one call, then pin that in a source test: the only raw `delete _openCompletions[` is inside `_closeOpen`. Do not rely on remembering the refresh at each site.
3. Show per-order state as a map keyed by id, not only a count: a global count cannot say whether THIS dialog's order is the one syncing.
4. Test it against an independent recount of the raw bookkeeping (monkey, seeded), not against expected literals.
5. Session-scoped on purpose: after a relaunch the stores show the server's state, so the hint disappears with the in-memory entry. Say so in the design; do not "fix" it by reading the outbox without also fixing the overlay gap.
6. A state shown as "in flight" must also ask the thing that can stop it: a parked write (`Gateway.isParkedKey`) is waiting for a person, so `_refreshSyncing` excludes it and re-runs on `stuckTerminalCountChanged`. Test the park -> Retry -> Discard cycle, not only the happy exits.
7. Not done here: orders-list chip, approve-all banner wording, NewOrderDialog. The exhausted-re-plan branch still flags `out of stock` whatever the cause (Skill 118 rule 6): this slice did not touch order status.


## Skill 121: A stacked PR whose base is `main` but whose branch holds pre-squash commits will conflict AND can revert main

PR #144 review (2026-10-15). #139 was squash-merged; PR #144's branch still carried #139's individual commits, so GitHub showed "dirty", and the net diff vs main listed deletions of work that main already had.
Rules:
1. Before reviewing a stacked PR whose parent was squash-merged, compare `git diff --stat origin/main <branch>` with the PR's own commits (`git diff <parent-tip>..<branch>`). Extra deletions = pre-squash history.
2. Never fix it by resolving conflicts toward the branch: that reverts main. Re-apply only the PR's own commits onto main (`git cherry-pick`), then join with `git merge -s ours --no-commit origin/main` + `git read-tree --reset -u <rebuilt tree>` so the PR gets main as an ancestor without a force-push.
3. Verify the result: `git diff --stat origin/main HEAD` must list only the PR's files, and the earlier CI run no longer proves the new tree.


## Skill 122: A server limit is only reachable through the senders that exist: derive the reachable range from the sender before writing a verification item, and pin the relation with both constants

PR #149 review (2026-10-18). The test plan asked Taher to complete an order of 166+ lines and expect the server's `operation-too-large`. No app order can do that: `CompletionPlan.build` stops at `MAX_OPS` 200 ops (about 66 lines) with a local message first, and the server's 166 is the ceiling for inventory-only operations.
Rules:
1. Before a plan item says "trigger limit X", read the SENDER's own cap and shape (ops per line, fixed extra ops) and compute the largest request it can build. If that is below X, the item is wrong: write the local refusal as the expected result instead, and keep the server message as a Node-only pin (Skill 119 rule 1: list the callee's error paths that survive the guard).
2. Pin the relation, not the two numbers: one test computes the sender's bound from the exported constants (`(MAX_OPS - 1) / 2` inventory ops) and asserts the server budget accepts it, plus the first shape beyond it is refused. Raising either constant then fails that test, not a person.
3. An unverified external ceiling (here Firestore's per-commit write count) has to appear in EVERY path it governs. The import chunk (450 docs) was on the dev checklist; an about-60-line order (about 181 ops) was not, and it is the same question.
4. "The public quotas page lists no write count limit" is evidence of a gap in the docs, not of no limit. Write it as "not documented", keep the conservative budget, and record the dev check as NOT YET RUN with the exact fallback (which constants move together).
5. A cap that counts a per-ROW cost (one op per stock batch) is not a cap on what the person sees (lines). Say in the refusal both the unit they know and the way out ("move some lines, or part of a line's quantity, to a second order"); a "move lines" hint is wrong for a one-line order. Test the one-line-many-rows shape, not only many lines.
6. A latent handler defect behind an unreachable path (3 identical re-sends, then `out of stock` for a "too large" rejection) goes in KNOWN-ISSUES with its trigger, not into untestable QML.


## Skill 123: Deleting a Cloud Function: the deployed copy survives, the test harness may require the deleted file, and the old docs are history

P1 S2b (2026-10-19), removing `runCutover` (export, `lib/cutoverLogic.js`, its tests). 740 -> 722 server tests (-10 pure-logic, -9 handler, +1 guard), 0 failures.
Rules:
1. Removing an `exports.x` from `functions/index.js` does not undeploy it. The next `firebase deploy --only functions` asks to delete it. Write that in the PR and README so the deploy prompt is not a surprise.
2. `testSupport/handlerHarness.js` did `require.resolve` on the lib file and stubbed it in `require.cache`; deleting the file first would have failed EVERY handler test, not only the deleted endpoint's. Delete the mock first, then the file, then run the whole suite.
3. Leave dated specs, plans and checkpoints alone (history). Update only present-tense docs (README, AGENTS.md) and say "deleted in <slice>" instead of rewriting.
4. Use `git grep -I` to find references: plain `grep -r` over the repo hit a binary file and returned nothing.
5. Pin the deletion with one test (`handlers.runCutover === undefined`, lib file absent) so a bad merge cannot bring back an irreversible wipe endpoint.
6. A "no reference left" claim in a test plan must be the pasted output of the grep on the final tree. The guard test and the "deleted in" comments are references too: write the expected hits, not "none". Also grep the harness for mock STATE fields of the deleted code (`xxxResult`/`xxxError`), not only its `require`s.


## Skill 124: Splitting a deletion slice: take the part with no test blast radius first, and pin a deleted client API with `typeof`

P1 S2a-1 (2026-10-21). S2a (delete `direct` mode + client `runCutover`) was split in two before any code: S2a-1 (dead `runCutover`, `cutoverUrl`, `cutoverFinished`, plus the `stock_movement` entity-map entry) and S2a-2 (`direct` mode, the `mode` property).
Rules:
1. Count the blast radius of removing a property before you pick the slice: `git grep -c "Gateway.mode" -- tests qml` found 79 uses in 22 files (18 `_prevMode` lines). Assigning a property that no longer exists on a singleton is a runtime error, so S2a-2 must touch every one of those files, and with no Qt in the sandbox CI is the only oracle. That is its own session.
2. A dead block with no caller and no test (here `runCutover`, 45 lines) is the cheap half: grep the helpers it uses (`_captureBeforeStatusIsLost` still has 5 other users, so it stays) and delete it first.
3. Pin a deleted client API with `compare(typeof Gateway.x, "undefined")`, one line per removed name. Reading an absent member of a QtObject singleton should give `undefined` for properties, functions and signals alike, so one pin style fits all three; this was NOT run locally (no Qt), CI confirms it.
4. A client-side entity map that is wider than the server's lets a caller enqueue a write the server can only reject. Narrow it to the server's list and test the four per-entity entry points (`recordMutation`, `recordEdit`, `recordMutations`, `recordDelta`) return `""` with the outbox empty. `recordOperation` carries entities inside its ops and is gated by the server only (`unsupported-entity` per op): say so in the test comment instead of writing "every entry point". The entity check runs before the mode check, but the test still sets `gateway` on purpose: a regression must land in the outbox (no token, no network), never in direct mode's `_writeDirect` (real Firestore).
5. `DataModel._resyncStoreByEntity` has no `stock_movement` key and never had one; only a comment named it. Keep the generic "unknown entity is ignored" tests, drop any test-side ignore list for an entity that left `Gateway._collections` (it is dead code), and fix the comment.
6. A "the test asserts every X" claim needs the count from the source: `_collections` has 7 entities and the test asserted 6 (`removed_staff` was never checked). Count with grep on both sides before writing the claim.
7. A deployed function deleted by hand in the console is gone for `firebase deploy` too: remove every "deploy will ask to delete it, answer yes" sentence and give a `curl` that must print `404`.

## Skill 125: Deleting a global test knob: count the blast radius over the WHOLE repo, and find who lived off the leak

P1 S2a-2 (2026-10-23). `Gateway.mode` was deleted; 89 uses in 32 files, not the 79 / 22 written into Skill 124 and the CHECKPOINT recipe.
Rules:
1. Count a symbol's uses with `git grep -c SYMBOL -- . ':!*.md'` on `main`, never with a hand-picked folder list. The old count looked in `tests` and `qml` and missed the 9 files under `test/e2e` (singular `test`).
2. A singleton knob forced in one test file's `init()` and never restored leaks into every later file: qmltestrunner is one process and runs files in name order. Here `tst_Gateway.init()` left `mode = "direct"`, and 21 files re-forced `"gateway"` to cope. After deleting the knob, list the files that run AFTER the forcing file, write through the changed code and never set it themselves: `ls tests/tst_*.qml | sort | awk '$0 > "tests/tst_Gateway.qml"'` plus a grep for the store write calls. Six matched, two really enqueue, so those two got `OutboxStore.clear()` in `cleanup()`.
3. A test whose only premise is the deleted branch is deleted, not rewritten (`..._requires_gateway_mode` x3, the direct chunking test). Keep one pin instead: `compare(typeof Gateway.mode, "undefined")`.
4. Test names that carry the knob (`..._in_gateway_mode_...`) rot into lies once it is gone: rename them in the same change and grep the docs for the old names.
5. The check that makes the remaining tests safe is the `!AuthStore.idToken` guard in `_send*` plus `init()` clearing the token and the on-disk session. Keep both; the file header says so.
   Every file that starts to enqueue (here `tst_StockBatchStore`, `tst_InventoryStore_upsertMany`) must do the same in its own `init()`: blank `AuthStore.idToken`, set `AuthStore.isAuthenticated = false`, clear `AuthStore._settings.sessionJson`. The default `functionUrl` is PRODUCTION, and `tst_AuthStore` documents that QtQuickTest does not guarantee file order, so rule 2's name-order audit is a heuristic, not the guard. The guard is each file cleaning up after itself (PR #155 sweep, 2026-10-24).
7. A fallback branch whose trigger the change removes (here `parentId === ""` meaning "direct mode, nothing to wait for") is dead code that does the wrong thing if it ever runs: delete it, do not keep it as a safety net. Also grep comments, not only code, for the old mode name (6 test files and `AGENTS.md` still said "gateway mode").
6. State the CI number you expect before pushing (here 2107 - 4 deleted + 1 pin = 2104), so a surprise is visible.

## Skill 126: Locking a Firestore collection for clients: name it in the wildcard's guard, audit writers by auth level, and re-point the pins

P1 S2c (2026-10-24). `inventory` became read-only to clients so a member token can no longer change stock without the gateway writing the ledger.
Rules:
1. Firestore grants a request if ANY matching rule allows it. A lone `match /inventory/{id} { allow write: if false }` denies nothing while the `match /{collection}/{docId}` fallback still allows. The lock is a name in a helper function that the fallback's write guard excludes (`!isGatewayWriteOnlyCollection(collection)`). This is the third time the file needed this (`isLedgerCollection`, `isServerOnlyCollection`, now this one): a new tier is a helper plus one `&&`, never just a block.
2. Do not reuse a helper whose name and comment are a claim someone reads as evidence. `isLedgerCollection` says "immutable, append-only" for an MCA auditor; inventory is mutable. A new named tier costs about 10 lines and keeps the file true, and locking `orders` later is a one-word change.
3. Before tightening, list every writer and classify it by how it authenticates, not by folder: Admin SDK and `Authorization: Bearer owner` skip the rules (Node e2e, `seed.js`, `createEmulatorDoc`), a member ID token does not (`FirebaseService.put/patch/putMany/remove/mintCounter*`, raw `XMLHttpRequest`). Only the second kind can break. The grep is evidence, not proof: say so in the design note and let the device checklist be the second check and the denied write on dev the third.
4. The existing pin that asserted the old open behaviour (R08: member writes inventory) is re-pointed, not deleted: keep the read half on `inventory` (proves the exclusion is not too broad) and move the write half to a collection that is still open (`orders`). Keep the test ID so the older test plan still resolves.
5. Prove a denied write did nothing: after the `assertFails` calls, read the document back with the rules off and `deepEqual` it, and check the would-be new document is absent. A rule that denies the client but lets the write through half-way is the failure that matters.
6. Cover the matrix, not one user: every role (`owner`, `admin`, `manager`, `staff`) must be denied (a loop of tests), plus non-member, anonymous, a sub-collection (denied by default) and a look-alike collection name (exact-name pin, documents the limit).
7. The sandbox cannot run the emulator. Recount the tests with a script and state the CI number before pushing (45 - 3 + 10 = 52 rules tests, 2971 in total).
8. Merging does not change dev: the lock starts at `firebase deploy --only firestore:rules`. Rollback is a one-line revert plus the same command; there is no data to migrate. Say both in the PR.

## Skill 127: Firestore rules: two `match` blocks on one path are OR-ed, so audit every explicit block against the wildcard, and prove a suspected hole with a probe PR

PR #156 sweep (2026-10-24). The repo's own comments already say "Firestore grants a request if ANY matching rule allows it". The same rule applied to `members` was missed: `match /members/{uid}` and the fallback `match /{collection}/{docId}` both match `tenants/T/members/U`, and the fallback allowed any member to write it. A staff token could promote itself to owner. It sat in the file with zero tests.
Rules:
1. For every explicit `match` inside the tenant block, ask: does the fallback also match this path, and does it allow what the explicit block denies? If yes, the explicit block is decoration. Exclude the name in the fallback's guard (same trick as Skill 126), or replace the fallback with an allow-list.
2. A rules file with no test for a block has no proof that block works. List the explicit blocks, then list the tests per block. Zero tests = finding.
3. Do not report a rules hole from reading alone when CI can prove it. Push a probe branch off the PR with tests that assert the SECURE behaviour plus one control that must pass, open a draft PR against the PR's branch, read the result, close it. Red = proven. Control red = the probe is wrong. Keep the probe branch: its red tests are the first tests of the fix.
4. CI check-run annotations do NOT name failed tests and job logs are blocked from the sandbox. The `ci-status-comment` on the PR does list each failed test name. Poll that comment, it appears after the slowest job.
5. `isMember` is `exists()` only. The gateway (`deriveContext`) also requires `status` to be exactly `active`; a missing `status` is refused (S2f-1 D2, resolved strict 2026-10-25, no legacy data). Two gates for one question will drift: when fixing rules, mirror the gateway so the same member docs pass in both.
6. A server-side role gate is only a trust boundary if the same data cannot be written directly. `staff` delete, `removed_staff` create and product delete are gated owner/admin in `functions/index.js`; until the collection is locked in rules (and `members` is safe) any member can skip the gate.

## Skill 128: Authorization must come from the one record the user cannot write: gateway trusts the member doc, never `users/{uid}`

S2f-1 (2026-10-24). `deriveContext` (the gateway's identity step for 10 endpoints) read tenant and role from `users/{uid}`, which the rules let every user write field by field, and kept that role when the member doc was missing. Any signed-in account could claim `{tenantId: <victim>, role: "owner"}`; a removed member whose users doc survived kept full access (the client cannot delete another user's users doc). Found while designing the F2 fix, not from a report.
Rules:
1. For every authorization decision, ask: which document does it read, and who can write that document? If the user can write it, it is a claim, not a fact. Tenant, role and status come from the member doc, which only owner/admin (rules) or the Admin SDK can write.
2. The same question is decided in up to three places (rules, gateway, client). Audit all of them when fixing one; a fix in the rules alone left the gateway open (Skill 127 rule 5 predicted the drift, this is the proof).
3. A "legacy fallback" in an auth path is an attack surface. With no production data (design decision D10) delete it instead of keeping it for compatibility.
4. Fail closed on every missing piece: no member doc, a role outside the allowed set, any status but `active` (a missing status included), unsafe tenant id. No tolerance is kept (D2 resolved strict, 2026-10-25; every member doc is created with a status). Allow-list the role once, at the identity step (rule 10), not in each privileged check.
5. Test a shared choke point once per caller: a table (handler x scenario) in one file plus a guard test that counts the call sites in the source (`await deriveContext(` count equals the table size), so a new endpoint cannot skip it. A control row per handler (a real owner is not refused) keeps the table from passing because every body is invalid.
6. The harness hid the hole: `seedHappyPathAuth` always created a member doc, so no test ever reached the fallback. Seeds that only build the legitimate shape prove nothing about the illegitimate one. Add the bad shapes (users doc only, member of another tenant, suspended, role empty) to the seed vocabulary.
7. Prove it red first (handler probe in `/tmp`, then the committed test against the old code: 56 of 113 fail), then run mutants of the fix (drop the role allow-list, the status gate, the safe-segment check, the logging, cap the logged tenant id): all caught. One mutant (fall back to `users.role`) survives and is equivalent: once the allow-list has passed, `member.role` is always set. A surviving mutant means a redundant line or a test gap; decide which and delete the line.
8. A real-Firestore e2e for the same rule mutates the SEEDED member doc and restores it in a `finally`; later suites share the identity.
9. Do not "fix" it by locking `users/{uid}` fields: onboarding and leave-workspace write them from the client on purpose. The server not trusting them is the boundary.
10. Allow-list the role at the identity step. Comparing a role to `"owner"` only refuses an unknown role on the endpoints that compare; endpoints with no role check let `""`, `"viewer"`, `"Owner"`, a number or an object in at staff level (sweep of PR #159, probe P1: 6 of 10 endpoints). Keep the set equal to the rules' `roleIsValid`, and test every endpoint class (gated and ungated), not one example. A claim in a PR ("empty role = no privilege") needs that table.
11. Log every refusal once with a reason code (`no-user-doc`, `no-tenant`, `unsafe-tenant`, `no-member`, `not-active`, `invalid-role`) and cap the self-writable tenant id in the log line (64 chars). The HTTP answer stays one code until the client can word each cause (S2f-3). A silent refusal hides exactly the attack the gate exists for.
12. Read only what the endpoint uses. The tenant display name was read on every request and used by `provisionMember` alone; it moved there, and a test records the document reads to keep it there.

## Skill 129: Access-control collections: name them in the wildcard's guard, make "member" mean active member, and write the missing tests before touching the rules

S2f-2 (2026-10-24). `members` had an explicit, careful block and a wildcard that also matched it; Firestore ORs matching rules, so the careful block protected nothing (F1). `isMember` was `exists()` only, so suspending a member changed nothing in Firestore (F2). No test existed for `users`, `tenants` or `members`.
Rules:
1. Any collection with its own `match` block that decides access (members) is excluded from the wildcard write guard by name (`isAccessControlCollection`). Next step is an allow-list (S2f-5) so this list cannot be forgotten.
2. `isMember` means ACTIVE member everywhere; `isOwner` and `isAdmin` build on it, so a suspended admin loses admin powers. Only `status == 'active'` passes (no legacy tolerance when there is no legacy data); the gateway applies the same test.
3. Put the self-read check first in an `||` (`own doc || isMember`): when the member doc lacks a status, `isMember` errors, and a true left operand does not depend on how an error operand behaves.
4. Mirror the role-assignment policy in the rules (`canAssignRole`), or the rules are the loosest of the three enforcers (rules, gateway, client). Writing the test matrix is what exposed it (F9).
5. Pin on purpose what you cannot fix: `users/{uid}` stays self-writable (onboarding, leave), with a test that says so and points at the server-side rule that makes it safe.
6. A rules test file for a block with zero tests starts from the probe tests of the review, then the role x status x operation matrix, then one monkey test.
7. Mirror the role allow-list in `isMember` too, not only in the gateway: `roleIsValid(myRole(tenantId))`. A rule that says "member" for a doc the gateway refuses (`viewer`, empty, `Owner`, a number, missing) is the drift Skill 128 rule 10 warns about. A helper whose last caller you just deleted (here `roleIsValid`) is the signal that a check went missing.
8. Identity fields are immutable on update, and so is any field another rule reads as a key: member `uid` (create pinned it, update did not) and tenant `ownerId` (the bootstrap rule trusts it, so a rewrite mints a second owner past `canAssignRole`). List every field some rule reads with `get()`, then ask who can write it.
9. An unresolved policy question gets a test labelled `PIN <decision id>` that records today's behaviour, so changing it is a deliberate edit (admin vs peer admin was pinned, then decided as a hierarchy, D-1 b: the pin became a matrix).
10. One policy, three enforcers, one table: when the rules, the gateway and the client helper (`MemberPolicy.js`) decide the same question, put the SAME actor x target table in the rules test and in the QML helper test, and name each enforcer in the comment of the other two. Judge hierarchy by the target's CURRENT role (`resource.data.role`), not only by the role being written, or an admin can still demote or remove a peer.
11. Count from CI, never from remembered baselines: the first plan said 3087 (stale Functions 811 and E2E 89); CI said 3118.

## Skill 130: Make the wildcard's write guard an allow-list; a blacklist of locked names fails open every time a name is forgotten

S2f-4 + S2f-5 (2026-10-24). The wildcard `match /{collection}/{docId}` carried a growing `!isX(collection)` chain. Firestore grants a request if ANY matching rule allows it, so each explicit block next to the wildcard was a latent hole: S2c needed the inventory name added, F1 was `members`, and `orders`, `staff`, `suppliers`, `removed_staff` stayed writable, bypassing the gateway's role gates and audit rows.
Rules:
1. Write access on the wildcard is `isMember && isClientWritableCollection(name)`, an allow-list of the few collections the client writes (`activity_log`, `config`, `counters`, `_migrations`). Anything else, including names nobody has invented, is denied. Reads stay generic (active member, except server-only names).
2. Build the list from an audit, not memory: grep every `FirebaseService.put/patch/putMany/remove/mintCounter*` and every store that writes, and check the e2e suites. Record the audit in the test plan; the first device pass with logcat open on `PERMISSION_DENIED` is the proof, and a missed writer fails loudly (dev only).
3. Adding a name to the allow-list is a security decision: a test and a design-doc line.
4. Pins that documented the old behaviour ("look-alike names are still working collections", "orders are writable") flip to deny in the same PR; delete tests whose premise is gone instead of weakening them.
5. In a test loop, do not name the loop variable `collection` when the body needs the firestore `collection()` function.
6. The remaining client-writable name that is a security smell is `counters` (a member can burn ids). Locking it needs server-side id minting (S2f-6).

---

## Skill 131: Rebase a stacked PR with --onto the parent's new tip, and recount tests from CI, never from the plan

PR #161 review (2026-10-25). PR #160 (parent) had been rebased onto main after #159 was squash-merged; PR #161 still sat on the old #160 commit.
Rules:
1. Plain `git rebase main` on the child replays the squash-merged ancestors and the old parent commit: duplicate conflicts. Use `git rebase --onto <parent-new-tip> <old-parent-last-commit>` so only the child's own commits replay, and the stack stays aligned for when the parent merges.
2. Push with `--force-with-lease=<branch>:<old-sha>`, token via `http.extraheader`, never in the remote URL. Keep a local backup branch before rebasing.
3. Conflicts in count docs: take the upstream side, then replace every number with the CI-observed one (the PR's "CI test summary" comment). Predicted totals drift by whatever main gained.
4. Count Rules tests exactly: stub `node:test` in a script, `require` the file, count `test()` registrations (loops expand correctly; a grep does not), and add `storage.rules.test.js` (CI's Rules number includes it).
5. A constant used inside a test body but declared lower in the file works only because `node:test` starts tests asynchronously; hoist it.
6. Fix a parent PR's docs on the parent, not in the child.
7. A conflict-free merge is textual, not semantic. After a rebase, grep the tests the parent ADDED for the behaviour your PR flips (here #164's "R1 control" wrote `orders`, which #161 denies: auto-merged clean, would have gone red), and grep your own docs for claims the parent already fixed (here "`ownerId` is mutable", fixed by #164 R3). Rerun this check on every rebase, not only the first.
8. A linear `git rebase` drops merge commits, and with them each merge's hand resolution (PR #171: `d4ee94e` had renumbered a skill and kept our `CHECKPOINT.md`). Before you rebase a branch that already merged main, list `git log --merges <base>..HEAD` and `git show --stat` each one: that is the work that will vanish. If there are several such merges, merging main is the cheaper, safer update.
9. `-X theirs` lets a rebase finish unattended, but in append-only docs (`SKILLS.md`, `SKILLS-INDEX.md`) it deletes the other side: both sides appended at the end of the file, "theirs" keeps only yours, and main's skill disappears without a conflict marker. Rebuild those files from `origin/main` plus your own block; never accept the automatic result.
10. Prove a rebase, do not read it. Keep a backup branch of the old tip, compute the ideal tree with `git merge-tree --write-tree <old-tip> origin/main`, then check: no conflict markers; `git diff origin/main <new>` removes no line from files main touched; every file only you changed is byte-identical (`git rev-parse <tree>:<file>`) to the old tip; the tree diff against the ideal tree is only the files you reconciled on purpose.
11. Two open PRs that both append "Skill N" collide on the second rebase. When main already holds N, renumber yours (headings, index lines, in-body refs, AGENTS, README, KNOWN-ISSUES) and match the token per file: some `Skill 14x` hits belong to main's skills (AGENTS had one for Skill 140). Say the shift in the CHECKPOINT, because older steps keep the old numbers.

## Skill 133: Before designing on a shared server file, list the open PRs that edit it

Restock-atomic design session (2026-10-16). The design needed `functions/lib/operationLogic.js`. `git branch -r` showed `feature/2026-10-16-p1-s1a-server-movements` (PR #146), created the same day; `git diff --stat origin/main...<branch>` showed it rewrites that file and adds `DEFAULT_KIND_BY_OPTYPE = { completeOrder: "sale" }`. A new `restock` opType would have defaulted to kind `adjustment` and conflicted textually.
Rules:
1. At the start of any design that touches a shared module, run `git branch -r --sort=-committerdate | head -15` and `git diff --stat origin/main...<branch>` for each recent branch; read the diff of any that touch the same file.
2. Write the dependency into the spec's risks and the checkpoint ("build after #N merges"), not only into chat.
3. Prefer a client-side parameter (explicit `movements: [{kind:"receipt"}]`) over a second edit to the shared server default, so the two PRs do not touch the same lines.


## Skill 134: Never record an option as "rejected" unless the person rejected it, and quote their words

Restock design v1 (2026-10-16) wrote "the rejected option C" for server-side id minting, and priced it with an unchecked claim (two writers racing on one counter). Taher had only rejected "retry deltas on 403"; his stated direction was the opposite (everything in one atomic operation). The error reached a pushed spec and a push-back he then had to correct.
Rules:
1. In a decision table, mark an option "rejected" only with the person's own sentence and date. Otherwise write "not chosen yet" and ask.
2. A trade-off against an option must be checked in code before it is written. Here `mintCounterValue` already uses an `updateTime` precondition, so a server transaction on the same doc serialises safely.
3. When the person's direction is a principle ("everything atomic, one transaction id"), design for the principle and name its limits (import chunking), instead of narrowing it to the first convenient case.

---

## Skill 132: An Admin-SDK endpoint skips the rules, so it must not edit what the rules protect; make it add-only and let the existing doc decide

S2f-7 (2026-10-26). `provisionMember` merged into any existing member doc, so an admin could demote the owner or a peer admin, un-suspend a member and overwrite `joinedAt` / `invitedBy`, while `firestore.rules` and the client both forbid exactly that. The Admin SDK does not run the rules.
Rules:
1. List every function that writes with the Admin SDK and, for each, ask: which rule would have refused this write if it came from a client? If the answer is "one that protects the doc I am merging into", the function needs the same guard, or must not touch existing docs at all. Prefer the second: one definition of the policy (the rules), not a copy in the function.
2. Make creation endpoints ADD-ONLY. Read the target doc inside the transaction first, decide with a pure function (`functions/lib/memberProvisionLogic.js`), and write only on `create`. Reading inside the transaction is what stops two concurrent calls from both creating.
3. Keep the exact repeat idempotent: same role, member already active = 200 with no write. A caller that sends the same call twice (double tap, manual retry; this endpoint has NO automatic client retry, see Skill 135) must not see a failure for a success, and the repeat must not overwrite `joinedAt` / `invitedBy`.
4. One public code (`member-exists`, 409); the reason goes to the log with actor, target and a capped tenant id. Run the caller's own gates (token, tenant, caller role, `canAssignRole`) BEFORE looking at the target, so a 409 versus 403 cannot be used to probe who is a member.
5. Normalise inputs before comparing (an unknown role string becomes `staff`); compare the normalised value, or an unknown role bypasses the "same role" check.
6. Pin the structure, not only the behaviour: a test that `index.js` has exactly one writer of member docs and that it sits after the decision. A second `set` on the member doc added later would silently skip the guard.
7. Test with an independent oracle: a 2 x 13 x 3 matrix written from the policy sentence, not from the function's branches, plus a seeded monkey whose invariant is "an existing doc never changes". An equivalent mutant (dropping the `owner` check only changes the log reason, because the endpoint can never request `owner`) is named in the test plan rather than hidden.
8. A dormant feature is the cheapest time to fix it: `Gateway.provisioningAvailable` is still `false`, so this closed the hole before any client could reach it.

## Skill 135: Check that the reason for a behaviour is true on the real caller path, and ask what every caller does with the id you return

PR #165 sweep (2026-10-26). S2f-7 kept an "exact repeat answers 200" rule because "the client retries after a lost response (the outbox resends)". `Gateway.provisionMember` is one plain XHR: no outbox, no retry. The rule is still right (double tap, manual retry), but the written reason was false, and Skill 132 rule 3 repeated it (rule 3 corrected in place).
Rules:
1. Before a design or skill pins behaviour to "the client does X", open the client function and read it. Outbox, retry and coalescing exist for `recordMutation` and `recordDelta`, not for every endpoint.
2. When an add-only or idempotent endpoint returns an id (`uid`), grep every caller that acts on it. Here `provisionStaffCredentials` stamps `appUid` on success only, and `cleanupStaffAuthDocs(appUid)` later deletes the member doc: a 409 leaves an unlinked roster entry, and a repeat 200 can link two entries to one login. A server fix changes what the client holds; check both ends.
3. A new TestCase file adds `initTestCase` and `cleanupTestCase` to the CI count: +N test functions is +N+2 in the QML job (seen: `tst_MemberPolicy` 6 -> +8, `tst_ProvisionErrorMessage` 4 -> +6). Write "+N functions (CI +N+2)" in plans; read the real total from the CI comment.
4. A user-facing message must promise only what the reader can do. "Change their role" is false for an admin facing the owner or a peer admin (D-1); say "review".
5. A test whose list of cases is a hand-kept copy of a `switch` cannot discover a new case; say so in its comment instead of claiming it will.

## Skill 140: When the server derives a row from what it applied, the client must not describe a quantity it cannot predict; refuse bad calls before they are queued

P1 S2d-1 (2026-10-28). Typed stock-movement kinds on client deltas. Two traps found while reading the contract, both silent data loss rather than wrong labels.
Rules:
1. The server requires `sum(movements.qty) == applied delta`. With a clamp the applied delta is only known server-side, so an explicit row next to a clamp is a terminal 409 and a fire-and-forget deduction (`completeImportedOrder`) is lost. Leave clamped calls derived; type them with a server-side hint (S2d-2), never a guessed client qty.
2. A queued write rejected terminally is parked or dropped. So validate a new payload field on the client BEFORE queueing (`StockMovements.validate`) and answer `bad-request` locally. A client bug then fails loudly with nothing half-done instead of losing a stock change.
3. Coalescing must preserve the server's invariant, not only the sum. Explicit joins explicit (concatenate), explicit never mixes with derived, no clamp, cap 50; otherwise queue a second item. Do not synthesise a ledger row for the derived side: it invents an event nobody caused.
4. Guard before side effects: `restock` fires the batch write in parallel with the delta, so a delta refused later would leave a batch without stock. Check qty first.
5. Mirror server constants in a pure helper and pin them with a Node test that loads the QML `.pragma library` file (strip the pragma, run in `vm`) against the server module, plus a seeded monkey comparing accept/reject. Drift then fails in the sandbox, not on a device.
6. Mutation-test a new pure helper (sed one-liners: flip `>` to `>=`, drop a guard) before trusting 100% coverage. 16 of 16 caught here; the sweep's floors rule caught 7 of 8 first time, the survivor (same key count, key absent on one side, both values undefined) needed one more assertion.
7. A reopen or rollback of a `sale` is a `sales_return`, so supplies net to zero in the register; `adjustment` would leave an unexplained positive row. CA to confirm.
8. A coalesced outbox item keeps ONE requestId, ONE floor map and ONE movements list. Never merge into an item that was already sent (`attempts > 0`: the reply may have been lost after the server applied it, the retry replays the OLD answer and drops what you merged) or parked (it is rejected and takes the new change with it). Never give a merged item a fresh requestId: if the first send was applied, the old delta is applied twice. Queue a separate item instead. Explicit items also need EQUAL floors, or a later restock drops a sale's floor or is rejected with it.
9. A label may degrade, the data change may not. When a describing field (movement kind) fails validation, fall back to the server-derived default and keep the stock change; refuse outright only where the caller can see the failure (restock quantity). A fire-and-forget credit refused for a bad label is a silently lost return.
10. A refusal that retrying cannot fix must say why (callback's third argument), never "try again".
## Skill 136: Warn before sign-out throws queued work away: one chokepoint, a pure summary, Stay as the easy choice

S0 (2026-10-26, design `specs/2026-10-26-signout-guard-design.md`). `Main.qml onSignedOut` calls `Gateway.clear()` and `PhotoQueue.clear()`: every queued edit, stock delta, order completion, parked write and photo upload is dropped, and the old "Sign out?" confirm never said so. Taher device-tests on a new tenant per PR, so he signs out right after provoking stuck writes.
Rules:
1. A confirm must name what the action destroys. List what `onSignedOut` clears (`grep -n "clear()" qml/Main.qml`) and check each durable queue is either shown to the person or kept for its own tenant. The pending batch-id mint queue was in neither group (its own PR, branch `fix/2026-10-26-pending-mints-tenant-scope`; cited by title, not number, because Skill 133 on `main` is a different skill).
2. One chokepoint, not per-button dialogs: `app.askLeave(opts)` in `Main.qml` serves Sign out, Leave workspace and the tenant-setup Sign out. It shows `SignOutSheet` when anything is queued, else today's plain confirm (or none, when `title` is empty). Put the warning BEFORE any network work (`leaveCurrentTenant` writes before it signs out), never inside `AuthService.signOut()` (no UI there).
3. Stay is the easy path: primary button, and Back / tap outside / X all mean Stay. The destructive button is secondary, red text, and says "discard", not "anyway". `BottomSheet.secondaryColor` exists for this; its default is unchanged.
4. Every decision lives in a pure helper (`SignOutGuard.build`), the sheet only draws it. Sheets and `Main.qml` cannot run under `qmltestrunner` (Felgo), so a decision left in the view is a decision with no test. Inject the stores' answers (`inFlight`, `productName`) instead of importing the singletons.
5. Row state needs words, not only colour: Waiting / Sending / Needs attention (WCAG). `attention` = parked OR stuck, because a stuck write that is still retrying is "not syncing" in the stuck-writes sheet too.
6. Make the sheet live. Bind it to `OutboxStore.revision`, `OutboxStore.inFlightCount`, `PhotoQueue.revision`; if the queue drains while it is open, say "Everything has synced" and turn the button into the plain action.
7. Be honest in the text: "Sending" means a request is in flight, not that it failed, so the sheet says the change may or may not have been saved. Warn-and-allow is a seatbelt, not a fix: the real fix is to persist the outbox per `uid + tenant` and replay it only for that account (not built, see the design).
8. No Qt in the sandbox? Run the pure-JS bodies of the QML test under a small Node shim (strip `.pragma`, turn `.import` into scoped modules, map `compare` to `deepStrictEqual`), first proving the shim on an existing test (`tst_DescribeItem`: 43/43), then mutation-test the helper by hand (16 mutants, all killed). It is not CI, but it catches logic errors before the CI round.

## Skill 137: A device-local durable queue must carry the tenant it was queued under, and only that tenant may see, hide for, start or apply a result for it; wait for the tenant's ledger to load before minting; quarantine, never destroy, what you cannot replay

Pending batch-id mints (2026-10-26, design `specs/2026-10-26-pending-mints-tenant-scope-design.md`). `StockBatchStore._pendingMints` is `Settings`-backed, survives sign-out (the owed batch is real), and was tenant-blind: a retry after another account signed in minted THAT tenant's counter and wrote a batch for the old tenant's product id, and `hasPendingMint` hid the other tenant's product with the same id. Found by listing what `Main.qml onSignedOut` does NOT clear while writing the sign-out guard.
Rules:
1. For every durable client-side queue ask three questions: what clears it on sign-out, what tenant does an item belong to, what happens when the signed-in tenant is not that one. `OutboxStore` and `PhotoQueue` answer "clear everything"; this queue kept items on purpose and then forgot the second question.
2. Tag at the moment the work is requested, not when it is retried: `addBatch` captures `AuthStore.tenantId` BEFORE the mint (the tenant the mint is made under) and queues with it. No tenant, no queue (an item that belongs to no one can never be replayed).
3. Three gates, all through one pure helper (`PendingMints.js`): who may SEE an item (`has`), who may START it (`due`), and whether a RESULT may be applied (`sameTenant`, re-checked in the callback because the person can switch account while a request hangs). A result that answers under another tenant is dropped and the item stays queued.
4. Product, order and supplier ids repeat across tenants (`P-001`). Never key anything durable on an id without the tenant.
5. Replaying under whoever is signed in is the bug, so a persisted item with no tenant (an older build) is never adopted. But an owed FIFO batch is real money: QUARANTINE what the loader refuses (`rejectedJson`, newest 50, never replayed) instead of destroying it, and keep the raw text of a damaged file before the next save overwrites it. (First version of this fix dropped them; the PR #168 sweep changed that.)
6. Put the rules in a pure helper the store calls directly; the tests then run the shipped code instead of a hand-written mirror (Skill 39 / `tst_PendingMintAndTopUpSafety` are mirrors and can drift). Drive the helper in a tiny controller inside the test to replay the real sequence (queue under A, sign in as B, back to A), and add a seeded monkey whose invariant needs the guard to hold (a driver that labels writes by the item's own tenant proves nothing: record the tenant signed in AT THE WRITE).
7. Do NOT hook `AuthService.tenantContextReady` to retry: the store connects before `Main.qml`'s resync handler, so the retry ran against an EMPTY `batches` and `nextBatchId` seeded its counter from nothing (a reissued id; the server rejects the duplicate create and the owed batch is lost). Retry from the ledger load's completion instead, gated by `sameTenant(_loadedTenant, AuthStore.tenantId)`; `_loadedTenant` is reset by `clear()` and `_resetAndFetch()`. A retry that finds the ledger not loaded starts the load and returns; a failed load is retried on the next reconnect.
9. The tenant guard must cover the SUCCESS path too, not only the retry: a mint can retry for seconds, so `addBatch` compares the captured tenant with the signed-in one when the mint answers and, if they differ, drops the id and queues the batch for the tenant that asked. (Compare with `!==`, not `sameTenant`: headless store tests run with tenant `""` at both ends and must keep writing.)
10. Build the queue item through one pure validator (`PendingMints.make`): the no-tenant / bad-qty guard then has a real test, and a caller passing `"3"` is coerced instead of queued and later thrown away by `normalize`.
11. A mirror test that predates a rule must say so (drift note in `tst_PendingMintAndTopUpSafety.qml`). Mutation-test the pure helper (31 hand mutants, 31 killed) and make driver records independent of the function under test (`ledgerReady` is computed from raw fields, not from `sameTenant`).
8. A fake id in a test driver (`"m" + list.length`) collides after removals and `without(id)` then deletes two items: use a counter. The first run of the monkey caught it; the helper was fine.

## Skill 138: A guard only guards if every path goes through it: pin the caller list with a source test, and mutate the test itself

PR #167 review (2026-10-27). The sign-out guard is one chokepoint (`Main.qml askLeave`), but nothing stopped the next feature from calling `AuthService.signOut()` directly, and `Main.qml` / `SignOutSheet` cannot run under `qmltestrunner` (Felgo), so no test would notice. `.github/scripts/__tests__/signOutGuardWiring.test.js` reads the source instead (precedent: `ordersPageApproveWiring.test.js`).
Rules:
1. Pin the list of call sites of the dangerous function (file list, comments stripped). A new caller then fails CI with a clear "route it through the chokepoint, or update this test and the design" instead of silently skipping the warning.
2. Strip comments before matching, and mutate every rule: remove its text, expect it reported, and assert the mutant text exists so no mutant is vacuous. The first draft of "onSignedOut still clears PhotoQueue" passed after the real call was deleted, because a comment in the same body said `PhotoQueue.clear()`; only the mutant showed it.
3. Pin every store member a view reads (`revision`, `inFlightCount`, a lookup). A missing singleton member reads as `undefined` at runtime, not as a load error, so a renamed `OutboxStore.revision` leaves the sheet silently stale.
4. Cite a skill that lives on an unmerged branch by title, not number. #167 cited "Skill 133" for the pending-mint work; on its own branch that is Skill 137, and 133 on `main` is a different skill. Numbers dangle after the next rebase.
5. Check each consequence line of a warning against what the action really does. "Data stored on this device is also cleared" is only true for user-visible data while the pending batch-id mint queue survives sign-out; keep the claim honest and say which queue is kept.
6. When a fix for the same risk sits on another branch, write the merge order into the test plan. The on-device "nothing from the old session replays" row fails for an offline restock until the pending-mint tenant-scope PR is merged.

## Skill 139: Two buttons sharing a row: a button that reports no label width loses to one that does; give the one that must stay readable a measured floor, and test the math apart from the layout

PR #167 device test (2026-10-28): "Stay signed in" showed as "S...". Root cause: `PrimaryButton` anchors its `Text`, so it reports no implicit label width (only its 32 dp padding); `GhostButton` reports its full label. A `RowLayout` with two `fillWidth` buttons starts from those implicit widths and shares the spare room equally, so the long "Sign out and discard" next to it left the primary about 87 dp on a 360 dp phone. Short secondaries ("Cancel") hid the fault for every other sheet.
Rules:
1. When a layout gives a control a bad share, read what each sibling REPORTS (`implicitWidth`, `Layout.preferredWidth`) before touching sizes; the cause is usually a missing implicit size, not the wrong ratio. Setting a fixed percentage would only move the problem to the next long label or a larger font.
2. Fix it where the layout is shared (the `BottomSheet` footer: 15 two-button sheets, one place) and say so; list the other sheets in the device plan as a spot check, because their footers change too. Weigh the source fix (`PrimaryButton` implicit width) honestly: it touches every screen, so it cannot be device-checked in one PR.
3. Measure, do not guess: `TextMetrics` with the SAME font as the drawn text, then `Layout.minimumWidth` and `Layout.preferredWidth` set to the same floor so the sibling shrinks first. Pin the font match with a source test (the metrics block and the button's own `Text` must carry the same size and bold), otherwise a later font tweak silently breaks the floor.
4. Cap the floor (65% of the row): a huge font or a long translation must not push the sibling, or the control itself, off the sheet. Past the cap the label ellipsizes as before: degrade, never overflow.
5. Put the arithmetic in a pure `.pragma library` helper (`SheetFooter.js`) so it runs under `qmltestrunner` and a Node shim; treat every non-number, `NaN`, `Infinity`, negative and a row that has no width yet (first layout pass) as 0. Mutate the helper (25 mutants, the one survivor was equivalent: `v >= 0` for a value that maps to 0 anyway; `scripts/probes/qtest-shim.cjs` and `scripts/probes/sheet-footer-mutants.cjs` reproduce it, because a number nobody can re-run is only a claim) and keep a seeded monkey with invariants (finite, never negative, never above the cap, monotonic).
6. Name the limit instead of hiding it, and do not state estimates as measurements (glyph widths were guessed here; the review caught a threshold that contradicted the doc's own numbers): the sibling now ellipsizes first on narrow phones. For a destructive label that is a real cost, so it is written down as an open decision with the stacked-buttons alternative (KNOWN-ISSUES, plan Q-FW-1), not silently shipped.
7. Do not call a layout fix verified from the sandbox: `BottomSheet` cannot run under `qmltestrunner`, so the claim is "math tested, wiring pinned, device steps written", and CI plus a device are the only proof of the pixels.

## Skill 141: Deploy from CI: gate it, diff against the last DEPLOYED commit, fail loud on deletes, and pin the gate with mutated source tests

Firebase deploy on merge (2026-10-28, `ci/2026-10-28-deploy-on-merge`). Taher asked for `deploy --only functions` and `firestore:rules` on every merge. The YAML is short; the risk is what a merge now means.
Rules:
1. Read what an environment actually is before automating its deploy. Here dev, test and prd are Firestore *databases* in ONE Firebase project, and Functions are shared, so a "deploy on merge" is a deploy to everything. Ask the user (one question each) whether a separate project exists and how much of a gate they want; do not assume. Old docs disagreed ("dev project only" vs `--project inventorymanager-48392`).
2. A merge is not a device test. Default to one-tap approval (GitHub Environment with a required reviewer, main-only deployment branch) over zero-touch, and say that approving blindly equals auto-deploy. Re-check the gate if the repo is ever made private on a free plan: environment reviewers may not be available there, and the job would then run unattended.
3. Path-filter against the last deployed commit (a git tag moved after a successful deploy), not against the push being built. Concurrency keeps one pending run, so a push-only diff silently loses the functions change of a superseded run. No tag or a git error must fail open to "deploy needed".
4. Never pass `--force` in CI. A function removed from `index.js` should fail the deploy, not delete it from the shared project (Skill 123: the deployed copy survives anyway, so delete by hand). Keep `--non-interactive`, pin the CLI version, and `npm ci` first because the CLI loads `index.js` locally to discover triggers.
5. Use keyless auth (Workload Identity Federation) and pin the provider's attribute condition to the IMMUTABLE repo/owner ids, the Environment's `sub` (`repo:OWNER/REPO:environment:NAME`) and `ref == main`. A condition on the repository name alone lets ANY branch workflow mint a token and deploy around the approval; the Environment gate only protects jobs that use it. A JSON key in a repo secret is a standing prod-write credential.
6. Never cancel a deploy mid-flight (`cancel-in-progress: false`, one concurrency group). Half-deployed state (functions new, rules old) is possible and there is no auto-rollback; the tag moves only after success so a re-run converges. Rollback is a revert PR.
7. The workflow cannot run in the sandbox, so pin its safety properties with a source test (`deployWorkflowWiring.test.js`): strip comments, slice each job, one rule per property, and mutate every rule (the mutant text must change the file or the mutant is vacuous). A comment that says `--force` must not trip or satisfy a rule.
8. Be honest about what is unverified: IAM roles, the exact `--non-interactive` delete behavior, WIF case sensitivity. Put them in the test plan as first-run checks (N3, N4), not in the "done" claim.
9. A workflow that names a missing Environment AUTO-CREATES it with NO reviewers and the job runs unapproved. Check the Environment exists with a reviewer before merging, order the setup so the cloud login is created LAST (the arming switch), and make the deploy job verify the required-reviewers rule itself as its first step (fail closed, before any third-party code). This also closes "repo went private on a free plan".
10. Out-of-order approvals deploy old code over new. Guard in the job (`git merge-base --is-ancestor` against the last-deployed tag; strictly older = refuse, equal = allow a re-deploy) and move the tag forward only.
11. Least privilege per job: the job that runs `npm ci`/`npx` next to cloud credentials is `contents: read` with `persist-credentials: false`; a separate job with no third-party code and no cloud login moves the tag. Grant `iam.serviceAccountUser` on the runtime SA only, never project-wide (privilege escalation). `npm ci --ignore-scripts` there (check first which deps have install scripts). Pin third-party actions that hold credentials to a commit SHA; set `timeout-minutes` so a hung deploy cannot hold a non-cancelling lock for 6 hours.
12. Test shell logic by EXECUTING it, not by regexing the YAML: move the inline `run:` logic into `.github/scripts/*.sh`, then run it in throwaway git repos (hermetic: `GIT_CONFIG_GLOBAL=/dev/null`, local bare origin). That found two real bugs the text tests could not: `git diff --name-only` hides the old path of a rename (`--no-renames`) and quotes non-ASCII paths (`-z`). Make each test non-vacuous by asserting the hazard exists first, and mutate the scripts (a mutant that survives is either a missing test or an equivalent layer: kill it with a combined mutation).
13. The worst workflow mutation is not "remove a check", it is `always() &&` in the deploy `if`: add a rule that no deploy-chain `if` contains a status-check function. Review sweeps of CI/infra PRs must check the live repo state through the API (does the Environment exist? branch protection? tag?) because the PR description describes intent, not state.

## Skill 142: Authority is the record the server trusts, not the pointer the user can write: verify the member doc before applying role or tenant, and tell "gone" from "could not read"

S2f-3 (2026-10-28). The gateway and the rules had trusted the member doc since S2f-1/S2f-2, but the client still took its role from `users/{uid}`, a doc the user writes, and skipped the member doc whenever that role existed. A suspended or removed member got the full app, every request was refused, and the screen showed empty lists. A role-less path defaulted to `staff`, and two onboarding sites defaulted to `owner`.
Rules:
1. Mirror the server's authority on the client: read the record the server decides from (the own member doc, which the rules allow even when suspended) BEFORE applying tenant or role, and never default a role. A pointer doc is for navigation only.
2. Keep the status code. A single `callback(ok, data)` made "the document does not exist" (404: removed) and "I could not read it" (network, 5xx, 403) look identical; a screen that tells the user "you were removed" on a network blip is a false accusation. Pass the HTTP status through and classify: gone / not active / bad role / unreadable.
3. Fail closed on the record, fail open on the wire: any status other than exactly `active` or any role outside the four blocks; an UNREADABLE answer keeps a member this device already verified for the same tenant (a reconnect on a flaky network must not throw an active owner out) and blocks only when there is nothing verified to show.
4. A late answer must not win: take a sequence number per load, bump it on sign-out, and drop stale callbacks. The block screen widens the window (two sequential reads) and a stale "suspended" would cover a member who was just restored.
5. The retry button must not undo the block, and must not flash. Offline: `_loadUserProfile` would reopen the app from the saved session, so the offline path returns early and the UI says "offline". Online: keep the blocked screen up for the whole round trip (its visibility must not depend on `profileResolved`, or the login cover shows through), clear the block only on a DEFINITIVE answer (never up front), show a spinner and refuse a second tap. An inconclusive answer while blocked keeps the block: the "held role" predates the block, so reusing it lets a member just shown "suspended" back in on one network blip (`outcome(cls, heldRole, prevBlock)`). Trace every state the retry passes through, not just the first and last.
6. Put the decision and the words in a pure `.pragma library` helper (`AccessState.js`) so they run under `qmltestrunner` and a Node shim; pin the singletons' wiring by reading the source (`accessBlockWiring.test.js`) and MUTATE that test too (30 mutants, each must be reported), because AuthService, Main and the page cannot be instantiated without Felgo. Mutate the helper as well (63 mutants, one equivalent: dropping `doc === null`, since the catch gives the same answer).
7. Pin parity of the one definition kept in three places (role list in the helper, the gateway and the rules; `active` as the only status) with a test, or they drift.
8. User-controlled text on a full-screen overlay (the shop name) is plain text and length-capped; a Qt `Text` in auto mode renders markup.
9. A full-screen overlay over a loaded app must be opaque, swallow touches, and sit above the other overlays (z 300 vs 200); popups still draw above it, which the sign-out sheet needs and a stale dialog abuses (documented, not fixed).
10. Say what is not covered: mid-session detection (L3), distinct server codes, the users-doc read failure that still shows onboarding (KNOWN-ISSUES). A "fixed" label on a slice that leaves a same-class hole is a claim, not a fact.
11. A late answer must not win, for EVERY callback on the path, not only the new one. The sweep found two older siblings (`_ensureTenantName` re-applied the context from whatever `AuthStore` held when the answer landed; `loadTenantMembers` replaced the roster with the old shop's) that sign-out and a tenant switch turned into a cross-shop leak of a name and a roster. Capture the tenant when asking, compare when the answer arrives, and clear per-session lists on sign-out.
12. The function that hands out authority needs a pinned caller list (Skill 138 again): `applyTenantContext` is called by exactly three functions, and a dead helper that applied any role (`setTenantContext`) was deleted rather than documented. "Found, not fixed" on a bypass is a debt with interest; delete dead code the moment it is proven dead (grep the signal, the handler and the tests).
13. When the singleton cannot be instantiated, regex pins prove the text, not the behaviour. Run the real function text in a vm sandbox: create the functions inside a `with (proxy)` block so bare names resolve like QML resolves them against the root object, stub the one async seam (a queue of pending reads answered by the test), and never use the identifier of the proxy inside the block (the catch-all `has` trap answers it too). Match the exact path you answer (a roster read queued behind the member read swallowed the first answer). Then mutate the real source: a mutant that survives is either a missing scenario (the offline-guard mutant needed an in-flight-check scenario) or an equivalent mutant to replace (`|| "staff"` after a validated role).
14. "No data" and "could not read the data" are different answers, and the cheap default (treat a failure as empty) is a destructive one when the next step writes. Branch on the status (404 = absent, anything else = unknown), send "unknown" through the same decision as every other inconclusive answer instead of a second ad hoc rule, and make the writer refuse to write on "unknown" (create-workspace would have replaced the pointer to a user's existing shop). Extract the shared decision (`_applyAccess`) rather than copy it, then update the pins and mutants to follow it so they keep biting.
15. Sweep a destructive write by asking what it does when the READ before it fails: any read-modify-write on a whole-doc `put` (here `leaveCurrentTenant`) needs the same absent-vs-unknown branch as D12. And a retry path must not start a side effect (onboarding) the visible screen cannot show: every branch of a load that sets `onboardingNeeded` or emits `onboardingRequired()` must first check whether a block is showing (D13).

## Skill 143: A refused membership shows up at the first server call a user makes, not only at login: classify it once, name it once, and never let a catch-all bucket describe it

PR #171 device test (2026-10-31). A suspended member pressed Approve and read "Being edited elsewhere, try again shortly". Nothing was being edited. `acquireLock` had answered 403 `no-tenant-context` before any write existed, `LockManager` had folded it into `reason: "error"`, and the bulk loop treated every non-granted result as a lock denial. The three edit dialogs showed "connection issue, try again" for the same answer. The test plan had also promised a stuck-write row for Approve, which cannot exist because the lock fails first.
Rules:
1. When a server answer has a cause the user can act on (here: ask the owner), give it its own field in the classifier (`noAccess`) instead of widening an existing bucket. Keep the old `reason` value so no existing `else` branch changes meaning; a NEW reason value would read as "still confirming" in every caller that only knows three.
2. Put the decision (`FailureCause.lockState`) and the sentence (`FailureCause.forAccess`) in the pure helper and make every caller use them. Two places wording the same cause (stuck write, lock) drift; one function cannot.
3. A catch-all (`if (!result.granted) lockedOut.push`) is the bug. Branch on the classified state, keep one list per cause, and give each its own message.
4. Retrying cannot fix a refused membership, so the text must not say "try again" and a bulk loop must stop asking: after the first 403 skip the remaining requests but still advance the progress state so the banner finishes. Skip with a `while` loop, never by calling the step function once per skipped item: the skip has no network wait, so each call nests inside the last and the stack depth grows with the batch (the QML engine caps call depth; the busy overlay then never clears). Test it with a big batch and a stack-depth probe, not 3 items.
5. Pin the caller list of a classifier result (four files call `LockManager.acquire`): a new caller fails the test until it adopts the helper (Skill 138, 141 rule 12).
6. Test the real text of the function that had the bug in a vm with stubs, seeded monkey, and mutants that put the old bug back (`lockedOut.push` for everything). A wiring regex alone would have passed on the buggy code.
7. A test-plan step is a claim about the app. Trace the path before writing "expected": the step that approves an order must say where the first server call happens. When a tester finds the plan wrong, check the code first, then fix whichever is wrong (here both).
8. Say what is not done: opening the blocked screen from the first 403 (L3) stays open and is written in KNOWN-ISSUES.

## Skill 144: Every raw XHR wrapper needs three things: the status snapshot, a timeout, and an answer-once guard; a new timeout must not change what "no answer" does to existing state

PR #174 sweep (2026-10-31). `LockManager._post`, the lock service's only XHR, was written before Skill 45/76 and never got their snapshot, and it had no timeout. Effect: a real 403 `no-tenant-context` (or a 409 denial) could reach the classifier as status 0 and be worded "connection issue", so the whole Skill 143 wording would silently not show on a device; and an acquire that never answered stalled bulk Approve for good. Nothing failed in CI: the tests fed the classifier status 403 directly, never through the XHR.
Rules:
1. Any new `new XMLHttpRequest()` copies the snapshot (status + body at HEADERS_RECEIVED / LOADING, used at DONE only when `xhr.status === 0`). Grep before you write one: `grep -rn "new XMLHttpRequest" qml` and compare each site (Skill 45, 76).
2. Set `xhr.timeout` AND `xhr.ontimeout`, and deliver the answer exactly once: DONE and the timeout can both fire, and a late DONE after a timeout must not call back twice (PhotoQueue `_failUpload` has the same guard). A timeout is status 0 + null body, the same shape as offline, so callers need no new branch.
3. Adding a timeout changes what "no answer" does: before, a hung request never called back and the caller kept its state; now it calls back with an error. Walk every caller of the wrapper and ask what each does with an error. Here the renewal heartbeat dropped the lock on ANY failure, so the timeout would have started dropping locks on a slow network: `_renewalLost` keeps the hold on status 0 and on an unreadable answer (a timeout can leave a recovered status beside an empty body) and drops it only on a readable refusal.
4. A loop over many items that each make a request needs a stop rule for "the network is not there": a circuit breaker on N consecutive no-answers (any real answer resets it), the skipped items reported, not silently dropped. Skip in a `while` loop, never by recursing (Skill 143 rule 4).
5. Test the wrapper's REAL text against a scripted fake XHR (HEADERS -> LOADING -> DONE with status 0, timeout then DONE, double DONE), not only the classifier behind it: `lockTransportBehavior.test.js`, with mutants for each line. Run the real classifier on the recovered answer so the test fails if the two halves disagree.
6. Write timeouts as "starting value, not measured" (SendPolicy convention) and say what to look at to tune them (function latency, cold start).
## Skill 145: Mint ids inside the transaction: validate the template, resolve inside, re-validate the result; a boundary test needs the state that makes the boundary reachable

R2 (2026-10-28), the server `mint` op. Rules:
1. An id that does not exist yet cannot be validated up front. Validate the TEMPLATE (`{{name}}`: declared by an EARLIER mint op, create only for `entityId`), resolve inside the transaction, then run the id checks (`isSafeDocId`) again on the resolved value. A guard that only runs on the template passes `{{` and `/`.
2. All reads before the first write (Firestore, and `strictDb` throws otherwise). Memoise doc reads so the collision probe for a minted id and the `create` op that uses it share one read.
3. A rejection returns before any `txn.set`, so the counter is not incremented: no gaps from rejected operations, and the retry gets the same id. Test both halves (nothing written, same id next time).
4. A seed read outside the transaction is safe ONLY because a collision probe inside it skips ids that exist. Remove one and the other stops being harmless.
5. Strict where an id is built (`entityId`), lenient where users type text (`after` strings): a supplier called `{{x}}` must not 400 forever. Without a mint op nothing is scanned, so old operations stay byte-identical; prove it by NOT editing the old test file.
6. Boundary tests need the state that makes the boundary reachable. The "20 occupied ids are skipped" test passed against the mutant `>=` because with no counter doc the seed jumped over the occupied ids and never skipped. Mutation testing found it; add the counter doc.
7. A drift guard over source text must check EVERY caller, not that one matches. The first mutant (change one of several `recordMutation("supplier", ..., "create"` ids) was not caught by "at least one matches".
8. Two writers on one counter doc (client REST mint, server transaction) are safe by Firestore serialisation; pin it with a racing emulator test that records and restores the shared counter.
9. A year in an id is a time-zone decision. This app is INR / en-IN, so the server uses Asia/Kolkata (constant, tested on both sides of Jan 1 IST); a device elsewhere can mint a different-year prefix for a few hours, ids stay unique because the prefix differs.
10. Equivalent mutants exist (`<` vs `<=` where the two operands can never be equal; `0 + x`). Name them instead of contorting a test.
11. A plain `{}` keyed by user text lies about `obj[name]`: `used["toString"]` is a function, so a name like `constructor` looks already-seen. Use `Object.prototype.hasOwnProperty.call` (or a `Map`) for every dictionary whose keys a caller can choose, and make the test iterate the inherited names, not one example (F8, found by a second review of code the first review had passed).
12. Every number a client can write needs a ceiling you control. 2^53-1 is a valid "safe integer" and still breaks an id counter (`n + 1 === n`; ids no longer parse back). Treat out-of-range as damaged and re-seed; never wrap (F9, M16).


## Skill 146: A shared read-set is not a write-set; a rejected-never-writes counter needs a heal path; a test that mints must clean up in its own finally

Review sweep of the R2 mint op (2026-10-29). Each point was reproduced against the real code before it was fixed.
1. A memoised read map shared by two phases (collision probe + apply) must carry a `dirty` flag, and the write loop must write only dirty entries. The probe loaded occupied docs into the map and the generic "write everything loaded" loop rewrote them: spurious writes, bumped update times, and writes outside the write budget. The old code was safe only because every loaded doc happened to be touched; the day a second reader appears that stops being true.
2. "A rejected operation never moves the counter" (M10) plus "give up after N collisions" is a permanent stuck state when the data is further ahead than N: every retry sees the same counter and fails the same way. Any all-or-nothing design that refuses to persist progress needs a way to re-sync from the data (here: one jump to the highest id in use, per counter, per operation), or the bound is a trap and not a safety.
3. A bound test must be re-pointed when the thing it bounds gets a heal: the "21 occupied = exhausted" test now needs a STALE listing, otherwise the heal passes it. Keep the tripwire test, change the state that reaches it.
4. Refuse what only a bug can send: a mint nobody uses (mint-only operation, forgotten bind) burns a number and writes a marker for nothing. Detect it in validation from the same pass that resolves the names, so "used" has one definition.
5. `out[k] = v` on an object built from JSON keys turns a `__proto__` key into the prototype. Copy with `Object.defineProperty` wherever user keys are copied, so a feature flag (here: the mint op) does not change what is stored.
6. A shared-tenant e2e test that mints an id and restores the counter must also delete the doc it minted, in the same `finally`. Deleting at the end of the file leaves an occupied id exactly where the next test's counter points, and the server is right to skip it. The failure looks like a server bug and is a test bug.
7. Do not write predicted CI counts from memory of another job: `106` was the Rules count, E2E was 96. Read the PR comment, then write the number.

## Skill 147: A runtime pin lives in three files and the cloud can retire it under you; a permissions list written without a live run needs a live run before it is trusted

1. Node for the functions is named in `firebase.json` (what Google runs), `functions/package.json` engines.node and every `node-version` in `checks.yml`. Change them together and keep a test that fails when they differ or fall at or below the last decommissioned major (`runtimeVersion.test.js`). Node 20 was decommissioned 2026-10-30 and the deploy refused to start.
2. Before choosing a runtime read the pinned CLI, not a blog: `npm pack firebase-tools@<pinned>` and read `lib/deploy/functions/runtimes/supported/types.js` (status GA or beta, deprecation and decommission dates). A sandbox can run a newer Node for real with `npm i node@<major>`: it gave 937/937 on Node 24 before any file changed.
3. An IAM role list written without a live deploy is a guess. The first deploy found the gaps one per run: actAs on the App Engine default SA (the CLI checks that one, not only the compute SA), then `roles/firebase.viewer` for the Admin SDK config read. Grant `serviceAccountUser` on the single SA the error names, never project-wide.
4. GitHub hides job logs from signed-out readers (the web page shows only the failed step name), so ask for the error lines instead of guessing which of five permissions failed.
5. The error moves forward as each gap is closed: a new error text after a fix means the fix worked, not that it failed. Record each confirmed role in the design doc and leave the unconfirmed ones marked unverified.


## Skill 148: Prove an absence claim with a caller grep, list what a "noisy" path also does before silencing it, and never carry a refusal's detail by changing a falsy sentinel

L3 design sweep (2026-10-31). Three docs (KNOWN-ISSUES, the S2f-3 design, the multi-role draft) said "no re-check on token refresh". `AuthService.refreshIdToken` has always called `_loadUserProfile()`; nobody grepped the caller. The same path also raises the sign-in cover, blanks `OrdersStore` and re-syncs about ten stores, and that is the app's only periodic data refresh.
Rules:
1. Before a doc says "there is no X" or "nothing calls Y", grep the function that would do X and every caller of it, and write the grep in the doc. Three independent docs repeating a claim are one unchecked claim.
2. Before making a noisy path silent or cheaper, list every side effect it has and ask who relies on each (`git grep` the signals it emits). Here the cover and the blanked list are bugs, the hourly refetch is a feature by accident. Put the removed side effect to the owner as a decision, with its replacement (L4), instead of deleting it inside a "fix".
3. A flag that gates a full-screen cover (`profileResolved`) must flip only on transitions the user should see. "Is this being checked right now" is a different fact: give it its own flag.
4. Do not add detail to a refusal by changing `deriveContext`'s `null` return to an object: ten callers test `!ctx`, and a truthy refusal fails OPEN. Add the detail in one shared body builder and pin with a structural test that every call site uses it, plus a test that the return is still `null`.
5. A server error contract that clients in the field match exactly (status + `error`, see Skill 143) changes by ADDING a field. A new client must also work against a server that has not deployed yet.
6. A decision that says "recommended" is not an answer. Leave the `Taher:` line empty until it is answered, and do not build behind it.

## Skill 149: A silent check needs its own flag, one door, a rule for a request that never answers, and a model that predicts before it acts

L3 slice A (2026-11-01). Making the access re-check silent touched the sign-in cover, a throttle, a resume hook and a token refresh. What kept it correct:
Rules:
1. "Is something being checked" and "should the user see a cover" are different facts. `profileResolved` drives the cover and the access spinner; the silent check has its own `checking`, bound by no UI. Pin that nothing outside `AuthService` reads it (a binding to it would bring the flash back).
2. Find out what "nothing changed" is compared against. `AuthStore` restores tenant and role from the saved session at cold start, so a silent check at first resolve sees no change and would skip the first store sync. Two guards: only a session that is already open is silent (every other entry stays a full load that always emits), and an explicit `_contextSynced` flag makes the first answer of a sign-in count as a change. The first guard alone was not enough: `init()` resolves offline because `isOnline` is still false, so the later offline-to-online flip looks like an open session.
3. A guard only guards if every path goes through it (Skill 138): the silent load has one door (`requestRecheck`), pinned by a caller grep, and the throttle drops a trigger instead of queueing it.
4. An in-flight flag with no expiry can switch the feature off for good. `FirebaseService` reads have no timeout (Skill 144), so a check out for 120 s counts as lost, is replaced, and `_profileSeq` drops its late answer. Say so in KNOWN-ISSUES when a full load has the same hole and is not fixed here.
5. Every callback must prove it still belongs to the session that sent it. A refresh answer after sign-out re-authenticated the old user; compare the refresh token captured at send time. More triggers (resume) make an old race likelier, so fix it in the same change and say so.
6. In a model-based monkey, make the prediction BEFORE acting: a predicate such as "is the session open" read after the call sees the new state and predicts the wrong thing. Pin minimum coverage per seed (silent starts, role toasts, blocks, unblocks, stale answers) so the monkey cannot go vacuous, and rebalance the actions until it reaches them.
7. An equivalent mutant means redundant code: `known && gap >= STALE_MS` survived because `gap` is 0 when unknown, so the `known &&` was deleted. A surviving mutant that is not equivalent is a test gap (truthy junk was only tried inside the window).
8. Read how a screen is gated before promising a jump to "the first allowed one". No tab was role-gated; the only gated screen was an overlay whose flag had no consumer. Build the smallest honest version, report the gap, and rewrite the decision's outcome in the design.
9. Existing pins that anchor on old call shapes (`_applyAccess(..., status)`) must change in the same commit, and the rule should grow to pin the new pass-through (`silent` / `quiet`), not be loosened.
10. A harness that starts in a convenient state proves a convenient story. All 600 tests started online with a synced session, so they never saw the real cold-start order (offline resolve, then online). Start scenarios in the app's real initial state and replay the real order of events; and for a change that can lock out or expose a user, get a read from a fresh reviewer who sees only the diff, before commit (it found this one).
11. An answer that could not decide is not a check and not a sync. Counting it as either hid problems the old behaviour surfaced by accident: a 401 used up the throttle window so the refresh that fixed the 401 was dropped, and an unreadable first answer marked the stores synced so a later healthy answer saw "nothing changed". For every flag that means "done", ask which kinds of answer may set it (verified only) and what a failed attempt leaves behind (nothing). Old behaviour that "worked by accident" (a full reload on every trigger) is a spec: list what it guaranteed before replacing it.
12. An automatic trigger must fail silently. A global error signal (`authFailed`) is heard by every dialog that listens (Add staff while provisioning, Invite, Forgot password). Give the automatic path a `silent` argument that only it passes, pin that no other caller does, and keep the explicit path loud. Audit `grep -rn "<signal>"` for consumers before adding a trigger that can raise it.
13. A scenario that pins a decision is the author's decision, not a bug. When a review disagrees (unreadable member doc for another workspace blocks "unverified"), report it with the trade-off and let the owner decide; fix only what contradicts the stated principle or loses something the old behaviour guaranteed.
14. When a fix changes behaviour a reference model predicts, change the model in the same commit and check that the monkey FAILED before the model change (four seeds failed here) and passes after; a model that is edited until green proves nothing, so each model edit must trace to a written rule.
15. A silent path that applies a change under open forms is a data-crossing bug, not a refresh. Make the dangerous change (another workspace) a screen that needs one tap, and close every popup first: Qt popups draw above any cover. Close from ONE list and pin that every popup declared in the file is in it, or the next popup added is the hole. Found two popups the Back list had always missed.
16. When a decision turns a pinned scenario around (Q1), rewrite the scenario and its mutants, never loosen the check; and add a second monkey profile that steers to the state (3 to 13 hits per seed) instead of lowering coverage thresholds on a mix that rarely gets there.
17. A fallback that is right for one case names the wrong thing in another: the blocked screen fell back to the OLD shop name for a refusal about a NEW workspace. Fall back only when the thing is the same one, and keep a shown name when a failed check re-applies the same block.
## Skill 150: Prove a client planner against the real server code, pin the answer you apply as one whole or nothing, and pin "dormant" with a caller grep

Atomic-ops R3 (2026-11-01). The restock planner is client code the server must accept, and the sandbox has no Qt. The planner is a `.pragma library` file, so `functions/test/testSupport/qmlHelpers.js` loads its real text into Node (`vm`), and the tests send the built plan through the real `validateOperationRequest` + `applyOperation` on the strict fake DB.
Rules:
1. A client planner for a server operation is tested by sending its output through the server's own validator and apply code, then reading the answer back with the client's own `reflect` and comparing it with the stored docs. Hand-written expected shapes drift; the server cannot.
2. Doc shapes that a QML builder writes today (`addSupplier`, `_buildBatchDoc`; `recordPurchase` until R5b removed it, now a pinned key list) are tied to the planner with a drift test that extracts the builder's literal keys from the `.qml` source (`extractFunction`). A new field in one place fails the other.
3. Read the server's answer from the answer alone, never from the plan: after a relaunch the plan is gone and the stored answer is all there is (T6). Cross-check ids inside the answer (batch id vs mint, purchase id vs batch id, supplier vs mint) and refuse anything that is not exactly one operation's answer.
4. Apply a restock answer whole or not at all (`applyRestockResults`): validate first, then touch the stores. Add each doc by id so a second application is a no-op. A stored (replayed) answer can carry a stock older than the device knows, so the caller skips it and re-reads.
5. Pin each refusal with its own `detail`, not only `ok:false`. A mutation run found a refusal that was masked by a second check and a dead clause; both were invisible to a bare `ok:false` assertion. Hand-mutate the new code and strengthen the tests for every survivor (here: exact conflict text, zero-quantity label).
6. A slice that nothing calls yet is pinned dormant by a test that greps every `.qml` and `.js` for the entry points and expects only the definition. The first real caller changes that test on purpose, in the same PR.
7. Text typed by a person that equals a server placeholder token is refused at the planner (`reserved-text`), not stripped: stripping changes what they typed, and the server would rewrite it into an id inside a stored record.
8. `npm test` in `functions/` before `npm ci` shows "9 failing" files (`Cannot find module 'node-mocks-http'`). That is a missing install, not a code failure; run `npm ci` first and compare against the baseline.
9. A product of finite numbers is not finite: `5 * 1e308` is Infinity, JSON writes it as `null`, and the stored total breaks every sum. A planner that multiplies checks the PRODUCT with the same finite test as the factors (R3 review F1). A monkey test that feeds `1e308` but only asserts "built or refused" will not notice; assert the stored value.
10. A planner refuses a doc the server cannot store before anything is queued (`DocLimits.exceedsDoc`, bytes not characters), because a refused write sits in the outbox retrying for nothing. Pin the EXACT edge with the shared helper (the longest text that fits builds, one more character is refused) and run the oversize case through every typed field (R3 review F2).
11. When the client classifies server error codes, a test reads the server's own code list from its source and fails on any code that is neither a person-facing cause nor classified, and pins the scan itself so a regex that stops matching cannot pass (`failureCauseCodes.test.js`, R3 review F3).

## Skill 151: Refresh a list without blanking it: shadow fetch, swap behind a gate, and a gate that is re-checked at the swap

L4a (2026-11-02). A background refresh of lists that people are looking at and editing must never blank them and must never replace rows that this device changed and the server has not seen. Rules:
1. Page the collection into a private buffer and replace the list in ONE assignment. Do not reuse `_resetAndFetch` (it sets the list to `[]` first) and do not reuse `loadingMore` or `hasMore` for the background run: `listComplete` is `!hasMore && !loadingMore`, so reusing them flips it to false across the app. Give the refresh its own `refreshing` flag.
2. Decide start and swap in a pure helper (`RefreshPolicy.js`) over one snapshot object that the caller fills from live state. Fail closed: a missing or junk field is "do not run" (`=== false` / `=== 0` tests, not truthiness).
3. Check the gate again at swap time, and also require that the outbox revision equals the one seen at the start. An empty outbox at the end is not proof: a write can be queued, sent and acknowledged during the fetch, and the fetched copy then predates it. A refused swap costs reads, not data.
4. A reset or `clear()` cancels a running refresh first (bump a sequence number, answer "superseded"); every callback starts with `if (seq !== _refreshSeq) return`. Cancel answers exactly once.
5. The caller counts its answers up front (`outstanding = stores.length`), so a store that refuses to start or answers synchronously can never push the counter to zero early. Only "all committed" resets the staleness clock.
6. No request timeout exists, so give every background run a lifetime (3 minutes) and cancel it from the next trigger.
7. One caller starts refreshes (pinned by a grep test) and the snapshot keys are pinned equal to the keys the policy reads, so a new gate input cannot be added on one side only.
8. Test the REAL function bodies of the QML files in a Node `vm` sandbox with fakes at the edges (`extractFunction`), then hand-mutate the real files and fix every survivor. This run found a redundant helper (the swap snapshot overrides did nothing: swapOk never read those fields) and anchors that hit the first of two identical lines; mutate the LAST occurrence when a block was inserted after existing code.
9. A pin that says "no UI reads X" needs a named exception when logic code legitimately reads X; edit the pin and say why (here `AuthService.checking` read by `DataModel`).
10. A gate that looks at shared state must also look at loads that the SAME store starts by itself while the copy is being read (a retry on a timer, a reset that raced the cancel). The refreshing store reports itself as busy, so the caller's gate cannot see them: the store checks `loadingMore || _resetPending` at commit time and drops the copy, and a retry timer is stopped when the list becomes complete. Without it a late page is appended on top of a complete list and every row after the cursor shows twice (found in review: `TransactionStore` backoff retry).
11. "Is the user mid-edit?" is a gate input, not only a held lock: an open form with typed text is mid-edit too. Put the hold in the shared base sheet (opt in per form, `holdsRefresh: true`), take it in a `.connect` handler so derived sheets' own `onOpened`/`onClosed` cannot replace it, make it idempotent per sheet, release on close AND on destruction, count (two sheets overlap during a hand-over), clamp at zero, reset on sign-out, and pin the exact list of holding forms with a test that also flips the flag on every read-only sheet. When the last hold goes, ask for the held-off refresh once (a hold that outlives the wait would otherwise leave the lists stale until the next resume).

## Skill 152: A design written before a guard existed will delete the guard; audit an old spec by listing the guards added since, and keep every per-row guard in one tested predicate

**Found while auditing the July product-picker design against `main`, 2026-11-03 (no code written).** The 2026-07-15 spec said "nothing currently filters the picker list" and proposed deleting `productNames` and `_rebuildPickerNames()`. By November both dialogs skipped any product with a batch-id mint outstanding (`StockBatchStore.hasPendingMint`, E2E roadmap item 1, Decision 1), a queued restock was about to join (Q-A2), completion refused products with unsynced edits (PR #121), and an order over `MAX_OPS` was refused at approval. Implementing the spec as written would have removed the first guard and ignored the other three, and every one of them fails late (at approval or in the ledger), not at the tap.

**Lessons.** (a) A spec older than the code it targets is a list of claims, not a plan: re-derive each claim against `main` (grep the symbol, read the function) and mark it right, stale, wrong or missing before reusing any of it. (b) The most dangerous sentence in an old spec is "nothing currently X", and the most dangerous step is "delete the old builder": for each deleted function, list what it did besides its obvious job (here, hide products). (c) When several reasons can make a row unusable, put them in ONE pure predicate (`ProductPickability.js`) with a reason code per case, so two dialogs cannot disagree and a new guard is added in one place. (d) Hiding an unusable row is a different decision from disabling it with a reason, and search turns hiding into a trap (the person searches for a product they know exists and concludes it was lost); decide it deliberately. (e) A claim like "tests are manual only" ages fastest: check what CI runs today before accepting it.

**The check:** before reusing an old design, write its claims in a table with a verdict and the file and line that proves it; before approving a "delete X" step, grep every caller and list every side effect X had; before adding a picker, list every reason a row may be unusable and name the one function that decides.


## Skill 153: Derive the QML twin of a Node test from the Node file, so the two engines run the same bodies and cannot drift

**Found building picker slice S1, 2026-11-03.** A pure `.pragma library` helper needs two oracles: Node in the sandbox (runs now) and `qmltestrunner` in CI (the real engine, runs later). Writing both by hand doubles the work and the two copies drift apart, so a green Node run says little about the QML file. S1 wrote the 96 Node cases once and derived the QML files from them.

Rules:
1. Write the Node test with assertions only through `eq`, `ok` and `noThrow`, data only through one shared fixtures file (`tests/pickerFixtures.js`, itself a `.pragma library` file that Node and QML both load), and helpers as plain function declarations between `// QML-PRELUDE-BEGIN` and `// QML-PRELUDE-END`. `eq` compares a canonical string (sorted keys, NaN and undefined spelled out) in both engines, so "equal" means the same thing in both and a failure prints readable text.
2. `functions/test/testSupport/pickerTwin.js` rebuilds the `.qml` from the Node file (`node functions/test/testSupport/pickerTwin.js --write`). A Node test (`PAIR-01`) fails when the committed `.qml` differs from the rebuilt text, and `PAIR-02` fails when a case ID is missing. A case that needs the file system is titled `(Node only)` and left out.
3. What this does NOT prove: the QML engine agreeing with Node. CI is still the only signal for that (R3 lost a round to `var long`, a reserved word Node accepts). It only guarantees the two files hold the same cases.
4. Writing the case table before the code found two real helper bugs: a validity check that let `[]` and `{}` through as products (they matched an empty search), and a redundant `Array.isArray` clause. A table row that says "junk entries are skipped" must include an empty object and an empty array, not only `null`.
5. Mutation survivors are classified, not ignored. The first run of 55 hand mutants left 10 survivors: three were badly written mutants or redundant code (an `Array.isArray` clause that the id check already covered, a `String()` that string concatenation repeats, a price mutant that could not fail) and were fixed or deleted; five exposed weak tests (word-prefix versus substring ranking, the 200-character cut, case-insensitive category, an id match outranking a name match, a truthy-but-not-true limit flag) and got stronger cases; two are equivalent and stay listed (a tie-break behind a stable sort, a `__proto__` guard that is a no-op for number values). Final: 53 of 55 killed.
6. First CI run (S1, 2026-11-03) failed on exactly one thing Node cannot see: a QML method named `P` (`Method names cannot begin with an upper case letter`, the whole `tst_ProductSearch` file failed to compile). Fixed by renaming the helper, and `PAIR-03` now fails in Node on any upper-case method name in a twin. Name every helper function in a QML TestCase with a lower-case first letter.
7. Node cannot report line coverage for a helper run through `vm.runInNewContext` unless the script has a filename. A preload that wraps `vm.runInNewContext` with the helper's path, run with `NODE_V8_COVERAGE`, gives block coverage; merge the per-process JSON by union, because `node --test` runs each file in its own process and a last-wins merge shows false gaps.

## Skill 154: A generated test twin must fail loudly on a case its parser skips, and a monkey test must prove it reached every outcome

**Found reviewing the S1 picker helpers, 2026-11-04.** Three quiet failures survived a green run of 97 Node tests, 55 mutants and a green CI.

Rules:
1. The twin generator reads case titles with a regex, and `PAIR-02` read them with the same regex, so a title the regex cannot parse (`SRCH-10b`) vanished from the QML twin and from the guard together. Count the raw `test(` lines and compare that number with the parsed count; any title the parser skips then fails in Node. Also fail the build when a copied body uses a Node-only name (`require`, `assert`, `process`, `fs.`), because the QML engine finds that out only in CI.
2. A seeded monkey that asserts only "no throw" and "invariants hold per row" can be vacuous. The pickability monkey made every hook answer at random from ten values, so no row was ever enabled in 400 rounds and the enabled-row invariant never ran. Make each hook mostly answer "fine", and finish the test with `ok(seen.enabled > 20 && seen.disabled > 20 && seen.hidden > 20)`. The same for any monkey: count the outcomes and assert each was reached.
3. A frozen input proves nothing when the code under test is sloppy-mode: a write to a frozen object is silently ignored, so "does not change its input" passed even for a helper that returned its input object. Also run the function on an UNFROZEN input and compare it afterwards, and assert the result is a different object.
4. Poisoning needs an object value: `out["__proto__"] = 3` is a no-op, so a test with a numeric value cannot tell a guarded clone from an unguarded one. Use `JSON.parse('{"__proto__":{"polluted":1}}')` (an OWN key) and assert `result.polluted === undefined`.
5. Fail-closed by exception is fine and shorter than a typeof guard when one `try/catch` already turns a throw into the closed result: three explicit checks were deleted because the mutant that removed them could not fail. A guard that no test can observe is either redundant (delete it) or untested (add the case); decide, do not leave it.
6. A hook that "defaults to open when missing" is a hole: a mistyped context key silently removed the pending-mint guard. Only a guard that may legitimately not exist yet (queued restock before R4) may default open, and an unknown answer from a guard hook (an object, a typo) must hide, not show.
7. Keep an explicit mutant list in a script and re-run it after each test change; classify every survivor as equivalent (write the reason) or a test gap (add the case). This run: 99 mutants, 10 survivors; 6 were redundant code that was deleted, 1 was a real gap (`score = s` instead of `score += s`, caught only with a case where the sum and the last word disagree), 3 are equivalent (`n >= 0` before a `<= 0` check, a `__proto__` id guard whose assignment is already a no-op, a zero price adding 0).

## Skill 155: Use the durable queue as the latch, settle an answer in exactly one place, and run the real function bodies of QML glue in Node

Atomic-ops R4 (2026-11-02). `InventoryStore.restock` moved from four writes to one `recordOperation`. The risks were a double tap, an answer applied twice (the waiting caller and the signal that always follows), an answer applied for a request whose caller is gone, and glue the sandbox cannot run.
Rules:
1. When a write is enqueued synchronously into a durable queue, the queue IS the per-record latch: ask it (`OutboxStore.hasQueuedOperationFor`) instead of keeping a second in-memory flag. It survives a relaunch, covers a double tap in the same tick, and cannot disagree with what is really queued.
2. The Gateway answers a waiting caller first and ALWAYS fires its signal after. Pick ONE place that applies an answer. Here a live callback marks the key as settled and the signal handler consumes the mark and returns; an answer without a mark (queued, slow, relaunch, replay) is applied by the handler. Every exit path must clear the mark and any per-key note (`_restockSettled`, `_restockNames`); a monkey test asserts both maps are empty after every random outcome.
3. A callback that used to carry a fact that can no longer happen (`supplierFailed`) is replaced, not kept as a dead argument, and every caller, test and doc grep is updated in the same PR. The new second argument (`queued`) exists so a toast never says "Restocked" for something that has not happened yet.
4. A queued write has not changed local state, so anything that reasons about that state (the order picker, a sale) must refuse or hide the record until the write settles (`hasQueuedRestock`). Put the refusal in the completion guard as well as the picker: the picker is rebuilt only on open or on a cart change.
5. A replayed answer carries the figures of the FIRST application. Apply its documents by id, leave the counter-like value (stock) alone, and re-read from the server.
6. QML glue that Node cannot import still runs in Node: `extractFunction("model/X.qml", name)` pulls the real function text into a `vm` context with fake stores, and the real server code (`applyOperation` on the strict fake DB) produces the answer the glue is fed. Mirror the Gateway rule in the fake (waiter first, then signal) or the test proves nothing about the double-apply risk. In a vm the `Date` constructor is another realm: test `Object.prototype.toString.call(d) === "[object Date]"`, never `instanceof Date`.
7. A fixture can lie in a way the code cannot: a fake `nameOf` that already knew the minted supplier id hid that the real flow adds the supplier BEFORE it reads the name. Give the fake the same side effects as the real store (`addLocalSupplier` pushes to the list `nameOf` reads).
8. A dormancy pin ("nothing calls this yet", Skill 150 rule 6) is replaced, not deleted, by the real caller: pin that exactly one file calls the planner and that the function body contains none of the legacy write calls.
9. Hand mutation again found what plain assertions missed: the date used UTC instead of local parts (killed only after a test overrode the Date getters so UTC and local disagree), and a route that nothing in Node executed (killed by a source pin on the Connections block plus the CI QML test).
10. A write that is queued but not applied locally makes every whole-record write behind it stale. The outbox is single-flight per record and the server compares `before` by deep equality, so an edit or a delete tapped while a restock waits is sent after it landed and gets 409. Refuse it up front (`restockHoldMessage`), and prove the premise on the real server code first (`restockHold.test.js` H-1 to H-3) so the refusal is not a guess. Pin the list of whole-record writers so a new one cannot skip the hold.
11. Never coerce input in the UI layer before the pure layer has seen it. The dialog turned a blank or negative cost into 0, so the plan's `bad-cost` refusal and the test plan step written for it were unreachable. Pass the raw text to a pure helper (`costFromText`) that distinguishes blank (not given), number, and junk, and let the plan refuse.

## Skill 156: A helper `.js` file is not in scope until the file imports it by name, and a handler that cannot be loaded must still be run in Node

Restock Confirm button did nothing (PR #183 device test, 2026-11-09). `RestockDialog` called `RestockFlow.costFromText` without `import "../helper/RestockFlow.js" as RestockFlow`; the name was unresolved, the tap threw `ReferenceError` before `busy = true`, and the person saw nothing.
Rules:
1. `qml/helper/qmldir` lists three singletons only, so `import "../helper"` does NOT expose helper `.js` files. Every `.js` helper a file uses needs its own `import "<path>/<Name>.js" as <Name>`. An unresolved name is not reported when the file loads; it throws at the first call, so a code path that no test enters can ship broken.
2. A UI file that imports the Felgo chain cannot load under `qmltestrunner`, so the tests of its collaborators prove nothing about the file's own glue. Scan the file's TEXT instead: `testSupport/qmlImportScan.js` flags "namespace used, not imported" for the whole tree (`qmlHelperImports.guard.test.js` TREE-2), so the next missing import fails in CI on any file, not only the one that was reported.
3. A scanner needs its own tests: comments, string and template literals, `obj.Name.x`, `NameX.x`, an import under another alias, a directory import. A guard that cannot fail is worse than none.
4. Do not leave a tap handler inline when it holds logic. Move it to a named function and run its REAL body in a `vm` with fake stores (`extractFunction`, Skill 155 rule 6). Keep braces out of the comments and strings inside that function (`extractFunction` matches braces by counting), and pin the list of names the function uses (CF-17) so a new collaborator cannot be missing from the fake.
5. A handler that sets a busy flag and then calls something that can throw must clear the flag on an exception, show the error, and not claim "nothing was saved" (the throw may have come after the operation was queued). Track whether the answer already settled the tap (`settled`) so a throw after the answer does not add a second message.
6. Read inputs once at the tap. A callback that re-reads a field (`qtyField.value`, `productId`) when a slow answer arrives reports what the field holds now, not what was sent.
7. Prove the guard on the old tree first: with the fix removed the new tests were red (TREE-2, RD-1, RD-3), with it green; then 14 hand mutants of the dialog, 14/14 killed.
8. Do not fix a plausible second cause without evidence. An editable `SpinBox` commits typed text only on focus loss or Enter, so a typed quantity may not reach `qtyField.value` on Confirm. It depends on the platform focus policy and cannot be checked without a device, so it is a named device-test case (test plan E-SB1), not a speculative change.

## Skill 157: Read an editable field's text at the tap, never clamp what the person typed, and never let a caller's callback abort the owner's bookkeeping

Review sweep of PR #188 (Restock Confirm fix) and PR #183 (R4), 2026-11-09.
Rules:
1. An editable `SpinBox` publishes typed text as `value` only on Enter or focus loss, and a `Button` tap does not promise to move focus. Anything that books a quantity must read the text itself, with the field's own `valueFromText(text, locale)` (locale aware), inside one pure helper (`RestockFlow.qtyFromField`) that takes the field object, so a Node test can fake the field.
2. Refuse, do not clamp: 100000 typed must not be booked as 9999, a fraction must not be rounded, an empty box must not mean "the old value". Return `{ ok, qty | message }`, show the message, send nothing, never set busy. Bring the field's `value` up to date so its dependent labels agree with what was sent.
3. A fix that is a no-op when the platform already behaves is cheap insurance when the failure is wrong stock with no undo. "No fix without evidence" (Skill 156 rule 8) is for changes that can make things worse; a deterministic read cannot.
4. A caller's callback is the caller's code. In `Gateway`, run every one through `_callSafely`: a throw otherwise skips the remaining waiters (their map entry was cleared BEFORE the loop), the `operationApplied/Rejected` signal (the only route for a caller who left), `drainNow()` after enqueue and `_reschedule()` after a send. Log it, never swallow silently. In QtTest, assert after the call, not inside the callback (a failing `compare` there is swallowed now).
5. A name-resolution guard must follow aliases, not file names: helpers import under short aliases (`.import "OperationKeys.js" as Keys`). Check "capitalised namespace used, not declared, not an alias, not a JS global" for helper `.js`; "type or singleton from another directory needs `import "<dir>"`" for QML; "every `pragma Singleton` is in its `qmldir`". Prove each guard fails on a deleted import before trusting it (TR mutants).
6. A mutant that survives means the fake is too forgiving: the first whitespace-trim mutant lived because the fake parser tolerated spaces. Model the real parser's strictness in the fake, then re-kill.
7. Review a merged PR's neighbours too: the sweep of #183 found its dialog fault only by reading the Gateway path the dialog's callback runs on.


## Skill 158: A toast must live in the window Overlay to be seen above a dialog, and a busy overlay needs the message that switches it on

Device test after #188/#189, 2026-11-09: toasts were drawn under every dialog, and Restock showed no busy overlay.
Rules:
1. Every `Dialog`, `Popup` and `BottomSheet` is drawn in the window Overlay (`QQC.Overlay.overlay`, z 1000001 in Qt 6.8), above the whole item tree of the window. An ordinary item cannot be put above one with any `z`: `z` only orders siblings. Anything that must be seen over a dialog (a toast, a banner) has to be a child of the Overlay while it shows.
2. Read the framework source before choosing the layer. `qquickoverlay.cpp` answered the safety questions in minutes: presses no popup claims are ignored, so the Overlay does not block the app; the Overlay is visible whenever it has a child, so keep your item in it only while it is needed, not permanently.
3. Never leave an item parentless. Reparent with a fallback (`layer ? layer : host`) and read the attached property (`QQC.Overlay.overlay`) on an item that does not move: an item that reparents itself to null loses its window and can never read the Overlay again.
4. An `anchors.x: parent.x` breaks when the item changes parent. Use an `x` or `y` binding on `parent`.
5. A reparent exposes any timing race that was harmless before: a new toast arriving while the old one slides away was hidden when the old slide finished. Stop the leaving animation when the next show starts, and test it with a fake animation that can finish late.
6. `BottomSheet` shows `BusyOverlay` only when `busy` AND `busyMessage` is not empty (the small button spinner is for sub-second saves). A sheet that does a server round trip must declare `busyMessage`. A constant on the dialog is safer than assigning it at the tap: it cannot be left empty by an early return. Pin the gate by evaluating BottomSheet's own `active:` expression in Node, and pin that the overlay is the last child of the content item (declaration order is the stacking order).
7. A UI-layer file that cannot load under `qmltestrunner` is still testable: run its real function bodies in a `vm` with a fake whose property is a logged setter (every assignment visible), and pin the declarations the functions rely on by reading the file text. Run hand mutants against both (19/19 here); one anchor-in-a-comment false positive showed the shape tests must strip `//` comments before looking for a forbidden token.
8. Fixed in the same PR (session 2): `AddProductDialog`, `AddStaffDialog` and `NewOrderDialog` now declare a constant `busyMessage` at the root. A new sheet that does a server round trip must do the same.
9. A repo-wide RATCHET beats a per-sheet test: `functions/test/sheetBusyOverlay.test.js` (SB-3) scans every QML file whose root is `BottomSheet` and fails when one turns `busy` on (`busy = true`, `dlg.busy = true`, or a `busy:` binding) with no `busyMessage`. A first grep for `busy = true` missed two sheets that use a binding; the ratchet found them. A sheet that must have no overlay goes in `NO_OVERLAY` with a written reason (`StuckWritesSheet`: `busy` is a modal lock while a confirm is open, an overlay would cover the list; `ProfileSettingsDialog`: `busy: AuthService.busy` is shared with other flows, deferred). SB-3b fails when an entry goes stale.
10. The overlay absorbs every tap and covers the whole sheet, error label included. So every answer path must drop `busy` BEFORE it writes error text, or the user cannot read the refusal. SB-4 to SB-7 run the real handler bodies in a `vm` and a 200-seed monkey checks that no order of answers leaves `busy` on.
## Skill 159: Show the state of a background job where the user looks, give every tap an answer, and make sure no state can stick

L4b (2026-11-04). A "refresh now" control on top of an engine that already has a gate. Rules:
1. Check what the framework allows before choosing the gesture. Pull-to-refresh needs overscroll; the page scroll is pinned to `StopAtBounds` on purpose, and a custom drag cannot be verified without a device. A visible row (state + tap) at the top of the content is reachable by touch, keyboard and screen reader, and it can show state a gesture cannot. Say so plainly when it departs from the plan.
2. Every tap gets an answer: a run answers itself (the row flips to "Refreshing..." at once), a wait or a refusal gets one sentence that names the reason. Make the engine return the reason (`{action, reason}`) instead of throwing it away; keep the old bare-action function so existing callers and tests keep their meaning.
3. Find every silent ending of a request and decide each one: a wish that waits out its time, one dropped while waiting (offline, blocked), a run that ends partial. Only the user's own request tells the user; automatic triggers stay silent. A re-armed retry delays the message until it ends; a cancel by a reset or sign-out is not a failure.
4. A new view of old state exposes old bugs. A disabled "Refreshing..." row on top of a run that only the next trigger could cancel would stick for minutes. Give the job its own watchdog (here: the poll timer also runs while a run is out) and pin the invariant "timer on exactly while a run is out or a wish waits" with a seeded monkey.
5. Keep the component pure props + one signal and put all text and enable rules in a pure helper, so Node and Qt both test the same file. Where the component cannot load without the UI framework, pin it with a wiring test (identical wiring on every page, nothing read but its props, no animation of its own, 48 dp target, accessible role and name) and hand-mutate it.
6. A clock-derived label needs a clock: a timer that runs only while visible, plus a refresh on becoming visible and on every input change; a clock that went backwards reads "just now", never a future time.
7. Test the engine edit by running the real function bodies against mutants of themselves (apply the mutation to the extracted function text, and keep each mutant anchor inside one function body, or it silently mutates nothing and survives). One older assertion that encoded the old timer behaviour had to change on purpose; say so in the test plan.
8. A one-slot wish (`_wantTrigger`) that gains a second KIND of caller needs a priority rule, or the last caller wins. The PR #186 review found it by listing every other caller of `_request`: `_onEditHoldsChanged` makes a `resume` request whenever a form closes, and it replaced a waiting manual wish, so the manual toast was lost. Rule: an automatic request never replaces a manual wish; only another tap does. When you add a caller-specific behaviour (a toast), grep every function that writes the same slot.
9. A message must name a cause the user can act on. The gate lumps "sending" and "stuck or parked" into `outbox`, so "Sending your changes first. The refresh follows." was a promise nobody keeps while a write was stuck. Pass the extra fact (`stuckCount`) to the pure helper as an OPTIONAL argument so old callers and tests keep their meaning, and treat anything that is not a positive finite number as "none".
10. A lint run over whole changed files is mostly old noise (960 hits, 17 on added lines, 1 false positive for `!==`). Filter to the added lines first (`git diff -U0`), then spend the time on how the new code meets its neighbours.
11. A text inside a `RowLayout` with `elide` and no `Layout.maximumWidth` never elides (the layout gives it its full implicit width). Cap it, and pin the cap with a wiring rule because Node cannot lay it out.
12. Parallel branches claim the same next skill number. Read `SKILLS-INDEX.md` on `main` before numbering and again on rebase (this branch was renumbered 152 -> 156 -> 159).
13. A flag that means "once per request" must be cleared where a request STARTS, on every path, not only on the path that happens to wait. `_wantRearmed` (one retry per discarded refresh) was cleared only in the wait branch of `_request`, so after one retry cycle every direct run lost its retry for the rest of the session and a manual tap ended in a "could not be updated" toast. L4a wrote a test named "a new trigger starts fresh" whose assertion was `equal(flag, false || flag)`, true for any value, so the gap was green for a month. Grep the tests for `x || x` shapes and for assertions that compare a value with itself; a test that cannot fail is worse than none. (PR #186 review 2.)

## Skill 160: A compare-and-swap `before` must be the exact image the server holds, never a rebuild of the local copy; log a delete only when the server acked it; keep a transient status out of the layout

PR #186 device test (2026-11-10). A hand edit in the Firestore console made every write of one order answer 409 for ever. Rules:
1. When the server deep-compares `before` with the stored doc, `before` must be the decoded stored doc itself. A copy rebuilt through a normaliser (recomputed totals, dropped unknown keys, filled defaults) equals the stored doc only while the doc happens to be in that shape. Any hand edit, older build or extra field breaks it, and the retry rebuilds the same wrong value, so the conflict repeats for ever. Hold the server image per record and fall back to the rebuild only when none exists.
2. Feeding the server's `current` back through the same rebuild does not heal it (rule 1). Store `current` raw as the next base.
3. Take the snapshot BEFORE any in-place normalisation (`_normalizeOrders` fills defaults on the object it is given), as a deep copy; hand out copies so a caller that edits its `before` cannot damage the base.
4. A refresh builds its bases in a private buffer and swaps them in with the list on commit; a refused or failed refresh keeps the old ones.
5. Make the base unable to outlive a list it did not see: route every internal write of the list through one setter and drop all bases in `onXChanged` for any other write. Tests that seed the singleton then cannot leak a stale base into the next test.
6. The same question for every store: does the stored doc equal its own rebuild? Products got away with it only because nobody had edited a stored doc by hand; this is a follow-up, not an assumption.
7. Write an Activity entry for a delete when the server acks it (`Gateway.mutationApplied`), never at tap time: the optimistic local delete is undone on a refused delete, the log entry cannot be. Drop the pending entry on a conflict, a parked-write discard and a clear.
8. Prove such a fix against the REAL server compare: run the store's real function bodies in a vm and the real `_deepEqual` from `gatewayLogic.js`, include a control that shows the old rebuild really differs, and add a property test (random hand edits, refreshes, edits, deletes): "a conflict never repeats without a new hand edit".
9. A status that matters for seconds does not deserve a row in the layout. Put the control in the header actions (ghost, muted), show the text in a non-modal Popup anchored to it, arm it only by the user's own tap (an automatic refresh must stay silent), keep it while the job is busy and hide it a few seconds after it settles; no ticking timer while nothing is shown.
10. A control that is tappable while the state is "offline" or "too soon" must still answer: let the existing toast answer, do not disable the control silently.

## Skill 161: Put every decision of a Felgo view into a pure view-model with flat rows, update a list in place, and give a shared component an opt-in that a grep pins as the only user

**Built in picker slice S2, 2026-11-04 (a sheet the sandbox cannot load).** `qmltestrunner` cannot import a Felgo component, so any decision made inside `ProductPickerSheet.qml` would have been untested until a device.

Rules:
1. Add the layer the design forgot when a view would otherwise decide something. The design named one geometry helper; the sheet would still have decided which rows show, what the empty list says, whether the draft is still valid after a refresh and whether Add is allowed. `PickerSheetModel.build` returns all of that from plain inputs, so 28 Node cases and a seeded monkey cover it, and the QML file is left holding state and painting.
2. Make the view-model rows flat: strings, numbers and booleans only, every key always present. A `ListModel` fixes its roles from the first row, so a missing or differently typed key breaks the delegate on the first row that differs. A test lists the keys and the types, and a wiring test requires the row component's `required property` names to equal those keys.
3. Update a list in place when the same items are listed in the same order. Assigning a new JavaScript array to a `ListView` model resets the scroll and recreates every delegate, so a stepper tap would jump to the top. A pure `sameOrder(prevIds, rows)` decides; scroll to the top only when the person changed the search, a chip or a toggle.
4. A delegate role must not be called `enabled`: `required property bool enabled` collides with `Item.enabled`. The role is `canAdd`; a wiring test pins it (Skill 78 already says a delegate with any `required property` has no implicit `index` or `modelData`).
5. An opt-in property on a shared component needs a default that changes nothing and a grep test that names every user. `BottomSheet.scrollBody` and `guardClose` default to the old behaviour, two `Binding` items act only under `when: !root.scrollBody`, and `WIRE-04` fails if any other file sets either, so "the other 20 sheets are unchanged" is a check, not a claim.
6. To intercept every close path, count them: the X, Cancel, a tap outside (the `Popup`'s own `CloseOnPressOutside`, which cannot be intercepted, so the policy becomes `NoAutoClose` and the overlay forwards the tap), Escape and the Android Back key. All go through one `requestClose()` that checks `busy` first. The Back key is the one that cannot be proven without a device: say so in the docs and the checklist.
7. A control that edits a number must show what the model decided, not what was typed. Clamp in the model, then re-sync the field synchronously after the signal; skip the re-sync only for a blank or already equal field, or the person cannot clear the field to retype.
8. A mutant list is only as good as its patterns. The runner reported six "NOT FOUND" lines as survivors; those are not kills, they are broken mutants. Check that every `from` text occurs in the file before trusting the count. First run 62 of 80 killed; the 18 survivors were 5 test gaps (an exact "0" label, text on an enabled row, a string number coerced by `<=`, an exact boundary, a flag on a disabled row), redundant guards that were deleted, and one fallback that became a function so a test could reach it.
9. Delete a guard a mutant proves redundant only after reading why: `enabled` already means `maxQty >= 1`, so `inDraft > 0` next to `inDraft >= maxQty` adds nothing; but the `enabled` itself is observable, and a test now pins it.

10. A control that hands something over must latch at the tap, not at the close. A sheet fades out and its Add button stays live, so a second tap sends the plan again; the receiver's order already holds the first adds, so the second plan becomes a bump of every line by the same quantity. Set the latch before the signal, disable the button on it, return early from the close paths, and clear it on `closed` AND on a reopen that never saw `closed`. Found in the #187 review sweep (F1); WIRE-11, 12, 19.
11. Never assign an equal new array to a model property that feeds a `Repeater`: it rebuilds every delegate (the chips flickered and lost their scroll on every tap). Compare first (`Model.sameList`) and keep the old array. WIRE-17.
12. When a list is updated in place, set only the rows that differ (`Model.changedRows`), not every row: a tap changes one row, and a catalog has thousands. Return every index when the lists cannot be compared, so a stale row is impossible. Prove it with a monkey that patches only the changed rows and compares to the full new rows (SHEET-30).
13. A custom control built from a `Rectangle` and a `MouseArea` has no accessibility action: give it `Accessible.onPressAction` and `onToggleAction` that call the same function as the tap (FailedTileOverlay does the same), and keep one function that changes the state. WIRE-18.

14. A search box over a big list takes the query at once and rebuilds on a pause (150 ms `Timer`, `restart()` per key): the query must be current for anything that reads it (Add, a chip), Clear and close must act at once (`stop()` then rebuild, or `stop()` in the reset), and the trigger checks `_live` (never `opened`, rule 17). WIRE-20.
15. A row with a quantity names the unit everywhere the number is read (price, pill, on-order label, the field's accessible name); the model defaults a blank or non-text unit to the store's default, so no number is ever bare. SHEET-31, WIRE-21.

16. A helper function in a Node test file that is NOT inside the `QML-PRELUDE` block does not exist in the derived QML twin: the Node run is green and CI's `qmltestrunner` fails with a ReferenceError (4 tests failed on `b198ee7` this way). `pickerTwin.js` now throws when a copied case uses such a helper. After editing a Node test, a green Node run proves nothing about the twin's scope.

17. `Popup.opened` is true only after the enter transition and false again as the exit starts. Never build a view's content or gate its refreshes on `opened` or `onOpened`: the sheet slides up empty. Build on `aboutToShow`, keep your own `_live` flag between `aboutToShow` and `aboutToHide`, and make the rebuild itself a no-op when not live or already committed. From a derived type use a `Connections { target: root; function onAboutToShow() {} }`, because `onAboutToShow:` replaces the base type's handler (BottomSheet's slide-up). Reset in that handler, not only on `closed`: a reopen during a fade never saw `closed`. WIRE-19, 22, 23.
18. A custom control that paints a standard control inside another tappable item (a `Switch` inside a row with a `MouseArea`) must switch the inner one off for input and accessibility: `focusPolicy: Qt.NoFocus` and `Accessible.ignored: true`, or screen readers get a second unnamed stop and a key press changes state behind the owner's back. WIRE-24.

**The check:** for every Felgo file, list each `if`, ternary and comparison in it and name the pure function and test that owns it; for every `ListView`, name what keeps its scroll position on a data change; for every opt-in on a shared component, grep its users.

## Skill 162: Wire a dialog to a tested sheet through one pure apply-and-check helper, re-read at the commit, and run the glue's real text in a sandbox

**Built in picker slice S3, 2026-11-11 (New Order wired).** The sheet already decided what rows show; what was left was the dialog's side: how much may really be added now, at what price, and whether the order can still be completed. Doing that in `NewOrderDialog.qml` would have left money and stock rules where nothing can run them.

Rules:
1. Apply a plan through a pure function that re-reads each product at the commit (`NewOrderPicker.applyPlan`). The plan was made from an earlier moment; clamp to what is left now, refuse what is gone or sold out, and RETURN what was skipped so the dialog can say so (a toast: it draws above dialogs and cannot be off screen, unlike a label at the bottom of a scrolling body). Treat "add" and "bump" by what the order holds now, not by what the plan called it, so a stale plan never makes a duplicate line and two entries for one product never exceed the stock together.
2. A new line needs every field the order math reads. A product with no valid selling price used to become a line with an undefined price and a NaN total. Refuse it at the add (zero stays allowed, it was always possible) and report it.
3. An optional early-stop hook is absent means no check, and PRESENT means fail closed: a throw, a non-function, junk or a missing `ok` all refuse, with the hook's words when it gave any. `PickerSheetModel.build` runs it only after the cheap gate passed, once per build. SHEET-32..40.
4. A size check judges size only, with the real planner. `opsCheck` calls `CompletionPlan.build` with stand-in hooks and refuses only on `too-many-ops`; a stock shortfall must not hide an oversize order (`clampStock: true`, NOP-22, the one real mutant survivor) and must not refuse an unrelated pick. Never copy the limit. Pin the stand-in to the real builder by source (NOW-11), so a change to `buildSaleDocs` fails a test instead of the count.
5. A refresh counter needs a counter on EVERY input. A plain property list (`_pendingMints`) has none, so a mint that lands while the sheet is open would not show the product again: add one (`mintRevision`, ticked by `on_PendingMintsChanged`). Hand the sheet the SUM of monotonic counters: it changes exactly when one term does. Check that derived state (`syncStates`) is refreshed synchronously before the sheet's deferred rebuild.
6. Reading source proves names, running proves glue. NOW-14 and NOW-15 evaluate the dialog's real `_pickerHooks` literal and `_applyPicked` body in a `vm` sandbox against the real helpers and the real sheet model. Objects from another realm need `plain()` before `deepEqual`.
7. Deleting code can break a pin that read it. `W-20` in `restockWire.test.js` matched the deleted combo loop; only the whole `functions` suite showed it, not the picker files. Run everything before pushing.
8. Close what you open. A modal opened from a sheet is closed by that sheet's `onClosed`, so a forced close (sign-out, lock) never leaves it over nothing.
9. A new allow-listed use is changed on purpose, in the same PR: the dormancy tests (DORM-01, WIRE-15) named the files allowed to mention the sheet; S3 adds the dialog and its helper there, and NOW-09 pins that Edit Order still does not use it.
10. Shape a message for the surface that shows it. A toast pill is one line of about 40 characters and does not wrap: read the host component before choosing a toast, keep the text to one name and a count, and pin its length with a monkey (NOP-27). Node proves the words, not that they fit.
11. Count only positive quantities when computing what is left, as `CompletionPlan` does (NOP-25); a stray negative line must not free stock, and a bump must never turn a bad quantity into NaN.

**The check:** for the dialog, list every place it changes the order and name the pure function that owns the quantity, the price and the stock formula; for every hook it hands a sheet, name the store call and the counter that makes the sheet re-read; for every early-stop check, say what it does when it throws.

## Skill 163: Build a report over an append-only ledger from the ledger alone, in half-open periods, streamed, with the mutable document as a cross-check only

**Built in P1 S4a, 2026-11-11 (`functions/lib/stockRegisterMath.js`, `computeStockRegister`).** The stock register (CGST 56(2)) is a read model over `stock_movements`. The traps were all about what the number is derived from, not about arithmetic.

Rules:
1. Derive every balance from the ledger rows. `opening` is the sum of rows before the period, never "current stock minus the rows since": that is cheaper, but the first stock change without a row makes the register silently wrong, and a report that trusts the mutable document is not an audit trail. Use the document only as a cross-check (`reconciles`) and show the disagreement instead of hiding it.
2. Periods are half-open `[from, to)`. An inclusive `to` counts one instant in two adjacent periods; test the boundary row on both sides and test that two adjacent periods chain (closing of one = opening of the next).
3. Time bounds cross the network with an explicit offset (or epoch ms). A date-only or offset-less string is refused (`invalid-window`): the server would read it as UTC and move every boundary by 5.5 hours for an Indian phone.
4. Fold the ledger as a stream: a pure accumulator with `add(row)` and `finish(refs)` keeps memory at O(products) while the handler pages the collection, and the same object serves the batch tests. A ledger only grows, so `readAllPaged` (everything in memory, fine for `computeAnalysis`) is the wrong shape here. Put a row cap on the stream and answer 413, not a timeout.
5. Count what you skip. Rows that cannot be classified (no product, unknown kind, bad quantity, a quantity against its kind's direction, no time) are left out of every balance and reported by reason in `counts.skipped`; the cross-check then exposes the gap. Never fail the whole report on one bad row and never fold one in silently.
6. Float noise needs a rounding step that also normalises `-0` (`Math.round(-1e-12 * 1e9) / 1e9` is `-0`, and `assert.equal(-0, 0)` passes while `Object.is` does not). The first mutant run left this one alive until a test used `Object.is`.
7. Adding a read endpoint is a rules review too. The role gate on the endpoint (staff refused) does not protect data the rules let every member read directly. The gap was written into KNOWN-ISSUES the moment it was seen (S4a) and closed in follow-up slice 3: `isLedgerReader` in `firestore.rules` mirrors `REGISTER_ROLES`, a guard test parses both lists so they cannot drift, and the rules test matrix covers each role, suspended, bad role docs, outsider, anonymous, another tenant, list vs get, and a regression that the three other ledger collections stayed `isMember`. When you narrow one collection, ADD a guard that the siblings did not change and write the sibling's own exposure as a new KNOWN-ISSUES item instead of widening the slice.
8. Reads are billed per document. State the cost of a full scan in the design, make the client fetch on demand only, and name the way out (a running balance written in the same transaction) before volume forces it.
9. Every new endpoint goes into the `HANDLERS` list of `index.handlers.membershipAuthority.test.js`; the identity matrix then runs against it for free. The handler harness cannot test an OPTIONS preflight (the mock never ends the response), so do not write that case.

10. (PR #193 sweep) `Date.parse` ROLLS impossible dates over: `2026-02-30T00:00:00Z` is 2 March, `2026-04-31` is 1 May, `T24:00:00` is the next midnight. A regex for the SHAPE of an ISO string is not validation. Range-check every field and the day against the month and the leap year (use `setUTCFullYear(y, m, 0)`, not `Date.UTC`, which maps years 0-99 to 19xx), and test it with a monkey run against a Date round-trip oracle. A silently moved period boundary is a wrong statutory report with no error.
11. (PR #193 sweep) A scan needs its own time budget BELOW the platform timeout. A row cap is not a time cap: 250 000 rows at 500 per page was 500 sequential reads, near the 120 s limit. A platform kill sends no JSON and no CORS headers, so the app sees "no answer". Check the clock before each page, answer a coded 504, and pin budget < timeout - 10 s in a guard test. Bigger pages (1000) halve the round trips.
12. (PR #193 sweep) Resolve the caller (membership lookup) INSIDE the handler's `try`. An async handler that throws before its `try` is an unhandled rejection: no answer at all. Test it by making the doc read throw (a `Proxy` over `mockState.docs`), no harness change needed.
13. (PR #193 sweep) `OBJECT[userValue] || fallback` is not a safe lookup: `"constructor"`, `"toString"`, `"__proto__"` are truthy keys of every plain object. Use `Object.prototype.hasOwnProperty.call`. `scopedDb` had it in every handler since the env split.
14. (PR #193 sweep) Check a test plan's device steps against what the app can do TODAY: steps 8 and 20 asked for a staff login that cannot be created (`provisioningAvailable` false). Mark them BLOCKED with the reason instead of leaving an unrunnable step.
15. (follow-up slice 2) A ledger that must stay readable after its subject is deleted needs a SNAPSHOT of the subject's label on every row, written by the same code that writes the row (`movementLogic.nameFor` picks it in ONE place; the four writers only pass the documents). Omit the field when the label is unusable (Firestore rejects `undefined`, a blank would hide a real label), pick the latest by time with a deterministic tie-break so page order never changes the answer, and let the live document's label win while it exists.
16. (PR #195 review) A cheap pre-check (`count()`) must have its OWN timeout, shorter than the work it protects (`REGISTER_COUNT_TIMEOUT_MS` 15 s against a 100 s scan budget): a hang there runs into the platform timeout and the client gets a bodiless 504. On timeout treat it like a failed count: one structured `logger.warn` (message and code, not the raw error object), then run the real scan, whose own cap stays the backstop. A name cap must not cut a surrogate pair (`cleanProductName` drops the orphan half), or the wire turns it into U+FFFD.

**The check:** for a report over a ledger, name the source of each figure (rows only?), the period rule at both ends, the memory shape (stream or load), what happens to a row it cannot read, the cost per request, and who can read the raw rows without the endpoint.

## Skill 164: A step that creates something must not run before the confirm that needs it; take a structured value, not an overloaded string, and let a limit have exactly one source of truth

Atomic-ops R5a, 2026-11-10. The Restock sheet's inline "add new party" button created the supplier (a separate number mint and a separate write) when it was tapped, before the person confirmed the restock. Cancel, or a refused restock, left an orphan supplier and a burned number: the bug the operation exists to remove, sitting inside the one consumer that already used it.
Rules:
1. List every button in a dialog that WRITES before the final Confirm. Each one is a hole in "one tap, one transaction". The fix is to hold the intent in the dialog (a typed name) and let the operation create it; the button becomes "Use" and says in a hint that nothing exists yet.
2. Match against the list at the TAP, not when the name was typed: another device's supplier may have synced meanwhile. Match ignoring case and padding, and never create the duplicate the person did not mean.
3. An overloaded string cannot carry its own type. `party` was an id when it started with `SUP-` and a name otherwise, so a new supplier typed as "SUP-Foo" would have stored an id that exists nowhere. Take `{ id }` or `{ newName }` and keep the string form only for the callers that already exist. Test the ambiguous input on both forms.
4. A limit has ONE source. The reason was cut at 500 characters in the ledger row by `StockMovements.make` and kept whole in the batch note and the purchase row: one restock, three reasons. The field limit now equals the server's `MAX_REASON`, and a test pins the helper's constant, the client mirror and the server's constant equal.
5. Put limits in the input layer for the better text and leave the planner's own check as the backstop; then the backstop's test must reach it another way (a huge product name) instead of being deleted.
6. A guard that listed only `function` exports (`RD-2`) would call a missing `var` constant a false alarm or miss it. A QML binding to an undefined constant is `undefined` with a warning, not a crash. Make the guard accept both, and read constants through the same guard.
7. A mutant that survives can mean redundant code: an index range check made redundant by the `typeof` check behind it survived as an equivalent mutant, so the check was deleted instead of tested.
8. Review sweep of PR #191 (same branch): a parser built on `Number()` accepts hex, binary, octal and exponent forms. For money typed by a person, match a plain-decimal pattern first and treat everything else as junk. A test that lists the junk strings is not enough; a seeded monkey that checks "NaN, -1, or a value the strict pattern accepts" catches the next literal form.
9. Review sweep: a limit on NEW input must not reject an EXISTING record that already breaks it. Match the known supplier first, then apply the length limit, or the person is pushed into creating a duplicate.
10. Review sweep: every button that only HOLDS a value (here "Use") has a twin failure: the person types and taps the final Confirm instead. Refuse with a message in the final handler when the staging field still has text; never drop it and never auto-apply a half-typed value.
11. Review sweep: a line that previews what a tap will do must read the same source the tap reads. The stock line read the committed SpinBox `value`, Confirm read the typed text. And a control that shows typed-but-uncommitted text keeps it when the same value is assigned again, so a reset must move the value away first.
12. Review sweep round 2: a name that is used for storing and for matching needs ONE spelling function applied to both sides: NFC, zero-width characters out, whitespace runs folded, trimmed. Without it a decomposed accent makes a duplicate and a zero-width-only name is a supplier nobody can see. Test the function as a fixed point (cleaning twice changes nothing) with a seeded monkey.
13. Review sweep round 2: money stored by one path must be rounded the way the other paths round it (the purchase total was raw `qty * cost`, orders round to 2 places). When the fix multiplies by 100, guard the overflow: `x * 100` can become Infinity where `x` was finite, and JSON turns Infinity into null.
14. Probe with the real planner and server BEFORE writing the finding: five of the nine defects of this sweep were found by one 40-line Node script feeding odd inputs through `makeInput`, `RestockPlan.build` and `applyOperation`, not by reading the code.
15. Review pass 3: QML's JavaScript engine refuses ES3 future reserved words (`long`, `int`, `float`, ...) as names although Node accepts them. One such name stops the WHOLE .qml file from compiling: CI shows a single `compile()` failure and none of that file's tests run (PR #191: `var long` in `tst_RestockFlow.qml`, 24 test functions silent). Node cannot see it, so `qmlReservedWords.guard.test.js` reads every QML and helper file in the fast Node job. Prove a guard by running it on the broken tree first: it must fail on exactly that line and nowhere else.
16. Review pass 3: when a change moves a limit or a rule, grep the tests of the OLD behaviour in EVERY suite, not only the one you work in. R5a made `restock` refuse a reason over 500 characters; `tst_InventoryStore_movementKinds.qml` still expected the old cut, it is QML-only, so the Node suite stayed green and only CI said so.
17. Review pass 3: do not strip the zero-width joiner (U+200D) or non-joiner (U+200C) from a name. Hindi, Malayalam, Persian and others need them to be spelled and drawn right. Store the person's spelling (NFC, spaces folded), strip only what means nothing (U+200B, U+2060, U+FEFF), and leave the joiners out of the MATCH key only. Write invisible characters as escapes or `String.fromCharCode`, never as literals: a regex with an invisible character in its class cannot be read in a review.
18. Review pass 3: when the QML twin cannot run here, read each of its new tests for QtTest and engine pitfalls before CI does. `compare` on Infinity is fuzzy (use `verify(a === b)`); a feature the engine may lack (`String.normalize`) gets its own availability test, and the assertion that depends on it is guarded, so one clear failure shows instead of a mystery.
19. Review pass 3 (option A): a thing created only INSIDE a queued operation (a new supplier in a restock) is invisible to the local stores until the server answers, so a second tap cannot see it. Decide from the STORED queue (`OutboxStore.items`, survives relaunch) through a pure helper (`RestockFlow.queuedNewSupplierClash`), not from a second in-memory list that can drift from the queue. A known entity is never held, and a hold must end by itself when the item leaves the queue. Test it three ways: the helper in Node (spelling variants, JSON round trip, differential monkey), the real `restock` body in the vm rig with an outbox fed by the fake Gateway, and the QML twin.
20. Review pass 4 (Android launch crash): a QML property name must be one Qt really has, and it is checked against the Qt docs, not remembered from another toolkit. `maxLength` is QLineEdit; a `QQC.TextField` has `maximumLength`. An alias to a missing property is a COMPILE error: the file fails, every file that uses it fails, and when that chain reaches `Main.qml` the app exits at launch. CI cannot load Felgo components, so no QML test sees it and a test that pins the wrong name makes it worse. Guard: `functions/test/qmlAliasTargets.guard.test.js` (every `property alias x: id.prop` must be a (type, property) pair listed in `ALIAS_OK`, no `maxLength` anywhere, every import path has exact letter case because Android is case-sensitive). When something crashes at launch with no log yet, read the files on the startup path for NAMES (aliases, assigned properties, handler names), not only for imports: imports were already clean.


## Skill 165: Close a class of bug with one helper, give it a table-driven test over every handler, and pick each handler's failure code by what the CLIENT does with it

**Built in the P1 S4a follow-ups PR, 2026-11-11 (`deriveContextSafe`, `functions/index.js`).** Ten HTTP handlers resolved the caller before their own `try`; a transient Firestore error there was an unhandled rejection (no JSON, no CORS headers). The fix is small. The traps were in choosing the answer and in proving it covers every handler, including the next one.

Rules:
1. Fix a repeated bug once, at the choke point (`deriveContextSafe` returns the context, `null` for a refusal, or the frozen `CONTEXT_FAILED` sentinel), and let each handler map the sentinel to ITS OWN existing error code. A shared helper must not invent a vocabulary the client has never seen.
2. Choose the code by reading what the client does with it. `StuckWrites.noteFailure` parks a write FOR GOOD only on `write-rejected`; every other JSON 5xx retries. A failed membership read says nothing about the request, so it must never map to a terminal code (`classifyWriteError(e)` would do exactly that for gRPC `PERMISSION_DENIED`, so the write handlers use the fixed `write-unavailable`). Pin it with a guard that no `CONTEXT_FAILED` line names `REJECTED`.
3. Tell three outcomes apart in the type, not by convention: refused (403), failed (500), allowed. A helper that swallows the error into `null` turns an outage into "you are not a member" (a mutant proves the table catches it).
4. Prove coverage with a table, not an example: every handler x every failing read (first read, second read, all reads) x non-Error throws, asserting status, exact body and ZERO side effects. Add a guard that counts call sites in the source and fails when a new handler is not in the table. Tests that assert "nothing was done" need the harness call logs cleared first: they leak between tests in one file.
5. A `Proxy` over the in-memory docs whose `get` throws is the cheapest way to simulate a failing read; throw by key (`users/`, `/members/`) to hit each step separately.
6. Say what you did NOT change and why: `computeStockRegister` keeps its own inline try because it also wraps `scopedDb`, and it logs with `console.error`, so the table skips the log assertion for it, with a comment.
7. (CI, 2026-11-12) Narrowing a read in a collection's own `match` block does NOTHING while a wildcard `match /{collection}/{docId}` also allows it: Firestore grants a request if ANY matching rule allows it. D-R1 shipped `isLedgerReader` on `stock_movements` and the wildcard still let every member read it; only the emulator job (two failing cases) showed it, the Node guards had passed because they only read the specific block. Carve the name out of the wildcard read (`collection != 'stock_movements'`) and pin the carve-out with a guard that reads the WILDCARD block (SRG-08e). A guard for a rules change must check every block that can match the path, not just the one you edited.
8. (PR #195 review) A choke-point helper covers only the call it wraps. After applying it, list EVERY `await` that runs before a handler's own `try` (walk the AST with acorn in a scratch folder; do not add it as a dependency). `uploadProductPhoto` still had three: the idempotency read, the replay's product read and the preflight read. They now sit in one `try` answering `write-failed` (nothing was written, so the client retries). The membership table never found them because it fails the context reads only; RD-U1..U7 fail the reads of THAT handler by key (`/audit_log/`, `/inventory/`).
9. (PR #195 review) Test a timeout with `t.mock.timers.enable({ apis: ["setTimeout"] })`, never a real wait, and give the test its own `{ timeout }`: if the code under test loses its timeout the test must FAIL, not hang the job (SRH-34..37 under a mutant fail in seconds). Let the handler reach the hung call with `setImmediate` (not mocked) before `tick`, and tick 1 ms short of the limit to prove it does not give up early.

**The check:** for any "resolve the caller" step, name what the client does with each possible answer (refused, failed, terminal, retry) and which of them each handler can now return when the lookup itself throws. For any rules read change, list every `match` that can cover the path and say which ones you carved out.

## Skill 166: Put a derived feed row inside the transaction that causes it, stamp who and when on the server, and open an entity to ONE operation type instead of to every endpoint

**Why:** the feed row of a restock was a client PUT after the answer: lost if the app died in between, written twice by a replay, and its actor and time were whatever the phone said (a wrong clock pins a row on top of the feed for ever).

**Rules:**
1. A row that exists because an operation happened belongs INSIDE that operation's transaction. Then "applied" implies "feed row exists", a replay returns the same stored row, and a rejection leaves no trace.
2. Give the new entity its OWN map (`OPERATION_ONLY_ENTITIES`), restricted by operation type and by action. Never add it to the shared `ENTITY_COLLECTIONS`: five other endpoints read that map, and one line there silently opens the collection to all of them. Pin it with a guard that every other validator answers `unsupported-entity`, and that only one file names the collection.
3. The client sends the SHAPE, the server owns the FACTS: refuse any extra key (do not ignore it), then stamp the caller and the server clock. Test the stamping on `applyOperation` alone too, with a doc that skipped validation (B-11): a mutant that let the doc's own `actorUid` win survived the validator tests until that case existed.
4. A value only the transaction knows (the stock after this delta) is a named token the server fills (`{{$stock}}`), with a character no bind name can contain, a validation that an earlier op provides it, and the same token reserved in the planner so typed text can never equal it.
5. Cosmetic text is CUT by the planner (never split a surrogate pair), never refused: a valid restock must not fail for a long product name. The server still enforces the cap.
6. When an answer can come from an older client's queue, keep a clearly marked legacy fallback for ONE release (`shortcut:` comment, KNOWN-ISSUES entry), written so the new path and the old path can never both fire (`!out.activity`).
7. Deploy order is part of the design: a new client against an old server is a terminal 400. Say "functions first" in the PR, the test plan and AGENTS.
8. Run the hand mutants on the stamping and the shape rules, and read the survivors: one survivor is one missing test.
9. (CI, 2026-11-12) Adding an op to a plan changes every test that counts ops, and the QML twins are invisible to the Node run: CI showed 4 red QML cases (`tst_InventoryStore_restock` x2 and `tst_RestockPlan` monkey still expected 4 or 6 ops; `tst_ActivityLog` assumed a newer row at an EQUAL timestamp goes first, it goes after). Before pushing, `grep -rn "ops.length\|mint,mint" tests test/e2e` for the plan you changed, not only the Node tests, and give a test row a strictly different timestamp when order matters.
10. (PR #197 review, 2026-11-13) A rule the design states in PROSE must be a validator line with a test: "one row", "names the product this operation changed", "the token is for the subtitle" were all in the design and in comments, and none was enforced. Method before approving a new operation entity: write the hostile bodies (two rows, a row about another product, the token in another field, a literal id, a wrong op type) and run them through the REAL `validateOperationRequest` + `applyOperation` on the strict fake DB. Whatever is accepted that the design says is not allowed is a finding. A probe script takes minutes; reading the code did not find these three.
11. A rule that flips an older assertion on purpose (A-7's "no delta needed") says so in the test, the commit and the test plan: a flipped assertion is a decision, not an accident. Check every hand mutant for EQUIVALENCE before counting a survivor (`earlier.concat([])` survives because it is the same code).
12. Pin the SHAPE, the COUNT and the SUBJECT of a server-written row. Leave the ID alone only while another writer (the rules allow-list) can write the same collection anyway: pinning it earlier couples the server to the client's bind name for no added protection (KNOWN-ISSUES 30).
13. (PR #197 sweep 2, 2026-11-13) A cap proved on a TEMPLATE is not a cap on the STORED text: any token the server expands (`{{$stock}}`, minted `{{batch}}` ids) can grow the string after validation. Prove the cap again where the text is finalised, and test both sides of the boundary (exactly the cap kept, cap + 1 refused). Probe with the largest legal template and the longest legal value. A helper that is callable without validation (`applyOperation` alone) must refuse a bad doc, not throw inside the transaction.

**The check:** for a derived row, answer (a) what happens if the app dies right after the answer, (b) what a replay writes, (c) who decides actor and time, (d) which other endpoint can now reach the collection.

## Skill 167: Wire a second dialog to a shared helper with an optional hook, apply the plan in place by row index, and read the live rows

**Built in picker slice S4, 2026-11-12 (Edit Order wired).** New Order's rules were already in `NewOrderPicker.js`. Edit Order differs in three ways that are about money: its stock formula depends on the saved status, a completed order's re-added line keeps its booked tax, and its lines live in a `ListModel` whose rows carry tax, discount and price the picker must not touch.

Rules:
1. Reuse the money invariants, do not copy them. Add ONE optional hook to the shared function (`lookup.availableOf`) and keep the old path when it is absent; prove the old callers unchanged with the old tests plus tests for the hook (NOP-28..30: used, junk answer refused, absent or non-function ignored) and a parity run of seeded plans through both entry points (EOP-26). A throwing or non-number hook answer is 0: fail closed.
2. Decide the stock formula by the order's SAVED status, never by an editable control. The status combo changes while the person edits; `_orderStatus` is what the order held. Any status that is not exactly `completed` takes the stricter formula (EOP-05).
3. A completed order's units are already out of stock: available is on-hand plus the units held at completion minus the units held now. That makes the unchanged line show true on-hand, a returned unit available again, and a removed line free all its units for a re-add (EOP-03).
4. A rule that lives only in a QML handler is untested even when a test file seems to cover it: `tst_CompletedOrderTaxTimeOfSupply.qml` re-implements the booked-tax rule instead of calling it. Move the rule into a pure function (`seedOf`) and test that.
5. Apply a plan to a model IN PLACE and by row index: `setProperty(index, "quantity", n)` for a bump, `append` for a new row, one recompute at the end. Rebuilding the model from helper output drops every field the helper did not copy and rebuilds every delegate. Keep indexes honest: one picker line per row, a junk row becomes a blank line (`linesOf`, EOP-01, EOP-19). Pin that the apply function never sets price, discount or tax on an existing row (EOW-05).
6. Read the LIVE rows in every hook and at the commit. A delete button that recomputes later (`Qt.callLater`) leaves any cached copy stale for a tick. Keep a cached property only as the notifier for the sheet's binding (EOW-16).
7. A dry run is true only for the path that will use it. Pending and processing orders complete through `CompletionPlan` (capped); a completed order's edit goes through the legacy per-line chain, which has no cap, so the size check is always ok there and the cost is named, not hidden (S4-D2, KNOWN-ISSUES 29).
8. A refusal that needs the product again (to seed tax) must fail closed if the product left in between: refuse and report `gone`, never add the line untaxed (EOP-16, the second real mutant).
9. `extractFunction` finds the FIRST `function name(` in the file, comments included. A header comment that lists the public contract (`// function openFor(id)`) made it start there and run to the end of the file; it looked like an unbalanced brace and was misdiagnosed as one (KNOWN-ISSUES 33). Word such a comment without the keyword (`// openFor(id)`) and assert the extracted body is neither empty nor the whole file (EOW-19).
10. When a dead helper loses its last reader, delete it and pin both ends: the deleted names are gone (EOW-01) and the one remaining reader still reads the thing that was kept (the legacy seed reads `catalog`).
11. Changing an allow-list pin is part of the slice: NOW-09, WIRE-15, W-20 and DORM-01 named Edit Order as not using the sheet; S4 changes them on purpose, in the same PR, and EOW-10 pins the new exact list.
12. (PR #196 sweep) Two matchers for the same thing drift. The dialog matched the original line with `===` and the helper with `String()`, so a numeric id was booked by one and ignored by the other. Make the helper the ONLY matcher (`originalOf`) and have the dialog's old function call it; pin it with a test that RUNS the dialog's real function (EOW-17).
13. (PR #196 sweep) A rule stated on one path must hold on the other. The hook path floored the limit to whole units, the default path did not, and a fractional line in the cart leaked a fractional limit into `take` (NOP-31). When a function has a default and an override, run every invariant test through both.
14. (PR #196 sweep) A "nothing can throw" test must put junk INSIDE the container too: EOP-20 fed non-lists only, and a `null` row inside `lines` threw. Feed junk elements, not just junk arguments (EOP-29), and run a seeded monkey with fractional quantities and junk rows (EOP-30).
15. (PR #196 second sweep) A change detector written as `a !== b` calls a NaN row changed, because `NaN !== NaN`. `applyPlan` emitted a `set` for an untouched row whose quantity was NaN. Only a touched row can have a quantity above 0, so the test is `l.qty > 0 && l.qty !== before.qty` (EOP-31, EOW-19). Fuzz found it: 40,000 seeded random orders against five invariants (no input mutation, no duplicate append, finite price and tax, a set only adds, never above the limit) failed on this one only.
16. (PR #196 second sweep) A helper that only passes a call through to another helper is a facade nobody asked for: `EditOrderPicker.cartQty` and `.skippedNote` were deleted, the dialog imports `NewOrderPicker.js` and calls it. Do the delete and pin both ends (the dialog's two calls, and no such export left in the helper, EOW-19).

**The check:** for the dialog, list every way a row changes (stepper, remove, price, discount, picker) and which one recomputes when; for every number the picker decides, name the status it depends on and the field it reads; for every tax or price field of an existing row, show the test that fails if the picker touches it.

## Skill 168: Split a client-and-server feature so the SERVER half merges and deploys first, dormant, then every client slice is device-testable while its own PR is open

**Why:** PR #197 (R5b) carried a server half and a client half in one PR. Functions deploy only from `main` after merge, so Taher's device test of the open PR ran the new client against the OLD server and got a terminal 400 `unsupported-entity`, shown as "The server cannot accept this request" (KNOWN-ISSUES 33). Nothing was wrong with the code; the sequence was impossible.

**Rules:**
1. A feature that needs a new server capability is cut in slices whose FIRST slice is the server alone, additive and dormant: nothing in the app sends the new request, so the deploy cannot change behaviour, a revert is safe, and the approval can be given at once.
2. Prove "dormant" with a test, not a sentence: a guard reads every QML and helper file and fails if the new op type's name appears (AP1 G-1). The slice that wires the client DELETES that guard in its own diff, which makes the switch-on visible in review.
3. The ops the server accepts and the ops the client plans are checked against each other in Node: the client planner runs against the REAL server validator, so "the client plans what the server accepts" is a test. The server slice therefore needs no per-op-type shape check (D-AP-6): a second source of truth deployed in lock-step is a second place to drift.
4. Tie every per-opType allowance to ONE table and derive the lists from it (`ACTIVITY_KIND_BY_OPTYPE`, `opTypes: Object.keys(...)`). Two lists that must agree will one day not.
5. A rule that WIDENS an older rule (the feed row may now be written by two op types) leaves the older rule byte-identical and pins it with a regression case (V-12), and the old assertions that said "restock only" are flipped in the same commit with a name that says why.
6. Reuse the engine, do not extend it: the `product` counter is ONE registry entry; the id substitution, the collision probe, the heal, the replay marker, the rollback-without-a-trace and the ledger derivation were all proven by earlier slices and are re-proved here only through the new shape (B-1..B-15).
7. When two writers share a counter doc (the server mint and the client's single and bulk mints), extend the drift guard to pin BOTH client minters and mutation-test the guard (5 new mutants).
8. A known hole that is not this slice's job is written as a test that pins today's behaviour and says so (K-1: a non-numeric stock leaves no ledger row; `recordMutation` has the same hole), so the day it is fixed the test flips on purpose.
9. Deploy order is part of the design: server first, client later, and the PR says which slice a device test belongs to.
10. An id derived from a COUNTER number is only as unique as the counter. When a counter can be damaged and re-seeded (here any member can write it) and the rows derived from it outlive the thing they describe (history of a deleted product), a deterministic id turns "never overwrite" into a permanent 409 on every retry. Derive such ids from the operation as well (its nonce), and pin the dead end as a test before the planner is built (K-2). Same for typed text that goes through a substitution grammar: neutralise the delimiters where the text is built (K-3).

**The check:** can the server half be merged and deployed with the app untouched, and would a revert change nothing a user can see? If not, the slice is too big.

## Skill 169: Mirror an apply-time refusal as a disabled row reason with an optional hook, and dry-run a Node E2E offline before CI

Learned in picker S5a (2026-11-15). Plan `docs/superpowers/plans/2026-11-15-product-picker-v2-s5a-no-price-and-e2e.md`.

1. **A rule that refuses at apply time is a bug in the UI until the row says so.** `applyPlan` refused a new line with no price, but the sheet showed the row addable: the person tapped Add and got a toast. Fix by giving `classify` the same question, not a copy of the answer: an optional `hasPrice(p)` hook the dialogs fill with `NP.priceOf(p) !== null`. The helper stays store-free and cannot drift from `applyPlan`.
2. **An optional hook defaults to "not checked", a present hook fails closed.** Absent: skip. Present and not truthy, or throwing: disable. Pin both (PICK-36, 37, 40) and pin that each dialog still supplies it by counting hooks (NOW-03, EOW-03 say seven).
3. **Mirror the refusal at the same scope.** `applyPlan` refuses only a NEW line, so the reason applies only when `inOrder === 0`; disabling a bump would stop a person finishing an order whose product lost its price afterwards. Precedence: hidden, out of stock, no price, order full.
4. **A new allow-list pin will fail on your own new test file.** `DORM-01` lists every file allowed to mention the picker helpers; add a new test or E2E file to it in the same commit.
5. **No emulator, no excuse to skip the E2E dry run.** Put a throwaway `--require` hook in /tmp: stub `firebase-admin/app` and `firebase-admin/firestore` with the repo's strict in-memory double (`get/set/update/delete`, `listDocuments`) and replace `global.fetch` with the REAL `validateOperationRequest` + `applyOperation`. It proves the client logic and the operation shapes; it does not prove Firestore semantics, say so.
6. **Clean up everything the real server writes, not just what you seeded.** A completion also writes `audit_log` rows and one `stock_movements` row per stock change, keyed by the request id. Delete them by the request-id prefix, and make the hook print leftovers on exit to prove it.
7. **Commit and push after code and tests, before docs.** A chat turn can end at any tool call; the docs are the part that can be redone from the branch.


## Skill 170: Two readers of one value must share one rule, and a sweep tests the SHAPES the rule is for, not the happy product

Learned in the PR #200 sweep (picker S5a, 2026-11-15). Plan section "PR #200 sweep" in `docs/superpowers/plans/2026-11-15-product-picker-v2-s5a-no-price-and-e2e.md`.

1. **When a feature makes a value decide something (here: can this row be added), find every other reader of that value.** `NewOrderPicker.priceOf` decided addability and the line price; `PickerSheetModel.priceOf` painted the row price and the total. They differed on `sellingPrice: null` with a legacy `price`: the row said 0, the order line was priced 3. The PR had a test that pinned the product as addable (NOW-17, product NUL) and never looked at the number next to it. Grep the value's name (`sellingPrice`), not the function, and list every reader.
2. **Test the value shapes, not one example per branch.** `undefined`, `null`, `0`, `NaN`, negative, text, legacy-only, both missing. A table of shapes found the bug in one assertion (SHEET-44); a "legacy price" case that used `undefined` had passed for weeks.
3. **Pin an invariant by brute force when two layers must agree.** "The row is never looser than the commit" is a property: enumerate price shapes x cart shapes, ask both layers, assert the implication (NOP-32). It also found the one place the layers differ (a cart line with no usable quantity) and pinned it as the safe direction.
4. **A mutant that loosens the row must fail a test.** Disable the price check in `classify`: NOP-32 failed. Revert the display fix: SHEET-44 failed. Run both before trusting the new tests.
5. **A test must not assert its own fixture.** `eq(noPrice.hasPrice(), false)` tested a lambda the test had just written. Read your assertions for the call that touches the code under test.
6. **Recount, never carry a count.** The test plan said 1786, the PR said 1791, the run said 1791. Re-run, write the measured number (Skill rule from the learnings file).
7. **A wrong committer email is a process finding, not a rewrite.** Say it in the PR notes; do not force-push a PR under review.

**The check:** for the value, `grep` every reader; for each, feed the same eight shapes; for each decision made from it, name the test that fails when a reader changes.

## Skill 171: Plan against the real server in Node, make every id the plan invents carry the operation, and neutralise or validate EVERY string that reaches a substitution grammar

**Why:** AP2 builds the client half of a server operation. The server's `{{bind}}` substitution rewrites any string in a stored doc, so text the plan did not write itself (a typed name, a timestamp, a supplier id) can become an id, a stock token or a 400. A deterministic id derived from a counter number can collide with rows that outlive their product.

**Rules:**
1. The planner is tested through the REAL `validateOperationRequest` and `applyOperation` on the strict fake DB (the helpers load with their real text through `qmlHelpers.js`), for every combination of the optional parts (supplier none, known, new; stock 0, fractional, whole). "The client plans what the server accepts" is a test, not a belief.
2. `reflect` reads ONLY the results (it must work after a relaunch when the plan is gone), checks every cross-doc fact (a batch exists exactly when stock > 0 and its quantities equal the stock; a supplier doc exists exactly when its id was minted and the product and batch carry it; both history ids carry the same nonce) and refuses on any doubt. Prove it by damaging a good answer in 38 named ways and by a seeded monkey.
3. An id derived from a counter number alone is only as unique as the counter. Put the operation nonce in the ids of history rows that outlive the thing they describe; a replay has the same key and so the same ids.
4. Neutralise with a LOOKAHEAD, not split/join: `"{{{".split("{{").join("{ {")` leaves a `{{`. Pin the triple and the quadruple.
5. Typed text is not the only string that reaches the grammar. The seeded monkey found `now: "{{{"` going into four docs. Validate the format of every caller-supplied string (an ISO timestamp, a known id without a brace pair), and write the monkey as an INVARIANT over every string of every created doc (no brace pair outside the planner's own tokens), never as an output comparison. Walk the strings of the docs: `JSON.stringify` of a nested doc contains `}}` by structure. A format regex proves a SHAPE, not a date: `2026-13-45T25:61:61Z` has the shape of a timestamp. Also require the value to parse and to round-trip through `Date` to the same second (31 February and 24:00 roll over in some engines), and let the monkey assert the invariant on what it accepted (PR #201 sweep F1).
6. Keep the key-list drift guards: the planned product doc, batch doc, `created` row and its snapshot are compared with the keys the legacy code builds (the legacy function bodies are executed from the QML source), so the new path cannot silently drop a field the History or the register reads.
7. Hand mutants: a mutant whose search string does not match the source proves nothing. Treat "no match" as a survivor and fix the mutant (the first run here had one).
8. When the pure helper starts to name an op type, NARROW the dormancy pin (skip `qml/helper/`) instead of deleting it, and add a guard that nothing outside the helpers calls the planner. The slice that wires the client deletes both.
9. Reuse a generator under a per-op name (`addProductNonce` = `restockNonce`) instead of renaming it; share the validator (`_validNonce`) so the two key kinds cannot drift.
10. Findings that are not this slice's job go to KNOWN-ISSUES the same turn (here: the restock planner's lenient `now`, the dialog values the planner now refuses), and the next slice's checklist goes into the design (section 6).

**The check:** does `reflect(apply(build(x)))` round-trip for every combination, and does a fuzzer that types brace pairs into every field find any string that is not the planner's own token?

## Skill 172: Put a client's every decision about a statutory report in one pure file: fixed-zone periods, an echoed-window check, and a service that answers exactly once

**Built in P1 S4b-1, 2026-11-12 (`qml/helper/StockRegisterModel.js`, `qml/model/StockRegisterService.qml`).** The stock register page (S4b-2) is Felgo-only and cannot be tested in the sandbox, so everything it would decide was moved into a pure file and a small service first.

Rules:
1. A statutory period must not depend on the phone. Compute Indian periods with UTC arithmetic on `now + 19800000` (IST has no DST) and a guard test that fails on any local-time getter or `new Date(y, m, ...)` in the file. Prove it by running the whole table under five `process.env.TZ` values and requiring identical output (SRM-02). The existing Analysis helper uses local time; say so in the docs instead of copying it.
2. Test period edges on BOTH sides of the real boundary: 23:59:59.999 IST on 31 March and 00:00 IST on 1 April, and the UTC instants 18:29:59.999 and 18:30:00.000 that straddle it. Add year edge, leap February, century (`FY 2099-00`), and chains (`last.to == this.from` for month, quarter and year). A 3000-instant seeded monkey checks the same properties and must prove it reached all four quarters and every month length.
3. Quarter and financial-year labels are arithmetic on a month count from April that can exceed 11. Derive a quarter's own FY from its START month (`sm < 3` belongs to the previous FY), not from the current date's FY, because `lastQuarter` asked in April lands in January to March of the previous FY while `quarter` asked in January lands in the same FY as the date. Both are table cases (Q4 FY 2025-26 from 1 April and from 1 January).
4. Show a server answer only if it echoes the window that was requested (both bounds, strictly equal, numbers not strings). A boundary that moved by 1 ms is a wrong report with no error. Test each bound alone, strings, missing, and a mutant that checks only one.
5. Return rows as flat records with every key always present and primitives only (Skill 161 rule 2); assert the key set on normal, odd, deleted and mismatching products, and in a monkey. Keep the server's order: a second sort is a second source of truth.
6. Hide nothing silently. A quiet row is hidden only when every figure is zero AND it reconciles with the stock document; the hidden count, the dropped-bad-row count, the skipped-ledger-row count and the mismatch count are all in the summary and drive one warning flag.
7. A request body crosses the wire as epoch milliseconds. A date string is the server's `invalid-window` or a silent UTC reading; a test pins `typeof from === "number"` and a mutant sends ISO strings.
8. Build the service so every callback fires EXACTLY ONCE: a `settled` latch for DONE vs timeout vs double DONE, a generation counter that only `cancel()` bumps (a pre-increment on load was proven redundant by a mutant and removed), a `busy` answer for a second call, `cancelled` for a stopped or superseded request. A 2000-run monkey over random answer orders asserts one answer per call and a cleared flag at the end. Its first run failed on the TEST (it reused a flight id for a refused call): when a monkey fails, check the monkey before the code.
9. Respect the guards that already exist. `sessionRecheckWiring` allows only `AuthService` to call `refreshIdToken(true)`; the first draft called it on a 401 and the script suite caught it (1060/1061). Use `ensureFreshToken()`, the one silent door, and accept its limit (it refreshes only near expiry, KNOWN-ISSUES S4b-1 item 4). Run the WHOLE script suite after adding a service, not only the new files.
10. A client timeout must exceed the server's function timeout, and a test parses both (`SRS-03`): a shorter client timeout aborts a scan that is still valid and still billed, and the retry bills it again.
11. A dormant slice needs a dormancy test: grep every `.qml`/`.js` outside tests for the new names and require an empty list, so "nothing calls it yet" is checked, and S4b-2 must edit the test on purpose.
12. A cache of a billed read is keyed by window, workspace AND role, answers only for the person who fetched it, and survives a failed reload (the page can show the last good figures as stale). Drop an answer that lands after a workspace or role change.
13. Count real checks, do not guess: the first doc draft said "400 assertions, 80 mutants"; instrumented counts were about 350 checks and 81 mutants for the model, about 100 and 52 for the service (130 and 60 after the PR #198 review sweep, counted by instrumenting the battery's `eq`).
14. Release every in-flight flag on EVERY path out, including a throw. `loading = true` was set before `open`, `setRequestHeader`, a singleton read and `send`; any of them throwing left the service "busy" for good (every later load answered `busy` with no words) and the caller unanswered. Put the throwable calls in one `try` that settles through the same latch (`settle(-1, "")`: no HTTP status, `classify` words it as `unknown`), answer the caller once, return false, and test it with fakes whose `open`, `setRequestHeader` and `send` throw and with a null singleton, then check the NEXT load is sent (PR #198 review).
15. A QTBUG-49896 status snapshot copies the BODY only for a non-2xx answer. `responseText` rebuilds the whole string on every read and LOADING fires once per chunk, so copying a megabyte register per chunk is quadratic work on the UI thread (reasoned from how Qt works, not measured: first thing to measure in S4b-2 on a device). Prove it by counting reads on a fake: 0 for 2xx chunks, 1 at DONE. A 2xx whose status is lost and whose DONE body is empty is refused as `badAnswer`, never shown.
16. Two places that decide `retryable` must agree: the service's local refusals (`_fail`) and `classify` for server answers. An impossible window and a refused role are not retryable; a Retry button on them loops. Pin both in the tests.
17. A counter named after "movement" must say which period it covers. The server's `count` is every ledger row of the product, all time, so `moved` (`movementCount > 0`) means "ever moved". Say it in a comment where the row is built, and tell the page author not to label it "moved this period": the period figures are `inTotal` / `outTotal`.

**The check:** for a client of a statutory report, name the zone the periods use, the edge instants tested on both sides, what the client does with an answer whose window differs, what a row hides and where that is counted, how many times a callback can fire, what each flag does when the code between setting and releasing it throws, and which existing guard the new call could break.

## Skill 173: Put a business rule about WHAT must be recorded on the server, mirror it in the client with a parity matrix, and let the server own every number that feeds a tax figure

**Built in P1 S2e-1, 2026-11-13 (`functions/lib/movementLogic.js`, `qml/helper/StockMovements.js`).** Taher's rule: sensitive stock events (loss, theft, destroyed, written off, gift) need a reason; the cost value of those events must be trustworthy.

Rules:
1. Decide a policy from the law and write the reasoning next to the constant, including what you left OUT and why (free_sample stays optional: highest volume, and the ITC block on it is under review). A policy with no stated "why not" gets widened by the next person.
2. Put the rule in the one function every entry point already calls (`validateMovements`), then prove BOTH entry points use it (`recordDelta` and an op inside `recordOperation`), including the op index in the refusal.
3. The server's refusal is a terminal 4xx on a queued stock change, which loses the write. So mirror the rule in the client BEFORE queuing, give the picker the words (`reasonProblem`), and classify the server code as an app problem in `FailureCause.js`. A guard test already fails when the server gains a code the client does not list: add it to the list, and to the QML test that pins the list.
4. Prove client and server agree with a MATRIX (every kind x about 20 reasons, including non-strings and a 501-char one) and a 3000-list monkey that must reach both outcomes. A table of agreed examples is not enough.
5. Check order is part of the contract: kind, then direction, then value, then type and length, then required. Test it (a wrong-direction theft with no reason reports the direction), or client and server can each be right and still disagree on the code.
6. Existing tests that now fail because a fixture is "invalid" are the policy working. Give the fixture a real reason; never loosen the policy or the assertion. Count them honestly (17 tests, 7 fixture lines in 6 files).
7. A number that feeds a tax figure is stamped by the server, from the document the transaction already read, and a client-sent number is IGNORED (not rejected, so old clients still work). Test with a forged value and require the stamped one. Use the cost at the moment of the event, never the cost at report time.
8. A missing input must not block recording a real event: unknown cost stamps 0 and the loss is recorded. Write down that 0 is ambiguous (KNOWN-ISSUES 2) rather than pretend it is exact.
9. Money in floats needs a test at an exact half: `2.5 x 19.99` is `49.974999999999994`, which rounded to 49.97 instead of 49.98. Fix with an ABSOLUTE nudge before rounding (1e-6 paise). A RELATIVE nudge (`x (1 + 1e-12)`) passed that case and then moved a large honest value (99,999,990,000) by whole paise; both cases are tests and both wrong versions are mutants.
10. Stamp only the kinds that need it and keep the others byte-for-byte (a sale keeps the value it carried): a mutant that stamps `sale` or `receipt` must die.
11. The replay of an already-applied request must not re-value the row after the product's cost changed; test with a cost change between the two calls.
12. Say what the change does NOT do for other kinds of business (composition dealers, manufacturers, service-only vendors, vendors outside India) in the design and KNOWN-ISSUES, after checking the code for hard-coded business strings.
13. Count real checks (512 per battery run, 37 mutants after the review sweep), do not estimate.
14. "Length after trim" is not "something to read". `trim()` strips whitespace only: three zero-width spaces, soft hyphens, joiners or a braille blank pass a length check and store an invisible reason. Count VISIBLE characters with ONE explicit pattern shared by server and client, written with BMP `\u` escapes (the phone's JS engine may lack Unicode property escapes), prove it on the phone's own engine in a QML twin, and give every character class its own mutant. Do not go further without a decision: punctuation-only and "xxx" are a content question, not a length one (KNOWN-ISSUES 4).
15. A fix for "invisible text passes" is only as good as the class it names. The first fix (D-1) listed the zero-width family and still let NULs, DEL, C1 controls and Unicode TAG characters through; the second sweep found that by PROBING the real module with every family (controls, format characters, tag block, private use, combining marks) before trusting the list, not by re-reading it. Do the same: write the independent oracle FIRST as plain hex ranges apart from the pattern, sweep all 65,536 code units on both sides (RP-06), and add the astral range explicitly (a character outside the BMP is two units, so a per-unit class cannot hold it: it needs a surrogate-pair branch, and the mutants must include "branch dropped", "low half dropped", both block edges, and "every pair removed", which would eat emoji). Write down what the list still lets through (unassigned, private use, lone combining marks) next to the pattern, with the upgrade condition.
16. A validator that REJECTS must be checked against every caller that DEGRADES. `InventoryStore._movementsFor` drops any movement the validator refuses so the stock change survives; a new rejection reason (here `movement-reason-required`) silently turns into "recorded as an unreasoned adjustment". Grep the callers of the validator, not just of the function you changed, pin today's behaviour with a test, and put the decision in KNOWN-ISSUES for the slice that wires the caller.

**The check:** for a "must record X" rule, name the one function that enforces it, the client mirror and the matrix that pins them, the code the failing request returns and how the client classifies it, which number the server stamps and what a forged one does, what a missing input records, and what the fixtures cost to fix.

## Skill 174: Wire a store function to a server operation by running its REAL body in Node, and make every outcome (live, slow, replayed, unreadable, rejected) apply exactly once

**Why:** AP3a replaced seven independent writes with one awaited operation. The risk is not the happy path: it is the same answer arriving twice (the waiting caller AND the late `operationApplied` signal), an answer that cannot be read after the server committed, a replay, and a person who taps again. The QML engine is not available in the sandbox, but the store functions are plain JavaScript inside QML text.

**Rules:**
1. Extract the real function bodies from the `.qml` (`extractFunction`) and run them in a `vm` with fake stores around them, and let the REAL server code (`validateOperationRequest` + `applyOperation`) answer the operation the function queued. Mirror Gateway's one rule in the fake: the waiter fires first, the signal after, always. Then "applies once" is a test, not a hope.
2. One settled flag per key: the waiter sets it when it applies, the signal consumes it. A queued answer sets nothing, so the later signal applies. Assert the map is EMPTY at the end of a 300-tap monkey: a leftover flag means a signal never followed.
3. Order inside the function is part of the contract: pure refusals (so a typo shows its own text even offline), then the clash check, then the connection check, then remembering the typed name, then the send. Pin the order by index in the source, and pin that the old path's calls are gone from the body.
4. A replayed answer reflects only what is idempotent by id (batch, supplier, history) and RE-READS what may have changed since (the product list). Never write a product from a replay.
5. The server committed but the answer cannot be read: apply nothing, re-read every list the operation touches, tell the person to check the list, and give no retry that would make a second record (a new tap is a new key).
6. A refusal callback must answer once and at once; a missing callback must never throw on any path (test all three: online, offline, bad value).
7. A seeded LCG with a power-of-two modulus has short low-bit cycles: `seed % 6` visits only a few values and the monkey silently tests one path. Use the HIGH bits (`(seed >>> 8) % n`) and assert the monkey reached the gateway more than N times.
8. A key regex must match the generator's alphabet (the nonce is base 36, not hex): assert the key shape the way the real validator does, or call the validator.
9. When a legacy helper loses its last caller but a test still pins its format, keep it with a comment that names the pin, and put the cleanup in KNOWN-ISSUES.
10. Existing e2e suites that called the old path offline need a scoped, try/finally online flip and the emulator operation URL; record that as CI-only and unproven.

**The check:** run the wire test with the waiter AND the signal for every answer shape; does any shape change the product list twice, or leave a settled flag behind?

**Lesson from the PR #203 sweep (E2E red, 29 tests).** A test helper that flips a connectivity flag can run real app code. `AuthService.isOnline = true` runs `init()` when `AuthStore.isAuthenticated` is false, and `init()` -> `loadSession()` -> `clear()` wipes any fixture set by direct assignment, so the next send returns silently and the awaiting callback never fires ("callback never fired" with no error anywhere). Rule: before a helper flips such a flag, read what the flag's change handler does; save the fixture, flip, restore at once, and pin the helper's source order in a Node guard (`addProductE2eHelpers.guard.test.js`) so the QML suites cannot lose it silently. A weak assertion (`verify(!p || p.name === ...)`) passes whatever happens: write the strict form (`compare(getById(id), null)`).

## Skill 175: Raise the PR and read CI from a Claude chat session: attach the repo with `add_repo` (push), then use REST only

**Why:** AP3a pushed fine with the PAT in a per-command `http.extraHeader`, but `gh pr list`, `gh run list` and `curl https://api.github.com/...` all answered 403 "GitHub access to this repository is not enabled for this session". The git push path and the GitHub API path are gated separately: the API is open only for repos attached to the session.

**Rules:**
1. Push as always (`git -c http.extraHeader="Authorization: Basic $(printf 'x-access-token:<PAT>' | base64 -w0)" push origin <branch>`). Never write the PAT into `.git/config`, a file or memory.
2. To open a PR or read CI, call the `mcp__claude-code-remote__add_repo` tool with `owner`, `repo` and `access: "push"`. The auto-mode classifier may DENY it when the user never said it is allowed ("Unauthorized Access"); do not work around that. Report it, and ask. Once the user says PRs are allowed, call it again and it succeeds. It tells you to clone: skip that when a working clone with the branch already exists (the attach only widens API scope).
3. GraphQL is blocked (`gh pr list`, `gh pr create` fail). Use REST: `GH_TOKEN=<PAT> gh api repos/<owner>/<repo>/pulls -f title=... -f head=<branch> -f base=main -F body=@body.md --jq '.number,.html_url'`. Set `GH_TOKEN` per command, not in the shell profile.
4. Read CI with `gh api repos/<owner>/<repo>/commits/<sha>/check-runs --jq '.check_runs[] | [.name,.status,.conclusion] | @tsv'`. Functions and Rules finish in about a minute; QML and E2E take longer. Read it again before reporting; never report CI from memory.
5. PR body: what changed, what is NOT in it, evidence split into RUN and NOT RUN, the commit-message email line, then the session attribution lines.
6. A privacy hook may refuse a single shell command that holds the account email AND the PAT together. Run the commit (email line, no PAT) and the push (PAT, no email) as two separate commands.

7. Before every push that edits `SKILLS.md`, `AGENTS.md`, `README.md` or anything under `.github/`, run `node .github/scripts/skills-index.js --write` (never hand-edit `SKILLS-INDEX.md`: an index line must equal its heading byte for byte, backticks included) and then `node --test .github/scripts/__tests__/*.test.js` (about 45 s, no Qt, no network). The `PR Test Summary Comment` job runs that suite first and posts nothing when it fails. On PR 203 one hand-typed index line (Skill 175, backticks dropped) made that job red while all four test jobs were green, and the CI summary comment was lost.

**The check:** does `gh api .../pulls` return a number and URL, does the check-runs call return rows for the head SHA, and is the `PR Test Summary Comment` row green too (not only the four test jobs)?
## Skill 176: One limit, one function: every reader of "how many may this order hold" calls it, and the sweep proves it by replaying the OLD check

**Why:** the product sheet, the `+` stepper and the Save check each had their own stock formula (raw `stock`, per line, with and without the units a completed order already took out). A fractional stock (2.5) was 2 in the sheet and 3 at the stepper; a gone product was unlimited at the stepper and refused later; two lines of one product each passed Save. Skill 170 says it generally; this is the worked case.

**Rules:**
1. Name the limit once (`ceilingOf`, `ceilingFor`) and make every reader call it: the "how many more" reader (`availableFor`), the stepper (`stepUp`) and the save check (`stockShortfalls`). A test that greps each reader for the call (EOW-24) stops a fourth formula.
2. A stepper reads the ceiling PER ROW (ceiling minus the other lines of the product); a save check reads it PER PRODUCT. Both from the same number.
3. A row already over the ceiling is never pulled down by `+`, and a `+` never removes a row; Save (or submit) reports it. Never hide an over-sell by clamping silently. This holds for EVERY stepper, not only the one the slice was about: New Order's `changeQty` clamped `+` to the ceiling and deleted a row at stock 0 until the PR #202 sweep (`NP.stepQty`).
4. Move the QML logic into a small dialog function and a pure helper, then run the REAL dialog text in a Node `vm` sandbox (`_stockErrors`, the `onClicked` block). Arrays made inside a vm have another prototype: wrap results in `plain()` before `deepEqual`.
5. Prove "nothing else changed" by REPLAYING the old algorithm in the test over a seeded matrix (EOW-22, 400 orders): same messages for the shapes the old code handled.
6. Name new fields with care: `short` is a JS reserved word that QML refuses; the reserved-word guard (Q-3) failed the full run, not the focused one. Run the whole suite before pushing.
7. Hand mutants: two survivors on the first run were an equivalent-looking guard and a junk-quantity branch; each became one assertion (the reader is not even asked about a blank id; a non-positive row counts as holding nothing).
8. Push the code commit BEFORE writing docs: the chat sandbox resets, and an unpushed working tree is lost.
9. A replay proves only the DOMAIN it generates. The first S5b replay (EOW-22) used one line per product and whole numbers, so it could not see two regressions the PR #202 sweep found: a completed order with two lines of one product or a line of 2.5 was refused on an unchanged Save (F1). Generate every shape the OLD code could hold (duplicate lines, fractional quantities, zero or negative stock, an unchanged order) or write the domain into the test title; EOW-26 and EOP-43 now do.
10. A test model can pin a bug: EOP-32 asserted `2.5 held + 2.5 stock = 4`, the floor that caused F1. When a fix turns a model red, ask whether the model or the code was wrong before editing it, and say so in the commit.
11. When code stops sending a key, read what the receiving store does with ABSENT versus EMPTY: `buildOrderUpdate` recomputes total and items when `products` is present, even as `[]` (F2). Pin both with a store test (`tst_OrdersStore_mutations`), not only the sender.

**The check:** `grep` for a raw `.stock` in the dialogs; every hit must be display text, not a limit. For a stock rule, also run the helper over an UNCHANGED completed order with duplicate and fractional lines at stock 0: it must ask for nothing.

## Skill 177: Label a row the server derives with a validated hint, so a clamped write keeps its stock change and still gets the right ledger kind

When a client write cannot carry explicit ledger rows (the applied quantity is only known on the server, for example a deduction clamped to the stock that exists), do not send rows that may not match. Send a small **hint** and let the server derive the row.

1. **Name the hint's kinds by what they must NOT need.** `HINT_KINDS` is computed as all kinds minus those that need a reason or a stamped value, so a sensitive kind added later cannot become hintable by accident (`movementLogic.js`). A hint that could name `theft` would write a reasonless, unvalued loss and bypass the reason policy.
2. **A wrong label must never lose the stock change.** On the server, a hint whose direction contradicts the applied delta degrades to the neutral kind (`adjustment`); it never answers 4xx, because a terminal 4xx on a queued write drops the change. On the client, an unacceptable hint is dropped with a warning and the call goes on without it (`InventoryStore._kindHintFor`); only `Gateway.recordDelta` called directly with a bad hint is refused, and it is refused BEFORE queueing.
3. **Refuse, never ignore, where the field has no meaning.** A hint with explicit movements, on a non-inventory entity, or on `recordMutation`, `recordMutationsBatch` or an operation op is a 400 with its own code (`kind-hint-with-movements`, `invalid-kind-hint`, `kind-hint-not-supported`). A silent no-op makes the caller believe it was recorded. Add the codes to `FailureCause._BUG_CODES` so they are app problems, not a retry prompt.
4. **A label that labels a merged call must match on both sides.** Outbox coalescing merges derived calls only with an EQUAL hint (`StockMovements.canCoalesce`); merging a `sale` with an unlabelled call mislabels one of them. The hint is stored on the item and must survive the outbox JSON round trip.
5. **Prove it end to end in Node.** Run the real client function bodies in a vm (`extractFunction`/`load` in `qmlHelpers.js`) and feed what they queue to the real server apply: assert the ledger row's kind and the APPLIED quantity (not the ordered one), a replay writes nothing twice, and a seeded monkey keeps ledger equal to the stock change. Pin the wiring with source-text guards (the one caller passes the kind; the hint is sent only in clamp mode). Break each guard once by hand and see the suite fail.
6. **Deploy order is free when the field is optional.** An old server ignores it (row stays `adjustment`), an old client sends none. Say so in the test plan and add a device step for the old-server case.
7. **Old rows are not backfilled.** The ledger is immutable; a correcting pair of rows invents history. Write that in KNOWN-ISSUES so nobody is surprised by `adjustment.out` before the deploy date.

8. **Test the direction under a clamp, not only the size.** A clamp raises a stock that is already below its bound, so the applied change can have the OPPOSITE sign of the request. Run the hint through that case (stock -2, deduct 3, hint `sale`): the row must be `adjustment` +2, never a `sale` with a positive quantity (KH-21).

**The check:** with the real server, does a deduction of 3 on a stock of 2, hinted `sale`, leave ONE `sale` row of -2 and stock 0, and does the same call with `loss` as the hint get dropped on the client and refused on the server without losing the deduction?

## Skill 178: Move a sheet's whole submit decision into one pure function, parse numbers strictly, and run the real tap in Node

**Why:** the Add Product sheet read its fields with `parseFloat` and `parseInt` (`12abc` was 12, `1e3` was 1000, stock `2.5` was cut to 2 with no message), minted a typed supplier before the add (an orphan when the add failed), and a throw after `busy = true` would have left the full-sheet overlay on. None of it could run in Node, so each bug would only have shown on a device.

**Rules:**
1. The sheet reads each field's TEXT into a plain object and calls one pure function (`fromForm`) that returns the store's arguments or EVERY problem at once, in field order. The sheet keeps only glue: busy, the answer, the toast, close.
2. Parse numbers with a regex first, `Number` second: plain decimal or plain digits only, a limit on the value, NaN otherwise. Never `parseFloat` or `parseInt` on user text; a source guard greps the helper and the dialog for them.
3. A value the code cannot keep exactly is refused, not cut (stock `2.5` is an error, not 2). A silent cut is data loss with a clean-looking UI.
4. The live pill and Save must call the SAME parser, and a test must prove the pill's price equals the price Save sends.
5. Anything a typed value will CREATE (a supplier) is held until the operation that needs it and travels inside it; nothing is minted by a "Use" tap.
6. Submit has a `try/catch` and a `settled` flag: a throw before the answer resets busy and says so; a throw after the answer adds no second message. Read the controls once at the tap and let the answer handler use those values.
7. Run the REAL function bodies (`extractFunction`) in a `vm`, and assert the call's argument list against the real store's parameter list parsed from the source, so a reordered parameter fails a test.
8. Prove "what the form accepts, the server accepts": a seeded monkey with an INDEPENDENT oracle (written from the rules, not from the helper), every accepted form sent through the real planner and validator, and a check that the monkey reached both outcomes and every error text. Bias the generator toward a valid form with 0 to 2 corrupted fields; a pure-junk generator reached 14 accepts in 4000 and proved little.
9. When a refactor makes an old source-pin test fail, restate the invariant in the new shape (callback drops busy before any other effect) and say so in the commit; do not delete the pin.
10. Hand mutants: a "mutant" that survives may be equivalent (`taxable ? taxPercent : 0` when the variable is already 0); prove it and delete the redundant line.

11. (Sweep 1 of PR 207.) A pill and Save must share ONE resolver, not just one parser: the parser agreed, the price rule (markup, limit) did not, and the pill showed a price Save refused. Prove it with a grid sweep of nasty cost and price texts: "the pill shows a price" implies "Save accepts it", and the reverse.
12. Classify a bad number (`ok`, `large`, `invalid`) instead of collapsing it to NaN, so the message can name the limit. "Not a whole number" for 5000000 sends the person looking for a typo that is not there.
13. A rounding step that feeds a validation must not be able to cross it: `Math.round` took a 0% markup on 10.40 to 10, below the cost. Floor the result at the boundary (change only what was refused before), and sweep cost times markup against an independent oracle.
14. The answer handler runs from the Gateway, outside the `try/catch` around the call. Guard each side effect (last-used category, photo queue) on its own and close the sheet in a `finally`; otherwise one throw leaves the form filled and a second tap adds a second product. Test the async case (answer after the tap), not only the sync one.
15. `qsTr("Label: ") + value` cannot be translated as one string; use `qsTr("Label: %1").arg(value)`.

**The check:** grep the dialog for `parseFloat(`, `parseInt(` and any store call that creates something before the main operation; type `2.5`, `1e3`, `12abc` and a pasted 600-character text on a device.

## Skill 179: Before fixing a key or a tap, find which route really delivers it; make a two-route fix idempotent; give a small control a big target without eating its row

**Why:** S5c set out to fix a Back key that "needs focus" (KI 8) and found the app never routes Back that way: `Main.qml` closes the first open dialog from Felgo's global signal, so the sheet's own handler was beside the point and the dialog under the sheet could close with the draft. The 28 dp steppers could not simply grow: the Edit Order controls would have needed about 250 dp beside the title.

**Rules:**
1. Before designing a fix for an input event, read the app's own router (`_handleBack`, `onBackButtonPressedGlobally`) and list every route that can deliver it. A comment that says "if this does not fire, nothing is lost" is a guess until the router is read.
2. When two routes may both deliver one press, put one gate in the owner (`isRepeat(lastAt, now, windowMs)`): a repeat inside the window is the same press, a clock that goes backwards or a first call is never a repeat. Keep the clock out of the helper (the caller passes `now`) so it is testable.
3. Move a router's rules into a pure function over plain objects (`BackRouter.route`): busy swallows, a consumer stops the press, anything else closes as before, a throwing hook falls back to the old behaviour. Main.qml keeps one line. Update the guards that pinned the old text ON PURPOSE and say so in the plan.
4. A sheet nested in a dialog is invisible to a router that lists dialogs: give the dialog a `consumeBack()` that asks the sheet, and pin that BOTH dialogs have it (S5C-12/13).
5. Opt-in contract changes (`routesBack`, default false) keep every other owner working; add a test that fails when a second owner appears without a decision.
6. A touch target is its own size, separate from the painted frame: 48 dp `AbstractButton`, 32 dp frame centered, name on the button (`Accessible.name`). Before enlarging, compute the row's width budget in a pure helper (`rowWidth`) and move the controls to their own row if it does not fit; never shrink the target to fit.
7. Run the REAL function text of the sheet, the dialogs and the key handler in a `vm` sandbox against the real helpers; give the sandbox the bare names the function calls (`requestClose`), not only `root.` ones (the first S5C run failed on exactly that).
8. Hand mutants: an equivalent survivor is named in the plan, a redundant guard is deleted (`windowMs <= 0` was implied by the comparison).
9. Push the code commit BEFORE writing docs: the chat sandbox resets.

**The check:** `grep -n "dp(28)" qml/pages/*Order*`: no stepper hit. `node --test functions/test/pickerS5cWiring.test.js`: green. On a device: checks 122 to 126 (Back with and without a draft) and 131 (TalkBack toggle).

## Skill 180: Adding a server operation type is three edits and a lot of pins; read what the old path really writes before you design the op

**Why:** NO1 (new order as one operation) was two code lines (`OP_TYPES`, one registry entry) and 39 tests; the PR #208 review then added a third, `checkCreateOrder`. The work is in proving what the lines do NOT do: no ledger row, no feed row, no invented id format, and (after review) nothing riding along.

**Rules:**
1. Before listing an operation's ops, read the old path to the last write. `addOrder` writes one doc and no feed row, so the operation has one create and no activity op; copying the add-product shape would have invented a feed row nobody asked for.
2. A new counter registry entry needs a drift-guard row for EVERY client minter of that counter (single add AND bulk import), plus one source mutant per row. The guard guards nothing until a mutant of its own source is caught.
3. A test that used the new key as the example of an UNregistered one must flip to a key that is still unregistered (`customer`, `staff`), and the commit says so.
4. If a seed lists a collection, pin that a healthy counter never lists (`strictDb.listCalls == []`) and that a collision lists once. Cost at scale is a behaviour, not a comment.
5. An op type ANY role may send, with ONE fixed structure, gets a server structure check (op count, op kinds, the bare id token, the doc naming itself) and its own error code in `FailureCause._BUG_CODES`; the fields stay the planner's. NO1 first shipped it lax ("the planner is the shape authority") and the review found an empty `orders/ORD-nnn`, a stock delta and an owner-only write could all ride along. Pin only FIELD-level gaps as named K tests.
6. A new op type that any role may send needs a role-grid row AND a four-role regression; the owner-only gate must not be widened by accident.
7. Dormancy guard: walk `qml/` for the op name; NO3 replaces it with a wiring guard.
8. Hand mutants: back up the sources, apply one change, run the related files, restore, repeat; check `git diff --stat lib` shows only the intended change at the end.

**The check:** `grep -rln "createOrder" qml` names only `OperationKeys.js`, `OrderPlan.js` and `DescribeItem.js` until NO3; `cd functions && node --test test/operationLogic.createOrder.test.js` is 37/37.
9. A rollback test must not depend on the validator letting a bad op through. When a stricter validator removes the way to provoke a rejection, validate the extra ops under a looser op type and apply under the real one (`runUnchecked`), so the engine's atomicity stays proven on its own.


## Skill 181: Build a Felgo page as painting only: pure page glue, the page's own function bodies run in Node, and mutants run under a non-UTC zone

`qmltestrunner` cannot load a Felgo page, so a decision written inside one is untested until a device. S4b-2 (the stock register page) kept the page to state and painting and proved the rest headless.

1. **Every decision is a pure function in a `.pragma library` helper beside the engine.** Which window the chips mean, may a tap send, what state an answer produces, the wording, the "as of" time (`StockRegisterPage.js`). The page imports it BY NAME (`as Glue`) and only copies the returned state into properties (`_applyState`).
2. **Run the page's REAL function bodies in a vm** (`extractFunction`) against the real helpers, a scripted fake service and a fake `ListModel`. Assert what the person sees (status, rows, texts, retry flag) and what was sent, including: a second tap sends nothing, a refusal sends nothing, cancel keeps the earlier view, an error leaves no stale rows, a throw leaves the page usable, reset cancels BEFORE it clears. Add a seeded monkey with invariants (rows only with an ok answer; one request per action). Pin the names the sandbox provides, so a function that starts using a new singleton fails loudly (SRW-20).
3. **A ListModel role cannot be `id` (reserved).** Rename in the pure row builder (`productId`) and pin the delegate's `required property` names equal to the builder's key list, in order. Drop keys the delegate never paints (YAGNI).
4. **The service's own `loading` flag is the single latch.** Do not add a page flag. Still pass `loading` to the tap decision and count the service's `attempts` in the fake: that is the only way a mutant that drops the page-side gate is seen.
5. **Run mutants under a non-UTC zone.** The sandbox clock is UTC, so a mutant that swaps `getUTCHours` for `getHours` survives. Set `process.env.TZ = "Pacific/Auckland"` for every mutant run. A mutant that makes the battery THROW is killed too: catch it and count it.
6. **A mutant that survives is either a missing case or a redundant guard.** Read why. `chipIndex < 0` survived because `PRESETS[-1]` is undefined and the engine refuses it: the guard was deleted and the reason written as a comment. `String(s).trim()` vs a typeof check survived because both fail later with the same words: equivalent, mutant dropped.
7. **Replace a dormancy pin with an exact caller allow-list, comments stripped.** When the dormant service gets its first caller, the old "nothing names it" test becomes "exactly these files name it" (SRW-13). Strip comments first, or every header comment that mentions the name breaks it.
8. **On demand only is a test, not a hope.** Scan the page text: one `load(` call, inside the tap function; no Timer, `Component.onCompleted`, `onVisibleChanged`, `onOpened`, `Qt.callLater`.

9. **A page that is built at app start and kept needs an explicit refresh when it is shown.** A `property real _nowMs: Date.now()` is read once, so a preset chip can show last month for days. Do not add `onVisibleChanged` (rule 8 bans it): the owner (Main's overlay `open()`) calls a named function that only moves the clock. Test it in the vm: clock moves, no request, shown answer and running load stay.
10. **Never elide a number.** A figure column is about 70 dp on a 360 dp phone, so `elide` turns "12,34,567.5" into "12,34,5...", which reads as a different quantity. Use `fontSizeMode: Text.HorizontalFit` with a `minimumPixelSize`; keep elide only as the last resort. Pin it with a source scan.
11. **Check the far edge of every server-supplied time.** A finite number past the Date range makes an Invalid Date and "as of NaN undefined NaN". Test `8.64e15`, `1e20` and `Number.MAX_VALUE`, and kill the mutant that drops the guard.
12. **After a merge renumbers YOUR skill, replace only your own references.** A blind replace of the old number (178 to 180 in this PR) also rewrote the AP3b line that really is Skill 178. Replace by the exact phrase, then `grep -rn "Skill 17[89]\|Skill 18[01]" AGENTS.md README.md docs` and read every hit. Keep the headings in order (move the block, then `node .github/scripts/skills-index.js --write`).

**The check:** with the page text mutated so the tap skips the decision, or reset clears before it cancels, or a custom range equal to a remembered window stops showing that answer, does a test fail for each?

## Skill 182: Measure a slow path with the real code before tuning it; replace an N x L scan with a per-build index behind a scope that always has the slow answer as fallback

**Why:** S5d was planned as "measure on a device, then tune". No device was reachable, and the plan's guesses (debounce, `categories`, the dry run) were all small. Running the REAL helper files in Node with hooks that copy the cost shape of the store lookups showed the real cost nobody had named: the sheet asks "how much of this product is in the order" for every product, and each answer walked the whole cart (N x L, 83% of a 60-line rebuild). Edit Order was worse (it rebuilt its rows from the `ListModel` on every call).

**Rules:**
1. A speed question gets a number before a fix. Put the real helpers behind a throwaway script, copy only the SHAPE of the lookups (a scan per product stays a scan per product), vary the catalog size AND the second dimension (cart size, outbox size); the cost that scales with the second dimension is the one nobody guessed. Say what the number is (V8 floors, ratios carry over) and what it leaves out.
2. When a hook is called once per catalog row, a scan inside it is N x L. Build ONE index when the build starts, not a cache keyed on an array's identity (an in-place change makes that stale) and not an index inside the model (the model's `orderLines` may be a notifier copy while the live rows decide).
3. Give the build an explicit scope: optional `beginBuild` / `endBuild` hooks, begin first, end in a `finally`, a missing or throwing hook ignored. The hooks read the index while it is open and scan the live data when it is not. The slow answer is always still there, so a scope that cannot be made costs time, never correctness.
4. The gate of the scope is one property: set it LAST on begin, clear it FIRST on end (a half-made scope is never read). Plain properties, not an object mutated in place. Pin the order in the source test.
5. An index is a tagged object (`{ qtyIndex: true, field, rows, sums }`), keys prefixed (`"k:"`, so `__proto__` is an id), junk in the optional argument ignored. It remembers the rows and the quantity key it was made from, and `indexFits` trusts it only for those, by identity: a guard, not a cache (nothing is reused across builds). An index trusted by shape alone answered a wrong number for another list or the other key, and a too-low count in the order means MORE stock offered (PR #210 sweep). Its rules are the scan's, line for line (same id match, same quantity rule, same summing order so fractional sums are equal); prove it with a matrix and a seeded monkey comparing both answers.
6. A speed regression gate must not read a clock. Count what the change removed (cart reads, `ListModel.get` calls) and assert it does not grow with the catalog (40 vs 800 products), against the scan's count as the oracle. Keep the timing tool in `scripts/bench` as a tool; make it cross-check that both ways return the same view and exit 1 if not.
7. Run the dialogs' real hook literals and real row-snapshot functions in a `vm` sandbox with a counting `ListModel` double. A value-equal change (the index instead of the scan) cannot be seen by comparing answers: add assertions where the index and the lines DISAGREE (the same array emptied in place AFTER it was indexed, zero in the index and a number in the lines) so a mutant that ignores the index dies, and where the index and the rows it is handed are NOT the same (an equal copy, a shorter list, the other key, a stale index, `sums` as an array): there the scan must answer, never the index.
8. Name what you measured and did NOT fix (the floor that still grows with the catalog, the `ListModel` appends, the outbox scan) in KNOWN-ISSUES with the number that decides when to build it.

**The check:** `node --test functions/test/pickerS5dWiring.test.js`: green. `node scripts/bench/pickerBench.cjs --quick`: exits 0. On a device: checks 134 to 136 (cart of 3 and of 20 lines feel the same).

## Skill 183: Give every control of a sheet a name, a role, an action and a 48 dp target, put the spoken words in a tested pure helper, and prove a control's hit area from source before anyone runs a screen reader

**Why:** The product sheet had S2's and S5c's TalkBack work on its toggle, steppers and quantity field, and nothing on the controls it borrowed: the category chips were a bare `Rectangle` and `MouseArea` (readable as text, no action, 32 dp), the search clear button and the sheet's X had no name ("unlabeled button"), and the row never said its price. A screen reader user could not filter by category, clear a search or close the sheet by name. No device was reachable, so the work had to be right from source and provable in Node, with what only a phone can show written down.

**Rules:**
1. Audit the whole surface, not the control you came for. List every interactive item on the sheet and its role, name, action and size; the gaps are in the controls you did not write (shared components). Count unnamed `AbstractButton` blocks over the whole app with a script and put the number in KNOWN-ISSUES, so the next slice has a worklist instead of a feeling.
2. A `Rectangle` plus `MouseArea` is invisible to a screen reader as a control. Give it `Accessible.role`, `name`, `checked` where it has a state, and `Accessible.onPressAction` calling THE SAME function the tap calls (`chip.choose()`), so the two cannot diverge. Mark the painted child text `Accessible.ignored: true`, or the control is two stops. The press action bypasses `enabled` as far as source can prove, so that function returns first thing when the control is disabled (the stock register dims its chips during a load).
3. Single select is `RadioButton` plus `checked`; an on/off row is `CheckBox` plus `checked` plus the press and toggle actions; an icon button is `Button` plus a name that says what it does ("Clear search", "Close"). A name speaks what the picture shows with a comma where the picture has a dot ("Pending, 3").
4. A touch target is 48 dp or the reason it is not is written down (the search clear button is the field's own 44 dp: the field height is shared). Keep the painted size and widen the target: a wrapper `Item` that keeps the size the layout reserves with a larger button centred on it, or a wrapper taller than the pill. A parent that clips (`Flickable`) clips the target too, so the row must be as tall as the target. Let the row follow the content: measure one line of the chip's own font with `TextMetrics` and size the pill and the row from it, or a big system font clips what a fixed 48 dp row holds.
5. Words with right and wrong answers go in a pure helper (`PickerSpeech.row`): order of parts, a price only when it is true, a part spoken once, a quantity only when it is a whole number above zero, junk in means an empty string out and never "undefined" or "NaN". Pass already formatted text in (a store stays out of the helper). Bind it in QML with the object literal written out, so the binding re-reads when a field changes.
6. A model that cannot tell two cases apart (price 0 for "no price" and "free") cannot be spoken about honestly: say nothing about price for 0 and write the cost in KNOWN-ISSUES before adding a role to every row.
7. Run the glue, not only read it. Evaluate the row's name binding against a row double, `chip.spoken` for string and object entries, and `chip.choose` in a `vm` with a counting signal (the selection must be set BEFORE the signal fires, once), and refuses when `enabled` is false or missing). Prove the helper reads the keys the REAL model gives a row: build rows with `PickerSheetModel.build` and assert every key the speech reads is there, or a renamed key silently turns the speech quiet.
8. Guard the surface by count: every `AbstractButton` block of the files you touched says its `Accessible.name`, with the exact count per file, so a new unnamed button fails. When you change a SHARED component, list every consumer in a test and assert none overrides what you changed (a chip height), and scan the tree so a new consumer fails the list until someone looks.
9. Hand-mutate the QML text too (role, checked, press action, 48 to 40, row ignores the pill, name removed, emit before select): the wiring tests are only as good as the mutants they kill. Where a mutant is equivalent (`>= 1` against `> 0` after `Math.floor`), simplify the code instead of keeping a guard that does nothing.
10. Write down what only a device can answer (does TalkBack read the row twice, is a touch outside the wrapper delivered, how three shared layouts look) as numbered device checks and KNOWN-ISSUES items; do not claim it.
11. A "fully round" radius token (999) is a stadium only while the box is one line tall: Qt clamps it to half the height, so a box that now grows gets a radius that grows with it and the curve cuts the first and last line. Cap the radius at half the old fixed height and test the curve against the text padding (`cornerInset`: `r - sqrt(r^2 - (r - vpad)^2)` must stay under the side padding) at every height, with the old radius shown to fail. Found only by the review sweep, not the first pass: when a slice changes a box from fixed to growing, list every property that was written for the fixed size (radius, shadow, clip, border) before the code is done.
12. A `Text` that shows a sentence assembled from outside (errors, names) is `Text.PlainText`, and so is any hidden copy that measures it; `AutoText` renders a body that starts with `<html>` as markup.

**The check:** `node --test functions/test/pickerSpeech.test.js functions/test/pickerS5e1Wiring.test.js`: green; `node functions/test/testSupport/pickerTwin.js --write` changes nothing. On a device: checks 141 to 150.

## Skill 184: Animate a progress value, not a position, when the size it depends on is laid out later; put an overlay's sums in a pure helper; and measure wrapped text with a hidden unwrapped copy that nothing feeds back into

**Why:** The toast pill was one unwrapped `Text` in a fixed 40 dp rectangle, so the 11 of 42 toasts that are 80 to 134 characters were cut at both screen edges, and the cut half was the action ("Please re-check and re-import them"). A wrapping pill is taller, so its resting position changes with its text; the obvious fix (raise the animation's `to` by the extra height, KNOWN-ISSUES 26's own recipe) reads the height once, when the animation starts, and a Qt `Text` may not have laid itself out yet. Nobody could check that timing without a build, so the design that does not depend on it was taken (picker S5e-2, `qml/helper/ToastLayout.js`, `ToastHost.qml`).

**Rules:**
1. Count the real inputs before designing the container: `grep -rho 'Toast.show(' | wc -l`, then the lengths. "One line" had been written down as a limit in three places (KNOWN-ISSUES 26, `NewOrderPicker.js`, Skill 162 rule 10) and nobody had counted how many messages broke it.
2. When a position depends on a size that is laid out later, animate a PROGRESS property (`rise`, 0 to 1, no binding on it) and derive the position from it, the size and the container (`y = layerHeight - rise * (clearance - minHeight + height)`). The position then follows a late layout, a keyboard that closes and a rotation, and the old "an animation does not remove a `y` binding" lead disappears with no device run.
3. Keep the old resting place exactly for the old case and test it as a regression (`TLY-10`: a one-line pill rests at layer height minus 110); a taller pill grows away from the edge it must not enter (upward, not into the tab bar) and the test checks the bottom edge for every height.
4. Put every sum (width, text width, height, reading time, position) in a pure `.pragma library` helper that takes already scaled numbers; the QML only binds. Derive its QML twin from the Node test so the real engine runs the same bodies in CI.
5. Measure wrapped text with a hidden, never-wrapping copy: its `implicitWidth` is the one-line width. Then write the dependency graph: the pill width reads only the copy; the text width reads the pill width; the pill height reads the text height; nothing reads back. Pin it in source tests (the copy has no `wrapMode`, width, anchors or elide; the pill width must not mention the wrapped text's width).
6. Rounding: `(w + pad) - pad` can be a hair under `w` and drop the last word to a second line. Make the container `ceil(w) + 1 + pad` and prove the text is never narrower than its own line with a seeded random run over widths and fractional paddings.
7. Bound what can grow. Lines: a cap with an ellipsis (6), chosen from the longest real message at normal and large font, with the cost written down (the end is cut past 2x, KNOWN-ISSUES 103). Time: reading time grows with length between a floor and a ceiling (5 to 10 s), as one tested function; a toast that grows must not also vanish before it can be read.
8. Source-shape tests find a node by searching for it, never by "the third line after `id:`": moving a property above `z` for the lint order broke two old tests that counted lines. Run the lint, read each finding, and write down a false positive (`BND-2` fires on any imperative `.text =` once any `text:` binding exists in the file) instead of contorting the code.
9. Hand-mutate the helper AND the QML text (32 here: no slack, no ceil, no cap, no floor, grow downward, ignore layer height, animate `y`, `WordWrap`, no elide, the copy wraps, the width reads the wrapped text, fixed height): all must die.
10. Write down what only a device can answer (does the text really wrap, Qt's `contentHeight` timing, the pill over a sheet footer, TalkBack reading the cut text, a toast that is never announced) as numbered device checks and KNOWN-ISSUES items; do not claim it.

**The check:** `node --test functions/test/toastLayout.test.js functions/test/toastHostLayer.test.js`: green; `node functions/test/testSupport/pickerTwin.js --write` changes nothing. On a device: checks 151 to 161.
## Skill 185: A planner that wraps a doc another function builds must check what holds for ANY correct doc, and prove it against the real builder

**Why:** NO2 (`OrderPlan.js`) takes the order doc `OrdersStore._normalizeOrder` already makes, because a second copy of the discount and tax rules would drift. But the server checks only the STRUCTURE of a `createOrder` (D-NO-5b), so the planner is the last guard on the money of a sale. The answer was invariants, not rules, and a probe that runs the real builder.

**Rules:**
1. Do not rebuild what another function owns. Take its output, swap the id for the token, copy a WHITELIST of its keys (a drift test compares the key lists with the REAL function), and check invariants that hold for any correct output (items = sum of quantities, subtotal = sum of quantity x price, 0 <= discount <= subtotal, total = subtotal - discount + tax).
2. Test each invariant with a doc whose OTHER fields stay consistent. A discount of -5 with the old total is refused by the total check, so it proves nothing about the discount bound; set the total to match the bad number. Hand mutants showed this: 5 of 12 survivors were exactly these bounds.
3. Run the REAL builder in a vm (`extractFunction("model/OrdersStore.qml", ...)`) over thousands of random carts, then the planner, the real validator, the real apply and the reader (P-1, 2500 carts). That is what proves "the planner accepts every doc the app can make"; a hand-written fixture only proves the fixture.
4. A mutant that survives is one of three things: a missing test (add a row), a redundant line (delete it: `typeof name` was covered by the trimmed-empty check, `results.length` by the mint/create counts), or a true equivalent (simplify: two roundings equal one for whole cents; prove it by search, not by argument).
5. A new planner that imports another planner for shared functions widens that planner's wiring guard. Two planners sharing three functions is the limit; a third gets its own helper file (KNOWN-ISSUES 112).
6. Refuse what the server will not check and the UI always guarantees only when its absence would be silent and permanent: a completed create (no stock taken), a fractional quantity, a non-finite money value (JSON turns it into `null`). Keep pure UI wording rules (a 2-character customer) in the UI.
7. The planner is the last guard, so give every value the limit the app already has for it at another entry point (a price is at most `RestockFlow.MAX_UNIT_COST`): a new entry without the cap is the gap, and the limit lives in ONE constant that a test pins (R-3). Found in the NO2 review: New Order's unit-price field had none, so a 20-digit price was finite, consistent and accepted.

**The check:** `cd functions && node --test test/createOrderPlan.test.js` is 34/34 and P-1 reports no failure over 2500 carts.

## Skill 186: Count unnamed controls with a scan that reads only a button's own properties, and give a button one translated word that the picture reuses

**Why:** KNOWN-ISSUES 97 said 8 unnamed buttons. Its scan counted any `text:` line in a block as a name, so a `ToolTip.text:` (hover only, never on a phone) hid two buttons; the true count was 10, and 13 more draw their label only in a child `Text`. A number from a lenient scan is a wrong number that looks measured.

**Rules:**
1. Scan depth-aware: strip comments, blank string contents, match braces, then look only at the button's own depth-1 properties. `ToolTip.text`, a `text:` inside a child, an `Accessible.name` on a child, and the words `text:` or `Text {` inside a string are not the button's. Keep the scanner in one support module (`testSupport/qmlButtonScan.js`) and test it with hand-made snippets and a seeded random run against a generator.
2. Turn the scan into a RATCHET, not a one-off count: zero icon-only unnamed buttons under `qml/`, the known remainder pinned by file and count (a new one fails, a fixed one forces the pin to be updated on purpose), and every exception justified and checked (the dead `OrderRow` must stay unused).
3. An icon-only button gets `Accessible.role: Accessible.Button` and `Accessible.name: qsTr("...")`. A toggle that changes meaning (a plus that becomes a close) names what a tap does NOW: two `qsTr` literals in a ternary, never a concatenation, and a test runs the real expression in both states and asserts the words differ.
4. A shared icon component (the FAB, `IconActionButton`) takes a `label` property and speaks it; a ratchet pins its users and that each passes a translated label, because a default empty name is silent. A label that follows a badge or a state (a bell with a count, a filter that is on) is a ternary of `qsTr` literals and a test runs it in both states.
5. A button that shows a word gets that word once: its own `text` (the spoken name) and a `contentItem` that draws `text` plus any decoration (the chevron), so the picture and the name cannot drift and a screen reader never reads a glyph.
6. A hit area grows by height only when the width is already settled: `Layout.minimumHeight`, not `preferredHeight`, so it grows with a big system font instead of clipping; set `verticalAlignment` explicitly; leave padding and font alone.
7. Do not resize what you cannot see: a header slot or a card row sized to fit its buttons changes layout when a button grows. Name it now, write the size down (KNOWN-ISSUES 119).
8. Hand-mutate the QML AND the scanner (21 and 11 here: a dropped name, both states the same word, a missing label, 28 dp back, a chevron in the name, a fixed preferred height, a fourth FAB without a label, a new unnamed button, a `ToolTip.text` counted as a name, strings not blanked, nested buttons skipped). Read each survivor: the one that lived was equivalent (`{` against `{}` in the flattened text); the first run of the name rule let a concatenation through and was tightened.
9. Say what the scan cannot see: tap targets built from a `MouseArea` (KNOWN-ISSUES 122), unnamed text fields (120), and whether the Android bridge reads a child `Text` (97).
10. A scan of raw buttons is blind to every component whose ROOT is a button (the root is skipped on the theory that each use names it, and nobody checks the uses). Scan the INSTANCES of each such wrapper (`scanInstances`) and pin the list of root-button components with what speaks for each one, so a new wrapper is a decision. The review sweep of PR #215 found 11 unnamed header buttons this way after a ratchet that said zero (KNOWN-ISSUES 97, 123).

**The check:** `node --test functions/test/pickerS5e3Names.test.js`: green (41 cases). On a device: checks 162 to 179.

## Skill 187: Name a button that draws its words in a child Text by pointing at that Text and hiding it, name the row when a word repeats, and scope every wiring guard to one block

**Why:** S5e-3a pinned 13 buttons whose label lives only in a child `Text`. Giving each a second copy of the words in `Accessible.name: qsTr("...")` makes two strings that drift; leaving the child `Text` readable makes a screen reader stop twice (button, then its own words). Eleven of the 13 are fixed here; two stay on purpose. A wiring guard also hid a removed name because it searched from a marker to the end of the file.

**Rules:**
1. A button that draws its words in a child `Text` gets `Accessible.name: <textId>.text` (or `Accessible.name: text` when the button has its own `text`), and that child `Text` gets `id` and `Accessible.ignored: true`. One `qsTr` stays where it was, name and picture cannot drift, a ternary (Sales "See all" / "Show less") follows for free, and a swipe makes ONE stop. When the drawn words carry a decoration the screen reader must not say (the "›" of a link), use Skill 186 rule 5 instead: own `text`, `contentItem` draws `text + "  ›"`.
2. When the same visible word repeats on every row of a list (Default, Remove, Suspend), the name says which row: `qsTr("Remove %1").arg(modelData)`, and it still contains the visible word (WCAG 2.5.3, label in name). The row word is data and is read verbatim; a test pushes hostile data through it (`%1`, `$&`, quotes, emoji, Devanagari, a newline, 300 characters).
3. A field's name carries its subject and its unit: `Price of %1`, `Discount of %1, percent` / `, flat amount`. A unit that sits in a separate toggle beside the field is part of the name, or the number and the unit are two stops that can disagree.
4. A component whose root is a button and that shows `label` plus a value (a settings row) speaks one stop, "Language, English"; the join of two DATA strings is the one concatenation `S5E3B-22` allows, and the child `Text`s are ignored.
5. A test of a name runs the real expression with a `qsTr` that has the real `.arg`, and the replacement must be a FUNCTION (`s.replace("%1", () => v)`): a string replacement treats `$&` in an item name as a pattern and the test then agrees with the bug it should catch.
6. A wiring guard that searches from a marker to the END of the file passes when unrelated code below the marker happens to match. Scope it to the marker's own block. The symptom is a mutant test that starts failing after an unrelated edit: the guard is the bug, not the new code (KNOWN-ISSUES 126). Before trusting a guard, run it against its own mutant after adding the same kind of line elsewhere in the file.
7. Leaving a control unnamed is a decision, not an omission: pin it by file with its reason (a card that holds other buttons, KI 127; dead code, KI 128), so naming it later fails a test and forces the doc update.
8. Check the handler before naming a control. Naming a button that does nothing (five Profile rows, KI 129) makes it announce as actionable. Write the finding down; do not "fix" it by deleting product rows in an accessibility slice.
9. A scan that reads fields (`scanFields`) uses the same depth-aware rules as the button scan and a `\b` before the type so `AuthTextField` is not a `TextField`; a hand-made tree test covers each type it claims to see (the one mutant that survived was a type that does not occur in the tree).
10. Words that are spoken come from `qsTr`: a source string that feeds a name (`"Stock"`, `"Remove"`) is wrapped in the same change.
11. A name built from ROW DATA (`.arg(modelData.name)`) needs a fallback for empty data, in the same expression: `.arg(model.name || qsTr("item"))`, the word the activity text of the same dialog already uses. Without it an imported or legacy line speaks "Price of ". The monkey test must feed an EMPTY name and assert the fallback; `out.includes("")` is true for any string and proves nothing (PR #216 sweep F-1).

**The check:** `node --test functions/test/pickerS5e3bNames.test.js functions/test/pickerS5e3Names.test.js`: green (70 cases). `node --test .github/scripts/__tests__/*.test.js`: green. On a device: checks 180 to 192.

## Skill 188: A wire slice copies the proven shape, returns the outcome as a status, and tests the route bodies it touches

**Why:** NO3a wired `OrdersStore.addOrder` to the `createOrder` operation the way AP3a wired add product. Three things were new: the answer can arrive AFTER the dialog closed and still has to trigger a follow-up (auto-approve), a replayed answer must not be trusted, and the first mutant run left three survivors that were all in `DataModel`, which no test touched.

**Rules:**
1. Copy the AP3a shape: pure refusals first (their own text even offline), then the connection check, then ONE `recordOperation(..., { awaitServer: true })`; a `_settled[key]` flag set by the waiter and consumed by the Gateway signal so one answer is applied once; `_names[key]` for rejection texts; `onXApplied/onXRejected` as the only entry for a late answer.
2. The callback is `(ok, id, refusal, status)` with `status` in `applied | replayed | queued | unconfirmed`. A boolean cannot say "saved, not confirmed", and a plain retry after `unconfirmed` is a second order. Give the deferred outcomes their own dispatcher signal (`orderCreationDeferred`) so the dialog can close with a toast instead of an error.
3. The store stays data-only: `onCreateOrderApplied` RETURNS the new id (or `""` for a settled, replayed or unreadable answer) and `DataModel` decides to auto-approve. A replay or an unreadable answer returns `""`, so nothing is completed on data that may be stale. The LIVE path must say the same thing: a live replay carries the real id (the sheet may close) but its own status `replayed`, because the caller cannot tell a replay from a first answer by asking the list (whether a sync already landed the order is a race).
4. Delete arguments that lie. `items`, `total` and `status` were ignored or refused once the planner existed; removing them touched five files, but a source pin (`items:`/`total:` absent from the store's doc) keeps them out.
5. Delete a loop another function already does, after proving it: W-2 compares `qty` and `quantity` lines and the inventory tax path.
6. Test every DataModel body the slice adds by extracting it from the `Connections` block (`extractFunction("model/DataModel.qml", "onAddOrder")` works for `function onX(` handlers) and running it with fakes. Mutants that touch only DataModel survive otherwise.
7. A "no page names X" guard also fails on a COMMENT that names X. Say "an atomic order operation" in a dialog comment.
8. A fix to an e2e helper that flips `AuthService.isOnline` must capture and restore the fixture token (`init()` wipes it); one `_withOnline` per file, safe to nest, with a source guard.
9. Check a pure helper's edge inputs with a mutant, not by eye: `index < 0` let `NaN` through as "Line NaN"; `!(index >= 0)` does not.
10. A rule written in a design doc ("never auto-approve a replay") is only as true as the TEST of every path that reaches it: the late path was tested and the live path was not, and its test even locked in the wrong status. When a rule has two entry points, write the test for each.
11. A dialog that cannot run headless still gets its source pinned: the busy guard first, `busy = true` before the emit, every answer handler guarded by `busy` and clearing it, a close in a `finally` (`newOrderDialog.guard.test.js`).

**The check:** `cd functions && node --test test/orderWire.test.js test/orderFlow.test.js test/orderE2eHelpers.guard.test.js` is 15 + 7 + 10 green, `test/newOrderDialog.guard.test.js` adds 6, and the 28 hand mutants listed in the test plan plus the 3 of the review sweep are all killed.

## Skill 189: Audit font scale and system theme by reading source with a ratchet, pin what the app leaves to the palette, and say what the source cannot prove

**Why:** S5e-3c had to answer "does the picker survive a big font and a dark system theme" without a build. Two facts decided everything. `sp()` follows the system font and a bare `pixelSize: 14` does not (378 sizes, 25 bare, none in the picker arc). The app has ONE light palette (`Constants.qml`), so a dark system theme can only reach what the app never colours: the typed text and hint of a `TextField` on a fixed light fill. Five picker fields had that gap; 344 of 347 `Text` did not.

**The rules:**
1. Count before you fix. A script over the whole tree (`qmlThemeScaleScan.js`: `scanColors`, `scanPixelSizes`, `scanHex`, `scanFixedHeightText`) turned "audit the themes" into six numbers, and the numbers showed which half of the roadmap line was empty (there is no dark theme to audit, only palette leaks).
2. A colour the app leaves to the palette must be pinned wherever its FILL is a fixed colour: text colour `Constants.textPrimary` while enabled, `Constants.textMuted` while disabled (the pair `AppComboBox` already uses), hint `textSecondary`. The pin reads the field's own `enabled`, not the dialog's.
3. Pin the colour pair with arithmetic, not by eye: `contrast()` on the token hex values (WCAG relative luminance). The muted token is 2.56:1; a test that says so keeps it from becoming a hint colour by accident.
4. Fix what is inside the slice's scope; ratchet the rest with the reason for every entry (dead helpers), so the next person's fix fails a test and forces the doc update. Dead code is deleted, not fixed. A same-class defect one screen over (the login fields) is NOT out of scope just because the page differs: it was deferred first and fixed in the PR review, 8 lines, own commit, because the worst case (a typed password) lived there.
5. A scan counts only the block's OWN depth-1 properties (`border.color` and a child `Rectangle { color }` are not the field's colour); decoys for each are in the scanner tests, and a seeded monkey of 300 generated blocks checks the scanner against its generator.
6. Run the mutants BEFORE believing the tests: three of 17 needed work (a no-op mutant that proved nothing, a raw-size check that `13 + extra` now catches, a wrong escape in the mutant itself).
7. Say what the source cannot prove, in the same PR: clipping at 2.0x, the real dark scheme on Felgo, the switch paint. They are device checks 194 to 202 and KI 142, 145, marked UNVERIFIED.
8. Audit EVERY control type, not the one you already know. The first pass listed `TextField`, `Switch`, `SpinBox` and missed a live popup that is wholly palette-driven (`InlineDatePicker`); and it advised `color:` for a `SpinBox`, which has no `color` (typed text comes from `palette.text`, so QML would refuse the file). Before writing a fix for a control, read the control's own source (Qt `basic/<Control>.qml`) for the property it reads, and pin it with a test that also fails on the wrong property name (`S5E3C-23`).

**The check:** `node --test functions/test/pickerS5e3cAudit.test.js`: green (23 cases). `node .github/scripts/skills-index.js --check`: current. On a device: checks 194 to 202.

## Skill 190: Delete dead code only after a reachability scan proves it dead, take its test exceptions with it, and let a font change grow its container (and scroll it)

**Why:** S5e-3c left a list of five dead helpers (245 lines, no user) that still cost four ratchet exceptions, 18 bare pixel sizes, 44 colour literals and the app's only unnamed icon buttons. S5f deleted them. The same slice moved the last live screen with bare text sizes (`PhotoSourceSheet`) onto `sp()`, and a scaled font next to a fixed 56 row would have clipped.

**The rules:**
1. Prove "dead" by REACHABILITY (`deadQmlScan.js`): the roots are the files named in `main.cpp`, `CMakeLists.txt` and `src/` (not `3rdparty`); a file is live when a live file names it as a whole word in code with COMMENTS STRIPPED. A mention in a comment is not a use, a file whose only user is a dead file is dead (`StatusBadge` under `OrderRow`), and so is a dead cycle (the PR #220 review found the first version only counted "has any other user" and missed both). `qmldir` and `tests/` are NOT read: a `qmldir` line is a registration, not a use, and a QML test of a file does not keep it alive (KI 148). The first, comment-blind grep listed two unused files; the stripped scan listed three, and the third (`AnalysisService`) is dormant on purpose, a documented state, not dead code. Dead and dormant go in the same ratchet, each with its reason.
2. Delete in the same commit as the tests that carried exceptions for the file (`S5E3-05` list empty, `S5E3-07` down to one, `S5E3C-10`, `S5E3C-12`): an exception for a file that no longer exists is a lie that hides the next one.
3. Replace "this file stays dead" guards with ONE generic ratchet (`S5F-03`: the exact set of unreachable QML files) so the NEXT dead file fails a test, and keep one tiny guard that the deleted names are not mentioned anywhere (`S5F-02`).
4. Two commits, so the visual one reverts alone: A deletes, B changes a look. The owner can veto B without losing A.
5. A size moved from a bare number to `sp()` uses a TOKEN whose value equals the old number, and a test reads the token (`S5F-09`): the look at scale 1.0 is unchanged by construction, and the test fails if someone retunes the token.
6. A fixed height next to text that now scales becomes `Math.max(old, content + pad)`. The floor keeps today's look; the row grows only when the text needs it. Test the formula by EVALUATING the expression read from the file on seeded random heights (`S5F-11`), not by matching its text alone.
7. Commit before you run mutants. A mutant loop that ends in `git checkout <file>` throws away uncommitted work (it did, once; redone). A mutant that changes a value but not a count is a no-op against a count ratchet: add a literal instead of editing one.
8. A container that grows with a scaled font must also SCROLL and its text must WRAP. PR #220 review: rows that grow (rule 6) leave a sheet taller than its 80% cap when the phone is turned sideways at about 1.3x, and a long label runs out of the row at about 2.0x. Use a `Flickable` around the content (the Popup height keeps reading the layout's `implicitHeight`; a `ScrollView` races on first open, see `BottomSheet.qml`) and give the label column `row - icon - spacing` with `wrapMode`. Own commit (C), revertable alone. Do not write a comment that names a scroller that is not there (the old one did).
9. Say what the source cannot prove: a type loaded from a computed string, and how `sp()` paints on a real phone. They are checks 207 and 203 to 205, and KI 147.

**The check:** `node --test functions/test/pickerS5fDeadHelpers.test.js`: green (16 cases). `node .github/scripts/skills-index.js --check`: current. On a device: checks 203 to 212.

## Skill 191: A money text field is read once, by the same reader as every other money field, and a refusal says why next to the field

**Why:** NO3b fixed the New Order unit-price field, which read text with `replace(/[^0-9.]/g, "")` + `parseFloat`: `-5` became 5, `1e5` became 15, `12abc` became 12, and a blank or huge entry was dropped with no word. The fix is small; the traps around it are the lesson.

**Rules:**
1. A field has ONE reading of its text and it is the app's reading: reuse the other money fields' reader (`AddProductFlow.moneyState`, limit `RestockFlow.MAX_UNIT_COST`) through a public alias, never a copy of its regex. A test that the field and the planner agree on the limit (the top value is planned, the next is refused by both) keeps them together.
2. Never parse the field's own DISPLAY. A field that shows `₹1,20,000` when idle and `120000` when focused will be asked to commit its display on a focus loss, in whichever order Qt runs `editingFinished` and `activeFocusChanged`. Compare the text with the stored value and the formatted display first; equal means "nothing to commit", with no parse and no message.
3. Three outcomes, not two: `unchanged`, `set`, `refused`. Enter fires `accepted` AND `editingFinished`, so the second call sees the reset text; `unchanged` must touch nothing, or it wipes the message the first call just recorded.
4. Show the reason next to the field, as text AND as a second cue (red border), and expose it as the field's `Accessible.description`. Keep it in the DIALOG, keyed by the line's id: a cart change rebuilds the rows, and a message held by a row vanishes unread. Prune it when the line leaves; clear it when the field is tapped or typed in.
5. Test the REAL body of the dialog function (`extractFunction("pages/NewOrderDialog.qml", "_setLinePrice")` in a vm with the real `formatCurrency`) and pin the QML wiring around it from source; a hostile-alphabet monkey (20 000 texts) asserts every committed value is plain, in range and plannable through the real planner.
6. Probe a function's index guard with `NaN`, `undefined`, `"0"`, `0.5`, `Infinity`: `idx < 0 || idx >= n` lets `NaN` through and the body then threw. `!(idx >= 0 && idx < n) || Math.floor(idx) !== idx` does not.
7. Before editing a line in a QML file, grep `functions/test` for a pin on its exact text (`S5E3-21` pinned the focus line). Update the pin with a comment saying why; do not loosen it blindly.
8. The same defect found in a second dialog (Edit Order, KNOWN-ISSUES 151) is logged with a fix shape and a reason it is not folded in; it is not silently fixed in a slice whose design and tests are about another path.
9. A fresh sandbox has no `functions/node_modules`: a full-suite run with a dozen "Cannot find module" failures is the environment. Run `npm ci` in `functions/` first, then count.
10. A mutant runner that times out leaves the LAST mutant applied. Run it in the background (`nohup ... &`), poll its log, and `git diff` the source before committing.

**The check:** `cd functions && node --test test/orderFlow.test.js test/orderPriceCap.test.js test/newOrderDialog.guard.test.js test/pickerS5e3Names.test.js` is 16 + 17 + 9 + 41 green; the full suite is 2420 green after `npm ci`; the 24 hand mutants in the test plan are all killed. On a device: checks 1 to 20 of `test-plans/2026-11-24-no3b-order-price-cap-test-plan.md`.
11. A refusal is not handled until the SUBMIT path knows it. Tapping the submit button blurs the field, records the refusal and runs submit in one gesture: the order went out at the old price, unseen. Submit refuses while a refusal is unread.
12. Never rely on a focus event to commit typed input. A `MouseArea` takes no focus, platforms differ on buttons, and Qt's order of `editingFinished` and the focus handler is not yours: settle the field explicitly before reading or rebuilding the model, and let the focus handler reformat only text the person did not change.
13. Test the sequence, not only the function: a stand-in Repeater that rebuilds rows, running the real handler text, in both event orders and with no event, found all of 11 and 12 without Qt.

## Skill 192: A deletion touches every ratchet that names the file, and a mutant loop must clean untracked files and never edit its own test

**Why:** S5g deleted two unused QML buttons. Three tests named them (the roots-of-raw-buttons list and its `text` pin, the set of unreachable files, the colour-literal table); the reachability scan of Skill 190 reads `qml/`, not `functions/test/`, so it cannot find a name pinned in a test. Then the mutant loop went wrong twice, in ways that looked like success.

**The rules:**
1. Before deleting a file, grep its NAME across the whole tree including `functions/test/` and `docs/`. A name in a test is a ratchet entry or a fixture; each one changes in the same commit as the deletion (Skill 190 rule 2). A look-alike decoy string in a scanner test (`AuthPrimaryButton { }` as a type that must NOT count) is input, not a reference: leave it.
2. After the deletion, run the three families that count things: the list of roots, the table of literals, the set of unreachable files. If the change leaves them green on the first run, check that they would have failed (mutant 1: put the file back).
3. A mutant loop resets with `git reset --hard HEAD` AND `git clean -fdq -- qml tests CMakeLists.txt`. `reset --hard` does NOT remove files the mutant ADDED: the first loop left the restored file behind, and every later mutant was "killed" by the leftover, so the whole run proved nothing. Print a baseline first: it must be empty (no failures) or the loop is not trustworthy.
4. A mutant changes the code under test, never the test. A first mutant 11 edited the test to drop the check it wanted to prove and then "survived". Redo it by changing only the code.
5. Read each killer list, not just KILLED. A mutant that is killed by five tests, four of them unrelated, is killed by pollution (rule 3); a clean kill names the one or two tests that own that behaviour.
6. A whole-word matcher gets look-alike decoys in its own test (a comment, a longer name, a shorter name, a prefixed name, an empty tree) and a seeded monkey with an expected count known by construction (`S5G-03`, `S5G-06`).
7. A scanner that proves "nothing names this file" must read EVERY kind of file that can name it: QML, JS helpers (`Qt.createComponent` takes a string), a `qmldir` in any folder, tests in sub-folders, C++ and CMake. The first S5g matcher read QML only and four folders; the review sweep found it by listing what the repo really holds (54 JS files under `qml/`) and added a decoy test per kind. A hand-built-tree test must remove its temp folders (`test.after`): 300 monkey trees left 303 `s5g-*` folders per run until fixed.

**The check:** `node --test functions/test/pickerS5gAuthButtons.test.js`: green (9 cases). `node .github/scripts/skills-index.js --check`: current.

## Skill 193: A value whose unit can change is re-checked under the new unit, and a validation rule is applied wherever the value can stop being valid

**Why:** NO3c. The order totals clamp a discount, so a flat 500 switched to `%` was silently 100%: a free line. A clamp downstream hides bad input; it does not validate it.

**Rules:**
1. A unit toggle is an input event. Read the number (the typed, uncommitted text if the field is in use) under the NEW unit; if it does not fit, reset to the harmless value and say so. Never carry it across and let a clamp decide.
2. A limit that depends on another field (a flat discount on price x quantity) can break after entry. Check it again at submit, naming the line.
3. A new submit-time rule must not lock old data: skip a line identical to the saved one, and test the legacy case.
4. Compare money with a tolerance (`0.7 * 3 < 2.1`).
5. Where rows are updated in place (`ListModel`), keep a row's message in a row role (declare it in EVERY append); where rows are rebuilt, keep it in the dialog keyed by id.
6. A field's `text:` binding dies at its first imperative assignment: after changing the value from elsewhere (a pill), set the field text by hand, and ONLY when the value changed: a no-op tap (the side already selected) must leave the typed text alone (PR 222 sweep F1).
9. "Commit the field in use before the rows rebuild" holds for EVERY assignment of the rows' model: grep them all (`selectedProducts = `), not only the ones the bug report names. The picker's apply was missed (PR 222 sweep F2).
7. Test both dialogs with ONE harness that runs the real handler text, looped over both sheets, plus a monkey that asserts "whatever is sent is inside the limits".
8. Never let a time-limited command mutate the working tree: run mutants on a COPY of the repo.

**The check:** `cd functions && node --test test/orderDiscountFlow.test.js test/orderMoneyFields.test.js test/orderPriceCap.test.js`. On a device: `test-plans/2026-11-26-no3c-order-money-fields-test-plan.md`.


## Skill 194: A Dependabot alert is ranked by what it can reach, fixed with the smallest lockfile change, and pinned by a floor test

**Why:** DEP1. 27 alerts looked like one problem. They were three: 14 in `functions/` (deployed to production on merge), 11 in the root lock (dev test tooling) and 2 for `sharp` in `scripts/` (a local icon tool). `npm audit fix --force` on the root suggested DOWNGRADING `firebase` 12 to 9.14.0. Dependabot's own PR #178 was 4 weeks stale (`mergeable_state` unstable).

**Rules:**
1. Rank by manifest first: `functions/package-lock.json` is shipped, so it goes first; root and `scripts/` are developer tools. Read `gh` / the API `dependabot/alerts` for `manifest_path` and `scope`.
2. Read the advisory and grep the call sites before calling it urgent (the `uuid` advisory is about `v3/v5/v6` with a caller buffer; `google-gax`, `gaxios` and `teeny-request` only call `v4()`).
3. `npm audit fix` WITHOUT `--force` in the shipped tree. In a dev-only tree prefer `npm update <only the flagged names>`. Before keeping either, compare the package sets of the old and new lock (removed, added, version-changed): 10 changed and 0 removed is a security patch; 76 changed and 76 removed is a framework roll.
4. NEVER run `--force` and never act on a "fix" that is a major or a downgrade without a design. Log what stays open and why.
5. Pin each fixed advisory's first patched version in `.github/scripts/__tests__/dependencyPatchFloor.test.js` (per lock, every installed copy, with the advisory's FIRST AFFECTED version as `from`, read from `vulnerable_version_range`: never a guess from the major number, because proxy-addr 1.x, busboy 2.x and node-forge 0.x are affected too). A fix with no floor test comes back with the next lockfile regeneration.
6. Prove the floor test with mutants: restore the old lockfile and the old `sharp` pin and see the matching test fail. Also mutate the TEST: a typo in a floor name, an old-major copy inside the advisory range and an unfixed prerelease must each turn it red (the first version of this test passed all three).
7. Do not merge a Dependabot PR whose base is old; the lock has moved. Do not close it yourself either: it is the owner's list. Before calling an old PR "superseded", read what it carries: PR #178 also carried a `firebase-admin` major and a red E2E, which is the lead for the next slice.
8. A change to `functions/package-lock.json` queues a production deploy on merge (`deploy-check`, then one approval tap in Environment `firebase-deploy`, then `firebase deploy --only functions,firestore:rules,firestore:indexes`). Say so in the PR and ask for one order flow and one photo upload after deploy (unit tests mock Storage).

**The check:** `node --test .github/scripts/__tests__/dependencyPatchFloor.test.js` (15 cases) and `cd functions && npm ci && node --test`. On a device: `test-plans/2026-11-29-dep1-dependabot-lockfile-test-plan.md`.

## Skill 195: A ListView owns its delegate's position, so a delegate never sets `x` or anchors; the side margin lives inside the row

**Why:** the stock register page rows hugged the left edge after **Load register**. The delegate had `x: dp(space4)` and `width: list.width - 2 * dp(space4)`. Since **Qt 6.7.1** a vertical `ListView` positions each delegate with `QPointF(0, y)` every time it lays rows out (`qquicklistview.cpp`, `pointForPosition` with `resetInactiveAxis = true`), so the `x` was thrown away and only the shrunk width stayed. Up to Qt 6.7.0 (checked at tags 5.15.2, 6.4.2, 6.5.3, 6.6.0, 6.6.3, 6.7.0) the delegate's own `x` was kept, which is why this pattern looks right in older code and examples. The header looked right because it is not a delegate.

**Rules:**
1. A `ListView` or `GridView` delegate root never sets `x`, `y`, `anchors.*` or an `anchors { }` group. Make the delegate the full list width (`width: list.width`) and put any side margin on an inner item of the row (`anchors.leftMargin` and `anchors.rightMargin` on a card that fills the root).
2. The row root is a plain `Item`; the visible `Rectangle` is its child. Put `Accessible.*` and the tap `MouseArea` on the card, so the screen reader's focus box and the tap area are what the person sees (the side gaps are not tappable).
3. Debug a layout bug from the framework's own source before touching the QML, and read it **at more than one version tag** (`raw.githubusercontent.com/qt/qtdeclarative/v6.x.y/src/quick/items/...`). One read found the cause; one version could not say since when, and the first write-up guessed "old behaviour", which was wrong.
4. A Felgo file cannot load under `qmltestrunner`, but the framework behaviour it depends on can: CI runs Qt 6.8, so write a stand-in `tst_*.qml` that reproduces the bug AND proves the fixed structure (`tests/tst_ListDelegatePlacement.qml`), and pin by text that the real files keep that structure. Only then is the device step a confirmation instead of the first test.
5. Guard the class, not the instance: `.github/scripts/__tests__/listDelegatePlacement.test.js` scans the view's own `delegate:` of every `ListView` / `GridView` in `qml/` (inline, qualified type, wrapped in `Component`, by `Component` id, and the root of local components it is built on). A delegate it cannot read fails too. A text guard needs a bad sample for every way the same thing can be written: the first version passed 7 of them and flagged a `Repeater` inside a list header.
6. A horizontal list resets `y` the same way. `Repeater` positions nothing; `Column` leaves a child's `x` alone and `Row` its `y`; `Flow` and `Grid` set both.
7. Text that comes from data (a product name) is `textFormat: Text.PlainText`: the default `AutoText` reads `<b>` or `<img>` in a name as markup.

**The check:** `node --test .github/scripts/__tests__/listDelegatePlacement.test.js` (20 cases) and `tests/tst_ListDelegatePlacement.qml` (CI). On a device: `test-plans/2026-11-30-register-list-alignment-test-plan.md` step 1.

## Skill 196: A shape check on an open op type pins what every honest planner keeps; test the validator's pass-through, and delete a check the normalised op already implies

**Why:** AO1 (order adjustment as one operation) is one op type, one structure check and one role line. The first mutant round left five checks alive: three were real gaps (the shared validator lets an `update` through with `before: null`, lets a `create` through with `after: null` (a `TypeError` on `after.batchId`), and a used mint), two were checks the normalised op already implies.

**Rules:**
1. Before writing a check, read what the shared validator does NOT enforce (`validateMutationRequest` never ties `create` to `before === null`). Each such gap gets a test row that makes the validator pass the bad op and our check refuse it, including a null doc that must not throw.
2. A normalised op carries `action`, `before`, `after` only for a mutation and `deltas`, `floors`, `clamps`, `movements` only for a delta. A `kind` test next to one of those is redundant: delete it and say why in one comment.
3. A mutant that cannot be killed is either dead code (delete it) or a deliberate one-line defence (keep it, name it as equivalent in the test plan). Never leave it unexplained.
4. Pin invariants an honest planner never breaks (the order stays `completed`, `adjustments[]` grows by exactly one with the history intact, a ledger row names this order and its own id, a decrease has a floor, and no delta has a clamp in EITHER direction: the engine lifts any result below a clamp up to it, so a clamp on an increase stores an unplanned quantity, PR #225 sweep); leave every field and every amount to the planner.
5. A source pin in an OLDER test that hard-codes a list this change extends (`OP_TYPES`) is updated in the same commit, with a comment saying which slice appended to it.
6. A role gate on one op type goes after validation (a malformed request is 400 for every role), with a role grid, a regression that the other op types still pass for the lowest role, and a source guard that names the exact roles.
7. The dormancy guard matches the op CALL (`recordOperation("adjustOrder"`), not the word: `adjustOrder` is already a signal and a store function of the old path.
8. Run mutants on the sources with a backup/restore loop and check `git status` shows only the intended files afterwards.

9. Read what the ENGINE does with each field you allow, not only what the validator checks: `clamps` were refused "on a decrease" because that is where they usually appear, but `applyOperation` applies them on every delta (PR #225 sweep F1). And say exactly what a role gate on one op type does NOT close (the same writes through other endpoints), in the code comment.

**The check:** `cd functions && node --test test/operationLogic.adjustOrder.test.js test/index.handlers.adjustOrderRole.test.js` is 31/31; `node --test` is 2517/2517.

## Skill 197: One table says who may do what; every gate asks it, and a role that is empty or unknown gets nothing

**Why:** the role rules lived in four places that could drift: `AuthStore` flags, about ten `_hasAnyRole([...])` literals in `DataModel`, the gateway, and `firestore.rules`. Three flags (`canViewFinancials`, `canViewSuppliers`, `canOpenProductDetail`) were written `role !== "staff"`, which is TRUE for an empty or misspelled role: an unknown role saw cost and supplier data. Separately, "my order" meant two different things: New Order guessed the seller by display name, the Orders page filtered by the staff link, so a staff login with no linked profile booked sales it could never see (RA-F1/F2, docs/superpowers/specs/2026-11-29-role-access-audit-design.md).

**Rules:**
1. A capability is a name in `qml/helper/RolePolicy.js` `TABLE`. A QML gate is `RolePolicy.can(role, "name")`, never a role literal, and NO role literal is allowed in `AuthStore`, `DataModel` or a page. A lock such as "staff cannot change who sold this" is a capability (`reassignSeller`), never `!AuthStore.isStaffRole`: a negated role test is TRUE for an empty or unknown role, so it fails open (PR #228 review F2).
2. Fail closed: `can()` is false for a non-string, an empty or unknown role, an unknown capability, and prototype names (`constructor`, `__proto__`): use `hasOwnProperty`, never `TABLE[name]` alone. Never write "everyone except X"; write who HAS it.
3. A server or rules role list that mirrors a capability gets a parity test that PARSES the real file (`isOwnerOrAdmin` in `functions/index.js`, `REGISTER_ROLES`, `isLedgerReader` in the rules, `canManagePhotos`), as `rolePolicy.test.js` RP-13..15 do. Change the table, the server and the rules together.
4. The matrix in the test is written out by hand, independent of the table, and also pins the owner's rulings (manager restocks; staff only approves their own pending orders). A test that derives its expectation from the code under test cannot fail.
5. One definition of "mine". An order belongs to a staff login through the staff-record link (`appUid`) and nothing else; no guess by name. A login with no link is shown a notice (`AuthStore.staffUnlinked`, `StaffScope.UNLINKED_NOTICE`) and cannot sell: an empty page that looks like an error to retry is worse than a sentence that says what to do.
6. Widening a role is a table row plus every UI entry point of the action: the card button, the dialog's own repeat of the check, and the DataModel gate. `RP-20` pins all three for restock.
7. Client gating is not security. Say so in the matrix ("Enforced by" column) until the server enforces it (slice RA2).
8. An empty list is not "nobody". `AuthStore.staffUnlinked` is claimed only when `StaffStore.listComplete` is true (every page in); while the roster loads, or after a failed load, the state is `staffLinkPending` with its own wording (`StaffScope.PENDING_NOTICE`). Set `hasMore = true` BEFORE blanking the list and in `clear()`, as `InventoryStore` does (PR #228 review F1).
9. A locked picker never decides the value. For anyone who may not reassign the seller, New Order reads the seller from the link (`AuthStore.currentStaffId`), not from the combo; and the combo list is built by `StaffPicker.build` (the one builder, also used by order detail) so the person's own profile stays selectable when it is on leave or suspended. A hand-copied loop that skips non-active staff books "Sold by (none)" and the order vanishes from its author (PR #228 review F3).

**The check:** `cd functions && node --test test/rolePolicy.test.js`. Hand mutants over the table, the gates and the wiring: 11 of 11 killed, plus 12 of 12 for the review fixes (RA1a test plan).

## Skill 198: A role decision is an allow-list flag, bound at every entry point, closed and guarded when access ends, and pinned by scans of the buttons and the sinks

**Why:** IE1. The owner decided staff get no import or export. The app showed Import/Export to every role on two pages, and a staff export carried cost and supplier columns that staff cannot see anywhere else.

**Rules:**
1. The decision is an allow-list row in `RolePolicy.js` (Skill 197), never `role !== "staff"`: an empty, unknown or wrong-case role must get nothing. Pin the flag's exact expression and the row's role grid in a test.
2. Bind every entry point (`visible: root.canX`) and default the page property to `false`, so a page someone forgets to wire shows nothing rather than everything.
3. Find the ONE place the action actually runs (every export builder is called only from `exportSheet.onFormatSelected`) and refuse there first: a role can drop while a sheet is open. Prove "only from there" in the test by counting callers.
4. An import refuses at every step where time passes: before the file picker, when the picked file comes back, and at write time before the first write, with a message and no partial write.
5. The scan counts the entry points per file. A new button fails the test until it is bound and listed, so the rule cannot rot silently.
6. Say in the docs what a client gate does NOT close (the same writes through the server endpoints) and log the server half separately.
7. Kill a mutant for every rule (unbind, default true, unwired page, each guard removed, a guard that falls through, the `!==` flag, a new unbound button).
8. Hiding the button is not enough once a sheet is open: bind an `allowed` property to ONE predicate and close on it (`onAllowedChanged`). The predicate covers every way access ends (`AuthService.mayImportExport`: role AND no access block, since a removed member keeps the old role on the device).
9. Check what a still-permitted role can actually finish. A manager may open the products import, but the overwrite handler refuses them: do not send those writes, and do not count them as done.
10. Scan for the sinks, not only the buttons (who calls the writer, the reader, the bulk upsert), and anchor the gate pattern so `|| true` cannot pass. Run the real function bodies against stubs when the page cannot load in a test runner.

**The check:** `node --test .github/scripts/__tests__/importExportRole*.test.js` (20 cases); `tests/tst_AuthStore.qml` in CI. On a device: `test-plans/2026-11-30-ie1-staff-no-import-export-test-plan.md`.

## Skill 199: A pure planner that replaces a multi-call writer is proven by running the OLD function bodies, and the old behaviours it copies are pinned and listed, not fixed

**Why:** AO2 (the client plan for adjusting a completed order) replaces a dozen separate store calls with one list of ops. The risk is not the new code, it is a silent difference from the old arithmetic. Re-deriving the old numbers in the test only proves the test agrees with itself. Reading the old code for parity also showed four old behaviours that are wrong or doubtful (KNOWN-ISSUES 202-191); a parity slice must not quietly change money.

**Rules:**
1. Extract the REAL store function bodies (`extractFunction`) into a `vm` with stubs for the store singletons, call them with the same arguments the old path used, and compare the planner's rows key for key and value for value (drift guards D-1..D-5). Strip only `txId`, `timestamp`, `date`.
2. A value computed by another realm (`vm`, the loaded helper) is not `deepEqual` to a plain literal: wrap with `plain()` before comparing.
3. When a test fails, decide which side is wrong before touching either. Here 4 of 4 first failures were wrong expectations (float noise, a sign in the test's own call, a realm, a discount premise); the last one exposed an old behaviour (a flat discount does not scale) instead of a planner bug.
4. Copy a doubtful old behaviour (newest sale row for the refund rate, flat discount) so the later swap is pure, pin it with a named test, write it into KNOWN-ISSUES with an example in numbers, and ask the owner. Fix it in its own slice.
5. A silent skip in the old path (units added for a deleted product, nothing deducted) becomes a refusal in the planner; say so in the design table, because it is a behaviour change.
6. Money outputs that are sums of `a / b * n` are rounded to cents at the boundary, and a test with a value that needs rounding (19.99 x 3 returns 20.99) kills the mutant that removes it.
7. Run hand mutants with a backup/restore loop, one per rule (sign, floor, clamp, guard, cap, shape); every survivor becomes a test row, then re-run the mutant.
8. A guard written for this event ("no QML names the op", "only these files import the add planner") is updated in the SAME commit with a comment, never skipped.
9. The planner never reads a clock, a random source or a store: ids come from the nonce, times and the ledger come in as input, and a repeated call returns the same ops (the monkey asserts it).
10. A planner that reads "absent" from a map must be told the map is COMPLETE, one flag per paginated store (`ledgerComplete`, `stockComplete`), refused unless exactly `true`; the caller derives it from the store's own `hasMore`/`listComplete`, never hard-codes it. Without it a half-loaded store turns a live product into a deleted one and a return into a write-off (PR #230 sweep, Skill 38's family).
11. Free text that every row of one operation copies (reason, note) gets a cap at the planner, and an actor id must be non-empty. A lookup keyed by a field that can be empty (`productId`) is refused when two rows share the empty key, instead of silently giving the second row the first's numbers; a probe with TWO such rows found it, the single-row fixtures never could.

**The check:** `cd functions && node --test test/adjustPlan.test.js` is 43/43; `node --test` is 2598/2598.

## Skill 200: Before a compliance document says "the law says", read the primary text, then check each claim against the code it describes

1. Find the primary text (rule, section, press release, circular), not a summary. An official site can still hold the wrong version: CBIC's archive page for the accounts rules is an old draft whose sub-rule numbers are shifted by one. Cross-check the number you cite against two sources, and say which copy you read.
2. A claim about "what is in force" needs the date and the instrument. A Council recommendation is not law until an Act amendment, notification or circular exists (the 8 October 2026 free-sample relief is such a case); say "recommendation" and check again later.
3. Check every statement about what the app does against the code before keeping it. The CA-4 draft said a damaged return leaves phantom stock; the code (`DataModel.qml`, `restock = condition !== "damaged"`) shows it leaves none, and the true gap was different.
4. Rank by exposure, not by order of the questions. The unclassified disappearance of goods (section 35(6)) mattered more than the layout questions the draft called blocking.
5. Mark what was not re-verified ("from my knowledge") and what still needs a human professional; never present a research answer as a CA's advice.
6. Docs-only change: no tests apply, but run `node .github/scripts/skills-index.js --write` and the doc guard tests, and say so in the report.
7. Do a second pass that tries to DISPROVE each "the law says" sentence. The first pass here had two wrong claims (gift credit "blocked either way"; Rule 57 asking for an audit trail and data dictionary) that came from commentary and slides, not the rule. Every "from my knowledge" line is a to-do item.
8. Check that what the screen collects reaches the record the law cares about. The Edit Product reason field exists, and the stock ledger row still has an empty reason (KNOWN-ISSUES 216): reading the field was not enough, follow the value to the server write.
9. Map the rules to the whole app, not only the feature that raised the question: the register questions missed tax on order totals, MRP, income-tax back-up and export wording.
10. Before pushing, merge `main` again: Skill and KNOWN-ISSUES numbers get taken while a docs branch waits.

**The check:** `grep -c "_(blank)_" docs/superpowers/CA-QUESTIONS.md` is 0, every answer ends with a verdict and a confidence, and `node .github/scripts/skills-index.js` reports no drift.

## Skill 201: When two ledger rows cancel each other, put both in one op, and relax a "never zero" rule only where the rows prove the op is not empty

**Why:** a damaged return is units in (`sales_return`) and units out (`write_off`) with no stock change. The `adjustOrder` check refused both the kind and a zero delta.

**Rules:**
1. Pair inside ONE op. A pairing check across ops needs an order rule, a running total keyed by client ids (a plain `{}` keyed by `"constructor"` silently passes a comparison), more writes, and meets floors on a stock that moves up and down again.
2. Before relaxing a validator rule, trace the new value through the engine: delta 0 reaches the floors, the movement total check, the row builder and the write budget.
3. Summed quantities are floats: compare with the shared `EPSILON`, and test an exact `0.1 + 0.2` pair next to a real excess.
4. Allow the one kind that was asked for. `destroyed` and the other loss kinds stay refused, each with a row beside a covering return.
5. Test an allow-list with an independent model (3000 random movement lists, accept exactly when the model does), then remove each guard once and watch a test fail.
6. Say what the planner must still do (send the pair; omit it for a deleted product) in the design doc, where the next slice reads it.

**The check:** `cd functions && node --test test/operationLogic.adjustOrder.test.js` is 37/37.

## Skill 202: A wiring slice that cannot be run headless is split: the pure decisions ship first, tested through the REAL store bodies, planner and server

**Why:** AO3 swaps a dozen store calls for one operation, and the 7 QML tests and 2 e2e suites that drive the old path only run in CI. Doing the swap and the test rewrite in one turn means shipping code nobody ran. Every decision the swap needs (input assembly, guards, texts, what to re-read) is pure, so it can be built and proven first, and the swap becomes a thin caller.

**Rules:**
1. Put every branch the caller would need in one pure helper (`AdjustFlow.js`): the caller passes store lookups, flags and the time; the helper reads no store, clock or random source. The caller stays a few lines, so what CI alone can run is small.
2. Feed the helper from the REAL lookup bodies (`extractFunction` of `getById`, `forProduct`, `forOrder`) and run its output through the REAL planner and the REAL server on the strict fake DB. A test that builds its own input proves the helper against itself.
3. A lookup that finds nothing must be ABSENT in the input, not a default object; the planner reads "absent" as "deleted" (Skill 199 rule 10). A lookup that is not a FUNCTION is a missing piece, not "everything absent": the input is left undefined so the planner refuses `bad-inventory`. (Review of PR #233: read as absent, a return-only edit was planned as "every product deleted", every returned unit written off and no stock restored, and the real server accepted that plan. The first test only covered the add path, which refuses by accident: test the RETURN path of every "missing input" case, because that is where a wrong plan is still a valid one.)
4. Map every server error code to a text in one table-driven test, and scan the planner source for its refusal reasons so a new reason cannot ship without a text. A code whose gate runs before the replay check (a 403 on a resend: `role-not-allowed`, `no-tenant-context`) never says "nothing was saved"; it re-reads the stores. This holds for EVERY text path, the deferred toast included (review of PR #233: `deferredFailureText` put "was not saved" in front of the role text one sentence before it said "check the order"). When a rule is stated for one text, grep every wrapper that builds on that text.
5. After a committed answer that cannot be read, re-read and offer no plain retry: a new tap is a new key and would adjust twice.
6. A time-dependent field (the local day) is tested in a zone where UTC and local differ (`process.env.TZ` at the top of the file).
7. Hand mutants one per decision, with a restore-safe loop (try/finally); every survivor is either a missing row or a redundant line to delete. Here: 25 mutants, 2 first-run survivors -> a deleted default and a timezone test; 1 equivalent mutant left, named. Review fixes: 12 more mutants, 12 killed (one of them, a plain-index gate lookup, is only killed by a prototype-name row such as `"constructor"`: a table lookup keyed by a server string needs `hasOwnProperty`).
9. A helper that says "never throws on junk" is checked for the OTHER inputs too: `newKey` threw a TypeError in the middle of the tap for a missing random function and accepted `NaN` as a clock. It now returns `""` and the planner refuses `bad-key`.
8. When `main` moves under the slice, merge it and re-read what the other change says the planner must do (here #231: the damaged-return pair) before claiming the next slice is ready; list the prerequisite in the design.

**The check:** `cd functions && node --test test/adjustFlow.test.js` is 25/25; `node --test` is 2634/2634.


## Skill 203: A link between two records is checked as a pair against the WHOLE list, written only after the check, and offered through a picker that starts on nothing

**Why:** RA1b. A staff login sees only the orders of the staff profile whose `appUid` is its uid. The link was stamped silently, overwrote anything, and was missing for invites and hand-made logins.

**Rules:**
1. One pure helper owns the rule (`StaffLinkPolicy.checkLink`): free profile, free login, the same pair again is a no-op success. Every writer calls it; none re-implements it.
2. Uniqueness cannot be proven on a partial list. Refuse until the list is complete, and say "still loading", never "none".
3. Check BEFORE the network call, stamp AFTER it, and when the stamp is refused say the member exists and where to finish (the Team members block). Do not claim success, do not undo the member.
4. A picker for a link that decides who sees whose data starts on a placeholder, never on a row. Clear the pick when the list really changes (compare the list, not the reload), so an index never points at a different person.
5. The writer returns the result and writes only on `ok && !already`; the second tap writes nothing.
6. Reuse the existing capability (`inviteMembers`) unless behaviour differs; a new table row needs a server mirror and parity test.
7. Run the real function bodies against stubs (invite, link, store) and pin the ORDER (check < network < stamp) by index in the source.
8. Name what is left open: no unlink, not atomic, client-only enforcement (RA2).

**The check:** `node --test functions/test/staffLinkPolicy.test.js` (53 cases); `tests/tst_StaffLinkPolicy.qml`, `tests/tst_StaffStore_link.qml` in CI. On a device: `test-plans/2026-12-01-ra1b-staff-profile-link-test-plan.md`.

## Skill 204: When a rule spans two documents the client cannot make atomic, enforce it at the single writer, order the writes by their failure, and undo the first if the second fails

**Why:** RA1b-2. "No staff login without a staff profile" spans a member doc (role) and a staff doc (link). Two screens could break it (a role change, Add Staff), and no client step can write both at once.

**Rules:**
1. Put the refusal in the ONE function that writes the value (`updateMemberRole` refuses staff without a link), not in each screen. A screen that forgets the check then cannot create the bad state; the screen's job is only to make the rule easy to satisfy (the pick sheet).
2. Order the writes so the half-done state is the harmless one. Make staff: link first (worst case a linked manager). Change profile: clear first (worst case an unlinked login that is visible). The opposite orders leave a staff login with no profile, or one login on two profiles.
3. If the second write fails, undo the first, but only what THIS call wrote (an already-linked pair is not unlinked).
4. Judge the target before writing anything (`checkRelink` treats the old link as already gone); after the first write a refusal restores the old link.
5. A callback `done(ok)` on the shared writer must fire exactly once on every path, and be optional; pin that on every branch.
6. Letting go needs no complete list; claiming something does.
7. Remove a field with a whole-doc replace under a before-check, never by writing an empty string: the server replaces the doc, so the field really goes and a stale device conflicts.
8. Pin who may write the field: one source test fails if any other file writes `appUid`.
9. Name what stays non-atomic (KNOWN-ISSUES 229, 233) and the real fix (one server op).

**The check:** `node --test functions/test/staffLinkChange.test.js` (48 cases), `tests/tst_StaffLinkPolicy.qml`, `tests/tst_StaffStore_link.qml` in CI; device: `test-plans/2026-12-02-ra1b2-unlink-and-role-guard-test-plan.md`.

## Skill 205: When a rule pairs two records, give every way the pair can end a release path, and keep nested sheets on the Back and close paths of their owner

**Why:** PR #232 review sweep. RA1b made "one profile, one login" a rule (a taken profile is hidden from the picker). The rule had a way in (link) and a way to move (change, unlink) but not the way the login simply goes away: removing the member left the profile "taken" forever, with no row to free it, and a later profile delete ran the account cleanup on a stale uid.

**Rules:**
1. For a pairing rule, list every event that ends one side (remove, suspend, role change, delete of the other record) and decide for each: release, keep, or refuse. An unlisted event is a leak. Do the release after the ending write really succeeded, never before.
2. Release only what the loaded data can prove. Say what an unloaded list leaves behind (KNOWN-ISSUES 236) instead of guessing.
3. A control that shows a value the user picked must go back to the real value on EVERY path (cancel, refuse, sheet instead of write), not only the path that opens a sheet. Rebind once on the shared path (`currentIndex = Qt.binding(...)`), after the handler has captured what was picked.
4. A sheet opened from inside another sheet is its own popup: it needs its own place in Back (`consumeBack()` on the owner, `handleBack()` on the child: confirm first, then the sheet) and must close when the owner closes (`onClosed`).
5. Pass a display name as its own field. Never cut it back out of a label.
6. Pin each QML-only fix with a source test and prove it with a mutant that removes it.

**The check:** `node --test functions/test/staffLinkSweep.test.js` (13 cases), `tests/tst_StaffLinkPolicy.qml` in CI; device: `test-plans/2026-12-02-ra1b-sweep-test-plan.md`.

## Skill 206: When the server learns a new shape, change the planner before the wiring, and mirror every server budget the planner can now exceed

**Why:** #231 made the server accept a damaged return as one zero stock delta naming a pair of movements; the planner still sent nothing for it. Wiring on top would have shipped a ledger with the return and no write-off. Doing the planner change first made the old pin test (B-4) the one place that had to change, and the real-server monkey (30 % damaged) proved the rest.

**Rules:**
1. After merging a server rule, grep the planner for the case it names (`damaged`) and the test that pins the OLD behaviour; the slice order is planner, then caller.
2. Give the caller-facing helper (`addStockDelta`) the movements as an argument, not a kind and text: a second shape would otherwise be a second code path.
3. A new op shape moves a budget: count server writes, not only ops. The planner mirrors the formula (`2 per op + 1 + movement rows`) and the constant, a drift test pins both to the server, and a monkey compares the budget with the fake DB's real write count, never with a copy of the formula. 82 fits and 83 does not is a boundary row, but the limit itself needs one too (exactly 500 accepted, 502 refused): a `>=` mutant survives 495 and 501.
4. Prove "the server refuses what the planner refuses" by splicing one more pair into a valid plan by hand and reading the server's code.
5. A product that no longer exists gets no delta (404 for the whole operation): test it next to a line with no productId.
6. Mutants one per decision (13 here, plus 2 survivors the review sweep found: the exact limit and the floor of one row; all killed), and run the old source against the new tests.

**The check:** `cd functions && node --test test/adjustPlan.test.js` is 51/51; `node --test` is 2756/2756.

## Skill 207: When a new server rule can lose a queued write, put the same predicate in the client, refuse before queuing, and make every merge keep what the rule needs

**Why:** P1 F1. The owner decided a stock decrease in Edit Product must have a reason (T8, T12). The server is the right place to enforce it (a client-only rule is bypassable), but a server refusal is a terminal 400 and the outbox then holds a write nobody can send. The outbox also MERGES edits of one record, so a reason typed on edit one could vanish from the sent item and the merged decrease would be refused.

**Rules:**
1. A server refusal of something a person can type must be mirrored by a client predicate that says no BEFORE the write is queued. Pin the two with a parity test over a table (`SM-F1-1`, 1584 combinations), not by reading.
2. Enforce only where the rule is certain: an `update` with an object `after` and a stock that went down. A label (`stockReason` on a create, a delete, a net-zero merge) is dropped or ignored, never refused: a label must not lose a product edit.
3. Anything the rule needs must survive the merge: reasons are joined, deduplicated BY PART (the older text is often already a joined list, so a reason equal to any one "; " part is dropped, not only one equal to the whole), capped at the server limit without splitting a surrogate pair, and dropped when the merged item is not an update.
4. Check the shared validator, not one endpoint: `validateMutationRequest` serves `recordMutation` and the operation ops; the batch validator is separate. All three apply paths pass the cleaned value to `deriveForMutation`. Pin the `index.js` handoff with a handler test (Skill 43).
5. A new rule breaks old fixtures that did the forbidden thing quietly. Fix the fixture, not the rule, and say how many (8 server, 6 QML here).
6. When reading code for a rule, log what you did not change: here the update-then-delete merge (KNOWN-ISSUES 243).
7. (PR #237 review) A per-edit client rule can pass every edit and still fail the MERGED item: the outbox merge keeps the earliest `before`, and an item queued between (a stock delta, an operation) changes the stock basis. Before relying on a client check to protect a queued write, ask whether the merge can cross another item for the same record (KNOWN-ISSUES 250, open). A monkey test for such a rule must interleave the other writers, not only repeat the same edit.
8. (PR #237 review) A server rule that a path cannot satisfy is a latent trap, not a non-issue. The client batch path (`Gateway.recordMutations`) carries no `stockReason`; it is safe only because every inventory batch item is a `create`. `EW-03` fails the build if one becomes an `update` without the reason being carried.
9. (PR #237 review) When a documented "found by reading" issue sits next to your rule, run its server half. KNOWN-ISSUES 243 is now proven by F1-15 (empty product doc, whole stock logged with no reason). A characterization test names the issue and says to flip it with the fix.
10. (PR #237 second sweep) Test a joining helper on its OWN OUTPUT: feed the result back in as the first argument, three or four times, with repeats. The first review tested `join(a, a)` and passed; `join(join(a, b), b)` repeated the reason (KNOWN-ISSUES 253). Put a prefix and a word-inside-a-part case next to the dedupe test, or a missing closing delimiter survives (mutant M4). Also grep who ELSE reaches the shared merge before calling an issue "inventory only": suppliers and orders share `OutboxStore.enqueue` (KNOWN-ISSUES 252).

**The check:** `cd functions && node --test test/editReasonLedger.test.js test/stockMovementsParity.test.js` and `node --test .github/scripts/__tests__/editReasonWiring.test.js` (EW-01..03); QML `tests/tst_InventoryStore_editReason.qml` in CI; device: `test-plans/2026-12-05-p1-f1-edit-reason-to-ledger-test-plan.md`.

## Skill 208: When the server starts enforcing a role table, list every legitimate caller first, gate by what the write DOES, and treat your own test fixtures as callers

**Why:** RA2a moved the gateway from four named exceptions (staff delete, tombstone, product delete, one op type) to one table asked by every write endpoint. Reading the planners first showed which writes staff really make (a sale lowers stock, creates a consumed repair batch, updates its order, creates sale rows), so the rule could be "raising stock needs a stock role" and not "restock endpoint only". The same read found that three E2E tests used the seeded STAFF identity as their "other user" for product, staff-doc and batch writes: the new gate would have failed all three in CI with nothing wrong in the app.

**Rules:**
1. Before gating, grep every client call site of every write endpoint and read the planner op shapes. Write down what each role legitimately sends; gate only what no legitimate caller sends.
2. Gate by effect, not by door. Stock can be raised through four doors (delta endpoint, a restock op, a batch create, a rider inside a completion); a rule on one door leaves three. One predicate (`raisesStock`) applied to every op closes them together.
3. Express a combined rule as "any of" the capabilities that legitimately do it (restock, adjust, delete order), so moving one capability later neither locks a flow out nor lets the lowest role in through the other two.
4. Order on every endpoint: validate (400 for every role), derive the caller (403 no-tenant-context), ask the role table (403 role-not-allowed), then write. A guard test pins that order in the source of each handler, and that no other endpoint asks.
5. One table per side, copied, with a parity test over every capability and every role in the same order; the server file must not keep a role literal of its own (a guard fails on the old helper names).
6. Fail closed: own-property lookups only (`constructor`, `__proto__` are not op types), junk entries in a list are refused not skipped, a batch item cannot rename its endpoint's entity (spread the item first, then the fixed fields).
7. Tests that pinned "staff may still do X" are rewritten against a HAND-WRITTEN grid (endpoint x entity x action x role), not patched to green; run the old source against the new tests (mutants) and the new source against the old ones.
8. Test fixtures are callers. Search every test and E2E seed for the lowest-role token and ask what it writes; give the conflict-generator tests an identity with the right role.
9. In the sandbox the handler suites need `npm ci` in `functions/`; run the whole suite once BEFORE changing anything, so a red test later is yours.
10. (PR #238 review) A comment that says "no role literal is left" is a claim: grep for it (`ctx.role ===`, `role === "owner"`) in every file that decides, then pin it with a guard that fails when one comes back, and prove the guard by putting a literal back. Here two were left (`canManagePhotos`, the provisioning gate) behind a guard that only knew three old helper names.
11. (PR #238 review) A design property that today's data cannot show ("any of three capabilities" when all three are the same set) still gets a test: reload the module with its table edited and assert the property on the edited copy. Otherwise the mutant that breaks it survives forever.
12. (PR #238 review) A rule that asks "does this write raise stock" says nothing about "is there a sale behind this lowering". When you gate by effect, write down the effect you did NOT gate (here a lowering `recordDelta` with no order, KNOWN-ISSUES 261).

**The check:** `cd functions && node --test test/*.test.js` is 2789/2789; `node --test test/serverRolePolicy.test.js test/index.handlers.roleGates.test.js` is 46/46.

## Skill 209: When one server-answered operation replaces a local write, list every window the old write closed, give each a guard and a test, and run the real function bodies against the real server

**Why:** AO3b swapped a dozen local writes for one awaited operation. The old path changed local data at once; the new one waits for the server, so for a few seconds the screen shows the old order. Four bugs lived only in that window: reopening the order would reverse the OLD lines, a product edit would change the `before` the server compares, the import summary blamed stock for every failure, and `applyRemoteOrder` rebuilt tax and total from the lines instead of the ledger. None showed in a happy-path test.

**Rules:**
1. Before deleting the old path, list what it did for free by being immediate (reopen, product edit or delete, a second edit, the import summary) and write one guard and one test per item. Design doc section 4 is the list; each row has an id (G-A..G-E) the tests cite.
2. Derive "an edit is waiting" from the durable outbox (`hasQueuedOperationFor`), plus the live wait this launch, so the hold survives a relaunch and needs no second copy of state. Say a parked edit is stuck, not just busy.
3. `Gateway._finishOperation` calls the waiting callback FIRST and emits `operationApplied` / `operationRejected` after. A caller that also listens to the signal needs a settled latch, or the same answer is applied twice. Test the order with the real call sequence.
4. Plan on the server's image of a record (`serverImageOf`, a copy), not the local copy the screen edits; the local copy is re-normalised and the server's `before` comparison then fails on a field the app does not model. Keep the server's own numbers when they come from another source (the ledger decides tax and total), and put that rule in the function EVERY write goes through (`_normalizeOrder`), not as a flag on one caller: the flag lasted until the next write.
5. Run the real `DataModel` and store function bodies (`extractFunction` into a vm) against the real server logic on the fake database. The QML twin is then a second check in CI, not the only one. A refusal in the answer path is fed the handler's real body (the role gate is in the handler, not in `applyOperation`).
6. Move the intent of an old-path test, do not just delete it: movement kinds, the sync guard, discount tax and consumption after a rename each became a case that answers the operation. A dormancy guard becomes a wiring guard (only `DataModel.qml` sends the operation).
7. Mutate each decision once. A survivor means a missing test: `serverImageOf` replaced by `getById` survived until a field the app does not model was added to the fixture.
8. When the owner overrules a recommendation (here: close the sheet and toast, instead of keeping it busy), write the cost they accepted next to the decision, and make the replacement complete: every outcome has a toast or a dialog, because nothing else will tell the person.

9. A PR with merge conflicts gets NO `pull_request` checks. "No failures" then means "never ran": read the check list of the head commit before trusting it.
10. In QML tests set `AuthService.isOnline = true` BEFORE `AuthStore.uid` / `role`: going online with no session reloads the empty session and wipes both.

**The check:** `cd functions && node --test test/adjustWire.test.js` is 35/35; `node --test` is 2847/2847; `node --test .github/scripts/__tests__/*.test.js` is 1258/1258. QML: `tests/tst_DataModel_adjustOrderAtomic.qml` in CI. Device: `docs/superpowers/test-plans/2026-12-06-ao3b-adjust-order-wire-test-plan.md`.
## Skill 210: When the ledger gets a new kind that only one write path may produce, make the server the only writer, close every other door, and keep every list that follows the kind order in step

**Why:** P1 F4a added `opening` (stock a vendor already held when the product was created). The risk was not the new row; it was that the kind list is read in eleven places (derive, hint, explicit movements, register sums, register page, client mirror, failure codes, two parity tests, a monkey) and a client could post the kind itself.

**Rules:**
1. The client says WHAT the thing is (`stockKind` on the create), the server writes the row. Never let a client name a kind whose meaning depends on where it was written.
2. Close every other door in the same PR: explicit `movements` and `kindHint` refuse it with the codes they already own. A kind list that feeds an allow-list (here `HINT_KINDS`) is derived by FILTER, so a new kind must be excluded by name, not by luck.
3. Type the field on every shape, honour it on one, drop it elsewhere (a label never loses a queued write). Absent means the old behaviour, so old clients keep working.
4. Adding a kind changes ordering: put it where the page should list it, and pin the order with a parity test between the server list and the client list, labels included.
5. Every server code needs a client class (`FailureCause`); the existing guard fails the build when one is missing. Add it in the same commit.
6. Shared monkey tests that draw from the kind list lose accept-branch coverage when you add an always-refused kind; keep the floor, raise the iterations, and say so.
7. Ship the dormant half first and write the deploy order down: server before client, and no rollback of the server once a row of the new kind exists (an older reader skips unknown kinds silently).
8. 18 hand mutants of the new rule (kind check, shape guard, each of the four plumbing sites, the client mirror, the register labels and order) were all killed; run the same list when the rule is touched.

**The check:** `cd functions && node --test test/*.test.js` is 2856/2856; `node --test test/openingKind.test.js` is 31/31.


## Skill 211: An id that another layer merges on must be unique by construction, and a CI tool install must be pinned

**Why:** the PR #240 review found a "flaky" QML test that was real data loss: ids were `Date.now()` + `random(1000)`, and the outbox merges by entity id. The same review found the Rules and E2E jobs red because `npm install -g firebase-tools` took a new major.

**Rules:**
1. Read a flaky failure as a bug report first. Ask what the assertion would mean in production.
2. Time plus a small random number is not unique in a loop. Add a per-run sequence number; keep the random part for other devices and restarts.
3. Test uniqueness with the random draw pinned to one value (`_rand` seam), so the test fails every time without the sequence number.
4. Pin every tool a CI job fetches to an exact version (`ciToolPin.test.js`).


## Skill 212: A queue that promises per-record order must hold a record for EVERY item still in it, and may merge only into that record's last item

**Why:** `OutboxStore` kept order only behind parked and in-flight items. A backing-off write was skipped before it claimed its keys (268), and a new call merged into an OLDER item, jumping a delta or operation queued in between (250). A merged delete kept the action `update` and sent `after: null`, which emptied the record (243).

**Rules:**
1. Claim keys first, decide sendability second. Any reason not to send (parked, backoff, held, waiting) still holds the record.
2. The drain timer uses the same walk, or it spins at 0 ms on an item that is due but held.
3. Merge only into the last item touching the key. Never merge a delete, or into one.
4. Check every enqueue path: the plain fix alone left the same hole in `enqueueDelta`.
5. The server still refuses the broken shape; the client fix is not the only guard.
6. Never merge into a write that may already be applied: the retry is a replay and drops the merged part. "In flight" must be saved on the item, memory dies with the app.


## Skill 213: A strictly ordered queue needs an exit for every item, and every reader of "one item per record" must be rechecked

**Why:** the PR #243 review found three defects around a correct ordering fix. A permanently refused head now blocked its record for ever. Splitting edits broke the overlay, which replayed one item. And a 401 was read as a final answer, deleting queued stock changes.

**Rules:**
1. When an item can hold others, list every answer it can get and give each a way out: retry that can succeed, park (Retry / Discard), or drop with a notice.
2. When a merge stops happening, grep every consumer of the queue and ask what it does with two items.
3. A 4xx is a decision about the request only if our server says why. 401, 408, 429 are about the session or the moment.
4. A refusal checked before the replay lookup does not prove the earlier attempt never landed: do not merge into it.
5. Record "sent" only where something is really sent. A guard that returns after the mark makes the mark a lie.
6. Before changing how an answer is classified, grep the tests for that code: `no-tenant-context` retries by design.

**The check:** `cd functions && node --test test/outboxReviewPr243.test.js`.

---

## Skill 214: A green CI does not test a dependency bump that no test ever loads

**Context (PR #245, node-forge 1.4.4 to 1.6.0).** 6736 tests passed, yet none ran node-forge: `index.js` uses default credentials, and only `firebase-admin`'s `cert()` calls forge. The old floor (1.4.3) also still accepted the vulnerable 1.4.4.

**Do this for a bump of a security library:**
1. Find the real caller (`npm ls <pkg>`, then grep that caller's source).
2. Test through the caller, and see the test FAIL on the old version and pass on the new one.
3. Raise the floor in `dependencyPatchFloor.test.js`.
4. For a release a few days old: compare the npm tarball with the upstream tag, check integrity, install scripts and publisher, and read the changelog for new refusals.
5. Differential test old against new on the caller's input (valid variants and seeded mutations). "Newly refused" must be explainable; "newly accepted" must be zero.

## Skill 215: A new field for the server must be traced through every client layer that rebuilds the payload

**Why:** F4a's server accepted `stockKind` on batch items and its tests passed. The app's import path goes store -> `Gateway.recordMutations` -> outbox, and `recordMutations` rebuilt each item with four named fields. Setting the field in the store alone would have shipped a green PR where every import stayed `receipt`: no error, no refusal, wrong register.

**Rules:**
1. Before adding a field, list every function between the screen and the request and check each for a whitelist (`push({a: it.a, ...})`, `_clone`, a positional signature).
2. Test the whole chain with the real function bodies and the real server code, and assert on the STORED result (the ledger row), not on the argument a fake received.
3. Delete each forwarding line once and see a test fail (hand mutant).
4. A choice the accounts depend on gets no preselected value unless the owner decides one; where one is preselected, write down the trade-off.
5. A method body that tests run in a sandbox reads its own properties unqualified (`_stockKind`, not `root._stockKind`), and the sandbox must list every new property.
6. A screen's "nothing picked" is often `""`, while the layer below treats only `undefined` as absent and refuses `""`. Convert at the call (`x || undefined`) and test the case where the question was never asked: there the mistake makes the whole action do nothing, with no error (PR #246 review).

**The check:** `cd functions && node --test` is 2907/2907; `node --test test/stockKindImport.test.js` fails 2 cases when the `stockKind` line in `Gateway.recordMutations` is removed.
## Skill 216: A server rule that narrows who may write is a phone change too: list every screen that offers the refused write, and run every test suite before calling a slice green

**Why:** RA2b-1 refused staff writes to completed orders on the server. The order sheet still offered "Save changes" there, so a staff Save would have been parked; and a sheet opened while the order was still pending would have stayed busy, because the old refusal used a signal the sheet does not listen to. Separately, the first session ran only `functions/` tests and reported green while nine wiring tests under `.github/scripts` were red.

**Rules:**
1. For each new server refusal, find every control and every `DataModel` path that can send it. Make the screen view only, and refuse in `DataModel` on the signal that screen listens to.
2. A view-only screen takes no edit lock.
3. "Create only" plus "own seller" is not enough for a ledger row: also pin the ONE operation that may carry it. A legal-looking row through the single-write endpoint is a forged sale.
4. Run both suites: `cd functions && node --test` and `node --test .github/scripts/__tests__/*.test.js`.
5. A test harness that cuts function bodies out of QML must feed them the real expression (`allowed`), so a renamed guard fails loudly.
6. Grep `test/e2e` for `secondIdToken` (the staff login). A test that used staff only as "some second user" must move to the admin token. The E2E step is one `&&` chain, so a QML failure hides every Node E2E result.

**The check:** `cd functions && node --test` 2928/2928; `node --test .github/scripts/__tests__/*.test.js` 1263/1263.

## Skill 217: A "may not raise" gate must read every input that shapes the stored number, and a new refusal must be classified on the phone

**Why:** the RA2a raise gate looked at `deltas` only; `clamps` (stored when the result is below it) and the field name went unchecked, so staff could set any stock or price. Separately, the phone re-planned a 403 completion and ended by flagging it "out of stock".

**Rules:**
1. For a numeric gate, list every request field that can end up in the document (value, bound, field name, value type) and test each with a hostile value.
2. Allow-list the field names a delta may touch; do not only block the ones you thought of.
3. For every new server refusal, follow it into the client's rejection handler. A retry or re-plan loop must treat "who" errors as final.

## Skill 218: A "reverse" operation is checked against what the original holds, not only for shape

**Why:** reopening an order is a reversal. A shape check ("stock goes up, a return row exists") would still let a buggy client put back twice the units, or reset a counter that makes the next action a silent replay.

**Rules:**
1. Take the quantities from the CAS-checked `before` doc: the server proved it equals the stored one, so the client cannot lie about it.
2. Bound every credit by it (per product, and in total), and require the ledger to reverse it exactly.
3. Pin every field another idempotency key is built from (`completionEpoch`). A reset key turns the next real action into a replay that changes nothing.
4. A check that only some callers need (a deleted product is not restocked) is `<=`, not `==`; write down what that leaves unverified.
5. `[].every(...)` is `true`. The validators turn "no movements sent" into `[]`, so require `length > 0` before `every`.
6. A refusal test asserts the error code and op index. RV-10 sent `movements: []`, was refused by an older generic rule, and hid that an omitted list was accepted.

**The check:** `cd functions && node --test test/operationLogic.reopenOrder.test.js`.

## Skill 219: To check on the server what a client sends, test against the client's real builder, and check after compare-and-set

**Why:** RA2b-2 made the server check what a staff completion contains. Feeding it operations built by the phone's real helpers found a phone bug (two lines of one product got one line's amounts) that would have turned an honest sale into a refusal.

**Rules:**
1. The contract test loads the real phone helpers (`functions/test/completionCheck.test.js`) and runs seeded random cases. A hand-built "honest" payload proves only what its author assumed.
2. Run the content check after every compare-and-set and floor has passed. A stale phone must keep its retryable 409, not get a final 403.
3. Check the ids written inside a document, not only the document id. Clients key on the inner one.
4. Tamper one field per case, and assert the refusal reason and zero writes.
5. Type-check every field you feed your own arithmetic. If the reader converts (`Number(x)`) and the checker does not, the two can disagree about the same stored bytes (PR #251 review, 312).

## Skill 220: One gate for a dangerous ledger kind, on every door, and merge a moving `main` before calling a role rule done

**Where it came from:** P1 S2e-2a, `removeStock`. Gating only the new operation would have left `recordDelta` accepting `theft` rows from any role.

**Rules:**
1. When a new operation is the intended writer of a sensitive value, gate the VALUE (here the movement kind) in the shared write check, not only the new operation type.
2. List the legitimate senders of that value first (`grep` the phone code). Here: only the damaged-return `write_off` inside `adjustOrder`, which is exempt by name.
3. Test each refused door with a request that is legal in every other way, so the refusal can only come from the new rule. A staff `completeOrder` with no order op is refused for a different reason.
4. A coverage number that contradicts the tests is a measurement fault until shown otherwise: look for a test that recompiles the file.

## Skill 221: A new sheet has two registries, and a text replace must prove its anchors

**Where it came from:** P1 S2e-2c, `RemoveStockDialog`.

**Rules:**
1. A new dialog in `Main.qml` goes in `_allDialogs()` (Back and workspace change close it) and, if it is an edit form, sets `holdsRefresh` and joins `FORMS` in `refreshWiring.test.js`. Both are guarded in `.github/scripts/__tests__`, so run that folder too, not only `functions`.
2. A new `SpinBox` joins the list in `pickerS5e3cAudit.test.js` and pins `palette.text`.
3. When a script replaces the text between two markers, check the end marker comes after the start marker: an empty slice passed to `str.replace` inserts the new text between every character.

## Skill 222: A new queued operation joins every hold and every list that draws its result

**Where it came from:** PR #250 review. `removeStock` was held for sale, restock, edit and delete, but not in the order pickers or the completed-order edit, and the dashboard drew its feed row with no icon.

**Rules:**
1. Before calling a hold done, `grep` the sibling operation's guard (`hasQueuedRestock`, `hasQueuedAdjust`) and decide every hit, including hooks passed into dialogs.
2. A new activity kind: `grep` an older kind (`product_restocked`) across `qml/` and handle every hit. Pin the surfaces in a test.
3. A refusal that says "try again" must be true on its own: if a failed load causes it, start the load again.

## Skill 223: To undo something in a ledger, negate what the ledger holds, and check it agrees with the record first

**Why:** RV2 reverses a completed order. Recomputing the money from the order lines left a residue whenever the ledger had booked something the lines cannot reproduce (a newer tax rate on exchanged units, an old first-line reversal). The next order total is summed from the whole ledger, so a residue does not stay in the reports: it moves into the order.

**Rules:**
1. Reverse `sum(ledger rows)` per key, and use the current record only to split it.
2. Before trusting the ledger, check a quantity both sides know (units per product). Disagreement = refuse and write nothing.
3. Prove it with the real report code AND raw sums. Reports round per row; raw money must be zero exactly.
4. Feed a monkey with records made by the real planners, not hand-built ones, and make its generator write only shapes the app writes. A shape it does not write can fail for an unrelated, pre-existing reason (KNOWN-ISSUES 324): record it, do not bend the assertion.
5. A reversal copies every report KEY from the row it reverses (category, channel, staff), not from the current record: the record can be edited after the booking. Fix every writer of that row kind (planner, edit path, old path), not only the one under review.
6. A reversal takes its MONEY from the ledger too, never from the current line: rates, prices and discounts move after booking. Part returns take an equal share of the booked balance, tax by the newest units' rate (`OrderMath.returnMoney`); the last units clear the whole balance.
7. A correction row spread over units (discount, price) does not belong evenly to each of them. Do not rebuild per-unit money from it; use the balance, and keep per unit only what really differs (the tax rate).
8. A monkey that only empties the books at the end proves little. Assert after EVERY save that the ledger equals the record: PR #255 passed 300 histories while over-refunding part returns.

## Skill 224: A "unique across documents" rule lives in the server transaction, and the phone's queue must order writes by the unique value, not only by document

**Why:** RA2c: compare-and-set guards one document. Two devices could put one login on two staff profiles, and a phone moving a login sent "free" and "take" as independent writes that could arrive in either order.

**Rules:**
1. Check uniqueness with a query inside the transaction, and judge the state after ALL writes of the transaction (a move frees and takes at once). Judge only writes that change the value, so old duplicates stay editable.
2. Apply it on every path that writes the document (single write, operation, batch, provisioning). Answer the shape old clients already handle.
3. In the outbox, a write that changes the value claims a key for it (`login:<uid>`) and is never merged into an earlier item.
4. An item's key list must hold each key once. `_claim` treats a repeat as "behind an earlier item", and the write is never sent.

**The check:** `cd functions && node --test test/staffLinkRule.test.js test/staffLinkClient.test.js`.

## Skill 225: When the server can now refuse a queued write, nothing that depends on it may go out first

**Why:** PR #253 review: "make staff" queued the profile link and wrote the role at once. The new server rule could refuse the link, leaving a staff login with no profile. Invite had the same gap with queued writes on the chosen profile.

**Rules:**
1. Adding a server refusal to a queued write changes every caller that assumed it would land. Grep them and look at what each does next.
2. A direct call that depends on a queued write waits for it (`Gateway.whenSaved`) and then re-reads local state, which the refusal handler has already corrected.
3. Any waiter must end silently on `clear()` (sign-out).
4. A re-read that fixes an optimistic copy must not be skippable because another read is running.

**The check:** `cd functions && node --test test/staffLink*.test.js`.

## Skill 226: A form holds a snapshot; check it still holds before saving it

**Where it came from:** second review of PR #250. Edit Product filled the stock box when it opened. A removal confirmed afterwards, and Save wrote the old count back, undoing a recorded loss.

**Rules:**
1. A field that a server-confirmed operation can change is re-read when editing starts, and compared again at Save: untouched = keep the store's value; touched and moved underneath = refuse and show the new value.
2. A "held while queued" guard ends when the answer lands. Ask what a screen opened BEFORE that still holds.
3. Before pushing a fix to an open PR, check the PR is still open: a merge mid-session leaves the commit stranded.

## Skill 227: To hide a field from a role, follow every copy of it

**Where it came from:** KNOWN-ISSUES 318. "Staff can read the theft note in the feed" was first answered with "lock the feed by rule". `audit_log` held the same row and every member could read it.

**Rules:**
1. Before proposing a fix, list every document the value is written to (ledger, feed, audit copy, operation answer) and who may read each.
2. Not writing the value somewhere is cheaper and safer than a rule to hide it; say what is lost (here: no screen shows the reason).
3. Prove it with a marker string through the real server code: only the allowed collection may contain it.
