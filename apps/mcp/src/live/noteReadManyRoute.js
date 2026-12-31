/**
 * `POST /files/read-many`: up to fifty notes read inside their workspace object for the app's offline copy, a folder
 * List and the console's batch reads, with no control plane on the way.
 *
 * Until 2026-12-02 those reads were the control plane's `files.readNotes`, an action that reached this same object
 * through the door, ran the editing-history engine there over the network, and carried every body through Convex:
 * `files.runFileOperation` was 91.3 of the 95.8 GB of Convex egress that cycle (Convex overage cut, PR 1, signed off by
 * Steve Jobs and Architect, 2026-12-02). Read here, the bodies stay in Cloudflare and Convex holds none.
 *
 * Each path is judged as `/files/read` judges one (`readOneInObject` in `noteReadRoute.js`): the session's own scope
 * and names over the held rules, the row looked up for every reader, and the object asked only for a note that passed.
 * Nothing here starts an editing history or counts an open: these are copies, not opens. A path the object's one call
 * leaves (a Tex note, a sheet, a row gone on the way, all of them where the object does not serve the workspace yet)
 * is read from the request's own store (`storedNoteRead.js`), and one with no note this reader may read answers a
 * `FILE_NOT_FOUND` error, the same for held back and missing. No path goes to the control plane (SUPA-93, 2026-12-31).
 *
 * Bounded as Architect asked (2026-12-02): at most fifty paths; at most `READ_MANY_BYTES` of words in one answer, the
 * rest `deferred` for the app to ask again, as the control plane's byte budget answers (the first note read always
 * goes out, so a batch always moves); at most `READ_MANY_PER_MINUTE` batches a minute per grant in this isolate, then
 * 429; and one log line of counts, never a path, a name or a word.
 */

import { canSee, isPlumbing, PRIVACY_KEY } from "../privacy/engine.js";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { normalizePath } from "../notes/paths.js";
import { loadPrivacyState } from "../privacy/state.js";
import { objectReadOutcome, objectReadView, readOneInObject } from "./noteReadRoute.js";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { inFlightGate, InFlightBusy } from "../http/inFlight.js";
import { readStoredNote, storedView } from "./storedNoteRead.js";
import { READ_MANY_IN_OBJECT } from "../workspaceStore/collabRead.js";

export const NOTE_READ_MANY_PATH = "/files/read-many";

/** As the control plane's `READ_BATCH_PATHS` (`apps/convex/functions/lib/fileOps/reading.ts`). */
export const READ_MANY_PATHS = 50;
/** Reads in flight at once; the object takes one call at a time anyway. */
const CONCURRENCY = 8;
/** The same for the files read from the store (`storedNoteRead.js`): each may be megabytes, held before it is counted. */
const STORED_AT_ONCE = 2;
const MAX_PATH = 1024;
const MAX_BODY_BYTES = READ_MANY_PATHS * (MAX_PATH + 16) + 256;
const FIELDS = new Set(["paths", "plain"]);
/**
 * The words one answer carries at most; past it, the rest is `deferred`. The gateway holds about three times this
 * while it builds an answer (the words, the parsed answer, the reply): 8 MB held about 26 MB a batch, and four batches
 * of long notes at once went past the isolate's 128 MB (2026-12-05, `projects/context-mcp-memory`).
 */
export const READ_MANY_BYTES = 2 * 1024 * 1024;
/** Batches one isolate builds at once, across every grant; the rest wait their turn (`http/inFlight.js`). */
export const READ_MANY_IN_FLIGHT = 2;
/** Longest a batch waits for its turn before it is told to try again (429, which the app retries). */
const READ_MANY_WAIT_MS = 20_000;
const building = inFlightGate(READ_MANY_IN_FLIGHT, READ_MANY_WAIT_MS);
/** Batches one grant may ask a minute, in one isolate: a first offline copy of 6,000 notes a minute is well inside it. */
export const READ_MANY_PER_MINUTE = 120;
const MINUTE_MS = 60_000;
/** Grants counted at once; the oldest minute is forgotten first. */
const MAX_COUNTED = 5_000;

/** Batches asked per grant in the current minute, in this isolate. Best effort: another isolate counts its own. */
const counted = new Map();

