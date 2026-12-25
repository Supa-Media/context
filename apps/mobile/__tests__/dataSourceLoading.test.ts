/**
 * @jest-environment jsdom
 */

/**
 * A source's page before it knows (SB-118, SUPA-371): `data/usage` said "Not synced yet", with a Settings section and
 * no Sync now, while its notes were on their way, and went on saying it when they never came.
 *
 * The properties with teeth: the page says nothing of the source until its about.md is read, and "Couldn't load" when
 * it can't be; "Not synced yet" is drawn only once the sync has said so; a page with nobody to ask never sits on
 * "Checking"; and a refresh that fails takes nothing off the page.
 *
 * SABOTAGE (each confirmed, reverted): drop the `tried === undefined` line in `sourceNotes.ts` → "the page is loading"
 * fails; make `holdNotes` return `next` → the refresh tests fail; make "Not synced yet" the default in `words.ts` → five
 * tests under "the last sync" and the cards fail; drop the `url === null` check in `useSourceSync.ts` → "said at once"
 * fails; drop `CHECK_WAIT_MS`'s timer → "when no answer ever comes back" fails.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement as h, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
}));

const mockConsole = { demo: false, slug: "acme" as string | null };
const mockMint = async () => ({ accessToken: "t" });
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockMint }));
jest.mock("../features/console/ConsoleDataContext", () => ({
  ...(jest.requireActual("../features/console/ConsoleDataContext") as object),
  useOptionalConsoleData: () => ({ demo: mockConsole.demo }),
}));
jest.mock("../features/console/types", () => ({
  ...(jest.requireActual("../features/console/types") as object),
  selectedContext: () => ({ id: "w1", role: "owner", kind: "shared", slug: mockConsole.slug }),
}));

import { ThemeProvider } from "../features/design/theme";
import { DataFolderPage } from "../features/console/files/data/DataFolderPage";
import { holdNotes, sourceNotes } from "../features/console/files/data/sourceNotes";
import { CHECK_WAIT_MS } from "../features/console/files/data/useSourceSync";
import { setJobFoldersNow } from "../features/console/files/jobIcons/jobFoldersNow";
import type { FolderListSource, ListNote, ListSource } from "../features/console/files/listBlock/model";
import type { FileEntry, FolderListing } from "../features/console/files/types";
import type { FolderPageHost } from "../features/console/files/folderPage/useFolderPage";
import type { RowNesting } from "../features/console/files/NestedRows";

const USAGE = "data/usage";
const ABOUT = `${USAGE}/about.md`;
const NOTE: ListNote = { path: ABOUT, properties: { source: "usage" } };

function entry(path: string, kind: "file" | "folder" = "file"): FileEntry {
  return { kind, path, name: path.slice(path.lastIndexOf("/") + 1), visibility: "team", inherited: "team", exception: false, readOnly: false } as FileEntry;
}
function listing(path: string, entries: FileEntry[]): FolderListing {
  return { path, folderDefault: "team", truncated: false, manifestUsable: true, entries } as unknown as FolderListing;
}
const LISTINGS: Record<string, FolderListing> = {
  data: listing("data", [entry(USAGE, "folder")]),
  [USAGE]: listing(USAGE, [entry(ABOUT), entry(`${USAGE}/daily.csv`)]),
};

/** The answer to each read of the data folder in turn, the last one repeated. */
type Answer = ListSource | Error | "never";
const whole = (notes: ListNote[]): ListSource => ({ notes, complete: true });
const NO_ANSWER: ListSource = { notes: [], complete: false };

function world(answers: Answer[], { entries = LISTINGS[USAGE]!.entries, csv = null as string | null } = {}) {
  let changed: () => void = () => {};
  let reads = 0;
  const source = {
    load: async (folder: string) => {
      if (folder !== "data") return whole([]);
      const answer = answers[Math.min(reads, answers.length - 1)]!;
      reads += 1;
      if (answer === "never") return new Promise<never>(() => {});
      if (answer instanceof Error) throw answer;
      return answer;
    },
    loadFront: async () => [],
    readBody: async () => (csv === null ? null : { text: csv, encrypted: false }),
    subscribe: (listener: () => void) => {
      changed = listener;
      return () => {};
    },
  } as unknown as FolderListSource;
  return { source, listings: { ...LISTINGS, [USAGE]: listing(USAGE, entries) } as Record<string, FolderListing>, change: () => changed(), reads: () => reads };
}

const json = (body: unknown, status = 200) => ({ status, json: async () => body }) as unknown as Response;
const synced = { about: ABOUT, armed: true, last: { at: Date.now(), outcome: "ok", rows: 12 } };
const neverRun = { about: ABOUT, armed: true, last: null };
const fetchMock = jest.fn<() => Promise<Response>>();
const realFetch = globalThis.fetch;

