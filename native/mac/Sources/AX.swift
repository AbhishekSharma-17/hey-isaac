// Talking to other apps through Accessibility. The `AX` helpers are from Kelpie (Apache-2.0), changed. See ../NOTICE.
import AppKit
import ApplicationServices

enum AX {
    static let readTimeout: Float = 0.25, actionTimeout: Float = 1.5

    /// The time limit of every question to another app. Without this, elements found inside an app wait 6 seconds each.
    static func prepare() { AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), readTimeout) }

    static func trusted() throws {
        guard AXIsProcessTrusted() else { throw Fault.permission("macOS has not allowed Isaac to control apps yet") }
    }
    static func app(_ pid: pid_t) -> AXUIElement {
        let e = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(e, readTimeout)
        return e
    }
    static func raw(_ e: AXUIElement, _ name: String) -> (CFTypeRef?, AXError) {
        var v: CFTypeRef?
        let err = AXUIElementCopyAttributeValue(e, name as CFString, &v)
        return (err == .success ? v : nil, err)
    }
    static func attr(_ e: AXUIElement, _ name: String) -> CFTypeRef? { raw(e, name).0 }
    static func string(_ e: AXUIElement, _ name: String) -> String? { string(attr(e, name)) }
    static func bool(_ e: AXUIElement, _ name: String) -> Bool? { (attr(e, name) as? NSNumber)?.boolValue }
    static func element(_ e: AXUIElement, _ name: String) -> AXUIElement? { element(attr(e, name)) }
    static func elements(_ e: AXUIElement, _ name: String) -> [AXUIElement] { elements(attr(e, name)) }
    static func elements(_ v: CFTypeRef?) -> [AXUIElement] {
        guard let v, CFGetTypeID(v) == CFArrayGetTypeID() else { return [] }
        return (v as! [CFTypeRef]).compactMap { element($0) }
    }
    static func element(_ v: CFTypeRef?) -> AXUIElement? {
        guard let v, CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }
        return (v as! AXUIElement)
    }
    static func string(_ v: CFTypeRef?) -> String? {
        guard let v else { return nil }
        switch CFGetTypeID(v) {
        case CFStringGetTypeID(): return (v as! String)
        case CFAttributedStringGetTypeID(): return (v as! NSAttributedString).string
        case CFURLGetTypeID(): return (v as! URL).absoluteString
        default: return nil
        }
    }
    static func rect(_ position: CFTypeRef?, _ size: CFTypeRef?) -> CGRect? {
        guard let position, let size, CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
        var p = CGPoint.zero, s = CGSize.zero
        guard AXValueGetValue(position as! AXValue, .cgPoint, &p), AXValueGetValue(size as! AXValue, .cgSize, &s), p.x.isFinite, p.y.isFinite, s.width.isFinite, s.height.isFinite else { return nil }
        return CGRect(origin: p, size: s)
    }
    static func frame(_ e: AXUIElement) -> CGRect? { rect(attr(e, kAXPositionAttribute), attr(e, kAXSizeAttribute)) }
    static func pid(_ e: AXUIElement) -> pid_t { var p: pid_t = 0; AXUIElementGetPid(e, &p); return p }
    static func actions(_ e: AXUIElement) -> [String] {
        var names: CFArray?
        guard AXUIElementCopyActionNames(e, &names) == .success else { return [] }
        return names as? [String] ?? []
    }
    static func settable(_ e: AXUIElement, _ name: String) -> Bool {
        var s: DarwinBoolean = false
        return AXUIElementIsAttributeSettable(e, name as CFString, &s) == .success && s.boolValue
    }
    /// Several values with one question. Missing ones come back as nil.
    static func many(_ e: AXUIElement, _ names: [String]) -> ([CFTypeRef?], AXError) {
        var out: CFArray?
        let err = AXUIElementCopyMultipleAttributeValues(e, names as CFArray, AXCopyMultipleAttributeOptions(), &out)
        guard err == .success, let a = out as? [AnyObject], a.count == names.count else { return (Array(repeating: nil, count: names.count), err) }
        return (a.map { v in CFGetTypeID(v) == AXValueGetTypeID() && AXValueGetType(v as! AXValue) == .axError && !failed(v) ? nil : v as CFTypeRef }, .success)
    }
    /// In an answer of `many`: this value exists, but the app did not give it.
    static func failed(_ v: CFTypeRef?) -> Bool {
        guard let v, CFGetTypeID(v) == AXValueGetTypeID(), AXValueGetType(v as! AXValue) == .axError else { return false }
        var e = AXError.success; AXValueGetValue(v as! AXValue, .axError, &e)
        return ![.noValue, .attributeUnsupported, .notImplemented].contains(e)
    }
    static func inside(_ e: AXUIElement, _ outer: AXUIElement, steps: Int = 40) -> Bool {
        var at: AXUIElement? = e
        for _ in 0..<steps { guard let c = at else { return false }; if CFEqual(c, outer) { return true }; at = element(c, kAXParentAttribute) }
        return false
    }
    /// The window or sheet something is in. A sheet counts as its own, AXWindow would name the window below it.
    static func top(_ e: AXUIElement) -> (window: AXUIElement?, busy: Bool) {
        let (role, bad) = raw(e, kAXRoleAttribute); if bad == .cannotComplete { return (nil, true) }
        if ["AXWindow", "AXSheet"].contains(string(role)) { return (e, false) }
        for a in [kAXTopLevelUIElementAttribute, kAXWindowAttribute] {
            let (v, err) = raw(e, a); if err == .cannotComplete { return (nil, true) }
            if let w = element(v) { return (w, false) }
        }
        return (nil, false)
    }
    /// Whether something else of the same app lies on top of `e` at this point. Asks that app only, never the whole system, which could end at one of our own windows.
    /// nil: the app does not answer, so nobody knows.
    /// Known limit: a page can lay something without name or role on top. Then the answer can be a big box around both, and that counts as free.
    /// sure: "free" only if the app named `e` or something in it there. A box around `e`, or nothing, is nil. Not in a browser's own bar, see below.
    static func isCovered(_ e: AXUIElement, at p: CGPoint, _ pid: pid_t, tries: Int = 20, sure: Bool = false) -> Bool? {
        var busy = false
        func hit() -> AXUIElement? {
            var h: AXUIElement?; let r = AXUIElementCopyElementAtPosition(app(pid), Float(p.x), Float(p.y), &h)
            if r == .cannotComplete { busy = true }
            return r == .success ? h : nil
        }
        func other(_ h: AXUIElement?) -> Bool? {
            guard let h else { return sure ? nil : false }
            if inside(h, e) { return false }
            return inside(e, h, steps: 4) ? (sure ? nil : false) : true
        }
        let end = ticks() + 0.5, first = hit(); if busy { return nil }
        if Reader.kind(pid) == .native { return other(first) }
        var at: AXUIElement? = e, page = false
        while let c = at, !page {
            if ticks() > end { return nil }
            let (role, err) = raw(c, kAXRoleAttribute); if err == .cannotComplete { return nil }
            page = string(role) == "AXWebArea"
            let (up, bad) = raw(c, kAXParentAttribute); if bad == .cannotComplete { return nil }
            at = element(up)
        }
        // In a browser's own bar an empty layer lies over the tabs. Only another window can cover something there, such as a question about a permission.
        if !page {
            guard let first else { return sure ? nil : false }
            let (a, b) = (top(first), top(e)); if a.busy || b.busy { return nil }
            if sure, a.window == nil || b.window == nil { return nil }
            return a.window != nil && b.window != nil && !CFEqual(a.window, b.window)
        }
        // Chrome's first answer is a guess from the outlines, wrong in both directions. The exact one follows, measured 2 to 17 ms later. If nothing changes, the guess was right.
        var now = first, asked = 0
        while asked < tries {
            if ticks() > end { if asked < 5 { return nil }; break }
            pause(4); now = hit(); asked += 1
            if busy { return nil }
            if let a = first, let b = now, !CFEqual(a, b) { break }
        }
        // "Covered" stops a click, so it has to stay that way.
        for ms in [10, 20, 40] {
            let o = other(now); if o != true { return o }
            if ticks() > end { return true }
            pause(ms); now = hit() ?? now; if busy { return nil }
        }
        return other(now)
    }
    static func name(_ e: AXError) -> String {
        switch e {
        case .cannotComplete: return "the app did not answer"
        case .invalidUIElement: return "it is gone"
        case .actionUnsupported, .attributeUnsupported, .notImplemented: return "the app does not offer this"
        case .apiDisabled: return "macOS has not allowed it"
        default: return "error \(e.rawValue)"
        }
    }
}

