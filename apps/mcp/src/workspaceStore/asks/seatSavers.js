/**
 * Who saved a mail note, kept so a seat wake uses the account that saved the line
 * rather than the name written in the note.
 *
 * A save names its saver either on the write itself (the authenticated session
 * the gateway resolved) or by a staged row for the bytes about to be written
 * (a console save, staged before the write with the signed-in account).
 * Each new mail line is recorded with that account. A line with no record
 * is not used to wake a seat.
 *
 * Ids, marks and accounts only. Never a line's words.
 */

import { sha256 } from "../../../../../packages/shared/src/texContract/objectEtag.cjs";
import seatMail from "../../../../../packages/shared/src/mail.cjs";

const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;
const ACCOUNT = /^[A-Za-z0-9_-]{1,128}$/;
const DAY = 24 * 60 * 60 * 1000;

const made = new WeakSet();
function init(sql) {
  if (made.has(sql)) return;
  sql.exec("CREATE TABLE IF NOT EXISTS ws_tex_seat_staged (note_id TEXT NOT NULL, etag TEXT NOT NULL, account TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(note_id, etag))");
  sql.exec("CREATE INDEX IF NOT EXISTS ws_tex_seat_staged_created ON ws_tex_seat_staged (created)");
  sql.exec("CREATE TABLE IF NOT EXISTS ws_tex_seat_line_savers (note_id TEXT NOT NULL, mark TEXT NOT NULL, account TEXT NOT NULL, PRIMARY KEY(note_id, mark))");
  sql.exec("CREATE TABLE IF NOT EXISTS ws_tex_seat_marks (note_id TEXT NOT NULL PRIMARY KEY, marks TEXT NOT NULL)");
  made.add(sql);
}


/** The key of one mail line: its time, its sender, and the line's own text, so a later line that reuses the time and sender is a different line. */
export function seatLineKey(source, line) {
  const body = typeof source === "string" && Number.isFinite(line?.start) && Number.isFinite(line?.end) ? source.slice(line.start, line.end) : "";
  return String(line?.at ?? "") + "|" + String(line?.from ?? "") + "|" + body;
}

/** SHA-256 hex of a line key, so the stored mark does not keep the line's words. */
export function seatLineHash(mark) {
  const digest = sha256(new TextEncoder().encode(String(mark)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function noteIdOfKey(key) {
  const match = typeof key === "string" ? NOTE_KEY.exec(key) : null;
  return match === null ? null : match[1];
}

export function stageSeatSaver(sql, { noteId, etag, account }, now = Date.now()) {
  if (typeof noteId !== "string" || noteId === "" || typeof etag !== "string" || etag === "" || typeof account !== "string" || !ACCOUNT.test(account)) return false;
  init(sql);
  sql.exec("DELETE FROM ws_tex_seat_staged WHERE created <= ?", now - DAY);
  sql.exec(
    "INSERT INTO ws_tex_seat_staged (note_id, etag, account, created) VALUES (?, ?, ?, ?) ON CONFLICT(note_id, etag) DO UPDATE SET account = excluded.account, created = excluded.created",
    noteId, etag, account, now,
  );
  return true;
}

function stagedSaver(sql, noteId, etag) {
  const row = sql.exec("SELECT account FROM ws_tex_seat_staged WHERE note_id = ? AND etag = ?", noteId, etag).toArray()[0];
  if (!row) return null;
  sql.exec("DELETE FROM ws_tex_seat_staged WHERE note_id = ? AND etag = ?", noteId, etag);
  return typeof row.account === "string" ? row.account : null;
}

export function seatLineSaver(sql, noteId, mark) {
  init(sql);
  const hashed = seatLineHash(mark);
  const row = sql.exec("SELECT account FROM ws_tex_seat_line_savers WHERE note_id = ? AND mark = ?", noteId, hashed).toArray()[0];
  return row && typeof row.account === "string" && row.account !== "" ? row.account : null;
}

export function recordSeatSave(sql, key, change, marks, saver) {
  const noteId = noteIdOfKey(key);
  if (noteId === null || change?.changed !== true) return;
  init(sql);
  const etag = typeof change.etag === "string" ? change.etag : "";
  const attached = typeof saver === "string" && ACCOUNT.test(saver) ? saver : null;
  const account = attached ?? (etag === "" ? null : stagedSaver(sql, noteId, etag));
  const previousRow = sql.exec("SELECT marks FROM ws_tex_seat_marks WHERE note_id = ?", noteId).toArray()[0];
  let previous = null;
  if (previousRow && typeof previousRow.marks === "string") {
    try {
      const parsed = JSON.parse(previousRow.marks);
      if (Array.isArray(parsed)) previous = new Set(parsed);
    } catch {
      previous = null;
    }
  }
  const current = (Array.isArray(marks) ? marks.filter((mark) => typeof mark === "string") : []).map(seatLineHash);
  const kept = new Set(current);
  const stored = sql.exec("SELECT mark FROM ws_tex_seat_line_savers WHERE note_id = ?", noteId).toArray();
  for (const row of stored) {
    if (typeof row.mark === "string" && !kept.has(row.mark)) sql.exec("DELETE FROM ws_tex_seat_line_savers WHERE note_id = ? AND mark = ?", noteId, row.mark);
  }
  if (account !== null) {
    for (const mark of current) {
      if (previous !== null && previous.has(mark)) continue;
      sql.exec(
        "INSERT INTO ws_tex_seat_line_savers (note_id, mark, account) VALUES (?, ?, ?) ON CONFLICT(note_id, mark) DO UPDATE SET account = excluded.account",
        noteId, mark, account,
      );
    }
  }
  sql.exec(
    "INSERT INTO ws_tex_seat_marks (note_id, marks) VALUES (?, ?) ON CONFLICT(note_id) DO UPDATE SET marks = excluded.marks",
    noteId, JSON.stringify(current),
  );
}

/**
 * One note save's mail lines recorded for a seat wake: reads the saved bytes, keeps the mail events, and records
 * each new line with the save's saver. Never fails a write; anything that cannot be read or parsed records nothing.
 */
export function noteSeatSave(sql, key, change) {
  if (typeof key !== "string" || !key.startsWith("notes/") || change?.changed !== true || !change.bytes) return;
  try {
    const text = new TextDecoder().decode(change.bytes);
    const events = seatMail.parseMail(text).events.filter((event) => event.kind === "mail");
    recordSeatSave(sql, key, change, events.map((line) => seatLineKey(text, line)), change.saver);
  } catch {
    // Recording who saved never fails a write.
  }
}

/** A deleted note keeps no saver rows. */
export function forgetSeatNote(sql, key) {
  const noteId = noteIdOfKey(key);
  if (noteId === null) return;
  init(sql);
  sql.exec("DELETE FROM ws_tex_seat_line_savers WHERE note_id = ?", noteId);
  sql.exec("DELETE FROM ws_tex_seat_marks WHERE note_id = ?", noteId);
  sql.exec("DELETE FROM ws_tex_seat_staged WHERE note_id = ?", noteId);
}
