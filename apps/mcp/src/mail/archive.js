/**
 * Old mail moved out of the live note (SUPA-292; `docs/decisions/note-mail.md`, "Threads closed for a week leave the
 * live note"). Every send rewrites its whole note, so a note that keeps every thread it ever held gets slower with each
 * one. Planned here and run by `tools/mailArchive.js`:
 *
 * - a thread closed for `CLOSED_FOR_MS` or more leaves the live note, whole, every line as written, for the note's
 *   archive copy, `archive/mail-<yyyy>-<mm>/<same path>`;
 * - everything else in the live note stays byte for byte: its own words, every join and leave line, every other thread;
 * - at most `MOVE_BYTES` leave in one go, and a copy holds at most `COPY_BYTES`: past that, the next lines go to
 *   `<path>--2.md`. So however long a note's history, one save of a copy stays small.
 *
 * Nothing here writes. `planArchive` refuses (`mismatch`) when a thread that stays would read differently after: same
 * ids, states, who it waits on, since when, topics, replies and times. Pure; no words of a note leave it except in the
 * text it returns.
 */

import { isNotePath, withoutTextExtension } from "../../../../packages/shared/src/fileKinds.cjs";
import mail from "../../../../packages/shared/src/mail.cjs";
import projectMail from "../../../../packages/shared/src/projectMail.cjs";
import { AGENT_MAIL_NOTE } from "./botPairs.js";
import mailThreads from "../../../../packages/shared/src/texShared/mailThreads.cjs";

const { parseMail, threadIdOf } = mail;
const { threadsOf } = mailThreads;

/** How long a thread has been closed before it leaves the live note (SUPA-292, approved by Seyi 2026-12-22). */
export const CLOSED_FOR_MS = 7 * 24 * 60 * 60 * 1000;
/** Mail one plan moves at most, in characters of its lines, unless its first thread alone is longer. */
export const MOVE_BYTES = 128 * 1024;
/** The size an archive copy stops taking mail at. A copy the first archive runs made may already be past it. */
export const COPY_BYTES = 256 * 1024;

/** Where archived mail lives: every reader of agent mail skips paths under it. */
export const ARCHIVE_FOLDER = "archive/";
/** An archive root this op writes to: `archive/mail-2026-12/`. */
export const ARCHIVE_ROOT = /^archive\/mail-\d{4}-(0[1-9]|1[0-2])\/$/;

/** Whether `path` sits under `archive/`: archived mail, never counted, scored, listed or woken on. */
export const isArchivedPath = (path) => typeof path === "string" && path.startsWith(ARCHIVE_FOLDER);

/** The archive root for the month of `now` (UTC): `archive/mail-2026-12/`. */
export function archiveRootFor(now) {
  const date = new Date(now);
  return `${ARCHIVE_FOLDER}mail-${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}/`;
}

/** An agent mail note: directly in a `mail/` folder, a direct or group conversation, or a project's own mail. */
export const isAgentMailNote = (path) => isNotePath(path) && (AGENT_MAIL_NOTE.test(path) || projectMail.isProjectMailNote(path)) && !isArchivedPath(path);

/** The open-ask count every view reads: threads waiting on one named reader. */
export const openAsksOf = (threads) => threads.filter((thread) => thread.state === "waiting").length;

/** Whether a thread has been closed long enough to leave its live note. */
const isOld = (thread, now) => thread.state === "closed" && now - Math.max(Date.parse(thread.since), Date.parse(thread.lastAt)) >= CLOSED_FOR_MS;

/**
 * How many of `threads` are closed, closed long enough to move (`old`), open (any state but closed) and waiting (the
 * open-ask counter): what the mail listing answers for a note in place of its threads when asked for `counts`
 * (`workspaceStore/mailThreadsOp.js`).
 */
export function threadCounts(threads, now = Date.now()) {
  let closed = 0;
  let old = 0;
  let waiting = 0;
  for (const thread of threads) {
    if (thread.state === "closed") closed += 1;
    else if (thread.state === "waiting") waiting += 1;
    if (isOld(thread, now)) old += 1;
  }
  return { closed, old, open: threads.length - closed, waiting };
}

/** The note's archive copy, or its `part`th once the ones before it are full. */
export const copyPath = (root, path, part = 1) => `${root}${part === 1 ? path : `${withoutTextExtension(path)}--${part}.md`}`;

/**
 * The old threads to move, oldest first, within `MOVE_BYTES`. Two openers whose times give one id are told apart by
 * their order in the note (`mail.cjs` `nameThreads`), so the first of such a pair stays until the second can go too:
 * moved alone, it would rename the thread left behind.
 */
function toMove(threads, sizes, now) {
  const move = new Set();
  let size = 0;
  for (const thread of threads.filter((each) => isOld(each, now))) {
    if (move.size > 0 && size + sizes.get(thread.id) > MOVE_BYTES) break;
    move.add(thread.id);
    size += sizes.get(thread.id);
  }
  for (let held = true; held; ) {
    held = false;
    for (const thread of threads) {
      if (move.has(thread.id)) continue;
      for (let salt = 0, id = threadIdOf(thread.at); id !== thread.id; id = threadIdOf(thread.at, (salt += 1))) held = move.delete(id) || held;
    }
  }
  return move;
}

