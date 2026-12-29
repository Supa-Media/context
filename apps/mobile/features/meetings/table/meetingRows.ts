import { meetingMatches } from "@context/meetings/filter";
import { parseDuration } from "@context/meetings/note";
import { noteHref } from "../../console/nav";
import { duration, timeOfDay } from "../format";
import { meetingNeedsAttention } from "../landing";
import { noteEditorHref } from "../noteLink";
import { newestMeetings, pastWhenLabel, type PastMeeting } from "../pastMeetings";
import type { MeetingRecord } from "../record";
import { oneRowPerMeeting, recordedSoFarMs } from "../resume";
import { isLive } from "../session";

/** One meeting in the table: one row however many times it was picked back up. */
export interface MeetingEntry {
  readonly key: string;
  /** ISO time it started, or a bare day where the note only has that. */
  readonly when: string;
  readonly title: string;
  readonly length: string;
  readonly people: readonly string[];
  readonly tasks: { readonly open: number; readonly done: number } | null;
  readonly path: string;
  /** Where its note opens, and the workspace it is in; `null` until there is one. */
  readonly note: { readonly href: string; readonly path: string; readonly slug: string | null } | null;
  /** This device's own recording of it, for the ones whose page is not a note yet. */
  readonly recordId: string | null;
  /** What it is doing, where that is news: nothing for one that is filed. */
  readonly state: "recording" | "writing" | "attention" | null;
}

/** Notes past this many are not listed: the table is searched, not scrolled to the end. */
const MOST = 2000;

/** One note, whichever way its workspace's name was written. */
const keyOf = (slug: string | null, path: string) => `${slug?.replace(/^@/, "") ?? ""}\n${path}`;

/**
 * Every meeting, newest first: the notes the server knows, from any device,
 * and this device's recordings, which know of one still being written. A
 * meeting in both is one row, with the note's people and to-dos.
 */
export function meetingEntries(records: readonly MeetingRecord[], notes: readonly PastMeeting[], now: number): MeetingEntry[] {
  const listed = newestMeetings(notes, now, MOST);
  const byNote = new Map(listed.map((note) => [keyOf(note.slug, note.path), note]));
  const taken = new Set<string>();
  const rows: MeetingEntry[] = [];
  for (const record of oneRowPerMeeting([...records])) {
    const { session } = record;
    const path = session.notePath ?? record.continues?.path ?? "";
    const slug = record.destination?.contextSlug ?? null;
    const key = keyOf(slug, path);
    const note = byNote.get(key);
    if (note !== undefined) taken.add(key);
    const href = noteEditorHref(record);
    rows.push({
      key: `r:${session.id}`,
      when: note?.when ?? session.startedAt,
      title: note?.title ?? session.title,
      length: isLive(session.state) ? "" : duration(recordedSoFarMs(record)),
      people: note !== undefined && note.people.length > 0 ? note.people : session.attendees.filter((each) => each.self !== true).map((each) => each.name).filter(Boolean),
      tasks: note?.tasks ?? null,
      path,
      note: href === null ? null : { href, path, slug },
      recordId: session.id,
      state: isLive(session.state) ? "recording" : meetingNeedsAttention(record) ? "attention" : session.state === "finalizing" ? "writing" : null,
    });
  }
  for (const note of listed) {
    if (taken.has(keyOf(note.slug, note.path))) continue;
    rows.push({
      key: `n:${note.workspaceId}:${note.path}`,
      when: note.when,
      title: note.title,
      length: note.duration === null && !note.durationMs ? "" : duration(parseDuration(note.duration, note.durationMs)),
      people: note.people,
      tasks: note.tasks,
      path: note.path,
      note: { href: noteHref(note.slug, note.path), path: note.path, slug: note.slug },
      recordId: null,
      state: null,
    });
  }
  return rows.sort((a, b) => b.when.localeCompare(a.when));
}

/** The rows a person and some words keep: the same question `list_meetings` asks. */
export function keptEntries(rows: readonly MeetingEntry[], { person, query }: { person: string | null; query: string }): MeetingEntry[] {
  return rows.filter((row) => meetingMatches(row, { ...(person === null ? {} : { person }), query: query.trim() }));
}

/** The people met with most, for the row of names above the table. */
export function frequentPeople(rows: readonly MeetingEntry[], most: number): string[] {
  const met = new Map<string, number>();
  for (const row of rows) for (const name of new Set(row.people)) met.set(name, (met.get(name) ?? 0) + 1);
  return [...met].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, most).map(([name]) => name);
}

/** `Today, 10:02 AM`, `Yesterday`, `Tue`, `Dec 15`. */
export function whenLabel(when: string, now: number, locale?: string): string {
  const label = pastWhenLabel(when, now, locale);
  // Today's is a bare time there, under a heading that says Past.
  return label !== "" && label === timeOfDay(when, locale) ? `Today, ${label}` : label;
}

/** `2 open`, `None open`, or nothing where nobody has counted. */
export function todoLabel(entry: Pick<MeetingEntry, "tasks" | "state">): string {
  if (entry.state === "recording") return "Recording";
  if (entry.state === "writing") return "Writing the summary…";
  if (entry.state === "attention") return "Not saved yet";
  if (entry.tasks === null) return "";
  return entry.tasks.open === 0 ? "None open" : `${entry.tasks.open} open`;
}
