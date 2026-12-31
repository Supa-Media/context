/**
 * Ordered SQLite trigger outbox for the search split (SUPA-461, design.md section 2.2).
 *
 * Unlike `changeLog.js` (which keeps an unordered set of dirty ids), this outbox keeps
 * a strictly ordered log `(seq, row_id, kind)` with no note text, so `SearchStore` can
 * pull changes in order, detect any gap in `seq` after trimming, and resync in full.
 *
 * Triggers cover every writer: Convex pushes, the object's own writes, stage commits,
 * restores, wipes, and the person's Tex tables (`tex_objects`). Triggers never use
 * `INSERT OR IGNORE`: a trigger takes the conflict handling of the statement that fired it.
 *
 * Gated by `CONTEXT_SEARCH_OUTBOX` ("on" | "off", default "off").
 */

import { TEX_TABLES } from "../texStore/objects.js";
import { PERSON_TEX_KEY } from "./changeLog.js";
import { hasTable } from "./hasTable.js";
import { AWAY_TABLE, isAway } from "./texAway.js";
import { WorkspaceRowRefused } from "./rows.js";
import { searchServeConfigured } from "../searchSplitFlags.js";

/** Where a person's Tex keys start (`store/texRouting.js`). */
const PERSON_TEX = ["tex", "person"].join("/");
const NOTE_KEY_ID = /^notes\/([^/]+)\.md$/;

/** Most outbox rows one `pull` reads at a time. */
export const MAX_OUTBOX_PULL = 500;
/** Outbox change kinds (no note text is ever stored). */
export const OUTBOX_KINDS = Object.freeze(["changed", "moved", "trashed", "erased", "wiped"]);
/** Exact busy message for grep when SearchStore is catching up or cannot authorize (Urkel, SUPA-461). */
export const SEARCH_BUSY_MESSAGE = "Search is catching up, so nothing was searched. Try again in a few seconds.";
/** Gateway-only search split ops (also listed in `door.js` `GATEWAY_ONLY`). */
export const SEARCH_SPLIT_OPS = Object.freeze({
  OUTBOX_HEAD: "ws.search.outbox.head",
  OUTBOX_PULL: "ws.search.outbox.pull",
  OUTBOX_ACK: "ws.search.outbox.ack",
  ROWS: "ws.search.rows",
  READ: "ws.search.read",
  READ_PIECE: "ws.search.read.piece",
  RULES: "ws.search.rules",
  AUTHORIZE: "ws.search.authorize",
});

const OUTBOX_TABLE = "ws_search_outbox";
const META_TABLE = "ws_search_outbox_meta";
const TRIGGER_PREFIX = "ws_search_outbox_";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * `CONTEXT_SEARCH_OUTBOX`: "on" enables the trigger outbox, anything else is "off".
 * Routing (`CONTEXT_SEARCH_SPLIT_SERVE` set) needs the outbox, so configuring routing turns it on too.
 */
export function searchOutboxMode(env) {
  return env?.CONTEXT_SEARCH_OUTBOX === "on" || searchServeConfigured(env) ? "on" : "off";
}

/**
 * Drop the search outbox triggers first (so saves stop paying immediately), then its tables.
 * Returns true when anything existed and was dropped.
 */
export function dropSearchOutbox(sql) {
  const held = all(
    sql.exec(
      "SELECT name, type FROM sqlite_master WHERE (type = 'trigger' AND substr(name, 1, ?) = ?) OR (type = 'table' AND name IN (?, ?))",
      TRIGGER_PREFIX.length,
      TRIGGER_PREFIX,
      OUTBOX_TABLE,
      META_TABLE,
    ),
  );
  if (held.length === 0) return false;
  for (const { name, type } of held) if (type === "trigger") sql.exec(`DROP TRIGGER IF EXISTS "${name}"`);
  sql.exec(`DROP TABLE IF EXISTS ${OUTBOX_TABLE}`);
  sql.exec(`DROP TABLE IF EXISTS ${META_TABLE}`);
  return true;
}

/**
 * The ordered search outbox over `sql`. Its tables and triggers are created on `ensure()`.
 *
 * @param {{exec: (query: string, ...binds: unknown[]) => {toArray(): object[]}}} sql
 */
