/**
 * `POST /files/folder-notes`: a folder page's notes, each with its front matter, first heading and first paragraph,
 * answered by the workspace's object (its rows and its facts) with no control plane on the way.
 *
 * Owner, 2026-11-24, of the Areas page: "it takes like 3 seconds to load", and then, "we should just be able to talk
 * directly to cloudflare". The app asked the control plane's `folderNotes`, which reached this same object several
 * times over (its home, its rows, a ticket, its facts) before answering, about half a second to two seconds a page.
 * Here the listing is one object call and the facts one call per hundred notes, all in the gateway's own account.
 *
 * The answer is the shape `folderNotes` answers (`FolderNotesResult`, `apps/convex/functions/lib/filesFns/folderNotes.ts`):
 * every visible Markdown note in the folder (directly, or beneath it with `subfolders`), its props as the JSON the
 * facts keep, a sealed note left out, a note whose facts the object could not read listed as `missing`. What this
 * route does not serve answers 409 `not_object`, and the app asks the control plane as before: a workspace whose
 * notes are not in its object yet, one behind on a change, a reader the object cannot judge.
 *
 * Who may see each note is judged twice, as the agent tools' listing judges it: by the object, which lists only what
 * the reader may see (`workspaceStore/manifest.js`), and here again with `canSee` over the rules the session reads, so
 * neither alone decides. Facts are asked only for notes that passed both. A folder the reader cannot see answers as an
 * empty one.
 */

import { runOfferQuery } from "./offerQuery.js";
import { runNoteQuery } from "./queryNotes.js";
import { canSee, isPlumbing } from "../privacy/engine.js";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { normalizePath } from "../notes/paths.js";
import { loadPrivacyState } from "../privacy/state.js";
import { objectReader } from "../store/objectLookup.js";
import { PROPS_ASK_PATHS } from "../workspaceStore/facts.js";
import { workspaceIdPrefix } from "../lists/projectId.js";
import { ONLY_ABOUTS, depthOf, withinDepth } from "../workspaceStore/manifest.js";
import { isEncryptedNote } from "../encryption/format.js";
import { FRONT_NOTES } from "../lists/grammar.js";
import { readWordsInObject } from "./noteReadManyRoute.js";

export const FOLDER_NOTES_PATH = "/files/folder-notes";

/** Notes one answer carries at most, as the control plane's page (`FOLDER_PAGE_ROWS`). */
export const FOLDER_PAGE_NOTES = 2_000;
/** Paths one facts ask names here, the app's folder page (the object takes up to `workspaceStore/facts.js` `PROPS_ASK_PATHS`). */
const PROPS_PER_ASK = 100;
/** Facts asks in flight at once. */
const PROPS_CONCURRENCY = 8;

/**
 * How a page's props are asked: a hundred notes an ask, eight in flight, or, where `CONTEXT_BATCH_READS` covers the
 * workspace (`http/batchReads.js`, `store.batchReads`), as few asks as the object takes, one after another (gateway
 * object overload, 2026-12-09: this page ran beside every read-many, at 3,000 an hour at peak, each sending up to
 * eight asks at once to one object).
 */
export function propsAsking(store) {
  return store?.batchReads === true ? { perAsk: PROPS_ASK_PATHS, inFlight: 1 } : { perAsk: PROPS_PER_ASK, inFlight: PROPS_CONCURRENCY };
}

/** A lifecycle sheet a level listing carries is at most this long; a longer one is left for the app to read. */
const SHEET_MAX_CHARS = 64 * 1024;
/** Sheet reads in flight at once. */
const SHEETS_IN_FLIGHT = 8;

/** A project's lifecycle sheet (`lifecycle.csv`, or a single-note project's `<name>.lifecycle.csv`). */
export function isLifecycleSheet(path) {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  return name === "lifecycle.csv" || name.endsWith(".lifecycle.csv");
}

/**
 * The lifecycle sheets of a level listing, with their words: a sheet is kept in the workspace's files bucket, not its
 * object, so each Projects row once read its own through the control plane, about 3.4 seconds apiece on @supa
 * (Dev2, 2026-12-16: "I feel like should be able to just do one bulk read operation"). Read here, in the same answer
 * as the notes. Every sheet listed is named: with its words, or `unread` where it could not be read here (too long,
 * sealed, a read that failed), and the app reads that one as before. A sheet not named is not there.
 */
