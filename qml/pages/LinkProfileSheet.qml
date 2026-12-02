import QtQuick
import QtQuick.Controls as QQC
import QtQuick.Layouts

import "../components"
import "../helper"
import "../helper/StaffLinkPolicy.js" as StaffLinkPolicy

// RA1b: "Link to profile" for a staff login that no staff profile points at yet (Team members row). Picking the wrong
// person hands that person's orders to the login, so the sheet names both sides and starts on a placeholder, never a profile.
// Public contract: openFor(uid, label), property profiles (rows { staffId, label }), signal linkRequested(uid, staffId).
BottomSheet {
    id: root

    sheetTitle: qsTr("Link to staff profile")
    primaryAction: qsTr("Link")
    secondaryAction: qsTr("Cancel")

    signal linkRequested(string uid, string staffId)

    property var profiles: []
    property string memberUid: ""
    property string memberLabel: ""

    readonly property var _profileLabels: [qsTr("Choose a staff profile")].concat(profiles.map(function(p) { return p.label }))

    // Same rule as the invite sheet: a really changed list clears the pick, an identical reload keeps it.
    property string _profilesSig: ""
    onProfilesChanged: {
        const sig = JSON.stringify(profiles)
        if (sig === _profilesSig) return
        _profilesSig = sig
        profileBox.currentIndex = 0
    }

    function openFor(uid, label) {
        memberUid = uid
        memberLabel = label
        errorText.text = ""
        _profilesSig = JSON.stringify(profiles)
        profileBox.currentIndex = 0
        open()
    }

    onPrimaryClicked: {
        if (profileBox.currentIndex < 1) {
            errorText.text = StaffLinkPolicy.NEED_PROFILE_NOTICE
            return
        }
        const staffId = profiles[profileBox.currentIndex - 1].staffId
        close()
        linkRequested(memberUid, staffId)
    }

    ColumnLayout {
        Layout.fillWidth: true
        spacing: dp(Constants.space3)

        Text {
            objectName: "linkSheetIntro"
            text: qsTr("%1 signs in as staff but no staff profile points at this login, so their orders cannot show. Pick the profile that is really them: they will see that person's orders.").arg(root.memberLabel)
            color: Constants.textSecondary
            font.pixelSize: sp(Constants.fsBody)
            Layout.fillWidth: true
            wrapMode: Text.Wrap
        }

        AppComboBox {
            id: profileBox
            objectName: "linkPickProfile"
            Accessible.name: qsTr("Staff profile for this login")
            Layout.fillWidth: true
            model: root._profileLabels
            enabled: root.profiles.length > 0
            font.pixelSize: sp(Constants.fsBody)
        }

        Text {
            objectName: "linkSheetNoProfiles"
            visible: root.profiles.length === 0
            text: StaffLinkPolicy.NO_PROFILE_NOTICE
            color: Constants.textSecondary
            font.pixelSize: sp(Constants.fsSmall)
            Layout.fillWidth: true
            wrapMode: Text.Wrap
        }

        Text {
            id: errorText
            visible: text.length > 0
            color: Constants.danger
            font.pixelSize: sp(Constants.fsSmall)
            Layout.fillWidth: true
            wrapMode: Text.Wrap
        }
    }
}
