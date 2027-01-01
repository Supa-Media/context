/**
 * `SearchStore` (`search:<workspaceId>`): one SQLite Durable Object per workspace for the search split
 *
 * It keeps a full copy of the workspace's note text (chunked for notes over `NOTE_INLINE_BYTES`), a
 * copied-rules snapshot for candidate pre-filtering (R1), and the word, grep (trigram) and meaning index
 * storage beside it, pulled in order from `WorkspaceStore`'s trigger outbox (`searchOutbox.js`) and read
 * back by `(rowId, text etag)` (`searchAuthorize.js`). Oversized notes (> 4 MiB) are copied in bounded
 * pieces via `ws.search.read.piece`. It never decides who may see a result: every candidate it finds is
 * judged by `WorkspaceStore`'s `ws.search.authorize` before a page, a cursor or a count is built (B1/R1).
 *
 * Shadow and live search use separate switches (SUPA-461). Erasure stays available with both off.
 *
 * The text copy follows `WorkspaceStore`'s rules: an encrypted body is never stored, indexed or matched, and a
 * trashed, erased, deleted or wiped note's text and index rows are removed.
 */

import { isEncryptedNote } from "./encryption.js";
import { objectByName } from "./objectPlace.js";
import { workspaceObjectName } from "./workspaceStore/api.js";
import { SEARCH_BUSY_MESSAGE } from "./workspaceStore/searchOutbox.js";
import { MAX_READ_BACK_ITEMS, MAX_RESYNC_ROWS } from "./workspaceStore/searchAuthorize.js";
import { meaningPassages, passageHash } from "./search/meaning/project.js";
import {
  collectCandidates,
  collectMeaningCandidates,
  dropWordIndex,
  embedPendingPassages,
  indexWordChunks,
  nameWordPassages,
  pendingEmbeddingCount,
  readNoteText,
  readOversizedNote,
  resyncFromRows,
  retierWordPassages,
  wordTierKeyForPath,
} from "./searchStoreOps.js";
import { scheduleRefresh } from "./searchRefresh.js";
import { searchStoreServing } from "./searchSplitFlags.js";
import { TABLES_OP, serveTables } from "./workspaceTables.js";
import { authorizeFound, prepareSearch, serveGrep, serveMeaning, serveWord } from "./searchStoreServe.js";
import {
  ALL_TABLES,
  AUTHORIZE_ROUNDS,
  AUTHORIZE_ROUND_SIZE,
  DEFAULT_PAGE,
  MAX_SHADOW_CANDIDATES,
  NOTE_INLINE_BYTES,
  busyAnswer,
  ensureSearchSchema,
  grepChunksOf,
  searchObjectName,
  searchStoreStub,
  stampLayout,
  wordTierForReader,
} from "./searchStoreParts.js";

export { searchObjectName, searchStoreStub, SEARCH_BUSY_MESSAGE };
export { AUTHORIZE_ROUNDS, AUTHORIZE_ROUND_SIZE, DEFAULT_PAGE, MAX_SHADOW_CANDIDATES };

/** Most outbox pages one sync reads before it stops and leaves the rest for the next call. */
export const SYNC_PAGES_PER_CALL = 20;
/** Alarm retry backoff on a pass that made no progress: 30 s doubling to 5 min. */
const ALARM_BASE_MS = 30_000; const ALARM_MAX_MS = 5 * 60_000;
export const SHADOW_MODES = Object.freeze(["grep", "word", "meaning"]);
const encoder = new TextEncoder();
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * Shadow runs only where the deployment sets both `CONTEXT_SEARCH_SPLIT_SHADOW` and `CONTEXT_SEARCH_OUTBOX` (the
 * trigger outbox `WorkspaceStore` keeps) to "on". Neither is set anywhere, so it is off.
 */
export function searchShadowOn(env) {
  return env?.CONTEXT_SEARCH_SPLIT_SHADOW === "on" && env?.CONTEXT_SEARCH_OUTBOX === "on";
}

