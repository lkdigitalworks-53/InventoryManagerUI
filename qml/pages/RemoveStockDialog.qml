import QtQuick
import QtQuick.Controls as QQC
import QtQuick.Layouts

import "../components"
import "../helper"
import "../helper/RestockFlow.js" as RestockFlow
import "../helper/RemoveStockPlan.js" as RemoveStockPlan
import "../model"

// "Remove stock" bottom sheet (P1 S2e-2c): goods lost, stolen, destroyed, written off, given away or sampled.
// openFor(productId). Nothing is preselected: a wrong kind is a wrong tax record.
BottomSheet {
    id: dlg

    sheetTitle: qsTr("Remove stock")
    holdsRefresh: true   // edit form: the background list refresh waits while it is open
    primaryAction: qsTr("Remove")
    secondaryAction: qsTr("Cancel")
    primaryPalette: ({ start: Constants.danger, end: Constants.danger })
    busyMessage: qsTr("Removing stock — this can take a few seconds")

    property string productId: ""
    property string productName: ""
    property int currentStock: 0

    // Row 0 of the picker is "choose", so the kinds sit at index - 1.
    readonly property var _kind: kindCombo.currentIndex > 0 ? RemoveStockPlan.KINDS[kindCombo.currentIndex - 1] : null

    function openFor(pid) {
        var p = InventoryStore.getById(pid)
        if (!p) return
        productId = p.productId
        productName = p.name
        currentStock = p.stock
        kindCombo.currentIndex = 0
        // A SpinBox keeps abandoned typed text until its value changes (PR #191 sweep): move it, then set 1.
        qtyField.from = 0
        qtyField.value = 0
        qtyField.from = 1
        qtyField.value = 1
        reasonField.text = ""
        busy = false   // opens only from a closed sheet: a busy left by an answer that never came (sign-out) is stale
        dlg.open()
    }

    onPrimaryClicked: dlg._confirm()

    // A named function so functions/test/removeStockDialogConfirm.test.js runs this exact body. Same three rules as
    // RestockDialog._confirm: read everything once at the tap, show any exception, never leave the sheet stuck busy.
    // Role, connection and sync holds are InventoryStore.removeStock's job; its message is shown as it is.
    function _confirm() {
        if (busy) return
        var settled = false
        try {
            var pid = productId
            var info = dlg._kind
            if (!info) { Toast.show(RemoveStockPlan.refusalText("bad-kind")); return }
            var typed = RestockFlow.qtyFromField(qtyField)
            if (!typed.ok) { Toast.show(typed.message); return }
            var qty = typed.qty
            if (qtyField.value !== qty) qtyField.value = qty
            busy = true
            InventoryStore.removeStock(pid, info.kind, qty, reasonField.text.trim(), function(ok, queued, refusal) {
                settled = true
                busy = false
                if (!ok) { Toast.show(refusal || qsTr("Could not remove stock. Try again")); return }
                Toast.show(queued ? qsTr("Sent. Stock updates when the server confirms")
                                  : qsTr("Removed %1 units: %2").arg(qty).arg(info.label))
                dlg.close()
            })
        } catch (e) {
            console.warn("[RemoveStockDialog] confirm failed:", e)
            if (!settled) {
                busy = false
                Toast.show(qsTr("Something went wrong. Check the stock before trying again"))
            }
        }
    }

    ColumnLayout {
        Layout.fillWidth: true
        spacing: dp(Constants.space3)

        Text {
            Layout.fillWidth: true
            text: dlg.productName + " · " + qsTr("%1 in stock").arg(dlg.currentStock)
            wrapMode: Text.WordWrap
            color: Constants.textPrimary
            font.pixelSize: sp(Constants.fsBodyLg)
            font.bold: true
        }

        Text {
            text: qsTr("What happened?")
            color: Constants.textSecondary
            font.pixelSize: sp(Constants.fsSmall)
            font.bold: true
        }
        AppComboBox {
            id: kindCombo
            Layout.fillWidth: true
            model: [qsTr("Choose what happened")].concat(RemoveStockPlan.KINDS.map(function(k) { return k.label }))
        }
        Text {
            Layout.fillWidth: true
            visible: dlg._kind !== null
            text: dlg._kind ? dlg._kind.help : ""
            wrapMode: Text.WordWrap
            color: Constants.textSecondary
            font.pixelSize: sp(Constants.fsSmall)
        }

        Text {
            text: qsTr("Quantity to remove")
            color: Constants.textSecondary
            font.pixelSize: sp(Constants.fsSmall)
            font.bold: true
        }
        QQC.SpinBox {
            id: qtyField
            Layout.fillWidth: true
            Layout.preferredHeight: dp(48)
            from: 1; to: Math.max(1, dlg.currentStock); value: 1
            editable: true
            font.pixelSize: sp(Constants.fsBodyLg)
            // a SpinBox has no `color`; its typed text reads `palette.text` over a fixed light fill (KI 142)
            palette.text: qtyField.enabled ? Constants.textPrimary : Constants.textMuted
            background: Rectangle {
                radius: dp(14)
                color: Constants.cardBg
                border.color: Constants.borderColor
                border.width: 1
            }
        }
        Text {
            readonly property var _typed: RestockFlow.qtyFromField(qtyField)
            Layout.fillWidth: true
            text: _typed.ok ? qsTr("After this, stock will be %1 units.").arg(dlg.currentStock - _typed.qty) : _typed.message
            wrapMode: Text.WordWrap
            color: Constants.textSecondary
            font.pixelSize: sp(Constants.fsSmall)
        }

        Text {
            text: dlg._kind && dlg._kind.kind === "free_sample" ? qsTr("Note (optional)") : qsTr("Reason (required)")
            color: Constants.textSecondary
            font.pixelSize: sp(Constants.fsSmall)
            font.bold: true
        }
        AuthTextField {
            id: reasonField
            Layout.fillWidth: true
            placeholderText: qsTr("e.g. torn while unpacking")
            maximumLength: RestockFlow.MAX_REASON
        }
    }
}
