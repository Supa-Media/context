/** What every `/agent/machine/*` route shares (`jobRoutes.js`, `nodeRoutes.js`): its answers, its call to the workspace object, and whose run a run is. */

import { json } from "../http/responses.js";
import { callTexStore } from "../texStore/wire.js";
import { workspaceStub } from "../workspaceStore/api.js";

export const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const RUN_ID = /^run_[0-9a-f]{24}$/;
/** A part never asks for longer than this; the object clamps to the machine's own longest run as well. */
export const MAX_PART_MS = 30 * 60 * 1000;

export const invalid = (detail) => json({ error: "invalid_request", error_description: detail }, 400);
export const refused = (code) => json({ ok: false, code });

export function mintRunId() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `run_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export async function bodyOf(request) {
  try {
    const body = await request.json();
    return body !== null && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

export async function call(env, workspaceId, op, fields) {
  const stub = workspaceStub(env, workspaceId);
  if (stub === null) return null;
  const response = await callTexStore(stub, op, {}, new TextEncoder().encode(JSON.stringify({ workspaceId, ...fields })));
  return await response.json();
}

/** A run of this person's, or null: another person's run reads as no run. */
export async function ownRun(env, session, workspaceId, runId, held = null) {
  // `held`: the reader's last version and how long it may wait for the next (`workspaceStore/runWait.js`); the
  // object checks whose run it is before it waits.
  const answer = await call(env, workspaceId, "ws.machine.run", { runId, ...(held === null ? {} : { seen: held.seen, waitMs: held.waitMs, askerId: session.actorUserId }) });
  if (answer?.ok !== true || answer.run?.askerId !== session.actorUserId) return null;
  return answer;
}

/** When a part asked for now ends, and the grant its runner is sent. */
export const partDeadline = (asked, at) => Math.min(Number.isSafeInteger(asked) ? asked : at + MAX_PART_MS, at + MAX_PART_MS);
export const grantFrame = (runGrant, deadline, origin) => ({ token: runGrant.accessToken, expiresAt: Math.min(runGrant.expiresAt, deadline), mcpUrl: `${origin.replace(/\/+$/, "")}/mcp` });
