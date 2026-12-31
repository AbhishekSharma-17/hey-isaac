// For recordings: what the user did, one step for each thing. Only between start and stop, and only then.
// Never letters: a typed text is read from its box, and never from a password box. Nothing at all from password managers and from Isaac.
import AppKit
import ApplicationServices

/// The parts that decide without asking an app, so that they can be checked alone.
enum WatchRules {
    /// The number of the key goes along only where it is no letter that somebody types.
    enum Key: Equatable { case typing(UInt16?), moving(UInt16), enter, tab, chord(UInt16), named(String), skip }
    static let names: [UInt16: String] = [36: "return", 76: "return", 48: "tab", 49: "space", 51: "delete", 53: "escape", 117: "forwarddelete", 115: "home", 119: "end", 116: "pageup", 121: "pagedown",
                                          123: "left", 124: "right", 125: "down", 126: "up"].merging((1...20).compactMap { n in KeyComboParser.namedKeys["f\(n)"].map { ($0, "f\(n)") } }) { $1 }
    /// Which kind of key this is. Which letter it was is not kept.
    static func key(_ code: UInt16, _ flags: CGEventFlags) -> Key {
        if flags.contains(.maskCommand) { return [48, 49].contains(code) ? .skip : .chord(code) }      // switches apps or opens Spotlight. The app that comes to the front is told
        if flags.contains(.maskControl) { return .chord(code) }
        switch code {
        case 36, 76: return .enter
        case 48: return .tab
        case 49, 51, 117: return .typing(code)
        case 115, 116, 119, 121, 123...126: return .moving(code)
        default: return names[code].map { .named($0) } ?? .typing(nil)
        }
    }
    /// A chord that only works on the text in a box is no step of its own. By its letter, because the keys lie elsewhere on other keyboards.
    static func editing(_ name: String, _ flags: CGEventFlags) -> (types: Bool, moves: Bool) {
        guard flags.contains(.maskCommand), !flags.contains(.maskControl), !flags.contains(.maskAlternate) else { return (false, false) }
        return (["v", "x", "z", "delete"].contains(name), ["a", "left", "right", "up", "down"].contains(name))
    }
    static func chord(_ name: String, _ flags: CGEventFlags) -> String {
        let mods: [(CGEventFlags, String)] = [(.maskControl, "ctrl"), (.maskAlternate, "alt"), (.maskShift, "shift"), (.maskCommand, "cmd")]
        return (mods.filter { flags.contains($0.0) }.map(\.1) + [name]).joined(separator: "+")
    }
    /// The first words that were not there before. A clock or a counter alone says nothing.
    static func new(_ now: [String], since old: Set<String>) -> String? { now.first { !$0.isEmpty && !old.contains($0) && $0.contains(where: \.isLetter) } }
    /// What Return did in a box with several lines. `before`: what it held just before, nil if nobody looked in time. `now`: a moment later. `goneOn`: with letters typed since.
    enum Enter { case sent, line, unknown }
    static func enter(before: String?, now: String?, goneOn: Bool) -> Enter {
        func isBlank(_ s: String) -> Bool { s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        if let now, isBlank(now) { return before.map(isBlank) == true ? .line : .sent }
        // The new letters can be the next line or the next message.
        if goneOn, !(before.map { !isBlank($0) && now?.hasPrefix($0) == true } ?? false) { return .unknown }
        return .line
    }
    static let longest = 2000
    /// What a box holds when the typing is over. nil: nobody can be sure of it.
    /// `last` was read while typing, `fresh`: after the last key. `sent`: by Return. That can empty the box or put something else in it, so only the look before it counts.
    static func text(now: String?, last: String?, fresh: Bool, doubtful: Bool, sent: Bool) -> String? {
        if doubtful { return nil }
        let before = fresh ? last : nil, t = sent ? before : now.flatMap { $0.isEmpty ? nil : $0 } ?? before
        return t.flatMap { $0.count <= longest ? $0 : nil }
    }
}

final class Watch {
    static let shared = Watch()
    static let queue = DispatchQueue(label: "isaac.watch", qos: .userInitiated)

