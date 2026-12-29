import XCTest

@testable import CouncilCore

final class SprintRulesTests: XCTestCase {
  private func row(_ type: String, _ id: String, _ data: [String: JSONValue]) -> Record {
    Record(id: id, type: type, version: 1, data: data, deleted: false, updatedAt: "")
  }
  func testPlanAndDailyWork() throws {
    let writes = try XCTUnwrap(
      SprintRules.newPlan(name: "测试", goal: "完成", start: "2026-03-01", end: "2026-03-21"))
    XCTAssertEqual(writes.map(\.type), ["sprint", "sprintLine", "sprintStage"])
    var rows = writes.map { row($0.type, $0.id, $0.data!) }
    let sprint = rows[0]
    func node(_ id: String, _ plan: Double, _ done: JSONValue = .null) -> Record {
      row(
        "sprintNode", id,
        ["stageId": .string(writes[2].id), "planDay": .number(plan), "completedDay": done])
    }
    func view(_ day: String) throws -> SprintRules.ViewData {
      try XCTUnwrap(SprintRules.project(sprint, rows: rows, day: day))
    }
    rows.append(node("one", 0, .number(0)))
    XCTAssertEqual(try view("2026-03-01").pct, 1)
    rows += [node("late", 0), node("today", 1), node("next", 2)]
    let second = try view("2026-03-02")
    XCTAssertEqual(second.todayTasks.map(\.id), ["late", "today"])
    XCTAssertTrue(second.todayTasks[0].overdue)
    XCTAssertEqual(second.expectedPct, 0.75)
    rows.append(
      row(
        "sprintLine", "side",
        [
          "sprintId": .string(sprint.id), "kind": .string("quantity"),
          "weight": .number(30), "daily": .number(3), "total": .number(5), "domainId": .string("d"),
        ]))
    rows.append(
      row(
        "sprintEntry", "entry",
        ["lineId": .string("side"), "amount": .number(4), "day": .string("2026-03-01")]))
    rows.append(
      row(
        "session", "s",
        [
          "domainId": .string("d"), "manual": .bool(true), "elapsedSeconds": .number(60),
          "status": .string("finished"), "day": .string("2026-03-01"),
        ]))
    let current = try view("2026-03-02")
    XCTAssertEqual(current.practiceByDay["2026-03-01"], 60)
    XCTAssertEqual(current.pct, 0.415, accuracy: 0.000001)
    XCTAssertEqual(current.todayTasks.last?.target, 1)
    XCTAssertEqual(current.days.count, 21)
    XCTAssertEqual(current.days[0].completed, 1)
    XCTAssertEqual(current.days[0].planned, 2)
    XCTAssertEqual(current.days[1].pct, current.pct)
    XCTAssertTrue(try view("2026-03-22").todayTasks.isEmpty)
    XCTAssertTrue(try view("2026-02-28").todayTasks.isEmpty)
    let finish = try XCTUnwrap(SprintRules.finish(current, day: "2026-03-02", result: "结束"))
    var closed = sprint
    closed.data.merge(finish.data!) { _, v in v }
    let history = try XCTUnwrap(SprintRules.project(closed, rows: rows, day: "2026-03-20"))
    XCTAssertEqual(history.pct, current.pct)
    XCTAssertEqual(history.todayIndex, 1)
    XCTAssertTrue(history.todayTasks.isEmpty)
  }

