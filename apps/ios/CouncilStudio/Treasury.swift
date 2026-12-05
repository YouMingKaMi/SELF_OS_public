import Charts
import CouncilCore
import SwiftUI

/// A display currency and how many yuan one unit is worth. Totals stay in yuan; one market shows its own currency.
struct MoneyUnit: Equatable {
  let currency: String
  let rate: Decimal
  static let cny = MoneyUnit(currency: "CNY", rate: 1)
  var sign: String { ["CNY": "¥", "USD": "$", "HKD": "HK$", "EUR": "€", "JPY": "JP¥", "GBP": "£"][currency] ?? currency + " " }
  var isYuan: Bool { currency == "CNY" }
}

extension Studio {
  func unit(of asset: Record) -> MoneyUnit {
    guard let q = quotes[asset.text("quoteId")], let price = Decimal(string: q.price), price > 0,
      let cny = Decimal(string: q.priceCNY)
    else { return .cny }
    return MoneyUnit(currency: q.currency, rate: cny / price)
  }
  /// Several assets share a currency only if every one is quoted in it.
  func unit(of assets: [Record]) -> MoneyUnit {
    let units = assets.map { unit(of: $0) }
    guard let first = units.first, units.allSatisfy({ $0.currency == first.currency }) else { return .cny }
    return first
  }
}

enum Yuan {
  /// Yuan shown in another currency.
  static func format(_ value: Decimal?, in unit: MoneyUnit) -> String {
    guard let value else { return "未知" }
    if unit.isYuan { return format(value) }
    let f = NumberFormatter()
    f.numberStyle = .decimal
    f.minimumFractionDigits = 2
    f.maximumFractionDigits = 2
    let n = value / unit.rate
    return (n < 0 ? "−" : "") + unit.sign + (f.string(from: NSDecimalNumber(decimal: abs(n))) ?? "")
  }
  /// Treasury values are in yuan with full precision; show cents.
  static func format(_ value: Decimal?) -> String { value.map { Money.format($0 * 100) } ?? "未知" }
  /// Plain decimal for editing (no grouping separators).
  static func plain(_ value: Decimal) -> String { NSDecimalNumber(decimal: value).stringValue }
  static func quantity(_ value: Decimal?) -> String {
    guard let value else { return "数量未知" }
    let n = NSDecimalNumber(decimal: value)
    let f = NumberFormatter()
    f.numberStyle = .decimal
    f.maximumFractionDigits = 8
    return f.string(from: n) ?? n.stringValue
  }
}

/// Original-currency cost formatting and exact 12-decimal input helpers (never converted to CNY).
enum CostMoney {
  private static let posix = Locale(identifier: "en_US_POSIX")

  static func currency(of asset: Record) -> String {
    let c = asset.text("currency")
    return c.isEmpty ? (asset.text("kind") == "crypto" ? "USD" : "CNY") : c
  }

  static func sign(_ currency: String) -> String {
    MoneyUnit(currency: currency, rate: 1).sign
  }

  static func format(
    _ value: Decimal?,
    currency: String,
    signed: Bool = false,
    unitPrice: Bool = false,
    empty: String = "—"
  ) -> String {
    guard let value else { return empty }
    let magnitude = value < 0 ? -value : value
    let f = NumberFormatter()
    f.numberStyle = .decimal
    f.minimumFractionDigits = 2
    f.maximumFractionDigits = (unitPrice && magnitude > 0 && magnitude < 1) ? 6 : 2
    let prefix = value < 0 ? "−" : (signed && value > 0 ? "+" : "")
    return prefix + sign(currency) + (f.string(from: NSDecimalNumber(decimal: magnitude)) ?? "")
  }

  static func formatPct(_ value: Decimal?) -> String {
    guard let value else { return "—" }
    let d = NSDecimalNumber(decimal: value).doubleValue
    let prefix = d < 0 ? "−" : (d > 0 ? "+" : "")
    return prefix + String(format: "%.2f%%", abs(d))
  }

  static func formatSignedQty(_ value: Decimal) -> String {
    let magnitude = value < 0 ? -value : value
    let prefix = value < 0 ? "−" : (value > 0 ? "+" : "")
    return prefix + Yuan.quantity(magnitude)
  }

  static func fixed(_ value: Decimal, scale: Int = 12) -> Decimal {
    var input = value
    var out = Decimal.zero
    NSDecimalRound(&out, &input, scale, input < 0 ? .up : .down)
    return out
  }

  /// Plain non-scientific decimal string matching schema regex `^-?[0-9]{1,18}(?:\.[0-9]{1,12})?$`.
  static func plainFixed(_ value: Decimal, scale: Int = 12) -> String {
    let truncated = fixed(value, scale: scale)
    let f = NumberFormatter()
    f.locale = posix
    f.numberStyle = .decimal
    f.usesGroupingSeparator = false
    f.minimumFractionDigits = 0
    f.maximumFractionDigits = scale
    return f.string(from: NSDecimalNumber(decimal: truncated)) ?? "0"
  }

  static func isoString(_ date: Date) -> String {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f.string(from: date)
  }

  /// Single-pass signed decimal normalization: drops one leading `+` without allowing spaces after it.
  static func normalizeSigned(_ raw: String) -> String {
    let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    return s.hasPrefix("+") ? String(s.dropFirst()) : s
  }

