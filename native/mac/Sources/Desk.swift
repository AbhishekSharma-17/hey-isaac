// Apps, windows, files, clipboard, media keys, volume and browser tabs.
import AppKit
import AudioToolbox
import CoreServices
import UniformTypeIdentifiers

/// Runs something that may take for ever in a thread of its own. After the limit nobody waits for it any more.
func within<T>(_ limit: Double, _ what: String, _ work: @escaping () throws -> T) throws -> T {
    let done = DispatchSemaphore(value: 0), lock = NSLock(); var answer: Result<T, Error>?
    DispatchQueue.global(qos: .userInitiated).async { let r = Result { try work() }; lock.lock(); answer = r; lock.unlock(); done.signal() }
    _ = done.wait(timeout: .now() + max(0, limit))
    lock.lock(); defer { lock.unlock() }
    guard let answer else { throw Fault.timeout("\(what) took too long") }
    return try answer.get()
}

extension Apps {
    struct Installed { let name: String, path: String }
    static func installed() -> [Installed] {
        let f = FileManager.default; var out: [String: Installed] = [:]
        func look(_ folder: String, deeper: Bool) {
            for n in (try? f.contentsOfDirectory(atPath: folder)) ?? [] where !n.hasPrefix(".") {
                let p = folder + "/" + n; var dir: ObjCBool = false
                if n.hasSuffix(".app") { let s = f.displayName(atPath: p); out[p] = Installed(name: s.hasSuffix(".app") ? String(s.dropLast(4)) : s, path: p) }
                else if deeper, f.fileExists(atPath: p, isDirectory: &dir), dir.boolValue { look(p, deeper: false) }
            }
        }
        for d in ["/System/Applications", "/Applications", NSHomeDirectory() + "/Applications"] { look(d, deeper: true) }
        look("/System/Library/CoreServices/Applications", deeper: false)        // Archive Utility, Wireless Diagnostics and the like
        let finder = "/System/Library/CoreServices/Finder.app"; out[finder] = Installed(name: f.displayName(atPath: finder).replacingOccurrences(of: ".app", with: ""), path: finder)
        return out.values.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }
    static func list(_ call: Call) throws -> J {
        let running = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && !Guard.isUs($0.processIdentifier) }, front = front()
        var byPath: [String: NSRunningApplication] = [:]; for r in running { if let p = r.bundleURL?.path { byPath[p] = r } }
        func j(_ name: String, _ path: String?, _ r: NSRunningApplication?) -> J {
            var o: J = ["name": name]; o["path"] = path
            if let r { o["pid"] = Int(r.processIdentifier); o["bundle"] = r.bundleIdentifier; if r.processIdentifier == front { o["front"] = true } }
            return o
        }
        var apps = installed().map { a in j(a.name, a.path, byPath.removeValue(forKey: a.path)) }
        apps += byPath.values.map { j($0.localizedName ?? "", $0.bundleURL?.path, $0) }
        return ["apps": apps]
    }
    static let iconBar = "AXExtrasMenuBar"
    /// The programs with an icon at the right end of the menu bar. Many have no window and are in no other list.
    static func icons(_ call: Call) throws -> J {
        try AX.trusted()
        let all = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy != .prohibited && !Guard.isUs($0.processIdentifier) && !Guard.isPrivate($0.processIdentifier) }
        var has = [Bool](repeating: false, count: all.count); let lock = NSLock()
        // Each may take its time to answer, so they are asked side by side.
        DispatchQueue.concurrentPerform(iterations: all.count) { i in
            let bar = AX.element(AX.app(all[i].processIdentifier), iconBar), found = bar.map { !AX.elements($0, kAXChildrenAttribute).isEmpty } ?? false
            lock.lock(); has[i] = found; lock.unlock()
        }
        return ["apps": zip(all, has).filter(\.1).map { app, _ in Reader.about(app.processIdentifier) }]
    }
    /// The whole name, or else the only one that begins with it.
    static func match(_ name: String, _ all: [Installed]) throws -> Installed {
        let n = Picture.plain(name.hasSuffix(".app") ? String(name.dropLast(4)) : name)
        guard !n.isEmpty else { throw Fault.bad("'app' is empty") }
        let file = { (a: Installed) in Picture.plain(((a.path as NSString).lastPathComponent as NSString).deletingPathExtension) }
        let whole = all.filter { Picture.plain($0.name) == n || file($0) == n }
        let hits = whole.isEmpty ? all.filter { Picture.plain($0.name).hasPrefix(n) || file($0).hasPrefix(n) } : whole
        guard let first = hits.first else { throw Fault.missing("no app has this name") }
        guard hits.count == 1 else { throw Fault("ambiguous", "more than one app fits: " + hits.prefix(6).map(\.name).joined(separator: ", ")) }
        return first
    }
    /// Only from the folders where apps belong. Another one could be a download, and starting it is the command tool's job, with its own question.
    static func isInstalled(_ url: URL) -> Bool {
        let path = Files.plain(url.path)
        return ["/Applications/", "/System/", NSHomeDirectory() + "/Applications/"].contains { path.hasPrefix($0) } || installed().contains { Files.plain($0.path) == path }      // some are only a link there
    }
    static func locate(_ app: String) throws -> URL {
        let url = try place(app)
        guard isInstalled(url) else { throw Fault.refused("this app is not in an Applications folder") }
        return url
    }
    private static func place(_ app: String) throws -> URL {
        if app.hasPrefix("/") {
            guard app.hasSuffix(".app"), FileManager.default.fileExists(atPath: app) else { throw Fault.missing("there is no app at this path") }
            return URL(fileURLWithPath: app)
        }
        if app.contains("."), let u = NSWorkspace.shared.urlForApplication(withBundleIdentifier: app) { return u }
        return URL(fileURLWithPath: try match(app, installed()).path)
    }
    /// `app` is a name, a bundle id or a path.
    static func open(_ call: Call) throws -> J {
        let url = try locate(try call.p.need(try call.p.string("app"), "app"))
        let c = NSWorkspace.OpenConfiguration(); c.activates = true; c.promptsUserIfNeeded = false
        let pid = try launch(call) { NSWorkspace.shared.openApplication(at: url, configuration: c, completionHandler: $0) }
        return try after(call, pid)
    }
    /// The same as Quit in the app's own menu, so it may ask about unsaved work first and stay.
    static func quit(_ call: Call) throws -> J {
        let pid = pid_t(try call.p.need(try call.p.int("app"), "app"))
        guard !Guard.isUs(pid) else { throw Fault.refused("this is Isaac itself") }
        guard let app = NSRunningApplication(processIdentifier: pid), app.activationPolicy == .regular else { throw Fault.missing("this app is not open") }
        guard app.bundleIdentifier != "com.apple.finder" else { throw Fault.refused("the Finder is always open") }
        try call.mayAct(); call.sent = true
        guard app.terminate() else { call.sent = false; throw Fault.failed("the app did not take it") }
        let isGone = Act.until(call, 45, 100) { kill(pid, 0) != 0 }
        return ["status": isGone ? "done" : "unsure", "via": "system"]
    }
    static func launch(_ call: Call, _ start: (@escaping (NSRunningApplication?, Error?) -> Void) -> Void) throws -> pid_t {
        let done = DispatchSemaphore(value: 0); var pid: pid_t = 0, error: Error?
        try call.mayAct(); call.sent = true
        start { a, e in pid = a?.processIdentifier ?? 0; error = e; done.signal() }
        guard done.wait(timeout: .now() + max(0.1, call.left - 1.2)) == .success else { throw Fault.timeout("macOS is still opening it") }
        if let error { call.sent = false; throw Fault.failed("macOS did not open it: \((error as NSError).localizedDescription)") }
        return pid
    }
    /// An app whose windows all lie in the Dock comes to the front without any. A click on its icon would bring one back.
    static func raise(_ pid: pid_t, _ call: Call) throws {
        func shows() -> Bool { Guard.windows().contains { $0.pid == pid && $0.layer == 0 } }
        guard !shows(), let w = AX.elements(AX.app(pid), kAXWindowsAttribute).first(where: { AX.bool($0, kAXMinimizedAttribute) == true }) else { return }
        try call.mayAct()
        AXUIElementSetAttributeValue(w, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
        // It flies up for half a second, and until then it is neither whole nor in its place.
        if Act.until(call, 20, 50, { AX.bool(w, kAXMinimizedAttribute) == false && shows() }) { pause(400) }
    }
    /// Opening worked. Whether the app also came to the front is told, not guessed.
    static func after(_ call: Call, _ pid: pid_t) throws -> J {
        if AXIsProcessTrusted(), (try? Guard.check(pid)) != nil { try? bringForward(pid, call); try? raise(pid, call) }
        return ["status": "done", "via": "system", "pid": Int(pid), "front": front() == pid]
    }
}

