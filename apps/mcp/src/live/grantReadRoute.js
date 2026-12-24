/**
 * `POST /files/granted-read` and `POST /files/granted-list`: a note or folder somebody was granted by name in a workspace they are
 * not a member of, judged by that workspace's own object (`workspaceStore/grantView.js`) instead of Convex's copy of
 * the rows. The answers are the shapes `shares.readGrantedNote` and `shares.listGrantedFolder` give
 * (`apps/convex/functions/lib/shares/grantedRead.ts`), except that whether the reader may save is `editable` here.
 *
 * Behind `shares.granted-in-objects`, off by default. Until a later change moves the app, nothing calls these; they
 * are what lets Convex's tree and access copy stop one day without a revoked grant still opening the note through
 * Convex's stale rows.
 *
 * Who reads is the session's own person, and the control plane names their confirmed addresses from the session's
 * own access token (`controlPlane/grantReader.js`); the body names only the workspace and the note. The object judges
 * the grant and reads the text in the same place (`ws.read`, at the guest audience with the names the grant gave), so
 * a note's words never leave the object for somebody it does not let in.
 *
 * Answers:
 * - 200 with the note or the folder's entries.
 * - 404 `share_unavailable` for every refusal alike: no such note, a note held back, no grant, a grant taken back, a
 *   reader who is a member. Final: the app does not ask Convex again for one of these.
 * - 409 `not_object` where the object cannot be the judge yet (the flag off, the workspace not on its object, a mark
 *   open, a reader who has blocked somebody where the object's grant rows do not say who wrote each grant, or where the
 *   control plane did not name who they blocked, the reserved reviewer, a file that is not a Markdown note): the app asks Convex, as before.
 */

import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { flagOn } from "../flags.js";
import { workspaceClient } from "../workspaceStore/api.js";
import { isEncryptedNote } from "../encryption/format.js";
import { normalizePath } from "../notes/paths.js";
import comments from "../../../../packages/shared/src/comments.cjs";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";

/** Under `files`, a reserved route word (`workspacePath.js`), so neither path is ever read as a workspace's name. */
export const GRANT_READ_PATH = "/files/granted-read";
export const GRANT_LIST_PATH = "/files/granted-list";
export const GRANT_PATHS = new Set([GRANT_READ_PATH, GRANT_LIST_PATH]);

/** The flag that turns these routes on for a person (`packages/shared/src/texShared/flags.cjs`). */
export const GRANTED_IN_OBJECTS_FLAG = "shares.granted-in-objects";

/**
 * The app's own client, the one place a person reads what was granted to them (`shares.readGrantedNote` takes the
 * signed-in app user only). An AI client, a bot's helper, Tex's texting grants and a group chat's never read through a
 * grant here: a group chat's grant is its sponsor's, and a note granted to the sponsor alone is not the chat's.
 */
const CONSOLE_CLIENT_ID = "context_console";

const MAX_BODY_BYTES = 4 * 1024;
const MAX_PATH = 1024;
const WORKSPACE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const NOTE_ID = /^[a-z0-9-]{1,64}$/;

const notServed = () => json({ error: "not_object" }, 409);
const unavailable = () => json({ error: "share_unavailable" }, 404);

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

/** `{workspaceId, noteId}` or `{workspaceId, path}`, or null for any other body. */
function locatorOf(body) {
  if (body === null || Object.keys(body).some((key) => key !== "workspaceId" && key !== "noteId" && key !== "path")) return null;
  if (typeof body.workspaceId !== "string" || !WORKSPACE_ID.test(body.workspaceId)) return null;
  if ((body.noteId === undefined) === (body.path === undefined)) return null;
  if (body.noteId !== undefined) return typeof body.noteId === "string" && NOTE_ID.test(body.noteId) ? { workspaceId: body.workspaceId, noteId: body.noteId } : null;
  const path = typeof body.path === "string" && body.path.length <= MAX_PATH && !body.path.includes("\0") ? normalizePath(body.path) : null;
  return path ? { workspaceId: body.workspaceId, path } : null;
}

/**
 * The object's view of the session's grant, or a Response to answer with. `deps` is the request's world: `env` (the
 * object binding) and `controlPlane` (the reader's addresses).
 */
