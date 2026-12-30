// Workspace indexes are registered, versioned readers, never client-supplied
// field scans. Only a complete, matching snapshot can replace a cached view.
export const INDEX_ROWS = 2000;
export const INDEX_BYTES = 3 * 1024 * 1024;
export const INDEX_PATH = "/files/index";
// Measure the envelope and one row at a time. Never allocate a second
// complete JSON snapshot just to reject it.
function checkSize(value) {
  if (value.notes.length > INDEX_ROWS) throw new Error("query_budget_exceeded");
  let remaining = INDEX_BYTES - Math.max(0, value.notes.length - 1);
  const encoder = new TextEncoder();
  function charge(item) {
    const json = JSON.stringify(item);
    if (json.length > remaining || (remaining -= encoder.encode(json).length) < 0) {
      throw new Error("query_budget_exceeded");
    }
  }
  charge({ ...value, notes: [] });
  for (const note of value.notes) charge(note);
}

export function workspaceIndex(app, id) {
  const index = app.indexes.find(entry => entry.id === id && entry.scope === "workspace");
  if (!index || !app.permissions.includes("notes.read")) throw new TypeError("Unknown workspace index");
  const request = Object.freeze({ app: app.id, index: id, version: index.version });
  return Object.freeze({
    request,
    async read(send) {
      const reply = await send(INDEX_PATH, request);
      if (!reply || reply.status === 409 && reply.body?.error === "not_object") return null;
      if (reply.status === 403 || reply.status === 401) throw new Error("folder_query_refused");
      if (reply.status === 429 || reply.status === 413) throw new Error("query_budget_exceeded");
      const value = reply.body;
      if (reply.status !== 200 || value?.kind !== "noteIndex" || value.complete !== true ||
          value.partial === true || value.missing?.length || value.nextCursor != null || value.error !== undefined ||
          value.app !== request.app || value.index !== id || value.version !== request.version ||
          !Array.isArray(value.notes)) throw new Error("index_unavailable");
      checkSize(value);
      return value.notes;
    },
  });
}
