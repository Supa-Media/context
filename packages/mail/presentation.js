// What the console needs of Mail as it opens: its name, its switch and what the switch says. No rule and no page.
export const mailPresentation = {
  id: "mail",
  name: "Mail",
  version: "0.1.0",
  // None: no routine is Mail's, so the Apps page has nothing to count before the switch goes off.
  actions: [],
  ui: {
    // On where nobody has chosen (Seyi, 2027-01-02). Off hides its page and quiets its alerts, and never touches a message.
    description: "Messages between your people and bots",
    offMeans: "Its page goes and no alerts are sent. Messages still arrive and are kept as notes, and bots still answer their own.",
    surfaces: [{ id: "mail", view: "mail" }],
  },
};
