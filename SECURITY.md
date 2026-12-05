# Security Policy

## Supported Versions

Use this section to tell people about which versions of your project are
currently being supported with security updates.

| Version | Supported          |
| ------- | ------------------ |
| 5.1.x   | :white_check_mark: |
| 5.0.x   | :x:                |
| 4.0.x   | :white_check_mark: |
| < 4.0   | :x:                |

## Reporting a Vulnerability

Use this section to tell people how to report a vulnerability.

Tell them where to go, how often they can expect to get an update on a
reported vulnerability, what to expect if the vulnerability is accepted or
declined, etc.

## Known limit: reads are not role-filtered (owner ruling 2026-11-30)
`firestore.rules` lets every ACTIVE member read orders, `stock_batches` (cost prices) and staff documents, whatever their role. The app hides these from staff in the UI (`docs/ROLE-ACCESS.md`), and a modified client can read them anyway. The stock ledger (`stock_movements`) and the stock register are the exception: owner, admin and manager only. Writes are being moved behind the server in slice RA2 of `docs/superpowers/specs/2026-11-29-role-access-audit-design.md`; filtering reads would mean changing how the app loads data and is a later slice. Until then, do not treat staff accounts as untrusted-safe with respect to cost and order data.


## Writes are role-checked on the server (RA2a, 2026-12-03)
Every Cloud Function that carries an entity write (`recordMutation`, `recordDelta`, `recordOperation`, `recordMutationsBatch`) asks one role table (`functions/lib/rolePolicy.js`, kept equal to `qml/helper/RolePolicy.js` by a test) after the caller's membership is read from the member doc and before anything is written. A refusal is 403 `role-not-allowed`, zero writes, one `role refused` log line (uid, role, endpoint, capability). Enforced: staff docs and tombstones, product writes, order delete, raising stock, the `addProduct` / `restock` / `adjustOrder` operation types, the import batch. **Not yet enforced (RA2b, KNOWN-ISSUES 243-246):** which order a staff token may update (any), completed orders, supplier and transaction writes, batch cost fields; and a manager's import can still add or update products. Treat a staff account as able to edit orders and forge sale rows until RA2b.
