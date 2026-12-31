/**
 * The questions about projects a workspace object answers (`apps/mcp/src/apps/objectFacts.js`): their names, which of them share
 * one read allowance, and what each is charged as.
 */

import { projectIdAsks } from "./projectIdFacts.js";
import { projectIndex, sheetNoted } from "./projectIndex.js";
import { projectOps, projectSheetKept } from "./projectOps.js";
import { projectRows } from "./projectRows.js";
import { projectSheets } from "./projectSheets.js";

/** Asks that read projects, each inside one allowance (`readBudget.js`). */
const READS = ["projectIds", "projectIdFind", "projectList", "projectSheetsHeld", "projectIndexParity", "areaProjects"];

export const projectFacts = Object.freeze({
  id: "projects",
  asks: Object.freeze(["projectIdNext", ...READS]),
  budgeted: Object.freeze(READS),
  /** What an ask is charged as (`sdkBudget`), or null for one that isn't this app's. */
  charge(fields) {
    if (fields.ask === "projectIdNext" || (fields.ask === "projectIds" && fields.lifecyclePass === true)) return { op: "maintenance", app: "projects", batch: fields.ask === "projectIds" };
    if (READS.includes(fields.ask) || (fields.ask === "props" && fields.projectList === true)) return { op: "indexes", app: "projects" };
    return null;
  },
  ops: projectOps,
  sheetSaved: projectSheetKept,
  start(parts) {
    const { db, jobs, isSealed } = parts;
    const root = () => jobs().projects ?? "projects";
    // Each lifecycle sheet's steps at the version handed over, for the Projects List.
    const sheets = projectSheets({ db, isSealed });
    const own = projectIndex({ db, sheets, root });
    return {
      index: own,
      sources: { sheets },
      serve(index) {
        const table = projectRows({ db, index, sheets, root });
        const asks = projectIdAsks({ ...parts, index, sheets, table, root });
        return {
          // `[name, id]` of each project folder a bot's run named (`runUse.js`), wherever it is kept now.
          idsOfFolders(slugs) {
            const pages = new Map(slugs.flatMap((slug) => ["", "archive/"].flatMap((at) => ["", "backlog/"].map((in_) => [`${at}${root()}/${in_}${slug}/about.md`, slug]))));
            return (asks.projectRowsFor({ paths: [...pages.keys()] }, () => true) ?? []).map(({ path, id }) => [pages.get(path), id]);
          },
          // Whether a gateway built without Projects ran here since this was last asked.
          projectsReturned: index.returned,
          // A lifecycle sheet's open steps changed (`lifecycleAsks.js`): the project beside it is read again.
          projectStepsNoted: sheetNoted(index),
          // A lifecycle sheet's save handed over (`serve.js`): its steps kept at the etag it wrote.
          projectSheetSaved: sheets.saved,
          // Where its sheets are read from: the row index, or null for what `projectSheetSaved` kept.
          projectSheetRows: sheets.readRows,
          // Where a project's next due step is read from (`stepsAnswered.js`).
          projectStepsFrom: own.readSteps,
          // The sheets behind, for a check-in's sweep, and the row changes that flag it.
          projectSheetStale: sheets.stale,
          projectSheetsChanged: sheets.treeChanged,
          // `projectIdNext`, `projectIds`, `projectIdFind`, `projectList`: the workspace's project id counter and its projects.
          ...asks,
        };
      },
    };
  },
});
