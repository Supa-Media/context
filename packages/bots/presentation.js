// What the console needs of Bots as it opens: its name, its switch and what the switch says. No rule and no page.
export const botsPresentation = {
  id: "bots",
  name: "Bots",
  version: "0.1.0",
  // The Apps page asks this before the switch goes off.
  actions: [{ id: "stopping", permission: "notes.read", agent: { tool: "orient", args: { about: "health" } } }],
  ui: {
    // On where nobody has chosen (Seyi, 2027-01-02). Off hides its pages and pauses every bot, and never touches a note.
    description: "Bots that work here, and their runs",
    offMeans: "Every bot stops, with any run going now. Their cards show as ordinary notes. Nothing is deleted, and mail to them waits.",
    surfaces: [{ id: "bots", view: "bots" }],
  },
};
