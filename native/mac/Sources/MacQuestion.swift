// The questions of macOS, such as “Isaac would like to access your contacts”. The user's own words may press a button there
// (tasks/mac-question.js). This is the one wanted exception: everything else in Isaac refuses this app, see FloorRules. Windows that want a password or a
// finger belong to other programs, and one with a password box is never answered.
import AppKit
import ApplicationServices

enum MacQuestion {
    static let asker = "com.apple.UserNotificationCenter"
    struct Found { let window: AXUIElement, text: String, buttons: [(name: String, element: AXUIElement)] }

    /// The question on top, or nil. Two at the same place can't be told apart, so that is nil as well.
    static func open() throws -> Found? {
        guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: asker).first, app.bundleURL?.path.hasPrefix("/System/") == true,
              let top = Guard.windows().first(where: { $0.pid == app.processIdentifier }) else { return nil }
        try AX.trusted()
        let here = all(app.processIdentifier).filter { w in AX.frame(w).map { fits($0, top.frame) } ?? false }
        guard here.count == 1 else { return nil }
        var texts: [String] = [], buttons: [(name: String, element: AXUIElement)] = [], isSafe = true, left = 200
        func walk(_ e: AXUIElement, _ depth: Int) {
            left -= 1
            guard left > 0, depth < 12 else { isSafe = false; return }
            let role = AX.string(e, kAXRoleAttribute)
            if role == "AXTextField" || role == "AXTextArea" { isSafe = false }
            if role == "AXStaticText", let s = AX.string(e, kAXValueAttribute) { texts.append(s) }
            if role == "AXButton" { if let s = AX.string(e, kAXTitleAttribute), !s.isEmpty { buttons.append((s, e)) }; return }
            for c in AX.elements(e, kAXChildrenAttribute) { walk(c, depth + 1) }
        }
        walk(here[0], 0)
        return isSafe && !buttons.isEmpty ? Found(window: here[0], text: texts.joined(separator: "\n"), buttons: buttons) : nil
    }
    static func all(_ pid: pid_t) -> [AXUIElement] { AX.elements(AX.app(pid), kAXWindowsAttribute) }
    /// macOS 27 counts the shadow to the window, 75 points on each side. So the same middle has to do. Two questions stand 29 points apart.
    static func fits(_ window: CGRect, _ shown: CGRect) -> Bool {
        shown.insetBy(dx: -2, dy: -2).contains(window) && hypot(window.midX - shown.midX, window.midY - shown.midY) <= 12
    }

    static func read(_ call: Call) throws -> J {
        guard let q = try open() else { return [:] }
        return ["text": q.text, "buttons": q.buttons.map(\.name)]
    }
    /// Presses this button if it is still the same question.
    static func answer(_ call: Call) throws -> J {
        let text = try call.p.need(try call.p.string("text"), "text"), name = try call.p.need(try call.p.string("button"), "button")
        guard let q = try open(), q.text == text else { throw Fault.stale("this question is gone") }
        let named = q.buttons.filter { $0.name == name }
        guard named.count == 1 else { throw Fault.missing("there is no such button") }
        let pid = AX.pid(q.window)
        try Act.send(call, "pressing", to: named[0].element) { AXUIElementPerformAction($0, kAXPressAction as CFString) }
        // macOS may ignore the press without an error. Only a question that went away was answered.
        let isGone = Act.until(call, 15, 100) { !all(pid).contains { CFEqual($0, q.window) } }
        return isGone ? Act.done : ["status": "unsure", "code": "ignored", "message": "the question is still open"]
    }
}
