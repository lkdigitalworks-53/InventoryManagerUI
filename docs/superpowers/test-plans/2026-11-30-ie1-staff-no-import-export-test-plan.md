# Test plan: IE1, staff get no spreadsheet import or export (KNOWN-ISSUES 188)

Branch `fix/2026-11-30-ie1-staff-no-import-export`. Standard format (Skill 49). Owner decision 2026-11-30 (Q-AO-2 on PR #225): "staff should not have access to import/export to any of the data". No design doc: the decision is the owner's, and the gate copies the existing `canViewSales` / `visible: root.canInviteMembers` pattern.
Honesty note: Node tests RUN here against the real QML text; the flag's role grid runs in real Qt in CI only (no Qt in the sandbox); the pages are Felgo and cannot load under `qmltestrunner`, so what a staff user actually sees is device step 1.

## 0. What was wrong (found while recording Q-AO-2)
- `InventoryPage` and `OrdersPage` showed **Import** and **Export** to every role; `Main.qml` opened `importDlg` / `exportSheet` with no role check.
- A staff products export wrote `Cost Price` and `Supplier` (`src/XlsxService.cpp` product columns), both hidden from staff everywhere else (`canViewFinancials`, `canViewSuppliers`). A staff orders export held every order, though staff see only their own (`canViewAllSales`). A staff products import created products, though `canManageInventory` is owner/admin.
- `SalesPage` and `StaffPage` (one export each) are reachable by managers and up only; they get the same binding so the rule holds if page access ever changes.

## 1. The change
- `AuthStore.canImportExport`: the `importExport` row of `qml/helper/RolePolicy.js`, `owner`, `admin`, `manager` (an empty or unknown role gets nothing). Before the rebase onto #228 it was a literal allow-list in `AuthStore`.
- All 6 Import/Export header buttons: `visible: root.canImportExport`; each page's property defaults to `false`; `Main.qml` wires `AuthStore.canImportExport` into the four pages.
- `AuthService.mayImportExport`: that flag AND `accessBlock` empty. `ImportPreviewDialog` and the export format sheet close themselves when it turns false (a `busy` import, which is reserving ids, is left to finish).
- Guards: `exportSheet.onFormatSelected` (the one place every export builder is called from) refuses with "Export is not available for your account"; `pickAndStart` returns; `importFromUserPath` (the picker's answer) reads nothing; `_apply` writes nothing. Import message: "Import is not available for your account".
- Managers keep import and export (the decision names staff only). A manager's product overwrites are not sent and the summary reports them (only owner or admin may change a product).
- An orders import keeps **Import** disabled until it reports.

## 2. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `.github/scripts/__tests__/importExportRoleGate.test.js` | 10 | RUN 10/10 | IE1-1 flag reads the table, table grid; IE1-2 all 6 buttons; IE1-3 each binds `root.canImportExport` (`\|\| x` fails); IE1-4 page default `false`; IE1-5 Main wiring; IE1-6 export guard first, returns, one caller per builder; IE1-7 import guards before open and before write; IE1-8 `XlsxService` writers and reader and the bulk upserts only behind the two choke points; IE1-9 sheets opened only from gated page signals; IE1-10 scanner self-check |
| `.github/scripts/__tests__/importExportRoleBehaviour.test.js` (new) | 10 | RUN 10/10 | the real function bodies against recording stubs. IB-1 `mayImportExport` for 7 roles x 6 block states; IB-2 pick; IB-3 picked file after a drop (also an empty path, and a new file releasing an old lock); IB-4 write refused, both modes; IB-5 owner/admin overwrites applied; IB-6 manager overwrites not sent, counted or hidden (2, 1, 0); IB-7 no second orders write while booking; IB-8 / IB-9 sheets close themselves (not a busy import); IB-10 every format against every refused session |

Mutants (RUN, 16 of 16 killed in the sweep): block ignored; each of the three import guards removed; second-tap guard removed; button left enabled; lock never released (finish, new file); manager overwrite sent; overwrite not subtracted; busy sheet closed; export sheet left open; export guard falls through; widened button binding; new writer in a page; ungated signal emitter. The first slice's 8 mutants covered unbind, default `true`, unwired page, guards and the `!==` flag.

## 3. Functional tests
`tests/tst_RolePolicy.qml` matrix gains the `importExport` row; `functions/test/rolePolicy.test.js` RP-01..RP-17 pin it in Node. `tests/tst_AuthStore.qml` +3 cases (CI only): role grid (owner, admin, manager true; staff, empty, `auditor`, `Owner` false), a runtime role change, and `mayImportExport` against every access-block state.

## 4. Rules, E2E, regression
Rules, server, deploy: untouched (QML only). E2E: none (no server or data shape change). Regression after merging `main` (#225): scripts suite **1254/1254**, functions **2517/2517**, both RUN. After the rebase onto `bb5f292` (#228): scripts **1254/1254**, functions **2555/2555**, both RUN; 5 of 5 table mutants killed (staff allowed, manager dropped, row removed, wrong capability, literal flag). QML linter on changed lines: no findings after one `var` to `let` in the test (qmllint not available here). Not covered: the server still lets a staff token make the same writes and read the same documents (KNOWN-ISSUES 188), and the limits in 201.

## 5. On-device test plan (owner). Build of this branch, a dev tenant with a manager login and a staff login.
### Happy path
1. **Decisive.** Sign in as **staff**. Inventory header: no Import, no Export icon (Refresh still there). Orders header: no Import, no Export (Refresh and Filters still there). No gap where they were.
2. Sign in as **manager**: Inventory and Orders show Import and Export; Analysis and Staff show Export. Export products: the file opens with Cost Price and Supplier. Import a 2-row products file: both rows land.
3. Sign in as **owner** and **admin**: same as step 2.
### Negative
4. As manager, open **Import products**, pick a file, wait on the preview. On another device (owner) change this member's role to **staff**, and bring the first phone to the foreground (or wait for its re-check): the "Your role is now Staff" toast shows and the preview closes by itself. No new products (check Inventory count and Activity).
5. Same with the **Export orders** format sheet open: it closes by itself; no file, no share sheet.
6. As manager, tap **Import products** and leave the file picker open; change the role to staff; come back and pick a file: no preview, toast "Import is not available for your account". (If the role toast has not arrived yet the preview opens, then closes when it does.)
7. As manager, open the export format sheet, then suspend the member from the owner device: the sheet closes and the access screen is clear of it.
8. As **manager**, import a products file with one new row and one existing product set to **overwrite**: the new product appears, the existing one is unchanged, the toast says "1 existing product not changed (only owner or admin can change a product)". As owner the same file changes it.
9. Import an orders file with several **completed** orders on a slow connection: after tapping **Import** the button stays disabled until the summary toast; the orders appear once.

### Edge
10. As staff, rotate the phone and switch tabs Inventory/Orders/Profile and back: the icons never appear.
11. Sign out from manager and sign in as staff on the same phone: no Import/Export (the flag follows the new role, no stale buttons).
12. TalkBack as staff on the Inventory header: no "Import products" or "Export products" item is announced.
