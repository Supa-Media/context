import { projectsPresentation } from "./presentation.js";
import { defineApp } from "../sdk/app.js";
import { select, listFields } from "./fields.js";
import { lifecycleSheet } from "./lifecycleSheet.js";

// Both views use the existing one-level note index. A change to the app
// version alone never requests a rewrite of somebody's notes.
export const projectsApp = defineApp({
  ...projectsPresentation,
  schemaVersion: 4,
  migrations: [{ from: 1, to: 2, bind: ["folder", "controller"] }, { from: 2, to: 3, indexes: [{ id: "lifecycle", from: null, to: 1 }] },
    { from: 3, to: 4, indexes: [{ id: "lifecycle", from: 1, to: 2 }] }],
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
  sheets: [lifecycleSheet],
  views: [{ id: "controller", index: "controller" }, { id: "list", index: "list" }],
});
