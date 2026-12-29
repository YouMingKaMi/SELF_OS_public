import Charts
import CouncilCore
import SwiftUI

struct FinanceScreen: View {
  @Environment(\.businessDay) private var businessDay
  @Environment(Studio.self) private var studio
  @Environment(\.scenePhase) private var scenePhase
  @AppStorage("studio-wechat-pay-dismissed-incident") private var dismissedWeChatIncident = ""
  // STUDIO_FINANCE=<view>:<yyyy-MM>[:ended] opens a view and month directly; used for device screenshots.
  private static let start = ProcessInfo.processInfo.environment["STUDIO_FINANCE"]?.split(separator: ":").map(String.init) ?? []
  @State private var month = start.count > 1 ? start[1] : String(Day.today.prefix(7))
  @State private var showEnded = start.count > 2
  @State private var view = start.first ?? "ledger"
  @State private var basis = FinanceRules.Basis.actual
  @State private var category = ""
  @State private var reviewing = false
  @State private var hasPromptedForPurpose = false
  @State private var purposeOnly = false
  @State private var editing: Record?
  @State private var adding = false
  @State private var form: EntityForm?
  @State private var wechatStatusChecked = false
  @State private var showWeChatAlert = false
  var expenses: [Record] { studio.all("expense") }
  var categories: [Record] { studio.all("category") }
  var currentReviewCandidate: Record? {
    view != "ledger" || categories.isEmpty ? nil : expenses.filter { $0.text("categoryId").isEmpty }
      .max { $0.text("day") < $1.text("day") }
  }
  var wechatAlert: WeChatPayStatus? {
    guard let status = studio.wechatPayStatus, status.status == .paused || status.status == .error else { return nil }
    return status
  }
  var wechatIncidentKey: String? {
    guard let alert = wechatAlert else { return nil }
    if let id = alert.incidentId, !id.isEmpty { return id }
    return "\(alert.status.rawValue):\(alert.reasonCode?.rawValue ?? ""):\(alert.occurredAt ?? "")"
  }
  var hasPendingWeChatPopup: Bool {
    guard let key = wechatIncidentKey else { return false }
    return dismissedWeChatIncident != key
  }
  var wechatAlertTitle: String {
    wechatAlert?.status == .paused ? "微信自动记账已暂停" : "微信自动记账异常"
  }
  var wechatAlertMessage: String {
    guard let alert = wechatAlert else { return "" }
    var lines = [alert.reason ?? "微信自动记账已停止，新付款将不会自动写入账本。"]
    if let occurred = Self.formatAlertTime(alert.occurredAt) { lines.append("发生时间：\(occurred)") }
    if let lastOk = Self.formatAlertTime(alert.lastOkAt) { lines.append("最近正常同步：\(lastOk)") }
    lines.append("请在 Mac 端打开 SELF OS「花销 → 微信支付」检查并恢复。")
    return lines.joined(separator: "\n")
  }
  private static func formatAlertTime(_ iso: String?) -> String? {
    guard let iso, !iso.isEmpty else { return nil }
    let withFrac = ISO8601DateFormatter()
    withFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let plain = ISO8601DateFormatter()
    plain.formatOptions = [.withInternetDateTime]
    guard let date = withFrac.date(from: iso) ?? plain.date(from: iso) else { return nil }
    let out = DateFormatter()
    out.locale = Locale(identifier: "zh_CN")
    out.timeZone = TimeZone(identifier: "Asia/Shanghai")
    out.dateFormat = "M月d日 HH:mm"
    return out.string(from: date)
  }
  private func maybePresentWeChatAlert() -> Bool {
    guard hasPendingWeChatPopup, !adding, form == nil, editing == nil, !showWeChatAlert else { return false }
    showWeChatAlert = true
    return true
  }
  private func maybePromptForPurpose() {
    guard wechatStatusChecked, !hasPendingWeChatPopup, !showWeChatAlert,
      !hasPromptedForPurpose, view == "ledger", !adding, form == nil,
      editing == nil, let candidate = currentReviewCandidate else { return }
    hasPromptedForPurpose = true
    purposeOnly = true
    editing = candidate
  }
  @ViewBuilder
  private func wechatAlertBanner(_ alert: WeChatPayStatus) -> some View {
    Section {
      Button {
        showWeChatAlert = true
      } label: {
        HStack(alignment: .top, spacing: 10) {
          Image(systemName: "exclamationmark.circle.fill")
            .foregroundStyle(Ink.danger)
            .font(.system(size: 16))
            .padding(.top, 1)
          VStack(alignment: .leading, spacing: 3) {
            Text(wechatAlertTitle)
              .font(.subheadline.weight(.semibold))
              .foregroundStyle(Ink.text)
            Text(alert.reason ?? "微信自动记账已停止，请在 Mac 端检查。")
              .font(.caption)
              .foregroundStyle(Ink.text2)
              .fixedSize(horizontal: false, vertical: true)
          }
          Spacer(minLength: 4)
          Image(systemName: "chevron.right")
            .font(.caption2.weight(.semibold))
            .foregroundStyle(Ink.text3)
            .padding(.top, 4)
        }
        .padding(.vertical, 2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
    }
  }
  var filtered: [Record] {
    category.isEmpty ? expenses : expenses.filter { $0.text("categoryId") == category }
  }
  func name(_ id: String) -> String { categories.first { $0.id == id }?.title ?? "未分类" }

  var body: some View {
    let asOf = businessDay
    let report = FinanceReport(expenses: expenses, filtered: filtered, month: month, basis: basis, asOf: asOf)
    let budget = studio.all("budget").first { $0.text("month") == month }
    let budgetMinor = budget.flatMap { FinanceRules.minor($0.text("amountMinor")) }
    let reviewCandidateID = currentReviewCandidate?.id
    List {
      if let alert = wechatAlert {
        wechatAlertBanner(alert)
      }
      Section {
        MonthBar(month: $month).listRowBackground(Color.clear)
          .listRowInsets(EdgeInsets(top: 0, leading: 6, bottom: 0, trailing: 6))
      }
      Section {
        let discretionary = FinanceRules.total(
          filtered.filter { $0.data["necessary"]?.boolValue == false },
          month: month, basis: basis, asOf: asOf)
        summary(report, budget: budgetMinor, discretionary: discretionary).cardRow()
      }
      Section {
        Picker("视图", selection: $view) {
          Text("账本").tag("ledger")
          Text("分布").tag("spread")
          Text("长期").tag("long")
          Text("固定").tag("fixed")
        }.pickerStyle(.segmented).listRowBackground(Color.clear).listRowInsets(EdgeInsets())
      }
      switch view {
      case "spread": spread(report)
      case "long": longTerm
      case "fixed": fixed
      default: ledger
      }
    }
    .studioList()
    .toolbar(.hidden, for: .tabBar)
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) {
        Menu {
          Button("月度预算", systemImage: "gauge.with.dots.needle.33percent") {
            form = EntityForm(
              type: "budget", record: budget, defaults: ["month": .string(month)], fields: ["amountMinor"])
          }
          Button("新分类", systemImage: "folder.badge.plus") { form = EntityForm(type: "category") }
          if studio.isBetaMode {
            Menu("管理分类") {
              ForEach(categories) { item in
                Button(item.title) { form = EntityForm(type: "category", record: item) }
              }
              if categories.isEmpty {
                Button("创建餐饮与正餐") {
                  let parent = UUID().uuidString.lowercased()
                  let child = UUID().uuidString.lowercased()
                  Task {
                    if await studio.saveTogether([
                      BatchPut(type: "category", id: parent, data: ["name": .string("餐饮"), "necessary": .bool(true)], version: 0),
                      BatchPut(type: "category", id: child, data: ["name": .string("正餐"), "parentId": .string(parent), "necessary": .bool(true)], version: 0)
                    ]), let row = studio.record(parent, in: "category") {
                      await studio.update(row, ["defaultChildId": .string(child)])
                    }
                  }
                }
              }
            }
          }
          Button("新固定支出", systemImage: "repeat") { form = EntityForm(type: "recurringExpense", defaults: ["active": .bool(true)]) }
        } label: {
          Image(systemName: "ellipsis")
        }.accessibilityLabel("更多")
      }
      ToolbarItem(placement: .topBarTrailing) {
        Button {
          adding = true
        } label: {
          Image(systemName: "plus")
        }.accessibilityLabel("记一笔")
      }
    }
    .studioScreen("花销")
    .onChange(of: businessDay) { previous, current in
      month = BusinessDate.following(month, from: previous, to: current)
    }
    .task {
      await studio.refreshWeChatPayStatus()
      wechatStatusChecked = true
      if !maybePresentWeChatAlert() { maybePromptForPurpose() }
    }
    .onChange(of: scenePhase) { _, phase in
      guard phase == .active else { return }
      Task {
        await studio.refreshWeChatPayStatus()
        if wechatAlert == nil && showWeChatAlert { showWeChatAlert = false }
        if !maybePresentWeChatAlert() { maybePromptForPurpose() }
      }
    }
    .onChange(of: wechatIncidentKey) { _, key in
      if key == nil {
        if showWeChatAlert { showWeChatAlert = false }
        maybePromptForPurpose()
      } else {
        _ = maybePresentWeChatAlert()
      }
    }
    .onChange(of: reviewCandidateID, initial: true) { _, _ in
      maybePromptForPurpose()
    }
    .sheet(item: $editing, onDismiss: {
      purposeOnly = false
      _ = maybePresentWeChatAlert()
    }) {
      ExpenseSheet(record: $0, purposeOnly: purposeOnly)
    }
    .sheet(isPresented: $adding, onDismiss: {
      _ = maybePresentWeChatAlert()
    }) { ExpenseSheet(record: nil) }
    .sheet(item: $form, onDismiss: {
      _ = maybePresentWeChatAlert()
    }) { EntityFormSheet(form: $0) }
    .alert(wechatAlertTitle, isPresented: $showWeChatAlert) {
      Button("我知道了", role: .cancel) {
        if let key = wechatIncidentKey { dismissedWeChatIncident = key }
        maybePromptForPurpose()
      }
    } message: {
      Text(wechatAlertMessage)
    }
  }

