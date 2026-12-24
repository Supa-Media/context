/**
 * @jest-environment jsdom
 */

/**
 * SUPA-310: the Projects List draws a project's lifecycle from the project index's answer where the page does not hold
 * the sheet, with no read of its own. The answer is the sheet's own words, so it reads as the sheet does; what the page
 * holds wins; and after a change it is never drawn again until a newer answer lands.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, Fragment, useState, type FunctionComponent } from "react";
import { createRoot } from "react-dom/client";
import { drawnSheet } from "../../mcp/src/workspaceStore/projectSheets.js";
import type { FolderItem } from "../features/console/files/folderPage/model";
import { forgetPageCache, rememberBody } from "../features/console/files/folderPage/pageCache";
import { useCardLifecycle, type CardLifecycle } from "../features/console/files/folderPage/projects/CardSteps";
import { parseLifecycle } from "../features/console/files/folderPage/projects/lifecycle";
import { projectListItems } from "../features/console/files/folderPage/projects/projectIds";
import { useDerivedProjectItemsState } from "../features/console/files/folderPage/projects/useDerivedProjectItems";
import { forgetFreshLifecycleReads } from "../features/console/files/folderPage/projects/useNearestLifecycle";
import { useOutsideProjectsState } from "../features/console/files/folderPage/projects/useOutsideProjects";
import type { FolderListSource, IndexedLifecycle, ListNote } from "../features/console/files/listBlock/model";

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
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));

const SHEET = "areas/ops/lifecycle.csv";
const sheet = (state: string) => `id,step,type,owner,done when,prompt,state\ncode,Code complete,blocking,Ada,merged,long words,${state}\nlive,Live,blocking,Ada,,,\n`;
const told = (state: string): IndexedLifecycle => ({ path: SHEET, own: true, etag: state, text: drawnSheet(sheet(state)) });
const note = (lifecycle?: IndexedLifecycle): ListNote => ({
  path: "areas/ops/about.md",
  properties: { id: "SUPA-1", status: "in progress" },
  ...(lifecycle === undefined ? {} : { lifecycle }),
});
const rows = (notes: readonly ListNote[]) => projectListItems("projects", [], null, notes, "archive");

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

test("every row carries its lifecycle: the folder's own, a single note's and one kept elsewhere", () => {
  const own = { path: "projects/web", kind: "folder", properties: { id: "SUPA-2" } } as unknown as FolderItem;
  const plain = { path: "projects/plain", kind: "folder", properties: { id: "SUPA-3" } } as unknown as FolderItem;
  const web: IndexedLifecycle = { path: "projects/web/lifecycle.csv", own: true, etag: "w", text: "" };
  const single: IndexedLifecycle = { path: "areas/one.lifecycle.csv", own: true, etag: "o", text: "" };
  const items = projectListItems(
    "projects",
    [own, plain],
    null,
    [
      { path: "projects/web/about.md", properties: { id: "SUPA-2" }, lifecycle: web },
      { path: "projects/plain/about.md", properties: { id: "SUPA-3" } },
      { path: "areas/one.md", properties: { id: "SUPA-4" }, lifecycle: single },
      note(told("active")),
    ],
    "archive",
  );
  expect(items.map((item) => [item.path, item.lifecycle?.path])).toEqual([
    ["projects/web", web.path],
    ["projects/plain", undefined],
    ["areas/one.md", single.path],
    ["areas/ops", SHEET],
  ]);
  expect(items[1]).toBe(plain);
});

describe("a row the page holds no sheet for", () => {
  test("draws its steps and status from the index with no read, and waits for nothing", async () => {
    const { source, readBody } = sourceWith({ state: "done" });
    const items = rows([note(told("done"))]);
    let card: CardLifecycle | null = null;
    let state: ReturnType<typeof useDerivedProjectItemsState> | null = null;
    mount(() => {
      card = useCardLifecycle(source, "areas/ops", "folder", items[0]!.lifecycle);
      state = useDerivedProjectItemsState(items, source);
      return null;
    });
    // On the first render, before any effect could have read.
    expect(card!.own).toBe(true);
    expect(card!.steps.map((step) => step.state)).toEqual(["done", "waiting"]);
    expect(state!.known).toBe(true);
    expect(state!.items[0]!.status).toBe("verifying");
    await settle();
    expect(readBody).not.toHaveBeenCalled();
  });

  test("no sheet anywhere, a sealed one and a folder's own steps read as they do from the sheets", async () => {
    const { source, readBody } = sourceWith({ state: "done" });
    const seen: Record<string, CardLifecycle | null> = {};
    const cases: Record<string, IndexedLifecycle> = {
      none: { path: SHEET, own: true, etag: null, text: null },
      sealed: { path: SHEET, own: true, etag: "s", sealed: true, text: null },
      above: { path: "lifecycle.csv", own: false, etag: "t", text: drawnSheet(sheet("done")) },
    };
    const status: Record<string, string> = {};
    mount(() => {
      for (const [name, lifecycle] of Object.entries(cases)) {
        // The cases are fixed, so the hooks run in one order.
        // eslint-disable-next-line react-hooks/rules-of-hooks
        seen[name] = useCardLifecycle(source, "areas/ops", "folder", lifecycle);
        // eslint-disable-next-line react-hooks/rules-of-hooks
        status[name] = useDerivedProjectItemsState(rows([note(lifecycle)]), source).items[0]!.status;
      }
      return null;
    });
    await settle();
    expect(seen.none).toBeNull();
    expect(seen.sealed).toBeNull();
    expect(seen.above!.own).toBe(false);
    // Only a project's own sheet moves its status.
    expect(status).toEqual({ none: "in progress", sealed: "in progress", above: "in progress" });
    expect(readBody).not.toHaveBeenCalled();
  });

  test("with no answer from the index, the sheet is read as before", async () => {
    const { source, readBody } = sourceWith({ state: "done" });
    const items = rows([note()]);
    let status = "";
    mount(() => {
      const state = useDerivedProjectItemsState(items, source);
      status = `${state.known}:${state.items[0]!.status}`;
      return null;
    });
    expect(status).toBe("false:in progress");
    await settle();
    expect(status).toBe("true:verifying");
    expect(readBody).toHaveBeenCalledWith(SHEET);
  });
});

test("the sheet the page holds wins over the index", () => {
  const { source } = sourceWith({ state: "done" });
  rememberBody(source, SHEET, { kind: "text", text: sheet("done") });
  const items = rows([note(told("active"))]);
  let seen = "";
  mount(() => {
    const card = useCardLifecycle(source, "areas/ops", "folder", items[0]!.lifecycle);
    seen = `${card!.steps[0]!.state}:${useDerivedProjectItemsState(items, source).items[0]!.status}`;
    return null;
  });
  expect(seen).toBe("done:verifying");
});

describe("an edit is never followed by the lifecycle from before it", () => {
  test("a change reads the sheet itself, on rows drawn already and on rows drawn after it", async () => {
    const { source, readBody, signal } = sourceWith({ state: "done", loadProjects: async () => [note(told("active"))] });
    const seen: Record<string, string | undefined> = {};
    // As the page draws it: a row is there only once the list names its project.
    function Row({ name, item }: { name: string; item: FolderItem }) {
      seen[name] = useCardLifecycle(source, item.path, "folder", item.lifecycle)?.steps[0]!.state;
      return null;
    }
    let showLate: (on: boolean) => void = () => undefined;
    function Page() {
      const items = rows(useOutsideProjectsState(source, true).notes);
      const [late, setLate] = useState(false);
      showLate = setLate;
      return createElement(
        Fragment,
        null,
        items.map((item) => createElement(Row, { key: item.path, name: "row", item })),
        late ? items.map((item) => createElement(Row, { key: `late ${item.path}`, name: "late", item })) : null,
      );
    }
    mount(Page);
    await settle();
    expect(seen).toEqual({ row: "active" });
    expect(readBody).not.toHaveBeenCalled();
    // The list is read again at most every 30 seconds, so the old answer is still the newest one it has.
    act(signal);
    await settle();
    act(() => showLate(true));
    await settle();
    expect(seen).toEqual({ row: "done", late: "done" });
    expect(readBody.mock.calls.filter(([path]) => path === SHEET)).toHaveLength(1);
  });

  test("a row first drawn after the change, whose sheet nobody has read, reads it", async () => {
    const { source, readBody, signal } = sourceWith({ state: "done", loadProjects: async () => [note(told("active"))] });
    let items: FolderItem[] = [];
    let shown: string | undefined;
    mount(() => {
      items = rows(useOutsideProjectsState(source, true).notes);
      return null;
    });
    await settle();
    expect(items[0]!.lifecycle).toBeDefined();
    act(signal);
    expect(items.map((item) => [item.path, item.lifecycle])).toEqual([["areas/ops", undefined]]);
    mount(() => {
      shown = useCardLifecycle(source, items[0]!.path, "folder", items[0]!.lifecycle)?.steps[0]!.state;
      return null;
    });
    await settle();
    expect(shown).toBe("done");
    expect(readBody).toHaveBeenCalledWith(SHEET);
  });

  test("an answer on its way when the change came keeps its projects and drops their lifecycles", async () => {
    let answer: (notes: ListNote[]) => void = () => undefined;
    const { source, signal } = sourceWith({ state: "done", loadProjects: () => new Promise<ListNote[]>((resolve) => (answer = resolve)) });
    let notes: readonly ListNote[] = [];
    mount(() => {
      notes = useOutsideProjectsState(source, true).notes;
      return null;
    });
    act(signal);
    await act(async () => answer([note(told("active"))]));
    expect(notes.map((each) => [each.path, each.lifecycle])).toEqual([["areas/ops/about.md", undefined]]);
  });
});
