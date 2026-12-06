/**
 * Mentions on the workspace board (`packages/shared/src/mailBoard.cjs`; projects/agent-mail-v2, change 10, approved
 * by Seyi 2026-12-05): an `@name` in a board post creates an inbox item only for a bot that could read the post.
 *
 * The board is `board.md`, a mail note outside every area, so the mail watch (`botMail.js`) wakes nobody for it. This
 * watch reads each saved board and takes every post it has not seen (not only the newest: one save can carry several):
 *
 *   - each `@name` that is a bot's mail name (`botDirectory.js`), other than the post's own writer, is told: an inbox
 *     item of kind `board` in the post's thread, and a wake through its webhook. A board post is an FYI, never an
 *     ask: the item is listed in the bot's check but never owed (`botInbox.js` `isListed`), so it is not counted
 *     as waiting and never escalates or reaches a dead letter;
 *   - only when the bot's principal, the person whose bot it is (`principals.js`), may open the board: a bot that
 *     could not read the post is never told it exists. A name that is no bot's, Tex, or a person is told nothing here;
 *   - a writer's own line on the board answers what waited for it there, and a close drops its thread's items.
 *
 * A board never seen here tells only of posts from the last hour, so a board moved in or first saved with old posts
 * wakes nobody. What it keeps: per board, the time of the newest post taken. Never a post's words.
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import board from "../../../../packages/shared/src/mailBoard.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import { principalOf } from "./principals.js";

const { parseMail, SILENT_KINDS } = mail;
const { boardMentions, isBoardPath } = board;
const { cardMailName } = botFolders;

const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;
const SCHEMA = ["CREATE TABLE IF NOT EXISTS ws_board_seen (note_id TEXT PRIMARY KEY, last_at TEXT NOT NULL)"];
/** A post older than this, on a board seen here for the first time, is not news. */
export const BOARD_FIRST_SEEN_FRESH_MS = 60 * 60 * 1000;
/** Bots told from one save at most: a pasted block of old posts tells a few, not hundreds. */
const MAX_TOLD_PER_SAVE = 30;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * `{noted(key, change), treeChanged(change), drain()}`, like `botMailWatch`.
 *
 * @param {any} sql
 * @param {{rows: any, objects: any, facts: any, bots: () => any, inbox: () => any, sees: (handle: string, path: string) => boolean | null,
 *   areasRoot: () => string | null, tell: (message: object) => void, defer?: (work: () => void) => void, now?: () => number}} deps
 */
export function boardWatch(sql, { rows, objects, facts, bots, inbox, sees, areasRoot, tell, defer = (work) => queueMicrotask(work), now = Date.now }) {
  for (const statement of SCHEMA) sql.exec(statement);
  const pending = new Set();
  let scheduled = false;

  /** The bot a mention names, as its mail name, or null for a person, Tex or nobody. */
  function botOf(tag) {
    if (tag === "tex") return null;
    const card = bots()?.cardOfMail?.(tag) ?? null;
    if (card === null) return null;
    const name = cardMailName(card);
    return typeof name === "string" && name !== "" && name !== "tex" ? name : null;
  }

  /** Whether `bot` could read the board: its principal may open it. */
  function couldRead(bot, path) {
    const principal = principalOf(bots(), bot, { facts, areasRoot });
    return principal !== null && sees(principal, path) === true;
  }

  function check(noteId) {
    const row = rows.byNoteId(noteId);
    if (!isBoardPath(row?.path)) return;
    const object = objects.get(`notes/${noteId}.md`);
    if (!object?.body) return;
    const lines = parseMail(new TextDecoder().decode(object.body)).events.filter((event) => event.kind === "mail");
    if (lines.length === 0) return;
    const seen = all(sql.exec("SELECT last_at FROM ws_board_seen WHERE note_id = ?", noteId))[0]?.last_at ?? null;
    const at = now();
    // A post dated later than now never moves the stored time past now: every real post after it would read as old.
    const newestRaw = lines.reduce((newest, line) => (line.at > newest ? line.at : newest), "");
    const newest = Date.parse(newestRaw) > at ? new Date(at).toISOString() : newestRaw;
    if (seen === null || newest > seen) sql.exec("INSERT INTO ws_board_seen (note_id, last_at) VALUES (?, ?) ON CONFLICT(note_id) DO UPDATE SET last_at = excluded.last_at", noteId, newest);
    const fresh = lines.filter((line) => (seen === null ? Date.parse(line.at) >= at - BOARD_FIRST_SEEN_FRESH_MS : line.at > seen) && !(Date.parse(line.at) > at));
    let told = 0;
    for (const line of fresh) {
      const when = Date.parse(line.at);
      const writer = line.from.toLowerCase();
      // Writing on the board answers what waited for the writer there; a close drops its thread's items.
      inbox()?.clear?.(writer, { noteId, note: row.path }, when, { thread: line.thread });
      if (line.mailKind === "close") inbox()?.closeThread?.({ noteId, note: row.path }, line.thread, when);
      if (SILENT_KINDS.includes(line.mailKind)) continue;
      for (const tag of boardMentions(line.text)) {
        const bot = botOf(tag);
        if (bot === null || bot === writer || !couldRead(bot, row.path)) continue;
        if (told >= MAX_TOLD_PER_SAVE) return;
        inbox()?.add?.({ bot, noteId, note: row.path, kind: "board", area: null, from: line.from, at: when, ask: false, addressed: null, thread: line.thread });
        tell({ bot, area: "", note: row.path, from: line.from, thread: line.thread });
        told += 1;
      }
    }
  }

  function drain() {
    scheduled = false;
    const ids = [...pending];
    pending.clear();
    for (const noteId of ids) {
      try {
        check(noteId);
      } catch {
        // Telling a bot never fails a save. Logged by note id only: no words, no error text.
        console.log(JSON.stringify({ event: "board_watch_failed", noteId }));
      }
    }
  }

  function queue(noteId) {
    pending.add(noteId);
    if (!scheduled) {
      scheduled = true;
      defer(drain);
    }
  }

  return {
    noted(key, change) {
      const match = typeof key === "string" ? NOTE_KEY.exec(key) : null;
      if (match === null || change?.changed !== true) return;
      queue(match[1]);
    },
    /** A new board's bytes land before its row (`createNote.js`): it is read again when its row lands. */
    treeChanged(change) {
      if (!Array.isArray(change?.paths)) return;
      for (const path of change.paths) {
        if (!isBoardPath(path)) continue;
        const noteId = rows.byPath?.(path)?.noteId;
        if (typeof noteId === "string" && noteId !== "") queue(noteId);
      }
    },
    drain,
  };
}
