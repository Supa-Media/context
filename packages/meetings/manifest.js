import { defineApp } from "../sdk/app.js";
import { meetingsPresentation } from "./presentation.js";

// What Meetings declares to Context. Nothing registers it yet, so nobody sees it: `apps/mcp/src/apps/bindings/catalog.js`
// does that, and puts Meetings on the Apps page with a switch. The same change takes `meetings` out of
// `apps/mcp/src/plugins/catalog.js`, which holds its two tools until then.
//
// It asks for notes and nothing more. The microphone, the sound of a call, sending sound to the cloud and the calendar
// are Context's to give, each asked of the person when it is needed. Having Meetings on allows none of them.
//
// Two things Context keeps doing with Meetings off, so neither is declared: it refuses a new generated recording that
// wouldn't be private, and it finishes a meeting that was already being recorded.
export const meetingsApp = defineApp({
  ...meetingsPresentation,
  schemaVersion: 1,
  permissions: ["notes.read", "notes.write"],
  indexes: [
    // Every note whose properties say exactly `type: meeting`, in whichever folder. One from before that line was written is found by its
    // folder and date (`src/directory.js`), and isn't here. `project` is one project's ID. Nothing writes it yet, and the
    // gateway's own finish of a meeting has to learn to keep it first.
    {
      id: "notes", version: 1, scope: "workspace",
      where: { field: "type", op: "equals", value: "meeting" },
      fields: ["type", "meeting-id", "started", "ended", "duration", "duration-ms", "attendees", "event", "source", "status",
        "transcription", "device", "project"],
      orderBy: { field: "path", direction: "asc" }, include: [],
    },
  ],
  // What another app may show of a meeting, whichever folder it is in: a project's meetings, by the project's ID.
  offers: [{ index: "notes", columns: { title: "text", started: "text", duration: "text", attendees: "list", project: "text" }, filter: ["project"] }],
  views: [{ id: "all" }, { id: "tab" }, { id: "meeting" }, { id: "note" }, { id: "over" }, { id: "settings" }],
});
