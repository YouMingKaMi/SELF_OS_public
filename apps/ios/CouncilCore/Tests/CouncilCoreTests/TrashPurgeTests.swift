import XCTest

@testable import CouncilCore

@MainActor
final class TrashPurgeTests: XCTestCase {
  func testReferencedDomainCannotBeRemoved() async throws {
    let store = try CouncilStore(path: ":memory:")
    let parent = trashRecord(1, type: "domain", data: ["name": .string("x")])
    let child = trashRecord(2, type: "document", data: ["domainId": .string(parent.id)])
    try await store.apply([parent, child], cursor: "2")
    do {
      try await store.remove(parent)
      XCTFail("Unexpected deletion")
    } catch CouncilStore.StoreError.stillReferenced {}
  }

  func testLocalPurgeProtectsLiveReferencesAndDeletesConfirmedChildrenFirst() async throws {
    let store = try CouncilStore(path: ":memory:")
    let parent = trashRecord(1, type: "storageBox", deleted: true, data: ["name": .string("Root")])
    var child = trashRecord(2, type: "storageBox", data: ["parentId": .string(parent.id)])
    let live = trashRecord(3)
    let other = trashRecord(4, deleted: true, at: "2026-12-01T00:00:00.100Z")
    try await store.apply([parent, child, live, other], cursor: "4")
    let sorted = try await store.deletedRecords()
    XCTAssertEqual(sorted.map(\.id), [other.id, parent.id])
    let blocked = try await store.purgeLocalTrash(targets: [
      (parent.type, parent.id), (live.type, live.id), ("department", trashId(99)),
    ])
    XCTAssertEqual(blocked.purged, 0)
    XCTAssertEqual(Set(blocked.skipped.map(\.reason)), [
      "NOT_DELETED", "NOT_FOUND", "REFERENCED_BY_LIVE_RECORD",
    ])

    child.deleted = true
    child.version += 1
    try await store.apply([child], cursor: "5")
    let incomplete = try await store.purgeLocalTrash(targets: [(parent.type, parent.id)])
    XCTAssertEqual(incomplete.skipped.first?.reason, "REFERENCED_BY_TRASHED_RECORD")
    let result = try await store.purgeLocalTrash()
    XCTAssertEqual(result.purged, 3)
    let ordered = result.purgedItems.map(\.entityId)
    XCTAssertLessThan(try XCTUnwrap(ordered.firstIndex(of: child.id)), try XCTUnwrap(ordered.firstIndex(of: parent.id)))
    let remaining = try await store.records(type: parent.type, includeDeleted: true)
    let untouched = try await store.record(type: live.type, id: live.id)
    XCTAssertEqual(remaining, [])
    XCTAssertEqual(untouched, live)
  }

  func testLocalOnlyQueuedCreationCanBePurgedWithoutTouchingUnrelatedWrites() async throws {
    let store = try CouncilStore(path: ":memory:")
    let id = try await store.put(type: "department", data: ["name": .string("Only on device")])
    let existing = try await store.record(type: "department", id: id)
    try await store.remove(XCTUnwrap(existing))
    let kept = try await store.put(type: "department", data: ["name": .string("Keep draft")])
    let confirmed = try await store.deletedRecords()
    let projected = try await store.deletedRecords(includePending: true)
    XCTAssertEqual(confirmed, [])
    XCTAssertEqual(projected.map(\.id), [id])
    let result = try await store.purgeLocalTrash(targets: [("department", id)])
    let operations = try await store.operations()
    let gone = try await store.record(type: "department", id: id)
    XCTAssertEqual(result.purgedItems.map(\.entityId), [id])
    XCTAssertEqual(operations.map(\.entityId), [kept])
    XCTAssertNil(gone)
  }

  func testUnpairedBuiltinPurgePreservesTheUnsentHiddenDepartmentWrite() async throws {
    let store = try CouncilStore(path: ":memory:")
    let spec = WorkspaceRules.builtinDepartmentSpecs[0]
    let id = try await store.put(type: "department", data: ["name": .string("Edited")], id: spec.id)
    let existing = try await store.record(type: "department", id: id)
    let record = try XCTUnwrap(existing)
    try await store.commitTogether([
      BatchWrite(type: "workspaceConfig", id: WorkspaceRules.workspaceConfigID, baseVersion: 0,
        action: .put, data: ["hiddenDepartments": .array([.string(spec.key)])]),
      BatchWrite(type: record.type, id: record.id, baseVersion: record.version, action: .delete),
    ])
    let result = try await store.purgeLocalTrash()
    XCTAssertEqual(result.purgedItems.map(\.entityId), [id])
    let operations = try await store.operations()
    XCTAssertEqual(operations.count, 1)
    let op = try XCTUnwrap(operations.first)
    XCTAssertNil(op.batchId)
    XCTAssertEqual(try JSONDecoder().decode(Command.self, from: op.data).action, "put")
    let config = try await store.record(type: "workspaceConfig", id: WorkspaceRules.workspaceConfigID)
    let hidden = try XCTUnwrap(config?.data["hiddenDepartments"]?.stringsValue)
    let folders = WorkspaceRules.resolveDepartmentFolders(departments: [], hiddenDepartments: hidden)
    XCTAssertFalse(folders.contains { $0.id == id })
  }