    /// What was clicked or typed in.
    struct Target { let element: AXUIElement, role: String, name: String, id: String?; var near: String?, beside: String?; let box: Bool, secure: Bool, path: [String]?, opens: Bool }
    /// page: the web page that is meant or in front. top: the whole page around it, only for something inside of it and only if that is certain.
    private struct Place {
        let pid: pid_t, window: AXUIElement?, title: String, page: String?; var top: String?
        private var host: [String?] { let u = top.flatMap { URLComponents(string: $0) }; return [u?.scheme, u?.host, u?.port.map(String.init)] }
        /// Where one of them could not tell its website, nothing speaks against it.
        func hasSameSite(_ o: Place) -> Bool { top == nil || o.top == nil || host == o.host }
        func isSame(_ o: Place) -> Bool { pid == o.pid && title == o.title && hasSameSite(o) }
    }
    private struct Step { var action: String; let at: Double, place: Place, target: Target?, text: String?; var names: Set<String>? }
    private struct Hover {
        let point: CGPoint, pid: pid_t, target: Target?, place: Place, at: Double
        /// The look was over just before that moment, and the mouse has not left it. The pulse looks again every second.
        func isAt(_ p: CGPoint, _ pid: pid_t, before when: Double) -> Bool { self.pid == pid && abs(point.x - p.x) <= 3 && abs(point.y - p.y) <= 3 && at <= when && when - at < 1.6 }
    }
    private struct Box { let at: Double, place: Place, target: Target; var typed = false, clicked = false, last: String?, read = 0.0, key = 0.0, strokes = 0, doubtful = false }

    // Shared with the tap's thread
    private let lock = NSLock()
    private var tap: CFMachPort?, loop: CFRunLoop?
    private var observer: NSObjectProtocol?, pulse: DispatchSourceTimer?
    private var arrived = 0, jumped = 0, moved = 0, upAt = 0.0, userAt = 0.0, on = false, round = 0       // round: a new number for every run
    private var wanted: Int?                                                      // the call that may begin, until somebody stops
    private func locked<T>(_ work: () -> T) -> T { lock.lock(); defer { lock.unlock() }; return work() }

    // Only in the queue
    private var waiting: Step?, look = 0, box: Box?, hover: Hover?, known: [Reader.Seen] = [], whole = false, used = false, knownAt = 0.0, knownOf: pid_t = 0, lastApp: pid_t = 0
    private var down: (point: CGPoint, target: Target?, place: Place, menu: Bool)?, typedNowhere = false, ours = false, lastAt = 0.0

    // MARK: on and off

    /// Remembered at once: a stop can come before the queue gets to the start.
    static func starting(_ call: Call) -> DispatchQueue? { shared.locked { shared.wanted = call.id }; return queue }
    static func start(_ call: Call) throws -> J { try AX.trusted(); try shared.begin(call.id); return [:] }
    /// Runs at once on the caller's own thread, because an app that hangs can hold up the queue. `finish`: a text that is still being typed is told too, if that takes no longer than 2 seconds.
    static func stopping(_ call: Call) throws -> DispatchQueue? {
        shared.locked { shared.wanted = nil }
        guard try call.p.bool("finish") ?? false else { shared.end(); return nil }
        let n = shared.closeTap()
        DispatchQueue.global().asyncAfter(deadline: .now() + 2) { shared.end(only: n) }
        return queue
    }
    static func stop(_ call: Call) -> J { shared.finish(); return [:] }

