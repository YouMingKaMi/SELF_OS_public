import Charts
import CouncilCore
import SwiftUI
import UniformTypeIdentifiers

// MARK: - Shortcuts

struct ShortcutsScreen: View {
  @Environment(Studio.self) private var studio
  @AppStorage("studio-shortcuts") private var stored = "focus,sprint,schedule,practice,expenses,chronicle,habits,tasks,achievements,checklists"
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
            AppIcon(symbol: feature.symbol, name: feature.name, live: feature == .practice && studio.runningSession != nil)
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
      for key in ["schedule", "focus", "sprint"] where !list.contains(key) {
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
          ForEach(list) { f in Label(f.name, systemImage: f.symbol).listRowBackground(Ink.raised) }
            .onMove { list.move(fromOffsets: $0, toOffset: $1) }
            .onDelete { list.remove(atOffsets: $0) }
        }
        Section("可添加") {
          ForEach(Feature.allCases.filter { studio.isFeatureEnabled($0) && !list.contains($0) }) { f in
            Button {
              list.append(f)
            } label: {
              Label(f.name, systemImage: f.symbol)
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
  let features: [Feature]
  let folder: WorkspaceRules.DepartmentFolder
}

extension Studio {
  var departments: [DepartmentInfo] {
    departmentFolders.map { folder in
      DepartmentInfo(
        id: folder.id,
        builtinKey: folder.builtinKey,
        name: folder.name,
        features: folder.features.compactMap(Feature.init(rawValue:)).filter { isFeatureEnabled($0) },
        folder: folder
      )
    }
  }
}

struct DepartmentsScreen: View {
  @Environment(Studio.self) private var studio
  @AppStorage("studio-common-departments") private var commonStored =
    WorkspaceRules.builtinDepartmentSpecs.map(\.id).joined(separator: ",")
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
    .navigationDestination(for: AcademyDomainRoute.self) { route in AcademyWorkspaceScreen(domainId: route.id) }
    .navigationDestination(for: AcademyPracticeRoute.self) { route in PracticeScreen(initialDomainId: route.domainId) }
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
    let isAcademy = department?.builtinKey == "中科院"
    let featureItems = (department?.features ?? []).filter { !isAcademy || $0 != .notes }
    Page {
      if isAcademy {
        AcademyDirectorySection()
      }
      if !featureItems.isEmpty {
        IconGrid {
          ForEach(featureItems) { feature in
            NavigationLink(value: feature) {
              AppIcon(symbol: feature.symbol, name: feature.name)
            }.buttonStyle(.icon)
          }
        }.padding(.top, 8)
      }
      if !isAcademy && featureItems.isEmpty {
        Text("这个文件夹里还没有功能，点右上角图标添加。")
          .font(Ink.meta).foregroundStyle(Ink.text3)
          .frame(maxWidth: .infinity).padding(.top, 20)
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

// MARK: - Academy (中科院)

struct AcademyDomainRoute: Hashable { let id: String }
struct AcademyPracticeRoute: Hashable { let domainId: String }

private struct AcademyCardItem: Identifiable {
  let domain: Record
  let branches: [Record]
  let noteCount: Int
  let monthSeconds: Double
  let totalSeconds: Double
  let focused: Bool
  var id: String { domain.id }
}

private struct AcademyDirectorySnapshot {
  let domains: [Record]
  let cards: [AcademyCardItem]
  let monthTotal: Double
  let allTotal: Double
  let notesTotal: Int
  let focusedCount: Int
  let activeMonthCount: Int
}

private struct AcademyDirectorySection: View {
  @Environment(Studio.self) private var studio
  @State private var selectedFilter: String? = nil
  @State private var creatingCenter = false
  @State private var newCenterName = ""
  @State private var creating = false
  @State private var createdDomainId: String?

  private func computeSnapshot() -> AcademyDirectorySnapshot {
    let now = Date()
    let today = Day.today
    let currentMonth = String(today.prefix(7))
    let monthDays = HabitRules.days(in: currentMonth)
    let domains = studio.all("domain").sorted { $0.number("order") < $1.number("order") }
    let domainIds = Set(domains.map(\.id))
    let allSessions = studio.all("session")

    var sessionsByDomain: [String: [Record]] = [:]
    var includedSessions: [Record] = []
    for s in allSessions {
      let did = s.text("domainId")
      guard domainIds.contains(did) else { continue }
      sessionsByDomain[did, default: []].append(s)
      includedSessions.append(s)
    }
    var branchesByDomain: [String: [Record]] = [:]
    for a in studio.all("activity") where !a.flag("archived") {
      let did = a.text("domainId")
      if domainIds.contains(did) { branchesByDomain[did, default: []].append(a) }
    }
    var noteCounts: [String: Int] = [:]
    for doc in studio.all("document") where doc.text("kind") == "note" {
      let did = doc.text("domainId")
      if domainIds.contains(did) { noteCounts[did, default: 0] += 1 }
    }

    let directorySummary = TimeMath.summarize(includedSessions, now: now)
    let monthTotal = monthDays.compactMap { directorySummary.daily[$0] }.reduce(0, +)
    let allTotal = directorySummary.totalSeconds

    let cards: [AcademyCardItem] = domains.map { domain in
      let domainSessions = sessionsByDomain[domain.id] ?? []
      let summary = TimeMath.summarize(domainSessions, now: now)
      let monthSec = monthDays.compactMap { summary.daily[$0] }.reduce(0, +)
      return AcademyCardItem(
        domain: domain,
        branches: branchesByDomain[domain.id] ?? [],
        noteCount: noteCounts[domain.id] ?? 0,
        monthSeconds: monthSec,
        totalSeconds: summary.totalSeconds,
        focused: domain.flag("focused")
      )
    }
    return AcademyDirectorySnapshot(
      domains: domains,
      cards: cards,
      monthTotal: monthTotal,
      allTotal: allTotal,
      notesTotal: cards.reduce(0) { $0 + $1.noteCount },
      focusedCount: cards.filter(\.focused).count,
      activeMonthCount: cards.filter { $0.monthSeconds > 0 }.count
    )
  }

  var body: some View {
    let snap = computeSnapshot()
    let domains = snap.domains
    let cards = snap.cards
    let monthTotal = snap.monthTotal
    let allTotal = snap.allTotal
    let notesTotal = snap.notesTotal
    let focusedCount = snap.focusedCount
    let activeMonthCount = snap.activeMonthCount
    let effectiveFilter: String = (selectedFilter == "focused" && focusedCount == 0)
      ? "all"
      : (selectedFilter ?? (focusedCount > 0 ? "focused" : "all"))
    let visibleCards: [AcademyCardItem] = {
      switch effectiveFilter {
      case "focused": return cards.filter(\.focused)
      case "active": return cards.filter { $0.monthSeconds > 0 }
      default: return cards
      }
    }()

    VStack(alignment: .leading, spacing: Ink.gap) {
      if !domains.isEmpty {
        Card {
          StatRow(items: [
            ("研究中心", "\(domains.count) 个"),
            ("本月推进", Clock.span(monthTotal)),
            ("累计投入", Clock.span(allTotal)),
            ("沉淀笔记", "\(notesTotal) 篇"),
          ])
        }
      }

      HStack(spacing: 10) {
        NavigationLink(value: Feature.notes) {
          Label("全部笔记", systemImage: "doc.text")
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(Ink.text)
            .padding(.horizontal, 13).frame(minHeight: 36)
            .background(Ink.card, in: Capsule())
            .overlay(Capsule().stroke(Ink.line))
            .contentShape(Capsule())
        }.buttonStyle(.plain)
        Spacer()
        Button {
          newCenterName = ""
          creatingCenter = true
        } label: {
          Label("新建中心", systemImage: "plus")
            .font(.system(size: 13, weight: .semibold))
        }.buttonStyle(.chip)
      }

      if !domains.isEmpty && (focusedCount > 0 || domains.count >= 4 || effectiveFilter != "all") {
        let options: [(String, String)] =
          (focusedCount > 0 ? [("focused", "重点 \(focusedCount)")] : []) +
          [("active", "本月活跃 \(activeMonthCount)"), ("all", "全部")]
        ChipBar(
          options: options,
          selection: Binding(
            get: { effectiveFilter },
            set: { selectedFilter = $0 }
          )
        )
      }

      if domains.isEmpty {
        Card {
          VStack(alignment: .leading, spacing: 12) {
            Text("按领域独立演进的个人科技树").font(Ink.title).foregroundStyle(Ink.text)
            Text("与个人推进台共用领域体系，汇集资料、节奏与专题笔记。").font(Ink.meta).foregroundStyle(Ink.text2)
            HStack(spacing: 10) {
              Button("创建计算机领域") {
                Task { await createCenter(named: "计算机", existing: domains) }
              }.buttonStyle(.pillProminent).disabled(creating)
              Button("自定义新建") {
                newCenterName = ""
                creatingCenter = true
              }.buttonStyle(.chip)
            }
          }
        }
      } else if visibleCards.isEmpty {
        Card {
          EmptyNote(text: effectiveFilter == "active" ? "本月还没有推进记录，切到「全部」查看所有中心。" : "没有匹配的研究中心。", icon: "books.vertical")
        }
      } else {
        ForEach(visibleCards) { card in
          NavigationLink(value: AcademyDomainRoute(id: card.domain.id)) {
            VStack(alignment: .leading, spacing: 10) {
              HStack(alignment: .center, spacing: 6) {
                Text(card.domain.title).font(.system(size: 17, weight: .semibold)).foregroundStyle(Ink.text)
                  .multilineTextAlignment(.leading).lineLimit(2)
                if card.focused {
                  Circle().fill(Ink.amber).frame(width: 6, height: 6)
                }
                Spacer(minLength: 6)
                Text(card.monthSeconds > 0 ? "本月 \(Clock.span(card.monthSeconds))" : "本月未推进")
                  .font(Ink.micro).monospacedDigit()
                  .foregroundStyle(card.monthSeconds > 0 ? Ink.text2 : Ink.text3)
                  .lineLimit(1).fixedSize(horizontal: true, vertical: false)
                Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Ink.text3)
              }
              if !card.branches.isEmpty {
                FlowLayout(spacing: 6) {
                  ForEach(card.branches.prefix(3)) { branch in
                    Text(branch.title)
                      .font(.system(size: 11, weight: .medium))
                      .foregroundStyle(Ink.text2)
                      .lineLimit(1)
                      .padding(.horizontal, 8).padding(.vertical, 3)
                      .background(Ink.raised, in: Capsule())
                  }
                  if card.branches.count > 3 {
                    Text("+\(card.branches.count - 3)")
                      .font(.system(size: 11, weight: .medium)).monospacedDigit()
                      .foregroundStyle(Ink.text3)
                      .lineLimit(1).fixedSize(horizontal: true, vertical: false)
                      .padding(.horizontal, 7).padding(.vertical, 3)
                      .background(Ink.raised, in: Capsule())
                  }
                }
              }
              Text(
                (["累计 \(Clock.span(card.totalSeconds))", "\(card.noteCount) 篇笔记"]
                  + (card.branches.isEmpty ? [] : ["\(card.branches.count) 个分支"])).joined(separator: " · ")
              ).font(Ink.micro).monospacedDigit().foregroundStyle(Ink.text3)
            }
            .padding(Ink.pad)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: Ink.radius, style: .continuous))
          }.buttonStyle(.plain)
        }
      }
    }
    .navigationDestination(item: $createdDomainId) { id in
      AcademyWorkspaceScreen(domainId: id)
    }
    .sheet(isPresented: $creatingCenter) {
      NavigationStack {
        Form {
          Section("研究中心名称") {
            TextField("例如：数学、计算机、英语…", text: $newCenterName)
          }.listRowBackground(Ink.raised)
          Section {
            Text("创建后将自动进入该研究中心，并与个人推进台共用领域体系。")
              .font(Ink.meta).foregroundStyle(Ink.text3)
          }.listRowBackground(Ink.raised)
        }
        .scrollContentBackground(.hidden).background(Ink.card)
        .scrollDismissesKeyboard(.interactively)
        .navigationTitle("新建研究中心").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("取消") { creatingCenter = false } }
          ToolbarItem(placement: .confirmationAction) {
            Button("创建") {
              let trimmed = newCenterName.trimmingCharacters(in: .whitespacesAndNewlines)
              guard !trimmed.isEmpty else { return }
              Task {
                await createCenter(named: trimmed, existing: domains)
                creatingCenter = false
              }
            }.fontWeight(.semibold).disabled(creating || newCenterName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          }
        }
      }.studioSheet().presentationDetents([.medium, .large])
    }
  }

  private func createCenter(named rawName: String, existing: [Record]) async {
    let title = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !creating, !title.isEmpty else { return }
    creating = true
    defer { creating = false }
    if let matched = existing.first(where: { $0.title.trimmingCharacters(in: .whitespacesAndNewlines) == title }) {
      createdDomainId = matched.id
      return
    }
    if let id = await studio.save("domain", [
      "name": .string(title),
      "focused": .bool(false),
      "order": .number(Double(existing.count)),
    ]) {
      createdDomainId = id
    }
  }
}

struct AcademyWorkspaceScreen: View {
  @Environment(Studio.self) private var studio
  let domainId: String
  @State private var tab = "overview"
  @State private var creatingNote = false
  @State private var creatingReview = false
  @State private var addingBranch = false
  @State private var newBranchName = ""
  @State private var pickingMarkdown = false
  @State private var importingMarkdown = false
  @State private var importMessage = ""
  @State private var importedId: String?
  @State private var scopeActivityId = ""
  @State private var month = String(Day.today.prefix(7))

  var domain: Record? { studio.record(domainId, in: "domain") }

  var body: some View {
    Group {
      if let domain {
        VStack(spacing: 0) {
          Picker("中科院视图", selection: $tab) {
            Text("概览").tag("overview")
            Text("资料笔记").tag("notes")
            Text("时间统计").tag("time")
          }
          .pickerStyle(.segmented)
          .padding(.horizontal, Ink.pad)
          .padding(.top, 8)
          .padding(.bottom, 10)
          .background(Ink.bg)

          switch tab {
          case "notes":
            AcademyDomainNotesList(
              domainId: domain.id,
              importMessage: importMessage,
              onWriteReview: { creatingReview = true },
              onNewNote: { creatingNote = true },
              onImportMarkdown: { pickingMarkdown = true }
            )
          case "time":
            timeView(domain: domain)
          default:
            overviewView(domain: domain)
          }
        }
        .background(Ink.bg)
        .navigationTitle(domain.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Ink.bg, for: .navigationBar)
        .toolbar(.hidden, for: .tabBar)
        .toolbar {
          ToolbarItem(placement: .topBarTrailing) {
            Menu {
              NavigationLink(value: AcademyPracticeRoute(domainId: domain.id)) {
                Label("去个人推进台", systemImage: "scope")
              }
              Divider()
              Button("写今日复盘", systemImage: "doc.badge.plus") { creatingReview = true }
              Button("新建资料笔记", systemImage: "square.and.pencil") { creatingNote = true }
              Button("导入 Markdown", systemImage: "square.and.arrow.down") { pickingMarkdown = true }
                .disabled(importingMarkdown)
              Divider()
              Button("新建研究分支", systemImage: "square.split.2x1") {
                newBranchName = ""
                addingBranch = true
              }
            } label: {
              Image(systemName: "ellipsis.circle")
            }
            .accessibilityLabel("研究中心操作")
          }
        }
        .sheet(isPresented: $creatingNote) {
          DocumentEditor(kind: "note", record: nil, lockedDomainId: domain.id)
        }
        .sheet(isPresented: $creatingReview) {
          DocumentEditor(
            kind: "note",
            record: nil,
            lockedDomainId: domain.id,
            initialTitle: "\(Day.today) · 复盘",
            initialSource: "original"
          )
        }
        .sheet(isPresented: $addingBranch) {
          NavigationStack {
            Form {
              Section("研究分支（子领域）") {
                TextField("例如：自动控制原理、操作系统…", text: $newBranchName)
              }.listRowBackground(Ink.raised)
            }
            .scrollContentBackground(.hidden).background(Ink.card)
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("新建分支").navigationBarTitleDisplayMode(.inline)
            .toolbar {
              ToolbarItem(placement: .cancellationAction) { Button("取消") { addingBranch = false } }
              ToolbarItem(placement: .confirmationAction) {
                Button("保存") {
                  let trimmed = newBranchName.trimmingCharacters(in: .whitespacesAndNewlines)
                  guard !trimmed.isEmpty else { return }
                  Task {
                    if await studio.save("activity", [
                      "domainId": .string(domain.id),
                      "name": .string(trimmed),
                      "archived": .bool(false),
                    ]) != nil {
                      addingBranch = false
                    }
                  }
                }.fontWeight(.semibold).disabled(newBranchName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
              }
            }
          }.studioSheet().presentationDetents([.medium, .large])
        }
        .fileImporter(
          isPresented: $pickingMarkdown,
          allowedContentTypes: ["md", "markdown"].compactMap { UTType(filenameExtension: $0, conformingTo: .text) } + [.plainText],
          allowsMultipleSelection: true
        ) { result in
          switch result {
          case .success(let urls):
            Task { await importMarkdown(urls, domainId: domain.id) }
          case .failure:
            importMessage = "无法打开所选文件"
          }
        }
        .navigationDestination(item: $importedId) { id in
          ReaderScreen(id: id)
        }
      } else {
        Page {
          Card {
            EmptyNote(text: "该研究中心已被移除。", icon: "books.vertical")
          }
        }
        .navigationTitle("中科院")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Ink.bg, for: .navigationBar)
        .toolbar(.hidden, for: .tabBar)
      }
    }
  }

  private func overviewView(domain: Record) -> some View {
    let now = Date()
    let today = Day.today
    let currentMonth = String(today.prefix(7))
    let monthDays = HabitRules.days(in: currentMonth)
    let sessions = studio.all("session").filter { $0.text("domainId") == domain.id }
    let summary = TimeMath.summarize(sessions, now: now)
    let todaySec = summary.daily[today] ?? 0
    let monthSec = monthDays.compactMap { summary.daily[$0] }.reduce(0, +)
    let branches = studio.all("activity").filter { $0.text("domainId") == domain.id && !$0.flag("archived") }
    let notes = studio.all("document")
      .filter { $0.text("kind") == "note" && $0.text("domainId") == domain.id }
      .sorted { ($0.text("day"), $0.updatedAt) > ($1.text("day"), $1.updatedAt) }
    let progresses = studio.all("progress")
      .filter { $0.text("domainId") == domain.id }
      .sorted { ($0.text("day"), $0.updatedAt) > ($1.text("day"), $1.updatedAt) }

    return Page {
      Card {
        StatRow(items: [
          ("今日", Clock.span(todaySec)),
          ("本月", Clock.span(monthSec)),
          ("累计", Clock.span(summary.totalSeconds)),
          ("笔记", "\(notes.count) 篇"),
        ])
        HStack(spacing: 10) {
          Button("写今日复盘") { creatingReview = true }.buttonStyle(.pillProminent)
          NavigationLink(value: AcademyPracticeRoute(domainId: domain.id)) {
            Label("去推进台", systemImage: "scope")
              .font(.system(size: 15, weight: .semibold))
              .foregroundStyle(Ink.text)
              .padding(.horizontal, 16).frame(minHeight: 44)
              .background(Ink.raised, in: Capsule())
              .contentShape(Capsule())
          }.buttonStyle(.plain)
        }
      }

      Card(icon: "square.split.2x1", title: "科技树分支", meta: "\(branches.count)") {
        if branches.isEmpty {
          EmptyNote(text: "还没有细分研究分支。")
        } else {
          VStack(spacing: 0) {
            ForEach(Array(branches.enumerated()), id: \.element.id) { idx, branch in
              if idx > 0 { Hairline() }
              HStack {
                Text(branch.title).font(Ink.row).foregroundStyle(Ink.text)
                Spacer()
              }.padding(.vertical, 9)
            }
          }
        }
        Button {
          newBranchName = ""
          addingBranch = true
        } label: {
          Label("新建分支", systemImage: "plus").font(.system(size: 14, weight: .medium)).foregroundStyle(Ink.text2)
            .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
        }.buttonStyle(.plain)
      }

      Card(icon: "doc.text", title: "最近资料笔记", meta: "\(notes.count) 篇") {
        if notes.isEmpty {
          EmptyNote(text: "还没有该领域的笔记，可以写今日复盘或导入 Markdown。")
        } else {
          VStack(spacing: 0) {
            ForEach(Array(notes.prefix(5).enumerated()), id: \.element.id) { idx, doc in
              if idx > 0 { Hairline() }
              NavigationLink {
                ReaderScreen(id: doc.id)
              } label: {
                HStack(spacing: 8) {
                  VStack(alignment: .leading, spacing: 3) {
                    Text(doc.title).font(Ink.row).foregroundStyle(Ink.text).lineLimit(2).multilineTextAlignment(.leading)
                    Text(doc.text("day")).font(Ink.micro).monospacedDigit().foregroundStyle(Ink.text3)
                  }.frame(maxWidth: .infinity, alignment: .leading)
                  Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Ink.text3)
                }.padding(.vertical, 9).contentShape(Rectangle())
              }.buttonStyle(.plain)
            }
          }
        }
        if !notes.isEmpty {
          Button { tab = "notes" } label: {
            Text("查看全部资料笔记")
              .font(.system(size: 14, weight: .medium)).foregroundStyle(Ink.text2)
              .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
          }.buttonStyle(.plain)
        }
      }

      Card(icon: "text.bubble", title: "最近推进进展", meta: "\(progresses.count)") {
        if progresses.isEmpty {
          EmptyNote(text: "在个人推进台记录的领域进展会同步显示在这里。")
        } else {
          VStack(spacing: 0) {
            ForEach(Array(progresses.prefix(5).enumerated()), id: \.element.id) { idx, row in
              if idx > 0 { Hairline() }
              VStack(alignment: .leading, spacing: 4) {
                Text(row.text("body")).font(Ink.body).foregroundStyle(Ink.text).lineLimit(3)
                Text(row.text("day")).font(Ink.micro).monospacedDigit().foregroundStyle(Ink.text3)
              }.padding(.vertical, 9)
            }
          }
        }
      }
    }
  }

  private func timeView(domain: Record) -> some View {
    let now = Date()
    let domainSessions = studio.all("session").filter { $0.text("domainId") == domain.id }
    let sessionActivityIds = Set(domainSessions.map { $0.text("activityId") }.filter { !$0.isEmpty })
    let scopedBranches = studio.all("activity").filter {
      $0.text("domainId") == domain.id && (!$0.flag("archived") || sessionActivityIds.contains($0.id))
    }
    let validScopeId = scopedBranches.contains { $0.id == scopeActivityId } ? scopeActivityId : ""
    let filteredSessions = validScopeId.isEmpty
      ? domainSessions
      : domainSessions.filter { $0.text("activityId") == validScopeId }
    let summary = TimeMath.summarize(filteredSessions, now: now)
    let days = HabitRules.days(in: month)
    let monthTotal = days.compactMap { summary.daily[$0] }.reduce(0, +)

    return Page {
      if !scopedBranches.isEmpty {
        ChipBar(
          options: [("", "全领域")] + scopedBranches.map { ($0.id, $0.flag("archived") ? "\($0.title)（已归档）" : $0.title) },
          selection: Binding(
            get: { validScopeId },
            set: { scopeActivityId = $0 }
          )
        )
      }

      Card {
        MonthBar(month: $month)
        Figure(
          value: Clock.span(monthTotal),
          caption: "累计 \(Clock.span(summary.totalSeconds)) · 重叠时间已去重",
          font: Ink.figure
        )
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

      Card(icon: "calendar", title: "近 18 周节奏") {
        DurationHeatmapSection(daily: summary.daily)
      }

      if validScopeId.isEmpty && !scopedBranches.isEmpty {
        let rows = scopedBranches.map { branch -> (Record, Double) in
          let s = TimeMath.summarize(domainSessions.filter { $0.text("activityId") == branch.id }, now: now)
          return (branch, days.compactMap { s.daily[$0] }.reduce(0, +))
        }.filter { !$0.0.flag("archived") || $0.1 > 0 }
          .sorted { $0.1 > $1.1 }
        if !rows.isEmpty {
          Card(icon: "square.split.2x1", title: "分支分布") {
            ForEach(rows, id: \.0.id) { row in
              VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                  Text(row.0.title).font(Ink.row).foregroundStyle(Ink.text).lineLimit(2).multilineTextAlignment(.leading)
                  Spacer(minLength: 6)
                  Text(Clock.span(row.1)).font(.system(size: 14, weight: .semibold, design: .rounded))
                    .monospacedDigit().foregroundStyle(Ink.text)
                    .lineLimit(1).fixedSize(horizontal: true, vertical: false)
                }
                Meter(value: monthTotal > 0 ? row.1 / monthTotal : 0, height: 4)
              }
            }
          }
        }
      }

      NavigationLink(value: AcademyPracticeRoute(domainId: domain.id)) {
        HStack {
          Label("去个人推进台查看番茄钟与完整记录", systemImage: "scope")
            .font(.system(size: 14, weight: .medium)).foregroundStyle(Ink.text2)
          Spacer()
          Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Ink.text3)
        }
        .padding(Ink.pad)
        .background(Ink.card, in: RoundedRectangle(cornerRadius: Ink.radius, style: .continuous))
      }.buttonStyle(.plain)
    }
  }

  private func importMarkdown(_ urls: [URL], domainId: String) async {
    guard !importingMarkdown, !urls.isEmpty else { return }
    importingMarkdown = true
    importMessage = ""
    defer { importingMarkdown = false }
    let outcome = await DocumentsScreen.importMarkdownFiles(urls, studio: studio, domainId: domainId)
    importMessage = outcome.message
    if outcome.failedCount == 0, outcome.ids.count == 1 {
      importedId = outcome.ids.first
    }
  }
}

