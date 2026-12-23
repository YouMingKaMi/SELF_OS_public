import Charts
import CouncilCore
import SwiftUI

struct PracticeScreen: View {
  var requestedEventId: String? = nil
  var initialDomainId: String? = nil
  @Environment(Studio.self) private var studio
  @State private var appliedInitialDomain = false
  @AppStorage("studio-practice-domain") private var domainId = ""
  @AppStorage("studio-practice-activity") private var activityId = ""
  @AppStorage("studio-practice-pomodoro") private var pomodoro = false
  @AppStorage("studio-practice-overview-mode") private var rawOverviewMode = "time"
  @State private var eventId = ""
  @State private var problemId = ""
  @State private var solutionId = ""
  @State private var focusId = ""
  @State private var tab = "progress"
  @State private var overview = false
  @State private var overviewMonth = String(Day.today.prefix(7))
  @State private var month = String(Day.today.prefix(7))
  @State private var generalDraft = ""
  @State private var eventDrafts: [String: String] = [:]
  @State private var progressLimit = 60
  private var progressDraft: Binding<String> {
    guard let event else { return $generalDraft }
    return Binding(get: { eventDrafts[event.id] ?? "" }, set: { eventDrafts[event.id] = $0 })
  }
  @State private var form: EntityForm?
  @State private var manual = false
  var domains: [Record] { studio.all("domain").sorted { $0.number("order") < $1.number("order") } }
  var domain: Record? { domains.first { $0.id == domainId } ?? domains.first }
  var activities: [Record] {
    studio.all("activity").filter { $0.text("domainId") == domain?.id && !$0.flag("archived") }
  }
  var activity: Record? { activities.first { $0.id == activityId } }
  var events: [Record] {
    studio.all("practiceEvent").filter {
      $0.text("domainId") == domain?.id && (activity == nil || $0.text("activityId") == activity?.id)
    }
  }
  var event: Record? { events.first { $0.id == eventId } }
  var eventActivity: Record? {
    guard let event else { return activity }
    return studio.record(event.text("activityId"), in: "activity")
  }
  var requestedEvent: Record? {
    requestedEventId.flatMap { studio.record($0, in: "practiceEvent") }
  }
  var problems: [Record] {
    studio.all("problem").filter {
      $0.text("domainId") == domain?.id && (activity == nil || $0.text("activityId") == activity?.id)
    }
  }
  var problem: Record? { problems.first { $0.id == problemId } }
  var solutions: [Record] { studio.all("solution") }
  var solution: Record? { solutions.first { $0.id == solutionId && $0.text("problemId") == problemId } }
  var activeFocuses: [Record] { studio.all("focus").filter { $0.text("status", "active") == "active" } }
  var selectedFocus: Record? { activeFocuses.first { $0.id == focusId } }
  var allSessions: [Record] { studio.all("session") }
  var sessions: [Record] { allSessions.filter { $0.text("domainId") == domain?.id } }
  var isOverview: Bool { overview && !domains.isEmpty }

  func selectDomain(_ id: String) {
    overview = false
    domainId = id
    activityId = ""
    problemId = ""
    solutionId = ""
    eventId = ""
  }

  var body: some View {
    Page {
      ChipBar(
        options: (!domains.isEmpty ? [("__overview__", "总览")] : []) + domains.map { ($0.id, $0.title) },
        selection: Binding(
          get: { isOverview ? "__overview__" : (domain?.id ?? "") },
          set: {
            if $0 == "__overview__" {
              overview = true
            } else {
              selectDomain($0)
            }
          }))
      if isOverview {
        overviewView
      } else if let domain {
        hero(domain)
        Picker("视图", selection: $tab) {
          Text("进展").tag("progress")
          Text("事件").tag("events")
          Text("问题与方案").tag("problems")
          Text("时间").tag("time")
        }.pickerStyle(.segmented).padding(.vertical, 2)
        switch tab {
        case "events": eventList
        case "problems": problemMap
        case "time": timeView
        default: progressView
        }
      } else {
        Card { EmptyNote(text: "添加你的第一个领域，例如 AI、健身或自动化", icon: "scope") }
      }
    }
    .safeAreaInset(edge: .bottom) {
      if !isOverview && domain != nil && (tab == "progress" || tab == "events" && event != nil) {
        Composer(text: progressDraft, placeholder: "记下这一步的进展…") { saveProgress() }
      }
    }
    .toolbar(.hidden, for: .tabBar)
    .toolbar {
      Menu {
        if !isOverview {
          Button("补记时间", systemImage: "clock.badge.checkmark") { manual = true }
          Divider()
          Button("新建事件", systemImage: "flag") { newEvent() }.disabled(domain == nil)
          Button("新问题", systemImage: "questionmark.circle") {
            form = EntityForm(type: "problem", defaults: problemDefaults)
          }
          if let problem {
            Button("新方案", systemImage: "arrow.triangle.branch") {
              form = EntityForm(
                type: "solution",
                defaults: [
                  "problemId": .string(problem.id), "status": .string("active"),
                  "parentId": solution.map { .string($0.id) } ?? .null,
                ])
            }
          }
          Button("新子领域", systemImage: "square.split.2x1") {
            if let domain {
              form = EntityForm(type: "activity", defaults: ["domainId": .string(domain.id), "archived": .bool(false)])
            }
          }
        }
        Button("新领域", systemImage: "plus.circle") {
          form = EntityForm(type: "domain", defaults: ["focused": .bool(true), "order": .number(Double(domains.count))])
        }
        if !isOverview, let domain {
          Button("编辑领域", systemImage: "pencil") { form = EntityForm(type: "domain", record: domain) }
        }
      } label: {
        Image(systemName: "plus")
      }
    }
    .studioScreen("推进台")
    .onAppear {
      if let initialDomainId, !appliedInitialDomain {
        appliedInitialDomain = true
        selectDomain(initialDomainId)
      }
    }
    .onChange(of: domainId) { _, _ in progressLimit = 60 }
    .onChange(of: activityId) { _, _ in progressLimit = 60 }
    .onChange(of: eventId) { _, _ in progressLimit = 60 }
    .onChange(of: problemId) { _, _ in progressLimit = 60 }
    .onChange(of: requestedEvent?.id, initial: true) { _, _ in
      guard let target = requestedEvent else { return }
      overview = false
      domainId = target.text("domainId")
      activityId = target.text("activityId")
      eventId = target.id
      problemId = ""
      solutionId = ""
      tab = "events"
    }
    .sheet(item: $form) { editor in
      EntityFormSheet(form: editor) { id in
        if editor.type == "practiceEvent" {
          eventId = id
          problemId = ""
          solutionId = ""
          tab = "events"
        }
      }
    }
    .sheet(isPresented: $manual) {
      if let domain {
        ManualSessionSheet(domain: domain, activity: eventActivity, problem: problem, solution: solution, event: event, focus: selectedFocus)
      }
    }
  }

