/**
 * @jest-environment jsdom
 */

/**
 * A note that gets a new name while somebody is typing in it keeps its page,
 * so the cursor stays and no letter is lost (SUPA-439).
 *
 * The address follows the name. It did so with `router.replace`, which puts a
 * new screen in place of the one it was on: the editor was thrown away with
 * the cursor in it, and what was typed next went nowhere.
 *
 * This mounts the real route on the real file browser and tabs. The router is
 * a stack of screens here, as the app's is: a push or a replace makes a new
 * screen, and writing the parameters of the one on show keeps it.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Params = Record<string, string | string[] | undefined>;
type Screen = { key: number; params: Params };

const mockActions: Record<string, (args: never) => Promise<unknown>> = {};
const mockBound: Record<string, (args: never) => Promise<unknown>> = {};
let mockScreens: Screen[] = [];
let mockMoved: () => void = () => {};
let made = 0;

const screenAt = (href: string): Screen => {
  const url = new URL(href, "https://context.test");
  const [slug, ...note] = url.pathname.split("/").slice(2).map(decodeURIComponent);
  return { key: (made += 1), params: { ...Object.fromEntries(url.searchParams), slug, ...(note.length > 0 ? { note } : {}) } };
};
const mockHere = () => mockScreens[mockScreens.length - 1]!;
const addressOf = ({ params: { slug, note, ...rest } }: Screen) => {
  const query = new URLSearchParams(rest as Record<string, string>).toString();
  return `/console/${[slug, ...(Array.isArray(note) ? note : [])].join("/")}${query === "" ? "" : `?${query}`}`;
};
const mockPath = () => addressOf(mockHere()).split("?")[0];
const show = (screens: Screen[]) => { mockScreens = screens; mockMoved(); };
const mockRouter = {
  push: (href: string) => show([...mockScreens, screenAt(href)]),
  replace: (href: string) => show([...mockScreens.slice(0, -1), screenAt(href)]),
  setParams: () => {},
};
const mockNavigation = {
  isFocused: () => true,
  setParams: (params: Params) => show([...mockScreens.slice(0, -1), { ...mockHere(), params: { ...mockHere().params, ...params } }]),
  replaceParams: (params: Params) => show([...mockScreens.slice(0, -1), { ...mockHere(), params }]),
};

jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    mockBound[name] ??= (args: never) => mockActions[name]!(args);
    return mockBound[name];
  };
  return { useAction: record, useMutation: record, useQuery: () => undefined, useQueries: () => ({}), useConvex: () => ({ query: async () => null }) };
});
jest.mock("expo-router", () => ({
  useLocalSearchParams: () => mockHere().params,
  usePathname: () => mockPath(),
  useRouter: () => mockRouter,
  useNavigation: () => mockNavigation,
}));
jest.mock("../features/flags/useFlag", () => ({
  ...(jest.requireActual("../features/flags/useFlag") as object),
  useFlagOrDefaultWhereConnected: () => true,
}));
jest.mock("../features/console/BrowseScreen", () => ({ BrowseScreen: () => mockPage() }));

import "./gatewayActions";
import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { useTabs } from "../features/console/files/useTabs";
import { untitledStem } from "../features/console/files/untitled";

const { ConsoleDataProvider } =
  require("../features/console/ConsoleDataContext") as typeof import("../features/console/ConsoleDataContext");
const { ContextBrowseScreen } =
  require("../app/(app)/(workspace)/console/[slug]/index") as { ContextBrowseScreen: (props: { fromPath: boolean }) => ReactNode };

const FOLDER = "projects";
const FIRST = `${FOLDER}/First name.md`;
const CONTEXTS = [{ id: "w1", slug: "nora", displayName: "Nora", role: "owner", kind: "personal", status: "ok" }];
const access = { visibility: "private", inherited: "private", exception: false, readOnly: false } as const;

let files: Map<string, string>;
let browser: FileBrowser;
let releaseMove: () => void;
/** How many times the page has been built. */
let pages: number;
let unmount: () => void;

/** The page's editor, as far as this needs one: a box that holds a cursor and what is typed. */
function mockPage(): ReactNode {
  return createElement(Page);
}
function Page(): ReactNode {
  useEffect(() => { pages += 1; }, []);
  return createElement("textarea", {
    value: browser.editor.draft,
    onChange: (event: { target: { value: string } }) => browser.setDraft(event.target.value),
  });
}

function Console(): ReactNode {
  const [, moved] = useState(0);
  mockMoved = () => moved((n) => n + 1);
  browser = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true });
  useTabs(browser, "w1");
  const data = { contexts: CONTEXTS, selectedContextId: "w1", files: browser } as never;
  return createElement(ConsoleDataProvider, {
    value: data,
    children: createElement(ContextBrowseScreen, { key: mockHere().key, fromPath: Array.isArray(mockHere().params.note) }),
  } as never);
}

