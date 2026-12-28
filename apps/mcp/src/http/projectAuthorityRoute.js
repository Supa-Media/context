import { chart as organizationChart } from "../../../../packages/sdk/chart.js";
import { json } from "./responses.js";
import { actorFor } from "../context/identity.js";
import { authoritySchema } from "../tools/schemas/projectAuthority.js";
import { validateArguments } from "../toolArguments.js";
import {
  authorityPreviewEnabled,
  mayCallProjectAuthority,
  runProjectAuthority,
} from "../tools/projectAuthority.js";

export const PROJECT_AUTHORITY_PATH = organizationChart.path;
const MAX_BODY_BYTES = 64 * 1024;

async function bodyOf(request) {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return null;
  try {
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MAX_BODY_BYTES) return null;
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    return body;
  } catch {
    return null;
  }
}

export async function handleProjectAuthority(request, store, session) {
  if (!authorityPreviewEnabled(store)) return json({ error: "not_found" }, 404);
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (session?.actorClientId !== "context_console") return json({ error: "forbidden" }, 403);
  const body = await bodyOf(request);
  if (!body) return json({ error: "invalid_request" }, 400);
  const { workspaceId, ...args } = body;
  if (typeof workspaceId !== "string" || !workspaceId || workspaceId.length > 128) {
    return json({ error: "invalid_request" }, 400);
  }
  if (workspaceId !== session.workspaceId) return json({ error: "wrong_workspace" }, 409);
  if (!mayCallProjectAuthority(session, args)) return json({ error: "forbidden" }, 403);
  if (validateArguments(authoritySchema, args)) return json({ error: "invalid_request" }, 400);
  try {
    store.actor = actorFor(session);
    return json(await runProjectAuthority(session, store, args), 200, { "Cache-Control": "no-store" });
  } catch {
    return json({ error: "authority_unavailable" }, 400);
  }
}