  var problemDefaults: [String: JSONValue] {
    var d: [String: JSONValue] = ["domainId": .string(domain?.id ?? ""), "status": .string("active"), "focused": .bool(false)]
    if let activity { d["activityId"] = .string(activity.id) }
    return d
  }

  // MARK: Hero

  func hero(_ domain: Record) -> some View {
    let summary = TimeMath.summarize(sessions, now: Date())
    let monthSeconds = summary.daily.filter { $0.key.hasPrefix(String(Day.today.prefix(7))) }.values.reduce(0, +)
    return Card {
      if let running = studio.runningSession {
        VStack(alignment: .leading, spacing: 10) {
          LiveSession(session: running)
          if TimeMath.isPomodoro(running) {
            TimelineView(.periodic(from: .now, by: 15)) { context in
              let live = PomodoroStats.summarize(allSessions, now: context.date).live
              if live.state == .running && live.sessionId == running.id {
                let text = live.pendingCompletion == true
                  ? "即将记入完成"
                  : (live.chainPosition ?? 1) >= 2
                    ? "连续第 \(live.chainPosition ?? 1) 个番茄钟"
                    : "第 1 个番茄钟"
                Text(text)
                  .font(Ink.micro).foregroundStyle(Ink.text2)
                  .padding(.horizontal, 10).padding(.vertical, 4)
                  .background(Ink.raised, in: Capsule())
              }
            }
          }
        }
      } else {
        VStack(alignment: .leading, spacing: 16) {
          HStack(alignment: .top) {
            VStack(alignment: .leading, spacing: 6) {
              Text(scopeTitle).font(.system(size: 22, weight: .bold)).foregroundStyle(Ink.text)
                .lineLimit(2)
              Text(scopePath).font(Ink.meta).foregroundStyle(Ink.text3).lineLimit(1)
            }
            Spacer()
            Button {
              Task {
                await studio.start(domain: domain, activity: eventActivity, problem: problem,
                  solution: solution, event: event, focus: selectedFocus, pomodoro: pomodoro)
              }
            } label: {
              Image(systemName: "play.fill").font(.system(size: 20, weight: .bold)).foregroundStyle(.black)
                .frame(width: 60, height: 60).background(Ink.text, in: Circle())
            }.buttonStyle(.plain).accessibilityLabel("开始推进")
              .disabled(event.map { ["resolved", "discarded"].contains($0.text("status")) } ?? false)
          }
          HStack(spacing: 8) {
            Menu {
              Button("整个领域") {
                activityId = ""
                problemId = ""
                solutionId = ""
                eventId = ""
              }
              ForEach(activities) { a in
                Button(a.title) {
                  activityId = a.id
                  problemId = ""
                  solutionId = ""
                  eventId = ""
                }
              }
            } label: {
              scopeChip(activity?.title ?? "子领域", on: activity != nil)
            }
            Menu {
              Button("直接推进") {
                problemId = ""
                solutionId = ""
                eventId = ""
              }
              ForEach(events.filter { !["resolved", "discarded"].contains($0.text("status")) }) { entry in
                Button(entry.title) { selectEvent(entry) }
              }
              ForEach(problems.filter { !["resolved", "discarded"].contains($0.text("status")) }) { p in
                Button(p.title) {
                  problemId = p.id
                  solutionId = ""
                  eventId = ""
                }
              }
            } label: {
              scopeChip(event?.title ?? problem?.title ?? "事件或问题", on: event != nil || problem != nil)
            }
            if problem != nil {
              Menu {
                Button("不关联方案") { solutionId = "" }
                ForEach(tree.filter { $0.0.text("status") != "discarded" }, id: \.0.id) { item in
                  Button(String(repeating: "  ", count: item.1) + item.0.title) { solutionId = item.0.id }
                }
              } label: {
                scopeChip(solution?.title ?? "方案", on: solution != nil)
              }
            }
            if !activeFocuses.isEmpty {
              Menu {
                Button("不关联焦点") { focusId = "" }
                ForEach(activeFocuses) { f in
                  Button(f.title) { focusId = f.id }
                }
              } label: {
                scopeChip(selectedFocus?.title ?? "焦点", on: selectedFocus != nil)
              }
            }
          }
          PracticeTimerModeMenu(pomodoro: $pomodoro)
          if pomodoro && !(event.map { ["resolved", "discarded"].contains($0.text("status")) } ?? false) {
            let live = PomodoroStats.summarize(allSessions, now: Date()).live
            if live.state == .resting, let restEndsAt = live.restEndsAt {
              let expiresAt = Date(timeIntervalSince1970: Double(restEndsAt) / 1000).addingTimeInterval(0.3)
              TimelineView(.explicit([Date(), expiresAt])) { context in
                if context.date < expiresAt {
                  Text("已连续完成 \(live.completedInChain) 个番茄钟 · 30 分钟内续开记为第 \(live.nextPosition ?? live.completedInChain + 1) 个")
                    .font(Ink.meta).foregroundStyle(Ink.text2)
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Ink.raised, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
              }
            }
          }
          Hairline()
          StatRow(items: [
            ("今日", Clock.span(summary.daily[Day.today] ?? 0)),
            ("本月", Clock.span(monthSeconds)),
            ("问题", "\(problems.filter { $0.text("status") == "active" }.count) 进行中"),
          ])
        }
      }
    }
  }
  func scopeChip(_ text: String, on: Bool) -> some View {
    HStack(spacing: 4) {
      Text(text).lineLimit(1)
      Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold))
    }.font(.system(size: 13, weight: on ? .semibold : .regular))
      .foregroundStyle(on ? Ink.text : Ink.text3).padding(.horizontal, 11).frame(height: 30)
      .background(Ink.raised, in: Capsule())
  }
  var scopeTitle: String { event?.title ?? solution?.title ?? problem?.title ?? activity?.title ?? domain?.title ?? "" }
  var scopePath: String {
    if event != nil { return [domain?.title, eventActivity?.title].compactMap { $0 }.joined(separator: " / ") }
    return [domain?.title, activity?.title, problem?.title].compactMap { $0 }.dropLast(solution == nil ? 1 : 0)
      .joined(separator: " / ").ifEmpty("直接推进这个领域")
  }

  /// Solutions of the chosen problem, depth-first so branches read top to bottom.
  var tree: [(Record, Int)] {
    guard let problem else { return [] }
    let all = solutions.filter { $0.text("problemId") == problem.id }
    var out: [(Record, Int)] = []
    func walk(_ parent: String, _ depth: Int) {
      for s in all.filter({ $0.text("parentId") == parent }) where !out.contains(where: { $0.0.id == s.id }) {
        out.append((s, depth))
        walk(s.id, depth + 1)
      }
    }
    walk("", 0)
    for s in all where !out.contains(where: { $0.0.id == s.id }) { out.append((s, 0)) }
    return out
  }

  // MARK: Progress

  var progressView: some View {
    let logs = studio.all("progress").filter {
      $0.text("domainId") == domain?.id && (activity == nil || $0.text("activityId") == activity?.id)
        && (event == nil || $0.text("eventId") == event?.id)
        && (problem == nil || $0.text("problemId") == problem?.id)
    }.sorted {
      ($0.text("day"), $0.updatedAt, $0.id) > ($1.text("day"), $1.updatedAt, $1.id)
    }
    return Card(icon: "text.alignleft", title: "进展", meta: "\(logs.count) 条") {
      VStack(alignment: .leading, spacing: 0) {
        ForEach(Array(logs.prefix(progressLimit).enumerated()), id: \.element.id) { index, log in
          if index > 0 { Hairline(inset: 46) }
          HStack(alignment: .top, spacing: 12) {
            VStack(spacing: 0) {
              Text(String(Int(log.text("day").suffix(2)) ?? 0))
                .font(.system(size: 17, weight: .semibold, design: .rounded)).foregroundStyle(Ink.text)
              Text(String(Int(log.text("day").dropFirst(5).prefix(2)) ?? 0) + "月").font(Ink.micro)
                .foregroundStyle(Ink.text3)
            }.frame(width: 34)
            VStack(alignment: .leading, spacing: 4) {
              Text(log.text("body")).font(Ink.row).foregroundStyle(Ink.text).lineSpacing(3)
              Text(place(log)).font(.system(size: 12)).foregroundStyle(Ink.text3)
            }
            Spacer(minLength: 0)
          }.padding(.vertical, 11)
            .contextMenu {
              Button("删除", systemImage: "trash", role: .destructive) { Task { await studio.remove(log) } }
            }
        }
        if logs.count > progressLimit {
          Hairline(inset: 46)
          Button("查看更多进展") { progressLimit += 60 }
            .font(Ink.meta).foregroundStyle(Ink.text2)
            .frame(maxWidth: .infinity).padding(.vertical, 12)
        }
        if logs.isEmpty { EmptyNote(text: "每一步进展会按时间留在这里。", icon: "text.alignleft") }
      }
    }
  }
  func place(_ log: Record) -> String {
    if let event = studio.record(log.text("eventId"), in: "practiceEvent") { return event.title }
    if let p = studio.record(log.text("problemId"), in: "problem") {
      return p.title + (studio.record(log.text("solutionId"), in: "solution").map { " / " + $0.title } ?? "")
    }
    return studio.record(log.text("activityId"), in: "activity")?.title ?? "领域记录"
  }
  func saveProgress() {
    guard let domain else { return }
    let draft = progressDraft
    let body = draft.wrappedValue
    var data: [String: JSONValue] = [
      "domainId": .string(domain.id), "day": .string(Day.today), "body": .string(body),
    ]
    if let event { data["eventId"] = .string(event.id) }
    if let eventActivity { data["activityId"] = .string(eventActivity.id) }
    if let problem { data["problemId"] = .string(problem.id) }
    if let solution { data["solutionId"] = .string(solution.id) }
    if let selectedFocus { data["focusId"] = .string(selectedFocus.id) }
    Task { if await studio.save("progress", data) != nil, draft.wrappedValue == body { draft.wrappedValue = "" } }
  }

  private func selectEvent(_ entry: Record) {
    eventId = entry.id
    problemId = ""
    solutionId = ""
    tab = "events"
  }

  private func newEvent() {
    guard let domain else { return }
    var defaults: [String: JSONValue] = ["domainId": .string(domain.id), "status": .string("active")]
    if let activity { defaults["activityId"] = .string(activity.id) }
    form = EntityForm(type: "practiceEvent", defaults: defaults, fields: ["title", "note", "status"])
    tab = "events"
  }

  private var eventList: some View {
    VStack(spacing: Ink.gap) {
      Button("新建事件", systemImage: "plus") { newEvent() }
        .buttonStyle(.chip).frame(maxWidth: .infinity, alignment: .leading)
      if events.isEmpty {
        Card { EmptyNote(text: "添加一个阶段目标，例如听完 CS 61B。", icon: "flag") }
      }
      ForEach(events) { entry in
        Card {
          VStack(alignment: .leading, spacing: 8) {
            HStack {
              Button { selectEvent(entry) } label: {
                VStack(alignment: .leading, spacing: 4) {
                  Text(entry.title).font(Ink.body.weight(.semibold)).foregroundStyle(Ink.text)
                  HStack {
                    Text(entry.text("status") == "resolved" ? "已完成" : Words.of(entry.text("status")))
                    EventTimeLabel(sessions: sessions.filter { $0.text("eventId") == entry.id })
                  }.font(Ink.meta).foregroundStyle(Ink.text3)
                }.frame(maxWidth: .infinity, alignment: .leading)
              }.buttonStyle(.plain)
              Button("编辑事件", systemImage: "pencil") {
                form = EntityForm(type: "practiceEvent", record: entry, fields: ["title", "note", "status"])
              }.labelStyle(.iconOnly).buttonStyle(.plain).padding(8)
            }
            if entry.id == eventId {
              if !entry.text("note").isEmpty {
                Text(entry.text("note")).font(Ink.meta).foregroundStyle(Ink.text2)
              }
              if let source = studio.record(entry.text("readingItemId"), in: "readingItem") {
                Text("研究收藏 · " + source.title).font(Ink.meta).foregroundStyle(Ink.text2)
                if let link = readingLink(source.text("note")) ?? readingLink(source.title) {
                  Link("打开原文", destination: link).font(Ink.meta)
                }
              }
            }
          }
        }
      }
      if event != nil { progressView }
    }
  }

  // MARK: Problems

  var problemMap: some View {
    VStack(spacing: Ink.gap) {
      ForEach(problems) { p in
        let open = p.id == problemId
        Card {
          VStack(alignment: .leading, spacing: 12) {
            Button {
              withAnimation(.snappy) {
                eventId = ""
                problemId = open ? "" : p.id
                solutionId = ""
              }
            } label: {
              HStack(alignment: .top, spacing: 10) {
                StatusDot(status: p.text("status")).padding(.top, 5)
                VStack(alignment: .leading, spacing: 3) {
                  Text(p.title).font(.system(size: 16, weight: .semibold)).foregroundStyle(
                    ["resolved", "discarded"].contains(p.text("status")) ? Ink.text3 : Ink.text)
                  Text(Words.of(p.text("status")) + (open ? " · 正在推进" : "")).font(.system(size: 12))
                    .foregroundStyle(open ? Ink.amber : Ink.text3)
                }
                Spacer()
                Image(systemName: open ? "chevron.up" : "chevron.down").font(.system(size: 12, weight: .bold))
                  .foregroundStyle(Ink.text3)
              }
            }.buttonStyle(.plain)
            .contextMenu {
              Button("编辑问题", systemImage: "pencil") { form = EntityForm(type: "problem", record: p) }
            }
            if open {
              VStack(alignment: .leading, spacing: 0) {
                ForEach(tree, id: \.0.id) { item in
                  let s = item.0
                  Button {
                    withAnimation(.snappy) { solutionId = solutionId == s.id ? "" : s.id }
                  } label: {
                    HStack(spacing: 10) {
                      StatusDot(status: s.text("status"))
                      VStack(alignment: .leading, spacing: 2) {
                        Text(s.title).font(Ink.row)
                          .foregroundStyle(s.text("status") == "discarded" ? Ink.text3 : Ink.text)
                          .strikethrough(s.text("status") == "discarded", color: Ink.text3)
                        if !s.text("reason").isEmpty {
                          Text(s.text("reason")).font(.system(size: 12)).foregroundStyle(Ink.text3).lineLimit(2)
                        }
                      }
                      Spacer()
                      if solutionId == s.id {
                        Image(systemName: "scope").foregroundStyle(Ink.amber).font(.system(size: 13))
                      }
                    }.padding(.vertical, 9).padding(.leading, CGFloat(item.1) * 20)
                      .overlay(alignment: .leading) {
                        if item.1 > 0 {
                          Rectangle().fill(Ink.line).frame(width: 1).padding(.leading, CGFloat(item.1) * 20 - 11)
                        }
                      }
                  }.buttonStyle(.row)
                    .contextMenu {
                      Button("编辑方案", systemImage: "pencil") { form = EntityForm(type: "solution", record: s) }
                      Button("在此下加子方案", systemImage: "arrow.turn.down.right") {
                        form = EntityForm(
                          type: "solution",
                          defaults: ["problemId": .string(p.id), "parentId": .string(s.id), "status": .string("active")])
                      }
                    }
                }
                if tree.isEmpty { EmptyNote(text: "还没有方案；也可以直接推进问题本身。") }
                Button {
                  form = EntityForm(
                    type: "solution",
                    defaults: ["problemId": .string(p.id), "status": .string("active")])
                } label: {
                  Label("添加方案", systemImage: "plus").font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Ink.text2)
                }.buttonStyle(.plain).padding(.top, 8)
              }.padding(.leading, 18)
            }
          }
        }
      }
      if problems.isEmpty {
        Card { EmptyNote(text: "记下一个真正想解决的问题", icon: "questionmark.circle") }
      }
    }
  }

  // MARK: Time

  var timeView: some View {
    let summary = TimeMath.summarize(sessions, now: Date())
    let days = HabitRules.days(in: month)
    let total = days.compactMap { summary.daily[$0] }.reduce(0, +)
    let monthSessions = sessions.filter { $0.text("day").hasPrefix(month) && $0.text("status") != "cancelled" }
    return VStack(spacing: Ink.gap) {
      Card {
        MonthBar(month: $month)
        Figure(value: Clock.span(total), caption: "\(monthSessions.count) 次记录 · 重叠时间已去重", font: Ink.figure)
        if summary.unlocatedSeconds > 0 {
          Text("旧计时缺少具体时段，按记录日期计入。").font(Ink.meta).foregroundStyle(Ink.text3)
        }
        Chart {
          ForEach(days, id: \.self) { day in
            BarMark(x: .value("日", Int(day.suffix(2)) ?? 0), y: .value("分钟", (summary.daily[day] ?? 0) / 60), width: 6)
              .foregroundStyle(day == Day.today ? Ink.amber : Ink.text).clipShape(Capsule())
          }
        }.chartXAxis {
          AxisMarks(values: [1, 8, 15, 22, 29]) { AxisValueLabel().foregroundStyle(Ink.text3) }
        }.chartYAxis {
          AxisMarks(position: .trailing) {
            AxisGridLine().foregroundStyle(Ink.line)
            AxisValueLabel().foregroundStyle(Ink.text3)
          }
        }.frame(height: 140)
      }
      if let domain {
        PomodoroRhythmCard(
          summary: PomodoroStats.summarize(allSessions, now: Date()),
          domains: domains,
          domainFilter: domain,
          activityFilter: activity,
          month: String(Day.today.prefix(7)),
          showStreaks: false
        ).id("\(domain.id):\(activity?.id ?? "")")
      }
      Card(icon: "square.split.2x1", title: "子领域") {
        let rows = activities.map { a -> (Record, Double) in
          let s = TimeMath.summarize(sessions.filter { $0.text("activityId") == a.id }, now: Date())
          return (a, days.compactMap { s.daily[$0] }.reduce(0, +))
        }.sorted { $0.1 > $1.1 }
        ForEach(rows, id: \.0.id) { row in
          VStack(alignment: .leading, spacing: 6) {
            HStack {
              Text(row.0.title).font(Ink.row)
              Spacer()
              Text(Clock.span(row.1)).font(.system(size: 14, weight: .semibold, design: .rounded)).monospacedDigit()
            }.foregroundStyle(Ink.text)
            Meter(value: total > 0 ? row.1 / total : 0, height: 4)
          }
        }
        if rows.isEmpty { EmptyNote(text: "还没有子领域") }
      }
      Card(icon: "clock", title: "记录", meta: "\(monthSessions.count)") {
        VStack(spacing: 0) {
          ForEach(Array(monthSessions.sorted { $0.text("day") > $1.text("day") }.enumerated()), id: \.element.id) {
            index, s in
            if index > 0 { Hairline() }
            HStack {
              Text(Day.short(s.text("day"))).font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
                .frame(width: 52, alignment: .leading)
              VStack(alignment: .leading, spacing: 2) {
                Text(s.title).font(Ink.row).foregroundStyle(Ink.text).lineLimit(1)
                if s.flag("manual") { Text("补记").font(.system(size: 11)).foregroundStyle(Ink.text3) }
                else if s.text("pomodoroPauseLimit") == "expired" {
                  Text("番茄钟暂停超时").font(Ink.meta).foregroundStyle(Ink.text2)
                }
              }
              Spacer()
              Text(Clock.span(Clock.elapsed(s))).font(.system(size: 14, weight: .semibold, design: .rounded))
                .monospacedDigit().foregroundStyle(Ink.text)
            }.padding(.vertical, 10)
              .contextMenu {
                Button("取消这条记录", systemImage: "xmark", role: .destructive) {
                  Task { await studio.control(s, "cancel") }
                }
              }
          }
          if monthSessions.isEmpty { EmptyNote(text: "这个月还没有推进记录") }
        }
      }
    }
  }

  // MARK: Beta Overview

  var overviewView: some View {
    let snapshotNow = Date()
    let allTime = TimeMath.summarize(allSessions, now: snapshotNow)
    let globalPomo = PomodoroStats.summarize(allSessions, now: snapshotNow)
    let days = HabitRules.days(in: overviewMonth)
    let todaySeconds = allTime.daily[Day.today] ?? 0
    let monthSeconds = days.compactMap { allTime.daily[$0] }.reduce(0, +)
    let currentMonth = String(Day.today.prefix(7))
    let knownDomainIds = Set(domains.map(\.id))
    var monthPomoByDomain: [String: Int] = [:]
    var orphanPomos = 0
    for rec in globalPomo.records where rec.day.hasPrefix(overviewMonth) {
      if let did = rec.domainId, knownDomainIds.contains(did) {
        monthPomoByDomain[did, default: 0] += 1
      } else {
        orphanPomos += 1
      }
    }
    let domainRows: [(Record, Double, Int)] = domains.map { d in
      let s = TimeMath.summarize(allSessions.filter { $0.text("domainId") == d.id }, now: snapshotNow)
      let sec = days.compactMap { s.daily[$0] }.reduce(0, +)
      return (d, sec, monthPomoByDomain[d.id] ?? 0)
    }.sorted { $0.1 == $1.1 ? $0.2 > $1.2 : $0.1 > $1.1 }
    let orphanSessions = allSessions.filter { !knownDomainIds.contains($0.text("domainId")) }
    let orphanSeconds = orphanSessions.isEmpty
      ? 0.0
      : days.compactMap { TimeMath.summarize(orphanSessions, now: snapshotNow).daily[$0] }.reduce(0, +)
    let sumDomainSeconds = domainRows.reduce(0.0) { $0 + $1.1 } + orphanSeconds
    let crossOverlap = max(0.0, sumDomainSeconds - monthSeconds)

    let effectiveMode = rawOverviewMode == "pomodoro" ? "pomodoro" : "time"
    let modeBinding = Binding<String>(
      get: { effectiveMode },
      set: { rawOverviewMode = $0 }
    )
    let showTime = effectiveMode == "time"
    let showPomodoro = effectiveMode == "pomodoro"

    return VStack(spacing: Ink.gap) {
      if let running = studio.runningSession {
        Card {
          VStack(alignment: .leading, spacing: 10) {
            LiveSession(session: running)
            if TimeMath.isPomodoro(running) {
              TimelineView(.periodic(from: .now, by: 15)) { context in
                let live = PomodoroStats.summarize(allSessions, now: context.date).live
                if live.state == .running && live.sessionId == running.id {
                  let text = live.pendingCompletion == true
                    ? "即将记入完成"
                    : (live.chainPosition ?? 1) >= 2
                      ? "连续第 \(live.chainPosition ?? 1) 个番茄钟"
                      : "第 1 个番茄钟"
                  Text(text)
                    .font(Ink.micro).foregroundStyle(Ink.text2)
                    .padding(.horizontal, 10).padding(.vertical, 4)
                    .background(Ink.raised, in: Capsule())
                }
              }
            }
          }
        }
      }
      VStack(spacing: 10) {
        Picker("总览视图", selection: modeBinding) {
          Text("时间统计").tag("time")
          Text("番茄钟").tag("pomodoro")
        }
        .pickerStyle(.segmented)
        MonthBar(month: $overviewMonth)
      }
      if showTime {
        Card(icon: "clock", title: "全领域时间积累", meta: "\(domains.count) 个领域") {
        StatRow(items: [
          ("今日", Clock.span(todaySeconds)),
          (overviewMonth == currentMonth ? "本月" : overviewMonth, Clock.span(monthSeconds)),
          ("累计", Clock.span(allTime.totalSeconds)),
        ])
        Chart {
          ForEach(days, id: \.self) { day in
            BarMark(x: .value("日", Int(day.suffix(2)) ?? 0), y: .value("分钟", (allTime.daily[day] ?? 0) / 60), width: 6)
              .foregroundStyle(day == Day.today ? Ink.amber : Ink.text).clipShape(Capsule())
          }
        }.chartXAxis {
          AxisMarks(values: [1, 8, 15, 22, 29]) { AxisValueLabel().foregroundStyle(Ink.text3) }
        }.chartYAxis {
          AxisMarks(position: .trailing) {
            AxisGridLine().foregroundStyle(Ink.line)
            AxisValueLabel().foregroundStyle(Ink.text3)
          }
        }.frame(height: 140)
        Hairline()
        DurationHeatmapSection(daily: allTime.daily)
        Hairline()
        VStack(alignment: .leading, spacing: 0) {
          HStack {
            Text(overviewMonth == currentMonth ? "本月各领域投入" : "\(overviewMonth) 各领域投入")
              .font(Ink.meta).foregroundStyle(Ink.text2)
            Spacer()
            Text(Clock.span(monthSeconds)).font(Ink.micro).monospacedDigit().foregroundStyle(Ink.text3)
          }.padding(.bottom, 6)
          ForEach(Array(domainRows.enumerated()), id: \.element.0.id) { idx, row in
            if idx > 0 { Hairline() }
            Button {
              selectDomain(row.0.id)
            } label: {
              HStack {
                VStack(alignment: .leading, spacing: 2) {
                  Text(row.0.title).font(Ink.row).foregroundStyle(Ink.text).lineLimit(1)
                  if row.2 > 0 {
                    Text("\(row.2) 个番茄钟").font(Ink.micro).foregroundStyle(Ink.text3)
                  }
                }
                Spacer()
                Text(Clock.span(row.1))
                  .font(.system(size: 14, weight: .semibold, design: .rounded))
                  .monospacedDigit().foregroundStyle(Ink.text)
                Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Ink.text3)
              }.padding(.vertical, 10)
            }.buttonStyle(.plain)
          }
          if orphanSeconds > 0 || orphanPomos > 0 {
            if !domainRows.isEmpty { Hairline() }
            HStack {
              VStack(alignment: .leading, spacing: 2) {
                Text("已删除领域").font(Ink.row).foregroundStyle(Ink.text2).lineLimit(1)
                if orphanPomos > 0 {
                  Text("\(orphanPomos) 个番茄钟").font(Ink.micro).foregroundStyle(Ink.text3)
                }
              }
              Spacer()
              Text(Clock.span(orphanSeconds))
                .font(.system(size: 14, weight: .semibold, design: .rounded))
                .monospacedDigit().foregroundStyle(Ink.text2)
            }.padding(.vertical, 10)
          }
            if crossOverlap >= 60 {
              Text("各领域合计含跨领域重叠 \(Clock.span(crossOverlap))，全领域总量已自动去重。")
                .font(Ink.micro).foregroundStyle(Ink.text3).padding(.top, 6)
            }
          }
        }
      }
      if showPomodoro {
        PomodoroRhythmCard(
          summary: globalPomo,
          domains: domains,
          domainFilter: nil,
          activityFilter: nil,
          month: overviewMonth,
          showStreaks: true
        )
      }
    }
  }
}

