/**
 * `tex_state`: THE FEW PLUMBING KEYS TEX'S TURN KEEPS IN THE PERSON'S OWN STORE, READ AND WRITTEN BY CONTEXT.
 *
 * Tex is becoming its own service that reaches Context only over MCP
 * (docs/decisions/texting-assistant/tex-service.md). Its turn kept a handful of
 * small records under `.context/agent/` by calling the workspace store itself:
 * a text steered into a running turn, the running, cancel and go marks of a
 * named turn (`Supa-Media/tex:tex/gateway/agent/steer.js`), the nudge offers' record
 * (`nudges.js`) and the memory nudge's count (`memoryNudge.js`); and the rest of
 * its plumbing there: the last picture it made and the photos of the last text
 * with photos (`pictureMaker.js`), the files it downloaded or was sent
 * (`downloads.js`, through `keptFiles.js`, `uploads.js`, `turnWeb.js`,
 * `emailFiles.js`), the About me recheck's marker (`aboutRecheck.js`), a
 * routine's runs (`routine.js`), a review's mark (`selfReview.js`), the old
 * per-chat log a turn still reads (`log.js` `readEvents`), and a chat with no
 * ledger still writes (`appendEvents`), the old log and history record the
 * ledger's backfill copies in (`ledgerBackfill.js`, read only), and the old turn
 * records and marks it prunes (`loggedTurn.js` `pruneTurns`). Since 2026-12-24 also a
 * finished helper's saved conversation, kept here and not in Tex so that it goes
 * with the account (`nodeRun/conversations.js`, SUPA-367). Each is now one
 * call of this action, which does the very same store call, here.
 *
 *   - It is an action of the Tex service's door (`session.js` `callTexAction`),
 *     never a tool: it is not in the registry, so a model's call
 *     (`callToolForSession`) is told there is no such tool.
 *   - It acts on the store the session opened, the person's own, and nothing
 *     else: no argument names a workspace, a context or a person.
 *   - Every key is checked against the allow-list below, per operation, before
 *     the store is touched; anything else is refused. The lists are exactly
 *     what those call sites use, no wider.
 *   - In a personal workspace every op takes the session check below (`sessionKey`) before the store is touched.
 *   - A list answers only keys of the shapes its folder may hold, so a key it
 *     answers can always be read or deleted by the same rules.
 *   - The store's answer is passed through as it is: a store error is thrown as
 *     the direct call threw it, so a call site's own `try`/`.catch` behaves the
 *     same. A list answers each key with the time it was stored (`uploaded`,
 *     which the prune dates by) and the page's `truncated` and `cursor`, for the
 *     call sites that page.
 *   - The nudge record is shared by writers (the gateway Nudge, the Claude offer
 *     worker, the Lab). A writer that sends a version writes conditionally: `get`
 *     with `versioned: true` answers the store's etag and `put` with `ifVersion`
 *     succeeds only if that is still the stored version (`null` creates only when
 *     absent), answering `{ done: false, conflict: true }` otherwise. An older
 *     writer that sends no `ifVersion` is accepted as a legacy writer and merged
 *     into the stored record without erasing newer state (`texNudgeRecord.js`),
 *     under a conditional write so a concurrent change conflicts and retries.
 *     Deleting the nudge record is always refused.
 */

import { toolError } from "./results.js";
import { NUDGE_RECORD_KEY, mergeLegacyNudgeRecord, parseNudgeRecord } from "./texNudgeRecord.js";

export const TEX_STATE_TOOL = "tex_state";

