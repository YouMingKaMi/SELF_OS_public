import CouncilCore
import SwiftUI

// MARK: - Schedule Tones & Helpers

enum ScheduleTone: String, CaseIterable, Identifiable {
  case `default`, slate, sage, amber, rose
  var id: String { rawValue }
  var label: String {
    switch self {
    case .default: "默认"
    case .slate: "灰蓝"
    case .sage: "鼠尾草"
    case .amber: "暖琥珀"
    case .rose: "灰玫瑰"
    }
  }
  var color: Color {
    switch self {
    case .default: Color(white: 0.68)
    case .slate: Color(red: 0.49, green: 0.58, blue: 0.68)
    case .sage: Color(red: 0.46, green: 0.61, blue: 0.52)
    case .amber: Color(red: 0.76, green: 0.58, blue: 0.34)
    case .rose: Color(red: 0.72, green: 0.47, blue: 0.52)
    }
  }
  var fill: Color { color.opacity(0.16) }

  static func of(_ raw: String) -> ScheduleTone {
    ScheduleTone(rawValue: raw) ?? .default
  }
}

enum ScheduleClock {
  static func minutes(_ hhmm: String?) -> Int {
    guard let hhmm else { return 0 }
    if hhmm == "24:00" { return 1440 }
    let parts = hhmm.split(separator: ":").compactMap { Int($0) }
    guard parts.count == 2 else { return 0 }
    return max(0, min(1440, parts[0] * 60 + parts[1]))
  }

  static func label(_ minutes: Int) -> String {
    let clamped = max(0, min(1440, minutes))
    if clamped == 1440 { return "24:00" }
    return String(format: "%02d:%02d", clamped / 60, clamped % 60)
  }

  static func nowMinutes(_ now: Date = Date()) -> Int {
    let comps = CalendarDays.calendar.dateComponents([.hour, .minute], from: now)
    return (comps.hour ?? 0) * 60 + (comps.minute ?? 0)
  }

  static func weekDays(containing day: String) -> [String] {
    let monday = FocusRules.focusPeriodStart(day: day, period: "week")
    return (0..<7).map { Day.shift(monday, $0) }
  }

  static func durationLabel(_ minutes: Int) -> String {
    guard minutes > 0 else { return "" }
    if minutes < 60 { return "\(minutes)m" }
    let h = minutes / 60
    let m = minutes % 60
    return m == 0 ? "\(h)h" : "\(h)h\(m)m"
  }

  static func repeatLabel(_ raw: String) -> String {
    switch raw {
    case "daily": "每天"
    case "weekly": "每周"
    case "monthly": "每月"
    case "yearly": "每年"
    default: "不重复"
    }
  }

  static func errorText(_ error: Error) -> String {
    let raw = error.localizedDescription
    let map: [String: String] = [
      "REQUIRED:title": "请填写日程标题",
      "REQUIRED:startDay": "请选择开始日期",
      "CALENDAR_INVALID_DATE_ORDER": "结束日期不能早于开始日期",
      "CALENDAR_ALL_DAY_HAS_TIME": "全天日程不能同时设置具体时刻",
      "INVALID_TIME:startTime": "请填写有效的开始时间",
      "INVALID_TIME:endTime": "请填写有效的结束时间",
      "CALENDAR_INVALID_TIME_ORDER": "同日日程的结束时间必须晚于开始时间",
      "CALENDAR_INVALID_REPEAT": "重复规则配置无效，请重新检查",
      "CALENDAR_INVALID_WEEKDAYS": "每周重复请至少选择一个星期",
      "CALENDAR_INVALID_REPEAT_UNTIL": "重复截止日不能早于开始日期",
      "CALENDAR_OCCURRENCE_NOT_FOUND": "未找到该次日程，可能已被其他设备修改",
      "CALENDAR_BATCH_TOO_LARGE": "关联例外日程超过单次修改上限（40 条）",
    ]
    return map[raw] ?? raw
  }

  static func isPast(day: String, endMinutes: Int, today: String, nowMins: Int) -> Bool {
    if day < today { return true }
    if day > today { return false }
    return endMinutes <= nowMins
  }

  static func importantDays(on day: String, from records: [Record]) -> [Record] {
    guard let date = CalendarDays.date(day) else { return [] }
    return records.filter { rec in
      guard let next = DayRule.next(rec, from: date) else { return false }
      return CalendarDays.string(next) == day
    }
  }

  static func timedTasks(on day: String, from tasks: [Record]) -> [Record] {
    tasks.filter { task in
      guard task.text("status") != "discarded" else { return false }
      let time = task.text("scheduleTime")
      guard !time.isEmpty else { return false }
      let s = TaskRules.schedule(task)
      switch s.kind {
      case "day", "deadline": return s.date == day
      case "range": return (s.start ?? "") <= day && (s.end ?? "") >= day
      default: return false
      }
    }.sorted { $0.text("scheduleTime") < $1.text("scheduleTime") }
  }
}

// Identifiable wrapper for sheets
struct OccurrenceSheetItem: Identifiable {
  let id: String
  let occurrence: CalendarOccurrence
  init(_ occurrence: CalendarOccurrence) {
    self.id = "\(occurrence.sourceId):\(occurrence.occurrenceDay):\(occurrence.day)"
    self.occurrence = occurrence
  }
}

// MARK: - Today Compact Schedule Card

struct TodayScheduleCard: View {
  @Environment(Studio.self) private var studio
  let today: String
  var onOpen: () -> Void = {}
  @State private var addingEvent = false
  @State private var selectedOccurrence: OccurrenceSheetItem?
  @State private var editingTask: Record?

  private enum RowItem: Identifiable {
    case event(CalendarOccurrence, startMin: Int, endMin: Int)
    case task(Record, startMin: Int, endMin: Int)
    var id: String {
      switch self {
      case .event(let occ, _, _): "ev:\(occ.sourceId):\(occ.occurrenceDay)"
      case .task(let rec, _, _): "tk:\(rec.id)"
      }
    }
    var startMin: Int {
      switch self {
      case .event(_, let s, _), .task(_, let s, _): s
      }
    }
    var endMin: Int {
      switch self {
      case .event(_, _, let e), .task(_, _, let e): e
      }
    }
  }

