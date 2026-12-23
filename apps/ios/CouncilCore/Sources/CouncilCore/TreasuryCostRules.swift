import Foundation

public enum TreasuryCostKind: String, Codable, Sendable {
  case basis, buy, sell, yield
}

public enum TreasuryCostStatus: String, Codable, Sendable {
  case none, reconciled, unreconciled
}

public struct TreasuryCostPoint: Identifiable, Sendable, Equatable {
  public let id: String
  public let at: String
  public let kind: TreasuryCostKind
  public let averageCost: Decimal?
}

public struct TreasuryCost: Sendable, Equatable {
  public let currency: String
  public let hasCost: Bool
  public let hasBasis: Bool
  public let oversold: Bool
  public let coveredQuantity: Decimal
  public let totalCost: Decimal
  public let averageCost: Decimal?
  public let actualQuantity: Decimal
  public let unreconciledDelta: Decimal
  public let status: TreasuryCostStatus
  public let missingSalePrices: Int
  public let realizedPnl: Decimal?
  public let unrealizedPnl: Decimal?
  public let unrealizedReturnPct: Decimal?
  public let coveredUnrealizedPnl: Decimal?
  public let coveredUnrealizedReturnPct: Decimal?
  public let points: [TreasuryCostPoint]
}

public enum TreasuryCostRules {
  private static let stablecoinSymbols: Set<String> = ["USDT", "USDC", "DAI", "FDUSD", "USDE", "PYUSD"]

  public static func isStablecoin(_ asset: Record) -> Bool {
    asset.text("kind") == "crypto" && stablecoinSymbols.contains(
      asset.text("symbol").trimmingCharacters(in: .whitespacesAndNewlines).uppercased())
  }

  public static func skipsCostTracking(_ asset: Record) -> Bool {
    asset.text("kind") == "fiat" || isStablecoin(asset)
  }

  public static func isCostOnlyEntry(_ entry: Record) -> Bool {
    entry.text("mode") == "delta" && entry.text("quantity") == "0" &&
      (!entry.text("costKind").isEmpty || !entry.text("costSourceId").isEmpty)
  }

