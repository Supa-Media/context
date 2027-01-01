/**
 * A project's comments, read out of its front note (the plan, 2026-12-07): the note's own `comments` block, the same
 * threads the margin and Agent Mail show. A new thread is anchored on the note's title; a reply, a resolve or a
 * reopen is appended to its thread. Pure: no React, so the rules are checked in node
 * (`__tests__/projectComments.test.ts`).
 *
 * Who owes what in a thread, and who may resolve it, is read as the margin reads it (`comments/askState.ts`).
 */

import { addThread, applyChanges, parseComments, type CommentThread } from "@context/shared/src/comments.cjs";
import { withThreadEvent } from "../../../appDoors/mail/commentThread";

export interface ProjectComment {
  readonly at: string;
  readonly author: string;
  readonly text: string;
}

export interface ProjectThread {
  readonly id: string;
  /** The comments only, in the order written. */
  readonly messages: readonly ProjectComment[];
  readonly status: "open" | "resolved";
  /** The thread as the note holds it, for what it waits on. */
  readonly source: CommentThread;
}

export interface ProjectThreads {
  /** Newest activity first. */
  readonly open: readonly ProjectThread[];
  readonly resolved: readonly ProjectThread[];
}

const time = (at: string): number => {
  const parsed = Date.parse(at);
  return Number.isNaN(parsed) ? 0 : parsed;
};

/** The note's threads, open ones newest first and resolved ones apart. A thread with no comment is left out. */
export function projectThreads(text: string): ProjectThreads {
  const threads = parseComments(text).threads.flatMap((thread) => {
    const messages = thread.events
      .filter((event) => event.kind === "comment")
      .map((event) => ({ at: event.at, author: event.author, text: event.text }));
    if (messages.length === 0) return [];
    const newest = Math.max(0, ...thread.events.map((event) => time(event.at)));
    return [{ newest, thread: { id: thread.id, messages, status: thread.status, source: thread } }];
  });
  const newestFirst = (a: { newest: number }, b: { newest: number }) => b.newest - a.newest;
  return {
    open: threads.filter((each) => each.thread.status === "open").sort(newestFirst).map((each) => each.thread),
    resolved: threads.filter((each) => each.thread.status === "resolved").sort(newestFirst).map((each) => each.thread),
  };
}

/** Where the note's body starts: after a leading frontmatter block, or 0. */
function bodyStart(text: string): number {
  if (!/^---\r?\n/.test(text)) return 0;
  let at = text.indexOf("\n") + 1;
  while (at < text.length) {
    const nl = text.indexOf("\n", at);
    const next = nl === -1 ? text.length : nl + 1;
    if (/^(---|\.\.\.)\s*$/.test(text.slice(at, nl === -1 ? text.length : nl).replace(/\r$/, ""))) return next;
    at = next;
  }
  return 0;
}

/** The words of the first `# ` heading outside a code block, as offsets in the note. */
function headingWords(text: string): { from: number; to: number } | null {
  let fence: string | null = null;
  let at = bodyStart(text);
  while (at < text.length) {
    const nl = text.indexOf("\n", at);
    const line = text.slice(at, nl === -1 ? text.length : nl).replace(/\r$/, "");
    if (fence !== null) {
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close !== null && close[1]![0] === fence[0] && close[1]!.length >= fence.length) fence = null;
    } else {
      const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      const heading = /^# (.+?)\s*$/.exec(line);
      if (open !== null) fence = open[1]!;
      else if (heading !== null) return { from: at + 2, to: at + 2 + heading[1]!.length };
    }
    if (nl === -1) break;
    at = nl + 1;
  }
  return null;
}

/**
 * The note with a new thread by `author`: anchored on the words of its first H1, or, for a note with no H1, a point at
 * the start of its body. Returns `{ text }` or `{ error }` (an empty comment, or a note that cannot be anchored there).
 */
export function withNewProjectComment(text: string, author: string, body: string): { text: string } | { error: string } {
  const heading = headingWords(text);
  const result = heading === null
    ? addThread(text, { from: bodyStart(text), to: bodyStart(text), point: true, author, body })
    : addThread(text, { from: heading.from, to: heading.to, author, body });
  if ("error" in result) return { error: result.error ?? "this comment can't be added here" };
  return { text: applyChanges(text, result.changes) };
}

/** The note with a reply, a resolve or a reopen added to `thread` by `author`, or the reason it can't be. */
export function withProjectEvent(
  text: string,
  thread: string,
  author: string,
  kind: "comment" | "resolved" | "reopened",
  body = "",
): { text: string } | { error: string } {
  return withThreadEvent(text, thread, author, kind, body);
}

/**
 * The `@word` being typed at the end of the box, as the offset of its `@` and the letters after it, or null when the
 * text does not end in one (an @ inside a word or an address is not a mention).
 */
export function mentionAt(text: string): { start: number; query: string } | null {
  const match = /(^|[^\w@/.])@([a-z0-9_.-]*)$/i.exec(text);
  if (match === null) return null;
  return { start: match.index + match[1]!.length, query: match[2]! };
}

/** The box's text with the `@word` from `start` replaced by the picked handle and a space. */
export function insertMention(text: string, start: number, handle: string): string {
  return `${text.slice(0, start)}@${handle} `;
}
