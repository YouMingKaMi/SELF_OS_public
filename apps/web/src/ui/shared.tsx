import React, { useEffect, useState, useRef, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import type {
  AnyEntity as Entity,
  Data,
  EntityType,
} from "../data/entities.ts";
import { put, remove } from "../data/entities.ts";
// The business calendar is UTC+8, independent of browser locale and time zone.
const businessOffset = 8 * 60 * 60 * 1000;
// Display and grouping only. Keep original instants for writes and ordering.
export const businessMinute = (instant: number) =>
  new Date(instant + businessOffset).toISOString().slice(0, 16);
export const today = () => businessMinute(Date.now()).slice(0, 10);

// Re-render the existing tree without unmounting editors. Resume events cover
// sleeping laptops and mobile browsers whose background timers were suspended.
export function useBusinessDayRefresh() {
  const [, setDay] = useState(today);
  useEffect(() => {
    let timer: number;
    function refresh() {
      window.clearTimeout(timer);
      const day = today();
      setDay(day);
      const midnight = Date.parse(day + "T00:00:00+08:00") + 86_400_000;
      timer = window.setTimeout(refresh, Math.max(1, midnight - Date.now()));
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, []);
}

// Hourly wakeup aligned just past top-of-hour for same-day deadline countdowns.
export function useHourlyRefresh(enabled: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    let timer: number;
    function refresh() {
      window.clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      const nextHour = (Math.floor(current / 3_600_000) + 1) * 3_600_000 + 100;
      timer = window.setTimeout(refresh, Math.max(100, nextHour - current));
    }
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, [enabled]);
  return enabled ? now : Date.now();
}

// Only for browsing filters. A date already chosen in a form stays untouched.
export function useCurrentPeriod(period: string, initial = period, hold = false) {
  const [selection, setSelection] = useState(initial);
  const previous = useRef(period);
  useEffect(() => {
    const prior = previous.current;
    previous.current = period;
    if (period !== prior && !hold) setSelection(value => value === prior ? period : value);
  }, [period, hold]);
  return [selection, setSelection] as const;
}
export const monthNow = () => today().slice(0, 7);
export const str = (e: Entity | undefined, key: string, fallback = "") =>
  String(e?.data[key] ?? fallback);
export const num = (e: Entity | undefined, key: string, fallback = 0) =>
  Number(e?.data[key] ?? fallback);
export const arr = (e: Entity | undefined, key: string) =>
  Array.isArray(e?.data[key]) ? (e!.data[key] as string[]) : [];
export function perform(promise: Promise<unknown>) {
  void promise.catch((error) =>
    window.dispatchEvent(
      new CustomEvent("council-error", {
        detail: error instanceof Error ? error.message : "保存失败",
      }),
    ),
  );
}
export function useSelectableRow() {
  const pointerStart = useRef<{ x: number; y: number; hadSelection: boolean } | null>(null);
  return (open: () => void) => ({
    onPointerDown(event: PointerEvent<HTMLElement>) {
      const selection = window.getSelection();
      const hadSelection = Boolean(
        selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode),
      );
      pointerStart.current = { x: event.clientX, y: event.clientY, hadSelection };
    },
    onClick(event: MouseEvent<HTMLElement>) {
      const start = pointerStart.current;
      pointerStart.current = null;
      if (start?.hadSelection) return;
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) {
        return;
      }
      open();
    },
  });
}
export function usePreference<T>(
  key: string,
  initial: T,
): [T, (value: T) => void] {
  const [value, set] = useState<T>(() => {
    try {
      return (
        JSON.parse(localStorage.getItem("pc-next-" + key) ?? "null") ?? initial
      );
    } catch {
      return initial;
    }
  });
  return [
    value,
    (next) => {
      localStorage.setItem("pc-next-" + key, JSON.stringify(next));
      set(next);
    },
  ];
}
export function Heading({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="feature-heading">
      <div>
        <small>{eyebrow}</small>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      <div className="heading-actions">{children}</div>
    </div>
  );
}
export function Panel({
  title,
  aside,
  children,
  className = "",
}: {
  title?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={"panel " + className}>
      {title && (
        <header>
          <h2>{title}</h2>
          {aside}
        </header>
      )}
      <div className="panel-content">{children}</div>
    </section>
  );
}
export function Empty({ text = "这里还没有记录" }: { text?: string }) {
  return <div className="quiet-empty">{text}</div>;
}
const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
};
const shiftDay = (day: string, by: number) => {
  const d = new Date(day + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
};
/**
 * Month picker: ‹ 2026年11月 ›. The label opens the native picker; arrows step.
 * The native input stays in place (transparent) so keyboards and tests can type into it.
 */
export function Month({
  value,
  onChange,
  label = "选择月份",
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
}) {
  const valid = /^\d{4}-\d{2}$/.test(value);
  return (
    <div className="stepper">
      <button
        type="button"
        aria-label="上个月"
        disabled={!valid}
        onClick={() => onChange(shiftMonth(value, -1))}
      >
        ‹
      </button>
      <label>
        <span>
          {valid
            ? value.slice(0, 4) + "年" + Number(value.slice(5)) + "月"
            : "全部月份"}
        </span>
        <input
          aria-label={label}
          type="month"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      <button
        type="button"
        aria-label="下个月"
        disabled={!valid}
        onClick={() => onChange(shiftMonth(value, 1))}
      >
        ›
      </button>
    </div>
  );
}
/** Day picker in the same form: ‹ 11月10日 周二 ›. An empty value means "any day" when allowed. */
export function DayPicker({
  value,
  onChange,
  label = "选择日期",
  clearable = false,
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  clearable?: boolean;
}) {
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const week = valid
    ? "日一二三四五六"[new Date(value + "T12:00:00Z").getUTCDay()]
    : "";
  return (
    <div className="stepper">
      <button
        type="button"
        aria-label="前一天"
        disabled={!valid}
        onClick={() => onChange(shiftDay(value, -1))}
      >
        ‹
      </button>
      <label>
        <span>
          {valid
            ? (value.slice(0, 4) !== today().slice(0, 4)
                ? value.slice(0, 4) + "年"
                : "") +
              Number(value.slice(5, 7)) +
              "月" +
              Number(value.slice(8)) +
              "日 · 周" +
              week +
              (value === today() ? " · 今天" : "")
            : "任意日期"}
        </span>
        <input
          aria-label={label}
          type="date"
          value={value}
          onChange={(e) =>
            onChange(e.target.value || (clearable ? "" : today()))
          }
        />
      </label>
      <button
        type="button"
        aria-label="后一天"
        disabled={!valid}
        onClick={() => onChange(shiftDay(value, 1))}
      >
        ›
      </button>
      {clearable && valid && (
        <button
          type="button"
          aria-label="清除日期"
          onClick={() => onChange("")}
        >
          ×
        </button>
      )}
    </div>
  );
}
export type Field = {
  key: string;
  label: string;
  type?:
    | "text"
    | "number"
    | "date"
    | "datetime-local"
    | "textarea"
    | "select"
    | "checkbox"
    | "lines";
  required?: boolean;
  options?: [string, string][];
  min?: number;
  max?: number;
  step?: string;
  placeholder?: string;
};
export function RecordForm({
  type,
  entity,
  defaults = {},
  fields,
  onSaved,
  onCancel,
  title = "记录",
  draftScope = "",
}: {
  type: EntityType;
  entity?: Entity;
  defaults?: Data;
  fields: Field[];
  onSaved?: (id: string) => void;
  onCancel?: () => void;
  title?: string;
  draftScope?: string;
}) {
  const key = type + "-" + (entity?.id ?? ("new" + draftScope));
  const [draft, setDraft] = useState<Data>(() => {
    try {
      return (
        JSON.parse(localStorage.getItem("pc-draft-" + key) ?? "null") ?? {
          ...defaults,
          ...entity?.data,
        }
      );
    } catch {
      return { ...defaults, ...entity?.data };
    }
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  function change(key: string, value: Data[string]) {
    setDraft((old) => {
      const next = { ...old, [key]: value };
      localStorage.setItem(
        "pc-draft-" + key,
        JSON.stringify(next),
      );
      return next;
    });
  }
  return (
    <form
      className="record-form"
      onSubmit={(event) => {
        event.preventDefault();
        setSaving(true);
        const data = { ...draft };
        for (const field of fields) {
          if (
            (field.type === "date" || field.type === "datetime-local") &&
            !data[field.key]
          )
            delete data[field.key];
          if (field.type === "datetime-local" && data[field.key])
            data[field.key] = new Date(String(data[field.key])).toISOString();
        }
        void put(type, data, entity)
          .then((id) => {
            localStorage.removeItem("pc-draft-" + key);
            setError("");
            if (!entity) setDraft(defaults);
            onSaved?.(id);
          })
          .catch((e) => setError(e.message))
          .finally(() => setSaving(false));
      }}
    >
      {fields.map((field) => (
        <label
          key={field.key}
          className={field.type === "checkbox" ? "check-field" : ""}
        >
          <span>{field.label}</span>
          {field.type === "select" ? (
            <select
              value={String(draft[field.key] ?? "")}
              required={field.required}
              onChange={(e) =>
                change(
                  field.key,
                  typeof (defaults[field.key] ?? entity?.data[field.key]) ===
                    "number"
                    ? Number(e.target.value)
                    : e.target.value,
                )
              }
            >
              {field.options?.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          ) : field.type === "textarea" || field.type === "lines" ? (
            <textarea
              value={
                field.type === "lines"
                  ? ((draft[field.key] as string[]) ?? []).join("\n")
                  : String(draft[field.key] ?? "")
              }
              required={field.required}
              placeholder={field.placeholder}
              onChange={(e) =>
                change(
                  field.key,
                  field.type === "lines"
                    ? e.target.value.split("\n").filter(Boolean)
                    : e.target.value,
                )
              }
            />
          ) : field.type === "checkbox" ? (
            <input
              type="checkbox"
              checked={Boolean(draft[field.key])}
              onChange={(e) => change(field.key, e.target.checked)}
            />
          ) : (
            <input
              type={field.type ?? "text"}
              value={
                field.type === "datetime-local" && draft[field.key]
                  ? localDateTime(String(draft[field.key]))
                  : String(draft[field.key] ?? "")
              }
              min={field.min}
              max={field.max}
              step={field.step}
              required={field.required}
              placeholder={field.placeholder}
              onChange={(e) =>
                change(
                  field.key,
                  field.type === "number"
                    ? e.target.value === ""
                      ? 0
                      : Number(e.target.value)
                    : e.target.value,
                )
              }
            />
          )}
        </label>
      ))}
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button className="primary" disabled={saving}>
          {saving ? "保存中…" : title}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel}>
            取消
          </button>
        )}
        {entity && (
          <button
            type="button"
            className="muted"
            onClick={() => perform(remove(entity).then(() => onCancel?.()))}
          >
            移入回收站
          </button>
        )}
      </div>
    </form>
  );
}
type PlotPoint = { x: number; y: number | null };
type PlotBounds = { left: number; right: number; top: number; bottom: number };

/** The whole plot is a hit target. Pick by horizontal distance, breaking timestamp ties by height. */
function ChartCursor({
  bounds,
  positions,
  selected,
  select,
  sharedGuide = false,
}: {
  bounds: PlotBounds;
  positions: PlotPoint[];
  selected: number | null;
  select: (index: number | null) => void;
  sharedGuide?: boolean;
}) {
  const { left, right, top, bottom } = bounds;
  const active = selected === null ? undefined : positions[selected];
  function move(event: React.PointerEvent<SVGRectElement>) {
    const svg = event.currentTarget.ownerSVGElement;
    const matrix = svg?.getScreenCTM();
    if (!matrix) return;
    const cursor = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    let closest = 0;
    let dx = Infinity;
    let dy = Infinity;
    for (const [i, point] of positions.entries()) {
      const horizontal = Math.abs(point.x - cursor.x);
      const vertical = point.y === null ? Infinity : Math.abs(point.y - cursor.y);
      if (horizontal < dx || (horizontal === dx && vertical < dy)) {
        closest = i;
        dx = horizontal;
        dy = vertical;
      }
    }
    select(closest);
  }
  return (
    <>
      {active && (
        <g className="chart-crosshair" aria-hidden="true">
          {!sharedGuide && <line x1={active.x} x2={active.x} y1={top} y2={bottom} />}
          {active.y !== null && (
            <>
              <line x1={left} x2={right} y1={active.y} y2={active.y} />
              <circle className="chart-cursor-dot" cx={active.x} cy={active.y} r="4" />
            </>
          )}
        </g>
      )}
      <rect className="chart-hit-area" x={left} y={top} width={right - left} height={bottom - top}
        fill="transparent" onPointerDown={sharedGuide ? undefined : move}
        onPointerMove={sharedGuide ? undefined : move}
        onPointerLeave={(event) => { if (!sharedGuide && event.pointerType !== "touch") select(null); }}
        onPointerCancel={sharedGuide ? undefined : () => select(null)} />
    </>
  );
}
function browseChart(event: React.KeyboardEvent<SVGSVGElement>, length: number, selected: number | null, select: (index: number | null) => void) {
  if (event.key === "Escape") select(null);
  else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    event.preventDefault();
    const next = (selected ?? (event.key === "ArrowLeft" ? length : -1)) +
      (event.key === "ArrowLeft" ? -1 : 1);
    select(Math.max(0, Math.min(length - 1, next)));
  }
}

