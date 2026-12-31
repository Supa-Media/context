/**
 * Every new project starts with a lifecycle (Dev2, 2026-12-08: "new projects made should automatically always have a
 * lifecycle tracker"; @supa projects/lifecycle-on-create, SUPA-191).
 *
 * A project's lifecycle is the `lifecycle.csv` beside its front note (`projects/x/about.md` → `projects/x/lifecycle.csv`),
 * read by the app's Status section (`apps/mobile/.../projects/lifecycle.ts`). It used to exist only where somebody wrote it
 * by hand. Now the save that hands a project its id (`projectIds.js`: an agent's write, an app save, the `project_ids`
 * backfill) also:
 *
 *  - writes `lifecycle.csv` beside the front note: a copy of the nearest `lifecycle.csv` up the tree (the workspace's
 *    template, usually `projects/lifecycle.csv`), with the `state`, `by`, `at`, `link` and `approved` columns, every
 *    state reset, the `brief` step (else the first) `active`, and "project owner" filled with the project's owner. Only
 *    where none is there: one conditional create (`onlyIf: {absent: true}`), so a file already there, or one a concurrent
 *    save made first, is never overwritten;
 *  - fills a blank `owner:` with the writer's name (a bot as its bot);
 *  - names a missing owner, priority (P0 to P4) or builder in its answer, and orient's health names every such project.
 *
 * Never under `archive/` or a `_` folder (`_templates/`): `projectPlace` refuses `_` folders and this refuses the archive.
 * A single-note project (`projects/x.md`) gets its own copy beside it as `projects/x.lifecycle.csv`, so the folder's
 * shared `projects/lifecycle.csv` stays the template (the app reads the same path, context#513).
 *
 * The copy never widens anything. It is seen as the front note is: its folder's tier where that is the note's, or pinned
 * private as a private note in a team folder is. It is copied only from a template the writer may see that is no
 * narrower than the copy will be. Otherwise it is skipped and the answer says why. `fillLifecyclesPage` (`manage` `project_ids` with `lifecycles: true`) is the one-time pass for
 * projects made before.
 *
 * Those rules are the Projects app's (`packages/projects/lifecycles.js`). This judges who sees a template and a copy, and
 * hands the app one store's reads and conditional writes.
 */

import { conditionalNotes } from "../apps/atomic.js";
import { projectsApp } from "../../../../packages/projects/manifest.js";
import { projectLifecycles, projectsLeavingOut } from "../../../../packages/projects/lifecycles.js";
import { LIFECYCLE_FILE, lifecycleCopy, templateCandidates } from "../../../../packages/projects/rules/newLifecycle.js";
import { missingFields, missingFieldsLine, projectFieldsApply, withOwner } from "../../../../packages/projects/rules/newProject.js";
import { passBudget, passOrder, stopped, PASS_MS, PASS_WRITES, PASS_CHECKS, PROJECT_PAGE } from "./pass.js";
import { validAfter } from "../../../../packages/projects/numberProjects.js";
import { isEncryptedNote } from "../encryption.js";
import { canSee, effectiveVisibility, visibilityOf } from "../privacy/engine.js";
import { persistExactVisibility } from "../privacy/state.js";
import { activityBot } from "../live/activityBot.js";
import { DEFAULT_PROJECT_ROOTS, projectIdIn, projectPlace } from "./projectPaths.js";
import { projectRootsOf } from "./projectIds.js";

const lifecycles = projectLifecycles({ roots: DEFAULT_PROJECT_ROOTS, projectPlace, projectIdIn, sealed: isEncryptedNote });

/** A backfill pass stops starting projects after this long, and says to call again. */
export const LIFECYCLE_BUDGET_MS = PASS_MS;

/** A structured line: the workspace and counts, never a path or a word of a note. */
function said(store, event, fields = {}) {
  try {
    console.log(JSON.stringify({ event, ...(typeof store?.actor?.workspaceId === "string" ? { workspace: store.actor.workspaceId } : {}), ...fields }));
  } catch {
    // Saying it never fails the save.
  }
}

