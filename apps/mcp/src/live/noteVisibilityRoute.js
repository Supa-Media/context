/**
 * `POST /files/visibility`: the app changing one note's visibility (private or team, or members), decided and
 * committed by the note's workspace object (`workspaceStore/noteVisibility.js`), with Convex mirrored behind it. It
 * keeps the rules of the control plane's `files.setNoteVisibility` (`apps/convex/functions/lib/filesFns/visibility.ts`):
 * the owner only, a note (not a folder or a picture) only, and `members` only with `private`, `accounts` only with
 * `team` (`refuseMembersWithout`).
 *
 * The object answers what it decides exactly as Convex does; anything else (an accounts grant, a pinned workspace
 * beyond plain private, a chat home, a change already so, a note with no row here) answers 409 `not_object`, and the
 * app calls the control plane's action as before. Only a workspace whose notes live in its object (`home: object`, not
 * behind) is served here, and only with the `notes.app-visibility-in-objects` flag on for the person.
 *
 * The actor the object sees is the session's (its role, user id and client), never anything in the body: the body
 * names the note, the visibility and the two flags, and nothing else.
 */

import { json } from "../http/responses.js";
import { flagOn } from "../flags.js";
import { hasScope, SCOPE_WRITE } from "../session.js";
import { originalsSaid } from "../notes/originalsTold.js";
import { normalizePath } from "../notes/paths.js";
import { takesExactOverride } from "../../../../packages/shared/src/fileKinds.cjs";

export const NOTE_VISIBILITY_PATH = "/files/visibility";

/** The flag that turns this route on for a person (`packages/shared/src/texShared/flags.cjs`). */
export const NOTE_VISIBILITY_FLAG = "notes.app-visibility-in-objects";

/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
const CONSOLE_CLIENT_ID = "context_console";
/** The one tracked file that is not a note but takes its own visibility, as Convex's `takesOwnVisibility` allows. */
const LEDGER_PATH = "tex/history.ledger.json";

const MAX_BODY_BYTES = 8 * 1024;
const MAX_TEXT = 1024;
const KEYS = new Set(["path", "visibility", "members", "accounts"]);

const text = (value) => typeof value === "string" && value !== "" && value.length <= MAX_TEXT && !value.includes("\0");

/** The object's answers the app reads as "ask the control plane" (409 `not_object`). */
const NOT_OBJECT = new Set(["DEFER", "NOT_READY", "NO_ROW", "UNKEYED"]);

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
  if (Object.keys(body).some((key) => !KEYS.has(key))) return null;
  const path = text(body.path) ? normalizePath(body.path) : null;
  if (!path) return null;
  if (body.visibility !== "private" && body.visibility !== "team") return null;
  if (body.members !== undefined && typeof body.members !== "boolean") return null;
  if (body.accounts !== undefined && typeof body.accounts !== "boolean") return null;
  return { path, visibility: body.visibility, members: body.members === true, accounts: body.accounts === true };
}

/** Convex's `refuseMembersWithout`: members go with private, accounts with team, never both. */
const combinationRefused = ({ visibility, members, accounts }) =>
  (members && accounts) || (members && visibility !== "private") || (accounts && visibility !== "team");

/**
 * Serves one visibility change for `session` on `store`, the request's own store (`objectReading` names the workspace's
 * object and its home). `route.js` has checked the origin; the checks here are repeated so this is safe on its own.
 */
export async function handleNoteVisibility(request, store, session) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (session?.actorClientId !== CONSOLE_CLIENT_ID) return json({ error: "forbidden" }, 403);
  if (!hasScope(session, SCOPE_WRITE)) return json({ error: "forbidden" }, 403);
  if (session.role !== "owner") return json({ error: "forbidden" }, 403);
  const body = await readBody(request);
  if (body === null) return json({ error: "invalid_request" }, 400);
  const asked = parse(body);
  if (asked === null) return json({ error: "invalid_request" }, 400);
  if (combinationRefused(asked)) return json({ error: "invalid" }, 400);
  if (!takesExactOverride(asked.path) && asked.path !== LEDGER_PATH) return json({ error: "path_invalid" }, 400);
  if (!flagOn(session, NOTE_VISIBILITY_FLAG)) return json({ error: "not_object" }, 409);

  const reading = store?.objectReading ?? null;
  if (reading === null || reading.client === null || reading.home !== "object" || reading.behind === true) {
    return json({ error: "not_object" }, 409);
  }
  const write = reading.client.write;
  if (typeof write?.noteVisibility !== "function") return json({ error: "not_object" }, 409);

  // The actor is the session's: the object judges the owner by it, and the audit names the user it came from.
  const actor = {
    role: session.role,
    ...(session.actorUserId ? { userId: session.actorUserId } : {}),
    clientId: session.actorClientId,
  };
  let answer;
  try {
    answer = await write.noteVisibility({
      path: asked.path,
      visibility: asked.visibility,
      ...(asked.members ? { members: true } : {}),
      ...(asked.accounts ? { accounts: true } : {}),
      actor,
    });
  } catch {
    return json({ error: "unavailable" }, 503);
  }
  if (answer?.ok === true) {
    return json({
      kind: "visibility",
      path: asked.path,
      visibility: answer.visibility,
      inherited: answer.inherited,
      exception: answer.exception,
      ...(await originalsSaid(store, session)),
    });
  }
  if (NOT_OBJECT.has(answer?.code)) return json({ error: "not_object" }, 409);
  if (answer?.code === "FORBIDDEN") return json({ error: "forbidden" }, 403);
  // Refused by the object's shape, or failed before it committed: nothing changed, and the app's fallback is correct.
  return json({ error: "unavailable" }, 503);
}
