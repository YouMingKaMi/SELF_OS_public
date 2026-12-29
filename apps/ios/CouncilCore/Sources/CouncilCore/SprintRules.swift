import Foundation

/// Offline counterpart of modules/sprint. Plan offsets move with the start.
/// Completion dates and daily quantities belong to a specific Shanghai day.
public enum SprintRules {
  // Only fully achieved targets get a full score. Use the same rule
  // for the current period, daily chart and history.
  private static func ratio(_ done: Double, _ total: Double, complete: Bool) -> Double {
    guard total > 0 else { return 0 }
    return complete ? 1 : min(Double(1).nextDown, done / total)
  }

  public static func unit(_ line: Record) -> String {
    let value = line.text("unit").trimmingCharacters(in: .whitespacesAndNewlines)
    return value.isEmpty ? "次" : value
  }

  // Read decimal digits from the JSON number, not the binary approximation.
  private static func decimal(_ value: Double) -> Decimal? {
    Decimal(string: String(value), locale: Locale(identifier: "en_US_POSIX"))
  }

  private static func number(_ value: Decimal) -> Double {
    let n = NSDecimalNumber(decimal: value)
    return Double(n.stringValue) ?? n.doubleValue
  }

  public static func adjustedAmount(_ value: Double, by step: Double) -> Double {
    guard let a = decimal(value), let b = decimal(step) else { return max(0, value + step) }
    return max(0, number(a + b))
  }

  static func basis(_ rows: [Record], undatedHistory: Bool = false) -> String {
    (undatedHistory ? "v1-undated|" : "v1|")
      + rows.map { "\($0.id.lowercased())@\($0.version)" }.sorted().joined(separator: "|")
  }

  /// Index once for a list. A corrupt period cannot prevent other periods from opening.
  struct Index {
    let lines, stages, nodes, entries: [String: [Record]]
    init(_ rows: [Record]) {
      func group(_ type: String, _ parent: String) -> [String: [Record]] {
        Dictionary(grouping: rows.filter { !$0.deleted && $0.type == type }) { $0.text(parent) }
      }
      lines = group("sprintLine", "sprintId")
      stages = group("sprintStage", "lineId")
      nodes = group("sprintNode", "stageId")
      entries = group("sprintEntry", "lineId")
    }
    func children(_ id: String) -> [Record] {
      let source = lines[id] ?? []
      let sections = source.flatMap { stages[$0.id] ?? [] }
      return source + sections + sections.flatMap { nodes[$0.id] ?? [] }
        + source.flatMap { entries[$0.id] ?? [] }
    }
  }

  public static func needsReferenceReview(periods: [Record], rows: [Record], domains: Set<String>)
    -> Bool
  {
    let graph = Index(rows)
    let children = periods.flatMap { graph.children($0.id) }
    let types: Set<String> = ["sprintLine", "sprintStage", "sprintNode", "sprintEntry"]
    if children.count != rows.filter({ !$0.deleted && types.contains($0.type) }).count {
      return true
    }
    let ids =
      periods.flatMap { $0.data["domains"]?.strings ?? [] }
      + children.compactMap { $0.data["domainId"]?.stringValue }
    return !Set(ids).isSubset(of: domains)
  }

  /// Validate facts before applying any "as of" filter. The legacy offset is
  /// computed on a copy, so a delayed edit keeps the original calendar date.
  static func normalizedNode(_ node: Record, start: Date, days: Int, last: Int) -> Record? {
    guard let planned = node.data["planDay"]?.numberValue,
      planned.rounded() == planned, planned >= 0, planned < Double(days)
    else { return nil }
    var result = node
    if let date = node.data["completedOn"]?.stringValue {
      guard let actual = CivilDay.date(date) else { return nil }
      result.data["completedDay"] = .number(actual.timeIntervalSince(start) / 86400)
    }
    if let done = result.data["completedDay"]?.numberValue,
      done.rounded() != done || done < 0 || done > Double(last)
    {
      return nil
    }
    return result
  }

  static func validEntry(_ entry: Record, line: Record, start: String, through: String) -> Bool {
    let day = entry.text("day")
    guard let value = entry.data["amount"]?.numberValue, (0...1e12).contains(value),
      CivilDay.date(day) != nil, day >= start, day <= through
    else { return false }
    return entry.text("recordedUnit", unit(line)) == unit(line)
  }

