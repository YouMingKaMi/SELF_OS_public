import CouncilCore
import SwiftUI

struct DocumentsScreen: View {
  @Environment(Studio.self) private var studio
  let kind: String
  @State private var query = ""
  @State private var creating = false
  @State private var searchIndex = DocumentSearchIndex()
  @State private var searchResult: SearchResult?
  var title: String { ["thought": "个人思考", "monthly": "月报", "note": "资料笔记"][kind] ?? "文章" }

  private struct SearchRequest: Equatable {
    let kind: String
    let revision: Int
    let query: String
  }

  private struct SearchResult {
    let request: SearchRequest
    let documents: [Record]
  }

  var body: some View {
    let source = studio.feed("document")
    let records = source.records
    let request = SearchRequest(kind: kind, revision: source.revision, query: query)
    let searching = searchResult?.request != request
    let docs = searching ? [] : searchResult?.documents ?? []
    return List {
      ForEach(docs) { doc in
        NavigationLink {
          ReaderScreen(id: doc.id)
        } label: {
          VStack(alignment: .leading, spacing: 5) {
            Text(doc.title).font(.system(size: 17, weight: .semibold)).foregroundStyle(Ink.text).lineLimit(2)
            Text(Self.excerpt(doc.text("body"))).font(Ink.meta).foregroundStyle(Ink.text2).lineLimit(2)
              .lineSpacing(2)
            HStack(spacing: 6) {
              Text(kind == "monthly" ? doc.text("month") : doc.text("day"))
              if kind == "note", let domain = studio.record(doc.text("domainId"), in: "domain") {
                Text("· " + domain.title)
              }
            }.font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
          }.padding(.vertical, 4)
        }.cardRow()
      }
      if searching && !query.isEmpty {
        ProgressView("正在搜索文章…").cardRow()
      } else if !searching && docs.isEmpty {
        Section {
          VStack(alignment: .leading, spacing: 10) {
            Text(query.isEmpty ? "从一篇文字开始" : "没有找到相关文章").font(Ink.title)
            if query.isEmpty {
              Button("开始写作") { creating = true }.buttonStyle(.pillProminent)
            }
          }.padding(.vertical, 8).cardRow()
        }
      }
    }
    .studioList()
    .searchable(text: $query, prompt: "搜索标题或正文")
    .task(id: request) {
      let result = await searchIndex.search(
        kind: request.kind, at: request.revision, records: records, query: request.query)
      if !Task.isCancelled { searchResult = SearchResult(request: request, documents: result) }
    }
    .studioScreen(title)
    .toolbar {
      Button {
        creating = true
      } label: {
        Image(systemName: "square.and.pencil")
      }.accessibilityLabel("新建文章")
    }
    .sheet(isPresented: $creating) { DocumentEditor(kind: kind, record: nil) }
  }
  static func excerpt(_ body: String) -> String {
    body.replacingOccurrences(of: #"[#*`>\-]"#, with: "", options: .regularExpression)
      .replacingOccurrences(of: "\n", with: " ").trimmingCharacters(in: .whitespaces)
  }
}

enum EditorialScale: String, CaseIterable {
  case compact, comfort, large
  var label: String {
    switch self {
    case .compact: "小 · 精致"
    case .comfort: "舒 · 推荐"
    case .large: "大 · 畅读"
    }
  }
  var shortLabel: String {
    switch self {
    case .compact: "小"
    case .comfort: "舒"
    case .large: "大"
    }
  }
  var bodySize: CGFloat {
    switch self {
    case .compact: 16
    case .comfort: 17.5
    case .large: 19
    }
  }
  var lineSpacing: CGFloat {
    switch self {
    case .compact: 7
    case .comfort: 8.5
    case .large: 9.5
    }
  }
  var paragraphGap: CGFloat {
    switch self {
    case .compact: 15
    case .comfort: 18
    case .large: 20
    }
  }
}

struct ReaderScreen: View {
  @Environment(Studio.self) private var studio
  let id: String
  @AppStorage("studio-doc-read-scale") private var scaleRaw = EditorialScale.comfort.rawValue
  @State private var editing: Record?
  @State private var showOutline = false
  private var scale: EditorialScale { EditorialScale(rawValue: scaleRaw) ?? .comfort }

