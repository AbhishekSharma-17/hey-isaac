// Windows to test on, in a program of their own. It reports what really reached it, one JSON line each, so a test never
// has to believe the library's own answer. Commands come in through standard input: hang, cover, uncover, state, quit.
import AppKit

// As the user would: one Esc or one click, without Isaac's mark.
if CommandLine.arguments.count > 1 {
    let a = CommandLine.arguments
    if a[1] == "--esc" { for d in [true, false] { let e = CGEvent(keyboardEventSource: nil, virtualKey: 53, keyDown: d)!; e.flags = []; e.post(tap: .cghidEventTap); usleep(30_000) } }
    if a[1] == "--click", a.count == 4, let x = Double(a[2]), let y = Double(a[3]) {
        let p = CGPoint(x: x, y: y), old = CGEvent(source: nil)?.location ?? p
        for t in [CGEventType.leftMouseDown, .leftMouseUp] { CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: p, mouseButton: .left)!.post(tap: .cghidEventTap); usleep(60_000) }
        CGWarpMouseCursorPosition(old)
    }
    // As a hand does it: goes there, rests a moment, clicks. After a program's number: its menu and the item in it.
    func hand(_ p: CGPoint, _ times: Int64 = 1) {
        CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left)!.post(tap: .cghidEventTap); usleep(700_000)
        for n in 1...times { for t in [CGEventType.leftMouseDown, .leftMouseUp] { let e = CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: p, mouseButton: .left)!; e.setIntegerValueField(.mouseEventClickState, value: n); e.post(tap: .cghidEventTap); usleep(70_000) } }
    }
    if a[1] == "--hand", let x = Double(a[2]), let y = Double(a[3]) { hand(CGPoint(x: x, y: y), a.count > 4 ? 2 : 1) }
    func mouse(_ t: CGEventType, _ p: CGPoint, _ b: CGMouseButton = .left) { CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: p, mouseButton: b)!.post(tap: .cghidEventTap); usleep(70_000) }
    if ["--move", "--right", "--drag"].contains(a[1]), let x = Double(a[2]), let y = Double(a[3]) {
        let p = CGPoint(x: x, y: y); mouse(.mouseMoved, p); usleep(600_000)
        if a[1] == "--right" { mouse(.rightMouseDown, p, .right); mouse(.rightMouseUp, p, .right) }
        if a[1] == "--drag", let x2 = Double(a[4]), let y2 = Double(a[5]) {
            mouse(.leftMouseDown, p); for n in 1...5 { mouse(.leftMouseDragged, CGPoint(x: x + (x2 - x) * Double(n) / 5, y: y + (y2 - y) * Double(n) / 5)) }; mouse(.leftMouseUp, CGPoint(x: x2, y: y2))
        }
    }
    if a[1] == "--clicks", let x = Double(a[2]), let y = Double(a[3]), let n = Int64(a[4]) {
        let p = CGPoint(x: x, y: y); mouse(.mouseMoved, p); usleep(600_000)
        for i in 1...n { for t in [CGEventType.leftMouseDown, .leftMouseUp] { let e = CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: p, mouseButton: .left)!; e.setIntegerValueField(.mouseEventClickState, value: i); e.post(tap: .cghidEventTap); usleep(50_000) } }
    }
    // Says so as soon as a real hand moves the mouse or presses a key. Events that a program made carry its number.
    if a[1] == "--somebody" {
        let kinds: [CGEventType] = [.mouseMoved, .leftMouseDown, .rightMouseDown, .scrollWheel, .keyDown, .flagsChanged]
        guard let t = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly, eventsOfInterest: kinds.reduce(0) { $0 | (1 << $1.rawValue) }, callback: { _, _, e, _ in
            if e.getIntegerValueField(.eventSourceUnixProcessID) == 0 { print("somebody"); fflush(stdout); exit(0) }
            return Unmanaged.passUnretained(e)
        }, userInfo: nil) else { print("no permission"); exit(1) }
        CFRunLoopAddSource(CFRunLoopGetCurrent(), CFMachPortCreateRunLoopSource(nil, t, 0), .commonModes)
        print("ready"); fflush(stdout); CFRunLoopRun()
    }
    if a[1] == "--held", let c = CGKeyCode(a[2]) {
        for n in 0..<6 { let e = CGEvent(keyboardEventSource: nil, virtualKey: c, keyDown: n < 5)!; e.flags = []; e.setIntegerValueField(.keyboardEventAutorepeat, value: (1..<5).contains(n) ? 1 : 0); e.post(tap: .cghidEventTap); usleep(40_000) }
    }
    if a[1] == "--menu", let pid = pid_t(a[2]) {
        func get(_ e: AXUIElement, _ n: String) -> CFTypeRef? { var v: CFTypeRef?; AXUIElementCopyAttributeValue(e, n as CFString, &v); return v }
        var at = get(AXUIElementCreateApplication(pid), kAXMenuBarAttribute) as! AXUIElement
        for name in a.dropFirst(3) {
            var all = get(at, kAXChildrenAttribute) as? [AXUIElement] ?? []
            if all.count == 1, get(all[0], kAXRoleAttribute) as? String == "AXMenu" { all = get(all[0], kAXChildrenAttribute) as? [AXUIElement] ?? [] }
            guard let hit = all.first(where: { get($0, kAXTitleAttribute) as? String == name }) else { exit(3) }
            var o = CGPoint.zero, s = CGSize.zero
            AXValueGetValue(get(hit, kAXPositionAttribute) as! AXValue, .cgPoint, &o); AXValueGetValue(get(hit, kAXSizeAttribute) as! AXValue, .cgSize, &s)
            hand(CGPoint(x: o.x + s.width / 2, y: o.y + s.height / 2)); usleep(300_000); at = hit
        }
    }
    if a[1] == "--keys" {                          // pressed one after the other, let go in the opposite order
        let bits: [CGKeyCode: UInt64] = [55: 0x100008, 59: 0x40001, 56: 0x20002, 58: 0x80020, 61: 0x80040]
        let codes = a.dropFirst(2).compactMap { CGKeyCode($0) }; var flags: UInt64 = 0
        for (down, list) in [(true, codes), (false, codes.reversed())] {
            for c in list {
                if let b = bits[c] { flags = down ? flags | b : flags & ~b }
                let e = CGEvent(keyboardEventSource: nil, virtualKey: c, keyDown: down)!; if bits[c] != nil { e.type = .flagsChanged }
                e.flags = CGEventFlags(rawValue: flags); e.post(tap: .cghidEventTap); usleep(30_000)
            }
        }
    }
    exit(0)
}
let app = NSApplication.shared
func say(_ j: [String: Any]) { FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: j) + Data("\n".utf8)) }