struct StatusDot: View {
  let status: String
  var body: some View {
    Circle()
      .fill(status == "active" ? Ink.text : status == "resolved" ? Ink.live : .clear)
      .overlay(Circle().stroke(status == "discarded" ? Ink.text3 : Ink.text2, lineWidth: status == "active" || status == "resolved" ? 0 : 1.5))
      .frame(width: 8, height: 8)
  }
}

struct ManualSessionSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  let domain: Record
  let activity: Record?
  let problem: Record?
  let solution: Record?
  var event: Record? = nil
  var focus: Record? = nil
  @State private var title = ""
  @State private var day = Date()
  @State private var minutes = 30.0
  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("内容", text: $title)
          DatePicker("日期", selection: $day, in: ...Date(), displayedComponents: .date)
        }.listRowBackground(Ink.raised)
        Section {
          VStack(spacing: 10) {
            Text(Clock.span(minutes * 60)).font(Ink.figure).monospacedDigit().contentTransition(.numericText())
            Slider(value: $minutes, in: 5...480, step: 5)
            HStack {
              ForEach([15.0, 30, 45, 60, 90, 120], id: \.self) { m in
                Button(m < 60 ? "\(Int(m))m" : "\(Int(m) / 60)h\(Int(m) % 60 == 0 ? "" : "半")") { minutes = m }
                  .buttonStyle(.chip)
              }
            }
          }.frame(maxWidth: .infinity).animation(.snappy, value: minutes)
        } header: {
          Text("时长")
        }.listRowBackground(Ink.raised)
      }
      .scrollContentBackground(.hidden).background(Ink.card)
      .environment(\.locale, Locale(identifier: "zh_CN"))
      .navigationTitle("补记时间").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("保存") {
            var data: [String: JSONValue] = [
              "domainId": .string(domain.id), "title": .string(title.isEmpty ? domain.title : title),
              "day": .string(CalendarDays.string(day)), "elapsedSeconds": .number(minutes * 60),
              "status": .string("finished"), "manual": .bool(true), "segments": .array([]),
            ]
            if let event { data["eventId"] = .string(event.id) }
            if let activity { data["activityId"] = .string(activity.id) }
            if let problem { data["problemId"] = .string(problem.id) }
            if let solution { data["solutionId"] = .string(solution.id) }
            if let focus { data["focusId"] = .string(focus.id) }
            Task { if await studio.save("session", data) != nil { dismiss() } }
          }.fontWeight(.semibold)
        }
      }
    }.studioSheet().presentationDetents([.medium, .large])
      .onAppear { title = String(decoding: (event?.title ?? solution?.title ?? problem?.title ?? activity?.title ?? domain.title).utf16.prefix(500), as: UTF16.self) }
  }
}

