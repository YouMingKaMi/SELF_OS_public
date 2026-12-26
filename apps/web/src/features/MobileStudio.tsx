import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import "./mobile-studio.css";
import { AcademyDirectory, AcademyWorkspace } from "./Academy.tsx";
import { Sprint } from "./Sprint.tsx";
import { isPomodoro, timeSummary } from "../../../../modules/practice/index.ts";
import {
  longFocusProgress,
  shortFocusProgress,
  type FocusProgressContext,
} from "../../../../modules/focus/index.ts";
import { expandCalendarEvents } from "../../../../modules/calendar/index.ts";
import {
  buildTimedTimeline,
  importantDaysOn,
  nowShanghaiClock,
  timedTasksOn,
  toneOf,
} from "./schedule-model.ts";
import {
  belongsToday,
  taskOverdueDays,
} from "../../../../modules/tasks/index.ts";
import { metricDays } from "../../../../modules/metrics/index.ts";
import { Icon } from "../ui/Icon.tsx";
import {
  useDatedEntities,
  useEntities,
  useEverything,
  usePending,
  useSyncStatus,
  put,
  putKey,
  synchronize,
  type AnyEntity as Entity,
  type Entity as TypedEntity,
} from "../data/entities.ts";
import { useTasks, enqueue, taskBlockers, type Task } from "../data/tasks.ts";
import { feature, features, type FeatureKey, type Navigate } from "../navigation.ts";
import {
  deadlineCountdown,
  hasTodayDeadline,
  scheduleLabel,
} from "../scheduling.ts";
import { MobileHabitLine, MobileHabits } from "./mobile/MobileHabits.tsx";
import {
  InkNavIcon,
  MobileNavProvider,
  MobileToolbar,
  useBackDismiss,
  useMobileNavState,
} from "./mobile/MobileKit.tsx";
import {
  habitRule,
  habitScheduled,
  habitTarget,
  latestHabitLogs,
  habitDone,
} from "./habit-model.ts";
import { captureChildren, defaultCaptureCategory, defaultCaptureChild, money, net, minor } from "./finance-model.ts";
import { nextOccurrence } from "./calendar-model.ts";
import {
  readHomePracticeTarget,
  rememberHomePracticeTarget,
  subscribeHomePracticeTarget,
} from "../data/practice-sessions.ts";
import { Timer, controlSession, startPracticeSession } from "./PracticeTimer.tsx";
import {
  FOLDER_FEATURE_KEYS,
  FOLDER_ICON_OPTIONS,
  resolveFolderIconKey,
  useDepartmentFolders,
  usePinnedDepartmentFolders,
  useReleaseChannel,
} from "./workspace-config.ts";
import {
  useCurrentPeriod,
  monthNow,
  num,
  perform,
  str,
  arr,
  today,
  useHourlyRefresh,
  usePreference,
} from "../ui/shared.tsx";

const MobileFocus = React.lazy(() =>
  import("./mobile/MobileFocus.tsx").then((m) => ({ default: m.MobileFocus })),
);
const MobileSchedule = React.lazy(() =>
  import("./mobile/MobileSchedule.tsx").then((m) => ({
    default: m.MobileSchedule,
  })),
);
const MobileFinance = React.lazy(() =>
  import("./mobile/MobileFinance.tsx").then((m) => ({ default: m.MobileFinance })),
);
const MobileTasks = React.lazy(() =>
  import("./mobile/MobileTasks.tsx").then((m) => ({ default: m.MobileTasks })),
);
const MobileStorage = React.lazy(() =>
  import("./mobile/MobileStorage.tsx").then((m) => ({ default: m.MobileStorage })),
);
const MobilePractice = React.lazy(() =>
  import("./mobile/MobilePractice.tsx").then((m) => ({ default: m.MobilePractice })),
);
const MobileAchievements = React.lazy(() =>
  import("./mobile/MobileAchievements.tsx").then((m) => ({
    default: m.MobileAchievements,
  })),
);
const MobileTreasury = React.lazy(() =>
  import("./mobile/MobileTreasury.tsx").then((m) => ({ default: m.MobileTreasury })),
);
const MobileFreedom = React.lazy(() =>
  import("./mobile/MobileFreedom.tsx").then((m) => ({ default: m.MobileFreedom })),
);
const MobileJournal = React.lazy(() =>
  import("./mobile/MobileJournal.tsx").then((m) => ({ default: m.MobileJournal })),
);
const MobileDocuments = React.lazy(() =>
  import("./mobile/MobileDocuments.tsx").then((m) => ({
    default: m.MobileDocuments,
  })),
);
const MobileMemoir = React.lazy(() =>
  import("./mobile/MobileMemoir.tsx").then((m) => ({ default: m.MobileMemoir })),
);
const MobileExcerpts = React.lazy(() =>
  import("./mobile/MobileExcerpts.tsx").then((m) => ({ default: m.MobileExcerpts })),
);
const MobileImportantDays = React.lazy(() =>
  import("./mobile/MobileLife.tsx").then((m) => ({
    default: m.MobileImportantDays,
  })),
);
const MobileMetrics = React.lazy(() =>
  import("./mobile/MobileLife.tsx").then((m) => ({ default: m.MobileMetrics })),
);
const MobileChecklists = React.lazy(() =>
  import("./mobile/MobileLife.tsx").then((m) => ({ default: m.MobileChecklists })),
);
const MobileReadingList = React.lazy(() =>
  import("./mobile/MobileReadingList.tsx").then((m) => ({
    default: m.MobileReadingList,
  })),
);
const MobileSettings = React.lazy(() =>
  import("./mobile/MobileSettings.tsx").then((m) => ({
    default: m.MobileSettings,
  })),
);

type RouteTarget = {
  entityType: string;
  recordId: string;
  day?: string;
  taskFilter?: "today";
  nonce: number;
};
type MobileTab = "today" | "shortcuts" | "departments" | "review" | "search";
type MobileRoute =
  | { kind: "dept"; id: string }
  | { kind: "academy"; id: string; name: string }
  | { kind: "feature"; key: FeatureKey; target?: RouteTarget }
  | { kind: "settings" };
type TodayCardKey =
  | "focus"
  | "schedule"
  | "now"
  | "chronicle"
  | "pair"
  | "tasks"
  | "next"
  | "habits"
  | "days"
  | "metrics";
type QuickCaptureKind = "chronicle" | "expense" | "task" | "idea" | "raw";

const ALL_TODAY_CARDS: { key: TodayCardKey; name: string }[] = [
  { key: "focus", name: "当下焦点" },
  { key: "schedule", name: "今日时间线" },
  { key: "now", name: "此刻推进" },
  { key: "chronicle", name: "记录与回顾" },
  { key: "pair", name: "花销与积累" },
  { key: "tasks", name: "待办" },
  { key: "next", name: "接下来" },
  { key: "habits", name: "习惯" },
  { key: "days", name: "重要日子" },
  { key: "metrics", name: "每日指标" },
];

const DEPT_MARKS: Record<string, string> = {
  执行部: "dept-exec",
  财政部: "dept-finance",
  档案库: "dept-archive",
  中科院: "dept-academy",
};

const KIND_LABELS: Record<string, string> = {
  document: "文章",
  journal: "记录",
  memoir: "回忆录",
  excerpt: "书摘金句",
  storageBox: "储物箱",
  storageItem: "物品",
  idea: "想法",
  readingItem: "收藏",
  task: "任务",
  taskList: "任务清单",
  expense: "消费",
  problem: "问题",
  solution: "方案",
  progress: "进展",
  practiceEvent: "事件",
  domain: "领域",
  activity: "子领域",
  session: "计时",
  habit: "习惯",
  metric: "指标",
  wallet: "账户",
  asset: "标的",
  importantDay: "日子",
  calendarEvent: "日程",
  checklist: "清单",
  achievement: "成就",
  focus: "焦点",
};

function entityFeature(e: Entity): FeatureKey | null {
  switch (e.type) {
    case "document":
      return e.data.kind === "monthly"
        ? "monthly"
        : e.data.kind === "thought"
          ? "thoughts"
          : "notes";
    case "journal":
      return e.data.kind === "raw" ? "raw" : "chronicle";
    case "memoir":
      return "memoir";
    case "excerpt":
      return "excerpts";
    case "storageBox":
    case "storageItem":
      return "storage";
    case "idea":
      return "ideas";
    case "readingItem":
      return "reading";
    case "task":
    case "taskList":
      return "tasks";
    case "expense":
    case "category":
    case "budget":
    case "recurringExpense":
      return "expenses";
    case "wallet":
    case "walletEntry":
    case "asset":
      return "treasury";
    case "habit":
    case "habitRule":
    case "habitLog":
      return "habits";
    case "metric":
    case "metricLog":
      return "metrics";
    case "importantDay":
      return "days";
    case "calendarEvent":
      return "schedule";
    case "checklist":
    case "checklistRun":
      return "checklists";
    case "achievement":
      return "achievements";
    case "focus":
      return "focus";
    case "domain":
    case "activity":
    case "problem":
    case "solution":
    case "progress":
    case "practiceEvent":
    case "session":
      return "practice";
    default:
      return null;
  }
}

function shiftDay(iso: string, delta: number): string {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function weekdayChar(iso: string): string {
  return "日一二三四五六"[new Date(iso + "T12:00:00Z").getUTCDay()] ?? "";
}

function shortDate(iso: string): string {
  return `${Number(iso.slice(5, 7))}月${Number(iso.slice(8, 10))}日`;
}

function formatSpan(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const mins = Math.floor(total / 60);
  if (mins < 60) return `${mins}分钟`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}小时` : `${h}小时${m}分`;
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function monthTitle(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${y}年${m}月`;
}

function parsePositiveMinor(input: string): string | null {
  try {
    const val = minor(input);
    return BigInt(val) > 0n ? val : null;
  } catch {
    return null;
  }
}

function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const heightNow = () => Math.round(window.visualViewport?.height ?? window.innerHeight);
    let lastWidth = window.innerWidth;
    let baseHeight = heightNow();
    const check = () => {
      const w = window.innerWidth;
      const h = heightNow();
      if (Math.abs(w - lastWidth) > 40) {
        lastWidth = w;
        baseHeight = h;
      } else if (h > baseHeight) {
        baseHeight = h;
      }
      setOpen(baseHeight - h > 120);
    };
    window.addEventListener("resize", check);
    window.visualViewport?.addEventListener("resize", check);
    return () => {
      window.removeEventListener("resize", check);
      window.visualViewport?.removeEventListener("resize", check);
    };
  }, []);
  return open;
}

export function MobileStudio({
  initialFeature,
  theme,
  setTheme,
}: {
  initialFeature: FeatureKey;
  theme: string;
  setTheme: (next: string) => void;
}) {
  const [toolbarEl, setToolbarEl] = useState<HTMLDivElement | null>(null);
  return (
    <MobileNavProvider portalEl={toolbarEl}>
      <MobileStudioInner
        initialFeature={initialFeature}
        theme={theme}
        setTheme={setTheme}
        setToolbarEl={setToolbarEl}
      />
    </MobileNavProvider>
  );
}

