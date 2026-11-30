import Foundation
import XCTest

@testable import CouncilCore

@MainActor
final class CalendarEventModelTests: XCTestCase {
  private struct Vectors: Decodable {
    struct Expansion: Decodable {
      struct Event: Decodable {
        let id: String
        let data: [String: JSONValue]
        let deleted: Bool?
      }
      let events: [Event]
      let expected: [[String?]]
    }
    struct Planning: Decodable {
      struct Case: Decodable {
        struct Write: Decodable {
          let type: String
          let action: String
          let data: [String: JSONValue]?
        }
        let expected: [Write]
      }
      let cases: [Case]
    }
    let expansionCases: [Expansion]
    let planning: Planning
  }

  func testCalendarVectorsDecodeAndRoundTripThroughSQLite() async throws {
    let root = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    let data = try Data(contentsOf: root.appendingPathComponent("fixtures/calendar-events.json"))
    let vectors = try JSONDecoder().decode(Vectors.self, from: data)
    let type = CalendarEventFields.entityType
    let writes = vectors.planning.cases.flatMap(\.expected)
    XCTAssertEqual(Set(writes.map(\.type)), [type])
    XCTAssertEqual(Set(writes.map(\.action)), ["put", "patch", "delete"])
    for (index, write) in writes.enumerated() where write.action == "put" {
      let payload = try XCTUnwrap(write.data)
      let record = Record(id: String(index), type: type, version: 1, data: payload,
        deleted: false, updatedAt: "2026-11-30T10:00:00.000Z")
      XCTAssertEqual(CalendarEventFields(record)?.data, payload)
    }
    for vector in vectors.expansionCases {
      let store = try CouncilStore(path: ":memory:")
      var fieldsById: [String: CalendarEventFields] = [:]
      for event in vector.events {
        let record = Record(id: event.id, type: type, version: 1, data: event.data,
          deleted: event.deleted ?? false, updatedAt: "2026-11-30T10:00:00.000Z")
        let model = try XCTUnwrap(CalendarEventFields(record))
        XCTAssertEqual(model.data, event.data)
        if record.deleted { continue }
        fieldsById[event.id] = model
        try await store.put(type: type, data: model.data, id: event.id)
        let saved = try await store.record(type: type, id: event.id)
        XCTAssertEqual(CalendarEventFields(try XCTUnwrap(saved)), model)
      }
      for slice in vector.expected {
        XCTAssertEqual(slice.count, 6)
        let source = try XCTUnwrap(slice[0])
        let model = try XCTUnwrap(fieldsById[source])
        if let series = model.seriesId {
          XCTAssertEqual(slice[1], series)
          XCTAssertEqual(slice[2], model.occurrenceDay)
        }
      }
    }
  }

  func testTaskDurationIsOptionalAndEncodesPatchClear() async throws {
    let store = try CouncilStore(path: ":memory:")
    let type = TaskFields.entityType
    var fields = TaskFields(title: "Task", status: "pending", scheduleKind: "unscheduled")
    XCTAssertNil(fields.data["scheduleDuration"])
    fields.scheduleDuration = 30
    let id = try await store.put(type: type, data: fields.data)
    let beforeClear = try await store.record(type: type, id: id)
    let record = try XCTUnwrap(beforeClear)
    XCTAssertEqual(TaskFields(record)?.scheduleDuration, 30)

    fields.scheduleDuration = nil
    try await store.put(type: type, data: fields.data, id: id, editBase: record)
    let afterClear = try await store.record(type: type, id: id)
    XCTAssertNil(TaskFields(try XCTUnwrap(afterClear))?.scheduleDuration)
    let operations = try await store.operations()
    let clear = try JSONDecoder().decode(Command.self, from: XCTUnwrap(operations.last).data)
    XCTAssertEqual(clear.action, "patch")
    XCTAssertEqual(clear.data, ["scheduleDuration": .null])
  }
}
