/**
 * `project_ids` (`manage` action `project_ids`): the backfill of stable project ids (Dev, 2026-12-07;
 * `projects/projectIds.js`, `docs/decisions/app-and-console/project-ids.md`). Every project in this context with no `id:` gets the next
 * number from the workspace's counter, oldest first, the archive included; one `id:` line is written into each project
 * note and nothing else. New projects get theirs as they are saved, so this is the pass for projects made before.
 *
 * The owner's, like `fill_dates`: it writes across the whole context, so a connection below the private tier is
 * refused. `dry_run: true` counts and writes nothing. A long context is done in passes: call again until none is left.
 */

import { fillProjectIdsPage } from "../projects/projectIds.js";
import { toolError, toolText } from "./results.js";

const NOT_YOURS = "Not run: only the owner can number the projects across a context, from a connection with full access.";

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export async function toolProjectIds(store, scope, args = {}) {
  if (scope !== "private") return toolError(NOT_YOURS);
  const dryRun = args?.dry_run === true;
  let page;
  try {
    page = await fillProjectIdsPage(store, { dryRun });
  } catch {
    return toolError("Not finished: the pass could not run just now. Try again later; no id it gave is taken back.");
  }
  if (!page.served) {
    return toolError("Not run: this context's notes have not moved into its workspace object yet, so its projects cannot be numbered here.");
  }
  const dupes = page.duplicates > 0 ? ` ${plural(page.duplicates, "number")} held by more than one project: give the copies new ids by removing their id line and running this again.` : "";
  if (dryRun) {
    return toolText(`${plural(page.total, "project")}: ${page.had} already have an id, ${page.left} would be numbered. Nothing was written.${dupes}`);
  }
  const range = page.numbered > 0 ? ` (${page.first} to ${page.last})` : "";
  const done = `Numbered ${plural(page.numbered, "project")}${range}; ${page.had} already had an id, ${page.skipped} skipped, of ${page.total}.`;
  if (page.left > 0 || page.skipped > 0) return toolText(`${done} ${page.left + page.skipped} still have none: call project_ids again.${dupes}`);
  return toolText(`${done} Every project has an id now.${dupes}`);
}
