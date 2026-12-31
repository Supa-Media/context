/**
 * `list_meetings` and `read_meeting`: what a meeting is among the caller's notes, how a list of them reads, and what is
 * left out of one. Reaching a note is Context's (`apps/mcp/src/tools/meetings.js`), handed in as `host`:
 *
 *  - `everyWorkspace(ask)`: runs `ask({notes, facts})` in each workspace the person can reach and gives back
 *    `[{name, ...answer}]`, `name` null for the one asked in. `notes()` is every Markdown path this caller may see there,
 *    `facts(paths)` a Map of what the tree knows of each, never opening a note.
 *  - `pathOf(path)`: the path as Context writes it, or null.
 *  - `open(path)`: `{text, etag, visibility}`, or null where it isn't there or isn't the caller's to see, never told apart.
 *  - `answer(text)` and `refuse(text)`.
 */

import { isDay, meetingMatches, meetingPeople } from "../src/filter.js";
import { splitTranscript } from "../src/note.js";
import { isMeetingNotePath } from "../src/paths.js";

/** The last part of a path, its file name. */
const fileName = (path) => path.split("/").pop();

/** The words a filter may hold: a name or a few words, not a note. */
const FILTER_LENGTH = 200;

/** Notes whose props one listing asks the tree for, at most: a few requests' worth. */
const MEETING_SCAN_NOTES = 1_500;

/** `YYYY-MM-DD` anywhere in a file name: `2026-10-20-sync-ab12.md`, `untitled-2026-10-20.md`. */
const DATED_NAME = /(\d{4}-\d{2}-\d{2})/;
/** The day a note's own name gives, or "". */
const filedOn = (key) => DATED_NAME.exec(fileName(key))?.[1] ?? "";
/** A folder whose name says it holds meetings: `meetings/`, `2-areas/meetings/1:1s/…`. */
const MEETINGS_FOLDER_NAME = /(^|\/)[^/]*meeting[^/]*\//i;

/**
 * The meetings this connection can see, newest first, wherever they were
 * filed, and in every workspace the person can reach (owner's report,
 * 2026-10-21).
 *
 * Tex was asked for the to-dos from "my last meeting with <a colleague>" and answered
 * from an August note, then an October 14 one, while yesterday's recorded
 * call sat in a one-to-one folder of its own (`…/meetings/1:1s/<them>/`): this
 * listed only `0-inbox/meetings/` of one workspace, and a search ranks by
 * words, not by date. So a meeting is now recognised where it lies, by what
 * the note says about itself rather than by its folder:
 *
 *  - its front matter says `type: meeting` (every recorder writes it,
 *    `../src/note.js`), read from the tree's props, never by
 *    opening the note (owner, 2026-10-13); or
 *  - it is a dated note in a folder named for meetings (`…/meetings/…`), the
 *    shape a meeting recorded into a new note gets (`untitled-2026-10-20.md`)
 *    once something rewrote it without its front matter; or
 *  - it sits in the default folder with the name the recorder gives it, as
 *    before (`isMeetingNotePath`).
 *
 * The objection `docs/decisions/meetings/namespacing-and-signing.md` raised to
 * scanning, that any dated note would be called a meeting, is why a date alone
 * is never enough: the date has to be in a meetings folder, or the note has
 * to say it is one. The scan is bounded (`MEETING_SCAN_NOTES`): past it, only
 * the notes whose path names a date or meetings are asked about (`likeliest`).
 *
 * The host hands over only the notes this caller may see, before anything is
 * asked, so a team connection cannot learn that a private meeting exists by
 * counting, and opens every other workspace under the person's role there.
 *
 * `person`, `query`, `from` and `to` narrow it by the rule the app's Meetings
 * table uses (`../src/filter.js`), over every visible
 * meeting found rather than the newest few, so "the last one with Mara" is
 * found however far back it is.
 *
 * @param {{ limit?: number, person?: string, query?: string, from?: string, to?: string }} args
 */
export async function listMeetings(args, host) {
  const limit = Number.isInteger(args.limit) ? args.limit : 10;
  if (limit < 1 || limit > 25) return host.refuse("limit must be between 1 and 25; pass a number in that range");
  const filter = {};
  for (const name of ["person", "query"]) {
    const words = typeof args[name] === "string" ? args[name].trim() : "";
    if (words.length > FILTER_LENGTH) return host.refuse(`${name} is too long; pass a name or a few words`);
    if (words !== "") filter[name] = words;
  }
  for (const name of ["from", "to"]) {
    if (args[name] === undefined || args[name] === "") continue;
    if (!isDay(args[name])) return host.refuse(`${name} must be a day, as YYYY-MM-DD`);
    filter[name] = args[name];
  }
  if (filter.from && filter.to && filter.from > filter.to) return host.refuse("from is after to; swap them");
  const filtered = Object.keys(filter).length > 0;
  const found = await host.everyWorkspace(async (place) => ({ meetings: await meetingsIn(place) }));
  const meetings = found
    .flatMap(({ name, meetings: list }) => (name === null ? list : list.map((meeting) => ({ ...meeting, key: `${name}/${meeting.key}` }))))
    .filter((meeting) => !filtered || meetingMatches(factsFor(meeting), filter))
    .sort((a, b) => b.when.localeCompare(a.when) || a.key.localeCompare(b.key))
    .slice(0, limit);
  if (!meetings.length) return host.answer(filtered ? "(no meetings match; try fewer words, or a wider range of days)" : "(no meetings recorded yet)");

  const crossWorkspace = meetings.some(({ key }) => key.startsWith("@"));
  return host.answer(
    `${meetings.map(rowFor).join("\n")}\n\n` +
      "Newest first, from every folder. Pass a path to read_meeting. Transcripts are held in the same note and omitted " +
      "unless you ask for them." +
      (crossWorkspace
        ? ' A path that starts with @name/ is in that workspace: pass context: "@name" with the rest of the path to read it.'
        : "")
  );
}

