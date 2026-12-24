/**
 * `ws.grep`: `search` with `grep`, answered by the workspace object from its own notes (Dev, 2026-12-13:
 * projects/grep-in-object in @supa). One call reads every note the reader may see from this object's own storage, with
 * no trip over the network per note, and matches it with ripgrep's engine (`search/grepEngine.js`), in linear time.
 *
 * Judged as the agent tools' listing is (`manifest.js` `manifestPage`, over `serve.js` `judgeFor`): a note the reader
 * may not see is never read for them, counted or quoted, a folder they cannot see answers as an empty one, and no
 * rules held is not served. Encrypted bodies are never matched. The archive is left out unless the folder asked is in
 * it, as search does.
 *
 * Bounded by the bytes it reads, not by time: a Durable Object's clock does not move while it computes. Past
 * `GREP_BYTES_PER_CALL` it stops after the note it is on and answers a cursor, the last path it read.
 *
 * It yields between slices (SUPA-213, Steve Jobs, 2026-12-13): the hour-after read found one 0.8 s grep over all of
 * @supa holding every other read of that object for up to 0.9 s. Every `GREP_SLICE_NOTES` notes or
 * `GREP_SLICE_BYTES` bytes, whichever comes first, it waits one turn of the event loop, so a read that arrived
 * meanwhile is answered before the grep goes on. A note added or removed meanwhile is read as it is then, or skipped.
 *
 * Listing and judging yield too (SUPA-213, 2026-12-17): after #973's smaller slices, @supa reads still waited up to
 * 467 ms during a grep. The slices were not the hold: before the first one, the whole tree was read in one query and
 * every row judged against every rule (`canSee`) in one unbroken turn, about 110 ms on a laptop for 6,000 rows and 200
 * folder rules, several times that in the object. Now rows come `GREP_LIST_ROWS` at a time and are judged
 * `GREP_JUDGE_ROWS` at a time, with a turn between each.
 */

import { compareKeys } from "../tree/served.js";
import { folderPathOf, folderVisibleAtScope } from "./listing.js";
import { isWorkspaceObjectKey } from "./api.js";
import { PERSON_TEX_KEY } from "./changeLog.js";
import { TEX_TABLES, texObjects } from "../texStore/objects.js";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { isEncryptedNote } from "../encryption.js";
import { isArchived } from "../search/priors.js";
import { compileGlob, compileGrep, matchingLines, PATTERN_CAP } from "../search/grep.js";
import { FILE_SHAPES } from "./rows.js";
import { GREP_BUSY, limitWorkspaceGrep } from "./grepConcurrency.js";

/** Bytes of note text one call reads at most: about a quarter of a second of this object's time. */
export const GREP_BYTES_PER_CALL = 24 * 1024 * 1024;
/** Notes, or bytes of note text, read before a grep lets other requests in: about 15 ms of this object's time (SUPA-213: prod re-read after #766 found other @supa reads waiting 276-424 ms during a whole-workspace grep, target 300 ms). */
export const GREP_SLICE_NOTES = 25;
export const GREP_SLICE_BYTES = 256 * 1024;
/** Rows read from the path index before a turn (SUPA-213, 2026-12-17: the whole tree in one query held other reads). */
export const GREP_LIST_ROWS = 500;
/** Rows judged for this reader (`canSee`, every rule) before a turn (SUPA-213, 2026-12-17: ~60 ms for 3,000 at once). */
export const GREP_JUDGE_ROWS = 250;
/** A grep over more files than this takes its turn (`grepConcurrency.js`) before it lists or reads any of them. */
export const GREP_ALONE_ROWS = 250;
/** Matching lines one answer carries at most. */
export const GREP_OBJECT_LINES_MAX = 500;

const NOT_SERVED = Object.freeze({ served: false });
const decoder = new TextDecoder();

/** One turn of the event loop, so this object answers what is waiting before a grep goes on. */
const yieldTurn = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The note's text in this object: its own notes, or the person's Tex tables for a Tex note of theirs; else null. */
function textOf(store, row, texNotes) {
  const key = row.storageKey ?? (typeof row.noteId === "string" ? `notes/${row.noteId}.md` : null);
  if (typeof key !== "string") return null;
  let found = null;
  if (isWorkspaceObjectKey(key) && key.startsWith("notes/")) found = store.objects.get(key, {});
  else {
    const tex = PERSON_TEX_KEY.exec(key);
    if (tex && store.sql) found = texNotes().get(tex[1], {});
  }
  return found && found.body !== undefined ? decoder.decode(found.body) : null;
}

/**
 * Every live file row under `prefix`, `GREP_LIST_ROWS` at a time with a turn between pages, each page handed to `take`
 * and let go, so a grep never holds the whole tree. A page that ends inside a run of rows at one path is cut before
 * that path, so the next page reads the whole run. A store whose `filesUnder` takes no limit answers everything at
 * once, and that is taken whole.
 */
async function filesUnderInTurns(rows, prefix, yieldTo, take) {
  let after = null;
  for (;;) {
    const page = rows.filesUnder(prefix, after, GREP_LIST_ROWS, FILE_SHAPES.LISTED);
    if (page.length !== GREP_LIST_ROWS) return await take(page);
    const lastPath = page[page.length - 1].path;
    let keep = page.length;
    while (keep > 0 && page[keep - 1].path === lastPath) keep -= 1;
    // A whole page at one path, or a page that did not move on: take it as it is and stop.
    if (keep === 0 || (after !== null && lastPath <= after)) return await take(page);
    await take(page.slice(0, keep));
    after = page[keep - 1].path;
    await yieldTo();
  }
}

