/**
 * A note's mail, answered by the workspace object that holds the note (`docs/decisions/note-mail.md`, "The object
 * answers mail checks", decided by Dev2 2026-11-06: nothing about a note is polled from afar).
 *
 * The mail stays in the note's Markdown, so export and the backup copy carry it as before. What moves here is
 * reading it: before, every tool call that passed a mailbox read the whole note into the gateway to count new lines
 * (`mail/footer.js`), and an ask waiting for its answer read the whole note again every 1.5 seconds for up to two
 * minutes (`tools/notes/mail.js`). Now:
 *
 * - `ws.mail.since {path, name, readThrough}` → `{served, found, path?, fresh?}`: what is new for one mailbox name,
 *   as entries without their text (who, to whom, when, which kind). The footer needs no more.
 * - `ws.mail.wait {path, from, to, since, timeoutMs}` → `{served, found, answers?}`: held here until a line from `to`
 *   back to `from` (or to everyone) lands on the note, or the time is up. The object looks at its own copy's version
 *   (a local SQLite read) and parses the note only when that moves, so a waiting ask costs the gateway one call.
 * - `ws.mail.read {path, reader, name, by, clientName, bot?, threads?}` → `{served, recorded}`: one read of the note's mail, kept only when
 *   the note has a mail block (`mailReads.js`, read receipts). `threads` are those a bot was handed, each marked for it
 *   (`mailRows/botReads.js`).
 * - `ws.mail.reads {path}` → `{served, found, reads?}`: who has read the note's mail and when, for its receipts.
 * - `ws.mail.bind {grantId, bot, name, drop?}` → `{served, ok} | {served, error}` and `ws.mail.bound {grantId}` →
 *   `{served, bots}`: which bots a connection is here, and `ws.mail.unbind {grantId, bots?}` → `{served, ok, dropped}`,
 *   the connection stops being some or all of them (`tools/notes/botUnbind.js`): which bots a connection is here, several where an app gives its bots one connector (`mailBots.js`). The gateway binds only its own session's
 *   connection, as an owner or editor, once it found the card (`tools/notes/botBind.js`); no note is named.
 *
 * - `ws.mail.filed {path, sender, client, outcome}` → `{served, recorded}` and `ws.mail.tally {prefixes?, since}` →
 *   `{served, rows}`: each line a bound bot sent to agent mail, filed or refused, and the tally per sender of those in
 *   some mail folders (`mailRefusals.js`; the dry run and the first-retry fix rate). No words are kept.
 * - `ws.mail.adopt {path, from}` → `{served, ok, moved}`: a bot pair note takes over what is kept about its two old
 *   halves' mail (`mailAdopt.js`), at the owner tier only.
 * - `ws.mail.key {path, sender, key, at?, answer?}` → `{served, found, sent?}` or `{served, kept}`: a send's key, so a
 *   retry appends nothing (`mailSendKeys.js`). Without `at` it looks the key up; with `at` it keeps the send.
 *
 * All are judged as a read is (`judgeFor`): a reader who may not see the note gets `found: false`, the same as a
 * note that is not there. Served only in a workspace whose notes live here; elsewhere `{served: false}` and the
 * gateway reads the note as before.
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import { appMail } from "../apps/bindings/mail.js";
import { HOMES, isWorkspaceObjectKey } from "./api.js";
import { liveRowByPath } from "./rowsByPath.js";
import { hasMailBlock, mailReads } from "./mailReads.js";
import { mailBots } from "./mailBots.js";
import { mailFoldersOf, prefixesProblem, threadsUnder } from "./mailThreadsOp.js";
import { OUTCOMES, mailRefusals } from "./mailRefusals.js";
import { isArchivedPath } from "../mail/archive.js";
import { isRoleAddress, stageUrgency } from "./mailUrgency.js";
import { stagePersonLine } from "./personLines.js";
import { readersOf, waitingFor } from "./mailReaders.js";
import { SEND_KEY, mailSendKeys } from "./mailSendKeys.js";
import { AGENT_MAIL_NOTE as DIRECT_OR_FOLDER_NOTE } from "../mail/botPairs.js";
import { adoptMail } from "./mailAdopt.js";
import { markBotReads } from "./mailRows/botReads.js";
import { MAIL_ROW_OPS, isMailRowOp, serveMailRows } from "./mailRows/index.js";
import { MAIL_JOIN_OPS, isMailJoinOp, serveMailJoins } from "./mailJoins.js";
import { ASKS_LIST_OP, serveAsksList } from "./asks/list.js";
import { ASKS_LEAVE_OP, serveAsksLeave } from "./asks/looks.js";

const { EVERYONE, newFor, parseMail } = mail;

export const MAIL_OPS = Object.freeze({ SINCE: "ws.mail.since", WAIT: "ws.mail.wait", READ: "ws.mail.read", READS: "ws.mail.reads", BIND: "ws.mail.bind", UNBIND: "ws.mail.unbind", BOUND: "ws.mail.bound", THREADS: "ws.mail.threads", URGENT: "ws.mail.urgent", PERSON: "ws.mail.person", FILED: "ws.mail.filed", TALLY: "ws.mail.tally", READERS: "ws.mail.readers", WAITING: "ws.mail.waiting", KEY: "ws.mail.key", ADOPT: "ws.mail.adopt" });
// Agent Mail's reads and marks from its rows are mail ops too, judged as a read is (`mailRows/index.js`, SUPA-292).
const OPS = new Set([...Object.values(MAIL_OPS), ...Object.values(MAIL_ROW_OPS), ...Object.values(MAIL_JOIN_OPS), ASKS_LIST_OP, ASKS_LEAVE_OP]);

/** The longest one wait is held, as `MAX_ASK_WAIT_S` in `tools/notes/mail.js`. */
export const MAX_WAIT_MS = 120_000;
/** How often a held wait looks at its note's version: a local read, never a call. */
export const WAIT_LOOK_MS = 250;

