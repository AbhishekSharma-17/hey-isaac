// Filling a saved login into a page, and keeping its password in afterwards. docs/PASSWORDS.md, sections 2 and 5, has the rules.
// Never put an address, a username, a password or a length into a Fault. `call.sent` stays false: every way out has its own answer.
import AppKit
import ApplicationServices
import CryptoKit
import Security

/// The parts that need no app, so that they can be checked alone.
enum SignInRules {
    /// "p%40ss" -> "p@ss". What is no such code stays as it is.
    static func decoded(_ s: String) -> String {
        guard s.contains("%") else { return s }
        let b = Array(s.utf8); var out: [UInt8] = [], n = 0
        func digit(_ c: UInt8) -> UInt8? { switch c { case 48...57: c - 48; case 65...70: c - 55; case 97...102: c - 87; default: nil } }
        while n < b.count {
            if b[n] == 37, n + 2 < b.count, let h = digit(b[n + 1]), let l = digit(b[n + 2]) { out.append(h << 4 | l); n += 3 } else { out.append(b[n]); n += 1 }
        }
        return String(decoding: out, as: UTF8.self)
    }
    private static func plain(_ s: String) -> [Character] { s.precomposedStringWithCanonicalMapping.lowercased().filter { !$0.isWhitespace && $0 != "\u{200B}" && $0 != "\u{FFFC}" }.map { $0 } }
    private static func contains(_ all: [Character], _ part: [Character], whole: Bool = false) -> Bool {
        guard !part.isEmpty, all.count >= part.count else { return false }
        for n in 0...(all.count - part.count) where all[n] == part[0] && all[n..<n + part.count].elementsEqual(part) {
            let isAlone = (n == 0 || !(all[n - 1].isLetter || all[n - 1].isNumber)) && (n + part.count == all.count || !(all[n + part.count].isLetter || all[n + part.count].isNumber))
            if !whole || isAlone { return true }
        }
        return false
    }
    /// Is the password in this text, as typed or as in a web address? A short one counts only as a word of its own.
    static func isForUser(_ name: String) -> Bool { name.range(of: "user|mail|phone|mobile|benutzer", options: [.regularExpression, .caseInsensitive]) != nil }
    static func isIn(_ secret: String, _ text: String) -> Bool {
        var forms = [text]
        for start in [text, text.replacingOccurrences(of: "+", with: " ")] {
            var s = start
            for _ in 0..<3 { let d = decoded(s); if d == s { break }; s = d; forms.append(s) }      // some pages encode twice
            if s != text { forms.append(s) }
        }
        if secret.count < 6 { let w = Array(secret.precomposedStringWithCanonicalMapping); return forms.contains { contains(Array($0.precomposedStringWithCanonicalMapping), w, whole: true) } }
        let wanted = plain(secret)
        return forms.contains { f in
            let t = plain(f)
            if contains(t, wanted) { return true }
            // Long texts are cut before they are told, maybe in the middle of it.
            guard t.last == "…" else { return false }
            let cut = t.dropLast()
            return (4..<max(4, wanted.count)).contains { cut.count >= $0 && cut.suffix($0).elementsEqual(wanted.prefix($0)) }
        }
    }
    /// Text recognition takes some letters for others, so all that look alike count as one.
    static func shape(_ s: String) -> [Character] {
        let alike: [Character: Character] = ["0": "o", "q": "o", "d": "o", "1": "l", "i": "l", "|": "l", "!": "l", "j": "l", "t": "l", "f": "l", "5": "s", "$": "s", "8": "b", "3": "e", "€": "e", "2": "z", "6": "g", "9": "g", "@": "a", "4": "a", "7": "l", "v": "u", "y": "u"]
        var t = s.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
        for (a, b) in [("rn", "m"), ("vv", "w"), ("cl", "d")] { t = t.replacingOccurrences(of: a, with: b) }
        return t.compactMap { c in let m = alike[c] ?? c; return m.isLetter || m.isNumber ? m : nil }
    }
    /// Is it in the lines read from a picture? One wrong or missing letter in six is forgiven.
    static func isSeen(_ secret: String, _ lines: [String]) -> Bool {
        if lines.contains(where: { isIn(secret, $0) }) { return true }
        let wanted = shape(secret)
        if secret.count < 6 || wanted.count < 5 { return lines.contains { $0.split(whereSeparator: \.isWhitespace).contains { shape(String($0)) == wanted && abs($0.count - secret.count) <= 1 } } }
        let all = lines.flatMap(shape), most = wanted.count / 6         // together, because it can go on in the next line
        var row = Array(0...wanted.count)
        for c in all {
            var before = row[0]                                          // stays 0: it may begin anywhere
            for n in 1...wanted.count { let keep = row[n]; row[n] = min(before + (wanted[n - 1] == c ? 0 : 1), row[n] + 1, row[n - 1] + 1); before = keep }
            if row[wanted.count] <= most { return true }
        }
        return false
    }
}

