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

  func testSharedCostVectors() throws {
    let root = (0..<6).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
    let file = root.appendingPathComponent("fixtures/treasury-cost-vectors.json")
    let vectors = try JSONDecoder().decode([Vector].self, from: Data(contentsOf: file))
    func text(_ value: Decimal?) -> JSONValue {
      value.map { .string(NSDecimalNumber(decimal: $0).stringValue) } ?? .null
    }
    for vector in vectors {
      let assetId = "asset"
      let assets = [record(assetId, "asset", vector.asset)]
      let wallets = vector.actual.keys.map { record($0, "wallet", ["category": vector.asset["kind"]!]) }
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
        "unrealizedPnl": text(cost.unrealizedPnl), "unrealizedReturnPct": text(cost.unrealizedReturnPct),
        "points": .array(cost.points.map { .object([
          "id": .string($0.id), "at": .string($0.at), "kind": .string($0.kind.rawValue), "averageCost": text($0.averageCost),
        ]) }),
      ]
      XCTAssertEqual(actual, vector.expected, vector.name)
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
