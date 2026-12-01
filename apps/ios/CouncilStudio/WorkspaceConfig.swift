import CouncilCore
import SwiftUI

struct FolderIconOption: Identifiable, Hashable {
  let key: String
  let label: String
  let symbol: String
  var id: String { key }
}

enum FolderIconCatalog {
  static let all: [FolderIconOption] = [
    FolderIconOption(key: "dept-folder", label: "文件夹", symbol: "folder"),
    FolderIconOption(key: "dept-exec", label: "靶心", symbol: "scope"),
    FolderIconOption(key: "dept-finance", label: "货币", symbol: "yensign"),
    FolderIconOption(key: "dept-archive", label: "书架", symbol: "books.vertical"),
    FolderIconOption(key: "dept-academy", label: "原子", symbol: "atom"),
    FolderIconOption(key: "dept-book", label: "书籍", symbol: "book"),
    FolderIconOption(key: "dept-spark", label: "星芒", symbol: "sparkles"),
    FolderIconOption(key: "dept-compass", label: "罗盘", symbol: "safari"),
    FolderIconOption(key: "dept-bolt", label: "闪电", symbol: "bolt"),
    FolderIconOption(key: "dept-flame", label: "火焰", symbol: "flame"),
    FolderIconOption(key: "dept-leaf", label: "绿叶", symbol: "leaf"),
    FolderIconOption(key: "dept-moon", label: "星月", symbol: "moon.stars"),
    FolderIconOption(key: "dept-heart", label: "心形", symbol: "heart"),
    FolderIconOption(key: "dept-clock", label: "时钟", symbol: "clock"),
    FolderIconOption(key: "dept-grid", label: "网格", symbol: "square.grid.2x2"),
    FolderIconOption(key: "dept-layers", label: "层叠", symbol: "square.3.layers.3d"),
    FolderIconOption(key: "dept-bulb", label: "灯泡", symbol: "lightbulb"),
    FolderIconOption(key: "dept-bookmark", label: "书签", symbol: "bookmark"),
    FolderIconOption(key: "dept-shield", label: "盾牌", symbol: "shield"),
    FolderIconOption(key: "dept-globe", label: "地球", symbol: "globe.asia.australia"),
    FolderIconOption(key: "dept-box", label: "盒子", symbol: "archivebox"),
    FolderIconOption(key: "dept-pen", label: "钢笔", symbol: "pencil.line"),
    FolderIconOption(key: "dept-music", label: "音符", symbol: "music.note"),
    FolderIconOption(key: "dept-code", label: "代码", symbol: "chevron.left.forwardslash.chevron.right"),
  ]

  static let symbolByKey: [String: String] = Dictionary(
    uniqueKeysWithValues: all.map { ($0.key, $0.symbol) }
  )

  static func symbol(for icon: String?) -> String? {
    guard let icon, !icon.isEmpty, icon != "letter" else { return nil }
    return symbolByKey[icon]
  }
}

extension Studio {
  var workspaceConfigRecord: Record? {
    let rows = all("workspaceConfig")
    return rows.first { $0.id == WorkspaceRules.workspaceConfigID } ?? rows.first
  }

  var hiddenDepartments: [String] {
    workspaceConfigRecord?.data["hiddenDepartments"]?.strings ?? []
  }

  func isFeatureEnabled(_ key: String) -> Bool {
    if !isBetaMode && Studio.betaFeatures.contains(key) { return false }
    return true
  }

  func isFeatureEnabled(_ feature: Feature) -> Bool {
    isFeatureEnabled(feature.rawValue)
  }

  func featureName(_ feature: Feature) -> String {
    feature.name
  }

  var departmentFolders: [WorkspaceRules.DepartmentFolder] {
    WorkspaceRules.resolveDepartmentFolders(
      departments: all("department"),
      hiddenDepartments: hiddenDepartments
    )
  }

  var missingBuiltinDepartments: [WorkspaceRules.BuiltinDepartmentSpec] {
    let activeIds = Set(departmentFolders.map { $0.id.lowercased() })
    return WorkspaceRules.builtinDepartmentSpecs.filter { !activeIds.contains($0.id.lowercased()) }
  }

