/**
 * An `assignee:` line that names a person reaches that person's assistant (SUPA-254, assistant-obligation-routing
 * slice 1; brief approved 2/2 by the engineering org 2026-12-18, `@supa projects/assistant-obligation-routing/brief.md`).
 *
 * A project's `about.md` holds one holder in `assignee:` (`ownedProjects.js`). When that holder is a person, the move
 * is theirs to make, but a person reads nothing: it goes to the bot their person card names in `delegate:` (the one
 * source for name-to-assistant, `commentReach.js delegateOf`; role mail keeps `deliveryOf` and Acts-for). The ask is
 * listed in that bot's queue (`botInbox.js`, kind `doc`) and, under the org core, opens one `ws_obligations` row owed
 * by the person and handled by the assistant under the power `assignee`. The line changing to another name, or
 * leaving, is the receipt (`resolve` by `note`), the same way a doc ask leaving its note is.
 *
 * On by default for everyone; `CONTEXT_ASSIGNEE_ROUTING=off` is the switch. Remove the flag a week after it is live.
 * A project note seen for the first time that was already here starts clean (its line is remembered, told to nobody).
 * The person is read by handle, or by the `name:` or `aka:` of their card (`personNamed.js`), as a lifecycle owner is.
 * An assignee that is a bot is not routed here: the bot already holds the project directly.
 *
 * What it keeps: per note, the assignee name, the assistant and the time. Never the words of the note.
 */

import { assigneeOf } from "../rules/ownedProjects.js";
import { askLater } from "./askLater.js";

const PROJECT_NOTE = /^(?:.+\/)?projects\/.+\/about\.md$/;
const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;
const THREAD = "assignee";
/** How long a person's assistant has to answer for them, as mail to a role has. */
const ANSWER_MS = 24 * 60 * 60 * 1000;
const POWER = "assignee";
const SCHEMA = ["CREATE TABLE IF NOT EXISTS ws_assignee_routes (note_id TEXT PRIMARY KEY, assignee TEXT NOT NULL, bot TEXT NOT NULL, at INTEGER NOT NULL)"];
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * How the ask a project made of the person it was given to was settled at or after `since`: `{reason}`, their words or
 * null, or null while it is open. The line moving on settles it too, by `note`, which is nobody's answer.
 */
export function assigneeAnswer(db, noteId, since) {
  db.asks();
  const row = all(db.exec("SELECT r.reason FROM ws_obligations o JOIN ws_obligation_receipts r ON r.id = o.receipt WHERE o.source = 'comment' AND o.note_id = ? AND o.thread = ? AND r.by != 'note' AND r.at >= ? ORDER BY r.at DESC LIMIT 1", noteId, THREAD, since))[0];
  return row === undefined ? null : { reason: typeof row.reason === "string" && row.reason.trim() !== "" ? row.reason.trim() : null };
}

/** Whether the switch is on: everything but an explicit `off` (or `0`, `false`, `no`). */
export function assigneeRoutingOn(env) {
  const value = typeof env?.CONTEXT_ASSIGNEE_ROUTING === "string" ? env.CONTEXT_ASSIGNEE_ROUTING.trim().toLowerCase() : "";
  return !["off", "0", "false", "no"].includes(value);
}

