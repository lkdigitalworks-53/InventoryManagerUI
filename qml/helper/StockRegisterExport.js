.pragma library
.import "StockRegisterModel.js" as Model
.import "StockRegisterPage.js" as Page
.import "RolePolicy.js" as Role

// P1 S4c-1 (CGST Rule 56(2)): the stock register as a spreadsheet, built from the answer already on screen.
// Pure: returns the `sheets` XlsxService.writeAnalysisWorkbook takes, or a refusal in words. A register that
// would be incomplete or would not add up is never written.
// Design: docs/superpowers/specs/2027-01-03-p1-s4c1-register-export-design.md

var BLANK = "________________________"

// Column order is CA-1 with its refinements. `kind`/`dir` say which server number fills the column.
var KIND_COLUMNS = [
    { head: "Opening stock entered", kind: "opening", dir: "in" },
    { head: "Receipts", kind: "receipt", dir: "in" },
    { head: "Customer returns", kind: "sales_return", dir: "in" },
    { head: "Supplies", kind: "sale", dir: "out" },
    { head: "Lost", kind: "loss", dir: "out" },
    { head: "Stolen", kind: "theft", dir: "out" },
    { head: "Destroyed", kind: "destroyed", dir: "out" },
    { head: "Written off", kind: "write_off", dir: "out" },
    { head: "Gift", kind: "gift", dir: "out" },
    { head: "Free sample", kind: "free_sample", dir: "out" },
    { head: "Stock gain", kind: "adjustment", dir: "in" },
    { head: "Stock shortage", kind: "adjustment", dir: "out" }
]
var COLUMN_KINDS = KIND_COLUMNS.map(function(c) { return c.kind }).filter(function(k, i, a) { return a.indexOf(k) === i })

var TEXT = {
    role: "Only the owner, an admin or a manager can export the stock register.",
    noAnswer: "Load the register first, then export.",
    empty: "There is nothing to export for this period.",
    unreadable: "Some products could not be read, so the register would be incomplete. Reload and try again.",
    unknownKind: "This register has a stock event this app version does not know. Update the app, then export."
}

function _isNum(x) { return typeof x === "number" && isFinite(x) }
function _isObj(x) { return x !== null && typeof x === "object" && !Array.isArray(x) }
function _qty(n) { var r = Math.round(n * 1000) / 1000; return r === 0 ? 0 : r }   // 0, never -0
function _no(text) { return { ok: false, text: text } }

