# Test plan: stock register rows hugged the left edge after the register loaded

Branch `fix/2026-11-30-register-list-left-aligned`. Standard format (Skill 49). Bug fix, no design doc.
Honesty note: the cause is established from the Qt source and the QML text, and the `ListView` behaviour runs in CI's Qt 6.8 on stand-in rows; the real page is NOT reproduced or seen fixed on a device (no build or run in the session, no Qt in the sandbox). Node tests RUN here against the real QML text. Painting of the real page, scroll and TalkBack: CI cannot see them; device step 1 is the decisive check. If step 1 still shows left-aligned rows, the cause is not this one: stop and report, do not stack another guess.

## 0. Root cause (systematic-debugging, phase 1 to 3)
- Symptom: after **Load register**, the product cards sit at the left edge, with a double gap on the right. The header (chips, buttons, texts) is fine.
- Evidence: `qtdeclarative` v6.8.3, `src/quick/items/qquicklistview.cpp`: `FxListItemSG::setPosition(pos, immediate, resetInactiveAxis = true)` moves a delegate with `pointForPosition`, which returns `QPointF(0, pos)` for a vertical list. The header and footer paths pass `false` (except the pull-back header's fixup); delegates take the default. So a ListView resets a delegate's `x` to 0 every time it lays that delegate out.
- Since which version: the parameter is absent at tags v5.15.2, v6.4.2, v6.5.3, v6.6.0, v6.6.3 and v6.7.0 (the delegate's `x` is kept) and present at v6.7.1, v6.7.2, v6.7.3, v6.8.0 and v6.8.3.
- The page set `x: dp(Constants.space4)` and `width: list.width - 2 * dp(Constants.space4)` on the delegate (`StockRegisterPage.qml`): the width stayed, the `x` was overwritten with 0. Rows are created when `_applyState` rebuilds `regModel`, which is exactly "after loading".
- Pattern check: it is the only `ListView` / `GridView` delegate in `qml/` that set `x`, `y` or anchors (guard test LDP-01 over the whole tree). The picker sheet's list lets its row fill the width.
- Project Qt: the repo's own notes record Felgo with Qt 6.8.3 (`plans/2026-06-11-native-device-io.md`, SKILLS.md "results.xml Taher supplied"), which has the reset; CI runs 6.8.*. Not verified: the Qt inside the build that is on the phone today.

## 1. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `.github/scripts/__tests__/listDelegatePlacement.test.js` (new) | 20 | RUN | LDP-01 whole-tree scan: no `ListView` / `GridView` delegate (inline, qualified, `Component`, by id, component root chain) sets `x`, `y` or `anchors`; LDP-02 15 bad shapes; LDP-05 9 good shapes (comments, strings, JS bodies, header `Repeater`, `section.delegate`); LDP-06 inherited component root and cycle guard; LDP-07 monkey, 400 random delegate bodies; LDP-03 page delegate is exactly `list.width`, row root is an `Item`, card inset the same on both sides, content inside it, data-bound texts are plain text; LDP-04 roles, tap and accessibility wiring kept; 12 hand mutants + the old page text through the tree scan |

## 2. Functional tests
`tests/tst_ListDelegatePlacement.qml` (new, 9 cases, CI only): a real `ListView` with stand-in rows. Negative: the old shape ends at x = 0 with the double gap on the right; a horizontal list overwrites `y`. Fixed shape: equal gaps after load, after repeated clear-and-append reloads (including 0 and 40 rows), after width changes (rotation); an opened row grows and pushes the next down; taps beside the card do nothing; rows created by scrolling 120 rows are inset; seeded monkey of 120 steps. Stand-ins, not the real row (Felgo).
Also: `stockRegisterPageWiring.test.js` (35 cases incl. the 400-tap monkey) and `stockRegisterPage.test.js` run unchanged and green (SRW-03 still pins the page delegate and the nine row roles).

## 3. Rules and regression
Rules, server, deploy: untouched. Regression: scripts suite, functions suite (includes `qmlTreeResolution.guard`, the picker and accessibility audits that read QML text).

## 4. E2E
None. The page cannot load under `qmltestrunner` (Felgo) and the fix changes no data.

## 5. Evidence (RUN in the sandbox, Node 22)
- Scripts suite: 1214 before the PR, 1229 after the first commit, **1234/1234** after the review sweep. Functions suite **2486/2486**.
- Mutants: 12 hand mutants over page and row text plus the old page text through the tree scan, each killed; 13 mutants of the scanner's own rules, all killed (the block-comment one survived first; a multi-line comment sample was added). The first version of the scanner passed 7 bad shapes and flagged a `Repeater` in a list header.
- CI on PR #227 @ `ba89cc3`, RUN and green: QML 3422/3422, Functions 2486/2486, Rules 129/129, E2E 124/124 (total 6161/6161). 
- CI after the review sweep @ `a4a8394`, RUN and green: QML 3433/3433, Functions 2486/2486, Rules 129/129, E2E 124/124 (total 6172/6172). Job log: Qt 6.8.3, all 9 `ListDelegatePlacement` cases PASS (bug reproduced, fixed structure holds, on stand-in rows).
- `qt-qml-review` (sweep): linter on the changed lines, 13 findings, all style on lines that only moved (ordering, `var`, `id: root`); none changed. Deep analysis inline. qmllint not available.

## 6. On-device test plan (owner). Build of this branch, owner login, a dev tenant with at least 3 products with stock movements and 1 without. Profile, **Stock register**.
### Happy path
1. **Decisive.** Tap **Load register** (This month). Every product card has the SAME gap at left and right, and its left edge lines up with the left edge of the **Load register** button above. Nothing touches the screen edge.
2. Tap a product: it opens, the card grows, the gap stays equal; tap again: it closes.
3. Tap another chip with a remembered answer (load two periods first): the cards appear with equal gaps, no jump.
4. Flip **Show all products** on and off: the list rebuilds, gaps stay equal.
### Negative
5. Tap the empty gap beside a card: nothing opens. Tap the card: it opens.
6. Offline, tap **Load register**: the error card shows (full width like before), no stale cards behind it.
7. A period with no rows: the explanation text shows, no empty card frames.
### Edge and multiple scenarios
8. Rotate to landscape and back with rows on screen: gaps stay equal after each rotation.
9. Largest system font: card text grows, the gaps do not change, nothing is cut at the right.
10. Dark theme and light theme: card border and gaps look the same in both.
11. A narrow phone (360 dp or smaller): the four figures per card still shrink to fit, gaps equal.
12. Custom range with 2 valid dates, load: aligned. Edit a date (answer clears), load again: aligned.
13. Product with a warning (card has the amber border): same gaps as the others.
13a. Rename a dev product to `<b>Rice</b> <1 kg>`, load: the card shows the name exactly as typed (no bold, nothing missing). Rename it back.
13b. Largest system font, narrow phone, open a product with large quantities: the kind name and the In / Out figures stay inside the card and do not overlap. (Not changed by this branch; report if they do.)
13c. With many rows on screen, tap **Reload register**: note whether the period chips move out of view while it loads and come back afterwards. (Qt grows a list header upwards; seen in the source, not changed here.)
### Monkey
14. Two minutes: fast scrolling a long register, chip taps, load, cancel, expand and collapse rows, show-all toggles, Back key, rotate: no card ever drifts left, no crash.
### Accessibility
15. TalkBack: focus box of a product is the visible card (not the full-width strip); double-tap opens it.
### Affected areas (regression)
16. Profile list, other Profile rows, the Back key on the register page, sign-out while the register is open (page closes), the New Order product picker list (rows still full width).
