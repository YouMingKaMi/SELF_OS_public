import Foundation

public enum WorkspaceRules {
  public static let workspaceConfigID = "c0000000-0000-4000-8000-000000000001"

  public static let toggleableFeatures = [
    "focus", "schedule", "practice", "tasks", "achievements", "habits", "ideas", "reading", "checklists",
    "thoughts", "expenses", "treasury", "freedom", "chronicle", "memoir", "storage",
    "raw", "monthly", "metrics", "days", "notes", "excerpts",
  ]

  private static let aliasableCore = ["home", "departments", "discover"]
  private static let coreFeatures = Set(aliasableCore + ["settings"])
  public static let aliasableFeatures = aliasableCore + toggleableFeatures
  public static let builtinDepartments = ["执行部", "财政部", "档案库", "中科院"]

  public struct BuiltinDepartmentSpec: Sendable, Equatable {
    public let id: String
    public let key: String
    public let defaultIcon: String
    public let features: [String]
  }

  public static let builtinDepartmentSpecs = [
    BuiltinDepartmentSpec(id: "d0000000-0000-4000-8000-000000000001", key: "执行部", defaultIcon: "dept-exec",
      features: ["focus", "schedule", "practice", "tasks", "achievements", "ideas", "reading", "checklists"]),
    BuiltinDepartmentSpec(id: "d0000000-0000-4000-8000-000000000002", key: "财政部", defaultIcon: "dept-finance",
      features: ["expenses", "treasury", "freedom"]),
    BuiltinDepartmentSpec(id: "d0000000-0000-4000-8000-000000000003", key: "档案库", defaultIcon: "dept-archive",
      features: ["chronicle", "memoir", "excerpts", "storage", "raw", "monthly", "metrics", "days", "thoughts", "habits"]),
    BuiltinDepartmentSpec(id: "d0000000-0000-4000-8000-000000000004", key: "中科院", defaultIcon: "dept-academy",
      features: ["notes"]),
  ]

  public struct DepartmentFolder: Identifiable, Sendable, Equatable {
    public let id: String
    public let builtinKey: String?
    public let name: String
    public let features: [String]
    public let icon: String?
    public let record: Record?
  }

  public static func builtinDepartmentById(_ id: String) -> BuiltinDepartmentSpec? {
    builtinDepartmentSpecs.first { $0.id == id.lowercased() }
  }

  public static func builtinDepartmentByKey(_ key: String) -> BuiltinDepartmentSpec? {
    builtinDepartmentSpecs.first { $0.key == key }
  }

  public static func resolveDepartmentFolders(
    departments: [Record], hiddenDepartments: [String], deletedDepartmentIds: [String] = []
  ) -> [DepartmentFolder] {
    var live: [String: Record] = [:]
    var deleted = Set(deletedDepartmentIds.map { $0.lowercased() })
    for record in departments where record.type == "department" {
      if record.deleted { deleted.insert(record.id.lowercased()) }
      else { live[record.id.lowercased()] = record }
    }
    var folders: [DepartmentFolder] = []
    for spec in builtinDepartmentSpecs {
      if let record = live.removeValue(forKey: spec.id) {
        folders.append(folder(record, spec: spec))
      } else if !deleted.contains(spec.id) && !hiddenDepartments.contains(spec.key) {
        folders.append(DepartmentFolder(id: spec.id, builtinKey: spec.key, name: spec.key,
          features: spec.features, icon: spec.defaultIcon, record: nil))
      }
    }
    for id in live.keys.sorted() {
      let record = live[id]!
      folders.append(folder(record, spec: nil))
    }
    return folders
  }

  private static func folder(_ record: Record, spec: BuiltinDepartmentSpec?) -> DepartmentFolder {
    let icon: String?
    switch record.data["icon"] {
    case .none: icon = spec?.defaultIcon
    case .string(let value) where !value.isEmpty: icon = value
    default: icon = nil
    }
    return DepartmentFolder(id: spec?.id ?? record.id, builtinKey: spec?.key,
      name: record.data["name"]?.stringValue ?? "", features: record.data["features"]?.stringsValue ?? [],
      icon: icon, record: record)
  }

