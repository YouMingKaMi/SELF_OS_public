import class GRDB.DatabaseQueue
import XCTest

@testable import CouncilCore

@MainActor
final class WorkspaceConfigTests: XCTestCase {
  private struct Vectors: Decodable {
    struct AliasCase: Decodable {
      let raw: String?
      let parsed: [String: String]
      let canonical: String?
    }

    struct Department: Decodable {
      let id: String
      let key: String
      let features: [String]
      let defaultIcon: String
    }

    let builtinDepartments: [Department]
    let presetEnabledFeatures: [String: [String]]
    let aliasCases: [AliasCase]

    static func load() throws -> Self {
      let root = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      let data = try Data(contentsOf: root.appendingPathComponent("fixtures/workspace-config-vectors.json"))
      return try JSONDecoder().decode(Self.self, from: data)
    }
  }

  func testPresetsAndFeatureVisibility() throws {
    let vectors = try Vectors.load()
    let features = WorkspaceRules.toggleableFeatures
    XCTAssertEqual(features, vectors.presetEnabledFeatures["council"])
    XCTAssertEqual(WorkspaceRules.aliasableFeatures, ["home", "departments", "discover"] + features)
    XCTAssertEqual(WorkspaceRules.builtinDepartments, ["执行部", "财政部", "档案库", "中科院"])
    for preset in [WorkspaceRules.Preset.council, .standard, .minimal] {
      let config = try XCTUnwrap(WorkspaceRules.presets[preset])
      XCTAssertEqual(features.filter { WorkspaceRules.isFeatureEnabled($0, config.disabledFeatures) },
        vectors.presetEnabledFeatures[preset.rawValue])
      XCTAssertEqual(config.hiddenDepartments, [])
      let unordered = Array((config.disabledFeatures + config.disabledFeatures).reversed())
      XCTAssertEqual(WorkspaceRules.detectWorkspacePreset(unordered, []), preset)
    }
    XCTAssertEqual(WorkspaceRules.detectWorkspacePreset(), .council)
    XCTAssertEqual(WorkspaceRules.detectWorkspacePreset([], ["财政部", "财政部"]), .custom)
    XCTAssertEqual(WorkspaceRules.detectWorkspacePreset(["tasks"]), .custom)
    XCTAssertEqual(WorkspaceRules.detectWorkspacePreset(["future-module"]), .custom)
    let core = ["home", "departments", "discover", "settings"]
    for key in core {
      XCTAssertTrue(WorkspaceRules.isFeatureEnabled(key, core))
    }
    XCTAssertTrue(WorkspaceRules.isFeatureEnabled("future-module"))
    XCTAssertTrue(WorkspaceRules.isFeatureEnabled("future-module", features))
    XCTAssertFalse(WorkspaceRules.isFeatureEnabled("treasury", features))
    XCTAssertTrue(WorkspaceRules.isFeatureEnabled("focus", WorkspaceRules.presets[.council]?.disabledFeatures))
    XCTAssertTrue(WorkspaceRules.isFeatureEnabled("focus", WorkspaceRules.presets[.standard]?.disabledFeatures))
    XCTAssertFalse(WorkspaceRules.isFeatureEnabled("focus", WorkspaceRules.presets[.minimal]?.disabledFeatures))
    XCTAssertTrue(WorkspaceRules.isFeatureEnabled("schedule", WorkspaceRules.presets[.council]?.disabledFeatures))
    XCTAssertTrue(WorkspaceRules.isFeatureEnabled("schedule", WorkspaceRules.presets[.standard]?.disabledFeatures))
    XCTAssertFalse(WorkspaceRules.isFeatureEnabled("schedule", WorkspaceRules.presets[.minimal]?.disabledFeatures))
  }