export class SearchStore {
  constructor(state, env) {
    this.state = state;
    this.env = env ?? {};
    this.sql = state.storage.sql;
    this.ready = false;
    this.tail = Promise.resolve();
  }

  /** One call at a time: a search and the sync it runs share the object's tables (word and meaning run together). */
  async exclusive(work) {
    const run = this.tail.then(work, work);
    this.tail = run.then(() => {}, () => {});
    return await run;
  }

  ensure() {
    if (this.ready) return;
    ensureSearchSchema(this.sql);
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

  copiedRules() {
    const raw = this.meta("rules");
    if (raw === null) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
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

  /** Schedule the Durable Object's alarm to keep a resync, re-tier or embedding backfill moving. */
  armBackground(delayMs = 0) {
    try {
      const set = this.state?.storage?.setAlarm;
      if (typeof set !== "function") return null;
      const floor = Number(this.meta("alarm_floor") ?? 0);
      return set.call(this.state.storage, Math.max(Date.now() + Math.max(0, delayMs), floor));
    } catch {
      // A test state or a deployment without alarms: the next search call continues the bounded work.
      return null;
    }
  }

  /** Alarm drain: bounded resync/outbox catch-up and embedding backfill, backing off when a pass makes no progress. */
  async alarm() {
    if (!searchStoreServing(this.env)) return;
    await this.exclusive(async () => {
      this.ensure();
      // A queued wipe may have deleted this workspace before the alarm got its turn.
      const workspaceId = this.meta("workspaceId");
      if (!workspaceId || this.meta("wiped") === "1") return;
      let progressed = false;
      let workLeft = false;
      try {
        const beforeSeq = this.cursor().seq;
        const beforePending = this.pendingEmbeddings();
        const beforeResync = JSON.stringify(["resync_active", "resync_after", "resync_listed", "resync_read_after", "resync_listed_count"].map((name) => this.meta(name)));
        const beforeRetier = this.meta("word_retier_after") ?? "";
        const synced = await this.sync(workspaceId, { embed: false });
        if (this.cursor().seq !== beforeSeq || this.pendingEmbeddings() !== beforePending) progressed = true;
        if (JSON.stringify(["resync_active", "resync_after", "resync_listed", "resync_read_after", "resync_listed_count"].map((name) => this.meta(name))) !== beforeResync) progressed = true;
        if (synced.served !== true || synced.partial === true || synced.caughtUp !== true) {
          workLeft = true;
        } else {
          if (this.meta("word_retier") === "1") {
            const step = retierWordPassages(this);
            if (step.changed > 0 || (this.meta("word_retier_after") ?? "") !== beforeRetier) progressed = true;
            if (step.pending) workLeft = true;
          }
          // A slice of names is progress of its own; the embedding waits for the slices, so its backoff still holds.
          if (!nameWordPassages(this).done) progressed = workLeft = true;
          else if (this.pendingEmbeddings() > 0) {
            const embedded = await this.embedPending();
            if (embedded.embedded > 0 || embedded.refused > 0) progressed = true;
            if (this.pendingEmbeddings() > 0) workLeft = true;
          }
        }
      } catch {
        workLeft = true;
      }
      if (!workLeft) {
        this.setMeta("alarm_fails", 0);
        this.setMeta("alarm_floor", 0);
        return;
      }
      if (progressed) {
        this.setMeta("alarm_fails", 0);
        this.setMeta("alarm_floor", 0);
        this.armBackground(0);
        return;
      }
      const fails = Math.min(10, Number(this.meta("alarm_fails") ?? 0) + 1);
      const delay = Math.min(ALARM_MAX_MS, ALARM_BASE_MS * 2 ** (fails - 1));
      this.setMeta("alarm_fails", fails);
      this.setMeta("alarm_floor", Date.now() + delay);
      this.armBackground(delay);
    });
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
    // The workspace's derived tables, in an instance of their own that holds no note.
    if (op === TABLES_OP) return serveTables(this.state.storage, fields);
    return await this.exclusive(async () => {
      // The wipe PR 3's deleteWorkspaceCascade calls must work even with shadow off, so deleted text never stays behind.
      if (op === "ss.wipe") return Response.json(this.wipe());
      if (op === "ss.freshen") return await scheduleRefresh(this, workspaceId);
      if (op === "ss.grep" || op === "ss.word" || op === "ss.meaning") {
        if (!searchStoreServing(this.env)) return Response.json({ ...busyAnswer(op.slice(3), "split_off"), served: false, busy: true });
        this.ensure();
        if (this.meta("wiped") === "1") return Response.json({ ...busyAnswer(op.slice(3), "wiped"), served: false, busy: true });
        this.setMeta("workspaceId", workspaceId);
        try {
          if (op === "ss.grep") return Response.json(await serveGrep(this, workspaceId, fields));
          if (op === "ss.word") return Response.json(await serveWord(this, workspaceId, fields));
          return Response.json(await serveMeaning(this, workspaceId, fields));
        } catch (error) {
          return Response.json({ ...busyAnswer(op.slice(3), "search_store_failed"), served: false, busy: true, detail: String(error?.message ?? error).slice(0, 200) });
        }
      }
      if (!searchShadowOn(this.env)) return Response.json({ served: false, shadow: false });
      this.ensure();
      if (this.meta("wiped") === "1" && (op === "ss.sync" || op === "ss.shadow" || op === "ss.parity")) return Response.json({ served: false, shadow: false, wiped: true });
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
    });
  }

  // ---------------------------------------------------------------- storage

  noteText(rowId, inlineText = undefined, chunked = undefined) {
    return readNoteText(this.sql, rowId, inlineText, chunked);
  }

  dropIndexed(rowId) {
    dropWordIndex(this.sql, rowId);
    for (const { doc } of all(this.sql.exec("SELECT doc FROM ss_grep_chunks WHERE row_id = ?", rowId))) {
      this.sql.exec("DELETE FROM ss_grep WHERE rowid = ?", doc);
    }
    this.sql.exec("DELETE FROM ss_grep_chunks WHERE row_id = ?", rowId);
    this.sql.exec("DELETE FROM ss_meaning_passages WHERE row_id = ?", rowId);
  }

  removeNote(rowId) {
    this.dropIndexed(rowId);
    this.sql.exec("DELETE FROM ss_note_chunks WHERE row_id = ?", rowId);
    this.sql.exec("DELETE FROM ss_notes WHERE row_id = ?", rowId);
    this.sql.exec("DELETE FROM ss_resync WHERE row_id = ?", rowId);
  }

  /** Stores one read-back item: text copy (chunked when large) plus word, grep and meaning index rows. */
  async storeItem(item) {
    const rowId = String(item.rowId);
    if (item.live !== true) {
      this.removeNote(rowId);
      return "removed";
    }
    const held = all(this.sql.exec("SELECT path, etag, encrypted, chunked FROM ss_notes WHERE row_id = ?", rowId))[0];
    if (item.unchanged === true) {
      if (held && held.path !== item.path) {
        // Moved with the same text: the path is part of the word index (file name words), so re-index from the copy.
        const text = Number(held.encrypted) === 0 ? this.noteText(rowId) : null;
        if (typeof text === "string") await this.indexNote(rowId, String(item.path), text);
        this.sql.exec("UPDATE ss_notes SET path = ? WHERE row_id = ?", String(item.path), rowId);
        return "moved";
      }
      return "unchanged";
    }
    if (item.encrypted === true || (typeof item.text === "string" && isEncryptedNote(item.text))) {
      this.dropIndexed(rowId);
      this.sql.exec("DELETE FROM ss_note_chunks WHERE row_id = ?", rowId);
      this.sql.exec(
        "INSERT INTO ss_notes (row_id, path, etag, encrypted, chunked, text, word_tier) VALUES (?, ?, ?, 1, 0, NULL, NULL) ON CONFLICT(row_id) DO UPDATE SET path = excluded.path, etag = excluded.etag, encrypted = 1, chunked = 0, text = NULL, word_tier = NULL",
        rowId,
        String(item.path),
        String(item.etag),
      );
      return "encrypted";
    }
    if (typeof item.text !== "string") return "skipped";
    await this.indexNote(rowId, String(item.path), item.text, String(item.etag));
    return "stored";
  }

  async indexNote(rowId, path, text, etag = null) {
    const before = new Map(all(this.sql.exec("SELECT ord, hash, bits, q, scale, refused FROM ss_meaning_passages WHERE row_id = ?", rowId)).map((row) => [Number(row.ord), row]));
    this.dropIndexed(rowId);
    const tier = wordTierKeyForPath(this.copiedRules(), path);
    if (etag === null) {
      this.sql.exec("UPDATE ss_notes SET path = ?, word_tier = ? WHERE row_id = ?", path, tier, rowId);
    } else {
      this.sql.exec("DELETE FROM ss_note_chunks WHERE row_id = ?", rowId);
      const bytes = encoder.encode(text);
      if (bytes.byteLength <= NOTE_INLINE_BYTES) {
        this.sql.exec(
          "INSERT INTO ss_notes (row_id, path, etag, encrypted, chunked, text, word_tier) VALUES (?, ?, ?, 0, 0, ?, ?) ON CONFLICT(row_id) DO UPDATE SET path = excluded.path, etag = excluded.etag, encrypted = 0, chunked = 0, text = excluded.text, word_tier = excluded.word_tier",
          rowId,
          path,
          etag,
          text,
          tier,
        );
      } else {
        this.sql.exec(
          "INSERT INTO ss_notes (row_id, path, etag, encrypted, chunked, text, word_tier) VALUES (?, ?, ?, 0, 1, NULL, ?) ON CONFLICT(row_id) DO UPDATE SET path = excluded.path, etag = excluded.etag, encrypted = 0, chunked = 1, text = NULL, word_tier = excluded.word_tier",
          rowId,
          path,
          etag,
          tier,
        );
        for (let at = 0, ord = 0; at < bytes.byteLength; at += NOTE_INLINE_BYTES, ord += 1) {
          this.sql.exec(
            "INSERT INTO ss_note_chunks (row_id, ord, data) VALUES (?, ?, ?)",
            rowId,
            ord,
            bytes.subarray(at, Math.min(bytes.byteLength, at + NOTE_INLINE_BYTES)),
          );
        }
      }
    }
    indexWordChunks(this.sql, rowId, path, text, tier);
    for (const part of grepChunksOf(text)) {
      this.sql.exec("INSERT INTO ss_grep (text) VALUES (?)", part);
      const doc = Number(all(this.sql.exec("SELECT last_insert_rowid() AS id"))[0].id);
      this.sql.exec("INSERT INTO ss_grep_chunks (row_id, doc) VALUES (?, ?)", rowId, doc);
    }
    for (const [ord, passage] of meaningPassages(path, text).entries()) {
      const hash = await passageHash(passage);
      const kept = before.get(ord);
      const same = kept && kept.hash === hash;
      this.sql.exec(
        "INSERT INTO ss_meaning_passages (row_id, ord, hash, text, bits, q, scale, refused) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        rowId,
        ord,
        hash,
        passage,
        same ? kept.bits ?? null : null,
        same ? kept.q ?? null : null,
        same ? kept.scale ?? null : null,
        same ? Number(kept.refused ?? 0) : 0,
      );
    }
  }

  /** Embeds pending passages in bounded groups; refuses marks per passage so one bad input never blocks the workspace. */
  async embedPending(limit) {
    this.ensure(); return await embedPendingPassages(this, limit);
  }
  pendingEmbeddings() { this.ensure(); return pendingEmbeddingCount(this.sql); }

  /** Empties every table: the text copy, chunks, all three indexes, copied rules, cursor and parity counts. */
  wipe(markDeleted = true) {
    this.ensure();
    for (const table of ALL_TABLES) this.sql.exec(`DELETE FROM ${table}`);
    stampLayout(this.sql);
    if (markDeleted) this.setMeta("wiped", "1");
    return { wiped: true, empty: this.isEmpty() };
  }

  isEmpty() {
    for (const table of ["ss_notes", "ss_note_chunks", "ss_word_chunks", "ss_grep_chunks", "ss_meaning_passages"]) {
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
      grepNotes: Number(all(this.sql.exec("SELECT COUNT(DISTINCT row_id) AS n FROM ss_grep_chunks"))[0]?.n ?? 0), // full-scan-ok: counts distinct indexed grep notes across one workspace via covering index ss_grep_chunks_row
      meaningPassages: count("ss_meaning_passages"),
      meaningPending: this.pendingEmbeddings(),
    };
  }

  // ---------------------------------------------------------------- sync

  heldEtag(rowId) {
    const row = all(this.sql.exec("SELECT etag FROM ss_notes WHERE row_id = ?", rowId))[0];
    return row ? String(row.etag) : null;
  }

  /** Reads bodies back for `rowIds` in bounded batches, sending held text etags and paging oversized notes. */
  async readBack(workspaceId, rowIds) {
    const ids = [...new Set(rowIds)];
    const counts = { stored: 0, unchanged: 0, moved: 0, encrypted: 0, removed: 0, skipped: 0 };
    const oversized = [];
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
        if (item.oversized === true) {
          oversized.push(String(item.rowId));
          continue;
        }
        counts[await this.storeItem(item)] += 1;
      }
      // A batch cut by the byte cap: read the deferred rows one at a time.
      for (const rowId of deferred) {
        const one = await this.workspace(workspaceId, "ws.search.read", { items: [{ rowId }] });
        if (one?.served !== true || !Array.isArray(one.items)) throw new Error("read-back not served");
        const single = one.items[0];
        if (single?.oversized === true) {
          oversized.push(String(single.rowId));
          continue;
        }
        counts[await this.storeItem(single)] += 1;
      }
    }
    const retryExhausted = [];
    for (const rowId of oversized) {
      const outcome = await readOversizedNote(this, workspaceId, rowId);
      counts[outcome] = (counts[outcome] ?? 0) + 1;
      if (outcome === "retry_exhausted") retryExhausted.push(rowId);
    }
    return { ...counts, retryExhausted };
  }

