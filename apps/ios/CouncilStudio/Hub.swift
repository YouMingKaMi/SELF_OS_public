import CouncilCore
import SwiftUI

// MARK: - Shortcuts

struct ShortcutsScreen: View {
  @Environment(Studio.self) private var studio
  @AppStorage("studio-shortcuts") private var stored = "focus,schedule,practice,expenses,chronicle,habits,tasks,achievements,checklists"
  @AppStorage("studio-shortcuts-focus-schedule-migrated") private var migrated = false
  @State private var editing = false
  var keys: [Feature] {
    stored.split(separator: ",")
      .compactMap { Feature(rawValue: String($0)) }
      .filter { studio.isFeatureEnabled($0) }
  }
  var body: some View {
    Page {
      IconGrid {
        ForEach(keys) { feature in
          NavigationLink(value: feature) {
            AppIcon(symbol: feature.symbol, name: studio.featureName(feature), live: feature == .practice && studio.runningSession != nil)
          }.buttonStyle(.icon)
            .contextMenu {
              Text(glance(feature))
              Button("从快捷入口移除", systemImage: "minus.circle") {
                stored = keys.filter { $0 != feature }.map(\.rawValue).joined(separator: ",")
              }
            }
        }
        Button {
          editing = true
        } label: {
          AppIcon(symbol: "plus", name: "添加", ghost: true)
        }.buttonStyle(.icon)
      }.padding(.top, 8)
    }
    .navigationTitle("快捷入口").toolbarBackground(Ink.bg, for: .navigationBar)
    .toolbar { Button("编辑") { editing = true } }
    .sheet(isPresented: $editing) { ShortcutEditor(stored: $stored) }
    .onAppear {
      guard !migrated else { return }
      migrated = true
      var list = stored.split(separator: ",").map(String.init)
      for key in ["schedule", "focus"] where !list.contains(key) {
        list.insert(key, at: 0)
      }
      stored = list.joined(separator: ",")
    }
  }
  /// One live fact per tile, so the grid is also a glance.
  func glance(_ feature: Feature) -> String {
    let today = Day.today
    switch feature {
    case .focus:
      let active = studio.all("focus").filter { $0.text("status", "active") == "active" }.count
      return "\(active) 项在手焦点"
    case .schedule:
      let count = CalendarEventRules.expand(events: studio.all("calendarEvent"), rangeStart: today, rangeEnd: today).count
      return "今日 \(count) 项日程"
    case .expenses:
      return "今日 " + Money.format(FinanceRules.total(studio.all("expense").filter { $0.text("day") == today }, month: String(today.prefix(7)), basis: .actual, asOf: today))
    case .practice:
      return studio.runningSession != nil ? "正在计时" : "今日 " + Clock.span(TimeMath.summarize(studio.all("session"), now: Date()).daily[today] ?? 0)
    case .chronicle:
      return "今天 \(studio.all("journal").filter { $0.text("kind") == "chronicle" && $0.text("day") == today }.count) 件事"
    case .memoir:
      return "已记 \(studio.all("memoir").count) 段回忆"
    case .excerpts:
      return "已录 \(studio.all("excerpt").count) 句书摘"
    case .storage:
      let out = studio.all("storageItem").filter { $0.text("status") == "out" }.count
      let total = studio.all("storageItem").count
      return out > 0 ? "\(total) 件物品 · \(out) 件在外" : "\(studio.all("storageBox").count) 个箱子 · \(total) 件"
    case .habits:
      let records = studio.habitRecords
      let list = studio.all("habit").filter { HabitRules.isScheduled(habit: $0, day: today, records: records) }
      return "\(list.filter { HabitRules.isComplete(habit: $0, day: today, records: records) }.count)/\(list.count) 已完成"
    case .tasks:
      return "\(studio.all("task").filter { TaskRules.belongsToday($0, day: today) }.count) 件今天要做"
    case .achievements:
      let list = studio.all("achievement")
      return "\(list.filter { $0.flag("completed") }.count)/\(list.count) 已点亮"
    default:
      return feature.department
    }
  }
}

