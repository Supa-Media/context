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
 */

import { conditionalNotes } from "../apps/atomic.js";
import { projectsApp } from "../../../../packages/projects/manifest.js";
import { passBudget, passOrder, stopped, validAfter, PASS_MS, PASS_WRITES, PASS_CHECKS, PROJECT_PAGE } from "./pass.js";
import { noteProperties } from "../lists/properties.js";
import { setNoteProperty } from "../lists/setProperty.js";
import { isEncryptedNote } from "../encryption.js";
import { canSee, effectiveVisibility, visibilityOf } from "../privacy/engine.js";
import { parseSheet, serializeSheet } from "../sheets/csv.js";
import { persistExactVisibility } from "../privacy/state.js";
import { activityBot } from "../live/activityBot.js";
import { DEFAULT_PROJECT_ROOTS, projectIdIn, projectPlace } from "./projectPaths.js";
import { projectRootsOf } from "./projectIds.js";
import { lifecycleGraph } from "./graphSteps.js";
import { RUN_COLUMN } from "./seatSteps.js";

export const LIFECYCLE_FILE = "lifecycle.csv";
/** The columns a project's own copy keeps where each step stands (`lifecycle.ts`). */
export const STATE_COLUMNS = Object.freeze(["state", "by", "at", "link", "approved"]);
/** The step a new project starts at. */
const FIRST_STEP = "brief";
/** The owner cell a template leaves for the project's owner to fill. */
// Templates opt in explicitly. Never replace an independent reviewer or
// carry assignments into an approval column. When planning has no builder
// yet the lead keeps the task until the sheet records the assignment.
function expandOwner(cell, owner, builder) {
  const names = String(cell ?? "").split(";").map(name => name.trim());
  if (!names.some(name => /^project (owner|builder)$/i.test(name))) return cell;
  return [...new Set(names.map(name => {
    if (plainName(name) === "project builder") return builder || owner || name;
    if (plainName(name) === "project owner") return owner || name;
    return name;
  }).filter(Boolean))].join("; ");
}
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

/** Whether `path` is under the archive. */
const archived = (path) => path.toLowerCase().startsWith("archive/");

/**
 * Where the lifecycle of the project whose note is `path` goes, or null: beside a project folder's or sub-project
 * folder's front note, or beside a single-note project as `<name>.lifecycle.csv`; never under `archive/` or a `_` folder.
 */
export function lifecyclePathFor(path, roots = DEFAULT_PROJECT_ROOTS) {
  if (typeof path !== "string" || archived(path)) return null;
  const place = projectPlace(path, roots);
  if (place === null) return null;
  // A single-note project's own copy sits beside it as `projects/x.lifecycle.csv`, never on the folder's shared
  // `projects/lifecycle.csv` (Steve Jobs, t_r6vo, matching the app's `lifecyclePathOf`, context#513).
  if (place.kind === "note") return `${path.replace(/\.[^./]+$/, "")}.${LIFECYCLE_FILE}`;
  return `${place.folder}/${LIFECYCLE_FILE}`;
}

/** Whether `path` is a project's note that the owner fill and the field check apply to: anywhere but the archive or a `_` folder. */
export function projectFieldsApply(path) {
  return typeof path === "string" && !archived(path) && !path.split("/").slice(0, -1).some((part) => part.startsWith("_"));
}

/** The `lifecycle.csv` paths above a project folder, nearest first: `projects/a/b` → `projects/a/…`, `projects/…`, `lifecycle.csv`. */
export function templateCandidates(folder) {
  const parts = folder.split("/");
  const paths = [];
  for (let end = parts.length - 1; end >= 0; end -= 1) paths.push([...parts.slice(0, end), LIFECYCLE_FILE].join("/"));
  return paths;
}

const plainName = (name) => String(name ?? "").trim().toLowerCase();

/**
 * The template's text as a new project's copy, or null when it reads as no lifecycle (no `id` and `step` columns, no
 * steps, or a broken sheet). Definition columns are kept as written; the state columns are added where missing and
 * every one emptied; `brief` (else the first step) is `active` and the rest `waiting`.
 */
