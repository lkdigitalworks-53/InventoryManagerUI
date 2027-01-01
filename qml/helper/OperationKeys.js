.pragma library

// Deterministic ids for the atomic order-completion operation. Design:
// docs/superpowers/specs/2026-09-20-atomic-operation-outbox-design.md
//
// The same order at the same completion epoch always yields the same key, so a
// re-run after a hang, a restart or a sign-out/in resends the SAME requestId and
// the server replays the first result instead of applying it twice. The epoch is
// stored on the order and bumped by the operation itself, so re-completing a
// reopened order gets a fresh key.

// Number of the completion this attempt would be. Orders written before this
// field existed count as epoch 0, so their first completion is epoch 1.
function nextEpoch(order) {
    var n = order ? order.completionEpoch : 0
    return (isFinite(n) && n >= 0 && Math.floor(n) === n) ? n + 1 : 1
}

function completeOrderKey(orderId, epoch) {
    return "completeOrder:" + orderId + ":" + epoch
}

// One sale transaction doc per order line. Keeps the "tx-s-" prefix the ids always had.
function saleTxId(orderId, epoch, lineIndex) {
    return "tx-s-" + orderId + "-" + epoch + "-" + lineIndex
}

// Drift-repair batch synthesised for a line whose batches cannot cover its quantity.
function repairBatchId(orderId, epoch, lineIndex) {
    return "BAT-RPR-" + orderId + "-" + epoch + "-" + lineIndex
}

// ---- restock (atomic-ops R3, design 2026-10-16 section 4, slice design 2026-11-01-r3-restock-plan-design.md) ----
//
// A restock key is made ONCE, at the tap, and kept with the queued operation. The same key resent
// after a hang or a relaunch makes the server replay the first result, so a restock is never applied
// twice. Unlike completeOrderKey it is not derived from a record (a product can be restocked many
// times), so a sign-out that clears the outbox loses the operation (gap G4; the sign-out guard warns).

// Cap for the part after "restock:". The server allows 200 characters for the whole id; keep room.
var MAX_NONCE = 100
var _NONCE = /^[A-Za-z0-9._-]+$/

// Time plus two independent random draws (each below 36^6, about 31 bits, so about 62 bits together): two taps in the same millisecond must not
// share a key, because the server would answer the second with the first one's result and the second
// restock would silently not exist. `random` returns a number in [0, 1) (Math.random in the app).
function restockNonce(nowMs, random) {
    var a = Math.floor(random() * 2176782336).toString(36).padStart(6, "0")    // 36^6
    var b = Math.floor(random() * 2176782336).toString(36).padStart(6, "0")
    return String(Math.floor(nowMs)) + "-" + a + b
}

// "" when the nonce is not a short plain token (the server also refuses "/", "~" and long ids).
function _validNonce(nonce) {
    return typeof nonce === "string" && nonce.length > 0 && nonce.length <= MAX_NONCE && _NONCE.test(nonce)
}

function restockKey(nonce) {
    return _validNonce(nonce) ? "restock:" + nonce : ""
}

function isRestockKey(key) {
    return typeof key === "string" && key.indexOf("restock:") === 0 && restockKey(key.substring(8)) === key
}

// The purchase record of a restock. Its id is derived from the minted batch id: unique because the
// batch id is, and a replay can never produce a second one. Same "tx-p-" prefix purchases always had.
function purchaseTxId(batchId) {
    return "tx-p-" + batchId
}

// ---- add product (atomic-ops AP2, design 2026-11-15-ap2-add-product-client-plan-design.md) ----
//
// Same rules as a restock key: made ONCE at the tap, kept with the queued operation, so a resend replays the
// first result. The nonce is the restock one (time + two random draws); the server enforces the prefix
// `addProduct:` for opType addProduct, so a restock key can never start an add.
function addProductNonce(nowMs, random) {
    return restockNonce(nowMs, random)
}

function addProductKey(nonce) {
    return _validNonce(nonce) ? "addProduct:" + nonce : ""
}

function isAddProductKey(key) {
    return typeof key === "string" && key.indexOf("addProduct:") === 0 && addProductKey(key.substring(11)) === key
}

// The two history rows of an add carry the operation nonce (design D-AP-11 = A): a product NUMBER can be handed out
// twice (damaged counter, a deleted top product whose rows stay), the nonce never. A replay has the same key, so the
// same ids. `productId` is the server's `{{prd}}` token when planning and the real id when reading an answer.
function createdTxId(productId, nonce) {
    return "tx-c-" + productId + "-" + nonce
}

function productAddedActId(productId, nonce) {
    return "act-" + productId + "-" + nonce
}

