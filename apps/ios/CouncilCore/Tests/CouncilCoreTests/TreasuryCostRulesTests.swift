import class GRDB.DatabaseQueue
import XCTest

@testable import CouncilCore

final class TreasuryCostRulesTests: XCTestCase {
  private struct Vector: Decodable {
    let name: String
    let asset: [String: String]
    let actual: [String: String]
    let live: String?
    let entries: [[String: String]]
    let expected: [String: JSONValue]
  }

  private func record(_ id: String, _ type: String, _ data: [String: String]) -> Record {
    Record(id: id, type: type, version: 1, data: data.mapValues(JSONValue.string), deleted: false, updatedAt: "")
  }

  func testPendingCoverageAndMissingWallet() throws {
    let asset = record("a", "asset", ["kind": "crypto", "symbol": "BTC"])
    var wallet = record("w", "wallet", [:])
    wallet.data["syncUnverified"] = .array([.string("BTC")])
    let buy = record("b", "walletEntry", ["mode": "delta", "quantity": "1", "costKind": "buy",
      "costAmount": "10", "assetId": "a", "walletId": "w", "at": "2026-01-01T00:00:00Z"])
    let pending = TreasuryCostRules.treasuryCosts(assets: [asset], entries: [buy], actualQuantities: ["a": 1], wallets: [wallet])
    XCTAssertEqual(pending["a"]?.status, .unreconciled)
    let excluded = TreasuryCostRules.treasuryCosts(assets: [asset], entries: [buy], actualQuantities: [:], wallets: [])
    XCTAssertEqual(excluded["a"]?.coveredQuantity, 0)
  }

  func testCNYGainsUseBookPriceAndFlagPartialProceeds() {
    let asset = record("a", "asset", ["kind": "stock", "currency": "CNY", "manualPrice": "20",
      "costBasisAt": "2026-01-01T00:00:00Z", "costBasisQuantity": "10", "costBasisAmount": "100"])
    let sale = ["assetId": "a", "mode": "delta", "quantity": "-1", "costKind": "sell"]
    let entries = [
      record("x", "walletEntry", sale.merging(["at": "2026-01-02T00:00:00Z", "costAmount": "15"]) { _, b in b }),
      record("y", "walletEntry", sale.merging(["at": "2026-01-03T00:00:00Z"]) { _, b in b })
    ]
    let cost = TreasuryCostRules.treasuryCosts(assets: [asset], entries: entries,
      actualQuantities: ["a": 8], valuationPrices: ["a": 10])["a"]
    XCTAssertEqual(cost?.missingSalePrices, 1)
    XCTAssertEqual(cost?.realizedPnl, 5)
    XCTAssertEqual(cost?.unrealizedPnl, 0)
  }

  func testSharedCostVectors() throws {
    let root = (0..<6).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
    let vectors = try ["fixtures/treasury-cost-vectors.json", "tests/treasury-okx-precision-vectors.json",
                       "modules/treasury/tests/cost-usability-vectors.json"].flatMap {
      try JSONDecoder().decode([Vector].self, from: Data(contentsOf: root.appendingPathComponent($0)))
    }
    func text(_ value: Decimal?) -> JSONValue {
      value.map { .string(NSDecimalNumber(decimal: $0).stringValue) } ?? .null
    }
    for vector in vectors {
      let assetId = "asset"
      let assets = [record(assetId, "asset", vector.asset)]
      let category = vector.asset["kind"] == "fiat" ? "bank" : vector.asset["kind"]!
      let wallets = vector.actual.keys.map { record($0, "wallet", ["category": category]) }
      let entries = vector.entries.map { source in
        var data = source
        let id = data.removeValue(forKey: "id")!
        data["mode"] = "delta"
        data["assetId"] = assetId
        return record(id, "walletEntry", data)
      }
      let snapshots = vector.actual.map { walletId, quantity in
        record("snapshot-" + walletId, "walletEntry", ["walletId": walletId, "assetId": assetId,
          "quantity": quantity, "mode": "set", "at": "2026-11-30T00:00:00Z"])
      }
      let report = TreasuryRules.report(wallets: wallets, assets: assets, entries: entries + snapshots)
      let live = vector.live.flatMap { Decimal(string: $0) }.map { [assetId: $0] } ?? [:]
      let cost = try XCTUnwrap(TreasuryCostRules.treasuryCosts(
        assets: assets, entries: entries, actualQuantities: report.assets.mapValues(\.quantity), livePrices: live)[assetId])
      let actual: [String: JSONValue] = [
        "currency": .string(cost.currency), "hasCost": .bool(cost.hasCost), "coveredQuantity": text(cost.coveredQuantity),
        "totalCost": text(cost.totalCost), "averageCost": text(cost.averageCost), "actualQuantity": text(cost.actualQuantity),
        "unreconciledDelta": text(cost.unreconciledDelta), "status": .string(cost.status.rawValue),
        "realizedPnl": text(cost.realizedPnl), "unrealizedPnl": text(cost.unrealizedPnl),
        "unrealizedReturnPct": text(cost.unrealizedReturnPct),
        "points": .array(cost.points.map { .object([
          "id": .string($0.id), "at": .string($0.at), "kind": .string($0.kind.rawValue), "averageCost": text($0.averageCost),
        ]) }),
      ]
      XCTAssertEqual(actual, ["realizedPnl": JSONValue.null].merging(vector.expected) { _, value in value }, vector.name)
    }
  }