/** Whether `grantId` may ask another batch now; counts it if so. */
export function takeBatch(grantId, now = Date.now()) {
  const key = typeof grantId === "string" && grantId ? grantId : "none";
  const held = counted.get(key);
  if (held === undefined || now - held.since >= MINUTE_MS) {
    if (counted.size >= MAX_COUNTED) counted.delete(counted.keys().next().value);
    counted.set(key, { since: now, count: 1 });
    return true;
  }
  if (held.count >= READ_MANY_PER_MINUTE) return false;
  held.count += 1;
  return true;
}

/** For tests: forget every count. */
export function resetBatchCounts() {
  counted.clear();
}

const NOT_FOUND = Object.freeze({ outcome: "error", code: "FILE_NOT_FOUND", message: "That file does not exist." });
const TOO_LARGE = Object.freeze({ outcome: "error", code: "FILE_TOO_LARGE", message: "That file is too large to read here." });
const STORAGE_UNSAFE = "This note cannot be read safely right now. Try again in a moment.";

async function readBody(request) {
  const length = Number(request.headers.get("content-length"));
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) return null;
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_BODY_BYTES) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    return body !== null && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

/** The paths asked for, normalized and unique, or `null` for a list this route does not take. */
function pathsOf(raw) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > READ_MANY_PATHS) return null;
  const paths = [];
  for (const item of raw) {
    if (typeof item !== "string" || item.length > MAX_PATH || item.includes("\0")) return null;
    const path = normalizePath(item);
    if (!path || isPlumbing(path)) return null;
    if (!paths.includes(path)) paths.push(path);
  }
  return paths;
}

/** Serves one batch for `session` on `store`, the request's own store (`objectReading` names its object). */
export async function handleNoteReadMany(request, store, session) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!hasScope(session, SCOPE_READ)) return json({ error: "forbidden" }, 403);
  const body = await readBody(request);
  if (body === null || Object.keys(body).some((key) => !FIELDS.has(key))) return json({ error: "invalid_request" }, 400);
  if (body.plain !== undefined && body.plain !== true) return json({ error: "invalid_request" }, 400);
  const plain = body.plain === true;
  const paths = pathsOf(body.paths);
  if (paths === null) return json({ error: "invalid_path" }, 400);
  if (!takeBatch(session.grantId)) return json({ error: "rate_limited" }, 429);

  try {
    return await building.run(() => readBatch(store, session, paths, plain));
  } catch (error) {
    if (error instanceof InFlightBusy) return json({ error: "rate_limited" }, 429);
    throw error;
  }
}

/** Batches building now and waiting, in this isolate (tests). */
export const readManyInFlight = () => building.counts();

/** One batch's reads and its answer, inside its turn. */
async function readBatch(store, session, paths, plain) {
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return json({ error: "unavailable" }, 503);
  const view = objectReadView(store);
  const stored = view ?? storedView(store);
  if (view === null) await stored.prime?.(paths)?.catch?.(() => undefined);
  const answer = async (answered, batched) => answerBatch(await withStored(answered, { view: stored, session, privacy, plain }), paths, plain, batched);
  if (view === null) return await answer(paths.map((path) => ({ path, outcome: "not_served" })), false);

  // One lookup and one read for the whole batch, where this request's workspace reads that way (`store.batchReads`,
  // `http/batchReads.js`). Else, or where the object would not take the batch, path by path as before.
  if (store.batchReads === true && typeof view.readManyInObject === "function") {
    const answered = await readBatchInOneCall(view, session, privacy, paths, plain);
    if (answered !== null) return await answer(answered, true);
  }

  const readOne = async (path) => {
    // A sheet and the rest are read from the request's own store.
    if (!isNotePath(path) || path.toLowerCase() === PRIVACY_KEY) return { path, outcome: "not_served" };
    const read = await readOneInObject({ view, session, privacy, path, plain });
    if (read.outcome === "read") return { path, outcome: "read", note: read.note };
    if (read.outcome === "unavailable") return { path, outcome: "error", code: "STORAGE_UNSAFE", message: STORAGE_UNSAFE };
    return { path, outcome: "not_served" };
  };
  // A few at a time, and once the answer holds its budget of words the rest is `deferred` without being read. The
  // first note read always goes out, so a batch of large notes still moves.
  const answered = [];
  let bytes = 0;
  let sent = 0;
  for (let at = 0; at < paths.length; at += CONCURRENCY) {
    const group = paths.slice(at, at + CONCURRENCY);
    if (sent > 0 && bytes >= READ_MANY_BYTES) {
      answered.push(...group.map((path) => ({ path, outcome: "deferred" })));
      continue;
    }
    for (const result of await Promise.all(group.map(readOne))) {
      if (result.outcome !== "read") {
        answered.push(result);
        continue;
      }
      const size = result.note.text.length;
      if (sent > 0 && bytes + size > READ_MANY_BYTES) {
        answered.push({ path: result.path, outcome: "deferred" });
        bytes = READ_MANY_BYTES;
        continue;
      }
      bytes += size;
      sent += 1;
      answered.push(result);
    }
  }
  return await answer(answered, false);
}