  static func parseDecimal(_ normalized: String) -> Decimal? {
    guard normalized.wholeMatch(of: #/-?[0-9]{1,18}(?:\.[0-9]{1,12})?/#) != nil else { return nil }
    return Decimal(string: normalized, locale: posix)
  }

  static func parseUnsigned(_ trimmed: String) -> Decimal? {
    guard trimmed.wholeMatch(of: #/[0-9]{1,18}(?:\.[0-9]{1,12})?/#) != nil else { return nil }
    return Decimal(string: trimmed, locale: posix)
  }

  static func multiply(_ qtyNormalized: String, _ unitPriceTrimmed: String) -> String? {
    guard let q = parseDecimal(qtyNormalized), q > 0, let p = parseUnsigned(unitPriceTrimmed), p >= 0 else { return nil }
    let formatted = plainFixed(q * p, scale: 12)
    guard formatted.wholeMatch(of: #/[0-9]{1,18}(?:\.[0-9]{1,12})?/#) != nil else { return nil }
    return formatted
  }

  static func divide(_ totalRaw: String, _ qtyRaw: String) -> String {
    guard let total = parseUnsigned(totalRaw.trimmingCharacters(in: .whitespacesAndNewlines)),
          let qty = parseDecimal(normalizeSigned(qtyRaw)), qty > 0 else { return "" }
    return plainFixed(total / qty, scale: 8)
  }

  /// Only include live quotes whose currency matches the asset's cost currency (never CNY fallback).
  static func livePrices(for assets: [Record], quotes: [String: Quote]) -> [String: Decimal] {
    var result: [String: Decimal] = [:]
    for asset in assets {
      guard let q = quotes[asset.text("quoteId")],
            q.currency == currency(of: asset),
            let price = Decimal(string: q.price, locale: posix),
            price >= 0
      else { continue }
      result[asset.id] = price
    }
    return result
  }
}

/// Exchange and brokerage wallets hold assets; 人民币 and 外部投资 wallets hold one balance.
func isAccount(_ wallet: Record) -> Bool { ["crypto", "stock"].contains(wallet.text("category")) }

struct TreasuryScreen: View {
  @Environment(Studio.self) private var studio
  @State private var range = 90
  @State private var sheet: TreasurySheet?
  @State private var refreshing = false
  @State private var refreshed: String?
  var body: some View {
    let wallets = studio.all("wallet")
    let assets = studio.all("asset").sorted { ($0.number("order"), $0.title) < ($1.number("order"), $1.title) }
    let quoteStatuses = assets.compactMap { studio.quoteStatus($0.text("quoteId")) }
    let recent = quoteStatuses.filter { $0 == "市场报价" || $0 == "最近获取" }.count
    let report = studio.treasuryReport()
    let costs = TreasuryCostRules.treasuryCosts(
      assets: assets,
      entries: studio.all("walletEntry"),
      actualQuantities: report.assets.mapValues(\.quantity),
      livePrices: CostMoney.livePrices(for: assets, quotes: studio.quotes)
    )
    let total = report.total ?? 0
    let share: (Decimal) -> Double = { total > 0 ? NSDecimalNumber(decimal: $0 / total).doubleValue : 0 }
    Page {
      ValueHero(title: "全部资产", report: report, range: $range,
        note: quoteStatuses.isEmpty ? nil : "\(recent)/\(quoteStatuses.count) 个标的近期更新")
      ForEach([("cny", "人民币", "yensign.circle"), ("external", "外部投资", "briefcase")], id: \.0) { kind in
        let list = wallets.filter { $0.text("category") == kind.0 }
        let sum = list.compactMap { report.balances[$0.id]?.value }.reduce(Decimal(), +)
        if !list.isEmpty {
          Card(icon: kind.2, title: kind.1, meta: String(format: "%.1f%%", share(sum) * 100)) {
            Text(Yuan.format(sum)).font(Ink.figureMid).monospacedDigit().foregroundStyle(Ink.text)
            Meter(value: share(sum), height: 3)
            RowList(items: list) { wallet in
              NavigationLink { WalletScreen(walletId: wallet.id) } label: {
                TreasuryRow(
                  title: wallet.title,
                  detail: studio.all("walletEntry")
                    .filter { $0.text("walletId") == wallet.id && !TreasuryCostRules.isCostOnlyEntry($0) && $0.text("costSourceId").isEmpty }
                    .map { $0.text("at") }.max()
                    .flatMap { Clock.parse($0) }.map { $0.formatted(.dateTime.month().day()) + " 更新" } ?? "还没有记录",
                  value: report.balances[wallet.id]?.value)
              }.buttonStyle(.row)
            }
          }
        }
      }
      ForEach([("crypto", "加密资产", "bitcoinsign.circle"), ("stock", "股票", "chart.line.uptrend.xyaxis")], id: \.0) { kind in
        let list = assets.filter { $0.text("kind") == kind.0 }
        let sum = list.compactMap { report.assets[$0.id]?.value }.reduce(Decimal(), +)
        let unit = studio.unit(of: list)
        Card(icon: kind.2, title: kind.1, meta: list.isEmpty ? nil : String(format: "%.1f%%", share(sum) * 100)) {
          if list.isEmpty {
            Button { sheet = .search(kind.0) } label: {
              Label("添加第一个标的", systemImage: "plus").font(Ink.meta).foregroundStyle(Ink.text2)
            }.buttonStyle(.plain)
          } else {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
              Text(Yuan.format(sum, in: unit)).font(Ink.figureMid).monospacedDigit().foregroundStyle(Ink.text)
              if !unit.isYuan { Text("≈ " + Yuan.format(sum)).font(.system(size: 13)).monospacedDigit().foregroundStyle(Ink.text3) }
            }
            Meter(value: share(sum), height: 3)
            RowList(items: list) { asset in
              NavigationLink { AssetScreen(assetId: asset.id) } label: {
                AssetRow(
                  asset: asset, total: report.assets[asset.id], quote: studio.quotes[asset.text("quoteId")],
                  cost: studio.isBetaMode ? costs[asset.id] : nil, unit: studio.unit(of: asset),
                  wallets: report.assets[asset.id]?.byWallet.values.filter { $0 != 0 }.count ?? 0)
              }.buttonStyle(.row)
            }
          }
        }.id(kind.0)
      }
      let accounts = wallets.filter(isAccount)
      Card(icon: "wallet.bifold", title: "钱包与账户", meta: accounts.isEmpty ? nil : "\(accounts.count)") {
        RowList(items: accounts) { wallet in
          NavigationLink { AccountScreen(walletId: wallet.id) } label: {
            TreasuryRow(
              title: wallet.title,
              detail: assets.filter { (report.assets[$0.id]?.byWallet[wallet.id] ?? 0) != 0 }
                .map { $0.text("symbol").contains { $0.isLetter } ? $0.text("symbol") : $0.title }.joined(separator: " · ")
                .ifEmpty("暂无持仓"),
              value: report.balances[wallet.id]?.value,
              unit: studio.unit(of: assets.filter { (report.assets[$0.id]?.byWallet[wallet.id] ?? 0) != 0 }))
          }.buttonStyle(.row)
        }
        Button { sheet = .account(nil) } label: {
          Label("添加交易所 / 钱包 / 券商", systemImage: "plus").font(Ink.meta).foregroundStyle(Ink.text2)
        }.buttonStyle(.plain).padding(.top, accounts.isEmpty ? 0 : 6)
      }
      Text("加密与股票以标的为主体，数量是所有钱包的合计；估值变化含价格与汇率，不等同投资收益。")
        .font(.system(size: 12)).foregroundStyle(Ink.text3).padding(.horizontal, 6)
    }
    .studioScreen("国库")
    .refreshable { await studio.refreshQuotes() }
    .task(id: studio.revision("asset")) {
      while !Task.isCancelled {
        await studio.refreshQuotes()
        try? await Task.sleep(for: .seconds(60))
      }
    }
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) {
        Button {
          Task {
            refreshing = true
            let n = await studio.recordPrices()
            refreshed = n > 0 ? "已记录 \(n) 个标的的最新价格" : "行情暂时取不到，稍后再试"
            refreshing = false
          }
        } label: {
          Image(systemName: "arrow.clockwise").rotationEffect(.degrees(refreshing ? 360 : 0))
            .animation(refreshing ? .linear(duration: 0.8).repeatForever(autoreverses: false) : .default, value: refreshing)
        }.disabled(refreshing).accessibilityLabel("刷新行情并记录价格")
      }
      ToolbarItem(placement: .topBarTrailing) {
      Menu {
        Button("添加股票", systemImage: "chart.line.uptrend.xyaxis") { sheet = .search("stock") }
        Button("添加加密货币", systemImage: "bitcoinsign.circle") { sheet = .search("crypto") }
        Button("添加交易所 / 钱包 / 券商", systemImage: "wallet.bifold") { sheet = .account(nil) }
        Button("添加人民币钱包", systemImage: "yensign.circle") { sheet = .plain }
      } label: {
        Image(systemName: "plus")
      }.accessibilityLabel("添加")
      }
    }
    .alert(refreshed ?? "", isPresented: Binding(get: { refreshed != nil }, set: { if !$0 { refreshed = nil } })) {
      Button("好", role: .cancel) {}
    }
    .sheet(item: $sheet) { $0.view }
  }
}

enum TreasurySheet: Identifiable {
  case search(String), account(Record?), plain, holding(walletId: String?, assetId: String?, entry: Record? = nil), costBasis(assetId: String), assetEdit(Record)
  var id: String {
    switch self {
    case .search(let k): "search-" + k
    case .account(let r): "account-" + (r?.id ?? "new")
    case .plain: "plain"
    case .holding(let w, let a, let e): "holding-\(w ?? "")-\(a ?? "")-\(e?.id ?? "new")"
    case .costBasis(let a): "costBasis-" + a
    case .assetEdit(let r): "assetEdit-" + r.id
    }
  }
  @MainActor @ViewBuilder var view: some View {
    switch self {
    case .search(let kind): AssetSearchSheet(kind: kind)
    case .account(let record):
      EntityFormSheet(
        form: record.map { EntityForm(type: "wallet", record: $0, fields: ["name", "category"]) }
          ?? EntityForm(
            type: "wallet", defaults: ["category": .string("crypto"), "currency": .string("CNY")],
            fields: ["name", "category"]))
    case .plain:
      EntityFormSheet(
        form: EntityForm(
          type: "wallet",
          defaults: ["category": .string("cny"), "currency": .string("CNY"), "asset": .string("人民币")],
          fields: ["name", "category"]))
    case .holding(let walletId, let assetId, let entry): HoldingSheet(walletId: walletId, assetId: assetId, entry: entry)
    case .costBasis(let assetId): CostBasisSheet(assetId: assetId)
    case .assetEdit(let asset): AssetEditSheet(asset: asset)
    }
  }
}

struct RowList<Item: Identifiable, Row: View>: View {
  let items: [Item]
  @ViewBuilder let row: (Item) -> Row
  var body: some View {
    VStack(spacing: 0) {
      ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
        if index > 0 { Hairline() }
        row(item)
      }
    }
  }
}

struct TreasuryRow: View {
  let title: String
  let detail: String
  let value: Decimal?
  var unit: MoneyUnit = .cny
  var body: some View {
    HStack {
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(Ink.row).foregroundStyle(Ink.text)
        Text(detail).font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
      }
      Spacer()
      Text(Yuan.format(value, in: unit)).font(.system(size: 15, weight: .semibold, design: .rounded)).monospacedDigit()
        .foregroundStyle(value == nil ? Ink.text3 : Ink.text)
      Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Ink.text3)
    }.padding(.vertical, 10)
  }
}

struct AssetRow: View {
  let asset: Record
  let total: AssetTotal?
  let quote: Quote?
  var cost: TreasuryCost? = nil
  var unit: MoneyUnit = .cny
  var wallets = 0
  var body: some View {
    HStack(spacing: 12) {
      // Letters read well as a badge (BTC, NVDA); numeric codes (01810) do not, so use the name.
      let symbol = asset.text("symbol")
      Text(symbol.contains { $0.isLetter } ? String(symbol.prefix(4)) : String(asset.title.prefix(2)))
        .font(.system(size: 10, weight: .bold, design: .rounded)).foregroundStyle(Ink.text)
        .frame(width: 38, height: 38).background(Ink.raised, in: Circle())
      VStack(alignment: .leading, spacing: 2) {
        Text(asset.title).font(Ink.row).foregroundStyle(Ink.text).lineLimit(1)
        HStack(spacing: 6) {
          Text(Yuan.quantity(total?.quantity) + " " + asset.text("symbol") + (wallets > 1 ? " · \(wallets) 个钱包" : ""))
          if let change = quote?.changePercent {
            Text((change >= 0 ? "+" : "") + String(format: "%.2f%%", change))
              .foregroundStyle(change >= 0 ? Ink.live : Ink.danger)
          }
        }.font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
        if let cost, cost.hasCost {
          HStack(spacing: 6) {
            if let avg = cost.averageCost {
              Text("均价 " + CostMoney.format(avg, currency: cost.currency, unitPrice: true))
            }
            if cost.status == .unreconciled {
              Text("待核对").foregroundStyle(Ink.amber)
            }
          }.font(.system(size: 11.5)).monospacedDigit().foregroundStyle(Ink.text3)
        }
      }
      Spacer()
      Text(Yuan.format(total?.value, in: unit)).font(.system(size: 15, weight: .semibold, design: .rounded)).monospacedDigit()
        .foregroundStyle(total?.value == nil ? Ink.text3 : Ink.text)
      Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Ink.text3)
    }.padding(.vertical, 9)
  }
}

