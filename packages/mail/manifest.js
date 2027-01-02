import { defineApp } from "../sdk/app.js";
import { mailPresentation } from "./presentation.js";

// What Mail declares to Context. `apps/mcp/src/apps/bindings/catalog.js` registers it, which puts it on the Apps page
// with a switch of its own. Sending, keeping and reading a message stay Context's (`docs/decisions/app-and-console/mail-switch.md`).
export const mailApp = defineApp({
  ...mailPresentation,
  schemaVersion: 1,
  permissions: ["notes.read", "notes.write"],
  indexes: [],
  views: [{ id: "mail" }],
});
