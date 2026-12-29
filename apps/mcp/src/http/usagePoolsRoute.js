/**
 * `POST /files/usage-pools`: the Context app's client for the company's AI usage pools (SUPA-240). One operation on
 * `usage_pools` (`tools/usagePools.js`) through the same tool door an agent uses (`callToolForSession`), so the flag,
 * Finance's authority and argument checks are the same on both paths. The app has no screen for it yet; this route
 * backs the SDK client the console can call when that screen is built.
 */
import { json } from "./responses.js";
import { actorFor } from "../context/identity.js";
import { callToolForSession } from "../tools/session.js";
import { usagePoolsToolDefinitions } from "../tools/schemas/usagePools.js";
import { validateArguments } from "../toolArguments.js";

export const USAGE_POOLS_PATH = "/files/usage-pools";
const MAX_BODY_BYTES = 64 * 1024;

async function readBody(request) {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return null;
  try {
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MAX_BODY_BYTES) return null;
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
    return body;
  } catch {
    return null;
  }
}

export async function handleUsagePools(request, store, session) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (session?.actorClientId !== "context_console") return json({ error: "forbidden" }, 403);
  const body = await readBody(request);
  if (body === null) return json({ error: "invalid_request" }, 400);
  const { workspaceId, action, ...args } = body;
  if (typeof workspaceId !== "string" || !workspaceId || workspaceId.length > 128) return json({ error: "invalid_request" }, 400);
  if (workspaceId !== session.workspaceId) return json({ error: "wrong_workspace" }, 409);
  if (typeof action !== "string") return json({ error: "invalid_request" }, 400);
  const argsWithOp = { ...args, op: action };
  if (validateArguments(usagePoolsToolDefinitions()[0].inputSchema, argsWithOp)) return json({ error: "invalid_request" }, 400);
  try {
    store.actor = actorFor(session);
    const result = await callToolForSession({ name: "usage_pools", arguments: argsWithOp }, store, session);
    const text = (result?.content ?? []).map((part) => part?.text ?? "").join("");
    if (result?.isError) return json({ error: text || "refused" }, 400);
    return json({ ok: true, result: text }, 200, { "Cache-Control": "no-store" });
  } catch {
    return json({ error: "usage_pools_unavailable" }, 400);
  }
}
