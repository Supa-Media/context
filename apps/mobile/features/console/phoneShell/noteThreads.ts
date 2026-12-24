import { appendEvent, applyChanges, parseComments, type CommentThread } from "@context/shared/src/comments.cjs";

/** The open note's unresolved comments, in the order their words come in the note; ones whose words are gone last. */
export function openThreads(text: string): CommentThread[] {
  const { threads, anchors } = parseComments(text);
  const at = (thread: CommentThread) => anchors.get(thread.id)?.from ?? Number.MAX_SAFE_INTEGER;
  return threads.filter((thread) => thread.status === "open").sort((a, b) => at(a) - at(b));
}

/** The note with a reply added, or a thread resolved; the reason where it cannot be. */
export function withEvent(text: string, thread: string, author: string, body: string | null): { text: string } | string {
  const result = appendEvent(text, { thread, author, kind: body === null ? "resolved" : "comment", ...(body === null ? {} : { body }) });
  return result.error !== undefined ? result.error : { text: applyChanges(text, result.changes) };
}
