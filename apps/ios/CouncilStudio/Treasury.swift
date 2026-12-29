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
  private static func rounded(_ value: Decimal, scale: Int) -> Decimal {
    var input = value
    var result = Decimal()
    NSDecimalRound(&result, &input, scale, .plain)
    return result
  }
  /// Yuan shown in another currency (exact Decimal formatting without Int64 overflow or negative zero).
  static func format(_ value: Decimal?, in unit: MoneyUnit) -> String {
    guard let value else { return "未知" }
    let converted = unit.isYuan || unit.rate == 0 ? value : value / unit.rate
    let n = rounded(converted, scale: 2)
    let mag = n < 0 ? -n : n
    let f = NumberFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.numberStyle = .decimal
    f.usesGroupingSeparator = true
    f.minimumFractionDigits = 2
    f.maximumFractionDigits = 2
    return (n < 0 ? "−" : "") + unit.sign + (f.string(from: NSDecimalNumber(decimal: mag)) ?? "")
  }
  /// Treasury values are in yuan with full precision; show cents.
  static func format(_ value: Decimal?) -> String {
    format(value, in: .cny)
  }
  /// Plain decimal for editing (no grouping separators).
  static func plain(_ value: Decimal) -> String { NSDecimalNumber(decimal: value).stringValue }
  static func quantity(_ value: Decimal?) -> String {
    guard let value else { return "数量未知" }
    let n = NSDecimalNumber(decimal: value)
    let f = NumberFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.numberStyle = .decimal
    f.maximumFractionDigits = 12
    return f.string(from: n) ?? n.stringValue
  }

  /// Compact display quantity for overview lists and flow rows:
  /// - Stablecoins / fiat / stocks: max 2 decimal places (trimmed trailing zeros; tiny non-zero uses 4 sig figs)
  /// - Crypto (BTC/ETH/etc.): >=100 -> 2 dec, >=1 -> 4 dec, <1 -> 4 significant fractional digits (e.g. 0.01461 BTC, 0.1019 ETH)
  /// Asset detail "总数量" and editors retain full 12-decimal `Yuan.quantity`.
  static func compactQuantity(_ value: Decimal?, asset: Record? = nil) -> String {
    guard let value else { return "数量未知" }
    if value == 0 { return "0" }
    let mag = value < 0 ? -value : value
    let kind = asset?.text("kind") ?? ""
    let isTwoDec = kind == "stock" || kind == "fiat" || (asset.map(TreasuryCostRules.isStablecoin) ?? false)

    func leadingFracZeros(_ d: Decimal) -> Int {
      guard d > 0 && d < 1 else { return 0 }
      let tenth = Decimal(sign: .plus, exponent: -1, significand: 1)
      var scaled = d
      var zeros = 0
      while scaled < tenth && zeros < 11 {
        scaled *= 10
        zeros += 1
      }
      return zeros
    }

    let scale: Int
    if isTwoDec {
      let two = rounded(mag, scale: 2)
      scale = two > 0 ? 2 : min(12, leadingFracZeros(mag) + 4)
    } else if mag >= 100 {
      scale = 2
    } else if mag >= 1 {
      scale = 4
    } else {
      scale = min(12, leadingFracZeros(mag) + 4)
    }

    let r = rounded(value, scale: scale)
    let f = NumberFormatter()
    f.locale = Locale(identifier: "en_US_POSIX")
    f.numberStyle = .decimal
    f.usesGroupingSeparator = true
    f.minimumFractionDigits = 0
    f.maximumFractionDigits = scale
    return f.string(from: NSDecimalNumber(decimal: r)) ?? quantity(r)
  }

  /// Display unit after asset quantity: numeric stock codes (e.g. 01810) show "股" so numbers never mash together.
  static func quantityUnit(for asset: Record?) -> String {
    guard let asset else { return "" }
    let sym = asset.text("symbol").trimmingCharacters(in: .whitespacesAndNewlines)
    if asset.text("kind") == "stock" && !sym.isEmpty && sym.allSatisfy(\.isNumber) {
      return "股"
    }
    return sym
  }

  /// Subtle stock ticker next to name when symbol is numeric (e.g. 小米 01810).
  static func titleCode(for asset: Record?) -> String? {
    guard let asset else { return nil }
    let sym = asset.text("symbol").trimmingCharacters(in: .whitespacesAndNewlines)
    if asset.text("kind") == "stock" && !sym.isEmpty && sym.allSatisfy(\.isNumber) {
      return sym
    }
    return nil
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

  /// Dynamic decimal cap for unit prices so sub-micro prices (e.g. $0.0000000003) never collapse to zero.
  static func unitPriceFractionDigits(for magnitude: Decimal) -> Int {
    guard magnitude > 0 && magnitude < 1 else { return 2 }
    let tenth = Decimal(sign: .plus, exponent: -1, significand: 1)
    var scaled = magnitude
    var leadingZeros = 0
    while scaled < tenth && leadingZeros < 11 {
      scaled *= 10
      leadingZeros += 1
    }
    return min(12, max(6, leadingZeros + 4))
  }

  static func format(
    _ value: Decimal?,
    currency: String,
    signed: Bool = false,
    unitPrice: Bool = false,
    empty: String = "—"
  ) -> String {
    guard let value else { return empty }
    let rawMag = value < 0 ? -value : value
    let scale = unitPrice ? unitPriceFractionDigits(for: rawMag) : 2
    var input = value
    var rounded = Decimal()
    NSDecimalRound(&rounded, &input, scale, .plain)
    let magnitude = rounded < 0 ? -rounded : rounded
    let f = NumberFormatter()
    f.numberStyle = .decimal
    f.minimumFractionDigits = 2
    f.maximumFractionDigits = scale
    let prefix = rounded < 0 ? "−" : (signed && rounded > 0 ? "+" : "")
    return prefix + sign(currency) + (f.string(from: NSDecimalNumber(decimal: magnitude)) ?? "")
  }

  static func formatRawAmount(_ raw: String, currency: String, unitPrice: Bool = false, empty: String = "—") -> String {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, let value = Decimal(string: trimmed, locale: posix) else { return empty }
    return format(value, currency: currency, unitPrice: unitPrice, empty: empty)
  }

  static func formatRate(_ raw: String, empty: String = "—") -> String {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, let value = Decimal(string: trimmed, locale: posix) else { return empty }
    let f = NumberFormatter()
    f.numberStyle = .decimal
    f.minimumFractionDigits = 0
    f.maximumFractionDigits = 6
    return f.string(from: NSDecimalNumber(decimal: value)) ?? trimmed
  }

  static func formatChangePct(_ value: Double?) -> (text: String, color: Color) {
    guard let value, value.isFinite else { return ("—", Ink.text3) }
    let normalized = abs(value) < 0.005 ? 0 : value
    if normalized == 0 { return ("0.00%", Ink.text3) }
    let prefix = normalized < 0 ? "−" : "+"
    return (prefix + String(format: "%.2f%%", abs(normalized)), normalized > 0 ? Ink.live : Ink.danger)
  }

  static func formatPct(_ value: Decimal?) -> String {
    guard let value else { return "—" }
    let d = NSDecimalNumber(decimal: value).doubleValue
    let normalized = abs(d) < 0.005 ? 0 : d
    if normalized == 0 { return "0.00%" }
    let prefix = normalized < 0 ? "−" : "+"
    return prefix + String(format: "%.2f%%", abs(normalized))
  }

  static func formatSignedQty(_ value: Decimal) -> String {
    let magnitude = value < 0 ? -value : value
    let prefix = value < 0 ? "−" : (value > 0 ? "+" : "")
    return prefix + plainFixed(magnitude)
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
func isAccount(_ wallet: Record) -> Bool { ["crypto", "stock", "bank"].contains(wallet.text("category")) }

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
      livePrices: CostMoney.livePrices(for: assets, quotes: studio.quotes),
      valuationPrices: report.assets.compactMapValues(\.price), wallets: studio.all("wallet"), now: Date()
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
      let groups = [("crypto", "加密资产", "bitcoinsign.circle"), ("stock", "股票", "chart.line.uptrend.xyaxis")]
        + (assets.contains { $0.text("kind") == "fiat" } ? [("fiat", "法币", "banknote")] : [])
      ForEach(groups, id: \.0) { kind in
        let list = assets.filter { $0.text("kind") == kind.0 }
        let valued = list.compactMap { report.assets[$0.id]?.value }
        let missing = list.contains { (report.assets[$0.id]?.quantity ?? 0) != 0 && report.assets[$0.id]?.value == nil }
        let sum = valued.reduce(Decimal(), +)
        let unit = studio.unit(of: list)
        Card(icon: kind.2, title: kind.1, meta: list.isEmpty || missing ? nil : String(format: "%.1f%%", share(sum) * 100)) {
          if list.isEmpty {
            Button { sheet = .search(kind.0) } label: {
              Label("添加第一个标的", systemImage: "plus").font(Ink.meta).foregroundStyle(Ink.text2)
                .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
            }.buttonStyle(.plain)
          } else {
            let mainText = missing && valued.isEmpty ? "估值未知" : (missing ? "已估 " : "") + Yuan.format(sum, in: unit)
            let cnyText = !unit.isYuan && !valued.isEmpty ? "≈ " + Yuan.format(sum) : nil
            ViewThatFits(in: .horizontal) {
              HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(mainText)
                  .font(Ink.figureMid).monospacedDigit().foregroundStyle(Ink.text).fixedSize(horizontal: true, vertical: false)
                if let cnyText {
                  Text(cnyText).font(.system(size: 13)).monospacedDigit().foregroundStyle(Ink.text3).fixedSize(horizontal: true, vertical: false)
                }
              }
              VStack(alignment: .leading, spacing: 2) {
                Text(mainText)
                  .font(Ink.figureMid).monospacedDigit().foregroundStyle(Ink.text)
                  .lineLimit(1).minimumScaleFactor(0.65)
                if let cnyText {
                  Text(cnyText).font(.system(size: 13)).monospacedDigit().foregroundStyle(Ink.text3)
                    .lineLimit(1).minimumScaleFactor(0.8)
                }
              }
            }
            if !missing { Meter(value: share(sum), height: 3) }
            RowList(items: list) { asset in
              NavigationLink { AssetScreen(assetId: asset.id) } label: {
                AssetRow(
                  asset: asset, total: report.assets[asset.id], quote: studio.quotes[asset.text("quoteId")],
                  cost: costs[asset.id], unit: studio.unit(of: asset),
                  wallets: report.assets[asset.id]?.byWallet.values.filter { $0 != 0 }.count ?? 0)
              }.buttonStyle(.row)
            }
          }
        }.id(kind.0)
      }
      let accounts = wallets.filter(isAccount)
      TreasuryConnectionsCard(
        isEmptyWorkspace: wallets.isEmpty && assets.isEmpty,
        onCreateManualWallet: { sheet = .account(nil) }
      )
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
            .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
        }.buttonStyle(.plain).padding(.top, accounts.isEmpty ? 0 : 6)
      }
      Text("加密与股票以标的为主体，数量是所有钱包的合计；估值变化含价格与汇率，不等同投资收益。")
        .font(.system(size: 12)).foregroundStyle(Ink.text3).padding(.horizontal, 6)
    }
    .studioScreen("国库")
    .refreshable {
      await studio.refreshQuotes()
      await studio.refreshTreasuryConnections()
    }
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
        Menu("添加银行币种") {
          ForEach(["CNY", "USD", "HKD", "EUR", "JPY", "GBP"], id: \.self) { symbol in
            Button(symbol) {
              Task {
                var values: [String: JSONValue] = ["kind": .string("fiat"), "name": .string(symbol),
                  "symbol": .string(symbol), "currency": .string(symbol), "quoteId": .string("fx:" + symbol)]
                if symbol == "CNY" { values["manualPrice"] = .string("1") }
                _ = await studio.save("asset", values)
              }
            }.disabled(assets.contains { $0.text("kind") == "fiat" && $0.text("symbol") == symbol })
          }
        }
        Button("添加股票", systemImage: "chart.line.uptrend.xyaxis") { sheet = .search("stock") }
        Button("添加加密货币", systemImage: "bitcoinsign.circle") { sheet = .search("crypto") }
        Button("添加银行卡 / 多币种账户", systemImage: "creditcard") { sheet = .bank }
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
  case search(String), account(Record?), bank, plain, holding(walletId: String?, assetId: String?, entry: Record? = nil), costBasis(assetId: String), assetEdit(Record)
  var id: String {
    switch self {
    case .search(let k): "search-" + k
    case .account(let r): "account-" + (r?.id ?? "new")
    case .bank: "bank"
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
    case .bank:
      EntityFormSheet(
        form: EntityForm(
          type: "wallet", defaults: ["category": .string("bank"), "currency": .string("CNY")],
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
    HStack(spacing: 8) {
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(Ink.row).foregroundStyle(Ink.text).lineLimit(1)
        Text(detail).font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3).lineLimit(2)
      }.frame(maxWidth: .infinity, alignment: .leading)
      HStack(spacing: 6) {
        Text(Yuan.format(value, in: unit)).font(.system(size: 15, weight: .semibold, design: .rounded)).monospacedDigit()
          .foregroundStyle(value == nil ? Ink.text3 : Ink.text)
          .lineLimit(1).minimumScaleFactor(0.8)
        Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Ink.text3)
      }.layoutPriority(1)
    }.padding(.vertical, 10).contentShape(Rectangle())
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
    HStack(spacing: 10) {
      // Letters read well as a badge (BTC, NVDA); numeric codes (01810) do not, so use the name.
      let symbol = asset.text("symbol").trimmingCharacters(in: .whitespacesAndNewlines)
      let isLatin = symbol.contains { $0.isLetter }
      let badgeText = isLatin ? String(symbol.prefix(4)).uppercased() : String(asset.title.prefix(2))
      let badgeFontSize: CGFloat = isLatin ? (badgeText.count >= 4 ? 9.5 : 10.5) : 12
      let qtyUnit = Yuan.quantityUnit(for: asset)
      let titleCode = Yuan.titleCode(for: asset)
      Text(badgeText)
        .font(.system(size: badgeFontSize, weight: .bold, design: .rounded)).foregroundStyle(Ink.text)
        .lineLimit(1).minimumScaleFactor(0.75)
        .padding(.horizontal, 4)
        .frame(width: 38, height: 38).background(Ink.raised, in: Circle())
      VStack(alignment: .leading, spacing: 2.5) {
        HStack(alignment: .center, spacing: 5) {
          Text(asset.title).font(Ink.row).foregroundStyle(Ink.text).lineLimit(1)
          if let titleCode {
            Text(titleCode)
              .font(.system(size: 11, weight: .medium)).monospacedDigit()
              .foregroundStyle(Ink.text3)
              .lineLimit(1).fixedSize(horizontal: true, vertical: false)
          }
          if wallets > 1 {
            Text("\(wallets) 钱包")
              .font(.system(size: 10, weight: .medium)).monospacedDigit()
              .foregroundStyle(Ink.text3)
              .lineLimit(1).fixedSize(horizontal: true, vertical: false)
              .padding(.horizontal, 5.5).padding(.vertical, 1.5)
              .background(Ink.raised, in: Capsule())
          }
        }
        Text(Yuan.compactQuantity(total?.quantity, asset: asset) + (qtyUnit.isEmpty ? "" : " " + qtyUnit))
          .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
          .lineLimit(1).minimumScaleFactor(0.85)
        if let cost, cost.hasCost {
          HStack(spacing: 6) {
            if let avg = cost.averageCost {
              Text("均价 " + CostMoney.format(avg, currency: cost.currency, unitPrice: true))
                .lineLimit(1).minimumScaleFactor(0.8)
            }
            if cost.status == .unreconciled {
              Text("待核对").foregroundStyle(Ink.amber).lineLimit(1).fixedSize(horizontal: true, vertical: false)
            }
          }.font(.system(size: 11.5)).monospacedDigit().foregroundStyle(Ink.text3)
        }
      }.frame(maxWidth: .infinity, alignment: .leading)
      HStack(spacing: 6) {
        VStack(alignment: .trailing, spacing: 2) {
          Text(Yuan.format(total?.value, in: unit))
            .font(.system(size: 15, weight: .semibold, design: .rounded)).monospacedDigit()
            .foregroundStyle(total?.value == nil ? Ink.text3 : Ink.text)
            .lineLimit(1).minimumScaleFactor(0.8)
          if quote?.changePercent != nil {
            let pct = CostMoney.formatChangePct(quote?.changePercent)
            Text(pct.text)
              .font(.system(size: 11.5, weight: .medium)).monospacedDigit()
              .foregroundStyle(pct.color)
              .lineLimit(1).fixedSize(horizontal: true, vertical: false)
          }
        }
        Image(systemName: "chevron.right").font(.system(size: 11, weight: .semibold)).foregroundStyle(Ink.text3)
      }.layoutPriority(1)
    }.padding(.vertical, 9).contentShape(Rectangle())
  }
}

