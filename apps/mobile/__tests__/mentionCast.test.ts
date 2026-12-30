/**
 * @jest-environment jsdom
 *
 * One failed read of the bot cards must not leave a comment's @ list without its bots until the app is reopened
 * (Dev2, 2026-12-30): the cards are read again, and until they all are, the list never says a name is nobody's.
 *
 * Sabotage: dropping the retry in `useMentionCast` fails this.
 */

import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useMentionCast } from "../features/console/files/comments/tex/mentionBots";
import { askedOnce } from "../features/console/files/comments/tex/useTexInNote";
import { rememberFolder } from "../features/console/files/folderPage/pageCache";
import type { FolderListSource, ListNote } from "../features/console/files/listBlock/model";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => void jest.useRealTimers());

test("a name is asked about once, and again only where no answer came", async () => {
  let answer: ReadonlySet<string> | null = null;
  const ask = jest.fn(async () => answer);
  const once = askedOnce(ask);
  expect(await once(["steve"])).toBeNull();
  answer = new Set(["steve"]);
  expect(await once(["steve"])).toEqual(new Set(["steve"]));
  expect(await once(["steve"])).toEqual(new Set(["steve"]));
  expect(ask).toHaveBeenCalledTimes(2);
});

test("a read that failed is tried again, and the bots arrive", async () => {
  jest.useFakeTimers();
  let down = true;
  const card: ListNote = { path: "bots/steve-jobs/about.md", properties: { holder: "Steve Jobs", kind: "agent", bot: "grok" }, updatedAt: 1 };
  const load = jest.fn(async (folder: string) => {
    if (down) return { notes: [], complete: false };
    return { notes: folder === "bots" ? [card] : [], complete: true };
  });
  const source = { load, loadFront: async () => [] } as unknown as FolderListSource;
  let seen: ReturnType<typeof useMentionCast> | null = null;
  const Probe = () => ((seen = useMentionCast(source)), null);
  const root = createRoot(document.createElement("div"));
  await act(async () => {
    root.render(createElement(Probe));
    await jest.advanceTimersByTimeAsync(0);
  });
  expect(seen!.bots).toEqual([]);
  expect(seen!.known).toBe(false);
  down = false;
  await act(async () => {
    await jest.advanceTimersByTimeAsync(2_000);
  });
  expect(seen!.bots).toEqual([{ handle: "@steve-jobs", name: "Steve Jobs", kind: "bot" }]);
  expect(seen!.known).toBe(true);
  const reads = load.mock.calls.length;
  await act(async () => {
    await jest.advanceTimersByTimeAsync(60_000);
  });
  expect(load.mock.calls.length).toBe(reads);
  act(() => root.unmount());
});

test("an unfinished read never takes away the bots already held", async () => {
  jest.useFakeTimers();
  const card: ListNote = { path: "bots/steve-jobs/about.md", properties: { holder: "Steve Jobs", kind: "agent", bot: "grok" }, updatedAt: 1 };
  const source = { load: async () => ({ notes: [], complete: false }), loadFront: async () => [{ path: "index.md", properties: {} }] } as unknown as FolderListSource;
  rememberFolder(source, "bots", { notes: [card], complete: true });
  let seen: ReturnType<typeof useMentionCast> | null = null;
  const Probe = () => ((seen = useMentionCast(source)), null);
  const root = createRoot(document.createElement("div"));
  await act(async () => {
    root.render(createElement(Probe));
    await jest.advanceTimersByTimeAsync(60_000);
  });
  expect(seen!.bots.map((bot) => bot.name)).toEqual(["Steve Jobs"]);
  expect(seen!.known).toBe(false);
  act(() => root.unmount());
});
