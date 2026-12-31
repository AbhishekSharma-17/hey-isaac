// Pressing, filling, selecting and choosing through Accessibility, without the mouse.
// Based on Kelpie's AXActions (Apache-2.0), changed. See ../NOTICE.
// Rule: an error means that nothing happened. After something was sent, the worst answer is "unsure".
import AppKit
import ApplicationServices

enum Act {
    static func thing(_ call: Call) throws -> (AXUIElement, pid_t, Info) {
        try AX.trusted()
        return try Things.shared.resolve(try call.p.need(try call.p.string("ref"), "ref"))
    }
    /// Sends one request to the app. A silent app may well have done it, for example when a question opened, so that is "unsure".
    static func send(_ call: Call, _ what: String, to e: AXUIElement, _ work: (AXUIElement) -> AXError) throws {
        try call.mayAct()
        call.sent = true
        AXUIElementSetMessagingTimeout(e, AX.actionTimeout)
        let err = work(e)
        AXUIElementSetMessagingTimeout(e, AX.readTimeout)
        switch err {
        case .success: return
        case let e where nothingHappened(e): call.sent = false; throw Fault.unavailable("\(what) did not work: \(AX.name(err))")
        case .cannotComplete: throw Fault.timeout("the app did not answer after \(what)")
        default: throw Fault.failed("the app answered \(what) with an error: \(AX.name(err))")
        }
    }
    /// Only these are proof. After pressing "OK", some apps answer that the button is gone.
    static func nothingHappened(_ e: AXError) -> Bool { [.actionUnsupported, .attributeUnsupported, .notImplemented, .illegalArgument, .apiDisabled].contains(e) }
    /// Looks until it is so, at most `tries` times and never longer than the call may take.
    static func until(_ call: Call, _ tries: Int, _ ms: Int, _ ok: () -> Bool) -> Bool {
        for _ in 0..<tries { pause(ms); if ok() { return true }; if call.left < 0.1 { return false } }
        return false
    }
    static let done: J = ["status": "done", "via": "accessibility"]

    static func press(_ call: Call) throws -> J {
        let (e, _, i) = try thing(call)
        guard i.enabled else { throw Fault("disabled", "this is greyed out") }
        if i.role == "row", !AX.actions(e).contains(kAXPressAction) {
            try send(call, "selecting", to: e) { AXUIElementSetAttributeValue($0, kAXSelectedAttribute as CFString, kCFBooleanTrue) }
            pause(40)
            guard AX.bool(e, kAXSelectedAttribute) == true else { throw Fault.failed("the row did not become selected") }
            return done
        }
        try send(call, "pressing", to: e) { AXUIElementPerformAction($0, kAXPressAction as CFString) }
        return done
    }

    // MARK: text

