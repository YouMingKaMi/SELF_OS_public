// Generated from packages/contracts/schema.ts by scripts/generate-contracts.ts. Do not edit.
import Foundation

/// A typed view of one entity's payload. `init?(_:)` fails when a required field is missing.
public protocol EntityFields: Sendable, Equatable {
  static var entityType: String { get }
  init?(_ record: Record)
  var data: [String: JSONValue] { get }
}

public struct DepartmentFields: EntityFields {
  public static let entityType = "department"
  public var name: String
  public var features: [String]?
  public var icon: String?
  public init(name: String, features: [String]? = nil, icon: String? = nil) {
    self.name = name
    self.features = features
    self.icon = icon
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let name = record.data["name"]?.stringValue
    else { return nil }
    self.name = name
    self.features = record.data["features"]?.stringsValue
    self.icon = record.data["icon"]?.stringValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["name"] = .string(name)
    if let features { data["features"] = .array(features.map(JSONValue.string)) }
    if let icon { data["icon"] = .string(icon) }
    return data
  }
}

public struct WorkspaceConfigFields: EntityFields {
  public static let entityType = "workspaceConfig"
  public var preset: String?
  public var disabledFeatures: [String]?
  public var featureAliases: String?
  public var hiddenDepartments: [String]?
  public var departmentAliases: String?
  public var sidebarFavorites: [String]?
  public var phoneShortcuts: [String]?
  public var homeCards: [String]?
  public init(preset: String? = nil, disabledFeatures: [String]? = nil, featureAliases: String? = nil, hiddenDepartments: [String]? = nil, departmentAliases: String? = nil, sidebarFavorites: [String]? = nil, phoneShortcuts: [String]? = nil, homeCards: [String]? = nil) {
    self.preset = preset
    self.disabledFeatures = disabledFeatures
    self.featureAliases = featureAliases
    self.hiddenDepartments = hiddenDepartments
    self.departmentAliases = departmentAliases
    self.sidebarFavorites = sidebarFavorites
    self.phoneShortcuts = phoneShortcuts
    self.homeCards = homeCards
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType
    else { return nil }
    self.preset = record.data["preset"]?.stringValue
    self.disabledFeatures = record.data["disabledFeatures"]?.stringsValue
    self.featureAliases = record.data["featureAliases"]?.stringValue
    self.hiddenDepartments = record.data["hiddenDepartments"]?.stringsValue
    self.departmentAliases = record.data["departmentAliases"]?.stringValue
    self.sidebarFavorites = record.data["sidebarFavorites"]?.stringsValue
    self.phoneShortcuts = record.data["phoneShortcuts"]?.stringsValue
    self.homeCards = record.data["homeCards"]?.stringsValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    if let preset { data["preset"] = .string(preset) }
    if let disabledFeatures { data["disabledFeatures"] = .array(disabledFeatures.map(JSONValue.string)) }
    if let featureAliases { data["featureAliases"] = .string(featureAliases) }
    if let hiddenDepartments { data["hiddenDepartments"] = .array(hiddenDepartments.map(JSONValue.string)) }
    if let departmentAliases { data["departmentAliases"] = .string(departmentAliases) }
    if let sidebarFavorites { data["sidebarFavorites"] = .array(sidebarFavorites.map(JSONValue.string)) }
    if let phoneShortcuts { data["phoneShortcuts"] = .array(phoneShortcuts.map(JSONValue.string)) }
    if let homeCards { data["homeCards"] = .array(homeCards.map(JSONValue.string)) }
    return data
  }
}

public struct DomainFields: EntityFields {
  public static let entityType = "domain"
  public var name: String
  public var focused: Bool?
  public var order: Double?
  public var goal: String?
  public init(name: String, focused: Bool? = nil, order: Double? = nil, goal: String? = nil) {
    self.name = name
    self.focused = focused
    self.order = order
    self.goal = goal
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let name = record.data["name"]?.stringValue
    else { return nil }
    self.name = name
    self.focused = record.data["focused"]?.boolValue
    self.order = record.data["order"]?.numberValue
    self.goal = record.data["goal"]?.stringValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["name"] = .string(name)
    if let focused { data["focused"] = .bool(focused) }
    if let order { data["order"] = .number(order) }
    if let goal { data["goal"] = .string(goal) }
    return data
  }
}

public struct ActivityFields: EntityFields {
  public static let entityType = "activity"
  public var domainId: String
  public var name: String
  public var archived: Bool?
  public init(domainId: String, name: String, archived: Bool? = nil) {
    self.domainId = domainId
    self.name = name
    self.archived = archived
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let domainId = record.data["domainId"]?.stringValue,
      let name = record.data["name"]?.stringValue
    else { return nil }
    self.domainId = domainId
    self.name = name
    self.archived = record.data["archived"]?.boolValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["domainId"] = .string(domainId)
    data["name"] = .string(name)
    if let archived { data["archived"] = .bool(archived) }
    return data
  }
}

public struct ProblemFields: EntityFields {
  public static let entityType = "problem"
  public var domainId: String
  public var activityId: String?
  public var title: String
  public var status: String
  public var focused: Bool?
  public var note: String?
  public init(domainId: String, activityId: String? = nil, title: String, status: String, focused: Bool? = nil, note: String? = nil) {
    self.domainId = domainId
    self.activityId = activityId
    self.title = title
    self.status = status
    self.focused = focused
    self.note = note
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let domainId = record.data["domainId"]?.stringValue,
      let title = record.data["title"]?.stringValue,
      let status = record.data["status"]?.stringValue
    else { return nil }
    self.domainId = domainId
    self.activityId = record.data["activityId"]?.stringValue
    self.title = title
    self.status = status
    self.focused = record.data["focused"]?.boolValue
    self.note = record.data["note"]?.stringValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["domainId"] = .string(domainId)
    if let activityId { data["activityId"] = .string(activityId) }
    data["title"] = .string(title)
    data["status"] = .string(status)
    if let focused { data["focused"] = .bool(focused) }
    if let note { data["note"] = .string(note) }
    return data
  }
}

public struct SolutionFields: EntityFields {
  public static let entityType = "solution"
  public var problemId: String
  public var parentId: String?
  public var title: String
  public var status: String
  public var reason: String?
  public init(problemId: String, parentId: String? = nil, title: String, status: String, reason: String? = nil) {
    self.problemId = problemId
    self.parentId = parentId
    self.title = title
    self.status = status
    self.reason = reason
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let problemId = record.data["problemId"]?.stringValue,
      let title = record.data["title"]?.stringValue,
      let status = record.data["status"]?.stringValue
    else { return nil }
    self.problemId = problemId
    self.parentId = record.data["parentId"]?.stringValue
    self.title = title
    self.status = status
    self.reason = record.data["reason"]?.stringValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["problemId"] = .string(problemId)
    if let parentId { data["parentId"] = .string(parentId) }
    data["title"] = .string(title)
    data["status"] = .string(status)
    if let reason { data["reason"] = .string(reason) }
    return data
  }
}

public struct PracticeEventFields: EntityFields {
  public static let entityType = "practiceEvent"
  public var domainId: String
  public var activityId: String?
  public var readingItemId: String?
  public var title: String
  public var note: String?
  public var status: String
  public init(domainId: String, activityId: String? = nil, readingItemId: String? = nil, title: String, note: String? = nil, status: String) {
    self.domainId = domainId
    self.activityId = activityId
    self.readingItemId = readingItemId
    self.title = title
    self.note = note
    self.status = status
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let domainId = record.data["domainId"]?.stringValue,
      let title = record.data["title"]?.stringValue,
      let status = record.data["status"]?.stringValue
    else { return nil }
    self.domainId = domainId
    self.activityId = record.data["activityId"]?.stringValue
    self.readingItemId = record.data["readingItemId"]?.stringValue
    self.title = title
    self.note = record.data["note"]?.stringValue
    self.status = status
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["domainId"] = .string(domainId)
    if let activityId { data["activityId"] = .string(activityId) }
    if let readingItemId { data["readingItemId"] = .string(readingItemId) }
    data["title"] = .string(title)
    if let note { data["note"] = .string(note) }
    data["status"] = .string(status)
    return data
  }
}