/** A named turn, as the texting Worker names it (`steer.js` `TURN`). */
const TURN = "[A-Za-z0-9_-]{8,64}";
/** A text steered into a turn: one key under its turn's own folder, written by `handleSteer`. */
const STEER_KEY = new RegExp(`^\\.context/agent/steer/${TURN}/[A-Za-z0-9_.:-]{1,200}$`);
/** A turn's steer folder, the one prefix this action lists with a limit. */
const STEER_FOLDER = new RegExp(`^\\.context/agent/steer/${TURN}/$`);
/** A turn's running, cancel and go marks. */
const TURN_MARK = new RegExp(`^\\.context/agent/(?:running|cancel|go)/${TURN}\\.json$`);
/** An old turn record (`.context/agent/turns/`, no longer written or read): only ever pruned. */
const TURN_RECORD = new RegExp(`^\\.context/agent/turns/${TURN}\\.json$`);
/** A file Tex kept (`texContract/downloads.cjs` `keyOf`): when it was kept, for how long, and 16 random bytes. */
const DOWNLOAD_KEY = /^\.context\/agent\/downloads\/\d{13}-[sl]-[a-f0-9]{32}\.json$/;
/** A finished helper's saved conversation, under its run's id (Tex's `nodeRun/conversations.js` `keyOf`): kept for a week. */
const HELPER_CONVERSATION = /^\.context\/agent\/helpers\/[a-f0-9]{64}\.json$/;
/** What the downloads sweep may list and delete: one leaf of that folder. */
const DOWNLOAD_LEAF = /^\.context\/agent\/downloads\/[^/]{1,300}$/;
/** A review's mark (`selfReview.js` `markKey`): the person's own texts, or one group chat's, by its hash. */
const REVIEW_MARK = /^\.context\/agent\/reviews\/(?:texts|group-[a-f0-9]{64})\.json$/;
/** A routine's runs (`routines.cjs` `routineRunsKey`): the routine's path under its root's own prefix. */
const ROUTINE_SEGMENT = "[^/\\u0000-\\u001f\\u007f]{1,255}";
const ROUTINE_RUNS = new RegExp(`^\\.context/agent/(?:tex/)?routines/(?:${ROUTINE_SEGMENT}/){0,31}${ROUTINE_SEGMENT}\\.json$`);
/** A chat's old log (`log.js` `logPrefix`): one folder per chat, named by its key's hash, and the events in it. */
const LOG_FOLDER = /^\.context\/agent\/log\/[a-f0-9]{64}\/$/;
const LOG_EVENT = /^\.context\/agent\/log\/[a-f0-9]{64}\/[^/]{1,200}$/;
/** The old turn history record (`history.js` `HISTORY_KEY`): only ever read, by the ledger's backfill (`ledgerBackfill.js`). */
const HISTORY_RECORD = ".context/agent/history/texts.json";
/** Records read and written whole, never deleted: the nudges', the recheck's, the voice profile's, the kept picture's and photos'. */
const RECORDS = new Set([
  ".context/agent/nudges.json",
  ".context/agent/memory-nudge.json",
  ".context/agent/about-recheck.json",
  // Tex's voice profile of the person's own 1:1 (SUPA-223 Stage 2): typed fields only, never a quote of their texts.
  ".context/agent/voice-profile.json",
  ".context/agent/conversations/texts-picture.json",
  ".context/agent/conversations/texts-photos.json",
]);
/** The records that hold pictures as base64: far bigger than the rest, as a kept file is. */
const PICTURES = new Set([".context/agent/conversations/texts-picture.json", ".context/agent/conversations/texts-photos.json"]);

/**
 * The folders a list may name, and the keys each answers. The steer folder takes a bounded limit (`steer.js` asks for
 * 20, 40 and 100); the others are listed as their call sites list them, a whole page with no limit, paged by cursor.
 */
const LISTS = [
  { folder: STEER_FOLDER, keys: STEER_KEY, limit: true },
  { folder: /^\.context\/agent\/downloads\/$/, keys: DOWNLOAD_LEAF },
  { folder: LOG_FOLDER, keys: LOG_EVENT },
  // The whole old log, every chat's folder: the person's own chat's backfill lists it so (`ledgerBackfill.js` `logKeys`).
  { folder: /^\.context\/agent\/log\/$/, keys: LOG_EVENT },
  { folder: /^\.context\/agent\/(?:running|cancel|go)\/$/, keys: TURN_MARK },
  { folder: /^\.context\/agent\/turns\/$/, keys: TURN_RECORD },
];

/** The most one limited list returns. */
const MAX_LIST = 100;
/** The largest value one put writes: far over any of these records, so only a runaway is refused. */
const MAX_VALUE = 1024 * 1024;
/** The largest picture, kept-file or conversation record: a kept file is at most 11 MB as base64, a picture record 16M characters, a conversation 8M. */
const MAX_BIG_VALUE = 24 * 1024 * 1024;
const MAX_CURSOR = 4096;
const ARGUMENTS = new Set(["op", "key", "value", "prefix", "limit", "cursor", "versioned", "ifVersion"]);

const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });

/** A `.` or `..` segment: never part of a key or folder here. */
const dotted = (path) => path.split("/").some((part) => part === "." || part === "..");