enum Windows {
    static func list(_ call: Call) throws -> J {
        guard try call.p.int("app") != nil else {
            // From the window server: every app at once. Only the Notification Center is asked, for where its cards are. Titles need the permission to see the screen.
            let all = Guard.windows()
            return ["windows": all.filter { !Guard.isUs($0.pid) }.map { w in
                var j = box(Guard.cards(w) ?? w.frame); j["id"] = Int(w.id); j["layer"] = w.layer; j["pid"] = Int(w.pid); j["app"] = NSRunningApplication(processIdentifier: w.pid)?.localizedName ?? ""
                if Guard.isClear(w) || Guard.isGlass(w, in: all) { j["clear"] = true }
                if Guard.isDock(w.pid) { j["dock"] = true }
                if !w.title.isEmpty, !Guard.isPrivate(w.pid) { j["title"] = w.title }
                return j
            }]
        }
        try AX.trusted()
        let pid = try Reader.target(call.p); try Guard.check(pid)
        let (v, err) = AX.raw(AX.app(pid), kAXWindowsAttribute)
        if err == .cannotComplete { throw Fault.timeout("the app did not answer") }
        return ["windows": AX.elements(v).prefix(100).map { w in
            let i = Info.read(w); var j = box(AX.frame(w) ?? .zero)
            j["ref"] = Things.shared.ref(w, pid: pid, role: i.role, name: i.ax == "AXWindow" ? "" : i.name); j["title"] = i.name; j["pid"] = Int(pid)
            if AX.bool(w, kAXMinimizedAttribute) == true { j["minimized"] = true }
            if AX.bool(w, kAXMainAttribute) == true { j["main"] = true }
            return j
        }]
    }
    static let places = ["left", "right", "top", "bottom", "fill", "center"]
    /// In points from the top left. `area` is the screen without menu bar and Dock.
    static func target(_ how: String, _ area: CGRect, _ now: CGRect) -> CGRect? {
        let w = (area.width / 2).rounded(.down), h = (area.height / 2).rounded(.down)
        switch how {
        case "left": return CGRect(x: area.minX, y: area.minY, width: w, height: area.height)
        case "right": return CGRect(x: area.maxX - w, y: area.minY, width: w, height: area.height)
        case "top": return CGRect(x: area.minX, y: area.minY, width: area.width, height: h)
        case "bottom": return CGRect(x: area.minX, y: area.maxY - h, width: area.width, height: h)
        case "fill": return area
        case "center":
            let s = CGSize(width: min(now.width, area.width), height: min(now.height, area.height))
            return CGRect(x: (area.midX - s.width / 2).rounded(), y: (area.midY - s.height / 2).rounded(), width: s.width, height: s.height)
        default: return nil
        }
    }
    /// `how` is one of `places`, "minimize" or "restore". Or `to`, an area. The answer has the area from before, for undo.
    static func arrange(_ call: Call) throws -> J {
        try AX.trusted()
        let how = try call.p.string("how"), to = try call.p.rect("to")
        guard (how != nil) != (to != nil), how == nil || (places + ["minimize", "restore"]).contains(how!) else { throw Fault.bad("'how' must be one of \((places + ["minimize", "restore"]).joined(separator: ", ")), or give 'to'") }
        let e: AXUIElement
        if try call.p.string("ref") != nil { e = try Act.thing(call).0 } else { let pid = try Reader.named(call.p); try Guard.check(pid); e = try Reader.window(pid) }
        AXUIElementSetMessagingTimeout(e, AX.actionTimeout)
        guard AX.string(e, kAXRoleAttribute) == kAXWindowRole else { throw Fault.bad("this is not a window") }
        guard let old = AX.frame(e) else { throw Fault.unavailable("this window does not say where it is") }
        if how == "minimize" || how == "restore" {
            let down = how == "minimize"
            guard AX.settable(e, kAXMinimizedAttribute), !down || AX.element(e, kAXMinimizeButtonAttribute).map({ AX.bool($0, kAXEnabledAttribute) != false }) == true else { throw Fault.unavailable("this window can't be minimized") }
            try Act.send(call, "minimizing", to: e) { AXUIElementSetAttributeValue($0, kAXMinimizedAttribute as CFString, down ? kCFBooleanTrue : kCFBooleanFalse) }
            if Act.until(call, 30, 50, { AX.bool(e, kAXMinimizedAttribute) == down }) { return Act.done.merging(["before": box(old)]) { $1 } }
            throw Fault.failed("the window did not say that it is minimized or back")
        }
        if AX.bool(e, "AXFullScreen") == true { throw Fault.unavailable("this window fills the whole screen, leave that first") }
        let screens = try onMain { () -> [CGRect] in
            let top = NSScreen.screens.first?.frame.height ?? 0
            return NSScreen.screens.map { CGRect(x: $0.visibleFrame.minX, y: top - $0.visibleFrame.maxY, width: $0.visibleFrame.width, height: $0.visibleFrame.height) }
        }
        func share(_ r: CGRect) -> CGFloat { let i = r.intersection(old); return i.isNull ? 0 : i.width * i.height }
        guard let area = screens.max(by: { share($0) < share($1) }), let goal = to ?? target(how!, area, old) else { throw Fault.failed("no screen") }
        guard screens.contains(where: { $0.intersects(goal) }) else { throw Fault.bad("this area is on no screen") }
        guard AX.settable(e, kAXPositionAttribute) else { throw Fault.unavailable("this window can't be moved") }
        let resize = AX.settable(e, kAXSizeAttribute)
        func move() throws { var p = goal.origin; try Act.send(call, "moving", to: e) { AXUIElementSetAttributeValue($0, kAXPositionAttribute as CFString, AXValueCreate(.cgPoint, &p)!) } }
        try move()
        if resize {
            var s = goal.size
            do { try Act.send(call, "resizing", to: e) { AXUIElementSetAttributeValue($0, kAXSizeAttribute as CFString, AXValueCreate(.cgSize, &s)!) } } catch { call.sent = true; throw error }
            try? move()                                   // it may have been too big for its new place before
            call.sent = true
        }
        pause(80)
        guard let new = AX.frame(e) else { throw Fault.timeout("the app did not say where the window is now") }
        // Some windows keep a smallest size or whole lines, so the size may differ. The place may not.
        let there = abs(new.minX - goal.minX) < 30 && abs(new.minY - goal.minY) < 30
        return ["status": there ? "done" : "unsure", "via": "accessibility", "before": box(old), "now": box(new)]
    }
}