struct ShortcutEditor: View {
  @Environment(Studio.self) private var studio
  @Binding var stored: String
  @Environment(\.dismiss) private var dismiss
  @State private var list: [Feature] = []
  var body: some View {
    NavigationStack {
      List {
        Section("已添加") {
          ForEach(list) { f in Label(studio.featureName(f), systemImage: f.symbol).listRowBackground(Ink.raised) }
            .onMove { list.move(fromOffsets: $0, toOffset: $1) }
            .onDelete { list.remove(atOffsets: $0) }
        }
        Section("可添加") {
          ForEach(Feature.allCases.filter { studio.isFeatureEnabled($0) && !list.contains($0) }) { f in
            Button {
              list.append(f)
            } label: {
              Label(studio.featureName(f), systemImage: f.symbol)
            }.listRowBackground(Ink.raised)
          }
        }
      }.environment(\.editMode, .constant(.active)).scrollContentBackground(.hidden)
        .navigationTitle("快捷入口").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          Button("完成") {
            stored = list.map(\.rawValue).joined(separator: ",")
            dismiss()
          }.fontWeight(.semibold)
        }
    }.studioSheet().onAppear { list = stored.split(separator: ",").compactMap { Feature(rawValue: String($0)) } }
  }
}

// MARK: - Departments

struct DepartmentRoute: Hashable { let id: String }

/// A department folder: unified built-in or user-created folder.
struct DepartmentInfo: Identifiable {
  let id: String
  let builtinKey: String?
  let name: String
  let symbol: String
  let features: [Feature]
  let folder: WorkspaceRules.DepartmentFolder
}

extension Studio {
  var departments: [DepartmentInfo] {
    let symbols = ["执行部": "bolt.horizontal", "财政部": "yensign", "档案库": "archivebox", "中科院": "atom"]
    return departmentFolders.map { folder in
      DepartmentInfo(
        id: folder.id,
        builtinKey: folder.builtinKey,
        name: folder.name,
        symbol: folder.builtinKey.flatMap { symbols[$0] } ?? "folder",
        features: folder.features.compactMap(Feature.init(rawValue:)).filter { isFeatureEnabled($0) },
        folder: folder
      )
    }
  }
}

