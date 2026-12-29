import { isSprintClose, reviewAgain } from "../../data/sprint-validation.ts";
import { sprintErrorMessage } from "../sprint-errors.ts";
import { restoreRecord, missingParents, purgeTargets, lastSyncLabel } from "../../data/entities.ts";
import { BackupReview, importSummary } from "../BackupReview.tsx";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  importWorkspaceBackup, reviewImport, type ImportReview,
  isLocalMode,
  parseWorkspaceImport,
  purgeTrash,
  put,
  settle,
  synchronize,
  undoPending,
  useEntities,
  useEverything,
  usePending,
  useSyncStatus,
  type AnyEntity as Entity,
  type ImportStrategy,
  type ParsedWorkspaceBackup,
  type Pending,
  type PurgeTrashResponse,
  type WorkspaceSyncState,
} from "../../data/entities.ts";
import {
  readWorkspaceOverview,
  subscribeWorkspaceOverview,
  writeWorkspaceExport,
  type WorkspaceOverview,
} from "../../data/export.ts";
import {
  isAndroidApp,
  openAndroidEndpointSettings,
} from "../../ui/android-bridge.ts";
import { downloadFile } from "../../ui/download.ts";
import { Icon } from "../../ui/Icon.tsx";
import { perform, str, today } from "../../ui/shared.tsx";
import { KIND_LABELS, pendingSummary } from "../pending-summary.ts";
import {
  useDepartmentFolders,
  useReleaseChannel,
} from "../workspace-config.ts";
import {
  InkActionSheet,
  InkCard,
  InkEmpty,
  InkHairline,
  InkNavText,
  InkScreen,
  InkSearch,
  InkSectionLabel,
  InkSegmented,
  InkSheet,
  MobileSubPage,
} from "./MobileKit.tsx";
import "./mobile-screens.css";

type SubPage = null | "conflicts" | "trash";

function syncPresentation(state: WorkspaceSyncState, message: string): {
  label: string;
  tone: "live" | "warn" | "danger";
} {
  switch (state) {
    case "local":
      return { label: "仅本机模式", tone: "live" };
    case "synced":
      return { label: "已同步", tone: "live" };
    case "connecting":
      return { label: "同步中", tone: "warn" };
    case "offline":
      return { label: "离线", tone: "warn" };
    case "attention":
      return { label: "有冲突待处理", tone: "warn" };
    case "unauthorized":
    case "unreachable":
    case "upgrade":
      return { label: message, tone: "danger" };
  }
}

function entityTitle(e: Entity): string {
  const title = str(e, "title").trim();
  if (title) return title;
  const name = str(e, "name").trim();
  if (name) return name;
  const body = str(e, "body").trim();
  if (body) return body.slice(0, 60);
  const text = str(e, "text").trim();
  if (text) return text.slice(0, 60);
  const day = str(e, "day").trim();
  if (day) return `${KIND_LABELS[e.type] ?? e.type} · ${day}`;
  return e.id;
}

