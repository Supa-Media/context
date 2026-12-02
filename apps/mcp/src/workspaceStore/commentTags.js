/**
 * A bot tagged in a note's comment hears it (Seyi, 2026-12-02: "tagging a bot in a note comment should reach that
 * bot"). Comments live in the note's own text (`packages/shared/src/comments.cjs`), however they were written: the
 * app's margin through the live editor, an agent's `write { action: "comment" }`, or by hand. Each lands here as a
 * saved note, so this is the one place that sees all of them, the way `botMail.js` sees every mail line.
 *
 * After each saved note it reads the note's comment threads and takes each comment it has not seen before. A comment
 * that tags `@<name>` (`packages/shared/src/commentTags.cjs`), where `<name>` is a bot with a card here
 * (`botDirectory.js`, by the mail name its card signs), reaches that bot twice over:
 *
 *   - **its queue**: one item per note in `ws_bot_inbox` (`botInbox.js`), kind `comment`, with the thread, so its next
 *     check-in (`orient { for, check: true }`) lists it, whether or not it has a webhook;
 *   - **its webhook**, when one is saved: the control plane is told (`POST /gateway/bots/mail`, type `comment`) and
 *     calls it, the same as mail.
 *
 * Neither carries the comment's words: the queue keeps the note, thread, who and when, and the check-in reads the
 * words out of the note for a reader allowed to see that note (`serve.js`). A tag is the commenter's own words asking
 * that bot in, so naming the note to that bot's webhook is what was asked.
 *
 * What it keeps: per note, the time of the newest comment it has taken and the comments at that time, so a later save
 * of the same note, an edit elsewhere in it or a resolve tells nobody again. A note it has never seen tells only of
 * comments from the last hour, so a note moved in or first saved here with old threads wakes nobody. A comment never
 * tags its own author, Tex is never told this way (it answers `@Tex` in the editor), and a sealed note says nothing.
 */

import comments from "../../../../packages/shared/src/comments.cjs";
import commentTagsModule from "../../../../packages/shared/src/commentTags.cjs";
import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import botFolders from "../../../../packages/shared/src/botFolders.cjs";

const { parseComments } = comments;
const { commentTags } = commentTagsModule;
const { mailJoinName } = areaBots;
const { cardMailName } = botFolders;

