/**
 * `POST /files/app-action`: a read an installed app declares for its own screens (`agent` in its manifest,
 * `packages/sdk/app.js`). Under `/files/`, a first segment no workspace can be called; the app addresses it as
 * `/@<slug>/files/app-action`. Body: `{workspaceId, app, action, args}`. The answer is the read's own JSON.
 *
 * - **The Context app only** (`context_console`): an agent makes the tool call the action names for the same answer.
 * - **Reads only.** A tool is never reached here, and a read gets the store a tool that reads gets, which refuses to
 *   save, delete or copy a note (`apps/budget.js`).
 * - **The session's own workspace only**, checked before anything is asked of an object. What the reader may see is
 *   the store's to judge, as it is for a tool.
 * - **Refused while the app is off**, by the app's own switch and not the one for its tools.
 */

import { runAppRead } from "../apps/run.js";
import { appSwitches } from "../apps/switch.js";
import { appRead } from "../apps/tools.js";
import { validateArguments } from "../toolArguments.js";
import { json } from "./responses.js";

export const APP_ACTION_PATH = "/files/app-action";

/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
const CONSOLE_CLIENT_ID = "context_console";
const MAX_BODY_BYTES = 4096;
const KEYS = ["workspaceId", "app", "action", "args"];

async function readBody(request) {
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > MAX_BODY_BYTES) return null;
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
    if (Object.keys(body).some((key) => !KEYS.includes(key))) return null;
    return KEYS.slice(0, 3).every((key) => typeof body[key] === "string" && body[key] !== "" && body[key].length <= 128) ? body : null;
  } catch {
    return null;
  }
}

/** `(request, store, session, path, env)`, an app route (`appRoutes.js`). */
export async function handleAppAction(request, store, session) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (session?.actorClientId !== CONSOLE_CLIENT_ID) return json({ error: "forbidden", error_description: "Only the Context app asks this; an agent uses its tools." }, 403);
  const body = await readBody(request);
  if (body === null) return json({ error: "invalid_request" }, 400);
  // Checked before anything is read: a call filed under one workspace never reaches another's object.
  if (body.workspaceId !== session.workspaceId) return json({ error: "wrong_workspace" }, 409);
  const read = appRead(body.app, body.action);
  if (read === null) return json({ error: "unknown_action" }, 404);
  const problem = validateArguments(read.schema(), body.args ?? {});
  if (problem) return json({ error: "invalid_request", error_description: problem }, 400);
  if (!(await appSwitches(store)({ id: read.app })())) return json({ error: "app_off" }, 403);
  const answer = await runAppRead(read, { store, args: body.args ?? {} });
  return answer === null ? json({ error: "app_limit" }, 429) : json(answer);
}
