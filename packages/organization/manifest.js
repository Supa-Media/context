import { defineApp } from "../sdk/app.js";
import { organizationPresentation } from "./presentation.js";

// What Organization declares to Context. `apps/mcp/src/apps/bindings/catalog.js` registers it, which puts it on the Apps
// page with a switch of its own. Approvals and who may act for whom stay Context's (`docs/decisions/app-and-console/organization-apart.md`).
export const organizationApp = defineApp({
  ...organizationPresentation,
  schemaVersion: 1,
  permissions: ["notes.read", "notes.write"],
  indexes: [],
  views: [{ id: "chart" }],
});