export function Chart({
  points,
  label,
  unit = "",
  fullDates = false,
  dateSelection,
}: {
  points: { x: string; y: number | null }[];
  label: string;
  unit?: string;
  fullDates?: boolean;
  dateSelection?: { day: string | null; onChange: (day: string | null) => void };
}) {
  const [localSelection, setLocalSelection] = useState<number | null>(null);
  const selected = dateSelection
    ? points.findIndex((point) => point.x === dateSelection.day)
    : localSelection ?? -1;
  const selectedIndex = selected < 0 ? null : selected;
  function select(index: number | null) {
    if (dateSelection) {
      dateSelection.onChange(index === null ? null : points[index]?.x ?? null);
    } else {
      setLocalSelection(index);
    }
  }
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(700);
  const valid = points.filter((p) => p.y !== null && Number.isFinite(p.y));
  const showPlot = points.length > 0 && (valid.length > 0 || !!dateSelection);
  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(280, Math.round(entry.contentRect.width))),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [showPlot]);
  if (!showPlot) return <Empty text="有记录后，这里会显示趋势" />;
  const min = valid.length ? Math.min(...valid.map((p) => p.y!)) : 0;
  const max = valid.length ? Math.max(...valid.map((p) => p.y!)) : 1;
  const padding = max === min ? Math.max(Math.abs(max) * 0.1, 1) : 0;
  const axisMin = min - padding,
    axisMax = max + padding;
  const span = axisMax - axisMin;
  const times = points.map((p) => Date.parse(p.x));
  const firstTime = Math.min(...times);
  const duration = Math.max(...times) - firstTime;
  const temporal =
    times.every(Number.isFinite) && duration > 0;
  const current = points[selected] ??
    points.findLast((point) => point.y !== null);
  const format = (value: number) => {
    const abs = Math.abs(value);
    const maxFrac = abs > 0 && abs < 1 ? 8 : 2;
    return value.toLocaleString("zh-CN", { maximumFractionDigits: maxFrac });
  };
  const tickValues = [axisMax, (axisMin + axisMax) / 2, axisMin];
  const tickLabels = (() => {
    if (!valid.length) return ["", "", ""];
    const maxAbs = Math.max(Math.abs(axisMin), Math.abs(axisMax));
    const step = span / 2;
    const formatWan = (value: number) =>
      (value / 10000).toLocaleString("zh-CN", {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }) + "万";
    if (maxAbs >= 10000 && step >= 1000) {
      const compact = tickValues.map(formatWan);
      if (new Set(compact).size === 3) return compact;
    }
    const formatPlain = (value: number, digits: number) =>
      value.toLocaleString("zh-CN", {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });
    for (let digits = 1; digits <= 6; digits++) {
      const labels = tickValues.map((v) => formatPlain(v, digits));
      if (new Set(labels).size === 3 || step === 0) return labels;
    }
    return tickValues.map((v) => formatPlain(v, 6));
  })();
  const estimateTextWidth = (text: string) =>
    Array.from(text).reduce((sum, ch) => sum + (ch.charCodeAt(0) > 127 ? 11.5 : 6.8), 0);
  const leftPad = Math.max(52, Math.ceil(Math.max(0, ...tickLabels.map(estimateTextWidth))) + 14);
  const plotW = Math.max(40, width - leftPad - 20);
  const x = (i: number) =>
      leftPad +
      (temporal
        ? (times[i] - firstTime) / duration
        : i / Math.max(points.length - 1, 1)) *
        plotW,
    y = (v: number) => 165 - ((v - axisMin) / span) * 130;
  let path = "",
    open = false;
  points.forEach((p, i) => {
    if (p.y === null) {
      open = false;
      return;
    }
    path += (open ? "L" : "M") + x(i) + "," + y(p.y) + " ";
    open = true;
  });
  // Days stay calendar days; instants are shown in local time.
  const dateLabel = (value = "") =>
    /^\d{4}-\d{2}-\d{2}T/.test(value)
      ? new Date(value)
          .toLocaleString("zh-CN", {
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          })
          .replace("/", "-")
      : /^\d{4}-\d{2}-\d{2}/.test(value)
        ? value.slice(fullDates ? 0 : 5, 10)
        : value;
  return (
    <div className="chart" ref={frame}>
      <div className="chart-caption">
        <span>{label}</span>
        <strong>
          {current
            ? dateLabel(current.x) +
              " · " +
              (current.y === null ? "未记录" : format(current.y) + unit)
            : "暂无数据"}
        </strong>
      </div>
      <svg viewBox={`0 0 ${width} 212`} role="img" aria-label={label} tabIndex={0}
        onKeyDown={(event) => browseChart(event, points.length, selectedIndex, select)}
        onBlur={() => select(null)}>
        {[35, 100, 165].map((position, i) => (
          <React.Fragment key={position}>
            <line
              x1={leftPad}
              x2={width - 20}
              y1={position}
              y2={position}
              stroke="var(--line)"
              strokeDasharray="3 4"
            />
            <text
              x={leftPad - 8}
              y={position + 4}
              textAnchor="end"
              fill="var(--muted)"
              fontSize="11"
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {tickLabels[i]}
            </text>
          </React.Fragment>
        ))}
        <path d={path} fill="none" stroke="var(--text)" strokeWidth="1.7" />
        {points.map((p, i) =>
          p.y === null ? null : (
            <circle
              key={i}
              cx={x(i)}
              cy={y(p.y)}
              r="3"
              fill="var(--text)"
              aria-hidden="true"
            />
          ),
        )}
        <text x={leftPad} y="200" fill="var(--muted)" fontSize="11">
          {dateLabel(points[0]?.x)}
        </text>
        <text
          x={width - 20}
          y="200"
          textAnchor="end"
          fill="var(--muted)"
          fontSize="11"
        >
          {dateLabel(points.at(-1)?.x)}
        </text>
        <ChartCursor bounds={{ left: leftPad, right: width - 20, top: 35, bottom: 165 }}
          positions={points.map((point, index) => ({ x: x(index), y: point.y === null ? null : y(point.y) }))}
          selected={selectedIndex} select={select} sharedGuide={!!dateSelection} />
      </svg>
    </div>
  );
}
/**
 * One bar per day. Bright: the day met its goal; grey: recorded but short of it;
 * a short stub: nothing recorded (shown as zero, never estimated).
 */