enum Files {
    static let kinds = ["folder": "public.folder", "pdf": "com.adobe.pdf", "picture": "public.image", "film": "public.movie", "sound": "public.audio",
                        "text": "public.text", "presentation": "public.presentation", "spreadsheet": "public.spreadsheet", "archive": "public.archive"]
    static func query(_ words: String, _ kind: String?) throws -> String {
        let parts = words.split(whereSeparator: \.isWhitespace).prefix(12)
        guard !parts.isEmpty || kind != nil, words.count <= 300 else { throw Fault.bad("'words' must be 1 to 300 characters") }
        var q = parts.map { w in "kMDItemDisplayName == \"*" + w.map { "\\\"*?'".contains($0) ? "\\\($0)" : String($0) }.joined() + "*\"cd" }
        if let kind { guard let t = kinds[kind] else { throw Fault.bad("'kind' must be one of \(kinds.keys.sorted().joined(separator: ", "))") }; q.append("kMDItemContentTypeTree == \"\(t)\"") }
        return q.joined(separator: " && ")
    }
    /// By name, through Spotlight. The newest used come first.
    static func find(_ call: Call) throws -> J {
        let q = try query(try call.p.string("words") ?? "", try call.p.string("kind")), folder = try call.p.string("folder") ?? NSHomeDirectory(), most = try call.p.int("max", 20, 1...200)
        var dir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: folder, isDirectory: &dir), dir.boolValue else { throw Fault.missing("the folder is not there") }
        let home = NSHomeDirectory() + "/Library/", cloud = ["Mobile Documents/", "CloudStorage/"]      // iCloud Drive, and the others
        let hits = try within(call.left - 0.2, "the search") { () -> [(J, Date)] in
            guard let m = MDQueryCreate(nil, q as CFString, nil, nil) else { throw Fault.failed("Spotlight did not take the search") }
            MDQuerySetSearchScope(m, [folder] as CFArray, 0); MDQuerySetMaxCount(m, 3000)
            guard MDQueryExecute(m, CFOptionFlags(kMDQuerySynchronous.rawValue)) else { throw Fault.failed("Spotlight did not search") }
            return (0..<MDQueryGetResultCount(m)).compactMap { n in
                let item = unsafeBitCast(MDQueryGetResultAtIndex(m, n), to: MDItem.self)
                guard let path = MDItemCopyAttribute(item, kMDItemPath) as? String, !path.hasPrefix(home) || cloud.contains(where: { path.hasPrefix(home + $0) }), !path.contains("/node_modules/"), !path.contains("/.") else { return nil }
                let changed = MDItemCopyAttribute(item, kMDItemContentModificationDate) as? Date, used = MDItemCopyAttribute(item, kMDItemLastUsedDate) as? Date
                var j: J = ["path": path, "name": MDItemCopyAttribute(item, kMDItemDisplayName) as? String ?? (path as NSString).lastPathComponent]
                j["kind"] = MDItemCopyAttribute(item, kMDItemKind) as? String
                j["changed"] = changed.map { Int($0.timeIntervalSince1970 * 1000) }
                return (j, max(used ?? .distantPast, changed ?? .distantPast))
            }
        }
        return ["files": hits.sorted { $0.1 > $1.1 }.prefix(most).map(\.0), "found": hits.count]
    }
    /// Without links, and without macOS' second name for the whole disk.
    static func plain(_ path: String) -> String {
        let p = URL(fileURLWithPath: path).resolvingSymlinksInPath().path, disk = "/System/Volumes/Data"
        return p.lowercased().hasPrefix(disk.lowercased() + "/") ? String(p.dropFirst(disk.count)) : p
    }
    private static func file(_ call: Call) throws -> URL {
        let path = try call.p.need(try call.p.string("path"), "path")
        guard path.hasPrefix("/"), !path.utf8.contains(0) else { throw Fault.bad("'path' must be a full path") }
        guard FileManager.default.fileExists(atPath: path) else { throw Fault.missing("the file is not there") }
        return URL(fileURLWithPath: path).resolvingSymlinksInPath()
    }
    /// What a Finder alias points to. It can have any name and lead to a program.
    static func real(_ url: URL) throws -> URL {
        var u = url
        for _ in 0..<5 {
            guard try u.resourceValues(forKeys: [.isAliasFileKey]).isAliasFile == true else { return u }
            guard let to = try? URL(resolvingAliasFileAt: u, options: [.withoutUI, .withoutMounting]) else { throw Fault.missing("what this alias points to is not there") }
            u = to.resolvingSymlinksInPath()
        }
        throw Fault.refused("this alias leads round and round")
    }
    private static let runners: Set<String> = ["com.apple.terminal", "com.googlecode.iterm2", "dev.warp.warp-stable", "net.kovidgoyal.kitty", "com.github.wez.wezterm", "com.mitchellh.ghostty",
                                               "org.alacritty", "com.apple.javalauncher", "org.python.pythonlauncher", "com.apple.automator.runner", "com.apple.shortcuts", "com.apple.installer", "com.apple.archiveutility.xip"]
    /// Opening such a file would start a program or lead somewhere else. That is the command tool's job, with its own question.
    static func starts(_ url: URL, with app: URL?) -> Bool {
        let type = (try? url.resourceValues(forKeys: [.contentTypeKey]))?.contentType, ends = url.pathExtension.lowercased()
        if ["command", "tool", "terminal", "workflow", "action", "jar", "pkg", "mpkg", "inetloc", "fileloc", "webloc", "url", "scpt", "scptd", "applescript", "prefpane", "saver", "mobileconfig", "shortcut"].contains(ends) { return true }
        if let type, UTType("com.apple.internet-location").map({ type.conforms(to: $0) }) ?? false { return true }
        if let type, type.conforms(to: .application) || type.conforms(to: .unixExecutable) { return true }
        guard let id = app.flatMap({ Bundle(url: $0)?.bundleIdentifier })?.lowercased() else { return false }
        return runners.contains(id)
    }
    /// What opening it in the Finder would do. nil: it can't be looked at.
    static func kind(_ file: URL) -> String? {
        guard let url = try? real(file.resolvingSymlinksInPath()), let v = try? url.resourceValues(forKeys: [.isDirectoryKey, .isPackageKey, .contentTypeKey]),
              let folder = v.isDirectory, let package = v.isPackage, v.contentType != nil else { return nil }
        if folder, !package { return "folder" }
        return starts(url, with: NSWorkspace.shared.urlForApplication(toOpen: url)) ? "program" : "document"
    }
    /// With the app that belongs to it, or with `app`.
    static func open(_ call: Call) throws -> J {
        let url = try real(try file(call)), with = try call.p.string("app").map { try Apps.locate($0) } ?? NSWorkspace.shared.urlForApplication(toOpen: url)
        guard !starts(url, with: with) else { throw Fault.refused("opening this would start a program") }
        guard let with else { throw Fault.missing("no app is known for this kind of file") }
        guard Apps.isInstalled(with) else { throw Fault.refused("the app for this kind of file is not in an Applications folder") }
        let c = NSWorkspace.OpenConfiguration(); c.activates = true
        return try Apps.after(call, try Apps.launch(call) { NSWorkspace.shared.open([url], withApplicationAt: with, configuration: c, completionHandler: $0) })
    }
    static func show(_ call: Call) throws -> J {
        let url = try file(call); try call.mayAct(); call.sent = true
        try onMain { NSWorkspace.shared.activateFileViewerSelecting([url]) }
        return ["status": "done", "via": "system"]
    }
    /// Will the Finder ask before it empties the Bin? The user can switch that off in its settings.
    static func binAsks(_ call: Call) -> J {
        let finder = "com.apple.finder" as CFString
        CFPreferencesAppSynchronize(finder)
        let on = CFPreferencesCopyAppValue("FinderWarnOnEmptyTrash" as CFString, finder)
        return ["asks": on == nil || (on as? Bool) == true]
    }
    /// A web address in the normal browser or in `app`.
    static func web(_ call: Call) throws -> J {
        let text = try call.p.need(try call.p.string("url"), "url")
        guard let url = URL(string: text), ["http", "https"].contains(url.scheme?.lowercased() ?? ""), url.host?.isEmpty == false else { throw Fault.bad("only http and https addresses can be opened") }
        guard let with = try call.p.string("app").map({ try Apps.locate($0) }) ?? NSWorkspace.shared.urlForApplication(toOpen: url) else { throw Fault.missing("there is no browser") }
        let c = NSWorkspace.OpenConfiguration(); c.activates = true
        return try Apps.after(call, try Apps.launch(call) { NSWorkspace.shared.open([url], withApplicationAt: with, configuration: c, completionHandler: $0) })
    }
}

