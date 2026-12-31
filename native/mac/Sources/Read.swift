// Reading a window: its controls with name, state and place. Never what is in a text box, only whether it is filled.
import AppKit
import ApplicationServices

/// One element, read with one question.
struct Info {
    static let wanted = [kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXTitleUIElementAttribute, kAXHelpAttribute,
                         kAXPlaceholderValueAttribute, kAXEnabledAttribute, kAXFocusedAttribute, kAXSelectedAttribute, kAXPositionAttribute, kAXSizeAttribute,
                         kAXExpandedAttribute, kAXChildrenAttribute]
    static let textRoles: Set<String> = ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField", "AXDateField", "AXTimeField"]
    static let windowButtons = ["AXCloseButton": "Close window", "AXMinimizeButton": "Minimise window", "AXZoomButton": "Zoom window", "AXFullScreenButton": "Full screen"]
    var error = AXError.success
    var role = "", ax = "", subrole = "", name = "", frame = CGRect.zero
    var enabled = true, focused = false, selected: Bool?, expanded: Bool?
    var children: [AXUIElement] = [], unread = false             // something about it was asked and not told
    var kindless = false                                         // it exists, but the app fails to say of what kind it is
    /// Only a text box can turn out to be one for passwords. What lies in anything else is read by itself. A web page can call anything by any name.
    func isUnread(web: Bool) -> Bool { unread || kindless && (web || isBox) }
    var filledIn = false                                         // Isaac put a password into it, so it stays a password box even when the page shows it
    var secure: Bool { subrole == "AXSecureTextField" || ax == "AXSecureTextField" || filledIn }
    var isBox: Bool { Info.textRoles.contains(ax) || secure }

    static func clean(_ s: String?, _ max: Int = 96) -> String {
        guard let s else { return "" }
        let plain = String(String.UnicodeScalarView(s.unicodeScalars.filter { !(0xE000...0xF8FF).contains($0.value) && $0.value != 0x200B && $0.value != 0xFFFC }))
        let one = plain.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        return one.count > max ? String(one.prefix(max - 1)) + "…" : one
    }

    static func read(_ e: AXUIElement) -> Info {
        var i = Info()
        let (v, err) = AX.many(e, wanted)
        i.error = err
        guard err == .success else { return i }
        i.ax = AX.string(v[0]) ?? ""; i.subrole = AX.string(v[1]) ?? ""
        if i.ax.isEmpty { i.error = .invalidUIElement; return i }
        i.enabled = (v[7] as? NSNumber)?.boolValue ?? true; i.focused = (v[8] as? NSNumber)?.boolValue ?? false
        i.selected = (v[9] as? NSNumber)?.boolValue; i.expanded = (v[12] as? NSNumber)?.boolValue
        i.frame = AX.rect(v[10], v[11]) ?? .zero
        i.children = AX.elements(v[13]); i.unread = [10, 11, 13].contains { AX.failed(v[$0]) }; i.kindless = AX.failed(v[1])        // its place, what is in it, or whether it is a password box
        if i.isBox { i.filledIn = SignIn.shared.isFilled(e) }
        i.role = plainRole(i)
        i.name = clean(AX.string(v[2]))
        if i.name.isEmpty { i.name = clean(AX.string(v[3])) }
        if i.name.isEmpty, let n = windowButtons[i.subrole] { i.name = n }
        if i.name.isEmpty, let label = AX.element(v[4]) { i.name = clean(AX.string(label, kAXValueAttribute) ?? AX.string(label, kAXTitleAttribute)) }
        if i.name.isEmpty { i.name = clean(AX.string(v[6])) }
        if i.name.isEmpty { i.name = clean(AX.string(v[5])) }
        // A box is never named after what was typed into it, so its children stay unread.
        if i.name.isEmpty, !i.isBox, !i.role.isEmpty { i.name = clean(text(inside: i.children, limit: i.role == "row" ? 14 : 5)) }
        return i
    }

    /// In Finder's lists, a file name is a text field too, and it says that it can be written. But it can't take the cursor, and every real box can.
    static func isLabel(_ e: AXUIElement, ax: String, focused: Bool, enabled: Bool) -> Bool { ax == "AXTextField" && !focused && enabled && !AX.settable(e, kAXFocusedAttribute) }
    /// The visible words inside a button or a row, never the contents of a box.
    fileprivate static func text(inside kids: [AXUIElement], limit: Int) -> String {
        var queue = kids, n = 0, words: [String] = []
        while !queue.isEmpty, n < limit, words.joined(separator: " ").count < 96 {
            let e = queue.removeFirst(); n += 1
            let (v, err) = AX.many(e, [kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXFocusedAttribute, kAXChildrenAttribute, kAXEnabledAttribute])
            guard err == .success, let role = AX.string(v[0]) else { continue }
            let box = textRoles.contains(role) || AX.string(v[1]) == "AXSecureTextField"
            if box, limit <= 5 || AX.string(v[1]) == "AXSecureTextField" || !isLabel(e, ax: role, focused: (v[4] as? NSNumber)?.boolValue ?? false, enabled: (v[6] as? NSNumber)?.boolValue ?? true) { continue }
            var t = clean(AX.string(v[2])); if t.isEmpty { t = clean(AX.string(v[3])) }
            if t.isEmpty, role == "AXStaticText" || box { t = clean(AX.string(e, kAXValueAttribute)) }
            if !t.isEmpty { if !words.contains(t) { words.append(t) } } else if !box { queue += AX.elements(v[5]) }
        }
        return words.joined(separator: " ")
    }