  var body: some View {
    let doc = studio.record(id, in: "document")
    let bodyText = doc?.text("body") ?? ""
    let charCount = bodyText.filter { !$0.isWhitespace }.count
    let readMinutes = max(1, Int(ceil(Double(charCount) / 400.0)))
    let isEditorial = doc.map { ["thought", "monthly"].contains($0.text("kind")) } ?? false
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        if let doc {
          VStack(alignment: .leading, spacing: 10) {
            Text(doc.title)
              .font(.system(size: isEditorial ? 26 : 28, weight: .bold))
              .foregroundStyle(Ink.text)
              .lineSpacing(4)
            HStack(spacing: 8) {
              Text(doc.text("kind") == "monthly" ? doc.text("month") : doc.text("day"))
              Text("· \(charCount) 字")
              if isEditorial {
                Text("· 约 \(readMinutes) 分钟阅读")
              }
              if doc.text("kind") == "note", !doc.text("source").isEmpty, doc.text("source") != "unknown" {
                Text(Words.of(doc.text("source"))).padding(.horizontal, 7).padding(.vertical, 2)
                  .overlay(Capsule().stroke(Ink.line))
              }
            }.font(.system(size: 13)).monospacedDigit().foregroundStyle(Ink.text3)
          }
          Hairline().padding(.vertical, 6)
          MarkdownView(source: bodyText, scale: isEditorial ? scale : .compact, editorial: isEditorial)
        }
      }.padding(.horizontal, 22).padding(.top, 14).padding(.bottom, 48).frame(maxWidth: .infinity, alignment: .leading)
    }
    .background(Ink.bg)
    .studioScreen("")
    .toolbar(.hidden, for: .tabBar)
    .toolbar {
      if let doc {
        if isEditorial {
          Menu {
            Section("阅读字号") {
              ForEach(EditorialScale.allCases, id: \.rawValue) { item in
                Button {
                  scaleRaw = item.rawValue
                } label: {
                  if item == scale {
                    Label(item.label, systemImage: "checkmark")
                  } else {
                    Text(item.label)
                  }
                }
              }
            }
          } label: {
            Image(systemName: "textformat.size")
          }.accessibilityLabel("调整阅读字号")
        }
        ShareLink(item: doc.text("body"), subject: Text(doc.title)) { Image(systemName: "square.and.arrow.up") }
        Button("编辑") { editing = doc }
      }
    }
    .sheet(item: $editing) { original in
      DocumentEditor(kind: original.text("kind"), record: original)
    }
  }
}

/// Native Markdown rendering from parsed blocks; no web view, untrusted HTML stays text.
struct MarkdownView: View {
  let source: String
  var scale: EditorialScale = .comfort
  var editorial = true
  private var bodyInk: Color { editorial ? Color.white.opacity(0.84) : Ink.text }