/// One asset: its total, live price, and which wallets hold how much.
struct AssetScreen: View {
  @Environment(Studio.self) private var studio
  let assetId: String
  @State private var range = 90
  @State private var sheet: TreasurySheet?
  var body: some View {
    let asset = studio.record(assetId, in: "asset")
    let entries = studio.all("walletEntry").filter { $0.text("assetId") == assetId }
    let scoped = studio.treasuryReport(assets: asset.map { [$0] } ?? [], entries: entries)
    let total = scoped.assets[assetId]
    let quote = asset.flatMap { studio.quotes[$0.text("quoteId")] }
    let cost: TreasuryCost? = asset.flatMap { a in
      TreasuryCostRules.treasuryCosts(
        assets: [a],
        entries: entries,
        actualQuantities: total.map { [a.id: $0.quantity] } ?? [:],
        livePrices: CostMoney.livePrices(for: [a], quotes: studio.quotes)
      )[a.id]
    }
    let wallets = studio.all("wallet")
    let holders = (total?.byWallet ?? [:]).filter { $0.value != 0 }.sorted { $0.value > $1.value }
    let others = wallets.filter { isAccount($0) && (total?.byWallet[$0.id] ?? 0) == 0 }
    List {
      Section {
        ValueHero(
          title: asset?.title ?? "标的", report: scoped, range: $range,
          note: asset.flatMap { studio.quoteStatus($0.text("quoteId")) } ?? "账本估值",
          unit: asset.map { studio.unit(of: $0) } ?? .cny)
          .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
      }
      Section {
        StatRow(items: [
          ("总数量", Yuan.quantity(total?.quantity)),
          ("现价", quote.map { MoneyUnit(currency: $0.currency, rate: 1).sign + trimmed($0.price) } ?? total?.price.map { "¥" + trimmed("\($0)") } ?? "未知"),
          ("涨跌", quote?.changePercent.map { ($0 >= 0 ? "+" : "") + String(format: "%.2f%%", $0) } ?? "—"),
        ]).cardRow()
      }
      if studio.isBetaMode, let asset, let cost {
        Section {
          AssetCostCard(asset: asset, cost: cost, entries: entries, quote: quote) {
            sheet = .costBasis(assetId: asset.id)
          }
          .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
        }
      }
      Section {
        ForEach(holders, id: \.key) { walletId, quantity in
          let part: Double? = (total?.quantity ?? 0) > 0 && quantity > 0
            ? NSDecimalNumber(decimal: quantity / total!.quantity).doubleValue
            : nil
          Button { sheet = .holding(walletId: walletId, assetId: assetId) } label: {
            VStack(alignment: .leading, spacing: 7) {
              HStack {
                Text(wallets.first { $0.id == walletId }?.title ?? "已删除钱包").font(Ink.row).foregroundStyle(Ink.text)
                Spacer()
                Text(Yuan.format(total?.price.map { quantity * $0 }, in: asset.map { studio.unit(of: $0) } ?? .cny))
                  .font(.system(size: 15, weight: .semibold, design: .rounded))
                  .monospacedDigit().foregroundStyle(Ink.text)
              }
              if let part { Meter(value: part, height: 3) }
              Text(Yuan.quantity(quantity) + " " + (asset?.text("symbol") ?? "") + (part.map { String(format: " · %.1f%%", $0 * 100) } ?? ""))
                .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
            }
          }.buttonStyle(.plain).cardRow()
        }
        if !others.isEmpty || holders.isEmpty {
          Menu {
            ForEach(others) { wallet in Button(wallet.title) { sheet = .holding(walletId: wallet.id, assetId: assetId) } }
            Button("新的交易所 / 钱包…", systemImage: "plus") { sheet = .account(nil) }
          } label: {
            Label("在钱包中添加", systemImage: "plus").font(Ink.meta).foregroundStyle(Ink.text2)
          }.cardRow()
        }
      } header: {
        Text("来自哪些钱包").font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.text2).textCase(nil)
      }
      FlowSection(
        entries: entries,
        changes: scoped.entryChanges,
        unit: { _ in asset?.text("symbol") ?? "" },
        costCurrency: { _ in asset.map(CostMoney.currency(of:)) ?? "USD" },
        showCost: studio.isBetaMode,
        label: { entry in wallets.first { $0.id == entry.text("walletId") }?.title ?? "钱包" }
      ) {
        sheet = .holding(walletId: $0.text("walletId"), assetId: assetId, entry: $0)
      }
    }
    .studioList()
    .studioScreen(asset?.title ?? "标的")
    .toolbar {
      Button {
        if let asset { sheet = .assetEdit(asset) }
      } label: {
        Image(systemName: "slider.horizontal.3")
      }.accessibilityLabel("编辑标的")
    }
    .sheet(item: $sheet) { $0.view }
  }
  func trimmed(_ value: String) -> String {
    guard let d = Decimal(string: value) else { return value }
    let f = NumberFormatter()
    f.numberStyle = .decimal
    f.maximumFractionDigits = d < 1 ? 6 : 2
    return f.string(from: NSDecimalNumber(decimal: d)) ?? value
  }
}

/// One exchange / brokerage wallet and what it holds.
struct AccountScreen: View {
  @Environment(Studio.self) private var studio
  let walletId: String
  @State private var range = 90
  @State private var sheet: TreasurySheet?
  var body: some View {
    let wallet = studio.record(walletId, in: "wallet")
    let entries = studio.all("walletEntry").filter { $0.text("walletId") == walletId }
    let scoped = studio.treasuryReport(walletId: walletId)
    let assets = studio.all("asset").filter { (scoped.assets[$0.id]?.byWallet[walletId] ?? 0) != 0 }
    List {
      Section {
        ValueHero(title: wallet?.title ?? "账户", report: scoped, range: $range, unit: studio.unit(of: assets))
          .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
      }
      Section {
        ForEach(assets) { asset in
          let quantity = scoped.assets[asset.id]?.byWallet[walletId] ?? 0
          Button { sheet = .holding(walletId: walletId, assetId: asset.id) } label: {
            TreasuryRow(
              title: asset.title, detail: Yuan.quantity(quantity) + " " + asset.text("symbol"),
              value: scoped.assets[asset.id]?.price.map { quantity * $0 }, unit: studio.unit(of: asset))
          }.buttonStyle(.plain).cardRow()
        }
        Button { sheet = .holding(walletId: walletId, assetId: nil) } label: {
          Label("设定一个标的的数量", systemImage: "plus").font(Ink.meta).foregroundStyle(Ink.text2)
        }.buttonStyle(.plain).cardRow()
      } header: {
        Text("持仓 · 点一项可调整").font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.text2).textCase(nil)
      }
      FlowSection(
        entries: entries,
        changes: scoped.entryChanges,
        unit: { studio.record($0.text("assetId"), in: "asset")?.text("symbol") ?? "" },
        costCurrency: { studio.record($0.text("assetId"), in: "asset").map(CostMoney.currency(of:)) ?? "USD" },
        showCost: studio.isBetaMode,
        label: { studio.record($0.text("assetId"), in: "asset")?.title ?? "标的" }
      ) {
        let asset = $0.text("assetId")
        sheet = .holding(walletId: walletId, assetId: asset.isEmpty ? nil : asset, entry: $0)
      }
    }
    .studioList()
    .studioScreen(wallet?.title ?? "账户")
    .toolbar {
      Button {
        if let wallet { sheet = .account(wallet) }
      } label: {
        Image(systemName: "slider.horizontal.3")
      }.accessibilityLabel("编辑账户")
    }
    .sheet(item: $sheet) { $0.view }
  }
}

struct FlowSection: View {
  @Environment(Studio.self) private var studio
  @State private var flowLimit = 100
  let entries: [Record]
  let changes: [String: TreasuryEntryChange]
  let unit: (Record) -> String
  var costCurrency: (Record) -> String = { _ in "USD" }
  var showCost: Bool = false
  let label: (Record) -> String
  let open: (Record) -> Void
  var body: some View {
    let visible = entries.filter { !TreasuryCostRules.isCostOnlyEntry($0) && $0.text("costSourceId").isEmpty }
    let ordered = visible.sorted { ($0.text("at"), $0.id) > ($1.text("at"), $1.id) }
    Section {
      ForEach(ordered.prefix(flowLimit)) { entry in
        let set = entry.text("mode") == "set"
        let negative = entry.text("quantity").hasPrefix("-")
        let change = changes[entry.id]
        let timeText = Clock.parse(entry.text("at"))?.formatted(.dateTime.year().month().day().hour().minute()) ?? ""
        let u = unit(entry)
        let unitSuffix = u.isEmpty ? "" : " " + u
        let costSuffix: String = {
          guard showCost && entry.text("mode") == "delta" else { return "" }
          let kind = entry.text("costKind")
          if kind == "buy", let amt = CostMoney.parseUnsigned(entry.text("costAmount")) {
            return " · 买入成本 " + CostMoney.format(amt, currency: costCurrency(entry))
          }
          if kind == "sell" { return " · 按原均价扣减成本" }
          return ""
        }()
        let amountDisplay: (text: String, color: Color, sub: String) = {
          if set, let change, let delta = change.delta {
            let afterText = Yuan.plain(change.after)
            if delta > 0 {
              return ("+" + Yuan.plain(delta), Ink.live, "\(timeText) · 余额 \(afterText)\(unitSuffix)")
            } else if delta < 0 {
              return (Yuan.plain(delta), Ink.danger, "\(timeText) · 余额 \(afterText)\(unitSuffix)")
            } else {
              return ("0", Ink.text3, "\(timeText) · 余额未变（\(afterText)\(unitSuffix)）")
            }
          }
          if set {
            return ("= " + entry.text("quantity"), Ink.text, "\(timeText) · 初始设定")
          }
          return ((negative ? "" : "+") + entry.text("quantity"), negative ? Ink.danger : Ink.live, timeText + costSuffix)
        }()
        HStack {
          VStack(alignment: .leading, spacing: 3) {
            Text(label(entry) + (entry.text("reason").isEmpty ? "" : " · " + entry.text("reason"))).font(Ink.row)
              .foregroundStyle(Ink.text).lineLimit(1)
            Text(amountDisplay.sub)
              .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3).lineLimit(1)
          }
          Spacer()
          Text(amountDisplay.text)
            .font(.system(size: 15, weight: .semibold, design: .rounded)).monospacedDigit()
            .foregroundStyle(amountDisplay.color)
        }.contentShape(Rectangle()).onTapGesture { open(entry) }.cardRow()
          .swipeActions {
            Button("删除", systemImage: "trash", role: .destructive) { Task { await studio.remove(entry) } }
          }
      }
      if ordered.count > flowLimit {
        Button("查看更多流水") { flowLimit += 100 }
          .font(Ink.meta).foregroundStyle(Ink.text2).cardRow()
      }
      if visible.isEmpty { Text("还没有记录").font(Ink.meta).foregroundStyle(Ink.text3).cardRow() }
    } header: {
      Text("流水").font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.text2).textCase(nil)
    }
  }
}

