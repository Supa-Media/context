import { describe, expect, test } from "@jest/globals";
import { saveChip } from "../features/console/files/status";
import { emptyEditor } from "../features/console/files/editor";
import { awayWords, lastOnline, placeLine, tellsPlaces } from "../features/console/storage/macHost";

const now = new Date(2026, 11, 30, 22, 0).getTime();
const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 40).getTime();

test("where a workspace lives, on one line", () => {
  expect(placeLine({ role: "owner" }, false)).toBe("Context Cloud");
  expect(placeLine({ role: "owner", hosting: "local" }, true)).toBe("On this Mac");
  expect(placeLine({ role: "owner", hosting: "local" }, false)).toBe("On your Mac");
  expect(placeLine({ role: "member", hosting: "local" }, false)).toBe("On its owner’s Mac");
  expect(placeLine({ role: "member", hosting: "local" }, false, { state: "asleep", name: "Sam’s iMac" })).toBe("On Sam’s iMac, asleep");
  expect(placeLine({ role: "owner", hosting: "local" }, false, { state: "checking" })).toBe("On your Mac");
});

test("places are told only when one of them is a Mac", () => {
  expect(tellsPlaces([{}, {}])).toBe(false);
  expect(tellsPlaces([{}, { hosting: "local" }])).toBe(true);
});

test("when the Mac was last there", () => {
  expect(lastOnline(at(30, 21), now, "en-US")).toMatch(/^Last online today, 9:40.PM$/);
  expect(lastOnline(at(29, 21), now, "en-US")).toMatch(/^Last online yesterday, 9:40.PM$/);
  expect(lastOnline(at(12, 9), now, "en-US")).toMatch(/^Last online Dec 12, 9:40.AM$/);
});

describe("what to say instead of the notes", () => {
  test.each([
    [{ owner: true, macApp: false }, "Open Context on that Mac"],
    [{ owner: true, macApp: true }, "latest Context for Mac"],
    [{ owner: false, macApp: true }, "Ask the owner"],
    [{ owner: true, macApp: false, host: { state: "asleep" as const } }, "Wake it to open them."],
  ])("%j", (who, words) => {
    expect(awayWords({ ...who, now }).detail).toContain(words);
  });
});

test("a save on this Mac says so", () => {
  const editor = { ...emptyEditor, path: "a.md", status: "clean" as const };
  expect(saveChip({ editor, now, onThisMac: true })?.text).toBe("Saved on this Mac");
  expect(saveChip({ editor, now })?.text).toBe("Saved");
});