/**
 * Plan one note's move. `text` is the note as stored, `now` the time threads are read at (ms). Answers `{ skip }` when
 * there is nothing to move, else `{ text, lines, openBefore, openAfter, closedArchived, carried, oldLeft, mismatch? }`:
 * the live note's new text, the lines that leave it for `addToCopy`, how many old threads the next move takes, and
 * `mismatch` when it must not be written.
 */
export function planArchive(text, { now }) {
  const source = typeof text === "string" ? text : "";
  const { block, events } = parseMail(source);
  if (block === null) return { skip: "no mail block" };
  const before = threadsOf(events, now);
  const sizes = new Map();
  for (const event of events) if (event.kind === "mail") sizes.set(event.thread, (sizes.get(event.thread) ?? 0) + event.end - event.start);
  const move = toMove(before, sizes, now);
  const openBefore = openAsksOf(before);
  const carried = before.length - move.size;
  if (move.size === 0) return { skip: "no threads closed for a week", openBefore, openAfter: openBefore, closedArchived: 0, carried };

  const lines = [];
  let next = "";
  let from = 0;
  for (const event of events) {
    if (event.kind !== "mail" || !move.has(event.thread)) continue;
    lines.push(source.slice(event.start, event.end).replace(/\n+$/, ""));
    next += source.slice(from, event.start);
    from = event.end;
  }
  next += source.slice(from);

  const after = threadsOf(parseMail(next).events, now);
  const oldLeft = threadCounts(after, now).old;
  const planned = { text: next, lines, openBefore, openAfter: openAsksOf(after), closedArchived: move.size, carried, oldLeft };
  const stayed = before.filter((thread) => !move.has(thread.id));
  const changed = stayed.findIndex((thread, index) => JSON.stringify(thread) !== JSON.stringify(after[index]));
  if (changed !== -1) return { ...planned, mismatch: `thread ${stayed[changed].id} would read differently` };
  if (after.length !== stayed.length) return { ...planned, mismatch: `${after.length} threads would read, not ${stayed.length}` };
  return planned;
}

/** What two entries must share to be one message: when, who, to whom and what kind. */
const sameEntry = (event) => `${event.at}|${event.from}|${event.to}|${event.mailKind}`;
/** A message's words without the topic and the pointer the first archive runs wrote into the openers they carried. */
const wordsOf = (event) => event.text.replace(/^\[topic: [^\]\n]*\] ?/, "").replace(/\nEarlier mail in this note: archive\/[^\n]*$/, "");

/**
 * Whether `saved` holds the very mail of `wanted`, line for line. The rest of the note is not asked about: a save adds
 * to its front matter (`created` and `modified`, `notes/addedDates.js`).
 */
export function sameMail(wanted, saved) {
  if (typeof wanted !== "string" || typeof saved !== "string") return false;
  const [mine, theirs] = [wanted, saved].map((text) => {
    const { block } = parseMail(text);
    return block === null ? null : text.slice(block.bodyStart, block.bodyEnd);
  });
  return mine !== null && mine === theirs;
}

/**
 * An archive copy with `lines` added: `{ text, added }`, or `{ full: true }` when they belong in the next part, because
 * this one has no room or holds another message at one of their times. A line the copy has already (a run that wrote
 * the copy and then lost the race for the live note) is not added twice. `copy` is the copy's text, or null for none.
 */
export function addToCopy(copy, lines, path) {
  const added = parseMail(`\`\`\`mail\n${lines.join("\n")}\n\`\`\`\n`);
  if (copy === null) return { text: `# Earlier mail\n\nThreads from ${path}, closed for a week or more.\n\n\`\`\`mail\n${lines.join("\n")}\n\`\`\`\n`, added: lines.length };
  const { block, events } = parseMail(copy);
  const held = new Map();
  for (const event of events) if (event.kind === "mail") held.set(event.at, [...(held.get(event.at) ?? []), event]);
  const fresh = [];
  for (const [index, event] of added.events.entries()) {
    const has = held.get(event.at);
    if (has === undefined) fresh.push(lines[index]);
    else if (!has.some((each) => sameEntry(each) === sameEntry(event) && wordsOf(each) === wordsOf(event))) return { full: true };
  }
  if (fresh.length === 0) return { text: copy, added: 0 };
  const addition = `${fresh.join("\n")}\n`;
  if (copy.length + addition.length > COPY_BYTES) return { full: true };
  if (block === null) return { text: `${copy.replace(/\n*$/, "\n\n")}\`\`\`mail\n${addition}\`\`\`\n`, added: fresh.length };
  const body = copy.slice(0, block.bodyEnd);
  return { text: `${body}${body.endsWith("\n") ? "" : "\n"}${addition}${copy.slice(block.bodyEnd)}`, added: fresh.length };
}
