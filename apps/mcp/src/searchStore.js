/**
 * `SearchStore` (`search:<workspaceId>`): one SQLite Durable Object per workspace for the search split
 * (SUPA-461 PR 2, design.md sections 2.2-2.5, rollout step 3 "SearchStore shadow").
 *
 * It keeps a full copy of the workspace's note text and the word, grep (trigram) and meaning index storage beside it,
 * pulled in order from `WorkspaceStore`'s trigger outbox (`searchOutbox.js`) and read back by `(rowId, text etag)`
 * (`searchAuthorize.js`). It never decides who may see a result: every candidate it finds is judged by
 * `WorkspaceStore`'s `ws.search.authorize` before a page, a cursor or a count is built (B1/R1).
 *
 * Shadow only: every op answers `served: false, shadow: false` unless `search.split-shadow` is on (off by default)
 * and `WorkspaceStore` keeps the outbox (`CONTEXT_SEARCH_OUTBOX = "on"`, off by default). Nothing routes a search
 * here in this PR (`search.split-serve` stays off; routing is PR 3).
 *
 * The text copy follows `WorkspaceStore`'s rules: an encrypted body is never stored, indexed or matched, and a
 * trashed, erased, deleted or wiped note's text and index rows are removed.
 */

import { isEncryptedNote } from "./encryption.js";
import { objectByName } from "./objectPlace.js";
import { workspaceObjectName } from "./workspaceStore/api.js";
import { SEARCH_BUSY_MESSAGE } from "./workspaceStore/searchOutbox.js";
import { MAX_AUTHORIZE_CANDIDATES, MAX_READ_BACK_ITEMS, MAX_RESYNC_ROWS } from "./workspaceStore/searchAuthorize.js";
import { projectNote } from "./search/d1/project.js";
import { meaningPassages, passageHash } from "./search/meaning/project.js";
import { bindingEmbedder } from "./search/meaning/embed.js";

import flagsModule from "../../../packages/shared/src/flags.cjs";

const { FLAGS } = flagsModule;

export { SEARCH_BUSY_MESSAGE };

/** Most outbox pages one sync reads before it stops and leaves the rest for the next call. */
export const SYNC_PAGES_PER_CALL = 20;
/** Most authorize rounds one shadow search spends before it stops (bounded rounds, R1). */
export const AUTHORIZE_ROUNDS = 4;
/** Candidates one authorize round judges. */
export const AUTHORIZE_ROUND_SIZE = 100;
/** Most candidates one shadow query collects before authorizing. */
export const MAX_SHADOW_CANDIDATES = AUTHORIZE_ROUNDS * AUTHORIZE_ROUND_SIZE;
/** Default page size of a shadow answer. */
export const DEFAULT_PAGE = 20;
/** Grep lines kept per candidate note. */
const GREP_LINES_PER_NOTE = 20;
/** Meaning passages embedded in one model call. */
const EMBED_GROUP = 32;

export const SHADOW_MODES = Object.freeze(["grep", "word", "meaning"]);

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The one `SearchStore` name per workspace. */
export function searchObjectName(workspaceId) {
  if (typeof workspaceId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(workspaceId)) throw new TypeError("a search object belongs to one workspace");
  return `search:${workspaceId}`;
}

/** The workspace's `SearchStore` stub, `null` without the binding. */
export function searchStoreStub(env, workspaceId) {
  const namespace = env?.SEARCH_STORE;
  if (!namespace || typeof namespace.idFromName !== "function") return null;
  return objectByName(namespace, searchObjectName(workspaceId));
}

/**
 * Shadow runs only when `search.split-shadow` is on and `WorkspaceStore` keeps the trigger outbox.
 * The flag is read from its unified definition (`defaultOn`, off) unless the deployment sets
 * `CONTEXT_SEARCH_SPLIT_SHADOW` to "on" or "off" for a staged trial. `search.split-serve` is never read here.
 */
