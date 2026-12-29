import CouncilCore
import SwiftUI

// MARK: - Focus Helpers

enum FocusFormat {
  static func number(_ value: Double) -> String {
    if abs(value - value.rounded()) < 0.05 { return String(Int(value.rounded())) }
    return String(format: "%.1f", value)
  }

  static func cadenceLabel(_ progress: LongFocusProgress) -> String {
    let prefix = progress.period == "month" ? "本月" : "本周"
    if progress.unit == "minutes" {
      let cur = Clock.span(progress.current * 60)
      let tgt = Clock.span(progress.target * 60)
      return progress.target > 0 ? "\(prefix) \(cur) / \(tgt)" : "\(prefix) \(cur)"
    }
    let unit = progress.unit == "times" ? "次" : ""
    if progress.target > 0 {
      return "\(prefix) \(number(progress.current))/\(number(progress.target))\(unit)"
    }
    return "\(prefix) \(number(progress.current))\(unit)"
  }

  static func statusLabel(_ status: String) -> String {
    switch status {
    case "active": "进行中"
    case "paused": "已暂停"
    case "completed": "已达成"
    case "archived": "已归档"
    default: status
    }
  }
}

// MARK: - Today Top Focus Action Card

struct TodayFocusCard: View {
  @Environment(Studio.self) private var studio
  @AppStorage("studio-practice-pomodoro") private var pomodoro = false
  var onOpen: () -> Void = {}
  @State private var selectedFocus: Record?
  @State private var creating = false

  private var activeFocuses: [Record] {
    studio.all("focus")
      .filter { $0.text("status", "active") == "active" }
      .sorted { ($0.number("order"), $0.updatedAt) < ($1.number("order"), $1.updatedAt) }
  }

  var body: some View {
    let items = activeFocuses
    let domains = studio.all("domain").sorted { $0.number("order") < $1.number("order") }
    let tasks = studio.all("task")
    let sessions = studio.all("session")
    let habits = studio.all("habit")
    let habitRules = studio.all("habitRule")
    let habitLogs = studio.all("habitLog")
    let now = Date()

    VStack(alignment: .leading, spacing: 14) {
      Button(action: onOpen) {
        HStack(spacing: 8) {
          Image(systemName: "target")
            .font(.system(size: 14, weight: .medium))
            .foregroundStyle(Ink.text2)
            .frame(width: 18)
          Text("当下焦点").font(Ink.title).foregroundStyle(Ink.text)
          Spacer(minLength: 8)
          Text(items.isEmpty ? "去设定" : "\(items.count) 项在手")
            .font(Ink.meta).foregroundStyle(items.count > 5 ? Ink.amber : Ink.text3).monospacedDigit()
          Image(systemName: "chevron.right")
            .font(.system(size: 12, weight: .semibold))
            .foregroundStyle(Ink.text3)
        }
        .padding(.vertical, 2)
        .contentShape(Rectangle())
      }.buttonStyle(.plain)

      if items.isEmpty {
        HStack {
          VStack(alignment: .leading, spacing: 4) {
            Text("设定当下最想推进的 3–5 件事").font(Ink.row).foregroundStyle(Ink.text2)
            Text("把短期验收项目和长期节奏锚定在首页顶部").font(.system(size: 12)).foregroundStyle(Ink.text3)
          }
          Spacer(minLength: 10)
          Button("新建") { creating = true }
            .buttonStyle(PillStyle(prominent: true, compact: true))
        }
      } else {
        VStack(spacing: 0) {
          ForEach(Array(items.prefix(5).enumerated()), id: \.element.id) { index, item in
            if index > 0 { Hairline() }
            let isLong = item.text("kind", "short") == "long"
            let shortP = FocusRules.shortProgress(focus: item, tasks: tasks)
            let longP = FocusRules.longProgress(
              focus: item, sessions: sessions, habits: habits, habitRules: habitRules,
              habitLogs: habitLogs, now: now)
            let ratio = isLong ? longP.ratio : shortP.ratio
            let metricText: String = {
              if isLong { return FocusFormat.cadenceLabel(longP) }
              if shortP.target > 0 { return "\(Int(shortP.current))/\(Int(shortP.target))" }
              let target = item.text("targetDate")
              return target.isEmpty ? "短期推进" : "目标 \(Day.short(target))"
            }()
            let nextAction = item.text("nextAction").trimmingCharacters(in: .whitespacesAndNewlines)
            let targetDomain = studio.record(item.text("domainId"), in: "domain") ?? domains.first
            let runningHere = studio.runningSession?.text("focusId") == item.id

            HStack(spacing: 12) {
              Button {
                selectedFocus = item
              } label: {
                VStack(alignment: .leading, spacing: 4) {
                  HStack(spacing: 6) {
                    Text(item.title)
                      .font(.system(size: 15, weight: .semibold))
                      .foregroundStyle(Ink.text)
                      .lineLimit(2).multilineTextAlignment(.leading)
                    if runningHere {
                      Circle().fill(Ink.amber).frame(width: 6, height: 6)
                    }
                    Spacer(minLength: 0)
                  }
                  Text(metricText)
                    .font(.system(size: 11.5, weight: .medium)).monospacedDigit()
                    .foregroundStyle(Ink.text3)
                    .lineLimit(1).minimumScaleFactor(0.85)
                  if !nextAction.isEmpty {
                    Text("下一步：\(nextAction)")
                      .font(.system(size: 12.5))
                      .foregroundStyle(Ink.text2)
                      .lineLimit(2)
                  }
                  if (isLong && longP.target > 0) || (!isLong && shortP.target > 0) {
                    Meter(value: ratio, tint: isLong ? Ink.text2 : Ink.text, height: 4)
                  }
                }
                .contentShape(Rectangle())
              }.buttonStyle(.plain)

              if let targetDomain, studio.runningSession == nil {
                Button {
                  let act = studio.record(item.text("activityId"), in: "activity")
                  Task { await studio.start(domain: targetDomain, activity: act, focus: item, pomodoro: pomodoro) }
                } label: {
                  Image(systemName: "play.fill")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(.black)
                    .frame(width: 34, height: 34)
                    .background(Ink.text, in: Circle())
                    .frame(width: 44, height: 44)
                    .contentShape(Circle())
                }
                .buttonStyle(.plain)
                .padding(.trailing, -5)
                .accessibilityLabel("开始推进 \(item.title)")
              }
            }
            .padding(.vertical, 10)
          }
        }
        if items.count > 5 {
          Button(action: onOpen) {
            Text("还有 \(items.count - 5) 项焦点 · 建议精简至 3–5 项")
              .font(.system(size: 12))
              .foregroundStyle(Ink.amber)
          }.buttonStyle(.plain)
        }
      }
    }
    .padding(Ink.pad)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Ink.card, in: RoundedRectangle(cornerRadius: Ink.radius, style: .continuous))
    .sheet(item: $selectedFocus) { item in
      NavigationStack {
        FocusDetailScreen(focusId: item.id)
          .toolbar {
            ToolbarItem(placement: .cancellationAction) {
              Button("关闭") { selectedFocus = nil }
            }
          }
      }.studioSheet()
    }
    .sheet(isPresented: $creating) {
      FocusEditorSheet(record: nil)
    }
  }
}