struct DepartmentsScreen: View {
  @Environment(Studio.self) private var studio
  @AppStorage("studio-common-departments") private var commonStored =
    "d0000000-0000-4000-8000-000000000001,d0000000-0000-4000-8000-000000000002,d0000000-0000-4000-8000-000000000003,d0000000-0000-4000-8000-000000000004"
  @State private var scope = "all"
  @State private var creatingFolder = false
  @State private var editingFolder: WorkspaceRules.DepartmentFolder?
  @State private var deletingFolder: WorkspaceRules.DepartmentFolder?
  var common: [String] { commonStored.split(separator: ",").map(String.init) }
  func isPinned(_ d: DepartmentInfo) -> Bool {
    common.contains(d.id) || (d.builtinKey.map { common.contains($0) } ?? false)
  }
  func togglePin(_ d: DepartmentInfo) {
    let keys = Set([d.id] + (d.builtinKey.map { [$0] } ?? []))
    var list = common.filter { !keys.contains($0) }
    if !isPinned(d) { list.append(d.id) }
    commonStored = list.joined(separator: ",")
  }
  var body: some View {
    let all = studio.departments
    let shown = scope == "common" ? all.filter(isPinned) : all
    Page {
      ChipBar(
        options: [
          ("all", "全部文件夹 \(all.count)"),
          ("common", "常用 \(all.filter(isPinned).count)"),
        ],
        selection: $scope)
      IconGrid {
        ForEach(shown) { department in
          NavigationLink(value: DepartmentRoute(id: department.id)) {
            DepartmentIcon(department: department, pinned: scope == "all" && isPinned(department))
          }.buttonStyle(.icon)
            .contextMenu {
              Button(isPinned(department) ? "移出常用" : "加入常用", systemImage: isPinned(department) ? "star.slash" : "star") {
                togglePin(department)
              }
              Button("编辑文件夹", systemImage: "pencil") {
                editingFolder = department.folder
              }
              Button("删除文件夹", systemImage: "trash", role: .destructive) {
                deletingFolder = department.folder
              }
            }
        }
        Button {
          creatingFolder = true
        } label: {
          AppIcon(symbol: "plus", name: "新建文件夹", ghost: true)
        }.buttonStyle(.icon)
      }.padding(.top, 6)
      if shown.isEmpty {
        Text(scope == "common" ? "长按文件夹图标可加入常用。" : "点「新建文件夹」把常用小功能归类装进去。")
          .font(Ink.meta).foregroundStyle(Ink.text3)
          .frame(maxWidth: .infinity).padding(.top, 24)
      }
    }
    .navigationTitle("部门").toolbarBackground(Ink.bg, for: .navigationBar)
    .toolbar {
      if !studio.missingBuiltinDepartments.isEmpty {
        ToolbarItem(placement: .topBarTrailing) {
          Menu {
            Button("恢复默认文件夹", systemImage: "arrow.counterclockwise") {
              Task { await studio.restoreDefaultDepartmentFolders() }
            }
          } label: {
            Image(systemName: "ellipsis")
          }
          .accessibilityLabel("更多操作")
        }
      }
    }
    .navigationDestination(for: DepartmentRoute.self) { route in DepartmentDetail(id: route.id) }
    .sheet(isPresented: $creatingFolder) {
      DepartmentFolderEditorSheet(folder: nil)
    }
    .sheet(item: $editingFolder) { folder in
      DepartmentFolderEditorSheet(folder: folder)
    }
    .confirmationDialog(
      deletingFolder.map { "确定删除文件夹「\($0.name)」吗？不会删除里面任何应用的数据。" } ?? "",
      isPresented: Binding(
        get: { deletingFolder != nil },
        set: { if !$0 { deletingFolder = nil } }
      ),
      titleVisibility: .visible
    ) {
      if let target = deletingFolder {
        Button("删除文件夹", role: .destructive) {
          deletingFolder = nil
          Task { await studio.deleteDepartmentFolder(target) }
        }
      }
      Button("取消", role: .cancel) { deletingFolder = nil }
    }
  }
}

struct DepartmentDetail: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  let id: String
  @State private var editing = false
  @State private var confirmingDelete = false
  var body: some View {
    let department = studio.departments.first { $0.id == id }
    Page {
      IconGrid {
        ForEach(department?.features ?? []) { feature in
          NavigationLink(value: feature) {
            AppIcon(symbol: feature.symbol, name: studio.featureName(feature))
          }.buttonStyle(.icon)
        }
      }.padding(.top, 8)
      if (department?.features ?? []).isEmpty {
        Text("这个文件夹里还没有功能，点右上角图标添加。")
          .font(Ink.meta).foregroundStyle(Ink.text3)
          .frame(maxWidth: .infinity).padding(.top, 20)
      }
      if department?.builtinKey == "中科院", !studio.all("domain").isEmpty {
        SectionLabel(text: "领域")
        Card {
          VStack(spacing: 0) {
            ForEach(Array(studio.all("domain").enumerated()), id: \.element.id) { index, domain in
              if index > 0 { Hairline() }
              HStack {
                Text(domain.title).font(Ink.row).foregroundStyle(Ink.text)
                Spacer()
                Text("\(studio.all("activity").filter { $0.text("domainId") == domain.id }.count) 子领域 · \(studio.all("document").filter { $0.text("domainId") == domain.id }.count) 篇资料")
                  .font(.system(size: 12)).foregroundStyle(Ink.text3)
              }.padding(.vertical, 11)
            }
          }
        }
      }
    }
    .navigationTitle(department?.name ?? "文件夹").navigationBarTitleDisplayMode(.inline)
    .toolbarBackground(Ink.bg, for: .navigationBar)
    .toolbar {
      if department != nil {
        ToolbarItem(placement: .topBarTrailing) {
          Menu {
            Button("编辑文件夹", systemImage: "pencil") {
              editing = true
            }
            Button("删除文件夹", systemImage: "trash", role: .destructive) {
              confirmingDelete = true
            }
          } label: {
            Image(systemName: "ellipsis")
          }
          .accessibilityLabel("管理文件夹")
        }
      }
    }
    .sheet(isPresented: $editing) {
      if let folder = department?.folder {
        DepartmentFolderEditorSheet(folder: folder, onDeleted: { dismiss() })
      }
    }
    .confirmationDialog(
      department.map { "确定删除文件夹「\($0.name)」吗？不会删除里面任何应用的数据。" } ?? "",
      isPresented: $confirmingDelete,
      titleVisibility: .visible
    ) {
      if let folder = department?.folder {
        Button("删除文件夹", role: .destructive) {
          Task {
            await studio.deleteDepartmentFolder(folder)
            dismiss()
          }
        }
      }
      Button("取消", role: .cancel) {}
    }
  }
}

