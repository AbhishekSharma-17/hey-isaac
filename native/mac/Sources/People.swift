// Contacts, calendar and reminders. macOS asks the user the first time each of them is used.
import AppKit
import Contacts
import EventKit

enum People {
    enum Kind: String, CaseIterable { case contacts, calendar, reminders
        /// macOS ends a program that asks without this text, so it is checked first.
        var text: String { switch self { case .contacts: return "NSContactsUsageDescription"; case .calendar: return "NSCalendarsFullAccessUsageDescription"; case .reminders: return "NSRemindersFullAccessUsageDescription" } }
    }
    private static let events = EKEventStore()

    /// "yes", "no" or "not_asked". Never makes macOS ask.
    static func access(_ k: Kind) -> String {
        switch k {
        case .contacts:
            let s = CNContactStore.authorizationStatus(for: .contacts)
            return s == .authorized || s.rawValue == 4 ? "yes" : s == .notDetermined ? "not_asked" : "no"          // 4: only some contacts
        case .calendar, .reminders:
            let s = EKEventStore.authorizationStatus(for: k == .calendar ? .event : .reminder)
            return s == .fullAccess ? "yes" : s == .notDetermined ? "not_asked" : "no"
        }
    }
    private static func need(_ k: Kind, _ call: Call) throws {
        switch access(k) {
        case "yes": return
        case "no": throw Fault.permission("macOS has not allowed Isaac to use \(k.rawValue)")
        default:
            guard Bundle.main.object(forInfoDictionaryKey: k.text) != nil else { throw Fault.unavailable("this build can't ask for \(k.rawValue)") }
            let done = DispatchSemaphore(value: 0); var ok = false
            switch k {
            case .contacts: CNContactStore().requestAccess(for: .contacts) { y, _ in ok = y; done.signal() }
            case .calendar: events.requestFullAccessToEvents { y, _ in ok = y; done.signal() }
            case .reminders: events.requestFullAccessToReminders { y, _ in ok = y; done.signal() }
            }
            // The answer may take minutes, and everything else would wait behind it.
            guard done.wait(timeout: .now() + max(0, min(1, call.left - 0.3))) == .success else { throw Fault("mac_asks", "the question from macOS is still open") }
            guard ok else { throw Fault.permission("macOS has not allowed Isaac to use \(k.rawValue)") }
        }
    }

    // MARK: contacts

    static func json(_ c: CNContact) -> J {
        func label(_ l: String?) -> String { l.map { CNLabeledValue<NSString>.localizedString(forLabel: $0) } ?? "" }
        var j: J = ["id": c.identifier, "name": [c.givenName, c.familyName].filter { !$0.isEmpty }.joined(separator: " ")]
        if !c.nickname.isEmpty { j["nickname"] = c.nickname }
        if !c.organizationName.isEmpty { j["organisation"] = c.organizationName; if (j["name"] as? String)?.isEmpty == true { j["name"] = c.organizationName } }
        j["phones"] = c.phoneNumbers.map { ["label": label($0.label), "number": $0.value.stringValue] }
        j["emails"] = c.emailAddresses.map { ["label": label($0.label), "address": $0.value as String] }
        return j
    }
    static func find(_ call: Call) throws -> J {
        let name = try call.p.need(try call.p.string("name"), "name").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, name.count <= 200 else { throw Fault.bad("'name' must be 1 to 200 characters") }
        try need(.contacts, call)
        let keys = [CNContactGivenNameKey, CNContactFamilyNameKey, CNContactNicknameKey, CNContactOrganizationNameKey, CNContactPhoneNumbersKey, CNContactEmailAddressesKey] as [CNKeyDescriptor]
        return ["people": try within(call.left - 0.2, "the search") { try CNContactStore().unifiedContacts(matching: CNContact.predicateForContacts(matchingName: name), keysToFetch: keys).prefix(50).map(json) }]
    }

    // MARK: calendar and reminders

