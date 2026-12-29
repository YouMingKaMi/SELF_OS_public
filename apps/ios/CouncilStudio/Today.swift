import CouncilCore
import SwiftUI

enum TodayCard: String, CaseIterable, Identifiable {
  case focus, schedule, now, chronicle, pair, tasks, next, habits, days, metrics
  var id: String { rawValue }
  var name: String {
    switch self {
    case .focus: "当下焦点"
    case .schedule: "今日时间线"
    case .now: "此刻推进"
    case .chronicle: "今天发生的事"
    case .pair: "花销与积累"
    case .tasks: "今日待办"
    case .next: "接下来"
    case .habits: "习惯"
    case .days: "重要日子"
    case .metrics: "每日指标"
    }
  }
}

enum Capture: String, Identifiable {
  case chronicle, idea, raw, expense, task, event
  var id: String { rawValue }
}

struct TodayScreen: View {
  @Environment(Studio.self) private var studio
  let today: String
  var onOpen: (Feature) -> Void = { _ in }
  var onOpenTodayTasks: (() -> Void)? = nil
  @AppStorage("studio-today-cards") private var layout = TodayCard.allCases.map(\.rawValue).joined(
    separator: ",")
  @AppStorage("studio-today-cards-focus-schedule-v1") private var migratedCards = false
  @State private var capture: Capture?
  @State private var arranging = false
  var cards: [TodayCard] {
    layout.split(separator: ",")
      .compactMap { TodayCard(rawValue: String($0)) }
      .filter { isCardEnabled($0) }
  }
  private func isCardEnabled(_ card: TodayCard) -> Bool {
    switch card {
    case .focus: studio.isFeatureEnabled(.focus)
    case .schedule: studio.isFeatureEnabled(.schedule)
    default: true
    }
  }
  var body: some View {
    Page {
      header
      ForEach(cards) { card in
        Group {
        switch card {
        case .focus: TodayFocusCard(onOpen: { onOpen(.focus) })
        case .schedule: TodayScheduleCard(today: today, onOpen: { onOpen(.schedule) })
        case .now: NowCard(onOpen: { onOpen(.practice) })
        case .chronicle: ChronicleCard(today: today, capture: $capture, onOpen: { onOpen(.chronicle) })
        case .pair: PairCards(today: today, capture: $capture, onOpen: onOpen)
        case .tasks: TodayTasksCard(today: today, capture: $capture, onOpen: onOpenTodayTasks ?? { onOpen(.tasks) })
        case .next: NextTasksCard(today: today, capture: $capture, onOpen: { onOpen(.tasks) })
        case .habits: TodayHabitsCard(today: today, onOpen: { onOpen(.habits) })
        case .days: TodayDaysCard(today: today, onOpen: { onOpen(.days) })
        case .metrics: TodayMetricsCard(today: today, onOpen: { onOpen(.metrics) })
        }
        }.id(card.rawValue)
      }
    }
    .refreshable { await studio.sync() }
    .onAppear {
      guard !migratedCards else { return }
      migratedCards = true
      var list = layout.split(separator: ",").map(String.init)
      for key in ["schedule", "focus"] where !list.contains(key) {
        list.insert(key, at: 0)
      }
      layout = list.joined(separator: ",")
    }
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) {
        Button {
          arranging = true
        } label: {
          Image(systemName: "slider.horizontal.3")
        }.accessibilityLabel("调整首页")
      }
      ToolbarItem(placement: .topBarTrailing) {
        Menu {
          if studio.isFeatureEnabled(.schedule) {
            Button("添加日程", systemImage: "calendar.badge.plus") { capture = .event }
          }
          Button("记一件事", systemImage: "book.closed") { capture = .chronicle }
          Button("记一笔花销", systemImage: "creditcard") { capture = .expense }
          Button("添加任务", systemImage: "checklist") { capture = .task }
          Button("暂存想法", systemImage: "lightbulb") { capture = .idea }
          Button("收集原料", systemImage: "tray.and.arrow.down") { capture = .raw }
        } label: {
          Image(systemName: "plus")
        }.accessibilityLabel("快速记录")
      }
    }
    .toolbarBackground(Ink.bg, for: .navigationBar)
    .sheet(item: $capture) { kind in
      switch kind {
      case .expense: ExpenseSheet(record: nil)
      case .task: TaskSheet(record: nil)
      case .event: CalendarEventEditorSheet(initialDay: today, initialStartTime: nil, editingOccurrence: nil)
      case .chronicle: QuickNoteSheet(kind: .chronicle)
      case .idea: QuickNoteSheet(kind: .idea)
      case .raw: QuickNoteSheet(kind: .raw)
      }
    }
    .sheet(isPresented: $arranging) { ArrangeSheet(layout: $layout) }
  }
  var header: some View {
    HStack(alignment: .lastTextBaseline, spacing: 8) {
      VStack(alignment: .leading, spacing: 2) {
        Text(Day.short(today)).font(Ink.display).monospacedDigit().foregroundStyle(Ink.text)
          .lineLimit(1).minimumScaleFactor(0.82)
        Text("周" + Day.weekday(today) + (studio.isBetaMode ? " · 测试版" : " · 今天，也在慢慢向前")).font(Ink.meta)
          .foregroundStyle(studio.isBetaMode ? Ink.amber : Ink.text3)
          .lineLimit(1).minimumScaleFactor(0.85)
      }
      Spacer(minLength: 6)
      SyncBadge().fixedSize(horizontal: true, vertical: false)
    }.padding(.horizontal, 4).padding(.bottom, 6)
  }
}

