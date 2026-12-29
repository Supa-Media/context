/**
 * Agent Mail's rows (SUPA-292, `docs/decisions/note-mail-rows.md`): one row per message, one per
 * thread, one per note and side for listing chats, and one per person's last look at a thread and one per chat they pinned, in the workspace object's own SQLite beside the notes they are
 * made from. The note stays the record; these rows are rebuilt from it and never the other way round.
 *
 * Ids, as every shape uses them:
 *   chat     the two sides as the mail note is named (`pos-1--pos-3`), or the note's id where it has no such name
 *   thread   `<noteId>:<thread id in its note>` (`mail.cjs` `threadIdOf` is unique only inside one note)
 *   message  `<noteId>:<sent time>`, and `<noteId>:<sent time>~2` for a second line with the same time
 *
 * Every time is integer milliseconds.
 *
 * `state` is stored as if no time passes. `closes_at` is when a quiet thread closes by itself (`mailThreads.cjs`
 * `AUTO_CLOSE_MS`), so a reader treats `closes_at <= now` as closed (closed by nobody, since `closes_at`), a waiting
 * row included. A thread in an archive copy is always closed. `ws_mail_notes.etag` is the note version a note's rows were made from: where it is not the note's,
 * the rows are behind.
 */

export const MAIL_ROW_TABLES = Object.freeze({ messages: "ws_mail_messages", threads: "ws_mail_threads", notes: "ws_mail_notes", sides: "ws_mail_sides", seen: "ws_mail_seen", botReads: "ws_mail_bot_reads", pins: "ws_mail_pins", later: "ws_mail_later", words: "ws_mail_words", sources: "ws_mail_sources", fill: "ws_mail_fill" });

/** The `thread` of the seen row that means "everything up to here is read". */
export const SEEN_ALL = "";
/** What starts the `thread` of a seen row that means "marked unread by the person" (`seen.js`). No thread id starts so. */
export const UNREAD = "unread:";
/** Before a thread, or a chat, its reader muted (`mute.js`). */
export const MUTE = "mute:";
export const MUTE_CHAT = "mute-chat:";

/** A message's `seq` from its sent time: `seqOf(at)` first, then the next free number where that one is taken. */
export const seqOf = (at) => at * 1000;

export const THREAD_STATES = Object.freeze(["open", "waiting", "answered", "closed"]);
export const MESSAGE_KINDS = Object.freeze(["ask", "reply", "note", "ack", "close", "topic"]);

/** The most one read returns, and the page size every cursor steps by. */
export const PAGE = 50;

