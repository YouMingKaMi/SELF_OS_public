import Foundation
import XCTest

@testable import CouncilCore

final class FocusRulesTests: XCTestCase {
  private var now: Date { instant("2026-02-01T16:15:00Z") }
  private var habit: Record {
    record("habit", "habit", ["name": .string("饮水"), "kind": .string("quantity")])
  }

  func testCompactAchievementEditsPreserveAdditionalDesktopLinks() {
    let existing = ["first", "second", "third"]
    XCTAssertEqual(FocusRules.achievementPredecessors(existing: existing, selected: "first"), existing)
    XCTAssertEqual(FocusRules.achievementPredecessors(existing: existing, selected: "third"), ["third", "second"])
    XCTAssertEqual(FocusRules.achievementPredecessors(existing: existing, selected: ""), [])
  }

  func testAcceptanceIDsRetainDuplicateOrderAndSkipReservedIDs() {
    let previous = record("focus", "focus", [
      "acceptanceItems": strings("一", "二", "一", "旧"),
      "acceptanceIds": strings("first", "acceptance-r2:0", "second"),
    ])
    XCTAssertEqual(FocusRules.acceptanceItems(previous).map(\.id), ["first", "acceptance-r2:0", "second", "legacy:3"])
    XCTAssertEqual(FocusRules.reconcileAcceptanceItems(["二", "一", "三", "一", "一", "旧"],
      previous: previous, revision: 2),
      ["acceptance-r2:0", "first", "acceptance-r2:1", "second", "acceptance-r2:2", "legacy:3"])
    let accent = record("focus", "focus", ["acceptanceItems": strings("e\u{301}")])
    XCTAssertEqual(FocusRules.reconcileAcceptanceItems(["é"], previous: accent), ["acceptance-r1:0"])
  }

  func testShortProgressCombinesCheckedItemsAndLiveLinkedTasks() {
    let focus = record("focus", "focus", [
      "acceptanceItems": strings("A", "B", "C"), "acceptanceIds": strings("1", "2", "3"),
      "checkedAcceptanceIds": strings("1", "1", "stale"),
    ])
    func task(_ id: String, _ status: String, focus: String = "focus", deleted: Bool = false) -> Record {
      record("task", id, ["focusId": .string(focus), "status": .string(status)], deleted: deleted)
    }
    let result = FocusRules.shortProgress(focus: focus, tasks: [
      task("done", "completed"), task("same-id", "completed"), task("same-id", "pending"),
      task("discard", "discarded"), task("delete", "completed", deleted: true),
      task("elsewhere", "completed", focus: "other"),
    ])
    XCTAssertEqual(result.acceptance, FocusProgress(current: 1, target: 3))
    XCTAssertEqual(result.tasks, FocusProgress(current: 1, target: 2))
    XCTAssertEqual(result.current, 2)
    XCTAssertEqual(result.target, 5)
    XCTAssertEqual(result.ratio, 0.4)
    XCTAssertEqual(FocusRules.shortProgress(focus: record("focus", "empty", [:]), tasks: []).ratio, 0)
  }

  func testHabitCadenceUsesShanghaiWeekAndMonthAndRuleKinds() {
    let habits = [habit,
      record("habit", "checklist", ["kind": .string("checklist"), "items": strings("a", "a", "b")]),
      record("habit", "binary", ["kind": .string("binary")]),
      record("habit", "gone", ["kind": .string("binary")], deleted: true),
    ]
    let logs = [log("2026-01-31", 20), log("2026-02-01", 3), log("2026-02-02", 2),
      log("2026-02-03", 100), log("2026-02-02", 100, habitId: "gone"),
      record("habitLog", "checklist-log", ["habitId": .string("checklist"), "day": .string("2026-02-02"),
        "items": strings("a", "a", "obsolete")]),
      record("habitLog", "binary-log", ["habitId": .string("binary"), "day": .string("2026-02-02"),
        "value": .number(1), "hidden": .bool(true)]),
    ]
    func progress(_ unit: String, period: String? = nil) -> LongFocusProgress {
      let focus = record("focus", "focus", ["cadenceUnit": .string(unit), "cadenceTarget": .number(3),
        "habitIds": strings("habit", "habit", "checklist", "binary", "gone")])
      return FocusRules.longProgress(focus: focus, sessions: [], habits: habits,
        habitRules: [rule("planned", "2026-01-01", 3)], habitLogs: logs, now: now, period: period)
    }
    let week = progress("times")
    XCTAssertEqual(week.startDay, "2026-02-02")
    XCTAssertEqual(week.throughDay, "2026-02-02")
    XCTAssertEqual(week.current, 1)
    XCTAssertEqual(week.ratio, 1.0 / 3)
    XCTAssertEqual(progress("times", period: "month").current, 2)
    let month = progress("value", period: "month")
    XCTAssertEqual(month.period, "month")
    XCTAssertEqual(month.startDay, "2026-02-01")
    XCTAssertEqual(month.current, 7)
    XCTAssertEqual(month.ratio, 1)
    XCTAssertEqual(FocusRules.focusPeriodStart(day: "2026-02-01", period: "week"), "2026-01-26")
  }

