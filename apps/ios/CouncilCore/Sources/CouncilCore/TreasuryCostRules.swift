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
  public let coveredQuantity: Decimal
  public let totalCost: Decimal
  public let averageCost: Decimal?
  public let actualQuantity: Decimal
  public let unreconciledDelta: Decimal
  public let status: TreasuryCostStatus
  public let unrealizedPnl: Decimal?
  public let unrealizedReturnPct: Decimal?
  public let points: [TreasuryCostPoint]
}

public enum TreasuryCostRules {
  public static func isCostOnlyEntry(_ entry: Record) -> Bool {
    entry.text("mode") == "delta" && entry.text("quantity") == "0" &&
      (!entry.text("costKind").isEmpty || !entry.text("costSourceId").isEmpty)
  }

  public static func treasuryCosts(
    assets: [Record], entries: [Record], actualQuantities: [String: Decimal], livePrices: [String: Decimal] = [:]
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

    let unique = Dictionary(entries.map { ($0.id, $0) }, uniquingKeysWith: { current, row in
      if row.version != current.version { return row.version > current.version ? row : current }
      return row.updatedAt >= current.updatedAt ? row : current
    })
    let events = Dictionary(grouping: unique.values.compactMap { row -> (row: Record, time: Date)? in
      guard !row.deleted, row.text("mode") == "delta", !row.text("costKind").isEmpty,
            !row.text("assetId").isEmpty, let time = instant(row.text("at")) else { return nil }
      return (row, time)
    }, by: { $0.row.text("assetId") })

    var costs: [String: TreasuryCost] = [:]
    let tolerance = Decimal(sign: .plus, exponent: -11, significand: 1)
    for asset in assets where !asset.deleted {
      let quotedCurrency = asset.text("currency")
      let currency = quotedCurrency.isEmpty ? (asset.text("kind") == "crypto" ? "USD" : "CNY") : quotedCurrency
      let basisAt = asset.text("costBasisAt")
      var baseline: Date?
      var points: [TreasuryCostPoint] = []
      var hasCost = false, oversold = false
      var quantity = Decimal.zero, total = Decimal.zero
      // Reuse the pre-sale ratio through consecutive sales to keep the average stable.
      var anchorQuantity = Decimal.zero, anchorCost = Decimal.zero
      var average: Decimal?
      func resetAverage() {
        anchorQuantity = quantity
        anchorCost = total
        average = quantity > 0 ? fixed(total / quantity) : nil
      }

      if let time = instant(basisAt), let q = decimal(asset, "costBasisQuantity"), q > 0,
         let amount = decimal(asset, "costBasisAmount"), amount >= 0 {
        baseline = time
        hasCost = true
        quantity = q
        total = amount
        resetAverage()
        points.append(TreasuryCostPoint(id: asset.id, at: basisAt, kind: .basis, averageCost: average))
      }

      for (row, time) in (events[asset.id] ?? []).sorted(by: {
        $0.time == $1.time ? $0.row.id < $1.row.id : $0.time < $1.time
      }) {
        if let baseline, time <= baseline { continue }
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
        case .yield where pure && decimal(row, "costAmount") == 0:
          quantity += q
          resetAverage()
        case .sell where delta < 0:
          if q >= quantity {
            if q > quantity { oversold = true }
            quantity = 0
            total = 0
            resetAverage()
          } else {
            quantity -= q
            total = fixed(anchorCost * quantity / anchorQuantity)
          }
        default: continue
        }
        hasCost = true
        points.append(TreasuryCostPoint(id: row.id, at: row.text("at"), kind: kind, averageCost: average))
      }

      let actual = fixed(actualQuantities[asset.id] ?? 0)
      let difference = actual - quantity
      let status: TreasuryCostStatus = oversold || (hasCost && abs(difference) > tolerance)
        ? .unreconciled : hasCost ? .reconciled : .none
      var gain: Decimal?
      if status == .reconciled, quantity > 0, let price = livePrices[asset.id], price >= 0 {
        gain = actual * fixed(price) - total
      }
      costs[asset.id] = TreasuryCost(
        currency: currency, hasCost: hasCost, coveredQuantity: quantity, totalCost: total, averageCost: average,
        actualQuantity: actual, unreconciledDelta: difference, status: status, unrealizedPnl: gain.map(fixed),
        unrealizedReturnPct: total > 0 ? gain.map { fixed($0 * 100 / total) } : nil, points: points)
    }
    return costs
  }
}
