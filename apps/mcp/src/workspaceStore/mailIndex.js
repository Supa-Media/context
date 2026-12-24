/**
 * Every note with mail in it, for the app's Mail page (the owner, 2026-11-25, approving the boards: "a mail icon
 * underneath the map that opens up in a full page view - and it can show special views for mail to bots, mail to
 * areas, and other regular notes").
 *
 * Mail is a ```mail block in a note's own Markdown (`packages/shared/src/mail.cjs`), in a mail folder's note
 * (`<area>/mail/<sender>.md`, `bots/<bot>/mail/<sender>.md`) or at the bottom of any note agents work on together.
 * Nothing names which notes those are, so this keeps a summary of each note's block beside the text it is read
 * from: how many messages, who joined, and the newest one. Like the facts (`facts.js`) it is a cache, read again
 * whenever a note's stored etag differs from the one it was read at, at the moment somebody asks; dropping the table
 * loses nothing.
 *
 * `{ask: "mail"}` answers the notes the reader may see that hold mail, newest message first, each `{path, count,
 * joined, apps, last, waiting}` where `waiting` is the newest open ask `{at, from, to}` or null, `last` is `{at, from, to, used, text}` with its text cut to `LAST_TEXT` and `apps` is the
 * app each sender signed with, by name (`builder` → `Claude Code · @seyi`), for its face on the list. A note the reader may
 * not see is never read for them. `complete: false` when more notes changed than one ask reads; the next ask reads on.
 *
 * With `q` (Agent Mail's own search; Dev2, 2026-11-28: "agent mail needs its own search") it also answers `hits`: the
 * lines in those same notes whose words or sender hold `q`, newest first, each `{path, at, from, replyTo, text}`, so
 * the page can open the conversation, or the thread, at that line. Only notes the reader may see are read for it.
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import { isWorkspaceObjectKey } from "./api.js";
import { isArchivedPath } from "../mail/archive.js";

const { openAsk, parseMail } = mail;

/** Notes one ask reads again before it answers. */
export const MAIL_READ_BUDGET = 2_000;
/** Notes one answer names at most. */
export const MAIL_NOTES_CAP = 500;
/** How far behind the newest save an ask looks again, for saves stamped out of order. */
export const MARK_SLACK_MS = 60_000;
/**
 * How often an ask walks every note anyway (`SCANNED_NOTES`), for what no save marks: a row that arrived after its
 * note's text, a summary dropped as unreadable. Still only notes with mail or unread text leave SQLite.
 */
export const RESCAN_MS = 10 * 60_000;
/** Characters of the newest message an answer carries. */
export const LAST_TEXT = 280;
/** Lines one search answers at most. */
export const MAIL_HITS_CAP = 50;

/** A search's `from:<name>` and `to:<name>` (the last of each wins, lower-cased, a person's `@` kept) and its other words. */
export function mailQueryOf(q) {
  let from = null;
  let to = null;
  const rest = [];
  for (const part of String(q).trim().split(/\s+/)) {
    const tag = /^(from|to):(\S+)$/i.exec(part);
    if (tag === null) {
      if (part !== "") rest.push(part);
      continue;
    }
    const name = tag[2].toLowerCase();
    if (tag[1].toLowerCase() === "from") from = name;
    else to = name;
  }
  return { from, to, words: rest.join(" ").toLowerCase() };
}
/** Characters of a found line an answer carries. */
const HIT_TEXT = 280;
/** Names of who joined a note's mail, at most. */
const JOINED_CAP = 12;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_mail_index (key TEXT PRIMARY KEY, etag TEXT NOT NULL, summary TEXT)",
  "CREATE INDEX IF NOT EXISTS ws_mail_index_with_summary ON ws_mail_index (key) WHERE summary IS NOT NULL",
  // `mark`: set once every note has been read at its text, the save time asks look from since, so an ask reads only
  // notes with mail and notes saved after it.
  "CREATE TABLE IF NOT EXISTS ws_mail_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)",
  // Notes saved after a time, found without walking every note (`objects.uploaded` is each save's time).
  "CREATE INDEX IF NOT EXISTS objects_uploaded ON objects (uploaded)",
];
const KEY = "COALESCE(r.storage_key, CASE WHEN r.note_id IS NULL THEN NULL ELSE 'notes/' || r.note_id || '.md' END)";
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
/** The later live row at a path wins it. */
const LATEST = `NOT EXISTS (
  SELECT 1 FROM ws_rows later
  WHERE later.path = r.path AND later.gone = 0 AND later.kind = 'file'
    AND (later.at > r.at OR (later.at = r.at AND later.rowid > r.rowid))
)`;
/**
 * Before the index is whole: every live Markdown note that holds mail or has not been read at its stored text. A note
 * read at its text and holding no mail never leaves SQLite.
 */
