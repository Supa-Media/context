/**
 * Existing mail, archived and started fresh (`projects/mail-threading/appendix.md` §4, "Existing mail: archive it and
 * start fresh, carrying open asks over"; approved by Seyi and Sayo, 2026-12-02).
 *
 * Threads launched on 2026-12-03, and old untitled asks were closed as archived only by reading
 * (`texShared/mailThreads.cjs` `archiveOld`): the history itself stayed in every live mail note, some of them hundreds
 * of lines long. This is the move itself, planned here and run by `tools/mailArchive.js`:
 *
 * - the note's whole text, mail block and all, byte for byte, is kept at `archive/mail-<yyyy>-<mm>/<same path>`;
 * - the live note keeps its own words above the mail as they are, and its mail block keeps only the lines of the threads
 *   still open (waiting, open or answered: every thread the open view lists, `mailThreadsOp.js` `threadsUnder`), each
 *   line as written (same time, sender, recipient, tags and replies, so each thread keeps its id and its state), plus
 *   every join and leave line, so the mailboxes stay as they are;
 * - an opener with no topic is given one taken from its first words, unique among the note's open threads, as the
 *   gateway names a person's mail; every carried opener says where its earlier mail went.
 *
 * Nothing here writes. `planArchive` answers the new text and the counts, and refuses (`mismatch`) when the threads
 * read from the new text are not exactly the open threads read from the old one: same ids, states, who it waits on,
 * since when, replies and times, and the same number of open asks by the one counter every view reads (a thread
 * `waiting` on one reader). Pure; no words of a note leave it except in the text it returns.
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../../packages/shared/src/texShared/mailThreads.cjs";

const { describeEntry, joinedNames, parseMail } = mail;
const { MAX_TOPIC } = mail;
const { cleanTopic, excerptOf, threadsOf } = mailThreads;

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

/** An agent mail note: directly in a `mail/` folder, as `tools/notes/mailThread.js` `AGENT_MAIL_NOTE` reads it. */
export const isAgentMailNote = (path) => typeof path === "string" && /(^|\/)mail\/[^/]+\.md$/.test(path) && !isArchivedPath(path);

/** The open-ask count every view reads: threads waiting on one named reader. */
export const openAsksOf = (threads) => threads.filter((thread) => thread.state === "waiting").length;

/**
 * How many of `threads` are closed, open (any state but closed) and waiting (the open-ask counter): what the mail
 * listing answers for a note in place of its threads when asked for `counts` (`workspaceStore/mailThreadsOp.js`).
 */
export function threadCounts(threads) {
  let closed = 0;
  let waiting = 0;
  for (const thread of threads) {
    if (thread.state === "closed") closed += 1;
    else if (thread.state === "waiting") waiting += 1;
  }
  return { closed, open: threads.length - closed, waiting };
}

const topicKey = (value) => String(value ?? "").toLowerCase().replace(/\s+/g, " ").trim();

/** A topic for an untitled thread from its first words, unique among `taken` (lowercased keys). */
function freshTopic(thread, taken) {
  const base = cleanTopic(excerptOf(thread.excerpt ?? "")).topic ?? "Carried over";
  for (let n = 1; ; n += 1) {
    const suffix = n === 1 ? "" : ` (${n})`;
    const candidate = `${base.slice(0, MAX_TOPIC - suffix.length).trim()}${suffix}`;
    if (!taken.has(topicKey(candidate))) {
      taken.add(topicKey(candidate));
      return candidate;
    }
  }
}

/** The line every carried opener ends with, naming where its earlier mail went. */
export const archiveLinkLine = (archivePath, at) => `Earlier mail in this note: ${archivePath} (this line at ${at}).`;

/** What of a thread must read the same after the move. */
const SAME = ["id", "at", "from", "to", "kind", "state", "waitingOn", "since", "lastAt", "replies", "closedBy", "answeredAt"];