const WHO = /^@?[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/;
const NOTE_KEY = /^notes\/([A-Za-z0-9-]{1,128})\.md$/;
/** A comment older than this, in a note seen here for the first time, is not news. */
export const FIRST_SEEN_FRESH_MS = 60 * 60 * 1000;
/** Comments told from one save at most: a pasted block of old threads wakes a bot a few times, not hundreds. */
const MAX_TOLD_PER_SAVE = 20;
/** Paths of one tree change looked at: a move of thousands of notes is not read through for comments. */
const MAX_TREE_PATHS = 200;
const SCHEMA = ["CREATE TABLE IF NOT EXISTS ws_comment_tags (note_id TEXT PRIMARY KEY, last_at TEXT NOT NULL, at_last TEXT NOT NULL)"];

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const keyOf = (thread, event) => `${thread}|${event.author}|${event.at}`;

/**
 * `{noted(key, change), treeChanged(change), drain()}`, like `botMailWatch`: `noted` is the object's `onPut` and only remembers which notes
 * changed; `drain` reads them once the write has landed.
 *
 * @param {any} sql
 * @param {{rows: any, objects: any, bots: () => any, inbox: () => any, tell: (message: {type: "comment", bot: string, area: string, note: string, from: string, thread: string}) => void, defer?: (work: () => void) => void, now?: () => number}} deps
 */
export function commentTagWatch(sql, { rows, objects, bots, inbox, tell, defer = (work) => queueMicrotask(work), now = Date.now }) {
  for (const statement of SCHEMA) sql.exec(statement);
  const pending = new Set();
  let scheduled = false;

  /** The bot a tag names, as the mail name its card signs, or null for a person, Tex or nobody. */
  function botOfTag(tag) {
    if (tag === "tex") return null;
    const card = bots()?.cardOfMail?.(tag) ?? null;
    if (card === null) return null;
    const mail = cardMailName(card);
    return typeof mail === "string" && mail !== "" && mail !== "tex" ? mail : null;
  }

  function check(noteId) {
    const row = rows.byNoteId(noteId);
    if (typeof row?.path !== "string") return;
    const object = objects.get(`notes/${noteId}.md`);
    if (!object?.body) return;
    const text = new TextDecoder().decode(object.body);
    if (!text.includes("```comments")) return;
    const said = [];
    for (const thread of parseComments(text).threads) {
      for (const event of thread.events) if (event.kind === "comment" && typeof event.at === "string") said.push({ thread: thread.id, event });
    }
    if (said.length === 0) return;
    said.sort((a, b) => (a.event.at < b.event.at ? -1 : a.event.at > b.event.at ? 1 : 0));
    const newestAt = said[said.length - 1].event.at;
    const seen = all(sql.exec("SELECT last_at, at_last FROM ws_comment_tags WHERE note_id = ?", noteId))[0] ?? null;
    let toldAtLast = [];
    try {
      toldAtLast = seen === null ? [] : JSON.parse(seen.at_last);
    } catch {
      toldAtLast = [];
    }
    const fresh = said.filter(({ thread, event }) => {
      if (seen === null) return Date.parse(event.at) >= now() - FIRST_SEEN_FRESH_MS;
      if (event.at > seen.last_at) return true;
      return event.at === seen.last_at && !toldAtLast.includes(keyOf(thread, event));
    });
    const atLast = said.filter(({ event }) => event.at === newestAt).map(({ thread, event }) => keyOf(thread, event));
    if (seen === null || newestAt >= seen.last_at) {
      const keep = seen !== null && newestAt === seen.last_at ? [...new Set([...toldAtLast, ...atLast])] : atLast;
      sql.exec(
        "INSERT INTO ws_comment_tags (note_id, last_at, at_last) VALUES (?, ?, ?) ON CONFLICT(note_id) DO UPDATE SET last_at = excluded.last_at, at_last = excluded.at_last",
        noteId,
        newestAt,
        JSON.stringify(keep.slice(-50)),
      );
    }
    let told = 0;
    for (const { thread, event } of fresh) {
      const author = mailJoinName(String(event.author ?? "").replace(/^@/, ""));
      for (const tag of commentTags(event.text)) {
        if (told >= MAX_TOLD_PER_SAVE) return;
        const bot = botOfTag(tag);
        if (bot === null || bot === author) continue;
        const at = Date.parse(event.at);
        const wrote = String(event.author ?? "");
        // Who, as the control plane takes a sender (`@seyi`, `Claude`); an agent's longer name as its mail name.
        const from = WHO.test(wrote) ? wrote : mailJoinName(wrote);
        inbox()?.add?.({ bot, noteId, note: row.path, kind: "comment", area: null, from: wrote.slice(0, 80), at: Number.isFinite(at) ? at : now(), addressed: "one", thread });
        tell({ type: "comment", bot, area: "", note: row.path, from, thread });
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
        // Telling a bot never fails a save.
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
    /**
     * The object's `onTreeChange`: a new note's bytes land before its row (`createNote.js`), so a note with no row when
     * it was saved is checked again when its row lands. Only notes not seen here yet: a note that moved is no news.
     */
    treeChanged(change) {
      if (!Array.isArray(change?.paths)) return;
      for (const path of change.paths.slice(0, MAX_TREE_PATHS)) {
        const noteId = rows.byPath?.(path)?.noteId;
        if (typeof noteId !== "string" || noteId === "") continue;
        if (all(sql.exec("SELECT 1 AS seen FROM ws_comment_tags WHERE note_id = ?", noteId)).length > 0) continue;
        queue(noteId);
      }
    },
    drain,
  };
}

/** Words of a tag a check-in shows at most; the bot reads the whole thread in the note. */
export const TAG_WORDS_SHOWN = 500;

/**
 * The newest comment in `thread` of `text` that tags `bot`, as `{from, at, text}` (its words cut to `TAG_WORDS_SHOWN`),
 * or null. The check-in (`serve.js`) asks this only for a note its reader may read, so the words go no further than a
 * fetch of the note would.
 */
export function taggedComment(text, thread, bot) {
  if (typeof text !== "string" || !text.includes("```comments") || typeof thread !== "string") return null;
  const found = parseComments(text).threads.find((each) => each.id === thread);
  if (found === undefined) return null;
  const name = mailJoinName(bot);
  const tagging = found.events.filter((event) => event.kind === "comment" && commentTags(event.text).includes(name)).pop();
  if (tagging === undefined) return null;
  const words = String(tagging.text ?? "");
  return { from: String(tagging.author ?? ""), at: tagging.at, text: words.length > TAG_WORDS_SHOWN ? `${words.slice(0, TAG_WORDS_SHOWN)}…` : words };
}