  // MARK: Summary

  func summary(_ report: FinanceReport, budget: Decimal?, discretionary: Decimal) -> some View {
    let spent = report.actualTotal
    let days = Double(report.summary.days.count)
    let monthDays = Double(HabitRules.days(in: month).count)
    let pace = monthDays > 0 ? days / monthDays : 0
    let isCurrent = month == String(businessDay.prefix(7))
    let shown = report.summary.total
    let projected = isCurrent && days > 0 ? shown / Decimal(days) * Decimal(monthDays) : shown
    let caption = basis == .actual
      ? (isCurrent ? "按目前节奏，月底约 " + Money.format(projected) : "实际净付款")
      : "月度使用成本"
    return VStack(alignment: .leading, spacing: 14) {
      VStack(alignment: .leading, spacing: 4) {
        HStack(alignment: .center, spacing: 8) {
          Figure(value: Money.format(shown))
          Spacer(minLength: 6)
          Menu {
            Picker("口径", selection: $basis) {
              Text("实际净付款").tag(FinanceRules.Basis.actual)
              Text("使用成本 · 期限均摊").tag(FinanceRules.Basis.term)
              Text("使用成本 · 当下均摊").tag(FinanceRules.Basis.current)
            }
          } label: {
            HStack(spacing: 3) {
              Text(basis == .actual ? "实付" : basis == .term ? "期限" : "当下")
              Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold))
            }.font(.system(size: 12, weight: .semibold)).foregroundStyle(Ink.text2)
              .lineLimit(1).fixedSize(horizontal: true, vertical: false)
              .padding(.horizontal, 10).frame(height: 32).background(Ink.raised, in: Capsule())
              .padding(.vertical, 4).contentShape(Rectangle())
          }.layoutPriority(1)
        }
        Text(caption).font(Ink.meta).monospacedDigit().foregroundStyle(Ink.text3)
          .lineLimit(1).minimumScaleFactor(0.85)
      }
      if let budget, budget > 0 {
        VStack(alignment: .leading, spacing: 8) {
          Meter(
            value: NSDecimalNumber(decimal: spent / budget).doubleValue, marker: isCurrent ? pace : nil,
            tint: spent > budget ? Ink.danger : Ink.text, height: 6)
          HStack {
            Text("预算 " + Money.format(budget))
            Spacer()
            Text(spent > budget ? "已超 " + Money.format(spent - budget) : "剩 " + Money.format(budget - spent))
          }.font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
        }
      }
      StatRow(items: [
        ("必要", Money.format(report.necessary)),
        ("非必要", Money.format(discretionary)),
        ("日均", report.summary.calendarAverage.map(Money.format) ?? "—"),
      ])
    }.padding(.vertical, 6)
  }

  // MARK: Ledger

  @ViewBuilder var ledger: some View {
    let pending = expenses.filter { $0.text("day").hasPrefix(month) && $0.text("categoryId").isEmpty }
    let rows = reviewing ? pending : filtered.filter { $0.text("day").hasPrefix(month) }
    let days = Array(Set(rows.map { $0.text("day") })).sorted(by: >)
    if !pending.isEmpty || reviewing {
      Section {
        Button {
          category = ""
          reviewing.toggle()
        } label: {
          HStack {
            Label(reviewing ? "返回账本" : "待分类",
                  systemImage: reviewing ? "arrow.uturn.backward" : "tray")
            Spacer()
            if !reviewing {
              Text("\(pending.count) 笔").foregroundStyle(Ink.text3).monospacedDigit()
              Image(systemName: "chevron.right").font(Ink.micro).foregroundStyle(Ink.text3)
            }
          }.font(Ink.meta).foregroundStyle(Ink.text2)
            .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
        }.buttonStyle(.plain).cardRow()
      }
    }
    if !category.isEmpty {
      Section {
        Button {
          category = ""
        } label: {
          Label("只看 " + name(category) + " · 点此取消", systemImage: "line.3.horizontal.decrease.circle")
            .font(Ink.meta).foregroundStyle(Ink.text2)
            .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
        }.buttonStyle(.plain).cardRow()
      }
    }
    ForEach(days, id: \.self) { day in
      let list = rows.filter { $0.text("day") == day }.sorted { $0.updatedAt > $1.updatedAt }
      Section {
        ForEach(list) { row in
          Button {
            editing = row
          } label: {
            HStack(alignment: .top, spacing: 8) {
              VStack(alignment: .leading, spacing: 3) {
                Text(row.title).font(Ink.row).foregroundStyle(Ink.text).lineLimit(1)
                Text(
                  [
                    row.text("categoryId").isEmpty ? "待分类" : name(row.text("categoryId")),
                    row.text("subcategoryId").isEmpty ? nil : name(row.text("subcategoryId")),
                    row.text("mode") == "immediate" ? nil : Words.of(row.text("mode")),
                    row.data["necessary"]?.boolValue == false ? "非必要" : nil,
                  ].compactMap { $0 }.joined(separator: " · ")
                ).font(.system(size: 12)).foregroundStyle(Ink.text3).lineLimit(2)
              }.frame(maxWidth: .infinity, alignment: .leading).multilineTextAlignment(.leading)
              Text(Money.format(FinanceRules.net(row))).font(.system(size: 16, weight: .semibold, design: .rounded))
                .monospacedDigit().foregroundStyle(FinanceRules.net(row) < 0 ? Ink.live : Ink.text)
                .lineLimit(1).minimumScaleFactor(0.8).layoutPriority(1)
            }.contentShape(Rectangle())
          }.buttonStyle(.plain).cardRow()
            .swipeActions {
              Button("删除", systemImage: "trash", role: .destructive) { Task { await studio.remove(row) } }
            }
        }
      } header: {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Text(String(Int(day.suffix(2)) ?? 0)).font(.system(size: 22, weight: .semibold, design: .rounded))
            .monospacedDigit().foregroundStyle(Ink.text)
          Text("周" + Day.weekday(day)).font(Ink.meta).foregroundStyle(Ink.text3)
          Spacer()
          Text(Money.format(list.reduce(Decimal()) { $0 + FinanceRules.net($1) })).font(Ink.meta)
            .monospacedDigit().foregroundStyle(Ink.text2)
        }.textCase(nil).padding(.leading, -4)
      }
    }
    if days.isEmpty {
      Section {
        Text(reviewing ? "本月账单已分类" : "这个月还没有记录")
          .font(Ink.meta).foregroundStyle(Ink.text3).cardRow()
      }
    }
  }

  // MARK: Spread

  @ViewBuilder func spread(_ report: FinanceReport) -> some View {
    let top = report.categories.first?.minor ?? 1
    Section {
      ForEach(report.categories) { group in
        Button {
          reviewing = group.id.isEmpty
          category = category == group.id ? "" : group.id
          view = "ledger"
        } label: {
          VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 8) {
              Text(group.id.isEmpty ? "待分类" : name(group.id)).font(Ink.row).foregroundStyle(Ink.text).lineLimit(1)
              Spacer(minLength: 8)
              Text(Money.format(group.minor)).font(.system(size: 15, weight: .semibold, design: .rounded))
                .monospacedDigit().foregroundStyle(Ink.text)
                .lineLimit(1).minimumScaleFactor(0.8).layoutPriority(1)
            }
            Meter(value: top > 0 ? NSDecimalNumber(decimal: group.minor / top).doubleValue : 0, height: 4)
          }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
        }.buttonStyle(.plain).cardRow()
      }
      if report.categories.isEmpty { Text("记账后显示用途分布").font(Ink.meta).foregroundStyle(Ink.text3).cardRow() }
    } header: {
      Text("用途 · 点一项看明细").font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.text2).textCase(nil)
    }
    Section {
      let monthDayCount = max(1, HabitRules.days(in: month).count)
      let xTicks = [1, 8, 15, 22, 29].filter { $0 <= monthDayCount }
      Chart {
        ForEach(report.summary.days) { day in
          BarMark(
            x: .value("日", Int(day.day.suffix(2)) ?? 0),
            y: .value("元", NSDecimalNumber(decimal: day.minor / 100).doubleValue), width: 6
          ).foregroundStyle(day.day == businessDay ? Ink.amber : Ink.text).clipShape(Capsule())
        }
      }
      .chartXScale(domain: 1...monthDayCount)
      .chartXAxis {
        AxisMarks(values: xTicks) { AxisValueLabel().foregroundStyle(Ink.text3) }
      }.chartYAxis {
        AxisMarks(position: .trailing) {
          AxisGridLine().foregroundStyle(Ink.line)
          AxisValueLabel().foregroundStyle(Ink.text3)
        }
      }.frame(height: 160).cardRow()
      StatRow(items: [
        ("有记录日均", report.summary.recordedAverage.map(Money.format) ?? "—"),
        ("记录天数", "\(report.summary.recordedDays)"),
        ("上月", Money.format(report.previous.total)),
      ]).cardRow()
    } header: {
      Text("每日").font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.text2).textCase(nil)
    }
  }

  // MARK: Long-term

  @ViewBuilder var longTerm: some View {
    let asOf = businessDay
    let view = FinanceRules.longTerm(expenses, month: month, asOf: asOf)
    let current = month >= String(asOf.prefix(7))
    let inUse = view.shown.filter { !FinanceRules.isHistory($0, asOf: asOf) }
    Section {
      StatRow(items: [
        ("期限日均", Money.format(FinanceRules.dailyTotal(inUse, basis: .term, asOf: asOf))),
        ("当下日均", Money.format(FinanceRules.dailyTotal(inUse, basis: .current, asOf: asOf))),
        (current ? "使用中" : "当月在用", "\(view.shown.count) 件"),
      ]).cardRow()
    } footer: {
      if !current {
        Text("当月在用的长期物品；仍在用的按截至今天计算，已结束的保留结束时的数据。")
          .font(.system(size: 12)).foregroundStyle(Ink.text3)
      }
    }
    Section {
      ForEach(view.shown) { longRow($0) }
      if view.shown.isEmpty {
        Text(current ? "没有使用中的长期物品" : "这个月没有在用的长期物品").font(Ink.meta).foregroundStyle(Ink.text3).cardRow()
      }
    } header: {
      Text(current ? "使用中" : "当月在用").font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.text2).textCase(nil)
    }
    if !view.hidden.isEmpty {
      Section {
        Button {
          withAnimation(.snappy) { showEnded.toggle() }
        } label: {
          HStack {
            Text("已结束 · \(view.hidden.count)").font(.system(size: 14, weight: .medium)).monospacedDigit().foregroundStyle(Ink.text2)
            Spacer()
            Image(systemName: "chevron.down").font(.system(size: 12, weight: .semibold)).foregroundStyle(Ink.text3)
              .rotationEffect(.degrees(showEnded ? 180 : 0))
          }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
        }.buttonStyle(.plain).cardRow()
        if showEnded { ForEach(view.hidden) { longRow($0) } }
      }
    }
  }
  func longRow(_ row: Record) -> some View {
    let asOf = businessDay
    let start = row.text("startDay")
    let end = FinanceRules.effectiveEnd(row, asOf: asOf)
    let ended = FinanceRules.isHistory(row, asOf: asOf)
    let planned = FinanceRules.inclusiveDays(start, row.text("endDay"))
    let used = FinanceRules.inclusiveDays(start, min(asOf, end))
    let format: (FinanceRules.Basis) -> String = { basis in
      FinanceRules.daily(row, basis: basis, asOf: asOf).map { Money.format(FinanceRules.rounded($0)) } ?? "—"
    }
    return Button {
      editing = row
    } label: {
      VStack(alignment: .leading, spacing: 8) {
        HStack(alignment: .center, spacing: 6) {
          Text(row.title).font(Ink.row).foregroundStyle(ended ? Ink.text2 : Ink.text).lineLimit(1)
          if ended {
            Text("已结束").font(.system(size: 11, weight: .medium)).foregroundStyle(Ink.text3)
              .lineLimit(1).fixedSize(horizontal: true, vertical: false)
              .padding(.horizontal, 6).padding(.vertical, 2).background(Ink.raised, in: Capsule())
          }
          Spacer(minLength: 8)
          Text(Money.format(FinanceRules.net(row))).font(.system(size: 15, weight: .semibold, design: .rounded))
            .monospacedDigit().foregroundStyle(ended ? Ink.text2 : Ink.text)
            .lineLimit(1).minimumScaleFactor(0.8).layoutPriority(1)
        }
        Meter(value: planned > 0 ? min(1, Double(used) / Double(planned)) : 0, height: 3)
        HStack {
          Text(ended ? "\(start.suffix(5)) — \(end.suffix(5)) · 用了\u{00A0}\(used)\u{00A0}天" : "\(Words.of(row.text("mode"))) · 已用\u{00A0}\(used)\u{00A0}/\u{00A0}\(planned)\u{00A0}天")
          Spacer()
        }.font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
        HStack(spacing: 12) {
          (Text("期限 ").foregroundStyle(Ink.text3) + Text(format(.term)).foregroundStyle(Ink.text2))
            .lineLimit(1).minimumScaleFactor(0.8)
          (Text("当下 ").foregroundStyle(Ink.text3) + Text(format(.current)).foregroundStyle(Ink.text))
            .lineLimit(1).minimumScaleFactor(0.8)
          Spacer(minLength: 4)
          Text("日均").foregroundStyle(Ink.text3).lineLimit(1).fixedSize(horizontal: true, vertical: false)
        }.font(.system(size: 12, weight: .medium)).monospacedDigit()
      }.frame(maxWidth: .infinity, alignment: .leading).multilineTextAlignment(.leading).contentShape(Rectangle())
    }.buttonStyle(.plain).cardRow()
  }

  // MARK: Fixed

  @ViewBuilder var fixed: some View {
    let rows = studio.all("recurringExpense")
    Section {
      ForEach(rows) { row in
        Button {
          form = EntityForm(type: "recurringExpense", record: row)
        } label: {
          HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 3) {
              Text(row.title).font(Ink.row).foregroundStyle(row.flag("active") ? Ink.text : Ink.text3).lineLimit(1)
              Text(row.flag("active") ? name(row.text("categoryId")) : "已停用").font(.system(size: 12))
                .foregroundStyle(Ink.text3)
            }.frame(maxWidth: .infinity, alignment: .leading)
            Text(Money.format(row.text("amountMinor")) + " / 月").font(.system(size: 15, weight: .semibold, design: .rounded))
              .monospacedDigit().foregroundStyle(row.flag("active") ? Ink.text : Ink.text3)
              .lineLimit(1).minimumScaleFactor(0.8).layoutPriority(1)
          }.contentShape(Rectangle())
        }.buttonStyle(.plain).cardRow()
      }
      if rows.isEmpty { Text("订阅、房租这类每月固定的支出").font(Ink.meta).foregroundStyle(Ink.text3).cardRow() }
    } footer: {
      Text("只作参考，不会自动记账；实际付款当天另记一笔。").font(.system(size: 12)).foregroundStyle(Ink.text3)
    }
  }
}

