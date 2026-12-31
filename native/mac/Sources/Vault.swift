// The store with the user's logins: opening, changing and locking it. docs/PASSWORDS.md has the rules, native/logins/store.h the file.
// Nothing here ever goes to JavaScript but "open", "declined" and the like. Never put a login into a Fault.
import AppKit
import CryptoKit
import LocalAuthentication
import Security

/// Bytes that are never written to disk with the rest of the memory, and wiped when nobody needs them any more.
/// Known limit: the texts made from them for a window or a box are ordinary ones, which Swift can't wipe.
final class Secret {
    let p: UnsafeMutableRawBufferPointer
    private static let page = Int(getpagesize())
    init(count: Int) {
        // Whole pages of its own: giving one free again would also free what lies beside it.
        p = .allocate(byteCount: max(1, (count + Secret.page - 1) / Secret.page) * Secret.page, alignment: Secret.page)
        mlock(p.baseAddress, p.count); size = count; crypto_wipe(p.baseAddress, p.count)
    }
    convenience init(_ text: String) { let b = Array(text.precomposedStringWithCanonicalMapping.utf8); self.init(count: b.count); p.copyBytes(from: b) }
    convenience init(exactly text: String) { let b = Array(text.utf8); self.init(count: b.count); p.copyBytes(from: b) }
    let size: Int
    var bytes: UnsafeMutablePointer<UInt8> { p.baseAddress!.assumingMemoryBound(to: UInt8.self) }
    var text: String { String(decoding: p.prefix(size), as: UTF8.self) }
    deinit { crypto_wipe(p.baseAddress, p.count); munlock(p.baseAddress, p.count); p.deallocate() }
}

/// Why a store doesn't open. The words are those of `state()`.
enum Trouble: String, Error { case chipGone = "chip_gone", fileRefused = "file_refused", entryChanged = "entry_changed", keychainLocked = "keychain_locked" }
/// The user said no, or nobody answered.
struct Declined: Error {}

/// The key in the Mac's security chip. Checks use one of their own, because the real one asks for a finger.
protocol Chip {
    func make() throws -> (handle: Data, open: Data)
    /// The public key that belongs to a handle, without asking anybody.
    func open(_ handle: Data) throws -> Data
    /// Asks for the finger or the Mac password, each time.
    func agree(_ handle: Data, with once: Data, why: String, until end: Double) throws -> SharedSecret
}
struct SecurityChip: Chip {
    private typealias Key = SecureEnclave.P256.KeyAgreement.PrivateKey
    func make() throws -> (handle: Data, open: Data) {
        guard SecureEnclave.isAvailable, let rule = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .userPresence], nil) else { throw Trouble.chipGone }
        let k = try Key(accessControl: rule)
        return (k.dataRepresentation, k.publicKey.x963Representation)
    }
    func open(_ handle: Data) throws -> Data {
        guard let k = try? Key(dataRepresentation: handle) else { throw Trouble.chipGone }
        return k.publicKey.x963Representation
    }
    func agree(_ handle: Data, with once: Data, why: String, until end: Double) throws -> SharedSecret {
        // Neither of the two is kept: a kept one would open again without a finger.
        let c = LAContext(); c.localizedReason = why; defer { c.invalidate() }
        let late = DispatchWorkItem { c.invalidate() }; defer { late.cancel() }
        DispatchQueue.global().asyncAfter(deadline: .now() + max(0.1, end - ticks()), execute: late)
        do { return try Key(dataRepresentation: handle, authenticationContext: c).sharedSecretFromKeyAgreement(with: .init(x963Representation: once)) }
        catch let e as NSError { throw e.domain == LAErrorDomain ? Declined() : Trouble.chipGone }
    }
}

