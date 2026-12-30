/**
 * What a project id looks like (`docs/decisions/app-and-console/project-ids.md`): a label, a dash and a number,
 * `SUPA-12` or `CONTEXT-LC-3`. A note whose front matter holds one is a project, wherever it sits (Dev, 2026-12-07,
 * part 4 of SUPA-182). A bare number is somebody else's field. Here, with the lists, so the app's editor bundle and
 * `rows: projects` read it without the gateway's project module (`projects/projectPaths.js` re-exports it).
 */

/**
 * `SUPA-12`, `CONTEXT-LC-3`: a label starting with a letter, a dash, a number from 1. The one shape every reader holds
 * (the gateway's lookup, the List, `rows: projects`, the app), as the tex contract's: `2024-7` is a date's piece, no id.
 */
const PROJECT_ID = /^([A-Za-z][A-Za-z0-9-]{0,63})-([1-9]\d{0,8})$/;

/** Whether a front-matter value is a project id. */
export function isProjectId(value) {
  return typeof value === "string" && PROJECT_ID.test(value.trim());
}

/** An id's label in capitals (`supa-12` → `SUPA`), or null when the value is no project id. */
export function projectIdLabel(value) {
  if (typeof value !== "string") return null;
  const match = PROJECT_ID.exec(value.trim());
  return match === null ? null : match[1].toUpperCase();
}

/**
 * The workspace's name as an id's label: `supa` → `SUPA`, `context-lc` → `CONTEXT-LC`; `P` with no name, and `P` before
 * a name that starts with a digit (`3m` → `P3M`), since an id's label starts with a letter (`lists/projectId.js`).
 */
export function workspaceIdPrefix(slug) {
  const label = String(slug ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return label === "" ? "P" : /^[0-9]/.test(label) ? `P${label}` : label;
}