enum AssetChartMode: String, Hashable {
  case fiat, quantity
}

/// One asset: its total, live price, and which wallets hold how much.
struct AssetScreen: View {
  @Environment(Studio.self) private var studio
  let assetId: String
  @State private var range = 90
  @State private var chartMode: AssetChartMode = .fiat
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
        livePrices: CostMoney.livePrices(for: [a], quotes: studio.quotes),
        valuationPrices: total?.price.map { [a.id: $0] } ?? [:], wallets: studio.all("wallet"), now: Date()
      )[a.id]
    }
    let wallets = studio.all("wallet")
    let holders = (total?.byWallet ?? [:]).filter { $0.value != 0 }.sorted { $0.value > $1.value }
    let others = wallets.filter { isAccount($0) && (total?.byWallet[$0.id] ?? 0) == 0 }
    let symbol = asset.map { $0.text("symbol").isEmpty ? $0.title : $0.text("symbol") } ?? ""
    let kind = asset?.text("kind") ?? ""
    let quantityModeLabel: String? = kind == "crypto" ? "币本位" : kind == "stock" ? "股数" : nil
    let priceText: String = {
      if let q = quote {
        return CostMoney.formatRawAmount(q.price, currency: q.currency, unitPrice: true, empty: "未知")
      }
      if let p = total?.price {
        return CostMoney.format(p, currency: "CNY", unitPrice: true, empty: "未知")
      }
      return "未知"
    }()
    let changeDisplay = CostMoney.formatChangePct(quote?.changePercent)

    List {
      Section {
        ValueHero(
          title: asset?.title ?? "标的", report: scoped, range: $range,
          note: asset.flatMap { studio.quoteStatus($0.text("quoteId")) } ?? "账本估值",
          unit: asset.map { studio.unit(of: $0) } ?? .cny,
          chartMode: quantityModeLabel != nil ? $chartMode : nil,
          quantityModeLabel: quantityModeLabel,
          assetSymbol: symbol,
          currentQuantity: total?.quantity,
          quantityPoints: scoped.quantityHistory[assetId])
          .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
      }
      Section {
        VStack(alignment: .leading, spacing: 12) {
          VStack(alignment: .leading, spacing: 3) {
            Text("总数量").font(Ink.micro).foregroundStyle(Ink.text3)
            Text(Yuan.quantity(total?.quantity) + (symbol.isEmpty ? "" : " " + symbol))
              .font(.system(size: 20, weight: .semibold, design: .rounded))
              .monospacedDigit().foregroundStyle(Ink.text)
              .lineLimit(1).minimumScaleFactor(0.7)
          }
          Hairline()
          HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
              Text("现价").font(Ink.micro).foregroundStyle(Ink.text3)
              Text(priceText)
                .font(.system(size: 16, weight: .semibold, design: .rounded))
                .monospacedDigit().foregroundStyle(Ink.text)
                .lineLimit(1).minimumScaleFactor(0.7)
            }.frame(maxWidth: .infinity, alignment: .leading)
            VStack(alignment: .leading, spacing: 3) {
              Text("涨跌").font(Ink.micro).foregroundStyle(Ink.text3)
              Text(changeDisplay.text)
                .font(.system(size: 16, weight: .semibold, design: .rounded))
                .monospacedDigit().foregroundStyle(changeDisplay.color)
                .lineLimit(1).minimumScaleFactor(0.75)
            }.frame(maxWidth: .infinity, alignment: .leading)
          }
        }.cardRow()
      }
      if let asset, !TreasuryCostRules.skipsCostTracking(asset), let cost {
        Section {
          AssetCostCard(asset: asset, cost: cost, quote: quote) {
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
                  .monospacedDigit().foregroundStyle(Ink.text).layoutPriority(1)
              }
              if let part { Meter(value: part, height: 3) }
              let holderUnit = Yuan.quantityUnit(for: asset)
              Text(Yuan.compactQuantity(quantity, asset: asset) + (holderUnit.isEmpty ? "" : " " + holderUnit) + (part.map { String(format: " · %.1f%%", $0 * 100) } ?? ""))
                .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
            }.frame(maxWidth: .infinity, alignment: .leading).multilineTextAlignment(.leading).contentShape(Rectangle())
          }.buttonStyle(.plain).cardRow()
        }
        if !others.isEmpty || holders.isEmpty {
          Menu {
            ForEach(others) { wallet in Button(wallet.title) { sheet = .holding(walletId: wallet.id, assetId: assetId) } }
            Button("新的交易所 / 钱包…", systemImage: "plus") { sheet = .account(nil) }
          } label: {
            Label("在钱包中添加", systemImage: "plus").font(Ink.meta).foregroundStyle(Ink.text2)
              .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
          }.cardRow()
        }
      } header: {
        Text("来自哪些钱包").font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.text2).textCase(nil)
      }
      if let asset, asset.text("kind") != "fiat", let cost {
        AssetFlowAndEarnSection(
          asset: asset,
          cost: cost,
          entries: entries,
          changes: scoped.entryChanges,
          assetPriceCny: total?.price,
          quote: quote,
          wallets: wallets
        ) {
          sheet = .holding(walletId: $0.text("walletId"), assetId: assetId, entry: $0)
        }
      } else {
        FlowSection(
          entries: entries,
          changes: scoped.entryChanges,
          unit: { _ in symbol },
          costCurrency: { _ in asset.map(CostMoney.currency(of:)) ?? "USD" },
          isStablecoin: { _ in asset.map(TreasuryCostRules.isStablecoin) ?? false },
          fallbackPriceCny: { _ in total?.price },
          label: { entry in wallets.first { $0.id == entry.text("walletId") }?.title ?? "钱包" }
        ) {
          sheet = .holding(walletId: $0.text("walletId"), assetId: assetId, entry: $0)
        }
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
          let u = Yuan.quantityUnit(for: asset)
          let code = Yuan.titleCode(for: asset)
          Button { sheet = .holding(walletId: walletId, assetId: asset.id) } label: {
            TreasuryRow(
              title: code.map { "\(asset.title) \($0)" } ?? asset.title,
              detail: Yuan.compactQuantity(quantity, asset: asset) + (u.isEmpty ? "" : " " + u),
              value: scoped.assets[asset.id]?.price.map { quantity * $0 }, unit: studio.unit(of: asset))
          }.buttonStyle(.plain).cardRow()
        }
        Button { sheet = .holding(walletId: walletId, assetId: nil) } label: {
          Label("设定一个标的的数量", systemImage: "plus").font(Ink.meta).foregroundStyle(Ink.text2)
            .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
        }.buttonStyle(.plain).cardRow()
      } header: {
        Text("持仓 · 点一项可调整").font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.text2).textCase(nil)
      }
      FlowSection(
        entries: entries,
        changes: scoped.entryChanges,
        unit: { studio.record($0.text("assetId"), in: "asset")?.text("symbol") ?? "" },
        costCurrency: { studio.record($0.text("assetId"), in: "asset").map(CostMoney.currency(of:)) ?? "USD" },
        isStablecoin: { studio.record($0.text("assetId"), in: "asset").map(TreasuryCostRules.isStablecoin) ?? false },
        fallbackPriceCny: { scoped.assets[$0.text("assetId")]?.price },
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

/// Presentation helper matching Web's micro-sync filter (< ¥1 CNY automated holding `set` snapshots).
private func isMicroSyncFlowEntry(
  _ entry: Record,
  change: TreasuryEntryChange?,
  fallbackPriceCny: Decimal?
) -> Bool {
  guard entry.text("mode") == "set", !entry.text("assetId").isEmpty else { return false }
  guard let change, let prev = change.previous, prev != 0, change.after != 0, let delta = change.delta else {
    return false
  }
  let reason = entry.text("reason").trimmingCharacters(in: .whitespacesAndNewlines)
  guard reason.isEmpty || reason == "自动同步" else { return false }
  let price = CostMoney.parseUnsigned(entry.text("unitPrice")) ?? fallbackPriceCny
  guard let price, price > 0 else { return false }
  let absDelta = delta < 0 ? -delta : delta
  return absDelta * price < 1
}

private func formatFlowStamp(_ iso: String) -> String {
  guard let date = Clock.parse(iso) else { return "" }
  let cal = CalendarDays.calendar
  let curYear = cal.component(.year, from: Date())
  let comps = cal.dateComponents([.year, .month, .day, .hour, .minute], from: date)
  let y = comps.year ?? curYear
  let m = comps.month ?? 1
  let d = comps.day ?? 1
  let datePart = y != curYear
    ? String(format: "%04d/%02d/%02d", y, m, d)
    : String(format: "%02d/%02d", m, d)
  return String(format: "%@ %02d:%02d", datePart, comps.hour ?? 0, comps.minute ?? 0)
}

struct FlowSection: View {
  @Environment(Studio.self) private var studio
  @State private var flowLimit = 100
  @State private var showMicroSync = false
  let entries: [Record]
  let changes: [String: TreasuryEntryChange]
  let unit: (Record) -> String
  var costCurrency: (Record) -> String = { _ in "USD" }
  var isStablecoin: (Record) -> Bool = { _ in false }
  var fallbackPriceCny: (Record) -> Decimal? = { _ in nil }
  let label: (Record) -> String
  let open: (Record) -> Void
  var body: some View {
    let rawVisible = entries.filter { !TreasuryCostRules.isCostOnlyEntry($0) && $0.text("costSourceId").isEmpty }
    let foldedCount = rawVisible.filter {
      isMicroSyncFlowEntry($0, change: changes[$0.id], fallbackPriceCny: fallbackPriceCny($0))
    }.count
    let visible = showMicroSync ? rawVisible : rawVisible.filter {
      !isMicroSyncFlowEntry($0, change: changes[$0.id], fallbackPriceCny: fallbackPriceCny($0))
    }
    let ordered = visible.sorted { ($0.text("at"), $0.id) > ($1.text("at"), $1.id) }
    Section {
      ForEach(ordered.prefix(flowLimit)) { entry in
        let set = entry.text("mode") == "set"
        let negative = entry.text("quantity").hasPrefix("-")
        let change = changes[entry.id]
        let timeText = formatFlowStamp(entry.text("at"))
        let u = unit(entry)
        let unitSuffix = u.isEmpty ? "" : " " + u
        let costSuffix: String = {
          guard !isStablecoin(entry) && entry.text("mode") == "delta" else { return "" }
          let kind = entry.text("costKind")
          if kind == "buy", let amt = CostMoney.parseUnsigned(entry.text("costAmount")) {
            return " · 买入成本 " + CostMoney.format(amt, currency: costCurrency(entry))
          }
          if kind == "yield" { return " · 零成本收益" }
          if kind == "sell" {
            guard let amount = CostMoney.parseUnsigned(entry.text("costAmount")) else { return " · 未记卖出实收" }
            return " · 卖出实收 " + CostMoney.format(amount, currency: costCurrency(entry))
          }
          return ""
        }()
        let entryAsset = studio.record(entry.text("assetId"), in: "asset")
        let amountDisplay: (text: String, color: Color, sub: String) = {
          if set, let change, let delta = change.delta {
            let afterText = Yuan.compactQuantity(change.after, asset: entryAsset)
            if delta > 0 {
              return ("+" + Yuan.compactQuantity(delta, asset: entryAsset), Ink.live, "\(timeText) · 余额 \(afterText)\(unitSuffix)")
            } else if delta < 0 {
              return ("−" + Yuan.compactQuantity(-delta, asset: entryAsset), Ink.danger, "\(timeText) · 余额 \(afterText)\(unitSuffix)")
            } else {
              return ("0", Ink.text3, "\(timeText) · 余额未变（\(afterText)\(unitSuffix)）")
            }
          }
          if set {
            let formatted = CostMoney.parseDecimal(entry.text("quantity")).map { Yuan.compactQuantity($0, asset: entryAsset) } ?? entry.text("quantity")
            return ("= " + formatted, Ink.text, "\(timeText) · 初始设定")
          }
          let absQty = CostMoney.parseDecimal(entry.text("quantity")).map { abs($0) }
          let qtyText = absQty.map { Yuan.compactQuantity($0, asset: entryAsset) } ?? (negative ? String(entry.text("quantity").dropFirst()) : entry.text("quantity"))
          return ((negative ? "−" : "+") + qtyText, negative ? Ink.danger : Ink.live, timeText + costSuffix)
        }()
        VStack(alignment: .leading, spacing: 4) {
          HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(label(entry) + (entry.text("reason").isEmpty ? "" : " · " + entry.text("reason")))
              .font(Ink.row).foregroundStyle(Ink.text).lineLimit(1)
            Spacer(minLength: 8)
            Text(amountDisplay.text)
              .font(.system(size: 15, weight: .semibold, design: .rounded)).monospacedDigit()
              .foregroundStyle(amountDisplay.color)
              .lineLimit(1).minimumScaleFactor(0.75).layoutPriority(1)
          }
          Text(amountDisplay.sub)
            .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
            .fixedSize(horizontal: false, vertical: true)
        }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle()).onTapGesture { open(entry) }.cardRow()
          .swipeActions {
            Button(entry.text("transferPeerId").isEmpty ? "删除" : "撤销关联的两笔流水", systemImage: "trash", role: .destructive) { Task { await studio.remove(entry) } }
          }
      }
      if ordered.count > flowLimit {
        Button { flowLimit += 100 } label: {
          Text("查看更多流水").font(Ink.meta).foregroundStyle(Ink.text2)
            .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
        }.buttonStyle(.plain).cardRow()
      }
      if foldedCount > 0 {
        Button {
          withAnimation(.snappy) { showMicroSync.toggle() }
        } label: {
          Text(showMicroSync ? "收起微额自动同步快照（< ¥1）" : "已折叠 \(foldedCount) 条微额自动同步快照（< ¥1）· 点击查看")
            .font(Ink.meta).foregroundStyle(Ink.text2)
            .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
        }.buttonStyle(.plain).cardRow()
      }
      if visible.isEmpty && foldedCount == 0 {
        Text("还没有记录").font(Ink.meta).foregroundStyle(Ink.text3).cardRow()
      }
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
  @State private var recordSell = true
  @State private var sellAmount = ""
  @State private var supplement: Bool?
  private var onlyCost: Bool {
    let automatic = walletId.flatMap { studio.record($0, in: "wallet") }?.text("syncAccount").isEmpty == false
    return entry == nil && (showBuyCost || (showSellCost && recordSell)) && (supplement ?? automatic)
  }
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
  private var selectedAssetRecord: Record? {
    assetId.flatMap { studio.record($0, in: "asset") }
  }
  private var showCostFields: Bool {
    !(selectedAssetRecord.map(TreasuryCostRules.skipsCostTracking) ?? false)
  }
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
      && (!onlyCost || !showBuyCost || buyTotalStr != nil)
      && (!showSellCost || !recordSell || sellAmount.isEmpty || CostMoney.parseUnsigned(sellAmount) != nil)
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
          if let current { Text("当前 " + Yuan.quantity(current)).font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3) }
          TextField("说明（可选）", text: $reason)
          DatePicker("发生时间", selection: Binding(
            get: { at },
            set: { newDate in at = newDate; atTouched = true }
          ))
        }.listRowBackground(Ink.raised)
        if showBuyCost {
          Section {
            TextField("买入均价（\(currency)，可选）", text: $buyPrice)
              .keyboardType(.decimalPad).monospacedDigit()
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
        if entry == nil && (showBuyCost || (showSellCost && recordSell)) {
          Section {
            Toggle("余额已同步，只补成本", isOn: Binding(get: { onlyCost }, set: { supplement = $0 }))
          } footer: {
            Text("请核对成交时间，避免重复补记已自动采集的成交。")
          }.listRowBackground(Ink.raised)
        }
        if showSellCost {
          Section {
            Toggle("按卖出扣减成本", isOn: $recordSell)
            if recordSell {
              TextField("扣费后实收（\(currency)，可选）", text: $sellAmount).keyboardType(.decimalPad).monospacedDigit()
            }
          } footer: {
            Text("开启后按原均价同比例扣减成本；如仅钱包间划转请保持关闭。")
          }.listRowBackground(Ink.raised)
        }
      }
      .scrollContentBackground(.hidden).background(Ink.card)
      .scrollDismissesKeyboard(.interactively)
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
            if entry == nil, !atTouched, let price = report.assets[assetId]?.price {
              data["unitPrice"] = .string(CostMoney.plainFixed(price, scale: 12))
              data["exchangeRate"] = .string("1")
            } else if entry != nil && assetId != initialAssetIdVal {
              data.removeValue(forKey: "unitPrice")
              data.removeValue(forKey: "exchangeRate")
            }
            let preserveOriginal = mode == "delta" && sameEntryQty && assetId == initialAssetIdVal &&
              ((initialCostKind == "yield" && trimmedBuyPrice.isEmpty) || (initialCostKind == "sell" && recordSell && sellAmount == entry?.text("costAmount")))
            if showCostFields && !preserveOriginal {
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
                if !sellAmount.isEmpty { data["costAmount"] = .string(sellAmount) }
                if preserveCostQuantity && initialCostKind == "sell" {
                  data["costQuantity"] = .string(initialCostQuantity)
                }
              }
            } else {
              let keepHiddenCost =
                entry != nil && mode == "delta" && assetId == initialAssetIdVal && sameEntryQty && (
                  (initialCostKind == "buy" && (parsedQty ?? 0) > 0 && !initialCostAmount.isEmpty) ||
                  (initialCostKind == "yield" && (parsedQty ?? 0) > 0) ||
                  (initialCostKind == "sell" && (parsedQty ?? 0) < 0)
                )
              if !keepHiddenCost {
                data.removeValue(forKey: "costKind")
                data.removeValue(forKey: "costAmount")
                data.removeValue(forKey: "costQuantity")
                data.removeValue(forKey: "costSourceId")
              }
            }
            if onlyCost, let parsedQty {
              data["quantity"] = .string("0")
              data["costQuantity"] = .string(CostMoney.plainFixed(abs(parsedQty), scale: 12))
              data.removeValue(forKey: "unitPrice")
              data.removeValue(forKey: "exchangeRate")
            }
            Task {
              if await studio.save("walletEntry", data, id: entry?.id, editBase: entry) != nil { dismiss() }
            }
          }.fontWeight(.semibold).disabled(!valid)
        }
      }
    }.studioSheet().presentationDetents([.large])
      .onChange(of: walletId) { _, _ in supplement = nil }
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
          if recordSell { sellAmount = entry.text("costAmount") }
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
            Button(busy ? "…" : "搜索", action: search)
              .buttonStyle(.borderless)
              .disabled(busy || query.trimmingCharacters(in: .whitespaces).isEmpty)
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
      .scrollDismissesKeyboard(.interactively)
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
  var chartMode: Binding<AssetChartMode>? = nil
  var quantityModeLabel: String? = nil
  var assetSymbol: String? = nil
  var currentQuantity: Decimal? = nil
  var quantityPoints: [TreasuryQuantityPoint]? = nil
  private struct DisplayPoint: Identifiable {
    let id: String
    let at: Date
    let amount: Double
    let segment: Int
  }
  var body: some View {
    let from = range == 0 ? nil : Date().addingTimeInterval(-Double(range) * 86400)
    let isQuantityMode = quantityModeLabel != nil && chartMode?.wrappedValue == .quantity
    let symbol = assetSymbol ?? ""
    let rate = 1.0 // 历史点按当时人民币价格显示
    let sampled = TreasuryRules.trend(report.points, from: from)
    var segment = 0
    let points = sampled.compactMap { point -> DisplayPoint? in
      guard point.unknownWallets == 0 else { segment += 1; return nil }
      return DisplayPoint(id: point.id, at: point.at, amount: point.amount / rate, segment: segment)
    }
    let change: Double? = sampled.count > 1 && sampled.first?.unknownWallets == 0 && sampled.last?.unknownWallets == 0
      ? (sampled.last!.amount - sampled.first!.amount) / rate : nil
    let rawQuantityPoints = quantityPoints ?? []
    let sampledQtyPoints: [TreasuryPoint] = {
      guard !rawQuantityPoints.isEmpty else { return [] }
      let mapped = rawQuantityPoints.map {
        TreasuryPoint(id: $0.id, at: $0.at, amount: NSDecimalNumber(decimal: $0.quantity).doubleValue, unknownWallets: 0)
      }
      return TreasuryRules.trend(mapped, from: from)
    }()
    let qtyChange: Decimal? = {
      guard rawQuantityPoints.count > 1, let lastQty = rawQuantityPoints.last?.quantity else { return nil }
      if let from {
        let opening = rawQuantityPoints.last(where: { $0.at <= from }) ?? rawQuantityPoints.first(where: { $0.at >= from })
        guard let opening, sampledQtyPoints.count > 1 else { return nil }
        return lastQty - opening.quantity
      }
      guard let firstQty = rawQuantityPoints.first?.quantity else { return nil }
      return lastQty - firstQty
    }()
    let rangeLabel = range == 0 ? "全部时间" : "近\u{00A0}\(range)\u{00A0}天"

    Card {
      if let chartMode, let modeLabel = quantityModeLabel {
        Picker("视图口径", selection: chartMode) {
          Text("法币").tag(AssetChartMode.fiat)
          Text(modeLabel).tag(AssetChartMode.quantity)
        }
        .pickerStyle(.segmented)
      }

      if isQuantityMode {
        VStack(alignment: .leading, spacing: 4) {
          Text("\(title) · \(quantityModeLabel ?? "币本位")" + (symbol.isEmpty ? "" : "（\(symbol)）"))
            .font(Ink.meta).foregroundStyle(Ink.text3)
          Text(Yuan.quantity(currentQuantity) + (symbol.isEmpty ? "" : " " + symbol))
            .font(Ink.figure).monospacedDigit().foregroundStyle(Ink.text)
            .lineLimit(1).minimumScaleFactor(0.5)
          if let qtyChange {
            let prefix = qtyChange > 0 ? "+" : (qtyChange < 0 ? "−" : "")
            let color = qtyChange > 0 ? Ink.live : (qtyChange < 0 ? Ink.danger : Ink.text3)
            (
              Text(prefix + Yuan.quantity(qtyChange < 0 ? -qtyChange : qtyChange) + (symbol.isEmpty ? "" : " " + symbol))
                .foregroundStyle(color)
              + Text("  \(rangeLabel) · 纯数量变化").foregroundStyle(Ink.text3)
            ).font(.system(size: 13, weight: .medium)).monospacedDigit()
          } else {
            Text("纯持仓数量（不含价格与汇率波动）")
              .font(.system(size: 12.5)).foregroundStyle(Ink.text3)
          }
        }
        if sampledQtyPoints.count > 1 {
          VStack(alignment: .leading, spacing: 6) {
            HStack {
              Text("\(title) · 数量历史").font(Ink.micro).foregroundStyle(Ink.text3)
              Spacer()
              if !symbol.isEmpty {
                Text("单位：\(symbol)").font(Ink.micro).foregroundStyle(Ink.text3)
              }
            }
            Chart(sampledQtyPoints) { p in
              LineMark(x: .value("时间", p.at), y: .value("数量", p.amount))
                .foregroundStyle(Ink.text).lineStyle(StrokeStyle(lineWidth: 2)).interpolationMethod(.stepEnd)
              if p.id == sampledQtyPoints.last?.id {
                PointMark(x: .value("时间", p.at), y: .value("数量", p.amount))
                  .foregroundStyle(Ink.text).symbolSize(36)
              }
            }
            .chartYScale(domain: .automatic(includesZero: false))
            .chartXAxis { AxisMarks(values: .automatic(desiredCount: 3)) { AxisValueLabel(format: .dateTime.month().day()).foregroundStyle(Ink.text3) } }
            .chartYAxis { AxisMarks(position: .trailing, values: .automatic(desiredCount: 3)) { AxisGridLine().foregroundStyle(Ink.line); AxisValueLabel().foregroundStyle(Ink.text3) } }
            .frame(height: 150)
          }
        } else {
          VStack(alignment: .leading, spacing: 4) {
            Text("\(title) · 数量历史" + (symbol.isEmpty ? "" : "（\(symbol)）"))
              .font(Ink.micro).foregroundStyle(Ink.text3)
            Text("当前时间范围内暂无足够的历史数量点位。")
              .font(.system(size: 12.5)).foregroundStyle(Ink.text3)
              .padding(12)
              .frame(maxWidth: .infinity, alignment: .leading)
              .background(Ink.raised, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
          }
        }
      } else {
        VStack(alignment: .leading, spacing: 4) {
          Text(title + (unit.isYuan ? " · 折合人民币" : " · 以\(unit.currency)计价") + (note.map { " · " + $0 } ?? ""))
            .font(Ink.meta).foregroundStyle(Ink.text3)
          Text((report.unknownWallets > 0 && report.total != nil ? "已估 " : "") + Yuan.format(report.total, in: unit))
            .font(Ink.figure).monospacedDigit().foregroundStyle(Ink.text)
            .lineLimit(1).minimumScaleFactor(0.5)
          if !unit.isYuan && report.total != nil {
            Text("≈ " + Yuan.format(report.total) + " CNY").font(.system(size: 13)).monospacedDigit().foregroundStyle(Ink.text3)
          }
          if change != nil || report.unknownWallets > 0 {
            let deltaBlock: Text = {
              var out = Text("")
              if let change {
                var raw = Decimal(change)
                var rounded = Decimal()
                NSDecimalRound(&rounded, &raw, 2, .plain)
                let prefix = rounded > 0 ? "+" : (rounded < 0 ? "−" : "")
                let color = rounded > 0 ? Ink.live : (rounded < 0 ? Ink.danger : Ink.text3)
                let mag = rounded < 0 ? -rounded : rounded
                out = Text(prefix + Yuan.format(mag) + (unit.isYuan ? "" : " CNY")).foregroundStyle(color)
                  + Text("  " + (unit.isYuan ? rangeLabel : "\(rangeLabel)（按历史人民币）")).foregroundStyle(Ink.text3)
              }
              if report.unknownWallets > 0 {
                out = out + Text((change == nil ? "" : " · ") + "\(report.unknownWallets)\u{00A0}项估值未知").foregroundStyle(Ink.text3)
              }
              return out
            }()
            deltaBlock.font(.system(size: 13, weight: .medium)).monospacedDigit()
          }
        }
        if points.count > 1 {
          VStack(alignment: .leading, spacing: 6) {
            HStack {
              Text(unit.isYuan ? "历史估值曲线（CNY）" : "历史估值曲线（CNY · 按历史人民币价格）")
                .font(Ink.micro).foregroundStyle(Ink.text3)
              Spacer()
              Text("单位：CNY").font(Ink.micro).foregroundStyle(Ink.text3)
            }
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
        }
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
    let report = TreasuryRules.report(wallets: wallet.map { [$0] } ?? [], entries: entries, now: Date())
    let walletCurrency = wallet.map { $0.text("currency").isEmpty ? "CNY" : $0.text("currency") } ?? "CNY"
    let unitPriceText = wallet.map { CostMoney.formatRawAmount($0.text("unitPrice"), currency: walletCurrency, unitPrice: true) } ?? "—"
    let exchangeRateText = wallet.map { CostMoney.formatRate($0.text("exchangeRate")) } ?? "—"
    List {
      Section {
        ValueHero(title: wallet?.title ?? "", report: report, range: $range)
          .listRowBackground(Color.clear).listRowInsets(EdgeInsets())
      }
      Section {
        StatRow(items: [
          ("数量", Yuan.quantity(report.balances[walletId]?.quantity)),
          ("单价", unitPriceText),
          ("汇率", exchangeRateText),
        ]).cardRow()
      }
      Section {
        ForEach(visibleEntries.sorted { ($0.text("at"), $0.id) > ($1.text("at"), $1.id) }) { entry in
          let set = entry.text("mode") == "set"
          let negative = entry.text("quantity").hasPrefix("-")
          let change = report.entryChanges[entry.id]
          let reason = entry.text("reason")
          let timeText = formatFlowStamp(entry.text("at"))
          let rowInfo: (title: String, sub: String, figure: String, color: Color) = {
            if set, let change, let delta = change.delta {
              let afterText = Yuan.quantity(change.after)
              if delta > 0 {
                let dText = Yuan.quantity(delta)
                return (
                  reason.isEmpty ? "增加 \(dText) 元" : reason,
                  "\(timeText) · 余额 \(afterText) 元",
                  "+" + dText,
                  Ink.live
                )
              } else if delta < 0 {
                let absText = Yuan.quantity(-delta)
                return (
                  reason.isEmpty ? "减少 \(absText) 元" : reason,
                  "\(timeText) · 余额 \(afterText) 元",
                  "−" + absText,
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
              let formatted = CostMoney.parseDecimal(entry.text("quantity")).map { Yuan.quantity($0) } ?? entry.text("quantity")
              return (
                reason.isEmpty ? "初始设为 \(formatted) 元" : reason,
                timeText,
                "= " + formatted,
                Ink.text
              )
            }
            let raw = entry.text("quantity")
            let absQty = CostMoney.parseDecimal(raw).map { abs($0) }
            let absText = absQty.map { Yuan.quantity($0) } ?? (raw.hasPrefix("-") ? String(raw.dropFirst()) : raw)
            return (
              reason.isEmpty ? (negative ? "减少 \(absText) 元" : "增加 \(absText) 元") : reason,
              timeText,
              (negative ? "−" : "+") + absText,
              negative ? Ink.danger : Ink.live
            )
          }()
          VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
              Text(rowInfo.title).font(Ink.row).foregroundStyle(Ink.text).lineLimit(1)
              Spacer(minLength: 8)
              Text(rowInfo.figure)
                .font(.system(size: 15, weight: .semibold, design: .rounded)).monospacedDigit()
                .foregroundStyle(rowInfo.color)
                .lineLimit(1).minimumScaleFactor(0.8).layoutPriority(1)
            }
            Text(rowInfo.sub)
              .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
              .fixedSize(horizontal: false, vertical: true)
          }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle()).onTapGesture { correcting = entry }.cardRow()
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
      ScrollView {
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
        }.padding(20)
      }
      .scrollDismissesKeyboard(.interactively)
      .background(Ink.card)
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
    }.studioSheet().presentationDetents([.medium, .large])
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

/// Original-currency cost summary and average-cost curve for one asset.
struct AssetCostCard: View {
  let asset: Record
  let cost: TreasuryCost
  let quote: Quote?
  let onCalibrate: () -> Void
  @State private var showGuide = false

  private struct CurvePoint: Identifiable {
    let id: String
    let at: Date
    let avg: Double
    let segment: Int
  }

  private var isZeroBasis: Bool {
    cost.hasBasis && CostMoney.parseUnsigned(asset.text("costBasisQuantity")) == 0
  }

  private var curvePoints: [CurvePoint] {
    let raw = cost.points
    guard !raw.isEmpty else { return [] }
    var segment = 0
    var out: [CurvePoint] = []
    for (idx, p) in raw.enumerated() {
      let next = idx + 1 < raw.count ? raw[idx + 1] : nil
      guard let date = Clock.parse(p.at) else { continue }
      if p.kind == .yield, let next, next.kind == .yield,
         let following = Clock.parse(next.at), CalendarDays.calendar.isDate(date, inSameDayAs: following) {
        continue
      }
      guard let avg = p.averageCost else {
        segment += 1
        continue
      }
      out.append(CurvePoint(
        id: "\(idx)-\(p.id)",
        at: date,
        avg: NSDecimalNumber(decimal: avg).doubleValue,
        segment: segment
      ))
    }
    return out
  }

  private var basisSummaryText: String? {
    guard cost.hasBasis,
          let basisQty = CostMoney.parseUnsigned(asset.text("costBasisQuantity")),
          let basisAmt = CostMoney.parseUnsigned(asset.text("costBasisAmount"))
    else { return nil }
    let symbol = asset.text("symbol").isEmpty ? asset.title : asset.text("symbol")
    let when = formatFlowStamp(asset.text("costBasisAt"))
    if basisQty == 0 {
      return "空仓起算点：\(when) · 从 0 \(symbol) 起算（含该时刻及之后买入与收益）"
    }
    let unitAvg = CostMoney.fixed(basisAmt / basisQty, scale: 12)
    return "起算基线：\(when) · \(Yuan.quantity(basisQty)) \(symbol) · 均价 \(CostMoney.format(unitAvg, currency: cost.currency, unitPrice: true))"
  }

  static func isStablecoinYieldEntry(_ entry: Record, assetId: String) -> Bool {
    !entry.deleted && entry.text("assetId") == assetId && entry.text("costKind") == "yield" &&
      !entry.text("costSourceId").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
      TreasuryCostRules.isCostOnlyEntry(entry) &&
      CostMoney.parseUnsigned(entry.text("costAmount")) == 0 &&
      (CostMoney.parseUnsigned(entry.text("costQuantity")) ?? 0) > 0 &&
      Clock.parse(entry.text("at")) != nil
  }

  var body: some View {
    let symbol = asset.text("symbol").isEmpty ? asset.title : asset.text("symbol")
    let statusInfo: (text: String, color: Color) = {
      switch cost.status {
      case .reconciled: return ("数量相符", Ink.live)
      case .unreconciled: return ("待核对", Ink.amber)
      case .none: return ("未设置", Ink.text3)
      }
    }()
    let matchingQuote = quote?.currency == cost.currency ? quote : nil
    let points = curvePoints

    let waitingFirstBuy = isZeroBasis && cost.coveredQuantity == 0 && cost.points.count <= 1
    let showCoveredPnl = cost.status == .unreconciled && !cost.oversold && cost.coveredQuantity > 0
    let displayedPnl = showCoveredPnl ? cost.coveredUnrealizedPnl : cost.unrealizedPnl
    let displayedReturnPct = showCoveredPnl ? cost.coveredUnrealizedReturnPct : cost.unrealizedReturnPct
    let averageText = cost.averageCost.map { CostMoney.format($0, currency: cost.currency, unitPrice: true) }
      ?? (waitingFirstBuy ? "待首笔买入" : "已清仓")
    let liveQuoteText: String? = matchingQuote.flatMap { q in
      let formatted = CostMoney.formatRawAmount(q.price, currency: q.currency, unitPrice: true, empty: "")
      return formatted.isEmpty ? nil : "现价 " + formatted
    }

    Card {
      HStack(spacing: 8) {
        Image(systemName: "chart.xyaxis.line").font(.system(size: 14, weight: .medium))
          .foregroundStyle(Ink.text2).frame(width: 18)
        Text("成本与均价（\(cost.currency)）").font(Ink.title).foregroundStyle(Ink.text)
        Spacer(minLength: 8)
        Button { showGuide = true } label: {
          Image(systemName: "questionmark.circle")
            .font(.system(size: 15, weight: .regular))
            .foregroundStyle(Ink.text2)
            .frame(width: 36, height: 36).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("自动化记均价说明")
        Text(statusInfo.text)
          .font(.system(size: 11.5, weight: .medium))
          .foregroundStyle(statusInfo.color)
          .lineLimit(1).fixedSize(horizontal: true, vertical: false)
          .padding(.horizontal, 8).padding(.vertical, 3)
          .background(Ink.raised, in: Capsule())
      }

      if !cost.hasCost {
        Text("按标的本币（\(cost.currency)）记录平均成本。设置起算基线后，仅统计起算点之后的定投买入与余币宝生息，不会混入历史旧账。")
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
          let alertText: String = {
            if !cost.oversold && cost.unreconciledDelta == 0 {
              return "持仓数量相符，交易所仍有未核对的交易或费用。请等下一次完整核对。"
            }
            if cost.oversold {
              return "成本待核对：已记录卖出数量超过当前持仓，已暂停展示浮盈亏，请核对买卖记录后校准基线。"
            }
            let tail = showCoveredPnl
              ? "下方浮盈亏按已覆盖持仓计算；若为漏记现货买卖或跨钱包变动，请补记或校准基线。"
              : "请核对定投或转入记录后再校准基线，系统不会按零成本摊薄。"
            return "成本待核对：已记录成本覆盖 \(CostMoney.plainFixed(cost.coveredQuantity)) \(symbol)，实际持仓 \(CostMoney.plainFixed(cost.actualQuantity)) \(symbol)（差 \(CostMoney.formatSignedQty(cost.unreconciledDelta)) \(symbol)）。\(tail)"
          }()
          Text(alertText)
            .font(.system(size: 12.5)).monospacedDigit().foregroundStyle(Ink.text2)
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Ink.amber.opacity(0.12), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        }

        ViewThatFits(in: .horizontal) {
          HStack(alignment: .lastTextBaseline, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
              Text("当前均价（\(cost.currency)）").font(Ink.micro).foregroundStyle(Ink.text3)
              Text(averageText)
                .font(Ink.figureMid).monospacedDigit().foregroundStyle(Ink.text)
                .fixedSize(horizontal: true, vertical: false)
            }
            Spacer(minLength: 8)
            if let liveQuoteText {
              Text(liveQuoteText)
                .font(.system(size: 12.5)).monospacedDigit().foregroundStyle(Ink.text3)
                .fixedSize(horizontal: true, vertical: false)
            }
          }
          VStack(alignment: .leading, spacing: 4) {
            Text("当前均价（\(cost.currency)）").font(Ink.micro).foregroundStyle(Ink.text3)
            Text(averageText)
              .font(Ink.figureMid).monospacedDigit().foregroundStyle(Ink.text)
              .lineLimit(1).minimumScaleFactor(0.65)
            if let liveQuoteText {
              Text(liveQuoteText)
                .font(.system(size: 12.5)).monospacedDigit().foregroundStyle(Ink.text3)
                .lineLimit(1).minimumScaleFactor(0.75)
            }
          }
        }

        Hairline()
        let costVal = CostMoney.format(cost.totalCost, currency: cost.currency)
        let pnlLabel = showCoveredPnl ? "已覆盖浮盈亏" : "浮盈亏"
        let pnlVal = CostMoney.format(displayedPnl, currency: cost.currency, signed: true)
        let pnlColor = displayedPnl.map { $0 > 0 ? Ink.live : ($0 < 0 ? Ink.danger : Ink.text) } ?? Ink.text3
        let pctLabel = showCoveredPnl ? "已覆盖收益率" : "收益率"
        let pctVal = CostMoney.formatPct(displayedReturnPct)
        let pctColor = displayedReturnPct.map { $0 > 0 ? Ink.live : ($0 < 0 ? Ink.danger : Ink.text) } ?? Ink.text3
        ViewThatFits(in: .horizontal) {
          HStack(alignment: .top, spacing: 10) {
            costMetric("剩余持仓成本", costVal, Ink.text, fixed: true)
            costMetric(pnlLabel, pnlVal, pnlColor, fixed: true)
            costMetric(pctLabel, pctVal, pctColor, fixed: true)
          }
          VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 12) {
              costMetric("剩余持仓成本", costVal, Ink.text)
              costMetric(pctLabel, pctVal, pctColor)
            }
            costMetric(pnlLabel, pnlVal, pnlColor)
          }
        }

        if cost.realizedPnl != nil || cost.missingSalePrices > 0 {
          Hairline()
          VStack(alignment: .leading, spacing: 4) {
            if let realized = cost.realizedPnl {
              HStack {
                Text("已实现盈亏").font(Ink.meta).foregroundStyle(Ink.text2)
                Spacer()
                Text(CostMoney.format(realized, currency: cost.currency, signed: true))
                  .font(.system(size: 15, weight: .semibold, design: .rounded))
                  .monospacedDigit()
                  .foregroundStyle(realized > 0 ? Ink.live : (realized < 0 ? Ink.danger : Ink.text))
              }
            }
            if cost.missingSalePrices > 0 {
              Text("已实现盈亏仅统计有售价的卖出，缺少 \(cost.missingSalePrices) 笔售价。")
                .font(.system(size: 12)).foregroundStyle(Ink.amber)
            }
          }
        }

        Hairline()
        if points.count >= 2 {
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
          Text(cost.averageCost.map { "已记录当前均价 \(CostMoney.format($0, currency: cost.currency, unitPrice: true))，下一笔买入、定投或生息后自动生成均价曲线。" } ?? (waitingFirstBuy ? "已设空仓起算点；首笔定投或买入入账后自动计算均价与曲线。" : "当前已清仓；下次买入或设置基线后重新开始记录均价曲线。"))
            .font(.system(size: 12.5)).foregroundStyle(Ink.text3)
        }

        if let basisSummaryText {
          Text(basisSummaryText)
            .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
            .fixedSize(horizontal: false, vertical: true)
        }

        Button(action: onCalibrate) {
          Label(cost.hasBasis ? "校准成本基线" : "设置成本基线", systemImage: "slider.horizontal.3")
            .font(Ink.meta).foregroundStyle(Ink.text2)
            .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
        }.buttonStyle(.plain).padding(.top, 2)
      }
    }
    .sheet(isPresented: $showGuide) { CostAutomationGuideSheet() }
  }

  private func costMetric(_ label: String, _ value: String, _ color: Color, fixed: Bool = false) -> some View {
    VStack(alignment: .leading, spacing: 3) {
      Text(label).font(Ink.micro).foregroundStyle(Ink.text3).lineLimit(1).minimumScaleFactor(0.85)
      if fixed {
        Text(value).font(.system(size: 16, weight: .semibold, design: .rounded))
          .monospacedDigit().foregroundStyle(color).fixedSize(horizontal: true, vertical: false)
      } else {
        Text(value).font(.system(size: 16, weight: .semibold, design: .rounded))
          .monospacedDigit().foregroundStyle(color).lineLimit(1).minimumScaleFactor(0.75)
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// Unified trade / auto-DCA / manual flow / Simple Earn yield section for crypto and stock assets.
private struct AssetFlowAndEarnSection: View {
  enum FlowTab: String { case trades, earn }
  enum TradeFilter: String, CaseIterable {
    case all, dca, manual
    var label: String {
      switch self {
      case .all: "全部"
      case .dca: "仅定投"
      case .manual: "仅手动"
      }
    }
  }

  private struct AutoTradeRow: Identifiable {
    let id: String
    let at: String
    let walletId: String
    let title: String
    let badge: String
    let isDca: Bool
    let qtyLine: String
    let priceLine: String
    let amountText: String
    let amountColor: Color
  }

  private enum UnifiedRow: Identifiable {
    case auto(AutoTradeRow)
    case manual(Record)
    var id: String {
      switch self {
      case .auto(let r): "auto:\(r.id)"
      case .manual(let e): "manual:\(e.id)"
      }
    }
    var at: String {
      switch self {
      case .auto(let r): r.at
      case .manual(let e): e.text("at")
      }
    }
  }

  private struct YieldDayItem: Identifiable {
    let id: String
    let date: Date
    let count: Int
    let quantity: Decimal
  }

  private struct YieldSummary {
    let totalCount: Int
    let totalQuantity: Decimal
    let sinceDate: Date?
    let presentValue: Decimal?
    let days: [YieldDayItem]
  }

  @Environment(Studio.self) private var studio
  let asset: Record
  let cost: TreasuryCost
  let entries: [Record]
  let changes: [String: TreasuryEntryChange]
  let assetPriceCny: Decimal?
  let quote: Quote?
  let wallets: [Record]
  let onEdit: (Record) -> Void

  @State private var tab: FlowTab = .trades
  @State private var filter: TradeFilter = .all
  @State private var showFoldedSync = false
  @State private var flowLimit = 80
  @State private var showAllYieldDays = false

  private func walletName(_ id: String) -> String {
    wallets.first { $0.id == id }?.title ?? "钱包"
  }

  private func formatDayOnly(_ date: Date) -> String {
    let cal = CalendarDays.calendar
    let curYear = cal.component(.year, from: Date())
    let comps = cal.dateComponents([.year, .month, .day], from: date)
    let y = comps.year ?? curYear
    let m = comps.month ?? 1
    let d = comps.day ?? 1
    return y != curYear
      ? String(format: "%04d/%02d/%02d", y, m, d)
      : String(format: "%02d/%02d", m, d)
  }

  private func buildAutoTradeRows() -> [AutoTradeRow] {
    guard !TreasuryCostRules.isStablecoin(asset) else { return [] }
    let qtyUnit = Yuan.quantityUnit(for: asset)
    let unitSuffix = qtyUnit.isEmpty ? "" : " " + qtyUnit
    let acceptedIds = Set(cost.points.filter { $0.kind == .buy || $0.kind == .sell }.map(\.id))
    guard !acceptedIds.isEmpty else { return [] }

    return entries
      .filter {
        !$0.deleted && acceptedIds.contains($0.id) &&
          !$0.text("costSourceId").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
          ($0.text("costKind") == "buy" || $0.text("costKind") == "sell")
      }
      .sorted { ($0.text("at"), $0.id) > ($1.text("at"), $1.id) }
      .compactMap { entry in
        let kind = entry.text("costKind")
        let sourceId = entry.text("costSourceId").trimmingCharacters(in: .whitespacesAndNewlines)
        let isSpot = sourceId.contains(":spot:")
        let pure = TreasuryCostRules.isCostOnlyEntry(entry)
        guard let delta = CostMoney.parseDecimal(entry.text("quantity")) else { return nil }
        let q = CostMoney.parseUnsigned(entry.text("costQuantity")) ?? (pure ? 0 : abs(delta))
        guard q > 0 else { return nil }
        let reason = entry.text("reason").trimmingCharacters(in: .whitespacesAndNewlines)
        let customReason = (!reason.isEmpty && reason != "自动同步") ? reason : nil

        if kind == "buy", let amt = CostMoney.parseUnsigned(entry.text("costAmount")) {
          let unitAvg = CostMoney.fixed(amt / q, scale: 12)
          return AutoTradeRow(
            id: entry.id,
            at: entry.text("at"),
            walletId: entry.text("walletId"),
            title: customReason ?? (isSpot ? "现货买入" : "自动定投买入"),
            badge: isSpot ? "自动现货" : "自动定投",
            isDca: !isSpot,
            qtyLine: "\(formatFlowStamp(entry.text("at"))) · \(walletName(entry.text("walletId"))) · +\(Yuan.compactQuantity(q, asset: asset))\(unitSuffix)",
            priceLine: "成交单价 \(CostMoney.format(unitAvg, currency: cost.currency, unitPrice: true))",
            amountText: CostMoney.format(amt, currency: cost.currency),
            amountColor: Ink.live
          )
        } else if kind == "sell" {
          let proceeds = CostMoney.parseUnsigned(entry.text("costAmount"))
          let priceLine: String = {
            if let proceeds {
              let unitAvg = CostMoney.fixed(proceeds / q, scale: 12)
              return "卖出单价 \(CostMoney.format(unitAvg, currency: cost.currency, unitPrice: true))"
            }
            return "按原均价扣减成本"
          }()
          return AutoTradeRow(
            id: entry.id,
            at: entry.text("at"),
            walletId: entry.text("walletId"),
            title: customReason ?? (isSpot ? "现货卖出" : "自动卖出"),
            badge: isSpot ? "自动现货" : "自动",
            isDca: false,
            qtyLine: "\(formatFlowStamp(entry.text("at"))) · \(walletName(entry.text("walletId"))) · −\(Yuan.compactQuantity(q, asset: asset))\(unitSuffix)",
            priceLine: priceLine,
            amountText: proceeds.map { CostMoney.format($0, currency: cost.currency) } ?? "缺实收",
            amountColor: Ink.danger
          )
        }
        return nil
      }
  }

  /// Match Web's `buildAutoSyncMatchedSetIds` presentation filter so synced balance ticks explaining
  /// the same DCA/Earn window are folded instead of duplicating auto-DCA rows.
  private func buildAutoSyncMatchedSetIds() -> Set<String> {
    guard !TreasuryCostRules.isStablecoin(asset) else { return [] }
    let acceptedAutoIds = Set(cost.points.filter { $0.kind == .buy || $0.kind == .yield }.map(\.id))
    guard !acceptedAutoIds.isEmpty else { return [] }

    var autoEventsByWallet: [String: [(time: Date, isBuy: Bool, qty: Decimal)]] = [:]
    for entry in entries {
      guard !entry.deleted, acceptedAutoIds.contains(entry.id),
            !entry.text("costSourceId").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
      let kind = entry.text("costKind")
      guard kind == "buy" || kind == "yield",
            let q = CostMoney.parseUnsigned(entry.text("costQuantity")), q > 0,
            let t = Clock.parse(entry.text("at")) else { continue }
      autoEventsByWallet[entry.text("walletId"), default: []].append((t, kind == "buy", q))
    }
    guard !autoEventsByWallet.isEmpty else { return [] }

    var setsByWallet: [String: [(id: String, time: Date, reason: String)]] = [:]
    for entry in entries {
      guard !entry.deleted, entry.text("assetId") == asset.id,
            !TreasuryCostRules.isCostOnlyEntry(entry), entry.text("mode") == "set" else { continue }
      let wid = entry.text("walletId")
      guard autoEventsByWallet[wid] != nil, let t = Clock.parse(entry.text("at")) else { continue }
      setsByWallet[wid, default: []].append((entry.id, t, entry.text("reason").trimmingCharacters(in: .whitespacesAndNewlines)))
    }

    let tolerance = Decimal(sign: .plus, exponent: -6, significand: 1)
    var matched = Set<String>()
    for (wid, rawSets) in setsByWallet {
      let sets = rawSets.sorted { $0.time != $1.time ? $0.time < $1.time : $0.id < $1.id }
      let events = autoEventsByWallet[wid] ?? []
      var prevTime = Date.distantPast
      for s in sets {
        if (s.reason.isEmpty || s.reason == "自动同步"),
           let ch = changes[s.id], let prev = ch.previous, prev > 0, ch.after > 0, let delta = ch.delta, delta > 0 {
          var autoSum = Decimal.zero
          var hasBuy = false
          for ev in events where ev.time > prevTime && ev.time <= s.time {
            autoSum += ev.qty
            if ev.isBuy { hasBuy = true }
          }
          let diff = delta > autoSum ? delta - autoSum : autoSum - delta
          if hasBuy && diff <= tolerance {
            matched.insert(s.id)
          }
        }
        prevTime = s.time
      }
    }
    return matched
  }

  private func buildEarnSummary(matchingQuote: Quote?) -> YieldSummary {
    let stablecoin = TreasuryCostRules.isStablecoin(asset)
    let acceptedIds: Set<String>? = stablecoin
      ? nil
      : Set(cost.points.filter { $0.kind == .yield }.map(\.id))
    if let acceptedIds, acceptedIds.isEmpty {
      return YieldSummary(totalCount: 0, totalQuantity: 0, sinceDate: nil, presentValue: nil, days: [])
    }
    var totalCount = 0
    var totalQty = Decimal.zero
    var sinceDate: Date?
    var grouped: [String: (date: Date, count: Int, qty: Decimal)] = [:]

    for entry in entries {
      if let acceptedIds {
        guard !entry.deleted, acceptedIds.contains(entry.id), entry.text("costKind") == "yield",
              TreasuryCostRules.isCostOnlyEntry(entry) else { continue }
      } else {
        guard AssetCostCard.isStablecoinYieldEntry(entry, assetId: asset.id) else { continue }
      }
      guard let q = CostMoney.parseUnsigned(entry.text("costQuantity")), q > 0,
            let d = Clock.parse(entry.text("at")) else { continue }
      totalCount += 1
      totalQty += q
      if sinceDate == nil || d < sinceDate! { sinceDate = d }
      let key = CalendarDays.string(d)
      if var existing = grouped[key] {
        existing.count += 1
        existing.qty += q
        if d > existing.date { existing.date = d }
        grouped[key] = existing
      } else {
        grouped[key] = (d, 1, q)
      }
    }

    let presentValue: Decimal? = {
      guard totalQty > 0, let q = matchingQuote,
            let raw = Decimal(string: q.price.trimmingCharacters(in: .whitespacesAndNewlines), locale: Locale(identifier: "en_US_POSIX")),
            raw >= 0 else { return nil }
      let unitPrice = CostMoney.fixed(raw, scale: 12)
      if raw > 0 && unitPrice == 0 { return nil }
      return CostMoney.fixed(totalQty * unitPrice, scale: 12)
    }()
    let days = grouped
      .map { YieldDayItem(id: $0.key, date: $0.value.date, count: $0.value.count, quantity: $0.value.qty) }
      .sorted { $0.id > $1.id }
    return YieldSummary(totalCount: totalCount, totalQuantity: totalQty, sinceDate: sinceDate, presentValue: presentValue, days: days)
  }

  var body: some View {
    let symbol = asset.text("symbol").isEmpty ? asset.title : asset.text("symbol")
    let stablecoin = TreasuryCostRules.isStablecoin(asset)
    let matchingQuote = quote?.currency == cost.currency ? quote : nil
    let earn = buildEarnSummary(matchingQuote: matchingQuote)
    let showEarnTab = asset.text("kind") == "crypto" || earn.totalCount > 0
    let activeTab: FlowTab = showEarnTab ? tab : .trades
    let effectiveFilter: TradeFilter = stablecoin ? .manual : filter

    let autoRows = buildAutoTradeRows()
    let matchedSetIds = buildAutoSyncMatchedSetIds()

    let manualBase = entries.filter { entry in
      guard !entry.deleted, entry.text("costSourceId").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
        return false
      }
      if TreasuryCostRules.isCostOnlyEntry(entry) {
        let kind = entry.text("costKind")
        return kind == "buy" || kind == "sell"
      }
      return true
    }

    let manualPartition: (visible: [Record], folded: Int) = {
      var visible: [Record] = []
      var folded = 0
      for entry in manualBase {
        let isFolded = isMicroSyncFlowEntry(entry, change: changes[entry.id], fallbackPriceCny: assetPriceCny)
          || matchedSetIds.contains(entry.id)
        if isFolded {
          folded += 1
          if showFoldedSync { visible.append(entry) }
        } else {
          visible.append(entry)
        }
      }
      return (visible, folded)
    }()
    let manualVisible = manualPartition.visible
    let foldedCount = manualPartition.folded

    let unifiedRows: [UnifiedRow] = {
      var out: [UnifiedRow] = []
      if effectiveFilter == .all {
        out.append(contentsOf: autoRows.map { .auto($0) })
      } else if effectiveFilter == .dca {
        out.append(contentsOf: autoRows.filter(\.isDca).map { .auto($0) })
      }
      if effectiveFilter == .all || effectiveFilter == .manual {
        out.append(contentsOf: manualVisible.map { .manual($0) })
      }
      return out.sorted { ($0.at, $0.id) > ($1.at, $1.id) }
    }()

    let visibleYieldDays = showAllYieldDays ? earn.days : Array(earn.days.prefix(7))
    let basisAt = asset.text("costBasisAt")

    Section {
      if showEarnTab || !stablecoin {
        VStack(alignment: .leading, spacing: 10) {
          if showEarnTab {
            Picker("流水视图", selection: $tab) {
              Text(stablecoin ? "资产流水" : "买卖与定投").tag(FlowTab.trades)
              Text(earn.totalCount > 0 ? "余币宝收益 (\(earn.totalCount))" : "余币宝收益").tag(FlowTab.earn)
            }
            .pickerStyle(.segmented)
          }
          if activeTab == .trades && !stablecoin {
            HStack(spacing: 6) {
              ForEach(TradeFilter.allCases, id: \.self) { item in
                Chip(text: item.label, selected: filter == item) {
                  withAnimation(.snappy) { filter = item }
                }
              }
            }
          }
        }
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 8, trailing: 0))
      }

      if activeTab == .trades {
        ForEach(unifiedRows.prefix(flowLimit)) { item in
          switch item {
          case .auto(let row):
            VStack(alignment: .leading, spacing: 3) {
              HStack(alignment: .center, spacing: 6) {
                Text(row.title).font(Ink.row).foregroundStyle(Ink.text).lineLimit(1)
                Text(row.badge)
                  .font(.system(size: 10, weight: .medium))
                  .foregroundStyle(Ink.text2)
                  .lineLimit(1).fixedSize(horizontal: true, vertical: false)
                  .padding(.horizontal, 6).padding(.vertical, 2)
                  .background(Ink.raised, in: Capsule())
                Spacer(minLength: 8)
                Text(row.amountText)
                  .font(.system(size: 15, weight: .semibold, design: .rounded))
                  .monospacedDigit().foregroundStyle(row.amountColor)
                  .lineLimit(1).minimumScaleFactor(0.75).layoutPriority(1)
              }
              Text(row.qtyLine)
                .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
                .fixedSize(horizontal: false, vertical: true)
              Text(row.priceLine)
                .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text2)
                .fixedSize(horizontal: false, vertical: true)
            }.frame(maxWidth: .infinity, alignment: .leading).cardRow()

          case .manual(let entry):
            manualEntryRow(entry: entry, symbol: symbol, stablecoin: stablecoin)
          }
        }

        if unifiedRows.count > flowLimit {
          Button { flowLimit += 80 } label: {
            Text("查看更多流水（剩余 \(unifiedRows.count - flowLimit) 条）")
              .font(Ink.meta).monospacedDigit().foregroundStyle(Ink.text2)
              .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
          }
          .buttonStyle(.plain).cardRow()
        }

        if effectiveFilter != .dca && foldedCount > 0 {
          Button {
            withAnimation(.snappy) { showFoldedSync.toggle() }
          } label: {
            Text(
              stablecoin
                ? (showFoldedSync ? "收起微额自动同步快照（< ¥1）" : "已折叠 \(foldedCount) 条微额自动同步快照（< ¥1）· 点击查看")
                : (showFoldedSync ? "收起已折叠的自动同步快照" : "已折叠 \(foldedCount) 条自动同步快照 · 点击查看")
            )
            .font(Ink.meta).monospacedDigit().foregroundStyle(Ink.text2)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
          }
          .buttonStyle(.plain).cardRow()
        }

        if unifiedRows.isEmpty {
          let emptyText: String = {
            if stablecoin { return "暂无资产流水记录" }
            switch effectiveFilter {
            case .dca:
              if cost.hasBasis {
                return "起算点 \(formatFlowStamp(basisAt)) 之后暂无自动定投买入，请核对交易所连接中的追踪币种。"
              }
              return "请先设置成本起算基线，并在交易所连接中开启定投追踪。"
            case .manual:
              return foldedCount > 0 ? "暂无手动买卖记录（下方可展开自动同步快照）" : "暂无手动买卖或持仓调整记录"
            case .all:
              return foldedCount > 0 ? "暂无买卖或定投流水（下方可展开自动同步快照）" : "暂无交易与定投流水"
            }
          }()
          Text(emptyText).font(Ink.meta).foregroundStyle(Ink.text3)
            .fixedSize(horizontal: false, vertical: true).cardRow()
        }
      } else {
        if earn.totalCount > 0 {
          VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 12) {
              VStack(alignment: .leading, spacing: 3) {
                Text(stablecoin ? "累计余币宝生息" : "起算后累计生息").font(Ink.micro).foregroundStyle(Ink.text3)
                Text("+\(Yuan.quantity(earn.totalQuantity)) \(symbol)")
                  .font(.system(size: 16, weight: .semibold, design: .rounded))
                  .monospacedDigit().foregroundStyle(Ink.live)
                  .lineLimit(1).minimumScaleFactor(0.65)
              }.frame(maxWidth: .infinity, alignment: .leading)
              VStack(alignment: .leading, spacing: 3) {
                Text("按现价折合").font(Ink.micro).foregroundStyle(Ink.text3)
                Text(earn.presentValue.map { CostMoney.format($0, currency: cost.currency) } ?? "—")
                  .font(.system(size: 16, weight: .semibold, design: .rounded))
                  .monospacedDigit().foregroundStyle(Ink.text)
                  .lineLimit(1).minimumScaleFactor(0.7)
              }.frame(maxWidth: .infinity, alignment: .leading)
            }
            if let since = earn.sinceDate {
              Text(
                stablecoin
                  ? "\(formatDayOnly(since)) 起 · 共 \(earn.totalCount) 笔（\(earn.days.count) 天），稳定币不计持仓均价。"
                  : "\(formatDayOnly(since)) 起 · 共 \(earn.totalCount) 笔（\(earn.days.count) 天），按 0 成本摊薄均价。"
              )
              .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
              .fixedSize(horizontal: false, vertical: true)
            }
          }.cardRow()

          ForEach(visibleYieldDays) { day in
            VStack(alignment: .leading, spacing: 3) {
              HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(formatDayOnly(day.date)).font(Ink.row).monospacedDigit().foregroundStyle(Ink.text).lineLimit(1)
                Text("\(day.count) 笔")
                  .font(.system(size: 10, weight: .medium)).monospacedDigit()
                  .foregroundStyle(Ink.text3)
                  .lineLimit(1).fixedSize(horizontal: true, vertical: false)
                  .padding(.horizontal, 6).padding(.vertical, 2)
                  .background(Ink.raised, in: Capsule())
                Spacer(minLength: 8)
                Text("+\(Yuan.quantity(day.quantity))")
                  .font(.system(size: 14, weight: .semibold, design: .rounded))
                  .monospacedDigit().foregroundStyle(Ink.live)
                  .lineLimit(1).minimumScaleFactor(0.7).layoutPriority(1)
              }
              Text(stablecoin ? "OKX 余币宝按日汇总" : "余币宝按日汇总 · 0 成本摊薄")
                .font(.system(size: 12)).foregroundStyle(Ink.text3)
            }.frame(maxWidth: .infinity, alignment: .leading).cardRow()
          }

          if earn.days.count > 7 {
            Button {
              withAnimation(.snappy) { showAllYieldDays.toggle() }
            } label: {
              Text(showAllYieldDays ? "收起按日明细" : "查看全部 \(earn.days.count) 天余币宝收益")
                .font(Ink.meta).monospacedDigit().foregroundStyle(Ink.text2)
                .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
            }
            .buttonStyle(.plain).cardRow()
          }
        } else {
          VStack(alignment: .leading, spacing: 4) {
            Text(
              stablecoin
                ? "暂未同步到余币宝收益"
                : cost.hasBasis
                  ? "起算点 \(formatFlowStamp(basisAt)) 之后暂无新到账的余币宝收益"
                  : "尚未设置成本起算基线"
            )
            .font(Ink.row).foregroundStyle(Ink.text2)
            Text(
              stablecoin
                ? "稳定币不计持仓均价；若该币种在 OKX 存有余币宝，启用生息追踪后将自动按日汇总。"
                : cost.hasBasis
                  ? "下次整点结息同步后，这里将按日汇总新增余币宝收益；起算前旧利息已自动隔离。"
                  : "在上方「成本与均价」中设置起算基线后，系统会自动按日汇总起算点之后的余币宝收益。"
            )
            .font(.system(size: 12)).foregroundStyle(Ink.text3)
            .fixedSize(horizontal: false, vertical: true)
          }.cardRow()
        }
      }
    } header: {
      Text(showEarnTab ? "流水与收益" : "买卖与定投流水")
        .font(.system(size: 13, weight: .semibold)).foregroundStyle(Ink.text2).textCase(nil)
    }
  }

  @ViewBuilder
  private func manualEntryRow(entry: Record, symbol: String, stablecoin: Bool) -> some View {
    let pureCost = TreasuryCostRules.isCostOnlyEntry(entry)
    let set = entry.text("mode") == "set"
    let timeText = formatFlowStamp(entry.text("at"))
    let wName = walletName(entry.text("walletId"))
    let reason = entry.text("reason").trimmingCharacters(in: .whitespacesAndNewlines)
    let qtyUnit = Yuan.quantityUnit(for: asset)
    let unitSuffix = qtyUnit.isEmpty ? (symbol.isEmpty ? "" : " " + symbol) : " " + qtyUnit

    let tagLabel: String = {
      if pureCost {
        return entry.text("costKind") == "sell" ? "补记卖出" : "补记买入"
      }
      if set { return "持仓记录" }
      if stablecoin { return "手动变动" }
      switch entry.text("costKind") {
      case "buy": return "手动买入"
      case "sell": return "手动卖出"
      case "yield": return "零成本"
      default: return "手动变动"
      }
    }()

    let rowMeta: (sub1: String, sub2: String?, figure: String, color: Color) = {
      if pureCost {
        let q = CostMoney.parseUnsigned(entry.text("costQuantity")) ?? 0
        let kind = entry.text("costKind")
        let amt = CostMoney.parseUnsigned(entry.text("costAmount"))
        if kind == "buy", let amt, q > 0 {
          let unitAvg = CostMoney.fixed(amt / q, scale: 12)
          return (
            "\(timeText) · +\(Yuan.compactQuantity(q, asset: asset))\(unitSuffix)" + (reason.isEmpty ? "" : " · \(reason)"),
            "单价 \(CostMoney.format(unitAvg, currency: cost.currency, unitPrice: true)) · 仅补成本",
            CostMoney.format(amt, currency: cost.currency),
            Ink.live
          )
        }
        let priceDesc: String = {
          if let amt, q > 0 {
            let unitAvg = CostMoney.fixed(amt / q, scale: 12)
            return "卖出单价 \(CostMoney.format(unitAvg, currency: cost.currency, unitPrice: true)) · 仅补成本"
          }
          return "按原均价扣减成本 · 仅补成本"
        }()
        return (
          "\(timeText) · −\(Yuan.compactQuantity(q, asset: asset))\(unitSuffix)" + (reason.isEmpty ? "" : " · \(reason)"),
          priceDesc,
          amt.map { CostMoney.format($0, currency: cost.currency) } ?? "卖出",
          Ink.danger
        )
      }

      if set, let change = changes[entry.id], let delta = change.delta {
        let afterText = Yuan.compactQuantity(change.after, asset: asset)
        let sub = "\(timeText) · 余额 \(afterText)\(unitSuffix)" + (reason.isEmpty ? "" : " · \(reason)")
        if delta > 0 { return (sub, nil, "+" + Yuan.compactQuantity(delta, asset: asset), Ink.live) }
        if delta < 0 { return (sub, nil, "−" + Yuan.compactQuantity(-delta, asset: asset), Ink.danger) }
        return ("\(timeText) · 余额未变（\(afterText)\(unitSuffix)）" + (reason.isEmpty ? "" : " · \(reason)"), nil, "0", Ink.text3)
      }
      if set {
        let formatted = CostMoney.parseDecimal(entry.text("quantity")).map { Yuan.compactQuantity($0, asset: asset) } ?? entry.text("quantity")
        return ("\(timeText) · 初始设定" + (reason.isEmpty ? "" : " · \(reason)"), nil, "= " + formatted, Ink.text)
      }

      let rawQty = entry.text("quantity")
      let negative = rawQty.hasPrefix("-")
      let absQty = CostMoney.parseDecimal(rawQty).map { abs($0) }
      let figText = (negative ? "−" : "+") + (absQty.map { Yuan.compactQuantity($0, asset: asset) } ?? (negative ? String(rawQty.dropFirst()) : rawQty))
      let costLine: String? = {
        guard !stablecoin else { return nil }
        let kind = entry.text("costKind")
        if kind == "buy", let amt = CostMoney.parseUnsigned(entry.text("costAmount")) {
          if let q = absQty, q > 0 {
            let unitAvg = CostMoney.fixed(amt / q, scale: 12)
            return "单价 \(CostMoney.format(unitAvg, currency: cost.currency, unitPrice: true)) · 成本 \(CostMoney.format(amt, currency: cost.currency))"
          }
          return "买入成本 \(CostMoney.format(amt, currency: cost.currency))"
        }
        if kind == "yield" { return "0 成本增股 / 分红 · 摊薄均价" }
        if kind == "sell" {
          guard let amt = CostMoney.parseUnsigned(entry.text("costAmount")) else { return "按原均价扣减成本 · 未记卖出实收" }
          if let q = absQty, q > 0 {
            let unitAvg = CostMoney.fixed(amt / q, scale: 12)
            return "卖出单价 \(CostMoney.format(unitAvg, currency: cost.currency, unitPrice: true)) · 实收 \(CostMoney.format(amt, currency: cost.currency))"
          }
          return "卖出实收 \(CostMoney.format(amt, currency: cost.currency))"
        }
        return nil
      }()
      return (
        timeText + (reason.isEmpty ? "" : " · \(reason)"),
        costLine,
        figText,
        negative ? Ink.danger : Ink.live
      )
    }()

    VStack(alignment: .leading, spacing: 4) {
      HStack(alignment: .center, spacing: 6) {
        Text(wName).font(Ink.row).foregroundStyle(Ink.text).lineLimit(1)
        Text(tagLabel)
          .font(.system(size: 10, weight: .medium))
          .foregroundStyle(Ink.text3)
          .lineLimit(1).fixedSize(horizontal: true, vertical: false)
          .padding(.horizontal, 6).padding(.vertical, 2)
          .background(Ink.raised, in: Capsule())
        Spacer(minLength: 8)
        Text(rowMeta.figure)
          .font(.system(size: 15, weight: .semibold, design: .rounded)).monospacedDigit()
          .foregroundStyle(rowMeta.color)
          .lineLimit(1).minimumScaleFactor(0.75).layoutPriority(1)
      }
      Text(rowMeta.sub1)
        .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text3)
        .fixedSize(horizontal: false, vertical: true)
      if let sub2 = rowMeta.sub2 {
        Text(sub2)
          .font(.system(size: 12)).monospacedDigit().foregroundStyle(Ink.text2)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .contentShape(Rectangle())
    .onTapGesture { onEdit(entry) }
    .cardRow()
    .swipeActions {
      Button(entry.text("transferPeerId").isEmpty ? "删除" : "撤销关联的两笔流水", systemImage: "trash", role: .destructive) {
        Task { await studio.remove(entry) }
      }
    }
  }
}