/// What lies in the keychain for one store: the handle of the chip's key, and the store secrets, newest first.
struct Entry: Equatable {
    var handle: Data, secrets: [Data]
    var data: Data { Data([1, UInt8(handle.count >> 8), UInt8(handle.count & 255)]) + handle + Data([UInt8(secrets.count)]) + secrets.reduce(Data(), +) }
    init(handle: Data, secrets: [Data]) { self.handle = handle; self.secrets = secrets }
    init?(_ raw: Data) {
        let d = Array(raw); guard d.count > 3, d[0] == 1 else { return nil }
        let end = 3 + Int(d[1]) << 8 + Int(d[2]); guard d.count > end, end > 3 else { return nil }
        let n = Int(d[end]); guard n > 0, d.count == end + 1 + n * 32 else { return nil }
        handle = Data(d[3..<end]); secrets = (0..<n).map { Data(d[(end + 1 + $0 * 32)..<(end + 33 + $0 * 32)]) }
    }
}
protocol EntryPlace {
    /// nil: there is none.
    func read(_ name: String) throws -> Data?
    func write(_ name: String, _ data: Data) throws
    func delete(_ name: String) throws
}
/// The Mac's normal login keychain. macOS is never allowed to ask the user here: somebody who changed the entry could have them
/// type their Mac password, and Isaac would then trust what was put there (docs/findings/10-logins-on-the-mac.md).
struct LoginKeychain: EntryPlace {
    private static let one = NSLock()
    private func item(_ name: String) -> J { [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: (Bundle.main.bundleIdentifier ?? "isaac") + ".logins", kSecAttrAccount as String: name] }
    private func quietly<T>(_ work: () throws -> T) throws -> T {
        LoginKeychain.one.lock(); defer { LoginKeychain.one.unlock() }
        // A locked one gives the same error as a changed entry, and must not be asked again and again.
        var state: SecKeychainStatus = 0
        guard SecKeychainGetStatus(nil, &state) == errSecSuccess, state & 1 != 0 else { throw Trouble.keychainLocked }
        var before: DarwinBoolean = true; SecKeychainGetUserInteractionAllowed(&before)
        SecKeychainSetUserInteractionAllowed(false); defer { SecKeychainSetUserInteractionAllowed(before.boolValue) }
        return try work()
    }
    func read(_ name: String) throws -> Data? {
        try quietly {
            var found: CFTypeRef?
            let s = SecItemCopyMatching(item(name).merging([kSecReturnData as String: true, kSecReturnRef as String: true]) { $1 } as CFDictionary, &found)
            if s == errSecItemNotFound { return nil }
            guard s == errSecSuccess, let f = found as? J, let data = f[kSecValueData as String] as? Data, let ref = f[kSecValueRef as String], CFGetTypeID(ref as CFTypeRef) == SecKeychainItemGetTypeID(),
                  LoginKeychain.isOnlyOurs(ref as! SecKeychainItem) else { throw Trouble.entryChanged }
            return data
        }
    }
    func write(_ name: String, _ data: Data) throws {
        try quietly {
            var s = SecItemUpdate(item(name) as CFDictionary, [kSecValueData as String: data] as CFDictionary)
            if s == errSecItemNotFound { s = SecItemAdd(item(name).merging([kSecValueData as String: data, kSecAttrLabel as String: "Isaac logins"]) { $1 } as CFDictionary, nil) }
            guard s == errSecSuccess else { throw Trouble.entryChanged }
        }
    }
    func delete(_ name: String) throws {
        try quietly {
            let s = SecItemDelete(item(name) as CFDictionary)
            guard s == errSecSuccess || s == errSecItemNotFound else { throw Trouble.entryChanged }
        }
    }
    /// Another program could leave an entry here that everybody may read, with a secret it knows. So Isaac trusts only one that
    /// a single program may open, and that a program signed like Isaac has made.
    private static func isOnlyOurs(_ e: SecKeychainItem) -> Bool {
        var access: SecAccess?
        guard SecKeychainItemCopyAccess(e, &access) == errSecSuccess, let access, let mine = signer() else { return false }
        func rules(_ tag: CFString) -> [(apps: [Any]?, about: String)] {
            (SecAccessCopyMatchingACLList(access, tag) as? [SecACL] ?? []).map { acl in
                var apps: CFArray?, about: CFString?, ask = SecKeychainPromptSelector()
                guard SecACLCopyContents(acl, &apps, &about, &ask) == errSecSuccess else { return (nil, "") }
                return (apps as? [Any], about as String? ?? "")
            }
        }
        let open = rules(kSecACLAuthorizationDecrypt), made = rules("ACLAuthorizationPartitionID" as CFString)
        return !open.isEmpty && open.allSatisfy { $0.apps.map { $0.count <= 1 } ?? false } && made.count == 1 && VaultRules.makers(made[0].about) == [mine]
    }
    private static func signer() -> String? {
        var me: SecCode?, still: SecStaticCode?, about: CFDictionary?
        guard SecCodeCopySelf([], &me) == errSecSuccess, let me, SecCodeCopyStaticCode(me, [], &still) == errSecSuccess, let still,
              SecCodeCopySigningInformation(still, SecCSFlags(rawValue: kSecCSSigningInformation), &about) == errSecSuccess, let team = (about as? J)?[kSecCodeInfoTeamIdentifier as String] as? String else { return nil }
        return "teamid:" + team
    }
}

