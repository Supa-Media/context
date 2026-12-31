import { describe, expect, jest, test } from "@jest/globals";
import { saveChip } from "../features/console/files/status";
import { emptyEditor } from "../features/console/files/editor";
import { awayWords, lastOnline, macHostOf, notesAreAway, placeLine, tellsPlaces } from "../features/console/storage/macHost";

const now = new Date(2026, 11, 30, 22, 0).getTime();
const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 40).getTime();

test("where a workspace lives, on one line", () => {
  expect(placeLine({ role: "owner" }, false)).toBe("Context Cloud");
  expect(placeLine({ role: "owner", hosting: "local" }, true)).toBe("On this computer");
  expect(placeLine({ role: "owner", hosting: "local" }, false)).toBe("On your computer");
  expect(placeLine({ role: "member", hosting: "local" }, false)).toBe("On its owner’s computer");
  expect(placeLine({ role: "member", hosting: "local" }, false, { state: "asleep", name: "Sam’s iMac" })).toBe("On Sam’s iMac, asleep");
  expect(placeLine({ role: "owner", hosting: "local" }, false, { state: "checking" })).toBe("On your computer");
  expect(placeLine({ role: "owner", hosting: "local" }, false, { state: "unreachable" })).toBe("On your computer");
});

test("places are told only when one of them is a computer", () => {
  expect(tellsPlaces([{}, {}])).toBe(false);
  expect(tellsPlaces([{}, { hosting: "local" }])).toBe(true);
});

test("when the computer was last there", () => {
  expect(lastOnline(at(30, 21), now, "en-US")).toMatch(/^Last online today, 9:40.PM$/);
  expect(lastOnline(at(29, 21), now, "en-US")).toMatch(/^Last online yesterday, 9:40.PM$/);
  expect(lastOnline(at(12, 9), now, "en-US")).toMatch(/^Last online Dec 12, 9:40.AM$/);
});

describe("what to say instead of the notes", () => {
  test.each([
    [{ owner: true, macApp: false }, "Open the Context app on that computer"],
    [{ owner: true, macApp: true }, "latest Context"],
    [{ owner: false, macApp: true }, "shared with you while that computer is awake"],
    [{ owner: true, macApp: false, host: { state: "asleep" as const } }, "Wake it to open them."],
    // An older Mac app: no Mac has connected, and updating this one is what changes that.
    [{ owner: true, macApp: true, host: { state: "absent" as const } }, "latest Context app opens its notes"],
    [{ owner: true, macApp: false, host: { state: "absent" as const } }, "This workspace lives there."],
    [{ owner: true, macApp: true, host: { state: "unreachable" as const } }, "Check this device’s connection"],
  ])("%j", (who, words) => {
    expect(awayWords({ ...who, now }).detail).toContain(words);
  });
});

test("a save on this computer says so", () => {
  const editor = { ...emptyEditor, path: "a.md", status: "clean" as const };
  expect(saveChip({ editor, now, onThisMac: true })?.text).toBe("Saved on this computer");
  expect(saveChip({ editor, now })?.text).toBe("Saved");
});

test("what the browser learned of the computer, away from it", () => {
  const ensureListing = jest.fn();
  expect(macHostOf({ ensureListing })).toBeUndefined();
  expect(macHostOf({ ensureListing, onAMac: true, onThisMac: true })).toBeUndefined();
  // Nothing heard yet, and a way there that failed, say nothing of the Mac being awake.
  expect(macHostOf({ ensureListing, onAMac: true })).toEqual({ state: "checking" });
  expect(macHostOf({ ensureListing, onAMac: true, macReach: "checking" })).toEqual({ state: "checking" });
  expect(macHostOf({ ensureListing, onAMac: true, macReach: "awake" })).toEqual({ state: "awake" });
  expect(macHostOf({ ensureListing, onAMac: true, macReach: "unreachable" })?.state).toBe("unreachable");
  expect(macHostOf({ ensureListing, onAMac: true, macAsleep: { mac: null, seen: false } })?.state).toBe("absent");
  const asleep = macHostOf({ ensureListing, onAMac: true, macAsleep: { mac: "Studio computer", seen: true } });
  expect(asleep).toMatchObject({ state: "asleep", name: "Studio computer" });
  asleep?.retry?.();
  expect(ensureListing).toHaveBeenCalledWith("", true);
});

test("its page is decided by whether the notes can be read here", () => {
  const listings = {};
  const read = { "": { path: "", folderDefault: "private" as const, entries: [], truncated: false, manifestUsable: true } };
  expect(notesAreAway({ listings })).toBe(true);
  expect(notesAreAway({ listings, onAMac: true, macReach: "checking" })).toBe(false);
  expect(notesAreAway({ listings, onAMac: true, macAsleep: { mac: null, seen: true } })).toBe(true);
  expect(notesAreAway({ listings, onAMac: true, macReach: "unreachable" })).toBe(true);
  // One lost answer doesn't take away what is already drawn.
  expect(notesAreAway({ listings: read, onAMac: true, macReach: "unreachable" })).toBe(false);
});