public struct SessionFields: EntityFields {
  public static let entityType = "session"
  public var domainId: String
  public var activityId: String?
  public var eventId: String?
  public var problemId: String?
  public var solutionId: String?
  public var title: String
  public var day: String
  public var startedAt: String?
  public var endedAt: String?
  public var elapsedSeconds: Double?
  public var runningSince: String?
  public var timerMode: String?
  public var pomodoroPauseLimit: String?
  public var status: String
  public var note: String?
  public var manual: Bool?
  public var segments: [String]?
  public var focusId: String?
  public init(domainId: String, activityId: String? = nil, eventId: String? = nil, problemId: String? = nil, solutionId: String? = nil, title: String, day: String, startedAt: String? = nil, endedAt: String? = nil, elapsedSeconds: Double? = nil, runningSince: String? = nil, timerMode: String? = nil, pomodoroPauseLimit: String? = nil, status: String, note: String? = nil, manual: Bool? = nil, segments: [String]? = nil, focusId: String? = nil) {
    self.domainId = domainId
    self.activityId = activityId
    self.eventId = eventId
    self.problemId = problemId
    self.solutionId = solutionId
    self.title = title
    self.day = day
    self.startedAt = startedAt
    self.endedAt = endedAt
    self.elapsedSeconds = elapsedSeconds
    self.runningSince = runningSince
    self.timerMode = timerMode
    self.pomodoroPauseLimit = pomodoroPauseLimit
    self.status = status
    self.note = note
    self.manual = manual
    self.segments = segments
    self.focusId = focusId
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let domainId = record.data["domainId"]?.stringValue,
      let title = record.data["title"]?.stringValue,
      let day = record.data["day"]?.stringValue,
      let status = record.data["status"]?.stringValue
    else { return nil }
    self.domainId = domainId
    self.activityId = record.data["activityId"]?.stringValue
    self.eventId = record.data["eventId"]?.stringValue
    self.problemId = record.data["problemId"]?.stringValue
    self.solutionId = record.data["solutionId"]?.stringValue
    self.title = title
    self.day = day
    self.startedAt = record.data["startedAt"]?.stringValue
    self.endedAt = record.data["endedAt"]?.stringValue
    self.elapsedSeconds = record.data["elapsedSeconds"]?.numberValue
    self.runningSince = record.data["runningSince"]?.stringValue
    self.timerMode = record.data["timerMode"]?.stringValue
    self.pomodoroPauseLimit = record.data["pomodoroPauseLimit"]?.stringValue
    self.status = status
    self.note = record.data["note"]?.stringValue
    self.manual = record.data["manual"]?.boolValue
    self.segments = record.data["segments"]?.stringsValue
    self.focusId = record.data["focusId"]?.stringValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["domainId"] = .string(domainId)
    if let activityId { data["activityId"] = .string(activityId) }
    if let eventId { data["eventId"] = .string(eventId) }
    if let problemId { data["problemId"] = .string(problemId) }
    if let solutionId { data["solutionId"] = .string(solutionId) }
    data["title"] = .string(title)
    data["day"] = .string(day)
    if let startedAt { data["startedAt"] = .string(startedAt) }
    if let endedAt { data["endedAt"] = .string(endedAt) }
    if let elapsedSeconds { data["elapsedSeconds"] = .number(elapsedSeconds) }
    if let runningSince { data["runningSince"] = .string(runningSince) }
    if let timerMode { data["timerMode"] = .string(timerMode) }
    if let pomodoroPauseLimit { data["pomodoroPauseLimit"] = .string(pomodoroPauseLimit) }
    data["status"] = .string(status)
    if let note { data["note"] = .string(note) }
    if let manual { data["manual"] = .bool(manual) }
    if let segments { data["segments"] = .array(segments.map(JSONValue.string)) }
    if let focusId { data["focusId"] = .string(focusId) }
    return data
  }
}

public struct ProgressFields: EntityFields {
  public static let entityType = "progress"
  public var domainId: String
  public var activityId: String?
  public var eventId: String?
  public var problemId: String?
  public var solutionId: String?
  public var day: String
  public var body: String
  public var focusId: String?
  public init(domainId: String, activityId: String? = nil, eventId: String? = nil, problemId: String? = nil, solutionId: String? = nil, day: String, body: String, focusId: String? = nil) {
    self.domainId = domainId
    self.activityId = activityId
    self.eventId = eventId
    self.problemId = problemId
    self.solutionId = solutionId
    self.day = day
    self.body = body
    self.focusId = focusId
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let domainId = record.data["domainId"]?.stringValue,
      let day = record.data["day"]?.stringValue,
      let body = record.data["body"]?.stringValue
    else { return nil }
    self.domainId = domainId
    self.activityId = record.data["activityId"]?.stringValue
    self.eventId = record.data["eventId"]?.stringValue
    self.problemId = record.data["problemId"]?.stringValue
    self.solutionId = record.data["solutionId"]?.stringValue
    self.day = day
    self.body = body
    self.focusId = record.data["focusId"]?.stringValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["domainId"] = .string(domainId)
    if let activityId { data["activityId"] = .string(activityId) }
    if let eventId { data["eventId"] = .string(eventId) }
    if let problemId { data["problemId"] = .string(problemId) }
    if let solutionId { data["solutionId"] = .string(solutionId) }
    data["day"] = .string(day)
    data["body"] = .string(body)
    if let focusId { data["focusId"] = .string(focusId) }
    return data
  }
}

public struct TaskListFields: EntityFields {
  public static let entityType = "taskList"
  public var name: String
  public var parentId: String?
  public init(name: String, parentId: String? = nil) {
    self.name = name
    self.parentId = parentId
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let name = record.data["name"]?.stringValue
    else { return nil }
    self.name = name
    self.parentId = record.data["parentId"]?.stringValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["name"] = .string(name)
    if let parentId { data["parentId"] = .string(parentId) }
    return data
  }
}

public struct TaskFields: EntityFields {
  public static let entityType = "task"
  public var title: String
  public var status: String
  public var scheduleKind: String
  public var scheduleDate: String?
  public var scheduleTime: String?
  public var scheduleDuration: Int?
  public var scheduleStart: String?
  public var scheduleEnd: String?
  public var createdAt: String?
  public var completedAt: String?
  public var note: String?
  public var listId: String?
  public var prerequisiteIds: [String]?
  public var focusId: String?
  public init(title: String, status: String, scheduleKind: String, scheduleDate: String? = nil, scheduleTime: String? = nil, scheduleDuration: Int? = nil, scheduleStart: String? = nil, scheduleEnd: String? = nil, createdAt: String? = nil, completedAt: String? = nil, note: String? = nil, listId: String? = nil, prerequisiteIds: [String]? = nil, focusId: String? = nil) {
    self.title = title
    self.status = status
    self.scheduleKind = scheduleKind
    self.scheduleDate = scheduleDate
    self.scheduleTime = scheduleTime
    self.scheduleDuration = scheduleDuration
    self.scheduleStart = scheduleStart
    self.scheduleEnd = scheduleEnd
    self.createdAt = createdAt
    self.completedAt = completedAt
    self.note = note
    self.listId = listId
    self.prerequisiteIds = prerequisiteIds
    self.focusId = focusId
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let title = record.data["title"]?.stringValue,
      let status = record.data["status"]?.stringValue,
      let scheduleKind = record.data["scheduleKind"]?.stringValue
    else { return nil }
    self.title = title
    self.status = status
    self.scheduleKind = scheduleKind
    self.scheduleDate = record.data["scheduleDate"]?.stringValue
    self.scheduleTime = record.data["scheduleTime"]?.stringValue
    self.scheduleDuration = record.data["scheduleDuration"]?.numberValue.map { Int($0) }
    self.scheduleStart = record.data["scheduleStart"]?.stringValue
    self.scheduleEnd = record.data["scheduleEnd"]?.stringValue
    self.createdAt = record.data["createdAt"]?.stringValue
    self.completedAt = record.data["completedAt"]?.stringValue
    self.note = record.data["note"]?.stringValue
    self.listId = record.data["listId"]?.stringValue
    self.prerequisiteIds = record.data["prerequisiteIds"]?.stringsValue
    self.focusId = record.data["focusId"]?.stringValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["title"] = .string(title)
    data["status"] = .string(status)
    data["scheduleKind"] = .string(scheduleKind)
    if let scheduleDate { data["scheduleDate"] = .string(scheduleDate) }
    if let scheduleTime { data["scheduleTime"] = .string(scheduleTime) }
    if let scheduleDuration { data["scheduleDuration"] = .number(Double(scheduleDuration)) }
    if let scheduleStart { data["scheduleStart"] = .string(scheduleStart) }
    if let scheduleEnd { data["scheduleEnd"] = .string(scheduleEnd) }
    if let createdAt { data["createdAt"] = .string(createdAt) }
    if let completedAt { data["completedAt"] = .string(completedAt) }
    if let note { data["note"] = .string(note) }
    if let listId { data["listId"] = .string(listId) }
    if let prerequisiteIds { data["prerequisiteIds"] = .array(prerequisiteIds.map(JSONValue.string)) }
    if let focusId { data["focusId"] = .string(focusId) }
    return data
  }
}

public struct ChecklistFields: EntityFields {
  public static let entityType = "checklist"
  public var archived: Bool?
  public var name: String
  public var items: [String]?
  public var itemIds: [String]?
  public init(archived: Bool? = nil, name: String, items: [String]? = nil, itemIds: [String]? = nil) {
    self.archived = archived
    self.name = name
    self.items = items
    self.itemIds = itemIds
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let name = record.data["name"]?.stringValue
    else { return nil }
    self.archived = record.data["archived"]?.boolValue
    self.name = name
    self.items = record.data["items"]?.stringsValue
    self.itemIds = record.data["itemIds"]?.stringsValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    if let archived { data["archived"] = .bool(archived) }
    data["name"] = .string(name)
    if let items { data["items"] = .array(items.map(JSONValue.string)) }
    if let itemIds { data["itemIds"] = .array(itemIds.map(JSONValue.string)) }
    return data
  }
}

