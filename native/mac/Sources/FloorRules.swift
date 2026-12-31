// From Kelpie (Apache-2.0), changed for Isaac. See ../NOTICE.
import Foundation

/// What the driver knows about the app an action would land in.
struct FloorTarget: Sendable {
    var bundleId: String?
    var processName: String?
    /// Executable file name (from the process path), when known.
    var executableName: String?
    /// Titles of the app's windows and sheets. `nil` means they could not be read.
    var windowTitles: [String]?

    init(bundleId: String?, processName: String?, executableName: String? = nil, windowTitles: [String]? = []) {
        self.bundleId = bundleId
        self.processName = processName
        self.executableName = executableName
        self.windowTitles = windowTitles
    }
}

/// Apps and windows Isaac never touches, whatever a model asks. Pure: `Guard` gathers a `FloorTarget`, this decides.
enum FloorRules {
    /// System security UI: TCC prompts, authentication, notifications.
    static let securityBundleIds: Set<String> = [
        "com.apple.securityagent",
        "com.apple.usernotificationcenter",
        "com.apple.coreservices.uiagent",
        "com.apple.localauthentication.uiagent",
        "com.apple.coreauthentication.agent",
        "com.apple.tccd",
        "com.apple.accessibility.universalaccessauthwarn",
        "com.apple.loginwindow",
    ]

    /// Password managers and the keychain.
    static let passwordBundleIds: Set<String> = [
        "com.apple.keychainaccess",
        "com.apple.passwords",
        "com.1password.1password",
        "com.agilebits.onepassword7",
        "com.agilebits.onepassword-osx",
        "com.agilebits.onepassword4",
        "com.bitwarden.desktop",
        "org.keepassxc.keepassxc",
        "com.dashlane.dashlanephonefinal",
        "com.dashlane.dashlane",
        "com.lastpass.lastpass",
        "com.lastpass.lastpassmacdesktop",
    ]

    static let passwordBundlePrefixes: [String] = [
        "com.1password.", "com.agilebits.", "com.bitwarden.", "com.dashlane.", "com.lastpass.", "org.keepassxc.", "com.apple.passwords", "me.proton.pass", "in.sinew.enpass", "com.nordsec.nordpass", "com.markmcguill.strongbox",
    ]

    static let passwordProcessNames: Set<String> = [
        "1password", "1password 7", "bitwarden", "dashlane", "keepassxc", "lastpass", "keychain access", "passwords", "proton pass", "enpass", "nordpass", "keeper password manager", "strongbox",
    ]

    static let securityProcessNames: Set<String> = [
        "securityagent", "usernotificationcenter", "coreservicesuiagent", "localauthenticationuiagent",
        "coreauthuiagent", "loginwindow",
    ]

    static let settingsBundleIds: Set<String> = ["com.apple.systempreferences", "com.apple.settings"]

    /// System Settings panes that grant or reveal security-relevant state. Matched case-insensitively
    /// as substrings of window titles. Privacy sub-panes (Accessibility, Screen Recording, …) have
    /// their own window titles on macOS 13+, so each is listed.
    static let sensitiveSettingsKeywords: [String] = [
        "privacy", "security", "login items", "users & groups", "users and groups", "password", "lock screen",
        "touch id", "accessibility", "screen recording", "screen & system audio", "input monitoring",
        "full disk access", "automation", "developer tools", "app management", "files & folders",
        "files and folders", "location services", "camera", "microphone", "contacts", "calendars", "reminders",
        "photos", "local network", "speech recognition", "media & apple music", "homekit", "passkeys", "profiles", "device management", "filevault", "lockdown", "sharing",
        "remote login", "remote management",
    ]

    /// Returns why the target is floored, or nil when actions are allowed.
    static func verdict(_ t: FloorTarget) -> String? {
        let bundle = t.bundleId?.lowercased()
        let names = [t.processName, t.executableName].compactMap { $0?.lowercased() }

        if let b = bundle, securityBundleIds.contains(b) {
            return "\(t.bundleId!) is system security UI (TCC, authentication or notification prompts)"
        }
        for n in names {
            if n.contains("tcc") { return "process '\(n)' is part of TCC (privacy consent)" }
            if securityProcessNames.contains(n.replacingOccurrences(of: " ", with: "")) {
                return "process '\(n)' is system security UI"
            }
        }
        if let b = bundle, passwordBundleIds.contains(b) || passwordBundlePrefixes.contains(where: { b.hasPrefix($0) }) {
            return "\(t.bundleId!) is a password manager or the keychain"
        }
        for n in names where passwordProcessNames.contains(n) {
            return "'\(n)' is a password manager or the keychain"
        }
        if let b = bundle, settingsBundleIds.contains(b) {
            guard let titles = t.windowTitles else {
                return "System Settings window titles could not be read; refusing in case a security pane is open"
            }
            if let hit = sensitiveSettingsTitle(titles) {
                return "System Settings is showing a protected pane ('\(hit)')"
            }
        }
        return nil
    }

    /// Returns the first title that names a protected System Settings pane.
    static func sensitiveSettingsTitle(_ titles: [String]) -> String? {
        for title in titles {
            let lower = title.lowercased()
            if sensitiveSettingsKeywords.contains(where: { lower.contains($0) }) { return title }
        }
        return nil
    }
}
