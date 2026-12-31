// Checks of the store with the logins, with a pretend keychain and a pretend chip: no finger, no real keychain, made-up logins only.
// With a folder of finished stores as an argument, they are opened too.
import CryptoKit
import Foundation

final class PretendPlace: EntryPlace {
    var kept: [String: Data] = [:], writes = 0, failsAt = 0, locked = false
    func read(_ n: String) throws -> Data? { if locked { throw Trouble.keychainLocked }; return kept[n] }
    func write(_ n: String, _ d: Data) throws { writes += 1; if locked || writes == failsAt { throw Trouble.keychainLocked }; kept[n] = d }
    func delete(_ n: String) throws { kept[n] = nil }
    var entry: Entry? { kept.count == 1 ? Entry(kept.first!.value) : nil }
}
final class PretendChip: Chip {
    var says = true, asked: [String] = [], gone = false, meanwhile: () -> Void = {}
    func make() throws -> (handle: Data, open: Data) { let k = P256.KeyAgreement.PrivateKey(); return (k.rawRepresentation, k.publicKey.x963Representation) }
    func open(_ h: Data) throws -> Data { guard !gone, let k = try? P256.KeyAgreement.PrivateKey(rawRepresentation: h) else { throw Trouble.chipGone }; return k.publicKey.x963Representation }
    func agree(_ h: Data, with once: Data, why: String, until end: Double) throws -> SharedSecret {
        asked.append(why); meanwhile(); if !says { throw Declined() }
        return try P256.KeyAgreement.PrivateKey(rawRepresentation: h).sharedSecretFromKeyAgreement(with: .init(x963Representation: once))
    }
}