public struct ChecklistRunFields: EntityFields {
  public static let entityType = "checklistRun"
  public var checklistId: String
  public var day: String
  public var checked: [String]?
  public var itemIds: [String]?
  public var itemLabels: [String]?
  public var checkedItemIds: [String]?
  public var ambiguousChecked: [String]?
  public init(checklistId: String, day: String, checked: [String]? = nil, itemIds: [String]? = nil, itemLabels: [String]? = nil, checkedItemIds: [String]? = nil, ambiguousChecked: [String]? = nil) {
    self.checklistId = checklistId
    self.day = day
    self.checked = checked
    self.itemIds = itemIds
    self.itemLabels = itemLabels
    self.checkedItemIds = checkedItemIds
    self.ambiguousChecked = ambiguousChecked
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let checklistId = record.data["checklistId"]?.stringValue,
      let day = record.data["day"]?.stringValue
    else { return nil }
    self.checklistId = checklistId
    self.day = day
    self.checked = record.data["checked"]?.stringsValue
    self.itemIds = record.data["itemIds"]?.stringsValue
    self.itemLabels = record.data["itemLabels"]?.stringsValue
    self.checkedItemIds = record.data["checkedItemIds"]?.stringsValue
    self.ambiguousChecked = record.data["ambiguousChecked"]?.stringsValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["checklistId"] = .string(checklistId)
    data["day"] = .string(day)
    if let checked { data["checked"] = .array(checked.map(JSONValue.string)) }
    if let itemIds { data["itemIds"] = .array(itemIds.map(JSONValue.string)) }
    if let itemLabels { data["itemLabels"] = .array(itemLabels.map(JSONValue.string)) }
    if let checkedItemIds { data["checkedItemIds"] = .array(checkedItemIds.map(JSONValue.string)) }
    if let ambiguousChecked { data["ambiguousChecked"] = .array(ambiguousChecked.map(JSONValue.string)) }
    return data
  }
}

public struct AchievementFields: EntityFields {
  public static let entityType = "achievement"
  public var title: String
  public var description: String?
  public var scope: String
  public var year: String?
  public var category: String?
  public var icon: String?
  public var prevIds: [String]?
  public var current: Double?
  public var target: Double?
  public var unit: String?
  public var completed: Bool?
  public var completedAt: String?
  public var note: String?
  public var autoSource: String?
  public var sourceHabitId: String?
  public var sourceFocusId: String?
  public init(title: String, description: String? = nil, scope: String, year: String? = nil, category: String? = nil, icon: String? = nil, prevIds: [String]? = nil, current: Double? = nil, target: Double? = nil, unit: String? = nil, completed: Bool? = nil, completedAt: String? = nil, note: String? = nil, autoSource: String? = nil, sourceHabitId: String? = nil, sourceFocusId: String? = nil) {
    self.title = title
    self.description = description
    self.scope = scope
    self.year = year
    self.category = category
    self.icon = icon
    self.prevIds = prevIds
    self.current = current
    self.target = target
    self.unit = unit
    self.completed = completed
    self.completedAt = completedAt
    self.note = note
    self.autoSource = autoSource
    self.sourceHabitId = sourceHabitId
    self.sourceFocusId = sourceFocusId
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let title = record.data["title"]?.stringValue,
      let scope = record.data["scope"]?.stringValue
    else { return nil }
    self.title = title
    self.description = record.data["description"]?.stringValue
    self.scope = scope
    self.year = record.data["year"]?.stringValue
    self.category = record.data["category"]?.stringValue
    self.icon = record.data["icon"]?.stringValue
    self.prevIds = record.data["prevIds"]?.stringsValue
    self.current = record.data["current"]?.numberValue
    self.target = record.data["target"]?.numberValue
    self.unit = record.data["unit"]?.stringValue
    self.completed = record.data["completed"]?.boolValue
    self.completedAt = record.data["completedAt"]?.stringValue
    self.note = record.data["note"]?.stringValue
    self.autoSource = record.data["autoSource"]?.stringValue
    self.sourceHabitId = record.data["sourceHabitId"]?.stringValue
    self.sourceFocusId = record.data["sourceFocusId"]?.stringValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["title"] = .string(title)
    if let description { data["description"] = .string(description) }
    data["scope"] = .string(scope)
    if let year { data["year"] = .string(year) }
    if let category { data["category"] = .string(category) }
    if let icon { data["icon"] = .string(icon) }
    if let prevIds { data["prevIds"] = .array(prevIds.map(JSONValue.string)) }
    if let current { data["current"] = .number(current) }
    if let target { data["target"] = .number(target) }
    if let unit { data["unit"] = .string(unit) }
    if let completed { data["completed"] = .bool(completed) }
    if let completedAt { data["completedAt"] = .string(completedAt) }
    if let note { data["note"] = .string(note) }
    if let autoSource { data["autoSource"] = .string(autoSource) }
    if let sourceHabitId { data["sourceHabitId"] = .string(sourceHabitId) }
    if let sourceFocusId { data["sourceFocusId"] = .string(sourceFocusId) }
    return data
  }
}

public struct FocusFields: EntityFields {
  public static let entityType = "focus"
  public var title: String
  public var kind: String
  public var status: String
  public var order: Double?
  public var summary: String?
  public var nextAction: String?
  public var targetDate: String?
  public var acceptanceCriteria: String?
  public var acceptanceItems: [String]?
  public var acceptanceIds: [String]?
  public var checkedAcceptanceIds: [String]?
  public var completedAt: String?
  public var cadencePeriod: String?
  public var cadenceTarget: Double?
  public var cadenceUnit: String?
  public var domainId: String?
  public var activityId: String?
  public var habitIds: [String]?
  public var achievementIds: [String]?
  public init(title: String, kind: String, status: String, order: Double? = nil, summary: String? = nil, nextAction: String? = nil, targetDate: String? = nil, acceptanceCriteria: String? = nil, acceptanceItems: [String]? = nil, acceptanceIds: [String]? = nil, checkedAcceptanceIds: [String]? = nil, completedAt: String? = nil, cadencePeriod: String? = nil, cadenceTarget: Double? = nil, cadenceUnit: String? = nil, domainId: String? = nil, activityId: String? = nil, habitIds: [String]? = nil, achievementIds: [String]? = nil) {
    self.title = title
    self.kind = kind
    self.status = status
    self.order = order
    self.summary = summary
    self.nextAction = nextAction
    self.targetDate = targetDate
    self.acceptanceCriteria = acceptanceCriteria
    self.acceptanceItems = acceptanceItems
    self.acceptanceIds = acceptanceIds
    self.checkedAcceptanceIds = checkedAcceptanceIds
    self.completedAt = completedAt
    self.cadencePeriod = cadencePeriod
    self.cadenceTarget = cadenceTarget
    self.cadenceUnit = cadenceUnit
    self.domainId = domainId
    self.activityId = activityId
    self.habitIds = habitIds
    self.achievementIds = achievementIds
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let title = record.data["title"]?.stringValue,
      let kind = record.data["kind"]?.stringValue,
      let status = record.data["status"]?.stringValue
    else { return nil }
    self.title = title
    self.kind = kind
    self.status = status
    self.order = record.data["order"]?.numberValue
    self.summary = record.data["summary"]?.stringValue
    self.nextAction = record.data["nextAction"]?.stringValue
    self.targetDate = record.data["targetDate"]?.stringValue
    self.acceptanceCriteria = record.data["acceptanceCriteria"]?.stringValue
    self.acceptanceItems = record.data["acceptanceItems"]?.stringsValue
    self.acceptanceIds = record.data["acceptanceIds"]?.stringsValue
    self.checkedAcceptanceIds = record.data["checkedAcceptanceIds"]?.stringsValue
    self.completedAt = record.data["completedAt"]?.stringValue
    self.cadencePeriod = record.data["cadencePeriod"]?.stringValue
    self.cadenceTarget = record.data["cadenceTarget"]?.numberValue
    self.cadenceUnit = record.data["cadenceUnit"]?.stringValue
    self.domainId = record.data["domainId"]?.stringValue
    self.activityId = record.data["activityId"]?.stringValue
    self.habitIds = record.data["habitIds"]?.stringsValue
    self.achievementIds = record.data["achievementIds"]?.stringsValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["title"] = .string(title)
    data["kind"] = .string(kind)
    data["status"] = .string(status)
    if let order { data["order"] = .number(order) }
    if let summary { data["summary"] = .string(summary) }
    if let nextAction { data["nextAction"] = .string(nextAction) }
    if let targetDate { data["targetDate"] = .string(targetDate) }
    if let acceptanceCriteria { data["acceptanceCriteria"] = .string(acceptanceCriteria) }
    if let acceptanceItems { data["acceptanceItems"] = .array(acceptanceItems.map(JSONValue.string)) }
    if let acceptanceIds { data["acceptanceIds"] = .array(acceptanceIds.map(JSONValue.string)) }
    if let checkedAcceptanceIds { data["checkedAcceptanceIds"] = .array(checkedAcceptanceIds.map(JSONValue.string)) }
    if let completedAt { data["completedAt"] = .string(completedAt) }
    if let cadencePeriod { data["cadencePeriod"] = .string(cadencePeriod) }
    if let cadenceTarget { data["cadenceTarget"] = .number(cadenceTarget) }
    if let cadenceUnit { data["cadenceUnit"] = .string(cadenceUnit) }
    if let domainId { data["domainId"] = .string(domainId) }
    if let activityId { data["activityId"] = .string(activityId) }
    if let habitIds { data["habitIds"] = .array(habitIds.map(JSONValue.string)) }
    if let achievementIds { data["achievementIds"] = .array(achievementIds.map(JSONValue.string)) }
    return data
  }
}

