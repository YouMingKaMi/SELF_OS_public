import Foundation

public struct PomodoroRecord: Decodable, Equatable, Sendable {
  public let id: String
  public let day: String
  public let startedAt: String?
  public let endedAt: String?
  public let title: String
  public let domainId: String?
  public let activityId: String?
  public let chainIndex: Int
  public let chainLength: Int
}

public struct PomodoroLiveState: Decodable, Equatable, Sendable {
  public enum State: String, Decodable, Sendable {
    case idle, resting, running
  }

  public let state: State
  public let sessionId: String?
  public let completedInChain: Int
  public let nextPosition: Int?
  public let restEndsAt: Int?
  public let chainPosition: Int?
  public let pendingCompletion: Bool?
}

public struct PomodoroSummary: Decodable, Equatable, Sendable {
  public let dailyCounts: [String: Int]
  public let dailyMaxStreak: [String: Int]
  public let totalCompleted: Int
  public let bestDayCount: Int
  public let bestDay: String?
  public let maxStreak: Int
  public let records: [PomodoroRecord]
  public let live: PomodoroLiveState
}

public enum PomodoroStats {
  public static let pomodoroBreakWindowMs = 30 * 60_000
  private static let durationMs = Int(TimeMath.pomodoroSeconds * 1000)
  private static let iso = Date.ISO8601FormatStyle()
  private static let fractionalISO = Date.ISO8601FormatStyle(includingFractionalSeconds: true)

  private static func milliseconds(_ date: Date) -> Int {
    Int((date.timeIntervalSince1970 * 1000).rounded())
  }

  private static func date(_ milliseconds: Int) -> Date {
    Date(timeIntervalSince1970: Double(milliseconds) / 1000)
  }

