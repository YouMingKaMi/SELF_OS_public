import Foundation

public struct CalendarOccurrence: Equatable, Sendable {
  public let sourceId: String
  public let seriesId: String?
  public let occurrenceDay: String
  public let startDay: String
  public let endDay: String
  public let day: String
  public let allDay: Bool
  public let startTime: String?
  public let endTime: String?
  public let isOverride: Bool
  public var isRecurring: Bool { seriesId != nil }
  public let data: [String: JSONValue]

  public var target: CalendarOccurrenceTarget {
    CalendarOccurrenceTarget(sourceId: sourceId, seriesId: seriesId, occurrenceDay: occurrenceDay)
  }
}

public struct CalendarOccurrenceTarget: Codable, Equatable, Sendable {
  public let sourceId: String
  public let seriesId: String?
  public let occurrenceDay: String

  public init(sourceId: String, seriesId: String? = nil, occurrenceDay: String) {
    self.sourceId = sourceId
    self.seriesId = seriesId
    self.occurrenceDay = occurrenceDay
  }
}

public enum CalendarEditScope: String, Codable, Sendable {
  case single, following, all
}

/// Calendar plans carry the same versioned writes accepted by CouncilStore.
public typealias CalendarWrite = BatchWrite

public struct PracticeInterval: Equatable, Sendable, Identifiable {
  public let id: String
  public let sessionId: String
  public let startMinutes: Int
  public let endMinutes: Int
  public let running: Bool
}

public enum CalendarEventRules {
  public struct RuleError: LocalizedError, Equatable, Sendable {
    public let code: String
    public var errorDescription: String? { code }
    public init(_ code: String) { self.code = code }
  }

  private typealias Fields = [String: JSONValue]
  private static let minDay = "1900-01-01"
  private static let maxDay = "9999-12-31"
  private static let minOrdinal = ordinal(minDay)!
  private static let maxOrdinal = ordinal(maxDay)!
  private static let secondsPerDay = 86_400.0
  private static let recurrenceFields = ["repeatInterval", "repeatWeekdays", "repeatUntil", "excludedDays"]
  private static let identityFields = ["seriesId", "occurrenceDay", "excludedDays"]
  private static let weekdayLabels: Set<String> = ["1", "2", "3", "4", "5", "6", "7"]
  private static let titleWhitespace = CharacterSet(charactersIn:
    "\t\n\u{0B}\u{0C}\r \u{A0}\u{1680}\u{2000}\u{2001}\u{2002}\u{2003}\u{2004}\u{2005}\u{2006}\u{2007}\u{2008}\u{2009}\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}")

  public static func isRepeating(_ data: [String: JSONValue]) -> Bool {
    !hasText(data["seriesId"]) && data["repeat"] != nil && data["repeat"] != .string("none")
  }

