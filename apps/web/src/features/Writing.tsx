import { useDiscoveryTarget } from "./discovery-target.ts";
import React, { useEffect, useMemo, useRef, useState } from "react";
import "./writing.css";
import { AcademyToday } from "./Academy.tsx";
import { useDocumentSearch } from "../data/document-search.ts";
import { documentMarkdownParts, documentsMarkdown } from "./document-export.ts";
import { useMarkdownNoteImport } from "./document-import.ts";
import { useReleaseChannel } from "./workspace-config.ts";
import { downloadFile } from "../ui/download.ts";
import Markdown from "react-markdown";
import { Icon } from "../ui/Icon.tsx";
import { useMobileDetail } from "../ui/mobile-detail.ts";
import {
  useDocumentDraft,
  writeDocumentDraft,
  clearDocumentDraft,
  readDocumentDraft,
  anotherDocumentDraft,
} from "../ui/document-draft.ts";
import { applyPatch, fieldPatch, hasFieldConflict } from "../../../../packages/contracts/edit.ts";
import {
  useDatedEntities,
  useEntities,
  usePending,
  put,
  remove,
  saveEdit,
  transferJournalText,
  undoPending,
  type AnyEntity as Entity,
  type Data,
} from "../data/entities.ts";
import {
  useCurrentPeriod,
  Heading,
  Panel,
  Empty,
  Month,
  DayPicker,
  monthNow,
  today,
  str,
  perform,
  usePreference,
} from "../ui/shared.tsx";
const weekday = (day: string) =>
  "日一二三四五六"[new Date(day + "T12:00:00Z").getUTCDay()] ?? "";
const copy = {
  chronicle: {
    title: "编年史",
    eyebrow: "CHRONICLE · LIFE IN MOMENTS",
    description: "一边记录当下，一边连续回看这个月。",
    left: "当天",
    unit: "件事",
    placeholder: "今天发生了什么？写一件事，按回车继续下一件。",
  },
  raw: {
    title: "未加工信息原料",
    eyebrow: "RAW · KEEP IT AS IT IS",
    description: "先保留原文，留待以后整理；换行会完整保留。",
    left: "收集",
    unit: "条原料",
    placeholder: "粘贴原文、链接或语音文字…",
  },
  idea: {
    title: "想法暂存",
    eyebrow: "IDEAS · ONE LINE EACH",
    description: "一行一个想法，随手记下，也随时重新开始。",
    left: "随手记下",
    unit: "个想法",
    placeholder: "记下一个想法，按回车保存。",
  },
} as const;
type JournalTarget = { kind: "idea" | "raw"; day: string; id: string };

const MAX_IDEA_TRANSFER_UNITS = 100_000;

function formatTransferError(err: unknown): string {
  const code = err instanceof Error ? err.message : String(err ?? "");
  switch (code) {
    case "INVALID_TRANSFER_SOURCE":
      return "当前记录无法迁移，可能已被修改或移除。";
    case "INVALID_TRANSFER_SELECTION":
      return "选中的文字范围无效，请重新拖选一段非空正文。";
    case "TRANSFER_TOO_LONG":
      return "选段超过想法暂存单条长度上限（100,000 字符），请缩小选区后再移动。";
    default:
      return code || "迁移失败，请刷新原文后重试。";
  }
}