  var body: some View {
    VStack(alignment: .leading, spacing: editorial ? scale.paragraphGap : 14) {
      ForEach(Array(MarkdownBlocks.parse(source).enumerated()), id: \.offset) { _, block in
        switch block.kind {
        case .heading(let level):
          Text(inline(block.text))
            .font(.system(
              size: level == 1 ? scale.bodySize + 5 : level == 2 ? scale.bodySize + 2.5 : scale.bodySize + 0.5,
              weight: .bold
            ))
            .foregroundStyle(Ink.text)
            .padding(.top, level == 1 ? 14 : 10)
        case .bullet(let marker):
          HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(marker.count > 1 ? marker : "•").foregroundStyle(Ink.text3)
            Text(inline(block.text))
          }
          .font(.system(size: scale.bodySize))
          .tracking(editorial ? 0.35 : 0)
          .lineSpacing(scale.lineSpacing)
          .foregroundStyle(bodyInk)
        case .quote:
          Text(inline(block.text))
            .font(.system(size: scale.bodySize - 1))
            .foregroundStyle(Ink.text2)
            .tracking(editorial ? 0.25 : 0)
            .lineSpacing(scale.lineSpacing - 1)
            .padding(.vertical, 10)
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Ink.card, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(alignment: .leading) {
              Capsule().fill(Ink.text3).frame(width: 2.5).padding(.vertical, 6)
            }
        case .code:
          ScrollView(.horizontal, showsIndicators: false) {
            Text(block.text).font(.system(size: 13, design: .monospaced)).foregroundStyle(Ink.text).padding(14)
          }.background(Ink.card, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        case .divider:
          HStack {
            Spacer()
            Capsule().fill(Ink.line).frame(width: 64, height: 1)
            Spacer()
          }.padding(.vertical, 8)
        case .paragraph:
          Text(inline(block.text))
            .font(.system(size: scale.bodySize))
            .tracking(editorial ? 0.35 : 0)
            .lineSpacing(scale.lineSpacing)
            .foregroundStyle(bodyInk)
        }
      }
    }.textSelection(.enabled)
  }

  func inline(_ text: String) -> AttributedString {
    guard var attributed = try? AttributedString(
      markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)
    ) else {
      return AttributedString(text)
    }
    if editorial {
      for run in attributed.runs {
        if run.inlinePresentationIntent?.contains(.stronglyEmphasized) == true {
          attributed[run.range].foregroundColor = Color.white
        }
      }
    }
    return attributed
  }
}