extension Clipboard {
    private static let secretTypes = ["org.nspasteboard.ConcealedType", "com.agilebits.onepassword"]
    private static let lock = NSLock()
    private static var timer: DispatchSourceTimer?, last = 0, from: (bundle: String, secret: Bool)?
    private static var front: (pid: pid_t, secret: Bool) = (0, false)       // at the last look
    private static var missed = false            // a private app was in front while nobody could look at the counter
    static func marked(_ b: NSPasteboard) -> Bool { (b.types ?? []).contains { secretTypes.contains($0.rawValue) } }
    /// macOS does not say who copied something. So from the first call on, this notes which app was in front when it changed.
    /// It gets a counter only, never the contents.
    private static func look(_ n: Int) {
        lock.lock(); defer { lock.unlock() }
        let pid = Apps.front() ?? 0, before = front
        if pid != before.pid { front = (pid, pid != 0 && Guard.isPrivate(pid)) }
        defer { missed = false }
        guard n != last else { return }
        last = n
        // Somebody may have copied in a password manager and switched away since the last look.
        from = (NSRunningApplication(processIdentifier: pid)?.bundleIdentifier ?? "", front.secret || before.secret || missed)
    }
    /// This and `isSecret` only inside `alone`.
    static func watch() {
        lock.lock(); defer { lock.unlock() }
        guard timer == nil else { return }
        last = NSPasteboard.general.changeCount
        let t = DispatchSource.makeTimerSource(queue: .global(qos: .utility))
        t.schedule(deadline: .now(), repeating: 0.5, leeway: .milliseconds(200))
        t.setEventHandler {
            if let n = try? alone(within: 0, { NSPasteboard.general.changeCount }) { return look(n) }
            if let pid = Apps.front(), Guard.isPrivate(pid) { lock.lock(); missed = true; lock.unlock() }
        }
        t.resume(); timer = t
    }
    static func isSecret(_ b: NSPasteboard) -> Bool {
        if marked(b) { return true }
        lock.lock(); let on = timer != nil; lock.unlock()
        guard on, b == .general else { return false }
        look(b.changeCount); lock.lock(); defer { lock.unlock() }
        return from?.secret == true
    }
    static func info(_ call: Call) throws -> J {
        try alone {
            watch(); let secret = isSecret(.general), n = NSPasteboard.general.changeCount
            look(n); lock.lock(); defer { lock.unlock() }
            return ["secret": secret, "copiedFrom": from?.bundle as Any? ?? NSNull(), "count": n]
        }
    }
    static func text(_ b: NSPasteboard) throws -> J {
        guard !marked(b) else { throw Fault.refused("the clipboard holds something secret") }
        return answer(b.string(forType: .string), b.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? [])
    }
    private static func answer(_ s: String?, _ files: [URL]) -> J {
        ["text": s.map { String($0.prefix(200_000)) } as Any? ?? NSNull(), "whole": (s?.count ?? 0) <= 200_000, "files": files.map(\.path)]
    }
    /// The same from a kept copy.
    static func text(_ c: Copy) -> J {
        let s = c.compactMap { $0[.string].map { String(decoding: $0, as: UTF8.self) } ?? $0[.init("public.utf16-plain-text")].flatMap { String(data: $0, encoding: .utf16) } }
        return answer(s.isEmpty ? nil : s.joined(separator: "\n"), c.compactMap { $0[.fileURL].flatMap { URL(dataRepresentation: $0, relativeTo: nil) } }.map { ($0 as NSURL).filePathURL ?? $0 })
    }
    static func read(_ call: Call) throws -> J {
        // macOS may ask the user first, and that can take as long as it likes.
        return try within(call.left - 0.2, "reading the clipboard") {
            // While Isaac pastes, its own text lies there. The user's is what counts.
            try alone {
                watch()
                if let old = Input.shared.lent { return text(old) }
                guard !isSecret(.general) else { throw Fault.refused("the clipboard holds something secret") }
                return try text(.general)
            }
        }
    }
    static func write(_ call: Call) throws -> J {
        let s = try call.p.need(try call.p.string("text"), "text"); try call.mayAct()
        try alone {
            let b = NSPasteboard.general; b.clearContents(); call.sent = true
            guard b.setString(s, forType: .string) else { throw Fault.failed("the clipboard did not take it") }
        }
        return ["status": "done", "via": "system"]
    }
}

