// Pictures of the screen, and words in them. Nothing is ever written to disk.
// The capture is based on Kelpie's Screen.swift (Apache-2.0), changed. See ../NOTICE.
import AppKit
import ImageIO
import ScreenCaptureKit
import UniformTypeIdentifiers
import Vision

enum Picture {
    struct Shot { let image: CGImage, area: CGRect, hidden: Int }

    private static func wait<T>(until end: Double, _ start: (@escaping (T?, Error?) -> Void) -> Void) throws -> T {
        let done = DispatchSemaphore(value: 0); var value: T?, error: Error?
        start { value = $0; error = $1; done.signal() }
        guard done.wait(timeout: .now() + max(0, end - ticks())) == .success else { throw Fault.timeout("macOS did not deliver a picture") }
        if let e = error as NSError? { throw e.domain == SCStreamErrorDomain && e.code == SCStreamError.userDeclined.rawValue ? Fault.permission("macOS has not allowed Isaac to see the screen") : Fault.failed("no picture: \(e.localizedDescription)") }
        guard let value else { throw Fault.failed("no picture") }
        return value
    }

    /// `area` in screen points. Password managers and the system's login windows are always left out and blacked out.
    static func take(_ area: CGRect?, mask: [CGRect], withoutIsaac: Bool, longest: Int, until end: Double) throws -> Shot {
        guard CGPreflightScreenCaptureAccess() else { throw Fault.permission("macOS has not allowed Isaac to see the screen") }
        // A password manager can open between the list of apps and the picture. Then this picture is thrown away.
        for _ in 0..<2 { if let s = try attempt(area, mask, withoutIsaac, longest, end) { return s } }
        throw Fault.refused("a password manager or a macOS question is just opening")
    }
    private static func attempt(_ area: CGRect?, _ mask: [CGRect], _ withoutIsaac: Bool, _ longest: Int, _ end: Double) throws -> Shot? {
        guard let boxes = SignIn.shared.areas(until: end) else { throw Fault.refused("nobody can say where a password stands") }
        let before = Guard.privateWindows()
        let content: SCShareableContent = try wait(until: end) { SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true, completionHandler: $0) }
        let wanted = area ?? frontWindow().map { w in Screens.all().first { $0.frame.contains(CGPoint(x: w.midX, y: w.midY)) }?.frame ?? w } ?? CGDisplayBounds(CGMainDisplayID())
        func share(_ d: SCDisplay) -> CGFloat { let i = d.frame.intersection(wanted); return i.isNull ? 0 : i.width * i.height }
        guard let display = content.displays.max(by: { share($0) < share($1) }), share(display) > 0 else { throw Fault.bad("this area is on no screen") }
        let crop = display.frame.intersection(wanted).integral.intersection(display.frame)
        guard crop.width >= 1, crop.height >= 1 else { throw Fault.bad("this area is on no screen") }

