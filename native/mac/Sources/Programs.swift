// Starts programs that macOS treats as separate from Isaac, so they never get its permissions to see the screen or
// to control apps. And freezes, resumes and stops them, with everything they started.
import AppKit
import Foundation

final class Run {
    let id: Int, pid: pid_t, began: Double
    private let lock = NSLock()
    private var status: Int32?
    private var seen: Set<UInt64> = []         // the unique numbers of everyone who ever belonged to it
    init(id: Int, pid: pid_t, began: Double, input: Int32? = nil) { self.id = id; self.pid = pid; self.began = began; self.input = input; talks = input != nil; _ = lane }
    /// Only true until macOS may give the number to another program.
    var alive: Bool { lock.lock(); defer { lock.unlock() }; return status == nil }
    /// How it ended, or nil while it has not. Never waits, because `alive` needs the same lock.
    func reap() -> Int32? {
        lock.lock(); defer { lock.unlock() }
        if let status { return status }
        var s: Int32 = 0
        let r = waitpid(pid, &s, WNOHANG)
        if r == 0 || (r == -1 && errno == EINTR) { return nil }
        status = s; return s
    }
    /// What it reads from Isaac. Only used in `lane`, so texts stay in order and nothing writes to a closed one.
    var input: Int32?
    let talks: Bool
    /// A text went in only by half, or not at all. The input stays open, because the program would take its end for the end of the work.
    var spoiled = false
    private(set) lazy var lane = DispatchQueue(label: "isaac.program.\(id).input", qos: .userInitiated)
    func shut() { if let f = input { close(f); input = nil } }
    func remember(_ p: Set<UInt64>) { lock.lock(); seen.formUnion(p); lock.unlock() }
    var known: Set<UInt64> { lock.lock(); defer { lock.unlock() }; return seen }
}

enum Programs {
    /// `unique` is never given out twice, unlike `pid`. `parent` is the unique number of the one that started it, also when that one is gone.
    struct Process { let pid: pid_t, group: pid_t, began: Double, stopped: Bool, dead: Bool, unique: UInt64, parent: UInt64 }
    private static let lock = NSLock()
    private static var runs: [Int: Run] = [:], next = 1
    private static var ended: [Int: Double] = [:]              // when those began that are gone
    /// Forwarded per stream. After that the output is still read, so the program does not get stuck, but thrown away.
    static let most = 4_000_000
    private static let behind = 8_000_000

    // Not documented by Apple, so they are looked up while running. If they are ever gone, no program starts.
    private typealias Disclaim = @convention(c) (UnsafeMutablePointer<posix_spawnattr_t?>, Int32) -> Int32
    private typealias Responsible = @convention(c) (pid_t) -> pid_t
    private static func find<T>(_ name: String, _: T.Type) -> T? { dlsym(UnsafeMutableRawPointer(bitPattern: -2), name).map { unsafeBitCast($0, to: T.self) } }
    private static let disclaim = find("responsibility_spawnattrs_setdisclaim", Disclaim.self)
    private static let responsible = find("responsibility_get_pid_responsible_for_pid", Responsible.self)

    /// Isaac itself and its helpers, such as the one that records.
    static func isOurs(_ pid: pid_t) -> Bool { pid == getpid() || responsible?(pid) == getpid() }
    /// The app a helper works for, or itself.
    static func owner(_ pid: pid_t) -> pid_t { responsible.map { $0(pid) }.flatMap { $0 > 0 ? $0 : nil } ?? pid }

    // MARK: start

    /// Isaac itself, started again, would come with Isaac's own permissions.
    static func isInside(_ program: String, _ app: String) -> Bool {
        app.hasSuffix(".app") && Files.plain(program).lowercased().hasPrefix(Files.plain(app).lowercased() + "/")
    }