// MARK: - Home-screen icons

/// Four columns, like the iPhone home screen.
struct IconGrid<Content: View>: View {
  @ViewBuilder var content: Content
  var body: some View {
    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8, alignment: .top), count: 4), spacing: 22) {
      content
    }
  }
}

/// A squircle tile with a glyph and a one-line name underneath.
struct AppIcon: View {
  let symbol: String
  let name: String
  var live = false
  var ghost = false
  var body: some View {
    VStack(spacing: 7) {
      ZStack(alignment: .topTrailing) {
        IconTile(ghost: ghost) {
          Image(systemName: symbol).font(.system(size: 25, weight: ghost ? .regular : .medium))
            .foregroundStyle(ghost ? Ink.text3 : Ink.text)
        }
        if live {
          Circle().fill(Color(red: 0.29, green: 0.87, blue: 0.5)).frame(width: 10, height: 10)
            .overlay(Circle().stroke(Ink.bg, lineWidth: 2)).offset(x: 3, y: -3)
        }
      }
      Text(name).font(.system(size: 12, weight: .medium)).foregroundStyle(ghost ? Ink.text3 : Ink.text2)
        .lineLimit(1).minimumScaleFactor(0.85)
    }
  }
}

/// Each department has its own mark; the tile stays black and white — distinction by glyph, not colour.
struct DepartmentIcon: View {
  let department: DepartmentInfo
  var pinned = false
  static let marks: [String: String] = [
    "执行部": "scope", "财政部": "yensign", "档案库": "books.vertical", "中科院": "atom",
  ]
  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 17, style: .continuous)
    VStack(spacing: 7) {
      ZStack {
        shape.fill(LinearGradient(colors: [Color(white: 0.16), Color(white: 0.05)], startPoint: .top, endPoint: .bottom))
        // A soft top sheen, like light on lacquer.
        shape.fill(
          RadialGradient(colors: [Color.white.opacity(0.10), .clear], center: .top, startRadius: 0, endRadius: 46))
        if let symbol = FolderIconCatalog.symbol(for: department.folder.icon) {
          Image(systemName: symbol).font(.system(size: 26, weight: .light))
            .foregroundStyle(LinearGradient(colors: [.white, Color(white: 0.62)], startPoint: .top, endPoint: .bottom))
        } else {
          Text(String(department.name.prefix(1))).font(.system(size: 26, weight: .regular, design: .serif))
            .foregroundStyle(LinearGradient(colors: [.white, Color(white: 0.62)], startPoint: .top, endPoint: .bottom))
        }
        shape.strokeBorder(
          LinearGradient(colors: [Color.white.opacity(0.22), Color.white.opacity(0.03)], startPoint: .top, endPoint: .bottom),
          lineWidth: 0.75)
      }
      .frame(width: 64, height: 64)
      .shadow(color: .black.opacity(0.6), radius: 8, y: 4)
      HStack(spacing: 3) {
        if pinned { Image(systemName: "star.fill").font(.system(size: 8)).foregroundStyle(Ink.text3) }
        Text(department.name).font(.system(size: 12, weight: .medium)).foregroundStyle(Ink.text2).lineLimit(1)
      }
    }
  }
}

