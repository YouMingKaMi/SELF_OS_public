import Foundation
import XCTest

@testable import CouncilCore

@MainActor
final class CalendarEventRulesTests: XCTestCase {
  private struct Vectors: Decodable {
    struct Event: Decodable {
      let id: String
      let data: [String: JSONValue]
      let deleted: Bool?
      let version: Int?
      var record: Record {
        Record(id: id, type: "calendarEvent", version: version ?? 1, data: data,
          deleted: deleted ?? false, updatedAt: "2026-11-30T10:00:00.000Z")
      }
    }
    struct Expansion: Decodable {
      let name: String
      let events: [Event]
      let rangeStart: String
      let rangeEnd: String
      let expected: [[String?]]
    }
    struct Planning: Decodable {
      struct Case: Decodable {
        let name: String
        let target: CalendarOccurrenceTarget
        let scope: CalendarEditScope
        let edit: [String: JSONValue]?
        let newId: String?
        let expected: [CalendarWrite]
      }
      let events: [Event]
      let cases: [Case]
    }
    let expansionCases: [Expansion]
    let planning: Planning
  }

  func testSharedExpansionVectorsInBothInputOrders() throws {
    for vector in try vectors().expansionCases {
      let events = vector.events.map(\.record)
      for event in events { try CalendarEventRules.validate(event.data) }
      for input in [events, Array(events.reversed())] {
        let rows = CalendarEventRules.expand(events: input, rangeStart: vector.rangeStart, rangeEnd: vector.rangeEnd)
        XCTAssertEqual(rows.map { [$0.sourceId, $0.seriesId, $0.occurrenceDay, $0.day, $0.startTime, $0.endTime] },
          vector.expected, vector.name)
        for row in rows {
          let source = try XCTUnwrap(events.first { $0.id == row.sourceId })
          XCTAssertEqual(row.data, source.data, vector.name)
          XCTAssertEqual(row.isRecurring, row.seriesId != nil, vector.name)
          XCTAssertEqual(row.isOverride, row.seriesId != nil && row.sourceId != row.seriesId, vector.name)
          XCTAssertEqual(row.allDay, source.flag("allDay"), vector.name)
          XCTAssertLessThanOrEqual(row.startDay, row.day, vector.name)
          XCTAssertGreaterThanOrEqual(row.endDay, row.day, vector.name)
        }
      }
    }
  }

  func testSharedPlanningVectors() throws {
    let planning = try vectors().planning
    let events = planning.events.map(\.record)
    for vector in planning.cases {
      let actual: [CalendarWrite]
      if let edit = vector.edit {
        actual = try CalendarEventRules.planEditOccurrence(events: events, target: vector.target, scope: vector.scope,
          changes: edit, newId: vector.newId)
      } else {
        actual = try CalendarEventRules.planDeleteOccurrence(events: events, target: vector.target, scope: vector.scope)
      }
      XCTAssertEqual(actual, vector.expected, vector.name)
    }
  }

  func testEffectiveDatesFollowMovedAndMidnightEndingSpans() throws {
    let root = event("root", day: "2026-11-29", extra: ["repeat": .string("daily")])
    let moved = event("a", day: "2026-12-02", extra: [
      "seriesId": .string(root.id), "occurrenceDay": .string("2026-11-30"),
      "allDay": .bool(false), "endDay": .string("2026-12-04"),
      "startTime": .string("21:00"), "endTime": .string("00:00"),
    ])
    let duplicate = event("z", day: "2026-12-03", extra: [
      "seriesId": .string(root.id), "occurrenceDay": .string("2026-11-30"),
    ])
    let rows = CalendarEventRules.expand(events: [duplicate, root, moved], rangeStart: "2026-12-03", rangeEnd: "2026-12-04")
    let slice = try XCTUnwrap(rows.first { $0.sourceId == moved.id })
    XCTAssertEqual(rows.map(\.sourceId), ["root", "a", "root"])
    XCTAssertEqual(slice.occurrenceDay, "2026-11-30")
    XCTAssertEqual(slice.startDay, "2026-12-02")
    XCTAssertEqual(slice.endDay, "2026-12-04")
    XCTAssertEqual(slice.day, "2026-12-03")
    XCTAssertEqual(slice.startTime, "00:00")
    XCTAssertEqual(slice.endTime, "24:00")
    XCTAssertTrue(slice.isOverride)
    XCTAssertEqual(slice.target, CalendarOccurrenceTarget(sourceId: "a", seriesId: "root", occurrenceDay: "2026-11-30"))
  }

