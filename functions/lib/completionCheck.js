"use strict";

// RA2b-2 (KNOWN-ISSUES 297): what a completeOrder operation CONTAINS, for a role that cannot adjust orders (today: staff).
// rolePolicy says who may complete which order; this says the parts of that completion agree with each other: the order's own
// lines, the stock and batches they take, the batch costs they quote, one sale row per line, the order's totals and item count,
// each sale row's date and channel, and an adjustment history left as it was.
// Price and discount themselves are the seller's choice and are not judged here.
//
// Runs inside the write transaction, AFTER every compare-and-set and floor passed (operationLogic), so a phone working from
// stale data still gets a retryable 409, never this terminal 403. The reason only reaches the log.

const { isDeepStrictEqual } = require("util");
const { allocate } = require("./orderMath");

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const num = (v) => typeof v === "number" && Number.isFinite(v);
const near = (a, b, tolerance) => num(a) && Math.abs(a - b) < tolerance;
const add = (map, key, qty) => map.set(key, (map.get(key) || 0) + qty);
const sameMap = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
const heldAtZero = (bounds) => isObject(bounds) && bounds.stock === 0;
// An object here would throw inside the transaction (a 500 the phone retries for ever); NaN matches no batch.
const cost = (v) => (v !== null && typeof v === "object" ? NaN : Number(v) || 0);
const list = (v) => (Array.isArray(v) ? v : []);
const lots = (rows) => JSON.stringify(list(rows).map((c) =>
    isObject(c) ? [c.batchId, c.supplierId || "", c.qtyConsumed, cost(c.unitCost)] : null));

// `ops`: the validated operation. `batchOf(id)`: that stock_batch doc as this operation leaves it, or undefined.
// Returns null, or a short reason.
function completionDenied(ops, batchOf) {
    const writes = ops.filter((op) => op.kind !== "mint");
    const orders = writes.filter((op) => op.entity === "order");
    if (orders.length !== 1) return "orderShape";
    const orderId = orders[0].entityId;
    const order = orders[0].after;
    if (!isObject(order) || order.orderId !== orderId || !Array.isArray(order.products) || order.products.length === 0) return "orderShape";
    const epoch = order.completionEpoch;
    if (!Number.isInteger(epoch) || epoch < 1) return "orderShape";

    const wantStock = new Map();
    const wantBatch = new Map();
    const quoted = [];
    for (const line of order.products) {
        if (!isObject(line) || typeof line.productId !== "string" || line.productId === "" || !num(line.price) || line.price < 0
            || !Number.isInteger(line.quantity) || line.quantity < 1) return "lineShape";
        // The types the phone's _normalizeOrder writes. Every phone converts these again when it reads the order, so "18" here
        // would be no tax to allocate() below and 18% on every screen.
        if (typeof line.taxable !== "boolean" || !num(line.taxPercent) || !num(line.discountValue)
            || (line.discountType !== "flat" && line.discountType !== "percent")) return "lineShape";
        if (!Array.isArray(line.consumption)) return "consumption";
        let taken = 0;
        for (const c of line.consumption) {
            if (!isObject(c) || typeof c.batchId !== "string" || c.batchId === "" || !num(c.qtyConsumed) || c.qtyConsumed <= 0) return "consumption";
            taken += c.qtyConsumed;
            add(wantBatch, c.batchId, c.qtyConsumed);
            quoted.push([line.productId, c]);
        }
        if (taken !== line.quantity) return "consumption";
        add(wantStock, line.productId, line.quantity);
    }

    const gotStock = new Map();
    const gotBatch = new Map();
    const sales = new Map();
    let saleRows = 0;
    for (const op of writes) {
        if (op.entity === "inventory") {
            const d = op.kind === "delta" ? op.deltas.stock : undefined;
            // No explicit movements: the server derives the ledger row, so a seller cannot relabel a sale.
            if (!Number.isInteger(d) || d >= 0 || !(heldAtZero(op.floors) || heldAtZero(op.clamps))
                || (op.movements && op.movements.length > 0)) return "stockShape";
            add(gotStock, op.entityId, -d);
        } else if (op.entity === "stock_batch") {
            if (op.kind === "delta") {
                const d = op.deltas.qtyRemaining;
                if (!num(d) || d >= 0 || op.floors.qtyRemaining !== 0 || Object.keys(op.clamps).length > 0) return "batchShape";
                add(gotBatch, op.entityId, -d);
            } else {
                // The drift-repair batch (CompletionPlan): already used up, no cost, no supplier. Phones key batches on the id
                // INSIDE the doc, so it must be this doc's own, and one of this completion's repair ids (OperationKeys.repairBatchId).
                const b = op.after;
                if (op.action !== "create" || !isObject(b) || b.qtyRemaining !== 0 || b.unitCost !== 0 || b.supplierId !== ""
                    || !num(b.qtyReceived) || b.batchId !== op.entityId || !order.products.some((_, i) => op.entityId === "BAT-RPR-" + orderId + "-" + epoch + "-" + i)) return "batchShape";
                add(gotBatch, op.entityId, b.qtyReceived);
            }
        } else if (op.entity === "transaction") {
            sales.set(op.entityId, op.after);
            saleRows++;
        }
    }
    if (!sameMap(wantStock, gotStock)) return "stockMismatch";
    if (!sameMap(wantBatch, gotBatch)) return "batchMismatch";

    for (const [productId, c] of quoted) {
        const b = batchOf(c.batchId);
        if (!b || b.productId !== productId || (c.supplierId || "") !== (b.supplierId || "")
            || cost(c.unitCost) !== cost(b.unitCost)) return "batchFacts";
    }

    const money = allocate(order);
    if (saleRows !== order.products.length) return "saleRows";
    for (let i = 0; i < order.products.length; i++) {
        const line = order.products[i];
        const share = money.perLine[i];
        const id = "tx-s-" + orderId + "-" + epoch + "-" + i;     // OperationKeys.saleTxId
        const s = sales.get(id);
        // date and channel: what reports bucket a sale by, copied from the order by the phone.
        if (!isObject(s) || s.txId !== id || s.date !== order.date || (s.orderChannel || "") !== (order.orderChannel || "")
            || s.productId !== line.productId || s.quantity !== line.quantity || s.unitPrice !== line.price
            || !near(s.total, line.quantity * line.price, 0.005) || !near(s.net, share.net, 0.005) || !near(s.tax, share.tax, 0.005)
            || !near(s.discountShare, share.discountShare, 0.005) || lots(s.consumption) !== lots(line.consumption)) return "saleRows";
    }

    // 0.011: the phone and this file round the same sums in the same order; one paisa of slack costs nothing.
    const t = money.totals;
    if (!near(order.subtotal, t.gross, 0.011) || !near(order.discount, t.discount, 0.011)
        || !near(order.tax, t.tax, 0.011) || !near(order.total, t.total, 0.011) || order.items !== t.itemCount) return "orderTotals";
    // Completing is not adjusting: the history stays as stored (a reopened order keeps its own).
    if (!isDeepStrictEqual(list(order.adjustments), list((orders[0].before || {}).adjustments))) return "adjustments";
    return null;
}

module.exports = { completionDenied };