/** Whether `op` may touch `key`. */
export function stateKeyAllowed(op, key) {
  if (typeof key !== "string" || dotted(key)) return false;
  const marks = TURN_MARK.test(key) || STEER_KEY.test(key) || HELPER_CONVERSATION.test(key);
  if (op === "get") return RECORDS.has(key) || marks || DOWNLOAD_KEY.test(key) || ROUTINE_RUNS.test(key) || REVIEW_MARK.test(key) || LOG_EVENT.test(key) || key === HISTORY_RECORD;
  // A chat with no ledger still keeps its events in the old log (`log.js` `appendEvents`, `textingRoutes.js` `handleEvents`).
  if (op === "put") return RECORDS.has(key) || marks || DOWNLOAD_KEY.test(key) || ROUTINE_RUNS.test(key) || REVIEW_MARK.test(key) || LOG_EVENT.test(key);
  if (op === "delete") return marks || TURN_RECORD.test(key) || DOWNLOAD_LEAF.test(key);
  return false;
}

/** The client a routine's run signs in as (`apps/convex/functions/lib/routines/model.ts` `ROUTINES_CLIENT_ID`). */
const ROUTINES_CLIENT = "context_routines";

/** Where a routine's runs are kept for a writer who is not the workspace's owner: a folder per account, which no call can name. */
const RUNS_BY = ".context/agent/runs-by/";
const ACCOUNT = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * The key this call reads or writes, or null when the session may not make it, by the workspace's kind and the role and
 * account there, all the control plane's: `key` as named for the workspace's owner and for a shared workspace's session,
 * as the lists above allow; for a routine's own login, its runs' record alone (all a run reads or writes here), under
 * that login's account. A session that names neither kind is no one's.
 */
function sessionKey(session, op, key) {
  if (session?.workspaceKind === "shared" || (session?.workspaceKind === "personal" && session.role === "owner")) return key;
  if (session?.actorClientId !== ROUTINES_CLIENT || (op !== "get" && op !== "put") || !stateKeyAllowed(op, key) || !ROUTINE_RUNS.test(key)) return null;
  if (typeof session.actorUserId !== "string" || !ACCOUNT.test(session.actorUserId)) return null;
  return `${RUNS_BY}${session.actorUserId}/${key.slice(".context/agent/".length)}`;
}

/** Whether a list may name `prefix`. */
export function stateFolderAllowed(prefix) {
  return typeof prefix === "string" && !dotted(prefix) && LISTS.some((entry) => entry.folder.test(prefix));
}

/** The most a put to `key` may write. */
const maxValueOf = (key) => (PICTURES.has(key) || DOWNLOAD_KEY.test(key) || HELPER_CONVERSATION.test(key) ? MAX_BIG_VALUE : MAX_VALUE);

/** When a listed object was stored, as JSON carries it: an ISO string or the store's own value, or nothing. */
function uploadedOf(object) {
  const at = object?.uploaded;
  if (at instanceof Date) return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
  return typeof at === "string" || typeof at === "number" ? at : undefined;
}

async function list(store, { prefix, limit, cursor }) {
  const rule = stateFolderAllowed(prefix) ? LISTS.find((entry) => entry.folder.test(prefix)) : undefined;
  if (rule === undefined) return toolError(`${TEX_STATE_TOOL} cannot list that: pass one of Tex's own plumbing folders.`);
  if (rule.limit) {
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIST) return toolError(`${TEX_STATE_TOOL} lists 1 to ${MAX_LIST} keys: pass a limit in that range.`);
    if (cursor !== undefined) return toolError(`${TEX_STATE_TOOL} pages that folder by limit only: leave cursor out.`);
  } else if (limit !== undefined) {
    return toolError(`${TEX_STATE_TOOL} lists that folder a whole page at a time: leave limit out.`);
  }
  if (cursor !== undefined && (typeof cursor !== "string" || cursor === "" || cursor.length > MAX_CURSOR)) {
    return toolError(`${TEX_STATE_TOOL} takes a cursor only as the last page gave it: pass that cursor, or leave it out.`);
  }
  const page = await store.list({ prefix, ...(rule.limit ? { limit } : {}), ...(cursor ? { cursor } : {}) });
  const objects = (page?.objects ?? [])
    .filter((object) => typeof object?.key === "string" && object.key.startsWith(prefix) && !dotted(object.key) && rule.keys.test(object.key))
    .map((object) => {
      const uploaded = uploadedOf(object);
      return uploaded === undefined ? { key: object.key } : { key: object.key, uploaded };
    });
  const truncated = page?.truncated === true;
  const next = truncated && typeof page.cursor === "string" && page.cursor !== "" ? { cursor: page.cursor } : {};
  return ok({ keys: objects.map((object) => object.key), objects, truncated, ...next });
}

