/**
 * Stable project ids, given by the gateway (`docs/decisions/app-and-console/project-ids.md`; `projectPaths.js` says which note holds
 * one, `projects/object/projectIdFacts.js` keeps the counter).
 *
 *  - **A save** (`projectIdForWrite`, from `write_note`): a project's note saved with no id gets the next one in the
 *    same save; a save that drops or changes the id of a note that had one gets the stored id back, since the number is
 *    the project's identity. Context alone hands out numbers: an id under this workspace's label typed into a note that
 *    had none, anywhere, or any id typed into a projects folder's note, is replaced by the next one, so a copied
 *    template or project brings no duplicate; another label elsewhere (`id: ENG-42`) is left as written. An `id:` line
 *    left blank asks for one, in any note: the save fills it (Dev, 2026-12-07).
 *  - **An app save** (`stampProjectIdAfterSave`, from `/files/write`): the same, written just behind the save as its
 *    own merge, so the editor's next save keeps it (as `notes/dateStamp.js` stamps dates).
 *  - **A copy** (`projectIdsForCopies`, from the app's Copy and Duplicate): a copied project gets a number of its own in
 *    the same step, and the original keeps its own.
 *  - **The backfill** (`fillProjectIdsPage`, `manage` action `project_ids`): every project with no id, oldest first,
 *    the archive included. It writes one `id:` line into each and nothing else, and logs its count. Then a copy that
 *    holds another project's number gets its own, where it is certain which is the copy (`packages/projects/repeats.js`).
 *
 * Which notes get an id is the Projects app's (`packages/projects/numbering.js`). This hands it the counter, the facts and
 * the reads and writes of one store. Nothing here decides who may write: every path runs after the save's own checks, or is the owner's.
 */

import { readDocument as readCollaborationDocument, eligible as collaborationEligible } from "@context/collaboration";
import { passBudget, passOrder, stopped, PASS_MS, PASS_WRITES } from "./pass.js";
import { validAfter } from "../../../../packages/projects/numberProjects.js";
import { isEncryptedNote } from "../encryption.js";
import { factJobs } from "../tree/facts.js";
import { conditionalNotes } from "../apps/atomic.js";
import { projectsApp } from "../../../../packages/projects/manifest.js";
import { projectNumbering } from "../../../../packages/projects/numbering.js";
import { announceCommittedToPresence } from "../live/presence.js";
import { newProjectLines, writeLifecycleBeside } from "./lifecycleOnCreate.js";
import { effectiveVisibility } from "../privacy/engine.js";
import {
  formatProjectId,
  frontNoteCandidates,
  frontNoteOf,
  asksForProjectId,
  isProjectId,
  placeIsProject,
  projectIdLabel,
  projectIdIn,
  projectIdNumber,
  projectIdPrefix,
  projectPlace,
  projectRoots,
  DEFAULT_PROJECT_ROOTS,
} from "./projectPaths.js";

/** A backfill pass stops starting notes after this long, and says to call again. */
export const FILL_BUDGET_MS = PASS_MS;

const numbering = projectNumbering({
  roots: DEFAULT_PROJECT_ROOTS,
  projectPlace,
  placeIsProject,
  frontNoteCandidates,
  frontNoteOf,
  projectIdIn,
  projectIdNumber,
  projectIdLabel,
  asksForProjectId,
  formatProjectId,
  sealed: isEncryptedNote,
});

/** Every caller but a save hook runs only where the app is on already. */
const always = async () => true;

/** A structured line: the workspace and counts, never a path or a word of a note. */
function said(store, event, fields = {}) {
  try {
    console.log(JSON.stringify({ event, ...(typeof store?.actor?.workspaceId === "string" ? { workspace: store.actor.workspaceId } : {}), ...fields }));
  } catch {
    // Saying it never fails the save.
  }
}

