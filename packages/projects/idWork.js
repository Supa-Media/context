/**
 * Stable project ids, given by the gateway (`docs/decisions/app-and-console/project-ids.md`; `rules/projectPlace.js` says which note holds
 * one, the workspace object keeps the counter).
 *
 *  - **A save** (`onWrite`, from `write_note`): a project's note saved with no id gets the next one in the
 *    same save; a save that drops or changes the id of a note that had one gets the stored id back, since the number is
 *    the project's identity. Context alone hands out numbers: an id under this workspace's label typed into a note that
 *    had none, anywhere, or any id typed into a projects folder's note, is replaced by the next one, so a copied
 *    template or project brings no duplicate; another label elsewhere (`id: ENG-42`) is left as written. An `id:` line
 *    left blank asks for one, in any note: the save fills it (Dev, 2026-12-07).
 *  - **An app save** (`afterSave`, from `/files/write`): the same, written just behind the save as its
 *    own merge, so the editor's next save keeps it (as `notes/dateStamp.js` stamps dates).
 *  - **A copy** (`onCopy`, from the app's Copy and Duplicate): a copied project gets a number of its own in
 *    the same step, and the original keeps its own.
 *  - **The backfill** (`fillPage`, `manage` action `project_ids`): every project with no id, oldest first,
 *    the archive included. It writes one `id:` line into each and nothing else, and logs its count. Then a copy that
 *    holds another project's number gets its own, where it is certain which is the copy (`repeats.js`).
 *
 * Which notes get an id is `numbering.js`. This hands it the counter, the facts and the reads and writes of one workspace:
 * `notes`, the gateway's `projects/workspace.js`. Nothing here decides who may write: every path runs after the save's
 * own checks, or is the owner's.
 */

import { frontNoteCandidates, frontNoteOf } from "../shared/src/frontNotes.cjs";
import { isProjectId, projectIdLabel, workspaceIdPrefix } from "../shared/src/workspaceIds.cjs";
import { lifecycleWork } from "./lifecycleWork.js";
import { projectNumbering } from "./numbering.js";
import { passBudget, passOrder, stopped, validAfter, PASS_MS } from "./pass.js";
import {
  asksForProjectId, formatProjectId, placeIsProject, projectIdIn, projectIdNumber, projectPlace, DEFAULT_PROJECT_ROOTS,
} from "./rules/projectPlace.js";
import { projectRootsOf } from "./roots.js";

/** Every caller but a save hook runs only where the app is on already. */
const always = async () => true;

