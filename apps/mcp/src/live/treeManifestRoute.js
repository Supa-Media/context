/**
 * `POST /files/tree`: one page of a workspace's whole tree for the app's file panel, answered by the workspace's
 * object (`workspaceStore/manifest.js` `treePage`) with no control plane on the way.
 *
 * @supa, 2026-12-16: every browser tab walked its tree through the control plane's `syncManifest`, which read the
 * same object's rows a thousand at a time (`ws.rows.files`), about 7,300 object calls an hour for one workspace. Here
 * one object call answers up to ten thousand names, judged in the object.
 *
 * The answer is `syncManifest`'s shape (`ManifestPage`, `apps/mobile/features/offline/mirrorSync.ts`): entries with
 * what the tree draws, the folders the walk passed, a cursor that is the last path handed out. What this route does
 * not serve answers 409 `not_object`, and the app asks the control plane as before: a workspace whose notes are not
 * in its object yet, one behind on a change, a reader the object cannot judge.
 *
 * Who may see each name is judged twice, as `folderNotesRoute.js` judges it: by the object, which names only what the
 * reader may see, and here again with the rules the gateway holds (`canSee` for a note, `folderVisibleAtScope` for a
 * folder), so neither alone decides. The reader is the session's, never anything in the body, which takes a cursor
 * or a marker and nothing else.
 *
 * **What changed since** (SUPA-203). A whole list's first page carries a `marker`, and an ask
 * with `since: marker` answers `changes: true` with only the files and folders that changed, and the next marker, or
 * `full: true`: take the whole list. It never says why; the log does. A name the object allowed and this gateway
 * refuses means the two hold different rules, so no marker is given on that answer: a whole list's later page says
 * `unsure: true`, and the app drops the marker its first page gave.
 */

import { canSee, isPlumbing } from "../privacy/engine.js";
import { isIndexableNote } from "../search/indexable.js";
import { isSheetPath } from "../sheets/csv.js";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { loadPrivacyState } from "../privacy/state.js";
import { objectReader } from "../store/objectLookup.js";
import { folderPathOf, folderVisibleAtScope, withheldListing } from "../workspaceStore/listing.js";
import { HOMES } from "../workspaceStore/api.js";
import { MARKER } from "../workspaceStore/treeChanges.js";

export const TREE_MANIFEST_PATH = "/files/tree";

const MAX_BODY_BYTES = 4 * 1024;
const MAX_PATH = 1024;
const FIELDS = new Set(["cursor", "since", "paths"]);
const VISIBILITY = (value) => typeof value === "string" && value !== "";

const notServed = () => json({ error: "not_object" }, 409);

/** One answer's line: which kind it was and why, in codes and counts, never a path. */
const logged = (answer, reason, { workspaceId }, counts = {}) => console.log(JSON.stringify({ event: "tree_answer", answer, reason, workspaceId, ...counts }));

/** "Take the whole list", with why in the log alone. */
function wholeList(reason, reader) {
  logged("full", reason, reader);
  return json({ full: true, source: "object" });
}

/** A file's entry with only the fields the tree draws, or `null` for a malformed one. */
function entryOut(entry) {
  if (!entry || typeof entry.path !== "string" || !VISIBILITY(entry.visibility) || !VISIBILITY(entry.inherited)) return null;
  return {
    path: entry.path,
    ...(typeof entry.etag === "string" && entry.etag !== "" ? { etag: entry.etag } : {}),
    ...(Number.isFinite(entry.size) ? { size: entry.size } : {}),
    ...(Number.isFinite(entry.updatedAt) ? { updatedAt: entry.updatedAt } : {}),
    ...(typeof entry.noteId === "string" && entry.noteId !== "" ? { noteId: entry.noteId } : {}),
    visibility: entry.visibility,
    inherited: entry.inherited,
    exception: entry.exception === true,
    readOnly: entry.readOnly === true,
  };
}

