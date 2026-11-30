import QtQuick
import QtQuick.Layouts
import QtTest

// Why StockRegisterRow insets its card INSIDE the delegate (Skill 195), run in a real ListView.
// Since Qt 6.7.1 a vertical ListView moves every delegate root to x = 0 when it lays rows out. The real row cannot
// load here (it uses Felgo's dp()/sp()), so both delegates below are stand-ins: `oldShape` is the page before the fix,
// `fixedShape` has the structure of StockRegisterRow (full width Item, card inset on both sides, tap area on the card).
// .github/scripts/__tests__/listDelegatePlacement.test.js pins that the real files keep that structure.
// NOT RUN IN THE AUTHORING SANDBOX (no Qt toolchain, standing instruction): CI's qmltestrunner (Qt 6.8) is the proof.
TestCase {
    id: tc
    name: "ListDelegatePlacement"
    visible: true
    when: windowShown
    width: 700; height: 600

    readonly property int inset: 16
    property int taps: 0

    ListModel { id: rows }

    Component {
        id: oldShape
        Rectangle {
            x: tc.inset
            width: list.width - tc.inset * 2
            height: 40
        }
    }

    Component {
        id: fixedShape
        Item {
            id: row
            property bool open: false
            width: list.width
            implicitHeight: card.implicitHeight
            Rectangle {
                id: card
                objectName: "card"
                anchors.fill: parent
                anchors.leftMargin: tc.inset
                anchors.rightMargin: tc.inset
                implicitHeight: column.implicitHeight + 24
                ColumnLayout {
                    id: column
                    anchors.fill: parent
                    anchors.margins: 12
                    Text { Layout.fillWidth: true; text: "row" }
                    Item { visible: row.open; Layout.fillWidth: true; Layout.preferredHeight: 50 }
                }
                MouseArea {
                    anchors.fill: parent
                    onClicked: { row.open = !row.open; tc.taps++ }
                }
            }
        }
    }

    ListView {
        id: list
        width: 360; height: 500
        spacing: 8
        model: rows
        header: Item { width: list.width; height: 100 }
    }

    ListView {
        id: strip
        y: 510
        width: 360; height: 80
        orientation: ListView.Horizontal
        model: 3
        delegate: Rectangle { y: 12; width: 40; height: 40 }
    }

    // The same two steps as the page's _applyState: clear, then append row by row.
    function load(count) {
        rows.clear()
        for (let i = 0; i < count; ++i) rows.append({ n: i })
        list.forceLayout()
        list.positionViewAtBeginning()
        wait(30)
    }

    function use(delegate, count) {
        list.delegate = delegate
        load(count)
    }

    // Every instantiated row has the same gap on both sides.
    function checkEqualGaps(label) {
        let seen = 0
        for (let i = 0; i < list.count; ++i) {
            const item = list.itemAtIndex(i)
            if (item === null) continue
            const card = findChild(item, "card")
            verify(card !== null, label + ": card of row " + i)
            const left = card.mapToItem(list, 0, 0).x
            compare(left, tc.inset, label + ": left gap of row " + i)
            compare(list.width - left - card.width, tc.inset, label + ": right gap of row " + i)
            ++seen
        }
        verify(list.count === 0 || seen > 0, label + ": at least one row was looked at")
    }

    // Rows follow each other with exactly the list spacing (the row's height is the card's height).
    function stacked() {
        for (let i = 1; i < list.count; ++i) {
            const a = list.itemAtIndex(i - 1), b = list.itemAtIndex(i)
            if (a === null || b === null) continue
            if (a.height <= 0 || Math.abs(b.y - (a.y + a.height + list.spacing)) > 0.5) return false
        }
        return true
    }

    function init() {
        list.delegate = null
        rows.clear()
        list.width = 360
        tc.taps = 0
    }

    // ── The bug ──────────────────────────────────────────────────────────
    function test_a_delegate_that_sets_its_own_x_is_moved_to_the_left_edge() {
        use(oldShape, 4)
        for (let i = 0; i < 4; ++i) {
            const item = list.itemAtIndex(i)
            compare(item.x, 0, "row " + i + ": the ListView overwrote x")
            compare(list.width - item.width, tc.inset * 2, "row " + i + ": the whole gap is on the right")
        }
    }

    function test_a_horizontal_list_overwrites_y_the_same_way() {
        strip.forceLayout()
        wait(30)
        for (let i = 0; i < 3; ++i) compare(strip.itemAtIndex(i).y, 0, "tile " + i)
    }

    // ── The fix ──────────────────────────────────────────────────────────
    function test_equal_gaps_after_load() {
        use(fixedShape, 6)
        checkEqualGaps("load")
        verify(stacked())
    }

    function test_equal_gaps_after_every_reload() {
        use(fixedShape, 3)
        for (const n of [8, 1, 0, 5, 40, 2]) {
            load(n)
            compare(list.count, n)
            checkEqualGaps("reload " + n)
        }
    }

    function test_equal_gaps_follow_a_width_change() {
        use(fixedShape, 5)
        for (const w of [640, 320, 360]) {
            list.width = w
            list.forceLayout()
            wait(30)
            checkEqualGaps("width " + w)
        }
    }

    function test_an_opened_row_grows_and_pushes_the_next_one_down() {
        use(fixedShape, 4)
        const first = list.itemAtIndex(0)
        const closed = first.height
        verify(closed > 0)
        first.open = true
        tryVerify(function() { return first.height >= closed + 50 && stacked() })
        checkEqualGaps("open")
        first.open = false
        tryVerify(function() { return first.height === closed && stacked() })
    }

    function test_the_side_gaps_are_not_tappable_and_the_card_is() {
        use(fixedShape, 3)
        const item = list.itemAtIndex(0)
        mouseClick(item, tc.inset / 2, item.height / 2)
        mouseClick(item, item.width - tc.inset / 2, item.height / 2)
        compare(tc.taps, 0, "a tap beside the card does nothing")
        mouseClick(item, item.width / 2, item.height / 2)
        compare(tc.taps, 1)
    }

    function test_rows_created_by_scrolling_are_inset_too() {
        use(fixedShape, 120)
        list.positionViewAtEnd()
        wait(30)
        verify(list.itemAtIndex(119) !== null)
        checkEqualGaps("end")
        list.positionViewAtBeginning()
        wait(30)
        checkEqualGaps("back at the start")
    }

    // ── Monkey: seeded, so a failure can be replayed ─────────────────────
    function test_monkey_gaps_stay_equal() {
        use(fixedShape, 10)
        let seed = 20261130
        function rnd(n) { seed = (seed * 48271) % 2147483647; return seed % n }
        for (let step = 0; step < 120; ++step) {
            const what = rnd(4)
            if (what === 0) load(rnd(30))
            else if (what === 1) list.width = 280 + rnd(380)
            else if (what === 2 && list.count > 0) list.positionViewAtIndex(rnd(list.count), ListView.Contain)
            else if (list.count > 0) {
                const item = list.itemAtIndex(rnd(list.count))
                if (item !== null) item.open = !item.open
            }
            list.forceLayout()
            wait(5)
            checkEqualGaps("step " + step)
        }
    }
}
