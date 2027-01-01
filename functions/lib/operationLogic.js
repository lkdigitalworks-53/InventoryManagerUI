"use strict";

// One atomic, idempotent multi-write operation. Design:
// docs/superpowers/specs/2026-09-20-atomic-operation-outbox-design.md
//
// A "compound" business operation (order completion today) touches several
// working-tier docs at once. Sent as N separate recordDelta/recordMutation
// calls it is neither atomic nor replay-safe as a unit. This module applies the
// whole list in ONE Firestore transaction: every op lands or none does, and a
// retry of the same requestId is a no-op that returns the first result.
//
// Zero Firebase SDK dependency - same dependency-injection pattern as
// gatewayLogic.js / batchMutationLogic.js.

const {
    validateMutationRequest,
    validateDeltaRequest,
    _deepEqual
} = require("./gatewayLogic");
const { isCascadeEntityDelete } = require("./photoCleanup");
const MovementLogic = require("./movementLogic");
const CounterRegistry = require("./counterRegistry");
const StaffLinkRule = require("./staffLinkRule");

// 200 ops = up to 200 working-doc writes + 200 per-op audit entries + 1 marker
// = 401 writes, against a Firestore per-transaction ceiling the repo assumes is ~500. That ceiling,
// and whether serverTimestamp() counts as an extra write per doc (which would make it 601), are both
// UNVERIFIED (BC1 design review R3): treat MAX_OPS as a latent question, not a proven bound. Doc check
// 2026-10-18: the public Firestore quotas page lists no per-commit write COUNT (only 10 MiB request size, 270 s
// transaction time, 500 field transforms per document), so 500 is kept as a conservative budget, not a known
// limit; the real answer still comes from the dev deploy check (P1 test plan, D-1). Mirrored
// client-side as Gateway.qml's `maxOperationOps` (no shared build-time constant
// between this Node runtime and the QML client); both sides pin the value in a
// test so drift fails a test instead of failing in production.
const MAX_OPS = 200;

// Allowlist so the audit trail never carries a free-form client string.
// Adding an operation type is a server deploy on purpose.
// "restock" (R2, design M9) is accepted here so the server is deployed before the client that sends it.
// Like completeOrder it carries no per-opType shape check (D5); a restock stock delta must name its
// `receipt` movement explicitly, otherwise the server derives `adjustment`.
// "addProduct" (AP1, design 2026-11-13-add-product-atomic-operation-design.md D-AP-2) likewise: no per-opType shape
// check (D-AP-6); the starting-stock row is derived from the inventory create like any other create: a `receipt`, or
// (P1 F4a) an `opening` row when the create names `stockKind: "opening"` ("stock you already had").
// "createOrder" (NO1, design 2026-11-21-create-order-atomic-operation-design.md D-NO-2): no feed row (a new order writes none
// today, D-NO-4): a `mint` of the order id and ONE create of the order doc. Unlike the two above it IS shape-checked (D-NO-5b, PR #208
// review): checkCreateOrder pins the STRUCTURE (those two ops, the bare id token, orderId = id); the order's fields stay the planner's.
// "adjustOrder" (AO1, design 2026-11-29-adjust-order-atomic-operation-design.md D-AO-1..8): a return, exchange, quantity, price or discount
// change on a COMPLETED order, as ONE transaction: stock and batch deltas, the ledger rows, and the order update. Shape-checked
// (D-AO-3, checkAdjustOrder): only those entities, one order update that stays `completed` and appends exactly one adjustments[] entry.
// "reopenOrder" (RV1, design 2026-12-30-reopen-order-atomic-operation-design.md): a COMPLETED order back to pending/processing, with
// the units returned to batches and stock and the reversing ledger rows, as ONE transaction. Shape-checked (checkReopenOrder).
// "removeStock" (P1 S2e-2a, design 2026-12-31-p1-s2e2-stock-removal-design.md D1..D8): goods that left without a sale (loss, theft,
// destroyed, written off, free sample, gift) as ONE transaction: the product's stock, its FIFO batches, the ledger row and one feed row.
// Shape-checked (checkRemoveStock), and every drained batch must belong to the product (applyOperation).
// "staffLink" (RA2c): move, set or clear the login on staff profiles, as ONE transaction. Shape-checked (checkStaffLink).
const OP_TYPES = ["completeOrder", "restock", "addProduct", "createOrder", "adjustOrder", "reopenOrder", "removeStock", "staffLink"];
const REOPEN_STATUSES = ["pending", "processing"];

// R5b (design 2026-11-12-r5b-activity-in-operation-design.md): the feed row of a restock is written INSIDE the
// operation. The entity is named here and NOT in gatewayLogic's ENTITY_COLLECTIONS: lockLogic, batchMutationLogic
// and every single-record endpoint read that map, so listing it there would open the feed to all of them
// (pinned by a guard test). Create-only, opType-restricted, one fixed shape; the server stamps who and when.
// AP1 D-AP-5: the one kind each operation type may write. The opTypes list below is derived from this table, so an
// op type cannot be allowed to write the feed without also naming its kind.
const ACTIVITY_KIND_BY_OPTYPE = { restock: "product_restocked", addProduct: "product_added", removeStock: "stock_removed" };
const OPERATION_ONLY_ENTITIES = {
    activity: { collection: "activity_log", opTypes: Object.keys(ACTIVITY_KIND_BY_OPTYPE) }
};
const ACTIVITY_KEYS = ["id", "kind", "title", "subtitle", "entityId", "read", "dismissed"];
const MAX_ACTIVITY_TITLE = 200;
const MAX_ACTIVITY_SUBTITLE = 1000;
// Replaced in the subtitle by the stock the SAME operation's delta op left on the same product. `$` is not a
// legal mint bind-name character, so this token can never be a minted id.
const STOCK_TOKEN = "{{$stock}}";

// `mint` op (design 2026-10-28-r2-mint-engine-design.md): the server hands out counter ids INSIDE the
// operation transaction, so a rejected operation burns no number. Later ops name the id as {{bind}}.
const MAX_MINT_OPS = 5;
const MAX_MINT_SKIPS = 20;          // M5: occupied ids skipped before giving up (409 mint-exhausted)
const BIND_NAME = /^[a-z][A-Za-z0-9]{0,15}$/;
const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;
const MAX_SUBST_DEPTH = 16;         // how deep into `after` strings are scanned / replaced

