/**
 * Every mail message and thread in the workspace as a row (SUPA-292, `docs/decisions/note-mail-rows.md`), so
 * a page loads what is on screen and never a whole note.
 *
 * The note stays the record. `noted` runs inside the write that stores a note's bytes (`texStore/objects.js`), with no
 * `await` between them, so the two commit together: a save that fails leaves no rows, and rows are never behind the
 * note. It touches only what the save changed. A send is nearly always lines added at the end of the mail block, so
 * the note's one row in `ws_mail_sources` says how long the block was and a hash of it: when the new block starts with
 * exactly that, only the lines after it are written, and nothing kept is read back. Any other change compares the
 * note's rows with its text and writes the difference.
 *
 * An archive copy (`archive/mail-<yyyy>-<mm>/<path>`, `mail/archive.js`) holds lines that left the live note. Its rows
 * keep the live note's id, with `archived` the copy's own id, so a thread stays in its chat. A copy overlaps its live
 * note, and copies overlap each other: a line is one row, held by the live note if it is there, else by the newest
 * copy. When a save takes lines out of a live note, its copies are asked for them in the same write.
 *
 * Notes saved before this was on are read by `run`, on the object's alarm, a small share at a time: at most
 * `FILL_BYTES` of mail notes, one note held at once (the archive of 2026-12-05 died of holding many). It goes on from
 * where it stopped, and never writes over a newer row, since it reads the note as it is and nothing can save between
 * the read and the write.
 *
 * A save never fails over its rows (`onPut` swallows a throw): a note whose rows failed is kept in `ws_mail_fill` and
 * read again on the alarm, and its etag here says until then that its rows are behind.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import { MESSAGE_FIELDS, THREAD_FIELDS, chatOf, copiedFrom, differingFields, goneNames, groupedOf, isRecord, linesOf, mayHoldMail, prefixHash, rowsOf } from "./shapes.js";
import { mailRowTables } from "./keep.js";
import { mailNotesAfter } from "./scan.js";
import { checkMailRows } from "./check.js";

const { joinedNames } = mail;

/** Mail one run reads at most, in bytes of notes, unless its first note alone is larger. */
export const FILL_BYTES = 512 * 1024;
/** Mail notes one run reads at most. */
export const FILL_NOTES = 25;
/** The wait between one run and the next while notes are left. */
export const FILL_GAP_MS = 1_000;
/** The pass's mark in `ws_mail_fill`: the last note it read, then `done`. */
const SETTLED_PASS = "rule:settled";
/** Times a note whose rows failed is tried again, each wait four times the last. After that the check still names it. */
export const REPAIR_TRIES = 6;
/** A note larger than this keeps no rows, and the check says so: read whole, it could take the object's memory. */
export const MAX_NOTE_BYTES = 8 * 1024 * 1024;

/** The tier only an owner reads at, as the other owner asks take it (`../mailAdopt.js`). */
const OWNER = "private";
const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;
const keyOf = (noteId) => `notes/${noteId}.md`;
/** Files a folder may hold for a change to it to be judged by them alone (`treeChanged`). */
const SMALL_FOLDER = 20;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const rankOf = (path) => {
  const [, year, month] = /^archive\/mail-(\d{4})-(\d{2})\//.exec(path) ?? [null, "0", "0"];
  return (Number(year) * 100 + Number(month)) * 1000 + Number(/--([2-9]\d{0,2})\.md$/.exec(path)?.[1] ?? 1);
};

/**
 * @param {any} sql the object's SQL, its tables made (`schema.js`)
 * @param {{ rows?: any, objects?: any, changes?: { changed: (change: object) => unknown }, now?: () => number, defer?: (work: () => void) => void }} deps
 *   `changes.changed` hears of a save that changed live mail once it has landed.
 */
