/** @jest-environment jsdom */
/**
 * Switching workspace draws Home once, with the person's own notes (Dev, 2027-01-02). Before, it drew the last
 * workspace's rows, the top folder's notes and everyone's newest ones on the way.
 *
 * SABOTAGE, each applied, seen to fail, and reverted:
 *  1. `unanswered` taken for an answer in `<Page>`.          → "a switch draws nothing but this person's own notes"
 *  2. `settled` always true in `useHomePlaces`.              → the same
 *  3. The reset during the draw taken out of `useHomeSource`. → "another workspace's rows are never handed out"
 *  4. `keepPlaces` not called.                               → "the next switch is drawn from the phone, with no answer"
 *  5. `keepPlaces` given the epoch of the write.               → "signing out clears what was kept"
 *  6. Kept places read at any clearance.                     → "what was kept as an owner is not drawn for a member"
 *  7. `fed` ignored in `homeNeeds`.                         → "with no edit of theirs in Recent"
 *  8. The key not compared in `useHomeSource`.               → the same
 *  9. No page memory.                                        → "with nothing kept and no answer"
 */
import { beforeEach, expect, jest, test } from "@jest/globals";
import { openSqlNotes } from "@context/offline-store";
import { createPageMemory, Page, PageMemoryProvider } from "@context/sdk/page";
import { act, createElement, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";

let mockStore: unknown;
let mockLive: Record<string, unknown> = {};
jest.mock("../../features/offline/savedCopies", () => ({ openSavedCopies: async () => mockStore, cleanUpOwed: () => false }));
jest.mock("../../features/offline/deviceFirst", () => ({ deviceFirst: () => true }));
jest.mock("convex/react", () => ({
  useConvex: () => ({}),
  useQueries: (spec: Record<string, { args: { workspaceId: string } }>) =>
    Object.fromEntries(Object.entries(spec).map(([name, { args }]) => [name, mockLive[`${args.workspaceId}/${name}`]])),
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

import { useHomeAsk } from "../../features/console/home/useHomeAsk";
import { useHomePlaces } from "../../features/console/home/useHomePlaces";
import { useHomeSource } from "../../features/console/home/useHomeSource";
import type { InboxActivity } from "../../features/console/home/inboxModel";
import { homeNeeds } from "../../features/console/home/homeNeeds";
import { PhoneNotes } from "../../features/console/phoneShell/PhoneNotes";
import { visibilityTierForRole } from "../../features/console/visibility";
import { currentEpoch, endSession } from "../../features/offline/epoch";
import { publishMirrorNotesChanged } from "../../features/offline/mirrorEvents";
import { NOTHING_NEEDED, putMirroredNotes } from "../../features/offline/mirror";
import { mirroredNames } from "../../features/offline/mirrorFolders";
import { guardMirror, type MirrorStore } from "../../features/offline/mirrorStoreCore";
import { testDb } from "./sqliteDb";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let store: MirrorStore;
const put = (ws: string, path: string, text: string, updatedAt: number, etag = "1") =>
  putMirroredNotes(store, currentEpoch(), "private", ws, [{ path, text, etag, updatedAt, visibility: "private", inherited: "private", exception: false, readOnly: false }], NOTHING_NEEDED, Date.now());
const settle = (ms = 60) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
const isMe = () => true;
const NONE: never[] = [];
const listing = (ws: string) => ({ "": { path: "", folderDefault: "private", entries: [{ kind: "file", name: "top.md", path: "top.md", updatedAt: 3, visibility: "private" }], truncated: false, ws } }) as never;
const LISTINGS = { ws_a: listing("ws_a"), ws_b: listing("ws_b") };
type Ws = keyof typeof LISTINGS;

/** Every different list of rows that was on screen, in order, and what the source handed out at each draw. */
async function home(role = "owner") {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const drawn: string[] = [];
  const handed: { ws: Ws; titles: string[]; recents: string[] }[] = [];
  const names = { ws_a: await mirroredNames(store, "private", "ws_a"), ws_b: await mirroredNames(store, "private", "ws_b") };
  let feed: { loaded: boolean; entries: readonly InboxActivity[] } = { loaded: true, entries: NONE };
  const memory = createPageMemory();
  const Console = ({ ws, note }: { ws: Ws; note: boolean }) => {
    const places = useHomePlaces(ws, true, visibilityTierForRole(role));
    const question = useHomeAsk({ names: names[ws]!, listings: LISTINGS[ws], places, entries: feed.entries });
    const source = useHomeSource(ws, role, LISTINGS[ws], undefined, question);
    useLayoutEffect(() => void handed.push({ ws, titles: source.notes.map((note) => note.title), recents: places.recents.map((each) => each.path) }));
    // A note open takes Home down, as the console does.
    return note ? null : createElement(PageMemoryProvider, { value: memory }, createElement(Page, {
      name: "home", of: ws, as: role, words: "Opening Home", needs: homeNeeds(places, feed, source),
      children: (all: { places: { pins: never[]; recents: never[] }; entries: readonly InboxActivity[]; source: typeof source }) =>
        createElement(PhoneNotes, { source: all.source, ...all.places, entries: all.entries, isMe, ready: true, opening: null, onOpen: () => {} }),
    } as never));
  };
  const see = () => {
    const rows = [...container.querySelectorAll('[data-testid="phone-note-row"]')].map((row) => row.textContent).join(" | ");
    const empty = container.querySelector('[data-testid="phone-notes-empty"]') !== null;
    const now = empty ? "says none" : rows === "" ? "quiet" : rows;
    if (drawn.at(-1) !== now) drawn.push(now);
  };
  const watch = new MutationObserver(see);
  watch.observe(container, { childList: true, subtree: true, characterData: true });
  const open = async (ws: Ws, note = false) => {
    await act(async () => root.render(createElement(Console, { ws, note })));
    see();
    await settle();
  };
  return { open, drawn, handed, refuse: (ws: Ws) => void (names[ws] = { ...names[ws]!, paths: [], folders: [] }), feed: (next: typeof feed) => void (feed = next), close: () => act(async () => (watch.disconnect(), root.unmount(), container.remove())) };
}

const DAY = 86_400_000;
beforeEach(async () => {
  mockStore = store = guardMirror(await openSqlNotes(testDb().db));
  const now = Date.now();
  await put("ws_a", "home/mine-a.md", "# Mine A", now - DAY);
  await put("ws_a", "home/bot-a.md", "# Bot A", now);
  await put("ws_b", "home/mine-b.md", "# Mine B", now - DAY);
  await put("ws_b", "home/bot-b.md", "# Bot B", now);
  const edited = (path: string) => [{ path, at: now, kind: "edited", editedAt: now }];
  mockLive = { "ws_a/pins": [], "ws_a/opened": [], "ws_a/recents": edited("home/mine-a.md"), "ws_b/pins": [], "ws_b/opened": [], "ws_b/recents": edited("home/mine-b.md") };
});
const later = (ws: Ws) => {
  const { [`${ws}/pins`]: pins, [`${ws}/recents`]: recents, ...rest } = mockLive;
  const all = mockLive;
  mockLive = { ...rest };
  return { pins, recents, arrive: () => void (mockLive = all) };
};
const only = (drawn: string[]) => drawn.filter((each) => each !== "quiet").map((each) => each.replace(/(Mine|Bot) ([AB]).*/, "$1 $2"));

test("a switch draws nothing but this person's own notes", async () => {
  const page = await home();
  await page.open("ws_a");
  const answer = later("ws_b");
  await page.open("ws_b");
  // The page that was there stays until the next is whole.
  expect(page.drawn).toHaveLength(2);
  answer.arrive();
  await page.open("ws_b");
  expect(only(page.drawn)).toEqual(["Mine A", "Mine B"]);
  await page.close();
});

test("another workspace's rows are never handed out", async () => {
  const page = await home();
  await page.open("ws_a");
  await page.open("ws_b");
  expect(page.handed.some(({ titles }) => titles.includes("Mine A"))).toBe(true);
  expect(page.handed.filter(({ ws, titles }) => ws === "ws_b" && titles.some((title) => title.endsWith(" A")))).toEqual([]);
  await page.close();
});

test("the next switch is drawn from the phone, with no answer", async () => {
  const first = await home();
  await first.open("ws_b");
  await first.close();
  later("ws_b");
  const page = await home();
  await page.open("ws_b");
  expect(only(page.drawn)).toEqual(["Mine B"]);
  await page.close();
});

test("what was kept as an owner is not drawn for a member", async () => {
  const first = await home();
  await first.open("ws_b");
  await first.close();
  expect(await store.readBody("private", "ws_b", "lists", "places.json")).toContain("mine-b");
  later("ws_b");
  const page = await home("member");
  await page.open("ws_b");
  expect(page.drawn.join()).not.toContain("Mine");
  expect(page.handed.flatMap(({ recents }) => recents)).toEqual([]);
  await page.close();
});

test("with nothing kept and no answer, Home still draws in the end; somebody who wrote nothing gets the newest", async () => {
  later("ws_b");
  const page = await home();
  await page.open("ws_b");
  expect(page.drawn.at(-1)).toBe("quiet");
  await settle(2_600);
  expect(page.drawn.at(-1)).toContain("Bot B");
  // Once is enough: back from a note, still with no answer, the list is there at once.
  await page.open("ws_b", true);
  const before = page.drawn.length;
  await page.open("ws_b");
  expect(page.drawn.slice(before)).toEqual([expect.stringContaining("Bot B")]);
  await page.close();
  mockLive = { ...mockLive, "ws_b/pins": [], "ws_b/recents": [] };
  const none = await home();
  await none.open("ws_b");
  expect(none.drawn.at(-1)).toContain("Bot B");
  await none.close();
}, 10_000);

test("with no edit of theirs in Recent, the feed is waited for before the newest are drawn", async () => {
  mockLive = { ...mockLive, "ws_b/recents": [] };
  // Theirs is older than all the phone reads without being asked: agents have written since.
  const now = Date.now();
  await putMirroredNotes(store, currentEpoch(), "private", "ws_b", Array.from({ length: 420 }, (_, at) => ({ path: `home/bots/${at}.md`, text: `# Bot B ${at}`, etag: "1", updatedAt: now - at, visibility: "private" as const, inherited: "private" as const, exception: false, readOnly: false })), NOTHING_NEEDED, now);
  const page = await home();
  page.feed({ loaded: false, entries: NONE });
  await page.open("ws_b");
  expect(page.drawn.at(-1)).toBe("quiet");
  page.feed({ loaded: true, entries: [{ at: new Date().toISOString(), kind: "revised", by: "@me", via: null, paths: ["home/mine-b.md"] } as unknown as InboxActivity] });
  await page.open("ws_b");
  expect(only(page.drawn)).toEqual(["Mine B"]);
  await page.close();
});

test("the server refusing the workspace takes its notes off the page at once", async () => {
  const page = await home();
  await page.open("ws_b");
  expect(page.drawn.at(-1)).toContain("Mine B");
  page.refuse("ws_b");
  await page.open("ws_b");
  expect(page.drawn.at(-1)).not.toContain("Mine B");
  await page.close();
});

test("with the pins still unanswered, a note renamed meanwhile is drawn so", async () => {
  later("ws_b");
  const page = await home();
  await page.open("ws_b");
  await settle(2_600);
  await put("ws_b", "home/bot-b.md", "# Bot new", Date.now() + 1, "2");
  publishMirrorNotesChanged("ws_b");
  await settle(1_600);
  expect(page.drawn.at(-1)).toContain("Bot new");
  await page.close();
}, 10_000);

test("signing out clears what was kept, and nothing is kept after it", async () => {
  const page = await home();
  await page.open("ws_b");
  expect(await store.readBody("private", "ws_b", "lists", "places.json")).not.toBeNull();
  endSession();
  await store.clearAll();
  // An answer still arriving while the page goes.
  mockLive = { ...mockLive, "ws_b/recents": [{ path: "home/bot-b.md", at: 1, kind: "edited", editedAt: 1 }] };
  await page.open("ws_b");
  expect(await store.readBody("private", "ws_b", "lists", "places.json")).toBeNull();
  await page.close();
});
