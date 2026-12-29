"use strict";

// P1 (CGST Rule 56(2)) stock-movement ledger rows. Rows are built HERE, on the
// server, inside the same transaction as the stock change. The client may say
// WHAT happened (kind, signed qty, reason, valueAtCost); when it says nothing,
// the server derives a default row, so no stock change can leave the ledger.
// Row id, productId, actor, role and times are always stamped by the server, so
// the ledger cannot be forged by a client. Pure module: no Firebase dependency.

// Direction of the stock change each kind may carry: +1 increases stock,
// -1 decreases it, 0 either way. `sales_return` is the one kind beyond the
// spec's nine (see specs/2026-09-24-p1-server-side-stock-movements-design.md);
// `opening` (P1 F4a, CA-3) is the second: stock a vendor already held when the product was created.
const KIND_DIRECTION = {
    opening: 1,
    receipt: 1,
    sales_return: 1,
    sale: -1,
    loss: -1,
    theft: -1,
    destroyed: -1,
    write_off: -1,
    free_sample: -1,
    gift: -1,
    adjustment: 0
};
const MOVEMENT_KINDS = Object.keys(KIND_DIRECTION);

// P1 F4a (design docs/superpowers/specs/2026-12-08-p1-f4a-opening-kind-design.md). `opening` is written ONLY by the
// server, from an inventory CREATE that names it (`stockKind`, see checkStockKind). A client may not name it in explicit
// `movements` or as a kind hint: an "opening" row on a restock or a sale would put purchases (or sales) inside the Opening
// stock and make the register disagree with the purchase register, which is the very thing the kind exists to prevent (CA-3).
const SERVER_ONLY_KINDS = ["opening"];
// The two kinds a product CREATE may name for its starting stock: "just bought" (receipt, the default) or "stock you
// already had" (opening). Mirrored in qml/helper/StockMovements.js.
const STOCK_KINDS = ["receipt", "opening"];

// P1 S2e-1 reason policy (design docs/superpowers/specs/2026-11-13-p1-s2e1-reason-policy-and-cost-design.md).
// A kind in REASON_REQUIRED cannot be recorded without a reason of at least MIN_REASON_LENGTH VISIBLE characters
// (after trim, invisible characters not counted): these are the events an auditor, an insurer or a tax officer asks "what happened" about, and
// all of them are ITC-blocked under CGST 17(5)(h). free_sample is optional on purpose (high volume, and the ITC
// block on it is under review), adjustment and the supply kinds are optional. Mirrored client side in
// qml/helper/StockMovements.js; functions/test/stockMovementsParity.test.js fails when they drift.
const REASON_REQUIRED = ["loss", "theft", "destroyed", "write_off", "gift"];
const MIN_REASON_LENGTH = 3;

// Characters that show NOTHING on screen or in a report: whitespace, ALL control characters (C0 incl. NUL, DEL, C1
// incl. NEL), and zero-width, soft-hyphen, joiner, direction-mark, invisible-operator, variation-selector,
// Hangul-filler, Mongolian, Khmer-vowel, braille-blank and Unicode TAG characters (U+E0000-U+E03FF, which also
// holds the variation-selector supplement; two UTF-16 units each, hence the surrogate-pair branch). `trim()`
// strips only whitespace, so three U+200B (PR #204 review D-1) or three NULs, or a run of tag characters
// (the "hidden text" trick), would pass as a "reason" and be stored invisible (D-1b, second review sweep).
// Written with BMP \u escapes only and NO `u` flag, so the V4 engine of the phone reads the same pattern as Node
// (mirror: qml/helper/StockMovements.js; RP-06 pins both over every code unit). Letters of every script, digits and
// punctuation are NOT here.
// shortcut: a list of KNOWN invisible code points, not a "letters/digits only" rule (that needs Unicode property
// escapes, unverified on Qt's engine). Still passing: a few astral format characters (musical, shorthand and
// hieroglyph controls), unassigned and private-use code points, lone combining marks (KNOWN-ISSUES S2e-1 item 4).
const INVISIBLE_RE = /[\s\u0000-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB]|\uDB40[\uDC00-\uDFFF]/g;

// How many characters of `text` a person can actually see (UTF-16 units, like every other length here).
function visibleLength(text) {
    return typeof text === "string" ? text.replace(INVISIBLE_RE, "").length : 0;
}

// Kinds whose cost value the SERVER stamps (the six non-supply outward events of CGST 56(2)): qty x the
// product's cost (`price`, as stored when the row is written), never a client-sent number.
const VALUE_KINDS = ["loss", "theft", "destroyed", "write_off", "free_sample", "gift"];