// ---- create order (atomic-ops NO2, design 2026-11-22-no2-create-order-client-plan-design.md) ----
//
// Same rules as the add key: made ONCE at the tap, kept with the queued operation, so a resend replays the first
// result. The server enforces the prefix `createOrder:` for opType createOrder, so no other key can start an order.
// The order id is minted by the server inside the operation, so (unlike completeOrderKey) the key cannot be
// derived from the order.
function createOrderNonce(nowMs, random) {
    return restockNonce(nowMs, random)
}

function createOrderKey(nonce) {
    return _validNonce(nonce) ? "createOrder:" + nonce : ""
}

function isCreateOrderKey(key) {
    return typeof key === "string" && key.indexOf("createOrder:") === 0 && createOrderKey(key.substring(12)) === key
}

// ---- adjust order (atomic-ops AO2, design 2026-12-01-ao2-adjust-order-client-plan-design.md) ----
//
// Same rules as the add and create keys: made ONCE at the tap, kept with the queued operation, so a resend replays the
// first result (design AO1 D-AO-2: a random nonce, NOT derived from order + adjustments.length, because two phones adjusting
// one order would share a derived key and the second would be told "done" for a change that never applied; the order's
// `before` is the cross-device guard instead). The server enforces the prefix `adjustOrder:` for opType adjustOrder.
function adjustOrderNonce(nowMs, random) {
    return restockNonce(nowMs, random)
}

function adjustOrderKey(nonce) {
    return _validNonce(nonce) ? "adjustOrder:" + nonce : ""
}

function isAdjustOrderKey(key) {
    return typeof key === "string" && key.indexOf("adjustOrder:") === 0 && adjustOrderKey(key.substring(12)) === key
}

// Ids of the rows and batches one adjustment writes. All carry the operation nonce, so a replay (same key) produces the
// same ids, two adjustments of one order never collide, and none can collide with a completion's `tx-s-<order>-<epoch>-<line>`
// or the old random `tx-r-<ms>-<n>` ids (the segment after the tag is "adj", never a number). `tag` is "r" (return),
// "s" (sale of added units) or "pa" (price_adjust); `index` counts the rows of that tag in this adjustment, from 0.
// "" for a bad nonce, tag or index, so a caller can never send an id it built from junk.
function adjustTxId(nonce, tag, index) {
    if (!_validNonce(nonce) || (tag !== "r" && tag !== "s" && tag !== "pa")) return ""
    if (typeof index !== "number" || !isFinite(index) || index < 0 || Math.floor(index) !== index) return ""
    return "tx-" + tag + "-adj-" + nonce + "-" + index
}

// A batch the adjustment has to invent: a sellable one for returned units whose original batch is gone or never existed
// (a pre-FIFO line), or an already-consumed one for added units the batches cannot cover (same idea as repairBatchId).
function adjustRepairBatchId(nonce, index) {
    if (!_validNonce(nonce)) return ""
    if (typeof index !== "number" || !isFinite(index) || index < 0 || Math.floor(index) !== index) return ""
    return "BAT-RPR-ADJ-" + nonce + "-" + index
}

// ---- remove stock (P1 S2e-2b, design 2026-12-31-p1-s2e2-stock-removal-design.md) ----
// Same rules as a restock key: made ONCE at the tap, kept with the queued operation, so a resend replays the first
// result. The server enforces the prefix `removeStock:`.
function removeStockKey(nonce) {
    return _validNonce(nonce) ? "removeStock:" + nonce : ""
}

function isRemoveStockKey(key) {
    return typeof key === "string" && key.indexOf("removeStock:") === 0 && removeStockKey(key.substring(12)) === key
}

// ---- reopen order (atomic-ops RV2, design 2026-12-30-reopen-order-atomic-operation-design.md section 7) ----
//
// Same rules as the adjust key: random, made ONCE at the tap, kept with the queued operation. The server enforces the
// prefix `reopenOrder:` for opType reopenOrder. Row and repair-batch ids carry the nonce, so a replay writes the same ids.
function reopenOrderNonce(nowMs, random) {
    return restockNonce(nowMs, random)
}

function reopenOrderKey(nonce) {
    return _validNonce(nonce) ? "reopenOrder:" + nonce : ""
}

function isReopenOrderKey(key) {
    return typeof key === "string" && key.indexOf("reopenOrder:") === 0 && reopenOrderKey(key.substring(12)) === key
}

function _indexed(prefix, nonce, index) {
    if (!_validNonce(nonce)) return ""
    if (typeof index !== "number" || !isFinite(index) || index < 0 || Math.floor(index) !== index) return ""
    return prefix + nonce + "-" + index
}

function reopenTxId(nonce, index) {
    return _indexed("tx-r-reo-", nonce, index)
}

function reopenRepairBatchId(nonce, index) {
    return _indexed("BAT-RPR-REO-", nonce, index)
}
