// The Mac's own windows for logins: setting up, adding, showing and changing them, and the master password.
// What is typed here never goes to JavaScript. Everything runs on the main thread, and what takes long beside it.
import AppKit

private final class Action: NSObject {
    let run: () -> Void
    init(_ run: @escaping () -> Void) { self.run = run }
    @objc func go() { run() }
}

/// One window, from top to bottom: a heading, what belongs to it, what went wrong, the buttons.
class VaultWindow: NSObject, NSWindowDelegate {
    private static var all: [VaultWindow] = []
    let window: NSWindow, stack = NSStackView()
    private var actions: [Action] = [], ended: () -> Void = {}, trouble = NSTextField(wrappingLabelWithString: ""), spinner = NSProgressIndicator(), buttons: [NSButton] = []
    var width: CGFloat { 420 }
    /// The setup deletes and makes stores itself, so a lock doesn't end it.
    var endsAtLock: Bool { true }

    init(_ title: String) {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 468, height: 200), styleMask: [.titled, .closable], backing: .buffered, defer: false)
        super.init()
        window.title = title; window.isReleasedWhenClosed = false; window.delegate = self; window.sharingType = .none
        stack.orientation = .vertical; stack.alignment = .leading; stack.spacing = 6; stack.translatesAutoresizingMaskIntoConstraints = false
        stack.edgeInsets = NSEdgeInsets(top: 20, left: 24, bottom: 20, right: 24)
        let view = NSView(); view.addSubview(stack); window.contentView = view
        NSLayoutConstraint.activate([stack.leadingAnchor.constraint(equalTo: view.leadingAnchor), stack.trailingAnchor.constraint(equalTo: view.trailingAnchor), stack.topAnchor.constraint(equalTo: view.topAnchor), stack.bottomAnchor.constraint(equalTo: view.bottomAnchor)])
        // Without it the boxes and buttons end at the window's edge: a stack keeps no room on the side it isn't aligned to.
        stack.widthAnchor.constraint(equalToConstant: width + stack.edgeInsets.left + stack.edgeInsets.right).isActive = true
        trouble.textColor = .systemRed; trouble.font = .systemFont(ofSize: 12); trouble.isHidden = true
        spinner.style = .spinning; spinner.controlSize = .small; spinner.isDisplayedWhenStopped = false
    }

    // MARK: its parts

    func space(_ n: CGFloat) { if let last = stack.arrangedSubviews.last { stack.setCustomSpacing(n, after: last) } }
    @discardableResult func text(_ s: String, _ size: CGFloat = 13, _ weight: NSFont.Weight = .regular, _ color: NSColor = .labelColor) -> NSTextField {
        let t = NSTextField(wrappingLabelWithString: s); t.font = .systemFont(ofSize: size, weight: weight); t.textColor = color; t.isSelectable = false
        t.preferredMaxLayoutWidth = width; stack.addArrangedSubview(t); t.widthAnchor.constraint(lessThanOrEqualToConstant: width).isActive = true
        return t
    }
    func heading(_ s: String, _ below: String) { text(s, 17, .semibold); text(below, 12, .regular, .secondaryLabelColor); space(16) }
    @discardableResult func field(_ name: String, _ hint: String = "", secure: Bool = false, value: String = "") -> NSTextField {
        let l = text(name, 12, .medium), f = secure ? NSSecureTextField() : NSTextField()
        stack.setCustomSpacing(4, after: l)
        f.placeholderString = hint; f.stringValue = value; f.font = .systemFont(ofSize: 13); f.bezelStyle = .roundedBezel; f.setAccessibilityLabel(name)
        f.contentType = nil; f.isAutomaticTextCompletionEnabled = false
        stack.addArrangedSubview(f); f.widthAnchor.constraint(equalToConstant: width).isActive = true; space(12)
        return f
    }
    func act(_ b: NSControl, _ run: @escaping () -> Void) { let a = Action(run); actions.append(a); b.target = a; b.action = #selector(Action.go) }
    func check(_ name: String, _ below: String, on: Bool, _ run: @escaping () -> Void = {}) -> NSButton {
        let b = NSButton(checkboxWithTitle: name, target: nil, action: nil); b.state = on ? .on : .off; act(b, run); choice(b, below); return b
    }
    /// A checkbox or radio button with a sentence below its name.
    func choice(_ b: NSButton, _ below: String) {
        b.font = .systemFont(ofSize: 13); stack.addArrangedSubview(b); stack.setCustomSpacing(2, after: b)
        let t = NSTextField(wrappingLabelWithString: below); t.font = .systemFont(ofSize: 12); t.textColor = .secondaryLabelColor; t.isSelectable = false; t.preferredMaxLayoutWidth = width - 20
        let row = NSStackView(views: [t]); row.edgeInsets = NSEdgeInsets(top: 0, left: 20, bottom: 0, right: 0); stack.addArrangedSubview(row); space(12); b.setAccessibilityHelp(below)
    }
    func button(_ name: String, _ run: @escaping () -> Void) -> NSButton { let b = NSButton(title: name, target: nil, action: nil); b.bezelStyle = .rounded; act(b, run); buttons.append(b); return b }
    /// The last one is the main button and has the Return key.
    func footer(_ left: [NSButton] = [], _ right: [NSButton]) {
        space(18); stack.addArrangedSubview(trouble); trouble.preferredMaxLayoutWidth = width; space(12)
        right.last?.keyEquivalent = "\r"
        let gap = NSView(); gap.setContentHuggingPriority(.init(1), for: .horizontal)
        let row = NSStackView(views: left + [gap, spinner] + right); row.spacing = 8; stack.addArrangedSubview(row); row.widthAnchor.constraint(equalToConstant: width).isActive = true
    }
    func cancel(_ name: String = "Cancel") -> NSButton { let b = button(name) { [weak self] in self?.window.close() }; b.keyEquivalent = "\u{1b}"; return b }
    func say(_ s: String?) {
        trouble.stringValue = s ?? ""; trouble.isHidden = s == nil; fit()
        if let s { NSAccessibility.post(element: window, notification: .announcementRequested, userInfo: [.announcement: s, .priority: NSAccessibilityPriorityLevel.high.rawValue]) }
    }
    private func fit() {
        stack.layoutSubtreeIfNeeded(); let top = window.frame.maxY
        window.setContentSize(stack.fittingSize); window.setFrameTopLeftPoint(NSPoint(x: window.frame.minX, y: top))
    }
    /// Does `work` beside the main thread, with the buttons off, and then `then` on it.
    func busy<T>(_ work: @escaping () throws -> T, _ then: @escaping (T) -> Void) {
        say(nil); spinner.startAnimation(nil); let were = buttons.map(\.isEnabled); buttons.forEach { $0.isEnabled = false }
        DispatchQueue.global(qos: .userInitiated).async {
            let r = Result { try work() }
            DispatchQueue.main.async { [self] in
                spinner.stopAnimation(nil); zip(buttons, were).forEach { $0.isEnabled = $1 }
                guard window.isVisible else { return }
                switch r { case .success(let v): then(v); case .failure(let e): if !(e is Declined) { say(VaultWindow.words(e)) } }
            }
        }
    }
    static func words(_ e: Error) -> String {
        switch e {
        case Trouble.keychainLocked: return "Your Mac’s keychain is locked. Unlock it in the app Keychain Access, then try again."
        case Trouble.entryChanged: return "Someone changed Isaac’s entry in the keychain, so your logins stay closed. “Set up again” in Settings helps."
        case Trouble.chipGone: return "The key in your Mac’s security chip doesn’t answer. “Set up again” in Settings helps."
        case Trouble.fileRefused: return "Isaac didn’t write this file, or it was changed, so it stays closed."
        case let f as Fault where f.code == "too_many": return "Too many wrong tries. Wait 30 seconds."
        case let f as Fault where f.code == "locked": return "Your logins were locked meanwhile. Try again."
        case let f as Fault where f.code == "busy": return "Another copy of Isaac is writing. Try again."
        case let f as Fault where f.code == "full": return "There is no room for more logins."
        case let f as Fault where f.code == "said": return f.message
        default: return "That didn’t work. Nothing was changed."
        }
    }
    /// The answer of a finger, as an error if it wasn't a yes.
    static func need(_ a: Vault.Answer) throws {
        switch a { case .open: return; case .declined: throw Declined(); case .tooMany: throw Fault("too_many", ""); case .cannot(let t): throw t; case .failed: throw Fault.failed("the logins could not be read") }
    }
    func confirm(_ title: String, _ below: String, _ yes: String, _ then: @escaping () -> Void) {
        let a = NSAlert(); a.alertStyle = .critical; a.messageText = title; a.informativeText = below
        a.addButton(withTitle: "Cancel"); a.addButton(withTitle: yes).hasDestructiveAction = true
        a.beginSheetModal(for: window) { if $0 == .alertSecondButtonReturn { then() } }
    }

    // MARK: open and closed

    /// The first field that gets the cursor.
    var first: NSView? { nil }
    func show(_ ended: @escaping () -> Void = {}) {
        self.ended = ended; VaultWindow.all.append(self); fit(); window.center(); window.level = .floating
        NSApp.activate(ignoringOtherApps: true); window.makeKeyAndOrderFront(nil); if let first { window.makeFirstResponder(first) }
    }
    func windowWillClose(_ n: Notification) {
        VaultWindow.all.removeAll { $0 === self }; let e = ended; ended = {}; e()
    }
    static func closeAtLock() { DispatchQueue.main.async { all.filter(\.endsAtLock).forEach { $0.window.close() } } }
    /// Opens a window from another thread and waits until it is closed.
    static func wait(_ make: @escaping () -> VaultWindow) throws {
        let done = DispatchSemaphore(value: 0)
        // The same window twice would be two forms for one thing.
        try onMain { () -> Void in if let open = all.first { NSApp.activate(ignoringOtherApps: true); open.window.makeKeyAndOrderFront(nil); done.signal() } else { make().show { done.signal() } } }
        done.wait()
    }
}