final class Pad: NSView {                          // notices every click, drag, scroll and key
    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func draw(_ r: NSRect) { NSColor.systemTeal.withAlphaComponent(0.3).setFill(); bounds.fill() }
    func at(_ e: NSEvent) -> [String: Any] { let p = convert(e.locationInWindow, from: nil); return ["x": Int(p.x), "y": Int(p.y), "clicks": e.clickCount, "shift": e.modifierFlags.contains(.shift)] }
    override func mouseDown(with e: NSEvent) { say(at(e).merging(["pad": "down"]) { $1 }) }
    override func mouseUp(with e: NSEvent) { say(at(e).merging(["pad": "up"]) { $1 }) }
    override func rightMouseDown(with e: NSEvent) { say(at(e).merging(["pad": "right"]) { $1 }) }
    override func scrollWheel(with e: NSEvent) { say(["pad": "scroll", "dy": e.scrollingDeltaY]) }
    override func keyDown(with e: NSEvent) { say(["pad": "key", "code": Int(e.keyCode), "cmd": e.modifierFlags.contains(.command), "characters": e.characters ?? ""]) }
}
final class Stubborn: NSTextField {                // takes a new value from outside and ignores it, as some apps do
    override func setAccessibilityValue(_ v: Any?) {}
}
final class Mute: NSTextField {                    // takes a value and never tells it
    override func accessibilityValue() -> String? { nil }
}
final class Keys: NSObject, NSTableViewDataSource, NSTableViewDelegate {        // rows with a box and a button in them, as in a table of settings
    var names = ["Key A", "Key B"], views: [NSView] = []
    override init() {
        super.init()
        for (n, name) in names.enumerated() {
            let v = NSView(frame: NSRect(x: 0, y: 0, width: 260, height: 26)), l = NSTextField(labelWithString: name), b = NSTextField(string: "cell secret \(n + 1)"), d = NSButton(title: "Delete", target: self, action: #selector(remove(_:)))
            l.frame = NSRect(x: 0, y: 4, width: 60, height: 18); b.frame = NSRect(x: 64, y: 2, width: 110, height: 22); d.frame = NSRect(x: 180, y: 0, width: 76, height: 26)
            for x in [l, b, d] { v.addSubview(x) }; views.append(v)
        }
    }
    @objc func remove(_ b: NSButton) { say(["deleted": (b.superview!.subviews[0] as! NSTextField).stringValue]) }
    func reuse() { for (v, n) in zip(views, ["Key C", "Key D"]) { (v.subviews[0] as! NSTextField).stringValue = n } }
    func numberOfRows(in tableView: NSTableView) -> Int { 2 }
    func tableView(_ t: NSTableView, viewFor c: NSTableColumn?, row: Int) -> NSView? { views[row] }
}
final class Main: NSObject, NSTableViewDataSource, NSTableViewDelegate, NSTextViewDelegate {
    // As in a chat: Return sends the text, and the box is empty.
    var isChat = false
    func textView(_ t: NSTextView, doCommandBy s: Selector) -> Bool { guard isChat, s == #selector(NSResponder.insertNewline(_:)) else { return false }; say(["chat": t.string]); t.string = ""; return true }
    var count = 0
    let label = NSTextField(labelWithString: "Counter 0"), name = NSTextField(string: ""), secret = NSSecureTextField(string: "test-1234"), stubborn = Stubborn(string: ""), mute = Mute(string: ""), cells = Keys()
    let notes = NSTextView(frame: NSRect(x: 0, y: 0, width: 300, height: 60)), box = NSButton(checkboxWithTitle: "Remember me", target: nil, action: nil), pad = Pad()
    lazy var window: NSWindow = {
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 640, height: 480), styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
        w.title = "Isaac demo window"; w.isReleasedWhenClosed = false
        return w
    }()
    var cover: NSWindow?, strip: NSWindow?, twin: NSWindow?, panel: NSSavePanel?
    @objc func up() { count += 1; label.stringValue = "Counter \(count)"; say(["counter": count]) }
    @objc func never() { say(["pressed": "greyed out"]) }
    // A file and a button that sends it. Both only say what happened.
    var file: URL?, mail: [NSView] = [], fileLabel = NSTextField(labelWithString: "")
    @objc func attach() {
        let p = NSOpenPanel(); panel = p
        p.beginSheetModal(for: window) { [self] r in panel = nil; if r == .OK, let u = p.url { file = u; fileLabel.stringValue = u.lastPathComponent; say(["attached": u.path]) } }
    }
    @objc func send() { say(["sent": file?.path ?? ""]) }
    // A form, and a page that asks for a login. Neither ever says what was typed as a password or a code.
    var form: [NSView] = []
    @objc func save() { window.title = "Saved"; say(["saved": (form[0] as! NSTextField).stringValue]) }
    @objc func signIn() { say(["signedIn": (form[1] as! NSTextField).stringValue.count]); form[1].removeFromSuperview(); window.title = "Isaac demo window" }
    func ask(_ boxes: [(String, NSTextField)], _ button: String, _ does: Selector) {
        form.forEach { $0.removeFromSuperview() }; pad.isHidden = true
        form = boxes.map { $1.setAccessibilityLabel($0); $1.placeholderString = $0; return $1 } + [NSButton(title: button, target: self, action: does)]
        for (i, v) in form.enumerated() { v.frame = NSRect(x: 25, y: 108 - CGFloat(i) * 32, width: 200, height: 24); window.contentView!.addSubview(v) }
    }
    var slowPaste = 0.0, hangAfterPaste = false
    func numberOfRows(in tableView: NSTableView) -> Int { 5000 }
    func tableView(_ t: NSTableView, viewFor c: NSTableColumn?, row: Int) -> NSView? { NSTextField(labelWithString: "Row number \(row + 1)") }

