import { isSprintClose, reviewAgain } from "../data/sprint-validation.ts";
import { sprintErrorMessage } from "./sprint-errors.ts";
import { timeSummary } from "../../../../modules/practice/index.ts";
import React, { useEffect, useMemo, useRef, useState } from "react";
import "./workspace.css";
import { restoreRecord, missingParents, purgeTargets, lastSyncLabel } from "../data/entities.ts";
import { BackupReview, importSummary } from "./BackupReview.tsx";
import { AcademyDirectory, AcademyWorkspace } from "./Academy.tsx";
import { translateTreasuryError } from "../data/treasury-connections.ts";
import { Icon } from "../ui/Icon.tsx";
import {
  feature,
  type FeatureKey,
  type Navigate,
} from "../navigation.ts";
import {
  importWorkspaceBackup,
  reviewImport, type ImportReview,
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
  useCurrentPeriod,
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
} from "../ui/shared.tsx";
import { rememberResult } from "./discovery-target.ts";
import { money, net } from "./finance-model.ts";
import { pendingSummary } from "./pending-summary.ts";
import { sessionSeconds, duration } from "./PracticeTimer.tsx";
import {
  FOLDER_FEATURE_KEYS,
  FOLDER_ICON_OPTIONS,
  resolveFolderIconKey,
  useDepartmentFolders,
  usePinnedDepartmentFolders,
  useReleaseChannel,
  type ResolvedFolder,
} from "./workspace-config.ts";

const AcademyNotes = React.lazy(() =>
  import("./Writing.tsx").then((m) => ({ default: m.Documents })),
);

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
  const { isEnabled } = useReleaseChannel();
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
    () => FOLDER_FEATURE_KEYS.filter(isEnabled),
    [isEnabled],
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

export function Academy({ navigate, domainId, setDomainId, openPractice }: {
  navigate: Navigate; domainId: string; setDomainId: (id: string) => void; openPractice: (id: string) => void;
}) {
  const { folders } = useDepartmentFolders();
  const folder = folders.find(f => f.builtinKey === "中科院");
  if (domainId) return (
    <AcademyWorkspace key={domainId} domainId={domainId}
      onBack={() => setDomainId("")} onPractice={() => openPractice(domainId)}>
      {id => <AcademyNotes kind="note" domainId={domainId} initialNote={id} />}
    </AcademyWorkspace>
  );
  return <>
    <Heading
      eyebrow="ACADEMY"
      title={folder?.name || "中科院"}
      description="按领域独立演进的个人科技树，汇集资料、节奏与专题模块。"
    >
      {folder?.visibleKeys.filter(key => key !== "notes").map(key =>
        <button key={key} className="ghost" onClick={() => navigate(key)}>{feature(key).name}</button>)}
      <button className="ghost" onClick={() => navigate("notes")}><Icon name="notes" size={14} />全部笔记</button>
    </Heading>
    <AcademyDirectory onOpen={setDomainId} />
  </>;
}