  func testFollowingPreservesMonthEndAndLeapDayAnchors() throws {
    let cases: [(String, String, String, String, [String], String)] = [
      ("monthly", "2028-01-31", "2028-02-29", "2028-04-30", ["2028-02-29", "2028-03-31", "2028-04-30"], "2028-01-31"),
      ("yearly", "2024-02-29", "2027-02-28", "2028-02-29", ["2027-02-28", "2028-02-29"], "2024-02-29"),
    ]
    for (kind, first, cutoff, through, expected, anchor) in cases {
      let root = event("root", day: first, extra: ["repeat": .string(kind)])
      let target = CalendarOccurrenceTarget(sourceId: root.id, seriesId: root.id, occurrenceDay: cutoff)
      let unchanged = try CalendarEventRules.planEditOccurrence(events: [root], target: target, scope: .following, changes: [:])
      XCTAssertTrue(unchanged.isEmpty)
      let writes = try CalendarEventRules.planEditOccurrence(events: [root], target: target, scope: .following,
        changes: ["title": .string("New series")], newId: "new")
      XCTAssertEqual(writes.map(\.action), [.put, .patch])
      let newData = try XCTUnwrap(writes.first?.data)
      XCTAssertEqual(newData["startDay"], .string(anchor))
      XCTAssertFalse(CalendarEventRules.isCalendarOccurrence(newData, day: anchor))
      let next = event("new", day: anchor, extra: newData)
      let rows = CalendarEventRules.expand(events: [next], rangeStart: anchor, rangeEnd: through)
      XCTAssertEqual(rows.map(\.occurrenceDay), expected)
    }
  }

  func testBroadEditsDetachInvalidOverridesAndExplicitNullClearsFields() throws {
    let root = event("root", day: "2026-11-01", extra: ["repeat": .string("daily"), "repeatUntil": .string("2026-11-12"),
      "excludedDays": .array([.string("2026-11-08")]), "note": .string("remove")])
    let override = event("moved", day: "2026-11-11", extra: ["seriesId": .string(root.id), "occurrenceDay": .string("2026-11-04")])
    let events = [root, override]
    let target = CalendarOccurrenceTarget(sourceId: "moved", seriesId: "root", occurrenceDay: "2026-11-04")
    let writes = try CalendarEventRules.planEditOccurrence(events: events, target: target, scope: .all,
      changes: ["repeat": .string("none"), "note": .null])
    XCTAssertEqual(writes, [
      CalendarWrite(type: "calendarEvent", id: "moved", baseVersion: 1, action: .patch,
        data: ["seriesId": .null, "occurrenceDay": .null]),
      CalendarWrite(type: "calendarEvent", id: "root", baseVersion: 1, action: .patch,
        data: ["repeat": .string("none"), "repeatUntil": .null, "excludedDays": .null, "note": .null]),
    ])

    let standalone = event("one", day: "2026-11-30", extra: ["endDay": .string("2026-12-01"),
      "allDay": .bool(false), "startTime": .string("20:00"), "endTime": .string("00:00")])
    let allDay = try CalendarEventRules.planEditOccurrence(events: [standalone],
      target: CalendarOccurrenceTarget(sourceId: "one", occurrenceDay: "2026-11-30"), scope: .single,
      changes: ["allDay": .bool(true), "endDay": .null])
    XCTAssertEqual(allDay.first?.data, ["allDay": .bool(true), "startTime": .null, "endTime": .null, "endDay": .null])
  }