export function mailRowWriter(sql, { rows, objects, changes, now = Date.now, defer = (work) => queueMicrotask(work) } = {}) {
  const tables = mailRowTables(sql);
  const one = (query, ...binds) => all(sql.exec(query, ...binds))[0] ?? null;
  const keptOf = (noteId) => one("SELECT * FROM ws_mail_sources WHERE note_id = ?", noteId);
  const metaOf = (name) => one("SELECT value FROM ws_mail_fill WHERE name = ?", name)?.value ?? null;
  const setMeta = (name, value) =>
    value === null
      ? sql.exec("DELETE FROM ws_mail_fill WHERE name = ?", name)
      : sql.exec("INSERT INTO ws_mail_fill (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", name, String(value));
  // Whether every note has been read since this was last turned on: kept here too, so a save asks it for nothing.
  let filled = metaOf("filled") !== null;
  // Notes whose rows failed: `failed:<noteId>` holds the times tried. The next is due at `repairAt`, and the
  // fill's next share at `fillAt`: both at once in an object just woken, or an alarm that woke it would find nothing due.
  const failing = new Set(all(sql.exec("SELECT substr(name, 8) AS id FROM ws_mail_fill WHERE name > 'failed:' AND name < 'failed;'")).map((row) => row.id));
  let repairAt = failedNotes(1).length > 0 ? now() : null;
  let fillAt = now();
  // Rows from before `gone` was kept are read once more for it, after the fill.
  const ungone = (limit) => all(sql.exec("SELECT note_id AS id FROM ws_mail_notes WHERE gone IS NULL ORDER BY note_id LIMIT ?", limit)).map((row) => row.id);
  let goneLeft = ungone(1).length > 0;
  // Rows from before a settled thread stayed settled (SUPA-459) may say it still waits, and no save rewrites them: each
  // note with a waiting thread is read once more, after the fill.
  const waitingAfter = (limit) => all(sql.exec("SELECT DISTINCT note_id AS id FROM ws_mail_threads WHERE state = 'waiting' AND note_id > ? ORDER BY note_id LIMIT ?", metaOf(SETTLED_PASS) ?? "", limit)).map((row) => row.id);
  let settledLeft = metaOf(SETTLED_PASS) !== "done" && waitingAfter(1).length > 0;
  if (!settledLeft && metaOf(SETTLED_PASS) !== "done") setMeta(SETTLED_PASS, "done");

  /** Notes still to be tried again, fewest tries first. */
  function failedNotes(limit) {
    return all(sql.exec("SELECT substr(name, 8) AS id, CAST(value AS INTEGER) AS tries FROM ws_mail_fill WHERE name > 'failed:' AND name < 'failed;' AND CAST(value AS INTEGER) < ? ORDER BY tries, name LIMIT ?", REPAIR_TRIES, limit));
  }

  /** Where a note's lines belong: its own id and chat, or for an archive copy its live note's. */
  function placeOf(noteId, path, kept) {
    if (!isRecord(path)) return { home: noteId, chat: chatOf(path, noteId), archived: null, rank: 0 };
    // A copy found its note once by path, and keeps it: the note may be renamed after.
    let home = kept !== null && kept.rank > 0 && kept.home !== noteId ? rows.byNoteId(kept.home) : null;
    for (const from of home === null ? copiedFrom(path) : []) home ??= rows.byPath(from);
    const own = home === null || typeof home.noteId !== "string" || home.noteId === noteId;
    const chatPath = own ? (copiedFrom(path)[0] ?? path) : home.path;
    const homeId = own ? noteId : home.noteId;
    return { home: homeId, chat: chatOf(chatPath, homeId), archived: noteId, rank: rankOf(path) };
  }

  /**
   * A thread id is four letters taken from its opener's time and is unique only among the threads in one text, so a
   * new live thread can land on an archived one's. The live one keeps the id, since bots reply by it; the archived one
   * takes its opener's time beside it.
   */
  function standAside(threadId, openedAt) {
    const other = one("SELECT at FROM ws_mail_messages WHERE thread = ? AND archived IS NOT NULL ORDER BY at LIMIT 1", threadId);
    if (other === null || other.at === openedAt) return;
    const aside = `${threadId}~${other.at}`;
    tables.moveArchived(threadId, aside);
  }

  const topicsOf = (threads) => new Map(threads.map((thread) => [thread.id, thread.topic]));
  const threadsIn = (noteId) => all(sql.exec("SELECT id FROM ws_mail_threads WHERE note_id = ? AND archived IS NULL", noteId)).map((row) => row.id);
  const openedAt = (messages) => {
    const first = new Map();
    for (const message of messages) if (!first.has(message.thread)) first.set(message.thread, message.at);
    return first;
  };

  /** The lines a save added at the end of a block that is otherwise as it was, or null when it did anything else. */
  function addedTo(kept, text, lines, place) {
    if (kept === null || kept.rank !== 0 || place.archived !== null || kept.chat !== place.chat || kept.lines === 0) return null;
    const start = lines.block.bodyStart;
    const end = start + kept.body_length;
    if (end > lines.block.bodyEnd || prefixHash(text, start, end) !== kept.body_hash) return null;
    const before = lines.events.filter((event) => event.start < end);
    // The last line may have been added to, rather than a line after it.
    if (before.length !== kept.lines || before[before.length - 1].end > end) return null;
    return before;
  }

  /** A live note's rows, made to match its text. Answers what changed: `{ threads, at, what, added }`. */
  function applyLive(noteId, text, lines, place, kept) {
    const next = rowsOf(lines, { noteId, chat: place.chat });
    const before = addedTo(kept, text, lines, place);
    let messages;
    let threads;
    let gone = [];
    if (before !== null) {
      const was = rowsOf({ events: before, ids: lines.ids }, { noteId, chat: place.chat });
      const had = new Map(was.threads.map((thread) => [thread.id, thread]));
      messages = next.messages.slice(was.messages.length);
      threads = next.threads.filter((thread) => !had.has(thread.id) || differingFields(THREAD_FIELDS, had.get(thread.id), thread).length > 0);
    } else {
      const held = (table) => new Map(all(sql.exec(`SELECT * FROM ${table} WHERE note_id = ? AND archived IS NULL`, noteId)).map((row) => [row.id, row]));
      const hadMessages = held("ws_mail_messages");
      const hadThreads = held("ws_mail_threads");
      messages = next.messages.filter((row) => !hadMessages.has(row.id) || differingFields(MESSAGE_FIELDS, hadMessages.get(row.id), row).length > 0);
      threads = next.threads.filter((row) => !hadThreads.has(row.id) || differingFields(THREAD_FIELDS, hadThreads.get(row.id), row).length > 0);
      for (const row of next.messages) hadMessages.delete(row.id);
      for (const row of next.threads) hadThreads.delete(row.id);
      gone = [...hadMessages.values()];
      for (const row of gone) tables.dropMessage(row.id);
      for (const row of hadThreads.values()) tables.dropThread(row.id);
    }
    const openers = openedAt(next.messages);
    for (const thread of threads) standAside(thread.id, openers.get(thread.id));
    const topics = topicsOf(next.threads);
    for (const message of messages) tables.putMessage(message, topics.get(message.thread));
    for (const thread of threads) tables.putThread(thread);
    if (gone.length > 0) applyCopiesOf(noteId);
    const touched = new Set([...threads.map((thread) => thread.id), ...messages.map((message) => message.thread), ...gone.map((message) => message.thread)]);
    const newest = [...messages, ...threads.map((thread) => ({ at: thread.last_at }))].reduce((latest, { at }) => (latest === null || at > latest ? at : latest), null);
    const what = messages.some((message) => message.kind !== "close" && message.kind !== "topic") ? "message" : "state";
    return { threads: [...touched], at: newest ?? now(), what, added: before === null ? null : messages };
  }

  /** The rows an archive copy should hold: its lines that no live note and no newer copy hold. */
  function copyRows(noteId, lines, place) {
    const next = rowsOf(lines, { noteId: place.home, chat: place.chat, archived: noteId });
    const ranks = new Map([[noteId, place.rank]]);
    const outranked = (row) => {
      if (row === null || row.archived === noteId) return false;
      if (row.archived === null) return true;
      if (!ranks.has(row.archived)) ranks.set(row.archived, keptOf(row.archived)?.rank ?? 0);
      return ranks.get(row.archived) > place.rank;
    };
    const openers = openedAt(next.messages);
    const named = new Map();
    for (const [thread, at] of openers) {
      const other = one("SELECT at FROM ws_mail_messages WHERE thread = ? ORDER BY at LIMIT 1", thread);
      named.set(thread, other === null || other.at === at ? thread : `${thread}~${at}`);
    }
    const messages = next.messages
      .filter((row) => !outranked(one("SELECT archived FROM ws_mail_messages WHERE id = ?", row.id)))
      .map((row) => ({ ...row, thread: named.get(row.thread) }));
    const threads = next.threads
      .map((row) => ({ ...row, id: named.get(row.id) }))
      .filter((row) => !outranked(one("SELECT archived FROM ws_mail_threads WHERE id = ?", row.id)));
    return { messages, threads };
  }

  /** The name of a thread held elsewhere that a copy still has a line of. */
  const topicOf = (thread) => one("SELECT topic FROM ws_mail_threads WHERE id = ?", thread)?.topic ?? "";

  function applyCopy(noteId, lines, place) {
    const next = copyRows(noteId, lines, place);
    const topics = topicsOf(next.threads);
    let lost = false;
    for (const [table, wanted, fields, put, drop] of [
      ["ws_mail_messages", next.messages, MESSAGE_FIELDS, (row) => tables.putMessage(row, topics.get(row.thread) ?? topicOf(row.thread)), tables.dropMessage],
      ["ws_mail_threads", next.threads, THREAD_FIELDS, tables.putThread, tables.dropThread],
    ]) {
      const had = new Map(all(sql.exec(`SELECT * FROM ${table} WHERE archived = ?`, noteId)).map((row) => [row.id, row]));
      for (const row of wanted) {
        const was = had.get(row.id);
        had.delete(row.id);
        if (was === undefined || differingFields(fields, was, row).length > 0) put(row);
      }
      for (const id of had.keys()) drop(id);
      lost ||= had.size > 0;
    }
    if (lost) applyCopiesOf(place.home, place.rank);
  }

  /**
   * Lines left a live note, or one of its copies (`below` its rank): the copies that may hold them too are read again,
   * newest first, one held at a time.
   */
  function applyCopiesOf(home, below = 0) {
    const copies = sql.exec("SELECT note_id FROM ws_mail_sources WHERE home = ? AND rank > 0 AND (? = 0 OR rank < ?) ORDER BY rank DESC", home, below, below);
    for (const { note_id: noteId } of all(copies)) {
      if (noteId !== home) readAgain(noteId, { full: true });
    }
  }

  function dropRows(noteId) {
    for (const where of ["note_id = ? AND archived IS NULL", "archived = ?"]) {
      for (const { id } of all(sql.exec(`SELECT id FROM ws_mail_messages WHERE ${where}`, noteId))) tables.dropMessage(id);
      for (const { id } of all(sql.exec(`SELECT id FROM ws_mail_threads WHERE ${where}`, noteId))) tables.dropThread(id);
    }
    sql.exec("DELETE FROM ws_mail_sources WHERE note_id = ?", noteId);
  }

  /** The row a list of chats reads, for the note `home`: what it says of the live note, however it was reached. */
  function refresh(home, chat, more = {}) {
    const etag = keptOf(home)?.etag ?? objects.head(keyOf(home))?.etag ?? "";
    tables.refresh(home, { chat, etag, ...more });
  }

  /** `noteId`'s rows made to match `bytes`. Everything here is one uninterrupted run, inside the caller's write. */
  function apply(noteId, bytes, etag, { full = false } = {}) {
    let kept = keptOf(noteId);
    const lines = bytes !== null && bytes.byteLength <= MAX_NOTE_BYTES && mayHoldMail(bytes) ? new TextDecoder().decode(bytes) : null;
    const read = lines === null ? null : linesOf(lines);
    if (read === null || read.ids.size === 0) {
      if (kept === null) {
        // Its mail may all be in an archive copy: its row still says which version it was made from.
        sql.exec("UPDATE ws_mail_notes SET etag = ? WHERE note_id = ?", etag, noteId);
        return null;
      }
      const threads = kept.rank === 0 ? threadsIn(noteId) : [];
      dropRows(noteId);
      applyCopiesOf(kept.home, kept.rank);
      refresh(kept.home, kept.chat, kept.rank === 0 ? { joined: [], gone: [], grouped: null } : {});
      return threads.length > 0 ? { chat: kept.chat, threads, at: now(), what: "state" } : null;
    }
    const path = rows.byNoteId(noteId)?.path ?? null;
    const place = placeOf(noteId, path, kept);
    if (kept !== null && (kept.home !== place.home || kept.rank > 0 !== (place.archived !== null))) {
      dropRows(noteId);
      if (kept.home !== place.home) refresh(kept.home, kept.chat);
      kept = null;
    }
    const moved = kept !== null && kept.chat !== place.chat;
    let change = null;
    if (place.archived === null) change = { chat: place.chat, ...applyLive(noteId, lines, read, place, full ? null : kept) };
    const { bodyStart, bodyEnd } = read.block;
    sql.exec(
      `INSERT INTO ws_mail_sources (note_id, path, etag, home, chat, rank, body_length, body_hash, lines) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(note_id) DO UPDATE SET path = excluded.path, etag = excluded.etag, home = excluded.home, chat = excluded.chat, rank = excluded.rank,
         body_length = excluded.body_length, body_hash = excluded.body_hash, lines = excluded.lines`,
      noteId, path, etag, place.home, place.chat, place.rank, bodyEnd - bodyStart, prefixHash(lines, bodyStart, bodyEnd), read.events.length,
    );
    // A copy's rank is kept before its rows are weighed against another copy's.
    if (place.archived !== null) applyCopy(noteId, read, place);
    else if (moved) applyCopiesOf(noteId);
    const grouped = place.archived === null ? groupedOf(lines) : null;
    // A group whose name or members alone changed is told of like a line: its Inbox and its faces are other ones now.
    if (change !== null && change.threads.length === 0 && grouped !== null) {
      const was = one("SELECT n.grouped, (SELECT id FROM ws_mail_threads t WHERE t.note_id = n.note_id ORDER BY last_at DESC, id DESC LIMIT 1) AS thread FROM ws_mail_notes n WHERE n.note_id = ?", noteId);
      if (was !== null && was.grouped !== grouped && was.thread !== null) change.threads = [was.thread];
    }
    refresh(place.home, place.chat, place.archived === null ? { joined: joinedNames(read.events), gone: goneNames(read.events), grouped, added: change.added } : {});
    return change;
  }

  /** Read a note as it is stored and make its rows match. */
  function readAgain(noteId, options) {
    const found = objects.get(keyOf(noteId), {});
    const change = apply(noteId, found?.body ?? null, found?.etag ?? "", options);
    if (options?.full && failing.has(noteId)) recovered(noteId);
    return change;
  }

  /** One share of the notes whose rows don't yet say who left: read for that alone, no row of theirs is written again. */
  function readGone() {
    fillAt = now() + FILL_GAP_MS;
    let bytes = 0;
    for (const noteId of ungone(FILL_NOTES)) {
      if (bytes >= FILL_BYTES) return;
      let gone = [];
      try {
        const body = objects.get(keyOf(noteId), {})?.body ?? null;
        bytes += body?.byteLength ?? 0;
        if (body !== null && body.byteLength <= MAX_NOTE_BYTES) gone = goneNames(linesOf(new TextDecoder().decode(body)).events);
      } catch (error) {
        console.log(JSON.stringify({ event: "mail_rows_gone_failed", noteId, reason: String(error?.name ?? "Error") }));
      }
      sql.exec("UPDATE ws_mail_notes SET gone = ? WHERE note_id = ?", JSON.stringify(gone), noteId);
    }
    goneLeft = ungone(1).length > 0;
  }

  /** One share of the notes with a waiting thread, read again for `SETTLED_PASS`. Nobody is told: no line is new. */
  function readSettled() {
    fillAt = now() + FILL_GAP_MS;
    let bytes = 0;
    for (const noteId of waitingAfter(FILL_NOTES)) {
      if (bytes >= FILL_BYTES) return;
      try {
        bytes += objects.head(keyOf(noteId))?.size ?? 0;
        readAgain(noteId, { full: true });
      } catch (error) {
        failed(noteId, error);
      }
      setMeta(SETTLED_PASS, noteId);
    }
    settledLeft = waitingAfter(1).length > 0;
    if (!settledLeft) setMeta(SETTLED_PASS, "done");
  }

  function recovered(noteId) {
    failing.delete(noteId);
    setMeta(`failed:${noteId}`, null);
  }

  function failed(noteId, error) {
    console.log(JSON.stringify({ event: "mail_rows_failed", noteId, reason: String(error?.name ?? "Error") }));
    failing.add(noteId);
    try {
      const tries = Number(metaOf(`failed:${noteId}`) ?? -1) + 1;
      setMeta(`failed:${noteId}`, tries);
      if (tries < REPAIR_TRIES) repairAt = Math.min(repairAt ?? Infinity, now() + FILL_GAP_MS * 4 ** tries);
      // Nothing kept is trusted for this note until it has been compared whole.
      sql.exec("UPDATE ws_mail_sources SET etag = '', body_length = -1, lines = 0 WHERE note_id = ?", noteId);
      sql.exec("UPDATE ws_mail_notes SET etag = '' WHERE note_id = ?", noteId);
    } catch {
      // The check finds it.
    }
  }

  /** Told after the save has landed, and only if it did: a save rolled back leaves another version here. */
  function tell(noteId, etag, change) {
    if (change === null || change.threads.length === 0) return;
    defer(() => {
      try {
        if (objects.head(keyOf(noteId))?.etag !== etag) return;
        changes?.changed({ note_id: noteId, chat: change.chat, threads: change.threads, at: change.at, what: change.what });
      } catch {
        // The page asks again on its own; a save never fails over this.
      }
    });
  }

  return {
    /** A note's bytes landed (`texObjects` `onPut`), in the same uninterrupted run. Never throws. */
    noted(key, { bytes, etag }) {
      const noteId = NOTE_KEY.exec(key)?.[1];
      if (noteId === undefined) return;
      try {
        const change = apply(noteId, bytes, etag);
        // A new note's bytes land before its tree row, and its chat is not known until then: `treeChanged` tells it.
        if (rows.byNoteId(noteId) !== null) tell(noteId, etag, change);
        if (failing.has(noteId)) recovered(noteId);
      } catch (error) {
        failed(noteId, error);
      }
    },

    /** A note's bytes were deleted (`onDelete`): its words go with them. */
    removed(key) {
      const noteId = NOTE_KEY.exec(key)?.[1];
      if (noteId === undefined) return;
      try {
        if (keptOf(noteId) !== null) apply(noteId, null, "");
        // A note with no mail left may still have copies: they stand on their own now, so what they hold is found.
        else applyCopiesOf(noteId);
      } catch (error) {
        failed(noteId, error);
      }
    },

    /** The object's `onTreeChange`: a mail note's row landed, or moved, and its chat or whether it is archived with it. */
    treeChanged(change) {
      const ids = new Set();
      let wide = !Array.isArray(change?.paths);
      for (const path of wide ? [] : change.paths) {
        const row = rows.byPath(path);
        if (row?.kind === "folder") {
          // What went with a small folder is what it holds now. A new project's folder made every mail note in the
          // workspace be looked up, about 6,500 rows (2026-12-31).
          const inside = rows.filesUnder(`${path}/`, null, SMALL_FOLDER + 1);
          if (inside.length > SMALL_FOLDER) wide = true;
          else for (const held of inside) if (typeof held.noteId === "string") ids.add(held.noteId);
        }
        else if (typeof row?.noteId === "string") ids.add(row.noteId);
      }
      // A larger folder moved: every mail note whose path is not the one kept for it.
      if (wide) for (const row of all(sql.exec("SELECT n.note_id AS id FROM ws_mail_sources n JOIN ws_rows r ON r.note_id = n.note_id WHERE r.gone = 0 AND r.kind = 'file' AND r.path IS NOT n.path"))) ids.add(row.id);
      for (const noteId of ids) {
        try {
          const kept = keptOf(noteId);
          if (kept === null || kept.path === (rows.byNoteId(noteId)?.path ?? null)) continue;
          readAgain(noteId, { full: true });
          const own = kept.path === null ? one("SELECT chat, last_at FROM ws_mail_notes WHERE note_id = ?", noteId) : null;
          if (own !== null) tell(noteId, kept.etag, { chat: own.chat, threads: threadsIn(noteId), at: own.last_at, what: "message" });
        } catch (error) {
          failed(noteId, error);
        }
      }
    },

    /** Whether every note that held mail when the rows were turned on has been read. */
    ready: () => filled,

    /** Whether a note's rows hold all its mail, so that a thread they don't have is one the note no longer has. */
    whole: (noteId) => filled && !failing.has(noteId) && (objects.head(keyOf(noteId))?.size ?? 0) <= MAX_NOTE_BYTES,

    /** The version of a note its rows were made from, or null: not the note's own, and they are behind. */
    current: (noteId) => one("SELECT etag FROM ws_mail_notes WHERE note_id = ?", noteId)?.etag || null,

    /** When `run` is next due, or null with nothing left to read. */
    wake() {
      return filled && !goneLeft && !settledLeft ? repairAt : Math.min(repairAt ?? Infinity, fillAt);
    },

    /** One share of the notes not read yet, or whose rows failed. */
    run() {
      if (repairAt !== null && repairAt <= now()) {
        repairAt = null;
        for (const { id } of failedNotes(FILL_NOTES)) {
          try {
            readAgain(id, { full: true });
          } catch (error) {
            failed(id, error);
          }
        }
        if (repairAt === null && failedNotes(1).length > 0) repairAt = now() + FILL_GAP_MS;
      }
      if (filled) return goneLeft ? readGone() : settledLeft ? readSettled() : undefined;
      fillAt = now() + FILL_GAP_MS;
      const page = mailNotesAfter(sql, metaOf("cursor"), { maxBytes: FILL_BYTES, maxNotes: FILL_NOTES });
      for (const { key } of page.notes) {
        const noteId = NOTE_KEY.exec(key)?.[1];
        if (noteId === undefined) continue;
        const kept = keptOf(noteId);
        if (kept !== null && kept.etag === objects.head(key)?.etag) continue;
        try {
          readAgain(noteId, { full: true });
        } catch (error) {
          failed(noteId, error);
        }
      }
      if (page.next !== null) return setMeta("cursor", page.next);
      setMeta("cursor", null);
      setMeta("filled", now());
      filled = true;
    },

    /** How far the fill is, for an owner: counts, and never a word. */
    status(fields) {
      if (fields?.scope !== OWNER) return { served: true, ok: false, reason: "owner" };
      const count = (table) => Number(one(`SELECT COUNT(*) AS n FROM ${table}`).n);
      return { served: true, ok: true, filled, failed: failing.size, notes: count("ws_mail_sources"), messages: count("ws_mail_messages"), threads: count("ws_mail_threads") };
    },

    /** One share of the workspace's mail compared with its rows (`check.js`), for an owner. */
    check(fields) {
      if (fields?.scope !== OWNER) return { served: true, ok: false, reason: "owner" };
      const placeNow = (noteId) => placeOf(noteId, rows.byNoteId(noteId)?.path ?? null, keptOf(noteId));
      return { served: true, ok: true, ...checkMailRows(sql, { objects, placeOf: placeNow, copyRows, now }, { cursor: fields.cursor ?? null }) };
    },
  };
}