export function lifecycleCopy(templateText, { owner = null, builder = null } = {}) {
  const sheet = parseSheet(templateText);
  if (sheet.tooLarge || sheet.errors.some((error) => error.lossy) || sheet.columns.length === 0) return null;
  const named = (name) => sheet.columns.find((column) => plainName(column.name) === name);
  const id = named("id");
  const step = named("step");
  if (id === undefined || step === undefined) return null;
  const rows = sheet.rows.filter((row) => String(row[id.name] ?? "").trim() !== "" && String(row[step.name] ?? "").trim() !== "");
  if (rows.length === 0) return null;
  if (named("assignee") && named("depends_on") && named("evidence")) {
    const plan = rows.map(row => ({ ...row, state: row.blocked_by ? "blocked" : "pending", evidence: "" }));
    const { eligible, problem } = lifecycleGraph(plan);
    if (problem) return null;
    for (const row of plan) if (eligible.has(row.id)) row.state = "ready";
    return serializeSheet({ columns: sheet.columns, rows: plan });
  }
  const columns = [...sheet.columns];
  for (const name of STATE_COLUMNS) if (named(name) === undefined) columns.push({ name, type: "text" });
  const stateOf = (name) => columns.find((column) => plainName(column.name) === name).name;
  const ownerColumn = named("owner");
  const waitingOn = named("waiting_on");
  const run = named(RUN_COLUMN);
  const type = named("type");
  const repairer = typeof builder === "string" ? builder.trim() : "";
  const verification = (row) => type && plainName(row[type.name]) === "verification";
  if (!named("builder") && repairer && rows.some(verification)) columns.push({ name: "builder", type: "text" });
  const builderColumn = columns.find((column) => plainName(column.name) === "builder");
  const first = rows.findIndex((row) => plainName(row[id.name]) === FIRST_STEP);
  const active = first < 0 ? 0 : first;
  const filled = typeof owner === "string" && owner.trim() !== "" ? owner.trim() : null;
  const copied = rows.map((row, at) => {
    const next = { ...row };
    for (const name of STATE_COLUMNS) next[stateOf(name)] = "";
    if (run) next[run.name] = "";
    if (waitingOn) next[waitingOn.name] = "";
    if (builderColumn) next[builderColumn.name] = verification(row) ? repairer : "";
    next[stateOf("state")] = at === active ? "active" : "waiting";
    if (ownerColumn) next[ownerColumn.name] = expandOwner(row[ownerColumn.name], filled, repairer);
    return next;
  });
  return serializeSheet({ columns, rows: copied });
}

/** A note's owner, as its front matter names it, or null. */
function ownerIn(properties, field = "owner") {
  const value = properties?.[field];
  const first = Array.isArray(value) ? value.find((each) => typeof each === "string" && each.trim() !== "") : value;
  return typeof first === "string" && first.trim() !== "" ? first.trim() : null;
}

/** Which of owner, priority (P0 to P4) and builder a project's front matter leaves out, in that order. */
export function missingFields(properties) {
  const text = (value) => (Array.isArray(value) ? value.join(", ") : value === null || value === undefined ? "" : String(value)).trim();
  const missing = [];
  if (ownerIn(properties) === null) missing.push("owner");
  if (!/^p[0-4]$/i.test(text(properties?.priority))) missing.push("priority");
  if (text(properties?.builder) === "") missing.push("builder");
  return missing;
}

/** The answer's line for a project that leaves fields out, or null when none is missing. */
export function missingFieldsLine(missing) {
  if (!Array.isArray(missing) || missing.length === 0) return null;
  const words = missing.map((field) => (field === "priority" ? "priority (P0 to P4)" : field));
  const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
  return `project: no ${list} yet. Set ${missing.map((field) => `${field}:`).join(", ")} in its front matter.`;
}

/** `text` with a blank or missing `owner:` set to `owner`; unchanged where it names one, or cannot take it safely. */
export function withOwner(text, owner) {
  if (typeof text !== "string" || typeof owner !== "string" || owner.trim() === "") return text;
  if (ownerIn(noteProperties(text)) !== null) return text;
  const set = setNoteProperty(text, "owner", owner.trim());
  return "error" in set ? text : set.text;
}