    static func start(_ call: Call) throws -> J {
        let p = call.p, helper = Bundle.main.bundlePath + "/Contents/Resources/isaac-admin", asAdmin = try p.bool("admin") ?? false
        let program = asAdmin ? helper : try p.need(try p.string("program"), "program"), args = try p.strings("args") ?? []
        let folder = try p.string("folder") ?? NSHomeDirectory()
        guard let disclaim, let responsible else { throw Fault.unavailable("this macOS can't start programs separately from Isaac") }
        guard program.hasPrefix("/") else { throw Fault.bad("'program' must be a full path") }
        let all = [program, folder] + args
        guard args.count <= 2000, all.reduce(0, { $0 + $1.utf8.count }) < 200_000, !all.contains(where: { $0.utf8.contains(0) }) else { throw Fault.bad("the program's inputs are too long or have a zero in them") }
        var dir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: folder, isDirectory: &dir), dir.boolValue else { throw Fault.missing("the folder is not there") }
        guard FileManager.default.fileExists(atPath: program, isDirectory: &dir), !dir.boolValue, access(program, X_OK) == 0 else { throw Fault.missing("the program is not there or can't be started") }
        // Its own helper has none of Isaac's permissions, but only startAsAdmin may use it.
        guard asAdmin || !isInside(program, Bundle.main.bundlePath) else { throw Fault.refused("this is part of Isaac itself") }
        let env = try environment(p), talks = try p.bool("input") ?? false

        var out: [Int32] = [-1, -1], err: [Int32] = [-1, -1], into: [Int32] = []
        guard pipe(&out) == 0 else { throw Fault.failed("no pipe") }
        guard pipe(&err) == 0 else { out.forEach { close($0) }; throw Fault.failed("no pipe") }
        if talks {
            into = [-1, -1]
            guard pipe(&into) == 0 else { (out + err).forEach { close($0) }; throw Fault.failed("no pipe") }
            _ = fcntl(into[1], F_SETFL, O_NONBLOCK); _ = fcntl(into[1], F_SETNOSIGPIPE, 1)
        }
        // Another start at the same moment must not inherit these.
        for f in out + err + into { _ = fcntl(f, F_SETFD, FD_CLOEXEC) }
        func shut() { (out + err + into).forEach { close($0) } }

        var at: posix_spawnattr_t?; posix_spawnattr_init(&at); defer { posix_spawnattr_destroy(&at) }
        // Suspended first: nothing runs before we have seen that macOS really treats it as separate.
        posix_spawnattr_setflags(&at, Int16(POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_CLOEXEC_DEFAULT | POSIX_SPAWN_START_SUSPENDED | POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSIGMASK))
        posix_spawnattr_setpgroup(&at, 0)
        var every = sigset_t(), none = sigset_t(); sigfillset(&every); sigemptyset(&none)
        posix_spawnattr_setsigdefault(&at, &every); posix_spawnattr_setsigmask(&at, &none)       // Node ignores some signals, its child should not
        guard disclaim(&at, 1) == 0 else { shut(); throw Fault.unavailable("macOS did not start the program separately from Isaac") }
        var fa: posix_spawn_file_actions_t?; posix_spawn_file_actions_init(&fa); defer { posix_spawn_file_actions_destroy(&fa) }
        if talks { posix_spawn_file_actions_adddup2(&fa, into[0], 0) } else { posix_spawn_file_actions_addopen(&fa, 0, "/dev/null", O_RDONLY, 0) }
        posix_spawn_file_actions_adddup2(&fa, out[1], 1); posix_spawn_file_actions_adddup2(&fa, err[1], 2)
        posix_spawn_file_actions_addchdir_np(&fa, folder)
        var argv = ([program] + args).map { strdup($0) } + [nil], envp = env.map { strdup("\($0)=\($1)") } + [nil]
        defer { argv.forEach { free($0) }; envp.forEach { free($0) } }

