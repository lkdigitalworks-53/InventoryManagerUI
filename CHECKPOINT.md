# CHECKPOINT: 2026-12-02 PR #232 review sweep (RA1b + stacked RA1b-2) - resume here

**Branch:** `feat/2026-12-01-ra1b-staff-profile-link` (PR #232, base `main`; it already contains the merged RA1b-2 PR #234). Fixes are added to this same PR, as asked.
**Ask:** full-sweep deep code review of #232 with requesting-code-review, qt-qml-review and ponytail-audit; fixes in the same PR; no parallel agents; nothing skipped; robustness first; one chat turn; show done / next at the end. Commit email allibaas1998@gmail.com. No app build or run. QML tests run in CI only (no Qt in the sandbox). The PAT is not discussed (owner rotates it).
**Previous checkpoint:** `docs/superpowers/specs/2026-12-02-pr232-sweep-prev-CHECKPOINT.md`.

## Steps
- [x] 1. Checked out the PR (28 files, +2194/-48), read helper, store, AuthService, three sheets, Main wiring, gateway write path (`applyMutation` replaces the doc whole under a before-check, so unlink really removes `appUid`).
- [x] 2. qt-qml-review phase 1: linter on the 9 changed QML files, 27 rows, all style (ORD-1, BND-1 `property var`, STY-1 in tests) matching the repo's existing patterns; qmllint not installed (no Qt in the sandbox, owner rule), CI runs it. Phase 2 inline (761 changed lines, under the 1,500 agent threshold), sections A1-A7.
- [x] 3. ponytail audit + requesting-code-review pass on the touched code. Findings below.
- [x] 4. Fixes (all in this PR):
  - F1 role box showed a role the member did not have after a cancelled confirm or a refused change: it now rebinds to the real role on every pick (`MemberManagementDialog`).
  - F2 removing a member left its staff profile "taken" forever (picker hides it, no row to unlink) and a later profile delete ran `cleanupStaffAuthDocs` on the old uid: `AuthService.removeMember` now frees the profile (KNOWN-ISSUES 212).
  - F3 Android Back with the link sheet open closed the Team members sheet under it and left the link sheet open; a workspace change did the same. Added `consumeBack()` + `handleBack()` and close-with-parent (KNOWN-ISSUES 214).
  - F4 confirm text cut the profile name out of the picker label by splitting on the separator: picker rows now carry `name`.
  - F5 misplaced comment above `roleIndex`.
- [x] 5. Tests: `functions/test/staffLinkSweep.test.js` 13 cases (RM-01..06, CH-01..02, WIRE-21..25); pins WIRE-15, SL-02, SL-03 and the QML twin updated. 7/7 hand mutants killed. functions suite 2669/2669 RUN, CI scripts suite 1254/1254 RUN. QML twin `tests/tst_StaffLinkPolicy.qml` +1 assert, CI only.
- [x] 6. Docs: plan, test plan (+index), KNOWN-ISSUES 212-215, Skill 201 (+index), README, AGENTS, this checkpoint.
- [ ] 7. Owner: CI result, device steps in `docs/superpowers/test-plans/2026-12-02-ra1b-sweep-test-plan.md`.

## Not fixed on purpose (see KNOWN-ISSUES)
- 208 server does not gate staff-doc updates by role (RA2). 206/210 invite-then-link and change-profile are not atomic (server op, RA2/RA3). 213 a stale link whose login was removed from another device, or while the staff list was not fully loaded, has no row to unlink it. 209 a member whose roster state is unknown takes confirm-then-refuse. 215 the nested confirm dialogs inside Team members are not in the Back list, and removing a member asks twice (existing).
