import { defineApp } from "../sdk/app.js";
import { select, listFields } from "./fields.js";

// Both views use the existing one-level note index. A change to the app
// version alone never requests a rewrite of somebody's notes.
export const projectsApp = defineApp({
  id: "projects",
  name: "Projects",
  version: "0.1.0",
  schemaVersion: 1,
  permissions: ["notes.read", "notes.write"],
  indexes: [
    // An installed index covers ID-bearing notes outside the Projects folder.
    { id: "workspace", version: 1, fields: ["id"], scope: "workspace" },
    { id: "controller", version: 1, fields: select },
    { id: "list", version: 1, fields: listFields },
  ],
  views: [{ id: "controller", index: "controller" }, { id: "list", index: "list" }],
  actions: [
    { id: "create", permission: "notes.write", mcp: { tool: "open_project" } },
    { id: "number", permission: "notes.write", mcp: { tool: "project_ids" } },
  ],
});
