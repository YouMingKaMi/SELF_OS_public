import XCTest
@testable import CouncilCore

final class SchemaUpgradeTests: XCTestCase {
  func testLegacyCacheRefillsBeforeSendingAndRetriesTransfersTogether() async throws {
    let path = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: path) }
    let scope = SyncScope(datasetId: UUID().uuidString, generation: UUID().uuidString)
    let records = [
      leg("out", peer: "in", wallet: "a", quantity: "-2"),
      leg("in", peer: "out", wallet: "b", quantity: "2"),
      fixture("food", "category", ["name": .string("Food"), "showMealTypes": .bool(true)]),
      fixture("packing", "checklist", ["name": .string("Packing"), "archived": .bool(true)]),
      fixture("a", "wallet", ["name": .string("Bank"), "category": .string("bank"), "currency": .string("USD")]),
      fixture("usd", "asset", ["name": .string("Dollar"), "kind": .string("fiat"), "currency": .string("USD")]),
    ]
    let cached = try CouncilStore(path: path.path)
    let legacyRecords = records.map { row in
      var row = row
      for field in ["transferPeerId", "showMealTypes", "archived"] { row.data[field] = nil }
      return row
    }
    try await cached.apply(legacyRecords, cursor: "6")
    try await cached.metadata("scope", value: String(decoding: JSONEncoder().encode(scope), as: UTF8.self))
    try await cached.remove(legacyRecords[0])
    try await cached.put(type: "category", data: ["name": .string("Old offline edit")], id: "food")
    try await cached.put(type: "idea", data: ["body": .string("Other offline edit")], id: "draft")
    // Match fe6ab16's columns after writing the rows it could represent.
    try await cached.database.write { db in
      try db.execute(sql: """
        ALTER TABLE treasury_entries DROP COLUMN transfer_peer_id;
        ALTER TABLE expense_categories DROP COLUMN show_meal_types;
        ALTER TABLE preparation_checklists DROP COLUMN archived;
        """)
    }

    let upgraded = try CouncilStore(path: path.path)
    do {
      try await upgraded.remove(legacyRecords[1])
      XCTFail("Existing entries must wait for the first successful refill")
    } catch CouncilStore.StoreError.schemaRefresh {}
    let server = UpgradeServer(scope: scope, records: records)
    let sync = SyncCoordinator(store: upgraded) { try await server.respond($0) }
    let endpoint = try XCTUnwrap(URL(string: "https://fixture.invalid"))
    do {
      try await sync.synchronize(baseURL: endpoint, token: "fixture")
      XCTFail("The first replay must observe the simulated disconnect")
    } catch URLError.notConnectedToInternet {}
    let oldCursor = try await upgraded.metadata("cursor")
    XCTAssertEqual(oldCursor, "6")
    try await sync.synchronize(baseURL: endpoint, token: "fixture")

    let held = try await upgraded.operations()
    XCTAssertEqual(held.map(\.entityId), ["out", "food"])
    XCTAssertEqual(held.map(\.state), ["error", "error"])
    XCTAssertTrue(held[0].recoveryDraft?.deleted == true)
    XCTAssertEqual(held[1].recoveryDraft?.text("name"), "Old offline edit")
    do {
      try await upgraded.settle("food", keepLocal: true)
      XCTFail("Legacy full writes must be edited again using the upgraded record")
    } catch CouncilStore.StoreError.schemaReview {}
    for row in records {
      let read = try await upgraded.record(type: row.type, id: row.id)
      XCTAssertEqual(read, row)
    }
    try await upgraded.settle("out", keepLocal: false)
    try await upgraded.settle("food", keepLocal: false)

    let out = try await upgraded.record(type: "walletEntry", id: "out")
    try await upgraded.remove(XCTUnwrap(out))
    do {
      try await sync.synchronize(baseURL: endpoint, token: "fixture")
      XCTFail("The first batch response is lost")
    } catch URLError.networkConnectionLost {}
    try await sync.synchronize(baseURL: endpoint, token: "fixture")
    let tombstone = try await upgraded.record(type: "walletEntry", id: "out")
    let deleted = try XCTUnwrap(tombstone)
    XCTAssertTrue(deleted.deleted)
    try await upgraded.put(type: deleted.type, data: deleted.data, id: deleted.id)
    try await sync.synchronize(baseURL: endpoint, token: "fixture")

    let fresh = [
      leg("new-out", peer: "new-in", wallet: "a", quantity: "-1"),
      leg("new-in", peer: "new-out", wallet: "b", quantity: "1"),
    ]
    do {
      try await upgraded.put(type: "walletEntry", data: fresh[0].data, id: fresh[0].id)
      XCTFail("A new transfer must also enter through the batch path")
    } catch CouncilStore.StoreError.pairedTransfer {}
    try await upgraded.putTogether(fresh.map { BatchPut(type: $0.type, id: $0.id, data: $0.data, version: 0) })
    for row in records.dropFirst(2) {
      let current = try await upgraded.record(type: row.type, id: row.id)
      var changed = try XCTUnwrap(current).data
      changed["name"] = .string(row.text("name") + " edited")
      try await upgraded.put(type: row.type, data: changed, id: row.id, editBase: current)
    }
    try await sync.synchronize(baseURL: endpoint, token: "fixture")
    let values = await server.records
    for (id, field) in [("food", "showMealTypes"), ("packing", "archived"), ("a", "category"), ("usd", "kind")] {
      XCTAssertEqual(values[id]?.data[field], records.first { $0.id == id }?.data[field])
      XCTAssertEqual(values[id]?.version, 2)
    }
    let batches = await server.batches
    XCTAssertEqual(batches.count, 4)
    XCTAssertEqual(batches[0], batches[1])
    XCTAssertEqual(batches.map { $0.commands.map(\.action) },
      [["delete", "delete"], ["delete", "delete"], ["put", "put"], ["put", "put"]])
    let refills = await server.refills
    XCTAssertEqual(refills, 2, "Only the failed refill should be repeated")
  }
}

