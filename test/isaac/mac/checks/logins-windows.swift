// Checks how the windows for logins are laid out. None of them is ever opened. Pretend keychain and chip, made-up logins.
// ISAAC_PICTURES=<folder> also draws each one into a picture there.
import AppKit

func checkWindows() {
    let base = NSTemporaryDirectory() + "isaac-windows-" + UUID().uuidString
    try! FileManager.default.createDirectory(atPath: base, withIntermediateDirectories: true); defer { try? FileManager.default.removeItem(atPath: base) }
    let vault = Vault(folder: base + "/a", chip: PretendChip(), entries: PretendPlace()) { _, _, _ in nil }
    var all = Logins()
    for (label, user, site, guarded) in [("Shop, home", "mia@example.com", "https://shop.example.com", false), ("Bank", "mia.smith", "https://online.bank.example.com", true), ("Work mail with a rather long name", "mia.smith@a-long-company-name.example.com", "https://mail.example.com", true)] {
        all.logins.append(Login(id: String(repeating: "a1", count: 16), label: label, username: user, password: "made-up", sites: [site], protected: guarded, savedAt: 1))
    }
    var gone = Vault.State(); gone.exists = true; gone.trouble = .chipGone; gone.ways = ["password"]
    let windows: [(String, VaultWindow)] = [
        ("setup", SetupWindow(vault, Vault.State())), ("setup-again", SetupWindow(vault, gone)), ("add", LoginWindow(vault, nil)), ("change", LoginWindow(vault, all.logins[0])),
        ("master", ChangeMasterWindow(vault, has: true)), ("list", ListWindow(vault, all)), ("list-empty", ListWindow(vault, Logins())),
    ]
    for (name, w) in windows {
        w.say(nil)
        let view = w.window.contentView!; view.layoutSubtreeIfNeeded()
        let shown = w.stack.arrangedSubviews.filter { !$0.isHidden }.map { $0.convert($0.bounds, to: view) }
        let left = shown.map(\.minX).min()!, right = view.bounds.maxX - shown.map(\.maxX).max()!
        check("\(name): as much room on the right (\(right)) as on the left (\(left))", left >= 20 && abs(left - right) <= 2) // a box draws 2 points around itself
        guard let folder = ProcessInfo.processInfo.environment["ISAAC_PICTURES"] else { continue }
        for mode in [NSAppearance.Name.aqua, .darkAqua] {
            w.window.appearance = NSAppearance(named: mode)
            let picture = view.bitmapImageRepForCachingDisplay(in: view.bounds)!
            w.window.appearance!.performAsCurrentDrawingAppearance {
                NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: picture)
                NSColor.windowBackgroundColor.setFill(); view.bounds.fill(); NSGraphicsContext.restoreGraphicsState()
                view.cacheDisplay(in: view.bounds, to: picture)
            }
            try! picture.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "\(folder)/logins-\(name)-\(mode == .aqua ? "light" : "dark").png"))
        }
    }
}