/**
 * Write the lifecycle beside a project's front note `path`, where none is there. `access` is the writer's
 * `{scope, rules, overrides}`, and `tier` the front note's own visibility; without `access` (the owner's backfill) the
 * rules are still needed, for the visibility checks.
 *
 * @returns {Promise<{wrote: string} | {skipped: string, path?: string} | null>} null where `path` gets none at all
 */
export async function writeLifecycleBeside(store, path, { scope = "private", rules = [], overrides, tier, owner = null, builder = null, roots = DEFAULT_PROJECT_ROOTS, budget = passBudget(Date.now, PASS_MS, 16) } = {}) {
  const target = lifecyclePathFor(path, roots);
  if (target === null || typeof store?.put !== "function") return null;
  try {
    if (!budget.read()) return { skipped: "budget" };
    if ((await store.get(target)) !== null) return { skipped: "exists", path: target };
    // The copy is seen as the front note is, never more widely: its folder's tier where that is the note's, else
    // pinned private as the note is (a private note in a team folder), before its bytes land, as `write.js` does.
    const inherited = visibilityOf(target, rules);
    const pin = tier === "private" && inherited === "team" && store.rowAccess !== undefined;
    if (tier !== undefined && tier !== inherited && !pin) {
      said(store, "lifecycle_skipped", { reason: "visibility" });
      return { skipped: "visibility", path: target };
    }
    const shown = pin ? "private" : inherited;
    let template = null;
    // Above the copy: a folder's own file is the copy, so its search starts one folder up; a single note's starts beside it.
    const dir = target.slice(0, target.lastIndexOf("/"));
    const above = target.endsWith(`/${LIFECYCLE_FILE}`) ? templateCandidates(dir) : [`${dir}/${LIFECYCLE_FILE}`, ...templateCandidates(dir)];
    for (const candidate of above) {
      // Only one the writer may see, and no narrower than the copy, so no template's words reach anyone new.
      if (!canSee(candidate, scope, rules, overrides)) continue;
      if (shown === "team" && visibilityOf(candidate, rules) !== "team") continue;
      if (!budget.read()) return { skipped: "budget" };
      const found = await store.get(candidate);
      if (found === null) continue;
      if (!budget.live() || !budget.fits(found.size)) return { skipped: "budget" };
      const text = await found.text();
      if (!budget.consume(text)) return { skipped: "budget" };
      if (isEncryptedNote(text)) continue;
      const copy = lifecycleCopy(text, { owner, builder });
      if (copy !== null) {
        template = copy;
        break;
      }
    }
    if (template === null) {
      said(store, "lifecycle_skipped", { reason: "no_template" });
      return { skipped: "no_template", path: target };
    }
    if (!budget.live()) return { skipped: "budget" };
    if (pin) await persistExactVisibility(store, target, "private");
    const put = await conditionalNotes(store, projectsApp).create(target, template, shown);
    if (!put) return { skipped: "exists", path: target };
    said(store, "lifecycle_written", { by: scope });
    return { wrote: target };
  } catch (error) {
    // A lifecycle is never worth a failed save: the backfill writes it later.
    said(store, "lifecycle_skipped", { reason: String(error?.code ?? "error").slice(0, 40) });
    return { skipped: "error", path: target };
  }
}