  private func saveHiddenDepartments(_ nextHidden: [String]) async {
    var data = workspaceConfigRecord?.data ?? [:]
    let unique = Array(NSOrderedSet(array: nextHidden).compactMap { $0 as? String })
    data["hiddenDepartments"] = .array(unique.map(JSONValue.string))
    if let existing = workspaceConfigRecord {
      _ = await save("workspaceConfig", data, id: existing.id, editBase: existing)
    } else {
      _ = await save("workspaceConfig", data, id: WorkspaceRules.workspaceConfigID)
    }
  }

  func createDepartmentFolder(name: String, features: [String], icon: String?) async {
    let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else { return }
    let unique = Array(NSOrderedSet(array: features).compactMap { $0 as? String })
    var payload: [String: JSONValue] = [
      "name": .string(clean),
      "features": .array(unique.map(JSONValue.string)),
    ]
    if let icon, !icon.isEmpty {
      payload["icon"] = .string(icon)
    }
    _ = await save("department", payload)
  }

  func saveDepartmentFolder(_ folder: WorkspaceRules.DepartmentFolder, name: String, features: [String], icon: String?) async {
    let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else { return }
    let unique = Array(NSOrderedSet(array: features).compactMap { $0 as? String })
    var payload: [String: JSONValue] = [
      "name": .string(clean),
      "features": .array(unique.map(JSONValue.string)),
    ]
    if let icon, !icon.isEmpty {
      payload["icon"] = .string(icon)
    } else if let stored = folder.record?.data["icon"] {
      payload["icon"] = stored
    }
    if let existing = folder.record {
      _ = await save("department", payload, id: existing.id, editBase: existing)
    } else {
      _ = await save("department", payload, id: folder.id)
    }
  }

  func deleteDepartmentFolder(_ folder: WorkspaceRules.DepartmentFolder) async {
    if let builtinKey = folder.builtinKey {
      let nextHidden = Array(NSOrderedSet(array: hiddenDepartments + [builtinKey]).compactMap { $0 as? String })
      if let existing = folder.record {
        var configData = workspaceConfigRecord?.data ?? [:]
        configData["hiddenDepartments"] = .array(nextHidden.map(JSONValue.string))
        let writes: [BatchWrite] = [
          BatchWrite(
            type: "workspaceConfig",
            id: workspaceConfigRecord?.id ?? WorkspaceRules.workspaceConfigID,
            baseVersion: workspaceConfigRecord?.version ?? 0,
            action: .put,
            data: configData
          ),
          BatchWrite(
            type: "department",
            id: existing.id,
            baseVersion: existing.version,
            action: .delete
          ),
        ]
        _ = await commitTogether(writes)
      } else {
        await saveHiddenDepartments(nextHidden)
      }
      return
    }
    if let record = folder.record {
      await remove(record)
    }
  }

  func restoreDefaultDepartmentFolders() async {
    if !hiddenDepartments.isEmpty {
      await saveHiddenDepartments([])
    }
    for spec in missingBuiltinDepartments {
      _ = await save(
        "department",
        [
          "name": .string(spec.key),
          "features": .array(spec.features.map(JSONValue.string)),
        ],
        id: spec.id
      )
    }
  }

  func unhideBuiltinDepartmentIfNeeded(_ entityId: String) async {
    guard let spec = WorkspaceRules.builtinDepartmentById(entityId) else { return }
    if hiddenDepartments.contains(spec.key) {
      await saveHiddenDepartments(hiddenDepartments.filter { $0 != spec.key })
    }
  }
}

// MARK: - Department Folder Editor

