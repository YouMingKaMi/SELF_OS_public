import type { AnyEntity, Entity, EntityData } from "../../packages/contracts/entities.ts";

// A planned day moves with the start. A fact belongs to a Shanghai calendar date.
const stamp = (day: string) => Date.parse(day + "T00:00:00Z");
export const daysBetween = (a: string, b: string) => (stamp(b) - stamp(a)) / 86400000;
export const shiftDay = (start: string, n: number) =>
  new Date(stamp(start) + n * 86400000).toISOString().slice(0, 10);
export const validSprintDay = (d: string) =>
  d >= "1900-01-01" && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(stamp(d)) && shiftDay(d, 0) === d;
export const localDay = (iso: string) => new Date(Date.parse(iso) + 8 * 3600000).toISOString().slice(0, 10);
export const sprintUnit = (unit?: string) => unit?.trim() || "次";
export const completionIndex = (start: string, node: EntityData<"sprintNode">) =>
  node.completedOn ? daysBetween(start, node.completedOn) : node.completedDay;

// Only live children participate. A rename or removal on a second device must
// cause a fresh review, even if the rounded score happens to be identical.
export function sprintBasis(children: readonly Pick<AnyEntity, "id" | "version">[], undatedHistory = false) {
  // An import of pre-closedDay history carries an explicit marker. It can
  // never be confused with an ordinary close that omitted its date.
  return (
    (undatedHistory ? "v1-undated|" : "v1|") +
    children
      .map((r) => r.id.toLowerCase() + "@" + r.version)
      .sort()
      .join("|")
  );
}

export function validateSprint(data: EntityData<"sprint">, projection = false) {
  if (!["active", "completed", "archived"].includes(data.status)) throw Error("INVALID_SPRINT_STATUS");
  if (!projection && (!data.name?.trim() || !data.goal?.trim())) throw Error("INVALID_SPRINT_TITLE");
  if (!validSprintDay(data.startDay) || !validSprintDay(data.endDay)) throw Error("INVALID_DAY");
  const days = daysBetween(data.startDay, data.endDay) + 1;
  if (days < 21 || days > 42) throw Error("INVALID_SPRINT_DURATION");
  if ((data.domains ?? []).length > 20) throw Error("TOO_LONG:domains");
}

export function validateLine(data: EntityData<"sprintLine">) {
  if (data.kind !== "main" && data.kind !== "quantity") throw Error("INVALID_SPRINT_LINE_KIND");
  if (!(Number.isFinite(data.weight) && data.weight! >= 0 && data.weight! <= 1e12))
    throw Error("INVALID_SPRINT_WEIGHT");
  if ((data.daily ?? 0) > 1e12) throw Error("INVALID_SPRINT_DAILY");
  if ((data.total ?? 0) > 1e12) throw Error("INVALID_SPRINT_TOTAL");
  if (data.kind === "main" && data.total !== undefined && (!Number.isFinite(data.total) || data.total <= 0))
    throw Error("INVALID_SPRINT_TOTAL");
  if (data.kind === "quantity") {
    if (!(Number.isFinite(data.total) && data.total! > 0)) throw Error("INVALID_SPRINT_TOTAL");
    if (!(Number.isFinite(data.daily) && data.daily! > 0)) throw Error("INVALID_SPRINT_DAILY");
  } else if (data.daily !== undefined) throw Error("INVALID_SPRINT_MAIN_DAILY");
  const values = (data.milestoneValues ?? []).map(Number);
  if (
    values.length !== (data.milestoneLabels ?? []).length ||
    values.some(
      (v, i) =>
        !Number.isFinite(v) || v <= (values[i - 1] ?? 0) || (data.kind === "quantity" && v > data.total!),
    )
  )
    throw Error("INVALID_SPRINT_MILESTONES");
}