struct SyncBadge: View {
  @Environment(Studio.self) private var studio
  var body: some View {
    Button {
      Task { await studio.sync() }
    } label: {
      HStack(spacing: 5) {
        Image(systemName: studio.syncState.symbol)
          .symbolEffect(.rotate, isActive: studio.syncState == .syncing)
        Text(studio.syncState.label).lineLimit(1).minimumScaleFactor(0.85)
      }.font(.system(size: 12)).foregroundStyle(
        (studio.syncState == .attention || studio.syncState == .unauthorized || studio.syncState == .upgradeRequired) ? Ink.amber : Ink.text3)
        .padding(.vertical, 8).padding(.leading, 8).contentShape(Rectangle())
    }.buttonStyle(.plain)
  }
}

// MARK: - Now

/// Card with a background tap-to-open surface so inner buttons and menus never fight an outer NavigationLink.
private struct OpenableCard<Content: View>: View {
  var icon: String? = nil
  var title: String? = nil
  var meta: String? = nil
  var chevron = false
  var padding: CGFloat = Ink.pad
  var onOpen: () -> Void
  @ViewBuilder var content: Content

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      if title != nil || meta != nil {
        Button(action: onOpen) {
          HStack(spacing: 8) {
            if let icon {
              Image(systemName: icon).font(.system(size: 14, weight: .medium))
                .foregroundStyle(Ink.text2).frame(width: 18)
            }
            if let title {
              Text(title).font(Ink.title).foregroundStyle(Ink.text)
                .multilineTextAlignment(.leading).lineLimit(2)
            }
            Spacer(minLength: 8)
            if let meta {
              Text(meta).font(Ink.meta).foregroundStyle(Ink.text3).monospacedDigit()
                .lineLimit(1).minimumScaleFactor(0.8).layoutPriority(1)
            }
            if chevron {
              Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Ink.text3)
            }
          }
          .padding(.vertical, 2)
          .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
      }
      content
    }
    .padding(padding)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background {
      RoundedRectangle(cornerRadius: Ink.radius, style: .continuous)
        .fill(Ink.card)
        .contentShape(RoundedRectangle(cornerRadius: Ink.radius, style: .continuous))
        .onTapGesture(perform: onOpen)
    }
  }
}