/**
 * @param {{rows: ReturnType<import("./rows.js").workspaceRows>, objects: {get(key: string, options?: object): object|null}, sql?: object}} store
 * @param {ReturnType<import("./serve.js").judgeFor>} judge
 * @param {{pattern?: unknown, regex?: unknown, caseSensitive?: unknown, folder?: unknown, files?: unknown, cursor?: unknown, limit?: unknown}} fields
 */
export async function grepHere(store, judge, fields, { yieldTo = yieldTurn, concurrencyEnabled = store.grepConcurrencyEnabled !== false } = {}) {
  if (judge.clearance === null || judge.parsed === null) return NOT_SERVED;
  const folder = folderPathOf(typeof fields?.folder === "string" ? fields.folder : "");
  if (folder === null) return { served: true, error: "invalid folder" };
  if (typeof fields?.pattern !== "string" || fields.pattern === "" || fields.pattern.length > PATTERN_CAP) return { served: true, error: "invalid pattern" };
  const cursor = typeof fields?.cursor === "string" && fields.cursor !== "" && fields.cursor.length <= 1024 ? fields.cursor : null;
  const limit = Math.max(1, Math.min(GREP_OBJECT_LINES_MAX, Number.isInteger(fields?.limit) ? fields.limit : 100));
  let glob = null;
  if (typeof fields?.files === "string" && fields.files !== "") {
    const compiled = compileGlob(fields.files);
    if (compiled.error) return { served: true, error: compiled.error };
    glob = compiled.test;
  }
  const matcher = compileGrep(fields.pattern, { regex: fields.regex === true, caseSensitive: fields.caseSensitive === true });
  if (matcher.error) return { served: true, error: matcher.error };

  try {
    const asked = { folder, prefix: folder === "" ? "" : `${folder}/`, glob, cursor, limit, matcher, yieldTo };
    // Asked before anything is listed: a grep that waited used to hold the whole tree while it did, and enough of them
    // at once ran the object out of memory (2026-12-24). One narrowed by `files` finds out how many it reads first.
    const wide = glob === null && store.rows.filesUnder(asked.prefix, null, GREP_ALONE_ROWS + 1, FILE_SHAPES.LISTED).length > GREP_ALONE_ROWS;
    const inTurn = async (run) => {
      const queued = await limitWorkspaceGrep(store, concurrencyEnabled, run);
      return queued.full === true ? { served: true, error: GREP_BUSY } : { ...queued.value, queueWaitMs: queued.queueWaitMs };
    };
    if (wide) return await inTurn(async () => await readCandidates(store, await candidatesOf(store, judge, asked), asked));
    const candidates = await candidatesOf(store, judge, asked);
    if (candidates !== null && candidates.length > GREP_ALONE_ROWS) return await inTurn(() => readCandidates(store, candidates, asked));
    return { ...(await readCandidates(store, candidates, asked)), queueWaitMs: 0 };
  } finally {
    matcher.release();
  }
}

/** The notes one grep reads, in path order, or null for a folder this reader may not see. */
async function candidatesOf(store, judge, { folder, prefix, glob, yieldTo }) {
  const { rules, overrides } = judge.parsed;
  const askedArchive = isArchived(`${folder}/x`);
  const candidates = [];
  // Read whether or not the folder may be seen, so a hidden folder costs what a visible one does (`manifestPage`).
  await filesUnderInTurns(store.rows, prefix, yieldTo, async (page) => {
    for (let at = 0; at < page.length; at += GREP_JUDGE_ROWS) {
      await yieldTo();
      for (const row of page.slice(at, at + GREP_JUDGE_ROWS)) {
        if (isNotePath(row.path) && (askedArchive || !isArchived(row.path)) && (glob === null || glob(row.path)) && judge.sees(row)) candidates.push(row);
      }
    }
  });
  if (folder !== "" && !folderVisibleAtScope(folder, judge.clearance, rules, overrides)) return null;
  return candidates.sort((a, b) => compareKeys(a.path, b.path));
}

async function readCandidates(store, candidates, { cursor, limit, matcher, yieldTo }) {
    if (candidates === null) return { served: true, notes: [], total: 0, before: 0, read: 0, encrypted: 0, cursor: null };
    const total = candidates.length;
    const start = cursor === null ? 0 : candidates.findIndex((row) => compareKeys(row.path, cursor) > 0);
    const rest = start === -1 ? [] : candidates.slice(start);
    const before = total - rest.length;
    let texHeld = null;
    const texNotes = () => (texHeld ??= texObjects(store.sql, { tables: TEX_TABLES }));
    const notes = [];
    let lines = 0;
    let bytes = 0;
    let read = 0;
    let encrypted = 0;
    let last = null;
    let sliceNotes = 0;
    let sliceBytes = 0;
    for (const row of rest) {
      if (lines >= limit || bytes >= GREP_BYTES_PER_CALL) break;
      if (sliceNotes >= GREP_SLICE_NOTES || sliceBytes >= GREP_SLICE_BYTES) {
        await yieldTo();
        sliceNotes = 0;
        sliceBytes = 0;
      }
      sliceNotes += 1;
      const text = textOf(store, row, texNotes);
      read += 1;
      last = row.path;
      if (text === null) continue;
      bytes += text.length;
      sliceBytes += text.length;
      if (isEncryptedNote(text)) {
        encrypted += 1;
        continue;
      }
      // A note is never split across calls: the one that reaches the limit gives every matching line it holds.
      const found = matchingLines(text, matcher, GREP_OBJECT_LINES_MAX);
      if (found.length === 0) continue;
      notes.push({ path: row.path, found });
      lines += found.length;
    }
    const more = read < rest.length;
    return { served: true, notes, total, before, read, encrypted, cursor: more ? last : null };
}