export function checkDays(s: EntityData<"sprint">, n: EntityData<"sprintNode">) {
  const last = daysBetween(s.startDay, s.endDay);
  if (n.planDay == null || !Number.isInteger(n.planDay) || n.planDay < 0 || n.planDay > last)
    throw Error("INVALID_SPRINT_PLAN_DAY");
  if (n.completedOn != null && !validSprintDay(n.completedOn)) throw Error("INVALID_SPRINT_COMPLETED_DAY");
  const day = completionIndex(s.startDay, n);
  if (
    day != null &&
    (!Number.isInteger(day) || day < 0 || day > daysBetween(s.startDay, s.closedDay ?? s.endDay))
  )
    throw Error("INVALID_SPRINT_COMPLETED_DAY");
}

export function checkEntry(
  s: EntityData<"sprint">,
  l: EntityData<"sprintLine">,
  e: EntityData<"sprintEntry">,
) {
  if (!validSprintDay(e.day) || e.day < s.startDay || e.day > (s.closedDay ?? s.endDay))
    throw Error("SPRINT_ENTRY_OUT_OF_RANGE");
  if (e.amount == null || !Number.isFinite(e.amount) || e.amount < 0 || e.amount > 1e12)
    throw Error("INVALID_SPRINT_AMOUNT");
  if (e.recordedUnit != null && e.recordedUnit !== sprintUnit(l.unit)) throw Error("SPRINT_UNIT_CHANGED");
}

export function checkTransition(before: EntityData<"sprint">, after: EntityData<"sprint">) {
  if (before.status === "active" && after.status === "active") return;
  if (before.status === "active") {
    if (!after.closeBasis) throw Error("SPRINT_REVIEW_REQUIRED");
    if (!after.closedDay && !after.closeBasis.startsWith("v1-undated|"))
      throw Error("INVALID_SPRINT_CLOSED_DAY");
  }
  // The same command cannot both reopen history and rewrite the targets.
  for (const field of ["name", "goal", "why", "startDay", "endDay", "order"] as const) {
    if (before[field] !== after[field]) throw Error("SPRINT_CLOSED");
  }
  if (JSON.stringify(before.domains ?? []) !== JSON.stringify(after.domains ?? []))
    throw Error("SPRINT_CLOSED");
  if (
    before.status !== "active" &&
    after.status !== "active" &&
    (before.closedDay !== after.closedDay || before.closeBasis !== after.closeBasis)
  )
    throw Error("SPRINT_CLOSED");
}

export const sprintTypes = ["sprint", "sprintLine", "sprintStage", "sprintNode", "sprintEntry"] as const;
export type Period = {
  root: Entity<"sprint">;
  lines: Entity<"sprintLine">[];
  stages: Entity<"sprintStage">[];
  nodes: Entity<"sprintNode">[];
  entries: Entity<"sprintEntry">[];
};
export const childrenOf = (p: Period) => [...p.lines, ...p.stages, ...p.nodes, ...p.entries];

// Group in dependency order, independently of backup order. Detached rows
// are reported, never guessed to belong to the currently active period.
export function sprintGraph(rows: readonly AnyEntity[]) {
  const periods = new Map<string, Period>();
  const owner = new Map<string, Period>();
  const detached: string[] = [];
  const types = new Map(rows.filter((r) => !r.deleted).map((r) => [r.id, r.type]));
  const of = <T extends (typeof sprintTypes)[number]>(type: T) =>
    rows.filter((r) => !r.deleted && r.type === type) as Entity<T>[];
  for (const root of of("sprint")) {
    const p: Period = { root, lines: [], stages: [], nodes: [], entries: [] };
    periods.set(root.id, p);
    owner.set(root.id, p);
  }
  function attach(id: string, parent: string, type: "sprint" | "sprintLine" | "sprintStage") {
    const p = types.get(parent) === type ? owner.get(parent) : undefined;
    if (p) owner.set(id, p);
    else detached.push(id);
    return p;
  }
  for (const l of of("sprintLine")) attach(l.id, l.data.sprintId, "sprint")?.lines.push(l);
  for (const s of of("sprintStage")) attach(s.id, s.data.lineId, "sprintLine")?.stages.push(s);
  for (const n of of("sprintNode")) attach(n.id, n.data.stageId, "sprintStage")?.nodes.push(n);
  for (const e of of("sprintEntry")) attach(e.id, e.data.lineId, "sprintLine")?.entries.push(e);
  return { periods, owner, detached };
}

