import CouncilCore
import SwiftUI

// MARK: - V2 Metro Typography & Surface Tokens (1:1 faithful to 02-metro-iphone-2.html)

private enum MetroV2 {
  static let radius: CGFloat = 26
  static let pad: CGFloat = 18
  static let lead: CGFloat = 26 // 18pt icon/badge/dot + 8pt gap = unified left text axis
  static let rowH: CGFloat = 40

  static let fill = Color(white: 0.122)      // #1F1F1F
  static let trainBg = Color(white: 0.15)    // #262626
  static let divider = Color(white: 0.133)   // #222222
  static let rail = Color(white: 0.24)       // #3D3D3D
  static let ring = Color.white.opacity(0.14)
  static let text3 = Color.white.opacity(0.56) // #8E8E8E
  static let text4 = Color.white.opacity(0.45) // #727272
  static let glassBg = Color(white: 0.118).opacity(0.86)
  static let glassLine = Color.white.opacity(0.13)

  // Strict 5-level typography scale: 17 / 15 / 13 / 12 / 10, weights 400 / 500 / 600
  static let fsLg = Font.system(size: 17, weight: .semibold)
  static let fs = Font.system(size: 15, weight: .regular)
  static let fsMed = Font.system(size: 15, weight: .medium)
  static let fsSemi = Font.system(size: 15, weight: .semibold)
  static let fsSm = Font.system(size: 13, weight: .regular)
  static let fsSmMed = Font.system(size: 13, weight: .medium)
  static let fsXs = Font.system(size: 12, weight: .regular)
  static let fsMicro = Font.system(size: 10, weight: .regular)
  static let fsMicroMed = Font.system(size: 10, weight: .medium)
}

private struct MetroPanel<Content: View>: View {
  var icon: String? = nil
  var title: String? = nil
  var trailing: String? = nil
  @ViewBuilder var content: Content

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      if title != nil || trailing != nil {
        HStack(alignment: .center, spacing: 8) {
          if let icon {
            Image(systemName: icon)
              .font(.system(size: 14, weight: .medium))
              .foregroundStyle(MetroV2.text3)
              .frame(width: 18, height: 18)
          }
          if let title {
            Text(title)
              .font(MetroV2.fsSemi)
              .foregroundStyle(Ink.text)
              .lineLimit(1)
          }
          Spacer(minLength: 8)
          if let trailing {
            Text(trailing)
              .font(MetroV2.fsXs.monospacedDigit())
              .foregroundStyle(MetroV2.text3)
              .lineLimit(1)
              .minimumScaleFactor(0.85)
              .fixedSize(horizontal: true, vertical: false)
          }
        }
      }
      content
    }
    .padding(MetroV2.pad)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Ink.card, in: RoundedRectangle(cornerRadius: MetroV2.radius, style: .continuous))
  }
}

private struct MetroLineBadge: View {
  let label: String
  var solid: Bool = false

  var body: some View {
    Text(label)
      .font(MetroV2.fsMicroMed)
      .foregroundStyle(solid ? Color.black : Ink.text)
      .frame(width: 18, height: 18)
      .background(solid ? Ink.text : Ink.card, in: Circle())
      .overlay {
        if !solid {
          Circle().stroke(MetroV2.text4, lineWidth: 1.2)
        }
      }
  }
}

private struct MetroActionButton: View {
  let title: String
  var primary: Bool = false
  var muted: Bool = false
  var disabled: Bool = false
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Text(title)
        .font(MetroV2.fsSmMed)
        .foregroundStyle(primary ? Color.black : (muted ? MetroV2.text3 : Ink.text))
        .lineLimit(1)
        .fixedSize(horizontal: true, vertical: false)
        .padding(.horizontal, 15)
        .frame(height: 36)
        .background(primary ? Ink.text : MetroV2.fill, in: Capsule())
        .padding(.vertical, 4) // 44pt finger hit area while keeping crisp 36pt visual capsule
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .disabled(disabled)
    .opacity(disabled ? 0.4 : 1)
  }
}

private struct MetroRoundStepButton: View {
  let systemImage: String
  let accessibilityLabel: String
  var disabled: Bool = false
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Image(systemName: systemImage)
        .font(.system(size: 13, weight: .bold))
        .foregroundStyle(Ink.text2)
        .frame(width: 30, height: 30)
        .background(MetroV2.fill, in: Circle())
        .frame(width: 44, height: 44) // 44pt touch target with 30pt visual button
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .disabled(disabled)
    .opacity(disabled ? 0.35 : 1)
    .accessibilityLabel(accessibilityLabel)
  }
}

private struct MetroHopRail: View {
  let progress: Double
  let completed: Bool

  var body: some View {
    GeometryReader { geo in
      let w = max(1, geo.size.width)
      let clamped = min(1, max(0, progress))
      ZStack(alignment: .leading) {
        Capsule()
          .fill(MetroV2.rail)
          .frame(height: 3)
        Capsule()
          .fill(Ink.text)
          .frame(width: w * clamped, height: 3)
        Circle()
          .fill(Ink.card)
          .overlay(Circle().stroke(Ink.text, lineWidth: 2))
          .frame(width: 9, height: 9)
          .position(x: 4.5, y: geo.size.height / 2)
        Circle()
          .fill(completed ? Ink.text : Ink.card)
          .overlay(Circle().stroke(completed ? Ink.text : MetroV2.rail, lineWidth: 2))
          .frame(width: 9, height: 9)
          .position(x: w - 4.5, y: geo.size.height / 2)
      }
    }
    .frame(height: 16)
  }
}

private struct MetroMiniDotChain: View {
  let flags: [Bool]
  let currentIndex: Int?

  var body: some View {
    let sampled: [(done: Bool, isCurrent: Bool)] = {
      guard flags.count > 22 else {
        return flags.enumerated().map { ($0.element, $0.offset == currentIndex) }
      }
      let step = Double(flags.count - 1) / 21.0
      return (0..<22).map { i in
        let idx = min(flags.count - 1, Int((Double(i) * step).rounded()))
        return (flags[idx], idx == currentIndex)
      }
    }()
    let doneCount = sampled.filter(\.done).count
    let progress = sampled.count > 1 ? max(0, Double(doneCount - 1) / Double(sampled.count - 1)) : (doneCount > 0 ? 1 : 0)

    GeometryReader { geo in
      let w = max(1, geo.size.width)
      ZStack(alignment: .leading) {
        Rectangle()
          .fill(MetroV2.rail)
          .frame(height: 1)
        Rectangle()
          .fill(Ink.text2)
          .frame(width: w * min(1, max(0, progress)), height: 1)
        HStack(spacing: 0) {
          ForEach(Array(sampled.enumerated()), id: \.offset) { idx, item in
            if idx > 0 { Spacer(minLength: 0) }
            Circle()
              .fill(item.isCurrent ? Ink.text : Ink.card)
              .overlay(
                Circle().stroke(
                  item.isCurrent ? Ink.text : (item.done ? Ink.text2 : MetroV2.rail),
                  lineWidth: 1.2
                )
              )
              .frame(width: 6, height: 6)
          }
        }
      }
      .frame(maxHeight: .infinity)
    }
    .frame(height: 10)
  }
}

// MARK: - Main Sprint Screen (Claude V2 02-metro-iphone-2)

struct SprintScreen: View {
  @Environment(Studio.self) private var studio
  @Environment(\.businessDay) private var businessDay
  @Environment(\.scenePhase) private var scenePhase

  @State private var selectedActiveID = ""
  @State private var now = Date()
  @State private var scrollTarget: String? = nil
  @State private var activeSection: String = "board"
  @State private var routeMapVisible = false
  @State private var pickedNodeID: String? = nil
  @State private var expandedTaskIDs: Set<String> = []
  @State private var savingIDs: Set<String> = []
  @State private var errorMessage = ""

  @State private var showCreate = false
  @State private var showEditor = false
  @State private var editorInitialTab = 0
  @State private var showFinish = false
  @State private var entrySheetLineID: String? = nil
  @State private var historyDetailRecord: Record? = nil

  private var allSprints: [Record] {
    SprintRules.periods(studio.all("sprint"))
  }

  private var activeSprints: [Record] {
    allSprints.filter { $0.text("status") == "active" }
  }

  private var historySprints: [Record] {
    allSprints.filter { $0.text("status") != "active" }
  }

  private var currentActive: Record? {
    if let match = activeSprints.first(where: { $0.id == selectedActiveID }) { return match }
    return activeSprints.first
  }

  private var rows: [Record] {
    ["sprintLine", "sprintStage", "sprintNode", "sprintEntry", "session"].flatMap { studio.all($0) }
  }

  private var domains: [Record] {
    studio.all("domain").filter { !$0.deleted }.sorted {
      ($0.number("order"), $0.id) < ($1.number("order"), $1.id)
    }
  }

  private var domainNames: [String: String] {
    Dictionary(uniqueKeysWithValues: domains.map { ($0.id, $0.text("name", $0.id)) })
  }

  private var hasRunningSession: Bool {
    studio.all("session").contains { !$0.deleted && $0.text("status") == "running" }
  }

  private var sprintPendingOps: [PendingOperation] {
    studio.pending.filter { $0.entityType.hasPrefix("sprint") }
  }

  private var sprintStuckOps: [PendingOperation] {
    sprintPendingOps.filter { $0.state == "conflict" || $0.state == "error" }
  }

  private var sprintQueuedOps: [PendingOperation] {
    sprintPendingOps.filter { $0.state != "conflict" && $0.state != "error" }
  }

  private var hasFailedSprintClose: Bool {
    sprintStuckOps.contains { op in
      op.isSprintClose
        || (op.batchId != nil
          && studio.pending.contains { $0.batchId == op.batchId && $0.isSprintClose })
    }
  }

  private func periodCode(for sprintID: String) -> String {
    guard let idx = allSprints.firstIndex(where: { $0.id == sprintID }) else { return "S01" }
    return String(format: "S%02d", max(1, allSprints.count - idx))
  }