    /// A short everyday word for the kind of control, or "" for things that are not controls.
    static func plainRole(_ i: Info) -> String {
        if i.secure { return "password box" }
        switch i.subrole {
        case "AXTabButton": return "tab"
        case "AXSearchField": return "search box"
        case "AXSwitch": return "switch"
        case "AXToggle": return "switch"
        default: break
        }
        switch i.ax {
        case "AXButton": return "button"
        case "AXLink": return "link"
        case "AXTextField", "AXTextArea", "AXDateField", "AXTimeField": return "text box"
        case "AXSearchField": return "search box"
        case "AXComboBox": return "combo box"
        case "AXCheckBox": return "checkbox"
        case "AXRadioButton": return "radio button"
        case "AXPopUpButton", "AXMenuButton": return "menu button"
        case "AXMenuItem": return "menu item"
        case "AXSlider": return "slider"
        case "AXIncrementor", "AXStepper": return "stepper"
        case "AXDisclosureTriangle": return "disclosure"
        case "AXSwitch", "AXToggle": return "switch"
        case "AXTab", "AXTabButton": return "tab"
        case "AXColorWell": return "color"
        case "AXRow": return "row"
        case "AXDockItem": return "item"
        case "AXHeading", "AXStaticText", "AXWebArea": return ""
        default: return ""
        }
    }
}

enum Reader {
    static let skipped: Set<String> = ["AXScrollBar", "AXValueIndicator", "AXGrowArea", "AXMatte", "AXRuler", "AXRulerMarker", "AXSplitter", "AXMenuBar", "AXExtrasMenuBar",
                                       "AXColumn"]      // its cells are in the rows already

    /// For everything that acts: never "whatever is in front", because the user may just have switched.
    static func named(_ p: Params) throws -> pid_t { _ = try p.need(try p.int("app"), "app"); return try target(p) }
    static func target(_ p: Params) throws -> pid_t {
        if let n = try p.int("app") { guard n > 0 else { throw Fault.bad("'app' must be a process number") }; return pid_t(n) }
        guard let f = Apps.front() else { throw Fault.missing("no app is in front") }
        return f
    }
    static func about(_ pid: pid_t) -> J {
        let a = NSRunningApplication(processIdentifier: pid)
        return ["pid": Int(pid), "name": a?.localizedName ?? Guard.program(pid) ?? "", "bundle": a?.bundleIdentifier ?? ""]
    }
    /// The one that the app works in, or the one that lies exactly there.
    static func window(_ pid: pid_t, at place: CGRect?) throws -> AXUIElement {
        guard let place else { return try window(pid) }
        let near = { (r: CGRect) in max(abs(r.minX - place.minX), abs(r.minY - place.minY), abs(r.width - place.width), abs(r.height - place.height)) <= 2 }
        guard let w = AX.elements(AX.app(pid), kAXWindowsAttribute).first(where: { AX.frame($0).map(near) ?? false }) else { throw Fault.missing("the app has no window there") }
        return w
    }
    static func window(_ pid: pid_t) throws -> AXUIElement {
        let app = AX.app(pid); var (v, err) = AX.raw(app, kAXFocusedWindowAttribute)
        if err == .cannotComplete { (v, err) = AX.raw(app, kAXFocusedWindowAttribute) } // an app is silent for 0.25 s while a dialog closes
        if err == .cannotComplete { throw Fault.timeout("the app did not answer") }
        if err == .apiDisabled { throw Fault.permission("macOS has not allowed Isaac to control this app") }
        if let w = AX.element(v) ?? AX.element(app, kAXMainWindowAttribute) ?? AX.elements(app, kAXWindowsAttribute).first { return w }
        // The Dock has no window, only the list of what is in it.
        if Guard.isDock(pid), let list = Guard.dock(pid) { return list }
        throw Fault.missing("the app has no open window")
    }

    // MARK: the two switches for Chrome and Electron-like apps

