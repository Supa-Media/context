/**
 * @jest-environment jsdom
 */
/** One area: how it is, why, and saying how it is going. */
import { afterEach, describe, expect, test } from "@jest/globals";
import { AreaPage } from "@context/areas/screens/app/AreaPage";
import type { AreaPageProps } from "@context/areas/screens/app/contract";
import { all, answer, BRAND, close, drawnIn, ENERGY, isOff, label, one, press, shared, show, SIGNUPS, type, valueOf, words } from "./given";

const went: string[] = [];
const go = (word: string) => (at?: string) => void went.push(typeof at === "string" ? `${word} ${at}` : word);
const SAID = [answer("ada", 22, "Slipping", "The new form loses people on step 2."), answer("kim", 15, null, "Looked at it."), answer("kim", 8, "Good", "", [{ ask: "How many people are away?", value: "2" }])];
const page = (more: Partial<AreaPageProps> = {}) =>
  show(AreaPage, {
    ...shared(),
    area: SIGNUPS,
    said: SAID,
    others: [{ name: "Time to fill the form", words: "48 s, under 60 s", state: "fine" }],
    checkIns: [{ folder: "data/weekly", when: "Every Monday at 9:00 AM", asks: "Asks Ada and Kim" }],
    projects: [{ folder: "projects/short-form", name: "Shorter sign-up form", words: "In progress" }],
    onSay: async (standing, said) => (went.push(`say ${standing} ${said}`), null),
    onEdit: go("edit"),
    onAddNumber: go("number"),
    onAddCheckIn: go("check-in"),
    onCheckInNote: go("note"),
    onProject: go("project"),
    onFolder: go("folder"),
    drafts: new Map(),
    ...more,
  });
afterEach(() => (close(), void went.splice(0)));

describe("one area", () => {
  test("says how it is, what good looks like, and its number against the aim", async () => {
    await page();
    expect(words("area-page-state")).toBe("Slipping since Dec 8");
    expect(words("area-page-good")).toBe("Good means most people who try it sign up.");
    expect(words("area-page")).toContain("44% · aim 60%");
    const [line] = drawnIn("area-page", "line");
    expect(line).toMatchObject({ values: "[62,57,50,44]", goal: "60" });
    // Each face sits on the day it spoke; one on a day with no reading, or with no words, isn't drawn there.
    expect(JSON.parse(line!.faces!)).toEqual([{ at: 3, who: "ada" }, { at: 2, who: "kim" }]);
  });

  test("check-ins read newest first, with the mark and the words", async () => {
    await page();
    expect(words("area-said-ada-22")).toBe("Ada Dec 22 Slipping The new form loses people on step 2.");
    expect(words("area-said-kim-15")).toBe("Kim Dec 15 Looked at it.");
    expect(words("area-said-kim-8")).toBe("Kim Dec 8 Good How many people are away? 2");
    const at = words("area-page-said");
    expect(at.indexOf("Dec 22")).toBeLessThan(at.indexOf("Dec 15"));
    await page({ said: [] });
    expect(words("area-page-said")).toBe("Nobody has checked in yet.");
  });

  test("the side: other numbers, check-ins and projects, each opening its own", async () => {
    await page();
    expect(words("area-page-side")).toBe("Also watching Time to fill the form 48 s, under 60 s Add a number Check-ins Every Monday at 9:00 AM Asks Ada and Kim Add a check-in Projects Shorter sign-up form In progress Notes and routines Also its mail and main goal");
    for (const id of ["area-check-in-data/weekly", "area-project-projects/short-form", "area-add-number", "area-add-check-in", "area-page-edit", "area-folder"]) await press(one(id));
    expect(went).toEqual(["note data/weekly", "project projects/short-form", "number", "check-in", "edit", "folder"]);
  });

  test("a reader sees no way to change it, and still reaches its notes and routines", async () => {
    await page({ onSay: null, onEdit: null, onAddNumber: null, onAddCheckIn: null, projects: null, others: [], checkIns: [] });
    for (const id of ["area-say", "area-page-edit", "area-add-number", "area-add-check-in", "area-add-good"]) expect(all(id)).toHaveLength(0);
    expect(words("area-page-side")).toBe("Notes and routines Also its mail and main goal");
  });

  test("one with no number shows its weeks; one nobody has told about says so", async () => {
    await page({ area: ENERGY, others: [] });
    expect(drawnIn("area-page", "line")).toHaveLength(0);
    expect(words("area-page")).toContain("Slipping · good last time");
    expect(words("area-page-side")).toContain("Numbers Add a number");
    await page({ area: BRAND, said: [] });
    expect(words("area-page-state")).toBe("No check-in");
    expect(all("area-page-good")).toHaveLength(0);
    await press(one("area-add-good"));
    expect(went).toEqual(["edit"]);
  });

  test("a phone's one way back is the console's bar, and the side comes after what was said", async () => {
    await page(shared({ compact: true }));
    expect(all("area-back")).toHaveLength(0);
    await press(one("area-page-edit"));
    expect(went).toEqual(["edit"]);
    const at = words("area-page");
    expect(at.indexOf("Nobody")).toBe(-1);
    expect(at.indexOf("Looked at it.")).toBeLessThan(at.indexOf("Also watching"));
  });
});

describe("saying how it is going", () => {
  test("needs Good or Slipping, sends the words, and empties", async () => {
    await page();
    await type("area-say-words", "  Ships Thursday. ");
    expect(isOff("area-say-send")).toBe(true);
    await press(one("area-say-send"));
    expect(went).toEqual([]);
    await press(one("area-say-Slipping"));
    await press(one("area-say-send"));
    expect(went).toEqual(["say Slipping Ships Thursday."]);
    expect(valueOf("area-say-words")).toBe("");
    expect(isOff("area-say-send")).toBe(true);
    expect(label("area-say")).toBe("How’s it going?");
  });

  test("a refusal keeps the words, and another area starts empty", async () => {
    const onSay = async () => "You can read these answers but not add one.";
    await page({ onSay });
    await press(one("area-say-Good"));
    await type("area-say-words", "All calm.");
    await press(one("area-say-send"));
    expect(words("area-say")).toContain("You can read these answers but not add one.");
    expect(valueOf("area-say-words")).toBe("All calm.");
    await page({ onSay, area: ENERGY });
    expect(valueOf("area-say-words")).toBe("");
  });
});
