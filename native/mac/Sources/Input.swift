// Mouse and keyboard. `KeyboardLayout`, the clipboard copy and the order of events are from Kelpie (Apache-2.0), changed. See ../NOTICE.
import AppKit
import Carbon
import CoreGraphics

/// Which key makes which letter on the keyboard layout in use.
final class KeyboardLayout {
    static let shared = KeyboardLayout()
    struct Key { let code: UInt16, shift: Bool, option: Bool }
    private let lock = NSLock()
    private var id = "", table: [String: Key] = [:]

    private func refresh() {
        lock.lock(); let known = id; lock.unlock()
        let built: (String, [String: Key])?? = try? onMain(limit: 0.3) {       // Apple allows these calls only on the main thread
            guard let src = TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue(), let p = TISGetInputSourceProperty(src, kTISPropertyInputSourceID) else { return nil }
            let now = Unmanaged<CFString>.fromOpaque(p).takeUnretainedValue() as String
            guard now != known, let raw = TISGetInputSourceProperty(src, kTISPropertyUnicodeKeyLayoutData) else { return nil }
            let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
            return (now, KeyboardLayout.read(data))
        }
        if case .some(.some(let (now, t))) = built { lock.lock(); id = now; table = t; lock.unlock() }
    }
    private static func read(_ data: Data) -> [String: Key] {
        var t: [String: Key] = [:]
        data.withUnsafeBytes { raw in
            guard let base = raw.baseAddress else { return }
            let layout = base.assumingMemoryBound(to: UCKeyboardLayout.self)
            for (mods, shift, option) in [(0, false, false), (shiftKey, true, false), (optionKey, false, true), (shiftKey | optionKey, true, true)] {
                for code in 0..<128 {
                    var dead: UInt32 = 0, n = 0, c = [UniChar](repeating: 0, count: 4)
                    guard UCKeyTranslate(layout, UInt16(code), UInt16(kUCKeyActionDown), UInt32(mods >> 8) & 0xFF, UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysBit), &dead, 4, &n, &c) == noErr, n > 0 else { continue }
                    let s = String(utf16CodeUnits: c, count: n)
                    if s.unicodeScalars.contains(where: { $0.value < 0x20 }) { continue }
                    if t[s] == nil { t[s] = Key(code: UInt16(code), shift: shift, option: option) }
                }
            }
        }
        return t
    }
    /// What this key makes alone, or nil. On a keyboard without Latin letters the one that commands go by there.
    func letter(_ code: UInt16) -> String? {
        refresh()
        lock.lock(); defer { lock.unlock() }
        guard table["a"].map({ !$0.shift && !$0.option }) == true else { return KeyComboParser.usLayout.first { $0.value.code == code && !$0.value.shift }?.key }
        return table.first { $0.value.code == code && !$0.value.shift && !$0.value.option }?.key
    }
    func key(_ ch: String) -> Key? {
        refresh()
        lock.lock(); defer { lock.unlock() }
        return table[ch] ?? KeyComboParser.usLayout[ch].map { Key(code: $0.code, shift: $0.shift, option: false) }
    }
}

final class Input {
    static let shared = Input()
    /// Marks every event as Isaac's own, so key listening can tell them from the user's.
    static let tag: Int64 = 0x4953_4141_43
    private let source: CGEventSource?
    private let lock = NSLock()
    private var keys: [UInt16: pid_t?] = [:], buttons = Set<UInt32>()
    private var home: CGPoint?                 // where a drag began

    init() {
        source = CGEventSource(stateID: .privateState)
        source?.localEventsSuppressionInterval = 0
    }

    // MARK: sending

