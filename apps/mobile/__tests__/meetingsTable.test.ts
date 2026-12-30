/**
 * The rows of the Meetings table and the facts line of a meeting note, as
 * values (`meetings/table/meetingRows.ts`, `meetings/page/meetingFacts.ts`).
 *
 * SABOTAGE, each applied, run and reverted: not skipping `taken` notes fails
 * "one row"; keying without the slug fails "the same path in two workspaces";
 * sorting the other way fails "newest first".
 */

import { describe, expect, test } from "@jest/globals";
import { noteFacts, peopleLine, startedLine } from "../features/meetings/page/meetingFacts";
import type { PastMeeting } from "../features/meetings/pastMeetings";
import type { MeetingRecord } from "../features/meetings/record";
import { emptyAck } from "../features/meetings/record";
import { frequentPeople, keptEntries, meetingEntries, todoLabel, whenLabel } from "../features/meetings/table/meetingRows";

const NOW = new Date(2026, 11, 27, 15, 0).getTime();
const hoursAgo = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();

const note = (over: Partial<PastMeeting> = {}): PastMeeting => ({ workspaceId: "w1", slug: "@nora", path: "meetings/a.md", title: "Pricing sync", when: hoursAgo(5), duration: "32m", folder: "meetings", people: ["Mara", "Jonah"], tasks: { open: 2, done: 1 }, ...over });

const record = (session: Record<string, unknown> = {}, over: Record<string, unknown> = {}) =>
  ({
    session: { id: "m1", title: "Untitled", state: "complete", startedAt: hoursAgo(5), recordedMs: 1_920_000, attendees: [], source: { kind: "unknown" }, notes: "", transcript: [], notePath: "meetings/a.md", enhanced: null, log: [], ...session },
    runningSince: null,
    acked: emptyAck(),
    attempts: 0,
    destination: { kind: "personalInbox", contextSlug: "nora", folder: "meetings" },
    ...over,
  }) as unknown as MeetingRecord;

describe("the rows", () => {
  test("one row for a meeting this device recorded and the server lists, with the note's words", () => {
    const rows = meetingEntries([record()], [note()], NOW);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ title: "Pricing sync", people: ["Mara", "Jonah"], tasks: { open: 2, done: 1 }, length: "32 min", state: null });
    expect(rows[0]!.note).toMatchObject({ path: "meetings/a.md", slug: "nora" });
  });

  test("the same path in two workspaces is two meetings", () => {
    expect(meetingEntries([record()], [note(), note({ workspaceId: "w2", slug: "@acme" })], NOW)).toHaveLength(2);
  });

  test("newest first, whichever place they came from", () => {
    const rows = meetingEntries([record({ id: "m2", title: "Middle", notePath: "meetings/m.md", startedAt: hoursAgo(20) })], [note({ title: "Old", path: "meetings/o.md", when: hoursAgo(90) }), note({ title: "New", when: hoursAgo(1) })], NOW);
    expect(rows.map((row) => row.title)).toEqual(["New", "Middle", "Old"]);
  });

  test("what is not filed says so in place of its to-dos", () => {
    const states = (["recording", "finalizing", "failed"] as const).map((state) => meetingEntries([record({ state, notePath: null, failureReason: "it timed out." })], [], NOW)[0]!);
    expect(states.map((row) => todoLabel(row))).toEqual(["Recording", "Writing the summary…", "Not saved yet"]);
    expect(states.map((row) => row.note)).toEqual([null, null, null]);
    expect(states[0]!.length).toBe("");
    expect(todoLabel({ state: null, tasks: { open: 2, done: 1 } })).toBe("2 to do");
    expect([todoLabel({ state: null, tasks: { open: 0, done: 3 } }), todoLabel({ state: null, tasks: null })]).toEqual(["", ""]);
  });
});

describe("finding one", () => {
  const rows = meetingEntries([], [note(), note({ path: "meetings/b.md", title: "Budget", people: ["Ife"] }), note({ path: "meetings/c.md", title: "Hiring", people: ["Mara"] })], NOW);

  test("a person and some words together", () => {
    const titles = (person: string | null, query: string) => keptEntries(rows, { person, query }).map((row) => row.title);
    expect(titles("Mara", "").sort()).toEqual(["Hiring", "Pricing sync"]);
    expect(titles("Mara", " pric ")).toEqual(["Pricing sync"]);
    expect(titles("Ife", "pricing")).toEqual([]);
  });

  test("the names offered are the people met with most", () => {
    expect(frequentPeople(rows, 2)).toEqual(["Mara", "Ife"]);
  });

  test("today's say today", () => {
    expect(whenLabel(hoursAgo(2), NOW, "en-US")).toMatch(/^Today, 1:00/);
    expect(whenLabel("2026-10-12", NOW, "en-US")).toBe("Oct 12");
  });
});

describe("the line under a meeting's title", () => {
  const started = new Date(2026, 11, 27, 10, 2).toISOString();
  const written = (type: string) => ["---", `type: ${type}`, `started: ${started}`, "duration: 32m", "attendees: [Mara, Jonah]", "---", "", "# Pricing sync"].join("\n");

  test("says when, how long and who, from the note itself", () => {
    expect(noteFacts(written("meeting"), NOW, "en-US")!.replace(/\u202f/g, " ")).toBe("Today, 10:02 AM · 32 min · Mara, Jonah");
  });

  test("and nothing for a note that is not a recorded meeting's", () => {
    expect(noteFacts(written("note"), NOW)).toBeNull();
    expect(noteFacts("---\ntype: meeting\n---\n", NOW)).toBeNull();
    expect(noteFacts("# A note", NOW)).toBeNull();
  });

  test("days and people are said as somebody would", () => {
    expect(startedLine(new Date(2026, 11, 26, 16, 30).toISOString(), NOW, "en-US")).toMatch(/^Yesterday, 4:30/);
    expect(startedLine("not a time", NOW)).toBe("");
    expect(peopleLine(["Mara", " ", "Jonah", "Ife", "Lu", "Sam"])).toBe("Mara, Jonah, Ife and 2 more");
  });
});
