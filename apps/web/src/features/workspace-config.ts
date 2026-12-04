import { useMemo, useSyncExternalStore } from "react";
import {
  BUILTIN_DEPARTMENT_SPECS,
  TOGGLEABLE_FEATURES as CONFIGURABLE_FEATURES,
  WORKSPACE_CONFIG_ID,
  builtinDepartmentById,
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
} from "../data/entities.ts";
import { features, type FeatureKey } from "../navigation.ts";
import { usePreference } from "../ui/shared.tsx";

type ReleaseChannel = "stable" | "beta";
const betaFeatures: ReadonlySet<string> = new Set(["focus", "schedule", "excerpts"]);
const CHANNEL_STORAGE_KEY = "pc-next-release-channel";
const channelListeners = new Set<() => void>();

function getReleaseChannel(): ReleaseChannel {
  try {
    return localStorage.getItem(CHANNEL_STORAGE_KEY) === "beta" ? "beta" : "stable";
  } catch {
    return "stable";
  }
}

function setReleaseChannel(next: ReleaseChannel) {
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

export function useReleaseChannel() {
  const channel = useSyncExternalStore(
    subscribeReleaseChannel,
    getReleaseChannel,
    () => "stable" as const,
  );
  return useMemo(
    () => ({
      channel,
      isBeta: channel === "beta",
      isEnabled: (key: string) => channel === "beta" || !betaFeatures.has(key),
      setChannel: setReleaseChannel,
    }),
    [channel],
  );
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

const folderIconKeys: ReadonlySet<string> = new Set(
  FOLDER_ICON_OPTIONS.map((o) => o.key),
);

export function resolveFolderIconKey(icon?: string): string | null {
  return icon && folderIconKeys.has(icon) ? icon : null;
}

const defaultPinnedDepartments = BUILTIN_DEPARTMENT_SPECS.map(({ id }) => id);

export function usePinnedDepartmentFolders() {
  const [common, setCommon] = usePreference<string[]>(
    "common-departments",
    defaultPinnedDepartments,
  );

  function isPinned(folder: DepartmentFolder) {
    // Older preferences stored built-in keys before folders gained stable IDs.
    return (
      common.includes(folder.id) ||
      (folder.builtinKey !== undefined && common.includes(folder.builtinKey))
    );
  }

  function togglePin(folder: DepartmentFolder) {
    setCommon(
      isPinned(folder)
        ? common.filter((key) => key !== folder.id && key !== folder.builtinKey)
        : [...common, folder.id],
    );
  }

  return { isPinned, togglePin };
}

export interface ResolvedFolder extends DepartmentFolder {
  visibleKeys: FeatureKey[];
}

const noHiddenDepartments: readonly string[] = [];

export function useDepartmentFolders() {
  const { entities: departments } = useEntities("department");
  const { entities: configs } = useEntities("workspaceConfig");
  const { isEnabled } = useReleaseChannel();
  const config = configs.find((record) => record.id === WORKSPACE_CONFIG_ID) ?? configs[0];
  const hiddenDepartments = config?.data.hiddenDepartments ?? noHiddenDepartments;

  const folders = useMemo<ResolvedFolder[]>(() => {
    const resolved = resolveDepartmentFolders(departments, hiddenDepartments);
    return resolved.map((folder) => ({
      ...folder,
      visibleKeys: folder.features.filter(
        (key): key is FeatureKey =>
          registeredFeatureKeys.has(key) && isEnabled(key),
      ),
    }));
  }, [departments, hiddenDepartments, isEnabled]);

  const missingBuiltins = useMemo(
    () =>
      BUILTIN_DEPARTMENT_SPECS.filter(
        (spec) => !folders.some((f) => f.id === spec.id),
      ),
    [folders],
  );

  async function saveHiddenDepartments(nextHidden: string[]) {
    const nextData: Data = { ...config?.data, hiddenDepartments: [...new Set(nextHidden)] };
    if (!config) {
      await put("workspaceConfig", nextData, { id: WORKSPACE_CONFIG_ID });
    } else {
      await saveEdit("workspaceConfig", config.id, config.data, nextData);
    }
  }

  async function createFolder(name: string, featureKeys: string[], icon: string) {
    const clean = name.trim();
    if (!clean) return;
    await put("department", {
      name: clean,
      features: [...new Set(featureKeys)],
      icon,
    });
  }

  async function saveFolder(
    folder: DepartmentFolder,
    next: { name: string; features: string[]; icon: string },
  ) {
    const clean = next.name.trim();
    if (!clean) return;
    const payload: Data = {
      name: clean,
      features: [...new Set(next.features)],
      icon: next.icon,
    };
    if (folder.record) {
      await saveEdit("department", folder.id, folder.record.data, payload);
    } else {
      // Materialize built-in default folder under its deterministic UUID so edits sync everywhere.
      await put("department", payload, { id: folder.id });
    }
  }

  async function deleteFolder(folder: DepartmentFolder) {
    if (folder.builtinKey) {
      const nextHidden = [...new Set([...hiddenDepartments, folder.builtinKey])];
      if (folder.record) {
        const nextConfig: Data = {
          ...config?.data,
          hiddenDepartments: nextHidden,
        };
        await enqueueTogether([
          {
            type: "workspaceConfig",
            id: config?.id ?? WORKSPACE_CONFIG_ID,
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
    if (hiddenDepartments.length > 0) {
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
    if (hiddenDepartments.includes(spec.key)) {
      await saveHiddenDepartments(
        hiddenDepartments.filter((k) => k !== spec.key),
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
