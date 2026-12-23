import React, { useEffect, useState } from "react";
import { isPomodoro } from "../../../../modules/practice/index.ts";
import type { AnyEntity as Entity } from "../data/entities.ts";
import { perform, str, usePreference } from "../ui/shared.tsx";
import { Icon } from "../ui/Icon.tsx";
import { PracticeTimerModePicker, Timer, controlSession, startPracticeSession } from "./PracticeTimer.tsx";
import {
  bindPracticeShortcut, hasMacPracticeShortcut, observePracticeShortcutBinding, practiceShortcutTarget, samePracticeTarget,
} from "./mac-practice-shortcut.ts";
import {
  readHomePracticeTarget,
  rememberHomePracticeTarget,
  subscribeHomePracticeTarget,
} from "../data/practice-sessions.ts";
import type { Navigate } from "../navigation.ts";

export function HomePractice({
  entities,
  navigate,
}: {
  entities: Entity[];
  navigate: Navigate;
}) {
  const domains = entities.filter((e) => e.type === "domain");
  const [domainId] = usePreference("practice-domain", "");
  const [savedHomeTarget, setSavedHomeTarget] = useState(readHomePracticeTarget);
  useEffect(() => {
    setSavedHomeTarget(readHomePracticeTarget());
    return subscribeHomePracticeTarget(() =>
      setSavedHomeTarget(readHomePracticeTarget()),
    );
  }, []);
  const [saving, setSaving] = useState(false);
  const [bound, setBound] = useState(practiceShortcutTarget);
  useEffect(() => observePracticeShortcutBinding(() => setBound(practiceShortcutTarget())), []);

  const preferredDomainId = savedHomeTarget?.domainId ?? domainId;
  const matchedDomain = domains.find((e) => e.id === preferredDomainId);
  const domain =
    matchedDomain ??
    domains.find((e) => e.data.focused) ??
    domains[0];
  const activities = entities.filter(
    (e) =>
      e.type === "activity" &&
      e.data.domainId === domain?.id &&
      !e.data.archived,
  );
  const sameSavedDomain = Boolean(
    matchedDomain && savedHomeTarget?.domainId === domain?.id,
  );
  const rawActivityId = sameSavedDomain ? (savedHomeTarget?.activityId ?? "") : "";
  const activityId =
    rawActivityId && activities.some((e) => e.id === rawActivityId)
      ? rawActivityId
      : "";
  const sameSavedActivity = !rawActivityId || activityId === rawActivityId;
  const problems = entities.filter(
    (e) =>
      e.type === "problem" &&
      e.data.domainId === domain?.id &&
      (!activityId || e.data.activityId === activityId) &&
      e.data.status !== "discarded" &&
      e.data.status !== "resolved",
  );
  const rawProblemId =
    sameSavedDomain && sameSavedActivity ? (savedHomeTarget?.problemId ?? "") : "";
  const problemId =
    rawProblemId && problems.some((e) => e.id === rawProblemId)
      ? rawProblemId
      : "";
  const solutions = entities.filter(
    (e) =>
      e.type === "solution" &&
      e.data.problemId === problemId &&
      e.data.status !== "discarded" &&
      e.data.status !== "resolved",
  );
  const rawSolutionId =
    sameSavedDomain && sameSavedActivity && problemId
      ? (savedHomeTarget?.solutionId ?? "")
      : "";
  const solutionId =
    rawSolutionId && solutions.some((e) => e.id === rawSolutionId)
      ? rawSolutionId
      : "";

  const target = domain ? {
    domainId: domain.id,
    ...(activityId ? { activityId } : {}),
    ...(problemId ? { problemId } : {}),
    ...(solutionId ? { solutionId } : {}),
  } : null;
  const selected = entities.find((e) => e.id === (solutionId || problemId || activityId));
  const title = selected ? str(selected, "title", str(selected, "name")) : str(domain, "name");
  const isBound = Boolean(bound && target && samePracticeTarget(bound, target));
  const running = entities.find(
    (e) =>
      e.type === "session" && ["running", "paused"].includes(str(e, "status")),
  );
  function updateTarget(next: {
    domainId: string;
    activityId?: string;
    problemId?: string;
    solutionId?: string;
  }) {
    rememberHomePracticeTarget(next);
    setSavedHomeTarget(readHomePracticeTarget());
  }
  function solutionPath(entity: Entity): string {
    const names = [str(entity, "title")];
    const seen = new Set([entity.id]);
    let parent = solutions.find((e) => e.id === entity.data.parentId);
    while (parent && !seen.has(parent.id)) {
      seen.add(parent.id);
      names.unshift(str(parent, "title"));
      parent = solutions.find((e) => e.id === parent!.data.parentId);
    }
    return names.join(" / ");
  }
  async function start() {
    if (!target || running || saving) return;
    setSaving(true);
    try {
      await startPracticeSession(target, title);
    } finally {
      setSaving(false);
    }
  }
  return running ? (
    <div className="home-session">
      <div className="session-label">
        <span className="status-dot" />
        {running.data.status === "paused" ? "已暂停" : isPomodoro(running) ? "番茄钟" : "正在推进"}
        <span>
          {str(
            entities.find((e) => e.id === running.data.domainId),
            "name",
          )}
        </span>
      </div>
      <h3>{str(running, "title")}</h3>
      <Timer session={running} />
      <div className="form-actions">
        <button
          className="primary"
          onClick={() =>
            perform(
              controlSession(
                running,
                running.data.status === "running" ? "pause" : "resume",
              ),
            )
          }
        >
          {running.data.status === "running" ? "暂停" : "继续"}
        </button>
        <button onClick={() => perform(controlSession(running, "finish"))}>
          结束
        </button>
        <button
          title={isPomodoro(running) ? "误触废弃，不计入时长与番茄钟" : undefined}
          onClick={() => perform(controlSession(running, "cancel"))}
        >
          {isPomodoro(running) ? "废弃不计入" : "取消误触"}
        </button>
        <button className="muted" onClick={() => navigate("practice")}>
          记录进展
        </button>
      </div>
    </div>
  ) : (
    <div className="home-practice">
      <p className="home-intro">选定方向，从这一刻开始。</p>
      {domains.length ? (
        <>
          <div className="quick-start-fields">
            <label>
              领域
              <select
                aria-label="快速推进领域"
                value={domain?.id ?? ""}
                onChange={(e) => {
                  updateTarget({ domainId: e.target.value });
                }}
              >
                {domains.map((e) => (
                  <option key={e.id} value={e.id}>
                    {str(e, "name")}
                  </option>
                ))}
              </select>
            </label>
            <label>
              子领域
              <select
                aria-label="快速推进子领域"
                value={activityId}
                onChange={(e) => {
                  if (!domain) return;
                  updateTarget({
                    domainId: domain.id,
                    activityId: e.target.value || undefined,
                  });
                }}
              >
                <option value="">直接推进领域</option>
                {activities.map((e) => (
                  <option key={e.id} value={e.id}>
                    {str(e, "name")}
                  </option>
                ))}
              </select>
            </label>
            <label>
              问题 · 可选
              <select
                aria-label="快速推进问题"
                value={problemId}
                onChange={(e) => {
                  if (!domain) return;
                  updateTarget({
                    domainId: domain.id,
                    activityId: activityId || undefined,
                    problemId: e.target.value || undefined,
                  });
                }}
              >
                <option value="">不关联问题</option>
                {problems.map((e) => (
                  <option key={e.id} value={e.id}>
                    {str(e, "title")}
                  </option>
                ))}
              </select>
            </label>
            <label>
              方案 · 可选
              <select
                aria-label="快速推进方案"
                value={solutionId}
                disabled={!problemId}
                onChange={(e) => {
                  if (!domain) return;
                  updateTarget({
                    domainId: domain.id,
                    activityId: activityId || undefined,
                    problemId: problemId || undefined,
                    solutionId: e.target.value || undefined,
                  });
                }}
              >
                <option value="">不关联方案</option>
                {solutions.map((e) => (
                  <option key={e.id} value={e.id}>
                    {solutionPath(e)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="form-actions">
            <PracticeTimerModePicker />
            <button
              className="primary"
              disabled={saving}
              onClick={() => perform(start())}
            >
              <Icon name="practice" size={16} />
              {saving ? "正在开始…" : "开始推进"}
            </button>
            <button className="muted" onClick={() => navigate("practice")}>
              完整推进台
            </button>
            {hasMacPracticeShortcut() && target && (
              <button className="muted" disabled={isBound} onClick={() => bindPracticeShortcut(target, str(domain, "name") || title)}>
                {isBound ? "已绑定 ⌃⇧T" : "绑定 ⌃⇧T"}
              </button>
            )}
          </div>
        </>
      ) : (
        <div className="home-empty">
          <p>先添加一个领域，把想推进的事放在这里。</p>
          <button className="primary" onClick={() => navigate("practice")}>
            添加领域
          </button>
        </div>
      )}
    </div>
  );
}