        let secret = content.applications.filter { Guard.isPrivate($0.processID) }, ids = Set(secret.map(\.processID))
        var leaveOut = secret
        if withoutIsaac { leaveOut += content.applications.filter { Guard.isUs($0.processID) } }
        let filter = SCContentFilter(display: display, excludingApplications: leaveOut, exceptingWindows: [])
        let c = SCStreamConfiguration(), scale = CGFloat(filter.pointPixelScale), size = CGSize(width: crop.width * scale, height: crop.height * scale)
        let f = min(1, CGFloat(longest) / max(size.width, size.height))
        c.sourceRect = CGRect(x: crop.minX - display.frame.minX, y: crop.minY - display.frame.minY, width: crop.width, height: crop.height)
        c.width = max(1, Int((size.width * f).rounded())); c.height = max(1, Int((size.height * f).rounded()))
        c.scalesToFit = true; c.showsCursor = false; c.capturesAudio = false
        let image: CGImage = try wait(until: end) { SCScreenshotManager.captureImage(contentFilter: filter, configuration: c, completionHandler: $0) }
        let after = Guard.privateWindows()
        guard after.allSatisfy({ ids.contains($0.pid) }) else { return nil }
        guard let moved = SignIn.shared.areas(until: end) else { throw Fault.refused("nobody can say where a password stands") }          // the page may have been scrolled
        let black = (mask + boxes + moved + before.map(\.frame) + after.map(\.frame).filter { f in !before.contains { $0.frame == f } }).filter { $0.intersects(crop) }
        return Shot(image: black.isEmpty ? image : try paint(image, of: crop, black: black), area: crop, hidden: black.count)
    }
    // MARK: glass

    /// Is almost nothing drawn in this window? Some programs keep a see-through one over all others, for a frame or a notice.
    /// macOS lets clicks through where nothing is drawn. nil: nobody can tell.
    static func isEmpty(_ id: CGWindowID, until end: Double) -> Bool? {
        guard CGPreflightScreenCaptureAccess(),
              let content: SCShareableContent = try? wait(until: end, { SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: true, completionHandler: $0) }),
              let window = content.windows.first(where: { $0.windowID == id }) else { return nil }
        let c = SCStreamConfiguration(); c.width = 96; c.height = 64; c.showsCursor = false; c.capturesAudio = false; c.shouldBeOpaque = false; c.backgroundColor = .clear; c.ignoreShadowsSingleWindow = true
        guard let image: CGImage = try? wait(until: end, { SCScreenshotManager.captureImage(contentFilter: SCContentFilter(desktopIndependentWindow: window), configuration: c, completionHandler: $0) }) else { return nil }
        return isMostlyClear(image)
    }
    static func isMostlyClear(_ image: CGImage) -> Bool? {
        let w = image.width, h = image.height
        guard w * h > 0, let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        c.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        guard let data = c.data?.assumingMemoryBound(to: UInt8.self) else { return nil }
        let clear = (0..<w * h).filter { data[$0 * 4 + 3] < 26 }.count
        return Double(clear) >= 0.7 * Double(w * h)
    }
    private static func frontWindow() -> CGRect? {
        guard let pid = Apps.front() else { return nil }
        return Guard.windows().first { $0.pid == pid && $0.layer == 0 }?.frame
    }

    /// Blacks out areas given in screen points, with a small edge. If that is impossible there is no picture at all.
    static func paint(_ image: CGImage, of area: CGRect, black: [CGRect]) throws -> CGImage {
        let w = image.width, h = image.height
        guard let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Fault.failed("the picture could not be covered") }
        c.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        c.setFillColor(CGColor(red: 0, green: 0, blue: 0, alpha: 1))
        let sx = CGFloat(w) / area.width, sy = CGFloat(h) / area.height
        for r in black {
            let m = r.insetBy(dx: -3, dy: -3)
            c.fill(CGRect(x: (m.minX - area.minX) * sx, y: CGFloat(h) - (m.maxY - area.minY) * sy, width: m.width * sx, height: m.height * sy).integral)
        }
        guard let out = c.makeImage() else { throw Fault.failed("the picture could not be covered") }
        return out
    }
    static func jpeg(_ i: CGImage, _ quality: Double) throws -> Data {
        let d = NSMutableData()
        guard let to = CGImageDestinationCreateWithData(d, UTType.jpeg.identifier as CFString, 1, nil) else { throw Fault.failed("no picture") }
        CGImageDestinationAddImage(to, i, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(to) else { throw Fault.failed("no picture") }
        return d as Data
    }
    static func capture(_ call: Call) throws -> J {
        let p = call.p, quality = try p.number("quality") ?? 0.8
        guard (0.1...1).contains(quality) else { throw Fault.bad("'quality' must be between 0.1 and 1") }
        let t0 = ticks()
        let s = try take(try p.rect("area"), mask: try p.rects("mask"), withoutIsaac: try p.bool("withoutIsaac") ?? true, longest: try p.int("longest", 1600, 64...8192), until: call.deadline)
        return ["jpeg": try jpeg(s.image, quality).base64EncodedString(), "width": s.image.width, "height": s.image.height, "area": box(s.area), "hidden": s.hidden, "ms": Int((ticks() - t0) * 1000)]
    }

    // MARK: words

    struct Hit { let text: String, frame: CGRect, sure: Double }
    static func plain(_ s: String) -> String {
        s.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil).split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    }
    /// Apple's own text recognition, on this Mac. Places come back in screen points.
    static func find(_ words: String, in image: CGImage, of area: CGRect) throws -> [Hit] {
        let r = VNRecognizeTextRequest(); r.recognitionLevel = .accurate; r.usesLanguageCorrection = false; r.automaticallyDetectsLanguage = true
        do { try VNImageRequestHandler(cgImage: image).perform([r]) } catch { throw Fault.failed("the text recognition failed") }
        let wanted = plain(words); var hits: [Hit] = []
        for o in r.results ?? [] {
            guard let best = o.topCandidates(1).first else { continue }
            let line = best.string; var from = line.startIndex
            // The same phrase can stand twice in one line.
            while from < line.endIndex, let range = match(wanted, in: line, from: from) {
                from = range.upperBound
                let b = (try? best.boundingBox(for: range))?.boundingBox ?? o.boundingBox
                // Vision counts from the bottom left, in parts of one. The screen counts from the top left.
                hits.append(Hit(text: String(line[range]), frame: CGRect(x: area.minX + b.minX * area.width, y: area.minY + (1 - b.maxY) * area.height, width: b.width * area.width, height: b.height * area.height), sure: Double(best.confidence)))
            }
        }
        return hits
    }
    /// All text in a picture, line by line.
    static func lines(in image: CGImage, _ limit: Double) throws -> [String] {
        try inReader(limit) {
            let r = VNRecognizeTextRequest(); r.recognitionLevel = .accurate; r.usesLanguageCorrection = false; r.automaticallyDetectsLanguage = true
            do { try VNImageRequestHandler(cgImage: image).perform([r]) } catch { throw Fault.failed("the text recognition failed") }
            return (r.results ?? []).compactMap { $0.topCandidates(1).first?.string }
        }
    }
    private static let reader = DispatchQueue(label: "isaac.words"), lock = NSLock()
    private static var busy = false
    /// macOS prepares its text recognition once for every app. That took 57 seconds here, on any chip, and holds up every other
    /// recognition in the same program. So it runs in a line of its own, and nobody waits for it longer than their time limit.
    private static func inReader<T>(_ limit: Double, _ work: @escaping () throws -> T) throws -> T {
        let notReady = Fault("not_ready", "macOS is still preparing its text recognition, which takes about a minute the first time")
        lock.lock(); let free = !busy; busy = true; lock.unlock()
        guard free else { throw notReady }
        let done = DispatchSemaphore(value: 0); var answer: Result<T, Error>?
        reader.async {
            let r = Result { try work() }
            lock.lock(); answer = r; busy = false; lock.unlock()
            done.signal()
        }
        _ = done.wait(timeout: .now() + max(0, limit))
        lock.lock(); defer { lock.unlock() }
        guard let answer else { throw notReady }
        return try answer.get()
    }
    /// Starts the preparation and answers at once. For the setup, so that nobody has to wait later.
    /// Some scripts need a part of their own, which is only prepared when such text is seen: 27 s for Latin, 13 for Hindi, 15 for Arabic.
    /// After these three, 14 more languages were quick, so the sample has one line of each.
    static func prepareWords(_ call: Call) throws -> J {
        let area = CGRect(x: 0, y: 0, width: 900, height: 260)
        guard let c = CGContext(data: nil, width: 900, height: 260, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw Fault.failed("no picture") }
        c.setFillColor(.white); c.fill(area)
        for (n, line) in ["مرحبا بالعالم", "नमस्ते दुनिया", "Isaac 123"].enumerated() {
            c.textPosition = CGPoint(x: 20, y: 40 + n * 80)
            CTLineDraw(CTLineCreateWithAttributedString(NSAttributedString(string: line, attributes: [.font: NSFont.systemFont(ofSize: 40)])), c)
        }
        guard let image = c.makeImage() else { throw Fault.failed("no picture") }
        do { return ["ready": try inReader(min(1, call.left)) { try find("Isaac", in: image, of: area).count == 1 }] }
        catch let f as Fault where f.code == "not_ready" { return ["ready": false] }
    }
    /// Whole words only, so "Send" is not found in "Sender".
    static func match(_ wanted: String, in line: String, from: String.Index) -> Range<String.Index>? {
        var at = from
        while at < line.endIndex, let r = line.range(of: wanted, options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], range: at..<line.endIndex) {
            let before = r.lowerBound == line.startIndex ? nil : line[line.index(before: r.lowerBound)], after = r.upperBound == line.endIndex ? nil : line[r.upperBound]
            if !(before?.isLetter ?? false) && !(before?.isNumber ?? false) && !(after?.isLetter ?? false) && !(after?.isNumber ?? false) { return r }
            at = line.index(after: r.lowerBound)
        }
        return nil
    }
    static func findWords(_ call: Call) throws -> J {
        let words = try call.p.need(try call.p.string("words"), "words")
        guard !plain(words).isEmpty, words.count <= 200 else { throw Fault.bad("'words' must be 1 to 200 characters") }
        let t0 = ticks()
        let s = try take(try call.p.rect("area"), mask: try call.p.rects("mask"), withoutIsaac: true, longest: 8192, until: call.deadline)
        let hits = try inReader(call.left - 0.2) { try find(words, in: s.image, of: s.area) }
        return ["matches": hits.map { box($0.frame).merging(["text": $0.text, "sure": ($0.sure * 100).rounded() / 100]) { $1 } }, "ms": Int((ticks() - t0) * 1000)]
    }
}
