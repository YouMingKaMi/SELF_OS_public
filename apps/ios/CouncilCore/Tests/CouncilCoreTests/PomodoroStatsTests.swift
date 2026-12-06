import XCTest

@testable import CouncilCore

final class PomodoroStatsTests: XCTestCase {
  private struct Vector: Decodable {
    struct Session: Decodable {
      let id: String
      let data: [String: JSONValue]
    }
    let name: String
    let now: String
    let timezone: String?
    let sessions: [Session]
    let expected: PomodoroSummary
  }

  func testTimeMathParsesFractionalUTCStart() throws {
    let session = Record(
      id: "running", type: "session", version: 1,
      data: [
        "status": .string("running"), "timerMode": .string("pomodoro"),
        "runningSince": .string("2026-12-06T11:30:00.125Z"),
      ], deleted: false, updatedAt: "")
    let wholeSecond = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-06T11:30:00Z"))
    let now = wholeSecond.addingTimeInterval(2.5)

    XCTAssertEqual(TimeMath.elapsed(session, now: now), 2.375, accuracy: 0.000_001)
    XCTAssertEqual(TimeMath.pomodoroDeadline(session), wholeSecond.addingTimeInterval(1500.125))
  }

  func testSharedVectors() throws {
    let root = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    let data = try Data(contentsOf: root.appendingPathComponent("fixtures/pomodoro-stats-vectors.json"))
    let vectors = try JSONDecoder().decode([Vector].self, from: data)
    XCTAssertEqual(PomodoroStats.pomodoroBreakWindowMs, 1_800_000)
    for vector in vectors {
      let now = try XCTUnwrap(
        (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(vector.now)) ??
          (try? Date.ISO8601FormatStyle().parse(vector.now)), vector.name)
      let sessions = vector.sessions.map {
        Record(id: $0.id, type: "session", version: 1, data: $0.data, deleted: false, updatedAt: "")
      }
      let result: PomodoroSummary
      if let timezone = vector.timezone {
        result = PomodoroStats.summarize(
          sessions, now: now, timezone: try XCTUnwrap(TimeZone(identifier: timezone), vector.name))
      } else {
        result = PomodoroStats.summarize(sessions, now: now)
      }
      XCTAssertEqual(result, vector.expected, vector.name)
    }
  }
}
