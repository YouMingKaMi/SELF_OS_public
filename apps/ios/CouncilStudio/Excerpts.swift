import CouncilCore
import SwiftUI
#if canImport(UIKit)
import UIKit
#endif

private struct ExcerptBookGroup: Identifiable, Hashable {
  let key: String
  let label: String
  let author: String
  let count: Int
  let latest: String
  var id: String { key }
}

private let untitledBookKey = "__untitled__"

private func excerptBookKey(_ record: Record) -> String {
  let s = record.text("source").trimmingCharacters(in: .whitespacesAndNewlines)
  return s.isEmpty ? untitledBookKey : s
}

private func excerptTags(_ record: Record) -> [String] {
  record.data["tags"]?.stringsValue ?? []
}

private func parseExcerptTags(_ raw: String) -> [String] {
  var seen = Set<String>()
  var result: [String] = []
  let separators = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: ",，、#"))
  for part in raw.components(separatedBy: separators) {
    let clean = part.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty, !seen.contains(clean) else { continue }
    seen.insert(clean)
    result.append(clean)
  }
  return result
}

private func formatExcerptCopy(_ record: Record) -> String {
  var lines = [record.text("text").trimmingCharacters(in: .whitespacesAndNewlines)]
  let source = record.text("source").trimmingCharacters(in: .whitespacesAndNewlines)
  let author = record.text("author").trimmingCharacters(in: .whitespacesAndNewlines)
  let location = record.text("location").trimmingCharacters(in: .whitespacesAndNewlines)
  let attribution = [
    source.isEmpty ? "" : "《\(source)》",
    author,
    location,
  ]
  .filter { !$0.isEmpty }
  .joined(separator: " · ")
  if !attribution.isEmpty {
    lines.append("—— \(attribution)")
  }
  let thought = record.text("thought").trimmingCharacters(in: .whitespacesAndNewlines)
  if !thought.isEmpty {
    lines.append("\n批注：\(thought)")
  }
  return lines.joined(separator: "\n")
}

struct ExcerptsScreen: View {
  @Environment(Studio.self) private var studio
  @State private var query = ""
  @State private var onlyStarred = false
  @State private var bookFilter = "all"
  @State private var strollId: String?
  @State private var creating = false
  @State private var editing: Record?
  @State private var copiedId: String?

  private var sortedRecords: [Record] {
    studio.all("excerpt").sorted { lhs, rhs in
      let ld = lhs.text("day", String(lhs.updatedAt.prefix(10)))
      let rd = rhs.text("day", String(rhs.updatedAt.prefix(10)))
      if ld != rd { return ld > rd }
      if lhs.updatedAt != rhs.updatedAt { return lhs.updatedAt > rhs.updatedAt }
      return lhs.id < rhs.id
    }
  }

  private var books: [ExcerptBookGroup] {
    var map: [String: ExcerptBookGroup] = [:]
    for item in sortedRecords {
      let key = excerptBookKey(item)
      let label = key == untitledBookKey ? "未署书名" : key
      let author = item.text("author").trimmingCharacters(in: .whitespacesAndNewlines)
      let stamp = item.text("day", String(item.updatedAt.prefix(10)))
      if let cur = map[key] {
        map[key] = ExcerptBookGroup(
          key: key,
          label: cur.label,
          author: cur.author.isEmpty ? author : cur.author,
          count: cur.count + 1,
          latest: max(cur.latest, stamp)
        )
      } else {
        map[key] = ExcerptBookGroup(
          key: key,
          label: label,
          author: author,
          count: 1,
          latest: stamp
        )
      }
    }
    return map.values.sorted { lhs, rhs in
      if lhs.key == untitledBookKey { return false }
      if rhs.key == untitledBookKey { return true }
      if lhs.latest != rhs.latest { return lhs.latest > rhs.latest }
      return lhs.count > rhs.count
    }
  }

  private var recentBooks: [ExcerptBookGroup] {
    Array(books.filter { $0.key != untitledBookKey }.prefix(6))
  }

  private var starredCount: Int {
    sortedRecords.filter { $0.flag("starred") }.count
  }