  func testAliasVectorsAndRoundTrip() throws {
    for vector in try Vectors.load().aliasCases {
      XCTAssertEqual(WorkspaceRules.parseAliasMap(vector.raw), vector.parsed, vector.raw ?? "")
      XCTAssertEqual(WorkspaceRules.stringifyAliasMap(vector.parsed), vector.canonical)
      XCTAssertEqual(WorkspaceRules.parseAliasMap(vector.canonical), vector.parsed)
    }
    XCTAssertEqual(WorkspaceRules.stringifyAliasMap(["home": "  首页\n", "notes": "\t"]),
      #"{"home":"首页"}"#)
    XCTAssertNil(WorkspaceRules.stringifyAliasMap(["home": " "]))
  }

  func testDepartmentFoldersUseSharedDefaultsAndRespectEditsAndDeletion() throws {
    let vectors = try Vectors.load().builtinDepartments
    let specs = WorkspaceRules.builtinDepartmentSpecs
    XCTAssertEqual(specs.map(\.id), vectors.map(\.id))
    XCTAssertEqual(specs.map(\.key), vectors.map(\.key))
    XCTAssertEqual(specs.map(\.features), vectors.map(\.features))
    XCTAssertEqual(specs.map(\.defaultIcon), vectors.map(\.defaultIcon))
    let defaults = WorkspaceRules.resolveDepartmentFolders(departments: [], hiddenDepartments: [])
    XCTAssertEqual(defaults.map(\.features), vectors.map(\.features))
    XCTAssertEqual(defaults.map(\.name), vectors.map(\.key))
    XCTAssertEqual(defaults.map(\.icon), vectors.map { Optional($0.defaultIcon) })
    XCTAssertTrue(defaults.allSatisfy { $0.record == nil })
    XCTAssertEqual(WorkspaceRules.builtinDepartmentById(specs[0].id.uppercased()), specs[0])
    XCTAssertEqual(WorkspaceRules.builtinDepartmentByKey(specs[3].key), specs[3])

    func department(_ id: String, _ name: String, _ deleted: Bool = false, features: [String]? = nil) -> Record {
      var data: [String: JSONValue] = ["name": .string(name)]
      if let features { data["features"] = .array(features.map(JSONValue.string)) }
      return Record(id: id, type: "department", version: 2, data: data, deleted: deleted,
        updatedAt: "2026-12-01T00:00:00Z")
    }
    let edited = department(specs[0].id, "Edited", features: ["focus", "notes"])
    let deleted = department(specs[1].id, "Trash", true)
    let customA = department("a0000000-0000-4000-8000-000000000001", specs[0].key)
    let customB = department("a0000000-0000-4000-8000-000000000002", "A")
    let folders = WorkspaceRules.resolveDepartmentFolders(
      departments: [customB, deleted, edited, customA], hiddenDepartments: [specs[0].key, specs[3].key],
      deletedDepartmentIds: [specs[2].id])
    XCTAssertEqual(folders.map(\.id), [edited.id, customA.id, customB.id])
    XCTAssertEqual(folders.map(\.record), [edited, customA, customB].map(Optional.some))
    XCTAssertEqual(folders.map(\.features), [["focus", "notes"], [], []])
    XCTAssertEqual(folders.map(\.builtinKey), [specs[0].key, nil, nil])
    XCTAssertEqual(folders.map(\.icon), [specs[0].defaultIcon, nil, nil])
    let afterPurge = WorkspaceRules.resolveDepartmentFolders(departments: [], hiddenDepartments: [specs[1].key])
    XCTAssertEqual(afterPurge.map(\.id), [specs[0].id, specs[2].id, specs[3].id])
  }

  func testDepartmentFoldersResolveStoredIconsFirstLetterOverridesAndEmptyValues() {
    let specs = WorkspaceRules.builtinDepartmentSpecs
    func department(_ id: String, icon: JSONValue) -> Record {
      Record(id: id, type: "department", version: 2, data: ["name": .string("Edited"), "icon": icon],
        deleted: false, updatedAt: "2026-12-01T00:00:00Z")
    }
    let folders = WorkspaceRules.resolveDepartmentFolders(departments: [
      department(specs[0].id, icon: .string("book")),
      department(specs[1].id, icon: .string("letter")),
      department(specs[2].id, icon: .string("")),
      department(specs[3].id, icon: .null),
      department("a0000000-0000-4000-8000-000000000001", icon: .string("briefcase")),
      department("a0000000-0000-4000-8000-000000000002", icon: .string("")),
    ], hiddenDepartments: [])
    XCTAssertEqual(folders.map(\.icon), ["book", "letter", nil, nil, "briefcase", nil])
  }

  func testDepartmentIconMigratesLegacySQLiteAndRoundTripsFirstLetterOverride() async throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: directory) }
    let path = directory.appendingPathComponent("workspace.sqlite").path
    let spec = WorkspaceRules.builtinDepartmentSpecs[0]
    do {
      let legacyStore = try DatabaseQueue(path: path)
      try await legacyStore.write { db in
        try db.execute(sql: """
          CREATE TABLE workspace_departments (
            id TEXT PRIMARY KEY, version INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL, name TEXT, features TEXT
          );
          INSERT INTO workspace_departments (id, version, updated_at, name)
          VALUES (?, 2, '2026-12-01T00:00:00Z', 'Edited');
          """, arguments: [spec.id])
      }
    }
    let type = DepartmentFields.entityType
    let store = try CouncilStore(path: path)
    let migrated = try await store.record(type: type, id: spec.id)
    let original = try XCTUnwrap(migrated)
    XCTAssertEqual(DepartmentFields(original), DepartmentFields(name: "Edited"))
    XCTAssertEqual(WorkspaceRules.resolveDepartmentFolders(departments: [original], hiddenDepartments: []).first?.icon,
      spec.defaultIcon)

    let fields = DepartmentFields(name: "Edited", icon: "letter")
    try await store.put(type: type, data: fields.data, id: spec.id, editBase: original)
    let saved = try await store.record(type: type, id: spec.id)
    let record = try XCTUnwrap(saved)
    XCTAssertEqual(DepartmentFields(record), fields)
    XCTAssertEqual(WorkspaceRules.resolveDepartmentFolders(departments: [record], hiddenDepartments: []).first?.icon,
      "letter")
    let operations = try await store.operations()
    let operation = try XCTUnwrap(operations.first)
    let command = try JSONDecoder().decode(Command.self, from: operation.data)
    XCTAssertEqual(command.action, "patch")
    XCTAssertEqual(command.data, ["icon": .string("letter")])
  }

  func testWorkspaceFieldsStoreRoundTripAndPatchClear() async throws {
    let store = try CouncilStore(path: ":memory:")
    let type = WorkspaceConfigFields.entityType
    let id = WorkspaceRules.workspaceConfigID
    XCTAssertEqual(id, "c0000000-0000-4000-8000-000000000001")
    let emptyStore = try await store.record(type: type, id: id)
    XCTAssertNil(emptyStore)

    var fields = WorkspaceConfigFields(
      preset: "custom", disabledFeatures: ["reading", "focus", "storage"],
      featureAliases: #"{"treasury":"资产账户"}"#, hiddenDepartments: ["档案库"],
      departmentAliases: #"{"财政部":"预算"}"#,
      sidebarFavorites: ["expenses"], phoneShortcuts: ["tasks"], homeCards: ["habits"])
    let savedID = try await store.put(type: type, data: fields.data, id: id)
    XCTAssertEqual(savedID, id)
    let saved = try await store.record(type: type, id: id)
    let original = try XCTUnwrap(saved)
    XCTAssertEqual(WorkspaceConfigFields(original), fields)
    let wireRecord = try JSONDecoder().decode(Record.self, from: JSONEncoder().encode(original))
    XCTAssertEqual(WorkspaceConfigFields(wireRecord), fields)

    fields.featureAliases = nil
    fields.departmentAliases = nil
    try await store.put(type: type, data: fields.data, id: id, editBase: original)
    let afterClear = try await store.record(type: type, id: id)
    let cleared = try XCTUnwrap(afterClear)
    XCTAssertEqual(WorkspaceConfigFields(cleared), fields)

    let defaults = WorkspaceConfigFields()
    try await store.put(type: type, data: defaults.data, id: id, editBase: cleared)
    let afterReset = try await store.record(type: type, id: id)
    let reset = try XCTUnwrap(afterReset)
    XCTAssertTrue(reset.data.isEmpty)
    XCTAssertEqual(WorkspaceConfigFields(reset), defaults)
    XCTAssertEqual(WorkspaceRules.detectWorkspacePreset(defaults.disabledFeatures, defaults.hiddenDepartments), .council)

    let operations = try await store.operations()
    let patches = try operations.dropFirst().map { try JSONDecoder().decode(Command.self, from: $0.data) }
    XCTAssertEqual(patches.map(\.action), ["patch", "patch"])
    XCTAssertEqual(patches.map(\.entityId), [id, id])
    XCTAssertEqual(patches.first?.data, ["featureAliases": .null, "departmentAliases": .null])
    XCTAssertEqual(patches.last?.data, [
      "preset": .null, "disabledFeatures": .null, "hiddenDepartments": .null,
      "sidebarFavorites": .null, "phoneShortcuts": .null, "homeCards": .null,
    ])
  }
}
