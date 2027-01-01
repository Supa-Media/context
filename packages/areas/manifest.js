import { defineApp } from "../sdk/app.js";
import { areasPresentation } from "./presentation.js";

// What Areas declares to Context. `apps/mcp/src/apps/bindings/catalog.js` registers it, which puts Areas on the Apps page
// with a switch of its own.
export const areasApp = defineApp({
  ...areasPresentation,
  schemaVersion: 1,
  permissions: ["notes.read", "notes.write"],
  indexes: [],
  views: [{ id: "folder" }],
  // What another app may show of an area. An offered name can't be taken back, so a metric or a way to make an area joins
  // when something shows it.
  offers: [{ folder: "areas", columns: { title: "text", owner: "text", status: "text" } }],
});
