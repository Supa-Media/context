/**
 * @jest-environment jsdom
 */

/**
 * SUPA-310: the Projects List draws a project's lifecycle from the project index's answer where the page does not hold
 * the sheet, with no read of its own, on opening and after a change. The answer is the sheet's own words, so it reads as
 * the sheet does; what the page holds wins; and an answer from before a change is never a row's first.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, Fragment, useMemo, useState, type FunctionComponent } from "react";
import { createRoot } from "react-dom/client";
import { drawnSheet } from "../../../../../packages/projects/object/projectSheets.js";
import type { FolderItem } from "../../../features/console/files/folderPage/model";
import { forgetPageCache, readFolder, rememberBody } from "../../../features/console/files/folderPage/pageCache";
import { useCardLifecycle } from "@context/projects/screens/logic/cardLifecycle";
import { parseLifecycle } from "@context/projects/screens/logic/lifecycle";
import { projectListItems } from "@context/projects/screens/logic/projectIds";
import {
  INDEXED_WAIT_MS,
  indexedAt,
  lastIndexedAt,
  indexedSettled,
  ownSheetOf,
  readingIndexed,
  rememberIndexed,
} from "@context/projects/screens/logic/indexedLifecycles";
import { useDerivedProjectItemsState } from "@context/projects/screens/logic/useDerivedProjectItems";
import { forgetFreshLifecycleReads } from "@context/projects/screens/logic/useNearestLifecycle";
import { useOutsideProjectsState } from "@context/projects/screens/logic/useOutsideProjects";
import type { FolderListSource, IndexedLifecycle, ListNote } from "../../../features/console/files/listBlock/model";

const roots: (() => void)[] = [];
beforeEach(() => {
  forgetPageCache();
  forgetFreshLifecycleReads();
});
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
});

function mount(Probe: FunctionComponent) {
  const container = document.createElement("div");
  const root = createRoot(container);
  roots.push(() => act(() => root.unmount()));
  act(() => root.render(createElement(Probe)));
}
const settle = (ms = 20) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));

/** Waits for what should come, however busy the machine is, then a little longer for anything that should not. */
const arrives = async (here: () => boolean) => {
  for (let tries = 0; tries < 200 && !here(); tries++) await settle(10);
  await settle(40);
};

const SHEET = "areas/ops/lifecycle.csv";
const sheet = (state: string) => `id,step,type,owner,done when,prompt,state\ncode,Code complete,blocking,Ada,merged,long words,${state}\nlive,Live,blocking,Ada,,,\n`;
const told = (state: string): IndexedLifecycle => ({ path: SHEET, own: true, etag: state, text: drawnSheet(sheet(state)) });
const note = (lifecycle?: IndexedLifecycle): ListNote => ({
  path: "areas/ops/about.md",
  properties: { id: "SUPA-1", status: "in progress" },
  ...(lifecycle === undefined ? {} : { lifecycle }),
});

function sourceWith(options: { state: string; loadProjects?: FolderListSource["loadProjects"] }) {
  const listeners = new Set<() => void>();
  const readBody = jest.fn(async (path: string) => (path === SHEET ? { text: sheet(options.state), encrypted: false } : null));
  const source: FolderListSource = {
    load: async () => null,
    readBody,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    ...(options.loadProjects === undefined ? {} : { loadProjects: options.loadProjects }),
  };
  return { source, readBody, signal: () => [...listeners].forEach((listener) => listener()) };
}

describe("the index's words read as the sheet does", () => {
  const long = "why ".repeat(200).trim();
  const many = Array.from({ length: 80 }, (_, i) => `s${i},Step ${i},verification,Ada,waiting`).join("\n");
  const sheets: [string, string][] = [
    ["typed headers and quoted cells", 'id:text,Step,state:select,due:date,note\na,"Say ""go"", then\nwait",blocked,2026-12-09 6:00 PM ET,"no crane, no quote"\n'],
    ["approvers, notices, self review and both approval forms", "id,step,approvers,fyi,approved,link,state\nb,Brief,Ada; @Grace; Lin (fyi); Builder's QA subagent,Bo,grace,Ada approved in thread,active\n"],
    ["a skip reason in the state cell, and an unknown state", "id,step,state\na,A,skipped (no screens)\nb,B,In Review\n"],
    ["a historical brief with and without its live step", "id,step,state,link,approvers,approved\nbrief,Brief,historical,https://e.test/1,Ada,Ada\nlive,Live,done,https://e.test/2,,\n"],
    ["a historical brief nothing vouches for", "id,step,state,link\nbrief,Brief,historical,\n"],
    ["more than sixty steps and a long cell", `id,step,type,owner,state,note\n${many}\nz,Z,blocking,Ada,parked,${long}\n`],
    ["holds and builders, Windows line ends, a blank row, a row with no id", "id,step,owner,builder,waiting_on,by,at,state\r\na,A,Ada,Bo,Cy,Ada,2026-12-01,failed\r\n\r\n,Nameless,Ada,,,,,active\r\n"],
    ["no columns a lifecycle has", "name,colour\na,b\n"],
    ["nothing", ""],
  ];
  test.each(sheets)("%s", (_name, text) => {
    const drawn = (steps: ReturnType<typeof parseLifecycle>) => steps.map((step) => ({ ...step, template: "", doneWhen: "", prompt: "" }));
    expect(parseLifecycle(drawnSheet(text))).toEqual(drawn(parseLifecycle(text)));
  });
});

