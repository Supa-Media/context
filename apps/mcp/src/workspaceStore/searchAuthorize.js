/**
 * WorkspaceStore's read-back, resync listing, and final access judge for the search split
 * (SUPA-461, design.md sections 2.2, 2.4, 2.5).
 *
 * Access invariants:
 * - `WorkspaceStore` stays the ONLY access judge (`judgeFor`, honouring `ws_marks`, members,
 *   chat rules, row grants, encryption, moves, trash and deletes).
 * - The etag compared everywhere here is the note text's etag (`objects.etag`, or `tex_objects.etag`
 *   for a person's Tex notes), matching `grepIndex.js` `liveAt`, never `ws_rows.etag`.
 * - A rejected candidate is omitted silently: neither its existence nor the rejection reason leaks.
 * - Encrypted bodies are never returned for indexing or authorized for search.
 */

import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { isEncryptedNote } from "../encryption.js";
import { TEX_TABLES } from "../texStore/objects.js";
import { PERSON_TEX_KEY } from "./changeLog.js";
import { AWAY_TABLE, UNSETTLED, isAway } from "./texAway.js";
import { ACCESS_HOMES } from "./access.js";
import { GREP_JUDGE_ROWS } from "./grepHere.js";
import { WorkspaceRowRefused } from "./rows.js";
import { SEARCH_BUSY_MESSAGE } from "./searchOutbox.js";

export { SEARCH_BUSY_MESSAGE };

/** Most candidates one `ws.search.authorize` call judges. */
export const MAX_AUTHORIZE_CANDIDATES = 500;
/** Most items one `ws.search.read` batch handles. */
export const MAX_READ_BACK_ITEMS = 100;
/** Most bytes of note text one `ws.search.read` batch returns. */
export const MAX_READ_BACK_BYTES = 4 * 1024 * 1024;
/** Most raw bytes one `ws.search.read.piece` call returns (aligned with `CHUNK_BYTES`, ~1.33 MiB base64). */
export const MAX_READ_BACK_PIECE_BYTES = 1024 * 1024;
/** Most rows one `ws.search.rows` resync page returns. */
export const MAX_RESYNC_ROWS = 500;

/** Prefix bytes inspected first for the encryption marker (fits every valid frontmatter header). */
const ENCRYPTED_PREFIX_BYTES = 2048;

const decoder = new TextDecoder();
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const yieldTurn = () => new Promise((resolve) => setTimeout(resolve, 0));

const asBytes = (data) => {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return new Uint8Array(data);
};

/**
 * Live note location and **text** etag for `rowId`, from `objects` (or `tex_objects` for a
 * person's Tex note), matching `grepIndex.js` `liveAt`. Never returns `ws_rows.etag`.
 */
export function liveNoteAt(sql, rowId, { texReady = false, away = texReady && isAway(sql) } = {}) {
  if (typeof rowId !== "string" || rowId === "") return null;
  const row = all(sql.exec("SELECT id, path, storage_key, note_id, kind, gone FROM ws_rows WHERE id = ?", rowId))[0];
  if (!row || Number(row.gone) !== 0 || row.kind !== "file" || !isNotePath(row.path)) return null;
  const storageKey = row.storage_key ?? (typeof row.note_id === "string" ? `notes/${row.note_id}.md` : null);
  if (typeof storageKey !== "string") return null;
  const texKey = PERSON_TEX_KEY.exec(storageKey)?.[1] ?? null;
  if (texKey === null && !storageKey.startsWith("notes/")) return null;
  if (texKey !== null && !texReady) return null;
  const key = texKey ?? storageKey;
  // A person's Tex that lives in Tex's own object: its list is here, its text is not (`texAway.js`).
  const elsewhere = texKey !== null && away;
  const table = texKey === null ? "objects" : elsewhere ? AWAY_TABLE : TEX_TABLES.objects;
  const text = all(sql.exec(`SELECT ${elsewhere ? "etag, size, sealed" : "etag, size"} FROM ${table} WHERE key = ?`, key))[0];
  if (text === undefined) return null;
  return {
    rowId: String(row.id),
    path: String(row.path),
    key,
    tex: texKey === null ? 0 : 1,
    etag: String(text.etag),
    size: Number(text.size),
    ...(elsewhere ? { away: true, sealed: Number(text.sealed) === 1 } : {}),
    row: { id: String(row.id), path: String(row.path), storageKey, noteId: row.note_id ?? null },
  };
}

