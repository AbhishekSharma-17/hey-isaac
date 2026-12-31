// Checks of the parts that need no permission and no screen. Built and run by native/mac/build.sh and native.test.js.
import AppKit
import CoreAudio
import CoreText

var passed = 0, wrong: [String] = []
func check(_ what: String, _ ok: @autoclosure () throws -> Bool) { if (try? ok()) == true { passed += 1 } else { wrong.append(what) } }
func code(_ work: () throws -> Any) -> String { do { _ = try work(); return "ok" } catch { return (error as? Fault)?.code ?? "other" } }

// Inputs
let p = Params(["n": 3, "f": 1.5, "b": true, "s": "x", "null": NSNull(), "r": ["x": 1, "y": 2, "w": 3, "h": 4] as J, "bad": ["x": 1, "y": 2, "w": 0, "h": 4] as J])
check("whole number", try p.int("n") == 3)
check("1.5 is not whole", code { try p.int("f") as Any } == "bad_request")
check("true is not a number", code { try p.number("b") as Any } == "bad_request")
check("1 is not true", code { try p.bool("n") as Any } == "bad_request")
check("null is missing", try p.string("null") == nil)
check("an area", try p.rect("r") == CGRect(x: 1, y: 2, width: 3, height: 4))
check("an empty area", code { try p.rect("bad") as Any } == "bad_request")
check("outside the range", code { try p.int("n", 1, 5...9) } == "bad_request")

// Who calls through hey-isaac
func chain(_ paths: [String]) -> [Callers.Program] { paths.enumerated().map { i, p in Callers.Program(pid: pid_t(paths.count - i), parent: 0, unique: UInt64(100 - i), version: 1, starter: 1, began: 0, path: p) } }
func caller(_ paths: [String]) -> String { let r = Callers.pick(chain(paths), "/I.app/hey-isaac"); return "\(r.0.path) \(r.skipped)" }
check("an app calls directly", caller(["/I.app/hey-isaac", "/A.app/A", "/sbin/launchd"]) == "/A.app/A 1")
check("macOS' own shells don't count", caller(["/I.app/hey-isaac", "/bin/sh", "/bin/zsh", "/A.app/A", "/sbin/launchd"]) == "/A.app/A 3")
check("a shell from elsewhere does", caller(["/I.app/hey-isaac", "/opt/homebrew/bin/bash", "/A.app/A", "/sbin/launchd"]) == "/opt/homebrew/bin/bash 1")
check("only shells: the topmost", caller(["/I.app/hey-isaac", "/bin/sh", "/bin/zsh", "/sbin/launchd"]) == "/bin/zsh 2")
check("a program that only has our name does not count", caller(["/tmp/hey-isaac", "/A.app/A", "/sbin/launchd"]).hasSuffix(" 0"))
check("nor a shell that speaks to the door itself", caller(["/bin/zsh", "/A.app/A", "/sbin/launchd"]).hasSuffix(" 0"))
check("run by macOS itself", caller(["/I.app/hey-isaac", "/sbin/launchd"]) == "/sbin/launchd 1")
for (path, signer, runs) in [("/usr/local/bin/node", nil, true), ("/opt/homebrew/bin/python3.12", "X (T)", true), ("/usr/bin/login", "Apple", true), ("/bin/zsh", "Apple", true), ("/opt/homebrew/bin/bash", nil, true), ("/A.app/Contents/MacOS/A", "X (T)", false), ("/usr/local/bin/nodemon-app", "X (T)", false)] as [(String, String?, Bool)] {
    check("runs any text: \(path)", Callers.isRunner(path, signer) == runs)
}

