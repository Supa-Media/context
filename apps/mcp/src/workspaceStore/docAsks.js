/**
 * Asks from docs (agent mail v2 change 6, approved by Seyi 2026-12-05 7:10 PM ET in @supa
 * `projects/agent-mail-v2/doc.md`): a line or comment in any note that tags a bot and says when (`@workhorse by Sat
 * 3 PM`) is a real ask, kept in the bots' queue (`botInbox.js`, kind `doc`) with its due time, so the bot's check lists
 * it and the wake (`botWake.js`) and escalation read it as they read mailed asks. What counts as one is
 * `docAskLines.js`.
 *
 * After each saved note it reads the note and keeps the asks it holds in step with the queue: an ask it has not seen
 * before is added, once; an ask that left the note (its line ticked, struck, edited or removed, its comment thread
 * resolved, or its bot answered there) leaves the queue. An ask the bot answered or closed another way (`close`) is
 * not added again while its line stays: this watch remembers every ask it has seen, by key.
 *
 * Start clean (the doc's open choice): a note that was already here, seen by this watch for the first time, has its
 * asks remembered as seen and told to nobody; only a new note's asks, and asks written after, are added. Mail notes are
 * the mail watch's (`botMail.js`) and are skipped, as are sealed notes, which never read as text here.
 *
 * What it keeps: per note, each ask's key (a hash), bot, due time and thread id, and when it was first seen. Never
 * the words.
 */

import comments from "../../../../packages/shared/src/comments.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { areaOfMailNote } from "./botMail.js";
import { authorKey } from "./commentRecipients.js";
import { docAsks } from "./docAskLines.js";
import { obligations } from "./obligations.js";

const { parseComments } = comments;
const { cardMailName } = botFolders;

// Match only the managed path and header written by botTranscript.cjs. A tool
// result can contain a flattened copy of the inbox, including tags and deadlines.
const SESSION_PATH = /^bots\/[^/.][^/]*\/[^/.][^/]*\/sessions\/\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.md$/;
const transcript = (path, text) => SESSION_PATH.test(path) && /^---\r?\nkind: bot-session\r?\n/.test(text);
const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;
/** New asks added from one save at most: a pasted block of old lines adds a few, not hundreds. */
export const MAX_ADDED_PER_SAVE = 20;
/** A remembered ask older than this, and its note gone quiet, is forgotten. */
export const DOC_ASKS_KEPT_MS = 90 * 24 * 60 * 60 * 1000;
/** An ask whose due time passed this long before it was first seen is a stale line, not an ask. */
export const STALE_DUE_MS = 7 * 24 * 60 * 60 * 1000;
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_doc_asks (note_id TEXT NOT NULL, key TEXT NOT NULL, bot TEXT NOT NULL, due INTEGER, thread TEXT, at INTEGER NOT NULL, PRIMARY KEY (note_id, key))",
  // Notes this watch has read once, so a note with no asks is not read as first seen again.
  "CREATE TABLE IF NOT EXISTS ws_doc_ask_notes (note_id TEXT PRIMARY KEY, at INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS ws_doc_ask_notes_at ON ws_doc_ask_notes (at)",
];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * `{noted(key, change), treeChanged(change), drain(), sync(noteId, created)}` over the object's SQL. `noted` is the object's `onPut`; `drain`
 * reads the notes once the write has landed. `inbox()` is the bots' queue; `bots()` the bot cards (`cardOfMail`).
 *
 * @param {any} sql
 * @param {{rows: any, objects: any, inbox: () => any, bots: () => any, defer?: (work: () => void) => void, now?: () => number}} deps
 */
