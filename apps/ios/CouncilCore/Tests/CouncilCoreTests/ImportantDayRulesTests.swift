import Foundation
import XCTest
@testable import CouncilCore

final class ImportantDayRulesTests: XCTestCase {
  private func day(_ id: String, _ date: String, repeat rule: String = "once") -> Record {
    Record(id: id, type: "importantDay", version: 1, data: [
      "name": .string(id), "date": .string(date), "calendar": .string("solar"), "repeat": .string(rule)
    ], deleted: false, updatedAt: "2026-12-12T00:00:00Z")
  }

  func testOnceExpiresAtBusinessMidnightWithoutChangingOrRemovingTheOriginal() throws {
    let record = day("once", "2026-12-31")
    let midnight = try XCTUnwrap(CalendarDays.date("2027-01-01"))
    XCTAssertEqual(DayRule.daysUntil(record, from: midnight.addingTimeInterval(-1)), 0)
    XCTAssertNil(DayRule.next(record, from: midnight))
    XCTAssertNil(DayRule.daysUntil(record, from: midnight))
    XCTAssertEqual(DayRule.date(record).map(CalendarDays.string), "2026-12-31")
    XCTAssertEqual(DayRule.daysUntil(record, from: midnight.addingTimeInterval(-86401)), 1)
  }

  func testExpiredLunarOnceAndAnnualLunarDatesDiffer() throws {
    var record = day("lunar", "2024-02-10")
    record.data["calendar"] = .string("lunar")
    record.data["lunarYear"] = .number(2024)
    record.data["lunarMonth"] = .number(1)
    record.data["lunarDay"] = .number(1)
    let today = try XCTUnwrap(CalendarDays.date("2024-02-10"))
    let tomorrow = today.addingTimeInterval(86400)
    XCTAssertEqual(DayRule.daysUntil(record, from: today), 0)
    XCTAssertNil(DayRule.next(record, from: tomorrow))
    XCTAssertEqual(DayRule.date(record), today)
    record.data["repeat"] = .string("yearly")
    XCTAssertEqual(DayRule.next(record, from: tomorrow).map(CalendarDays.string), "2025-01-29")
  }

  func testNearestDaySkipsHistoryAndKeepsMalformedRecordsEditable() throws {
    let today = try XCTUnwrap(CalendarDays.date("2027-01-01"))
    var removed = day("removed", "2026-12-31")
    removed.deleted = true
    let records = [
      day("past", "2025-01-01"), day("past2", "2026-12-31"), removed,
      day("annual", "2025-12-31", repeat: "yearly"), day("bad", "2026-02-30"),
      day("today", "2027-01-01"), day("future", "2027-01-02"),
    ]
    let result = DayRule.agenda(records, from: today)
    XCTAssertEqual(result.upcoming.map(\.id), ["today", "future", "annual"])
    XCTAssertEqual(result.upcoming.map(\.days), [0, 1, 364])
    XCTAssertEqual(result.ended.map(\.id), ["past2", "past"])
    XCTAssertEqual(result.invalid.map(\.id), ["bad"])
    let empty = DayRule.agenda(result.ended, from: today)
    XCTAssertTrue(empty.upcoming.isEmpty)
    XCTAssertEqual(empty.ended.count, 2)
  }
}