const SCANNED_NOTES = `SELECT r.path AS path, ${KEY} AS key, o.etag AS etag, m.etag AS indexed, m.summary AS summary
  FROM ws_rows r
  LEFT JOIN objects o ON o.key = ${KEY}
  LEFT JOIN ws_mail_index m ON m.key = ${KEY}
  WHERE r.gone = 0 AND r.kind = 'file' AND r.path LIKE '%.md'
    AND (m.summary IS NOT NULL OR m.etag IS NULL OR m.etag IS NOT o.etag)
    AND ${LATEST}
  ORDER BY r.at`;
/**
 * Once it is whole: only the notes with mail and the notes saved since the mark (`?`), found by their keys
 * (`notes/<noteId>.md`) through the rows' note id index, so an ask never walks the workspace's other notes. The Gmail
 * shape Dev asked for (2026-12-13: "agent mail needs to load blazingly fast"): the list is kept up as notes are saved,
 * and opening reads it.
 */
const BUILT_NOTES = `SELECT r.path AS path, w.key AS key, o.etag AS etag, m.etag AS indexed, m.summary AS summary
  FROM (SELECT key FROM ws_mail_index WHERE summary IS NOT NULL UNION SELECT key FROM objects WHERE uploaded >= ?) w
  JOIN ws_rows r ON r.note_id = substr(w.key, 7, length(w.key) - 9)
  LEFT JOIN objects o ON o.key = w.key
  LEFT JOIN ws_mail_index m ON m.key = w.key
  WHERE ${KEY} = w.key AND r.gone = 0 AND r.kind = 'file' AND r.path LIKE '%.md' AND ${LATEST}
  ORDER BY r.at`;
/** A cheap look before a parse: a note without the fence has no mail. */
const FENCE = "```mail";

/** What a note's text says about its mail, or null when it holds none. */
export function mailSummaryOf(text, path = null) {
  if (typeof text !== "string" || !text.includes(FENCE)) return null;
  const { block, events } = parseMail(text);
  if (block === null) return null;
  const messages = events.filter((event) => event.kind === "mail");
  const joined = [...new Set(events.map((event) => event.from))].slice(0, JOINED_CAP);
  const newest = messages[messages.length - 1];
  // Each sender's newest app, so the list can draw an agent by its app (Claude's logo, and whose Claude it is).
  const apps = {};
  for (const event of events) if (event.app && joined.includes(event.from)) apps[event.from] = event.app;
  // How many messages here have replies (`[re <at>]`): the threads the list's card counts.
  const threads = new Set(messages.map((event) => event.replyTo).filter((at) => typeof at === "string")).size;
  return {
    count: messages.length,
    threads,
    joined,
    apps,
    // The newest ask nobody it went to has answered yet (`mail.cjs` `openAsk`), for the Mail page's Waiting state.
    waiting: openAsk(events, path),
    last:
      newest === undefined
        ? null
        : { at: newest.at, from: newest.from, to: newest.to ?? null, used: newest.used ?? null, text: newest.text.length > LAST_TEXT ? `${newest.text.slice(0, LAST_TEXT - 1)}…` : newest.text },
  };
}