/// Spend capture: the amount is the hero, categories are one tap, defaults follow the category.
struct ExpenseSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  let record: Record?
  var purposeOnly = false
  @State private var amount = ""
  @State private var title = ""
  @State private var categoryChoice: String?
  @State private var childChoice: String?
  @State private var necessaryChoice: Bool?
  @State private var day = Date()
  @State private var mode = "immediate"
  @State private var start = Date()
  @State private var end = Date().addingTimeInterval(86400 * 365)
  @State private var ended: Date?
  @State private var recovery = ""
  @State private var note = ""
  @State private var confirmDelete = false
  @State private var rememberMerchant = false
  private enum ExpenseField { case amount, title, note }
  @FocusState private var focusedField: ExpenseField?
  var parents: [Record] { studio.all("category").filter { $0.text("parentId").isEmpty } }
  private var defaultParent: Record? {
    parents.first(where: isDining) ?? parents.first(where: { $0.flag("necessary") }) ?? parents.first
  }
  private var category: String { categoryChoice ?? record?.text("categoryId") ?? defaultParent?.id ?? "" }
  private var child: String { childChoice ?? record?.text("subcategoryId") ?? defaultParent.map(defaultChild) ?? "" }
  private var necessary: Bool? {
    if record != nil { return necessaryChoice }
    return necessaryChoice ?? defaultParent?.flag("necessary") ?? true
  }
  var children: [Record] {
    guard let parent = parents.first(where: { $0.id == category }) else { return [] }
    return captureChildren(of: parent, keeping: child)
  }
  private func isDining(_ row: Record) -> Bool {
    row.title == "餐饮" || row.title == "饮食"
  }
  private func captureChildren(of parent: Record, keeping selected: String = "") -> [Record] {
    studio.all("category").filter { row in
      row.text("parentId") == parent.id &&
        (row.id == selected || parent.flag("showMealTypes") || !isDining(parent) || !["早餐", "午餐", "晚餐"].contains(row.title))
    }
  }
  private func defaultChild(of parent: Record) -> String {
    let choices = captureChildren(of: parent)
    if let selected = choices.first(where: { $0.id == parent.text("defaultChildId") }) { return selected.id }
    if isDining(parent), let meal = choices.first(where: { $0.title == "正餐" }) { return meal.id }
    return ""
  }
  private var savedMerchant: String {
    guard let record else { return "" }
    let source = record.text("wechatMerchant")
    return source.isEmpty ? record.data["wechatMerchantRule"]?.stringsValue?.first ?? "" : source
  }
  private var ledgerTitle: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var renamed: Bool { ledgerTitle != record?.title }
  private var canSave: Bool {
    guard !ledgerTitle.isEmpty, ledgerTitle.utf16.count <= 500 else { return false }
    return purposeOnly ? (!category.isEmpty || renamed) : Money.minor(amount) != nil
  }
  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 18) {
          if purposeOnly, let record {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
              VStack(alignment: .leading, spacing: 4) {
                Text(savedMerchant.isEmpty ? record.title : savedMerchant).font(Ink.row).lineLimit(2)
                Text(record.text("day")).font(Ink.meta).monospacedDigit().foregroundStyle(Ink.text3)
              }.frame(maxWidth: .infinity, alignment: .leading)
              Text(Money.format(record.text("amountMinor"))).font(Ink.title).monospacedDigit()
                .lineLimit(1).minimumScaleFactor(0.8).layoutPriority(1)
            }
          } else {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
              Text("¥").font(.system(size: 30, weight: .semibold, design: .rounded)).foregroundStyle(Ink.text3)
              TextField("0", text: $amount).font(.system(size: 52, weight: .semibold, design: .rounded))
                .keyboardType(.decimalPad).focused($focusedField, equals: .amount).monospacedDigit()
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(Color.clear.contentShape(Rectangle()).onTapGesture { focusedField = .amount })
          }
          VStack(alignment: .leading, spacing: 6) {
            if purposeOnly || !savedMerchant.isEmpty {
              Text("账单名称").font(Ink.micro).foregroundStyle(Ink.text3)
            }
            TextField(purposeOnly || !savedMerchant.isEmpty ? "账单名称" : "买了什么", text: $title)
              .font(.system(size: 18))
              .focused($focusedField, equals: .title)
              .frame(maxWidth: .infinity, minHeight: 28, alignment: .leading)
              .padding(14)
              .studioInputBox(cornerRadius: 14, fill: Ink.raised) { focusedField = .title }
          }
          VStack(alignment: .leading, spacing: 10) {
            Text("用途").font(Ink.micro).foregroundStyle(Ink.text3)
            FlowChips(items: parents.map { ($0.id, $0.title) }, selection: category) { id in
              categoryChoice = category == id ? "" : id
              if let row = parents.first(where: { $0.id == category }) {
                necessaryChoice = row.data["necessary"]?.boolValue ?? necessary
                childChoice = defaultChild(of: row)
              } else {
                childChoice = ""
              }
            }
            if !children.isEmpty {
              FlowChips(items: children.map { ($0.id, $0.title) }, selection: child, small: true) { id in
                childChoice = child == id ? "" : id
              }
            }
          }
          if !purposeOnly {
            VStack(spacing: 0) {
              if let record, record.data["necessary"]?.boolValue == nil {
                Picker("必要性", selection: $necessaryChoice) {
                  Text("待确认").tag(nil as Bool?)
                  Text("必要").tag(true as Bool?)
                  Text("非必要").tag(false as Bool?)
                }.padding(.vertical, 10)
              } else {
                Toggle("必要支出", isOn: Binding(get: { necessary == true }, set: { necessaryChoice = $0 }))
                  .padding(.vertical, 10)
              }
              Hairline()
              DatePicker("日期", selection: $day, displayedComponents: .date).padding(.vertical, 6)
              Hairline()
              Picker("方式", selection: $mode) {
                Text("当次").tag("immediate")
                Text("预计使用").tag("estimated")
                Text("固定期限").tag("fixed")
              }.pickerStyle(.segmented).padding(.vertical, 10)
              if mode != "immediate" {
                DatePicker("开始使用", selection: $start, displayedComponents: .date).padding(.vertical, 6)
                DatePicker(mode == "fixed" ? "到期" : "预计用到", selection: $end, in: start..., displayedComponents: .date)
                  .padding(.vertical, 6)
                if record != nil {
                  Hairline()
                  Toggle("已结束 / 已出售", isOn: Binding(get: { ended != nil }, set: { ended = $0 ? Date() : nil }))
                    .padding(.vertical, 10)
                  if ended != nil {
                    DatePicker("实际结束", selection: Binding(get: { ended ?? Date() }, set: { ended = $0 }), displayedComponents: .date)
                      .padding(.vertical, 6)
                    HStack {
                      Text("回收金额")
                      TextField("0", text: $recovery).keyboardType(.decimalPad).monospacedDigit().multilineTextAlignment(.trailing)
                    }.padding(.vertical, 8)
                  }
                }
              }
            }.padding(.horizontal, 14).background(Ink.raised, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            TextField("备注", text: $note, axis: .vertical).lineLimit(1...4)
              .focused($focusedField, equals: .note)
              .frame(maxWidth: .infinity, minHeight: 28, alignment: .leading)
              .padding(14)
              .studioInputBox(cornerRadius: 14, fill: Ink.raised) { focusedField = .note }
            if let record {
              Button("移入回收站", role: .destructive) { confirmDelete = true }.font(Ink.meta)
                .frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
                .confirmationDialog("移入回收站？", isPresented: $confirmDelete) {
                  Button("移入回收站", role: .destructive) {
                    Task {
                      await studio.remove(record)
                      dismiss()
                    }
                  }
                }
            }
          }
          if record != nil {
            Toggle(isOn: $rememberMerchant) {
              VStack(alignment: .leading, spacing: 4) {
                Text("记住这个商户的用途")
                Text("下次同商户的微信支付会沿用这个账单名称和分类。")
                  .font(Ink.meta).foregroundStyle(Ink.text3)
              }
            }.disabled(category.isEmpty)
          }
        }.padding(20)
      }
      .scrollDismissesKeyboard(.interactively)
      .background(Ink.card)
      .environment(\.locale, Locale(identifier: "zh_CN"))
      .navigationTitle(record.map { $0.text("categoryId").isEmpty ? "补分类" : "编辑" } ?? "记一笔")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(purposeOnly ? "稍后" : "取消") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("保存") { save() }.fontWeight(.semibold).disabled(!canSave)
        }
      }
    }.studioSheet().presentationDetents([.large])
      .onAppear(perform: load)
  }
  func load() {
    guard let record else {
      focusedField = .amount
      return
    }
    amount = Money.yuan(record.text("amountMinor"))
    title = record.title
    necessaryChoice = record.data["necessary"]?.boolValue
    day = CalendarDays.date(record.text("day")) ?? Date()
    mode = record.text("mode", "immediate")
    start = CalendarDays.date(record.text("startDay")) ?? day
    end = CalendarDays.date(record.text("endDay")) ?? start
    ended = CalendarDays.date(record.text("endedDay"))
    recovery = record.text("recoveryMinor").isEmpty ? "" : Money.yuan(record.text("recoveryMinor"))
    note = record.text("note")
  }
  func save() {
    guard canSave else { return }
    var data: [String: JSONValue] = record?.data ?? [:]
    data["title"] = .string(ledgerTitle)
    let remember = rememberMerchant && !category.isEmpty
    if let record, remember || (record.text("categoryId").isEmpty && renamed) {
      let original = record.title.split(whereSeparator: \.isWhitespace).joined(separator: " ")
      let merchant = savedMerchant.isEmpty ? String(original.unicodeScalars.prefix(200)) : savedMerchant
      if !merchant.isEmpty {
        data["wechatMerchant"] = .string(merchant)
        if remember {
          data["wechatMerchantRule"] = .array([
            merchant, child.isEmpty ? category : child, Date().ISO8601Format(), ledgerTitle,
          ].map(JSONValue.string))
        }
      }
    }
    if purposeOnly {
      guard let record else { return }
      data["categoryId"] = category.isEmpty ? nil : .string(category)
      data["subcategoryId"] = child.isEmpty ? nil : .string(child)
      data["necessary"] = necessary.map { .bool($0) }
      Task { if await studio.save("expense", data, id: record.id) != nil { dismiss() } }
      return
    }
    guard let minor = Money.minor(amount) else { return }
    data["amountMinor"] = .string(minor)
    data["day"] = .string(CalendarDays.string(day))
    data["necessary"] = necessary.map { .bool($0) }
    data["mode"] = .string(mode)
    data["categoryId"] = category.isEmpty ? nil : .string(category)
    data["subcategoryId"] = child.isEmpty ? nil : .string(child)
    data["note"] = note.isEmpty ? nil : .string(note)
    for key in ["startDay", "endDay", "endedDay", "recoveryMinor", "recoveryDay"] { data[key] = nil }
    if mode != "immediate" {
      data["startDay"] = .string(CalendarDays.string(start))
      data["endDay"] = .string(CalendarDays.string(max(start, end)))
      if let ended {
        data["endedDay"] = .string(CalendarDays.string(ended))
        if let r = Money.minor(recovery), r != "0" {
          data["recoveryMinor"] = .string(r)
          data["recoveryDay"] = .string(CalendarDays.string(ended))
        }
      }
    }
    Task {
      if await studio.save("expense", data, id: record?.id) != nil { dismiss() }
    }
  }
}

