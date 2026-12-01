import { useMemo, useSyncExternalStore } from "react";
import {
  BUILTIN_DEPARTMENTS,
  BUILTIN_DEPARTMENT_SPECS,
  TOGGLEABLE_FEATURES as CONFIGURABLE_FEATURES,
  WORKSPACE_CONFIG_ID,
  builtinDepartmentById,
  builtinDepartmentByKey,
  resolveDepartmentFolders,
  type DepartmentFolder,
} from "../../../../modules/workspace/index.ts";
import {
  enqueueTogether,
  put,
  remove,
  saveEdit,
  useEntities,
  type Data,
  type Entity,
} from "../data/entities.ts";
import { feature, features, type FeatureKey } from "../navigation.ts";

export type ReleaseChannel = "stable" | "beta";
export const BETA_FEATURES = ["focus", "schedule", "excerpts"] as const;
const BETA_SET: ReadonlySet<string> = new Set(BETA_FEATURES);
const CHANNEL_STORAGE_KEY = "pc-next-release-channel";
const channelListeners = new Set<() => void>();

export function isBetaFeature(key: string): boolean {
  return BETA_SET.has(key);
}

export function getReleaseChannel(): ReleaseChannel {
  try {
    return localStorage.getItem(CHANNEL_STORAGE_KEY) === "beta" ? "beta" : "stable";
  } catch {
    return "stable";
  }
}

export function setReleaseChannel(next: ReleaseChannel) {
  try {
    localStorage.setItem(CHANNEL_STORAGE_KEY, next);
  } catch {
    // Ignore storage failures in restricted contexts.
  }
  for (const listener of channelListeners) listener();
}

function subscribeReleaseChannel(listener: () => void) {
  channelListeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === CHANNEL_STORAGE_KEY) listener();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    channelListeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

export function useReleaseChannel(): [ReleaseChannel, (next: ReleaseChannel) => void] {
  const channel = useSyncExternalStore(
    subscribeReleaseChannel,
    getReleaseChannel,
    () => "stable" as ReleaseChannel,
  );
  return [channel, setReleaseChannel];
}

const registeredFeatureKeys: ReadonlySet<string> = new Set(features.map(({ key }) => key));
export const FOLDER_FEATURE_KEYS = CONFIGURABLE_FEATURES.filter(
  (key): key is Extract<typeof key, FeatureKey> => registeredFeatureKeys.has(key),
);

export const FOLDER_ICON_OPTIONS = [
  { key: "dept-folder", label: "文件夹" },
  { key: "dept-exec", label: "靶心" },
  { key: "dept-finance", label: "货币" },
  { key: "dept-archive", label: "书架" },
  { key: "dept-academy", label: "原子" },
  { key: "dept-book", label: "书籍" },
  { key: "dept-spark", label: "星芒" },
  { key: "dept-compass", label: "罗盘" },
  { key: "dept-bolt", label: "闪电" },
  { key: "dept-flame", label: "火焰" },
  { key: "dept-leaf", label: "绿叶" },
  { key: "dept-moon", label: "星月" },
  { key: "dept-heart", label: "心形" },
  { key: "dept-clock", label: "时钟" },
  { key: "dept-grid", label: "网格" },
  { key: "dept-layers", label: "层叠" },
  { key: "dept-bulb", label: "灯泡" },
  { key: "dept-bookmark", label: "书签" },
  { key: "dept-shield", label: "盾牌" },
  { key: "dept-globe", label: "地球" },
  { key: "dept-box", label: "盒子" },
  { key: "dept-pen", label: "钢笔" },
  { key: "dept-music", label: "音符" },
  { key: "dept-code", label: "代码" },
] as const;

export const FOLDER_ICON_SET: ReadonlySet<string> = new Set(
  FOLDER_ICON_OPTIONS.map((o) => o.key),
);

export function resolveFolderIconKey(icon?: string): string | null {
  if (!icon || icon === "letter") return null;
  return FOLDER_ICON_SET.has(icon) ? icon : null;
}

export {
  BUILTIN_DEPARTMENTS,
  BUILTIN_DEPARTMENT_SPECS,
  WORKSPACE_CONFIG_ID,
  builtinDepartmentById,
  builtinDepartmentByKey,
  type DepartmentFolder,
};