/// The master password, for a store that the finger doesn't open. Called beside the main thread.
final class MasterWindow: VaultWindow {
    private var typed: NSTextField!, answer: Secret?
    override var first: NSView? { typed }
    private init(_ why: String, _ wrong: Bool) {
        super.init("Isaac"); heading("Type your master password", "Isaac is trying to \(why).")
        typed = field("Master password", secure: true)
        let ok = button("Open") { [unowned self] in if !typed.stringValue.isEmpty { answer = Secret(typed.stringValue); window.close() } }
        footer([], [cancel(), ok]); if wrong { say("This password doesn’t open your logins, or the file is damaged.") }
    }
    static func ask(_ why: String, _ wrong: Bool, _ end: Double) -> Secret? {
        let done = DispatchSemaphore(value: 0); var w: MasterWindow?
        guard (try? onMain({ () -> Void in w = MasterWindow(why, wrong); w!.show { done.signal() } })) != nil else { return nil }
        if done.wait(timeout: .now() + max(0.1, end - ticks())) == .timedOut { DispatchQueue.main.async { w?.window.close() }; return nil }
        return try? onMain { let a = w?.answer; w?.typed.stringValue = ""; return a }
    }
}

/// Two boxes for a new master password.
private struct TwoBoxes {
    let one: NSTextField, two: NSTextField
    /// The password, or a Fault with what to say.
    func take() throws -> Secret {
        if let p = VaultRules.masterProblem(one.stringValue) { throw Fault("said", p) }
        guard one.stringValue == two.stringValue else { throw Fault("said", "The two passwords are not the same.") }
        return Secret(one.stringValue)
    }
}

