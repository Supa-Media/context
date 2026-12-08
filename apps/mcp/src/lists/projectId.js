/**
 * What a project id looks like (`docs/decisions/app-and-console/project-ids.md`): a label, a dash and a number,
 * `SUPA-12` or `CONTEXT-LC-3`. A note whose front matter holds one is a project, wherever it sits (Dev, 2026-12-07,
 * part 4 of SUPA-182). A bare number is somebody else's field. Here, with the lists, so the app's editor bundle and
 * `rows: projects` read it without the gateway's project module (`projects/projectPaths.js` re-exports it).
 */

/** `SUPA-12`, `CONTEXT-LC-3`: a label, a dash, a number from 1. */
const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}-([1-9]\d{0,8})$/;

/** Whether a front-matter value is a project id. */
export function isProjectId(value) {
  return typeof value === "string" && PROJECT_ID.test(value.trim());
}