// P1 S2d-2 kind hint (design docs/superpowers/specs/2026-11-18-p1-s2d2-derived-kind-hint-design.md). A client that cannot
// send explicit movements (a CLAMPED deduction: the applied quantity is only known here) may still say what KIND
// the server-derived row should have. A derived row carries no reason and no value, so only kinds that need neither
// may be named: a hint of `loss` or `gift` would record a reasonless, unvalued loss and bypass the S2e-1 policy.
// Today that leaves receipt, sales_return, sale, adjustment. Mirrored in qml/helper/StockMovements.js.
const HINT_KINDS = MOVEMENT_KINDS.filter(function (k) { return REASON_REQUIRED.indexOf(k) < 0 && VALUE_KINDS.indexOf(k) < 0 && SERVER_ONLY_KINDS.indexOf(k) < 0; });

// Default kind for a stock change the client did not describe, by operation.
// Anything else defaults to "adjustment".
const DEFAULT_KIND_BY_OPTYPE = { completeOrder: "sale" };

// Explicit movements per recordDelta request.
const MAX_MOVEMENTS = 50;
// Firestore's per-transaction write ceiling. Every write path must keep
// (working docs + audit entries + movement rows [+ marker]) under it.
const MAX_TXN_WRITES = 500;
const MAX_REASON = 500;
// Quantities may be fractional; tolerate float noise, nothing more.
const EPSILON = 1e-9;

function _fail(error) {
    return { ok: false, status: 400, error: error };
}

// raw: undefined/null (no movements) or a non-empty array of
// { kind, qty, reason?, valueAtCost? }. Returns
// { ok: true, movements: [normalized...] } or { ok: false, status, error }.
function validateMovements(raw) {
    if (raw === undefined || raw === null) return { ok: true, movements: [] };
    if (!Array.isArray(raw) || raw.length === 0) return _fail("invalid-movements");
    if (raw.length > MAX_MOVEMENTS) return _fail("too-many-movements");

    const movements = [];
    for (const m of raw) {
        if (!m || typeof m !== "object") return _fail("invalid-movements");
        if (MOVEMENT_KINDS.indexOf(m.kind) < 0 || SERVER_ONLY_KINDS.indexOf(m.kind) >= 0) return _fail("invalid-movement-kind");

        if (typeof m.qty !== "number" || !isFinite(m.qty) || m.qty === 0) return _fail("invalid-movement-qty");
        const direction = KIND_DIRECTION[m.kind];
        if (direction !== 0 && Math.sign(m.qty) !== direction) return _fail("invalid-movement-qty");

        const value = m.valueAtCost === undefined ? 0 : m.valueAtCost;
        if (typeof value !== "number" || !isFinite(value) || value < 0) return _fail("invalid-movement-value");

        const reason = (m.reason === undefined || m.reason === null) ? "" : m.reason;
        if (typeof reason !== "string" || reason.length > MAX_REASON) return _fail("invalid-movement-reason");

        const trimmed = reason.trim();
        if (REASON_REQUIRED.indexOf(m.kind) >= 0 && visibleLength(trimmed) < MIN_REASON_LENGTH) return _fail("movement-reason-required");

        movements.push({ kind: m.kind, qty: m.qty, reason: trimmed, valueAtCost: value, derived: false });
    }
    return { ok: true, movements: movements };
}

// raw: undefined/null (no hint) or a kind name from HINT_KINDS. Returns { ok: true, kindHint } (kindHint undefined
// when none) or { ok: false, status, error }. Only the NAME is checked here; whether it fits the direction of the
// applied change is decided by deriveMovement, which falls back to "adjustment" (the label may degrade, never the stock).
function validateKindHint(raw) {
    if (raw === undefined || raw === null) return { ok: true, kindHint: undefined };
    if (typeof raw !== "string" || HINT_KINDS.indexOf(raw) < 0) return _fail("invalid-kind-hint");
    return { ok: true, kindHint: raw };
}

// The ledger must agree with the stock change it explains: the movements'
// signed quantities sum to exactly the delta the server APPLIED (after floors
// and clamps), never the delta the client asked for.
function totalsMatch(movements, appliedDelta) {
    let sum = 0;
    for (const m of movements) sum += m.qty;
    return Math.abs(sum - appliedDelta) <= EPSILON;
}