final class SetupWindow: VaultWindow {
    private let vault: Vault, state: Vault.State
    private var new: TwoBoxes?, old: NSTextField?
    override var endsAtLock: Bool { false }
    override var first: NSView? { old }
    init(_ vault: Vault, _ state: Vault.State) {
        self.vault = vault; self.state = state; super.init("Logins")
        if state.exists { again() } else { fresh() }
    }
    private func fresh() {
        heading("Where should Isaac keep your logins?", "Always on this Mac only. No AI ever gets your passwords.")
        let own = NSButton(radioButtonWithTitle: "Isaac’s own store", target: nil, action: nil), chain = NSButton(radioButtonWithTitle: "Your Mac’s Keychain", target: nil, action: nil)
        own.state = .on; choice(own, "An encrypted file. Its key is in your Mac’s security chip and opens with Touch ID or your Mac password.")
        chain.isEnabled = false; choice(chain, "Not available yet. It needs a copy of Isaac that is signed with Apple’s paid developer pass.")
        space(16)
        var boxes: [NSView] = []
        let master = check("Also open it with a master password (recommended)", "The only way in if this Mac’s key is lost. Nobody can recover it for you. Several words are easiest to remember.", on: true) {}
        let one = field("Master password", secure: true), two = field("The same again", secure: true); new = TwoBoxes(one: one, two: two)
        boxes = [one, two]
        act(master) { [unowned self] in boxes.forEach { ($0 as? NSTextField)?.isEnabled = master.state == .on }; say(nil) }
        text("Isaac shouldn’t be the only place where your passwords are.", 12, .regular, .secondaryLabelColor)
        footer([], [cancel(), button("Set up") { [unowned self] in
            do {
                let m: Secret? = master.state == .on ? try new!.take() : nil, vault = vault
                busy({ try vault.create(chip: true, master: m) }) { [unowned self] in window.close() }
            } catch { say(VaultWindow.words(error)) }
        }])
    }
    private func again() {
        let vault = vault, startAgain = button("Start with a new store…") { [unowned self] in
            confirm("Delete the old store?", "All logins in it are gone for good.", "Delete") { [unowned self] in
                busy({ try vault.deleteAll() }) { [unowned self] in window.close(); SetupWindow(vault, Vault.State()).show() }
            }
        }
        switch state.trouble {
        case nil: heading("Your logins are set up", "Isaac’s own store is ready. Your Mac’s Keychain is not available yet: it needs a copy of Isaac that is signed with Apple’s paid developer pass."); footer([], [cancel("Close")])
        case .keychainLocked: heading("Your Mac’s keychain is locked", "Unlock it in the app Keychain Access, then try again."); footer([], [cancel("Close")])
        case .some where state.ways.contains("password"):
            heading("Make a new key for Touch ID", "Isaac can’t use the old one any more. Your master password still opens your logins. They stay as they are.")
            old = field("Master password", secure: true)
            footer([startAgain], [cancel(), button("Make a new key") { [unowned self] in
                let typed = Secret(old!.stringValue)
                busy({ try vault.renew(typed) }) { [unowned self] in window.close() }
            }])
        case let t?:
            heading("These logins can’t be opened", t == .fileRefused ? "Isaac didn’t write this file, or something changed it. If you have a backup of this Mac, bring the file back from there. Otherwise start with a new store." : "The key for Touch ID is gone, and there is no master password. Nobody can open these logins any more.")
            footer([startAgain], [cancel("Close")])
        }
    }
}