  var body: some View {
    let nowMins = ScheduleClock.nowMinutes()
    let occurrences = CalendarEventRules.expand(events: studio.all("calendarEvent"), rangeStart: today, rangeEnd: today)
    let allDayEvents = occurrences.filter(\.allDay)
    let timedEvents = occurrences.filter { !$0.allDay }
    let impDays = ScheduleClock.importantDays(on: today, from: studio.all("importantDay"))
    let timedTasks = ScheduleClock.timedTasks(on: today, from: studio.all("task"))

    let rows: [RowItem] = (
      timedEvents.map { occ in
        let s = ScheduleClock.minutes(occ.startTime)
        let e = occ.endTime.map(ScheduleClock.minutes) ?? min(1440, s + 60)
        return RowItem.event(occ, startMin: s, endMin: max(s + 15, e))
      } + timedTasks.map { task in
        let s = ScheduleClock.minutes(task.text("scheduleTime"))
        let dur = Int(task.number("scheduleDuration"))
        return RowItem.task(task, startMin: s, endMin: min(1440, s + (dur > 0 ? dur : 30)))
      }
    ).sorted { ($0.startMin, $0.id) < ($1.startMin, $1.id) }

    VStack(alignment: .leading, spacing: 12) {
      HStack(spacing: 8) {
        Button(action: onOpen) {
          HStack(spacing: 8) {
            Image(systemName: "calendar.day.timeline.left")
              .font(.system(size: 14, weight: .medium))
              .foregroundStyle(Ink.text2).frame(width: 18)
            Text("今日时间线").font(Ink.title).foregroundStyle(Ink.text)
            Spacer(minLength: 8)
            Text("\(allDayEvents.count + rows.count) 项")
              .font(Ink.meta).foregroundStyle(Ink.text3).monospacedDigit()
            Image(systemName: "chevron.right")
              .font(.system(size: 12, weight: .semibold)).foregroundStyle(Ink.text3)
          }.contentShape(Rectangle())
        }.buttonStyle(.plain)

        Button {
          addingEvent = true
        } label: {
          Image(systemName: "plus")
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(Ink.text2)
            .frame(width: 34, height: 34)
            .background(Ink.raised, in: Circle())
            .contentShape(Circle())
        }.buttonStyle(.plain).accessibilityLabel("添加今日日程")
      }

      if !impDays.isEmpty || !allDayEvents.isEmpty {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 6) {
            ForEach(impDays) { imp in
              HStack(spacing: 4) {
                Image(systemName: "gift").font(.system(size: 10))
                Text(imp.title).lineLimit(1)
              }
              .font(.system(size: 11.5, weight: .medium))
              .foregroundStyle(Ink.amber)
              .padding(.horizontal, 9).padding(.vertical, 4)
              .background(Ink.amber.opacity(0.14), in: Capsule())
            }
            ForEach(allDayEvents, id: \.sourceId) { occ in
              let tone = ScheduleTone.of(occ.data["tone"]?.stringValue ?? "")
              Button {
                selectedOccurrence = OccurrenceSheetItem(occ)
              } label: {
                HStack(spacing: 5) {
                  Circle().fill(tone.color).frame(width: 6, height: 6)
                  Text(occ.data["title"]?.stringValue ?? "").lineLimit(1)
                }
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(Ink.text)
                .padding(.horizontal, 9).padding(.vertical, 4)
                .background(tone.fill, in: Capsule())
              }.buttonStyle(.plain)
            }
          }
        }
      }

      if rows.isEmpty && allDayEvents.isEmpty && impDays.isEmpty {
        Text("今天暂无定时安排，可点右上角「+」记下约定或前往日程排入任务。")
          .font(Ink.meta).foregroundStyle(Ink.text3)
      } else if !rows.isEmpty {
        VStack(spacing: 0) {
          ForEach(Array(rows.prefix(5).enumerated()), id: \.element.id) { idx, item in
            if idx > 0 { Hairline() }
            let past = ScheduleClock.isPast(day: today, endMinutes: item.endMin, today: today, nowMins: nowMins)
            switch item {
            case .event(let occ, _, _):
              let tone = ScheduleTone.of(occ.data["tone"]?.stringValue ?? "")
              Button {
                selectedOccurrence = OccurrenceSheetItem(occ)
              } label: {
                HStack(alignment: .top, spacing: 10) {
                  Text(occ.startTime ?? "")
                    .font(.system(size: 12, weight: .medium, design: .monospaced))
                    .foregroundStyle(past ? Ink.text3 : Ink.text2)
                    .frame(width: 42, alignment: .leading)
                    .padding(.top, 2)
                  RoundedRectangle(cornerRadius: 2).fill(tone.color).frame(width: 3, height: 22)
                  VStack(alignment: .leading, spacing: 2) {
                    Text(occ.data["title"]?.stringValue ?? "")
                      .font(Ink.row).foregroundStyle(past ? Ink.text3 : Ink.text)
                      .lineLimit(2).multilineTextAlignment(.leading)
                    if let loc = occ.data["location"]?.stringValue, !loc.isEmpty {
                      Text(loc).font(.system(size: 11.5)).foregroundStyle(Ink.text3).lineLimit(1)
                    }
                  }
                  Spacer(minLength: 6)
                  if let end = occ.endTime {
                    Text("→ \(end)").font(.system(size: 11, design: .monospaced)).foregroundStyle(Ink.text3)
                      .lineLimit(1).fixedSize(horizontal: true, vertical: false).layoutPriority(1)
                      .padding(.top, 2)
                  }
                }
                .padding(.vertical, 9)
                .opacity(past ? 0.62 : 1)
                .contentShape(Rectangle())
              }.buttonStyle(.plain)

            case .task(let task, _, _):
              let done = task.text("status") == "completed"
              let dur = Int(task.number("scheduleDuration"))
              HStack(alignment: .top, spacing: 8) {
                Text(task.text("scheduleTime"))
                  .font(.system(size: 12, weight: .medium, design: .monospaced))
                  .foregroundStyle(done ? Ink.text3 : Ink.text2)
                  .lineLimit(1).fixedSize(horizontal: true, vertical: false)
                  .frame(width: 44, alignment: .leading)
                  .padding(.top, 8)
                Button {
                  Task { await studio.task(task, done ? "reopen" : "complete") }
                } label: {
                  Ring(value: done ? 1 : 0, size: 19)
                    .frame(width: 36, height: 36).contentShape(Rectangle())
                }.buttonStyle(.plain).padding(.horizontal, -6)
                Button {
                  editingTask = task
                } label: {
                  HStack(alignment: .top) {
                    Text(task.title)
                      .font(Ink.row)
                      .foregroundStyle(done ? Ink.text3 : Ink.text)
                      .strikethrough(done, color: Ink.text3)
                      .lineLimit(2).multilineTextAlignment(.leading)
                    Spacer(minLength: 6)
                    if dur > 0 {
                      Text(ScheduleClock.durationLabel(dur))
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(Ink.text3)
                        .lineLimit(1).fixedSize(horizontal: true, vertical: false).layoutPriority(1)
                        .padding(.top, 2)
                    }
                  }.padding(.top, 6).contentShape(Rectangle())
                }.buttonStyle(.plain)
              }.padding(.vertical, 4)
            }
          }
        }
        if rows.count > 5 {
          Button(action: onOpen) {
            Text("查看全部 \(rows.count) 项安排")
              .font(Ink.meta).monospacedDigit().foregroundStyle(Ink.text2)
              .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
          }.buttonStyle(.plain)
        }
      }
    }
    .padding(Ink.pad)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Ink.card, in: RoundedRectangle(cornerRadius: Ink.radius, style: .continuous))
    .sheet(isPresented: $addingEvent) {
      CalendarEventEditorSheet(initialDay: today, initialStartTime: nil, editingOccurrence: nil)
    }
    .sheet(item: $selectedOccurrence) { item in
      CalendarEventDetailSheet(occurrence: item.occurrence)
    }
    .sheet(item: $editingTask) { rec in
      TaskSheet(record: rec)
    }
  }
}

// MARK: - Schedule Main Screen

struct ScheduleScreen: View {
  @Environment(\.businessDay) private var businessDay
  @Environment(Studio.self) private var studio
  @State private var selectedDay: String
  @State private var viewMode = "compact" // "compact" | "grid"

  init(initialDay: String? = nil) {
    let day = (initialDay?.isEmpty == false) ? initialDay! : Day.today
    _selectedDay = State(initialValue: day)
  }
  @State private var showTrace = false
  @State private var addingEvent = false
  @State private var draftHour: String? = nil
  @State private var showTimeBlock = false
  @State private var selectedOccurrence: OccurrenceSheetItem?
  @State private var editingTask: Record?

