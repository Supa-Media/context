/**
 * `POST /files/phones`: the app's own calls about alerts on this phone (SUPA-376,
 * `docs/decisions/communications/phone-alerts.md`).
 *
 *   { save: address, platform: "ios" }   → { saved }     this phone gets alerts for whoever is signed in on it
 *   { remove: address }                  → { removed }   it stops
 *   { state: address }                   → { saved }     whether it does now, for the Settings row
 *   { open: id }                         → { opens: { slug, noteId, thread, kind, path } | null }   where a tapped alert goes
 *
 * Whose phone it is comes from the token alone: the person's object finds the sign-in behind it (`personPhones.js`).
 * `open` names a note's path only after the workspace's own object has judged this reader may see the note; anything
 * else, and anything missing, is the same `null`.
 */

import { sha256Hex } from "../controlPlane/client.js";
import { flagOn } from "../flags.js";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ, sessionForContext } from "../session.js";
import { parseToken } from "../workspaceStore/access.js";
import { workspaceClient } from "../workspaceStore/api.js";
import { CONSOLE_CLIENT_ID } from "../workspaceStore/personRows.js";
import { PHONE_ALERTS_FLAG } from "../workspaceStore/phoneSend.js";

export const PHONES_PATH = "/files/phones";
const MAX_BODY_BYTES = 1024;
const ACTS = Object.freeze({ save: ["save", "platform"], remove: ["remove"], state: ["state"], open: ["open"] });

/** `{act, value, platform?}`, or null for any other body. */
async function askOf(request) {
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_BODY_BYTES) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
    const act = Object.keys(ACTS).find((name) => Object.hasOwn(body, name));
    if (act === undefined || typeof body[act] !== "string" || !Object.keys(body).every((key) => ACTS[act].includes(key))) return null;
    return { act, value: body[act], platform: body.platform };
  } catch {
    return null;
  }
}

/** The note's path as this reader may see it now, or null. */
async function pathFor(opens, session, client) {
  const entry = session.workspaces?.find?.((each) => each.workspaceId === opens.workspaceId);
  const store = client(opens.workspaceId);
  if (entry === undefined || store === null) return null;
  // Read as this session reads that workspace, its role and names there and not those of the one it came in on.
  const there = sessionForContext(session, `@${entry.slug}`);
  const answer = await store.rows.resolve({ noteIds: [opens.noteId], scope: there.scope, groups: there.grantedGroups, audience: "member", userId: session.actorUserId });
  const row = answer?.rows?.[0];
  return row?.found === true && typeof row.path === "string" ? row.path : null;
}

export async function handlePhones(request, session, { env, client = (workspaceId) => workspaceClient(env, workspaceId) }) {
  const answer = (body, status = 200) => json(body, status, { "Cache-Control": "no-store" });
  if (!hasScope(session, SCOPE_READ) || session.actorClientId !== CONSOLE_CLIENT_ID || session.helper !== undefined) return answer({ error: "forbidden" }, 403);
  const asked = await askOf(request);
  if (asked === null) return answer({ error: "invalid_request" }, 400);
  // Turning off always works; the rest is for people the feature is on for.
  if (asked.act !== "remove" && !flagOn(session, PHONE_ALERTS_FLAG)) return answer({ error: "not_on" }, 409);
  const named = parseToken(session.accessToken);
  const phones = named?.format === "object" && named.kind === "access" ? client(named.personalWorkspaceId)?.access?.phones : null;
  if (!phones) return answer({ error: "not_on" }, 409);
  const tokenHash = await sha256Hex(session.accessToken);
  try {
    if (asked.act === "save") return answer(await phones.save({ tokenHash, address: asked.value, platform: asked.platform }));
    if (asked.act === "remove") return answer(await phones.remove({ tokenHash, address: asked.value }));
    if (asked.act === "state") return answer(await phones.state({ tokenHash, address: asked.value }));
    const { opens } = await phones.open({ tokenHash, alert: asked.value });
    const path = opens === null ? null : await pathFor(opens, session, client);
    return answer({ opens: path === null ? null : { slug: opens.slug, noteId: opens.noteId, thread: opens.thread, kind: opens.kind, path } });
  } catch (error) {
    // A malformed address or id is the caller's; anything else is worth asking again. The address is never logged.
    return error?.name === "TexObjectRefused" ? answer({ error: "invalid_request" }, 400) : answer({ error: "unavailable" }, 503);
  }
}