  private var filteredRecords: [Record] {
    let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
    return sortedRecords.filter { item in
      if onlyStarred && !item.flag("starred") { return false }
      if bookFilter != "all" && excerptBookKey(item) != bookFilter { return false }
      if q.isEmpty { return true }
      let tags = excerptTags(item)
      return item.text("text").localizedCaseInsensitiveContains(q)
        || item.text("source").localizedCaseInsensitiveContains(q)
        || item.text("author").localizedCaseInsensitiveContains(q)
        || item.text("location").localizedCaseInsensitiveContains(q)
        || item.text("thought").localizedCaseInsensitiveContains(q)
        || tags.contains(where: { $0.localizedCaseInsensitiveContains(q) })
    }
  }

  private var strollRecord: Record? {
    guard let id = strollId else { return nil }
    return sortedRecords.first { $0.id == id }
  }

  var body: some View {
    let items = filteredRecords
    List {
      // Filter bar: All / Starred + horizontal book pills
      Section {
        VStack(alignment: .leading, spacing: 10) {
          Picker("筛选", selection: $onlyStarred) {
            Text("全部 (\(sortedRecords.count))").tag(false)
            Text("★ 星标 (\(starredCount))").tag(true)
          }
          .pickerStyle(.segmented)

          if books.count > 1 {
            ScrollView(.horizontal, showsIndicators: false) {
              HStack(spacing: 8) {
                bookPill(key: "all", title: "全部书目")
                ForEach(books) { book in
                  bookPill(
                    key: book.key,
                    title: (book.key == untitledBookKey ? book.label : "《\(book.label)》") + " \(book.count)"
                  )
                }
              }
            }
          }
        }
        .cardRow()
      }

      // Random revisit highlight
      if let stroll = strollRecord {
        Section {
          VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 4) {
              Text("RANDOM REVISIT · 随机重温")
                .font(Ink.micro)
                .tracking(1.0)
                .foregroundStyle(Ink.text3)
                .lineLimit(1)
                .minimumScaleFactor(0.85)
              Spacer(minLength: 4)
              Button("换一句") { pickRandom() }
                .font(Ink.meta)
                .foregroundStyle(Ink.text)
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
                .padding(.horizontal, 6)
                .frame(minHeight: 34)
                .contentShape(Rectangle())
                .buttonStyle(.plain)
              Button("收起") { strollId = nil }
                .font(Ink.meta)
                .foregroundStyle(Ink.text3)
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
                .padding(.horizontal, 6)
                .frame(minHeight: 34)
                .contentShape(Rectangle())
                .buttonStyle(.plain)
            }
            Text(stroll.text("text"))
              .font(.system(size: 16.5))
              .lineSpacing(6.5)
              .foregroundStyle(Ink.text)
            let thought = stroll.text("thought").trimmingCharacters(in: .whitespacesAndNewlines)
            if !thought.isEmpty {
              Text(thought)
                .font(Ink.body)
                .lineSpacing(4)
                .foregroundStyle(Ink.text2)
                .padding(.leading, 10)
                .overlay(alignment: .leading) {
                  Rectangle().fill(Ink.line).frame(width: 2)
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 8) {
              Text(attributionLine(for: stroll))
                .font(Ink.meta)
                .foregroundStyle(Ink.text3)
                .lineLimit(3)
              Spacer(minLength: 6)
              Text(stroll.text("day", String(stroll.updatedAt.prefix(10))))
                .font(.system(size: 12, design: .monospaced))
                .foregroundStyle(Ink.text3)
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
            }
          }
          .padding(.leading, 10)
          .overlay(alignment: .leading) {
            Rectangle().fill(Ink.text).frame(width: 3)
          }
          .cardRow()
        }
      }

      // Excerpt cards
      if items.isEmpty {
        Section {
          VStack(alignment: .leading, spacing: 8) {
            Text(sortedRecords.isEmpty ? "还没有记下第一句书摘" : "没有找到符合条件的金句")
              .font(Ink.title)
              .foregroundStyle(Ink.text)
            Text(
              sortedRecords.isEmpty
                ? "看书遇到击中你的句子，点右上角「＋」随手存下来；书名、作者和批注都可以先留空。"
                : "试试切换书名、取消星标筛选或换个关键词。"
            )
            .font(Ink.body)
            .foregroundStyle(Ink.text3)
          }
          .padding(.vertical, 6)
          .cardRow()
        }
      } else {
        Section {
          ForEach(items) { item in
            excerptCard(item) { editing = item }
              .swipeActions(edge: .leading, allowsFullSwipe: true) {
                Button {
                  Task { await toggleStar(item) }
                } label: {
                  Label(
                    item.flag("starred") ? "取消星标" : "星标",
                    systemImage: item.flag("starred") ? "star.slash" : "star.fill"
                  )
                }
                .tint(Ink.amber)
              }
              .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                Button(role: .destructive) {
                  Task {
                    if strollId == item.id { strollId = nil }
                    await studio.remove(item)
                  }
                } label: {
                  Label("删除", systemImage: "trash")
                }
              }
              .contextMenu {
                Button {
                  copyExcerpt(item)
                } label: {
                  Label("复制金句与出处", systemImage: "doc.on.doc")
                }
                Button {
                  Task { await toggleStar(item) }
                } label: {
                  Label(
                    item.flag("starred") ? "取消星标" : "星标收藏",
                    systemImage: item.flag("starred") ? "star.slash" : "star"
                  )
                }
                Button {
                  editing = item
                } label: {
                  Label("编辑", systemImage: "pencil")
                }
              }
              .cardRow()
          }
        }
      }
    }
    .studioList()
    .studioScreen(Feature.excerpts.name)
    .searchable(text: $query, prompt: "搜索金句、书名、作者、批注…")
    .toolbar {
      ToolbarItemGroup(placement: .topBarTrailing) {
        if !sortedRecords.isEmpty {
          Button {
            pickRandom()
          } label: {
            Image(systemName: "shuffle")
          }
          .accessibilityLabel("随机重温")
        }
        Button {
          creating = true
        } label: {
          Image(systemName: "plus")
        }
        .accessibilityLabel("记一句书摘")
      }
    }
    .sheet(isPresented: $creating) {
      let prefill = recentBooks.first { $0.key == bookFilter }
      ExcerptEditorSheet(
        record: nil,
        recentBooks: recentBooks,
        initialSource: prefill?.label ?? "",
        initialAuthor: prefill?.author ?? ""
      )
    }
    .sheet(item: $editing) { item in
      ExcerptEditorSheet(
        record: item,
        recentBooks: recentBooks,
        initialSource: "",
        initialAuthor: ""
      )
    }
  }

  private func bookPill(key: String, title: String) -> some View {
    let active = bookFilter == key
    return Button {
      bookFilter = (active && key != "all") ? "all" : key
    } label: {
      Text(title)
        .font(Ink.meta)
        .lineLimit(1)
        .foregroundStyle(active ? Ink.bg : Ink.text2)
        .padding(.horizontal, 11)
        .frame(minHeight: 34)
        .background(
          Capsule().fill(active ? Ink.text : Ink.raised)
        )
        .overlay(
          Capsule().strokeBorder(active ? Ink.text : Ink.line, lineWidth: 1)
        )
        .contentShape(Capsule())
    }
    .buttonStyle(.plain)
  }

  private func excerptCard(_ item: Record, onEdit: @escaping () -> Void) -> some View {
    let starred = item.flag("starred")
    let thought = item.text("thought").trimmingCharacters(in: .whitespacesAndNewlines)
    let tags = excerptTags(item)
    return VStack(alignment: .leading, spacing: 8) {
      HStack(alignment: .center) {
        Text("“")
          .font(.system(size: 24, design: .serif))
          .foregroundStyle(Ink.text3)
          .frame(maxWidth: .infinity, minHeight: 28, alignment: .leading)
          .contentShape(Rectangle())
          .onTapGesture(perform: onEdit)
        HStack(spacing: 4) {
          Button {
            copyExcerpt(item)
          } label: {
            Text(copiedId == item.id ? "已复制" : "复制")
              .font(Ink.micro)
              .foregroundStyle(Ink.text3)
              .lineLimit(1)
              .fixedSize(horizontal: true, vertical: false)
              .padding(.horizontal, 8)
              .frame(minHeight: 34)
              .contentShape(Rectangle())
          }
          .buttonStyle(.plain)

          Button {
            Task { await toggleStar(item) }
          } label: {
            Image(systemName: starred ? "star.fill" : "star")
              .font(.system(size: 13))
              .foregroundStyle(starred ? Ink.text : Ink.text3)
              .frame(width: 36, height: 36)
              .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .accessibilityLabel(starred ? "取消星标" : "星标")
        }
      }

      VStack(alignment: .leading, spacing: 10) {
        Text(item.text("text"))
          .font(.system(size: 16.5))
          .lineSpacing(6.5)
          .foregroundStyle(Ink.text)

        if !thought.isEmpty {
          VStack(alignment: .leading, spacing: 3) {
            Text("批注")
              .font(Ink.micro)
              .foregroundStyle(Ink.text3)
            Text(thought)
              .font(Ink.body)
              .lineSpacing(4.5)
              .foregroundStyle(Ink.text2)
          }
          .padding(.leading, 10)
          .padding(.vertical, 4)
          .overlay(alignment: .leading) {
            Rectangle().fill(Ink.line).frame(width: 2)
          }
        }

        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Text(attributionLine(for: item))
            .font(Ink.meta)
            .foregroundStyle(Ink.text2)
            .lineLimit(3)
          Spacer(minLength: 6)
          Text(item.text("day", String(item.updatedAt.prefix(10))))
            .font(.system(size: 12, design: .monospaced))
            .foregroundStyle(Ink.text3)
            .lineLimit(1)
            .fixedSize(horizontal: true, vertical: false)
        }
        .padding(.top, 4)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .contentShape(Rectangle())
      .onTapGesture(perform: onEdit)

      if !tags.isEmpty {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 6) {
            ForEach(tags, id: \.self) { tag in
              Text("#\(tag)")
                .font(Ink.micro)
                .foregroundStyle(Ink.text3)
                .padding(.horizontal, 7)
                .padding(.vertical, 2)
                .overlay(Capsule().strokeBorder(Ink.line, lineWidth: 1))
            }
          }
        }
      }
    }
    .padding(.leading, starred ? 10 : 0)
    .overlay(alignment: .leading) {
      if starred {
        Rectangle().fill(Ink.text).frame(width: 3)
      }
    }
    .padding(.vertical, 4)
  }

  private func attributionLine(for item: Record) -> String {
    let source = item.text("source").trimmingCharacters(in: .whitespacesAndNewlines)
    let author = item.text("author").trimmingCharacters(in: .whitespacesAndNewlines)
    let location = item.text("location").trimmingCharacters(in: .whitespacesAndNewlines)
    let joined = [
      source.isEmpty ? "" : "《\(source)》",
      author,
      location,
    ]
    .filter { !$0.isEmpty }
    .joined(separator: " · ")
    return joined.isEmpty ? "—— 未署书名" : "—— \(joined)"
  }

  private func pickRandom() {
    guard !sortedRecords.isEmpty else { return }
    if sortedRecords.count == 1 {
      strollId = sortedRecords[0].id
      return
    }
    let pool = sortedRecords.filter { $0.id != strollId }
    strollId = pool.randomElement()?.id
  }

  private func toggleStar(_ item: Record) async {
    await studio.update(item, ["starred": .bool(!item.flag("starred"))])
  }

  private func copyExcerpt(_ item: Record) {
    #if canImport(UIKit)
    UIPasteboard.general.string = formatExcerptCopy(item)
    #endif
    copiedId = item.id
    Task {
      try? await Task.sleep(for: .seconds(1.5))
      if copiedId == item.id { copiedId = nil }
    }
  }
}