  func testPairedPurgeUsesDeviceCredentialsAndImmediatelyAdoptsSnapshotKeepingDrafts() async throws {
    let store = try CouncilStore(path: ":memory:")
    let trashed = trashRecord(5, deleted: true)
    let live = trashRecord(6)
    let known = SyncScope(datasetId: trashId(80), generation: trashId(81))
    let rotated = SyncScope(datasetId: known.datasetId, generation: trashId(82))
    let device = trashId(83)
    try await store.apply([trashed, live], cursor: "2")
    try await store.metadata("scope", value: String(decoding: JSONEncoder().encode(known), as: UTF8.self))
    try await store.metadata("device", value: device)
    try await store.remove(trashed)
    try await store.put(type: live.type, data: ["name": .string("Unrelated draft")], id: live.id, editBase: live)
    let transport = PurgeTransport(store: store, trashed: trashed, live: live, device: device, rotated: rotated)
    let client = SyncClient(store: store, send: { try await transport.respond($0) })
    let result = try await client.purgeTrash(baseURL: URL(string: "https://fixture.invalid")!,
      token: "fixture-token", targets: [(trashed.type, trashed.id)])
    XCTAssertEqual(result.purgedItems, [.init(entityType: trashed.type, entityId: trashed.id)])
    XCTAssertEqual(result.state?.generation, rotated.generation)
    let saved = try await store.metadata("scope")
    XCTAssertEqual(try JSONDecoder().decode(SyncScope.self, from: Data((saved ?? "").utf8)), rotated)
    let deleted = try await store.deletedRecords()
    let pending = try await store.operations()
    XCTAssertEqual(deleted, [])
    XCTAssertEqual(pending.map(\.entityId), [live.id])
    XCTAssertEqual(pending.map(\.state), ["error"])
    try await store.settle(live.id, keepLocal: true)
    let draft = try await store.record(type: live.type, id: live.id)
    XCTAssertEqual(draft?.data["name"], .string("Unrelated draft"))
  }
}

private func trashId(_ n: Int) -> String {
  "b0000000-0000-4000-8000-" + String(format: "%012d", n)
}

private func trashRecord(
  _ n: Int, type: String = "department", deleted: Bool = false,
  data: [String: JSONValue] = ["name": .string("Fixture")], at: String = "2026-12-01T00:00:00Z"
) -> Record {
  Record(id: trashId(n), type: type, version: 1, data: data, deleted: deleted, updatedAt: at)
}

private actor PurgeTransport {
  let store: CouncilStore
  let trashed: Record
  let live: Record
  let device: String
  let rotated: SyncScope
  let snapshotId = trashId(84)

  init(store: CouncilStore, trashed: Record, live: Record, device: String, rotated: SyncScope) {
    self.store = store
    self.trashed = trashed
    self.live = live
    self.device = device
    self.rotated = rotated
  }

  func respond(_ request: URLRequest) async throws -> (Data, Int) {
    XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer fixture-token")
    let state = SyncDatasetState(datasetId: rotated.datasetId, generation: rotated.generation,
      watermark: "2", scopeRequired: true)
    let encoder = JSONEncoder()
    switch request.url?.path {
    case "/v1/trash/purge":
      XCTAssertEqual(request.httpMethod, "POST")
      XCTAssertEqual(request.value(forHTTPHeaderField: "x-device-id"), device)
      let payload = try XCTUnwrap(JSONSerialization.jsonObject(with: request.httpBody ?? Data()) as? [String: Any])
      XCTAssertNil(payload["all"])
      XCTAssertEqual(payload["items"] as? [[String: String]],
        [["entityType": trashed.type, "entityId": trashed.id]])
      let result = PurgeTrashResponse(purged: 1, skipped: [],
        purgedItems: [.init(entityType: trashed.type, entityId: trashed.id)],
        state: .init(datasetId: state.datasetId, generation: state.generation,
          watermark: state.watermark, scopeRequired: true))
      return (try encoder.encode(result), 200)
    case "/v1/sync-state":
      let oldRow = try await store.record(type: trashed.type, id: trashed.id)
      XCTAssertNil(oldRow, "The local tombstone is removed before catch-up begins")
      return (try encoder.encode(state), 200)
    case "/v1/snapshots":
      return (try encoder.encode(SyncSnapshot(datasetId: rotated.datasetId, generation: rotated.generation,
        watermark: "2", snapshotId: snapshotId, total: 1, expiresAt: "2026-12-01T01:00:00Z")), 200)
    case "/v1/snapshots/" + snapshotId:
      return (try encoder.encode(SyncSnapshotPage(datasetId: rotated.datasetId, generation: rotated.generation,
        watermark: "2", snapshotId: snapshotId, total: 1, expiresAt: "2026-12-01T01:00:00Z",
        records: [live], nextPosition: nil)), 200)
    case "/v1/changes":
      XCTAssertTrue(request.url?.query?.contains("generation=" + rotated.generation) == true)
      return (try encoder.encode(Changes(changes: [], nextCursor: "2", hasMore: false)), 200)
    default:
      XCTFail("Unexpected request: \(request.url?.path ?? "?")")
      return (Data(), 404)
    }
  }
}
