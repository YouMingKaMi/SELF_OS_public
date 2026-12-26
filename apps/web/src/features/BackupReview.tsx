import React from "react";
import type { AnyEntity, ImportReview, ImportResult } from "../data/entities.ts";

export function importSummary(result: ImportResult) {
  const { imported, updated, skipped, outcome } = result;
  if (outcome) return `已确认 ${outcome.confirmed} 条，失败或冲突 ${outcome.failed} 条，待确认 ${outcome.waiting} 条，跳过 ${skipped} 条` +
    (outcome.failed || outcome.waiting ? "。请在同步设置中核对剩余记录。" : "");
  const status = result.mode === "local" ? "已导入" : imported + updated ? "已加入同步队列，请核对同步结果" : "无需写入";
  return `${status} · 新增 ${imported} 条，变更 ${updated} 条，跳过 ${skipped} 条`;
}

function summary(row: AnyEntity) {
  const d = row.data;
  return [row.deleted ? "回收站" : "", d.title || d.name || d.body || d.reason || d.symbol || row.type,
    d.day || d.at, row.updatedAt.slice(0, 16).replace("T", " ")].filter(Boolean).join(" · ").slice(0, 140);
}

/** Only explicitly checked records may replace or delete an existing row. */
export function BackupReview({ review, onChange }: {
  review: ImportReview;
  onChange: (review: ImportReview) => void;
}) {
  return (
    <div>
      <p>默认只补入缺失的 {review.additions} 条记录。保留已有内容和回收站状态。</p>
      {review.backup.skippedInvalid > 0 && <p role="alert">无效记录 {review.backup.skippedInvalid} 条，无法导入。</p>}
      {review.protectedRows > 0 && <p role="alert">
        {review.protectedRows} 条交易所自动流水不能普通导入。请保留原备份，另行通过服务器核验恢复。
      </p>}
      {review.changes.length > 0 && (
        <details>
          <summary>逐条核对差异（已勾选 {review.approved.size} / {review.changes.length}）</summary>
          <div className="backup-diff-list" style={{ maxHeight: "35vh", overflow: "auto", overflowWrap: "anywhere" }}>
            {review.changes.map(({ before, after }) => (
              <div key={after.id}>
                <label>
                  <input type="checkbox" checked={review.approved.has(after.id)}
                    onChange={event => {
                      const approved = new Set(review.approved);
                      if (event.target.checked) approved.add(after.id);
                      else approved.delete(after.id);
                      onChange({ ...review, approved });
                    }} />
                  {after.deleted ? "移入回收站" : before.deleted ? "从备份恢复" : "用备份覆盖"} · {summary(before)}
                </label>
                {!after.deleted && <div>备份内容 · {summary(after)}</div>}
                <details>
                  <summary>查看字段差异</summary>
                  {Object.keys({ ...before.data, ...after.data }).filter(key =>
                    JSON.stringify(before.data[key]) !== JSON.stringify(after.data[key])
                  ).map(key => <p key={key}>{key} · {String(before.data[key] ?? "空")} → {String(after.data[key] ?? "空")}</p>)}
                </details>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