// Server-derived row for a stock change the client did not describe. Zero
// change derives nothing. If defaultKind contradicts the direction of the
// change (e.g. "sale" on an increase) the row falls back to "adjustment".
function deriveMovement(appliedDelta, defaultKind) {
    if (!isFinite(appliedDelta) || Math.abs(appliedDelta) <= EPSILON) return [];
    const direction = KIND_DIRECTION[defaultKind];
    const kind = (direction === undefined || (direction !== 0 && Math.sign(appliedDelta) !== direction))
        ? "adjustment" : defaultKind;
    return [{ kind: kind, qty: appliedDelta, reason: "", valueAtCost: 0, derived: true }];
}

// The stock a working doc carries; anything absent or non-numeric counts as 0.
function stockOf(doc) {
    return (doc && typeof doc.stock === "number" && isFinite(doc.stock)) ? doc.stock : 0;
}

// Server-derived row for a whole-record inventory mutation, from the stock before
// and after: create => receipt, update / delete / anything else => adjustment.
// Delete counts as the stock going to 0 (whatever `after` carries). P1 spec D11.
// P1 F1: `stockReason` (already cleaned by checkStockReason) is the reason the person typed for an inventory
// UPDATE; it goes on the derived row. Create and delete never carry one (F2 decides delete).
// P1 F4a: `stockKind` (already cleaned by checkStockKind) names the kind of a CREATE's starting stock: "opening" gives an
// `opening` row, anything else (absent, "receipt") the `receipt` row it always gave. Ignored for every other action.
function deriveForMutation(action, before, after, stockReason, stockKind) {
    const delta = (action === "delete" ? 0 : stockOf(after)) - stockOf(before);
    const createKind = stockKind === "opening" ? "opening" : "receipt";
    const rows = deriveMovement(delta, action === "create" ? createKind : "adjustment");
    if (action === "update" && typeof stockReason === "string" && stockReason !== "")
        for (const r of rows) r.reason = stockReason;
    return rows;
}

// P1 F1 (design docs/superpowers/specs/2026-12-05-p1-f1-edit-reason-to-ledger-design.md). Checks the optional
// `stockReason` of a whole-record mutation. Typed wherever it appears (a non-string or one over MAX_REASON is
// 400 invalid-movement-reason); ENFORCED only for an inventory `update` whose `after` is an object and whose stock
// goes DOWN: then it needs MIN_REASON_LENGTH visible characters (400 movement-reason-required, T8/T12). Every
// other shape (create, delete, opening_balance, another entity, a stock that did not go down) keeps
// the reason or drops it and is never refused over it: a label must not lose a queued write. Returns
// { ok: true, stockReason } (a trimmed string, or undefined when the shape cannot carry one) or { ok: false, ... }.
// OB1: it also refuses an inventory `create`/`update` whose `after` is not a plain object (400 invalid-after):
// both validators write `after || {}`, so such a call empties (or creates an empty) product doc. Every single,
// batch and operation mutation passes through here.
function checkStockReason(entity, action, before, after, raw) {
    if (entity === "inventory" && action !== "delete"
            && (after === null || typeof after !== "object" || Array.isArray(after)))
        return _fail("invalid-after");
    let reason = "";
    if (raw !== undefined && raw !== null) {
        if (typeof raw !== "string" || raw.length > MAX_REASON) return _fail("invalid-movement-reason");
        reason = raw.trim();
    }
    const carries = entity === "inventory" && action === "update";
    if (!carries) return { ok: true, stockReason: undefined };
    if (stockOf(after) - stockOf(before) < -EPSILON && visibleLength(reason) < MIN_REASON_LENGTH)
        return _fail("movement-reason-required");
    return { ok: true, stockReason: reason };
}

// P1 F4a. Checks the optional `stockKind` of a whole-record mutation: what the starting stock of a new product IS.
// TYPED wherever it appears (anything but one of STOCK_KINDS is 400 invalid-stock-kind, so a typo never silently becomes
// a `receipt`); HONOURED only for an inventory `create` whose `after` is an object. Every other shape drops it
// (undefined) and is never refused over it, the same rule as `stockReason`: a label must not lose a queued write.
// Returns { ok: true, stockKind } (a STOCK_KINDS string, or undefined when absent or the shape cannot carry one) or
// { ok: false, status, error }.
function checkStockKind(entity, action, before, after, raw) {
    if (raw === undefined || raw === null) return { ok: true, stockKind: undefined };
    if (typeof raw !== "string" || STOCK_KINDS.indexOf(raw) < 0) return _fail("invalid-stock-kind");
    const carries = entity === "inventory" && action === "create"
        && after !== null && typeof after === "object" && !Array.isArray(after);
    return { ok: true, stockKind: carries ? raw : undefined };
}

