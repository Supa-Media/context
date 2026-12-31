/**
 * Every new project starts with a lifecycle (Dev2, 2026-12-08: "new projects made should automatically always have a
 * lifecycle tracker"; @supa projects/lifecycle-on-create, SUPA-191).
 *
 * A project's lifecycle is the `lifecycle.csv` beside its front note (`projects/x/about.md` → `projects/x/lifecycle.csv`),
 * read by the app's Status section (`apps/mobile/.../projects/lifecycle.ts`). It used to exist only where somebody wrote it
 * by hand. Now the save that hands a project its id (`idWork.js`: an agent's write, an app save, the `project_ids`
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
 * narrower than the copy will be. Otherwise it is skipped and the answer says why. `fillPage` (`manage` `project_ids` with `lifecycles: true`) is the one-time pass for
 * projects made before.
 *
 * Those rules are `lifecycles.js`. This runs them over one workspace's notes: `notes`, the gateway's
 * `projects/workspace.js`, which judges who sees a template and a copy.
 */

import { projectLifecycles, projectsLeavingOut } from "./lifecycles.js";
import { projectRootsOf } from "./roots.js";
import { passBudget, passOrder, stopped, validAfter, PASS_CHECKS, PASS_MS, PROJECT_PAGE } from "./pass.js";
import { projectFieldsApply } from "./rules/newProject.js";
import { DEFAULT_PROJECT_ROOTS, projectIdIn, projectPlace } from "./rules/projectPlace.js";

/** `sealed(text)`: whether text as stored is a sealed note's. */
export function lifecycleWork(sealed) {
  const lifecycles = projectLifecycles({ roots: DEFAULT_PROJECT_ROOTS, projectPlace, projectIdIn, sealed });

  /**
   * Write the lifecycle beside a project's front note `path`, where none is there. `tier` is the front note's own
   * visibility, for the save that just set it.
   *
   * @returns {Promise<{wrote: string} | {skipped: string, path?: string} | null>} null where `path` gets none at all
   */
  async function writeBeside(notes, path, { tier, owner, builder, roots, by = "private", budget = passBudget(Date.now, PASS_MS, 16) } = {}) {
    if (!notes.writes) return null;
    return lifecycles.writeBeside(path, { owner, builder, roots }, {
      budget,
      get: notes.get,
      audience: (target) => notes.beside(target, { path, tier }),
      said: (event, fields = { by }) => notes.said(event, fields),
    });
  }

  /**
   * One pass of the lifecycle backfill (the owner's, `manage` `project_ids` with `lifecycles: true`): every project the
   * caller may see, outside the archive, whose folder has no `lifecycle.csv`, gets the copy. `dryRun` counts and writes
   * nothing. `{served: false}` where the workspace's projects cannot be listed.
   */
  async function fillPage(notes, { roots, dryRun = false, budgetMs = PASS_MS, now = Date.now, after } = {}) {
    const empty = { served: false, total: 0, had: 0, written: 0, skipped: 0, left: 0 };
    if (!notes.asks) return empty;
    if (!validAfter(after)) return { served: false, error: "stale_cursor" };
    const budget = passBudget(now, budgetMs);
    if (!budget.read()) return stopped();
    roots ??= await projectRootsOf(notes);
    if (!budget.read()) return stopped();
    const answer = await notes.all({ surface: "mcp", roots, lifecyclePass: !dryRun, purpose: dryRun ? "preview" : "list" });
    if (answer?.error) return { served: false, error: answer.error };
    if (!answer || !Array.isArray(answer.projects)) return empty;
    if (answer.projects.length > PROJECT_PAGE) return { served: false, error: "project_list_too_large" };
    const projects = answer.projects.filter(project => lifecycles.pathFor(project.path, roots) !== null);
    const order = await passOrder(notes.workspace, projects, dryRun ? "previewSheets" : "sheets", after);
    if (order.error) return { served: false, error: order.error };
    // Probe and create in the same bounded pass. The conditional create still checks for a concurrent save.
    const page = await lifecycles.fill({ projects, roots, start: order.start, dryRun, maxChecks: PASS_CHECKS, maxWrites: notes.batch }, {
      budget,
      get: notes.get,
      writeBeside: (path, names) => writeBeside(notes, path, { ...names, budget }),
    });
    if (page.failed) return { served: false, error: "unavailable" };
    const result = { served: true, ...page.result };
    if (page.at < projects.length) {
      if (!result.total) return stopped();
      result.after = order.cursor(page.at);
    }
    if (dryRun) return result;
    notes.said("lifecycles_backfill", { total: result.total, had: result.had, written: result.written, skipped: result.skipped, left: result.left });
    return result;
  }

  /**
   * Every project the caller may see, outside the archive, that leaves out owner, priority or builder: `[{path, missing}]`,
   * for orient's health. Empty where the workspace's projects cannot be listed.
   */
  async function missingFields(notes, { roots, sees = () => true } = {}) {
    if (!notes.asks) return [];
    const answer = await notes.all({ roots, purpose: "list" }).catch(() => null);
    const paths = (Array.isArray(answer?.projects) ? answer.projects : []).map((project) => project.path).filter((path) => projectFieldsApply(path) && sees(path));
    if (paths.length === 0) return [];
    const byPath = new Map(((await notes.properties(paths)) ?? []).map((entry) => [entry.path, entry]));
    // Front matter that can't be read is no evidence that a field is missing.
    const read = paths.map((path) => byPath.get(path)).filter((entry) => entry !== undefined && entry.properties !== null);
    return projectsLeavingOut(read);
  }

  /** A save's text with a new project's blank `owner:` filled by the writer, and whether it is the save that made the project. */
  const newFields = (notes, { path, before, asked, content, as = null, mailbox = null }) =>
    lifecycles.newFields({ path, before, asked, content }, { writerName: () => notes.writerFor(path, { as, mailbox }) });

  /**
   * After a new project's save: its lifecycle, and the lines its answer adds. `tier` is the note's own visibility;
   * `sealed` a chat home's note, which gets no copy.
   */
  const newLines = (notes, { path, tier, content, sealed: closed, by }) => lifecycles.newLines({ path, content, sealed: closed }, {
    roots: () => projectRootsOf(notes).catch(() => DEFAULT_PROJECT_ROOTS),
    writeBeside: (at, names) => writeBeside(notes, at, { ...names, tier, by }),
  });

  return Object.freeze({ pathFor: lifecycles.pathFor, writeBeside, fillPage, missingFields, newFields, newLines });
}