/** The `assignee:` value in a note's leading front matter, or null. Reads only that block, as one line or a list. */
export function assigneeLine(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (match === null) return null;
  const lines = match[1].split(/\r?\n/);
  const at = lines.findIndex((line) => /^assignee\s*:/i.test(line));
  if (at < 0) return null;
  const rest = lines[at].replace(/^assignee\s*:/i, "").trim();
  const items = [];
  if (rest !== "") items.push(rest.replace(/^\[|\]$/g, "").replace(/^["']|["']$/g, ""));
  else for (const line of lines.slice(at + 1)) {
    const item = /^\s*-\s+(.+)$/.exec(line);
    if (item === null) break;
    items.push(item[1].replace(/^["']|["']$/g, ""));
  }
  return assigneeOf({ assignee: items });
}

/**
 * @param {any} db
 * @param {{rows: any, noteText: (noteId: string) => string | null, isMail: (path: string) => boolean, inbox: () => any, isBot: (name: string) => boolean, delegateOf: (handle: string) => string | null, personOf?: (name: string) => string | null,
 *   enabled?: () => boolean, isOn?: () => boolean, orgCore?: () => boolean, defer?: (work: () => void) => void, now?: () => number}} deps
 */
export function assigneeRoutesWatch(db, { rows, noteText, isMail, inbox, isBot, delegateOf, personOf = () => null, enabled = () => true, isOn = () => true, orgCore = () => false, defer = (work) => queueMicrotask(work), now = Date.now }) {
  for (const statement of SCHEMA) db.exec(statement);
  const owed = db.asks();
  const later = askLater(db, THREAD);
  const pending = new Map();
  const born = new Set();
  let scheduled = false;

  function sync(noteId, created) {
    const row = rows.byNoteId(noteId);
    if (typeof row?.path !== "string") {
      if (created === true && born.size < 200) born.add(noteId);
      return;
    }
    born.delete(noteId);
    if (!PROJECT_NOTE.test(row.path) || isMail(row.path)) return;
    const text = noteText(noteId);
    if (text === null) return;
    const at = now();
    const name = assigneeLine(text);
    const named = name === null || isBot(name) ? null : name;
    const person = named && personOf(named);
    const handle = named === null ? null : (person ?? named.split(/\s+/)[0].toLowerCase()).replace(/^@/, "");
    // Only a resolved person can receive a direct ask. Unknown names reach nobody.
    const bot = handle === null ? null : delegateOf(handle) ?? (person ? "tex" : null);
    const kept = all(db.exec("SELECT assignee, bot FROM ws_assignee_routes WHERE note_id = ?", noteId))[0] ?? null;
    const where = { noteId, note: row.path };
    const current = bot === null ? "" : `${handle}\u0000${bot}`;
    if (kept !== null && (kept.bot === "" ? "" : `${kept.assignee}\u0000${kept.bot}`) === current) return;
    // The line moved or left: the old ask ends, a receipt by the note.
    if (kept !== null && kept.bot !== "") {
      inbox()?.dropDoc?.(kept.bot, where, THREAD);
      owed.receipt({ source: "comment", noteId, thread: THREAD, by: "note", kind: "resolve", at });
    }
    db.exec("INSERT INTO ws_assignee_routes (note_id, assignee, bot, at) VALUES (?, ?, ?, ?) ON CONFLICT(note_id) DO UPDATE SET assignee = excluded.assignee, bot = excluded.bot, at = excluded.at", noteId, handle ?? "", bot ?? "", at);
    const quiet = kept === null && created !== true;
    if (bot === null || quiet || !enabled()) return;
    if (!isOn()) return later.add(noteId);
    ask(noteId, row.path, handle, bot, at);
  }

  function ask(noteId, note, handle, bot, at) {
    // Direct recipients and people assisted by Tex have no dedicated bot queue.
    if (bot === "tex") return void owed.open({ source: "comment", noteId, thread: THREAD, owedBy: `@${handle}`, at });
    const due = at + ANSWER_MS;
    if (orgCore()) owed.open({ source: "comment", noteId, thread: THREAD, position: null, owedBy: `@${handle}`, handledBy: bot, power: POWER, via: "assistant", at, due });
    inbox()?.add?.({ bot, noteId, note, kind: "doc", at, ask: true, addressed: "one", threadKey: THREAD, due });
  }

  function drain() {
    scheduled = false;
    const notes = [...pending];
    pending.clear();
    for (const [noteId, created] of notes) {
      try {
        sync(noteId, created);
      } catch {
        console.log(JSON.stringify({ event: "assignee_routes_failed", noteId }));
      }
    }
  }

  function queue(noteId, created) {
    pending.set(noteId, pending.get(noteId) === true || created === true);
    if (!scheduled) {
      scheduled = true;
      defer(drain);
    }
  }

  return {
    noted(key, change) {
      const match = typeof key === "string" ? NOTE_KEY.exec(key) : null;
      if (match === null || change?.changed !== true) return;
      queue(match[1], change?.created === true);
    },
    treeChanged(change) {
      if (born.size === 0 || !Array.isArray(change?.paths)) return;
      for (const path of change.paths.slice(0, 200)) {
        const noteId = rows.byPath?.(path)?.noteId;
        if (typeof noteId === "string" && born.has(noteId)) queue(noteId, true);
      }
    },
    drain,
    sync,
    /** Projects was turned off: whoever was asked is let go, and asked again by `askAgain`. */
    letGo() {
      // full-scan-ok: a row for each project given to a person, once when Projects goes off.
      for (const { note_id: noteId } of all(db.exec("SELECT note_id FROM ws_assignee_routes WHERE bot != ''"))) {
        // Each bot that has it: another took it where the first one's work was handed over.
        const queued = all(db.exec("SELECT bot FROM ws_bot_asks WHERE note_key = ? AND thread_key = ? AND kind = 'doc'", noteId, THREAD));
        const cleared = owed.receipt({ source: "comment", noteId, thread: THREAD, by: "note", kind: "resolve", at: now() });
        if (queued.length + cleared.length === 0) continue;
        for (const { bot } of queued) inbox()?.dropDoc?.(bot, { noteId, note: rows.byNoteId(noteId)?.path }, THREAD);
        later.add(noteId);
      }
    },
    /** Projects is on again. */
    askAgain() {
      for (const noteId of later.take()) {
        const kept = all(db.exec("SELECT assignee, bot FROM ws_assignee_routes WHERE note_id = ? AND bot != ''", noteId))[0];
        const path = rows.byNoteId(noteId)?.path;
        if (kept !== undefined && typeof path === "string" && enabled()) ask(noteId, path, kept.assignee, kept.bot, now());
      }
    },
  };
}