struct NowCard: View {
  @Environment(Studio.self) private var studio
  var onOpen: () -> Void = {}
  @AppStorage("studio-practice-pomodoro") private var pomodoro = false
  var domains: [Record] { studio.all("domain").sorted { $0.number("order") < $1.number("order") } }
  var matchedDomain: Record? { domains.first { $0.id == studio.homePracticeDomainId } }
  var domain: Record? { matchedDomain ?? domains.first { $0.flag("focused") } ?? domains.first }
  var activities: [Record] {
    studio.all("activity").filter { $0.text("domainId") == domain?.id && !$0.flag("archived") }
  }
  var selectedActivity: Record? {
    guard matchedDomain != nil else { return nil }
    return activities.first { $0.id == studio.homePracticeActivityId }
  }
  var body: some View {
    OpenableCard(icon: "scope", title: "此刻", meta: studio.runningSession == nil ? "准备开始" : nil, onOpen: onOpen) {
      if let session = studio.runningSession {
        LiveSession(session: session)
      } else {
        idle
      }
    }
  }
  var idle: some View {
    VStack(alignment: .leading, spacing: 14) {
      HStack(alignment: .center) {
        VStack(alignment: .leading, spacing: 8) {
          Menu {
            ForEach(domains) { d in
              Button(d.title) {
                studio.rememberHomePracticeTarget(domainId: d.id, activityId: "")
              }
            }
          } label: {
            HStack(spacing: 6) {
              Text(domain?.title ?? "添加领域").font(.system(size: 26, weight: .bold))
                .multilineTextAlignment(.leading).lineLimit(2).minimumScaleFactor(0.8)
              Image(systemName: "chevron.up.chevron.down").font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Ink.text3)
            }.foregroundStyle(Ink.text).padding(.vertical, 4).contentShape(Rectangle())
          }
          Menu {
            Button("直接推进领域") {
              if let domain {
                studio.rememberHomePracticeTarget(domainId: domain.id, activityId: "")
              }
            }
            ForEach(activities) { a in
              Button(a.title) {
                if let domain {
                  studio.rememberHomePracticeTarget(domainId: domain.id, activityId: a.id)
                }
              }
            }
          } label: {
            HStack(spacing: 4) {
              Text(selectedActivity?.title ?? "直接推进领域")
                .multilineTextAlignment(.leading).lineLimit(2)
              Image(systemName: "chevron.down").font(.system(size: 10, weight: .bold))
            }.font(Ink.meta).foregroundStyle(Ink.text2)
              .frame(minHeight: 36, alignment: .leading).contentShape(Rectangle())
          }
        }
        Spacer()
        Button {
          guard let domain else { return }
          Task {
            await studio.start(domain: domain, activity: selectedActivity, pomodoro: pomodoro)
          }
        } label: {
          Image(systemName: "play.fill").font(.system(size: 20, weight: .bold))
            .foregroundStyle(.black).frame(width: 60, height: 60).background(Ink.text, in: Circle())
            .contentShape(Circle())
        }.buttonStyle(.plain).accessibilityLabel("开始推进").disabled(domain == nil)
          .sensoryFeedback(.impact, trigger: studio.runningSession?.id)
      }
      PracticeTimerModeMenu(pomodoro: $pomodoro)
    }
  }
}

struct PracticeTimerModeMenu: View {
  @Binding var pomodoro: Bool
  var body: some View {
    Menu {
      Picker("计时模式", selection: $pomodoro) {
        Text("直接计时").tag(false)
        Text("番茄钟 · 25 分钟").tag(true)
      }
    } label: {
      Label(pomodoro ? "番茄钟 · 25 分钟" : "直接计时", systemImage: "timer")
        .font(Ink.meta).foregroundStyle(Ink.text2)
        .frame(minHeight: 36, alignment: .leading).contentShape(Rectangle())
    }.accessibilityLabel("计时模式")
  }
}