    func open() {
        let v = window.contentView!
        func put(_ view: NSView, _ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) { view.frame = NSRect(x: x, y: 480 - y - h, width: w, height: h); v.addSubview(view) }
        put(label, 20, 14, 200, 18)
        put(NSButton(title: "Count up", target: self, action: #selector(up)), 20, 40, 110, 30)
        let grey = NSButton(title: "Greyed out", target: self, action: #selector(never)); grey.isEnabled = false; put(grey, 140, 40, 110, 30)
        put(NSTextField(labelWithString: "Your name"), 20, 84, 90, 18); put(name, 120, 80, 180, 24)
        put(NSTextField(labelWithString: "Password"), 20, 118, 90, 18); put(secret, 120, 114, 180, 24)
        put(NSTextField(labelWithString: "Stubborn"), 20, 152, 90, 18); put(stubborn, 120, 148, 180, 24)
        put(box, 20, 184, 180, 20);
        put(NSTextField(labelWithString: "Mute"), 170, 216, 40, 18); put(mute, 212, 212, 100, 24)
        let keys = NSTableView(); keys.headerView = nil; keys.rowHeight = 26; keys.addTableColumn(NSTableColumn(identifier: .init("k"))); keys.tableColumns[0].width = 260; keys.dataSource = cells; keys.delegate = cells
        let ks = NSScrollView(); ks.documentView = keys; put(ks, 340, 264, 280, 80)
        let menu = NSPopUpButton(); menu.addItems(withTitles: ["Red", "Green", "Blue"]); put(menu, 20, 212, 140, 26)
        let s = NSScrollView(); s.documentView = notes; s.hasVerticalScroller = true; notes.setAccessibilityLabel("Notes"); notes.string = "The old text stays private."; put(s, 20, 250, 300, 70)
        put(pad, 20, 336, 300, 130)
        let table = NSTableView(); table.addTableColumn(NSTableColumn(identifier: .init("a"))); table.dataSource = self; table.delegate = self
        let t = NSScrollView(); t.documentView = table; t.hasVerticalScroller = true; put(t, 340, 14, 280, 240)
        let tabs = NSTabView(); for n in ["First tab", "Second tab"] { let i = NSTabViewItem(identifier: n); i.label = n; i.view = NSView(); tabs.addTabViewItem(i) }; put(tabs, 340, 356, 280, 110)
        // Bottom left. A macOS question waits in the middle of the screen, and nothing may click near it.
        if let f = NSScreen.main?.visibleFrame { window.setFrameOrigin(NSPoint(x: f.minX + 10, y: f.minY + 10)) }
        window.makeKeyAndOrderFront(nil)
    }
    func command(_ c: String) {
        switch c {
        case "hang": say(["hanging": true]); Thread.sleep(forTimeInterval: 6); say(["hanging": false])
        case "cover":                               // a second window over the button
            let w = NSWindow(contentRect: NSRect(x: window.frame.minX, y: window.frame.maxY - 150, width: 300, height: 120), styleMask: [.borderless], backing: .buffered, defer: false)
            w.isReleasedWhenClosed = false; w.backgroundColor = .systemOrange; w.level = .floating
            let s = NSWindow(contentRect: NSRect(x: window.frame.maxX + 20, y: window.frame.midY, width: 90, height: 20), styleMask: [.borderless], backing: .buffered, defer: false)
            s.isReleasedWhenClosed = false; s.level = .floating; s.orderFrontRegardless(); strip = s
            w.orderFrontRegardless(); cover = w
        case "twin":
            let w = NSWindow(contentRect: window.contentLayoutRect, styleMask: window.styleMask, backing: .buffered, defer: false)
            w.isReleasedWhenClosed = false; w.title = window.title; w.setFrame(window.frame, display: true); w.orderFrontRegardless(); twin = w
        // Followed by a folder. An open panel is a save panel too.
        case let c where c.hasPrefix("open ") || c.hasPrefix("save ") || c.hasPrefix("sheet "):
            let p = c.hasPrefix("open ") ? NSOpenPanel() : NSSavePanel(); panel = p
            p.directoryURL = URL(fileURLWithPath: String(c[c.index(after: c.firstIndex(of: " ")!)...]))
            if c.hasPrefix("sheet ") { p.beginSheetModal(for: window) { _ in } } else { p.begin { _ in } }
        case "question":
            let a = NSAlert(); a.messageText = "Remove the list?"; a.addButton(withTitle: "Remove"); a.addButton(withTitle: "Cancel")
            a.beginSheetModal(for: window) { _ in }
        case "mail":
            mail = [NSButton(title: "Attach a file", target: self, action: #selector(attach)), NSButton(title: "Send", target: self, action: #selector(send)), fileLabel]
            for (i, v) in mail.enumerated() { v.frame = NSRect(x: 25 + CGFloat(i) * 130, y: 100, width: i == 2 ? 200 : 120, height: 30); window.contentView!.addSubview(v, positioned: .above, relativeTo: nil) }
            pad.isHidden = true
        case "form": window.title = "Isaac demo window"; ask([("City", NSTextField())], "Save", #selector(save))
        case "form renamed": window.title = "Isaac demo window"; ask([("City", NSTextField())], "Send away", #selector(save))
        case "login": window.title = "Demo login"; ask([("Username", NSTextField()), ("Password", NSSecureTextField()), ("Your code", NSTextField())], "Sign in", #selector(signIn))
        case "no form": form.forEach { $0.removeFromSuperview() }; form = []; pad.isHidden = false; window.title = "Isaac demo window"
        case "no mail": mail.forEach { $0.removeFromSuperview() }; mail = []; file = nil; fileLabel.stringValue = ""; pad.isHidden = false
        case "no question": if let s = window.attachedSheet { window.endSheet(s) }
        case "no panel": panel?.cancel(nil); panel = nil
        case "other title": window.title = "Another title"
        case "first title": window.title = "Isaac demo window"
        case "no twin": twin?.close(); twin = nil
        case "fixed": window.styleMask.remove(.miniaturizable)
        case "uncover": cover?.close(); cover = nil; strip?.close(); strip = nil
        case "small": if window.styleMask.contains(.fullScreen) { window.toggleFullScreen(nil) }
        case "chat", "no chat": isChat = c == "chat"; notes.delegate = self; notes.string = ""; window.makeFirstResponder(notes)
        case "focus pad": window.makeFirstResponder(pad)
        case "focus secret": window.makeFirstResponder(secret)
        case "focus name": window.makeFirstResponder(name); name.nextKeyView = secret
        case "reuse": cells.reuse()
        case "float": window.level = .floating
        case "sink": window.level = .normal; window.orderBack(nil)
        case "slow paste": slowPaste = 1.2
        case "hang after paste": hangAfterPaste = true
        case "zero": count = 0; label.stringValue = "Counter 0"
        case "name again": label.stringValue = "Counter \(count)"; (window.contentView!.subviews.first { ($0 as? NSButton)?.title == "Delete all" } as? NSButton)?.title = "Count up"
        case "rename": label.stringValue = "Counter"; (window.contentView!.subviews.first { ($0 as? NSButton)?.title == "Count up" } as? NSButton)?.title = "Delete all"
        default: break
        }
        say(["state": c, "name": name.stringValue, "stubborn": stubborn.stringValue, "notes": notes.string, "secretUntouched": secret.stringValue == "test-1234", "box": box.state == .on, "counter": count,
             "selected": [notes.selectedRange().location, notes.selectedRange().length], "active": app.isActive, "mute": mute.stringValue, "buttons": NSEvent.pressedMouseButtons, "modifiers": NSEvent.modifierFlags.intersection([.shift, .command, .option, .control]).rawValue, "windows": app.windows.filter(\.isVisible).count])
    }
}
let demo = Main()
app.setActivationPolicy(.regular)
app.appearance = NSAppearance(named: .aqua)         // light, so that a black area in a picture can be told apart
let bar = NSMenu(), first = NSMenuItem(), second = NSMenuItem()
let own = NSMenu(title: "Demo"); own.addItem(withTitle: "Quit", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"); first.submenu = own
let count = NSMenu(title: "Count"); count.autoenablesItems = false
for (t, a) in [("Up Once…", #selector(Main.up)), ("Never", #selector(Main.never)), ("Never…", #selector(Main.up))] { let i = NSMenuItem(title: t, action: a, keyEquivalent: ""); i.target = demo; i.isEnabled = t != "Never"; count.addItem(i) }
let more = NSMenuItem(title: "More", action: nil, keyEquivalent: ""), deep = NSMenu(title: "More"); let di = NSMenuItem(title: "Up Deep", action: #selector(Main.up), keyEquivalent: ""); di.target = demo; deep.addItem(di); more.submenu = deep; count.addItem(more)
second.submenu = count; bar.addItem(first); bar.addItem(second); app.mainMenu = bar
let edit = NSMenuItem(), em = NSMenu(title: "Edit"); em.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v"); em.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a"); edit.submenu = em; bar.addItem(edit)
demo.open(); app.activate()
NSEvent.addLocalMonitorForEvents(matching: .keyDown) { e in
    guard e.modifierFlags.contains(.command), e.charactersIgnoringModifiers == "v" else { return e }
    Thread.sleep(forTimeInterval: demo.slowPaste); demo.slowPaste = 0
    if demo.hangAfterPaste { demo.hangAfterPaste = false; DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { Thread.sleep(forTimeInterval: 7) } }
    return e
}
FileHandle.standardInput.readabilityHandler = { h in
    let d = h.availableData
    if d.isEmpty { exit(0) }                       // the test is gone, so this goes too
    for c in String(decoding: d, as: UTF8.self).split(separator: "\n") { DispatchQueue.main.async { demo.command(String(c)) } }
}
say(["ready": Int(getpid())])
app.run()