/** The object's answer of what changed, judged again here: any name refused, or malformed, and the app takes a whole list. */
function changesAnswer(page, sees, seesFolder, reader) {
  if (typeof page?.full === "string") return wholeList(page.full, reader);
  if (page?.served !== true) return wholeList("not_served", reader);
  // An object older than this question answers it with the first page of a whole list.
  if (page.changes !== true) return wholeList("old_object", reader);
  const { entries, gone, folders, goneFolders, marker } = page;
  if (![entries, gone, folders, goneFolders].every(Array.isArray) || typeof marker !== "string" || !MARKER.test(marker)) return wholeList("malformed", reader);
  const files = entries.map(entryOut);
  const agreed =
    files.every((entry) => entry !== null && sees(entry.path)) &&
    gone.every((path) => typeof path === "string" && sees(path)) &&
    folders.every((folder) => typeof folder?.path === "string" && VISIBILITY(folder.visibility) && seesFolder(folder.path)) &&
    goneFolders.every((path) => typeof path === "string" && seesFolder(path));
  if (!agreed) return wholeList("disagree", reader);
  logged("changes", null, reader, { files: files.length, gone: gone.length, folders: folders.length + goneFolders.length });
  return json({
    changes: true,
    entries: files,
    gone,
    folders: folders.map(({ path, visibility }) => ({ path, visibility })),
    goneFolders,
    marker,
    manifestUsable: true,
    source: "object",
  });
}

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

/** Serves one tree page for `session` on `store` (the request's own store: its `objectReading` names the object). */
export async function handleTreeManifest(request, store, session) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!hasScope(session, SCOPE_READ)) return json({ error: "forbidden" }, 403);
  const body = await readBody(request);
  if (body && Object.hasOwn(body, "folder")) {
    if (Object.keys(body).length !== 1 || typeof body.folder !== "string" || folderPathOf(body.folder) !== body.folder) {
      return json({ error: "invalid_request" }, 400);
    }
    return oneFolder(body.folder, store, session);
  }
  if (body === null || Object.keys(body).some((key) => !FIELDS.has(key))) return json({ error: "invalid_request" }, 400);
  const paths = body.paths;
  if (paths !== undefined && ((paths !== "notes" && paths !== "notesAndSheets") || Object.hasOwn(body, "since"))) {
    return json({ error: "invalid_request" }, 400);
  }
  const cursor = body.cursor === undefined || body.cursor === null ? null : body.cursor;
  if (cursor !== null && (typeof cursor !== "string" || cursor === "" || cursor.length > MAX_PATH || cursor.includes("\0"))) {
    return json({ error: "invalid_request" }, 400);
  }
  const since = body.since === undefined || body.since === null ? null : body.since;
  if (since !== null && (cursor !== null || typeof since !== "string" || !MARKER.test(since))) return json({ error: "invalid_request" }, 400);

  // Only an explicit legacy binding authorizes the old reader. A generic
  // not_object can also mean a revocation is pending or the home is unknown.
  const reading = store?.objectReading;
  if (paths && reading?.behind === false && (reading.home === HOMES.BUCKET || reading.home === HOMES.DUAL)) {
    return json({ error: "legacy_tree" }, 409);
  }
  const reader = objectReader(reading ?? {});
  if (reader === null || typeof reader.client.rows?.tree !== "function") return notServed();
  const { client, judged, settledBehind } = reader;

  const [privacy, page] = await Promise.all([
    loadPrivacyState(store),
    client.rows.tree({ ...(cursor === null ? {} : { cursor }), ...(since === null ? {} : { since }), ...(cursor === null && since === null && !paths ? { mark: true } : {}), ...judged }).catch(() => null),
  ]);
  if (privacy.error) return json({ error: "unavailable" }, 503);
  if (page === null) return json({ error: "unavailable" }, 503);
  if (settledBehind(page)) return since === null ? notServed() : wholeList("behind", reader);
  const { rules, overrides } = privacy;
  const names = session.grantedGroups;
  const clearance = { scope: session.scope, names };
  const sees = (path) => canSee(path, session.scope, rules, overrides, names);
  const seesFolder = (path) => folderVisibleAtScope(path, clearance, rules, overrides);
  if (since !== null) return changesAnswer(page, sees, seesFolder, reader);

  if (page?.served !== true || !Array.isArray(page.entries) || !Array.isArray(page.folders)) return notServed();
  if (page.cursor !== null && typeof page.cursor !== "string") return notServed();
  const entries = [];
  let refused = 0;
  for (const entry of page.entries) {
    const file = entryOut(entry);
    if (file !== null && sees(file.path)) entries.push(file);
    else refused += 1;
  }
  // A link or export needs the complete visible list. A disagreement could
  // otherwise hide a file from a ZIP or turn an existing link into a new note.
  if (paths) {
    if (refused || page.truncated !== false || page.manifestUsable !== true ||
        (page.cursor !== null && (!page.cursor || page.cursor !== entries.at(-1)?.path))) {
      return json({ error: "unavailable" }, 503);
    }
    const names = entries.map(file => file.path).filter(path =>
      isIndexableNote(path) || (paths === "notesAndSheets" && isSheetPath(path) && !isPlumbing(path)));
    return json({ kind: "notePaths", paths: names, cursor: page.cursor });
  }
  const folders = [];
  for (const folder of page.folders) {
    if (folder && typeof folder.path === "string" && VISIBILITY(folder.visibility) && (folder.path === "" || seesFolder(folder.path))) {
      folders.push({ path: folder.path, visibility: folder.visibility });
    } else refused += 1;
  }
  if (cursor === null) logged("full", "asked", reader, { refused });
  const marker = cursor === null && refused === 0 && typeof page.marker === "string" && MARKER.test(page.marker) ? { marker: page.marker } : {};
  const unsure = refused > 0 ? { unsure: true } : {};
  return json({ entries, folders, cursor: page.cursor, truncated: false, manifestUsable: true, source: "object", ...marker, ...unsure });
}

