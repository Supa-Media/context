import { projectsPresentation } from "./presentation.js";
import { defineApp } from "../sdk/app.js";
import { select, listFields } from "./fields.js";

// Both views use the existing one-level note index. A change to the app
// version alone never requests a rewrite of somebody's notes.
export const projectsApp = defineApp({
  ...projectsPresentation,
  schemaVersion: 2,
  migrations: [{ from: 1, to: 2, bind: ["folder", "controller"] }],
  permissions: ["notes.read", "notes.write"],
  hooks: ["checkSave", "prepareSave", "sheetSaved", "appSaved", "toolSaved", "noteCopied"],
  indexes: [
    // An installed index covers ID-bearing notes outside the Projects folder.
    {
      id: "workspace", version: 1, scope: "workspace",
      where: { field: "id", op: "workspaceId" },
      fields: ["*"], orderBy: { field: "path", direction: "asc" }, include: ["lifecycle"],
    },
    { id: "controller", version: 1, fields: select },
    { id: "list", version: 1, fields: listFields },
  ],
  views: [{ id: "controller", index: "controller" }, { id: "list", index: "list" }],
});
