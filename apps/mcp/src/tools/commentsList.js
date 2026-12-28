/**
 * `fetch { id: "comments:" }` (`list_comments`): the comments for this connection's person, and its bound bot's, read
 * in the workspace object at this session's clearance (`store/objectComments.js`, `workspaceStore/commentInbox.js`).
 * The words come only from notes the reader may open; an item whose note they can't open is not listed at all.
 *
 * One line per thread, newest first, each with the note id and its path now, the thread, the quoted words, the
 * comment, who and when, and its state (unread until answered, overdue, routed for someone, text changed), followed by
 * how to answer it. The counts line is the same one orient and the app read (`commentCounts`).
 */

import { toolError, toolText } from "./results.js";
import { commentReader } from "./notes/commentPeople.js";
import { markedSearch, UNTRUSTED_LINE } from "../privacy/strangerNotes.js";

const FILTERS = new Set(["all", "unread", "mentions", "subscribed"]);
const quoted = (value) => JSON.stringify(value);
const when = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z") : "");

/** "3 comments for you (2 unread, 1 overdue)", or null for none. */
export function commentCountsLine(counts) {
  const total = Number(counts?.total) || 0;
  if (total === 0) return null;
  const unread = Number(counts?.unread) || 0;
  const overdue = Number(counts?.overdue) || 0;
  const parts = [`${unread} unread`, ...(overdue > 0 ? [`${overdue} overdue`] : [])];
  return `${total} comment${total === 1 ? "" : "s"} for you (${parts.join(", ")})`;
}

/**
 * Orient's check-in line: `## Comments for you` with the counts the app reads too, or null where there are none or the
 * workspace's object can't say. Never fails orient.
 */
export async function commentsOrientSection(store) {
  if (typeof store?.objectComments?.inbox !== "function") return null;
  try {
    const reader = await commentReader(store);
    if (reader.handle === undefined && reader.bot === undefined) return null;
    const answer = await store.objectComments.inbox(reader, "unread");
    const line = answer === null ? null : commentCountsLine(answer.counts);
    return line === null ? null : `## Comments for you\n\n${line}. List them: fetch { id: "comments:" }; reply in a thread to answer one.`;
  } catch {
    return null;
  }
}

const REASON = { answer: "answered what you asked", mention: "mentioned you", owner: "started a thread on your note", following: "replied in a thread you are in", subscribed: "wrote on a note you follow" };

function itemLine(item, next) {
  const waits = item.expects === "accept" ? ["yours to accept: resolve it, or reply to ask again"] : item.expects === "answer" ? ["waits for your answer"] : [];
  const state = [item.unread ? "unread" : "answered", ...waits, ...(item.overdue ? ["OVERDUE"] : []), ...(item.textChanged ? ["text changed"] : []), ...(item.resolved ? ["resolved"] : [])].join(", ");
  const via = item.via ? ` for ${item.via}` : "";
  const who = item.position ? ` (to role:${item.position}, a position you work)` : item.bot ? ` (to ${item.bot})` : "";
  const quote = item.quote ? ` on ${quoted(item.quote)}` : "";
  const words = item.text ? `: ${quoted(item.text)}` : "";
  return [
    `- [${state}] ${item.from ?? "someone"} ${REASON[item.reason] ?? "commented"}${via}${who}, ${when(item.at)}: ${item.path} (note ${item.noteId}, thread ${item.thread})${quote}${words}`,
    `  ${next?.answerComment(quoted(item.path), quoted(item.thread)) ?? `reply: write { action: "comment", path: ${quoted(item.path)}, args: { action: "reply", thread: ${quoted(item.thread)}, text } } · resolve: args { action: "resolve", thread } · mute: args { action: "mute", thread } · unsubscribe: args { action: "unsubscribe" }`}`,
  ].join("\n");
}

export async function toolListComments(store, args = {}) {
  const filter = args.filter === undefined ? "all" : args.filter;
  if (!FILTERS.has(filter)) return toolError("filter must be all, unread, mentions or subscribed");
  const limit = Number.isInteger(args.limit) ? Math.min(Math.max(args.limit, 1), 100) : 30;
  if (typeof store.objectComments?.inbox !== "function") return toolError("comments for you aren't available in this workspace yet");
  const reader = await commentReader(store);
  if (reader.handle === undefined && reader.bot === undefined) return toolText("comments: this connection has no person or bot to list comments for.");
  const answer = await store.objectComments.inbox(reader, filter);
  if (answer === null) return toolError("comments for you aren't available in this workspace yet");
  const head = commentCountsLine(answer.counts) ?? "No comments for you.";
  const items = answer.items.slice(0, limit);
  const out = [`comments: ${head}${filter === "all" ? "" : ` · showing ${filter}`}`, ...items.map((item) => itemLine(item, store.explicitToolContract?.next))].join("\n");
  // A thread on a saved code result quotes a stranger's words, so listing it marks the turn as reading the note does.
  const stranger = items.some((item) => item.untrusted === true);
  return markedSearch(toolText(stranger ? `${UNTRUSTED_LINE}\n\n${out}` : out), stranger);
}
