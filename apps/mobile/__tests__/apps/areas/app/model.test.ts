/** What the Areas app works out from the notes before it draws: pure, so nothing here mounts a page. */
import { describe, expect, test } from "@jest/globals";
import type { ListNote } from "../../../../features/console/files/listBlock/model";
import type { AreaReading } from "../../../../features/console/files/folderPage/areas/areaMetric";
import { areaTree } from "../../../../features/console/files/folderPage/areas/seat";
import { flatSeats } from "../../../../features/console/files/folderPage/areas/app/flatSeats";
import { addedEdit, appAreas, checkInSources, dayWords, flowItems, introOf, isAskedAnything, newArea, newCheckIn, nextWords, quickCheckIn, quickValues, readCheckIn, saidAbout, valuesOf, withQuestion, type ReadCheckIn } from "../../../../features/console/files/folderPage/areas/app/areasModel";
import type { DataSource } from "../../../../features/console/files/data/sources";
import { parseFormBlocks, renderResponsesFile } from "../../../../../mcp/src/forms.js";

const NOW = Date.parse("2026-12-30T17:00:00Z"); // A Wednesday.
const NOTES: ListNote[] = [
  { path: "areas/about.md", properties: {} },
  { path: "areas/sign-ups/about.md", properties: { area: "true", good: " Good means people stay. ", metrics: ["Sign-up rate, target at least 60%", "Form time, target under 60 s"] } },
  { path: "areas/team/about.md", properties: { area: "true" } },
  { path: "areas/team/energy/about.md", properties: { area: "true", good: "Good means rested." } },
  { path: "areas/team/notes.md", properties: {} },
];
const SEATS = flatSeats(areaTree("areas", "areas", NOTES));
const seat = (folder: string) => SEATS.find((each) => each.folder === folder)!;
const reading = (more: Partial<AreaReading> = {}): AreaReading => ({ from: "sheet", status: "ok", metricPath: null, inputs: "", when: "", period: "", state: "missed", limit: 60, value: "44%", date: "2026-12-29", series: [62, 50, 44], points: [{ value: "62%", date: "Dec 15" }, { value: "50%", date: "Dec 22" }, { value: "44%", date: "Dec 29" }], start: null, ...more });

const FORM = (...fields: string[]) => ["```form", "id: team", "responses: data/team/answers.csv", "layout: table", "submit: member", "fields:", ...fields.map((each) => `  - { ${each} }`), "```"].join("\n");
const STANDING = "name: standing, type: select, ask: How’s it going?, required: true, options: [Good, Slipping]";
const HAPPENING = "name: happening, type: text, max: 600";
const source = (properties: ListNote["properties"] = {}, folder = "data/team") =>
  ({ folder, aboutPath: `${folder}/about.md`, about: { path: `${folder}/about.md`, properties: { source: "check-in", areas: ["areas/team/energy"], every: "week", asks: ["@ada"], ...properties } } }) as unknown as DataSource;
type Row = { id: string; by: string; at: string; values: Record<string, string> };
/** The answers sheet as the gateway writes it for this form. */
const sheetOf = (text: string, rows: readonly Row[]): string => (renderResponsesFile as (config: unknown, rows: unknown) => string)((parseFormBlocks(text) as { config: unknown }[])[0]!.config, rows.map((row) => ({ ...row, votes: [] })));
const row = (n: number, by: string, at: string, values: Row["values"]): Row => ({ id: `r-0000000${n}`, by, at, values });
const TEAM = `# Team\n\n${FORM(STANDING, HAPPENING)}\n`;
const SHEET = sheetOf(TEAM, [row(1, "@ada", "2026-12-15T15:00:00Z", { standing: "Good", happening: "Fine" }), row(2, "@kim", "2026-12-22T15:00:00Z", { standing: "Slipping", happening: "Two away" })]);
const read = (properties?: ListNote["properties"], text = TEAM, sheet: string | null = SHEET): ReadCheckIn => {
  const got = readCheckIn(source(properties), text, sheet);
  if (got === null || "problem" in got) throw new Error(got?.problem ?? "not a check-in");
  return got;
};