export function Journal({
  kind,
  focus,
  onConsumeFocus,
  onOpenTarget,
  onOpenMemoir,
}: {
  kind: "chronicle" | "raw" | "idea";
  focus?: JournalTarget;
  onConsumeFocus?: () => void;
  onOpenTarget?: (target: JournalTarget) => void;
  onOpenMemoir?: () => void;
}) {
  const type = kind === "idea" ? "idea" : "journal";
  const { isBeta } = useReleaseChannel();
  const pending = usePending();
  const result = useDiscoveryTarget(kind === "idea" ? "ideas" : kind);
  const [draft, setDraft] = usePreference("draft-" + kind, "");
  const [day, setDay] = useCurrentPeriod(today(), result ? str(result, "day") : today(), !!draft);
  const [month, setMonth] = useCurrentPeriod(today().slice(0, 7), day.slice(0, 7), !!draft);
  const inMonth = day.startsWith(month + "-");
  const monthRows = useDatedEntities(month + "-01", month + "-31", type);
  const selectedRows = useDatedEntities(day, inMonth ? "" : day, type);
  const [edit, setEdit] = useState<Entity>();
  const [editBody, setEditBody] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [status, setStatus] = useState(result ? str(result, "status", "pending") : "pending");
  const [transferSource, setTransferSource] = useState<Entity>();
  const [transferNotice, setTransferNotice] = useState<JournalTarget>();
  const [focusedId, setFocusedId] = useState<string | undefined>(result?.id);
  const text = copy[kind];
  const canTransfer = kind === "idea" || kind === "raw";
  const targetKind: "idea" | "raw" = kind === "idea" ? "raw" : "idea";
  const targetLabel = targetKind === "raw" ? "未加工信息原料" : "想法暂存";

  useEffect(() => {
    if (!focus || focus.kind !== kind) return;
    setDay(focus.day);
    setMonth(focus.day.slice(0, 7));
    if (kind === "idea") setStatus("pending");
    setFocusedId(focus.id);
    onConsumeFocus?.();
  }, [focus, kind, onConsumeFocus]);

  useEffect(() => {
    if (!focusedId) return;
    const node = document.querySelector<HTMLElement>(
      `[data-journal-id="${CSS.escape(focusedId)}"]`,
    );
    node?.scrollIntoView({ behavior: "smooth", block: "center" });
    const timer = window.setTimeout(() => setFocusedId(undefined), 3200);
    return () => window.clearTimeout(timer);
  }, [focusedId, day, month, selectedRows.length, monthRows.length]);

  const rows = monthRows.filter((e) =>
    kind === "idea" ? e.data.status === status : e.data.kind === kind,
  );
  const allLoaded = useMemo(() => {
    const map = new Map<string, Entity>();
    for (const row of monthRows) map.set(row.id, row);
    for (const row of selectedRows) map.set(row.id, row);
    return map;
  }, [monthRows, selectedRows]);
  const liveTransferSource = transferSource
    ? allLoaded.get(transferSource.id)
    : undefined;
  async function add() {
    if (!draft.trim()) return;
    await put(kind === "idea" ? "idea" : "journal", {
      body: draft,
      day,
      ...(kind === "idea" ? { status: "pending" } : { kind, complete: false }),
    });
    setDraft("");
  }
  // The left side always shows the chosen day in full, whatever the status filter on the right.
  const selected = (inMonth ? monthRows : selectedRows)
    .filter(
      (e) =>
        e.data.day === day && (kind === "idea" ? true : e.data.kind === kind),
    )
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  const history = rows.sort(
      (a, b) =>
        String(b.data.day).localeCompare(String(a.data.day)) ||
        a.updatedAt.localeCompare(b.updatedAt),
    );
  const days = [...new Set(history.map((e) => str(e, "day")))];
  function setIdea(e: Entity, next: string) {
    perform(
      put(
        "idea",
        { ...e.data, status: e.data.status === next ? "pending" : next },
        e,
      ),
    );
  }
  function line(e: Entity) {
    const queued =
      pending.filter((p) => p.entityId === e.id).at(-1)?.state === "queued";
    return (
      <div
        className={
          "journal-row" +
          (kind === "idea" && e.data.status !== "pending"
            ? " " + str(e, "status")
            : "") +
          (focusedId === e.id ? " focused" : "")
        }
        data-journal-id={e.id}
        key={e.id}
      >
        {edit?.id === e.id ? (
          <div className="journal-edit">
            <textarea
              autoFocus
              value={editBody}
              onChange={(event) => setEditBody(event.target.value)}
            />
            <div className="form-actions">
              <button disabled={savingEdit} onClick={() => setEdit(undefined)}>
                取消
              </button>
              <button
                className="primary"
                disabled={savingEdit}
                onClick={() => {
                  if (savingEdit) return;
                  setSavingEdit(true);
                  perform(
                    saveEdit(e.type, e.id, edit.data, { ...edit.data, body: editBody })
                      .then(() => setEdit(undefined))
                      .finally(() => setSavingEdit(false)),
                  );
                }}
              >
                {savingEdit ? "保存中…" : "确认修改"}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="journal-text selectable-text">{str(e, "body")}</div>
            {queued && <span className="pill">待同步</span>}
            <div className="row-tools">
              <button
                onClick={() => {
                  setEdit(e);
                  setEditBody(str(e, "body"));
                }}
              >
                编辑
              </button>
              {kind === "idea" && isBeta && (
                <button type="button" onClick={() => perform(navigator.clipboard.writeText(str(e, "body")))}>
                  复制
                </button>
              )}
              {canTransfer && (
                <button
                  onClick={() => {
                    setEdit(undefined);
                    setTransferSource(e);
                  }}
                >
                  {targetKind === "raw" ? "移至原料" : "移至想法"}
                </button>
              )}
              {kind === "idea" && (
                <>
                  <button onClick={() => setIdea(e, "completed")}>
                    {e.data.status === "completed" ? "恢复" : "完成"}
                  </button>
                  <button onClick={() => setIdea(e, "discarded")}>
                    {e.data.status === "discarded" ? "恢复" : "废弃"}
                  </button>
                </>
              )}
              <button onClick={() => perform(remove(e))}>移除</button>
              {queued && (
                <button onClick={() => perform(undoPending(e.id))}>
                  撤销待发送
                </button>
              )}
            </div>
          </>
        )}
      </div>
    );
  }
  const isToday = day === today();
  return (
    <>
      <Heading
        eyebrow={text.eyebrow}
        title={text.title}
        description={text.description}
      >
        {kind === "chronicle" && onOpenMemoir && (
          <button type="button" onClick={onOpenMemoir}>
            回忆录 <Icon name="arrow" size={13} />
          </button>
        )}
      </Heading>
      {transferNotice && (
        <div className="transfer-banner" role="status">
          <span>
            已移至{transferNotice.kind === "raw" ? "未加工信息原料" : "想法暂存"}
            （保留日期 {transferNotice.day}）
          </span>
          <div className="transfer-banner-actions">
            {onOpenTarget && (
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  const dest = transferNotice;
                  setTransferNotice(undefined);
                  onOpenTarget(dest);
                }}
              >
                去查看 <Icon name="arrow" size={12} />
              </button>
            )}
            <button
              type="button"
              className="ghost"
              aria-label="关闭提示"
              onClick={() => setTransferNotice(undefined)}
            >
              ×
            </button>
          </div>
        </div>
      )}
      <div className={"columns journal " + kind}>
        <Panel
          className="journal-capture"
          title={text.left + " · " + selected.length + " " + text.unit}
          aside={<DayPicker label="记录日期" value={day} onChange={setDay} />}
        >
          <div className="capture-box">
            <textarea
              className={"capture-text " + (kind === "raw" ? "tall" : "")}
              aria-label="记录内容"
              placeholder={text.placeholder}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing &&
                  kind !== "raw"
                ) {
                  e.preventDefault();
                  perform(add());
                }
              }}
            />
            <div className="form-actions">
              <small>
                {kind === "raw"
                  ? "原文不会被改写或拆分"
                  : "Enter 保存 · Shift + Enter 换行"}
              </small>
              <button
                className="primary"
                disabled={!draft.trim()}
                onClick={() => perform(add())}
              >
                确认
              </button>
            </div>
          </div>
          <div className="journal-lines">
            {selected.map(line)}
            {!selected.length && (
              <Empty
                text={
                  isToday ? "这一天还空着，从第一件开始。" : "这一天没有记录"
                }
              />
            )}
          </div>
        </Panel>
        <Panel
          className="journal-review"
          title={kind === "idea" ? "想法库" : "月度回看"}
          aside={
            <>
              {kind === "idea" && (
                <div className="segmented">
                  {[
                    ["pending", "待实现"],
                    ["completed", "已完成"],
                    ["discarded", "已废弃"],
                  ].map(([key, label]) => (
                    <button
                      className={status === key ? "active" : ""}
                      onClick={() => setStatus(key)}
                      key={key}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              <small className="mono">
                {history.length} {text.unit}
              </small>
              <Month value={month} onChange={setMonth} label="回看月份" />
            </>
          }
        >
          <div className="history-list">
            {history.length === 0 && <Empty text="这个月还没有记录" />}
            {days.map((date) => (
              <section
                className={"day-block" + (date === day ? " current" : "")}
                key={date}
              >
                <header
                  role="button"
                  tabIndex={0}
                  title="点日期，在左边编辑这一天"
                  onClick={() => setDay(date)}
                  onKeyDown={(e) => e.key === "Enter" && setDay(date)}
                >
                  <h3>{date.slice(8)}</h3>
                  <small>周{weekday(date)}</small>
                  {date === day && <em className="editing-mark">编辑中</em>}
                </header>
                {history.filter((e) => e.data.day === date).map(line)}
              </section>
            ))}
          </div>
        </Panel>
      </div>
      {transferSource && canTransfer && (
        <JournalTransferModal
          source={transferSource}
          liveSource={liveTransferSource}
          targetKind={targetKind}
          targetLabel={targetLabel}
          onReloadLatest={() => {
            if (liveTransferSource) setTransferSource(liveTransferSource);
          }}
          onClose={() => setTransferSource(undefined)}
          onTransferred={(target) => {
            setTransferSource(undefined);
            setTransferNotice(target);
          }}
        />
      )}
    </>
  );
}

function JournalTransferModal({
  source,
  liveSource,
  targetKind,
  targetLabel,
  onReloadLatest,
  onClose,
  onTransferred,
}: {
  source: Entity;
  liveSource?: Entity;
  targetKind: "idea" | "raw";
  targetLabel: string;
  onReloadLatest: () => void;
  onClose: () => void;
  onTransferred: (target: JournalTarget) => void;
}) {
  const body = str(source, "body");
  const day = str(source, "day");
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const [range, setRange] = useState<{ start: number; end: number } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setRange(null);
    setError("");
  }, [source.id, source.version, body]);

  const removedExternally = !liveSource || liveSource.deleted;
  const changedExternally =
    !removedExternally &&
    (liveSource.version !== source.version ||
      str(liveSource, "body") !== body ||
      str(liveSource, "day") !== day);

  const selectedText = range ? body.slice(range.start, range.end) : "";
  const hasSelection = Boolean(range && range.end > range.start);
  const selectionBlank = hasSelection && !selectedText.trim();
  const remainingText = hasSelection
    ? body.slice(0, range!.start) + body.slice(range!.end)
    : "";
  const removesWholeSource = !hasSelection || !remainingText.trim();
  const payloadUnits = hasSelection ? selectedText.length : body.length;
  const tooLong = targetKind === "idea" && payloadUnits > MAX_IDEA_TRANSFER_UNITS;

  function syncSelection() {
    const el = areaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    setError("");
    if (end > start) {
      setRange({ start, end });
    } else {
      setRange(null);
    }
  }

  function clearSelection() {
    setRange(null);
    setError("");
    const el = areaRef.current;
    if (el) el.setSelectionRange(0, 0);
  }

  async function submit() {
    if (submitting || removedExternally || changedExternally || selectionBlank || tooLong) return;
    setSubmitting(true);
    setError("");
    try {
      const createdId = await transferJournalText(
        source,
        hasSelection && range ? { start: range.start, end: range.end } : undefined,
      );
      onTransferred({ kind: targetKind, day, id: createdId });
    } catch (err) {
      setError(formatTransferError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <div
        className="modal transfer-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="journal-transfer-title"
      >
        <header>
          <h2 id="journal-transfer-title">移至{targetLabel}</h2>
          <button
            type="button"
            aria-label="关闭迁移窗口"
            disabled={submitting}
            onClick={onClose}
          >
            <Icon name="close" size={14} />
          </button>
        </header>

        <div className="transfer-meta">
          <span>移动而非复制</span>
          <span className="transfer-dot">·</span>
          <span>保留原日期 {day}</span>
          {targetKind === "idea" && (
            <>
              <span className="transfer-dot">·</span>
              <span>进入待实现想法</span>
            </>
          )}
        </div>

        {removedExternally ? (
          <div className="transfer-alert">
            这条记录已在另一端移除，无法继续迁移。请关闭窗口查看最新列表。
          </div>
        ) : changedExternally ? (
          <div className="transfer-alert">
            <span>另一台设备刚更新了这条原文，请先载入最新内容再重新选段。</span>
            <button type="button" onClick={onReloadLatest}>
              载入最新原文
            </button>
          </div>
        ) : null}

        <div className="transfer-picker">
          <div className="transfer-picker-head">
            <small>在下方原文里拖选一段文字可仅移动选段；不选则移动整条。</small>
            {hasSelection && (
              <button
                type="button"
                className="ghost"
                onClick={clearSelection}
              >
                清除选区
              </button>
            )}
          </div>
          <textarea
            ref={areaRef}
            className="transfer-source"
            readOnly
            value={body}
            aria-label="选择要移动的正文范围"
            onSelect={syncSelection}
            onMouseUp={syncSelection}
            onKeyUp={syncSelection}
          />
        </div>

        <div className="transfer-summary">
          {selectionBlank ? (
            <p className="transfer-warn">当前选区只有空白字符，请重新选择有效文字。</p>
          ) : tooLong ? (
            <p className="transfer-warn">
              当前内容共 {payloadUnits.toLocaleString("zh-CN")} 字符，超过想法暂存单条上限（100,000），请拖选更短的一段。
            </p>
          ) : hasSelection ? (
            <>
              <div className="transfer-summary-head">
                <strong>移动选段（{selectedText.length} 字符）→ {targetLabel}</strong>
                <small>
                  {removesWholeSource
                    ? "选区已覆盖全部正文，移动后原条目会从当前列表移除。"
                    : "未选中的其余文字会留在原条目中。"}
                </small>
              </div>
              <blockquote className="transfer-preview">
                {selectedText.length > 260
                  ? selectedText.slice(0, 260) + "…"
                  : selectedText}
              </blockquote>
            </>
          ) : (
            <div className="transfer-summary-head">
              <strong>移动整条（{body.length} 字符）→ {targetLabel}</strong>
              <small>整条移动后，原条目将从当前列表移除，并在 {day} 生成新记录。</small>
            </div>
          )}
        </div>

        {error && <p className="inline-error">{error}</p>}

        <div className="form-actions">
          <button type="button" disabled={submitting} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="primary"
            disabled={
              submitting ||
              removedExternally ||
              changedExternally ||
              selectionBlank ||
              tooLong
            }
            onClick={() => void submit()}
          >
            {submitting
              ? "正在移动…"
              : hasSelection
                ? `移动选段至${targetKind === "raw" ? "原料" : "想法"}`
                : `移动整条至${targetKind === "raw" ? "原料" : "想法"}`}
          </button>
        </div>
      </div>
    </div>
  );
}
type ReadScale = "compact" | "comfort" | "large";
type PreviewMode = "write" | "split" | "preview";

const READ_SCALES: readonly { key: ReadScale; label: string; tip: string }[] = [
  { key: "compact", label: "小", tip: "精致阅读（15px）" },
  { key: "comfort", label: "舒", tip: "舒朗阅读（16.5px · 推荐）" },
  { key: "large", label: "大", tip: "大字畅读（18px · 类公众号）" },
];

type ArticleHeading = { index: number; level: 1 | 2 | 3; text: string };
type ArticleHighlight = { index: number; text: string; needle: string };

function analyzeArticle(body: string): {
  chars: number;
  paragraphs: number;
  readMinutes: number;
  headings: ArticleHeading[];
  highlights: ArticleHighlight[];
} {
  const chars = body.replace(/\s+/g, "").length;
  const paragraphs = body
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean).length;
  const readMinutes = Math.max(1, Math.ceil(chars / 400));
  const headings: ArticleHeading[] = [];
  const highlights: ArticleHighlight[] = [];
  const seenHighlights = new Set<string>();
  let inCode = false;

  for (const rawLine of body.split("\n")) {
    const trimmed = rawLine.trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inCode = !inCode;
      continue;
    }
    if (inCode || !trimmed) continue;
    const h = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (h) {
      const clean = h[2]
        .replace(/\*\*|__|~~|`/g, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .trim();
      if (clean) {
        headings.push({
          index: headings.length,
          level: h[1].length as 1 | 2 | 3,
          text: clean,
        });
      }
      continue;
    }
    if (highlights.length < 8) {
      const boldRe = /\*\*([^*\n]{6,140})\*\*/g;
      let m: RegExpExecArray | null;
      while ((m = boldRe.exec(trimmed)) !== null && highlights.length < 8) {
        const clean = m[1].replace(/`/g, "").trim();
        if (clean.length < 6 || seenHighlights.has(clean)) continue;
        seenHighlights.add(clean);
        highlights.push({
          index: highlights.length,
          text: clean.length > 52 ? clean.slice(0, 51) + "…" : clean,
          needle: clean,
        });
      }
    }
  }
  return { chars, paragraphs, readMinutes, headings, highlights };
}

