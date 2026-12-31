// The hand of a person: real clicks and keys, as if they came from the mouse and the keyboard.
import AppKit
import Foundation
let a = CommandLine.arguments, source = CGEventSource(stateID: .hidSystemState)
func send(_ e: CGEvent?) { e?.post(tap: .cghidEventTap); usleep(40_000) }
switch a[1] {
case "click":
    let p = CGPoint(x: Double(a[2])!, y: Double(a[3])!)
    for t in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] { send(CGEvent(mouseEventSource: source, mouseType: t, mouseCursorPosition: p, mouseButton: .left)) }
case "key":
    for down in [true, false] {
        let e = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(a[2])!, keyDown: down)
        var f: CGEventFlags = []; for m in a.dropFirst(3) { f.insert(["cmd": .maskCommand, "alt": .maskAlternate, "ctrl": .maskControl, "shift": .maskShift][m]!) }
        e?.flags = f; send(e)
    }
// Letters and digits as they lie on a US keyboard.
case "type":
    let keys = Array("asdfhgzxcv§bqweryt123465=97-80]ou[ip\rlj'k;\\,/nm.\t `")
    for c in a[2] {
        guard let code = keys.firstIndex(of: Character(c.lowercased())) else { exit(3) }
        for down in [true, false] {
            let e = CGEvent(keyboardEventSource: source, virtualKey: CGKeyCode(code), keyDown: down)
            e?.flags = c.isUppercase ? .maskShift : []; send(e)
        }
    }
// The highest window of a program: x y w h layer. The Pause window is no window of Electron.
case "window":
    let all = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as! [[String: Any]]
    for w in all where w[kCGWindowOwnerPID as String] as? Int == Int(a[2])! {
        let b = CGRect(dictionaryRepresentation: w[kCGWindowBounds as String] as! CFDictionary)!
        print(Int(b.minX), Int(b.minY), Int(b.width), Int(b.height), w[kCGWindowLayer as String]!)
    }
// Keeps the clipboard in memory until its input ends. Nothing of it is shown or written down.
case "keep":
    let board = NSPasteboard.general
    let kept = (board.pasteboardItems ?? []).map { old in
        let item = NSPasteboardItem()
        for t in old.types { if let d = old.data(forType: t) { item.setData(d, forType: t) } }
        return item
    }
    print("ready"); fflush(stdout)
    while readLine() != nil {}
    board.clearContents(); if !kept.isEmpty { board.writeObjects(kept) }
default: exit(2)
}
