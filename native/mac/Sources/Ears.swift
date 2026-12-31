// What Isaac notices without asking: the talk key, that the user takes over, whether sound plays, who uses the microphone,
// and whether the Mac is locked.
import AppKit
import Carbon
import CoreAudio
import Foundation

/// Which of the keys that can be a shortcut on their own are down, and whether nothing else happened since.
struct Held {
    private var alone: [Int64: Bool] = [:]
    /// `secret`: at a password box macOS keeps the other keys to itself, so nobody knows whether one was pressed.
    mutating func press(_ key: Int64, secret: Bool = false) { let first = alone.isEmpty; other(); alone[key] = first && !secret }
    mutating func release(_ key: Int64) -> Bool { alone.removeValue(forKey: key) ?? false }
    mutating func other() { for k in alone.keys { alone[k] = false } }
}

enum Keys {
    private static let lock = NSLock()
    private static var tap: CFMachPort?, loop: CFRunLoop?
    private static var last: [String: Double] = [:], held = Held()  // only used in the tap's own thread
    private static let media = CGEventType(rawValue: 14)!
    private static var waiting = 0
    private static let asking = DispatchQueue(label: "isaac.takeover")
    /// The last number says which one of two keys with the same name it is.
    private static let names: [Int64: (name: String, bit: UInt64)] = [
        55: ("cmd", 0x8), 54: ("cmd", 0x10), 59: ("ctrl", 0x1), 62: ("ctrl", 0x2000), 56: ("shift", 0x2), 60: ("shift", 0x4),
        58: ("leftOption", 0x20), 61: ("rightOption", 0x40), 63: ("fn", 0x800000),
    ]
    static func named(_ code: Int64, _ flags: CGEventFlags) -> (String, Bool)? { names[code].map { ($0.name, flags.rawValue & $0.bit != 0) } }
    /// Never which letter it was. Only the keys that can be a shortcut on their own, extra mouse buttons, and that the user did something.
    /// Isaac's own keys and clicks carry a mark and are left out.
    static func listen(_ call: Call) throws -> J {
        let on = try call.p.need(try call.p.bool("on"), "on")
        lock.lock(); defer { lock.unlock() }
        if !on {
            if let t = tap { CGEvent.tapEnable(tap: t, enable: false); CFMachPortInvalidate(t) }
            if let l = loop { CFRunLoopStop(l) }
            tap = nil; loop = nil
            return [:]
        }
        if tap != nil { return [:] }
        let kinds: [CGEventType] = [.keyDown, .flagsChanged, .leftMouseDown, .rightMouseDown, .otherMouseDown, .otherMouseUp, .scrollWheel, .mouseMoved, .leftMouseDragged, media]
        guard let t = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .tailAppendEventTap, options: .listenOnly, eventsOfInterest: kinds.reduce(0) { $0 | (1 << $1.rawValue) }, callback: { _, type, e, _ in
            Keys.note(type, e); return Unmanaged.passUnretained(e)
        }, userInfo: nil) else { throw Fault.permission("macOS has not allowed Isaac to notice keys and clicks") }
        let ready = DispatchSemaphore(value: 0); var l: CFRunLoop?
        // A thread of its own, so a busy main thread never slows down the user's typing.
        let thread = Thread {
            l = CFRunLoopGetCurrent(); held = Held()
            CFRunLoopAddSource(l, CFMachPortCreateRunLoopSource(nil, t, 0), .commonModes)
            ready.signal(); CFRunLoopRun()
        }
        thread.name = "isaac.keys"; thread.start(); ready.wait()
        tap = t; loop = l
        return [:]
    }
    private static func note(_ type: CGEventType, _ e: CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput { held = Held(); lock.lock(); if let t = tap { CGEvent.tapEnable(tap: t, enable: true) }; lock.unlock(); return }
        guard e.getIntegerValueField(.eventSourceUserData) != Input.tag else { return }
        let at = Date().timeIntervalSince1970
        func user(_ what: String) {
            let n = ticks(); if n - (last[what] ?? 0) < 0.1 { return }
            last[what] = n
            let p = e.location
            // Looking for the app takes a moment, and this thread must never wait. If looking falls behind, the rest is told without the app.
            lock.lock(); waiting += 1; let late = waiting > 3; lock.unlock()
            asking.async {
                let pid = what == "move" || late ? nil : what == "key" ? typedIn() : Guard.owner(at: p)
                Events.send(["event": "user", "what": what, "at": at, "app": pid.map(Reader.about) as Any? ?? NSNull()])
                lock.lock(); waiting -= 1; lock.unlock()
            }
        }
        func key(_ name: String, _ code: Int64, _ down: Bool) {
            var j: J = ["event": "key", "key": name, "down": down, "at": at]
            let secret = IsSecureEventInputEnabled()
            if down { held.press(code, secret: secret) } else { j["alone"] = held.release(code) && !secret }
            asking.async { Events.send(j) }                          // in one line with the others, so the order stays
        }
        switch type {
        case .flagsChanged:
            let code = e.getIntegerValueField(.keyboardEventKeycode)
            if let (name, down) = named(code, e.flags) { key(name, code, down) } else { held.other() }
        case .otherMouseDown, .otherMouseUp:
            let button = e.getIntegerValueField(.mouseEventButtonNumber); key("mouse\(button)", 1000 + button, type == .otherMouseDown)
        case .keyDown: held.other(); user("key")
        case .leftMouseDown, .rightMouseDown: held.other(); user("click")
        case .scrollWheel: held.other(); user("scroll")
        // Volume, brightness and play. The same kind also comes with every click, under another number.
        case media: if NSEvent(cgEvent: e)?.subtype.rawValue == 8 { held.other() }
        default: user("move")
        }
    }
    /// Isaac's own bar and panels such as Spotlight have the keyboard while another app still counts as the one in front.
    static func typedIn() -> pid_t? {
        guard let us = try? onMain(limit: 0.2, { NSApp?.keyWindow != nil }) else { return nil }
        if us { return getpid() }
        guard let front = Apps.front() else { return nil }
        return AXIsProcessTrusted() ? Guard.panel(over: front) ?? front : front
    }
}