/// The running timer: amber pulse, live digits, the two actions you need with one thumb.
struct LiveSession: View {
  @Environment(Studio.self) private var studio
  let session: Record
  var running: Bool { session.text("status") == "running" }
  var pomodoro: Bool { TimeMath.isPomodoro(session) }
  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      HStack(spacing: 6) {
        Circle().fill(running ? Ink.amber : Ink.text3).frame(width: 7, height: 7)
          .symbolEffect(.pulse, isActive: running)
        Text(running ? (pomodoro ? "番茄钟" : "正在推进") : "已暂停").font(Ink.meta).foregroundStyle(Ink.text2)
          .lineLimit(1).fixedSize(horizontal: true, vertical: false)
        Text("· " + (studio.record(session.text("domainId"), in: "domain")?.title ?? ""))
          .font(Ink.meta).foregroundStyle(Ink.text3).lineLimit(1)
      }
      Text(session.title).font(.system(size: 20, weight: .semibold)).foregroundStyle(Ink.text)
        .lineLimit(2)
      HStack(alignment: .center) {
        TimelineView(.periodic(from: .now, by: 1)) { context in
          let elapsed = Clock.elapsed(session, context.date)
          let digits = Clock.digits(pomodoro ? ceil(TimeMath.pomodoroSeconds - elapsed) : elapsed)
          VStack(alignment: .leading, spacing: 2) {
            Text(digits)
              .font(.system(size: 46, weight: .medium, design: .rounded)).monospacedDigit()
              .lineLimit(1).minimumScaleFactor(0.65)
              .foregroundStyle(running ? Ink.text : Ink.text2).contentTransition(.numericText())
              .accessibilityLabel(pomodoro ? "番茄钟剩余时间" : "已用时间")
              .accessibilityValue(digits)
            if let deadline = TimeMath.pomodoroPauseDeadline(session) {
              let remaining = ceil(deadline.timeIntervalSince(context.date) - 0.001)
              Text("可暂停 " + Clock.digits(remaining)).font(Ink.meta).monospacedDigit().foregroundStyle(Ink.text2)
            }
          }
        }
        Spacer(minLength: 8)
        Menu {
          Button(pomodoro ? "提前结束（计入总时长）" : "结束并保存", systemImage: "stop.fill") {
            Task { await studio.control(session, "finish") }
          }
          Button(pomodoro ? "废弃不计入" : "取消本次计时", systemImage: "xmark", role: .destructive) {
            Task { await studio.control(session, "cancel") }
          }
        } label: {
          Image(systemName: "ellipsis").font(.system(size: 18, weight: .bold))
            .frame(width: 48, height: 48).background(Ink.raised, in: Circle()).contentShape(Circle())
        }.accessibilityLabel("本次计时选项")
        Button {
          Task { await studio.control(session, running ? "pause" : "resume") }
        } label: {
          Image(systemName: running ? "pause.fill" : "play.fill").font(.system(size: 20, weight: .bold))
            .foregroundStyle(.black).frame(width: 60, height: 60).background(Ink.text, in: Circle()).contentShape(Circle())
        }.buttonStyle(.plain).accessibilityLabel(running ? "暂停" : "继续")
          .sensoryFeedback(.impact(weight: .medium), trigger: running)
      }.foregroundStyle(Ink.text)
    }
  }
}

// MARK: - Chronicle

struct ChronicleCard: View {
  @Environment(Studio.self) private var studio
  let today: String
  @Binding var capture: Capture?
  var onOpen: () -> Void = {}
  var lines: [Record] {
    studio.all("journal").filter { $0.text("kind") == "chronicle" && $0.text("day") == today }
      .sorted { $0.updatedAt < $1.updatedAt }
  }
  var body: some View {
    OpenableCard(icon: "book.closed", title: "记录与回顾", meta: "\(lines.count) 件事", onOpen: onOpen) {
      VStack(alignment: .leading, spacing: 0) {
        ForEach(Array(lines.enumerated()), id: \.element.id) { index, line in
          if index > 0 { Hairline() }
          Text(line.text("body")).font(Ink.body).foregroundStyle(Ink.text).lineSpacing(3)
            .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 11)
            .multilineTextAlignment(.leading)
            .contentShape(Rectangle())
            .onTapGesture(perform: onOpen)
        }
        if !lines.isEmpty { Hairline() }
        Button {
          capture = .chronicle
        } label: {
          Label("写一件事", systemImage: "plus").font(.system(size: 15, weight: .medium))
            .foregroundStyle(Ink.text2)
            .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
            .padding(.top, lines.isEmpty ? 0 : 6)
            .contentShape(Rectangle())
        }.buttonStyle(.plain)
      }
    }
  }
}