/** `sealed(text)`: whether text as stored is a sealed note's. */
export function idWork(sealed) {
  const numbering = projectNumbering({
    roots: DEFAULT_PROJECT_ROOTS, projectPlace, placeIsProject, frontNoteCandidates, frontNoteOf, projectIdIn, projectIdNumber,
    projectIdLabel, asksForProjectId, formatProjectId, sealed,
  });
  const { newLines, writeBeside } = lifecycleWork(sealed);

  /** The workspace's id label: its name in capitals. */
  const labelOf = (notes) => workspaceIdPrefix(notes.name);

  /** What the numbering may use of these notes. A write is conditional, on the version it read, and announced. */
  function hostOf(notes, isOn = always) {
    const label = labelOf(notes);
    return {
      label,
      writer: notes.writer,
      isOn,
      roots: () => projectRootsOf(notes),
      async noteFacts(paths) {
        const found = await notes.properties(paths);
        return found === null ? null : found.map(({ path, properties }) => ({ path, properties: properties ?? {} }));
      },
      /** The next number, or null where the workspace's object does not answer (no id this save). */
      next: async (floor = 0) => (await notes.numbers({ floor, label }))[0] ?? null,
      /** `count` numbers from one ask, fewer where fewer are free. */
      nextOf: async (count) => (await notes.numbers({ count, label })).slice(0, count),
      said: notes.said,
      read: notes.current,
      replace: notes.replace,
    };
  }

  /**
   * The note of the project whose id names the same number as `asked`, asked under any prefix, among this workspace's own
   * ids (its labels), or null: when `asked` is no id, the object does not answer, or no project (or more than one) the
   * caller may see holds it.
   */
  async function pathForId(notes, asked) {
    if (!isProjectId(asked) || !notes.asks) return null;
    try {
      const paths = await notes.holding(projectIdNumber(asked), labelOf(notes));
      return paths.length === 1 ? paths[0] : null;
    } catch {
      return null;
    }
  }

  /** A save's text with the project's id kept or given, before it is stored. `stored` is the note now (null for a new note). */
  const onWrite = (notes, { path, content, stored }, isOn) => numbering.onWrite({ path, content, stored }, hostOf(notes, isOn));

  /**
   * What copies of notes are stored with (`[{path, content}]` → their texts), each project's copy under a number of its
   * own. A workspace whose notes are not in its object has no counter, so its copies stay as they are.
   */
  const onCopy = async (notes, copies, isOn) =>
    (notes.asks ? numbering.onCopy(copies, hostOf(notes, isOn)) : copies.map(({ content }) => content));

  /**
   * After an app save: give the project its id, or put back the one the save dropped, as a merge on the saved version.
   * `committed` is `{text, etag}`; `before` the note's text before the save (null for a new note), `tier` who sees it, `by` the word its
   * log line has for the writer.
   * Runs behind the answer; returns the work's promise for a host without one, and tests.
   */
  function afterSave(notes, { path, committed, before, tier, by }, isOn) {
    if (typeof committed?.etag !== "string") return null;
    const needed = numbering.afterSave({ path, text: committed.text, before }, labelOf(notes));
    if (needed === null) return null;
    const work = numbering.stamp(needed, {
      ...hostOf(notes, isOn),
      newProject: (at, content) => (notes.judges ? newLines(notes, { path: at, tier, content, by }) : null),
    });
    notes.later(work);
    return work;
  }

  /**
   * One pass of the backfill: every project the caller may see that holds no id, oldest first, given the next number.
   * `dryRun` counts and writes nothing. `{served: false}` where the workspace's notes are not in its object.
   *
   * @returns {Promise<{served: boolean, total: number, had: number, numbered: number, skipped: number, left: number, duplicates: number, first: string|null, last: string|null, renumbered?: Array<{path: string, from: string, to: string}>, unsettled?: Array<{id: string, notes: Array<string>}>, more?: boolean, wasOff?: boolean}>}
   */
  async function fillPage(notes, { dryRun = false, budgetMs = PASS_MS, now = Date.now, after } = {}) {
    const empty = { served: false, total: 0, had: 0, numbered: 0, skipped: 0, left: 0, duplicates: 0, first: null, last: null };
    if (!notes.asks) return empty;
    if (!validAfter(after) || (dryRun && after !== undefined)) return { served: false, error: "stale_cursor" };
    const budget = passBudget(now, budgetMs);
    if (!budget.read()) return stopped();
    const roots = await projectRootsOf(notes);
    if (!budget.read()) return stopped();
    const answer = await notes.all({ surface: "mcp", roots, label: labelOf(notes), purpose: dryRun ? "preview" : "backfill" });
    if (answer?.error) return { served: false, error: answer.error };
    if (!answer || !Array.isArray(answer.projects)) return empty;
    const order = await passOrder(notes.workspace, answer.projects, "number", after);
    if (order.error) return { served: false, error: order.error };
    if (!budget.live()) return stopped();
    const host = {
      ...hostOf(notes),
      budget,
      // The copy is made where the owner's pass can judge access.
      async numbered(path) {
        if (!notes.judges) return null;
        return (await writeBeside(notes, path, { roots, budget }).catch(() => null))?.skipped ?? null;
      },
    };
    const { projects, top } = answer;
    const { result: counts, at } = await numbering.fill({ projects, top, start: order.start, dryRun, maxWrites: notes.batch }, host);
    const result = { served: true, ...counts };
    const repeats = Array.isArray(answer.repeats) ? answer.repeats : [];
    if (dryRun) {
      if (repeats.length > 0) result.unsettled = repeats.map(({ id, notes }) => ({ id, notes: notes.map(({ path }) => path) }));
      if (answer.off) result.wasOff = true;
      return result;
    }
    if (at < projects.length) {
      if (at === order.start) return { ...result, error: "query_budget_exceeded" };
      result.after = order.cursor(at);
    } else if (repeats.length > 0) {
      // Once every project has a number: the copies holding another project's.
      const left = notes.batch - counts.numbered - counts.skipped;
      Object.assign(result, await numbering.settle({ repeats, projects: new Set(projects.map(({ path }) => path)), off: answer.off ?? null, top: Number.isSafeInteger(top) ? top : 0, maxWrites: left }, host));
    }
    notes.said("project_ids_backfill", { total: result.total, had: result.had, numbered: result.numbered, skipped: result.skipped, left: result.left, duplicates: result.duplicates, ...(result.renumbered ? { renumbered: result.renumbered.length, unsettled: result.unsettled.length } : {}) });
    return result;
  }

  return Object.freeze({ pathForId, onWrite, onCopy, afterSave, fillPage });
}
