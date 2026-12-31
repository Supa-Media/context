/**
 * @jest-environment jsdom
 */

/**
 * The Projects page's Leads and Areas (Seyi, 2026-12-26): whose each project is (`projects/projectLeads.ts`), the places
 * it is put in (`projects/projectFocus.ts`), and the page of all of them and of one (`projects/PlacesPage.tsx`,
 * `PlaceHead.tsx`), drawn by the real folder page over the fixture's made-up café.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { withAlternateFronts } from "@context/projects/screens/logic/projectIds";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act } from "react";
import { clearBots, setBots } from "../../../features/console/faces/botIdentity";
import { setJobFoldersNow } from "../../../features/console/files/jobIcons/jobFoldersNow";
import { areaTitles } from "../../../features/console/files/folderPage/areas/useAreaChoices";
import { rebuiltPages } from "../../../features/console/files/folderPage/appHost/eitherPage";
import { folderItems, type FolderItem } from "../../../features/console/files/folderPage/model";
import { cachedFolder, forgetPageCache, rememberFolder, readFolder } from "../../../features/console/files/folderPage/pageCache";
import { areaPlaces, byUrgencyGroups, leadPlaces, placesAt, sentenceTitle, urgentWords, type FocusPlace } from "@context/projects/screens/logic/projectFocus";
import type { LeadChart } from "@context/sdk/folder";
import { chartIndex, leadOf } from "@context/projects/screens/logic/projectLeads";
import { projectName } from "@context/projects/screens/logic/projectFilters";
import { forgetLeadCharts } from "@context/projects/screens/logic/useLeadChart";
import { projectsLook, setProjectsRedesign } from "../../../features/console/files/folderPage/projectsLook";
import type { FolderPageHost } from "../../../features/console/files/folderPage/FolderPage";
import { forgetViews, rememberView } from "../../../features/console/files/folderPage/viewMemory";
import { forgetProjectViews, rememberedFocus, rememberFocus } from "@context/projects/screens/logic/viewPreferences";
import { LEADS_BOTS, LEADS_CHART, LEADS_FILES } from "../../../features/e2e/projects/leadsSeed";
import { projectsStore } from "../../../features/e2e/projects/projectsStore";
import { all, mount, one, press, strip, unmountAll, windowOf } from "../../projectPage/fixtures";

const store = (files: readonly (readonly [string, string])[] = LEADS_FILES) => projectsStore({ canWrite: false, files });
const held = store();
const notesOf = async (folder: string) => (await held.source.load(folder, { complete: true } as never))!.notes;

const index = (chart: LeadChart = LEADS_CHART) => chartIndex(chart, (position) => (position.actor === null ? [] : [position.actor, position.actor.replace("-", " ")]));
const said = (places: readonly FocusPlace[]): unknown[] => places.map((place) => [place.label, place.items.length, ...(place.inside.length > 0 ? [said(place.inside)] : [])]);
const names = (items: readonly FolderItem[]) => items.map(projectName);

let items: FolderItem[] = [];
beforeEach(async () => {
  items = folderItems("projects", held.listing("projects").entries, await notesOf("projects")).items;
});
const project = (area: string | undefined, owner?: string, assignee?: string) => ({ properties: { ...(area === undefined ? {} : { area }), ...(owner === undefined ? {} : { owner }), ...(assignee === undefined ? {} : { assignee }) } });
const lead = (...lines: Parameters<typeof project>) => leadOf(project(...lines), "areas", index())?.title;

describe("whose a project is", () => {
  // Sabotage: take the nearest holder and a supplier project is the Supplier lead's own, off the Kitchen lead's page.
  test("the lead of the area's highest holder, whole path or short, in any case", () => {
    expect(lead("kitchen")).toBe("Kitchen lead");
    expect(lead("areas/Kitchen/suppliers")).toBe("Kitchen lead");
    expect(lead("money/taxes")).toBe("CFO");
  });

  // Sabotage: climb past a person and every project is the Owner's.
  test("up the chart, but never past a person or into the one position over everybody", () => {
    const chart: LeadChart = { root: "areas", positions: LEADS_CHART.positions.map((position) => (position.id === "pos-1" ? { ...position, kind: "bot" } : position)) };
    expect(leadOf(project("kitchen/suppliers"), "areas", index(chart))?.title).toBe("Kitchen lead");
    expect(lead(undefined, "stock-bot")).toBe("Kitchen lead");
  });

  test("with no area anybody holds, the owner's lead, then the assignee's, then nobody's", () => {
    expect(lead("garden", "Till Bot", "menu-bot")).toBe("CFO");
    expect(lead(undefined, "@grace", "menu-bot")).toBe("Kitchen lead");
    expect(lead(undefined, "@grace")).toBeUndefined();
  });

  test("a reporting loop ends", () => {
    const loop: LeadChart = { root: "areas", positions: [{ id: "a", parent: "b", actor: "x", kind: "bot", areas: ["one"] }, { id: "b", parent: "a", actor: "y", kind: "bot", areas: [] }] };
    expect(leadOf(project("one"), "areas", index(loop))?.id).toBe("b");
  });
});

describe("the places", () => {
  const titleOf = (position: { title?: string }) => position.title ?? "";

  test("leads, with the positions under them, most projects first and No lead last", () => {
    expect(said(leadPlaces(items, "areas", index(), titleOf))).toEqual([
      ["Kitchen lead", 7, [["Supplier Lead", 3], ["Menu & Recipe Writer", 2]]],
      ["CFO", 3],
      ["No lead", 1],
    ]);
  });

  // Sabotage: count a folder that only groups areas ("rooms") and the cold store is a step further down.
  test("areas and sub-areas by their notes' names, past a folder that is no area", async () => {
    const places = areaPlaces(items, "areas", areaTitles("areas", await notesOf("areas")));
    expect(said(places)).toEqual([["Kitchen", 7, [["Cold store", 1], ["Suppliers", 1]]], ["Money", 2], ["No area", 2]]);
  });

  test("a reader with none of the areas' notes still has each project's own words", () => {
    expect(areaTitles("areas", [])("kitchen/cold-store")).toBe("Cold store");
  });

  test("the way to a place stops where it no longer leads", () => {
    const places = leadPlaces(items, "areas", index(), titleOf);
    expect(placesAt(places, ["pos-2", "pos-4"]).map((place) => place.id)).toEqual(["pos-2", "pos-4"]);
    expect(placesAt(places, ["pos-2", "gone"]).map((place) => place.id)).toEqual(["pos-2"]);
    expect(placesAt(places, ["gone", "pos-4"])).toEqual([]);
  });

  test("urgency: words and groups, a project with no priority among the later ones", () => {
    expect(urgentWords(items.filter((item) => item.status !== "finished"))).toBe("2 P0, 3 P1");
    expect(urgentWords([])).toBe("Nothing urgent");
    const nowhere = areaPlaces(items, "areas", (path) => path).at(-1)!;
    expect(byUrgencyGroups(nowhere.items).map((group) => [group.label, ...names(group.items)])).toEqual([["Later", "Tip sharing", "Terrace permit"]]);
  });

  test("titles in sentence case, keeping initials and names", () => {
    expect(sentenceTitle("Menu & Recipe Writer", () => false)).toBe("Menu & recipe writer");
    expect(sentenceTitle("Deputy CTO for Tex", (word) => word === "Tex")).toBe("Deputy CTO for Tex");
  });
});

// Both versions until the old one goes (SUPA-542).
describe.each([false, true])("the page, rebuilt: %s", (rebuilt) => {
  const page = (chart: LeadChart | null = LEADS_CHART, files?: readonly (readonly [string, string])[]): FolderPageHost => ({
    source: store(files).source,
    workspaceId: "ws_test",
    people: [],
    me: ["Ada"],
    leadChart: async () => chart ?? { positions: [], root: "areas" },
  });
  const words = (testID: string) => all(testID).map((node) => strip(node.textContent));
  const labels = (testID: string) => all(testID).map((node) => strip(node.getAttribute("aria-label")));
  const click = async (node: Element | undefined) => {
    await press(node as HTMLElement);
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  };
  const open = async (host = page()) => {
    await mount(host, held.listing("projects"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  };
  const at = (testID: string, name: string) => all(testID).find((node) => strip(node.textContent).startsWith(name));

  const originalMatch = window.matchMedia;
  beforeEach(() => {
    windowOf(1280);
    setBots(LEADS_BOTS);
    setProjectsRedesign(true);
    rebuiltPages.forced = rebuilt;
  });
  afterEach(() => {
    rebuiltPages.forced = null;
    window.matchMedia = originalMatch;
    unmountAll();
    clearBots();
    forgetViews();
    forgetProjectViews();
    forgetLeadCharts();
    forgetPageCache();
    window.localStorage.clear();
    setProjectsRedesign(null as unknown as boolean);
    projectsLook.redesign = false;
  });

  const controller = "project-controller-toggle";
  const withController = (host: FolderPageHost) => {
    const queries: string[] = [];
    const source: FolderPageHost["source"] = {
      ...host.source,
      queryNotes: async ({ folder, diagnose }) => {
        if (diagnose) queries.push(folder);
        const rows: import("@context/sdk").NoteRow[] = [
          { noteId: "terrace", path: folder + "/terrace-permit/about.md", properties: { id: "DEMO-4", owner:"@grace", status:"to do" } },
          { noteId: "autumn", path: folder + "/autumn-menu/about.md", properties: { id: "DEMO-1", title: "Seasonal choices", area: "kitchen", owner: "menu-bot", assignee: "menu-bot", status: "in progress" } },
          { noteId: "kiosk", path: folder + "/kiosk.md", properties: { id: "DEMO-3", title: "Takeout counter", owner: "till-bot", assignee: "till-bot", status: "" } },
          { noteId: "till", path: folder + "/new-till/about.md", properties: { id: "DEMO-2", title: "Register update", owner: "till-bot", assignee: "till-bot", status: "in progress" } },
        ];
        return { kind: "noteQuery", rows, nextCursor: null };
      },
    };
    return { host: { ...host, source }, queries };
  };

  test("Leads uses all SDK pages when the legacy Projects listing cannot load", async () => {
    const host = page();
    const load = jest.fn(async (folder: string) => {
      if (folder === "projects") throw Error("legacy listing unavailable");
      return {notes:[],complete:true};
    });
    const pages: string[] = [];
    await mount({...host, source:{...host.source, load, queryNotes: async input => {
      pages.push(input.cursor ?? "start");
      const slug = input.cursor ? "new-till" : "autumn-menu";
      const assignee = input.cursor ? "till-bot" : "menu-bot";
      return {kind:"noteQuery", rows:[{noteId:slug,path:"projects/"+slug+"/about.md",
        properties:{title:slug,assignee,owner:assignee,id:input.cursor?"DEMO-2":"DEMO-1",status:"in progress"}}],
        nextCursor:input.cursor?null:"1."+"a".repeat(64)};
    }}}, {...held.listing("projects"),entries:[]});
    await act(() => new Promise(resolve => setTimeout(resolve, 20)));
    expect(pages).toEqual(["start","1."+"a".repeat(64)]);
    expect(load.mock.calls.some(([folder])=>folder==="projects")).toBe(false);
    expect(at("projects-focus-place","Kitchen lead")).toBeDefined();
    expect(at("projects-focus-place","CFO")).toBeDefined();
  });

  test("a one-level directory preserves IDs, never fills a child cache and never widens a denial", async () => {
    const load = jest.fn(async () => ({notes:[],complete:true}));
    let denied = false;
    const source: FolderPageHost["source"] = {load, queryNotes: async input => {
      if (denied) throw new Error("folder_query_refused");
      expect(input.diagnose).toBeUndefined();
      expect(input.select).toContain("estimate");
      return {kind:"noteQuery",rows:[{noteId:"alpha",path:"projects/alpha/about.md",properties:{id:"DEMO-1"}}],nextCursor:null};
    }};
    expect((await readFolder(source,"projects")).notes[0]?.noteId).toBe("alpha");
    expect(cachedFolder(source,"projects/alpha")).toBeUndefined();
    rememberFolder(source, "", {notes:[{path:"projects/alpha/about.md",properties:{id:"DEMO-1"}}],complete:true});
    denied = true;
    await expect(readFolder(source,"projects",true)).rejects.toThrow("folder_query_refused");
    expect(cachedFolder(source,"projects")).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });

  test("a cold offline Projects page uses the device copy without loading a query", async () => {
    const queryNotes = jest.fn(async () => { throw new Error("unavailable"); });
    const source = { ...page().source, isOffline: () => true, queryNotes };
    expect((await readFolder(source, "projects")).notes.length).toBeGreaterThan(0);
    expect(queryNotes).not.toHaveBeenCalled();
  });

  test("an explicitly offline Projects page can still use the device copy", async () => {
    const source = {...page().source,queryNotes:async()=>{throw new Error("offline");}};
    expect((await readFolder(source,"projects")).notes.length).toBeGreaterThan(0);
  });

  test.each([390, 1440])("project checks open from Leads and the selected project's own panel at %i", async (width) => {
    windowOf(width);
    const { host, queries } = withController(page());
    await open(host);
    expect(queries).toEqual([]);
    await click(one(controller));
    expect(queries).toEqual(["projects"]);
    expect(document.body.textContent).toContain("Register update");
    await click(at("projects-focus-place", "Kitchen lead"));
    await click(one(controller));
    expect(document.body.textContent).toContain("Seasonal choices");
    expect(document.body.textContent).not.toContain("Register update");
    await click(all("projects-focus-row")[0]);
    expect(one("task-panel").textContent).toContain("Seasonal choices");
    expect(one("task-panel").textContent).not.toContain("Register update");
    expect(all(controller)).toHaveLength(width === 390 ? 1 : 2);
  });

  test("an unassigned lead never shows the whole workspace's checks", async () => {
    await open(withController(page()).host);
    await click(at("projects-focus-place", "No lead"));
    expect(all(controller)).toHaveLength(0);
  });

  test("the ranked List offers project checks without an org chart, and the ordinary list still works without the SDK", async () => {
    await open(withController(page(null)).host);
    expect(all(controller)).toHaveLength(1);
    unmountAll();
    await open(page(null));
    expect(all(controller)).toHaveLength(0);
    expect(all("projects-ranked")).toHaveLength(1);
  });

  test("a single-note project without a status has its own checks in the plain note panel", async () => {
    const files = [["projects/kiosk.md", "---\nid: DEMO-3\nowner: till-bot\nassignee: till-bot\n---\n# Kiosk\n"]] as const;
    await mount(withController(page(LEADS_CHART, files)).host, store(files).listing("projects"));
    await click(at("projects-focus-place", "CFO"));
    await click(one("projects-focus-row"));
    expect(one("task-panel").textContent).toContain("Takeout counter");
    expect(one("task-panel").textContent).not.toContain("Register update");
  });

  test("a project folder opened directly checks the Projects root, even without a status", async () => {
    const folder = "work/autumn-menu";
    const files = [[folder + "/about.md", "---\nid: DEMO-1\n---\n# Menu\n"]] as const;
    const { host, queries } = withController(page(null, files));
    setJobFoldersNow({ inbox: "inbox", archive: "archive", projects: "work" });
    try {
      await mount(host, store(files).listing(folder));
      expect(queries).toEqual(["work"]);
      expect(document.body.textContent).toContain("Seasonal choices");
      expect(document.body.textContent).not.toContain("Register update");
    } finally {
      setJobFoldersNow({ inbox: "inbox", archive: "archive", projects: "projects" });
    }
  });

  // Sabotage: count the parked or finished ones among the active and Kitchen lead has 7 projects, CFO 3.
  test("opens on every lead, by position, with the parked and finished projects counted apart", async () => {
    await open();
    expect(strip(one("folder-view-switch").textContent)).toBe("LeadsAreasBoard");
    expect(words("projects-focus-place")).toEqual(["Kitchen lead2 P0, 2 P16 projects", "CFO1 P12 projects", "No leadNothing urgent1 project"]);
    expect([...words("projects-focus-parked"), ...words("projects-focus-finished")]).toEqual(["1 parked", "1 finished"]);
    await click(one("projects-focus-finished"));
    expect(labels("projects-focus-row")).toEqual(["Spring rota, Stage · Finished, Activity Finished, Size unset · Progress unavailable, Assignee till-bot · CFO, Owner till-bot"]);
  });

  test("stale active steps cannot return finished or backlog projects to a lead's work", async () => {
    const files = ["finished", "backlog", "in progress"].flatMap((status, index) => [
      [`projects/work-${index}/about.md`, `---\ntitle: Work ${index}\npriority: p0\nstatus: ${status}\nowner: oven-bot\nassignee: menu-bot\n---\n`] as const,
      [`projects/work-${index}/lifecycle.csv`, "id,step,state\na,Build,active\n"] as const,
    ]);
    await mount(page(LEADS_CHART, files), store(files).listing("projects"));
    expect(words("projects-focus-parked")).toEqual(["1 parked"]);
    expect(words("projects-focus-finished")).toEqual(["1 finished"]);
    await click(one("projects-focus-finished"));
    expect(labels("projects-focus-row")[0]).toContain("Stage · Finished");
    await click(one("projects-focus-parked"));
    expect(labels("projects-focus-row")[0]).toContain("Stage · Backlog");
    await click(at("projects-focus-place", "Kitchen lead"));
    expect(words("projects-focus-row")).toHaveLength(1);
    expect(one("projects-focus-row").textContent).toContain("Work 2");
  });

  test("a lead's page is theirs alone, and a position under them has a page of its own", async () => {
    await open();
    await click(at("projects-focus-place", "Kitchen lead"));
    expect(all("folder-view-switch")).toHaveLength(0);
    expect(strip(one("projects-focus-path").textContent)).toBe("Projects/Kitchen lead");
    expect(all("project-work-head")).toHaveLength(1);
    expect(all("project-priority")).toHaveLength(3);
    expect(words("projects-focus-word")).toEqual(["All 6", "Menu & recipe writer 2", "Supplier lead 2", "Other 2"]);
    expect(labels("projects-focus-row")).toEqual([
      "Autumn menu, Verifying, Stage · Unavailable, Activity Unknown, Size unset · Progress unavailable, Assignee menu-bot · Menu & recipe writer, Owner oven-bot",
      "Oven repair, Stage · Unavailable, Activity Unknown, Size unset · Progress unavailable, Assignee oven-bot · Kitchen lead, Owner oven-bot",
      "Allergen cards, Stage · Unavailable, Activity Unknown, Size unset · Progress unavailable, Assignee Menu Bot · Menu & recipe writer, Owner oven-bot",
      "Second bakery, Blocked: The oven has no permit, Stage · Unavailable, Activity Unknown, Size unset · Progress unavailable, Assignee stock-bot · Supplier lead, Owner oven-bot",
      "Fridge alarms, Stage · Unavailable, Activity Unknown, Size unset · Progress unavailable, Assignee stock-bot · Supplier lead, Owner oven-bot",
      "Tasting evening, Stage · Unavailable, Activity Unknown, Size unset · Progress unavailable, Assignee @lin, Owner oven-bot",
    ]);

    await click(at("projects-focus-word", "Other"));
    expect(labels("projects-focus-row")).toEqual(["Oven repair, Stage · Unavailable, Activity Unknown, Size unset · Progress unavailable, Assignee oven-bot · Kitchen lead, Owner oven-bot", "Tasting evening, Stage · Unavailable, Activity Unknown, Size unset · Progress unavailable, Assignee @lin, Owner oven-bot"]);
    // The one parked project is the supplier lead's, not one of the others'.
    expect(all("projects-focus-parked")).toHaveLength(0);

    await click(at("projects-focus-word", "Supplier lead"));
    expect(strip(one("projects-focus-path").textContent)).toBe("Projects/Kitchen lead/Supplier lead");
    expect(all("projects-focus-word")).toHaveLength(0);
    // Every row here is the supplier lead's, so none says so.
    expect(labels("projects-focus-row")).toEqual(["Second bakery, Blocked: The oven has no permit, Stage · Unavailable, Activity Unknown, Size unset · Progress unavailable, Assignee stock-bot, Owner oven-bot", "Fridge alarms, Stage · Unavailable, Activity Unknown, Size unset · Progress unavailable, Assignee stock-bot, Owner oven-bot"]);
    expect(words("projects-focus-parked")).toEqual(["1 parked"]);
    expect(all("projects-focus-finished")).toHaveLength(0);
    await click(one("projects-focus-parked"));
    expect(all("project-work-head")).toHaveLength(1);
    expect(all("projects-focus-row")).toHaveLength(3);

    await click(all("projects-focus-up")[0]);
    expect(all("projects-focus-place")).toHaveLength(3);
  });

  test("the title switches to the others beside it", async () => {
    await open();
    await click(at("projects-focus-place", "CFO"));
    await click(one("projects-focus-switch"));
    const rows = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    expect(rows.map((row) => strip(row.textContent))).toEqual(["Kitchen lead", "CFO", "No lead"]);
    await click(rows[0]);
    expect(strip(one("projects-focus-path").textContent)).toBe("Projects/Kitchen lead");
  });

  // Sabotage: keep the place in state alone and the page opens on every lead again.
  test("opens again where it was left, and on every lead when that lead is gone", async () => {
    await open();
    await click(at("projects-focus-place", "CFO"));
    unmountAll();
    await open();
    expect(strip(one("projects-focus-path").textContent)).toBe("Projects/CFO");
    unmountAll();
    rememberFocus("ws_test", "projects", ["left-the-chart"]);
    await open();
    expect(all("projects-focus-place")).toHaveLength(3);
    forgetViews();
    forgetProjectViews();
    expect(rememberedFocus("ws_test", "projects")).toEqual(["left-the-chart"]);
    expect(rememberedFocus("ws_other", "projects")).toEqual([]);
  });

  test("Areas works the same way", async () => {
    await open();
    await click(one("folder-view-areas"));
    expect(words("projects-focus-place")).toEqual(["Kitchen2 P0, 2 P16 projects", "No areaNothing urgent2 projects", "Money1 P11 project"].sort((a, b) => Number(a.startsWith("No area")) - Number(b.startsWith("No area"))));
    await click(at("projects-focus-place", "Kitchen"));
    expect(words("projects-focus-word")).toEqual(["All 6", "Cold store 1", "Suppliers 1", "Other 4"]);
    await click(at("projects-focus-word", "Suppliers"));
    // An area's rows always say whose each is.
    expect(labels("projects-focus-row")).toEqual(["Second bakery, Blocked: The oven has no permit, Stage · Unavailable, Activity Unknown, Size unset · Progress unavailable, Assignee stock-bot · Supplier lead, Owner oven-bot"]);
  });

  test("a project opens beside its lead's list, and closes on the way to another", async () => {
    await open();
    await click(at("projects-focus-place", "Kitchen lead"));
    await click(all("projects-focus-row")[0]);
    expect(all("task-panel-peek")).toHaveLength(1);
    await click(at("projects-focus-word", "Supplier lead"));
    expect(all("task-panel-peek")).toHaveLength(0);
  });

  test("a phone goes back a step at a time, and a project opens in place of the list", async () => {
    windowOf(390);
    rememberFocus("ws_test", "projects", ["pos-2", "pos-4"]);
    await open();
    expect(all("projects-focus-path")).toHaveLength(0);
    expect(strip(one("projects-focus-back").textContent)).toBe("Kitchen lead");
    await click(all("projects-focus-row")[0]);
    expect(all("projects-phone-panel")).toHaveLength(1);
    expect(all("projects-focus-head")).toHaveLength(0);
    // The way back from it is to the lead's page.
    expect(one("projects-phone-panel").textContent).toContain("Supplier lead");
    unmountAll();
    await open();
    await click(one("projects-focus-back"));
    expect(strip(one("projects-focus-back").textContent)).toBe("Projects");
    await click(one("projects-focus-back"));
    expect(all("projects-focus-place")).toHaveLength(3);
  });

  test.each([390, 800, 1440])("shows stage and weighted evidence beside distinct assignee and owner at %i", async width => {
    if (width === 800) window.matchMedia = query => ({ matches: query.includes("pointer: fine"), media: query }) as MediaQueryList;
    windowOf(width);
    const sheet = "id,step,state,estimate_min,link\nbrief,Plan,done,10,plan.md\ncode,Build,active,30,https://github.com/example/site/pull/4\n";
    const files = [
      ["projects/season/about.md", "---\ntitle: Season\npriority: p0\nstatus: in progress\nowner: oven-bot\nassignee: menu-bot\nestimate: S · 40 active min\n---\n"],
      ["projects/season/lifecycle.csv", sheet],
    ] as const;
    await mount(page(LEADS_CHART, files), store(files).listing("projects"));
    await click(at("projects-focus-place", "Kitchen lead"));
    const row = one("projects-focus-row");
    expect(row.getAttribute("aria-label")).toContain("Size S · 25% verified · 10 of 40 estimated min");
    expect(row.textContent).toContain("25%");
    expect(row.textContent).not.toContain("10 / 40 min");
    expect(one("project-verified-ring").title).toBe("10 of 40 estimated minutes verified · 30 min remaining");
    if (width >= 800) {
      expect(getComputedStyle(one("project-work-table")).minWidth).toBe("800px");
      expect(one("project-work-head").textContent).toContain("ProjectSizeVerifiedStageActivityStep timeAssigneeOwner");
      expect(one("project-cell-size").textContent).toBe("S");
      expect(one("project-cell-name").textContent).not.toContain("25%");
      expect(one("project-cell-assignee").textContent).toContain("menu-bot");
      expect(one("project-cell-owner").textContent).toBe("oven-bot");
    } else expect(all("project-work-head")).toHaveLength(0);
    expect(row.textContent).toContain("menu-bot");
    expect(row.textContent).toContain("oven-bot");
    expect(row.textContent).toContain("Build");
  });

  test("shares one runner read across assigned projects and highlights elapsed time above twice scope", async () => {
    const files = ["first","second"].flatMap(name => [
      ["projects/"+name+"/about.md", "---\ntitle: "+name+"\npriority: p0\nstatus: in progress\nowner: oven-bot\nassignee: menu-bot\n---\n"] as const,
      ["projects/"+name+"/lifecycle.csv", "id,step,state,estimate_min,at\na,Build,active,10,"+new Date(Date.now()-21*60000).toISOString()+"\n"] as const,
    ]);
    const work = jest.fn(async () => ({items:[{task:"projects/first/about.md",state:"working",lastProgressAt:Date.now(),endedAt:null}]}));
    await mount({...page(LEADS_CHART,files),botRun: {work} as unknown as FolderPageHost["botRun"] & {}},store(files).listing("projects"));
    await click(at("projects-focus-place", "Kitchen lead"));
    expect(work).toHaveBeenCalledTimes(1);
    expect(words("project-cell-activity")).toEqual(["Working","Idle"]);
    expect(words("project-cell-time")[0]).toContain("Over 2×");
  });

  test("sorts estimated progress within priority and keeps unknown values last", async () => {
    const files = [["first", "9","2×XL"], ["second", "75","2×S"], ["third", "","M"]].flatMap(([name,done,size]) => [
      ["projects/"+name+"/about.md", "---\ntitle: "+name+"\nsize: "+size+"\npriority: p0\nstatus: in progress\nowner: oven-bot\nassignee: menu-bot\n---\n"] as const,
      ["projects/"+name+"/lifecycle.csv", "id,step,state,estimate_min,link\na,A,done,"+done+",plan.md\nb,B,waiting,"+(100-Number(done))+",\n"] as const,
    ]);
    await mount(page(LEADS_CHART, files), store(files).listing("projects"));
    await click(at("projects-focus-place", "Kitchen lead"));
    await click(one("table-sort-size"));
    expect(words("project-cell-size")).toEqual(["M","2×S","2×XL"]);
    await click(one("table-sort-progress"));
    expect(words("project-cell-progress")).toEqual(["9%", "75%", "—"]);
    await click(one("table-sort-progress"));
    expect(words("project-cell-progress")).toEqual(["75%", "9%", "—"]);
  });

  test("a project parked at its lifecycle's open step is parked, whatever its status says", async () => {
    const sheet = ["id,step,type,owner,approvers,state,by,at,approved,note,due", "brief,Write the brief,blocking,Ada,,parked,,,,later,"].join("\n");
    await open(page(LEADS_CHART, [...LEADS_FILES, ["projects/new-till/lifecycle.csv", sheet]]));
    expect(words("projects-focus-place")[1]).toBe("CFONothing urgent1 project");
    expect(words("projects-focus-parked")).toEqual(["2 parked"]);
  });

  test("with no chart the page is the ranked List, whichever view was remembered", async () => {
    rememberView("ws_test", "projects", "areas");
    await open(page(null));
    expect(strip(one("folder-view-switch").textContent)).toBe("ListBoardLanes");
    expect(all("projects-ranked")).toHaveLength(1);
    expect(all("projects-focus")).toHaveLength(0);
  });
});

test("Projects keeps custom status definitions when the SDK also lists the root README", async () => {
  const path = "projects/README.md";
  const source: FolderPageHost["source"] = {
    load: async () => null,
    loadFront: async folders => {
      expect(folders).toEqual(["projects", ""]);
      return [{path, properties:{doing:["Shipping"]}}];
    },
    queryNotes: async () => ({kind:"noteQuery", rows:[{path,noteId:"root",properties:{}}], nextCursor:null}),
  };
  expect((await readFolder(source, "projects")).notes).toEqual([{path,noteId:"root",properties:{doing:["Shipping"]}}]);
  forgetPageCache();
});

test("an indexed child README fills only folders lacking an SDK about note", () => {
  const note = (path: string) => ({path:"projects/"+path,properties:{id:"DEMO-1"}});
  const primary = note("shop/about.md");
  const alternate = note("cafe/README.md");
  expect(withAlternateFronts("projects", [primary], [alternate, note("shop/index.md"), note("nested/deep/README.md")]))
    .toEqual([primary, alternate]);
});
