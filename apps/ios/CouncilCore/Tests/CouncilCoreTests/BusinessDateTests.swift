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
}
