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
 * Nothing here starts an editing history or counts an open: these are copies, not opens. A path this route does not
 * serve (a picture, a Tex note, a row gone on the way, a note held back from this reader) answers `not_served`, the
 * same for held back and missing, and the app asks the control plane for those paths alone. A whole request the object
 * cannot answer (a workspace whose notes are not in its object yet, one behind) is 409 `not_object`, as `/files/read`.
 *
 * Answers are in the `BatchRead` shape `files.readNotes` answers (`apps/convex/functions/lib/fileOps.ts`), plus
 * `not_served`.
 *
 * Bounded as Architect asked (2026-12-02): at most fifty paths; at most `READ_MANY_BYTES` of words in one answer, the
 * rest `deferred` for the app to ask again, as the control plane's byte budget answers (the first note read always
 * goes out, so a batch always moves); at most `READ_MANY_PER_MINUTE` batches a minute per grant in this isolate, then
 * 429; and one log line of counts, never a path, a name or a word.
 */

import { isPlumbing, PRIVACY_KEY } from "../privacy/engine.js";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { normalizePath } from "../notes/paths.js";
import { loadPrivacyState } from "../privacy/state.js";
import { objectReadView, readOneInObject } from "./noteReadRoute.js";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { inFlightGate, InFlightBusy } from "../http/inFlight.js";

export const NOTE_READ_MANY_PATH = "/files/read-many";

/** As the control plane's `READ_BATCH_PATHS` (`apps/convex/functions/lib/fileOps/reading.ts`). */
export const READ_MANY_PATHS = 50;
/** Reads in flight at once; the object takes one call at a time anyway. */
const CONCURRENCY = 8;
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

const notServed = () => json({ error: "not_object" }, 409);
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
  const view = objectReadView(store);
  if (view === null) return notServed();
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return json({ error: "unavailable" }, 503);

  const readOne = async (path) => {
    // Pictures, PDFs and the rest, and the old access file, stay with the control plane's read.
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
  const count = (outcome) => answered.filter((result) => result.outcome === outcome).length;
  // Counts only: never a path, a name, a word or an id.
  console.log(JSON.stringify({ event: "files_read_many", asked: paths.length, read: count("read"), not_served: count("not_served"), deferred: count("deferred"), errors: count("error"), plain }));
  return json({ results: answered });
}
