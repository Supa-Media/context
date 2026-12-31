// The wire carries just the installed index identity. Both gateway and
// object resolve the same immutable declaration from the bundled catalog.
import { INDEX_PATH } from "../../../../packages/sdk/workspaceIndex.js";
import { indexCatalog } from "./indexCatalog.js";
import { contextPluginById } from "../plugins/catalog.js";
import { pluginEnabled, readEnablement } from "../plugins/enablement.js";
import { serveIndex } from "../live/workspaceIndexRoute.js";
import { readBoundedRequestBytes } from "../live/collaborationHttp.js";
import { json } from "../http/responses.js";
import { hasScope, SCOPE_READ } from "../session.js";

export { INDEX_PATH };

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
  const entry = indexCatalog.find(app, index);
  if (!entry) return json({ error: "unknown_index" }, 404);
  if (version !== entry.version) return json({ error: "index_version_mismatch" }, 409);
  const settings = await readEnablement(store);
  if (settings.error) return json({ error: "settings_unavailable" }, 503);
  if (!pluginEnabled(contextPluginById("context-app-" + app), settings.decisions)) {
    return json({ error: "app_disabled" }, 403);
  }
  return serveIndex(store, session, { app, index, version }, env?.CONTEXT_PROJECT_INDEX);
}