    private static func plain(_ s: String) -> String {
        s.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n").replacingOccurrences(of: "\u{00A0}", with: " ")
    }
    /// Many boxes add or drop a line break at the end. Nothing else may differ.
    static func same(_ a: String?, _ b: String) -> Bool {
        guard let a else { return false }
        func trim(_ s: String) -> String { var t = plain(s); while t.hasSuffix("\n") { t.removeLast() }; return t }
        return trim(a) == trim(b)
    }
    static func setText(_ call: Call) throws -> J {
        let wanted = try call.p.need(try call.p.string("text"), "text"), byPaste = try call.p.bool("paste") ?? false
        guard wanted.utf16.count <= 200_000 else { throw Fault.bad("the text is too long") }
        let (e, pid, i) = try thing(call)
        if try i.secure || Guard.passwordActive(for: pid) { throw Fault.password("Isaac never types into password boxes this way") }
        guard i.isBox || AX.settable(e, kAXValueAttribute) else { throw Fault.unavailable("this is not a text box") }
        guard i.enabled else { throw Fault("disabled", "this is greyed out") }
        let (first, err) = AX.raw(e, kAXValueAttribute), before = AX.string(first)
        if err == .cannotComplete { throw Fault.timeout("the app did not answer") }
        func holds() -> Bool { same(AX.string(e, kAXValueAttribute), wanted) }
        if same(before, wanted) { return done }
        if AX.settable(e, kAXValueAttribute) {
            do {
                try send(call, "writing", to: e) { AXUIElementSetAttributeValue($0, kAXValueAttribute as CFString, wanted as CFString) }
                if until(call, 20, 30, holds) { return done }
                // Only a box that was readable and still holds the same has ignored it. It may also hold something else now, such as a date in its own style.
                guard before != nil, AX.string(e, kAXValueAttribute) == before else { throw Fault.failed("the box can't be read back, or holds something else than asked") }
                call.sent = false
            } catch let f as Fault where byPaste && f.code == "not_available" {}
        }
        guard byPaste else { throw Fault.unavailable("the app ignored it. Try again with paste, which needs the app in front") }
        let borrowed = wanted.isEmpty ? nil : try Input.shared.borrow()
        try Apps.bringForward(pid, call)
        try call.mayAct()
        AXUIElementSetAttributeValue(e, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        pause(60)
        guard focused(e, pid) else { throw Fault.unavailable("the box did not take the cursor") }
        // The cursor was just seen in this box, so Cmd+A selects only what is in it.
        try Input.shared.press(call, "cmd+a", to: pid)
        pause(40)
        if let borrowed { try Input.shared.paste(call, wanted, to: pid, borrowed: borrowed, landed: holds) } else { try Input.shared.press(call, "delete", to: pid) }
        if holds() || until(call, 10, 40, holds) { return ["status": "done", "via": "input"] }
        throw Fault.failed("the text could not be read back")
    }
    static func focused(_ e: AXUIElement, _ pid: pid_t) -> Bool {
        if AX.bool(e, kAXFocusedAttribute) == true { return true }
        guard let f = AX.element(AX.app(pid), kAXFocusedUIElementAttribute) else { return false }
        return AX.inside(f, e, steps: 6)
    }
    static func selectText(_ call: Call) throws -> J {
        let start = try call.p.need(try call.p.int("start"), "start"), length = try call.p.need(try call.p.int("length"), "length")
        guard start >= 0, length >= 0 else { throw Fault.bad("'start' and 'length' can't be below 0") }
        let (e, _, i) = try thing(call)
        if i.secure { throw Fault.password("password boxes are never read") }
        if let n = AX.attr(e, kAXNumberOfCharactersAttribute) as? NSNumber, start + length > n.intValue { throw Fault.bad("the text is shorter than that") }
        var r = CFRange(location: start, length: length)
        guard let v = AXValueCreate(.cfRange, &r) else { throw Fault.failed("no range") }
        try call.mayAct()
        AXUIElementSetAttributeValue(e, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        try send(call, "selecting", to: e) { AXUIElementSetAttributeValue($0, kAXSelectedTextRangeAttribute as CFString, v) }
        let ok = until(call, 6, 25) {
            var got = CFRange()
            guard let g = AX.attr(e, kAXSelectedTextRangeAttribute), CFGetTypeID(g) == AXValueGetTypeID() else { return false }
            return AXValueGetValue(g as! AXValue, .cfRange, &got) && got.location == start && got.length == length
        }
        if ok { return done }
        throw Fault.failed("the selection could not be read back")
    }

    // MARK: menus and scrolling

    /// `loose` also ignores the dots at the end.
    static func title(_ s: String, loose: Bool = true) -> String {
        var t = s.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "...", with: "…")
        while loose, t.hasSuffix("…") || t.hasSuffix(".") { t.removeLast() }
        return t.trimmingCharacters(in: .whitespaces).folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
    }
    /// "Delete" and "Delete…" can both be there, so the one with the same dots goes first.
    static func choose(_ wanted: String, from names: [String]) -> [Int] {
        let exact = names.indices.filter { title(names[$0], loose: false) == title(wanted, loose: false) }
        return exact.isEmpty ? names.indices.filter { title(names[$0]) == title(wanted) } : exact
    }
    static func menu(_ call: Call) throws -> J { try menu(call, icon: false) }
    /// The menu behind an app's icon at the right end of the menu bar. It stays shut. An empty path only tells what is in it.
    static func iconMenu(_ call: Call) throws -> J { try menu(call, icon: true) }
    private static func menu(_ call: Call, icon: Bool) throws -> J {
        try AX.trusted()
        let path = try call.p.need(try call.p.strings("path"), "path")
        guard ((icon ? 0 : 1)...8).contains(path.count) else { throw Fault.bad("'path' needs 1 to 8 names") }
        let pid = try Reader.named(call.p); try Guard.check(pid)
        // A title that is not told could be the right one, or make another one look like it.
        func ask(_ e: AXUIElement, _ a: String) throws -> CFTypeRef? {
            let (v, err) = AX.raw(e, a)
            guard [.success, .noValue, .attributeUnsupported, .notImplemented].contains(err) else { throw Fault.timeout("the app did not say what is in its menu") }
            return v
        }
        func menuIn(_ e: AXUIElement) throws -> AXUIElement? { try AX.elements(try ask(e, kAXChildrenAttribute)).first { AX.string(try ask($0, kAXRoleAttribute)) == "AXMenu" } }
        func told(_ titles: [String]) -> [String] { titles.filter { !$0.isEmpty }.prefix(40).map { Info.clean($0, 200) } }
        func names(_ items: [AXUIElement]) throws -> [String] { try items.map { AX.string(try ask($0, kAXTitleAttribute)) ?? "" } }
        guard let bar = AX.element(try ask(AX.app(pid), icon ? Apps.iconBar : kAXMenuBarAttribute)) else { throw Fault.missing(icon ? "the app has no icon there" : "the app has no menu bar") }
        var items = AX.elements(try ask(bar, kAXChildrenAttribute)), at: AXUIElement?
        if icon {
            guard let menu = try items.lazy.compactMap(menuIn).first else { throw Fault.unavailable("this icon has no menu") }
            items = AX.elements(try ask(menu, kAXChildrenAttribute))
            if path.isEmpty { return ["titles": told(try names(items))] }
        }
        for (level, wanted) in path.enumerated() {
            let titles = try names(items), hits = choose(wanted, from: titles).map { items[$0] }
            guard !hits.isEmpty else {
                var fault = Fault.missing("there is no such menu item")
                fault.titles = told(titles)
                throw fault
            }
            // Hidden twins exist, such as "Close" and "Close All", so an enabled one goes first. Two enabled ones are a doubt.
            let live = hits.filter { AX.bool($0, kAXEnabledAttribute) != false }
            guard live.count <= 1 else { throw Fault("ambiguous", "there are \(live.count) such menu items") }
            guard let found = live.first else { throw Fault("disabled", "this menu item is greyed out") }
            at = found
            let sub = try menuIn(found)
            if level < path.count - 1 {
                guard let sub else { throw Fault.missing("this menu item has no submenu") }
                items = AX.elements(try ask(sub, kAXChildrenAttribute))
            } else if let sub {
                guard icon else { throw Fault.bad("this is a menu, not something to choose") }
                return ["titles": told(try names(AX.elements(try ask(sub, kAXChildrenAttribute))))]
            }
        }
        let leaf = try call.p.need(at, "path")
        try send(call, "choosing the menu item", to: leaf) { AXUIElementPerformAction($0, kAXPressAction as CFString) }
        return done
    }
    static func scrollIntoView(_ call: Call) throws -> J {
        let (e, pid, i) = try thing(call)
        func visible(_ f: CGRect) -> Bool {
            guard f.width >= 1, let w = (try? Reader.window(pid)).flatMap({ AX.frame($0) }) else { return false }
            let m = CGPoint(x: f.midX, y: f.midY)
            // Inside every scrolling area around it, not only inside the window.
            var at = AX.element(e, kAXParentAttribute), inside = true
            for _ in 0..<30 { guard let p = at else { break }; if AX.string(p, kAXRoleAttribute) == "AXScrollArea", let s = AX.frame(p), !s.contains(m) { inside = false }; at = AX.element(p, kAXParentAttribute) }
            return inside && w.contains(m) && Screens.contains(m)
        }
        if visible(i.frame) { return done.merging(["at": box(i.frame)]) { $1 } }
        guard AX.actions(e).contains("AXScrollToVisible") else { throw Fault.unavailable("the app can't scroll to it by itself") }
        try send(call, "scrolling", to: e) { AXUIElementPerformAction($0, "AXScrollToVisible" as CFString) }
        if until(call, 12, 40, { AX.frame(e).map(visible) ?? false }) { return done.merging(["at": box(AX.frame(e) ?? .zero)]) { $1 } }
        throw Fault.failed("it is still not in view")
    }
}

/// Which app is in front.
enum Apps {
    static func toFront(_ call: Call) throws -> J {
        try AX.trusted()
        let pid = pid_t(try call.p.need(try call.p.int("app"), "app")); try Guard.check(pid)
        try bringForward(pid, call)
        return Act.done
    }
    static func front() -> pid_t? { let p = isaac_front_pid(); return p > 0 ? p : nil }
    static func bringForward(_ pid: pid_t, _ call: Call) throws {
        if front() == pid { return }
        guard NSRunningApplication(processIdentifier: pid) != nil else { throw Fault.missing("the app is not running") }
        let before = call.sent
        for n in 0..<50 where call.left > 0 {
            // This is how screen readers ask. The normal activate() only works for the app in front. An app that just started may miss the first one.
            if n % 12 == 0 { try call.mayAct(); call.sent = true; AXUIElementSetAttributeValue(AX.app(pid), kAXFrontmostAttribute as CFString, kCFBooleanTrue) }
            pause(20)
            if front() == pid { call.sent = before; return }
        }
        throw Fault.notInFront("the app did not come to the front, but it still may")
    }
}
