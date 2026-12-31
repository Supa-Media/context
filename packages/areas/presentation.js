// What the console needs of Areas as it opens: its name, its switch and what the switch says. No rule and no page.
export const areasPresentation = {
  id: "areas",
  name: "Areas",
  version: "0.1.0",
  // `manage area` is Context's own tool, which also sets up bots, so it stays when Areas is off (`apps/mcp/src/apps/parts.js`).
  // The Apps page asks the one read it has before the switch goes off.
  actions: [{ id: "stopping", permission: "notes.read", agent: { tool: "orient", args: { about: "health" } } }],
  // No `startsOff` yet: every workspace keeps Areas until the ones that use it have that recorded.
  ui: {
    description: "Owners, goals, metrics and routines",
    offMeans: "Areas show as ordinary files, and the org chart shows positions alone. Bots stop getting an area's routines; a position's own carry on. Your notes stay. Turning it on again restarts the routines, and skips what fell due while it was off.",
    // Its folder is still drawn by the console's own page (`folderPage/AreasPage.tsx`).
    surfaces: [{ id: "folder", role: "areas", view: "folder" }],
  },
};
