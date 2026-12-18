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
 * and nothing else.
 */

import { canSee } from "../privacy/engine.js";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { loadPrivacyState } from "../privacy/state.js";
import { objectReader } from "../store/objectLookup.js";
import { folderVisibleAtScope } from "../workspaceStore/listing.js";

export const TREE_MANIFEST_PATH = "/files/tree";

const MAX_BODY_BYTES = 4 * 1024;
const MAX_PATH = 1024;
const FIELDS = new Set(["cursor"]);
const VISIBILITY = (value) => typeof value === "string" && value !== "";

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

/** Serves one tree page for `session` on `store` (the request's own store: its `objectReading` names the object). */
export async function handleTreeManifest(request, store, session) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!hasScope(session, SCOPE_READ)) return json({ error: "forbidden" }, 403);
  const body = await readBody(request);
  if (body === null || Object.keys(body).some((key) => !FIELDS.has(key))) return json({ error: "invalid_request" }, 400);
  const cursor = body.cursor === undefined || body.cursor === null ? null : body.cursor;
  if (cursor !== null && (typeof cursor !== "string" || cursor === "" || cursor.length > MAX_PATH || cursor.includes("\0"))) {
    return json({ error: "invalid_request" }, 400);
  }

  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || typeof reader.client.rows?.tree !== "function") return notServed();
  const { client, judged, settledBehind } = reader;

  const [privacy, page] = await Promise.all([
    loadPrivacyState(store),
    client.rows.tree({ ...(cursor === null ? {} : { cursor }), ...judged }).catch(() => null),
  ]);
  if (privacy.error) return json({ error: "unavailable" }, 503);
  if (page === null) return json({ error: "unavailable" }, 503);
  if (settledBehind(page)) return notServed();
  if (page?.served !== true || !Array.isArray(page.entries) || !Array.isArray(page.folders)) return notServed();
  if (page.cursor !== null && typeof page.cursor !== "string") return notServed();

  const { rules, overrides } = privacy;
  const names = session.grantedGroups;
  const clearance = { scope: session.scope, names };
  const entries = [];
  for (const entry of page.entries) {
    if (!entry || typeof entry.path !== "string" || !VISIBILITY(entry.visibility) || !VISIBILITY(entry.inherited)) continue;
    if (!canSee(entry.path, session.scope, rules, overrides, names)) continue;
    entries.push({
      path: entry.path,
      ...(typeof entry.etag === "string" && entry.etag !== "" ? { etag: entry.etag } : {}),
      ...(Number.isFinite(entry.size) ? { size: entry.size } : {}),
      ...(Number.isFinite(entry.updatedAt) ? { updatedAt: entry.updatedAt } : {}),
      ...(typeof entry.noteId === "string" && entry.noteId !== "" ? { noteId: entry.noteId } : {}),
      visibility: entry.visibility,
      inherited: entry.inherited,
      exception: entry.exception === true,
      readOnly: entry.readOnly === true,
    });
  }
  const folders = [];
  for (const folder of page.folders) {
    if (!folder || typeof folder.path !== "string" || !VISIBILITY(folder.visibility)) continue;
    if (folder.path !== "" && !folderVisibleAtScope(folder.path, clearance, rules, overrides)) continue;
    folders.push({ path: folder.path, visibility: folder.visibility });
  }
  return json({ entries, folders, cursor: page.cursor, truncated: false, manifestUsable: true, source: "object" });
}
