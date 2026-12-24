/**
 * What the page can find for a search without asking: the people it has the names of, and the messages it has read. It
 * is drawn while the server looks, and the server's answer replaces it, so it matches as the server does
 * (`apps/mcp/src/workspaceStore/mailRows/search.js`): every word in the message or its topic, the last one half typed.
 */

import { everyone } from "./ahead";
import type { MailState } from "./held";
import type { MailApi, SearchHit, SearchPage } from "./types";

/** As many as the server's first page. */
const PAGE = 50;
const SNIPPET = 200;

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const wordsOf = (text: string): string[] => plain(text).match(/[\p{L}\p{N}]+/gu) ?? [];

/** The message on one line without its marks, from a little before the first word asked for. */
function snippetOf(text: string, first: string): string {
  const line = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
  if (line.length <= SNIPPET) return line;
  const start = Math.min(Math.max(0, line.toLowerCase().indexOf(first) - 60), line.length - SNIPPET);
  return `${start > 0 ? "…" : ""}${line.slice(start, start + SNIPPET)}${start + SNIPPET < line.length ? "…" : ""}`;
}

/** Null where nothing held matches, or the words are ones only the server reads (`from:`, `to:`). */
export function foundHeld(state: MailState, api: MailApi, q: string): SearchPage | null {
  const want = q.trim().toLowerCase();
  const terms = wordsOf(want);
  if (terms.length === 0 || /(^|\s)(from|to):/.test(want)) return null;
  const last = terms[terms.length - 1]!;
  const whole = terms.slice(0, -1);
  const holds = (words: string[]) => whole.every((term) => words.includes(term)) && words.some((word) => word.startsWith(last));
  const names = everyone.held(api)?.page;
  const found = (names?.found ?? []).filter((each) => [each.id, each.name, each.seat].some((words) => typeof words === "string" && words.toLowerCase().includes(want)));
  const hits: SearchHit[] = [];
  for (const { thread, rows } of Object.values(state.mail)) {
    if (thread === null) continue;
    for (const each of rows ?? []) {
      if (each.unsent !== undefined || !holds([...wordsOf(thread.topic), ...wordsOf(each.text)])) continue;
      hits.push({ thread: thread.thread, chat: thread.chat, title: thread.title, with: thread.with, message: each.message, at: each.at, from: each.from, topic: thread.topic, snippet: snippetOf(each.text, terms[0]!) });
    }
  }
  if (found.length + hits.length === 0) return null;
  hits.sort((a, b) => b.at.localeCompare(a.at));
  return { found, hits: hits.slice(0, PAGE), next: null, people: names?.people ?? {} };
}
