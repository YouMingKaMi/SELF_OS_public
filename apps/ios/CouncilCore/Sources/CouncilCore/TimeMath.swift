import Foundation

public struct TimeSummary: Sendable {
  public let daily: [String: Double]
  public let overlapSeconds: Double
  public let manualSeconds: Double
  public let unlocatedSeconds: Double
  public var totalSeconds: Double { daily.values.reduce(0, +) }
}
public enum TimeMath {
  public static let pomodoroSeconds: Double = 25 * 60

  public static func isPomodoro(_ session: Record) -> Bool {
    session.text("timerMode") == "pomodoro" && !session.flag("manual")
  }

  public static func pomodoroDeadline(_ session: Record) -> Date? {
    guard isPomodoro(session), session.text("status") == "running",
      let start = instant(session.text("runningSince")) else { return nil }
    let remaining = max(0, pomodoroSeconds - recordedSeconds(session))
    return start.addingTimeInterval((remaining * 1000).rounded() / 1000)
  }

  /// First millisecond over the shared pause budget, reconstructed from the focus segments.
  public static func pomodoroPauseDeadline(_ session: Record) -> Date? {
    guard isPomodoro(session), session.text("pomodoroPauseLimit") == "enabled",
      session.text("status") == "paused" else { return nil }
    var lastEnd: Date?
    var pausedMs = 0.0
    for segment in session.data["segments"]?.strings ?? [] {
      let parts = segment.split(separator: "/", omittingEmptySubsequences: false)
      guard parts.count == 2, let start = instant(String(parts[0])),
        let end = instant(String(parts[1])), end >= start else { continue }
      if let lastEnd { pausedMs += max(0, (start.timeIntervalSince(lastEnd) * 1000).rounded()) }
      lastEnd = max(lastEnd ?? end, end)
    }
    guard let pausedAt = lastEnd ?? instant(session.text("startedAt")) else { return nil }
    let expiryMs = (pausedAt.timeIntervalSince1970 * 1000).rounded() + max(0, 300_001 - pausedMs)
    return Date(timeIntervalSince1970: expiryMs / 1000)
  }

  public static func nextPomodoroDeadline(_ session: Record) -> Date? {
    pomodoroDeadline(session) ?? pomodoroPauseDeadline(session)
  }

  private static func recordedSeconds(_ session: Record) -> Double {
    let elapsed = session.number("elapsedSeconds")
    return elapsed.isFinite ? max(0, elapsed) : 0
  }

  struct Interval {
    var start: Date
    var end: Date
  }
  private static func sessionTime(_ session: Record, now: Date)
    -> (ranges: [Interval], total: Double, manual: Double, unlocated: Double)
  {
    if session.text("status") == "cancelled" { return ([], 0, 0, 0) }
    let recorded = recordedSeconds(session)
    if session.flag("manual") { return ([], recorded, recorded, 0) }

    let limit = isPomodoro(session) ? pomodoroSeconds : .infinity
    var ranges: [Interval] = []
    var closed = 0.0
    for segment in session.data["segments"]?.strings ?? [] {
      if closed >= limit { break }
      let parts = segment.split(separator: "/")
      guard parts.count == 2, let start = instant(String(parts[0])),
        let end = instant(String(parts[1])), end > start else { continue }
      let available = limit - closed
      let cappedEnd = available.isFinite ? min(end, start.addingTimeInterval((available * 1000).rounded() / 1000)) : end
      ranges.append(Interval(start: start, end: cappedEnd))
      closed += cappedEnd.timeIntervalSince(start)
    }
    let remainder = min(recorded, limit) - closed
    let unlocated = remainder > 0.001 ? remainder : 0
    var running = 0.0
    if session.text("status") == "running", let start = instant(session.text("runningSince")) {
      var end = now
      if let deadline = pomodoroDeadline(session) {
        let available = max(0, limit - closed - unlocated)
        end = min(end, deadline, start.addingTimeInterval((available * 1000).rounded() / 1000))
      }
      if end > start {
        ranges.append(Interval(start: start, end: end))
        running = end.timeIntervalSince(start)
      }
    }
    return (ranges, min(limit, closed + unlocated + running), 0, unlocated)
  }
  private static let iso = Date.ISO8601FormatStyle.iso8601
  private static let fractionalISO = Date.ISO8601FormatStyle(includingFractionalSeconds: true)

  static func instant(_ timestamp: String) -> Date? {
    (try? fractionalISO.parse(timestamp)) ?? (try? iso.parse(timestamp))
  }

  static func intervals(_ session: Record, now: Date) -> [Interval] {
    sessionTime(session, now: now).ranges
  }

  static func latestActivity(_ session: Record, now: Date) -> Date? {
    guard session.text("status") != "cancelled" else { return nil }
    let time = sessionTime(session, now: now)
    let endpoints = time.ranges.map(\.end) + [
      instant(session.text("endedAt")), instant(session.text("startedAt")),
      instant(session.text("runningSince")),
    ].compactMap { $0 }
    if let latest = endpoints.lazy.filter({ $0 <= now }).max() { return latest }
    guard time.total > 0, let start = CivilDay.shanghaiBounds(session.text("day"))?.start,
      start <= now else { return nil }
    return start
  }

  public static func elapsed(_ session: Record, now: Date) -> Double {
    sessionTime(session, now: now).total
  }
  public static func summarize(
    _ sessions: [Record], now: Date, timezone: TimeZone = TimeZone(identifier: "Asia/Shanghai")!
  ) -> TimeSummary {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = timezone
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = timezone
    formatter.dateFormat = "yyyy-MM-dd"
    var ranges: [String: [Interval]] = [:]
    var daily: [String: Double] = [:]
    var manualSeconds = 0.0
    var unlocatedSeconds = 0.0
    for session in sessions {
      let time = sessionTime(session, now: now)
      let day = session.text("day")
      if time.manual + time.unlocated > 0,
         day.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil {
        daily[day, default: 0] += time.manual + time.unlocated
        manualSeconds += time.manual
        unlocatedSeconds += time.unlocated
      }
      for interval in time.ranges {
        var cursor = interval.start
        while cursor < interval.end {
          let boundary = min(
            interval.end,
            calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: cursor))!)
          ranges[formatter.string(from: cursor), default: []].append(
            Interval(start: cursor, end: boundary))
          cursor = boundary
        }
      }
    }
    var overlap = 0.0
    for (day, pieces) in ranges {
      let sorted = pieces.sorted { $0.start < $1.start }
      var union = 0.0
      var active: Interval?
      for value in sorted {
        if var prior = active {
          if value.start <= prior.end {
            prior.end = max(prior.end, value.end)
            active = prior
          } else {
            union += prior.end.timeIntervalSince(prior.start)
            active = value
          }
        } else {
          active = value
        }
      }
      if let active { union += active.end.timeIntervalSince(active.start) }
      overlap += pieces.reduce(0) { $0 + $1.end.timeIntervalSince($1.start) } - union
      daily[day, default: 0] += union
    }
    return TimeSummary(
      daily: daily, overlapSeconds: overlap, manualSeconds: manualSeconds,
      unlocatedSeconds: unlocatedSeconds)
  }
}
