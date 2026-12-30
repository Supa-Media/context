import { projectTools } from "../projects/appTools.js";

// Only reviewed, bundled apps. A customer's notes cannot register server code.
export const bundledApps = Object.freeze([projectTools]);

// Historical metric labels for clients still migrating. Unknown app IDs may
// query, but cannot add a series, change a budget or grant any access.
const labels = new Set(["areas", "bots", "organization", "mail", "meetings", "tex", "calendar", "tables",
  ...bundledApps.map(app => app.manifest.id)]);
export const costLabel = (id, fallback) => labels.has(id) ? id : fallback;