export function BarChart({
  points,
  label,
  unit = "",
  note,
}: {
  points: { x: string; y: number | null; done?: boolean }[];
  label: string;
  unit?: string;
  note?: string;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(700);
  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, Math.round(entry.contentRect.width))));
    observer.observe(node);
    return () => observer.disconnect();
  }, [points.length > 0]);
  if (!points.length) return <Empty text="有记录后，这里会显示每日数量" />;
  const max = Math.max(1, ...points.map((p) => p.y ?? 0));
  const rawTop = Number.isInteger(max) ? max : Math.ceil(max);
  const top = rawTop >= 2 && rawTop % 2 === 1 ? rawTop + 1 : rawTop;
  const left = 34,
    right = 12,
    base = 168,
    height = 140;
  const step = (width - left - right) / points.length;
  const bar = Math.max(3, Math.min(18, step * 0.58));
  const current = (selected === null ? undefined : points[selected]) ??
    points.findLast((point) => point.y !== null);
  const format = (v: number) => v.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  const ticks = [0, top / 2, top];
  const labelled = (i: number) => i === 0 || i === points.length - 1 ||
    ((i + 1) % 5 === 0 && (points.length - 1 - i) * step >= 20);
  return (
    <div className="chart bar-chart" ref={frame}>
      <div className="chart-caption">
        <span>{label}</span>
        <strong>
          {current ? current.x.slice(5) + " · " + (current.y === null ? "未记录" : format(current.y) + unit) : ""}
        </strong>
      </div>
      <svg viewBox={`0 0 ${width} 196`} role="img" aria-label={label} tabIndex={0}
        onKeyDown={(event) => browseChart(event, points.length, selected, setSelected)}
        onBlur={() => setSelected(null)}>
        {ticks.map((t) => {
          const y = base - (t / top) * height;
          return (
            <React.Fragment key={t}>
              <line x1={left} x2={width - right} y1={y} y2={y} stroke="var(--line-2)" strokeDasharray="3 4" />
              <text x={left - 8} y={y + 4} textAnchor="end" fill="var(--muted)" fontSize="11">
                {format(t)}
              </text>
            </React.Fragment>
          );
        })}
        {points.map((p, i) => {
          const cx = left + step * i + step / 2;
          const value = p.y ?? 0;
          const h = value > 0 ? Math.max(3, (value / top) * height) : 3;
          return (
            <g key={p.x}>
              <rect
                x={cx - bar / 2}
                y={base - h}
                width={bar}
                height={h}
                rx={Math.min(4, bar / 2)}
                fill={value <= 0 ? "var(--line-2)" : p.done ? "var(--text)" : "var(--text-3)"}
                opacity={selected === i ? 0.8 : 1}
              />
              {labelled(i) && (
                <text x={cx} y={188} textAnchor="middle" fill="var(--muted)" fontSize="11">
                  {Number(p.x.slice(-2))}
                </text>
              )}
            </g>
          );
        })}
        <ChartCursor bounds={{ left, right: width - right, top: base - height, bottom: base }}
          positions={points.map((point, index) => ({
            x: left + step * (index + 0.5),
            y: point.y === null ? null : base - (Math.max(0, point.y) / top) * height,
          }))}
          selected={selected} select={setSelected} />
      </svg>
      {note && <small className="chart-note">{note}</small>}
    </div>
  );
}
export const daysInMonth = (month: string) => {
  const [year, m] = month.split("-").map(Number);
  if (!year || !m) return [];
  return Array.from(
    { length: new Date(year, m, 0).getDate() },
    (_, i) => month + "-" + String(i + 1).padStart(2, "0"),
  );
};
export function Stats({ items }: { items: [React.ReactNode, React.ReactNode][] }) {
  return (
    <div className="stats-strip">
      {items.map(([label, value], i) => (
        <div key={typeof label === "string" ? label : i}>
          <small>{label}</small>
          <strong title={typeof value === "string" ? value : undefined}>{value}</strong>
        </div>
      ))}
    </div>
  );
}

function localDateTime(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Date(date.getTime() - date.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16)
    : value;
}
