/** @jest-environment jsdom */
import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { buildHome } from "../features/console/home/homeModel";
import { buildInbox } from "../features/console/home/inboxModel";
import { useHomeSource, type HomeSource } from "../features/console/home/useHomeSource";
import { buildTreeRows } from "../features/console/files/tree";
import { macOutOfReach } from "../features/console/storage/macHost";
import { useMacNotePaths } from "../features/console/home/useMacNotePaths";
import type { FolderListing } from "../features/console/files/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const root = createRoot(document.createElement("div"));
afterEach(() => act(() => root.render(null)));

const listings = {
  "": { path: "", folderDefault: "private", truncated: false, manifestUsable: true, entries: [{ kind: "folder", name: "projects", path: "projects", visibility: "private", inherited: "private", exception: false }] },
} as unknown as Record<string, FolderListing>;
const PATHS = ["projects/boats.md", "projects/anchors.md", "projects/sums.csv", ".context/x.md"];

function source(id: string | null | undefined, paths?: readonly string[]): HomeSource {
  let found: HomeSource | undefined;
  const Probe = () => ((found = useHomeSource(id, "owner", listings, paths)), null);
  act(() => root.render(createElement(Probe)));
  return found!;
}

test("a phone lists the notes of a workspace on a computer, which keeps no copy on the phone and no times", () => {
  const { notes, undated } = source(undefined, PATHS);
  const home = buildHome({ notes, folders: [], shared: new Set(), pins: [], opened: [], recents: null, tag: null, now: 1 });
  const inbox = buildInbox({ notes, home, entries: [], isMe: () => false, now: 1, undated });
  expect(inbox.groups.map(({ label, notes: rows }) => [label, rows.map(({ path }) => path)])).toEqual([["All notes", ["projects/anchors.md", "projects/boats.md"]]]);
});

test("a workspace nobody is asking about is empty", () => {
  expect(source(null, PATHS).notes).toEqual([]);
});

test("a computer that is asleep has nothing loading in the file list", () => {
  const rows = (unread: boolean) => buildTreeRows({ listings: {}, expanded: new Set(), selectedPath: null, unread }).map(({ kind }) => kind);
  expect(rows(false)).toEqual(["loading"]);
  expect(rows(true)).toEqual([]);
  expect(macOutOfReach({ macAsleep: { mac: null, seen: true } })).toBe(true);
  expect(macOutOfReach({ macReach: "unreachable" })).toBe(true);
  expect(macOutOfReach({ macReach: "awake" })).toBe(false);
  expect(macOutOfReach({})).toBe(false);
});

test("the paths are asked again when a listing changes, and a failed question is no answer", async () => {
  jest.useFakeTimers();
  const answers: (readonly string[] | null)[] = [null, ["a.md"], ["b.md"]];
  const readNotePaths = jest.fn(async () => answers.shift() ?? null);
  let found: ReturnType<typeof useMacNotePaths> = {};
  const Probe = (props: Parameters<typeof useMacNotePaths>[0]) => ((found = useMacNotePaths(props, true)), null);
  const draw = async (more: object = {}) => {
    await act(async () => root.render(createElement(Probe, { contextId: "ws", listings: { ...listings }, readNotePaths, ...more } as never)));
    await act(async () => { await jest.advanceTimersByTimeAsync(500); });
    return found;
  };
  expect(await draw()).toEqual({ retry: expect.any(Function), asking: false });
  expect(await draw()).toEqual({ paths: ["a.md"] });
  expect(await draw()).toEqual({ paths: ["b.md"] });
  expect(await draw({ macAsleep: { mac: null, seen: true } })).toEqual({ paths: ["b.md"] });
  expect(readNotePaths).toHaveBeenCalledTimes(3);
  expect(await draw({ contextId: "another" })).toEqual({ retry: expect.any(Function), asking: false });
  jest.useRealTimers();
});