/// When sound played. Kept as spans, with holes where nobody looked.
struct SoundLog {
    struct Span { let playing: Bool; let from: Double; var to: Double }
    private(set) var spans: [Span] = []
    static let hole = 0.6, keep = 900.0
    mutating func add(_ playing: Bool, at t: Double) {
        if let l = spans.last, l.playing == playing, t - l.to <= SoundLog.hole, t >= l.to { spans[spans.count - 1].to = t }
        else { spans.append(Span(playing: playing, from: spans.last.map { t - $0.to <= SoundLog.hole && t >= $0.to ? $0.to : t } ?? t, to: t)) }
        spans.removeAll { $0.to < t - SoundLog.keep }
    }
    /// nil when a part of the time was not watched.
    func played(_ from: Double, _ to: Double) -> Bool? {
        let hits = spans.filter { $0.to >= from && $0.from <= to }
        if hits.contains(where: \.playing) { return true }
        var at = from
        for s in hits { if s.from > at { return nil }; at = max(at, s.to) }
        return at >= to ? false : nil
    }
}

enum Sound {
    private static let lock = NSLock(), queue = DispatchQueue(label: "isaac.sound")
    private static var timer: DispatchSourceTimer?, log = SoundLog(), watchers = Set<String>()

    struct User: Equatable { let pid: pid_t, name: String, bundle: String }
    static func address(_ s: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress { .init(mSelector: s, mScope: scope, mElement: kAudioObjectPropertyElementMain) }
    /// Everything that could use sound, as macOS numbers it.
    static func programs() -> [AudioObjectID] {
        var a = address(kAudioHardwarePropertyProcessObjectList), size = UInt32(0); let sys = AudioObjectID(kAudioObjectSystemObject)
        guard AudioObjectGetPropertyDataSize(sys, &a, 0, nil, &size) == noErr, size > 0 else { return [] }
        var ids = [AudioObjectID](repeating: 0, count: Int(size) / 4)
        guard AudioObjectGetPropertyData(sys, &a, 0, nil, &size, &ids) == noErr else { return [] }
        return Array(ids.prefix(Int(size) / 4))
    }
    /// Test browsers without a window keep the speaker open but were started without sound.
    static func isMuted(_ pid: pid_t) -> Bool {
        var mib = [CTL_KERN, KERN_PROCARGS2, pid], size = 0
        guard sysctl(&mib, 3, nil, &size, nil, 0) == 0, size > 4 else { return false }
        var bytes = [UInt8](repeating: 0, count: size)
        guard sysctl(&mib, 3, &bytes, &size, nil, 0) == 0, size > 4 else { return false }
        // The number of arguments, the program's path, zeros, then the arguments and the environment.
        let count = bytes.withUnsafeBytes { Int($0.loadUnaligned(as: Int32.self)) }
        let parts = bytes[4..<size].split(separator: 0).dropFirst().prefix(max(0, count))
        return parts.contains { $0.elementsEqual("--mute-audio".utf8) }
    }
    /// The programs that send sound out, or take it in, without Isaac.
    static func running(_ selector: AudioObjectPropertySelector) -> [(pid: pid_t, bundle: String)] {
        programs().compactMap { id in
            var r = address(selector), p = address(kAudioProcessPropertyPID), b = address(kAudioProcessPropertyBundleID), on = UInt32(0), pid = pid_t(0), n = UInt32(4)
            guard AudioObjectGetPropertyData(id, &r, 0, nil, &n, &on) == noErr, on != 0 else { return nil }
            n = 4
            guard AudioObjectGetPropertyData(id, &p, 0, nil, &n, &pid) == noErr, !Programs.isOurs(pid) else { return nil }
            if selector == kAudioProcessPropertyIsRunningOutput, isMuted(pid) { return nil }
            var text: Unmanaged<CFString>?; n = UInt32(MemoryLayout<CFString?>.size)
            return (pid, AudioObjectGetPropertyData(id, &b, 0, nil, &n, &text) == noErr ? text?.takeRetainedValue() as String? ?? "" : "")
        }
    }
    /// The apps. Browsers use a helper for sound, so this names the app that the helper works for.
    static func users(_ selector: AudioObjectPropertySelector) -> [User] {
        running(selector).reduce(into: []) { all, p in
            let own = p.bundle, owner = Programs.owner(p.pid), app = NSRunningApplication(processIdentifier: owner)
            let user = User(pid: owner, name: app?.localizedName ?? Guard.program(owner) ?? own, bundle: app?.bundleIdentifier ?? own)
            if !all.contains(user) { all.append(user) }
        }
    }
    static func playing() -> [User] { users(kAudioProcessPropertyIsRunningOutput) }

    /// Looks ten times a second while it is on, so that a question can later be asked about the past.
    static func watch(_ call: Call) throws -> J {
        let on = try call.p.need(try call.p.bool("on"), "on"), who = try call.p.string("who") ?? ""
        lock.lock(); defer { lock.unlock() }
        if on { watchers.insert(who) } else { watchers.remove(who) }
        if watchers.isEmpty { timer?.cancel(); timer = nil; return [:] }
        guard timer == nil else { return [:] }
        let t = DispatchSource.makeTimerSource(queue: queue)
        t.schedule(deadline: .now(), repeating: 0.1, leeway: .milliseconds(20))
        t.setEventHandler { let p = !playing().isEmpty, at = Date().timeIntervalSince1970; lock.lock(); log.add(p, at: at); lock.unlock() }
        t.resume(); timer = t
        return [:]
    }
    /// Times as in JavaScript's Date.now().
    static func playedBetween(_ call: Call) throws -> J {
        func time(_ k: String) throws -> Double {
            guard let n = call.p.raw[k] as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite else { throw Fault.bad("'\(k)' must be a time") }
            return n.doubleValue / 1000
        }
        let from = try time("from"), to = try time("to")
        guard from <= to else { throw Fault.bad("'from' must not be after 'to'") }
        if to > Date().timeIntervalSince1970 - 0.15 { pause(250) }         // the last look may be 0.1 s old
        lock.lock(); let r = log.played(from, to); lock.unlock()
        return ["played": r as Any? ?? NSNull()]
    }

    /// These wait for "Hey Siri", a command or a noise all day. They use the microphone, but nobody is in a call.
    static func waits(_ bundle: String) -> Bool {
        ["com.apple.CoreSpeech", "com.apple.assistantd", "com.apple.accessibility.heard", "com.apple.CommandAndControl", "com.apple.speech.speechrecognitiond"].contains(bundle)
    }
    private static func json(_ all: [User]) -> [J] { all.map { ["pid": Int($0.pid), "name": $0.name, "bundle": $0.bundle] } }
    private static let microphones = Follower(kAudioProcessPropertyIsRunningInput, queue) { Events.send(["event": "mic", "apps": json($0), "at": Date().timeIntervalSince1970]) }
    /// From the first call on, "mic" events tell every change.
    static func microphone(_ call: Call) -> J { ["apps": json(microphones.start())] }
}

/// Tells when an app begins or stops to use sound. macOS says so itself, nobody has to look again and again.
final class Follower {
    private let selector: AudioObjectPropertySelector, queue: DispatchQueue, tell: ([Sound.User]) -> Void
    private var followed = Set<AudioObjectID>(), last: [Sound.User]?          // only used in the queue
    init(_ selector: AudioObjectPropertySelector, _ queue: DispatchQueue, tell: @escaping ([Sound.User]) -> Void) { self.selector = selector; self.queue = queue; self.tell = tell }
    /// Who uses it now. Everything after that is told.
    func start() -> [Sound.User] {
        queue.sync {
            if last == nil { follow(AudioObjectID(kAudioObjectSystemObject), Sound.address(kAudioHardwarePropertyProcessObjectList)) }
            // Asked right after a change, before macOS told us: that change still has to be told.
            let before = last, now = look(); if let before, before != now { tell(now) }
            return now
        }
    }
    private func follow(_ id: AudioObjectID, _ what: AudioObjectPropertyAddress) {
        var a = what
        AudioObjectAddPropertyListenerBlock(id, &a, queue) { [weak self] _, _ in
            guard let self else { return }
            let before = self.last, now = self.look(); if now != before { self.tell(now) }
        }
    }
    private func look() -> [Sound.User] {
        let all = Set(Sound.programs())
        // macOS never tells about IsRunningInput and IsRunningOutput themselves. It tells about "running", and about the devices when a running app takes another one.
        for id in all.subtracting(followed) {
            follow(id, Sound.address(kAudioProcessPropertyIsRunning))
            for s in [kAudioObjectPropertyScopeInput, kAudioObjectPropertyScopeOutput] { follow(id, Sound.address(kAudioProcessPropertyDevices, s)) }
        }
        followed = all
        let now = Sound.users(selector).filter { !Sound.waits($0.bundle) }.sorted { $0.pid < $1.pid }
        last = now; return now
    }
}

enum VoiceOver {
    private static var watching: NSKeyValueObservation?             // main thread only
    /// From the first call on, "voiceOver" events tell every change.
    static func state(_ call: Call) -> J {
        if watching == nil { watching = NSWorkspace.shared.observe(\.isVoiceOverEnabled) { w, _ in Events.send(["event": "voiceOver", "on": w.isVoiceOverEnabled]) } }
        return ["on": NSWorkspace.shared.isVoiceOverEnabled]
    }
}
enum Lock {
    private static var watching = false                             // main thread only
    private static func locked() -> Bool { ((CGSessionCopyCurrentDictionary() as? J)?["CGSSessionScreenIsLocked"] as? NSNumber)?.boolValue ?? false }
    /// From the first call on, "lock" events tell every change.
    static func state(_ call: Call) -> J { watch(); return ["locked": locked()] }
    /// Main thread only.
    static func watch() {
        if !watching {
            watching = true
            for (n, s) in [("com.apple.screenIsLocked", "locked"), ("com.apple.screenIsUnlocked", "unlocked")] {
                DistributedNotificationCenter.default().addObserver(forName: .init(n), object: nil, queue: .main) { _ in tell(s) }
            }
            for (n, s) in [(NSWorkspace.willSleepNotification, "sleeping"), (NSWorkspace.didWakeNotification, "awake"), (NSWorkspace.sessionDidResignActiveNotification, "locked"), (NSWorkspace.sessionDidBecomeActiveNotification, "unlocked")] {
                NSWorkspace.shared.notificationCenter.addObserver(forName: n, object: nil, queue: .main) { _ in tell(s) }
            }
            // macOS may ask for the password only later. A task goes on meanwhile, so only the logins hear of it.
            NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.screensDidSleepNotification, object: nil, queue: .main) { _ in Vault.current?.lock() }
        }
    }
    private static func tell(_ s: String) {
        if ["locked", "sleeping"].contains(s) { Vault.current?.lock() }          // here, so that it doesn't need JavaScript
        Events.send(["event": "lock", "state": s, "at": Date().timeIntervalSince1970])
    }
}
