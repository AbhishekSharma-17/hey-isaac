// What every part uses: errors, inputs, time limits and the stop switch.
// `Params` is from Kelpie (Apache-2.0), shortened. See ../NOTICE.
import AppKit
import Foundation

typealias J = [String: Any]

/// A clear error. `code` is for programs, `message` for people. Never put typed text or box contents in it.
struct Fault: Error {
    let code: String, message: String
    /// What was there instead. Words of another app, so they never stand in the message.
    var titles: [String]?
    init(_ code: String, _ message: String) { self.code = code; self.message = message }
    static func bad(_ m: String) -> Fault { Fault("bad_request", m) }
    static func permission(_ m: String) -> Fault { Fault("no_permission", m) }
    static func refused(_ m: String) -> Fault { Fault("refused", m) }
    static func password(_ m: String) -> Fault { Fault("password", m) }
    static func stale(_ m: String) -> Fault { Fault("stale", m) }
    static func timeout(_ m: String) -> Fault { Fault("timeout", m) }
    static func missing(_ m: String) -> Fault { Fault("not_found", m) }
    /// Nothing happened, so the next method may be tried.
    static func unavailable(_ m: String) -> Fault { Fault("not_available", m) }
    static func covered(_ m: String) -> Fault { Fault("covered", m) }
    static func notInFront(_ m: String) -> Fault { Fault("not_in_front", m) }
    static func failed(_ m: String) -> Fault { Fault("failed", m) }
}

func ticks() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e9 }
func pause(_ ms: Int) { if ms > 0 { usleep(useconds_t(ms) * 1000) } }

struct Params {
    let raw: J
    init(_ raw: J) { self.raw = raw }
    private func value(_ k: String) -> Any? { raw[k].flatMap { $0 is NSNull ? nil : $0 } }

    func number(_ k: String) throws -> Double? {
        guard let v = value(k) else { return nil }
        guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite, abs(n.doubleValue) < 1e9
        else { throw Fault.bad("'\(k)' must be a number") }
        return n.doubleValue
    }
    func int(_ k: String) throws -> Int? {
        guard let d = try number(k) else { return nil }
        guard d.rounded() == d else { throw Fault.bad("'\(k)' must be a whole number") }
        return Int(d)
    }
    func int(_ k: String, _ fallback: Int, _ range: ClosedRange<Int>) throws -> Int {
        let n = try int(k) ?? fallback
        guard range.contains(n) else { throw Fault.bad("'\(k)' must be between \(range.lowerBound) and \(range.upperBound)") }
        return n
    }
    func string(_ k: String) throws -> String? {
        guard let v = value(k) else { return nil }
        guard let s = v as? String else { throw Fault.bad("'\(k)' must be text") }
        return s
    }
    func bool(_ k: String) throws -> Bool? {
        guard let v = value(k) else { return nil }
        guard let n = v as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { throw Fault.bad("'\(k)' must be true or false") }
        return n.boolValue
    }
    func strings(_ k: String) throws -> [String]? {
        guard let v = value(k) else { return nil }
        guard let s = v as? [String] else { throw Fault.bad("'\(k)' must be a list of texts") }
        return s
    }
    /// A line: [x, y, x, y, …]
    func points(_ k: String) throws -> [CGPoint]? {
        guard let v = value(k) else { return nil }
        guard let n = v as? [Double], n.count >= 4, n.count <= 4000, n.count % 2 == 0, n.allSatisfy({ $0.isFinite && abs($0) < 1e9 })
        else { throw Fault.bad("'\(k)' must be a list of positions") }
        return stride(from: 0, to: n.count, by: 2).map { CGPoint(x: n[$0], y: n[$0 + 1]) }
    }
    func rect(_ k: String) throws -> CGRect? {
        guard let v = value(k) else { return nil }
        guard let o = v as? J else { throw Fault.bad("'\(k)' must have x, y, w and h") }
        return try Params(o).rect()
    }
    func rect() throws -> CGRect {
        guard let x = try number("x"), let y = try number("y"), let w = try number("w"), let h = try number("h"), w > 0, h > 0
        else { throw Fault.bad("an area needs x, y, w and h, with w and h above 0") }
        return CGRect(x: x, y: y, width: w, height: h)
    }
    func rects(_ k: String) throws -> [CGRect] {
        guard let v = value(k) else { return [] }
        guard let a = v as? [J] else { throw Fault.bad("'\(k)' must be a list of areas") }
        return try a.map { try Params($0).rect() }
    }
    func need<T>(_ v: T?, _ k: String) throws -> T {
        guard let v else { throw Fault.bad("'\(k)' is missing") }
        return v
    }
}