private func fixture(_ id: String, _ type: String, _ data: [String: JSONValue]) -> Record {
  Record(id: id, type: type, version: 1, data: data, deleted: false, updatedAt: "2026-12-01T00:00:00Z")
}

private func leg(_ id: String, peer: String, wallet: String, quantity: String) -> Record {
  fixture(id, "walletEntry", ["walletId": .string(wallet), "assetId": .string("usd"), "mode": .string("delta"),
    "quantity": .string(quantity), "transferPeerId": .string(peer), "at": .string("2026-12-01T00:00:00Z")])
}

private actor UpgradeServer {
  struct Batch: Decodable, Equatable {
    struct Member: Decodable, Equatable {
      let entityId: String
      let action: String
      let baseVersion: Int
      let data: [String: JSONValue]?
    }
    let operationId: String
    let commands: [Member]
  }
  let scope: SyncScope
  var records: [String: Record]
  var batches: [Batch] = []
  var refills = 0
  private var lostReceipt: [Receipt] = []

  init(scope: SyncScope, records: [Record]) {
    self.scope = scope
    self.records = Dictionary(uniqueKeysWithValues: records.map { ($0.id, $0) })
  }

  func respond(_ request: URLRequest) throws -> (Data, Int) {
    let encoder = JSONEncoder()
    switch request.url?.path {
    case "/v1/sync-state":
      return (try encoder.encode(SyncDatasetState(datasetId: scope.datasetId, generation: scope.generation,
        watermark: "6", scopeRequired: true)), 200)
    case "/v1/changes":
      let cursor = URLComponents(url: try XCTUnwrap(request.url), resolvingAgainstBaseURL: true)?
        .queryItems?.first { $0.name == "cursor" }?.value
      if cursor == "0" { refills += 1 }
      // Deliver a partial first page, then fail on the second request before retrying from zero.
      if cursor == "0", refills == 1 {
        return (try encoder.encode(Changes(changes: [.init(revision: "1", entity: XCTUnwrap(records["in"]))],
          nextCursor: "1", hasMore: true)), 200)
      }
      if cursor == "1" { throw URLError(.notConnectedToInternet) }
      let changes = cursor == "0" ? records.values.map { Changes.Change(revision: "6", entity: $0) } : []
      return (try encoder.encode(Changes(changes: changes, nextCursor: "6", hasMore: false)), 200)
    case "/v1/commands":
      let command = try JSONDecoder().decode(Command.self, from: XCTUnwrap(request.httpBody))
      XCTAssertNotEqual(command.entityType, "walletEntry")
      var row = records[command.entityId] ?? fixture(command.entityId, command.entityType, [:])
      XCTAssertTrue(command.entityType == "idea" || command.action == "patch")
      row.data.merge(command.data ?? [:]) { _, new in new }
      row.version = command.baseVersion + 1
      records[row.id] = row
      return (try encoder.encode(Receipt(outcome: "accepted", entity: row, revision: "6")), 200)
    case "/v1/command-batches":
      let batch = try JSONDecoder().decode(Batch.self, from: XCTUnwrap(request.httpBody))
      batches.append(batch)
      XCTAssertEqual(batch.commands.count, 2)
      let effects: [Receipt]
      if batches.count == 2 {
        effects = lostReceipt
      } else {
        effects = batch.commands.map { command in
          var row = records[command.entityId] ?? fixture(command.entityId, "walletEntry", [:])
          row.data = command.data ?? row.data
          XCTAssertEqual(row.text("transferPeerId"), batch.commands.first { $0.entityId != row.id }?.entityId)
          XCTAssertEqual(records[row.id]?.version ?? 0, command.baseVersion)
          row.deleted = command.action == "delete"
          row.version = command.baseVersion + 1
          records[row.id] = row
          return Receipt(outcome: "accepted", entity: row, revision: "6")
        }
      }
      if batches.count == 1 {
        lostReceipt = effects
        throw URLError(.networkConnectionLost)
      }
      struct Result: Encodable { let outcome = "accepted"; let effects: [Receipt] }
      return (try encoder.encode(Result(effects: effects)), 200)
    default:
      XCTFail("Unexpected request: \(String(describing: request.url))")
      return (Data(), 404)
    }
  }
}
