/**
 * The single source of truth for every synchronised entity.
 * Adding or changing a field happens here, then `npm run contracts:generate`
 * and `npm run db:migration` derive everything else.
 * v1 compatibility: only optional additions; anything else needs a v2 plan.
 */
import {
  entity,
  text,
  choice,
  day,
  month,
  timestamp,
  money,
  decimal,
  integer,
  number,
  flag,
  ref,
  strings,
  type DataOf,
  type EntitySpec,
} from "./fields.ts";

const progressState = ["pending", "active", "resolved", "discarded"] as const;
const habitKind = ["binary", "quantity", "checklist"] as const;

export const schema = {
  // workspace
  department: entity("workspace", "workspace_departments", {
    name: text(true),
    features: strings,
    icon: text(false, 40),
  }),
  workspaceConfig: entity("workspace", "workspace_configs", {
    preset: choice(["council", "standard", "minimal", "custom"], false),
    disabledFeatures: strings,
    featureAliases: text(false, 4000),
    hiddenDepartments: strings,
    departmentAliases: text(false, 2000),
    sidebarFavorites: strings,
    phoneShortcuts: strings,
    homeCards: strings,
  }),

  // practice
  domain: entity("practice", "practice_domains", {
    name: text(true),
    focused: flag,
    order: number(),
    // v1 additive: what this domain is for.
    goal: text(false, 2000),
  }),
  activity: entity("practice", "practice_activities", {
    domainId: ref("domain", true),
    name: text(true),
    archived: flag,
  }),
  problem: entity("practice", "practice_problems", {
    domainId: ref("domain", true),
    activityId: ref("activity"),
    title: text(true),
    status: choice(progressState),
    focused: flag,
    // v1 additive: the problem statement, conclusion and next step, as written.
    note: text(false, 20000),
  }),
  solution: entity("practice", "practice_solutions", {
    problemId: ref("problem", true),
    parentId: ref("solution"),
    title: text(true),
    status: choice(progressState),
    reason: text(false, 10000),
  }),
  practiceEvent: entity("practice", "practice_events", {
    domainId: ref("domain", true),
    activityId: ref("activity"),
    // Retain the source ID even if its bookmark is later removed.
    readingItemId: text(false, 36),
    title: text(true, 2000),
    note: text(false, 20000),
    status: choice(["pending", "active", "resolved", "discarded"]),
  }),
  session: entity("practice", "practice_sessions", {
    domainId: ref("domain", true),
    activityId: ref("activity"),
    eventId: ref("practiceEvent"),
    problemId: ref("problem"),
    solutionId: ref("solution"),
    title: text(true),
    day: day(true),
    startedAt: timestamp(),
    endedAt: timestamp(),
    elapsedSeconds: number(),
    runningSince: timestamp(),
    timerMode: choice(["pomodoro"], false),
    pomodoroPauseLimit: choice(["enabled", "expired"], false),
    status: choice(["running", "paused", "finished", "cancelled"]),
    note: text(false, 20000),
    manual: flag,
    segments: strings,
    focusId: ref("focus"),
  }),
  progress: entity("practice", "practice_progress", {
    domainId: ref("domain", true),
    activityId: ref("activity"),
    eventId: ref("practiceEvent"),
    problemId: ref("problem"),
    solutionId: ref("solution"),
    day: day(true),
    body: text(true, 100000),
    focusId: ref("focus"),
  }),

  // tasks
  taskList: entity("tasks", "task_lists", {
    name: text(true, 80),
    parentId: text(false, 36),
  }),
  task: entity("tasks", "tasks", {
    title: text(true),
    status: choice(["pending", "completed", "discarded"]),
    scheduleKind: choice(["unscheduled", "recent", "day", "deadline", "range"]),
    scheduleDate: day(),
    scheduleTime: text(false, 5),
    scheduleDuration: integer(5, 1440),
    scheduleStart: day(),
    scheduleEnd: day(),
    createdAt: timestamp(),
    completedAt: timestamp(),
    note: text(false, 10000),
    listId: text(false, 36),
    prerequisiteIds: strings,
    focusId: ref("focus"),
  }),
  checklist: entity("tasks", "preparation_checklists", {
    archived: flag,
    name: text(true),
    items: strings,
    itemIds: strings,
  }),
  checklistRun: entity("tasks", "preparation_runs", {
    checklistId: ref("checklist", true),
    day: day(true),
    checked: strings,
    itemIds: strings,
    itemLabels: strings,
    checkedItemIds: strings,
    ambiguousChecked: strings,
  }),
  achievement: entity("tasks", "achievements", {
    title: text(true),
    description: text(false, 2000),
    scope: choice(["lifetime", "annual"]),
    year: text(false, 10),
    category: text(false, 80),
    icon: text(false, 40),
    prevIds: strings,
    current: number(0),
    target: number(1),
    unit: text(false, 40),
    completed: flag,
    completedAt: day(),
    note: text(false, 10000),
    autoSource: choice(["manual", "habit_streak", "habit_days", "habit_sum", "focus_hours", "focus_done"], false),
    sourceHabitId: ref("habit"),
    sourceFocusId: ref("focus"),
  }),

  // focus (new entity; all links from existing entity types are optional in v1)
  focus: entity("focus", "focus_items", {
    title: text(true, 160),
    kind: choice(["short", "long"]),
    status: choice(["active", "paused", "completed", "archived"]),
    order: number(),
    summary: text(false, 2000),
    nextAction: text(false, 400),
    targetDate: day(),
    acceptanceCriteria: text(false, 2000),
    acceptanceItems: strings,
    acceptanceIds: strings,
    checkedAcceptanceIds: strings,
    completedAt: day(),
    cadencePeriod: choice(["week", "month"], false),
    cadenceTarget: number(0),
    cadenceUnit: choice(["times", "minutes", "value"], false),
    domainId: ref("domain"),
    activityId: ref("activity"),
    habitIds: strings,
    achievementIds: strings,
  }),

  // sprint
  // A sprint is a bounded outcome with one main line and any number of
  // measurable side lines. Progress is derived from nodes and daily entries.
  sprint: entity("sprint", "sprints", {
    name: text(true, 160),
    goal: text(true, 4000),
    why: text(false, 4000),
    startDay: day(true),
    endDay: day(true),
    status: choice(["active", "completed", "archived"]),
    closedDay: day(),
    // Exact set of child versions the user reviewed at close. Cleared on reopen.
    closeBasis: text(false, 250000),
    domains: strings,
    result: text(false, 4000),
    order: number(),
  }),
  sprintLine: entity("sprint", "sprint_lines", {
    sprintId: ref("sprint", true),
    kind: choice(["main", "quantity"]),
    title: text(true, 200),
    short: text(false, 120),
    domainId: ref("domain"),
    unit: text(false, 40),
    total: number(),
    daily: number(),
    weight: number(),
    order: integer(0, 10000),
    milestoneValues: strings,
    milestoneLabels: strings,
  }),
  sprintStage: entity("sprint", "sprint_stages", {
    lineId: ref("sprintLine", true),
    title: text(true, 200),
    note: text(false, 400),
    order: integer(0, 10000),
  }),
  sprintNode: entity("sprint", "sprint_nodes", {
    stageId: ref("sprintStage", true),
    title: text(true, 300),
    meta: text(false, 1000),
    planDay: integer(0, 10000),
    completedDay: integer(0, 10000), // compatibility offset for earlier clients
    completedOn: day(),
    order: integer(0, 10000),
  }),
  sprintEntry: entity("sprint", "sprint_entries", {
    lineId: ref("sprintLine", true),
    day: day(true),
    amount: number(),
    recordedUnit: text(false, 40),
    note: text(false, 2000),
  }),

  // habits
  habit: entity("habits", "habit_definitions", {
    name: text(true),
    kind: choice(habitKind),
    unit: text(),
    items: strings,
    status: choice(["active", "paused", "optional", "archived"]),
    showHome: flag,
    order: number(),
  }),
  habitRule: entity("habits", "habit_rules", {
    habitId: ref("habit", true),
    effectiveFrom: day(true),
    target: number(),
    weekdays: strings,
    kind: choice(habitKind, false),
    unit: text(),
    items: strings,
  }),
  habitLog: entity("habits", "habit_logs", {
    habitId: ref("habit", true),
    ruleId: ref("habitRule"),
    day: day(true),
    value: number(),
    items: strings,
    hidden: flag,
  }),

  // finance
  budget: entity("finance", "expense_budgets", {
    month: month(true),
    amountMinor: money(true),
  }),
  category: entity("finance", "expense_categories", {
    name: text(true),
    parentId: ref("category"),
    necessary: flag,
    defaultChildId: ref("category"),
    showMealTypes: flag,
  }),
  expense: entity("finance", "expense_entries", {
    title: text(true),
    day: day(true),
    amountMinor: money(true, true),
    categoryId: ref("category"),
    subcategoryId: ref("category"),
    necessary: flag,
    mode: choice(["immediate", "estimated", "fixed"]),
    startDay: day(),
    endDay: day(),
    endedDay: day(),
    recoveryMinor: money(),
    recoveryDay: day(),
    note: text(false, 10000),
    wechatMerchant: text(false, 400),
    // Explicit confirmation: merchant name, category ID, timestamp, optional ledger title.
    wechatMerchantRule: strings,
  }),
  recurringExpense: entity("finance", "recurring_expenses", {
    name: text(true),
    amountMinor: money(true),
    categoryId: ref("category"),
    active: flag,
  }),

  // treasury
  wallet: entity("treasury", "treasury_wallets", {
    name: text(true),
    category: choice(["cny", "external", "crypto", "stock", "bank"]),
    asset: text(),
    currency: text(true),
    unitPrice: decimal(),
    exchangeRate: decimal(),
    // Advanced only by a trusted balance plan, including unchanged snapshots.
    syncObservedAt: timestamp(),
    syncName: text(),
    syncAccount: text(),
    syncIdentity: text(),
    syncCollector: text(),
    // Digest of a device + generation + wallet scoped capability, or a revocation marker.
    syncGrant: text(),
    syncSuffix: text(false, 4),
    syncMinutes: integer(5, 60),
    syncAttemptAt: timestamp(),
    syncSuccessAt: timestamp(),
    syncHealth: text(false, 32),
    syncPaused: flag,
    syncScope: strings,
    syncUnverified: strings,
    syncEarnFrom: timestamp(),
    syncGapAt: timestamp(),
  }),
  // An asset (BTC, NVDA, USD cash…). Its total is the sum of its holdings across wallets.
  asset: entity("treasury", "treasury_assets", {
    name: text(true),
    symbol: text(),
    kind: choice(["crypto", "stock", "fiat"]),
    /** Quote source key, e.g. `coingecko:bitcoin`, `tencent:usNVDA`, `fx:USD`. */
    quoteId: text(),
    /** Quote currency of the market (USD, HKD, CNY…); prices are converted to CNY for totals. */
    currency: text(),
    /** Fallback price in CNY when no live quote is available. */
    manualPrice: decimal(),
    costBasisAt: timestamp(),
    costBasisQuantity: decimal(),
    costBasisAmount: decimal(),
    order: number(),
  }),
  // v1 additive: a price observed for an asset (CNY per unit), so history moves with the market, not only with holdings.
  assetPrice: entity("treasury", "treasury_asset_prices", {
    assetId: ref("asset", true),
    at: timestamp(true),
    price: decimal(true),
  }),
  walletEntry: entity("treasury", "treasury_entries", {
    walletId: ref("wallet", true),
    // Which asset this entry counts in a multi-asset account.
    assetId: ref("asset"),
    mode: choice(["set", "delta"]),
    quantity: decimal(true, true),
    at: timestamp(true),
    reason: text(false, 10000),
    unitPrice: decimal(),
    exchangeRate: decimal(),
    costKind: choice(["buy", "sell", "yield"], false),
    costQuantity: decimal(),
    costAmount: decimal(),
    costSourceId: text(false, 120),
    transferPeerId: text(false, 36),
  }),

  // documents
  document: entity("documents", "documents", {
    title: text(true),
    body: text(false, 1000000),
    kind: choice(["note", "thought", "monthly"]),
    day: day(),
    month: month(),
    domainId: ref("domain"),
    activityId: ref("activity"),
    source: choice(["unknown", "original", "ai", "assisted", "excerpt"], false),
    // v1 additive: free topic tags kept from the original system.
    tags: strings,
  }),

  // journal
  journal: entity("journal", "journal_entries", {
    kind: choice(["chronicle", "raw"]),
    day: day(true),
    body: text(true, 1000000),
    complete: flag,
  }),
  idea: entity("journal", "idea_entries", {
    body: text(true, 100000),
    day: day(true),
    status: choice(["pending", "completed", "discarded"]),
  }),

  memoir: entity("journal", "memoir_entries", {
    period: choice(["high_school", "middle_school", "primary_and_below"]),
    title: text(true, 400),
    approxTime: text(false, 80),
    detail: text(false, 1000000),
    order: number(),
  }),

  // External reading bookmarks, separate from documents and tasks.
  readingItem: entity("journal", "reading_items", {
    title: text(true, 2000),
    source: text(false, 120),
    tags: strings,
    note: text(false, 10000),
    status: choice(["unread", "read"]),
  }),

  excerpt: entity("journal", "reading_excerpts", {
    text: text(true, 10000),
    source: text(false, 200),
    author: text(false, 120),
    location: text(false, 120),
    thought: text(false, 10000),
    tags: strings,
    starred: flag,
    day: day(),
  }),

  // metrics
  metric: entity("metrics", "metric_definitions", {
    name: text(true),
    unit: text(),
    minimum: number(-100000),
    maximum: number(),
  }),
  metricLog: entity("metrics", "metric_entries", {
    metricId: ref("metric", true),
    day: day(true),
    value: number(-100000),
    note: text(false, 10000),
  }),

  // calendar
  calendarEvent: entity("calendar", "calendar_events", {
    title: text(true, 200),
    allDay: flag,
    startDay: day(true),
    endDay: day(),
    startTime: text(false, 5),
    endTime: text(false, 5),
    location: text(false, 300),
    note: text(false, 10000),
    tone: choice(["default", "slate", "sage", "amber", "rose"], false),
    focusId: ref("focus"),
    repeat: choice(["none", "daily", "weekly", "monthly", "yearly"], false),
    repeatInterval: integer(1, 365),
    repeatWeekdays: strings,
    repeatUntil: day(),
    excludedDays: strings,
    seriesId: ref("calendarEvent"),
    occurrenceDay: day(),
  }),
  importantDay: entity("calendar", "important_days", {
    name: text(true),
    calendar: choice(["solar", "lunar"]),
    date: day(),
    lunarYear: integer(1900, 2100),
    lunarMonth: integer(1, 12),
    lunarDay: integer(1, 30),
    leap: flag,
    repeat: choice(["once", "weekly", "monthly", "yearly", "custom"]),
    interval: integer(1, 10000),
    intervalUnit: choice(["day", "week", "month", "year"]),
    remindDays: integer(0, 3650),
    dismissedDate: text(),
    note: text(false, 10000),
  }),

  // storage
  storageBox: entity("storage", "storage_boxes", {
    zone: text(true, 80),
    name: text(true, 120),
    parentId: ref("storageBox"),
    icon: text(false, 40),
    location: text(false, 400),
    order: number(),
  }),
  storageItem: entity("storage", "storage_items", {
    name: text(true, 160),
    icon: text(false, 40),
    status: choice(["in_box", "out"]),
    boxId: ref("storageBox"),
    homeBoxId: ref("storageBox"),
    takenAt: timestamp(),
    quantity: integer(1, 9999),
    aliases: text(false, 200),
    note: text(false, 2000),
    verifiedAt: timestamp(),
  }),
} as const satisfies Record<string, EntitySpec>;

export type EntityType = keyof typeof schema;
export const entityTypes = Object.keys(schema) as EntityType[];
/** Typed payload of one entity type, e.g. `EntityData<"expense">`. */
export type EntityData<T extends EntityType = EntityType> = {
  [K in T]: DataOf<(typeof schema)[K]["fields"]>;
}[T];
export const spec = (type: EntityType): EntitySpec => schema[type];
