import { INDEX_ROWS, INDEX_BYTES } from "../../../../packages/sdk/workspaceIndex.js";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { canSee, isPlumbing } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";
import { workspaceIdPrefix } from "../lists/projectId.js";
import { objectReader } from "../store/objectLookup.js";
import { json } from "../http/responses.js";
import { indexSaid, checkLifecycles } from "./indexHealth.js";

const unavailable = () => json({ error: "index_unavailable" }, 503);
const tooLarge = () => json({ error: "index_too_large" }, 413);
const unserved = () => json({ error: "not_object" }, 409);

// The object performs selection and projection atomically. Recheck each
// returned path under the current gateway grant before releasing any bytes.
export async function serveIndex(store, session, key, mode) {
  const reader = objectReader(store?.objectReading ?? {});
  if (!reader?.client?.facts) return unserved();
  const { client, judged, settledBehind } = reader;
  const label = workspaceIdPrefix(store.actor?.workspaceSlug ?? session.workspaceSlug);
  const deadline = Date.now() + 20_000;
  const [privacy, answer] = await Promise.all([
    loadPrivacyState(store).catch(() => null),
    client.facts({ ask: "workspaceIndex", surface: "app", app: key.app, indexId: key.index,
      version: key.version, label, mode, ...judged }).catch(() => null),
  ]);
  if (!privacy || privacy.error || !answer) return unavailable();
  if (answer.error === "query_budget_exceeded") return json({ error: answer.error }, 429, { "Retry-After": "60" });
  if (answer.error === "project_list_too_large") return tooLarge();
  if (answer.error || settledBehind(answer)) return unavailable();
  if (answer.served !== true) return unserved();
  if (!Array.isArray(answer.notes) || answer.partial || answer.missing?.length || answer.complete === false || answer.nextCursor != null) return unavailable();
  if (answer.notes.length > INDEX_ROWS) return tooLarge();
  indexSaid(store, answer.index);
  const visible = path => typeof path === "string" && !isPlumbing(path) &&
    canSee(path, session.scope, privacy.rules, privacy.overrides, session.grantedGroups);
  const notes = [];
  const body = { kind: "noteIndex", ...key, complete: true, notes };
  const paths = new Set();
  const encoder = new TextEncoder();
  let bytes = encoder.encode(JSON.stringify(body)).length;
  for (const row of answer.notes) {
    if (!row || typeof row.path !== "string" || !isNotePath(row.path) || typeof row.props !== "string" || paths.has(row.path)) return unavailable();
    paths.add(row.path);
    if (!visible(row.path)) continue;
    const { path, props, noteId, updatedAt, lifecycle } = row;
    if (props.length > INDEX_BYTES || lifecycle?.text?.length > INDEX_BYTES) return tooLarge();
    const note = { path, props, ...(noteId ? { noteId } : {}), ...(Number.isFinite(updatedAt) ? { updatedAt } : {}),
      ...(visible(lifecycle?.path) ? { lifecycle } : {}) };
    bytes += encoder.encode(JSON.stringify(note)).length + (notes.length ? 1 : 0);
    if (bytes > INDEX_BYTES) return tooLarge();
    notes.push(note);
  }
  if (Array.isArray(answer.lifecycleCheck) && Date.now() < deadline) {
    await checkLifecycles(store, client, judged, answer.lifecycleCheck.slice(0, 2).filter(row => visible(row?.path)));
  }
  return json(body);
}