public struct SprintFields: EntityFields {
  public static let entityType = "sprint"
  public var name: String
  public var goal: String
  public var why: String?
  public var startDay: String
  public var endDay: String
  public var status: String
  public var closedDay: String?
  public var closeBasis: String?
  public var domains: [String]?
  public var result: String?
  public var order: Double?
  public init(name: String, goal: String, why: String? = nil, startDay: String, endDay: String, status: String, closedDay: String? = nil, closeBasis: String? = nil, domains: [String]? = nil, result: String? = nil, order: Double? = nil) {
    self.name = name
    self.goal = goal
    self.why = why
    self.startDay = startDay
    self.endDay = endDay
    self.status = status
    self.closedDay = closedDay
    self.closeBasis = closeBasis
    self.domains = domains
    self.result = result
    self.order = order
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let name = record.data["name"]?.stringValue,
      let goal = record.data["goal"]?.stringValue,
      let startDay = record.data["startDay"]?.stringValue,
      let endDay = record.data["endDay"]?.stringValue,
      let status = record.data["status"]?.stringValue
    else { return nil }
    self.name = name
    self.goal = goal
    self.why = record.data["why"]?.stringValue
    self.startDay = startDay
    self.endDay = endDay
    self.status = status
    self.closedDay = record.data["closedDay"]?.stringValue
    self.closeBasis = record.data["closeBasis"]?.stringValue
    self.domains = record.data["domains"]?.stringsValue
    self.result = record.data["result"]?.stringValue
    self.order = record.data["order"]?.numberValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["name"] = .string(name)
    data["goal"] = .string(goal)
    if let why { data["why"] = .string(why) }
    data["startDay"] = .string(startDay)
    data["endDay"] = .string(endDay)
    data["status"] = .string(status)
    if let closedDay { data["closedDay"] = .string(closedDay) }
    if let closeBasis { data["closeBasis"] = .string(closeBasis) }
    if let domains { data["domains"] = .array(domains.map(JSONValue.string)) }
    if let result { data["result"] = .string(result) }
    if let order { data["order"] = .number(order) }
    return data
  }
}

public struct SprintLineFields: EntityFields {
  public static let entityType = "sprintLine"
  public var sprintId: String
  public var kind: String
  public var title: String
  public var short: String?
  public var domainId: String?
  public var unit: String?
  public var total: Double?
  public var daily: Double?
  public var weight: Double?
  public var order: Int?
  public var milestoneValues: [String]?
  public var milestoneLabels: [String]?
  public init(sprintId: String, kind: String, title: String, short: String? = nil, domainId: String? = nil, unit: String? = nil, total: Double? = nil, daily: Double? = nil, weight: Double? = nil, order: Int? = nil, milestoneValues: [String]? = nil, milestoneLabels: [String]? = nil) {
    self.sprintId = sprintId
    self.kind = kind
    self.title = title
    self.short = short
    self.domainId = domainId
    self.unit = unit
    self.total = total
    self.daily = daily
    self.weight = weight
    self.order = order
    self.milestoneValues = milestoneValues
    self.milestoneLabels = milestoneLabels
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let sprintId = record.data["sprintId"]?.stringValue,
      let kind = record.data["kind"]?.stringValue,
      let title = record.data["title"]?.stringValue
    else { return nil }
    self.sprintId = sprintId
    self.kind = kind
    self.title = title
    self.short = record.data["short"]?.stringValue
    self.domainId = record.data["domainId"]?.stringValue
    self.unit = record.data["unit"]?.stringValue
    self.total = record.data["total"]?.numberValue
    self.daily = record.data["daily"]?.numberValue
    self.weight = record.data["weight"]?.numberValue
    self.order = record.data["order"]?.numberValue.map { Int($0) }
    self.milestoneValues = record.data["milestoneValues"]?.stringsValue
    self.milestoneLabels = record.data["milestoneLabels"]?.stringsValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["sprintId"] = .string(sprintId)
    data["kind"] = .string(kind)
    data["title"] = .string(title)
    if let short { data["short"] = .string(short) }
    if let domainId { data["domainId"] = .string(domainId) }
    if let unit { data["unit"] = .string(unit) }
    if let total { data["total"] = .number(total) }
    if let daily { data["daily"] = .number(daily) }
    if let weight { data["weight"] = .number(weight) }
    if let order { data["order"] = .number(Double(order)) }
    if let milestoneValues { data["milestoneValues"] = .array(milestoneValues.map(JSONValue.string)) }
    if let milestoneLabels { data["milestoneLabels"] = .array(milestoneLabels.map(JSONValue.string)) }
    return data
  }
}

public struct SprintStageFields: EntityFields {
  public static let entityType = "sprintStage"
  public var lineId: String
  public var title: String
  public var note: String?
  public var order: Int?
  public init(lineId: String, title: String, note: String? = nil, order: Int? = nil) {
    self.lineId = lineId
    self.title = title
    self.note = note
    self.order = order
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let lineId = record.data["lineId"]?.stringValue,
      let title = record.data["title"]?.stringValue
    else { return nil }
    self.lineId = lineId
    self.title = title
    self.note = record.data["note"]?.stringValue
    self.order = record.data["order"]?.numberValue.map { Int($0) }
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["lineId"] = .string(lineId)
    data["title"] = .string(title)
    if let note { data["note"] = .string(note) }
    if let order { data["order"] = .number(Double(order)) }
    return data
  }
}

public struct SprintNodeFields: EntityFields {
  public static let entityType = "sprintNode"
  public var stageId: String
  public var title: String
  public var meta: String?
  public var planDay: Int?
  public var completedDay: Int?
  public var completedOn: String?
  public var order: Int?
  public init(stageId: String, title: String, meta: String? = nil, planDay: Int? = nil, completedDay: Int? = nil, completedOn: String? = nil, order: Int? = nil) {
    self.stageId = stageId
    self.title = title
    self.meta = meta
    self.planDay = planDay
    self.completedDay = completedDay
    self.completedOn = completedOn
    self.order = order
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let stageId = record.data["stageId"]?.stringValue,
      let title = record.data["title"]?.stringValue
    else { return nil }
    self.stageId = stageId
    self.title = title
    self.meta = record.data["meta"]?.stringValue
    self.planDay = record.data["planDay"]?.numberValue.map { Int($0) }
    self.completedDay = record.data["completedDay"]?.numberValue.map { Int($0) }
    self.completedOn = record.data["completedOn"]?.stringValue
    self.order = record.data["order"]?.numberValue.map { Int($0) }
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["stageId"] = .string(stageId)
    data["title"] = .string(title)
    if let meta { data["meta"] = .string(meta) }
    if let planDay { data["planDay"] = .number(Double(planDay)) }
    if let completedDay { data["completedDay"] = .number(Double(completedDay)) }
    if let completedOn { data["completedOn"] = .string(completedOn) }
    if let order { data["order"] = .number(Double(order)) }
    return data
  }
}

public struct SprintEntryFields: EntityFields {
  public static let entityType = "sprintEntry"
  public var lineId: String
  public var day: String
  public var amount: Double?
  public var recordedUnit: String?
  public var note: String?
  public init(lineId: String, day: String, amount: Double? = nil, recordedUnit: String? = nil, note: String? = nil) {
    self.lineId = lineId
    self.day = day
    self.amount = amount
    self.recordedUnit = recordedUnit
    self.note = note
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let lineId = record.data["lineId"]?.stringValue,
      let day = record.data["day"]?.stringValue
    else { return nil }
    self.lineId = lineId
    self.day = day
    self.amount = record.data["amount"]?.numberValue
    self.recordedUnit = record.data["recordedUnit"]?.stringValue
    self.note = record.data["note"]?.stringValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["lineId"] = .string(lineId)
    data["day"] = .string(day)
    if let amount { data["amount"] = .number(amount) }
    if let recordedUnit { data["recordedUnit"] = .string(recordedUnit) }
    if let note { data["note"] = .string(note) }
    return data
  }
}

public struct HabitFields: EntityFields {
  public static let entityType = "habit"
  public var name: String
  public var kind: String
  public var unit: String?
  public var items: [String]?
  public var status: String
  public var showHome: Bool?
  public var order: Double?
  public init(name: String, kind: String, unit: String? = nil, items: [String]? = nil, status: String, showHome: Bool? = nil, order: Double? = nil) {
    self.name = name
    self.kind = kind
    self.unit = unit
    self.items = items
    self.status = status
    self.showHome = showHome
    self.order = order
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let name = record.data["name"]?.stringValue,
      let kind = record.data["kind"]?.stringValue,
      let status = record.data["status"]?.stringValue
    else { return nil }
    self.name = name
    self.kind = kind
    self.unit = record.data["unit"]?.stringValue
    self.items = record.data["items"]?.stringsValue
    self.status = status
    self.showHome = record.data["showHome"]?.boolValue
    self.order = record.data["order"]?.numberValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["name"] = .string(name)
    data["kind"] = .string(kind)
    if let unit { data["unit"] = .string(unit) }
    if let items { data["items"] = .array(items.map(JSONValue.string)) }
    data["status"] = .string(status)
    if let showHome { data["showHome"] = .bool(showHome) }
    if let order { data["order"] = .number(order) }
    return data
  }
}