/// Set or move one asset's quantity in one wallet. The current CNY price is recorded with it.
struct HoldingSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  @State var walletId: String?
  @State var assetId: String?
  var entry: Record? = nil
  @State private var mode = "set"
  @State private var quantity = ""
  @State private var reason = ""
  @State private var at = Date()
  @State private var exactAtIso = CostMoney.isoString(Date())
  @State private var atTouched = false
  @State private var buyPrice = ""
  @State private var recordSell = false
  @State private var initialized = false
  @FocusState private var focused: Bool

  private var initialQtyStr: String { entry?.text("quantity") ?? "" }
  private var initialAssetIdVal: String { entry?.text("assetId") ?? "" }
  private var initialCostKind: String { entry?.text("mode") == "delta" ? (entry?.text("costKind") ?? "") : "" }
  private var initialCostAmount: String { initialCostKind == "buy" ? (entry?.text("costAmount") ?? "") : "" }
  private var initialCostQuantity: String { entry?.text("costQuantity") ?? "" }
  private var initialBuyPrice: String {
    guard initialCostKind == "buy" else { return "" }
    let qtyForUnit = initialCostQuantity.isEmpty ? initialQtyStr : initialCostQuantity
    return CostMoney.divide(initialCostAmount, qtyForUnit)
  }

  private var normalizedQuantity: String { CostMoney.normalizeSigned(quantity) }
  private var parsedQty: Decimal? { CostMoney.parseDecimal(normalizedQuantity) }
  private var initialQtyDec: Decimal? { CostMoney.parseDecimal(initialQtyStr) }
  private var sameEntryQty: Bool {
    guard let q = parsedQty, let iq = initialQtyDec else { return false }
    return q == iq
  }
  private var showCostFields: Bool { studio.isBetaMode }
  private var showBuyCost: Bool { showCostFields && mode == "delta" && assetId != nil && (parsedQty ?? 0) > 0 }
  private var showSellCost: Bool { showCostFields && mode == "delta" && assetId != nil && (parsedQty ?? 0) < 0 }
  private var trimmedBuyPrice: String { buyPrice.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var preserveCostQuantity: Bool {
    entry != nil && (assetId ?? "") == initialAssetIdVal && sameEntryQty && !initialCostQuantity.isEmpty
  }
  private var effectiveBuyQty: String {
    (preserveCostQuantity && initialCostKind == "buy") ? initialCostQuantity : normalizedQuantity
  }
  private var unchangedBuyCost: Bool {
    entry != nil && initialCostKind == "buy" && (assetId ?? "") == initialAssetIdVal
      && sameEntryQty && trimmedBuyPrice == initialBuyPrice && !initialCostAmount.isEmpty
  }
  private var buyTotalStr: String? {
    guard showBuyCost && !trimmedBuyPrice.isEmpty else { return nil }
    return unchangedBuyCost ? initialCostAmount : CostMoney.multiply(effectiveBuyQty, trimmedBuyPrice)
  }
  private var buyPriceValid: Bool {
    !showBuyCost || trimmedBuyPrice.isEmpty || buyTotalStr != nil
  }
  private var isServerManaged: Bool { !(entry?.text("costSourceId").isEmpty ?? true) }
  var valid: Bool {
    !isServerManaged && walletId != nil && assetId != nil && parsedQty != nil && buyPriceValid
  }
  var body: some View {
    let accounts = studio.all("wallet").filter(isAccount)
    let assets = studio.all("asset")
    let report = studio.treasuryReport()
    let current = assetId.flatMap { a in walletId.flatMap { report.assets[a]?.byWallet[$0] } }
    let selectedAsset = assetId.flatMap { id in assets.first { $0.id == id } }
    let currency = selectedAsset.map(CostMoney.currency(of:)) ?? "USD"
    NavigationStack {
      Form {
        Section {
          Picker("钱包", selection: $walletId) {
            Text("选择").tag(String?.none)
            ForEach(accounts) { Text($0.title).tag(Optional($0.id)) }
          }
          Picker("标的", selection: $assetId) {
            Text("选择").tag(String?.none)
            ForEach(assets) { asset in
              let sym = asset.text("symbol").trimmingCharacters(in: .whitespacesAndNewlines)
              let label = !sym.isEmpty && sym.lowercased() != asset.title.lowercased() ? asset.title + " " + sym : asset.title
              Text(label).tag(Optional(asset.id))
            }
          }
        }.listRowBackground(Ink.raised)
        Section {
          Picker("方式", selection: $mode) {
            Text("设定数量").tag("set")
            Text("增加 / 减少").tag("delta")
          }.pickerStyle(.segmented).listRowBackground(Color.clear).listRowInsets(EdgeInsets())
          TextField(mode == "set" ? "现在持有多少" : "+ 买入，- 卖出", text: $quantity)
            .font(.system(size: 34, weight: .semibold, design: .rounded)).monospacedDigit()
            .keyboardType(.numbersAndPunctuation).focused($focused)
          if let current { Text("当前 " + Yuan.quantity(current)).font(.system(size: 12)).foregroundStyle(Ink.text3) }
          TextField("说明（可选）", text: $reason)
          DatePicker("发生时间", selection: Binding(
            get: { at },
            set: { newDate in at = newDate; atTouched = true }
          ))
        }.listRowBackground(Ink.raised)
        if showBuyCost {
          Section {
            TextField("买入均价（\(currency)，可选）", text: $buyPrice)
              .keyboardType(.decimalPad)
            if let totalStr = buyTotalStr, let totalDec = CostMoney.parseUnsigned(totalStr) {
              Text("折算本次投入：" + CostMoney.format(totalDec, currency: currency))
                .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
            } else if !buyPriceValid {
              Text("买入均价需为非负数字，最多 12 位小数")
                .font(.system(size: 12)).foregroundStyle(Ink.danger)
            }
          } footer: {
            Text("填入本次买入的 \(currency) 单价会自动滚动更新均价；留空则仅改数量。")
          }.listRowBackground(Ink.raised)
        }
        if showSellCost {
          Section {
            Toggle("按卖出扣减成本", isOn: $recordSell)
          } footer: {
            Text("开启后按原均价同比例扣减成本；如仅钱包间划转请保持关闭。")
          }.listRowBackground(Ink.raised)
        }
      }
      .scrollContentBackground(.hidden).background(Ink.card)
      .environment(\.locale, Locale(identifier: "zh_CN"))
      .navigationTitle(entry == nil ? "持仓" : "纠正持仓").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("保存") {
            guard let walletId, let assetId else { return }
            var data: [String: JSONValue] = entry?.data ?? [:]
            data["walletId"] = .string(walletId)
            data["assetId"] = .string(assetId)
            data["mode"] = .string(mode)
            data["quantity"] = .string(normalizedQuantity)
            data["at"] = .string(atTouched ? CostMoney.isoString(at) : exactAtIso)
            if !reason.isEmpty { data["reason"] = .string(reason) } else { data.removeValue(forKey: "reason") }
            // The price of the moment keeps history valued even without live data later; never carry an old asset's snapshot across switches.
            if entry == nil, let price = report.assets[assetId]?.price {
              data["unitPrice"] = .string(CostMoney.plainFixed(price, scale: 12))
              data["exchangeRate"] = .string("1")
            } else if entry != nil && assetId != initialAssetIdVal {
              data.removeValue(forKey: "unitPrice")
              data.removeValue(forKey: "exchangeRate")
            }
            if showCostFields {
              data.removeValue(forKey: "costKind")
              data.removeValue(forKey: "costAmount")
              data.removeValue(forKey: "costQuantity")
              data.removeValue(forKey: "costSourceId")
              if showBuyCost, let totalStr = buyTotalStr {
                data["costKind"] = .string("buy")
                data["costAmount"] = .string(totalStr)
                if preserveCostQuantity && initialCostKind == "buy" {
                  data["costQuantity"] = .string(initialCostQuantity)
                }
              } else if showSellCost && recordSell {
                data["costKind"] = .string("sell")
                if preserveCostQuantity && initialCostKind == "sell" {
                  data["costQuantity"] = .string(initialCostQuantity)
                }
              }
            } else {
              let keepHiddenCost =
                entry != nil && mode == "delta" && assetId == initialAssetIdVal && sameEntryQty && (
                  (initialCostKind == "buy" && (parsedQty ?? 0) > 0 && !initialCostAmount.isEmpty) ||
                  (initialCostKind == "sell" && (parsedQty ?? 0) < 0)
                )
              if !keepHiddenCost {
                data.removeValue(forKey: "costKind")
                data.removeValue(forKey: "costAmount")
                data.removeValue(forKey: "costQuantity")
                data.removeValue(forKey: "costSourceId")
              }
            }
            Task {
              if await studio.save("walletEntry", data, id: entry?.id, editBase: entry) != nil { dismiss() }
            }
          }.fontWeight(.semibold).disabled(!valid)
        }
      }
    }.studioSheet().presentationDetents([.large])
      .onChange(of: assetId) { _, _ in
        if initialized { buyPrice = "" }
      }
      .onAppear {
        guard !initialized else { return }
        if let entry {
          walletId = entry.text("walletId")
          assetId = entry.text("assetId")
          mode = entry.text("mode") == "delta" ? "delta" : "set"
          quantity = entry.text("quantity")
          reason = entry.text("reason")
          exactAtIso = entry.text("at")
          at = Clock.parse(exactAtIso) ?? Date()
          buyPrice = initialBuyPrice
          recordSell = initialCostKind == "sell"
        } else {
          let now = Date()
          at = now
          exactAtIso = CostMoney.isoString(now)
          if let current { quantity = Yuan.plain(current) }
          focused = walletId != nil && assetId != nil
        }
        initialized = true
      }
  }
}