  public struct TaskItem: Identifiable, Sendable {
    public let id: String
    public let lineID: String
    public let title: String
    public let planDay: Int?
    public let done, target: Double
    public let overdue: Bool
    fileprivate let balance: Double
    public var pct: Double { SprintRules.ratio(done, target, complete: balance >= 0) }
    public var excess: Double { max(0, balance) }
    public var remaining: Double { max(0, -balance) }
  }

  public struct Line: Identifiable, Sendable {
    public let record: Record
    public let stages, nodes, entries: [Record]
    fileprivate let exactDone: Decimal
    public var done: Double { SprintRules.number(exactDone) }
    public let total, expected, delta, todayDone, todayTarget: Double
    public let streak: Int
    public let plannedShortfall, requiredAverage: Double
    public var id: String { record.id }
    public func hasReached(_ value: Double) -> Bool {
      guard value.isFinite, let mark = SprintRules.decimal(value) else { return false }
      return exactDone >= mark
    }
    public let pct, expectedPct: Double
  }

  public struct Day: Sendable {
    public let day: String
    public let seconds: Double
    public fileprivate(set) var planned = 0, completed = 0
    public fileprivate(set) var pct = 0.0, expectedPct = 0.0
  }

  public struct ViewData: Sendable {
    public let sprint: Record
    public let reviewBasis: String
    public let lines: [Line]
    public let days: [Day]
    public let todayTasks: [TaskItem]
    public let totalDays, todayIndex: Int
    public let inPeriod: Bool
    public let pct, expectedPct: Double
    public let practiceByDay: [String: Double]
    public var daysLeft: Int { totalDays - todayIndex - 1 }
    public var todayDoneCount: Int { todayTasks.filter { $0.pct >= 1 }.count }
  }

  private static func ordered(_ a: Record, _ b: Record) -> Bool {
    (a.number("order"), a.id) < (b.number("order"), b.id)
  }

  public static func periods(_ rows: [Record]) -> [Record] {
    rows.filter { !$0.deleted && $0.type == "sprint" }.sorted {
      $0.text("startDay") == $1.text("startDay")
        ? ordered($0, $1) : $0.text("startDay") > $1.text("startDay")
    }
  }

  public static func completed(_ node: Record, through index: Int) -> Bool {
    guard let value = node.data["completedDay"]?.numberValue else { return false }
    return value >= 0 && value <= Double(index)
  }

  public static func project(_ sprint: Record, rows: [Record], day: String, now: Date = Date())
    -> ViewData?
  {
    calculate(sprint, index: Index(rows), day: day, sessions: rows, now: now)
  }

  /// History cards need only the score. No timer reads, curve or task construction.
  public static func historyProgress(_ history: [Record], rows: [Record], day: String) -> [String:
    Double]
  {
    let index = Index(rows)
    var result: [String: Double] = [:]
    for sprint in history where !sprint.deleted && sprint.text("status") != "active" {
      result[sprint.id] = calculate(sprint, index: index, day: day, sessions: nil, now: Date())?.pct
    }
    return result
  }

