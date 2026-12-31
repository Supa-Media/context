/**
 * What a move's link rewrite has to know, looked up instead of listed (SUPA-476;
 * `docs/decisions/storage-and-credentials/paths-on-read.md`, "A pass looks up what it needs").
 *
 * The control plane's rewrite (`apps/convex/functions/lib/fileOps/references.ts`) needs four things: the notes whose
 * links name what moved, the notes whose links cannot be told, the notes sharing a name with what moved (a bare link is
 * followed only where it can mean one note), and the notes whose `area:` or `works_in` names a folder that moved. It
 * used to list every file in the workspace for the third and open every front note for the fourth, once a move: on
 * 2026-12-26 a run of moves in one workspace opened 43,000 notes in fifty minutes. Each is an index here.
 *
 * Answers are supersets, unfiltered: the caller judges every path with `canSee`, and reads a note before it changes it.
 * `null` where an answer would not be certain, and the caller lists as before.
 */

import { hasTable } from "./hasTable.js";

/** Names, paths and folders one ask may hold, together. */
export const MOVE_LINKS_ASK = 2_000;
/** Notes one ask reads again from their text before it gives up. */
const READ_AGAIN = 500;
/** Notes whose links cannot be told, past which the caller reads the old way (`facts.js` `UNPARSED_CAP`). */
const UNPARSED = 500;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** Hyphens, underscores and every space `\s` matches, as code points: what a loose name sets aside (`links.js` `looseName`). */
const SET_ASIDE = [32, 95, 45, 9, 10, 11, 12, 13, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279];
/** The two letters whose small form `foldedName` lets through and SQLite's `lower` does not make: the Kelvin sign and the dotted capital I. */
const SMALL = [[8490, "'k'"], [304, "'i' || char(775)"]];
const BASENAME = "replace(path, rtrim(path, replace(path, '/', '')), '')";
/** A row's file name with those dropped and its case folded: two names a bare link reads as one are equal here. */
const FOLDED = [...SMALL, ...SET_ASIDE.map((code) => [code, "''"])].reduce((inner, [code, small]) => `replace(${inner}, char(${code}), ${small})`, `lower(${BASENAME})`);
const LIVE_NOTE = "gone = 0 AND kind = 'file' AND lower(substr(path, -3)) = '.md'";
const NAMES_AREA = `(instr(props, '"area":') > 0 OR instr(props, '"works_in":') > 0)`;
/** A live note whose text is not under a note key: the project index, which this rests on, never reads it. */
export const ELSEWHERE = `${LIVE_NOTE} AND (CASE WHEN storage_key IS NOT NULL THEN storage_key GLOB 'notes/*' ELSE note_id IS NOT NULL END) = 0`;

export const ELSEWHERE_INDEX = `CREATE INDEX IF NOT EXISTS ws_rows_elsewhere ON ws_rows (path) WHERE ${ELSEWHERE}`;

const INDEXES = [
  `CREATE INDEX IF NOT EXISTS ws_rows_loose_name ON ws_rows (${FOLDED}) WHERE ${LIVE_NOTE}`,
  ELSEWHERE_INDEX,
  `CREATE INDEX IF NOT EXISTS ws_facts_areas ON ws_facts (key) WHERE ${NAMES_AREA}`,
  "CREATE INDEX IF NOT EXISTS ws_facts_cut ON ws_facts (key) WHERE whole = 0",
];

/**
 * A name as `FOLDED` holds it, or null where SQLite cannot fold it as `looseName` does: its `lower` knows only the
 * plain letters, so a name with any other letter that has two cases is not looked up.
 */
export function foldedName(name) {
  const folded = name.toLowerCase().replace(/[\s_-]+/g, "");
  for (const letter of folded) if (letter > "\u007f" && letter.toUpperCase() !== letter) return null;
  return `${folded}.md`;
}

/**
 * The notes the note index looked at while no live row named them (`noteIndex.js` `apply`): their links were not
 * read then, and nothing marks them when a row names them later.
 */