  func testCostOnlyRowsAreInvisibleToHistoricValuation() throws {
    let wallets = [record("wallet", "wallet", ["category": "crypto"])]
    let assets = [record("asset", "asset", ["kind": "crypto"])]
    let balance = record("balance", "walletEntry", ["walletId": "wallet", "assetId": "asset",
      "mode": "set", "quantity": "1", "unitPrice": "7", "at": "2026-11-01T00:00:00Z"])
    let cost = record("cost", "walletEntry", ["walletId": "wallet", "assetId": "asset",
      "mode": "delta", "quantity": "0", "unitPrice": "777", "at": "2026-11-02T00:00:00Z",
      "costKind": "buy", "costQuantity": "0.01", "costAmount": "700"])
    let empty = TreasuryRules.report(wallets: wallets, assets: assets, entries: [cost])
    XCTAssertTrue(empty.points.isEmpty)
    XCTAssertTrue(try XCTUnwrap(empty.assets["asset"]).byWallet.isEmpty)
    let total = TreasuryRules.report(wallets: wallets, assets: assets, entries: [balance, cost])
    XCTAssertEqual(total.points.map(\.id), ["balance"])
    XCTAssertEqual(total.total, 7)
    let history = TreasuryRules.report(wallets: wallets, assets: assets, entries: [balance, cost],
      historyOf: TreasurySelection(wallets: [], assets: ["asset"]))
    XCTAssertEqual(history.history.map(\.value), [7])
  }

  func testStablecoinReplayIgnoresHistoricalBasisAndManualTrades() throws {
    for symbol in ["usdt", "usdc", "dai", "fdusd", "usde", "pyusd"] {
      XCTAssertTrue(TreasuryCostRules.isStablecoin(record("asset", "asset", ["kind": "crypto", "symbol": " \(symbol) "])))
    }
    XCTAssertFalse(TreasuryCostRules.isStablecoin(record("asset", "asset", ["kind": "crypto", "symbol": "BTC"])))
    XCTAssertFalse(TreasuryCostRules.isStablecoin(record("stock", "asset", ["kind": "stock", "symbol": "USDT"])))

    let asset = record("asset", "asset", ["kind": "crypto", "symbol": " usdt ", "currency": "CNY",
      "costBasisAt": "2026-11-01T00:00:00Z", "costBasisQuantity": "5", "costBasisAmount": "35"])
    let entries = [
      record("buy", "walletEntry", ["assetId": asset.id, "mode": "delta", "at": "2026-11-02T00:00:00Z",
        "quantity": "1", "costKind": "buy", "costAmount": "7"]),
      record("sell", "walletEntry", ["assetId": asset.id, "mode": "delta", "at": "2026-11-02T00:00:00Z",
        "quantity": "-7", "costKind": "sell"]),
    ]
    let cost = try XCTUnwrap(TreasuryCostRules.treasuryCosts(
      assets: [asset], entries: entries, actualQuantities: [asset.id: 2.5], livePrices: [asset.id: 7])[asset.id])
    XCTAssertEqual(cost, TreasuryCost(
      currency: "CNY", hasCost: false, hasBasis: false, oversold: false, coveredQuantity: 0, totalCost: 0,
      averageCost: nil, actualQuantity: 2.5, unreconciledDelta: 2.5, status: .none, missingSalePrices: 0, realizedPnl: nil, unrealizedPnl: nil,
      unrealizedReturnPct: nil, coveredUnrealizedPnl: nil, coveredUnrealizedReturnPct: nil, points: []))
  }

