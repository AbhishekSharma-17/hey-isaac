// Who is calling through `hey-isaac`. Everything comes from macOS, nothing from the caller.
import Foundation
import Security

enum Callers {
    /// `unique` and `version` change when a number is given to another program, `version` also when a program turns into another one.
    /// `starter` is the version of the parent at the moment it started this one.
    struct Program: Equatable { let pid: pid_t, parent: pid_t, unique: UInt64, version: Int32, starter: Int32, began: Double, path: String }
    private static let lock = NSLock()
    private static var tokens: [Int: audit_token_t] = [:]

    /// Runs before JavaScript goes on. Later the connection may be gone, and its number may belong to another one.
    static func take(_ call: Call) throws -> DispatchQueue? {
        guard let fd = Int32(exactly: try call.p.need(try call.p.int("fd"), "fd")), fd >= 0 else { throw Fault.bad("'fd' must be a connection") }
        var t = audit_token_t(), n = socklen_t(MemoryLayout<audit_token_t>.size)
        guard getsockopt(fd, 0, 6, &t, &n) == 0, n == MemoryLayout<audit_token_t>.size else { throw Fault.missing("nobody knows who is calling") }      // SOL_LOCAL, LOCAL_PEERTOKEN
        lock.lock(); tokens[call.id] = t; lock.unlock()
        return Lanes.free
    }
    /// `messenger` is the path of our own `hey-isaac`, from our own JavaScript.
    static func caller(_ call: Call) throws -> J {
        lock.lock(); let token = tokens.removeValue(forKey: call.id); lock.unlock()
        guard let token else { throw Fault.missing("this connection is gone") }
        let messenger = Files.plain(try call.p.need(try call.p.string("messenger"), "messenger"))
        let chain = try self.chain(try peer(token)), (first, skipped) = pick(chain, messenger)
        // Whoever speaks to the door without our messenger may have turned into another program since. A copy of the messenger counts as such.
        guard skipped > 0 else { throw Fault.refused("this is not Isaac's own hey-isaac") }
        // Isaac's own programs may not call Isaac, also not through a shell. JavaScript asks about the others.
        for p in chain.prefix(skipped) { guard Programs.isStranger(p.pid) else { throw Fault.refused("Isaac may have started this itself") } }
        let (who, isOpen) = signer(first)
        for p in chain where look(p.pid) != p { throw Fault.failed("the programs changed meanwhile") }
        return ["caller": [
            "app": name(first.path), "path": first.path, "signedBy": who as Any? ?? NSNull(), "pid": Int(first.pid), "startedAt": first.began, "runner": isOpen || isRunner(first.path, who),
            "parents": chain.drop { $0 != first }.dropFirst().map { ["pid": Int($0.pid), "path": $0.path, "startedAt": $0.began] },
        ]]
    }
    /// The program at the other end of the connection.
    private static func peer(_ t: audit_token_t) throws -> Program {
        guard t.val.1 == geteuid() else { throw Fault.refused("this is another user") }
        guard let p = look(pid_t(t.val.5)), p.version == Int32(bitPattern: t.val.7) else { throw Fault.missing("the caller is gone") }
        return p
    }
    static func look(_ pid: pid_t) -> Program? {
        var mib = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid], k = kinfo_proc(), n = MemoryLayout<kinfo_proc>.stride
        guard sysctl(&mib, 4, &k, &n, nil, 0) == 0, n > 0 else { return nil }
        // PROC_PIDUNIQIDENTIFIERINFO, as in Programs. The version comes after the two unique numbers.
        var b = [UInt64](repeating: 0, count: 7), path = [CChar](repeating: 0, count: 4096)
        guard proc_pidinfo(pid, 17, 0, &b, 56) == 56, b[2] != 0, proc_pidpath(pid, &path, 4096) > 0 else { return nil }
        let t = k.kp_proc.p_un.__p_starttime
        return Program(pid: pid, parent: k.kp_eproc.e_ppid, unique: b[2], version: Int32(truncatingIfNeeded: b[4]), starter: Int32(truncatingIfNeeded: b[4] >> 32), began: Double(t.tv_sec) * 1000 + Double(t.tv_usec / 1000), path: String(cString: path))
    }
    /// Up to the first program of the computer. If one is missing in between, nobody knows who asked.
    private static func chain(_ first: Program) throws -> [Program] {
        var all = [first]
        while let last = all.last, last.pid != 1 {
            guard all.count < 100, last.parent > 0, let up = look(last.parent) else { throw Fault.failed("nobody knows who started the caller") }
            // A program can start the call and then turn itself into a trusted app. That app never asked for anything.
            guard up.pid == 1 || last.starter == up.version else { throw Fault.refused("the caller turned into another program") }
            all.append(up)
        }
        return all
    }

    // MARK: which one it is

    private static let shells: Set<String> = ["sh", "bash", "zsh", "dash", "ksh", "csh", "tcsh"]
    /// The first program that is not one of macOS' own shells. skipped: 0 if the call did not come through our own messenger.
    static func pick(_ chain: [Program], _ messenger: String) -> (Program, skipped: Int) {
        let isShell = { (p: Program) in p.path.hasPrefix("/bin/") && shells.contains(String(p.path.dropFirst(5))) }
        guard Files.plain(chain[0].path) == messenger, chain.count > 1 else { return (chain[0], 0) }
        let at = chain.indices.dropFirst().first { !isShell(chain[$0]) } ?? chain.count - 1
        // Nothing but shells up to the first program of the computer: then it is the topmost of them.
        return chain[at].pid == 1 && at > 1 ? (chain[at - 1], at - 1) : (chain[at], at)
    }

    /// It runs whatever text it is given, so its name says nothing about who asked. That is so for everything from Apple too.
    static func isRunner(_ path: String, _ signer: String?) -> Bool {
        let n = (path as NSString).lastPathComponent.lowercased()
        return signer == "Apple" || shells.contains(n) || ["fish", "nu", "pwsh", "osascript", "env", "expect", "make", "java", "electron", "tsx"].contains(n)
            || ["node", "python", "ruby", "perl", "deno", "bun", "php", "lua", "tclsh", "wish", "rscript"].contains { n.hasPrefix($0) && n.dropFirst($0.count).allSatisfy { $0.isNumber || ".-".contains($0) } }
    }
    private static func name(_ path: String) -> String {
        guard let r = path.range(of: ".app/Contents/MacOS/", options: .backwards) else { return (path as NSString).lastPathComponent }
        return ((path[..<r.lowerBound]) as NSString).lastPathComponent
    }
    /// who: "Apple", or the name and team from a certificate that Apple gave out. nil: not signed, signed by nobody known, or changed since.
    /// isOpen: other people's code can run under this name. That is so for Electron apps, which can be started as plain Node, and without the hardened runtime.
    static func signer(_ p: Program) -> (who: String?, isOpen: Bool) {
        var code: SecCode?, all: SecRequirement?, own: SecRequirement?, still: SecStaticCode?, info: CFDictionary?
        guard SecCodeCopyGuestWithAttributes(nil, [kSecGuestAttributePid: p.pid] as CFDictionary, [], &code) == errSecSuccess, let code,
              SecRequirementCreateWithString("anchor apple generic" as CFString, [], &all) == errSecSuccess, SecRequirementCreateWithString("anchor apple" as CFString, [], &own) == errSecSuccess else { return (nil, true) }
        if SecCodeCheckValidity(code, [], own) == errSecSuccess { return ("Apple", true) }
        guard SecCodeCheckValidity(code, [], all) == errSecSuccess, SecCodeCopyStaticCode(code, [], &still) == errSecSuccess, let still,
              SecCodeCopySigningInformation(still, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess, let info = info as? [String: Any],
              let team = info[kSecCodeInfoTeamIdentifier as String] as? String, let leaf = (info[kSecCodeInfoCertificates as String] as? [SecCertificate])?.first else { return (nil, true) }
        let owner = (SecCertificateCopySubjectSummary(leaf) as String?) ?? ""
        let flags = (info[kSecCodeInfoFlags as String] as? NSNumber)?.uint32Value ?? 0
        let isElectron = p.path.range(of: "/Contents/MacOS/", options: .backwards).map { FileManager.default.fileExists(atPath: p.path[..<$0.lowerBound] + "/Contents/Frameworks/Electron Framework.framework") } ?? false
        return (owner.hasPrefix("Developer ID Application: ") ? String(owner.dropFirst(26)) : team, isElectron || flags & 0x10000 == 0)      // kSecCodeSignatureRuntime
    }
}