async function lifecycleSheets(store, entries) {
  if (entries.length === 0) return [];
  if (typeof store?.get !== "function") return entries.map((entry) => ({ path: entry.path, unread: true }));
  return await inBatches(entries, SHEETS_IN_FLIGHT, async (entry) => {
    const unread = { path: entry.path, unread: true };
    try {
      const found = await store.get(entry.path);
      if (found === null || typeof found?.text !== "function") return unread;
      const text = await found.text();
      if (typeof text !== "string" || text.length > SHEET_MAX_CHARS || isEncryptedNote(text)) return unread;
      return { path: entry.path, text };
    } catch {
      return unread;
    }
  });
}

const MAX_BODY_BYTES = 4 * 1024;
const MAX_PATH = 1024;
const FIELDS = new Set(["folder", "subfolders", "cursor", "depth", "fronts", "words", "abouts", "indexed"]);

/**
 * A folder page's data in one call (Dev, 2026-12-21: "consolidate all the calls into a unified folderPageDataFetch
 * call … by default we should grab the about and index frontmatter … up to 2 levels deep"). Two options on a level
 * listing (`depth`):
 *
 *  - `fronts`: only the front notes (`about.md`, `index.md` and the rest) of the folder and the subfolders within its
 *    depth, not their other notes. A listing of N folders asks for their parent once with this, in place of N calls.
 *  - `words`: each `about.md` in the answer also carries its text (`text`), the words a page draws under its title, so
 *    the app reads none of them by name. Bounded: `WORDS_NOTES` notes, `WORDS_NOTE_BYTES` each and `WORDS_BYTES` in
 *    all; an about past those comes without `text` and the app reads it by name as before.
 *
 * A third is the org chart's (Dev, 2026-12-24), and stands alone, with no `depth`:
 *
 *  - `abouts`: every `about.md` beneath the folder, however deep, and nothing else, listed on those notes' own index
 *    (`manifest.js` `ONLY_ABOUTS`). An area can sit any number of folders down, and a folder of areas also holds their
 *    mail and logs, which a whole-subtree listing would read the front matter of to throw away.
 *
 * A fourth is the Projects page's, on a level listing of the projects folder (Dev2, 2026-12-26: "reads from the table?"):
 *
 *  - `indexed`: the reader also asks `POST /files/projects`, which tells each project's lifecycle from the project index.
 *    A sheet that answer holds at its newest save is named here `{path, indexed: true, etag}` and its file is not opened: the
 *    page is read again on every change, and each reading opened every project's file. `etag` is that save's, as that
 *    answer names it: a reader whose answer names another reads the sheet by name. Any other sheet comes as before.
 *
 * What a kind of folder adds on top is kept beside this, judged as the notes are: a level listing's lifecycle sheets
 * (projects) today.
 */
const WORDS_NOTES = 120;
const WORDS_NOTE_BYTES = 32 * 1024;
const WORDS_BYTES = 1024 * 1024;
const ABOUT = "about.md";
const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);

const notServed = () => json({ error: "not_object" }, 409);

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

/** `""` for the workspace's root, a normalized folder path, or `null` for one this route does not take. */
function folderOf(raw) {
  if (raw === "") return "";
  if (typeof raw !== "string" || raw.length > MAX_PATH || raw.includes("\0")) return null;
  const folder = normalizePath(raw);
  if (!folder || isPlumbing(folder) || folder.split("/").some((segment) => segment.startsWith("."))) return null;
  return folder;
}

function inFolder(path, prefix, subfolders, depth) {
  if (!path.startsWith(prefix) || !path.endsWith(".md")) return false;
  const rest = path.slice(prefix.length);
  if (rest.split("/").some((segment) => segment.startsWith("."))) return false;
  if (depth !== null) return withinDepth(rest, depth);
  return subfolders || !rest.includes("/");
}

/** Run `work` over `items` with at most `limit` in flight, answers in order. */
export async function inBatches(items, limit, work) {
  const answers = [];
  for (let at = 0; at < items.length; at += limit) answers.push(...(await Promise.all(items.slice(at, at + limit).map(work))));
  return answers;
}

