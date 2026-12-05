import QtQuick
import QtQuick.Controls as QQC
import QtQuick.Layouts

import "../components"
import "../helper"
import "../helper/StaffLinkPolicy.js" as StaffLinkPolicy

// RA1b / RA1b-2: pick the staff profile for a login. Picking the wrong person hands that person's orders to the login, so the sheet
// names both sides and starts on a placeholder, never a profile. Three modes:
//   "link"   a staff login no profile points at: pick one, Link.
//   "change" a login already on a profile: pick another (confirm names both), or Unlink (confirm).
//   "role"   a member who is not staff yet and is being made staff: the role changes only after a profile is picked and confirmed.
// Public contract: openFor(mode, uid, label, currentStaffId, currentName), property profiles (free rows { staffId, label }),
// signals pickConfirmed(mode, uid, staffId) and unlinkConfirmed(uid).
BottomSheet {
    id: root

    sheetTitle: mode === "change" ? qsTr("Change staff profile")
              : mode === "role" ? qsTr("Make staff: pick a profile")
              : qsTr("Link to staff profile")
    primaryAction: mode === "change" ? qsTr("Change profile") : mode === "role" ? qsTr("Make staff") : qsTr("Link")
    secondaryAction: qsTr("Cancel")

    signal pickConfirmed(string mode, string uid, string staffId)
    signal unlinkConfirmed(string uid)

    property var profiles: []
    property string mode: "link"
    property string memberUid: ""
    property string memberLabel: ""
    property string currentStaffId: ""
    property string currentName: ""

    readonly property var _profileLabels: [qsTr("Choose a staff profile")].concat(profiles.map(function(p) { return p.label }))

    // Same rule as the invite sheet: a really changed list clears the pick, an identical reload keeps it.
    property string _profilesSig: ""
    onProfilesChanged: {
        const sig = JSON.stringify(profiles)
        if (sig === _profilesSig) return
        _profilesSig = sig
        profileBox.currentIndex = 0
    }

    function openFor(newMode, uid, label, staffId, profileName) {
        mode = newMode
        memberUid = uid
        memberLabel = label
        currentStaffId = staffId || ""
        currentName = profileName || ""
        errorText.text = ""
        _profilesSig = JSON.stringify(profiles)
        profileBox.currentIndex = 0
        open()
    }

    // Android Back (Main.qml _handleBack, through MemberManagementDialog.consumeBack): closes the topmost piece of THIS sheet, the
    // confirm if it is up, else the sheet. true = handled. Without it Back would close the Team members sheet under this one and leave
    // this sheet open on its own.
    function handleBack() {
        if (confirm.opened) { confirm.close(); return true }
        if (opened) { close(); return true }
        return false
    }

    function _finish(staffId) {
        close()
        pickConfirmed(mode, memberUid, staffId)
    }

    onPrimaryClicked: {
        if (profileBox.currentIndex < 1) {
            errorText.text = StaffLinkPolicy.NEED_PROFILE_NOTICE
            return
        }
        const picked = profiles[profileBox.currentIndex - 1]
        if (mode === "link") {
            _finish(picked.staffId)
            return
        }
        const name = picked.name
        confirm.ask({
            title: mode === "role" ? qsTr("Make staff?") : qsTr("Change staff profile?"),
            message: mode === "role"
                ? qsTr("%1 becomes staff and sees only the orders of %2.").arg(memberLabel).arg(name)
                : qsTr("%1 will stop seeing the orders of %2 and see only the orders of %3.").arg(memberLabel).arg(currentName).arg(name),
            confirmLabel: mode === "role" ? qsTr("Make staff") : qsTr("Change profile"),
            onConfirm: function() { root._finish(picked.staffId) }
        })
    }

    ConfirmDialog { id: confirm }

    ColumnLayout {
        Layout.fillWidth: true
        spacing: dp(Constants.space3)

        Text {
            objectName: "linkSheetIntro"
            text: root.mode === "change"
                ? qsTr("%1 is linked to %2. Pick another profile to move this login, or unlink it.").arg(root.memberLabel).arg(root.currentName)
                : root.mode === "role"
                ? qsTr("Staff see only their own orders, and that comes from a staff profile. Pick the profile that is really %1. The role changes only after you confirm.").arg(root.memberLabel)
                : qsTr("%1 signs in as staff but no staff profile points at this login, so their orders cannot show. Pick the profile that is really them: they will see that person's orders.").arg(root.memberLabel)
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

        GhostButton {
            objectName: "unlinkProfileButton"
            visible: root.mode === "change"
            text: qsTr("Unlink from %1").arg(root.currentName)
            textColor: Constants.danger
            Layout.fillWidth: true
            onClicked: confirm.ask({
                title: qsTr("Unlink login?"),
                message: qsTr("%1 will no longer see the orders of %2. If they are staff they cannot sell or see orders until a profile is linked again.").arg(root.memberLabel).arg(root.currentName),
                confirmLabel: qsTr("Unlink"),
                onConfirm: function() { root.close(); root.unlinkConfirmed(root.memberUid) }
            })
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
