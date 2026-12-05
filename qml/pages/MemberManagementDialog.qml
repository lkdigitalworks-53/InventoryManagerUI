import QtQuick
import QtQuick.Controls as QQC
import QtQuick.Layouts

import "../components"
import "../helper"
import "../helper/MemberPolicy.js" as MemberPolicy
import "../helper/StaffLinkPolicy.js" as StaffLinkPolicy

// Member management — bottom sheet. Public contract preserved:
//   signals: roleUpdateRequested, statusUpdateRequested,
//            removeMemberRequested, refreshRequested, linkActionRequested + unlinkRequested (RA1b, RA1b-2)
//   properties: members, busy, errorMessage, searchText, filterRole,
//            roster / rosterComplete / profiles / canLink (RA1b: staff logins with no staff profile)
BottomSheet {
    id: root

    sheetTitle: "Team members"
    primaryAction: ""
    secondaryAction: "Close"

    signal roleUpdateRequested(string uid, string role)
    signal statusUpdateRequested(string uid, string status)
    signal removeMemberRequested(string uid)
    signal refreshRequested()
    signal linkActionRequested(string mode, string uid, string staffId)
    signal unlinkRequested(string uid)

    property var members: []
    property bool busy: false
    property string errorMessage: ""
    property string searchText: ""
    property string filterRole: "all"
    // The signed-in user's role: decides which rows may be changed (MemberPolicy.canManageMember).
    property string actorRole: ""

    // RA1b: the staff roster, whether it has fully loaded, the profiles still free to link ({ staffId, label } rows) and whether
    // the actor may link (owner/admin). A staff login is listed as unlinked only once the whole roster has loaded (StaffLinkPolicy.linkState).
    property var roster: []
    property bool rosterComplete: false
    property var profiles: []
    property bool canLink: false
    readonly property var linkRows: StaffLinkPolicy.linkRows(members, roster, rosterComplete)

    property string confirmAction: ""
    property string confirmUid: ""
    property string confirmRole: ""
    property string confirmStatus: ""
    property string confirmMessage: ""

    function _matchesFilter(m) {
        var q = (searchText || "").toLowerCase()
        var text = ((m.displayName || "") + " " + (m.email || "") + " " + (m.uid || "")).toLowerCase()
        var roleOk = filterRole === "all" || (m.role || "staff") === filterRole
        var queryOk = q.length === 0 || text.indexOf(q) >= 0
        return roleOk && queryOk
    }

    function _openConfirm(action, uid, role, status) {
        confirmAction = action
        confirmUid = uid || ""
        confirmRole = role || ""
        confirmStatus = status || ""

        if (action === "remove") {
            // Destructive — use the shared bottom-sheet ConfirmDialog so the
            // user sees the standard delete UX (red CTA, slide-up sheet).
            removeMemberConfirm.ask({
                title: qsTr("Remove member?"),
                message: qsTr("“%1” will lose access to this workspace. This cannot be undone.").arg(confirmUid),
                confirmLabel: qsTr("Remove"),
                onConfirm: function() { root.removeMemberRequested(confirmUid) }
            })
            return
        }

        if (action === "role")
            confirmMessage = "Set role for " + confirmUid + " to '" + confirmRole + "'?"
        else if (action === "status")
            confirmMessage = "Change status for " + confirmUid + " to '" + confirmStatus + "'?"
        confirmDlg.open()
    }

    ConfirmDialog { id: removeMemberConfirm }

    // Back (Main.qml _handleBack lists this sheet, not the link sheet on top of it): the link sheet answers first, so Back closes it
    // and not the Team members sheet under it.
    function consumeBack() { return linkSheet.handleBack() }

    // The link sheet is its own popup, so closing this one (a workspace change, Back with nothing above) does not close it.
    // Left open it would still offer a link for the old member list.
    onClosed: { if (linkSheet.opened) linkSheet.close() }

    LinkProfileSheet {
        id: linkSheet
        profiles: root.profiles
        onPickConfirmed: function(mode, uid, staffId) { root.linkActionRequested(mode, uid, staffId) }
        onUnlinkConfirmed: function(uid) { root.unlinkRequested(uid) }
    }

    ColumnLayout {
        Layout.fillWidth: true
        spacing: dp(Constants.space3)

        // Search + role filter row
        RowLayout {
            Layout.fillWidth: true
            spacing: dp(Constants.space2)

            SearchField {
                Layout.fillWidth: true
                placeholder: "Search by name, email, or UID"
                onTextChanged: root.searchText = text
            }
            AppComboBox {
                Layout.preferredWidth: dp(120)
                model: ["all", "owner", "admin", "manager", "staff"]
                currentIndex: 0
                font.pixelSize: sp(Constants.fsBody)
                onCurrentTextChanged: root.filterRole = currentText
            }
        }

        RowLayout {
            Layout.fillWidth: true
            spacing: dp(Constants.space2)

            Text {
                text: "Workspace membership and roles"
                color: Constants.textSecondary
                font.pixelSize: sp(Constants.fsCaption)
                Layout.fillWidth: true
            }
            GhostButton {
                text: root.busy ? "Loading…" : "Refresh"
                implicitHeight: dp(36)
                Layout.preferredWidth: dp(110)
                enabled: !root.busy
                onClicked: root.refreshRequested()
            }
        }

        Text {
            visible: root.errorMessage.length > 0
            text: root.errorMessage
            color: Constants.danger
            font.pixelSize: sp(Constants.fsSmall)
            Layout.fillWidth: true
            wrapMode: Text.Wrap
        }

        // RA1b / RA1b-2: which staff profile each staff login belongs to. A staff login with no profile owns no orders, so this sits
        // above the list; a linked login can be moved or unlinked here.
        ColumnLayout {
            objectName: "staffLinksBlock"
            visible: root.canLink && root.linkRows.length > 0
            Layout.fillWidth: true
            spacing: dp(Constants.space2)

            Text {
                text: qsTr("Staff profile links")
                color: Constants.textPrimary
                font.pixelSize: sp(Constants.fsBody)
                font.bold: true
                Layout.fillWidth: true
                wrapMode: Text.Wrap
            }
            Text {
                text: qsTr("A staff login sees only the orders of the profile it is linked to.")
                color: Constants.textSecondary
                font.pixelSize: sp(Constants.fsSmall)
                Layout.fillWidth: true
                wrapMode: Text.Wrap
            }
            Repeater {
                model: root.linkRows
                delegate: RowLayout {
                    Layout.fillWidth: true
                    spacing: dp(Constants.space2)
                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: dp(2)
                        Text {
                            text: modelData.name
                            color: Constants.textPrimary
                            font.pixelSize: sp(Constants.fsBody)
                            elide: Text.ElideRight
                            Layout.fillWidth: true
                        }
                        Text {
                            objectName: "linkRowStatus"
                            text: modelData.state === "linked" ? qsTr("Linked to %1  ·  %2").arg(modelData.profileName).arg(modelData.staffId)
                                : modelData.state === "unlinked" ? qsTr("Not linked: cannot see orders")
                                : qsTr("Checking the staff list…")
                            color: modelData.state === "unlinked" ? Constants.danger : Constants.textSecondary
                            font.pixelSize: sp(Constants.fsSmall)
                            elide: Text.ElideRight
                            Layout.fillWidth: true
                        }
                    }
                    GhostButton {
                        objectName: "linkProfileButton"
                        visible: modelData.state !== "unknown"
                        text: modelData.state === "linked" ? qsTr("Change") : qsTr("Link to profile")
                        Accessible.name: modelData.state === "linked" ? qsTr("Change or unlink the staff profile of %1").arg(modelData.name)
                                                                     : qsTr("Link %1 to a staff profile").arg(modelData.name)
                        implicitHeight: dp(48)
                        Layout.preferredWidth: dp(150)
                        enabled: !root.busy
                        onClicked: linkSheet.openFor(modelData.state === "linked" ? "change" : "link", modelData.uid, modelData.name,
                                                     modelData.staffId, modelData.profileName)
                    }
                }
            }
        }

        // Member cards
        ColumnLayout {
            Layout.fillWidth: true
            spacing: dp(Constants.space2)

            Repeater {
                model: root.members
                delegate: ListCard {
                    id: card
                    // Rows the actor may not change show their role read-only and no Suspend/Remove (D-1 b).
                    readonly property bool manageable: MemberPolicy.canManageMember(root.actorRole, modelData.role || "")
                    // The role box's real position (RA1b-2): the box is put back here after every pick, see its onActivated.
                    readonly property int roleIndex: {
                        const r = modelData.role || "staff"
                        if (r === "owner") return 0
                        if (r === "admin") return 1
                        if (r === "manager") return 2
                        return 3
                    }
                    // Who the Suspend/Activate/Remove buttons speak for (KNOWN-ISSUES 124).
                    readonly property string memberLabel: modelData.displayName || modelData.email || qsTr("member")
                    Layout.fillWidth: true
                    visible: root._matchesFilter(modelData)
                    title: modelData.displayName || "(No name)"
                    subtitle: (modelData.email || "") + (modelData.uid ? "  ·  UID: " + modelData.uid : "")
                    implicitHeight: dp(96)

                    leading: AvatarBadge {
                        size: "lg"
                        label: ((modelData.displayName || modelData.email || "?").charAt(0) || "?").toUpperCase()
                        palette: index % 4 === 0 ? Constants.grad1
                               : index % 4 === 1 ? Constants.grad2
                               : index % 4 === 2 ? Constants.grad3
                               :                   Constants.grad4
                    }

                    RowLayout {
                        spacing: dp(Constants.space2)
                        Layout.alignment: Qt.AlignVCenter | Qt.AlignRight

                        AppComboBox {
                            id: roleBox
                            Layout.preferredWidth: dp(96)
                            Layout.preferredHeight: dp(32)
                            model: ["owner", "admin", "manager", "staff"]
                            enabled: !root.busy && card.manageable
                            font.pixelSize: sp(Constants.fsCaption)
                            currentIndex: card.roleIndex
                            // RA1b-2 (Q-RB-2): becoming staff needs a profile, so a member with none gets the pick sheet instead of
                            // the plain confirm; the role changes only after the pick is confirmed.
                            // The box ALWAYS goes back to the real role, whichever way the pick went: the role is written (and the
                            // member list re-read, which moves the box) only after a confirm, so a cancelled confirm or a refused
                            // change (profile missing, list still loading, no right) would otherwise leave the box showing a role
                            // the member does not have. The confirm text carries the requested role itself (confirmRole).
                            onActivated: {
                                const wanted = currentText
                                if (wanted === "staff" && StaffLinkPolicy.linkState({ role: "staff", uid: modelData.uid }, root.roster, root.rosterComplete) === "unlinked")
                                    linkSheet.openFor("role", modelData.uid || "", card.memberLabel, "", "")
                                else
                                    root._openConfirm("role", modelData.uid || "", wanted, "")
                                currentIndex = Qt.binding(function() { return card.roleIndex })
                            }
                        }

                        // Compact icon-only Suspend/Activate (eye toggle) so the
                        // row fits inside a phone-width card without clipping.
                        QQC.AbstractButton {
                            visible: card.manageable
                            Layout.preferredWidth: dp(32)
                            Layout.preferredHeight: dp(32)
                            Accessible.role: Accessible.Button
                            Accessible.name: modelData.status === "suspended" ? qsTr("Activate %1").arg(card.memberLabel) : qsTr("Suspend %1").arg(card.memberLabel)
                            enabled: !root.busy
                            background: Rectangle {
                                radius: dp(Constants.radiusPill)
                                color: Constants.subtleBg
                                border.color: Constants.borderColor
                                border.width: 1
                            }
                            contentItem: Item {
                                Icon {
                                    anchors.centerIn: parent
                                    name: (modelData.status === "suspended") ? "check" : "pause-status"
                                    color: Constants.textSecondary
                                    size: sp(14)
                                }
                            }
                            QQC.ToolTip.visible: hovered
                            QQC.ToolTip.text: (modelData.status === "suspended") ? "Activate" : "Suspend"
                            onClicked: root._openConfirm("status", modelData.uid || "", "", modelData.status === "suspended" ? "active" : "suspended")
                        }

                        QQC.AbstractButton {
                            visible: card.manageable
                            Layout.preferredWidth: dp(32)
                            Layout.preferredHeight: dp(32)
                            Accessible.role: Accessible.Button
                            Accessible.name: qsTr("Remove %1").arg(card.memberLabel)
                            enabled: !root.busy
                            background: Rectangle {
                                radius: dp(Constants.radiusPill)
                                color: Qt.rgba(0.93, 0.27, 0.27, 0.10)
                                border.color: Qt.rgba(0.93, 0.27, 0.27, 0.25)
                                border.width: 1
                            }
                            contentItem: Item {
                                Icon {
                                    anchors.centerIn: parent
                                    name: "close"
                                    color: Constants.danger
                                    size: sp(14)
                                }
                            }
                            QQC.ToolTip.visible: hovered
                            QQC.ToolTip.text: "Remove member"
                            onClicked: root._openConfirm("remove", modelData.uid || "", "", "")
                        }
                    }
                }
            }
        }
    }

    // Inner confirm dialog — kept centred (legacy QQC.Dialog) since it overlays
    // on top of the BottomSheet which is already at the screen edge.
    QQC.Dialog {
        id: confirmDlg
        modal: true
        title: "Confirm action"
        anchors.centerIn: parent
        width: dp(420)
        standardButtons: QQC.Dialog.Yes | QQC.Dialog.No

        background: Rectangle {
            radius: dp(Constants.radius)
            color: Constants.cardBg
            border.color: Constants.borderColor
        }

        onAccepted: {
            if (root.confirmAction === "role")
                root.roleUpdateRequested(root.confirmUid, root.confirmRole)
            else if (root.confirmAction === "status")
                root.statusUpdateRequested(root.confirmUid, root.confirmStatus)
        }

        contentItem: Text {
            text: root.confirmMessage
            wrapMode: Text.Wrap
            color: Constants.textPrimary
            font.pixelSize: sp(Constants.fsBody)
            padding: dp(10)
        }
    }
}