// MARK: - Spend + time

struct PairCards: View {
  @Environment(Studio.self) private var studio
  let today: String
  @Binding var capture: Capture?
  var onOpen: (Feature) -> Void = { _ in }
  var body: some View {
    let expenses = studio.all("expense")
    let todaySpend = FinanceRules.total(
      expenses.filter { $0.text("day") == today }, month: String(today.prefix(7)), basis: .actual,
      asOf: today)
    let month = FinanceRules.total(
      expenses, month: String(today.prefix(7)), basis: .actual, asOf: today)
    let summary = TimeMath.summarize(studio.all("session"), now: Date())
    let seconds = summary.daily[today] ?? 0
    let pairFont = Font.system(size: 22, weight: .semibold, design: .rounded)
    HStack(alignment: .top, spacing: Ink.gap) {
      OpenableCard(icon: "creditcard", title: "今日花销", padding: 14, onOpen: { onOpen(.expenses) }) {
        VStack(alignment: .leading, spacing: 12) {
          Figure(value: Money.format(todaySpend), caption: "本月 " + Money.format(month),
            font: pairFont, captionLineLimit: 1)
          Spacer(minLength: 0)
          Button {
            capture = .expense
          } label: {
            Label("记一笔", systemImage: "plus").font(.system(size: 13.5, weight: .semibold))
          }.buttonStyle(.chip)
        }.frame(maxHeight: .infinity, alignment: .topLeading)
      }.frame(maxHeight: .infinity)
      OpenableCard(icon: "clock", title: "今日积累", padding: 14, onOpen: { onOpen(.practice) }) {
        VStack(alignment: .leading, spacing: 12) {
          Figure(value: Clock.span(seconds), caption: "本周 " + Clock.span(week(summary)),
            font: pairFont, captionLineLimit: 1)
          Spacer(minLength: 0)
          WeekBars(today: today, daily: summary.daily)
        }.frame(maxHeight: .infinity, alignment: .topLeading)
      }.frame(maxHeight: .infinity)
    }.fixedSize(horizontal: false, vertical: true)
  }
  func week(_ summary: TimeSummary) -> Double {
    (0..<7).map { summary.daily[Day.shift(today, -$0)] ?? 0 }.reduce(0, +)
  }
}

/// Seven thin bars, today brightest.
struct WeekBars: View {
  let today: String
  let daily: [String: Double]
  var body: some View {
    let days = (0..<7).reversed().map { Day.shift(today, -$0) }
    let peak = max(days.map { daily[$0] ?? 0 }.max() ?? 0, 1)
    HStack(alignment: .bottom) {
      ForEach(Array(days.enumerated()), id: \.element) { index, day in
        if index > 0 { Spacer(minLength: 0) }
        VStack(spacing: 4) {
          Capsule().fill(day == today ? Ink.text : Color.white.opacity(0.2))
            .frame(width: 5, height: max(4, 26 * (daily[day] ?? 0) / peak))
          Text(Day.weekday(day)).font(.system(size: 9, weight: .medium))
            .foregroundStyle(day == today ? Ink.text2 : Ink.text3)
        }
      }
    }.frame(height: 40, alignment: .bottom)
  }
}

// MARK: - Tasks