/**
 * The notes a listing asks about where there are too many: those whose path names meetings, then any other with a day in
 * its name, a third of the places kept for these. The newest first in each, and one with no day before them, since
 * nothing in its name says it is old.
 */
function likeliest(visible) {
  const told = [];
  const dated = [];
  for (const key of visible) {
    const day = filedOn(key);
    if (/meeting/i.test(key)) told.push({ key, day: day || "undated" });
    else if (day !== "") dated.push({ key, day });
  }
  const newest = (a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0);
  const others = dated.sort(newest);
  const kept = Math.min(others.length, MEETING_SCAN_NOTES / 3);
  return [...told.sort(newest).slice(0, MEETING_SCAN_NOTES - kept), ...others].slice(0, MEETING_SCAN_NOTES).map(({ key }) => key);
}

/** The meetings of one workspace this caller may see: `{ key, when, fact, front }`, unsorted. */
async function meetingsIn({ notes, facts: factsOf }) {
  const visible = await notes();
  const named = (key) => isMeetingNotePath(key) || (MEETINGS_FOLDER_NAME.test(key) && DATED_NAME.test(fileName(key)));
  const asked =
    visible.length <= MEETING_SCAN_NOTES
      ? visible
      : likeliest(visible);
  const facts = (await factsOf(asked)) ?? new Map();

  const found = [];
  for (const key of asked) {
    const fact = facts.get(key);
    const front = fact?.props?.properties ?? {};
    const typed = String(front.type ?? "").trim().toLowerCase() === "meeting";
    if (!typed && !named(key)) continue;
    const filed = filedOn(key);
    const started = String(front.started || "").trim();
    const when = started || filed;
    found.push({ key, when, fact, front });
  }
  return found;
}

/** A meeting as the filter reads it. A sealed note, or one still loading, is known by its path and date alone. */
function factsFor({ key, when, fact, front }) {
  return { title: fact?.props?.heading ?? "", people: meetingPeople(front.attendees), path: key, when };
}

/** One listing line: when, what, how long, who, how many to-dos are open, then the path to read. */
function rowFor({ key, when, fact, front }) {
  const shown = when || "undated";
  if (!fact) return `${shown} · (details still loading)\n  ${key}`;
  if (fact.sealed) return `${shown} · (encrypted)\n  ${key}`;
  const attendees = meetingPeople(front.attendees).join(", ");
  const open = fact.props.tasks?.open ?? 0;
  const parts = [shown, fact.props.heading || "(untitled meeting)"];
  if (front.duration) parts.push(String(front.duration));
  if (attendees) parts.push(attendees);
  if (open > 0) parts.push(open === 1 ? "1 open to-do" : `${open} open to-dos`);
  return `${parts.join(" · ")}\n  ${key}`;
}

/**
 * One meeting note, with the transcript left behind unless it is asked for.
 *
 * One meeting is one file — the owner decided that, and the transcript is
 * appended to the end of the same note under `## Transcript` rather than living
 * in a sibling. The consequence is handled here rather than pushed onto the
 * caller: forty minutes of speech is about forty kilobytes, so returning the
 * whole file by default would spend a model's context on a verbatim record
 * nobody asked for. `splitTranscript` finds the boundary in one linear pass,
 * and the answer says how much was dropped and how to ask for it — a model that
 * is not told the transcript exists cannot decide it needs it.
 *
 * Every refusal is the same two words `read_note` uses, for the same reason: a
 * meeting nobody may see and a path that never existed are one answer.
 */
export async function readMeeting(args, host) {
  const path = host.pathOf(args.path);
  if (!path) return host.refuse("invalid path");
  const found = await host.open(path);
  if (!found) return host.refuse("not found");
  const { text, etag, visibility } = found;
  const header = `etag: ${etag}\npath: ${path}\nvisibility: ${visibility}`;

  if (args.transcript === true) return host.answer(`${header}\n\n${text}`);
  const { head, transcript } = splitTranscript(text);
  if (transcript === null) return host.answer(`${header}\n\n${head.trimEnd()}`);
  return host.answer(
    `${header}\n\n${head.trimEnd()}\n\n` +
      `[transcript omitted: ${transcript.length} characters of what was said. ` +
      "Call read_meeting again with transcript: true to include it.]"
  );
}