// Every id below becomes a Firestore document id, and requestId is chosen by the
// client. A "/" turns the id into a nested path (a request that can never
// succeed but is retried forever: a 500 instead of a clean 400), and an id
// that could collide with another entry in audit_log would make a retry
// "replay" a write that never happened. So ids are validated here:
//   - no "/", not "." or "..", at most MAX_ID_LENGTH characters (all ids)
//   - requestId must start with "{opType}:" (a namespace no other endpoint uses:
//     recordMutation/recordDelta ids are "req-...") and must not contain "~",
//     the separator of the per-op audit ids "{requestId}~{index}", so a marker
//     id can never equal a per-op id.
const MAX_ID_LENGTH = 200;

function isSafeDocId(id) {
    return id.length > 0 && id.length <= MAX_ID_LENGTH
        && id.indexOf("/") < 0 && id !== "." && id !== "..";
}


const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObject = (x) => Object.prototype.toString.call(x) === "[object Object]";

// ---- placeholders -------------------------------------------------------------------------------
// {{name}} tokens in an op's entityId and in the string values of its `after` are replaced by the id
// a `mint` op bound to `name`. Never in keys, `before` or `deltas`. See design section 2 and M6.

// Calls fn(value) for every string value in `node` (objects and arrays, depth-capped, never keys).
function eachString(node, fn, depth) {
    if (typeof node === "string") { fn(node); return; }
    if (depth >= MAX_SUBST_DEPTH || node === null || typeof node !== "object") return;
    if (Array.isArray(node)) { for (const v of node) eachString(v, fn, depth + 1); return; }
    if (Object.prototype.toString.call(node) !== "[object Object]") return;
    for (const k of Object.keys(node)) eachString(node[k], fn, depth + 1);
}

// Copy of `node` with every bound {{name}} inside a string value replaced; names not in `bound`
// stay as typed (M6: free text is never rejected). Non-plain objects are returned as they are.
function substituteDeep(node, bound, depth) {
    if (typeof node === "string") return replaceBound(node, bound);
    if (depth >= MAX_SUBST_DEPTH || node === null || typeof node !== "object") return node;
    if (Array.isArray(node)) return node.map((v) => substituteDeep(v, bound, depth + 1));
    if (Object.prototype.toString.call(node) !== "[object Object]") return node;
    const out = {};
    // defineProperty, not `out[k] =`: a JSON key named "__proto__" must stay an own key, exactly as it
    // does in an operation without a mint op, instead of silently becoming the copy's prototype.
    for (const k of Object.keys(node))
        Object.defineProperty(out, k, { value: substituteDeep(node[k], bound, depth + 1), enumerable: true, writable: true, configurable: true });
    return out;
}

function replaceBound(str, bound) {
    return str.replace(PLACEHOLDER, function (whole, name) {
        return has(bound, name) ? bound[name] : whole;
    });
}

// Names referenced by {{...}} tokens in `str`.
function placeholderNames(str) {
    const names = [];
    str.replace(PLACEHOLDER, function (whole, name) { names.push(name); return whole; });
    return names;
}

// True when `str` still holds brace pairs after bound names were replaced: not a legal doc id.
function hasBraces(str) { return str.indexOf("{{") >= 0 || str.indexOf("}}") >= 0; }

// Validates + normalizes a recordOperation request body. Reuses the single-item
// validators per op (with a derived per-op request id) so entity/action/delta
// rules stay defined in exactly one place. Returns
// { ok: true, requestId, opType, ops, clientTimestamp } or
// { ok: false, status, error, opIndex? }.
function validateOperationRequest(body) {
    const requestId = String((body && body.requestId) || "");
    const opType = String((body && body.opType) || "");
    const rawOps = (body && Array.isArray(body.ops)) ? body.ops : [];

    if (!requestId || !opType) return { ok: false, status: 400, error: "missing-fields" };
    if (OP_TYPES.indexOf(opType) < 0) return { ok: false, status: 400, error: "unsupported-op-type" };
    if (!isSafeDocId(requestId) || requestId.indexOf("~") >= 0 || requestId.indexOf(opType + ":") !== 0)
        return { ok: false, status: 400, error: "invalid-request-id" };
    if (rawOps.length === 0) return { ok: false, status: 400, error: "empty-operation" };
    if (rawOps.length > MAX_OPS) return { ok: false, status: 400, error: "operation-too-large" };

    // `mint` ops first: they decide which {{names}} exist and where they are declared.
    const declaredAt = {};
    const declaredEntity = {};     // bind name -> the entity its counter hands ids to
    let mintCount = 0;
    for (let i = 0; i < rawOps.length; i++) {
        const raw = rawOps[i] || {};
        if (raw.kind !== "mint") continue;
        mintCount++;
        if (mintCount > MAX_MINT_OPS) return { ok: false, status: 400, error: "too-many-mints", opIndex: i };
        if (!CounterRegistry.isKnownCounter(raw.counter)) return { ok: false, status: 400, error: "unknown-counter", opIndex: i };
        if (typeof raw.bind !== "string" || !BIND_NAME.test(raw.bind)) return { ok: false, status: 400, error: "invalid-bind-name", opIndex: i };
        if (has(declaredAt, raw.bind)) return { ok: false, status: 400, error: "duplicate-bind-name", opIndex: i };
        declaredAt[raw.bind] = i;
        declaredEntity[raw.bind] = CounterRegistry.describe(raw.counter, "0000").entity;
    }

    const ops = [];
    const used = {};               // bind names some op actually references
    for (let i = 0; i < rawOps.length; i++) {
        const raw = rawOps[i] || {};
        if (raw.kind === "mint") {
            const reg = CounterRegistry.describe(raw.counter, "0000");
            ops.push({ kind: "mint", counter: raw.counter, bind: raw.bind, entity: reg.entity, collection: reg.collection });
            continue;
        }
        const perOp = Object.assign({}, raw, { requestId: opAuditId(requestId, i) });
        const only = has(OPERATION_ONLY_ENTITIES, String(raw.entity)) ? OPERATION_ONLY_ENTITIES[String(raw.entity)] : null;
        let v;
        if (only) {
            // Mutation (create) only, and only in the operation types that carry it: anything else is "no such entity".
            if (raw.kind !== "mutation" || only.opTypes.indexOf(opType) < 0)
                return { ok: false, status: 400, error: "unsupported-entity", opIndex: i };
            v = validateMutationRequest(perOp, { [String(raw.entity)]: only.collection });
        } else if (raw.kind === "delta") v = validateDeltaRequest(perOp);
        else if (raw.kind === "mutation") v = validateMutationRequest(perOp);
        else return { ok: false, status: 400, error: "unsupported-kind", opIndex: i };
        if (!v.ok) return Object.assign({}, v, { opIndex: i });
        // P1 S2d-2: the delta validator accepts a kind hint (recordDelta reads it); an operation types its own rows
        // (DEFAULT_KIND_BY_OPTYPE, or explicit movements), so a hint here would be a silent no-op. Refuse it.
        if (v.kindHint !== undefined) return { ok: false, status: 400, error: "kind-hint-not-supported", opIndex: i };
        if (!isSafeDocId(v.entityId)) return { ok: false, status: 400, error: "invalid-entity-id", opIndex: i };
        // PH3 (design Q11): a product delete must leave a pending_cleanup marker, which this
        // transaction deliberately does not write (an unverified write ceiling, see MAX_OPS, and the
        // marker/sweep belong to recordMutation). Rejected on purpose, whole operation, zero writes.
        // No client sends one today. Batches of a deleted product are swept server-side (BC1).
        if (raw.kind === "mutation" && isCascadeEntityDelete(v.entity, v.action)) {
            return { ok: false, status: 400, error: "cascade-delete-not-allowed", opIndex: i };
        }
        if (only) {
            const badActivity = checkActivityOp(v, i, ops, opType);
            if (badActivity) return badActivity;
        }
        // Placeholders exist only in an operation that has a mint op; without one nothing below runs,
        // so completeOrder-style operations are checked and applied exactly as before. An activity op always
        // runs the check: its id is `act-{{batch}}`, and braces left in a stored doc id are never legal.
        if (mintCount > 0 || only) {
            const bad = checkPlaceholders(raw.kind, v, i, { at: declaredAt, entity: declaredEntity, used: used });
            if (bad) return bad;
        }
        ops.push(Object.assign({ kind: raw.kind }, v));
    }
    // A minted number nobody uses is a client bug that would burn a number and leave a marker for
    // nothing (a mint-only operation is the extreme case), so it is refused, not tolerated.
    for (const name in declaredAt)
        if (!has(used, name)) return { ok: false, status: 400, error: "unused-mint", opIndex: declaredAt[name] };
    if (opType === "createOrder") {
        const badOrder = checkCreateOrder(ops);
        if (badOrder) return badOrder;
    }
    if (opType === "adjustOrder") {
        const badAdjust = checkAdjustOrder(ops);
        if (badAdjust) return badAdjust;
    }
    if (opType === "reopenOrder") {
        const badReopen = checkReopenOrder(ops);
        if (badReopen) return badReopen;
    }
    if (opType === "removeStock") {
        const badRemoval = checkRemoveStock(ops);
        if (badRemoval) return badRemoval;
    }
    if (opType === "staffLink") {
        const badLink = checkStaffLink(ops);
        if (badLink) return badLink;
    }

    // Write budget: one working doc + one audit entry per op, one marker, and
    // (conservatively) at least one movement row per op on inventory. A mint op is ONE write (its
    // counter doc), no audit entry (M8).
    let rowBudget = 0;
    let workOps = 0;
    for (const op of ops) {
        if (op.kind === "mint") continue;
        workOps++;
        if (op.entity === "inventory") rowBudget += Math.max(1, op.movements ? op.movements.length : 0);
    }
    if (2 * workOps + mintCount + 1 + rowBudget > MovementLogic.MAX_TXN_WRITES)
        return { ok: false, status: 400, error: "operation-too-large" };

    return { ok: true, requestId: requestId, opType: opType, ops: ops,
             clientTimestamp: (body && body.clientTimestamp) || null };
}

