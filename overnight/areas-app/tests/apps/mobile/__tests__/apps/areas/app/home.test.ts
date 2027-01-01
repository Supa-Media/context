/**
 * @jest-environment jsdom
 */
/** The Areas app's first page, its list on the left, and making an area. */
import { afterEach, describe, expect, test } from "@jest/globals";
import { AreasHome } from "@context/areas/screens/app/AreasHome";
import { AreasSide } from "@context/areas/screens/app/AreasSide";
import { NewArea } from "@context/areas/screens/app/NewArea";
import type { AreasHomeProps, AreasSideProps, NewAreaProps } from "@context/areas/screens/app/contract";
import { all, area, BRAND, close, dec, drawnIn, ENERGY, FINANCE, HIRING, isOff, label, one, press, SEARCH, shared, show, SIGNUPS, type, valueOf, words } from "./given";

const AREAS = [SEARCH, SIGNUPS, BRAND, HIRING, FINANCE, ENERGY];
const went: string[] = [];
const go = (word: string) => (at?: string) => void went.push(typeof at === "string" ? `${word} ${at}` : word);
const home = (more: Partial<AreasHomeProps> = {}) =>
  show(AreasHome, { ...shared(), areas: AREAS, last: dec(21), waiting: 2, onCheckIn: go("check in"), onArea: go("area"), onAdd: go("add"), ...more });
afterEach(() => (close(), void went.splice(0)));
const order = (id: string) => [...one(id).querySelectorAll("[data-testid^=areas-card-], [data-testid^=areas-row-]")].map((each) => each.getAttribute("data-testid"));

describe("all areas", () => {
  test("opens with what is slipping, then who nobody has asked about, then the rest in one line each", async () => {
    await home();
    expect(words("areas-home")).toContain("3 areas are slipping 2 are doing fine, 1 has no check-in yet.");
    expect(words("areas-home")).toContain("All areas Last check-in Dec 21");
    expect(order("areas-home-slipping")).toEqual(["areas-card-areas/finance", "areas-card-areas/signups", "areas-card-areas/team-energy"]);
    expect(order("areas-home-quiet")).toEqual(["areas-row-areas/brand"]);
    expect(order("areas-home-fine")).toEqual(["areas-row-areas/hiring", "areas-row-areas/search"]);
    expect(order("areas-home")).toEqual([...order("areas-home-slipping"), ...order("areas-home-quiet"), ...order("areas-home-fine")]);
  });

  test("a card says since when, the number against its aim, and why", async () => {
    await home();
    const card = words("areas-card-areas/signups");
    for (const part of ["Signups", "Since Dec 8", "44% · aim 60%", "Ada The new form loses people on step 2."]) expect(card).toContain(part);
    expect(drawnIn("areas-card-areas/signups", "line")[0]).toMatchObject({ values: "[62,57,50,44]", goal: "60", thin: "false" });
    expect(drawnIn("areas-card-areas/signups", "face")[0]).toMatchObject({ who: "ada" });
    expect(label("areas-card-areas/signups")).toBe("Signups. slipping since Dec 8. 44%, aim 60%. Ada said The new form loses people on step 2.");
  });

  test("one nobody has explained asks why, and says no date it doesn't know", async () => {
    await home();
    expect(words("areas-card-areas/finance")).toContain("Nobody has said why yet.");
    expect(words("areas-card-areas/finance")).not.toContain("Since");
    expect(label("areas-say-areas/finance")).toBe("Say why Finance is slipping");
    expect(all("areas-say-areas/signups")).toHaveLength(0);
  });

  test("one with no number shows its last check-ins", async () => {
    await home();
    expect(drawnIn("areas-card-areas/team-energy", "ring").map((ring) => ring.state)).toEqual(["slipping", "quiet", "fine", "fine", "slipping"]);
    expect(words("areas-card-areas/team-energy")).toContain("Slipping · good last time");
    expect(drawnIn("areas-card-areas/team-energy", "line")).toHaveLength(0);
  });

  test("a quiet row says how it is in words too", async () => {
    await home();
    expect(words("areas-row-areas/search")).toContain("84% · aim 80%");
    expect(words("areas-row-areas/hiring")).toContain("Good, said Dec 21");
    expect(words("areas-row-areas/brand")).toContain("No check-in");
    expect(label("areas-row-areas/brand")).toBe("Brand, no check-in. No check-in");
    expect(drawnIn("areas-row-areas/search", "line")[0]).toMatchObject({ thin: "true" });
  });

  test("presses go where they say", async () => {
    await home();
    await press(one("areas-card-areas/signups"));
    await press(one("areas-row-areas/search"));
    await press(one("areas-home-check-in"));
    await press(one("areas-home-add"));
    expect(went).toEqual(["area areas/signups", "area areas/search", "check in", "add"]);
    went.splice(0);
    // One press, one place: a button is never inside another.
    expect(one("areas-home").querySelectorAll("button button, [role=button] [role=button]")).toHaveLength(0);
    await press(one("areas-say-areas/finance"));
    expect(went).toEqual(["area areas/finance"]);
    expect(label("areas-home-check-in")).toBe("Check in, 2 waiting");
  });

  test("a reader is shown nothing they can't do, and nothing slipping is said kindly", async () => {
    await home({ areas: [SEARCH, HIRING], onAdd: null, onCheckIn: null, waiting: null, last: null });
    for (const id of ["areas-home-add", "areas-home-check-in", "areas-home-quiet"]) expect(all(id)).toHaveLength(0);
    expect(words("areas-home")).toContain("Nothing is slipping All 2 areas are doing fine.");
    expect(words("areas-home")).not.toContain("Last check-in");
  });

  test("a phone says it in groups under one title", async () => {
    await home(shared({ compact: true }));
    const page = words("areas-home");
    expect(page.indexOf("Areas")).toBe(0);
    expect(page.indexOf("3 slipping")).toBeLessThan(page.indexOf("1 with no check-in"));
    expect(page.indexOf("1 with no check-in")).toBeLessThan(page.indexOf("2 doing fine"));
    expect(all("areas-say-areas/finance")).toHaveLength(0);
    for (const id of ["areas-home-check-in", "areas-home-add"]) expect(all(id)).toHaveLength(1);
  });

  test("never names who holds an area, and never scores anybody", async () => {
    await home();
    expect(words("areas-home")).not.toMatch(/owner|overdue|score|\d+ of \d+/i);
  });
});