  var body: some View {
    let _ = studio.revision(
      "sprint", "sprintLine", "sprintStage", "sprintNode", "sprintEntry", "domain", "session")
    let activeView: SprintRules.ViewData? = currentActive.flatMap {
      SprintRules.project($0, rows: rows, day: businessDay, now: now)
    }

    Group {
      if !studio.isBetaMode {
        EmptyView()
      } else {
        Page(scrollTarget: $scrollTarget) {
          if !errorMessage.isEmpty {
            errorBanner(errorMessage)
          }
          if !sprintStuckOps.isEmpty {
            syncBanner(
              title: hasFailedSprintClose
                ? "有未生效的 Sprint 结束或换期操作"
                : "有 \(sprintStuckOps.count) 条 Sprint 修改待处理",
              detail: hasFailedSprintClose
                ? "\(CouncilStore.sprintReviewMessage) 请前往「设置 → 待处理同步」保留复盘文字并取消该操作后再重新核对提交。"
                : "请前往「设置 → 待处理同步」核对本机与服务器改动。",
              warning: true
            )
          } else if !sprintQueuedOps.isEmpty {
            syncBanner(
              title: "本机有 \(sprintQueuedOps.count) 条 Sprint 修改待同步",
              detail: studio.syncState == .offline || studio.syncState == .unreachable
                ? "当前离线，已暂存本机；联网同步确认前不代表服务器已接受。"
                : "正在与服务器确认，确认前仅为本机暂存状态。",
              warning: false
            )
          }
          if SprintRules.needsReferenceReview(
            periods: allSprints, rows: rows, domains: Set(domainNames.keys))
          {
            errorBanner("有记录缺少所属计划、线路或领域。原内容已保留，请核对同步和备份。")
          }
          if activeSprints.count > 1 {
            multiActiveCard
          }
          if let view = activeView {
            activeContent(view)
          } else if currentActive != nil {
            errorBanner("本期日期或记录需要核对，原内容已保留。请先检查同步提示。")
          } else {
            emptyActiveCard
          }
          historyTimelineCard(activeView: activeView)
            .id("history")
            .onScrollVisibilityChange(threshold: 0.25) { visible in
              if visible { activeSection = "history" }
            }
        }
        .overlay(alignment: .bottom) {
          if let view = activeView, routeMapVisible {
            floatingStationSign(view: view)
              .padding(.horizontal, 12)
              .padding(.bottom, 8)
              .transition(.move(edge: .bottom).combined(with: .opacity))
          }
        }
        .animation(.easeInOut(duration: 0.18), value: routeMapVisible)
        .navigationTitle("线路图")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Ink.bg, for: .navigationBar)
        .toolbar {
          if let active = currentActive {
            ToolbarItemGroup(placement: .topBarTrailing) {
              Button {
                editorInitialTab = 0
                showEditor = true
              } label: {
                Image(systemName: "slider.horizontal.3")
              }
              .accessibilityLabel("调整线路")
              if businessDay >= active.text("startDay") {
                Button {
                  showFinish = true
                } label: {
                  Image(systemName: "flag.checkered")
                }
                .accessibilityLabel("复盘与结束")
              }
            }
          } else {
            ToolbarItem(placement: .topBarTrailing) {
              Button {
                showCreate = true
              } label: {
                Image(systemName: "plus")
              }
              .accessibilityLabel("新建 Sprint")
            }
          }
        }
        .sheet(isPresented: $showCreate) {
          SprintCreateSheet(
            defaultStart: businessDay,
            domains: domains,
            onCreated: { id in selectedActiveID = id }
          )
        }
        .sheet(isPresented: $showEditor) {
          if let active = currentActive,
            let view = SprintRules.project(active, rows: rows, day: businessDay, now: now)
          {
            SprintEditorSheet(
              initialTab: editorInitialTab,
              view: view,
              domains: domains,
              onDeletedSprint: { selectedActiveID = "" }
            )
          }
        }
        .sheet(isPresented: $showFinish) {
          if let active = currentActive,
            let view = SprintRules.project(active, rows: rows, day: businessDay, now: now)
          {
            SprintFinishSheet(
              view: view,
              day: businessDay,
              domains: domains,
              onDone: { nextID in
                if let nextID { selectedActiveID = nextID }
              }
            )
          }
        }
        .sheet(
          isPresented: Binding(
            get: { entrySheetLineID != nil },
            set: { if !$0 { entrySheetLineID = nil } }
          )
        ) {
          if let active = currentActive,
            let view = SprintRules.project(active, rows: rows, day: businessDay, now: now),
            let lineID = entrySheetLineID,
            let line = view.lines.first(where: { $0.id == lineID })
          {
            SprintSideEntrySheet(view: view, line: line, todayDay: businessDay)
          }
        }
        .sheet(item: $historyDetailRecord) { item in
          SprintHistoryDetailSheet(
            sprint: item,
            rows: rows,
            day: businessDay,
            now: now,
            domainNames: domainNames,
            canReopen: activeSprints.isEmpty,
            onReopened: { id in
              selectedActiveID = id
              historyDetailRecord = nil
            }
          )
        }
        .onChange(of: scenePhase) { _, phase in
          if phase == .active { now = Date() }
        }
        .task(id: hasRunningSession) {
          guard hasRunningSession else { return }
          while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(20))
            now = Date()
          }
        }
      }
    }
  }

  // MARK: - Section Quick Jump Strip (Native alternative to Demo bottom tab bar)

  private var sectionJumpStrip: some View {
    let tabs: [(id: String, title: String, icon: String)] = [
      ("board", "到站", "rectangle.inset.filled"),
      ("route", "线路", "point.3.connected.trianglepath.dotted"),
      ("today", "今日", "arrow.right.circle"),
      ("history", "往期", "clock.arrow.circlepath"),
    ]
    return HStack(spacing: 4) {
      ForEach(tabs, id: \.id) { tab in
        let active = activeSection == tab.id
        Button {
          activeSection = tab.id
          scrollTarget = tab.id
        } label: {
          HStack(spacing: 5) {
            Image(systemName: tab.icon)
              .font(.system(size: 12, weight: .medium))
            Text(tab.title)
              .font(MetroV2.fsXs)
              .fontWeight(active ? .medium : .regular)
              .lineLimit(1)
              .fixedSize(horizontal: true, vertical: false)
          }
          .foregroundStyle(active ? Ink.text : Ink.text2)
          .frame(maxWidth: .infinity)
          .frame(height: 34)
          .background(
            active ? Color.white.opacity(0.14) : Color.clear,
            in: Capsule()
          )
          .contentShape(Capsule())
        }
        .buttonStyle(.plain)
      }
    }
    .padding(4)
    .background(Ink.card, in: Capsule())
    .overlay(Capsule().stroke(MetroV2.glassLine, lineWidth: 0.75))
  }

  // MARK: - Banners & Empty

  private func errorBanner(_ message: String) -> some View {
    MetroPanel {
      HStack(alignment: .top, spacing: 10) {
        Image(systemName: "exclamationmark.triangle.fill")
          .font(.system(size: 14))
          .foregroundStyle(Ink.danger)
          .padding(.top, 2)
        Text(message)
          .font(MetroV2.fsSm)
          .foregroundStyle(Ink.text)
          .frame(maxWidth: .infinity, alignment: .leading)
        Button("关闭") { errorMessage = "" }
          .font(MetroV2.fsXs)
          .foregroundStyle(Ink.text2)
          .fixedSize(horizontal: true, vertical: false)
      }
    }
  }

  private func syncBanner(title: String, detail: String, warning: Bool) -> some View {
    MetroPanel {
      HStack(alignment: .top, spacing: 10) {
        Image(
          systemName: warning
            ? "exclamationmark.arrow.trianglehead.2.clockwise.rotate.90"
            : "arrow.triangle.2.circlepath"
        )
        .font(.system(size: 14))
        .foregroundStyle(warning ? Ink.amber : Ink.text2)
        .padding(.top, 2)
        VStack(alignment: .leading, spacing: 3) {
          Text(title).font(MetroV2.fsSemi).foregroundStyle(Ink.text)
          Text(detail).font(MetroV2.fsXs).foregroundStyle(MetroV2.text3)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      }
    }
  }

  private var multiActiveCard: some View {
    MetroPanel(icon: "exclamationmark.circle", title: "检测到多期进行中", trailing: "\(activeSprints.count) 期") {
      Text("旧数据保留了多个进行中的 Sprint，请选择其中一期查看或结束，系统不会自动删除。")
        .font(MetroV2.fsSm).foregroundStyle(MetroV2.text3)
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: 8) {
          ForEach(activeSprints) { item in
            let selected = item.id == currentActive?.id
            MetroActionButton(title: item.text("name"), primary: selected) {
              selectedActiveID = item.id
            }
          }
        }
      }
    }
  }

  private var emptyActiveCard: some View {
    MetroPanel(icon: "point.3.connected.trianglepath.dotted", title: "还没有运行中的 Sprint", trailing: "测试版") {
      Text("设定一个 3–6 周（21–42 天）的阶段目标集：一条按阶段推进的主线，配合几条每日定量副线。打开即可看到今天要推进的区间。")
        .font(MetroV2.fsSm)
        .foregroundStyle(MetroV2.text3)
        .lineSpacing(3)
      MetroActionButton(title: "创建新一期 Sprint", primary: true) {
        showCreate = true
      }
    }
  }

  // MARK: - Active Sprint Content (V2 Order: Intro -> 到站 -> 线路图 -> 今日区间)

  @ViewBuilder
  private func activeContent(_ view: SprintRules.ViewData) -> some View {
    let sprint = view.sprint
    let start = sprint.text("startDay")
    let end = sprint.text("endDay")
    let phase = SprintPhase.resolve(status: sprint.text("status"), start: start, end: end, day: businessDay)
    let main = view.lines.first { $0.record.text("kind") == "main" }
    let sides = view.lines.filter { $0.record.text("kind") == "quantity" }

    // 1. 本期标题区（V1 无卡片纯黑直排：顶部元数据 + 复盘/调整线路，大号粗体标题与阶段目标）
    introHeader(view: view, phase: phase, start: start)

    sectionJumpStrip

    // 阶段提醒（未开始 / 已超期）
    if phase == .upcoming {
      MetroPanel {
        HStack(alignment: .center, spacing: 10) {
          VStack(alignment: .leading, spacing: 3) {
            Text("尚未到发车日（\(start)）").font(MetroV2.fsMed).foregroundStyle(Ink.text)
            Text("现在可先添加阶段节点与副线，或调整发车日期。").font(MetroV2.fsXs).foregroundStyle(MetroV2.text3)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          MetroActionButton(title: "调整") {
            editorInitialTab = 2
            showEditor = true
          }
        }
      }
    } else if phase == .expired {
      MetroPanel {
        VStack(alignment: .leading, spacing: 10) {
          Text("已过计划截止日（\(end)）").font(MetroV2.fsMed).foregroundStyle(Ink.amber)
          Text("仍占用进行中名额。可补记周期内记录、按规则调整截止日，或复盘结束并开启下一期。")
            .font(MetroV2.fsXs).foregroundStyle(MetroV2.text3)
          HStack(spacing: 8) {
            MetroActionButton(title: "调整周期") {
              editorInitialTab = 2
              showEditor = true
            }
            MetroActionButton(title: "复盘 / 换期", primary: true) {
              showFinish = true
            }
          }
        }
      }
    }

    // 2. 到站卡
    arrivalBoardCard(view: view, phase: phase, main: main)
      .id("board")
      .onScrollVisibilityChange(threshold: 0.35) { visible in
        if visible { activeSection = "board" }
      }

    // 3. 90° 竖向并行线路图卡
    verticalMetroCard(view: view, main: main, sides: sides)
      .id("route")

    // 4. 今日区间卡
    todayIntervalCard(view: view, phase: phase, main: main, sides: sides)
      .id("today")
      .onScrollVisibilityChange(threshold: 0.25) { visible in
        if visible { activeSection = "today" }
      }
  }

  // MARK: - 1. Editorial Header (V1 .feature-heading — unboxed on pure black)

  private func introHeader(
    view: SprintRules.ViewData,
    phase: SprintPhase,
    start: String
  ) -> some View {
    let sprint = view.sprint
    let code = periodCode(for: sprint.id)
    let dayText: String = {
      switch phase {
      case .upcoming: return "未开始 · 共 \(view.totalDays) 天"
      case .expired: return "已过截止日 · 共 \(view.totalDays) 天"
      default: return "第 \(max(1, view.todayIndex + 1)) / \(view.totalDays) 天"
      }
    }()

    return VStack(alignment: .leading, spacing: 0) {
      HStack(alignment: .center, spacing: 8) {
        Text("SPRINT · \(code) · \(dayText)")
          .font(.system(size: 11, weight: .medium, design: .monospaced))
          .tracking(0.4)
          .foregroundStyle(MetroV2.text3)
          .lineLimit(1)
          .minimumScaleFactor(0.8)
          .frame(maxWidth: .infinity, alignment: .leading)

        HStack(spacing: 6) {
          if businessDay >= start {
            headerPillButton(title: "复盘") {
              showFinish = true
            }
          }
          headerPillButton(title: "调整线路") {
            editorInitialTab = 0
            showEditor = true
          }
        }
        .fixedSize(horizontal: true, vertical: false)
      }

      Text(sprint.text("name"))
        .font(.system(size: 28, weight: .bold))
        .tracking(-0.5)
        .foregroundStyle(Ink.text)
        .lineSpacing(3)
        .fixedSize(horizontal: false, vertical: true)
        .textSelection(.enabled)
        .padding(.top, 10)

      let goal = sprint.text("goal")
      if !goal.isEmpty {
        Text(goal)
          .font(MetroV2.fsSm)
          .foregroundStyle(MetroV2.text3)
          .lineSpacing(4)
          .fixedSize(horizontal: false, vertical: true)
          .textSelection(.enabled)
          .padding(.top, 6)
      }
    }
    .padding(.horizontal, 4)
    .padding(.bottom, 4)
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func headerPillButton(title: String, action: @escaping () -> Void) -> some View {
    Button(action: action) {
      Text(title)
        .font(MetroV2.fsSmMed)
        .foregroundStyle(Ink.text2)
        .lineLimit(1)
        .fixedSize(horizontal: true, vertical: false)
        .padding(.horizontal, 13)
        .frame(height: 32)
        .background(MetroV2.fill, in: Capsule())
        .padding(.vertical, 6) // 44pt touch target while keeping crisp 32pt V1 capsule
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
  }

  // MARK: - 2. Arrival Board Card (到站)

  private func arrivalBoardCard(
    view: SprintRules.ViewData,
    phase: SprintPhase,
    main: SprintRules.Line?
  ) -> some View {
    let sprint = view.sprint
    let start = sprint.text("startDay")
    let end = sprint.text("endDay")
    let mainNodes = main?.nodes ?? []
    let stageByID = Dictionary(uniqueKeysWithValues: (main?.stages ?? []).map { ($0.id, $0) })
    let nodeNo = Dictionary(uniqueKeysWithValues: mainNodes.enumerated().map { ($0.element.id, $0.offset + 1) })

    let currentNode = mainNodes
      .filter { !SprintRules.completed($0, through: view.todayIndex) }
      .sorted { $0.number("planDay") < $1.number("planDay") }
      .first
    let lastArrived = mainNodes
      .filter { SprintRules.completed($0, through: view.todayIndex) }
      .sorted {
        let da = $0.data["completedDay"]?.numberValue ?? -1
        let db = $1.data["completedDay"]?.numberValue ?? -1
        if da != db { return da > db }
        return (nodeNo[$0.id] ?? 0) > (nodeNo[$1.id] ?? 0)
      }
      .first

    // Now stop copy
    let nowTitle: String
    let nowWhen: String
    let nowSub: String
    if let prev = lastArrived {
      let no = nodeNo[prev.id] ?? 1
      let stageName = stageByID[prev.text("stageId")]?.text("title") ?? "主线"
      let doneDate = completedDateLabel(node: prev, startDay: start)
      nowTitle = prev.text("title")
      nowWhen = "\(doneDate) 到站"
      nowSub = "本站 · #\(no) · \(stageName)"
    } else {
      nowTitle = "发车站"
      nowWhen = SprintDayUtil.md(start)
      nowSub = "还没有到站记录"
    }

    // Next stop copy
    let nextTitle: String
    let nextWhen: String
    let nextSub: String
    if let cur = currentNode {
      let no = nodeNo[cur.id] ?? 1
      let stageName = stageByID[cur.text("stageId")]?.text("title") ?? "主线"
      let planIdx = Int(cur.number("planDay"))
      let meta = cur.text("meta")
      nextTitle = cur.text("title")
      if planIdx == view.todayIndex {
        nextWhen = "计划今天到站"
      } else if planIdx < view.todayIndex {
        nextWhen = "晚 \(view.todayIndex - planIdx) 天"
      } else {
        nextWhen = "计划 \(SprintDayUtil.md(SprintDayUtil.shift(start, planIdx)))"
      }
      nextSub = "下一站 · #\(no) · \(stageName)\(meta.isEmpty ? "" : " · \(meta)")"
    } else if !mainNodes.isEmpty {
      nextTitle = "主线全部到站"
      nextWhen = "终点"
      nextSub = "\(mainNodes.count) 站已走完"
    } else {
      nextTitle = "还没有主线节点"
      nextWhen = "待拆解"
      nextSub = "点「调整线路」添加真实阶段任务"
    }

    // Bottom 4 metrics (all 15pt medium on one crisp baseline)
    let remLabel = phase == .upcoming ? "距发车" : phase == .expired ? "已超期" : "距终点"
    let remNum: String = {
      switch phase {
      case .upcoming: return "\(max(0, SprintDayUtil.daysBetween(businessDay, start)))"
      case .expired: return "+\(max(1, SprintDayUtil.daysBetween(end, businessDay)))"
      default: return "\(max(0, view.daysLeft))"
      }
    }()

    let paceDisplay: (text: String, color: Color) = {
      if let main, !main.nodes.isEmpty {
        return linePaceInfo(delta: main.delta, unit: "站")
      }
      let rawDelta = view.pct - view.expectedPct
      let pts = Int((rawDelta * 100).rounded())
      if rawDelta == 0 { return ("按计划", Ink.text2) }
      if pts == 0 { return (rawDelta > 0 ? "微幅领先" : "微幅落后", rawDelta > 0 ? Ink.live : Ink.amber) }
      return (pts > 0 ? "领先 +\(pts)pt" : "落后 \(abs(pts))pt", pts > 0 ? Ink.live : Ink.amber)
    }()

    return MetroPanel(icon: "rectangle.inset.filled", title: "到站") {
      // Two-stop vertical connector (anchored to top stop so multi-line next stop never misaligns)
      VStack(alignment: .leading, spacing: 16) {
        stopRow(title: nowTitle, when: nowWhen, sub: nowSub, isNext: false)
          .background(alignment: .topLeading) {
            Rectangle()
              .fill(MetroV2.rail)
              .frame(width: 2)
              .padding(.top, 16)
              .padding(.bottom, -24)
              .padding(.leading, 8)
          }
        stopRow(title: nextTitle, when: nextWhen, sub: nextSub, isNext: true)
      }

      Rectangle().fill(MetroV2.divider).frame(height: 1)

      // 4-column baseline-aligned metrics (.b-meta)
      HStack(alignment: .top, spacing: 8) {
        metaStatCell(label: remLabel, primary: remNum, suffix: " 天")
        Spacer(minLength: 2)
        if !mainNodes.isEmpty {
          metaStatCell(label: "主线", primary: "\(Int(main?.done ?? 0))", suffix: " / \(mainNodes.count) 站")
        } else {
          metaStatCell(label: "整体进度", primary: percent(view.pct), suffix: "")
        }
        Spacer(minLength: 2)
        VStack(alignment: .leading, spacing: 2) {
          Text("节奏").font(MetroV2.fsXs).foregroundStyle(MetroV2.text3).lineLimit(1)
          Text(paceDisplay.text)
            .font(MetroV2.fsMed.monospacedDigit())
            .foregroundStyle(paceDisplay.color)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
        }
        Spacer(minLength: 2)
        metaStatCell(label: "今日区间", primary: "\(view.todayDoneCount)", suffix: " / \(view.todayTasks.count) 段")
      }
    }
  }

  private func stopRow(title: String, when: String, sub: String, isNext: Bool) -> some View {
    HStack(alignment: .top, spacing: 8) {
      ZStack {
        if isNext {
          Circle().fill(MetroV2.ring).frame(width: 18, height: 18)
        }
        Circle()
          .fill(Ink.card)
          .overlay(Circle().stroke(Ink.text, lineWidth: isNext ? 3 : 2))
          .frame(width: 10, height: 10)
      }
      .frame(width: 18, height: 22)

      VStack(alignment: .leading, spacing: 2) {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Text(title)
            .font(isNext ? MetroV2.fsSemi : MetroV2.fs)
            .foregroundStyle(isNext ? Ink.text : Ink.text2)
            .lineLimit(2)
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
          Text(when)
            .font(MetroV2.fsXs.monospacedDigit())
            .foregroundStyle(MetroV2.text3)
            .lineLimit(1)
            .fixedSize(horizontal: true, vertical: false)
        }
        Text(sub)
          .font(MetroV2.fsXs.monospacedDigit())
          .foregroundStyle(MetroV2.text3)
          .lineLimit(2)
          .multilineTextAlignment(.leading)
      }
    }
  }

  private func metaStatCell(label: String, primary: String, suffix: String) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(label)
        .font(MetroV2.fsXs)
        .foregroundStyle(MetroV2.text3)
        .lineLimit(1)
      (Text(primary).font(MetroV2.fsMed.monospacedDigit()).foregroundStyle(Ink.text)
        + Text(suffix).font(MetroV2.fsXs.monospacedDigit()).foregroundStyle(MetroV2.text3))
        .lineLimit(1)
        .minimumScaleFactor(0.8)
    }
  }

  // MARK: - 3. 90° Vertical Parallel Metro Route Card (线路图)

  private func verticalMetroCard(
    view: SprintRules.ViewData,
    main: SprintRules.Line?,
    sides: [SprintRules.Line]
  ) -> some View {
    let mainNodes = main?.nodes ?? []
    let shortfalls = sides.filter { $0.plannedShortfall > 0 }

    return MetroPanel(icon: "point.3.connected.trianglepath.dotted", title: "线路图") {
      // Legend row (.legend)
      HStack(spacing: 10) {
        legendItem(dotStyle: .done, label: "已到站")
        Spacer(minLength: 2)
        legendItem(dotStyle: .current, label: "下一站")
        Spacer(minLength: 2)
        legendItem(dotStyle: .tick, label: "今天结束应达")
        Spacer(minLength: 2)
        legendItem(dotStyle: .band, label: "今日区间")
      }
      .lineLimit(1)
      .minimumScaleFactor(0.78)

      Rectangle().fill(MetroV2.divider).frame(height: 1)

      // Readouts (.lines)
      VStack(alignment: .leading, spacing: 14) {
        if let main {
          let mainPace = main.nodes.isEmpty
            ? (text: "暂无节点", color: MetroV2.text3)
            : linePaceInfo(delta: main.delta, unit: "站")
          let mainDomain = main.record.data["domainId"]?.stringValue.flatMap { domainNames[$0] }
          VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .center, spacing: 8) {
              MetroLineBadge(label: "主", solid: true)
              Text(main.record.text("title"))
                .font(MetroV2.fsSmMed)
                .foregroundStyle(Ink.text)
                .lineLimit(1)
              Spacer(minLength: 6)
              Text(mainPace.text)
                .font(MetroV2.fsXs.monospacedDigit())
                .foregroundStyle(mainPace.color)
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
            }
            Text("主线\(mainDomain.map { " · \($0)" } ?? "") · \(Int(main.done))/\(main.nodes.count) 站")
              .font(MetroV2.fsXs.monospacedDigit())
              .foregroundStyle(MetroV2.text3)
              .padding(.leading, MetroV2.lead)
          }
        } else {
          HStack(spacing: 10) {
            Text("本期缺少主线")
              .font(MetroV2.fsSm).foregroundStyle(MetroV2.text3)
            Spacer()
            MetroActionButton(title: "补建主线", primary: true) {
              createMissingMainLine(sprintID: view.sprint.id)
            }
          }
        }

        if !sides.isEmpty {
          let colCount = min(sides.count, 3)
          let columns = Array(repeating: GridItem(.flexible(), spacing: 8, alignment: .topLeading), count: colCount)
          LazyVGrid(columns: columns, alignment: .leading, spacing: 12) {
            ForEach(sides) { line in
              let unit = SprintRules.unit(line.record)
              let short = line.record.text("short", line.record.text("title"))
              let badge = SprintDayUtil.badgeLetter(short)
              let pace = linePaceInfo(delta: line.delta, unit: unit)
              Button {
                entrySheetLineID = line.id
              } label: {
                VStack(alignment: .leading, spacing: 2) {
                  HStack(spacing: 6) {
                    MetroLineBadge(label: badge, solid: false)
                    Text(short)
                      .font(MetroV2.fsSmMed)
                      .foregroundStyle(Ink.text)
                      .lineLimit(1)
                  }
                  Text("\(format(line.done)) / \(format(line.total)) \(unit)")
                    .font(MetroV2.fsXs.monospacedDigit())
                    .foregroundStyle(MetroV2.text3)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                  Text(pace.text)
                    .font(MetroV2.fsXs.monospacedDigit())
                    .foregroundStyle(pace.color)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
              }
              .buttonStyle(.plain)
            }
          }
        }

        if !shortfalls.isEmpty {
          VStack(alignment: .leading, spacing: 4) {
            ForEach(shortfalls) { line in
              let unit = SprintRules.unit(line.record)
              let short = line.record.text("short", line.record.text("title"))
              Text(
                "\(short) · 每天只做保底到期还差 \(format(line.plannedShortfall)) \(unit)，全程日均约需 \(SprintDayUtil.formatAverage(line.requiredAverage)) \(unit)。"
              )
              .font(MetroV2.fsXs.monospacedDigit())
              .foregroundStyle(Ink.amber)
              .fixedSize(horizontal: false, vertical: true)
            }
          }
        }
      }

      Rectangle().fill(MetroV2.divider).frame(height: 1)

      // Empty main helper
      if let main, main.nodes.isEmpty {
        HStack(spacing: 10) {
          Text("主线还没有真实节点，点「添加节点」后将在此绘制竖向站点。")
            .font(MetroV2.fsXs)
            .foregroundStyle(MetroV2.text3)
            .fixedSize(horizontal: false, vertical: true)
          Spacer(minLength: 4)
          MetroActionButton(title: "添加节点", primary: true) {
            editorInitialTab = 0
            showEditor = true
          }
        }
      }

      // 90° Vertical Parallel Metro Map Canvas
      if !mainNodes.isEmpty || !sides.isEmpty {
        let parallelSides = Array(sides.prefix(3))
        let extraSides = Array(sides.dropFirst(3))
        let mapH: CGFloat = !mainNodes.isEmpty
          ? max(180, CGFloat(mainNodes.count) * MetroV2.rowH)
          : 220
        let topPad: CGFloat = 46
        let bottomPad: CGFloat = !mainNodes.isEmpty ? 54 : 24

        GeometryReader { geo in
          verticalMetroCanvas(
            width: geo.size.width,
            mapH: mapH,
            topPad: topPad,
            view: view,
            main: main,
            parallelSides: parallelSides
          )
        }
        .frame(height: topPad + mapH + bottomPad)
        .onScrollVisibilityChange(threshold: 0.12) { visible in
          routeMapVisible = visible && !mainNodes.isEmpty
          if visible { activeSection = "route" }
        }

        // Graceful overflow rows if user creates 4+ side lines
        if !extraSides.isEmpty {
          VStack(alignment: .leading, spacing: 10) {
            ForEach(extraSides) { line in
              let unit = SprintRules.unit(line.record)
              let short = line.record.text("short", line.record.text("title"))
              Button {
                entrySheetLineID = line.id
              } label: {
                VStack(alignment: .leading, spacing: 5) {
                  HStack(spacing: 8) {
                    MetroLineBadge(label: SprintDayUtil.badgeLetter(short), solid: false)
                    Text(short).font(MetroV2.fsSmMed).foregroundStyle(Ink.text).lineLimit(1)
                    Spacer()
                    Text("\(format(line.done)) / \(format(line.total)) \(unit)")
                      .font(MetroV2.fsXs.monospacedDigit()).foregroundStyle(MetroV2.text3)
                  }
                  Meter(value: line.pct, marker: line.expectedPct, tint: Ink.text2, height: 4)
                }
                .contentShape(Rectangle())
              }
              .buttonStyle(.plain)
            }
          }
          .padding(.top, 4)
        }

        Text("纵轴是走了多远，不是日期")
          .font(MetroV2.fsXs)
          .foregroundStyle(MetroV2.text4)
          .frame(maxWidth: .infinity, alignment: .center)
          .padding(.top, 2)
      }
    }
  }

  private enum LegendDotStyle { case done, current, tick, band }

  private func legendItem(dotStyle: LegendDotStyle, label: String) -> some View {
    HStack(spacing: 4) {
      switch dotStyle {
      case .done:
        Circle()
          .fill(Ink.card)
          .overlay(Circle().stroke(Ink.text, lineWidth: 1.5))
          .frame(width: 9, height: 9)
      case .current:
        ZStack {
          Circle().fill(MetroV2.ring).frame(width: 14, height: 14)
          Circle()
            .fill(Ink.card)
            .overlay(Circle().stroke(Ink.text, lineWidth: 2.4))
            .frame(width: 9, height: 9)
        }
      case .tick:
        Rectangle().fill(MetroV2.text3).frame(width: 12, height: 2)
      case .band:
        Capsule()
          .fill(MetroV2.ring)
          .overlay(Capsule().stroke(MetroV2.rail, lineWidth: 0.8))
          .frame(width: 8, height: 13)
      }
      Text(label)
        .font(MetroV2.fsXs)
        .foregroundStyle(MetroV2.text3)
    }
  }

  @ViewBuilder
  private func verticalMetroCanvas(
    width W: CGFloat,
    mapH: CGFloat,
    topPad: CGFloat,
    view: SprintRules.ViewData,
    main: SprintRules.Line?,
    parallelSides: [SprintRules.Line]
  ) -> some View {
    let sprint = view.sprint
    let start = sprint.text("startDay")
    let end = sprint.text("endDay")
    let mainNodes = main?.nodes ?? []
    let N = mainNodes.count
    let hasMain = N > 0
    let currentID = mainNodes
      .filter { !SprintRules.completed($0, through: view.todayIndex) }
      .sorted { $0.number("planDay") < $1.number("planDay") }
      .first?.id
    let selectedID = pickedNodeID ?? currentID ?? mainNodes.last?.id

    // Dynamic horizontal positions matching Claude V2 proportions
    let mainX: CGFloat = hasMain ? (W < 330 ? 30 : 34) : 24
    let sideXs: [CGFloat] = {
      switch parallelSides.count {
      case 0: return []
      case 1: return hasMain ? [W - 48] : [W * 0.5]
      case 2: return hasMain ? [W - 92, W - 44] : [W * 0.34, W * 0.68]
      default:
        let s3 = W - 36
        let s2 = s3 - 42
        let s1 = s2 - 42
        return hasMain ? [s1, s2, s3] : [W * 0.22, W * 0.50, W * 0.78]
      }
    }()
    let capLeft: CGFloat = hasMain ? (mainX - 13) : max(10, (sideXs.first ?? 24) - 24)
    let capRight: CGFloat = {
      if let lastSide = sideXs.last { return min(W - 8, lastSide + 14) }
      return W - 8
    }()
    let mainRightEdge: CGFloat = {
      if let firstSide = sideXs.first { return max(mainX + 80, firstSide - 14) }
      return W - 4
    }()

    ZStack(alignment: .topLeading) {
      // 1. Top line badges (主 / 书 / 听 / 词)
      if hasMain {
        MetroLineBadge(label: "主", solid: true)
          .position(x: mainX, y: topPad - 34)
      }
      ForEach(Array(parallelSides.enumerated()), id: \.element.id) { idx, line in
        let x = sideXs[idx]
        let short = line.record.text("short", line.record.text("title"))
        Button {
          entrySheetLineID = line.id
        } label: {
          MetroLineBadge(label: SprintDayUtil.badgeLetter(short), solid: false)
            .frame(width: 32, height: 32)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .position(x: x, y: topPad - 34)
      }

      // 2. Left vertical stage brackets (.seg)
      if let main, N > 0 {
        let stageLayout = computeStageBrackets(main: main, todayIndex: view.todayIndex, currentID: currentID)
        ForEach(stageLayout) { seg in
          let segTop = N == 1
            ? (topPad + 16)
            : (topPad + (CGFloat(seg.startIdx) + 0.5) / CGFloat(N) * mapH + 3)
          let segH = N == 1
            ? max(40, mapH - 32)
            : max(24, (CGFloat(seg.count) / CGFloat(N)) * mapH - 6)
          stageBracketView(seg: seg, height: segH)
            .frame(width: 20, height: segH)
            .position(x: 9, y: segTop + segH / 2)
        }
      }

      // 3. Main vertical rail + done rail + ghost expected tick
      if let main, N > 0 {
        let doneH = mapH * CGFloat(min(1, max(0, main.done / Double(N))))
        let expY = topPad + mapH * CGFloat(min(1, max(0, main.expected / Double(N))))
        Capsule()
          .fill(MetroV2.rail)
          .frame(width: 3, height: mapH)
          .position(x: mainX, y: topPad + mapH / 2)
        if doneH > 0 {
          Capsule()
            .fill(Ink.text)
            .frame(width: 4, height: doneH)
            .position(x: mainX, y: topPad + doneH / 2)
        }
        Rectangle()
          .fill(MetroV2.text3)
          .frame(width: 26, height: 2)
          .position(x: mainX, y: expY)
      }

      // 4. Side parallel vertical tracks
      ForEach(Array(parallelSides.enumerated()), id: \.element.id) { idx, line in
        let x = sideXs[idx]
        let unit = SprintRules.unit(line.record)
        let total = max(0.0001, line.total)
        let atRatio = min(1, max(0, line.done / total))
        let expRatio = min(1, max(0, line.expected / total))
        let fromVal = max(0, SprintRules.adjustedAmount(line.done, by: -line.todayDone))
        let toVal = min(line.total, SprintRules.adjustedAmount(fromVal, by: line.todayTarget))
        let fromRatio = min(1, max(0, fromVal / total))
        let toRatio = min(1, max(0, toVal / total))
        let marks = SprintDayUtil.sideMilestones(line)
        let trainY = topPad + mapH * CGFloat(min(0.975, max(0.025, line.pct)))
        let posText = SprintDayUtil.compactPos(line.done, unit: unit)

        ZStack(alignment: .topLeading) {
          // Today leg band (.leg-band)
          if view.inPeriod && toRatio > fromRatio {
            let bandH = max(10, mapH * CGFloat(toRatio - fromRatio))
            let bandTop = topPad + mapH * CGFloat(fromRatio)
            Capsule()
              .fill(MetroV2.ring)
              .overlay(Capsule().stroke(MetroV2.rail, lineWidth: 0.8))
              .frame(width: 12, height: bandH)
              .position(x: x, y: bandTop + bandH / 2)
          }

          // Background & done rails
          Capsule()
            .fill(MetroV2.rail)
            .frame(width: 2, height: mapH)
            .position(x: x, y: topPad + mapH / 2)
          if atRatio > 0 {
            let dh = mapH * CGFloat(atRatio)
            Capsule()
              .fill(Ink.text2)
              .frame(width: 3, height: dh)
              .position(x: x, y: topPad + dh / 2)
          }

          // Expected ghost tick
          Rectangle()
            .fill(MetroV2.text3)
            .frame(width: 14, height: 2)
            .position(x: x, y: topPad + mapH * CGFloat(expRatio))

          // Milestone dots & labels (hide label if within 15pt of train pill)
          ForEach(Array(marks.enumerated()), id: \.offset) { _, m in
            if m.value > 0 && m.value < line.total {
              let my = topPad + mapH * CGFloat(m.value / total)
              let reached = line.hasReached(m.value)
              Circle()
                .fill(Ink.card)
                .overlay(Circle().stroke(reached ? Ink.text2 : MetroV2.rail, lineWidth: 1.5))
                .frame(width: 8, height: 8)
                .position(x: x, y: my)
              if abs(my - trainY) >= 15 {
                let labelW: CGFloat = 34
                let labelX = min(W - labelW / 2, x + 7 + labelW / 2)
                Text(m.label)
                  .font(MetroV2.fsMicro.monospacedDigit())
                  .foregroundStyle(reached ? MetroV2.text3 : MetroV2.text4)
                  .lineLimit(1)
                  .frame(width: labelW, alignment: .leading)
                  .position(x: labelX, y: my)
              }
            }
          }

          // Train position pill (.train) — clamped inside card right edge
          let pillW: CGFloat = min(52, max(30, CGFloat(posText.count) * 6.5 + 10))
          let pillX = min(W - pillW / 2, x + 4 + pillW / 2)
          Text(posText)
            .font(MetroV2.fsMicroMed.monospacedDigit())
            .foregroundStyle(Ink.text)
            .lineLimit(1)
            .minimumScaleFactor(0.75)
            .padding(.horizontal, 4)
            .padding(.vertical, 1.5)
            .background(MetroV2.trainBg, in: Capsule())
            .position(x: pillX, y: trainY)
        }
        .contentShape(
          Path(CGRect(x: x - 18, y: topPad, width: 38, height: mapH))
        )
        .onTapGesture {
          entrySheetLineID = line.id
        }
      }

      // 5. Departure & Terminal transfer capsules (.cap / .cap.end)
      let capW = max(120, capRight - capLeft)
      let capMidX = capLeft + capW / 2
      Text("\(SprintDayUtil.md(start)) 发车 · \(SprintDayUtil.weekday(start))")
        .font(MetroV2.fsXs.monospacedDigit())
        .foregroundStyle(Ink.text2)
        .lineLimit(1)
        .frame(width: capW, height: 24)
        .background(Ink.card, in: Capsule())
        .overlay(Capsule().stroke(Ink.text, lineWidth: 1.5))
        .position(x: capMidX, y: topPad)

      Text("\(SprintDayUtil.md(end)) 终点 · \(SprintDayUtil.weekday(end))")
        .font(MetroV2.fsXs.monospacedDigit())
        .foregroundStyle(MetroV2.text3)
        .lineLimit(1)
        .frame(width: capW, height: 24)
        .background(Ink.card, in: Capsule())
        .overlay(
          Capsule().stroke(
            MetroV2.text3,
            style: StrokeStyle(lineWidth: 1.5, dash: [4, 3])
          )
        )
        .position(x: capMidX, y: topPad + mapH)

      // 6. Main line tappable station rows (.stn)
      if N > 0 {
        let hitW = max(90, mainRightEdge - (mainX - 14))
        ForEach(Array(mainNodes.enumerated()), id: \.element.id) { idx, node in
          let no = idx + 1
          let isLastBelowCap = N >= 2 && no == N
          let done = SprintRules.completed(node, through: view.todayIndex)
          let isCur = node.id == currentID
          let isPicked = node.id == selectedID
          let y: CGFloat = {
            if N == 1 { return topPad + mapH * 0.5 }
            if isLastBelowCap { return topPad + mapH + 30 }
            return topPad + (CGFloat(no) / CGFloat(N)) * mapH
          }()
          let planIdx = Int(node.number("planDay"))
          let whenLabel: String = {
            if done { return completedDateLabel(node: node, startDay: start) }
            if isCur {
              let d = planIdx - view.todayIndex
              return d == 0 ? "今天" : d < 0 ? "晚 \(-d) 天" : SprintDayUtil.md(SprintDayUtil.shift(start, planIdx))
            }
            return SprintDayUtil.md(SprintDayUtil.shift(start, planIdx))
          }()

          Button {
            pickedNodeID = node.id
          } label: {
            HStack(alignment: .center, spacing: 0) {
              // Dot slot centered at mainX (14pt from button left edge)
              ZStack {
                if !isLastBelowCap {
                  if isCur {
                    Circle().fill(MetroV2.ring).frame(width: 22, height: 22)
                  }
                  Circle()
                    .fill(isPicked ? Ink.text : Ink.card)
                    .overlay(
                      Circle().stroke(
                        (done || isCur || isPicked) ? Ink.text : MetroV2.rail,
                        lineWidth: isCur ? 3 : 2
                      )
                    )
                    .frame(width: isCur ? 14 : 11, height: isCur ? 14 : 11)
                }
              }
              .frame(width: 28, height: 38)

              VStack(alignment: .leading, spacing: 1) {
                Text(node.text("title"))
                  .font((isCur || isPicked) ? MetroV2.fsSmMed : MetroV2.fsSm)
                  .foregroundStyle((isCur || isPicked) ? Ink.text : (done ? Ink.text2 : MetroV2.text4))
                  .lineLimit(1)
                Text(whenLabel)
                  .font((isCur ? MetroV2.fsMicroMed : MetroV2.fsMicro).monospacedDigit())
                  .foregroundStyle(isCur ? Ink.text : MetroV2.text4)
                  .lineLimit(1)
              }
              .padding(.leading, 4)
              .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(width: hitW, height: 38, alignment: .leading)
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .position(x: (mainX - 14) + hitW / 2, y: y)
        }
      }
    }
  }

  private struct StageBracketInfo: Identifiable {
    let id: String
    let title: String
    let startIdx: Int
    let count: Int
    let done: Int
    let isCurrent: Bool
  }

  private func computeStageBrackets(
    main: SprintRules.Line,
    todayIndex: Int,
    currentID: String?
  ) -> [StageBracketInfo] {
    let nodesByStage = Dictionary(grouping: main.nodes) { $0.text("stageId") }
    var out: [StageBracketInfo] = []
    var acc = 0
    for stage in main.stages {
      let list = nodesByStage[stage.id] ?? []
      guard !list.isEmpty else { continue }
      let done = list.filter { SprintRules.completed($0, through: todayIndex) }.count
      let isCur = currentID.map { id in list.contains { $0.id == id } } ?? false
      out.append(
        StageBracketInfo(
          id: stage.id,
          title: stage.text("title"),
          startIdx: acc,
          count: list.count,
          done: done,
          isCurrent: isCur
        ))
      acc += list.count
    }
    return out
  }

  private func stageBracketView(seg: StageBracketInfo, height: CGFloat) -> some View {
    let chars = Array(seg.title.prefix(height >= 90 ? 5 : (height >= 54 ? 3 : 2)))
    let color = seg.isCurrent ? Ink.text : MetroV2.text3
    return ZStack(alignment: .trailing) {
      // Hairline ']' bracket on the right edge of the 20pt column
      Path { p in
        p.move(to: CGPoint(x: 13, y: 0))
        p.addLine(to: CGPoint(x: 18, y: 0))
        p.addLine(to: CGPoint(x: 18, y: height))
        p.addLine(to: CGPoint(x: 13, y: height))
      }
      .stroke(seg.isCurrent ? Ink.text2 : MetroV2.rail, lineWidth: 1)

      VStack(spacing: 2) {
        if height >= 46 {
          VStack(spacing: 0.5) {
            ForEach(Array(chars.enumerated()), id: \.offset) { _, ch in
              Text(String(ch))
                .font(MetroV2.fsMicro)
                .foregroundStyle(color)
            }
          }
        }
        Text("\(seg.done)/\(seg.count)")
          .font(.system(size: 8.5, weight: .regular).monospacedDigit())
          .foregroundStyle(seg.isCurrent ? Ink.text : MetroV2.text4)
          .lineLimit(1)
          .minimumScaleFactor(0.7)
      }
      .frame(width: 15)
      .padding(.trailing, 4)
    }
  }

  // MARK: - Floating Frosted-Glass Station Sign (.sign.glass)

  @ViewBuilder
  private func floatingStationSign(view: SprintRules.ViewData) -> some View {
    if let main = view.lines.first(where: { $0.record.text("kind") == "main" }), !main.nodes.isEmpty {
      let start = view.sprint.text("startDay")
      let stageByID = Dictionary(uniqueKeysWithValues: main.stages.map { ($0.id, $0) })
      let currentNode = main.nodes
        .filter { !SprintRules.completed($0, through: view.todayIndex) }
        .sorted { $0.number("planDay") < $1.number("planDay") }
        .first
      let sel = main.nodes.first { $0.id == pickedNodeID } ?? currentNode ?? main.nodes.last!
      let no = (main.nodes.firstIndex { $0.id == sel.id } ?? 0) + 1
      let done = SprintRules.completed(sel, through: view.todayIndex)
      let planIdx = Int(sel.number("planDay"))
      let stageName = stageByID[sel.text("stageId")]?.text("title") ?? "主线"
      let meta = sel.text("meta")
      let saving = savingIDs.contains("node:" + sel.id)

      let statusLine: String = {
        if done {
          let doneDate = completedDateLabel(node: sel, startDay: start)
          if let compDay = sel.data["completedDay"]?.numberValue {
            let diff = Int(compDay) - planIdx
            let pace = diff == 0 ? "准点" : diff < 0 ? "提前 \(-diff) 天" : "晚 \(diff) 天"
            return "\(doneDate) 到站 · \(pace)"
          }
          return "\(doneDate) 到站"
        }
        let planDate = SprintDayUtil.md(SprintDayUtil.shift(start, planIdx))
        if planIdx == view.todayIndex { return "计划 \(planDate) · 今天" }
        if planIdx < view.todayIndex { return "计划 \(planDate) · 已过计划日" }
        return "计划 \(planDate)"
      }()

      HStack(alignment: .center, spacing: 12) {
        VStack(alignment: .leading, spacing: 2) {
          (Text("#\(no) ").font(MetroV2.fs.monospacedDigit()).foregroundStyle(MetroV2.text3)
            + Text(sel.text("title")).font(MetroV2.fsSemi).foregroundStyle(Ink.text))
            .lineLimit(1)
            .textSelection(.enabled)
          Text("\(stageName)\(meta.isEmpty ? "" : " · \(meta)")")
            .font(MetroV2.fsXs)
            .foregroundStyle(MetroV2.text3)
            .lineLimit(1)
          Text(statusLine)
            .font(MetroV2.fsXs.monospacedDigit())
            .foregroundStyle(done ? Ink.live : MetroV2.text3)
            .lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)

        if view.inPeriod {
          MetroActionButton(
            title: done ? "撤回到站" : "标记到站",
            primary: !done,
            disabled: saving
          ) {
            toggleNode(sel, todayIndex: view.todayIndex)
          }
        }
      }
      .padding(.horizontal, 16)
      .padding(.vertical, 10)
      .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
      .background(MetroV2.glassBg, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
      .overlay(
        RoundedRectangle(cornerRadius: 22, style: .continuous)
          .stroke(MetroV2.glassLine, lineWidth: 1)
      )
      .shadow(color: Color.black.opacity(0.45), radius: 14, y: 6)
    }
  }

  // MARK: - 4. Today Interval Card (今日区间 — V2 Hop-Rail Design)

  private func todayIntervalCard(
    view: SprintRules.ViewData,
    phase: SprintPhase,
    main: SprintRules.Line?,
    sides: [SprintRules.Line]
  ) -> some View {
    let start = view.sprint.text("startDay")
    let stageByID = Dictionary(uniqueKeysWithValues: (main?.stages ?? []).map { ($0.id, $0) })
    let nodeByID = Dictionary(uniqueKeysWithValues: (main?.nodes ?? []).map { ($0.id, $0) })
    let nodeNo = Dictionary(uniqueKeysWithValues: (main?.nodes ?? []).enumerated().map { ($0.element.id, $0.offset + 1) })
    let totalPracticeSec = view.practiceByDay.values.reduce(0, +)
    let todayPracticeSec = view.inPeriod ? (view.practiceByDay[businessDay] ?? 0) : 0

    return MetroPanel(
      icon: "arrow.right.circle",
      title: "今日区间",
      trailing: "\(SprintDayUtil.md(businessDay)) \(SprintDayUtil.weekday(businessDay))"
    ) {
      HStack(alignment: .firstTextBaseline) {
        Text(view.todayTasks.isEmpty ? "今日暂无待推进项" : "今天要走的 \(view.todayTasks.count) 小段")
          .font(MetroV2.fsSm)
          .foregroundStyle(MetroV2.text3)
        Spacer()
        (Text("\(view.todayDoneCount)").font(MetroV2.fsMed.monospacedDigit()).foregroundStyle(Ink.text)
          + Text(" / \(view.todayTasks.count) 段到站").font(MetroV2.fsXs.monospacedDigit()).foregroundStyle(MetroV2.text3))
      }

      if view.todayTasks.isEmpty {
        Text(
          phase == .upcoming
            ? "尚未发车（\(start)），发车当日自动生成今日区间。"
            : phase == .expired
              ? "已过计划截止日，今日不再派发新任务；可点击副线补记往日，或复盘结束本期。"
              : "可在「调整线路」添加主线节点或每日定量副线。"
        )
        .font(MetroV2.fsXs)
        .foregroundStyle(MetroV2.text3)
        .fixedSize(horizontal: false, vertical: true)
      } else {
        VStack(alignment: .leading, spacing: 0) {
          ForEach(Array(view.todayTasks.enumerated()), id: \.element.id) { idx, task in
            Rectangle().fill(MetroV2.divider).frame(height: 1)
            if task.planDay != nil, let node = nodeByID[task.id] {
              todayNodeLeg(
                task: task,
                node: node,
                no: nodeNo[node.id] ?? 1,
                totalMainNodes: main?.nodes.count ?? 1,
                stageTitle: stageByID[node.text("stageId")]?.text("title") ?? "主线",
                view: view
              )
              .padding(.vertical, 14)
            } else if let line = sides.first(where: { $0.id == task.lineID }) {
              todaySideLeg(task: task, line: line, view: view)
                .padding(.vertical, 14)
            }
          }
        }
      }

      Rectangle().fill(MetroV2.divider).frame(height: 1)

      HStack(alignment: .top, spacing: 10) {
        let proofText: String = {
          if totalPracticeSec > 0 || !linkedDomainNames(view).isEmpty {
            return "推进台计时只作旁证：本期累计 \(SprintDayUtil.duration(totalPracticeSec))（今日 \(SprintDayUtil.duration(todayPracticeSec))）。线路图只认做完了什么。"
          }
          return "推进台计时只作旁证，可在「调整线路」中关联领域查看投入时长。线路图只认做完了什么。"
        }()
        Text(proofText)
          .font(MetroV2.fsXs.monospacedDigit())
          .foregroundStyle(MetroV2.text3)
          .lineSpacing(2)
          .fixedSize(horizontal: false, vertical: true)
          .frame(maxWidth: .infinity, alignment: .leading)

        if !sides.isEmpty && phase != .upcoming {
          Button("补记 / 备注") {
            entrySheetLineID = sides[0].id
          }
          .font(MetroV2.fsXs)
          .foregroundStyle(Ink.text2)
          .fixedSize(horizontal: true, vertical: false)
          .padding(.vertical, 2)
        }
      }
    }
  }

  private func todayNodeLeg(
    task: SprintRules.TaskItem,
    node: Record,
    no: Int,
    totalMainNodes: Int,
    stageTitle: String,
    view: SprintRules.ViewData
  ) -> some View {
    let ok = task.pct >= 1
    let saving = savingIDs.contains("node:" + node.id)
    let expanded = expandedTaskIDs.contains(task.id)
    let meta = node.text("meta")
    let planIdx = task.planDay ?? 0
    let fromLabel = no > 1 ? "#\(no - 1)" : "发车"
    let toLabel = "#\(no)"
    let footNote: String = {
      if ok {
        return no < totalMainNodes ? "已到站，下一站开往 #\(no + 1)" : "已到站，主线全部走完"
      }
      if task.overdue {
        return "已逾期 \(view.todayIndex - planIdx) 天 · \(stageTitle)"
      }
      return "今天走 1 站：\(stageTitle)"
    }()

    return VStack(alignment: .leading, spacing: 6) {
      HStack(alignment: .center, spacing: 8) {
        Button {
          toggleSet(&expandedTaskIDs, task.id)
        } label: {
          HStack(alignment: .top, spacing: 8) {
            MetroLineBadge(label: "主", solid: true)
              .padding(.top, 2)
            VStack(alignment: .leading, spacing: 2) {
              Text(task.title)
                .font(MetroV2.fs)
                .foregroundStyle(ok ? MetroV2.text3 : Ink.text)
                .lineLimit(expanded ? nil : 2)
                .multilineTextAlignment(.leading)
              Text("主线 · \(stageTitle)\(meta.isEmpty ? "" : " · \(meta)")")
                .font(MetroV2.fsXs)
                .foregroundStyle(MetroV2.text3)
                .lineLimit(expanded ? nil : 1)
                .multilineTextAlignment(.leading)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
          }
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)

        MetroActionButton(
          title: ok ? "✓ 已到站" : "标记到站",
          muted: ok,
          disabled: !view.inPeriod || saving
        ) {
          toggleNode(node, todayIndex: view.todayIndex)
        }
      }

      MetroHopRail(progress: ok ? 1 : 0, completed: ok)
        .padding(.horizontal, 4)
        .padding(.vertical, 2)

      HStack(spacing: 8) {
        Text(fromLabel)
          .font(MetroV2.fsXs.monospacedDigit())
          .foregroundStyle(MetroV2.text3)
          .frame(minWidth: 36, alignment: .leading)
        Text(footNote)
          .font(MetroV2.fsXs.monospacedDigit())
          .foregroundStyle(task.overdue && !ok ? Ink.amber : MetroV2.text3)
          .lineLimit(1)
          .minimumScaleFactor(0.85)
          .frame(maxWidth: .infinity, alignment: .center)
        Text(toLabel)
          .font(MetroV2.fsXs.monospacedDigit())
          .foregroundStyle(MetroV2.text3)
          .frame(minWidth: 36, alignment: .trailing)
      }
    }
  }

  private func todaySideLeg(
    task: SprintRules.TaskItem,
    line: SprintRules.Line,
    view: SprintRules.ViewData
  ) -> some View {
    let unit = SprintRules.unit(line.record)
    let daily = max(0.01, line.record.number("daily"))
    let step = SprintDayUtil.smartStep(daily: daily, unit: unit)
    let ok = task.pct >= 1
    let saving = savingIDs.contains("line:" + line.id)
    let short = line.record.text("short", line.record.text("title"))
    let fullTitle = line.record.text("title")
    let badge = SprintDayUtil.badgeLetter(short)
    let domainLabel = line.record.data["domainId"]?.stringValue.flatMap { domainNames[$0] }
    let fromVal = max(0, SprintRules.adjustedAmount(line.done, by: -line.todayDone))
    let toVal = min(line.total, SprintRules.adjustedAmount(fromVal, by: task.target))
    let fromPos = SprintDayUtil.compactPos(fromVal, unit: unit)
    let toPos = SprintDayUtil.compactPos(toVal, unit: unit)
    let currentPos = SprintDayUtil.compactPos(line.done, unit: unit)
    let footNote: String = {
      if ok {
        return task.excess > 0
          ? "今日区间已到站 · 多走 \(format(task.excess)) \(unit)"
          : "今日区间已到站"
      }
      return "已到 \(currentPos) · 还差 \(format(task.remaining)) \(unit)"
    }()

    return VStack(alignment: .leading, spacing: 4) {
      // Tap header to open exact decimal / note / backfill sheet
      Button {
        entrySheetLineID = line.id
      } label: {
        VStack(alignment: .leading, spacing: 2) {
          HStack(alignment: .center, spacing: 8) {
            MetroLineBadge(label: badge, solid: false)
            Text(short)
              .font(MetroV2.fs)
              .foregroundStyle(ok ? MetroV2.text3 : Ink.text)
              .lineLimit(1)
            Spacer(minLength: 6)
            (Text(format(task.done)).font(MetroV2.fsMed.monospacedDigit()).foregroundStyle(Ink.text)
              + Text(" / \(format(task.target)) \(unit)").font(MetroV2.fsXs.monospacedDigit()).foregroundStyle(MetroV2.text3))
              .lineLimit(1)
              .minimumScaleFactor(0.8)
              .fixedSize(horizontal: true, vertical: false)
          }
          HStack(spacing: 6) {
            Text("副线\(domainLabel.map { " · \($0)" } ?? "") · \(fullTitle)")
              .font(MetroV2.fsXs)
              .foregroundStyle(MetroV2.text3)
              .lineLimit(1)
            Spacer(minLength: 4)
            if !ok && view.inPeriod {
              Text("点此精确录入")
                .font(MetroV2.fsMicro)
                .foregroundStyle(MetroV2.text4)
            }
          }
          .padding(.leading, MetroV2.lead)
        }
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)

      // 30pt round minus + Hop Rail + 30pt round plus (with 44pt finger hit area!)
      HStack(spacing: 8) {
        MetroRoundStepButton(
          systemImage: "minus",
          accessibilityLabel: "减少 \(short)",
          disabled: !view.inPeriod || saving || task.done <= 0
        ) {
          adjustQuantity(line, delta: -step)
        }
        MetroHopRail(progress: task.pct, completed: ok)
        MetroRoundStepButton(
          systemImage: "plus",
          accessibilityLabel: "增加 \(short)",
          disabled: !view.inPeriod || saving
        ) {
          adjustQuantity(line, delta: step)
        }
      }
      .padding(.vertical, -2)

      HStack(spacing: 8) {
        Text(fromPos)
          .font(MetroV2.fsXs.monospacedDigit())
          .foregroundStyle(MetroV2.text3)
          .lineLimit(1)
          .frame(minWidth: 44, alignment: .leading)
        Text(footNote)
          .font(MetroV2.fsXs.monospacedDigit())
          .foregroundStyle(ok ? Ink.live : MetroV2.text3)
          .lineLimit(1)
          .minimumScaleFactor(0.8)
          .frame(maxWidth: .infinity, alignment: .center)
        Text(toPos)
          .font(MetroV2.fsXs.monospacedDigit())
          .foregroundStyle(MetroV2.text3)
          .lineLimit(1)
          .frame(minWidth: 44, alignment: .trailing)
      }
    }
  }

  // MARK: - 5. History Transfer Timeline Card (已通车线路)

  private func historyTimelineCard(activeView: SprintRules.ViewData?) -> some View {
    let scores = SprintRules.historyProgress(historySprints, rows: rows, day: businessDay)
    let validScores = historySprints.compactMap { scores[$0.id] }
    let avgPctText: String? = {
      guard !validScores.isEmpty else { return nil }
      let avg = validScores.reduce(0, +) / Double(validScores.count)
      return "\(historySprints.count) 期 · 平均到站 \(percent(avg))"
    }()

    // Fast single-pass index of main-line nodes per sprint for mini dot chains
    let linesBySprint = Dictionary(grouping: studio.all("sprintLine").filter { !$0.deleted }) { $0.text("sprintId") }
    let stagesByLine = Dictionary(grouping: studio.all("sprintStage").filter { !$0.deleted }) { $0.text("lineId") }
    let nodesByStage = Dictionary(grouping: studio.all("sprintNode").filter { !$0.deleted }) { $0.text("stageId") }

    func orderedMainSummary(for sprint: Record) -> (title: String, flags: [Bool], sideCount: Int) {
      let sLines = linesBySprint[sprint.id] ?? []
      let sideCount = sLines.filter { $0.text("kind") == "quantity" }.count
      guard let mainLine = sLines.first(where: { $0.text("kind") == "main" }) else {
        return ("主线", [], sideCount)
      }
      let stages = (stagesByLine[mainLine.id] ?? []).sorted {
        ($0.number("order"), $0.id) < ($1.number("order"), $1.id)
      }
      var flags: [Bool] = []
      for sg in stages {
        let nodes = (nodesByStage[sg.id] ?? []).sorted {
          ($0.number("order"), $0.id) < ($1.number("order"), $1.id)
        }
        for n in nodes {
          let done = n.data["completedOn"]?.stringValue != nil || n.data["completedDay"]?.numberValue != nil
          flags.append(done)
        }
      }
      return (mainLine.text("title", "主线"), flags, sideCount)
    }

    return MetroPanel(
      icon: "clock.arrow.circlepath",
      title: "已通车线路",
      trailing: avgPctText ?? (historySprints.isEmpty ? nil : "\(historySprints.count) 期")
    ) {
      if activeView == nil && historySprints.isEmpty {
        Text("结束后的 Sprint 会沉淀在这里，随时可回看路线图、补充复盘或重新打开。")
          .font(MetroV2.fsSm)
          .foregroundStyle(MetroV2.text3)
      } else {
        VStack(alignment: .leading, spacing: 0) {
          // Active period at top of timeline (if any)
          if let active = activeView {
            let main = active.lines.first { $0.record.text("kind") == "main" }
            let sides = active.lines.filter { $0.record.text("kind") == "quantity" }
            let mainNodes = main?.nodes ?? []
            let flags = mainNodes.map { SprintRules.completed($0, through: active.todayIndex) }
            let curIdx = mainNodes.firstIndex { !SprintRules.completed($0, through: active.todayIndex) }
            let noteText = "\(main?.record.text("title") ?? "主线") \(Int(main?.done ?? 0))/\(mainNodes.count) 站"
              + (sides.isEmpty ? "" : " · \(sides.count) 条副线并行")

            timelineRow(
              code: periodCode(for: active.sprint.id),
              isCurrent: true,
              title: active.sprint.text("name"),
              archived: false,
              pctText: percent(active.pct),
              whenText: "运行中 · \(max(1, active.todayIndex + 1))/\(active.totalDays) 天",
              flags: flags,
              currentDotIndex: curIdx,
              note: noteText,
              showConnector: !historySprints.isEmpty
            )
          }

          ForEach(Array(historySprints.enumerated()), id: \.element.id) { idx, item in
            // Honest transfer gap ONLY when closedDay is explicitly recorded
            let nextStartDay: String? = idx == 0 ? activeView?.sprint.text("startDay") : historySprints[idx - 1].text("startDay")
            if let closedDay = item.data["closedDay"]?.stringValue,
              let nextStartDay,
              closedDay <= nextStartDay
            {
              let gap = SprintDayUtil.daysBetween(closedDay, nextStartDay) - 1
              let xferText = gap > 0 ? "换乘 · 休整 \(gap) 天" : "换乘 · 无缝衔接"
              timelineTransferRow(text: xferText)
            }

            let score = scores[item.id]
            let startDay = item.text("startDay")
            let closedDay = item.data["closedDay"]?.stringValue
            let weeks = max(1, Int((Double(SprintDayUtil.daysBetween(startDay, closedDay ?? item.text("endDay")) + 1) / 7.0).rounded()))
            let whenText: String = {
              if let closedDay {
                return "\(SprintDayUtil.md(startDay))–\(SprintDayUtil.md(closedDay)) · \(weeks) 周"
              }
              return "\(SprintDayUtil.md(startDay))–实际结束日未知"
            }()
            let summary = orderedMainSummary(for: item)
            let doneCount = summary.flags.filter { $0 }.count
            let result = item.text("result")
            let noteText: String = {
              let prefix = summary.flags.isEmpty ? "" : "\(summary.title) \(doneCount)/\(summary.flags.count) 站"
              if !prefix.isEmpty && !result.isEmpty { return "\(prefix) · \(result)" }
              return !result.isEmpty ? result : prefix
            }()

            Button {
              historyDetailRecord = item
            } label: {
              timelineRow(
                code: periodCode(for: item.id),
                isCurrent: false,
                title: item.text("name"),
                archived: item.text("status") == "archived",
                pctText: score.map { percent($0) } ?? "待核对",
                whenText: whenText,
                flags: summary.flags,
                currentDotIndex: nil,
                note: noteText,
                showConnector: idx < historySprints.count - 1
              )
              .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
          }
        }
      }
    }
  }

  private func timelineRow(
    code: String,
    isCurrent: Bool,
    title: String,
    archived: Bool,
    pctText: String,
    whenText: String,
    flags: [Bool],
    currentDotIndex: Int?,
    note: String,
    showConnector: Bool
  ) -> some View {
    HStack(alignment: .top, spacing: 12) {
      ZStack(alignment: .top) {
        if showConnector {
          Rectangle()
            .fill(MetroV2.rail)
            .frame(width: 2)
            .padding(.top, 20)
            .padding(.bottom, -8)
        }
        Text(code)
          .font(MetroV2.fsMicroMed.monospacedDigit())
          .foregroundStyle(isCurrent ? Color.black : MetroV2.text3)
          .frame(width: 34, height: 20)
          .background(isCurrent ? Ink.text : Ink.card, in: Capsule())
          .overlay {
            if !isCurrent {
              Capsule().stroke(MetroV2.rail, lineWidth: 1.2)
            }
          }
          .padding(.top, 1)
      }
      .frame(width: 34)

      VStack(alignment: .leading, spacing: 4) {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Text(title)
            .font(isCurrent ? MetroV2.fsMed : MetroV2.fs)
            .foregroundStyle(Ink.text)
            .lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .leading)
          if archived {
            Text("已归档")
              .font(MetroV2.fsMicro)
              .foregroundStyle(MetroV2.text3)
              .padding(.horizontal, 6)
              .padding(.vertical, 2)
              .background(MetroV2.fill, in: Capsule())
              .fixedSize(horizontal: true, vertical: false)
          }
          Text(pctText)
            .font(MetroV2.fsSm.monospacedDigit())
            .foregroundStyle(Ink.text2)
            .lineLimit(1)
            .fixedSize(horizontal: true, vertical: false)
        }

        Text(whenText)
          .font(MetroV2.fsXs.monospacedDigit())
          .foregroundStyle(MetroV2.text3)
          .lineLimit(1)

        if !flags.isEmpty {
          MetroMiniDotChain(flags: flags, currentIndex: currentDotIndex)
            .padding(.vertical, 3)
        }

        if !note.isEmpty {
          Text(note)
            .font(MetroV2.fsXs)
            .foregroundStyle(MetroV2.text3)
            .lineLimit(2)
            .multilineTextAlignment(.leading)
        }
      }
      .padding(.bottom, showConnector ? 12 : 2)
    }
  }

  private func timelineTransferRow(text: String) -> some View {
    HStack(alignment: .center, spacing: 12) {
      Rectangle()
        .fill(MetroV2.rail)
        .frame(width: 2, height: 22)
        .frame(width: 34)
      Text(text)
        .font(MetroV2.fsXs.monospacedDigit())
        .foregroundStyle(MetroV2.text4)
        .lineLimit(1)
    }
  }

  // MARK: - Formatting & Actions

  private func completedDateLabel(node: Record, startDay: String) -> String {
    if let actual = node.data["completedOn"]?.stringValue {
      return SprintDayUtil.md(actual)
    }
    if let comp = node.data["completedDay"]?.numberValue {
      return SprintDayUtil.md(SprintDayUtil.shift(startDay, Int(comp)))
    }
    return "已到站"
  }

  private func linePaceInfo(delta: Double, unit: String) -> (text: String, color: Color) {
    if delta == 0 { return ("按计划", Ink.text2) }
    if delta > 0 { return ("领先 \(format(delta)) \(unit)", Ink.live) }
    return ("落后 \(format(abs(delta))) \(unit)", Ink.amber)
  }

  private func toggleNode(_ node: Record, todayIndex: Int) {
    let key = "node:" + node.id
    guard !savingIDs.contains(key) else { return }
    savingIDs.insert(key)
    errorMessage = ""
    let done = SprintRules.completed(node, through: todayIndex)
    let day = businessDay
    Task {
      defer { savingIDs.remove(key) }
      var data = node.data
      data["completedOn"] = done ? .null : .string(day)
      data["completedDay"] = done ? .null : .number(Double(todayIndex))
      if await studio.save("sprintNode", data, id: node.id, editBase: node) == nil {
        errorMessage = SprintDayUtil.friendlyError(studio.error)
      }
    }
  }

  private func adjustQuantity(_ line: SprintRules.Line, delta: Double) {
    let key = "line:" + line.id
    guard !savingIDs.contains(key) else { return }
    savingIDs.insert(key)
    errorMessage = ""
    let day = businessDay
    Task {
      defer { savingIDs.remove(key) }
      let latest = studio.all("sprintEntry").first {
        !$0.deleted && $0.text("lineId") == line.id && $0.text("day") == day
      }
      let currentVal = latest?.number("amount") ?? 0
      let nextVal = SprintRules.adjustedAmount(currentVal, by: delta)
      await persistEntry(line: line.record, day: day, amount: nextVal, note: nil, existing: latest)
    }
  }

  private func persistEntry(
    line: Record,
    day: String,
    amount: Double,
    note: String?,
    existing: Record?
  ) async {
    var data = existing?.data ?? ["lineId": .string(line.id), "day": .string(day)]
    data["recordedUnit"] = .string(SprintRules.unit(line))
    data["amount"] = .number(max(0, amount))
    if let note {
      data["note"] = note.isEmpty ? .null : .string(note)
    }
    let saved: String?
    if let existing {
      saved = await studio.save("sprintEntry", data, id: existing.id, editBase: existing)
    } else {
      saved = await studio.save("sprintEntry", data)
    }
    if saved == nil {
      errorMessage = SprintDayUtil.friendlyError(studio.error)
    }
  }

  private func createMissingMainLine(sprintID: String) {
    errorMessage = ""
    let lineID = UUID().uuidString.lowercased()
    let stageID = UUID().uuidString.lowercased()
    let writes = [
      BatchWrite(
        type: "sprintLine", id: lineID, baseVersion: 0, action: .put,
        data: [
          "sprintId": .string(sprintID), "kind": .string("main"), "title": .string("主线"),
          "total": .number(1), "weight": .number(70), "order": .number(0),
        ]),
      BatchWrite(
        type: "sprintStage", id: stageID, baseVersion: 0, action: .put,
        data: [
          "lineId": .string(lineID), "title": .string("第一阶段"), "order": .number(0),
        ]),
    ]
    Task {
      if !(await studio.commitTogether(writes)) {
        errorMessage = SprintDayUtil.friendlyError(studio.error)
      }
    }
  }

  private func linkedDomainNames(_ view: SprintRules.ViewData) -> [String] {
    var ids = Set(view.sprint.data["domains"]?.strings ?? [])
    for line in view.lines {
      if let d = line.record.data["domainId"]?.stringValue, !d.isEmpty { ids.insert(d) }
    }
    return ids.compactMap { domainNames[$0] }.sorted()
  }

  private func toggleSet(_ set: inout Set<String>, _ value: String) {
    if set.contains(value) { set.remove(value) } else { set.insert(value) }
  }

  private func percent(_ value: Double) -> String { SprintDayUtil.percent(value) }
  private func format(_ value: Double) -> String { SprintDayUtil.formatNumber(value) }
}

// MARK: - Create Sprint Sheet

private struct SprintCreateSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss

  let defaultStart: String
  let domains: [Record]
  var onCreated: (String) -> Void

  @State private var name = ""
  @State private var goal = ""
  @State private var why = ""
  @State private var startDate = Date()
  @State private var endDate = Date()
  @State private var selectedDomains: Set<String> = []
  @State private var saving = false
  @State private var error = ""

  private var startDay: String { SprintDayUtil.dayFromPickerDate(startDate) }
  private var endDay: String { SprintDayUtil.dayFromPickerDate(endDate) }
  private var totalDays: Int { SprintDayUtil.daysBetween(startDay, endDay) + 1 }

  var body: some View {
    NavigationStack {
      Form {
        if !error.isEmpty {
          Section {
            Text(error).font(Ink.meta).foregroundStyle(Ink.danger)
          }.listRowBackground(Ink.raised)
        }
        Section("基本信息") {
          TextField("名称（如：冬季 · 机器学习与英文）", text: $name)
          TextField("阶段目标（3–6 周后要完成什么？）", text: $goal, axis: .vertical)
            .lineLimit(3...6)
          TextField("初衷（可选）", text: $why, axis: .vertical)
            .lineLimit(1...3)
        }.listRowBackground(Ink.raised)

        Section("周期（含首尾 21–42 天）") {
          DatePicker("发车日", selection: $startDate, displayedComponents: .date)
          DatePicker("截止日", selection: $endDate, displayedComponents: .date)
          HStack {
            Text("总天数")
            Spacer()
            Text("共 \(totalDays) 天")
              .monospacedDigit()
              .foregroundStyle((21...42).contains(totalDays) ? Ink.text2 : Ink.danger)
          }
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
              ForEach([21, 28, 35, 42], id: \.self) { count in
                Button("\(count) 天") {
                  if let d = SprintDayUtil.parseDate(SprintDayUtil.shift(startDay, count - 1)) {
                    endDate = d
                  }
                }
                .buttonStyle(PillStyle(prominent: totalDays == count, compact: true))
              }
            }
          }
        }.listRowBackground(Ink.raised)

        if !domains.isEmpty {
          Section("关联领域（推进台计时旁证）") {
            ForEach(domains) { d in
              let on = selectedDomains.contains(d.id)
              Button {
                if on { selectedDomains.remove(d.id) } else { selectedDomains.insert(d.id) }
              } label: {
                HStack {
                  Text(d.text("name")).foregroundStyle(Ink.text)
                  Spacer()
                  Image(systemName: on ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(on ? Ink.live : Ink.text3)
                }
              }
            }
          }.listRowBackground(Ink.raised)
        }
      }
      .scrollContentBackground(.hidden).background(Ink.card)
      .scrollDismissesKeyboard(.interactively)
      .navigationTitle("新建 Sprint").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button(saving ? "保存中…" : "创建") { submit() }
            .fontWeight(.semibold)
            .disabled(saving)
        }
      }
      .onAppear {
        startDate = SprintDayUtil.parseDate(defaultStart) ?? Date()
        endDate = SprintDayUtil.parseDate(SprintDayUtil.shift(defaultStart, 41)) ?? Date()
      }
    }
    .studioSheet()
    .environment(\.timeZone, TimeZone(secondsFromGMT: 0)!)
  }

  private func submit() {
    error = ""
    let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanGoal = goal.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanName.isEmpty, !cleanGoal.isEmpty else {
      error = "请填写名称与阶段目标。"
      return
    }
    guard (21...42).contains(totalDays) else {
      error = "当前选择了 \(totalDays) 天，周期必须包含 21 到 42 天（3–6 周）。"
      return
    }
    guard var writes = SprintRules.newPlan(name: cleanName, goal: cleanGoal, start: startDay, end: endDay),
      !writes.isEmpty
    else {
      error = "请检查计划名称、目标与起止日期。"
      return
    }
    var sprintData = writes[0].data ?? [:]
    let cleanWhy = why.trimmingCharacters(in: .whitespacesAndNewlines)
    if !cleanWhy.isEmpty { sprintData["why"] = .string(cleanWhy) }
    if !selectedDomains.isEmpty {
      sprintData["domains"] = .array(selectedDomains.sorted().map { .string($0) })
    }
    writes[0] = BatchWrite(
      type: writes[0].type, id: writes[0].id, baseVersion: 0, action: .put, data: sprintData)
    let createdID = writes[0].id
    saving = true
    Task {
      defer { saving = false }
      if await studio.commitTogether(writes) {
        onCreated(createdID)
        dismiss()
      } else {
        error = SprintDayUtil.friendlyError(studio.error)
      }
    }
  }
}

