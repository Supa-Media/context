/**
 * A project's comments, read out of its front note (the plan, 2026-12-07): the note's own `comments` block, the same
 * threads the margin and Agent Mail show. A new thread is anchored on the note's title; a reply, a resolve or a
 * reopen is appended to its thread. Pure: no React, so the rules are checked in node
 * (`__tests__/projectComments.test.ts`).
 *
 * "Waiting on" is the handles a thread's newest tagged comment names, less any of them who has written since: a bot
 * replies signed with its shown name ("Lint Bot"), and it answers the tag `@lint-bot`, so an author and a tag are
 * compared by the same slug (`mailJoinName`).
 */

import { addThread, applyChanges, parseComments } from "@context/shared/src/comments.cjs";
import { commentTags } from "@context/shared/src/commentTags.cjs";
import { mailJoinName } from "@context/shared/src/mailJoinName.cjs";
import { withThreadEvent } from "../../../mailPage/commentThread";
import { delegateLabel } from "../../comments/mentions";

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
  /** The handles (as tags read them, `mailJoinName`) the newest tagged comment names and nobody has answered since. */
  readonly waitingOn: readonly string[];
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

/** The names an author answers to, as a tag would spell them: the handle, or the name a bot signs with. */
function keysOf(author: string): string[] {
  return [...new Set([mailJoinName(author), mailJoinName(delegateLabel(author).name)])];
}

function waitingOn(messages: readonly ProjectComment[]): string[] {
  for (let at = messages.length - 1; at >= 0; at -= 1) {
    const tags = commentTags(messages[at]!.text);
    if (tags.length === 0) continue;
    const later = messages.slice(at + 1);
    return tags.filter((tag) => !later.some((message) => keysOf(message.author).includes(tag)));
  }
  return [];
}

/** The note's threads, open ones newest first and resolved ones apart. A thread with no comment is left out. */
export function projectThreads(text: string): ProjectThreads {
  const threads = parseComments(text).threads.flatMap((thread) => {
    const messages = thread.events
      .filter((event) => event.kind === "comment")
      .map((event) => ({ at: event.at, author: event.author, text: event.text }));
    if (messages.length === 0) return [];
    const newest = Math.max(0, ...thread.events.map((event) => time(event.at)));
    return [{ newest, thread: { id: thread.id, messages, status: thread.status, waitingOn: waitingOn(messages) } }];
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

/** The name a waiting tag reads as on the panel: the person's or bot's name from the list, else the tag itself. */
export function waitingNames(tags: readonly string[], people: readonly { handle: string; name: string }[]): string[] {
  return tags.map((tag) => people.find((each) => mailJoinName(each.handle) === tag)?.name ?? tag);
}