// Structure of a createOrder (NO1, PR #208 review; D-NO-5b): a `mint` of the order counter, then ONE create of `order/{{bind}}`
// whose doc names itself. Nothing else may ride along: a second order, a stock delta (it would leave an `adjustment` ledger row under
// a createOrder audit row), a literal or composite id (the id space is the counter's), a missing or non-object doc (an empty
// `orders/ORD-nnn` that every list then has to survive). The order's own fields are NOT checked here: the planner (NO2) owns them.
// `ops` = the accepted ops, in order. Runs after every per-op rule, so the older error codes keep their precedence.
function checkCreateOrder(ops) {
    const bad = (index) => ({ ok: false, status: 400, error: "invalid-order", opIndex: index });
    if (ops.length !== 2) return bad(ops.length < 2 ? 0 : 2);
    const m = ops[0];
    if (m.kind !== "mint" || m.counter !== "order") return bad(0);
    const o = ops[1];
    if (o.kind !== "mutation" || o.entity !== "order" || o.action !== "create" || o.before !== null) return bad(1);
    const token = "{{" + m.bind + "}}";
    if (o.entityId !== token) return bad(1);
    if (!o.after || Object.prototype.toString.call(o.after) !== "[object Object]" || o.after.orderId !== token) return bad(1);
    return null;
}