// MARK: - Side Entry / Backfill / Decimal / Note Sheet

private struct SprintSideEntrySheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss

  let view: SprintRules.ViewData
  let line: SprintRules.Line
  let todayDay: String

  @State private var selectedDate = Date()
  @State private var original: Record?
  @State private var originalUnit = ""
  @State private var amountText = ""
  @State private var note = ""
  @State private var saving = false
  @State private var error = ""

  private var startDay: String { view.sprint.text("startDay") }
  private var maxDay: String { min(todayDay, view.sprint.text("endDay")) }
  private var chosenDay: String { SprintDayUtil.dayFromPickerDate(selectedDate) }
  private var unit: String { SprintRules.unit(line.record) }

  var body: some View {
    NavigationStack {
      Form {
        if !error.isEmpty {
          Section {
            Text(error).font(Ink.meta).foregroundStyle(Ink.danger)
          }.listRowBackground(Ink.raised)
        }
        Section("日期与完成量（支持小数）") {
          let lo = SprintDayUtil.parseDate(startDay) ?? .distantPast
          let hi = max(lo, SprintDayUtil.parseDate(maxDay) ?? Date())
          DatePicker(
            "日期",
            selection: $selectedDate,
            in: lo...hi,
            displayedComponents: .date
          )
          .onChange(of: selectedDate) { _, _ in loadForChosenDay() }

          HStack {
            Text("当日总量（\(unit)）")
            Spacer()
            TextField("例如 1.5", text: $amountText)
              .keyboardType(.decimalPad)
              .multilineTextAlignment(.trailing)
              .monospacedDigit()
          }
          TextField("备注（可选）", text: $note, axis: .vertical)
            .lineLimit(2...5)
        }.listRowBackground(Ink.raised)

        if !line.entries.isEmpty {
          Section("本期已有记录") {
            ForEach(line.entries.reversed()) { entry in
              Button {
                if let d = SprintDayUtil.parseDate(entry.text("day")) {
                  selectedDate = d
                  loadForChosenDay()
                }
              } label: {
                HStack {
                  VStack(alignment: .leading, spacing: 2) {
                    Text("\(entry.text("day")) · \(SprintDayUtil.formatNumber(entry.number("amount"))) \(unit)")
                      .font(Ink.meta.monospacedDigit()).foregroundStyle(Ink.text)
                    let n = entry.text("note")
                    if !n.isEmpty {
                      Text(n).font(Ink.micro).foregroundStyle(Ink.text3).lineLimit(1)
                    }
                  }
                  Spacer()
                  if entry.text("day") == chosenDay {
                    Image(systemName: "checkmark").foregroundStyle(Ink.live)
                  }
                }
              }
            }
          }.listRowBackground(Ink.raised)
        }
      }
      .scrollContentBackground(.hidden).background(Ink.card)
      .scrollDismissesKeyboard(.interactively)
      .navigationTitle(line.record.text("short", line.record.text("title")))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button(saving ? "保存中…" : "保存") { save() }
            .fontWeight(.semibold).disabled(saving)
        }
      }
      .onAppear {
        selectedDate = SprintDayUtil.parseDate(max(startDay, maxDay)) ?? Date()
        loadForChosenDay()
      }
    }
    .studioSheet()
    .environment(\.timeZone, TimeZone(secondsFromGMT: 0)!)
  }

  private func loadForChosenDay() {
    let existing = studio.all("sprintEntry").first {
      !$0.deleted && $0.text("lineId") == line.id && $0.text("day") == chosenDay
    }
    original = existing
    originalUnit = SprintRules.unit(line.record)
    if let existing {
      amountText = SprintDayUtil.editNumber(existing.number("amount"))
      note = existing.text("note")
    } else {
      amountText = ""
      note = ""
    }
  }

  private func save() {
    error = ""
    guard originalUnit == SprintRules.unit(line.record) else {
      error = "这条副线的单位已变化，草稿已保留。请核对后重新打开。"
      return
    }
    let trimmed = amountText.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let value = Double(trimmed), value.isFinite, value >= 0 else {
      error = "请输入大于等于 0 的数值（支持小数）。"
      return
    }
    guard chosenDay >= startDay && chosenDay <= view.sprint.text("endDay") else {
      error = "记录日期超出本期周期范围。"
      return
    }
    guard chosenDay <= todayDay else {
      error = "不能提前填写未来日期的记录。"
      return
    }
    saving = true
    Task {
      defer { saving = false }
      let existing = studio.all("sprintEntry").first {
        !$0.deleted && $0.text("lineId") == line.id && $0.text("day") == chosenDay
      }
      guard existing?.id == original?.id, existing?.data == original?.data else {
        error = "这天的记录已变化，草稿已保留。请核对最新记录后重新打开。"
        return
      }
      var data = existing?.data ?? ["lineId": .string(line.id), "day": .string(chosenDay)]
      data["recordedUnit"] = .string(SprintRules.unit(line.record))
      data["amount"] = .number(value)
      let cleanNote = note.trimmingCharacters(in: .whitespacesAndNewlines)
      data["note"] = cleanNote.isEmpty ? .null : .string(cleanNote)
      let saved: String?
      if let existing {
        saved = await studio.save("sprintEntry", data, id: existing.id, editBase: existing)
      } else {
        saved = await studio.save("sprintEntry", data)
      }
      if saved != nil {
        dismiss()
      } else {
        error = SprintDayUtil.friendlyError(studio.error)
      }
    }
  }
}

