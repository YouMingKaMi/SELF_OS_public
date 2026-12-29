import Foundation

extension SprintRules {
  /// Called inside the same SQLite write as the outbox insertion. Only inspect
  /// the owning period, never unrelated modules or a screen's cached rows.
  static func checkedWrite(
    type: String, id: String, action: String, data: [String: JSONValue]?, current: Record?,
    today: String, get: (String, String) throws -> Record?, list: (Query) throws -> [Record],
    conflicts: () throws -> Set<String>
  ) throws -> [String: JSONValue]? {
    let removing = action == "delete"
    var payload = data ?? [:]
    var fields = action == "patch" || removing ? current?.data ?? [:] : [:]
    fields.merge(payload) { _, value in value }
    fields = fields.filter { $0.value != .null }
    if !removing { try validateFields(type, fields) }
    func fail(_ message: String) -> InputError { InputError(message: message) }
    func parent(_ type: String, _ parentID: String) throws -> Record {
      guard let row = try get(type, parentID), !row.deleted else {
        throw fail("关联记录已移除，请刷新并核对。")
      }
      return row
    }
    func root(of stageID: String) throws -> Record {
      let stage = try parent("sprintStage", stageID)
      let line = try parent("sprintLine", stage.text("lineId"))
      guard line.text("kind") == "main" else { throw fail("节点只能放在主线上。") }
      return try parent("sprint", line.text("sprintId"))
    }
    func row() -> Record {
      Record(
        id: id, type: type, version: (current?.version ?? 0) + 1, data: fields,
        deleted: removing, updatedAt: "")
    }
    func set(_ key: String, _ value: JSONValue) {
      payload[key] = value
      fields[key] = value == .null ? nil : value
    }
    if type == "sprint" {
      if removing {
        guard current?.text("status") == "active" else { throw fail("请先重新打开本期。") }
        return nil
      }
      let after = row()
      let active = after.text("status") == "active"
      let closing = !active && current?.text("status") == "active"
      guard ["active", "completed", "archived"].contains(after.text("status")),
        !after.text("name").isEmpty, !after.text("goal").isEmpty
      else { throw fail("请填写本期名称和目标。") }
      if current == nil && !active { throw fail("新一期必须从进行中开始。") }
      if let current, current.text("status") != "active" || closing {
        var allowed: Set<String> = ["result", "status"]
        if active || closing { allowed.formUnion(["closedDay", "closeBasis"]) }
        guard
          current.data.filter({ !allowed.contains($0.key) })
            == fields.filter({ !allowed.contains($0.key) })
        else { throw fail("已结束的计划只能补复盘、归档或重新打开。") }
      }
      if active,
        try list(Query("sprint", equals: ["status": "active"])).contains(where: { $0.id != id })
      {
        throw fail("请先结束当前 Sprint。")
      }
      let previousDomains = current?.data["domains"]?.strings ?? []
      for domain in fields["domains"]?.strings ?? [] where !previousDomains.contains(domain) {
        _ = try parent("domain", domain)
      }
      let blocked = closing ? try conflicts() : []
      let includeDeleted = !blocked.isEmpty
      func children(_ type: String, _ key: String, _ value: String) throws -> [Record] {
        try list(Query(type, equals: [key: value], includeDeleted: includeDeleted))
      }
      let lines = try children("sprintLine", "sprintId", id)
      let stages = try lines.flatMap { try children("sprintStage", "lineId", $0.id) }
      let nodes = try stages.flatMap { try children("sprintNode", "stageId", $0.id) }
      let entries = try lines.flatMap { try children("sprintEntry", "lineId", $0.id) }
      let all = lines + stages + nodes + entries
      guard blocked.isDisjoint(with: all.map(\.id)) else { throw fail("请先处理本期的同步异常，再结束或换期。") }
      if let current, current.text("startDay") != after.text("startDay"),
        nodes.contains(where: {
          !$0.deleted && ($0.data["completedOn"] != nil || $0.data["completedDay"] != nil)
        })
      {
        throw fail("已有完成节点，发车日已锁定。")
      }
      if closing {
        guard after.data["closeBasis"] != nil, after.data["closedDay"] != nil else {
          throw fail("请重新核对本期记录后再结束。")
        }
      }
      guard active || after.text("startDay") <= today, after.text("closedDay") <= today,
        let view = project(after, rows: all, day: today),
        entries.allSatisfy({ $0.deleted || $0.text("day") <= today }),
        view.lines.flatMap(\.nodes).allSatisfy({
          ($0.data["completedDay"]?.numberValue ?? -1) <= Double(view.todayIndex)
        })
      else { throw fail("本期日期或记录已变化，请核对后重试。") }
      return payload
    }

    if !removing && type != "sprintEntry" && fields["title"] == nil { throw fail("请填写标题。") }
    let sprint: Record
    switch type {
    case "sprintLine":
      let line = row()
      sprint = try parent("sprint", line.text("sprintId"))
      if let current {
        guard current.text("sprintId") == line.text("sprintId"),
          current.text("kind") == line.text("kind")
        else { throw fail("不能更换线路类型或所属期。") }
        if !removing, unit(current) != unit(line),
          try !list(Query("sprintEntry", equals: ["lineId": id], limit: 1)).isEmpty
        {
          throw fail("这条副线已有记录，不能更换单位。请新建副线。")
        }
      }
      if !removing {
        if let domain = fields["domainId"]?.stringValue { _ = try parent("domain", domain) }
        if line.text("kind") == "main",
          try list(Query("sprintLine", equals: ["sprintId": sprint.id, "kind": "main"]))
            .contains(where: { $0.id != id })
        {
          throw fail("请核对主线，每期只能有一条。")
        }
      }
    case "sprintStage", "sprintEntry":
      let line = try parent("sprintLine", row().text("lineId"))
      guard current == nil || current?.text("lineId") == line.id,
        line.text("kind") == (type == "sprintStage" ? "main" : "quantity")
      else { throw fail("所属线路已变化，请核对。") }
      sprint = try parent("sprint", line.text("sprintId"))
      if type == "sprintEntry" && !removing {
        let day = row().text("day")
        guard current == nil || current?.text("day") == day,
          validEntry(
            row(), line: line, start: sprint.text("startDay"),
            through: min(today, sprint.text("endDay")))
        else { throw fail("打卡日期、数量或单位已变化，请核对后重试。") }
        guard
          try !list(Query("sprintEntry", equals: ["lineId": line.id, "day": day])).contains(where: {
            $0.id != id
          })
        else { throw fail("这一天已有打卡，请编辑原记录。") }
        set("recordedUnit", .string(unit(line)))
      }
    case "sprintNode":
      sprint = try root(of: row().text("stageId"))
      if let current, row().text("stageId") != current.text("stageId"),
        try root(of: current.text("stageId")).id != sprint.id
      {
        throw fail("不能跨期移动节点。")
      }
      if !removing {
        guard let start = CivilDay.date(sprint.text("startDay")),
          let end = CivilDay.date(sprint.text("endDay")),
          let now = CivilDay.date(today),
          let node = normalizedNode(
            row(), start: start,
            days: Int(end.timeIntervalSince(start) / 86400) + 1,
            last: Int(min(end, now).timeIntervalSince(start) / 86400))
        else { throw fail("节点计划日或完成日不在有效周期内。") }
        if let actual = node.data["completedOn"] {
          set("completedOn", actual)
          if let offset = node.data["completedDay"] { set("completedDay", offset) }
        } else if let offset = node.data["completedDay"]?.numberValue,
          current?.data["completedDay"]?.numberValue != offset
        {
          throw fail("请重新选择实际完成日期。")
        }
      }
    default: throw fail("无法识别这条 Sprint 记录。")
    }
    guard sprint.text("status") == "active" else { throw fail("本期已结束，请先重新打开。") }
    return removing ? nil : payload
  }

