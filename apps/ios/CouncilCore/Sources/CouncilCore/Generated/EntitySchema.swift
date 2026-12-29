// Generated from packages/contracts/schema.ts by scripts/generate-contracts.ts. Do not edit.
import Foundation

public enum FieldKind: String, Sendable {
  case string, choice, day, month, timestamp, money, decimal, integer, number, boolean, ref, strings
}
public struct FieldSpec: Sendable {
  public let name: String
  /** Column in the local table. */
  public let column: String
  public let kind: FieldKind
  public let required: Bool
  /** SQLite storage class of the column. */
  public let storage: String
  public var values: [String] = []
  public var target: String? = nil
  public var minimum: Double? = nil
  public var maximum: Double? = nil
}
public struct EntitySpec: Sendable {
  public let type: String
  public let module: String
  public let table: String
  public let fields: [FieldSpec]
  public func field(_ name: String) -> FieldSpec? { fields.first { $0.name == name } }
}
public enum EntityType: String, Codable, Sendable, CaseIterable {
  case department
  case workspaceConfig
  case domain
  case activity
  case problem
  case solution
  case practiceEvent
  case session
  case progress
  case taskList
  case task
  case checklist
  case checklistRun
  case achievement
  case focus
  case sprint
  case sprintLine
  case sprintStage
  case sprintNode
  case sprintEntry
  case habit
  case habitRule
  case habitLog
  case budget
  case category
  case expense
  case recurringExpense
  case wallet
  case asset
  case assetPrice
  case walletEntry
  case document
  case journal
  case idea
  case memoir
  case readingItem
  case excerpt
  case metric
  case metricLog
  case calendarEvent
  case importantDay
  case storageBox
  case storageItem
}
public enum EntitySchema {
  public static let all: [EntitySpec] = [
    EntitySpec(type: "department", module: "workspace", table: "workspace_departments", fields: [
      FieldSpec(name: "name", column: "name", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "features", column: "features", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "icon", column: "icon", kind: .string, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "workspaceConfig", module: "workspace", table: "workspace_configs", fields: [
      FieldSpec(name: "preset", column: "preset", kind: .choice, required: false, storage: "TEXT", values: ["council", "standard", "minimal", "custom"]),
      FieldSpec(name: "disabledFeatures", column: "disabled_features", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "featureAliases", column: "feature_aliases", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "hiddenDepartments", column: "hidden_departments", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "departmentAliases", column: "department_aliases", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "sidebarFavorites", column: "sidebar_favorites", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "phoneShortcuts", column: "phone_shortcuts", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "homeCards", column: "home_cards", kind: .strings, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "domain", module: "practice", table: "practice_domains", fields: [
      FieldSpec(name: "name", column: "name", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "focused", column: "focused", kind: .boolean, required: false, storage: "INTEGER"),
      FieldSpec(name: "order", column: "order", kind: .number, required: false, storage: "REAL", minimum: 0, maximum: 1000000000000),
      FieldSpec(name: "goal", column: "goal", kind: .string, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "activity", module: "practice", table: "practice_activities", fields: [
      FieldSpec(name: "domainId", column: "domain_id", kind: .ref, required: true, storage: "TEXT", target: "domain"),
      FieldSpec(name: "name", column: "name", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "archived", column: "archived", kind: .boolean, required: false, storage: "INTEGER"),
    ]),
    EntitySpec(type: "problem", module: "practice", table: "practice_problems", fields: [
      FieldSpec(name: "domainId", column: "domain_id", kind: .ref, required: true, storage: "TEXT", target: "domain"),
      FieldSpec(name: "activityId", column: "activity_id", kind: .ref, required: false, storage: "TEXT", target: "activity"),
      FieldSpec(name: "title", column: "title", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "status", column: "status", kind: .choice, required: true, storage: "TEXT", values: ["pending", "active", "resolved", "discarded"]),
      FieldSpec(name: "focused", column: "focused", kind: .boolean, required: false, storage: "INTEGER"),
      FieldSpec(name: "note", column: "note", kind: .string, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "solution", module: "practice", table: "practice_solutions", fields: [
      FieldSpec(name: "problemId", column: "problem_id", kind: .ref, required: true, storage: "TEXT", target: "problem"),
      FieldSpec(name: "parentId", column: "parent_id", kind: .ref, required: false, storage: "TEXT", target: "solution"),
      FieldSpec(name: "title", column: "title", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "status", column: "status", kind: .choice, required: true, storage: "TEXT", values: ["pending", "active", "resolved", "discarded"]),
      FieldSpec(name: "reason", column: "reason", kind: .string, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "practiceEvent", module: "practice", table: "practice_events", fields: [
      FieldSpec(name: "domainId", column: "domain_id", kind: .ref, required: true, storage: "TEXT", target: "domain"),
      FieldSpec(name: "activityId", column: "activity_id", kind: .ref, required: false, storage: "TEXT", target: "activity"),
      FieldSpec(name: "readingItemId", column: "reading_item_id", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "title", column: "title", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "note", column: "note", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "status", column: "status", kind: .choice, required: true, storage: "TEXT", values: ["pending", "active", "resolved", "discarded"]),
    ]),
    EntitySpec(type: "session", module: "practice", table: "practice_sessions", fields: [
      FieldSpec(name: "domainId", column: "domain_id", kind: .ref, required: true, storage: "TEXT", target: "domain"),
      FieldSpec(name: "activityId", column: "activity_id", kind: .ref, required: false, storage: "TEXT", target: "activity"),
      FieldSpec(name: "eventId", column: "event_id", kind: .ref, required: false, storage: "TEXT", target: "practiceEvent"),
      FieldSpec(name: "problemId", column: "problem_id", kind: .ref, required: false, storage: "TEXT", target: "problem"),
      FieldSpec(name: "solutionId", column: "solution_id", kind: .ref, required: false, storage: "TEXT", target: "solution"),
      FieldSpec(name: "title", column: "title", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "day", column: "day", kind: .day, required: true, storage: "TEXT"),
      FieldSpec(name: "startedAt", column: "started_at", kind: .timestamp, required: false, storage: "TEXT"),
      FieldSpec(name: "endedAt", column: "ended_at", kind: .timestamp, required: false, storage: "TEXT"),
      FieldSpec(name: "elapsedSeconds", column: "elapsed_seconds", kind: .number, required: false, storage: "REAL", minimum: 0, maximum: 1000000000000),
      FieldSpec(name: "runningSince", column: "running_since", kind: .timestamp, required: false, storage: "TEXT"),
      FieldSpec(name: "timerMode", column: "timer_mode", kind: .choice, required: false, storage: "TEXT", values: ["pomodoro"]),
      FieldSpec(name: "pomodoroPauseLimit", column: "pomodoro_pause_limit", kind: .choice, required: false, storage: "TEXT", values: ["enabled", "expired"]),
      FieldSpec(name: "status", column: "status", kind: .choice, required: true, storage: "TEXT", values: ["running", "paused", "finished", "cancelled"]),
      FieldSpec(name: "note", column: "note", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "manual", column: "manual", kind: .boolean, required: false, storage: "INTEGER"),
      FieldSpec(name: "segments", column: "segments", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "focusId", column: "focus_id", kind: .ref, required: false, storage: "TEXT", target: "focus"),
    ]),
    EntitySpec(type: "progress", module: "practice", table: "practice_progress", fields: [
      FieldSpec(name: "domainId", column: "domain_id", kind: .ref, required: true, storage: "TEXT", target: "domain"),
      FieldSpec(name: "activityId", column: "activity_id", kind: .ref, required: false, storage: "TEXT", target: "activity"),
      FieldSpec(name: "eventId", column: "event_id", kind: .ref, required: false, storage: "TEXT", target: "practiceEvent"),
      FieldSpec(name: "problemId", column: "problem_id", kind: .ref, required: false, storage: "TEXT", target: "problem"),
      FieldSpec(name: "solutionId", column: "solution_id", kind: .ref, required: false, storage: "TEXT", target: "solution"),
      FieldSpec(name: "day", column: "day", kind: .day, required: true, storage: "TEXT"),
      FieldSpec(name: "body", column: "body", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "focusId", column: "focus_id", kind: .ref, required: false, storage: "TEXT", target: "focus"),
    ]),
    EntitySpec(type: "taskList", module: "tasks", table: "task_lists", fields: [
      FieldSpec(name: "name", column: "name", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "parentId", column: "parent_id", kind: .string, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "task", module: "tasks", table: "tasks", fields: [
      FieldSpec(name: "title", column: "title", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "status", column: "status", kind: .choice, required: true, storage: "TEXT", values: ["pending", "completed", "discarded"]),
      FieldSpec(name: "scheduleKind", column: "schedule_kind", kind: .choice, required: true, storage: "TEXT", values: ["unscheduled", "recent", "day", "deadline", "range"]),
      FieldSpec(name: "scheduleDate", column: "schedule_date", kind: .day, required: false, storage: "TEXT"),
      FieldSpec(name: "scheduleTime", column: "schedule_time", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "scheduleDuration", column: "schedule_duration", kind: .integer, required: false, storage: "INTEGER", minimum: 5, maximum: 1440),
      FieldSpec(name: "scheduleStart", column: "schedule_start", kind: .day, required: false, storage: "TEXT"),
      FieldSpec(name: "scheduleEnd", column: "schedule_end", kind: .day, required: false, storage: "TEXT"),
      FieldSpec(name: "createdAt", column: "created_at", kind: .timestamp, required: false, storage: "TEXT"),
      FieldSpec(name: "completedAt", column: "completed_at", kind: .timestamp, required: false, storage: "TEXT"),
      FieldSpec(name: "note", column: "note", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "listId", column: "list_id", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "prerequisiteIds", column: "prerequisite_ids", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "focusId", column: "focus_id", kind: .ref, required: false, storage: "TEXT", target: "focus"),
    ]),
    EntitySpec(type: "checklist", module: "tasks", table: "preparation_checklists", fields: [
      FieldSpec(name: "archived", column: "archived", kind: .boolean, required: false, storage: "INTEGER"),
      FieldSpec(name: "name", column: "name", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "items", column: "items", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "itemIds", column: "item_ids", kind: .strings, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "checklistRun", module: "tasks", table: "preparation_runs", fields: [
      FieldSpec(name: "checklistId", column: "checklist_id", kind: .ref, required: true, storage: "TEXT", target: "checklist"),
      FieldSpec(name: "day", column: "day", kind: .day, required: true, storage: "TEXT"),
      FieldSpec(name: "checked", column: "checked", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "itemIds", column: "item_ids", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "itemLabels", column: "item_labels", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "checkedItemIds", column: "checked_item_ids", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "ambiguousChecked", column: "ambiguous_checked", kind: .strings, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "achievement", module: "tasks", table: "achievements", fields: [
      FieldSpec(name: "title", column: "title", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "description", column: "description", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "scope", column: "scope", kind: .choice, required: true, storage: "TEXT", values: ["lifetime", "annual"]),
      FieldSpec(name: "year", column: "year", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "category", column: "category", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "icon", column: "icon", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "prevIds", column: "prev_ids", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "current", column: "current", kind: .number, required: false, storage: "REAL", minimum: 0, maximum: 1000000000000),
      FieldSpec(name: "target", column: "target", kind: .number, required: false, storage: "REAL", minimum: 1, maximum: 1000000000000),
      FieldSpec(name: "unit", column: "unit", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "completed", column: "completed", kind: .boolean, required: false, storage: "INTEGER"),
      FieldSpec(name: "completedAt", column: "completed_at", kind: .day, required: false, storage: "TEXT"),
      FieldSpec(name: "note", column: "note", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "autoSource", column: "auto_source", kind: .choice, required: false, storage: "TEXT", values: ["manual", "habit_streak", "habit_days", "habit_sum", "focus_hours", "focus_done"]),
      FieldSpec(name: "sourceHabitId", column: "source_habit_id", kind: .ref, required: false, storage: "TEXT", target: "habit"),
      FieldSpec(name: "sourceFocusId", column: "source_focus_id", kind: .ref, required: false, storage: "TEXT", target: "focus"),
    ]),
    EntitySpec(type: "focus", module: "focus", table: "focus_items", fields: [
      FieldSpec(name: "title", column: "title", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "kind", column: "kind", kind: .choice, required: true, storage: "TEXT", values: ["short", "long"]),
      FieldSpec(name: "status", column: "status", kind: .choice, required: true, storage: "TEXT", values: ["active", "paused", "completed", "archived"]),
      FieldSpec(name: "order", column: "order", kind: .number, required: false, storage: "REAL", minimum: 0, maximum: 1000000000000),
      FieldSpec(name: "summary", column: "summary", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "nextAction", column: "next_action", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "targetDate", column: "target_date", kind: .day, required: false, storage: "TEXT"),
      FieldSpec(name: "acceptanceCriteria", column: "acceptance_criteria", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "acceptanceItems", column: "acceptance_items", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "acceptanceIds", column: "acceptance_ids", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "checkedAcceptanceIds", column: "checked_acceptance_ids", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "completedAt", column: "completed_at", kind: .day, required: false, storage: "TEXT"),
      FieldSpec(name: "cadencePeriod", column: "cadence_period", kind: .choice, required: false, storage: "TEXT", values: ["week", "month"]),
      FieldSpec(name: "cadenceTarget", column: "cadence_target", kind: .number, required: false, storage: "REAL", minimum: 0, maximum: 1000000000000),
      FieldSpec(name: "cadenceUnit", column: "cadence_unit", kind: .choice, required: false, storage: "TEXT", values: ["times", "minutes", "value"]),
      FieldSpec(name: "domainId", column: "domain_id", kind: .ref, required: false, storage: "TEXT", target: "domain"),
      FieldSpec(name: "activityId", column: "activity_id", kind: .ref, required: false, storage: "TEXT", target: "activity"),
      FieldSpec(name: "habitIds", column: "habit_ids", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "achievementIds", column: "achievement_ids", kind: .strings, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "sprint", module: "sprint", table: "sprints", fields: [
      FieldSpec(name: "name", column: "name", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "goal", column: "goal", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "why", column: "why", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "startDay", column: "start_day", kind: .day, required: true, storage: "TEXT"),
      FieldSpec(name: "endDay", column: "end_day", kind: .day, required: true, storage: "TEXT"),
      FieldSpec(name: "status", column: "status", kind: .choice, required: true, storage: "TEXT", values: ["active", "completed", "archived"]),
      FieldSpec(name: "closedDay", column: "closed_day", kind: .day, required: false, storage: "TEXT"),
      FieldSpec(name: "closeBasis", column: "close_basis", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "domains", column: "domains", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "result", column: "result", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "order", column: "order", kind: .number, required: false, storage: "REAL", minimum: 0, maximum: 1000000000000),
    ]),
    EntitySpec(type: "sprintLine", module: "sprint", table: "sprint_lines", fields: [
      FieldSpec(name: "sprintId", column: "sprint_id", kind: .ref, required: true, storage: "TEXT", target: "sprint"),
      FieldSpec(name: "kind", column: "kind", kind: .choice, required: true, storage: "TEXT", values: ["main", "quantity"]),
      FieldSpec(name: "title", column: "title", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "short", column: "short", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "domainId", column: "domain_id", kind: .ref, required: false, storage: "TEXT", target: "domain"),
      FieldSpec(name: "unit", column: "unit", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "total", column: "total", kind: .number, required: false, storage: "REAL", minimum: 0, maximum: 1000000000000),
      FieldSpec(name: "daily", column: "daily", kind: .number, required: false, storage: "REAL", minimum: 0, maximum: 1000000000000),
      FieldSpec(name: "weight", column: "weight", kind: .number, required: false, storage: "REAL", minimum: 0, maximum: 1000000000000),
      FieldSpec(name: "order", column: "order", kind: .integer, required: false, storage: "INTEGER", minimum: 0, maximum: 10000),
      FieldSpec(name: "milestoneValues", column: "milestone_values", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "milestoneLabels", column: "milestone_labels", kind: .strings, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "sprintStage", module: "sprint", table: "sprint_stages", fields: [
      FieldSpec(name: "lineId", column: "line_id", kind: .ref, required: true, storage: "TEXT", target: "sprintLine"),
      FieldSpec(name: "title", column: "title", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "note", column: "note", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "order", column: "order", kind: .integer, required: false, storage: "INTEGER", minimum: 0, maximum: 10000),
    ]),
    EntitySpec(type: "sprintNode", module: "sprint", table: "sprint_nodes", fields: [
      FieldSpec(name: "stageId", column: "stage_id", kind: .ref, required: true, storage: "TEXT", target: "sprintStage"),
      FieldSpec(name: "title", column: "title", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "meta", column: "meta", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "planDay", column: "plan_day", kind: .integer, required: false, storage: "INTEGER", minimum: 0, maximum: 10000),
      FieldSpec(name: "completedDay", column: "completed_day", kind: .integer, required: false, storage: "INTEGER", minimum: 0, maximum: 10000),
      FieldSpec(name: "completedOn", column: "completed_on", kind: .day, required: false, storage: "TEXT"),
      FieldSpec(name: "order", column: "order", kind: .integer, required: false, storage: "INTEGER", minimum: 0, maximum: 10000),
    ]),
    EntitySpec(type: "sprintEntry", module: "sprint", table: "sprint_entries", fields: [
      FieldSpec(name: "lineId", column: "line_id", kind: .ref, required: true, storage: "TEXT", target: "sprintLine"),
      FieldSpec(name: "day", column: "day", kind: .day, required: true, storage: "TEXT"),
      FieldSpec(name: "amount", column: "amount", kind: .number, required: false, storage: "REAL", minimum: 0, maximum: 1000000000000),
      FieldSpec(name: "recordedUnit", column: "recorded_unit", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "note", column: "note", kind: .string, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "habit", module: "habits", table: "habit_definitions", fields: [
      FieldSpec(name: "name", column: "name", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "kind", column: "kind", kind: .choice, required: true, storage: "TEXT", values: ["binary", "quantity", "checklist"]),
      FieldSpec(name: "unit", column: "unit", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "items", column: "items", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "status", column: "status", kind: .choice, required: true, storage: "TEXT", values: ["active", "paused", "optional", "archived"]),
      FieldSpec(name: "showHome", column: "show_home", kind: .boolean, required: false, storage: "INTEGER"),
      FieldSpec(name: "order", column: "order", kind: .number, required: false, storage: "REAL", minimum: 0, maximum: 1000000000000),
    ]),
    EntitySpec(type: "habitRule", module: "habits", table: "habit_rules", fields: [
      FieldSpec(name: "habitId", column: "habit_id", kind: .ref, required: true, storage: "TEXT", target: "habit"),
      FieldSpec(name: "effectiveFrom", column: "effective_from", kind: .day, required: true, storage: "TEXT"),
      FieldSpec(name: "target", column: "target", kind: .number, required: false, storage: "REAL", minimum: 0, maximum: 1000000000000),
      FieldSpec(name: "weekdays", column: "weekdays", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "kind", column: "kind", kind: .choice, required: false, storage: "TEXT", values: ["binary", "quantity", "checklist"]),
      FieldSpec(name: "unit", column: "unit", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "items", column: "items", kind: .strings, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "habitLog", module: "habits", table: "habit_logs", fields: [
      FieldSpec(name: "habitId", column: "habit_id", kind: .ref, required: true, storage: "TEXT", target: "habit"),
      FieldSpec(name: "ruleId", column: "rule_id", kind: .ref, required: false, storage: "TEXT", target: "habitRule"),
      FieldSpec(name: "day", column: "day", kind: .day, required: true, storage: "TEXT"),
      FieldSpec(name: "value", column: "value", kind: .number, required: false, storage: "REAL", minimum: 0, maximum: 1000000000000),
      FieldSpec(name: "items", column: "items", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "hidden", column: "hidden", kind: .boolean, required: false, storage: "INTEGER"),
    ]),
    EntitySpec(type: "budget", module: "finance", table: "expense_budgets", fields: [
      FieldSpec(name: "month", column: "month", kind: .month, required: true, storage: "TEXT"),
      FieldSpec(name: "amountMinor", column: "amount_minor", kind: .money, required: true, storage: "INTEGER"),
    ]),
    EntitySpec(type: "category", module: "finance", table: "expense_categories", fields: [
      FieldSpec(name: "name", column: "name", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "parentId", column: "parent_id", kind: .ref, required: false, storage: "TEXT", target: "category"),
      FieldSpec(name: "necessary", column: "necessary", kind: .boolean, required: false, storage: "INTEGER"),
      FieldSpec(name: "defaultChildId", column: "default_child_id", kind: .ref, required: false, storage: "TEXT", target: "category"),
      FieldSpec(name: "showMealTypes", column: "show_meal_types", kind: .boolean, required: false, storage: "INTEGER"),
    ]),
    EntitySpec(type: "expense", module: "finance", table: "expense_entries", fields: [
      FieldSpec(name: "title", column: "title", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "day", column: "day", kind: .day, required: true, storage: "TEXT"),
      FieldSpec(name: "amountMinor", column: "amount_minor", kind: .money, required: true, storage: "INTEGER"),
      FieldSpec(name: "categoryId", column: "category_id", kind: .ref, required: false, storage: "TEXT", target: "category"),
      FieldSpec(name: "subcategoryId", column: "subcategory_id", kind: .ref, required: false, storage: "TEXT", target: "category"),
      FieldSpec(name: "necessary", column: "necessary", kind: .boolean, required: false, storage: "INTEGER"),
      FieldSpec(name: "mode", column: "mode", kind: .choice, required: true, storage: "TEXT", values: ["immediate", "estimated", "fixed"]),
      FieldSpec(name: "startDay", column: "start_day", kind: .day, required: false, storage: "TEXT"),
      FieldSpec(name: "endDay", column: "end_day", kind: .day, required: false, storage: "TEXT"),
      FieldSpec(name: "endedDay", column: "ended_day", kind: .day, required: false, storage: "TEXT"),
      FieldSpec(name: "recoveryMinor", column: "recovery_minor", kind: .money, required: false, storage: "INTEGER"),
      FieldSpec(name: "recoveryDay", column: "recovery_day", kind: .day, required: false, storage: "TEXT"),
      FieldSpec(name: "note", column: "note", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "wechatMerchant", column: "wechat_merchant", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "wechatMerchantRule", column: "wechat_merchant_rule", kind: .strings, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "recurringExpense", module: "finance", table: "recurring_expenses", fields: [
      FieldSpec(name: "name", column: "name", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "amountMinor", column: "amount_minor", kind: .money, required: true, storage: "INTEGER"),
      FieldSpec(name: "categoryId", column: "category_id", kind: .ref, required: false, storage: "TEXT", target: "category"),
      FieldSpec(name: "active", column: "active", kind: .boolean, required: false, storage: "INTEGER"),
    ]),
    EntitySpec(type: "wallet", module: "treasury", table: "treasury_wallets", fields: [
      FieldSpec(name: "name", column: "name", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "category", column: "category", kind: .choice, required: true, storage: "TEXT", values: ["cny", "external", "crypto", "stock", "bank"]),
      FieldSpec(name: "asset", column: "asset", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "currency", column: "currency", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "unitPrice", column: "unit_price", kind: .decimal, required: false, storage: "TEXT"),
      FieldSpec(name: "exchangeRate", column: "exchange_rate", kind: .decimal, required: false, storage: "TEXT"),
      FieldSpec(name: "syncObservedAt", column: "sync_observed_at", kind: .timestamp, required: false, storage: "TEXT"),
      FieldSpec(name: "syncName", column: "sync_name", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "syncAccount", column: "sync_account", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "syncIdentity", column: "sync_identity", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "syncCollector", column: "sync_collector", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "syncGrant", column: "sync_grant", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "syncSuffix", column: "sync_suffix", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "syncMinutes", column: "sync_minutes", kind: .integer, required: false, storage: "INTEGER", minimum: 5, maximum: 60),
      FieldSpec(name: "syncAttemptAt", column: "sync_attempt_at", kind: .timestamp, required: false, storage: "TEXT"),
      FieldSpec(name: "syncSuccessAt", column: "sync_success_at", kind: .timestamp, required: false, storage: "TEXT"),
      FieldSpec(name: "syncHealth", column: "sync_health", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "syncPaused", column: "sync_paused", kind: .boolean, required: false, storage: "INTEGER"),
      FieldSpec(name: "syncScope", column: "sync_scope", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "syncUnverified", column: "sync_unverified", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "syncEarnFrom", column: "sync_earn_from", kind: .timestamp, required: false, storage: "TEXT"),
      FieldSpec(name: "syncGapAt", column: "sync_gap_at", kind: .timestamp, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "asset", module: "treasury", table: "treasury_assets", fields: [
      FieldSpec(name: "name", column: "name", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "symbol", column: "symbol", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "kind", column: "kind", kind: .choice, required: true, storage: "TEXT", values: ["crypto", "stock", "fiat"]),
      FieldSpec(name: "quoteId", column: "quote_id", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "currency", column: "currency", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "manualPrice", column: "manual_price", kind: .decimal, required: false, storage: "TEXT"),
      FieldSpec(name: "costBasisAt", column: "cost_basis_at", kind: .timestamp, required: false, storage: "TEXT"),
      FieldSpec(name: "costBasisQuantity", column: "cost_basis_quantity", kind: .decimal, required: false, storage: "TEXT"),
      FieldSpec(name: "costBasisAmount", column: "cost_basis_amount", kind: .decimal, required: false, storage: "TEXT"),
      FieldSpec(name: "order", column: "order", kind: .number, required: false, storage: "REAL", minimum: 0, maximum: 1000000000000),
    ]),
    EntitySpec(type: "assetPrice", module: "treasury", table: "treasury_asset_prices", fields: [
      FieldSpec(name: "assetId", column: "asset_id", kind: .ref, required: true, storage: "TEXT", target: "asset"),
      FieldSpec(name: "at", column: "at", kind: .timestamp, required: true, storage: "TEXT"),
      FieldSpec(name: "price", column: "price", kind: .decimal, required: true, storage: "TEXT"),
    ]),
    EntitySpec(type: "walletEntry", module: "treasury", table: "treasury_entries", fields: [
      FieldSpec(name: "walletId", column: "wallet_id", kind: .ref, required: true, storage: "TEXT", target: "wallet"),
      FieldSpec(name: "assetId", column: "asset_id", kind: .ref, required: false, storage: "TEXT", target: "asset"),
      FieldSpec(name: "mode", column: "mode", kind: .choice, required: true, storage: "TEXT", values: ["set", "delta"]),
      FieldSpec(name: "quantity", column: "quantity", kind: .decimal, required: true, storage: "TEXT"),
      FieldSpec(name: "at", column: "at", kind: .timestamp, required: true, storage: "TEXT"),
      FieldSpec(name: "reason", column: "reason", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "unitPrice", column: "unit_price", kind: .decimal, required: false, storage: "TEXT"),
      FieldSpec(name: "exchangeRate", column: "exchange_rate", kind: .decimal, required: false, storage: "TEXT"),
      FieldSpec(name: "costKind", column: "cost_kind", kind: .choice, required: false, storage: "TEXT", values: ["buy", "sell", "yield"]),
      FieldSpec(name: "costQuantity", column: "cost_quantity", kind: .decimal, required: false, storage: "TEXT"),
      FieldSpec(name: "costAmount", column: "cost_amount", kind: .decimal, required: false, storage: "TEXT"),
      FieldSpec(name: "costSourceId", column: "cost_source_id", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "transferPeerId", column: "transfer_peer_id", kind: .string, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "document", module: "documents", table: "documents", fields: [
      FieldSpec(name: "title", column: "title", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "body", column: "body", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "kind", column: "kind", kind: .choice, required: true, storage: "TEXT", values: ["note", "thought", "monthly"]),
      FieldSpec(name: "day", column: "day", kind: .day, required: false, storage: "TEXT"),
      FieldSpec(name: "month", column: "month", kind: .month, required: false, storage: "TEXT"),
      FieldSpec(name: "domainId", column: "domain_id", kind: .ref, required: false, storage: "TEXT", target: "domain"),
      FieldSpec(name: "activityId", column: "activity_id", kind: .ref, required: false, storage: "TEXT", target: "activity"),
      FieldSpec(name: "source", column: "source", kind: .choice, required: false, storage: "TEXT", values: ["unknown", "original", "ai", "assisted", "excerpt"]),
      FieldSpec(name: "tags", column: "tags", kind: .strings, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "journal", module: "journal", table: "journal_entries", fields: [
      FieldSpec(name: "kind", column: "kind", kind: .choice, required: true, storage: "TEXT", values: ["chronicle", "raw"]),
      FieldSpec(name: "day", column: "day", kind: .day, required: true, storage: "TEXT"),
      FieldSpec(name: "body", column: "body", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "complete", column: "complete", kind: .boolean, required: false, storage: "INTEGER"),
    ]),
    EntitySpec(type: "idea", module: "journal", table: "idea_entries", fields: [
      FieldSpec(name: "body", column: "body", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "day", column: "day", kind: .day, required: true, storage: "TEXT"),
      FieldSpec(name: "status", column: "status", kind: .choice, required: true, storage: "TEXT", values: ["pending", "completed", "discarded"]),
    ]),
    EntitySpec(type: "memoir", module: "journal", table: "memoir_entries", fields: [
      FieldSpec(name: "period", column: "period", kind: .choice, required: true, storage: "TEXT", values: ["high_school", "middle_school", "primary_and_below"]),
      FieldSpec(name: "title", column: "title", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "approxTime", column: "approx_time", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "detail", column: "detail", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "order", column: "order", kind: .number, required: false, storage: "REAL", minimum: 0, maximum: 1000000000000),
    ]),
    EntitySpec(type: "readingItem", module: "journal", table: "reading_items", fields: [
      FieldSpec(name: "title", column: "title", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "source", column: "source", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "tags", column: "tags", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "note", column: "note", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "status", column: "status", kind: .choice, required: true, storage: "TEXT", values: ["unread", "read"]),
    ]),
    EntitySpec(type: "excerpt", module: "journal", table: "reading_excerpts", fields: [
      FieldSpec(name: "text", column: "text", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "source", column: "source", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "author", column: "author", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "location", column: "location", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "thought", column: "thought", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "tags", column: "tags", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "starred", column: "starred", kind: .boolean, required: false, storage: "INTEGER"),
      FieldSpec(name: "day", column: "day", kind: .day, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "metric", module: "metrics", table: "metric_definitions", fields: [
      FieldSpec(name: "name", column: "name", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "unit", column: "unit", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "minimum", column: "minimum", kind: .number, required: false, storage: "REAL", minimum: -100000, maximum: 1000000000000),
      FieldSpec(name: "maximum", column: "maximum", kind: .number, required: false, storage: "REAL", minimum: 0, maximum: 1000000000000),
    ]),
    EntitySpec(type: "metricLog", module: "metrics", table: "metric_entries", fields: [
      FieldSpec(name: "metricId", column: "metric_id", kind: .ref, required: true, storage: "TEXT", target: "metric"),
      FieldSpec(name: "day", column: "day", kind: .day, required: true, storage: "TEXT"),
      FieldSpec(name: "value", column: "value", kind: .number, required: false, storage: "REAL", minimum: -100000, maximum: 1000000000000),
      FieldSpec(name: "note", column: "note", kind: .string, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "calendarEvent", module: "calendar", table: "calendar_events", fields: [
      FieldSpec(name: "title", column: "title", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "allDay", column: "all_day", kind: .boolean, required: false, storage: "INTEGER"),
      FieldSpec(name: "startDay", column: "start_day", kind: .day, required: true, storage: "TEXT"),
      FieldSpec(name: "endDay", column: "end_day", kind: .day, required: false, storage: "TEXT"),
      FieldSpec(name: "startTime", column: "start_time", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "endTime", column: "end_time", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "location", column: "location", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "note", column: "note", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "tone", column: "tone", kind: .choice, required: false, storage: "TEXT", values: ["default", "slate", "sage", "amber", "rose"]),
      FieldSpec(name: "focusId", column: "focus_id", kind: .ref, required: false, storage: "TEXT", target: "focus"),
      FieldSpec(name: "repeat", column: "repeat", kind: .choice, required: false, storage: "TEXT", values: ["none", "daily", "weekly", "monthly", "yearly"]),
      FieldSpec(name: "repeatInterval", column: "repeat_interval", kind: .integer, required: false, storage: "INTEGER", minimum: 1, maximum: 365),
      FieldSpec(name: "repeatWeekdays", column: "repeat_weekdays", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "repeatUntil", column: "repeat_until", kind: .day, required: false, storage: "TEXT"),
      FieldSpec(name: "excludedDays", column: "excluded_days", kind: .strings, required: false, storage: "TEXT"),
      FieldSpec(name: "seriesId", column: "series_id", kind: .ref, required: false, storage: "TEXT", target: "calendarEvent"),
      FieldSpec(name: "occurrenceDay", column: "occurrence_day", kind: .day, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "importantDay", module: "calendar", table: "important_days", fields: [
      FieldSpec(name: "name", column: "name", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "calendar", column: "calendar", kind: .choice, required: true, storage: "TEXT", values: ["solar", "lunar"]),
      FieldSpec(name: "date", column: "date", kind: .day, required: false, storage: "TEXT"),
      FieldSpec(name: "lunarYear", column: "lunar_year", kind: .integer, required: false, storage: "INTEGER", minimum: 1900, maximum: 2100),
      FieldSpec(name: "lunarMonth", column: "lunar_month", kind: .integer, required: false, storage: "INTEGER", minimum: 1, maximum: 12),
      FieldSpec(name: "lunarDay", column: "lunar_day", kind: .integer, required: false, storage: "INTEGER", minimum: 1, maximum: 30),
      FieldSpec(name: "leap", column: "leap", kind: .boolean, required: false, storage: "INTEGER"),
      FieldSpec(name: "repeat", column: "repeat", kind: .choice, required: true, storage: "TEXT", values: ["once", "weekly", "monthly", "yearly", "custom"]),
      FieldSpec(name: "interval", column: "interval", kind: .integer, required: false, storage: "INTEGER", minimum: 1, maximum: 10000),
      FieldSpec(name: "intervalUnit", column: "interval_unit", kind: .choice, required: true, storage: "TEXT", values: ["day", "week", "month", "year"]),
      FieldSpec(name: "remindDays", column: "remind_days", kind: .integer, required: false, storage: "INTEGER", minimum: 0, maximum: 3650),
      FieldSpec(name: "dismissedDate", column: "dismissed_date", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "note", column: "note", kind: .string, required: false, storage: "TEXT"),
    ]),
    EntitySpec(type: "storageBox", module: "storage", table: "storage_boxes", fields: [
      FieldSpec(name: "zone", column: "zone", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "name", column: "name", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "parentId", column: "parent_id", kind: .ref, required: false, storage: "TEXT", target: "storageBox"),
      FieldSpec(name: "icon", column: "icon", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "location", column: "location", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "order", column: "order", kind: .number, required: false, storage: "REAL", minimum: 0, maximum: 1000000000000),
    ]),
    EntitySpec(type: "storageItem", module: "storage", table: "storage_items", fields: [
      FieldSpec(name: "name", column: "name", kind: .string, required: true, storage: "TEXT"),
      FieldSpec(name: "icon", column: "icon", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "status", column: "status", kind: .choice, required: true, storage: "TEXT", values: ["in_box", "out"]),
      FieldSpec(name: "boxId", column: "box_id", kind: .ref, required: false, storage: "TEXT", target: "storageBox"),
      FieldSpec(name: "homeBoxId", column: "home_box_id", kind: .ref, required: false, storage: "TEXT", target: "storageBox"),
      FieldSpec(name: "takenAt", column: "taken_at", kind: .timestamp, required: false, storage: "TEXT"),
      FieldSpec(name: "quantity", column: "quantity", kind: .integer, required: false, storage: "INTEGER", minimum: 1, maximum: 9999),
      FieldSpec(name: "aliases", column: "aliases", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "note", column: "note", kind: .string, required: false, storage: "TEXT"),
      FieldSpec(name: "verifiedAt", column: "verified_at", kind: .timestamp, required: false, storage: "TEXT"),
    ]),
  ]
  public static let byType: [String: EntitySpec] = Dictionary(
    uniqueKeysWithValues: all.map { ($0.type, $0) })
}
