/**
 * `manage mail_pins` (SUPA-292): `{ op: "list" }`, `{ op: "pin" | "unpin", chat, section? }`, the chats a person pinned to the top of
 * Agent Mail or put in a section they named, for whatever they connect. The workspace object keeps and judges them (`workspaceStore/mailRows/pins.js`);
 * each note an answer drew on is judged again here by the rules this session reads, as `asks.js` does. Whose pins they
 * are is the session's account, never an argument.
 *
 * `{ op: "mark_unread" | "mark_read", note, thread }` is the page's Mark as unread, and its opposite: the person's own
 * mark on one thread (`workspaceStore/mailRows/seen.js`), judged by the object as the page's is.
 *
 * `{ op: "mute" | "unmute", chat }`, or with `note` and `thread` for one thread, keeps it from showing as unread for the
 * person (`workspaceStore/mailRows/mute.js`), as Mute on the page does.
 *
 * `{ op: "later" | "archive" | "bring_back", note, thread, until? }` puts one open thread aside for the person alone, until
 * a time or until somebody writes, or brings it back (`workspaceStore/mailRows/later.js`), as its row on the page does.
 */

import { readerOf } from "../mail/rowsRead.js";
import { canSee } from "../privacy/engine.js";
import { objectReader } from "../store/objectLookup.js";
import { THREAD_ID } from "../workspaceStore/mailRows/seen.js";
import { mailRowsOn } from "../workspaceStore/mailRows/switch.js";
import { toolError, toolText } from "./results.js";

const BUSY = "The workspace could not answer just now. List the pins before trying again.";
const SAY = {
  invalid: "list takes nothing else; pin and unpin take chat, and pin a section of up to 40 letters; mark_unread and mark_read take note and thread; mute and unmute take chat, or note and thread; archive and bring_back take note and thread, and later until as well.",
  until: 'until is a time from now to a year on with its offset, like "2026-12-25T09:00:00-05:00".',
  no_thread: "No thread like that in a mail note they can open: pass the note's path and the thread's id, like t_8f2a.",
  not_found: 'No chat like that here: pass a position ("pos-4"), a person\'s @handle, a bot\'s mail name, or a mail note\'s path.',
  full: "They have 100 pinned and in sections already: take one out first, with unpin.",
};

/** A pinned chat as an agent reads it: what to pass back, its name, and whether it waits on them. */
const said = (row) => ({ chat: row.chat, ...(row.filed === undefined ? {} : { section: row.filed }), name: row.title ?? row.with.map((side) => side.name).join(", "), ...(row.with.length === 1 && row.with[0].seat ? { position: row.with[0].seat } : {}), note: row.note, waiting_on_you: row.waiting_on_you > 0, unread: row.unread_count });

export async function toolMailPins(store, scope, rules, overrides, args) {
  if (!mailRowsOn(store?.env)) return toolError("Agent Mail's pins are off in this workspace.");
  if (store?.actor?.groupChat === true) return toolError("A group chat has no pinned chats of its own.");
  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || reader.judged.audience !== "member" || reader.judged.setupRead) return toolError("This connection can't pin chats here.");
  if (args.until === undefined && (args.op === "mark_unread" || args.op === "mark_read")) return await mark(store, reader, [scope, rules, overrides], args);
  if (args.until === undefined && (args.op === "mute" || args.op === "unmute")) return await mute(store, reader, [scope, rules, overrides], args);
  if (args.op === "later" || args.op === "archive" || args.op === "bring_back") return await aside(store, reader, [scope, rules, overrides], args);
  if (args.until !== undefined) return toolError(SAY.invalid);
  if ((args.section !== undefined && args.op !== "pin") || args.note !== undefined || args.thread !== undefined) return toolError(SAY.invalid);
  const { handles } = readerOf(store.actor, reader.workspaceId);
  const answer = await reader.client.mailRows.pin({ op: args.op, ...(args.chat === undefined ? {} : { chat: args.chat }), ...(args.section === undefined ? {} : { section: args.section }), handles, ...reader.judged }).catch(() => null);
  if (answer === null || reader.settledBehind(answer) || answer.served !== true) return toolError(BUSY);
  if (answer.ok !== true) return toolError(SAY[answer.error] ?? BUSY);
  for (const path of Object.values(answer.notes ?? {})) if (typeof path !== "string" || !canSee(path, scope, rules, overrides, store.objectReading?.names)) return toolError(BUSY);
  return toolText(JSON.stringify({ pinned: answer.pinned.map(said) }));
}