/** The projects folders here: the usual two, and the folder doing the projects job. */
export async function projectRootsOf(store) {
  const jobs = await factJobs(store).catch(() => null);
  const job = jobs?.jobs?.projects;
  return projectRoots(typeof job === "string" ? [job] : []);
}

/** The workspace's id label: its name in capitals. */
const prefixOf = (store) => projectIdPrefix(store?.actor?.workspaceSlug);

/** The next number from the workspace's object, or null where the object does not answer (no id this save). */
export async function nextProjectNumber(store, floor = 0) {
  if (typeof store?.objectFacts !== "function") return null;
  const answer = await store.objectFacts({ ask: "projectIdNext", floor, label: prefixOf(store) }).catch(() => null);
  return Number.isSafeInteger(answer?.n) && answer.n > 0 ? answer.n : null;
}

/** `count` numbers from one ask, fewer where fewer are free, none where the object does not answer. */
async function nextProjectNumbers(store, count) {
  if (typeof store?.objectFacts !== "function") return [];
  const answer = await store.objectFacts({ ask: "projectIdNext", count, label: prefixOf(store) }).catch(() => null);
  // An object from before `count` answers one number alone.
  const numbers = Array.isArray(answer?.ns) ? answer.ns : [answer?.n];
  return numbers.filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, count);
}

/**
 * The note of the project whose id names the same number as `asked`, asked under any prefix, among this workspace's own
 * ids (its labels, `projects/object/projectIdFacts.js`), or null: when `asked` is no id,
 * the object does not answer, or no project (or more than one) the caller may see holds it.
 */
export async function projectPathForId(store, asked) {
  if (!isProjectId(asked) || typeof store?.objectFacts !== "function") return null;
  try {
    const answer = await store.objectFacts({ ask: "projectIdFind", n: projectIdNumber(asked), label: prefixOf(store) });
    return Array.isArray(answer?.paths) && answer.paths.length === 1 ? answer.paths[0] : null;
  } catch {
    return null;
  }
}

/** What the notes at `paths` say in their front matter, or null when the object refuses to answer. */
async function noteFacts(store, paths) {
  const answer = typeof store?.objectFacts === "function" ? await store.objectFacts({ ask: "props", projectList: true, paths }).catch(() => null) : null;
  if (answer?.error) return null;
  return (Array.isArray(answer?.props) ? answer.props : []).map((entry) => {
    try {
      return { path: entry.path, properties: typeof entry.props === "string" ? JSON.parse(entry.props)?.properties ?? {} : {} };
    } catch {
      return { path: entry.path, properties: {} };
    }
  });
}

/** What the app's numbering may use of `store`. A write is conditional, on the version it read, and announced. */
function hostOf(store, isOn = always) {
  return {
    label: prefixOf(store),
    writer: store?.actor?.name,
    isOn,
    roots: () => projectRootsOf(store),
    noteFacts: (paths) => noteFacts(store, paths),
    next: (floor) => nextProjectNumber(store, floor),
    nextOf: (count) => nextProjectNumbers(store, count),
    said: (event, fields) => said(store, event, fields),
    async read(path) {
      const current = await readCollaborationDocument(store, path);
      return typeof current?.text === "string" && collaborationEligible(path, current.text) ? current : null;
    },
    async replace(path, etag, text) {
      const saved = await conditionalNotes(store, projectsApp).replace(path, etag, text);
      await announceCommittedToPresence(store, path, saved).catch(() => null);
    },
  };
}

/** `write_note`'s text with the project's id kept or given, before it is stored. `storedBody` is the note now (null for a new note). */
export function projectIdForWrite(store, path, content, storedBody, isOn = always) {
  return numbering.onWrite({ path, content, stored: storedBody }, hostOf(store, isOn));
}

/**
 * What copies of notes are stored with (`[{path, content}]` → their texts), each project's copy under a number of its
 * own. A workspace whose notes are not in its object has no counter, so its copies stay as they are.
 */
