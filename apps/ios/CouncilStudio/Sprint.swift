import CouncilCore
import SwiftUI

private struct SprintLineViewData: Identifiable {
  let record: Record
  let nodes: [Record]
  let entries: [Record]
  var id: String { record.id }
}

struct SprintScreen: View {
  @Environment(Studio.self) private var studio
  @Environment(\.businessDay) private var businessDay

  private var active: Record? {
    studio.all("sprint").first { !$0.deleted && $0.text("status") == "active" }
  }

  var body: some View {
    let _ = studio.revision("sprint", "sprintLine", "sprintStage", "sprintNode", "sprintEntry")
    Page {
      if let sprint = active {
        sprintBody(sprint)
      } else {
        ContentUnavailableView("还没有运行中的 Sprint", systemImage: "point.3.connected.trianglepath.dotted", description: Text("切换到测试版后，从 Mac 或 Web 端创建一个 3–6 周 Sprint。"))
          .frame(maxWidth: .infinity).padding(.top, 80)
      }
    }
    .navigationTitle("Sprint")
    .toolbarBackground(Ink.bg, for: .navigationBar)
  }

  @ViewBuilder
  private func sprintBody(_ sprint: Record) -> some View {
    let start = sprint.text("startDay")
    let end = sprint.text("endDay")
    let totalDays = max(1, dayDistance(start, end) + 1)
    let todayIndex = min(totalDays - 1, max(-1, dayDistance(start, businessDay)))
    let lines = lineViews(for: sprint)
    let main = lines.first { $0.record.text("kind") == "main" }
    let sides = lines.filter { $0.record.text("kind") == "quantity" }
    let mainDone = main?.nodes.filter { completedIndex($0) != nil && completedIndex($0)! <= todayIndex }.count ?? 0
    let mainTotal = main?.nodes.count ?? 0
    let sideProgress = sides.map { quantityDone($0, through: businessDay) / max(1, $0.record.number("total")) }
    let overall = ((mainTotal > 0 ? Double(mainDone) / Double(mainTotal) : 0) * 0.7 + sideProgress.reduce(0, +) * 0.3 / Double(max(1, sideProgress.count)))

    Card(icon: "point.3.connected.trianglepath.dotted", title: sprint.text("name"), meta: "测试版") {
      Text(sprint.text("goal")).font(Ink.body).foregroundStyle(Ink.text2)
      HStack(spacing: 20) {
        Metric(label: "整体进度", value: percent(overall))
        Metric(label: "距终点", value: "\(max(0, totalDays - max(0, todayIndex + 1))) 天")
        Metric(label: "截止", value: end)
      }
    }

    if let main {
      Card(icon: "point.3.connected.trianglepath.dotted", title: "主线 · \(main.record.text("title"))", meta: "\(mainDone) / \(mainTotal) 站") {
        VStack(alignment: .leading, spacing: 8) {
          ForEach(main.nodes) { node in
            let done = completedIndex(node).map { $0 <= todayIndex } == true
            Button { toggle(node, todayIndex: todayIndex) } label: {
              HStack(spacing: 10) {
                Image(systemName: done ? "checkmark.circle.fill" : "circle")
                  .foregroundStyle(done ? Ink.live : Ink.text3)
                VStack(alignment: .leading, spacing: 2) {
                  Text(node.text("title")).font(Ink.row).foregroundStyle(done ? Ink.text3 : Ink.text)
                  Text(node.text("meta")).font(Ink.meta).foregroundStyle(Ink.text3)
                }
                Spacer()
                Text("#\(Int(node.number("planDay")) + 1)").font(Ink.meta.monospacedDigit()).foregroundStyle(Ink.text3)
              }
            }.buttonStyle(.plain)
          }
        }
      }
    }

    ForEach(sides) { line in
      let total = max(1, line.record.number("total"))
      let done = quantityDone(line, through: businessDay)
      let today = quantityToday(line, day: businessDay)
      Card(icon: "chart.bar.xaxis", title: line.record.text("short", line.record.text("title")), meta: "\(format(done)) / \(format(total)) \(line.record.text("unit"))") {
        ProgressView(value: min(1, done / total))
          .tint(Ink.text)
        HStack {
          Text("今日 \(format(today)) / \(format(line.record.number("daily"))) \(line.record.text("unit"))")
            .font(Ink.meta).foregroundStyle(Ink.text3)
          Spacer()
          Stepper(value: Binding(get: { Int(today) }, set: { value in saveQuantity(line, day: businessDay, amount: Double(max(0, value))) }), in: 0...100_000) {
            Text("调整").font(Ink.meta)
          }.labelsHidden()
        }
      }
    }

    if !mainNodes(main).isEmpty || !sides.isEmpty {
      Card(title: "今日区间", meta: businessDay) {
        Text("线路图记录的是完成了什么，个人推进台继续记录投入了多长时间。")
          .font(Ink.meta).foregroundStyle(Ink.text3)
      }
    }

    let previous = studio.all("sprint")
      .filter { !$0.deleted && $0.id != sprint.id && $0.text("status") != "active" }
      .sorted { $0.text("endDay") > $1.text("endDay") }
    if !previous.isEmpty {
      Card(title: "已通车线路", meta: "\(previous.count) 期") {
        VStack(alignment: .leading, spacing: 10) {
          ForEach(previous.prefix(5)) { item in
            HStack(spacing: 10) {
              VStack(alignment: .leading, spacing: 2) {
                Text(item.text("name")).font(Ink.row).foregroundStyle(Ink.text)
                Text("\(item.text("startDay")) → \(item.text("endDay"))")
                  .font(Ink.meta).foregroundStyle(Ink.text3)
              }
              Spacer()
              Text("\(historicalPercent(item))%")
                .font(Ink.meta.monospacedDigit()).foregroundStyle(Ink.text2)
            }
          }
        }
      }
    }
  }