struct TodayTasksCard: View {
  @Environment(Studio.self) private var studio
  let today: String
  @Binding var capture: Capture?
  var onOpen: () -> Void = {}
  var body: some View {
    let all = studio.all("task")
    let byID = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })
    let rank: (Record) -> (Int, String, String, String) = { record in
      let s = TaskRules.schedule(record)
      let rawClock = record.text("scheduleTime")
      let clock = (s.kind == "range" || s.kind == "recent" || rawClock.isEmpty) ? "24:00" : rawClock
      if TaskRules.overdueDays(record, day: today) > 0 {
        return (0, s.date ?? s.end ?? today, clock, record.id)
      }
      let tier: Int
      switch s.kind {
      case "deadline":
        let d = s.date ?? today
        tier = d == today ? 1 : 2
      case "day": tier = 1
      case "range": tier = 2
      case "recent": tier = 3
      default: tier = 4
      }
      return (tier, s.date ?? s.end ?? "9999-12-31", clock, record.id)
    }
    let tasks = all.filter { TaskRules.belongsToday($0, day: today) }
      .sorted { rank($0) < rank($1) }
    let visible = Array(tasks.prefix(4))
    OpenableCard(icon: "checklist", title: "待办", meta: "\(tasks.count) 项", onOpen: onOpen) {
      HourlyRefresh(active: DeadlineCountdown.hasTodayDeadline(visible, today: today)) { now in
        VStack(alignment: .leading, spacing: 0) {
          ForEach(Array(visible.enumerated()), id: \.element.id) { index, task in
            if index > 0 { Hairline(inset: 36) }
            TaskLine(task: task, blocked: !TaskRules.blockers(task, byID: byID).isEmpty, today: today, now: now, onOpenRow: onOpen)
          }
          if tasks.count > 4 {
            Hairline(inset: 36)
            Button(action: onOpen) {
              HStack(spacing: 6) {
                Text("查看其余 \(tasks.count - 4) 项").font(.system(size: 14, weight: .medium)).monospacedDigit()
                Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold))
              }
              .foregroundStyle(Ink.text2)
              .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
              .contentShape(Rectangle())
            }.buttonStyle(.plain)
          }
          if tasks.isEmpty { EmptyNote(text: "今天没有安排，可以开始一件想做的事。") }
          Button {
            capture = .task
          } label: {
            Label("添加任务", systemImage: "plus").font(.system(size: 15, weight: .medium))
              .foregroundStyle(Ink.text2)
              .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
              .contentShape(Rectangle())
          }.buttonStyle(.plain).padding(.top, 2)
        }
      }
    }
  }
}

struct NextTasksCard: View {
  @Environment(Studio.self) private var studio
  let today: String
  @Binding var capture: Capture?
  var onOpen: () -> Void = {}

  var body: some View {
    let all = studio.all("task")
    let byID = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })
    let next = all.filter { TaskRules.isNext($0, byID: byID, day: today) }.sorted {
      ordering($0) < ordering($1)
    }
    let visible = Array(next.prefix(5))
    Card(icon: "checkmark.circle", title: "接下来") {
      HStack(spacing: 6) {
        NavigationLink("查看全部", value: Feature.tasks)
          .font(Ink.meta).frame(minHeight: 44).contentShape(Rectangle())
        Spacer()
        Button { Task { await studio.sync() } } label: {
          Image(systemName: "arrow.clockwise").frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .accessibilityLabel("刷新任务")
        Button { capture = .task } label: {
          Image(systemName: "plus").frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .accessibilityLabel("添加任务")
      }.buttonStyle(.plain).foregroundStyle(Ink.text2)
      HourlyRefresh(active: DeadlineCountdown.hasTodayDeadline(visible, today: today)) { now in
        VStack(spacing: 0) {
          ForEach(Array(visible.enumerated()), id: \.element.id) { index, task in
            if index > 0 { Hairline(inset: 36) }
            TaskLine(task: task, blocked: false, today: today, now: now, onOpenRow: onOpen)
          }
          if next.isEmpty { EmptyNote(text: "现在没有可做的任务") }
        }
      }
    }
  }

  private func ordering(_ item: Record) -> String {
    let schedule = TaskRules.schedule(item)
    let day = schedule.date ?? schedule.end ?? "9999-12-31"
    return day + " " + item.text("scheduleTime", "24:00")
  }
}