enum Media {
    /// The keys play/pause, next and previous. macOS sends them to the app that played last, and does not say whether it listened.
    static func key(_ call: Call) throws -> J {
        let action = try call.p.need(try call.p.string("action"), "action"), playing = Sound.playing()
        guard let code = ["play": 16, "pause": 16, "next": 17, "previous": 18][action] else { throw Fault.bad("'action' must be play, pause, next or previous") }
        try AX.trusted()                      // without it macOS drops the key and says nothing
        let names = playing.map(\.name)
        // There is only one key for both, so it is pressed only if it can do the right thing.
        if action == "play", !playing.isEmpty { throw Fault.unavailable("something already uses the loudspeaker: \(names.joined(separator: ", "))") }
        if action == "pause", playing.isEmpty { return ["status": "done", "via": "system", "changed": false] }
        let before = Sound.running(kAudioProcessPropertyIsRunningOutput).count             // two helpers of one app count as two
        try call.mayAct(); call.sent = true
        try onMain {
            for down in [true, false] {
                NSEvent.otherEvent(with: .systemDefined, location: .zero, modifierFlags: .init(rawValue: down ? 0xa00 : 0xb00), timestamp: 0, windowNumber: 0, context: nil, subtype: 8, data1: (code << 16) | ((down ? 0xa : 0xb) << 8), data2: -1)?
                    .cgEvent?.post(tap: .cghidEventTap)
            }
        }
        // A call counts as playing too, and then the key may have reached another app. So only the result counts.
        let ok = Act.until(call, 15, 100) { let now = Sound.running(kAudioProcessPropertyIsRunningOutput).count; return action == "play" ? now > 0 : action == "pause" && now < before }
        return ["status": ok ? "done" : "unsure", "via": "system", "changed": true, "playing": Sound.playing().map(\.name)]
    }
    private static func address(_ s: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeOutput) -> AudioObjectPropertyAddress { .init(mSelector: s, mScope: scope, mElement: kAudioObjectPropertyElementMain) }
    /// 0 to 100. Without `level` and `muted` it only answers.
    static func volume(_ call: Call) throws -> J {
        let level = try call.p.number("level"), muted = try call.p.bool("muted")
        if let level, !(0...100).contains(level) { throw Fault.bad("'level' must be between 0 and 100") }
        var a = address(kAudioHardwarePropertyDefaultOutputDevice, kAudioObjectPropertyScopeGlobal), id = AudioObjectID(0), n = UInt32(4)
        guard AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &a, 0, nil, &n, &id) == noErr, id != 0 else { throw Fault.unavailable("there is no loudspeaker") }
        var va = address(kAudioHardwareServiceDeviceProperty_VirtualMainVolume), ma = address(kAudioDevicePropertyMute)
        func now() throws -> (Int, Bool) {
            var v = Float32(0), m = UInt32(0); n = 4
            guard AudioObjectGetPropertyData(id, &va, 0, nil, &n, &v) == noErr else { throw Fault.unavailable("this loudspeaker has no volume of its own") }
            n = 4; if AudioObjectGetPropertyData(id, &ma, 0, nil, &n, &m) != noErr { m = 0 }
            return (Int((v * 100).rounded()), m != 0)
        }
        let old = try now()
        guard level != nil || muted != nil else { return ["level": old.0, "muted": old.1] }
        var can: DarwinBoolean = false
        if level != nil { guard AudioObjectIsPropertySettable(id, &va, &can) == noErr, can.boolValue else { throw Fault.unavailable("the volume of this loudspeaker can't be changed") } }
        try call.mayAct(); call.sent = true
        if let level {
            var v = Float32(level / 100)
            guard AudioObjectSetPropertyData(id, &va, 0, nil, 4, &v) == noErr else { call.sent = false; throw Fault.failed("the volume did not change") }
        }
        // A louder level is meant to be heard.
        if let quiet = muted ?? (old.1 && (level ?? 0) > 0 ? false : nil) {
            var m = UInt32(quiet ? 1 : 0)
            guard AudioObjectSetPropertyData(id, &ma, 0, nil, 4, &m) == noErr || level != nil else { call.sent = false; throw Fault.unavailable("this loudspeaker can't be muted") }
        }
        let new = try now()
        let isSo = level.map { abs(new.0 - Int($0.rounded())) <= 3 } ?? (new.1 == muted)
        return ["status": isSo ? "done" : "unsure", "level": new.0, "muted": new.1, "before": ["level": old.0, "muted": old.1]]
    }
}

enum Tabs {
    /// The tabs of the front window. Choosing one is a normal press on its ref.
    static func list(_ call: Call) throws -> J {
        try AX.trusted()
        let pid = try Reader.target(call.p); try Guard.check(pid)
        var level = [try Reader.window(pid)], seen = 0, out: [J] = [], whole = true
        while !level.isEmpty {
            var next: [AXUIElement] = []
            for e in level {
                seen += 1
                if seen > 1500 || call.left < 0.6 { whole = false; break }
                let i = Info.read(e)
                if ["AXWebArea", "AXTable", "AXOutline", "AXList", "AXTextArea"].contains(i.ax) { continue }          // a page's own tabs are not the browser's, and lists can be endless
                if i.role == "tab" { out.append(["ref": Things.shared.ref(e, pid: pid, role: i.role, name: i.name), "title": i.name, "selected": (AX.attr(e, kAXValueAttribute) as? NSNumber)?.boolValue ?? AX.bool(e, kAXSelectedAttribute) ?? false]) }
                else { next += i.children }
            }
            level = whole ? next : []
        }
        return ["tabs": out, "complete": whole]
    }
}
