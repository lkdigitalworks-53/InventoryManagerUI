# Test plan: IE1, staff get no spreadsheet import or export (KNOWN-ISSUES 188)

Branch `fix/2026-11-30-ie1-staff-no-import-export`. Standard format (Skill 49). Owner decision 2026-11-30 (Q-AO-2 on PR #225): "staff should not have access to import/export to any of the data". No design doc: the decision is the owner's, and the gate copies the existing `canViewSales` / `visible: root.canInviteMembers` pattern.
Honesty note: Node tests RUN here against the real QML text; the flag's role grid runs in real Qt in CI only (no Qt in the sandbox); the pages are Felgo and cannot load under `qmltestrunner`, so what a staff user actually sees is device step 1.

## 0. What was wrong (found while recording Q-AO-2)
- `InventoryPage` and `OrdersPage` showed **Import** and **Export** to every role; `Main.qml` opened `importDlg` / `exportSheet` with no role check.
- A staff products export wrote `Cost Price` and `Supplier` (`src/XlsxService.cpp` product columns), both hidden from staff everywhere else (`canViewFinancials`, `canViewSuppliers`). A staff orders export held every order, though staff see only their own (`canViewAllSales`). A staff products import created products, though `canManageInventory` is owner/admin.
- `SalesPage` and `StaffPage` (one export each) are reachable by managers and up only; they get the same binding so the rule holds if page access ever changes.

## 1. The change
- `AuthStore.canImportExport`: an allow-list, `owner`, `admin`, `manager` (an empty or unknown role gets nothing).
- All 6 Import/Export header buttons: `visible: root.canImportExport`; each page's property defaults to `false`; `Main.qml` wires `AuthStore.canImportExport` into the four pages.
- Guards for a role lowered while a sheet is open: `exportSheet.onFormatSelected` (the one place every export builder is called from) returns first; `ImportPreviewDialog.pickAndStart` returns first; `ImportPreviewDialog._apply` closes the sheet, shows "Import is not available for your role" and writes nothing.
- Managers keep import and export (the decision names staff only).

## 2. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `.github/scripts/__tests__/importExportRoleGate.test.js` (new) | 7 | RUN 7/7 | IE1-1 the flag is the exact allow-list; IE1-2 the scan finds all 6 buttons per page (a new button fails until it is bound and listed); IE1-3 each binds `visible` to `root.canImportExport`; IE1-4 each page defaults to `false`; IE1-5 Main wires all four pages; IE1-6 the export choke point refuses first and each export builder has exactly one caller; IE1-7 the import dialog refuses at pick time and at write time, the write-time guard returns before `upsertMany` and writes nothing |

Mutants (RUN, each killed): M1 unbind the Inventory buttons, M2 page default `true`, M3 SalesPage not wired, M4 no export guard, M5 no pick guard, M6 write guard falls through (no `return`), M7 flag written as `role !== "staff"`, M8 a new unbound export button. Tree checked clean after the loop.

## 3. Functional tests
`tests/tst_AuthStore.qml` +2 cases (CI only): role grid (owner, admin, manager true; staff, empty, unknown `auditor`, wrong-case `Owner` false) and a runtime role change manager to staff to admin (the buttons and guards read the live binding).

## 4. Rules, E2E, regression
Rules, server, deploy: untouched (QML only). E2E: none (no data path changes). Regression: scripts suite **1241/1241** (was 1234), functions **2486/2486**, both RUN. Not covered by IE1: the server still lets a staff token make the same writes and read the same documents through the normal endpoints (KNOWN-ISSUES 188, last paragraph).

## 5. On-device test plan (owner). Build of this branch, a dev tenant with a manager login and a staff login.
### Happy path
1. **Decisive.** Sign in as **staff**. Inventory header: no Import, no Export icon (Refresh still there). Orders header: no Import, no Export (Refresh and Filters still there). No gap where they were.
2. Sign in as **manager**: Inventory and Orders show Import and Export; Analysis and Staff show Export. Export products: the file opens with Cost Price and Supplier. Import a 2-row products file: both rows land.
3. Sign in as **owner** and **admin**: same as step 2.
### Negative
4. As manager, open **Import products**, pick a file, wait on the preview. On another device (owner) change this member's role to **staff**, wait for the role-change toast on the first phone, then tap **Import**: the sheet closes, toast "Import is not available for your role", no new products (check Inventory count and Activity).
5. As manager, open **Export orders** (format sheet), change the role to staff as in step 4, then pick a format: nothing is written, no share sheet.
### Edge
6. As staff, rotate the phone and switch tabs Inventory/Orders/Profile and back: the icons never appear.
7. Sign out from manager and sign in as staff on the same phone: no Import/Export (the flag follows the new role, no stale buttons).
8. TalkBack as staff on the Inventory header: no "Import products" or "Export products" item is announced.
