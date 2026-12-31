/**
 * `project_ids` (`manage` action `project_ids`): the backfill of stable project ids (Dev, 2026-12-07;
 * `projects/projectIds.js`, `docs/decisions/app-and-console/project-ids.md`). Every project in this context with no `id:` gets the next
 * number from the workspace's counter, oldest first, the archive included; one `id:` line is written into each project
 * note and nothing else. New projects get theirs as they are saved, so this is the pass for projects made before.
 *
 * The owner's, like `fill_dates`: it writes across the whole context, so a connection below the private tier is
 * refused. `dry_run: true` counts and writes nothing. A long context is done in passes: call again until none is left.
 *
 * With `path`, it asks for one note's id instead (Dev, 2026-12-07: the id is what makes a project, wherever it sits):
 * the note is saved with an `id:` line left blank, which the save fills from the counter, as a writer's own blank
 * line would be (`projectIdForWrite`). A note that has one already answers with it, unchanged.
 *
 * With `lifecycles: true`, it is the one-time lifecycle pass instead (SUPA-191, `projects/lifecycleOnCreate.js`): every
 * project outside the archive whose folder has no `lifecycle.csv` gets a copy of the nearest one above it, the same copy
 * a new project gets on the save that gives it its id. `dry_run: true` counts first. A file already there is never
 * touched.
 */

import { validAfter } from "../pass.js";
import { fillProjectIdsPage } from "../projectIds.js";
import { fillLifecyclesPage } from "../lifecycleOnCreate.js";
import { projectIdIn, PROJECT_ID_KEY } from "../projectPaths.js";
import { setNoteProperty } from "../../../../../packages/sdk/setProperty.js";
import { normalizePath } from "../../../../../packages/shared/src/texContract/notePath.cjs";
import { isNotePath } from "../../../../../packages/shared/src/fileKinds.cjs";
import { openNote } from "../../tools/notes/setArea.js";
import { toolWriteNote } from "../../tools/notes/write.js";
import { toolError, toolText } from "../../tools/results.js";

const NOT_YOURS = "Not run: only the owner can number the projects across a context, from a connection with full access.";

const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

const textOf = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");
/** Written, then turned into a blank `id:` line: `setNoteProperty` takes no empty value. */
const ASKING = "asking-for-an-id";

/** One note given its project id: `{path}` read and saved with a blank `id:` line at this connection's clearance. */
async function giveOneId(store, scope, rules, overrides, raw) {
  const path = typeof raw === "string" ? normalizePath(raw) : null;
  if (!path || !isNotePath(path)) return toolError("invalid: path names one note, like projects/kitchen/about.md. Pass it that way, then try again.");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const opened = await openNote(store, scope, rules, overrides, path);
    if (opened.missing) return toolError(`${path} isn't there, or this connection can't see it. Check the path with search, then try again.`);
    if (opened.error) return toolError(`${path}: ${opened.error}`);
    const had = projectIdIn(opened.body);
    if (had !== null) return toolText(`${path} is already a project: ${had}.`);
    const set = setNoteProperty(opened.body, PROJECT_ID_KEY, ASKING);
    if ("error" in set) return toolError(`${path}: ${set.error}. Fix that note's front matter, then try again.`);
    const content = set.text.replace(new RegExp(`^${PROJECT_ID_KEY}: ${ASKING}$`, "m"), `${PROJECT_ID_KEY}:`);
    const written = await toolWriteNote(store, scope, rules, overrides, { path, content, ...(opened.etag ? { expected_etag: opened.etag } : {}) }, {
      requirePrepared: text => projectIdIn(text) !== null,
      maintenanceApp: "projects",
    });
    if (written.isError && textOf(written).startsWith("conflict") && attempt === 0) continue;
    if (written.isError) return toolError(`${path}: ${textOf(written)}`);
    const after = await openNote(store, scope, rules, overrides, path);
    const id = after.body === undefined ? null : projectIdIn(after.body);
    return id === null
      ? toolError(`${path} was saved, but no id was given: this context's counter did not answer. Try again in a moment.`)
      : toolText(`${path} is a project now: ${id}.`);
  }
  return toolError(`${path} kept changing, so no id was given. Wait a moment, then try again.`);
}

function refused(error) {
  if (error === "stale_cursor") return toolError("Project order changed or the continuation is invalid. Start again without after.");
  if (error === "project_list_too_large") return toolError("Too many rows for a complete project pass. Number one note at a time with path.");
  if (error === "query_budget_exceeded" || error === "retry_query") return toolError("Project work limit reached. Retry the same call in a minute.");
  return toolError("Could not read all projects. Retry the same call later.");
}

/** Notes named at most for numbers held twice, in one answer. */
const NAMED = 10;

