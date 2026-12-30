import { INDEX_BYTES } from "../../../../packages/sdk/workspaceIndex.js";
const projectSize = value => new TextEncoder().encode(JSON.stringify(value)).length;

// All of these facts asks run synchronously on one object. A request may use
// both the index and its fallback. They share one allocation, including work
// for hidden rows. The rolling SQL meter separately charges completed work.
const reads = new Set(["workspaceIndex", "projectIds", "projectIdFind", "projectList", "projectSheetsHeld", "projectIndexParity", "areaProjects"]);
export function projectOperation(fields) {
  if (fields.ask === "projectIdNext" || (fields.ask === "projectIds" && fields.lifecyclePass === true)) return { op: "maintenance", app: "projects", batch: fields.ask === "projectIds" };
  if (reads.has(fields.ask) || (fields.ask === "props" && fields.projectList === true)) return { op: "indexes", app: fields.ask === "workspaceIndex" ? fields.app : "projects" };
  return null;
}

export class ProjectLimit extends Error {
  constructor(code = "project_list_too_large") {
    super(code);
  }
}

export function projectWork(sql, objects) {
  let active;
  function run(work) {
    if (active) return work();
    active = { repairs: 2_000, bytes: 16 * 1024 * 1024, links: { left: 4_000 }, scanRows: 20000 };
    try {
      const answer = work();
      let remaining = INDEX_BYTES;
      const { projects, props, notes, ...other } = answer;
      remaining -= projectSize(other) + 16;
      if (remaining < 0) throw new ProjectLimit();
      for (const row of projects ?? props ?? notes ?? []) {
        if ((remaining -= projectSize(row) + 1) < 0) throw new ProjectLimit();
      }
      return answer;
    } catch (error) {
      if (!(error instanceof ProjectLimit)) throw error;
      return { served: true, error: error.message };
    } finally {
      active = undefined;
    }
  }

  // Check the partial index before a whole-workspace fallback can sort or
  // join a single oversized result. Keep the warm indexed path independent.
  function scan() {
    if (!active) return;
    // note-walk-ok: Admission for cold fallback needs the live cardinality, capped at the remaining allowance plus one index entry.
    const [{ n }] = sql.exec("SELECT count(*) AS n FROM (SELECT 1 FROM ws_rows INDEXED BY ws_rows_live_files_at WHERE gone = 0 AND kind = 'file' LIMIT ?)", active.scanRows + 1).toArray();
    if ((active.scanRows -= n) < 0) throw new ProjectLimit();
  }

  function body(key, size) {
    if (!active) return;
    size ??= objects.head(key)?.size ?? 0;
    if (size > 16 * 1024 * 1024) throw new ProjectLimit();
    if ((active.bytes -= size) < 0) throw new ProjectLimit("retry_query");
  }

  function repair(note) {
    if (!active) return undefined;
    if (active.repairs-- <= 0) throw new ProjectLimit("retry_query");
    body(note.key, note.size);
    return active.links;
  }

  function guard(api) {
    for (const ask of [...reads, "props"]) {
      const fn = api[ask];
      api[ask] = function (fields, ...rest) {
        if (ask === "props" && !fields?.projectList) return fn.call(this, fields, ...rest);
        return run(() => fn.call(this, fields, ...rest));
      };
    }
    return api;
  }
  return { scan, body, repair, guard };
}