export class MailAskRefused extends Error {}

export const isMailOp = (op) => OPS.has(op);

/**
 * The one area `bot` holds here, or null (`botMail.js` `seatOf`); never fails a bound ask. A seat is a note's path, and
 * this is a session's ask, so it is judged by the asking reader: an area whose `about.md` that reader may not see is
 * not named back to it.
 */
function seatOf(store, bot, judge) {
  try {
    const seat = store.botMail?.seatOf?.(bot, (path) => judge.sees({ path })) ?? null;
    return typeof seat === "string" && seat !== "" ? seat : null;
  } catch {
    return null;
  }
}

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** A note's id from its object key, `notes/<id>.md`, as the bot inbox keys its items (`botMail.js`). */
const noteIdOf = (key) => /^notes\/([A-Za-z0-9-]{1,128})\.md$/.exec(key)?.[1] ?? null;
const text = (value, max) => typeof value === "string" && value !== "" && value.length <= max;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The note at `path` this reader may see, as `{row, key}`, or `null` (missing and refused alike). */
function visibleNote(store, judge, path) {
  const row = liveRowByPath(store.sql, path);
  if (row === null || row.kind !== "file" || typeof row.storageKey !== "string" || !isWorkspaceObjectKey(row.storageKey)) return null;
  return judge.sees(row) ? { row, key: row.storageKey } : null;
}

/** The note's text and version as this object holds them, or `null`. */
function heldText(store, key) {
  const found = store.objects.get(key, {});
  if (found === null || found.body === undefined) return null;
  return { etag: found.etag, text: new TextDecoder().decode(found.body) };
}

/** A note directly in a mail folder: agent mail (`tools/notes/mailThread.js` `AGENT_MAIL_NOTE`). */
// A direct conversation (`mail/direct/pos-A--pos-B.md`, SUPA-234, or `mail/direct/bot-a--bot-b.md`) is agent mail too.
// So is the mail an app's folder holds in a note of its own (`apps/folderMail.js`).
const AGENT_MAIL_NOTE = { test: (path) => DIRECT_OR_FOLDER_NOTE.test(path) || appMail.isMail(path) };

/**
 * The ledger's tally, kept to live notes this reader may see directly in one of `prefixes` (any mail folder when
 * null), each with its path.
 */
