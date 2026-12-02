import QtQuick
import QtQuick.Controls as QQC
import QtQuick.Layouts

import "../components"
import "../helper"
import "../helper/StaffLinkPolicy.js" as StaffLinkPolicy

// Invite team member by UID — bottom sheet. Public contract:
// signal memberInviteRequested(uid, email, displayName, role, staffId),
// property alias errorMessage. staffId is "" unless the role is staff (RA1b, Q-RA-5 A3: a staff login must name its
// staff profile); `profiles` are the picker rows { staffId, label } of the profiles still free to link.
BottomSheet {
    id: root

    sheetTitle: "Invite team member"
    primaryAction: "Send invite"
    secondaryAction: "Cancel"

    signal memberInviteRequested(string uid, string email, string displayName, string role, string staffId)

    property alias errorMessage: errorText.text

    property var profiles: []
    readonly property bool needsProfile: StaffLinkPolicy.needsProfile(roleBox.currentText)

    // Index 0 is the "Choose" placeholder, never a profile: a default pick would link the login to the wrong person.
    readonly property var _profileLabels: [qsTr("Choose a staff profile")].concat(profiles.map(function(p) { return p.label }))

    // A pick is cleared when the list of free profiles really changes (a reload could shift the rows under the index and
    // link the wrong person); an identical reload keeps it.
    property string _profilesSig: ""
    onProfilesChanged: {
        const sig = JSON.stringify(profiles)
        if (sig === _profilesSig) return
        _profilesSig = sig
        profileBox.currentIndex = 0
    }

    onOpened: {
        _profilesSig = JSON.stringify(profiles)
        profileBox.currentIndex = 0
    }

    onPrimaryClicked: {
        const picked = needsProfile && profileBox.currentIndex > 0 ? profiles[profileBox.currentIndex - 1].staffId : ""
        memberInviteRequested(uidField.text, emailField.text, nameField.text, roleBox.currentText, picked)
    }

    ColumnLayout {
        Layout.fillWidth: true
        spacing: dp(Constants.space3)

        Text {
            text: qsTr("Invite someone who already has an account. Ask them to open their Profile and copy their User ID, then paste it below. They'll get workspace access immediately.")
            color: Constants.textSecondary
            font.pixelSize: sp(Constants.fsBody)
            Layout.fillWidth: true
            wrapMode: Text.Wrap
        }

        AuthTextField {
            id: uidField
            Layout.fillWidth: true
            label: "User UID"
            placeholderText: "Required"
        }

        AuthTextField {
            id: nameField
            Layout.fillWidth: true
            label: "Display name"
            placeholderText: "Visible to teammates"
        }

        AuthTextField {
            id: emailField
            Layout.fillWidth: true
            label: "Email"
            placeholderText: "person@company.com"
            inputMethodHints: Qt.ImhEmailCharactersOnly
        }

        ColumnLayout {
            Layout.fillWidth: true
            spacing: dp(4)
            Text {
                text: "Role"
                color: Constants.textSecondary
                font.pixelSize: sp(Constants.fsSmall)
                font.bold: true
            }
            AppComboBox {
                id: roleBox
                Layout.fillWidth: true
                model: ["staff", "manager", "admin"]
                currentIndex: 0
                font.pixelSize: sp(Constants.fsBody)
            }
        }

        ColumnLayout {
            visible: root.needsProfile
            Layout.fillWidth: true
            spacing: dp(4)
            Text {
                text: qsTr("Staff profile")
                color: Constants.textSecondary
                font.pixelSize: sp(Constants.fsSmall)
                font.bold: true
            }
            AppComboBox {
                id: profileBox
                objectName: "invitePickProfile"
                Accessible.name: qsTr("Staff profile for this login")
                Layout.fillWidth: true
                model: root._profileLabels
                enabled: root.profiles.length > 0
                font.pixelSize: sp(Constants.fsBody)
            }
            Text {
                objectName: "inviteProfileHint"
                text: root.profiles.length > 0 ? StaffLinkPolicy.NEED_PROFILE_NOTICE : StaffLinkPolicy.NO_PROFILE_NOTICE
                color: Constants.textSecondary
                font.pixelSize: sp(Constants.fsSmall)
                Layout.fillWidth: true
                wrapMode: Text.Wrap
            }
        }

        Text {
            id: errorText
            text: ""
            visible: text.length > 0
            color: Constants.danger
            font.pixelSize: sp(Constants.fsSmall)
            Layout.fillWidth: true
            wrapMode: Text.Wrap
        }
    }
}