  public static func validate(_ data: [String: JSONValue]) throws {
    guard let title = data["title"]?.stringValue, !title.trimmingCharacters(in: titleWhitespace).isEmpty
    else { throw RuleError("REQUIRED:title") }
    for (field, limit) in [("title", 200), ("location", 300), ("note", 10_000)] {
      if (data[field]?.stringValue?.utf16.count ?? 0) > limit { throw RuleError("TOO_LONG:" + field) }
    }
    for field in ["startDay", "endDay", "repeatUntil", "occurrenceDay"] {
      if let value = data[field], value.stringValue.flatMap(ordinal) == nil {
        throw RuleError("INVALID_DATE:" + field)
      }
    }
    guard let startDay = data["startDay"]?.stringValue else { throw RuleError("REQUIRED:startDay") }
    let endDay = data["endDay"]?.stringValue
    if let endDay, endDay < startDay { throw RuleError("CALENDAR_INVALID_DATE_ORDER") }
    let allDay = data["allDay"] == .bool(true)
    let startTime = data["startTime"]?.stringValue
    let endTime = data["endTime"]?.stringValue
    if allDay, data["startTime"] != nil || data["endTime"] != nil {
      throw RuleError("CALENDAR_ALL_DAY_HAS_TIME")
    }
    if !allDay, !(startTime.map(validTime) ?? false) { throw RuleError("INVALID_TIME:startTime") }
    if data["endTime"] != nil, !(endTime.map(validTime) ?? false) { throw RuleError("INVALID_TIME:endTime") }
    if let startTime, let endTime, endDay == nil || endDay == startDay, endTime <= startTime {
      throw RuleError("CALENDAR_INVALID_TIME_ORDER")
    }

    let hasSeries = hasText(data["seriesId"])
    guard hasSeries == hasText(data["occurrenceDay"]) else { throw RuleError("CALENDAR_INVALID_OCCURRENCE") }
    if !isRepeating(data) {
      if recurrenceFields.contains(where: { data[$0] != nil }) || (hasSeries && data["repeat"] != nil) {
        throw RuleError("CALENDAR_INVALID_REPEAT")
      }
      return
    }
    if let interval = data["repeatInterval"], repeatInterval(interval) == nil {
      throw RuleError("INVALID_NUMBER:repeatInterval")
    }
    if let weekdays = data["repeatWeekdays"] {
      let days = strings(weekdays)
      guard data["repeat"] == .string("weekly"), let days, !days.isEmpty,
        days.allSatisfy(weekdayLabels.contains), Set(days).count == days.count
      else { throw RuleError("CALENDAR_INVALID_WEEKDAYS") }
    }
    if let until = data["repeatUntil"]?.stringValue, until < startDay {
      throw RuleError("CALENDAR_INVALID_REPEAT_UNTIL")
    }
    if let excluded = data["excludedDays"] {
      guard let days = strings(excluded), days.allSatisfy({ ordinal($0) != nil })
      else { throw RuleError("INVALID_DATE:excludedDays") }
      if days.count > 1000 { throw RuleError("INVALID_FIELD:excludedDays") }
    }
  }

  public static func isCalendarOccurrence(_ data: [String: JSONValue], day: String) -> Bool {
    !(data["excludedDays"]?.strings.contains(day) ?? false) && isNominalOccurrence(data, day: day)
  }

  public static func expand(events: [Record], rangeStart: String, rangeEnd: String) -> [CalendarOccurrence] {
    guard let from = ordinal(rangeStart), let until = ordinal(rangeEnd), from <= until else { return [] }
    let roots = Dictionary(events.filter { !$0.deleted && !hasText($0.data["seriesId"]) }.map { ($0.id, $0) },
      uniquingKeysWith: { _, last in last })
    var overrides: [String: [String: Record]] = [:]
    for row in events where !row.deleted {
      let seriesId = row.text("seriesId")
      let day = row.text("occurrenceDay")
      guard let root = roots[seriesId], !seriesId.isEmpty, isCalendarOccurrence(root.data, day: day) else { continue }
      if let prior = overrides[seriesId]?[day], !precedes(row.id, prior.id) { continue }
      overrides[seriesId, default: [:]][day] = row
    }

    var result: [CalendarOccurrence] = []
    func append(_ row: Record, start: Int, span: Int, occurrenceDay: String, seriesId: String?) {
      let allDay = row.flag("allDay")
      let last = start + span
      let visibleEnd = !allDay && last > start && row.text("endTime") == "00:00" ? last - 1 : last
      let firstSlice = max(from, start)
      let lastSlice = min(until, visibleEnd)
      guard firstSlice <= lastSlice else { return }
      let startDay = dayString(start)
      let endDay = dayString(min(last, maxOrdinal))
      for day in firstSlice...lastSlice {
        result.append(CalendarOccurrence(sourceId: row.id, seriesId: seriesId, occurrenceDay: occurrenceDay,
          startDay: startDay, endDay: endDay, day: dayString(day), allDay: allDay,
          startTime: allDay ? nil : (day == start ? row.data["startTime"]?.stringValue : "00:00"),
          endTime: allDay ? nil : (day == last ? row.data["endTime"]?.stringValue : "24:00"),
          isOverride: hasText(row.data["seriesId"]), data: row.data))
      }
    }

    for root in roots.values {
      let data = root.data
      let first = root.text("startDay")
      guard let start = ordinal(first), let length = span(data, start: start) else { continue }
      if !isRepeating(data) {
        append(root, start: start, span: length, occurrenceDay: first, seriesId: nil)
        continue
      }
      guard let recurrence = Recurrence(data) else { continue }
      let exclusions = Set(data["excludedDays"]?.strings ?? [])
      var next = recurrence.next(from - length)
      while let start = next, start <= until {
        let day = dayString(start)
        if !exclusions.contains(day), overrides[root.id]?[day] == nil {
          append(root, start: start, span: length, occurrenceDay: day, seriesId: root.id)
        }
        next = recurrence.next(start + 1)
      }
    }
    // Moved overrides are clipped against their actual dates, independent of the original date.
    for (seriesId, days) in overrides {
      for (day, row) in days {
        if let start = ordinal(row.text("startDay")), let length = span(row.data, start: start) {
          append(row, start: start, span: length, occurrenceDay: day, seriesId: seriesId)
        }
      }
    }
    return result.sorted { a, b in
      if a.day != b.day { return a.day < b.day }
      if a.allDay != b.allDay { return a.allDay }
      let leftStart = a.startTime ?? ""
      let rightStart = b.startTime ?? ""
      if leftStart != rightStart { return leftStart < rightStart }
      if !a.sourceId.utf16.elementsEqual(b.sourceId.utf16) { return precedes(a.sourceId, b.sourceId) }
      return a.occurrenceDay < b.occurrenceDay
    }
  }