// The stop switch
let early = Call(id: 1, name: "press", p: p, limitMs: 1000)
check("may act", code { try early.mayAct() } == "ok")
Halt.now()
check("stopped, also if it was only waiting", code { try early.mayAct() } == "stopped")
check("a later call may act again", code { try Call(id: 2, name: "press", p: p, limitMs: 1000).mayAct() } == "ok")
let heard = Halt.turn; Halt.now()
check("a step sent before JavaScript heard of the stop", code { try Call(id: 4, name: "press", p: p, limitMs: 1000, turn: heard).mayAct() } == "stopped")
check("and one sent after it", code { try Call(id: 5, name: "press", p: p, limitMs: 1000, turn: Halt.turn).mayAct() } == "ok")
check("acting needs an app", code { try Reader.named(Params(["app": NSNull()])) } == "bad_request")
check("no time left", code { try Call(id: 3, name: "press", p: p, limitMs: 0).mayAct() } == "timeout")

// Keys
check("cmd+shift+4", try Input.parse("cmd+shift+4") == KeyCombo(modifiers: [.cmd, .shift], key: .character("4")))
check("cmd++", try Input.parse("cmd++") == KeyCombo(modifiers: [.cmd], key: .character("+")))
check("two keys", code { try Input.parse("a+b") } == "bad_request")
check("Esc may be a shortcut", KeyComboParser.hotkeyProblem(try! Input.parse("esc"), osMajorVersion: 27) == nil)
check("a letter may not", KeyComboParser.hotkeyProblem(try! Input.parse("a"), osMajorVersion: 27) != nil)
check("no Cmd stays behind", Input.flags([]) == [])

// Questions of macOS: the window server counts the shadow of macOS 27, Accessibility does not
let shownAt = CGRect(x: 650, y: 122, width: 410, height: 368)
check("a question is found in spite of its shadow", MacQuestion.fits(CGRect(x: 725, y: 197, width: 260, height: 218), shownAt))
check("the question behind it is another one", !MacQuestion.fits(CGRect(x: 754, y: 226, width: 260, height: 218), shownAt))
check("without a shadow too", MacQuestion.fits(shownAt, shownAt))

// Apps that are never touched
func verdict(_ b: String?, _ n: String? = nil, _ t: [String]? = []) -> Bool { FloorRules.verdict(FloorTarget(bundleId: b, processName: n, windowTitles: t)) != nil }
check("Passwords", verdict("com.apple.Passwords"))
check("1Password in any version", verdict("com.1password.something"))
check("the menu bar part of Passwords", verdict("com.apple.Passwords.MenuBarExtra"))
check("others by their name", verdict(nil, "Proton Pass"))
check("the login window", verdict("com.apple.loginwindow"))
check("macOS questions", verdict("com.apple.SecurityAgent"))
check("privacy settings", verdict("com.apple.systempreferences", nil, ["Privacy & Security"]))
check("settings that can't be read", verdict("com.apple.systempreferences", nil, nil))
check("sound settings are fine", !verdict("com.apple.systempreferences", nil, ["Sound"]))
check("TextEdit is fine", !verdict("com.apple.TextEdit", "TextEdit"))
check("ourselves", code { try Guard.check(getpid()) } == "refused")
check("we are not private, pictures of us are left out another way", !Guard.isPrivate(getpid()))

// Names
check("one line", Info.clean("  Save \n as\t… ") == "Save as …")
check("short", Info.clean(String(repeating: "a", count: 200)).count == 96)
check("icon letters", Info.clean("\u{E001}Next") == "Next")
check("menu titles", Act.title("Save As…") == Act.title("save as...") && Act.title("Close") != Act.title("Close All"))
check("a button that is gone after the press may have worked", !Act.nothingHappened(.invalidUIElement) && !Act.nothingHappened(.failure) && !Act.nothingHappened(.cannotComplete) && Act.nothingHappened(.actionUnsupported))
check("the menu item with the same dots goes first", Act.choose("Delete", from: ["Delete…", "Delete"]) == [1] && Act.choose("delete...", from: ["Delete…", "Delete"]) == [0] && Act.choose("Delete", from: ["Delete…"]) == [0])
check("a line break at the end is no difference", Act.same("a\r\nb\n", "a\nb") && !Act.same("a b", "ab") && !Act.same(nil, ""))
check("spaces are a difference", !Act.same(" a", "a"))

