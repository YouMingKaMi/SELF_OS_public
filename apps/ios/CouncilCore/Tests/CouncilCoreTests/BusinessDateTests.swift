import Foundation
import XCTest
@testable import CouncilCore

final class BusinessDateTests: XCTestCase {
  func testBusinessDaySwitchesAtMidnightAndSchedulesTheFollowingMidnight() throws {
    let iso = ISO8601DateFormatter()
    let before = try XCTUnwrap(iso.date(from: "2026-12-31T23:59:59+08:00"))
    let midnight = try XCTUnwrap(iso.date(from: "2027-01-01T00:00:00+08:00"))
    let morning = try XCTUnwrap(iso.date(from: "2027-01-01T08:00:00+08:00"))
    let next = try XCTUnwrap(iso.date(from: "2027-01-02T00:00:00+08:00"))

    XCTAssertEqual(BusinessDate.day(before), "2026-12-31")
    XCTAssertEqual(BusinessDate.nextMidnight(after: before), midnight)
    XCTAssertEqual(BusinessDate.day(midnight), "2027-01-01")
    XCTAssertEqual(BusinessDate.nextMidnight(after: midnight), next)
    XCTAssertEqual(BusinessDate.day(morning), "2027-01-01")
    XCTAssertEqual(BusinessDate.nextMidnight(after: morning), next)
  }

  func testOpenScreensAdvanceAfterSleepAndRetainHistoricalSelections() {
    func next(_ key: String) -> String {
      BusinessDate.following(key, from: "2026-12-31", to: "2027-01-03")
    }
    XCTAssertEqual(next("2026-12-31"), "2027-01-03")
    XCTAssertEqual(next("2026-12"), "2027-01")
    XCTAssertEqual(next("2026-12-30"), "2026-12-30")
    XCTAssertEqual(next("2026-11"), "2026-11")
    XCTAssertEqual(next("2027-07-01"), "2027-07-01")
  }
}
