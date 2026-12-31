// The messenger `hey-isaac`. It hands its options and its input to the running Isaac and prints what comes back.
// It decides nothing and says nothing about who called it: Isaac asks macOS for that.
import Darwin
import Foundation

func quit(_ text: String) -> Never { fputs(text + "\n", stderr); exit(1) }
/// A parent may hand us streams that don't wait. Then this does.
func again(_ f: Int32, _ what: Int32) -> Bool {
    if errno == EINTR { return true }
    guard errno == EAGAIN else { return false }
    var p = pollfd(fd: f, events: Int16(what), revents: 0); poll(&p, 1, -1); return true
}
func sendAll(_ to: Int32, _ bytes: UnsafeRawBufferPointer) -> Bool {
    var at = 0
    while at < bytes.count {
        let n = write(to, bytes.baseAddress! + at, bytes.count - at)
        if n > 0 { at += n } else if !again(to, POLLOUT) { return false }
    }
    return true
}
signal(SIGPIPE, SIG_IGN)
// …/Isaac.app/Contents/Resources/hey-isaac, also through a link. The app's name is the name of its data folder.
var raw = [CChar](repeating: 0, count: 4096)
guard proc_pidpath(getpid(), &raw, 4096) > 0 else { quit("Isaac wasn’t found.") }
let app = URL(fileURLWithPath: String(cString: raw)).resolvingSymlinksInPath().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Info.plist")
guard let name = NSDictionary(contentsOf: app)?["CFBundleDisplayName"] as? String else { quit("hey-isaac only works inside Isaac’s own app.") }
let door = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/\(name)/door/hey").path

let s = socket(AF_UNIX, SOCK_STREAM, 0)
var a = sockaddr_un(); a.sun_family = sa_family_t(AF_UNIX)
let room = MemoryLayout.size(ofValue: a.sun_path)
guard s >= 0, door.utf8.count < room else { quit("The path to Isaac is too long.") }
withUnsafeMutableBytes(of: &a.sun_path) { p in p.copyBytes(from: door.utf8) }
guard withUnsafePointer(to: &a, { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(s, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }) == 0 else { quit("Isaac isn’t open, or other programs are switched off in its settings.") }

let args = Array(CommandLine.arguments.dropFirst())
guard var hello = try? JSONSerialization.data(withJSONObject: args) else { quit("Isaac can’t read these words.") }
hello.append(10)
guard hello.withUnsafeBytes({ sendAll(s, $0) }) else { quit("Isaac didn’t answer.") }
// Only a conversation has an input. A command would otherwise swallow what is meant for the next one in a script.
if args == ["mcp"] {
    Thread.detachNewThread {
        var b = [UInt8](repeating: 0, count: 65536)
        while true {
            let n = read(0, &b, b.count)
            if n < 0, again(0, POLLIN) { continue }
            guard n > 0, b[..<n].withUnsafeBytes({ sendAll(s, $0) }) else { break }
        }
        shutdown(s, SHUT_WR)
    }
}
// Each line is {"text": …} or, last, {"end": code}.
var rest = Data(), b = [UInt8](repeating: 0, count: 65536)
while true {
    let seen = rest.count                   // no line ends in here
    let n = read(s, &b, b.count)
    if n < 0, errno == EINTR { continue }
    guard n > 0 else { quit("Isaac was closed before it was over.") }
    rest.append(contentsOf: b[..<n])
    guard rest[seen...].contains(10) else { continue }
    while let i = rest.firstIndex(of: 10) {
        let line = rest[rest.startIndex..<i]; rest = Data(rest[(i + 1)...])
        guard let j = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] else { quit("Isaac’s answer wasn’t clear.") }
        if let t = j["text"] as? String, !Data(t.utf8).withUnsafeBytes({ sendAll(1, $0) }) { exit(1) }
        if let code = j["end"] as? Int { exit(Int32(truncatingIfNeeded: code)) }
    }
}