export async function projectIdsForCopies(store, notes, isOn = always) {
  if (typeof store?.objectFacts !== "function") return notes.map(({ content }) => content);
  return numbering.onCopy(notes, hostOf(store, isOn));
}

/**
 * After an app save (`live/noteWriteRoute.js`): give the project its id, or put back the one the save dropped, as a
 * merge on the saved version. `committed` is `{text, etag}`; `before` the note's text before the save (null for a new
 * note). Runs behind the answer (`store.defer`); returns the work's promise for a host without one, and tests.
 */
export function stampProjectIdAfterSave(store, path, committed, before, access = null, isOn = always) {
  if (typeof committed?.etag !== "string") return null;
  const needed = numbering.afterSave({ path, text: committed.text, before }, prefixOf(store));
  if (needed === null) return null;
  const work = numbering.stamp(needed, {
    ...hostOf(store, isOn),
    newProject: (at, content) => (access === null ? null : newProjectLines(store, at, { ...access, content })),
  });
  if (typeof store?.defer === "function") {
    try {
      store.defer(work);
    } catch {
      // A host that refuses waitUntil still runs the work, unawaited.
    }
  }
  return work;
}

/**
 * One pass of the backfill: every project the caller may see that holds no id, oldest first, given the next number.
 * `dryRun` counts and writes nothing. `{served: false}` where the workspace's notes are not in its object.
 *
 * @returns {Promise<{served: boolean, total: number, had: number, numbered: number, skipped: number, left: number, duplicates: number, first: string|null, last: string|null, renumbered?: Array<{path: string, from: string, to: string}>, unsettled?: Array<{id: string, notes: Array<string>}>, more?: boolean, wasOff?: boolean}>}
 */
export async function fillProjectIdsPage(store, { dryRun = false, budgetMs = FILL_BUDGET_MS, now = Date.now, access = null, after } = {}) {
  const empty = { served: false, total: 0, had: 0, numbered: 0, skipped: 0, left: 0, duplicates: 0, first: null, last: null };
  if (typeof store?.objectFacts !== "function") return empty;
  if (!validAfter(after) || (dryRun && after !== undefined)) return { served: false, error: "stale_cursor" };
  const budget = passBudget(now, budgetMs);
  if (!budget.read()) return stopped();
  const roots = await projectRootsOf(store);
  if (!budget.read()) return stopped();
  const answer = await store.objectFacts({ ask: "projectIds", surface: "mcp", roots, label: prefixOf(store), purpose: dryRun ? "preview" : "backfill" });
  if (answer?.error) return { served: false, error: answer.error };
  if (!answer || !Array.isArray(answer.projects)) return empty;
  const order = await passOrder(store, answer.projects, "number", after);
  if (order.error) return { served: false, error: order.error };
  if (!budget.live()) return stopped();
  const host = {
    ...hostOf(store),
    budget,
    // The copy is made where the owner's pass can judge access (`lifecycleOnCreate.js`).
    async numbered(path) {
      if (access === null || !Array.isArray(access.rules)) return null;
      const tier = effectiveVisibility(path, access.rules, access.overrides);
      return (await writeLifecycleBeside(store, path, { ...access, tier, roots, budget }).catch(() => null))?.skipped ?? null;
    },
  };
  const { projects, top } = answer;
  const { result: counts, at } = await numbering.fill({ projects, top, start: order.start, dryRun, maxWrites: PASS_WRITES }, host);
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
    const left = PASS_WRITES - counts.numbered - counts.skipped;
    Object.assign(result, await numbering.settle({ repeats, projects: new Set(projects.map(({ path }) => path)), off: answer.off ?? null, top: Number.isSafeInteger(top) ? top : 0, maxWrites: left }, host));
  }
  said(store, "project_ids_backfill", { total: result.total, had: result.had, numbered: result.numbered, skipped: result.skipped, left: result.left, duplicates: result.duplicates, ...(result.renumbered ? { renumbered: result.renumbered.length, unsettled: result.unsettled.length } : {}) });
  return result;
}