    private static let lock = NSLock()
    // Did not work, so not again for a while: 2 s, 4 s and so on up to 30 s. A Chrome that just started takes only the second try.
    private static var asleep: [pid_t: (start: Date, until: Double, wait: Double)] = [:]
    private static var woken: [pid_t: Date] = [:]             // with the app's start time, because process numbers come back
    enum Kind { case native, electron, chromium }
    static func kind(_ pid: pid_t) -> Kind {
        guard let app = NSRunningApplication(processIdentifier: pid)?.bundleURL else { return .native }
        let folder = app.appendingPathComponent("Contents/Frameworks"), names = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        if names.contains("Electron Framework.framework") { return .electron }
        return names.contains { $0.hasSuffix(".framework") && FileManager.default.fileExists(atPath: folder.appendingPathComponent("\($0)/Resources/icudtl.dat").path) } ? .chromium : .native
    }
    /// An extension's own page. Many put one into every web page, such as the list of a password manager, so it is never looked into.
    static func isAddOn(_ url: String?) -> Bool { url?.range(of: "^[a-z-]+-extension:", options: [.regularExpression, .caseInsensitive]) != nil }
    static func webArea(_ root: AXUIElement, max: Int = 1500) -> AXUIElement? {
        var q = [root], i = 0; let end = ticks() + 0.4
        while i < q.count, i < max, ticks() < end {
            let (v, _) = AX.many(q[i], [kAXRoleAttribute, kAXChildrenAttribute]); i += 1
            if AX.string(v[0]) == "AXWebArea" { return q[i - 1] }
            q += AX.elements(v[1])
        }
        return nil
    }
    /// These apps build their list of controls only after being asked. Their answer to the switch can be an error although
    /// it worked, so only the result counts. Returns true if it had to wait.
    static func wake(_ pid: pid_t, _ call: Call, limit: Double = 3) -> Bool {
        let kind = kind(pid); guard kind != .native else { return false }
        let start = NSRunningApplication(processIdentifier: pid)?.launchDate ?? .distantPast
        lock.lock(); let known = woken[pid] == start || asleep[pid].map { $0.start == start && $0.until > ticks() } ?? false; lock.unlock()
        // The system's window for choosing a file has no page to wait for.
        if known || (try? window(pid)).flatMap(choosing) != nil { return false }
        let app = AX.app(pid), end = ticks() + min(limit, call.left - 0.5)
        func shows() -> Bool { (try? window(pid)).flatMap { webArea($0) }.map { !AX.elements($0, kAXChildrenAttribute).isEmpty } ?? false }
        var ok = shows(); if ok { note(pid, start); return false }
        let switches = kind == .electron ? ["AXManualAccessibility", "AXEnhancedUserInterface"] : ["AXEnhancedUserInterface", "AXManualAccessibility"]
        for (n, s) in switches.enumerated() where !ok {
            AXUIElementSetAttributeValue(app, s as CFString, kCFBooleanTrue)
            let until = n == 0 ? ticks() + (end - ticks()) * 0.8 : end
            while !ok, ticks() < until { pause(100); ok = shows() }
        }
        if ok { note(pid, start) } else { lock.lock(); let wait = asleep[pid].flatMap { $0.start == start ? Swift.min($0.wait * 2, 30) : nil } ?? 2; asleep[pid] = (start, ticks() + wait, wait); lock.unlock() }
        return true
    }
    private static func note(_ pid: pid_t, _ start: Date) { lock.lock(); woken[pid] = start; lock.unlock() }

    // MARK: the list

    private struct Found { var info: Info, ref: String, element: AXUIElement, row: String? = nil, filled: Bool? = nil, value: String? = nil, near: String? = nil, beside: String? = nil, covered: Bool? = nil, web = false, id: String? = nil, inPage = false }
    private struct Words { let text: String, frame: CGRect }
    private struct Page { let url: String?, frame: CGRect, empty: Bool, closed: Bool }
    /// Lies outside the window, but something in it can reach back.
    private struct Outside { let element: AXUIElement, info: Info, row: (element: AXUIElement, name: String)?, web: Bool }
    private final class Walk {
        var known = Set<AXUIElement>(), found: [Found] = [], words: [Words] = [], seen = 0, slow = 0, full = true, why: String?
        var missed: String?                                         // left out, although the rest was read
        var outside: [Outside] = [], pages: [Page] = []
        let view: CGRect, end: Double, max: Int, pid: pid_t, web: Bool
        var enough: () -> Bool = { false }                          // somebody needs the time for something else
        init(view: CGRect, end: Double, max: Int, pid: pid_t) { self.view = view; self.end = end; self.max = max; self.pid = pid; web = Reader.kind(pid) != .native }
        func stop(_ w: String) { full = false; if why == nil { why = w } }
    }