// MARK: - Focus Main Screen

struct FocusScreen: View {
  @Environment(Studio.self) private var studio
  @State private var statusFilter = "active"
  @State private var creating = false
  @State private var editing: Record?

  private var allFocuses: [Record] {
    studio.all("focus").sorted { ($0.number("order"), $0.updatedAt) < ($1.number("order"), $1.updatedAt) }
  }

  private var activeCount: Int {
    allFocuses.filter { $0.text("status", "active") == "active" }.count
  }

  private var filtered: [Record] {
    allFocuses.filter {
      let s = $0.text("status", "active")
      if statusFilter == "active" { return s == "active" || s == "paused" }
      return s == statusFilter
    }
  }

  var body: some View {
    let shorts = filtered.filter { $0.text("kind", "short") == "short" }
    let longs = filtered.filter { $0.text("kind", "short") == "long" }
    let tasks = studio.all("task")
    let sessions = studio.all("session")
    let habits = studio.all("habit")
    let habitRules = studio.all("habitRule")
    let habitLogs = studio.all("habitLog")
    let domains = studio.all("domain").sorted { $0.number("order") < $1.number("order") }
    let now = Date()

    Page {
      // Overview Hero
      Card(icon: "target", title: "在手焦点", meta: "建议 3–5 项") {
        HStack(alignment: .lastTextBaseline) {
          Figure(value: "\(activeCount)", unit: "/ 5 项进行中", font: Ink.figureMid)
          Spacer()
          Button {
            creating = true
          } label: {
            Label("新焦点", systemImage: "plus")
          }.buttonStyle(PillStyle(prominent: true, compact: true))
        }
        if activeCount > 5 {
          HStack(spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Ink.amber)
            Text("当前在手焦点超过 5 项，容易分散注意力。建议暂停或归档次要项。")
              .font(.system(size: 12.5)).foregroundStyle(Ink.amber)
          }
          .padding(10)
          .frame(maxWidth: .infinity, alignment: .leading)
          .background(Ink.amber.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        Picker("状态", selection: $statusFilter) {
          Text("在手 (\(allFocuses.filter { ["active", "paused"].contains($0.text("status", "active")) }.count))").tag("active")
          Text("已达成 (\(allFocuses.filter { $0.text("status") == "completed" }.count))").tag("completed")
          Text("已归档 (\(allFocuses.filter { $0.text("status") == "archived" }.count))").tag("archived")
        }.pickerStyle(.segmented)
      }

      if !shorts.isEmpty {
        SectionLabel(text: "短期推进", trailing: "\(shorts.count) 项")
        ForEach(shorts) { item in
          NavigationLink {
            FocusDetailScreen(focusId: item.id)
          } label: {
            FocusRowCard(
              focus: item,
              shortProgress: FocusRules.shortProgress(focus: item, tasks: tasks),
              longProgress: nil,
              timeSummary: FocusRules.focusTimeSummary(focusId: item.id, sessions: sessions, now: now),
              domain: studio.record(item.text("domainId"), in: "domain") ?? domains.first
            )
          }.buttonStyle(.plain)
            .contextMenu {
              Button("编辑焦点", systemImage: "pencil") { editing = item }
              if item.text("status") != "completed" {
                Button("标记已达成", systemImage: "checkmark.seal") {
                  Task { await studio.update(item, ["status": .string("completed"), "completedAt": .string(Day.today)]) }
                }
              }
              if item.text("status") != "archived" {
                Button("归档", systemImage: "archivebox") {
                  Task { await studio.update(item, ["status": .string("archived")]) }
                }
              } else {
                Button("恢复进行中", systemImage: "arrow.uturn.backward") {
                  Task { await studio.update(item, ["status": .string("active")]) }
                }
              }
            }
        }
      }

      if !longs.isEmpty {
        SectionLabel(text: "长期投入", trailing: "\(longs.count) 项")
        ForEach(longs) { item in
          NavigationLink {
            FocusDetailScreen(focusId: item.id)
          } label: {
            FocusRowCard(
              focus: item,
              shortProgress: nil,
              longProgress: FocusRules.longProgress(
                focus: item, sessions: sessions, habits: habits, habitRules: habitRules,
                habitLogs: habitLogs, now: now),
              timeSummary: FocusRules.focusTimeSummary(focusId: item.id, sessions: sessions, now: now),
              domain: studio.record(item.text("domainId"), in: "domain") ?? domains.first
            )
          }.buttonStyle(.plain)
            .contextMenu {
              Button("编辑焦点", systemImage: "pencil") { editing = item }
              if item.text("status") != "archived" {
                Button("归档", systemImage: "archivebox") {
                  Task { await studio.update(item, ["status": .string("archived")]) }
                }
              } else {
                Button("恢复进行中", systemImage: "arrow.uturn.backward") {
                  Task { await studio.update(item, ["status": .string("active")]) }
                }
              }
            }
        }
      }

      if filtered.isEmpty {
        Card {
          EmptyNote(
            text: statusFilter == "active"
              ? "还没有在手焦点。把这一阶段最核心的 3–5 件事写在这里。"
              : "这个分类下还没有记录。",
            icon: "target"
          )
        }
      }
    }
    .studioScreen("当下焦点")
    .toolbar(.hidden, for: .tabBar)
    .toolbar {
      Button {
        creating = true
      } label: {
        Image(systemName: "plus")
      }.accessibilityLabel("新建焦点")
    }
    .sheet(isPresented: $creating) { FocusEditorSheet(record: nil) }
    .sheet(item: $editing) { rec in FocusEditorSheet(record: rec) }
  }
}

private struct FocusRowCard: View {
  @Environment(Studio.self) private var studio
  @AppStorage("studio-practice-pomodoro") private var pomodoro = false
  let focus: Record
  let shortProgress: ShortFocusProgress?
  let longProgress: LongFocusProgress?
  let timeSummary: FocusTimeSummary
  let domain: Record?