const settle = () => act(async () => { for (let n = 0; n < 20; n += 1) await Promise.resolve(); });

beforeEach(async () => {
  pages = 0;
  files = new Map([[FIRST, "words"], [`${FOLDER}/Other.md`, "other"]]);
  mockScreens = [screenAt("/console/nora/projects")];
  mockActions["functions/files:listFiles"] = async (args: never) => {
    const { path } = args as { path: string };
    const entries = path === ""
      ? [{ kind: "folder", path: FOLDER, name: FOLDER, ...access }]
      : [...files.keys()].map((key) => ({ kind: "file", path: key, name: key.slice(FOLDER.length + 1), ...access }));
    return { path, folderDefault: "private", truncated: false, manifestUsable: true, entries };
  };
  const listed = [...files.keys()];
  mockActions["functions/files:notePaths"] = async () => ({ paths: listed });
  mockActions["functions/files:readNote"] = async (args: never) => {
    const { path } = args as { path: string };
    const text = files.get(path);
    if (text === undefined) throw new Error("That file does not exist.");
    return { path, text, etag: `etag:${path}`, ...access };
  };
  mockActions["functions/files:writeNote"] = async (args: never) => {
    const { path, text, expectedEtag } = args as { path: string; text: string; expectedEtag?: string };
    if (expectedEtag === undefined && files.has(path)) {
      const { ConvexError } = require("convex/values") as typeof import("convex/values");
      throw new ConvexError({ code: "CONFLICT", message: "There is already something at that path." });
    }
    files.set(path, text);
    return { path, etag: `etag:${path}:${text.length}`, ...access };
  };
  mockActions["functions/files:moveEntry"] = (args: never) =>
    new Promise((resolve) => {
      const { from, to } = args as { from: string; to: string };
      releaseMove = () => {
        files.set(to, files.get(from)!);
        files.delete(from);
        resolve({ path: to });
      };
    });

  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(createElement(Console)));
  unmount = () => { act(() => root.unmount()); host.remove(); };
  await settle();
});
afterEach(() => unmount());

const editor = () => document.querySelector("textarea")!;
/** One key at a time to whatever has the cursor, as a keyboard does. */
async function type(words: string) {
  for (const letter of words) {
    const at = document.activeElement;
    if (!(at instanceof HTMLTextAreaElement)) continue;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(at, at.value + letter);
      at.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
}

test("an open note renamed while somebody types keeps its page, the cursor and every letter", async () => {
  await act(async () => void browser.select(FIRST));
  await settle();
  const page = editor();
  page.focus();
  const before = pages;
  const steps = mockScreens.length;

  await type(" one");
  await act(async () => browser.rename(FIRST, "Second name"));
  await type(" two");
  await act(async () => releaseMove());
  await type(" three");
  await settle();
  await type(" four");

  expect(addressOf(mockHere())).toBe("/console/nora/projects/second-name.md");
  expect(mockScreens).toHaveLength(steps);
  expect(pages).toBe(before);
  expect(document.activeElement).toBe(page);
  expect(browser.editor.draft).toBe("words one two three four");
});

test("a new note whose made-up name is taken moves to the next one under the cursor", async () => {
  const stem = untitledStem(new Date());
  await act(async () => browser.createUntitled(FOLDER, "note"));
  await settle();
  expect(addressOf(mockHere())).toBe(`/console/nora/projects/${stem}.md`);
  // Made on another device since this one listed the folder.
  files.set(`${FOLDER}/${stem}.md`, "somebody else's");
  const page = editor();
  page.focus();
  const before = pages;
  const seeded = browser.editor.draft;

  await type("one");
  await act(async () => browser.save());
  await type(" two");
  await settle();
  await type(" three");

  expect(addressOf(mockHere())).toBe(`/console/nora/projects/${stem}-2.md`);
  expect(pages).toBe(before);
  expect(document.activeElement).toBe(page);
  expect(browser.editor.draft).toBe(`${seeded}one two three`);
  expect(files.get(`${FOLDER}/${stem}.md`)).toBe("somebody else's");
});

test("what a link said about the old name goes, and an open panel stays", async () => {
  await act(async () => void browser.select(FIRST));
  await settle();
  await act(async () => mockNavigation.setParams({ t: "First name", k: "fake", settings: "groups" }));
  await settle();
  const before = pages;
  await act(async () => browser.rename(FIRST, "Second name"));
  await act(async () => releaseMove());
  await settle();
  expect(addressOf(mockHere())).toBe("/console/nora/projects/second-name.md?settings=groups");
  expect(pages).toBe(before);
});