struct DepartmentFolderEditorSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss

  let folder: WorkspaceRules.DepartmentFolder?
  var onDeleted: (() -> Void)? = nil

  @State private var name = ""
  @State private var iconKey = "dept-folder"
  @State private var selectedKeys: [String] = []
  @State private var saving = false
  @State private var confirmingDelete = false

  private var availableFeatures: [Feature] {
    Feature.allCases.filter { studio.isFeatureEnabled($0) }
  }

  private let iconColumns = Array(repeating: GridItem(.flexible(), spacing: 8), count: 5)

  var body: some View {
    NavigationStack {
      Form {
        Section("文件夹名称") {
          TextField("例如：读书思考、效率工具…", text: $name)
        }
        .listRowBackground(Ink.raised)

        Section("文件夹图标") {
          LazyVGrid(columns: iconColumns, spacing: 8) {
            let letterActive = iconKey == "letter"
            Button {
              iconKey = "letter"
            } label: {
              let letter = name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(1)
              Text(letter.isEmpty ? "字" : String(letter))
                .font(.system(size: 16, weight: .semibold, design: .serif))
                .foregroundStyle(letterActive ? Ink.bg : Ink.text2)
                .frame(maxWidth: .infinity)
                .frame(height: 42)
                .background(
                  RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(letterActive ? Ink.text : Ink.card)
                )
                .overlay(
                  RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(letterActive ? Ink.text : Ink.line, lineWidth: 1)
                )
            }
            .buttonStyle(.plain)

            ForEach(FolderIconCatalog.all) { opt in
              let active = iconKey == opt.key
              Button {
                iconKey = opt.key
              } label: {
                Image(systemName: opt.symbol)
                  .font(.system(size: 17, weight: .light))
                  .foregroundStyle(active ? Ink.bg : Ink.text2)
                  .frame(maxWidth: .infinity)
                  .frame(height: 42)
                  .background(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                      .fill(active ? Ink.text : Ink.card)
                  )
                  .overlay(
                    RoundedRectangle(cornerRadius: 10, style: .continuous)
                      .strokeBorder(active ? Ink.text : Ink.line, lineWidth: 1)
                  )
              }
              .buttonStyle(.plain)
              .accessibilityLabel(opt.label)
            }
          }
          .padding(.vertical, 4)
        }
        .listRowBackground(Ink.raised)

        Section {
          ForEach(availableFeatures) { feature in
            let on = selectedKeys.contains(feature.rawValue)
            Button {
              if on {
                selectedKeys.removeAll { $0 == feature.rawValue }
              } else {
                selectedKeys.append(feature.rawValue)
              }
            } label: {
              HStack(spacing: 12) {
                Image(systemName: feature.symbol)
                  .font(.system(size: 15))
                  .foregroundStyle(on ? Ink.text : Ink.text3)
                  .frame(width: 22)
                Text(feature.name)
                  .foregroundStyle(Ink.text)
                if Studio.betaFeatures.contains(feature.rawValue) {
                  Text("测试版")
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(Ink.amber)
                    .padding(.horizontal, 5)
                    .padding(.vertical, 2)
                    .background(Capsule().fill(Ink.amber.opacity(0.16)))
                }
                Spacer()
                Image(systemName: on ? "checkmark.circle.fill" : "circle")
                  .foregroundStyle(on ? Ink.text : Ink.text3)
              }
            }
            .buttonStyle(.plain)
          }
        } header: {
          Text("包含的功能（已选 \(selectedKeys.count) 项）")
        }
        .listRowBackground(Ink.raised)

        if let folder {
          Section {
            Button(role: .destructive) {
              confirmingDelete = true
            } label: {
              HStack {
                Spacer()
                Text("删除文件夹")
                Spacer()
              }
            }
          } footer: {
            Text("删除文件夹不会删除里面任何功能中的真实数据。")
          }
          .listRowBackground(Ink.raised)
          .confirmationDialog(
            "确定删除文件夹「\(folder.name)」吗？",
            isPresented: $confirmingDelete,
            titleVisibility: .visible
          ) {
            Button("删除文件夹（保留应用数据）", role: .destructive) {
              Task {
                await studio.deleteDepartmentFolder(folder)
                dismiss()
                onDeleted?()
              }
            }
            Button("取消", role: .cancel) {}
          }
        }
      }
      .scrollContentBackground(.hidden)
      .background(Ink.card)
      .navigationTitle(folder == nil ? "新建文件夹" : "编辑文件夹")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("取消") { dismiss() }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button("保存") {
            Task { await save() }
          }
          .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || saving)
        }
      }
      .onAppear {
        if let folder {
          name = folder.name
          iconKey = FolderIconCatalog.symbol(for: folder.icon) != nil ? (folder.icon ?? "letter") : "letter"
          selectedKeys = folder.features
        } else {
          iconKey = "dept-folder"
        }
      }
    }
  }

  private func save() async {
    let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else { return }
    saving = true
    defer { saving = false }
    if let folder {
      await studio.saveDepartmentFolder(folder, name: clean, features: selectedKeys, icon: iconKey)
    } else {
      await studio.createDepartmentFolder(name: clean, features: selectedKeys, icon: iconKey)
    }
    dismiss()
  }
}