/** Read the full body bytes of `live` from its chunk table. */
function bytesAt(sql, live) {
  const table = live.tex === 1 ? TEX_TABLES.chunks : "chunks";
  const found = all(sql.exec(`SELECT data FROM ${table} WHERE key = ? ORDER BY n`, live.key));
  if (found.length === 0) return null;
  if (found.length === 1) return asBytes(found[0].data);
  const parts = found.map((entry) => asBytes(entry.data));
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.byteLength;
  }
  return whole;
}

/**
 * Cheaply check whether a live note carries the encryption marker.
 * Reads at most the first `ENCRYPTED_PREFIX_BYTES` of chunk 0; only reads the full chunk 0 if
 * the frontmatter starts with `---` and has not closed yet inside that prefix.
 */
export function isEncryptedAt(sql, live) {
  if (live.away) return live.sealed;
  const table = live.tex === 1 ? TEX_TABLES.chunks : "chunks";
  const prefixRow = all(sql.exec(`SELECT SUBSTR(data, 1, ?) AS head FROM ${table} WHERE key = ? AND n = 0`, ENCRYPTED_PREFIX_BYTES, live.key))[0];
  if (!prefixRow || prefixRow.head === undefined || prefixRow.head === null) return false;
  const headText = decoder.decode(asBytes(prefixRow.head));
  const stripped = headText.charCodeAt(0) === 0xfeff ? headText.slice(1) : headText;
  if (!stripped.startsWith("---")) return false;
  if (stripped.indexOf("\n---", 3) >= 0) return isEncryptedNote(headText);
  const fullRow = all(sql.exec(`SELECT data FROM ${table} WHERE key = ? AND n = 0`, live.key))[0];
  if (!fullRow) return false;
  return isEncryptedNote(decoder.decode(asBytes(fullRow.data)));
}

/**
 * Keyset-paginated list of live notes with text etags for initial backfill and seq-gap resync.
 */
export function readSearchRows(sql, { after = null, limit = MAX_RESYNC_ROWS, texReady = false } = {}) {
  const cursor = after === undefined || after === null || after === "" ? null : after;
  if (cursor !== null && typeof cursor !== "string") throw new WorkspaceRowRefused("resync cursor must be a string");
  const rawLimit = limit === undefined || limit === null ? MAX_RESYNC_ROWS : limit;
  if (!Number.isSafeInteger(rawLimit) || rawLimit < 1) throw new WorkspaceRowRefused("resync limit must be a positive integer");
  const capped = Math.min(rawLimit, MAX_RESYNC_ROWS);

  const page = cursor === null
    ? all(sql.exec("SELECT id FROM ws_rows WHERE kind = 'file' AND gone = 0 ORDER BY id ASC LIMIT ?", capped + 1))
    : all(sql.exec("SELECT id FROM ws_rows WHERE kind = 'file' AND gone = 0 AND id > ? ORDER BY id ASC LIMIT ?", cursor, capped + 1));
  const more = page.length > capped;
  const slice = more ? page.slice(0, capped) : page;
  const rows = [];
  let nextAfter = cursor;
  for (const entry of slice) {
    const rowId = String(entry.id);
    nextAfter = rowId;
    const live = liveNoteAt(sql, rowId, { texReady });
    if (live === null) continue;
    rows.push({ rowId: live.rowId, path: live.path, etag: live.etag, tex: live.tex, size: live.size });
  }
  return { served: true, rows, nextAfter: more ? nextAfter : null, more };
}

/**
 * Bounded batch read-back by `(rowId, etag?)`.
 * When the caller already holds the current **text** etag, no body bytes are read (`unchanged: true`),
 * so snapshot swaps that rewrite unchanged rows cost no body reads.
 * Encrypted notes return `encrypted: true` with no body.
 */