/// Wrapping row of selectable chips.
struct FlowChips: View {
  let items: [(String, String)]
  let selection: String
  var small = false
  let pick: (String) -> Void
  var body: some View {
    FlowLayout(spacing: 8) {
      ForEach(items, id: \.0) { item in
        let on = item.0 == selection
        Button {
          pick(item.0)
        } label: {
          Text(item.1).font(.system(size: small ? 13 : 15, weight: on ? .semibold : .regular))
            .lineLimit(1)
            .foregroundStyle(on ? Color.black : Ink.text2).padding(.horizontal, small ? 12 : 15)
            .frame(height: small ? 30 : 38).background(on ? Ink.text : Ink.raised, in: Capsule())
        }.buttonStyle(.plain).sensoryFeedback(.selection, trigger: on)
      }
    }
  }
}

struct FlowLayout: Layout {
  var spacing: CGFloat = 8
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.width ?? 320
    var x: CGFloat = 0
    var y: CGFloat = 0
    var line: CGFloat = 0
    for view in subviews {
      let raw = view.sizeThatFits(.unspecified)
      let size = CGSize(width: min(raw.width, width), height: raw.height)
      if x + size.width > width, x > 0 {
        x = 0
        y += line + spacing
        line = 0
      }
      x += size.width + spacing
      line = max(line, size.height)
    }
    return CGSize(width: width, height: y + line)
  }
  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var x = bounds.minX
    var y = bounds.minY
    var line: CGFloat = 0
    for view in subviews {
      let raw = view.sizeThatFits(.unspecified)
      let size = CGSize(width: min(raw.width, bounds.width), height: raw.height)
      if x + size.width > bounds.maxX, x > bounds.minX {
        x = bounds.minX
        y += line + spacing
        line = 0
      }
      view.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
      x += size.width + spacing
      line = max(line, size.height)
    }
  }
}