  func testEmptyPlanAndPeriodGuards() throws {
    let writes = try XCTUnwrap(
      SprintRules.newPlan(name: "新建", goal: "阅读", start: "2026-03-01", end: "2026-03-28"))
    var rows = writes.map { row($0.type, $0.id, $0.data!) }
    func view() throws -> SprintRules.ViewData {
      try XCTUnwrap(SprintRules.project(rows[0], rows: rows, day: "2026-03-10"))
    }
    let deletion = try XCTUnwrap(SprintRules.emptyPlanDeletion(try view()))
    XCTAssertEqual(deletion.map(\.type), ["sprintStage", "sprintLine", "sprint"])
    rows.append(row("sprintNode", "n", ["stageId": .string(rows[2].id), "planDay": .number(21)]))
    XCTAssertNil(SprintRules.emptyPlanDeletion(try view()))
    XCTAssertEqual(
      SprintRules.periodError(try view(), start: "2026-03-01", end: "2026-03-21", entries: []),
      "INVALID_SPRINT_PLAN_DAY")
    rows[3].data["completedDay"] = .number(0)
    XCTAssertEqual(
      SprintRules.periodError(try view(), start: "2026-03-02", end: "2026-03-28", entries: []),
      "SPRINT_START_LOCKED")
    XCTAssertThrowsError(
      try SprintRules.validateFields(
        "sprintLine",
        [
          "kind": .string("quantity"), "total": .number(5), "daily": .number(1),
          "weight": .number(1),
          "milestoneValues": .array([.string("10")]),
        ]))
    XCTAssertThrowsError(
      try SprintRules.validateFields(
        "sprint", ["name": .string(String(repeating: "字", count: 161))]))
  }

  func testDecimalGoalAndEntryRange() throws {
    let sprint = row(
      "sprint", "p",
      [
        "startDay": .string("2026-03-01"), "endDay": .string("2026-03-28"),
        "status": .string("active"),
      ])
    let line = row(
      "sprintLine", "q",
      [
        "sprintId": .string("p"), "kind": .string("quantity"), "daily": .number(0.1),
        "total": .number(1), "weight": .number(1),
      ])
    let entries = (1...10).map { day in
      row(
        "sprintEntry", String(day),
        [
          "lineId": .string("q"), "day": .string(String(format: "2026-03-%02d", day)),
          "amount": .number(0.1),
        ])
    }
    let view = try XCTUnwrap(SprintRules.project(sprint, rows: [line] + entries, day: "2026-03-11"))
    XCTAssertTrue(view.todayTasks.isEmpty)
    XCTAssertEqual(view.pct, 1)
    XCTAssertNil(SprintRules.emptyPlanDeletion(view))
    XCTAssertEqual(
      SprintRules.periodError(view, start: "2026-03-02", end: "2026-03-28", entries: entries),
      "SPRINT_ENTRY_OUT_OF_RANGE")
  }

  func testRoundedSumDoesNotCompleteTheDayOrMilestone() throws {
    let sprint = row(
      "sprint", "p",
      [
        "startDay": .string("2026-03-01"), "endDay": .string("2026-03-28"),
        "status": .string("active"),
      ])
    let line = row(
      "sprintLine", "q",
      [
        "sprintId": .string("p"), "kind": .string("quantity"), "daily": .number(1),
        "total": .number(1), "weight": .number(1),
        "milestoneValues": .array([.string("0.5"), .string("1")]),
        "milestoneLabels": .array([.string("过半"), .string("完成")]),
      ])
    let entries = [
      row(
        "sprintEntry", "a",
        [
          "lineId": .string("q"), "day": .string("2026-03-01"),
          "amount": .number(0.09999999999999998),
        ]),
      row(
        "sprintEntry", "b",
        ["lineId": .string("q"), "day": .string("2026-03-02"), "amount": .number(0.9)]),
    ]
    let view = try XCTUnwrap(SprintRules.project(sprint, rows: [line] + entries, day: "2026-03-02"))
    let projected = try XCTUnwrap(view.lines.first)
    XCTAssertTrue(projected.hasReached(0.5))
    XCTAssertFalse(projected.hasReached(1))
    XCTAssertEqual(view.todayDoneCount, 0)
    XCTAssertEqual(view.todayTasks.first?.remaining, 2e-17)
    XCTAssertLessThan(view.pct, 1)
    XCTAssertEqual(view.days[1].pct, view.pct)
  }