let roots: { root: Root; node: HTMLElement }[] = [];
const envOn = (on: boolean) => ((globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = on);
const { setImmediate: realSetImmediate } = require("node:timers") as typeof import("node:timers");

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ["setImmediate", "nextTick", "queueMicrotask", "requestAnimationFrame", "Date"] });
  mockConsole.demo = false;
  mockConsole.slug = "acme";
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => json({ sources: [synced] }));
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  setJobFoldersNow({ inbox: "inbox", archive: "archive", areas: "areas", data: "data" });
  envOn(false);
});
afterEach(() => {
  for (const { root, node } of roots) {
    root.unmount();
    node.remove();
  }
  roots = [];
  globalThis.fetch = realFetch;
  jest.useRealTimers();
  envOn(true);
});

/** Lets `ms` of the page's own timers pass, and everything they started land. */
async function pass(ms = 0) {
  for (let i = 0; i < 8; i += 1) {
    await jest.advanceTimersByTimeAsync(i === 0 ? ms : 0);
    await new Promise<void>((done) => realSetImmediate(done));
  }
}

const opened: string[] = [];
async function open(w: ReturnType<typeof world>, folder = USAGE): Promise<void> {
  opened.length = 0;
  const nesting = { listingOf: (path: string) => w.listings[path], loadListing: () => {} } as unknown as RowNesting;
  const host = { source: w.source, workspaceId: "w1", people: [] } as unknown as FolderPageHost;
  const page: ReactElement = h(DataFolderPage, { folder, host, nesting, compact: false, pageWidth: 1000, onSelect: (path: string) => (opened.push(path), true) });
  const node = document.createElement("div");
  document.body.appendChild(node);
  const root = createRoot(node);
  roots.push({ root, node });
  root.render(h(ThemeProvider, { scheme: "light", children: page }));
  await pass();
}
const find = (id: string) => document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const text = () => document.body.textContent ?? "";
const press = (id: string) => find(id)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));

/** What the page said before it knew, on main. */
function claimsNothing() {
  neverSaysNotSynced();
  expect(text()).not.toContain("Settings");
}
function neverSaysNotSynced() {
  expect(text()).not.toContain("Not synced yet");
}

describe("before the notes arrive", () => {
  test("the page is loading, and claims nothing of the source", async () => {
    const w = world(["never"]);
    await open(w);
    // However long it takes: a slow read is not a failed one, and is not asked again.
    await pass(10_000);
    expect(w.reads()).toBe(1);
    expect(find("data-source-loading")).not.toBeNull();
    expect(find("data-source-page")).toBeNull();
    claimsNothing();
  });

  test("a read that fails says so, and Try again loads the page", async () => {
    await open(world([new Error("offline"), whole([NOTE])]));
    expect(find("data-source-failed")).not.toBeNull();
    expect(text()).toContain("Couldn't load usage");
    claimsNothing();
    press("data-source-retry");
    await pass();
    expect(find("data-source-page")).not.toBeNull();
    expect(text()).toContain("Synced just now");
  });

  test("Try again that fails too comes back to Couldn't load", async () => {
    const w = world([new Error("offline")]);
    await open(w);
    press("data-source-retry");
    await pass();
    expect(w.reads()).toBe(2);
    expect(text()).toContain("Couldn't load usage");
  });
});

describe("notes that arrive without this source's about.md", () => {
  test.each([
    ["an answer the server could not give yet", NO_ANSWER],
    ["an about.md named as missing", { notes: [], complete: false, missing: [ABOUT] } as ListSource],
  ])("%s is loading, asked twice more, then Couldn't load with Try again", async (_name, answer) => {
    const w = world([answer, answer, answer, whole([NOTE])]);
    await open(w);
    expect(find("data-source-loading")).not.toBeNull();
    claimsNothing();
    await pass(1_000);
    expect(find("data-source-loading")).not.toBeNull();
    await pass(3_000);
    expect(w.reads()).toBe(3);
    expect(text()).toContain("Couldn't load usage");
    claimsNothing();
    // It stops asking by itself.
    await pass(60_000);
    expect(w.reads()).toBe(3);
    press("data-source-retry");
    await pass();
    expect(find("data-source-page")).not.toBeNull();
  });

  test("one that is listed but can't be read says so, claims no sync, and its row opens the note", async () => {
    await open(world([whole([])]));
    expect(find("data-source-page")).not.toBeNull();
    expect(text()).toContain("Its settings can't be read");
    expect(text()).not.toContain("the last sync");
    claimsNothing();
    expect(fetchMock).not.toHaveBeenCalled();
    const row = [...document.querySelectorAll('[data-testid="data-file-row"]')].find((each) => each.textContent!.includes("about.md"))!;
    row.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(opened).toEqual([ABOUT]);
  });

  test("a source made since the last read is loading, not unreadable, until the read after it", async () => {
    await open(world([whole([]), "never"]));
    expect(find("data-source-loading")).not.toBeNull();
  });
});