  private static func calculate(
    _ sprint: Record, index graph: Index, day: String, sessions: [Record]?, now: Date
  ) -> ViewData? {
    let start = sprint.text("startDay")
    let end = sprint.text("endDay")
    let last = sprint.text("closedDay", end)
    let through = min(day, last)
    guard !sprint.deleted, ["active", "completed", "archived"].contains(sprint.text("status")),
      start >= "1900-01-01", let a = CivilDay.date(start), let b = CivilDay.date(end),
      let closed = CivilDay.date(last), start <= last, last <= end, CivilDay.date(day) != nil,
      let today = CivilDay.date(through),
      sprint.text("status") != "active"
        || (sprint.data["closedDay"] == nil && sprint.data["closeBasis"] == nil)
    else { return nil }
    let count = Int(b.timeIntervalSince(a) / 86400) + 1
    guard (21...42).contains(count) else { return nil }
    let lastIndex = Int(closed.timeIntervalSince(a) / 86400)
    let index = max(-1, Int(today.timeIntervalSince(a) / 86400))
    let active = sprint.text("status") == "active" && start <= day && day <= end
    let review = basis(
      graph.children(sprint.id),
      undatedHistory: sprint.text("status") != "active" && sprint.data["closedDay"] == nil)
    guard sprint.text("closeBasis", review) == review else { return nil }
    let source = (graph.lines[sprint.id] ?? []).sorted {
      $0.text("kind") == $1.text("kind") ? ordered($0, $1) : $0.text("kind") == "main"
    }
    guard source.filter({ $0.text("kind") == "main" }).count <= 1 else { return nil }
    let domains = Set(sprint.data["domains"]?.strings ?? []).union(
      source.compactMap { $0.data["domainId"]?.stringValue })
    var practice: [String: Double] = [:]
    if let sessions, !domains.isEmpty {
      let relevant = sessions.filter {
        !$0.deleted && $0.type == "session" && domains.contains($0.text("domainId"))
          && $0.text("status") != "cancelled"
      }
      practice = TimeMath.summarize(relevant, now: now).daily.filter {
        start <= $0.key && $0.key <= through
      }
    }
    var days: [Day] =
      sessions == nil
      ? []
      : (0..<count).map { i in
        let label = CivilDay.label(a.addingTimeInterval(Double(i) * 86400))
        return Day(day: label, seconds: practice[label] ?? 0)
      }
    var tasks: [TaskItem] = []
    var lines: [Line] = []
    // Calculate each day's totals once per line. Both the curve and today's
    // score use these same totals, including a partially filled final day.
    var curves: [[(actual: Double, expected: Double)]] = []
    for line in source {
      let main = line.text("kind") == "main"
      let stages = (graph.stages[line.id] ?? []).sorted(by: ordered)
      let allEntries = graph.entries[line.id] ?? []
      guard (main && allEntries.isEmpty) || (!main && stages.isEmpty) else { return nil }
      do { try validateFields("sprintLine", line.data) } catch { return nil }
      var nodes: [Record] = []
      var planned = Array(repeating: 0, count: count)
      var amounts = Array(repeating: 0.0, count: count)
      var todayDone = 0.0
      var target = 0.0
      var todayDelta = 0.0
      for stage in stages {
        for raw in (graph.nodes[stage.id] ?? []).sorted(by: ordered) {
          guard let node = normalizedNode(raw, start: a, days: count, last: lastIndex) else {
            return nil
          }
          nodes.append(node)
          let plan = Int(node.number("planDay"))
          planned[plan] += 1
          let complete = completed(node, through: index)
          if complete { amounts[Int(node.number("completedDay"))] += 1 }
          if active
            && (node.data["completedDay"]?.numberValue == Double(index)
              || (plan <= index && (plan == index || !complete)))
          {
            target += 1
            if complete { todayDone += 1 }
            tasks.append(
              TaskItem(
                id: node.id, lineID: line.id, title: node.title, planDay: plan,
                done: complete ? 1 : 0, target: 1, overdue: plan < index && !complete,
                balance: complete ? 0 : -1))
          }
        }
      }
      let daily = line.number("daily")
      let total = main ? Double(nodes.count) : line.number("total")
      var seen = Set<String>()
      for entry in allEntries {
        let date = entry.text("day")
        guard validEntry(entry, line: line, start: start, through: last),
          seen.insert(date).inserted,
          let t = CivilDay.date(date)
        else { return nil }
        if date <= through { amounts[Int(t.timeIntervalSince(a) / 86400)] = entry.number("amount") }
      }
      guard let targetValue = decimal(total), let perDay = decimal(daily) else { return nil }
      func lineRatio(_ value: Decimal) -> Double {
        ratio(number(value), total, complete: value >= targetValue)
      }
      var done = Decimal.zero
      var expected = Decimal.zero
      var due = Decimal.zero
      var streak = 0
      var curve: [(actual: Double, expected: Double)] = []
      for i in 0..<(sessions == nil ? index + 1 : count) {
        guard let amount = decimal(amounts[i]) else { return nil }
        if !main && i <= index {
          let goal = min(perDay, max(0, targetValue - done))
          if goal > 0 { streak = amount >= goal ? streak + 1 : 0 }
          if active && i == index {
            target = number(goal)
            todayDelta = number(amount - goal)
            todayDone = amounts[i]
          }
        }
        if i <= index { done += amount }
        due = main ? due + Decimal(planned[i]) : min(targetValue, due + perDay)
        if i == index { expected = due }
        if sessions != nil {
          days[i].planned += planned[i]
          if main { days[i].completed += Int(amounts[i]) }
          if total > 0 { curve.append((lineRatio(done), lineRatio(due))) }
        }
      }
      if !main && target > 0 {
        tasks.append(
          TaskItem(
            id: line.id, lineID: line.id, title: line.text("short", line.title),
            planDay: nil, done: todayDone, target: target, overdue: false, balance: todayDelta))
      }
      let entries = allEntries.filter { $0.text("day") <= through }.sorted {
        $0.text("day") < $1.text("day")
      }
      lines.append(
        Line(
          record: line, stages: stages, nodes: nodes, entries: entries, exactDone: done,
          total: total, expected: number(expected), delta: number(done - expected),
          todayDone: todayDone, todayTarget: target, streak: streak,
          plannedShortfall: main ? 0 : number(max(0, targetValue - perDay * Decimal(count))),
          requiredAverage: total / Double(count), pct: lineRatio(done),
          expectedPct: lineRatio(expected)))
      if total > 0 { curves.append(curve) }
    }
    let counted = lines.filter { $0.total > 0 }
    let weight = counted.reduce(0) { $0 + $1.record.number("weight") }
    func weighted(_ read: (Int, Line) -> Double) -> Double {
      var sum = 0.0
      var complete = !counted.isEmpty
      for (position, line) in counted.enumerated() {
        let w = weight > 0 ? line.record.number("weight") : 1
        if w == 0 { continue }
        let part = read(position, line)
        if part < 1 { complete = false }
        sum += part * w
      }
      return ratio(sum, weight > 0 ? weight : Double(counted.count), complete: complete)
    }
    let pct = weighted { _, line in line.pct }
    let expectedPct = weighted { _, line in line.expectedPct }
    for i in days.indices {
      days[i].pct = weighted { position, _ in curves[position][i].actual }
      days[i].expectedPct = weighted { position, _ in curves[position][i].expected }
    }
    tasks.sort { ($0.planDay ?? Int.max) < ($1.planDay ?? Int.max) }
    return ViewData(
      sprint: sprint, reviewBasis: review, lines: lines, days: days, todayTasks: tasks,
      totalDays: count, todayIndex: index, inPeriod: active, pct: pct,
      expectedPct: expectedPct, practiceByDay: practice)
  }