export function validatePeriod(p: Period, today?: string, projection = false) {
  const s = p.root.data;
  validateSprint(s, projection);
  if (
    (s.status === "active" && (s.closedDay || s.closeBasis)) ||
    (s.closedDay &&
      (!validSprintDay(s.closedDay) ||
        s.closedDay < s.startDay ||
        s.closedDay > s.endDay ||
        (today && s.closedDay > today)))
  )
    throw Error("INVALID_SPRINT_CLOSED_DAY");
  if (today && s.status !== "active" && s.startDay > today) throw Error("INVALID_SPRINT_CLOSED_DAY");
  const lines = new Map(p.lines.map((l) => [l.id, l.data]));
  if (p.lines.filter((l) => l.data.kind === "main").length > 1) throw Error("DUPLICATE_SPRINT_MAIN_LINE");
  for (const l of p.lines) validateLine(l.data);
  for (const stage of p.stages)
    if (lines.get(stage.data.lineId)?.kind !== "main") throw Error("INVALID_SPRINT_LINE_KIND");
  for (const n of p.nodes) {
    checkDays(s, n.data);
    const idx = completionIndex(s.startDay, n.data);
    if (today && idx != null && idx > daysBetween(s.startDay, today)) throw Error("SPRINT_FUTURE_RECORD");
  }
  const seen = new Set<string>();
  for (const { data: e } of p.entries) {
    const line = lines.get(e.lineId);
    if (line?.kind !== "quantity") throw Error("INVALID_SPRINT_LINE_KIND");
    checkEntry(s, line, e);
    if (today && e.day > today) throw Error("SPRINT_FUTURE_RECORD");
    const key = e.lineId + ":" + e.day;
    if (seen.has(key)) throw Error("DUPLICATE_SPRINT_ENTRY");
    seen.add(key);
  }
  if (s.closeBasis && s.closeBasis !== sprintBasis(childrenOf(p), !s.closedDay))
    throw Error("SPRINT_REVIEW_REQUIRED");
}

// A backup is a final state, not a stream of unrelated field updates.
export function validateSprintWorkspace(rows: readonly AnyEntity[], today: string) {
  const graph = sprintGraph(rows);
  if (graph.detached.length) throw Error("SPRINT_ORPHAN");
  const domains = new Set(rows.filter((r) => !r.deleted && r.type === "domain").map((r) => r.id));
  let active = 0;
  for (const p of graph.periods.values()) {
    validatePeriod(p, today);
    if (p.root.data.status === "active" && ++active > 1) throw Error("DUPLICATE_ACTIVE_SPRINT");
    for (const id of [...(p.root.data.domains ?? []), ...p.lines.map((l) => l.data.domainId)]) {
      if (id && !domains.has(id)) throw Error("MISSING_REFERENCE:domainId");
    }
  }
  return graph;
}