// Structure of an adjustOrder (AO1; D-AO-3..6). The planner (AO2) owns every FIELD of every doc and the money; this pins what no honest
// planner ever breaks, so a buggy or hostile client cannot use the operation as a general-purpose write:
//   - entities: ONE `order` update, `transaction` creates (the ledger is append-only), `stock_batch` deltas on qtyRemaining or creates
//     (a drift-repair batch), `inventory` deltas on stock. No mint, no feed row, no deletes, nothing else (D-AO-3).
//   - the order stays `completed` before and after (a reopen is NOT an adjustment) and its id does not change (D-AO-4).
//   - adjustments[] grows by EXACTLY one object and the history before it is untouched (D-AO-5).
//   - at least one ledger row, each naming this order, its own id, and a sale, return or price_adjust kind (D-AO-6).
//   - a stock or batch delta never carries a clamp, is never zero (but see damaged returns below), and a decrease carries a floor of 0 or more, so an adjustment can
//     refuse but can never push stock or a batch below zero, nor land a quantity other than the planned one (D-AO-7). A stock delta names its movements (D-AO-8):
//     without them the server would derive an `adjustment` row, and a loss or gift row could ride in. Kinds: `sale`, `sales_return`, and
//     `write_off` for a damaged return (F3, CA-4), only up to the units returned IN THE SAME OP. Such an op nets to zero, the one case
//     where a zero stock delta is allowed (the movements prove it is not a no-op; their sum is checked against the delta on apply).
// `ops` = the accepted ops, in order. Runs after every per-op rule, so the older error codes keep their precedence.
function checkAdjustOrder(ops) {
    const bad = (index) => ({ ok: false, status: 400, error: "invalid-adjustment", opIndex: index });
    // one delta on ONE named field, never zero (unless zeroOk), never a clamp on it; a decrease needs a floor >= 0. The engine lifts ANY result below a clamp
    // up to it, so on a decrease it hides a refusal and on an increase it stores a quantity nobody planned (PR #225 sweep F1, test B-11).
    const deltaOk = (op, field, zeroOk) => {
        const keys = Object.keys(op.deltas || {});
        if (keys.length !== 1 || keys[0] !== field) return false;
        const n = op.deltas[field];
        if ((n === 0 && !zeroOk) || has(op.clamps || {}, field)) return false;
        if (n < 0) {
            const floor = has(op.floors || {}, field) ? op.floors[field] : undefined;
            if (typeof floor !== "number" || !isFinite(floor) || floor < 0) return false;
        }
        return true;
    };
    let orderAt = -1;
    const ledgerAt = [];
    for (let i = 0; i < ops.length; i++) {
        const o = ops[i];
        if (o.kind === "mint") return bad(i);
        // `action`, `before` and `after` exist only on a mutation and `deltas` only on a delta, so a check on one also refuses the other kind.
        if (o.entity === "order") {
            if (orderAt >= 0 || o.action !== "update") return bad(i);
            orderAt = i;
        } else if (o.entity === "transaction") {
            if (o.action !== "create" || o.before !== null) return bad(i);
            ledgerAt.push(i);
        } else if (o.entity === "stock_batch") {
            if (o.kind === "delta") { if (!deltaOk(o, "qtyRemaining")) return bad(i); }
            else if (o.action !== "create" || o.before !== null || !isObject(o.after) || o.after.batchId !== o.entityId) return bad(i);
        } else if (o.entity === "inventory") {
            if (!Array.isArray(o.movements) || o.movements.length === 0) return bad(i);
            let unwritten = 0, writeOff = false;      // units returned (+) and written off (-) by this op
            for (const m of o.movements) {
                if (m.kind === "sale") continue;
                if (m.kind !== "sales_return" && m.kind !== "write_off") return bad(i);
                unwritten += m.qty;
                writeOff = writeOff || m.kind === "write_off";
            }
            if (unwritten < -MovementLogic.EPSILON || !deltaOk(o, "stock", writeOff)) return bad(i);
        } else return bad(i);
    }
    if (orderAt < 0) return bad(0);
    const ord = ops[orderAt];
    const b = ord.before, a = ord.after;
    if (!isObject(b) || !isObject(a) || b.status !== "completed" || a.status !== "completed" || a.orderId !== ord.entityId) return bad(orderAt);
    const was = Array.isArray(b.adjustments) ? b.adjustments : (b.adjustments === undefined ? [] : null);
    if (was === null || !Array.isArray(a.adjustments) || a.adjustments.length !== was.length + 1 || !isObject(a.adjustments[was.length])
        || !_deepEqual(a.adjustments.slice(0, was.length), was)) return bad(orderAt);
    if (ledgerAt.length === 0) return bad(orderAt);
    for (const i of ledgerAt) {
        const t = ops[i];
        if (!isObject(t.after) || t.after.txId !== t.entityId || t.after.orderId !== ord.entityId
            || ["sale", "return", "price_adjust"].indexOf(t.after.kind) < 0) return bad(i);
    }
    return null;
}

// Structure of a reopenOrder (RV1). What it guarantees, on top of the order's compare-and-set (`before` = the stored doc, so a second
// reopen and a reopen of an unconfirmed completion are both 409):
//   - ONE `order` update, `completed` -> pending/processing; id, completionEpoch (a lower one would make the next completion a
//     REPLAY that moves no stock) and adjustments[] unchanged; no batch lineage left on any line.
//   - `return` ledger creates that reverse EXACTLY the units on the `before` lines, per product; reason "reopened", typed reason in `note`.
//   - `inventory` stock only up, per product at most the order's units (a deleted product is not restocked). The movements are
//     named and all `sales_return`: without them applyOperation would derive an `adjustment` row (PR #248 review).
//   - `stock_batch` only up (delta or repair create), all together at most the order's units, and repair creates also per
//     product (a delta does not name its product here). No clamps, nothing else.
function checkReopenOrder(ops) {
    const bad = (index) => ({ ok: false, status: 400, error: "invalid-reopen", opIndex: index });
    const eps = MovementLogic.EPSILON;
    const orderAt = ops.findIndex((o) => o.entity === "order");
    if (orderAt < 0) return bad(0);
    const ord = ops[orderAt];
    const b = ord.before, a = ord.after;
    if (ord.action !== "update" || !isObject(b) || !isObject(a) || b.status !== "completed" || REOPEN_STATUSES.indexOf(a.status) < 0
        || a.orderId !== ord.entityId) return bad(orderAt);
    const epoch = typeof b.completionEpoch === "number" ? b.completionEpoch : 0;
    if (a.completionEpoch !== epoch && !(epoch === 0 && a.completionEpoch === undefined)) return bad(orderAt);
    const history = (x) => (x.adjustments === undefined ? [] : x.adjustments);
    if (!Array.isArray(history(a)) || !_deepEqual(history(a), history(b))) return bad(orderAt);
    if (!Array.isArray(a.products) || !a.products.every((l) => isObject(l)
        && (l.consumption === undefined || (Array.isArray(l.consumption) && l.consumption.length === 0)))) return bad(orderAt);

    const held = new Map();              // productId ("" = none) -> units on the completed order
    let total = 0;
    const lines = b.products === undefined ? [] : b.products;
    if (!Array.isArray(lines)) return bad(orderAt);
    for (const l of lines) {
        if (!isObject(l)) return bad(orderAt);
        const q = l.quantity !== undefined && l.quantity !== null ? l.quantity : (l.qty || 0);   // DataModel._lineQty
        if (typeof q !== "number" || !isFinite(q)) return bad(orderAt);
        if (q <= 0) continue;
        held.set(l.productId || "", (held.get(l.productId || "") || 0) + q);
        total += q;
    }

    // the single positive change of `field`, or 0 when the op is anything else
    const credit = (o, field) => (o.kind === "delta" && Object.keys(o.deltas).length === 1 && o.deltas[field] > 0
        && !has(o.clamps, field) ? o.deltas[field] : 0);
    const returned = new Map(), restocked = new Map(), repaired = new Map();
    let batched = 0;
    for (let i = 0; i < ops.length; i++) {
        const o = ops[i];
        if (i === orderAt) continue;
        if (o.entity === "transaction") {
            const t = o.after;
            if (o.action !== "create" || o.before !== null || !isObject(t) || t.txId !== o.entityId || t.orderId !== ord.entityId
                || t.kind !== "return" || typeof t.quantity !== "number" || !(t.quantity < 0)
                || (t.productId !== undefined && typeof t.productId !== "string")) return bad(i);
            // Q-RV-3: `reason` stays the marker the history view reads; the person's typed reason is `note`
            if (t.reason !== "reopened" || typeof t.note !== "string" || t.note.length > MovementLogic.MAX_REASON
                || MovementLogic.visibleLength(t.note) < MovementLogic.MIN_REASON_LENGTH) return bad(i);
            returned.set(t.productId || "", (returned.get(t.productId || "") || 0) - t.quantity);
        } else if (o.entity === "inventory") {
            const n = credit(o, "stock");
            // a validated delta always has the array (empty when the client sent none), and `every` on an empty one is true
            if (!n || o.movements.length === 0 || !o.movements.every((m) => m.kind === "sales_return")) return bad(i);
            restocked.set(o.entityId, (restocked.get(o.entityId) || 0) + n);
            if (restocked.get(o.entityId) > (held.get(o.entityId) || 0) + eps) return bad(i);
        } else if (o.entity === "stock_batch") {
            let n = credit(o, "qtyRemaining");
            if (o.kind !== "delta") {
                const d = o.after;
                if (o.action !== "create" || o.before !== null || !isObject(d) || d.batchId !== o.entityId || !d.productId
                    || !held.has(d.productId) || typeof d.qtyRemaining !== "number") return bad(i);
                n = d.qtyRemaining;
                repaired.set(d.productId, (repaired.get(d.productId) || 0) + n);
                if (repaired.get(d.productId) > held.get(d.productId) + eps) return bad(i);
            }
            batched += n;
            if (!(n > 0) || batched > total + eps) return bad(i);
        } else return bad(i);
    }
    if (returned.size !== held.size) return bad(orderAt);
    for (const [pid, units] of held) if (!(Math.abs((returned.get(pid) || 0) - units) <= eps)) return bad(orderAt);
    return null;
}

