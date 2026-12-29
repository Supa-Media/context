/**
 * `POST /files/org-live`: the app's live office asking who holds each position, what each owes, whether each bot is
 * there and what mail moved between positions lately (Supa HQ office, Dev2, 2026-12-16). Read from the workspace
 * object (`workspaceStore/orgLive.js`) at this session's own clearance (`store/objectBots.js`): an obligation or a
 * line in a note the session cannot open is not counted. Under `/files/`, a first segment no workspace can be called;
 * the app addresses it as `/@<slug>/files/org-live`.
 *
 * Body: `{workspaceId}`. The answer is `{served: true, at, chartVersion, positions, bots, mail}`, or `{served: false}`
 * where the workspace's notes are not yet in their object. With `from` and `to` (epoch ms, at most 48 hours apart,
 * inside the last 30 days) it is a replay instead: `{served: true, replay: {from, to, chartVersion, positions, bots,
 * events, truncated}}` (`orgLive.js` `orgReplay`), and a window outside those bounds is a 400. Position ids, handles, counts and times only: never a
 * message's words or a note's path.
 *
 * - **The Context app only** (`context_console`).
 * - **The session's own workspace only**, checked before anything is asked of an object.
 */

import { json } from "./responses.js";
import { replayWindowOk } from "../workspaceStore/orgLive.js";

export const ORG_LIVE_PATH = "/files/org-live";

/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
const CONSOLE_CLIENT_ID = "context_console";
const MAX_BODY_BYTES = 512;

async function readBody(request) {
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_BODY_BYTES) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
    if (Object.keys(body).some((key) => !["workspaceId", "from", "to"].includes(key))) return null;
    if ((body.from === undefined) !== (body.to === undefined)) return null;
    if (body.from !== undefined && !replayWindowOk(body.from, body.to, Date.now())) return null;
    return typeof body.workspaceId === "string" && body.workspaceId !== "" && body.workspaceId.length <= 128 ? body : null;
  } catch {
    return null;
  }
}

/** `(request, store, session, path, env)`, an app route (`appRoutes.js`). */
export async function handleOrgLive(request, store, session) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (session?.actorClientId !== CONSOLE_CLIENT_ID) return json({ error: "forbidden" }, 403);
  const body = await readBody(request);
  if (body === null) return json({ error: "invalid_request" }, 400);
  // Checked before anything is read: a call filed under one workspace never reaches another's object.
  if (body.workspaceId !== session.workspaceId) return json({ error: "wrong_workspace" }, 409);
  if (typeof store?.objectBots?.orgLive !== "function") return json({ served: false });
  if (body.from !== undefined) {
    const answer = await store.objectBots.orgLive({ from: body.from, to: body.to });
    if (answer === null) return json({ served: false });
    if (!answer.replay) return json({ error: "invalid_request" }, 400);
    const { from, to, chartVersion = null, positions = [], bots = [], events = [], truncated = false } = answer.replay;
    return json({ served: true, replay: { from, to, chartVersion, positions, bots, events, truncated } }, 200, { "Cache-Control": "no-store" });
  }
  const live = await store.objectBots.orgLive();
  if (live === null) return json({ served: false });
  return json({ served: true, at: live.at, chartVersion: live.chartVersion ?? null, spending: live.spending ?? null, positions: live.positions ?? [], bots: live.bots ?? [], mail: live.mail ?? [] }, 200, { "Cache-Control": "no-store" });
}