func checkVault() {
    let base = NSTemporaryDirectory() + "isaac-vault-" + UUID().uuidString
    try! FileManager.default.createDirectory(atPath: base, withIntermediateDirectories: true); defer { try? FileManager.default.removeItem(atPath: base) }
    let place = PretendPlace(), chip = PretendChip(), later = { ticks() + 5 }
    var typed: [String] = [], questions = 0
    func vault(_ name: String) -> Vault { Vault(folder: base + "/" + name, chip: chip, entries: place) { _, _, _ in questions += 1; return typed.isEmpty ? nil : Secret(typed.removeFirst()) } }
    let master = "made up horse battery staple"
    let shop = Login(id: String(repeating: "a1", count: 16), label: "Shop, home", username: "mia@example.com", password: "made-up p@ss \"\\/ ü", sites: ["https://shop.example.com"], protected: false, savedAt: 1)

    // A new store
    let v = vault("a")
    check("no store yet", try !v.state().exists)
    check("a new store", code { try v.create(chip: true, master: Secret(master)) } == "ok" && v.isOpen)
    check("it never replaces one", code { try v.create(chip: true, master: nil) } == "exists" && place.kept.count == 1)
    check("both ways in", try v.state().ways == ["chip", "password"] && v.state().trouble == nil)
    let first = place.entry
    check("a login is written", code { try v.change { $0.logins.append(shop) } } == "ok")
    check("and read", try v.read().logins == [shop])
    check("with a new secret, and only that", place.entry?.secrets.count == 1 && place.entry?.secrets != first?.secrets && place.entry?.handle == first?.handle)
    check("nothing readable in the file", { let d = try! Data(contentsOf: URL(fileURLWithPath: base + "/a/logins.isaac")); return ["Shop", "mia", "made-up", "example"].allSatisfy { d.range(of: Data($0.utf8)) == nil } }())

    // Locked and open
    let before = v.locks
    v.lock()
    check("locked", !v.isOpen && v.locks == before + 1 && code { try v.read() } == "locked" && code { try v.change { _ in } } == "locked")
    chip.says = false
    check("no finger, not open", v.unlock("sign in", until: later()) == .declined && !v.isOpen && questions == 0)
    chip.says = true; chip.asked = []
    check("the finger opens it", v.unlock("sign in to shop.example.com", until: later()) == .open && (try! v.read().logins) == [shop] && chip.asked == ["sign in to shop.example.com"])
    check("a proof asks again", v.prove("use it", until: later()) == .open && chip.asked.count == 2)
    v.lock(); check("and never opens it", v.prove("use it", until: later()) == .open && !v.isOpen)
    chip.meanwhile = { v.lock() }
    check("the screen was locked meanwhile", v.unlock("sign in", until: later()) == .declined && !v.isOpen)
    chip.meanwhile = {}
    _ = v.unlock("sign in", until: later())
    v.lockIfUnused(now: ticks() + 9 * 60); check("9 minutes: still open", v.isOpen)
    v.lockIfUnused(now: ticks() + 11 * 60); check("11 minutes: locked", !v.isOpen)

    // What can go wrong with the keychain
    _ = v.unlock("sign in", until: later())
    place.writes = 0; place.failsAt = 2          // the new secret is in, the file is written, and tidying up fails
    check("the old secret couldn't go", code { try v.change { $0.settings.minutes = 5 } } == "ok" && place.entry?.secrets.count == 2)
    place.failsAt = 0; v.lock()
    check("it still opens", v.unlock("sign in", until: later()) == .open && (try! v.read().settings.minutes) == 5)
    place.writes = 0; place.failsAt = 1
    check("no secret, no change", code { try v.change { $0.logins = [] } } == "other" && (try! v.read().logins.count) == 1)
    place.failsAt = 0; v.lock(); place.locked = true; chip.asked = []
    check("a locked keychain asks nobody", v.unlock("sign in", until: later()) == .cannot(.keychainLocked) && chip.asked.isEmpty && questions == 0 && (try! v.state().trouble) == .keychainLocked)
    place.locked = false
    let good = place.kept, name = good.keys.first!, planted = P256.KeyAgreement.PrivateKey()
    place.kept[name] = Entry(handle: planted.rawRepresentation, secrets: place.entry!.secrets).data
    check("an entry with another key is no entry", (try! v.state().trouble) == .entryChanged)
    check("then the master password opens it", { typed = [master]; return v.unlock("sign in", until: later()) == .open && chip.asked.isEmpty && questions == 1 }())
    v.lock(); place.kept = good; chip.gone = true
    check("the chip's key is gone", (try! v.state().trouble) == .chipGone)
    chip.gone = false; place.kept = [:]
    check("a wrong master password makes no new key", code { try v.renew(Secret("something else entirely")) } == "said" && place.kept.isEmpty)
    check("the right one does", code { try v.renew(Secret(master)) } == "ok" && place.kept.count == 1 && (try! v.state().trouble) == nil && (try! v.read().logins) == [shop])
    v.lock(); questions = 0
    check("and the finger opens it again", v.unlock("sign in", until: later()) == .open && questions == 0)

    // The master password
    check("a new master password", code { try v.replace(master: Secret("another made up sentence")) } == "ok" && place.kept.count == 1 && (try! v.read().logins) == [shop])
    let begun = v.locks, done = DispatchSemaphore(value: 0)
    DispatchQueue.global().async { try? v.replace(master: Secret("another made up sentence")); done.signal() }
    pause(60); let t = ticks(); v.lock()
    check("a lock never waits for a new master password", ticks() - t < 0.05 && !v.isOpen && v.locks == begun + 1)
    done.wait(); check("which doesn't open it again", !v.isOpen && v.unlock("sign in", until: later()) == .open && (try! v.read().logins) == [shop])
    check("a far too long one is just wrong", v.tryMaster(Secret(String(repeating: "x", count: 1100)), Secret(count: 32)) == LOGINS_WRONG_KEY)
    check("the right one is right", v.tryMaster(Secret("another made up sentence"), Secret(count: 32)) == LOGINS_OK)
    v.lock(); let there = place.kept; place.kept = [:]
    typed = Array(repeating: master, count: 9)
    check("five wrong ones, then a wait", v.unlock("sign in", until: later() + 20) == .tooMany && questions == 5 && v.unlock("sign in", until: later()) == .tooMany && questions == 5)
    check("nor in the window for a new key", code { try v.renew(Secret("another made up sentence")) } == "too_many")
    place.kept = there

    // The end
    _ = v.unlock("sign in", until: later())
    check("all is deleted", code { try v.deleteAll() } == "ok" && place.kept.isEmpty && !v.isOpen && (try! !v.state().exists))
    let w = vault("b"); chip.gone = false
    check("only the finger", code { try w.create(chip: true, master: nil) } == "ok" && (try! w.state().ways) == ["chip"])
    w.lock(); place.kept = [:]; questions = 0
    check("without a master password it stays closed", w.unlock("sign in", until: later()) == .cannot(.entryChanged) && questions == 0)
    try? Data("nonsense".utf8).write(to: URL(fileURLWithPath: base + "/b/logins.isaac"))
    check("a file that Isaac didn't write", (try! w.state().trouble) == .fileRefused && w.unlock("sign in", until: later()) == .cannot(.fileRefused))
    // Makes a key in this Mac's chip, and asks nobody: only using it would. Nothing is stored.
    if SecureEnclave.isAvailable { check("the real chip", try { let k = try SecurityChip().make(); return try SecurityChip().open(k.handle) == k.open }()) }

    // Entries, sites and words
    check("an entry and back", Entry(first!.data) == first)
    check("a cut one is none", (0..<first!.data.count).allSatisfy { Entry(first!.data.prefix($0)) == nil } && Entry(first!.data + Data([0])) == nil)
    let list = try! PropertyListSerialization.data(fromPropertyList: ["Partitions": ["teamid:ABC"]], format: .xml, options: 0).map { String(format: "%02x", $0) }.joined()
    check("who made it", VaultRules.makers(list) == ["teamid:ABC"] && VaultRules.makers("") == nil && VaultRules.makers("zz") == nil && VaultRules.makers("Isaac logins") == nil)
    for (typed, site) in [("amazon.in", "https://amazon.in"), (" https://www.amazon.in/ap/signin?x=1 ", "https://www.amazon.in"), ("münchen.de", "https://xn--mnchen-3ya.de"), ("example.com:8443/login", "https://example.com:8443"), ("http://amazon.in", nil), ("Amazon", nil), ("ftp://a.com", nil), ("amazon.in@evil.example.com", nil), ("", nil)] as [(String, String?)] {
        check("the site of \(typed)", VaultRules.site(typed) == site)
    }
    check("several sites", VaultRules.sites("amazon.in, www.amazon.in amazon.in") == ["https://amazon.in", "https://www.amazon.in"] && VaultRules.sites("amazon.in, nonsense") == nil)
    let known = Login(sites: ["https://www.amazon.in"])
    check("the same site", VaultRules.fits(known, "https://www.amazon.in") && VaultRules.fits(known, "https://amazon.in") && VaultRules.fits(Login(sites: ["https://amazon.in"]), "https://www.amazon.in"))
    check("another site", !["https://amazon.in:8443", "https://pay.amazon.in", "https://www.www.amazon.in", "https://wwwamazon.in", "https://amazon.in.evil.example"].contains { VaultRules.fits(known, $0) })
    for (site, name) in [("https://tealeaf.in", "Tealeaf"), ("https://admin.tealeaf.in", "Tealeaf, admin"), ("https://www.bbc.co.uk", "Bbc"), ("https://co.uk", "Co"), ("https://10.0.0.1", ""), ("https://xn--mnchen-3ya.de", "")] {
        check("a name for \(site)", VaultRules.name(site) == name && (name.isEmpty || !problem { $0.sites = [site]; $0.label = name }))
    }
    check("the page of an extension", Reader.isAddOn("chrome-extension://abc/list.html") && Reader.isAddOn("safari-web-extension://x/y") && !Reader.isAddOn("https://chrome-extension.example/") && !Reader.isAddOn(nil))
    func problem(_ change: (inout Login) -> Void) -> Bool { var l = shop; change(&l); return VaultRules.problem(l) != nil }
    check("a good login", !problem { _ in } && !problem { $0.label = "Miami" ; $0.username = "mi" })
    check("no secret in the name", problem { $0.label = "Shop mia@example.com" } && problem { $0.label = "x " + $0.password } && problem { $0.label = "SHOP.example.com" } && problem { $0.sites = ["https://www.amazon.in"]; $0.label = "amazon.in work" })
    check("nothing is missing", problem { $0.label = " " } && problem { $0.sites = [] } && problem { $0.username = "" } && problem { $0.password = "" } && problem { $0.password = "a\nb" })
    check("weak master passwords", ["short", "aaaaaaaaaaaaaaaa", "password1234!", "123456789012", "abababababab"].allSatisfy { VaultRules.masterProblem($0) != nil })
    check("good ones", [master, "Straße पासवर्ड made up", "kT9$wq!mZ2pL"].allSatisfy { VaultRules.masterProblem($0) == nil })

    // Stores that somebody else's program has written
    guard CommandLine.arguments.count > 1 else { return }
    for (name, word) in [("password-only", master), ("200-logins", master), ("empty", master), ("scripts", "Straße पासवर्ड 🗝️ made up")] {
        try! FileManager.default.copyItem(atPath: CommandLine.arguments[1] + "/" + name, toPath: base + "/" + name)
        let s = vault(name), wanted = try! JSONDecoder().decode(Logins.self, from: Data(contentsOf: URL(fileURLWithPath: base + "/\(name)/expected.json")))
        typed = [word]
        check("the store \(name)", { (try! s.state().ways) != ["password"] || (s.unlock("sign in", until: later()) == .open && (try! s.read()) == wanted) }())
    }
}
