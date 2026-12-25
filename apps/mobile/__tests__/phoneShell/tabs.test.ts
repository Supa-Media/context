import { describe, expect, test } from "@jest/globals";
import type { AppChatRow, ChatLine } from "../../features/tex/chat/appChatGateway";
import { TALK_GAP_MS, beingAnswered, linesOf, talkFrom } from "../../features/tex/chat/chatPage";
import { byName } from "../../features/console/phoneShell/PhoneNotes";
import { makeIds } from "../../features/console/phoneShell/makeMenu";
import { notesMenuItems, syncWords } from "../../features/console/phoneShell/PhoneNotesKeys";
import { firstName } from "../../features/console/phoneShell/PhoneTex";
import { barGapFor, barRoomFor } from "../../features/console/phoneShell/barRoom";
import type { InboxNote } from "../../features/console/home/inboxModel";
import type { SyncFacts } from "../../features/offline/copy";

const press = () => {};
const ALL = { note: { onPress: press }, folder: press, record: press, photo: press };
const FACTS = { makes: ALL, sort: "edited" as const, selects: true, archive: true, sync: "Synced" };
const labels = (facts: Parameters<typeof notesMenuItems>[0]) => notesMenuItems(facts).map((item) => item.label);

describe("the three dots beside Search, over Notes", () => {
  test("offer the mock's six, in two groups, and say whether it is synced", () => {
    const items = notesMenuItems(FACTS);
    expect(items.map((item) => item.label)).toEqual(["New folder", "Record a meeting", "Add a photo", "Sort by", "Select notes", "Archive", "Synced"]);
    expect(items.filter((item) => item.separatorBefore).map((item) => item.id)).toEqual(["sort", "sync"]);
  });
  test("say the order the list is in, and tick it", () => {
    const sort = notesMenuItems({ ...FACTS, sort: "name" }).find((item) => item.id === "sort")!;
    expect(sort.value).toBe("Name");
    expect(sort.items?.map((item) => [item.label, item.checked])).toEqual([["Last edited", false], ["Name", true]]);
  });
  test("offer somebody who can only read nothing that changes a note, and no line over nothing", () => {
    const items = notesMenuItems({ ...FACTS, makes: {}, selects: false });
    expect(items.map((item) => item.label)).toEqual(["Sort by", "Archive", "Synced"]);
    expect(items[0]!.separatorBefore).toBeUndefined();
  });
  test("leave New note to the New key, whose own menu has it", () => {
    expect(labels(FACTS)).not.toContain("New note");
    expect(makeIds(ALL, true)).toEqual(["note", "folder", "record", "photo"]);
    expect(makeIds({ note: ALL.note }, true)).toEqual(["note"]);
  });
  test("say what is still waiting to be saved", () => {
    expect(syncWords(undefined)).toBe("Synced");
    expect(syncWords({ reachability: "offline", counts: { pending: 0, conflicted: 0, rejected: 0 }, durable: true } as SyncFacts)).not.toBe("Synced");
  });
});

describe("Notes by name", () => {
  const note = (title: string) => ({ path: `${title}.md`, title }) as InboxNote;
  test("is every note the days held, as a person would file them", () => {
    const groups = [{ label: "Today", notes: [note("Plan 10"), note("boats")] }, { label: "Yesterday", notes: [note("Plan 2"), note("Anchor")] }];
    expect(byName({ groups }).map((each) => each.title)).toEqual(["Anchor", "boats", "Plan 2", "Plan 10"]);
  });
});

describe("which talk the Tex tab opens on", () => {
  const NOW = Date.parse("2026-12-24T12:00:00Z");
  const line = (id: string, minutesAgo: number, more: Partial<AppChatRow> = {}): ChatLine => ({ id, who: "tex", kind: "text", text: id, at: NOW - minutesAgo * 60_000, ...more });
  const mine = (id: string, minutesAgo: number) => line(id, minutesAgo, { who: "me" });
  const sending = (localId: string): ChatLine => ({ pending: true, localId, who: "me", text: localId, at: NOW, state: "sending" });
  const names = (lines: readonly ChatLine[]) => lines.map((each) => ("localId" in each ? each.localId : each.id));
  test("the one going on, from its first line", () => {
    expect(talkFrom([line("old", 600), line("a", 70), line("b", 20), line("c", 1)], NOW, false)).toBe(1);
  });
  test("a greeting, when nothing has been said for an hour", () => {
    expect(talkFrom([line("old", 600), line("last", TALK_GAP_MS / 60_000)], NOW, false)).toBe(2);
  });
  test("all of it, when it has only just begun or there is none", () => {
    expect(talkFrom([line("a", 4), line("b", 1)], NOW, false)).toBe(0);
    expect(talkFrom([], NOW, false)).toBe(0);
  });
  test("a new talk leaves everything behind but what Tex has yet to answer, whose id is still to change", () => {
    const said = [line("old", 5), mine("ask", 2)];
    expect(beingAnswered(said, false)).toBe(2);
    expect(beingAnswered(said, true)).toBe(1);
    expect(beingAnswered([line("old", 5), sending("new")], false)).toBe(1);
    // Half an answer is in and the rest is coming.
    expect(beingAnswered([line("old", 5), mine("ask", 2), line("half", 1)], true)).toBe(1);
    expect(beingAnswered([line("old", 5)], true)).toBe(1);
  });
  test("a question from before that still waits stays, with its keys, over the new talk", () => {
    const lines = [line("old", 900), line("ask", 600, { ask: { id: "q", open: true } }), line("after", 590), mine("hi", 0)];
    expect(names(linesOf(lines, { before: "after", ask: "ask" }))).toEqual(["ask", "hi"]);
    expect(names(linesOf(lines, { before: "after", ask: null }))).toEqual(["hi"]);
    expect(names(linesOf(lines, { before: null, ask: null }))).toHaveLength(4);
  });
});

test("Tex greets by first name, or by handle", () => {
  expect([firstName("Ada Obi"), firstName("@ada"), firstName("  ")]).toEqual(["Ada", "Ada", ""]);
});

test("the bar clears the phone's own foot, and a list clears the bar", () => {
  expect(barGapFor(0)).toBe(16);
  expect(barGapFor(34)).toBe(26);
  expect(barRoomFor(34)).toBeGreaterThan(barGapFor(34) + 60);
});