export function MobileSettings({
  theme,
  setTheme,
}: {
  theme: string;
  setTheme: (t: string) => void;
}) {
  const { channel, isBeta, setChannel } = useReleaseChannel();
  const pending = usePending();
  const syncStatus = useSyncStatus(true);
  const localMode = isLocalMode() || syncStatus.state === "local";

  const [subPage, setSubPage] = useState<SubPage>(null);
  const [syncingNow, setSyncingNow] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportNote, setExportNote] = useState("");
  const [importNote, setImportNote] = useState("");
  const [importError, setImportError] = useState("");
  const [importCandidate, setImportCandidate] =
    useState<ParsedWorkspaceBackup | null>(null);
  const [review, setReview] = useState<ImportReview | null>(null);
  const [importStrategy, setImportStrategy] =
    useState<ImportStrategy>("merge");
  const [importingNow, setImportingNow] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const [overview, setOverview] = useState<WorkspaceOverview>({
    live: 0,
    deleted: 0,
    trash: [],
  });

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
          const result = await readWorkspaceOverview(false);
          if (active) setOverview(result);
        }
      } finally {
        loading = false;
      }
    }
    const unsubscribe = subscribeWorkspaceOverview(refresh);
    refresh();
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const conflicts = useMemo(
    () => pending.filter((p) => p.state === "conflict" || p.state === "error"),
    [pending],
  );
  const queued = useMemo(
    () => pending.filter((p) => p.state === "queued" || p.state === "sending"),
    [pending],
  );

  const normalizedTheme: "dark" | "light" | "system" =
    theme === "dark" || theme === "light" || theme === "system"
      ? theme
      : "system";

  const android = isAndroidApp();
  const syncInfo = syncPresentation(syncStatus.state, syncStatus.message);

  async function handleSyncTap() {
    if (syncingNow) return;
    setSyncingNow(true);
    try {
      await synchronize();
    } finally {
      setTimeout(() => setSyncingNow(false), 350);
    }
  }

  async function handleExport() {
    if (exporting) return;
    setExporting(true);
    setExportNote("");
    try {
      const outcome = await downloadFile(
        `SELF-OS-${today()}.json`,
        "application/json",
        writeWorkspaceExport,
      );
      if (outcome === "android") {
        setExportNote("请在系统窗口选择保存位置");
      } else if (outcome === "saved") {
        setExportNote("已导出 JSON 备份");
      }
    } catch (error) {
      setExportNote(
        error instanceof Error ? error.message : "导出失败，请稍后重试",
      );
    } finally {
      setExporting(false);
    }
  }

  async function handlePickImportFile(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImportError("");
    setImportNote("");
    try {
      const text = await file.text();
      const parsed = parseWorkspaceImport(text);
      setReview(await reviewImport(parsed));
      setImportCandidate(parsed);
      setImportStrategy("merge");
    } catch (error) {
      setImportError(
        error instanceof Error ? error.message : "无法读取该备份文件",
      );
    }
  }

  async function executeImport() {
    if (!importCandidate || importingNow) return;
    setImportingNow(true);
    setImportError("");
    try {
      const strategy: ImportStrategy = localMode ? importStrategy : "merge";
      const res = await importWorkspaceBackup(importCandidate, strategy, review ?? undefined, () => setImportNote("已入队，正在核对同步结果…"));
      setImportCandidate(null);
      setImportNote(importSummary(res));
    } catch (error) {
      setImportError(
        error instanceof Error ? error.message : "导入失败，请稍后重试",
      );
    } finally {
      setImportingNow(false);
    }
  }

  if (subPage === "conflicts") {
    return (
      <ConflictsSubPage
        pending={pending}
        conflicts={conflicts}
        queued={queued}
        onBack={() => setSubPage(null)}
      />
    );
  }

  if (subPage === "trash") {
    return <RecycleBinSubPage onBack={() => setSubPage(null)} />;
  }

  return (
    <InkScreen>
      {/* 0. 正式版 / 测试版模式切换 */}
      <InkSectionLabel title="版本模式" />
      <InkCard variant="compact">
        <div className="mk-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <div className="mk-row-main">
              <div className="mk-row-title">
                {isBeta ? "测试版模式（Beta）" : "正式版模式"}
              </div>
              <div className="mk-row-sub">
                {isBeta
                  ? "已开放实验功能：当下焦点、书摘金句等"
                  : "仅展示稳定模块 · 切至测试版可体验当下焦点、书摘金句"}
              </div>
            </div>
          </div>
          <InkSegmented
            onCard
            options={[
              { value: "stable", label: "正式版" },
              { value: "beta", label: "测试版" },
            ]}
            value={channel}
            onChange={(v) => setChannel(v === "beta" ? "beta" : "stable")}
          />
        </div>
      </InkCard>

      {/* 1. 运行模式与同步 */}
      <InkSectionLabel title={localMode ? "运行模式" : "同步与连接"} />
      <InkCard variant="compact">
        {localMode ? (
          <div className="mk-row">
            <div className="mk-row-main">
              <div className="mk-row-title">仅本机模式</div>
              <div className="mk-row-sub">
                数据保存在手机本地，无需服务器 · 建议定期导出备份
              </div>
            </div>
            <div className="mk-row-right">
              <span className="mfx-dot live" />
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="mk-row"
            onClick={() => void handleSyncTap()}
          >
            <div className="mk-row-main">
              <div className="mk-row-title">
                {syncingNow ? "同步中…" : syncInfo.label}
              </div>
              <div className="mk-row-sub">
                {pending.length > 0
                  ? `${syncStatus.message} · 待同步 ${pending.length} 条`
                  : "轻触立即同步 · 配对码仅供本人设备使用"}
              </div>
            </div>
            <div className="mk-row-right">
              <span className={`mfx-dot ${syncInfo.tone}`} />
              <span className={syncingNow ? "mfx-spin" : ""}>
                <Icon name="sync" size={16} />
              </span>
            </div>
          </button>
        )}

        {android && (
          <>
            <InkHairline />
            <button
              type="button"
              className="mk-row"
              onClick={() => openAndroidEndpointSettings()}
            >
              <div className="mk-row-main">
                <div className="mk-row-title">
                  {localMode ? "连接我的服务器" : "模式与服务器设置"}
                </div>
                <div className="mk-row-sub">
                  {localMode
                    ? "未来自建服务器时，先导出备份再连接并导入迁移"
                    : "切换仅本机模式、修改服务地址与配对"}
                </div>
              </div>
              <div className="mk-row-right">
                <span className="mk-row-chevron">
                  <Icon name="chevron-right" size={16} />
                </span>
              </div>
            </button>
          </>
        )}

        {conflicts.length > 0 && (
          <>
            <InkHairline />
            <button
              type="button"
              className="mk-row"
              onClick={() => setSubPage("conflicts")}
            >
              <div className="mk-row-main">
                <div className="mk-row-title">
                  待处理冲突 ({conflicts.length})
                </div>
                <div className="mk-row-sub warn">
                  另一端也修改了记录，请核对保留版本
                </div>
              </div>
              <div className="mk-row-right">
                <span className="mfx-badge warn">{conflicts.length}</span>
                <span className="mk-row-chevron">
                  <Icon name="chevron-right" size={16} />
                </span>
              </div>
            </button>
          </>
        )}

        {conflicts.length === 0 && queued.length > 0 && (
          <>
            <InkHairline />
            <button
              type="button"
              className="mk-row"
              onClick={() => setSubPage("conflicts")}
            >
              <div className="mk-row-main">
                <div className="mk-row-title">本机待发送 ({queued.length})</div>
                <div className="mk-row-sub">联网后自动上传，也可查看或撤销</div>
              </div>
              <div className="mk-row-right">
                <span className="mfx-badge">{queued.length}</span>
                <span className="mk-row-chevron">
                  <Icon name="chevron-right" size={16} />
                </span>
              </div>
            </button>
          </>
        )}
      </InkCard>

      {/* 2. 外观 */}
      <InkSectionLabel title="外观" />
      <InkCard variant="tight">
        <InkSegmented
          onCard
          value={normalizedTheme}
          onChange={(next) => setTheme(next)}
          options={[
            { value: "dark", label: "深色" },
            { value: "light", label: "浅色" },
            { value: "system", label: "跟随系统" },
          ]}
        />
      </InkCard>

      {/* 3. 数据 */}
      <InkSectionLabel title="数据与备份" />
      <InkCard variant="compact">
        <button
          type="button"
          className="mk-row"
          disabled={exporting}
          onClick={() => void handleExport()}
        >
          <div className="mk-row-main">
            <div className="mk-row-title">
              {exporting ? "正在导出备份…" : "导出本机备份 (JSON)"}
            </div>
            <div className="mk-row-sub">
              {exportNote || `本机 ${overview.live} 条，回收站 ${overview.deleted} 条${localMode ? "" : " · 上次成功同步 " + lastSyncLabel()} · 统计按上海时间`}
            </div>
          </div>
          <div className="mk-row-right">
            <Icon name="download" size={17} />
          </div>
        </button>

        <InkHairline />

        <button
          type="button"
          className="mk-row"
          disabled={importingNow}
          onClick={() => importInputRef.current?.click()}
        >
          <div className="mk-row-main">
            <div className="mk-row-title">
              {importingNow ? "正在导入备份…" : "导入备份恢复 (JSON)"}
            </div>
            <div
              className={
                "mk-row-sub" + (importError ? " danger" : importNote ? " live" : "")
              }
            >
              {importError ||
                importNote ||
                "从 SELF OS 备份文件恢复或合并数据"}
            </div>
          </div>
          <div className="mk-row-right">
            <Icon name="upload" size={17} />
          </div>
        </button>
        <input
          ref={importInputRef}
          type="file"
          accept=".json,application/json"
          aria-label="选择备份 JSON 文件"
          style={{ display: "none" }}
          onChange={(e) => void handlePickImportFile(e)}
        />

        <InkHairline />

        <button
          type="button"
          className="mk-row"
          onClick={() => setSubPage("trash")}
        >
          <div className="mk-row-main">
            <div className="mk-row-title">回收站</div>
            <div className="mk-row-sub">查看并恢复已删除的记录</div>
          </div>
          <div className="mk-row-right">
            {overview.deleted > 0 && (
              <span className="mfx-badge">{overview.deleted}</span>
            )}
            <span className="mk-row-chevron">
              <Icon name="chevron-right" size={16} />
            </span>
          </div>
        </button>
      </InkCard>

      <p className="mfx-footnote">
        {localMode
          ? "当前为仅本机模式，所有数据均保存在这台设备中；卸载软件或更换手机前请先导出 JSON 备份。"
          : "所有记录与部门文件夹会自动同步到 Mac、Web 与手机；外观主题保存在当前设备。"}
      </p>

      <InkSheet
        open={importCandidate !== null}
        title="导入备份"
        onClose={() => {
          if (!importingNow) setImportCandidate(null);
        }}
        rightLabel={importingNow ? "导入中…" : "确认导入"}
        rightDisabled={importingNow}
        onRight={() => {
          if (localMode && importStrategy === "replace") {
            setConfirmReplace(true);
          } else {
            void executeImport();
          }
        }}
      >
        {importCandidate && (
          <>
            <div className="mk-form-group">
              <div className="mk-form-row">
                <span className="mk-form-label">导出时间</span>
                <span style={{ fontSize: 14, color: "var(--text)" }}>
                  {importCandidate.exportedAt.slice(0, 16).replace("T", " ")}
                </span>
              </div>
              <div className="mk-form-row">
                <span className="mk-form-label">有效记录</span>
                <span style={{ fontSize: 14, fontWeight: 600, color: "var(--text)" }}>
                  {importCandidate.liveCount} 条
                </span>
              </div>
              {importCandidate.deletedCount > 0 && (
                <div className="mk-form-row">
                  <span className="mk-form-label">回收站记录</span>
                  <span style={{ fontSize: 14, color: "var(--text-2)" }}>
                    {importCandidate.deletedCount} 条
                  </span>
                </div>
              )}
              {importCandidate.skippedInvalid > 0 && (
                <div className="mk-form-row">
                  <span className="mk-form-label">已跳过无效条目</span>
                  <span style={{ fontSize: 14, color: "var(--warn)" }}>
                    {importCandidate.skippedInvalid} 条
                  </span>
                </div>
              )}
            </div>

            {Object.keys(importCandidate.byType).length > 0 && (
              <div className="mk-flow-chips">
                {Object.entries(importCandidate.byType)
                  .sort((a, b) => b[1] - a[1])
                  .slice(0, 10)
                  .map(([type, count]) => (
                    <span key={type} className="mk-chip sm">
                      {KIND_LABELS[type] ?? type} {count}
                    </span>
                  ))}
              </div>
            )}

            {review && importStrategy === "merge" && <BackupReview review={review} onChange={setReview} />}
            {localMode ? (
              <>
                <div className="mk-section-label">导入方式</div>
                <InkSegmented
                  onCard
                  value={importStrategy}
                  onChange={setImportStrategy}
                  options={[
                    { value: "merge", label: "合并导入" },
                    { value: "replace", label: "覆盖恢复" },
                  ]}
                />
                <p className="mfx-footnote" style={{ marginTop: 0 }}>
                  {importStrategy === "merge"
                    ? "仅补齐本机缺失的有效记录。"
                    : "清空本机当前全部记录，完全还原为这份备份文件里的状态（建议先导出当前数据）。"}
                </p>
              </>
            ) : (
              <p className="mfx-footnote" style={{ marginTop: 0 }}>
                已勾选的变更将同步至其他设备，请确认后导入并核对同步结果。
              </p>
            )}

            {importError && (
              <div style={{ color: "var(--danger)", fontSize: 13 }}>
                {importError}
              </div>
            )}
          </>
        )}
      </InkSheet>

      <InkActionSheet
        open={confirmReplace}
        title="确认清空本机当前全部记录并完全覆盖为所选备份？此操作不可撤销。"
        onClose={() => setConfirmReplace(false)}
        items={[
          {
            label: "确认覆盖恢复",
            danger: true,
            onClick: () => void executeImport(),
          },
        ]}
      />
    </InkScreen>
  );
}

