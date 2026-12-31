import { bundledApps } from "./bindings/catalog.js";
export { bundledApps };

// Historical metric labels for clients still migrating. Unknown app IDs may
// query, but cannot add a series, change a budget or grant any access.
const labels = new Set(["areas", "bots", "organization", "mail", "meetings", "tex", "calendar", "tables",
  ...bundledApps.map(app => app.manifest.id)]);
export const costLabel = (id, fallback) => labels.has(id) ? id : fallback;