export function useWorkspaceConfig() {
  const { entities } = useEntities("workspaceConfig");
  const [channel, setChannel] = useReleaseChannel();
  const isBeta = channel === "beta";
  const record: Entity<"workspaceConfig"> | undefined = useMemo(
    () => entities.find((e) => e.id === WORKSPACE_CONFIG_ID) ?? entities[0],
    [entities],
  );
  const hiddenDepartments = useMemo(
    () => (record?.data.hiddenDepartments ?? []) as string[],
    [record],
  );

  return {
    record,
    channel,
    isBeta,
    setChannel,
    isBetaFeature,
    hiddenDepartments,
    isEnabled: (key: string) => isBeta || !isBetaFeature(key),
    labelOf: (key: FeatureKey) => feature(key).name,
  };
}

export interface ResolvedFolder extends DepartmentFolder {
  visibleKeys: FeatureKey[];
}

export function useDepartmentFolders() {
  const { entities: departments } = useEntities("department");
  const ws = useWorkspaceConfig();

  const folders = useMemo<ResolvedFolder[]>(() => {
    const resolved = resolveDepartmentFolders(departments, ws.hiddenDepartments);
    return resolved.map((folder) => ({
      ...folder,
      visibleKeys: folder.features.filter(
        (key): key is FeatureKey =>
          registeredFeatureKeys.has(key) && ws.isEnabled(key),
      ),
    }));
  }, [departments, ws.hiddenDepartments, ws.isBeta]);

  const missingBuiltins = useMemo(
    () =>
      BUILTIN_DEPARTMENT_SPECS.filter(
        (spec) => !folders.some((f) => f.id === spec.id),
      ),
    [folders],
  );

  async function saveHiddenDepartments(nextHidden: string[]) {
    const base: Data = ws.record ? { ...ws.record.data } : {};
    const nextData: Data = { ...base, hiddenDepartments: [...new Set(nextHidden)] };
    if (!ws.record) {
      await put("workspaceConfig", nextData, { id: WORKSPACE_CONFIG_ID });
    } else {
      await saveEdit("workspaceConfig", ws.record.id, ws.record.data, nextData);
    }
  }

  async function createFolder(name: string, featureKeys: string[], icon?: string) {
    const clean = name.trim();
    if (!clean) return;
    const payload: Data = {
      name: clean,
      features: [...new Set(featureKeys)],
    };
    if (icon) payload.icon = icon;
    await put("department", payload);
  }

  async function saveFolder(
    folder: DepartmentFolder,
    next: { name: string; features: string[]; icon?: string },
  ) {
    const clean = next.name.trim();
    if (!clean) return;
    const payload: Data = {
      name: clean,
      features: [...new Set(next.features)],
    };
    if (next.icon !== undefined) {
      payload.icon = next.icon;
    } else if (folder.record?.data.icon !== undefined) {
      payload.icon = folder.record.data.icon;
    }
    if (folder.record) {
      await saveEdit("department", folder.id, folder.record.data, payload);
    } else {
      // Materialize built-in default folder under its deterministic UUID so edits sync everywhere.
      await put("department", payload, { id: folder.id });
    }
  }

  async function deleteFolder(folder: DepartmentFolder) {
    if (folder.builtinKey) {
      const nextHidden = [...new Set([...ws.hiddenDepartments, folder.builtinKey])];
      if (folder.record) {
        const nextConfig: Data = {
          ...(ws.record ? ws.record.data : {}),
          hiddenDepartments: nextHidden,
        };
        await enqueueTogether([
          {
            type: "workspaceConfig",
            id: ws.record?.id ?? WORKSPACE_CONFIG_ID,
            action: "put",
            data: nextConfig,
          },
          {
            type: "department",
            id: folder.record.id,
            action: "delete",
          },
        ]);
      } else {
        await saveHiddenDepartments(nextHidden);
      }
      return;
    }
    if (folder.record) {
      await remove(folder.record);
    }
  }

  async function restoreDefaultFolders() {
    if (ws.hiddenDepartments.length > 0) {
      await saveHiddenDepartments([]);
    }
    // Re-materialize any built-in folder whose tombstone would otherwise keep it hidden.
    for (const spec of missingBuiltins) {
      await put(
        "department",
        { name: spec.key, features: [...spec.features] },
        { id: spec.id },
      );
    }
  }

  async function unhideBuiltinIfNeeded(entityId: string) {
    const spec = builtinDepartmentById(entityId);
    if (!spec) return;
    if (ws.hiddenDepartments.includes(spec.key)) {
      await saveHiddenDepartments(
        ws.hiddenDepartments.filter((k) => k !== spec.key),
      );
    }
  }

  return {
    folders,
    missingBuiltins,
    createFolder,
    saveFolder,
    deleteFolder,
    restoreDefaultFolders,
    unhideBuiltinIfNeeded,
  };
}