/** What is said of numbers more than one project holds: the copies given their own, then the ones only a person can tell apart. */
function repeatsSaid({ renumbered = [], unsettled = [], more = false, wasOff = false }, dryRun) {
  const few = (list, line) => list.slice(0, NAMED).map(line).join("; ") + (list.length > NAMED ? `; and ${list.length - NAMED} more` : "");
  const lines = [];
  if (renumbered.length > 0) lines.push(`${plural(renumbered.length, "copy", "copies")} had another project's id and got a new one: ${few(renumbered, ({ path, from, to }) => `${path} was ${from}, now ${to}`)}.`);
  const held = few(unsettled, ({ id, notes }) => `${id} by ${notes.join(" and ")}`);
  if (unsettled.length > 0 && dryRun) lines.push(`${plural(unsettled.length, "id")} held by more than one project: ${held}. A full run gives a copy its own where that is certain.`);
  else if (unsettled.length > 0) lines.push(`${plural(unsettled.length, "id")} held by more than one project, left as they are because it is not certain which is the copy, or the copy could not be changed: ${held}. Open the copy in the app, delete its id line, then run this again.`);
  if (dryRun && wasOff) lines.push("A full run also looks at project ids held outside the projects folders.");
  if (more) lines.push("Some copies are still to do: call project_ids again.");
  return lines.length > 0 ? ` ${lines.join(" ")}` : "";
}

function continuation(page, flags = {}) {
  return page.after ? " More projects remain. Continue with project_ids " + JSON.stringify({ ...flags, after: page.after }) + "." : "";
}

export async function toolProjectIds(store, scope, args = {}, rules, overrides) {
  if (scope !== "private") return toolError(NOT_YOURS);
  if (!validAfter(args?.after) || (args?.after !== undefined &&
      (args.path !== undefined || (args.dry_run === true && args.lifecycles !== true)))) return refused("stale_cursor");
  if (args?.path !== undefined && (args.dry_run === true || args.lifecycles === true)) {
    return toolError("Not run: path numbers one note. Leave out path for a dry run or a lifecycle pass.");
  }
  if (args?.lifecycles === true) return fillLifecycles(store, rules, overrides, args.dry_run === true, args.after);
  if (args?.path !== undefined) return giveOneId(store, scope, rules, overrides, args.path);
  const dryRun = args?.dry_run === true;
  let page;
  try {
    page = await fillProjectIdsPage(store, { dryRun, after: args?.after, access: { scope, rules, overrides } });
  } catch {
    return toolError("Not finished: the pass could not run just now. Try again later; no id it gave is taken back.");
  }
  if (page.error) return refused(page.error);
  if (!page.served) {
    return toolError("Not run: this context's notes have not moved into its workspace object yet, so its projects cannot be numbered here.");
  }
  const dupes = repeatsSaid(page, dryRun);
  if (dryRun) {
    return toolText(`${plural(page.total, "project")}: ${page.had} already have an id, ${page.left} would be numbered. Nothing was written.${dupes}`);
  }
  const range = page.numbered > 0 ? ` (${page.first} to ${page.last})` : "";
  const deferred = page.deferredLifecycle ? " Some lifecycle copies exceeded the pass budget. Check templates and run project_ids { lifecycles: true }." : "";
  const done = `Numbered ${plural(page.numbered, "project")}${range}; ${page.had} already had an id, ${page.skipped} skipped, of ${page.total}.` + deferred;
  if (page.after) return toolText(done + continuation(page) + dupes);
  if (page.left > 0 || page.skipped > 0) return toolText(`${done} ${page.left + page.skipped} still have none: call project_ids again.${dupes}`);
  return toolText(`${done} Every project has an id now.${dupes}`);
}

/** The lifecycle pass: every project with no `lifecycle.csv` of its own given the copy, or counted with `dryRun`. */
async function fillLifecycles(store, rules, overrides, dryRun, after) {
  let page;
  try {
    page = await fillLifecyclesPage(store, { rules, overrides, dryRun, after });
  } catch {
    return toolError("Not finished: the lifecycle pass could not run just now. Try again later; no file it wrote is taken back.");
  }
  if (page.error) return refused(page.error);
  if (!page.served) {
    return toolError("Not run: this context's notes have not moved into its workspace object yet, so its projects cannot be listed here.");
  }
  if (dryRun) {
    return toolText(`${plural(page.total, "project")}: ${page.had} already have a lifecycle.csv, ${page.left} would get one. Nothing was written.` + continuation(page, { lifecycles: true, dry_run: true }));
  }
  const done = `Wrote ${plural(page.written, "lifecycle.csv")}; ${page.had} already had one, ${page.skipped} skipped, of ${page.total}.`;
  if (page.after) return toolText(done + continuation(page, { lifecycles: true }));
  if (after) return toolText(done + " End of this pass. Run a dry run from the start to check remaining projects.");
  if (page.left > 0) return toolText(`${done} ${page.left} still to do: call project_ids { lifecycles: true } again.`);
  if (page.skipped > 0) return toolText(`${done} A skipped project has no lifecycle.csv above it to copy, or would be seen more widely than its note.`);
  return toolText(`${done} Every project has one now.`);
}