describe("the areas", () => {
  test("are one flat list, each once, whatever folder holds them", () => {
    expect(SEATS.map((each) => each.folder).sort()).toEqual(["areas/sign-ups", "areas/team", "areas/team/energy"]);
  });

  test("with a number: its value, its aim, its line and since when it slips", () => {
    const [signups] = appAreas({ seats: [seat("areas/sign-ups")], notes: NOTES, readingOf: () => reading(), checkIns: [], now: NOW });
    expect(signups).toMatchObject({ folder: "areas/sign-ups", good: "Good means people stay.", number: { value: "44%", aim: "aim 60%+" }, line: { values: [62, 50, 44], goal: 60, days: ["Dec 15", "Dec 22", "Yesterday"] }, weeks: [] });
    expect(signups!.standing).toMatchObject({ state: "slipping", since: "Dec 22" });
    expect(signups!.part).toBeCloseTo(44 / 60, 2);
  });

  test("one that can't be read, or isn't yet, says nothing rather than something wrong", () => {
    for (const status of ["hidden", "loading", "none"] as const) {
      const [area] = appAreas({ seats: [seat("areas/sign-ups")], notes: NOTES, readingOf: () => reading({ status, value: "Hidden" }), checkIns: [], now: NOW });
      expect([area!.number, area!.line, area!.standing.state]).toEqual([null, null, "quiet"]);
    }
  });

  test("a goal nobody agreed to judges nothing", () => {
    const proposed = { ...seat("areas/sign-ups"), metrics: [{ name: "Sign-up rate", target: "at least 60%", proposed: true }] };
    const [area] = appAreas({ seats: [proposed], notes: NOTES, readingOf: () => reading(), checkIns: [], now: NOW });
    expect([area!.standing.state, area!.number!.aim, area!.line!.goal]).toEqual(["quiet", "", null]);
  });

  test("with a check-in: what people said, week by week from the first answer", () => {
    const energy = (sheet: string | null) => appAreas({ seats: [seat("areas/team/energy")], notes: NOTES, readingOf: () => undefined, checkIns: [read({}, undefined, sheet)], now: NOW })[0]!;
    expect(energy(SHEET).weeks).toEqual(["Good", "Slipping", null]);
    expect(energy(SHEET).standing).toMatchObject({ state: "slipping", since: "Dec 22", said: { words: "Two away" } });
    expect(energy(SHEET).part).toBe(0.55);
    expect([energy(null).weeks, energy(null).standing.quiet]).toEqual([[], "No check-in"]);
  });
});

test("a day in words", () => {
  const day = (iso: string) => dayWords(Date.parse(iso), NOW, "America/New_York");
  expect(["2026-12-30T05:30:00Z", "2026-12-30T04:30:00Z", "2026-12-31T17:00:00Z", "2026-12-26T17:00:00Z", "2027-01-04T14:00:00Z", "2026-12-23T17:00:00Z"].map(day)).toEqual(["Today", "Yesterday", "tomorrow", "Saturday", "Monday", "Dec 23"]);
});

