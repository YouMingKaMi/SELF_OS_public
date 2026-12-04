public enum WorkspaceRules {
  public static let workspaceConfigID = "c0000000-0000-4000-8000-000000000001"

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
}