extension SignInRules {
    /// Is the browser's window with the cursor its top one? shown: what lies there, from the top. listed: its real windows. A list of suggestions, such as Dia's
    /// for passkeys, lies there like a window and isn't one.
    static func isTop(_ window: CGRect, shown: [CGRect], listed: [CGRect]) -> Bool {
        func same(_ a: CGRect, _ b: CGRect) -> Bool { abs(a.minX - b.minX) < 3 && abs(a.minY - b.minY) < 3 && abs(a.width - b.width) < 3 }
        return shown.first { s in listed.contains { same($0, s) } }.map { same($0, window) } ?? false
    }
}

/// The browsers that Isaac fills in, known by who signed them and never by their name.
enum Browsers {
    enum Way { case value, keys }
    private static let all: [(id: String, rule: String, way: Way)] = [
        ("com.apple.Safari", "identifier \"com.apple.Safari\" and anchor apple", .keys),
        ("com.google.Chrome", "identifier \"com.google.Chrome\" and anchor apple generic and certificate leaf[subject.OU] = \"EQHXZ8M8AV\"", .value),
        ("company.thebrowser.dia", "identifier \"company.thebrowser.dia\" and anchor apple generic and certificate leaf[subject.OU] = \"S6N382Y83G\"", .value),
    ]
    private static let lock = NSLock()
    private static var known: [pid_t: (start: Date, way: Way?)] = [:]
    /// How to fill in this program, or nil if it is none of them.
    static func way(_ pid: pid_t) -> Way? {
        guard let app = NSRunningApplication(processIdentifier: pid), let start = app.launchDate, let one = all.first(where: { $0.id == app.bundleIdentifier }) else { return nil }
        lock.lock(); let k = known[pid]; lock.unlock()
        if let k, k.start == start { return k.way }
        var code: SecCode?, rule: SecRequirement?
        let isReal = SecCodeCopyGuestWithAttributes(nil, [kSecGuestAttributePid: pid] as CFDictionary, [], &code) == errSecSuccess && SecRequirementCreateWithString(one.rule as CFString, [], &rule) == errSecSuccess
            && code.map { SecCodeCheckValidity($0, [], rule) == errSecSuccess } == true && rule != nil
        lock.lock(); known[pid] = (start, isReal ? one.way : nil); lock.unlock()
        return isReal ? one.way : nil
    }
}

final class SignIn {
    static let shared = SignIn()
    static let minutes = 2.0
    /// Why a page can't be filled. The words are those of `page()`.
    enum No: String, Error { case noBrowser = "no_browser", noBox = "no_box", cannotCheck = "cannot_check", notOnTop = "cannot_check_window", notWhole = "cannot_check_parts", twoBoxes = "cannot_check_boxes", notSecure = "not_secure", inAFrame = "in_a_frame" }
    struct Page { let pid: pid_t, way: Browsers.Way, window: AXUIElement, area: AXUIElement, address: String, site: String, username: AXUIElement?, password: AXUIElement?; var id = "", windowId = "" }

    /// The browser the user looks at. Isaac's own windows and those of macOS that ask for a finger don't count. Checks put another one here.
    var looksAt: () -> pid_t? = {
        Guard.windows().first { w in w.layer == 0 && !Guard.isUs(w.pid) && !Guard.isPrivate(w.pid) && w.frame.width >= 100 && w.frame.height >= 100 }?.pid
    }
    /// Checks fill a browser that stays behind the user's windows.
    var toFront: (pid_t, Call) throws -> Void = { pid, call in let before = call.sent; defer { call.sent = before }; try Apps.bringForward(pid, call) }
    var isFront: (pid_t) -> Bool = { Apps.front() == $0 }
    /// No window of another app lies there. Isaac's own may.
    var isOnTop: (CGPoint, pid_t) -> Bool = { p, pid in Guard.owner(at: p).map { $0 == pid || Guard.isUs($0) } ?? false }