// References
let e = AXUIElementCreateApplication(getpid())
let r1 = Things.shared.ref(e, pid: 1, role: "button", name: "Save"), r2 = Things.shared.ref(e, pid: 1, role: "button", name: "Send")
check("the same thing keeps its number, not its print", r1.split(separator: "-")[0] == r2.split(separator: "-")[0] && r1 != r2)
let ra = Things.shared.ref(e, pid: 1, role: "button", name: "Delete", row: (e, "Anna")), rb = Things.shared.ref(e, pid: 1, role: "button", name: "Delete", row: (e, "Ben"))
check("the same button in another row is another one", ra != rb)
check("made-up references", code { try Things.shared.pid("12") } == "bad_request" && code { try Things.shared.pid("e999-0") } == "stale")

// Pictures: black areas and words, on a picture drawn here. Two points per pixel, and an area that does not start at 0.
func draw(_ w: Int, _ h: Int, _ words: [(String, CGFloat, CGFloat)]) -> CGImage {
    let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    c.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: w, height: h))
    for (t, x, y) in words {
        let l = CTLineCreateWithAttributedString(NSAttributedString(string: t, attributes: [.font: NSFont.systemFont(ofSize: 40), .foregroundColor: NSColor.black]))
        c.textPosition = CGPoint(x: x, y: CGFloat(h) - y); CTLineDraw(l, c)      // y is the distance from the top
    }
    return c.makeImage()!
}
func dark(_ i: CGImage, _ x: Int, _ y: Int) -> Bool {
    var px = [UInt8](repeating: 0, count: 4)
    let c = CGContext(data: &px, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    c.draw(i, in: CGRect(x: -x, y: y - i.height + 1, width: i.width, height: i.height))
    return px[0] < 40 && px[1] < 40 && px[2] < 40
}
let area = CGRect(x: 100, y: 200, width: 400, height: 300), white = draw(800, 600, [])
let hidden = try! Picture.paint(white, of: area, black: [CGRect(x: 150, y: 210, width: 50, height: 20)])
check("the box is black", dark(hidden, 150, 40) && dark(hidden, 102, 22) && dark(hidden, 198, 58))
check("the rest is not", !dark(hidden, 150, 90) && !dark(hidden, 80, 40) && !dark(hidden, 150, 560) && !dark(hidden, 220, 40))
let page = draw(800, 600, [("Cancel order", 60, 100), ("Sender", 60, 300), ("Send Send", 500, 500)])
let cancel = (try? Picture.find("cancel ORDER", in: page, of: area)) ?? []
check("words are found once", cancel.count == 1)
check("and in the right place", cancel.first.map { abs($0.frame.minX - 130) < 6 && $0.frame.midY > 236 && $0.frame.midY < 250 } ?? false)
let send = (try? Picture.find("Send", in: page, of: area)) ?? []
check("whole words only, and both", send.count == 2 && send.allSatisfy { $0.frame.midY > 430 })
check("nothing there", (try? Picture.find("Buy", in: page, of: area))?.isEmpty == true)

// The clipboard, on a private one
let b = NSPasteboard(name: .init("isaac.checks.\(getpid())"))
b.clearContents(); let two = NSPasteboardItem(); two.setString("old", forType: .string); two.setString("<b>old</b>", forType: .html); b.writeObjects([two])
check("too much for the clipboard is refused, not shortened", Clipboard.copy(b, most: 5) == nil)
let kept = Clipboard.copy(b)!; b.clearContents(); b.setString("new", forType: .string); Clipboard.restore(b, kept)
check("the old clipboard comes back whole", b.string(forType: .string) == "old" && b.string(forType: .html) == "<b>old</b>")
b.releaseGlobally()

// Apps, files, windows
let apps = [Apps.Installed(name: "Calendar", path: "/A/Calendar.app"), .init(name: "Calculator", path: "/A/Calculator.app"), .init(name: "Notizen", path: "/A/Notes.app"), .init(name: "Notes Pro", path: "/A/Notes Pro.app")]
check("an app by its name", try Apps.match("calendar", apps).path == "/A/Calendar.app")
check("by the start of its name", try Apps.match("calcu", apps).name == "Calculator")
check("two that fit", code { try Apps.match("cal", apps) } == "ambiguous")
check("the whole name wins, also the English one of the file", try Apps.match("Notes.app", apps).name == "Notizen")
check("no such app", code { try Apps.match("xyz", apps) } == "not_found" && code { try Apps.match(" ", apps) } == "bad_request")
check("a search stays a search", try Files.query("a\"b *c", nil) == "kMDItemDisplayName == \"*a\\\"b*\"cd && kMDItemDisplayName == \"*\\*c*\"cd")
check("a kind alone", try Files.query("", "pdf") == "kMDItemContentTypeTree == \"com.adobe.pdf\"")
check("nothing to search", code { try Files.query(" ", nil) } == "bad_request" && code { try Files.query("a", "virus") } == "bad_request")
let folder = FileManager.default.temporaryDirectory.appendingPathComponent("isaac-checks-\(getpid())"); try! FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
func made(_ n: String, _ s: String = "x", run: Bool = false) -> URL { let u = folder.appendingPathComponent(n); try! s.write(to: u, atomically: true, encoding: .utf8); if run { chmod(u.path, 0o755) }; return u }
for n in ["a.afploc", "a.ftploc", "a.vncloc", "a.inetloc", "a.command", "a.terminal", "a.jar", "a.pkg", "a.webloc", "a.fileloc", "a.saver", "A.COMMAND", "a.mobileconfig"] { check("\(n) would start something", Files.starts(made(n), with: nil)) }
check("a program without an ending", Files.starts(URL(fileURLWithPath: "/bin/ls"), with: nil))
check("an app", Files.starts(URL(fileURLWithPath: "/System/Applications/Calculator.app"), with: nil))
let edit = URL(fileURLWithPath: "/System/Applications/TextEdit.app"), terminal = URL(fileURLWithPath: "/System/Applications/Utilities/Terminal.app")
check("a text is fine, but not in Terminal", !Files.starts(made("a.txt"), with: edit) && Files.starts(made("a.txt"), with: terminal))
check("a script in an editor is only text", !Files.starts(made("a.py"), with: edit))
let alias = folder.appendingPathComponent("Holiday plan"), calculator = URL(fileURLWithPath: "/System/Applications/Calculator.app")
try! URL.writeBookmarkData(calculator.bookmarkData(options: .suitableForBookmarkFile), to: alias)
check("what opening does", [folder, made("a.txt"), made("a.command"), alias, URL(fileURLWithPath: "/System/Applications/Calculator.app"), URL(fileURLWithPath: "/not/there")].map(Files.kind) == ["folder", "document", "program", "program", "program", nil])
check("an alias leads to its program", try Files.starts(Files.real(alias), with: nil) && Files.real(made("b.txt")).lastPathComponent == "b.txt")
check("apps from the Applications folders", Apps.isInstalled(calculator) && Apps.isInstalled(URL(fileURLWithPath: "/Applications/Safari.app")))
check("every app in the list can be opened", Apps.installed().allSatisfy { Apps.isInstalled(URL(fileURLWithPath: $0.path)) && Apps.isInstalled(URL(fileURLWithPath: $0.path).resolvingSymlinksInPath()) })
check("and from nowhere else", !Apps.isInstalled(folder.appendingPathComponent("Evil.app")) && !Apps.isInstalled(URL(fileURLWithPath: "/Applications/../tmp/Evil.app")) && !Apps.isInstalled(URL(fileURLWithPath: "/System/Volumes/Data/Users/someone/Evil.app")))
check("Isaac's own files are no programs to start", Programs.isInside("/Applications/Isaac.app/Contents/MacOS/Isaac", "/Applications/Isaac.app") && Programs.isInside("/System/Volumes/Data/Applications/isaac.app/x", "/Applications/Isaac.app"))
/// Is stopped at the second look: the program is there then, but still held.
final class LateCall: Call {
    var looks = 0
    override func mayAct() throws { looks += 1; if looks == 2 { throw Fault.timeout("no time left") } }
}
let ran = FileManager.default.temporaryDirectory.appendingPathComponent("isaac-late-\(getpid())").path
let late = LateCall(id: 9, name: "program.start", p: Params(["program": "/usr/bin/touch", "args": [ran]]), limitMs: 1000)
check("a start that is over before the program is let go fails", code { _ = try Programs.start(late) } == "timeout" && late.looks == 2)
usleep(200_000)
check("and the program never ran", !FileManager.default.fileExists(atPath: ran))
check("and is cleared away", waitpid(-1, nil, WNOHANG) == -1 && errno == ECHILD)
try? FileManager.default.removeItem(atPath: ran)
check("others are", !Programs.isInside("/bin/ls", "/Applications/Isaac.app") && !Programs.isInside("/bin/ls", "/bin"))
try? FileManager.default.removeItem(at: folder)
let area2 = CGRect(x: 0, y: 34, width: 1711, height: 1000), win = CGRect(x: 5, y: 50, width: 400, height: 300)
check("left and right fill the screen", Windows.target("left", area2, win) == CGRect(x: 0, y: 34, width: 855, height: 1000) && Windows.target("right", area2, win) == CGRect(x: 856, y: 34, width: 855, height: 1000))
check("the middle keeps the size", Windows.target("center", area2, win) == CGRect(x: 656, y: 384, width: 400, height: 300))
check("every place is known", Windows.places.allSatisfy { Windows.target($0, area2, win).map { area2.contains($0) } ?? false })

// Sound in the past
var sound = SoundLog()
for n in 0..<50 { sound.add(n >= 20 && n < 30, at: 100 + Double(n) / 10) }
check("quiet before", sound.played(100.2, 101.5) == false)
check("sound in the middle", sound.played(101.5, 102.5) == true && sound.played(102.2, 102.4) == true)
check("not watched before", sound.played(99, 100.5) == nil && sound.played(104.5, 106) == nil)
check("sound counts even if the rest was not watched", sound.played(99, 102.5) == true)
sound.add(false, at: 110)
check("a hole is unknown", sound.played(104.5, 110) == nil)
check("nothing watched at all", SoundLog().played(1, 2) == nil)
func isMuted(_ args: [String], _ env: [String: String] = [:]) -> Bool {
    let p = Process(); p.executableURL = URL(fileURLWithPath: "/bin/sh"); p.arguments = ["-c", "sleep 5; :"] + args; p.environment = env
    try! p.run(); defer { p.terminate() }
    usleep(100_000)
    return Sound.isMuted(p.processIdentifier)
}
check("a browser started without sound is silent", isMuted(["x", "--mute-audio"]))
check("any other program may be heard", !isMuted(["x", "--mute-audio=no"]) && !isMuted(["x"], ["A": "--mute-audio", "--mute-audio": ""]))

// Keys that can be a shortcut on their own
var held = Held()
held.press(58)
check("only Option", held.release(58) == true)
held.press(58); held.other()
check("Option and a letter", held.release(58) == false)
held.press(58); held.press(56)
check("two of them are both not alone", held.release(56) == false && held.release(58) == false)
held.press(55); _ = held.release(55); held.press(55)
check("a new press starts afresh", held.release(55) == true)
held.press(56, secret: true)
check("pressed at a password box, let go after it", held.release(56) == false)
check("let go without a press that we saw", held.release(63) == false)
check("Cmd down and up", Keys.named(55, CGEventFlags(rawValue: 0x100008)).map { $0 == "cmd" && $1 } ?? false && Keys.named(55, []).map { $0 == "cmd" && !$1 } ?? false)
check("left Cmd up while the right one is down", Keys.named(55, CGEventFlags(rawValue: 0x100010)).map { !$1 } ?? false)
check("a letter has no name", Keys.named(0, []) == nil)

// An answer that is missing, and one that the app failed to give
func bad(_ e: AXError) -> CFTypeRef { var e = e; return AXValueCreate(.axError, &e)! }
func kindless(_ ax: String) -> Info { var i = Info(); i.ax = ax; i.kindless = true; return i }
check("a button or group without a kind hides no password, as in Calculator and Finder, but a box or a web page can", !kindless("AXButton").isUnread(web: false) && !kindless("AXGroup").isUnread(web: false) && kindless("AXTextField").isUnread(web: false) && kindless("AXButton").isUnread(web: true))
check("not told is not the same as not there", AX.failed(bad(.cannotComplete)) && AX.failed(bad(.failure)) && !AX.failed(bad(.noValue)) && !AX.failed(bad(.attributeUnsupported)) && !AX.failed(nil) && !AX.failed("x" as CFString))

// Who uses the microphone
check("\"Hey Siri\" and Voice Control only wait", ["com.apple.CoreSpeech", "com.apple.accessibility.heard"].allSatisfy(Sound.waits))
check("a call in FaceTime counts", !Sound.waits("com.apple.avconferenced"))
do {
    // The same way as for the microphone, but with sound going out, which needs no permission. Silence counts as playing.
    let file = NSTemporaryDirectory() + "isaac-checks-\(getpid()).wav"; defer { try? FileManager.default.removeItem(atPath: file) }
    func le(_ n: UInt32, _ bytes: Int) -> Data { withUnsafeBytes(of: n.littleEndian) { Data($0.prefix(bytes)) } }
    var sound = Data("RIFF".utf8); sound += le(36 + 32000, 4); sound += Data("WAVEfmt ".utf8)
    for (n, bytes) in [(16, 4), (1, 2), (1, 2), (16000, 4), (32000, 4), (2, 2), (16, 2)] { sound += le(UInt32(n), bytes) }
    sound += Data("data".utf8); sound += le(32000, 4); sound += Data(count: 32000)
    try? sound.write(to: URL(fileURLWithPath: file))
    let player = Process(); player.executableURL = URL(fileURLWithPath: "/usr/bin/afplay"); player.arguments = [file]
    let box = NSLock(); var told: [[pid_t]] = []
    let f = Follower(kAudioProcessPropertyIsRunningOutput, DispatchQueue(label: "checks")) { now in box.lock(); told.append(now.map(\.pid)); box.unlock() }
    let before = f.start()
    try? player.run(); player.waitUntilExit(); pause(400)
    box.lock(); let all = told; box.unlock()
    check("told when a program begins and when it ends", all.contains { $0.count > before.count } && all.last?.count == before.count)
}

// People, with made-up data and without asking macOS for anything
import Contacts
import EventKit
let person = CNMutableContact(); person.givenName = "Priya"; person.familyName = "Muster"; person.phoneNumbers = [CNLabeledValue(label: CNLabelPhoneNumberMobile, value: CNPhoneNumber(stringValue: "+00 000 0000"))]
let pj = People.json(person)
check("a person", pj["name"] as? String == "Priya Muster" && ((pj["phones"] as? [J])?.first?["number"] as? String) == "+00 000 0000" && pj["organisation"] == nil)
let firm = CNMutableContact(); firm.organizationName = "Muster AG"
check("a company without a person", People.json(firm)["name"] as? String == "Muster AG")
let store = EKEventStore(), ev = EKEvent(eventStore: store), start = 1_800_000_000_000.0
try? People.fill(ev, Params(["title": " Lunch ", "start": start, "place": "Here"]))
check("an event lasts an hour", ev.title == "Lunch" && ev.endDate.timeIntervalSince(ev.startDate) == 3600 && ev.location == "Here" && ev.startDate.timeIntervalSince1970 == start / 1000)
check("no title, no start, wrong end", code { try People.fill(ev, Params(["title": " ", "start": start])) } == "bad_request" && code { try People.fill(ev, Params(["title": "a"])) } == "bad_request" && code { try People.fill(ev, Params(["title": "a", "start": start, "end": start - 1])) } == "bad_request")
let re = EKReminder(eventStore: store); try? People.fill(re, Params(["title": "Call", "due": start]))
check("a reminder with a time rings", re.dueDateComponents?.minute != nil && re.alarms?.count == 1)
let day = EKReminder(eventStore: store); try? People.fill(day, Params(["title": "Call", "due": start, "allDay": true]))
check("due dates count in the calendar macOS expects", re.dueDateComponents?.calendar?.identifier ?? .gregorian == .gregorian && re.dueDateComponents?.year == 2027)
let birthday = EKEvent(eventStore: store); try? People.fill(birthday, Params(["title": "Birthday", "start": "2027-01-05", "allDay": true]))
check("a day stays that day in every time zone", birthday.isAllDay && Calendar.current.component(.day, from: birthday.startDate) == 5)
for s in ["2027-02-30", "05.01.2027", "2027-1-5", "tomorrow", ""] { check("'\(s)' is no day", code { try People.fill(birthday, Params(["title": "a", "start": s, "allDay": true])) } == "bad_request") }
check("a day needs allDay", code { try People.fill(birthday, Params(["title": "a", "start": "2027-01-05"])) } == "bad_request")
check("one for a day does not", day.dueDateComponents?.hour == nil && day.dueDateComponents?.day != nil && (day.alarms ?? []).isEmpty)

// Watching for a recording: what a key is, and what a box is said to hold
func wkey(_ c: UInt16, _ f: CGEventFlags = []) -> WatchRules.Key { WatchRules.key(c, f) }
check("a letter says nothing about which one it was", wkey(0) == .typing(nil) && wkey(18, .maskShift) == .typing(nil) && wkey(0, .maskAlternate) == .typing(nil))
check("return, tab and escape", wkey(36) == .enter && wkey(76) == .enter && wkey(48) == .tab && wkey(53) == .named("escape") && wkey(96) == .named("f5"))
check("commands go by the letter, wherever its key lies", wkey(6, .maskCommand) == .chord(6) && WatchRules.editing("v", .maskCommand).types && WatchRules.editing("a", .maskCommand).moves && WatchRules.editing("right", [.maskCommand, .maskShift]).moves && !WatchRules.editing("w", .maskCommand).types && !WatchRules.editing("q", .maskCommand).moves)
check("only with Cmd alone", !WatchRules.editing("v", [.maskCommand, .maskAlternate]).types && !WatchRules.editing("a", .maskControl).moves && wkey(0, .maskControl) == .chord(0) && wkey(51) == .typing(51))
check("switching apps and Spotlight are no steps", wkey(48, .maskCommand) == .skip && wkey(49, .maskCommand) == .skip)
check("chords are written like Isaac's own", WatchRules.chord("s", [.maskCommand, .maskShift]) == "shift+cmd+s" && (try? KeyComboParser.parse("shift+cmd+s")) != nil)
func wtext(_ now: String?, _ last: String?, fresh: Bool = true, doubtful: Bool = false, sent: Bool = false) -> String? { WatchRules.text(now: now, last: last, fresh: fresh, doubtful: doubtful, sent: sent) }
check("a doubtful text is left out", wtext("abc", "abc", doubtful: true) == nil)
check("a box that was sent off, and one that was emptied", wtext("", "hello") == "hello" && wtext("", "") == "")
check("an old look proves nothing", wtext("", "hel", fresh: false) == nil && wtext("", "hel", fresh: false, sent: true) == nil && wtext("https://example.com/", "exam", fresh: false, sent: true) == nil)
check("Return: what stood there before", wtext("https://example.com/", "exam", sent: true) == "exam")
check("a box that says nothing", wtext(nil, nil, fresh: false) == nil && wtext("a", nil, fresh: false) == "a")
check("a whole document is not a text that was typed", wtext(String(repeating: "a", count: WatchRules.longest + 1), nil, fresh: false) == nil)
func enter(_ before: String?, _ now: String?, goneOn: Bool = false) -> WatchRules.Enter { WatchRules.enter(before: before, now: now, goneOn: goneOn) }
check("Return sends when the box is empty after it, also if nobody saw the words", enter("ok", "") == .sent && enter("ok", "\n") == .sent && enter(nil, "") == .sent)
check("Return in an empty box, or that adds a line, sends nothing", enter("", "") == .line && enter("", "\n") == .line && enter("ok", "ok\n") == .line && enter(nil, "ok\n") == .line && enter("ok", nil) == .line)
check("letters right after Return: the next line only if the first one is still there", enter("ok", "ok\nn", goneOn: true) == .line && enter("ok", "n", goneOn: true) == .unknown && enter(nil, "ok\nn", goneOn: true) == .unknown && enter("", "n", goneOn: true) == .unknown)
check("the first new words", WatchRules.new(["Save", "12:31", "Saved"], since: ["Save", "12:30"]) == "Saved" && WatchRules.new(["Save"], since: ["Save"]) == nil)

// Secrets on a clipboard of our own
let sb = NSPasteboard(name: .init("isaac.checks.secret.\(getpid())")); sb.clearContents(); sb.setString("hello", forType: .string)
check("a normal clipboard", try Clipboard.text(sb)["text"] as? String == "hello")
sb.clearContents(); sb.writeObjects([URL(fileURLWithPath: "/private/tmp") as NSURL, "Grüße ✓" as NSString])
check("a kept copy says the same as the clipboard", try (Clipboard.text(Clipboard.copy(sb)!) as NSDictionary).isEqual(to: Clipboard.text(sb)) && Clipboard.text(sb)["text"] as? String == "Grüße ✓" && Clipboard.text(sb)["files"] as? [String] == ["/private/tmp"])
sb.clearContents(); sb.writeObjects(["one" as NSString, "two" as NSString])
check("two copied texts stay two", try Clipboard.text(Clipboard.copy(sb)!)["text"] as? String == "one\ntwo" && Clipboard.text(sb)["text"] as? String == "one\ntwo")
sb.clearContents(); sb.setString("hello", forType: .string)
sb.addTypes([.init("org.nspasteboard.ConcealedType")], owner: nil)
check("a secret one", Clipboard.marked(sb) && code { try Clipboard.text(sb) } == "refused")
check("a secret clipboard is never touched for pasting", code { try Clipboard.keep(sb) } == "refused")
sb.releaseGlobally()

// Isaac's own layer over the whole screen, clear and gone again at once
if let screen = NSScreen.screens.first {
    NSApplication.shared.setActivationPolicy(.accessory)
    NSApplication.shared.finishLaunching()
    func layer(_ r: CGRect) -> NSWindow {
        let w = NSWindow(contentRect: r, styleMask: .borderless, backing: .buffered, defer: false)
        w.isReleasedWhenClosed = false; w.isOpaque = false; w.backgroundColor = NSColor(white: 0, alpha: 0.02); w.ignoresMouseEvents = true
        w.level = NSWindow.Level(rawValue: NSWindow.Level.floating.rawValue + 1); w.setFrame(r, display: true); w.orderFrontRegardless()
        RunLoop.current.run(until: Date() + 0.3)
        return w
    }
    let middle = CGPoint(x: screen.frame.width / 2, y: screen.frame.height / 2)
    let small = layer(CGRect(x: middle.x - 40, y: middle.y - 40, width: 80, height: 80))
    let isSeen = Guard.owner(at: middle).map(Guard.isUs) == true
    small.orderOut(nil)
    if isSeen {
        check("a click under Isaac's own window is in the way", isSeen)
        let whole = layer(screen.frame)
        check("nothing is in the way under Isaac's cursor", Guard.windows().contains { Guard.isUs($0.pid) } && Guard.owner(at: middle).map(Guard.isUs) != true)
        whole.orderOut(nil)
    } else { print("not checked: this screen shows no windows of the checks") }
}

checkVault()
checkSignIn()
checkWindows()

for w in wrong { print("WRONG: \(w)") }
print(wrong.isEmpty ? "\(passed) checks passed" : "\(wrong.count) checks failed")
exit(wrong.isEmpty ? 0 : 1)