test("an answer is kept by the project's own sheet: a folder's, a single note's, whichever sheet governs", () => {
  expect(ownSheetOf("areas/ops/about.md")).toBe(SHEET);
  expect(ownSheetOf("areas/one.md")).toBe("areas/one.lifecycle.csv");
});

/** The Projects page's own parts, as `FolderPage` wires them: a row is there only once the list names its project. */
function openPage(source: FolderListSource) {
  const seen = { cards: {} as Record<string, string>, statuses: [] as string[], known: false, filter: (_on: boolean) => undefined as void };
  function Row({ item }: { item: FolderItem }) {
    const card = useCardLifecycle(source, item.path, item.kind);
    seen.cards[item.path] = card === null ? "none" : `${card.own ? "own" : "above"} ${card.steps[0]?.state ?? "empty"}`;
    return null;
  }
  function Page() {
    const outside = useOutsideProjectsState(source, true);
    const [on, setOn] = useState(true);
    seen.filter = setOn;
    const items = useMemo(() => projectListItems("projects", [], null, outside.notes, "archive"), [outside.notes]);
    const derived = useDerivedProjectItemsState(items, source);
    seen.known = outside.known && derived.known;
    const status = derived.items.map((item) => item.status).join();
    if (status !== seen.statuses.at(-1)) seen.statuses.push(status);
    return createElement(Fragment, null, on ? derived.items.map((item) => createElement(Row, { key: item.path, item })) : null);
  }
  mount(Page);
  return seen;
}

describe("a row the page holds no sheet for", () => {
  test("draws from the index with no read, though the browser says something changed while the page loads", async () => {
    let calls = 0;
    const { source, readBody, signal } = sourceWith({
      state: "done",
      loadProjects: async () => {
        calls += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return [note(told("done"))];
      },
    });
    const page = openPage(source);
    act(signal);
    await arrives(() => calls >= 2 && page.known && page.cards["areas/ops"] === "own done");
    expect(page.cards).toEqual({ "areas/ops": "own done" });
    expect(page.statuses.at(-1)).toBe("verifying");
    expect(page.known).toBe(true);
    expect(readBody).not.toHaveBeenCalled();
    // The first answer was on its way when the change came, so it is asked for once more, and no more than that.
    expect(calls).toBe(2);
  });

  test("a change asks the index once, reads no sheet, and never shows another group on the way", async () => {
    let state = "active";
    let calls = 0;
    const { source, readBody, signal } = sourceWith({
      state: "done",
      loadProjects: async () => {
        calls += 1;
        // Its about.md says something else than its steps do, so a row without them would show it.
        const answer = [{ ...note(told(state)), properties: { id: "SUPA-1", status: "queued" } }];
        await new Promise((resolve) => setTimeout(resolve, 10));
        return answer;
      },
    });
    const page = openPage(source);
    await arrives(() => page.known);
    page.statuses.length = 0;
    state = "done";
    act(signal);
    // Something else landing meanwhile redraws the page with the answer forgotten.
    act(() => rememberBody(source, "projects/other/lifecycle.csv", { kind: "missing" }));
    await arrives(() => calls >= 2 && page.statuses.length >= 2);
    expect(page.statuses).toEqual(["in progress", "verifying"]);
    expect(page.cards).toEqual({ "areas/ops": "own done" });
    expect(readBody).not.toHaveBeenCalled();
    expect(calls).toBe(2);
  });

  test("no sheet anywhere, a sealed one, a blank one and a folder's own steps read as they do from the sheets", async () => {
    const at = (name: string, lifecycle: IndexedLifecycle): ListNote => ({ path: `areas/${name}/about.md`, properties: { id: `SUPA-${name.length}`, status: "in progress" }, lifecycle });
    const own = (name: string) => ({ path: `areas/${name}/lifecycle.csv`, own: true });
    const { source, readBody } = sourceWith({
      state: "done",
      loadProjects: async () => [
        at("none", { ...own("none"), etag: null, text: null }),
        at("sealed", { ...own("sealed"), etag: "s", sealed: true, text: null }),
        at("blank", { ...own("blank"), etag: "b", text: "" }),
        at("above", { path: "lifecycle.csv", own: false, etag: "t", text: drawnSheet(sheet("done")) }),
      ],
    });
    const page = openPage(source);
    await settle();
    expect(page.cards).toEqual({ "areas/none": "none", "areas/sealed": "none", "areas/blank": "own empty", "areas/above": "above done" });
    // Only a project's own steps move its status.
    expect(page.statuses.at(-1)).toBe("in progress,in progress,in progress,in progress");
    expect(readBody).not.toHaveBeenCalled();
  });
});