extension String {
  func ifEmpty(_ fallback: String) -> String { isEmpty ? fallback : self }
}

struct DurationHeatmapSection: View {
  let daily: [String: Double]
  @State private var selectedDay = Day.today

  private func cellColor(level: Int, future: Bool) -> Color {
    if future { return .clear }
    switch level {
    case 1: return Ink.text.opacity(0.28)
    case 2: return Ink.text.opacity(0.50)
    case 3: return Ink.text.opacity(0.75)
    case 4: return Ink.text
    default: return Ink.raised
    }
  }

  var body: some View {
    let today = Day.today
    let weekdayIndex: Int = {
      guard let date = CalendarDays.date(today) else { return 0 }
      return CalendarDays.calendar.component(.weekday, from: date) - 1
    }()
    let gridStart = Day.shift(today, -(17 * 7 + weekdayIndex))
    let weeks: [[String]] = (0..<18).map { w in
      (0..<7).map { d in Day.shift(gridStart, w * 7 + d) }
    }
    let monthLabels: [Int: String] = {
      var raw: [(Int, String)] = []
      for (w, col) in weeks.enumerated() {
        if let first = col.first(where: { $0.hasSuffix("-01") && $0 <= today }),
           let m = Int(first.dropFirst(5).prefix(2)) {
          raw.append((w, "\(m)月"))
        } else if w == 0, let first = col.first, first <= today,
                  let m = Int(first.dropFirst(5).prefix(2)) {
          raw.append((0, "\(m)月"))
        }
      }
      if raw.count >= 2, raw[0].0 == 0, raw[1].0 < 3 {
        raw.removeFirst()
      }
      return Dictionary(uniqueKeysWithValues: raw)
    }()
    let peak = max(1.0, weeks.flatMap { $0 }.map { daily[$0] ?? 0 }.max() ?? 1.0)
    let inspectedDay = selectedDay <= today ? selectedDay : today
    let inspectedSeconds = daily[inspectedDay] ?? 0

    return VStack(alignment: .leading, spacing: 8) {
      HStack {
        Text("近 18 周 · 周日起").font(Ink.micro).foregroundStyle(Ink.text3)
        Spacer()
        HStack(spacing: 3) {
          Text("少").font(Ink.micro).foregroundStyle(Ink.text3)
          ForEach(0..<5, id: \.self) { lv in
            RoundedRectangle(cornerRadius: 2.8, style: .continuous)
              .fill(cellColor(level: lv, future: false))
              .frame(width: 9, height: 9)
          }
          Text("多").font(Ink.micro).foregroundStyle(Ink.text3)
        }
      }
      HStack(spacing: 3) {
        ForEach(0..<weeks.count, id: \.self) { w in
          VStack(spacing: 3) {
            ForEach(weeks[w], id: \.self) { d in
              let future = d > today
              let sec = daily[d] ?? 0
              let lv = sec <= 0 ? 0 : min(4, 1 + Int(floor((sec / peak) * 3.999)))
              let isSelected = !future && d == inspectedDay
              RoundedRectangle(cornerRadius: 3.5, style: .continuous)
                .fill(cellColor(level: lv, future: future))
                .aspectRatio(1, contentMode: .fit)
                .overlay {
                  if isSelected {
                    RoundedRectangle(cornerRadius: 3.5, style: .continuous)
                      .strokeBorder(Ink.text, lineWidth: 1.25)
                  } else if d == today {
                    RoundedRectangle(cornerRadius: 3.5, style: .continuous)
                      .strokeBorder(Ink.text2, lineWidth: 1)
                  }
                }
                .onTapGesture {
                  if !future { selectedDay = d }
                }
            }
            Color.clear
              .frame(height: 13)
              .overlay(alignment: w >= weeks.count - 2 ? .trailing : .leading) {
                if let label = monthLabels[w] {
                  Text(label)
                    .font(.system(size: 9.5))
                    .foregroundStyle(Ink.text3)
                    .lineLimit(1)
                    .fixedSize(horizontal: true, vertical: false)
                }
              }
              .padding(.top, 2)
          }
        }
      }
      Text("\(inspectedDay) · \(Clock.span(inspectedSeconds))")
        .font(Ink.micro).monospacedDigit().foregroundStyle(Ink.text2)
    }
  }
}