// Structure of a removeStock (P1 S2e-2a, D1..D6): ONE `inventory` decrease carrying exactly ONE removal movement of the same
// size, any number of `stock_batch` decreases (each batch once, together no more than the units removed; fewer is legal because
// older data has batches behind stock), and the activity row (its own rules: checkActivityOp). Every decrease is floored at
// >= 0 and never clamped, so it is refused rather than silently shortened. A mint op and any other entity are refused.
function checkRemoveStock(ops) {
    const bad = (index) => ({ ok: false, status: 400, error: "invalid-removal", opIndex: index });
    const eps = MovementLogic.EPSILON;
    // the units `op` takes from its one named field, or 0 when it is not exactly that
    const taken = (op, field) => {
        if (op.kind !== "delta") return 0;
        const keys = Object.keys(op.deltas);
        const floor = has(op.floors, field) ? op.floors[field] : undefined;
        if (keys.length !== 1 || keys[0] !== field || !(op.deltas[field] < -eps) || has(op.clamps, field)
            || !(floor >= 0)) return 0;   // no floor or a negative one; non-numbers are already refused by validateDeltaRequest
        return -op.deltas[field];
    };
    let units = 0, fromBatches = 0;
    const seen = new Set();
    for (let i = 0; i < ops.length; i++) {
        const o = ops[i];
        if (o.entity === "inventory") {
            const n = taken(o, "stock");
            const m = o.movements;
            if (units > 0 || n === 0 || !m || m.length !== 1 || MovementLogic.VALUE_KINDS.indexOf(m[0].kind) < 0
                || Math.abs(m[0].qty + n) > eps) return bad(i);
            units = n;
        } else if (o.entity === "stock_batch") {
            const n = taken(o, "qtyRemaining");
            if (n === 0 || seen.has(o.entityId)) return bad(i);
            seen.add(o.entityId);
            fromBatches += n;
        } else if (o.entity !== "activity") return bad(i);
    }
    return units === 0 || fromBatches > units + eps ? bad(0) : null;
}

// Structure of a staffLink (RA2c): one or two `staff` updates that change `appUid` and nothing else, so the operation is no
// general-purpose staff write. Two updates are a MOVE: two different profiles, one lets go of exactly the login the other takes.
// Whether the login is free is judged on the stored docs inside the transaction (staffLinkRule).
function checkStaffLink(ops) {
    const bad = (index) => ({ ok: false, status: 400, error: "invalid-staff-link", opIndex: index });
    if (ops.length > 2) return bad(2);
    const rest = (doc) => Object.assign({}, doc, { appUid: null });
    const freed = [], taken = [];
    for (let i = 0; i < ops.length; i++) {
        const o = ops[i];
        if (o.kind !== "mutation" || o.entity !== "staff" || o.action !== "update" || !isObject(o.before) || !isObject(o.after)
            || !_deepEqual(rest(o.before), rest(o.after))) return bad(i);
        const was = StaffLinkRule.isBlank(o.before.appUid) ? "" : o.before.appUid;
        const now = StaffLinkRule.isBlank(o.after.appUid) ? "" : o.after.appUid;
        if (typeof now !== "string" || was === now || (was !== "" && now !== "")) return bad(i);
        if (now === "") freed.push(was); else taken.push(now);
    }
    if (ops.length === 2 && (ops[0].entityId === ops[1].entityId || freed.length !== 1 || freed[0] !== taken[0])) return bad(1);
    return null;
}

