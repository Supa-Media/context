/**
 * Threads inside a conversation, as Slack draws them (Dev2, 2026-11-28: "The thread should live inside of the chat,
 * sort of like a Slack thread"). A reply names the message it answers (`[re <at>]`, `mail.cjs`); the conversation
 * shows the messages that answer nobody, each with how many replies it has and when the last came, and its replies
 * open beside it. One level deep: a reply to a reply is written under the root (`tools/notes/mail.js`). Pure.
 *
 * A conversation may gather several notes (`mailboxes.ts`), so a message is known by its note and its time.
 */

import type { MailEvent } from "@context/shared/src/mail.cjs";
import { threadsOf as noteThreadsOf, type MailThread } from "@context/shared/src/texShared/mailThreads.cjs";

/** A message on screen: the note's line and the note it is in. */
export type PlacedMessage = MailEvent & { readonly path: string };

/** A message's key across the conversation's notes. */
export const messageKey = (message: { readonly path: string; readonly at: string }) => `${message.path}|${message.at}`;

export interface Threaded {
  /** The messages that answer nobody, oldest first: the conversation itself. */
  readonly top: readonly PlacedMessage[];
  /** Each root's replies, oldest first, by `messageKey` of the root. */
  readonly replies: ReadonlyMap<string, readonly PlacedMessage[]>;
}

/**
 * Every note's messages merged oldest first, split into the conversation and its threads. A reply whose root is not
 * in its note (edited away by hand) stays in the conversation, so no line is ever hidden.
 */
export function threadsOf(
  notes: readonly {
    readonly path: string;
    readonly events: readonly MailEvent[];
  }[],
): Threaded {
  const all: PlacedMessage[] = [];
  for (const note of notes) for (const event of note.events) if (event.kind === "mail") all.push({ ...event, path: note.path });
  all.sort((a, b) => a.at.localeCompare(b.at) || a.path.localeCompare(b.path));
  const roots = new Set(all.filter((message) => !message.replyTo).map(messageKey));
  const top: PlacedMessage[] = [];
  const replies = new Map<string, PlacedMessage[]>();
  for (const message of all) {
    const root = message.replyTo ? messageKey({ path: message.path, at: message.replyTo }) : null;
    if (root === null || !roots.has(root)) {
      top.push(message);
      continue;
    }
    replies.set(root, [...(replies.get(root) ?? []), message]);
  }
  return { top, replies };
}

/** "1 reply", "14 replies". */
export function repliesWord(count: number): string {
  return `${count} ${count === 1 ? "reply" : "replies"}`;
}

/** A mail thread's state, read from its note's own lines (`texShared/mailThreads.cjs`), with the note it is in. */
export type NoteThread = MailThread & { readonly path: string };

/**
 * Each thread's state by its opener's key (`messageKey`), read from every note in the conversation with the rules the
 * gateway and orient use, so the app and an area's view never disagree (`projects/mail-threading`, draft 3 §1).
 */
export function threadStates(notes: readonly { readonly path: string; readonly events: readonly MailEvent[] }[], now: number = Date.now()): ReadonlyMap<string, NoteThread> {
  const out = new Map<string, NoteThread>();
  for (const note of notes) for (const thread of noteThreadsOf(note.events, now, note.path)) out.set(messageKey({ path: note.path, at: thread.at }), { ...thread, path: note.path });
  return out;
}

/** How a thread's state reads, and its tone: a wait in amber, an answer in green, the rest muted. */
export interface StateWords {
  readonly words: string;
  readonly tone: "warn" | "ok" | "muted";
}

/**
 * "Waiting on Workhorse · 26 h", "Answered", "Open", "Closed by Billy · 2 h". `name` turns a mail name into the name
 * shown (the reader is "you"). A note to everyone that nobody owes is "Open"; it closes itself after a quiet day.
 */
export function stateWords(thread: MailThread, name: (mailName: string) => string, now: number = Date.now()): StateWords {
  const since = waitLabel(thread.since, now);
  if (thread.state === "waiting" && thread.waitingOn !== null) return { words: `Waiting on ${name(thread.waitingOn)} · ${since}`, tone: "warn" };
  if (thread.state === "answered") return { words: "Answered", tone: "ok" };
  if (thread.state === "closed") return { words: thread.archived === true ? "Archived at launch" : thread.auto ? "Closed after a quiet day" : thread.closedBy ? `Closed by ${name(thread.closedBy)} · ${since}` : "Closed", tone: "muted" };
  return { words: "Open", tone: "muted" };
}

/** How long since `iso`, as a wait is read (draft 3 §3, "how long it has waited", in hours): "12 min", "26 h", "3 days". */
export function waitLabel(iso: string, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - (Date.parse(iso) || now)) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}