private struct CostAutomationGuideSheet: View {
  @Environment(\.dismiss) private var dismiss

  private let sections: [(title: String, items: [String])] = [
    ("哪些会自动更新均价", [
      "设好起算基线后，连接器会自动拉取 OKX 自动定投买入与 OKX 余币宝每小时生息（空仓起算包含该时刻及之后的记录，现有持仓起算仅统计该时刻之后的记录，不会混入历史旧账）。",
      "余币宝生息按 0 成本计入持仓、摊薄均价，并在独立的「余币宝利息」区域按日汇总展示。",
      "稳定币（USDT、USDC 等）不统计持仓均价与浮盈亏，仅支持按日自动汇总 OKX 余币宝利息收益。",
    ]),
    ("哪些必须手动记录（否则会提示「待核对」）", [
      "Mac 可选现货成交追踪。只统计已记录的成交，第三币手续费和超出回查窗口的记录需要核对。",
      "同一标的跨钱包计算总均价。余额已经同步时，补记买卖请勾选「只补成本」，以免重复改变持仓。",
      "美股、港股与手动资产加减仓：请使用「增减变动」并填写成交单价，不要直接用「覆盖当前数量」改股数，否则系统无法得知成交成本。",
    ]),
    ("关于 OKX 余币宝微小尾差", [
      "OKX 余币宝明细接口仅保留 8 位小数，而余额内部按更高精度复利滚存，约每 6 小时可能比明细累计多 0.00000001。",
      "出现这种极小差额时，状态会如实标记「待核对」并列出真实差额，但面板仍会继续展示已覆盖持仓的均价、浮盈亏与收益率，不影响日常查看。",
    ]),
  ]

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          ForEach(sections, id: \.title) { sec in
            VStack(alignment: .leading, spacing: 6) {
              Text(sec.title).font(.system(size: 14, weight: .semibold)).foregroundStyle(Ink.text)
              ForEach(sec.items, id: \.self) { item in
                Text("• " + item).font(.system(size: 13)).foregroundStyle(Ink.text2).fixedSize(horizontal: false, vertical: true)
              }
            }
          }
        }.padding(18)
      }
      .background(Ink.card)
      .navigationTitle("均价统计与手动记录说明").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) { Button("知道了") { dismiss() } }
      }
    }.studioSheet().presentationDetents([.medium, .large])
  }
}