/** The full id of one thread of a note this session may read, as `{ id }`, or `{ no }` with what to say instead. */
async function threadOf(store, reader, [scope, rules, overrides], { note, thread, chat, section }) {
  if (chat !== undefined || section !== undefined || typeof note !== "string" || typeof thread !== "string") return { no: toolError(SAY.invalid) };
  if (!THREAD_ID.test(thread) || !canSee(note, scope, rules, overrides, store.objectReading?.names)) return { no: toolError(SAY.no_thread) };
  const found = await reader.client.rows.lookup({ paths: [note], ...reader.judged }).catch(() => null);
  if (found === null || reader.settledBehind(found)) return { no: toolError(BUSY) };
  const row = found.rows?.[0];
  return row?.found !== true || typeof row.noteId !== "string" ? { no: toolError(SAY.no_thread) } : { id: `${row.noteId}:${thread}` };
}

/** One thread marked unread, or read, for the person: the object says whether they may see it. */
async function mark(store, reader, rules, args) {
  const { op, note, thread } = args;
  const { id, no } = await threadOf(store, reader, rules, args);
  if (no !== undefined) return no;
  const as = op === "mark_unread" ? { unread: true } : { at: Date.now() };
  const answer = await reader.client.mailRows.seen({ thread: id, ...as, ...reader.judged }).catch(() => null);
  if (answer === null || reader.settledBehind(answer) || answer.served !== true) return toolError(BUSY);
  return answer.ok === true ? toolText(JSON.stringify({ note, thread, unread: op === "mark_unread" })) : toolError(SAY.no_thread);
}

/** One chat, or one thread of a note, muted for the person or heard again. */
async function mute(store, reader, rules, args) {
  const { op, chat, note, thread, section } = args;
  const one = note === undefined && thread === undefined;
  if (one && (typeof chat !== "string" || section !== undefined)) return toolError(SAY.invalid);
  const { id, no } = one ? {} : await threadOf(store, reader, rules, args);
  if (no !== undefined) return no;
  const { handles } = readerOf(store.actor, reader.workspaceId);
  const answer = await reader.client.mailRows.mute({ ...(one ? { chat } : { thread: id }), on: op === "mute", handles, ...reader.judged }).catch(() => null);
  if (answer === null || reader.settledBehind(answer) || answer.served !== true) return toolError(BUSY);
  if (answer.ok !== true) return toolError(one ? SAY.not_found : SAY.no_thread);
  return toolText(JSON.stringify({ ...(one ? { chat } : { note, thread }), muted: op === "mute" }));
}

/** A time says its own zone, so nobody's nine in the morning is read as another's. */
const OFFSET = /T.*(?:Z|[+-]\d\d:\d\d)$/i;

/** One open thread put aside for the person, or brought back. Whoever it waits on still has it. */
async function aside(store, reader, rules, args) {
  const { op, note, thread, until } = args;
  if ((op === "later") !== (until !== undefined)) return toolError(SAY.invalid);
  const at = op === "later" ? Date.parse(until) : op === "archive" ? "reply" : null;
  if (op === "later" && !(Number.isFinite(at) && OFFSET.test(until))) return toolError(SAY.until);
  const { id, no } = await threadOf(store, reader, rules, args);
  if (no !== undefined) return no;
  const { handles } = readerOf(store.actor, reader.workspaceId);
  const answer = await reader.client.mailRows.later({ threads: [id], until: at, handles, ...reader.judged }).catch(() => null);
  if (answer === null || reader.settledBehind(answer) || answer.served !== true) return toolError(BUSY);
  if (answer.ok !== true) return toolError(answer.error === "invalid" ? SAY.until : SAY.no_thread);
  return toolText(JSON.stringify({ note, thread, ...(op === "later" ? { until: new Date(at).toISOString() } : { archived: op === "archive" }) }));
}