public struct HabitRuleFields: EntityFields {
  public static let entityType = "habitRule"
  public var habitId: String
  public var effectiveFrom: String
  public var target: Double?
  public var weekdays: [String]?
  public var kind: String?
  public var unit: String?
  public var items: [String]?
  public init(habitId: String, effectiveFrom: String, target: Double? = nil, weekdays: [String]? = nil, kind: String? = nil, unit: String? = nil, items: [String]? = nil) {
    self.habitId = habitId
    self.effectiveFrom = effectiveFrom
    self.target = target
    self.weekdays = weekdays
    self.kind = kind
    self.unit = unit
    self.items = items
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let habitId = record.data["habitId"]?.stringValue,
      let effectiveFrom = record.data["effectiveFrom"]?.stringValue
    else { return nil }
    self.habitId = habitId
    self.effectiveFrom = effectiveFrom
    self.target = record.data["target"]?.numberValue
    self.weekdays = record.data["weekdays"]?.stringsValue
    self.kind = record.data["kind"]?.stringValue
    self.unit = record.data["unit"]?.stringValue
    self.items = record.data["items"]?.stringsValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["habitId"] = .string(habitId)
    data["effectiveFrom"] = .string(effectiveFrom)
    if let target { data["target"] = .number(target) }
    if let weekdays { data["weekdays"] = .array(weekdays.map(JSONValue.string)) }
    if let kind { data["kind"] = .string(kind) }
    if let unit { data["unit"] = .string(unit) }
    if let items { data["items"] = .array(items.map(JSONValue.string)) }
    return data
  }
}

public struct HabitLogFields: EntityFields {
  public static let entityType = "habitLog"
  public var habitId: String
  public var ruleId: String?
  public var day: String
  public var value: Double?
  public var items: [String]?
  public var hidden: Bool?
  public init(habitId: String, ruleId: String? = nil, day: String, value: Double? = nil, items: [String]? = nil, hidden: Bool? = nil) {
    self.habitId = habitId
    self.ruleId = ruleId
    self.day = day
    self.value = value
    self.items = items
    self.hidden = hidden
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let habitId = record.data["habitId"]?.stringValue,
      let day = record.data["day"]?.stringValue
    else { return nil }
    self.habitId = habitId
    self.ruleId = record.data["ruleId"]?.stringValue
    self.day = day
    self.value = record.data["value"]?.numberValue
    self.items = record.data["items"]?.stringsValue
    self.hidden = record.data["hidden"]?.boolValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["habitId"] = .string(habitId)
    if let ruleId { data["ruleId"] = .string(ruleId) }
    data["day"] = .string(day)
    if let value { data["value"] = .number(value) }
    if let items { data["items"] = .array(items.map(JSONValue.string)) }
    if let hidden { data["hidden"] = .bool(hidden) }
    return data
  }
}

public struct BudgetFields: EntityFields {
  public static let entityType = "budget"
  public var month: String
  public var amountMinor: String
  public init(month: String, amountMinor: String) {
    self.month = month
    self.amountMinor = amountMinor
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let month = record.data["month"]?.stringValue,
      let amountMinor = record.data["amountMinor"]?.stringValue
    else { return nil }
    self.month = month
    self.amountMinor = amountMinor
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["month"] = .string(month)
    data["amountMinor"] = .string(amountMinor)
    return data
  }
}

public struct CategoryFields: EntityFields {
  public static let entityType = "category"
  public var name: String
  public var parentId: String?
  public var necessary: Bool?
  public var defaultChildId: String?
  public var showMealTypes: Bool?
  public init(name: String, parentId: String? = nil, necessary: Bool? = nil, defaultChildId: String? = nil, showMealTypes: Bool? = nil) {
    self.name = name
    self.parentId = parentId
    self.necessary = necessary
    self.defaultChildId = defaultChildId
    self.showMealTypes = showMealTypes
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let name = record.data["name"]?.stringValue
    else { return nil }
    self.name = name
    self.parentId = record.data["parentId"]?.stringValue
    self.necessary = record.data["necessary"]?.boolValue
    self.defaultChildId = record.data["defaultChildId"]?.stringValue
    self.showMealTypes = record.data["showMealTypes"]?.boolValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["name"] = .string(name)
    if let parentId { data["parentId"] = .string(parentId) }
    if let necessary { data["necessary"] = .bool(necessary) }
    if let defaultChildId { data["defaultChildId"] = .string(defaultChildId) }
    if let showMealTypes { data["showMealTypes"] = .bool(showMealTypes) }
    return data
  }
}

public struct ExpenseFields: EntityFields {
  public static let entityType = "expense"
  public var title: String
  public var day: String
  public var amountMinor: String
  public var categoryId: String?
  public var subcategoryId: String?
  public var necessary: Bool?
  public var mode: String
  public var startDay: String?
  public var endDay: String?
  public var endedDay: String?
  public var recoveryMinor: String?
  public var recoveryDay: String?
  public var note: String?
  public var wechatMerchant: String?
  public var wechatMerchantRule: [String]?
  public init(title: String, day: String, amountMinor: String, categoryId: String? = nil, subcategoryId: String? = nil, necessary: Bool? = nil, mode: String, startDay: String? = nil, endDay: String? = nil, endedDay: String? = nil, recoveryMinor: String? = nil, recoveryDay: String? = nil, note: String? = nil, wechatMerchant: String? = nil, wechatMerchantRule: [String]? = nil) {
    self.title = title
    self.day = day
    self.amountMinor = amountMinor
    self.categoryId = categoryId
    self.subcategoryId = subcategoryId
    self.necessary = necessary
    self.mode = mode
    self.startDay = startDay
    self.endDay = endDay
    self.endedDay = endedDay
    self.recoveryMinor = recoveryMinor
    self.recoveryDay = recoveryDay
    self.note = note
    self.wechatMerchant = wechatMerchant
    self.wechatMerchantRule = wechatMerchantRule
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let title = record.data["title"]?.stringValue,
      let day = record.data["day"]?.stringValue,
      let amountMinor = record.data["amountMinor"]?.stringValue,
      let mode = record.data["mode"]?.stringValue
    else { return nil }
    self.title = title
    self.day = day
    self.amountMinor = amountMinor
    self.categoryId = record.data["categoryId"]?.stringValue
    self.subcategoryId = record.data["subcategoryId"]?.stringValue
    self.necessary = record.data["necessary"]?.boolValue
    self.mode = mode
    self.startDay = record.data["startDay"]?.stringValue
    self.endDay = record.data["endDay"]?.stringValue
    self.endedDay = record.data["endedDay"]?.stringValue
    self.recoveryMinor = record.data["recoveryMinor"]?.stringValue
    self.recoveryDay = record.data["recoveryDay"]?.stringValue
    self.note = record.data["note"]?.stringValue
    self.wechatMerchant = record.data["wechatMerchant"]?.stringValue
    self.wechatMerchantRule = record.data["wechatMerchantRule"]?.stringsValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["title"] = .string(title)
    data["day"] = .string(day)
    data["amountMinor"] = .string(amountMinor)
    if let categoryId { data["categoryId"] = .string(categoryId) }
    if let subcategoryId { data["subcategoryId"] = .string(subcategoryId) }
    if let necessary { data["necessary"] = .bool(necessary) }
    data["mode"] = .string(mode)
    if let startDay { data["startDay"] = .string(startDay) }
    if let endDay { data["endDay"] = .string(endDay) }
    if let endedDay { data["endedDay"] = .string(endedDay) }
    if let recoveryMinor { data["recoveryMinor"] = .string(recoveryMinor) }
    if let recoveryDay { data["recoveryDay"] = .string(recoveryDay) }
    if let note { data["note"] = .string(note) }
    if let wechatMerchant { data["wechatMerchant"] = .string(wechatMerchant) }
    if let wechatMerchantRule { data["wechatMerchantRule"] = .array(wechatMerchantRule.map(JSONValue.string)) }
    return data
  }
}

public struct RecurringExpenseFields: EntityFields {
  public static let entityType = "recurringExpense"
  public var name: String
  public var amountMinor: String
  public var categoryId: String?
  public var active: Bool?
  public init(name: String, amountMinor: String, categoryId: String? = nil, active: Bool? = nil) {
    self.name = name
    self.amountMinor = amountMinor
    self.categoryId = categoryId
    self.active = active
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let name = record.data["name"]?.stringValue,
      let amountMinor = record.data["amountMinor"]?.stringValue
    else { return nil }
    self.name = name
    self.amountMinor = amountMinor
    self.categoryId = record.data["categoryId"]?.stringValue
    self.active = record.data["active"]?.boolValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["name"] = .string(name)
    data["amountMinor"] = .string(amountMinor)
    if let categoryId { data["categoryId"] = .string(categoryId) }
    if let active { data["active"] = .bool(active) }
    return data
  }
}

