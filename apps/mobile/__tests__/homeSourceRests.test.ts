/** @jest-environment jsdom */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

/**
 * What the phone's Notes page is built from, while a sync is running: read again at most once a rest, and handed on
 * only when something in it is different. SABOTAGE: load at once again in `finally`, or always set what was read.
 */

let mockStore: unknown;
jest.mock("../features/offline/savedCopies", () => ({ openSavedCopies: async () => mockStore }));

import { HOME_REST_MS, useHomeSource, type HomeSource } from "../features/console/home/useHomeSource";
import { currentEpoch } from "../features/offline/epoch";
import { NOTHING_NEEDED, putMirroredNotes } from "../features/offline/mirror";
import { publishMirrorNotesChanged } from "../features/offline/mirrorEvents";
import { memoryStore } from "../features/offline/memory";
import { guardMirror, kvMirrorStore, type MirrorStore } from "../features/offline/mirrorStoreCore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const LISTINGS = {};
const WS = "ws_one";
let store: MirrorStore;

const put = (path: string, text: string, etag: string) =>
  putMirroredNotes(store, currentEpoch(), "private", WS, [{ path, text, etag, visibility: "private", inherited: "private", exception: false, readOnly: false }], NOTHING_NEEDED, Date.now());
const settle = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  jest.useFakeTimers();
  const kept = kvMirrorStore(memoryStore(), "files");
  // As on a phone: nobody else writes it, so the list read once is held.
  mockStore = store = guardMirror({
    ...kept,
    alone: true,
    writeIndex: async (...at) => void (await kept.writeIndex(currentEpoch(), ...at)),
    writeBody: async (...at) => void (await kept.writeBody(currentEpoch(), ...at)),
    removeBody: async (...at) => void (await kept.removeBody(...at)),
  } as Parameters<typeof guardMirror>[0]);
});
afterEach(() => void jest.useRealTimers());

test("a running sync is read once a rest, and the same notes are the same answer", async () => {
  await put("a.md", "# First", "1");
  await put("b.md", "# Beside", "1");
  const seen: HomeSource[] = [];
  const Probe = () => (seen.push(useHomeSource(WS, "owner", LISTINGS)), null);
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe)));
  await settle(0);
  const first = seen.at(-1)!;
  expect(first.notes.map((note) => note.title)).toEqual(["First", "Beside"]);

  // Nothing is different: the page that draws from it has nothing to work out again.
  publishMirrorNotesChanged(WS);
  await settle(HOME_REST_MS);
  await settle(HOME_REST_MS);
  expect(seen.at(-1)).toBe(first);

  publishMirrorNotesChanged(WS);
  await settle(0);
  const bodies = jest.spyOn(store, "readBody");
  for (const words of ["Second", "Third", "Fourth"]) {
    await put("a.md", `# ${words}`, words);
    publishMirrorNotesChanged(WS);
    await settle(10);
  }
  expect(bodies).not.toHaveBeenCalled();
  expect(seen.at(-1)).toBe(first);
  await settle(HOME_REST_MS);
  const last = seen.at(-1)!;
  expect(last.notes.map((note) => note.title)).toEqual(["Fourth", "Beside"]);
  // The note that did not change is the very same row.
  expect(last.notes[1]).toBe(first.notes[1]);
  await act(async () => root.unmount());
});

test("the folders' facts are the same answer when only a note changed", async () => {
  const facts: HomeSource["folderFacts"][] = [];
  const listings = (note: number, folder: number) =>
    ({ "": { path: "", entries: [{ kind: "folder", path: "Work", name: "Work", updatedAt: folder }, { kind: "file", path: "a.md", name: "a.md", updatedAt: note }] } }) as unknown as typeof LISTINGS;
  const Probe = ({ at }: { at: typeof LISTINGS }) => (facts.push(useHomeSource(WS, "owner", at).folderFacts), null);
  const root = createRoot(document.createElement("div"));
  const show = (note: number, folder: number) => act(async () => root.render(createElement(Probe, { at: listings(note, folder) })));
  await show(1, 1);
  const first = facts.at(-1)!;
  expect(first.get("Work")).toEqual({ updatedAt: 1 });
  await show(2, 1);
  expect(facts.at(-1)).toBe(first);
  await show(2, 2);
  expect(facts.at(-1)!.get("Work")).toEqual({ updatedAt: 2 });
  await act(async () => root.unmount());
});