function tallyUnder(store, judge, prefixes, since) {
  const ledger = (store.mailRefusals ??= mailRefusals(store.sql));
  const rows = [];
  const paths = new Map();
  for (const row of ledger.tally(since)) {
    if (!paths.has(row.note)) {
      const cursor = store.sql.exec("SELECT id, kind, path, storage_key FROM ws_rows WHERE id = ? AND gone = 0 LIMIT 1", row.note);
      const live = typeof cursor?.toArray === "function" ? cursor.toArray()[0] : undefined;
      const shaped = live ? { id: live.id, kind: live.kind, path: live.path, storageKey: live.storage_key ?? null } : null;
      const inside = shaped !== null && !isArchivedPath(shaped.path) && (prefixes === null ? AGENT_MAIL_NOTE.test(shaped.path) : prefixes.some((prefix) => shaped.path.startsWith(prefix) && !shaped.path.slice(prefix.length).includes("/")));
      paths.set(row.note, inside && judge.sees(shaped) ? shaped.path : null);
    }
    const path = paths.get(row.note);
    if (path !== null) rows.push({ path, sender: row.sender, client: row.client, filed: row.filed, refused: row.refused, wouldRefuse: row.wouldRefuse, unnamed: row.unnamed, unbound: row.unbound, fixed: row.fixed, again: row.again, lastAt: row.lastAt });
  }
  return rows;
}

/** Only the parts of an entry a footer or a wait needs to describe it; a wait's answers keep their words. */
const entryOf = (event, withText = false) => ({
  at: event.at,
  from: event.from,
  to: event.to,
  ...(event.app ? { app: event.app } : {}),
  ...(event.mailKind ? { mailKind: event.mailKind } : {}),
  ...(withText && typeof event.text === "string" ? { text: event.text } : {}),
});

/** Lines from `to` back to `from` (or to everyone) written after `since`: an ask's answer. */
function answersIn(textNow, { from, to, since }) {
  const after = Date.parse(since);
  return parseMail(textNow).events.filter(
    (event) =>
      event.kind === "mail" &&
      Date.parse(event.at) > after &&
      event.from !== from &&
      (to === EVERYONE || event.from === to) &&
      (event.to === from || event.to === EVERYONE),
  );
}

/**
 * Answer one mail op, or throw `MailAskRefused` for a malformed ask. `judge` is `judgeFor(rows, fields, members)`,
 * made by the caller so the rules held here decide exactly as a read's.
 * @param {{sql: object, objects: {get: Function}, rows: {home: () => string}}} store
 */
