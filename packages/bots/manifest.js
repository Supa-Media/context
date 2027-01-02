import { defineApp } from "../sdk/app.js";
import { botsPresentation } from "./presentation.js";

// What Bots declares to Context. `apps/mcp/src/apps/bindings/catalog.js` registers it, which puts it on the Apps page
// with a switch of its own. What a bot may read and do stays Context's (`docs/decisions/app-and-console/bots-switch.md`).
export const botsApp = defineApp({
  ...botsPresentation,
  schemaVersion: 1,
  permissions: ["notes.read", "notes.write"],
  indexes: [],
  views: [{ id: "bots" }],
});