    private let lock = NSLock(), filling = NSLock(), writing = NSLock()
    private var last: Page?

    // MARK: finding the page

    private struct Box { let element: AXUIElement, info: Info, area: AXUIElement, order: Int; let search: Bool }
    private static func isVisible(_ i: Info, in window: CGRect) -> Bool { i.enabled && i.frame.width >= 20 && i.frame.height >= 8 && window.insetBy(dx: -1, dy: -1).contains(CGPoint(x: i.frame.midX, y: i.frame.midY)) }
    /// All boxes in the pages of this window. whole: nothing was left out.
    private static func boxes(_ window: AXUIElement, until end: Double) -> (all: [Box], whole: Bool) {
        var out: [Box] = [], seen = Set<AXUIElement>(), n = 0, whole = true
        func visit(_ e: AXUIElement, _ area: AXUIElement?, _ depth: Int) {
            guard whole, seen.insert(e).inserted else { return }
            n += 1; if n > 80_000 || ticks() > end || depth > 200 { whole = false; return }
            // Three things about each, and more only about a box. A long page has thousands.
            let (v, err) = AX.many(e, [kAXRoleAttribute, kAXSubroleAttribute, kAXChildrenAttribute])
            if err == .cannotComplete || AX.failed(v[1]) || AX.failed(v[2]) { whole = false; return }
            guard err == .success, let role = AX.string(v[0]) else { return }
            if Reader.skipped.contains(role) || role == "AXWebArea" && Reader.isAddOn(AX.string(e, kAXURLAttribute)) { return }
            let area = role == "AXWebArea" ? e : area
            if let area, Info.textRoles.contains(role) || AX.string(v[1]) == "AXSecureTextField" {
                let i = Info.read(e), id = AX.string(e, "AXDOMIdentifier") ?? ""
                out.append(Box(element: e, info: i, area: area, order: n, search: i.role == "search box" || role == "AXTextArea" || (id + " " + i.name).range(of: "search|suche|find", options: [.regularExpression, .caseInsensitive]) != nil))
                return
            }
            for c in AX.elements(v[2]) { visit(c, area, depth + 1) }
        }
        visit(window, nil, 0)
        return (out, whole)
    }
    private static func site(_ address: String) -> String? {
        var out = [CChar](repeating: 0, count: Int(LOGINS_SITE_MAX))
        return logins_site(address, address.utf8.count, &out) == LOGINS_OK ? String(cString: out) : nil
    }
    /// The address of the page that holds this box. Every page around it must have the same one.
    private static func home(_ e: AXUIElement, _ window: AXUIElement) throws -> (area: AXUIElement, address: String, site: String) {
        var at: AXUIElement? = e, found: (AXUIElement, String, String)?
        for _ in 0..<250 {
            guard let c = at else { break }
            let (role, bad) = AX.raw(c, kAXRoleAttribute); if bad != .success { throw No.cannotCheck }
            if AX.string(role) == "AXWebArea" {
                guard let url = AX.string(c, kAXURLAttribute), !url.isEmpty else { throw found == nil ? No.cannotCheck : No.inAFrame }
                guard let s = site(url) else { throw found != nil ? No.inAFrame : url.lowercased().hasPrefix("https:") ? No.cannotCheck : No.notSecure }
                if let f = found, f.2 != s { throw No.inAFrame }
                found = found ?? (c, url, s)
            }
            if CFEqual(c, window) { guard let found else { throw No.cannotCheck }; return found }
            at = AX.element(c, kAXParentAttribute)
        }
        throw No.cannotCheck              // it never came to the window, so there can be another page around it
    }
    /// Looks at the page anew, each time.
    func look(_ call: Call) throws -> Page {
        try AX.trusted()
        guard let pid = looksAt(), let way = Browsers.way(pid) else { throw No.noBrowser }
        let isNew = Reader.wake(pid, call, limit: 2)
        guard let window = try? Reader.window(pid), let frame = AX.frame(window) else { throw No.cannotCheck }
        // The window that has the cursor must be the one that lies on top.
        let shown = Guard.windows().filter { $0.pid == pid && $0.layer == 0 && $0.frame.height >= 100 }.map(\.frame)
        let listed = AX.elements(AX.app(pid), kAXWindowsAttribute).filter { AX.string($0, kAXSubroleAttribute) != "AXUnknown" }.compactMap(AX.frame)
        guard SignInRules.isTop(frame, shown: shown, listed: listed + [frame]) else { throw No.notOnTop }
        func read() -> (all: [Box], whole: Bool) { SignIn.boxes(window, until: min(ticks() + 4, call.deadline - 0.5)) }
        var (all, whole) = read()
        if isNew {
            // A browser that was only just asked tells its page bit by bit.
            let end = min(ticks() + 2, call.deadline - 1); var before = -1
            while all.isEmpty || all.count != before, ticks() < end { before = all.count; pause(200); (all, whole) = read() }
        }
        guard whole else { throw No.notWhole }
        let seen = all.filter { SignIn.isVisible($0.info, in: frame) }, secret = seen.filter(\.info.secure), others = seen.filter { !$0.info.secure && !$0.search }
        guard secret.count <= 1 else { throw No.noBox }          // a new password, or a changed one
        var user: AXUIElement?
        if let p = secret.first {
            let near = others.filter { b in b.order < p.order && CFEqual(b.area, p.area) && p.info.frame.midY - b.info.frame.midY < 300 && b.info.frame.minX < p.info.frame.maxX + 400 }
            let named = near.filter { SignInRules.isForUser($0.info.name + " " + (AX.string($0.element, "AXDOMIdentifier") ?? "")) }, fit = named.isEmpty ? near : named
            // Never a guess between two, such as an email and a company's number.
            guard fit.count <= 1 || fit.contains(where: \.info.focused) else { throw No.twoBoxes }
            user = (fit.first(where: \.info.focused) ?? fit.first)?.element
        } else {
            guard let one = others.first(where: \.info.focused) ?? (others.count == 1 ? others[0] : nil) else { throw No.noBox }
            user = one.element
        }
        guard let main = secret.first?.element ?? user else { throw No.noBox }
        let h = try SignIn.home(main, window)
        var page = Page(pid: pid, way: way, window: window, area: h.area, address: h.address, site: h.site, username: user, password: secret.first?.element)
        lock.lock(); defer { lock.unlock() }
        let isSameWindow = last.map { $0.pid == pid && CFEqual($0.window, window) } ?? false
        page.windowId = isSameWindow ? last!.windowId : UUID().uuidString
        page.id = isSameWindow && CFEqual(last!.area, h.area) && last!.address == h.address && CFEqual(last!.password ?? last!.username!, main) ? last!.id : UUID().uuidString
        last = page
        return page
    }
    private func same(_ call: Call, _ id: String) throws -> Page {
        guard let p = try? look(call), p.id == id else { throw Fault.stale("the page is gone") }
        return p
    }
    private static func host(_ site: String) -> String { site.replacingOccurrences(of: "https://", with: "") }