    /// macOS counts due dates in this calendar, also where another one is on the wall.
    private static var calendar: Calendar { Calendar(identifier: .gregorian) }
    private static func time(_ p: Params, _ k: String) throws -> Date? {
        guard let v = p.raw[k], !(v is NSNull) else { return nil }
        if let s = v as? String {
            // A day has no time zone, so "2027-01-05" is the safe way to say it.
            let parts = s.split(separator: "-", omittingEmptySubsequences: false).map { Int($0) }, day = DateComponents(year: parts.first ?? nil, month: parts.count > 1 ? parts[1] : nil, day: parts.count > 2 ? parts[2] : nil)
            guard try p.bool("allDay") == true, s.count == 10, parts.count == 3, !parts.contains(nil), day.isValidDate(in: calendar), let d = calendar.date(from: day) else { throw Fault.bad("'\(k)' must be a time in milliseconds, or a day such as 2027-01-05 together with allDay") }
            return d
        }
        guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), (0...4e12).contains(n.doubleValue) else { throw Fault.bad("'\(k)' must be a time in milliseconds") }
        return Date(timeIntervalSince1970: n.doubleValue / 1000)
    }
    private static func title(_ p: Params) throws -> String {
        let t = try p.need(try p.string("title"), "title").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, t.count <= 1000 else { throw Fault.bad("'title' must be 1 to 1000 characters") }
        return t
    }
    /// Fills an event from what was asked. An hour long if nothing else was said.
    static func fill(_ e: EKEvent, _ p: Params) throws {
        let start = try p.need(try time(p, "start"), "start"), allDay = try p.bool("allDay") ?? false
        let end = try time(p, "end") ?? (allDay ? start : start.addingTimeInterval(3600))
        guard end >= start else { throw Fault.bad("'end' must not be before 'start'") }
        e.title = try title(p); e.startDate = start; e.endDate = end; e.isAllDay = allDay
        e.location = try p.string("place"); e.notes = try p.string("notes")
    }
    static func fill(_ r: EKReminder, _ p: Params) throws {
        r.title = try title(p); r.notes = try p.string("notes")
        if let due = try time(p, "due") {
            let day = try p.bool("allDay") ?? false
            r.dueDateComponents = calendar.dateComponents(day ? [.year, .month, .day] : [.year, .month, .day, .hour, .minute], from: due)
            if !day { r.addAlarm(EKAlarm(absoluteDate: due)) }
        }
    }
    private static func pick(_ type: EKEntityType, _ name: String?) throws -> EKCalendar {
        guard let name else {
            guard let c = type == .event ? events.defaultCalendarForNewEvents : events.defaultCalendarForNewReminders() else { throw Fault.missing("there is no calendar to add to") }
            return c
        }
        let hits = events.calendars(for: type).filter { Picture.plain($0.title) == Picture.plain(name) && $0.allowsContentModifications }
        guard let c = hits.first else { throw Fault.missing("there is no list with this name that can be changed") }
        guard hits.count == 1 else { throw Fault("ambiguous", "more than one list has this name") }
        return c
    }
    private static func save(_ call: Call, _ work: () throws -> Void) throws {
        try call.mayAct()
        do { try work() } catch { events.reset(); throw Fault.failed("it was not saved: \(error.localizedDescription)") }
        call.sent = true
    }
    static func addEvent(_ call: Call) throws -> J {
        try need(.calendar, call)
        let e = EKEvent(eventStore: events); try fill(e, call.p); e.calendar = try pick(.event, try call.p.string("calendar"))
        try save(call) { try events.save(e, span: .thisEvent, commit: true) }
        return ["status": "done", "via": "system", "id": e.eventIdentifier ?? "", "calendar": e.calendar.title]
    }
    static func addReminder(_ call: Call) throws -> J {
        try need(.reminders, call)
        let r = EKReminder(eventStore: events); try fill(r, call.p); r.calendar = try pick(.reminder, try call.p.string("list"))
        try save(call) { try events.save(r, commit: true) }
        return ["status": "done", "via": "system", "id": r.calendarItemIdentifier, "list": r.calendar.title]
    }
    /// For undo. Only one that is still there.
    static func removeEvent(_ call: Call) throws -> J {
        let id = try call.p.need(try call.p.string("id"), "id"); try need(.calendar, call)
        guard let e = events.event(withIdentifier: id) else { throw Fault.missing("this event is not there") }
        guard !e.hasRecurrenceRules else { throw Fault.refused("Isaac does not remove repeating events") }
        try save(call) { try events.remove(e, span: .thisEvent, commit: true) }
        return ["status": "done", "via": "system"]
    }
    static func removeReminder(_ call: Call) throws -> J {
        let id = try call.p.need(try call.p.string("id"), "id"); try need(.reminders, call)
        guard let r = events.calendarItem(withIdentifier: id) as? EKReminder else { throw Fault.missing("this reminder is not there") }
        try save(call) { try events.remove(r, commit: true) }
        return ["status": "done", "via": "system"]
    }
}