/** Where the lifecycle of the project whose note is `path` goes, or null where it gets none. */
export const lifecyclePathFor = lifecycles.pathFor;

/**
 * Who sees a copy at `target`, beside a front note of visibility `tier`: as the front note is, never more widely. Its
 * folder's tier where that is the note's, else pinned private as the note is (a private note in a team folder), before
 * its bytes land, as `write.js` does. Null where neither holds.
 */
function audienceOf(store, target, { tier, scope, rules, overrides }) {
  const inherited = visibilityOf(target, rules);
  const pin = tier === "private" && inherited === "team" && store.rowAccess !== undefined;
  if (tier !== undefined && tier !== inherited && !pin) return null;
  const shown = pin ? "private" : inherited;
  return {
    // Only a template the writer may see, and no narrower than the copy, so no template's words reach anyone new.
    mayCopy: (candidate) => canSee(candidate, scope, rules, overrides) && (shown !== "team" || visibilityOf(candidate, rules) === "team"),
    async create(text) {
      if (pin) await persistExactVisibility(store, target, "private");
      return Boolean(await conditionalNotes(store, projectsApp).create(target, text, shown));
    },
  };
}

/**
 * Write the lifecycle beside a project's front note `path`, where none is there. `access` is the writer's
 * `{scope, rules, overrides}`, and `tier` the front note's own visibility; without `access` (the owner's backfill) the
 * rules are still needed, for the visibility checks.
 *
 * @returns {Promise<{wrote: string} | {skipped: string, path?: string} | null>} null where `path` gets none at all
 */
export async function writeLifecycleBeside(store, path, { scope = "private", rules = [], overrides, tier, owner, builder, roots, budget = passBudget(Date.now, PASS_MS, 16) } = {}) {
  if (typeof store?.put !== "function") return null;
  return lifecycles.writeBeside(path, { owner, builder, roots }, {
    budget,
    get: (at) => store.get(at),
    audience: (target) => audienceOf(store, target, { tier, scope, rules, overrides }),
    said: (event, fields = { by: scope }) => said(store, event, fields),
  });
}

/**
 * One pass of the lifecycle backfill (the owner's, `manage` `project_ids` with `lifecycles: true`): every project the
 * caller may see, outside the archive, whose folder has no `lifecycle.csv`, gets the copy. `dryRun` counts and writes
 * nothing. `{served: false}` where the workspace's projects cannot be listed.
 */
export async function fillLifecyclesPage(store, { roots, rules = [], overrides, dryRun = false, budgetMs = LIFECYCLE_BUDGET_MS, now = Date.now, after } = {}) {
  const empty = { served: false, total: 0, had: 0, written: 0, skipped: 0, left: 0 };
  if (typeof store?.objectFacts !== "function") return empty;
  if (!validAfter(after)) return { served: false, error: "stale_cursor" };
  const budget = passBudget(now, budgetMs);
  if (!budget.read()) return stopped();
  roots ??= await projectRootsOf(store);
  if (!budget.read()) return stopped();
  const answer = await store.objectFacts({ ask: "projectIds", surface: "mcp", roots, lifecyclePass: !dryRun, purpose: dryRun ? "preview" : "list" });
  if (answer?.error) return { served: false, error: answer.error };
  if (!answer || !Array.isArray(answer.projects)) return empty;
  if (answer.projects.length > PROJECT_PAGE) return { served: false, error: "project_list_too_large" };
  const projects = answer.projects.filter(project => lifecyclePathFor(project.path, roots) !== null);
  const order = await passOrder(store, projects, dryRun ? "previewSheets" : "sheets", after);
  if (order.error) return { served: false, error: order.error };
  // Probe and create in the same bounded pass. The conditional create still checks for a concurrent save.
  const page = await lifecycles.fill({ projects, roots, start: order.start, dryRun, maxChecks: PASS_CHECKS, maxWrites: PASS_WRITES }, {
    budget,
    get: (path) => store.get(path),
    writeBeside: (path, names) =>
      writeLifecycleBeside(store, path, { ...names, scope: "private", rules, overrides, tier: effectiveVisibility(path, rules, overrides), budget }),
  });
  if (page.failed) return { served: false, error: "unavailable" };
  const result = { served: true, ...page.result };
  if (page.at < projects.length) {
    if (!result.total) return stopped();
    result.after = order.cursor(page.at);
  }
  if (dryRun) return result;
  said(store, "lifecycles_backfill", { total: result.total, had: result.had, written: result.written, skipped: result.skipped, left: result.left });
  return result;
}