export function Departments({ navigate, openAcademy }: { navigate: Navigate; openAcademy: (id?: string) => void }) {
  const { entities } = useEntities("domain");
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
  const { isPinned, togglePin } = usePinnedDepartmentFolders();
  const [editor, setEditor] = useState<ResolvedFolder | "new" | null>(null);
  const [managing, setManaging] = useState(false);
  const current = folders.find((f) => f.id === selected);
  useEffect(() => {
    if (current?.builtinKey === "中科院") {
      setSelected("");
      openAcademy();
    }
  }, [current, openAcademy]);

  function confirmAndDelete(folder: ResolvedFolder) {
    if (
      !window.confirm(
        `确定删除文件夹「${folder.name}」吗？\n删除文件夹不会删除里面各功能中的任何真实数据。`,
      )
    ) {
      return;
    }
    perform(deleteFolder(folder));
  }

  const pinnedCount = folders.filter(isPinned).length;
  const centers = entities.filter(row => row.type === "domain").sort((a, b) => Number(a.data.order ?? 0) - Number(b.data.order ?? 0));

  return (
    <>
      <Heading
        eyebrow="YOUR WORKSPACES"
        title={current ? current.name : feature("departments").name}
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
                <h2>{feature(key).name}</h2>
                <small>进入功能 ↗</small>
              </button>
            ))}
            {!current.visibleKeys.length && (
              <Panel>
                <Empty text="这个文件夹里还没有放功能，点右上角「编辑文件夹」勾选添加。" />
              </Panel>
            )}
          </div>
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
                    feature(k).name.toLowerCase().includes(q),
                  )
                );
              })
              .map((d) => (
                <section className="dept-card" key={d.id}>
                  <header>
                    <button
                      className="dept-head"
                      onClick={() => d.builtinKey === "中科院" ? openAcademy() : setSelected(d.id)}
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
                        <small>{d.builtinKey === "中科院" ? centers.length + " 个研究中心" : d.visibleKeys.length + " 个功能"}</small>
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
                            onClick={() => confirmAndDelete(d)}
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
                    {d.builtinKey === "中科院" ? <>
                      {centers.slice(0, 4).map(center => <button key={center.id} onClick={() => openAcademy(center.id)}>{str(center, "name")}</button>)}
                      <button onClick={() => openAcademy()}>全部中心 ↗</button>
                    </> : d.visibleKeys.map((key) => (
                      <button key={key} onClick={() => navigate(key)}>
                        <Icon name={key} size={13} />
                        {feature(key).name}
                      </button>
                    ))}
                    {d.builtinKey !== "中科院" && !d.visibleKeys.length && (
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
  task: "tasks",
  asset: "treasury",
  walletEntry: "treasury",
  checklistRun: "checklists",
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
  task: "任务",
  asset: "标的",
  walletEntry: "流水",
  checklistRun: "清单记录",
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
  function openResult(row: Entity) {
    let key = typeFeature[row.type];
    if (!key) return;
    if (row.type === "document") {
      const kind = str(row, "kind");
      key = kind === "thought" ? "thoughts" : kind === "monthly" ? "monthly" : "notes";
      localStorage.setItem("pc-next-selected-doc-" + kind, JSON.stringify(row.id));
    }
    if (row.type === "journal" && row.data.kind === "raw") key = "raw";
    if (["tasks", "expenses", "raw", "chronicle", "ideas", "practice", "treasury", "metrics", "checklists", "habits"].includes(key))
      rememberResult(key, row);
    navigate(key);
  }
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const [month, setMonth] = useCurrentPeriod(monthNow());
  const needle = query.trim().toLowerCase();
  const searchable = useEverything(Boolean(needle));
  const entities = useDatedEntities(month + "-01", month + "-31", "expense", "journal", "progress", "document");
  const { entities: sessions } = useEntities("session");
  const matches = useMemo(() => {
    if (!needle) return [];
    const hits: Entity[] = [];
    for (const entity of searchable) {
      if (typeFeature[entity.type] && !entity.deleted && (kind === "all" || entity.type === kind) &&
          Object.values(entity.data).some((value) => String(value).toLowerCase().includes(needle))) {
        hits.push(entity);
        if (hits.length === 101) break;
      }
    }
    return hits;
  }, [searchable, needle, kind]);
  const daily = useMemo(() => timeSummary(sessions, Date.now()).daily, [sessions, month]);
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
                ["task", "任务"],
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
                {matches.length > 100 && <p>仅显示前 100 条，请缩小搜索范围。</p>}
                {matches.slice(0, 100).map((e) => (
                  <button key={e.id} onClick={() => openResult(e)}>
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
              {!matches.length && (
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
                    onClick={() => openResult(e)}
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
  const { isBeta, setChannel } = useReleaseChannel();
  const { unhideBuiltinIfNeeded } = useDepartmentFolders();
  const [overview, setOverview] = useState<WorkspaceOverview>({ live: 0, deleted: 0, trash: [] });
  const pending = usePending();
  const { entities: pendingRecords } = useEntities(...new Set(pending.map((p) => p.entityType)));
  const conflicts = pending.filter(
    (p) => p.state === "conflict" || p.state === "error",
  );
  const queued = pending.filter((p) => p.state === "queued" || p.state === "sending");
  const { message } = useSyncStatus(true);
  const [trash, setTrash] = useState(false);
  const [purgingId, setPurgingId] = useState<string | null>(null);
  const [trashMsg, setTrashMsg] = useState("");
  const [exporting, setExporting] = useState(false);
  const [backupImporting, setBackupImporting] = useState(false);
  const [backupMsg, setBackupMsg] = useState("");
  const [review, setReview] = useState<ImportReview | null>(null);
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
    await perform(restoreRecord(e));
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
    if (!window.confirm(`确定彻底删除${purgeTargets(e).length === 2 ? "整笔划转（两条流水）" : ""}「${label || kindName[e.type] || e.type}」吗？\n彻底删除后无法恢复，并将同步从所有设备移除。`)) {
      return;
    }
    setPurgingId(e.id);
    setTrashMsg("");
    try {
      const res = await purgeTrash(purgeTargets(e));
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
              className={!isBeta ? "active" : ""}
              onClick={() => setChannel("stable")}
            >
              正式版
            </button>
            <button
              type="button"
              className={isBeta ? "active" : ""}
              onClick={() => setChannel("beta")}
            >
              测试版
            </button>
          </div>
        }
      >
        <p className="muted-note">
          {isBeta
            ? "当前为测试版模式：已开放「当下焦点」「书摘金句」等实验功能。随时可切回正式版，已有数据完整保留。"
            : "当前为正式版模式：仅显示已稳定打磨的核心模块。切换至「测试版」可随时体验「当下焦点」「书摘金句」等实验功能。"}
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
            <strong>{queued.length} 条</strong>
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
              setReview(null);
              void file.text().then(parseWorkspaceImport).then(reviewImport).then(setReview)
                .catch((err) => {
                  setBackupMsg(
                    err instanceof Error ? err.message : "导入失败，请检查文件格式",
                  );
                })
                .finally(() => setBackupImporting(false));
            }}
          />
          {review && (
            <div>
              <p>备份时间 · {review.backup.exportedAt.slice(0, 16).replace("T", " ")}</p>
              <BackupReview review={review} onChange={setReview} />
              <div className="form-actions">
                <button disabled={backupImporting} onClick={() => setReview(null)}>取消</button>
                <button disabled={backupImporting} onClick={() => {
                  setBackupImporting(true);
                  void importWorkspaceBackup(review.backup, "merge", review, () => setBackupMsg("已入队，正在核对同步结果…")).then(res => {
                    setReview(null);
                    setBackupMsg(importSummary(res));
                  }).catch(err => setBackupMsg(err instanceof Error ? (err.message.includes("SPRINT") ? sprintErrorMessage(err) : err.message) : "导入失败"))
                    .finally(() => setBackupImporting(false));
                }}>确认导入</button>
              </div>
            </div>
          )}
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
          <p className="muted-note">备份仅含本机已下载资料。上次成功同步 {lastSyncLabel()}。统计日期按上海时间。配对码仅供本人设备使用。</p>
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
                      {missingParents(e, overview.trash).map(parent => (
                        <button key={parent.id} disabled={purgingId !== null} onClick={() => void handleRestore(parent)}>
                          先恢复 · {str(parent, "name", str(parent, "title", kindName[parent.type] ?? parent.type))}
                        </button>
                      ))}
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
              const failedClose = isSprintClose(p) || batchMembers.some(isSprintClose);
              const isTransferBatch =
                Boolean(p.batchId) &&
                batchMembers.some((op) => op.entityType === "idea") &&
                batchMembers.some((op) => op.entityType === "journal");
              const summary = pendingSummary(p, pendingRecords.find((row) => row.id === p.entityId)?.data);
              return (
                <div key={p.operationId}>
                  <h3>{summary.title}</h3>
                  <p>{summary.metadata}</p>
                  <p>
                    {failedClose ? reviewAgain : isTransferBatch
                      ? "另一端已修改原文，此次「想法 ↔ 原料」迁移未生效。请先采用服务器版本，再打开最新原文重新选段。"
                      : p.recoveryDraft
                        ? p.error
                        : p.state === "error"
                          ? "无法提交：" + (p.entityType.startsWith("sprint")
                            ? sprintErrorMessage(p.error)
                            : translateTreasuryError(p.error, String(p.error ?? "同步未通过校验")))
                          : "另一端已经修改这条记录，本机版本仍被保留。"}
                  </p>
                  <blockquote className="selectable-text">
                    <strong>本机改动</strong>
                    {summary.local.map((line, index) => <div key={index}>{line}</div>)}
                  </blockquote>
                  {summary.server && (
                    <blockquote className="selectable-text">
                      <strong>服务器当前 · {summary.server.metadata}</strong>
                      {summary.server.lines.map((line, index) => <div key={index}>{line}</div>)}
                    </blockquote>
                  )}
                  {!isTransferBatch && !failedClose && (
                    <button onClick={() => perform(settle(p.entityId, true))}>
                      重新提交本机版本
                    </button>
                  )}
                  <button onClick={() => perform(settle(p.entityId, false))}>
                    {failedClose ? "取消这次结束或换期" : isTransferBatch
                      ? "采用服务器版本（之后重新选段）"
                      : "采用服务器版本 / 放弃本机修改"}
                  </button>
                </div>
              );
            })}
          </div>
        </Panel>
      )}
      {queued.length > 0 && (
        <Panel title="本机待发送">
          <div className="conflict-list queued-list">
            {queued.map((p) => {
              const summary = pendingSummary(p, pendingRecords.find((row) => row.id === p.entityId)?.data);
              return (
                <div key={p.operationId}>
                  <h3>{summary.title}</h3>
                  <p>{summary.metadata} · {p.state === "sending" ? "正在发送" : "等待同步"}</p>
                  <blockquote>
                    <strong>本机改动</strong>
                    {summary.local.map((line, index) => <div key={index}>{line}</div>)}
                  </blockquote>
                </div>
              );
            })}
          </div>
        </Panel>
      )}
    </>
  );
}