struct TaskLine: View {
  @Environment(Studio.self) private var studio
  let task: Record
  let blocked: Bool
  var today: String? = nil
  var now: Date = Date()
  var onOpenRow: (() -> Void)? = nil
  var done: Bool { task.text("status") == "completed" }
  var body: some View {
    HStack(spacing: 4) {
      Button {
        Task { await studio.task(task, done ? "reopen" : "complete") }
      } label: {
        Ring(value: done ? 1 : 0, size: 22)
          .frame(width: 44, height: 44)
          .contentShape(Rectangle())
      }.buttonStyle(.plain).disabled(blocked).opacity(blocked ? 0.35 : 1)
        .padding(.leading, -11)
        .accessibilityLabel((done ? "恢复 " : "完成 ") + task.title)
        .sensoryFeedback(.success, trigger: done) { _, new in new }
      VStack(alignment: .leading, spacing: 2) {
        Text(task.title).font(Ink.row).foregroundStyle(done ? Ink.text3 : Ink.text)
          .strikethrough(done, color: Ink.text3).lineLimit(2)
        let schedule = TaskRules.schedule(task)
        let late = TaskRules.overdueDays(task, day: today ?? Day.today)
        let countdown = DeadlineCountdown.label(for: task, now: now)
        if blocked {
          Text(late > 0 ? "等前置 · 晚了\u{00A0}\(late)\u{00A0}天" : (countdown.map { "等前置 · \($0)" } ?? "等前置"))
            .font(.system(size: 12)).monospacedDigit()
            .foregroundStyle(late > 0 ? Ink.danger : Ink.amber)
        } else if late > 0 {
          let clock = task.text("scheduleTime")
          Text("晚了\u{00A0}\(late)\u{00A0}天 · " + TaskRules.label(schedule) + (clock.isEmpty ? "" : " " + clock))
            .font(.system(size: 12, weight: .medium)).monospacedDigit().foregroundStyle(Ink.danger)
        } else if schedule.kind != "unscheduled" {
          let clock = task.text("scheduleTime")
          Text((countdown ?? TaskRules.label(schedule)) + (clock.isEmpty ? "" : " " + clock))
            .font(.system(size: 12)).monospacedDigit()
            .foregroundStyle(Ink.text3)
        }
      }
      .multilineTextAlignment(.leading)
      .frame(maxWidth: .infinity, alignment: .leading)
      .contentShape(Rectangle())
      .onTapGesture { onOpenRow?() }
    }.padding(.vertical, 5)
  }
}

// MARK: - Habits

struct TodayHabitsCard: View {
  @Environment(Studio.self) private var studio
  let today: String
  var onOpen: () -> Void = {}
  var body: some View {
    let records = studio.habitRecords
    let habits = studio.all("habit").filter {
      HabitRules.shouldShowOnHome(habit: $0, day: today, records: records)
    }.sorted { $0.number("order") < $1.number("order") }
    if !habits.isEmpty {
      OpenableCard(
        icon: "repeat", title: "习惯",
        meta:
          "\(habits.filter { HabitRules.isComplete(habit: $0, day: today, records: records) }.count)/\(habits.count)",
        onOpen: onOpen
      ) {
        VStack(spacing: 0) {
          ForEach(Array(habits.enumerated()), id: \.element.id) { index, habit in
            if index > 0 { Hairline(inset: 40) }
            HabitLine(habit: habit, day: today).padding(.vertical, 9)
          }
        }
      }
    }
  }
}

// MARK: - Days & metrics

struct TodayDaysCard: View {
  @Environment(Studio.self) private var studio
  let today: String
  var onOpen: () -> Void = {}
  var body: some View {
    let date = CalendarDays.date(today) ?? Date()
    let soon = studio.all("importantDay").compactMap { day -> (Record, Int)? in
      guard let n = DayRule.daysUntil(day, from: date), n >= 0, n <= max(30, Int(day.number("remindDays"))) else {
        return nil
      }
      return (day, n)
    }.sorted { $0.1 < $1.1 }
    if !soon.isEmpty {
      OpenableCard(icon: "gift", title: "重要日子", onOpen: onOpen) {
        VStack(spacing: 0) {
          ForEach(Array(soon.prefix(3).enumerated()), id: \.element.0.id) { index, item in
            if index > 0 { Hairline() }
            HStack(alignment: .center, spacing: 10) {
              VStack(alignment: .leading, spacing: 2) {
                Text(item.0.title).font(Ink.row).foregroundStyle(Ink.text).lineLimit(1)
                if let next = DayRule.next(item.0, from: date) {
                  Text(CalendarDays.string(next)).font(.system(size: 12)).monospacedDigit()
                    .foregroundStyle(Ink.text3)
                }
              }
              Spacer()
              if item.1 == 0 {
                Text("今天").font(Ink.figureSmall).foregroundStyle(Ink.amber)
                  .lineLimit(1).fixedSize(horizontal: true, vertical: false)
              } else {
                HStack(alignment: .firstTextBaseline, spacing: 2) {
                  Text("\(item.1)").font(.system(size: 22, weight: .semibold, design: .rounded)).monospacedDigit().foregroundStyle(Ink.text)
                  Text("天").font(Ink.meta).foregroundStyle(Ink.text3)
                }.fixedSize(horizontal: true, vertical: false)
              }
            }.padding(.vertical, 8).contentShape(Rectangle()).onTapGesture(perform: onOpen)
          }
        }
      }
    }
  }
}

