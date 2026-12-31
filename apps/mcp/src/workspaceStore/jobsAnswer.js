/**
 * Which folder does each built-in job, as the workspace object answers it for one reader (the `jobs` ask of
 * `workspaceStore/facts.js`). A port of the Convex branch that answers the same ask (`lib/nodes/gatewayFacts.ts`
 * over `folderJobsAndClaims` in `lib/nodes/folderJobs.ts`): the live folders that are top-level or carry a job, outside
 * the trash, through `folderJobs` (`packages/shared/src/folderRoles.cjs`); then each job's folder and each root are
 * named only where `folderSees` (the reader's `folderVisibleAtScope`) says the reader may see them.
 *
 * `rows` are the object's live rows (`gone = 0`): `{path, kind, role}`. Judged here, not by the caller: the trash and
 * anything that is not a folder. `apps/convex/__tests__/workspaceObjectJobs.test.ts` runs Convex's logic and this one
 * over the same fixtures and fails on any difference.
 */

import { folderJobs, isRowRole, NO_JOB } from "../../../../packages/shared/src/folderRoles.cjs";

/** The trash's folder row root (`TRASH_ROOT` in `apps/convex/functions/lib/fileOps/store.ts`). */
const TRASH_ROOT = ".context/trash";

function inTrash(path) {
  return path === TRASH_ROOT || path.startsWith(`${TRASH_ROOT}/`);
}

/**
 * `{served: true, jobs, roots}` for one reader: `jobs[job]` is the folder path doing it when `folderSees` allows, else
 * null; `roots` the root folder names it allows, sorted as `folderJobs` sorts them.
 *
 * @param {Array<{path: string, kind: string, role: string | null}>} rows
 * @param {(path: string) => boolean} folderSees
 */
export function folderJobsAnswer(rows, folderSees) {
  const live = rows.filter((row) => row.kind === "folder" && !inTrash(row.path));
  const named = live
    .filter((row) => !row.path.includes("/") || isRowRole(row.role))
    .map((row) => ({
      path: row.path,
      name: row.path,
      top: !row.path.includes("/"),
      ...(isRowRole(row.role) || row.role === NO_JOB ? { role: row.role } : {}),
    }));
  const answer = folderJobs(named);
  const jobs = {};
  for (const [job, path] of Object.entries(answer.jobs)) jobs[job] = path !== null && folderSees(path) ? path : null;
  return { served: true, jobs, roots: answer.roots.filter(folderSees) };
}

export function heldFolderJobs(sql, folderSees) {
  // Asked by nearly every other read here, so only the folders that can matter are read, off `ws_rows_jobs`, never every folder.
  const rows = sql.exec(`SELECT path, kind, role FROM ws_rows WHERE gone = 0 AND ((kind = 'folder' AND instr(path, '/') = 0) OR role IS NOT NULL) AND +kind = 'folder'`).toArray();
  return folderJobsAnswer(rows.map((row) => ({ path: row.path, kind: row.kind, role: typeof row.role === "string" ? row.role : null })), folderSees);
}

/** The live folders whose job is written on their row, unfiltered: for the control plane's own readers, who judge each path. */
export function claimedJobs(sql) {
  return sql.exec(`SELECT path, role FROM ws_rows WHERE gone = 0 AND role IS NOT NULL AND +kind = 'folder' ORDER BY path`).toArray()
    .filter((row) => isRowRole(row.role) && !inTrash(row.path))
    .map((row) => ({ path: row.path, role: row.role }));
}

/** Settings suggests folders within the first three levels. Resolve the jobs
 * separately so a deeper holder is never mistaken for an unassigned job. */
export function folderSurvey(sql, folderSees) {
  const rows = sql.exec(`SELECT path, role FROM ws_rows
    WHERE gone = 0 AND kind = 'folder' AND path NOT LIKE '%/%/%/%'
    AND path <> '.context/trash' AND path NOT LIKE '.context/trash/%'
    ORDER BY length(path) - length(replace(path, '/', '')), path LIMIT 4000`).toArray();
  const folders = rows.filter(row => folderSees(row.path))
    .map(row => typeof row.role === "string" ? { path: row.path, role: row.role } : { path: row.path });
  const { jobs } = heldFolderJobs(sql, folderSees);
  return { served: true, jobs, folders };
}
