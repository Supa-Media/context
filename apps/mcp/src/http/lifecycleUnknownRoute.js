/**
 * `POST /files/lifecycle-unknown`: the app's project Status section asking which open lifecycle steps wait on a name
 * that reaches no inbox (@supa `projects/lifecycle-no-inbox-warning`, SUPA-201, Steve Jobs, 2026-12-09). The same list
 * `orient { about: "health" }` gives an agent under "Lifecycle steps nobody receives" (`orient/tool.js`), read from
 * the workspace object (`projects/object/lifecycleAsks.js` `unknown`) at this session's own clearance
 * (`store/objectBots.js`): a sheet the session cannot open is left out. Under `/files/`, a first segment no workspace
 * can be called; the app addresses it as `/@<slug>/files/lifecycle-unknown`.
 *
 * Body: `{workspaceId, path?}`; `path` narrows the answer to one lifecycle sheet. The answer is
 * `{served: true, unknown: [{path, step, stepName, name}]}`, or `{served: false}` where the workspace's notes are not
 * yet in their object. Paths, step ids, step names and the names only: never a sheet's other words.
 *
 * - **The Context app only** (`context_console`): an agent reads the same through `orient { about: "health" }`.
 * - **The session's own workspace only**, checked before anything is asked of an object.
 */

import { json } from "./responses.js";

export const LIFECYCLE_UNKNOWN_PATH = "/files/lifecycle-unknown";

/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
const CONSOLE_CLIENT_ID = "context_console";
const MAX_BODY_BYTES = 1024;

async function readBody(request) {
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_BODY_BYTES) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
    if (Object.keys(body).some((key) => key !== "workspaceId" && key !== "path")) return null;
    if (body.path !== undefined && !(typeof body.path === "string" && body.path !== "" && body.path.length <= 512)) return null;
    return typeof body.workspaceId === "string" && body.workspaceId !== "" && body.workspaceId.length <= 128 ? body : null;
  } catch {
    return null;
  }
}

/** `(request, store, session, path, env)`, an app route (`appRoutes.js`). */
export async function handleLifecycleUnknown(request, store, session) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (session?.actorClientId !== CONSOLE_CLIENT_ID) return json({ error: "forbidden", error_description: "Only the Context app asks this; an agent reads it with orient { about: \"health\" }." }, 403);
  const body = await readBody(request);
  if (body === null) return json({ error: "invalid_request" }, 400);
  // Checked before anything is read: a call filed under one workspace never reaches another's object.
  if (body.workspaceId !== session.workspaceId) return json({ error: "wrong_workspace" }, 409);
  if (typeof store?.objectBots?.lifecycleUnknown !== "function") return json({ served: false });
  const found = await store.objectBots.lifecycleUnknown();
  const unknown = found
    .filter((each) => body.path === undefined || each.path === body.path)
    .map((each) => ({ path: each.path, step: each.step, stepName: each.stepName, name: each.name }));
  return json({ served: true, unknown });
}