/** Serves one folder page for `session` on `store`, the request's own store (`objectReading` names its object). */
export async function handleFolderNotes(request, store, session, indexSwitch = undefined) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!hasScope(session, SCOPE_READ)) return json({ error: "forbidden" }, 403);
  const body = await readBody(request);
  if (body && Object.hasOwn(body, "query")) {
    // A folder's notes, or those an app's offered index holds wherever they are.
    const from = Object.hasOwn(body, "offer") ? "offer" : "folder";
    if (Object.keys(body).some(key => key !== from && key !== "query")) return json({ error: "invalid_query" }, 400);
    const page = from === "offer" ? await runOfferQuery(store, session, body.offer, body.query) : await runNoteQuery(store, session.scope, body.folder, body.query, null, session.grantedGroups);
    const status = { unknown_offer: 404, app_disabled: 403, query_budget_exceeded: 429, aggregate_overflow: 422, too_many_links: 422, invalid_query: 400, folder_too_large: 422, sort_too_large: 422, select_fewer_properties: 422, stale_cursor: 409, incomplete_properties: 422 };
    return json(page, page.error ? status[page.error] ?? 503 : 200);
  }
  if (body === null || Object.keys(body).some((key) => !FIELDS.has(key))) return json({ error: "invalid_request" }, 400);
  const folder = folderOf(body.folder);
  if (folder === null) return json({ error: "invalid_path" }, 400);
  if (body.subfolders !== undefined && typeof body.subfolders !== "boolean") return json({ error: "invalid_request" }, 400);
  const cursor = body.cursor === undefined || body.cursor === null ? null : body.cursor;
  if (cursor !== null && (typeof cursor !== "string" || cursor.length > MAX_PATH || cursor.includes("\0"))) return json({ error: "invalid_request" }, 400);
  const subfolders = body.subfolders === true;
  for (const option of ["fronts", "words", "abouts", "indexed"]) if (body[option] !== undefined && typeof body[option] !== "boolean") return json({ error: "invalid_request" }, 400);
  // `depth`: only the levels a folder page draws (`manifest.js` `withinDepth`), its subfolders' front notes included.
  const depth = depthOf(body.depth);
  if (depth === undefined) return json({ error: "invalid_request" }, 400);
  const fronts = body.fronts === true;
  const words = body.words === true;
  // Both shape a level listing; a whole-subtree listing has no front notes of its own to keep.
  const indexed = body.indexed === true;
  if ((fronts || words || indexed) && depth === null) return json({ error: "invalid_request" }, 400);
  const abouts = body.abouts === true;
  if (abouts && (depth !== null || !subfolders)) return json({ error: "invalid_request" }, 400);
  // The object lists only what this answer keeps: one level for a folder without its subfolders, never the subtree.
  const listDepth = depth ?? (subfolders ? null : 1);

  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || typeof reader.client.rows?.manifest !== "function" || typeof reader.client.facts !== "function") return notServed();
  const { client, judged, settledBehind } = reader;

  const [privacy, listing] = await Promise.all([
    loadPrivacyState(store),
    client.rows.manifest({ folder, ...(cursor === null ? {} : { cursor }), ...(listDepth === null ? {} : { depth: listDepth }), ...(abouts ? { only: ONLY_ABOUTS } : {}), ...judged }).catch(() => null),
  ]);
  if (privacy.error) return json({ error: "unavailable" }, 503);
  if (listing === null) return json({ error: "unavailable" }, 503);
  if (settledBehind(listing)) return notServed();
  if (listing?.served !== true || !Array.isArray(listing.entries)) return notServed();
  const { rules, overrides } = privacy;
  const names = session.grantedGroups;

  const prefix = folder === "" ? "" : `${folder}/`;
  const page = listing.entries.slice(0, FOLDER_PAGE_NOTES);
  const more = listing.entries.length > FOLDER_PAGE_NOTES || typeof listing.cursor === "string";
  const next = !more ? null : listing.entries.length > FOLDER_PAGE_NOTES ? page[page.length - 1].path : listing.cursor;
  const visible = page.filter(
    (entry) =>
      entry &&
      typeof entry.path === "string" &&
      inFolder(entry.path, prefix, subfolders, depth) &&
      (!abouts || baseName(entry.path) === ABOUT) &&
      (!fronts || FRONT_NOTES.includes(baseName(entry.path))) &&
      canSee(entry.path, session.scope, rules, overrides, names),
  );

  const paths = visible.map((entry) => entry.path);
  const { perAsk, inFlight } = propsAsking(store);
  const asks = [];
  for (let at = 0; at < paths.length; at += perAsk) asks.push(paths.slice(at, at + perAsk));
  let answers;
  try {
    answers = await inBatches(asks, inFlight, (batch) => client.facts({ ask: "props", paths: batch, folderListing: true, ...judged }));
  } catch {
    return json({ error: "unavailable" }, 503);
  }
  const props = new Map();
  for (const answer of answers) {
    if (settledBehind(answer)) return notServed();
    if (answer?.served !== true || !Array.isArray(answer.props)) return notServed();
    for (const row of answer.props) if (row && typeof row.path === "string") props.set(row.path, row);
  }

  const notes = [];
  const missing = [];
  for (const entry of visible) {
    const row = props.get(entry.path);
    // Sealed: its front matter is sealed too, so it is left out, as the control plane leaves it out.
    if (row?.sealed === true) continue;
    if (row === undefined || typeof row.props !== "string") {
      missing.push(entry.path);
      continue;
    }
    notes.push({
      path: entry.path,
      ...(Number.isFinite(entry.updatedAt) ? { updatedAt: entry.updatedAt } : {}),
      ...(Number.isFinite(entry.size) ? { size: entry.size } : {}),
      props: row.props,
      ...(typeof row.noteId === "string" ? { noteId: row.noteId } : {}),
      ...(typeof row.version === "string" ? { rawEtag: row.version } : {}),
    });
  }
  // A level listing (a folder page) also carries its lifecycle sheets' words, judged as its notes are.
  const sheetEntries =
    depth === null
      ? []
      : page.filter(
          (entry) =>
            entry &&
            typeof entry.path === "string" &&
            entry.path.startsWith(prefix) &&
            isLifecycleSheet(entry.path) &&
            withinDepth(entry.path.slice(prefix.length), depth) &&
            canSee(entry.path, session.scope, rules, overrides, names),
        );
  const [sheets, texts] = await Promise.all([
    (async () => {
      const held = indexed && sheetEntries.length > 0 ? await heldSheets(reader, sheetEntries, { folder, label: workspaceIdPrefix(store?.actor?.workspaceSlug ?? session?.workspaceSlug), index: indexSwitch }) : NONE_HELD;
      const read = await lifecycleSheets(store, sheetEntries.filter((entry) => !held.has(entry.path)));
      return [...read, ...[...held].map(([path, etag]) => ({ path, indexed: true, etag }))];
    })(),
    words ? aboutWords(store, session, privacy, notes) : Promise.resolve(null),
  ]);
  const answered = texts === null ? notes : notes.map((note) => (texts.has(note.path) ? { ...note, text: texts.get(note.path) } : note));
  return json({ kind: "folderNotes", available: true, notes: answered, cursor: next, missing, fill: false, ...(depth === null ? {} : { sheets }) });
}

