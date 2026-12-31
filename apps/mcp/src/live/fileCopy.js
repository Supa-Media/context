/**
 * The app's Copy and Duplicate, of a note, a file or a folder (`POST /files/copy`, `/files/duplicate`, served by
 * `fileOpsRoute.js`): each copy is put under a new note id, which the workspace's object adopts as a new row, with the
 * bucket's backup copy following behind. The control plane is not asked
 * (`docs/decisions/storage-and-credentials/object-row-writes.md`, "Copies in the object").
 *
 * Who may open each copy is decided for the whole copy before any of it is written, and a copy that stays private is
 * closed before its text lands (`copyPlan.js`). What the caller cannot see under a copied folder is left out and never
 * mentioned (Torvalds, 2026-12-24). A note's text is its current text, its shared-editing document where it has one,
 * after each app has seen it (`apps/copyHooks.js`); any other file is copied as its bytes.
 *
 * Answers `{ok: true, from, to, paths}`, or `{ok: false, code, message?}` with `not_found`, `taken`, `invalid_path`,
 * `forbidden`, `copy_not_allowed` or `too_large`; anything thrown is `unavailable`. A copy that stops part way keeps
 * what it made: taking it back by name could remove another writer's note.
 */

import {
  eligible as collaborationEligible,
  readDocumentIfStarted as readStartedDocument,
  supported as collaborationSupported,
} from "@context/collaboration";
import { COPY_BATCH, copyTexts } from "../apps/copyHooks.js";
import { recordChange } from "../activity/record.js";
import { isEncryptedNote } from "../encryption.js";
import { normalizePath } from "../notes/paths.js";
import { listAllKeys } from "../notes/storage.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { ATTACHMENT_CONTENT_TYPE, LOGICAL_DELETE_CONTENT_TYPE, WRITABLE_CONTENT_TYPES } from "../store/contentTypes.js";
import { canSee, isPlumbing } from "../privacy/engine.js";
import { loadPrivacyState, setRowTier } from "../privacy/state.js";
import { servedListingStore } from "../tree/served.js";
import { nameTwinRefusal } from "../tree/twins.js";
import { NAMES_PER_ASK } from "../workspaceStore/namesTaken.js";
import { planCopy } from "./copyPlan.js";

/** The most files one copy takes, as the control plane's did (`FOLDER_OPERATION_CAP`). */
export const COPY_FILES = 500;
/** Reads and writes in flight at once. */
const IN_FLIGHT = 8;
/** "… copy N" names Duplicate asks about at once, and how often it asks again when one was taken meanwhile. */
export const DUPLICATE_NAMES = 50;
const DUPLICATE_ROUNDS = 3;
/** How many of those it tries: a free one is refused only for a name in other capitals, or taken meanwhile. */
const DUPLICATE_TRIES = 10;

const refusal = (code, message) => ({ ok: false, code, ...(message === undefined ? {} : { message }) });
const isNote = (path) => path.toLowerCase().endsWith(".md");

/** The parent folder of `path`, or "" at the top. */
const parentOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);

/** `x copy.md`, then `x copy 2.md`, … */
export function duplicateNames(path) {
  const name = nameOf(path);
  const parent = parentOf(path);
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : "";
  const at = (candidate) => (parent === "" ? candidate : `${parent}/${candidate}`);
  return function* names() {
    yield at(`${stem} copy${extension}`);
    for (let counter = 2; ; counter += 1) yield at(`${stem} copy ${counter}${extension}`);
  };
}