/** `answered` with every `not_served` path read from the request's own store, inside the same budget of words. */
async function withStored(answered, { view, session, privacy, plain }) {
  const settled = [...answered];
  let bytes = answered.reduce((sum, result) => sum + (result.outcome === "read" ? result.note.text.length : 0), 0);
  const left = settled.flatMap((result, index) => (result.outcome === "not_served" ? [index] : []));
  for (let at = 0; at < left.length; at += STORED_AT_ONCE) {
    const group = left.slice(at, at + STORED_AT_ONCE);
    const reads = bytes >= READ_MANY_BYTES ? null : await Promise.all(group.map((index) => readStoredNote({ view, session, privacy, path: settled[index].path, plain })));
    group.forEach((index, position) => {
      const { path } = settled[index];
      const read = reads?.[position];
      const size = read?.outcome === "read" ? read.note.text.length : 0;
      if (read === undefined || (size > 0 && bytes > 0 && bytes + size > READ_MANY_BYTES)) settled[index] = { path, outcome: "deferred" };
      else if (read.outcome === "read") {
        bytes += size;
        settled[index] = { path, outcome: "read", note: read.note };
      } else if (read.outcome === "missing") settled[index] = { path, ...NOT_FOUND };
      else if (read.outcome === "too_large") settled[index] = { path, ...TOO_LARGE };
      else settled[index] = { path, outcome: "error", code: "STORAGE_UNSAFE", message: STORAGE_UNSAFE };
    });
  }
  return settled;
}

/**
 * The words of `paths`, read in the object as a batch read reads them, for a folder page's answer
 * (`folderNotesRoute.js` `words`): judged the same way, path by path or in one call where the workspace reads that way,
 * and bounded by `budget` bytes. A path not read (held back, missing, not a note, deferred, unreadable) is simply absent
 * from the answer, and the app reads that one by name as before. Never throws: a failed read is an absent path.
 */
export async function readWordsInObject({ store, session, privacy, paths, budget }) {
  const words = new Map();
  if (paths.length === 0) return words;
  const view = objectReadView(store);
  if (view === null) return words;
  try {
    let answered = null;
    if (store.batchReads === true && typeof view.readManyInObject === "function") {
      answered = await readBatchInOneCall(view, session, privacy, paths, false);
    }
    if (answered === null) {
      answered = [];
      for (let at = 0; at < paths.length; at += CONCURRENCY) {
        const group = paths.slice(at, at + CONCURRENCY);
        const reads = await Promise.all(
          group.map(async (path) => {
            if (!isNotePath(path) || path.toLowerCase() === PRIVACY_KEY) return { path, outcome: "not_served" };
            const read = await readOneInObject({ view, session, privacy, path, plain: false }).catch(() => ({ outcome: "unavailable" }));
            return read.outcome === "read" ? { path, outcome: "read", note: read.note } : { path, outcome: "not_served" };
          }),
        );
        answered.push(...reads);
      }
    }
    let bytes = 0;
    for (const result of answered) {
      if (result.outcome !== "read" || typeof result.note?.text !== "string") continue;
      if (bytes + result.note.text.length > budget) break;
      bytes += result.note.text.length;
      words.set(result.path, result.note.text);
    }
  } catch {
    // Absent words are read by name in the app, as before.
  }
  return words;
}

/** The batch's answer, and its one log line: counts only, never a path, a name, a word or an id. */
function answerBatch(answered, paths, plain, batched) {
  const count = (outcome) => answered.filter((result) => result.outcome === outcome).length;
  console.log(JSON.stringify({ event: "files_read_many", asked: paths.length, read: count("read"), missing: answered.filter((result) => result.code === "FILE_NOT_FOUND").length, deferred: count("deferred"), errors: count("error"), plain, batched }));
  return json({ results: answered });
}