  public static func planEditOccurrence(
    events: [Record], target: CalendarOccurrenceTarget, scope: CalendarEditScope,
    changes: [String: JSONValue], newId: String? = nil
  ) throws -> [CalendarWrite] {
    let (root, override, overrides) = try liveTarget(events, target: target)
    if let field = identityFields.first(where: { changes[$0] != nil }) {
      throw RuleError("INVALID_FIELD:" + field)
    }
    let day = target.occurrenceDay
    guard target.seriesId != nil else { return patch(root, to: try edited(root.data, changes: changes)) }
    let nominal = try occurrenceData(root.data, startDay: day)

    if scope == .single {
      var base = override?.data ?? standalone(nominal)
      base["seriesId"] = .string(root.id)
      base["occurrenceDay"] = .string(day)
      let next = try edited(base, changes: changes)
      guard !fieldPatch(base, next).isEmpty else { return [] }
      if let override { return patch(override, to: next) }
      return [try add(events, id: newId, data: next)]
    }

    let split = scope == .following && !firstOccurrence(root.data, day: day)
    let next = try edited(nominal, changes: changes, anchor: split ? day : root.text("startDay"))
    if split && fieldPatch(nominal, next).isEmpty { return [] }
    let updated = try split ? splitData(root.data, next: next, cutoff: day)
      : withExclusions(next, days: root.data["excludedDays"]?.strings ?? [])
    if !split {
      let detached = overrides.flatMap { row in
        isCalendarOccurrence(updated, day: row.text("occurrenceDay")) ? [] : patch(row, to: standalone(row.data))
      }
      return try atomic(detached + patch(root, to: updated))
    }

    let addition = try add(events, id: newId, data: updated)
    let future = overrides.filter { $0.text("occurrenceDay") >= day }
    let moved = future.flatMap { row in
      guard isCalendarOccurrence(updated, day: row.text("occurrenceDay")) else {
        return patch(row, to: standalone(row.data))
      }
      var data = row.data
      data["seriesId"] = .string(addition.id)
      return patch(row, to: data)
    }
    return try atomic([addition] + moved + truncated(root, at: day))
  }

  public static func planDeleteOccurrence(
    events: [Record], target: CalendarOccurrenceTarget, scope: CalendarEditScope
  ) throws -> [CalendarWrite] {
    let (root, override, overrides) = try liveTarget(events, target: target)
    let day = target.occurrenceDay
    if target.seriesId == nil || scope == .all || (scope == .following && firstOccurrence(root.data, day: day)) {
      return try atomic(overrides.map(remove) + [remove(root)])
    }
    if scope == .following {
      let future = overrides.filter { $0.text("occurrenceDay") >= day }
      return try atomic(future.map(remove) + truncated(root, at: day))
    }
    let updated = try withExclusions(root.data, days: (root.data["excludedDays"]?.strings ?? []) + [day])
    return (override.map { [remove($0)] } ?? []) + patch(root, to: updated)
  }