async function grantViewFor(request, session, deps, { list }) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!hasScope(session, SCOPE_READ) || session.actorClientId !== CONSOLE_CLIENT_ID || session.helper !== undefined) return json({ error: "forbidden" }, 403);
  const locator = locatorOf(await readBody(request));
  if (locator === null) return json({ error: "invalid_request" }, 400);
  if (!flagOn(session, GRANTED_IN_OBJECTS_FLAG)) return notServed();
  const accessToken = session.accessToken;
  if (typeof accessToken !== "string" || accessToken === "" || typeof session.actorUserId !== "string") return notServed();

  let reader;
  try {
    reader = await deps.controlPlane.grantReader(accessToken, locator.workspaceId);
  } catch {
    return json({ error: "unavailable" }, 503);
  }
  // The token's person is the session's, or the object is not asked at all.
  if (reader === null || reader.userId !== session.actorUserId) return notServed();
  // The reviewer reaches nothing. A reader with blocks is judged here only when the control plane names who they
  // blocked: the object drops the grants those people wrote (`grantView.js` `blockedGrantNames`).
  if (reader.reviewer) return notServed();
  const blocked = reader.blocked ?? null;
  if (reader.blocks && (blocked === null || blocked.length === 0)) return notServed();
  // An id that names no workspace is refused like any other, and no object is opened (and so made) for it.
  if (reader.workspace !== true) return unavailable();

  const client = workspaceClient(deps.env, locator.workspaceId);
  if (client === null) return notServed();
  let answer;
  try {
    answer = await client.grants.view({
      userId: reader.userId,
      emails: reader.emails,
      blocked: reader.blocks ? blocked : [],
      ...(locator.noteId !== undefined ? { noteId: locator.noteId } : { path: locator.path }),
      list,
    });
  } catch {
    return json({ error: "unavailable" }, 503);
  }
  if (answer?.served !== true) return notServed();
  if (answer.view === null || typeof answer.view !== "object") return unavailable();
  return { client, view: answer.view };
}

/** `POST /grants/read`: one granted Markdown note's text, and whether this reader may save it. */
export async function handleGrantRead(request, session, deps) {
  const found = await grantViewFor(request, session, deps, { list: false });
  if (found instanceof Response) return found;
  const { client, view } = found;
  if (view.kind !== "file") return unavailable();
  // The person's Tex history file and every other non-Markdown file stay with the control plane's read.
  if (!isNotePath(view.path) || typeof view.noteId !== "string") return notServed();

  let answer;
  try {
    answer = await client.read({ ids: [view.noteId], scope: "team", groups: view.names, audience: "guest" });
  } catch {
    return json({ error: "unavailable" }, 503);
  }
  if (answer?.behind === true) return notServed();
  const note = Array.isArray(answer?.notes) ? answer.notes[0] : null;
  // A note kept outside this object (a Tex note) is the control plane's to read.
  if (note && typeof note.elsewhere === "string") return notServed();
  // Moved or gone since the grant was judged: refused like any other, never served at another path.
  if (!note || note.found !== true || note.path !== view.path || typeof note.text !== "string") return unavailable();

  const encrypted = isEncryptedNote(note.text);
  const editable = view.mayEdit === true && !encrypted;
  // A reader who cannot save sees no comment threads; one who can keeps them, since a save writes the whole text back.
  const text = editable ? note.text : comments.stripComments(note.text);
  return json({ path: view.path, text, editable, etag: editable && typeof note.etag === "string" ? note.etag : null });
}

/** `POST /grants/list`: what this reader may see inside one granted folder. */
export async function handleGrantList(request, session, deps) {
  const found = await grantViewFor(request, session, deps, { list: true });
  if (found instanceof Response) return found;
  const { view } = found;
  if (view.kind !== "folder" || !Array.isArray(view.entries)) return unavailable();
  const entries = view.entries
    .filter((entry) => entry && typeof entry.path === "string" && typeof entry.name === "string" && (entry.kind === "file" || entry.kind === "folder"))
    .map((entry) => ({ path: entry.path, name: entry.name, kind: entry.kind }));
  return json({ path: view.path, entries });
}

/** One of the two routes, by path. */
export async function handleGrantRoute(request, path, session, deps) {
  return path === GRANT_LIST_PATH ? await handleGrantList(request, session, deps) : await handleGrantRead(request, session, deps);
}