    static func read(_ call: Call) throws -> J {
        try AX.trusted()
        let pid = try target(call.p); try Guard.check(pid)
        let max = try call.p.int("max", 150, 1...1000), budget = try call.p.int("budgetMs", 250, 20...4000), wantTexts = try call.p.bool("texts") ?? false, asked = (try? call.p.strings("covered")) ?? nil
        let wantCovered = asked == nil ? try call.p.bool("covered") ?? false : false
        if let asked, asked.count > 20 { throw Fault.bad("'covered' takes at most 20 at once") }
        let waited = wake(pid, call), t0 = ticks()
        let w = try window(pid, at: try call.p.rect("at")), about = Info.read(w)
        if about.error != .success { throw Fault.timeout("the app did not answer") }
        let screens = Screens.all().reduce(CGRect.null) { $0.union($1.frame) }
        let shown = Guard.isDock(pid) ? screens : about.frame.intersection(screens)       // its menus open above it
        let walk = Walk(view: shown.isNull ? about.frame : shown, end: min(t0 + Double(budget) / 1000, call.deadline - 0.3), max: max, pid: pid)
        // An open menu is not part of the window.
        let (parts, noParts) = AX.raw(AX.app(pid), kAXChildrenAttribute); if noParts == .cannotComplete { walk.missed = "slow" }
        for m in AX.elements(parts).prefix(12) {
            let (role, err) = AX.raw(m, kAXRoleAttribute); if err == .cannotComplete { walk.missed = "slow" }
            if AX.string(role) == "AXMenu" { visit(m, walk, 0, row: nil, menu: true, web: walk.web) }
        }
        visit(w, walk, 0, row: nil, menu: false, web: walk.web)
        lookOutside(walk)
        if walk.seen <= 1, walk.slow > 0 { throw Fault.timeout("the app stopped answering") }
        dropWrappers(walk); nameByNeighbours(walk)
        if wantCovered { findCovered(walk) }
        if let asked { check(asked, walk, until: call.deadline - 0.4) }
        let (button, silent) = AX.raw(w, kAXDefaultButtonAttribute)
        // Panels don't tell theirs, but the button has a fixed name inside.
        let manner = Guard.isDock(pid) ? (modal: false, panel: false) : self.manner(w); if manner.modal == nil { walk.missed = "slow" }
        let enter = AX.element(button) ?? (manner.panel ? walk.found.first { f in
            guard f.info.role == "button" else { return false }
            let (id, err) = AX.raw(f.element, kAXIdentifierAttribute); if err == .cannotComplete { walk.missed = "slow" }
            return AX.string(id) == "OKButton"
        }?.element : nil)
        if silent == .cannotComplete { walk.missed = "slow" }
        var out: J = [
            "app": self.about(pid), "window": box(about.frame).merging(["id": Guard.id(of: about.frame, title: AX.string(w, kAXTitleAttribute) ?? "", pid) as Any? ?? NSNull(), "title": Info.clean(AX.string(w, kAXTitleAttribute), 200), "modal": manner.modal as Any? ?? NSNull(), "choosing": self.choosing(w) as Any? ?? NSNull()]) { $1 },
            "controls": walk.found.map { json($0, enter) }, "complete": walk.full && walk.missed == nil, "elements": walk.seen, "ms": Int((ticks() - t0) * 1000), "waited": waited,
        ]
        // The system's own window for choosing a file shows no page, whichever app has opened it.
        let choosing = self.choosing(w), state = choosing != nil && walk.pages.isEmpty ? nil : web(walk)
        out["web"] = state as Any? ?? NSNull(); out["webAreas"] = walk.pages.map { box($0.frame).merging(["url": $0.url as Any? ?? NSNull(), "empty": $0.empty, "closed": $0.closed]) { $1 } }
        out["passwordActive"] = passwordActive(pid, unread: state == "empty") as Any? ?? NSNull()
        if let why = walk.why ?? walk.missed { out["why"] = why }
        if wantTexts { out["texts"] = walk.words.map { box($0.frame).merging(["text": $0.text]) { $1 } } }
        return out
    }

    /// Of something that has no role of its own. "": it is nothing to click.
    static func plainRole(_ i: Info, web: Bool, actions: () -> [String]) -> String {
        if web ? i.selected == true : i.selected != nil, ["AXImage", "AXGroup"].contains(i.ax), !i.children.isEmpty || !i.name.isEmpty { return "item" }
        return ["AXImage", "AXGroup", "AXCell"].contains(i.ax) && actions().contains(kAXPressAction) ? i.ax == "AXImage" ? "button" : "item" : ""
    }
    /// For recordings: the same names and neighbours as in `read`, so that a step finds its control again. As far as the time goes. whole: nothing was left out.
    /// beside: the words next to a box where `read` says none. Only to tell what is private.
    struct Seen { let element: AXUIElement, role: String, name: String, near: String?, beside: String? }
    static func seen(_ pid: pid_t, budget: Double, enough: @escaping () -> Bool) -> (controls: [Seen], whole: Bool) {
        guard let w = try? window(pid), let frame = AX.frame(w) else { return ([], false) }
        let walk = Walk(view: frame.intersection(Screens.all().reduce(CGRect.null) { $0.union($1.frame) }), end: ticks() + budget, max: 400, pid: pid); walk.enough = enough
        for m in AX.elements(AX.app(pid), kAXChildrenAttribute).prefix(12) where AX.string(m, kAXRoleAttribute) == "AXMenu" { visit(m, walk, 0, row: nil, menu: true, web: walk.web) }
        visit(w, walk, 0, row: nil, menu: false, web: walk.web)
        dropWrappers(walk); nameByNeighbours(walk, boxes: true)
        return (walk.found.map { Seen(element: $0.element, role: $0.info.role, name: $0.info.name, near: $0.near, beside: $0.beside) }, walk.full && walk.missed == nil)
    }