/// Search the market and add an asset; or add one by hand with a manual price.
struct AssetSearchSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  @State var kind: String
  @State private var query = ""
  @State private var results: [QuoteMatch]?
  @State private var error: String?
  @State private var busy = false
  var body: some View {
    let existing = Set(studio.all("asset").map { $0.text("quoteId") })
    NavigationStack {
      List {
        Section {
          Picker("类型", selection: $kind) {
            Text("股票 / 基金").tag("stock")
            Text("加密货币").tag("crypto")
          }.pickerStyle(.segmented).listRowBackground(Color.clear).listRowInsets(EdgeInsets())
          HStack {
            TextField(kind == "stock" ? "英伟达、NVDA、CRCL、小米、00700" : "Bitcoin、ETH、SOL", text: $query)
              .textInputAutocapitalization(.never).autocorrectionDisabled().onSubmit(search)
            Button(busy ? "…" : "搜索", action: search).disabled(busy || query.trimmingCharacters(in: .whitespaces).isEmpty)
          }.listRowBackground(Ink.raised)
          if let error { Text(error).font(.system(size: 12)).foregroundStyle(Ink.amber).listRowBackground(Color.clear) }
        }
        if let results {
          Section {
            ForEach(results) { match in
              let added = existing.contains(match.quoteId)
              Button {
                Task {
                  let displayName = match.kind == "crypto" && !match.symbol.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    ? match.symbol.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
                    : match.name
                  _ = await studio.save(
                    "asset",
                    [
                      "name": .string(displayName), "symbol": .string(match.symbol), "kind": .string(match.kind),
                      "quoteId": .string(match.quoteId), "currency": .string(match.currency),
                      "order": .number(Double(studio.all("asset").count)),
                    ])
                  await studio.refreshQuotes()
                  dismiss()
                }
              } label: {
                HStack {
                  VStack(alignment: .leading, spacing: 2) {
                    Text(match.name).font(Ink.row).foregroundStyle(Ink.text)
                    Text("\(match.symbol) · \(match.market) · \(match.currency)").font(.system(size: 12)).foregroundStyle(Ink.text3)
                  }
                  Spacer()
                  Image(systemName: added ? "checkmark" : "plus.circle.fill").foregroundStyle(added ? Ink.text3 : Ink.text)
                }
              }.disabled(added).listRowBackground(Ink.raised)
            }
            if results.isEmpty { Text("没有找到，换个写法试试").foregroundStyle(Ink.text3).listRowBackground(Ink.raised) }
          } header: { Text("结果") }
        }
        if !query.trimmingCharacters(in: .whitespaces).isEmpty {
          Section {
            Button("手动添加「\(query.trimmingCharacters(in: .whitespaces))」，自己填价格") {
              Task {
                _ = await studio.save(
                  "asset", ["name": .string(query.trimmingCharacters(in: .whitespaces)), "kind": .string(kind)])
                dismiss()
              }
            }.foregroundStyle(Ink.text2).listRowBackground(Ink.raised)
          }
        }
      }
      .scrollContentBackground(.hidden).background(Ink.card)
      .navigationTitle("添加标的").navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } } }
      .onChange(of: kind) { results = nil }
    }.studioSheet()
  }
  func search() {
    let q = query.trimmingCharacters(in: .whitespaces)
    guard !q.isEmpty else { return }
    busy = true
    error = nil
    Task {
      do { results = try await studio.searchQuotes(q, kind: kind) } catch {
        self.error = "行情服务暂时不可用，可以先手动添加。"
      }
      busy = false
    }
  }
}

/// Valuation hero: the number, how it moved, and the line — in one card.
struct ValueHero: View {
  let title: String
  let report: TreasuryReport
  @Binding var range: Int
  var note: String? = nil
  var unit: MoneyUnit = .cny
  private struct DisplayPoint: Identifiable {
    let id: String
    let at: Date
    let amount: Double
    let segment: Int
  }
  var body: some View {
    let from = range == 0 ? nil : Date().addingTimeInterval(-Double(range) * 86400)
    let rate = NSDecimalNumber(decimal: unit.rate).doubleValue
    let sampled = TreasuryRules.trend(report.points, from: from)
    var segment = 0
    let points = sampled.compactMap { point -> DisplayPoint? in
      guard point.unknownWallets == 0 else { segment += 1; return nil }
      return DisplayPoint(id: point.id, at: point.at, amount: point.amount / rate, segment: segment)
    }
    let change: Double? = sampled.count > 1 && sampled.first?.unknownWallets == 0 && sampled.last?.unknownWallets == 0
      ? (sampled.last!.amount - sampled.first!.amount) / rate : nil
    Card {
      VStack(alignment: .leading, spacing: 4) {
        Text(title + (unit.isYuan ? " · 折合人民币" : " · 以\(unit.currency)计价") + (note.map { " · " + $0 } ?? ""))
          .font(Ink.meta).foregroundStyle(Ink.text3)
        Text(Yuan.format(report.total, in: unit)).font(Ink.figure).monospacedDigit().foregroundStyle(Ink.text)
          .lineLimit(1).minimumScaleFactor(0.5)
        if !unit.isYuan {
          Text("≈ " + Yuan.format(report.total)).font(.system(size: 13)).monospacedDigit().foregroundStyle(Ink.text3)
        }
        HStack(spacing: 6) {
          if let change {
            Text((change >= 0 ? "+" : "−") + Yuan.format(Decimal(abs(change)) * unit.rate, in: unit))
              .foregroundStyle(change >= 0 ? Ink.live : Ink.danger)
            Text(range == 0 ? "全部时间" : "近 \(range) 天").foregroundStyle(Ink.text3)
          }
          if report.unknownWallets > 0 {
            Text("· \(report.unknownWallets) 项估值未知").foregroundStyle(Ink.text3)
          }
        }.font(.system(size: 13, weight: .medium)).monospacedDigit()
      }
      if points.count > 1 {
        Chart(points) { p in
          LineMark(x: .value("时间", p.at), y: .value("估值", p.amount), series: .value("区间", p.segment))
            .foregroundStyle(Ink.text).lineStyle(StrokeStyle(lineWidth: 2)).interpolationMethod(.stepEnd)
          if p.id == points.last?.id {
            PointMark(x: .value("时间", p.at), y: .value("估值", p.amount)).foregroundStyle(Ink.text).symbolSize(36)
          }
        }
        .chartYScale(domain: .automatic(includesZero: false))
        .chartXAxis { AxisMarks(values: .automatic(desiredCount: 3)) { AxisValueLabel(format: .dateTime.month().day()).foregroundStyle(Ink.text3) } }
        .chartYAxis { AxisMarks(position: .trailing, values: .automatic(desiredCount: 3)) { AxisGridLine().foregroundStyle(Ink.line); AxisValueLabel().foregroundStyle(Ink.text3) } }
        .frame(height: 150)
      }
      HStack(spacing: 6) {
        ForEach([(30, "30天"), (90, "90天"), (365, "一年"), (0, "全部")], id: \.0) { option in
          Chip(text: option.1, selected: range == option.0) { withAnimation(.snappy) { range = option.0 } }
        }
      }
    }
  }
}