struct DocumentEditor: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  let kind: String
  let record: Record?
  @AppStorage("studio-doc-read-scale") private var scaleRaw = EditorialScale.comfort.rawValue
  @State private var title = ""
  @State private var text = ""
  @State private var domainId = ""
  @State private var source = "unknown"
  @State private var day = Date()
  @State private var saving = false
  @State private var loaded = false
  @State private var previewing = false
  @State private var saveError: String?
  @FocusState private var titleFocused: Bool
  private var scale: EditorialScale { EditorialScale(rawValue: scaleRaw) ?? .comfort }
  private var isEditorial: Bool { ["thought", "monthly"].contains(kind) }

  var body: some View {
    NavigationStack {
      VStack(alignment: .leading, spacing: 12) {
        if previewing {
          ScrollView {
            VStack(alignment: .leading, spacing: 16) {
              Text(title.trimmingCharacters(in: .whitespaces).isEmpty ? "未命名文章" : title)
                .font(.system(size: 25, weight: .bold))
                .foregroundStyle(Ink.text)
              Hairline()
              MarkdownView(source: text, scale: scale, editorial: isEditorial)
            }
            .padding(.bottom, 32)
            .frame(maxWidth: .infinity, alignment: .leading)
          }
        } else {
          TextField("标题", text: $title).font(.system(size: 24, weight: .bold))
            .focused($titleFocused)
            .frame(maxWidth: .infinity, minHeight: 40, alignment: .leading)
            .background(Color.clear.contentShape(Rectangle()).onTapGesture { titleFocused = true })
          HStack(spacing: 10) {
            DatePicker("", selection: $day, displayedComponents: .date).labelsHidden()
            if kind == "note" {
              Picker("领域", selection: $domainId) {
                Text("不属于领域").tag("")
                ForEach(studio.all("domain")) { Text($0.title).tag($0.id) }
              }
              if !domainId.isEmpty {
                Picker("来源", selection: $source) {
                  ForEach(["unknown", "original", "ai", "assisted", "excerpt"], id: \.self) { Text(Words.of($0)).tag($0) }
                }
              }
            } else {
              Spacer()
              Text("\(text.filter { !$0.isWhitespace }.count) 字")
                .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
            }
          }.font(Ink.meta)
          if isEditorial {
            ScrollView(.horizontal, showsIndicators: false) {
              HStack(spacing: 8) {
                fmtChip("H2 标题") { appendSnippet("\n## ") }
                fmtChip("加粗") { appendSnippet("**重点句**") }
                fmtChip("引用") { appendSnippet("\n> ") }
                fmtChip("列表") { appendSnippet("\n- ") }
                fmtChip("分割线") { appendSnippet("\n\n---\n\n") }
              }
            }
          }
          Hairline()
          if let record {
            if let latest = studio.record(record.id, in: "document") {
              if latest.version != record.version || latest.data != record.data {
                DisclosureGroup("查看当前同步版本") {
                  VStack(alignment: .leading, spacing: 6) {
                    Text(latest.title).bold()
                    Text(latest.text("body")).textSelection(.enabled)
                  }.frame(maxWidth: .infinity, alignment: .leading)
                }.font(Ink.meta)
              }
            } else {
              Text("这条记录已被移除，可以复制草稿正文。").font(Ink.meta)
            }
          }
          TextEditor(text: $text)
            .font(.system(size: isEditorial ? scale.bodySize : 16))
            .lineSpacing(isEditorial ? 5 : 3)
            .scrollContentBackground(.hidden)
            .overlay(alignment: .topLeading) {
              if text.isEmpty {
                Text("从这里开始写，支持 Markdown…").foregroundStyle(Ink.text3).padding(.top, 8).padding(.leading, 5)
                  .allowsHitTesting(false)
              }
            }
        }
        if let saveError { Text(saveError).font(Ink.meta).foregroundStyle(Ink.text2) }
      }.padding(.horizontal, 20).padding(.top, 8).background(Ink.card)
        .environment(\.locale, Locale(identifier: "zh_CN"))
        .navigationTitle(record == nil ? "新文章" : "编辑").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
          if isEditorial {
            ToolbarItem(placement: .topBarTrailing) {
              Button(previewing ? "编辑" : "预览") { previewing.toggle() }
            }
          }
          ToolbarItem(placement: .confirmationAction) {
            Button("保存") { save() }.fontWeight(.semibold)
              .disabled(saving || title.trimmingCharacters(in: .whitespaces).isEmpty)
          }
        }
    }.studioSheet().presentationDetents([.large])
      .interactiveDismissDisabled(saving || (!text.isEmpty && record == nil))
      .onAppear {
        guard !loaded else { return }
        loaded = true
        guard let record else {
          if kind == "monthly" { title = Day.monthTitle(String(Day.today.prefix(7))) + " · 月报" }
          return
        }
        title = record.title
        text = record.text("body")
        domainId = record.text("domainId")
        source = record.text("source", "unknown")
        day = CalendarDays.date(record.text("day")) ?? Date()
      }
  }

  private func fmtChip(_ label: String, action: @escaping () -> Void) -> some View {
    Button(label, action: action)
      .font(.system(size: 12, weight: .medium))
      .foregroundStyle(Ink.text2)
      .padding(.horizontal, 10)
      .padding(.vertical, 5)
      .background(Ink.raised, in: Capsule())
      .buttonStyle(.plain)
  }

  private func appendSnippet(_ snippet: String) {
    text += snippet
  }

  func save() {
    var data: [String: JSONValue] = record?.data ?? [:]
    data["title"] = .string(title)
    data["body"] = .string(text)
    data["kind"] = .string(kind)
    data["day"] = .string(CalendarDays.string(day))
    if kind == "monthly" { data["month"] = .string(String(CalendarDays.string(day).prefix(7))) }
    data["domainId"] = kind == "note" && !domainId.isEmpty ? .string(domainId) : nil
    data["source"] = kind == "note" && !domainId.isEmpty ? .string(source) : nil
    guard !saving else { return }
    saving = true
    saveError = nil
    Task {
      defer { saving = false }
      if await studio.save("document", data, id: record?.id, editBase: record) != nil {
        dismiss()
      } else {
        saveError = studio.error
      }
    }
  }
}
