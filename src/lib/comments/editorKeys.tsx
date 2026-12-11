import { toggleBold, toggleItalic } from "markdown-actions";
import { isKey } from "yace/plugins/isKey";

import { commentMarkdown } from "./markdown";

const listPrefix = /^([ \t]*)([-+*]|\d{1,9}[.)])([ \t]+)(.*)$/;

function continueList(textarea: HTMLTextAreaElement): boolean {
  const { selectionStart: caret, selectionEnd, value } = textarea;
  if (caret !== selectionEnd) return false;

  const start = value.lastIndexOf("\n", caret - 1) + 1;
  const end = value.indexOf("\n", caret);
  const line = value.slice(start, end === -1 ? value.length : end);
  const prefix = listPrefix.exec(line);
  if (!prefix) return false;

  const [, indent = "", marker = "", gap = "", body = ""] = prefix;
  if (caret < start + indent.length + marker.length + gap.length) return false;

  const lineNumber = value.slice(0, start).split("\n").length - 1;
  const isListItem = commentMarkdown
    .parse(value, {})
    .some(
      (token) =>
        token.type === "list_item_open" && token.map?.[0] === lineNumber,
    );
  if (!isListItem) return false;

  let insert = "\n";
  if (body.trim()) {
    const ordered = /^(\d+)([.)])$/.exec(marker);
    const next = ordered
      ? Number(ordered[1]) + 1 + (ordered[2] ?? ".")
      : marker;
    if (next.length > 10) return false;
    insert += indent + next + gap;
  } else {
    textarea.setSelectionRange(start, start + line.length);
  }

  if (!document.execCommand("insertText", false, insert)) {
    textarea.setRangeText(
      insert,
      textarea.selectionStart,
      textarea.selectionEnd,
      "end",
    );
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  }
  return true;
}

export function handleMarkdownKey(
  textarea: HTMLTextAreaElement,
  event: KeyboardEvent,
): void {
  if (event.isComposing || event.key === "Process") return;
  if (isKey("ctrl/cmd+b", event)) toggleBold(textarea);
  else if (isKey("ctrl/cmd+i", event)) toggleItalic(textarea);
  else if (!(isKey("enter", event) && continueList(textarea))) return;
  event.preventDefault();
}