struct WalletScreen: View {
  @Environment(Studio.self) private var studio
  let walletId: String
  @State private var range = 90
  @State private var adding = false
  @State private var correcting: Record?
  @State private var form: EntityForm?
  var body: some View {
    let wallet = studio.record(walletId, in: "wallet")
    let entries = studio.all("walletEntry").filter { $0.text("walletId") == walletId }
    let visibleEntries = entries.filter { !TreasuryCostRules.isCostOnlyEntry($0) && $0.text("costSourceId").isEmpty }
    let report = TreasuryRules.report(wallets: wallet.map { [$0] } ?? [], entries: entries)
    List {
      Section {
        ValueHero(title: wallet?.title ?? "", report: report, range: $range)
          .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
      }
      Section {
        StatRow(items: [
          ("数量", Yuan.quantity(report.balances[walletId]?.quantity)),
          ("单价", wallet?.text("unitPrice", "—").ifEmpty("—") ?? "—"),
          ("汇率", wallet?.text("exchangeRate", "—").ifEmpty("—") ?? "—"),
        ]).cardRow()
      }
      Section {
        ForEach(visibleEntries.sorted { ($0.text("at"), $0.id) > ($1.text("at"), $1.id) }) { entry in
          let set = entry.text("mode") == "set"
          let negative = entry.text("quantity").hasPrefix("-")
          let change = report.entryChanges[entry.id]
          let reason = entry.text("reason")
          let timeText = Clock.parse(entry.text("at"))?.formatted(.dateTime.year().month().day().hour().minute()) ?? ""
          let rowInfo: (title: String, sub: String, figure: String, color: Color) = {
            if set, let change, let delta = change.delta {
              let afterText = Yuan.plain(change.after)
              if delta > 0 {
                let dText = Yuan.plain(delta)
                return (
                  reason.isEmpty ? "增加 \(dText) 元" : reason,
                  "\(timeText) · 余额 \(afterText) 元",
                  "+" + dText,
                  Ink.live
                )
              } else if delta < 0 {
                let dText = Yuan.plain(delta)
                let absText = Yuan.plain(-delta)
                return (
                  reason.isEmpty ? "减少 \(absText) 元" : reason,
                  "\(timeText) · 余额 \(afterText) 元",
                  dText,
                  Ink.danger
                )
              } else {
                return (
                  reason.isEmpty ? "余额未变" : reason,
                  "\(timeText) · 余额 \(afterText) 元",
                  "0",
                  Ink.text3
                )
              }
            }
            if set {
              return (
                reason.isEmpty ? "初始设为 \(entry.text("quantity")) 元" : reason,
                timeText,
                "= " + entry.text("quantity"),
                Ink.text
              )
            }
            let raw = entry.text("quantity")
            let absRaw = raw.hasPrefix("-") ? String(raw.dropFirst()) : raw
            return (
              reason.isEmpty ? (negative ? "减少 \(absRaw) 元" : "增加 \(absRaw) 元") : reason,
              timeText,
              (negative ? "" : "+") + raw,
              negative ? Ink.danger : Ink.live
            )
          }()
          HStack {
            VStack(alignment: .leading, spacing: 3) {
              Text(rowInfo.title).font(Ink.row).foregroundStyle(Ink.text).lineLimit(1)
              Text(rowInfo.sub)
                .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3).lineLimit(1)
            }
            Spacer()
            Text(rowInfo.figure)
              .font(.system(size: 15, weight: .semibold, design: .rounded)).monospacedDigit()
              .foregroundStyle(rowInfo.color)
          }.contentShape(Rectangle()).onTapGesture { correcting = entry }.cardRow()
            .swipeActions {
              Button("删除", systemImage: "trash", role: .destructive) { Task { await studio.remove(entry) } }
            }
        }
        if visibleEntries.isEmpty { Text("还没有记录变化").font(Ink.meta).foregroundStyle(Ink.text3).cardRow() }
      } header: {
        Text("流水 · 点一条可纠正").font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.text2).textCase(nil)
      }
    }
    .studioList()
    .studioScreen(wallet?.title ?? "账户")
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) {
        Button {
          if let wallet { form = EntityForm(type: "wallet", record: wallet) }
        } label: {
          Image(systemName: "slider.horizontal.3")
        }.accessibilityLabel("编辑账户")
      }
      ToolbarItem(placement: .topBarTrailing) {
        Button {
          adding = true
        } label: {
          Image(systemName: "plus")
        }.accessibilityLabel("记录变化")
      }
    }
    .sheet(isPresented: $adding) { EntrySheet(walletId: walletId, entry: nil, first: visibleEntries.isEmpty) }
    .sheet(item: $correcting) { EntrySheet(walletId: walletId, entry: $0, first: false) }
    .sheet(item: $form) { EntityFormSheet(form: $0) }
  }
}

struct EntrySheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  let walletId: String
  let entry: Record?
  let first: Bool
  @State private var mode = "delta"
  @State private var quantity = ""
  @State private var reason = ""
  @State private var at = Date()
  @State private var exactAtIso = CostMoney.isoString(Date())
  @State private var atTouched = false
  @State private var initialized = false
  private enum EntryField { case quantity, reason }
  @FocusState private var focusedField: EntryField?
  private var normalizedQuantity: String { CostMoney.normalizeSigned(quantity) }
  var valid: Bool {
    CostMoney.parseDecimal(normalizedQuantity) != nil
  }
  var body: some View {
    NavigationStack {
      VStack(alignment: .leading, spacing: 18) {
        Picker("方式", selection: $mode) {
          Text("增加 / 减少").tag("delta")
          Text("设为余额").tag("set")
        }.pickerStyle(.segmented)
        TextField(mode == "set" ? "现在的余额" : "+ 增加，- 减少", text: $quantity)
          .font(.system(size: 44, weight: .semibold, design: .rounded)).monospacedDigit()
          .keyboardType(.numbersAndPunctuation).focused($focusedField, equals: .quantity)
          .frame(maxWidth: .infinity, minHeight: 54, alignment: .leading)
          .background(Color.clear.contentShape(Rectangle()).onTapGesture { focusedField = .quantity })
        TextField("说明（可选）", text: $reason)
          .focused($focusedField, equals: .reason)
          .frame(maxWidth: .infinity, minHeight: 28, alignment: .leading)
          .padding(14)
          .studioInputBox(cornerRadius: 14, fill: Ink.raised) { focusedField = .reason }
        DatePicker("发生时间", selection: Binding(
          get: { at },
          set: { newDate in at = newDate; atTouched = true }
        ))
        Spacer()
      }.padding(20).background(Ink.card)
        .environment(\.locale, Locale(identifier: "zh_CN"))
        .navigationTitle(entry == nil ? "记录变化" : "纠正").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
          ToolbarItem(placement: .confirmationAction) {
            Button("保存") {
              var data: [String: JSONValue] = entry?.data ?? [:]
              data["walletId"] = .string(walletId)
              data["mode"] = .string(mode)
              data["quantity"] = .string(normalizedQuantity)
              data["at"] = .string(atTouched ? CostMoney.isoString(at) : exactAtIso)
              data["reason"] = reason.isEmpty ? nil : .string(reason)
              data.removeValue(forKey: "assetId")
              data.removeValue(forKey: "costKind")
              data.removeValue(forKey: "costAmount")
              data.removeValue(forKey: "costQuantity")
              data.removeValue(forKey: "costSourceId")
              Task { if await studio.save("walletEntry", data, id: entry?.id, editBase: entry) != nil { dismiss() } }
            }.fontWeight(.semibold).disabled(!valid)
          }
        }
    }.studioSheet().presentationDetents([.medium])
      .onAppear {
        guard !initialized else { return }
        initialized = true
        mode = first ? "set" : "delta"
        focusedField = .quantity
        if let entry {
          mode = entry.text("mode")
          quantity = entry.text("quantity")
          reason = entry.text("reason")
          exactAtIso = entry.text("at")
          at = Clock.parse(exactAtIso) ?? Date()
        } else {
          let now = Date()
          at = now
          exactAtIso = CostMoney.isoString(now)
        }
      }
  }
}

/// Original-currency cost summary, average-cost curve, and read-only cost history for one asset.
struct AssetCostCard: View {
  let asset: Record
  let cost: TreasuryCost
  let entries: [Record]
  let quote: Quote?
  let onCalibrate: () -> Void
  @State private var showAllHistory = false

  private struct CurvePoint: Identifiable {
    let id: String
    let at: Date
    let avg: Double
    let segment: Int
  }

  private struct HistoryItem: Identifiable {
    let id: String
    let at: Date?
    let title: String
    let subtitle: String
    let amount: String
    let badge: String?
  }

  private var curvePoints: [CurvePoint] {
    let raw = cost.points
    guard !raw.isEmpty else { return [] }
    var segment = 0
    var out: [CurvePoint] = []
    for (idx, p) in raw.enumerated() {
      let next = idx + 1 < raw.count ? raw[idx + 1] : nil
      if p.kind == .yield, let next, next.kind == .yield, next.at.prefix(10) == p.at.prefix(10) {
        continue
      }
      guard let avg = p.averageCost else {
        segment += 1
        continue
      }
      guard let date = Clock.parse(p.at) else { continue }
      out.append(CurvePoint(
        id: "\(idx)-\(p.id)",
        at: date,
        avg: NSDecimalNumber(decimal: avg).doubleValue,
        segment: segment
      ))
    }
    return out
  }