// MARK: - Plan Editor Sheet (Main Stages/Nodes + Side Lines + Sprint Meta)

private struct SprintEditorSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss

  let initialTab: Int
  let view: SprintRules.ViewData
  let domains: [Record]
  var onDeletedSprint: () -> Void

  @State private var confirmPlanDeletion = false
  @State private var pendingEntry: Record?
  @State private var tab = 0
  @State private var error = ""
  @State private var notice = ""

  // Meta fields
  @State private var name = ""
  @State private var goal = ""
  @State private var why = ""
  @State private var startDate = Date()
  @State private var endDate = Date()
  @State private var sprintDomains: Set<String> = []

  // Main line & Stage / Node add
  @State private var mainTitle = ""
  @State private var mainWeight = "70"
  @State private var mainDomainID = ""
  @State private var newStageTitle = ""
  @State private var newStageNote = ""
  @State private var newNodeStageID = ""
  @State private var newNodeTitle = ""
  @State private var newNodeDay = "1"
  @State private var newNodeMeta = ""

  // Inline edit node / stage
  @State private var editingNode: Record? = nil
  @State private var editingStage: Record? = nil

  // Side line form
  @State private var editingSide: Record? = nil
  @State private var sideTitle = ""
  @State private var sideUnit = "页"
  @State private var sideDaily = "1"
  @State private var sideTotal = "42"
  @State private var sideWeight = "10"
  @State private var sideDomainID = ""

  private var mainLine: SprintRules.Line? {
    view.lines.first { $0.record.text("kind") == "main" }
  }
  private var sideLines: [SprintRules.Line] {
    view.lines.filter { $0.record.text("kind") == "quantity" }
  }
  private var hasCompletedNodes: Bool {
    mainLine?.nodes.contains { $0.data["completedDay"]?.numberValue != nil } ?? false
  }

  var body: some View {
    NavigationStack {
      VStack(spacing: 0) {
        Picker("模块", selection: $tab) {
          Text("主线节点").tag(0)
          Text("副线").tag(1)
          Text("整期设置").tag(2)
        }
        .pickerStyle(.segmented)
        .padding(.horizontal, 16).padding(.vertical, 8)

        Form {
          if !error.isEmpty {
            Section { Text(error).font(Ink.meta).foregroundStyle(Ink.danger) }
              .listRowBackground(Ink.raised)
          }
          if !notice.isEmpty {
            Section { Text(notice).font(Ink.meta).foregroundStyle(Ink.live) }
              .listRowBackground(Ink.raised)
          }

          if tab == 0 {
            mainTabContent
          } else if tab == 1 {
            sidesTabContent
          } else {
            metaTabContent
          }
        }
        .buttonStyle(.borderless)
        .scrollContentBackground(.hidden).background(Ink.card)
      .scrollDismissesKeyboard(.interactively)
      }
      .background(Ink.card)
      .confirmationDialog("确定把本期及空主线、空阶段一起移入回收站？", isPresented: $confirmPlanDeletion, titleVisibility: .visible) {
        Button("删除空 Sprint", role: .destructive) { deleteSprint() }
      }
      .alert(item: $pendingEntry) { entry in
        Alert(title: Text("删除 \(entry.text("day")) 的打卡？"),
          primaryButton: .destructive(Text("移入回收站")) { deleteRecord(entry) },
          secondaryButton: .cancel(Text("取消")))
      }
      .navigationTitle("调整线路").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } }
      }
      .onAppear {
        tab = initialTab
        hydrate()
      }
      .sheet(item: $editingNode) { node in
        if let main = mainLine {
          SprintNodeEditSheet(node: node, stages: main.stages, totalDays: view.totalDays)
        }
      }
      .sheet(item: $editingStage) { stage in
        SprintStageEditSheet(stage: stage)
      }
    }
    .studioSheet()
    .environment(\.timeZone, TimeZone(secondsFromGMT: 0)!)
  }

  // MARK: Tab 0 - Main Stages & Nodes

  @ViewBuilder
  private var mainTabContent: some View {
    if let main = mainLine {
      let nodesByStage = Dictionary(grouping: main.nodes) { $0.text("stageId") }

      Section("主线设置") {
        TextField("主线名称", text: $mainTitle)
        HStack {
          Text("权重")
          Spacer()
          TextField("70", text: $mainWeight).keyboardType(.decimalPad).multilineTextAlignment(.trailing)
        }
        Picker("关联领域", selection: $mainDomainID) {
          Text("不绑定").tag("")
          ForEach(domains) { d in Text(d.text("name")).tag(d.id) }
        }
        Button("保存主线设置") { saveMainLine(main.record) }
      }.listRowBackground(Ink.raised)

      Section("添加节点") {
        if !main.stages.isEmpty {
          Picker("所属阶段", selection: $newNodeStageID) {
            ForEach(main.stages) { st in Text(st.text("title")).tag(st.id) }
          }
          TextField("节点标题", text: $newNodeTitle)
          HStack {
            Text("计划第几天（1–\(view.totalDays)）")
            Spacer()
            TextField("1", text: $newNodeDay).keyboardType(.numberPad).multilineTextAlignment(.trailing)
          }
          TextField("补充说明（可选）", text: $newNodeMeta)
          Button("加入主线") { addNode(main: main, nodesByStage: nodesByStage) }
            .disabled(newNodeTitle.trimmingCharacters(in: .whitespaces).isEmpty)
        } else {
          Text("请先在下方添加一个阶段。").font(Ink.meta).foregroundStyle(Ink.text3)
        }
      }.listRowBackground(Ink.raised)

      ForEach(Array(main.stages.enumerated()), id: \.element.id) { sIdx, stage in
        let stageNodes = nodesByStage[stage.id] ?? []
        Section {
          HStack {
            VStack(alignment: .leading, spacing: 2) {
              Text(stage.text("title")).font(Ink.title)
              let note = stage.text("note")
              if !note.isEmpty { Text(note).font(Ink.micro).foregroundStyle(Ink.text3) }
            }
            Spacer()
            Menu {
              Button("上移", systemImage: "arrow.up") { moveStage(main.stages, at: sIdx, delta: -1) }
                .disabled(sIdx == 0)
              Button("下移", systemImage: "arrow.down") { moveStage(main.stages, at: sIdx, delta: 1) }
                .disabled(sIdx == main.stages.count - 1)
              Button("改名", systemImage: "pencil") { editingStage = stage }
              Button("删除阶段", systemImage: "trash", role: .destructive) {
                deleteStage(stage, nodeCount: stageNodes.count)
              }
            } label: {
              Image(systemName: "ellipsis.circle")
                .font(.system(size: 18))
                .foregroundStyle(Ink.text2)
                .frame(width: 34, height: 34)
                .contentShape(Rectangle())
            }
          }

          if stageNodes.isEmpty {
            Text("空阶段，请在上方添加真实任务。").font(Ink.meta).foregroundStyle(Ink.text3)
          } else {
            ForEach(Array(stageNodes.enumerated()), id: \.element.id) { nIdx, node in
              HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                  Text(node.text("title")).font(Ink.row).lineLimit(2)
                  Text("第 \(Int(node.number("planDay")) + 1) 天\(node.text("meta").isEmpty ? "" : " · \(node.text("meta"))")")
                    .font(Ink.micro.monospacedDigit()).foregroundStyle(Ink.text3)
                }
                Spacer()
                Menu {
                  Button("上移", systemImage: "arrow.up") { moveNode(stageNodes, at: nIdx, delta: -1) }
                    .disabled(nIdx == 0)
                  Button("下移", systemImage: "arrow.down") { moveNode(stageNodes, at: nIdx, delta: 1) }
                    .disabled(nIdx == stageNodes.count - 1)
                  Button("编辑节点", systemImage: "pencil") { editingNode = node }
                  Button("删除节点", systemImage: "trash", role: .destructive) { deleteRecord(node) }
                } label: {
                  Image(systemName: "ellipsis.circle")
                    .font(.system(size: 18))
                    .foregroundStyle(Ink.text2)
                    .frame(width: 34, height: 34)
                    .contentShape(Rectangle())
                }
              }
            }
          }
        }.listRowBackground(Ink.raised)
      }

      Section("新增阶段") {
        TextField("阶段名称", text: $newStageTitle)
        TextField("阶段说明（可选）", text: $newStageNote)
        Button("添加阶段") { addStage(lineID: main.id, order: SprintDayUtil.nextOrder(main.stages)) }
          .disabled(newStageTitle.trimmingCharacters(in: .whitespaces).isEmpty)
      }.listRowBackground(Ink.raised)
    } else {
      Section {
        Text("本期暂无主线，请返回主页面补建主线。").font(Ink.meta).foregroundStyle(Ink.text2)
      }.listRowBackground(Ink.raised)
    }
  }

  // MARK: Tab 1 - Side Lines

  @ViewBuilder
  private var sidesTabContent: some View {
    let unitLocked: Bool = {
      guard let editing = editingSide else { return false }
      return studio.all("sprintEntry").contains { !$0.deleted && $0.text("lineId") == editing.id }
    }()
    Section(editingSide == nil ? "新增每日定量副线" : "编辑副线") {
      TextField("副线名称（同步作为短名）", text: $sideTitle)
      TextField("单位（如：页 / 分钟 / 词）", text: $sideUnit)
        .disabled(unitLocked)
      if unitLocked {
        Text("这条副线已有打卡记录，单位已锁定；更换单位请新建副线。")
          .font(Ink.micro).foregroundStyle(Ink.text3)
      }
      HStack {
        Text("每日定量")
        Spacer()
        TextField("1", text: $sideDaily).keyboardType(.decimalPad).multilineTextAlignment(.trailing)
      }
      HStack {
        Text("总目标量")
        Spacer()
        TextField("42", text: $sideTotal).keyboardType(.decimalPad).multilineTextAlignment(.trailing)
      }
      HStack {
        Text("权重")
        Spacer()
        TextField("10", text: $sideWeight).keyboardType(.decimalPad).multilineTextAlignment(.trailing)
      }
      Picker("关联领域", selection: $sideDomainID) {
        Text("不绑定").tag("")
        ForEach(domains) { d in Text(d.text("name")).tag(d.id) }
      }
      HStack {
        Button(editingSide == nil ? "添加副线" : "保存修改") { saveSide() }
        if editingSide != nil {
          Spacer()
          Button("取消编辑") { resetSideForm() }.foregroundStyle(Ink.text2)
        }
      }
    }.listRowBackground(Ink.raised)

    if !sideLines.isEmpty {
      Section("已有副线（\(sideLines.count)）") {
        ForEach(Array(sideLines.enumerated()), id: \.element.id) { idx, line in
          let liveEntries = studio.all("sprintEntry").filter {
            !$0.deleted && $0.text("lineId") == line.id
          }
          HStack {
            VStack(alignment: .leading, spacing: 2) {
              Text(line.record.text("title")).font(Ink.row)
              Text(
                "每日 \(SprintDayUtil.formatNumber(line.record.number("daily"))) · 总量 \(SprintDayUtil.formatNumber(line.total)) \(SprintRules.unit(line.record)) · 打卡 \(liveEntries.count) 天"
              )
              .font(Ink.micro).foregroundStyle(Ink.text3)
            }
            Spacer()
            Menu {
              Button("上移", systemImage: "arrow.up") { moveSide(idx: idx, delta: -1) }
                .disabled(idx == 0)
              Button("下移", systemImage: "arrow.down") { moveSide(idx: idx, delta: 1) }
                .disabled(idx == sideLines.count - 1)
              Button("编辑副线", systemImage: "pencil") { startEditSide(line.record) }
              Button("删除副线", systemImage: "trash", role: .destructive) {
                deleteSide(line.record, entryCount: liveEntries.count)
              }
            } label: {
              Image(systemName: "ellipsis.circle")
                .font(.system(size: 18))
                .foregroundStyle(Ink.text2)
                .frame(width: 34, height: 34)
                .contentShape(Rectangle())
            }
          }
          if line.plannedShortfall > 0 {
            Text("每天只做保底还差 \(SprintDayUtil.formatNumber(line.plannedShortfall)) \(SprintRules.unit(line.record))，按期完成需日均约 \(SprintDayUtil.formatAverage(line.requiredAverage))。")
              .font(Ink.micro.monospacedDigit()).foregroundStyle(Ink.text2)
          }
          if !liveEntries.isEmpty {
            DisclosureGroup("管理打卡记录") {
              ForEach(liveEntries.sorted { $0.text("day") > $1.text("day") }) { entry in
                HStack {
                  Text(entry.text("day"))
                  Text(SprintDayUtil.formatNumber(entry.number("amount")))
                  Spacer()
                  Button("删除", role: .destructive) { pendingEntry = entry }
                }
              }
            }
          }
        }
      }.listRowBackground(Ink.raised)
    }
  }

  // MARK: Tab 2 - Sprint Meta

  @ViewBuilder
  private var metaTabContent: some View {
    let startStr = SprintDayUtil.dayFromPickerDate(startDate)
    let endStr = SprintDayUtil.dayFromPickerDate(endDate)
    let span = SprintDayUtil.daysBetween(startStr, endStr) + 1

    Section("整期信息") {
      TextField("名称", text: $name)
      TextField("阶段目标", text: $goal, axis: .vertical).lineLimit(3...6)
      TextField("初衷（可选）", text: $why, axis: .vertical).lineLimit(1...3)
      DatePicker("发车日", selection: $startDate, displayedComponents: .date)
        .disabled(hasCompletedNodes)
      if hasCompletedNodes {
        Text("已有完成节点，发车日已锁定；如需移动请先撤销完成。").font(Ink.micro).foregroundStyle(Ink.text3)
      }
      DatePicker("截止日", selection: $endDate, displayedComponents: .date)
      HStack {
        Text("周期天数")
        Spacer()
        Text("共 \(span) 天").monospacedDigit()
          .foregroundStyle((21...42).contains(span) ? Ink.text2 : Ink.danger)
      }
      Button("保存整期设置") { saveMeta(startStr: startStr, endStr: endStr, span: span) }
    }.listRowBackground(Ink.raised)

    if !domains.isEmpty {
      Section("关联领域") {
        ForEach(domains) { d in
          let on = sprintDomains.contains(d.id)
          Button {
            if on { sprintDomains.remove(d.id) } else { sprintDomains.insert(d.id) }
          } label: {
            HStack {
              Text(d.text("name")).foregroundStyle(Ink.text)
              Spacer()
              Image(systemName: on ? "checkmark.circle.fill" : "circle")
                .foregroundStyle(on ? Ink.live : Ink.text3)
            }
          }
        }
      }.listRowBackground(Ink.raised)
    }

    Section("删除空 Sprint") {
      Button("删除本期", role: .destructive) { confirmPlanDeletion = true }
      Text("没有节点和副线时，空主线与空阶段会一同移入回收站。长期记录建议优先使用「复盘 / 结束」保留历史。")
        .font(Ink.micro).foregroundStyle(Ink.text3)
    }.listRowBackground(Ink.raised)
  }

  // MARK: Editor Actions

  private func hydrate() {
    let sp = view.sprint
    name = sp.text("name")
    goal = sp.text("goal")
    why = sp.text("why")
    startDate = SprintDayUtil.parseDate(sp.text("startDay")) ?? Date()
    endDate = SprintDayUtil.parseDate(sp.text("endDay")) ?? Date()
    sprintDomains = Set(sp.data["domains"]?.strings ?? [])
    if let main = mainLine {
      mainTitle = main.record.text("title")
      mainWeight = SprintDayUtil.editNumber(main.record.number("weight"))
      mainDomainID = main.record.text("domainId")
      if newNodeStageID.isEmpty { newNodeStageID = main.stages.first?.id ?? "" }
    }
    newNodeDay = "\(min(view.totalDays, max(1, view.todayIndex + 1)))"
  }

  private func saveMeta(startStr: String, endStr: String, span: Int) {
    error = ""; notice = ""
    guard !name.trimmingCharacters(in: .whitespaces).isEmpty,
      !goal.trimmingCharacters(in: .whitespaces).isEmpty
    else { error = "请填写名称与阶段目标。"; return }
    guard (21...42).contains(span) else { error = "周期必须为 21–42 天。"; return }
    if let issue = SprintRules.periodError(view, start: startStr, end: endStr, entries: studio.all("sprintEntry")) {
      error = SprintDayUtil.friendlyError(issue)
      return
    }
    var data = view.sprint.data
    data["name"] = .string(name.trimmingCharacters(in: .whitespacesAndNewlines))
    data["goal"] = .string(goal.trimmingCharacters(in: .whitespacesAndNewlines))
    let cleanWhy = why.trimmingCharacters(in: .whitespacesAndNewlines)
    data["why"] = cleanWhy.isEmpty ? .null : .string(cleanWhy)
    data["startDay"] = .string(startStr)
    data["endDay"] = .string(endStr)
    data["domains"] = .array(sprintDomains.sorted().map { .string($0) })
    Task {
      if await studio.save("sprint", data, id: view.sprint.id, editBase: view.sprint) != nil {
        notice = "整期设置已保存。"
      } else {
        error = SprintDayUtil.friendlyError(studio.error)
      }
    }
  }

  private func saveMainLine(_ record: Record) {
    error = ""; notice = ""
    guard let w = Double(mainWeight), w.isFinite, w >= 0,
      !mainTitle.trimmingCharacters(in: .whitespaces).isEmpty
    else { error = "请填写有效主线名称与权重。"; return }
    var data = record.data
    data["title"] = .string(mainTitle.trimmingCharacters(in: .whitespacesAndNewlines))
    data["weight"] = .number(w)
    data["domainId"] = mainDomainID.isEmpty ? .null : .string(mainDomainID)
    Task {
      if await studio.save("sprintLine", data, id: record.id, editBase: record) != nil {
        notice = "主线设置已保存。"
      } else {
        error = SprintDayUtil.friendlyError(studio.error)
      }
    }
  }

  private func addStage(lineID: String, order: Int) {
    error = ""; notice = ""
    var data: [String: JSONValue] = [
      "lineId": .string(lineID),
      "title": .string(newStageTitle.trimmingCharacters(in: .whitespacesAndNewlines)),
      "order": .number(Double(order)),
    ]
    let cleanNote = newStageNote.trimmingCharacters(in: .whitespacesAndNewlines)
    if !cleanNote.isEmpty { data["note"] = .string(cleanNote) }
    Task {
      if let id = await studio.save("sprintStage", data) {
        newStageTitle = ""; newStageNote = ""
        if newNodeStageID.isEmpty { newNodeStageID = id }
        notice = "已添加阶段。"
      } else {
        error = SprintDayUtil.friendlyError(studio.error)
      }
    }
  }

  private func addNode(main: SprintRules.Line, nodesByStage: [String: [Record]]) {
    error = ""; notice = ""
    let stageID = newNodeStageID.isEmpty ? (main.stages.first?.id ?? "") : newNodeStageID
    guard main.stages.contains(where: { $0.id == stageID }) else { error = "请先选择阶段。"; return }
    guard let dayNum = Int(newNodeDay), (1...view.totalDays).contains(dayNum) else {
      error = "计划日必须在第 1 到第 \(view.totalDays) 天之间。"
      return
    }
    var data: [String: JSONValue] = [
      "stageId": .string(stageID),
      "title": .string(newNodeTitle.trimmingCharacters(in: .whitespacesAndNewlines)),
      "planDay": .number(Double(dayNum - 1)),
      "order": .number(Double(SprintDayUtil.nextOrder(nodesByStage[stageID] ?? []))),
    ]
    let cleanMeta = newNodeMeta.trimmingCharacters(in: .whitespacesAndNewlines)
    if !cleanMeta.isEmpty { data["meta"] = .string(cleanMeta) }
    Task {
      if await studio.save("sprintNode", data) != nil {
        newNodeTitle = ""
        newNodeMeta = ""
        newNodeDay = "\(min(view.totalDays, dayNum + 1))"
        notice = "已添加节点。"
      } else {
        error = SprintDayUtil.friendlyError(studio.error)
      }
    }
  }

  private func moveStage(_ stages: [Record], at idx: Int, delta: Int) {
    let target = idx + delta
    guard stages.indices.contains(idx), stages.indices.contains(target) else { return }
    var ordered = stages
    ordered.swapAt(idx, target)
    reorder(ordered)
  }

  private func moveNode(_ nodes: [Record], at idx: Int, delta: Int) {
    let target = idx + delta
    guard nodes.indices.contains(idx), nodes.indices.contains(target) else { return }
    var ordered = nodes
    ordered.swapAt(idx, target)
    reorder(ordered)
  }

  private func moveSide(idx: Int, delta: Int) {
    let target = idx + delta
    guard sideLines.indices.contains(idx), sideLines.indices.contains(target) else { return }
    var ordered = sideLines.map(\.record)
    ordered.swapAt(idx, target)
    reorder(ordered)
  }

  private func reorder(_ ordered: [Record]) {
    error = ""; notice = ""
    let slots = ordered.map { $0.number("order") }.sorted()
    let reuse = Set(slots).count == slots.count
    let writes: [BatchWrite] = ordered.enumerated().compactMap { i, rec in
      let target = reuse ? slots[i] : Double(i)
      guard rec.number("order") != target else { return nil }
      return BatchWrite(
        type: rec.type, id: rec.id, baseVersion: rec.version, action: .patch,
        data: ["order": .number(target)]
      )
    }
    guard writes.count <= 40 else {
      error = "单批排序上限 40 项，请分段微调。"
      return
    }
    Task {
      if !(await studio.commitTogether(writes)) {
        error = SprintDayUtil.friendlyError(studio.error)
      }
    }
  }

  private func deleteStage(_ stage: Record, nodeCount: Int) {
    error = ""; notice = ""
    guard nodeCount == 0 else {
      error = "该阶段还有 \(nodeCount) 个节点，请先移走或删除节点。"
      return
    }
    deleteRecord(stage)
  }

  private func deleteSide(_ line: Record, entryCount: Int) {
    error = ""; notice = ""
    guard entryCount == 0 else {
      error = "该副线已有 \(entryCount) 条打卡记录，请先清空打卡记录后再删除。"
      return
    }
    deleteRecord(line)
  }

  private func deleteSprint() {
    error = ""; notice = ""
    guard let writes = SprintRules.emptyPlanDeletion(view) else {
      error = "请先移走或删除节点和副线，或通过「复盘 / 结束」保留历史。"
      return
    }
    guard writes.count <= 40 else { error = "空阶段过多，请先移除部分空阶段。"; return }
    Task {
      if !(await studio.commitTogether(writes)) {
        error = SprintDayUtil.friendlyError(studio.error)
      } else {
        onDeletedSprint()
        dismiss()
      }
    }
  }

  private func deleteRecord(_ rec: Record) {
    error = ""; notice = ""
    Task {
      await studio.remove(rec)
      if let err = studio.error, !err.isEmpty {
        error = SprintDayUtil.friendlyError(err)
      } else {
        if rec.id == editingSide?.id { resetSideForm() }
        if rec.id == newNodeStageID { newNodeStageID = mainLine?.stages.first { $0.id != rec.id }?.id ?? "" }
        notice = "已移入回收站。"
      }
    }
  }

  private func startEditSide(_ rec: Record) {
    editingSide = rec
    sideTitle = rec.text("title")
    sideUnit = rec.text("unit", "次")
    sideDaily = SprintDayUtil.editNumber(rec.number("daily"))
    sideTotal = SprintDayUtil.editNumber(rec.number("total"))
    sideWeight = SprintDayUtil.editNumber(rec.number("weight"))
    sideDomainID = rec.text("domainId")
  }

  private func resetSideForm() {
    editingSide = nil
    sideTitle = ""
    sideUnit = "页"
    sideDaily = "1"
    sideTotal = "42"
    sideWeight = "10"
    sideDomainID = ""
  }

  private func saveSide() {
    error = ""; notice = ""
    let cleanTitle = sideTitle.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanTitle.isEmpty,
      let daily = Double(sideDaily), daily.isFinite, daily > 0,
      let total = Double(sideTotal), total.isFinite, total > 0,
      let weight = Double(sideWeight), weight.isFinite, weight >= 0
    else {
      error = "请填写名称，并确保每日定量与总目标大于 0（支持小数）。"
      return
    }
    var cleanShort = String(cleanTitle.prefix(120))
    while cleanShort.utf16.count > 120 { cleanShort.removeLast() }
    let cleanUnit = sideUnit.trimmingCharacters(in: .whitespacesAndNewlines)
    Task {
      if let editing = editingSide {
        var data = editing.data
        data["title"] = .string(cleanTitle)
        data["short"] = .string(cleanShort)
        data["unit"] = .string(cleanUnit.isEmpty ? "次" : cleanUnit)
        data["daily"] = .number(daily)
        data["total"] = .number(total)
        data["weight"] = .number(weight)
        data["domainId"] = sideDomainID.isEmpty ? .null : .string(sideDomainID)
        if await studio.save("sprintLine", data, id: editing.id, editBase: editing) != nil {
          resetSideForm()
          notice = "副线已更新。"
        } else {
          error = SprintDayUtil.friendlyError(studio.error)
        }
      } else {
        var data: [String: JSONValue] = [
          "sprintId": .string(view.sprint.id),
          "kind": .string("quantity"),
          "title": .string(cleanTitle),
          "short": .string(cleanShort),
          "unit": .string(cleanUnit.isEmpty ? "次" : cleanUnit),
          "daily": .number(daily),
          "total": .number(total),
          "weight": .number(weight),
          "order": .number(Double(SprintDayUtil.nextOrder(sideLines.map(\.record)))),
        ]
        if !sideDomainID.isEmpty { data["domainId"] = .string(sideDomainID) }
        if await studio.save("sprintLine", data) != nil {
          resetSideForm()
          notice = "已添加副线。"
        } else {
          error = SprintDayUtil.friendlyError(studio.error)
        }
      }
    }
  }
}