  func testValidationAndPlannerErrors() throws {
    let root = event("root", day: "2026-11-01", extra: ["repeat": .string("daily")])
    let invalid: [(String, [String: JSONValue])] = [
      ("REQUIRED:title", ["title": .string("\u{FEFF}")]),
      ("INVALID_DATE:startDay", ["startDay": .string("2026-02-29")]),
      ("CALENDAR_INVALID_DATE_ORDER", ["endDay": .string("2026-10-31")]),
      ("CALENDAR_ALL_DAY_HAS_TIME", ["startTime": .string("01:00")]),
      ("INVALID_TIME:startTime", ["allDay": .bool(false), "startTime": .string("24:00")]),
      ("CALENDAR_INVALID_TIME_ORDER", ["allDay": .bool(false), "startTime": .string("01:00"), "endTime": .string("00:00")]),
      ("CALENDAR_INVALID_OCCURRENCE", ["seriesId": .string("other")]),
      ("INVALID_NUMBER:repeatInterval", ["repeatInterval": .number(0)]),
      ("CALENDAR_INVALID_WEEKDAYS", ["repeat": .string("weekly"), "repeatWeekdays": .array([.string("1"), .string("1")])]),
      ("CALENDAR_INVALID_REPEAT_UNTIL", ["repeatUntil": .string("2026-10-31")]),
      ("INVALID_DATE:excludedDays", ["excludedDays": .array([.string("1899-12-31")])]),
    ]
    for (error, mutation) in invalid {
      XCTAssertThrowsError(try CalendarEventRules.validate(root.data.merging(mutation) { _, value in value })) {
        XCTAssertEqual($0 as? CalendarEventRules.RuleError, .init(error))
      }
    }
    XCTAssertTrue(CalendarEventRules.expand(events: [root], rangeStart: "2026-02-29", rangeEnd: "2026-12-31").isEmpty)
    let occurrence = CalendarOccurrenceTarget(sourceId: "root", seriesId: "root", occurrenceDay: "2026-11-02")
    XCTAssertThrowsError(try CalendarEventRules.planEditOccurrence(events: [root], target: occurrence,
      scope: .single, changes: ["title": .string("New")], newId: "ROOT")) {
      XCTAssertEqual($0 as? CalendarEventRules.RuleError, .init("CALENDAR_NEW_ID_REQUIRED"))
    }
    let stale = CalendarOccurrenceTarget(sourceId: "missing", seriesId: "root", occurrenceDay: "2026-11-02")
    XCTAssertThrowsError(try CalendarEventRules.planDeleteOccurrence(events: [root], target: stale, scope: .single)) {
      XCTAssertEqual($0 as? CalendarEventRules.RuleError, .init("CALENDAR_OCCURRENCE_NOT_FOUND"))
    }
    let overrides = (0..<BatchCommand.maximum).map {
      event("override-\($0)", day: "2026-11-02", extra: [
        "seriesId": .string("root"), "occurrenceDay": .string("2026-11-03"),
      ])
    }
    XCTAssertThrowsError(try CalendarEventRules.planDeleteOccurrence(events: [root] + overrides, target: occurrence, scope: .all)) {
      XCTAssertEqual($0 as? CalendarEventRules.RuleError, .init("CALENDAR_BATCH_TOO_LARGE"))
    }
  }

  func testPracticeIntervalsClipClosedAndRunningSegmentsAtShanghaiMidnight() throws {
    func session(_ id: String, _ data: [String: JSONValue], deleted: Bool = false) -> Record {
      Record(id: id, type: "session", version: 1, data: data, deleted: deleted, updatedAt: "")
    }
    let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-11-30T16:22:01Z"))
    let segment = JSONValue.array([.string("2026-11-30T15:50:30.250Z/2026-11-30T16:10:00Z")])
    let sessions = [
      session("cross", ["segments": segment]),
      session("timer", ["status": .string("running"), "runningSince": .string("2026-11-30T16:20:01Z")]),
      session("cancel", ["status": .string("cancelled"), "segments": segment]),
      session("manual", ["manual": .bool(true), "segments": segment, "elapsedSeconds": .number(600)]),
      session("tombstone", ["segments": segment], deleted: true),
      session("unlocated", ["elapsedSeconds": .number(600)]),
    ]
    let first = CalendarEventRules.practiceIntervals(sessions: sessions, day: "2026-11-30", now: now)
    XCTAssertEqual(first.map(\.startMinutes), [1430])
    XCTAssertEqual(first.map(\.endMinutes), [1440])
    let next = CalendarEventRules.practiceIntervals(sessions: sessions, day: "2026-12-01", now: now)
    XCTAssertEqual(next.map(\.sessionId), ["cross", "timer"])
    XCTAssertEqual(next.map(\.startMinutes), [0, 20])
    XCTAssertEqual(next.map(\.endMinutes), [10, 23])
    XCTAssertEqual(next.map(\.running), [false, true])
  }

  private func vectors() throws -> Vectors {
    let root = (0..<6).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
    let data = try Data(contentsOf: root.appendingPathComponent("fixtures/calendar-events.json"))
    return try JSONDecoder().decode(Vectors.self, from: data)
  }

  private func event(_ id: String, day: String, extra: [String: JSONValue] = [:], version: Int = 1) -> Record {
    Record(id: id, type: "calendarEvent", version: version, data: [
      "title": .string(id), "allDay": .bool(true), "startDay": .string(day),
    ].merging(extra) { _, value in value }, deleted: false, updatedAt: "2026-11-30T10:00:00.000Z")
  }
}