struct TodayMetricsCard: View {
  @Environment(Studio.self) private var studio
  let today: String
  var onOpen: () -> Void = {}
  var body: some View {
    let metrics = studio.all("metric")
    let todays = studio.all("metricLog").filter { $0.text("day") == today }
    let readings = Dictionary(grouping: todays) { $0.text("metricId") }
    if !metrics.isEmpty {
      OpenableCard(icon: "waveform.path.ecg", title: "每日指标", chevron: true, onOpen: onOpen) {
        HStack(alignment: .top, spacing: 10) {
          ForEach(metrics.prefix(3)) { metric in
            let value = MetricRules.value(readings[metric.id] ?? [])
            let unit = metric.text("unit")
            VStack(alignment: .leading, spacing: 4) {
              Text(metric.title).font(Ink.micro).foregroundStyle(Ink.text3)
                .lineLimit(1).minimumScaleFactor(0.8)
              HStack(alignment: .firstTextBaseline, spacing: 3) {
                Text(value.map(Self.number) ?? "—")
                  .font(Ink.figureSmall).monospacedDigit().foregroundStyle(
                    value == nil ? Ink.text3 : Ink.text)
                  .lineLimit(1).minimumScaleFactor(0.65)
                if !unit.isEmpty {
                  Text(unit).font(.system(size: 11)).foregroundStyle(Ink.text3)
                    .lineLimit(1).fixedSize(horizontal: true, vertical: false)
                }
              }
            }.frame(maxWidth: .infinity, alignment: .leading)
          }
        }.contentShape(Rectangle()).onTapGesture(perform: onOpen)
      }
    }
  }
  static func number(_ value: Double) -> String {
    value == value.rounded() ? String(Int(value)) : String(format: "%.1f", value)
  }
}

// MARK: - Arrange

struct ArrangeSheet: View {
  @Binding var layout: String
  @Environment(\.dismiss) private var dismiss
  @State private var order: [TodayCard] = []
  @State private var shown: Set<TodayCard> = []
  var body: some View {
    NavigationStack {
      List {
        Section {
          ForEach(order) { card in
            HStack {
              Text(card.name)
              Spacer()
              Toggle(
                "", isOn: Binding(
                  get: { shown.contains(card) },
                  set: { if $0 { shown.insert(card) } else { shown.remove(card) } })
              ).labelsHidden()
            }.listRowBackground(Ink.raised)
          }.onMove { order.move(fromOffsets: $0, toOffset: $1) }
        } footer: {
          Text("拖动调整顺序，关闭的板块不会出现在今日。排列只保存在这台手机。")
        }
      }.environment(\.editMode, .constant(.active)).scrollContentBackground(.hidden)
        .navigationTitle("调整今日").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          Button("完成") {
            layout = order.filter { shown.contains($0) }.map(\.rawValue).joined(separator: ",")
            dismiss()
          }.fontWeight(.semibold)
        }
    }.studioSheet().presentationDetents([.medium, .large])
      .onAppear {
        let current = layout.split(separator: ",").compactMap { TodayCard(rawValue: String($0)) }
        order = current + TodayCard.allCases.filter { !current.contains($0) }
        shown = Set(current)
      }
  }
}