func box(_ r: CGRect) -> J {
    func n(_ v: CGFloat) -> Int { v.isFinite ? Int(max(-1e9, min(1e9, v.rounded()))) : 0 }
    return ["x": n(r.minX), "y": n(r.minY), "w": n(r.width), "h": n(r.height)]
}

/// The stop switch. Pause, Stop, Esc and releaseAll turn it. Every acting call that arrived before is over:
/// one that still waits does nothing any more, one that is running stops before its next key or click.
enum Halt {
    private static let lock = NSLock()
    private static var turns: UInt64 = 0
    /// True once Isaac is quitting.
    static var over: Bool { lock.lock(); defer { lock.unlock() }; return closed }
    private static var closed = false
    /// Leaves the Mac as it was: nothing pressed, the user's clipboard back, no program running that nobody can stop any more.
    static func close() {
        lock.lock(); let again = closed; closed = true; lock.unlock()
        if again { return }
        now(); Vault.current?.lock(); SignIn.shared.settle(2); Input.shared.close(); Programs.endAll()
    }
    static var turn: UInt64 { lock.lock(); defer { lock.unlock() }; return turns }
    @discardableResult static func now() -> UInt64 { lock.lock(); turns += 1; let t = turns; lock.unlock(); Input.shared.releaseHeld(); return t }
}

/// One request from JavaScript.
class Call {
    let id: Int, name: String, p: Params, deadline: Double
    private let turn: UInt64
    /// True from the moment something may have reached another app. A failure after that is "unsure", never "failed".
    var sent = false
    /// `turn` is the last stop JavaScript has heard of. A step it sent before it heard of a stop is over too.
    init(id: Int, name: String, p: Params, limitMs: Int, turn: UInt64? = nil) { self.turn = turn ?? Halt.turn; self.id = id; self.name = name; self.p = p; deadline = ticks() + Double(limitMs) / 1000 }

    /// Before every single key, click or press.
    func mayAct() throws {
        if stopped { throw Fault("stopped", "stopped by the user") }
        if ticks() >= deadline { throw Fault.timeout("no time left") }
    }
    var stopped: Bool { Halt.turn != turn }
    var left: Double { max(0, deadline - ticks()) }
}

/// Runs something on the main thread, where AppKit and shortcuts live, and never waits longer than `limit`.
/// If the main thread was too busy to begin, the work is dropped and does not happen later.
func onMain<T>(limit: Double = 1, _ work: @escaping () throws -> T) throws -> T {
    if Thread.isMainThread { return try work() }
    let lock = NSLock(), done = DispatchSemaphore(value: 0)
    var dropped = false, result: Result<T, Error>?
    DispatchQueue.main.async {
        lock.lock(); defer { lock.unlock() }
        if dropped { return }
        result = Result { try work() }
        done.signal()
    }
    if done.wait(timeout: .now() + limit) == .timedOut {
        lock.lock(); defer { lock.unlock() }          // waits for work that has already begun
        if result == nil { dropped = true; throw Fault.timeout("Isaac's main thread is busy") }
    }
    return try result!.get()
}

/// One line of work per app, so an app that hangs only holds up itself.
enum Lanes {
    private static let lock = NSLock()
    private static var apps: [pid_t: DispatchQueue] = [:]
    static let input = DispatchQueue(label: "isaac.input", qos: .userInteractive)
    static let clipboard = DispatchQueue(label: "isaac.clipboard", qos: .userInitiated)       // macOS may ask the user first, and no key should wait for that
    static let picture = DispatchQueue(label: "isaac.picture", qos: .userInitiated)
    static let free = DispatchQueue(label: "isaac.free", qos: .userInitiated, attributes: .concurrent)
    static func app(_ pid: pid_t) -> DispatchQueue {
        lock.lock(); defer { lock.unlock() }
        if let q = apps[pid] { return q }
        if apps.count > 200 { apps = apps.filter { kill($0.key, 0) == 0 } }
        let q = DispatchQueue(label: "isaac.app.\(pid)", qos: .userInitiated)
        apps[pid] = q
        return q
    }
}

/// Events to JavaScript. The door sets `send`.
enum Events {
    static var send: (J) -> Void = { _ in }
    private static let lock = NSLock()
    private static var bytes = 0
    /// How much JavaScript has not taken yet.
    static var waiting: Int { lock.lock(); defer { lock.unlock() }; return bytes }
    static func queued(_ n: Int) { lock.lock(); bytes += n; lock.unlock() }
}