/** The answer's line for what `writeLifecycleBeside` did, or null. */
export function lifecycleLine(result) {
  if (result === null || result === undefined) return null;
  if ("wrote" in result) return `lifecycle: ${result.wrote} written from the template, brief step active`;
  if (result.skipped === "no_template") return `lifecycle: none written, no lifecycle.csv above ${result.path} to copy`;
  if (result.skipped === "budget") return "lifecycle: no copy made within the template lookup limit. Check the nearest template before running a lifecycle backfill.";
  if (result.skipped === "visibility") return `lifecycle: none written, ${result.path} would not be seen as this note is`;
  return null;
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
  const result = { served: true, total: 0, had: 0, written: 0, skipped: 0, left: 0 };
  let attempts = 0;
  let i = order.start;
  // Probe and create in the same bounded pass. The conditional create still
  // checks for a concurrent save. A failed probe is never evidence of absence.
  for (; i < projects.length; i++) {
    if (i - order.start >= PASS_CHECKS || attempts >= PASS_WRITES || !budget.read()) break;
    const { path } = projects[i];
    try {
      if (await store.get(lifecyclePathFor(path, roots))) {
        result.had++;
        continue;
      }
      if (dryRun) {
        result.left++;
        continue;
      }
      if (!budget.read()) break;
      attempts++;
      const front = await store.get(path);
      if (!front) {
        result.skipped++;
        continue;
      }
      if (!budget.live() || !budget.fits(front.size)) break;
      const text = await front.text();
      if (!budget.consume(text)) break;
      const properties = isEncryptedNote(text) ? null : noteProperties(text);
      const done = await writeLifecycleBeside(store, path, { scope: "private", rules, overrides, tier: effectiveVisibility(path, rules, overrides), owner: ownerIn(properties), builder: ownerIn(properties, "builder"), roots, budget });
      if (done?.skipped === "budget") break;
      if (done?.wrote) result.written++;
      else if (done?.skipped === "exists") result.had++;
      else result.skipped++;
    } catch {
      if (dryRun) return { served: false, error: "unavailable" };
      result.skipped++;
    }
  }
  result.total = i - order.start;
  if (i < projects.length) {
    if (!result.total) return stopped();
    result.after = order.cursor(i);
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
  const found = [];
  for (const path of paths) {
    const entry = byPath.get(path);
    if (entry === undefined || entry.sealed) continue;
    let properties = {};
    try {
      properties = typeof entry.props === "string" ? (JSON.parse(entry.props)?.properties ?? {}) : {};
    } catch {
      continue;
    }
    const missing = missingFields(properties);
    if (missing.length > 0) found.push({ path, missing });
  }
  return found;
}

/** The name a blank `owner:` gets: the writer's bot where one is writing, else the connection's person; null when unknown. */
async function writerName(store, path, { as = null, mailbox = null } = {}) {
  const bot = await activityBot(store, { path, mailbox, as }).catch(() => null);
  const name = bot?.name ?? store?.actor?.name;
  return typeof name === "string" && name.trim() !== "" ? name.trim() : null;
}

/**
 * Whether this save is the one that gave a project its id, and its text with a blank `owner:` filled by the writer.
 * `before` is the note now (null when new), `asked` the text the writer sent, `content` the text after
 * `projectIdForWrite`. A project is new here when the note held no id and the save handed it one (a typed id Context
 * left as written, another tracker's, is no project of this workspace's).
 *
 * @returns {Promise<{content: string, newProject: boolean}>}
 */
export async function newProjectFields(store, path, { before, asked, content, as = null, mailbox = null }) {
  const kept = { content, newProject: false };
  if (typeof content !== "string" || isEncryptedNote(content) || (typeof before === "string" && isEncryptedNote(before))) return kept;
  if (!projectFieldsApply(path) || (typeof before === "string" && projectIdIn(before) !== null)) return kept;
  const id = projectIdIn(content);
  if (id === null || id === projectIdIn(asked)) return kept;
  try {
    const owner = ownerIn(noteProperties(content)) === null ? await writerName(store, path, { as, mailbox }) : null;
    return { content: owner === null ? content : withOwner(content, owner), newProject: true };
  } catch {
    return { content, newProject: true };
  }
}

/**
 * After a new project's save: its lifecycle written where none is (`writeLifecycleBeside`), and the answer's lines for
 * that and for the fields it leaves out. `access` is the writer's `{scope, rules, overrides}`; `tier` the note's own
 * visibility; `sealed` a chat home's note, which gets no copy.
 */
export async function newProjectLines(store, path, { scope, rules, overrides, tier, content, sealed = false }) {
  const lines = [];
  try {
    const properties = noteProperties(content);
    if (!sealed) {
      const roots = await projectRootsOf(store).catch(() => DEFAULT_PROJECT_ROOTS);
      const line = lifecycleLine(await writeLifecycleBeside(store, path, { scope, rules, overrides, tier, owner: ownerIn(properties), builder: ownerIn(properties, "builder"), roots }));
      if (line !== null) lines.push(line);
    }
    const missing = missingFieldsLine(missingFields(properties));
    if (missing !== null) lines.push(missing);
  } catch {
    // Lines are advice: the save already stands.
  }
  return lines;
}

// The evidence a lifecycle step needs to move (`lifecycleEvidence.js`), next to where the sheet is made.
export { lifecycleEvidenceProblem } from "./lifecycleEvidence.js";