public struct WalletFields: EntityFields {
  public static let entityType = "wallet"
  public var name: String
  public var category: String
  public var asset: String?
  public var currency: String
  public var unitPrice: String?
  public var exchangeRate: String?
  public var syncObservedAt: String?
  public var syncName: String?
  public var syncAccount: String?
  public var syncIdentity: String?
  public var syncCollector: String?
  public var syncGrant: String?
  public var syncSuffix: String?
  public var syncMinutes: Int?
  public var syncAttemptAt: String?
  public var syncSuccessAt: String?
  public var syncHealth: String?
  public var syncPaused: Bool?
  public var syncScope: [String]?
  public var syncUnverified: [String]?
  public var syncEarnFrom: String?
  public var syncGapAt: String?
  public init(name: String, category: String, asset: String? = nil, currency: String, unitPrice: String? = nil, exchangeRate: String? = nil, syncObservedAt: String? = nil, syncName: String? = nil, syncAccount: String? = nil, syncIdentity: String? = nil, syncCollector: String? = nil, syncGrant: String? = nil, syncSuffix: String? = nil, syncMinutes: Int? = nil, syncAttemptAt: String? = nil, syncSuccessAt: String? = nil, syncHealth: String? = nil, syncPaused: Bool? = nil, syncScope: [String]? = nil, syncUnverified: [String]? = nil, syncEarnFrom: String? = nil, syncGapAt: String? = nil) {
    self.name = name
    self.category = category
    self.asset = asset
    self.currency = currency
    self.unitPrice = unitPrice
    self.exchangeRate = exchangeRate
    self.syncObservedAt = syncObservedAt
    self.syncName = syncName
    self.syncAccount = syncAccount
    self.syncIdentity = syncIdentity
    self.syncCollector = syncCollector
    self.syncGrant = syncGrant
    self.syncSuffix = syncSuffix
    self.syncMinutes = syncMinutes
    self.syncAttemptAt = syncAttemptAt
    self.syncSuccessAt = syncSuccessAt
    self.syncHealth = syncHealth
    self.syncPaused = syncPaused
    self.syncScope = syncScope
    self.syncUnverified = syncUnverified
    self.syncEarnFrom = syncEarnFrom
    self.syncGapAt = syncGapAt
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let name = record.data["name"]?.stringValue,
      let category = record.data["category"]?.stringValue,
      let currency = record.data["currency"]?.stringValue
    else { return nil }
    self.name = name
    self.category = category
    self.asset = record.data["asset"]?.stringValue
    self.currency = currency
    self.unitPrice = record.data["unitPrice"]?.stringValue
    self.exchangeRate = record.data["exchangeRate"]?.stringValue
    self.syncObservedAt = record.data["syncObservedAt"]?.stringValue
    self.syncName = record.data["syncName"]?.stringValue
    self.syncAccount = record.data["syncAccount"]?.stringValue
    self.syncIdentity = record.data["syncIdentity"]?.stringValue
    self.syncCollector = record.data["syncCollector"]?.stringValue
    self.syncGrant = record.data["syncGrant"]?.stringValue
    self.syncSuffix = record.data["syncSuffix"]?.stringValue
    self.syncMinutes = record.data["syncMinutes"]?.numberValue.map { Int($0) }
    self.syncAttemptAt = record.data["syncAttemptAt"]?.stringValue
    self.syncSuccessAt = record.data["syncSuccessAt"]?.stringValue
    self.syncHealth = record.data["syncHealth"]?.stringValue
    self.syncPaused = record.data["syncPaused"]?.boolValue
    self.syncScope = record.data["syncScope"]?.stringsValue
    self.syncUnverified = record.data["syncUnverified"]?.stringsValue
    self.syncEarnFrom = record.data["syncEarnFrom"]?.stringValue
    self.syncGapAt = record.data["syncGapAt"]?.stringValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["name"] = .string(name)
    data["category"] = .string(category)
    if let asset { data["asset"] = .string(asset) }
    data["currency"] = .string(currency)
    if let unitPrice { data["unitPrice"] = .string(unitPrice) }
    if let exchangeRate { data["exchangeRate"] = .string(exchangeRate) }
    if let syncObservedAt { data["syncObservedAt"] = .string(syncObservedAt) }
    if let syncName { data["syncName"] = .string(syncName) }
    if let syncAccount { data["syncAccount"] = .string(syncAccount) }
    if let syncIdentity { data["syncIdentity"] = .string(syncIdentity) }
    if let syncCollector { data["syncCollector"] = .string(syncCollector) }
    if let syncGrant { data["syncGrant"] = .string(syncGrant) }
    if let syncSuffix { data["syncSuffix"] = .string(syncSuffix) }
    if let syncMinutes { data["syncMinutes"] = .number(Double(syncMinutes)) }
    if let syncAttemptAt { data["syncAttemptAt"] = .string(syncAttemptAt) }
    if let syncSuccessAt { data["syncSuccessAt"] = .string(syncSuccessAt) }
    if let syncHealth { data["syncHealth"] = .string(syncHealth) }
    if let syncPaused { data["syncPaused"] = .bool(syncPaused) }
    if let syncScope { data["syncScope"] = .array(syncScope.map(JSONValue.string)) }
    if let syncUnverified { data["syncUnverified"] = .array(syncUnverified.map(JSONValue.string)) }
    if let syncEarnFrom { data["syncEarnFrom"] = .string(syncEarnFrom) }
    if let syncGapAt { data["syncGapAt"] = .string(syncGapAt) }
    return data
  }
}

public struct AssetFields: EntityFields {
  public static let entityType = "asset"
  public var name: String
  public var symbol: String?
  public var kind: String
  public var quoteId: String?
  public var currency: String?
  public var manualPrice: String?
  public var costBasisAt: String?
  public var costBasisQuantity: String?
  public var costBasisAmount: String?
  public var order: Double?
  public init(name: String, symbol: String? = nil, kind: String, quoteId: String? = nil, currency: String? = nil, manualPrice: String? = nil, costBasisAt: String? = nil, costBasisQuantity: String? = nil, costBasisAmount: String? = nil, order: Double? = nil) {
    self.name = name
    self.symbol = symbol
    self.kind = kind
    self.quoteId = quoteId
    self.currency = currency
    self.manualPrice = manualPrice
    self.costBasisAt = costBasisAt
    self.costBasisQuantity = costBasisQuantity
    self.costBasisAmount = costBasisAmount
    self.order = order
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let name = record.data["name"]?.stringValue,
      let kind = record.data["kind"]?.stringValue
    else { return nil }
    self.name = name
    self.symbol = record.data["symbol"]?.stringValue
    self.kind = kind
    self.quoteId = record.data["quoteId"]?.stringValue
    self.currency = record.data["currency"]?.stringValue
    self.manualPrice = record.data["manualPrice"]?.stringValue
    self.costBasisAt = record.data["costBasisAt"]?.stringValue
    self.costBasisQuantity = record.data["costBasisQuantity"]?.stringValue
    self.costBasisAmount = record.data["costBasisAmount"]?.stringValue
    self.order = record.data["order"]?.numberValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["name"] = .string(name)
    if let symbol { data["symbol"] = .string(symbol) }
    data["kind"] = .string(kind)
    if let quoteId { data["quoteId"] = .string(quoteId) }
    if let currency { data["currency"] = .string(currency) }
    if let manualPrice { data["manualPrice"] = .string(manualPrice) }
    if let costBasisAt { data["costBasisAt"] = .string(costBasisAt) }
    if let costBasisQuantity { data["costBasisQuantity"] = .string(costBasisQuantity) }
    if let costBasisAmount { data["costBasisAmount"] = .string(costBasisAmount) }
    if let order { data["order"] = .number(order) }
    return data
  }
}

public struct AssetPriceFields: EntityFields {
  public static let entityType = "assetPrice"
  public var assetId: String
  public var at: String
  public var price: String
  public init(assetId: String, at: String, price: String) {
    self.assetId = assetId
    self.at = at
    self.price = price
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let assetId = record.data["assetId"]?.stringValue,
      let at = record.data["at"]?.stringValue,
      let price = record.data["price"]?.stringValue
    else { return nil }
    self.assetId = assetId
    self.at = at
    self.price = price
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["assetId"] = .string(assetId)
    data["at"] = .string(at)
    data["price"] = .string(price)
    return data
  }
}

public struct WalletEntryFields: EntityFields {
  public static let entityType = "walletEntry"
  public var walletId: String
  public var assetId: String?
  public var mode: String
  public var quantity: String
  public var at: String
  public var reason: String?
  public var unitPrice: String?
  public var exchangeRate: String?
  public var costKind: String?
  public var costQuantity: String?
  public var costAmount: String?
  public var costSourceId: String?
  public var transferPeerId: String?
  public init(walletId: String, assetId: String? = nil, mode: String, quantity: String, at: String, reason: String? = nil, unitPrice: String? = nil, exchangeRate: String? = nil, costKind: String? = nil, costQuantity: String? = nil, costAmount: String? = nil, costSourceId: String? = nil, transferPeerId: String? = nil) {
    self.walletId = walletId
    self.assetId = assetId
    self.mode = mode
    self.quantity = quantity
    self.at = at
    self.reason = reason
    self.unitPrice = unitPrice
    self.exchangeRate = exchangeRate
    self.costKind = costKind
    self.costQuantity = costQuantity
    self.costAmount = costAmount
    self.costSourceId = costSourceId
    self.transferPeerId = transferPeerId
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let walletId = record.data["walletId"]?.stringValue,
      let mode = record.data["mode"]?.stringValue,
      let quantity = record.data["quantity"]?.stringValue,
      let at = record.data["at"]?.stringValue
    else { return nil }
    self.walletId = walletId
    self.assetId = record.data["assetId"]?.stringValue
    self.mode = mode
    self.quantity = quantity
    self.at = at
    self.reason = record.data["reason"]?.stringValue
    self.unitPrice = record.data["unitPrice"]?.stringValue
    self.exchangeRate = record.data["exchangeRate"]?.stringValue
    self.costKind = record.data["costKind"]?.stringValue
    self.costQuantity = record.data["costQuantity"]?.stringValue
    self.costAmount = record.data["costAmount"]?.stringValue
    self.costSourceId = record.data["costSourceId"]?.stringValue
    self.transferPeerId = record.data["transferPeerId"]?.stringValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["walletId"] = .string(walletId)
    if let assetId { data["assetId"] = .string(assetId) }
    data["mode"] = .string(mode)
    data["quantity"] = .string(quantity)
    data["at"] = .string(at)
    if let reason { data["reason"] = .string(reason) }
    if let unitPrice { data["unitPrice"] = .string(unitPrice) }
    if let exchangeRate { data["exchangeRate"] = .string(exchangeRate) }
    if let costKind { data["costKind"] = .string(costKind) }
    if let costQuantity { data["costQuantity"] = .string(costQuantity) }
    if let costAmount { data["costAmount"] = .string(costAmount) }
    if let costSourceId { data["costSourceId"] = .string(costSourceId) }
    if let transferPeerId { data["transferPeerId"] = .string(transferPeerId) }
    return data
  }
}