private struct AcademyDomainNotesList: View {
  @Environment(Studio.self) private var studio
  let domainId: String
  let importMessage: String
  let onWriteReview: () -> Void
  let onNewNote: () -> Void
  let onImportMarkdown: () -> Void
  @State private var query = ""
  @State private var searchIndex = DocumentSearchIndex()
  @State private var searchResult: SearchResult?

  private struct SearchRequest: Equatable {
    let revision: Int
    let domainId: String
    let query: String
  }

  private struct SearchResult {
    let request: SearchRequest
    let documents: [Record]
  }

  var body: some View {
    let source = studio.feed("document")
    let request = SearchRequest(revision: source.revision, domainId: domainId, query: query)
    let searching = searchResult?.request != request
    let docs = searching ? [] : (searchResult?.documents ?? [])

    return List {
      Section {
        HStack(spacing: 8) {
          Image(systemName: "magnifyingglass").foregroundStyle(Ink.text3)
          TextField("搜索本领域标题或正文…", text: $query)
            .font(Ink.body).foregroundStyle(Ink.text)
          if !query.isEmpty {
            Button { query = "" } label: {
              Image(systemName: "xmark.circle.fill").foregroundStyle(Ink.text3)
                .frame(width: 36, height: 36).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel("清除搜索")
          }
        }
        .padding(.vertical, 2)
        .cardRow()

        HStack(spacing: 10) {
          Button("写今日复盘", action: onWriteReview).buttonStyle(PillStyle(prominent: true, compact: true))
          Button("新建", action: onNewNote).buttonStyle(.chip)
          Button("导入 .md", action: onImportMarkdown).buttonStyle(.chip)
        }
        .cardRow()

        if !importMessage.isEmpty {
          Text(importMessage).font(Ink.meta).foregroundStyle(Ink.text2).cardRow()
        }
      }

      ForEach(docs) { doc in
        NavigationLink {
          ReaderScreen(id: doc.id)
        } label: {
          VStack(alignment: .leading, spacing: 5) {
            Text(doc.title).font(.system(size: 17, weight: .semibold)).foregroundStyle(Ink.text).lineLimit(2)
            Text(DocumentsScreen.excerpt(doc.text("body"))).font(Ink.meta).foregroundStyle(Ink.text2).lineLimit(2)
              .lineSpacing(2)
            Text(doc.text("day")).font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
          }.padding(.vertical, 4)
        }.cardRow()
      }

      if searching && !query.isEmpty {
        ProgressView("正在搜索文章…").cardRow()
      } else if !searching && docs.isEmpty {
        Section {
          VStack(alignment: .leading, spacing: 10) {
            Text(query.isEmpty ? "这个领域还没有资料笔记" : "没有找到相关文章").font(Ink.title)
            if query.isEmpty {
              Button("写今日复盘", action: onWriteReview).buttonStyle(.pillProminent)
            }
          }.padding(.vertical, 8).cardRow()
        }
      }
    }
    .studioList()
    .task(id: request) {
      let matched = await searchIndex.search(
        kind: "note", at: request.revision, records: source.records, query: request.query)
      let scoped = matched
        .filter { $0.text("domainId") == request.domainId }
        .sorted { ($0.text("day"), $0.updatedAt) > ($1.text("day"), $1.updatedAt) }
      if !Task.isCancelled {
        searchResult = SearchResult(request: request, documents: scoped)
      }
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
      Text(name).font(.system(size: 11.5, weight: .medium)).foregroundStyle(ghost ? Ink.text3 : Ink.text2)
        .lineLimit(2).multilineTextAlignment(.center).minimumScaleFactor(0.85)
    }
  }
}

/// Each department has its own mark; the tile stays black and white — distinction by glyph, not colour.
struct DepartmentIcon: View {
  let department: DepartmentInfo
  var pinned = false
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
      HStack(alignment: .firstTextBaseline, spacing: 3) {
        if pinned { Image(systemName: "star.fill").font(.system(size: 8)).foregroundStyle(Ink.text3) }
        Text(department.name).font(.system(size: 12, weight: .medium)).foregroundStyle(Ink.text2)
          .lineLimit(2).multilineTextAlignment(.center).minimumScaleFactor(0.85)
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
  @Environment(\.businessDay) private var businessDay
  @Environment(Studio.self) private var studio
  @State private var month = String(Day.today.prefix(7))
  @State private var settings = false
  var body: some View {
    let summary = TimeMath.summarize(studio.all("session"), now: Date())
    let time = summary.daily.filter { $0.key.hasPrefix(month) }.values.reduce(0, +)
    let lines = studio.all("journal").filter { $0.text("kind") == "chronicle" && $0.text("day").hasPrefix(month) }
    let spend = FinanceRules.total(studio.all("expense"), month: month, basis: .actual, asOf: businessDay)
    let records = studio.habitRecords
    let habits = studio.all("habit").filter { $0.text("status") != "archived" }
    let monthSummaries = HabitRules.months(habits: habits, month: month, records: records)
    let doneTasks = studio.all("task").filter { TaskRules.completionDay($0)?.hasPrefix(month) == true }
    Page {
      MonthBar(month: $month).padding(.horizontal, 6)
      LazyVGrid(columns: [GridItem(.flexible(), spacing: Ink.gap), GridItem(.flexible(), spacing: Ink.gap)], spacing: Ink.gap) {
        tile("推进", Clock.span(time), "scope")
        tile("花销", Money.format(spend), "creditcard")
        tile("完成任务", "\(doneTasks.count) 件", "checklist")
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
                .monospacedDigit().foregroundStyle(Ink.text).frame(width: 32, alignment: .leading)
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
    .onChange(of: businessDay) { previous, current in
      month = BusinessDate.following(month, from: previous, to: current)
    }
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

struct SearchTarget: Hashable {
  let feature: Feature
  let recordType: String
  let recordId: String
  let day: String?
}

struct SearchScreen: View {
  @Environment(Studio.self) private var studio
  @State private var query = ""
  @State private var results: [Record] = []

  private var visibleResults: [(record: Record, target: SearchTarget)] {
    results.compactMap { row in
      guard let feat = feature(row), studio.isFeatureEnabled(feat) else { return nil }
      let startDay = row.text("startDay")
      let dayVal = !startDay.isEmpty ? startDay : (row.text("day").isEmpty ? nil : row.text("day"))
      let target = SearchTarget(feature: feat, recordType: row.type, recordId: row.id, day: dayVal)
      return (row, target)
    }
  }

  var body: some View {
    let items = visibleResults
    List {
      ForEach(items, id: \.record.id) { item in
        NavigationLink(value: item.target) {
          VStack(alignment: .leading, spacing: 4) {
            Text(item.record.title.isEmpty ? item.record.text("text") : item.record.title)
              .font(Ink.row).foregroundStyle(Ink.text).lineLimit(2)
            Text(kind(item.record) + " · " + item.record.text("day", String(item.record.updatedAt.prefix(10))))
              .font(.system(size: 12)).monospacedDigit()
              .foregroundStyle(Ink.text3)
          }.padding(.vertical, 2)
        }.cardRow()
      }
      if !query.isEmpty && items.isEmpty {
        Text("没有找到相关记录").font(Ink.meta).foregroundStyle(Ink.text3).cardRow()
      }
    }
    .studioList()
    .navigationTitle("搜索").toolbarBackground(Ink.bg, for: .navigationBar)
    .searchable(text: $query, prompt: "文章、记录、任务、消费…")
    .task(id: "\(query)|\(studio.isBetaMode)") {
      try? await Task.sleep(for: .milliseconds(180))
      results = (try? await studio.store.search(query)) ?? []
    }
  }
  func kind(_ row: Record) -> String {
    [
      "document": "文章", "journal": "记录", "memoir": "回忆录", "excerpt": "书摘金句",
      "storageBox": "储物箱", "storageItem": "物品", "idea": "想法", "task": "任务",
      "taskList": "任务清单", "achievement": "成就", "expense": "消费", "problem": "问题",
      "readingItem": "收藏", "solution": "方案", "progress": "进展", "practiceEvent": "事件",
      "domain": "领域", "activity": "子领域", "session": "计时", "habit": "习惯",
      "metric": "指标", "wallet": "账户", "asset": "标的", "importantDay": "日子",
      "calendarEvent": "日程", "focus": "焦点", "checklist": "清单",
    ][row.type] ?? row.type
  }
  func feature(_ row: Record) -> Feature? {
    switch row.type {
    case "document": return row.text("kind") == "monthly" ? .monthly : row.text("kind") == "thought" ? .thoughts : .notes
    case "journal": return row.text("kind") == "raw" ? .raw : .chronicle
    case "memoir": return .memoir
    case "excerpt": return .excerpts
    case "storageBox", "storageItem": return .storage
    case "idea": return .ideas
    case "readingItem": return .reading
    case "task", "taskList": return .tasks
    case "achievement": return .achievements
    case "expense", "category", "budget", "recurringExpense": return .expenses
    case "wallet", "walletEntry", "asset": return .treasury
    case "habit", "habitRule", "habitLog": return .habits
    case "metric", "metricLog": return .metrics
    case "importantDay": return .days
    case "calendarEvent": return .schedule
    case "focus": return .focus
    case "checklist", "checklistRun": return .checklists
    case "domain", "activity", "problem", "solution", "progress", "practiceEvent", "session": return .practice
    default: return nil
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
            ? "当前为测试版：已开启「当下焦点」「书摘金句」等实验功能，随时可切回正式版，数据完整保留。"
            : "当前为正式版：仅展示已稳定模块。切换至「测试版」可随时体验「当下焦点」「书摘金句」。")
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
          HStack {
            Text("状态")
            Spacer()
            Label(studio.syncState.label, systemImage: studio.syncState.symbol)
              .foregroundStyle(Ink.text2).lineLimit(1).minimumScaleFactor(0.85)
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
            let failedClose = op.isSprintClose || (op.batchId != nil && batchOps.contains(where: \.isSprintClose))
            let summary = studio.pendingSummary(for: op)
            let needsReview = op.state == "conflict" || op.state == "error"
            VStack(alignment: .leading, spacing: 6) {
              Text(summary.title).lineLimit(2)
              Text(summary.metadata).font(.caption).monospacedDigit().foregroundStyle(Ink.text3)
              Text(
                failedClose && needsReview ? CouncilStore.sprintReviewMessage
                  : isTransferBatch && needsReview
                  ? "另一端已修改原文，请采用服务器版本后再打开最新原文重新选段"
                  : op.state == "conflict"
                    ? "另一端也改了这条"
                    : op.state == "error"
                      ? (op.entityType.hasPrefix("sprint") ? SprintRules.errorMessage(op.error) : (op.error ?? "内容需要检查"))
                      : op.state == "sending" ? "正在发送" : "等待同步"
              )
                .font(.caption).foregroundStyle(needsReview ? Ink.amber : Ink.text3)
              pendingDetails("本机改动", lines: summary.local)
              if let server = summary.server {
                pendingDetails("服务器当前 · \(server.metadata)", lines: server.lines)
              }
              if needsReview {
                HStack {
                  if !isTransferBatch && !failedClose {
                    Button("保留本机") { Task { await studio.resolve(op, keep: true) } }.buttonStyle(.chip)
                  }
                  Button(failedClose ? "取消这次结束或换期" : isTransferBatch ? "采用服务器（之后重选）" : "采用服务器") {
                    Task { await studio.resolve(op, keep: false) }
                  }.buttonStyle(.chip)
                }
              }
            }.listRowBackground(Ink.raised)
          }
          if studio.pending.isEmpty { Text("全部已同步").foregroundStyle(Ink.text3).listRowBackground(Ink.raised) }
        }
      }.scrollContentBackground(.hidden).background(Ink.card).scrollDismissesKeyboard(.interactively)
        .navigationTitle("设置").navigationBarTitleDisplayMode(.inline)
        .toolbar { Button("完成") { dismiss() }.fontWeight(.semibold) }
    }.studioSheet()
  }

  private func pendingDetails(_ label: String, lines: [String]) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(label).fontWeight(.semibold)
      ForEach(lines.indices, id: \.self) { index in
        Text(lines[index]).textSelection(.enabled)
      }
    }.font(.caption).foregroundStyle(Ink.text2)
  }
}
