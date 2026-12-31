// The small window with Pause and Stop, and shortcuts such as Esc. Both turn the stop switch themselves, before JavaScript hears of it.
// The shortcut part is based on Kelpie's Hotkeys.swift (Apache-2.0), changed. See ../NOTICE.
import AppKit
import Carbon

/// A panel that never takes the keyboard from the app you are in. A click on an Electron window did, in all five versions tried.
enum PauseWindow {
    private final class Panel: NSPanel { override var canBecomeKey: Bool { false }; override var canBecomeMain: Bool { false } }
    private final class Button: NSButton { override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true } }
    private final class Hands: NSObject {
        @objc func main() { press("main") }
        @objc func side() { press("side") }
        private func press(_ b: String) {
            let turn = halts || b == "side" ? Halt.now() : Halt.turn
            Events.send(["event": "pauseWindow", "button": b, "at": Date().timeIntervalSince1970, "turn": turn])
        }
    }
    private static let hands = Hands()
    private static var panel: Panel?, halts = true
    private static let lock = NSLock()
    private static var place: CGRect?                    // in screen points from the top left, for other threads

    /// `main` and `side` are the words on the buttons, so they can be in any language. With `halts` false the main button only
    /// reports, which is what "Carry on" needs.
    static func show(_ call: Call) throws -> J {
        let p = call.p, main = try p.string("main") ?? "Pause", side = try p.string("side") ?? "Stop"
        guard !main.isEmpty, main.count <= 24, side.count <= 24 else { throw Fault.bad("button words must be 1 to 24 characters") }
        halts = try p.bool("halts") ?? true
        let x = try p.number("x"), y = try p.number("y")
        let a = Button(title: main, target: hands, action: #selector(Hands.main)), b = Button(title: side, target: hands, action: #selector(Hands.side))
        for (n, k) in [a, b].enumerated() {
            k.bezelStyle = .rounded; k.controlSize = n == 0 ? .large : .regular
            k.font = .systemFont(ofSize: n == 0 ? 15 : 12, weight: n == 0 ? .semibold : .regular)
            k.sendAction(on: .leftMouseDown)             // already on the way down, not when the finger lifts
            k.sizeToFit()
        }
        a.frame = NSRect(x: 10, y: 9, width: max(96, a.frame.width + 12), height: 34)
        b.frame = NSRect(x: a.frame.maxX + 6, y: 12, width: max(58, b.frame.width), height: 28)
        let size = NSSize(width: side.isEmpty ? a.frame.maxX + 10 : b.frame.maxX + 10, height: 52)
        let w = panel ?? {
            let w = Panel(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
            w.isReleasedWhenClosed = false; w.level = .screenSaver; w.hidesOnDeactivate = false; w.isMovableByWindowBackground = true
            w.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]; w.isOpaque = false; w.backgroundColor = .clear; w.hasShadow = true
            NotificationCenter.default.addObserver(forName: NSWindow.didMoveNotification, object: w, queue: nil) { _ in remember() }
            return w
        }()
        let old = panel == nil ? nil : w.frame
        let back = NSVisualEffectView(frame: NSRect(origin: .zero, size: size))
        back.material = .popover; back.state = .active; back.wantsLayer = true; back.layer?.cornerRadius = 14; back.layer?.masksToBounds = true
        back.addSubview(a); if !side.isEmpty { back.addSubview(b) }
        w.contentView = back; w.setContentSize(size)
        let top = NSScreen.screens.first?.frame.height ?? 0
        if let x, let y { w.setFrameOrigin(NSPoint(x: x, y: top - y - size.height)) }
        else if let old { w.setFrameOrigin(old.origin) }                            // where the user moved it
        else if let v = (NSScreen.main ?? NSScreen.screens.first)?.visibleFrame { w.setFrameOrigin(NSPoint(x: v.maxX - size.width - 16, y: v.maxY - size.height - 16)) }
        // Always whole on a screen, also when the screen it was on is gone.
        func share(_ s: NSScreen) -> CGFloat { let i = s.frame.intersection(w.frame); return i.isNull ? 0 : i.width * i.height }
        if let v = (NSScreen.screens.max { share($0) < share($1) }.flatMap { share($0) > 0 ? $0 : nil } ?? NSScreen.main)?.visibleFrame {
            w.setFrameOrigin(NSPoint(x: max(v.minX, min(w.frame.minX, v.maxX - size.width)), y: max(v.minY, min(w.frame.minY, v.maxY - size.height))))
        }
        w.orderFrontRegardless(); panel = w; remember()
        return box(place ?? .zero)
    }
    static func hide(_ call: Call) -> J { panel?.orderOut(nil); remember(); return [:] }

    private static func remember() {
        let top = NSScreen.screens.first?.frame.height ?? 0
        let r = panel.flatMap { $0.isVisible ? CGRect(x: $0.frame.minX, y: top - $0.frame.maxY, width: $0.frame.width, height: $0.frame.height) : nil }
        lock.lock(); place = r; lock.unlock()
    }
    static func covers(_ p: CGPoint) -> Bool { lock.lock(); defer { lock.unlock() }; return place?.insetBy(dx: -8, dy: -8).contains(p) ?? false }

    /// Goes to the corner that is free, before Isaac clicks where the window was.
    static func moveAway(from p: CGPoint, and q: CGPoint? = nil) throws {
        try onMain(limit: 0.5) {
            guard let w = panel, w.isVisible, let v = (w.screen ?? NSScreen.main)?.visibleFrame else { return }
            let top = NSScreen.screens.first?.frame.height ?? 0, avoid = [p, q].compactMap { $0 }.map { NSPoint(x: $0.x, y: top - $0.y) }, s = w.frame.size
            let corners = [NSPoint(x: v.maxX - s.width - 16, y: v.maxY - s.height - 16), NSPoint(x: v.minX + 16, y: v.maxY - s.height - 16),
                           NSPoint(x: v.maxX - s.width - 16, y: v.minY + 16), NSPoint(x: v.minX + 16, y: v.minY + 16)]
            if let c = corners.first(where: { c in !avoid.contains { NSRect(origin: c, size: s).insetBy(dx: -12, dy: -12).contains($0) } }) { w.setFrameOrigin(c); remember() }
        }
        pause(30)
    }
}