public struct DocumentFields: EntityFields {
  public static let entityType = "document"
  public var title: String
  public var body: String?
  public var kind: String
  public var day: String?
  public var month: String?
  public var domainId: String?
  public var activityId: String?
  public var source: String?
  public var tags: [String]?
  public init(title: String, body: String? = nil, kind: String, day: String? = nil, month: String? = nil, domainId: String? = nil, activityId: String? = nil, source: String? = nil, tags: [String]? = nil) {
    self.title = title
    self.body = body
    self.kind = kind
    self.day = day
    self.month = month
    self.domainId = domainId
    self.activityId = activityId
    self.source = source
    self.tags = tags
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let title = record.data["title"]?.stringValue,
      let kind = record.data["kind"]?.stringValue
    else { return nil }
    self.title = title
    self.body = record.data["body"]?.stringValue
    self.kind = kind
    self.day = record.data["day"]?.stringValue
    self.month = record.data["month"]?.stringValue
    self.domainId = record.data["domainId"]?.stringValue
    self.activityId = record.data["activityId"]?.stringValue
    self.source = record.data["source"]?.stringValue
    self.tags = record.data["tags"]?.stringsValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["title"] = .string(title)
    if let body { data["body"] = .string(body) }
    data["kind"] = .string(kind)
    if let day { data["day"] = .string(day) }
    if let month { data["month"] = .string(month) }
    if let domainId { data["domainId"] = .string(domainId) }
    if let activityId { data["activityId"] = .string(activityId) }
    if let source { data["source"] = .string(source) }
    if let tags { data["tags"] = .array(tags.map(JSONValue.string)) }
    return data
  }
}

public struct JournalFields: EntityFields {
  public static let entityType = "journal"
  public var kind: String
  public var day: String
  public var body: String
  public var complete: Bool?
  public init(kind: String, day: String, body: String, complete: Bool? = nil) {
    self.kind = kind
    self.day = day
    self.body = body
    self.complete = complete
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let kind = record.data["kind"]?.stringValue,
      let day = record.data["day"]?.stringValue,
      let body = record.data["body"]?.stringValue
    else { return nil }
    self.kind = kind
    self.day = day
    self.body = body
    self.complete = record.data["complete"]?.boolValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["kind"] = .string(kind)
    data["day"] = .string(day)
    data["body"] = .string(body)
    if let complete { data["complete"] = .bool(complete) }
    return data
  }
}

public struct IdeaFields: EntityFields {
  public static let entityType = "idea"
  public var body: String
  public var day: String
  public var status: String
  public init(body: String, day: String, status: String) {
    self.body = body
    self.day = day
    self.status = status
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let body = record.data["body"]?.stringValue,
      let day = record.data["day"]?.stringValue,
      let status = record.data["status"]?.stringValue
    else { return nil }
    self.body = body
    self.day = day
    self.status = status
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["body"] = .string(body)
    data["day"] = .string(day)
    data["status"] = .string(status)
    return data
  }
}

public struct MemoirFields: EntityFields {
  public static let entityType = "memoir"
  public var period: String
  public var title: String
  public var approxTime: String?
  public var detail: String?
  public var order: Double?
  public init(period: String, title: String, approxTime: String? = nil, detail: String? = nil, order: Double? = nil) {
    self.period = period
    self.title = title
    self.approxTime = approxTime
    self.detail = detail
    self.order = order
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let period = record.data["period"]?.stringValue,
      let title = record.data["title"]?.stringValue
    else { return nil }
    self.period = period
    self.title = title
    self.approxTime = record.data["approxTime"]?.stringValue
    self.detail = record.data["detail"]?.stringValue
    self.order = record.data["order"]?.numberValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["period"] = .string(period)
    data["title"] = .string(title)
    if let approxTime { data["approxTime"] = .string(approxTime) }
    if let detail { data["detail"] = .string(detail) }
    if let order { data["order"] = .number(order) }
    return data
  }
}

public struct ReadingItemFields: EntityFields {
  public static let entityType = "readingItem"
  public var title: String
  public var source: String?
  public var tags: [String]?
  public var note: String?
  public var status: String
  public init(title: String, source: String? = nil, tags: [String]? = nil, note: String? = nil, status: String) {
    self.title = title
    self.source = source
    self.tags = tags
    self.note = note
    self.status = status
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let title = record.data["title"]?.stringValue,
      let status = record.data["status"]?.stringValue
    else { return nil }
    self.title = title
    self.source = record.data["source"]?.stringValue
    self.tags = record.data["tags"]?.stringsValue
    self.note = record.data["note"]?.stringValue
    self.status = status
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["title"] = .string(title)
    if let source { data["source"] = .string(source) }
    if let tags { data["tags"] = .array(tags.map(JSONValue.string)) }
    if let note { data["note"] = .string(note) }
    data["status"] = .string(status)
    return data
  }
}

public struct ExcerptFields: EntityFields {
  public static let entityType = "excerpt"
  public var text: String
  public var source: String?
  public var author: String?
  public var location: String?
  public var thought: String?
  public var tags: [String]?
  public var starred: Bool?
  public var day: String?
  public init(text: String, source: String? = nil, author: String? = nil, location: String? = nil, thought: String? = nil, tags: [String]? = nil, starred: Bool? = nil, day: String? = nil) {
    self.text = text
    self.source = source
    self.author = author
    self.location = location
    self.thought = thought
    self.tags = tags
    self.starred = starred
    self.day = day
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let text = record.data["text"]?.stringValue
    else { return nil }
    self.text = text
    self.source = record.data["source"]?.stringValue
    self.author = record.data["author"]?.stringValue
    self.location = record.data["location"]?.stringValue
    self.thought = record.data["thought"]?.stringValue
    self.tags = record.data["tags"]?.stringsValue
    self.starred = record.data["starred"]?.boolValue
    self.day = record.data["day"]?.stringValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["text"] = .string(text)
    if let source { data["source"] = .string(source) }
    if let author { data["author"] = .string(author) }
    if let location { data["location"] = .string(location) }
    if let thought { data["thought"] = .string(thought) }
    if let tags { data["tags"] = .array(tags.map(JSONValue.string)) }
    if let starred { data["starred"] = .bool(starred) }
    if let day { data["day"] = .string(day) }
    return data
  }
}

public struct MetricFields: EntityFields {
  public static let entityType = "metric"
  public var name: String
  public var unit: String?
  public var minimum: Double?
  public var maximum: Double?
  public init(name: String, unit: String? = nil, minimum: Double? = nil, maximum: Double? = nil) {
    self.name = name
    self.unit = unit
    self.minimum = minimum
    self.maximum = maximum
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let name = record.data["name"]?.stringValue
    else { return nil }
    self.name = name
    self.unit = record.data["unit"]?.stringValue
    self.minimum = record.data["minimum"]?.numberValue
    self.maximum = record.data["maximum"]?.numberValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["name"] = .string(name)
    if let unit { data["unit"] = .string(unit) }
    if let minimum { data["minimum"] = .number(minimum) }
    if let maximum { data["maximum"] = .number(maximum) }
    return data
  }
}

public struct MetricLogFields: EntityFields {
  public static let entityType = "metricLog"
  public var metricId: String
  public var day: String
  public var value: Double?
  public var note: String?
  public init(metricId: String, day: String, value: Double? = nil, note: String? = nil) {
    self.metricId = metricId
    self.day = day
    self.value = value
    self.note = note
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let metricId = record.data["metricId"]?.stringValue,
      let day = record.data["day"]?.stringValue
    else { return nil }
    self.metricId = metricId
    self.day = day
    self.value = record.data["value"]?.numberValue
    self.note = record.data["note"]?.stringValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["metricId"] = .string(metricId)
    data["day"] = .string(day)
    if let value { data["value"] = .number(value) }
    if let note { data["note"] = .string(note) }
    return data
  }
}