    // MARK: the calls

    func page(_ call: Call) throws -> J {
        do {
            let p = try look(call)
            return ["pageId": p.id, "windowId": p.windowId, "site": p.site, "asks": p.password == nil ? "username" : p.username == nil ? "password" : "both"]
        } catch let no as No {
            // The address of the page in front all the same, so that a login for it can be saved.
            guard let pid = looksAt(), Browsers.way(pid) != nil, let window = try? Reader.window(pid), let area = Reader.webArea(window), let site = AX.string(area, kAXURLAttribute).flatMap(SignIn.site) else { return ["refused": no.rawValue] }
            return ["refused": no.rawValue, "site": site]
        }
    }
    func unlock(_ call: Call, _ vault: Vault) throws -> J {
        let id = try call.p.string("pageId"), where_ = try id.map { SignIn.host(try same(call, $0).site) }
        switch vault.unlock(where_.map { "sign in to \($0)" } ?? "open your logins", until: call.deadline - 2) {
        case .open: return ["answer": "open"]
        case .declined: return ["answer": "declined"]
        case .tooMany: return ["answer": "too_many"]
        case .cannot(let t): return ["answer": ["cannot": t.rawValue]]
        case .failed: throw Fault.failed("the logins could not be read")
        }
    }
    func matches(_ call: Call, _ vault: Vault) throws -> J {
        let p = try same(call, try call.p.need(try call.p.string("pageId"), "pageId")), all = try vault.read()
        return ["matches": all.logins.filter { VaultRules.fits($0, p.site) }.map { ["id": $0.id, "label": $0.label, "protected": $0.protected, "voice": all.settings.approve == "click_or_name"] as J }]
    }