private struct SprintStageEditSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  let stage: Record
  @State private var title = ""
  @State private var note = ""
  @State private var error = ""

  var body: some View {
    NavigationStack {
      Form {
        if !error.isEmpty {
          Section { Text(error).font(Ink.meta).foregroundStyle(Ink.danger) }
            .listRowBackground(Ink.raised)
        }
        Section("编辑阶段") {
          TextField("阶段名称", text: $title)
          TextField("阶段说明（可选）", text: $note)
        }.listRowBackground(Ink.raised)
      }
      .scrollContentBackground(.hidden).background(Ink.card)
      .scrollDismissesKeyboard(.interactively)
      .navigationTitle("编辑阶段").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("保存") {
            let clean = title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !clean.isEmpty else { error = "阶段名称不能为空"; return }
            var data = stage.data
            data["title"] = .string(clean)
            let cleanNote = note.trimmingCharacters(in: .whitespacesAndNewlines)
            data["note"] = cleanNote.isEmpty ? .null : .string(cleanNote)
            Task {
              if await studio.save("sprintStage", data, id: stage.id, editBase: stage) != nil {
                dismiss()
              } else {
                error = SprintDayUtil.friendlyError(studio.error)
              }
            }
          }
          .fontWeight(.semibold)
        }
      }
      .onAppear {
        title = stage.text("title")
        note = stage.text("note")
      }
    }
    .studioSheet().presentationDetents([.medium])
  }
}

