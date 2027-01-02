// What the console needs of Organization as it opens: its name, its switch and what the switch says. No rule and no page.
export const organizationPresentation = {
  id: "organization",
  name: "Organization",
  version: "0.1.0",
  // The Apps page asks this before the switch goes off.
  actions: [{ id: "stopping", permission: "notes.read", agent: { tool: "orient", args: { about: "health" } } }],
  ui: {
    // On where nobody has chosen (Seyi, 2027-01-02). Off hides its pages and stops its work, and never touches a note.
    description: "Positions, who holds them and approvals",
    offMeans: "Positions show as ordinary notes, and nothing is deleted. New mail to a position and approvals by the chart are refused. Asks already waiting there are kept until it's back on.",
    surfaces: [{ id: "chart", view: "chart" }],
  },
};