    private static func visit(_ e: AXUIElement, _ k: Walk, _ depth: Int, row: (element: AXUIElement, name: String)?, menu: Bool, web: Bool, choices: Bool = false) {
        if ticks() > k.end || k.enough() { return k.stop("time") }
        if k.found.count >= k.max { return k.stop("many") }
        if k.slow >= 2 { return k.stop("slow") }
        guard k.known.insert(e).inserted else { return }            // browsers give the head of a long table twice
        k.seen += 1
        let i = Info.read(e)
        if i.error == .cannotComplete { k.slow += 1; k.missed = "slow"; return }
        if i.error != .success { k.missed = k.missed ?? "gone"; return }
        if skipped.contains(i.ax) { return }
        if i.isUnread(web: web) { k.missed = k.missed ?? "gone" }
        if i.ax == "AXWebArea" {
            let url = AX.string(e, kAXURLAttribute), isAddOn = Reader.isAddOn(url) && AX.frame(e) != nil       // it must be known what to make black
            k.pages.append(Page(url: url, frame: i.frame, empty: !isAddOn && i.children.isEmpty, closed: isAddOn))
            if isAddOn { return }
        }
        let sized = i.frame.width >= 1 && i.frame.height >= 1
        let web = web || i.ax == "AXWebArea"
        if sized, !menu, !i.frame.intersects(k.view) {
            if !i.children.isEmpty, !i.isBox { k.outside.append(Outside(element: e, info: i, row: row, web: web)) }
            return
        }
        var row = row
        if i.ax == "AXStaticText" || i.ax == "AXHeading" {
            let t = Info.clean(AX.string(e, kAXValueAttribute) ?? i.name, 300)
            if !t.isEmpty, sized { k.words.append(Words(text: t, frame: i.frame)) }
        }
        var role = i.role
        if role.isEmpty, sized, !i.name.isEmpty || ["AXImage", "AXGroup", "AXCell"].contains(i.ax) {
            // Files in Finder's icon view, and things on web pages that react to a click.
            // Browsers say "not selected" about everything, so there only a press counts.
            role = plainRole(i, web: web) { actions(e, k) }
        }
        let choice = choices && i.ax == "AXStaticText" && sized; if choice { role = "item" }      // what a web list offers to choose
        // A file name in a row belongs to the row, unless somebody is typing in it.
        if row != nil, Info.isLabel(e, ax: i.ax, focused: i.focused, enabled: i.enabled), !i.secure { return }
        if !role.isEmpty, sized || menu {
            var full = i; full.role = role
            if choice, full.name.isEmpty { full.name = Info.clean(AX.string(e, kAXValueAttribute)) }
            if role == "item", full.name.isEmpty { full.name = Info.clean(i.children.lazy.map { Info.read($0).name }.first { !$0.isEmpty }) }
            if role == "item", full.name.isEmpty, web { full.name = Info.clean(Info.text(inside: i.children, limit: 8)) }
            var f = Found(info: full, ref: Things.shared.ref(e, pid: k.pid, role: i.role, name: i.name, row: row), element: e, row: row?.name, web: web)
            if i.isBox { f.filled = filled(e); if web { f.id = AX.string(e, "AXDOMIdentifier") } } else { f.value = value(e, i) }     // what the page calls it can say that it takes a password
            // Only what a page draws has classes. The browser's own menus are no part of it.
            if role == "menu item", web { f.inPage = AX.raw(e, "AXDOMClassList").1 == .success }
            if !(role == "menu item" && full.name.isEmpty) { k.found.append(f) }       // separators
            if role == "row" { row = (e, i.name) }
        }
        if i.isBox { return }                                       // what is inside a box is its contents
        guard depth < 60 else { return k.stop("deep") }
        for c in kids(e, i, k) { visit(c, k, depth + 1, row: row, menu: menu, web: web, choices: web && i.ax == "AXList" && i.subrole.isEmpty); if !k.full, k.why != "deep" { return } }
    }

