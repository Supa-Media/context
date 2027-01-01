/**
 * A path under a built-in folder's default name, carried to the folder doing
 * that job (`jobPath`). Asked first by the credential barrier, beside
 * the website's lens (`../websites/siteLens.ts`).
 *
 * Writers name the default spellings (`inbox/memories/...`, `projects/...`),
 * and since 2026-10-21 those are the plain names, while a workspace not yet
 * renamed still has `0-inbox` (owner: "need to get rid of the 1- 2-
 * prefixes"). A keyed write is carried by its row lookup already
 * (`folderJobs.canonicalJobPath`); an unkeyed one was not, and the name-twin
 * guard refused it ("0-inbox is already this workspace's Inbox folder"), so
 * the memory, the meeting or the forwarded mail was lost. A listing was
 * carried nowhere, keyed or not. This lens carries both, before anything else
 * reads the path.
 *
 * Only the first segment is ever changed, and only when it is a job's name, no
 * live root folder has exactly that name, and another folder does the job; so
 * a folder somebody really called `projects` is always the one written.
 *
 * The carry is the object's (`ws.facts.rows`, ask
 * `jobs`: the same `folderJobs` over the object's own folder rows, read through
 * `jobPath`). An object that cannot answer refuses the operation as a retryable
 * conflict: an uncarried `inbox/...` write is the twin the guard refuses.
 */

import { type FolderJobs, jobOfName, jobPath } from "@context/shared/src/folderRoles.cjs";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { FileOpError } from "../fileOps/errors";
import { objectFactRows } from "../nodes/objectFacts";
import { onObject } from "../workspaceObjects/home";
import type { FileOperation } from "./operationTypes";

function firstSegment(path: string): string {
  const slash = path.indexOf("/");
  return slash < 0 ? path : path.slice(0, slash);
}

/** Whether `path` starts with a job's name, so it may need carrying. Costs nothing. */
function namesJob(path: string | undefined): path is string {
  return typeof path === "string" && path !== "" && jobOfName(firstSegment(path)) !== null;
}

function lensPaths(operation: FileOperation): string[] {
  switch (operation.kind) {
    case "read":
    case "write":
    case "list":
    case "createFolder":
      return [operation.path];
    case "readMany":
      return operation.paths;
    case "manifest":
      return operation.folder === undefined ? [] : [operation.folder];
    // Where each note lands is settled before it is closed, written and reported, so all three name one path.
    case "contextMoveImport":
      return [...operation.objects.map(({ destination }) => destination), ...(operation.root === undefined ? [] : [operation.root])];
    default:
      return [];
  }
}

function carried(operation: FileOperation, map: (path: string) => string): FileOperation {
  switch (operation.kind) {
    case "read":
    case "write":
    case "list":
    case "createFolder":
      return { ...operation, path: map(operation.path) };
    case "readMany":
      return { ...operation, paths: operation.paths.map(map) };
    case "manifest":
      return operation.folder === undefined ? operation : { ...operation, folder: map(operation.folder) };
    case "contextMoveImport":
      return {
        ...operation,
        objects: operation.objects.map((object) => ({ ...object, destination: map(object.destination) })),
        ...(operation.root === undefined ? {} : { root: map(operation.root) }),
      };
    default:
      return operation;
  }
}

/**
 * `args.operation` with each default-named path carried to its job's folder,
 * or null when nothing changes: no path starts with a job's name (no query at
 * all), or every one already names a real folder.
 */
export async function jobLens(
  ctx: ActionCtx,
  args: { workspaceId: Id<"workspaces">; operation: unknown },
): Promise<FileOperation | null> {
  const operation = args.operation as FileOperation;
  const paths = lensPaths(operation).filter(namesJob);
  if (paths.length === 0) return null;
  const asked = [...new Set(paths)];
  let real: string[];
  try {
    real = await objectCarry(ctx, args.workspaceId, asked);
  } catch (error) {
    // No storage yet, so no folders to carry to: the barrier says it is not connected.
    if (!(await onObject(ctx, args.workspaceId))) return null;
    throw error;
  }
  const map = new Map(asked.map((path, index) => [path, real[index] ?? path]));
  if (asked.every((path) => map.get(path) === path)) return null;
  return carried(operation, (path) => map.get(path) ?? path);
}

/** Refused when the object cannot say which folder does each job. */
export const JOBS_NOT_SERVED = "This workspace's folders are still catching up. Try again in a moment.";

function wellFormedJobs(answer: unknown): answer is FolderJobs & { served: true } {
  if (answer === null || typeof answer !== "object") return false;
  const { served, jobs, roots } = answer as { served?: unknown; jobs?: unknown; roots?: unknown };
  return served === true && jobs !== null && typeof jobs === "object" && Array.isArray(roots) && roots.every((root) => typeof root === "string");
}

/**
 * Each path carried by the object's word on which folder does each job (`jobPath` over its unfiltered `jobs` answer).
 * `rowsOf` is for tests.
 */
export async function objectCarry(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  paths: readonly string[],
  rowsOf: typeof objectFactRows = objectFactRows,
): Promise<string[]> {
  let answer: unknown = null;
  try {
    const rows = await rowsOf(ctx, workspaceId);
    answer = rows === null ? null : await rows({ ask: "jobs" });
  } catch (error) {
    console.error("job_lens.object_failed", { workspaceId, code: error instanceof Error ? error.name : "JOBS_FAILED" });
  }
  if (!wellFormedJobs(answer)) throw new FileOpError("CONFLICT", JOBS_NOT_SERVED);
  return paths.map((path) => jobPath(answer, path));
}
