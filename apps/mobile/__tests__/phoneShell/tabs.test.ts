import { describe, expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { byName } from "../../features/console/phoneShell/PhoneNotes";
import { makeIds } from "../../features/console/phoneShell/makeMenu";
import { notesMenuItems, syncWords } from "../../features/console/phoneShell/PhoneNotesKeys";
import { newKeyFor } from "../../features/console/phoneShell/newThings";
import { barGapFor, barRoomFor } from "../../features/console/phoneShell/barRoom";
import type { InboxNote } from "../../features/console/home/inboxModel";
import type { SyncFacts } from "../../features/offline/copy";

const press = () => {};
const ALL = { note: { onPress: press }, folder: press, record: press, photo: press };
const FACTS = { makes: ALL, sort: "edited" as const, selects: true, archive: true, sync: "Synced" };
const labels = (facts: Parameters<typeof notesMenuItems>[0]) => notesMenuItems(facts).map((item) => item.label);

describe("the three dots beside Search, over Home", () => {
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
    expect(makeIds(ALL)).toEqual(["folder", "record", "photo"]);
    expect(makeIds({ note: ALL.note })).toEqual([]);
  });
  test("say what is still waiting to be saved", () => {
    expect(syncWords(undefined)).toBe("Synced");
    expect(syncWords({ reachability: "offline", counts: { pending: 0, conflicted: 0, rejected: 0 }, durable: true } as SyncFacts)).not.toBe("Synced");
    expect(syncWords({ reachability: "online", counts: { pending: 0, conflicted: 0, rejected: 0 }, durable: true, older: 2 } as SyncFacts)).toBe("2 older edits to check");
    expect(syncWords({ reachability: "online", counts: { pending: 0, conflicted: 0, rejected: 0 }, durable: true, older: 0, olderUnchecked: true } as SyncFacts)).toBe("Couldn't check older edits");
  });
});

describe("Notes by name", () => {
  const note = (title: string) => ({ path: `${title}.md`, title }) as InboxNote;
  test("is every note the days held, as a person would file them", () => {
    const groups = [{ label: "Today", notes: [note("Plan 10"), note("boats")] }, { label: "Yesterday", notes: [note("Plan 2"), note("Anchor")] }];
    expect(byName({ groups }).map((each) => each.title)).toEqual(["Anchor", "boats", "Plan 2", "Plan 10"]);
  });
});

test("the bar clears the phone's own foot, and a list clears the bar", () => {
  expect(barGapFor(0)).toBe(16);
  expect(barGapFor(34)).toBe(26);
  expect(barRoomFor(34)).toBeGreaterThan(barGapFor(34) + 60);
});

describe("the New key", () => {
  test("where a page has one thing to make, makes it at once and says which", () => {
    const made: string[] = [];
    const key = newKeyFor({ project: () => made.push("project") })!;
    expect([key.label, key.menu]).toEqual(["New project", undefined]);
    key.onPress!();
    expect(made).toEqual(["project"]);
    expect(newKeyFor({ workspace: press })?.label).toBe("New workspace");
  });
  test("where it has several, asks which, in the mock's order", () => {
    const made: string[] = [];
    const key = newKeyFor({ meeting: () => made.push("meeting"), csv: press, note: press })!;
    expect([key.label, key.onPress]).toEqual(["New", undefined]);
    expect(key.menu!.items.map((item) => item.label)).toEqual(["Note", "CSV", "Meeting"]);
    key.menu!.onSelect("meeting");
    expect(made).toEqual(["meeting"]);
    expect(newKeyFor({ message: press, group: press })!.menu!.items.map((item) => item.label)).toEqual(["Message", "Group"]);
    expect(newKeyFor({ position: press, area: press })!.menu!.items.map((item) => item.label)).toEqual(["Position", "Area"]);
  });
  test("offers New drawing from the phone's New key, and PhoneShell passes the drawing make", () => {
    const made: string[] = [];
    const key = newKeyFor({ note: press, csv: press, drawing: () => made.push("drawing"), meeting: press })!;
    expect(key.menu!.items.map((item) => item.label)).toEqual(["Note", "CSV", "Drawing", "Meeting"]);
    key.menu!.onSelect("drawing");
    expect(made).toEqual(["drawing"]);
    const shell = readFileSync(join(__dirname, "../../features/console/phoneShell/PhoneShell.tsx"), "utf8");
    expect(shell).toContain("drawing: makes.drawing");
  });
  test("is not there for somebody who can make nothing", () => {
    expect(newKeyFor({})).toBeNull();
    expect(newKeyFor({ project: undefined })).toBeNull();
  });
});