/// Set, calibrate, or clear an asset's original-currency cost basis (holding snapshot or zero-position start).
struct CostBasisSheet: View {
  enum BasisMode: String, CaseIterable, Identifiable {
    case holding, zero
    var id: String { rawValue }
    var title: String { self == .holding ? "从现有持仓开始" : "从空仓开始" }
  }

  @Environment(Studio.self) private var studio
  @Environment(\.dismiss) private var dismiss
  let assetId: String
  @State private var baseAsset: Record?
  @State private var mode: BasisMode = .holding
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
    guard mode == .holding, hasExisting, !initialAmount.isEmpty,
          let q = CostMoney.parseUnsigned(qtyTrim),
          let iq = CostMoney.parseUnsigned(initialQty), iq > 0
    else { return false }
    return q == iq && priceTrim == initialUnitPrice
  }
  private var totalAmountStr: String? {
    if mode == .zero { return "0" }
    return unchangedCost ? initialAmount : CostMoney.multiply(qtyTrim, priceTrim)
  }
  private var valid: Bool {
    guard baseAsset != nil, !saving else { return false }
    if mode == .zero { return true }
    guard let q = CostMoney.parseUnsigned(qtyTrim), q > 0 else { return false }
    return CostMoney.parseUnsigned(priceTrim) != nil && totalAmountStr != nil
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
          Picker("起算方式", selection: $mode) {
            ForEach(BasisMode.allCases) { item in
              Text(item.title).tag(item)
            }
          }.pickerStyle(.segmented)
        }.listRowBackground(Ink.raised)

        if mode == .holding {
          Section {
            TextField("0.00", text: $unitPrice)
              .font(.system(size: 32, weight: .semibold, design: .rounded)).monospacedDigit()
              .keyboardType(.decimalPad).focused($focused)
              .accessibilityLabel("平均成本（\(currency)）")
            if let totalStr = totalAmountStr, let totalDec = CostMoney.parseUnsigned(totalStr) {
              Text("折算总成本：" + CostMoney.format(totalDec, currency: currency))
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
                  quantity = CostMoney.plainFixed(actualQuantity, scale: 12)
                  if !atTouched {
                    let now = Date()
                    at = now
                    exactAtIso = CostMoney.isoString(now)
                  }
                }
                .buttonStyle(.borderless)
                .font(.system(size: 12.5, weight: .medium))
                .foregroundStyle(Ink.text2)
              }
            }
            DatePicker("基准时间", selection: Binding(
              get: { at },
              set: { newDate in at = newDate; atTouched = true }
            ), in: ...Date())
          } footer: {
            Text("请确认数量、均价与时间属于同一次核对，仅统计该时刻之后的买入、定投与零成本收益。")
          }.listRowBackground(Ink.raised)
        } else {
          Section {
            DatePicker("起算时间", selection: Binding(
              get: { at },
              set: { newDate in at = newDate; atTouched = true }
            ), in: ...Date())
          } footer: {
            Text("从 0 \(symbol) 开始记录，无需手算均价。包含起算时刻及之后的定投、买入与余币宝收益，之前旧账全部忽略。")
          }.listRowBackground(Ink.raised)
        }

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
      .scrollDismissesKeyboard(.interactively)
      .environment(\.locale, Locale(identifier: "zh_CN"))
      .navigationTitle(hasExisting ? "校准成本基线" : "设置成本基线").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("保存") {
            guard let frozen = baseAsset, let totalStr = totalAmountStr else { return }
            saving = true
            var data = frozen.data
            let resolvedIso: String = {
              if mode == .zero {
                let cal = Calendar.current
                let floored = cal.date(from: cal.dateComponents([.year, .month, .day, .hour, .minute], from: at)) ?? at
                return CostMoney.isoString(floored)
              }
              return atTouched ? CostMoney.isoString(at) : exactAtIso
            }()
            data["costBasisAt"] = .string(resolvedIso)
            data["costBasisQuantity"] = .string(mode == .zero ? "0" : qtyTrim)
            data["costBasisAmount"] = .string(mode == .zero ? "0" : totalStr)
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
          let isZero = CostMoney.parseUnsigned(qStr) == 0
          mode = isZero ? .zero : .holding
          if !isZero {
            let uStr = CostMoney.divide(aStr, qStr)
            initialQty = qStr
            initialAmount = aStr
            initialUnitPrice = uStr
            quantity = qStr
            unitPrice = uStr
          } else if actualQuantity > 0 {
            quantity = CostMoney.plainFixed(actualQuantity, scale: 12)
          }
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
        if mode == .holding { focused = true }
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
          let locked = !asset.text("quoteId").isEmpty || !asset.text("costBasisAt").isEmpty ||
            studio.all("walletEntry").contains { $0.text("assetId") == asset.id } ||
            studio.all("assetPrice").contains { $0.text("assetId") == asset.id }
          TextField("代码", text: $symbol).disabled(locked)
          if locked { Text("已有行情、成本或流水。更改代码请新建标的，以保留原账。").font(Ink.meta) }
          TextField("备用价格（元，可选）", text: $manualPrice)
            .keyboardType(.decimalPad).monospacedDigit()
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
      .scrollDismissesKeyboard(.interactively)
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
    }.studioSheet().presentationDetents([.medium, .large])
      .onAppear {
        guard !initialized else { return }
        initialized = true
        name = asset.text("name")
        symbol = asset.text("symbol")
        manualPrice = asset.text("manualPrice")
      }
  }
}