// Shape rules for the one activity row an operation may create (R5b D-R5b-2/5/6; one row, product and title: PR #197
// review F1-F3). `earlier` = the ops already accepted. The client sends seven keys and nothing else: who and when are stamped by applyOperation.
// `opType` is one of OPERATION_ONLY_ENTITIES.activity.opTypes (the caller refused every other), and decides the kind (AP1 D-AP-5).
function checkActivityOp(v, index, earlier, opType) {
    const bad = (error) => ({ ok: false, status: 400, error: error, opIndex: index });
    const a = v.after;
    if (v.action !== "create" || v.before !== null) return bad("invalid-activity");
    if (!a || Object.prototype.toString.call(a) !== "[object Object]") return bad("invalid-activity");
    if (Object.keys(a).length !== ACTIVITY_KEYS.length || !ACTIVITY_KEYS.every((k) => has(a, k))) return bad("invalid-activity");
    if (v.entityId.indexOf("act-") !== 0 || a.id !== v.entityId) return bad("invalid-activity");
    if (a.kind !== ACTIVITY_KIND_BY_OPTYPE[opType]) return bad("invalid-activity");
    if (typeof a.title !== "string" || a.title.length === 0 || a.title.length > MAX_ACTIVITY_TITLE) return bad("invalid-activity");
    if (typeof a.subtitle !== "string" || a.subtitle.length > MAX_ACTIVITY_SUBTITLE) return bad("invalid-activity");
    if (typeof a.entityId !== "string" || a.entityId.length === 0 || a.entityId.length > MAX_ID_LENGTH) return bad("invalid-activity");
    if (a.read !== false || a.dismissed !== false) return bad("invalid-activity");
    // PR #197 review F1: ONE feed row per operation (D-R5b-5; reflect() reads 0 or 1). Without this an operation could
    // carry 190 rows under literal ids, each one a client-chosen write the shared budget happily counts.
    if (earlier.some((o) => o.entity === "activity")) return bad("invalid-activity");
    // F3: the token is filled in the subtitle only. In the title it would be stored as the literal text.
    if (a.title.indexOf(STOCK_TOKEN) >= 0) return bad("invalid-activity");
    // AP1 D-AP-5: an added product's row names a product THIS operation creates (an earlier inventory create for the
    // same id, compared before substitution so `{{prd}}` equals `{{prd}}`). The client knows the opening stock, so the
    // token has no meaning here and is refused rather than stored as text.
    if (opType === "addProduct") {
        if (a.subtitle.indexOf(STOCK_TOKEN) >= 0) return bad("invalid-activity");
        const created = earlier.some((o) => o.kind === "mutation" && o.entity === "inventory" && o.action === "create" && o.entityId === a.entityId);
        return created ? null : bad("invalid-activity");
    }
    // F2: the row names a product THIS operation changed (an earlier inventory delta for it), token or not. A row about
    // another product would put "Restocked: B" in the feed for a restock of A.
    const hasToken = a.subtitle.indexOf(STOCK_TOKEN) >= 0;
    const named = earlier.filter((o) => o.kind === "delta" && o.entity === "inventory" && o.entityId === a.entityId);
    if (named.length === 0) return bad(hasToken ? "activity-stock-missing" : "invalid-activity");
    if (hasToken && !named.some((o) => has(o.deltas, "stock"))) return bad("activity-stock-missing");
    return null;
}

// The activity doc as it is stored and answered: `{{$stock}}` filled from this operation's own delta result for
// the same product, and the caller's uid and the server clock stamped on. The time is an ISO string, the format
// ActivityLog.record always used, so the feed's orderBy("timestamp") never mixes value types.
function stampActivity(after, params, results) {
    // A doc that skipped validation (applyOperation is callable on its own) must be refused, not thrown on inside the transaction.
    if (!after || typeof after.title !== "string" || typeof after.subtitle !== "string") return { error: "invalid-activity" };
    let subtitle = after.subtitle;
    if (subtitle.indexOf(STOCK_TOKEN) >= 0) {
        let stock;
        for (const r of results)
            if (r && r.kind === "delta" && r.entity === "inventory" && r.entityId === after.entityId && r.after && has(r.after, "stock")) stock = r.after.stock;
        if (stock === undefined) return { error: "activity-stock-missing" };
        subtitle = subtitle.split(STOCK_TOKEN).join(String(stock));
    }
    // PR #197 sweep 2: checkActivityOp proved the caps on the TEMPLATE. The stock token can stand many times and a stock
    // can be long, and the {{batch}} ids the mint phase put into title and subtitle are longer than their braces, so
    // the caps are proved again on the text that is STORED (probe: 100 tokens x a 16-digit stock stored 1600 chars).
    if (after.title.length > MAX_ACTIVITY_TITLE || subtitle.length > MAX_ACTIVITY_SUBTITLE) return { error: "invalid-activity" };
    return { doc: Object.assign({}, after, { subtitle: subtitle, actorUid: params.actorUid,
                                             timestamp: new Date(params.now || Date.now()).toISOString() }) };
}

// Placeholder rules for one non-mint op of an operation that has mint ops (M6). Returns an error
// result or null. `decl` = { at: bind -> index of its mint op, entity: bind -> entity, used: bind -> true }.
// entityId: strict, create only; an id that is exactly one {{name}} must belong to the entity the
// counter hands ids to (a SUP- id as a stock batch id would put two id spaces in one collection).
// `after` strings: a name declared by a LATER mint op is a client ordering bug (400); a name nobody
// declared is user text and stays. Every earlier-declared name seen is recorded as used.
function checkPlaceholders(kind, v, index, decl) {
    const earlier = (name) => has(decl.at, name) && decl.at[name] < index;
    const id = v.entityId;
    if (hasBraces(id)) {
        if (kind !== "mutation" || v.action !== "create")
            return { ok: false, status: 400, error: "placeholder-not-allowed", opIndex: index };
        const rest = id.replace(PLACEHOLDER, function (whole, name) {
            if (!earlier(name)) return whole;
            decl.used[name] = true;
            return "";
        });
        if (hasBraces(rest)) return { ok: false, status: 400, error: "unbound-placeholder", opIndex: index };
        const whole = /^\{\{([^{}]*)\}\}$/.exec(id);
        if (whole && decl.entity[whole[1]] !== v.entity)
            return { ok: false, status: 400, error: "placeholder-entity-mismatch", opIndex: index };
    }
    if (kind === "mutation" && v.after) {
        let bad = false;
        eachString(v.after, function (str) {
            for (const name of placeholderNames(str)) {
                if (earlier(name)) decl.used[name] = true;
                else if (has(decl.at, name)) bad = true;
            }
        }, 0);
        if (bad) return { ok: false, status: 400, error: "unbound-placeholder", opIndex: index };
    }
    return null;
}

function opAuditId(requestId, index) { return requestId + "~" + index; }

// Seed for a counter that has no usable doc (M4): the highest number already used for `prefix` in the
// target collection. Listed outside the transaction on purpose: a stale listing is harmless because the
// collision probe in runMints skips any id that exists when the transaction reads it.
async function seedFromIds(db, collectionPath, prefix) {
    const refs = await db.collection(collectionPath).listDocuments();
    return CounterRegistry.maxNumber(prefix, refs.map((r) => r.id));
}