const STATEMENTS = [
  // One row per message. `seq` orders them and is the words table's rowid: the sent time in ms times 1000, or the
  // next free number where two share a time, so mail filled in late still reads newest first with no sort.
  // `sender` and `recipient` are a line's from and to (SQL keeps those two words); `app`, `used` and `mail_kind` are
  // what a line was signed with, as `mail.cjs` reads them.
  `CREATE TABLE IF NOT EXISTS ws_mail_messages (
     seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, thread TEXT NOT NULL, note_id TEXT NOT NULL, chat TEXT NOT NULL,
     at INTEGER NOT NULL, sender TEXT NOT NULL, recipient TEXT, kind TEXT NOT NULL, reply_to TEXT, text TEXT NOT NULL,
     app TEXT, used INTEGER, mail_kind TEXT, archived TEXT
   )`,
  "CREATE INDEX IF NOT EXISTS ws_mail_messages_thread ON ws_mail_messages (thread, seq)",
  "CREATE INDEX IF NOT EXISTS ws_mail_messages_note ON ws_mail_messages (note_id, seq)",
  "CREATE INDEX IF NOT EXISTS ws_mail_messages_sender ON ws_mail_messages (sender, seq)",
  "CREATE INDEX IF NOT EXISTS ws_mail_messages_archived ON ws_mail_messages (archived) WHERE archived IS NOT NULL",
  "CREATE INDEX IF NOT EXISTS ws_mail_messages_recipient ON ws_mail_messages (recipient, seq)",
  // One row per thread. `archived` is the id of the archive note its messages moved to, or null while it is live
  // (the same on a message); `note_id` stays the live note's, and a reader must be allowed to see both.
  `CREATE TABLE IF NOT EXISTS ws_mail_threads (
     id TEXT PRIMARY KEY, note_id TEXT NOT NULL, chat TEXT NOT NULL, topic TEXT NOT NULL, opened_by TEXT NOT NULL,
     state TEXT NOT NULL, waiting_on TEXT, since INTEGER, closes_at INTEGER, last_at INTEGER NOT NULL,
     last_from TEXT NOT NULL, excerpt TEXT NOT NULL, count INTEGER NOT NULL, closed_by TEXT, reason TEXT,
     archived TEXT, answer TEXT
   ) WITHOUT ROWID`,
  "CREATE INDEX IF NOT EXISTS ws_mail_threads_chat ON ws_mail_threads (chat, last_at DESC, id DESC)",
  "CREATE INDEX IF NOT EXISTS ws_mail_threads_note ON ws_mail_threads (note_id, state, last_at DESC, id DESC)",
  "CREATE INDEX IF NOT EXISTS ws_mail_threads_waiting ON ws_mail_threads (waiting_on, note_id, since) WHERE state = 'waiting'",
  // The waits still open on a name, for Asks: those with no end, then those that end after now (`waits.js`).
  "CREATE INDEX IF NOT EXISTS ws_mail_threads_waits ON ws_mail_threads (waiting_on, closes_at, note_id, since, last_at, archived) WHERE state = 'waiting'",
  // The waits by who opened the thread, for the asks a bot made (`asks/finishedAsks.js`).
  "CREATE INDEX IF NOT EXISTS ws_mail_threads_asked ON ws_mail_threads (opened_by) WHERE state = 'waiting'",
  "CREATE INDEX IF NOT EXISTS ws_mail_threads_archived ON ws_mail_threads (archived) WHERE archived IS NOT NULL",
  // Which archive copies a note's threads moved to, so those a reader may not see are never in their counts.
  "CREATE INDEX IF NOT EXISTS ws_mail_threads_copies ON ws_mail_threads (note_id, archived) WHERE archived IS NOT NULL",
  // The live threads by when each closed or will, for `tidy.js` alone.
  "CREATE INDEX IF NOT EXISTS ws_mail_threads_ended ON ws_mail_threads (CASE WHEN state = 'closed' THEN since ELSE closes_at END, note_id) WHERE archived IS NULL",
  // One row per note holding mail: what a list of chats pages over, so listing 50 chats never groups every thread.
  // `threads` is the note's total, archived ones included, and `open` those not closed; `joined` is its names as JSON,
  // and `gone` those who left and have not come back: null on a row from before it was kept, until `writer.js` reads it.
  // `grouped` is a group note's name and members as JSON (`mail/botGroups.js`), null on any other and on one not saved since
  // it was kept.
  `CREATE TABLE IF NOT EXISTS ws_mail_notes (
     note_id TEXT PRIMARY KEY, chat TEXT NOT NULL, last_at INTEGER NOT NULL, threads INTEGER NOT NULL DEFAULT 0,
     open INTEGER NOT NULL DEFAULT 0, joined TEXT NOT NULL DEFAULT '[]', etag TEXT NOT NULL, gone TEXT, grouped TEXT
   ) WITHOUT ROWID`,
  "CREATE INDEX IF NOT EXISTS ws_mail_notes_last ON ws_mail_notes (last_at DESC, note_id DESC)",
  "CREATE INDEX IF NOT EXISTS ws_mail_notes_chat ON ws_mail_notes (chat)",
  // One row per side of a note's mail (a name, `@handle` or `pos-N`; `shapes.js` `sidesOf`): Inbox is the chats where
  // a side is the reader or a seat they hold. `last_at` is the note's.
  `CREATE TABLE IF NOT EXISTS ws_mail_sides (
     side TEXT NOT NULL, last_at INTEGER NOT NULL, note_id TEXT NOT NULL, PRIMARY KEY (side, last_at, note_id)
   ) WITHOUT ROWID`,
  "CREATE INDEX IF NOT EXISTS ws_mail_sides_note ON ws_mail_sides (note_id)",
  // What each person last saw. A row whose thread is '' means "everything up to here is read", so the page's first
  // opening does not show years of mail as unread.
  `CREATE TABLE IF NOT EXISTS ws_mail_seen (
     who TEXT NOT NULL, thread TEXT NOT NULL, seen_at INTEGER NOT NULL, PRIMARY KEY (who, thread)
   ) WITHOUT ROWID`,
  // The chats each person pinned or put in a section of their own (`section`, null for a pin), in the order they did (`pins.js`).
  `CREATE TABLE IF NOT EXISTS ws_mail_pins (
     who TEXT NOT NULL, chat TEXT NOT NULL, place INTEGER NOT NULL, section TEXT, PRIMARY KEY (who, chat)
   ) WITHOUT ROWID`,
  // The asks each person put off, and when each comes back (`later.js`).
  `CREATE TABLE IF NOT EXISTS ws_mail_later (
     who TEXT NOT NULL, ask TEXT NOT NULL, until INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (who, ask)
   ) WITHOUT ROWID`,
  // How far each bot has read each thread, and when it got there (`botReads.js`).
  `CREATE TABLE IF NOT EXISTS ws_mail_bot_reads (
     thread TEXT NOT NULL, bot TEXT NOT NULL, through INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (thread, bot)
   ) WITHOUT ROWID`,
  // When a bot's marks here begin: before that, nothing is known of what it had not read.
  "CREATE INDEX IF NOT EXISTS ws_mail_bot_reads_bot ON ws_mail_bot_reads (bot, at)",
  // The words of every message and its thread's topic, for search; its rowid is the message's `seq`.
  "CREATE VIRTUAL TABLE IF NOT EXISTS ws_mail_words USING fts5(topic, text, tokenize='unicode61 remove_diacritics 2')",
  // The writer's own (`writer.js`), read by nothing else: what each stored note's rows were made from. An archive copy
  // is a note of its own here: `home` is the live note its lines belong to (else its own id), and `rank` orders copies,
  // newest highest, 0 for a live note.
  `CREATE TABLE IF NOT EXISTS ws_mail_sources (
     note_id TEXT PRIMARY KEY, path TEXT, etag TEXT NOT NULL, home TEXT NOT NULL, chat TEXT NOT NULL, rank INTEGER NOT NULL,
     body_length INTEGER NOT NULL, body_hash INTEGER NOT NULL, lines INTEGER NOT NULL
   ) WITHOUT ROWID`,
  "CREATE INDEX IF NOT EXISTS ws_mail_sources_home ON ws_mail_sources (home)",
  // How far the fill is, and the notes whose rows failed, and the notes last tidied (`tidy.js`).
  "CREATE TABLE IF NOT EXISTS ws_mail_fill (name TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID",
];

