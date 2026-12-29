import CouncilCore
import SwiftUI

private var currentAchievementYear: String { String(Day.today.prefix(4)) }

private func achievementYear(_ record: Record) -> String {
  let year = record.text("year").trimmingCharacters(in: .whitespacesAndNewlines)
  return year.isEmpty ? currentAchievementYear : year
}

enum AchievementIcons {
  static let all: [(key: String, label: String, symbol: String)] = [
    ("check", "达成", "checkmark.seal"),
    ("run", "跑步", "figure.run"),
    ("mountain", "山峰", "mountain.2"),
    ("bike", "骑行", "figure.outdoor.cycle"),
    ("compass", "远行", "safari"),
    ("globe", "世界", "globe.asia.australia"),
    ("book", "阅读", "book.closed"),
    ("language", "语言", "character.book.closed"),
    ("coin", "储备", "yensign.circle"),
    ("code", "作品", "chevron.left.forwardslash.chevron.right"),
    ("home", "生活", "house"),
    ("clock", "积累", "clock"),
  ]

  static func symbol(_ key: String) -> String {
    all.first { $0.key == key }?.symbol ?? "trophy"
  }
}

// MARK: - iPhone Achievements Screen

struct AchievementsScreen: View {
  @Environment(Studio.self) private var studio
  @AppStorage("studio-achievement-categories-v2") private var storedCategoriesRaw = ""
  @State private var scope = "all"
  @State private var category = "all"
  @State private var status = "all"
  @State private var quickTitle = ""
  @State private var selectedRecord: Record?
  @State private var editingSheet: AchievementEditorConfig?
  @State private var showCategories = false

  var allRecords: [Record] {
    studio.all("achievement").filter { !$0.id.hasPrefix("a0000000-0000-4000-8000-0000000000") }
  }

