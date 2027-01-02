/** @jest-environment jsdom */
/** The phone's pages are built from the notes they show. SABOTAGE: read the list in `useHomeSource` when a question is given. */
import { beforeEach, expect, jest, test } from "@jest/globals";
import { openSqlNotes } from "@context/offline-store";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

let mockStore: unknown;
jest.mock("../../features/offline/savedCopies", () => ({ openSavedCopies: async () => mockStore }));

import { HOME_REST_MS, useHomeSource, type HomeSource } from "../../features/console/home/useHomeSource";
import { useHomeAsk } from "../../features/console/home/useHomeAsk";
import type { HomePin } from "../../features/console/home/homeModel";
import { folderCounts } from "../../features/console/home/folderHead";
import { currentEpoch } from "../../features/offline/epoch";
import { NOTHING_NEEDED, putMirroredNotes } from "../../features/offline/mirror";
import { mirroredNames } from "../../features/offline/mirrorFolders";
import { publishMirrorNotesChanged } from "../../features/offline/mirrorEvents";
import { guardMirror, type MirrorStore } from "../../features/offline/mirrorStoreCore";
import { testDb } from "./sqliteDb";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const WS = "ws_one";
let store: MirrorStore;
const put = (path: string, text: string, etag = "1", updatedAt = 1) =>
  putMirroredNotes(store, currentEpoch(), "private", WS, [{ path, text, etag, updatedAt, visibility: "private", inherited: "private", exception: false, readOnly: false }], NOTHING_NEEDED, Date.now());
const settle = (ms = 40) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));

beforeEach(async () => {
  mockStore = store = guardMirror(await openSqlNotes(testDb().db));
});

test("Home, its counts and its meetings come without the list, and a new pin or a changed note is asked for", async () => {
  await put("home/a.md", "# First");
  await put("old/pin.md", "---\ntitle: Kept\ntype: meeting\n---\n");
  await put("team/meetings/2026-10-02-talk.md", "# Talk");
  const names = (await mirroredNames(store, "private", WS))!;
  const whole = jest.spyOn(store, "readIndex");
  const asks = jest.spyOn(store as Required<MirrorStore>, "readNotes");
  let pins: HomePin[] = [];
  let source!: HomeSource;
  const LISTINGS = {};
  const places = { recents: [] };
  const Probe = ({ pinned }: { pinned: HomePin[] }) => {
    const question = useHomeAsk({ names, listings: LISTINGS, places: { ...places, pins: pinned } });
    source = useHomeSource(WS, "owner", LISTINGS, undefined, question);
    return null;
  };
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Probe, { pinned: pins })));
  await settle();
  expect(source.notes.map((note) => note.title).sort()).toEqual(["First", "Kept", "Talk"]);
  expect(source.meetings!()).toBe(2);
  expect(folderCounts(source.paths!, source.folders, "team")).toEqual({ notes: 1, folders: 1 });
  const first = source.notes;

  // Nothing is different: nothing is drawn again.
  await settle(HOME_REST_MS);
  publishMirrorNotesChanged(WS);
  await settle(HOME_REST_MS + 60);
  expect(source.notes).toBe(first);

  await put("home/a.md", "# Second", "2", 2);
  publishMirrorNotesChanged(WS);
  await settle(HOME_REST_MS + 60);
  expect(source.notes.find((note) => note.path === "home/a.md")!.title).toBe("Second");

  asks.mockClear();
  pins = [{ path: "old/pin.md", kind: "note" }];
  await act(async () => root.render(createElement(Probe, { pinned: pins })));
  // At once, in the middle of a rest.
  await settle();
  expect(asks).toHaveBeenCalledWith("private", WS, { at: ["old/pin.md"] });
  expect(whole).not.toHaveBeenCalled();
  await act(async () => root.unmount());
}, 20_000);