describe("the list on the left", () => {
  const side = (more: Partial<AreasSideProps> = {}) => show(AreasSide, { ...shared(), areas: AREAS, open: "areas/signups", onHome: go("home"), onArea: go("area"), onAdd: go("add"), ...more });

  test("the same three groups, with the open one marked", async () => {
    await side();
    expect(words("areas-side-group-slipping")).toBe("Slipping Finance Signups Team energy");
    expect(words("areas-side-group-quiet")).toBe("No check-in Brand");
    expect(words("areas-side-group-fine")).toBe("Doing fine Hiring Search");
    expect(one("areas-side-areas/signups").getAttribute("aria-current")).toBe("page");
    expect(one("areas-side-home").getAttribute("aria-current")).not.toBe("page");
    expect(label("areas-side-areas/signups")).toBe("Signups, slipping");
    await press(one("areas-side-areas/search"));
    await press(one("areas-side-home"));
    await press(one("areas-side-add"));
    expect(went).toEqual(["area areas/search", "home", "add"]);
  });

  test("search keeps what has the words in its name", async () => {
    await side({ open: null, onAdd: null });
    expect(one("areas-side-home").getAttribute("aria-current")).toBe("page");
    expect(all("areas-side-add")).toHaveLength(0);
    await type("areas-side-search", " EN");
    expect(all("areas-side-group-fine")).toHaveLength(0);
    expect(words("areas-side-group-slipping")).toBe("Slipping Team energy");
    await type("areas-side-search", "zebra");
    expect(words("areas-side")).toContain("No area has that name.");
  });
});

describe("making an area", () => {
  const made: string[] = [];
  let answer: string | null = null;
  afterEach(() => ((answer = null), void made.splice(0)));
  const page = (more: Partial<NewAreaProps> = {}) => show(NewArea, { ...shared(), areas: [], first: true, onMake: async (name, good) => (made.push(`${name}|${good}`), answer), onClose: go("close"), ...more });

  test("the first visit says what an area is, and adds one after another", async () => {
    await page();
    expect(words("new-area")).toContain("What do you look after? The things that never finish, like health, money or a team. Once a week we’ll ask how each one is going.");
    expect([isOff("new-area-done"), isOff("new-area-another")]).toEqual([true, true]);
    await type("new-area-name", " Home ");
    await type("new-area-good", "Good means it’s tidy.");
    await press(one("new-area-another"));
    expect(made).toEqual(["Home|Good means it’s tidy."]);
    expect([valueOf("new-area-name"), valueOf("new-area-good")]).toEqual(["", ""]);
    expect(went).toEqual([]);
    await page({ areas: [area("Home", "quiet", { good: "Good means it’s tidy." })] });
    expect(words("new-area-made-areas/home")).toBe("Home Good means it’s tidy.");
    await press(one("new-area-done"));
    expect([made.length, went]).toEqual([1, ["close"]]);
  });

  test("a name that can't be used keeps the words and says why", async () => {
    answer = "There is an area called Home already.";
    await page({ first: false });
    expect(words("new-area")).toContain("Add an area");
    expect(words("new-area")).not.toContain("never finish");
    await type("new-area-name", "Home");
    await press(one("new-area-done"));
    expect(words("new-area")).toContain("There is an area called Home already.");
    expect([valueOf("new-area-name"), went]).toEqual(["Home", []]);
    answer = null;
    await press(one("new-area-done"));
    expect(went).toEqual(["close"]);
  });
});