/**
 * Plan one note's move. `text` is the note as stored; `archivePath` where its copy goes; `now` the time threads are
 * read at (ms). Answers `{ skip }` when there is nothing to move, else `{ text, openBefore, openAfter, closedArchived,
 * carried, mismatch? }`, where `text` is the live note's new text and `mismatch` says why it must not be written.
 */
export function planArchive(text, { archivePath, now, linkOpeners = true }) {
  const source = typeof text === "string" ? text : "";
  const parsed = parseMail(source);
  if (parsed.block === null) return { skip: "no mail block" };
  const before = threadsOf(parsed.events, now);
  const carried = before.filter((thread) => thread.state !== "closed");
  const closedArchived = before.length - carried.length;
  const openBefore = openAsksOf(before);
  if (closedArchived === 0) return { skip: "no closed threads", openBefore, openAfter: openBefore, closedArchived: 0, carried: carried.length };

  const byId = new Map(carried.map((thread) => [thread.id, thread]));
  const taken = new Set(carried.filter((thread) => thread.topic).map((thread) => topicKey(thread.topic)));
  const named = new Map(carried.filter((thread) => !thread.topic).map((thread) => [thread.id, freshTopic(thread, taken)]));
  const link = (at) => archiveLinkLine(archivePath, at);

  const opened = new Set();
  let body = "";
  for (const event of parsed.events) {
    let piece = null;
    if (event.kind === "joined" || event.kind === "left") piece = source.slice(event.start, event.end);
    else if (event.kind === "mail" && byId.has(event.thread)) {
      if (opened.has(event.thread)) piece = source.slice(event.start, event.end);
      else {
        opened.add(event.thread);
        const topic = named.get(event.thread);
        const words = topic === undefined ? event.text : `[topic: ${topic}] ${event.text}`;
        // A rollover (`rollover.js`) links the history once, above the mail block, so its carried openers stay as written.
        if (!linkOpeners) piece = topic === undefined ? source.slice(event.start, event.end) : describeEntry({ ...event, text: words });
        else {
          const said = words.includes(link(event.at)) ? words : `${words}\n${link(event.at)}`;
          piece = describeEntry({ ...event, text: said });
        }
      }
    }
    if (piece !== null) body += piece.endsWith("\n") ? piece : `${piece}\n`;
  }
  const next = source.slice(0, parsed.block.bodyStart) + body + source.slice(parsed.block.bodyEnd);

  const after = threadsOf(parseMail(next).events, now);
  const openAfter = openAsksOf(after);
  const planned = { text: next, openBefore, openAfter, closedArchived, carried: carried.length };
  const mismatch = (why) => ({ ...planned, mismatch: why });
  if (openAfter !== openBefore) return mismatch(`open asks would read ${openAfter}, not ${openBefore}`);
  if (after.length !== carried.length) return mismatch(`${after.length} threads would read, not the ${carried.length} open ones`);
  for (const thread of after) {
    const was = byId.get(thread.id);
    if (was === undefined) return mismatch("a thread would take another id");
    if (SAME.some((key) => thread[key] !== was[key])) return mismatch(`thread ${thread.id} would read differently`);
    if (thread.topic !== (was.topic ?? named.get(was.id))) return mismatch(`thread ${thread.id} would take another topic`);
  }
  const joinedBefore = joinedNames(parsed.events).join(",");
  if (joinedNames(parseMail(next).events).join(",") !== joinedBefore) return mismatch("the note's mailboxes would change");
  if (source.slice(0, parsed.block.bodyStart) !== next.slice(0, parsed.block.bodyStart)) return mismatch("the note's own words would change");
  return planned;
}

/**
 * Whether an archive copy already there may be replaced by `text`, the live note now: only when every mail line the copy
 * holds is still in the live note (mail is append-only, so a run that wrote the copy and then lost the race to a new
 * line is finished by the next run without losing anything).
 */
export function archiveCovered(archived, text) {
  const lines = (value) => {
    const parsed = parseMail(value);
    return parsed.block === null ? [] : parsed.events.map((event) => value.slice(event.start, event.end));
  };
  const live = new Set(lines(text));
  return lines(archived).every((line) => live.has(line));
}