/** The mail half of a workspace object's facts. `sql` is its SQLite; `objects` its key store. */
export function workspaceMailIndex(sql, objects, { now = Date.now } = {}) {
  for (const statement of SCHEMA) sql.exec(statement);

  /**
   * Live Markdown notes that hold mail or have not been read at their stored text, the later row winning a path, with
   * their stored etag and the one their summary was read at. A note read at its text and holding no mail never leaves
   * SQLite: in a workspace of 20,000 notes and a few hundred with mail, building and judging every row on each ask kept
   * the object busy for seconds while bots asked it too, and Agent Mail took that long to open (Dev, 2026-12-13: "it
   * always randomly does not work or its super slow to load").
   */
  function notes() {
    const mark = markOf();
    const scan = mark === null || !(now() - metaOf("scanned") < RESCAN_MS);
    const found = all(scan ? sql.exec(SCANNED_NOTES) : sql.exec(BUILT_NOTES, mark));
    const byPath = new Map();
    // Archived agent mail (`mail/archive.js`) is a record, not a conversation: the Mail page never lists it.
    for (const note of found) if (!(isArchivedPath(note.path) && /(^|\/)mail\/[^/]+$/.test(note.path))) byPath.set(note.path, note);
    return byPath;
  }

  /** A number kept in `ws_mail_meta`, or null. */
  function metaOf(name) {
    const value = Number(all(sql.exec("SELECT value FROM ws_mail_meta WHERE name = ?", name))[0]?.value);
    return Number.isFinite(value) ? value : null;
  }
  const setMeta = (name, value) => sql.exec("INSERT INTO ws_mail_meta (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", name, String(value));
  /** The save time asks look from, or null until every note has been read once. */
  const markOf = () => metaOf("mark");

  /** Look from the newest save, less `MARK_SLACK_MS`, so a save stamped a little behind another is never missed. */
  function setMark() {
    const newest = Number(all(sql.exec("SELECT MAX(uploaded) AS at FROM objects"))[0]?.at);
    const mark = Number.isFinite(newest) ? newest - MARK_SLACK_MS : 0;
    // Written only when it moves: most asks find nothing saved since.
    if (mark !== markOf()) setMeta("mark", mark);
  }

  function read(note) {
    const found = objects.get(note.key, {});
    if (found === null || found.body === undefined) {
      sql.exec("DELETE FROM ws_mail_index WHERE key = ?", note.key);
      return null;
    }
    const summary = mailSummaryOf(new TextDecoder().decode(found.body), note.path);
    const json = summary === null ? null : JSON.stringify(summary);
    sql.exec(
      "INSERT INTO ws_mail_index (key, etag, summary) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET etag = excluded.etag, summary = excluded.summary",
      note.key,
      found.etag,
      json,
    );
    return json;
  }

  /**
   * The lines in `found` (notes already judged seen) holding `q` in their words or sender, newest first. `from:<name>`
   * and `to:<name>` in `q` keep only the lines that mailbox sent or was sent (Dev2, 2026-11-28: "see my poke bot and
   * check which mail its been sending out quickly"); the rest of `q` is the words, and may be empty when one is given.
   */
  function search(q, found) {
    const { from, to, words } = mailQueryOf(q);
    if (words === "" && from === null && to === null) return [];
    const keys = notes();
    const hits = [];
    for (const row of found) {
      const key = keys.get(row.path)?.key;
      if (typeof key !== "string") continue;
      const stored = objects.get(key, {});
      if (stored === null || stored.body === undefined) continue;
      for (const event of parseMail(new TextDecoder().decode(stored.body)).events) {
        if (event.kind !== "mail") continue;
        if (from !== null && event.from.toLowerCase() !== from) continue;
        if (to !== null && (event.to ?? "").toLowerCase() !== to) continue;
        if (words !== "" && !event.text.toLowerCase().includes(words) && !event.from.toLowerCase().includes(words)) continue;
        hits.push({ path: row.path, at: event.at, from: event.from, to: event.to ?? null, replyTo: event.replyTo ?? null, text: event.text.length > HIT_TEXT ? `${event.text.slice(0, HIT_TEXT - 1)}…` : event.text });
      }
    }
    hits.sort((a, b) => b.at.localeCompare(a.at) || a.path.localeCompare(b.path));
    return hits.slice(0, MAIL_HITS_CAP);
  }

  return {
    mail(_fields, sees) {
      let left = MAIL_READ_BUDGET;
      let complete = true;
      // A note left unread because this reader may not see it: the index is not whole until somebody who may reads it.
      let unseen = false;
      const scanning = markOf() === null || !(now() - metaOf("scanned") < RESCAN_MS);
      const out = [];
      for (const note of notes().values()) {
        if (typeof note.key !== "string" || !isWorkspaceObjectKey(note.key) || typeof note.etag !== "string") continue;
        let summary = note.summary;
        // A summary from before `threads` was kept is read again once, so the list's faces need no edit to the note.
        const stale = note.indexed !== note.etag || (typeof summary === "string" && !summary.includes('"threads":'));
        // Judged before it is read, so a note the reader may not see is never read for them.
        if (!sees(note.path)) {
          unseen ||= stale;
          continue;
        }
        if (stale) {
          if (left === 0) {
            complete = false;
            continue;
          }
          left -= 1;
          summary = read(note);
        }
        if (typeof summary !== "string") continue;
        try {
          out.push({ path: note.path, ...JSON.parse(summary) });
        } catch {
          // A row this build cannot read is read again next time.
          sql.exec("DELETE FROM ws_mail_index WHERE key = ?", note.key);
          unseen = true;
        }
      }
      // Summaries of notes no longer stored go once anything was read again, not on every ask: each sweep is a write.
      if (complete && left < MAIL_READ_BUDGET) {
        sql.exec("DELETE FROM ws_mail_index WHERE key NOT IN (SELECT key FROM objects)");
      }
      // Every note read at its text (on the first whole pass), or every note saved since the mark: look on from the
      // newest save. A note this reader may not see, or one not read yet, keeps the mark where it is.
      if (complete && !unseen) {
        setMark();
        if (scanning) setMeta("scanned", now());
      }
      const hits = typeof _fields?.q === "string" ? search(_fields.q, out) : undefined;
      out.sort((a, b) => (b.last?.at ?? "").localeCompare(a.last?.at ?? "") || a.path.localeCompare(b.path));
      return { served: true, mail: out.slice(0, MAIL_NOTES_CAP), complete, more: out.length > MAIL_NOTES_CAP, ...(hits === undefined ? {} : { hits }) };
    },
  };
}