private struct SprintNodeEditSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  let node: Record
  let stages: [Record]
  let totalDays: Int

  @State private var title = ""
  @State private var stageID = ""
  @State private var planDayText = "1"
  @State private var meta = ""
  @State private var error = ""

  var body: some View {
    NavigationStack {
      Form {
        if !error.isEmpty {
          Section { Text(error).font(Ink.meta).foregroundStyle(Ink.danger) }
            .listRowBackground(Ink.raised)
        }
        Section("编辑节点") {
          TextField("节点标题", text: $title, axis: .vertical).lineLimit(1...4)
          Picker("所属阶段", selection: $stageID) {
            ForEach(stages) { st in Text(st.text("title")).tag(st.id) }
          }
          HStack {
            Text("计划第几天（1–\(totalDays)）")
            Spacer()
            TextField("1", text: $planDayText).keyboardType(.numberPad).multilineTextAlignment(.trailing)
          }
          TextField("补充说明（可选）", text: $meta, axis: .vertical).lineLimit(1...4)
        }.listRowBackground(Ink.raised)
      }
      .scrollContentBackground(.hidden).background(Ink.card)
      .scrollDismissesKeyboard(.interactively)
      .navigationTitle("编辑节点").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("保存") {
            let clean = title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !clean.isEmpty, let dayNum = Int(planDayText), (1...totalDays).contains(dayNum) else {
              error = "请填写标题，且计划日需在 1 到 \(totalDays) 之间。"
              return
            }
            var data = node.data
            data["title"] = .string(clean)
            if stageID != node.text("stageId") {
              guard studio.all("sprintStage").contains(where: { $0.id == stageID && !$0.deleted }) else {
                error = "该阶段已移除，请重新选择。"
                return
              }
              let peers = studio.all("sprintNode").filter { $0.text("stageId") == stageID && !$0.deleted }
              data["order"] = .number(Double(SprintDayUtil.nextOrder(peers)))
            }
            data["stageId"] = .string(stageID)
            data["planDay"] = .number(Double(dayNum - 1))
            let cleanMeta = meta.trimmingCharacters(in: .whitespacesAndNewlines)
            data["meta"] = cleanMeta.isEmpty ? .null : .string(cleanMeta)
            Task {
              if await studio.save("sprintNode", data, id: node.id, editBase: node) != nil {
                dismiss()
              } else {
                error = SprintDayUtil.friendlyError(studio.error)
              }
            }
          }
          .fontWeight(.semibold)
        }
      }
      .onAppear {
        title = node.text("title")
        stageID = node.text("stageId")
        planDayText = "\(Int(node.number("planDay")) + 1)"
        meta = node.text("meta")
      }
    }
    .studioSheet().presentationDetents([.medium, .large])
  }
}