  public static func emptyPlanDeletion(_ view: ViewData) -> [BatchWrite]? {
    guard view.sprint.text("status") == "active",
      view.lines.allSatisfy({ $0.record.text("kind") == "main" && $0.nodes.isEmpty })
    else { return nil }
    let rows = view.lines.flatMap { $0.stages + [$0.record] } + [view.sprint]
    return rows.map {
      BatchWrite(type: $0.type, id: $0.id, baseVersion: $0.version, action: .delete)
    }
  }

  public static func periodError(_ view: ViewData, start: String, end: String, entries: [Record])
    -> String?
  {
    guard let a = CivilDay.date(start), let b = CivilDay.date(end) else {
      return "INVALID_SPRINT_DURATION"
    }
    let last = b.timeIntervalSince(a) / 86400
    guard (20...41).contains(last) else { return "INVALID_SPRINT_DURATION" }
    for line in view.lines {
      for node in line.nodes {
        if let done = node.data["completedDay"]?.numberValue {
          if start != view.sprint.text("startDay") { return "SPRINT_START_LOCKED" }
          if done > last { return "INVALID_SPRINT_COMPLETED_DAY" }
        }
        if node.number("planDay") > last { return "INVALID_SPRINT_PLAN_DAY" }
      }
      if entries.contains(where: {
        !$0.deleted && $0.text("lineId") == line.id
          && ($0.text("day") < start || $0.text("day") > end)
      }) {
        return "SPRINT_ENTRY_OUT_OF_RANGE"
      }
    }
    return nil
  }