  func testOfflineRemovalDoesNotOrphanStages() async throws {
    let store = try CouncilStore(path: ":memory:")
    let writes = try XCTUnwrap(
      SprintRules.newPlan(name: "一期", goal: "阅读", start: "2026-03-01", end: "2026-03-21"))
    try await store.commitTogether(writes)
    let plans = try await store.records(type: "sprint")
    let lines = try await store.records(type: "sprintLine")
    let stages = try await store.records(type: "sprintStage")
    let view = try XCTUnwrap(
      SprintRules.project(try XCTUnwrap(plans.first), rows: lines + stages, day: "2026-03-01"))
    let deletion = try XCTUnwrap(SprintRules.emptyPlanDeletion(view))
    do {
      try await store.commitTogether([try XCTUnwrap(deletion.last)])
      XCTFail("must not orphan children")
    } catch CouncilStore.StoreError.stillReferenced {}
    try await store.commitTogether(deletion)
    for type in ["sprint", "sprintLine", "sprintStage"] {
      let remaining = try await store.records(type: type)
      XCTAssertTrue(remaining.isEmpty)
    }
  }

  func testSprintSyncWithIsolatedAPI() async throws {
    let env = ProcessInfo.processInfo.environment
    guard let base = env["COUNCIL_TEST_URL"], let token = env["COUNCIL_TEST_TOKEN"],
      let url = URL(string: base)
    else { throw XCTSkip("Requires isolated test API") }
    let phone = try CouncilStore(path: ":memory:")
    let peer = try CouncilStore(path: ":memory:")
    let a = SyncCoordinator(store: phone)
    let b = SyncCoordinator(store: peer)
    let writes = try XCTUnwrap(
      SprintRules.newPlan(name: "同步", goal: "阅读", start: "2025-03-01", end: "2025-03-21"))
    let line = UUID().uuidString.lowercased()
    try await phone.commitTogether(writes)
    try await phone.put(
      type: "sprintLine",
      data: [
        "kind": .string("quantity"), "sprintId": .string(writes[0].id), "title": .string("阅读"),
        "daily": .number(1), "total": .number(5), "weight": .number(1),
      ], id: line)
    let key = StableID.forKey("sprintEntry:" + line + ":2025-03-01")
    try await phone.put(
      type: "sprintEntry",
      data: ["lineId": .string(line), "day": .string("2025-03-01"), "amount": .number(1.125)],
      id: key)
    try await a.synchronize(baseURL: url, token: token)
    try await b.synchronize(baseURL: url, token: token)
    let received = try await peer.record(type: "sprintEntry", id: key)
    let record = try XCTUnwrap(received)
    XCTAssertEqual(record.number("amount"), 1.125)
    var data = record.data
    data["amount"] = .number(2.5)
    try await peer.put(type: "sprintEntry", data: data, id: key, editBase: record)
    let remote = try await peer.record(type: "sprint", id: writes[0].id)
    let children = try await peer.records(type: "sprintLine")
    let stages = try await peer.records(type: "sprintStage")
    let daily = try await peer.records(type: "sprintEntry")
    let review = try XCTUnwrap(
      SprintRules.project(
        try XCTUnwrap(remote),
        rows: children + stages + daily, day: "2025-03-02"))
    let finish = try XCTUnwrap(
      SprintRules.finish(review, day: "2025-03-02", result: "复盘"))
    try await peer.commitTogether([finish])
    try await b.synchronize(baseURL: url, token: token)
    try await a.synchronize(baseURL: url, token: token)
    let history = try await phone.record(type: "sprint", id: writes[0].id)
    let entries = try await phone.records(type: "sprintEntry").filter { $0.text("lineId") == line }
    XCTAssertEqual(entries.map { $0.number("amount") }, [2.5])
    XCTAssertEqual(history?.text("closedDay"), "2025-03-02")
    XCTAssertEqual(history?.text("result"), "复盘")

    // Both devices edit the same row from version 2. The two projected
    // versions are equal, but choosing the other device must void the close.
    let closed = try XCTUnwrap(history)
    try await phone.commitTogether([
      BatchWrite(
        type: "sprint", id: closed.id, baseVersion: closed.version,
        action: .patch,
        data: ["status": .string("active"), "closedDay": .null, "closeBasis": .null])
    ])
    try await a.synchronize(baseURL: url, token: token)
    try await b.synchronize(baseURL: url, token: token)
    let baseEntry = try XCTUnwrap(entries.first)
    var phoneEdit = baseEntry.data
    var peerEdit = baseEntry.data
    phoneEdit["amount"] = .number(3)
    peerEdit["amount"] = .number(4)
    try await phone.put(type: "sprintEntry", data: phoneEdit, id: key, editBase: baseEntry)
    try await peer.put(type: "sprintEntry", data: peerEdit, id: key, editBase: baseEntry)
    let active = try await phone.record(type: "sprint", id: closed.id)
    let local = try await phone.records(type: "sprintEntry")
    let reviewed = try XCTUnwrap(
      SprintRules.project(
        try XCTUnwrap(active),
        rows: children + stages + local, day: "2025-03-03"))
    let closing = try XCTUnwrap(SprintRules.finish(reviewed, day: "2025-03-03", result: "保留草稿"))
    let next = try XCTUnwrap(
      SprintRules.newPlan(name: "下期", goal: "读书", start: "2025-03-03", end: "2025-03-30"))
    try await phone.commitTogether([closing] + next)
    try await b.synchronize(baseURL: url, token: token)
    try await a.synchronize(baseURL: url, token: token)
    let conflict = try await phone.operations()
    XCTAssertEqual(conflict.first?.state, "conflict")
    XCTAssertEqual(conflict.filter { $0.state == "error" }.count, 4)
    try await phone.settle(key, keepLocal: false)
    try await a.synchronize(baseURL: url, token: token)
    try await b.synchronize(baseURL: url, token: token)
    let authoritative = try await peer.record(type: "sprint", id: closed.id)
    XCTAssertEqual(authoritative?.text("status"), "active")
    let notCreated = try await peer.record(type: "sprint", id: next[0].id)
    XCTAssertNil(notCreated)
    let waiting = try await phone.operations()
    XCTAssertEqual(waiting.count, 4)
    do {
      try await phone.settle(next[0].id, keepLocal: true)
      XCTFail("Choosing the next period must not resubmit a stale review")
    } catch is SprintRules.InputError {}
    let afterRetry = try await phone.operations()
    XCTAssertEqual(afterRetry.count, 4)
    try await phone.settle(closed.id, keepLocal: false)
    let updated = try await phone.records(type: "sprintEntry")
    XCTAssertEqual(updated.first(where: { $0.id == key })?.number("amount"), 4)
    let fresh = try XCTUnwrap(
      SprintRules.project(
        try XCTUnwrap(authoritative),
        rows: children + stages + updated, day: "2025-03-03"))
    try await phone.commitTogether(
      [try XCTUnwrap(SprintRules.finish(fresh, day: "2025-03-03", result: "重新复盘"))] + next)
    try await a.synchronize(baseURL: url, token: token)
    try await b.synchronize(baseURL: url, token: token)
    let rolled = try await peer.record(type: "sprint", id: next[0].id)
    XCTAssertEqual(rolled?.text("status"), "active")
    let finished = try await peer.record(type: "sprint", id: closed.id)
    XCTAssertEqual(finished?.text("result"), "重新复盘")
  }
}