// MARK: - Finish & Atomic Rollover Sheet

private struct SprintFinishSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss

  let view: SprintRules.ViewData
  let day: String
  let domains: [Record]
  var onDone: (String?) -> Void

  @State private var reviewed: (id: String, version: Int, basis: String, day: String)?
  @State private var rollover = false
  @State private var result = ""
  @State private var nextName = ""
  @State private var nextGoal = ""
  @State private var nextStartDate = Date()
  @State private var nextEndDate = Date()
  @State private var saving = false
  @State private var error = ""

  private var nextStart: String { SprintDayUtil.dayFromPickerDate(nextStartDate) }
  private var nextEnd: String { SprintDayUtil.dayFromPickerDate(nextEndDate) }
  private var nextSpan: Int { SprintDayUtil.daysBetween(nextStart, nextEnd) + 1 }

  var body: some View {
    NavigationStack {
      Form {
        if !error.isEmpty {
          Section { Text(error).font(Ink.meta).foregroundStyle(Ink.danger) }
            .listRowBackground(Ink.raised)
        }
        Section("本期收口") {
          HStack {
            Text("最终进度")
            Spacer()
            Text(SprintDayUtil.percent(view.pct)).monospacedDigit()
          }
          HStack {
            Text("实际结束日")
            Spacer()
            Text(min(day, view.sprint.text("endDay"))).monospacedDigit()
          }
          TextField("复盘总结（可选，结束后仍可补写）", text: $result, axis: .vertical)
            .lineLimit(3...6)
          Toggle("同时开启下一期（原子换期）", isOn: $rollover)
        }.listRowBackground(Ink.raised)

        if rollover {
          Section("下一期计划（失败自动整体撤回）") {
            TextField("下一期名称", text: $nextName)
            TextField("下一期目标", text: $nextGoal, axis: .vertical).lineLimit(2...5)
            DatePicker("发车日", selection: $nextStartDate, displayedComponents: .date)
            DatePicker("截止日", selection: $nextEndDate, displayedComponents: .date)
            HStack {
              Text("周期")
              Spacer()
              Text("共 \(nextSpan) 天").monospacedDigit()
                .foregroundStyle((21...42).contains(nextSpan) ? Ink.text2 : Ink.danger)
            }
          }.listRowBackground(Ink.raised)
        }
      }
      .scrollContentBackground(.hidden).background(Ink.card)
      .scrollDismissesKeyboard(.interactively)
      .navigationTitle("复盘与结束").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button(saving ? "提交中…" : (rollover ? "换期" : "结束")) { submit() }
            .fontWeight(.semibold).disabled(saving)
        }
      }
      .onAppear {
        guard reviewed == nil else { return }
        reviewed = (view.sprint.id, view.sprint.version, view.reviewBasis, day)
        result = view.sprint.text("result")
        nextStartDate = SprintDayUtil.parseDate(day) ?? Date()
        nextEndDate = SprintDayUtil.parseDate(SprintDayUtil.shift(day, 41)) ?? Date()
      }
    }
    .studioSheet()
    .environment(\.timeZone, TimeZone(secondsFromGMT: 0)!)
  }

  private func submit() {
    error = ""
    guard reviewed?.id == view.sprint.id else {
      error = "当前期已更换，请核对原复盘后重新打开。"
      return
    }
    guard reviewed?.version == view.sprint.version, reviewed?.basis == view.reviewBasis, reviewed?.day == day else {
      reviewed = (view.sprint.id, view.sprint.version, view.reviewBasis, day)
      error = "本期记录或日期已更新，复盘草稿已保留。请核对最新进度后再确认。"
      return
    }
    let cleanResult = result.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let closeWrite = SprintRules.finish(view, day: day, result: cleanResult) else {
      error = "未到发车日，不能提前结束。"
      return
    }
    saving = true
    Task {
      defer { saving = false }
      if rollover {
        let cleanName = nextName.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanGoal = nextGoal.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanName.isEmpty, !cleanGoal.isEmpty, (21...42).contains(nextSpan),
          let newWrites = SprintRules.newPlan(
            name: cleanName, goal: cleanGoal, start: nextStart, end: nextEnd)
        else {
          error = "请填写下一期名称与目标，且周期为 21–42 天。"
          return
        }
        let nextID = newWrites[0].id
        if await studio.commitTogether([closeWrite] + newWrites) {
          onDone(nextID)
          dismiss()
        } else {
          error = SprintDayUtil.friendlyError(studio.error)
        }
      } else {
        if await studio.commitTogether([closeWrite]) {
          onDone(nil)
          dismiss()
        } else {
          error = SprintDayUtil.friendlyError(studio.error)
        }
      }
    }
  }
}