  public static func errorMessage(_ raw: String?) -> String {
    let s = raw ?? ""
    let pairs: [(String, String)] = [
      ("MISSING_REFERENCE:domainId", "计划关联的领域已移除，请核对领域。"),
      ("INVALID_SPRINT_CLOSED_DAY", "请核对实际结束日，不能早于开始或晚于今天。"),
      ("SPRINT_ORPHAN", "这条记录缺少所属计划，请先核对同步和备份。"),
      ("DUPLICATE_ACTIVE_SPRINT", "当前已有进行中的 Sprint，请先结束当前期。"),
      ("SPRINT_REVIEW_REQUIRED", "本期的记录已变化，请先核对后再结束。"),
      ("SPRINT_UNIT_LOCKED", "已有打卡，不能更换单位。请新建副线。"),
      ("SPRINT_UNIT_CHANGED", "记录单位有变化，请对照原打卡核对。"),
      ("SPRINT_DATE_REVIEW_REQUIRED", "旧记录缺少实际完成日，请核对后重新打勾。"),
      ("SPRINT_UNIT_REVIEW_REQUIRED", "旧记录缺少打卡单位，请先核对。"),
      ("SPRINT_START_LOCKED", "已有完成节点，发车日已锁定。"),
      ("INVALID_SPRINT_PLAN_DAY", "有节点的计划日超出了新周期范围。"),
      ("INVALID_SPRINT_COMPLETED_DAY", "有节点的完成日超出周期范围。"),
      ("SPRINT_ENTRY_OUT_OF_RANGE", "实际完成日或打卡日超出范围，请核对本期起止日期。"),
      ("SPRINT_FUTURE_RECORD", "不能提前填写未来日期的记录。"),
      ("SPRINT_CLOSED", "该 Sprint 已结束或归档，请先重新打开。"),
      ("REFERENCED_BY_LIVE_RECORD", "仍有子项未移走，请先删除或移走子项。"),
      ("DUPLICATE_SPRINT_ENTRY", "当天已有记录，请刷新后直接编辑原记录。"),
      ("INVALID_SPRINT_DURATION", "周期必须为 21–42 天（3–6 周）。"),
    ]
    for (code, msg) in pairs where s.contains(code) { return msg }
    return s.isEmpty ? "保存失败，请稍后重试。" : s
  }

}