extension CalendarEventRulesTests {
  func testCommitTogetherUsesSingleCommandsAndRejectsInvalidPlansAtomically() async throws {
    let store = try CouncilStore(path: ":memory:")
    let source = event("source", day: "2026-11-30", extra: ["note": .string("remove")], version: 3)
    try await store.apply([source], cursor: "1")
    let newData = event("new", day: "2026-12-01").data
    let create = BatchWrite(type: "calendarEvent", id: "new", baseVersion: 0, action: .put, data: newData)

    try await store.commitTogether([])
    await assertRejected([create, BatchWrite(type: "calendarEvent", id: source.id, baseVersion: 2,
      action: .patch, data: ["note": .null])], in: store, as: .editChanged)
    await assertRejected([create, BatchWrite(type: "calendarEvent", id: "NEW", baseVersion: 0,
      action: .put, data: newData)], in: store, as: .invalidBatch)
    await assertRejected([BatchWrite(type: "calendarEvent", id: "missing", baseVersion: 0,
      action: .patch, data: ["note": .null])], in: store, as: .editChanged)
    let afterRejects = try await store.operations()
    let live = try await store.records(type: "calendarEvent")
    XCTAssertTrue(afterRejects.isEmpty)
    XCTAssertEqual(live, [source])

    try await store.commitTogether([create])
    let target = CalendarOccurrenceTarget(sourceId: source.id, occurrenceDay: source.text("startDay"))
    let patch = try CalendarEventRules.planEditOccurrence(events: [source], target: target, scope: .single,
      changes: ["note": .null])
    try await store.commitTogether(patch)
    try await store.commitTogether([BatchWrite(type: "calendarEvent", id: "new", baseVersion: 1, action: .delete)])
    let ops = try await store.operations()
    XCTAssertEqual(ops.map(\.batchId), [nil, nil, nil])
    let payloads = try ops.map { try JSONDecoder().decode(Command.self, from: $0.data) }
    XCTAssertEqual(payloads.map(\.action), ["put", "patch", "delete"])
    XCTAssertEqual(payloads.map(\.baseVersion), [0, 3, 1])
    let patched = try await store.record(type: "calendarEvent", id: source.id)
    XCTAssertEqual(patched?.title, source.title)
    XCTAssertNil(patched?.data["note"])
    let removed = try await store.record(type: "calendarEvent", id: "new")
    XCTAssertTrue(removed?.deleted == true)
  }