/// Isaac's own windows and the apps it never touches.
enum Guard {
    static func isUs(_ pid: pid_t) -> Bool { pid == getpid() }

    /// Asking our own windows from a worker thread is what crashed Opensky. So no question ever goes to ourselves.
    static func check(_ pid: pid_t) throws {
        if isUs(pid) { throw Fault.refused("this is Isaac's own window") }
        let app = NSRunningApplication(processIdentifier: pid), bundle = app?.bundleIdentifier
        var titles: [String]? = []
        if let b = bundle?.lowercased(), FloorRules.settingsBundleIds.contains(b) {
            // The protected pages are known by their English titles only, so in other languages all of System Settings is off limits.
            titles = Locale.preferredLanguages.first?.hasPrefix("en") == true ? settingsTitles(pid) : nil
        }
        if let why = FloorRules.verdict(FloorTarget(bundleId: bundle, processName: app?.localizedName, executableName: program(pid), windowTitles: titles)) { throw Fault.refused(why) }
    }
    private static func known(_ pid: pid_t) -> FloorTarget {
        let app = NSRunningApplication(processIdentifier: pid)
        return FloorTarget(bundleId: app?.bundleIdentifier, processName: app?.localizedName, executableName: program(pid), windowTitles: [])
    }
    static func isPrivate(_ pid: pid_t) -> Bool { FloorRules.verdict(known(pid)) != nil }          // for pictures: password managers and the system's login windows
    private static func settingsTitles(_ pid: pid_t) -> [String]? {
        let (v, err) = AX.raw(AX.app(pid), kAXWindowsAttribute)
        if err != .success && err != .noValue { return nil }
        var titles: [String] = []
        for w in AX.elements(v) {
            let (t, e) = AX.raw(w, kAXTitleAttribute)
            if e == .cannotComplete { return nil }
            if let s = AX.string(t) { titles.append(s) }
        }
        return titles
    }
    static func program(_ pid: pid_t) -> String? { path(pid).map { ($0 as NSString).lastPathComponent } }
    private static func path(_ pid: pid_t) -> String? {
        var b = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        return proc_pidpath(pid, &b, UInt32(b.count)) > 0 ? String(cString: b) : nil
    }
    /// A helper inside the Dock shows its menus. For everybody they are the Dock's, and the Dock is also who tells what is in them.
    private static func shownBy(_ pid: pid_t) -> pid_t {
        guard path(pid)?.hasPrefix("/System/Library/CoreServices/Dock.app/Contents/XPCServices/") == true else { return pid }
        return NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock").first?.processIdentifier ?? pid
    }