// Reads the counters, assigns one id per mint op in op order (skipping ids already in use, M5), and
// returns the ops with every {{name}} replaced. Writes nothing; the caller writes `counterWrites` only
// after every op was accepted. Returns { ok: true, ops, results, counterWrites } or an error result.
async function runMints(db, txn, load, tenantRoot, params) {
    const year = CounterRegistry.yearFor(params.now || new Date());
    const counters = {};     // counter doc path -> { ref, value, changed }
    const bound = {};
    const results = {};

    for (let i = 0; i < params.ops.length; i++) {
        const op = params.ops[i];
        if (op.kind !== "mint") continue;
        const desc = CounterRegistry.describe(op.counter, year);
        if (!desc) return { ok: false, status: 400, error: "unknown-counter", opIndex: i };

        const counterPath = tenantRoot + "/counters/" + desc.counterName;
        let c = counters[counterPath];
        if (!c) {
            const ref = db.doc(counterPath);
            const snap = await txn.get(ref);
            const stored = snap.exists ? snap.data().value : undefined;
            // A damaged counter doc is re-seeded from the ids, not trusted.
            const usable = CounterRegistry.usableCount(stored);
            const value = usable ? stored : await seedFromIds(db, tenantRoot + "/" + desc.collection, desc.prefix);
            c = counters[counterPath] = { ref: ref, value: value, changed: false, listed: !usable };
        }

        let id = "";
        for (let skips = 0; ; skips++) {
            // MAX_COUNTER: the id space itself is full (M16). The counter is never above it here, because a value
            // or an id above it is not trusted when the counter is read or seeded.
            if (skips > MAX_MINT_SKIPS || c.value >= CounterRegistry.MAX_COUNTER) return { ok: false, status: 409, error: "mint-exhausted", opIndex: i };
            c.value += 1;
            id = CounterRegistry.formatId(desc.prefix, c.value);
            const taken = await load(tenantRoot + "/" + desc.collection + "/" + id);
            if (!taken.exists) break;
            // The counter is behind the data (hand edit, restored backup, drift). Jump once to the highest
            // id in use instead of walking: a gap wider than MAX_MINT_SKIPS would otherwise fail every
            // retry for ever, because a rejected operation never moves the counter (M10).
            if (!c.listed) {
                c.listed = true;
                c.value = Math.max(c.value, await seedFromIds(db, tenantRoot + "/" + desc.collection, desc.prefix));
            }
        }
        c.changed = true;
        bound[op.bind] = id;
        results[i] = { kind: "mint", counter: op.counter, bind: op.bind, id: id };
    }

    const resolved = [];
    for (let i = 0; i < params.ops.length; i++) {
        const op = params.ops[i];
        if (op.kind === "mint") { resolved.push(op); continue; }
        let next = op;
        if (hasBraces(op.entityId)) {
            const entityId = replaceBound(op.entityId, bound);
            if (hasBraces(entityId)) return { ok: false, status: 400, error: "unbound-placeholder", opIndex: i };
            if (!isSafeDocId(entityId)) return { ok: false, status: 400, error: "invalid-entity-id", opIndex: i };
            next = Object.assign({}, next, { entityId: entityId });
        }
        if (op.kind === "mutation" && op.after) next = Object.assign({}, next, { after: substituteDeep(op.after, bound, 0) });
        resolved.push(next);
    }

    const counterWrites = [];
    for (const path in counters) if (counters[path].changed) counterWrites.push({ ref: counters[path].ref, value: counters[path].value });
    return { ok: true, ops: resolved, results: results, counterWrites: counterWrites };
}

