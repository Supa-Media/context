/**
 * Stable project ids, given by the gateway (`docs/decisions/app-and-console/project-ids.md`; `projectPaths.js` says which note holds
 * one, `workspaceStore/projectIdFacts.js` keeps the counter).
 *
 *  - **A save** (`projectIdForWrite`, from `write_note`): a project's note saved with no id gets the next one in the
 *    same save; a save that drops or changes the id of a note that had one gets the stored id back, since the number is
 *    the project's identity. Context alone hands out numbers: an id under this workspace's label typed into a note that
 *    had none, anywhere, or any id typed into a projects folder's note, is replaced by the next one, so a copied
 *    template or project brings no duplicate; another label elsewhere (`id: ENG-42`) is left as written. An `id:` line
 *    left blank asks for one, in any note: the save fills it (Dev, 2026-12-07).
 *  - **An app save** (`stampProjectIdAfterSave`, from `/files/write`): the same, written just behind the save as its
 *    own merge, so the editor's next save keeps it (as `notes/dateStamp.js` stamps dates).
 *  - **The backfill** (`fillProjectIdsPage`, `manage` action `project_ids`): every project with no id, oldest first,
 *    the archive included. It writes one `id:` line into each and nothing else, and logs its count.
 *
 * Nothing here decides who may write: every path runs after the save's own checks, or is the owner's.
 */

import { readDocument as readCollaborationDocument, eligible as collaborationEligible } from "@context/collaboration";
import { passBudget, passOrder, stopped, validAfter, PASS_MS, PASS_WRITES } from "./pass.js";
import { setNoteProperty } from "../lists.js";
import { noteProperties } from "../lists/properties.js";
import { isEncryptedNote } from "../encryption.js";
import { factJobs } from "../tree/facts.js";
import { conditionalNotes } from "../apps/atomic.js";
import { projectsApp } from "../../../../packages/projects/manifest.js";
import { announceCommittedToPresence } from "../live/presence.js";
import { newProjectLines, withOwner, projectFieldsApply, writeLifecycleBeside } from "./lifecycleOnCreate.js";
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
  PROJECT_ID_KEY,
} from "./projectPaths.js";

/** A backfill pass stops starting notes after this long, and says to call again. */
export const FILL_BUDGET_MS = PASS_MS;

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

/**
 * Whether `path` could hold a project's id, before the folder jobs are asked: under the usual projects folders, or
 * under a folder whose name says projects (`Work/Projects/`, `2 - Projects/`). Asking the jobs on every other save
 * would add a round trip to nearly every save for the rare projects folder named otherwise; its projects still get
 * their ids from the backfill, which asks.
 */
