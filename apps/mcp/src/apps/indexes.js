// The request can only name a versioned index with a reviewed implementation.
// The registered reader owns visibility checks and DB admission in the object.
import { INDEX_PATH } from "../../../../packages/sdk/workspaceIndex.js";
import { bundledApps } from "./catalog.js";
import { contextPluginById } from "../plugins/catalog.js";
import { pluginEnabled, readEnablement } from "../plugins/enablement.js";
import { projectIndexReaders } from "../projects/indexReaders.js";
import { readBoundedRequestBytes } from "../live/collaborationHttp.js";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ } from "../session.js";

export { INDEX_PATH };
const readers = new Map();
const implementations = new Map([["projects", projectIndexReaders]]);
for (const { manifest } of bundledApps) {
  for (const index of manifest.indexes) {
    if (index.scope !== "workspace") continue;
    const read = implementations.get(manifest.id)?.get(index.id);
    if (!read) throw new Error("Missing index reader " + index.id);
    readers.set(manifest.id + "/" + index.id, { index, read });
  }
}

export async function handleIndex(request, store, session, env) {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!hasScope(session, SCOPE_READ)) return json({ error: "forbidden" }, 403);
  let body;
  try {
    const bytes = await readBoundedRequestBytes(request, 1024);
    if (!bytes) return json({ error: "request_too_large" }, 413);
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return json({ error: "invalid_index" }, 400);
  }
  const { app, index, version } = body ?? {};
  if (typeof app !== "string" || typeof index !== "string" || app.includes("/") || index.includes("/") ||
      !Number.isSafeInteger(version) || Object.keys(body).length !== 3) return json({ error: "invalid_index" }, 400);
  const entry = readers.get(app + "/" + index);
  if (!entry) return json({ error: "unknown_index" }, 404);
  if (version !== entry.index.version) return json({ error: "index_version_mismatch" }, 409);
  const settings = await readEnablement(store);
  if (settings.error) return json({ error: "settings_unavailable" }, 503);
  if (!pluginEnabled(contextPluginById("context-app-" + app), settings.decisions)) {
    return json({ error: "app_disabled" }, 403);
  }
  return entry.read(request, store, session, env, notes => ({
    kind: "noteIndex", app, index, version, complete: true, notes,
  }));
}