    private func post(_ e: CGEvent?, to pid: pid_t? = nil) {
        guard let e else { return }
        e.setIntegerValueField(.eventSourceUserData, value: Input.tag)
        if let pid { e.postToPid(pid) } else { e.post(tap: .cghidEventTap) }
    }
    private func key(_ code: UInt16, _ down: Bool, _ flags: CGEventFlags, _ text: String?) -> CGEvent? {
        let e = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
        e?.flags = flags                 // always set, also to "none". Otherwise a Cmd from the press before can stick
        if let text { let u = Array(text.utf16); e?.keyboardSetUnicodeString(stringLength: u.count, unicodeString: u) }
        return e
    }
    // The stop check, the note of what is held, and the sending happen under one lock. `releaseHeld` takes the same lock
    // after the stop switch has turned. So nothing can go down any more once a stop has let go of everything.
    /// `counts` is false for Shift, Cmd and so on, which do nothing alone.
    private func down(_ call: Call, _ code: UInt16, _ flags: CGEventFlags, text: String? = nil, to pid: pid_t? = nil, counts: Bool = true) throws {
        let e = key(code, true, flags, text)
        lock.lock(); defer { lock.unlock() }
        try call.mayAct()
        if counts { call.sent = true }
        keys[code] = .some(pid); post(e, to: pid)
    }
    private func up(_ code: UInt16, _ flags: CGEventFlags, text: String? = nil) {
        let e = key(code, false, flags, text)
        lock.lock(); defer { lock.unlock() }
        guard let pid = keys.removeValue(forKey: code) else { return }       // a stop has already let go of it
        post(e, to: pid)
    }
    private static func types(_ b: CGMouseButton) -> (CGEventType, CGEventType) { b == .right ? (.rightMouseDown, .rightMouseUp) : (.leftMouseDown, .leftMouseUp) }
    private func mouse(_ type: CGEventType, _ p: CGPoint, _ b: CGMouseButton = .left, clicks: Int = 0, _ flags: CGEventFlags = []) -> CGEvent? {
        let e = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: p, mouseButton: b)
        e?.flags = flags
        if clicks > 0 { e?.setIntegerValueField(.mouseEventClickState, value: Int64(clicks)) }
        return e
    }
    private func move(_ call: Call, _ type: CGEventType, _ p: CGPoint, _ flags: CGEventFlags) throws {
        let e = mouse(type, p, .left, flags)
        lock.lock(); defer { lock.unlock() }
        try call.mayAct(); post(e)
    }
    private func hold(_ call: Call, _ p: CGPoint, _ b: CGMouseButton, clicks: Int, _ flags: CGEventFlags, drag: Bool = false) throws {
        let e = mouse(Input.types(b).0, p, b, clicks: clicks, flags)
        lock.lock(); defer { lock.unlock() }
        try call.mayAct(); call.sent = true
        buttons.insert(b.rawValue); home = drag ? p : nil; post(e)
    }
    private func letGo(_ call: Call, _ p: CGPoint, _ b: CGMouseButton, clicks: Int, _ flags: CGEventFlags) throws {
        let e = mouse(Input.types(b).1, p, b, clicks: clicks, flags)
        lock.lock(); defer { lock.unlock() }
        guard buttons.remove(b.rawValue) != nil else { return try call.mayAct() }       // a stop was first
        home = nil; post(e)
    }
    /// Lets go of everything that is held. Works at any moment and from any thread.
    func releaseHeld() {
        lock.lock(); defer { lock.unlock() }
        let at = home ?? CGEvent(source: nil)?.location ?? .zero
        // A drag that is stopped halfway goes back to where it began, so nothing is dropped in a wrong place.
        if home != nil, !buttons.isEmpty { post(mouse(.leftMouseDragged, at)) }
        for n in buttons { let b = CGMouseButton(rawValue: n) ?? .left; post(mouse(Input.types(b).1, at, b)) }
        for (code, pid) in keys { post(key(code, false, [], nil), to: pid) }
        keys = [:]; buttons = []; home = nil
    }
    /// After any way out, also an error or a stop in the middle, nothing stays pressed.
    private func holding<T>(_ work: () throws -> T) rethrows -> T { defer { releaseHeld() }; return try work() }

    // MARK: keys

    static func flags(_ m: Set<KeyModifier>) -> CGEventFlags {
        var f: CGEventFlags = []
        if m.contains(.cmd) { f.insert(.maskCommand) }; if m.contains(.shift) { f.insert(.maskShift) }; if m.contains(.alt) { f.insert(.maskAlternate) }
        if m.contains(.ctrl) { f.insert(.maskControl) }; if m.contains(.fn) { f.insert(.maskSecondaryFn) }
        return f
    }
    static func parse(_ chord: String) throws -> KeyCombo {
        do { return try KeyComboParser.parse(chord) } catch let e as ComboError { throw Fault.bad(e.description) }
    }
    /// Keys go to the app in front, so that has to be the right one just before. `quick` leaves out what has to ask the app.
    private func mayType(_ pid: pid_t, quick: Bool = false) throws {
        if quick ? Guard.secretInput(pid) : try Guard.passwordActive(for: pid) { throw Fault.password("a password box is active") }
        if !quick, Guard.panelOnTop(of: pid) { throw Fault.notInFront("a panel of another app has the keyboard, for example Spotlight") }
        guard Apps.front() == pid else { throw Fault.notInFront("another app is in front") }
    }
    func press(_ call: Call, _ chord: String, to pid: pid_t, times: Int = 1) throws {
        let combo = try Input.parse(chord)
        guard let wanted = combo.key else { throw Fault.bad("'\(chord)' has no key") }
        var mods = combo.modifiers, code: UInt16
        switch wanted {
        case .named(_, let c): code = c
        case .character(let ch):
            guard let k = KeyboardLayout.shared.key(ch) else { throw Fault.bad("'\(ch)' is not on this keyboard") }
            code = k.code; if k.shift { mods.insert(.shift) }; if k.option { mods.insert(.alt) }
        }
        // Isaac's own Esc goes straight to the app. Otherwise the user's stop key would swallow it, and stop the task.
        let direct = code == 53 && mods.isEmpty ? pid : nil
        let order = KeyModifier.pressOrder.filter { mods.contains($0) }
        try holding {
            for n in 0..<times {
                try mayType(pid)
                var flags: CGEventFlags = []
                for m in order { flags.insert(Input.flags([m])); try down(call, m.keyCode, flags, counts: false); pause(4) }
                try down(call, code, flags, to: direct); pause(12); up(code, flags)
                for m in order.reversed() { flags.remove(Input.flags([m])); up(m.keyCode, flags); pause(4) }
                if n + 1 < times { pause(30) }
            }
        }
    }
    /// For logins only: one letter, or Return for nil, to this program alone. `mayGo` instead of a call, because the store can lock meanwhile.
    func letter(_ s: String?, to pid: pid_t, _ mayGo: () throws -> Void) throws {
        let k = s.flatMap(KeyboardLayout.shared.key), code = s == nil ? 36 : k?.code ?? 0, f: CGEventFlags = s != nil && k?.shift == true && k?.option == false ? .maskShift : []
        let e = key(code, true, f, s), u = key(code, false, f, s)
        lock.lock(); defer { lock.unlock() }
        try mayGo(); post(e, to: pid); pause(5); post(u, to: pid)
    }
    /// For logins only, and also after a stop: selects what is in the box with the cursor and deletes it.
    func clearBox(_ pid: pid_t) {
        let a = KeyboardLayout.shared.key("a")?.code ?? 0
        lock.lock(); defer { lock.unlock() }
        for (code, f) in [(a, CGEventFlags.maskCommand), (51, [])] { post(key(code, true, f, nil), to: pid); pause(5); post(key(code, false, f, nil), to: pid); pause(20) }
    }
    func type(_ call: Call, _ text: String, to pid: pid_t) throws {
        var moved = true                     // Tab and Return can move the cursor, for example into a password box
        try holding {
            for (n, ch) in text.enumerated() {
                let s = String(ch), special: UInt16? = ch.isNewline ? 36 : ch == "\t" ? 48 : nil, k = special == nil ? KeyboardLayout.shared.key(s) : nil
                if moved, n > 0 { pause(60) }
                try mayType(pid, quick: !moved && n % 8 != 0)
                if let special { try down(call, special, []); pause(6); up(special, []) }
                else {
                    let f: CGEventFlags = k?.shift == true && k?.option == false ? .maskShift : []
                    try down(call, k?.code ?? 0, f, text: s); pause(5); up(k?.code ?? 0, f, text: s)
                }
                moved = special != nil
                pause(4)
            }
        }
    }

    // MARK: pasting

    /// The text on the clipboard, handed out only when an app asks for it. So Isaac knows when the app has taken it.
    private final class Paper: NSObject, NSPasteboardItemDataProvider {
        private let text: String, lock = NSLock()
        private var asked = false
        init(_ t: String) { text = t }
        var taken: Bool { lock.lock(); defer { lock.unlock() }; return asked }
        func pasteboard(_ b: NSPasteboard?, item: NSPasteboardItem, provideDataForType type: NSPasteboard.PasteboardType) {
            item.setString(text, forType: type)
            lock.lock(); asked = true; lock.unlock()
        }
    }
    /// The user's clipboard while Isaac's text is on it. Changed only in the input line and inside `Clipboard.alone`,
    /// so other lines look at it only inside `Clipboard.alone`.
    private var owed: (count: Int, old: Clipboard.Copy, paper: Paper, until: Double)?
    /// The user's clipboard as it was. Before the first key, so that a refusal leaves everything as it is.
    func borrow(_ last: (count: Int, old: Clipboard.Copy)? = nil) throws -> (count: Int, old: Clipboard.Copy) {
        // The app that copied may have to deliver first, and it can hang.
        try within(1.5, "reading the clipboard") { [self] in try Clipboard.alone {
            let b = NSPasteboard.general, n = b.changeCount
            if let last, last.count == n { return last }
            if let o = owed, o.count == n { return (n, o.old) }
            return (n, try Clipboard.keep(b))
        } }
    }
    /// What the user has on the clipboard while Isaac's text lies on it. Only inside `Clipboard.alone`.
    var lent: Clipboard.Copy? { owed.flatMap { $0.count == NSPasteboard.general.changeCount ? $0.old : nil } }
    /// When Isaac quits. A promised text would be gone with it, and the user's clipboard too.
    func close() {
        // Not in the input line, which may still wait for a slow app. `owed` stays, because that line may just look at it.
        try? Clipboard.alone(within: 0.5) { if let old = lent { Clipboard.restore(.general, old) } }
    }
    /// A postponed one gives its own `paper` along, because by then the next paste may have begun.
    private func giveBack(_ mine: Paper? = nil) {
        guard let o = owed, mine == nil || mine === o.paper else { return }
        do {
            try Clipboard.alone(within: 0.3) {
                if o.count == NSPasteboard.general.changeCount { Clipboard.restore(.general, o.old) }          // unless somebody copied something meanwhile
                owed = nil
            }
        // Only a read holds it that long, one that waits for the user's answer to macOS.
        } catch { Lanes.input.asyncAfter(deadline: .now() + 0.5) { [self] in giveBack(o.paper) } }
    }
    private func giveBackLater() {
        guard let o = owed else { return }
        if o.paper.taken || ticks() > o.until { return giveBack() }
        Lanes.input.asyncAfter(deadline: .now() + 0.5) { [self] in giveBackLater() }
    }
    /// Pastes, and puts the user's clipboard back once the app has taken the text. Too early, and a slow app would paste the
    /// user's own clipboard into the box. `landed` says whether the text has arrived.
    func paste(_ call: Call, _ text: String, to pid: pid_t, borrowed: (count: Int, old: Clipboard.Copy), landed: () -> Bool) throws {
        let user = try borrow(borrowed)              // again, if something was copied since
        let paper = Paper(text), item = NSPasteboardItem()
        item.setDataProvider(paper, forTypes: [.string])
        for t in ["org.nspasteboard.TransientType", "org.nspasteboard.AutoGeneratedType"] { item.setData(Data(), forType: .init(t)) }     // clipboard managers skip these
        try call.mayAct()
        try Clipboard.alone {
            let b = NSPasteboard.general
            guard !Halt.over, b.changeCount == user.count else { throw Fault.unavailable("something was copied at the same moment") }
            b.clearContents(); b.writeObjects([item]); owed = (b.changeCount, user.old, paper, ticks() + 30)
        }
        do { try press(call, "cmd+v", to: pid) } catch { giveBack(); throw error }       // the V was not sent
        let end = min(ticks() + 3, call.deadline - 0.3); var since: Double?
        while ticks() < end {
            pause(20)
            if Halt.over { return giveBack() }
            if since == nil, paper.taken { since = ticks() }
            // Another program may have looked at the clipboard, so the text itself is the better sign.
            if let s = since, landed() || ticks() - s > 1.5 { return giveBack() }
        }
        if since != nil { return giveBack() }
        giveBackLater()
        throw Fault.timeout("the app has not taken the text yet")
    }

    // MARK: mouse

    /// Makes sure that a click lands in the app it is meant for, and never in Isaac's own windows.
    private func mayPoint(_ call: Call, _ p: CGPoint, _ pid: pid_t) throws {
        try call.mayAct()
        guard Screens.contains(p) else { throw Fault.bad("this point is on no screen") }
        if PauseWindow.covers(p) { try PauseWindow.moveAway(from: p) }
        guard let owner = Guard.owner(at: p) else { throw Fault.covered("no window of that app is there") }
        if Guard.isUs(owner) { throw Fault.covered("Isaac's own window is there") }
        try Guard.check(owner)
        if owner != pid { throw Fault.covered("another app is in the way: \(Reader.about(owner)["name"] ?? "")") }
    }
    /// Where a file's name stands in its row. The rest of a wide row is empty, and a drag from there only selects.
    private func name(inRow e: AXUIElement) -> CGRect? {
        var q = [e], n = 0
        while n < min(q.count, 40) {
            let c = q[n]; n += 1
            if let u = AX.string(c, kAXURLAttribute).flatMap(URL.init(string:)), u.isFileURL { return AX.frame(c) }
            q += AX.elements(c, kAXChildrenAttribute)
        }
        return nil
    }
    /// The middle of a control, if the control is really what is there. For a drag of a file: the middle of its name.
    private func middle(_ e: AXUIElement, _ pid: pid_t, _ i: Info, drag: Bool = false) throws -> CGPoint {
        guard i.frame.width >= 1, i.frame.height >= 1 else { throw Fault.unavailable("this has no place on the screen") }
        // The part that can be seen, as in the list. A wide table can go on far outside its window.
        let screens = Screens.all().reduce(CGRect.null) { $0.union($1.frame) }
        let r = (AX.top(e).window.flatMap { AX.frame($0) }.map { i.frame.intersection($0) } ?? i.frame).intersection(screens)
        let seen = r.width >= 1 && r.height >= 1 ? r : i.frame, part = drag && i.role == "row" ? name(inRow: e)?.intersection(seen) : nil
        let f = part.flatMap { $0.width >= 1 && $0.height >= 1 ? $0 : nil } ?? seen, p = CGPoint(x: f.midX, y: f.midY)
        guard let covered = AX.isCovered(e, at: p, pid) else { throw Fault.timeout("the app did not answer") }
        if covered { throw Fault.covered("something else in the same app is on top of it") }
        return p
    }
    func pointer(_ call: Call) throws -> J {
        try AX.trusted()
        let kind = try call.p.need(try call.p.string("kind"), "kind")
        guard ["move", "click", "double_click", "right_click", "drag", "draw", "scroll"].contains(kind) else { throw Fault.bad("unknown kind '\(kind)'") }
        let line = kind == "draw" ? try call.p.need(try call.p.points("path"), "path") : []
        guard line.allSatisfy(Screens.contains) else { throw Fault.bad("a point of the line is on no screen") }
        let pid: pid_t, p: CGPoint
        if let first = line.first { pid = try Reader.named(call.p); p = first } else if let ref = try call.p.string("ref") {
            let (e, owner, i) = try Things.shared.resolve(ref); pid = owner; p = try middle(e, owner, i, drag: kind == "drag")
        } else { pid = try Reader.named(call.p); p = CGPoint(x: try call.p.need(try call.p.number("x"), "x"), y: try call.p.need(try call.p.number("y"), "y")) }
        let mods = Set(try (try call.p.strings("keys") ?? []).map { k -> KeyModifier in guard let m = KeyModifier.parse(k) else { throw Fault.bad("unknown key '\(k)'") }; return m }), flags = Input.flags(mods)
        var goal: CGPoint?
        if kind == "drag" { goal = CGPoint(x: try call.p.need(try call.p.number("x2"), "x2"), y: try call.p.need(try call.p.number("y2"), "y2")) }
        let lines = try call.p.int("down", 0, -200...200), right = try call.p.int("right", 0, -200...200)
        if kind == "scroll", lines == 0, right == 0 { throw Fault.bad("scroll needs 'down' or 'right' in lines") }
        try mayPoint(call, p, pid)
        if let goal { guard Screens.contains(goal) else { throw Fault.bad("the end point is on no screen") }; if PauseWindow.covers(goal) { try PauseWindow.moveAway(from: goal, and: p) }
            if let o = Guard.owner(at: goal) { try Guard.check(o) }
            // The app that something is dragged into, if it is another one.
            if let into = try call.p.int("to"), Guard.owner(at: goal).map(Int.init) != into { throw Fault.covered("another app is in the way at the end") } }

        let before = CGEvent(source: nil)?.location ?? p
        // Not after a stop: then the mouse is the user's.
        defer { if kind != "move", !call.stopped { pause(30); CGWarpMouseCursorPosition(before); CGAssociateMouseAndMouseCursorPosition(1) } }
        try holding {
            for m in KeyModifier.pressOrder where mods.contains(m) { try down(call, m.keyCode, flags, counts: false); pause(4) }
            try move(call, .mouseMoved, p, flags); pause(35)
            if kind != "move" { try mayPoint(call, p, pid) }             // a tooltip or a window may have come up
            switch kind {
            case "click", "double_click", "right_click":
                let b: CGMouseButton = kind == "right_click" ? .right : .left
                for n in 1...(kind == "double_click" ? 2 : 1) { try hold(call, p, b, clicks: n, flags); pause(25); try letGo(call, p, b, clicks: n, flags); pause(40) }
            case "drag":
                try hold(call, p, .left, clicks: 1, flags, drag: true); pause(80)
                let g = goal ?? p
                for n in 1...24 { let f = CGFloat(n) / 24; try move(call, .leftMouseDragged, CGPoint(x: p.x + (g.x - p.x) * f, y: p.y + (g.y - p.y) * f), flags); pause(12) }
                // Something that leaves the Dock is only removed after a moment, when macOS shows “Remove”.
                for _ in 0..<(Guard.isDock(pid) ? 15 : 1) { pause(100); try call.mayAct() }
                try letGo(call, g, .left, clicks: 1, flags)
            case "draw":
                // Not as a drag: when it is stopped, it ends where it is and doesn't draw back to its beginning.
                try hold(call, p, .left, clicks: 1, flags); pause(40)
                for q in line.dropFirst() { try move(call, .leftMouseDragged, q, flags); pause(6) }
                pause(40); try letGo(call, line[line.count - 1], .left, clicks: 1, flags)
            case "scroll":
                var y = lines, x = right
                while y != 0 || x != 0 {
                    let a = max(-10, min(10, y)), c = max(-10, min(10, x))
                    let e = CGEvent(scrollWheelEvent2Source: source, units: .line, wheelCount: 2, wheel1: Int32(-a), wheel2: Int32(-c), wheel3: 0)
                    e?.location = p; e?.flags = flags
                    try call.mayAct(); call.sent = true; post(e); y -= a; x -= c; pause(16)
                }
            default: break
            }
        }
        return ["status": "done", "via": "input", "x": Int(p.x), "y": Int(p.y)]
    }

    // MARK: the calls

    static func keysCall(_ call: Call) throws -> J {
        try AX.trusted()
        let chord = try call.p.need(try call.p.string("chord"), "chord"), times = try call.p.int("times", 1, 1...100), pid = try Reader.named(call.p)
        try Guard.check(pid)
        try shared.press(call, chord, to: pid, times: times)
        return ["status": "done", "via": "input"]
    }
    static func typeCall(_ call: Call) throws -> J {
        try AX.trusted()
        let text = try call.p.need(try call.p.string("text"), "text"), pid = try Reader.named(call.p)
        guard text.count <= 2000 else { throw Fault.bad("too long to type, use setText") }
        try Guard.check(pid)
        try shared.type(call, text, to: pid)
        return ["status": "done", "via": "input"]
    }
}

