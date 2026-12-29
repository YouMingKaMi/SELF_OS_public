import React, { useMemo, useState } from "react";
import "./mobile-excerpts.css";
import { perform, today } from "../../ui/shared.tsx";
import {
  put,
  remove,
  saveEdit,
  useEntities,
  type Data,
  type Entity,
} from "../../data/entities.ts";
import {
  InkCard,
  InkEmpty,
  InkNavIcon,
  InkNavText,
  InkScreen,
  InkSearch,
  InkSegmented,
  InkSheet,
  MobileToolbar,
} from "./MobileKit.tsx";

type Excerpt = Entity<"excerpt">;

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

function bookKeyOf(source?: string): string {
  return source?.trim() || "__untitled__";
}

export function MobileExcerpts() {
  const { entities } = useEntities("excerpt");
  const sorted = useMemo(() => sortExcerpts(entities), [entities]);

  const [tab, setTab] = useState<"all" | "starred">("all");
  const [search, setSearch] = useState("");
  const [bookFilter, setBookFilter] = useState("all");
  const [strollId, setStrollId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Sheet editor (null = closed, "new" = creating, Excerpt = editing)
  const [sheet, setSheet] = useState<Excerpt | "new" | null>(null);
  const [text, setText] = useState("");
  const [source, setSource] = useState("");
  const [author, setAuthor] = useState("");
  const [location, setLocation] = useState("");
  const [thought, setThought] = useState("");
  const [tagsRaw, setTagsRaw] = useState("");
  const [starred, setStarred] = useState(false);
  const [dayVal, setDayVal] = useState(today());
  const [confirmDelete, setConfirmDelete] = useState(false);

  const books = useMemo(() => {
    const map = new Map<string, { key: string; label: string; author?: string; count: number }>();
    for (const item of sorted) {
      const key = bookKeyOf(item.data.source);
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
        if (!existing.author && item.data.author?.trim()) {
          existing.author = item.data.author.trim();
        }
      } else {
        map.set(key, {
          key,
          label: key === "__untitled__" ? "未署书名" : key,
          author: item.data.author?.trim() || undefined,
          count: 1,
        });
      }
    }
    return [...map.values()];
  }, [sorted]);

  const recentBooks = useMemo(
    () => books.filter((b) => b.key !== "__untitled__").slice(0, 6),
    [books],
  );

  const query = search.trim().toLowerCase();
  const visible = useMemo(() => {
    return sorted.filter((item) => {
      if (tab === "starred" && !item.data.starred) return false;
      if (bookFilter !== "all" && bookKeyOf(item.data.source) !== bookFilter) return false;
      if (!query) return true;
      return [
        item.data.text,
        item.data.source,
        item.data.author,
        item.data.location,
        item.data.thought,
        ...(item.data.tags ?? []),
      ].some((f) => f?.toLowerCase().includes(query));
    });
  }, [sorted, tab, bookFilter, query]);

  const strollItem = useMemo(
    () => (strollId ? sorted.find((e) => e.id === strollId) ?? null : null),
    [sorted, strollId],
  );

  function openNew() {
    setSheet("new");
    setText("");
    setSource("");
    setAuthor("");
    setLocation("");
    setThought("");
    setTagsRaw("");
    setStarred(false);
    setDayVal(today());
    setConfirmDelete(false);
    if (bookFilter !== "all" && bookFilter !== "__untitled__") {
      const b = books.find((x) => x.key === bookFilter);
      if (b) {
        setSource(b.label);
        setAuthor(b.author ?? "");
      }
    }
  }

  function openEdit(item: Excerpt) {
    setSheet(item);
    setText(item.data.text);
    setSource(item.data.source ?? "");
    setAuthor(item.data.author ?? "");
    setLocation(item.data.location ?? "");
    setThought(item.data.thought ?? "");
    setTagsRaw((item.data.tags ?? []).join(" "));
    setStarred(Boolean(item.data.starred));
    setDayVal(item.data.day ?? item.updatedAt.slice(0, 10));
    setConfirmDelete(false);
  }

  async function saveSheet(e: React.FormEvent) {
    e.preventDefault();
    const cleanText = text.trim();
    if (!cleanText || !sheet) return;
    if (sheet === "new") {
      const payload: Data = {
        text: cleanText,
        day: dayVal || today(),
        starred,
      };
      if (source.trim()) payload.source = source.trim();
      if (author.trim()) payload.author = author.trim();
      if (location.trim()) payload.location = location.trim();
      if (thought.trim()) payload.thought = thought.trim();
      const parsedTags = parseTags(tagsRaw);
      if (parsedTags.length) payload.tags = parsedTags;
      await perform(put("excerpt", payload));
    } else {
      await perform(
        saveEdit("excerpt", sheet.id, sheet.data, {
          text: cleanText,
          source: source.trim() || null,
          author: author.trim() || null,
          location: location.trim() || null,
          thought: thought.trim() || null,
          tags: parseTags(tagsRaw),
          starred,
          day: dayVal.trim() || null,
        }),
      );
    }
    setSheet(null);
  }

  function pickRandom() {
    if (sorted.length === 0) return;
    if (sorted.length === 1) {
      setStrollId(sorted[0].id);
      return;
    }
    const pool = sorted.filter((e) => e.id !== strollId);
    setStrollId(pool[Math.floor(Math.random() * pool.length)].id);
  }

  async function copyItem(item: Excerpt) {
    const attribution = [
      item.data.source?.trim() ? `《${item.data.source.trim()}》` : "",
      item.data.author?.trim() ?? "",
      item.data.location?.trim() ?? "",
    ]
      .filter(Boolean)
      .join(" · ");
    const full = [
      item.data.text.trim(),
      attribution ? `—— ${attribution}` : "",
      item.data.thought?.trim() ? `\n批注：${item.data.thought.trim()}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    try {
      await navigator.clipboard.writeText(full);
      setCopiedId(item.id);
      window.setTimeout(() => setCopiedId((c) => (c === item.id ? null : c)), 1400);
    } catch {
      // Ignore clipboard failures.
    }
  }

  return (
    <InkScreen>
      <MobileToolbar>
        {sorted.length > 0 && (
          <InkNavText
            label={strollItem ? "换一句" : "随机"}
            onClick={pickRandom}
          />
        )}
        <InkNavIcon icon="plus" label="记一句" onClick={openNew} />
      </MobileToolbar>

      <div className="m-excerpts-controls">
        <InkSearch
          value={search}
          onChange={setSearch}
          placeholder="搜索金句、书名、作者、批注…"
        />
        <InkSegmented
          value={tab}
          onChange={(v) => setTab(v as "all" | "starred")}
          options={[
            { value: "all", label: `全部 (${sorted.length})` },
            {
              value: "starred",
              label: `★ 星标 (${sorted.filter((x) => x.data.starred).length})`,
            },
          ]}
        />
        {books.length > 1 && (
          <div className="m-excerpts-books">
            <button
              type="button"
              className={"m-excerpts-pill" + (bookFilter === "all" ? " active" : "")}
              onClick={() => setBookFilter("all")}
            >
              全部书目
            </button>
            {books.map((b) => (
              <button
                key={b.key}
                type="button"
                className={"m-excerpts-pill" + (bookFilter === b.key ? " active" : "")}
                onClick={() => setBookFilter((c) => (c === b.key ? "all" : b.key))}
              >
                {b.key === "__untitled__" ? b.label : `《${b.label}》`} ({b.count})
              </button>
            ))}
          </div>
        )}
      </div>

      {strollItem && (
        <InkCard className="m-excerpts-stroll">
          <div className="m-excerpts-stroll-head">
            <span>随机重温</span>
            <button type="button" onClick={() => setStrollId(null)}>
              收起
            </button>
          </div>
          <blockquote className="m-excerpts-quote selectable-text">{strollItem.data.text}</blockquote>
          {strollItem.data.thought && (
            <p className="m-excerpts-thought selectable-text">{strollItem.data.thought}</p>
          )}
          <div className="m-excerpts-meta">
            <span className="selectable-text">
              {[
                strollItem.data.source ? `《${strollItem.data.source}》` : "",
                strollItem.data.author ?? "",
              ]
                .filter(Boolean)
                .join(" · ") || "未署书名"}
            </span>
            <button type="button" onClick={pickRandom}>
              再抽一句
            </button>
          </div>
        </InkCard>
      )}

      {visible.length === 0 ? (
        <InkEmpty
          text={
            sorted.length === 0
              ? "还没有记下书摘金句，点右上角「＋ 记一句」随手存下来。"
              : "没有找到匹配的金句，换个筛选或关键词试试。"
          }
        />
      ) : (
        <div className="m-excerpts-list">
          {visible.map((item) => {
            const attribution = [
              item.data.source?.trim() ? `《${item.data.source.trim()}》` : "",
              item.data.author?.trim() ?? "",
              item.data.location?.trim() ?? "",
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <InkCard
                key={item.id}
                className={"m-excerpts-card" + (item.data.starred ? " starred" : "")}
              >
                <blockquote className="m-excerpts-quote selectable-text">{item.data.text}</blockquote>
                {item.data.thought && (
                  <p className="m-excerpts-thought selectable-text">{item.data.thought}</p>
                )}
                <div className="m-excerpts-meta">
                  <span className="m-excerpts-source selectable-text">
                    {attribution ? `—— ${attribution}` : "—— 未署书名"}
                  </span>
                  <span className="m-excerpts-day">
                    {item.data.day ?? item.updatedAt.slice(0, 10)}
                  </span>
                </div>
                {(item.data.tags?.length ?? 0) > 0 && (
                  <div className="m-excerpts-tags">
                    {item.data.tags?.map((t) => (
                      <span key={t}>#{t}</span>
                    ))}
                  </div>
                )}
                <div className="m-excerpts-actions">
                  <button
                    type="button"
                    onClick={() =>
                      void perform(
                        saveEdit("excerpt", item.id, item.data, {
                          ...item.data,
                          starred: !item.data.starred,
                        }),
                      )
                    }
                  >
                    {item.data.starred ? "★ 已星标" : "☆ 星标"}
                  </button>
                  <button type="button" onClick={() => void copyItem(item)}>
                    {copiedId === item.id ? "已复制" : "复制"}
                  </button>
                  <button type="button" onClick={() => openEdit(item)}>
                    编辑
                  </button>
                </div>
              </InkCard>
            );
          })}
        </div>
      )}

      <InkSheet
        open={sheet !== null}
        onClose={() => setSheet(null)}
        title={sheet === "new" ? "记一句书摘" : "编辑书摘"}
      >
        <form className="m-excerpts-form" onSubmit={(e) => void saveSheet(e)}>
          <textarea
            rows={4}
            placeholder="金句原文（必填）…"
            value={text}
            onChange={(e) => setText(e.target.value)}
            required
          />
          {recentBooks.length > 0 && (
            <div className="m-excerpts-books">
              {recentBooks.map((b) => (
                <button
                  key={b.key}
                  type="button"
                  className={
                    "m-excerpts-pill" + (source.trim() === b.label ? " active" : "")
                  }
                  onClick={() => {
                    setSource(b.label);
                    if (b.author) setAuthor(b.author);
                  }}
                >
                  《{b.label}》
                </button>
              ))}
            </div>
          )}
          <div className="m-excerpts-grid">
            <input
              placeholder="书名 / 出处"
              value={source}
              onChange={(e) => setSource(e.target.value)}
            />
            <input
              placeholder="作者"
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
            />
            <input
              placeholder="页码 / 章节"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
            <input
              placeholder="标签（空格分隔）"
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
            />
          </div>
          <textarea
            rows={2}
            placeholder="我的批注 / 感想（选填）"
            value={thought}
            onChange={(e) => setThought(e.target.value)}
          />
          <div className="m-excerpts-sheet-row">
            <input
              type="date"
              value={dayVal}
              onChange={(e) => setDayVal(e.target.value)}
            />
            <button
              type="button"
              className={"m-excerpts-pill" + (starred ? " active" : "")}
              onClick={() => setStarred((v) => !v)}
            >
              {starred ? "★ 星标" : "☆ 星标"}
            </button>
          </div>
          <div className="m-excerpts-sheet-foot">
            {sheet && sheet !== "new" ? (
              confirmDelete ? (
                <button
                  type="button"
                  className="danger"
                  onClick={async () => {
                    await perform(remove(sheet));
                    setSheet(null);
                  }}
                >
                  确认删除
                </button>
              ) : (
                <button type="button" onClick={() => setConfirmDelete(true)}>
                  删除
                </button>
              )
            ) : (
              <span />
            )}
            <button type="submit" className="primary" disabled={!text.trim()}>
              保存
            </button>
          </div>
        </form>
      </InkSheet>
    </InkScreen>
  );
}