  var storedCategories: [String] {
    storedCategoriesRaw
      .split(separator: "\n")
      .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty }
  }

  func setStoredCategories(_ list: [String]) {
    var seen = Set<String>()
    let unique = list
      .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty && seen.insert($0).inserted }
    storedCategoriesRaw = unique.joined(separator: "\n")
  }

  var categories: [String] {
    var list = storedCategories
    for r in allRecords {
      let c = r.text("category").trimmingCharacters(in: .whitespacesAndNewlines)
      if !c.isEmpty && !list.contains(c) { list.append(c) }
    }
    return list
  }

  var filtered: [Record] {
    allRecords.filter { r in
      if scope != "all" && r.text("scope", "lifetime") != scope { return false }
      if category != "all" && r.text("category") != category { return false }
      let done = r.flag("completed")
      if status == "done" && !done { return false }
      if status == "pending" && done { return false }
      return true
    }
  }

  var hasActiveFilter: Bool {
    scope != "all" || category != "all" || status != "all"
  }

  var activeFilterSummary: String {
    var parts: [String] = []
    if scope == "lifetime" { parts.append("人生成就") }
    else if scope == "annual" { parts.append("年度成就") }
    if category != "all" { parts.append(category) }
    if status == "pending" { parts.append("未完成") }
    else if status == "done" { parts.append("已完成") }
    return parts.joined(separator: " · ")
  }

  var lifetimeFiltered: [Record] {
    filtered.filter { $0.text("scope", "lifetime") == "lifetime" }
  }

  var annualFiltered: [Record] {
    filtered.filter { $0.text("scope", "lifetime") == "annual" }
  }

  var body: some View {
    let doneCount = filtered.filter { $0.flag("completed") }.count
    let totalCount = filtered.count
    let ratio = totalCount > 0 ? Double(doneCount) / Double(totalCount) : 0
    let lifetimeAll = allRecords.filter { $0.text("scope", "lifetime") == "lifetime" }
    let annualByYear = Dictionary(grouping: annualFiltered, by: achievementYear)
    let annualAll = allRecords.filter { $0.text("scope", "lifetime") == "annual" }

    Page {
      // 1. Overview Hero Card (clean, without daily-habit style accumulating counters)
      Card(icon: "trophy", title: "成就总览", meta: "已完成 \(Int((ratio * 100).rounded()))%") {
        HStack(alignment: .lastTextBaseline) {
          Figure(
            value: "\(doneCount)",
            unit: "/ \(totalCount) 项已点亮",
            font: Ink.figureMid
          )
          Spacer()
        }
        Meter(value: ratio, height: 6)
        StatRow(items: [
          ("人生成就", "\(lifetimeAll.filter { $0.flag("completed") }.count)/\(lifetimeAll.count)"),
          ("年度成就", "\(annualAll.filter { $0.flag("completed") }.count)/\(annualAll.count)"),
        ])
      }

      // Quiet inline indicator only when a toolbar filter is active
      if hasActiveFilter {
        HStack(spacing: 8) {
          Text("已筛选：\(activeFilterSummary)")
            .font(Ink.micro)
            .foregroundStyle(Ink.text3)
          Spacer()
          Button("清除") {
            withAnimation(.snappy(duration: 0.18)) {
              scope = "all"
              category = "all"
              status = "all"
            }
          }
          .font(Ink.micro)
          .foregroundStyle(Ink.text2)
          .padding(.horizontal, 6)
          .frame(minHeight: 32)
          .contentShape(Rectangle())
          .buttonStyle(.plain)
        }
        .padding(.horizontal, 4)
      }

      // 2. Lifetime Achievements List (Unified 46x46 Square Emblem Cards)
      if !lifetimeFiltered.isEmpty {
        SectionLabel(
          text: "人生成就",
          trailing: "\(lifetimeFiltered.filter { $0.flag("completed") }.count)/\(lifetimeFiltered.count) 已点亮"
        )
        VStack(spacing: 10) {
          ForEach(lifetimeFiltered) { item in
            MobileAchievementCard(
              record: item,
              allRecords: allRecords,
              onTap: { selectedRecord = item }
            )
          }
        }
      }

      // 3. Annual Achievements List
      ForEach(annualByYear.keys.sorted(by: >), id: \.self) { year in
        let group = annualByYear[year] ?? []
        SectionLabel(
          text: "\(year) 年度成就",
          trailing: "\(group.filter { $0.flag("completed") }.count)/\(group.count) 已点亮"
        )
        VStack(spacing: 10) {
          ForEach(group) { item in
            MobileAchievementCard(
              record: item,
              allRecords: allRecords,
              onTap: { selectedRecord = item }
            )
          }
        }
      }

      if filtered.isEmpty {
        Card {
          EmptyNote(text: "当前条件下还没有成就记录，可在底部随手添加", icon: "trophy")
        }
      }
    }
    .toolbar(.hidden, for: .tabBar)
    .studioScreen("成就")
    .safeAreaInset(edge: .bottom) {
      Composer(
        text: $quickTitle,
        placeholder: scope == "annual" ? "记下一个今年想完成的目标…" : "记下一个想完成的人生成就…"
      ) {
        let title = quickTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return }
        quickTitle = ""
        let targetScope = scope == "annual" ? "annual" : "lifetime"
        let targetCat = category == "all" ? (categories.first ?? "") : category
        Task {
          await studio.save(
            "achievement",
            [
              "title": .string(title),
              "description": .string(""),
              "scope": .string(targetScope),
              "year": .string(currentAchievementYear),
              "category": .string(targetCat),
              "icon": .string("check"),
              "prevIds": .array([]),
              "current": .number(0),
              "target": .number(1),
              "unit": .string("次"),
              "completed": .bool(false),
              "note": .string(""),
            ]
          )
        }
      }
    }
    .toolbar {
      ToolbarItemGroup(placement: .topBarTrailing) {
        Menu {
          Section("跨度") {
            Picker("跨度", selection: $scope) {
              Text("全部 (\(allRecords.count))").tag("all")
              Text("人生成就 (\(lifetimeAll.count))").tag("lifetime")
              Text("年度成就 (\(annualAll.count))").tag("annual")
            }
          }
          Section("状态") {
            Picker("状态", selection: $status) {
              Text("全部状态").tag("all")
              Text("未完成").tag("pending")
              Text("已完成").tag("done")
            }
          }
          if !categories.isEmpty {
            Section("板块") {
              Picker("板块", selection: $category) {
                Text("全部板块").tag("all")
                ForEach(categories, id: \.self) { cat in
                  Text(cat).tag(cat)
                }
              }
            }
          }
          Section {
            if hasActiveFilter {
              Button("清除全部筛选", role: .destructive) {
                scope = "all"
                category = "all"
                status = "all"
              }
            }
            Button("管理板块", systemImage: "tag") {
              showCategories = true
            }
          }
        } label: {
          Image(systemName: hasActiveFilter ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
        }.accessibilityLabel("筛选与板块")

        Button {
          editingSheet = AchievementEditorConfig(
            record: nil,
            defaultScope: scope == "annual" ? "annual" : "lifetime",
            defaultCategory: category == "all" ? (categories.first ?? "") : category,
            defaultPrevId: nil
          )
        } label: {
          Image(systemName: "plus")
        }.accessibilityLabel("新建成就")
      }
    }
    .task {
      for demo in studio.all("achievement") where demo.id.hasPrefix("a0000000-0000-4000-8000-0000000000") {
        await studio.remove(demo)
      }
    }
    .sheet(item: $selectedRecord) { rec in
      let latest = allRecords.first { $0.id == rec.id } ?? rec
      AchievementDetailSheet(
        record: latest,
        allRecords: allRecords,
        onSelectOther: { other in selectedRecord = other },
        onEdit: { target in
          selectedRecord = nil
          editingSheet = AchievementEditorConfig(
            record: target,
            defaultScope: target.text("scope", "lifetime"),
            defaultCategory: target.text("category"),
            defaultPrevId: nil
          )
        },
        onAppendNext: { fromTarget in
          selectedRecord = nil
          editingSheet = AchievementEditorConfig(
            record: nil,
            defaultScope: fromTarget.text("scope", "lifetime"),
            defaultCategory: fromTarget.text("category"),
            defaultPrevId: fromTarget.id
          )
        }
      )
    }
    .sheet(item: $editingSheet) { config in
      AchievementEditorSheet(
        config: config,
        categories: categories,
        allRecords: allRecords,
        onEnsureCategory: { newCat in
          let trimmed = newCat.trimmingCharacters(in: .whitespacesAndNewlines)
          if !trimmed.isEmpty && !storedCategories.contains(trimmed) {
            setStoredCategories(storedCategories + [trimmed])
          }
        }
      )
    }
    .sheet(isPresented: $showCategories) {
      AchievementCategoriesSheet(
        categories: categories,
        allRecords: allRecords,
        onAdd: { name in
          setStoredCategories(categories + [name])
        },
        onRename: { oldName, newName in
          let next = categories.map { $0 == oldName ? newName : $0 }
          setStoredCategories(next)
          if category == oldName { category = newName }
          Task {
            for r in allRecords where r.text("category") == oldName {
              await studio.update(r, ["category": .string(newName)])
            }
          }
        },
        onDelete: { name in
          setStoredCategories(categories.filter { $0 != name })
          if category == name { category = "all" }
          Task {
            for r in allRecords where r.text("category") == name {
              await studio.update(r, ["category": .string("")])
            }
          }
        }
      )
    }
  }
}