function MobileStudioInner({
  initialFeature,
  theme,
  setTheme,
  setToolbarEl,
}: {
  initialFeature: FeatureKey;
  theme: string;
  setTheme: (next: string) => void;
  setToolbarEl: (el: HTMLDivElement | null) => void;
}) {
  const { folders: allFolders } = useDepartmentFolders();
  const { isBeta, isEnabled } = useReleaseChannel();
  const navCtx = useMobileNavState();
  const { state: syncState } = useSyncStatus(true);
  const conflicts = usePending().filter(
    (p) => p.state === "conflict" || p.state === "error",
  );

  const [tab, setTab] = useState<MobileTab>(() => {
    if (initialFeature === "departments") return "departments";
    if (initialFeature === "discover") return "search";
    return "today";
  });
  const [stack, setStack] = useState<MobileRoute[]>(() => {
    if (
      initialFeature === "home" ||
      initialFeature === "departments" ||
      initialFeature === "discover" ||
      !isEnabled(initialFeature)
    ) {
      return [];
    }
    if (initialFeature === "settings") return [{ kind: "settings" }];
    return [{ kind: "feature", key: initialFeature }];
  });

  const routeNonceRef = useRef(0);
  const [journalFocus, setJournalFocus] = useState<{
    kind: "idea" | "raw";
    day: string;
    id: string;
  }>();
  const [captureMenu, setCaptureMenu] = useState(false);
  const [capture, setCapture] = useState<QuickCaptureKind | null>(null);
  const [arranging, setArranging] = useState(false);
  const [editingShortcuts, setEditingShortcuts] = useState(false);
  const [creatingDept, setCreatingDept] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const keyboardOpen = useKeyboardOpen();

  const scrollRef = useRef<HTMLElement>(null);
  const scrollPosRef = useRef(new Map<string, number>());
  const prevRouteRef = useRef<{ key: string; depth: number } | null>(null);
  const restoringScrollRef = useRef(false);

  // Drop any Beta-only routes if the user switches back to Stable mode.
  useEffect(() => {
    if (isBeta) return;
    setStack((prev) =>
      prev.filter((r) => (r.kind === "feature" ? isEnabled(r.key) : true)),
    );
  }, [isBeta, isEnabled]);

  const top = stack.at(-1);
  const activeSub = navCtx?.subPages.at(-1) ?? null;

  const routeKey = top
    ? `s:${stack.length}:${top.kind === "feature" ? `${top.key}:${top.target?.nonce ?? 0}` : top.kind === "settings" ? "settings" : `${top.kind}:${top.id}`}`
    : `t:${tab}`;

  useEffect(() => {
    if (tab !== "search" || top) setSearchFocused(false);
  }, [tab, top]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const prev = prevRouteRef.current;
    prevRouteRef.current = { key: routeKey, depth: stack.length };
    if (!el || !prev || prev.key === routeKey) return;
    const isPushOrReplace =
      stack.length > prev.depth || (Boolean(top) && stack.length === prev.depth);
    if (isPushOrReplace) {
      scrollPosRef.current.delete(routeKey);
      el.scrollTop = 0;
      return;
    }
    const targetTop = scrollPosRef.current.get(routeKey) ?? 0;
    el.scrollTop = targetTop;
    if (targetTop <= 0 || el.scrollTop + 2 >= targetTop) return;

    // If a lazy route is still settling its height, retry once content grows.
    let active = true;
    restoringScrollRef.current = true;
    const stop = () => {
      active = false;
      restoringScrollRef.current = false;
      observer?.disconnect();
      el.removeEventListener("touchstart", stop);
      el.removeEventListener("wheel", stop);
      el.removeEventListener("pointerdown", stop);
      window.clearTimeout(timer);
    };
    const restore = () => {
      if (!active) return;
      el.scrollTop = targetTop;
      if (el.scrollTop + 2 >= targetTop) stop();
    };
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(restore) : null;
    if (observer) {
      for (const child of Array.from(el.children)) observer.observe(child);
    }
    el.addEventListener("touchstart", stop, { passive: true });
    el.addEventListener("wheel", stop, { passive: true });
    el.addEventListener("pointerdown", stop, { passive: true });
    const raf = requestAnimationFrame(restore);
    const timer = window.setTimeout(stop, 600);
    return () => {
      cancelAnimationFrame(raf);
      stop();
    };
  }, [routeKey, stack.length, top]);

  const openFeature = (key: FeatureKey, replace = false, target?: Omit<RouteTarget, "nonce">) => {
    if (!isEnabled(key)) {
      setTab("today");
      setStack([]);
      return;
    }
    const route: MobileRoute = target
      ? { kind: "feature", key, target: { ...target, nonce: ++routeNonceRef.current } }
      : { kind: "feature", key };
    setStack((prev) => (replace ? [route] : [...prev, route]));
  };

  const navigate: Navigate = (key) => {
    if (key === "home") {
      setTab("today");
      setStack([]);
      return;
    }
    if (key === "departments") {
      setTab("departments");
      setStack([]);
      return;
    }
    if (key === "discover") {
      setTab("search");
      setStack([]);
      return;
    }
    if (key === "settings") {
      setStack((prev) => [...prev, { kind: "settings" }]);
      return;
    }
    openFeature(key);
  };

  function pop() {
    setStack((prev) => prev.slice(0, -1));
  }

  useEffect(() => {
    window.__selfOSHandleBack = () => {
      if (navCtx?.consumeBack()) return true;
      if (capture) {
        setCapture(null);
        return true;
      }
      if (captureMenu) {
        setCaptureMenu(false);
        return true;
      }
      if (arranging) {
        setArranging(false);
        return true;
      }
      if (editingShortcuts) {
        setEditingShortcuts(false);
        return true;
      }
      if (creatingDept) {
        setCreatingDept(false);
        return true;
      }
      if (stack.length > 0) {
        setStack((prev) => prev.slice(0, -1));
        return true;
      }
      if (tab !== "today") {
        setTab("today");
        return true;
      }
      return false;
    };
    return () => {
      delete window.__selfOSHandleBack;
    };
  }, [navCtx, capture, captureMenu, arranging, editingShortcuts, creatingDept, stack.length, tab]);

  const pushedTitle =
    top?.kind === "settings"
      ? "设置"
      : top?.kind === "feature"
        ? feature(top.key).name
        : top?.kind === "dept"
          ? allFolders.find((f) => f.id === top.id)?.name ?? "文件夹"
          : top?.kind === "academy" ? top.name : "";

  const backLabel =
    stack.length > 1
      ? "返回"
      : tab === "today"
        ? "今日"
        : tab === "shortcuts"
          ? "快捷"
          : tab === "departments"
            ? "部门"
            : tab === "review"
              ? "回顾"
              : "搜索";

  const showAttention =
    conflicts.length > 0 ||
    syncState === "offline" ||
    syncState === "unreachable" ||
    syncState === "attention";
  const syncLabel =
    syncState === "local"
      ? "仅本机"
      : conflicts.length > 0 || syncState === "attention"
        ? "待处理"
        : syncState === "offline" || syncState === "unreachable"
          ? "离线"
          : syncState === "connecting"
            ? "同步中"
            : "已同步";

  function renderMobileFeature(key: FeatureKey, target?: RouteTarget) {
    if (!isEnabled(key)) return null;
    switch (key) {
      case "sprint":
        return <Sprint />;
      case "focus":
        return (
          <MobileFocus
            initialFocusId={target?.entityType === "focus" ? target.recordId : undefined}
          />
        );
      case "schedule":
        return (
          <MobileSchedule
            initialDay={target?.entityType === "calendarEvent" ? target.day : undefined}
            onOpenFeature={(k) => openFeature(k)}
          />
        );
      case "habits":
        return <MobileHabits />;
      case "expenses":
        return <MobileFinance />;
      case "tasks":
        return (
          <MobileTasks
            initialTaskId={target?.entityType === "task" ? target.recordId : undefined}
            initialFilter={target?.taskFilter}
          />
        );
      case "storage":
        return <MobileStorage />;
      case "practice":
        return (
          <MobilePractice
            eventRequest={
              target?.entityType === "practiceEvent" ? { id: target.recordId } : undefined
            }
          />
        );
      case "achievements":
        return <MobileAchievements />;
      case "treasury":
        return (
          <MobileTreasury
            initialDetail={
              target?.entityType === "asset"
                ? { kind: "asset", id: target.recordId }
                : target?.entityType === "wallet"
                  ? { kind: "wallet", id: target.recordId }
                  : undefined
            }
          />
        );
      case "freedom":
        return <MobileFreedom />;
      case "chronicle":
        return (
          <MobileJournal
            kind="chronicle"
            onOpenMemoir={() => navigate("memoir")}
          />
        );
      case "raw":
        return (
          <MobileJournal
            kind="raw"
            focus={journalFocus?.kind === "raw" ? journalFocus : undefined}
            onConsumeFocus={() => setJournalFocus(undefined)}
            onOpenTarget={(t) => {
              setJournalFocus(t);
              navigate(t.kind === "idea" ? "ideas" : "raw");
            }}
          />
        );
      case "ideas":
        return (
          <MobileJournal
            kind="idea"
            focus={journalFocus?.kind === "idea" ? journalFocus : undefined}
            onConsumeFocus={() => setJournalFocus(undefined)}
            onOpenTarget={(t) => {
              setJournalFocus(t);
              navigate(t.kind === "idea" ? "ideas" : "raw");
            }}
          />
        );
      case "monthly":
        return (
          <MobileDocuments
            kind="monthly"
            initialNote={target?.entityType === "document" ? target.recordId : undefined}
          />
        );
      case "academy":
        return <AcademyDirectory onLibrary={() => navigate("notes")}
          onOpen={(id, name) => setStack(prev => [...prev, { kind: "academy", id, name }])} />;
      case "notes":
        return (
          <MobileDocuments
            kind="note"
            initialNote={target?.entityType === "document" ? target.recordId : undefined}
          />
        );
      case "thoughts":
        return (
          <MobileDocuments
            kind="thought"
            initialNote={target?.entityType === "document" ? target.recordId : undefined}
          />
        );
      case "memoir":
        return <MobileMemoir onOpenChronicle={() => navigate("chronicle")} />;
      case "excerpts":
        return <MobileExcerpts />;
      case "days":
        return <MobileImportantDays />;
      case "metrics":
        return <MobileMetrics />;
      case "checklists":
        return (
          <MobileChecklists
            initialChecklistId={target?.entityType === "checklist" ? target.recordId : undefined}
          />
        );
      case "reading":
        return (
          <MobileReadingList
            openEvent={(id) => openFeature("practice", false, { entityType: "practiceEvent", recordId: id })}
          />
        );
      case "settings":
        return <MobileSettings theme={theme} setTheme={setTheme} />;
      default:
        return null;
    }
  }

  return (
    <div className="ms-shell">
      <header className="ms-navbar">
        <div className="ms-nav-left">
          {top && (
            <button
              type="button"
              className="ms-nav-back"
              onClick={() => (activeSub ? activeSub.onBackRef.current() : pop())}
            >
              <Icon name="chevron-left" size={16} />
              <span>{activeSub ? (activeSub.backLabel ?? pushedTitle) : backLabel}</span>
            </button>
          )}
        </div>
        {top && <div className="ms-nav-title">{activeSub ? activeSub.title : pushedTitle}</div>}
        <div className="ms-nav-right">
          {!top && tab === "today" && (
            <>
              <button
                type="button"
                className="ms-nav-icon-btn"
                aria-label="调整首页"
                onClick={() => setArranging(true)}
              >
                <Icon name="sliders" size={17} />
              </button>
              <button
                type="button"
                className="ms-nav-icon-btn"
                aria-label="快速记录"
                onClick={() => setCaptureMenu(true)}
              >
                <Icon name="plus" size={18} />
              </button>
            </>
          )}
          {!top && tab === "shortcuts" && (
            <button
              type="button"
              className="ms-nav-text-btn"
              onClick={() => setEditingShortcuts(true)}
            >
              编辑
            </button>
          )}
          {!top && tab === "review" && (
            <button
              type="button"
              className="ms-nav-icon-btn"
              aria-label="设置"
              onClick={() => setStack([{ kind: "settings" }])}
            >
              <Icon name="gear" size={17} />
            </button>
          )}
          {top && <div className="ms-nav-portal" ref={setToolbarEl} />}
        </div>
      </header>

      <main
        ref={scrollRef}
        className={"ms-scroll" + (top ? " pushed" : "")}
        onScroll={(e) => {
          if (restoringScrollRef.current) return;
          scrollPosRef.current.set(routeKey, e.currentTarget.scrollTop);
        }}
      >
        {top ? (
          top.kind === "dept" ? (
            <MobileDepartmentDetail
              deptId={top.id}
              onOpenDomain={(id, name) => setStack((prev) => [...prev, { kind: "academy", id, name }])}
              onOpenFeature={(key) => openFeature(key)}
              onDeleted={() => pop()}
            />
          ) : top.kind === "academy" ? (
            <div className="ms-pushed-body">
              <React.Suspense fallback={<div className="ms-empty-note">正在打开…</div>}>
                <AcademyWorkspace domainId={top.id} reading={Boolean(activeSub)} onPractice={() => {
                  localStorage.setItem("pc-next-practice-domain", JSON.stringify(top.id));
                  navigate("practice");
                }}>
                  {id => <MobileDocuments kind="note" domainId={top.id} initialNote={id} />}
                </AcademyWorkspace>
              </React.Suspense>
            </div>
          ) : (
            <div
              className="ms-pushed-body"
              key={
                top.kind === "settings"
                  ? "settings"
                  : top.target
                    ? `${top.key}:${top.target.nonce}`
                    : top.key
              }
            >
              <React.Suspense fallback={<div className="ms-empty-note">正在打开…</div>}>
                {renderMobileFeature(
                  top.kind === "settings" ? "settings" : top.key,
                  top.kind === "feature" ? top.target : undefined,
                )}
              </React.Suspense>
            </div>
          )
        ) : tab === "today" ? (
          <MobileTodayScreen
            syncLabel={syncLabel}
            showAttention={showAttention}
            onSync={() =>
              syncState === "local"
                ? setStack([{ kind: "settings" }])
                : void synchronize()
            }
            onOpenFeature={(key) => openFeature(key, true)}
            onOpenTodayTasks={() =>
              openFeature("tasks", true, {
                entityType: "",
                recordId: "",
                taskFilter: "today",
              })
            }
            onOpenFocus={(id) => openFeature("focus", true, { entityType: "focus", recordId: id })}
            onCapture={(kind) => setCapture(kind)}
            arranging={arranging}
            setArranging={setArranging}
          />
        ) : tab === "shortcuts" ? (
          <MobileShortcutsScreen
            onOpenFeature={(key) => openFeature(key, true)}
            editing={editingShortcuts}
            setEditing={setEditingShortcuts}
          />
        ) : tab === "departments" ? (
          <MobileDepartmentsScreen
            onOpenDept={(id) => setStack([{ kind: "dept", id }])}
            creating={creatingDept}
            setCreating={setCreatingDept}
          />
        ) : tab === "review" ? (
          <MobileReviewScreen />
        ) : (
          <MobileSearchScreen
            onOpenResult={({ target, entityType, recordId, day }) =>
              openFeature(target, true, { entityType, recordId, day })
            }
            onInputFocusChange={setSearchFocused}
          />
        )}
      </main>

      {!top && !(tab === "search" && searchFocused && keyboardOpen) && (
        <div className="ms-tabbar-wrap">
          <nav className="ms-tab-pill" aria-label="主导航">
            {(
              [
                ["today", "今日", "today-grid"],
                ["shortcuts", "快捷", "shortcuts"],
                ["departments", "部门", "dept-tab"],
                ["review", "回顾", "review"],
              ] as const
            ).map(([key, label, icon]) => (
              <button
                key={key}
                type="button"
                className={"ms-tab-btn" + (tab === key ? " active" : "")}
                onClick={() => setTab(key)}
              >
                <Icon name={icon} size={20} />
                <small>{label}</small>
              </button>
            ))}
          </nav>
          <button
            type="button"
            aria-label="搜索"
            className={"ms-tab-search" + (tab === "search" ? " active" : "")}
            onClick={() => setTab("search")}
          >
            <Icon name="discover" size={20} />
          </button>
        </div>
      )}

      {captureMenu && (
        <div className="ms-sheet-backdrop" onClick={() => setCaptureMenu(false)}>
          <div className="ms-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="ms-sheet-head">
              <strong>快速记录</strong>
              <button
                type="button"
                className="ms-sheet-done"
                onClick={() => setCaptureMenu(false)}
              >
                关闭
              </button>
            </div>
            <div className="ms-sheet-list">
              {(
                [
                  ["chronicle", "chronicle", "记一件事"],
                  ["expenses", "expense", "记一笔花销"],
                  ["tasks", "task", "添加任务"],
                  ["ideas", "idea", "暂存想法"],
                  ["raw", "raw", "收集原料"],
                ] as const
              ).map(([feat, kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  className="ms-sheet-row"
                  onClick={() => {
                    setCaptureMenu(false);
                    setCapture(kind);
                  }}
                >
                  <span className="ms-sheet-row-left">
                    <Icon name={feat} size={18} />
                    <span>{label}</span>
                  </span>
                  <Icon name="chevron-right" size={14} />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {capture && (
        <QuickCaptureSheet
          kind={capture}
          onClose={() => setCapture(null)}
        />
      )}
    </div>
  );
}

/* ─────────────────────────── 1. TodayScreen (Today.swift 1:1) ─────────────────────────── */

function MobileTodayScreen({
  syncLabel,
  showAttention,
  onSync,
  onOpenFeature,
  onOpenTodayTasks,
  onOpenFocus,
  onCapture,
  arranging,
  setArranging,
}: {
  syncLabel: string;
  showAttention: boolean;
  onSync: () => void;
  onOpenFeature: (key: FeatureKey) => void;
  onOpenTodayTasks: () => void;
  onOpenFocus: (focusId: string) => void;
  onCapture: (kind: QuickCaptureKind) => void;
  arranging: boolean;
  setArranging: (v: boolean) => void;
}) {
  const day = today();
  const month = day.slice(0, 7);
  const { isEnabled } = useReleaseChannel();
  const [cardOrder, setCardOrder] = usePreference<TodayCardKey[]>(
    "mobile-today-cards",
    ALL_TODAY_CARDS.map((c) => c.key),
  );
  useEffect(() => {
    try {
      let next = cardOrder;
      let changed = false;
      if (!localStorage.getItem("pc-next-mobile-today-focus-seen")) {
        localStorage.setItem("pc-next-mobile-today-focus-seen", "1");
        if (!next.includes("focus")) {
          next = ["focus", ...next];
          changed = true;
        }
      }
      if (!localStorage.getItem("pc-next-mobile-today-schedule-seen")) {
        localStorage.setItem("pc-next-mobile-today-schedule-seen", "1");
        if (!next.includes("schedule")) {
          const idx = next.indexOf("focus");
          next =
            idx >= 0
              ? [...next.slice(0, idx + 1), "schedule", ...next.slice(idx + 1)]
              : ["schedule", ...next];
          changed = true;
        }
      }
      if (changed) setCardOrder(next);
    } catch {
      // Ignore storage errors.
    }
  }, []);
  const [showPastSchedule, setShowPastSchedule] = useState(false);
  const [domainId] = usePreference("practice-domain", "");
  const [savedHomeTarget, setSavedHomeTarget] = useState(readHomePracticeTarget);
  useEffect(() => {
    setSavedHomeTarget(readHomePracticeTarget());
    return subscribeHomePracticeTarget(() =>
      setSavedHomeTarget(readHomePracticeTarget()),
    );
  }, []);
  const [timerMenuSessionId, setTimerMenuSessionId] = useState<string | null>(null);
  useBackDismiss(timerMenuSessionId !== null, () => setTimerMenuSessionId(null));

  const { entities: ref } = useEntities(
    "focus",
    "calendarEvent",
    "domain",
    "activity",
    "session",
    "habit",
    "habitRule",
    "metric",
    "importantDay",
  );
  const focusLogFrom = useMemo(() => {
    const weekStart = shiftDay(day, -6);
    const monthStart = month + "-01";
    return weekStart < monthStart ? weekStart : monthStart;
  }, [day, month]);
  const focusHabitLogs = useDatedEntities(focusLogFrom, day, "habitLog");
  const daily = useDatedEntities(day, day, "habitLog", "journal", "metricLog");
  const monthExpenses = useDatedEntities(month + "-01", month + "-31", "expense");
  const { tasks } = useTasks();

  const entities = useMemo(() => [...ref, ...daily], [ref, daily]);
  const blockers = useMemo(() => taskBlockers(tasks), [tasks]);
  const focuses = useMemo(
    () =>
      ref
        .filter(
          (e): e is TypedEntity<"focus"> =>
            e.type === "focus" && !e.deleted && e.data.status === "active",
        )
        .sort(
          (a, b) =>
            (a.data.order ?? 0) - (b.data.order ?? 0) ||
            b.updatedAt.localeCompare(a.updatedAt),
        ),
    [ref],
  );
  const focusContext: FocusProgressContext = useMemo(
    () => ({
      now: Date.now(),
      habits: ref.filter(
        (e): e is TypedEntity<"habit"> => e.type === "habit" && !e.deleted,
      ),
      habitRules: ref.filter(
        (e): e is TypedEntity<"habitRule"> =>
          e.type === "habitRule" && !e.deleted,
      ),
      habitLogs: focusHabitLogs.filter(
        (e): e is TypedEntity<"habitLog"> =>
          e.type === "habitLog" && !e.deleted,
      ),
      sessions: ref.filter(
        (e): e is TypedEntity<"session"> => e.type === "session" && !e.deleted,
      ),
      focuses,
    }),
    [ref, focusHabitLogs, focuses],
  );
  const domains = useMemo(
    () =>
      ref
        .filter((e) => e.type === "domain")
        .sort((a, b) => num(a, "order") - num(b, "order")),
    [ref],
  );
  const preferredDomainId = savedHomeTarget?.domainId ?? domainId;
  const matchedDomain = domains.find((d) => d.id === preferredDomainId);
  const domain =
    matchedDomain ??
    domains.find((d) => d.data.focused) ??
    domains[0];
  const activities = useMemo(
    () =>
      ref.filter(
        (e) =>
          e.type === "activity" &&
          e.data.domainId === domain?.id &&
          !e.data.archived,
      ),
    [ref, domain?.id],
  );
  const rawActivityId =
    matchedDomain && savedHomeTarget?.domainId === domain?.id
      ? (savedHomeTarget?.activityId ?? "")
      : "";
  const activityId =
    rawActivityId && activities.some((a) => a.id === rawActivityId)
      ? rawActivityId
      : "";
  const running = useMemo(
    () =>
      ref.find(
        (e) =>
          e.type === "session" &&
          ["running", "paused"].includes(str(e, "status")),
      ),
    [ref],
  );
  const summary = useMemo(
    () =>
      timeSummary(
        ref.filter((e) => e.type === "session"),
        Date.now(),
      ),
    [ref],
  );
  const todaySeconds = summary.daily[day] ?? 0;
  const weekSeconds = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => summary.daily[shiftDay(day, -i)] ?? 0).reduce(
        (a, b) => a + b,
        0,
      ),
    [summary, day],
  );

  const todaySpend = useMemo(
    () =>
      monthExpenses
        .filter((e) => e.data.day === day)
        .reduce((sum, e) => sum + net(e), 0n),
    [monthExpenses, day],
  );
  const monthSpend = useMemo(
    () => monthExpenses.reduce((sum, e) => sum + net(e), 0n),
    [monthExpenses],
  );

  const chronicleLines = useMemo(
    () =>
      daily
        .filter((e) => e.type === "journal" && e.data.kind === "chronicle")
        .sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt)),
    [daily],
  );

  const todayTasks = useMemo(() => {
    const rank = (t: Task): [number, string, string] => {
      const s = t.schedule;
      if (taskOverdueDays(t, day) > 0) {
        const due = s.kind === "range" ? s.end : "date" in s ? s.date : day;
        return [0, due, t.scheduleTime || "24:00"];
      }
      if (s.kind === "deadline") {
        return [s.date === day ? 1 : 2, s.date, t.scheduleTime || "24:00"];
      }
      if (s.kind === "day") return [1, s.date, t.scheduleTime || "24:00"];
      if (s.kind === "range") return [2, s.end, "24:00"];
      if (s.kind === "recent") return [3, "9999-12-31", "24:00"];
      return [4, "9999-12-31", "24:00"];
    };
    return tasks
      .filter((t) => belongsToday(t, day))
      .sort((a, b) => {
        const ra = rank(a);
        const rb = rank(b);
        return (
          ra[0] - rb[0] ||
          ra[1].localeCompare(rb[1]) ||
          ra[2].localeCompare(rb[2]) ||
          a.id.localeCompare(b.id)
        );
      });
  }, [tasks, day]);
  const visibleTodayTasks = todayTasks.slice(0, 4);
  const nextTasks = useMemo(
    () =>
      tasks
        .filter(
          (t) =>
            t.status === "pending" &&
            !belongsToday(t, day) &&
            (blockers.get(t.id)?.length ?? 0) === 0,
        )
        .sort((a, b) => {
          const rank = (t: Task): [number, string, string] => {
            switch (t.schedule.kind) {
              case "day":
              case "deadline":
                return [0, t.schedule.date, t.scheduleTime ?? "99:99"];
              case "range":
                return [0, t.schedule.start, t.scheduleTime ?? "99:99"];
              case "recent":
                return [1, "9999-99-99", "99:99"];
              default:
                return [2, "9999-99-99", "99:99"];
            }
          };
          const ra = rank(a);
          const rb = rank(b);
          return (
            ra[0] - rb[0] ||
            ra[1].localeCompare(rb[1]) ||
            ra[2].localeCompare(rb[2]) ||
            a.id.localeCompare(b.id)
          );
        })
        .slice(0, 5),
    [tasks, day, blockers],
  );
  const countdownNow = useHourlyRefresh(
    hasTodayDeadline([...visibleTodayTasks, ...nextTasks], day),
  );

  const homeHabits = useMemo(
    () =>
      entities
        .filter(
          (e) =>
            e.type === "habit" &&
            e.data.status === "active" &&
            e.data.showHome &&
            habitScheduled(habitRule(e, day, entities), day) &&
            !latestHabitLogs(e.id, entities).get(day)?.data.hidden,
        )
        .sort((a, b) => num(a, "order") - num(b, "order")),
    [entities, day],
  );

  const soonDays = useMemo(
    () =>
      ref
        .filter((e) => e.type === "importantDay")
        .map((e) => {
          const next = nextOccurrence(e, day);
          const days = next
            ? Math.round(
                (Date.parse(next + "T12:00:00Z") -
                  Date.parse(day + "T12:00:00Z")) /
                  86400000,
              )
            : null;
          return { entity: e, next, days };
        })
        .filter(
          (item): item is { entity: Entity; next: string; days: number } =>
            item.next !== null &&
            item.days !== null &&
            item.days >= 0 &&
            item.days <= Math.max(30, num(item.entity, "remindDays")),
        )
        .sort((a, b) => a.days - b.days)
        .slice(0, 3),
    [ref, day],
  );

  const metrics = useMemo(() => ref.filter((e) => e.type === "metric"), [ref]);
  const metricReadings = useMemo(
    () => metricDays(daily.filter((e) => e.type === "metricLog")),
    [daily],
  );

  async function startSession() {
    if (!domain || running) return;
    const act = activities.find((a) => a.id === activityId);
    await startPracticeSession(
      {
        domainId: domain.id,
        ...(act ? { activityId: act.id } : {}),
      },
      act ? str(act, "name") : str(domain, "name"),
    );
  }

  async function startFocusSession(focusItem: TypedEntity<"focus">) {
    if (running) return;
    const targetDomainId = focusItem.data.domainId || domain?.id;
    if (!targetDomainId) {
      onOpenFocus(focusItem.id);
      return;
    }
    await startPracticeSession(
      {
        domainId: targetDomainId,
        ...(focusItem.data.activityId ? { activityId: focusItem.data.activityId } : {}),
        focusId: focusItem.id,
      },
      focusItem.data.title,
    );
  }

  async function quickCheckFocusHabit(habit: Entity) {
    const rule = habitRule(habit, day, entities);
    const targetVal = habitTarget(rule);
    const kind = str(rule, "kind", str(habit, "kind", "binary"));
    const items = arr(rule, "items");
    await putKey("habitLog", `${habit.id}:${day}`, {
      habitId: habit.id,
      ...(rule ? { ruleId: rule.id } : {}),
      day,
      value: kind === "binary" ? 1 : targetVal || 1,
      items: kind === "checklist" ? (items.length ? items : arr(habit, "items")) : [],
      hidden: false,
    });
  }

  const calendarEvents = useMemo(
    () =>
      ref.filter(
        (e): e is TypedEntity<"calendarEvent"> =>
          e.type === "calendarEvent" && !e.deleted,
      ),
    [ref],
  );
  const clock = nowShanghaiClock();
  const todayScheduleOccs = useMemo(
    () => expandCalendarEvents(calendarEvents, day, day),
    [calendarEvents, day],
  );
  const todayScheduleAllDay = useMemo(
    () => todayScheduleOccs.filter((o) => o.allDay),
    [todayScheduleOccs],
  );
  const todayScheduleImportant = useMemo(
    () =>
      importantDaysOn(
        ref.filter((e) => e.type === "importantDay"),
        day,
      ),
    [ref, day],
  );
  const todayScheduleTimeline = useMemo(
    () =>
      buildTimedTimeline(
        day,
        todayScheduleOccs.filter((o) => !o.allDay),
        timedTasksOn(tasks, day),
        [],
        false,
        day,
        clock.minutes,
      ),
    [day, todayScheduleOccs, tasks, clock.minutes],
  );

  const visibleCards = cardOrder.filter(isEnabled);
  const weekDays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => shiftDay(day, i - 6)),
    [day],
  );
  const weekPeak = Math.max(...weekDays.map((d) => summary.daily[d] ?? 0), 1);

  return (
    <>
      <div className="ms-display-head">
        <div>
          <h1>{shortDate(day)}</h1>
          <div className="ms-display-sub">
            周{weekdayChar(day)} · 今天，也在慢慢向前
          </div>
        </div>
        <button
          type="button"
          className={"ms-sync-badge" + (showAttention ? " warn" : "")}
          onClick={onSync}
        >
          <span className="ms-sync-dot" />
          <span>{syncLabel}</span>
        </button>
      </div>

      {visibleCards.map((card) => {
        if (card === "focus") {
          return (
            <section className="ms-card" key="focus">
              <button
                type="button"
                className="ms-card-head-btn"
                onClick={() => onOpenFeature("focus")}
              >
                <span className="ms-card-icon">
                  <Icon name="focus" size={15} />
                </span>
                <span className="ms-card-title">{feature("focus").name}</span>
                <span className="ms-card-meta">
                  {focuses.length > 0 ? `${focuses.length} 进行中` : "设定阶段焦点"}
                </span>
              </button>
              {focuses.length === 0 ? (
                <div className="ms-stack-rows">
                  <div className="ms-empty-note">
                    收拢 3–5 件这个阶段真正要推进的短期战役与长期主线，打开即知下一步。
                  </div>
                  <button
                    type="button"
                    className="ms-inline-add-row"
                    onClick={() => onOpenFeature("focus")}
                  >
                    <Icon name="plus" size={16} />
                    <span>新建当下焦点</span>
                  </button>
                </div>
              ) : (
                <div className="ms-stack-rows">
                  {focuses.slice(0, 5).map((item, idx) => {
                    const isShort = item.data.kind === "short";
                    const shortProg = isShort
                      ? shortFocusProgress(item, tasks)
                      : null;
                    const longProg = !isShort
                      ? longFocusProgress(item, focusContext)
                      : null;
                    const ratio = isShort
                      ? (shortProg?.ratio ?? 0)
                      : (longProg?.ratio ?? 0);
                    const isRunningHere =
                      running && running.data.focusId === item.id;
                    const boundHabits = (item.data.habitIds ?? [])
                      .map((hid) =>
                        ref.find((e) => e.type === "habit" && e.id === hid),
                      )
                      .filter((h): h is Entity => Boolean(h));
                    const pendingHabit = boundHabits.find((h) => {
                      const r = habitRule(h, day, entities);
                      const log = latestHabitLogs(h.id, entities).get(day);
                      return !habitDone(h, log, r);
                    });
                    const progText = isShort
                      ? shortProg && shortProg.target > 0
                        ? `${shortProg.current}/${shortProg.target}`
                        : item.data.targetDate
                          ? `目标 ${shortDate(item.data.targetDate)}`
                          : "短期"
                      : longProg
                        ? `${longProg.period === "month" ? "本月" : "本周"} ${
                            longProg.unit === "minutes"
                              ? `${Math.round(longProg.current)}m`
                              : Math.round(longProg.current * 10) / 10
                          }${
                            longProg.target > 0
                              ? `/${
                                  longProg.unit === "minutes"
                                    ? `${Math.round(longProg.target)}m`
                                    : longProg.target
                                }`
                              : ""
                          }`
                        : "长期";
                    const canStart = Boolean(item.data.domainId || domain) && !running;
                    return (
                      <React.Fragment key={item.id}>
                        {idx > 0 && <div className="ms-hairline" />}
                        <div className="ms-focus-row">
                          <button
                            type="button"
                            className="ms-focus-main"
                            onClick={() => onOpenFocus(item.id)}
                          >
                            <div className="ms-focus-top">
                              <span className="ms-focus-kind">
                                {isShort ? "短期" : "长期"}
                              </span>
                              <strong className="ms-focus-title">
                                {item.data.title}
                              </strong>
                              <span className="ms-focus-stat">{progText}</span>
                            </div>
                            {item.data.nextAction && (
                              <div className="ms-focus-next">
                                下一步：{item.data.nextAction}
                              </div>
                            )}
                            <div className="ms-focus-bar">
                              <i style={{ width: `${Math.round(ratio * 100)}%` }} />
                            </div>
                          </button>
                          {isRunningHere ? (
                            <button
                              type="button"
                              className="ms-focus-act live"
                              onClick={() => onOpenFocus(item.id)}
                            >
                              ● 推进中
                            </button>
                          ) : pendingHabit ? (
                            <button
                              type="button"
                              className="ms-focus-act"
                              onClick={() =>
                                perform(quickCheckFocusHabit(pendingHabit))
                              }
                            >
                              打卡
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="ms-focus-act"
                              disabled={!canStart && Boolean(running)}
                              onClick={() => perform(startFocusSession(item))}
                            >
                              ▶ 推进
                            </button>
                          )}
                        </div>
                      </React.Fragment>
                    );
                  })}
                  {focuses.length > 5 && (
                    <>
                      <div className="ms-hairline" />
                      <button
                        type="button"
                        className="ms-inline-add-row"
                        onClick={() => onOpenFeature("focus")}
                      >
                        <span>查看全部 {focuses.length} 项当下焦点</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </section>
          );
        }

        if (card === "schedule") {
          const pastList = todayScheduleTimeline.filter((i) => i.isPast);
          const upcomingList = todayScheduleTimeline.filter((i) => !i.isPast);
          const shownList = showPastSchedule
            ? todayScheduleTimeline
            : upcomingList.slice(0, 4);
          const totalCount =
            todayScheduleAllDay.length +
            todayScheduleImportant.length +
            todayScheduleTimeline.length;
          return (
            <section className="ms-card" key="schedule">
              <button
                type="button"
                className="ms-card-head-btn"
                onClick={() => onOpenFeature("schedule")}
              >
                <span className="ms-card-icon">
                  <Icon name="schedule" size={15} />
                </span>
                <span className="ms-card-title">今日时间线</span>
                <span className="ms-card-meta">
                  {totalCount > 0 ? `${totalCount} 项` : "查看日程"}
                </span>
              </button>
              {(todayScheduleImportant.length > 0 ||
                todayScheduleAllDay.length > 0) && (
                <div className="ms-sch-allday-row">
                  {todayScheduleImportant.map((imp) => (
                    <button
                      key={imp.id}
                      type="button"
                      className="ms-sch-pill important"
                      onClick={() => onOpenFeature("days")}
                    >
                      ★ {str(imp, "name", str(imp, "title"))}
                    </button>
                  ))}
                  {todayScheduleAllDay.map((occ) => (
                    <button
                      key={`${occ.sourceId}:${occ.occurrenceDay}`}
                      type="button"
                      className={`ms-sch-pill tone-${toneOf(occ.data.tone)}`}
                      onClick={() => onOpenFeature("schedule")}
                    >
                      {occ.data.title}
                    </button>
                  ))}
                </div>
              )}
              <div className="ms-stack-rows">
                {pastList.length > 0 && (
                  <button
                    type="button"
                    className="ms-sch-past-btn"
                    onClick={() => setShowPastSchedule(!showPastSchedule)}
                  >
                    {showPastSchedule
                      ? `收起已过去的 ${pastList.length} 项`
                      : `已过去 ${pastList.length} 项 · 展开`}
                  </button>
                )}
                {shownList.map((item, idx) => {
                  if (item.kind === "event") {
                    const occ = item.occurrence;
                    return (
                      <React.Fragment key={item.key}>
                        {idx > 0 && <div className="ms-hairline" />}
                        <button
                          type="button"
                          className={`ms-sch-row tone-${toneOf(occ.data.tone)}${item.isPast ? " past" : ""}`}
                          onClick={() => onOpenFeature("schedule")}
                        >
                          <span className="ms-sch-time">{item.startTime}</span>
                          <span className="ms-sch-bar" />
                          <span className="ms-sch-body">
                            <strong>{occ.data.title}</strong>
                            {(item.endTime || occ.data.location) && (
                              <small>
                                {item.endTime ? `至 ${item.endTime}` : ""}
                                {occ.data.location
                                  ? ` · ${occ.data.location}`
                                  : ""}
                              </small>
                            )}
                          </span>
                        </button>
                      </React.Fragment>
                    );
                  }
                  if (item.kind === "task") {
                    const t = item.task;
                    const done = t.status === "completed";
                    const blocked = (blockers.get(t.id)?.length ?? 0) > 0;
                    return (
                      <React.Fragment key={item.key}>
                        {idx > 0 && <div className="ms-hairline" />}
                        <div
                          className={`ms-sch-row task${item.isPast ? " past" : ""}`}
                        >
                          <span className="ms-sch-time">{item.startTime}</span>
                          <button
                            type="button"
                            className="ms-ring-btn"
                            disabled={blocked}
                            style={{ marginLeft: 0, opacity: blocked ? 0.35 : 1 }}
                            aria-label={(done ? "恢复 " : "完成 ") + t.title}
                            onClick={() =>
                              perform(enqueue(done ? "reopen" : "complete", t.id))
                            }
                          >
                            <span className={"ms-ring" + (done ? " done" : "")}>
                              {done && <Icon name="check" size={11} />}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="ms-sch-body"
                            onClick={() => onOpenFeature("schedule")}
                          >
                            <strong className={done ? "done" : undefined}>
                              {t.title}
                            </strong>
                            <small>
                              定时任务
                              {t.scheduleDuration
                                ? ` · ${t.scheduleDuration}m`
                                : ""}
                            </small>
                          </button>
                        </div>
                      </React.Fragment>
                    );
                  }
                  return null;
                })}
                {totalCount === 0 && (
                  <div className="ms-empty-note">
                    今天暂无日程，点击进入时间线添加或排程任务。
                  </div>
                )}
              </div>
            </section>
          );
        }

        if (card === "now") {
          return (
            <section className="ms-card" key="now">
              <button
                type="button"
                className="ms-card-head-btn"
                onClick={() => onOpenFeature("practice")}
              >
                <span className="ms-card-icon">
                  <Icon name="practice" size={15} />
                </span>
                <span className="ms-card-title">此刻</span>
                {!running && <span className="ms-card-meta">准备开始</span>}
              </button>
              {running ? (
                <>
                  <div className="ms-live-top">
                    <span
                      className={
                        "ms-live-dot" +
                        (running.data.status === "running" ? "" : " paused")
                      }
                    />
                    <span>
                      {running.data.status === "running"
                        ? isPomodoro(running)
                          ? "番茄钟"
                          : "正在推进"
                        : "已暂停"}{" "}
                      ·{" "}
                      {str(
                        domains.find((d) => d.id === running.data.domainId),
                        "name",
                      )}
                    </span>
                  </div>
                  <div className="ms-live-title">{str(running, "title")}</div>
                  <div className="ms-live-row">
                    <div
                      className={
                        "ms-live-digits" +
                        (running.data.status === "running" ? "" : " paused")
                      }
                    >
                      <Timer session={running} />
                    </div>
                    <button
                      type="button"
                      className="ms-more-circle"
                      aria-label="本次计时选项"
                      onClick={() => setTimerMenuSessionId(running.id)}
                    >
                      <Icon name="ellipsis" size={18} />
                    </button>
                    <button
                      type="button"
                      className="ms-play-circle"
                      aria-label={running.data.status === "running" ? "暂停" : "继续"}
                      onClick={() =>
                        perform(
                          controlSession(
                            running,
                            running.data.status === "running" ? "pause" : "resume",
                          ),
                        )
                      }
                    >
                      <Icon
                        name={running.data.status === "running" ? "pause" : "play"}
                        size={20}
                      />
                    </button>
                  </div>
                </>
              ) : (
                <div className="ms-now-idle">
                  <div className="ms-now-pickers">
                    {domains.length > 0 ? (
                      <>
                        <select
                          className="ms-domain-select"
                          aria-label="选择推进领域"
                          value={domain?.id ?? ""}
                          onChange={(e) => {
                            rememberHomePracticeTarget({ domainId: e.target.value });
                            setSavedHomeTarget(readHomePracticeTarget());
                          }}
                        >
                          {domains.map((d) => (
                            <option key={d.id} value={d.id}>
                              {str(d, "name")}
                            </option>
                          ))}
                        </select>
                        <select
                          className="ms-activity-select"
                          aria-label="选择推进子领域"
                          value={activityId}
                          onChange={(e) => {
                            if (!domain) return;
                            rememberHomePracticeTarget({
                              domainId: domain.id,
                              activityId: e.target.value || undefined,
                            });
                            setSavedHomeTarget(readHomePracticeTarget());
                          }}
                        >
                          <option value="">直接推进领域</option>
                          {activities.map((a) => (
                            <option key={a.id} value={a.id}>
                              {str(a, "name")}
                            </option>
                          ))}
                        </select>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="ms-card-head-btn"
                        onClick={() => onOpenFeature("practice")}
                      >
                        <strong style={{ fontSize: 22 }}>添加领域</strong>
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    className="ms-play-circle"
                    aria-label="开始推进"
                    disabled={!domain}
                    onClick={() => perform(startSession())}
                  >
                    <Icon name="play" size={20} />
                  </button>
                </div>
              )}
            </section>
          );
        }

        if (card === "chronicle") {
          return (
            <section className="ms-card" key="chronicle">
              <button
                type="button"
                className="ms-card-head-btn"
                onClick={() => onOpenFeature("chronicle")}
              >
                <span className="ms-card-icon">
                  <Icon name="chronicle" size={15} />
                </span>
                <span className="ms-card-title">记录与回顾</span>
                <span className="ms-card-meta">{chronicleLines.length} 件事</span>
              </button>
              <div className="ms-stack-rows">
                {chronicleLines.map((line, i) => (
                  <React.Fragment key={line.id}>
                    {i > 0 && <div className="ms-hairline" />}
                    <button
                      type="button"
                      className="ms-chronicle-line"
                      onClick={() => onOpenFeature("chronicle")}
                    >
                      {str(line, "body")}
                    </button>
                  </React.Fragment>
                ))}
                {chronicleLines.length > 0 && <div className="ms-hairline" />}
                <button
                  type="button"
                  className="ms-inline-add-row"
                  onClick={() => onCapture("chronicle")}
                >
                  <Icon name="plus" size={16} />
                  <span>写一件事</span>
                </button>
              </div>
            </section>
          );
        }

        if (card === "pair") {
          return (
            <div className="ms-pair-grid" key="pair">
              <section className="ms-card">
                <button
                  type="button"
                  className="ms-card-head-btn"
                  onClick={() => onOpenFeature("expenses")}
                >
                  <span className="ms-card-icon">
                    <Icon name="expenses" size={15} />
                  </span>
                  <span className="ms-card-title">今日花销</span>
                </button>
                <div onClick={() => onOpenFeature("expenses")}>
                  <div className="ms-figure-mid">{money(todaySpend)}</div>
                  <div className="ms-figure-caption">本月 {money(monthSpend)}</div>
                </div>
                <div className="ms-pair-foot">
                  <button
                    type="button"
                    className="ms-chip-btn"
                    onClick={() => onCapture("expense")}
                  >
                    <Icon name="plus" size={14} />
                    <span>记一笔</span>
                  </button>
                </div>
              </section>
              <section className="ms-card" onClick={() => onOpenFeature("practice")}>
                <div className="ms-card-head">
                  <span className="ms-card-icon">
                    <Icon name="days" size={15} />
                  </span>
                  <span className="ms-card-title">今日积累</span>
                </div>
                <div>
                  <div className="ms-figure-mid">{formatSpan(todaySeconds)}</div>
                  <div className="ms-figure-caption">本周 {formatSpan(weekSeconds)}</div>
                </div>
                <div className="ms-pair-foot">
                  <div className="ms-week-bars">
                    {weekDays.map((d) => {
                      const val = summary.daily[d] ?? 0;
                      const h = Math.max(4, Math.round((24 * val) / weekPeak));
                      return (
                        <div className="ms-week-bar-col" key={d}>
                          <span
                            className={"ms-week-bar-pill" + (d === day ? " today" : "")}
                            style={{ height: h }}
                          />
                          <span
                            className={"ms-week-bar-day" + (d === day ? " today" : "")}
                          >
                            {weekdayChar(d)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>
            </div>
          );
        }

        if (card === "tasks") {
          return (
            <section className="ms-card" key="tasks">
              <button
                type="button"
                className="ms-card-head-btn"
                onClick={onOpenTodayTasks}
              >
                <span className="ms-card-icon">
                  <Icon name="tasks" size={15} />
                </span>
                <span className="ms-card-title">待办</span>
                <span className="ms-card-meta">{todayTasks.length} 项</span>
              </button>
              <div className="ms-stack-rows">
                {visibleTodayTasks.map((task, idx) => (
                  <React.Fragment key={task.id}>
                    {idx > 0 && <div className="ms-hairline inset-36" />}
                    <MobileTaskRow
                      task={task}
                      blocked={(blockers.get(task.id)?.length ?? 0) > 0}
                      todayIso={day}
                      now={countdownNow}
                      onOpen={onOpenTodayTasks}
                    />
                  </React.Fragment>
                ))}
                {todayTasks.length > 4 && (
                  <>
                    <div className="ms-hairline inset-36" />
                    <button
                      type="button"
                      className="ms-inline-more-row"
                      onClick={onOpenTodayTasks}
                    >
                      <span>查看其余 {todayTasks.length - 4} 项</span>
                      <Icon name="chevron-right" size={13} />
                    </button>
                  </>
                )}
                {todayTasks.length === 0 && (
                  <div className="ms-empty-note">
                    今天没有安排，可以开始一件想做的事。
                  </div>
                )}
                <button
                  type="button"
                  className="ms-inline-add-row"
                  onClick={() => onCapture("task")}
                >
                  <Icon name="plus" size={16} />
                  <span>添加任务</span>
                </button>
              </div>
            </section>
          );
        }

        if (card === "next") {
          return (
            <section className="ms-card" key="next">
              <div className="ms-card-head">
                <span className="ms-card-icon">
                  <Icon name="check" size={15} />
                </span>
                <span className="ms-card-title">接下来</span>
                <button
                  type="button"
                  className="ms-card-meta"
                  style={{ border: 0, background: "transparent", padding: 0 }}
                  onClick={() => onOpenFeature("tasks")}
                >
                  查看全部
                  <Icon name="chevron-right" size={12} />
                </button>
              </div>
              <div className="ms-stack-rows">
                {nextTasks.map((task, idx) => (
                  <React.Fragment key={task.id}>
                    {idx > 0 && <div className="ms-hairline inset-36" />}
                    <MobileTaskRow
                      task={task}
                      blocked={false}
                      todayIso={day}
                      now={countdownNow}
                      onOpen={() => onOpenFeature("tasks")}
                    />
                  </React.Fragment>
                ))}
                {nextTasks.length === 0 && (
                  <div className="ms-empty-note">现在没有可做的任务</div>
                )}
              </div>
            </section>
          );
        }

        if (card === "habits") {
          if (homeHabits.length === 0) return null;
          const doneCount = homeHabits.filter((h) => {
            const rule = habitRule(h, day, entities);
            const log = latestHabitLogs(h.id, entities).get(day);
            return habitDone(h, log, rule);
          }).length;
          return (
            <section className="ms-card" key="habits">
              <button
                type="button"
                className="ms-card-head-btn"
                onClick={() => onOpenFeature("habits")}
              >
                <span className="ms-card-icon">
                  <Icon name="habits" size={15} />
                </span>
                <span className="ms-card-title">习惯</span>
                <span className="ms-card-meta">
                  {doneCount}/{homeHabits.length}
                </span>
              </button>
              <div className="ms-stack-rows">
                {homeHabits.map((h, idx) => (
                  <React.Fragment key={h.id}>
                    {idx > 0 && <div className="ms-hairline inset-36" />}
                    <MobileHabitLine habit={h} day={day} all={entities} />
                  </React.Fragment>
                ))}
              </div>
            </section>
          );
        }

        if (card === "days") {
          if (soonDays.length === 0) return null;
          return (
            <section className="ms-card" key="days">
              <button
                type="button"
                className="ms-card-head-btn"
                onClick={() => onOpenFeature("days")}
              >
                <span className="ms-card-icon">
                  <Icon name="days" size={15} />
                </span>
                <span className="ms-card-title">重要日子</span>
              </button>
              <div className="ms-stack-rows">
                {soonDays.map(({ entity, next, days }, idx) => (
                  <React.Fragment key={entity.id}>
                    {idx > 0 && <div className="ms-hairline" />}
                    <div
                      className="ms-day-row"
                      onClick={() => onOpenFeature("days")}
                    >
                      <div>
                        <strong>{str(entity, "name", str(entity, "title"))}</strong>
                        <small>{next}</small>
                      </div>
                      {days === 0 ? (
                        <span className="ms-day-today">今天</span>
                      ) : (
                        <span className="ms-day-count">
                          <b>{days}</b>
                          <span>天</span>
                        </span>
                      )}
                    </div>
                  </React.Fragment>
                ))}
              </div>
            </section>
          );
        }

        if (card === "metrics") {
          if (metrics.length === 0) return null;
          return (
            <section
              className="ms-card"
              key="metrics"
              onClick={() => onOpenFeature("metrics")}
            >
              <div className="ms-card-head">
                <span className="ms-card-icon">
                  <Icon name="metrics" size={15} />
                </span>
                <span className="ms-card-title">每日指标</span>
                <span className="ms-card-meta">
                  <Icon name="chevron-right" size={13} />
                </span>
              </div>
              <div className="ms-metrics-row">
                {metrics.slice(0, 3).map((m) => {
                  const v = metricReadings.get(m.id)?.get(day);
                  return (
                    <div className="ms-metric-cell" key={m.id}>
                      <small>{str(m, "name", str(m, "title"))}</small>
                      <strong>
                        {v?.value == null ? "—" : v.value}
                        {str(m, "unit") && <em>{str(m, "unit")}</em>}
                      </strong>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        }

        return null;
      })}

      {running && timerMenuSessionId === running.id && (
        <div
          className="ms-sheet-backdrop"
          onClick={() => setTimerMenuSessionId(null)}
        >
          <div
            className="ms-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="本次计时"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ms-sheet-head">
              <strong>本次计时</strong>
              <button
                type="button"
                className="ms-sheet-done"
                onClick={() => setTimerMenuSessionId(null)}
              >
                关闭
              </button>
            </div>
            <div className="ms-sheet-list">
              <button
                type="button"
                className="ms-sheet-row"
                onClick={() => {
                  setTimerMenuSessionId(null);
                  perform(controlSession(running, "finish"));
                }}
              >
                <span>{isPomodoro(running) ? "提前结束（计入总时长）" : "结束并保存"}</span>
              </button>
              <button
                type="button"
                className="ms-sheet-row danger"
                onClick={() => {
                  setTimerMenuSessionId(null);
                  perform(controlSession(running, "cancel"));
                }}
              >
                <span>{isPomodoro(running) ? "废弃不计入" : "取消本次计时"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {arranging && (
        <div className="ms-sheet-backdrop" onClick={() => setArranging(false)}>
          <div className="ms-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="ms-sheet-head">
              <strong>调整今日</strong>
              <button
                type="button"
                className="ms-sheet-done"
                onClick={() => setArranging(false)}
              >
                完成
              </button>
            </div>
            <div className="ms-sheet-list">
              {(() => {
                const allowed = ALL_TODAY_CARDS.filter(
                  (card) => card.key !== "focus" || isEnabled("focus"),
                );
                const allowedKeys = new Set(allowed.map((c) => c.key));
                const byKey = new Map(allowed.map((c) => [c.key, c]));
                const visibleEnabled = cardOrder.filter((k) => allowedKeys.has(k));
                const orderedCards = [
                  ...visibleEnabled.map((k) => byKey.get(k)!),
                  ...allowed.filter((c) => !visibleEnabled.includes(c.key)),
                ];
                return orderedCards.map((card) => {
                  const enabled = visibleEnabled.includes(card.key);
                  const visIdx = visibleEnabled.indexOf(card.key);
                  const swapVisible = (delta: -1 | 1) => {
                    const targetKey = visibleEnabled[visIdx + delta];
                    if (!targetKey) return;
                    const a = cardOrder.indexOf(card.key);
                    const b = cardOrder.indexOf(targetKey);
                    if (a < 0 || b < 0) return;
                    const next = [...cardOrder];
                    [next[a], next[b]] = [next[b], next[a]];
                    setCardOrder(next);
                  };
                  return (
                    <div className="ms-sheet-row" key={card.key}>
                      <span>{card.name}</span>
                      <span className="ms-order-btns">
                        {enabled && visIdx > 0 && (
                          <button
                            type="button"
                            className="ms-mini-pill"
                            aria-label={`上移 ${card.name}`}
                            onClick={() => swapVisible(-1)}
                          >
                            ↑
                          </button>
                        )}
                        {enabled && visIdx < visibleEnabled.length - 1 && (
                          <button
                            type="button"
                            className="ms-mini-pill"
                            aria-label={`下移 ${card.name}`}
                            onClick={() => swapVisible(1)}
                          >
                            ↓
                          </button>
                        )}
                        <button
                          type="button"
                          className={"ms-mini-pill" + (enabled ? " on" : "")}
                          onClick={() => {
                            setCardOrder(
                              enabled
                                ? cardOrder.filter((k) => k !== card.key)
                                : [...cardOrder, card.key],
                            );
                          }}
                        >
                          {enabled ? "显示" : "隐藏"}
                        </button>
                      </span>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function MobileTaskRow({
  task,
  blocked,
  todayIso,
  now,
  onOpen,
}: {
  task: Task;
  blocked: boolean;
  todayIso: string;
  now: number;
  onOpen: () => void;
}) {
  const done = task.status === "completed";
  const late = taskOverdueDays(task, todayIso);
  const countdown = deadlineCountdown(task, now);
  return (
    <div className="ms-task-line">
      <button
        type="button"
        className="ms-ring-btn"
        disabled={blocked}
        aria-label={(done ? "恢复 " : "完成 ") + task.title}
        style={{ opacity: blocked ? 0.35 : 1 }}
        onClick={() => perform(enqueue(done ? "reopen" : "complete", task.id))}
      >
        <span className={"ms-ring" + (done ? " done" : "")}>
          {done && <Icon name="check" size={12} />}
        </span>
      </button>
      <button type="button" className="ms-task-body" onClick={onOpen}>
        <span className={"ms-task-title" + (done ? " done" : "")}>
          {task.title}
        </span>
        {blocked ? (
          <span className={"ms-task-sub" + (late > 0 ? " danger" : " amber")}>
            {late > 0
              ? `等前置 · 晚了 ${late} 天`
              : countdown
                ? `等前置 · ${countdown}`
                : "等前置"}
          </span>
        ) : late > 0 ? (
          <span className="ms-task-sub danger">
            {`晚了 ${late} 天 · ${scheduleLabel(task.schedule)}`}
            {task.scheduleTime ? " " + task.scheduleTime : ""}
          </span>
        ) : task.schedule.kind !== "unscheduled" ? (
          <span className="ms-task-sub">
            {countdown ?? scheduleLabel(task.schedule)}
            {task.scheduleTime ? " " + task.scheduleTime : ""}
          </span>
        ) : null}
      </button>
    </div>
  );
}

/* ─────────────────────────── 2. ShortcutsScreen (Hub.swift 1:1) ─────────────────────────── */

function MobileShortcutsScreen({
  onOpenFeature,
  editing,
  setEditing,
}: {
  onOpenFeature: (key: FeatureKey) => void;
  editing: boolean;
  setEditing: (v: boolean) => void;
}) {
  const { isEnabled } = useReleaseChannel();
  const { entities: sessions } = useEntities("session");
  const hasRunning = sessions.some((s) =>
    ["running", "paused"].includes(str(s, "status")),
  );
  const [stored, setStored] = usePreference<FeatureKey[]>("studio-shortcuts", [
    "focus",
    "schedule",
    "practice",
    "expenses",
    "chronicle",
    "habits",
    "tasks",
    "achievements",
  ]);

  const activeKeys = stored.filter(
    (k) =>
      features.some((f) => f.key === k) &&
      !["home", "departments", "discover", "settings"].includes(k) &&
      isEnabled(k),
  );
  const addable = features.filter(
    (f) =>
      !["home", "departments", "discover", "settings"].includes(f.key) &&
      isEnabled(f.key) &&
      !activeKeys.includes(f.key),
  );

  return (
    <>
      <div className="ms-display-head">
        <h1>快捷入口</h1>
      </div>
      <div className="ms-icon-grid">
        {activeKeys.map((key) => (
          <button
            key={key}
            type="button"
            className="ms-icon-item"
            onClick={() => onOpenFeature(key)}
          >
            <span className="ms-squircle">
              <Icon name={key} size={25} />
              {key === "practice" && hasRunning && <span className="ms-live-pip" />}
            </span>
            <span className="ms-icon-label">{feature(key).name}</span>
          </button>
        ))}
        <button
          type="button"
          className="ms-icon-item"
          onClick={() => setEditing(true)}
        >
          <span className="ms-squircle ghost">
            <Icon name="plus" size={24} />
          </span>
          <span className="ms-icon-label ghost">添加</span>
        </button>
      </div>

      {editing && (
        <div className="ms-sheet-backdrop" onClick={() => setEditing(false)}>
          <div className="ms-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="ms-sheet-head">
              <strong>快捷入口</strong>
              <button
                type="button"
                className="ms-sheet-done"
                onClick={() => setEditing(false)}
              >
                完成
              </button>
            </div>
            <div className="ms-section-label">已添加</div>
            <div className="ms-sheet-list">
              {activeKeys.map((key, idx) => (
                <div className="ms-sheet-row" key={key}>
                  <span className="ms-sheet-row-left">
                    <Icon name={key} size={17} />
                    <span>{feature(key).name}</span>
                  </span>
                  <span className="ms-order-btns">
                    {idx > 0 && (
                      <button
                        type="button"
                        className="ms-mini-pill"
                        onClick={() => {
                          const next = [...activeKeys];
                          [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                          setStored(next);
                        }}
                      >
                        ↑
                      </button>
                    )}
                    <button
                      type="button"
                      className="ms-mini-pill"
                      onClick={() => setStored(activeKeys.filter((k) => k !== key))}
                    >
                      移除
                    </button>
                  </span>
                </div>
              ))}
            </div>
            {addable.length > 0 && (
              <>
                <div className="ms-section-label">可添加</div>
                <div className="ms-sheet-list">
                  {addable.map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      className="ms-sheet-row"
                      onClick={() => setStored([...activeKeys, f.key])}
                    >
                      <span className="ms-sheet-row-left">
                        <Icon name={f.key} size={17} />
                        <span>{f.name}</span>
                      </span>
                      <Icon name="plus" size={16} />
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/* ─────────────────────────── 3. DepartmentsScreen & Detail (Hub.swift 1:1) ─────────────────────────── */

function MobileFolderEditorSheet({
  title,
  initialName,
  initialIcon,
  initialFeatures,
  onClose,
  onSave,
  onDelete,
}: {
  title: string;
  initialName: string;
  initialIcon: string;
  initialFeatures: string[];
  onClose: () => void;
  onSave: (next: { name: string; features: string[]; icon: string }) => Promise<void>;
  onDelete?: () => Promise<void>;
}) {
  const { isEnabled } = useReleaseChannel();
  const [name, setName] = useState(initialName);
  const [icon, setIcon] = useState(initialIcon);
  const [selected, setSelected] = useState<string[]>(initialFeatures);
  const available = useMemo(
    () => FOLDER_FEATURE_KEYS.filter(isEnabled),
    [isEnabled],
  );

  function toggle(key: string) {
    setSelected((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  }

  return (
    <div className="ms-sheet-backdrop" onClick={onClose}>
      <div className="ms-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="ms-sheet-head">
          <strong>{title}</strong>
          <button type="button" className="ms-sheet-done" onClick={onClose}>
            取消
          </button>
        </div>
        <div className="ms-sheet-form">
          <input
            placeholder="文件夹名称"
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
          />
          <div style={{ fontSize: 12, opacity: 0.65 }}>文件夹图标</div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(6, minmax(0, 1fr))",
              gap: 6,
            }}
          >
            <button
              type="button"
              className={"ms-chip" + (icon === "letter" ? " active" : "")}
              style={{ height: 36, padding: 0, justifyContent: "center" }}
              onClick={() => setIcon("letter")}
            >
              {name.trim().slice(0, 1) || "字"}
            </button>
            {FOLDER_ICON_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                className={"ms-chip" + (icon === opt.key ? " active" : "")}
                style={{ height: 36, padding: 0, justifyContent: "center" }}
                aria-label={opt.label}
                onClick={() => setIcon(opt.key)}
              >
                <Icon name={opt.key} size={17} />
              </button>
            ))}
          </div>
          <div style={{ fontSize: 12, opacity: 0.65 }}>
            选择要放进来的功能（已选 {selected.length} 项）
          </div>
          <div className="ms-chip-bar" style={{ flexWrap: "wrap", overflowX: "visible" }}>
            {available.map((key) => {
              const active = selected.includes(key);
              return (
                <button
                  key={key}
                  type="button"
                  className={"ms-chip" + (active ? " active" : "")}
                  onClick={() => toggle(key)}
                >
                  {feature(key).name}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="ms-sheet-primary"
            disabled={!name.trim()}
            onClick={() =>
              perform(
                onSave({ name: name.trim(), features: selected, icon }).then(onClose),
              )
            }
          >
            保存
          </button>
          {onDelete && (
            <button
              type="button"
              className="ms-chip"
              style={{ color: "var(--danger, #ff6b6b)", alignSelf: "center" }}
              onClick={() => {
                if (
                  window.confirm(
                    `确定删除文件夹「${initialName}」吗？\n不会删除里面任何功能的真实数据。`,
                  )
                ) {
                  void perform(onDelete().then(onClose));
                }
              }}
            >
              删除文件夹
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function MobileDepartmentsScreen({
  onOpenDept,
  creating,
  setCreating,
}: {
  onOpenDept: (id: string) => void;
  creating: boolean;
  setCreating: (v: boolean) => void;
}) {
  const {
    folders,
    missingBuiltins,
    createFolder,
    restoreDefaultFolders,
  } = useDepartmentFolders();
  const [scope, setScope] = useState<"all" | "common">("all");
  const { isPinned, togglePin } = usePinnedDepartmentFolders();
  const [pinNotice, setPinNotice] = useState("");
  const pinTimerRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (pinTimerRef.current !== null) window.clearTimeout(pinTimerRef.current);
  }, []);

  function handleTogglePin(dept: (typeof folders)[number]) {
    const wasPinned = isPinned(dept);
    togglePin(dept);
    setPinNotice(wasPinned ? `已移出「常用」：${dept.name}` : `已加入「常用」：${dept.name}`);
    if (pinTimerRef.current !== null) window.clearTimeout(pinTimerRef.current);
    pinTimerRef.current = window.setTimeout(() => setPinNotice(""), 2000);
  }

  const commonCount = folders.filter(isPinned).length;
  const shown = scope === "common" ? folders.filter(isPinned) : folders;

  return (
    <>
      <div className="ms-display-head">
        <h1>部门</h1>
      </div>
      <div className="ms-chip-bar">
        <button
          type="button"
          className={"ms-chip" + (scope === "all" ? " active" : "")}
          onClick={() => setScope("all")}
        >
          全部文件夹 {folders.length}
        </button>
        <button
          type="button"
          className={"ms-chip" + (scope === "common" ? " active" : "")}
          onClick={() => setScope("common")}
        >
          常用 {commonCount}
        </button>
        {missingBuiltins.length > 0 && (
          <button
            type="button"
            className="ms-chip"
            onClick={() => perform(restoreDefaultFolders())}
          >
            恢复默认
          </button>
        )}
      </div>

      <div className="ms-icon-grid">
        {shown.map((dept) => {
          const mark = resolveFolderIconKey(dept.icon);
          const pinned = isPinned(dept);
          return (
            <button
              key={dept.id}
              type="button"
              className="ms-icon-item"
              onClick={() => onOpenDept(dept.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                handleTogglePin(dept);
              }}
            >
              <span className="ms-squircle dept">
                {mark ? (
                  <Icon name={mark} size={26} />
                ) : (
                  <span className="ms-squircle-serif">{dept.name.slice(0, 1)}</span>
                )}
                {pinned && <span className="ms-pin-pip" aria-label="常用" />}
              </span>
              <span className="ms-icon-label">{dept.name}</span>
            </button>
          );
        })}
        <button
          type="button"
          className="ms-icon-item"
          onClick={() => setCreating(true)}
        >
          <span className="ms-squircle ghost">
            <Icon name="plus" size={24} />
          </span>
          <span className="ms-icon-label ghost">新建文件夹</span>
        </button>
      </div>
      {pinNotice && (
        <div className="ms-empty-note" style={{ textAlign: "center", paddingTop: 6 }}>
          {pinNotice}
        </div>
      )}

      {creating && (
        <MobileFolderEditorSheet
          title="新建文件夹"
          initialName=""
          initialIcon="dept-folder"
          initialFeatures={[]}
          onClose={() => setCreating(false)}
          onSave={async (next) => {
            await createFolder(next.name, next.features, next.icon);
          }}
        />
      )}
    </>
  );
}

function MobileDepartmentDetail({
  deptId,
  onOpenDomain,
  onOpenFeature,
  onDeleted,
}: {
  deptId: string;
  onOpenDomain: (id: string, name: string) => void;
  onOpenFeature: (key: FeatureKey) => void;
  onDeleted: () => void;
}) {
  const { folders, saveFolder, deleteFolder } = useDepartmentFolders();
  const [editing, setEditing] = useState(false);
  useBackDismiss(editing, () => setEditing(false));
  const folder = folders.find((f) => f.id === deptId);
  const academy = folder?.builtinKey === "中科院";
  const featureKeys = (folder?.visibleKeys ?? []).filter(key => !academy || key !== "notes");

  return (
    <>
      {folder && (
        <MobileToolbar>
          <InkNavIcon
            icon="ellipsis"
            label="编辑文件夹"
            onClick={() => setEditing(true)}
          />
        </MobileToolbar>
      )}
      {academy && <AcademyDirectory onOpen={onOpenDomain} onLibrary={() => onOpenFeature("notes")} />}
      {featureKeys.length > 0 && <div className="ms-icon-grid">
        {featureKeys.map((key) => (
          <button
            key={key}
            type="button"
            className="ms-icon-item"
            onClick={() => onOpenFeature(key)}
          >
            <span className="ms-squircle">
              <Icon name={key} size={25} />
            </span>
            <span className="ms-icon-label">{feature(key).name}</span>
          </button>
        ))}
      </div>}
      {!academy && featureKeys.length === 0 && (
        <div className="ms-empty-note">
          这个文件夹里还没有功能，点右上角图标添加。
        </div>
      )}
      {editing && folder && (
        <MobileFolderEditorSheet
          title="编辑文件夹"
          initialName={folder.name}
          initialIcon={resolveFolderIconKey(folder.icon) ?? "letter"}
          initialFeatures={folder.features}
          onClose={() => setEditing(false)}
          onSave={async (next) => {
            await saveFolder(folder, next);
          }}
          onDelete={async () => {
            await deleteFolder(folder);
            onDeleted();
          }}
        />
      )}
    </>
  );
}

/* ─────────────────────────── 4. ReviewScreen (Hub.swift 1:1) ─────────────────────────── */

function MobileReviewScreen() {
  const [month, setMonth] = useCurrentPeriod(monthNow());
  const { entities: sessions } = useEntities("session", "habit", "habitRule");
  const dated = useDatedEntities(
    month + "-01",
    month + "-31",
    "expense",
    "journal",
    "habitLog",
  );
  const { tasks } = useTasks();

  const summary = useMemo(
    () =>
      timeSummary(
        sessions.filter((e) => e.type === "session"),
        Date.now(),
      ),
    [sessions],
  );
  const monthSeconds = useMemo(
    () =>
      Object.entries(summary.daily)
        .filter(([d]) => d.startsWith(month))
        .reduce((a, [, v]) => a + v, 0),
    [summary, month],
  );
  const spend = useMemo(
    () =>
      dated
        .filter((e) => e.type === "expense")
        .reduce((a, e) => a + net(e), 0n),
    [dated],
  );
  const doneTasks = useMemo(
    () =>
      tasks.filter((t) => {
        if (t.status !== "completed") return false;
        if (t.completedAt) return t.completedAt.startsWith(month);
        if (t.schedule.kind === "day" || t.schedule.kind === "deadline") {
          return t.schedule.date.startsWith(month);
        }
        return false;
      }).length,
    [tasks, month],
  );
  const habitLogsCount = useMemo(() => {
    const allRef = [...sessions, ...dated];
    const habits = sessions.filter(
      (e) => e.type === "habit" && e.data.status !== "archived",
    );
    let count = 0;
    for (const h of habits) {
      const logs = latestHabitLogs(h.id, dated);
      for (const [d, log] of logs) {
        if (!d.startsWith(month)) continue;
        if (habitDone(h, log, habitRule(h, d, allRef))) count++;
      }
    }
    return count;
  }, [sessions, dated, month]);
  const lines = useMemo(
    () =>
      dated.filter((e) => e.type === "journal" && e.data.kind === "chronicle"),
    [dated],
  );
  const days = useMemo(
    () =>
      Array.from(new Set(lines.map((l) => str(l, "day")))).sort((a, b) =>
        b.localeCompare(a),
      ),
    [lines],
  );

  return (
    <>
      <div className="ms-display-head">
        <h1>回顾</h1>
      </div>
      <div className="ms-month-bar">
        <button
          type="button"
          aria-label="上一月"
          onClick={() => setMonth(shiftMonth(month, -1))}
        >
          <Icon name="chevron-left" size={16} />
        </button>
        <span className="ms-month-title">{monthTitle(month)}</span>
        <button
          type="button"
          aria-label="下一月"
          onClick={() => setMonth(shiftMonth(month, 1))}
        >
          <Icon name="chevron-right" size={16} />
        </button>
        {month !== monthNow() && (
          <button
            type="button"
            className="ms-month-today"
            onClick={() => setMonth(monthNow())}
          >
            本月
          </button>
        )}
      </div>

      <div className="ms-review-grid">
        <div className="ms-review-tile">
          <div className="ms-review-tile-head">
            <Icon name="practice" size={14} />
            <span>推进</span>
          </div>
          <strong>{formatSpan(monthSeconds)}</strong>
        </div>
        <div className="ms-review-tile">
          <div className="ms-review-tile-head">
            <Icon name="expenses" size={14} />
            <span>花销</span>
          </div>
          <strong>{money(spend)}</strong>
        </div>
        <div className="ms-review-tile">
          <div className="ms-review-tile-head">
            <Icon name="tasks" size={14} />
            <span>完成任务</span>
          </div>
          <strong>{doneTasks}</strong>
        </div>
        <div className="ms-review-tile">
          <div className="ms-review-tile-head">
            <Icon name="habits" size={14} />
            <span>习惯完成</span>
          </div>
          <strong>{habitLogsCount} 次</strong>
        </div>
      </div>

      <section className="ms-card">
        <div className="ms-card-head">
          <span className="ms-card-icon">
            <Icon name="chronicle" size={15} />
          </span>
          <span className="ms-card-title">这个月发生的事</span>
          <span className="ms-card-meta">{lines.length} 件</span>
        </div>
        <div className="ms-stack-rows">
          {days.map((d, idx) => (
            <React.Fragment key={d}>
              {idx > 0 && <div className="ms-hairline inset-44" />}
              <div className="ms-review-day">
                <span className="ms-review-day-num">{Number(d.slice(8, 10))}</span>
                <div className="ms-review-day-lines">
                  {lines
                    .filter((l) => str(l, "day") === d)
                    .map((l) => (
                      <p key={l.id}>{str(l, "body")}</p>
                    ))}
                </div>
              </div>
            </React.Fragment>
          ))}
          {lines.length === 0 && (
            <div className="ms-empty-note">这个月还没有记录</div>
          )}
        </div>
      </section>
    </>
  );
}

/* ─────────────────────────── 5. SearchScreen (Hub.swift 1:1) ─────────────────────────── */

type MobileSearchResult = {
  id: string;
  entityType: string;
  recordId: string;
  day?: string;
  title: string;
  meta: string;
  target: FeatureKey;
};

function MobileSearchScreen({
  onOpenResult,
  onInputFocusChange,
}: {
  onOpenResult: (result: MobileSearchResult) => void;
  onInputFocusChange?: (focused: boolean) => void;
}) {
  const { isEnabled } = useReleaseChannel();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const searchable = useEverything(Boolean(needle));
  const { tasks } = useTasks();
  const searchDay = today();
  const searchNow = useHourlyRefresh(
    Boolean(needle) && isEnabled("tasks") && hasTodayDeadline(tasks, searchDay),
  );

  const results = useMemo(() => {
    if (!needle) return [];
    const rows: MobileSearchResult[] = [];
    const seen = new Set<string>();
    if (isEnabled("tasks")) {
      for (const t of tasks) {
        if (t.title.toLowerCase().includes(needle)) {
          const dedupKey = "task:" + t.id;
          if (!seen.has(dedupKey)) {
            seen.add(dedupKey);
            const sched =
              deadlineCountdown(t, searchNow) ?? scheduleLabel(t.schedule);
            rows.push({
              id: dedupKey,
              entityType: "task",
              recordId: t.id,
              title: t.title,
              meta: "任务 · " + sched,
              target: "tasks",
            });
          }
        }
        if (rows.length >= 60) break;
      }
    }
    for (const e of searchable) {
      if (rows.length >= 100) break;
      if (e.deleted || e.type === "workspaceConfig") continue;
      const target = entityFeature(e);
      if (!target || !isEnabled(target)) continue;
      const dedupKey = `${e.type}:${e.id}`;
      if (seen.has(dedupKey)) continue;
      const textFields = [
        e.data.title,
        e.data.name,
        e.data.text,
        e.data.body,
        e.data.note,
        e.data.detail,
        e.data.summary,
        e.data.source,
        e.data.author,
        e.data.location,
        e.data.approxTime,
        e.data.symbol,
        e.data.nextAction,
        e.data.acceptanceCriteria,
        ...(Array.isArray(e.data.tags) ? e.data.tags : []),
      ];
      if (
        textFields.some(
          (v) => typeof v === "string" && v.toLowerCase().includes(needle),
        )
      ) {
        const title = str(
          e,
          "title",
          str(e, "name", str(e, "text", str(e, "body")).slice(0, 80)),
        );
        if (!title) continue;
        seen.add(dedupKey);
        const when = str(e, "startDay", str(e, "day", e.updatedAt.slice(0, 10)));
        rows.push({
          id: dedupKey,
          entityType: e.type,
          recordId: e.id,
          day: e.type === "calendarEvent" ? str(e, "startDay") || undefined : undefined,
          title,
          meta: `${KIND_LABELS[e.type] ?? e.type} · ${when}`,
          target,
        });
      }
    }
    return rows;
  }, [needle, searchable, tasks, isEnabled, searchNow]);

  return (
    <>
      <div className="ms-display-head">
        <h1>搜索</h1>
      </div>
      <div className="ms-search-bar">
        <Icon name="discover" size={16} />
        <input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          placeholder="文章、记录、任务、消费…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => onInputFocusChange?.(true)}
          onBlur={() => onInputFocusChange?.(false)}
        />
        {query && (
          <button
            type="button"
            className="ms-search-clear"
            aria-label="清空"
            onClick={() => setQuery("")}
          >
            <Icon name="close" size={12} />
          </button>
        )}
      </div>
      {needle && results.length > 0 && (
        <div className="ms-search-card">
          {results.map((r, idx) => (
            <React.Fragment key={r.id}>
              {idx > 0 && <div className="ms-hairline" />}
              <button
                type="button"
                className="ms-search-row"
                onClick={() => onOpenResult(r)}
              >
                <strong>{r.title}</strong>
                <small>{r.meta}</small>
              </button>
            </React.Fragment>
          ))}
        </div>
      )}
      {needle && results.length === 0 && (
        <div className="ms-empty-note" style={{ paddingLeft: 6 }}>
          没有找到相关记录
        </div>
      )}
    </>
  );
}

/* ─────────────────────────── Quick Capture Sheet ─────────────────────────── */

function QuickCaptureSheet({
  kind,
  onClose,
}: {
  kind: QuickCaptureKind;
  onClose: () => void;
}) {
  const day = today();
  const { entities: categories } = useEntities("category");
  const [text, setText] = useState("");
  const [amount, setAmount] = useState("");
  const [categoryChoice, setCategoryChoice] = useState<string | null>(null);
  const [necessaryChoice, setNecessary] = useState<boolean | null>(null);
  const [schedule, setSchedule] = useState<"today" | "recent" | "unscheduled">("today");
  const [saving, setSaving] = useState(false);
  const parents = categories.filter((row) => !str(row, "parentId"));
  const defaultParent = defaultCaptureCategory(parents);
  const defaultChild = defaultParent && defaultCaptureChild(categories, defaultParent);
  const selectedId = categoryChoice ?? defaultChild?.id ?? defaultParent?.id ?? "";
  const selected = categories.find((row) => row.id === selectedId);
  const parentId = str(selected, "parentId");
  const categoryId = parentId || selectedId;
  const necessary = necessaryChoice ?? (parents.find((row) => row.id === categoryId)?.data.necessary !== false);

  const heading =
    kind === "chronicle"
      ? "记一件事"
      : kind === "expense"
        ? "记一笔花销"
        : kind === "task"
          ? "添加任务"
          : kind === "idea"
            ? "暂存想法"
            : "收集原料";

  const parsedMinor = kind === "expense" ? parsePositiveMinor(amount) : null;

  async function submit() {
    if (saving) return;
    setSaving(true);
    try {
      if (kind === "chronicle" || kind === "raw") {
        if (!text.trim()) return;
        await put("journal", { kind, day, body: text.trim() });
      } else if (kind === "idea") {
        if (!text.trim()) return;
        await put("idea", {
          body: text.trim(),
          day,
          status: "pending",
        });
      } else if (kind === "task") {
        if (!text.trim()) return;
        await enqueue(
          "create",
          crypto.randomUUID(),
          text.trim(),
          schedule === "today"
            ? { kind: "day", date: day }
            : schedule === "recent"
              ? { kind: "recent" }
              : { kind: "unscheduled" },
        );
      } else if (kind === "expense") {
        if (!parsedMinor || !text.trim()) return;
        await put("expense", {
          title: text.trim(),
          day,
          amountMinor: parsedMinor,
          ...(categoryId ? { categoryId } : {}),
          ...(parentId ? { subcategoryId: selectedId } : {}),
          necessary,
          mode: "immediate",
        });
      }
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="ms-sheet-backdrop" onClick={onClose}>
      <div className="ms-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="ms-sheet-head">
          <strong>{heading}</strong>
          <button type="button" className="ms-sheet-done" onClick={onClose}>
            取消
          </button>
        </div>
        <div className="ms-sheet-form">
          {kind === "expense" ? (
            <>
              <input
                inputMode="decimal"
                placeholder="金额（元，如 28.5）"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                autoFocus
              />
              <input
                placeholder="项目名称（如 午餐）"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              {categories.length > 0 && (
                <select
                  aria-label="选择消费分类"
                  value={selectedId}
                  onChange={(e) => {
                    const id = e.target.value;
                    const parent = parents.find((row) => row.id === id);
                    setCategoryChoice((parent && defaultCaptureChild(categories, parent)?.id) ?? id);
                  }}
                >
                  <option value="">待分类</option>
                  {parents.flatMap((parent) => [parent, ...captureChildren(categories, parent)]).map((c) => (
                    <option key={c.id} value={c.id}>
                      {str(c, "name")}
                    </option>
                  ))}
                </select>
              )}
              <div className="ms-chip-bar">
                <button
                  type="button"
                  className={"ms-chip" + (necessary ? " active" : "")}
                  onClick={() => setNecessary(true)}
                >
                  必要
                </button>
                <button
                  type="button"
                  className={"ms-chip" + (!necessary ? " active" : "")}
                  onClick={() => setNecessary(false)}
                >
                  非必要
                </button>
              </div>
            </>
          ) : kind === "task" ? (
            <>
              <input
                placeholder="任务名称"
                value={text}
                onChange={(e) => setText(e.target.value)}
                autoFocus
              />
              <div className="ms-chip-bar">
                {(
                  [
                    ["today", "今天"],
                    ["recent", "近期"],
                    ["unscheduled", "无日期"],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    className={"ms-chip" + (schedule === k ? " active" : "")}
                    onClick={() => setSchedule(k)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <textarea
              placeholder="写下内容…"
              value={text}
              onChange={(e) => setText(e.target.value)}
              autoFocus
            />
          )}
          <button
            type="button"
            className="ms-sheet-primary"
            disabled={
              saving ||
              !text.trim() ||
              (kind === "expense" && !parsedMinor)
            }
            onClick={() => perform(submit())}
          >
            {saving ? "正在保存…" : "保存"}
          </button>
        </div>
      </div>
    </div>
  );
}
