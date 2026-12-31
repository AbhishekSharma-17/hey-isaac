// Every function JavaScript can call, and the line it waits in.
import AppKit

struct Route { let lane: (Call) throws -> DispatchQueue?, run: (Call) throws -> J }

private let main: (Call) throws -> DispatchQueue? = { _ in .main }
private let input: (Call) throws -> DispatchQueue? = { _ in Lanes.input }
private let picture: (Call) throws -> DispatchQueue? = { _ in Lanes.picture }
private let clipboard: (Call) throws -> DispatchQueue? = { _ in Lanes.clipboard }
private let free: (Call) throws -> DispatchQueue? = { _ in Lanes.free }
private let events = DispatchQueue(label: "isaac.calendar"), calendar: (Call) throws -> DispatchQueue? = { _ in events }
private let now: (Call) throws -> DispatchQueue? = { _ in nil }            // at once, on the caller's thread: only for things that never wait
private let byApp: (Call) throws -> DispatchQueue? = { Lanes.app(try Reader.target($0.p)) }
private let byRef: (Call) throws -> DispatchQueue? = { Lanes.app(try Things.shared.pid(try $0.p.need(try $0.p.string("ref"), "ref"))) }

let routes: [String: Route] = [
    "permissions": Route(lane: now) { _ in People.Kind.allCases.reduce(into: ["control": AXIsProcessTrusted(), "screen": CGPreflightScreenCaptureAccess()]) { $0[$1.rawValue] = People.access($1) } },
    "askPermission": Route(lane: free, run: { c in
        // Only this one needs it. Without the question macOS does not even list the app in its settings. It comes once, later only the list helps.
        guard try c.p.string("what") == "screen" else { throw Fault.bad("'what' must be \"screen\"") }
        return ["allowed": CGRequestScreenCaptureAccess()]
    }),
    "read": Route(lane: byApp, run: Reader.read),
    "frame": Route(lane: byRef, run: Reader.frame),
    "readText": Route(lane: byRef, run: Reader.readText),
    "page.address": Route(lane: byApp, run: Reader.address),
    "links.addressAt": Route(lane: byRef, run: Reader.linkAddress),
    "links.fileAt": Route(lane: byRef, run: Reader.file),
    "press": Route(lane: byRef, run: Act.press),
    "setText": Route(lane: { try $0.p.bool("paste") == true ? Lanes.input : try byRef($0) }, run: Act.setText),
    "selectText": Route(lane: byRef, run: Act.selectText),
    "menu": Route(lane: byApp, run: Act.menu),
    "icons.list": Route(lane: free, run: Apps.icons),
    "icons.menu": Route(lane: byApp, run: Act.iconMenu),
    "scrollIntoView": Route(lane: byRef, run: Act.scrollIntoView),
    "pointer": Route(lane: input, run: Input.shared.pointer),
    "keys": Route(lane: input, run: Input.keysCall),
    "type": Route(lane: input, run: Input.typeCall),
    "apps.toFront": Route(lane: input, run: Apps.toFront),
    "releaseAll": Route(lane: now) { _ in ["turn": Halt.now()] },
    // Beside everything else, because each may wait for a person.
    "logins.state": Route(lane: free, run: VaultWindows.state),
    "logins.lock": Route(lane: now) { c in try Vault.of(c).lock(); return [:] },
    "logins.window": Route(lane: free, run: VaultWindows.open),
    "logins.page": Route(lane: free, run: SignIn.shared.page),
    "logins.unlock": Route(lane: free) { c in try SignIn.shared.unlock(c, try Vault.of(c)) },
    "logins.matches": Route(lane: free) { c in try SignIn.shared.matches(c, try Vault.of(c)) },
    "logins.fill": Route(lane: free) { c in try SignIn.shared.fill(c, try Vault.of(c)) },
    "logins.mayLeave": Route(lane: free) { c in try SignIn.shared.mayLeave(c) },
    "capture": Route(lane: picture, run: Picture.capture),
    "prepareWords": Route(lane: free, run: Picture.prepareWords),
    "findWords": Route(lane: picture, run: Picture.findWords),
    "pauseWindow.show": Route(lane: main, run: PauseWindow.show),
    "pauseWindow.hide": Route(lane: main, run: PauseWindow.hide),
    "hotkeys.register": Route(lane: main, run: Hotkeys.register),
    "hotkeys.release": Route(lane: main) { call in ["released": Hotkeys.release(try call.p.need(try call.p.string("id"), "id"))] },
    "apps.list": Route(lane: free, run: Apps.list),
    "apps.open": Route(lane: free, run: Apps.open),
    "apps.quit": Route(lane: free, run: Apps.quit),
    "windows.list": Route(lane: { try $0.p.int("app") == nil ? Lanes.free : try byApp($0) }, run: Windows.list),
    "windows.arrange": Route(lane: { try $0.p.string("ref") == nil ? try byApp($0) : try byRef($0) }, run: Windows.arrange),
    "files.find": Route(lane: free, run: Files.find),
    "files.open": Route(lane: free, run: Files.open),
    "files.show": Route(lane: free, run: Files.show),
    "files.binAsks": Route(lane: free, run: Files.binAsks),
    "tabs.list": Route(lane: byApp, run: Tabs.list),
    "tabs.open": Route(lane: free, run: Files.web),
    "clipboard.info": Route(lane: free, run: Clipboard.info),
    "clipboard.read": Route(lane: clipboard, run: Clipboard.read),
    "clipboard.write": Route(lane: input, run: Clipboard.write),
    "media": Route(lane: input, run: Media.key),
    "volume": Route(lane: free, run: Media.volume),
    "macQuestion.read": Route(lane: free, run: MacQuestion.read),
    "macQuestion.answer": Route(lane: free, run: MacQuestion.answer),
    "people.find": Route(lane: free, run: People.find),
    "calendar.add": Route(lane: calendar, run: People.addEvent),
    "calendar.remove": Route(lane: calendar, run: People.removeEvent),
    "reminders.add": Route(lane: calendar, run: People.addReminder),
    "reminders.remove": Route(lane: calendar, run: People.removeReminder),
    "listenKeys": Route(lane: free, run: Keys.listen),
    "watch.start": Route(lane: Watch.starting, run: Watch.start),
    "watch.stop": Route(lane: Watch.stopping, run: Watch.stop),
    "sound.watch": Route(lane: free, run: Sound.watch),
    "sound.playedBetween": Route(lane: free, run: Sound.playedBetween),
    "mic.usedByOthers": Route(lane: free, run: Sound.microphone),
    "lockState": Route(lane: main, run: Lock.state),
    "voiceOver": Route(lane: main, run: VoiceOver.state),
    "program.start": Route(lane: free, run: Programs.start),
    "program.write": Route(lane: Programs.lane, run: Programs.write),
    "program.end": Route(lane: Programs.lane, run: Programs.end),
    "program.owns": Route(lane: free, run: Programs.owns),
    "door.caller": Route(lane: Callers.take, run: Callers.caller),
    "program.freeze": Route(lane: free, run: Programs.freeze),
    "program.resume": Route(lane: free, run: Programs.resume),
    "program.stop": Route(lane: free, run: Programs.stop),
]