enum Clipboard {
    /// macOS keeps one clipboard object for the whole program, and two threads in it at once crash it. So everything that uses
    /// NSPasteboard.general goes through here, one after the other. Even `changeCount` crashed while another thread was writing.
    /// Known limit: Electron uses the same object on the main thread, when the user copies in Isaac's own window. In a test, 40 times
    /// a second beside constant reading crashed too. Reading in a small program of its own would end that.
    /// A read can take long, because macOS may ask the user first. So nobody waits for it without a limit.
    private static let door = NSLock()
    static func alone<T>(within limit: Double = 1, _ work: () throws -> T) throws -> T {
        guard door.lock(before: Date(timeIntervalSinceNow: limit)) else { throw Fault.unavailable("somebody else is using the clipboard right now") }
        defer { door.unlock() }
        return try work()
    }
    typealias Copy = [[NSPasteboard.PasteboardType: Data]]
    static let most = 256 << 20                 // a copied picture of a 6K screen has 81 MB
    /// Everything on the clipboard, or nil if it is too much to put back whole.
    static func copy(_ b: NSPasteboard, most: Int = most) -> Copy? {
        var total = 0, out: Copy = []
        for item in b.pasteboardItems ?? [] {
            var d: [NSPasteboard.PasteboardType: Data] = [:]
            for t in item.types { if let v = item.data(forType: t) { total += v.count; if total > most { return nil }; d[t] = v } }
            if !d.isEmpty { out.append(d) }
        }
        return out
    }
    /// For pasting. Refuses when the user's clipboard could not come back whole, or holds a secret that its owner will clear.
    static func keep(_ b: NSPasteboard) throws -> Copy {
        if isSecret(b) { throw Fault.refused("the clipboard holds something secret, so Isaac leaves it alone") }
        guard let c = copy(b) else { throw Fault.refused("the clipboard holds too much to put it back afterwards") }
        return c
    }
    static func restore(_ b: NSPasteboard, _ c: Copy) {
        b.clearContents()
        b.writeObjects(c.map { d in let i = NSPasteboardItem(); for (t, v) in d { i.setData(v, forType: t) }; return i })
    }
}