  private enum TimelineEntry: Identifiable {
    case event(CalendarOccurrence, startMin: Int, endMin: Int)
    case task(Record, startMin: Int, endMin: Int)
    case trace(PracticeInterval, title: String)

    var id: String {
      switch self {
      case .event(let occ, _, _): "ev:\(occ.sourceId):\(occ.occurrenceDay):\(occ.day)"
      case .task(let rec, _, _): "tk:\(rec.id)"
      case .trace(let iv, _): "tr:\(iv.id)"
      }
    }
    var startMin: Int {
      switch self {
      case .event(_, let s, _), .task(_, let s, _): s
      case .trace(let iv, _): iv.startMinutes
      }
    }
    var endMin: Int {
      switch self {
      case .event(_, _, let e), .task(_, _, let e): e
      case .trace(let iv, _): iv.endMinutes
      }
    }
  }

  var body: some View {
    let today = businessDay
    let week = ScheduleClock.weekDays(containing: selectedDay)
    let allEvents = studio.all("calendarEvent")
    let allTasks = studio.all("task")
    let sessions = studio.all("session")
    let weekOccurrences = CalendarEventRules.expand(
      events: allEvents, rangeStart: week.first ?? selectedDay, rangeEnd: week.last ?? selectedDay)
    let byDayCount = Dictionary(grouping: weekOccurrences, by: \.day).mapValues(\.count)

    let dayOccurrences = weekOccurrences.filter { $0.day == selectedDay }
    let allDayEvents = dayOccurrences.filter(\.allDay)
    let timedEvents = dayOccurrences.filter { !$0.allDay }
    let impDays = ScheduleClock.importantDays(on: selectedDay, from: studio.all("importantDay"))
    let timedTasks = ScheduleClock.timedTasks(on: selectedDay, from: allTasks)
    let traces = showTrace ? CalendarEventRules.practiceIntervals(sessions: sessions, day: selectedDay, now: Date()) : []
    let sessionById = Dictionary(uniqueKeysWithValues: sessions.map { ($0.id, $0) })

    let entries: [TimelineEntry] = (
      timedEvents.map { occ in
        let s = ScheduleClock.minutes(occ.startTime)
        let e = occ.endTime.map(ScheduleClock.minutes) ?? min(1440, s + 60)
        return TimelineEntry.event(occ, startMin: s, endMin: max(s + 15, e))
      }
      + timedTasks.map { task in
        let s = ScheduleClock.minutes(task.text("scheduleTime"))
        let dur = Int(task.number("scheduleDuration"))
        return TimelineEntry.task(task, startMin: s, endMin: min(1440, s + (dur > 0 ? dur : 30)))
      }
      + traces.map { iv in
        TimelineEntry.trace(iv, title: sessionById[iv.sessionId]?.title ?? "推进记录")
      }
    ).sorted { ($0.startMin, $0.id) < ($1.startMin, $1.id) }

    Page {
      // 1. Day & Week Strip Header
      Card {
        VStack(spacing: 12) {
          HStack(spacing: 10) {
            Button {
              selectedDay = Day.shift(selectedDay, -1)
            } label: {
              Image(systemName: "chevron.left")
                .font(.system(size: 14, weight: .semibold)).foregroundStyle(Ink.text2)
                .frame(width: 30, height: 30).background(Ink.raised, in: Circle())
            }.buttonStyle(.plain)

            VStack(alignment: .leading, spacing: 2) {
              Text("\(Day.short(selectedDay)) · 周\(Day.weekday(selectedDay))")
                .font(.system(size: 18, weight: .bold)).foregroundStyle(Ink.text)
              Text(selectedDay == today ? "今天" : selectedDay)
                .font(.system(size: 11.5, design: .monospaced))
                .foregroundStyle(selectedDay == today ? Ink.amber : Ink.text3)
            }

            Spacer()

            if selectedDay != today {
              Button("今天") { selectedDay = today }
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(Ink.text)
                .padding(.horizontal, 10).padding(.vertical, 5)
                .background(Ink.raised, in: Capsule())
                .buttonStyle(.plain)
            }

            Button {
              selectedDay = Day.shift(selectedDay, 1)
            } label: {
              Image(systemName: "chevron.right")
                .font(.system(size: 14, weight: .semibold)).foregroundStyle(Ink.text2)
                .frame(width: 30, height: 30).background(Ink.raised, in: Circle())
            }.buttonStyle(.plain)
          }

          // 7-day strip
          HStack(spacing: 4) {
            ForEach(week, id: \.self) { day in
              let isSelected = day == selectedDay
              let isToday = day == today
              let hasDots = (byDayCount[day] ?? 0) > 0 || !ScheduleClock.timedTasks(on: day, from: allTasks).isEmpty
              Button {
                selectedDay = day
              } label: {
                VStack(spacing: 5) {
                  Text(Day.weekday(day))
                    .font(.system(size: 11))
                    .foregroundStyle(isSelected ? .black.opacity(0.68) : Ink.text3)
                  Text(String(Int(day.suffix(2)) ?? 0))
                    .font(.system(size: 14, weight: isSelected || isToday ? .bold : .medium, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(isSelected ? .black : isToday ? Ink.amber : Ink.text)
                  Circle()
                    .fill(hasDots ? (isSelected ? Color.black.opacity(0.6) : Ink.text2) : Color.clear)
                    .frame(width: 4, height: 4)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 7)
                .background(
                  isSelected ? Ink.text : (isToday ? Ink.raised : Color.clear),
                  in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                )
              }.buttonStyle(.plain)
            }
          }

          // Mode + Controls Row
          HStack(spacing: 8) {
            Picker("模式", selection: $viewMode) {
              Text("紧凑时间线").tag("compact")
              Text("24h 轴").tag("grid")
            }.pickerStyle(.segmented)

            Button {
              showTrace.toggle()
            } label: {
              HStack(spacing: 4) {
                Circle().fill(showTrace ? Ink.live : Ink.text3).frame(width: 6, height: 6)
                Text("轨迹").font(.system(size: 12, weight: .medium)).lineLimit(1)
              }
              .fixedSize(horizontal: true, vertical: false)
              .foregroundStyle(showTrace ? Ink.text : Ink.text3)
              .padding(.horizontal, 10).frame(height: 30)
              .background(showTrace ? Ink.raised : Color.clear, in: Capsule())
              .overlay(Capsule().stroke(Ink.line, lineWidth: 1))
            }.buttonStyle(.plain).accessibilityLabel("切换实际轨迹对照")
          }
        }
      }

      // 2. All-Day & Important Days
      if !impDays.isEmpty || !allDayEvents.isEmpty {
        Card(icon: "sun.max", title: "全天与重要日子", meta: "\(impDays.count + allDayEvents.count)") {
          VStack(alignment: .leading, spacing: 8) {
            ForEach(impDays) { imp in
              HStack(spacing: 8) {
                Image(systemName: "gift.fill").font(.system(size: 12)).foregroundStyle(Ink.amber)
                Text(imp.title).font(Ink.row).foregroundStyle(Ink.text).lineLimit(2)
                Spacer(minLength: 6)
                Text("重要日子").font(.system(size: 11)).foregroundStyle(Ink.amber)
                  .lineLimit(1).fixedSize(horizontal: true, vertical: false).layoutPriority(1)
              }
              .padding(.horizontal, 12).padding(.vertical, 9)
              .background(Ink.amber.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            ForEach(allDayEvents, id: \.sourceId) { occ in
              let tone = ScheduleTone.of(occ.data["tone"]?.stringValue ?? "")
              Button {
                selectedOccurrence = OccurrenceSheetItem(occ)
              } label: {
                HStack(spacing: 8) {
                  RoundedRectangle(cornerRadius: 2).fill(tone.color).frame(width: 3, height: 18)
                  Text(occ.data["title"]?.stringValue ?? "")
                    .font(Ink.row).foregroundStyle(Ink.text).lineLimit(2).multilineTextAlignment(.leading)
                  Spacer(minLength: 6)
                  if occ.startDay != occ.endDay {
                    Text("\(Day.short(occ.startDay))–\(Day.short(occ.endDay))")
                      .font(.system(size: 11, design: .monospaced)).foregroundStyle(Ink.text3)
                      .lineLimit(1).fixedSize(horizontal: true, vertical: false).layoutPriority(1)
                  } else {
                    Text("全天").font(.system(size: 11)).foregroundStyle(Ink.text3)
                      .lineLimit(1).fixedSize(horizontal: true, vertical: false).layoutPriority(1)
                  }
                }
                .padding(.horizontal, 12).padding(.vertical, 9)
                .background(tone.fill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .contentShape(Rectangle())
              }.buttonStyle(.plain)
            }
          }
        }
      }

      // 3. Main Timeline: Compact vs 24h Hour Grid
      if viewMode == "compact" {
        compactTimeline(entries: entries, today: today)
      } else {
        hourGrid(timedEvents: timedEvents, timedTasks: timedTasks, traces: traces, sessionById: sessionById, today: today)
      }
    }
    .studioScreen("日程")
    .onChange(of: businessDay) { previous, current in
      guard !addingEvent && !showTimeBlock else { return }
      selectedDay = BusinessDate.following(selectedDay, from: previous, to: current)
    }
    .toolbar(.hidden, for: .tabBar)
    .toolbar {
      ToolbarItemGroup(placement: .topBarTrailing) {
        Button {
          showTimeBlock = true
        } label: {
          Image(systemName: "checklist.unchecked")
        }.accessibilityLabel("排入未排时任务")
        Button {
          draftHour = nil
          addingEvent = true
        } label: {
          Image(systemName: "plus")
        }.accessibilityLabel("新建日程")
      }
    }
    .sheet(isPresented: $addingEvent) {
      CalendarEventEditorSheet(initialDay: selectedDay, initialStartTime: draftHour, editingOccurrence: nil)
    }
    .sheet(item: $selectedOccurrence) { item in
      CalendarEventDetailSheet(occurrence: item.occurrence)
    }
    .sheet(isPresented: $showTimeBlock) {
      TimeBlockSheet(targetDay: selectedDay)
    }
    .sheet(item: $editingTask) { rec in
      TaskSheet(record: rec)
    }
  }

  // MARK: Compact Timeline

  @ViewBuilder
  private func compactTimeline(entries: [TimelineEntry], today: String) -> some View {
    let nowMins = ScheduleClock.nowMinutes()
    Card(
      icon: "clock",
      title: "时间线",
      meta: entries.isEmpty ? nil : "\(entries.count) 项"
    ) {
      if entries.isEmpty {
        VStack(alignment: .leading, spacing: 12) {
          EmptyNote(text: "这一天还没有带时刻的日程或任务，空时段已自动折叠。", icon: "calendar.day.timeline.left")
          HStack(spacing: 8) {
            Button("新建日程") {
              draftHour = nil
              addingEvent = true
            }.buttonStyle(PillStyle(prominent: true, compact: true))
            Button("从任务排入") {
              showTimeBlock = true
            }.buttonStyle(PillStyle(prominent: false, compact: true))
          }
        }
      } else {
        VStack(spacing: 10) {
          ForEach(entries) { entry in
            let past = ScheduleClock.isPast(day: selectedDay, endMinutes: entry.endMin, today: today, nowMins: nowMins)
            switch entry {
            case .event(let occ, _, _):
              let tone = ScheduleTone.of(occ.data["tone"]?.stringValue ?? "")
              let loc = occ.data["location"]?.stringValue ?? ""
              let focusTitle = occ.data["focusId"]?.stringValue.flatMap { studio.record($0, in: "focus")?.title }
              Button {
                selectedOccurrence = OccurrenceSheetItem(occ)
              } label: {
                HStack(alignment: .top, spacing: 10) {
                  VStack(alignment: .trailing, spacing: 2) {
                    Text(occ.startTime ?? "")
                      .font(.system(size: 13, weight: .semibold, design: .monospaced))
                      .foregroundStyle(past ? Ink.text3 : Ink.text)
                      .lineLimit(1).fixedSize(horizontal: true, vertical: false)
                    if let end = occ.endTime {
                      Text(end)
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(Ink.text3)
                        .lineLimit(1).fixedSize(horizontal: true, vertical: false)
                    }
                  }.frame(width: 48, alignment: .trailing)

                  VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                      Text(occ.data["title"]?.stringValue ?? "")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(past ? Ink.text2 : Ink.text)
                        .lineLimit(2).multilineTextAlignment(.leading)
                      Spacer(minLength: 4)
                      if occ.isRecurring {
                        Image(systemName: "repeat")
                          .font(.system(size: 11))
                          .foregroundStyle(Ink.text3)
                      }
                    }
                    if !loc.isEmpty || focusTitle != nil {
                      ViewThatFits(in: .horizontal) {
                        HStack(spacing: 8) {
                          if !loc.isEmpty {
                            Label(loc, systemImage: "mappin").fixedSize(horizontal: true, vertical: false)
                          }
                          if let focusTitle {
                            Label(focusTitle, systemImage: "target").fixedSize(horizontal: true, vertical: false)
                          }
                        }
                        VStack(alignment: .leading, spacing: 2) {
                          if !loc.isEmpty {
                            Label(loc, systemImage: "mappin").lineLimit(1)
                          }
                          if let focusTitle {
                            Label(focusTitle, systemImage: "target").lineLimit(1)
                          }
                        }
                      }.font(.system(size: 11.5)).foregroundStyle(Ink.text3)
                    }
                  }
                  .padding(.leading, 13).padding(.trailing, 12).padding(.vertical, 10)
                  .frame(maxWidth: .infinity, alignment: .leading)
                  .overlay(alignment: .leading) {
                    RoundedRectangle(cornerRadius: 2).fill(tone.color).frame(width: 3)
                      .padding(.vertical, 10).padding(.leading, 4)
                  }
                  .background(tone.fill, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
                .opacity(past ? 0.58 : 1)
                .contentShape(Rectangle())
              }.buttonStyle(.plain)

            case .task(let task, let s, let e):
              let done = task.text("status") == "completed"
              let dur = Int(task.number("scheduleDuration"))
              HStack(alignment: .top, spacing: 10) {
                VStack(alignment: .trailing, spacing: 2) {
                  Text(ScheduleClock.label(s))
                    .font(.system(size: 13, weight: .semibold, design: .monospaced))
                    .foregroundStyle(done ? Ink.text3 : Ink.text2)
                    .lineLimit(1).fixedSize(horizontal: true, vertical: false)
                  if dur > 0 {
                    Text(ScheduleClock.label(e))
                      .font(.system(size: 11, design: .monospaced))
                      .foregroundStyle(Ink.text3)
                      .lineLimit(1).fixedSize(horizontal: true, vertical: false)
                  }
                }.frame(width: 48, alignment: .trailing)

                HStack(spacing: 8) {
                  Button {
                    Task { await studio.task(task, done ? "reopen" : "complete") }
                  } label: {
                    Ring(value: done ? 1 : 0, size: 21)
                      .frame(width: 36, height: 36).contentShape(Rectangle())
                  }.buttonStyle(.plain).padding(.horizontal, -6)
                    .sensoryFeedback(.success, trigger: done) { _, new in new }

                  Button {
                    editingTask = task
                  } label: {
                    VStack(alignment: .leading, spacing: 3) {
                      HStack(spacing: 6) {
                        Text(task.title)
                          .font(.system(size: 15, weight: .medium))
                          .foregroundStyle(done ? Ink.text3 : Ink.text)
                          .strikethrough(done, color: Ink.text3)
                          .lineLimit(2).multilineTextAlignment(.leading)
                        Spacer(minLength: 4)
                        Text("任务")
                          .font(.system(size: 10.5))
                          .foregroundStyle(Ink.text3)
                          .lineLimit(1).fixedSize(horizontal: true, vertical: false).layoutPriority(1)
                          .padding(.horizontal, 6).padding(.vertical, 2)
                          .background(Ink.card, in: Capsule())
                      }
                      if dur > 0 {
                        Text("预计 \(ScheduleClock.durationLabel(dur))")
                          .font(.system(size: 11.5)).monospacedDigit().foregroundStyle(Ink.text3)
                      }
                    }.contentShape(Rectangle())
                  }.buttonStyle(.plain)
                }
                .padding(.horizontal, 12).padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Ink.raised, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
              }

            case .trace(let iv, let title):
              HStack(alignment: .top, spacing: 10) {
                VStack(alignment: .trailing, spacing: 2) {
                  Text(ScheduleClock.label(iv.startMinutes))
                    .font(.system(size: 12, design: .monospaced)).foregroundStyle(Ink.live)
                    .lineLimit(1).fixedSize(horizontal: true, vertical: false)
                  Text(ScheduleClock.label(iv.endMinutes))
                    .font(.system(size: 11, design: .monospaced)).foregroundStyle(Ink.text3)
                    .lineLimit(1).fixedSize(horizontal: true, vertical: false)
                }.frame(width: 48, alignment: .trailing)

                HStack(spacing: 8) {
                  Circle().fill(Ink.live).frame(width: 7, height: 7)
                  VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.system(size: 13.5, weight: .medium)).foregroundStyle(Ink.text2).lineLimit(1)
                    Text("实际推进 · \(ScheduleClock.durationLabel(max(1, iv.endMinutes - iv.startMinutes)))")
                      .font(.system(size: 11)).monospacedDigit().foregroundStyle(Ink.live)
                  }
                  Spacer()
                }
                .padding(.horizontal, 12).padding(.vertical, 8)
                .background(Ink.live.opacity(0.10), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .overlay(
                  RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(Ink.live.opacity(0.32), style: StrokeStyle(lineWidth: 1, dash: [4, 3]))
                )
              }
            }
          }
        }
      }
    }
  }

  // MARK: 24-Hour Time Grid

  private func hourGrid(
    timedEvents: [CalendarOccurrence], timedTasks: [Record],
    traces: [PracticeInterval], sessionById: [String: Record], today: String
  ) -> some View {
    let hourHeight: CGFloat = 56
    let nowMins = ScheduleClock.nowMinutes()

    let gridHeight = hourHeight * 24

    return Card(icon: "clock", title: "24 小时时间轴", meta: "点整点可新建") {
      ZStack(alignment: .topLeading) {
        // Hour background rows
        VStack(spacing: 0) {
          ForEach(0..<24, id: \.self) { hour in
            Button {
              draftHour = String(format: "%02d:00", hour)
              addingEvent = true
            } label: {
              HStack(alignment: .top, spacing: 10) {
                Text(String(format: "%02d:00", hour))
                  .font(.system(size: 11, design: .monospaced))
                  .foregroundStyle(Ink.text3)
                  .lineLimit(1).fixedSize(horizontal: true, vertical: false)
                  .frame(width: 42, alignment: .trailing)
                  .offset(y: -6)
                VStack(spacing: 0) {
                  Hairline()
                  Spacer()
                }
              }
              .frame(height: hourHeight)
              .contentShape(Rectangle())
            }.buttonStyle(.plain)
          }
        }

        // Practice trace bars (right edge subtle band)
        ForEach(traces) { iv in
          let top = max(0, min(gridHeight - 18, CGFloat(iv.startMinutes) / 60 * hourHeight))
          let rawH = max(0, CGFloat(iv.endMinutes - iv.startMinutes) / 60 * hourHeight)
          let height = max(18, min(rawH, gridHeight - top))
          HStack(spacing: 4) {
            Capsule().fill(Ink.live).frame(width: 3)
            Text(sessionById[iv.sessionId]?.title ?? "推进")
              .font(.system(size: 10.5, weight: .medium)).foregroundStyle(Ink.live).lineLimit(1)
            Spacer(minLength: 0)
          }
          .padding(.horizontal, 6).padding(.vertical, 3)
          .frame(maxWidth: .infinity, alignment: .leading)
          .frame(height: height, alignment: .top)
          .background(Ink.live.opacity(0.12), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
          .padding(.leading, 50)
          .offset(y: top)
          .allowsHitTesting(false)
        }

        // Timed Calendar Events
        ForEach(timedEvents, id: \.sourceId) { occ in
          let s = ScheduleClock.minutes(occ.startTime)
          let e = min(1440, max(s + 25, occ.endTime.map(ScheduleClock.minutes) ?? min(1440, s + 60)))
          let top = max(0, min(gridHeight - 30, CGFloat(s) / 60 * hourHeight))
          let height = max(30, min(max(30, CGFloat(e - s) / 60 * hourHeight - 2), gridHeight - top))
          let tone = ScheduleTone.of(occ.data["tone"]?.stringValue ?? "")
          let past = ScheduleClock.isPast(day: selectedDay, endMinutes: e, today: today, nowMins: nowMins)

          Button {
            selectedOccurrence = OccurrenceSheetItem(occ)
          } label: {
            HStack(spacing: 8) {
              RoundedRectangle(cornerRadius: 2).fill(tone.color).frame(width: 3)
              VStack(alignment: .leading, spacing: 2) {
                Text(occ.data["title"]?.stringValue ?? "")
                  .font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.text).lineLimit(1)
                if height >= 48 {
                  Text("\(occ.startTime ?? "")\(occ.endTime.map { " – \($0)" } ?? "")")
                    .font(.system(size: 10.5, design: .monospaced)).foregroundStyle(Ink.text3).lineLimit(1)
                }
              }
              Spacer(minLength: 0)
            }
            .padding(.horizontal, 8).padding(.vertical, height < 36 ? 3 : 5)
            .frame(maxWidth: .infinity, alignment: .leading)
            .frame(height: height, alignment: .top)
            .background(tone.fill, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(tone.color.opacity(0.35), lineWidth: 0.75))
            .opacity(past ? 0.58 : 1)
          }
          .buttonStyle(.plain)
          .padding(.leading, 50)
          .offset(y: top)
        }

        // Timed Tasks
        ForEach(timedTasks) { task in
          let s = ScheduleClock.minutes(task.text("scheduleTime"))
          let dur = max(25, Int(task.number("scheduleDuration")) > 0 ? Int(task.number("scheduleDuration")) : 30)
          let top = max(0, min(gridHeight - 30, CGFloat(s) / 60 * hourHeight))
          let height = max(30, min(max(30, CGFloat(dur) / 60 * hourHeight - 2), gridHeight - top))
          let done = task.text("status") == "completed"

          HStack(spacing: 8) {
            Button {
              Task { await studio.task(task, done ? "reopen" : "complete") }
            } label: {
              Ring(value: done ? 1 : 0, size: 17)
            }.buttonStyle(.plain)
            Button {
              editingTask = task
            } label: {
              Text(task.title)
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(done ? Ink.text3 : Ink.text)
                .strikethrough(done, color: Ink.text3)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
            }.buttonStyle(.plain)
          }
          .padding(.horizontal, 8).padding(.vertical, height < 36 ? 3 : 5)
          .frame(height: height, alignment: .top)
          .background(Ink.raised, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
          .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(Ink.line, lineWidth: 1))
          .padding(.leading, 50)
          .offset(y: top)
        }

        // Current Time Needle (today only)
        if selectedDay == today {
          let y = CGFloat(nowMins) / 60 * hourHeight
          HStack(spacing: 4) {
            Circle().fill(Ink.amber).frame(width: 7, height: 7)
            Rectangle().fill(Ink.amber).frame(height: 1.5)
          }
          .padding(.leading, 44)
          .offset(y: y - 3.5)
          .allowsHitTesting(false)
        }
      }
      .frame(height: hourHeight * 24, alignment: .top)
      .padding(.top, 6)
    }
  }
}

// MARK: - Event Detail & Recurring Delete Scope

struct CalendarEventDetailSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  let occurrence: CalendarOccurrence
  @State private var editing = false
  @State private var confirmDelete = false
  @State private var deleteError: String?

  var body: some View {
    let tone = ScheduleTone.of(occurrence.data["tone"]?.stringValue ?? "")
    let title = occurrence.data["title"]?.stringValue ?? ""
    let loc = occurrence.data["location"]?.stringValue ?? ""
    let note = occurrence.data["note"]?.stringValue ?? ""
    let focusTitle = occurrence.data["focusId"]?.stringValue.flatMap { studio.record($0, in: "focus")?.title }
    let rep = occurrence.data["repeat"]?.stringValue ?? "none"

    NavigationStack {
      Page {
        Card {
          VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
              Circle().fill(tone.color).frame(width: 10, height: 10)
              Text(tone.label).font(.system(size: 12)).foregroundStyle(Ink.text3)
              if occurrence.isRecurring {
                Label(ScheduleClock.repeatLabel(rep == "none" ? "weekly" : rep), systemImage: "repeat")
                  .font(.system(size: 11.5)).foregroundStyle(Ink.text2)
                  .padding(.horizontal, 8).padding(.vertical, 3)
                  .background(Ink.raised, in: Capsule())
              }
              Spacer()
            }
            Text(title).font(.system(size: 23, weight: .bold)).foregroundStyle(Ink.text)

            HStack(spacing: 8) {
              Image(systemName: "clock").foregroundStyle(Ink.text3)
              if occurrence.allDay {
                Text(occurrence.startDay == occurrence.endDay
                  ? "\(occurrence.startDay) · 全天"
                  : "\(occurrence.startDay) 至 \(occurrence.endDay) · 全天")
                  .font(Ink.row).foregroundStyle(Ink.text2)
              } else {
                Text("\(occurrence.day)  \(occurrence.startTime ?? "")\(occurrence.endTime.map { " – \($0)" } ?? "")")
                  .font(Ink.row).monospacedDigit().foregroundStyle(Ink.text2)
              }
            }

            if !loc.isEmpty {
              HStack(spacing: 8) {
                Image(systemName: "mappin.and.ellipse").foregroundStyle(Ink.text3)
                Text(loc).font(Ink.row).foregroundStyle(Ink.text2)
              }
            }
            if let focusTitle {
              HStack(spacing: 8) {
                Image(systemName: "target").foregroundStyle(Ink.text3)
                Text("所属焦点：\(focusTitle)").font(Ink.meta).foregroundStyle(Ink.text2)
              }
            }
            if !note.isEmpty {
              Hairline()
              Text(note).font(Ink.body).foregroundStyle(Ink.text2)
            }
          }
        }

        if let deleteError {
          Text(deleteError).font(Ink.meta).foregroundStyle(Ink.danger).padding(.horizontal, 4)
        }

        Card {
          VStack(spacing: 10) {
            Button {
              editing = true
            } label: {
              Label("编辑此日程", systemImage: "pencil")
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(.black)
                .frame(maxWidth: .infinity).padding(.vertical, 12)
                .background(Ink.text, in: RoundedRectangle(cornerRadius: 14))
            }.buttonStyle(.plain)

            Button(role: .destructive) {
              if occurrence.isRecurring {
                confirmDelete = true
              } else {
                performDelete(scope: .all)
              }
            } label: {
              Label("删除日程", systemImage: "trash")
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(Ink.danger)
                .frame(maxWidth: .infinity).padding(.vertical, 11)
                .background(Ink.danger.opacity(0.12), in: RoundedRectangle(cornerRadius: 14))
            }.buttonStyle(.plain)
          }
        }
      }
      .navigationTitle("日程详情").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() } }
      }
      .sheet(isPresented: $editing) {
        CalendarEventEditorSheet(
          initialDay: occurrence.startDay,
          initialStartTime: occurrence.data["startTime"]?.stringValue,
          editingOccurrence: occurrence,
          onSaved: { dismiss() }
        )
      }
      .confirmationDialog("删除重复日程", isPresented: $confirmDelete, titleVisibility: .visible) {
        Button("仅删除这一次（\(occurrence.occurrenceDay)）", role: .destructive) { performDelete(scope: .single) }
        Button("删除这一次及之后全部", role: .destructive) { performDelete(scope: .following) }
        Button("删除整个重复系列", role: .destructive) { performDelete(scope: .all) }
      }
    }.studioSheet()
  }

  private func performDelete(scope: CalendarEditScope) {
    do {
      let writes = try CalendarEventRules.planDeleteOccurrence(
        events: studio.all("calendarEvent"), target: occurrence.target, scope: scope)
      Task {
        if await studio.commitTogether(writes) { dismiss() }
        else { deleteError = studio.error }
      }
    } catch {
      deleteError = ScheduleClock.errorText(error)
    }
  }
}