    /// Something holds the keyboard secretly: a password box of this app, or a password manager. Asks no app.
    static func secretInput(_ pid: pid_t) -> Bool {
        guard let d = CGSessionCopyCurrentDictionary() as? J, let owner = (d["kCGSSessionSecureInputPID"] as? NSNumber)?.int32Value, owner > 0 else { return false }
        return owner == pid || isPrivate(owner)
    }
    /// No answer is an error, never "no password box".
    static func passwordActive(for pid: pid_t) throws -> Bool {
        if secretInput(pid) { return true }
        guard !isUs(pid) else { return false }
        let silent = Fault.timeout("the app did not say where the cursor is")
        var (v, err) = AX.raw(AX.app(pid), kAXFocusedUIElementAttribute)
        if err == .cannotComplete { (v, err) = AX.raw(AX.app(pid), kAXFocusedUIElementAttribute) }
        if err == .cannotComplete { throw silent }
        guard let f = AX.element(v) else { return false }
        let (s, e) = AX.raw(f, kAXSubroleAttribute)
        if e == .cannotComplete { throw silent }
        return AX.string(s) == "AXSecureTextField" || SignIn.shared.isFilled(f, pid)
    }
    /// A panel of another app that has the keyboard, such as Spotlight, while `pid` still counts as the app in front, also for macOS.
    /// Such an app says that it is in front and has a focused window. A macOS question that only waits does not.
    static func panelOnTop(of pid: pid_t) -> Bool { panel(over: pid) != nil }
    static func panel(over pid: pid_t) -> pid_t? {
        Set(windows().filter { $0.layer > 0 && $0.pid != pid && !isUs($0.pid) }.map(\.pid)).first { p in
            let app = AX.app(p)
            return AX.bool(app, kAXFrontmostAttribute) == true && AX.element(app, kAXFocusedWindowAttribute) != nil
        }
    }
    /// Windows that never belong in a picture, as far as they can be seen. An icon in the menu bar is no window.
    static func privateWindows() -> [Window] {
        var known: [pid_t: Bool] = [:], above: [CGRect] = [], out: [Window] = []
        for w in windows() {
            let secret = known[w.pid] ?? isPrivate(w.pid); known[w.pid] = secret
            if secret { if !(w.layer >= 20 && w.frame.height < 60), !above.contains(where: { $0.contains(w.frame) }) { out.append(w) } }
            else if w.layer == 0, !isUs(w.pid) { above.append(w.frame) }
        }
        return out
    }

