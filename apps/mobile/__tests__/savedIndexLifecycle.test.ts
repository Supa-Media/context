/**
 * @jest-environment jsdom
 */

/**
 * A Projects page drawn from this browser's saved copy (SUPA-272 option C) holds what the project index said of each
 * lifecycle (SUPA-310). Those are drawn until the index answers, are never the answer, and go with a refusal.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../features/offline/browserCopy", () => ({ useBrowserCopy: () => true }));

import { act, createElement, Fragment, useMemo } from "react";
import { createRoot } from "react-dom/client";
import type { FolderItem } from "../features/console/files/folderPage/model";
import { forgetPageCache, forgetSourcePages } from "../features/console/files/folderPage/pageCache";
import { restoreParts } from "../features/console/files/folderPage/pageParts";
import { useCardLifecycle } from "../features/console/files/folderPage/projects/CardSteps";
import { indexedAt, lastIndexedAt, rememberIndexed, savedIndexedAt } from "../features/console/files/folderPage/projects/indexedLifecycles";
import { projectListItems } from "../features/console/files/folderPage/projects/projectIds";
import { useDerivedProjectItemsState } from "../features/console/files/folderPage/projects/useDerivedProjectItems";
import { forgetFreshLifecycleReads } from "../features/console/files/folderPage/projects/useNearestLifecycle";
import { useOutsideProjectsState } from "../features/console/files/folderPage/projects/useOutsideProjects";
import { readOnlySource } from "../features/console/files/folderPage/sourceBase";
import type { FolderListSource, ListNote } from "../features/console/files/listBlock/model";

const SHEET = "areas/ops/lifecycle.csv";
const sheet = (state: string) => `id,step,type,owner,state\ncode,Code complete,blocking,Ada,${state}\nlive,Live,blocking,Ada,\n`;
const note = (state: string): ListNote => ({
  path: "areas/ops/about.md",
  properties: { id: "SUPA-1", status: "queued" },
  lifecycle: { path: SHEET, own: true, etag: state, text: sheet(state) },
});

const roots: (() => void)[] = [];
beforeEach(() => {
  forgetPageCache();
  forgetFreshLifecycleReads();
});
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
});
const settle = (ms = 20) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));

/** The Projects page's parts over a saved copy whose lifecycle was "active", and an index the test answers. */
function openSaved() {
  let answer: (found: readonly ListNote[] | null) => void = () => {};
  const loadProjects = jest.fn(() => new Promise<readonly ListNote[] | null>((resolve) => (answer = resolve)));
  const readBody = jest.fn(async (path: string) => (path === SHEET ? { text: sheet("done"), encrypted: false } : null));
  const source: FolderListSource = { load: async () => null, setProperty: async () => null, readBody, loadProjects };
  restoreParts(source, "projects", { read: { notes: [], complete: true }, bodies: [], outside: [note("active")] });
  const seen = { cards: [] as string[], statuses: [] as string[] };
  const push = (list: string[], value: string) => void (value !== list.at(-1) && list.push(value));
  function Row({ item, from }: { item: FolderItem; from: FolderListSource }) {
    push(seen.cards, useCardLifecycle(from, item.path, item.kind)?.steps[0]?.state ?? "none");
    return null;
  }
  function Page({ from }: { from: FolderListSource }) {
    const outside = useOutsideProjectsState(from, true);
    const items = useMemo(() => projectListItems("projects", [], null, outside.notes, "archive"), [outside.notes]);
    const derived = useDerivedProjectItemsState(items, from);
    push(seen.statuses, derived.items.map((item) => item.status).join());
    return createElement(Fragment, null, derived.items.map((item) => createElement(Row, { key: item.path, item, from })));
  }
  const root = createRoot(document.createElement("div"));
  roots.push(() => act(() => root.unmount()));
  const draw = (from: FolderListSource) => act(() => root.render(createElement(Page, { from })));
  return { source, readBody, loadProjects, seen, draw, answer: (found: readonly ListNote[] | null) => act(async () => answer(found)) };
}

test("the copy's steps are drawn at once, and the index's one answer replaces them with nothing between", async () => {
  const page = openSaved();
  page.draw(readOnlySource(page.source));
  await settle();
  expect(page.seen).toEqual({ cards: ["active"], statuses: ["in progress"] });
  // The folder's own notes land first: the page may be changed again while the index is still on its way.
  page.draw(page.source);
  await settle();
  await page.answer([note("done")]);
  await settle();
  expect(page.seen).toEqual({ cards: ["active", "done"], statuses: ["in progress", "verifying"] });
  expect(page.loadProjects).toHaveBeenCalledTimes(1);
  expect(page.readBody).not.toHaveBeenCalled();
});

test("the copy's steps never pass as the answer: a project the index leaves out has its sheet read", async () => {
  const page = openSaved();
  page.draw(readOnlySource(page.source));
  const { lifecycle: _untold, ...untold } = note("active");
  await page.answer([untold]);
  await settle();
  expect(page.readBody).toHaveBeenCalledWith(SHEET);
  expect(page.seen).toEqual({ cards: ["active", "done"], statuses: ["in progress", "verifying"] });
});

test("a refusal forgets what the index said and what the copy held", () => {
  const { source } = openSaved();
  expect(savedIndexedAt(source, SHEET)).toBeDefined();
  forgetSourcePages(source);
  expect(savedIndexedAt(source, SHEET)).toBeUndefined();
  rememberIndexed(source, [note("done")]);
  expect(indexedAt(readOnlySource(source), SHEET)).toBeDefined();
  forgetSourcePages(source);
  expect(lastIndexedAt(source, SHEET)).toBeUndefined();
});