// The same authenticated transport, but only one level. The socket and the
// initial load now ask the same object, even when the socket is still opening.
async function oneFolder(folder, store, session) {
  if (store?.objectReading?.behind) return json({ error: "unavailable" }, 503);
  const reader = objectReader(store?.objectReading ?? {});
  if (!reader?.client.rows?.tree) return notServed();
  const { judged, client, settledBehind } = reader;
  const denied = () => json({ error: "forbidden" }, 403);
  const busy = () => json({ error: "unavailable" }, 503);
  // Pinned readers use their separate guest rules via the existing reader.
  if (judged.audience === "guest") return notServed();
  if (judged.audience !== "member" || judged.setupRead || judged.seatRun) return denied();
  if (!judged.userId) return notServed();
  const [privacy, page] = await Promise.all([
    loadPrivacyState(store).catch(() => null),
    client.rows.tree({ ...judged, folder }).catch(() => null),
  ]);
  if (page?.denied) return denied();
  if (!page || page.error || settledBehind(page) || !privacy || privacy.error) return busy();
  // Only an explicit handoff or a recognizable pre-folder tree can
  // delegate. Malformed replies do not authorize another reader.
  if (page.served === false && !("listing" in page)) return notServed();
  if (page.served !== true) return busy();
  if (!("listing" in page) && Array.isArray(page.entries) && Array.isArray(page.folders) &&
      (page.cursor === null || typeof page.cursor === "string")) return notServed();
  if (!page.listing) return busy();
  const { listing } = page;
  if (listing.path !== folder || !listing.manifestUsable || !Array.isArray(listing.entries)) return busy();
  const { rules, overrides } = privacy;
  const clearance = { scope: session.scope, names: session.grantedGroups };
  const visible = path => folderVisibleAtScope(path, clearance, rules, overrides);
  // Revealing which guessed paths exist would itself disclose a private folder.
  if (folder && !visible(folder)) {
    return json({ kind: "listing", ...withheldListing(folder, clearance, rules, overrides) });
  }
  const prefix = folder ? folder + "/" : "";
  for (const row of listing.entries) {
    if (!row || typeof row.name !== "string" || !row.name || row.name.includes("/") || row.path !== prefix + row.name) return busy();
    if (row.kind === "folder" ? !visible(row.path) :
        row.kind !== "file" || !canSee(row.path, session.scope, rules, overrides, session.grantedGroups)) return denied();
  }
  return json({ kind: "listing", ...listing });
}
