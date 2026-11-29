# Role access (as built, 2026-11-29)

Status: **AS-IS, read from source, never run.** Owner ruling 2026-11-30: manager may restock (target differs from the Restock row below). Rows marked WARN are gaps or mismatches; they are listed in
`docs/superpowers/specs/2026-11-29-role-access-audit-design.md` (RA-F1..F8). Once the owner approves the design this
file becomes the TARGET matrix and RA1 makes the code match it. Where this file and the code disagree, the code is the
bug.

Roles (the only four; `functions/index.js` VALID_ROLES, `firestore.rules` roleIsValid, `AccessState.js`):
`owner`, `admin`, `manager`, `staff`. A member must also be `status == active`.

Who enforces what: **UI** = `AuthStore` flags bound in `Main.qml`; **Client** = `DataModel.qml` `_hasAnyRole` gate;
**Server** = Cloud Function gateway; **Rules** = `firestore.rules`. Only Server/Rules stop a modified client.

| Capability | owner | admin | manager | staff | Enforced by |
|---|---|---|---|---|---|
| See Orders list | all | all | all | **own only** (`staffId` = linked staff record) | UI only |
| Create order | yes | yes | yes | yes, attributed to self (staff picker locked) | UI only |
| Approve a PENDING order | all | all | all | own | UI only |
| Bulk approve all | yes | yes | yes | no | UI only |
| Delete order | yes | yes | yes | no | UI + Client; WARN not Server |
| Adjust order / reopen completed | yes | yes | yes | no | UI + Client; WARN not Server |
| Open order detail | yes | yes | yes | own only | UI only |
| See Stock list | yes | yes | yes | yes, no cost, no supplier | UI only |
| Open product detail / edit dialog | yes | yes | yes | no | UI only |
| Add / edit / restock / delete product | yes | yes | no | no | UI + Client; WARN not Server (photo cascade delete: owner/admin on Server) |
| Dashboard | yes | yes | yes | yes, no financial KPIs | UI only |
| Analysis (Sales) tab | yes | yes | yes | own sales only, no financials, no suppliers | UI only |
| Financial views (Value, Purchased, Revenue, Profit, cost) | yes | yes | yes | no | UI only |
| Supplier names anywhere | yes | yes | yes | no | UI only |
| See Staff page | yes | yes | yes | no | UI only |
| Add / edit staff | yes | yes | no | no | UI + Client; WARN not Server |
| Delete staff | yes | yes | no | no | UI + Client + Server |
| Invite member / create staff login | yes | yes | no | no | UI + Client + Server |
| Roles a member may hand out | admin, manager, staff | manager, staff | none | none | Client + Server + Rules |
| Change / remove a member | any non-owner | manager, staff only | no | no | Client + Rules (judged on target's CURRENT role) |
| Stock register (ledger) | yes | yes | yes | no | UI + Server + Rules (the model for the rest) |
| Rename workspace | yes | no | no | no | UI + Rules |
| Leave workspace | no (would orphan it) | yes | yes | yes | UI + Rules |
| Read orders / stock batches / staff docs directly | yes | yes | yes | **yes** WARN | Rules allow any active member |

## Not yet audited at button level (RA4)
Order detail sub-actions (price edit is `enabled: !isStaffRole`, other buttons unchecked), staff detail (is salary visible
to manager?), restock dialog entry points, Activity feed rows, notification routing, import/export buttons, FAB per tab.

## Login and workspace (as built)
- One login screen for every role (email/password or Google). Role and workspace come from the server's member doc, never from the user.
- Creating a non-owner login is **not possible yet**: `Gateway.provisioningAvailable = false` (`Gateway.qml` L42). See the design.
- `users/{uid}` has ONE active `tenantId` plus `tenants[]`; there is no workspace switcher. Adding an existing account to a second
  shop adds it to `tenants[]` only, so that membership is unreachable. Target decision: Q-MT-1 in the design.