  struct InputError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
  }

  private static func validateLine(_ data: [String: JSONValue]) throws {
    guard let weight = data["weight"]?.numberValue, (0...1e12).contains(weight) else {
      throw InputError(message: "请填写有效的线路权重。")
    }
    let main = data["kind"]?.text == "main"
    let total = data["total"]?.numberValue ?? (main ? 1 : 0)
    let daily = data["daily"]?.numberValue ?? 0
    guard total > 0, total <= 1e12,
      main
        ? data["daily"] == nil
        : (data["kind"]?.text == "quantity" && daily > 0 && daily <= 1e12)
    else { throw InputError(message: "请核对线路类型、总量与每日目标。") }
    let values = data["milestoneValues"]?.strings ?? []
    let labels = data["milestoneLabels"]?.strings ?? []
    guard values.count == labels.count else { throw InputError(message: "请核对里程碑名称与数量。") }
    var previous = 0.0
    for raw in values {
      guard let value = Double(raw.trimmingCharacters(in: .whitespacesAndNewlines)), value.isFinite,
        value > previous, main || value <= total
      else {
        throw InputError(message: "里程碑数值需依次增加，且不超过副线总量。")
      }
      previous = value
    }
  }

  // Check merged fields before any offline operation is queued, including rollover batches.
  static func validateFields(_ type: String, _ data: [String: JSONValue]) throws {
    let limits: [String: Int]
    switch type {
    case "sprint":
      if let start = data["startDay"]?.stringValue, start < "1900-01-01" {
        throw InputError(message: "发车日不能早于 1900 年。")
      }
      limits = ["name": 160, "why": 4000, "result": 4000, "goal": 4000]
      if (data["domains"]?.strings.count ?? 0) > 20 {
        throw InputError(message: "每期最多关联 20 个领域。")
      }
    case "sprintStage": limits = ["title": 200, "note": 400]
    case "sprintNode": limits = ["title": 300, "meta": 1000]
    case "sprintEntry": limits = ["note": 2000]
    case "sprintLine":
      limits = ["title": 200, "short": 120, "unit": 40]
      try validateLine(data)
    default: return
    }
    for (field, limit) in limits where (data[field]?.text.utf16.count ?? 0) > limit {
      let names = [
        "title": "标题", "name": "名称", "short": "简称", "unit": "单位", "note": "备注",
        "why": "初衷", "result": "复盘", "goal": "阶段目标", "meta": "说明",
      ]
      throw InputError(message: "\(names[field] ?? field)过长，请缩短到 \(limit) 字以内。")
    }
    for field in ["title", "name", "goal"] {
      if let text = data[field]?.text, text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      {
        throw InputError(message: "请填写名称、标题或目标。")
      }
    }
    for field in ["amount", "weight", "daily", "total"] {
      if let value = data[field]?.numberValue, !(0...1e12).contains(value) {
        throw InputError(message: "数值必须在 0 至 1 万亿之间。")
      }
    }
  }

  public static func newPlan(name: String, goal: String, start: String, end: String)
    -> [BatchWrite]?
  {
    guard let a = CivilDay.date(start), let b = CivilDay.date(end),
      (20...41).contains(Int(b.timeIntervalSince(a) / 86400)),
      !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
      !goal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    else { return nil }
    let id = UUID().uuidString.lowercased()
    let line = UUID().uuidString.lowercased()
    return [
      BatchWrite(
        type: "sprint", id: id, baseVersion: 0, action: .put,
        data: [
          "name": .string(name), "goal": .string(goal), "startDay": .string(start),
          "endDay": .string(end), "status": .string("active"),
        ]),
      BatchWrite(
        type: "sprintLine", id: line, baseVersion: 0, action: .put,
        data: [
          "sprintId": .string(id), "kind": .string("main"), "title": .string("主线"),
          "weight": .number(70), "total": .number(1),
        ]),
      BatchWrite(
        type: "sprintStage", id: UUID().uuidString.lowercased(), baseVersion: 0, action: .put,
        data: [
          "lineId": .string(line), "title": .string("第一阶段"), "order": .number(0),
        ]),
    ]
  }

  public static func finish(_ view: ViewData, day: String, result: String) -> BatchWrite? {
    let sprint = view.sprint
    guard sprint.text("status") == "active", day >= sprint.text("startDay"),
      CivilDay.date(day) != nil
    else { return nil }
    let data: [String: JSONValue] = [
      "closeBasis": .string(view.reviewBasis),
      "status": .string("completed"), "result": .string(result),
      "closedDay": .string(min(day, sprint.text("endDay"))),
    ]
    return BatchWrite(
      type: "sprint", id: sprint.id, baseVersion: sprint.version, action: .patch, data: data)
  }
}