struct IconTile<Content: View>: View {
  var ghost = false
  @ViewBuilder var content: Content
  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 17, style: .continuous)
    content
      .frame(width: 64, height: 64)
      .background {
        if ghost {
          shape.strokeBorder(Ink.text3.opacity(0.6), style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
        } else {
          shape.fill(
            LinearGradient(
              colors: [Color(white: 0.17), Color(white: 0.085)], startPoint: .top, endPoint: .bottom)
          )
          .overlay(shape.strokeBorder(Color.white.opacity(0.09), lineWidth: 0.5))
          .shadow(color: .black.opacity(0.5), radius: 6, y: 3)
        }
      }
  }
}

/// Home-screen press feel: shrink slightly while held.
struct IconButtonStyle: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label.scaleEffect(configuration.isPressed ? 0.9 : 1)
      .animation(.snappy(duration: 0.18), value: configuration.isPressed)
      .contentShape(Rectangle())
  }
}
extension ButtonStyle where Self == IconButtonStyle {
  static var icon: IconButtonStyle { IconButtonStyle() }
}

// MARK: - Review

struct ReviewScreen: View {
  @Environment(Studio.self) private var studio
  @State private var month = String(Day.today.prefix(7))
  @State private var settings = false
  var body: some View {
    let summary = TimeMath.summarize(studio.all("session"), now: Date())
    let time = summary.daily.filter { $0.key.hasPrefix(month) }.values.reduce(0, +)
    let lines = studio.all("journal").filter { $0.text("kind") == "chronicle" && $0.text("day").hasPrefix(month) }
    let spend = FinanceRules.total(studio.all("expense"), month: month, basis: .actual, asOf: Day.today)
    let records = studio.habitRecords
    let habits = studio.all("habit").filter { $0.text("status") != "archived" }
    let monthSummaries = HabitRules.months(habits: habits, month: month, records: records)
    let doneTasks = studio.all("task").filter { TaskRules.completionDay($0)?.hasPrefix(month) == true }
    Page {
      MonthBar(month: $month).padding(.horizontal, 6)
      LazyVGrid(columns: [GridItem(.flexible(), spacing: Ink.gap), GridItem(.flexible(), spacing: Ink.gap)], spacing: Ink.gap) {
        tile("推进", Clock.span(time), "scope")
        tile("花销", Money.format(spend), "creditcard")
        tile("完成任务", "\(doneTasks.count)", "checklist")
        tile("习惯完成", "\(monthSummaries.map(\.completedDays).reduce(0, +)) 次", "repeat")
      }
      Card(icon: "book.closed", title: "这个月发生的事", meta: "\(lines.count) 件") {
        VStack(alignment: .leading, spacing: 0) {
          let days = Array(Set(lines.map { $0.text("day") })).sorted(by: >)
          // Every day of the month, every line in full: this is the month's record, not a teaser.
          ForEach(Array(days.enumerated()), id: \.element) { index, day in
            if index > 0 { Hairline(inset: 44) }
            HStack(alignment: .top, spacing: 12) {
              Text(String(Int(day.suffix(2)) ?? 0)).font(.system(size: 18, weight: .semibold, design: .rounded))
                .foregroundStyle(Ink.text).frame(width: 32, alignment: .leading)
              VStack(alignment: .leading, spacing: 4) {
                ForEach(lines.filter { $0.text("day") == day }) { line in
                  Text(line.text("body")).font(Ink.row).foregroundStyle(Ink.text2)
                    .fixedSize(horizontal: false, vertical: true)
                }
              }
            }.padding(.vertical, 10)
          }
          if lines.isEmpty { EmptyNote(text: "这个月还没有记录") }
        }
      }
    }
    .navigationTitle("回顾").toolbarBackground(Ink.bg, for: .navigationBar)
    .toolbar {
      Button {
        settings = true
      } label: {
        Image(systemName: "gearshape")
      }.accessibilityLabel("设置")
    }
    .sheet(isPresented: $settings) { SettingsSheet() }
  }
  func tile(_ title: String, _ value: String, _ icon: String) -> some View {
    VStack(alignment: .leading, spacing: 10) {
      Label(title, systemImage: icon).font(Ink.meta).foregroundStyle(Ink.text3)
      Text(value).font(Ink.figureSmall).monospacedDigit().foregroundStyle(Ink.text).lineLimit(1).minimumScaleFactor(0.6)
    }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
      .background(Ink.card, in: RoundedRectangle(cornerRadius: Ink.radius, style: .continuous))
  }
}

