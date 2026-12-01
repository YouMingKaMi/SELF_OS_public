import { timeSummary } from "../../../../modules/practice/index.ts";
import React, { useEffect, useMemo, useRef, useState } from "react";
import "./workspace.css";
import { Icon } from "../ui/Icon.tsx";
import {
  features,
  feature,
  type FeatureKey,
  type Navigate,
} from "../navigation.ts";
import {
  importWorkspaceBackup,
  isLocalMode,
  parseWorkspaceImport,
  purgeTrash,
  useEntities,
  useEverything,
  useDatedEntities,
  usePending,
  useSyncStatus,
  put,
  settle,
  type AnyEntity as Entity,
  type PurgeTrashResponse,
} from "../data/entities.ts";
import {
  readWorkspaceOverview,
  subscribeWorkspaceOverview,
  writeWorkspaceExport,
  type WorkspaceOverview,
} from "../data/export.ts";
import { downloadFile } from "../ui/download.ts";
import {
  isAndroidApp,
  openAndroidEndpointSettings,
} from "../ui/android-bridge.ts";
import {
  Heading,
  Panel,
  Empty,
  Stats,
  Month,
  monthNow,
  today,
  str,
  num,
  perform,
  usePreference,
} from "../ui/shared.tsx";
import { useTaskSummary } from "./Home.tsx";
import { money, net } from "./finance-model.ts";
import { sessionSeconds, duration } from "./PracticeTimer.tsx";
import {
  FOLDER_FEATURE_KEYS,
  FOLDER_ICON_OPTIONS,
  resolveFolderIconKey,
  useDepartmentFolders,
  useWorkspaceConfig,
  type ResolvedFolder,
} from "./workspace-config.ts";

