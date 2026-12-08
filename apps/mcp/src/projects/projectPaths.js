/**
 * Which note holds a project's stable id, and what an id looks like (`docs/decisions/app-and-console/project-ids.md`; asked by Dev,
 * 2026-12-07, scoped in @supa `projects/stable-project-ids`).
 *
 * A project's id is `<PREFIX>-<n>`: `n` is the identity, handed out once by the workspace's own counter
 * (`workspaceStore/projectIdFacts.js`), and the prefix is the workspace's name in capitals, a label only, so a lookup
 * matches the number under any prefix the workspace has had. It lives as one `id:` line in the front matter of the
 * project's own note, so it moves with the project into a sub-project or the archive, and leaves with an export.
 *
 * **The id is what makes a project** (Dev, 2026-12-07, part 4 of SUPA-182): a note whose front matter holds an id is a
 * project wherever it sits, and a folder is one when its front note holds it (`isProjectId`, `projectHome`).
 *
 * Where ids are handed out is the shape below (`projectPlace`), and nothing else: a save of a note in this shape gets
 * the next number, and so does the backfill. In a projects folder (`projects/`, `1-projects/`, or the folder doing the
 * projects job) or in that folder kept under `archive/`, with a `backlog/` folder directly in it seen through:
 *
 *  - a folder directly in it: its front note, the first of `about.md`, `overview.md`, `index.md`, `README.md` it holds;
 *  - a sub-project folder one level down: its front note, when that has a `status`;
 *  - a note directly in it with a `status` (a single-file project).
 *
 * A folder whose name starts with `_` (`_templates/`) is never a project. Pure: no store, no clock.
 */

import { FRONT_NOTES } from "../lists/grammar.js";
import { noteProperties } from "../lists/properties.js";
import { isProjectId, projectIdLabel } from "../lists/projectId.js";
import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";

/** The front-matter key a project's id is kept under. */
export const PROJECT_ID_KEY = "id";
/** The usual names of a projects folder, beside the one doing the job. */
export const DEFAULT_PROJECT_ROOTS = Object.freeze(["projects", "1-projects"]);
/** Where archived projects keep their old path (`tools/moves/archive.js`). */
const ARCHIVE = "archive";
const BACKLOG = "backlog";
const FRONT_ORDER = FRONT_NOTES.map((name) => name.toLowerCase());
const FRONT = new Set(FRONT_ORDER);
/** `SUPA-12`, `CONTEXT-LC-3`: a label, a dash, the number. */
const ID = /^([A-Za-z][A-Za-z0-9-]{0,63})-(\d{1,9})$/;

/**
 * The workspace's name as an id's label: `supa` → `SUPA`, `context-lc` → `CONTEXT-LC`; `P` with no name, and `P` before
 * a name that starts with a digit (`3m` → `P3M`), since an id's label starts with a letter (`lists/projectId.js`).
 */
export function projectIdPrefix(slug) {
  const label = String(slug ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return label === "" ? "P" : /^[0-9]/.test(label) ? `P${label}` : label;
}

export const formatProjectId = (prefix, n) => `${prefix}-${n}`;

/** The number an id names, under any prefix, or null when the value is no id. */
export function projectIdNumber(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  const bare = /^\d{1,9}$/.test(text) ? text : ID.exec(text)?.[2];
  if (bare === undefined) return null;
  const n = Number(bare);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Roots compared without case, with no trailing slash; the default two always among them. */
export function projectRoots(extra = []) {
  const roots = new Set(DEFAULT_PROJECT_ROOTS);
  for (const root of extra) if (typeof root === "string" && root.replace(/\/+$/, "") !== "") roots.add(root.replace(/\/+$/, ""));
  return [...roots];
}

/**
 * Where `path` sits as a project's note, or null when it can hold no project's id:
 * `{kind: "folder" | "sub" | "note", folder}`, where `folder` is the project folder (for a single-file project, the
 * note's own path), and `kind` says whether a `status` is needed too (`sub`, `note`) or not (`folder`).
 * Whether a folder's front note is the first one it holds is the caller's to judge (`frontNoteOf`).
 */
export function projectPlace(path, roots) {
  if (typeof path !== "string" || path === "" || !isNotePath(path)) return null;
  const lower = path.toLowerCase();
  const tail = lower.startsWith(`${ARCHIVE}/`) ? lower.slice(ARCHIVE.length + 1) : lower;
  const offset = path.length - tail.length;
  for (const root of roots) {
    const prefix = `${root.toLowerCase()}/`;
    if (!tail.startsWith(prefix)) continue;
    let start = offset + prefix.length;
    let parts = path.slice(start).split("/");
    if (parts.length > 1 && parts[0].toLowerCase() === BACKLOG) {
      start += parts[0].length + 1;
      parts = parts.slice(1);
    }
    if (parts.some((part) => part === "" || part.startsWith("_"))) return null;
    const name = parts.at(-1).toLowerCase();
    if (parts.length === 1) return FRONT.has(name) ? null : { kind: "note", folder: path };
    if (parts[0].toLowerCase() === BACKLOG || !FRONT.has(name)) return null;
    const folder = path.slice(0, path.length - parts.at(-1).length - 1);
    if (parts.length === 2) return { kind: "folder", folder };
    if (parts.length === 3) return { kind: "sub", folder };
    return null;
  }
  return null;
}

/** The paths a folder's front note may be at, in the order the first one that exists wins. */
export function frontNoteCandidates(folder) {
  return FRONT_NOTES.map((name) => `${folder}/${name}`);
}

/** Of `paths` (the notes that exist in one folder), its front note: the first in `FRONT_NOTES` order, or null. */
export function frontNoteOf(paths) {
  const byName = new Map(paths.map((path) => [path.slice(path.lastIndexOf("/") + 1).toLowerCase(), path]));
  for (const name of FRONT_ORDER) if (byName.has(name)) return byName.get(name);
  return null;
}

/** Whether a note's properties hold a non-empty `status`. */
export function hasStatus(properties) {
  const status = properties?.status;
  if (Array.isArray(status)) return status.length > 0;
  return typeof status === "string" ? status.trim() !== "" : status !== undefined && status !== null;
}

/** Whether `place` is a project given its note's properties (a `sub` or `note` needs a status). */
export function placeIsProject(place, properties) {
  return place !== null && (place.kind === "folder" || hasStatus(properties));
}

/** Whether a front-matter value is a project id, `SUPA-12`: what makes its note a project (`lists/projectId.js`). */
export { isProjectId, projectIdLabel };

/** Whether a note's properties ask for an id: an `id:` line left blank, which the save fills. */
export function asksForProjectId(properties) {
  if (!properties || !Object.hasOwn(properties, PROJECT_ID_KEY)) return false;
  const value = properties[PROJECT_ID_KEY];
  return value === null || (Array.isArray(value) && value.length === 0) || (typeof value === "string" && value.trim() === "");
}

/** What a project id names: a front note's folder (`projects/x/about.md` is `projects/x`), else the note itself. */
export function projectHome(path) {
  const slash = path.lastIndexOf("/");
  return slash > 0 && FRONT.has(path.slice(slash + 1).toLowerCase()) ? path.slice(0, slash) : path;
}

/** A note's id as its text says, or null when it holds none (`noteProperties`, the reader the facts use). */
export function projectIdIn(text) {
  if (typeof text !== "string") return null;
  const value = noteProperties(text)[PROJECT_ID_KEY];
  return projectIdNumber(value) === null ? null : String(value).trim();
}