extension SprintRulesTests {
  func testSharedSprintVectors() throws {
    struct Fixture: Decodable {
      struct Item: Decodable {
        let id, type: String
        let data: [String: JSONValue]
      }
      struct Check: Decodable {
        let day: String
        let actual, expected: Double
        let tasks: [String]
        let done: Int
      }
      let rows: [Item]
      let checks: [Check]
      let basis: String
    }
    let root = (0..<6).reduce(URL(fileURLWithPath: #filePath)) { url, _ in
      url.deletingLastPathComponent()
    }
    let data = try Data(contentsOf: root.appendingPathComponent("fixtures/sprint-vectors.json"))
    let fixture = try JSONDecoder().decode(Fixture.self, from: data)
    let rows = fixture.rows.map { row($0.type, $0.id, $0.data) }
    for check in fixture.checks {
      let view = try XCTUnwrap(SprintRules.project(rows[0], rows: rows, day: check.day))
      XCTAssertEqual(view.reviewBasis, fixture.basis)
      XCTAssertEqual(view.pct, check.actual, accuracy: 1e-12, check.day)
      XCTAssertEqual(view.expectedPct, check.expected, accuracy: 1e-12, check.day)
      XCTAssertEqual(view.todayTasks.map(\.id), check.tasks, check.day)
      XCTAssertEqual(view.todayDoneCount, check.done, check.day)
      XCTAssertEqual(view.lines.first { $0.id == "q2" }?.plannedShortfall, 79)
      XCTAssertEqual(view.days[9].completed, check.day < "2024-02-29" ? 0 : 1)
      XCTAssertEqual(view.days[11].completed, 0)
    }
    var closed = rows[0]
    closed.data["status"] = .string("archived")
    closed.data["closedDay"] = .string("2024-02-29")
    closed.data["closeBasis"] = .string(fixture.basis)
    var bad = closed
    bad.id = "bad"
    bad.data["endDay"] = .string("2024-02-22")
    let scores = SprintRules.historyProgress([bad, closed], rows: rows, day: "2024-03-12")
    XCTAssertEqual(try XCTUnwrap(scores["period"]), 0.604, accuracy: 1e-12)
    XCTAssertNil(scores["bad"])
    XCTAssertEqual(
      SprintRules.adjustedAmount(SprintRules.adjustedAmount(1.1234, by: 1), by: -1), 1.1234)
  }

  func testOfflineFactAndHistoryGuardsAreAtomic() async throws {
    let store = try CouncilStore(path: ":memory:")
    let root = row(
      "sprint", "p",
      [
        "name": .string("一期"), "goal": .string("练习"), "startDay": .string("2024-02-03"),
        "endDay": .string("2024-02-29"), "status": .string("active"),
        "domains": .array([.string("d")]),
      ])
    let domain = row("domain", "d", ["name": .string("学习")])
    let main = row(
      "sprintLine", "m",
      [
        "sprintId": .string("p"), "title": .string("主线"), "kind": .string("main"),
        "weight": .number(1),
      ])
    let stage = row("sprintStage", "s", ["lineId": .string("m"), "title": .string("阶段")])
    let side = row(
      "sprintLine", "q",
      [
        "sprintId": .string("p"), "kind": .string("quantity"), "title": .string("读书"),
        "unit": .string("页"),
        "daily": .number(1), "total": .number(50), "weight": .number(1),
      ])
    try await store.apply([root, domain, main, stage, side], cursor: "1")
    do {
      try await store.remove(domain)
      XCTFail("period domain is still used")
    } catch CouncilStore.StoreError.stillReferenced {}
    let stale = try XCTUnwrap(
      SprintRules.project(root, rows: [main, stage, side], day: "2024-02-06"))
    try await store.put(
      type: "sprintNode",
      data: [
        "stageId": .string("s"), "title": .string("延后同步"), "planDay": .number(0),
        "completedOn": .string("2024-02-05"), "completedDay": .number(4),
      ], id: "n")
    let node = try await store.record(type: "sprintNode", id: "n")
    XCTAssertEqual(node?.number("completedDay"), 2)
    let next = try XCTUnwrap(
      SprintRules.newPlan(name: "下期", goal: "继续", start: "2024-02-07", end: "2024-03-05"))
    do {
      let review = try XCTUnwrap(SprintRules.finish(stale, day: "2024-02-06", result: "旧复盘"))
      try await store.commitTogether([review] + next)
      XCTFail("stale close and rollover must both roll back")
    } catch is SprintRules.InputError {}
    let event = [
      "lineId": JSONValue.string("q"), "day": .string("2024-02-06"),
      "amount": .number(1.1234), "recordedUnit": .string("页"),
    ]
    let first = BatchWrite(type: "sprintEntry", id: "e", baseVersion: 0, action: .put, data: event)
    let second = BatchWrite(
      type: "sprintEntry", id: "other", baseVersion: 0, action: .put, data: event)
    do {
      try await store.commitTogether([first, second])
      XCTFail("same day twice")
    } catch is SprintRules.InputError {}
    let empty = try await store.records(type: "sprintEntry")
    XCTAssertTrue(empty.isEmpty)
    try await store.commitTogether([first])
    do {
      var duplicate = event
      duplicate["amount"] = .number(99)
      try await store.put(type: "sprintEntry", data: duplicate, id: "e")
      XCTFail("a concurrent create must not overwrite today's entry")
    } catch CouncilStore.StoreError.editChanged {}
    do {
      try await store.commitTogether([
        BatchWrite(
          type: "sprintLine", id: "q", baseVersion: 1, action: .patch, data: ["unit": .string("小时")]
        )
      ])
      XCTFail("cannot relabel old entries")
    } catch is SprintRules.InputError {}
    let children =
      try await store.records(type: "sprintEntry") + [main, stage, side, try XCTUnwrap(node)]
    let view = try XCTUnwrap(SprintRules.project(root, rows: children, day: "2024-02-06"))
    let close = try XCTUnwrap(SprintRules.finish(view, day: "2024-02-06", result: "复盘"))
    do {
      var mixed = close.data!
      mixed["goal"] = .string("更改过的目标")
      try await store.commitTogether([
        BatchWrite(type: "sprint", id: "p", baseVersion: 1, action: .patch, data: mixed)
      ])
      XCTFail("a close cannot also change the reviewed target")
    } catch is SprintRules.InputError {}
    try await store.commitTogether([close])
    do {
      try await store.commitTogether([
        BatchWrite(
          type: "sprint", id: "p", baseVersion: 2, action: .patch,
          data: ["goal": .string("改写目标")])
      ])
      XCTFail("closed plan is frozen")
    } catch is SprintRules.InputError {}
    let ops = try await store.operations()
    XCTAssertEqual(ops.count, 3)
    let periods = try await store.records(type: "sprint")
    XCTAssertEqual(periods.count, 1)
    XCTAssertEqual(periods.first?.text("closeBasis"), view.reviewBasis)
    XCTAssertEqual(periods.first?.text("goal"), "练习")
  }

  func testUndatedHistoryAndSmallDeficitOnLargeTarget() throws {
    var sprint = row(
      "sprint", "p",
      [
        "startDay": .string("2024-02-03"), "endDay": .string("2024-02-29"),
        "status": .string("active"), "domains": .array([.string("d")]),
      ])
    let line = row(
      "sprintLine", "q",
      [
        "sprintId": .string("p"), "kind": .string("quantity"), "weight": .number(1),
        "daily": .number(1e12), "total": .number(1e12),
      ])
    let entry = row(
      "sprintEntry", "e",
      [
        "lineId": .string("q"), "amount": .number(999999999999.999), "day": .string("2024-02-03"),
      ])
    let children = [line, entry]
    let day = "2024-02-04"
    let view = try XCTUnwrap(SprintRules.project(sprint, rows: children, day: day))
    XCTAssertEqual(view.todayTasks.first?.target, 0.001)
    XCTAssertEqual(view.todayTasks.first?.remaining, 0.001)
    XCTAssertEqual(view.lines.first?.delta, -0.001)
    var near = entry
    near.data["amount"] = .number(999999999999.9999)
    let unfinished = try XCTUnwrap(SprintRules.project(sprint, rows: [line, near], day: day))
    XCTAssertLessThan(unfinished.pct, 1)
    XCTAssertLessThan(unfinished.days[0].pct, 1)
    XCTAssertEqual(unfinished.todayTasks.first?.remaining, 0.0001)
    XCTAssertTrue(SprintRules.needsReferenceReview(periods: [sprint], rows: children, domains: []))
    XCTAssertTrue(
      SprintRules.needsReferenceReview(periods: [sprint], rows: [entry], domains: ["d"]))
    XCTAssertFalse(
      SprintRules.needsReferenceReview(periods: [sprint], rows: children, domains: ["d"]))
    sprint.data["status"] = .string("archived")
    sprint.data["closeBasis"] = .string(view.reviewBasis)
    XCTAssertNil(SprintRules.project(sprint, rows: children, day: day))
    sprint.data["closeBasis"] = .string("v1-undated|e@1|q@1")
    let restored = try XCTUnwrap(SprintRules.project(sprint, rows: children, day: day))
    XCTAssertNil(restored.sprint.data["closedDay"])
    XCTAssertTrue(restored.todayTasks.isEmpty)
  }
}