export function readSearchBodies(sql, items, { texReady = false, includeText = true, maxBytes = MAX_READ_BACK_BYTES } = {}) {
  if (!Array.isArray(items) || items.length > MAX_READ_BACK_ITEMS) {
    throw new WorkspaceRowRefused(`read-back takes 0 to ${MAX_READ_BACK_ITEMS} items`);
  }
  const results = [];
  let bytes = 0;
  for (const item of items) {
    if (!item || typeof item !== "object" || typeof item.rowId !== "string" || item.rowId === "") {
      throw new WorkspaceRowRefused("each read-back item needs a rowId");
    }
    if (item.etag !== undefined && item.etag !== null && typeof item.etag !== "string") {
      throw new WorkspaceRowRefused("read-back etag must be a string");
    }
    const live = liveNoteAt(sql, item.rowId, { texReady });
    if (live === null) {
      results.push({ rowId: item.rowId, live: false });
      continue;
    }
    if (live.away && live.etag === UNSETTLED) {
      // Its size and whether it is encrypted are not known either, until the caller has read it: so one a call.
      if (bytes > 0) results.push({ rowId: live.rowId, live: true, unchanged: false, deferred: true, path: live.path, etag: live.etag, tex: live.tex, size: live.size });
      else results.push({ rowId: live.rowId, away: live.key, ...(includeText ? {} : { includeText }) });
      bytes += maxBytes;
      continue;
    }
    if (typeof item.etag === "string" && item.etag === live.etag) {
      results.push({ rowId: live.rowId, live: true, unchanged: true, path: live.path, etag: live.etag, tex: live.tex, size: live.size });
      continue;
    }
    if (!includeText) {
      results.push({ rowId: live.rowId, live: true, unchanged: false, path: live.path, etag: live.etag, tex: live.tex, size: live.size });
      continue;
    }
    if (live.size > maxBytes) {
      results.push({ rowId: live.rowId, live: true, unchanged: false, oversized: true, path: live.path, etag: live.etag, tex: live.tex, size: live.size });
      continue;
    }
    if (bytes > 0 && bytes + live.size > maxBytes) {
      results.push({ rowId: live.rowId, live: true, unchanged: false, deferred: true, path: live.path, etag: live.etag, tex: live.tex, size: live.size });
      continue;
    }
    if (live.away) {
      // Read by the caller (`searchAway.js`), in the same place in the answer.
      bytes += live.size;
      results.push({ rowId: live.rowId, away: live.key });
      continue;
    }
    const raw = bytesAt(sql, live);
    if (raw === null) {
      results.push({ rowId: item.rowId, live: false });
      continue;
    }
    const text = decoder.decode(raw);
    if (isEncryptedNote(text)) {
      results.push({ rowId: live.rowId, live: true, unchanged: false, encrypted: true, path: live.path, etag: live.etag, tex: live.tex, size: live.size });
      continue;
    }
    bytes += raw.byteLength;
    results.push({ rowId: live.rowId, live: true, unchanged: false, encrypted: false, path: live.path, etag: live.etag, tex: live.tex, size: live.size, text });
  }
  return { served: true, items: results, bytes };
}

/**
 * Authorize bounded search candidates against live `ws_rows`, **text** etag, `judgeFor`, and encryption.
 * Yields every `GREP_JUDGE_ROWS` rows so other requests are not starved.
 * Fails closed when no rules are held. Rejected candidates are silently omitted.
 */