public struct CalendarEventFields: EntityFields {
  public static let entityType = "calendarEvent"
  public var title: String
  public var allDay: Bool?
  public var startDay: String
  public var endDay: String?
  public var startTime: String?
  public var endTime: String?
  public var location: String?
  public var note: String?
  public var tone: String?
  public var focusId: String?
  public var `repeat`: String?
  public var repeatInterval: Int?
  public var repeatWeekdays: [String]?
  public var repeatUntil: String?
  public var excludedDays: [String]?
  public var seriesId: String?
  public var occurrenceDay: String?
  public init(title: String, allDay: Bool? = nil, startDay: String, endDay: String? = nil, startTime: String? = nil, endTime: String? = nil, location: String? = nil, note: String? = nil, tone: String? = nil, focusId: String? = nil, `repeat`: String? = nil, repeatInterval: Int? = nil, repeatWeekdays: [String]? = nil, repeatUntil: String? = nil, excludedDays: [String]? = nil, seriesId: String? = nil, occurrenceDay: String? = nil) {
    self.title = title
    self.allDay = allDay
    self.startDay = startDay
    self.endDay = endDay
    self.startTime = startTime
    self.endTime = endTime
    self.location = location
    self.note = note
    self.tone = tone
    self.focusId = focusId
    self.repeat = `repeat`
    self.repeatInterval = repeatInterval
    self.repeatWeekdays = repeatWeekdays
    self.repeatUntil = repeatUntil
    self.excludedDays = excludedDays
    self.seriesId = seriesId
    self.occurrenceDay = occurrenceDay
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let title = record.data["title"]?.stringValue,
      let startDay = record.data["startDay"]?.stringValue
    else { return nil }
    self.title = title
    self.allDay = record.data["allDay"]?.boolValue
    self.startDay = startDay
    self.endDay = record.data["endDay"]?.stringValue
    self.startTime = record.data["startTime"]?.stringValue
    self.endTime = record.data["endTime"]?.stringValue
    self.location = record.data["location"]?.stringValue
    self.note = record.data["note"]?.stringValue
    self.tone = record.data["tone"]?.stringValue
    self.focusId = record.data["focusId"]?.stringValue
    self.repeat = record.data["repeat"]?.stringValue
    self.repeatInterval = record.data["repeatInterval"]?.numberValue.map { Int($0) }
    self.repeatWeekdays = record.data["repeatWeekdays"]?.stringsValue
    self.repeatUntil = record.data["repeatUntil"]?.stringValue
    self.excludedDays = record.data["excludedDays"]?.stringsValue
    self.seriesId = record.data["seriesId"]?.stringValue
    self.occurrenceDay = record.data["occurrenceDay"]?.stringValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["title"] = .string(title)
    if let allDay { data["allDay"] = .bool(allDay) }
    data["startDay"] = .string(startDay)
    if let endDay { data["endDay"] = .string(endDay) }
    if let startTime { data["startTime"] = .string(startTime) }
    if let endTime { data["endTime"] = .string(endTime) }
    if let location { data["location"] = .string(location) }
    if let note { data["note"] = .string(note) }
    if let tone { data["tone"] = .string(tone) }
    if let focusId { data["focusId"] = .string(focusId) }
    if let `repeat` { data["repeat"] = .string(`repeat`) }
    if let repeatInterval { data["repeatInterval"] = .number(Double(repeatInterval)) }
    if let repeatWeekdays { data["repeatWeekdays"] = .array(repeatWeekdays.map(JSONValue.string)) }
    if let repeatUntil { data["repeatUntil"] = .string(repeatUntil) }
    if let excludedDays { data["excludedDays"] = .array(excludedDays.map(JSONValue.string)) }
    if let seriesId { data["seriesId"] = .string(seriesId) }
    if let occurrenceDay { data["occurrenceDay"] = .string(occurrenceDay) }
    return data
  }
}

public struct ImportantDayFields: EntityFields {
  public static let entityType = "importantDay"
  public var name: String
  public var calendar: String
  public var date: String?
  public var lunarYear: Int?
  public var lunarMonth: Int?
  public var lunarDay: Int?
  public var leap: Bool?
  public var `repeat`: String
  public var interval: Int?
  public var intervalUnit: String
  public var remindDays: Int?
  public var dismissedDate: String?
  public var note: String?
  public init(name: String, calendar: String, date: String? = nil, lunarYear: Int? = nil, lunarMonth: Int? = nil, lunarDay: Int? = nil, leap: Bool? = nil, `repeat`: String, interval: Int? = nil, intervalUnit: String, remindDays: Int? = nil, dismissedDate: String? = nil, note: String? = nil) {
    self.name = name
    self.calendar = calendar
    self.date = date
    self.lunarYear = lunarYear
    self.lunarMonth = lunarMonth
    self.lunarDay = lunarDay
    self.leap = leap
    self.repeat = `repeat`
    self.interval = interval
    self.intervalUnit = intervalUnit
    self.remindDays = remindDays
    self.dismissedDate = dismissedDate
    self.note = note
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let name = record.data["name"]?.stringValue,
      let calendar = record.data["calendar"]?.stringValue,
      let `repeat` = record.data["repeat"]?.stringValue,
      let intervalUnit = record.data["intervalUnit"]?.stringValue
    else { return nil }
    self.name = name
    self.calendar = calendar
    self.date = record.data["date"]?.stringValue
    self.lunarYear = record.data["lunarYear"]?.numberValue.map { Int($0) }
    self.lunarMonth = record.data["lunarMonth"]?.numberValue.map { Int($0) }
    self.lunarDay = record.data["lunarDay"]?.numberValue.map { Int($0) }
    self.leap = record.data["leap"]?.boolValue
    self.repeat = `repeat`
    self.interval = record.data["interval"]?.numberValue.map { Int($0) }
    self.intervalUnit = intervalUnit
    self.remindDays = record.data["remindDays"]?.numberValue.map { Int($0) }
    self.dismissedDate = record.data["dismissedDate"]?.stringValue
    self.note = record.data["note"]?.stringValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["name"] = .string(name)
    data["calendar"] = .string(calendar)
    if let date { data["date"] = .string(date) }
    if let lunarYear { data["lunarYear"] = .number(Double(lunarYear)) }
    if let lunarMonth { data["lunarMonth"] = .number(Double(lunarMonth)) }
    if let lunarDay { data["lunarDay"] = .number(Double(lunarDay)) }
    if let leap { data["leap"] = .bool(leap) }
    data["repeat"] = .string(`repeat`)
    if let interval { data["interval"] = .number(Double(interval)) }
    data["intervalUnit"] = .string(intervalUnit)
    if let remindDays { data["remindDays"] = .number(Double(remindDays)) }
    if let dismissedDate { data["dismissedDate"] = .string(dismissedDate) }
    if let note { data["note"] = .string(note) }
    return data
  }
}

public struct StorageBoxFields: EntityFields {
  public static let entityType = "storageBox"
  public var zone: String
  public var name: String
  public var parentId: String?
  public var icon: String?
  public var location: String?
  public var order: Double?
  public init(zone: String, name: String, parentId: String? = nil, icon: String? = nil, location: String? = nil, order: Double? = nil) {
    self.zone = zone
    self.name = name
    self.parentId = parentId
    self.icon = icon
    self.location = location
    self.order = order
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let zone = record.data["zone"]?.stringValue,
      let name = record.data["name"]?.stringValue
    else { return nil }
    self.zone = zone
    self.name = name
    self.parentId = record.data["parentId"]?.stringValue
    self.icon = record.data["icon"]?.stringValue
    self.location = record.data["location"]?.stringValue
    self.order = record.data["order"]?.numberValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["zone"] = .string(zone)
    data["name"] = .string(name)
    if let parentId { data["parentId"] = .string(parentId) }
    if let icon { data["icon"] = .string(icon) }
    if let location { data["location"] = .string(location) }
    if let order { data["order"] = .number(order) }
    return data
  }
}

public struct StorageItemFields: EntityFields {
  public static let entityType = "storageItem"
  public var name: String
  public var icon: String?
  public var status: String
  public var boxId: String?
  public var homeBoxId: String?
  public var takenAt: String?
  public var quantity: Int?
  public var aliases: String?
  public var note: String?
  public var verifiedAt: String?
  public init(name: String, icon: String? = nil, status: String, boxId: String? = nil, homeBoxId: String? = nil, takenAt: String? = nil, quantity: Int? = nil, aliases: String? = nil, note: String? = nil, verifiedAt: String? = nil) {
    self.name = name
    self.icon = icon
    self.status = status
    self.boxId = boxId
    self.homeBoxId = homeBoxId
    self.takenAt = takenAt
    self.quantity = quantity
    self.aliases = aliases
    self.note = note
    self.verifiedAt = verifiedAt
  }
  public init?(_ record: Record) {
    guard record.type == Self.entityType,
      let name = record.data["name"]?.stringValue,
      let status = record.data["status"]?.stringValue
    else { return nil }
    self.name = name
    self.icon = record.data["icon"]?.stringValue
    self.status = status
    self.boxId = record.data["boxId"]?.stringValue
    self.homeBoxId = record.data["homeBoxId"]?.stringValue
    self.takenAt = record.data["takenAt"]?.stringValue
    self.quantity = record.data["quantity"]?.numberValue.map { Int($0) }
    self.aliases = record.data["aliases"]?.stringValue
    self.note = record.data["note"]?.stringValue
    self.verifiedAt = record.data["verifiedAt"]?.stringValue
  }
  public var data: [String: JSONValue] {
    var data: [String: JSONValue] = [:]
    data["name"] = .string(name)
    if let icon { data["icon"] = .string(icon) }
    data["status"] = .string(status)
    if let boxId { data["boxId"] = .string(boxId) }
    if let homeBoxId { data["homeBoxId"] = .string(homeBoxId) }
    if let takenAt { data["takenAt"] = .string(takenAt) }
    if let quantity { data["quantity"] = .number(Double(quantity)) }
    if let aliases { data["aliases"] = .string(aliases) }
    if let note { data["note"] = .string(note) }
    if let verifiedAt { data["verifiedAt"] = .string(verifiedAt) }
    return data
  }
}