  public static func treasuryCosts(
    assets: [Record], entries: [Record], actualQuantities: [String: Decimal], livePrices: [String: Decimal] = [:],
    valuationPrices: [String: Decimal]? = nil, wallets: [Record]? = nil, now: Date? = nil
  ) -> [String: TreasuryCost] {
    let fractional = ISO8601DateFormatter()
    fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let iso = ISO8601DateFormatter()
    func instant(_ text: String) -> Date? {
      fractional.date(from: text) ?? iso.date(from: text)
    }
    let locale = Locale(identifier: "en_US_POSIX")
    func decimal(_ row: Record, _ key: String) -> Decimal? {
      let value = row.text(key).trimmingCharacters(in: .whitespacesAndNewlines)
      guard value.wholeMatch(of: #/-?[0-9]{1,18}(?:\.[0-9]{1,12})?/#) != nil else { return nil }
      return Decimal(string: value, locale: locale)
    }
    func fixed(_ value: Decimal) -> Decimal {
      var value = value
      var scaled = Decimal.zero
      NSDecimalRound(&scaled, &value, 12, value < 0 ? .up : .down)
      return scaled
    }

    let live = wallets?.filter { !$0.deleted }
    let walletIds = live.map { Set($0.map(\.id)) }
    let pending = Set(live?.flatMap { $0.data["syncUnverified"]?.stringsValue ?? [] } ?? [])
    let unique = Dictionary(entries.map { ($0.id, $0) }, uniquingKeysWith: { current, row in
      if row.version != current.version { return row.version > current.version ? row : current }
      return row.updatedAt >= current.updatedAt ? row : current
    })
    let events = Dictionary(grouping: unique.values.compactMap { row -> (row: Record, time: Date)? in
      guard walletIds?.contains(row.text("walletId")) ?? true,
            !row.deleted, row.text("mode") == "delta", !row.text("costKind").isEmpty,
            !row.text("assetId").isEmpty, let time = instant(row.text("at")), now.map({ time <= $0 }) ?? true else { return nil }
      return (row, time)
    }, by: { $0.row.text("assetId") })

    var costs: [String: TreasuryCost] = [:]
    for asset in assets where !asset.deleted {
      let quotedCurrency = asset.text("currency")
      let currency = quotedCurrency.isEmpty ? (asset.text("kind") == "crypto" ? "USD" : "CNY") : quotedCurrency
      let skipCost = skipsCostTracking(asset)
      let basisAt = asset.text("costBasisAt")
      var baseline: Date?
      var includesBasisInstant = false
      var points: [TreasuryCostPoint] = []
      var hasCost = false, oversold = false
      var quantity = Decimal.zero, total = Decimal.zero
      // Reuse the pre-sale ratio through consecutive sales to keep the average stable.
      var anchorQuantity = Decimal.zero, anchorCost = Decimal.zero
      var average: Decimal?
      var realizedPnl: Decimal?
      var missingSalePrices = 0
      func resetAverage() {
        anchorQuantity = quantity
        anchorCost = total
        average = quantity > 0 ? fixed(total / quantity) : nil
      }

      if !skipCost, basisAt.contains(#/T.*(?:Z|[+-][0-9]{2}:[0-9]{2})$/#),
         let time = instant(basisAt), now.map({ time <= $0 }) ?? true, let q = decimal(asset, "costBasisQuantity"), q >= 0,
         let amount = decimal(asset, "costBasisAmount"), amount >= 0, q > 0 || amount == 0 {
        baseline = time
        includesBasisInstant = q == 0
        hasCost = true
        quantity = q
        total = amount
        resetAverage()
        points.append(TreasuryCostPoint(id: asset.id, at: basisAt, kind: .basis, averageCost: average))
      }

      let ordered = skipCost ? [] : events[asset.id] ?? []
      for (row, time) in ordered.sorted(by: {
        if $0.time != $1.time { return $0.time < $1.time }
        let sell = $0.row.text("costKind") == "sell"
        if sell != ($1.row.text("costKind") == "sell") { return !sell }
        return $0.row.id < $1.row.id
      }) {
        let source = row.text("costSourceId").trimmingCharacters(in: .whitespacesAndNewlines)
        let automatic = !source.isEmpty
        if let baseline {
          if time < baseline || (time == baseline && !includesBasisInstant) { continue }
        } else if automatic {
          continue
        }
        guard let kind = TreasuryCostKind(rawValue: row.text("costKind")), let delta = decimal(row, "quantity")
        else { continue }
        let pure = isCostOnlyEntry(row)
        let q = decimal(row, "costQuantity") ?? (pure ? 0 : abs(delta))
        guard q > 0 else { continue }
        switch kind {
        case .buy where pure || delta > 0:
          guard let amount = decimal(row, "costAmount"), amount >= 0 else { continue }
          quantity += q
          total += amount
          resetAverage()
        case .yield where (automatic ? pure : !pure && delta > 0) && decimal(row, "costAmount") == 0:
          quantity += q
          resetAverage()
        case .sell where pure || delta < 0:
          let previousCost = total
          if q >= quantity {
            if q > quantity { oversold = true }
            quantity = 0
            total = 0
            resetAverage()
          } else {
            quantity -= q
            total = fixed(anchorCost * quantity / anchorQuantity)
          }
          if decimal(row, "costAmount") == nil { missingSalePrices += 1 }
          if !oversold, let proceeds = decimal(row, "costAmount"), proceeds >= 0 {
            realizedPnl = (realizedPnl ?? 0) + proceeds - (previousCost - total)
          }
        default: continue
        }
        hasCost = true
        points.append(TreasuryCostPoint(id: row.id, at: row.text("at"), kind: kind, averageCost: average))
      }

      let actual = fixed(actualQuantities[asset.id] ?? 0)
      let difference = actual - quantity
      let tolerance = Decimal(sign: .plus, exponent: -11, significand: 1)
      let quantityMismatch = (quantity == 0 && actual > 0) || abs(difference) > tolerance
      let pendingCost = asset.text("kind") == "crypto" &&
        pending.contains(asset.text("symbol").trimmingCharacters(in: .whitespacesAndNewlines).uppercased())
      let status: TreasuryCostStatus = pendingCost || oversold || (hasCost && quantityMismatch)
        ? .unreconciled : hasCost ? .reconciled : .none
      var gain: Decimal?, coveredGain: Decimal?
      let live = livePrices[asset.id].flatMap { price -> Decimal? in
        let rounded = fixed(price)
        return price != 0 && rounded == 0 ? nil : rounded
      }
      let price = currency == "CNY" && valuationPrices != nil ? valuationPrices?[asset.id]
        : live ?? (currency == "CNY" ? decimal(asset, "manualPrice") : nil)
      if !oversold, quantity > 0, let price, price >= 0 {
        coveredGain = quantity * price - total
        if status == .reconciled { gain = actual * price - total }
      }
      costs[asset.id] = TreasuryCost(
        currency: currency, hasCost: hasCost, hasBasis: baseline != nil, oversold: oversold,
        coveredQuantity: quantity, totalCost: total, averageCost: average,
        actualQuantity: actual, unreconciledDelta: difference, status: status,
        missingSalePrices: missingSalePrices, realizedPnl: oversold ? nil : realizedPnl, unrealizedPnl: gain.map(fixed),
        unrealizedReturnPct: total > 0 ? gain.map { fixed($0 * 100 / total) } : nil,
        coveredUnrealizedPnl: coveredGain.map(fixed),
        coveredUnrealizedReturnPct: total > 0 ? coveredGain.map { fixed($0 * 100 / total) } : nil, points: points)
    }
    return costs
  }
}
