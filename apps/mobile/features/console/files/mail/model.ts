/**
 * The words the mail section is drawn with (`extension.ts`), kept apart from
 * the DOM so they can be tested on their own.
 */

import { EVERYONE, joinedNames, type MailEvent } from "@context/shared/src/mail.cjs";

/** "4 min ago", "2 h ago", "yesterday", or a date. */
export function agoLabel(at: string, now: number = Date.now()): string {
  const time = Date.parse(at);
  if (Number.isNaN(time)) return "";
  const minutes = Math.max(0, Math.floor((now - time) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  if (hours < 48) return "yesterday";
  return new Date(time).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** The time beside one entry: the clock today, the date and the clock before. */
export function timeLabel(at: string, now: number = Date.now()): string {
  const time = Date.parse(at);
  if (Number.isNaN(time)) return "";
  const date = new Date(time);
  const clock = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === new Date(now).toDateString()) return clock;
  // An English month name either way, so a reader and a test both know it is a date.
  const month = date.toLocaleDateString("en-US", { month: "short" });
  return `${month} ${date.getDate()}, ${clock}`;
}

function listed(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The one line the folded section shows. */
export function foldedSummary(events: MailEvent[], now: number = Date.now()): string {
  const messages = events.filter((event) => event.kind === "mail");
  if (messages.length === 0) {
    const joined = [...new Set(events.map((event) => event.from))];
    return joined.length ? `Mail · ${listed(joined)} joined` : "Mail";
  }
  const last = messages[messages.length - 1];
  return `Mail · ${messages.length} · last from ${last.from} ${agoLabel(last.at, now)}`;
}

/** Who a message from this box can go to: everyone, then each name in the note's mail now (joined, not left since). */
export function recipients(events: MailEvent[]): string[] {
  const names = joinedNames(events);
  return [EVERYONE, ...new Set(names.filter((name) => !name.startsWith("@")))];
}

/**
 * The position titles a conversation note names in its front matter (`positions:` with one `pos-N: Title` line
 * each, written by the gateway when the conversation starts), so a line to `role:pos-4` reads as its title
 * (Dev2, 2026-12-16: "can we show the position title at all?").
 */
export function positionTitles(doc: string): Map<string, string> {
  const titles = new Map<string, string>();
  const front = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(doc);
  if (!front) return titles;
  let inside = false;
  for (const line of front[1].split(/\r?\n/)) {
    if (/^positions:\s*$/.test(line)) {
      inside = true;
      continue;
    }
    if (!inside) continue;
    const item = /^\s+(pos-[1-9]\d*):\s*(.+?)\s*$/.exec(line);
    if (!item) {
      if (/^\S/.test(line)) inside = false;
      continue;
    }
    const title = item[2].replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1").trim();
    if (title) titles.set(item[1], title);
  }
  return titles;
}

/** How a recipient reads: a position by its title when the note names it, else the name as written. */
export function recipientLabel(to: string, titles: Map<string, string>): string {
  const id = to.startsWith("role:") ? to.slice(5) : null;
  return id !== null ? (titles.get(id) ?? id) : to;
}

/** Who wrote a line: the bot's or app's own name ("Steve Jobs") when the line carries one, else its mail name. */
export function senderLabel(from: string, app: string | null | undefined): { name: string; detail: string | null } {
  const parts = (app ?? "").split(" · ").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return { name: from, detail: null };
  return { name: parts[0], detail: parts.slice(1).join(" · ") || null };
}

export type MailInline = { kind: "text" | "strong" | "code"; text: string } | { kind: "link"; text: string; href: string };
export type MailBlock = { kind: "p"; lines: MailInline[][] } | { kind: "ul" | "ol"; items: MailInline[][] };

const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|https:\/\/[^\s<>()\]`]+[^\s<>()\]`.,;:!?'"])/g;

/** One line's words: **bold**, `code` and https links marked, the rest plain. */
export function mailInline(text: string): MailInline[] {
  const out: MailInline[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const at = match.index ?? 0;
    if (at > last) out.push({ kind: "text", text: text.slice(last, at) });
    const token = match[0];
    if (token.startsWith("**")) out.push({ kind: "strong", text: token.slice(2, -2) });
    else if (token.startsWith("`")) out.push({ kind: "code", text: token.slice(1, -1) });
    else out.push({ kind: "link", text: token, href: token });
    last = at + token.length;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}

/**
 * A line's text as a reader sees it (Dev2, 2026-12-16: "formatting here is pretty ugly"): its `[topic: …]` as a
 * subject over the body, blank lines as paragraph breaks, `- ` and `1. ` lines as lists, and the Markdown bots write
 * inline (bold, code, links) drawn rather than shown raw. Nothing is ever read as HTML.
 */
export function mailBody(text: string): { topic: string | null; blocks: MailBlock[] } {
  let rest = text;
  let topic: string | null = null;
  const tagged = /^\s*\[topic:\s*([^\]\n]+)\]\s*/.exec(rest);
  if (tagged) {
    topic = tagged[1].trim() || null;
    rest = rest.slice(tagged[0].length);
  }
  const blocks: MailBlock[] = [];
  let paragraph: MailInline[][] | null = null;
  let list: { kind: "ul" | "ol"; items: MailInline[][] } | null = null;
  const close = () => {
    if (paragraph) blocks.push({ kind: "p", lines: paragraph });
    if (list) blocks.push(list);
    paragraph = null;
    list = null;
  };
  for (const raw of rest.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "") {
      close();
      continue;
    }
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    const numbered = bullet ? null : /^\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      const kind = bullet ? "ul" : "ol";
      if (!list || list.kind !== kind) {
        close();
        list = { kind, items: [] };
      }
      list.items.push(mailInline((bullet ?? numbered)![1]));
      continue;
    }
    if (list) close();
    if (!paragraph) paragraph = [];
    paragraph.push(mailInline(line));
  }
  close();
  return { topic, blocks };
}
