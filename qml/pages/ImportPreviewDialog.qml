import QtQuick
import QtQuick.Controls as QQC
import QtQuick.Layouts

import "../components"
import "../helper"
import "../helper/ImportMath.js" as ImportMath
import "../model"

// Generic import preview — bottom sheet. Caller picks the kind via `mode`
// ("products" | "orders"). Stage 1: file summary + Ready/Issues tabs with
// per-row conflict resolution. Public contract preserved:
//   property string mode
//   property var _readyRows, _issueRows
//   property string _fileName
//   signal filePickRequested()
//   signal importCompleted(message)
//   function pickAndStart(), importFromUserPath(rawPath)
BottomSheet {
    id: root

    sheetTitle: mode === "products" ? "Import products" : "Import orders"
    holdsRefresh: true   // edit form: the background list refresh waits while it is open
    // The label says why the button is off: the question can be scrolled out of sight.
    primaryAction: _needsStockKind ? qsTr("Pick stock source") : "Import " + _effectiveCount() + " row" + (_effectiveCount() === 1 ? "" : "s")
    primaryEnabled: _effectiveCount() > 0 && !_needsStockKind && !busy && !_applying
    secondaryAction: "Cancel"

    property string mode: "products"
    property var dataModelRef: null

    // Internal state
    property var _readyRows: []
    property var _issueRows: []
    property var _warnRows: []
    property string _fileName: ""
    // Raw (order-mode only) rows from the last _loadFile(), kept around so
    // _setRowPolicy/_setAllPolicy can re-run _validateOrderRows with the
    // now-known policy instead of leaving the preview's stock-check numbers
    // computed under whatever assumption was in effect before any policy
    // was chosen.
    property var _rawOrderRows: []
    // An orders import keeps booking stock after `busy` drops: no second tap until it reports (or a new file is loaded).
    property bool _applying: false
    // P1 F4b (design D-F4b-2): what the starting stock of the products this import creates is. Nothing preselected, one
    // choice per file ("" = not picked). Asked only when the import creates a product with stock.
    property string _stockKind: ""
    readonly property int _newStocked: mode === "products" ? ImportMath.countNewStockedRows(_readyRows) : 0
    readonly property bool _needsStockKind: _newStocked > 0 && _stockKind === ""

    signal filePickRequested()
    signal importCompleted(string message)

    // IE1 (KNOWN-ISSUES 188, 200): closes by itself when the session may no longer import. A sheet that is `busy`
    // (reserving ids) stays: those writes are already on their way.
    // The products import is owner/admin work, the orders import is owner/admin/manager: one question for every guard below.
    readonly property bool allowed: mode === "products" ? AuthService.mayImportProducts : AuthService.mayImportExport
    onAllowedChanged: if (!allowed && !busy) close()

    function pickAndStart() {
        if (!allowed) return
        _readyRows = []; _issueRows = []; _warnRows = []; _fileName = ""
        filePickRequested()
    }

    function importFromUserPath(rawPath) {
        if (!rawPath || rawPath.length === 0) return
        if (!allowed) {   // the role can drop while the file picker is open: read and show nothing
            importCompleted(qsTr("Import is not available for your account"))
            return
        }
        _applying = false
        _stockKind = ""   // every new file asks again
        var url = _toFileUrl(rawPath)
        open()
        _loadFile(url)
    }

    function _toFileUrl(raw) {
        var s = String(raw).trim()
        var lower = s.toLowerCase()
        if (lower.indexOf("http://") === 0 || lower.indexOf("https://") === 0) return s
        if (lower.indexOf("content://") === 0) return s
        // Normalize a file: URL down to its bare path so we can rebuild a VALID
        // one. The desktop picker returns a malformed 2-slash "file://C:/…",
        // where "C:" is parsed as the URL HOST and the path becomes "//c/…" →
        // QFile can't find it ("File not found"). Stripping "file:" + leading
        // slashes here, then re-applying the drive-letter rule below, turns
        // "file://C:/…", "file:///C:/…", and a raw "C:\…" all into a correct
        // "file:///C:/…". (content:// already returned above; on Android a
        // copied cache path has no scheme and flows straight through.)
        if (lower.indexOf("file:") === 0)
            s = s.substring(5).replace(/^\/+/, "")
        var norm = s.replace(/\\/g, "/")
        if (norm.indexOf("/") !== 0) norm = "/" + norm
        return "file://" + norm
    }

    onPrimaryClicked: _apply()

    property int _activeTab: 0   // 0 = Ready, 1 = Issues

    ColumnLayout {
        Layout.fillWidth: true
        spacing: dp(Constants.space3)

        // File header + summary chips
        RowLayout {
            Layout.fillWidth: true
            spacing: dp(Constants.space2)

            Icon {
                name: "file"
                size: sp(Constants.fsBody)
                color: Constants.textPrimary
                Layout.alignment: Qt.AlignVCenter
                visible: root._fileName.length > 0
            }
            Text {
                text: root._fileName.length > 0 ? root._fileName : qsTr("Loading…")
                font.pixelSize: sp(Constants.fsBody)
                color: Constants.textPrimary
                Layout.fillWidth: true
                elide: Text.ElideMiddle
            }
            StatusPill {
                status: "completed"
                label: root._readyRows.length + " ready"
            }
            StatusPill {
                visible: root._issueRows.length > 0
                status: "pending"
                label: root._issueRows.length + " issue" + (root._issueRows.length === 1 ? "" : "s")
            }
            StatusPill {
                visible: root._warnRows.length > 0
                status: "processing"
                label: root._warnRows.length + " warning" + (root._warnRows.length === 1 ? "" : "s")
            }
        }

        // Bulk-resolution chips for conflicts
        ColumnLayout {
            Layout.fillWidth: true
            visible: root._readyRows.length > 0
            spacing: dp(Constants.space2)

            Text {
                text: "Conflicts"
                color: Constants.textSecondary
                font.pixelSize: sp(Constants.fsSmall)
                font.bold: true
            }
            RowLayout {
                Layout.fillWidth: true
                spacing: dp(Constants.space2)

                GhostButton {
                    Layout.fillWidth: true
                    implicitHeight: dp(36)
                    text: "Skip all"
                    onClicked: root._setAllPolicy("skip")
                }
                GhostButton {
                    Layout.fillWidth: true
                    implicitHeight: dp(36)
                    text: "Overwrite all"
                    onClicked: root._setAllPolicy("overwrite")
                }
                GhostButton {
                    Layout.fillWidth: true
                    implicitHeight: dp(36)
                    text: "Add as new"
                    onClicked: root._setAllPolicy("rename")
                }
            }
        }

        StockKindChoice {
            Layout.fillWidth: true
            visible: root._newStocked > 0
            title: qsTr("New products with stock: %1. Where is this stock from?").arg(root._newStocked)
            value: root._stockKind
            onPicked: function(kind) { root._stockKind = kind }
        }

        // Tab segmented pill
        SegmentedPill {
            Layout.fillWidth: true
            model: ["Ready (" + root._readyRows.length + ")", "Issues (" + root._issueRows.length + ")"]
            selected: root._activeTab
            onSegmentSelected: function(idx, label) { root._activeTab = idx }
        }

        // Tab body
        StackLayout {
            Layout.fillWidth: true
            currentIndex: root._activeTab

            // Ready tab
            ColumnLayout {
                Layout.fillWidth: true
                spacing: dp(Constants.space2)

                Repeater {
                    model: root._readyRows
                    delegate: Rectangle {
                        id: readyRowDelegate

                        property int readyRowIndex: index

                        Layout.fillWidth: true
                        radius: dp(Constants.radius)
                        color: Constants.cardBg
                        border.color: Constants.borderColor
                        border.width: 1
                        Layout.preferredHeight: rowCol.implicitHeight + dp(Constants.space3 * 2)

                        ColumnLayout {
                            id: rowCol
                            anchors.fill: parent
                            anchors.margins: dp(Constants.space3)
                            spacing: dp(4)

                            RowLayout {
                                Layout.fillWidth: true
                                spacing: dp(Constants.space2)

                                Text {
                                    text: "Row " + (modelData.row || (index + 2))
                                    color: Constants.textMuted
                                    font.pixelSize: sp(Constants.fsCaption)
                                    Layout.preferredWidth: dp(50)
                                }
                                Text {
                                    text: root.mode === "products"
                                        ? (modelData.name || "(no name)") + (modelData.sku ? "  ·  " + modelData.sku : "")
                                        : (modelData.customer || "(no customer)") + (modelData.orderId ? "  ·  " + modelData.orderId : "")
                                    font.pixelSize: sp(Constants.fsBody)
                                    font.bold: true
                                    color: Constants.textPrimary
                                    Layout.fillWidth: true
                                    elide: Text.ElideRight
                                }
                            }

                            // Conflict resolution row
                            RowLayout {
                                Layout.fillWidth: true
                                visible: modelData._conflictWith && modelData._conflictWith.length > 0
                                spacing: dp(Constants.space2)

                                StatusPill {
                                    status: "pending"
                                    label: "Conflict"
                                }
                                Text {
                                    text: "→ " + (modelData._conflictWith || "")
                                    color: Constants.textSecondary
                                    font.pixelSize: sp(Constants.fsCaption)
                                    Layout.fillWidth: true
                                    elide: Text.ElideRight
                                }
                                AppComboBox {
                                    Layout.preferredWidth: dp(140)
                                    model: ["skip", "overwrite", "rename"]
                                    currentIndex: ["skip", "overwrite", "rename"].indexOf(modelData._conflictPolicy || "skip")
                                    font.pixelSize: sp(Constants.fsCaption)
                                    onActivated: root._setRowPolicy(readyRowDelegate.readyRowIndex, currentText)
                                }
                            }

                            // Summary line
                            Text {
                                Layout.fillWidth: true
                                text: root._summarize(modelData)
                                color: Constants.textSecondary
                                font.pixelSize: sp(Constants.fsCaption)
                                elide: Text.ElideRight
                            }
                        }
                    }
                }

                Text {
                    visible: root._readyRows.length === 0
                    text: "No rows to import."
                    color: Constants.textSecondary
                    font.pixelSize: sp(Constants.fsBody)
                    Layout.fillWidth: true
                    Layout.topMargin: dp(Constants.space3)
                    horizontalAlignment: Text.AlignHCenter
                }
            }

            // Issues tab
            ColumnLayout {
                Layout.fillWidth: true
                spacing: dp(Constants.space2)

                Repeater {
                    model: root._issueRows
                    delegate: Rectangle {
                        Layout.fillWidth: true
                        radius: dp(Constants.radius)
                        color: Constants.pendingFill
                        border.color: Qt.rgba(0.96, 0.62, 0.04, 0.35)
                        border.width: 1
                        Layout.preferredHeight: issTxt.implicitHeight + dp(Constants.space3 * 2)

                        RowLayout {
                            anchors.fill: parent
                            anchors.margins: dp(Constants.space3)
                            spacing: dp(Constants.space2)

                            Text {
                                text: "Row " + modelData.row
                                color: Constants.pendingText
                                font.pixelSize: sp(Constants.fsCaption)
                                font.bold: true
                                Layout.preferredWidth: dp(50)
                            }
                            Text {
                                id: issTxt
                                text: modelData.message
                                color: Constants.pendingText
                                font.pixelSize: sp(Constants.fsBody)
                                Layout.fillWidth: true
                                wrapMode: Text.Wrap
                            }
                        }
                    }
                }

                Text {
                    visible: root._issueRows.length === 0
                    text: "No issues — all rows look good."
                    color: Constants.success
                    font.pixelSize: sp(Constants.fsBody)
                    Layout.fillWidth: true
                    Layout.topMargin: dp(Constants.space3)
                    horizontalAlignment: Text.AlignHCenter
                }

                // Warnings section (distinct from hard-reject issues)
                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.topMargin: dp(Constants.space3)
                    visible: root._warnRows.length > 0
                    spacing: dp(Constants.space2)

                    Text {
                        text: "Imported with warnings — these reduce report accuracy"
                        color: Constants.textSecondary
                        font.pixelSize: sp(Constants.fsSmall)
                        font.bold: true
                    }

                    Repeater {
                        model: root._warnRows
                        delegate: Rectangle {
                            Layout.fillWidth: true
                            radius: dp(Constants.radius)
                            color: Qt.rgba(1.0, 0.95, 0.8, 1.0)  // amber/warning bg
                            border.color: Qt.rgba(0.9, 0.7, 0.3, 0.5)
                            border.width: 1
                            Layout.preferredHeight: warnTxt.implicitHeight + dp(Constants.space3 * 2)

                            RowLayout {
                                anchors.fill: parent
                                anchors.margins: dp(Constants.space3)
                                spacing: dp(Constants.space2)

                                Text {
                                    text: "Row " + modelData.row
                                    color: Qt.rgba(0.6, 0.4, 0.0, 1.0)  // dark amber
                                    font.pixelSize: sp(Constants.fsCaption)
                                    font.bold: true
                                    Layout.preferredWidth: dp(50)
                                }
                                Text {
                                    id: warnTxt
                                    text: modelData.message
                                    color: Qt.rgba(0.6, 0.4, 0.0, 1.0)
                                    font.pixelSize: sp(Constants.fsBody)
                                    Layout.fillWidth: true
                                    wrapMode: Text.Wrap
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // ─── Internals ───

    function _loadFile(fileUrl) {
        var url = String(fileUrl)
        var raw = XlsxService.readWorkbook(url)
        _fileName = url.substring(url.lastIndexOf("/") + 1)

        var rows = (mode === "products") ? (raw.products || []) : (raw.orders || [])
        if ((!rows || rows.length === 0) && raw.errors && raw.errors.length > 0) {
            _issueRows = [{ row: 0, message: raw.errors.join("; ") }]
            _readyRows = []
            return
        }
        if (mode === "products")
            _validateProductRows(rows)
        else {
            _rawOrderRows = rows
            _validateOrderRows(rows, {})
        }
    }

    function _validateProductRows(rows) {
        var ready = []
        var issues = []
        var warns = []
        var existingById = {}
        for (var i = 0; i < InventoryStore.products.length; ++i) {
            var ep = InventoryStore.products[i]
            existingById[ep.productId] = ep
        }

        for (var k = 0; k < rows.length; ++k) {
            var r = rows[k]
            var row = k + 2
            var pid = (r["Product ID"] || "").toString().trim()
            var sku = (r["SKU"] || "").toString().trim()

            var name = (r["Name"] || "").toString().trim()
            if (!name || name.length < 2) {
                issues.push({ row: row, message: "Missing or too-short Name" })
                continue
            }

            var sellRaw = r["Selling Price"]
            var sell = parseFloat(sellRaw)
            if (isNaN(sell) || sell <= 0) {
                issues.push({ row: row, message: "Invalid or missing Selling Price (got '" + sellRaw + "')" })
                sell = 0
            }

            // HARD-REJECT: missing Cost Price
            var costRaw = r["Cost Price"]
            var cost = parseFloat(costRaw)
            if (isNaN(cost)) {
                issues.push({ row: row, message: "Missing Cost Price (required for value/profit reports)" })
                cost = 0
            }
            if (cost < 0) cost = 0

            if (sell < cost) {
                issues.push({ row: row, message: "Selling Price < Cost Price" })
            }

            // DEFAULT+WARN: missing Unit
            var unit = (r["Unit"] || "").toString().trim()
            if (!unit) {
                unit = "Units (pcs)"
                warns.push({ row: row, message: name + ": Unit defaulted to 'Units (pcs)'" })
            }

            // DEFAULT+WARN: missing SKU
            if (!sku) {
                warns.push({ row: row, message: name + ": SKU will be auto-generated" })
            }

            // DEFAULT+WARN: missing PID
            if (!pid) {
                warns.push({ row: row, message: name + ": PID will be auto-generated" })
            }

            var rowTaxable = ImportMath.parseTaxableCell(r["Taxable"])
            var rec = {
                row: row,
                productId: pid,
                name: name,
                sku: sku,
                category: (r["Category"] || "").toString().trim(),
                unit: unit,
                description: (r["Description"] || "").toString(),
                price: cost,
                sellingPrice: sell,
                stock: parseInt(r["Stock"]) || 0,
                minStock: parseInt(r["Min Stock"]) || 0,
                supplier: (r["Supplier"] || "").toString().trim(),
                size: (r["Size"] || "").toString().trim(),
                taxable: rowTaxable,
                taxPercent: ImportMath.parseTaxPercentCell(r["Tax %"], rowTaxable),
                _conflictPolicy: "skip"
            }
            var hit = null
            if (rec.productId && existingById[rec.productId]) hit = existingById[rec.productId]
            rec._conflictWith = hit ? (hit.productId + (hit.sku ? "/" + hit.sku : "")) : ""
            ready.push(rec)
        }

        // Two rows in THIS file targeting the same Product ID used to let the
        // second one silently clobber the first (if the id already existed and
        // both got "overwrite") or silently vanish into the skip count with no
        // explanation (if neither existed yet). Identical duplicate rows are
        // harmless and safe to collapse to one; rows that disagree on any
        // field can't be reconciled without guessing, so they're rejected as
        // an issue instead — same "show it, don't guess" principle as every
        // other validation error here.
        var dupCompareFields = ["name", "sku", "category", "unit", "description", "price",
                                "sellingPrice", "stock", "minStock", "supplier",
                                "size", "taxable", "taxPercent"]
        var dup = ImportMath.findDuplicateProductRows(ready, dupCompareFields)
        if (dup.dropIndexes.length > 0 || dup.conflicts.length > 0) {
            var dropSet = {}
            for (var di = 0; di < dup.dropIndexes.length; ++di) dropSet[dup.dropIndexes[di]] = true
            var conflictIds = {}
            for (var ci = 0; ci < dup.conflicts.length; ++ci) {
                conflictIds[dup.conflicts[ci].productId] = true
                issues.push({ row: dup.conflicts[ci].rows[0], message: "Product ID "
                    + dup.conflicts[ci].productId + " appears on rows " + dup.conflicts[ci].rows.join(", ")
                    + " with different details — resolve in the source file" })
            }
            var deduped = []
            for (var ri = 0; ri < ready.length; ++ri) {
                if (dropSet[ri] || conflictIds[ready[ri].productId]) continue
                deduped.push(ready[ri])
            }
            ready = deduped
        }
        _readyRows = ready
        _issueRows = issues
        _warnRows = warns
    }

    function _validateOrderRows(rows, policyByOrderId) {
        policyByOrderId = policyByOrderId || {}
        var ready = []
        var issues = []
        var warns = []
        var existingById = {}
        for (var i = 0; i < OrdersStore.orders.length; ++i)
            existingById[OrdersStore.orders[i].orderId] = OrdersStore.orders[i]

        var idToProduct = {}
        for (var ip = 0; ip < InventoryStore.products.length; ++ip) {
            var p = InventoryStore.products[ip]
            idToProduct[p.productId] = p
        }

        // Per-product running tally, decremented as rows are processed below
        // (in the same file/row order completeImportedOrder will later
        // replay) — a single import file can contain several orders that all
        // draw from the same product's stock, and a static idToProduct
        // snapshot alone can't see that. Lazily seeded from the product's
        // real stock the first time each productId is touched.
        var remainingStock = {}

        // Group consecutive rows by Order ID. Rows missing an Order ID are
        // grouped with the previous row's order, so a multi-line order can
        // safely leave the order-header columns blank on continuation lines.
        var groups = []
        var currentKey = null
        for (var k = 0; k < rows.length; ++k) {
            var rRaw = rows[k]
            var rowNum = k + 2
            var oid = (rRaw["Order ID"] || "").toString().trim()
            // Synthetic key for orders without an ID — falls back to row index
            // so each unkeyed row becomes its own order.
            var key = oid || (currentKey && (rRaw["Customer"] || "").toString().trim() === ""
                              ? currentKey
                              : "_anon_" + rowNum)
            if (!groups.length || groups[groups.length - 1].key !== key) {
                groups.push({ key: key, rows: [], firstRow: rowNum })
            }
            groups[groups.length - 1].rows.push({ row: rowNum, raw: rRaw })
            currentKey = key
        }

        var allowed = ["pending", "processing", "completed", "out of stock"]
        for (var g = 0; g < groups.length; ++g) {
            var grp = groups[g]
            // The first row of a group carries the order-level columns. Later
            // rows may leave them blank — fall back to the first row.
            var head = grp.rows[0].raw
            var customer = (head["Customer"] || "").toString().trim()
            if (!customer) {
                issues.push({ row: grp.firstRow, message: "Missing Customer" })
                continue
            }
            var status = (head["Status"] || "").toString().trim().toLowerCase() || "pending"
            if (allowed.indexOf(status) < 0) {
                issues.push({ row: grp.firstRow, message: "Invalid Status: " + status })
                continue
            }

            // DEFAULT+WARN: missing Date
            var orderDate = (head["Date"] || "").toString().trim()
            if (!orderDate) {
                warns.push({ row: grp.firstRow, message: customer + ": Date defaulted to import day (skews time-series)" })
            }

            var prods = []
            var unresolved = []
            // Set when a brand-new line's full quantity doesn't fit total
            // stock at all — the order still gets imported (not dropped),
            // but forced to pending instead of whatever status the file
            // specified, so it never attempts to consume stock via
            // completeImportedOrder. See the reject branch below.
            var forcePending = false
            for (var rr = 0; rr < grp.rows.length; ++rr) {
                var lineSrc = grp.rows[rr].raw
                var lineRow = grp.rows[rr].row
                var pid = (lineSrc["Product ID"] || "").toString().trim()
                var sku = (lineSrc["SKU"] || "").toString().trim()
                var qtyRaw = lineSrc["Quantity"]
                var hasQty = qtyRaw !== undefined && qtyRaw !== null && String(qtyRaw).trim() !== ""
                var qty = parseInt(qtyRaw) || 0

                // Empty continuation line
                if (!pid && !hasQty) continue

                // HARD-REJECT LINE: has data but no identifier
                if (!pid) {
                    unresolved.push("row " + lineRow + ": missing Product ID/SKU")
                    continue
                }

                var inv = null
                if (pid && idToProduct[pid]) inv = idToProduct[pid]
                if (!inv) {
                    unresolved.push("row " + lineRow + ": " + (pid || sku || "(no id)"))
                    continue
                }

                // REJECT LINE + WARN: missing/invalid quantity
                if (!hasQty || qty <= 0) {
                    warns.push({ row: lineRow, message: inv.name + ": line skipped — missing Quantity" })
                    continue
                }

                // Does this row's quantity fit in current stock? Only a
                // completed-status row needs to fit in what's on hand —
                // matches how the rest of the app (NewOrderDialog,
                // completeImportedOrder) only enforces stock at completion
                // time, not for pending/processing orders. This is
                // policy-aware: an "overwrite" row genuinely modifies the
                // SAME existing order in place, so only the increase over
                // what's already booked on it needs to fit. Anything else —
                // rename (a brand-new, separate order; the existing one is
                // left untouched and keeps its own booked stock), skip, or
                // no policy chosen yet — represents the row's FULL quantity
                // as new demand, since it isn't modifying that existing
                // booking at all. Re-validated by _setRowPolicy/_setAllPolicy
                // whenever the user actually picks a policy, so this always
                // reflects what will really happen, not a guess made before
                // the choice existed.
                var existingLine = ImportMath.findOrderLineByProductId(
                    existingById[grp.key] ? existingById[grp.key].products : null, pid)
                var isOverwrite = policyByOrderId[grp.key] === "overwrite"
                if (remainingStock[pid] === undefined) remainingStock[pid] = inv.stock
                var stockCheck = ImportMath.checkOrderLineStockAcrossBatch(
                    (existingLine && isOverwrite) ? existingLine.quantity : null, inv.stock, remainingStock[pid],
                    qty, status === allowed[2])
                if (stockCheck.issue) {
                    var crossOrderNote = stockCheck.crossOrder
                        ? " (only " + Math.max(0, remainingStock[pid]) + " left after earlier rows in this import)"
                        : ""
                    var stockMsg
                    if (stockCheck.reject) {
                        // rename/no-policy-yet/genuinely-new-order: the full
                        // quantity is new demand that doesn't fit at all.
                        // Per Taher's explicit spec: don't drop the line and
                        // don't complete it oversold either — keep the line
                        // as requested, but force the whole order to pending
                        // so it never attempts to consume stock at all.
                        stockMsg = inv.name + ": insufficient stock for the full " + qty + " units requested"
                            + crossOrderNote + " — order will still be imported, but as pending (not completed)"
                        forcePending = true
                    } else {
                        // overwrite: this order is being modified in place,
                        // so only the requested INCREASE over what it
                        // already has booked is new demand. Some or all of
                        // that increase doesn't fit — show exactly how much,
                        // and be explicit that it's being dropped (not the
                        // whole line) because a completed order's stock
                        // impact can't be revised by import beyond that.
                        var shortfall = qty - stockCheck.qty
                        stockMsg = inv.name + ": " + shortfall + " of the requested increase is out of stock"
                            + crossOrderNote + " — will not be imported since this order is completed (kept at " + stockCheck.qty + ")"
                    }
                    warns.push({ row: lineRow, message: stockMsg })
                }
                remainingStock[pid] -= stockCheck.netNew
                qty = stockCheck.qty

                // DEFAULT+WARN: missing Unit Price
                var unitPriceRaw = lineSrc["Unit Price"]
                var unitPrice = parseFloat(unitPriceRaw)
                if (isNaN(unitPrice)) {
                    unitPrice = inv.sellingPrice || inv.price || 0
                    warns.push({ row: lineRow, message: inv.name + ": Unit Price defaulted to current selling price (may differ from sale price)" })
                }

                var taxPctRaw = lineSrc["Tax %"]
                var taxPct = parseFloat(taxPctRaw)
                if (isNaN(taxPct)) taxPct = inv.taxable ? Number(inv.taxPercent || 0) : 0
                var taxable = taxPct > 0 || !!inv.taxable

                // Per-line discount (from LINE cells, not order-level)
                var lnDt = (lineSrc["Discount Type"] || "flat").toString().trim().toLowerCase()
                if (lnDt !== "percent") lnDt = "flat"
                var lnDv = parseFloat(lineSrc["Discount Value"])
                if (isNaN(lnDv)) lnDv = 0

                prods.push({
                    productId: inv.productId,
                    name: inv.name,
                    price: unitPrice,
                    quantity: qty,
                    taxable: taxable,
                    taxPercent: taxPct,
                    discountType: lnDt,
                    discountValue: lnDv
                })
            }
            if (unresolved.length > 0) {
                issues.push({ row: grp.firstRow, message: "Unknown product(s): " + unresolved.join("; ") })
                continue
            }

            // Two rows for the same product in ONE order used to become two
            // separate line items that LOOK fine in preview but silently
            // break the moment this order is later edited — OrderAdjust.
            // diffLines and every productId-keyed lookup in OrderDetailDialog
            // explicitly assume order lines are unique per productId (the
            // same invariant NewOrderDialog/OrderDetailDialog's own "add
            // product" flow already enforces by merging a re-added product
            // into its existing line). Enforce it here too, at the one entry
            // point that doesn't already go through that merge behavior.
            var lineMerge = ImportMath.mergeOrderLines(prods)
            if (lineMerge.conflict) {
                issues.push({ row: grp.firstRow, message: lineMerge.conflict })
                continue
            }
            prods = lineMerge.lines

            var resolvedOrderId = grp.key.indexOf("_anon_") === 0 ? "" : grp.key
            var rec = {
                row: grp.firstRow,
                orderId: resolvedOrderId,
                customer: customer,
                email: (head["Email"] || "").toString().trim(),
                phone: (head["Phone"] || "").toString().trim(),
                status: forcePending ? "pending" : status,
                date: orderDate,
                notes: (head["Notes"] || "").toString(),
                products: prods,
                _conflictPolicy: policyByOrderId[resolvedOrderId] || "skip"
            }
            rec._conflictWith = (rec.orderId && existingById[rec.orderId]) ? rec.orderId : ""
            ready.push(rec)
        }
        _readyRows = ready
        _issueRows = issues
        _warnRows = warns
    }

    function _summarize(rec) {
        if (mode === "products")
            return "Sell ₹" + rec.sellingPrice + "  ·  Stock " + rec.stock + (rec.category ? "  ·  " + rec.category : "")
        return rec.status + "  ·  " + (rec.products ? rec.products.length : 0) + " line item"
            + (rec.products && rec.products.length === 1 ? "" : "s")
            + (rec.date ? "  ·  " + rec.date : "")
    }

    function _currentPolicyByOrderId() {
        var map = {}
        for (var i = 0; i < _readyRows.length; ++i) {
            var r = _readyRows[i]
            if (r.orderId) map[r.orderId] = r._conflictPolicy
        }
        return map
    }

    function _setAllPolicy(policy) {
        var next = []
        for (var i = 0; i < _readyRows.length; ++i) {
            var r = _readyRows[i]
            if (r._conflictWith && r._conflictWith.length > 0)
                r._conflictPolicy = policy
            next.push(r)
        }
        _readyRows = next
        if (mode !== "products") _validateOrderRows(_rawOrderRows, _currentPolicyByOrderId())
    }

    function _setRowPolicy(idx, policy) {
        if (idx < 0 || idx >= _readyRows.length) return
        var next = _readyRows.slice()
        next[idx]._conflictPolicy = policy
        _readyRows = next
        if (mode !== "products") _validateOrderRows(_rawOrderRows, _currentPolicyByOrderId())
    }

    function _effectiveCount() {
        var n = 0
        for (var i = 0; i < _readyRows.length; ++i) {
            var r = _readyRows[i]
            if (!r._conflictWith || r._conflictPolicy !== "skip") n++
        }
        return n
    }

    function _apply() {
        if (_applying || _needsStockKind) return
        if (!allowed) {   // the role can drop between preview and Import: write nothing
            close()
            importCompleted(qsTr("Import is not available for your account"))
            return
        }
        _applying = true
        busy = true
        busyMessage = qsTr("Importing %1 rows — this may take a moment").arg(_effectiveCount())
        if (mode === "products") {
            InventoryStore.upsertMany(_readyRows, function(counts) {
                busy = false
                var updatedProducts = counts.updatedProducts || []
                if (!AuthStore.canManageInventory) {
                    // DataModel.onUpdateProduct refuses every one for this role: send none, count none, say so.
                    counts.notAllowed = updatedProducts.length
                    counts.updated -= updatedProducts.length
                    updatedProducts = []
                }
                for (var i = 0; i < updatedProducts.length; ++i) {
                    logic.updateProduct(updatedProducts[i].productId, updatedProducts[i].fields,
                                        "Import: overwrite")
                }
                _finishApply(counts, 0)
            }, _stockKind || undefined)   // "" (nothing to ask) is not a kind: upsertMany would refuse the whole import
        } else {
            OrdersStore.upsertMany(_readyRows, function(counts) {
                busy = false
                var understocked = 0
                // Book every newly-added COMPLETED order (anon orders got ids inside
                // upsertMany — use the returned addedIds so we don't miss them).
                var addedIds = counts.addedIds || []
                var updateOrders = counts.updatedOrders || []
                var updateOrderFields = counts.updatedOrderFields || []
                // Map added orders back to their source records to check status.
                // Newly-added records are those not skipped; match by resulting order.
                //
                // review round 2: completeImportedOrder is no longer
                // synchronous (StockBatchStore.consumeFifo's async rewrite
                // forced it) — sequential, same reasoning as _nextAdjust
                // just below: these orders can share products.
                var aiIdx = 0
                function _nextComplete() {
                    if (aiIdx >= addedIds.length) {
                        _afterCompletions()
                        return
                    }
                    var addedId = addedIds[aiIdx]
                    aiIdx++
                    var o = OrdersStore.getById(addedId)
                    if (!o || o.status !== "completed" || !dataModelRef) { _nextComplete(); return }
                    dataModelRef.completeImportedOrder(addedId, function(res) {
                        if (res && res.understocked) understocked++
                        _nextComplete()
                    })
                }

                function _afterCompletions() {
                // Envelope fields (contact/date/notes/channel, and products
                // for a non-completed order) always update, regardless of
                // status — this is the general field-update path, not the
                // stock-aware adjustment one below.
                for (var f = 0; f < updateOrderFields.length; ++f) {
                    logic.updateOrder(updateOrderFields[f].orderId, updateOrderFields[f].fields)
                }
                var failedAdjustments = 0
                var syncingAdjustments = 0
                var firstAdjustProblem = ""    // AO3b G-C: the real cause, not a guess
                // Sequential, not parallel — same reasoning as OrdersPage's
                // _approveAllPending: these orders can share products, and
                // adjustOrderForImport is no longer synchronous (round 4 of
                // the async-write-sequencing design carried through to
                // _tryAdjustOrder on 2026-07-30). Only the dataModelRef-
                // available branch actually needs awaiting — the signal
                // fallback (logic.adjustOrder) was already fire-and-forget
                // from this loop's own perspective before this change, and
                // stays that way; it just has no per-row failure visibility,
                // same as before.
                var uoIdx = 0
                function _nextAdjust() {
                    if (uoIdx >= updateOrders.length) {
                        _finishApply(counts, understocked, failedAdjustments, syncingAdjustments, firstAdjustProblem)
                        return
                    }
                    var row = updateOrders[uoIdx]
                    uoIdx++
                    if (dataModelRef) {
                        dataModelRef.adjustOrderForImport(
                            row.orderId, row.products,
                            "import orders", "", "Import: overwrite",
                            function(adjRes) {
                                if (!adjRes || !adjRes.ok) failedAdjustments++
                                else if (adjRes.queued) syncingAdjustments++
                                if (adjRes && adjRes.message && firstAdjustProblem === "")
                                    firstAdjustProblem = row.orderId + ": " + adjRes.message
                                _nextAdjust()
                            })
                    } else {
                        logic.adjustOrder(row.orderId, row.products, "import orders", "", "Import: overwrite")
                        _nextAdjust()
                    }
                }
                _nextAdjust()
                }
                _nextComplete()
            })
        }
    }

    function _finishApply(counts, understocked, failedAdjustments, syncingAdjustments, firstAdjustProblem) {
        var n = counts.added + counts.updated
        var msg = "Imported " + n + " row" + (n === 1 ? "" : "s")
        if (counts.skipped > 0) msg += " · " + counts.skipped + " skipped"
        if (counts.notAllowed > 0) msg += " · " + counts.notAllowed + " existing product" + (counts.notAllowed === 1 ? "" : "s") + " not changed (only owner or admin can change a product)"
        if (understocked > 0) msg += " · " + understocked + " completed with insufficient stock"
        if (failedAdjustments > 0) msg += " · " + failedAdjustments + " overwrite" + (failedAdjustments === 1 ? "" : "s") + " could not be applied"
        if (syncingAdjustments > 0) msg += " · " + syncingAdjustments + " overwrite" + (syncingAdjustments === 1 ? "" : "s") + " still syncing"
        if (firstAdjustProblem) msg += " · " + firstAdjustProblem
        if (_warnRows.length > 0) msg += " · " + _warnRows.length + " warning(s)"
        // Bulk-import chunking fix: a large import is sent as several
        // background batches, not one synchronous write — say so instead of
        // implying everything is already durably saved server-side the
        // instant this dialog closes. If any batch is later rejected, the
        // owning store rolls the affected rows back and notifies separately
        // (Toast + activity log) — this message only covers the local commit.
        if (counts.chunked) msg += " · still syncing to your workspace in the background"

        ActivityLog.record("import",
            (mode === "products" ? "Imported products" : "Imported orders"),
            msg, "")

        _applying = false
        importCompleted(msg)
        close()
    }
}
