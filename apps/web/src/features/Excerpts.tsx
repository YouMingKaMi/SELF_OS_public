import React, { useMemo, useRef, useState } from "react";
import {
  put,
  remove,
  saveEdit,
  useEntities,
  type Data,
  type Entity,
} from "../data/entities.ts";
import { Empty, Heading, Panel, perform, today } from "../ui/shared.tsx";
import "./excerpts.css";

type Excerpt = Entity<"excerpt">;

interface BookGroup {
  key: string;
  label: string;
  author?: string;
  count: number;
  latest: string;
}

function parseTags(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\s,，、#]+/)) {
    const clean = part.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function sortExcerpts(rows: Excerpt[]): Excerpt[] {
  return [...rows].sort((a, b) => {
    const da = a.data.day ?? a.updatedAt.slice(0, 10);
    const db = b.data.day ?? b.updatedAt.slice(0, 10);
    if (da !== db) return db.localeCompare(da);
    if (a.updatedAt !== b.updatedAt) return b.updatedAt.localeCompare(a.updatedAt);
    return a.id.localeCompare(b.id);
  });
}

function formatCopyText(item: Excerpt): string {
  const lines = [item.data.text.trim()];
  const attribution = [
    item.data.source?.trim() ? `《${item.data.source.trim()}》` : "",
    item.data.author?.trim() ?? "",
    item.data.location?.trim() ?? "",
  ]
    .filter(Boolean)
    .join(" · ");
  if (attribution) lines.push(`—— ${attribution}`);
  if (item.data.thought?.trim()) lines.push(`\n批注：${item.data.thought.trim()}`);
  return lines.join("\n");
}

function normalizeBookKey(source?: string): string {
  const clean = source?.trim();
  return clean ? clean : "__untitled__";
}

export function Excerpts() {
  const { entities } = useEntities("excerpt");
  const sorted = useMemo(() => sortExcerpts(entities), [entities]);

  // Quick capture state
  const [text, setText] = useState("");
  const [source, setSource] = useState("");
  const [author, setAuthor] = useState("");
  const [location, setLocation] = useState("");
  const [thought, setThought] = useState("");
  const [tagsRaw, setTagsRaw] = useState("");
  const [starred, setStarred] = useState(false);
  const [showThoughtInput, setShowThoughtInput] = useState(false);
  const [saving, setSaving] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  // Filters & view state
  const [search, setSearch] = useState("");
  const [onlyStarred, setOnlyStarred] = useState(false);
  const [bookFilter, setBookFilter] = useState<string>("all");
  const [tagFilter, setTagFilter] = useState<string>("");
  const [strollId, setStrollId] = useState<string | null>(null);

  // Inline edit / delete / copy state
  const [editing, setEditing] = useState<Excerpt | null>(null);
  const [editText, setEditText] = useState("");
  const [editSource, setEditSource] = useState("");
  const [editAuthor, setEditAuthor] = useState("");
  const [editLocation, setEditLocation] = useState("");
  const [editThought, setEditThought] = useState("");
  const [editTags, setEditTags] = useState("");
  const [editDay, setEditDay] = useState("");
  const [editStarred, setEditStarred] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const books = useMemo<BookGroup[]>(() => {
    const map = new Map<string, BookGroup>();
    for (const item of sorted) {
      const key = normalizeBookKey(item.data.source);
      const label = key === "__untitled__" ? "未署书名" : key;
      const existing = map.get(key);
      const stamp = item.data.day ?? item.updatedAt.slice(0, 10);
      if (existing) {
        existing.count += 1;
        if (!existing.author && item.data.author?.trim()) {
          existing.author = item.data.author.trim();
        }
      } else {
        map.set(key, {
          key,
          label,
          author: item.data.author?.trim() || undefined,
          count: 1,
          latest: stamp,
        });
      }
    }
    return [...map.values()].sort((a, b) => {
      if (a.key === "__untitled__") return 1;
      if (b.key === "__untitled__") return -1;
      if (b.latest !== a.latest) return b.latest.localeCompare(a.latest);
      return b.count - a.count;
    });
  }, [sorted]);

  const recentBooks = useMemo(
    () => books.filter((b) => b.key !== "__untitled__").slice(0, 6),
    [books],
  );

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of sorted) {
      for (const t of item.data.tags ?? []) {
        counts.set(t, (counts.get(t) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name, count]) => ({ name, count }));
  }, [sorted]);

  const starredCount = useMemo(
    () => sorted.filter((item) => item.data.starred).length,
    [sorted],
  );

  const query = search.trim().toLowerCase();
  const visible = useMemo(() => {
    return sorted.filter((item) => {
      if (onlyStarred && !item.data.starred) return false;
      if (bookFilter !== "all" && normalizeBookKey(item.data.source) !== bookFilter) {
        return false;
      }
      if (tagFilter && !(item.data.tags ?? []).includes(tagFilter)) return false;
      if (!query) return true;
      return [
        item.data.text,
        item.data.source,
        item.data.author,
        item.data.location,
        item.data.thought,
        ...(item.data.tags ?? []),
      ].some((field) => field?.toLowerCase().includes(query));
    });
  }, [sorted, onlyStarred, bookFilter, tagFilter, query]);

  const strollItem = useMemo(
    () => (strollId ? sorted.find((e) => e.id === strollId) ?? null : null),
    [sorted, strollId],
  );

  function pickRandom() {
    if (sorted.length === 0) return;
    if (sorted.length === 1) {
      setStrollId(sorted[0].id);
      return;
    }
    const pool = sorted.filter((e) => e.id !== strollId);
    const next = pool[Math.floor(Math.random() * pool.length)];
    setStrollId(next.id);
  }

  async function submitNew(e?: React.FormEvent) {
    e?.preventDefault();
    const cleanText = text.trim();
    if (!cleanText || saving) return;
    setSaving(true);
    try {
      const payload: Data = {
        text: cleanText,
        day: today(),
        starred,
      };
      if (source.trim()) payload.source = source.trim();
      if (author.trim()) payload.author = author.trim();
      if (location.trim()) payload.location = location.trim();
      if (thought.trim()) payload.thought = thought.trim();
      const parsedTags = parseTags(tagsRaw);
      if (parsedTags.length) payload.tags = parsedTags;
      await perform(put("excerpt", payload));
      setText("");
      setLocation("");
      setThought("");
      setStarred(false);
      // Keep source & author populated when the user is reading the same book!
    } finally {
      setSaving(false);
    }
  }

  function startEdit(item: Excerpt) {
    setEditing(item);
    setEditText(item.data.text);
    setEditSource(item.data.source ?? "");
    setEditAuthor(item.data.author ?? "");
    setEditLocation(item.data.location ?? "");
    setEditThought(item.data.thought ?? "");
    setEditTags((item.data.tags ?? []).join(" "));
    setEditDay(item.data.day ?? item.updatedAt.slice(0, 10));
    setEditStarred(Boolean(item.data.starred));
    setConfirmDeleteId(null);
  }

  async function saveEdited(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const cleanText = editText.trim();
    if (!cleanText) return;
    const next: Data = {
      text: cleanText,
      source: editSource.trim() || null,
      author: editAuthor.trim() || null,
      location: editLocation.trim() || null,
      thought: editThought.trim() || null,
      tags: parseTags(editTags),
      starred: editStarred,
      day: editDay.trim() || null,
    };
    await perform(saveEdit("excerpt", editing.id, editing.data, next));
    setEditing(null);
  }

  async function toggleStar(item: Excerpt) {
    await perform(
      saveEdit("excerpt", item.id, item.data, {
        ...item.data,
        starred: !item.data.starred,
      }),
    );
  }

  async function handleCopy(item: Excerpt) {
    try {
      await navigator.clipboard.writeText(formatCopyText(item));
      setCopiedId(item.id);
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === item.id ? null : cur));
      }, 1500);
    } catch {
      // Clipboard unavailable in restricted contexts.
    }
  }

  async function handleDelete(item: Excerpt) {
    await perform(remove(item));
    setConfirmDeleteId(null);
    if (strollId === item.id) setStrollId(null);
    if (editing?.id === item.id) setEditing(null);
  }

  const hasActiveFilter =
    onlyStarred || bookFilter !== "all" || Boolean(tagFilter) || Boolean(query);

  return (
    <div className="excerpts-page">
      <Heading
        eyebrow="BOOK EXCERPTS"
        title="书摘金句"
        description={`已收录 ${sorted.length} 句${books.filter((b) => b.key !== "__untitled__").length ? ` · ${books.filter((b) => b.key !== "__untitled__").length} 本书` : ""}`}
      >
        {sorted.length > 0 && (
          <button type="button" onClick={pickRandom}>
            {strollItem ? "再抽一句" : "随机重温"}
          </button>
        )}
        <button
          type="button"
          className="primary"
          onClick={() => composerRef.current?.focus()}
        >
          ＋ 记一句
        </button>
      </Heading>

      {strollItem && (
        <section className="excerpt-stroll" aria-label="随机重温">
          <div className="excerpt-stroll-head">
            <span className="eyebrow">RANDOM REVISIT · 随机重温</span>
            <div className="excerpt-stroll-actions">
              <button type="button" className="muted" onClick={pickRandom}>
                换一句
              </button>
              <button
                type="button"
                className="muted"
                onClick={() => setStrollId(null)}
              >
                收起
              </button>
            </div>
          </div>
          <blockquote className="excerpt-stroll-text selectable-text">
            {strollItem.data.text}
          </blockquote>
          {strollItem.data.thought && (
            <p className="excerpt-stroll-thought">{strollItem.data.thought}</p>
          )}
          <div className="excerpt-stroll-meta">
            <span>
              {[
                strollItem.data.source ? `《${strollItem.data.source}》` : "",
                strollItem.data.author ?? "",
                strollItem.data.location ?? "",
              ]
                .filter(Boolean)
                .join(" · ") || "未署书名"}
            </span>
            <span>{strollItem.data.day ?? strollItem.updatedAt.slice(0, 10)}</span>
          </div>
        </section>
      )}

      <Panel title="速记金句" className="excerpt-composer-panel">
        <form className="excerpt-composer" onSubmit={(e) => void submitNew(e)}>
          <textarea
            ref={composerRef}
            className="excerpt-textarea"
            rows={3}
            placeholder="记下刚才触动你的一句话…（⌘ + Enter 立即保存）"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void submitNew();
              }
            }}
          />

          <div className="excerpt-meta-inputs">
            <input
              placeholder="书名 / 出处（选填）"
              value={source}
              maxLength={200}
              onChange={(e) => setSource(e.target.value)}
            />
            <input
              placeholder="作者（选填）"
              value={author}
              maxLength={120}
              onChange={(e) => setAuthor(e.target.value)}
            />
            <input
              placeholder="页码 / 章节（选填）"
              value={location}
              maxLength={120}
              onChange={(e) => setLocation(e.target.value)}
            />
            <input
              placeholder="标签，空格分隔（选填）"
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
            />
          </div>

          {recentBooks.length > 0 && (
            <div className="excerpt-recent-books">
              <span className="excerpt-recent-label">最近在读</span>
              {recentBooks.map((book) => {
                const selected = source.trim() === book.label;
                return (
                  <button
                    key={book.key}
                    type="button"
                    className={"excerpt-chip" + (selected ? " active" : "")}
                    onClick={() => {
                      if (selected) {
                        setSource("");
                        setAuthor("");
                      } else {
                        setSource(book.label);
                        if (book.author) setAuthor(book.author);
                      }
                    }}
                  >
                    《{book.label}》
                    {book.author ? ` · ${book.author}` : ""}
                  </button>
                );
              })}
            </div>
          )}

          {showThoughtInput && (
            <textarea
              className="excerpt-thought-input"
              rows={2}
              placeholder="写一句此刻的批注或联想（选填）…"
              value={thought}
              onChange={(e) => setThought(e.target.value)}
            />
          )}

          <div className="excerpt-composer-foot">
            <div className="excerpt-composer-toggles">
              <button
                type="button"
                className={"muted" + (showThoughtInput ? " active" : "")}
                onClick={() => setShowThoughtInput((v) => !v)}
              >
                {showThoughtInput ? "收起批注" : "＋ 加一句批注"}
              </button>
              <button
                type="button"
                className={"muted" + (starred ? " active" : "")}
                onClick={() => setStarred((v) => !v)}
              >
                {starred ? "★ 已星标" : "☆ 星标"}
              </button>
              {(source || author) && (
                <button
                  type="button"
                  className="muted"
                  onClick={() => {
                    setSource("");
                    setAuthor("");
                    setLocation("");
                  }}
                >
                  清空书名
                </button>
              )}
            </div>
            <button
              type="submit"
              className="primary"
              disabled={!text.trim() || saving}
            >
              {saving ? "保存中…" : "存入书摘"}
            </button>
          </div>
        </form>
      </Panel>

      <div className="excerpts-body">
        <aside className="excerpts-shelf" aria-label="书架与筛选">
          <input
            className="excerpts-search"
            type="search"
            placeholder="搜索金句、书名、作者、批注…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          <div className="segmented excerpts-star-filter">
            <button
              type="button"
              className={!onlyStarred ? "active" : ""}
              onClick={() => setOnlyStarred(false)}
            >
              全部 ({sorted.length})
            </button>
            <button
              type="button"
              className={onlyStarred ? "active" : ""}
              onClick={() => setOnlyStarred(true)}
            >
              ★ 星标 ({starredCount})
            </button>
          </div>

          {books.length > 0 && (
            <div className="shelf-section">
              <div className="shelf-heading">按书名归档</div>
              <div className="shelf-list">
                <button
                  type="button"
                  className={
                    "shelf-book" + (bookFilter === "all" ? " active" : "")
                  }
                  onClick={() => setBookFilter("all")}
                >
                  <span>全部来源</span>
                  <small>{sorted.length}</small>
                </button>
                {books.map((book) => (
                  <button
                    key={book.key}
                    type="button"
                    className={
                      "shelf-book" + (bookFilter === book.key ? " active" : "")
                    }
                    onClick={() =>
                      setBookFilter((cur) =>
                        cur === book.key ? "all" : book.key,
                      )
                    }
                  >
                    <span className="shelf-book-name">
                      {book.key === "__untitled__"
                        ? book.label
                        : `《${book.label}》`}
                    </span>
                    <small>{book.count}</small>
                  </button>
                ))}
              </div>
            </div>
          )}

          {allTags.length > 0 && (
            <div className="shelf-section">
              <div className="shelf-heading">主题标签</div>
              <div className="shelf-tags">
                {allTags.map((t) => (
                  <button
                    key={t.name}
                    type="button"
                    className={
                      "excerpt-chip" + (tagFilter === t.name ? " active" : "")
                    }
                    onClick={() =>
                      setTagFilter((cur) => (cur === t.name ? "" : t.name))
                    }
                  >
                    #{t.name} <small>{t.count}</small>
                  </button>
                ))}
              </div>
            </div>
          )}

          {hasActiveFilter && (
            <button
              type="button"
              className="muted shelf-reset"
              onClick={() => {
                setSearch("");
                setOnlyStarred(false);
                setBookFilter("all");
                setTagFilter("");
              }}
            >
              清空筛选条件
            </button>
          )}
        </aside>

        <div className="excerpts-feed">
          {visible.length === 0 ? (
            <Panel>
              <Empty
                text={
                  sorted.length === 0
                    ? "还没有记下第一句书摘。看书遇到击中你的句子，粘到上方输入框按 ⌘ + Enter 就能立刻存下来。"
                    : "没有找到符合条件的书摘，试试切换书名或换个关键词。"
                }
              />
            </Panel>
          ) : (
            visible.map((item) => {
              const isEditing = editing?.id === item.id;
              const isDeleting = confirmDeleteId === item.id;
              const attribution = [
                item.data.source?.trim() ? `《${item.data.source.trim()}》` : "",
                item.data.author?.trim() ?? "",
                item.data.location?.trim() ?? "",
              ]
                .filter(Boolean)
                .join(" · ");

              if (isEditing) {
                return (
                  <article key={item.id} className="excerpt-card editing">
                    <form
                      className="excerpt-edit-form"
                      onSubmit={(e) => void saveEdited(e)}
                    >
                      <textarea
                        className="excerpt-textarea"
                        rows={4}
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                      />
                      <div className="excerpt-meta-inputs">
                        <input
                          placeholder="书名 / 出处"
                          value={editSource}
                          maxLength={200}
                          onChange={(e) => setEditSource(e.target.value)}
                        />
                        <input
                          placeholder="作者"
                          value={editAuthor}
                          maxLength={120}
                          onChange={(e) => setEditAuthor(e.target.value)}
                        />
                        <input
                          placeholder="页码 / 章节"
                          value={editLocation}
                          maxLength={120}
                          onChange={(e) => setEditLocation(e.target.value)}
                        />
                        <input
                          placeholder="标签（空格分隔）"
                          value={editTags}
                          onChange={(e) => setEditTags(e.target.value)}
                        />
                      </div>
                      <textarea
                        className="excerpt-thought-input"
                        rows={2}
                        placeholder="我的批注 / 感想（选填）"
                        value={editThought}
                        onChange={(e) => setEditThought(e.target.value)}
                      />
                      <div className="excerpt-composer-foot">
                        <div className="excerpt-composer-toggles">
                          <input
                            type="date"
                            value={editDay}
                            onChange={(e) => setEditDay(e.target.value)}
                            aria-label="记录日期"
                          />
                          <button
                            type="button"
                            className={"muted" + (editStarred ? " active" : "")}
                            onClick={() => setEditStarred((v) => !v)}
                          >
                            {editStarred ? "★ 星标" : "☆ 未星标"}
                          </button>
                        </div>
                        <div className="excerpt-composer-toggles">
                          <button
                            type="button"
                            className="muted"
                            onClick={() => setEditing(null)}
                          >
                            取消
                          </button>
                          <button
                            type="submit"
                            className="primary"
                            disabled={!editText.trim()}
                          >
                            保存修改
                          </button>
                        </div>
                      </div>
                    </form>
                  </article>
                );
              }

              return (
                <article
                  key={item.id}
                  className={
                    "excerpt-card" + (item.data.starred ? " starred" : "")
                  }
                >
                  <div className="excerpt-card-top">
                    <span className="excerpt-mark" aria-hidden="true">
                      “
                    </span>
                    <div className="excerpt-card-actions">
                      <button
                        type="button"
                        className={
                          "excerpt-icon-btn" +
                          (item.data.starred ? " active" : "")
                        }
                        title={item.data.starred ? "取消星标" : "星标收藏"}
                        onClick={() => void toggleStar(item)}
                      >
                        {item.data.starred ? "★" : "☆"}
                      </button>
                      <button
                        type="button"
                        className="excerpt-icon-btn"
                        onClick={() => void handleCopy(item)}
                      >
                        {copiedId === item.id ? "已复制" : "复制"}
                      </button>
                      <button
                        type="button"
                        className="excerpt-icon-btn"
                        onClick={() => startEdit(item)}
                      >
                        编辑
                      </button>
                      {isDeleting ? (
                        <>
                          <button
                            type="button"
                            className="excerpt-icon-btn danger"
                            onClick={() => void handleDelete(item)}
                          >
                            确认删除
                          </button>
                          <button
                            type="button"
                            className="excerpt-icon-btn"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            取消
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="excerpt-icon-btn"
                          onClick={() => setConfirmDeleteId(item.id)}
                        >
                          删除
                        </button>
                      )}
                    </div>
                  </div>

                  <blockquote className="excerpt-quote-text selectable-text">
                    {item.data.text}
                  </blockquote>

                  {item.data.thought && (
                    <div className="excerpt-thought-box">
                      <span className="excerpt-thought-label">批注</span>
                      <p>{item.data.thought}</p>
                    </div>
                  )}

                  <footer className="excerpt-card-foot">
                    <div className="excerpt-attribution">
                      {item.data.source?.trim() ? (
                        <button
                          type="button"
                          className="excerpt-source-link"
                          onClick={() =>
                            setBookFilter(normalizeBookKey(item.data.source))
                          }
                        >
                          —— {attribution}
                        </button>
                      ) : (
                        <span className="excerpt-source-muted">
                          {attribution ? `—— ${attribution}` : "—— 未署书名"}
                        </span>
                      )}
                    </div>

                    <div className="excerpt-foot-right">
                      {(item.data.tags ?? []).map((t) => (
                        <button
                          key={t}
                          type="button"
                          className="excerpt-tag-pill"
                          onClick={() =>
                            setTagFilter((cur) => (cur === t ? "" : t))
                          }
                        >
                          #{t}
                        </button>
                      ))}
                      <time className="excerpt-date">
                        {item.data.day ?? item.updatedAt.slice(0, 10)}
                      </time>
                    </div>
                  </footer>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