export async function authorizeSearchCandidates(store, judgeOrFactory, candidates, { yieldTo = yieldTurn, texReady = false } = {}) {
  if (!Array.isArray(candidates) || candidates.length > MAX_AUTHORIZE_CANDIDATES) {
    throw new WorkspaceRowRefused(`authorize takes 0 to ${MAX_AUTHORIZE_CANDIDATES} candidates`);
  }
  for (const candidate of candidates) {
    if (
      !candidate ||
      typeof candidate !== "object" ||
      typeof candidate.rowId !== "string" ||
      candidate.rowId === "" ||
      typeof candidate.path !== "string" ||
      candidate.path === "" ||
      typeof candidate.etag !== "string" ||
      candidate.etag === ""
    ) {
      throw new WorkspaceRowRefused("each candidate needs rowId, path, and text etag");
    }
  }
  const makeJudge = typeof judgeOrFactory === "function" ? judgeOrFactory : () => judgeOrFactory;
  const judge = makeJudge();
  if (!judge || judge.clearance === null || judge.parsed === null) {
    return { served: false, reason: "no_rules" };
  }
  const sql = store.sql;
  const authorized = [];
  const encrypted = [];
  let yielded = false;
  for (let at = 0; at < candidates.length; at += GREP_JUDGE_ROWS) {
    if (at > 0) {
      yielded = true;
      await yieldTo();
    }
    const end = Math.min(at + GREP_JUDGE_ROWS, candidates.length);
    for (let index = at; index < end; index += 1) {
      const candidate = candidates[index];
      const live = liveNoteAt(sql, candidate.rowId, { texReady });
      if (live === null) continue;
      if (live.path !== candidate.path || live.etag !== candidate.etag) continue;
      if (!judge.sees(live.row)) continue;
      if (isEncryptedAt(sql, live)) {
        encrypted.push(index);
        continue;
      }
      authorized.push({ rowId: live.rowId, path: live.path, etag: live.etag, index });
    }
  }
  // Final synchronous pass with NO awaits: catch any mark opened, rules changed, or row moved/deleted/changed
  // while earlier slices yielded.
  if (store.marks?.behind?.() === true) {
    return { served: false, behind: true };
  }
  let finalAuthorized = authorized;
  let finalEncrypted = encrypted;
  if (yielded) {
    const finalJudge = makeJudge();
    if (!finalJudge || finalJudge.clearance === null || finalJudge.parsed === null) {
      return { served: false, reason: "no_rules" };
    }
    finalAuthorized = [];
    for (const entry of authorized) {
      const live = liveNoteAt(sql, entry.rowId, { texReady });
      if (live === null) continue;
      if (live.path !== entry.path || live.etag !== entry.etag) continue;
      if (!finalJudge.sees(live.row)) continue;
      if (isEncryptedAt(sql, live)) continue;
      finalAuthorized.push(entry);
    }
    finalEncrypted = [];
    for (const index of encrypted) {
      const candidate = candidates[index];
      const live = liveNoteAt(sql, candidate.rowId, { texReady });
      if (live === null) continue;
      if (live.path !== candidate.path || live.etag !== candidate.etag) continue;
      if (!finalJudge.sees(live.row)) continue;
      if (!isEncryptedAt(sql, live)) continue;
      finalEncrypted.push(index);
    }
  }
  return { served: true, authorized: finalAuthorized, encrypted: finalEncrypted, checked: candidates.length };
}

/**
 * Finalize a bounded grep authorization round (Torvalds's build note + design.md R1/section 2.5):
 * if bounded authorize rounds spend their budget with no visible row found, answer busy — never
 * "no matches" and never a cursor naming a hidden note.
 */
export function finalizeGrepRound({ authorized, roundsExhausted = false, nextCursor = null }) {
  const safe = Array.isArray(authorized) ? authorized : [];
  if (roundsExhausted && safe.length === 0) {
    return { busy: true, error: SEARCH_BUSY_MESSAGE, notes: [], cursor: null, incomplete: true };
  }
  const safeNext = nextCursor !== null && safe.some((row) => row.path === nextCursor) ? nextCursor : null;
  const lastAuthorizedPath = typeof safe.at(-1)?.path === "string" ? safe.at(-1).path : null;
  const cursor = safeNext ?? (roundsExhausted ? lastAuthorizedPath : null);
  return { busy: false, notes: safe, cursor, incomplete: roundsExhausted };
}

const BASE64_SLICE = 0x8000;
export function bytesToBase64(bytes) {
  let binary = "";
  for (let at = 0; at < bytes.byteLength; at += BASE64_SLICE) {
    binary += String.fromCharCode.apply(null, bytes.subarray(at, at + BASE64_SLICE));
  }
  return btoa(binary);
}

/** Read byte slice `[offset, offset + length)` from a note's chunk rows without loading the whole note. */
function readPieceBytes(sql, live, offset, length) {
  const table = live.tex === 1 ? TEX_TABLES.chunks : "chunks";
  const meta = all(sql.exec(`SELECT n, LENGTH(data) AS len FROM ${table} WHERE key = ? ORDER BY n`, live.key));
  const totalSize = meta.reduce((sum, entry) => sum + Number(entry.len ?? 0), 0);
  if (offset >= totalSize) return { bytes: new Uint8Array(0), totalSize };
  const end = Math.min(totalSize, offset + length);
  const parts = [];
  let cursor = 0;
  for (const entry of meta) {
    const len = Number(entry.len ?? 0);
    const next = cursor + len;
    if (next <= offset) {
      cursor = next;
      continue;
    }
    if (cursor >= end) break;
    const row = all(sql.exec(`SELECT data FROM ${table} WHERE key = ? AND n = ?`, live.key, Number(entry.n)))[0];
    if (!row) break;
    const data = asBytes(row.data);
    const startIn = Math.max(0, offset - cursor);
    const endIn = Math.min(data.byteLength, end - cursor);
    parts.push(data.subarray(startIn, endIn));
    cursor = next;
  }
  if (parts.length === 1) return { bytes: parts[0], totalSize };
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.byteLength;
  }
  return { bytes: whole, totalSize };
}