private struct TreasuryConnectionsCard: View {
  @Environment(Studio.self) private var studio
  @Environment(\.scenePhase) private var scenePhase
  let isEmptyWorkspace: Bool
  let onCreateManualWallet: () -> Void

  private struct PauseIntent: Equatable {
    let targetPaused: Bool
    let fromVersion: Int
  }

  @State private var expanded = false
  @State private var autoExpanded = false
  @State private var revokeTarget: TreasuryConnectionItem?
  @State private var busyWalletId: String?
  @State private var feedback: [String: (isError: Bool, text: String)] = [:]
  @State private var pauseIntents: [String: PauseIntent] = [:]

  private func localStamp(_ value: String?) -> String {
    guard let value, !value.isEmpty, let date = Clock.parse(value) else { return "暂无记录" }
    return date.formatted(date: .numeric, time: .shortened)
  }

  private func providerLabel(_ raw: String) -> String {
    switch raw.lowercased() {
    case "okx": "欧易 OKX"
    case "binance": "币安 Binance"
    default: raw.uppercased()
    }
  }

  private func stateDescriptor(_ state: String) -> (label: String, color: Color, hint: String?) {
    switch state {
    case "ok": ("最近检查正常", Ink.live, nil)
    case "stale": ("更新已滞后", Ink.amber, "采集 Mac 可能离线或已退出，离线失败可能无法上报。")
    case "legacy": ("旧连接", Ink.text3, "旧采集路径不支持新版定时控制与远端撤销；建议回 Mac 客户端重新预览接入。")
    case "review": ("待复核", Ink.amber, "余额大幅变化、绑定或成本需复核，请回到采集 Mac 重新预览确认。")
    case "exchange_auth": ("密钥权限异常", Ink.danger, "请检查交易所只读权限或更换只读密钥后重新预览。")
    case "unavailable": ("最近检查未完成", Ink.amber, "网络或交易所暂时不可用，可稍后自动或手动重试。")
    case "device_revoked": ("采集设备已取消配对", Ink.danger, "原采集设备配对已失效，请重新配对 Mac 后再次接入。")
    case "disconnected": ("授权已撤销", Ink.text3, "服务端采集授权已撤销（钱包与历史保留）；如需恢复请回 Mac 客户端重新接入。")
    case "paused": ("已暂停接收", Ink.text3, "服务端已停止接收自动同步，历史不变；随时可恢复接收。")
    case "local_paused": ("仅采集端暂停", Ink.amber, "仅采集 Mac 暂停了定时检查，服务端仍允许接收。")
    case "resuming": ("正在恢复", Ink.text2, "采集 Mac 已恢复定时检查，正在等待下一次核对。")
    default: (state, Ink.text3, nil)
    }
  }