/// Shortcuts that work in every app, also while a password box is active, and need no permission. Main thread only.
enum Hotkeys {
    private static var refs: [String: (ref: EventHotKeyRef, number: UInt32, halts: Bool)] = [:], next: UInt32 = 1, ready = false
    private static let signature: OSType = 0x4953_4143       // ISAC

    static func register(_ call: Call) throws -> J {
        let id = try call.p.need(try call.p.string("id"), "id"), chord = try call.p.need(try call.p.string("chord"), "chord"), halts = try call.p.bool("halts") ?? false
        let combo = try Input.parse(chord)
        if let why = KeyComboParser.hotkeyProblem(combo, osMajorVersion: ProcessInfo.processInfo.operatingSystemVersion.majorVersion) { throw Fault.bad(why) }
        var mods = combo.modifiers, code: UInt16 = 0
        switch combo.key {
        case .named(_, let c)?: code = c
        case .character(let ch)?:
            guard let k = KeyboardLayout.shared.key(ch) else { throw Fault.bad("'\(ch)' is not on this keyboard") }
            code = k.code; if k.shift { mods.insert(.shift) }
        case nil: throw Fault.bad("'\(chord)' has no key")
        }
        var carbon = 0
        if mods.contains(.cmd) { carbon |= cmdKey }; if mods.contains(.shift) { carbon |= shiftKey }; if mods.contains(.alt) { carbon |= optionKey }; if mods.contains(.ctrl) { carbon |= controlKey }
        if !ready {
            var kinds = [kEventHotKeyPressed, kEventHotKeyReleased].map { EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32($0)) }
            let s = InstallEventHandler(GetEventDispatcherTarget(), { _, event, _ in
                var k = EventHotKeyID()
                guard let event, GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &k) == noErr,
                      k.signature == Hotkeys.signature, let (id, r) = Hotkeys.refs.first(where: { $0.value.number == k.id }) else { return OSStatus(eventNotHandledErr) }
                let down = GetEventKind(event) == UInt32(kEventHotKeyPressed)
                let turn = down && r.halts ? Halt.now() : Halt.turn
                Events.send(["event": "hotkey", "id": id, "phase": down ? "down" : "up", "at": Date().timeIntervalSince1970, "turn": turn])
                return noErr
            }, kinds.count, &kinds, nil, nil)
            guard s == noErr else { throw Fault.failed("shortcuts are not available (\(s))") }
            ready = true
        }
        release(id)
        var ref: EventHotKeyRef?; let number = next; next += 1
        let s = RegisterEventHotKey(UInt32(code), UInt32(carbon), EventHotKeyID(signature: signature, id: number), GetEventDispatcherTarget(), 0, &ref)
        guard s == noErr, let ref else { throw s == OSStatus(eventHotKeyExistsErr) ? Fault("taken", "'\(chord)' is already used by another app") : Fault.failed("macOS did not accept '\(chord)' (\(s))") }
        refs[id] = (ref, number, halts)
        return [:]
    }
    @discardableResult static func release(_ id: String) -> Bool {
        guard let r = refs.removeValue(forKey: id) else { return false }
        UnregisterEventHotKey(r.ref); return true
    }
}