    /// One page: writes, compares, and presses Return once.
    func fill(_ call: Call, _ vault: Vault) throws -> J {
        guard filling.try() else { throw Fault.unavailable("a login is being filled in already") }
        defer { filling.unlock() }
        let since = vault.locks, id = try call.p.need(try call.p.string("pageId"), "pageId"), wanted = try call.p.need(try call.p.string("id"), "id"), press = try call.p.bool("press") ?? false
        /// Before every single thing that is done.
        func mayGo() throws { try call.mayAct(); if vault.locks != since { throw Fault("locked", "locked") } }
        /// why: a word for the log, so that somebody can find out later what was in the way.
        func end(_ r: String, _ why: String? = nil) -> J { why.map { ["result": r, "why": $0] } ?? ["result": r] }
        var page = try same(call, id)
        let all = try vault.read()
        guard let login = all.logins.first(where: { $0.id == wanted && VaultRules.fits($0, page.site) }) else { return end("wrong_site") }
        if login.protected || all.settings.approve == "touch_id", page.password != nil {
            switch vault.prove("fill in “\(login.label)” on \(SignIn.host(page.site))", until: min(call.deadline - 12, ticks() + 40)) {
            case .open: page = try same(call, id)
            case .declined: return end("declined")
            case .tooMany, .cannot, .failed: return end("locked")
            }
        }
        writing.lock(); defer { writing.unlock() }
        try mayGo(); try toFront(page.pid, call)
        if let box = page.username {
            let now = AX.string(box, kAXValueAttribute) ?? ""
            if now != login.username {
                guard try isFree(box, page) else { return end("needs_user", "name_box_covered") }
                // What the browser put in by itself. The user has just chosen this login.
                if !now.isEmpty { try empty(box, page) }
                do { guard try put(login.username, box, page, mayGo, secret: false) else { try? empty(box, page); return end("needs_user", "name_not_in") } } catch { try? empty(box, page); throw error }
            }
            if page.password == nil {
                guard press else { return end("needs_user", "no_password_box") }
                return try enter(box, page, mayGo) ? end("next_page") : end("needs_user", "no_return")
            }
        }
        // The page may do something once the username is in it, such as another address or another box.
        guard let box = page.password, let again = try? look(call), let there = again.password, CFEqual(there, box), again.site == page.site, CFEqual(again.area, page.area) else { return end("needs_user", "page_changed") }
        // The browser's own list for the username lies over this box until the cursor is here.
        try mayGo(); _ = focus(box, page)
        var isClear = try isFree(box, page)
        for _ in 0..<10 where !isClear { try mayGo(); pause(100); isClear = try isFree(box, page) }
        guard isClear, let filled = SignIn.count(box) else { return end("needs_user", "password_box_covered") }
        try mayGo()
        if filled > 0 { try empty(box, page); try mayGo() }
        let kept = Kept(login.password, box, page); lock.lock(); fills.append(kept); lock.unlock()       // before the first letter, so that nothing can slip out
        // A lock just before that line didn't see it. Nothing was typed yet.
        if vault.locks != since { lock.lock(); kept.secret = nil; fills.removeAll { $0 === kept }; lock.unlock(); throw Fault("locked", "locked") }
        defer { kept.start() }                    // also after a no, because a page can have copied what was in the box for a moment
        do { guard try put(login.password, box, page, mayGo, secret: true) else { try empty(box, page); return end("needs_user", "password_not_in") } } catch { try empty(box, page); throw error }
        if press {
            do { guard try enter(box, page, mayGo) else { try empty(box, page); return end("needs_user", "no_return") } } catch { try empty(box, page); throw error }
        }
        return end("filled")
    }

    // MARK: the box