  /// Visible timer segments for a Shanghai calendar day. Untimed and manual durations have no interval.
  public static func practiceIntervals(sessions: [Record], day: String, now: Date) -> [PracticeInterval] {
    guard ordinal(day) != nil, let bounds = CivilDay.shanghaiBounds(day) else { return [] }
    var intervals: [PracticeInterval] = []
    for session in sessions where !session.deleted {
      for (index, interval) in TimeMath.intervals(session, now: now).enumerated() {
        let start = max(bounds.start, interval.start)
        let end = min(bounds.end, interval.end)
        guard end > start else { continue }
        let startMinutes = min(1439, Int(floor(start.timeIntervalSince(bounds.start) / 60)))
        let endMinutes = end == bounds.end ? 1440
          : min(1440, max(startMinutes + 1, Int(ceil(end.timeIntervalSince(bounds.start) / 60))))
        intervals.append(PracticeInterval(id: "\(session.id):\(index)", sessionId: session.id,
          startMinutes: startMinutes, endMinutes: endMinutes,
          running: session.text("status") == "running" && interval.end == now))
      }
    }
    return intervals.sorted {
      ($0.startMinutes, $0.endMinutes) < ($1.startMinutes, $1.endMinutes)
    }
  }

  // MARK: - Civil recurrence

  private static func ordinal(_ day: String) -> Int? {
    guard day >= minDay, day <= maxDay, let date = CivilDay.date(day) else { return nil }
    return Int(date.timeIntervalSince1970 / secondsPerDay)
  }

  private static func date(_ ordinal: Int) -> Date {
    Date(timeIntervalSince1970: Double(ordinal) * secondsPerDay)
  }

  private static func dayString(_ ordinal: Int) -> String { CivilDay.label(date(ordinal)) }

  private static func weekday(_ day: Int) -> Int { ((day + 3) % 7 + 7) % 7 }

  private static func repeatInterval(_ value: JSONValue) -> Int? {
    guard let number = value.numberValue, (1...365).contains(number) else { return nil }
    return Int(exactly: number)
  }

  private struct Recurrence {
    let first: Int
    let last: Int
    let interval: Int
    let kind: String
    let weekdays: [Int]

    init?(_ data: Fields) {
      guard let first = data["startDay"]?.stringValue.flatMap(ordinal) else { return nil }
      self.first = first
      if let until = data["repeatUntil"] {
        guard let end = until.stringValue.flatMap(ordinal) else { return nil }
        last = end
      } else {
        last = maxOrdinal
      }
      if let value = data["repeatInterval"] {
        guard let step = repeatInterval(value) else { return nil }
        interval = step
      } else {
        interval = 1
      }
      kind = data["repeat"]?.stringValue ?? "none"
      let days = data["repeatWeekdays"]?.strings.compactMap(Int.init).filter { (1...7).contains($0) } ?? []
      weekdays = days.isEmpty ? [weekday(first)] : days.map { $0 - 1 }
    }

    func next(_ lowerBound: Int) -> Int? {
      let from = max(first, lowerBound)
      guard from <= last else { return nil }
      let next: Int
      switch kind {
      case "daily":
        next = first + (from - first + interval - 1) / interval * interval
      case "weekly":
        let anchor = first - weekday(first)
        let step = 7 * interval
        let week = anchor + (from - anchor) / step * step
        guard let earliest = weekdays.map({ day in week + day >= from ? week + day : week + step + day }).min()
        else { return nil }
        next = earliest
      case "monthly", "yearly":
        guard let occurrence = SolarOccurrence.next(from: date(first), onOrAfter: date(from),
          unit: kind == "monthly" ? "month" : "year", interval: interval, calendar: CivilDay.utc)
        else { return nil }
        next = Int(occurrence.timeIntervalSince1970 / secondsPerDay)
      default:
        return from == first ? first : nil
      }
      return next <= last ? next : nil
    }
  }

  private static func isNominalOccurrence(_ data: Fields, day: String) -> Bool {
    guard isRepeating(data), let number = ordinal(day) else { return false }
    return Recurrence(data)?.next(number) == number
  }

  private static func span(_ data: Fields, start: Int) -> Int? {
    guard let end = data["endDay"] else { return 0 }
    return end.stringValue.flatMap(ordinal).map { $0 - start }
  }