    struct Window { let pid: pid_t, frame: CGRect, layer: Int, id: CGWindowID, title: String }
    /// The windows on the screen, front to back, without the mouse pointer, which macOS sometimes lists too: it would be "in the way" of every click.
    /// Comes from the window server, so no app is asked.
    static func windows() -> [Window] {
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [J] ?? []
        var owners: [pid_t: pid_t] = [:]
        return list.compactMap { w in
            guard let b = w[kCGWindowBounds as String] as? NSDictionary, let r = CGRect(dictionaryRepresentation: b), let pid = w[kCGWindowOwnerPID as String] as? NSNumber,
                  (w[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1 > 0.01,
                  (w[kCGWindowLayer as String] as? NSNumber)?.int32Value != CGWindowLevelForKey(.cursorWindow) else { return nil }
            let owner = owners[pid.int32Value] ?? shownBy(pid.int32Value); owners[pid.int32Value] = owner
            return Window(pid: owner, frame: r, layer: (w[kCGWindowLayer as String] as? NSNumber)?.intValue ?? 0,
                          id: (w[kCGWindowNumber as String] as? NSNumber)?.uint32Value ?? 0, title: w[kCGWindowName as String] as? String ?? "")
        }
    }
    /// The number macOS gives this window. nil when there is none like it, or more than one.
    static func id(of frame: CGRect, title: String, _ pid: pid_t) -> Int? {
        let alike = windows().filter { w in w.pid == pid && zip([w.frame.minX, w.frame.minY, w.frame.width, w.frame.height], [frame.minX, frame.minY, frame.width, frame.height]).allSatisfy { abs($0 - $1) <= 1 } }
        let named = alike.filter { !$0.title.isEmpty && $0.title == title }
        return [alike, named].first { $0.count == 1 }.map { Int($0[0].id) }
    }
    /// The window server and the Dock keep see-through windows over a whole screen. One of the Notification Center could show something.
    static func isClear(_ w: Window) -> Bool {
        w.layer >= 20 && !isUs(w.pid) && Screens.all().contains { w.frame.insetBy(dx: -1, dy: -1).contains($0.frame) }
            && ["Dock", "WindowServer"].contains(program(w.pid) ?? "WindowServer")
    }
    private static let glassLock = NSLock()
    private static var glassKnown: [CGWindowID: (isGlass: Bool, until: Double)] = [:]
    /// A see-through window of any program that lies over a whole other window. Its picture tells, and that is asked only every few seconds.
    static func isGlass(_ w: Window, in all: [Window]) -> Bool {
        guard !isUs(w.pid), let at = all.firstIndex(where: { $0.id == w.id }) else { return false }
        // Two normal windows of different apps are simply behind each other.
        let isOver = all[(at + 1)...].contains { $0.layer == 0 && (w.layer > 0 || $0.pid == w.pid) && w.frame.insetBy(dx: -1, dy: -1).contains($0.frame) }
        guard isOver else { return false }
        glassLock.lock(); let known = glassKnown[w.id]; glassLock.unlock()
        if let known, known.until > ticks() { return known.isGlass }
        let found = Picture.isEmpty(w.id, until: ticks() + 0.6) ?? false
        glassLock.lock(); defer { glassLock.unlock() }
        if glassKnown.count > 100 { glassKnown = [:] }
        glassKnown[w.id] = (found, ticks() + (found ? 3 : 10))
        return found
    }
    /// While one notification shows, the Notification Center has a see-through window over the whole screen. Only the part with
    /// its cards hides something. nil: another window, or it did not say for sure, so the whole one counts. No words are read.
    static func cards(_ w: Window) -> CGRect? {
        guard w.layer >= 20, program(w.pid) == "NotificationCenter", Screens.all().contains(where: { w.frame.insetBy(dx: -1, dy: -1).contains($0.frame) }) else { return nil }
        var left = AX.elements(AX.app(w.pid), kAXWindowsAttribute).filter { AX.frame($0) == w.frame }, seen = 0, all = CGRect.null; let end = ticks() + 0.3
        while let e = left.popLast() {
            seen += 1; guard seen <= 200, ticks() < end else { return nil }
            let (v, err) = AX.many(e, [kAXRoleAttribute, kAXSubroleAttribute, kAXChildrenAttribute]); guard err == .success, let role = AX.string(v[0]), let f = AX.frame(e) else { return nil }
            let inside = AX.elements(v[2]), isCard = AX.string(v[1])?.hasPrefix("AXNotificationCenter") == true
            if !inside.isEmpty, !isCard, ["AXWindow", "AXGroup", "AXScrollArea"].contains(role) { left += inside } else if !f.isEmpty { all = all.union(f) }
        }
        return all.isNull ? nil : all.insetBy(dx: -12, dy: -12).intersection(w.frame) // the shadow and the button at the corner
    }
    static func isDock(_ pid: pid_t) -> Bool { NSRunningApplication(processIdentifier: pid)?.bundleIdentifier == "com.apple.dock" }
    /// The list of what is in the Dock. Its frame is the part of the screen that the Dock takes.
    static func dock(_ pid: pid_t) -> AXUIElement? { AX.elements(AX.app(pid), kAXChildrenAttribute).first }
    private static let glass = ["WindowServer", "Control Center", "ControlCenter", "SystemUIServer"]
    /// Whose window a click at this point would reach.
    static func owner(at p: CGPoint) -> pid_t? {
        let screen = Screens.all().first { $0.frame.contains(p) }?.frame ?? .zero
        let all = windows()
        return all.first { w in
            guard w.frame.contains(p) else { return false }
            // Isaac's cursor and its marks lie on a window over the whole screen that lets every click through.
            if isUs(w.pid) { return !(w.layer > 0 && w.frame.width >= screen.width && w.frame.height >= screen.height * 0.9) }
            // The window server and the Dock keep see-through windows over the whole screen. The Dock itself is only a part of its one.
            guard w.layer >= 20, w.frame.insetBy(dx: -1, dy: -1).contains(screen) else { return !isGlass(w, in: all) }
            let name = program(w.pid) ?? "WindowServer"
            if name == "Dock" { return dock(w.pid).flatMap { AX.frame($0) }?.contains(p) ?? false }
            if name == "NotificationCenter" { return cards(w)?.contains(p) ?? true }
            return !glass.contains(name) && !isGlass(w, in: all)
        }?.pid
    }
}

enum Screens {
    static func all() -> [(id: CGDirectDisplayID, frame: CGRect)] {
        var ids = [CGDirectDisplayID](repeating: 0, count: 32), n: UInt32 = 0
        guard CGGetActiveDisplayList(32, &ids, &n) == .success else { return [] }
        return ids.prefix(Int(n)).map { ($0, CGDisplayBounds($0)) }
    }
    static func contains(_ p: CGPoint) -> Bool { all().contains { $0.frame.contains(p) } }
    static func shows(_ r: CGRect) -> Bool { all().contains { $0.frame.intersects(r) } }
}

/// Keeps found things, so JavaScript can hold a short text such as "e12-4f2a" instead.
final class Things {
    static let shared = Things()
    struct Thing { let element: AXUIElement, pid: pid_t, row: AXUIElement? }
    private let lock = NSLock()
    private var byId: [Int: Thing] = [:], byHash: [UInt: [Int]] = [:], next = 1

    /// The same thing keeps its number. The part after the dash changes when its role or name changes, or the name of the row it is in:
    /// lists use the same "Delete" button again for another row. A window goes in without its name, because titles change all the time.
    func ref(_ e: AXUIElement, pid: pid_t, role: String, name: String, row: (element: AXUIElement, name: String)? = nil) -> String {
        let print = Things.print(role, name, row?.name), h = CFHash(e)
        lock.lock(); defer { lock.unlock() }
        if let id = byHash[h]?.first(where: { byId[$0].map { CFEqual($0.element, e) } ?? false }) {
            byId[id] = Thing(element: e, pid: pid, row: row?.element)
            return "e\(id)-\(print)"
        }
        if byId.count > 20_000 { for id in byId.keys.sorted().prefix(5000) { forget(id) } }
        let id = next; next += 1
        byId[id] = Thing(element: e, pid: pid, row: row?.element); byHash[h, default: []].append(id)
        return "e\(id)-\(print)"
    }
    private func forget(_ id: Int) {
        guard let t = byId.removeValue(forKey: id) else { return }
        let h = CFHash(t.element); byHash[h]?.removeAll { $0 == id }
        if byHash[h]?.isEmpty == true { byHash[h] = nil }
    }
    private static func print(_ role: String, _ name: String, _ row: String?) -> String {
        var h: UInt32 = 2166136261                       // FNV-1a, short and the same on every start
        for b in (role + "|" + name + (row.map { "|" + $0 } ?? "")).utf8 { h = (h ^ UInt32(b)) &* 16777619 }
        return String(h, radix: 16)
    }
    private func parse(_ ref: String) throws -> (Int, String) {
        let parts = ref.split(separator: "-", maxSplits: 1)
        guard parts.count == 2, parts[0].first == "e", let id = Int(parts[0].dropFirst()) else { throw Fault.bad("'ref' is not one of Isaac's") }
        return (id, String(parts[1]))
    }
    func pid(_ ref: String) throws -> pid_t {
        let (id, _) = try parse(ref)
        lock.lock(); defer { lock.unlock() }
        guard let t = byId[id] else { throw Fault.stale("this is no longer known, read the window again") }
        return t.pid
    }
    /// Finds it again and makes sure that it is still the same.
    func resolve(_ ref: String) throws -> (AXUIElement, pid_t, Info) {
        let (id, print) = try parse(ref)
        lock.lock(); let t = byId[id]; lock.unlock()
        guard let t else { throw Fault.stale("this is no longer known, read the window again") }
        try Guard.check(t.pid)
        let i = Info.read(t.element)
        if i.error == .cannotComplete { throw Fault.timeout("the app did not answer") }
        if i.error != .success { throw Fault.stale("this is gone, read the window again") }
        let row = t.row.map { Info.read($0) }
        if row?.error == .cannotComplete { throw Fault.timeout("the app did not answer") }
        guard Things.print(i.role, i.ax == "AXWindow" ? "" : i.name, row?.name) == print else { throw Fault.stale("this has changed, read the window again") }
        return (t.element, t.pid, i)
    }
}