export function Documents({ kind, domainId, initialNote }: { initialNote?: string; kind: "note" | "thought" | "monthly"; domainId?: string }) {
  const scope = domainId ? kind + ":" + domainId : kind;
  const newDraftKey = scope + ":new";
  const { entities } = useEntities("document");
  const { entities: domains } = useEntities("domain");
  const [selected, setSelected] = usePreference<string | undefined>(
    "selected-doc-" + scope,
    undefined,
  );
  const [search, setSearch] = useState("");
  const [editing, setEditing] = usePreference(
    "document-editing-" + scope,
    false,
  );
  // Notes use the monthly reader but retain the domain-aware note editor.
  const editorial = kind !== "note" || !editing;
  const [newMode, setNewMode] = usePreference("document-new-" + scope, false);
  const [readScale, setReadScale] = usePreference<ReadScale>(
    "doc-read-scale",
    "comfort",
  );
  const [indexHidden, setIndexHidden] = usePreference(
    "doc-index-hidden-" + kind,
    false,
  );
  const [railHidden, setRailHidden] = usePreference("doc-rail-hidden", false);
  const [previewMode, setPreviewMode] = useState<PreviewMode>("write");
  const [copied, setCopied] = useState(false);
  const [persistenceError, setPersistenceError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [paneWidth, setPaneWidth] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [peekingId, setPeekingId] = useState<string>();
  const stageRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const markdownImport = useMarkdownNoteImport((ids) => {
    setSearch("");
    if (ids.length === 1 && !persistenceError) open({ id: ids[0] });
  }, domainId);

  useEffect(() => {
    const node = stageRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const host = (node.closest(".workspace-pane") as HTMLElement | null) ?? node;
    const syncWidth = (w: number) => setPaneWidth(Math.round(w));
    syncWidth(host.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? host.getBoundingClientRect().width;
      syncWidth(w);
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  const narrowPane = paneWidth > 0 && paneWidth <= 820;
  const collapseIndex =
    (editorial && editing) ||
    narrowPane ||
    (editorial && !editing && indexHidden);
  const focusEditor = editing && collapseIndex;
  const canSplitPreview = editorial && editing && (paneWidth === 0 || paneWidth >= 960);
  const activePreview: PreviewMode = !editing
    ? "write"
    : previewMode === "split" && !canSplitPreview
      ? "preview"
      : previewMode;

  useEffect(() => {
    if (!collapseIndex) {
      setDrawerOpen(false);
      setPeekingId(undefined);
    }
  }, [collapseIndex]);

  useEffect(() => {
    if (!editing) setPreviewMode("write");
  }, [editing]);

  useEffect(() => {
    if (!drawerOpen) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (peekingId) setPeekingId(undefined);
      else setDrawerOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen, peekingId]);
  const allDocuments = useMemo(() => entities
    .filter((e) => e.data.kind === kind && (!domainId || e.data.domainId === domainId))
    .sort((a, b) => (domainId ? str(b, "day").localeCompare(str(a, "day")) : 0) ||
      b.updatedAt.localeCompare(a.updatedAt)), [entities, kind, domainId]);
  const matches = useDocumentSearch(entities, search);
  const list = search ? allDocuments.filter((e) => matches?.has(e.id)) : allDocuments;
  const current = allDocuments.find((e) => e.id === selected) ??
    (editing && !newMode && selected ? undefined : allDocuments[0]);
  const editedId = editing && !newMode ? selected ?? current?.id : current?.id;
  const draftKey = newMode || !editedId ? newDraftKey : kind + ":" + editedId;
  const savedDraft = useDocumentDraft(draftKey);
  const dirty = savedDraft && (!savedDraft.base ||
    Object.keys(fieldPatch(savedDraft.base.data, savedDraft.data)).length > 0);
  const draft = dirty || newMode ? savedDraft?.data ?? {} : current?.data ?? {};
  const hasConflict = !newMode && Boolean(savedDraft?.base && current &&
    hasFieldConflict(savedDraft.base.data, current.data, fieldPatch(savedDraft.base.data, draft)));
  const unknownBase = !newMode && Boolean(savedDraft && !savedDraft.base);
  const canSave = newMode || Boolean(current && !hasConflict && !unknownBase);
  const anotherDraft = editing && !dirty ? anotherDocumentDraft(draftKey) : undefined;
  function persist(key: string, data: Data, original: Pick<Entity, "version" | "data"> | null | undefined) {
    setPersistenceError(!writeDocumentDraft(key, { data, base: original }));
  }
  function setDraft(data: Data) {
    persist(draftKey, data, dirty ? savedDraft?.base : newMode ? null : current &&
      { version: current.version, data: current.data });
  }
  useEffect(() => {
    if (initialNote && domainId) open({ id: initialNote });
  }, [initialNote, domainId]);
  function open(e: Pick<Entity, "id">) {
    setSelected(e.id);
    setEditing(false);
    setNewMode(false);
    setDrawerOpen(false);
    setPeekingId(undefined);
    mobileDetail.openDetail();
  }
  function create(review = false) {
    if (!readDocumentDraft(newDraftKey))
      persist(newDraftKey, {
        title: kind === "monthly" ? monthNow() + " · 月报" : review ? today() + " · 复盘" : "",
        ...(domainId ? { domainId, source: review ? "original" : "unknown" } : {}),
        body: "",
        kind,
        day: today(),
        ...(kind === "monthly" ? { month: monthNow() } : {}),
      }, null);
    setNewMode(true);
    setEditing(true);
    setDrawerOpen(false);
    setPeekingId(undefined);
    mobileDetail.openDetail();
  }
  function returnToReading() {
    if (domainId && newMode && !draft.body && (!draft.title || draft.title === draft.day + " · 复盘"))
      clearDocumentDraft(newDraftKey);
    setEditing(false);
  }
  function edit() {
    if (!current) return;
    setSelected(current.id);
    setNewMode(false);
    setEditing(true);
    setDrawerOpen(false);
    setPeekingId(undefined);
  }
  async function save() {
    if (saving || !canSave) return;
    if (!String(draft.title ?? "").trim()) throw new Error("请填写标题");
    const data: Data = { ...draft, kind };
    if (domainId && newMode) data.domainId = domainId;
    if (kind !== "note") {
      delete data.source;
      delete data.domainId;
      delete data.activityId;
    }
    setSaving(true);
    try {
      const id = newMode
        ? await put("document", data)
        : await saveEdit("document", current!.id, savedDraft?.base?.data ?? current!.data, data);
      if (readDocumentDraft(draftKey) !== savedDraft) return;
      clearDocumentDraft(draftKey);
      setSelected(id);
      setEditing(false);
      setNewMode(false);
    } finally {
      setSaving(false);
    }
  }
  const title =
    kind === "thought" ? "个人思考" : kind === "monthly" ? "月报" : "资料笔记";
  const indexTitle = kind === "monthly" ? "往期月报" : "全部文章";
  const peeking = peekingId
    ? allDocuments.find((e) => e.id === peekingId)
    : undefined;
  const draftWordCount = String(draft.body ?? "").trim().length;
  const mobileDetail = useMobileDetail(
    editing
      ? newMode
        ? kind === "monthly"
          ? "写月报"
          : "新建文章"
        : "编辑文章"
      : str(current, "title", title),
  );
  const showHeading = mobileDetail.showList && !focusEditor;
  const canImportMarkdown = kind === "note";
  const markdownImportButton = (
    <button type="button" disabled={markdownImport.busy} onClick={markdownImport.pick}>
      {markdownImport.busy ? "正在导入…" : "导入 Markdown"}
    </button>
  );
  function renderArticleList(forDrawer = false) {
    return (
      <>
        <input
          className="search-field"
          aria-label="搜索文章"
          placeholder="搜索标题或正文…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="article-list" aria-busy={Boolean(search && !matches)}>
          {!list.length && (
            <Empty
              text={
                search
                  ? matches ? "没有找到相关文章，试试其他关键词" : "正在搜索文章…"
                  : domainId ? "文章会按记录日期排列在这里" : "文章会按最近修改排列在这里"
              }
            />
          )}
          {list.map((e) => (
            <button
              key={e.id}
              className={current?.id === e.id && !newMode ? "selected" : ""}
              aria-current={current?.id === e.id && !newMode ? "true" : undefined}
              onClick={() => {
                if (forDrawer && editing) {
                  setPeekingId(e.id);
                } else {
                  open(e);
                }
              }}
            >
              <strong>{str(e, "title")}</strong>
              <p>
                {str(e, "body")
                  .replace(/[#*`>\-]/g, "")
                  .slice(0, 90)}
              </p>
              <small>
                {str(e, kind === "monthly" ? "month" : "day")}
                {kind === "note" && e.data.domainId
                  ? " · " +
                    str(
                      domains.find((d) => d.id === e.data.domainId),
                      "name",
                    )
                  : ""}
              </small>
            </button>
          ))}
        </div>
      </>
    );
  }
  const currentBody = str(current, "body");
  const draftBody = String(draft.body ?? "");
  const previewTitle = String(draft.title ?? "").trim();
  const analysis = useMemo(
    () => analyzeArticle(editing ? draftBody : currentBody),
    [editing, draftBody, currentBody],
  );
  const currentIdx = current ? allDocuments.findIndex((e) => e.id === current.id) : -1;
  const prevDoc = currentIdx > 0 ? allDocuments[currentIdx - 1] : undefined;
  const nextDoc =
    currentIdx >= 0 && currentIdx < allDocuments.length - 1
      ? allDocuments[currentIdx + 1]
      : undefined;

  const canShowRail =
    editorial &&
    !editing &&
    Boolean(current) &&
    !narrowPane &&
    (paneWidth === 0 || (collapseIndex ? paneWidth >= 860 : paneWidth >= 1080));
  const showRail = canShowRail && !railHidden;

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [current?.id, editing]);

  function flashNode(target: Element | null | undefined) {
    if (!(target instanceof HTMLElement)) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.classList.remove("editorial-flash");
    void target.offsetWidth;
    target.classList.add("editorial-flash");
    window.setTimeout(() => target.classList.remove("editorial-flash"), 1400);
  }

  function jumpToHeading(index: number) {
    const nodes = articleRef.current?.querySelectorAll("h1, h2, h3");
    flashNode(nodes?.[index]);
  }

  function jumpToHighlight(needle: string) {
    const strongs = articleRef.current?.querySelectorAll("strong");
    if (!strongs) return;
    for (const node of strongs) {
      const text = node.textContent?.trim() ?? "";
      if (text === needle || text.includes(needle) || needle.includes(text)) {
        flashNode(node.closest("p, li, blockquote") ?? node);
        return;
      }
    }
  }

  function applyMarkdown(action: "h2" | "bold" | "quote" | "list" | "hr") {
    const el = editorRef.current;
    const value = draftBody;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const selectedText = value.slice(start, end);
    let next = value;
    let selStart = start;
    let selEnd = end;

    if (action === "bold") {
      if (selectedText) {
        const unwrapped =
          selectedText.startsWith("**") && selectedText.endsWith("**") && selectedText.length > 4
            ? selectedText.slice(2, -2)
            : `**${selectedText}**`;
        next = value.slice(0, start) + unwrapped + value.slice(end);
        selStart = start;
        selEnd = start + unwrapped.length;
      } else {
        const insert = "**重点句**";
        next = value.slice(0, start) + insert + value.slice(end);
        selStart = start + 2;
        selEnd = start + 5;
      }
    } else if (action === "h2" || action === "quote" || action === "list") {
      const prefix = action === "h2" ? "## " : action === "quote" ? "> " : "- ";
      const lineStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
      const chunk = value.slice(lineStart, end);
      const replaced = chunk
        ? chunk
            .split("\n")
            .map((line) => (line.startsWith(prefix) ? line.slice(prefix.length) : prefix + line))
            .join("\n")
        : prefix;
      next = value.slice(0, lineStart) + replaced + value.slice(end);
      selStart = lineStart + replaced.length;
      selEnd = selStart;
    } else if (action === "hr") {
      const insert = (start > 0 && value[start - 1] !== "\n" ? "\n\n" : "\n") + "---\n\n";
      next = value.slice(0, start) + insert + value.slice(end);
      selStart = start + insert.length;
      selEnd = selStart;
    }

    setDraft({ ...draft, body: next });
    window.requestAnimationFrame(() => {
      if (!editorRef.current) return;
      editorRef.current.focus();
      editorRef.current.setSelectionRange(selStart, selEnd);
    });
  }

  const readScaleControl = editorial && (
    <div className="editorial-scale-group" role="group" aria-label="阅读字号">
      {READ_SCALES.map((item) => (
        <button
          key={item.key}
          type="button"
          title={item.tip}
          aria-pressed={readScale === item.key}
          className={readScale === item.key ? "active" : ""}
          onClick={() => setReadScale(item.key)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );

  const indexDrawerTrigger = allDocuments.length > 0 && (
    <button
      type="button"
      className={"doc-archive-btn" + (drawerOpen ? " active" : "")}
      aria-expanded={drawerOpen}
      onClick={() => {
        setPeekingId(undefined);
        setDrawerOpen((prev) => !prev);
      }}
    >
      <Icon name={kind === "monthly" ? "monthly" : "notes"} size={14} />
      <span>{indexTitle}</span>
      <small>{allDocuments.length}</small>
    </button>
  );
  async function exportMarkdown() {
    const day = today();
    setExporting(true);
    try {
      await downloadFile(`${title}-${day}.md`, "text/markdown", async (write) => {
        let chunk = "";
        for (const part of documentMarkdownParts(allDocuments, title, day)) {
          chunk += part;
          if (chunk.length >= 262_144) {
            await write(chunk);
            chunk = "";
          }
        }
        if (chunk) await write(chunk);
      });
    } finally {
      setExporting(false);
    }
  }
  return (
    <div
      ref={stageRef}
      className={
        "documents-stage" +
        (editorial ? " editorial-stage" : "") +
        (collapseIndex ? " collapsed-index" : "") +
        (focusEditor ? " focus-writing" : "")
      }
    >
      {canImportMarkdown && <input {...markdownImport.inputProps} />}
      {showHeading && domainId && (
        <div className="academy-actions">
          <AcademyToday domainId={domainId} />
          {markdownImportButton}
          {readDocumentDraft(newDraftKey) ? (
            !(editing && newMode) && <button className="primary" onClick={() => create()}>继续草稿</button>
          ) : (
            <>
              <button onClick={() => create()}>＋ 新建文章</button>
              <button className="primary" onClick={() => create(true)}>写今日复盘</button>
            </>
          )}
        </div>
      )}
      {showHeading && !domainId && (
      <Heading
        eyebrow="READ · THINK · KEEP"
        title={title}
        description={
          kind === "monthly"
            ? "把一个月的行动与感受放在一起，回看自己的方向。"
            : kind === "thought"
              ? "留一处安静的地方，把想法写完整。"
              : "在领域中积累资料，让知识有迹可循。"
        }
      >
        {canImportMarkdown && markdownImportButton}
        <button
          disabled={!allDocuments.length}
          title="把全部文章合并成一份 Markdown 复制到剪贴板，可以直接粘贴给 AI"
          onClick={() =>
            perform(
              navigator.clipboard
                .writeText(documentsMarkdown(allDocuments, title, today()))
                .then(() => setCopied(true))
                .then(() => setTimeout(() => setCopied(false), 2000)),
            )
          }
        >
          {copied ? "已复制" : "复制全部"}
        </button>
        <button
          disabled={!allDocuments.length || exporting}
          title="把全部文章合并成一份 Markdown 文件下载"
          onClick={() => perform(exportMarkdown())}
        >
          {exporting ? "正在导出…" : "导出 .md"}
        </button>
        <button className="primary" onClick={() => create()}>
          ＋ {kind === "monthly" ? "写月报" : "新建文章"}
        </button>
      </Heading>
      )}
      {canImportMarkdown && markdownImport.message && (
        <small role="status">{markdownImport.message}</small>
      )}
      <div
        className={
          "columns reader documents" +
          (editorial ? " editorial-docs" : "") +
          (collapseIndex ? " single-pane" : "")
        }
      >
        {mobileDetail.showList && !collapseIndex && (
        <Panel
          className="document-index"
          title={indexTitle}
          aside={
            <div className="document-index-aside">
              <small>{list.length} 篇</small>
              {editorial && !narrowPane && (
                <button
                  type="button"
                  className="ghost doc-index-fold"
                  title="收起左侧列表，扩大阅读视野"
                  aria-label="收起文章列表"
                  onClick={() => setIndexHidden(true)}
                >
                  <Icon name="chevron-left" size={14} />
                </button>
              )}
            </div>
          }
        >
          {renderArticleList(false)}
        </Panel>
        )}
        {mobileDetail.showDetail && (
        <Panel
          className={
            "document-paper" +
            (editorial ? ` editorial-paper scale-${readScale}` : "") +
            (focusEditor ? " writing-focus" : "") +
            (editorial && editing && activePreview === "split" ? " split-preview" : "")
          }
          title={
            editing
              ? newMode
                ? kind === "monthly"
                  ? "写月报"
                  : kind === "thought"
                    ? "写思考"
                    : "新建文章"
                : kind === "monthly"
                  ? "编辑月报"
                  : kind === "thought"
                    ? "编辑思考"
                    : "编辑文章"
              : editorial && current
                ? title
                : current
                  ? <span className="selectable-text">{str(current, "title")}</span>
                  : "选择一篇文章"
          }
          aside={
            <div className="document-paper-actions">
              {canImportMarkdown && !showHeading && markdownImportButton}
              {collapseIndex && indexDrawerTrigger}
              {editorial && !editing && indexHidden && !narrowPane && (
                <button
                  type="button"
                  className="ghost"
                  title="固定显示左侧文章列表"
                  onClick={() => setIndexHidden(false)}
                >
                  展开列表
                </button>
              )}
              {editorial && current && !editing && readScaleControl}
              {canShowRail && (
                <button
                  type="button"
                  className={"ghost doc-rail-toggle" + (showRail ? " active" : "")}
                  title={showRail ? "隐藏伴读大纲栏" : "展开伴读大纲栏"}
                  onClick={() => setRailHidden(!railHidden)}
                >
                  <Icon name="list" size={14} />
                  <span>大纲</span>
                </button>
              )}
              {(focusEditor || (editing && !editorial)) && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen(false);
                      setPeekingId(undefined);
                      returnToReading();
                    }}
                  >
                    返回阅读
                  </button>
                  <button
                    type="button"
                    className="primary"
                    disabled={saving || !canSave}
                    onClick={() => perform(save())}
                  >
                    保存文章
                  </button>
                </>
              )}
              {current && !editing && <button onClick={edit}>编辑</button>}
              {current && !editing && (
                <button
                  onClick={() => {
                    const file = new Blob([str(current, "body")], {
                      type: "text/markdown",
                    });
                    const link = document.createElement("a");
                    link.href = URL.createObjectURL(file);
                    link.download = str(current, "title") + ".md";
                    link.click();
                    URL.revokeObjectURL(link.href);
                  }}
                >
                  导出
                </button>
              )}
              {current && !editing && (
                <button
                  className="muted"
                  onClick={() => perform(remove(current))}
                >
                  移入回收站
                </button>
              )}
            </div>
          }
        >
          {editing ? (
            editorial ? (
              <div className="editorial-edit-shell">
                <div className="editorial-toolbar">
                  <div className="editorial-fmt-group" role="group" aria-label="Markdown 格式">
                    <button type="button" title="插入二级小标题" onClick={() => applyMarkdown("h2")}>
                      H2
                    </button>
                    <button type="button" title="加粗选中文字 (⌘B)" onClick={() => applyMarkdown("bold")}>
                      <strong>B</strong>
                    </button>
                    <button type="button" title="引用段落" onClick={() => applyMarkdown("quote")}>
                      引用
                    </button>
                    <button type="button" title="无序列表" onClick={() => applyMarkdown("list")}>
                      列表
                    </button>
                    <button type="button" title="插入分割线" onClick={() => applyMarkdown("hr")}>
                      分割线
                    </button>
                  </div>
                  <div className="editorial-toolbar-right">
                    {readScaleControl}
                    {canSplitPreview ? (
                      <button
                        type="button"
                        className={"editorial-preview-btn" + (activePreview === "split" ? " active" : "")}
                        onClick={() =>
                          setPreviewMode((prev) => (prev === "split" ? "write" : "split"))
                        }
                      >
                        <Icon name="eye" size={14} />
                        <span>{activePreview === "split" ? "退出对照" : "对照预览"}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={"editorial-preview-btn" + (activePreview === "preview" ? " active" : "")}
                        onClick={() =>
                          setPreviewMode((prev) => (prev === "preview" ? "write" : "preview"))
                        }
                      >
                        <Icon name="eye" size={14} />
                        <span>{activePreview === "preview" ? "继续写作" : "阅读预览"}</span>
                      </button>
                    )}
                  </div>
                </div>
                {(hasConflict || unknownBase || (!newMode && !current)) && (
                  <div role="status" className="editor-hint editorial-alert-box">
                    {!current ? "这条记录已被移除，仍可复制草稿。"
                      : unknownBase ? "这是旧版草稿，请先对照当前版本。"
                        : "另一台设备修改了相同字段，请先对照当前版本。"}
                    {current && (
                      <details>
                        <summary>查看当前同步版本</summary>
                        <strong className="selectable-text">{str(current, "title")}</strong>
                        <pre className="editor-current-version selectable-text">{str(current, "body")}</pre>
                        <button onClick={() => persist(draftKey,
                          savedDraft?.base
                            ? applyPatch(current.data, fieldPatch(savedDraft.base.data, draft))
                            : { ...current.data, ...draft },
                          { version: current.version, data: current.data })}>
                          保留草稿修改，从当前版本继续
                        </button>
                      </details>
                    )}
                  </div>
                )}
                {anotherDraft && (
                  <button
                    className="editorial-recover-btn"
                    onClick={() => persist(draftKey, anotherDraft.data, anotherDraft.base)}
                  >
                    恢复其他窗口的草稿
                  </button>
                )}
                <div
                  className={
                    "editorial-edit-workspace" +
                    (activePreview === "split" ? " is-split" : "")
                  }
                >
                  {activePreview !== "preview" && (
                    <div className="editorial-edit-pane">
                      <div className="editorial-edit-inner">
                        <input
                          aria-label="文章标题"
                          placeholder={kind === "monthly" ? "例如：2026-11 · 月报" : "给这篇思考起个标题…"}
                          className="article-title editorial-title-input"
                          value={String(draft.title ?? "")}
                          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                        />
                        <div className="document-metadata editorial-edit-meta">
                          <input
                            aria-label={kind === "monthly" ? "文章月份" : "文章日期"}
                            type={kind === "monthly" ? "month" : "date"}
                            value={String(
                              draft[kind === "monthly" ? "month" : "day"] ?? "",
                            )}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                [kind === "monthly" ? "month" : "day"]: e.target.value,
                              })
                            }
                          />
                          <span className="doc-meta-sep">·</span>
                          <span className="doc-meta-hint">支持 Markdown · 草稿自动保存</span>
                          <span className="doc-meta-count mono">
                            {analysis.chars} 字 · 约 {analysis.readMinutes} 分钟
                          </span>
                        </div>
                        <textarea
                          ref={editorRef}
                          placeholder="从这里开始写… 选中文字点上方 B 或按 ⌘B 可加粗重点句"
                          className="markdown-editor frameless editorial-editor"
                          aria-label="文章正文"
                          value={draftBody}
                          onKeyDown={(event) => {
                            if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "b") {
                              event.preventDefault();
                              applyMarkdown("bold");
                            } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
                              event.preventDefault();
                              if (canSave && !saving) perform(save());
                            }
                          }}
                          onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                        />
                      </div>
                    </div>
                  )}
                  {activePreview !== "write" && (
                    <div className="editorial-preview-pane" aria-label="实时排版预览">
                      <div className="editorial-sheet editorial-preview-sheet">
                        <h1 className="editorial-hero-title">
                          {previewTitle ? (
                            <span className="selectable-text">{previewTitle}</span>
                          ) : "未命名文章"}
                        </h1>
                        <div className="editorial-hero-meta">
                          <span className="editorial-preview-badge">实时阅读效果</span>
                          <span className="mono">
                            {String(draft[kind === "monthly" ? "month" : "day"] ?? "")}
                          </span>
                          <span>·</span>
                          <span>{analysis.chars} 字</span>
                          <span>·</span>
                          <span>约 {analysis.readMinutes} 分钟阅读</span>
                        </div>
                        <article className={"prose editorial-prose" + (draftBody.trim() ? " selectable-text" : "")}>
                          {draftBody.trim() ? (
                            <Markdown>{draftBody}</Markdown>
                          ) : (
                            <p className="editorial-preview-empty">在左侧输入文字，这里会同步呈现最终的阅读排版。</p>
                          )}
                        </article>
                      </div>
                    </div>
                  )}
                </div>
                {persistenceError && (
                  <div className="doc-persist-alert" role="alert">
                    草稿无法写入本机存储，请先保存文章或复制正文。
                  </div>
                )}
              </div>
            ) : (
              <>
                {(hasConflict || unknownBase || (!newMode && !current)) && (
                  <div role="status" className="editor-hint">
                    {!current ? "这条记录已被移除，仍可复制草稿。"
                      : unknownBase ? "这是旧版草稿，请先对照当前版本。"
                        : "另一台设备修改了相同字段，请先对照当前版本。"}
                    {current && (
                      <details>
                        <summary>查看当前同步版本</summary>
                        <strong className="selectable-text">{str(current, "title")}</strong>
                        <pre className="editor-current-version selectable-text">{str(current, "body")}</pre>
                        <button onClick={() => persist(draftKey,
                          savedDraft?.base
                            ? applyPatch(current.data, fieldPatch(savedDraft.base.data, draft))
                            : { ...current.data, ...draft },
                          { version: current.version, data: current.data })}>
                          保留草稿修改，从当前版本继续
                        </button>
                      </details>
                    )}
                  </div>
                )}
                {anotherDraft && (
                  <button onClick={() => persist(draftKey, anotherDraft.data, anotherDraft.base)}>
                    恢复其他窗口的草稿
                  </button>
                )}
                <input
                  aria-label="文章标题"
                  placeholder="文章标题"
                  className="article-title"
                  value={String(draft.title ?? "")}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                />
                <div className="document-metadata">
                  <input
                    aria-label="文章日期"
                    type="date"
                    value={String(draft.day ?? "")}
                    onChange={(e) => setDraft({ ...draft, day: e.target.value })}
                  />
                  <select
                    aria-label="资料领域"
                    disabled={Boolean(domainId)}
                    value={String(draft.domainId ?? "")}
                    onChange={(e) => setDraft({ ...draft, domainId: e.target.value })}
                  >
                    <option value="">选择中科院领域</option>
                    {domains.map((e) => (
                      <option key={e.id} value={e.id}>
                        {str(e, "name")}
                      </option>
                    ))}
                  </select>
                  {draft.domainId && (
                    <select
                      aria-label="内容来源"
                      value={String(draft.source ?? "unknown")}
                      onChange={(e) => setDraft({ ...draft, source: e.target.value })}
                    >
                      <option value="unknown">来源未标注</option>
                      <option value="original">个人原创</option>
                      <option value="ai">AI 生成</option>
                      <option value="assisted">AI 辅助</option>
                      <option value="excerpt">摘录</option>
                    </select>
                  )}
                  {focusEditor && (
                    <>
                      <span className="doc-meta-sep">·</span>
                      <span className="doc-meta-hint">支持 Markdown · 草稿自动保存</span>
                      <span className="doc-meta-count mono">{draftWordCount} 字</span>
                    </>
                  )}
                </div>
                {!focusEditor && (
                  <p className="editor-hint">
                    支持 Markdown · 正文草稿自动保存在此设备
                  </p>
                )}
                <textarea
                  placeholder="从这里开始写…"
                  className={"markdown-editor" + (focusEditor ? " frameless" : "")}
                  aria-label="文章正文"
                  value={draftBody}
                  onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                />
                {persistenceError ? (
                  <div className="doc-persist-alert" role="alert">
                    草稿无法写入本机存储，请先保存文章或复制正文。
                  </div>
                ) : null}
              </>
            )
          ) : current ? (
            editorial ? (
              <div className={"editorial-read-shell" + (showRail ? " with-rail" : "")}>
                <div className="editorial-read-grid">
                  <div
                    ref={scrollRef}
                    className="editorial-scroll"
                  >
                    <div className="editorial-sheet">
                      <header className="editorial-hero">
                        <h1 className="editorial-hero-title selectable-text">{str(current, "title")}</h1>
                        <div className="editorial-hero-meta">
                          <span className="mono">
                            {str(current, kind === "monthly" ? "month" : "day")}
                          </span>
                          <span>·</span>
                          {kind === "note" && current.data.domainId && (
                            <>
                              <span>{str(domains.find(d => d.id === current.data.domainId), "name", "未分类")}</span>
                              {current.data.source === "ai" && <span className="pill">AI 生成</span>}
                              <span>·</span>
                            </>
                          )}
                          <span>{analysis.chars.toLocaleString("zh-CN")} 字</span>
                          <span>·</span>
                          <span>约 {analysis.readMinutes} 分钟阅读</span>
                        </div>
                      </header>
                      <article ref={articleRef} className="prose editorial-prose selectable-text">
                        <Markdown>{currentBody}</Markdown>
                      </article>
                      {(prevDoc || nextDoc) && (
                        <footer className="editorial-pager">
                          {nextDoc ? (
                            <button
                              type="button"
                              className="editorial-pager-btn"
                              onClick={() => open(nextDoc)}
                            >
                              <small>较早一篇</small>
                              <span>{str(nextDoc, "title")}</span>
                            </button>
                          ) : <span />}
                          {prevDoc ? (
                            <button
                              type="button"
                              className="editorial-pager-btn next"
                              onClick={() => open(prevDoc)}
                            >
                              <small>较晚一篇</small>
                              <span>{str(prevDoc, "title")}</span>
                            </button>
                          ) : <span />}
                        </footer>
                      )}
                    </div>
                  </div>
                  {showRail && (
                    <aside className="editorial-rail" aria-label="文章大纲与要点">
                      <section className="editorial-rail-block">
                        <div className="editorial-rail-head">
                          <span>本文概览</span>
                        </div>
                        <div className="editorial-rail-stats">
                          <span>{analysis.chars.toLocaleString("zh-CN")} 字</span>
                          <span>·</span>
                          <span>{analysis.paragraphs} 段</span>
                          <span>·</span>
                          <span>约 {analysis.readMinutes} 分钟</span>
                        </div>
                      </section>

                      {analysis.headings.length > 0 && (
                        <section className="editorial-rail-block">
                          <div className="editorial-rail-head">
                            <span>章节大纲</span>
                            <small className="mono">{analysis.headings.length}</small>
                          </div>
                          <div className="editorial-toc">
                            {analysis.headings.map((h) => (
                              <button
                                key={h.index}
                                type="button"
                                className={`editorial-toc-btn level-${h.level}`}
                                onClick={() => jumpToHeading(h.index)}
                              >
                                {h.text}
                              </button>
                            ))}
                          </div>
                        </section>
                      )}

                      {analysis.highlights.length > 0 && (
                        <section className="editorial-rail-block">
                          <div className="editorial-rail-head">
                            <span>文中重点句</span>
                            <small className="mono">{analysis.highlights.length}</small>
                          </div>
                          <div className="editorial-quotes">
                            {analysis.highlights.map((q) => (
                              <button
                                key={q.index}
                                type="button"
                                className="editorial-quote-btn"
                                onClick={() => jumpToHighlight(q.needle)}
                              >
                                {q.text}
                              </button>
                            ))}
                          </div>
                        </section>
                      )}

                      {analysis.headings.length === 0 && analysis.highlights.length === 0 && (
                        <section className="editorial-rail-block">
                          <div className="editorial-rail-head">
                            <span>排版小贴士</span>
                          </div>
                          <p className="editorial-rail-note">
                            编辑时使用 <code>## 小标题</code> 或 <code>**加粗重点句**</code>，右侧会自动生成大纲与金句索引。
                          </p>
                        </section>
                      )}

                      {(prevDoc || nextDoc) && (
                        <section className="editorial-rail-block editorial-rail-neighbors">
                          <div className="editorial-rail-head">
                            <span>同栏切换</span>
                          </div>
                          {prevDoc && (
                            <button
                              type="button"
                              className="editorial-toc-btn"
                              onClick={() => open(prevDoc)}
                            >
                              ↑ {str(prevDoc, "title")}
                            </button>
                          )}
                          {nextDoc && (
                            <button
                              type="button"
                              className="editorial-toc-btn"
                              onClick={() => open(nextDoc)}
                            >
                              ↓ {str(nextDoc, "title")}
                            </button>
                          )}
                        </section>
                      )}
                    </aside>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className="document-metadata">
                  <span className="mono">{str(current, "day")}</span>
                  {current.data.domainId && (
                    <span>
                      {str(
                        domains.find((d) => d.id === current.data.domainId),
                        "name",
                      )}
                    </span>
                  )}
                  {current.data.domainId && current.data.source === "ai" && (
                    <span className="pill">AI 生成</span>
                  )}
                  <span>{currentBody.length} 字</span>
                </div>
                <article className="prose selectable-text">
                  <Markdown>{currentBody}</Markdown>
                </article>
              </>
            )
          ) : (
            <div className="document-empty">
              <h3>从一篇文字开始</h3>
              <p>
                {kind === "monthly"
                  ? "写下本月的行动、收获和未解的问题。随时可点右上角回看往期月报。"
                  : "这里保存完整的文章。可以自由写作，也可以整理已有的笔记。"}
              </p>
              <button className="primary" onClick={() => create()}>
                <Icon name="plus" size={15} />
                {kind === "monthly" ? "开始写月报" : "开始写作"}
              </button>
            </div>
          )}
        </Panel>
        )}
      </div>
      {collapseIndex && drawerOpen && (
        <div
          className="doc-drawer-layer"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setDrawerOpen(false);
              setPeekingId(undefined);
            }
          }}
        >
          <aside
            className="doc-drawer"
            role="dialog"
            aria-label={indexTitle}
          >
            <header className="doc-drawer-head">
              {peeking ? (
                <>
                  <button
                    type="button"
                    className="ghost doc-drawer-back"
                    onClick={() => setPeekingId(undefined)}
                  >
                    <Icon name="chevron-left" size={14} />
                    <span>{indexTitle}</span>
                  </button>
                  <div className="doc-drawer-head-actions">
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => open(peeking)}
                    >
                      切到此篇
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      aria-label="关闭目录"
                      onClick={() => {
                        setDrawerOpen(false);
                        setPeekingId(undefined);
                      }}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="doc-drawer-title">
                    <strong>{indexTitle}</strong>
                    <small>{list.length} 篇</small>
                  </div>
                  <button
                    type="button"
                    className="ghost"
                    aria-label="关闭目录"
                    onClick={() => setDrawerOpen(false)}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </>
              )}
            </header>
            {peeking ? (
              <div className="doc-drawer-peek">
                <div className="doc-drawer-peek-head">
                  <h3 className="selectable-text">{str(peeking, "title")}</h3>
                  <small className="mono">
                    {str(peeking, kind === "monthly" ? "month" : "day")} · {str(peeking, "body").length} 字
                  </small>
                </div>
                <article className="prose doc-drawer-prose selectable-text">
                  <Markdown>{str(peeking, "body")}</Markdown>
                </article>
              </div>
            ) : (
              <div className="doc-drawer-body">
                {editing && (
                  <p className="doc-drawer-tip">
                    点选可原地查阅往期参考，不会打断当前草稿。
                  </p>
                )}
                {renderArticleList(true)}
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