  var body: some View {
    let isLong = focus.text("kind", "short") == "long"
    let status = focus.text("status", "active")
    let nextAction = focus.text("nextAction").trimmingCharacters(in: .whitespacesAndNewlines)
    let targetDate = focus.text("targetDate")
    let ratio = isLong ? (longProgress?.ratio ?? 0) : (shortProgress?.ratio ?? 0)
    let showMeter = isLong ? (longProgress?.target ?? 0) > 0 : (shortProgress?.target ?? 0) > 0
    let runningHere = studio.runningSession?.text("focusId") == focus.id

    Card {
      VStack(alignment: .leading, spacing: 10) {
        HStack(alignment: .top, spacing: 10) {
          VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
              Text(isLong ? "长期" : "短期")
                .font(.system(size: 10.5, weight: .semibold))
                .foregroundStyle(Ink.text2)
                .padding(.horizontal, 7).padding(.vertical, 2)
                .background(Ink.raised, in: Capsule())
              if status != "active" {
                Text(FocusFormat.statusLabel(status))
                  .font(.system(size: 10.5, weight: .medium))
                  .foregroundStyle(status == "completed" ? Ink.live : Ink.text3)
                  .padding(.horizontal, 7).padding(.vertical, 2)
                  .background(Ink.raised, in: Capsule())
              }
              if runningHere {
                Text("正在计时")
                  .font(.system(size: 10.5, weight: .semibold))
                  .foregroundStyle(Ink.amber)
              }
            }
            Text(focus.title)
              .font(.system(size: 17, weight: .semibold))
              .foregroundStyle(Ink.text)
              .multilineTextAlignment(.leading)
              .lineLimit(2)
          }
          Spacer(minLength: 6)
          if status == "active", let domain, studio.runningSession == nil {
            Button {
              let act = studio.record(focus.text("activityId"), in: "activity")
              Task { await studio.start(domain: domain, activity: act, focus: focus, pomodoro: pomodoro) }
            } label: {
              Image(systemName: "play.fill")
                .font(.system(size: 13, weight: .bold))
                .foregroundStyle(.black)
                .frame(width: 38, height: 38)
                .background(Ink.text, in: Circle())
                .frame(width: 44, height: 44)
                .contentShape(Circle())
            }.buttonStyle(.plain).padding(-4).accessibilityLabel("开始推进 \(focus.title)")
          }
        }

        if !nextAction.isEmpty {
          HStack(alignment: .top, spacing: 6) {
            Image(systemName: "arrow.right.circle.fill")
              .font(.system(size: 12))
              .foregroundStyle(Ink.text2)
              .padding(.top, 2)
            Text(nextAction)
              .font(.system(size: 13.5))
              .foregroundStyle(Ink.text2)
              .lineLimit(2)
          }
        }

        if showMeter {
          VStack(alignment: .leading, spacing: 5) {
            Meter(value: ratio, tint: status == "completed" ? Ink.live : Ink.text, height: 5)
            HStack(spacing: 8) {
              if let lp = longProgress {
                Text(FocusFormat.cadenceLabel(lp)).lineLimit(1).minimumScaleFactor(0.85)
              } else if let sp = shortProgress {
                Text("验收 \(Int(sp.acceptance.current))/\(Int(sp.acceptance.target)) · 任务 \(Int(sp.tasks.current))/\(Int(sp.tasks.target))")
                  .lineLimit(1).minimumScaleFactor(0.85)
              }
              Spacer(minLength: 4)
              Text("\(Int((ratio * 100).rounded()))%")
                .lineLimit(1).fixedSize(horizontal: true, vertical: false)
            }.font(.system(size: 11.5)).monospacedDigit().foregroundStyle(Ink.text3)
          }
        }

        FlowLayout(spacing: 10) {
          if let d = studio.record(focus.text("domainId"), in: "domain") {
            Label(d.title, systemImage: "scope").lineLimit(1)
          }
          if !targetDate.isEmpty {
            Label("目标 \(Day.short(targetDate))", systemImage: "flag").lineLimit(1)
          }
          if timeSummary.totalSeconds > 0 {
            Label("本周 \(Clock.span(timeSummary.weekSeconds))", systemImage: "clock").lineLimit(1)
          }
        }.font(.system(size: 11.5)).monospacedDigit().foregroundStyle(Ink.text3)
      }
    }
  }
}