private struct PomodoroRhythmCard: View {
  let summary: PomodoroSummary
  let domains: [Record]
  let domainFilter: Record?
  let activityFilter: Record?
  let month: String
  let showStreaks: Bool
  @State private var selectedDay = Day.today
  @State private var limit = 6

  private static let shanghaiZone = TimeZone(identifier: "Asia/Shanghai")!
  private static let isoWithFraction = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
  private static let isoPlain = Date.ISO8601FormatStyle()
  private static let clockFormatter: DateFormatter = {
    let f = DateFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.timeZone = shanghaiZone
    f.dateFormat = "HH:mm"
    return f
  }()

  private func shanghaiClock(_ iso: String?) -> String {
    guard let iso else { return "" }
    guard let date = (try? Self.isoWithFraction.parse(iso)) ?? (try? Self.isoPlain.parse(iso)) else {
      return ""
    }
    return Self.clockFormatter.string(from: date)
  }

  private func pomodoroSpan(_ count: Int) -> String {
    guard count > 0 else { return "—" }
    let mins = count * 25
    if mins < 60 { return "\(mins)m" }
    let h = mins / 60
    let m = mins % 60
    return m == 0 ? "\(h)h" : "\(h)h \(String(format: "%02d", m))m"
  }

  private func padCount(_ count: Int) -> String {
    let safe = max(0, count)
    return safe < 10 ? "0\(safe)" : "\(safe)"
  }