    private func begin(_ id: Int) throws {
        if locked({ on }) { throw Fault.unavailable("somebody is watching already") }
        let kinds: [CGEventType] = [.leftMouseDown, .leftMouseUp, .rightMouseDown, .mouseMoved, .leftMouseDragged, .scrollWheel, .keyDown]
        guard let t = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .listenOnly, eventsOfInterest: kinds.reduce(0) { $0 | (1 << $1.rawValue) }, callback: { _, type, e, _ in
            Watch.shared.note(type, e); return Unmanaged.passUnretained(e)
        }, userInfo: nil) else { throw Fault.permission("macOS has not allowed Isaac to notice keys and clicks") }
        forget(); lastApp = 0; lastAt = Date().timeIntervalSince1970
        let ready = DispatchSemaphore(value: 0); var l: CFRunLoop?
        let thread = Thread { l = CFRunLoopGetCurrent(); CFRunLoopAddSource(l, CFMachPortCreateRunLoopSource(nil, t, 0), .commonModes); ready.signal(); CFRunLoopRun() }
        thread.name = "isaac.watch.tap"; thread.start(); ready.wait()
        let started = locked { () -> Int? in guard wanted == id else { return nil }; tap = t; loop = l; on = true; round += 1; return round }
        guard let mine = started else { CFMachPortInvalidate(t); if let l { CFRunLoopStop(l) }; throw Fault.unavailable("stopped before it began") }
        let o = NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: nil) { [weak self] n in
            guard let self, let pid = (n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)?.processIdentifier else { return }
            let at = Date().timeIntervalSince1970; Watch.queue.async { if self.isOn(mine) { self.came(pid, at) } }
        }
        // Without the permission, or with a tap that macOS keeps off, steps would be missing and nobody would know.
        let p = DispatchSource.makeTimerSource(queue: Watch.queue)
        p.schedule(deadline: .now() + 1, repeating: 1)
        p.setEventHandler { [weak self] in
            guard let self, self.isOn(mine) else { return }
            guard let t = self.locked({ self.tap }) else { return }                 // it is being stopped
            if !AXIsProcessTrusted() || !CGEvent.tapIsEnabled(tap: t) { self.end(); Events.send(["event": "watchEnded", "why": "no_permission"]) }
            else { self.secretly(); if let h = self.hover { self.rest(h.point) } }       // what the mouse rests on can change its name
        }
        // Somebody may have stopped it in the meantime.
        if locked({ () -> Bool in guard on, round == mine else { return false }; observer = o; pulse = p; return true }) { p.resume() } else { NSWorkspace.shared.notificationCenter.removeObserver(o); p.resume(); p.cancel(); return }
        run { w in if let front = Apps.front(), w.mayWatch(front) { w.wake(front); w.refresh(front) } }
    }
    /// From here on nothing new comes in. Answers with the number of this run.
    private func closeTap() -> Int { locked { close(); return round } }
    private func close() {                                                        // with the lock
        if let t = tap { CGEvent.tapEnable(tap: t, enable: false); CFMachPortInvalidate(t) }; if let l = loop { CFRunLoopStop(l) }; tap = nil; loop = nil
        if let o = observer { NSWorkspace.shared.notificationCenter.removeObserver(o) }; observer = nil
        pulse?.cancel(); pulse = nil
    }
    /// Whatever is still in the queue finds that it is over. `only`: this run and no later one.
    private func end(only n: Int? = nil) {
        guard locked({ () -> Bool in if let n, n != round { return false }; on = false; round += 1; close(); return true }) else { return }
        Watch.queue.async { self.forget() }
    }
    private func finish() { if locked({ on }) { finishBox(); finishStep() }; end() }
    private func isOn(_ n: Int) -> Bool { locked { on && round == n } }
    private func forget() { waiting = nil; look += 1; box = nil; hover = nil; known = []; whole = false; knownOf = 0; down = nil; typedNowhere = false; ours = false }

    // MARK: the tap's thread, which must never wait

    private func note(_ type: CGEventType, _ e: CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            locked { if on, let t = tap { CGEvent.tapEnable(tap: t, enable: true) } }
            return run { $0.box?.doubtful = true; $0.hover = nil }               // something was missed
        }
        guard e.getIntegerValueField(.eventSourceUserData) != Input.tag else { return }
        let at = Date().timeIntervalSince1970, p = e.location
        switch type {
        case .mouseMoved, .leftMouseDragged:
            let n = locked { moved += 1; return moved }
            // Where the mouse rests is looked at before the click, because a click can change the name or close the menu.
            later(0.05) { w in if w.locked({ w.moved == n }) { w.rest(p) } }
        case .leftMouseDown, .rightMouseDown:
            let n = Int(e.getIntegerValueField(.mouseEventClickState)), right = type == .rightMouseDown || e.flags.contains(.maskControl)
            let when = ticks(), turn = locked { () -> Int in arrived += 1; jumped = arrived; upAt = 0; userAt = at; return arrived }
            run { $0.pressed(p, at, when, turn, clicks: n, right: right) }
        case .leftMouseUp:
            let when = ticks(); locked { upAt = when; userAt = at }
            run { $0.released(p, at, when) }
        case .scrollWheel:
            let n = locked { moved += 1; return moved }
            run { $0.hover = nil; $0.whole = false; $0.knownAt = 0 }                // other rows can stand there now
            later(0.25) { w in if w.locked({ w.moved == n }) { w.rest(p) } }
        case .keyDown:
            let key = WatchRules.key(UInt16(e.getIntegerValueField(.keyboardEventKeycode)), e.flags), mods = e.flags, again = e.getIntegerValueField(.keyboardEventAutorepeat) != 0, secret = IsSecureEventInputEnabled(), target = pid_t(truncatingIfNeeded: e.getIntegerValueField(.eventTargetUnixProcessID))
            locked { userAt = at }
            if case .skip = key { return locked { jumped = arrived + 1 } }          // perhaps to another app
            let when = ticks(), turn = locked { () -> Int in
                arrived += 1
                switch key { case .typing, .moving: break; default: jumped = arrived }       // it can move the cursor
                return arrived
            }
            run { $0.typed(key, mods, at, when, turn, to: target, again: again, secret: secret) }
        default: break
        }
    }
    private func run(_ work: @escaping (Watch) -> Void) { later(0, work) }
    /// In the queue, unless this run is over by then.
    private func later(_ seconds: Double, _ work: @escaping (Watch) -> Void) {
        let n = locked { round }, item = DispatchWorkItem { if self.isOn(n) { work(self) } }
        if seconds > 0 { Watch.queue.asyncAfter(deadline: .now() + seconds, execute: item) } else { Watch.queue.async(execute: item) }
    }

    // MARK: what is there

    /// A notification tells what somebody wrote. The app that it opens is told.
    private func mayWatch(_ pid: pid_t) -> Bool { !Guard.isUs(pid) && !Guard.isPrivate(pid) && Guard.program(pid) != "NotificationCenter" }
    /// The app under the mouse. The menu bar belongs to macOS, but its menus to the app in front.
    private func owner(at p: CGPoint) -> pid_t? {
        guard let pid = Guard.owner(at: p) else { return nil }
        return Guard.program(pid) ?? "WindowServer" == "WindowServer" ? Apps.front() : pid
    }
    private static let passing: Set<String> = ["com.apple.dock", "com.apple.Spotlight", "com.apple.WindowManager"]     // they only lead to an app, and that one is told
    private func passes(_ pid: pid_t) -> Bool { NSRunningApplication(processIdentifier: pid)?.bundleIdentifier.map { Watch.passing.contains($0) } ?? false }

    /// The control that something belongs to, with its name now.
    private func target(_ hit: AXUIElement) -> Target? {
        var pid: pid_t = 0; AXUIElementGetPid(hit, &pid); let web = hasPages(pid)
        var at: AXUIElement? = hit, row: (e: AXUIElement, i: Info)?, item: (e: AXUIElement, i: Info)?, steps = 0
        func made(_ e: AXUIElement, _ i: Info, _ role: String) -> Target {
            // The words next to it come from the last look at the whole window. Without this one in it, nothing is said.
            let seen = isFresh ? known.first { CFEqual($0.element, e) } : nil
            let id = i.isBox ? AX.string(e, "AXDOMIdentifier").flatMap { $0.isEmpty ? nil : $0 } : nil
            return Target(element: e, role: role, name: i.name, id: id, near: seen?.near, beside: seen?.beside, box: i.isBox && !Info.isLabel(e, ax: i.ax, focused: i.focused, enabled: i.enabled), secure: i.secure,
                          path: role == "menu item" ? menuPath(e) : nil, opens: role == "menu item" && !i.children.isEmpty)
        }
        while let e = at, steps < 10 {
            steps += 1
            var i = Info.read(e)
            guard i.error == .success else { return nil }
            if i.secure || i.isBox && !(row == nil && Info.isLabel(e, ax: i.ax, focused: i.focused, enabled: i.enabled)) { return made(e, i, i.role) }
            if i.role == "row" { if row == nil { row = (e, i) } } else if !i.role.isEmpty, !i.isBox {
                // A row counts, unless there is a control in it that was meant.
                return made(e, i, i.role)
            } else if item == nil, !i.name.isEmpty {
                i.role = Reader.plainRole(i, web: web) { AX.actions(e) }
                if !i.role.isEmpty { item = (e, i) }
            }
            if ["AXWindow", "AXSheet", "AXWebArea", "AXMenu", "AXMenuBar", "AXApplication"].contains(i.ax) { break }
            at = AX.element(e, kAXParentAttribute)
        }
        return (row ?? item).map { made($0.e, $0.i, $0.i.role) }
    }
    /// The names from the menu bar down to this item, or nil if it is in another menu.
    private func menuPath(_ e: AXUIElement) -> [String]? {
        var at: AXUIElement? = e, out: [String] = []
        for _ in 0..<16 {
            guard let c = at else { return nil }
            let (v, err) = AX.many(c, [kAXRoleAttribute, kAXTitleAttribute, kAXParentAttribute]); guard err == .success else { return nil }
            switch AX.string(v[0]) {
            case "AXMenuBar": return out.count > 1 ? out : nil
            case "AXMenuItem", "AXMenuBarItem": let t = AX.string(v[1]) ?? ""; if t.isEmpty { return nil }; out.insert(t, at: 0)
            case "AXMenu": break
            default: return nil
            }
            at = AX.element(v[2])
        }
        return nil
    }
    private func hit(_ p: CGPoint, _ pid: pid_t) -> AXUIElement? {
        func ask() -> AXUIElement? { var h: AXUIElement?; return AXUIElementCopyElementAtPosition(AX.app(pid), Float(p.x), Float(p.y), &h) == .success ? h : nil }
        guard let first = ask() else { return nil }
        if Reader.kind(pid) == .native { return first }
        pause(12); return ask()                                                   // Chrome's first answer is a guess from the outlines
    }
    private func hasPages(_ pid: pid_t) -> Bool { Reader.kind(pid) != .native || NSRunningApplication(processIdentifier: pid)?.bundleIdentifier == "com.apple.Safari" }
    private func place(_ pid: pid_t, _ e: AXUIElement?) -> Place {
        let above = e.flatMap { AX.top($0).window }, isWindow = above.flatMap { AX.string($0, kAXRoleAttribute) }.map { ["AXWindow", "AXSheet"].contains($0) } ?? false
        let w = isWindow ? above : try? Reader.window(pid)                         // an open menu is on top of its window
        var page: String?, top: String?, at = e, n = 0, isWhole = false
        while let c = at {
            let (v, err) = AX.many(c, [kAXRoleAttribute, kAXURLAttribute, kAXParentAttribute]); n += 1
            if err != .success || n > 120 { break }
            if AX.string(v[0]) == "AXWebArea" { top = AX.string(v[1]); page = page ?? top }
            if AX.string(v[0]) == "AXWindow" { isWhole = true; break }
            at = AX.element(v[2])
        }
        // In the browser's own bar, or for a key: the page below it.
        if page == nil, let w, hasPages(pid) { page = Reader.webArea(w, max: 400).flatMap { AX.string($0, kAXURLAttribute) } }
        return Place(pid: pid, window: w, title: w.map { Info.clean(AX.string($0, kAXTitleAttribute), 200) } ?? "", page: page, top: isWhole ? top : nil)          // otherwise there can be another page around it
    }
    /// Reads the whole window, for what is near and for what is new later. `patient`: also while the user goes on. Otherwise it gives up then.
    private var isFresh: Bool { whole && ticks() - knownAt < 5 }
    private func refresh(_ pid: pid_t, patient: Bool = false) {
        let n = locked { arrived }
        (known, whole) = Reader.seen(pid, budget: patient ? 0.8 : 0.3) { [self] in locked { !on || !patient && arrived != n } }; knownOf = pid; knownAt = ticks(); used = false
    }
    /// Again, with the words that are next to it now.
    private func looked(_ t: Target, _ pid: pid_t) -> Target { refresh(pid, patient: true); return target(t.element) ?? t }
    private func wake(_ pid: pid_t) { if Reader.kind(pid) != .native { _ = Reader.wake(pid, Call(id: 0, name: "watch", p: Params([:]), limitMs: 2500), limit: 1.5) } }
    /// Names of controls only: a repeat looks for one of them, and sees no other words.
    private func names() -> [String] { known.map(\.name) }

    // MARK: the mouse

    private func rest(_ p: CGPoint) {
        guard let pid = owner(at: p), mayWatch(pid), !passes(pid) else { hover = nil; return }
        if knownOf != pid || ticks() - knownAt > 3, waiting == nil { refresh(pid) }
        guard let e = hit(p, pid) else { hover = nil; return }
        hover = Hover(point: p, pid: pid, target: target(e), place: place(pid, e), at: ticks())
    }
    private func pressed(_ p: CGPoint, _ at: Double, _ when: Double, _ turn: Int, clicks: Int, right: Bool) {
        lastAt = at; ours = false
        guard let pid = owner(at: p) else { return }
        if Guard.isUs(pid) { ours = true; byIsaac(at) }
        let old = hover; hover = nil; typedNowhere = false; down = nil
        guard mayWatch(pid), !passes(pid) else { finishBox(); finishStep(); return }
        if clicks > 1, var s = waiting, s.action == "press" || s.action == "click" { s.action = "double_click"; waiting = s; lookLater(); return }
        let before = old.flatMap { $0.isAt(p, pid, before: when) ? $0 : nil }, e = hit(p, pid), now = e.flatMap { target($0) }
        // Once the button is up again or something else has happened, the app may have changed what is there. Menus even open while it goes down.
        let isTrue = !right && locked { upAt == 0 && arrived == turn } && (now?.role != "menu item" || before?.target?.role == "menu item")
        var t = isTrue ? now : before?.target
        if isTrue, let was = before?.target, let is_ = now, !CFEqual(was.element, is_.element), was.role != is_.role || was.name != is_.name { t = nil }      // something came in between
        if let was = before?.target, let is_ = t, is_.near == nil, is_.beside == nil, CFEqual(was.element, is_.element) { t!.near = was.near; t!.beside = was.beside }        // the click can cut the last look short
        if clicks > 2, t == nil { return }                                         // marks a whole line
        var here = place(pid, e)
        let isStill = locked { upAt == 0 && arrived == turn }
        if !isTrue || !isStill {                                                    // the click can have led to another page by now
            let isOne = before.map { $0.target.map { was in now.map { CFEqual(was.element, $0.element) } ?? false } ?? (now == nil) } ?? false
            if let b = before?.place, !isTrue || isOne, b.hasSameSite(here) { here = b }
            else { if !isStill { here.top = nil }; if !isTrue { t = nil } }         // or the page had changed by itself since the last look
        }
        if !right, let b = box, let t, CFEqual(b.target.element, t.element) { return }     // only moves the cursor
        finishBox(); finishStep()
        if let t, t.secure { signIn(at, here); return }
        let menu = t?.opens == true || t == nil && inMenuBar(p)
        if right { return add(Step(action: "right_click", at: at, place: here, target: t, text: nil)) }
        down = (p, t, here, menu || t?.role == "menu button")
    }
    /// What the user does in Isaac's own window makes nothing that comes to the front a step of theirs.
    private func byIsaac(_ at: Double) { locked { if userAt == at { userAt = 0 } } }
    private func inMenuBar(_ p: CGPoint) -> Bool { Screens.all().contains { $0.frame.contains(p) && p.y - $0.frame.minY < 40 } && Guard.owner(at: p).map { Guard.program($0) ?? "WindowServer" == "WindowServer" } ?? false }
    private func released(_ p: CGPoint, _ at: Double, _ when: Double) {
        if ours { return byIsaac(at) }
        guard let d = down else { return }; down = nil
        if abs(d.point.x - p.x) > 8 || abs(d.point.y - p.y) > 8 {
            // Held down through a menu, and let go on what was chosen.
            if d.menu, let h = hover, h.isAt(p, d.place.pid, before: when), let t = h.target, t.role == "menu item" { hover = nil; return choose(t, at, h.place) }
            if d.target?.box == true || d.menu { return }                          // marks a text, or leaves a menu
            return add(Step(action: "drag", at: at, place: d.place, target: d.target, text: nil))
        }
        guard let t = d.target else { if !d.menu { add(Step(action: "click", at: at, place: d.place, target: nil, text: nil)) }; return }
        if t.opens { return }
        if t.role == "menu item" { return choose(t, at, d.place) }
        if t.box { box = Box(at: at, place: d.place, target: looked(t, d.place.pid), clicked: true); return }      // the typing may follow, and both are one step
        add(Step(action: "press", at: at, place: d.place, target: t, text: nil))
    }
    private func choose(_ t: Target, _ at: Double, _ here: Place) {
        if t.opens { return }
        add(Step(action: t.path == nil ? "press" : "choose_menu", at: at, place: here, target: t, text: nil))
    }

    // MARK: the keyboard

    /// The box with the cursor. secure: a password box has it.
    private func focused(_ pid: pid_t) -> (element: AXUIElement?, target: Target?, secure: Bool, sure: Bool) {
        let (v, err) = AX.raw(AX.app(pid), kAXFocusedUIElementAttribute)
        guard let e = AX.element(v) else { return (nil, nil, false, err == .noValue) }
        let i = Info.read(e); guard i.error == .success else { return (e, nil, false, false) }
        if i.secure { return (e, nil, true, true) }
        return (e, i.isBox ? target(e) : nil, false, true)
    }
    private func typed(_ key: WatchRules.Key, _ mods: CGEventFlags, _ at: Double, _ when: Double, _ turn: Int, to target: pid_t, again: Bool, secret: Bool) {
        hover = nil
        // Return and a command can move the cursor or lead to another page before anyone asks, and so can what came after this key.
        // Then the box from before counts, with what it held in the last look, or the app that macOS sent the key to.
        var isLate = locked { jumped > turn }, sends = key == .enter
        if case .chord(let code) = key, WatchRules.names[code] == "return" { sends = true }
        func lastLook() -> Double? { isLate || sends ? when : nil }
        guard let pid = isLate ? box?.place.pid ?? (target > 0 ? target : nil) : Keys.typedIn() ?? box?.place.pid, mayWatch(pid), !passes(pid) else { if Keys.typedIn().map(Guard.isUs) == true { byIsaac(at) }; finishBox(sentAt: lastLook()); finishStep(); return }
        if let b = box, b.place.pid != pid { finishBox(sentAt: lastLook()) }
        if secret { box?.doubtful = true }
        // Asked again and again, because an app can move the cursor by itself.
        var inSecret = false
        if !isLate, box == nil || !sends && (ticks() - (box?.read ?? 0) > 0.3 || key == .tab) {
            let f = focused(pid); isLate = locked { jumped > turn }
            if isLate {} else if f.secure {
                finishBox(sentAt: lastLook()); finishStep(); signIn(at, place(pid, f.element)); inSecret = true
                switch key { case .named, .chord: break; default: return }          // a command is a step of its own, also there
            } else if let t = f.target {
                if box.map({ !CFEqual($0.target.element, t.element) }) ?? true { finishBox(); finishStep(); box = Box(at: at, place: place(pid, t.element), target: looked(t, pid)) }
            } else if f.sure { finishBox() } else { box?.doubtful = true }
        }
        /// Return can lead to another page before anyone looks. The box was looked at before.
        func placeOfKey() -> Place {
            if sends, let b = box, hasPages(pid) { return b.place }
            var p = place(pid, AX.element(AX.raw(AX.app(pid), kAXFocusedUIElementAttribute).0)); if isLate || ticks() - when > 0.15 { p.top = nil }
            return p
        }
        func press(_ chord: String, sent: Bool = false) { let here = placeOfKey(); typedNowhere = false; finishBox(sentAt: sent ? when : lastLook()); finishStep(); add(Step(action: "press_keys", at: at, place: here, target: nil, text: chord)) }
        func wrote() { box!.typed = true; box!.key = when; box!.strokes += 1; readLater() }
        func name(_ code: UInt16) -> String? { WatchRules.names[code] ?? KeyboardLayout.shared.letter(code) }
        switch key {
        case .skip: break
        case .typing(let code):
            guard box != nil else {
                if let code, !typedNowhere { if !again, let name = name(code) { press(WatchRules.chord(name, mods)) }; return }      // a space or a delete among letters belongs to them
                // Not in a box that says so. What it was stays unknown, once for all of it.
                if !typedNowhere { typedNowhere = true; finishStep(); add(Step(action: "press_keys", at: at, place: placeOfKey(), target: nil, text: nil)) }
                return
            }
            wrote()
        case .moving(let code): if box == nil, !again, let name = name(code) { press(WatchRules.chord(name, mods)) }
        case .tab:
            if box != nil { finishBox(sentAt: lastLook()) } else if !again { press(WatchRules.chord("tab", mods)) }
            later(0.12) { w in let f = w.focused(pid); guard f.secure else { return }; w.finishStep(); w.signIn(at, w.place(pid, f.element)) }
        case .enter:
            guard let b = box, b.typed || AX.string(b.target.element, kAXRoleAttribute) != "AXTextArea" else { if !again { press(WatchRules.chord("return", mods)) }; return }
            guard AX.string(b.target.element, kAXRoleAttribute) == "AXTextArea" else { return press(WatchRules.chord("return", mods), sent: true) }
            // In a box with several lines it is a new line, or it sends the text and the box is empty or loses the cursor.
            let before = b.read >= b.key && b.read <= when ? b.last : nil
            later(0.15) { w in
                guard let now = w.box, now.typed, CFEqual(now.target.element, b.target.element) else { return }
                let hasLeft = w.focused(pid).element.map { !CFEqual($0, b.target.element) } ?? false, goneOn = now.strokes != b.strokes
                switch hasLeft ? .sent : WatchRules.enter(before: before, now: AX.string(b.target.element, kAXValueAttribute), goneOn: goneOn) {
                case .sent: press(WatchRules.chord("return", mods), sent: true)
                case .line: if !goneOn { w.box?.key = ticks(); w.readLater() }
                case .unknown: w.box?.doubtful = true
                }
            }
        case .named(let name): if !again { press(WatchRules.chord(name, mods)) }
        case .chord(let code):
            guard let name = name(code) else { return }
            let edits = WatchRules.editing(name, mods)
            if box != nil, edits.types { return wrote() }; if inSecret, edits.types || edits.moves { return }; if again || box != nil && edits.moves { return }
            press(WatchRules.chord(name, mods))
        }
    }
    private func readLater() {
        guard let b = box else { return }
        later(0.04) { w in
            guard let now = w.box, CFEqual(now.target.element, b.target.element), now.key == b.key else { return }
            w.box?.last = AX.string(b.target.element, kAXValueAttribute); w.box?.read = ticks()
        }
    }
    /// The typing is over: one step for all of it.
    private func finishBox(sentAt: Double? = nil) {
        guard let b = box else { return }; box = nil
        guard b.typed else { if b.clicked { add(Step(action: "press", at: b.at, place: b.place, target: b.target, text: nil)) }; return }
        // A box can become a password box while somebody types in it.
        let i = Info.read(b.target.element); if i.secure { return signIn(b.at, b.place) }
        let now = i.error == .success ? AX.string(b.target.element, kAXValueAttribute) : nil
        add(Step(action: "fill", at: b.at, place: b.place, target: b.target, text: WatchRules.text(now: now, last: b.last, fresh: b.read >= b.key && b.read <= sentAt ?? .infinity, doubtful: b.doubtful, sent: sentAt != nil)))
    }
    /// macOS shows nobody the keys that go into a password box, also not that there were any. Only when the last one was.
    private func secretly() {
        guard IsSecureEventInputEnabled(), let pid = Apps.front(), mayWatch(pid) else { return }
        let ago = CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .keyDown), at = Date().timeIntervalSince1970 - ago
        guard ago < 1.5, at > lastAt else { return }
        let f = focused(pid); guard f.secure else { return }
        finishBox(); finishStep(); signIn(at, place(pid, f.element))
    }
    /// Says only that a password box was used, once.
    private func signIn(_ at: Double, _ here: Place) {
        if let s = waiting, s.action == "sign_in", s.place.isSame(here) { return }
        add(Step(action: "sign_in", at: at, place: here, target: nil, text: nil))
    }

    // MARK: apps, and what came of it

    private func came(_ pid: pid_t, _ at: Double) {
        guard locked({ on }) else { return }
        guard mayWatch(pid), !passes(pid) else { finishBox(); return }
        typedNowhere = false; let byUser = locked { at - userAt < 2 }                  // and nothing that Isaac or an app did by itself
        wake(pid)
        // Not the app that the last step was in anyway.
        guard byUser, pid != lastApp, waiting?.place.pid != pid, down?.place.pid != pid, NSRunningApplication(processIdentifier: pid)?.activationPolicy == .regular else { return }
        finishBox(); finishStep(); add(Step(action: "open_app", at: at, place: place(pid, nil), target: nil, text: nil))
    }
    private func add(_ s: Step) {
        lastAt = max(lastAt, s.at)
        finishStep()
        var s = s; s.names = knownOf == s.place.pid && isFresh && !used ? Set(names()) : nil
        // The next step needs a look of its own, or what was typed before this one would be new there. Only a text and what it led to are one.
        if s.action != "fill" { used = true }
        waiting = s; lookLater()
    }
    /// What changed can take a moment. Looks three times, and tells the step as soon as there is something. A second click has to come first, if there is one.
    private func lookLater() {
        look += 1; let n = look, first = max(0.3, ["press", "click"].contains(waiting?.action) ? NSEvent.doubleClickInterval + 0.05 : 0)
        for (more, last) in [(0, false), (0.4, false), (0.9, true)] {
            later(first + more) { w in
                guard w.look == n, let s = w.waiting else { return }
                let front = Apps.front() ?? s.place.pid
                guard w.mayWatch(front) else { return w.finishStep() }
                w.refresh(front)
                if let a = w.change(s, words: true) { w.tell(s, a) } else if last { w.tell(s, nil) }
            }
        }
    }
    /// Comes with its place, because it can be a private one.
    private func change(_ s: Step, words: Bool) -> (text: String, place: Place)? {
        guard s.action != "sign_in", let front = Apps.front(), mayWatch(front) else { return nil }
        let now = place(front, nil)
        if !now.title.isEmpty, front != s.place.pid || now.title != s.place.title { return (now.title, now) }
        // What somebody typed can stand somewhere else in the window too. If nobody may know it, nothing new is told.
        guard words, whole, front == s.place.pid, let old = s.names, s.text != nil || !["fill", "press_keys"].contains(s.action) else { return nil }
        return WatchRules.new(names(), since: old).map { ($0, now) }
    }
    /// The next thing has begun, so the last one is told with what is known.
    private func finishStep() { if let s = waiting { tell(s, change(s, words: false)) } }
    private func tell(_ s: Step, _ after: (text: String, place: Place)?) {
        waiting = nil; look += 1
        let app = NSRunningApplication(processIdentifier: s.place.pid)
        if s.place.pid != lastApp, s.action != "open_app", app?.activationPolicy == .regular { send(Step(action: "open_app", at: s.at, place: s.place, target: nil, text: nil), nil) }
        if app?.activationPolicy == .regular { lastApp = s.place.pid }
        send(s, after)
    }
    private func send(_ s: Step, _ after: (text: String, place: Place)?) {
        guard locked({ on }) else { return }
        var j: J = ["event": "watched", "at": s.at, "app": Reader.about(s.place.pid), "window": s.place.title, "action": s.action]
        if let t = s.target {
            var o: J = ["role": t.role, "name": t.name]; if let n = t.near { o["near"] = n }; if let b = t.beside { o["beside"] = b }; if let i = t.id { o["id"] = i }
            j["target"] = o; if s.action == "choose_menu" { j["path"] = t.path }
        }
        if let t = s.text { j["text"] = t }; if let p = s.place.page { j["page"] = p }; if let t = s.place.top { j["top"] = t }
        if let a = after { j["after"] = a.text; j["afterApp"] = Reader.about(a.place.pid); if let p = a.place.page { j["afterPage"] = p } }
        // The same search as for everything else that leaves.
        let words = [s.place.title, s.text, s.place.page, s.place.top, s.target?.name, s.target?.near, s.target?.beside, s.target?.id, after?.text, after?.place.page].compactMap { $0 } + (s.target?.path ?? [])
        let isOther = after.map { $0.place.pid != s.place.pid } ?? false
        if !SignIn.shared.mayLeave(app: isOther ? nil : s.place.pid, at: s.at * 1000, texts: words) {
            j = ["event": "watched", "at": s.at, "app": Reader.about(s.place.pid), "window": "", "action": "by_hand"]
        }
        Events.send(j)
    }
}