// A folder of sheets with no about.md, and one whose about.md is hidden from this reader, are listed the same.
describe("a source whose folder lists no about.md", () => {
  const entries = [entry(`${USAGE}/daily.csv`)];
  const dated = `date:date,calls:number\n${new Date(Date.now() - 26 * 3_600_000).toISOString()},4\n`;
  const undated = "name,calls:number\nsearch,4\n";

  test.each([
    ["dated rows says when the last one is", dated, "Last row 1d ago"],
    ["no dated rows says there are no settings to show", undated, "No settings to show"],
  ])("with %s, on its page and its card", async (_name, csv, words) => {
    await open(world([whole([])], { entries, csv }));
    expect(find("data-source-page")!.textContent).toContain(words);
    expect(text()).not.toContain("can't be read");
    expect(text()).not.toContain("the last sync");
    expect(text()).not.toContain("Not synced yet");
    // The file that isn't there is neither listed nor counted.
    expect(text()).not.toContain("about.md");
    expect(document.querySelectorAll('[data-testid="data-file-row"]')).toHaveLength(1);
    expect(text()).toContain("1 file ·");

    await open(world([whole([{ path: "data/metrics/a.md", properties: {} }])], { entries, csv }), "data");
    expect(find("source-card")!.textContent).toContain(words);
    expect(find("source-card")!.textContent).not.toContain("can't be read");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("an empty folder says it has no files, not zero of them", async () => {
    await open(world([whole([])], { entries: [] }));
    expect(text()).toContain("No files yet.");
    expect(text()).not.toContain("0 files");
  });
});

describe("a refresh after the page has loaded", () => {
  test.each([
    ["fails", new Error("offline")],
    ["gets no answer", NO_ANSWER],
    ["names the about.md as missing", { notes: [], complete: false, missing: [ABOUT] } as ListSource],
  ])("that %s keeps the page on screen", async (_name, answer) => {
    const w = world([whole([NOTE]), answer]);
    await open(w);
    expect(text()).toContain("Synced just now");
    w.change();
    await pass(10_000);
    expect(w.reads()).toBeGreaterThan(1);
    expect(find("data-source-page")).not.toBeNull();
    expect(text()).toContain("Synced just now");
    expect(text()).not.toContain("Couldn't load");
  });

  test("a whole read without the note does take it away: held, it would outlive losing access", () => {
    const held = whole([NOTE]);
    expect(holdNotes(held, whole([]))?.notes).toEqual([]);
    expect(holdNotes(held, { notes: [], complete: false, missing: ["data/other/about.md"] })?.notes).toEqual([]);
    expect(holdNotes(held, NO_ANSWER)?.notes).toEqual([NOTE]);
    expect(sourceNotes({ read: whole([]), tried: "answered" }, ABOUT)).toBe("unreadable");
  });
});

describe("the last sync", () => {
  test("is being checked until the sync answers, with Sync now already there", async () => {
    fetchMock.mockImplementation(() => new Promise<never>(() => {}));
    await open(world([whole([NOTE])]));
    expect(text()).toContain("Checking the last sync");
    expect(text()).toContain("Sync now");
    neverSaysNotSynced();
  });

  test("is Not synced yet only once the sync says it never ran", async () => {
    fetchMock.mockImplementation(async () => json({ sources: [neverRun] }));
    await open(world([whole([NOTE])]));
    expect(text()).toContain("Not synced yet");
  });

  test("couldn't be checked after the third failed try, and a later answer still lands", async () => {
    fetchMock.mockImplementation(async () => json({}, 500));
    await open(world([whole([NOTE])]));
    await pass(5_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(text()).toContain("Checking the last sync");
    await pass(15_000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(text()).toContain("Couldn't check the last sync");
    neverSaysNotSynced();
    fetchMock.mockImplementation(async () => json({ sources: [synced] }));
    await pass(30_000);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(text()).toContain("Synced just now");
  });

  test("couldn't be checked when no answer ever comes back", async () => {
    fetchMock.mockImplementation(() => new Promise<never>(() => {}));
    await open(world([whole([NOTE])]));
    await pass(CHECK_WAIT_MS);
    expect(text()).toContain("Couldn't check the last sync");
  });

  test.each([
    ["a demo", () => void (mockConsole.demo = true)],
    ["a workspace with no slug", () => void (mockConsole.slug = null)],
  ])("couldn't be checked, said at once, in %s: nothing is asked", async (_name, set) => {
    set();
    await open(world([whole([NOTE])]));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(text()).toContain("Couldn't check the last sync");
    expect(text()).not.toContain("Checking");
    neverSaysNotSynced();
  });
});

describe("the Data page's cards", () => {
  test("use the same words", async () => {
    fetchMock.mockImplementation(() => new Promise<never>(() => {}));
    await open(world([whole([NOTE])]), "data");
    expect(find("source-card")!.textContent).toContain("Checking the last sync");
  });

  test.each([
    ["no answer yet", NO_ANSWER, "Couldn't load"],
    ["no about.md", whole([{ path: "data/metrics/a.md", properties: {} }]), "Its settings can't be read"],
  ])("a source with %s claims no sync", async (_name, answer, words) => {
    await open(world([answer]), "data");
    expect(find("source-card")!.textContent).toContain(words);
    neverSaysNotSynced();
  });
});