/* ─────────────────────────── SubPage: Conflicts & Pending ─────────────────────────── */

function ConflictsSubPage({
  pending,
  conflicts,
  queued,
  onBack,
}: {
  pending: Pending[];
  conflicts: Pending[];
  queued: Pending[];
  onBack: () => void;
}) {
  const { entities: pendingRecords } = useEntities(...new Set(pending.map((op) => op.entityType)));
  return (
    <MobileSubPage
      title={conflicts.length > 0 ? "待处理冲突" : "本机待发送"}
      onBack={onBack}
    >
      <InkScreen>
        {conflicts.length > 0 && (
          <>
            <InkSectionLabel
              title="需要核对的同步记录"
              aside={`${conflicts.length} 条`}
            />
            {conflicts.map((op) => {
              const batchMembers = op.batchId
                ? pending.filter((m) => m.batchId === op.batchId)
                : [];
              const failedClose = isSprintClose(op) || batchMembers.some(isSprintClose);
              const isTransferBatch =
                Boolean(op.batchId) &&
                batchMembers.some((m) => m.entityType === "idea") &&
                batchMembers.some((m) => m.entityType === "journal");

              const reason = failedClose ? reviewAgain : isTransferBatch
                ? "另一端已修改原文，此次「想法 ↔ 原料」迁移未生效。请采用服务器版本后打开最新原文重新选段。"
                : op.recoveryDraft
                  ? op.error ?? "本机草稿与服务器状态不一致"
                  : op.state === "error"
                    ? `无法提交：${op.entityType.startsWith("sprint") ? sprintErrorMessage(op.error) : op.error ?? "内容需要检查"}`
                    : "另一端已经修改这条记录，本机版本仍被保留。";

              const summary = pendingSummary(op, pendingRecords.find((row) => row.id === op.entityId)?.data);

              return (
                <InkCard key={op.operationId} variant="tight">
                  <div className="mk-row-main">
                    <div className="mk-row-title">{summary.title}</div>
                    <div className="mk-row-sub">{summary.metadata}</div>
                    <div className="mk-row-sub warn">{reason}</div>
                  </div>

                  <blockquote className="mfx-quote selectable-text">
                    <span className="mfx-quote-label">本机改动</span>
                    {summary.local.map((line, index) => <div key={index}>{line}</div>)}
                  </blockquote>

                  {summary.server && (
                    <blockquote className="mfx-quote selectable-text">
                      <span className="mfx-quote-label">服务器当前 · {summary.server.metadata}</span>
                      {summary.server.lines.map((line, index) => <div key={index}>{line}</div>)}
                    </blockquote>
                  )}

                  <div className="mfx-action-strip">
                    {!isTransferBatch && !failedClose && (
                      <button
                        type="button"
                        className="mk-pill solid sm"
                        onClick={() => perform(settle(op.entityId, true))}
                      >
                        保留本机
                      </button>
                    )}
                    <button
                      type="button"
                      className="mk-pill sm"
                      onClick={() => perform(settle(op.entityId, false))}
                    >
                      {failedClose ? "取消这次结束或换期" : isTransferBatch
                        ? "采用服务器（之后重选）"
                        : "采用服务器"}
                    </button>
                  </div>
                </InkCard>
              );
            })}
          </>
        )}

        {queued.length > 0 && (
          <>
            <InkSectionLabel
              title="等待发送"
              aside={`${queued.length} 条`}
            />
            <InkCard variant="compact">
              {queued.map((op, index) => {
                const summary = pendingSummary(op, pendingRecords.find((row) => row.id === op.entityId)?.data);
                return (
                  <React.Fragment key={op.operationId}>
                    {index > 0 && <InkHairline />}
                    <div className="mk-row">
                      <div className="mk-row-main">
                        <div className="mk-row-title clamp-1">{summary.title}</div>
                        <div className="mk-row-sub">
                          {summary.metadata} · {op.state === "sending" ? "正在发送" : "等待同步"}
                        </div>
                        <blockquote className="mfx-quote">
                          <span className="mfx-quote-label">本机改动</span>
                          {summary.local.map((line, index) => <div key={index}>{line}</div>)}
                        </blockquote>
                      </div>
                      {op.state === "queued" && (
                        <button
                          type="button"
                          className="mk-pill sm"
                          onClick={() => perform(undoPending(op.entityId))}
                        >
                          撤销
                        </button>
                      )}
                    </div>
                  </React.Fragment>
                );
              })}
            </InkCard>
          </>
        )}

        {conflicts.length === 0 && queued.length === 0 && (
          <InkCard>
            <InkEmpty text="全部已同步，没有待处理的冲突" />
          </InkCard>
        )}
      </InkScreen>
    </MobileSubPage>
  );
}