/// One saved login, as section 3 of the design has it.
struct Login: Codable, Equatable {
    var id = "", label = "", username = "", password = "", sites: [String] = [], protected = false, savedAt = 0
}
struct Logins: Codable, Equatable {
    struct Settings: Codable, Equatable { var approve = "click_or_name", minutes = 10 }
    var settings = Settings(), logins: [Login] = []
}

/// The parts that decide without a chip, a keychain or a window, so that they can be checked alone.
enum VaultRules {
    /// Who may have made an entry, from the words macOS keeps about it: a property list written as hex.
    static func makers(_ hex: String) -> [String]? {
        let c = Array(hex.utf8); guard !c.isEmpty, c.count % 2 == 0 else { return nil }
        let bytes = stride(from: 0, to: c.count, by: 2).compactMap { UInt8(String(decoding: c[$0..<$0 + 2], as: UTF8.self), radix: 16) }
        return bytes.count == c.count / 2 ? ((try? PropertyListSerialization.propertyList(from: Data(bytes), format: nil)) as? J)?["Partitions"] as? [String] : nil
    }
    /// "amazon.in", "https://www.amazon.in/ap/signin?x" or "münchen.de" -> the form in which sites are saved. nil: no such address.
    static func site(_ typed: String) -> String? {
        let t = typed.trimmingCharacters(in: .whitespacesAndNewlines); guard !t.isEmpty else { return nil }
        let whole = t.contains("://") ? t : "https://" + t
        // Only the letters of the host may change, into their xn-- form. Whatever else Foundation would mend is refused by logins_site.
        let plain = whole.utf8.allSatisfy { $0 < 128 } ? whole : URLComponents(string: whole).flatMap { u in u.encodedHost.map { "\(u.scheme ?? "")://\($0)" + (u.port.map { ":\($0)" } ?? "") } }
        guard let plain else { return nil }
        var out = [CChar](repeating: 0, count: Int(LOGINS_SITE_MAX)); let n = plain.utf8.count
        guard logins_site(plain, n, &out) == LOGINS_OK else { return nil }
        let site = String(cString: out)
        return site.contains(".") ? site : nil          // "Amazon" alone is a name, not an address
    }
    /// Exactly this address. Only a “www.” in front makes no difference: nobody but the owner of the one can give out the other.
    static func fits(_ l: Login, _ site: String) -> Bool {
        func bare(_ s: String) -> String { s.hasPrefix("https://www.") ? "https://" + s.dropFirst(12) : s }
        return l.sites.contains { bare($0) == bare(site) }
    }
    /// "https://admin.tealeaf.in" -> "Tealeaf, admin": a name to begin with, which isn't the address itself.
    static func name(_ site: String) -> String {
        guard let host = URL(string: site)?.host(), !host.contains("xn--"), host.contains(where: \.isLetter) else { return "" }
        var parts = host.split(separator: ".").map(String.init); if parts.first == "www" { parts.removeFirst() }
        guard parts.count > 1 else { return "" }
        parts.removeLast()
        if parts.count > 1, ["co", "com", "org", "net", "gov", "ac", "edu"].contains(parts.last!) { parts.removeLast() }
        let main = parts.removeLast()
        return ([main.prefix(1).uppercased() + main.dropFirst()] + parts.reversed()).joined(separator: ", ")
    }
    static func sites(_ typed: String) -> [String]? {
        let all = typed.split(whereSeparator: { $0.isWhitespace || $0 == "," }).map { site(String($0)) }
        guard !all.isEmpty, !all.contains(nil) else { return nil }
        return all.compactMap { $0 }.reduce(into: []) { if !$0.contains($1) { $0.append($1) } }
    }
    /// What is wrong with a login as it was typed, or nil. The name goes to the AI, so nothing else may stand in it.
    static func problem(_ l: Login) -> String? {
        if l.label.trimmingCharacters(in: .whitespaces).isEmpty { return "Give it a name, such as “Amazon, work”." }
        if l.label.count > 60 { return "The name is too long." }
        if l.sites.isEmpty { return "Type the address of the sign-in page, such as www.amazon.in." }
        if l.username.isEmpty { return "Type the username or email." }
        if l.password.isEmpty { return "Type the password." }
        if (l.username + l.password).utf8.count > 2000 { return "This is too long." }
        if (l.username + l.password).unicodeScalars.contains(where: { $0.value < 32 || $0.value == 127 }) { return "The username or password has a line break or another hidden letter in it." }
        let hosts = l.sites.compactMap { URL(string: $0)?.host() }.map { $0.hasPrefix("www.") ? String($0.dropFirst(4)) : $0 }
        let inside = ([l.username, l.password].filter { $0.count >= 3 } + hosts).contains { l.label.range(of: $0, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
        return inside ? "The AI sees the name, so it can’t contain the username, the password or the address." : nil
    }
    private static let common = ["password", "passwort", "qwerty", "qwertz", "iloveyou", "letmein", "welcome", "administrator", "football", "baseball", "sunshine", "princess", "superman", "trustno1", "whatever", "123456789", "987654321", "abcdefgh", "asdfghjkl", "1q2w3e4r", "zxcvbnm", "isaac", "changeme"]
    /// Known limit: instead of a list of 1,000 common passwords, the usual ones with digits or signs around them, and simple repeats.
    static func masterProblem(_ s: String) -> String? {
        let t = s.lowercased()
        if s.count < 12 { return "Use at least 12 characters. Several words are easiest to remember." }
        if s.utf8.count > Int(LOGINS_PASSWORD_MAX) { return "This is too long." }
        if Set(t).count < 5 { return "This has too few different characters." }
        let rest = common.reduce(t) { $0.replacingOccurrences(of: $1, with: "") }
        if rest != t, rest.filter(\.isLetter).count < 6 { return "This one is easy to guess. Take several words that don’t belong together." }
        return nil
    }
}

final class Vault {
    enum Answer: Equatable { case open, declined, tooMany, failed, cannot(Trouble) }
    static let settle = NSLock()
    private static var known: Vault?
    /// The one store of this program. Its folder never changes while it runs.
    static func at(_ folder: String) throws -> Vault {
        settle.lock(); defer { settle.unlock() }
        guard folder.hasPrefix("/"), !folder.hasSuffix("/") else { throw Fault.bad("'folder' must be a full path") }
        if let k = known { guard k.folder == folder else { throw Fault.refused("another folder") }; return k }
        let v = Vault(folder: folder, chip: SecurityChip(), entries: LoginKeychain(), askMaster: MasterWindow.ask); known = v
        v.onLock = { VaultWindow.closeAtLock(); SignIn.shared.forget() }
        DispatchQueue.main.async(execute: Lock.watch)
        return v
    }
    static func of(_ call: Call) throws -> Vault { try at(call.p.need(try call.p.string("folder"), "folder")) }
    static var current: Vault? { settle.lock(); defer { settle.unlock() }; return known }

    let folder: String
    private let chip: Chip, entries: EntryPlace, askMaster: (_ why: String, _ wrong: Bool, _ end: Double) -> Secret?
    private let memory = NSLock(), changes = NSRecursiveLock()          // the second one: one change of the file at a time
    private var key: Secret?, used = 0.0, minutes = 10, count = 0, timer: DispatchSourceTimer?
    private var wrong = 0, notBefore = 0.0
    var onLock: () -> Void = {}
    init(folder: String, chip: Chip, entries: EntryPlace, askMaster: @escaping (String, Bool, Double) -> Secret?) { self.folder = folder; self.chip = chip; self.entries = entries; self.askMaster = askMaster }

    // MARK: open or locked

    var isOpen: Bool { memory.lock(); defer { memory.unlock() }; return key != nil }
    /// Goes up with every lock, so that what is under way can see that it is over.
    var locks: Int { memory.lock(); defer { memory.unlock() }; return count }
    func lock() {
        memory.lock(); key = nil; count += 1; timer?.cancel(); timer = nil; memory.unlock()
        onLock()
    }
    private func keep(_ k: Secret, since: Int) -> Bool {
        memory.lock(); defer { memory.unlock() }
        guard count == since else { return false }             // the screen was locked meanwhile
        key = k; used = ticks(); timer?.cancel()
        let t = DispatchSource.makeTimerSource(queue: Lanes.free); t.schedule(deadline: .now() + 5, repeating: 5)
        t.setEventHandler { [weak self] in self?.lockIfUnused() }; t.resume(); timer = t
        return true
    }
    func lockIfUnused(now: Double = ticks()) {
        memory.lock(); let over = key != nil && now - used >= Double(minutes) * 60; memory.unlock()
        if over { lock() }
    }
    /// A copy, so that a lock never waits for slow work with it.
    private func theKey() throws -> Secret {
        let copy = Secret(count: 32)
        memory.lock(); defer { memory.unlock() }
        guard let key else { throw Fault("locked", "locked") }
        used = ticks(); copy.bytes.update(from: key.bytes, count: 32)
        return copy
    }
    private func withKey<T>(_ work: (UnsafeMutablePointer<UInt8>) throws -> T) throws -> T {
        let k = try theKey()
        return try withExtendedLifetime(k) { try work(k.bytes) }          // or Swift wipes it before C has read it
    }

    // MARK: looking

    /// The entry of the chip slot in this file, or why it can't be trusted.
    private func entry(_ info: logins_info) throws -> Entry {
        let open = VaultC.bytes(info.chip_public)
        guard let raw = try entries.read(Vault.name(open)), let e = Entry(raw) else { throw Trouble.entryChanged }
        guard try chip.open(e.handle) == open else { throw Trouble.entryChanged }
        return e
    }
    /// The entry is named after the chip's key. So a new store never needs the name of one that somebody else has taken over.
    static func name(_ open: Data) -> String { SHA256.hash(data: open).prefix(16).map { String(format: "%02x", $0) }.joined() }
    func info() throws -> logins_info? {
        var i = logins_info()
        switch logins_look(folder, &i) {
        case LOGINS_OK: return i
        case LOGINS_NO_FILE: return nil
        case LOGINS_REFUSED: throw Trouble.fileRefused
        case let r: throw VaultC.fault(r)
        }
    }
    struct State { var exists = false, ways: [String] = [], trouble: Trouble? }
    /// Only looks, and never makes macOS ask for anything.
    func state() throws -> State {
        do {
            guard let i = try info() else { return State() }
            var s = State(exists: true, ways: (i.has_chip ? ["chip"] : []) + (i.has_password ? ["password"] : []))
            if i.has_chip, !isOpen { do { _ = try entry(i) } catch let t as Trouble { s.trouble = t } }
            return s
        } catch let t as Trouble { return State(exists: true, trouble: t) }
    }

    // MARK: opening

    /// Asks for the finger, or for the master password where there is no other way. `why` ends the sentence "Isaac is trying to …".
    func unlock(_ why: String, until end: Double) -> Answer { get(why, until: end, keeping: true) }
    /// The same, for one use: a protected login, or a password that is shown. The store must be open already.
    func prove(_ why: String, until end: Double) -> Answer { get(why, until: end, keeping: false) }

    private func get(_ why: String, until end: Double, keeping: Bool) -> Answer {
        let since = locks
        do {
            guard let i = try info() else { return .cannot(.fileRefused) }
            var trouble: Trouble?
            if i.has_chip {
                do {
                    let e = try entry(i), shared = try chip.agree(e.handle, with: VaultC.bytes(i.once_public), why: why, until: end), k = Secret(count: 32)
                    for s in e.secrets {
                        let slot = Vault.slotKey(shared, s)
                        switch withExtendedLifetime((slot, k), { logins_open_chip(folder, slot.bytes, k.bytes) }) {
                        case LOGINS_OK: return done(k, since, keeping)
                        case LOGINS_WRONG_KEY: continue
                        case LOGINS_REFUSED: return .cannot(.fileRefused)
                        default: return .failed
                        }
                    }
                    trouble = .fileRefused
                } catch let t as Trouble { trouble = t }
                if trouble == .keychainLocked || !i.has_password { return .cannot(trouble ?? .chipGone) }
            }
            return byMaster(why, until: end, since, keeping)
        } catch let t as Trouble { return .cannot(t) } catch is Fault { return .failed } catch { return .declined }
    }
    private func done(_ k: Secret, _ since: Int, _ keeping: Bool) -> Answer {
        if !keeping { return locks == since ? .open : .declined }
        guard keep(k, since: since) else { return .declined }
        if let s = try? read().settings { memory.lock(); minutes = s.minutes; memory.unlock() }
        return .open
    }
    private func byMaster(_ why: String, until end: Double, _ since: Int, _ keeping: Bool) -> Answer {
        var again = false
        while ticks() < end {
            memory.lock(); let wait = notBefore > ticks(); memory.unlock()
            if wait { return .tooMany }
            guard let typed = askMaster(why, again, end) else { return .declined }
            let k = Secret(count: 32)
            switch tryMaster(typed, k) {
            case LOGINS_OK: return done(k, since, keeping)
            case LOGINS_WRONG_KEY: again = true
            case LOGINS_BUSY: return .tooMany
            case LOGINS_REFUSED: return .cannot(.fileRefused)
            default: return .failed
            }
        }
        return .declined
    }
    /// After five wrong ones in a row, none for 30 seconds.
    func tryMaster(_ typed: Secret, _ k: Secret) -> logins_result {
        memory.lock(); let wait = notBefore > ticks(); memory.unlock()
        if wait { return LOGINS_BUSY }
        let r = typed.size > Int(LOGINS_PASSWORD_MAX) ? LOGINS_WRONG_KEY : logins_open_password(folder, typed.bytes, typed.size, k.bytes)
        memory.lock(); defer { memory.unlock() }
        if r == LOGINS_WRONG_KEY { wrong += 1; if wrong >= 5 { wrong = 0; notBefore = ticks() + 30 } } else if r == LOGINS_OK { wrong = 0 }
        return r
    }
    /// Section 3: HKDF over the shared secret, with the store secret as its salt.
    static func slotKey(_ shared: SharedSecret, _ secret: Data) -> Secret {
        let k = Secret(count: 32)
        shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: secret, sharedInfo: Data("ISAACPW1 chip".utf8), outputByteCount: 32).withUnsafeBytes { k.p.copyMemory(from: $0) }
        return k
    }

    // MARK: the logins

    private func readBoth() throws -> (Logins, logins_body) {
        var b = logins_body()
        let r = try withKey { logins_read(folder, $0, &b) }
        guard r == LOGINS_OK, let at = b.bytes else { logins_forget(&b); if r == LOGINS_REFUSED { lock(); throw Trouble.fileRefused }; throw VaultC.fault(r) }
        guard let all = try? JSONDecoder().decode(Logins.self, from: Data(bytesNoCopy: at, count: b.size, deallocator: .none)) else { logins_forget(&b); throw Fault.failed("the logins could not be read") }
        return (all, b)
    }
    func read() throws -> Logins { var (all, b) = try readBoth(); logins_forget(&b); return all }

    /// A slot that only the chip opens, locked with a new secret. Takes no finger.
    private static func slot(_ open: Data, _ secret: Data) throws -> logins_chip {
        let once = P256.KeyAgreement.PrivateKey(), k = slotKey(try once.sharedSecretFromKeyAgreement(with: .init(x963Representation: open)), secret)
        var c = logins_chip()
        VaultC.fill(&c.chip_public, open); VaultC.fill(&c.once_public, once.publicKey.x963Representation); VaultC.fill(&c.key, Data(bytes: k.bytes, count: 32))
        return c
    }
    private static func secret() throws -> Data {
        var b = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, 32, &b) == errSecSuccess else { throw Fault.failed("no random bytes") }
        return Data(b)
    }
    /// The new secret is in the keychain before the file needs it, and the old ones go only when the file surely has the new one.
    private func withFreshSlot(_ handle: Data, _ open: Data, _ old: [Data], _ work: (UnsafePointer<logins_chip>) throws -> logins_result) throws -> logins_result {
        guard old.count < 200 else { throw Fault.failed("too many changes failed") }
        let s = try Vault.secret(), name = Vault.name(open)
        try entries.write(name, Entry(handle: handle, secrets: [s] + old).data)
        var c = try Vault.slot(open, s); defer { crypto_wipe(&c, MemoryLayout<logins_chip>.size) }
        let r = try work(&c)
        if r == LOGINS_OK { try? entries.write(name, Entry(handle: handle, secrets: [s]).data) }
        guard [LOGINS_OK, LOGINS_UNSURE].contains(r) else { throw VaultC.fault(r) }
        return r
    }
    /// Reads, changes and writes. Another copy of Isaac may have written meanwhile, then it does so again.
    func change(_ work: (inout Logins) throws -> Void) throws {
        changes.lock(); defer { changes.unlock() }
        for n in 0... {
            var (all, body) = try readBoth(); defer { logins_forget(&body) }
            try work(&all)
            let e = JSONEncoder(); e.outputFormatting = .withoutEscapingSlashes
            var json = try e.encode(all); defer { json.withUnsafeMutableBytes { crypto_wipe($0.baseAddress, $0.count) } }
            guard let i = try info() else { throw Trouble.fileRefused }
            func write(_ slot: UnsafePointer<logins_chip>?) throws -> logins_result {
                try json.withUnsafeBytes { j in try withUnsafeBytes(of: &body.version) { v in
                    try withKey { logins_write(folder, $0, v.baseAddress!.assumingMemoryBound(to: UInt8.self), j.baseAddress!.assumingMemoryBound(to: UInt8.self), j.count, slot) }
                } }
            }
            do {
                if i.has_chip { let old = try entry(i); _ = try withFreshSlot(old.handle, VaultC.bytes(i.chip_public), old.secrets) { try write($0) } }
                else { let r = try write(nil); guard [LOGINS_OK, LOGINS_UNSURE].contains(r) else { throw VaultC.fault(r) } }
            } catch let f as Fault where f.code == "changed" && n < 3 { continue }
            memory.lock(); minutes = all.settings.minutes; memory.unlock()
            return
        }
    }