describe("check-ins", () => {
  test("only a source that says so is one, and a wrong one says what is wrong", () => {
    expect(checkInSources([source(), source({ source: "stripe" }, "data/sales"), { ...source(), about: null }]).map((each) => each.folder)).toEqual(["data/team"]);
    expect(readCheckIn(source({ every: "fortnight" }), FORM(STANDING), null)).toMatchObject({ problem: expect.stringContaining("fortnight") });
    expect(readCheckIn(source(), "# Team\n", null)).toMatchObject({ problem: expect.any(String) });
    expect(readCheckIn(source(), FORM(STANDING), "not,a,form\n1,2,3\n")).toMatchObject({ problem: expect.stringMatching(/^Its answers can't be read: /) });
  });

  test("the reader is asked about the areas they still owe this round, and no others", () => {
    const text = FORM("name: area, type: line, max: 200", STANDING, HAPPENING);
    const check = read({ areas: ["areas/team/energy", "areas/sign-ups", "areas/gone"] }, text, sheetOf(text, [row(1, "@ada", "2026-12-29T15:00:00Z", { area: "areas/sign-ups", standing: "Good", happening: "Fine" })]));
    const areas = appAreas({ seats: SEATS, notes: NOTES, readingOf: () => undefined, checkIns: [check], now: NOW });
    const items = flowItems([check], areas, "@ada", NOW);
    expect(items.map((each) => [each.area.folder, each.from === check])).toEqual([["areas/team/energy", true]]);
    expect(flowItems([check], areas, "@zoe", NOW)).toEqual([]);
    // Which area it is about goes with the answer only where there is more than one.
    expect(valuesOf(check, "areas/team/energy", { standing: "Good" })).toEqual([{ field: "area", value: "areas/team/energy" }, { field: "standing", value: "Good" }]);
    expect(valuesOf(read(), "areas/team/energy", { standing: "Good" })).toEqual([{ field: "standing", value: "Good" }]);
  });

  test("who is asked, and when next", () => {
    expect([isAskedAnything([read()], "@Ada"), isAskedAnything([read()], "@zoe"), isAskedAnything([read({ paused: "true" })], "@ada")]).toEqual([true, false, false]);
    expect([nextWords([read(), read({ every: "day" })], "@ada", NOW), nextWords([read()], "@ada", NOW), nextWords([read()], "@zoe", NOW)]).toEqual(["tomorrow", "Monday", ""]);
  });

  test("the box at an area's foot answers only a check-in that needs no more than it asks", () => {
    const at = "areas/team/energy";
    expect(quickCheckIn(at, [read()], "@ada")).not.toBeNull();
    expect(quickCheckIn(at, [read()], "@zoe")).toBeNull();
    expect(quickCheckIn(at, [read({}, FORM(STANDING, "name: away, type: number, required: true"), null)], "@ada")).toBeNull();
    expect(quickCheckIn(at, [read({}, FORM(HAPPENING), null)], "@ada")).toBeNull();
    expect(quickValues(read(), at, "Good", "All calm")).toEqual([{ field: "standing", value: "Good" }, { field: "happening", value: "All calm" }]);
    const silent = read({}, FORM(STANDING), null);
    expect(quickValues(silent, at, "Good", "")).toEqual([{ field: "standing", value: "Good" }]);
    expect(quickValues(silent, at, "Good", "Lost words?")).toMatchObject({ problem: expect.any(String) });
  });

  test("what was said, newest first", () => {
    expect(saidAbout("areas/team/energy", [read()]).map((each) => each.by)).toEqual(["@kim", "@ada"]);
    expect(saidAbout("areas/team", [read()])).toEqual([]);
  });
});

describe("what it writes", () => {
  test("a new area", () => {
    const make = (name: string, good = "") => newArea("areas", name, good, SEATS, NOTES);
    expect(make(" Home & garden ", " Good means tidy. ")).toEqual({ target: "areas/home-garden/about.md", changes: [["area", "true"], ["good", "Good means tidy."]] });
    expect(make("Home")).toEqual({ target: "areas/home/about.md", changes: [["area", "true"]] });
    expect(make("")).toEqual({ problem: "Give the area a name." });
    expect(make("!!!")).toEqual({ problem: "Use a letter or a number in the name." });
    expect(make("TEAM")).toEqual({ problem: "There is an area called TEAM already." });
    expect(make("Energy")).toEqual({ problem: "There is an area called Energy already." });
  });

  test("a new check-in reads back as one that asks its maker about its area", () => {
    const made = newCheckIn({ dataFolder: "data", area: { folder: "areas/team/energy", name: 'Team: "energy"' }, me: "ada", timeZone: "Europe/London", taken: ["data/team-energy-check-in"] });
    expect(made.path).toBe("data/team-energy-check-in-2/about.md");
    const front = /^---\n([\s\S]*?)\n---\n/.exec(made.text)![1]!.split("\n");
    for (const line of ['title: "Team: \\"energy\\" check-in"', "source: check-in", '  - "areas/team/energy"', "every: week", "on: Monday", 'at: "9:00 AM"', "timezone: Europe/London", '  - "@ada"']) expect(front).toContain(line);
    const got = readCheckIn(source({ on: "Monday", at: "9:00 AM", timezone: "Europe/London" }, "data/team-energy-check-in-2"), made.text, null) as ReadCheckIn;
    expect(got.checkIn.responses).toBe("data/team-energy-check-in-2/answers.csv");
    expect(got.checkIn.questions.map((each) => [each.name, each.ask, each.required])).toEqual([["standing", "How’s it going?", true], ["happening", "What’s happening?", false]]);
    expect(introOf(made.text)).toBe("A short look at how it’s going.");
    expect(made.text).toContain("![[data/team-energy-check-in-2/answers.csv]]");
    const long = newCheckIn({ dataFolder: "data", area: { folder: "areas/x", name: "A very long name for an area that goes on and on and on" }, me: "@ada", timeZone: "UTC", taken: [] });
    expect((parseFormBlocks(long.text) as { error?: string }[])[0]!.error).toBeUndefined();
  });

  test("one more question, and nothing else in the note moves", () => {
    type Blocks = { config: { fields: { name: string; ask?: string; type: string }[] } }[];
    const fieldsOf = (text: string) => (parseFormBlocks(text) as Blocks)[0]!.config.fields;
    const text = `# Team\n\nBefore.\n\n${FORM(STANDING, HAPPENING)}\n\nAfter.\n`;
    const added = withQuestion(text, { ask: " How many people, if any, are away? ", type: "number" }) as { text: string };
    expect(fieldsOf(added.text)).toHaveLength(3);
    expect(fieldsOf(added.text)[2]).toMatchObject({ type: "number", ask: "How many people, if any, are away?" });
    const was = text.split("\n");
    const is = added.text.split("\n");
    expect(is.filter((line) => was.includes(line))).toEqual(was);
    expect(is).toHaveLength(was.length + 1);
    // Two alike, a word no column may have, one that isn't in our letters: each still gets a column of its own.
    const many = ["How many?", "How many?", "Password?", "At?", "Área", "¿¿??"].reduce((at, ask) => (withQuestion(at, { ask, type: "line" }) as { text: string }).text, text);
    expect(new Set(fieldsOf(many).map((each) => each.name)).size).toBe(8);
    expect(withQuestion("# No form\n", { ask: "Why?", type: "line" })).toMatchObject({ problem: expect.any(String) });
    const full = FORM(...Array.from({ length: 24 }, (_, i) => `name: q${i}, type: number`));
    expect(withQuestion(full, { ask: "One more?", type: "line" })).toMatchObject({ problem: expect.any(String) });
  });

  test("one more number stays behind the main one, and a second time changes its goal", () => {
    const at = seat("areas/sign-ups");
    expect(addedEdit(at, "Visits", "over 100").metrics.map((each) => each.name)).toEqual(["Sign-up rate", "Form time", "Visits"]);
    // Picking one the area has, with no goal written, is never how its goal goes away.
    expect(addedEdit(at, "Form time", null).metrics).toEqual(at.metrics);
    expect(addedEdit(at, "form TIME", "under 30 s").metrics.map((each) => each.target)).toEqual([at.metrics[0]!.target, "under 30 s"]);
  });
});
