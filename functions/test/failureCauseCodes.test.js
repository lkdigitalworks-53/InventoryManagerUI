"use strict";

// Drift guard (PR #181 review, finding F3): every error code the server's operation / delta / mutation /
// movement validators can answer must be CLASSIFIED in qml/helper/FailureCause.js. A new server code that
// is neither a cause a person can act on nor listed as an app bug would silently show "The server rejected
// this change" with no hint that retrying cannot help. The helper runs here with its REAL text.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, plain } = require("./testSupport/qmlHelpers");

const FC = load("FailureCause.js");
const LIB = path.join(__dirname, "..", "lib");

function serverCodes() {
    const set = new Set();
    for (const f of ["operationLogic.js", "gatewayLogic.js", "movementLogic.js"]) {
        const src = fs.readFileSync(path.join(LIB, f), "utf8");
        for (const m of src.matchAll(/error:\s*"([a-z][a-z-]*)"/g)) set.add(m[1]);
        for (const m of src.matchAll(/_fail\("([a-z][a-z-]*)"\)/g)) set.add(m[1]);
    }
    return set;
}

// The causes a person can act on, and the kind each one is shown as (forRejection = order completion).
const COMPLETION_KIND = {
    "insufficient-quantity": "stock", "conflict": "conflict", "not-found": "missing",
    "operation-too-large": "limit", "request-id-in-use": "duplicate"
};

test("C-1 the scan finds the codes it should (so a regex that stops matching cannot pass silently)", () => {
    const codes = serverCodes();
    assert.ok(codes.size >= 30, String(codes.size));
    for (const c of ["not-found", "conflict", "mint-exhausted", "unbound-placeholder", "invalid-movement-qty", "invalid-delta-value", "unsupported-entity",
                     "invalid-adjustment", "invalid-reopen", "invalid-removal"])   // PR #225 sweep: the scan must see AO1's code, or C-2 could pass without classifying it
        assert.ok(codes.has(c), c);
});

test("C-2 every server code is a known person-facing cause or an app bug, for completion, restock, add product and create order", () => {
    for (const code of serverCodes()) {
        const comp = plain(FC.forRejection({ error: code }, "P"));
        const rest = plain(FC.forRestock({ error: code }, "P"));
        const add = plain(FC.forAddProduct({ error: code }, "P"));
        const ord = plain(FC.forCreateOrder({ error: code }, "P"));
        const adj = plain(FC.forAdjustOrder({ error: code }, "P"));
        assert.ok(comp.text && rest.text && add.text && ord.text && adj.text, code);
        // an adjustment (AO2) reads an existing order and stock like a completion: the same cause for every code a completion
        // explains, except mint-exhausted (it mints nothing, so it is an app bug there); every other code is a bug
        if (Object.prototype.hasOwnProperty.call(COMPLETION_KIND, code)) assert.equal(adj.kind, COMPLETION_KIND[code], "adjust order " + code);
        else assert.equal(adj.kind, "bug", "adjust order " + code);
        // a new order, like an add, reads no existing record and consumes no stock (NO2): same kind as the add for every code
        assert.equal(ord.kind, add.kind, "create order " + code);
        if (Object.prototype.hasOwnProperty.call(COMPLETION_KIND, code)) {
            assert.equal(comp.kind, COMPLETION_KIND[code], "completion " + code);
            // an add reads no existing record and consumes no stock: those three are an app bug there (AP2)
            const addBug = ["not-found", "insufficient-quantity", "operation-too-large"].indexOf(code) >= 0;
            assert.equal(add.kind, addBug ? "bug" : COMPLETION_KIND[code], "add product " + code);
        } else if (code === "mint-exhausted") {
            // only a restock or an add mints; forRejection has no wording for it on purpose
            assert.equal(rest.kind, "limit", code);
            assert.equal(add.kind, "limit", code);
        } else {
            assert.equal(add.kind, "bug", "add product: " + code + " must be a bug code, not '" + add.kind + "'");
            assert.equal(comp.kind, "bug", "completion: " + code + " must be a bug code, not '" + comp.kind + "'");
            assert.equal(rest.kind, "bug", "restock: " + code + " must be a bug code, not '" + rest.kind + "'");
            assert.ok(comp.text.indexOf("(" + code + ")") > 0, "the code is shown so a report can name it");
        }
    }
});

test("C-3 a code the server does not have is still 'unknown' (the bug list is not a catch-all)", () => {
    for (const code of ["brand-new-code", "toString", "", undefined, null, 5, "<b>x</b>"]) {
        assert.equal(plain(FC.forRejection({ error: code })).kind, "unknown", String(code));
        assert.equal(plain(FC.forRestock({ error: code })).kind, "unknown", String(code));
    }
});