export async function serveMail(store, op, fields, judge, { now = Date.now, wait = sleep } = {}) {
  if (store.rows.home() !== HOMES.OBJECT || !store.sql) return { served: false };
  if (isMailRowOp(op)) return await serveMailRows(store, op, fields, judge);
  if (op === ASKS_LIST_OP) return serveAsksList(store, fields, judge, { now: now() });
  if (op === ASKS_LEAVE_OP) return serveAsksLeave(store, fields, judge, { now: now() });
  if (op === MAIL_OPS.BIND || op === MAIL_OPS.BOUND || op === MAIL_OPS.UNBIND) {
    const bots = (store.mailBots ??= mailBots(store.sql));
    // Each with the one area it holds, if it holds one: its mail with another seat is kept under that seat's name.
    if (op === MAIL_OPS.BOUND) return { served: true, bots: bots.of(fields.grantId).map((each) => {
      const seat = seatOf(store, each.bot, judge);
      return seat === null ? each : { ...each, seat };
    }) };
    if (op === MAIL_OPS.UNBIND) return { served: true, ...bots.unbind(fields.grantId, { bots: fields.bots }) };
    const bind = () => bots.bind(fields.grantId, { bot: fields.bot, name: fields.name, drop: fields.drop });
    let bound = bind();
    // Full: the logins of connections that have ended go first (`botLogins.js`), then it is tried once more.
    if (bound.full === true && store.botLogins) {
      await store.botLogins.makeRoom();
      bound = bind();
    }
    return { served: true, ...bound };
  }
  // An AI connection's joins (`mailJoins.js`).
  if (isMailJoinOp(op)) {
    store.mailBots ??= mailBots(store.sql);
    const note = text(fields.path, 1024) ? (visibleNote(store, judge, fields.path)?.row ?? null) : null;
    return await serveMailJoins(store, op, fields, { judge, note, Refused: MailAskRefused });
  }
  // The open threads in some mail folders, for an area's view and the org view (`mailThreadsOp.js`).
  if (op === MAIL_OPS.THREADS) {
    // `every: true` with no prefixes reads every mail folder (the mail data source).
    if (fields.every === true && fields.prefixes === undefined) {
      const prefixes = mailFoldersOf(store);
      return { served: true, ...(prefixes.length === 0 ? { notes: [], truncated: false } : threadsUnder(store, judge, { prefixes, all: fields.all === true, counts: fields.counts === true, now: now() })) };
    }
    const problem = prefixesProblem(fields.prefixes);
    if (problem !== null) throw new MailAskRefused(problem);
    return { served: true, ...threadsUnder(store, judge, { prefixes: fields.prefixes, all: fields.all === true, counts: fields.counts === true, now: now() }) };
  }
  // Who sent what to agent mail, and how it was filed: a tally per sender of the notes this reader may see.
  if (op === MAIL_OPS.TALLY) {
    const prefixes = fields.prefixes ?? null;
    const problem = prefixes === null ? null : prefixesProblem(prefixes);
    if (problem !== null) throw new MailAskRefused(problem);
    return { served: true, rows: tallyUnder(store, judge, prefixes, Number(fields.since)) };
  }
  // Two halves of a bot-to-bot conversation adopted by their pair note (`mailAdopt.js`): owner tier only.
  if (op === MAIL_OPS.ADOPT) return adoptMail(store, judge, fields);
  // What one bot owes, by its mail name, in notes this reader may see (`mailReaders.js`, agent mail v2 change 3).
  if (op === MAIL_OPS.WAITING) return waitingFor(store, fields.bot, (path) => judge.sees({ path }));
  if (!text(fields.path, 1024)) throw new MailAskRefused("a mail ask names its note's path");
  const note = visibleNote(store, judge, fields.path);
  // Whether each name a line goes to can open the note, and when it last checked in (agent mail v2 change 1).
  if (op === MAIL_OPS.READERS) return readersOf(store, note, fields.names);
  if (op === MAIL_OPS.URGENT) {
    const unavailable = { served: true, ok: false, reason: "Urgent delivery unavailable." };
    // A person's line may rank first for any bot with a card (SUPA-267 rule 5); a bot's escalation only on the runner.
    const reachable = store.unifiedInbox?.(fields.to) || (fields.human === true && store.isBotMail?.(fields.to) === true) ||
      // What a person types in the app to a position: it reaches the bots the line is delivered to, and no others.
      (fields.human === true && fields.typed === true && isRoleAddress(fields.to));
    // A person's first line to a bot starts their note with it (`bots/<bot>/mail/<handle>.md`), so the app chat's
    // ticket stages against a note that does not exist yet. A missing agent-mail note this reader may see once it
    // exists is staged by its path; a note that exists but is hidden stays refused, as missing and hidden stay alike
    // only for notes that are there.
    const starts = note === null && fields.human === true && liveRowByPath(store.sql, fields.path) === null &&
      AGENT_MAIL_NOTE.test(fields.path) && judge?.sees?.({ path: fields.path }) === true;
    if ((!note && !starts) || !reachable) return unavailable;
    if (fields.human !== true) {
      const bots = (store.mailBots ??= mailBots(store.sql));
      if (!bots.of(fields.grantId).some((item) => item.bot === fields.sender)) return unavailable;
    }
    if (fields.urgentFrom && (!text(fields.urgentFrom.note, 1024) || !visibleNote(store, judge, fields.urgentFrom.note))) return unavailable;
    return { served: true, ...stageUrgency(store.sql, fields, now()) };
  }
  // A line a person sends from their own connection, staged before its save with the account the gateway resolved, so
  // their own reply can clear what their position owes (`personLines.js`). Only a member's read names an account.
  if (op === MAIL_OPS.PERSON) {
    if (!note || fields.audience !== "member" || typeof fields.userId !== "string") return { served: true, ok: false };
    return { served: true, ok: stagePersonLine(store.sql, { noteId: noteIdOf(note.key), sender: fields.sender, at: fields.at, account: fields.userId }, now()) };
  }
  if (op === MAIL_OPS.FILED) {
    if (!OUTCOMES.includes(fields.outcome)) throw new MailAskRefused(`a filed line's outcome is one of ${OUTCOMES.join(", ")}`);
    if (note === null) return { served: true, recorded: false };
    const ledger = (store.mailRefusals ??= mailRefusals(store.sql));
    return { served: true, recorded: ledger.record(note.row.id, { sender: fields.sender, client: fields.client ?? null, outcome: fields.outcome, unnamed: fields.unnamed === true, unbound: fields.unbound === true }) };
  }
  // A send's key: looked up before a send, kept around it (`mailSendKeys.js`, SUPA-177).
  if (op === MAIL_OPS.KEY) {
    if (typeof fields.key !== "string" || !SEND_KEY.test(fields.key)) throw new MailAskRefused("a send's key is 1 to 200 letters, digits, dots, colons, dashes or underscores");
    if (typeof fields.sender !== "string" || fields.sender === "") throw new MailAskRefused("a send's key names its sender");
    if (note === null) return { served: true, found: false };
    const keys = (store.mailSendKeys ??= mailSendKeys(store.sql));
    if (fields.at === undefined) return { served: true, found: true, sent: keys.get(note.row.id, fields.sender, fields.key) };
    return { served: true, kept: keys.put(note.row.id, fields.sender, fields.key, { at: fields.at, answer: typeof fields.answer === "string" ? fields.answer : null }) };
  }
  if (op === MAIL_OPS.READ || op === MAIL_OPS.READS) {
    if (note === null) return op === MAIL_OPS.READ ? { served: true, recorded: false } : { served: true, found: false };
    const reads = (store.mailReads ??= mailReads(store.sql));
    if (op === MAIL_OPS.READS) return { served: true, found: true, path: note.row.path, reads: reads.of(note.row.id) };
    const held = heldText(store, note.key);
    if (held === null || !hasMailBlock(held.text)) return { served: true, recorded: false };
    const { reader, name = null, by, clientName = null, bot = null, threads = [] } = fields;
    const recorded = reads.record(note.row.id, { reader, name, by, clientName });
    // A bound bot's read marks what waits for it in this note read (`botInbox.js` `read`); never fails the read.
    if (recorded && by === "ai" && typeof bot === "string" && bot !== "") {
      try {
        store.areaRoutines?.inbox?.read?.(bot, { noteId: noteIdOf(note.key), note: note.row.path }, now());
      } catch {
        // The receipt is kept either way.
      }
      try {
        markBotReads(store, bot, noteIdOf(note.key), threads, now());
      } catch {
        // And so it is where a thread's own mark could not be.
      }
    }
    return { served: true, recorded };
  }
  if (op === MAIL_OPS.SINCE) {
    if (typeof fields.name !== "string" || !NAME.test(fields.name)) throw new MailAskRefused("a mail ask names its mailbox's name");
    if (note === null) return { served: true, found: false };
    const held = heldText(store, note.key);
    if (held === null) return { served: true, found: false };
    const fresh = newFor(parseMail(held.text).events, fields.name, fields.readThrough ?? null);
    return { served: true, found: true, path: note.row.path, fresh: fresh.map((event) => entryOf(event)) };
  }
  // MAIL_OPS.WAIT
  if (typeof fields.from !== "string" || !NAME.test(fields.from)) throw new MailAskRefused("a wait names who is waiting");
  if (typeof fields.to !== "string" || (fields.to !== EVERYONE && !NAME.test(fields.to))) throw new MailAskRefused("a wait names who it waits on");
  if (!Number.isFinite(Date.parse(fields.since))) throw new MailAskRefused("a wait names when the ask was sent");
  const timeoutMs = Math.min(MAX_WAIT_MS, Math.max(0, Number(fields.timeoutMs) || 0));
  if (note === null) return { served: true, found: false };
  const until = now() + timeoutMs;
  let seen = null;
  for (;;) {
    // Looked up again each time, so a note moved, trashed or narrowed while the ask waits stops being answered.
    const current = visibleNote(store, judge, fields.path);
    if (current === null) return { served: true, found: false };
    const version = store.objects.head?.(current.key)?.etag ?? null;
    if (version === null || version !== seen) {
      seen = version;
      const held = heldText(store, current.key);
      if (held !== null) {
        const answers = answersIn(held.text, fields);
        if (answers.length) return { served: true, found: true, answers: answers.map((event) => entryOf(event, true)) };
      }
    }
    const left = until - now();
    if (left <= 0) return { served: true, found: true, answers: [] };
    await wait(Math.min(WAIT_LOOK_MS, left));
  }
}