// Applies every op in one transaction. Reads first (Firestore requires all
// reads before any write), computes the whole result in memory, and only if
// every op is acceptable writes anything. A rejection therefore leaves NO trace
// (no working-doc write, no audit entry, no marker), so the same requestId can
// safely be retried later with a re-planned payload.
//
// Returns { ok: true, results, idempotentReplay? } or
// { ok: false, status, error, opIndex, field?, current?, conflict? }.
async function applyOperation(db, params) {
    const tenantRoot = "tenants/" + params.tenantId;
    const markerRef = db.doc(tenantRoot + "/audit_log/" + params.requestId);

    return db.runTransaction(async (txn) => {
        const existing = await txn.get(markerRef);
        if (existing.exists) {
            // Only an operation marker carries `results`. Anything else at this id is
            // not a replay of this operation: never report success for it.
            const stored = existing.data().results;
            if (!Array.isArray(stored)) return { ok: false, status: 409, error: "request-id-in-use" };
            return { ok: true, idempotentReplay: true, results: stored };
        }

        // One read per distinct working doc; later ops see earlier ops' effects. Memoised so the
        // mint phase's collision probe and the op that creates that doc share ONE read.
        const state = {};   // path -> { ref, existed, exists, data }
        const load = async (path) => {
            if (state[path]) return state[path];
            const ref = db.doc(path);
            const snap = await txn.get(ref);
            state[path] = { ref: ref, existed: snap.exists, exists: snap.exists,
                            data: snap.exists ? snap.data() : null, dirty: false };
            return state[path];
        };

        // Mint phase (design M2-M5). Every read happens here, before any write. Nothing below this
        // block runs for an operation without a mint op, so those stay byte-identical to before.
        let ops = params.ops;
        const mintResults = {};     // op index -> result entry
        const counterWrites = [];   // { ref, value }
        if (params.ops.some((op) => op.kind === "mint")) {
            const minted = await runMints(db, txn, load, tenantRoot, params);
            if (!minted.ok) return minted;
            ops = minted.ops;
            for (const k in minted.results) mintResults[k] = minted.results[k];
            for (const w of minted.counterWrites) counterWrites.push(w);
        }

        for (const op of ops) {
            if (op.kind === "mint") continue;
            await load(tenantRoot + "/" + op.collection + "/" + op.entityId);
        }

        // removeStock D4: the product whose batches may be drained. Checked here because only the transaction sees the batch docs.
        const removedId = params.opType === "removeStock"
            ? (ops.find((o) => o.kind === "delta" && o.entity === "inventory") || {}).entityId : undefined;

        const audits = [];
        const results = [];
        for (let i = 0; i < ops.length; i++) {
            const op = ops[i];
            if (op.kind === "mint") { results.push(mintResults[i]); continue; }
            const entry = state[tenantRoot + "/" + op.collection + "/" + op.entityId];

            if (op.kind === "delta") {
                if (!entry.exists) return { ok: false, status: 404, error: "not-found", opIndex: i };
                if (params.opType === "removeStock" && op.entity === "stock_batch" && entry.data.productId !== removedId)
                    return { ok: false, status: 400, error: "invalid-removal", opIndex: i };
                const before = {};
                const after = {};
                for (const field in op.deltas) {
                    const curVal = entry.data[field] || 0;
                    let nextVal = curVal + op.deltas[field];
                    if (Object.prototype.hasOwnProperty.call(op.floors, field) && nextVal < op.floors[field]) {
                        return { ok: false, status: 409, error: "insufficient-quantity",
                                 opIndex: i, field: field, current: curVal };
                    }
                    if (Object.prototype.hasOwnProperty.call(op.clamps, field) && nextVal < op.clamps[field]) {
                        nextVal = op.clamps[field];
                    }
                    before[field] = curVal;
                    after[field] = nextVal;
                }
                let movements = op.movements || [];
                if (movements.length === 0 && op.entity === "inventory" && Object.prototype.hasOwnProperty.call(after, "stock"))
                    movements = MovementLogic.deriveMovement(after.stock - before.stock,
                        MovementLogic.DEFAULT_KIND_BY_OPTYPE[params.opType] || "adjustment");
                if (movements.length > 0 && !MovementLogic.totalsMatch(movements, after.stock - before.stock)) {
                    return { ok: false, status: 409, error: "movement-qty-mismatch",
                             opIndex: i, field: "stock", current: before.stock };
                }
                const unitCost = MovementLogic.unitCostOf(entry.data);   // cost as it stood before this change
                entry.data = Object.assign({}, entry.data, after);
                entry.dirty = true;
                audits.push({ i: i, op: op, action: "delta", before: before, after: after, movements: movements,
                              unitCost: unitCost, productName: MovementLogic.nameFor(null, entry.data) });
                results.push({ entity: op.entity, entityId: op.entityId, kind: "delta", after: after });
            } else {
                if (!_deepEqual(entry.data, op.before)) {
                    return { ok: false, status: 409, error: "conflict", conflict: true,
                             opIndex: i, current: entry.data };
                }
                // The doc as stored. Only an activity row differs from what the client sent (server stamps).
                let afterDoc = op.after;
                if (op.entity === "activity") {
                    if (op.action !== "create") return { ok: false, status: 400, error: "invalid-activity", opIndex: i };
                    const stamped = stampActivity(op.after, params, results);
                    if (stamped.error) return { ok: false, status: 400, error: stamped.error, opIndex: i };
                    afterDoc = stamped.doc;
                }
                if (op.action === "delete") {
                    entry.exists = false;
                    entry.data = null;
                } else {
                    entry.exists = true;
                    entry.data = afterDoc || {};
                }
                entry.dirty = true;
                // Inventory stock changes leave a server-derived ledger row (P1 D11); `before` is proven
                // equal to the running state by the check above.
                const movements = op.entity === "inventory"
                    ? MovementLogic.deriveForMutation(op.action, op.before, op.action === "delete" ? null : (afterDoc || {}), op.stockReason, op.stockKind) : [];
                audits.push({ i: i, op: op, action: op.action, before: op.before, after: afterDoc, movements: movements,
                              productName: MovementLogic.nameFor(op.before, op.action === "delete" ? null : afterDoc) });
                results.push({ entity: op.entity, entityId: op.entityId, kind: "mutation",
                               after: op.action === "delete" ? null : (afterDoc || {}) });
            }
        }

        // RA2b-2: content rules that need the stored batches (lib/completionCheck.js). After the compare-and-set checks, so a stale
        // request keeps its retryable 409.
        if (params.verify) {
            const reason = params.verify(ops, (id) => (state[tenantRoot + "/stock_batches/" + id] || {}).data);
            // Only `reason`: the handler answers it through refuseRole, like every role refusal.
            if (reason) return { ok: false, reason: reason };
        }

        // RA2c: one login per profile, judged on the stored docs plus everything this operation writes. A read, so before any write.
        const staffAudits = audits.filter((a) => a.op.entity === "staff");
        const taken = await StaffLinkRule.linkViolation(
            staffAudits.map((a) => ({ staffId: a.op.entityId, before: a.before, after: a.after })),
            StaffLinkRule.holdersIn(db, txn, params.tenantId));
        if (taken !== null) return { ok: false, status: 409, error: "staff-link-taken", opIndex: staffAudits[taken].i };

        // Every op accepted: now (and only now) write.
        for (const path in state) {
            const entry = state[path];
            if (!entry.dirty) continue;     // read only (a collision probe): no write, no budget
            if (entry.exists) txn.set(entry.ref, entry.data, { merge: false });
            else if (entry.existed) txn.delete(entry.ref);
        }
        for (const a of audits) {
            txn.set(db.doc(tenantRoot + "/audit_log/" + opAuditId(params.requestId, a.i)), {
                entryId: opAuditId(params.requestId, a.i),
                tenantId: params.tenantId,
                actorUid: params.actorUid,
                actorRole: params.actorRole,
                action: a.action,
                entity: a.op.entity,
                entityId: a.op.entityId,
                before: a.before,
                after: a.after,
                serverTimestamp: params.serverTimestamp,
                clientTimestamp: params.clientTimestamp,
                requestId: opAuditId(params.requestId, a.i),
                operationId: params.requestId,
                opType: params.opType,
                opIndex: a.i
            });
            const rows = MovementLogic.buildRows(a.movements, {
                baseId: opAuditId(params.requestId, a.i),
                productId: a.op.entityId,
                productName: a.productName,
                actorUid: params.actorUid,
                actorRole: params.actorRole,
                serverTimestamp: params.serverTimestamp,
                clientTimestamp: params.clientTimestamp,
                requestId: opAuditId(params.requestId, a.i),
                operationId: params.requestId,
                opType: params.opType,
                opIndex: a.i,
                unitCost: a.unitCost
            });
            for (const row of rows) txn.set(db.doc(tenantRoot + "/stock_movements/" + row.id), row.data);
        }
        // Counter docs: written only now, so a rejected operation never burns a number (M10).
        for (const w of counterWrites) txn.set(w.ref, { value: w.value }, { merge: false });
        // The marker is what makes a retry a no-op. Its id IS the requestId,
        // like every other audit_log entry.
        txn.set(markerRef, {
            entryId: params.requestId,
            tenantId: params.tenantId,
            actorUid: params.actorUid,
            actorRole: params.actorRole,
            action: "operation",
            opType: params.opType,
            opCount: ops.length,
            results: results,
            serverTimestamp: params.serverTimestamp,
            clientTimestamp: params.clientTimestamp,
            requestId: params.requestId
        });
        return { ok: true, results: results };
    });
}

module.exports = { MAX_OPS, MAX_MINT_SKIPS, OP_TYPES, OPERATION_ONLY_ENTITIES, STOCK_TOKEN,
                   validateOperationRequest, applyOperation, opAuditId };