function mayBeProjectNote(path) {
  if (projectPlace(path, DEFAULT_PROJECT_ROOTS) !== null) return true;
  const depth = path.replace(/^archive\//i, "").split("/").length;
  return depth >= 2 && depth <= 6 && /project/i.test(path.slice(0, path.lastIndexOf("/")));
}

/** The workspace's id label: its name in capitals. */
const prefixOf = (store) => projectIdPrefix(store?.actor?.workspaceSlug);

/** The next number from the workspace's object, or null where the object does not answer (no id this save). */
export async function nextProjectNumber(store, floor = 0) {
  if (typeof store?.objectFacts !== "function") return null;
  const answer = await store.objectFacts({ ask: "projectIdNext", floor, label: prefixOf(store) }).catch(() => null);
  return Number.isSafeInteger(answer?.n) && answer.n > 0 ? answer.n : null;
}

/**
 * The note of the project whose id names the same number as `asked`, asked under any prefix, among this workspace's own
 * ids (its labels, `workspaceStore/projectIdFacts.js`), or null: when `asked` is no id,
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

/**
 * Whether the note at `path`, saved as `text`, is a project whose id lives in it: in a projects folder's shape, a
 * status where one is needed, and (for a folder) the first front note it holds, with no other front note there
 * holding an id already.
 */
async function holdsProjectId(store, path, text) {
  if (!mayBeProjectNote(path)) return false;
  const place = projectPlace(path, await projectRootsOf(store));
  if (!placeIsProject(place, noteProperties(text))) return false;
  if (place.kind === "note") return true;
  const siblings = frontNoteCandidates(place.folder).filter((candidate) => candidate.toLowerCase() !== path.toLowerCase());
  const answer = typeof store?.objectFacts === "function" ? await store.objectFacts({ ask: "props", projectList: true, paths: siblings }).catch(() => null) : null;
  if (answer?.error) return false;
  const present = Array.isArray(answer?.props) ? answer.props : [];
  const parse = (entry) => {
    try {
      return typeof entry.props === "string" ? JSON.parse(entry.props)?.properties ?? {} : {};
    } catch {
      return {};
    }
  };
  if (present.some((entry) => projectIdNumber(parse(entry)[PROJECT_ID_KEY]) !== null)) return false;
  return frontNoteOf([path, ...present.map((entry) => entry.path)]) === path;
}

/**
 * Whether `text`, saved at `path` on a note that had no id, brings one for Context to number: an `id:` line left
 * blank, anywhere (the ask), or a typed or copied id that could be one of this workspace's own, which is replaced with
 * the next number so no duplicate lands: one under this workspace's label, wherever it sits, or any in a projects
 * folder. Another label outside one (`id: ENG-42` from a ticket import, a template, an agent's issue) is somebody
 * else's field, and is left as written (Bug Basher's review of context#474).
 */
function bringsId(store, path, text) {
  const properties = noteProperties(text);
  if (asksForProjectId(properties)) return true;
  const label = projectIdLabel(properties[PROJECT_ID_KEY]);
  return label !== null && (label === prefixOf(store) || mayBeProjectNote(path));
}

/** `text` with its id line set to `id`, or null where the front matter cannot take it safely. */
function withId(text, id) {
  const set = setNoteProperty(text, PROJECT_ID_KEY, id);
  return "error" in set ? null : set.text;
}

/**
 * `write_note`'s text with the project's id kept or given, before it is stored. `storedBody` is the note now (null for
 * a new note). Unchanged wherever it is no project's note, it is sealed, or the object gives no number. A new number is
 * given only where Projects `isOn`, asked last; a kept one is put back either way.
 */
export async function projectIdForWrite(store, path, content, storedBody, isOn = always) {
  if (typeof content !== "string" || isEncryptedNote(content) || (typeof storedBody === "string" && isEncryptedNote(storedBody))) return content;
  try {
    const kept = storedBody === null ? null : projectIdIn(storedBody);
    if (kept !== null) {
      // The number is the project's identity: a rewrite that dropped or changed it gets it back.
      return projectIdIn(content) === kept ? content : (withId(content, kept) ?? content);
    }
    if (!bringsId(store, path, content) && !(await holdsProjectId(store, path, content))) return content;
    if (!(await isOn())) return content;
    const n = await nextProjectNumber(store);
    if (n === null) return content;
    const next = withId(content, formatProjectId(prefixOf(store), n));
    if (next === null) return content;
    said(store, "project_id_given", { by: "write", n });
    return next;
  } catch {
    // An id is never worth a failed save: the backfill gives it later.
    return content;
  }
}

/**
 * After an app save (`live/noteWriteRoute.js`): give the project its id, or put back the one the save dropped, as a
 * merge on the saved version. `committed` is `{text, etag}`; `before` the note's text before the save (null for a new
 * note). Runs behind the answer (`store.defer`); returns the work's promise for a host without one, and tests.
 */
export function stampProjectIdAfterSave(store, path, committed, before, access = null, isOn = always) {
  if (typeof committed?.text !== "string" || typeof committed.etag !== "string" || isEncryptedNote(committed.text)) return null;
  const kept = typeof before === "string" && !isEncryptedNote(before) ? projectIdIn(before) : null;
  const now = projectIdIn(committed.text);
  if (kept !== null && now === kept) return null;
  // A note that had none: an id line it brings (blank, or typed or copied under this workspace's label) is numbered.
  const brought = kept === null && bringsId(store, path, committed.text);
  if (kept === null && !brought && (now !== null || !mayBeProjectNote(path))) return null;
  const work = (async () => {
    try {
      if (kept === null && !brought && !(await holdsProjectId(store, path, committed.text))) return "not_project";
      if (kept === null && !(await isOn())) return "app_off";
      // Read as the editing history has it: a later save waiting its turn gets the id on its own.
      const current = await readCollaborationDocument(store, path);
      if (typeof current?.text !== "string" || current.text !== committed.text || !collaborationEligible(path, current.text)) return "superseded";
      const n = kept === null ? await nextProjectNumber(store) : null;
      const id = kept ?? (n === null ? null : formatProjectId(prefixOf(store), n));
      if (id === null) return "no_number";
      const numbered = withId(current.text, id);
      if (numbered === null) return "skipped";
      // A new project (`lifecycleOnCreate.js`): a blank owner is the person saving, in the same merge.
      const fresh = kept === null && projectFieldsApply(path);
      const text = fresh ? withOwner(numbered, store?.actor?.name) : numbered;
      const result = await conditionalNotes(store, projectsApp).replace(path, current.etag, text);
      await announceCommittedToPresence(store, path, result);
      said(store, "project_id_given", { by: kept === null ? "app" : "app_kept", ...(n === null ? {} : { n }) });
      if (fresh && access !== null) await newProjectLines(store, path, { ...access, content: text });
      return "stamped";
    } catch (error) {
      // A later save landed first: it gets the id on its own save.
      said(store, "project_id_skipped", { by: "app", code: String(error?.code ?? "error").slice(0, 40) });
      return "skipped";
    }
  })();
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
 * @returns {Promise<{served: boolean, total: number, had: number, numbered: number, skipped: number, left: number, duplicates: number, first: string|null, last: string|null}>}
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
  const numbers = answer.projects.map((project) => projectIdNumber(project.id)).filter((n) => n !== null);
  const counts = new Map();
  for (const n of numbers) counts.set(n, (counts.get(n) ?? 0) + 1);
  const duplicates = [...counts.values()].filter((count) => count > 1).length;
  const missing = answer.projects.filter((project) => project.id === null);
  const result = { served: true, total: answer.projects.length, had: numbers.length, numbered: 0, skipped: 0, left: missing.length, duplicates, first: null, last: null };
  if (dryRun) return result;
  // Above every number already written, by hand or by an earlier counter, so none is handed out twice.
  // `top` counts the ids outside the projects folders too (one a person asked for, in an area).
  const floor = numbers.reduce((top, n) => Math.max(top, n), Number.isSafeInteger(answer.top) ? answer.top : 0);
  const prefix = prefixOf(store);
  let attempts = 0;
  let i = order.start;
  for (; i < answer.projects.length; i++) {
    const project = answer.projects[i];
    if (project.id !== null) continue;
    if (attempts++ >= PASS_WRITES || !budget.read()) break;
    try {
      const current = await readCollaborationDocument(store, project.path);
      if (typeof current?.text !== "string" || !collaborationEligible(project.path, current.text) || isEncryptedNote(current.text) || projectIdIn(current.text) !== null) {
        result.skipped += 1;
        continue;
      }
      if (!budget.consume(current.text) || !budget.read()) break;
      const n = await nextProjectNumber(store, floor);
      if (n === null || !budget.live()) break;
      const id = formatProjectId(prefix, n);
      const text = withId(current.text, id);
      if (text === null) {
        result.skipped += 1;
        continue;
      }
      const saved = await conditionalNotes(store, projectsApp).replace(project.path, current.etag, text);
      result.numbered += 1;
      await announceCommittedToPresence(store, project.path, saved).catch(() => null);
      // Its lifecycle too, where the owner's pass can judge access (`lifecycleOnCreate.js`): the id-giving save's copy.
      if (access !== null && Array.isArray(access.rules)) {
        const tier = effectiveVisibility(project.path, access.rules, access.overrides);
        const copy = await writeLifecycleBeside(store, project.path, { ...access, tier, roots, budget }).catch(() => null);
        if (copy?.skipped === "budget") result.deferredLifecycle = true;
      }
      result.first ??= id;
      result.last = id;
    } catch (error) {
      if (error?.code === "WRITE_BUDGET_EXCEEDED") break;
      // A note somebody is saving right now: the next pass gives it its id.
      result.skipped += 1;
    }
  }
  result.left -= result.numbered + result.skipped;
  if (i < answer.projects.length) {
    if (!i || i === order.start) return { ...result, error: "query_budget_exceeded" };
    result.after = order.cursor(i);
  }
  said(store, "project_ids_backfill", { total: result.total, had: result.had, numbered: result.numbered, skipped: result.skipped, left: result.left, duplicates });
  return result;
}