        do { try call.mayAct() } catch { shut(); throw error }
        var pid: pid_t = 0
        let s = posix_spawn(&pid, program, &fa, &at, &argv, &envp)
        close(out[1]); close(err[1]); if talks { close(into[0]) }
        func mine() { close(out[0]); close(err[0]); if talks { close(into[1]) } }
        guard s == 0 else { mine(); throw Fault.failed("the program did not start: \(String(cString: strerror(s)))") }
        func drop() { kill(pid, SIGKILL); var x: Int32 = 0; waitpid(pid, &x, 0); mine() }
        guard responsible(pid) == pid, let me = process(pid), me.unique != 0 else { drop(); throw Fault.unavailable("macOS did not start the program separately from Isaac") }
        // It is still held. After a stop, or when JavaScript has given up waiting, it must never run.
        do { try call.mayAct() } catch { drop(); throw error }
        lock.lock(); let run = Run(id: next, pid: pid, began: me.began, input: talks ? into[1] : nil); next += 1; runs[run.id] = run; lock.unlock()
        run.remember([me.unique])
        follow(run, out[0], err[0])
        call.sent = true
        kill(pid, SIGCONT)
        return ["id": run.id, "pid": Int(pid)]
    }

    /// Exactly what was given, and without it only the basics. Isaac's own variables never go along.
    static func environment(_ p: Params) throws -> [String: String] {
        if let v = p.raw["env"], !(v is NSNull) {
            guard let e = v as? [String: String], !e.contains(where: { $0.key.isEmpty || $0.key.contains("=") || $0.key.utf8.contains(0) || $0.value.utf8.contains(0) }), e.reduce(0, { $0 + $1.key.utf8.count + $1.value.utf8.count }) < 200_000
            else { throw Fault.bad("'env' must be names with texts") }
            return e
        }
        let own = ProcessInfo.processInfo.environment
        var e = ["HOME": NSHomeDirectory(), "USER": NSUserName(), "LOGNAME": NSUserName(), "PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "LANG": "en_US.UTF-8"]
        for k in ["TMPDIR", "SHELL"] { e[k] = own[k] }
        return e
    }

    /// Passes the output on, and says when the program ended.
    private static func follow(_ run: Run, _ out: Int32, _ err: Int32) {
        let q = DispatchQueue(label: "isaac.program.\(run.id)"), open = DispatchGroup()
        var sources: [DispatchSourceRead] = []
        for (name, f) in [("out", out), ("err", err)] {
            _ = fcntl(f, F_SETFL, O_NONBLOCK)
            var sum = 0
            let s = DispatchSource.makeReadSource(fileDescriptor: f, queue: q)
            open.enter()
            s.setEventHandler {
                // JavaScript is behind. The program waits then, instead of filling the memory.
                while Events.waiting > behind { usleep(5_000) }
                var b = [UInt8](repeating: 0, count: 65536)
                let n = read(f, &b, b.count)
                if n > 0 {
                    let was = sum; sum += n
                    // As bytes, because a letter can be cut in two between two readings.
                    if was < most || run.talks { Events.send(["event": "program", "id": run.id, "stream": name, "bytes": Data(b[0..<n]).base64EncodedString()]) }
                    if was < most, sum >= most, !run.talks { Events.send(["event": "program", "id": run.id, "stream": name, "cut": true]) }
                } else if n == 0 || (errno != EAGAIN && errno != EINTR) { s.cancel() }
            }
            s.setCancelHandler { close(f); open.leave() }
            s.resume(); sources.append(s)
        }
        DispatchQueue.global(qos: .utility).async {
            // Waits without taking the end away, so the number stays ours until `reap`.
            var info = siginfo_t()
            while true {
                let r = waitid(P_PID, id_t(run.pid), &info, WEXITED | WNOWAIT)
                if r == -1, errno == EINTR { continue }
                guard r == 0, ![CLD_EXITED, CLD_KILLED, CLD_DUMPED].contains(info.si_code) else { break }
                // macOS also reports a pause here, although nobody asked. Taking that report away makes the next look wait again.
                var pause = siginfo_t()
                if waitid(P_PID, id_t(run.pid), &pause, WSTOPPED | WCONTINUED | WNOHANG) != 0 || pause.si_pid == 0 { usleep(20_000) }
            }
            // Should macOS have said it too early, it goes on waiting here.
            while process(run.pid)?.dead == false { usleep(20_000) }
            _ = family(run)                     // while the ones between are still there
            // Something it left behind may hold the output open for ever.
            var late = open.wait(timeout: .now() + 0.5) == .timedOut
            while late, Events.waiting > behind { late = open.wait(timeout: .now() + 0.5) == .timedOut }
            if late { q.sync { sources.forEach { if !$0.isCancelled { $0.cancel() } } } }
            q.sync {}
            var end = run.reap(); while end == nil { usleep(5_000); end = run.reap() }
            run.lane.async { run.shut() }
            let s = end ?? 0, sig = s & 0x7f
            Events.send(["event": "program", "id": run.id, "done": sig == 0 ? ["code": Int((s >> 8) & 0xff)] : ["signal": Int(sig)]])
            linger(run)
        }
    }

    /// While something it left behind still runs, it looks again, to know its children: five times a second at first, and after
    /// three seconds every two, because a service can run for days. Then the program is forgotten.
    private static func linger(_ run: Run, _ look: Int = 0) {
        lock.lock(); let there = runs[run.id] != nil; lock.unlock()
        guard there else { return }
        if family(run).isEmpty { forget(run) } else { DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + (look < 15 ? 0.2 : 2)) { linger(run, look + 1) } }
    }
    private static func forget(_ run: Run) { lock.lock(); runs[run.id] = nil; ended[run.id] = run.began; lock.unlock() }

    // MARK: talking with it

    /// Each program has its own line, so one that doesn't read holds up nobody else.
    static func lane(_ call: Call) throws -> DispatchQueue { try run(call).run?.lane ?? Lanes.free }
    private static func open(_ call: Call) throws -> (Run, Int32) {
        guard let r = try run(call).run else { throw Fault.unavailable("this program has ended") }
        guard r.talks else { throw Fault.bad("this program was started without 'input'") }
        guard let f = r.input, !r.spoiled else { throw Fault.unavailable("this program takes no more text") }
        return (r, f)
    }
    static func write(_ call: Call) throws -> J {
        let bytes = Array(try call.p.need(try call.p.string("text"), "text").utf8), (run, f) = try open(call)
        guard !call.stopped else { throw Fault("stopped", "stopped by the user") }
        var at = 0
        while at < bytes.count {
            let n = bytes.withUnsafeBytes { Darwin.write(f, $0.baseAddress! + at, bytes.count - at) }
            if n > 0 { at += n; call.sent = true; continue }
            if errno == EINTR { continue }
            // Half a text would mix with the next one, so after that nothing goes in any more.
            guard errno == EAGAIN else { run.shut(); throw Fault.unavailable("this program takes no more text") }
            if call.stopped { run.spoiled = at > 0; throw Fault("stopped", "stopped by the user") }
            guard call.left > 0.2 else { run.spoiled = true; throw Fault.timeout("the program does not read its text") }
            var p = pollfd(fd: f, events: Int16(POLLOUT), revents: 0); poll(&p, 1, 100)
        }
        return ["status": "done"]
    }
    /// No more text. Most programs finish their work then.
    static func end(_ call: Call) throws -> J {
        guard let r = try run(call).run else { return ["status": "done"] }
        guard r.talks else { throw Fault.bad("this program was started without 'input'") }
        try call.mayAct()                       // after a stop a text may be missing, and it must not finish its work on the rest
        guard !r.spoiled else { throw Fault.unavailable("a text did not go in, so this program can only be stopped") }
        r.shut(); return ["status": "done"]
    }
    /// Whether Isaac started it, at any distance. null: it is gone, or it carries Isaac's mark and nobody can tell whose child it was.
    static func owns(_ call: Call) throws -> J {
        guard let pid = pid_t(exactly: try call.p.need(try call.p.int("pid"), "pid")), pid > 0 else { throw Fault.bad("'pid' must be a process number") }
        return ["ours": ours(pid) as Any? ?? NSNull()]
    }
    private static func ours(_ pid: pid_t) -> Bool? {
        if isOurs(pid) { return true }
        guard let p = process(pid), !p.dead, p.unique != 0 else { return nil }
        lock.lock(); let all = Array(runs.values); lock.unlock()
        if all.contains(where: { r in family(r).contains { $0.unique == p.unique } }) { return true }
        // Gone meanwhile, or macOS gave no list: then nothing above was a no.
        guard processes(since: 0).contains(where: { $0.unique == p.unique }) else { return nil }
        return [0, coalition(getpid())].contains(coalition(pid)) ? nil : false
    }
    /// Surely not started by Isaac.
    static func isStranger(_ pid: pid_t) -> Bool { ours(pid) == false }
    /// Only where Isaac was opened as an app, because in a terminal it shares the mark with the user's own programs.
    private static var marked: Bool {
        guard let id = Bundle.main.bundleIdentifier else { return false }
        return ProcessInfo.processInfo.environment["XPC_SERVICE_NAME"]?.hasPrefix("application.\(id).") == true
    }

    // MARK: everything it started

    private static func processes(since: Double) -> [Process] {
        var mib = [CTL_KERN, KERN_PROC, KERN_PROC_ALL], n = 0
        for _ in 0..<5 {
            guard sysctl(&mib, 3, nil, &n, nil, 0) == 0 else { return [] }
            n += n / 8 + 4096
            var a = [kinfo_proc](repeating: kinfo_proc(), count: n / MemoryLayout<kinfo_proc>.stride)
            n = a.count * MemoryLayout<kinfo_proc>.stride
            if sysctl(&mib, 3, &a, &n, nil, 0) == 0 { return a.prefix(n / MemoryLayout<kinfo_proc>.stride).map(Process.init).filter { $0.began >= since && $0.unique != 0 } }
        }
        return []
    }
    /// PROC_PIDUNIQIDENTIFIERINFO, number 17 in macOS' own proc_info.h: 16 bytes, then these two.
    fileprivate static func unique(_ pid: pid_t) -> (own: UInt64, parent: UInt64) {
        var b = [UInt64](repeating: 0, count: 7)
        return proc_pidinfo(pid, 17, 0, &b, 56) == 56 ? (b[2], b[3]) : (0, 0)
    }
    private static func process(_ pid: pid_t) -> Process? {
        var mib = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid], k = kinfo_proc(), n = MemoryLayout<kinfo_proc>.stride
        return sysctl(&mib, 4, &k, &n, nil, 0) == 0 && n > 0 ? Process(k) : nil
    }
    /// The program, its children and theirs. Also those that made themselves independent: macOS still holds the first one
    /// responsible for them. Not part of it: an app opened through macOS itself (`open`), and, once the first program has
    /// ended, a service that makes itself independent in two steps. The one in between is gone within a millisecond, so nobody sees whose
    /// child it was. The only mark macOS keeps on it, the coalition, is the same for everything Isaac started (see `strangers`).
    static func family(_ run: Run) -> [Process] {
        let all = processes(since: run.began), first = run.alive
        var known = run.known, mine: [Process] = [], rest = all
        while true {
            let new = rest.filter { p in known.contains(p.unique) || known.contains(p.parent) || (first && (p.group == run.pid || responsible?(p.pid) == run.pid)) }
            if new.isEmpty { break }
            known.formUnion(new.map(\.unique)); mine += new
            rest.removeAll { known.contains($0.unique) }
        }
        run.remember(known)
        return mine.filter { !$0.dead }
    }
    /// Started by Isaac at some time since then, and part of no program it still knows. Only names: the mark can't say whose they are,
    /// so nobody ends them.
    private static func strangers(since: Double) -> [String] {
        guard marked else { return [] }
        let mine = coalition(getpid())
        guard mine != 0 else { return [] }
        func look() -> [Process] {
            let all = processes(since: since)
            lock.lock(); let known = Array(runs.values); lock.unlock()
            let ours = Set(known.flatMap(family).map(\.unique))
            return all.filter { !$0.dead && !ours.contains($0.unique) && coalition($0.pid) == mine && !isOurs($0.pid) && unique($0.pid).own == $0.unique }
        }
        // Some are only just starting and not noted yet, and some end by themselves a moment later, such as Chrome's crash reporter.
        var found = look()
        for _ in 0..<6 where !found.isEmpty { pause(50); let again = Set(look().map(\.unique)); found.removeAll { !again.contains($0.unique) } }
        return found.map { Guard.program($0.pid) ?? "?" }
    }
    /// PROC_PIDCOALITIONINFO, number 20 in macOS' own proc_info.h: two numbers, then three spare ones.
    private static func coalition(_ pid: pid_t) -> UInt64 {
        var b = [UInt64](repeating: 0, count: 5)
        return proc_pidinfo(pid, 20, 0, &b, 40) == 40 ? b[0] : 0
    }
    /// Looks again right before the signal, so it can't reach a stranger who just got the number.
    private static func send(_ n: Int32, to p: Process) -> Bool { unique(p.pid).own == p.unique && kill(p.pid, n) == 0 }

    /// `run` is nil when it has ended, with everything known that it started.
    private static func run(_ call: Call) throws -> (run: Run?, began: Double) {
        let id = try call.p.need(try call.p.int("id"), "id")
        lock.lock(); defer { lock.unlock() }
        guard (1..<next).contains(id) else { throw Fault.missing("this program was never started") }
        return (runs[id], runs[id]?.began ?? ended[id] ?? 0)
    }
    /// Holds everything. A program can start another one meanwhile, so it looks again until nothing new moves.
    private static func hold(_ run: Run, until: Double) -> (held: Int, moving: Int) {
        var f = family(run)
        while ticks() < until {
            let moving = f.filter { !$0.stopped }
            if moving.isEmpty { break }
            let ok = moving.filter { send(SIGSTOP, to: $0) }.count
            pause(5); f = family(run)
            if ok == 0 { break }                          // the rest belongs to somebody else, for example an administrator
        }
        let moving = f.filter { !$0.stopped }.count
        return (f.count - moving, moving)
    }
    static func freeze(_ call: Call) throws -> J {
        guard let run = try run(call).run else { return ["status": "done", "frozen": 0, "running": 0] }
        let r = hold(run, until: call.deadline - 0.2)
        return ["status": r.moving == 0 ? "done" : "unsure", "frozen": r.held, "running": r.moving]
    }
    static func resume(_ call: Call) throws -> J {
        guard let run = try run(call).run else { return ["status": "done", "resumed": 0] }
        let f = family(run).filter(\.stopped)
        let ok = f.filter { send(SIGCONT, to: $0) }.count
        return ["status": ok == f.count ? "done" : "unsure", "resumed": ok]
    }
    /// When Isaac quits, nobody can stop them any more. So they get a moment to end, and then they have to.
    static func endAll() {
        lock.lock(); let all = Array(runs.values); lock.unlock()
        for r in all { for p in family(r) { if send(SIGTERM, to: p) { _ = send(SIGCONT, to: p) } } }
        let soon = ticks() + 0.4
        while ticks() < soon, all.contains(where: { !family($0).isEmpty }) { pause(20) }
        for r in all { for _ in 0..<5 { let f = family(r); if f.isEmpty { break }; for p in f { _ = send(SIGKILL, to: p) }; pause(10) } }
    }
    /// Asks them to end, and after 1.5 seconds makes them.
    static func stop(_ call: Call) throws -> J {
        let (known, began) = try run(call)
        func answer(_ stopped: Int, _ left: Int) -> J {
            let others = strangers(since: began)
            if others.isEmpty { return ["status": left == 0 ? "done" : "unsure", "stopped": stopped, "running": left] }
            return ["status": "unsure", "stopped": stopped, "running": left + others.count, "others": Array(Set(others)).sorted()]
        }
        guard let run = known else { return answer(0, 0) }
        let first = family(run)
        for p in first { if send(SIGTERM, to: p) { _ = send(SIGCONT, to: p) } }
        let soon = min(ticks() + 1.5, call.deadline - 1)
        while ticks() < soon, !family(run).isEmpty { pause(20) }
        // Held first, so that none can start another one while the others end.
        while ticks() < call.deadline - 0.2 {
            _ = hold(run, until: call.deadline - 0.3)
            let f = family(run); if f.isEmpty { break }
            if f.filter({ send(SIGKILL, to: $0) }).isEmpty { break }
            pause(20)
        }
        let left = family(run).count
        if left == 0 { forget(run) }
        return answer(max(0, first.count - left), left)
    }
}
private extension Programs.Process {
    init(_ k: kinfo_proc) {
        let t = k.kp_proc.p_un.__p_starttime, u = Programs.unique(k.kp_proc.p_pid)
        self.init(pid: k.kp_proc.p_pid, group: k.kp_eproc.e_pgid, began: Double(t.tv_sec) + Double(t.tv_usec) / 1e6,
                  stopped: Int32(k.kp_proc.p_stat) == SSTOP, dead: Int32(k.kp_proc.p_stat) == SZOMB, unique: u.own, parent: u.parent)
    }
}
