// Runs one command as administrator: isaac-admin <mark> <folder> <program> [arguments…]
// macOS asks for the password in its own window, so nobody here sees it, and the right ends with this program.
// Isaac starts this helper separately from itself, so the command has none of Isaac's own permissions.
// On stderr it says "<mark> cancelled", "<mark> refused", "<mark> failed <number>", or "<mark> ready" after the password. Then it waits for the line "go".
// Nothing runs without it, because a stop may have come while the window was open. After "<mark> started" both streams of the command are its stdout.
import Darwin
import Foundation
import Security

let a = CommandLine.arguments
guard a.count >= 4 else { exit(64) }
let mark = a[1]
func say(_ s: String) { fputs("\(mark) \(s)\n", stderr) }

/// The real path, if nobody without a password can change the program or put another one in its place.
func safe(_ program: String) -> String? {
    guard let p = realpath(program, nil) else { return nil }
    defer { free(p) }
    let real = String(cString: p)
    var at = real
    while true {
        var s = stat()
        guard lstat(at, &s) == 0, s.st_uid == 0, s.st_mode & 0o022 == 0 else { return nil }
        if at == "/" { return real }
        at = (at as NSString).deletingLastPathComponent
    }
}
guard let real = safe(a[3]) else { say("refused"); exit(1) }

// Apple calls it outdated, but has nothing else for a single command. Looked up while running, so if it is ever gone this fails clearly.
typealias Execute = @convention(c) (AuthorizationRef, UnsafePointer<CChar>, AuthorizationFlags, UnsafePointer<UnsafeMutablePointer<CChar>?>, UnsafeMutablePointer<UnsafeMutablePointer<FILE>?>?) -> OSStatus
guard let found = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "AuthorizationExecuteWithPrivileges") else { say("failed 0"); exit(1) }
let execute = unsafeBitCast(found, to: Execute.self)

var auth: AuthorizationRef?
guard AuthorizationCreate(nil, nil, [], &auth) == errAuthorizationSuccess, let auth else { say("failed 0"); exit(1) }
// The window says what it is for. Any program can start this helper, so the person must see the command here too.
let shown = String(([real] + a[4...]).joined(separator: " ").unicodeScalars.map { [.control, .format, .lineSeparator, .paragraphSeparator].contains($0.properties.generalCategory) ? " " : Character($0) })
let why = "Isaac wants to run this as administrator:\n\n" + (shown.count > 300 ? shown.prefix(300) + " … (\(shown.count - 300) more letters)" : shown) + "\n\n"
let asked: OSStatus = kAuthorizationRightExecute.withCString { name in kAuthorizationEnvironmentPrompt.withCString { prompt in why.withCString { text in
    var item = AuthorizationItem(name: name, valueLength: 0, value: nil, flags: 0)
    var words = AuthorizationItem(name: prompt, valueLength: strlen(text), value: UnsafeMutableRawPointer(mutating: text), flags: 0)
    return withUnsafeMutablePointer(to: &item) { i in withUnsafeMutablePointer(to: &words) { w in
        var rights = AuthorizationRights(count: 1, items: i), around = AuthorizationEnvironment(count: 1, items: w)
        return AuthorizationCopyRights(auth, &rights, &around, [.interactionAllowed, .extendRights, .preAuthorize], nil)
    } }
} } }
guard asked == errAuthorizationSuccess else { say(asked == errAuthorizationCanceled ? "cancelled" : "failed \(asked)"); AuthorizationFree(auth, [.destroyRights]); exit(1) }

say("ready")
guard readLine() == "go", safe(a[3]) == real else { AuthorizationFree(auth, [.destroyRights]); say("refused"); exit(1) }

// macOS may leave the person as the real user, and many programs then give up the right. zsh can change that, and unlike sh it doesn't give it up itself.
// Then it only goes to the folder and tells the end. The words of the command reach the program unchanged. A command that a signal ended has 128 and more.
// The mark of the end comes in through the pipe. Among the shell's words every program could read it, and the command could pretend an end.
let line = #"typeset +x m; IFS= read -r m || exit 1; exec 2>&1 </dev/null; GID=$2; UID=$1; export PATH=/usr/bin:/bin:/usr/sbin:/sbin; [[ $UID.$EUID == $1.$1 ]] && cd -- "$3" && ARGV0="$4" "$5" "${@:6}"; printf '\n%s %d\n' "$m" $?"#
var words: [UnsafeMutablePointer<CChar>?] = (["-fc", line, "isaac", "0", "0", a[2], a[3], real] + a.dropFirst(4)).map { strdup($0) } + [nil]
var pipe: UnsafeMutablePointer<FILE>?
let ran = execute(auth, "/bin/zsh", [], &words, &pipe)
AuthorizationFree(auth, [.destroyRights])
guard ran == errAuthorizationSuccess, let pipe else { say(ran == errAuthorizationCanceled ? "cancelled" : "failed \(ran)"); exit(1) }
let endMark = UUID().uuidString
guard fputs(endMark + "\n", pipe) >= 0, fflush(pipe) == 0 else { say("failed 0"); exit(1) }
say("started")

// The last line is ours: "\n<end mark> <code>\n". Everything that could be its beginning waits.
// It ends here even if the command left something running that still holds the pipe.
let from = fileno(pipe), last = Data("\n\(endMark) ".utf8), most = last.count + 5
var held = Data(), b = [UInt8](repeating: 0, count: 65536)
func put(_ d: Data) { d.withUnsafeBytes { p in var at = 0; while at < d.count { let n = write(1, p.baseAddress! + at, d.count - at); if n > 0 { at += n } else if errno != EINTR { exit(1) } } } }
while true {
    let n = read(from, &b, b.count)
    if n < 0, errno == EINTR { continue }
    guard n > 0 else { break }
    held.append(contentsOf: b[..<n])
    if let end = held.range(of: last, options: .backwards), let stop = held[end.upperBound...].firstIndex(of: 10), let code = Int32(String(decoding: held[end.upperBound..<stop], as: UTF8.self)) {
        put(held[..<end.lowerBound]); exit(code)
    }
    if held.count > most { put(held.prefix(held.count - most)); held = Data(held.suffix(most)) }
}
put(held); exit(1)
