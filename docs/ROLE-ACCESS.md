# Role access (as built, 2026-11-29)

Status: **RA2a (2026-12-03): the server now enforces the rows marked Server below for WRITES (`functions/lib/rolePolicy.js`, pinned equal to the phone's table by `serverRolePolicy.test.js`); **RA2b-1 (2026-12-30): it also enforces WHICH order (staff: own only), completed orders and sale rows.** **RA2b-2 (2026-12-31): also supplier writes, stock changes outside a sale and what a staff completion contains.** Reads are still open (owner ruling Q-RC-4, 2027-01-01). **RA2c (2027-01-01): the server holds one login per staff profile on every write path, Change is one operation, and `provisionMember` stamps the profile itself.** The client matches this table as of RA1b-2 (2026-12-02; RA1b 2026-12-01; RA1a 2026-11-30, review fixes 2026-12-01), read from source and Node-tested, not yet seen on a device.** The one table in code is `qml/helper/RolePolicy.js` (Skill 197); a parity test pins it to the server and rules. This is the matrix the owner approved. Rows marked WARN are gaps still open (server enforcement of writes is slice RA2); they are listed in `docs/superpowers/specs/2026-11-29-role-access-audit-design.md` (RA-F1..F8). Where this file and the code disagree, the code is the bug: change the table in `RolePolicy.js`, this file and the server/rules together.

Roles (the only four; `functions/index.js` VALID_ROLES, `firestore.rules` roleIsValid, `AccessState.js`):
`owner`, `admin`, `manager`, `staff`. A member must also be `status == active`.

Who enforces what: **UI** = `AuthStore` flags bound in `Main.qml`; **Client** = `DataModel.qml` `_can(capability)` gate;
**Server** = Cloud Function gateway; **Rules** = `firestore.rules`. Only Server/Rules stop a modified client.

| Capability | owner | admin | manager | staff | Enforced by |
|---|---|---|---|---|---|
| See Orders list | all | all | all | **own only** (`staffId` = linked staff record). A staff login with NO linked record (once the staff list has loaded) sees a notice, an empty list, and cannot place an order; while the staff list is still loading, New Order refuses with a \"not loaded yet, try again\" sentence | UI only |
| Create order | yes | yes | yes | yes if linked, attributed to self (picker locked); no name-guess any more | UI + Server (RA2b-1: own seller, only through `createOrder`) |
| Change who an order is sold by ("Sold by" picker, New Order and order detail) | yes | yes | yes | no, sells as their own linked profile | UI + Server (RA2b-1) |
| Approve a PENDING order | all | all | all | own | UI + Server (RA2b-1) |
| Bulk approve all | yes | yes | yes | no | UI only |
| Delete order | yes | yes | yes | no | UI + Client + Server (RA2a: `recordMutation` and operations; the import batch applies it per item) |
| Change a completed order (details, adjust, reopen) | yes | yes | yes | **no, view only** | UI + Client + Server (RA2a `adjustOrder` type; RA2b-1 every other write) |
| Open order detail | yes | yes | yes | own only | UI only (reads are open) |
| See Stock list | yes | yes | yes | yes, no cost, no supplier | UI only |
| Open product detail / edit dialog | yes | yes | yes | no | UI only |
| Add a supplier (restock, Add Product, import) | yes | yes | yes | no | UI + Server (RA2b-2) |
| Rename or delete a supplier | yes | yes | no | no | UI + Server (RA2b-2) |
| Lower stock or a batch other than by completing a sale | yes | yes | yes | no | UI + Server (RA2b-2) |
| Add / edit / delete product | yes | yes | no | no | UI + Client + Server (RA2a: product writes through `recordMutation` and operations, the `addProduct` operation type, and the photo cascade); RA2b-1: the import batch too |
| Restock a product | yes | yes | **yes** (owner ruling 2026-11-30) | no | UI + Client (card button, dialog check, DataModel) + Server (RA2a: the `restock` operation type, and any write that RAISES stock, whatever endpoint) |
| Dashboard | yes | yes | yes | yes, no financial KPIs | UI only |
| Analysis (Sales) tab | yes | yes | yes | own sales only, no financials, no suppliers | UI only |
| Financial views (Value, Purchased, Revenue, Profit, cost) | yes | yes | yes | no | UI only |
| Supplier names anywhere | yes | yes | yes | no | UI only |
| See Staff page | yes | yes | yes | no | UI only |
| Add / edit staff | yes | yes | no | no | UI + Client + Server (RA2a: any staff-doc or tombstone write) |
| Delete staff | yes | yes | no | no | UI + Client + Server |
| Invite member / create staff login | yes | yes | no | no | UI + Client + Server |
| Link, change or unlink a login's staff profile (staff invite must pick a free profile; Team members "Staff profile links"); change a role to staff (needs a linked profile) | yes | yes | no | no | UI + `AuthService` (`inviteMembers`) + Server (RA2a: staff-doc writes; RA2c: one login per profile, `staffLink` operation, invite stamps in the member's transaction) |
| Roles a member may hand out | admin, manager, staff | manager, staff | none | none | Client + Server + Rules |
| Change / remove a member | any non-owner | manager, staff only | no | no | Client + Rules (judged on target's CURRENT role) |
| Import and export spreadsheets (any data, including the stock register) | yes | yes | yes | **no** (owner ruling 2026-11-30) | UI + Client (buttons, sheets, picked file) + Server (RA2a: the import batch endpoint needs `importExport`). RA2b-1 (owner, 2026-12-09): **importing PRODUCTS is owner and admin only**; a manager exports products and imports orders |
| Stock register (ledger) | yes | yes | yes | no | UI + Server + Rules (the model for the rest) |
| Rename workspace | yes | no | no | no | UI + Rules |
| Leave workspace | no (would orphan it) | yes | yes | yes | UI + Rules |
| Read orders / stock batches / staff docs directly | yes | yes | yes | **yes** WARN | Rules allow any active member |

## Not yet audited at button level (RA4)
Order detail sub-actions (the Sold-by picker is `enabled: canReassignSeller`; other buttons unchecked), staff detail (is salary visible
to manager?), restock dialog entry points, Activity feed rows, notification routing, FAB per tab.

## Login and workspace (as built)
- One login screen for every role (email/password or Google). Role and workspace come from the server's member doc, never from the user.
- Creating a non-owner login is **not possible yet**: `Gateway.provisioningAvailable = false` (`Gateway.qml` L42). See the design.
- `users/{uid}` has ONE active `tenantId` plus `tenants[]`; there is no workspace switcher. Adding an existing account to a second
  shop adds it to `tenants[]` only, so that membership is unreachable. Target decision: Q-MT-1 in the design.

## Rules of the table
- Fail closed: an empty, unknown or misspelled role has NO capability. (Before RA1a an empty role saw financial, supplier and product-detail data.)
- One profile holds one login and one login sits on one profile (`StaffLinkPolicy.js`, Skill 199); a link is refused until the whole staff list has loaded. The server refuses the same on every write that changes `appUid` (`functions/lib/staffLinkRule.js`, Skill 220). A role change to staff is refused for a login with no profile (`updateMemberRole`, Skill 200).
- The orders a staff member "owns" are the ones whose `staffId` is the staff record linked to their login (`appUid`). Nothing else links them.
- Client rows say "UI only" because a modified client can ignore the UI. Slice RA2a moved the writes above to the server; RA2b finishes orders, suppliers and transactions; **reads** (orders, cost batches, staff) stay open to every active member by the owner's ruling of 2026-11-30 and are listed in `SECURITY.md`.

## What the server refuses now (RA2a + RA2b, as built)
All answers are 403 `role-not-allowed`, after validation, before any write. A staff token: staff docs and tombstones, any product write, an order delete, the `addProduct` / `restock` / `adjustOrder` operation types, the import batch, and any write that raises stock (a positive delta on inventory or a batch, a batch created above zero). A manager token: staff docs and tombstones, product writes through the edit path, `addProduct`. Staff sales are untouched: a completion only lowers stock and may create the already-consumed repair batch.
RA2b-1 adds, for a staff token: another seller's order, any change to a completed order, completing outside `completeOrder`, creating an order outside `createOrder`, a sale row outside its own completion, every order write when the login has no profile or two. For a manager token: a products import. For every token: a delta (`recordDelta` or inside an operation) on anything but `inventory.stock` and `stock_batch.qtyRemaining` (403), a floor or clamp that is not a number (400), a batch quantity that is a boolean, array or object. A clamp above zero counts as raising stock. A staff order update keeps the `orderId` inside the doc.
RA2b-2 adds, for a staff token: any supplier write; any `inventory` or `stock_batch` write outside a `completeOrder` operation; a completion whose stock lines, batch lines, batch costs, sale rows (amounts, date, channel), order totals, item count or adjustment history do not follow from the order's own lines and stored history (`functions/lib/completionCheck.js`). For a manager token: supplier rename and delete. Not checked, by design: price, discount and FIFO order (KNOWN-ISSUES 311).
P1 S2e-2a adds, for a manager or staff token: the `removeStock` operation, and a `loss`, `theft`, `destroyed`, `write_off`, `free_sample` or `gift` stock movement on any write path, except the damaged-return `write_off` inside `adjustOrder` (manager).