export function searchShadowOn(env) {
  const override = env?.CONTEXT_SEARCH_SPLIT_SHADOW;
  const flag = override === "on" ? true : override === "off" ? false : FLAGS["search.split-shadow"]?.defaultOn === true;
  return flag && env?.CONTEXT_SEARCH_OUTBOX === "on";
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ss_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ss_notes (
    row_id TEXT PRIMARY KEY,
    path TEXT NOT NULL,
    etag TEXT NOT NULL,
    encrypted INTEGER NOT NULL DEFAULT 0,
    text TEXT
  )`,
  "CREATE INDEX IF NOT EXISTS ss_notes_path ON ss_notes (path)",
  `CREATE TABLE IF NOT EXISTS ss_resync (row_id TEXT PRIMARY KEY)`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS ss_word USING fts5(path UNINDEXED, ord UNINDEXED, title, headings, tags, body, tokenize='unicode61 remove_diacritics 2')`,
  `CREATE TABLE IF NOT EXISTS ss_word_chunks (row_id TEXT NOT NULL, doc INTEGER NOT NULL)`,
  "CREATE INDEX IF NOT EXISTS ss_word_chunks_row ON ss_word_chunks (row_id)",
  "CREATE INDEX IF NOT EXISTS ss_notes_encrypted ON ss_notes (row_id) WHERE encrypted = 1",
  `CREATE VIRTUAL TABLE IF NOT EXISTS ss_grep USING fts5(text, tokenize='trigram case_sensitive 1')`,
  `CREATE TABLE IF NOT EXISTS ss_meaning_passages (
    row_id TEXT NOT NULL,
    ord INTEGER NOT NULL,
    hash TEXT NOT NULL,
    text TEXT NOT NULL,
    vector BLOB,
    PRIMARY KEY (row_id, ord)
  )`,
  "CREATE INDEX IF NOT EXISTS ss_meaning_pending ON ss_meaning_passages (row_id, ord) WHERE vector IS NULL",
  `CREATE TABLE IF NOT EXISTS ss_parity (
    mode TEXT PRIMARY KEY,
    compared INTEGER NOT NULL DEFAULT 0,
    matched INTEGER NOT NULL DEFAULT 0,
    mismatched INTEGER NOT NULL DEFAULT 0,
    busy INTEGER NOT NULL DEFAULT 0,
    baseline_busy INTEGER NOT NULL DEFAULT 0
  )`,
];

const trigramsOf = (query) => {
  const chars = [...query];
  const grams = new Set();
  for (let i = 0; i + 3 <= chars.length; i += 1) grams.add(chars.slice(i, i + 3).join(""));
  return [...grams];
};

const ftsPhrase = (text) => `"${text.replace(/"/g, '""')}"`;