// MARK: - Trash Screen (Restore & Permanent Purge)

struct TrashScreen: View {
  @Environment(Studio.self) private var studio
  @State private var records: [Record] = []
  @State private var query = ""
  @State private var busy = false
  @State private var notice = ""
  @State private var confirmingEmpty = false
  @State private var purgeTarget: Record?

  private static let kindLabels: [String: String] = [
    "department": "文件夹", "workspaceConfig": "工作区配置", "domain": "领域", "activity": "子领域",
    "problem": "问题", "solution": "方案", "practiceEvent": "推进事件", "session": "计时",
    "progress": "进展", "taskList": "清单", "task": "任务", "checklist": "准备清单",
    "checklistRun": "清单勾选", "focus": "当下焦点", "achievement": "成就", "habit": "习惯",
    "habitRule": "习惯规则", "habitLog": "习惯打卡", "budget": "月度预算", "category": "消费分类",
    "expense": "消费", "recurringExpense": "固定支出", "wallet": "国库账户", "asset": "资产",
    "assetPrice": "资产行情", "walletEntry": "国库记录", "document": "文章", "journal": "记录",
    "idea": "想法", "memoir": "回忆录", "excerpt": "书摘金句", "readingItem": "收藏",
    "metric": "指标", "metricLog": "指标记录", "importantDay": "重要日子", "calendarEvent": "日程",
    "storageBox": "储物箱", "storageItem": "储物物品",
  ]

  private var filtered: [Record] {
    let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !q.isEmpty else { return records }
    return records.filter { row in
      displayTitle(row).localizedCaseInsensitiveContains(q)
        || (Self.kindLabels[row.type] ?? row.type).localizedCaseInsensitiveContains(q)
    }
  }