    /// Comes last, so that it only costs time that is left. Asks for places only, until something is back in the window.
    private static func lookOutside(_ k: Walk) {
        var n = 0
        while n < k.outside.count, k.full {
            let o = k.outside[n]; n += 1
            for c in kids(o.element, o.info, k) where !k.known.contains(c) {
                if ticks() > k.end { return k.stop("time") }
                let (v, err) = AX.many(c, [kAXRoleAttribute, kAXPositionAttribute, kAXSizeAttribute, kAXChildrenAttribute])
                if err == .cannotComplete { k.slow += 1; k.missed = "slow"; if k.slow >= 2 { return k.stop("slow") }; continue }
                if err != .success || v.contains(where: AX.failed) { k.missed = k.missed ?? "gone"; continue }
                var i = Info(); i.ax = AX.string(v[0]) ?? ""; i.frame = AX.rect(v[1], v[2]) ?? .zero; i.children = AX.elements(v[3])
                if i.frame.intersects(k.view) || i.ax == "AXWebArea" { visit(c, k, 0, row: o.row, menu: false, web: o.web) }
                else if k.known.insert(c).inserted, !i.children.isEmpty, !skipped.contains(i.ax), !i.isBox { k.outside.append(Outside(element: c, info: i, row: o.row, web: o.web)) }
                if !k.full { return }
            }
        }
    }
    /// Counts only if everything was read. nil: no web page was found. "empty": one that can be seen says nothing, or a browser shows none at all. So what it shows is unknown.
    private static func web(_ k: Walk) -> String? {
        if k.pages.isEmpty { return k.web ? "empty" : nil }
        return k.pages.contains { $0.empty && $0.frame.width >= 1 && $0.frame.height >= 1 && $0.frame.intersects(k.view) } ? "empty" : "read"
    }
    /// Something that wants an answer first. Panels for opening and saving say "not modal" about themselves, and so do sheets.
    /// nil: the app does not say.
    private static func manner(_ w: AXUIElement) -> (modal: Bool?, panel: Bool) {
        let (v, err) = AX.many(w, [kAXModalAttribute, kAXRoleAttribute, kAXIdentifierAttribute]), panel = ["open-panel", "save-panel"].contains(AX.string(v[2]) ?? "")
        if panel || AX.string(v[1]) == "AXSheet" || (v[0] as? NSNumber)?.boolValue == true { return (true, panel) }
        return (err == .success && !v.contains(where: AX.failed) ? false : nil, false)
    }
    /// "open" or "save": the system's own window for choosing a file, or one that belongs to it. "folder": its small one for typing a place, if it stands alone.
    private static func choosing(_ w: AXUIElement) -> String? {
        var at: AXUIElement? = w
        let alone = AX.string(w, kAXIdentifierAttribute) == "GoToWindow" ? "folder" : nil
        for _ in 0..<4 {
            guard let e = at else { return alone }
            switch AX.string(e, kAXIdentifierAttribute) { case "open-panel": return "open"; case "save-panel": return "save"; default: at = AX.element(e, kAXParentAttribute) }
        }
        return alone
    }
    /// nil: nobody knows, because the app does not say where the cursor is, or its page was not read.
    private static func passwordActive(_ pid: pid_t, unread: Bool) -> Bool? {
        if Guard.secretInput(pid) { return true }
        let (v, err) = AX.raw(AX.app(pid), kAXFocusedUIElementAttribute)
        if let f = AX.element(v) {
            let (s, bad) = AX.raw(f, kAXSubroleAttribute)
            if AX.string(s) == "AXSecureTextField" || SignIn.shared.isFilled(f, pid) { return true }
            if ![.success, .noValue, .attributeUnsupported].contains(bad) { return nil }
        } else if err != .noValue { return nil }
        return unread ? nil : false
    }

