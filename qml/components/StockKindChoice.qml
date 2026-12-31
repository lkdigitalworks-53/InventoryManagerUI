import QtQuick
import QtQuick.Controls as QQC
import QtQuick.Layouts

import "../helper"

// P1 F4b: is a new product's starting stock already owned ("opening") or just bought ("receipt")? The two go to different
// columns of the stock register. Controlled component: the parent owns `value` ("" = nothing picked) and sets it in onPicked.
ColumnLayout {
    id: root

    property string value: ""
    property string title: ""
    signal picked(string kind)

    spacing: dp(4)

    Text {
        Layout.fillWidth: true
        text: root.title
        wrapMode: Text.WordWrap
        color: Constants.textSecondary
        font.pixelSize: sp(Constants.fsSmall)
        font.bold: true
    }

    Repeater {
        model: [
            { kind: "opening", label: qsTr("Stock I already had"), detail: qsTr("Stock you have right now that you already owned") },
            { kind: "receipt", label: qsTr("Just bought"), detail: qsTr("New goods you bought and received") }
        ]
        delegate: QQC.AbstractButton {
            id: option
            required property var modelData
            readonly property bool isOn: root.value === modelData.kind

            Layout.fillWidth: true
            padding: dp(Constants.space2)
            implicitHeight: Math.max(dp(48), optionText.implicitHeight + 2 * padding)
            Accessible.role: Accessible.RadioButton
            Accessible.name: modelData.label + ". " + modelData.detail
            Accessible.checked: isOn
            Accessible.onPressAction: root.picked(modelData.kind)
            onClicked: root.picked(modelData.kind)

            background: Rectangle {
                radius: dp(Constants.radius)
                color: Constants.cardBg
                border.color: option.isOn ? Constants.brand1 : Constants.borderColor
                border.width: option.isOn ? 2 : 1
            }
            // Selection is a filled dot AND a thicker border: never colour alone.
            contentItem: RowLayout {
                spacing: dp(Constants.space2)
                Rectangle {
                    Layout.preferredWidth: dp(18)
                    Layout.preferredHeight: dp(18)
                    radius: dp(9)
                    color: "transparent"
                    border.color: option.isOn ? Constants.brand1 : Constants.textSecondary
                    border.width: 2
                    Rectangle {
                        anchors.centerIn: parent
                        width: dp(8); height: dp(8); radius: dp(4)
                        visible: option.isOn
                        color: Constants.brand1
                    }
                }
                ColumnLayout {
                    id: optionText
                    Layout.fillWidth: true
                    spacing: 0
                    Text {
                        Accessible.ignored: true
                        Layout.fillWidth: true
                        text: option.modelData.label
                        wrapMode: Text.WordWrap
                        color: Constants.textPrimary
                        font.pixelSize: sp(Constants.fsBody)
                        font.bold: true
                    }
                    Text {
                        Accessible.ignored: true
                        Layout.fillWidth: true
                        text: option.modelData.detail
                        wrapMode: Text.WordWrap
                        color: Constants.textSecondary
                        font.pixelSize: sp(Constants.fsCaption)
                    }
                }
            }
        }
    }
}