  /** Refreshes the copied access rules snapshot used for candidate pre-filtering (design.md R1). */
  async syncRules(workspaceId) {
    let answer;
    try {
      answer = await this.workspace(workspaceId, "ws.search.rules", {});
    } catch {
      return false;
    }
    if (answer?.served !== true) return false;
    const previous = this.copiedRules();
    this.setMeta(
      "rules",
      JSON.stringify({
        member: answer.member ?? null,
        guest: answer.guest ?? null,
        membersHome: answer.membersHome ?? null,
        groupNames: Array.isArray(answer.groupNames) ? answer.groupNames : [],
        members: Array.isArray(answer.members) ? answer.members : null,
      }),
    );
    const stamp = (held) => (held === null || held === undefined ? null : JSON.stringify([held.accessVersion ?? null, held.etag ?? null]));
    if (stamp(previous?.member) !== stamp(answer.member ?? null)) {
      const hasNotes = Number(all(this.sql.exec("SELECT COUNT(*) AS n FROM ss_notes"))[0]?.n ?? 0) > 0; // full-scan-ok: one metadata count only when member rules change
      if (hasNotes) {
        this.setMeta("word_retier", "1");
        this.setMeta("word_retier_after", "");
      }
    }
    return true;
  }

  /** Full resync from the current rows, bounded per call (see `searchStoreOps.js` `resyncFromRows`). */
  async resync(workspaceId, options = {}) {
    return await resyncFromRows(this, workspaceId, options);
  }