/**
 * `paths` read in the object, at most `READ_MANY_IN_OBJECT` a call, one call after another within one byte budget.
 * A folder page asks for the words of up to 120 abouts at once, more than one call takes: the object refused the
 * whole ask and every about was then read on its own (@supa's Projects page, 2026-12-23). `null` when the object did
 * not take a call.
 */
async function readManyInCalls(view, paths) {
  const answers = new Map();
  let left = READ_MANY_BYTES;
  for (let at = 0; at < paths.length; at += READ_MANY_IN_OBJECT) {
    const batch = paths.slice(at, at + READ_MANY_IN_OBJECT);
    if (left <= 0) {
      for (const path of batch) answers.set(path, { deferred: true });
      continue;
    }
    const some = await view.readManyInObject({ paths: batch, budget: left });
    if (some === null) return null;
    for (const [path, answer] of some) {
      answers.set(path, answer);
      left -= (answer?.markdown?.text?.length ?? 0) + (answer?.collaboration?.text?.length ?? 0);
    }
  }
  return answers;
}

/**
 * The batch in two calls to the workspace object for up to fifty notes (gateway object overload, 2026-12-09): every
 * path's row in one lookup (`prime`), then every note this reader may read in one read (`readManyInObject`). Path by
 * path it was a lookup and a read per note, and at the bots' peak those calls queued past what @supa's one object
 * takes ("Durable Object is overloaded").
 *
 * Judged as `readOneInObject` judges one path: `canSee` over the held rules first, and every note path looked up
 * whether or not it may be read, in the same one lookup, so a held-back note costs what a missing one costs and its
 * words are never asked for. The object stops at the same byte budget, so one answer stays bounded; the gateway's
 * own budget below is still the one the answer keeps. `null` when the object did not take the batch.
 */
async function readBatchInOneCall(view, session, privacy, paths, plain) {
  const served = (path) => isNotePath(path) && path.toLowerCase() !== PRIVACY_KEY;
  const notes = paths.filter(served);
  if (typeof view.prime === "function") await view.prime(paths).catch(() => {});
  // Paths whose row could not be asked for: said to be unavailable, never missing.
  const unasked = new Set();
  const judged = await Promise.all(
    notes.map(async (path) => {
      const seen = canSee(path, session.scope, privacy.rules, privacy.overrides, session.grantedGroups);
      const row = await view.noteAt(path).catch(() => (unasked.add(path), null));
      return seen && row !== null ? path : null;
    }),
  );
  const toRead = judged.filter((path) => path !== null);
  let answers = new Map();
  if (toRead.length > 0) {
    try {
      answers = await readManyInCalls(view, toRead);
    } catch {
      answers = new Map(toRead.map((path) => [path, { error: true }]));
    }
    if (answers === null) return null;
  }
  const answered = [];
  let bytes = 0;
  let sent = 0;
  for (const path of paths) {
    if (unasked.has(path)) {
      answered.push({ path, outcome: "error", code: "STORAGE_UNSAFE", message: STORAGE_UNSAFE });
      continue;
    }
    if (!toRead.includes(path)) {
      answered.push({ path, outcome: "not_served" });
      continue;
    }
    const answer = answers.get(path) ?? null;
    if (answer?.deferred === true || (sent > 0 && bytes >= READ_MANY_BYTES)) {
      answered.push({ path, outcome: "deferred" });
      continue;
    }
    const read = answer?.error === true && !answer.markdown ? { outcome: "unavailable" } : objectReadOutcome({ answer, privacy, path, plain });
    if (read.outcome === "unavailable") {
      answered.push({ path, outcome: "error", code: "STORAGE_UNSAFE", message: STORAGE_UNSAFE });
      continue;
    }
    if (read.outcome !== "read") {
      answered.push({ path, outcome: "not_served" });
      continue;
    }
    const size = read.note.text.length;
    if (sent > 0 && bytes + size > READ_MANY_BYTES) {
      answered.push({ path, outcome: "deferred" });
      bytes = READ_MANY_BYTES;
      continue;
    }
    bytes += size;
    sent += 1;
    answered.push({ path, outcome: "read", note: read.note });
  }
  return answered;
}
