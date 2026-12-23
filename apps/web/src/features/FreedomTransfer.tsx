import React, { useState } from "react";
import { today } from "../ui/shared.tsx";
import { useReleaseChannel } from "./workspace-config.ts";

type Options = {
  basis?: "current" | "term";
  start: string;
  since?: string;
  roles?: Record<string, "stable" | "volatile" | "off">;
};

function validDay(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today()) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function FreedomTransfer({ settings, items, apply }: {
  settings: Options; items: { id: string }[]; apply: (value: Options) => void;
}) {
  const { isBeta } = useReleaseChannel();
  const [input, setInput] = useState("");
  const [message, setMessage] = useState("");
  if (!isBeta) return null;
  const ids = new Set(items.map(item => item.id));
  const roles = Object.fromEntries(Object.entries(settings.roles ?? {}).filter(([id]) => ids.has(id)));
  const current = { version: 1, basis: settings.basis ?? "current", start: settings.start, since: settings.since ?? "", roles };
  function importSettings() {
    try {
      const { version, basis, start, since, roles } = JSON.parse(input);
      if (version !== 1 || !["current", "term"].includes(basis) || !validDay(start) ||
          (since !== "" && !validDay(since)) || !roles || typeof roles !== "object" || Array.isArray(roles) ||
          Object.entries(roles).some(([id, role]) => !ids.has(id) || !["stable", "volatile", "off"].some(v => v === role)))
        throw new Error();
      apply({ basis, start, since: since || undefined, roles });
      setInput("");
      setMessage("已更新本机的计算设置。");
    } catch {
      setMessage("格式或日期有误，或本机还缺少对应资产。请先同步同一工作区。");
    }
  }
  return <details>
    <summary>跨设备复制计算设置</summary>
    <p>仅在自己的设备间传递。包含资产编号、归属、计算口径和起算日。应用后替换本机这几项设置。</p>
    <textarea aria-label="本机计算设置" readOnly value={JSON.stringify(current)} onFocus={e => e.target.select()} />
    <textarea aria-label="其他设备的计算设置" placeholder="在此粘贴另一台设备的设置" value={input}
      onChange={e => { setInput(e.target.value); setMessage(""); }} />
    <button type="button" disabled={!input.trim()} onClick={importSettings}>应用到本机</button>
    {message && <p role="status">{message}</p>}
  </details>;
}