export function docAsksWatch(sql, { rows, objects, inbox, bots, orgCore = () => false, defer = (work) => queueMicrotask(work), now = Date.now }) {
  for (const statement of SCHEMA) sql.exec(statement);
  // The same obligation and receipt as role mail (SUPA-228 Step 0): a doc ask opens one under the flag, and its
  // leaving the note (ticked, resolved, answered, removed) is its receipt, flag or not.
  const owed = obligations(sql);
  const pending = new Map();
  // New notes whose bytes landed before their row (`createNote.js`): read as new once the row lands.
  const born = new Set();
  let scheduled = false;

  /** The bot a tag names, as the mail name its card signs, or null for a person, Tex or nobody. */
  function botOf(tag) {
    if (tag === "tex") return null;
    const card = bots()?.cardOfMail?.(tag) ?? null;
    if (card === null) return null;
    const mail = cardMailName(card);
    return typeof mail === "string" && mail !== "" && mail !== "tex" ? mail : null;
  }

  function sync(noteId, created) {
    const row = rows.byNoteId(noteId);
    if (typeof row?.path !== "string") {
      if (created === true && born.size < 200) born.add(noteId);
      return;
    }
    born.delete(noteId);
    if (areaOfMailNote(row.path) !== null) return;
    const object = objects.get(`notes/${noteId}.md`);
    if (!object?.body) return;
    const text = new TextDecoder().decode(object.body);
    const at = now();
    const firstSeen = all(sql.exec("SELECT 1 AS seen FROM ws_doc_ask_notes WHERE note_id = ?", noteId)).length === 0;
    // Most saves tag nobody: nothing to read, and nothing kept to drop, costs one test.
    const tagsSomeone = /@[a-z0-9]/i.test(text);
    if (!tagsSomeone && !firstSeen && all(sql.exec("SELECT 1 AS kept FROM ws_doc_asks WHERE note_id = ? LIMIT 1", noteId)).length === 0) return;
    const threads = tagsSomeone && text.includes("```comments") ? parseComments(text).threads : [];
    const asks = !tagsSomeone ? [] : docAsks(transcript(row.path, text) ? "" : text, { botOf, authorBot: (author) => authorKey(author, botOf), comments: threads, now: at });
    const kept = new Map(all(sql.exec("SELECT key, bot FROM ws_doc_asks WHERE note_id = ?", noteId)).map((each) => [each.key, each.bot]));
    const queue = inbox();
    const where = { noteId, note: row.path };
    // Asks that left the note leave the queue.
    const live = new Set(asks.map((ask) => ask.key));
    for (const [key, bot] of kept) {
      if (live.has(key)) continue;
      sql.exec("DELETE FROM ws_doc_asks WHERE note_id = ? AND key = ?", noteId, key);
      queue?.dropDoc?.(bot, where, key);
      owed.receipt({ source: "comment", noteId, thread: key, by: "note", kind: "resolve", at });
    }
    // A note seen for the first time that was already here starts clean: its asks are remembered, told to nobody.
    const quiet = firstSeen && created !== true;
    let added = 0;
    for (const ask of asks) {
      if (kept.has(ask.key)) continue;
      if (!quiet && added >= MAX_ADDED_PER_SAVE) break;
      sql.exec("INSERT OR IGNORE INTO ws_doc_asks (note_id, key, bot, due, thread, at) VALUES (?, ?, ?, ?, ?, ?)", noteId, ask.key, ask.bot, ask.due, ask.thread, at);
      if (quiet || ask.due < at - STALE_DUE_MS) continue;
      if (orgCore()) owed.open({ source: "comment", noteId, thread: ask.key, owedBy: ask.bot, at, due: Number.isSafeInteger(ask.due) ? ask.due : null });
      queue?.add?.({ bot: ask.bot, noteId, note: row.path, kind: "doc", at, ask: true, addressed: "one", thread: ask.thread, threadKey: ask.key, due: ask.due });
      added += 1;
    }
    sql.exec("INSERT INTO ws_doc_ask_notes (note_id, at) VALUES (?, ?) ON CONFLICT(note_id) DO UPDATE SET at = excluded.at", noteId, at);
    sql.exec("DELETE FROM ws_doc_asks WHERE note_id IN (SELECT note_id FROM ws_doc_ask_notes WHERE at < ?)", at - DOC_ASKS_KEPT_MS);
    sql.exec("DELETE FROM ws_doc_ask_notes WHERE at < ?", at - DOC_ASKS_KEPT_MS);
    owed.prune(at);
  }

  function drain() {
    scheduled = false;
    const notes = [...pending];
    pending.clear();
    for (const [noteId, created] of notes) {
      try {
        sync(noteId, created);
      } catch {
        // An ask read from a doc never fails a save. Logged by note id only: no words, no error text.
        console.log(JSON.stringify({ event: "doc_asks_failed", noteId }));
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
    /** The object's `onTreeChange`: a new note saved before its row is read once its row lands. */
    treeChanged(change) {
      if (born.size === 0 || !Array.isArray(change?.paths)) return;
      for (const path of change.paths.slice(0, 200)) {
        const noteId = rows.byPath?.(path)?.noteId;
        if (typeof noteId === "string" && born.has(noteId)) queue(noteId, true);
      }
    },
    drain,
    sync,
  };
}

/** Retire only old, automatically extracted line asks. The note, comment
 * threads, lifecycle steps and mail remain intact. The retry alarm and
 * bootstrap both recheck ws_bot_asks before sending a signal.
 */
export function retireTranscriptLines({ sql, transact, objects, areaRoutines }) {
  const marker = "runner:session-lines-v1";
  if (sql.exec("SELECT 1 FROM ws_area_meta WHERE k = ?", marker).toArray().length) return;
  transact(() => {
    const candidates = sql.exec(
      "SELECT q.bot, q.note_id, q.thread_key, r.path FROM ws_bot_asks q " +
      "JOIN ws_rows r ON r.note_id = q.note_id AND r.gone = 0 " +
      "WHERE q.kind = 'doc' AND q.thread_key GLOB 'l????????' AND r.path GLOB 'bots/*/*/sessions/*.md'"
    ).toArray();
    const decoder = new TextDecoder();
    for (const row of candidates) {
      if (!SESSION_PATH.test(row.path) || !/^l[0-9a-f]{8}$/.test(row.thread_key)) continue;
      const body = objects.get(`notes/${row.note_id}.md`)?.body;
      if (!body || !transcript(row.path, decoder.decode(body.slice(0, 64)))) continue;
      areaRoutines.inbox.dropDoc(row.bot, { noteId: row.note_id, note: row.path }, row.thread_key);
      sql.exec("DELETE FROM ws_doc_asks WHERE note_id = ? AND key = ? AND bot = ?", row.note_id, row.thread_key, row.bot);
    }
    sql.exec("INSERT INTO ws_area_meta (k, v) VALUES (?, '1')", marker);
  });
}
