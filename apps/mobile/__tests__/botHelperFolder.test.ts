/**
 * @jest-environment jsdom
 */

/**
 * A BOT'S HELPERS SHOW IN ITS PANEL THOUGH THE PAGE NEVER READ THEM (SUPA-273).
 *
 * A folder page reads two levels (`PAGE_DEPTH`), and a helper's note sits below that: `bots/<bot>/helpers/` or
 * `bots/<owner>/<bot>/helpers/`. Every earlier test handed the page its helper notes, so the panel was empty in the app
 * while the tests passed. These go through the page's own read, from a source that keeps to the depth it is asked for.
 *
 * Sabotage: giving the panel the page's notes again fails the "panel" tests; refusing a chat on a bot's own page fails
 * the "own page" tests. Fake names and values only.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { describe, expect, test } from "@jest/globals";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { FolderListSource, ListNote } from "../features/console/files/listBlock/model";
import type { PropertyChanges } from "../features/console/files/folderPage/useFolderPage";
import { readFolder } from "../features/console/files/folderPage/pageCache";
import { othersEnvironments } from "../features/console/files/folderPage/areas/othersEnvironments";
import { CARD, fakeIO, page, status, unmounts } from "./botRunner/fixtures";
import { all, one, press, strip } from "./projectPage/fixtures";

const LAYOUTS = ["bots/steve-jobs", "bots/nora/steve-jobs"];
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const helperNote = (folder: string, slug: string, task: string, more: Record<string, string> = {}): ListNote => ({
  path: `${folder}/helpers/${slug}.md`,
  properties: { kind: "helper", helper: "Claude", mail: "claude-via-steve-jo-a3f1", task, status: "working", started: minutesAgo(12), ends: new Date(Date.now() + 3_600_000).toISOString(), ...more },
});

/** A workspace that answers a folder read only as deep as it is asked (`withinDepth`), and can change under the page. */
function workspace(folder: string, more: readonly ListNote[] = []) {
  const beside = folder.slice(0, folder.lastIndexOf("/"));
  const environment = { path: `${beside}/environments/web-app.md`, properties: { network: "allowlist", hosts: ["api.example.com"] } };
  const notes: ListNote[] = [{ path: `${folder}/about.md`, properties: CARD }, environment, helperNote(folder, "draft-notes", "Draft pricing notes"), ...more];
  const listeners = new Set<() => void>();
  const source: FolderListSource = {
    load: async (at, subfolders, depth = Infinity) => {
      const levels = (path: string) => path.slice(at.length + 1).split("/").length;
      return { complete: true, notes: notes.filter((note) => note.path.startsWith(`${at}/`) && levels(note.path) <= (subfolders ? depth : 1)) };
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const saved: (readonly [string, PropertyChanges])[] = [];
  const save = async (path: string, changes: PropertyChanges) => (saved.push([path, changes]), null);
  return { source, notes, saved, save, add: (note: ListNote) => (notes.push(note), act(async () => listeners.forEach((listener) => listener()))) };
}

/** Lin's bot and environment, beside Nora's. */
const LINS: ListNote[] = [
  { path: "bots/lin/scout/about.md", properties: { ...CARD, holder: "Scout", belongs_to: "@lin" } },
  { path: "bots/lin/environments/research.md", properties: { network: "full" } },
];

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

/** The page over what the app reads for `at`: the whole Bots folder, or one bot's own. */
async function open(folder: string, at: string, onPanel?: (panel: ((width: number) => ReactNode) | null) => void, more: readonly ListNote[] = []) {
  const space = workspace(folder, more);
  const read = await readFolder(space.source, at);
  // A bot's own page is drawn over the Bots folder's cards, which the page reads beside it.
  const cards = (await space.source.load("bots", true, 3))!.notes.filter((note) => note.path.endsWith("/about.md"));
  const notes = [...cards, ...read.notes.filter((note) => !cards.includes(note))];
  const io = { ...fakeIO(status("idle", 0)), mail: { read: async () => ({ text: "# Draft pricing notes\n", etag: "e1" }), write: async () => undefined } };
  const container = await page(io, { all: notes, source: space.source, chooseMany: space.save, create: async () => undefined, ...(at === "bots" ? {} : { only: at }), ...(onPanel === undefined ? {} : { onPanel }) });
  await settle();
  return { ...space, container };
}

describe.each(LAYOUTS)("a bot in %s", (folder) => {
  const row = `bot-panel-helper-${folder}/helpers/draft-notes.md`;

  test("its panel, opened from the list, shows its helpers, and one opens its thread", async () => {
    const { container, add } = await open(folder, "bots");
    await press(one("areas-bot-Steve Jobs", container));
    await press(one("bot-chat-header"));
    await settle();
    expect(all(row)).toHaveLength(1);
    const second = `bot-panel-helper-${folder}/helpers/check-logs.md`;
    expect(all(second)).toHaveLength(0);
    // One that starts while the panel is open joins it.
    await add(helperNote(folder, "check-logs", "Check the logs"));
    await settle();
    expect(all(second)).toHaveLength(1);
    await press(one(row));
    await settle();
    expect(strip(one("bot-chat-header").textContent)).toContain("Draft pricing notes");
  });

  // The app said "No environments yet" to a person whose environments sat one level below the page's own read (Dec 25, 2026).
  test("its person's environments are listed, and its Environment row offers them", async () => {
    const { container } = await open(folder, "bots");
    expect(all("bots-environment-web-app", container)).toHaveLength(1);
    await press(one("areas-bot-Steve Jobs", container));
    await press(one("bot-chat-header"));
    await settle();
    await press(one("bot-tab-settings"));
    await press(one("bot-run-row-environment"));
    expect(all("bot-run-environment-web-app")).toHaveLength(1);
  });

  // Environments are the whole workspace's (workspace-environments.md), so the row offers other people's beside one's own.
  test("its Environment row offers the ones other people here keep, and saves one with whose it is", async () => {
    if (folder !== "bots/nora/steve-jobs") return;
    const { container, saved } = await open(folder, "bots", undefined, LINS);
    await press(one("areas-bot-Steve Jobs", container));
    await press(one("bot-chat-header"));
    await settle();
    await press(one("bot-tab-settings"));
    await press(one("bot-run-row-environment"));
    await settle();
    expect(strip(one("bot-run-environment-lin/research").textContent)).toBe("@lin's ResearchAny host");
    await press(one("bot-run-environment-lin/research"));
    // Lin's to edit, not the reader's.
    expect(all("bot-run-environment-edit")).toHaveLength(0);
    await press(one("bot-run-environment-save"));
    await settle();
    expect(saved).toEqual([[`${folder}/about.md`, [["environment", "lin/research"]]]]);
  });

  test("a folder of environments that can't be read leaves only those out", async () => {
    const { source, notes } = workspace("bots/nora/steve-jobs", LINS);
    const names = async (from: FolderListSource) => (await othersEnvironments(from, "bots/nora/steve-jobs/about.md", notes)).map((each) => each.name);
    expect(await names(source)).toEqual(["lin/research"]);
    expect(await names({ ...source, load: async (at, ...rest) => (at.startsWith("bots/lin") ? null : source.load(at, ...rest)) })).toEqual([]);
    // Lin left the workspace: the notes are still there, and lend nothing.
    const people = (...values: string[]) => ({ ...source, searchOwners: async () => ({ people: values.map((value) => ({ value, name: value, isMe: false })), agents: [], truncated: false }) }) as FolderListSource;
    expect(await names(people("@nora"))).toEqual([]);
    expect(await names(people("@nora", "@lin"))).toEqual(["lin/research"]);
    // A very large workspace names its people without handles, so nobody can be told apart; a run asks again.
    expect(await names(people("Nora"))).toEqual(["lin/research"]);
    expect(await othersEnvironments(source, "projects/steve-jobs/about.md", notes)).toEqual([]);
  });

  test("on its own page on a phone, a helper opens its thread as a page, and Back returns to the bot", async () => {
    await open(folder, folder);
    await press(one(row));
    await settle();
    expect(all("bots-phone-page")).toHaveLength(1);
    expect(strip(one("bot-chat-header").textContent)).toContain("Draft pricing notes");
    await press(one("bot-chat-back"));
    await settle();
    expect(all("bot-chat")).toHaveLength(0);
    // The panel is where the reader left it.
    expect(all(row)).toHaveLength(1);
  });

  test("on its own page on a desktop, the thread opens in the side panel beside it, and Back closes it", async () => {
    let side: ((width: number) => ReactNode) | null = null;
    await open(folder, folder, (next) => {
      side = next;
    });
    expect(side).toBeNull();
    await press(one(row));
    await settle();
    expect(side).not.toBeNull();
    const beside = document.createElement("div");
    document.body.appendChild(beside);
    const root = createRoot(beside);
    unmounts.push(() => {
      act(() => root.unmount());
      beside.remove();
    });
    await act(async () => root.render(side!(360)));
    await settle();
    expect(strip(one("bot-chat-header", beside).textContent)).toContain("Draft pricing notes");
    // The bot's page is still drawn under it.
    expect(all(row)).toHaveLength(1);
    await press(one("bot-chat-back", beside));
    await settle();
    expect(side).toBeNull();
  });

  test("in the side panel of the Bots page, a row opens the bot's panel, and a helper's thread goes back to it", async () => {
    let side: ((width: number) => ReactNode) | null = null;
    const { container } = await open(folder, "bots", (next) => {
      side = next;
    });
    await press(one("areas-bot-Steve Jobs", container));
    const beside = document.createElement("div");
    document.body.appendChild(beside);
    const root = createRoot(beside);
    unmounts.push(() => {
      act(() => root.unmount());
      beside.remove();
    });
    await act(async () => root.render(side!(360)));
    expect(all("bot-chat", beside)).toHaveLength(0);
    await press(one(row, beside));
    await settle();
    await press(one("bot-chat-back", beside));
    await settle();
    expect(all("bot-chat", beside)).toHaveLength(0);
    expect(all(row, beside)).toHaveLength(1);
  });
});
