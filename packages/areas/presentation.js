// What the console needs of Areas as it opens: its name, its switch and what the switch says. No rule and no page.
export const areasPresentation = {
  id: "areas",
  name: "Areas",
  version: "0.1.0",
  // `manage area` is Context's own tool, which also sets up bots, so it stays when Areas is off (`apps/mcp/src/apps/parts.js`).
  // The Apps page asks the one read it has before the switch goes off.
  actions: [{ id: "stopping", permission: "notes.read", agent: { tool: "orient", args: { about: "health" } } }],
  ui: {
    // Off where nobody has chosen; the workspaces that used it had "on" recorded first (Dev2, 2026-12-31).
    startsOff: true,
    description: "Owners, goals, metrics and routines",
    offMeans: "Areas show as ordinary folders. Your notes stay, and positions keep their own routines. Turning it back on restarts the rest and skips missed ones.",
    // Its folder is still drawn by the console's own page (`folderPage/AreasPage.tsx`).
    surfaces: [{ id: "folder", role: "areas", view: "folder" }],
  },
};