  var body: some View {
    List {
      if !notice.isEmpty {
        Section {
          Text(notice)
            .font(Ink.meta)
            .foregroundStyle(Ink.text2)
            .listRowBackground(Ink.raised)
        }
      }

      if filtered.isEmpty {
        Section {
          Text(records.isEmpty ? "回收站是空的" : "没有匹配的已删除记录")
            .font(Ink.meta)
            .foregroundStyle(Ink.text3)
            .frame(maxWidth: .infinity, alignment: .center)
            .padding(.vertical, 12)
            .listRowBackground(Ink.raised)
        }
      } else {
        Section("已删除记录 · \(filtered.count)") {
          ForEach(filtered) { row in
            HStack(spacing: 10) {
              VStack(alignment: .leading, spacing: 3) {
                Text(displayTitle(row))
                  .font(Ink.row)
                  .foregroundStyle(Ink.text)
                  .lineLimit(2)
                Text("\(Self.kindLabels[row.type] ?? row.type) · \(String(row.updatedAt.prefix(10)))")
                  .font(.system(size: 12))
                  .foregroundStyle(Ink.text3)
              }
              Spacer()
              Button("恢复") {
                Task { await restore(row) }
              }
              .font(Ink.meta)
              .buttonStyle(.chip)
              .disabled(busy)
              Button("彻底删") {
                purgeTarget = row
              }
              .font(Ink.meta)
              .foregroundStyle(Ink.danger)
              .buttonStyle(.plain)
              .disabled(busy)
            }
            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
              Button("彻底删除", role: .destructive) {
                purgeTarget = row
              }
            }
            .swipeActions(edge: .leading, allowsFullSwipe: true) {
              Button("恢复") {
                Task { await restore(row) }
              }
              .tint(Ink.live)
            }
            .listRowBackground(Ink.raised)
          }
        }
      }
    }
    .scrollContentBackground(.hidden)
    .background(Ink.card)
    .navigationTitle("回收站")
    .navigationBarTitleDisplayMode(.inline)
    .searchable(text: $query, prompt: "搜索已删除记录…")
    .toolbar {
      if !records.isEmpty {
        ToolbarItem(placement: .topBarTrailing) {
          Button(busy ? "清空中…" : "清空", role: .destructive) {
            confirmingEmpty = true
          }
          .disabled(busy)
        }
      }
    }
    .task {
      await reload()
    }
    .confirmationDialog(
      "确定彻底清空全部 \(records.count) 条回收站记录吗？删除后无法恢复，并会同步从所有设备移除。",
      isPresented: $confirmingEmpty,
      titleVisibility: .visible
    ) {
      Button("确认清空回收站", role: .destructive) {
        Task { await purge(targets: nil) }
      }
      Button("取消", role: .cancel) {}
    }
    .confirmationDialog(
      purgeTarget.map { "确定彻底删除「\(displayTitle($0))」吗？删除后无法恢复。" } ?? "",
      isPresented: Binding(
        get: { purgeTarget != nil },
        set: { if !$0 { purgeTarget = nil } }
      ),
      titleVisibility: .visible
    ) {
      if let target = purgeTarget {
        Button("彻底删除", role: .destructive) {
          purgeTarget = nil
          Task { await purge(targets: [(entityType: target.type, entityId: target.id)]) }
        }
      }
      Button("取消", role: .cancel) { purgeTarget = nil }
    }
  }

  private func displayTitle(_ row: Record) -> String {
    let primary = row.title.trimmingCharacters(in: .whitespacesAndNewlines)
    if !primary.isEmpty { return primary }
    let text = row.text("text").trimmingCharacters(in: .whitespacesAndNewlines)
    if !text.isEmpty { return String(text.prefix(60)) }
    let day = row.text("day").trimmingCharacters(in: .whitespacesAndNewlines)
    if !day.isEmpty { return "\(Self.kindLabels[row.type] ?? row.type) · \(day)" }
    return String(row.id.prefix(8))
  }

  private func reload() async {
    records = await studio.loadTrashRecords()
  }

  private func restore(_ row: Record) async {
    busy = true
    defer { busy = false }
    notice = ""
    _ = await studio.save(row.type, row.data, id: row.id)
    if row.type == "department" {
      await studio.unhideBuiltinDepartmentIfNeeded(row.id)
    }
    await reload()
    notice = "已恢复「\(displayTitle(row))」"
  }

  private func purge(targets: [(entityType: String, entityId: String)]?) async {
    busy = true
    defer { busy = false }
    notice = ""
    do {
      let res = try await studio.purgeTrash(targets: targets)
      if res.purged > 0 && res.skipped.isEmpty {
        notice = "已彻底删除 \(res.purged) 条记录。"
      } else if res.purged > 0 {
        notice = "已彻底删除 \(res.purged) 条，\(res.skipped.count) 条因仍被有效记录引用或存在待同步编辑而保留。"
      } else if !res.skipped.isEmpty {
        notice = res.skipped.contains(where: { $0.reason == "REFERENCED_BY_LIVE_RECORD" })
          ? "无法彻底删除：该记录仍被其他有效记录引用。"
          : "未能删除（跳过 \(res.skipped.count) 条）。"
      } else {
        notice = "回收站已空。"
      }
      await reload()
    } catch {
      notice = error.localizedDescription
    }
  }
}
