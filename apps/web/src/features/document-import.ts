import { useRef, useState, type ChangeEvent } from "react";
import { schema } from "../../../../packages/contracts/schema.ts";
import { put } from "../data/entities.ts";
import { today } from "../ui/shared.tsx";

const extension = /\.(md|markdown)$/i;
const bodyLimit = schema.document.fields.body.max;

async function readMarkdown(file: File) {
  if (!extension.test(file.name)) throw new Error("请选择 .md 或 .markdown 文件");
  if (file.size > bodyLimit * 4) throw new Error("文件太大");
  let body: string;
  try {
    body = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    throw new Error("无法读取 UTF-8 文本");
  }
  if (!body.trim()) throw new Error("文件没有正文");
  if (body.length > bodyLimit) throw new Error("正文超出笔记长度限制");
  if (body.includes("\0")) throw new Error("文件包含无效文本");
  const title = file.name.replace(extension, "").trim() || "未命名笔记";
  return { title, body };
}

export function useMarkdownNoteImport(
  onImported: (ids: string[]) => void,
  domainId?: string,
) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function onChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (busy || !files.length) return;
    const day = today();
    setBusy(true);
    setMessage("");
    try {
      const ids: string[] = [];
      const failed: string[] = [];
      for (const file of files) {
        try {
          const note = await readMarkdown(file);
          ids.push(await put("document", { ...note, kind: "note", day, ...(domainId ? { domainId } : {}) }));
        } catch (error) {
          failed.push(`${file.name}（${error instanceof Error ? error.message : "保存失败"}）`);
        }
      }
      if (ids.length) onImported(ids);
      setMessage(
        `已导入 ${ids.length} 篇` +
          (failed.length ? `，${failed.length} 个文件未导入：${failed[0]}` : ""),
      );
    } finally {
      setBusy(false);
    }
  }

  return {
    busy,
    message,
    pick: () => { if (!busy) input.current?.click(); },
    inputProps: { ref: input, onChange, type: "file", accept: ".md,.markdown", multiple: true, hidden: true, "aria-label": "选择 Markdown 文件" },
  };
}
