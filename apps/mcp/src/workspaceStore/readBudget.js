import { INDEX_BYTES } from "../../../../packages/sdk/workspaceIndex.js";
import { ReadLimit } from "./readLimit.js";
export const sizeOf = value => new TextEncoder().encode(JSON.stringify(value)).length;

/**
 * What one ask may read (`facts.js`). A budgeted ask runs synchronously on one object, and may use both an index and its
 * fallback, so they share one allowance, work for hidden rows included. The rolling SQL meter separately charges
 * completed work.
 */
export function readBudget(sql, objects) {
  let active;
  function run(work) {
    if (active) return work();
    active = { repairs: 2_000, bytes: 16 * 1024 * 1024, links: { left: 4_000 }, scanRows: 20000, folders: 0, whole: false };
    try {
      const answer = work();
      let remaining = INDEX_BYTES;
      const { projects, props, notes, ...other } = answer;
      remaining -= sizeOf(other) + 16;
      if (remaining < 0) throw new ReadLimit();
      for (const row of projects ?? props ?? notes ?? []) {
        if ((remaining -= sizeOf(row) + 1) < 0) throw new ReadLimit();
      }
      return answer;
    } catch (error) {
      if (!(error instanceof ReadLimit)) throw error;
      return { served: true, error: error.message };
    } finally {
      active = undefined;
    }
  }

  // Check the partial index before a whole-workspace fallback can sort or
  // join a single oversized result. Keep the warm indexed path independent.
  // `under` (`folderRanges.js`) counts the notes under some folders alone; the whole workspace counts them too, so an ask
  // that goes on to it is charged for the whole alone, and once.
  function scan(under = null) {
    if (!active) return;
    if (active.whole) return;
    if (under !== null) {
      const [{ n }] = sql.exec(`SELECT count(*) AS n FROM (SELECT 1 FROM ws_rows r WHERE r.gone = 0 AND r.kind = 'file' ${under.where} LIMIT ?)`, ...under.binds, active.scanRows + 1).toArray();
      active.folders += n;
      return admit(n);
    }
    active.scanRows += active.folders;
    active.whole = true;
    // note-walk-ok: Admission for cold fallback needs the live cardinality, capped at the remaining allowance plus one index entry.
    const [{ n }] = sql.exec("SELECT count(*) AS n FROM (SELECT 1 FROM ws_rows INDEXED BY ws_rows_live_files_at WHERE gone = 0 AND kind = 'file' LIMIT ?)", active.scanRows + 1).toArray();
    admit(n);
  }

  function admit(n) {
    if ((active.scanRows -= n) < 0) throw new ReadLimit();
  }

  function body(key, size) {
    if (!active) return;
    size ??= objects.head(key)?.size ?? 0;
    if (size > 16 * 1024 * 1024) throw new ReadLimit();
    if ((active.bytes -= size) < 0) throw new ReadLimit("retry_query");
  }

  function repair(note) {
    if (!active) return undefined;
    if (active.repairs-- <= 0) throw new ReadLimit("retry_query");
    body(note.key, note.size);
    return active.links;
  }

  /** `api` with each ask named in `asks` budgeted; `props` only where it reads for an app's list. */
  function guard(api, asks) {
    for (const ask of [...asks, "props"]) {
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
