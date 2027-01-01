/**
 * `POST /files/visibility`: the app changing who can see one note or folder, decided and committed by the workspace's
 * object (`workspaceStore/sharingWrite.js`). Nothing else can make the change: the access rows live in the object, and
 * the control plane keeps no copy of them.
 *
 * The body is one of two:
 * - `{path, kind?, visibility, members?, accounts?}`: a tier. A note, a sheet or the person's own history file, or with
 *   `kind: "folder"` a folder; `members` goes with `private`, `accounts` with `team`.
 * - `{path, kind?, grantees, base?, expectedRow?}`: the share dialog's whole list. Any file may have
 *   one. A name the object has to ask about (`RESOLVE`) is asked of the control plane, which holds the accounts, once.
 *
 * The owner only, from the app only. The actor the object sees is the session's (its role, user id and client), never
 * anything in the body.
 */

import { json } from "../http/responses.js";
import { hasScope, SCOPE_WRITE } from "../session.js";
import { originalsSaid } from "../notes/originalsTold.js";
import { normalizePath } from "../notes/paths.js";
import { isPlumbing } from "../privacy/engine.js";
import { takesExactOverride } from "../../../../packages/shared/src/fileKinds.cjs";
import { isAccessRowFingerprint } from "../../../../packages/shared/src/accessRowFingerprint.cjs";

export const NOTE_VISIBILITY_PATH = "/files/visibility";

/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
const CONSOLE_CLIENT_ID = "context_console";
/** The one tracked file that is not a note but takes its own visibility: a person's own chat with Tex, read only. */
const LEDGER_PATH = "tex/history.ledger.json";

/** A list of 100 people, each with an address of the longest kind, fits. */
const MAX_BODY_BYTES = 64 * 1024;
const MAX_TEXT = 1024;
const TIER_KEYS = new Set(["path", "kind", "visibility", "members", "accounts"]);
const LIST_KEYS = new Set(["path", "kind", "grantees", "base", "expectedRow"]);

const text = (value) => typeof value === "string" && value !== "" && value.length <= MAX_TEXT && !value.includes("\0");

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

/** The body's own fields, checked, or null. Unknown keys are refused, so nothing rides along. */
function parse(body) {
  const listed = body.grantees !== undefined;
  if (Object.keys(body).some((key) => !(listed ? LIST_KEYS : TIER_KEYS).has(key))) return null;
  const path = text(body.path) ? normalizePath(body.path) : null;
  if (!path) return null;
  if (body.kind !== undefined && body.kind !== "file" && body.kind !== "folder") return null;
  const kind = body.kind ?? "file";
  if (listed) {
    if (!Array.isArray(body.grantees) || body.grantees.some((entry) => entry === null || typeof entry !== "object")) return null;
    if (body.base !== undefined && body.base !== "private" && body.base !== "team" && body.base !== "inherit") return null;
    if (body.expectedRow !== undefined && !isAccessRowFingerprint(body.expectedRow)) return null;
    const { grantees, base, expectedRow } = body;
    return { path, kind, grantees, base, expectedRow };
  }
  if (body.visibility !== "private" && body.visibility !== "team") return null;
  if (body.members !== undefined && typeof body.members !== "boolean") return null;
  if (body.accounts !== undefined && typeof body.accounts !== "boolean") return null;
  return { path, kind, visibility: body.visibility, ...(body.members === true ? { members: true } : {}), ...(body.accounts === true ? { accounts: true } : {}) };
}

/** Members go with private, accounts with team, never both. */
const combinationRefused = ({ visibility, members, accounts }) =>
  (members && accounts) || (members && visibility !== "private") || (accounts && visibility !== "team");

/** A tier is a note's own, or a folder's: a picture follows its folder. A list may be on any file. */
function pathRefused({ path, kind, grantees }) {
  if (isPlumbing(path)) return true;
  return kind === "file" && grantees === undefined && !takesExactOverride(path) && path !== LEDGER_PATH;
}

/** The object's refusals the app has words for, by status. Anything else is `unavailable`: nothing was changed. */
const REFUSED = { FORBIDDEN: 403, NOT_FOUND: 404, GRANTEE_NOT_FOUND: 422, INVALID: 400, CONFLICT: 409 };

/**
 * One change asked of the object, and asked again with the names it could not place once the control plane has said who
 * they are. A control plane that does not answer leaves nothing written.
 */
async function decide(write, change, resolveHandles) {
  const answer = await write.sharing(change);
  if (answer?.code !== "RESOLVE") return answer;
  const asked = typeof resolveHandles === "function" ? await resolveHandles(answer.handles ?? [], answer.users ?? []) : null;
  if (asked?.ok !== true || !Array.isArray(asked.resolved)) return null;
  return await write.sharing({ ...change, resolved: asked.resolved });
}

/**
 * Serves one change for `session` on `store`, the request's own store (`objectReading` names the workspace's object).
 * `route.js` has checked the origin; the checks here are repeated so this is safe on its own.
 */
export async function handleNoteVisibility(request, store, session) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (session?.actorClientId !== CONSOLE_CLIENT_ID) return json({ error: "forbidden" }, 403);
  if (!hasScope(session, SCOPE_WRITE) || session.role !== "owner" || !session.actorUserId) return json({ error: "forbidden" }, 403);
  const body = await readBody(request);
  if (body === null) return json({ error: "invalid_request" }, 400);
  const asked = parse(body);
  if (asked === null) return json({ error: "invalid_request" }, 400);
  if (combinationRefused(asked)) return json({ error: "invalid" }, 400);
  if (pathRefused(asked)) return json({ error: "path_invalid" }, 400);

  const reading = store?.objectReading ?? null;
  const write = reading?.home === "object" && reading.behind !== true ? reading.client?.write : null;
  if (typeof write?.sharing !== "function") return json({ error: "unavailable" }, 503);

  const actor = { role: session.role, userId: session.actorUserId, clientId: session.actorClientId };
  let answer;
  try {
    answer = await decide(write, { ...asked, ...(session.workspaceKind ? { workspaceKind: session.workspaceKind } : {}), actor }, store.resolveHandles);
  } catch {
    return json({ error: "unavailable" }, 503);
  }
  if (answer?.ok === true) {
    const said = await originalsSaid(store, session);
    if (asked.grantees !== undefined) return json({ kind: "sharing", path: answer.path, version: answer.version, ...said });
    const { path, visibility, inherited, exception } = answer;
    return json({ kind: "visibility", path, visibility, inherited, exception, ...said });
  }
  if (Object.hasOwn(REFUSED, answer?.code ?? "")) return json({ error: answer.code.toLowerCase() }, REFUSED[answer.code]);
  console.log(JSON.stringify({ event: "sharing_not_decided", workspaceId: session.workspaceId, code: answer?.code ?? null }));
  return json({ error: "unavailable" }, 503);
}