  private static func instant(_ value: String?) -> Int? {
    guard let value, value.wholeMatch(
      of: #/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/#
    ) != nil else { return nil }
    // Date.parse on the web keeps only the first three fractional digits.
    let timestamp = value.replacingOccurrences(
      of: #"(\.\d{3})\d+"#, with: "$1", options: .regularExpression)
    return ((try? fractionalISO.parse(timestamp)) ?? (try? iso.parse(timestamp))).map(milliseconds)
  }

  private struct Timing {
    let session: Record
    let pomodoro: Bool
    let active: Bool
    let complete: Bool
    let longPause: Bool
    let pendingCompletion: Bool
    let start: Int?
    let end: Int?
  }

  private static func timing(_ session: Record, now: Int) -> Timing {
    let data = session.data
    let status = session.text("status")
    let pomodoro = TimeMath.isPomodoro(session)
    let active = status == "running" || status == "paused"
    var closedMs = 0
    var firstStart: Int?
    var lastEnd: Int?
    var longPause = false
    for segment in data["segments"]?.stringsValue ?? [] {
      if pomodoro && closedMs >= durationMs { break }
      let parts = segment.split(separator: "/", omittingEmptySubsequences: false)
      guard parts.count == 2, let start = instant(String(parts[0])),
        let end = instant(String(parts[1])), end > start else { continue }
      if firstStart == nil { firstStart = start }
      if let lastEnd, start - lastEnd > pomodoroBreakWindowMs { longPause = true }
      let cappedEnd = pomodoro ? min(end, start + durationMs - closedMs) : end
      lastEnd = cappedEnd
      closedMs += cappedEnd - start
    }
    let runningSince = status == "running" ? instant(data["runningSince"]?.stringValue) : nil
    let resumedAt = status == "paused" ? now : runningSince
    if let lastEnd, let resumedAt, resumedAt - lastEnd > pomodoroBreakWindowMs {
      longPause = true
    }
    let recorded = data["elapsedSeconds"]?.numberValue.flatMap { $0.isFinite && $0 >= 0 ? $0 : nil }
    let fullDuration = recorded.map { $0 >= TimeMath.pomodoroSeconds } ?? (closedMs >= durationMs)
    // Use the same millisecond start for the timeline and the existing deadline formula.
    let remainingMs = Int((max(0, TimeMath.pomodoroSeconds - (recorded ?? 0)) * 1000).rounded())
    let pendingCompletion = pomodoro && (runningSince.map { now >= $0 + remainingMs } ?? false)
    return Timing(
      session: session, pomodoro: pomodoro, active: active,
      complete: pomodoro && status == "finished" && session.text("pomodoroPauseLimit") != "expired" && fullDuration,
      longPause: longPause,
      pendingCompletion: pendingCompletion,
      start: firstStart ?? instant(data["startedAt"]?.stringValue),
      end: active ? now : lastEnd ?? instant(data["endedAt"]?.stringValue))
  }

  public static func summarize(
    _ sessions: [Record], now: Date, timezone: TimeZone = TimeZone(identifier: "Asia/Shanghai")!
  ) -> PomodoroSummary {
    let nowMs = milliseconds(now)
    let dayFormat = Date.ISO8601FormatStyle(timeZone: timezone)
      .year().month().day().dateSeparator(.dash)
    let iso = ISO8601DateFormatter()
    iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    var history: [(session: Record, day: String, start: Int?, end: Int?, chain: Int?, chainIndex: Int)] = []
    var chainLengths: [Int] = []
    let ordered = sessions
      .filter { !$0.flag("manual") && $0.text("status") != "cancelled" }
      .map { timing($0, now: nowMs) }
      .sorted { ($0.start ?? Int.min) < ($1.start ?? Int.min) }

    var previousEnd: Int?
    var previousChain: Int?
    var furthestEnd = Int.min
    var hasActive = false
    var live = PomodoroLiveState(
      state: .idle, sessionId: nil, completedInChain: 0, nextPosition: 1,
      restEndsAt: nil, chainPosition: nil, pendingCompletion: nil)
    for entry in ordered {
      let session = entry.session
      let start = entry.start
      let end = entry.end
      let timed = if let start, let end { start <= end } else { false }
      var chain: Int?
      if timed, let start, let previousEnd, start >= furthestEnd,
        start - previousEnd <= pomodoroBreakWindowMs, !entry.longPause {
        chain = previousChain
      }
      if entry.active {
        hasActive = true
        if entry.pomodoro {
          let completedInChain = chain.map { chainLengths[$0] } ?? 0
          live = PomodoroLiveState(
            state: .running, sessionId: session.id, completedInChain: completedInChain, nextPosition: nil,
            restEndsAt: nil, chainPosition: completedInChain + 1,
            pendingCompletion: entry.pendingCompletion)
        }
      }
      if entry.complete {
        let savedDay = session.text("day")
        if let day = end.map({ dayFormat.format(date($0)) }) ??
          (CivilDay.date(savedDay) == nil ? nil : savedDay) {
          if timed {
            let index = chain ?? chainLengths.count
            if chain == nil { chainLengths.append(0) }
            chainLengths[index] += 1
            chain = index
          }
          history.append((session, day, start, end, chain, chain.map { chainLengths[$0] } ?? 1))
        }
      }
      if timed, let end {
        // An earlier offline session can still overlap after a shorter one has ended.
        furthestEnd = max(furthestEnd, end)
        previousEnd = end
        previousChain = entry.complete ? chain : nil
      }
    }

    var dailyCounts: [String: Int] = [:]
    var dailyMaxStreak: [String: Int] = [:]
    var bestDayCount = 0
    var bestDay: String?
    var maxStreak = 0
    let records = history.sorted { ($0.day, $0.end ?? Int.min) > ($1.day, $1.end ?? Int.min) }
      .map { item in
        dailyCounts[item.day, default: 0] += 1
        dailyMaxStreak[item.day] = max(dailyMaxStreak[item.day, default: 0], item.chainIndex)
        maxStreak = max(maxStreak, item.chainIndex)
        let count = dailyCounts[item.day, default: 0]
        if count > bestDayCount {
          bestDayCount = count
          bestDay = item.day
        }
        return PomodoroRecord(
          id: item.session.id, day: item.day,
          startedAt: item.start.map { iso.string(from: date($0)) },
          endedAt: item.end.map { iso.string(from: date($0)) },
          title: item.session.data["title"]?.stringValue ?? "",
          domainId: item.session.data["domainId"]?.stringValue,
          activityId: item.session.data["activityId"]?.stringValue,
          chainIndex: item.chainIndex, chainLength: item.chain.map { chainLengths[$0] } ?? 1)
      }

    if !hasActive, let previousChain, let previousEnd, nowMs >= previousEnd,
      nowMs - previousEnd <= pomodoroBreakWindowMs {
      let completedInChain = chainLengths[previousChain]
      live = PomodoroLiveState(
        state: .resting, sessionId: nil, completedInChain: completedInChain, nextPosition: completedInChain + 1,
        restEndsAt: previousEnd + pomodoroBreakWindowMs, chainPosition: nil, pendingCompletion: nil)
    }
    return PomodoroSummary(
      dailyCounts: dailyCounts, dailyMaxStreak: dailyMaxStreak, totalCompleted: records.count,
      bestDayCount: bestDayCount, bestDay: bestDay, maxStreak: maxStreak, records: records, live: live)
  }
}