    // MARK: ways in

    /// Makes an empty store that is open afterwards. Never replaces one.
    func create(chip withChip: Bool, master: Secret?) throws {
        changes.lock(); defer { changes.unlock() }
        guard try info() == nil else { throw Fault("exists", "there is a store already") }
        let since = locks, k = Secret(count: 32), json = try JSONEncoder().encode(Logins())
        func make(_ slot: UnsafePointer<logins_chip>?) -> logins_result {
            json.withUnsafeBytes { j in var w = logins_ways(password: master.map { UnsafePointer($0.bytes) }, password_size: master?.size ?? 0, chip: slot); return logins_create(folder, &w, j.baseAddress!.assumingMemoryBound(to: UInt8.self), j.count, k.bytes) }
        }
        try withNewChip(withChip, make)
        _ = keep(k, since: since)
    }
    /// The entry goes again if the store was not made after all.
    @discardableResult private func withNewChip(_ wanted: Bool, _ work: (UnsafePointer<logins_chip>?) throws -> logins_result) throws -> logins_result {
        guard wanted else { let r = try work(nil); guard [LOGINS_OK, LOGINS_UNSURE].contains(r) else { throw VaultC.fault(r) }; return r }
        let new = try chip.make()
        do { return try withFreshSlot(new.handle, new.open, [], work) } catch { try? entries.delete(Vault.name(new.open)); throw error }
    }
    /// A new master password and a new key in the chip, with a new file key, so that old copies of the file open nothing new.
    /// nil: without a master password.
    func replace(master: Secret?) throws {
        changes.lock(); defer { changes.unlock() }
        guard let i = try info() else { throw Trouble.fileRefused }
        let since = locks, k = try theKey()            // it becomes the new one
        let r = try withNewChip(true) { slot in
            var w = logins_ways(password: master.map { UnsafePointer($0.bytes) }, password_size: master?.size ?? 0, chip: slot)
            return logins_replace_ways(folder, k.bytes, &w)
        }
        _ = keep(k, since: since)
        // Not sure means that a power cut can bring the old file back, and it needs its old key.
        if r == LOGINS_OK, i.has_chip { try? entries.delete(Vault.name(VaultC.bytes(i.chip_public))) }
    }
    /// The key of the chip is gone or was changed: the present master password opens the store and gets a new one beside it.
    func renew(_ master: Secret) throws {
        let since = locks, k = Secret(count: 32)
        switch tryMaster(master, k) {
        case LOGINS_OK: guard keep(k, since: since) else { throw Fault("locked", "locked") }
        case LOGINS_BUSY: throw Fault("too_many", "")
        case LOGINS_WRONG_KEY: throw Fault("said", "This password doesn’t open your logins, or the file is damaged.")
        case LOGINS_REFUSED: throw Trouble.fileRefused
        case let r: throw VaultC.fault(r)
        }
        try replace(master: master)
    }
    /// First the keychain entry: copies of the file that only the chip opens are worthless after that.
    func deleteAll() throws {
        changes.lock(); defer { changes.unlock() }
        if let i = try? info(), i.has_chip { do { try entries.delete(Vault.name(VaultC.bytes(i.chip_public))) } catch Trouble.entryChanged {} }     // somebody else's by now
        lock()
        let r = logins_delete(folder); guard [LOGINS_OK, LOGINS_NO_FILE].contains(r) else { throw VaultC.fault(r) }
    }
}

/// Between Swift and store.c.
enum VaultC {
    static func bytes<T>(_ v: T) -> Data { withUnsafeBytes(of: v) { Data($0) } }
    static func fill<T>(_ to: inout T, _ from: Data) { precondition(from.count == MemoryLayout<T>.size); withUnsafeMutableBytes(of: &to) { $0.copyBytes(from: from) } }
    static func fault(_ r: logins_result) -> Fault {
        switch r {
        case LOGINS_CHANGED: return Fault("changed", "somebody else has written")
        case LOGINS_BUSY: return Fault("busy", "another copy of Isaac is writing")
        case LOGINS_FULL: return Fault("full", "there is no room for more logins")
        case LOGINS_EXISTS: return Fault("exists", "there is one already")
        default: return Fault.failed("the logins could not be read or written")
        }
    }
}