// MARK: - Focus Detail Screen (All 4 Module Links)

struct FocusDetailScreen: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  @AppStorage("studio-practice-pomodoro") private var pomodoro = false
  let focusId: String

  @State private var editingFocus = false
  @State private var addingTask = false
  @State private var editingTask: Record?
  @State private var newAcceptance = ""
  @State private var quickNextAction = ""
  @State private var editingNext = false
  @State private var confirmDelete = false

  private var focus: Record? { studio.record(focusId, in: "focus") }

  var body: some View {
    if let focus {
      let isLong = focus.text("kind", "short") == "long"
      let status = focus.text("status", "active")
      let tasks = studio.all("task").filter { $0.text("focusId") == focus.id && $0.text("status") != "discarded" }
      let sessions = studio.all("session")
      let habits = studio.all("habit")
      let habitRules = studio.all("habitRule")
      let habitLogs = studio.all("habitLog")
      let now = Date()
      let shortP = FocusRules.shortProgress(focus: focus, tasks: tasks)
      let longP = FocusRules.longProgress(
        focus: focus, sessions: sessions, habits: habits, habitRules: habitRules,
        habitLogs: habitLogs, now: now)
      let timeSummary = FocusRules.focusTimeSummary(focusId: focus.id, sessions: sessions, now: now)
      let acceptance = FocusRules.acceptanceItems(focus)
      let checkedSet = Set(focus.data["checkedAcceptanceIds"]?.strings ?? [])
      let boundHabitIds = Set(focus.data["habitIds"]?.strings ?? [])
      let linkedHabits = habits.filter { boundHabitIds.contains($0.id) }
      let boundAchIds = Set(focus.data["achievementIds"]?.strings ?? [])
      let linkedAchievements = studio.all("achievement").filter {
        boundAchIds.contains($0.id) || $0.text("sourceFocusId") == focus.id
      }
      let domains = studio.all("domain").sorted { $0.number("order") < $1.number("order") }
      let targetDomain = studio.record(focus.text("domainId"), in: "domain") ?? domains.first
      let runningHere = studio.runningSession?.text("focusId") == focus.id

      Page {
        // 1. Hero & Quick Timer
        Card {
          VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
              Text(isLong ? "长期投入" : "短期推进")
                .font(.system(size: 11, weight: .semibold))
                .foregroundStyle(Ink.text2)
                .padding(.horizontal, 8).padding(.vertical, 3)
                .background(Ink.raised, in: Capsule())
              Text(FocusFormat.statusLabel(status))
                .font(.system(size: 11, weight: .medium))
                .foregroundStyle(status == "completed" ? Ink.live : Ink.text3)
                .padding(.horizontal, 8).padding(.vertical, 3)
                .background(Ink.raised, in: Capsule())
              Spacer()
              if !focus.text("targetDate").isEmpty {
                Text("目标 \(focus.text("targetDate"))")
                  .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
              }
            }

            Text(focus.title)
              .font(.system(size: 24, weight: .bold))
              .foregroundStyle(Ink.text)

            if !focus.text("summary").isEmpty {
              Text(focus.text("summary"))
                .font(Ink.meta)
                .foregroundStyle(Ink.text2)
            }

            // Next Action Inline Box
            VStack(alignment: .leading, spacing: 6) {
              HStack {
                Text("下一步行动").font(.system(size: 11.5, weight: .semibold)).foregroundStyle(Ink.text3)
                Spacer()
                Button {
                  if editingNext {
                    let trimmed = quickNextAction.trimmingCharacters(in: .whitespacesAndNewlines)
                    Task { await studio.update(focus, ["nextAction": trimmed.isEmpty ? .null : .string(trimmed)]) }
                    editingNext = false
                  } else {
                    quickNextAction = focus.text("nextAction")
                    editingNext = true
                  }
                } label: {
                  Text(editingNext ? "完成" : "修改")
                    .font(.system(size: 12, weight: .medium)).foregroundStyle(Ink.text2)
                    .padding(.horizontal, 8).padding(.vertical, 6).contentShape(Rectangle())
                }.buttonStyle(.plain)
              }
              if editingNext {
                TextField("现在就可以动手的最小一步…", text: $quickNextAction, axis: .vertical).lineLimit(1...3)
                  .font(Ink.row).foregroundStyle(Ink.text)
                  .padding(10)
                  .background(Ink.card, in: RoundedRectangle(cornerRadius: 10))
                  .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(Ink.line))
                  .onSubmit {
                    let trimmed = quickNextAction.trimmingCharacters(in: .whitespacesAndNewlines)
                    Task { await studio.update(focus, ["nextAction": trimmed.isEmpty ? .null : .string(trimmed)]) }
                    editingNext = false
                  }
              } else {
                Text(focus.text("nextAction").isEmpty ? "点击右上角「修改」，写下当下最具体的一步" : focus.text("nextAction"))
                  .font(Ink.row)
                  .foregroundStyle(focus.text("nextAction").isEmpty ? Ink.text3 : Ink.text)
              }
            }
            .padding(12)
            .background(Ink.raised, in: RoundedRectangle(cornerRadius: 14, style: .continuous))

            if runningHere, let running = studio.runningSession {
              LiveSession(session: running)
            } else if status == "active", let targetDomain {
              Button {
                let act = studio.record(focus.text("activityId"), in: "activity")
                Task { await studio.start(domain: targetDomain, activity: act, focus: focus, pomodoro: pomodoro) }
              } label: {
                HStack {
                  Image(systemName: "play.fill")
                  Text(studio.runningSession == nil ? "立刻开始推进计时（\(targetDomain.title)）" : "已有进行中的推进计时")
                    .font(.system(size: 14, weight: .semibold))
                    .multilineTextAlignment(.center)
                }
                .foregroundStyle(.black)
                .frame(maxWidth: .infinity)
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .background(Ink.text, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
              }
              .buttonStyle(.plain)
              .disabled(studio.runningSession != nil)
              .opacity(studio.runningSession == nil ? 1 : 0.4)
            }

            Hairline()
            StatRow(items: [
              ("本周投入", Clock.span(timeSummary.weekSeconds)),
              ("本月投入", Clock.span(timeSummary.monthSeconds)),
              ("累计投入", Clock.span(timeSummary.totalSeconds)),
            ])
          }
        }

        // 2. Cadence (Long) or Acceptance Checklist (Short)
        if isLong {
          Card(icon: "metronome", title: "阶段节奏", meta: FocusFormat.cadenceLabel(longP)) {
            if longP.target > 0 {
              Meter(value: longP.ratio, height: 6)
              Text("周期：\(longP.startDay) 至 \(longP.throughDay)")
                .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
            } else {
              Text("可在「编辑」中设定每周或每月的投入节奏目标。")
                .font(Ink.meta).foregroundStyle(Ink.text3)
            }
          }
        } else {
          Card(
            icon: "checkmark.seal", title: "验收标准与清单",
            meta: acceptance.isEmpty ? nil : "\(Int(shortP.acceptance.current))/\(Int(shortP.acceptance.target))"
          ) {
            if !focus.text("acceptanceCriteria").isEmpty {
              Text(focus.text("acceptanceCriteria"))
                .font(Ink.meta).foregroundStyle(Ink.text2)
            }
            if !acceptance.isEmpty {
              Meter(value: shortP.acceptance.ratio, tint: Ink.live, height: 5)
              VStack(spacing: 0) {
                ForEach(Array(acceptance.enumerated()), id: \.element.id) { idx, item in
                  if idx > 0 { Hairline() }
                  let checked = checkedSet.contains(item.id)
                  Button {
                    var next = checkedSet
                    if checked { next.remove(item.id) } else { next.insert(item.id) }
                    let ordered = acceptance.map(\.id).filter { next.contains($0) }
                    Task {
                      await studio.update(focus, ["checkedAcceptanceIds": .array(ordered.map(JSONValue.string))])
                    }
                  } label: {
                    HStack(alignment: .top, spacing: 12) {
                      Ring(value: checked ? 1 : 0, size: 22)
                      Text(item.label)
                        .font(Ink.row)
                        .foregroundStyle(checked ? Ink.text3 : Ink.text)
                        .strikethrough(checked, color: Ink.text3)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .padding(.vertical, 10)
                    .contentShape(Rectangle())
                  }.buttonStyle(.plain)
                    .sensoryFeedback(.success, trigger: checked) { _, new in new }
                }
              }
            }
            HStack(spacing: 8) {
              TextField("新增一条可勾选的验收项…", text: $newAcceptance)
                .font(Ink.meta).foregroundStyle(Ink.text)
                .padding(.horizontal, 10).padding(.vertical, 8)
                .background(Ink.raised, in: RoundedRectangle(cornerRadius: 10))
                .onSubmit { appendAcceptanceItem(focus) }
              Button("添加") { appendAcceptanceItem(focus) }
                .buttonStyle(PillStyle(prominent: false, compact: true))
                .fixedSize(horizontal: true, vertical: false)
                .disabled(newAcceptance.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
          }
        }

        // 3. Linked Tasks
        Card(
          icon: "checklist", title: "关联任务",
          meta: tasks.isEmpty ? nil : "\(Int(shortP.tasks.current))/\(Int(shortP.tasks.target))"
        ) {
          if tasks.isEmpty {
            Text("暂无关联任务，可一键拆分出下一步具体待办。")
              .font(Ink.meta).foregroundStyle(Ink.text3)
          } else {
            let sortedTasks = tasks.sorted { ($0.text("status") == "completed" ? 1 : 0) < ($1.text("status") == "completed" ? 1 : 0) }
            VStack(spacing: 0) {
              ForEach(Array(sortedTasks.enumerated()), id: \.element.id) { idx, t in
                if idx > 0 { Hairline(inset: 36) }
                TaskLine(task: t, blocked: false, onOpenRow: { editingTask = t })
              }
            }
          }
          Button {
            addingTask = true
          } label: {
            Label("为该焦点新建任务", systemImage: "plus")
              .font(.system(size: 13, weight: .medium))
          }.buttonStyle(PillStyle(prominent: false, compact: true))
        }

        // 4. Linked Habits
        if !linkedHabits.isEmpty {
          Card(icon: "repeat", title: "关联习惯", meta: "\(linkedHabits.count) 项") {
            VStack(spacing: 0) {
              ForEach(Array(linkedHabits.enumerated()), id: \.element.id) { idx, h in
                if idx > 0 { Hairline() }
                let stats = FocusRules.habitStats(habit: h, habitRules: habitRules, habitLogs: habitLogs, now: now)
                let doneToday = HabitRules.isComplete(habit: h, day: Day.today, records: studio.habitRecords)
                HStack(spacing: 8) {
                  VStack(alignment: .leading, spacing: 3) {
                    Text(h.title).font(Ink.row).foregroundStyle(Ink.text).lineLimit(2)
                    Text("连续 \(stats.currentStreak) 天 · 今年 \(stats.annualCompletedDays) 天")
                      .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
                  }
                  Spacer(minLength: 8)
                  Text(doneToday ? "今日已打卡" : "今日未完成")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(doneToday ? Ink.live : Ink.text3)
                    .lineLimit(1).fixedSize(horizontal: true, vertical: false).layoutPriority(1)
                }.padding(.vertical, 9)
              }
            }
          }
        }

        // 5. Linked Achievements (with Highlighted Ready-to-Claim!)
        if !linkedAchievements.isEmpty {
          Card(icon: "trophy", title: "关联成就", meta: "\(linkedAchievements.count) 项") {
            VStack(spacing: 10) {
              ForEach(linkedAchievements) { ach in
                let prog = studio.achievementProgress(ach, now: now)
                let done = ach.flag("completed")
                VStack(alignment: .leading, spacing: 8) {
                  HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: AchievementIcons.symbol(ach.text("icon", "check")))
                      .foregroundStyle(done ? Ink.live : prog.readyToClaim ? Ink.amber : Ink.text2)
                    Text(ach.title).font(.system(size: 15, weight: .semibold)).foregroundStyle(Ink.text)
                      .lineLimit(2).multilineTextAlignment(.leading)
                    Spacer(minLength: 6)
                    if done {
                      Text("已达成").font(.system(size: 11.5, weight: .medium)).foregroundStyle(Ink.live)
                        .lineLimit(1).fixedSize(horizontal: true, vertical: false).layoutPriority(1)
                    } else if !prog.readyToClaim {
                      Text("\(FocusFormat.number(prog.current))/\(FocusFormat.number(prog.target))\u{00A0}\(ach.text("unit", "次"))")
                        .font(.system(size: 11.5)).monospacedDigit().foregroundStyle(Ink.text3)
                        .lineLimit(1).fixedSize(horizontal: true, vertical: false).layoutPriority(1)
                    }
                  }
                  if !done {
                    Meter(value: prog.ratio, tint: prog.readyToClaim ? Ink.amber : Ink.text2, height: 5)
                  }
                  if !done && prog.readyToClaim {
                    Button {
                      Task {
                        await studio.update(ach, [
                          "completed": .bool(true),
                          "completedAt": .string(Day.today),
                          "current": .number(max(prog.current, prog.target)),
                        ])
                      }
                    } label: {
                      Text("已达标 · 点击达成")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.black)
                        .frame(maxWidth: .infinity, minHeight: 38)
                        .background(Ink.amber, in: Capsule())
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .sensoryFeedback(.success, trigger: done)
                  }
                }
                .padding(12)
                .background(
                  prog.readyToClaim ? Ink.amber.opacity(0.10) : Ink.raised,
                  in: RoundedRectangle(cornerRadius: 14, style: .continuous)
                )
                .overlay(
                  RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .stroke(prog.readyToClaim ? Ink.amber.opacity(0.6) : Color.clear, lineWidth: 1)
                )
              }
            }
          }
        }

        // 6. Lifecycle Actions
        Card {
          VStack(spacing: 10) {
            if status != "completed" {
              Button {
                Task { await studio.update(focus, ["status": .string("completed"), "completedAt": .string(Day.today)]) }
              } label: {
                Label("标记此焦点已达成", systemImage: "checkmark.seal.fill")
                  .font(.system(size: 14, weight: .semibold))
                  .foregroundStyle(Ink.live)
                  .frame(maxWidth: .infinity).padding(.vertical, 10)
                  .background(Ink.live.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
              }.buttonStyle(.plain)
            }
            HStack(spacing: 10) {
              Button {
                let next = status == "archived" ? "active" : "archived"
                Task { await studio.update(focus, ["status": .string(next)]) }
              } label: {
                Text(status == "archived" ? "恢复为进行中" : "归档")
                  .font(.system(size: 14, weight: .medium))
                  .foregroundStyle(Ink.text2)
                  .frame(maxWidth: .infinity).padding(.vertical, 10)
                  .background(Ink.raised, in: RoundedRectangle(cornerRadius: 12))
              }.buttonStyle(.plain)

              Button(role: .destructive) {
                confirmDelete = true
              } label: {
                Text("删除")
                  .font(.system(size: 14, weight: .medium))
                  .foregroundStyle(Ink.danger)
                  .frame(maxWidth: .infinity).padding(.vertical, 10)
                  .background(Ink.danger.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
              }.buttonStyle(.plain)
            }
          }
        }
      }
      .studioScreen(focus.title)
      .toolbar(.hidden, for: .tabBar)
      .toolbar {
        Button("编辑") { editingFocus = true }
      }
      .sheet(isPresented: $editingFocus) { FocusEditorSheet(record: focus) }
      .sheet(isPresented: $addingTask) { TaskSheet(record: nil, initialFocusID: focus.id) }
      .sheet(item: $editingTask) { rec in TaskSheet(record: rec) }
      .confirmationDialog("删除此焦点？", isPresented: $confirmDelete, titleVisibility: .visible) {
        Button("删除焦点", role: .destructive) {
          Task {
            await studio.remove(focus)
            dismiss()
          }
        }
      } message: {
        Text("若该焦点已关联推进记录、任务或日程，建议先归档以保留历史。")
      }
    } else {
      Page {
        Card { EmptyNote(text: "找不到这项焦点，可能已被移除。", icon: "target") }
      }.studioScreen("当下焦点")
    }
  }

  private func appendAcceptanceItem(_ focus: Record) {
    let trimmed = newAcceptance.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    newAcceptance = ""
    let existingLabels = focus.data["acceptanceItems"]?.strings ?? []
    let nextItems = existingLabels + [trimmed]
    let nextIds = FocusRules.reconcileAcceptanceItems(nextItems, previous: focus, revision: focus.version + 1)
    Task {
      await studio.update(focus, [
        "acceptanceItems": .array(nextItems.map(JSONValue.string)),
        "acceptanceIds": .array(nextIds.map(JSONValue.string)),
      ])
    }
  }
}