const wordTerms = (query) =>
  String(query ?? "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((term) => term.length > 0)
    .slice(0, 16);

function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length && i < b.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

const blobOf = (vector) => new Uint8Array(Float32Array.from(vector).buffer);
const vectorOf = (blob) => {
  const bytes = blob instanceof Uint8Array ? blob : new Uint8Array(blob);
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};

/** A busy answer: never an empty result, never "no matches", never a cursor (design.md 2.5). */
export function busyAnswer(mode, reason) {
  return { served: false, busy: true, mode, reason, error: SEARCH_BUSY_MESSAGE, results: [], cursor: null };
}

export class SearchStore {
  constructor(state, env) {
    this.state = state;
    this.env = env ?? {};
    this.sql = state.storage.sql;
    this.ready = false;
  }

  ensure() {
    if (this.ready) return;
    for (const statement of SCHEMA) this.sql.exec(statement);
    this.ready = true;
  }

  meta(name) {
    const row = all(this.sql.exec("SELECT value FROM ss_meta WHERE name = ?", name))[0];
    return row ? String(row.value) : null;
  }

  setMeta(name, value) {
    this.sql.exec("INSERT INTO ss_meta (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", name, String(value));
  }

  cursor() {
    return { seq: Number(this.meta("seq") ?? 0), generation: this.meta("generation") };
  }

  /** Calls one `WorkspaceStore` search-split op for this workspace. */
  async workspace(workspaceId, op, fields = {}) {
    if (this.workspaceCall) return this.workspaceCall(op, fields);
    const namespace = this.env.WORKSPACE_STORE;
    if (!namespace || typeof namespace.idFromName !== "function") throw new Error("workspace store unavailable");
    const stub = objectByName(namespace, workspaceObjectName(workspaceId));
    const response = await stub.fetch(
      new Request("https://workspace-store.internal/", {
        method: "POST",
        headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) },
        body: JSON.stringify({ workspaceId, ...fields }),
      }),
    );
    if (!response.ok) throw new Error(`workspace store answered ${response.status}`);
    return response.json();
  }

  async fetch(request) {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    let fields;
    try {
      fields = await request.json();
    } catch {
      return Response.json({ error: "bad_request" }, { status: 400 });
    }
    const op = typeof fields?.op === "string" ? fields.op : "";
    const workspaceId = fields?.workspaceId;
    try {
      searchObjectName(workspaceId);
    } catch {
      return Response.json({ error: "bad_request" }, { status: 400 });
    }
    // The wipe PR 3's deleteWorkspaceCascade calls must work even with shadow off, so deleted text never stays behind.
    if (op === "ss.wipe") return Response.json(this.wipe());
    if (!searchShadowOn(this.env)) return Response.json({ served: false, shadow: false });
    this.ensure();
    try {
      switch (op) {
        case "ss.sync":
          return Response.json(await this.sync(workspaceId, fields));
        case "ss.status":
          return Response.json(this.status());
        case "ss.drift":
          return Response.json(await this.drift(workspaceId));
        case "ss.shadow":
          return Response.json(await this.shadow(workspaceId, fields));
        case "ss.parity":
          return Response.json(fields.baseline ? await this.parity(workspaceId, fields) : { served: true, counts: this.parityCounts() });
        default:
          return Response.json({ error: "unknown_op" }, { status: 400 });
      }
    } catch (error) {
      return Response.json({ served: false, error: "search_store_failed", detail: String(error?.message ?? error).slice(0, 200) }, { status: 500 });
    }
  }

  // ---------------------------------------------------------------- storage

  dropIndexed(rowId) {
    for (const { doc } of all(this.sql.exec("SELECT doc FROM ss_word_chunks WHERE row_id = ?", rowId))) {
      this.sql.exec("DELETE FROM ss_word WHERE rowid = ?", doc);
    }
    this.sql.exec("DELETE FROM ss_word_chunks WHERE row_id = ?", rowId);
    const note = all(this.sql.exec("SELECT rowid AS rid FROM ss_notes WHERE row_id = ?", rowId))[0];
    if (note) this.sql.exec("DELETE FROM ss_grep WHERE rowid = ?", note.rid);
    this.sql.exec("DELETE FROM ss_meaning_passages WHERE row_id = ?", rowId);
  }

  removeNote(rowId) {
    this.dropIndexed(rowId);
    this.sql.exec("DELETE FROM ss_notes WHERE row_id = ?", rowId);
    this.sql.exec("DELETE FROM ss_resync WHERE row_id = ?", rowId);
  }

  /** Stores one read-back item: text copy plus word, grep and meaning index rows. Encrypted bodies keep no text. */
  async storeItem(item) {
    const rowId = String(item.rowId);
    if (item.live !== true) {
      this.removeNote(rowId);
      return "removed";
    }
    const held = all(this.sql.exec("SELECT path, etag, encrypted FROM ss_notes WHERE row_id = ?", rowId))[0];
    if (item.unchanged === true) {
      if (held && held.path !== item.path) {
        // Moved with the same text: the path is part of the word index (file name words), so re-index from the copy.
        const text = all(this.sql.exec("SELECT text FROM ss_notes WHERE row_id = ?", rowId))[0]?.text ?? null;
        if (Number(held.encrypted) === 0 && typeof text === "string") {
          await this.indexNote(rowId, String(item.path), text);
        }
        this.sql.exec("UPDATE ss_notes SET path = ? WHERE row_id = ?", String(item.path), rowId);
        return "moved";
      }
      return "unchanged";
    }
    if (item.encrypted === true || (typeof item.text === "string" && isEncryptedNote(item.text))) {
      this.dropIndexed(rowId);
      this.sql.exec(
        "INSERT INTO ss_notes (row_id, path, etag, encrypted, text) VALUES (?, ?, ?, 1, NULL) ON CONFLICT(row_id) DO UPDATE SET path = excluded.path, etag = excluded.etag, encrypted = 1, text = NULL",
        rowId,
        String(item.path),
        String(item.etag),
      );
      return "encrypted";
    }
    if (typeof item.text !== "string") {
      // Oversized or deferred: not copied now; the next sync reads it again because its etag is not held.
      return "skipped";
    }
    await this.indexNote(rowId, String(item.path), item.text, String(item.etag));
    return "stored";
  }

  async indexNote(rowId, path, text, etag = null) {
    this.dropIndexed(rowId);
    if (etag === null) {
      this.sql.exec("UPDATE ss_notes SET path = ? WHERE row_id = ?", path, rowId);
    } else {
      this.sql.exec(
        "INSERT INTO ss_notes (row_id, path, etag, encrypted, text) VALUES (?, ?, ?, 0, ?) ON CONFLICT(row_id) DO UPDATE SET path = excluded.path, etag = excluded.etag, encrypted = 0, text = excluded.text",
        rowId,
        path,
        etag,
        text,
      );
    }
    const projected = projectNote(path, { version: etag ?? "", visibility: "team", content: text });
    for (const chunk of projected.chunks) {
      this.sql.exec(
        "INSERT INTO ss_word (path, ord, title, headings, tags, body) VALUES (?, ?, ?, ?, ?, ?)",
        path,
        chunk.ord,
        chunk.title ?? "",
        chunk.headings ?? "",
        chunk.tags ?? "",
        chunk.body ?? "",
      );
      const doc = Number(all(this.sql.exec("SELECT last_insert_rowid() AS id"))[0].id);
      this.sql.exec("INSERT INTO ss_word_chunks (row_id, doc) VALUES (?, ?)", rowId, doc);
    }
    const rid = Number(all(this.sql.exec("SELECT rowid AS rid FROM ss_notes WHERE row_id = ?", rowId))[0].rid);
    this.sql.exec("INSERT INTO ss_grep (rowid, text) VALUES (?, ?)", rid, text);
    const before = new Map(all(this.sql.exec("SELECT ord, hash, vector FROM ss_meaning_passages WHERE row_id = ?", rowId)).map((row) => [Number(row.ord), row]));
    this.sql.exec("DELETE FROM ss_meaning_passages WHERE row_id = ?", rowId);
    for (const [ord, passage] of meaningPassages(path, text).entries()) {
      const hash = await passageHash(passage);
      const kept = before.get(ord);
      const vector = kept && kept.hash === hash ? kept.vector : null;
      this.sql.exec("INSERT INTO ss_meaning_passages (row_id, ord, hash, text, vector) VALUES (?, ?, ?, ?, ?)", rowId, ord, hash, passage, vector);
    }
  }

  /** Embeds passages that have no fingerprint yet, with the same model binding `WorkspaceStore` uses. */
  async embedPending(limit = 256) {
    const embed = bindingEmbedder(this.env.AI);
    if (!embed) return { embedded: 0, pending: this.pendingEmbeddings() };
    const rows = all(this.sql.exec("SELECT row_id, ord, text FROM ss_meaning_passages WHERE vector IS NULL LIMIT ?", limit));
    let embedded = 0;
    for (let at = 0; at < rows.length; at += EMBED_GROUP) {
      const group = rows.slice(at, at + EMBED_GROUP);
      let vectors;
      try {
        vectors = await embed(group.map((row) => String(row.text)));
      } catch {
        break;
      }
      group.forEach((row, index) => {
        if (!Array.isArray(vectors?.[index]) && !(vectors?.[index] instanceof Float32Array)) return;
        this.sql.exec("UPDATE ss_meaning_passages SET vector = ? WHERE row_id = ? AND ord = ?", blobOf(vectors[index]), row.row_id, row.ord);
        embedded += 1;
      });
    }
    return { embedded, pending: this.pendingEmbeddings() };
  }

  pendingEmbeddings() {
    return Number(all(this.sql.exec("SELECT COUNT(*) AS n FROM ss_meaning_passages WHERE vector IS NULL"))[0]?.n ?? 0);
  }

  /** Empties every table: the text copy, all three indexes, the cursor and the parity counts. */
  wipe() {
    this.ensure();
    for (const table of ["ss_word", "ss_word_chunks", "ss_grep", "ss_meaning_passages", "ss_notes", "ss_resync", "ss_meta", "ss_parity"]) {
      this.sql.exec(`DELETE FROM ${table}`);
    }
    return { wiped: true, empty: this.isEmpty() };
  }

  isEmpty() {
    for (const table of ["ss_notes", "ss_word_chunks", "ss_grep", "ss_meaning_passages"]) {
      if (Number(all(this.sql.exec(`SELECT COUNT(*) AS n FROM ${table}`))[0]?.n ?? 0) !== 0) return false;
    }
    return true;
  }

  status() {
    this.ensure();
    const count = (table) => Number(all(this.sql.exec(`SELECT COUNT(*) AS n FROM ${table}`))[0]?.n ?? 0);
    const cursor = this.cursor();
    return {
      served: true,
      seq: cursor.seq,
      generation: cursor.generation,
      notes: count("ss_notes"),
      encrypted: Number(all(this.sql.exec("SELECT COUNT(*) AS n FROM ss_notes WHERE encrypted = 1"))[0]?.n ?? 0),
      wordChunks: count("ss_word_chunks"),
      grepNotes: count("ss_grep"),
      meaningPassages: count("ss_meaning_passages"),
      meaningPending: this.pendingEmbeddings(),
    };
  }

  // ---------------------------------------------------------------- sync

  heldEtag(rowId) {
    const row = all(this.sql.exec("SELECT etag FROM ss_notes WHERE row_id = ?", rowId))[0];
    return row ? String(row.etag) : null;
  }

  /** Reads bodies back for `rowIds` in bounded batches, sending the held text etag so unchanged text is not read. */
  async readBack(workspaceId, rowIds) {
    const ids = [...new Set(rowIds)];
    const counts = { stored: 0, unchanged: 0, moved: 0, encrypted: 0, removed: 0, skipped: 0 };
    for (let at = 0; at < ids.length; at += MAX_READ_BACK_ITEMS) {
      const batch = ids.slice(at, at + MAX_READ_BACK_ITEMS);
      const items = batch.map((rowId) => {
        const etag = this.heldEtag(rowId);
        return etag === null ? { rowId } : { rowId, etag };
      });
      const answer = await this.workspace(workspaceId, "ws.search.read", { items });
      if (answer?.served !== true || !Array.isArray(answer.items)) throw new Error("read-back not served");
      const deferred = [];
      for (const item of answer.items) {
        if (item.deferred === true) {
          deferred.push(item.rowId);
          continue;
        }
        counts[await this.storeItem(item)] += 1;
      }
      // A batch cut by the byte cap: read the deferred rows one at a time.
      for (const rowId of deferred) {
        const one = await this.workspace(workspaceId, "ws.search.read", { items: [{ rowId }] });
        if (one?.served !== true || !Array.isArray(one.items)) throw new Error("read-back not served");
        counts[await this.storeItem(one.items[0])] += 1;
      }
    }
    return counts;
  }

  /**
   * Full resync from the current rows (`ws.search.rows`), for a first sync, a seq gap, a trimmed cursor or a
   * generation change. The head and generation are taken BEFORE listing, so a change that lands during the listing
   * is pulled afterwards rather than skipped. Rows not seen in the listing are gone and are removed.
   */
  async resync(workspaceId) {
    const head = await this.workspace(workspaceId, "ws.search.outbox.head", {});
    if (head?.served !== true) throw new Error("outbox not served");
    this.sql.exec("DELETE FROM ss_resync");
    let after = null;
    for (;;) {
      const page = await this.workspace(workspaceId, "ws.search.rows", { after, limit: MAX_RESYNC_ROWS });
      if (page?.served !== true || !Array.isArray(page.rows)) throw new Error("resync listing not served");
      for (const row of page.rows) this.sql.exec("INSERT OR REPLACE INTO ss_resync (row_id) VALUES (?)", String(row.rowId));
      if (!page.more || page.nextAfter === null || page.nextAfter === undefined) break;
      after = page.nextAfter;
    }
    const listed = all(this.sql.exec("SELECT row_id FROM ss_resync")).map((row) => String(row.row_id)); // full-scan-ok: the resync listing of one workspace, read once per full resync
    const counts = await this.readBack(workspaceId, listed);
    let removed = 0;
    for (const { row_id: rowId } of all(this.sql.exec("SELECT row_id FROM ss_notes WHERE row_id NOT IN (SELECT row_id FROM ss_resync)"))) { // full-scan-ok: compares the copy with the resync listing once per full resync
      this.removeNote(String(rowId));
      removed += 1;
    }
    this.sql.exec("DELETE FROM ss_resync");
    this.setMeta("seq", Number(head.head));
    this.setMeta("generation", String(head.generation));
    return { resynced: true, listed: listed.length, removed, ...counts };
  }

  /**
   * Pulls the outbox after the stored cursor and applies it. Every pull and every ack carries the generation.
   * `target` (optional) is the head the caller needs; sync stops once the cursor reaches it or the budget is spent.
   */
  async sync(workspaceId, { target = null, pages = SYNC_PAGES_PER_CALL } = {}) {
    this.ensure();
    const result = { served: true, resynced: false, applied: 0, pages: 0 };
    let cursor = this.cursor();
    if (cursor.generation === null) {
      Object.assign(result, await this.resync(workspaceId));
      cursor = this.cursor();
    }
    for (let page = 0; page < pages; page += 1) {
      if (target !== null && cursor.seq >= target) break;
      const pulled = await this.workspace(workspaceId, "ws.search.outbox.pull", { after: cursor.seq, generation: cursor.generation });
      result.pages += 1;
      if (pulled?.served !== true) throw new Error("outbox pull not served");
      if (pulled.resync === true || pulled.generation !== cursor.generation) {
        Object.assign(result, await this.resync(workspaceId));
        cursor = this.cursor();
        continue;
      }
      const entries = Array.isArray(pulled.entries) ? pulled.entries : [];
      if (entries.some((entry) => entry.kind === "wiped")) {
        this.wipe();
        this.ensure();
      }
      const rowIds = entries.filter((entry) => typeof entry.rowId === "string" && entry.rowId !== "*").map((entry) => entry.rowId);
      if (rowIds.length > 0) await this.readBack(workspaceId, rowIds);
      result.applied += entries.length;
      const nextAfter = Number(pulled.nextAfter);
      if (nextAfter > cursor.seq) {
        let acked;
        try {
          acked = await this.workspace(workspaceId, "ws.search.outbox.ack", { upToSeq: nextAfter, generation: cursor.generation });
        } catch {
          acked = null;
        }
        if (!acked || acked.served !== true || (acked.generation !== undefined && acked.generation !== cursor.generation)) {
          // The outbox was rebuilt (generation changed) or the ack was refused: resync in full, never guess.
          Object.assign(result, await this.resync(workspaceId));
          cursor = this.cursor();
          continue;
        }
        this.setMeta("seq", nextAfter);
      }
      cursor = { seq: Math.max(cursor.seq, nextAfter), generation: cursor.generation };
      if (pulled.more !== true) break;
    }
    await this.embedPending();
    const head = await this.workspace(workspaceId, "ws.search.outbox.head", {});
    const now = this.cursor();
    return { ...result, seq: now.seq, generation: now.generation, head: Number(head?.head ?? now.seq), caughtUp: head?.served === true && now.seq >= Number(head.head) && now.generation === head.generation };
  }

  /** Drift check: compares the copy with `WorkspaceStore`'s live rows; counts only. */
  async drift(workspaceId) {
    this.ensure();
    const live = new Map();
    let after = null;
    for (;;) {
      const page = await this.workspace(workspaceId, "ws.search.rows", { after, limit: MAX_RESYNC_ROWS });
      if (page?.served !== true || !Array.isArray(page.rows)) return { served: false };
      for (const row of page.rows) live.set(String(row.rowId), row);
      if (!page.more || page.nextAfter === null || page.nextAfter === undefined) break;
      after = page.nextAfter;
    }
    const held = all(this.sql.exec("SELECT row_id, path, etag, encrypted FROM ss_notes")); // full-scan-ok: drift check reads the copy of one workspace once per check
    let stale = 0;
    let behind = 0;
    const seen = new Set();
    for (const row of held) {
      const current = live.get(String(row.row_id));
      if (!current) {
        stale += 1;
        continue;
      }
      seen.add(String(row.row_id));
      if (current.etag !== row.etag || current.path !== row.path) behind += 1;
    }
    let missing = 0;
    for (const rowId of live.keys()) if (!seen.has(rowId)) missing += 1;
    const orphanIndexRows =
      Number(all(this.sql.exec("SELECT COUNT(*) AS n FROM ss_word_chunks WHERE row_id NOT IN (SELECT row_id FROM ss_notes WHERE encrypted = 0)"))[0]?.n ?? 0) + // full-scan-ok: drift check over one workspace, run only when asked
      Number(all(this.sql.exec("SELECT COUNT(*) AS n FROM ss_meaning_passages WHERE row_id NOT IN (SELECT row_id FROM ss_notes WHERE encrypted = 0)"))[0]?.n ?? 0) + // full-scan-ok: drift check over one workspace, run only when asked
      Number(all(this.sql.exec("SELECT COUNT(*) AS n FROM ss_grep WHERE rowid NOT IN (SELECT rowid FROM ss_notes WHERE encrypted = 0)"))[0]?.n ?? 0); // full-scan-ok: drift check over one workspace, run only when asked
    const encryptedWithText = Number(all(this.sql.exec("SELECT COUNT(*) AS n FROM ss_notes WHERE encrypted = 1 AND text IS NOT NULL"))[0]?.n ?? 0);
    return { served: true, stale, behind, missing, orphanIndexRows, encryptedWithText, clean: stale === 0 && behind === 0 && missing === 0 && orphanIndexRows === 0 && encryptedWithText === 0 };
  }

  // ---------------------------------------------------------------- query

  candidates(mode, query) {
    const limit = MAX_SHADOW_CANDIDATES;
    if (mode === "grep") {
      const pattern = String(query ?? "");
      if (pattern === "") return [];
      let rows;
      const grams = trigramsOf(pattern);
      if (grams.length === 0) {
        rows = all(this.sql.exec("SELECT row_id, path, etag, text FROM ss_notes WHERE encrypted = 0 AND text IS NOT NULL ORDER BY path LIMIT ?", limit * 4)); // full-scan-ok: short grep patterns (under 3 characters) cannot use trigrams; bounded by LIMIT
      } else {
        const match = grams.map(ftsPhrase).join(" AND ");
        rows = all(
          this.sql.exec(
            "SELECT n.row_id, n.path, n.etag, n.text FROM ss_grep g JOIN ss_notes n ON n.rowid = g.rowid WHERE ss_grep MATCH ? AND n.encrypted = 0 ORDER BY n.path LIMIT ?",
            match,
            limit * 4,
          ),
        );
      }
      const found = [];
      for (const row of rows) {
        const lines = [];
        String(row.text ?? "").split("\n").forEach((line, index) => {
          if (lines.length < GREP_LINES_PER_NOTE && line.includes(pattern)) lines.push({ line: index + 1, text: line });
        });
        if (lines.length > 0) found.push({ rowId: String(row.row_id), path: String(row.path), etag: String(row.etag), lines });
        if (found.length >= limit) break;
      }
      return found;
    }
    if (mode === "word") {
      const terms = wordTerms(query);
      if (terms.length === 0) return [];
      const match = terms.map(ftsPhrase).join(" OR ");
      const rows = all(
        this.sql.exec(
          "SELECT c.row_id AS row_id, n.path AS path, n.etag AS etag, MIN(rank) AS score FROM ss_word JOIN ss_word_chunks c ON c.doc = ss_word.rowid JOIN ss_notes n ON n.row_id = c.row_id WHERE ss_word MATCH ? AND n.encrypted = 0 GROUP BY c.row_id ORDER BY score ASC, n.path ASC LIMIT ?",
          match,
          limit,
        ),
      );
      return rows.map((row) => ({ rowId: String(row.row_id), path: String(row.path), etag: String(row.etag) }));
    }
    return null;
  }

  async meaningCandidates(query) {
    const embed = bindingEmbedder(this.env.AI);
    if (!embed) return { unavailable: true, candidates: [] };
    if (this.pendingEmbeddings() > 0) await this.embedPending();
    if (this.pendingEmbeddings() > 0) return { unavailable: true, candidates: [] };
    let vector;
    try {
      vector = (await embed([String(query ?? "")]))?.[0];
    } catch {
      return { unavailable: true, candidates: [] };
    }
    if (!vector) return { unavailable: true, candidates: [] };
    const best = new Map();
    for (const row of all(this.sql.exec("SELECT p.row_id, p.vector, n.path, n.etag FROM ss_meaning_passages p JOIN ss_notes n ON n.row_id = p.row_id WHERE p.vector IS NOT NULL AND n.encrypted = 0"))) { // full-scan-ok: meaning search scores every passage, as WorkspaceStore meaning search does
      const score = cosine(vector, vectorOf(row.vector));
      const held = best.get(String(row.row_id));
      if (!held || score > held.score) best.set(String(row.row_id), { rowId: String(row.row_id), path: String(row.path), etag: String(row.etag), score });
    }
    const candidates = [...best.values()].sort((a, b) => b.score - a.score || (a.path < b.path ? -1 : 1)).slice(0, MAX_SHADOW_CANDIDATES);
    return { unavailable: false, candidates };
  }

  /**
   * One shadow search (design.md R1/R2): take the outbox head when the request starts, catch up to it, query, then
   * authorize in bounded rounds BEFORE cutting the page. Page, cursor and counts come only from authorized rows.
   */
  async shadow(workspaceId, fields) {
    this.ensure();
    const mode = SHADOW_MODES.includes(fields?.mode) ? fields.mode : null;
    if (mode === null) return { error: "bad_mode" };
    const head = await this.workspace(workspaceId, "ws.search.outbox.head", {});
    if (head?.served !== true) return busyAnswer(mode, "outbox_not_served");
    const synced = await this.sync(workspaceId, { target: Number(head.head) });
    const now = this.cursor();
    if (now.generation !== head.generation || now.seq < Number(head.head)) return busyAnswer(mode, "behind");
    void synced;

    let candidates;
    if (mode === "meaning") {
      const meaning = await this.meaningCandidates(fields.query);
      if (meaning.unavailable) return busyAnswer(mode, "meaning_unavailable");
      candidates = meaning.candidates;
    } else {
      candidates = this.candidates(mode, fields.query);
    }

    const reader = fields.reader && typeof fields.reader === "object" ? fields.reader : {};
    const pageSize = Number.isSafeInteger(fields.limit) && fields.limit > 0 ? Math.min(fields.limit, 100) : DEFAULT_PAGE;
    const authorized = [];
    let rounds = 0;
    let at = 0;
    let exhausted = false;
    while (at < candidates.length && authorized.length < pageSize) {
      if (rounds >= AUTHORIZE_ROUNDS) {
        exhausted = true;
        break;
      }
      const slice = candidates.slice(at, at + Math.min(AUTHORIZE_ROUND_SIZE, MAX_AUTHORIZE_CANDIDATES));
      rounds += 1;
      let answer;
      try {
        answer = await this.workspace(workspaceId, "ws.search.authorize", {
          ...reader,
          candidates: slice.map(({ rowId, path, etag }) => ({ rowId, path, etag })),
        });
      } catch {
        answer = null;
      }
      // Fails closed: an authorize that fails, times out, is behind, or holds no rules never answers wider.
      if (!answer || answer.served !== true || !Array.isArray(answer.authorized)) {
        return busyAnswer(mode, answer?.behind === true ? "behind" : "authorize_failed");
      }
      const ok = new Set(answer.authorized.map((entry) => Number(entry.index)));
      slice.forEach((candidate, index) => {
        if (ok.has(index)) authorized.push(candidate);
      });
      at += slice.length;
    }
    const more = at < candidates.length;
    // The candidate list itself is capped: a full cap with nothing visible found is a spent budget too.
    const capped = candidates.length >= MAX_SHADOW_CANDIDATES && at >= candidates.length;
    if (authorized.length === 0 && (exhausted || more || capped)) return busyAnswer(mode, "authorize_budget");
    const page = authorized.slice(0, pageSize);
    const results = page.map((candidate) => (mode === "grep" ? { rowId: candidate.rowId, path: candidate.path, etag: candidate.etag, lines: candidate.lines } : { rowId: candidate.rowId, path: candidate.path, etag: candidate.etag }));
    // A grep cursor is a note path: only an authorized row's path may be one.
    const cursor = authorized.length > pageSize || more ? (page.at(-1)?.path ?? null) : null;
    return { served: true, busy: false, mode, results, total: authorized.length, cursor, incomplete: more, rounds, head: Number(head.head) };
  }

  /**
   * Shadow parity: runs the shadow search and compares it with today's answer, recording COUNTS ONLY
   * (no note text, no paths). Never changes any user-facing answer.
   * `baseline`: `{ served: boolean, busy?: boolean, paths: string[] }` from today's WorkspaceStore answer.
   */
  async parity(workspaceId, fields) {
    const answer = await this.shadow(workspaceId, fields);
    const mode = SHADOW_MODES.includes(fields?.mode) ? fields.mode : "grep";
    const baseline = fields?.baseline && typeof fields.baseline === "object" ? fields.baseline : {};
    this.sql.exec("INSERT OR IGNORE INTO ss_parity (mode) VALUES (?)", mode);
    let outcome;
    if (answer.busy === true) {
      outcome = "busy";
    } else if (baseline.served !== true || baseline.busy === true) {
      outcome = "baseline_busy";
    } else {
      const ours = answer.results.map((row) => row.path).sort();
      const theirs = (Array.isArray(baseline.paths) ? baseline.paths : []).map(String).sort();
      outcome = ours.length === theirs.length && ours.every((path, index) => path === theirs[index]) ? "matched" : "mismatched";
    }
    this.sql.exec(`UPDATE ss_parity SET compared = compared + 1, ${outcome} = ${outcome} + 1 WHERE mode = ?`, mode);
    return { served: true, outcome, counts: this.parityCounts() };
  }

  parityCounts() {
    return all(this.sql.exec("SELECT mode, compared, matched, mismatched, busy, baseline_busy FROM ss_parity ORDER BY mode")); // full-scan-ok: at most one row per search mode (3)
  }
}