export function searchOutbox(sql) {
  const schema = [
    `CREATE TABLE IF NOT EXISTS ${OUTBOX_TABLE} (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      row_id TEXT,
      kind TEXT NOT NULL,
      key TEXT,
      tex INTEGER NOT NULL DEFAULT 0
    )`,
    `CREATE TABLE IF NOT EXISTS ${META_TABLE} (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      trimmed_to INTEGER NOT NULL DEFAULT 0,
      generation TEXT NOT NULL
    )`,
    // Workspaces that are never searched still produce change rows. Bound that backlog,
    // and use the same gap marker as ack so a returning reader rebuilds from current notes.
    `CREATE TRIGGER IF NOT EXISTS ${TRIGGER_PREFIX}retention AFTER INSERT ON ${OUTBOX_TABLE}
      WHEN NEW.seq > 65536 AND NEW.seq % 256 = 0
      BEGIN
        DELETE FROM ${OUTBOX_TABLE} WHERE seq <= NEW.seq - 65536;
        UPDATE ${META_TABLE} SET trimmed_to = NEW.seq - 65536 WHERE id = 1 AND trimmed_to < NEW.seq - 65536;
      END`,
    "CREATE INDEX IF NOT EXISTS ws_search_rows_key ON ws_rows (storage_key)",
    `CREATE TRIGGER IF NOT EXISTS ${TRIGGER_PREFIX}row_in AFTER INSERT ON ws_rows BEGIN
      INSERT INTO ${OUTBOX_TABLE} (row_id, kind, key, tex)
      VALUES (NEW.id, CASE WHEN NEW.gone != 0 THEN 'erased' ELSE 'changed' END, NULL, 0);
    END`,
    `CREATE TRIGGER IF NOT EXISTS ${TRIGGER_PREFIX}row_up AFTER UPDATE ON ws_rows BEGIN
      INSERT INTO ${OUTBOX_TABLE} (row_id, kind, key, tex)
      SELECT OLD.id, 'erased', NULL, 0 WHERE OLD.id != NEW.id;
      INSERT INTO ${OUTBOX_TABLE} (row_id, kind, key, tex)
      VALUES (
        NEW.id,
        CASE
          WHEN NEW.gone != 0 AND OLD.gone = 0 THEN 'trashed'
          WHEN NEW.path != OLD.path THEN 'moved'
          ELSE 'changed'
        END,
        NULL,
        0
      );
    END`,
    `CREATE TRIGGER IF NOT EXISTS ${TRIGGER_PREFIX}row_out AFTER DELETE ON ws_rows BEGIN
      INSERT INTO ${OUTBOX_TABLE} (row_id, kind, key, tex)
      VALUES (OLD.id, 'erased', NULL, 0);
    END`,
  ];

  const textTriggers = (table, tex) => [
    `CREATE TRIGGER IF NOT EXISTS ${TRIGGER_PREFIX}${table}_in AFTER INSERT ON ${table} BEGIN
      INSERT INTO ${OUTBOX_TABLE} (row_id, kind, key, tex)
      SELECT NULL, 'changed', NEW.key, ${tex}
      WHERE NEW.key >= 'notes/' AND NEW.key < 'notes0';
    END`,
    `CREATE TRIGGER IF NOT EXISTS ${TRIGGER_PREFIX}${table}_up AFTER UPDATE ON ${table} BEGIN
      INSERT INTO ${OUTBOX_TABLE} (row_id, kind, key, tex)
      SELECT NULL, 'changed', OLD.key, ${tex}
      WHERE OLD.key != NEW.key AND OLD.key >= 'notes/' AND OLD.key < 'notes0';
      INSERT INTO ${OUTBOX_TABLE} (row_id, kind, key, tex)
      SELECT NULL, 'changed', NEW.key, ${tex}
      WHERE NEW.key >= 'notes/' AND NEW.key < 'notes0';
    END`,
    `CREATE TRIGGER IF NOT EXISTS ${TRIGGER_PREFIX}${table}_out AFTER DELETE ON ${table} BEGIN
      INSERT INTO ${OUTBOX_TABLE} (row_id, kind, key, tex)
      SELECT NULL, 'erased', OLD.key, ${tex}
      WHERE OLD.key >= 'notes/' AND OLD.key < 'notes0';
    END`,
  ];

  let ready = false;
  let texReady = false;
  let awayReady = false;

  const ensure = () => {
    if (!ready) {
      for (const statement of [...schema, ...textTriggers("objects", 0)]) sql.exec(statement);
      const existing = all(sql.exec(`SELECT generation FROM ${META_TABLE} WHERE id = 1`))[0];
      if (!existing) {
        sql.exec(`INSERT INTO ${META_TABLE} (id, trimmed_to, generation) VALUES (1, 0, ?)`, crypto.randomUUID());
      }
      ready = true;
    }
    if (!texReady && hasTable(sql, TEX_TABLES.objects)) {
      for (const statement of textTriggers(TEX_TABLES.objects, 1)) sql.exec(statement);
      texReady = true;
    }
    // Tex notes that live in Tex's own object are followed in the list kept of them.
    if (texReady && !awayReady && isAway(sql)) {
      for (const statement of textTriggers(AWAY_TABLE, 1)) sql.exec(statement);
      awayReady = true;
    }
  };

  const metaRow = () => {
    const row = all(sql.exec(`SELECT trimmed_to, generation FROM ${META_TABLE} WHERE id = 1`))[0];
    return { trimmedTo: Number(row?.trimmed_to ?? 0), generation: String(row?.generation ?? "") };
  };

  const head = () => {
    ensure();
    const seqRow = Number(all(sql.exec("SELECT seq FROM sqlite_sequence WHERE name = ?", OUTBOX_TABLE))[0]?.seq ?? 0);
    const maxRow = Number(all(sql.exec(`SELECT COALESCE(MAX(seq), 0) AS m FROM ${OUTBOX_TABLE}`))[0]?.m ?? 0);
    const meta = metaRow();
    return { head: Math.max(seqRow, maxRow, meta.trimmedTo), trimmedTo: meta.trimmedTo, generation: meta.generation };
  };

  const resolveKeyRows = (key, tex, cache) => {
    if (Number(tex) === 1) {
      cache.texRows ??= all(sql.exec("SELECT id, storage_key FROM ws_rows WHERE storage_key >= ? AND storage_key < ?", `${PERSON_TEX}:`, `${PERSON_TEX};`));
      const ids = [];
      for (const held of cache.texRows) if (PERSON_TEX_KEY.exec(held.storage_key)?.[1] === key) ids.push(held.id);
      return ids;
    }
    const ids = new Set();
    for (const row of all(sql.exec("SELECT id FROM ws_rows WHERE storage_key = ?", key))) ids.add(row.id);
    const noteId = NOTE_KEY_ID.exec(key)?.[1] ?? null;
    if (noteId !== null) for (const row of all(sql.exec("SELECT id FROM ws_rows WHERE note_id = ?", noteId))) ids.add(row.id);
    return [...ids];
  };

  return {
    ensure,

    get texReady() {
      return texReady;
    },

    head,

    /**
     * Pull ordered entries strictly after `after`.
     * If `after < trimmedTo` or `after > head`, a gap or reset occurred: returns `resync: true`
     * so the consumer performs a full resync instead of guessing.
     */
    pull({ after = 0, limit = MAX_OUTBOX_PULL, generation } = {}) {
      ensure();
      const cursor = after === undefined || after === null ? 0 : after;
      if (!Number.isSafeInteger(cursor) || cursor < 0) throw new WorkspaceRowRefused("outbox cursor must be a non-negative integer");
      const rawLimit = limit === undefined || limit === null ? MAX_OUTBOX_PULL : limit;
      if (!Number.isSafeInteger(rawLimit) || rawLimit < 1) throw new WorkspaceRowRefused("outbox limit must be a positive integer");
      if (generation !== undefined && generation !== null && typeof generation !== "string") {
        throw new WorkspaceRowRefused("outbox generation must be a string");
      }
      const capped = Math.min(rawLimit, MAX_OUTBOX_PULL);
      const state = head();
      if (
        (generation !== undefined && generation !== null && generation !== state.generation) ||
        cursor < state.trimmedTo ||
        cursor > state.head
      ) {
        return { resync: true, generation: state.generation, head: state.head, trimmedTo: state.trimmedTo, nextAfter: state.head, more: false, entries: [] };
      }
      const rows = all(sql.exec(`SELECT seq, row_id, kind, key, tex FROM ${OUTBOX_TABLE} WHERE seq > ? ORDER BY seq ASC LIMIT ?`, cursor, capped + 1));
      const more = rows.length > capped;
      const slice = more ? rows.slice(0, capped) : rows;
      const entries = [];
      const cache = { texRows: null };
      let nextAfter = cursor;
      for (const row of slice) {
        const seq = Number(row.seq);
        nextAfter = seq;
        if (row.row_id !== null && row.row_id !== undefined) {
          entries.push({ seq, rowId: String(row.row_id), kind: String(row.kind) });
        } else if (typeof row.key === "string") {
          for (const rowId of resolveKeyRows(row.key, row.tex, cache)) {
            entries.push({ seq, rowId: String(rowId), kind: String(row.kind) });
          }
        }
      }
      return { resync: false, generation: state.generation, head: state.head, trimmedTo: state.trimmedTo, nextAfter, more, entries };
    },

    /**
     * Acknowledge and trim outbox entries up to `upToSeq`.
     * Refuses a sequence beyond the current head so unwritten changes can never be skipped.
     */
    ack(upToSeq, generation) {
      ensure();
      if (!Number.isSafeInteger(upToSeq) || upToSeq < 0) throw new WorkspaceRowRefused("outbox ack must be a non-negative integer");
      if (generation !== undefined && generation !== null && typeof generation !== "string") {
        throw new WorkspaceRowRefused("outbox generation must be a string");
      }
      const state = head();
      if (generation !== undefined && generation !== null && generation !== state.generation) {
        throw new WorkspaceRowRefused("outbox generation mismatch");
      }
      if (upToSeq > state.head) throw new WorkspaceRowRefused("outbox ack exceeds current head");
      sql.exec(`DELETE FROM ${OUTBOX_TABLE} WHERE seq <= ?`, upToSeq);
      sql.exec(`UPDATE ${META_TABLE} SET trimmed_to = CASE WHEN trimmed_to < ? THEN ? ELSE trimmed_to END WHERE id = 1`, upToSeq, upToSeq);
      return { trimmedTo: Math.max(state.trimmedTo, upToSeq), head: state.head, generation: state.generation };
    },

    /** Record an explicit workspace wipe entry on the outbox. */
    recordWipe() {
      ensure();
      sql.exec(`INSERT INTO ${OUTBOX_TABLE} (row_id, kind, key, tex) VALUES ('*', 'wiped', NULL, 0)`);
    },
  };
}