/**
 * Every project the caller may see, outside the archive, that leaves out owner, priority or builder: `[{path, missing}]`,
 * for orient's health. Empty where the workspace's projects cannot be listed.
 */
export async function projectsMissingFields(store, { roots, sees = () => true } = {}) {
  if (typeof store?.objectFacts !== "function") return [];
  const answer = await store.objectFacts({ ask: "projectIds", roots, purpose: "list" }).catch(() => null);
  const paths = (Array.isArray(answer?.projects) ? answer.projects : []).map((project) => project.path).filter((path) => projectFieldsApply(path) && sees(path));
  if (paths.length === 0) return [];
  const props = await store.objectFacts({ ask: "props", projectList: true, paths }).catch(() => null);
  const byPath = new Map((Array.isArray(props?.props) ? props.props : []).map((entry) => [entry.path, entry]));
  const notes = [];
  for (const path of paths) {
    const entry = byPath.get(path);
    if (entry === undefined) continue;
    try {
      notes.push({ path, sealed: entry.sealed, properties: typeof entry.props === "string" ? (JSON.parse(entry.props)?.properties ?? {}) : {} });
    } catch {
      // Front matter that can't be read is no evidence that a field is missing.
    }
  }
  return projectsLeavingOut(notes);
}

/** The name a blank `owner:` gets: the writer's bot where one is writing, else the connection's person; null when unknown. */
async function writerName(store, path, { as = null, mailbox = null } = {}) {
  const bot = await activityBot(store, { path, mailbox, as }).catch(() => null);
  const name = bot?.name ?? store?.actor?.name;
  return typeof name === "string" && name.trim() !== "" ? name.trim() : null;
}

/** A save's text with a new project's blank `owner:` filled by the writer, and whether it is the save that made the project. */
export function newProjectFields(store, path, { before, asked, content, as = null, mailbox = null }) {
  return lifecycles.newFields({ path, before, asked, content }, { writerName: () => writerName(store, path, { as, mailbox }) });
}

/**
 * After a new project's save: its lifecycle, and the lines its answer adds. `access` is the writer's
 * `{scope, rules, overrides}`; `tier` the note's own visibility; `sealed` a chat home's note, which gets no copy.
 */
export function newProjectLines(store, path, { scope, rules, overrides, tier, content, sealed }) {
  return lifecycles.newLines({ path, content, sealed }, {
    roots: () => projectRootsOf(store).catch(() => DEFAULT_PROJECT_ROOTS),
    writeBeside: (at, names) => writeLifecycleBeside(store, at, { ...names, scope, rules, overrides, tier }),
  });
}

// The rules themselves are the app's own, in `packages/projects/rules`. The gateway's files reach them here.
export { lifecycleEvidenceProblem, withLifecycleColumns } from "../../../../packages/projects/rules/lifecycleEvidence.js";
export { keepLifecycleComments } from "../../../../packages/projects/rules/lifecycleComments.js";
export { LIFECYCLE_FILE, lifecycleCopy, missingFields, missingFieldsLine, projectFieldsApply, templateCandidates, withOwner };
export { closePlanning, planningFactsReady, samePlanningFacts } from "../../../../packages/projects/planningClose.js";
