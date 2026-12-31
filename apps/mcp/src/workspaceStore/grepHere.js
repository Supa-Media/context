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
 *
 * Where the object serves its trigram index (`store.grepIndexServes`), `grepIndex.js` answers instead, from the few
 * notes that can match, and what is below answers whenever it cannot. Both give the same matches and the same cursor.
 */

import { compareKeys } from "../tree/served.js";
import { folderPathOf, folderVisibleAtScope } from "./listing.js";
import { isWorkspaceObjectKey } from "./api.js";
import { PERSON_TEX_KEY } from "./changeLog.js";
import { TEX_TABLES, texObjects } from "../texStore/objects.js";
import { isAway } from "./texAway.js";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { isEncryptedNote } from "../encryption.js";
import { isArchived } from "../search/priors.js";
import { compileGlob, compileGrep, matchingLines, PATTERN_CAP, planGrep } from "../search/grep.js";
import { waitForMarks } from "./marks.js";
import { FILE_SHAPES } from "./rows.js";
import { GREP_BUSY, limitWorkspaceGrep, takeWideGrepTurn } from "./grepConcurrency.js";
import { SEARCH_BUSY_MESSAGE } from "./searchOutbox.js";
import { isCodeResult } from "../privacy/strangerNotes.js";

/** Bytes of note text one call reads at most: about a quarter of a second of this object's time. */
export const GREP_BYTES_PER_CALL = 24 * 1024 * 1024;
/** Notes, or bytes of note text, read before a grep lets other requests in: about 15 ms of this object's time (SUPA-213: prod re-read after #766 found other @supa reads waiting 276-424 ms during a whole-workspace grep, target 300 ms). */
export const GREP_SLICE_NOTES = 25;
export const GREP_SLICE_BYTES = 256 * 1024;
/** Rows read from the path index before a turn (SUPA-213, 2026-12-17: the whole tree in one query held other reads). */
export const GREP_LIST_ROWS = 500;
/** Rows judged for this reader (`canSee`, every rule) before a turn (SUPA-213, 2026-12-17: ~60 ms for 3,000 at once). */
export const GREP_JUDGE_ROWS = 250;
/**
 * Notes a grep reads without getting in line. One with more gets in line knowing only that, and lists them once its turn
 * comes (SUPA-203, 2026-12-24): 25 at once, each keeping every row of a 15,000-note folder before it waited, held 124 MB
 * of the object's 128 MB.
 */
export const GREP_UNQUEUED_NOTES = 250;
/** Matching lines one answer carries at most. */
export const GREP_OBJECT_LINES_MAX = 500;

const NOT_SERVED = Object.freeze({ served: false });
/** A change was still coming when its turn came: the gateway greps for itself, or says to try again. */
const BEHIND = Object.freeze({ served: false, behind: true });
/** A folder the reader may not see answers as an empty one. */
const NOTHING = Object.freeze({ served: true, notes: [], total: 0, before: 0, read: 0, encrypted: 0, cursor: null });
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
 * One page of the live file rows under `prefix`, past `after`, from the path index: at most `GREP_LIST_ROWS`, and
 * where the next page starts (null after the last). A page that ends inside a run of rows at one path is cut before
 * that path, so the next page reads the whole run. A store whose `filesUnder` takes no limit answers everything at
 * once, and that is taken whole.
 */
function pageUnder(rows, prefix, after) {
  const page = rows.filesUnder(prefix, after, GREP_LIST_ROWS, FILE_SHAPES.LISTED);
  if (page.length !== GREP_LIST_ROWS) return { page, next: null };
  const lastPath = page[page.length - 1].path;
  let keep = page.length;
  while (keep > 0 && page[keep - 1].path === lastPath) keep -= 1;
  // A whole page at one path, or a page that did not move on: take it as it is and stop.
  if (keep === 0 || (after !== null && lastPath <= after)) return { page, next: null };
  return { page: page.slice(0, keep), next: page[keep - 1].path };
}

/** A folder no note is in: a hidden folder is asked for as this, so it costs and answers what an absent one does. */
const NOWHERE = "\u0001";

/** The error's kind alone: its message can quote the pattern. */
const indexFailed = (error) => {
  console.error(JSON.stringify({ event: "grep_index_failed", kind: error instanceof Error ? error.name : typeof error }));
  return null;
};

/** What the index can be asked for a pattern, or `null` where it cannot be. */
function planned(store, fields) {
  if (store.grepIndexServes !== true || !store.grepIndex) return null;
  try {
    return planGrep(fields.pattern, { regex: fields.regex === true, caseSensitive: fields.caseSensitive === true });
  } catch (error) {
    return indexFailed(error);
  }
}

