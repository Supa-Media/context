// A declaration selects existing indexed candidates, then projects only the
// authorized rows in the same synchronous object request. No client SQL,
// per-note gateway calls or caller-selected fields.
import { INDEX_ROWS, INDEX_BYTES } from "../../../../packages/sdk/workspaceIndex.js";
import { matches } from "./noteMatches.js";
import { ReadLimit } from "./readLimit.js";

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function ordered(order) {
  const sign = order.direction === "desc" ? -1 : 1;
  return (a, b) => sign * compare(a[order.field] ?? 0, b[order.field] ?? 0) || compare(a.path, b.path);
}

function project(row, entry, declaration, index) {
  const data = JSON.parse(row.props);
  const { fields, where } = declaration;
  const properties = data?.properties;
  if (where.op === "workspaceId" ? String(properties?.id).trim() !== entry.id : !matches(properties, where)) {
    index.noted(row.key);
    throw new ReadLimit("retry_query");
  }
  // '*' is the same bounded note metadata as a folder listing. Named
  // projections cannot disclose headings, previews or unrelated properties.
  const props = fields[0] === "*" ? row.props : JSON.stringify({
    properties: Object.fromEntries(fields.filter(field => Object.hasOwn(properties, field)).map(field => [field, properties[field]])),
  });
  return {
    path: entry.path, ...(entry.noteId ? { noteId: entry.noteId } : {}),
    ...(Number.isFinite(entry.updatedAt) ? { updatedAt: entry.updatedAt } : {}),
    props, ...(entry.lifecycle ? { lifecycle: entry.lifecycle } : {}),
  };
}

/** `lists`: what a declaration needs beyond a property match (`../apps/objectFacts.js`). */
export function readWorkspaceIndex({ sql, catalog, index, lists, stale, parsed, read }) {
  return function workspaceIndex({ app, indexId, version, label, mode }, sees) {
    const declaration = catalog.find(app, indexId);
    if (!declaration) return { served: true, error: "unknown_index" };
    if (declaration.version !== version) return { served: true, error: "index_version_mismatch" };
    const { numbered, include } = lists;
    const adds = declaration.include;
    if ((declaration.where.op === "workspaceId" && !numbered) || adds.some(name => !Object.hasOwn(include, name))) return { served: true, error: "unknown_index" };
    let candidates;
    let health;
    let lifecycleCheck;
    if (declaration.where.op === "workspaceId") {
      const result = numbered({ label, index: mode ?? "serve", sheets: adds.includes("lifecycle") }, sees, true);
      candidates = result.projects;
      health = result.index;
      lifecycleCheck = result.lifecycleCheck;
    } else {
      const selected = index.selected(declaration.selector);
      if (selected === null) throw new ReadLimit("retry_query");
      candidates = selected.filter(row => sees(row.path));
      for (const name of adds) candidates = include[name](candidates, sees).projects;
    }
    if (candidates.length > INDEX_ROWS) throw new ReadLimit();
    candidates.sort(ordered(declaration.orderBy));
    const encoder = new TextEncoder();
    let remaining = INDEX_BYTES;
    const notes = [];
    for (let at = 0; at < candidates.length; at += 32) {
      const batch = candidates.slice(at, at + 32);
      // Selection already resolved the live winner of each path. No
      // intervening await can change it. Fetch just the approved keys.
      const rows = sql.exec(`SELECT o.key, o.size, o.etag, f.etag AS parsed, f.whole, f.place, f.props
        FROM json_each(?) p CROSS JOIN objects o ON o.key = p.value
        LEFT JOIN ws_facts f ON f.key = o.key ORDER BY p.key`, JSON.stringify(batch.map(entry => entry.key))).toArray();
      if (rows.length !== batch.length) throw new ReadLimit("incomplete_properties");
      for (const [i, row] of rows.entries()) {
        const entry = batch[i];
        if (row.key !== entry.key) throw new ReadLimit("incomplete_properties");
        row.path = entry.path;
        if (stale(row)) {
          read(row);
          row.props = sql.exec("SELECT props FROM ws_facts WHERE key = ?", row.key).toArray()[0]?.props;
        }
        if (!parsed(row) || typeof row.props !== "string") throw new ReadLimit("incomplete_properties");
        const note = project(row, entry, declaration, index);
        if ((remaining -= encoder.encode(JSON.stringify(note)).length + 1) < 0) throw new ReadLimit();
        notes.push(note);
      }
    }
    return { served: true, notes, ...(health ? { index: health } : {}), ...(lifecycleCheck ? { lifecycleCheck } : {}) };
  };
}
