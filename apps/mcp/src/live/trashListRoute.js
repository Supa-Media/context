/**
 * `POST /files/trash-list`: the console's Trash page, its list answered by the workspace's object (`workspaceStore/trashList.js`)
 * with no control plane on the way. Each
 * trashed thing the caller may see, soonest erased first, 200 at most with `more`, and the days it is kept.
 *
 * The object judges what each thing was, who moved it and whether the caller may see it. This route judges again,
 * with the rules the gateway holds, as `folderNotesRoute.js` does, so neither alone decides. The caller is judged
 * only by the session (its scope, its names and its person), never by anything in the body, and the body takes no
 * keys at all. Only a workspace whose notes live in its object, read by a member, is served here; anything else
 * answers 409 `not_object`, and the console asks the control plane as before.
 */

import { canSee } from "../privacy/engine.js";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ } from "../session.js";
import { loadPrivacyState } from "../privacy/state.js";
import { objectReader } from "../store/objectLookup.js";
import { LIST_MAX_ITEMS, rulesAsTrashed, TRASH_KEEP_DAYS } from "../workspaceStore/trashList.js";

export const TRASH_LIST_PATH = "/files/trash-list";
export { LIST_MAX_ITEMS };

const MAX_BODY_BYTES = 1024;
const TRASH_PREFIX = ".context/trash/";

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

/** `.context/trash/<stamp>` for a trash key under it, or null for any other key. */
function stampFolderOf(trash) {
  if (typeof trash !== "string" || !trash.startsWith(TRASH_PREFIX)) return null;
  const folder = trash.split("/").slice(0, 3).join("/");
  return folder.length > TRASH_PREFIX.length ? folder : null;
}

/** Serves the Trash list for `session` on `store` (the request's own store: its `objectReading` names the object). */
export async function handleTrashList(request, store, session) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!hasScope(session, SCOPE_READ)) return json({ error: "forbidden" }, 403);
  const body = await readBody(request);
  if (body === null || Object.keys(body).length > 0) return json({ error: "invalid_request" }, 400);

  const reader = objectReader(store?.objectReading ?? {});
  if (reader === null || typeof reader.client.trash?.list !== "function") return notServed();
  // The trash is the members' own: a guest is never shown one, so there is nothing to list for them.
  if (reader.judged.audience !== "member") return json({ kind: "trashList", items: [], more: false, keepDays: TRASH_KEEP_DAYS });
  const { client, judged, settledBehind } = reader;

  const [privacy, answer] = await Promise.all([loadPrivacyState(store), client.trash.list({ ...judged }).catch(() => null)]);
  if (privacy.error) return json({ error: "unavailable" }, 503);
  if (answer === null) return json({ error: "unavailable" }, 503);
  if (settledBehind(answer)) return notServed();
  if (answer?.served !== true || !Array.isArray(answer.items)) return notServed();

  const { rules, overrides } = privacy;
  const names = session.grantedGroups;
  const items = [];
  for (const item of answer.items) {
    const folder = stampFolderOf(item?.trash);
    if (folder === null || typeof item.path !== "string") continue;
    // Judged as it stood when trashed, and by this session: a note the gateway's rules hold back is dropped here.
    const as = rulesAsTrashed({ rules, overrides }, folder);
    if (!canSee(item.path, session.scope, as.rules, as.overrides, names)) continue;
    items.push({
      trash: item.trash,
      path: item.path,
      kind: item.kind,
      at: item.at,
      eraseAt: item.eraseAt,
      byYou: typeof item.by === "string" && item.by === session.actorUserId,
      byName: null,
      notes: item.notes,
    });
  }
  return json({ kind: "trashList", items, more: answer.more === true, keepDays: TRASH_KEEP_DAYS });
}
