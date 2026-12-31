// What the console needs of Meetings as it opens: its name, its switch and what the switch says. No rule and no page.
export const meetingsPresentation = {
  id: "meetings",
  name: "Meetings",
  version: "0.1.0",
  // The two tools assistants have today, under the names and the switch (`context-meetings`) they have today, so whoever
  // turned them off keeps them off.
  actions: [
    { id: "list", permission: "notes.read", mcp: { family: "fetch", tool: "list_meetings" } },
    { id: "read", permission: "notes.read", mcp: { family: "fetch", tool: "read_meeting" } },
  ],
  // No `startsOff`: people record with it today, so it is on until an owner turns it off.
  ui: {
    description: "Record and summarize meetings",
    // The middle sentence holds only while `useMeetingsSetup` and the recording pill stay mounted with Meetings off.
    offMeans: "Nothing new is recorded. Meetings already recorded, or recording now, are still saved, and any that can't be are shown here. Assistants can't list meetings. Your notes and dictation stay.",
    tools: {
      description: "Assistants can list and read meetings",
      offMeans: "Assistants lose the two meeting tools. Meetings are still recorded, and their notes can still be read as notes.",
    },
    // Where each view goes. None takes over the meetings folder, which stays a page of files.
    surfaces: [
      { id: "all", view: "all" },
      { id: "tab", view: "tab" },
      { id: "meeting", view: "meeting" },
      { id: "note", view: "note" },
      { id: "over", view: "over" },
      { id: "settings", view: "settings" },
    ],
  },
};