  private func lineViews(for sprint: Record) -> [SprintLineViewData] {
    let lines = studio.all("sprintLine").filter { $0.text("sprintId") == sprint.id }
      .sorted { ($0.number("order"), $0.text("kind")) < ($1.number("order"), $1.text("kind")) }
    let stages = studio.all("sprintStage")
    let nodes = studio.all("sprintNode")
    let entries = studio.all("sprintEntry")
    return lines.map { line in
      let stageIDs = stages.filter { $0.text("lineId") == line.id }.sorted { $0.number("order") < $1.number("order") }.map(\.id)
      return SprintLineViewData(
        record: line,
        nodes: nodes.filter { stageIDs.contains($0.text("stageId")) }.sorted { $0.number("order") < $1.number("order") },
        entries: entries.filter { $0.text("lineId") == line.id }.sorted { $0.text("day") < $1.text("day") }
      )
    }
  }

  private func mainNodes(_ line: SprintLineViewData?) -> [Record] { line?.nodes ?? [] }
  private func completedIndex(_ node: Record) -> Int? { node.data["completedDay"]?.numberValue.map(Int.init) }
  private func quantityToday(_ line: SprintLineViewData, day: String) -> Double { line.entries.first { $0.text("day") == day }?.number("amount") ?? 0 }
  private func quantityDone(_ line: SprintLineViewData, through day: String) -> Double { line.entries.filter { $0.text("day") <= day }.reduce(0) { $0 + $1.number("amount") } }
  private func toggle(_ node: Record, todayIndex: Int) {
    let done = completedIndex(node).map { $0 <= todayIndex } == true
    Task { await studio.update(node, ["completedDay": done ? .null : .number(Double(max(0, todayIndex)))]) }
  }
  private func saveQuantity(_ line: SprintLineViewData, day: String, amount: Double) {
    let current = line.entries.first { $0.text("day") == day }
    var data: [String: JSONValue] = ["lineId": .string(line.record.id), "day": .string(day), "amount": .number(max(0, amount))]
    if let current { Task { await studio.save("sprintEntry", data, id: current.id, editBase: current) } }
    else { data["note"] = .string(""); Task { await studio.save("sprintEntry", data) } }
  }

  private func historicalPercent(_ sprint: Record) -> Int {
    let lines = studio.all("sprintLine").filter { $0.text("sprintId") == sprint.id }
    let stages = studio.all("sprintStage")
    let nodes = studio.all("sprintNode")
    let sprintNodes = lines.flatMap { line in
      let stageIDs = stages.filter { $0.text("lineId") == line.id }.map(\.id)
      return nodes.filter { stageIDs.contains($0.text("stageId")) }
    }
    guard !sprintNodes.isEmpty else { return 0 }
    let done = sprintNodes.filter { $0.data["completedDay"]?.numberValue != nil }.count
    return Int((Double(done) / Double(sprintNodes.count) * 100).rounded())
  }

  private func dayDistance(_ start: String, _ end: String) -> Int {
    guard let a = ISO8601DateFormatter.date(from: start), let b = ISO8601DateFormatter.date(from: end) else { return 0 }
    return Int(b.timeIntervalSince(a) / 86_400)
  }
  private func percent(_ value: Double) -> String { "\(Int((value * 100).rounded()))%" }
  private func format(_ value: Double) -> String { value.rounded() == value ? String(Int(value)) : String(format: "%.1f", value) }
}

private struct Metric: View {
  let label: String
  let value: String
  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(label).font(Ink.micro).foregroundStyle(Ink.text3)
      Text(value).font(Ink.figureSmall).foregroundStyle(Ink.text).monospacedDigit()
    }
  }
}

private extension ISO8601DateFormatter {
  static func date(from day: String) -> Date? { ISO8601DateFormatter().date(from: day + "T00:00:00Z") }
}