final class LoginWindow: VaultWindow {
    private var name: NSTextField!, site: NSTextField!, user: NSTextField!, password: NSTextField!, shown: NSTextField?, guarded: NSButton!
    override var first: NSView? { name.stringValue.isEmpty || site.stringValue.isEmpty ? name : user }
    /// old: the login to change. new: what is known of one to add, its name and address. saved: after it was written.
    init(_ vault: Vault, _ old: Login?, new: Login? = nil, _ saved: @escaping () -> Void = {}) {
        super.init(old == nil ? "Add a login" : "Change a login")
        let known = old ?? new
        heading(old != nil ? "Change this login" : new?.sites.first.map { "Save your login for \($0.replacingOccurrences(of: "https://", with: ""))" } ?? "Add a login", "Only the name is ever shown to an AI. Everything else stays in this Mac’s own windows.")
        name = field("Name", "Amazon, work", value: known?.label ?? ""); site = field("Address of the sign-in page", "www.amazon.in", value: known?.sites.map { $0.replacingOccurrences(of: "https://", with: "") }.joined(separator: ", ") ?? "")
        user = field("Username or email", value: old?.username ?? ""); password = field("Password", old == nil ? "" : "Unchanged", secure: true)
        guarded = check("Touch ID every time", "Good for email, banking and work administration.", on: old?.protected ?? false)
        let save = button("Save") { [unowned self] in
            var l = old ?? Login(id: (0..<16).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined())
            l.label = name.stringValue.trimmingCharacters(in: .whitespaces); l.username = user.stringValue.trimmingCharacters(in: .whitespaces); l.protected = guarded.state == .on; l.savedAt = Int(Date().timeIntervalSince1970)
            if !password.stringValue.isEmpty { l.password = password.stringValue }
            l.sites = site.stringValue.isEmpty ? [] : VaultRules.sites(site.stringValue) ?? []
            if l.sites.isEmpty, !site.stringValue.isEmpty { return say("This is not the address of a website: only https, such as www.amazon.in. Put a comma between several.") }
            if let p = VaultRules.problem(l) { return say(p) }
            busy({ [l] in
                if !vault.isOpen { try VaultWindow.need(vault.unlock("save the login “\(l.label)”", until: ticks() + 80)) }
                try vault.change { all in if let n = all.logins.firstIndex(where: { $0.id == l.id }) { all.logins[n] = l } else { all.logins.append(l) } }
            }) { [unowned self] in password.stringValue = ""; window.close(); saved() }
        }
        guard let old else { footer([], [cancel(), save]); return }
        // For 10 seconds, after a finger of its own.
        let reveal = button("Show password…") { [unowned self] in
            busy({ try VaultWindow.need(vault.prove("show the password of “\(old.label)”", until: ticks() + 80)); return try vault.read().logins.first { $0.id == old.id }?.password ?? "" }) { [unowned self] p in
                password.placeholderString = p; password.stringValue = ""
                DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self] in self?.password.placeholderString = "Unchanged" }
            }
        }
        footer([reveal], [cancel(), save])
    }
}