    /// Of a password box only this is ever read.
    private static func count(_ e: AXUIElement) -> Int? {
        if let n = AX.attr(e, kAXNumberOfCharactersAttribute) as? NSNumber { return n.intValue }
        return AX.string(e, kAXValueAttribute).map(\.utf16.count)
    }
    /// It can be seen, takes text, has nothing on top of it, and its page still has the address that was asked about.
    private func isFree(_ e: AXUIElement, _ p: Page) throws -> Bool {
        let i = Info.read(e)
        guard i.error == .success, let frame = AX.frame(p.window), SignIn.isVisible(i, in: frame), let h = try? SignIn.home(e, p.window), h.site == p.site, h.address == p.address else { return false }
        let middle = CGPoint(x: i.frame.midX, y: i.frame.midY)
        return (AX.isCovered(e, at: middle, p.pid) == false || SignIn.isUnderAddOn(middle, p.pid)) && isFront(p.pid) && isOnTop(middle, p.pid)
    }
    /// The list of another password manager opens below the box it belongs to, and so over the next one. An extension can read the page anyway, so it is no trap.
    private static func isUnderAddOn(_ at: CGPoint, _ pid: pid_t) -> Bool {
        var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(AX.app(pid), Float(at.x), Float(at.y), &hit) == .success, let hit else { return false }
        return areas(around: hit).contains { Reader.isAddOn(AX.string($0, kAXURLAttribute)) }
    }
    private func focus(_ e: AXUIElement, _ p: Page) -> Bool {
        AXUIElementSetAttributeValue(e, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        for _ in 0..<12 { if AX.bool(e, kAXFocusedAttribute) == true { return true }; pause(25) }
        return false
    }
    /// Writes into an empty box and compares. Of a password only the number of dots.
    private func put(_ text: String, _ e: AXUIElement, _ p: Page, _ mayGo: () throws -> Void, secret: Bool) throws -> Bool {
        func isIn() -> Bool { secret ? [text.utf16.count, text.count].contains(SignIn.count(e) ?? -1) : AX.string(e, kAXValueAttribute) == text }
        guard focus(e, p) else { return false }
        try mayGo()
        if p.way == .value {
            guard isFront(p.pid), AXUIElementSetAttributeValue(e, kAXValueAttribute as CFString, text as CFString) == .success else { return false }
            for _ in 0..<40 { if isIn() { return true }; try mayGo(); pause(25) }
            return false
        }
        for (n, ch) in text.enumerated() {
            try mayGo()
            // Asked before each letter: keys go where the cursor is.
            guard isFront(p.pid), AX.bool(e, kAXFocusedAttribute) == true else { return false }
            let before = SignIn.count(e) ?? n
            try Input.shared.letter(String(ch), to: p.pid, mayGo)
            var came = false
            for _ in 0..<60 where !came { pause(5); came = (SignIn.count(e) ?? 0) > before }
            guard came else { return false }
        }
        return isIn()
    }
    /// Return, once. Only while the cursor is in this very box.
    private func enter(_ e: AXUIElement, _ p: Page, _ mayGo: () throws -> Void) throws -> Bool {
        guard focus(e, p), isFront(p.pid), let h = try? SignIn.home(e, p.window), h.site == p.site, h.address == p.address else { return false }
        try mayGo()
        try Input.shared.letter(nil, to: p.pid, mayGo)
        return true
    }
    /// Also after a stop. Never leaves half a password behind without saying so.
    /// What was written can show up a moment later. So it is emptied even if it looks empty, and then has to stay so.
    private func empty(_ e: AXUIElement, _ p: Page) throws {
        let end = ticks() + 4; var calm = 0, tries = 0
        while ticks() < end {
            if AX.raw(e, kAXRoleAttribute).1 == .invalidUIElement { return }              // gone with its page
            if tries > 0, SignIn.count(e) == 0 { calm += 1; if calm == 6 { return } }
            else {
                calm = 0; tries += 1
                AXUIElementSetAttributeValue(e, kAXValueAttribute as CFString, "" as CFString)
                if p.way == .keys || tries > 3, isFront(p.pid), AX.bool(e, kAXFocusedAttribute) == true { Input.shared.clearBox(p.pid) }
            }
            pause(60)
        }
        throw Fault("not_emptied", "the box could not be emptied")
    }
    /// Isaac quits: a box that is being filled is emptied first.
    func settle(_ seconds: Double) { if writing.lock(before: Date() + seconds) { writing.unlock() } }

    // MARK: afterwards

    /// One password that was filled in: where it stands, and for how long nothing may leave that holds it.
    final class Kept {
        let pid: pid_t, box: AXUIElement, page: Page, frame: CGRect, domId: String?
        fileprivate(set) var secret: Secret?
        /// Like Date.now().
        fileprivate(set) var to = Double.infinity
        private let started: Date?
        fileprivate let addresses: [String]
        private let key = SymmetricKey(size: .bits256), print: Data
        init(_ text: String, _ box: AXUIElement, _ page: Page) {
            secret = Secret(exactly: text); pid = page.pid; self.box = box; self.page = page
            frame = AX.frame(box) ?? .zero; domId = AX.string(box, "AXDOMIdentifier")
            started = NSRunningApplication(processIdentifier: pid)?.launchDate; addresses = SignIn.areas(around: box).compactMap { AX.string($0, kAXURLAttribute) }
            print = Data(HMAC<SHA256>.authenticationCode(for: Data(text.utf8), using: key))
        }
        /// The two minutes begin once it is in.
        fileprivate func start() {
            SignIn.shared.lock.lock(); to = Date().timeIntervalSince1970 * 1000 + SignIn.minutes * 60_000; SignIn.shared.lock.unlock()
            Lanes.free.asyncAfter(deadline: .now() + SignIn.minutes * 60) { SignIn.shared.wipe(self) }
        }
        /// Without the password, so also after the two minutes.
        func holds(_ text: String) -> Bool { Data(HMAC<SHA256>.authenticationCode(for: Data(text.utf8), using: key)) == print }
        /// The browser was quit, or another program has its number by now.
        var isOver: Bool { guard let app = NSRunningApplication(processIdentifier: pid) else { return true }; return app.isTerminated || app.launchDate != started }
    }
    private var fills: [Kept] = []                                    // under `lock`
    private var all: [Kept] { lock.lock(); defer { lock.unlock() }; return fills }
    private func wipe(_ k: Kept) { lock.lock(); k.secret = nil; if k.to == .infinity { k.to = Date().timeIntervalSince1970 * 1000 + SignIn.minutes * 60_000 }; lock.unlock() }
    /// At every lock. What was read in the two minutes stays inside from now on, because nobody can search it any more.
    func forget() { all.forEach(wipe) }

    /// "Show password" turns it into an ordinary text box, and the browser may make a new one for that. It stays a password box until its page is gone.
    func isFilled(_ e: AXUIElement, _ pid: pid_t? = nil) -> Bool {
        let some = all; guard !some.isEmpty else { return false }
        for k in some where (pid == nil || pid == k.pid) && AX.pid(e) == AX.pid(k.box) {
            if CFEqual(k.box, e) { return true }
            if let v = AX.string(e, kAXValueAttribute), k.holds(v) { return true }
            if let id = k.domId, !id.isEmpty, AX.string(e, "AXDOMIdentifier") == id, let area = SignIn.areas(around: e).first, CFEqual(area, k.page.area) || AX.string(area, kAXURLAttribute) == k.page.address { return true }
        }
        return false
    }
    /// The page something is in, and those around that.
    private static func areas(around e: AXUIElement) -> [AXUIElement] {
        var at: AXUIElement? = e, out: [AXUIElement] = []
        for _ in 0..<250 { guard let c = at else { break }; if AX.string(c, kAXRoleAttribute) == "AXWebArea" { out.append(c) }; at = AX.element(c, kAXParentAttribute) }
        return out
    }
    /// All pages the browser shows, in all its windows. nil: it doesn't say.
    /// Chrome keeps a page that was left alive, and it still tells its old places. So the way goes from the windows down.
    private static func pages(_ pid: pid_t, until end: Double) -> [AXUIElement]? {
        let (all, err) = AX.raw(AX.app(pid), kAXWindowsAttribute); if err == .cannotComplete { return nil }
        var q = AX.elements(all), i = 0, out: [AXUIElement] = []
        while i < q.count {
            guard i < 10_000, ticks() < end else { return nil }
            let (v, err) = AX.many(q[i], [kAXRoleAttribute, kAXChildrenAttribute]); i += 1
            if err == .cannotComplete || AX.failed(v[1]) { return nil }
            if AX.string(v[0]) == "AXWebArea" { out.append(q[i - 1]) } else { q += AX.elements(v[1]) }
        }
        return out
    }
    /// What must be black in a picture, or nil if nobody can tell where it is.
    func areas(until end: Double) -> [CGRect]? {
        var out: [CGRect] = [], known: [pid_t: [AXUIElement]?] = [:], read: [(area: AXUIElement, boxes: [Box], whole: Bool)] = []
        for k in all {
            if k.isOver { drop(k); continue }
            let shown = known[k.pid] ?? SignIn.pages(k.pid, until: min(end, ticks() + 1)); known[k.pid] = .some(shown)
            let its = shown?.first { AX.inside(k.page.area, $0, steps: 250) }
            let (role, err) = AX.raw(k.box, kAXRoleAttribute)
            // A page can have a process of its own, which ends with it.
            if err == .cannotComplete, kill(AX.pid(k.box), 0) == 0 || errno != ESRCH { return nil }
            if role != nil, shown == nil || its != nil {
                let (at, e1) = AX.raw(k.box, kAXPositionAttribute), (size, e2) = AX.raw(k.box, kAXSizeAttribute), (kind, e3) = AX.raw(k.box, kAXSubroleAttribute)
                if [e1, e2, e3].contains(.cannotComplete) { return nil }
                if let f = AX.rect(at, size), f.width >= 1 { out.append(f) }
                // A new one can lie in its place after “Show password”.
                if AX.string(kind) != "AXSecureTextField" { out.append(k.frame) }
                continue
            }
            // The same page with a new box, or the same one loaded again, and what was in it can have come back.
            guard let shown else { return nil }
            let mine = shown.filter { a in its.map { CFEqual($0, a) } ?? false || AX.string(a, kAXURLAttribute).map(k.addresses.contains) ?? false }
            if mine.isEmpty { drop(k) }
            for area in mine {
                if !read.contains(where: { CFEqual($0.area, area) }) { let (b, w) = SignIn.boxes(area, until: min(end, ticks() + 1.5)); read.append((area, b, w)) }
                let r = read.first { CFEqual($0.area, area) }!, found = r.boxes.filter { isFilled($0.element, k.pid) }.map(\.info.frame)
                if found.isEmpty, !r.whole { return nil }
                out += found
            }
        }
        return out
    }
    /// Its page is gone, and the two minutes are long over.
    private func drop(_ k: Kept) { lock.lock(); if Date().timeIntervalSince1970 * 1000 > k.to + 600_000 { fills.removeAll { $0 === k } }; lock.unlock() }

    /// app: nil if nobody knows whose it is. at: when the reading began, in ms. words: gives the lines of the picture.
    func mayLeave(app: pid_t?, at: Double, texts: [String], words: () throws -> [String] = { [] }) -> Bool {
        let touched = all.filter { k in
            guard at <= k.to else { return false }           // also if it began long before: it can have ended after the filling
            // Pages can belong to a helper of the browser. Only another ordinary app is surely not it.
            return app == nil || app == k.pid || NSRunningApplication(processIdentifier: app!)?.activationPolicy != .regular
        }
        if touched.isEmpty { return true }
        lock.lock(); let secrets = touched.map { $0.secret?.text }; lock.unlock()
        guard !secrets.contains(nil), let lines = try? words() else { return false }
        return !secrets.contains { s in texts.contains { SignInRules.isIn(s!, $0) } || SignInRules.isSeen(s!, lines) }
    }
    func mayLeave(_ call: Call) throws -> J {
        let app = try call.p.int("app").map(pid_t.init), at = try call.p.need((call.p.raw["at"] as? NSNumber)?.doubleValue, "at"), texts = try call.p.strings("texts") ?? [], picture = try call.p.string("picture")
        return ["may": mayLeave(app: app, at: at, texts: texts) {
            guard let picture else { return [] }
            guard let d = Data(base64Encoded: picture), let s = CGImageSourceCreateWithData(d as CFData, nil), let i = CGImageSourceCreateImageAtIndex(s, 0, nil) else { throw Fault.bad("'picture' is none") }
            return try Picture.lines(in: i, call.left - 0.3)
        }]
    }
}