  func testHabitStatsUseSnapshotsNewestLiveLogAndYearBoundaries() {
    let rules = [rule("raised", "2026-01-01", 4), rule("quantity", "2025-01-01", 2)]
    let logs = [log("2025-12-30", 2), log("2025-12-31", 2),
      log("2026-01-01", 2, ruleId: "quantity", time: "2026-01-01T08:00:00.500+08:00"),
      log("2026-01-01", 100, id: "older", time: "2026-01-01T00:00:00.499Z", version: 2),
      log("2026-01-02", 4), log("2026-01-03", 1), log("2026-01-04", 100, deleted: true),
      log("2026-01-05", 4), log("2026-01-06", 50), log("2026-01-05", -10, habitId: "other"),
    ]
    func stats(_ time: String, year: String? = nil) -> FocusHabitStats {
      FocusRules.habitStats(habit: habit, habitRules: rules, habitLogs: logs, now: instant(time), year: year)
    }
    let jan2 = stats("2026-01-01T16:10:00Z")
    XCTAssertEqual(jan2.currentStreak, 4)
    XCTAssertEqual(jan2.annualBestStreak, 2)
    XCTAssertEqual(jan2.annualCompletedDays, 2)
    XCTAssertEqual(jan2.annualValue, 6)
    XCTAssertEqual(jan2.lifetimeCompletedDays, 4)
    XCTAssertEqual(jan2.lifetimeValue, 10)
    XCTAssertEqual(stats("2026-01-02T18:00:00Z").currentStreak, 4)
    XCTAssertEqual(stats("2026-01-03T18:00:00Z").currentStreak, 0)
    let jan5 = stats("2026-01-04T16:10:00Z")
    XCTAssertEqual(jan5.currentStreak, 1)
    XCTAssertEqual(jan5.annualBestStreak, 2)
    XCTAssertEqual(jan5.annualCompletedDays, 3)
    XCTAssertEqual(jan5.annualValue, 11)
    XCTAssertEqual(jan5.lifetimeCompletedDays, 5)
    XCTAssertEqual(jan5.lifetimeValue, 15)
    XCTAssertEqual(stats("2026-01-04T16:10:00Z", year: "2025").annualValue, 4)
  }

  func testFocusTimeUnionsOverlapAcrossWeeksAndMonthsAndIncludesRunningTimers() {
    let running = session("running", ["status": .string("running"), "runningSince": .string("2026-02-01T16:05:00Z")])
    let sessions = [
      session("month", ["day": .string("2026-01-31"), "segments": strings("2026-01-31T15:30:00Z/2026-01-31T16:30:00Z")]),
      session("week", ["segments": strings("2026-02-01T15:30:00Z/2026-02-01T16:10:00Z")]),
      running, running,
      session("manual", ["day": .string("2026-02-02"), "manual": .bool(true), "elapsedSeconds": .number(300)]),
      session("unlocated", ["elapsedSeconds": .number(300)]),
      session("cancelled", ["status": .string("cancelled"), "elapsedSeconds": .number(900)]),
      session("future", ["day": .string("2026-02-03"), "elapsedSeconds": .number(900)]),
      session("unlinked", ["focusId": .string("other"), "elapsedSeconds": .number(900)]),
      session("deleted", ["elapsedSeconds": .number(900)], deleted: true),
    ]
    let summary = FocusRules.focusTimeSummary(focusId: "focus", sessions: sessions, now: now)
    XCTAssertEqual(summary.weekSeconds, 1200)
    XCTAssertEqual(summary.monthSeconds, 5100)
    XCTAssertEqual(summary.totalSeconds, 6900)
    XCTAssertEqual(summary.latestProgressAt, now)
    XCTAssertNil(FocusRules.focusTimeSummary(focusId: "other", sessions: [], now: now).latestProgressAt)
    let withoutRunning = FocusRules.focusTimeSummary(focusId: "focus", sessions: sessions.filter { $0.id != "running" }, now: now)
    XCTAssertEqual(withoutRunning.latestProgressAt, instant("2026-02-01T16:10:00Z"))
    func progress(_ unit: String, period: String) -> LongFocusProgress {
      let focus = record("focus", "focus", ["cadenceUnit": .string(unit), "cadenceTarget": .number(60),
        "cadencePeriod": .string(period)])
      return FocusRules.longProgress(focus: focus, sessions: sessions, habits: [], habitRules: [], habitLogs: [], now: now)
    }
    XCTAssertEqual(progress("minutes", period: "week").current, 20)
    XCTAssertEqual(progress("minutes", period: "month").current, 85)
    XCTAssertEqual(progress("hours", period: "week").current, 1.0 / 3)
  }

