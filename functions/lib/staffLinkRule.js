"use strict";

// RA2c: one login (`appUid`) sits on one staff profile, and one profile holds one login. Every server path that writes a staff
// document asks this inside its own transaction (recordMutation, recordOperation, provisionMember); the import batch may not
// change a login at all (rolePolicy.batchDenied). Without it two devices can each link one login to a different profile (each
// compare-and-set sees only its own document), and RA2b-1 then refuses every order write of that login.
//
// Only a write that PUTS a login on a profile is judged (D-RC-1): editing a profile that is already a duplicate, unlinking and
// deleting always pass.

const uidOf = (doc) => (doc && typeof doc === "object" ? doc.appUid : undefined);
const isBlank = (v) => v === undefined || v === null || v === "";

// before = the stored doc (or null), after = the doc to be written (null for a delete).
function takesLogin(before, after) {
    const next = uidOf(after);
    return !isBlank(next) && next !== uidOf(before);
}

// The stored profiles holding `uid`, read through the caller's transaction.
function holdersIn(db, txn, tenantId) {
    return async (uid) => {
        const snap = await txn.get(db.collection("tenants/" + tenantId + "/staff").where("appUid", "==", uid));
        return snap.docs.map((d) => d.id);
    };
}

// changes: every staff write of one transaction, in order: [{ staffId, before, after }]. Returns null, or the index of the first
// change that may not be made.
async function linkViolation(changes, holdersOf) {
    for (let i = 0; i < changes.length; i++) {
        const c = changes[i];
        if (!takesLogin(c.before, c.after)) continue;
        const uid = c.after.appUid;
        if (typeof uid !== "string") return i;
        if (!isBlank(uidOf(c.before))) return i;   // the profile holds another login: unlink it first, never overwrite
        const holders = new Set(await holdersOf(uid));
        for (const o of changes) {                  // who holds it once the whole transaction has landed
            if (uidOf(o.after) === uid) holders.add(o.staffId);
            else holders.delete(o.staffId);
        }
        if (holders.size > 1) return i;
    }
    return null;
}

module.exports = { takesLogin, holdersIn, linkViolation, isBlank };
