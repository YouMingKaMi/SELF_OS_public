// The same child-before-parent purge rules used by the server and Web.
enum TrashRules {
  struct Reference {
    let source: PurgeTrashTarget
    let target: PurgeTrashTarget
    let deleted: Bool
  }

  static func target(_ record: Record) -> PurgeTrashTarget {
    PurgeTrashTarget(entityType: record.type, entityId: record.id)
  }

  static func key(_ target: PurgeTrashTarget) -> PurgeTrashTarget {
    PurgeTrashTarget(entityType: target.entityType, entityId: target.entityId.lowercased())
  }

  static func selection(_ targets: [(entityType: String, entityId: String)]?) throws -> [PurgeTrashTarget]? {
    guard let targets else { return nil }
    guard (1...PurgeTrashRequest.maxItems).contains(targets.count) else {
      throw CouncilStore.StoreError.invalidTrashSelection
    }
    var seen = Set<PurgeTrashTarget>()
    return try targets.compactMap { type, id in
      guard EntitySchema.byType[type] != nil else { throw CouncilStore.StoreError.unknownType }
      let item = PurgeTrashTarget(entityType: type, entityId: id.lowercased())
      return seen.insert(item).inserted ? item : nil
    }
  }

  static func plan(
    _ selection: [PurgeTrashTarget], rows: [PurgeTrashTarget: Record],
    protected: Set<PurgeTrashTarget>, references: [Reference]
  ) -> PurgeTrashResponse {
    var candidates: [PurgeTrashTarget: PurgeTrashTarget] = [:]
    var skipped: [PurgeTrashSkipped] = []
    func skip(_ item: PurgeTrashTarget, _ reason: String) -> PurgeTrashSkipped {
      PurgeTrashSkipped(entityType: item.entityType, entityId: item.entityId, reason: reason)
    }
    for item in selection {
      let key = key(item)
      guard let record = rows[key] else {
        skipped.append(skip(item, "NOT_FOUND"))
        continue
      }
      if !record.deleted { skipped.append(skip(item, "NOT_DELETED")) }
      else if protected.contains(key) { skipped.append(skip(item, "PENDING_EDITS")) }
      else { candidates[key] = target(record) }
    }

    var blocked: [PurgeTrashTarget: String] = [:]
    var incoming: [PurgeTrashTarget: Int] = [:]
    var outgoing: [PurgeTrashTarget: [PurgeTrashTarget]] = [:]
    for ref in references {
      let target = key(ref.target)
      guard candidates[target] != nil else { continue }
      let source = key(ref.source)
      if !ref.deleted { blocked[target] = "REFERENCED_BY_LIVE_RECORD" }
      else if candidates[source] == nil {
        blocked[target] = blocked[target] ?? "REFERENCED_BY_TRASHED_RECORD"
      } else {
        incoming[target, default: 0] += 1
        outgoing[source, default: []].append(target)
      }
    }

    var ready = selection.map(key).filter {
      candidates[$0] != nil && blocked[$0] == nil && incoming[$0, default: 0] == 0
    }
    var index = 0
    var purged: [PurgeTrashTarget] = []
    while index < ready.count {
      let child = ready[index]
      index += 1
      purged.append(candidates.removeValue(forKey: child)!)
      for parent in outgoing[child] ?? [] {
        incoming[parent, default: 0] -= 1
        if incoming[parent] == 0, blocked[parent] == nil { ready.append(parent) }
      }
    }
    for item in selection where candidates[key(item)] != nil {
      skipped.append(skip(item, blocked[key(item)] ?? "REFERENCED_BY_TRASHED_RECORD"))
    }
    return PurgeTrashResponse(purged: purged.count, skipped: skipped, purgedItems: purged, state: nil)
  }
}