  private func formatScope(_ raw: String) -> (label: String, warn: Bool) {
    if raw == "partial" { return ("部分来源未覆盖", true) }
    let parts = raw.split(separator: ":", maxSplits: 1).map(String.init)
    let kind = parts.first ?? raw
    let sym = parts.count > 1 ? parts[1] : ""
    let label: String
    switch kind {
    case "cost": label = sym.isEmpty ? "定投与生息" : "定投与生息 \(sym)"
    case "earn": label = sym.isEmpty ? "稳定币利息" : "稳定币利息 \(sym)"
    case "spot": label = sym.isEmpty ? "现货（已有配置）" : "现货 \(sym)"
    case "filtered": label = sym.isEmpty ? "过滤未更新" : "过滤未更新 \(sym)"
    default: label = raw
    }
    return (label, kind == "filtered" || kind == "partial")
  }

  private var loadedPayload: TreasuryConnectionsPayload? {
    if case .loaded(let payload) = studio.treasuryConnections { return payload }
    return nil
  }

  private var attentionCount: Int {
    guard let list = loadedPayload?.connections else { return 0 }
    return list.filter { $0.state != "ok" || $0.paused || !$0.pending.isEmpty || $0.gapAt != nil }.count
  }

  private var pendingWalletKey: String {
    studio.pending
      .filter { $0.entityType == "wallet" }
      .map { "\($0.entityId):\($0.state)" }
      .joined(separator: "|")
  }

