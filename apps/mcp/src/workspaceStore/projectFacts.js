/**
 * The questions about projects a workspace object answers (`../apps/objectFacts.js`): their names, which of them share
 * one read allowance, and what each is charged as.
 */

import { projectIdAsks } from "./projectIdFacts.js";
import { projectOps, projectSheetKept } from "./projectOps.js";
import { projectRows } from "./projectRows.js";

/** Asks that read projects, each inside one allowance (`readBudget.js`). */
const READS = ["workspaceIndex", "projectIds", "projectIdFind", "projectList", "projectSheetsHeld", "projectIndexParity", "areaProjects"];

export const projectFacts = Object.freeze({
  id: "projects",
  asks: Object.freeze(["projectIdNext", ...READS]),
  budgeted: Object.freeze(READS),
  /** What an ask is charged as (`sdkBudget`), or null for one that isn't this app's. */
  charge(fields) {
    if (fields.ask === "projectIdNext" || (fields.ask === "projectIds" && fields.lifecyclePass === true)) return { op: "maintenance", app: "projects", batch: fields.ask === "projectIds" };
    if (READS.includes(fields.ask) || (fields.ask === "props" && fields.projectList === true)) return { op: "indexes", app: fields.ask === "workspaceIndex" ? fields.app : "projects" };
    return null;
  },
  ops: projectOps,
  sheetSaved: projectSheetKept,
  start(parts) {
    const { sql, index, sheets, jobs } = parts;
    const root = () => jobs().projects ?? "projects";
    const table = projectRows({ sql, index, sheets, root });
    return {
      // A lifecycle sheet's open steps changed (`lifecycleAsks.js`): the project beside it is read again.
      projectStepsNoted: index.sheetNoted,
      // A lifecycle sheet's save handed over (`serve.js`): its steps kept at the etag it wrote.
      projectSheetSaved: sheets.saved,
      // The sheets behind, for a check-in's sweep, and the row changes that flag it.
      projectSheetStale: sheets.stale,
      projectSheetsChanged: sheets.treeChanged,
      // `projectIdNext`, `projectIds`, `projectIdFind`, `projectList`: the workspace's project id counter and its projects.
      ...projectIdAsks({ ...parts, table, root }),
    };
  },
});