// MARK: - Unified 46x46 Emblem Box

struct AchievementEmblemBox: View {
  let iconKey: String
  let done: Bool
  var size: CGFloat = 46

  var body: some View {
    let radius = size * 0.24
    ZStack {
      RoundedRectangle(cornerRadius: radius, style: .continuous)
        .fill(done ? Ink.text : Ink.raised)
      if !done {
        RoundedRectangle(cornerRadius: radius, style: .continuous)
          .stroke(Ink.line, lineWidth: 1)
      }
      Image(systemName: AchievementIcons.symbol(iconKey))
        .font(.system(size: size * 0.41, weight: .semibold))
        .foregroundStyle(done ? Color.black : Ink.text2)
    }
    .frame(width: size, height: size)
  }
}

enum AchievementFormat {
  static func number(_ value: Double) -> String {
    if let integer = Int(exactly: value) {
      return NumberFormatter.localizedString(from: NSNumber(value: integer), number: .decimal)
    }
    return String(format: "%.1f", value)
  }
  static func plainNumber(_ value: Double) -> String {
    if let integer = Int(exactly: value) { return String(integer) }
    return String(value)
  }
  static func date(from day: String) -> Date {
    let f = DateFormatter()
    f.calendar = Calendar(identifier: .gregorian)
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "yyyy-MM-dd"
    return f.date(from: day) ?? Date()
  }
  static func dayString(from date: Date) -> String {
    let f = DateFormatter()
    f.calendar = Calendar(identifier: .gregorian)
    f.locale = Locale(identifier: "en_US_POSIX")
    f.dateFormat = "yyyy-MM-dd"
    return f.string(from: date)
  }
}

// MARK: - Unified Mobile Achievement Card (Matches V4 Web Proportions)

struct MobileAchievementCard: View {
  @Environment(Studio.self) private var studio
  let record: Record
  let allRecords: [Record]
  let onTap: () -> Void