describe("where the index has no answer, the sheet is read as before", () => {
  test("a project it left out", async () => {
    const { source, readBody } = sourceWith({ state: "done", loadProjects: async () => [note()] });
    const page = openPage(source);
    await settle();
    expect(page.cards).toEqual({ "areas/ops": "own done" });
    expect(page.statuses.at(-1)).toBe("verifying");
    expect(readBody).toHaveBeenCalledWith(SHEET, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  test("a sheet saved but not handed over yet: the change's answer leaves it out, and the row reads the edit", async () => {
    let lifecycle: IndexedLifecycle | undefined = told("active");
    const { source, readBody, signal } = sourceWith({ state: "done", loadProjects: async () => [note(lifecycle)] });
    const page = openPage(source);
    await settle();
    expect(page.cards).toEqual({ "areas/ops": "own active" });
    lifecycle = undefined;
    act(signal);
    await settle();
    expect(page.cards).toEqual({ "areas/ops": "own done" });
    expect(page.statuses.at(-1)).toBe("verifying");
    expect(readBody).toHaveBeenCalledWith(SHEET, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  test("a change whose index read fails", async () => {
    let up = true;
    const { source, signal } = sourceWith({ state: "done", loadProjects: async () => (up ? [note(told("active"))] : null) });
    const page = openPage(source);
    await settle();
    up = false;
    act(signal);
    await settle();
    expect(page.cards).toEqual({ "areas/ops": "own done" });
  });

  test("an index read too slow to wait for", async () => {
    jest.useFakeTimers();
    try {
      const { source } = sourceWith({ state: "done", loadProjects: async () => null });
      readingIndexed(source, new Promise(() => undefined));
      let done = false;
      void indexedSettled(source).then(() => (done = true));
      await jest.advanceTimersByTimeAsync(INDEXED_WAIT_MS - 1);
      expect(done).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      expect(done).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });
});

test("a sheet the page holds wins over the index, and is read again itself after a change", async () => {
  const { source, readBody, signal } = sourceWith({ state: "done", loadProjects: async () => [note(told("active")), { path: "areas/b/about.md", properties: { id: "SUPA-2" }, lifecycle: { path: "areas/b/lifecycle.csv", own: true, etag: "b", text: "" } }] });
  rememberBody(source, SHEET, { kind: "text", text: sheet("blocked") });
  const page = openPage(source);
  await settle();
  expect(page.cards["areas/ops"]).toBe("own blocked");
  expect(readBody).not.toHaveBeenCalled();
  act(signal);
  await settle();
  expect(page.cards["areas/ops"]).toBe("own done");
  expect(page.statuses.at(-1)!.split(",")[0]).toBe("verifying");
});

test("a row first drawn after a change never draws the answer from before it", async () => {
  let up = true;
  const { source, signal } = sourceWith({ state: "done", loadProjects: async () => (up ? [note(told("active"))] : null) });
  const page = openPage(source);
  await settle();
  act(() => page.filter(false));
  page.cards = {};
  up = false;
  act(signal);
  act(() => page.filter(true));
  expect(page.cards["areas/ops"]).toBe("none");
  await settle();
  expect(page.cards["areas/ops"]).toBe("own done");
});

test("an answer on its way when a change came is drawn for its projects and never for their lifecycles", async () => {
  const answers = [[note(told("active"))], null];
  const { source, signal } = sourceWith({
    state: "done",
    loadProjects: async () => {
      const answer = answers.shift() ?? null;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return answer;
    },
  });
  const page = openPage(source);
  act(signal);
  await settle(60);
  expect(page.cards).toEqual({ "areas/ops": "own done" });
});

/**
 * Bug Basher's review of context#2268: the List is read, a sheet is saved, and the folder listing only names it.
 * Sabotage, confirmed: `readBehindIndex` not called after either answer, or the row not drawing what the page came to hold.
 */
test.each([["the list", 0, 20], ["the listing", 20, 0]])("a sheet saved between the list and the listing is read by name once, with %s first", async (_name, listAfter, listingAfter) => {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const { source: base, readBody } = sourceWith({ state: "done", loadProjects: async () => (await wait(listAfter), [note(told("active"))]) });
  let etag = "done";
  const source: FolderListSource = { ...base, load: async () => (await wait(listingAfter), { notes: [], complete: true, sheets: [{ path: SHEET, text: null, indexed: true, etag }] }) };
  const page = openPage(source);
  await act(async () => void (await readFolder(source, "projects", true)));
  await settle(50);
  expect(page.cards).toEqual({ "areas/ops": "own done" });
  expect(page.statuses.at(-1)).toBe("verifying");
  expect(readBody).toHaveBeenCalledTimes(1);
  // The same save as the list tells: nothing is read.
  etag = "active";
  await act(async () => void (await readFolder(source, "projects", true)));
  await settle(20);
  expect(readBody).toHaveBeenCalledTimes(1);
});

test("signing out forgets every answer", () => {
  const { source } = sourceWith({ state: "done" });
  rememberIndexed(source, [note(told("active"))]);
  expect(indexedAt(source, SHEET)).toBeDefined();
  forgetPageCache();
  expect(indexedAt(source, SHEET)).toBeUndefined();
});

test.each(["folder_query_refused", "query_budget_exceeded"])("a %s refresh clears outside records and remembered sheets", async message => {
  const loadProjects = jest.fn<() => Promise<ListNote[]>>()
    .mockResolvedValueOnce([note(told("done"))]).mockRejectedValueOnce(new Error(message));
  const { source, signal } = sourceWith({ state: "done", loadProjects });
  let found: readonly ListNote[] = [];
  mount(() => {
    found = useOutsideProjectsState(source, true).notes;
    return null;
  });
  await settle();
  expect(found).toHaveLength(1);
  expect(indexedAt(source, SHEET)).toBeDefined();
  await act(async () => signal());
  expect(found).toHaveLength(0);
  expect(lastIndexedAt(source, SHEET)?.body.kind).toBe("locked");
  expect(loadProjects).toHaveBeenCalledTimes(2);
});

test("turning the workspace index off hides rows and forgets its sheets", async () => {
  const loadProjects = jest.fn(async () => [note(told("done"))]);
  const { source, signal } = sourceWith({ state: "done", loadProjects });
  let choose!: (on: boolean) => void;
  let found: readonly ListNote[] = [];
  mount(() => {
    const [on, set] = useState(true);
    choose = set;
    found = useOutsideProjectsState(source, on).notes;
    return null;
  });
  await settle();
  expect(found).toHaveLength(1);
  await act(async () => choose(false));
  await act(async () => signal());
  expect(found).toHaveLength(0);
  expect(lastIndexedAt(source, SHEET)).toBeUndefined();
  expect(loadProjects).toHaveBeenCalledTimes(1);
});

test("a refused index does not fan out to reading each visible project's lifecycle", async () => {
  const { source, readBody } = sourceWith({
    state: "done",
    loadProjects: async () => { throw new Error("query_budget_exceeded"); },
  });
  mount(() => {
    useOutsideProjectsState(source, true);
    useCardLifecycle(source, "areas/ops", "folder");
    return null;
  });
  await settle();
  expect(readBody).not.toHaveBeenCalled();
});

test("a continuously changing index can request only one immediate follow-up", async () => {
  let calls = 0;
  const { source, signal } = sourceWith({
    state: "done",
    loadProjects: async () => {
      await Promise.resolve();
      if (++calls < 5) signal();
      return [note(told("done"))];
    },
  });
  mount(() => { useOutsideProjectsState(source, true); return null; });
  await settle();
  expect(calls).toBe(2);
});
