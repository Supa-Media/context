/**
 * What `list_meetings` and `read_meeting` tell an assistant about themselves. Plain data, apart from what they do
 * (`tools.js`), because the list of tools must load without it.
 */

export const listMeetingsSchema = () => ({
  name: "list_meetings",
  title: "List meetings",
  description:
    "List the meetings the user recorded, newest first, from every folder and every workspace " +
    "they can reach: what each was called, when it started, how long it ran and who was there. " +
    "Reach for this first whenever a question turns on a call: their last meeting with someone, " +
    "yesterday's call, what was decided or who owes what. The newest one that names the person " +
    "(in its title, its folder or its attendees) is the last meeting with them: pass person to " +
    "get only those, query for words in the title, people or path, and from and to for a run " +
    "of days. Each entry " +
    "carries the note path to pass to read_meeting. A meeting is listed when its note says it " +
    "is one (type: meeting in its front matter) or it is a dated note in a folder named for " +
    "meetings, so a call somebody wrote up by hand in an ordinary note may not appear: if one " +
    "they refer to is missing, look for it with search_notes and open it with read_note.",
  inputSchema: {
    type: "object",
    properties: {
      limit: { type: "integer", minimum: 1, maximum: 25, description: "Default 10" },
      person: { type: "string", description: "Only meetings naming this person, in the attendees, title or folder" },
      query: { type: "string", description: "Only meetings with all these words in the title, people or path" },
      from: { type: "string", description: "The first day, YYYY-MM-DD" },
      to: { type: "string", description: "The last day, YYYY-MM-DD" },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
});

export const readMeetingSchema = () => ({
  name: "read_meeting",
  title: "Read meeting",
  description:
    "Read one recorded meeting: its summary, and the notes the user typed while it was " +
    "happening. The full transcript of what was said is held at the end of the same note and " +
    "is left out by default because it is long — pass transcript: true when the exact words " +
    "matter: a quote, who said what, or something the summary skipped.",
  inputSchema: {
    type: "object",
    properties: {
      path: { type: "string", description: "A meeting note path from list_meetings" },
      transcript: {
        type: "boolean",
        description: "Include the verbatim transcript. Omitted by default; it is long.",
      },
    },
    required: ["path"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
});