/** The index's answer (`grepIndex.js`), or `null` where the grep below must give it: too far behind, or it failed. */
async function fromIndex(store, judge, plan, { folder, files, base, glob, matcher, cursor, limit, yieldTo }) {
  try {
    const inside = base !== "" && (folder === "" || `${base}/`.startsWith(`${folder}/`));
    const hidden = folder !== "" && !folderVisibleAtScope(folder, judge.clearance, judge.parsed.rules, judge.parsed.overrides);
    const answer = await store.grepIndex.grep({
      plan, matcher, judge, glob, cursor, limit, yieldTo,
      folder: hidden ? NOWHERE : inside ? base : folder,
      // A pattern with no wildcard is one note's path.
      exact: !hidden && inside && !/[*?{]/.test(files) ? files : null,
      archive: isArchived(`${folder}/x`),
      maxBytes: GREP_BYTES_PER_CALL,
      maxLines: GREP_OBJECT_LINES_MAX,
      bounded: store.grepBounded !== false,
    });
    if (answer === null) return null;
    return { served: true, indexed: true, notes: answer.notes, read: answer.read, encrypted: answer.encrypted, cursor: answer.cursor, total: null, before: null };
  } catch (error) {
    return indexFailed(error);
  }
}

/**
 * @param {{rows: ReturnType<import("./rows.js").workspaceRows>, objects: {get(key: string, options?: object): object|null}, sql?: object, grepIndex?: object|null, grepIndexServes?: boolean, grepBounded?: boolean}} store
 * @param {ReturnType<import("./serve.js").judgeFor>} judge
 * @param {{pattern?: unknown, regex?: unknown, caseSensitive?: unknown, folder?: unknown, files?: unknown, cursor?: unknown, limit?: unknown}} fields
 * `settle` is asked after every wait for a turn: the reader judged afresh, or null while a change is still coming
 * (`marks.js`).
 */
export async function grepHere(store, judge, fields, { yieldTo = yieldTurn, settle = async () => judge, concurrencyEnabled = store.grepConcurrencyEnabled !== false } = {}) {
  if (judge.clearance === null || judge.parsed === null) return NOT_SERVED;
  const folder = folderPathOf(typeof fields?.folder === "string" ? fields.folder : "");
  if (folder === null) return { served: true, error: "invalid folder" };
  if (typeof fields?.pattern !== "string" || fields.pattern === "" || fields.pattern.length > PATTERN_CAP) return { served: true, error: "invalid pattern" };
  const cursor = typeof fields?.cursor === "string" && fields.cursor !== "" && fields.cursor.length <= 1024 ? fields.cursor : null;
  const limit = Math.max(1, Math.min(GREP_OBJECT_LINES_MAX, Number.isInteger(fields?.limit) ? fields.limit : 100));
  let glob = null;
  let base = "";
  if (typeof fields?.files === "string" && fields.files !== "") {
    const compiled = compileGlob(fields.files);
    if (compiled.error) return { served: true, error: compiled.error };
    glob = compiled.test;
    base = compiled.base;
  }
  const matcher = compileGrep(fields.pattern, { regex: fields.regex === true, caseSensitive: fields.caseSensitive === true });
  if (matcher.error) return { served: true, error: matcher.error };

  let turn = null;
  try {
    // Decided by what was asked, never by what the folder holds, so a wait or `GREP_BUSY` says nothing of a hidden one.
    const wide = folder === "" && base === "";
    /** The reader judged by what holds now, after a wait; answers what to say instead where they cannot be. */
    const judgeAgain = async () => {
      judge = await settle();
      if (judge === null) return BEHIND;
      return judge.clearance === null || judge.parsed === null ? NOT_SERVED : null;
    };
    const waitTurn = async () => {
      const askedAt = Date.now();
      turn = await takeWideGrepTurn(store);
      return turn === null ? { served: true, error: GREP_BUSY, queueWaitMs: Date.now() - askedAt } : await judgeAgain();
    };

    const plan = planned(store, fields);
    if (fields?.indexOnly === true) {
      // Rollback catch-up (SUPA-461 design.md 2.6): the old grep index may be stale, so answer busy instead of reading
      // every note in the gateway or here until the alarm has caught the index up. `grepBuild.asked()` is armed by the
      // caller's `ws.grep` call.
      if (plan === null) return { served: true, error: SEARCH_BUSY_MESSAGE };
      const files = glob === null ? "" : fields.files.trim().replace(/^\/+/, "");
      const indexed = await fromIndex(store, judge, plan, { folder, files, base, glob, matcher, cursor, limit, yieldTo });
      if (indexed !== null) return { ...indexed, queueWaitMs: 0 };
      return { served: true, error: SEARCH_BUSY_MESSAGE };
    }
    if (plan !== null) {
      // Nothing the index can narrow: it reads as many notes as the grep below, so it takes a turn as that does.
      if (plan.match === "" && wide && concurrencyEnabled) {
        const refused = await waitTurn();
        if (refused !== null) return refused;
      }
      const files = glob === null ? "" : fields.files.trim().replace(/^\/+/, "");
      const indexed = await fromIndex(store, judge, plan, { folder, files, base, glob, matcher, cursor, limit, yieldTo });
      if (indexed !== null) return { ...indexed, queueWaitMs: turn?.waitedMs ?? 0 };
      // The index may have stood aside because the rules changed under it.
      const refused = await judgeAgain();
      if (refused !== null) return refused;
    }

    // A pattern that names its folder (`inbox/mail/direct/a.md`) lists that folder, never the whole tree.
    const within = base !== "" && (folder === "" || `${base}/`.startsWith(`${folder}/`)) ? base : folder;
    const prefix = within === "" ? "" : `${within}/`;
    if (wide && concurrencyEnabled && turn === null) {
      const refused = await waitTurn();
      if (refused !== null) return refused;
    }
    const turnWaitMs = turn?.waitedMs ?? 0;
    const ask = { folder, prefix, glob, cursor };
    const bounded = concurrencyEnabled && store.grepBounded !== false;
    let listed = await listFor(store, judge, ask, yieldTo, bounded ? GREP_UNQUEUED_NOTES : Number.POSITIVE_INFINITY);
    if (listed === null) return NOTHING;
    if (listed.total <= GREP_UNQUEUED_NOTES) return { ...await readCandidates(store, listed, limit, matcher, yieldTo), queueWaitMs: turnWaitMs };

    const reading = limitWorkspaceGrep(store, concurrencyEnabled, async (waited) => {
      if (!waited && !bounded) return readCandidates(store, listed, limit, matcher, yieldTo);
      const now = waited ? await settle() : judge;
      if (now === null) return BEHIND;
      if (now.clearance === null || now.parsed === null) return NOT_SERVED;
      // Listed again, not only judged again: a note may have moved. Whole, so one that moves while it is read is read once.
      const fresh = await listFor(store, now, ask, yieldTo);
      return fresh === null ? NOTHING : readCandidates(store, fresh, limit, matcher, yieldTo);
    });
    // One that did not wait has begun reading by now; one that waits holds no list meanwhile.
    listed = null;
    const queued = await reading;
    const queueWaitMs = turnWaitMs + queued.queueWaitMs;
    // `total` counts only notes this reader may see, so this too says nothing of a hidden one.
    if (queued.value === null) return { served: true, error: GREP_BUSY, queueWaitMs };
    return { ...queued.value, queueWaitMs };
  } finally {
    turn?.end();
    matcher.release();
  }
}

/**
 * `ws.grep` for the reader `judgeNow` answers for. A grep may wait for its turn, so it settles again once that comes, as
 * `serve.js` `settledAnswer` does before any answer.
 */
export function settledGrep(store, judgeNow, fields) {
  return grepHere(store, judgeNow(), fields, { settle: async () => ((await waitForMarks(store.marks ?? null)) ? null : judgeNow()) });
}

/** The notes of a page an ask is about that `judge` may see. */
async function seenIn(page, judge, { folder, glob }, yieldTo) {
  const askedArchive = isArchived(`${folder}/x`);
  const seen = [];
  for (let at = 0; at < page.length; at += GREP_JUDGE_ROWS) {
    // The first too: the page was listed in this turn.
    await yieldTo();
    for (const row of page.slice(at, at + GREP_JUDGE_ROWS)) {
      if (isNotePath(row.path) && (askedArchive || !isArchived(row.path)) && (glob === null || glob(row.path)) && judge.sees(row)) seen.push(row);
    }
  }
  return seen;
}

/**
 * The notes one ask is about that `judge` may see, in order from its cursor; null for a folder it may not see. That one
 * is listed as `NOWHERE`: listed as itself, the time taken would say how much it holds. Past `most` notes it stops, and
 * `total` says only that there are more.
 */
async function listFor(store, judge, ask, yieldTo, most = Number.POSITIVE_INFINITY) {
  const { folder, cursor } = ask;
  const open = folder === "" || folderVisibleAtScope(folder, judge.clearance, judge.parsed.rules, judge.parsed.overrides);
  const prefix = open ? ask.prefix : `${NOWHERE}/`;
  const rest = [];
  let total = 0;
  let before = 0;
  for (let after = null; ; await yieldTo()) {
    const { page, next } = pageUnder(store.rows, prefix, after);
    for (const { path, noteId, storageKey } of await seenIn(page, judge, ask, yieldTo)) {
      total += 1;
      if (cursor !== null && compareKeys(path, cursor) <= 0) before += 1;
      else rest.push({ path, noteId, storageKey });
    }
    if (next === null || total > most) break;
    after = next;
  }
  return open ? { rest: rest.sort((a, b) => compareKeys(a.path, b.path)), total, before } : null;
}

async function readCandidates(store, { rest, total, before }, limit, matcher, yieldTo) {
    let texHeld = null;
    // Notes that live in Tex's own object have no text here (`texAway.js`); the search copy, which serves first, has it.
    const texNotes = () => (texHeld ??= isAway(store.sql) ? { get: () => null } : texObjects(store.sql, { tables: TEX_TABLES }));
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
      notes.push({ path: row.path, found, ...(isCodeResult(row.path, text) ? { untrusted: true } : {}) });
      lines += found.length;
    }
    const more = read < rest.length;
    return { served: true, notes, total, before, read, encrypted, cursor: more ? last : null };
}