// MARK: - Focus Create / Edit Sheet

struct FocusEditorSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  let record: Record?

  @State private var title = ""
  @State private var kind = "short"
  @State private var status = "active"
  @State private var nextAction = ""
  @State private var summary = ""
  @State private var hasTargetDate = false
  @State private var targetDate = Date()
  @State private var acceptanceCriteria = ""
  @State private var acceptanceDrafts: [String] = []
  @State private var newItemText = ""
  @State private var cadencePeriod = "week"
  @State private var cadenceUnit = "minutes"
  @State private var cadenceTargetText = "180"
  @State private var domainId = ""
  @State private var habitIds: Set<String> = []
  @State private var achievementIds: Set<String> = []
  @State private var loaded = false
  @State private var saving = false

  var body: some View {
    let domains = studio.all("domain").sorted { $0.number("order") < $1.number("order") }
    let habits = studio.all("habit").filter { $0.text("status", "active") == "active" }
    let achievements = studio.all("achievement").filter { !$0.id.hasPrefix("a0000000-0000-4000-8000-0000000000") }

    NavigationStack {
      Form {
        Section("焦点定位") {
          TextField("这一阶段最想推进的事…", text: $title)
          Picker("类型", selection: $kind) {
            Text("短期推进（有验收结果）").tag("short")
            Text("长期投入（按节奏积累）").tag("long")
          }
          if record != nil {
            Picker("状态", selection: $status) {
              Text("进行中").tag("active")
              Text("已暂停").tag("paused")
              Text("已达成").tag("completed")
              Text("已归档").tag("archived")
            }
          }
          TextField("下一步具体行动（选填）", text: $nextAction)
          TextField("背景说明（选填）", text: $summary, axis: .vertical).lineLimit(2...4)
        }.listRowBackground(Ink.raised)

        if kind == "short" {
          Section("短期验收") {
            Toggle("设定目标日期", isOn: $hasTargetDate)
            if hasTargetDate {
              DatePicker("目标日期", selection: $targetDate, displayedComponents: .date)
            }
            TextField("总验收标准（如：通过真机联调并上线）", text: $acceptanceCriteria, axis: .vertical).lineLimit(1...3)
            ForEach(Array(acceptanceDrafts.enumerated()), id: \.offset) { idx, item in
              HStack {
                Text(item).foregroundStyle(Ink.text)
                Spacer()
                Button {
                  acceptanceDrafts.remove(at: idx)
                } label: {
                  Image(systemName: "minus.circle").foregroundStyle(Ink.text3)
                    .frame(width: 36, height: 36).contentShape(Rectangle())
                }.buttonStyle(.borderless).accessibilityLabel("删除验收项")
              }
            }
            HStack {
              TextField("添加可勾选的验收项…", text: $newItemText)
              Button("添加") {
                let t = newItemText.trimmingCharacters(in: .whitespacesAndNewlines)
                if !t.isEmpty {
                  acceptanceDrafts.append(t)
                  newItemText = ""
                }
              }.disabled(newItemText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
          }.listRowBackground(Ink.raised)
        } else {
          Section("长期节奏") {
            Picker("周期", selection: $cadencePeriod) {
              Text("每周").tag("week")
              Text("每月").tag("month")
            }.pickerStyle(.segmented)
            Picker("衡量方式", selection: $cadenceUnit) {
              Text("投入分钟（联动推进台）").tag("minutes")
              Text("完成次数（联动习惯）").tag("times")
              Text("累计数值（联动习惯）").tag("value")
            }
            HStack {
              Text("目标值")
              Spacer()
              TextField("例如 180", text: $cadenceTargetText)
                .keyboardType(.decimalPad)
                .monospacedDigit()
                .multilineTextAlignment(.trailing)
              Text(cadenceUnit == "minutes" ? "分钟" : cadenceUnit == "times" ? "次" : "")
                .foregroundStyle(Ink.text3)
            }
          }.listRowBackground(Ink.raised)
        }

        Section("模块联动") {
          Picker("关联推进领域", selection: $domainId) {
            Text("不绑定领域").tag("")
            ForEach(domains) { d in Text(d.title).tag(d.id) }
          }
          if !habits.isEmpty {
            NavigationLink("绑定习惯（已选 \(habitIds.count)）") {
              MultiRecordPicker(title: "绑定习惯", records: habits, selection: $habitIds)
            }
          }
          if !achievements.isEmpty {
            NavigationLink("绑定成就（已选 \(achievementIds.count)）") {
              MultiRecordPicker(title: "绑定成就", records: achievements, selection: $achievementIds)
            }
          }
        }.listRowBackground(Ink.raised)
      }
      .scrollContentBackground(.hidden)
      .background(Ink.card)
      .scrollDismissesKeyboard(.interactively)
      .environment(\.locale, Locale(identifier: "zh_CN"))
      .navigationTitle(record == nil ? "新建焦点" : "编辑焦点")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("保存") { save() }
            .fontWeight(.semibold)
            .disabled(saving || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
      .onAppear {
        guard !loaded else { return }
        loaded = true
        guard let record else { return }
        title = record.title
        kind = record.text("kind", "short")
        status = record.text("status", "active")
        nextAction = record.text("nextAction")
        summary = record.text("summary")
        if let d = CalendarDays.date(record.text("targetDate")) {
          hasTargetDate = true
          targetDate = d
        }
        acceptanceCriteria = record.text("acceptanceCriteria")
        acceptanceDrafts = record.data["acceptanceItems"]?.strings ?? []
        cadencePeriod = record.text("cadencePeriod", "week")
        cadenceUnit = record.text("cadenceUnit", "minutes")
        let t = record.number("cadenceTarget")
        cadenceTargetText = t > 0 ? FocusFormat.number(t) : ""
        domainId = record.text("domainId")
        habitIds = Set(record.data["habitIds"]?.strings ?? [])
        achievementIds = Set(record.data["achievementIds"]?.strings ?? [])
      }
    }.studioSheet()
  }

  private func save() {
    let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !saving else { return }
    saving = true
    var data: [String: JSONValue] = record?.data ?? [:]
    data["title"] = .string(trimmed)
    data["kind"] = .string(kind)
    data["status"] = .string(status)
    if record == nil {
      data["order"] = .number(Double(studio.all("focus").count))
    }
    let nextTrimmed = nextAction.trimmingCharacters(in: .whitespacesAndNewlines)
    data["nextAction"] = nextTrimmed.isEmpty ? nil : .string(nextTrimmed)
    let sumTrimmed = summary.trimmingCharacters(in: .whitespacesAndNewlines)
    data["summary"] = sumTrimmed.isEmpty ? nil : .string(sumTrimmed)
    data["domainId"] = domainId.isEmpty ? nil : .string(domainId)
    data["habitIds"] = .array(Array(habitIds).sorted().map(JSONValue.string))
    data["achievementIds"] = .array(Array(achievementIds).sorted().map(JSONValue.string))

    if status == "completed", data["completedAt"] == nil {
      data["completedAt"] = .string(Day.today)
    }

    if kind == "short" {
      data["targetDate"] = hasTargetDate ? .string(CalendarDays.string(targetDate)) : nil
      let crit = acceptanceCriteria.trimmingCharacters(in: .whitespacesAndNewlines)
      data["acceptanceCriteria"] = crit.isEmpty ? nil : .string(crit)
      let ids = FocusRules.reconcileAcceptanceItems(acceptanceDrafts, previous: record, revision: (record?.version ?? 0) + 1)
      let oldChecked = Set(record?.data["checkedAcceptanceIds"]?.strings ?? [])
      let validChecked = ids.filter { oldChecked.contains($0) }
      data["acceptanceItems"] = .array(acceptanceDrafts.map(JSONValue.string))
      data["acceptanceIds"] = .array(ids.map(JSONValue.string))
      data["checkedAcceptanceIds"] = .array(validChecked.map(JSONValue.string))
      data["cadencePeriod"] = nil
      data["cadenceTarget"] = nil
      data["cadenceUnit"] = nil
    } else {
      data["cadencePeriod"] = .string(cadencePeriod)
      data["cadenceUnit"] = .string(cadenceUnit)
      if let num = Double(cadenceTargetText.trimmingCharacters(in: .whitespaces)), num > 0 {
        data["cadenceTarget"] = .number(num)
      } else {
        data["cadenceTarget"] = nil
      }
      data["targetDate"] = nil
      data["acceptanceCriteria"] = nil
    }

    Task {
      defer { saving = false }
      if await studio.save("focus", data, id: record?.id, editBase: record) != nil {
        dismiss()
      }
    }
  }
}

private struct MultiRecordPicker: View {
  let title: String
  let records: [Record]
  @Binding var selection: Set<String>

  var body: some View {
    List(records) { rec in
      Button {
        if selection.contains(rec.id) { selection.remove(rec.id) } else { selection.insert(rec.id) }
      } label: {
        HStack {
          Text(rec.title).foregroundStyle(Ink.text)
          Spacer()
          if selection.contains(rec.id) {
            Image(systemName: "checkmark").foregroundStyle(Ink.text).fontWeight(.semibold)
          }
        }
      }.listRowBackground(Ink.raised)
    }
    .scrollContentBackground(.hidden)
    .background(Ink.card)
    .navigationTitle(title)
    .navigationBarTitleDisplayMode(.inline)
  }
}