/**
 * One `tex_state` call on the session's own store: `{ op: "get" | "put" | "delete" | "list", key, value, prefix, limit, cursor }`.
 * get → `{ found, text }`; put and delete → `{ done: true }`; list → `{ keys, objects: [{ key, uploaded }], truncated, cursor }`.
 */
export async function toolTexState(store, args, session) {
  const given = args !== null && typeof args === "object" && !Array.isArray(args) ? args : {};
  const extra = Object.keys(given).find((name) => !ARGUMENTS.has(name));
  if (extra !== undefined) return toolError(`${TEX_STATE_TOOL} takes no ${extra}: leave it out, then try again.`);
  const { op, key, value, prefix, limit, cursor, versioned, ifVersion } = given;
  const conditional = Object.prototype.hasOwnProperty.call(given, "ifVersion");
  const nudgeKey = NUDGE_RECORD_KEY;
  if ((versioned !== undefined && (versioned !== true || op !== "get" || key !== nudgeKey)) ||
      (conditional && (op !== "put" || key !== nudgeKey || !(ifVersion === null || (typeof ifVersion === "string" && ifVersion.length > 0))))) {
    return toolError(`${TEX_STATE_TOOL} conditional access is only available for the nudge record.`);
  }
  // The nudge record is shared state: it is never deleted, and every write is guarded (a legacy write is merged
  // under a conditional write below).
  if (key === nudgeKey && op === "delete") return toolError(`${TEX_STATE_TOOL} cannot delete the nudge record.`);
  const kept = sessionKey(session, op, key);
  if (kept === null) return toolError(`${TEX_STATE_TOOL} keeps nothing for this connection: connect to your own personal workspace, then try again.`);
  if (op === "list") return list(store, { prefix, limit, cursor });
  if (!["get", "put", "delete"].includes(op)) return toolError(`${TEX_STATE_TOOL} has no such op: pass get, put, delete or list.`);
  if (!stateKeyAllowed(op, key)) return toolError(`${TEX_STATE_TOOL} cannot ${op} that key: use one of Tex's own plumbing keys.`);
  if (op === "get") {
    const object = await store.get(kept);
    if (versioned === true) {
      if (object && (typeof object.etag !== "string" || !object.etag)) return toolError(`${TEX_STATE_TOOL} cannot safely version this record.`);
      return ok(object ? { found: true, text: await object.text(), version: object.etag } : { found: false, text: null, version: null });
    }
    return ok(object ? { found: true, text: await object.text() } : { found: false, text: null });
  }
  if (op === "delete") {
    await store.delete(kept);
    return ok({ done: true });
  }
  const most = maxValueOf(key);
  if (typeof value !== "string" || value.length > most) return toolError(`${TEX_STATE_TOOL} puts only a string of at most ${most} characters: pass a shorter string.`);
  if (key === nudgeKey) {
    if (store.capabilities?.conditionalWrite !== true || store.capabilities?.conditionalCreate !== true) return toolError(`${TEX_STATE_TOOL} store does not support conditional writes.`);
    if (conditional) {
      const saved = await store.put(kept, value, { onlyIf: ifVersion === null ? { absent: true } : { etagMatches: ifVersion } });
      return ok(saved ? { done: true } : { done: false, conflict: true });
    }
    // A legacy writer (no version): merge its record into the stored one and write only if unchanged since
    // the read, so a concurrent writer is never overwritten and the merge is retried against the newer record.
    const incoming = parseNudgeRecord(value);
    if (incoming === null) return toolError(`${TEX_STATE_TOOL} puts the nudge record as a JSON object.`);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const current = await store.get(kept);
      if (current && (typeof current.etag !== "string" || !current.etag)) return toolError(`${TEX_STATE_TOOL} cannot safely merge this nudge record.`);
      const next = current ? mergeLegacyNudgeRecord(await current.text(), incoming) : value;
      const saved = await store.put(kept, next, { onlyIf: current ? { etagMatches: current.etag } : { absent: true } });
      if (saved) return ok({ done: true });
    }
    return toolError(`${TEX_STATE_TOOL} could not merge the nudge record: it changed concurrently, please try again.`);
  }
  await store.put(kept, value);
  return ok({ done: true });
}
