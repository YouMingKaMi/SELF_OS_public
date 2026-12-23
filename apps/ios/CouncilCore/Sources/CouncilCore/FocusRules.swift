import Foundation

public struct FocusProgress: Sendable, Equatable {
  public let current: Double
  public let target: Double
  public var ratio: Double { target > 0 ? min(1, current / target) : 0 }
}

public struct ShortFocusProgress: Sendable, Equatable {
  public let acceptance: FocusProgress
  public let tasks: FocusProgress
  public var current: Double { acceptance.current + tasks.current }
  public var target: Double { acceptance.target + tasks.target }
  public var ratio: Double { FocusProgress(current: current, target: target).ratio }
}

public struct LongFocusProgress: Sendable, Equatable {
  public let period: String
  public let startDay: String
  public let throughDay: String
  public let unit: String
  private let progress: FocusProgress
  public var current: Double { progress.current }
  public var target: Double { progress.target }
  public var ratio: Double { progress.ratio }

  fileprivate init(period: String, startDay: String, throughDay: String, unit: String, progress: FocusProgress) {
    self.period = period
    self.startDay = startDay
    self.throughDay = throughDay
    self.unit = unit
    self.progress = progress
  }
}

public struct FocusHabitStats: Sendable, Equatable {
  public fileprivate(set) var currentStreak = 0
  public fileprivate(set) var annualBestStreak = 0
  public fileprivate(set) var annualCompletedDays = 0
  public fileprivate(set) var annualValue = 0.0
  public fileprivate(set) var lifetimeCompletedDays = 0
  public fileprivate(set) var lifetimeValue = 0.0
}

public struct AchievementProgress: Sendable, Equatable {
  private let progress: FocusProgress
  public var current: Double { progress.current }
  public var target: Double { progress.target }
  public var ratio: Double { progress.ratio }
  public let readyToClaim: Bool
  public let autoSynced: Bool
  public let sourceLabel: String

  fileprivate init(progress: FocusProgress, readyToClaim: Bool, autoSynced: Bool, sourceLabel: String) {
    self.progress = progress
    self.readyToClaim = readyToClaim
    self.autoSynced = autoSynced
    self.sourceLabel = sourceLabel
  }
}

public struct FocusTimeSummary: Sendable, Equatable {
  public let weekSeconds: Double
  public let monthSeconds: Double
  public let totalSeconds: Double
  /// The most recent recorded timer activity through now.
  public let latestProgressAt: Date?
}

public enum FocusRules {
  public static func focusPeriodStart(day: String, period: String) -> String {
    guard let date = CivilDay.date(day) else { return day }
    if period == "month" { return String(day.prefix(7)) + "-01" }
    let weekday = CivilDay.utc.component(.weekday, from: date)
    return CivilDay.label(date.addingTimeInterval(-Double((weekday + 5) % 7) * 86_400))
  }

  public static func acceptanceItems(_ record: Record) -> [(id: String, label: String)] {
    let ids = record.data["acceptanceIds"]?.strings ?? []
    return (record.data["acceptanceItems"]?.strings ?? []).enumerated().map { index, label in
      (index < ids.count ? ids[index] : "legacy:\(index)", label)
    }
  }

  public static func reconcileAcceptanceItems(
    _ items: [String], previous: Record? = nil, revision: Int = 1
  ) -> [String] {
    var byLabel: [Data: [String]] = [:]
    var reserved: Set<String> = []
    for (id, label) in previous.map(acceptanceItems) ?? [] {
      byLabel[Data(label.utf8), default: []].append(id)
      reserved.insert(id)
    }
    var used: [Data: Int] = [:]
    var serial = 0
    return items.map { label in
      let key = Data(label.utf8)
      let index = used[key, default: 0]
      if let ids = byLabel[key], index < ids.count {
        used[key] = index + 1
        return ids[index]
      }
      var id: String
      repeat {
        id = "acceptance-r\(revision):\(serial)"
        serial += 1
      } while reserved.contains(id)
      return id
    }
  }

  public static func shortProgress(focus: Record, tasks: [Record]) -> ShortFocusProgress {
    let items = acceptanceItems(focus)
    let checked = Set(focus.data["checkedAcceptanceIds"]?.strings ?? [])
    var linked: [String: Record] = [:]
    for task in tasks where !task.deleted && task.text("focusId") == focus.id && task.text("status") != "discarded" {
      linked[task.id] = task
    }
    return ShortFocusProgress(
      acceptance: FocusProgress(current: Double(items.filter { checked.contains($0.id) }.count),
        target: Double(items.count)),
      tasks: FocusProgress(current: Double(linked.values.filter { $0.text("status") == "completed" }.count),
        target: Double(linked.count)))
  }

  public static func longProgress(
    focus: Record, sessions: [Record], habits: [Record], habitRules: [Record], habitLogs: [Record],
    now: Date, period: String? = nil
  ) -> LongFocusProgress {
    let through = BusinessDate.day(now)
    let period = period ?? focus.text("cadencePeriod", "week")
    let from = focusPeriodStart(day: through, period: period)
    let unit = focus.text("cadenceUnit", "times")
    let current: Double
    if unit == "minutes" || unit == "hours" {
      let daily = dailySeconds(focusId: focus.id, sessions: sessions, now: now)
      current = sumSeconds(daily, from: from, through: through) / (unit == "hours" ? 3600 : 60)
    } else {
      let linked = Set(focus.data["habitIds"]?.strings ?? [])
      let days = HabitRules.recordedDays(habits: habits.filter { linked.contains($0.id) },
        rules: habitRules, logs: habitLogs, from: from, through: through)
      current = days.reduce(0) { total, row in total + (unit == "times" ? (row.complete ? 1 : 0) : row.value) }
    }
    return LongFocusProgress(period: period, startDay: from, throughDay: through, unit: unit,
      progress: FocusProgress(current: current, target: focus.number("cadenceTarget")))
  }