  private static func validTime(_ time: String) -> Bool {
    time.range(of: #"\A(?:[01][0-9]|2[0-3]):[0-5][0-9]\z"#, options: .regularExpression) != nil
  }

  private static func hasText(_ value: JSONValue?) -> Bool {
    value?.stringValue?.isEmpty == false
  }

  private static func strings(_ value: JSONValue) -> [String]? {
    guard case .array(let elements) = value else { return nil }
    let values = elements.compactMap(\.stringValue)
    return values.count == elements.count ? values : nil
  }

  private static func precedes(_ lhs: String, _ rhs: String) -> Bool {
    lhs.utf16.lexicographicallyPrecedes(rhs.utf16)
  }

  // MARK: - Write planning

  private static func liveTarget(_ events: [Record], target: CalendarOccurrenceTarget) throws
    -> (root: Record, override: Record?, overrides: [Record])
  {
    let active = events.filter { !$0.deleted }
    guard let root = active.first(where: { $0.id == (target.seriesId ?? target.sourceId) && !hasText($0.data["seriesId"]) })
    else { throw RuleError("CALENDAR_OCCURRENCE_NOT_FOUND") }
    let overrides = active.filter { $0.text("seriesId") == root.id }.sorted { precedes($0.id, $1.id) }
    let override = overrides.first { $0.text("occurrenceDay") == target.occurrenceDay }
    let exists = target.seriesId != nil
      ? isCalendarOccurrence(root.data, day: target.occurrenceDay) && (override?.id ?? root.id) == target.sourceId
      : !isRepeating(root.data) && root.text("startDay") == target.occurrenceDay
    guard exists else { throw RuleError("CALENDAR_OCCURRENCE_NOT_FOUND") }
    return (root, override, overrides)
  }

  private static func fieldPatch(_ base: Fields, _ next: Fields) -> Fields {
    func equal(_ a: JSONValue, _ b: JSONValue) -> Bool {
      switch (a, b) {
      case (.string(let left), .string(let right)):
        return left.utf16.elementsEqual(right.utf16)
      case (.array(let left), .array(let right)):
        return left.count == right.count && zip(left, right).allSatisfy { equal($0, $1) }
      default: return a == b
      }
    }
    var patch: Fields = [:]
    for key in Set(base.keys).union(next.keys) {
      let value = next[key] ?? .null
      if !equal(base[key] ?? .null, value) { patch[key] = value }
    }
    return patch
  }

  private static func patch(_ event: Record, to data: Fields) -> [CalendarWrite] {
    let changes = fieldPatch(event.data, data)
    return changes.isEmpty ? [] : [
      CalendarWrite(type: "calendarEvent", id: event.id, baseVersion: event.version, action: .patch, data: changes)
    ]
  }

  private static func remove(_ event: Record) -> CalendarWrite {
    CalendarWrite(type: "calendarEvent", id: event.id, baseVersion: event.version, action: .delete)
  }

  private static func add(_ events: [Record], id: String?, data: Fields) throws -> CalendarWrite {
    guard let id, !id.isEmpty, !events.contains(where: { $0.id.lowercased() == id.lowercased() })
    else { throw RuleError("CALENDAR_NEW_ID_REQUIRED") }
    return CalendarWrite(type: "calendarEvent", id: id, baseVersion: 0, action: .put, data: data)
  }

  private static func atomic(_ writes: [CalendarWrite]) throws -> [CalendarWrite] {
    guard writes.count <= BatchCommand.maximum else { throw RuleError("CALENDAR_BATCH_TOO_LARGE") }
    return writes
  }

  private static func shiftedDay(_ start: Int, by offset: Int) throws -> String {
    let shifted = start + offset
    guard (minOrdinal...maxOrdinal).contains(shifted) else { throw RuleError("CALENDAR_INVALID_DATE_ORDER") }
    return dayString(shifted)
  }

  private static func occurrenceData(_ event: Fields, startDay: String) throws -> Fields {
    guard let start = event["startDay"]?.stringValue.flatMap(ordinal), let replacement = ordinal(startDay),
      let duration = span(event, start: start) else { throw RuleError("CALENDAR_INVALID_DATE_ORDER") }
    var next = event
    next["startDay"] = .string(startDay)
    if event["endDay"] != nil { next["endDay"] = .string(try shiftedDay(replacement, by: duration)) }
    return next
  }

  private static func standalone(_ event: Fields) -> Fields {
    var data = event
    for field in ["seriesId", "occurrenceDay", "repeat"] + recurrenceFields { data[field] = nil }
    return data
  }

  private static func edited(_ base: Fields, changes: Fields, anchor: String? = nil) throws -> Fields {
    guard let original = base["startDay"]?.stringValue.flatMap(ordinal),
      let anchor = anchor == nil ? original : anchor.flatMap(ordinal),
      let duration = span(base, start: original)
    else { throw RuleError("CALENDAR_INVALID_DATE_ORDER") }
    var delta = 0
    if let start = changes["startDay"] {
      guard let moved = start.stringValue.flatMap(ordinal) else { throw RuleError("INVALID_DATE:startDay") }
      delta = moved - original
    }
    var next = base
    for (key, value) in changes where key != "startDay" && key != "endDay" {
      next[key] = value == .null ? nil : value
    }
    next["startDay"] = .string(try shiftedDay(anchor, by: delta))
    if changes["endDay"] == .null {
      next["endDay"] = nil
    } else if let end = changes["endDay"] {
      guard let moved = end.stringValue.flatMap(ordinal) else { throw RuleError("INVALID_DATE:endDay") }
      next["endDay"] = .string(try shiftedDay(moved, by: anchor - original))
    } else if base["endDay"] != nil {
      next["endDay"] = .string(try shiftedDay(anchor + delta, by: duration))
    }

    if changes["allDay"] == .bool(true) {
      if changes["startTime"] == nil { next["startTime"] = nil }
      if changes["endTime"] == nil { next["endTime"] = nil }
    }
    if !hasText(next["seriesId"]), !isRepeating(next) {
      for field in recurrenceFields where field == "excludedDays" || changes[field] == nil {
        next[field] = nil
      }
    }
    if next["repeat"] != .string("weekly"), changes["repeatWeekdays"] == nil { next["repeatWeekdays"] = nil }
    try validate(next)
    return next
  }

  private static func firstOccurrence(_ root: Fields, day: String) -> Bool {
    guard let recurrence = Recurrence(root), let day = ordinal(day) else { return false }
    return recurrence.next(recurrence.first) == day
  }

  private static func withExclusions(_ data: Fields, days: [String]) throws -> Fields {
    var next = data
    let recurrence = isRepeating(data) ? Recurrence(data) : nil
    let relevant = Set(days).filter { day in
      guard let number = ordinal(day) else { return false }
      return recurrence?.next(number) == number
    }.sorted()
    next["excludedDays"] = relevant.isEmpty ? nil : .array(relevant.map(JSONValue.string))
    try validate(next)
    return next
  }

  private static func truncated(_ root: Record, at day: String) throws -> [CalendarWrite] {
    guard let cutoff = ordinal(day) else { throw RuleError("CALENDAR_INVALID_DATE_ORDER") }
    var data = root.data
    data["repeatUntil"] = .string(try shiftedDay(cutoff, by: -1))
    return patch(root, to: try withExclusions(data, days: root.data["excludedDays"]?.strings ?? []))
  }

  private static func splitData(_ root: Fields, next: Fields, cutoff: String) throws -> Fields {
    var updated = next
    var exclusions = (root["excludedDays"]?.strings ?? []).filter { $0 >= cutoff }
    let kind = root["repeat"]?.stringValue
    let interval = root["repeatInterval"]?.numberValue ?? 1
    if next["startDay"] == .string(cutoff), root["repeat"] == next["repeat"],
      interval == (next["repeatInterval"]?.numberValue ?? 1), kind == "monthly" || kind == "yearly",
      let recurrence = Recurrence(root), let split = ordinal(cutoff)
    {
      // A clamped occurrence cannot encode the original anchor. Mask any earlier dates in the new series.
      let calendar = CivilDay.utc
      let anchorDay = calendar.component(.day, from: date(recurrence.first))
      let months = recurrence.interval * (kind == "monthly" ? 1 : 12)
      var occurrence = split
      var month = date(split)
      while calendar.component(.day, from: date(occurrence)) != anchorDay {
        guard let firstOfMonth = calendar.dateInterval(of: .month, for: month)?.start,
          let previous = calendar.date(byAdding: .month, value: -months, to: firstOfMonth),
          let prior = recurrence.next(Int(previous.timeIntervalSince1970 / secondsPerDay)), prior < occurrence
        else { throw RuleError("CALENDAR_INVALID_DATE_ORDER") }
        month = previous
        occurrence = prior
        exclusions.append(dayString(prior))
      }
      if occurrence != split { updated = try occurrenceData(next, startDay: dayString(occurrence)) }
    }
    return try withExclusions(updated, days: exclusions)
  }
}
