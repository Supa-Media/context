// The meeting directory works with the SDK's indexed properties alone.
// The host supplies the authorized workspace and navigation.
import { isNotePath, withoutTextExtension } from "../../shared/src/texShared/fileKinds.cjs";
import { meetingPeople } from "./filter.js";
import { isMeetingNotePath } from "./paths.js";

const DATED_NAME = /(\d{4}-\d{2}-\d{2})/;
const MEETINGS_FOLDER_NAME = /(^|\/)[^/]*meeting[^/]*\//i;

function text(value) {
  if (value === undefined || value === null) return "";
  if (Array.isArray(value)) return value.join(", ");
  return String(value).trim();
}

function fileName(path) {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** `areas/ministry/public-worship/x.md` → `public-worship`; `1-projects/x.md` → `projects`. */
export function folderLabel(path) {
  const slash = path.lastIndexOf("/");
  if (slash < 0) return "";
  const folder = path.slice(0, slash);
  const last = folder.slice(folder.lastIndexOf("/") + 1);
  return last.replace(/^\d+-/, "");
}

/** Whether where a note is kept and what its file is called say it is a meeting, without its text. */
export function namedAsMeeting(path) {
  return isMeetingNotePath(path) || (MEETINGS_FOLDER_NAME.test(path) && DATED_NAME.test(fileName(path)));
}

/** A title from the file name, for a note whose heading the facts have not read: `2026-10-12-charisma-seyi-380xy9bq.md` → `charisma seyi 380xy9bq`. */
function titleFromName(path) {
  return withoutTextExtension(fileName(path))
    .replace(DATED_NAME, "")
    .replace(/[-_]+/g, " ")
    .trim();
}

/** Shared by Home and the Meetings list so filing a note does not change the count. */
export function isPastMeeting(path, noteType) {
  return isNotePath(path) && (text(noteType).toLowerCase() === "meeting" || namedAsMeeting(path));
}

export function meetingsFromNotes(
  notes,
  workspace,
) {
  const out = [];
  for (const note of notes) {
    if (!isPastMeeting(note.path, note.properties.type)) continue;
    const started = text(note.properties.started);
    const filed = DATED_NAME.exec(fileName(note.path))?.[1] ?? "";
    out.push({
      workspaceId: workspace.id,
      slug: workspace.slug,
      path: note.path,
      ...(text(note.properties["meeting-id"]) && { meetingId: text(note.properties["meeting-id"]) }),
      title: (note.heading ?? "").trim() || titleFromName(note.path) || "Untitled meeting",
      when: started || filed,
      duration: text(note.properties.duration) || null,
      ...(text(note.properties["duration-ms"]) && { durationMs: text(note.properties["duration-ms"]) }),
      folder: folderLabel(note.path),
      people: meetingPeople(note.properties.attendees),
      tasks: note.tasks ?? null,
    });
  }
  return out;
}

/** Newest first, one row per note, at most `limit`, never one that has not started yet. */
export function newestMeetings(meetings, now, limit) {
  const seen = new Set();
  return meetings
    .filter((meeting) => {
      const key = `${meeting.workspaceId}\n${meeting.path}`;
      if (seen.has(key)) return false;
      seen.add(key);
      const at = Date.parse(meeting.when);
      return !Number.isFinite(at) || at <= now;
    })
    .sort((a, b) => {
      const left = Date.parse(a.when), right = Date.parse(b.when);
      if (Number.isFinite(left) && Number.isFinite(right)) return right - left || a.path.localeCompare(b.path);
      return Number(Number.isFinite(right)) - Number(Number.isFinite(left)) || a.path.localeCompare(b.path);
    })
    .slice(0, limit);
}

/** A single folder for clients that only need typed meetings. The full app
 * uses readNoteDirectory to include moved, legacy and manually filed notes. */
export function queryMeetingPage(client, folder, cursor) {
  return client.table(folder).query({
    where: { type: "meeting" },
    sort: { started: "desc" },
    select: ["type", "meeting-id", "started", "ended", "duration", "duration-ms", "attendees", "event", "source", "status", "transcription", "device"],
    limit: 100,
    ...(cursor ? { cursor } : {}),
  });
}