  private var showBody: Bool {
    if case .failed = studio.treasuryConnections { return true }
    return expanded || isEmptyWorkspace
  }

  var body: some View {
    Card(icon: "link", title: "交易所连接", meta: headerMeta) {
      VStack(alignment: .leading, spacing: 10) {
        HStack(spacing: 8) {
          Button {
            withAnimation(.easeInOut(duration: 0.16)) { expanded.toggle() }
          } label: {
            HStack(spacing: 6) {
              Image(systemName: showBody ? "chevron.down" : "chevron.right")
                .font(.system(size: 11, weight: .semibold))
              if let payload = loadedPayload {
                VStack(alignment: .leading, spacing: 1) {
                  Text(payload.deviceName)
                    .font(.system(size: 12, weight: .medium))
                    .lineLimit(1)
                  Text("工作区 \(payload.workspaceId)")
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(Ink.text3)
                    .lineLimit(1).truncationMode(.middle)
                }
              } else if case .local = studio.treasuryConnections {
                Text("仅本机模式").font(.system(size: 12))
              } else {
                Text("查看连接状态").font(.system(size: 12))
              }
              Spacer(minLength: 0)
            }
            .foregroundStyle(Ink.text2)
            .frame(minHeight: 36, alignment: .leading)
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)

          Button {
            Task {
              feedback.removeAll()
              await studio.refreshTreasuryConnections()
            }
          } label: {
            Image(systemName: "arrow.clockwise")
              .font(.system(size: 13))
              .foregroundStyle(Ink.text2)
              .frame(width: 44, height: 44).contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .disabled(studio.treasuryConnectionsLoading)
          .accessibilityLabel("刷新交易所连接")
        }

        if showBody {
          Hairline()
          switch studio.treasuryConnections {
          case .idle:
            Text("正在读取交易所连接状态…").font(Ink.meta).foregroundStyle(Ink.text3)

          case .local:
            Text("当前为仅本机模式，手工记账照常可用。如需接入欧易或币安，请先配对同步服务，再在已配对的新版 Mac 客户端「国库 → 连接交易所」连接只读密钥；手机端不接收密钥。")
              .font(.system(size: 12)).foregroundStyle(Ink.text3)

          case .failed(_, let message):
            VStack(alignment: .leading, spacing: 8) {
              Text(message).font(.system(size: 12)).foregroundStyle(Ink.danger)
              Button("重新获取") {
                Task {
                  feedback.removeAll()
                  await studio.refreshTreasuryConnections()
                }
              }
              .font(.system(size: 12, weight: .medium))
              .buttonStyle(.bordered)
            }

          case .loaded(let payload):
            Text("请在新版 Mac 客户端「国库 → 连接交易所」连接欧易或币安只读密钥，手机端不接收密钥。以下状态按本地时间显示，最近成功不代表当前在线。")
              .font(.system(size: 11.5)).foregroundStyle(Ink.text3)

            if payload.connections.isEmpty {
              if isEmptyWorkspace {
                VStack(alignment: .leading, spacing: 8) {
                  Text("还没有钱包：可前往已配对的 Mac 客户端接入交易所自动核对，或先新建手工钱包自由记账。")
                    .font(.system(size: 12)).foregroundStyle(Ink.text2)
                  Button {
                    onCreateManualWallet()
                  } label: {
                    Label("新建手工钱包", systemImage: "plus")
                      .font(.system(size: 12.5, weight: .medium))
                  }
                  .buttonStyle(.bordered)
                }
              } else {
                Text("当前工作区尚未接入交易所；现有手工钱包照常记账。")
                  .font(.system(size: 12)).foregroundStyle(Ink.text3)
              }
            } else {
              ForEach(Array(payload.connections.enumerated()), id: \.element.id) { index, conn in
                if index > 0 { Hairline() }
                connectionRow(conn)
              }
            }
          }
        }
      }
    }
    .task(id: studio.revision("wallet")) {
      await studio.refreshTreasuryConnections()
    }
    .task {
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(60))
        if scenePhase == .active {
          clearStaleFeedback()
          await studio.refreshTreasuryConnections()
        }
      }
    }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active {
        Task {
          clearStaleFeedback()
          await studio.refreshTreasuryConnections()
        }
      }
    }
    .onChange(of: loadedPayload) { _, payload in
      guard let target = revokeTarget else { return }
      let latest = payload?.connections.first { $0.walletId == target.walletId }
      if latest == nil
        || latest?.state == "disconnected"
        || latest?.version != target.version
        || latest?.deviceName != target.deviceName
        || latest?.suffix != target.suffix
      {
        revokeTarget = nil
        feedback[target.walletId] = (
          true,
          "账户连接状态已更新（设备或版本变化），已关闭旧确认框，请核对最新状态后重新操作。"
        )
      }
    }
    .onChange(of: attentionCount) { _, count in
      if !autoExpanded && count > 0 {
        expanded = true
        autoExpanded = true
      }
    }
    .onChange(of: pendingWalletKey) { oldKey, _ in
      reconcilePauseIntents(previousPendingKey: oldKey)
    }
    .onChange(of: studio.syncState) { _, _ in
      reconcilePauseIntents(previousPendingKey: pendingWalletKey)
    }
    .confirmationDialog(
      revokeTarget.map { "撤销「\($0.name)」的服务端采集授权？" } ?? "撤销采集授权",
      isPresented: Binding(get: { revokeTarget != nil }, set: { if !$0 { revokeTarget = nil } }),
      titleVisibility: .visible
    ) {
      if let target = revokeTarget {
        Button("确认撤销服务端授权", role: .destructive) {
          Task { await runDisconnect(target) }
        }
      }
      Button("取消", role: .cancel) {}
    } message: {
      if let target = revokeTarget {
        let device = (target.deviceName ?? "未记录设备") + (target.suffix.map { " · 尾号 \($0)" } ?? "")
        Text("目标设备：\(device)（v\(target.version)）。撤销后该设备将停止写入，但保留钱包、来源绑定与全部历史记录。注意：删除 Mac 本机钥匙串配置、撤销服务端授权、到交易所作废密钥是三个不同操作。")
      } else {
        Text("撤销后该设备将停止写入，但保留钱包、来源绑定与全部历史记录。")
      }
    }
  }

  private var headerMeta: String? {
    switch studio.treasuryConnections {
    case .loaded(let payload):
      if attentionCount > 0 { return "\(payload.connections.count) 个 · \(attentionCount) 待关注" }
      return "\(payload.connections.count) 个已连"
    case .failed:
      return "状态暂不可读"
    case .local:
      return "仅本机"
    case .idle:
      return nil
    }
  }

  @ViewBuilder
  private func connectionRow(_ conn: TreasuryConnectionItem) -> some View {
    let desc = stateDescriptor(conn.state)
    let pendingOp = studio.pending.first { $0.entityType == "wallet" && $0.entityId == conn.walletId }
    let waitingSync = pendingOp?.state == "queued" || pendingOp?.state == "sending"
    let hasPendingError = pendingOp?.state == "error" || pendingOp?.state == "conflict"
    let isBusy = busyWalletId == conn.walletId

    VStack(alignment: .leading, spacing: 6) {
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Text(conn.name)
          .font(.system(size: 14, weight: .semibold))
          .foregroundStyle(Ink.text)
          .fixedSize(horizontal: false, vertical: true)
        Spacer(minLength: 6)
        Text(desc.label)
          .font(.system(size: 11, weight: .medium))
          .foregroundStyle(desc.color)
          .lineLimit(1).fixedSize(horizontal: true, vertical: false).layoutPriority(1)
      }

      let metaParts: [String] = [
        providerLabel(conn.provider) + (conn.suffix.map { " · 尾号 \($0)" } ?? ""),
        (conn.deviceName ?? "未记录设备") + (conn.thisDevice ? "（本机）" : ""),
        conn.intervalMinutes.map { "每 \($0) 分钟" },
      ].compactMap { $0 }
      Text(metaParts.joined(separator: " · "))
        .font(.system(size: 11.5)).monospacedDigit().foregroundStyle(Ink.text3)
        .fixedSize(horizontal: false, vertical: true)

      if conn.paused && conn.state != "paused" {
        Text("已暂停接收").font(.system(size: 11, weight: .medium)).foregroundStyle(Ink.amber)
      }
      if waitingSync {
        Text("等待同步生效…").font(.system(size: 11, weight: .medium)).foregroundStyle(Ink.amber)
      }

      let scopes = ["余额核对"] + conn.scope.map { formatScope($0).label }
      Text("范围：" + scopes.joined(separator: " · "))
        .font(.system(size: 11.5)).foregroundStyle(Ink.text2)

      VStack(alignment: .leading, spacing: 2) {
        Text("最近成功 \(localStamp(conn.lastSuccessAt)) · 最近尝试 \(localStamp(conn.lastAttemptAt))")
        Text(
          "余额采集 \(localStamp(conn.observedAt))"
            + (conn.nextCheckAt.map { " · 预计下次 \(localStamp($0))" } ?? "")
        )
      }
      .font(.system(size: 11)).monospacedDigit().foregroundStyle(Ink.text3)

      if let hint = desc.hint {
        Text(hint).font(.system(size: 11.5)).foregroundStyle(Ink.text3)
      }

      if conn.paused && conn.state == "disconnected" {
        Text("当前既已暂停接收又已撤销授权；重新接入前请先点击「恢复接收」解除停收。")
          .font(.system(size: 11.5)).foregroundStyle(Ink.amber)
      }

      if !conn.pending.isEmpty {
        Text("待复核币种：" + conn.pending.joined(separator: "、"))
          .font(.system(size: 11.5)).foregroundStyle(Ink.amber)
      }

      if let gapAt = conn.gapAt, !gapAt.isEmpty {
        Text("自 \(localStamp(gapAt)) 起可能缺少利息记录")
          .font(.system(size: 11.5)).monospacedDigit().foregroundStyle(Ink.amber)
      }

      if hasPendingError, let op = pendingOp {
        VStack(alignment: .leading, spacing: 6) {
          Text(Studio.treasuryErrorMessage(op.error, fallback: "停收设置存在同步冲突，请核对或采用服务器版本。"))
            .font(.system(size: 11.5)).foregroundStyle(Ink.danger)
          if op.state == "conflict" {
            Button("采用服务器版本") {
              Task { await adoptServerVersion(conn: conn, op: op) }
            }
            .font(.system(size: 12, weight: .medium))
            .buttonStyle(.bordered)
            .disabled(isBusy)
          }
        }
      }

      if let note = feedback[conn.walletId] {
        Text(note.text)
          .font(.system(size: 11.5))
          .foregroundStyle(note.isError ? Ink.danger : Ink.live)
      }

      HStack(spacing: 10) {
        Button(waitingSync ? "等待同步…" : conn.paused ? "恢复接收" : "暂停接收") {
          Task { await runTogglePause(conn) }
        }
        .font(.system(size: 12, weight: .medium))
        .buttonStyle(.bordered)
        .disabled(waitingSync || isBusy)

        if conn.state != "disconnected" {
          Button(isBusy ? "撤销中…" : "撤销授权", role: .destructive) {
            revokeTarget = conn
          }
          .font(.system(size: 12))
          .buttonStyle(.bordered)
          .disabled(isBusy)
        }
      }
      .padding(.top, 2)
    }
    .padding(.vertical, 4)
  }

  private func runTogglePause(_ conn: TreasuryConnectionItem) async {
    feedback[conn.walletId] = (false, "等待同步生效…")
    let targetPaused = !conn.paused
    switch await studio.toggleTreasuryWalletPause(walletId: conn.walletId, paused: targetPaused) {
    case .failed(let err):
      pauseIntents.removeValue(forKey: conn.walletId)
      feedback[conn.walletId] = (true, err)
    case .alreadyMatches:
      pauseIntents.removeValue(forKey: conn.walletId)
      verifyPauseOutcome(
        walletId: conn.walletId,
        targetPaused: targetPaused,
        fromVersion: conn.version,
        serverState: studio.treasuryConnections
      )
    case .queued:
      pauseIntents[conn.walletId] = PauseIntent(targetPaused: targetPaused, fromVersion: conn.version)
      if [.offline, .unreachable, .unauthorized].contains(studio.syncState) {
        feedback[conn.walletId] = (true, "当前离线或无法连接同步服务，修改暂存本机，尚未同步到服务器。")
      }
    }
  }

  private func adoptServerVersion(conn: TreasuryConnectionItem, op: PendingOperation) async {
    busyWalletId = conn.walletId
    defer { busyWalletId = nil }
    pauseIntents.removeValue(forKey: conn.walletId)
    await studio.resolve(op, keep: false)
    await studio.sync()
    let latest = await studio.refreshTreasuryConnections()
    if case .loaded(let payload) = latest,
      let refreshed = payload.connections.first(where: { $0.walletId == conn.walletId })
    {
      feedback[conn.walletId] = (
        false,
        refreshed.paused
          ? "已采用服务器版本：当前为已暂停接收。"
          : "已采用服务器版本：当前仍在正常接收（未停收）。"
      )
    } else {
      feedback[conn.walletId] = (true, "已放弃冲突修改，但重新读取服务器状态失败，请稍后刷新核对。")
    }
  }

  private func clearStaleFeedback() {
    for key in Array(feedback.keys) where pauseIntents[key] == nil && busyWalletId != key {
      feedback.removeValue(forKey: key)
    }
  }

  private func reconcilePauseIntents(previousPendingKey: String) {
    let walletOps = Dictionary(
      studio.pending
        .filter { $0.entityType == "wallet" }
        .map { ($0.entityId, $0) },
      uniquingKeysWith: { _, latest in latest }
    )
    // If a conflicted/errored wallet op was cleared outside this card (e.g., Settings), clear stale error feedback & refresh.
    let prevTokens = Set(previousPendingKey.split(separator: "|").map(String.init))
    for token in prevTokens {
      let parts = token.split(separator: ":").map(String.init)
      guard parts.count == 2, ["error", "conflict"].contains(parts[1]) else { continue }
      let walletId = parts[0]
      if walletOps[walletId] == nil && pauseIntents[walletId] == nil {
        feedback.removeValue(forKey: walletId)
        Task { await studio.refreshTreasuryConnections() }
      }
    }

    for (walletId, intent) in pauseIntents {
      if let op = walletOps[walletId] {
        if op.state == "error" || op.state == "conflict" {
          pauseIntents.removeValue(forKey: walletId)
          feedback[walletId] = (
            true,
            Studio.treasuryErrorMessage(op.error, fallback: "停收设置同步冲突或被拒绝，请先处理冲突。")
          )
        } else if [.offline, .unreachable, .unauthorized].contains(studio.syncState) {
          feedback[walletId] = (true, "当前离线或无法连接同步服务，修改暂存本机，尚未同步到服务器。")
        }
        continue
      }
      // Outbox operation disappeared: verify against fresh server payload before claiming success.
      pauseIntents.removeValue(forKey: walletId)
      Task {
        let latest = await studio.refreshTreasuryConnections()
        verifyPauseOutcome(
          walletId: walletId,
          targetPaused: intent.targetPaused,
          fromVersion: intent.fromVersion,
          serverState: latest
        )
      }
    }
  }

  private func verifyPauseOutcome(
    walletId: String,
    targetPaused: Bool,
    fromVersion: Int,
    serverState: TreasuryConnectionsLoadState
  ) {
    if let op = studio.pending.first(where: { $0.entityType == "wallet" && $0.entityId == walletId }) {
      if op.state == "error" || op.state == "conflict" {
        feedback[walletId] = (true, Studio.treasuryErrorMessage(op.error, fallback: "停收设置同步冲突或被拒绝，请先处理冲突。"))
      } else {
        feedback[walletId] = (true, "修改仍在等待同步，尚未确认生效。")
      }
      return
    }
    if [.offline, .unreachable, .unauthorized, .local, .upgradeRequired].contains(studio.syncState) {
      feedback[walletId] = (true, "当前未连上同步服务，无法确认服务器停收状态。")
      return
    }
    guard case .loaded(let payload) = serverState else {
      feedback[walletId] = (true, "未能重新读取服务器状态，无法确认停收设置是否生效。")
      return
    }
    guard let conn = payload.connections.first(where: { $0.walletId == walletId }) else {
      feedback[walletId] = (true, "未在服务器连接列表中找到该钱包，请刷新核对。")
      return
    }
    let localMatches = studio.record(walletId, in: "wallet")?.flag("syncPaused") == targetPaused
    if conn.paused == targetPaused && conn.version >= fromVersion && localMatches {
      feedback[walletId] = (false, targetPaused ? "已暂停接收（已同步生效）" : "已恢复接收（已同步生效）")
    } else {
      feedback[walletId] = (
        true,
        conn.paused
          ? "未按预期生效，服务器当前为已暂停接收。"
          : "未按预期生效，服务器当前仍在正常接收（未停收）。"
      )
    }
  }

  private func runDisconnect(_ conn: TreasuryConnectionItem) async {
    revokeTarget = nil
    busyWalletId = conn.walletId
    defer { busyWalletId = nil }
    let res = await studio.disconnectTreasuryConnection(walletId: conn.walletId, version: conn.version)
    feedback[conn.walletId] = (!res.ok, res.message)
  }
}