// Check a local transaction as a whole. Import and offline writes must not bypass
// immutability just because there is no server listening to the device.
export function validateSprintChanges(
  before: readonly AnyEntity[],
  updates: readonly AnyEntity[],
  today: string,
  restore = false,
) {
  const existing = new Map(before.map((row) => [row.id, row]));
  const next = new Map(existing);
  for (const row of updates) next.set(row.id, row);
  const old = sprintGraph(before);
  const rows = [...next.values()];
  const current = restore ? validateSprintWorkspace(rows, today) : sprintGraph(rows);
  const touched = new Set<Period>();
  for (const row of updates) {
    if (!row.type.startsWith("sprint")) continue;
    const prior = existing.get(row.id);
    const prev = old.owner.get(row.id);
    const p = current.owner.get(row.id);
    if (!row.deleted && !p) throw Error("SPRINT_ORPHAN");
    if (prior && prior.type !== row.type) throw Error("INVALID_SPRINT_MOVE");
    if (p) touched.add(p);
    if (prev && current.periods.has(prev.root.id)) touched.add(current.periods.get(prev.root.id)!);
    if (row.type === "sprint") {
      if (!restore && !prev && !row.deleted && row.data.status !== "active")
        throw Error("SPRINT_REVIEW_REQUIRED");
      if (prev) {
        if (row.deleted && prev.root.data.status !== "active") throw Error("SPRINT_CLOSED");
        if (!row.deleted && p) {
          checkTransition(prev.root.data, p.root.data);
          if (
            prev.root.data.startDay !== p.root.data.startDay &&
            prev.nodes.some((n) => completionIndex(prev.root.data.startDay, n.data) != null)
          )
            throw Error("SPRINT_START_LOCKED");
          if (
            !restore &&
            prev.root.data.status === "active" &&
            p.root.data.status !== "active" &&
            !p.root.data.closedDay
          )
            throw Error("INVALID_SPRINT_CLOSED_DAY");
        }
      }
      if (
        !row.deleted &&
        row.data.status === "active" &&
        [...current.periods.values()].some((q) => q !== p && q.root.data.status === "active")
      )
        throw Error("DUPLICATE_ACTIVE_SPRINT");
      if (!row.deleted && Array.isArray(row.data.domains))
        for (const id of row.data.domains) {
          if (prev?.root.data.domains?.includes(id)) continue;
          const domain = next.get(id);
          if (domain?.type !== "domain" || domain.deleted) throw Error("MISSING_REFERENCE:domainId");
        }
      continue;
    }
    if (prev && p && prev.root.id !== p.root.id) throw Error("INVALID_SPRINT_MOVE");
    const parent = prev ?? (p && old.periods.get(p.root.id));
    if (parent && parent.root.data.status !== "active") throw Error("SPRINT_CLOSED");
    if (!restore && p && p.root.data.status !== "active") throw Error("SPRINT_CLOSED");
    if (row.deleted) continue;
    if (
      row.type === "sprintLine" &&
      typeof row.data.domainId === "string" &&
      prior?.data.domainId !== row.data.domainId
    ) {
      const domain = next.get(row.data.domainId);
      if (domain?.type !== "domain" || domain.deleted) throw Error("MISSING_REFERENCE:domainId");
    }
    if (row.type === "sprintLine" && prior) {
      if (row.data.kind !== prior.data.kind || row.data.sprintId !== prior.data.sprintId)
        throw Error("INVALID_SPRINT_MOVE");
      if (
        sprintUnit(row.data.unit as string) !== sprintUnit(prior.data.unit as string) &&
        prev?.entries.some((e) => e.data.lineId === row.id)
      )
        throw Error("SPRINT_UNIT_LOCKED");
    }
    if (
      row.type === "sprintEntry" &&
      prior &&
      (row.data.lineId !== prior.data.lineId || row.data.day !== prior.data.day)
    )
      throw Error("INVALID_SPRINT_MOVE");
    if (row.type === "sprintStage" && prior && row.data.lineId !== prior.data.lineId)
      throw Error("INVALID_SPRINT_MOVE");
  }
  if (!restore) {
    if (current.detached.some((id) => !old.detached.includes(id))) throw Error("SPRINT_ORPHAN");
    for (const p of touched) validatePeriod(p, today);
  }
  return current;
}

// Check the same unfiltered period the store will validate at commit. This
// preview also works when a caller supplies only children of the edited row.
export function validateSprintEdit(
  before: Entity<"sprint">,
  next: EntityData<"sprint">,
  rows: readonly AnyEntity[],
) {
  const p = sprintGraph([...rows.filter((r) => r.id !== before.id), before]).periods.get(before.id);
  if (!p) throw Error("SPRINT_ORPHAN");
  if (
    before.data.startDay !== next.startDay &&
    p.nodes.some((n) => completionIndex(before.data.startDay, n.data) != null)
  )
    throw Error("SPRINT_START_LOCKED");
  validatePeriod({ ...p, root: { ...before, data: next } });
}
