/**
 * Threads inside a conversation, as Slack draws them (Dev2, 2026-11-28: "The thread should live inside of the chat,
 * sort of like a Slack thread"). A reply names the message it answers (`[re <at>]`, `mail.cjs`); the conversation
 * shows the messages that answer nobody, each with how many replies it has and when the last came, and its replies
 * open beside it. One level deep: a reply to a reply is written under the root (`tools/notes/mail.js`). Pure.
 *
 * A conversation may gather several notes (`mailboxes.ts`), so a message is known by its note and its time.
 */

import type { MailEvent } from "@context/shared/src/mail.cjs";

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
