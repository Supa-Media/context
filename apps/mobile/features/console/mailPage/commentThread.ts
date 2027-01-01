/**
 * A comment item's thread, read out of its note for Agent Mail's comment pane (`CommentItem.tsx`): the messages, the
 * sentence around the commented words, and the note's new text after a reply, a resolve or a reopen, written with the
 * same shared format the margin writes (`packages/shared/src/comments.cjs`). Pure: no React.
 */

import { MARKER_RE, appendEvent, applyChanges, parseComments, type CommentEvent, type CommentThread } from "@context/shared/src/comments.cjs";

export interface ItemThread {
  readonly thread: CommentThread;
  readonly messages: readonly CommentEvent[];
  /** The note's first heading, for the title. */
  readonly heading: string | null;
  /** The sentence around the commented words: the words, and what comes before and after them on one line. */
  readonly context: { readonly before: string; readonly words: string; readonly after: string };
}

const plain = (text: string) => text.replace(new RegExp(MARKER_RE.source, "g"), "").replace(/\s+/g, " ");

/** The thread `id` in a note's text, or null when it is not there any more. */
export function itemThread(text: string, id: string): ItemThread | null {
  const parsed = parseComments(text);
  const thread = parsed.threads.find((each) => each.id === id);
  if (thread === undefined) return null;
  const heading = /^#\s+(.+?)\s*$/m.exec(text.slice(0, parsed.block?.start ?? text.length))?.[1] ?? null;
  const anchor = parsed.anchors.get(id);
  let context = { before: "", words: thread.quote.replace(/\s+/g, " "), after: "" };
  if (anchor !== undefined) {
    const lineStart = text.lastIndexOf("\n", anchor.openStart) + 1;
    const lineEnd = text.indexOf("\n", anchor.closeEnd);
    const lead = plain(text.slice(lineStart, anchor.openStart));
    const tail = plain(text.slice(anchor.closeEnd, lineEnd === -1 ? text.length : lineEnd));
    // The sentence the words are in: back to the last full stop before them, on to the next one after.
    const stop = Math.max(lead.lastIndexOf(". "), lead.lastIndexOf("? "), lead.lastIndexOf("! "));
    const end = /[.?!](\s|$)/.exec(tail);
    context = {
      before: stop === -1 ? lead.replace(/^[-*#>\s]+/, "") : lead.slice(stop + 2),
      words: plain(text.slice(anchor.from, anchor.to)),
      after: end === null ? tail : tail.slice(0, end.index + 1),
    };
  }
  return { thread, messages: thread.events.filter((event) => event.kind === "comment"), heading, context };
}

/** The note's text with a reply, a resolve or a reopen added to thread `id` by `author`, or the reason it can't be. */
export function withThreadEvent(text: string, id: string, author: string, kind: "comment" | "resolved" | "reopened", body = ""): { text: string } | { error: string } {
  const result = appendEvent(text, { thread: id, kind, author, body });
  if ("error" in result && result.error !== undefined) return { error: result.error };
  return { text: applyChanges(text, result.changes ?? []) };
}