  public enum Preset: String, CaseIterable, Sendable {
    case council, standard, minimal, custom
  }

  public struct PresetConfig: Sendable {
    public let disabledFeatures: [String]
    public let hiddenDepartments: [String]
  }

  public static let presets: [Preset: PresetConfig] = [
    .council: PresetConfig(disabledFeatures: [], hiddenDepartments: []),
    .standard: PresetConfig(
      disabledFeatures: [
        "practice", "reading", "checklists", "thoughts", "treasury", "freedom",
        "memoir", "raw", "monthly", "metrics", "excerpts",
      ], hiddenDepartments: []),
    .minimal: PresetConfig(
      disabledFeatures: [
        "focus", "schedule", "practice", "achievements", "ideas", "reading", "checklists", "thoughts",
        "treasury", "freedom", "memoir", "storage", "raw", "monthly", "metrics", "days", "excerpts",
      ], hiddenDepartments: []),
  ]

  // ECMAScript String.trim whitespace, including BOM and excluding NEL.
  private static let aliasWhitespace = CharacterSet(charactersIn:
    "\u{0009}\u{000A}\u{000B}\u{000C}\u{000D}\u{0020}\u{00A0}\u{1680}\u{2000}\u{2001}\u{2002}"
    + "\u{2003}\u{2004}\u{2005}\u{2006}\u{2007}\u{2008}\u{2009}\u{200A}\u{2028}\u{2029}\u{202F}"
    + "\u{205F}\u{3000}\u{FEFF}")

  public static func parseAliasMap(_ raw: String?) -> [String: String] {
    // Foundation accepts BOM and trailing commas, which JSON.parse rejects.
    guard let raw, raw.unicodeScalars.first?.value != 0xFEFF else { return [:] }
    let tokens = #/"(?:[^"\\]|\\[\s\S])*"|(,[ \t\r\n]*[}\]])/#.matchingSemantics(.unicodeScalar)
    guard !raw.matches(of: tokens).contains(where: { $0.output.1 != nil }),
      let object = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any]
    else { return [:] }
    return object.compactMapValues { value in
      guard let value = value as? String else { return nil }
      let alias = value.trimmingCharacters(in: aliasWhitespace)
      return alias.isEmpty ? nil : alias
    }
  }

  public static func stringifyAliasMap(_ map: [String: String]) -> String? {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    let keys = map.keys.sorted { $0.utf16.lexicographicallyPrecedes($1.utf16) }
    let pairs = try? keys.compactMap { key -> String? in
      guard let value = map[key] else { return nil }
      let alias = value.trimmingCharacters(in: aliasWhitespace)
      guard !alias.isEmpty else { return nil }
      let encodedKey = String(decoding: try encoder.encode(key), as: UTF8.self)
      let encodedAlias = String(decoding: try encoder.encode(alias), as: UTF8.self)
      return encodedKey + ":" + encodedAlias
    }
    guard let pairs, !pairs.isEmpty else { return nil }
    return "{" + pairs.joined(separator: ",") + "}"
  }

  public static func detectWorkspacePreset(
    _ disabledFeatures: [String]? = nil, _ hiddenDepartments: [String]? = nil
  ) -> Preset {
    let disabled = Set(disabledFeatures ?? [])
    let hidden = Set(hiddenDepartments ?? [])
    for preset in Preset.allCases {
      guard let config = presets[preset] else { continue }
      if disabled == Set(config.disabledFeatures), hidden == Set(config.hiddenDepartments) {
        return preset
      }
    }
    return .custom
  }

  public static func isFeatureEnabled(_ key: String, _ disabledFeatures: [String]? = nil) -> Bool {
    coreFeatures.contains(key) || disabledFeatures?.contains(key) != true
  }
}
