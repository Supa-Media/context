/**
 * @jest-environment jsdom
 */

/**
 * A project panel's links and health line: what they say, in which order, and what a press opens.
 *
 * Sabotage: change a line's words, the order or what a press opens in `PanelLinks.tsx` or `PanelHealth.tsx` and its case fails.
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import type { FolderItem, FolderListSource } from "@context/sdk/folder";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { projectsViews } from "../screens";
import { forgetPrStates } from "../screens/logic/prState";
import { forgetPrSheet } from "../screens/logic/sheetPrs";

const NOW = Date.parse("2026-12-30T17:00:00Z");
const realFetch = globalThis.fetch;
afterEach(() => {
  document.body.innerHTML = "";
  globalThis.fetch = realFetch;
});

const item = (properties: Record<string, unknown>, more: object = {}) =>
  ({ path: "projects/shop", kind: "folder", label: "Shop", title: "Shop", status: "in progress", updatedAt: NOW, properties, ...more }) as unknown as FolderItem;
const note = (label: string) => item({}, { path: `projects/shop/${label}.md`, kind: "note", label });

const SHEET = ["id,repo,number,title,merged,deployed,project", "1,acme/shop,21,Till screen,2026-12-08T06:00:00Z,,SHOP-1"].join("\n");
const LIFECYCLE = "id,step,type,owner,state,link\nbrief,Write the brief,blocking,Ada,done,\nbuild,Build,blocking,Ada,blocked,no crane quote\n";

/** What is said once its reads are in, and what each link opens when it is pressed: here, or on GitHub. */
async function drawn(make: (source: FolderListSource, onOpen: (path: string) => void) => ReactNode, sheet: string | null) {
  forgetPrStates();
  forgetPrSheet();
  globalThis.fetch = (async () => ({ ok: false, json: async () => ({}) })) as unknown as typeof fetch;
  const opened: string[] = [];
  const readBody = async (path: string) => {
    const text = path.endsWith(".csv") ? (path.startsWith("data/") ? sheet : LIFECYCLE) : null;
    return text === null ? null : { text, encrypted: false };
  };
  const source = { readBody, list: async () => ({ notes: [], complete: true }), get: async () => null } as unknown as FolderListSource;
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  await act(async () => root.render(make(source, (path) => opened.push(path))));
  await act(async () => void (await new Promise((done) => setTimeout(done, 0))));
  const said = box.textContent ?? "";
  const links = [...box.querySelectorAll<HTMLElement>('[role="link"]:not([data-testid="task-panel-pr"])')];
  for (const line of links) act(() => line.click());
  const pulls = [...box.querySelectorAll<HTMLElement>('[data-testid="task-panel-pr"]')];
  // One with no repository known goes nowhere, and a pointer over it changes nothing.
  const marked = pulls.filter((line) => {
    const plain = line.outerHTML;
    act(() => void line.dispatchEvent(new MouseEvent("mouseenter")));
    return line.outerHTML !== plain;
  }).length;
  const left: string[] = [];
  const open = jest.spyOn(window, "open").mockImplementation((url) => (left.push(String(url)), null));
  for (const line of pulls) act(() => line.click());
  open.mockRestore();
  act(() => root.unmount());
  return { said, pulls: pulls.map((line) => line.textContent), opened, left, marked };
}

const EVERYTHING = {
  said: "Latest update: Till screen is up.Pull requests · live state#21Till screenMerged#7Menu screensStaging#8Lab test chats#9acme/shopMail and chatinbox/mail/direct/ada--bo.md t_ab12 (menu words)t_ab12Chat with LinNotes in this folderMenuBread",
  pulls: ["#21Till screenMerged", "#7Menu screensStaging", "#8Lab test chats", "#9acme/shop"],
  opened: ["inbox/mail/direct/ada--bo.md", "projects/shop/Menu.md", "projects/shop/Bread.md"],
  left: ["https://github.com/acme/shop/pull/21", "https://github.com/acme/shop/pull/7", "https://github.com/acme/shop/pull/9"],
  marked: 3,
};
const NO_UPDATE = "Next: Order the breadPull requests · live state#7Menu screensStaging#8Lab test chats#9acme/shopMail and chatNone linkedNotes in this folderNone linked";
const NOTHING = {
  said: "Pull requests · live stateNone linkedMail and chatNone linkedNotes in this folderNone linked",
  pulls: [],
  opened: [],
  left: [],
  marked: 0,
};

describe("the links", () => {
  const FULL = {
    id: "SHOP-1",
    update: "Till screen is up.",
    next: "Order the bread",
    prs: ["acme/shop#7 (menu screens, staging)", "#8 (lab test chats)", "acme/shop#9"],
    threads: ["inbox/mail/direct/ada--bo.md t_ab12 (menu words)", "Chat with Lin"],
  };
  const links = (project: FolderItem, notes: readonly FolderItem[], sheet: string | null) =>
    drawn((source, onOpen) => createElement(projectsViews.panel.Links, { item: project, notes, onOpen, dataFolder: "data", settings: { repos: "acme/till" }, source }), sheet);
  test("with everything", async () => {
    expect(await links(item(FULL), [note("Menu"), note("Bread")], SHEET)).toEqual(EVERYTHING);
  });
  test("with a next line and no update", async () => {
    expect((await links(item({ ...FULL, update: "", threads: undefined }), [], null)).said).toBe(NO_UPDATE);
  });
  test("with nothing at all", async () => {
    expect(await links(item({}), [], null)).toEqual(NOTHING);
  });
});

describe("the health line", () => {
  test.each<[string, FolderItem, boolean]>([
    ["a blocked lifecycle", item({ id: "SHOP-1" }), false],
    ["a done project", item({ id: "SHOP-1" }, { status: "done" }), true],
  ])("with %s", async (_name, project, done) => {
    const { said } = await drawn((source) => createElement(projectsViews.panel.Health, { item: project, now: NOW, done, source }), null);
    expect(said).toBe(done ? "Done" : "Blocked: no crane quote");
  });
});
