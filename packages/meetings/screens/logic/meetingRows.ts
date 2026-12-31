/** The list of all meetings: which rows there are, and which of them somebody asked for. */
import type { MeetingView } from "../../src/contract";
import { newestMeetings, type PastMeeting } from "../../src/directory.js";
import { meetingMatches } from "../../src/filter.js";
import { parseDuration } from "../../src/note.js";
import { lengthWords } from "./words";

export interface NotePlace {
  /** The workspace's name, without its `@`. */
  readonly workspace: string;
  readonly path: string;
}

/** One meeting, however many times it was picked back up. */
export interface MeetingRow {
  readonly key: string;
  /** When it started, or a bare day where its note has only that. */
  readonly when: string;
  readonly title: string;
  readonly length: string;
  readonly people: readonly string[];
  readonly path: string;
  /** Null until its note is written. */
  readonly note: NotePlace | null;
  /** This device's recording of it, for one whose page is not a note yet. */
  readonly recordingId: string | null;
  /** What is left of it, where that is news: a recording, a summary or saving still to come, or to-dos. */
  readonly left: string;
  /** How that reads: moving, waited for, or needing somebody. */
  readonly tone: "track" | "waiting" | "blocked" | "quiet";
  /** To-dos still open, where nothing else is news. */
  readonly open: number;
}

/** Notes past this many are not listed: the page is searched, not scrolled to the end. */
const MOST = 2000;
const bare = (workspace: string) => workspace.replace(/^@/, "");
const keyOf = (workspace: string, path: string) => `${bare(workspace)}\n${path}`;
export const RUNNING: ReadonlySet<string> = new Set(["starting", "recording", "paused", "ending"]);

function leftOf(meeting: MeetingView): Pick<MeetingRow, "left" | "tone"> {
  if (RUNNING.has(meeting.phase)) return { left: "Recording", tone: "track" };
  // One whose removal has not finished is still here, so it says as much.
  if (meeting.phase === "discarding") return { left: "Not discarded yet", tone: "blocked" };
  if (meeting.outcome?.retry === true) return { left: "Not saved yet", tone: "blocked" };
  return meeting.phase === "saving" || meeting.phase === "transcribing" ? { left: "Writing the summary…", tone: "waiting" } : { left: "", tone: "quiet" };
}

/**
 * Newest first: the notes the server knows, from any device, and this device's recordings, which know of one still being
 * written. A meeting in both is one row, with the note's people and to-dos. `apart` keeps the note's own row for one whose
 * later part has not reached it yet, so there is a way to each.
 */
export function meetingRows(meetings: readonly MeetingView[], notes: readonly PastMeeting[], now: number, apart = false): MeetingRow[] {
  const listed = new Map(newestMeetings(notes, now, MOST).map((note) => [keyOf(note.slug, note.path), note]));
  const rows: MeetingRow[] = [];
  const seen = new Set<string>();
  const row = (note: PastMeeting | undefined, more: Omit<MeetingRow, "open">): void => {
    const open = more.left === "" ? (note?.tasks?.open ?? 0) : 0;
    rows.push({ ...more, open, left: open === 0 ? more.left : `${open} to do` });
  };
  for (const meeting of meetings) {
    // The newest part stands for the whole meeting, and the list is newest first.
    if (seen.has(meeting.meetingId)) continue;
    seen.add(meeting.meetingId);
    const workspace = meeting.destination?.workspace ?? null;
    const path = meeting.notePath ?? (apart ? null : meeting.continuing) ?? "";
    const key = keyOf(workspace ?? "", path);
    const note = listed.get(key);
    listed.delete(key);
    row(note, {
      key: `r:${meeting.id}`,
      when: note?.when ?? meeting.startedAt,
      title: note?.title ?? meeting.title,
      length: RUNNING.has(meeting.phase) ? "" : lengthWords(meeting.recordedMs),
      people: note !== undefined && note.people.length > 0 ? note.people : meeting.people.filter((each) => !each.self && each.name !== "").map((each) => each.name),
      path,
      note: workspace === null || meeting.notePath === null ? null : { workspace: bare(workspace), path: meeting.notePath },
      recordingId: meeting.id,
      ...leftOf(meeting),
    });
  }
  for (const note of listed.values()) {
    row(note, {
      key: `n:${note.workspaceId}:${note.path}`,
      when: note.when,
      title: note.title,
      length: note.duration === null && !note.durationMs ? "" : lengthWords(parseDuration(note.duration, note.durationMs)),
      people: note.people,
      path: note.path,
      note: { workspace: bare(note.slug), path: note.path },
      recordingId: null,
      left: "",
      tone: "quiet",
    });
  }
  return rows.sort((a, b) => b.when.localeCompare(a.when));
}

/** The rows a person and some words keep: the same question an AI app's list of meetings asks. */
export function rowsKept(rows: readonly MeetingRow[], person: string | null, words: string): readonly MeetingRow[] {
  const query = words.trim();
  return person === null && query === "" ? rows : rows.filter((row) => meetingMatches(row, { ...(person === null ? {} : { person }), query }));
}

/** The people met with most, for the names above the list. */
export function metMost(rows: readonly MeetingRow[], most: number): string[] {
  const met = new Map<string, number>();
  for (const row of rows) for (const name of new Set(row.people)) met.set(name, (met.get(name) ?? 0) + 1);
  return [...met].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, most).map(([name]) => name);
}