const NONE_HELD = new Map();

/** The sheets the project index already tells this reader of, each path with its save's etag (`packages/projects/object/projectIdFacts.js` `projectSheetsHeld`); none where it cannot say. */
async function heldSheets({ client, judged, settledBehind }, entries, asking) {
  const asked = entries.map((entry) => entry.path);
  const answer = await client.facts({ ask: "projectSheetsHeld", paths: asked, ...asking, ...judged }).catch(() => null);
  if (answer?.served !== true || settledBehind(answer) || !Array.isArray(answer.held)) return NONE_HELD;
  const said = new Map(answer.held.filter((sheet) => typeof sheet?.etag === "string").map((sheet) => [sheet.path, sheet.etag]));
  return new Map(asked.filter((path) => said.has(path)).map((path) => [path, said.get(path)]));
}

/** The words of the answer's `about.md` notes, within the bounds `words` promises; a path left out is read by name. */
async function aboutWords(store, session, privacy, notes) {
  const abouts = notes
    .filter((note) => baseName(note.path) === ABOUT && !(Number.isFinite(note.size) && note.size > WORDS_NOTE_BYTES))
    .slice(0, WORDS_NOTES)
    .map((note) => note.path);
  const texts = await readWordsInObject({ store, session, privacy, paths: abouts, budget: WORDS_BYTES });
  for (const [path, text] of texts) if (text.length > WORDS_NOTE_BYTES || isEncryptedNote(text)) texts.delete(path);
  return texts;
}