  func testMixedBatchSurvivesRetryAndConflictReplaysPatchAsPatch() async throws {
    let store = try CouncilStore(path: ":memory:")
    let source = event("source", day: "2026-11-30", extra: ["note": .string("clear")], version: 3)
    let removed = event("remove", day: "2026-12-01", version: 2)
    try await store.apply([source, removed], cursor: "1")

    let new = event("new", day: "2026-12-02")
    let writes = [
      BatchWrite(type: "calendarEvent", id: new.id, baseVersion: 0, action: .put, data: new.data),
      BatchWrite(type: "calendarEvent", id: source.id, baseVersion: 3, action: .patch,
        data: ["note": .null, "location": .string("Local")]),
      BatchWrite(type: "calendarEvent", id: removed.id, baseVersion: 2, action: .delete),
    ]
    try await store.commitTogether(writes)
    let original = try await store.operations()
    let batchId = try XCTUnwrap(original.first?.batchId)
    XCTAssertEqual(original.map(\.batchId), Array(repeating: batchId, count: 3))
    let local = try await store.record(type: "calendarEvent", id: source.id)
    XCTAssertEqual(local?.version, 4)
    XCTAssertEqual(local?.title, source.title)
    XCTAssertEqual(local?.text("location"), "Local")
    XCTAssertNil(local?.data["note"])
    let localNew = try await store.record(type: "calendarEvent", id: new.id)
    let localRemoved = try await store.record(type: "calendarEvent", id: removed.id)
    XCTAssertEqual(localNew?.data, new.data)
    XCTAssertTrue(localRemoved?.deleted == true)

    var remote = source
    remote.version += 1
    remote.data["title"] = .string("Peer title")
    remote.data["tone"] = .string("sage")
    var final = remote
    final.version += 1
    final.data["note"] = nil
    final.data["location"] = .string("Local")
    var tombstone = removed
    tombstone.version += 1
    tombstone.deleted = true
    let transport = BatchTransport(conflict: remote, accepted: [new, final, tombstone])
    let sync = SyncCoordinator(store: store) { try await transport.send($0) }
    let base = try XCTUnwrap(URL(string: "https://council.invalid"))

    do {
      try await sync.synchronize(baseURL: base, token: "test")
      XCTFail("Expected the simulated connection loss")
    } catch let error as URLError {
      XCTAssertEqual(error.code, .networkConnectionLost)
    }
    let sending = try await store.operations()
    XCTAssertEqual(sending.map(\.state), ["sending", "sending", "sending"])
    let probes = RecoveryIntents(sending).probes(scope: nil)
    XCTAssertEqual(probes.first?.batch?.commands.map(\.action), ["put", "patch", "delete"])
    XCTAssertEqual(probes.first?.batch?.commands[1].data, writes[1].data)
    try await sync.synchronize(baseURL: base, token: "test")
    let conflicted = try await store.operations()
    XCTAssertEqual(conflicted.map(\.state), ["error", "conflict", "error"])

    try await store.settle(source.id, keepLocal: true)
    let rebased = try await store.operations()
    XCTAssertNotEqual(rebased.first?.batchId, batchId)
    let replay = try JSONDecoder().decode(Command.self, from: XCTUnwrap(rebased.dropFirst().first).data)
    XCTAssertEqual(replay.action, "batch-patch")
    XCTAssertEqual(replay.baseVersion, remote.version)
    XCTAssertEqual(replay.data, writes[1].data)
    let projected = try await store.record(type: "calendarEvent", id: source.id)
    XCTAssertEqual(projected?.data, final.data)

    try await sync.synchronize(baseURL: base, token: "test")
    let requests = await transport.batches
    XCTAssertEqual(requests.count, 3)
    XCTAssertEqual(requests.first, requests.dropFirst().first)
    XCTAssertEqual(requests.first?.operationId, batchId)
    XCTAssertEqual(requests.last?.operationId, rebased.first?.batchId)
    XCTAssertEqual(requests.last?.commands.map(\.action), [.put, .patch, .delete])
    XCTAssertEqual(requests.last?.commands.map(\.baseVersion), [0, 4, 2])
    XCTAssertEqual(requests.last?.commands.map(\.data), writes.map(\.data))
    let queue = try await store.operations()
    let saved = try await store.record(type: "calendarEvent", id: source.id)
    XCTAssertTrue(queue.isEmpty)
    XCTAssertEqual(saved, final)
  }

  private func assertRejected(_ writes: [BatchWrite], in store: CouncilStore, as error: CouncilStore.StoreError) async {
    do {
      try await store.commitTogether(writes)
      XCTFail("Expected the plan to be rejected")
    } catch let actual {
      XCTAssertEqual(actual as? CouncilStore.StoreError, error)
    }
  }
}

private actor BatchTransport {
  struct Batch: Decodable, Equatable {
    struct Member: Decodable, Equatable {
      let entityId: String
      let entityType: String
      let baseVersion: Int
      let action: BatchWrite.Action
      let data: [String: JSONValue]?
      let occurredAt: String
    }
    let operationId: String
    let commands: [Member]
  }

  private let conflict: Record
  private let accepted: [Record]
  private(set) var batches: [Batch] = []

  init(conflict: Record, accepted: [Record]) {
    self.conflict = conflict
    self.accepted = accepted
  }

  func send(_ request: URLRequest) throws -> (Data, Int) {
    let encoder = JSONEncoder()
    switch request.url?.path {
    case "/v1/sync-state":
      return (Data(), 404)
    case "/v1/changes":
      return (try encoder.encode(Changes(changes: [], nextCursor: "1", hasMore: false)), 200)
    case "/v1/command-batches":
      let batch = try JSONDecoder().decode(Batch.self, from: XCTUnwrap(request.httpBody))
      batches.append(batch)
      if batches.count == 1 { throw URLError(.networkConnectionLost) }
      if batches.count == 2 {
        let response: [String: JSONValue] = [
          "outcome": .string("conflict"), "entityId": .string(conflict.id),
          "current": try JSONDecoder().decode(JSONValue.self, from: encoder.encode(conflict)),
        ]
        return (try encoder.encode(response), 200)
      }
      let effects = accepted.enumerated().map { index, record in
        Receipt(outcome: "accepted", entity: record, revision: String(index + 2))
      }
      return (try encoder.encode(["outcome": .string("accepted"),
        "effects": JSONDecoder().decode(JSONValue.self, from: encoder.encode(effects))]), 200)
    default:
      throw URLError(.badURL)
    }
  }
}