  private var historyItems: [HistoryItem] {
    let symbol = asset.text("symbol").isEmpty ? asset.title : asset.text("symbol")
    let basisAtStr = asset.text("costBasisAt")
    let basisDate = Clock.parse(basisAtStr)
    let basisQty = CostMoney.parseUnsigned(asset.text("costBasisQuantity"))
    let basisAmt = CostMoney.parseUnsigned(asset.text("costBasisAmount"))
    let hasBasis = basisDate != nil && (basisQty ?? 0) > 0 && basisAmt != nil

    var items: [HistoryItem] = []
    var yieldCount = 0
    var yieldQty = Decimal.zero
    var latestYieldDate: Date?

    let ordered = entries
      .filter { !$0.deleted && $0.text("assetId") == asset.id && $0.text("mode") == "delta" && !$0.text("costKind").isEmpty }
      .sorted { ($0.text("at"), $0.id) > ($1.text("at"), $1.id) }

    for entry in ordered {
      guard let entryDate = Clock.parse(entry.text("at")) else { continue }
      if let basisDate, hasBasis, entryDate <= basisDate { continue }
      let kind = entry.text("costKind")
      let pure = TreasuryCostRules.isCostOnlyEntry(entry)
      guard let delta = CostMoney.parseDecimal(entry.text("quantity")) else { continue }
      let q = CostMoney.parseUnsigned(entry.text("costQuantity")) ?? (pure ? 0 : abs(delta))
      guard q > 0 else { continue }

      if kind == "yield", pure, CostMoney.parseUnsigned(entry.text("costAmount")) == 0 {
        yieldCount += 1
        yieldQty += q
        if latestYieldDate == nil || entryDate > latestYieldDate! { latestYieldDate = entryDate }
        continue
      }

      if kind == "buy", pure || delta > 0, let amt = CostMoney.parseUnsigned(entry.text("costAmount")) {
        let unitAvg = CostMoney.fixed(amt / q, scale: 12)
        let reason = entry.text("reason")
        items.append(HistoryItem(
          id: entry.id,
          at: entryDate,
          title: reason.isEmpty ? (pure ? "自动定投买入" : "手动买入") : reason,
          subtitle: "+\(Yuan.quantity(q)) \(symbol) · 单价 \(CostMoney.format(unitAvg, currency: cost.currency, unitPrice: true))",
          amount: CostMoney.format(amt, currency: cost.currency),
          badge: entry.text("costSourceId").isEmpty ? nil : "自动"
        ))
      } else if kind == "sell", delta < 0 {
        let reason = entry.text("reason")
        items.append(HistoryItem(
          id: entry.id,
          at: entryDate,
          title: reason.isEmpty ? "手动卖出" : reason,
          subtitle: "−\(Yuan.quantity(q)) \(symbol) · 按原均价扣减成本",
          amount: "卖出",
          badge: nil
        ))
      }
    }

    if yieldCount > 0 {
      items.insert(HistoryItem(
        id: "yield-summary-\(asset.id)",
        at: latestYieldDate,
        title: "余币宝零成本收益（共 \(yieldCount) 笔）",
        subtitle: "+\(Yuan.quantity(yieldQty)) \(symbol) · 按 0 成本摊薄均价",
        amount: CostMoney.format(0, currency: cost.currency),
        badge: "自动"
      ), at: 0)
    }

    if hasBasis, let basisQty, let basisAmt {
      let unitAvg = CostMoney.fixed(basisAmt / basisQty, scale: 12)
      items.append(HistoryItem(
        id: "basis-\(asset.id)",
        at: basisDate,
        title: "初始 / 校准成本基线",
        subtitle: "\(Yuan.quantity(basisQty)) \(symbol) · 均价 \(CostMoney.format(unitAvg, currency: cost.currency, unitPrice: true))",
        amount: CostMoney.format(basisAmt, currency: cost.currency),
        badge: "基线"
      ))
    }

    return items
  }