export function unreadNotes(sql) {
  let ready = false;
  function schema() {
    if (ready) return;
    if (!hasTable(sql, "ws_facts_unread")) {
      sql.exec("CREATE TABLE IF NOT EXISTS ws_facts_unread (key TEXT PRIMARY KEY) WITHOUT ROWID");
      // Once a workspace: every note indexed before this table was kept, whose facts are not at its text.
      // full-scan-ok: runs once, when the table is made
      sql.exec("INSERT OR IGNORE INTO ws_facts_unread (key) SELECT i.key FROM ws_project_index i LEFT JOIN ws_facts f ON f.key = i.key WHERE f.etag IS NOT i.etag");
    }
    ready = true;
  }
  return {
    add(key) {
      schema();
      sql.exec("INSERT OR IGNORE INTO ws_facts_unread (key) VALUES (?)", key);
    },
    drop(key) {
      schema();
      sql.exec("DELETE FROM ws_facts_unread WHERE key = ?", key);
    },
    /** Read the links of every one of them a live note row names now; whether all were read. */
    readLive(index, read) {
      schema();
      const found = all(
        sql.exec(
          // full-scan-ok: a note leaves this table when it is read, so it holds the ones no live row names
          `SELECT u.key AS key FROM ws_facts_unread u CROSS JOIN ws_rows r INDEXED BY ws_search_rows_key ON r.storage_key = u.key WHERE r.gone = 0
           UNION SELECT u.key FROM ws_facts_unread u CROSS JOIN ws_rows r INDEXED BY ws_rows_note ON r.note_id = substr(u.key, 7, length(u.key) - 9) WHERE r.storage_key IS NULL AND r.gone = 0
           LIMIT ?`,
          READ_AGAIN + 1,
        ),
      );
      for (const { key } of found.slice(0, READ_AGAIN)) {
        const note = index.liveNote(key);
        // Shadowed by a newer row at its path, or no note: nobody's link is in it.
        if (note !== null) {
          read({ key, path: note.path });
          sql.exec("DELETE FROM ws_facts_unread WHERE key = ?", key);
        }
      }
      return found.length <= READ_AGAIN;
    },
  };
}

function asked(value, holds) {
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string" && entry !== "" && entry.length <= 4096)) throw new TypeError(`not a list of ${holds}`);
  return [...new Set(value)];
}

/**
 * `{sources, names, shared, folders}`: the renamed paths, their bare names, the names whose every holder is wanted, and
 * the folders that moved. `{pointing, unparsed, shared, areas}`, each a list of paths, or null.
 *
 * @param {{ sql: object, index: object, unread: ReturnType<typeof unreadNotes>, read: (note: {key: string, path: string}) => void, sweep: number }} held
 */
export function moveLinks({ sql, index, unread, read, sweep }) {
  let ready = false;
  return function answer(fields) {
    const sources = asked(fields.sources, "paths");
    const names = asked(fields.names, "names");
    const folders = asked(fields.folders, "folders");
    const shared = asked(fields.shared, "names").map(foldedName);
    if (sources.length + names.length + folders.length + shared.length > MOVE_LINKS_ASK || shared.includes(null)) return null;
    // Every note's facts are at its text once the note index is: it reads each change (`noteIndex.js` `apply`).
    if (!index.settled(sweep) || !unread.readLive(index, read)) return null;
    if (!ready) {
      for (const statement of INDEXES) sql.exec(statement);
      ready = true;
    }
    const unparsed = all(sql.exec(`SELECT path FROM ws_rows INDEXED BY ws_rows_elsewhere WHERE ${ELSEWHERE} LIMIT ?`, UNPARSED + 1)).map((row) => row.path);
    const pathsOf = (rows) => rows.map(({ key }) => index.liveNote(key)?.path).filter((path) => typeof path === "string");
    const cut = all(sql.exec("SELECT key FROM ws_facts INDEXED BY ws_facts_cut WHERE whole = 0 LIMIT ?", UNPARSED + 1));
    if (unparsed.length + cut.length > UNPARSED) return null;
    unparsed.push(...pathsOf(cut));

    const pointing = new Set();
    for (const [kind, targets] of [["path", sources], ["name", names]]) {
      for (const target of targets) {
        for (const path of pathsOf(all(sql.exec("SELECT DISTINCT key FROM ws_links WHERE kind = ? AND target = ?", kind, target)))) pointing.add(path);
      }
    }
    const holders = new Set();
    for (const name of new Set(shared)) {
      for (const { path } of all(sql.exec(`SELECT path FROM ws_rows INDEXED BY ws_rows_loose_name WHERE ${LIVE_NOTE} AND ${FOLDED} = ?`, name))) holders.add(path);
    }
    const areas = new Set();
    if (folders.length > 0) {
      const written = folders.map((folder) => JSON.stringify(folder).slice(1, -1));
      const naming = all(sql.exec(`SELECT key, props FROM ws_facts INDEXED BY ws_facts_areas WHERE ${NAMES_AREA}`)).filter(({ props }) => written.some((folder) => props.includes(folder)));
      for (const path of pathsOf(naming)) areas.add(path);
    }
    return { pointing: [...pointing], unparsed, shared: [...holders], areas: [...areas] };
  };
}