  func testOnlyValidBasisEnablesAutomaticReplayAndEmptyBasisIncludesItsInstant() throws {
    let at = "2026-11-01T00:00:00Z"
    func entry(_ id: String, _ fields: [String: String]) -> Record {
      record(id, "walletEntry", ["assetId": "asset", "mode": "delta", "at": at].merging(fields) { _, value in value })
    }
    let entries = [
      entry("manual", ["quantity": "1", "costKind": "buy", "costAmount": "20"]),
      entry("sell", ["at": "2026-11-02T00:00:00Z", "quantity": "-1", "costKind": "sell"]),
      entry("buy", ["quantity": "0", "costKind": "buy", "costQuantity": "1", "costAmount": "10", "costSourceId": "order"]),
      entry("earn", ["quantity": "0", "costKind": "yield", "costQuantity": "1", "costAmount": "0", "costSourceId": "yield"]),
    ]
    func replay(at: String = "", quantity: String = "", amount: String = "") throws -> TreasuryCost {
      let assets = [record("asset", "asset", ["costBasisAt": at, "costBasisQuantity": quantity, "costBasisAmount": amount])]
      return try XCTUnwrap(TreasuryCostRules.treasuryCosts(
        assets: assets, entries: entries, actualQuantities: ["asset": Decimal(string: "2.00000001")!],
        livePrices: ["asset": 20])["asset"])
    }
    for cost in [try replay(), try replay(at: at, quantity: "0", amount: "1"),
                 try replay(at: "invalid", quantity: "0", amount: "0")] {
      XCTAssertFalse(cost.hasBasis)
      XCTAssertEqual(cost.points.map(\.id), ["manual", "sell"])
    }
    let cost = try replay(at: at, quantity: "0", amount: "0")
    XCTAssertTrue(cost.hasBasis)
    XCTAssertNil(cost.points.first?.averageCost)
    XCTAssertEqual(cost.points.map(\.id), ["asset", "buy", "earn", "manual", "sell"])
    XCTAssertEqual(cost.status, .unreconciled)
    XCTAssertNil(cost.unrealizedPnl)
    XCTAssertEqual(cost.coveredUnrealizedPnl, 20)
    XCTAssertEqual(cost.coveredUnrealizedReturnPct, 100)
    let oversold = try replay(at: at, quantity: "0.5", amount: "5")
    XCTAssertEqual(oversold.points.map(\.id), ["asset", "sell"])
    XCTAssertTrue(oversold.oversold)
  }

  func testPositiveQuoteBelowFixedPrecisionHasNoGain() throws {
    let assets = [record("asset", "asset", [
      "costBasisAt": "2026-11-01T00:00:00Z", "costBasisQuantity": "1", "costBasisAmount": "20",
    ])]
    let price = Decimal(sign: .plus, exponent: -13, significand: 1)
    let cost = try XCTUnwrap(TreasuryCostRules.treasuryCosts(
      assets: assets, entries: [], actualQuantities: ["asset": 1], livePrices: ["asset": price])["asset"])
    XCTAssertEqual(cost.status, .reconciled)
    XCTAssertNil(cost.unrealizedPnl)
    XCTAssertNil(cost.unrealizedReturnPct)
    XCTAssertNil(cost.coveredUnrealizedPnl)
    XCTAssertNil(cost.coveredUnrealizedReturnPct)
  }

  func testEmptyBasisDistinguishesZeroFromSmallestPositiveHolding() throws {
    let assets = [record("asset", "asset", [
      "costBasisAt": "2026-11-01T00:00:00Z", "costBasisQuantity": "0", "costBasisAmount": "0",
    ])]
    for (actual, status) in [(Decimal.zero, TreasuryCostStatus.reconciled),
                             (Decimal(string: "0.000000000001")!, .unreconciled)] {
      let cost = try XCTUnwrap(TreasuryCostRules.treasuryCosts(
        assets: assets, entries: [], actualQuantities: ["asset": actual])["asset"])
      XCTAssertTrue(cost.hasBasis)
      XCTAssertTrue(cost.hasCost)
      XCTAssertEqual(cost.status, status)
      XCTAssertNil(cost.averageCost)
    }
  }
}

extension TreasuryCostRulesTests {
  func testLegacySQLiteRowsSurviveNullableCostColumns() async throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: directory) }
    let path = directory.appendingPathComponent("treasury.sqlite").path
    do {
      let legacy = try DatabaseQueue(path: path)
      try await legacy.write { db in
        try db.execute(sql: """
          CREATE TABLE treasury_assets (
            id TEXT PRIMARY KEY, version INTEGER, deleted INTEGER, updated_at TEXT,
            name TEXT, kind TEXT, symbol TEXT, manual_price TEXT
          );
          CREATE TABLE treasury_entries (
            id TEXT PRIMARY KEY, version INTEGER, deleted INTEGER, updated_at TEXT,
            wallet_id TEXT, asset_id TEXT, mode TEXT, quantity TEXT, at TEXT, unit_price TEXT
          );
          INSERT INTO treasury_assets VALUES ('asset', 3, 0, '2026-11-01T00:00:00Z', 'Bitcoin', 'crypto', 'BTC', '100');
          INSERT INTO treasury_entries VALUES ('entry', 4, 0, '2026-11-01T00:00:00Z',
            'wallet', 'asset', 'set', '0.00071526', '2026-11-01T00:00:00Z', '123');
          """)
      }
    }
    let store = try CouncilStore(path: path)
    let asset = try await store.record(type: "asset", id: "asset")
    let entry = try await store.record(type: "walletEntry", id: "entry")
    XCTAssertEqual(asset?.version, 3)
    XCTAssertEqual(AssetFields(try XCTUnwrap(asset)), AssetFields(name: "Bitcoin", symbol: "BTC", kind: "crypto", manualPrice: "100"))
    XCTAssertEqual(entry?.version, 4)
    XCTAssertEqual(WalletEntryFields(try XCTUnwrap(entry)), WalletEntryFields(walletId: "wallet", assetId: "asset",
      mode: "set", quantity: "0.00071526", at: "2026-11-01T00:00:00Z", unitPrice: "123"))
  }
}