  var body: some View {
    let done = record.flag("completed")
    let prog = studio.achievementProgress(record)
    let target = max(1, prog.target)
    let current = prog.current
    let ratio = prog.ratio
    let ready = prog.readyToClaim
    let tag = record.text("scope", "lifetime") == "annual"
      ? "\(achievementYear(record)) 年度"
      : record.text("category", "人生成就")
    let desc = record.text("description")
    let note = record.text("note").trimmingCharacters(in: .whitespacesAndNewlines)
    let completedAt = record.text("completedAt")
    let nextStage = allRecords.first { ($0.data["prevIds"]?.strings ?? []).contains(record.id) }

    VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .top, spacing: 13) {
        AchievementEmblemBox(iconKey: record.text("icon", "check"), done: done, size: 46)

        VStack(alignment: .leading, spacing: 5) {
          // Row 1: Title + Tag
          HStack(alignment: .top, spacing: 6) {
            Text(record.title)
              .font(.system(size: 15, weight: .semibold))
              .foregroundStyle(done || ready ? Ink.text : Ink.text.opacity(0.84))
              .lineLimit(2)
            Spacer(minLength: 4)
            HStack(spacing: 4) {
              if prog.autoSynced && !prog.sourceLabel.isEmpty {
                Text("联动")
                  .font(.system(size: 10, weight: .semibold))
                  .foregroundStyle(ready ? Ink.amber : Ink.text2)
                  .padding(.horizontal, 6)
                  .padding(.vertical, 2)
                  .background(ready ? Ink.amber.opacity(0.16) : Ink.raised, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
                  .lineLimit(1)
                  .fixedSize(horizontal: true, vertical: false)
              }
              Text(tag)
                .font(.system(size: 10, weight: .medium))
                .foregroundStyle(Ink.text3)
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(Ink.raised, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
                .lineLimit(1)
                .frame(maxWidth: 92)
            }
          }

          // Row 2: Completion record excerpt when completed, else requirement description
          Text(
            done && !note.isEmpty
              ? note
              : (prog.autoSynced && !prog.sourceLabel.isEmpty
                ? "自动监测：\(prog.sourceLabel)"
                : (desc.isEmpty ? (record.text("scope") == "annual" ? "年度目标" : "人生成就") : desc))
          )
            .font(.system(size: 12))
            .foregroundStyle(ready ? Ink.amber : Ink.text3)
            .lineLimit(2)

          // Row 3 (non-ready): Progress bar or Completion Date
          if !ready {
            if (target > 1 || prog.autoSynced) && !done {
              HStack(spacing: 10) {
                Meter(value: ratio, tint: Ink.text2, height: 5)
                Text("\(AchievementFormat.number(current))/\(AchievementFormat.number(target))\u{00A0}\(record.text("unit", "次"))")
                  .font(.system(size: 11, weight: .medium)).monospacedDigit()
                  .foregroundStyle(Ink.text3)
                  .lineLimit(1)
                  .fixedSize(horizontal: true, vertical: false)
              }
            } else {
              HStack(spacing: 6) {
                Text(done ? (completedAt.isEmpty ? "已达成" : "\(completedAt) 达成") : "未完成")
                  .font(.system(size: 11, weight: .medium)).monospacedDigit()
                  .foregroundStyle(done ? Ink.text2 : Ink.text3)
                  .lineLimit(1)
                  .fixedSize(horizontal: true, vertical: false)
                Spacer(minLength: 4)
                if target > 1 {
                  Text("\(AchievementFormat.number(target))\u{00A0}\(record.text("unit", "次"))")
                    .font(.system(size: 11)).monospacedDigit()
                    .foregroundStyle(Ink.text3)
                    .lineLimit(1)
                    .fixedSize(horizontal: true, vertical: false)
                } else if let nextStage {
                  Text("→ \(nextStage.title)")
                    .font(.system(size: 11))
                    .foregroundStyle(Ink.text3)
                    .lineLimit(1)
                }
              }
            }
          }
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .contentShape(Rectangle())
      .onTapGesture(perform: onTap)

      if ready {
        HStack(spacing: 8) {
          Text("已达标 · \(AchievementFormat.number(current))/\(AchievementFormat.number(target))\u{00A0}\(record.text("unit", "次"))")
            .font(.system(size: 11.5, weight: .medium)).monospacedDigit()
            .foregroundStyle(Ink.amber)
            .lineLimit(1).minimumScaleFactor(0.8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
            .onTapGesture(perform: onTap)
          Button("点击达成") {
            Task {
              await studio.update(record, [
                "completed": .bool(true),
                "completedAt": .string(Day.today),
                "current": .number(max(current, target)),
              ])
            }
          }
          .font(.system(size: 12, weight: .bold))
          .foregroundStyle(.black)
          .lineLimit(1)
          .fixedSize(horizontal: true, vertical: false)
          .padding(.horizontal, 12)
          .frame(minHeight: 32)
          .background(Ink.amber, in: Capsule())
          .contentShape(Capsule())
          .buttonStyle(.plain)
          .sensoryFeedback(.success, trigger: done)
        }
      }
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 12)
    .background(
      ready ? Ink.amber.opacity(0.08) : (done ? Ink.raised.opacity(0.85) : Ink.card),
      in: RoundedRectangle(cornerRadius: 18, style: .continuous)
    )
    .overlay(
      RoundedRectangle(cornerRadius: 18, style: .continuous)
        .stroke(ready ? Ink.amber.opacity(0.65) : (done ? Color.white.opacity(0.14) : Ink.line), lineWidth: ready ? 1.25 : 1)
    )
  }
}

// MARK: - Achievement Detail & Vertical Progression Chain Sheet

struct AchievementDetailSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  let record: Record
  let allRecords: [Record]
  let onSelectOther: (Record) -> Void
  let onEdit: (Record) -> Void
  let onAppendNext: (Record) -> Void

  @State private var noteText = ""
  @State private var completedDay = ""
  @State private var completedDate = Date()
  @State private var progressInput = ""
  private enum DetailField { case progress, note }
  @FocusState private var focusedField: DetailField?

  /// Walk up and down `prevIds` to show the connected vertical progression ladder on mobile.
  var progressionChain: [Record] {
    let byId = Dictionary(uniqueKeysWithValues: allRecords.map { ($0.id, $0) })
    var ancestors: [Record] = []
    var seen = Set<String>([record.id])
    var curr = record
    while let prevId = (curr.data["prevIds"]?.strings ?? []).first(where: { byId[$0] != nil }),
          !seen.contains(prevId),
          let parent = byId[prevId]
    {
      seen.insert(prevId)
      ancestors.insert(parent, at: 0)
      curr = parent
    }

    var descendants: [Record] = []
    var tail = record
    while let next = allRecords.first(where: {
      ($0.data["prevIds"]?.strings ?? []).contains(tail.id) && !seen.contains($0.id)
    }) {
      seen.insert(next.id)
      descendants.append(next)
      tail = next
    }

    let chain = ancestors + [record] + descendants
    return chain.count > 1 ? chain : []
  }

  var body: some View {
    let done = record.flag("completed")
    let prog = studio.achievementProgress(record)
    let target = max(1, prog.target)
    let current = prog.current
    let unit = record.text("unit", "次")
    let ratio = prog.ratio

    NavigationStack {
      Page {
        // Hero Header
        Card {
          HStack(alignment: .top, spacing: 14) {
            AchievementEmblemBox(iconKey: record.text("icon", "check"), done: done, size: 52)
            VStack(alignment: .leading, spacing: 5) {
              HStack(spacing: 6) {
                Text(record.text("scope") == "annual" ? "\(achievementYear(record)) 年度成就" : "人生成就")
                  .font(Ink.micro).foregroundStyle(Ink.text2)
                  .padding(.horizontal, 7).padding(.vertical, 2)
                  .background(Ink.raised, in: Capsule())
                if !record.text("category").isEmpty {
                  Text(record.text("category"))
                    .font(Ink.micro).foregroundStyle(Ink.text3)
                    .padding(.horizontal, 7).padding(.vertical, 2)
                    .background(Ink.raised, in: Capsule())
                }
              }
              Text(record.title).font(.system(size: 19, weight: .bold)).foregroundStyle(Ink.text)
              if !record.text("description").isEmpty {
                Text(record.text("description")).font(Ink.meta).foregroundStyle(Ink.text2)
              }
              if prog.autoSynced && !prog.sourceLabel.isEmpty {
                Text("自动联动来源：\(prog.sourceLabel)")
                  .font(.system(size: 12, weight: .medium))
                  .foregroundStyle(prog.readyToClaim ? Ink.amber : Ink.text3)
              }
            }
          }

          Hairline()

          // Primary Completion Button
          HStack {
            VStack(alignment: .leading, spacing: 2) {
              Text(done ? "已达成 · \(record.text("completedAt", Day.today))" : (prog.readyToClaim ? "已达标 · 等待你亲手确认" : "尚未完成"))
                .font(.system(size: 15, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(prog.readyToClaim ? Ink.amber : Ink.text)
              Text(target > 1 || prog.autoSynced ? "当前数值 \(AchievementFormat.number(current)) / \(AchievementFormat.number(target)) \(unit)" : "真正完成时在此确认，并记录当时的时间与感想")
                .font(.system(size: 12))
                .monospacedDigit()
                .foregroundStyle(Ink.text3)
            }
            Spacer(minLength: 8)
            Button(done ? "撤销完成" : (prog.readyToClaim ? "点击达成" : "确认完成")) {
              var patch: [String: JSONValue] = ["completed": .bool(!done)]
              if !done {
                let day = completedDay.isEmpty ? Day.today : completedDay
                patch["completedAt"] = .string(day)
                completedDay = day
                completedDate = AchievementFormat.date(from: day)
                if target > 1 || prog.autoSynced {
                  patch["current"] = .number(max(current, target))
                  progressInput = AchievementFormat.plainNumber(max(current, target))
                }
              }
              Task { await studio.update(record, patch) }
            }
            .buttonStyle(PillStyle(prominent: !done, compact: true))
            .fixedSize(horizontal: true, vertical: false)
            .sensoryFeedback(.impact(weight: .medium), trigger: done)
          }
        }

        // Direct Numeric Progress Card (no +/- steppers)
        if target > 1 {
          Card(icon: "chart.bar.fill", title: "当前进度", meta: "\(Int((ratio * 100).rounded()))%") {
            VStack(alignment: .leading, spacing: 10) {
              Figure(
                value: AchievementFormat.number(current),
                unit: "/ \(AchievementFormat.number(target)) \(unit)",
                font: Ink.figureMid
              )
              HStack(spacing: 8) {
                TextField("输入当前数值", text: $progressInput)
                  .keyboardType(.decimalPad)
                  .font(.system(size: 15, weight: .medium, design: .monospaced))
                  .multilineTextAlignment(.trailing)
                  .focused($focusedField, equals: .progress)
                  .frame(maxWidth: .infinity, minHeight: 28)
                  .padding(.horizontal, 10)
                  .padding(.vertical, 6)
                  .studioInputBox(cornerRadius: 8, fill: Ink.bg, stroke: Ink.line) {
                    focusedField = .progress
                  }
                Button("更新") { applyDirectProgress() }
                  .buttonStyle(PillStyle(prominent: true, compact: true))
                  .fixedSize(horizontal: true, vertical: false)
                  .disabled(Double(progressInput.trimmingCharacters(in: .whitespacesAndNewlines)) == nil)
              }
            }
            Meter(value: ratio, height: 6)
          }
        }

        // Completion Time & Record Card
        Card(icon: "calendar.badge.checkmark", title: "完成时间与记录") {
          HStack {
            Text("完成日期").font(Ink.meta).foregroundStyle(Ink.text2)
            Spacer()
            DatePicker(
              "",
              selection: $completedDate,
              displayedComponents: .date
            )
            .labelsHidden()
            .onChange(of: completedDate) { _, newValue in
              completedDay = AchievementFormat.dayString(from: newValue)
            }
          }
          Hairline()
          TextField("记下真正完成那一刻的经过、时间细节或当时的感受…", text: $noteText, axis: .vertical)
            .lineLimit(3...7)
            .font(Ink.body)
            .focused($focusedField, equals: .note)
            .frame(maxWidth: .infinity, minHeight: 56, alignment: .topLeading)
            .background(Color.clear.contentShape(Rectangle()).onTapGesture { focusedField = .note })
          HStack {
            Button("删除此成就", role: .destructive) {
              Task {
                await studio.remove(record)
                dismiss()
              }
            }
            .font(Ink.meta)
            .foregroundStyle(Ink.danger)
            .padding(.vertical, 8)
            .contentShape(Rectangle())
            Spacer()
            Button("保存记录") {
              saveNote()
            }.buttonStyle(PillStyle(prominent: true, compact: true))
          }
        }

        // Mobile Vertical Progression Ladder
        Card(
          icon: "point.topleft.down.curvedto.point.bottomright.up",
          title: "进阶路线排序",
          meta: progressionChain.isEmpty ? "独立成就" : "共 \(progressionChain.count) 阶"
        ) {
          if progressionChain.isEmpty {
            Text("当前为独立成就。如果你有下一阶段目标（如存够 3 个月 → 6 个月 → 1 年），可以点下方按钮串联成进阶阶梯。")
              .font(Ink.meta).foregroundStyle(Ink.text3)
          } else {
            VStack(alignment: .leading, spacing: 0) {
              ForEach(Array(progressionChain.enumerated()), id: \.element.id) { idx, stepItem in
                let isCurrent = stepItem.id == record.id
                let stepDone = stepItem.flag("completed")
                Button {
                  if !isCurrent { onSelectOther(stepItem) }
                } label: {
                  HStack(alignment: .center, spacing: 12) {
                    Circle()
                      .fill(stepDone ? Ink.text : (isCurrent ? Ink.text2 : Ink.raised))
                      .frame(width: 10, height: 10)
                      .overlay(Circle().stroke(Ink.text2, lineWidth: isCurrent ? 2 : 0))
                      .frame(width: 12)
                    Text("\(idx + 1).")
                      .font(.system(size: 12, design: .monospaced))
                      .foregroundStyle(Ink.text3)
                      .lineLimit(1)
                      .fixedSize(horizontal: true, vertical: false)
                    Text(stepItem.title)
                      .font(.system(size: 14, weight: isCurrent ? .bold : .regular))
                      .foregroundStyle(isCurrent ? Ink.text : (stepDone ? Ink.text2 : Ink.text3))
                      .lineLimit(2)
                      .multilineTextAlignment(.leading)
                    Spacer(minLength: 6)
                    Text(stepDone ? (stepItem.text("completedAt").isEmpty ? "已完成" : stepItem.text("completedAt")) : "未完成")
                      .font(.system(size: 11, design: .monospaced))
                      .foregroundStyle(stepDone ? Ink.text2 : Ink.text3)
                      .lineLimit(1)
                      .fixedSize(horizontal: true, vertical: false)
                  }
                  .padding(.vertical, 8)
                  .frame(minHeight: 44)
                  .background(alignment: .leading) {
                    VStack(spacing: 0) {
                      Rectangle()
                        .fill(idx == 0 ? Color.clear : Ink.line)
                        .frame(width: 1.5)
                      Rectangle()
                        .fill(idx == progressionChain.count - 1 ? Color.clear : Ink.line)
                        .frame(width: 1.5)
                    }
                    .frame(width: 12)
                  }
                  .contentShape(Rectangle())
                }.buttonStyle(.plain)
              }
            }
          }
          Button {
            onAppendNext(record)
          } label: {
            Label("在此之后延伸下一阶成就", systemImage: "plus.circle")
              .font(.system(size: 13, weight: .medium))
              .foregroundStyle(Ink.text2)
          }.padding(.top, 4)
        }
      }
      .navigationTitle("成就详情")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .topBarLeading) {
          Button("编辑") { onEdit(record) }
        }
        ToolbarItem(placement: .topBarTrailing) {
          Button("完成") {
            saveNote()
            dismiss()
          }.fontWeight(.semibold)
        }
      }
      .onAppear { syncFields() }
      .onChange(of: record.id) { _, _ in syncFields() }
    }.studioSheet()
  }

  private func syncFields() {
    noteText = record.text("note")
    completedDay = record.text("completedAt")
    completedDate = AchievementFormat.date(from: completedDay.isEmpty ? Day.today : completedDay)
    progressInput = AchievementFormat.plainNumber(max(0, record.number("current")))
  }

  private func applyDirectProgress() {
    let trimmed = progressInput.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let parsed = Double(trimmed) else { return }
    let target = max(1, record.number("target"))
    let next = max(0, (parsed * 100).rounded() / 100)
    var patch: [String: JSONValue] = ["current": .number(next)]
    if next >= target && !record.flag("completed") {
      let day = completedDay.isEmpty ? Day.today : completedDay
      patch["completed"] = .bool(true)
      patch["completedAt"] = .string(day)
      completedDay = day
    }
    Task { await studio.update(record, patch) }
  }

  private func saveNote() {
    var patch: [String: JSONValue] = ["note": .string(noteText.trimmingCharacters(in: .whitespacesAndNewlines))]
    let trimmedDay = completedDay.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmedDay.isEmpty {
      patch["completedAt"] = .string(trimmedDay)
    } else if record.flag("completed") {
      patch["completedAt"] = .string(AchievementFormat.dayString(from: completedDate))
    }
    Task { await studio.update(record, patch) }
  }
}

// MARK: - Create / Edit Achievement Sheet

struct AchievementEditorConfig: Identifiable {
  let id = UUID()
  let record: Record?
  let defaultScope: String
  let defaultCategory: String
  let defaultPrevId: String?
}

struct AchievementEditorSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  let config: AchievementEditorConfig
  let categories: [String]
  let allRecords: [Record]
  let onEnsureCategory: (String) -> Void

  @State private var title = ""
  @State private var description = ""
  @State private var scope = "lifetime"
  @State private var year = currentAchievementYear
  @State private var category = ""
  @State private var icon = "check"
  @State private var hasTarget = false
  @State private var currentText = "0"
  @State private var targetText = "10"
  @State private var unit = "次"
  private var missingSource: Bool {
    (autoSource.hasPrefix("habit_") && sourceHabitId.isEmpty)
      || (autoSource.hasPrefix("focus_") && sourceFocusId.isEmpty)
  }

  @State private var prevId = ""
  @State private var note = ""
  @State private var autoSource = "manual"
  @State private var sourceHabitId = ""
  @State private var sourceFocusId = ""

  var body: some View {
    let habits = studio.all("habit")
    let focuses = studio.all("focus")
    NavigationStack {
      Form {
        Section("基本信息") {
          TextField("成就名称（如：第一次去国外旅行）", text: $title)
          TextField("具体标准（选填）", text: $description)
          Picker("成就类型", selection: $scope) {
            Text("人生成就").tag("lifetime")
            Text("年度成就").tag("annual")
          }
          if scope == "annual" {
            TextField("所属年份", text: $year).keyboardType(.numberPad)
          }
          if !categories.isEmpty {
            Picker("选择已有分类", selection: $category) {
              Text("无分类").tag("")
              ForEach(categories, id: \.self) { c in
                Text(c).tag(c)
              }
            }
          }
          TextField("或直接输入自定义分类（选填）", text: $category)
        }.listRowBackground(Ink.raised)

        Section("自动联动监测") {
          Picker("数据来源", selection: $autoSource) {
            Text("手动更新").tag("manual")
            Text("习惯连续打卡天数").tag("habit_streak")
            Text("习惯累计完成天数").tag("habit_days")
            Text("习惯累计数值").tag("habit_sum")
            Text("当下焦点累计小时").tag("focus_hours")
            Text("当下焦点验收达成").tag("focus_done")
          }
          if ["habit_streak", "habit_days", "habit_sum"].contains(autoSource) {
            Picker("绑定习惯", selection: $sourceHabitId) {
              Text("选择习惯").tag("")
              ForEach(habits) { h in Text(h.title).tag(h.id) }
            }
          }
          if ["focus_hours", "focus_done"].contains(autoSource) {
            Picker("绑定焦点", selection: $sourceFocusId) {
              Text("选择焦点").tag("")
              ForEach(focuses) { f in Text(f.title).tag(f.id) }
            }
          }
        }.listRowBackground(Ink.raised)

        Section("进度方式") {
          Toggle("需要累计数值进度", isOn: $hasTarget)
          if hasTarget {
            HStack {
              Text("当前进度")
              Spacer()
              TextField("0", text: $currentText)
                .keyboardType(.decimalPad)
                .multilineTextAlignment(.trailing)
            }
            HStack {
              Text("目标数值")
              Spacer()
              TextField("10", text: $targetText)
                .keyboardType(.decimalPad)
                .multilineTextAlignment(.trailing)
            }
            HStack {
              Text("单位")
              Spacer()
              TextField("公里 / 天 / 本", text: $unit)
                .multilineTextAlignment(.trailing)
            }
          }
        }.listRowBackground(Ink.raised)

        Section("图标") {
          LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 6), spacing: 10) {
            ForEach(AchievementIcons.all, id: \.key) { item in
              Button {
                icon = item.key
              } label: {
                VStack(spacing: 4) {
                  Image(systemName: item.symbol)
                    .font(.system(size: 16, weight: .semibold))
                    .frame(width: 36, height: 36)
                    .background(icon == item.key ? Ink.text : Ink.card, in: RoundedRectangle(cornerRadius: 8))
                    .foregroundStyle(icon == item.key ? Color.black : Ink.text2)
                  Text(item.label).font(.system(size: 10)).foregroundStyle(Ink.text3)
                }
              }.buttonStyle(.plain)
            }
          }.padding(.vertical, 4)
        }.listRowBackground(Ink.raised)

        Section("进阶排序（选填）") {
          Picker("排在哪个成就之后", selection: $prevId) {
            Text("不串联（独立成就）").tag("")
            ForEach(allRecords.filter { $0.id != config.record?.id }) { candidate in
              Text(candidate.title).tag(candidate.id)
            }
          }
        }.listRowBackground(Ink.raised)

        Section("备注") {
          TextField("补充说明…", text: $note, axis: .vertical).lineLimit(2...5)
        }.listRowBackground(Ink.raised)
      }
      .scrollContentBackground(.hidden)
      .background(Ink.card)
      .navigationTitle(config.record == nil ? "新建成就" : "编辑成就")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .topBarLeading) {
          Button("取消") { dismiss() }
        }
        ToolbarItem(placement: .topBarTrailing) {
          Button("保存") {
            save()
          }
          .fontWeight(.semibold)
          .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || missingSource)
        }
      }
      .onAppear {
        if let rec = config.record {
          title = rec.title
          description = rec.text("description")
          scope = rec.text("scope", "lifetime")
          year = achievementYear(rec)
          category = rec.text("category")
          icon = rec.text("icon", "check")
          let t = max(1, rec.number("target"))
          hasTarget = t > 1 || (rec.text("autoSource", "manual") != "manual" && rec.text("autoSource") != "focus_done")
          currentText = AchievementFormat.plainNumber(rec.number("current"))
          targetText = AchievementFormat.plainNumber(hasTarget ? t : 10)
          unit = rec.text("unit", "次")
          prevId = (rec.data["prevIds"]?.strings ?? []).first ?? ""
          note = rec.text("note")
          autoSource = rec.text("autoSource", "manual")
          sourceHabitId = rec.text("sourceHabitId")
          sourceFocusId = rec.text("sourceFocusId")
        } else {
          scope = config.defaultScope
          category = config.defaultCategory
          prevId = config.defaultPrevId ?? ""
        }
      }
    }.studioSheet()
  }

  private func save() {
    let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmedTitle.isEmpty, !missingSource else { return }
    let target = Double(targetText.replacingOccurrences(of: ",", with: "")) ?? 10
    let current = Double(currentText.replacingOccurrences(of: ",", with: "")) ?? 0
    guard target.isFinite, current.isFinite else { return }
    let targetVal = autoSource == "focus_done" || !hasTarget ? 1 : max(1, target)
    let currentVal = autoSource != "manual" ? config.record?.number("current") ?? 0
      : (hasTarget ? max(0, current) : (config.record?.flag("completed") == true ? 1 : 0))
    let predecessors = FocusRules.achievementPredecessors(
      existing: config.record?.data["prevIds"]?.strings ?? [], selected: prevId)

    let trimmedCategory = category.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmedCategory.isEmpty {
      onEnsureCategory(trimmedCategory)
    }

    var data: [String: JSONValue] = [
      "title": .string(trimmedTitle),
      "description": .string(description.trimmingCharacters(in: .whitespacesAndNewlines)),
      "scope": .string(scope),
      "category": .string(trimmedCategory),
      "icon": .string(icon),
      "prevIds": .array(predecessors.map { .string($0) }),
      "current": .number(currentVal),
      "target": .number(targetVal),
      "unit": .string(unit.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "次" : unit),
      "completed": .bool(config.record?.flag("completed") ?? false),
      "note": .string(note.trimmingCharacters(in: .whitespacesAndNewlines)),
    ]
    if scope == "annual" {
      data["year"] = .string(year.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? currentAchievementYear : year.trimmingCharacters(in: .whitespacesAndNewlines))
    }
    if let completedAt = config.record?.text("completedAt"), !completedAt.isEmpty {
      data["completedAt"] = .string(completedAt)
    }
    data["autoSource"] = .string(autoSource)
    if ["habit_streak", "habit_days", "habit_sum"].contains(autoSource), !sourceHabitId.isEmpty {
      data["sourceHabitId"] = .string(sourceHabitId)
    }
    if ["focus_hours", "focus_done"].contains(autoSource), !sourceFocusId.isEmpty {
      data["sourceFocusId"] = .string(sourceFocusId)
    }
    Task {
      await studio.save("achievement", data, id: config.record?.id, editBase: config.record)
      dismiss()
    }
  }
}

