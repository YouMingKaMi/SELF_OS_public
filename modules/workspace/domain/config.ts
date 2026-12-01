import type { Entity } from "../../../packages/contracts/entities.ts";
import type { EntityData } from "../../../packages/contracts/schema.ts";

export const WORKSPACE_CONFIG_ID = "c0000000-0000-4000-8000-000000000001";

export const TOGGLEABLE_FEATURES = [
  "focus", "schedule", "practice", "tasks", "achievements", "habits", "ideas", "reading", "checklists",
  "thoughts", "expenses", "treasury", "freedom", "chronicle", "memoir", "storage",
  "raw", "monthly", "metrics", "days", "notes", "excerpts",
] as const;

const aliasableCore = ["home", "departments", "discover"] as const;
const coreFeatures = new Set<string>([...aliasableCore, "settings"]);
export const ALIASABLE_FEATURES = [...aliasableCore, ...TOGGLEABLE_FEATURES] as const;
export const BUILTIN_DEPARTMENTS = ["执行部", "财政部", "档案库", "中科院"] as const;

export const BUILTIN_DEPARTMENT_SPECS = [
  {
    id: "d0000000-0000-4000-8000-000000000001",
    key: "执行部",
    defaultIcon: "dept-exec",
    features: ["focus", "schedule", "practice", "tasks", "achievements", "ideas", "reading", "checklists"],
  },
  {
    id: "d0000000-0000-4000-8000-000000000002",
    key: "财政部",
    defaultIcon: "dept-finance",
    features: ["expenses", "treasury", "freedom"],
  },
  {
    id: "d0000000-0000-4000-8000-000000000003",
    key: "档案库",
    defaultIcon: "dept-archive",
    features: ["chronicle", "memoir", "excerpts", "storage", "raw", "monthly", "metrics", "days", "thoughts", "habits"],
  },
  {
    id: "d0000000-0000-4000-8000-000000000004",
    key: "中科院",
    defaultIcon: "dept-academy",
    features: ["notes"],
  },
] as const satisfies readonly {
  id: string;
  key: typeof BUILTIN_DEPARTMENTS[number];
  defaultIcon: string;
  features: readonly typeof TOGGLEABLE_FEATURES[number][];
}[];

export const builtinDepartmentById = (id: string) =>
  BUILTIN_DEPARTMENT_SPECS.find((spec) => spec.id === id.toLowerCase());
export const builtinDepartmentByKey = (key: string) =>
  BUILTIN_DEPARTMENT_SPECS.find((spec) => spec.key === key);

type DepartmentRecord = Entity<"department">;
export type DepartmentFolder = {
  id: string;
  builtinKey?: typeof BUILTIN_DEPARTMENTS[number];
  name: string;
  features: string[];
  icon?: string;
  record?: DepartmentRecord;
};

function departmentIcon(icon: unknown, defaultIcon?: string): string | undefined {
  if (icon === undefined) return defaultIcon;
  return typeof icon === "string" && icon.length > 0 ? icon : undefined;
}

/** Tombstones can be supplied as full rows or as IDs alongside live rows. */
export function resolveDepartmentFolders(
  departments: readonly (DepartmentRecord | string)[],
  hiddenDepartments: readonly string[],
): DepartmentFolder[] {
  const live = new Map<string, DepartmentRecord>();
  const deleted = new Set<string>();
  for (const record of departments) {
    if (typeof record === "string") deleted.add(record.toLowerCase());
    else if (record.deleted) deleted.add(record.id.toLowerCase());
    else live.set(record.id.toLowerCase(), record);
  }
  const folders: DepartmentFolder[] = [];
  for (const spec of BUILTIN_DEPARTMENT_SPECS) {
    const record = live.get(spec.id);
    live.delete(spec.id);
    if (record) folders.push({
      id: spec.id, builtinKey: spec.key, name: record.data.name,
      features: [...(record.data.features ?? [])],
      icon: departmentIcon(record.data.icon, spec.defaultIcon),
      record,
    });
    else if (!deleted.has(spec.id) && !hiddenDepartments.includes(spec.key))
      folders.push({
        id: spec.id, builtinKey: spec.key, name: spec.key,
        features: [...spec.features], icon: spec.defaultIcon, record: undefined,
      });
  }
  for (const id of [...live.keys()].sort()) {
    const record = live.get(id)!;
    folders.push({
      id: record.id, name: record.data.name, features: [...(record.data.features ?? [])],
      icon: departmentIcon(record.data.icon), record,
    });
  }
  return folders;
}

export type WorkspacePreset = NonNullable<EntityData<"workspaceConfig">["preset"]>;

export const WORKSPACE_PRESETS = {
  council: { disabledFeatures: [], hiddenDepartments: [] },
  standard: {
    disabledFeatures: [
      "practice", "reading", "checklists", "thoughts", "treasury", "freedom",
      "memoir", "raw", "monthly", "metrics", "excerpts",
    ],
    hiddenDepartments: [],
  },
  minimal: {
    disabledFeatures: [
      "focus", "schedule", "practice", "achievements", "ideas", "reading", "checklists", "thoughts",
      "treasury", "freedom", "memoir", "storage", "raw", "monthly", "metrics", "days", "excerpts",
    ],
    hiddenDepartments: [],
  },
} as const satisfies Record<Exclude<WorkspacePreset, "custom">, {
  disabledFeatures: readonly string[];
  hiddenDepartments: readonly string[];
}>;

// Under Unicode matching, this range only catches unpaired UTF-16 surrogates.
const loneSurrogate = /[\uD800-\uDFFF]/u;

export function decodeAliasObject(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw, (key: string, entry: unknown) => {
      if (loneSurrogate.test(key) || (typeof entry === "string" && loneSurrogate.test(entry)))
        throw new Error("Invalid Unicode in alias JSON");
      return entry;
    });
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

export function parseAliasMap(raw?: string | null): Record<string, string> {
  const object = raw == null ? null : decodeAliasObject(raw);
  const entries: [string, string][] = [];
  for (const [key, value] of Object.entries(object ?? {})) {
    if (typeof value !== "string") continue;
    const alias = value.trim();
    if (alias) entries.push([key, alias]);
  }
  return Object.fromEntries(entries);
}

export function stringifyAliasMap(map: Readonly<Record<string, string>>): string | null {
  const pairs: string[] = [];
  for (const key of Object.keys(map).sort()) {
    const alias = map[key].trim();
    if (alias) pairs.push(JSON.stringify(key) + ":" + JSON.stringify(alias));
  }
  return pairs.length ? "{" + pairs.join(",") + "}" : null;
}

function matches(values: ReadonlySet<string>, expected: readonly string[]): boolean {
  return values.size === expected.length && expected.every((value) => values.has(value));
}

export function detectWorkspacePreset(
  disabledFeatures?: readonly string[] | null,
  hiddenDepartments?: readonly string[] | null,
): WorkspacePreset {
  const disabled = new Set(disabledFeatures);
  const hidden = new Set(hiddenDepartments);
  for (const name of ["council", "standard", "minimal"] as const) {
    const preset = WORKSPACE_PRESETS[name];
    if (matches(disabled, preset.disabledFeatures) && matches(hidden, preset.hiddenDepartments))
      return name;
  }
  return "custom";
}

export function isFeatureEnabled(key: string, disabledFeatures?: readonly string[] | null): boolean {
  return coreFeatures.has(key) || !disabledFeatures?.includes(key);
}