// MARK: - Search

struct SearchScreen: View {
  @Environment(Studio.self) private var studio
  @State private var query = ""
  @State private var results: [Record] = []
  var body: some View {
    List {
      ForEach(results) { row in
        NavigationLink(value: feature(row)) {
          VStack(alignment: .leading, spacing: 4) {
            Text(row.title.isEmpty ? row.text("text") : row.title).font(Ink.row).foregroundStyle(Ink.text).lineLimit(2)
            Text(kind(row) + " · " + row.text("day", String(row.updatedAt.prefix(10)))).font(.system(size: 12))
              .foregroundStyle(Ink.text3)
          }.padding(.vertical, 2)
        }.cardRow()
      }
      if !query.isEmpty && results.isEmpty {
        Text("没有找到相关记录").font(Ink.meta).foregroundStyle(Ink.text3).cardRow()
      }
    }
    .studioList()
    .navigationTitle("搜索").toolbarBackground(Ink.bg, for: .navigationBar)
    .searchable(text: $query, prompt: "文章、记录、任务、消费…")
    .task(id: query) {
      try? await Task.sleep(for: .milliseconds(180))
      results = (try? await studio.store.search(query)) ?? []
    }
  }
  func kind(_ row: Record) -> String {
    [
      "document": "文章", "journal": "记录", "memoir": "回忆录", "excerpt": "书摘金句", "storageBox": "储物箱", "storageItem": "物品", "idea": "想法", "task": "任务", "achievement": "成就", "expense": "消费", "problem": "问题",
      "readingItem": "收藏", "solution": "方案", "progress": "进展", "habit": "习惯", "wallet": "账户", "importantDay": "日子",
    ][row.type] ?? row.type
  }
  func feature(_ row: Record) -> Feature {
    switch row.type {
    case "document": return row.text("kind") == "monthly" ? .monthly : row.text("kind") == "thought" ? .thoughts : .notes
    case "journal": return row.text("kind") == "raw" ? .raw : .chronicle
    case "memoir": return .memoir
    case "excerpt": return .excerpts
    case "storageBox", "storageItem": return .storage
    case "idea": return .ideas
    case "readingItem": return .reading
    case "task": return .tasks
    case "achievement": return .achievements
    case "expense", "category", "budget", "recurringExpense": return .expenses
    case "wallet", "walletEntry": return .treasury
    case "habit", "habitLog": return .habits
    case "metric", "metricLog": return .metrics
    case "importantDay": return .days
    case "checklist": return .checklists
    default: return .practice
    }
  }
}

// MARK: - Settings