// The product name a ledger row carries, so a deleted product stays readable in the stock register
// (the inventory doc is gone, the row is not). Only a non-empty string survives: trimmed and capped at
// MAX_PRODUCT_NAME. Anything else is `undefined`, and buildRows then omits the field (Firestore rejects
// an `undefined` value, and a blank name would hide a real one that came earlier).
const MAX_PRODUCT_NAME = 200;
function cleanProductName(v) {
    if (typeof v !== "string") return undefined;
    const t = v.trim();
    if (t === "") return undefined;
    let cut = t.slice(0, MAX_PRODUCT_NAME);
    // A cap that lands between the two halves of a surrogate pair (an emoji) would leave a lone half,
    // which the wire turns into U+FFFD. Drop the orphan half instead (PR #195 review).
    const last = cut.charCodeAt(cut.length - 1);
    if (cut.length < t.length && last >= 0xD800 && last <= 0xDBFF) cut = cut.slice(0, -1);
    return cut.trim();
}

// ONE place that picks the name for a write: the document AFTER the change, else the one before it
// (a delete has no after). Either may be null or lack a name.
function nameFor(before, after) {
    const fromAfter = after && typeof after === "object" ? cleanProductName(after.name) : undefined;
    if (fromAfter !== undefined) return fromAfter;
    return before && typeof before === "object" ? cleanProductName(before.name) : undefined;
}

// One { id, data } per movement. ctx: { baseId, productId, actorUid, actorRole,
// serverTimestamp, clientTimestamp, requestId, productName?, operationId?, opType?, opIndex? }.
// `baseId` is the audit_log id of the write that carries the movements, so a
// retried request (which replays from that audit entry) never writes a row twice.
// The product's cost per unit as stored (`price` is COST in this app, `sellingPrice` is what customers pay).
// 0 when the product has no usable cost: a loss must still be recorded, so a missing cost is never an error.
function unitCostOf(doc) {
    const c = doc && typeof doc === "object" ? doc.price : undefined;
    return (typeof c === "number" && isFinite(c) && c > 0) ? c : 0;
}

// valueAtCost of one movement: stamped for VALUE_KINDS (client value ignored), untouched otherwise.
// Rounded to paise. `unitCost` undefined means the caller has no product doc: leave the value as it is.
function valueFor(m, unitCost) {
    if (unitCost === undefined || VALUE_KINDS.indexOf(m.kind) < 0) return m.valueAtCost;
    // Round half-up to paise. The absolute 1e-6 paise nudge undoes binary float error at exact halves
    // (2.5 x 19.99 is 49.974999999999994 in floats, but 49.975 on paper = 49.98). It is ABSOLUTE, not relative:
    // a relative nudge would move a big honest value (1e13 paise) by whole paise.
    const v = Math.round(Math.abs(m.qty) * unitCost * 100 + 1e-6) / 100;
    return isFinite(v) ? v : 0;
}

function buildRows(movements, ctx) {
    return movements.map(function (m, j) {
        const id = ctx.baseId + "~m" + j;
        const data = {
            id: id,
            productId: ctx.productId,
            kind: m.kind,
            qty: m.qty,
            reason: m.reason,
            valueAtCost: valueFor(m, ctx.unitCost),
            derived: m.derived === true,
            actorUid: ctx.actorUid,
            actorRole: ctx.actorRole,
            serverTimestamp: ctx.serverTimestamp,
            clientTimestamp: ctx.clientTimestamp,
            requestId: ctx.requestId
        };
        const productName = cleanProductName(ctx.productName);
        if (productName !== undefined) data.productName = productName;
        if (ctx.operationId !== undefined) {
            data.operationId = ctx.operationId;
            data.opType = ctx.opType;
            data.opIndex = ctx.opIndex;
        }
        return { id: id, data: data };
    });
}

module.exports = {
    KIND_DIRECTION, MOVEMENT_KINDS, SERVER_ONLY_KINDS, STOCK_KINDS, REASON_REQUIRED, MIN_REASON_LENGTH, visibleLength, VALUE_KINDS, HINT_KINDS, validateKindHint, unitCostOf, valueFor, DEFAULT_KIND_BY_OPTYPE, MAX_MOVEMENTS, MAX_REASON, MAX_TXN_WRITES, MAX_PRODUCT_NAME, EPSILON,
    cleanProductName, nameFor, validateMovements, totalsMatch, deriveMovement, stockOf, deriveForMutation, checkStockReason, checkStockKind, buildRows
};