    private static func actions(_ e: AXUIElement, _ k: Walk) -> [String] {
        var names: CFArray?
        if AXUIElementCopyActionNames(e, &names) == .cannotComplete { k.missed = "slow" }
        return names as? [String] ?? []
    }
    /// In long lists only the visible rows, so a folder with 10,000 files costs no more than a small one.
    private static func kids(_ e: AXUIElement, _ i: Info, _ k: Walk) -> [AXUIElement] {
        if ["AXTable", "AXOutline", "AXList", "AXGrid"].contains(i.ax), i.children.count > 30 {
            for a in [kAXVisibleRowsAttribute, kAXVisibleChildrenAttribute] { let v = AX.elements(e, a); if !v.isEmpty { return (AX.element(e, kAXHeaderAttribute).map { [$0] } ?? []) + v } }
        }
        return i.children
    }
    private static func filled(_ e: AXUIElement) -> Bool? {
        if let n = AX.attr(e, kAXNumberOfCharactersAttribute) as? NSNumber { return n.intValue > 0 }
        if AX.string(e, kAXSubroleAttribute) == "AXSecureTextField" || SignIn.shared.isFilled(e) { return nil }
        return AX.string(e, kAXValueAttribute).map { !$0.isEmpty }
    }
    private static func value(_ e: AXUIElement, _ i: Info) -> String? {
        switch i.role {
        case "checkbox", "switch", "radio button", "tab":
            guard let n = AX.attr(e, kAXValueAttribute) as? NSNumber else { return nil }
            return n.intValue == 0 ? "off" : n.intValue == 1 ? "on" : "mixed"
        case "menu button":
            let v = Info.clean(AX.string(e, kAXValueAttribute)); return v.isEmpty || v == i.name ? nil : v
        case "slider", "stepper":
            return (AX.attr(e, kAXValueAttribute) as? NSNumber).map { String(format: "%g", ($0.doubleValue * 100).rounded() / 100) }
        case "menu item": return Info.clean(AX.string(e, kAXMenuItemMarkCharAttribute)).isEmpty ? nil : "on"
        default: return nil
        }
    }
    /// The closest words left of or above a control without a name, and for those that share a name. In a row only from the same line.
    /// boxes: also for every text box, because the word "Password" can stand next to one that calls itself something else.
    private static func nameByNeighbours(_ k: Walk, boxes: Bool = false) {
        let counts = Dictionary(grouping: k.found, by: { $0.info.role + "|" + $0.info.name }).mapValues(\.count)
        for n in k.found.indices {
            let i = k.found[n].info, f = i.frame
            let isUnclear = i.name.isEmpty || counts[i.role + "|" + i.name] ?? 0 > 1
            guard isUnclear || boxes && i.isBox, i.role != "row" else { continue }
            // Its label is on the right, and what is on the left can be another list.
            if i.role == "disclosure", let row = k.found[n].row { k.found[n].near = Info.clean(row, 60); continue }
            var best = 260.0, closest: String?
            for w in k.words where w.text != i.name {
                let left = f.minX - w.frame.maxX, up = f.minY - w.frame.maxY
                let sameLine = w.frame.midY > f.minY - 6 && w.frame.midY < f.maxY + 6, overlaps = w.frame.minX < f.maxX && w.frame.maxX > f.minX
                let far = sameLine && left > -4 ? Double(Swift.max(0, left)) : k.found[n].row == nil && overlaps && up > -4 ? Double(Swift.max(0, up)) + 8 : 1e9
                if far < best { best = far; closest = Info.clean(w.text, 60) }
            }
            if isUnclear { k.found[n].near = closest } else { k.found[n].beside = closest }
        }
    }
    /// Browsers wrap a button in a group that can be pressed too.
    private static func dropWrappers(_ k: Walk) {
        let real = Set(k.found.lazy.filter { $0.web && !["item", "row"].contains($0.info.role) }.map { "\($0.info.frame.integral)" })
        k.found.removeAll { $0.web && $0.info.role == "item" && $0.info.frame.width >= 1 && real.contains("\($0.info.frame.integral)") }
    }
    /// Browsers take 20 ms for each exact answer. Asking only where known things overlap was 6 times faster, but wrong on real pages:
    /// a banner without a name is in no list.
    /// Asks the app what is really there, in the middle of the part that can be seen. A sticky header, a dialog or a menu can lie on top.
    private static func findCovered(_ k: Walk) {
        for n in k.found.indices where !k.found[n].info.role.hasPrefix("menu item") {
            if ticks() > k.end { return k.stop("time") }
            let r = k.found[n].info.frame.intersection(k.view)
            // Browsers give a thin line to what is scrolled out of its box.
            if !r.isNull, min(r.width, r.height) < 2, k.found[n].web { k.found[n].covered = true; continue }
            if !r.isNull { k.found[n].covered = AX.isCovered(k.found[n].element, at: CGPoint(x: r.midX, y: r.midY), k.pid, tries: 5) == true ? true : nil }      // hundreds of them have to fit in the time; a click looks longer
        }
    }
    /// A few, asked for as long as before a click. Without an answer nothing is said about it.
    private static func check(_ refs: [String], _ k: Walk, until end: Double) {
        for n in k.found.indices where refs.contains(k.found[n].ref) {
            if ticks() > end { return }
            let r = k.found[n].info.frame.intersection(k.view)
            if r.isNull || min(r.width, r.height) < 2 { continue }
            k.found[n].covered = AX.isCovered(k.found[n].element, at: CGPoint(x: r.midX, y: r.midY), k.pid, sure: true)
        }
    }
    private static func json(_ f: Found, _ enter: AXUIElement?) -> J {
        var j = box(f.info.frame), state: J = [:]
        j["ref"] = f.ref; j["role"] = f.info.role; j["name"] = f.info.name
        if let v = f.filled { j["filled"] = v }
        if let n = f.near { j["near"] = n }
        if let i = f.id, !i.isEmpty { j["id"] = i }
        if let c = f.covered { j["covered"] = c }
        if f.inPage { j["inPage"] = true }
        if let enter, CFEqual(f.element, enter) { j["default"] = true }
        if !f.info.enabled { state["disabled"] = true }
        if f.info.focused { state["focused"] = true }
        if f.info.selected == true { state["selected"] = true }
        // Browsers say "closed" about everything, so there it only counts where something can open.
        if let x = f.info.expanded, x || !f.web || ["menu button", "combo box", "disclosure"].contains(f.info.role) { state["open"] = x }
        if let v = f.value { state["value"] = v }
        if !state.isEmpty { j["state"] = state }
        return j
    }