// MARK: - Event Create / Edit Sheet (with Recurring Scope Picker)

struct CalendarEventEditorSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  let initialDay: String
  let initialStartTime: String?
  let editingOccurrence: CalendarOccurrence?
  var onSaved: (() -> Void)? = nil

  @State private var title = ""
  @State private var allDay = false
  @State private var startDate = Date()
  @State private var multiDay = false
  @State private var endDate = Date()
  @State private var startTime = Date()
  @State private var hasEndTime = true
  @State private var endTime = Date()
  @State private var tone: ScheduleTone = .default
  @State private var location = ""
  @State private var focusId = ""
  @State private var initialFocusId = ""
  @State private var repeatKind = "none"
  @State private var repeatInterval = 1
  @State private var repeatWeekdays: Set<String> = []
  @State private var hasRepeatUntil = false
  @State private var repeatUntil = Date()
  @State private var note = ""
  @State private var loaded = false
  @State private var saving = false
  @State private var errorMessage: String?
  @State private var askScope = false

  private let weekdayChoices: [(String, String)] = [
    ("1", "一"), ("2", "二"), ("3", "三"), ("4", "四"), ("5", "五"), ("6", "六"), ("7", "日"),
  ]

  var body: some View {
    let focuses = studio.all("focus").filter { $0.text("status", "active") == "active" }

    NavigationStack {
      Form {
        Section {
          TextField("日程标题（如：下午 3 点体检 / 周会）", text: $title)
          TextField("地点（选填）", text: $location)
        }.listRowBackground(Ink.raised)

        Section("时间") {
          Toggle("全天日程", isOn: $allDay)
          DatePicker("开始日期", selection: $startDate, displayedComponents: .date)
          Toggle("跨天", isOn: $multiDay)
          if multiDay {
            DatePicker("结束日期", selection: $endDate, in: startDate..., displayedComponents: .date)
          }
          if !allDay {
            DatePicker("开始时间", selection: $startTime, displayedComponents: .hourAndMinute)
            Toggle("结束时间", isOn: $hasEndTime)
            if hasEndTime {
              DatePicker("结束时间", selection: $endTime, displayedComponents: .hourAndMinute)
            }
          }
        }.listRowBackground(Ink.raised)

        Section("重复规则") {
          Picker("重复", selection: $repeatKind) {
            Text("不重复").tag("none")
            Text("每天").tag("daily")
            Text("每周").tag("weekly")
            Text("每月").tag("monthly")
            Text("每年").tag("yearly")
          }
          if repeatKind != "none" {
            Stepper("每隔 \(repeatInterval) \(repeatUnitLabel)", value: $repeatInterval, in: 1...99)
            if repeatKind == "weekly" {
              VStack(alignment: .leading, spacing: 8) {
                Text("重复星期").font(.system(size: 13)).foregroundStyle(Ink.text2)
                HStack(spacing: 6) {
                  ForEach(weekdayChoices, id: \.0) { item in
                    let on = repeatWeekdays.contains(item.0)
                    Button(item.1) {
                      if on && repeatWeekdays.count > 1 { repeatWeekdays.remove(item.0) }
                      else { repeatWeekdays.insert(item.0) }
                    }
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(on ? .black : Ink.text2)
                    .frame(width: 34, height: 34)
                    .background(on ? Ink.text : Ink.card, in: Circle())
                    .buttonStyle(.plain)
                  }
                }
              }.padding(.vertical, 4)
            }
            Toggle("设置截止日期", isOn: $hasRepeatUntil)
            if hasRepeatUntil {
              DatePicker("截止到", selection: $repeatUntil, in: startDate..., displayedComponents: .date)
            }
          }
        }.listRowBackground(Ink.raised)

        Section(studio.isFeatureEnabled(.focus) ? "色标与联动" : "色标") {
          HStack(spacing: 12) {
            ForEach(ScheduleTone.allCases) { t in
              Button {
                tone = t
              } label: {
                VStack(spacing: 4) {
                  Circle().fill(t.color).frame(width: 24, height: 24)
                    .overlay(Circle().stroke(Ink.text, lineWidth: tone == t ? 2.5 : 0).padding(-3))
                  Text(t.label).font(.system(size: 10.5)).foregroundStyle(tone == t ? Ink.text : Ink.text3)
                }
              }.buttonStyle(.plain)
            }
          }.padding(.vertical, 4)

          if studio.isFeatureEnabled(.focus) && !focuses.isEmpty {
            Picker("关联当下焦点", selection: $focusId) {
              Text("不关联").tag("")
              ForEach(focuses) { f in Text(f.title).tag(f.id) }
            }
          }
        }.listRowBackground(Ink.raised)

        Section("备注") {
          TextField("补充细节、议程或准备事项…", text: $note, axis: .vertical).lineLimit(2...5)
        }.listRowBackground(Ink.raised)

        if let errorMessage {
          Section {
            Text(errorMessage).foregroundStyle(Ink.danger).font(Ink.meta)
          }.listRowBackground(Ink.raised)
        }
      }
      .scrollContentBackground(.hidden)
      .background(Ink.card)
      .environment(\.locale, Locale(identifier: "zh_CN"))
      .environment(\.calendar, CalendarDays.calendar)
      .navigationTitle(editingOccurrence == nil ? "新建日程" : "编辑日程")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("保存") {
            if let editingOccurrence, editingOccurrence.isRecurring {
              askScope = true
            } else {
              commitEdit(scope: .all)
            }
          }
          .fontWeight(.semibold)
          .disabled(saving || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
      .confirmationDialog("保存重复日程修改", isPresented: $askScope, titleVisibility: .visible) {
        Button("仅修改这一次") { commitEdit(scope: .single) }
        Button("修改这一次及之后全部") { commitEdit(scope: .following) }
        Button("修改整个重复系列") { commitEdit(scope: .all) }
      }
      .onAppear(perform: loadInitial)
    }.studioSheet()
  }

  private var repeatUnitLabel: String {
    switch repeatKind {
    case "daily": "天"
    case "weekly": "周"
    case "monthly": "月"
    case "yearly": "年"
    default: ""
    }
  }

  private func loadInitial() {
    guard !loaded else { return }
    loaded = true
    let cal = CalendarDays.calendar
    let baseDate = CalendarDays.date(initialDay) ?? Date()
    startDate = baseDate
    endDate = baseDate
    repeatUntil = cal.date(byAdding: .month, value: 3, to: baseDate) ?? baseDate
    let defaultHour = initialStartTime.flatMap { Int($0.prefix(2)) } ?? 10
    startTime = cal.date(bySettingHour: defaultHour, minute: 0, second: 0, of: baseDate) ?? baseDate
    endTime = cal.date(bySettingHour: min(23, defaultHour + 1), minute: 0, second: 0, of: baseDate) ?? baseDate
    let wd = cal.component(.weekday, from: baseDate)
    let isoWd = wd == 1 ? "7" : String(wd - 1)
    repeatWeekdays = [isoWd]

    guard let occ = editingOccurrence else { return }
    let data = occ.data
    title = data["title"]?.stringValue ?? ""
    allDay = occ.allDay
    startDate = CalendarDays.date(occ.startDay) ?? baseDate
    if occ.endDay != occ.startDay, let ed = CalendarDays.date(occ.endDay) {
      multiDay = true
      endDate = ed
    }
    // The occurrence dates are shifted for recurrence; its slice times are only for display.
    if let st = data["startTime"]?.stringValue {
      let mins = ScheduleClock.minutes(st)
      startTime = cal.date(bySettingHour: mins / 60, minute: mins % 60, second: 0, of: startDate) ?? startTime
    }
    if let et = data["endTime"]?.stringValue {
      hasEndTime = true
      let mins = ScheduleClock.minutes(et)
      endTime = cal.date(bySettingHour: mins / 60, minute: mins % 60, second: 0, of: startDate) ?? endTime
    } else {
      hasEndTime = false
    }
    tone = ScheduleTone.of(data["tone"]?.stringValue ?? "")
    location = data["location"]?.stringValue ?? ""
    let loadedFocus = data["focusId"]?.stringValue ?? ""
    focusId = loadedFocus
    initialFocusId = loadedFocus
    note = data["note"]?.stringValue ?? ""

    // Load series repeat rule from root if editing a recurring occurrence
    let rootData: [String: JSONValue] = {
      if let sid = occ.seriesId, let root = studio.record(sid, in: "calendarEvent") { return root.data }
      return data
    }()
    repeatKind = rootData["repeat"]?.stringValue ?? "none"
    repeatInterval = max(1, Int(rootData["repeatInterval"]?.numberValue ?? 1))
    if let wds = rootData["repeatWeekdays"]?.stringsValue, !wds.isEmpty {
      repeatWeekdays = Set(wds)
    }
    if let until = rootData["repeatUntil"]?.stringValue, let ud = CalendarDays.date(until) {
      hasRepeatUntil = true
      repeatUntil = ud
    }
  }

  private func hhmm(_ date: Date) -> String {
    let parts = CalendarDays.calendar.dateComponents([.hour, .minute], from: date)
    return String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
  }

  private func buildPayload(stripRecurrence: Bool) -> [String: JSONValue] {
    var data: [String: JSONValue] = [
      "title": .string(title.trimmingCharacters(in: .whitespacesAndNewlines)),
      "allDay": .bool(allDay),
      "startDay": .string(CalendarDays.string(startDate)),
      "endDay": multiDay ? .string(CalendarDays.string(max(startDate, endDate))) : .null,
      "startTime": allDay ? .null : .string(hhmm(startTime)),
      "endTime": (allDay || !hasEndTime) ? .null : .string(hhmm(endTime)),
      "tone": .string(tone.rawValue),
      "location": location.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? .null : .string(location.trimmingCharacters(in: .whitespacesAndNewlines)),
      "note": note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? .null : .string(note.trimmingCharacters(in: .whitespacesAndNewlines)),
    ]
    if studio.isFeatureEnabled(.focus), (editingOccurrence == nil ? !focusId.isEmpty : focusId != initialFocusId) {
      data["focusId"] = focusId.isEmpty ? .null : .string(focusId)
    }
    if !stripRecurrence {
      if repeatKind == "none" {
        data["repeat"] = .string("none")
        data["repeatInterval"] = .null
        data["repeatWeekdays"] = .null
        data["repeatUntil"] = .null
      } else {
        data["repeat"] = .string(repeatKind)
        data["repeatInterval"] = repeatInterval > 1 ? .number(Double(repeatInterval)) : .null
        data["repeatWeekdays"] = repeatKind == "weekly" ? .array(repeatWeekdays.sorted().map(JSONValue.string)) : .null
        data["repeatUntil"] = hasRepeatUntil ? .string(CalendarDays.string(max(startDate, repeatUntil))) : .null
      }
    }
    return data
  }

  private func commitEdit(scope: CalendarEditScope) {
    errorMessage = nil
    saving = true
    if let occ = editingOccurrence {
      let changes = buildPayload(stripRecurrence: occ.isRecurring && scope == .single)
      do {
        let writes = try CalendarEventRules.planEditOccurrence(
          events: studio.all("calendarEvent"),
          target: occ.target,
          scope: scope,
          changes: changes,
          newId: UUID().uuidString.lowercased()
        )
        Task {
          defer { saving = false }
          if await studio.commitTogether(writes) {
            onSaved?()
            dismiss()
          } else {
            errorMessage = studio.error
          }
        }
      } catch {
        saving = false
        errorMessage = ScheduleClock.errorText(error)
      }
    } else {
      var data = buildPayload(stripRecurrence: false)
      // Remove .null keys for clean new put
      data = data.filter { $0.value != .null }
      do {
        try CalendarEventRules.validate(data)
        Task {
          defer { saving = false }
          if await studio.save("calendarEvent", data) != nil {
            onSaved?()
            dismiss()
          } else {
            errorMessage = studio.error
          }
        }
      } catch {
        saving = false
        errorMessage = ScheduleClock.errorText(error)
      }
    }
  }
}

