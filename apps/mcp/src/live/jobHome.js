/**
 * Where a path under a built-in folder's default name (`inbox/meetings/…`, `projects/…`) is now: the folder doing that job may
 * be `0-inbox` or renamed (`jobPath`). The app names those folders by default, keeps a name it was given before a rename, and
 * sends what it typed offline under it, so `/files/write` and `/files/read` look there as well.
 *
 * Null when the object didn't say: a note made on a guess would be a second Inbox.
 */
import { jobOfName, jobPath } from "../../../../packages/shared/src/folderRoles.cjs";

export async function jobHome(store, path) {
  const slash = path.indexOf("/");
  if (slash < 0 || jobOfName(path.slice(0, slash)) === null) return path;
  const reading = store?.objectReading ?? null;
  if (reading === null || typeof reading.client?.factRows !== "function" || reading.home !== "object") return path;
  const jobs = await reading.client.factRows({ ask: "jobs" }).catch(() => null);
  if (jobs === null) return null;
  // An object that keeps no folder facts has no jobs to go by; the twin check still reads the names.
  return jobs.served === true && jobs.jobs && Array.isArray(jobs.roots) ? jobPath(jobs, path) : path;
}
