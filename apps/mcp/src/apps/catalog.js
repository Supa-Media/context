import { bundledApps } from "./bindings/catalog.js";
export { bundledApps };

/** Whether an app is off in a workspace nobody has chosen for (`ui.startsOff`). */
export const startsOff = id => bundledApps.some(({ manifest }) => manifest.id === id && manifest.ui?.startsOff === true);

// Historical metric labels for clients still migrating. Unknown app IDs may
// query, but cannot add a series, change a budget or grant any access.
const labels = new Set(["areas", "bots", "organization", "mail", "meetings", "tex", "calendar", "tables",
  ...bundledApps.map(app => app.manifest.id)]);
export const costLabel = (id, fallback) => labels.has(id) ? id : fallback;