  func testAchievementSourcesScopeReadinessAndCompletedLock() {
    let focus = record("focus", "focus", [
      "title": .string("计时"), "status": .string("completed"), "completedAt": .string("2026-02-02"),
    ])
    let sessions = [session("s", ["segments": strings("2025-12-31T15:30:00Z/2025-12-31T16:30:00Z")])]
    let logs = [log("2025-12-31", 2), log("2026-01-01", 2), log("2026-01-02", 2), log("2026-02-01", 1)]
    func progress(_ source: String, _ fields: [String: JSONValue] = [:]) -> AchievementProgress {
      let achievement = record("achievement", "a", [
        "autoSource": .string(source), "scope": .string("annual"), "year": .string("2026"),
        "sourceHabitId": .string(habit.id), "sourceFocusId": .string(focus.id),
      ].merging(fields) { _, value in value })
      return FocusRules.achievementProgress(achievement: achievement, focuses: [focus], sessions: sessions,
        tasks: [], habits: [habit], habitRules: [rule("planned", "2025-01-01", 2)], habitLogs: logs, now: now)
    }
    let manual = progress("manual", ["current": .number(3), "target": .number(2)])
    XCTAssertEqual(manual.current, 3)
    XCTAssertEqual(manual.target, 2)
    XCTAssertEqual(manual.ratio, 1)
    XCTAssertTrue(manual.readyToClaim)
    XCTAssertFalse(manual.autoSynced)
    XCTAssertEqual(manual.sourceLabel, "")
    let days = progress("habit_days", ["target": .number(2)])
    XCTAssertEqual(days.current, 2)
    XCTAssertEqual(days.sourceLabel, habit.text("name"))
    XCTAssertTrue(days.readyToClaim)
    XCTAssertTrue(days.autoSynced)
    XCTAssertEqual(progress("habit_days", ["scope": .string("lifetime")]).current, 3)
    XCTAssertEqual(progress("habit_streak").current, 2)
    XCTAssertEqual(progress("habit_streak", ["scope": .string("lifetime")]).current, 0)
    XCTAssertEqual(progress("habit_sum").current, 5)
    let hours = progress("focus_hours")
    XCTAssertEqual(hours.current, 0.5)
    XCTAssertEqual(hours.sourceLabel, focus.title)
    XCTAssertFalse(hours.readyToClaim)
    XCTAssertEqual(progress("focus_hours", ["scope": .string("lifetime")]).current, 1)
    XCTAssertEqual(progress("focus_done").current, 1)
    XCTAssertEqual(progress("focus_done", ["year": .string("2025")]).current, 0)
    let missing = progress("habit_days", ["sourceHabitId": .string("missing"), "current": .number(99)])
    XCTAssertEqual(missing.current, 0)
    XCTAssertFalse(missing.autoSynced)
    XCTAssertFalse(missing.readyToClaim)
    let completed = progress("habit_days", ["completed": .bool(true), "target": .number(10)])
    XCTAssertEqual(completed.current, 10)
    XCTAssertEqual(completed.ratio, 1)
    XCTAssertFalse(completed.readyToClaim)
    XCTAssertTrue(completed.autoSynced)
  }

  private func instant(_ value: String) -> Date {
    ISO8601DateFormatter().date(from: value)!
  }

  private func strings(_ values: String...) -> JSONValue { .array(values.map(JSONValue.string)) }

  private func record(
    _ type: String, _ id: String, _ data: [String: JSONValue], deleted: Bool = false,
    time: String = "2026-01-01T00:00:00Z", version: Int = 1
  ) -> Record {
    Record(id: id, type: type, version: version, data: data, deleted: deleted, updatedAt: time)
  }

  private func log(
    _ day: String, _ value: Double, ruleId: String? = nil, habitId: String = "habit",
    id: String? = nil, time: String = "2026-01-01T00:00:00Z", version: Int = 1, deleted: Bool = false
  ) -> Record {
    var data: [String: JSONValue] = ["day": .string(day), "habitId": .string(habitId), "value": .number(value)]
    if let ruleId { data["ruleId"] = .string(ruleId) }
    return record("habitLog", id ?? day, data, deleted: deleted, time: time, version: version)
  }

  private func rule(_ id: String, _ from: String, _ target: Double) -> Record {
    record("habitRule", id, ["habitId": .string(habit.id), "effectiveFrom": .string(from), "target": .number(target)])
  }

  private func session(_ id: String, _ fields: [String: JSONValue], deleted: Bool = false) -> Record {
    record("session", id, ["focusId": .string("focus"), "day": .string("2026-02-01"), "status": .string("finished")]
      .merging(fields) { _, value in value }, deleted: deleted)
  }
}