  public static func habitStats(
    habit: Record, habitRules: [Record], habitLogs: [Record], now: Date, year: String? = nil
  ) -> FocusHabitStats {
    let today = BusinessDate.day(now)
    let year = year ?? String(today.prefix(4))
    let startOfYear = CivilDay.date(year + "-01-01")
    let rows = HabitRules.recordedDays(habits: [habit], rules: habitRules, logs: habitLogs, from: "", through: today)
    var stats = FocusHabitStats()
    var streak = 0
    var previous: Date?
    for row in rows {
      let inYear = row.day.prefix(4) == year
      stats.lifetimeValue += row.value
      if inYear { stats.annualValue += row.value }
      guard row.complete, let date = CivilDay.date(row.day) else { continue }
      stats.lifetimeCompletedDays += 1
      streak = previous?.addingTimeInterval(86_400) == date ? streak + 1 : 1
      previous = date
      if inYear, let startOfYear {
        let elapsed = Int(date.timeIntervalSince(startOfYear) / 86_400) + 1
        stats.annualBestStreak = max(stats.annualBestStreak, min(streak, elapsed))
        stats.annualCompletedDays += 1
      }
    }
    if let today = CivilDay.date(today), let previous, today.timeIntervalSince(previous) <= 86_400 {
      stats.currentStreak = streak
    }
    return stats
  }

  /// The phone picker changes the first link. Preserve the other desktop links.
  public static func achievementPredecessors(existing: [String], selected: String) -> [String] {
    guard !selected.isEmpty else { return [] }
    return [selected] + existing.dropFirst().filter { $0 != selected }
  }

  public static func achievementProgress(
    achievement: Record, focuses: [Record], sessions: [Record], tasks _: [Record],
    habits: [Record], habitRules: [Record], habitLogs: [Record], now: Date
  ) -> AchievementProgress {
    let source = achievement.text("autoSource", "manual")
    let completed = achievement.flag("completed")
    let target = achievement.data["target"]?.numberValue ?? 1
    func result(_ current: Double, label: String? = nil) -> AchievementProgress {
      AchievementProgress(progress: FocusProgress(current: completed ? target : current, target: target),
        readyToClaim: !completed && current >= target, autoSynced: label != nil, sourceLabel: label ?? "")
    }
    if source == "manual" { return result(achievement.number("current")) }

    let today = BusinessDate.day(now)
    let annual = achievement.text("scope") == "annual"
    let year = annual && !achievement.text("year").isEmpty ? achievement.text("year") : String(today.prefix(4))
    if source == "focus_hours" || source == "focus_done" {
      guard let focus = focuses.first(where: { !$0.deleted && $0.id == achievement.text("sourceFocusId") })
      else { return result(0) }
      let label = focus.text("title")
      if completed { return result(0, label: label) }
      if source == "focus_hours" {
        let daily = dailySeconds(focusId: focus.id, sessions: sessions, now: now)
        let seconds = sumSeconds(daily, from: annual ? year + "-01-01" : "",
          through: annual ? min(today, year + "-12-31") : today)
        return result(seconds / 3600, label: label)
      }
      let day = focus.text("completedAt")
      let done = focus.text("status") == "completed" && (day.isEmpty || day <= today)
        && (!annual || day.prefix(4) == year)
      return result(done ? 1 : 0, label: label)
    }

    guard let habit = habits.first(where: { !$0.deleted && $0.id == achievement.text("sourceHabitId") })
    else { return result(0) }
    let label = habit.text("name")
    if completed { return result(0, label: label) }
    let stats = habitStats(habit: habit, habitRules: habitRules, habitLogs: habitLogs, now: now, year: year)
    let current: Double
    switch source {
    case "habit_streak": current = Double(annual ? stats.annualBestStreak : stats.currentStreak)
    case "habit_days": current = Double(annual ? stats.annualCompletedDays : stats.lifetimeCompletedDays)
    default: current = annual ? stats.annualValue : stats.lifetimeValue
    }
    return result(current, label: label)
  }

  public static func focusTimeSummary(focusId: String, sessions: [Record], now: Date) -> FocusTimeSummary {
    let through = BusinessDate.day(now)
    let sessions = linkedSessions(focusId, sessions)
    let daily = TimeMath.summarize(sessions, now: now).daily
    return FocusTimeSummary(
      weekSeconds: sumSeconds(daily, from: focusPeriodStart(day: through, period: "week"), through: through),
      monthSeconds: sumSeconds(daily, from: focusPeriodStart(day: through, period: "month"), through: through),
      totalSeconds: sumSeconds(daily, through: through),
      latestProgressAt: sessions.compactMap { TimeMath.latestActivity($0, now: now) }.max())
  }

  private static func linkedSessions(_ focusId: String, _ sessions: [Record]) -> [Record] {
    var linked: [String: Record] = [:]
    var order: [String] = []
    for session in sessions where !session.deleted && session.text("focusId") == focusId {
      if linked.updateValue(session, forKey: session.id) == nil { order.append(session.id) }
    }
    return order.compactMap { linked[$0] }
  }

  private static func dailySeconds(focusId: String, sessions: [Record], now: Date) -> [String: Double] {
    TimeMath.summarize(linkedSessions(focusId, sessions), now: now).daily
  }

  private static func sumSeconds(_ daily: [String: Double], from: String = "", through: String) -> Double {
    daily.keys.filter { $0 >= from && $0 <= through }.sorted().reduce(0) { total, day in
      total + (daily[day] ?? 0)
    }
  }
}
