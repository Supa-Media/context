/**
 * `POST /tex/staff-data` and `POST /tex/feedback-sharing`: the staff console's Tex figures and Settings → Feedback,
 * asked of Tex's own Worker (the Tex/Context split, 2026-11-30; `packages/shared/src/texContract/staffData.cjs`).
 *
 * Tex's figures and each person's yes to sharing finished conversations are Tex's data, so Tex's Worker answers them
 * over the gateway's `TEXTING` binding (`TexRoutines.staffData`, `TexRoutines.feedbackSharing`). The gateway decides
 * nothing about who is staff:
 *
 *   - staff data: the bearer is the person's own control-plane sign-in token, read strictly (`bearerOf`) and handed
 *     on untouched with the call (`staffDataRequest`). Tex's Worker asks the control plane whether that sign-in is
 *     staff and answers only when it is. Matched before any workspace or grant is read, because the bearer is not a
 *     grant: the gateway never looks it up and never logs it.
 *   - Feedback switch: the console's own grant (`context_console`). Tex is handed the grant's person and `share`
 *     alone (`sharingRequest`); nothing in the body names a person.
 *
 * Answers are the contract's `{ status: "ok", data }` / `{ status: "refused" }` / `{ status: "unavailable" }`, as
 * JSON with the gateway's open CORS header: 200, 403 or 503.
 */

import { FEEDBACK_SHARING_PATH, STAFF_DATA_PATH, bearerOf, sharingRequest, staffDataRequest } from "../../../../packages/shared/src/texContract/staffData.cjs";
import { LINE_ROUTES_PATH, lineRouteRequest } from "../../../../packages/shared/src/texContract/lineRoutes.cjs";
import { json } from "./responses.js";

export { FEEDBACK_SHARING_PATH, LINE_ROUTES_PATH, STAFF_DATA_PATH };

/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
const CONSOLE_CLIENT_ID = "context_console";
/** A staff call or a switch is a few bytes. */
const MAX_BODY_BYTES = 4 * 1024;

/** Tex's Worker over the gateway's `TEXTING` binding, when it has `method`; null without it. */
export function texWorkerFor(env, method) {
  return typeof env?.TEXTING?.[method] === "function" ? env.TEXTING : null;
}

async function bodyOf(request) {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return undefined;
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const refused = () => json({ status: "refused" }, 403);
const unavailable = () => json({ status: "unavailable" }, 503);

/** Tex's answer passed back only when it is one of the contract's shapes. */
function answered(answer) {
  if (answer === null || typeof answer !== "object") return unavailable();
  if (answer.status === "ok" && answer.data !== null && typeof answer.data === "object") return json({ status: "ok", data: answer.data }, 200);
  if (answer.status === "refused") return refused();
  return unavailable();
}

async function ask(tex, method, call, event) {
  try {
    return answered(await tex[method](call));
  } catch (error) {
    console.log(JSON.stringify({ event, outcome: "unreachable", error: String(error?.name ?? "error").slice(0, 40) }));
    return unavailable();
  }
}

/** `POST /tex/staff-data`. `deps.texting` replaces the Worker in tests. */
export async function handleTexStaffData(request, env, deps = {}) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const token = bearerOf(request.headers.get("authorization"));
  if (token === null) return refused();
  const call = staffDataRequest(await bodyOf(request));
  if (call === null) return json({ error: "invalid_request" }, 400);
  const tex = deps.texting !== undefined ? deps.texting : texWorkerFor(env, "staffData");
  if (tex === null) return unavailable();
  return ask(tex, "staffData", { ...call, token }, "tex_staff_data");
}

/** `POST /tex/feedback-sharing`, on a resolved session. `deps.texting` replaces the Worker in tests. */
export async function handleFeedbackSharing(request, env, session, deps = {}) {
  if (session?.actorClientId !== CONSOLE_CLIENT_ID || typeof session.actorUserId !== "string" || session.actorUserId === "") return refused();
  const call = sharingRequest(await bodyOf(request));
  if (call === null) return json({ error: "invalid_request" }, 400);
  const tex = deps.texting !== undefined ? deps.texting : texWorkerFor(env, "feedbackSharing");
  if (tex === null) return unavailable();
  return ask(tex, "feedbackSharing", { ...call, userId: session.actorUserId }, "tex_feedback_sharing");
}

/**
 * `POST /tex/line-routes`: staff switching one Tex chat between production and staging from the console's People page
 * (`packages/shared/src/texContract/lineRoutes.cjs`). The same door as staff data: the sign-in bearer handed on
 * untouched, the call read strictly (`lineRouteRequest`), and Tex's Worker decides who is staff and records them.
 * `deps.texting` replaces the Worker in tests.
 */
export async function handleTexLineRoutes(request, env, deps = {}) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const token = bearerOf(request.headers.get("authorization"));
  if (token === null) return refused();
  const call = lineRouteRequest(await bodyOf(request));
  if (call === null) return json({ error: "invalid_request" }, 400);
  const tex = deps.texting !== undefined ? deps.texting : texWorkerFor(env, "lineRoutes");
  if (tex === null) return unavailable();
  return ask(tex, "lineRoutes", { ...call, token }, "tex_line_routes");
}