const made = new WeakSet();

/** The tables, made once per object SQL. Costs nothing after the first call. */
export function ensureMailRows(sql) {
  if (made.has(sql)) return;
  for (const statement of STATEMENTS) sql.exec(statement);
  const columnsOf = (table) => sql.exec(`SELECT name FROM pragma_table_info('${table}')`).toArray().map((column) => column.name);
  // `answer`: what the Answer a thread waits to have accepted said, "done" or "cant" (SUPA-493); null on any other.
  if (!columnsOf("ws_mail_threads").includes("answer")) sql.exec("ALTER TABLE ws_mail_threads ADD COLUMN answer TEXT");
  const columns = columnsOf("ws_mail_notes");
  if (!columns.includes("gone")) sql.exec("ALTER TABLE ws_mail_notes ADD COLUMN gone TEXT");
  if (!columns.includes("grouped")) sql.exec("ALTER TABLE ws_mail_notes ADD COLUMN grouped TEXT");
  if (!columnsOf("ws_mail_pins").includes("section")) sql.exec("ALTER TABLE ws_mail_pins ADD COLUMN section TEXT");
  sql.exec("CREATE INDEX IF NOT EXISTS ws_mail_notes_gone ON ws_mail_notes (note_id) WHERE gone IS NULL");
  sql.exec("CREATE INDEX IF NOT EXISTS ws_mail_notes_grouped ON ws_mail_notes (note_id) WHERE grouped IS NOT NULL");
  made.add(sql);
}

/**
 * With the switch off, everything the rows hold goes: no save or delete would reach them, and a note erased while they
 * are off must not leave its words here. All of it is made again from the notes. What people have seen, pinned and put off and bots
 * have read is not, so it stays. Never throws: this runs as the object starts.
 */
export function dropMailRows(sql) {
  made.delete(sql);
  for (const [name, table] of Object.entries(MAIL_ROW_TABLES)) {
    if (name === "seen" || name === "botReads" || name === "pins" || name === "later") continue;
    try {
      sql.exec(`DROP TABLE IF EXISTS ${table}`);
    } catch (error) {
      console.log(JSON.stringify({ event: "mail_rows_drop_failed", table, reason: String(error?.name ?? "Error") }));
    }
  }
}
