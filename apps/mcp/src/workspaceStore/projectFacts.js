/**
 * The questions about projects a workspace object answers (`../apps/objectFacts.js`): their names, which of them share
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
    const { sql, jobs } = parts;
    const root = () => jobs().projects ?? "projects";
    // Each lifecycle sheet's steps at the version handed over, for the Projects List.
    const sheets = projectSheets({ sql });
    return {
      index: projectIndex({ sql, sheets, root }),
      sources: { sheets },
      serve(index) {
        const table = projectRows({ sql, index, sheets, root });
        const asks = projectIdAsks({ ...parts, index, sheets, table, root });
        return {
          // The ids of project folders a bot's run named, by their names (`runUse.js`), wherever each is kept now.
          idsOfFolders(slugs) {
            const pages = new Map(slugs.flatMap((slug) => ["", "archive/"].flatMap((at) => ["", "backlog/"].map((in_) => [`${at}${root()}/${in_}${slug}/about.md`, slug]))));
            return new Map((asks.projectRowsFor({ paths: [...pages.keys()] }, () => true) ?? []).filter(({ id }) => id).map(({ path, id }) => [pages.get(path), id]));
          },
          // A lifecycle sheet's open steps changed (`lifecycleAsks.js`): the project beside it is read again.
          projectStepsNoted: sheetNoted(index),
          // A lifecycle sheet's save handed over (`serve.js`): its steps kept at the etag it wrote.
          projectSheetSaved: sheets.saved,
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
