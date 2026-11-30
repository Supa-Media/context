/**
 * `POST /agent/try`: the AI tab's Try it (decided by the owner, 2026-10-16). Context's side: who may ask, and the try
 * handed to Tex's own Worker (`docs/decisions/texting-assistant/tex-service.md`, "Try it"). The try itself (the setup
 * read, the read-only turn, the judge turn on the case's rules) is Tex's, in Tex's Worker, over the `TEXTING` binding
 * (`TexRoutines.tryIt`, Tex's `gateway/agent/tryIt.js`).
 *
 * Who may: only the console's own client (`context_console`), for a person who edits `@context-lc` (an owner or an
 * editor there, as this session says; the control plane decides again when the try starts, on the grant, through
 * `tex_model` purpose `try-it`). Nothing in the body names a person, a grant or a workspace.
 *
 * Tex's Worker is handed the person's own grant token, the one this request came with, the facts of their session and
 * the contexts it reaches (as data, the same list `/agent` lays on its store), and the request's body. Every call the
 * try makes comes back through Context's door on that token, signed in once for the run.
 *
 * What it changes: nothing, and Context's door holds that, not Tex's code. A console grant's tool calls over the
 * `TexMcp` binding only ever read (`texMcpReadOnly.js`): a write, in the person's own workspace or any other they
 * reach, is refused at the door whatever Tex's Worker sends.
 *
 * Answers what the route answered in-process: Tex's `{ status, body }` as JSON with the gateway's open CORS header.
 */

import { contextsFor, editsPinnedContext } from "../context/identity.js";
import { json } from "./responses.js";
import { sessionFacts } from "./noteRunDoor.js";

export const TRY_IT_PATH = "/agent/try";
/** The console's client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
const CONSOLE_CLIENT_ID = "context_console";
/** Under the `TexMcp` door's own cap: a try's chat so far and its rules are a few kilobytes. */
const MAX_BODY_BYTES = 4 * 1024 * 1024;
/** The statuses a try answers with (`tryIt.js`); anything else from the Worker is a try that did not answer. */
const STATUSES = new Set([200, 400, 403, 409, 429, 503]);

/** Tex's Worker over the gateway's `TEXTING` binding, when it answers a try; null without it. */
export function tryItWorker(env) {
  return typeof env?.TEXTING?.tryIt === "function" ? env.TEXTING : null;
}

/** The body as JSON, or undefined when it is not JSON (or too large to be a try). */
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

/** `POST /agent/try`. `deps.texting` replaces the Worker in tests. */
export async function handleTryItDoor(request, env, session, deps = {}) {
  if (session?.actorClientId !== CONSOLE_CLIENT_ID || !editsPinnedContext(session)) {
    return json({ error: "forbidden", error_description: "Try it is for the people who can edit @context-lc." }, 403);
  }
  const body = await bodyOf(request);
  if (body === undefined) return json({ error: "invalid_request", error_description: "Expected a JSON body." }, 400);
  const tex = deps.texting !== undefined ? deps.texting : tryItWorker(env);
  if (tex === null) return json({ error: "no_provider", error_description: "The assistant isn't available here yet." }, 409);
  const grantToken = typeof session.accessToken === "string" && session.accessToken !== "" ? session.accessToken : null;
  if (grantToken === null) return json({ error: "forbidden", error_description: "Try it is for the people who can edit @context-lc." }, 403);
  let answer;
  try {
    answer = await tex.tryIt({ grantToken, session: sessionFacts(session), contexts: contextsFor(session), body });
  } catch (error) {
    console.log(JSON.stringify({ event: "try_it", outcome: "unreachable", error: String(error?.name ?? "error").slice(0, 40) }));
    return json({ error: "model_unavailable" }, 503);
  }
  if (answer === null || typeof answer !== "object" || !STATUSES.has(answer.status) || answer.body === null || typeof answer.body !== "object") {
    return json({ error: "model_unavailable" }, 503);
  }
  return json(answer.body, answer.status);
}