// MARK: - Manage Achievement Categories Sheet

struct AchievementCategoriesSheet: View {
  @Environment(\.dismiss) private var dismiss
  let categories: [String]
  let allRecords: [Record]
  let onAdd: (String) -> Void
  let onRename: (String, String) -> Void
  let onDelete: (String) -> Void

  @State private var newName = ""
  @State private var renamingTarget: String?
  @State private var renameText = ""

  var body: some View {
    NavigationStack {
      Form {
        Section("新增分类") {
          HStack(spacing: 10) {
            TextField("输入自定义分类名…", text: $newName)
            Button("添加") {
              let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
              guard !trimmed.isEmpty else { return }
              onAdd(trimmed)
              newName = ""
            }
            .buttonStyle(PillStyle(prominent: true, compact: true))
            .fixedSize(horizontal: true, vertical: false)
            .disabled(newName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          }
        }.listRowBackground(Ink.raised)

        Section("已有分类（可重命名或全部删除）") {
          if categories.isEmpty {
            Text("暂无自定义分类")
              .font(Ink.meta)
              .foregroundStyle(Ink.text3)
          } else {
            ForEach(categories, id: \.self) { cat in
              let count = allRecords.filter { $0.text("category") == cat }.count
              if renamingTarget == cat {
                HStack(spacing: 8) {
                  TextField("新名称", text: $renameText)
                  Button("保存") {
                    let trimmed = renameText.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !trimmed.isEmpty && trimmed != cat {
                      onRename(cat, trimmed)
                    }
                    renamingTarget = nil
                  }
                  .buttonStyle(PillStyle(prominent: true, compact: true))
                  .fixedSize(horizontal: true, vertical: false)
                  Button("取消") {
                    renamingTarget = nil
                  }
                  .font(Ink.meta)
                  .foregroundStyle(Ink.text3)
                }
              } else {
                HStack(spacing: 8) {
                  VStack(alignment: .leading, spacing: 2) {
                    Text(cat).font(.system(size: 15, weight: .medium)).foregroundStyle(Ink.text)
                      .lineLimit(2)
                    Text("\(count) 项成就").font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
                  }
                  Spacer(minLength: 4)
                  Button("重命名") {
                    renamingTarget = cat
                    renameText = cat
                  }
                  .font(Ink.meta)
                  .foregroundStyle(Ink.text2)
                  .lineLimit(1)
                  .fixedSize(horizontal: true, vertical: false)
                  .padding(.horizontal, 6)
                  .frame(minHeight: 36)
                  .contentShape(Rectangle())
                  .buttonStyle(.plain)

                  Button("删除", role: .destructive) {
                    onDelete(cat)
                  }
                  .font(Ink.meta)
                  .foregroundStyle(Ink.danger)
                  .lineLimit(1)
                  .fixedSize(horizontal: true, vertical: false)
                  .padding(.horizontal, 6)
                  .frame(minHeight: 36)
                  .contentShape(Rectangle())
                  .buttonStyle(.plain)
                }
              }
            }
          }
        }.listRowBackground(Ink.raised)
      }
      .scrollContentBackground(.hidden)
      .background(Ink.card)
      .scrollDismissesKeyboard(.interactively)
      .navigationTitle("分类管理")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          Button("完成") { dismiss() }.fontWeight(.semibold)
        }
      }
    }.studioSheet()
  }
}
