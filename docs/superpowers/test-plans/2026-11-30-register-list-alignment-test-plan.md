# Test plan: stock register rows hugged the left edge after the register loaded

Branch `fix/2026-11-30-register-list-left-aligned`. Standard format (Skill 49). Bug fix, no design doc.
Honesty note: the cause is established from the Qt source and the QML text, NOT reproduced on a device (no build or run in this session, no Qt in the sandbox). Node tests RUN here against the real QML text. Painting, scroll and TalkBack: CI cannot see them either; device step 1 is the decisive check. If step 1 still shows left-aligned rows, the cause is not this one: stop and report, do not stack another guess.

## 0. Root cause (systematic-debugging, phase 1 to 3)
- Symptom: after **Load register**, the product cards sit at the left edge, with a double gap on the right. The header (chips, buttons, texts) is fine.
- Evidence: `qtdeclarative` 6.8, `src/quick/items/qquicklistview.cpp`: `FxListItemSG::setPosition(pos, immediate, resetInactiveAxis = true)` moves a delegate with `pointForPosition`, which returns `QPointF(0, pos)` for a vertical list. Only the footer path passes `false`. So a ListView resets a delegate's `x` to 0 every time it lays that delegate out.
- The page set `x: dp(Constants.space4)` and `width: list.width - 2 * dp(Constants.space4)` on the delegate (`StockRegisterPage.qml`): the width stayed, the `x` was overwritten with 0. Rows are created when `_applyState` rebuilds `regModel`, which is exactly "after loading".
- Pattern check: it is the only vertical ListView delegate in `qml/` that set `x` or anchors (guard test LDP-01 proves it over the whole tree). The picker sheet's list lets its row fill the width.
- Not verified: the Qt version bundled by the project's Felgo build (I read 6.8). The behaviour is old, but the exact version is unchecked.

## 1. Unit tests
| File | Cases | Run? | Covers |
|---|---|---|---|
| `.github/scripts/__tests__/listDelegatePlacement.test.js` (new) | 15 | RUN | LDP-01 whole-tree scan: no ListView delegate (inline block or its component root) sets `x` or `anchors`; LDP-02 the scanner itself (bad `x`, bad `anchors.`, bad `anchors { }`, good delegate, comments and strings, component root, two lists, Repeater ignored); LDP-03 page delegate is exactly `list.width` with no inset, row root is an `Item`, card fills it with the same left and right inset, content inside the card; LDP-04 roles, tap and accessibility wiring kept, tap area is the card; 10 hand mutants + the old page text through the tree scan |

## 2. Functional tests
None new: no logic changed. `stockRegisterPageWiring.test.js` (35 cases incl. the 400-tap monkey) and `stockRegisterPage.test.js` run unchanged and green (SRW-03 still pins the page delegate and the nine row roles).

## 3. Rules and regression
Rules, server, deploy: untouched. Regression: scripts suite, functions suite (includes `qmlTreeResolution.guard`, the picker and accessibility audits that read QML text).

## 4. E2E
None. The page cannot load under `qmltestrunner` (Felgo) and the fix changes no data.

## 5. Evidence (RUN in the sandbox, Node 22)
- Scripts suite: 1214 before, **1229/1229** after (+15). Functions suite **2486/2486** before and after. New test file 15/15.
- Mutants: 10 hand mutants over page and row text plus the old page text through the tree scan, each killed. The scanner's first version missed the `anchors { }` group form (its own nesting strip blanked it); LDP-02 caught it and it is fixed.
- CI on PR #227 @ `ba89cc3`, RUN and green: QML 3422/3422, Functions 2486/2486, Rules 129/129, E2E 124/124 (total 6161/6161). The QML twins do not load the register page (Felgo), so CI proves no regression, not the alignment.
- `qt-qml-review` linter and agents: not run (needs the skill's tooling; the diff is one component restructure).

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
### Monkey
14. Two minutes: fast scrolling a long register, chip taps, load, cancel, expand and collapse rows, show-all toggles, Back key, rotate: no card ever drifts left, no crash.
### Accessibility
15. TalkBack: focus box of a product is the visible card (not the full-width strip); double-tap opens it.
### Affected areas (regression)
16. Profile list, other Profile rows, the Back key on the register page, sign-out while the register is open (page closes), the New Order product picker list (rows still full width).