// MARK: - Time-blocking Unscheduled Tasks Sheet

struct TimeBlockSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  let targetDay: String

  @State private var pickedTime = CalendarDays.calendar.date(bySettingHour: 14, minute: 0, second: 0, of: Date()) ?? Date()
  @State private var duration = 45
  @State private var query = ""

  private let quickTimes = ["09:00", "10:30", "14:00", "16:00", "20:00"]
  private let durationPresets = [15, 30, 45, 60, 90, 120]

  private var candidates: [Record] {
    studio.all("task").filter { task in
      guard task.text("status") == "pending" else { return false }
      guard task.text("scheduleTime").isEmpty else { return false }
      if !query.isEmpty && !task.title.localizedCaseInsensitiveContains(query) { return false }
      return true
    }.sorted { a, b in
      let aToday = TaskRules.belongsToday(a, day: targetDay) ? 0 : 1
      let bToday = TaskRules.belongsToday(b, day: targetDay) ? 0 : 1
      return (aToday, a.updatedAt) < (bToday, b.updatedAt)
    }
  }

  private var formattedClock: String {
    let parts = CalendarDays.calendar.dateComponents([.hour, .minute], from: pickedTime)
    return String(format: "%02d:%02d", parts.hour ?? 14, parts.minute ?? 0)
  }

  var body: some View {
    NavigationStack {
      List {
        Section("排入 \(Day.short(targetDay)) 时间槽") {
          DatePicker("开始时刻", selection: $pickedTime, displayedComponents: .hourAndMinute)
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
              ForEach(quickTimes, id: \.self) { t in
                Button(t) {
                  let mins = ScheduleClock.minutes(t)
                  if let d = CalendarDays.calendar.date(bySettingHour: mins / 60, minute: mins % 60, second: 0, of: Date()) {
                    pickedTime = d
                  }
                }
                .font(.system(size: 12, design: .monospaced))
                .foregroundStyle(formattedClock == t ? .black : Ink.text2)
                .padding(.horizontal, 10).padding(.vertical, 5)
                .background(formattedClock == t ? Ink.text : Ink.card, in: Capsule())
                .buttonStyle(.plain)
              }
            }
          }
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
              ForEach(durationPresets, id: \.self) { m in
                Button(ScheduleClock.durationLabel(m)) { duration = m }
                  .font(.system(size: 12, weight: .medium))
                  .foregroundStyle(duration == m ? .black : Ink.text2)
                  .padding(.horizontal, 10).padding(.vertical, 5)
                  .background(duration == m ? Ink.text : Ink.card, in: Capsule())
                  .buttonStyle(.plain)
              }
            }
          }
        }.listRowBackground(Ink.raised)

        Section("未排时待办（点一下即可排入）") {
          if candidates.isEmpty {
            Text("所有待办都已排定时间，或暂无待办。").font(Ink.meta).foregroundStyle(Ink.text3)
              .listRowBackground(Ink.raised)
          } else {
            ForEach(candidates) { task in
              Button {
                let schedule = Schedule(kind: "day", date: targetDay)
                Task {
                  if await studio.task(
                    task, "schedule", schedule: schedule,
                    fields: [
                      "scheduleTime": .string(formattedClock),
                      "scheduleDuration": .number(Double(duration)),
                    ]
                  ) {
                    dismiss()
                  }
                }
              } label: {
                HStack {
                  VStack(alignment: .leading, spacing: 3) {
                    Text(task.title).font(Ink.row).foregroundStyle(Ink.text).lineLimit(2)
                    Text(TaskRules.label(TaskRules.schedule(task)))
                      .font(.system(size: 11.5)).monospacedDigit().foregroundStyle(Ink.text3)
                  }
                  Spacer(minLength: 8)
                  Text("排入 \(formattedClock)")
                    .font(.system(size: 12, weight: .semibold, design: .monospaced))
                    .foregroundStyle(Ink.text2)
                    .lineLimit(1).fixedSize(horizontal: true, vertical: false).layoutPriority(1)
                }
              }.listRowBackground(Ink.raised)
            }
          }
        }
      }
      .studioList()
      .searchable(text: $query, prompt: "筛选待办任务")
      .navigationTitle("排入时间线").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() } }
      }
    }.studioSheet()
  }
}
