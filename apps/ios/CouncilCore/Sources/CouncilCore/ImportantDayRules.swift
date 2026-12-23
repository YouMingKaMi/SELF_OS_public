import Foundation

/// Important-day occurrence rules: lunar dates resolve through the Chinese calendar.
public enum DayRule {
  public static var solar: Calendar { CalendarDays.calendar }
  public static var lunar: Calendar {
    var c = Calendar(identifier: .chinese)
    c.timeZone = solar.timeZone
    return c
  }
  public static func date(_ record: Record) -> Date? {
    if record.text("calendar") == "lunar" {
      return lunarDate(
        year: Int(record.number("lunarYear")), month: Int(record.number("lunarMonth")),
        day: Int(record.number("lunarDay")), leap: record.flag("leap"))
    }
    return CalendarDays.date(record.text("date"))
  }
  public static func next(_ record: Record, from: Date = Date()) -> Date? {
    guard let initial = date(record) else { return nil }
    let today = solar.startOfDay(for: from)
    if initial >= today { return initial }
    if record.text("repeat", "once") == "once" { return nil }
    let unit =
      ["weekly": "week", "monthly": "month", "yearly": "year"][record.text("repeat")]
      ?? record.text("intervalUnit", "day")
    let step = record.text("repeat") == "custom" ? max(1, Int(record.number("interval"))) : 1
    if record.text("calendar") != "lunar" || unit == "day" || unit == "week" {
      return SolarOccurrence.next(from: initial, onOrAfter: today, unit: unit, interval: step, calendar: solar)
    }
    let anchorDay = Int(record.number("lunarDay"))
    if unit == "month" {
      guard var month = lunar.dateInterval(of: .month, for: initial)?.start else { return nil }
      let end = solar.date(from: DateComponents(year: 2101, month: 3, day: 1))!
      while month < end {
        guard let days = lunar.range(of: .day, in: .month, for: month)?.count,
              let candidate = lunar.date(byAdding: .day, value: min(anchorDay, days) - 1, to: month)
        else { return nil }
        if candidate >= today { return candidate }
        guard let following = lunar.date(byAdding: .month, value: step, to: month), following > month
        else { return nil }
        month = following
      }
      return nil
    }
    let firstYear = Int(record.number("lunarYear"))
    let start = firstYear + max(0, (solar.component(.year, from: today) - 1 - firstYear) / step) * step
    for year in stride(from: start, through: 2100, by: step) {
      guard let candidate = lunarDate(
        year: year, month: Int(record.number("lunarMonth")), day: anchorDay,
        leap: record.flag("leap"), clamp: true) else { continue }
      if candidate >= today { return candidate }
    }
    return nil
  }
  private static func lunarDate(year: Int, month: Int, day: Int, leap: Bool, clamp: Bool = false) -> Date? {
    guard (1900...2100).contains(year), (1...12).contains(month), (1...30).contains(day),
          let middle = solar.date(from: DateComponents(year: year, month: 7, day: 1))
    else { return nil }
    var parts = lunar.dateComponents([.era, .year], from: middle)
    parts.month = month
    parts.day = 1
    parts.isLeapMonth = leap
    guard let first = lunar.date(from: parts),
          let days = lunar.range(of: .day, in: .month, for: first)?.count,
          clamp || day <= days else { return nil }
    let actual = lunar.dateComponents([.era, .year, .month, .day], from: first)
    guard actual.era == parts.era, actual.year == parts.year,
          actual.month == month, actual.day == 1, actual.isLeapMonth == leap else { return nil }
    return lunar.date(byAdding: .day, value: min(day, days) - 1, to: first)
  }
  public static func daysUntil(_ record: Record, from: Date = Date()) -> Int? {
    guard let date = next(record, from: from) else { return nil }
    return solar.dateComponents([.day], from: solar.startOfDay(for: from), to: date).day
  }

  public struct Occurrence: Identifiable, Sendable {
    public let record: Record
    public let date: Date
    public let days: Int
    public var id: String { record.id }
  }

  /// The countdown is a projection. Crossing midnight must never delete or write a record.
  public static func agenda(_ records: [Record], from: Date) -> (
    upcoming: [Occurrence], ended: [Record], invalid: [Record]
  ) {
    let start = solar.startOfDay(for: from)
    var upcoming: [Occurrence] = []
    var ended: [(record: Record, date: Date)] = []
    var invalid: [Record] = []
    for record in records where !record.deleted {
      if let day = next(record, from: start), day >= start,
         let days = solar.dateComponents([.day], from: start, to: day).day {
        upcoming.append(Occurrence(record: record, date: day, days: days))
      } else if record.text("repeat", "once") == "once", let day = date(record), day < start {
        ended.append((record, day))
      } else {
        invalid.append(record)
      }
    }
    upcoming.sort { $0.date < $1.date }
    ended.sort { $0.date > $1.date }
    return (upcoming, ended.map(\.record), invalid)
  }
}