final class ChangeMasterWindow: VaultWindow {
    private var new: TwoBoxes!
    override var first: NSView? { new.one }
    init(_ vault: Vault, has: Bool) {
        super.init("Master password"); heading(has ? "A new master password" : "Add a master password", "It opens your logins if this Mac’s key is lost. Nobody can recover it for you. Copies of the file from before, such as in Time Machine, still open with the old ways.")
        new = TwoBoxes(one: field("Master password", secure: true), two: field("The same again", secure: true))
        footer([], [cancel(), button("Save") { [unowned self] in
            do { let m: Secret = try new.take(); busy({ try vault.replace(master: m) }) { [unowned self] in window.close() } } catch { say(VaultWindow.words(error)) }
        }])
    }
}

/// All logins and the safety settings. Opens only after a finger.
final class ListWindow: VaultWindow, NSTableViewDataSource, NSTableViewDelegate {
    private let vault: Vault, table = NSTableView()
    private var all: Logins, change: NSButton!, remove: NSButton!
    override var width: CGFloat { 560 }
    override var first: NSView? { table }
    private static let asks = [("click_or_name", "A click, or the site’s name spoken"), ("click", "A click only"), ("touch_id", "Touch ID every time")], waits = [5, 10, 30, 60, 240]
    init(_ vault: Vault, _ all: Logins) {
        self.vault = vault; self.all = all; super.init("Your logins")
        heading("Your logins", "Only the names are ever shown to an AI.")
        for (id, title, w) in [("label", "Name", 180.0), ("user", "Username", 180.0), ("site", "Website", 180.0)] {
            let c = NSTableColumn(identifier: .init(id)); c.title = title; c.width = w; c.isEditable = false; table.addTableColumn(c)
        }
        table.style = .inset; table.rowHeight = 32; table.columnAutoresizingStyle = .uniformColumnAutoresizingStyle; table.gridStyleMask = .solidHorizontalGridLineMask; table.gridColor = .separatorColor
        table.dataSource = self; table.delegate = self; table.setAccessibilityLabel("Your logins"); table.allowsEmptySelection = true
        let scroll = NSScrollView(); scroll.documentView = table; scroll.hasVerticalScroller = true; scroll.borderType = .lineBorder; stack.addArrangedSubview(scroll)
        scroll.widthAnchor.constraint(equalToConstant: width).isActive = true; scroll.heightAnchor.constraint(equalToConstant: 232).isActive = true; space(10); table.sizeToFit()
        change = button("Change…") { [unowned self] in if let l = chosen { LoginWindow(vault, l) { [weak self] in self?.reload() }.show() } }
        remove = button("Delete…") { [unowned self] in
            guard let l = chosen else { return }
            confirm("Delete “\(l.label)”?", "It is gone for good. Your account at the website stays.", "Delete") { [unowned self] in busy({ try vault.change { $0.logins.removeAll { $0.id == l.id } } }) { [unowned self] in reload() } }
        }
        let row = NSStackView(views: [button("Add…") { LoginWindow(vault, nil) { [weak self] in self?.reload() }.show() }, change, remove]); stack.addArrangedSubview(row); space(24)
        text("Safety", 13, .semibold); space(10)
        popup("Before Isaac fills one in, it needs", ListWindow.asks.map(\.1), ListWindow.asks.firstIndex { $0.0 == all.settings.approve } ?? 0) { [unowned self] n in set { $0.approve = ListWindow.asks[n].0 } }
        let waits = ListWindow.waits.contains(all.settings.minutes) ? ListWindow.waits : (ListWindow.waits + [all.settings.minutes]).sorted()
        popup("They lock after this time without use", waits.map { $0 < 60 ? "\($0) minutes" : $0 == 60 ? "1 hour" : "\($0 / 60) hours" }, waits.firstIndex(of: all.settings.minutes) ?? 0) { [unowned self] n in set { $0.minutes = waits[n] } }
        let has = (try? vault.state().ways.contains("password")) ?? false
        footer([button(has ? "Change master password…" : "Add a master password…") { ChangeMasterWindow(vault, has: has).show() }, button("Delete all…") { [unowned self] in
            confirm("Delete all logins?", "Isaac’s store and all \(self.all.logins.count) logins in it are gone for good. A copy in a backup still opens with a master password, if you had one.", "Delete all") { [unowned self] in busy({ try vault.deleteAll() }) { [unowned self] in window.close() } }
        }], [cancel("Done")])
        select()
    }
    private func popup(_ name: String, _ items: [String], _ at: Int, _ run: @escaping (Int) -> Void) {
        let l = NSTextField(labelWithString: name), p = NSPopUpButton(); p.addItems(withTitles: items); p.selectItem(at: at); p.setAccessibilityLabel(name); act(p) { [unowned p] in run(p.indexOfSelectedItem) }
        let gap = NSView(); gap.setContentHuggingPriority(.init(1), for: .horizontal)
        let row = NSStackView(views: [l, gap, p]); stack.addArrangedSubview(row); row.widthAnchor.constraint(equalToConstant: width).isActive = true; space(10)
    }
    private func set(_ work: @escaping (inout Logins.Settings) -> Void) { let vault = vault; busy({ try vault.change { work(&$0.settings) } }) {} }
    private var chosen: Login? { all.logins.indices.contains(table.selectedRow) ? all.logins[table.selectedRow] : nil }
    private func select() { change.isEnabled = chosen != nil; remove.isEnabled = chosen != nil }
    private func reload() { let vault = vault; busy({ try vault.read() }) { [unowned self] in all = $0; table.reloadData(); select() } }
    func numberOfRows(in t: NSTableView) -> Int { all.logins.count }
    func tableView(_ t: NSTableView, viewFor c: NSTableColumn?, row: Int) -> NSView? {
        let l = all.logins[row], s = c?.identifier.rawValue == "label" ? (l.protected ? "\(l.label) (Touch ID)" : l.label) : c?.identifier.rawValue == "user" ? l.username : l.sites.map { $0.replacingOccurrences(of: "https://", with: "") }.joined(separator: ", ")
        let f = NSTextField(labelWithString: s); f.lineBreakMode = .byTruncatingTail; f.toolTip = s
        f.font = .systemFont(ofSize: 13, weight: c?.identifier.rawValue == "label" ? .medium : .regular); f.textColor = c?.identifier.rawValue == "label" ? .labelColor : .secondaryLabelColor
        // A bare text would stand at the top of its row.
        let cell = NSTableCellView(); cell.addSubview(f); cell.textField = f; f.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([f.leadingAnchor.constraint(equalTo: cell.leadingAnchor), f.trailingAnchor.constraint(equalTo: cell.trailingAnchor), f.centerYAnchor.constraint(equalTo: cell.centerYAnchor)])
        return cell
    }
    func tableViewSelectionDidChange(_ n: Notification) { select() }
    override func windowWillClose(_ n: Notification) { all = Logins(); table.reloadData(); super.windowWillClose(n) }
}