struct SettingsSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  @State private var code = ""
  @State private var pairing = false
  @State private var pairError: String?
  var body: some View {
    @Bindable var studio = studio
    NavigationStack {
      Form {
        Section {
          Picker("运行模式", selection: $studio.releaseChannel) {
            Text("正式版").tag("stable")
            Text("测试版 (Beta)").tag("beta")
          }.pickerStyle(.segmented)
        } header: {
          Text("版本模式")
        } footer: {
          Text(studio.isBetaMode
            ? "当前为测试版：已开启「当下焦点」「日程与时间线」「书摘金句」等实验功能，随时可切回正式版，数据完整保留。"
            : "当前为正式版：仅展示已稳定模块。切换至「测试版」可随时体验「当下焦点」「日程与时间线」「书摘金句」。")
        }.listRowBackground(Ink.raised)
        Section {
          NavigationLink {
            TrashScreen()
          } label: {
            Label("回收站（恢复 / 彻底删除）", systemImage: "trash")
              .foregroundStyle(Ink.text)
          }
        } header: {
          Text("资料与回收站")
        } footer: {
          Text("在回收站里可恢复误删记录，也可单条彻底删除或一键清空。")
        }.listRowBackground(Ink.raised)
        Section {
          LabeledContent("状态") {
            Label(studio.syncState.label, systemImage: studio.syncState.symbol)
          }
          TextField("服务地址", text: $studio.endpoint).textInputAutocapitalization(.never)
            .keyboardType(.URL).autocorrectionDisabled()
          if studio.token.isEmpty || studio.syncState == .unauthorized {
            TextField("一次性连接码", text: $code).textInputAutocapitalization(.characters)
              .autocorrectionDisabled().font(.system(.body, design: .monospaced))
              .textContentType(.oneTimeCode)
            if let pairError { Text(pairError).font(.system(size: 12)).foregroundStyle(Ink.amber) }
            Button(pairing ? "正在连接…" : "连接这台手机") {
              pairing = true
              Task {
                pairError = await studio.pair(code: code)
                if pairError == nil { code = "" }
                pairing = false
              }
            }.disabled(pairing || code.filter { $0.isLetter || $0.isNumber }.count < 8)
          } else {
            Button("立即同步") { Task { await studio.sync() } }
            Button("断开此设备", role: .destructive) { Task { await studio.unpair() } }
          }
        } header: {
          Text("同步")
        } footer: {
          Text("连接码由服务器生成、只能用一次。凭证保存在本机钥匙串；断开后记录仍留在手机上。")
        }.listRowBackground(Ink.raised)
        Section("待发送与异常 · \(studio.pending.count)") {
          ForEach(studio.pending) { op in
            let batchOps = op.batchId.map { bid in studio.pending.filter { $0.batchId == bid } } ?? []
            let isTransferBatch = op.batchId != nil
              && batchOps.contains(where: { $0.entityType == "idea" })
              && batchOps.contains(where: { $0.entityType == "journal" })
            VStack(alignment: .leading, spacing: 6) {
              Text(studio.title(of: op)).lineLimit(2)
              Text(
                isTransferBatch && ["conflict", "error"].contains(op.state)
                  ? "另一端已修改原文，请采用服务器版本后再打开最新原文重新选段"
                  : op.state == "conflict"
                    ? "另一端也改了这条"
                    : op.state == "error"
                      ? (op.error ?? "内容需要检查")
                      : "等待同步"
              )
                .font(.system(size: 12)).foregroundStyle(op.state == "queued" ? Ink.text3 : Ink.amber)
              if ["conflict", "error"].contains(op.state) {
                HStack {
                  if !isTransferBatch {
                    Button("保留本机") { Task { await studio.resolve(op, keep: true) } }.buttonStyle(.chip)
                  }
                  Button(isTransferBatch ? "采用服务器（之后重选）" : "采用服务器") {
                    Task { await studio.resolve(op, keep: false) }
                  }.buttonStyle(.chip)
                }
              }
            }.listRowBackground(Ink.raised)
          }
          if studio.pending.isEmpty { Text("全部已同步").foregroundStyle(Ink.text3).listRowBackground(Ink.raised) }
        }
      }.scrollContentBackground(.hidden).background(Ink.card)
        .navigationTitle("设置").navigationBarTitleDisplayMode(.inline)
        .toolbar { Button("完成") { dismiss() }.fontWeight(.semibold) }
    }.studioSheet()
  }
}