    // MARK: single questions

    static func frame(_ call: Call) throws -> J {
        try AX.trusted()
        let (_, pid, i) = try Things.shared.resolve(try call.p.need(try call.p.string("ref"), "ref"))
        let w = (try? window(pid)).flatMap { AX.frame($0) }, middle = CGPoint(x: i.frame.midX, y: i.frame.midY)
        return box(i.frame).merging(["visible": i.frame.width >= 1 && Screens.contains(middle) && (w?.contains(middle) ?? true)]) { $1 }
    }
    static func readText(_ call: Call) throws -> J {
        try AX.trusted()
        let (e, _, i) = try Things.shared.resolve(try call.p.need(try call.p.string("ref"), "ref"))
        if i.secure { throw Fault.password("password boxes are never read") }
        let max = try call.p.int("max", 20_000, 1...1_000_000)
        guard let t = AX.string(e, kAXValueAttribute) ?? (i.isBox ? nil : i.name) else { throw Fault.unavailable("the app does not give out this text") }
        return ["text": String(t.prefix(max)), "whole": t.count <= max]
    }
    static func address(_ call: Call) throws -> J {
        try AX.trusted()
        let pid = try target(call.p); try Guard.check(pid)
        _ = wake(pid, call)
        let w = try window(pid)
        guard let page = webArea(w), let url = AX.string(page, kAXURLAttribute) ?? AX.string(w, kAXDocumentAttribute), !url.isEmpty else { return ["page": NSNull()] }
        return ["page": ["url": url, "app": about(pid)] as J]
    }
    static func linkAddress(_ call: Call) throws -> J {
        try AX.trusted()
        let (e, _, _) = try Things.shared.resolve(try call.p.need(try call.p.string("ref"), "ref"))
        var at: AXUIElement? = e
        for _ in 0..<5 {
            guard let c = at else { break }
            let role = AX.string(c, kAXRoleAttribute)
            if role == "AXWebArea" || role == "AXWindow" { break }
            if let u = AX.string(c, kAXURLAttribute), !u.isEmpty { return ["url": u] }
            at = AX.element(c, kAXParentAttribute)
        }
        return ["url": NSNull()]
    }
    /// The file behind a row or an icon in the Finder, or in a panel. Without one, or if it can't be looked at: null.
    static func file(_ call: Call) throws -> J {
        try AX.trusted()
        let (e, _, info) = try Things.shared.resolve(try call.p.need(try call.p.string("ref"), "ref")), none: J = ["path": NSNull(), "kind": NSNull()]
        // Only what stands for one thing. A picture on a button is a file too.
        guard ["row", "item"].contains(info.role) || info.ax == "AXImage" || info.ax == "AXGroup" || info.ax == "AXCell" else { return none }
        var at: AXUIElement? = e, steps = 0
        while let c = at {
            let (v, err) = AX.many(c, [kAXRoleAttribute, kAXParentAttribute]); steps += 1
            guard err == .success, !v.contains(where: AX.failed), steps < 60 else { throw Fault.timeout("the app did not say what it is in") }
            let role = AX.string(v[0]); if role == "AXWebArea" { return none }
            at = role == "AXWindow" ? nil : AX.element(v[1])
        }
        var q = [e], i = 0, files = Set<String>()
        while i < q.count {
            guard i < 40 else { throw Fault.unavailable("there is too much in it") }
            let (v, err) = AX.many(q[i], [kAXURLAttribute, kAXChildrenAttribute]); i += 1
            guard err == .success, !v.contains(where: AX.failed) else { throw Fault.timeout("the app did not say what is in it") }
            if let u = AX.string(v[0]).flatMap(URL.init(string:)), u.isFileURL { files.insert(u.path) }
            q += AX.elements(v[1])
        }
        guard files.count <= 1 else { throw Fault("ambiguous", "there is more than one file in it") }
        guard let path = files.first else { return none }
        return ["path": path, "kind": (try? within(1, "the file") { Files.kind(URL(fileURLWithPath: path)) }) as Any? ?? NSNull()]
    }
}