private struct ExcerptEditorSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss

  let record: Record?
  let recentBooks: [ExcerptBookGroup]
  let initialSource: String
  let initialAuthor: String

  @State private var text = ""
  @State private var source = ""
  @State private var author = ""
  @State private var location = ""
  @State private var thought = ""
  @State private var tagsRaw = ""
  @State private var day = Day.today
  @State private var starred = false
  @State private var saving = false
  @State private var confirmingDelete = false

  var body: some View {
    NavigationStack {
      Form {
        Section("金句原文") {
          TextEditor(text: $text)
            .font(.system(size: 16))
            .frame(minHeight: 110)
            .scrollContentBackground(.hidden)
        }
        .listRowBackground(Ink.raised)

        if !recentBooks.isEmpty {
          Section("最近在读（点选自动填入）") {
            ScrollView(.horizontal, showsIndicators: false) {
              HStack(spacing: 8) {
                ForEach(recentBooks) { book in
                  let active = source.trimmingCharacters(in: .whitespacesAndNewlines) == book.label
                  Button {
                    source = book.label
                    if !book.author.isEmpty { author = book.author }
                  } label: {
                    Text("《\(book.label)》")
                      .font(Ink.meta)
                      .foregroundStyle(active ? Ink.bg : Ink.text2)
                      .padding(.horizontal, 10)
                      .padding(.vertical, 5)
                      .background(Capsule().fill(active ? Ink.text : Ink.bg))
                      .overlay(Capsule().strokeBorder(Ink.line, lineWidth: 1))
                  }
                  .buttonStyle(.plain)
                }
              }
            }
          }
          .listRowBackground(Ink.raised)
        }

        Section("出处与标签（选填）") {
          TextField("书名 / 出处", text: $source)
          TextField("作者", text: $author)
          TextField("页码 / 章节", text: $location)
          TextField("标签（空格分隔）", text: $tagsRaw)
        }
        .listRowBackground(Ink.raised)

        Section("我的批注（选填）") {
          TextEditor(text: $thought)
            .font(Ink.body)
            .frame(minHeight: 72)
            .scrollContentBackground(.hidden)
        }
        .listRowBackground(Ink.raised)

        Section {
          Toggle("星标收藏", isOn: $starred)
          TextField("记录日期 (YYYY-MM-DD)", text: $day)
            .font(.system(size: 12, design: .monospaced))
        }
        .listRowBackground(Ink.raised)

        if let record {
          Section {
            Button(role: .destructive) {
              confirmingDelete = true
            } label: {
              HStack {
                Spacer()
                Text("删除这条书摘")
                Spacer()
              }
            }
          }
          .listRowBackground(Ink.raised)
          .confirmationDialog("确定删除这条书摘吗？", isPresented: $confirmingDelete, titleVisibility: .visible) {
            Button("删除", role: .destructive) {
              Task {
                await studio.remove(record)
                dismiss()
              }
            }
            Button("取消", role: .cancel) {}
          }
        }
      }
      .scrollContentBackground(.hidden)
      .background(Ink.bg)
      .scrollDismissesKeyboard(.interactively)
      .navigationTitle(record == nil ? "记一句书摘" : "编辑书摘")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("取消") { dismiss() }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button("保存") {
            Task { await save() }
          }
          .fontWeight(.semibold)
          .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || saving)
        }
      }
      .onAppear {
        if let record {
          text = record.text("text")
          source = record.text("source")
          author = record.text("author")
          location = record.text("location")
          thought = record.text("thought")
          tagsRaw = excerptTags(record).joined(separator: " ")
          day = record.text("day", String(record.updatedAt.prefix(10)))
          starred = record.flag("starred")
        } else {
          source = initialSource
          author = initialAuthor
          day = Day.today
        }
      }
    }
    .studioSheet()
  }

  private func save() async {
    let cleanText = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanText.isEmpty else { return }
    saving = true
    defer { saving = false }

    var data: [String: JSONValue] = [
      "text": .string(cleanText),
      "starred": .bool(starred),
    ]
    let cleanSource = source.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanAuthor = author.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanLocation = location.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanThought = thought.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanDay = day.trimmingCharacters(in: .whitespacesAndNewlines)
    let tags = parseExcerptTags(tagsRaw)

    if !cleanSource.isEmpty { data["source"] = .string(cleanSource) }
    else if record != nil { data["source"] = .null }

    if !cleanAuthor.isEmpty { data["author"] = .string(cleanAuthor) }
    else if record != nil { data["author"] = .null }

    if !cleanLocation.isEmpty { data["location"] = .string(cleanLocation) }
    else if record != nil { data["location"] = .null }

    if !cleanThought.isEmpty { data["thought"] = .string(cleanThought) }
    else if record != nil { data["thought"] = .null }

    if !tags.isEmpty { data["tags"] = .array(tags.map(JSONValue.string)) }
    else if record != nil { data["tags"] = .array([]) }

    if !cleanDay.isEmpty { data["day"] = .string(cleanDay) }
    else if record != nil { data["day"] = .null }

    if await studio.save("excerpt", data, id: record?.id, editBase: record) != nil {
      dismiss()
    }
  }
}