function FolderModal({
  folder,
  onClose,
  onSave,
  onDelete,
}: {
  folder: ResolvedFolder | "new";
  onClose: () => void;
  onSave: (next: { name: string; features: string[]; icon: string }) => Promise<void>;
  onDelete?: () => Promise<void>;
}) {
  const ws = useWorkspaceConfig();
  const [name, setName] = useState(folder === "new" ? "" : folder.name);
  const [icon, setIcon] = useState<string>(
    folder === "new" ? "dept-folder" : (resolveFolderIconKey(folder.icon) ?? "letter"),
  );
  const [selected, setSelected] = useState<string[]>(
    folder === "new" ? [] : [...folder.features],
  );
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const availableKeys = useMemo(
    () => FOLDER_FEATURE_KEYS.filter((key) => ws.isEnabled(key)),
    [ws.isBeta],
  );

  function toggleKey(key: string) {
    setSelected((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const clean = name.trim();
    if (!clean || saving) return;
    setSaving(true);
    try {
      await onSave({ name: clean, features: selected, icon });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal folder-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <header>
          <h2>{folder === "new" ? "新建文件夹" : "编辑文件夹"}</h2>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </header>
        <form className="folder-form" onSubmit={(e) => void submit(e)}>
          <label className="folder-field">
            <span>文件夹名称</span>
            <input
              autoFocus
              required
              maxLength={40}
              placeholder="例如：读书思考、效率工具、生活档案…"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <div className="folder-field">
            <span>文件夹图标</span>
            <div className="folder-icon-grid" role="radiogroup" aria-label="选择文件夹图标">
              <button
                type="button"
                className={"folder-icon-tile" + (icon === "letter" ? " active" : "")}
                title="仅显示名称首字"
                onClick={() => setIcon("letter")}
              >
                <b className="folder-icon-letter">{name.trim().slice(0, 1) || "字"}</b>
              </button>
              {FOLDER_ICON_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={"folder-icon-tile" + (icon === opt.key ? " active" : "")}
                  title={opt.label}
                  aria-label={opt.label}
                  onClick={() => setIcon(opt.key)}
                >
                  <Icon name={opt.key} size={18} />
                </button>
              ))}
            </div>
          </div>
          <div className="folder-field">
            <div className="folder-field-head">
              <span>包含的功能（已选 {selected.length} 项）</span>
              {selected.length > 0 && (
                <button
                  type="button"
                  className="muted"
                  onClick={() => setSelected([])}
                >
                  清空勾选
                </button>
              )}
            </div>
            <div className="folder-picker-grid">
              {availableKeys.map((key) => {
                const active = selected.includes(key);
                return (
                  <button
                    key={key}
                    type="button"
                    className={"folder-picker-item" + (active ? " active" : "")}
                    onClick={() => toggleKey(key)}
                  >
                    <Icon name={key} size={14} />
                    <span>{feature(key).name}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="folder-modal-foot">
            <div>
              {folder !== "new" && onDelete && (
                confirmDelete ? (
                  <div className="form-actions">
                    <button
                      type="button"
                      className="danger"
                      onClick={async () => {
                        await onDelete();
                        onClose();
                      }}
                    >
                      确认删除（不删应用数据）
                    </button>
                    <button
                      type="button"
                      className="muted"
                      onClick={() => setConfirmDelete(false)}
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="danger"
                    onClick={() => setConfirmDelete(true)}
                  >
                    删除文件夹
                  </button>
                )
              )}
            </div>
            <div className="form-actions">
              <button type="button" className="muted" onClick={onClose}>
                取消
              </button>
              <button
                type="submit"
                className="primary"
                disabled={!name.trim() || saving}
              >
                {saving ? "保存中…" : "保存"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

export function Departments({ navigate }: { navigate: Navigate }) {
  const { entities } = useEntities("domain", "activity", "document");
  const {
    folders,
    missingBuiltins,
    createFolder,
    saveFolder,
    deleteFolder,
    restoreDefaultFolders,
  } = useDepartmentFolders();
  const [tab, setTab] = useState("all");
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [common, setCommon] = usePreference<string[]>("common-departments", [
    "d0000000-0000-4000-8000-000000000001",
    "d0000000-0000-4000-8000-000000000002",
    "d0000000-0000-4000-8000-000000000003",
    "d0000000-0000-4000-8000-000000000004",
  ]);
  const [editor, setEditor] = useState<ResolvedFolder | "new" | null>(null);
  const [managing, setManaging] = useState(false);
  const ws = useWorkspaceConfig();
  const current = folders.find((f) => f.id === selected);

  function isPinned(folder: ResolvedFolder) {
    return (
      common.includes(folder.id) ||
      (folder.builtinKey ? common.includes(folder.builtinKey) : false)
    );
  }

  function togglePin(folder: ResolvedFolder) {
    const keys = [folder.id, ...(folder.builtinKey ? [folder.builtinKey] : [])];
    if (isPinned(folder)) {
      setCommon(common.filter((id) => !keys.includes(id)));
    } else {
      setCommon([...common.filter((id) => !keys.includes(id)), folder.id]);
    }
  }

  async function confirmAndDelete(folder: ResolvedFolder) {
    if (
      !window.confirm(
        `确定删除文件夹「${folder.name}」吗？\n删除文件夹不会删除里面各功能中的任何真实数据。`,
      )
    ) {
      return;
    }
    await perform(deleteFolder(folder));
    if (selected === folder.id) setSelected("");
  }

  const pinnedCount = folders.filter(isPinned).length;

  return (
    <>
      <Heading
        eyebrow="YOUR WORKSPACES"
        title={current ? current.name : ws.labelOf("departments")}
      >
        {current ? (
          <>
            <button
              type="button"
              className="dept-toolbar-icon"
              title="编辑或删除文件夹"
              aria-label="编辑或删除文件夹"
              onClick={() => setEditor(current)}
            >
              <Icon name="edit" size={14} />
            </button>
            <button onClick={() => setSelected("")}>返回</button>
          </>
        ) : (
          <>
            {managing && missingBuiltins.length > 0 && (
              <button
                className="muted"
                onClick={() => perform(restoreDefaultFolders())}
              >
                恢复默认
              </button>
            )}
            <button
              type="button"
              className={managing ? "primary" : "dept-toolbar-icon"}
              title={managing ? "完成管理" : "管理文件夹（改名 / 换图标 / 删除）"}
              aria-label={managing ? "完成管理" : "管理文件夹"}
              onClick={() => setManaging((v) => !v)}
            >
              {managing ? "完成" : <Icon name="edit" size={14} />}
            </button>
            <button className="primary" onClick={() => setEditor("new")}>
              ＋ 新建文件夹
            </button>
          </>
        )}
      </Heading>
      {current ? (
        <>
          <div className="department-grid">
            {current.visibleKeys.map((key) => (
              <button
                className="department-card"
                key={key}
                onClick={() => navigate(key)}
              >
                <span>
                  <Icon name={key} size={26} />
                </span>
                <h2>{ws.labelOf(key)}</h2>
                <small>进入功能 ↗</small>
              </button>
            ))}
            {!current.visibleKeys.length && (
              <Panel>
                <Empty text="这个文件夹里还没有放功能，点右上角「编辑文件夹」勾选添加。" />
              </Panel>
            )}
          </div>
          {current.builtinKey === "中科院" && (
            <Panel title="领域与资料">
              <div className="department-grid">
                {entities
                  .filter((e) => e.type === "domain")
                  .map((domain) => (
                    <section className="domain-card" key={domain.id}>
                      <h3>{str(domain, "name")}</h3>
                      <small>
                        {
                          entities.filter(
                            (e) =>
                              e.type === "document" &&
                              e.data.domainId === domain.id,
                          ).length
                        }{" "}
                        篇资料 ·{" "}
                        {
                          entities.filter(
                            (e) =>
                              e.type === "activity" &&
                              e.data.domainId === domain.id,
                          ).length
                        }{" "}
                        个子领域
                      </small>
                      <div className="form-actions">
                        <button
                          onClick={() => {
                            localStorage.setItem(
                              "pc-next-practice-domain",
                              JSON.stringify(domain.id),
                            );
                            navigate("practice");
                          }}
                        >
                          领域推进 ↗
                        </button>
                        <button onClick={() => navigate("notes")}>
                          资料笔记 ↗
                        </button>
                      </div>
                    </section>
                  ))}
              </div>
            </Panel>
          )}
        </>
      ) : (
        <>
          <div className="section-toolbar">
            <div className="segmented">
              <button
                className={tab === "all" ? "active" : ""}
                onClick={() => setTab("all")}
              >
                全部文件夹 {folders.length}
              </button>
              <button
                className={tab === "common" ? "active" : ""}
                onClick={() => setTab("common")}
              >
                常用 {pinnedCount}
              </button>
            </div>
            <input
              aria-label="搜索文件夹"
              placeholder="搜索文件夹或里面的功能…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="department-grid dept-grid">
            {folders
              .filter((f) => {
                if (tab === "common" && !isPinned(f)) return false;
                const q = search.trim().toLowerCase();
                if (!q) return true;
                return (
                  f.name.toLowerCase().includes(q) ||
                  f.visibleKeys.some((k) =>
                    ws.labelOf(k).toLowerCase().includes(q),
                  )
                );
              })
              .map((d) => (
                <section className="dept-card" key={d.id}>
                  <header>
                    <button
                      className="dept-head"
                      onClick={() => setSelected(d.id)}
                    >
                      <span className="dept-mark">
                        {resolveFolderIconKey(d.icon) ? (
                          <Icon name={resolveFolderIconKey(d.icon)!} size={20} />
                        ) : (
                          <b>{d.name.slice(0, 1)}</b>
                        )}
                      </span>
                      <span className="dept-title">
                        <strong>{d.name}</strong>
                        <small>{d.visibleKeys.length} 个功能</small>
                      </span>
                    </button>
                    <span className="dept-actions">
                      {managing ? (
                        <>
                          <button
                            className="dept-pin"
                            title="编辑文件夹"
                            aria-label="编辑文件夹"
                            onClick={() => setEditor(d)}
                          >
                            <Icon name="edit" size={13} />
                          </button>
                          <button
                            className="dept-pin"
                            title="删除文件夹"
                            aria-label="删除文件夹"
                            onClick={() => void confirmAndDelete(d)}
                          >
                            ×
                          </button>
                        </>
                      ) : (
                        <button
                          className={"dept-pin" + (isPinned(d) ? " on" : "")}
                          title={isPinned(d) ? "移出常用" : "加入常用"}
                          aria-label={isPinned(d) ? "移出常用" : "加入常用"}
                          onClick={() => togglePin(d)}
                        >
                          {isPinned(d) ? "★" : "☆"}
                        </button>
                      )}
                    </span>
                  </header>
                  <div className="dept-features">
                    {d.visibleKeys.map((key) => (
                      <button key={key} onClick={() => navigate(key)}>
                        <Icon name={key} size={13} />
                        {ws.labelOf(key)}
                      </button>
                    ))}
                    {!d.visibleKeys.length && (
                      <button
                        type="button"
                        className="muted"
                        onClick={() => setEditor(d)}
                      >
                        ＋ 添加功能
                      </button>
                    )}
                  </div>
                </section>
              ))}
          </div>
          {!folders.length && (
            <Panel>
              <Empty text="还没有文件夹，点右上角「＋ 新建文件夹」把常用小功能归类装进去。" />
            </Panel>
          )}
        </>
      )}
      {editor && (
        <FolderModal
          folder={editor}
          onClose={() => setEditor(null)}
          onSave={async (next) => {
            if (editor === "new") {
              await perform(createFolder(next.name, next.features, next.icon));
            } else {
              await perform(saveFolder(editor, next));
            }
          }}
          onDelete={
            editor === "new"
              ? undefined
              : async () => {
                  await perform(deleteFolder(editor));
                  if (selected === editor.id) setSelected("");
                }
          }
        />
      )}
    </>
  );
}
const typeFeature: Partial<Record<Entity["type"], FeatureKey>> = {
  focus: "focus",
  document: "notes",
  journal: "chronicle",
  idea: "ideas",
  readingItem: "reading",
  domain: "practice",
  activity: "practice",
  problem: "practice",
  solution: "practice",
  progress: "practice",
  session: "practice",
  habit: "habits",
  habitLog: "habits",
  expense: "expenses",
  wallet: "treasury",
  metric: "metrics",
  metricLog: "metrics",
  importantDay: "days",
  calendarEvent: "schedule",
  checklist: "checklists",
  achievement: "achievements",
  memoir: "memoir",
  excerpt: "excerpts",
  storageBox: "storage",
  storageItem: "storage",
};
const kindName: Record<string, string> = {
  focus: "当下焦点",
  document: "文章",
  journal: "记录",
  memoir: "回忆录",
  excerpt: "书摘金句",
  storageBox: "储物箱",
  storageItem: "储物物品",
  idea: "想法",
  readingItem: "收藏",
  expense: "消费",
  problem: "问题",
  solution: "方案",
  progress: "进展",
  domain: "领域",
  activity: "子领域",
  session: "计时",
  habit: "习惯",
  metric: "指标",
  wallet: "账户",
  importantDay: "重要日子",
  calendarEvent: "日程",
  checklist: "清单",
  achievement: "成就",
};
export function Discover({ navigate }: { navigate: Navigate }) {
  const tasks = useTaskSummary();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const [month, setMonth] = useState(monthNow());
  const needle = query.trim().toLowerCase();
  const searchable = useEverything(Boolean(needle));
  const entities = useDatedEntities(month + "-01", month + "-31", "expense", "journal", "progress", "document");
  const { entities: sessions } = useEntities("session");
  const matches = useMemo(() => {
    if (!needle) return [];
    const hits: Entity[] = [];
    for (const entity of searchable) {
      if (!entity.deleted && (kind === "all" || entity.type === kind) &&
          Object.values(entity.data).some((value) => String(value).toLowerCase().includes(needle))) {
        hits.push(entity);
        if (hits.length === 100) break;
      }
    }
    return hits;
  }, [searchable, needle, kind]);
  const daily = useMemo(() => timeSummary(sessions, Date.now()).daily, [sessions, month]);
  const taskMatches = needle ? tasks.filter((t) => t.title.toLowerCase().includes(needle)) : [];
  const expense = entities
    .filter((e) => e.type === "expense" && str(e, "day").startsWith(month))
    .reduce((n, e) => n + net(e), 0n);
  return (
    <>
      <Heading
        eyebrow="FIND & REFLECT"
        title="发现"
        description="从自己的记录里寻找答案。"
      />
      <div className="columns discover">
        <Panel title="搜索" className="search-panel">
          <div className="global-search">
            <Icon name="discover" size={22} />
            <input
              aria-label="全局搜索"
              placeholder="搜索你的文章、记录、问题、消费…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="all">全部内容</option>
              {[
                ["document", "文章"],
                ["journal", "每日记录"],
                ["memoir", "回忆录"],
                ["excerpt", "书摘金句"],
                ["storageItem", "储物物品"],
                ["expense", "消费"],
                ["problem", "问题"],
                ["idea", "想法"],
                ["readingItem", "收藏"],
                ["calendarEvent", "日程"],
                ["focus", "当下焦点"],
                ["achievement", "成就"],
              ].map(([key, label]) => (
                <option value={key} key={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          {needle ? (
            <>
              <div className="search-results">
                {taskMatches.map((t) => (
                    <button key={t.id} onClick={() => navigate("tasks")}>
                      <small>任务</small>
                      <strong>{t.title}</strong>
                    </button>
                  ))}
                {matches.map((e) => (
                  <button
                    key={e.id}
                    onClick={() => {
                      let key = typeFeature[e.type] ?? "home";
                      if (e.type === "document") {
                        const docKind = str(e, "kind");
                        key =
                          docKind === "thought"
                            ? "thoughts"
                            : docKind === "monthly"
                              ? "monthly"
                              : "notes";
                        localStorage.setItem(
                          "pc-next-selected-doc-" + docKind,
                          JSON.stringify(e.id),
                        );
                      }
                      if (e.type === "journal")
                        key = e.data.kind === "raw" ? "raw" : "chronicle";
                      navigate(key);
                    }}
                  >
                    <small>
                      {kindName[e.type] ?? e.type} ·{" "}
                      {str(e, "day", e.updatedAt.slice(0, 10))}
                    </small>
                    <strong>
                      {str(
                        e,
                        "title",
                        str(e, "name", str(e, "text", str(e, "body")).slice(0, 80)),
                      )}
                    </strong>
                    <p>{str(e, "body", str(e, "source", str(e, "thought"))).slice(0, 160)}</p>
                  </button>
                ))}
              </div>
              {!matches.length && !taskMatches.length && (
                  <Empty text="没有找到相关记录" />
                )}
            </>
          ) : (
            <Empty text="输入关键词，在所有本机记录里查找" />
          )}
        </Panel>
        <Panel
          title="个人回顾"
          aside={<Month value={month} onChange={setMonth} />}
        >
          <Stats
            items={[
              [
                "推进时间",
                duration(
                  Object.entries(
                    daily,
                  )
                    .filter(([day]) => day.startsWith(month))
                    .reduce((sum, [, seconds]) => sum + seconds, 0),
                ),
              ],
              [
                "记录件数",
                String(
                  entities.filter(
                    (e) =>
                      e.type === "journal" && str(e, "day").startsWith(month),
                  ).length,
                ),
              ],
              [
                "文章",
                String(
                  entities.filter(
                    (e) =>
                      e.type === "document" && str(e, "day").startsWith(month),
                  ).length,
                ),
              ],
              ["实际净消费", money(expense)],
            ]}
          />
          <div className="dense-list">
            {entities
              .filter(
                (e) =>
                  ["journal", "progress", "document"].includes(e.type) &&
                  str(e, "day").startsWith(month),
              )
              .slice(-20)
              .reverse()
              .map((e) => (
                <div key={e.id}>
                  <button
                    className="row-main"
                    onClick={() => navigate(typeFeature[e.type] ?? "home")}
                  >
                    <strong>
                      {str(e, "title", str(e, "body").slice(0, 100))}
                    </strong>
                    <small>{str(e, "day")}</small>
                  </button>
                </div>
              ))}
          </div>
        </Panel>
      </div>
    </>
  );
}
function formatPurgeSummary(res: PurgeTrashResponse): string {
  if (res.purged > 0 && res.skipped.length === 0) {
    return `已彻底删除 ${res.purged} 条记录。`;
  }
  if (res.purged > 0 && res.skipped.length > 0) {
    return `已彻底删除 ${res.purged} 条，另有 ${res.skipped.length} 条因仍被有效记录引用或存在待同步编辑而保留。`;
  }
  if (res.skipped.length > 0) {
    const reasons = new Set(res.skipped.map((s) => s.reason));
    if (reasons.has("REFERENCED_BY_LIVE_RECORD")) {
      return "无法彻底删除：该记录仍被其他有效记录引用，请先解除或删除关联记录。";
    }
    if (reasons.has("PENDING_EDITS")) {
      return "无法彻底删除：该记录还有待发送的本机编辑，请等待同步后再试。";
    }
    return `未能删除（跳过 ${res.skipped.length} 条）。`;
  }
  return "回收站已空。";
}

export function Settings({
  theme,
  setTheme,
}: {
  theme: string;
  setTheme: (value: string) => void;
}) {
  const ws = useWorkspaceConfig();
  const { unhideBuiltinIfNeeded } = useDepartmentFolders();
  const [overview, setOverview] = useState<WorkspaceOverview>({ live: 0, deleted: 0, trash: [] });
  const pending = usePending();
  const conflicts = pending.filter(
    (p) => p.state === "conflict" || p.state === "error",
  );
  const { message } = useSyncStatus(true);
  const [trash, setTrash] = useState(false);
  const [purgingId, setPurgingId] = useState<string | null>(null);
  const [trashMsg, setTrashMsg] = useState("");
  const [exporting, setExporting] = useState(false);
  const [backupImporting, setBackupImporting] = useState(false);
  const [backupMsg, setBackupMsg] = useState("");
  const backupInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let active = true;
    let requested = false;
    let loading = false;
    function refresh() {
      requested = true;
      if (!loading) perform(read());
    }
    async function read() {
      loading = true;
      try {
        while (active && requested) {
          requested = false;
          const result = await readWorkspaceOverview(trash);
          if (active) setOverview(result);
        }
      } finally {
        loading = false;
      }
    }
    const unsubscribe = subscribeWorkspaceOverview(refresh);
    refresh();
    return () => { active = false; unsubscribe(); };
  }, [trash]);
  async function download() {
    setExporting(true);
    try {
      await downloadFile("SELF-OS-" + today() + ".json", "application/json", writeWorkspaceExport);
    } finally {
      setExporting(false);
    }
  }
  async function handleRestore(e: Entity) {
    setTrashMsg("");
    await perform(put(e.type, e.data, e));
    if (e.type === "department") {
      await perform(unhideBuiltinIfNeeded(e.id));
    }
  }
  async function handlePurgeOne(e: Entity) {
    const label = str(
      e,
      "title",
      str(e, "name", str(e, "text", str(e, "body")).slice(0, 40)),
    );
    if (!window.confirm(`确定彻底删除「${label || kindName[e.type] || e.type}」吗？\n彻底删除后无法恢复，并将同步从所有设备移除。`)) {
      return;
    }
    setPurgingId(e.id);
    setTrashMsg("");
    try {
      const res = await purgeTrash([{ entityType: e.type, entityId: e.id }]);
      setTrashMsg(formatPurgeSummary(res));
      setOverview(await readWorkspaceOverview(trash));
    } catch (err) {
      setTrashMsg(err instanceof Error ? err.message : "彻底删除失败，请检查网络同步后重试。");
    } finally {
      setPurgingId(null);
    }
  }
  async function handleEmptyTrash() {
    if (overview.deleted === 0) return;
    if (!window.confirm(`确定清空回收站中的全部 ${overview.deleted} 条记录吗？\n彻底删除后无法恢复，并将同步从所有设备移除。`)) {
      return;
    }
    setPurgingId("__all__");
    setTrashMsg("");
    try {
      const res = await purgeTrash();
      setTrashMsg(formatPurgeSummary(res));
      setOverview(await readWorkspaceOverview(trash));
    } catch (err) {
      setTrashMsg(err instanceof Error ? err.message : "清空回收站失败，请检查网络同步后重试。");
    } finally {
      setPurgingId(null);
    }
  }
  return (
    <>
      <Heading eyebrow="PREFERENCES" title="设置" />
      <Panel
        title="版本模式（正式版 / 测试版）"
        aside={
          <div className="segmented">
            <button
              type="button"
              className={!ws.isBeta ? "active" : ""}
              onClick={() => ws.setChannel("stable")}
            >
              正式版
            </button>
            <button
              type="button"
              className={ws.isBeta ? "active" : ""}
              onClick={() => ws.setChannel("beta")}
            >
              测试版
            </button>
          </div>
        }
      >
        <p className="muted-note">
          {ws.isBeta
            ? "当前为测试版模式：已开放「当下焦点」「日程与时间线」「书摘金句」等实验功能。随时可切回正式版，已有数据完整保留。"
            : "当前为正式版模式：仅显示已稳定打磨的核心模块。切换至「测试版」可随时体验「当下焦点」「日程与时间线」「书摘金句」等实验功能。"}
        </p>
      </Panel>
      <div className="columns even settings">
        <Panel title="外观与设备">
          <label className="settings-line">
            外观
            <select value={theme} onChange={(e) => setTheme(e.target.value)}>
              <option value="system">跟随系统</option>
              <option value="dark">深色</option>
              <option value="light">浅色</option>
            </select>
          </label>
          <div className="settings-line">
            <span>同步</span>
            <strong>{message}</strong>
          </div>
          <div className="settings-line">
            <span>本机待发送</span>
            <strong>{pending.length} 条</strong>
          </div>
          {isAndroidApp() && (
            <div className="settings-line">
              <span>Android 服务器</span>
              <button
                type="button"
                onClick={() => openAndroidEndpointSettings()}
              >
                连接设置…
              </button>
            </div>
          )}
          <p className="muted-note">
            所有记录与部门文件夹跨端自动同步；首页排版、分屏与外观主题保存在当前设备。
          </p>
          <div className="form-actions">
            <button disabled={exporting} onClick={() => perform(download())}>
              {exporting ? "正在导出…" : "导出已下载资料"}
            </button>
            <button
              type="button"
              disabled={backupImporting}
              onClick={() => backupInput.current?.click()}
            >
              {backupImporting ? "正在导入…" : "导入备份 (JSON)"}
            </button>
          </div>
          <input
            ref={backupInput}
            type="file"
            accept=".json,application/json"
            style={{ display: "none" }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              setBackupImporting(true);
              setBackupMsg("");
              void file
                .text()
                .then((text) => {
                  const parsed = parseWorkspaceImport(text);
                  const confirmed = window.confirm(
                    `将合并导入 ${parsed.liveCount} 条有效记录（导出时间：${parsed.exportedAt.slice(0, 16).replace("T", " ")}）。确认继续？`,
                  );
                  if (!confirmed) return null;
                  return importWorkspaceBackup(parsed, "merge");
                })
                .then((res) => {
                  if (!res) return;
                  setBackupMsg(
                    isLocalMode()
                      ? `已导入 ${res.imported} 条、更新 ${res.updated} 条`
                      : `已加入同步队列：新增 ${res.imported} 条、更新 ${res.updated} 条`,
                  );
                })
                .catch((err) => {
                  setBackupMsg(
                    err instanceof Error ? err.message : "导入失败，请检查文件格式",
                  );
                })
                .finally(() => setBackupImporting(false));
            }}
          />
          {backupMsg && <p className="muted-note">{backupMsg}</p>}
        </Panel>
        <Panel
          title="资料与回收站"
          aside={
            <div className="form-actions">
              {overview.deleted > 0 && (
                <button
                  type="button"
                  className="danger"
                  disabled={purgingId !== null}
                  onClick={() => void handleEmptyTrash()}
                >
                  {purgingId === "__all__" ? "清空中…" : "清空回收站"}
                </button>
              )}
              <button onClick={() => setTrash(!trash)}>
                {trash ? "收起" : "查看回收站"}
              </button>
            </div>
          }
        >
          <Stats
            items={[
              ["已下载记录", String(overview.live)],
              ["已删除", String(overview.deleted)],
            ]}
          />
          {trashMsg && <p className="muted-note">{trashMsg}</p>}
          {trash && (
            <div className="dense-list">
              {overview.trash.length === 0 ? (
                <Empty text="回收站是空的。" />
              ) : (
                overview.trash.map((e) => (
                  <div key={e.id} className="trash-row">
                    <span className="trash-row-text">
                      <small className="trash-row-kind">
                        {kindName[e.type] ?? e.type}
                      </small>
                      {str(
                        e,
                        "title",
                        str(e, "name", str(e, "text", str(e, "body")).slice(0, 50)),
                      ) || e.id.slice(0, 8)}
                    </span>
                    <div className="trash-row-actions">
                      <button
                        type="button"
                        disabled={purgingId !== null}
                        onClick={() => void handleRestore(e)}
                      >
                        恢复
                      </button>
                      <button
                        type="button"
                        className="danger"
                        disabled={purgingId !== null}
                        onClick={() => void handlePurgeOne(e)}
                      >
                        {purgingId === e.id ? "删除中…" : "彻底删除"}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </Panel>
      </div>
      {conflicts.length > 0 && (
        <Panel title="需要处理的同步记录">
          <div className="conflict-list">
            {conflicts.map((p) => {
              const batchMembers = p.batchId
                ? pending.filter((op) => op.batchId === p.batchId)
                : [];
              const isTransferBatch =
                Boolean(p.batchId) &&
                batchMembers.some((op) => op.entityType === "idea") &&
                batchMembers.some((op) => op.entityType === "journal");
              return (
                <div key={p.operationId}>
                  <h3>
                    {String(
                      p.data?.title ??
                        p.data?.name ??
                        p.data?.body ??
                        p.entityType,
                    ).slice(0, 100)}
                  </h3>
                  <p>
                    {isTransferBatch
                      ? "另一端已修改原文，此次「想法 ↔ 原料」迁移未生效。请先采用服务器版本，再打开最新原文重新选段。"
                      : p.recoveryDraft
                        ? p.error
                        : p.state === "error"
                          ? "无法提交：" + p.error
                          : "另一端已经修改这条记录，本机版本仍被保留。"}
                  </p>
                  {p.recoveryDraft && (
                    <blockquote>
                      {p.recoveryDraft.deleted ? "删除记录" :
                        String(p.recoveryDraft.data.body ?? p.recoveryDraft.data.title ??
                          p.recoveryDraft.data.name ?? p.recoveryDraft.type)}
                    </blockquote>
                  )}
                  {p.server && (
                    <blockquote>
                      {String(
                        p.server.data.body ??
                          p.server.data.title ??
                          p.server.data.name ??
                          "",
                      )}
                    </blockquote>
                  )}
                  {!isTransferBatch && (
                    <button onClick={() => perform(settle(p.entityId, true))}>
                      重新提交本机版本
                    </button>
                  )}
                  <button onClick={() => perform(settle(p.entityId, false))}>
                    {isTransferBatch
                      ? "采用服务器版本（之后重新选段）"
                      : "采用服务器版本 / 放弃本机修改"}
                  </button>
                </div>
              );
            })}
          </div>
        </Panel>
      )}
    </>
  );
}