  async incompleteSync(workspaceId, result, retryExhausted) {
    const head = await this.workspace(workspaceId, "ws.search.outbox.head", {});
    const now = this.cursor();
    return { ...result, served: false, busy: true, reason: "retry_exhausted", retryExhausted, seq: now.seq, generation: now.generation, head: Number(head?.head ?? now.seq), caughtUp: false };
  }

  /**
   * Pulls the outbox after the stored cursor and applies it. Every pull and every ack carries the generation.
   * `target` (optional) is the head the caller needs; sync stops once the cursor reaches it or the budget is spent.
   */
  async sync(workspaceId, { target = null, pages = SYNC_PAGES_PER_CALL, embed = true } = {}) {
    this.ensure();
    const result = { served: true, resynced: false, applied: 0, pages: 0 };
    const rulesSynced = await this.syncRules(workspaceId);
    let cursor = this.cursor();
    if (cursor.generation === null) {
      const resynced = await this.resync(workspaceId);
      Object.assign(result, resynced);
      if (resynced.partial === true) return { ...result, served: false, busy: true, reason: "resync_pending", caughtUp: false };
      if (resynced.retryExhausted?.length > 0) return this.incompleteSync(workspaceId, result, resynced.retryExhausted);
      cursor = this.cursor();
    }
    for (let page = 0; page < pages; page += 1) {
      if (target !== null && cursor.seq >= target) break;
      const pulled = await this.workspace(workspaceId, "ws.search.outbox.pull", { after: cursor.seq, generation: cursor.generation });
      result.pages += 1;
      if (pulled?.served !== true) throw new Error("outbox pull not served");
      if (pulled.resync === true || pulled.generation !== cursor.generation) {
        const resynced = await this.resync(workspaceId);
        Object.assign(result, resynced);
        if (resynced.partial === true) return { ...result, served: false, busy: true, reason: "resync_pending", caughtUp: false };
        if (resynced.retryExhausted?.length > 0) return this.incompleteSync(workspaceId, result, resynced.retryExhausted);
        cursor = this.cursor();
        continue;
      }
      const entries = Array.isArray(pulled.entries) ? pulled.entries : [];
      if (entries.some((entry) => entry.kind === "wiped")) {
        this.wipe(false);
        this.ensure();
      }
      const rowIds = entries.filter((entry) => typeof entry.rowId === "string" && entry.rowId !== "*").map((entry) => entry.rowId);
      if (rowIds.length > 0) {
        const readCounts = await this.readBack(workspaceId, rowIds);
        // Never ack an outbox batch containing an oversized note whose ETag retries were exhausted.
        if (readCounts.retryExhausted.length > 0) return this.incompleteSync(workspaceId, result, readCounts.retryExhausted);
      }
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
          const resynced = await this.resync(workspaceId);
          Object.assign(result, resynced);
          if (resynced.partial === true) return { ...result, served: false, busy: true, reason: "resync_pending", caughtUp: false };
          if (resynced.retryExhausted?.length > 0) return this.incompleteSync(workspaceId, result, resynced.retryExhausted);
          cursor = this.cursor();
          continue;
        }
        this.setMeta("seq", nextAfter);
      }
      cursor = { seq: Math.max(cursor.seq, nextAfter), generation: cursor.generation };
      if (pulled.more !== true) break;
    }
    if (embed) await this.embedPending();
    const head = await this.workspace(workspaceId, "ws.search.outbox.head", {});
    const now = this.cursor();
    const caughtUp = head?.served === true && now.seq >= Number(head.head) && now.generation === head.generation;
    // A first copy or a full rebuild can reach the head without pulling any incremental page.
    // Wait for the copy to be complete before acknowledging it. Retry a lost ack on the next sync.
    if (caughtUp && Number(head.trimmedTo) < now.seq) {
      const ack = await this.workspace(workspaceId, "ws.search.outbox.ack", { upToSeq: now.seq, generation: now.generation });
      if (ack?.served !== true || ack.generation !== now.generation) return { ...result, served: false, reason: "ack_failed" };
    }
    return { ...result, rulesSynced, seq: now.seq, generation: now.generation, head: Number(head?.head ?? now.seq), caughtUp };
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
      Number(all(this.sql.exec("SELECT COUNT(*) AS n FROM ss_grep_chunks WHERE row_id NOT IN (SELECT row_id FROM ss_notes WHERE encrypted = 0)"))[0]?.n ?? 0) + // full-scan-ok: drift check over one workspace, run only when asked
      Number(all(this.sql.exec("SELECT COUNT(*) AS n FROM ss_grep WHERE rowid NOT IN (SELECT doc FROM ss_grep_chunks)"))[0]?.n ?? 0) + // full-scan-ok: drift check over one workspace, run only when asked
      Number(all(this.sql.exec("SELECT COUNT(*) AS n FROM ss_note_chunks WHERE row_id NOT IN (SELECT row_id FROM ss_notes WHERE encrypted = 0 AND chunked = 1)"))[0]?.n ?? 0); // full-scan-ok: drift check over one workspace, run only when asked
    const encryptedWithText = Number(
      all(this.sql.exec("SELECT COUNT(*) AS n FROM ss_notes WHERE encrypted = 1 AND (text IS NOT NULL OR chunked = 1 OR row_id IN (SELECT row_id FROM ss_note_chunks))"))[0]?.n ?? 0,
    );
    return { served: true, stale, behind, missing, orphanIndexRows, encryptedWithText, clean: stale === 0 && behind === 0 && missing === 0 && orphanIndexRows === 0 && encryptedWithText === 0 };
  }

  /**
   * One shadow search (design.md R1/R2): take the outbox head when the request starts, catch up to it,
   * refresh copied rules, pre-filter candidates BEFORE applying the 400 cap, then authorize the batch
   * BEFORE cutting the page. Page, cursor and counts come only from authorized rows, and a capped
   * candidate list never answers as complete.
   */
  async shadow(workspaceId, fields) {
    this.ensure();
    const mode = SHADOW_MODES.includes(fields?.mode) ? fields.mode : null;
    if (mode === null) return { error: "bad_mode" };
    const prepared = await prepareSearch(this, workspaceId, fields);
    if (prepared.busy) return busyAnswer(mode, prepared.busy);
    const { head, reader, prefilter } = prepared;

    let candidates;
    let capped;
    if (mode === "meaning") {
      const meaning = await collectMeaningCandidates(this, fields.query, MAX_SHADOW_CANDIDATES, prefilter.sees);
      if (meaning.unavailable) return busyAnswer(mode, "meaning_unavailable");
      candidates = meaning.candidates;
      capped = meaning.capped;
    } else {
      const collected = collectCandidates(this.sql, mode, fields.query, MAX_SHADOW_CANDIDATES, prefilter.sees, wordTierForReader(reader));
      candidates = collected.candidates;
      capped = collected.capped;
    }

    const pageSize = Number.isSafeInteger(fields.limit) && fields.limit > 0 ? Math.min(fields.limit, 100) : DEFAULT_PAGE;
    const authorizedResult = await authorizeFound(this, workspaceId, reader, candidates);
    if (authorizedResult.busy) return busyAnswer(mode, authorizedResult.busy);
    const authorized = authorizedResult.authorized;
    const incomplete = authorizedResult.more || capped;
    // A capped or exhausted candidate list never answers complete: if the page is not filled, answer busy.
    if ((authorizedResult.exhausted || incomplete) && authorized.length < pageSize) {
      return busyAnswer(mode, "authorize_budget");
    }
    const page = authorized.slice(0, pageSize);
    const results = page.map((candidate) => (mode === "grep" ? { rowId: candidate.rowId, path: candidate.path, etag: candidate.etag, lines: candidate.lines } : { rowId: candidate.rowId, path: candidate.path, etag: candidate.etag }));
    // A cursor is a note path: only an authorized row's path may be one.
    const cursor = authorized.length > pageSize || incomplete ? (page.at(-1)?.path ?? null) : null;
    return { served: true, busy: false, mode, results, total: authorized.length, cursor, incomplete, rounds: authorizedResult.rounds, head };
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