  private func dotLevels(count: Int, step: Int, baseTier: Int = 1) -> [Int] {
    guard count > 0 else { return [0, 0, 0, 0, 0] }
    let slots = 5
    let maxTiers = 4 - baseTier + 1
    let safeStep = max(1, step)
    let units = min(slots * maxTiers, (count + safeStep - 1) / safeStep)
    let fullLaps = units / slots
    let rem = units % slots
    return (0..<slots).map { i in
      let passes = fullLaps + (i < rem ? 1 : 0)
      return passes == 0 ? 0 : min(4, baseTier + passes - 1)
    }
  }

  private func dotColor(level: Int) -> Color {
    switch level {
    case 1: return Ink.text.opacity(0.32)
    case 2: return Ink.text.opacity(0.56)
    case 3: return Ink.text.opacity(0.80)
    case 4: return Ink.text
    default: return Ink.raised
    }
  }

  private func cellColor(level: Int, future: Bool) -> Color {
    if future { return .clear }
    switch level {
    case 1: return Ink.text.opacity(0.28)
    case 2: return Ink.text.opacity(0.50)
    case 3: return Ink.text.opacity(0.75)
    case 4: return Ink.text
    default: return Ink.raised
    }
  }

  var body: some View {
    let today = Day.today
    let currentMonth = String(today.prefix(7))
    let globalSummary = summary
    let records: [PomodoroRecord]
    let dailyCounts: [String: Int]
    let dailyMaxStreak: [String: Int]
    let bestDayCount: Int
    let bestDay: String?
    let maxStreak: Int
    if let domainFilter {
      let filtered = globalSummary.records.filter {
        $0.domainId == domainFilter.id && (activityFilter == nil || $0.activityId == activityFilter?.id)
      }
      var counts: [String: Int] = [:]
      var best = 0
      var bestDate: String?
      for rec in filtered {
        let next = (counts[rec.day] ?? 0) + 1
        counts[rec.day] = next
        if next > best {
          best = next
          bestDate = rec.day
        }
      }
      records = filtered
      dailyCounts = counts
      dailyMaxStreak = [:]
      bestDayCount = best
      bestDay = bestDate
      maxStreak = 0
    } else {
      records = globalSummary.records
      dailyCounts = globalSummary.dailyCounts
      dailyMaxStreak = globalSummary.dailyMaxStreak
      bestDayCount = globalSummary.bestDayCount
      bestDay = globalSummary.bestDay
      maxStreak = globalSummary.maxStreak
    }
    let totalCompleted = records.count
    let todayCount = dailyCounts[today] ?? 0
    let monthCount = dailyCounts
      .filter { $0.key.hasPrefix(month) }
      .values.reduce(0, +)
    let domainNames = Dictionary(uniqueKeysWithValues: domains.map { ($0.id, $0.title) })

    // 18 weeks ending this week (Sunday on top) to fit iPhone widths cleanly.
    let weekdayIndex: Int = {
      guard let date = CalendarDays.date(today) else { return 0 }
      return CalendarDays.calendar.component(.weekday, from: date) - 1
    }()
    let gridStart = Day.shift(today, -(17 * 7 + weekdayIndex))
    let weeks: [[String]] = (0..<18).map { w in
      (0..<7).map { d in Day.shift(gridStart, w * 7 + d) }
    }
    let monthLabels: [Int: String] = {
      var raw: [(Int, String)] = []
      for (w, col) in weeks.enumerated() {
        if let first = col.first(where: { $0.hasSuffix("-01") && $0 <= today }),
           let m = Int(first.dropFirst(5).prefix(2)) {
          raw.append((w, "\(m)月"))
        } else if w == 0, let first = col.first, first <= today,
                  let m = Int(first.dropFirst(5).prefix(2)) {
          raw.append((0, "\(m)月"))
        }
      }
      if raw.count >= 2, raw[0].0 == 0, raw[1].0 < 3 {
        raw.removeFirst()
      }
      return Dictionary(uniqueKeysWithValues: raw)
    }()
    let peak = max(1, weeks.flatMap { $0 }.map { dailyCounts[$0] ?? 0 }.max() ?? 1)
    let inspectedDay = selectedDay <= today ? selectedDay : today
    let inspectedCount = dailyCounts[inspectedDay] ?? 0
    let inspectedStreak = showStreaks ? (dailyMaxStreak[inspectedDay] ?? 0) : 0
    let visibleRecords = Array(records.prefix(limit))
    let remaining = max(0, records.count - visibleRecords.count)
    let cardTitle = (activityFilter ?? domainFilter).map { "\($0.title) · 番茄钟节奏" } ?? "全领域番茄钟节奏"
    let cardMeta = showStreaks ? "全部领域 · 共 \(totalCompleted) 个" : "共 \(totalCompleted) 个"
    let monthLabel = month == currentMonth ? "本月" : month

    let metrics: [(String, Int, String, [Int], Bool)] = showStreaks ? [
      ("今日", todayCount, pomodoroSpan(todayCount), dotLevels(count: todayCount, step: 1, baseTier: 2), false),
      (monthLabel, monthCount, pomodoroSpan(monthCount), dotLevels(count: monthCount, step: 2, baseTier: 1), false),
      ("单日最高", bestDayCount, bestDay.map { String($0.dropFirst(5)) } ?? "—", dotLevels(count: bestDayCount, step: 1, baseTier: 2), false),
      ("最高连续", maxStreak, pomodoroSpan(maxStreak), dotLevels(count: maxStreak, step: 1, baseTier: 2), true),
    ] : [
      ("今日", todayCount, pomodoroSpan(todayCount), dotLevels(count: todayCount, step: 1, baseTier: 2), false),
      (monthLabel, monthCount, pomodoroSpan(monthCount), dotLevels(count: monthCount, step: 2, baseTier: 1), false),
      ("单日最高", bestDayCount, bestDay.map { String($0.dropFirst(5)) } ?? "—", dotLevels(count: bestDayCount, step: 1, baseTier: 2), false),
      ("累计", totalCompleted, pomodoroSpan(totalCompleted), dotLevels(count: totalCompleted, step: 5, baseTier: 1), false),
    ]

    return Card(icon: "timer", title: cardTitle, meta: cardMeta) {
      HStack(spacing: 0) {
        ForEach(Array(metrics.enumerated()), id: \.offset) { idx, item in
          if idx > 0 {
            Rectangle().fill(Ink.line).frame(width: 1)
          }
          VStack(alignment: .leading, spacing: 3) {
            Text(item.0).font(Ink.micro).foregroundStyle(Ink.text3).lineLimit(1)
            HStack(alignment: .center, spacing: 5) {
              Text(padCount(item.1))
                .font(.system(size: 16, weight: .medium, design: .rounded))
                .monospacedDigit().foregroundStyle(Ink.text)
              HStack(spacing: item.4 ? 1.5 : 2) {
                ForEach(0..<5, id: \.self) { dotIdx in
                  if item.4 {
                    Capsule()
                      .fill(dotColor(level: item.3[dotIdx]))
                      .frame(width: 5, height: 3.5)
                  } else {
                    Circle()
                      .fill(dotColor(level: item.3[dotIdx]))
                      .frame(width: 4, height: 4)
                  }
                }
              }
            }
            Text(item.2).font(.system(size: 10.5)).monospacedDigit().foregroundStyle(Ink.text3.opacity(0.75)).lineLimit(1)
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 9).padding(.vertical, 9)
        }
      }
      .background(Ink.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
      .overlay(
        RoundedRectangle(cornerRadius: 12, style: .continuous)
          .strokeBorder(Ink.line, lineWidth: 1)
      )
      Hairline()
      VStack(alignment: .leading, spacing: 8) {
        HStack {
          Text("近 18 周 · 周日起").font(Ink.micro).foregroundStyle(Ink.text3)
          Spacer()
          HStack(spacing: 3) {
            Text("少").font(Ink.micro).foregroundStyle(Ink.text3)
            ForEach(0..<5, id: \.self) { lv in
              RoundedRectangle(cornerRadius: 2.8, style: .continuous)
                .fill(cellColor(level: lv, future: false))
                .frame(width: 9, height: 9)
            }
            Text("多").font(Ink.micro).foregroundStyle(Ink.text3)
          }
        }
        HStack(spacing: 3) {
          ForEach(0..<weeks.count, id: \.self) { w in
            VStack(spacing: 3) {
              ForEach(weeks[w], id: \.self) { d in
                let future = d > today
                let count = dailyCounts[d] ?? 0
                let lv = count <= 0 ? 0 : min(4, 1 + Int(floor((Double(count) / Double(peak)) * 3.999)))
                let isSelected = !future && d == inspectedDay
                RoundedRectangle(cornerRadius: 3.5, style: .continuous)
                  .fill(cellColor(level: lv, future: future))
                  .aspectRatio(1, contentMode: .fit)
                  .overlay {
                    if isSelected {
                      RoundedRectangle(cornerRadius: 3.5, style: .continuous)
                        .strokeBorder(Ink.text, lineWidth: 1.25)
                    } else if d == today {
                      RoundedRectangle(cornerRadius: 3.5, style: .continuous)
                        .strokeBorder(Ink.text2, lineWidth: 1)
                    }
                  }
                  .onTapGesture {
                    if !future { selectedDay = d }
                  }
              }
              Color.clear
                .frame(height: 13)
                .overlay(alignment: w >= weeks.count - 2 ? .trailing : .leading) {
                  if let label = monthLabels[w] {
                    Text(label)
                      .font(.system(size: 9.5))
                      .foregroundStyle(Ink.text3)
                      .lineLimit(1)
                      .fixedSize(horizontal: true, vertical: false)
                  }
                }
                .padding(.top, 2)
            }
          }
        }
        Text(
          "\(inspectedDay) · \(inspectedCount) 个番茄钟" +
            (inspectedStreak >= 2 ? " · 最高连续 \(inspectedStreak) 个" : "")
        )
        .font(Ink.micro).monospacedDigit().foregroundStyle(Ink.text2)
      }
      Hairline()
      VStack(alignment: .leading, spacing: 0) {
        HStack {
          Text("番茄钟记录 · 每次 25 分钟").font(Ink.meta).foregroundStyle(Ink.text2)
          Spacer()
          Text("\(records.count) 条").font(Ink.micro).monospacedDigit().foregroundStyle(Ink.text3)
        }.padding(.bottom, 6)
        if records.isEmpty {
          EmptyNote(text: "完成满 25 分钟的番茄钟后会记在这里")
        } else {
          ForEach(Array(visibleRecords.enumerated()), id: \.element.id) { idx, rec in
            if idx > 0 { Hairline() }
            let domainName = rec.domainId.flatMap { domainNames[$0] }
            let clock = shanghaiClock(rec.endedAt)
            HStack(spacing: 8) {
              Text(String(rec.day.dropFirst(5)) + (clock.isEmpty ? "" : " \(clock)"))
                .font(.system(size: 11.5)).monospacedDigit().foregroundStyle(Ink.text3)
              VStack(alignment: .leading, spacing: 2) {
                Text(rec.title.isEmpty ? (domainName ?? "番茄钟") : rec.title)
                  .font(Ink.row).foregroundStyle(Ink.text).lineLimit(1)
                if showStreaks, let domainName, !rec.title.isEmpty, rec.title != domainName {
                  Text(domainName).font(Ink.micro).foregroundStyle(Ink.text3).lineLimit(1)
                }
              }
              Spacer(minLength: 4)
              if showStreaks && rec.chainLength >= 2 {
                Text("连击 \(rec.chainIndex)/\(rec.chainLength)")
                  .font(.system(size: 11, weight: .medium)).monospacedDigit()
                  .foregroundStyle(Ink.text2)
                  .padding(.horizontal, 6).padding(.vertical, 2)
                  .background(Ink.raised, in: Capsule())
              }
            }.padding(.vertical, 9)
          }
          if remaining > 0 {
            Button {
              limit += 20
            } label: {
              Text("加载更多（剩余 \(remaining) 条）")
                .font(Ink.meta).foregroundStyle(Ink.text2)
                .frame(maxWidth: .infinity).padding(.top, 8)
            }.buttonStyle(.plain)
          } else if limit > 6 {
            Button {
              limit = 6
            } label: {
              Text("收起记录")
                .font(Ink.meta).foregroundStyle(Ink.text2)
                .frame(maxWidth: .infinity).padding(.top, 8)
            }.buttonStyle(.plain)
          }
        }
      }
    }
  }
}