/**
 * Piece-by-piece read-back for oversized notes (> `MAX_READ_BACK_BYTES`), returning raw UTF-8 bytes
 * as base64 so no single DO RPC payload exceeds the limit and multi-byte characters are decoded once
 * after reassembly. Checks `expectedEtag` on every continuation piece so mid-copy edits restart cleanly.
 * Encrypted notes are refused on piece 0 without returning bytes.
 */
export function readSearchPiece(
  sql,
  { rowId, offset = 0, length = MAX_READ_BACK_PIECE_BYTES, expectedEtag = null } = {},
  { texReady = false, maxPieceBytes = MAX_READ_BACK_PIECE_BYTES } = {},
) {
  if (typeof rowId !== "string" || rowId === "") throw new WorkspaceRowRefused("piece read needs a rowId");
  if (!Number.isSafeInteger(offset) || offset < 0) throw new WorkspaceRowRefused("piece offset must be a non-negative integer");
  const rawLen = length === undefined || length === null ? maxPieceBytes : length;
  if (!Number.isSafeInteger(rawLen) || rawLen < 1) throw new WorkspaceRowRefused("piece length must be a positive integer");
  if (expectedEtag !== undefined && expectedEtag !== null && typeof expectedEtag !== "string") {
    throw new WorkspaceRowRefused("piece expectedEtag must be a string");
  }
  const live = liveNoteAt(sql, rowId, { texReady });
  if (live === null) return { served: true, rowId, live: false };
  if (live.away && live.etag === UNSETTLED) return { away: live.key, etag: UNSETTLED, length: 0 }; // answered as changed, under the etag it has
  if (typeof expectedEtag === "string" && expectedEtag !== live.etag) {
    return { served: true, rowId: live.rowId, live: true, changed: true, path: live.path, etag: live.etag, tex: live.tex, size: live.size };
  }
  if (offset === 0 && isEncryptedAt(sql, live)) {
    return { served: true, rowId: live.rowId, live: true, encrypted: true, changed: false, path: live.path, etag: live.etag, tex: live.tex, size: live.size, done: true };
  }
  if (live.away) return { away: live.key, etag: live.etag, length: Math.min(rawLen, maxPieceBytes) }; // read by the caller (`searchAway.js`)
  const capped = Math.min(rawLen, maxPieceBytes);
  const { bytes, totalSize } = readPieceBytes(sql, live, offset, capped);
  const nextOffset = offset + bytes.byteLength;
  return {
    served: true,
    rowId: live.rowId,
    live: true,
    encrypted: false,
    changed: false,
    path: live.path,
    etag: live.etag,
    tex: live.tex,
    size: totalSize,
    offset,
    bytes: bytes.byteLength,
    nextOffset,
    done: nextOffset >= totalSize,
    dataBase64: bytesToBase64(bytes),
  };
}

/**
 * Snapshot of the workspace's access rules and member/group metadata for `SearchStore`'s copied-rules
 * pre-filter (design.md R1). This is strictly a pre-filter copy; `ws.search.authorize` remains the only
 * access judge.
 */
export function readSearchRules(store, rows) {
  const membersHome = store.members?.home?.() ?? null;
  const groupNames = typeof store.members?.groupTokens === "function" ? [...store.members.groupTokens()] : [];
  const memberRules = rows.rules("member");
  let members = null;
  if (membersHome === ACCESS_HOMES.OBJECT && typeof store.members?.list === "function") {
    members = [];
    let after = null;
    for (;;) {
      const page = store.members.list("members", { after });
      for (const entry of page.rows ?? []) {
        const member = {
          userId: String(entry.userId),
          role: String(entry.role ?? "member"),
          groups: Array.isArray(entry.groups) ? entry.groups.map(String) : [],
        };
        const rowNames = typeof store.members.rowGrants?.tokens === "function" ? store.members.rowGrants.tokens(member, memberRules) : null;
        members.push({ ...member, ...(Array.isArray(rowNames) ? { rowNames } : {}) });
      }
      if (!page.next) break;
      after = page.next;
    }
  }
  return {
    served: true,
    member: memberRules,
    guest: rows.rules("guest"),
    membersHome,
    groupNames,
    members,
  };
}