// A spreadsheet cell for user-typed text. QXlsx turns a leading "=" into a formula and a web/mail/file address
// into a link; the other leading signs matter if the file is saved as CSV. Control characters break the XML.
function safeText(v) {
    var s = v === null || v === undefined ? "" : String(v)
    s = s.replace(/[\t\r\n]+/g, " ").replace(/[\u0000-\u001F\uFFFE\uFFFF]/g, "")
    if (/mailto:|file:\/\/|[fh]tt?ps?:\/\//i.test(s)) s = s.replace(/:/g, " :")
    return /^[=+\-@]/.test(s) ? " " + s : s
}

function _hasColumn(kind, dir) {
    return KIND_COLUMNS.some(function(c) { return c.kind === kind && c.dir === dir })
}

// The numbers of one product: { opening, cols[], net, closing } or { text } when they cannot be trusted.
function _line(p, title) {
    var bad = { text: "The numbers for " + title + " do not add up, so the register was not exported." }
    if (!_isObj(p.kinds)) return bad
    for (var k in p.kinds) {
        var e = p.kinds[k]
        if (!_isObj(e) || !_isNum(e["in"]) || !_isNum(e.out)) return bad
        if (COLUMN_KINDS.indexOf(k) < 0) {
            if (e["in"] !== 0 || e.out !== 0) return { text: TEXT.unknownKind }
        } else if ((e["in"] !== 0 && !_hasColumn(k, "in")) || (e.out !== 0 && !_hasColumn(k, "out"))) {
            return bad   // a sale that adds stock has no column: it would vanish from the sheet
        }
    }
    var sum = p.opening, cols = [], by = {}
    for (var i = 0; i < KIND_COLUMNS.length; i++) {
        var c = KIND_COLUMNS[i]
        // A server older than a kind sends no entry for it: that is a zero, and the sum below still has to close.
        var n = p.kinds[c.kind] ? p.kinds[c.kind][c.dir] : 0
        by[c.kind + "." + c.dir] = n
        sum += c.dir === "in" ? n : -n
        cols.push(_qty(n))
    }
    if (Math.abs(sum - p.closing) > 1e-6 + Math.abs(p.closing) * 1e-9) return bad
    return { opening: _qty(p.opening), cols: cols, net: _qty(by["sale.out"] - by["sales_return.in"]), closing: _qty(p.closing) }
}

function _ymd(ms) {
    var p = Model.istParts(ms)
    return p.y + "-" + (p.m < 9 ? "0" : "") + (p.m + 1) + "-" + (p.d < 10 ? "0" : "") + p.d
}

function _headerRows(summary, win, name) {
    var rows = [
        ["Business name", typeof name === "string" && name.trim() !== "" ? safeText(name.trim()) : BLANK],
        ["GSTIN", BLANK],
        ["Address of place of business", BLANK],
        ["Period", safeText(win.text)],
        ["Stock data read", Page.summaryAsOf(summary) || "time not reported"],
        ["Products listed", summary.shown]
    ]
    if (summary.readAt > 0 && summary.readAt < win.toMs) {
        rows.push(["Note", "The period had not ended when this was read. Closing balances are as of that time."])
    }
    if (summary.hiddenQuiet > 0) {
        rows.push(["Note", summary.hiddenQuiet + (summary.hiddenQuiet === 1 ? " product with no stock history is" : " products with no stock history are") + " not listed."])
    }
    var warnings = Page.warningLines(summary)
    for (var i = 0; i < warnings.length; i++) rows.push(["WARNING", warnings[i]])
    rows.push(["Note", "Net supplies is supplies less customer returns. It is not part of the closing balance."])
    return rows
}

// body/win: the shown answer and its window. opts: { role, businessName, showAll }.
function build(body, win, opts) {
    var o = _isObj(opts) ? opts : {}
    if (!Role.can(o.role, "importExport")) return _no(TEXT.role)
    var view = body ? Model.buildView(body, win, { showAll: o.showAll === true }) : { ok: false }
    if (!view.ok) return _no(TEXT.noAnswer)
    if (view.summary.droppedBad > 0) return _no(TEXT.unreadable)
    if (view.rows.length === 0) return _no(TEXT.empty)

    var byId = {}
    for (var i = 0; i < body.products.length; i++) byId["$" + body.products[i].productId] = body.products[i]

    var heads = ["Product", "Product ID", "Opening balance"]
    for (var h = 0; h < KIND_COLUMNS.length; h++) {
        heads.push(KIND_COLUMNS[h].head)
        if (KIND_COLUMNS[h].kind === "sale") heads.push("Net supplies")
    }
    heads.push("Closing balance", "Remarks")
    var netAt = heads.indexOf("Net supplies") - 3   // position among the kind columns

    var rows = []
    for (var r = 0; r < view.rows.length; r++) {
        var v = view.rows[r]
        var line = _line(byId["$" + v.id], v.title)
        if (line.text !== undefined) return _no(line.text)
        var cols = line.cols.slice()
        cols.splice(netAt, 0, line.net)
        rows.push([safeText(v.title), safeText(v.id), line.opening].concat(cols, [line.closing, safeText(v.note)]))
    }

    return {
        ok: true,
        suggestedName: "stock-register_" + _ymd(win.fromMs) + "_to_" + _ymd(win.toMs - 1) + ".xlsx",
        sheets: [{
            name: "Stock register",
            title: "Stock account (CGST Rule 56(2))",
            sections: [
                { heading: "", headers: ["Field", "Value"], rows: _headerRows(view.summary, win, o.businessName) },
                { heading: "Stock by product", headers: heads, rows: rows },
                { heading: "Authentication", headers: ["Field", "Value"], rows: [
                    ["Authenticated by (name, designation)", BLANK], ["Signature", BLANK], ["Date", BLANK]] }
            ]
        }]
    }
}