  var body: some View {
    let symbol = asset.text("symbol").isEmpty ? asset.title : asset.text("symbol")
    let statusInfo: (text: String, color: Color) = {
      switch cost.status {
      case .reconciled: return ("已核对", Ink.live)
      case .unreconciled: return ("待核对", Ink.amber)
      case .none: return ("未设置", Ink.text3)
      }
    }()
    let matchingQuote = quote?.currency == cost.currency ? quote : nil
    let points = curvePoints
    let history = historyItems
    let visibleHistory = showAllHistory ? history : Array(history.prefix(6))

    Card {
      HStack(spacing: 8) {
        Image(systemName: "chart.xyaxis.line").font(.system(size: 14, weight: .medium))
          .foregroundStyle(Ink.text2).frame(width: 18)
        Text("成本与均价（\(cost.currency)）").font(Ink.title).foregroundStyle(Ink.text)
        Spacer(minLength: 8)
        Text(statusInfo.text)
          .font(.system(size: 11.5, weight: .medium))
          .foregroundStyle(statusInfo.color)
          .padding(.horizontal, 8).padding(.vertical, 3)
          .background(Ink.raised, in: Capsule())
      }

      if !cost.hasCost {
        Text("按标的本币（\(cost.currency)）记录平均成本。设置初始均价与持仓后，手动买入与自动定投将自动更新均价并绘制曲线。")
          .font(.system(size: 13)).foregroundStyle(Ink.text3)
        Button(action: onCalibrate) {
          Text("设置成本基线")
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(Ink.bg)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 10)
            .background(Ink.text, in: Capsule())
        }.buttonStyle(.plain)
      } else {
        if cost.status == .unreconciled {
          Text("成本待核对：已记录成本覆盖 \(Yuan.quantity(cost.coveredQuantity)) \(symbol)，实际持仓 \(Yuan.quantity(cost.actualQuantity)) \(symbol)（差 \(CostMoney.formatSignedQty(cost.unreconciledDelta)) \(symbol)）。请核对定投或转入记录后再校准基线，系统不会按零成本摊薄。")
            .font(.system(size: 12.5)).foregroundStyle(Ink.text2)
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Ink.amber.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }

        HStack(alignment: .firstTextBaseline, spacing: 8) {
          VStack(alignment: .leading, spacing: 2) {
            Text("当前均价（\(cost.currency)）").font(Ink.micro).foregroundStyle(Ink.text3)
            Text(cost.averageCost.map { CostMoney.format($0, currency: cost.currency, unitPrice: true) } ?? "已清仓")
              .font(Ink.figureMid).monospacedDigit().foregroundStyle(Ink.text)
              .lineLimit(1).minimumScaleFactor(0.6)
          }
          Spacer()
          if let q = matchingQuote, let qDec = CostMoney.parseUnsigned(q.price) {
            Text("现价 " + CostMoney.format(qDec, currency: q.currency, unitPrice: true))
              .font(.system(size: 12.5)).monospacedDigit().foregroundStyle(Ink.text3)
          }
        }

        Hairline()
        HStack(alignment: .top, spacing: 0) {
          costMetric("累计投入", CostMoney.format(cost.totalCost, currency: cost.currency), Ink.text)
          costMetric(
            "浮盈亏",
            CostMoney.format(cost.unrealizedPnl, currency: cost.currency, signed: true),
            cost.unrealizedPnl.map { $0 >= 0 ? Ink.live : Ink.danger } ?? Ink.text3
          )
          costMetric(
            "收益率",
            CostMoney.formatPct(cost.unrealizedReturnPct),
            cost.unrealizedReturnPct.map { $0 >= 0 ? Ink.live : Ink.danger } ?? Ink.text3
          )
        }

        Hairline()
        if cost.points.count >= 2 && !points.isEmpty {
          let segmentCounts = Dictionary(grouping: points, by: \.segment).mapValues(\.count)
          VStack(alignment: .leading, spacing: 6) {
            Text("当前均价曲线（\(cost.currency)）").font(Ink.micro).foregroundStyle(Ink.text3)
            Chart(points) { p in
              LineMark(x: .value("时间", p.at), y: .value("均价", p.avg), series: .value("区间", p.segment))
                .foregroundStyle(Ink.text).lineStyle(StrokeStyle(lineWidth: 2)).interpolationMethod(.linear)
              if p.id == points.last?.id || (segmentCounts[p.segment] ?? 0) == 1 {
                PointMark(x: .value("时间", p.at), y: .value("均价", p.avg)).foregroundStyle(Ink.text).symbolSize(34)
              }
            }
            .chartYScale(domain: .automatic(includesZero: false))
            .chartXAxis { AxisMarks(values: .automatic(desiredCount: 3)) { AxisValueLabel(format: .dateTime.month().day()).foregroundStyle(Ink.text3) } }
            .chartYAxis { AxisMarks(position: .trailing, values: .automatic(desiredCount: 3)) { AxisGridLine().foregroundStyle(Ink.line); AxisValueLabel().foregroundStyle(Ink.text3) } }
            .frame(height: 136)
          }
        } else {
          Text(cost.averageCost.map { "已记录起点均价 \(CostMoney.format($0, currency: cost.currency, unitPrice: true))，下一笔买入或定投后自动生成均价曲线。" } ?? "当前已清仓；下次买入或设置基线后重新开始记录均价曲线。")
            .font(.system(size: 12.5)).foregroundStyle(Ink.text3)
        }

        if !history.isEmpty {
          Hairline()
          VStack(spacing: 0) {
            ForEach(Array(visibleHistory.enumerated()), id: \.element.id) { idx, item in
              if idx > 0 { Hairline() }
              HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                  HStack(spacing: 5) {
                    Text(item.title).font(Ink.row).foregroundStyle(Ink.text).lineLimit(1)
                    if let badge = item.badge {
                      Text(badge)
                        .font(.system(size: 10, weight: .medium))
                        .foregroundStyle(Ink.text3)
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .background(Ink.raised, in: Capsule())
                    }
                  }
                  let dateStr = item.at.map { $0.formatted(.dateTime.month().day()) + " · " } ?? ""
                  Text(dateStr + item.subtitle)
                    .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3).lineLimit(1)
                }
                Spacer()
                Text(item.amount)
                  .font(.system(size: 14, weight: .semibold, design: .rounded))
                  .monospacedDigit().foregroundStyle(Ink.text)
              }.padding(.vertical, 8)
            }
            if history.count > 6 {
              Hairline()
              Button(showAllHistory ? "收起明细" : "查看全部成本明细（共 \(history.count) 条）") {
                showAllHistory.toggle()
              }
              .font(Ink.meta).foregroundStyle(Ink.text2)
              .frame(maxWidth: .infinity, alignment: .leading)
              .padding(.top, 8)
            }
          }
        }

        Button(action: onCalibrate) {
          Label("校准成本基线", systemImage: "slider.horizontal.3")
            .font(Ink.meta).foregroundStyle(Ink.text2)
        }.buttonStyle(.plain).padding(.top, 2)
      }
    }
  }

  private func costMetric(_ label: String, _ value: String, _ color: Color) -> some View {
    VStack(alignment: .leading, spacing: 3) {
      Text(label).font(Ink.micro).foregroundStyle(Ink.text3)
      Text(value).font(.system(size: 16, weight: .semibold, design: .rounded))
        .monospacedDigit().foregroundStyle(color).lineLimit(1).minimumScaleFactor(0.6)
    }.frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// Set, calibrate, or clear an asset's original-currency cost basis.
struct CostBasisSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  let assetId: String
  @State private var baseAsset: Record?
  @State private var unitPrice = ""
  @State private var quantity = ""
  @State private var at = Date()
  @State private var exactAtIso = CostMoney.isoString(Date())
  @State private var atTouched = false
  @State private var initialQty = ""
  @State private var initialUnitPrice = ""
  @State private var initialAmount = ""
  @State private var confirmClear = false
  @State private var saving = false
  @FocusState private var focused: Bool

  private var qtyTrim: String { quantity.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var priceTrim: String { unitPrice.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var hasExisting: Bool { !(baseAsset?.text("costBasisAt").isEmpty ?? true) }
  private var unchangedCost: Bool {
    guard hasExisting, !initialAmount.isEmpty,
          let q = CostMoney.parseUnsigned(qtyTrim),
          let iq = CostMoney.parseUnsigned(initialQty)
    else { return false }
    return q == iq && priceTrim == initialUnitPrice
  }
  private var totalAmountStr: String? {
    unchangedCost ? initialAmount : CostMoney.multiply(qtyTrim, priceTrim)
  }
  private var valid: Bool {
    guard baseAsset != nil, let q = CostMoney.parseUnsigned(qtyTrim), q > 0 else { return false }
    return CostMoney.parseUnsigned(priceTrim) != nil && totalAmountStr != nil && !saving
  }

  var body: some View {
    let asset = baseAsset ?? studio.record(assetId, in: "asset")
    let currency = asset.map(CostMoney.currency(of:)) ?? "USD"
    let symbol = asset.map { $0.text("symbol").isEmpty ? $0.title : $0.text("symbol") } ?? ""
    let report = studio.treasuryReport()
    let actualQuantity = report.assets[assetId]?.quantity ?? 0

    NavigationStack {
      Form {
        Section {
          TextField("当前平均成本（\(currency)）", text: $unitPrice)
            .font(.system(size: 32, weight: .semibold, design: .rounded)).monospacedDigit()
            .keyboardType(.decimalPad).focused($focused)
          if let totalStr = totalAmountStr, let totalDec = CostMoney.parseUnsigned(totalStr) {
            Text("折算总投入：" + CostMoney.format(totalDec, currency: currency))
              .font(.system(size: 12.5)).monospacedDigit().foregroundStyle(Ink.text3)
          }
        } header: {
          Text((asset?.title ?? "标的") + " · 平均成本（\(currency)）")
        }.listRowBackground(Ink.raised)

        Section {
          HStack {
            TextField("基准持仓数量（\(symbol)）", text: $quantity)
              .keyboardType(.decimalPad).monospacedDigit()
            if actualQuantity > 0 {
              Button("当前持仓") {
                let now = Date()
                quantity = CostMoney.plainFixed(actualQuantity, scale: 12)
                at = now
                exactAtIso = CostMoney.isoString(now)
                atTouched = false
              }
              .font(.system(size: 12.5, weight: .medium))
              .foregroundStyle(Ink.text2)
            }
          }
          DatePicker("基准时间", selection: Binding(
            get: { at },
            set: { newDate in at = newDate; atTouched = true }
          ))
        } footer: {
          Text("仅统计基准时间之后的买入、定投与零成本收益，均价严格按 \(currency) 计算。")
        }.listRowBackground(Ink.raised)

        if hasExisting, let frozen = baseAsset {
          Section {
            if confirmClear {
              Button("确认清除成本基线", role: .destructive) {
                saving = true
                var data = frozen.data
                data.removeValue(forKey: "costBasisAt")
                data.removeValue(forKey: "costBasisQuantity")
                data.removeValue(forKey: "costBasisAmount")
                Task {
                  if await studio.save("asset", data, id: frozen.id, editBase: frozen) != nil { dismiss() }
                  saving = false
                }
              }
              Button("取消", role: .cancel) { confirmClear = false }
            } else {
              Button("清除成本基线", role: .destructive) { confirmClear = true }
            }
          }.listRowBackground(Ink.raised)
        }
      }
      .scrollContentBackground(.hidden).background(Ink.card)
      .environment(\.locale, Locale(identifier: "zh_CN"))
      .navigationTitle(hasExisting ? "校准成本基线" : "设置成本基线").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("保存") {
            guard let frozen = baseAsset, let totalStr = totalAmountStr else { return }
            saving = true
            var data = frozen.data
            data["costBasisAt"] = .string(atTouched ? CostMoney.isoString(at) : exactAtIso)
            data["costBasisQuantity"] = .string(qtyTrim)
            data["costBasisAmount"] = .string(totalStr)
            Task {
              if await studio.save("asset", data, id: frozen.id, editBase: frozen) != nil { dismiss() }
              saving = false
            }
          }.fontWeight(.semibold).disabled(!valid)
        }
      }
    }.studioSheet().presentationDetents([.large])
      .onAppear {
        guard baseAsset == nil, let current = studio.record(assetId, in: "asset") else { return }
        baseAsset = current
        if !current.text("costBasisAt").isEmpty {
          let qStr = current.text("costBasisQuantity")
          let aStr = current.text("costBasisAmount")
          let uStr = CostMoney.divide(aStr, qStr)
          initialQty = qStr
          initialAmount = aStr
          initialUnitPrice = uStr
          quantity = qStr
          unitPrice = uStr
          exactAtIso = current.text("costBasisAt")
          at = Clock.parse(exactAtIso) ?? Date()
        } else {
          let now = Date()
          if actualQuantity > 0 {
            quantity = CostMoney.plainFixed(actualQuantity, scale: 12)
          }
          at = now
          exactAtIso = CostMoney.isoString(now)
        }
        focused = true
      }
  }
}

/// Edit asset name, symbol, and manual fallback price using field-level patch so concurrent cost-basis edits survive.
struct AssetEditSheet: View {
  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  let asset: Record
  @State private var name = ""
  @State private var symbol = ""
  @State private var manualPrice = ""
  @State private var confirmDelete = false
  @State private var saving = false
  @State private var initialized = false

  private var priceTrim: String { manualPrice.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var priceValid: Bool { priceTrim.isEmpty || CostMoney.parseUnsigned(priceTrim) != nil }
  private var valid: Bool { !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && priceValid && !saving }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("名称", text: $name)
          TextField("代码", text: $symbol)
          TextField("备用价格（人民币，可选）", text: $manualPrice)
            .keyboardType(.decimalPad)
          if !priceValid {
            Text("备用价格需为非负数字，最多 12 位小数")
              .font(.system(size: 12)).foregroundStyle(Ink.danger)
          }
        }.listRowBackground(Ink.raised)

        Section {
          if confirmDelete {
            Button("确认移入回收站", role: .destructive) {
              Task {
                await studio.remove(asset)
                dismiss()
              }
            }
            Button("取消", role: .cancel) { confirmDelete = false }
          } else {
            Button("移入回收站", role: .destructive) { confirmDelete = true }
          }
        }.listRowBackground(Ink.raised)
      }
      .scrollContentBackground(.hidden).background(Ink.card)
      .navigationTitle("编辑标的").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("保存") {
            saving = true
            var data = asset.data
            data["name"] = .string(name.trimmingCharacters(in: .whitespacesAndNewlines))
            let sym = symbol.trimmingCharacters(in: .whitespacesAndNewlines)
            if sym.isEmpty { data.removeValue(forKey: "symbol") } else { data["symbol"] = .string(sym) }
            if priceTrim.isEmpty { data.removeValue(forKey: "manualPrice") } else { data["manualPrice"] = .string(priceTrim) }
            Task {
              if await studio.save("asset", data, id: asset.id, editBase: asset) != nil { dismiss() }
              saving = false
            }
          }.fontWeight(.semibold).disabled(!valid)
        }
      }
    }.studioSheet().presentationDetents([.medium])
      .onAppear {
        guard !initialized else { return }
        initialized = true
        name = asset.text("name")
        symbol = asset.text("symbol")
        manualPrice = asset.text("manualPrice")
      }
  }
}