/** Run `work` over `items`, at most `IN_FLIGHT` at once, answers in order. The first failure stops what has not begun. */
async function eachOf(items, work) {
  const answers = new Array(items.length);
  let next = 0;
  let failed = null;
  const run = async () => {
    while (next < items.length && failed === null) {
      const at = next;
      next += 1;
      try {
        answers[at] = await work(items[at], at);
      } catch (error) {
        failed ??= { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(IN_FLIGHT, items.length) }, run));
  if (failed !== null) throw failed.error;
  return answers;
}

/**
 * Which of `paths` a live file sits at, and which are folders, from the object's own rows. Unfiltered: a name somebody
 * else's hidden note holds is taken, and the caller only ever hears so of a folder they may add notes to.
 */
async function namesHeld(store, paths) {
  const files = new Set();
  const folders = new Set();
  for (let at = 0; at < paths.length; at += NAMES_PER_ASK) {
    const answer = await store.objectReading.client.rows.names({ paths: paths.slice(at, at + NAMES_PER_ASK), canWrite: true });
    if (answer?.served !== true || answer.behind === true) throw new Error("the workspace's names could not be read");
    for (const path of answer.files) files.add(path);
    for (const path of answer.folders) folders.add(path);
  }
  return { files, folders };
}

class Stopped extends Error {
  constructor(answer) {
    super(answer.code);
    this.answer = answer;
  }
}

/** What a copy of `path` is written with: a note's current text, or a file's bytes and type. */
async function contentOf(store, path) {
  const object = await getWithLegacyFallback(store, path);
  if (object === null) throw new Stopped(refusal("not_found"));
  if (!isNote(path)) {
    const type = object.contentType ?? object.httpMetadata?.contentType;
    // A type no store may write (a PDF somebody put in the bucket) lands as an attachment, never as a note.
    const kept = typeof type === "string" && type !== LOGICAL_DELETE_CONTENT_TYPE && WRITABLE_CONTENT_TYPES.has(type);
    return { body: await object.arrayBuffer(), contentType: kept ? type : ATTACHMENT_CONTENT_TYPE };
  }
  const stored = await object.text();
  if (!collaborationSupported(store) || isEncryptedNote(stored) || !collaborationEligible(path, stored)) return { body: stored };
  // Only where there is one: starting a document costs some 15 calls, and a copy only reads its source.
  const document = await readStartedDocument(store, path);
  return { body: typeof document?.text === "string" ? document.text : stored };
}

const taken = (path) => new Stopped(refusal("taken", `Something already exists at ${path}.`));

/** Closes a path nothing is at yet, so what lands there is private from its first moment. Never another's note. */
async function close(store, path, { folder = false } = {}) {
  try {
    await setRowTier(store, path, "private", { folder, newOnly: true });
  } catch (error) {
    throw error?.code === "TAKEN" ? taken(path) : error;
  }
}

/**
 * Writes every copy, notes first in batches the apps are asked about together, then files one by one. Each that stays
 * private is closed just before its own write: closed all at once, more than 100 would not fit (`accessRows.js`).
 */
async function land(store, pairs, { files, tierOf }) {
  const closed = new Set(files);
  const put = async (path, { body, contentType }) => {
    if (closed.has(path)) await close(store, path);
    const made = await store.put(path, body, {
      onlyIf: { absent: true },
      tier: tierOf(path),
      ...(contentType === undefined ? {} : { contentType }),
    });
    // Taken while this ran. A narrowing already written stays: taking it back could open the other writer's note.
    if (!made) throw taken(path);
  };
  const texts = copyTexts(store);
  let waiting = [];
  let characters = 0;
  const flush = async () => {
    const batch = waiting;
    waiting = [];
    characters = 0;
    const bodies = await texts(batch.map(({ destination, body }) => ({ path: destination, content: body })));
    await eachOf(batch, async ({ destination }, at) => await put(destination, { body: bodies[at] }));
  };
  const notes = pairs.filter(({ source }) => isNote(source));
  for (let at = 0; at < notes.length; at += IN_FLIGHT) {
    const some = notes.slice(at, at + IN_FLIGHT);
    const read = await eachOf(some, async ({ source }) => await contentOf(store, source));
    for (const [index, { destination }] of some.entries()) {
      waiting.push({ destination, body: read[index].body });
      characters += read[index].body.length;
    }
    if (waiting.length + IN_FLIGHT > COPY_BATCH.notes || characters >= COPY_BATCH.characters) await flush();
  }
  if (waiting.length > 0) await flush();
  // One at a time: a picture's bytes are held whole while they are copied.
  for (const { source, destination } of pairs) if (!isNote(source)) await put(destination, await contentOf(store, source));
}

/**
 * Copies the note, file or folder at `from` to `to` for `caller` (`{scope, groups}`, this session's: `groups` is the
 * session's Set of names, as `canSee` reads it), on `store` (the request's).
 * The source is judged first, so one the caller cannot see is `not_found` wherever they aimed it, and a destination
 * before it is looked up, so nothing hidden is named by `taken`.
 */
export async function copyPath(store, caller, fromArg, toArg) {
  const from = normalizePath(fromArg);
  const to = normalizePath(toArg);
  if (!from || !to || isPlumbing(from) || isPlumbing(to) || to === from || to.startsWith(`${from}/`)) return refusal("invalid_path");
  const state = await loadPrivacyState(store);
  if (!state || state.error) throw new Error("the workspace's access could not be read");
  const { scope, groups } = caller;
  const { rules, overrides } = state;
  if (!canSee(from, scope, rules, overrides, groups)) return refusal("not_found");

  const source = await namesHeld(store, [from, to]);
  const folder = source.folders.has(from);
  if (!folder && !source.files.has(from)) return refusal("not_found");
  const sources = folder
    ? (await listAllKeys(servedListingStore(store), `${from}/`)).map(({ key }) => key).filter((key) => !isPlumbing(key) && canSee(key, scope, rules, overrides, groups))
    : [from];
  if (sources.length === 0) return refusal("not_found");
  if (sources.length > COPY_FILES) return refusal("too_large", `This folder has more than ${COPY_FILES} files, so nothing was copied. Copy it in smaller pieces.`);
  const pairs = sources.map((key) => ({ source: key, destination: `${to}${key.slice(from.length)}` }));

  const readOnlyAt = (path) => store.readOnlyAt?.(path) === true;
  const plan = planCopy({ from, to, folder, into: source.folders.has(to), pairs, scope, groups, readOnlyAt }, state);
  if (plan.refused) return refusal(plan.refused, plan.message);
  const held = await namesHeld(store, pairs.map(({ destination }) => destination));
  const clash = pairs.find(({ destination }) => held.files.has(destination) || held.folders.has(destination));
  if (clash !== undefined) return refusal("taken", `Something already exists at ${clash.destination}.`);
  const twin = await nameTwinRefusal(store, scope, rules, overrides, to, { kind: folder ? "folder" : "file" });
  if (twin !== null) return refusal("taken", twin);

  try {
    // The folders that stay private before anything in the copy; a file on its own as it is written (`land`).
    for (const path of plan.folders) await close(store, path, { folder: true });
    await land(store, pairs, plan);
  } catch (error) {
    if (error instanceof Stopped) return error.answer;
    throw error;
  }
  const paths = pairs.map(({ destination }) => destination);
  // The copy is made: its bookkeeping may fail without failing it, or the app would make a second copy.
  try {
    await recordChange(store, "copy_note", scope, paths, { copiedFrom: from });
  } catch {
    // The search derivatives catch up on their next pass; the audit line is the one thing lost.
  }
  return { ok: true, from, to, paths };
}

/** Copies what is at `path` beside itself under the first free "… copy" name. */
export async function duplicatePath(store, caller, pathArg) {
  const path = normalizePath(pathArg);
  if (!path || isPlumbing(path)) return refusal("invalid_path");
  const state = await loadPrivacyState(store);
  if (!state || state.error) throw new Error("the workspace's access could not be read");
  // Before any name is asked about, so a name typed at random learns nothing of the folder it is in.
  if (!canSee(path, caller.scope, state.rules, state.overrides, caller.groups)) return refusal("not_found");
  const names = duplicateNames(path)();
  let answer = refusal("taken");
  for (let round = 0; round < DUPLICATE_ROUNDS; round += 1) {
    const asked = Array.from({ length: DUPLICATE_NAMES }, () => names.next().value);
    // Every name in use, not every name this caller can see: a hidden note's name would only be refused after.
    const held = await namesHeld(store, asked);
    const free = asked.filter((name) => !held.files.has(name) && !held.folders.has(name));
    for (const name of free.slice(0, DUPLICATE_TRIES)) {
      answer = await copyPath(store, caller, path, name);
      if (answer.ok || answer.code !== "taken") return answer;
    }
  }
  return answer;
}