/* ─────────────────────────── SubPage: Recycle Bin ─────────────────────────── */

function formatMobilePurge(res: PurgeTrashResponse): string {
  if (res.purged > 0 && res.skipped.length === 0) {
    return `已彻底删除 ${res.purged} 条记录`;
  }
  if (res.purged > 0 && res.skipped.length > 0) {
    return `已彻底删除 ${res.purged} 条，${res.skipped.length} 条因被有效记录引用或存在待同步编辑而保留`;
  }
  if (res.skipped.length > 0) {
    return res.skipped.some((s) => s.reason === "REFERENCED_BY_LIVE_RECORD")
      ? "无法彻底删除：该记录仍被其他有效记录引用"
      : `未能删除（跳过 ${res.skipped.length} 条）`;
  }
  return "回收站已空";
}

function RecycleBinSubPage({ onBack }: { onBack: () => void }) {
  const all = useEverything(true);
  const { unhideBuiltinIfNeeded } = useDepartmentFolders();
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [confirmAll, setConfirmAll] = useState(false);

  const tombstones = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all
      .filter((e) => {
        if (!e.deleted) return false;
        if (!q) return true;
        const label = KIND_LABELS[e.type] ?? e.type;
        return (
          entityTitle(e).toLowerCase().includes(q) ||
          label.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [all, search]);

  const totalDeleted = useMemo(
    () => all.filter((e) => e.deleted).length,
    [all],
  );

  async function restoreOne(e: Entity) {
    setNotice("");
    await perform(restoreRecord(e));
    if (e.type === "department") {
      await perform(unhideBuiltinIfNeeded(e.id));
    }
  }

  async function purgeOne(e: Entity) {
    if (
      !window.confirm(
        `确定彻底删除${purgeTargets(e).length === 2 ? "整笔划转（两条流水）" : ""}「${entityTitle(e)}」吗？\n删除后无法恢复，并会同步从所有设备移除。`,
      )
    ) {
      return;
    }
    setBusyId(e.id);
    setNotice("");
    try {
      const res = await purgeTrash(purgeTargets(e));
      setNotice(formatMobilePurge(res));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "彻底删除失败，请稍后重试");
    } finally {
      setBusyId(null);
    }
  }

  async function emptyAll() {
    setConfirmAll(false);
    setBusyId("__all__");
    setNotice("");
    try {
      const res = await purgeTrash();
      setNotice(formatMobilePurge(res));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "清空回收站失败，请稍后重试");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <MobileSubPage
      title="回收站"
      onBack={onBack}
      right={
        totalDeleted > 0 ? (
          <InkNavText
            label={busyId === "__all__" ? "清空中…" : "清空"}
            disabled={busyId !== null}
            onClick={() => setConfirmAll(true)}
          />
        ) : undefined
      }
    >
      <InkScreen>
        <InkSearch
          value={search}
          onChange={setSearch}
          placeholder="搜索已删除记录…"
        />

        {notice && <p className="mfx-footnote">{notice}</p>}

        <InkCard variant="compact">
          {tombstones.map((e, index) => {
            const parents = missingParents(e, all);
            return (
              <React.Fragment key={e.id}>
                {index > 0 && <InkHairline />}
                <div className="mk-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                    <div className="mk-row-main">
                      <div className="mk-row-title clamp-2">{entityTitle(e)}</div>
                      <div className="mk-row-sub">
                        {KIND_LABELS[e.type] ?? e.type} · {e.updatedAt.slice(0, 10)}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 6, flex: "none" }}>
                      <button
                        type="button"
                        className="mk-pill sm"
                        disabled={busyId !== null}
                        onClick={() => void restoreOne(e)}
                      >
                        恢复
                      </button>
                      <button
                        type="button"
                        className="mk-pill sm"
                        style={{ color: "var(--danger, #ff6b6b)" }}
                        disabled={busyId !== null}
                        onClick={() => void purgeOne(e)}
                      >
                        {busyId === e.id ? "删除中" : "彻底删"}
                      </button>
                    </div>
                  </div>
                  {parents.length > 0 && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {parents.map((parent) => (
                        <button
                          type="button"
                          className="mk-pill sm"
                          key={parent.id}
                          disabled={busyId !== null}
                          onClick={() => void restoreOne(parent)}
                        >
                          先恢复 · {entityTitle(parent)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </React.Fragment>
            );
          })}

          {tombstones.length === 0 && (
            <InkEmpty
              text={search.trim() ? "没有匹配的已删除记录" : "回收站是空的"}
            />
          )}
        </InkCard>

        <InkActionSheet
          open={confirmAll}
          title={`确定彻底清空全部 ${totalDeleted} 条回收站记录吗？删除后无法恢复。`}
          onClose={() => setConfirmAll(false)}
          items={[
            {
              label: "确认清空回收站",
              danger: true,
              onClick: () => void emptyAll(),
            },
          ]}
        />
      </InkScreen>
    </MobileSubPage>
  );
}