// MARK: - Historical Detail Sheet

private struct SprintHistoryDetailSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss

  let sprint: Record
  let rows: [Record]
  let day: String
  let now: Date
  let domainNames: [String: String]
  let canReopen: Bool
  var onReopened: (String) -> Void

  @State private var resultBase: Record?
  @State private var resultDraft = ""
  @State private var saving = false
  @State private var error = ""
  @State private var notice = ""

  private var liveRecord: Record {
    studio.all("sprint").first { $0.id == sprint.id } ?? sprint
  }

  var body: some View {
    let view = SprintRules.project(liveRecord, rows: rows, day: day, now: now)
    let closedLabel = liveRecord.data["closedDay"]?.stringValue.map(SprintDayUtil.md) ?? "未知"
    let archived = liveRecord.text("status") == "archived"

    NavigationStack {
      Page {
        if !error.isEmpty {
          Card(padding: 12) { Text(error).font(Ink.meta).foregroundStyle(Ink.danger) }
        }
        if !notice.isEmpty {
          Card(padding: 12) { Text(notice).font(Ink.meta).foregroundStyle(Ink.live) }
        }
        if let view, liveRecord.text("status") != "active" {
          Card(
            icon: "clock.arrow.circlepath",
            title: liveRecord.text("name"),
            meta: archived ? "已归档" : "已结束"
          ) {
            Text(liveRecord.text("goal")).font(Ink.meta).foregroundStyle(Ink.text2)
              .textSelection(.enabled)
            StatRow(items: [
              ("最终进度", SprintDayUtil.percent(view.pct)),
              ("应达", SprintDayUtil.percent(view.expectedPct)),
              ("实际结束", closedLabel),
            ])
            let sec = view.practiceByDay.values.reduce(0, +)
            if sec > 0 {
              Text("同期领域投入 \(SprintDayUtil.duration(sec)) · 各期不可直接相加").font(Ink.micro).foregroundStyle(Ink.text3)
            }
            Text(liveRecord.data["closedDay"] == nil
              ? "旧记录缺少实际结束日，按计划范围展示已有记录。" : "完成记录统计至实际结束日。")
              .font(Ink.micro).foregroundStyle(Ink.text3)
          }

          ForEach(view.lines) { line in
            let isMain = line.record.text("kind") == "main"
            let unit = isMain ? "站" : SprintRules.unit(line.record)
            Card(
              title: isMain ? "主线 · \(line.record.text("title"))" : line.record.text("short", line.record.text("title")),
              meta: "\(SprintDayUtil.formatNumber(line.done)) / \(SprintDayUtil.formatNumber(line.total)) \(unit) · \(SprintDayUtil.percent(line.pct))"
            ) {
              Meter(value: line.pct, marker: line.expectedPct, tint: Ink.text, height: 4)
              if isMain {
                let nodesByStage = Dictionary(grouping: line.nodes) { $0.text("stageId") }
                ForEach(line.stages) { st in
                  let nodes = nodesByStage[st.id] ?? []
                  Text(st.text("title")).font(Ink.micro).foregroundStyle(Ink.text3).padding(.top, 4)
                  ForEach(nodes) { node in
                    let done = SprintRules.completed(node, through: view.todayIndex)
                    HStack(spacing: 8) {
                      Image(systemName: done ? "checkmark.circle.fill" : "circle")
                        .font(.system(size: 14))
                        .foregroundStyle(done ? Ink.live : Ink.text3)
                      Text(node.text("title")).font(Ink.meta)
                        .foregroundStyle(done ? Ink.text3 : Ink.text)
                      Spacer()
                    }
                  }
                }
              }
            }
          }

          Card(title: "复盘总结") {
            if let base = resultBase, base.text("result") != liveRecord.text("result") {
              Text("最新复盘为「\(liveRecord.text("result", "空"))」。请保留下方需要的文字。")
                .font(Ink.meta).foregroundStyle(Ink.text2)
                .textSelection(.enabled)
              Button("已对照，继续编辑") {
                resultBase = liveRecord
                error = ""
              }.buttonStyle(PillStyle(compact: true))
            }
            if !liveRecord.text("result").isEmpty {
              Text(liveRecord.text("result"))
                .font(Ink.meta).foregroundStyle(Ink.text2)
                .textSelection(.enabled)
            }
            TextField("补充或修改复盘…", text: $resultDraft, axis: .vertical)
              .lineLimit(3...6)
              .font(Ink.body)
              .padding(10)
              .background(Ink.raised, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            HStack(spacing: 8) {
              Button("保存复盘") { saveResult() }
                .buttonStyle(PillStyle(prominent: true, compact: true))
                .disabled(saving)
              Button(archived ? "取消归档" : "归档") { toggleArchive(archived: archived) }
                .buttonStyle(PillStyle(compact: true))
                .disabled(saving)
              if canReopen {
                Button("重新打开") { reopen() }
                  .buttonStyle(PillStyle(compact: true))
                  .disabled(saving)
              }
            }
          }
        } else {
          Card {
            Text("本期状态已变化，请同步后重新核对。").font(Ink.meta).foregroundStyle(Ink.danger)
            if !resultDraft.isEmpty { Text(resultDraft).textSelection(.enabled) }
          }
        }
      }
      .navigationTitle("往期详情").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) { Button("关闭") { dismiss() } }
      }
      .onAppear {
        guard resultBase == nil else { return }
        resultBase = liveRecord
        resultDraft = liveRecord.text("result")
      }
    }
    .studioSheet()
    .environment(\.timeZone, TimeZone(secondsFromGMT: 0)!)
  }

  private func saveResult() {
    guard let base = resultBase, base.text("result") == liveRecord.text("result") else {
      error = "另一台设备已修改这篇复盘，草稿已保留。请对照最新内容再保存。"
      return
    }
    error = ""; notice = ""; saving = true
    var data = base.data
    let clean = resultDraft.trimmingCharacters(in: .whitespacesAndNewlines)
    data["result"] = clean.isEmpty ? .null : .string(clean)
    Task {
      defer { saving = false }
      if await studio.save("sprint", data, id: base.id, editBase: base) != nil {
        var saved = base
        saved.data["result"] = clean.isEmpty ? nil : .string(clean)
        resultBase = saved
        notice = "复盘总结已保存。"
      } else {
        error = SprintDayUtil.friendlyError(studio.error)
      }
    }
  }

  private func toggleArchive(archived: Bool) {
    error = ""; notice = ""; saving = true
    var data = liveRecord.data
    data["status"] = .string(archived ? "completed" : "archived")
    Task {
      defer { saving = false }
      if await studio.save("sprint", data, id: liveRecord.id, editBase: liveRecord) != nil {
        notice = archived ? "已取消归档。" : "已归档。"
      } else {
        error = SprintDayUtil.friendlyError(studio.error)
      }
    }
  }

  private func reopen() {
    guard canReopen else { return }
    error = ""; notice = ""; saving = true
    var data = liveRecord.data
    data["status"] = .string("active")
    data["closedDay"] = .null
    data["closeBasis"] = .null
    Task {
      defer { saving = false }
      if await studio.save("sprint", data, id: liveRecord.id, editBase: liveRecord) != nil {
        onReopened(liveRecord.id)
      } else {
        error = SprintDayUtil.friendlyError(studio.error)
      }
    }
  }
}

// MARK: - Helpers

private enum SprintPhase {
  case upcoming, running, expired, closed
  static func resolve(status: String, start: String, end: String, day: String) -> SprintPhase {
    if status != "active" { return .closed }
    if day < start { return .upcoming }
    if day > end { return .expired }
    return .running
  }
}

private enum SprintDayUtil {
  static func nextOrder(_ records: [Record]) -> Int {
    min(10000, Int(records.map { $0.number("order") }.max() ?? -1) + 1)
  }

  private static let utcCalendar: Calendar = {
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = TimeZone(secondsFromGMT: 0) ?? .current
    return cal
  }()

  static func parseDate(_ day: String) -> Date? {
    let parts = day.split(separator: "-")
    guard parts.count == 3,
      let y = Int(parts[0]), let m = Int(parts[1]), let d = Int(parts[2])
    else { return nil }
    return utcCalendar.date(from: DateComponents(year: y, month: m, day: d, hour: 12))
  }

  static func formatDate(_ date: Date) -> String {
    let c = utcCalendar.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", c.year ?? 2026, c.month ?? 1, c.day ?? 1)
  }

  static func daysBetween(_ a: String, _ b: String) -> Int {
    guard let da = parseDate(a), let db = parseDate(b) else { return 0 }
    return Int((db.timeIntervalSince(da) / 86_400).rounded())
  }

  static func shift(_ day: String, _ delta: Int) -> String {
    guard let d = parseDate(day) else { return day }
    return formatDate(d.addingTimeInterval(Double(delta) * 86_400))
  }

  static func dayFromPickerDate(_ date: Date) -> String {
    formatDate(date)
  }

  static func md(_ day: String) -> String {
    day.count >= 10 ? String(day.dropFirst(5)).replacingOccurrences(of: "-", with: "/") : day
  }

  static func weekday(_ day: String) -> String {
    guard let d = parseDate(day) else { return "" }
    let w = utcCalendar.component(.weekday, from: d) // 1=Sun .. 7=Sat
    let names = ["", "周日", "周一", "周二", "周三", "周四", "周五", "周六"]
    return w >= 1 && w < names.count ? names[w] : ""
  }

  static func duration(_ seconds: Double) -> String {
    let mins = Int((max(0, seconds) / 60).rounded())
    if mins < 60 { return "\(mins)m" }
    let h = mins / 60
    let m = mins % 60
    return m == 0 ? "\(h)h" : "\(h)h \(String(format: "%02d", m))m"
  }

  static func durationCompact(_ seconds: Double) -> String {
    let mins = Int((max(0, seconds) / 60).rounded())
    if mins < 60 { return "\(mins)m" }
    let h = mins / 60
    let m = mins % 60
    return m == 0 ? "\(h)h" : "\(h)h\(String(format: "%02d", m))m"
  }

  static func compactPos(_ value: Double, unit: String) -> String {
    if unit == "页" { return "p.\(formatNumber(value))" }
    if unit == "分钟" { return durationCompact(value * 60) }
    return "\(formatNumber(value))\(unit)"
  }

  static func formatAverage(_ value: Double) -> String {
    if let exact = Int(exactly: value) { return String(exact) }
    let s = String(format: "%.2f", value)
    if s.hasSuffix(".00") { return String(s.dropLast(3)) }
    if s.hasSuffix("0") { return String(s.dropLast()) }
    return s
  }

  static func sideMilestones(_ line: SprintRules.Line) -> [(value: Double, label: String)] {
    let values = line.record.data["milestoneValues"]?.strings ?? []
    let labels = line.record.data["milestoneLabels"]?.strings ?? []
    if !values.isEmpty && values.count == labels.count {
      return zip(values, labels).compactMap { raw, label in
        guard let v = Double(raw.trimmingCharacters(in: .whitespacesAndNewlines)), v.isFinite else {
          return nil
        }
        return (v, label)
      }
    }
    guard line.total > 0 else { return [] }
    let unit = SprintRules.unit(line.record)
    return [0.25, 0.5, 0.75].map { frac in
      let v = line.total * frac
      let label: String = {
        if unit == "分钟" && v >= 60 {
          let h = v / 60
          return h.rounded() == h ? "\(Int(h))h" : String(format: "%.1fh", h)
        }
        if v >= 10 { return String(Int(v.rounded())) }
        return formatAverage(v)
      }()
      return (v, label)
    }
  }

  static func editNumber(_ value: Double) -> String {
    if let integer = Int(exactly: value) { return String(integer) }
    return String(value)
  }

  static func formatNumber(_ value: Double) -> String { editNumber(value) }

  static func percent(_ ratio: Double) -> String {
    let value = Int((ratio * 100).rounded())
    if ratio > 0 && value == 0 { return "<1%" }
    if ratio < 1 && value == 100 { return ">99%" }
    return "\(value)%"
  }

  static func smartStep(daily: Double, unit: String) -> Double {
    if daily < 1 { return daily <= 0.5 ? 0.1 : 0.5 }
    if unit == "分钟" && daily >= 15 { return 5 }
    if daily >= 40 { return 10 }
    if daily >= 10 { return 5 }
    return 1
  }

  static func badgeLetter(_ text: String) -> String {
    let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let first = clean.first else { return "副" }
    return String(first).uppercased()
  }

  static func friendlyError(_ raw: String?) -> String {
    SprintRules.errorMessage(raw)
  }
}
