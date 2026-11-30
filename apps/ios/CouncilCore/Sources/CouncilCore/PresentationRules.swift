import Foundation

public enum CalendarDays {
  public static var calendar: Calendar {
    var c = Calendar(identifier: .gregorian)
    c.timeZone = TimeZone(identifier: "Asia/Shanghai")!
    return c
  }
  public static func date(_ day: String) -> Date? {
    let parts = day.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3,
      let date = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    else { return nil }
    let c = calendar.dateComponents([.year, .month, .day], from: date)
    return c.year == parts[0] && c.month == parts[1] && c.day == parts[2] ? date : nil
  }
  public static func string(_ date: Date) -> String {
    let c = calendar.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
  }
  public static func monthDays(_ month: String) -> [String] {
    guard let first = date(month + "-01"),
      let range = calendar.range(of: .day, in: .month, for: first)
    else { return [] }
    return range.map { month + String(format: "-%02d", $0) }
  }
}
public enum TaskRules {
  public static func schedule(_ record: Record) -> Schedule {
    let kind = record.text("scheduleKind", "unscheduled")
    switch kind {
    case "day", "deadline": return Schedule(kind: kind, date: record.data["scheduleDate"]?.stringValue)
    case "range":
      return Schedule(
        kind: kind, start: record.data["scheduleStart"]?.stringValue,
        end: record.data["scheduleEnd"]?.stringValue)
    default: return Schedule(kind: kind)
    }
  }
  /// The entity fields for a plan: only the ones that belong to its kind.
  public static func fields(_ schedule: Schedule) -> [String: JSONValue] {
    var data: [String: JSONValue] = ["scheduleKind": .string(schedule.kind)]
    if ["day", "deadline"].contains(schedule.kind), let date = schedule.date {
      data["scheduleDate"] = .string(date)
    }
    if schedule.kind == "range", let start = schedule.start, let end = schedule.end {
      data["scheduleStart"] = .string(start)
      data["scheduleEnd"] = .string(end)
    }
    return data
  }
  /// Apply one user intent to a task as this device sees it and return the payload to save.
  public static func apply(
    _ action: String, to current: Record?, title: String? = nil, schedule: Schedule? = nil,
    now: String
  ) -> [String: JSONValue] {
    var data = current?.data ?? ["status": .string("pending"), "createdAt": .string(now)]
    if let title { data["title"] = .string(title.trimmingCharacters(in: .whitespacesAndNewlines)) }
    if let schedule = schedule ?? (current == nil ? Schedule(kind: "unscheduled") : nil) {
      for key in ["scheduleKind", "scheduleDate", "scheduleStart", "scheduleEnd"] { data[key] = nil }
      data.merge(fields(schedule)) { _, new in new }
    }
    switch action {
    case "complete":
      if data["status"] != .string("completed") { data["completedAt"] = .string(now) }
      data["status"] = .string("completed")
    case "discard": data["status"] = .string("discarded")
    case "reopen": data["status"] = .string("pending")
    default: break
    }
    return data
  }
  public static func label(_ s: Schedule) -> String {
    switch s.kind {
    case "recent": return "近期完成"
    case "day": return s.date ?? "未定日期"
    case "deadline": return "截止 " + (s.date ?? "")
    case "range": return (s.start ?? "") + " — " + (s.end ?? "")
    default: return "未定日期"
    }
  }
  public static func completionDay(_ record: Record) -> String? {
    let text = record.text("completedAt")
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard let date = f.date(from: text) ?? ISO8601DateFormatter().date(from: text) else {
      return nil
    }
    return CalendarDays.string(date)
  }
  public static func inPeriod(_ record: Record, start: String, end: String) -> Bool {
    if record.text("status") == "completed", let day = completionDay(record) {
      return day >= start && day <= end
    }
    let s = schedule(record)
    switch s.kind {
    case "day", "deadline": return (s.date ?? "") >= start && (s.date ?? "") <= end
    case "range": return (s.start ?? "") <= end && (s.end ?? "") >= start
    default: return true
    }
  }
  public static func prerequisites(_ record: Record) -> [String] {
    record.data["prerequisiteIds"]?.strings ?? []
  }
  public static func blockers(_ record: Record, byID: [String: Record]) -> [String] {
    prerequisites(record).filter { byID[$0]?.text("status") != "completed" }
  }
  public static func isNext(_ record: Record, byID: [String: Record], day: String) -> Bool {
    guard record.text("status") == "pending", blockers(record, byID: byID).isEmpty else { return false }
    let s = schedule(record)
    switch s.kind {
    case "day": return s.date.map { $0 <= day } ?? false
    case "range": return s.start.map { $0 <= day } ?? false
    default: return true
    }
  }
  public static func reaches(_ start: String, target: String, byID: [String: Record]) -> Bool {
    var stack = [start]
    var seen = Set<String>()
    while let id = stack.popLast() {
      if id == target { return true }
      if seen.insert(id).inserted, let item = byID[id] {
        stack.append(contentsOf: prerequisites(item))
      }
    }
    return false
  }
  private static func validScheduleDay(_ day: String) -> Bool {
    guard day >= "1900-01-01", day <= "9999-12-31", let date = CalendarDays.date(day)
    else { return false }
    return CalendarDays.string(date) == day
  }

  public static func overdueDays(_ record: Record, day: String) -> Int {
    guard record.text("status") == "pending", validScheduleDay(day),
      let todayDate = CalendarDays.date(day)
    else { return 0 }
    let s = schedule(record)
    let dueText: String?
    switch s.kind {
    case "day", "deadline":
      dueText = s.date
    case "range":
      guard let start = s.start, let end = s.end, validScheduleDay(start), validScheduleDay(end),
        start <= end
      else { return 0 }
      dueText = end
    default:
      return 0
    }
    guard let dueText, validScheduleDay(dueText), dueText < day,
      let dueDate = CalendarDays.date(dueText),
      let days = CalendarDays.calendar.dateComponents([.day], from: dueDate, to: todayDate).day
    else { return 0 }
    return max(0, days)
  }

  public static func belongsToday(_ record: Record, day: String) -> Bool {
    guard record.text("status") == "pending", validScheduleDay(day) else { return false }
    let s = schedule(record)
    switch s.kind {
    case "day":
      guard let date = s.date, validScheduleDay(date) else { return false }
      return date <= day
    case "range":
      guard let start = s.start, let end = s.end else { return false }
      return validScheduleDay(start) && validScheduleDay(end) && start <= end && start <= day
    case "deadline":
      return s.date.map(validScheduleDay) ?? false
    case "recent":
      return true
    default:
      return false
    }
  }
}
public struct MetricSummary: Sendable {
  public let count: Int
  public let sum: Double
  public let average: Double?
  public let minimum: Double?
  public let maximum: Double?
}
public enum MetricRules {
  public static func value(_ candidates: [Record]) -> Double? {
    let values = Set(candidates.filter { !$0.deleted }.compactMap { row -> Double? in
      guard case .number(let value) = row.data["value"], value.isFinite else { return nil }
      return value
    })
    return values.count == 1 ? values.first : nil
  }
  public static func summary(_ logs: [Record]) -> MetricSummary {
    let days = Dictionary(grouping: logs) { $0.text("metricId") + ":" + $0.text("day") }
    let values = days.values.compactMap(value)
    let sum = values.reduce(0, +)
    return MetricSummary(
      count: values.count, sum: sum, average: values.isEmpty ? nil : sum / Double(values.count),
      minimum: values.min(), maximum: values.max())
  }
}