enum VaultWindows {
    static func state(_ call: Call) throws -> J {
        let vault = try Vault.of(call), s = try vault.state()
        var out: J = ["place": s.exists ? "own" as Any : NSNull(), "locked": !vault.isOpen, "ways": s.ways, "keychain": "never"]
        if let t = s.trouble { out["broken"] = t.rawValue }
        return out
    }
    static func open(_ call: Call) throws -> J {
        let vault = try Vault.of(call), which = try call.p.need(try call.p.string("which"), "which"), state = try vault.state()
        guard ["add", "list", "setup"].contains(which) else { throw Fault.unavailable("there is no second place yet") }
        // site and name: what somebody asked to save. What isn't an address is left out, and the user sees and can change all of it.
        if which == "setup" || !state.exists || state.trouble != nil { try VaultWindow.wait { SetupWindow(vault, state) } }
        if which == "setup" { return [:] }
        guard let now = try? vault.state(), now.exists, now.trouble == nil else { return ["saved": false] }
        if which == "add" {
            let site = try call.p.string("site").flatMap(VaultRules.site), label = try call.p.string("name") ?? site.map(VaultRules.name) ?? ""
            var saved = false
            try VaultWindow.wait { LoginWindow(vault, nil, new: Login(label: String(label.prefix(60)), sites: site.map { [$0] } ?? [])) { saved = true } }
            return ["saved": saved]
        }
        switch vault.isOpen ? vault.prove("show your logins", until: ticks() + 80) : vault.unlock("show your logins", until: ticks() + 80) {
        case .open: let all = try vault.read(); try VaultWindow.wait { ListWindow(vault, all) }
        case .declined: break
        case .tooMany: throw Fault("locked", "too many tries")
        case .failed: throw Fault.failed("the logins could not be read")
        case .cannot: try VaultWindow.wait { SetupWindow(vault, (try? vault.state()) ?? state) }
        }
        return [:]
    }
}
