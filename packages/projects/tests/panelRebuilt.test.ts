/**
 * @jest-environment jsdom
 */

/**
 * The panel's rebuilt parts draw what the old ones do, element for element. It goes when the old ones go (SUPA-542).
 *
 * Sabotage: change a word, a size, a role, a tone, the underline, what a press opens or the order in `PanelLinks.tsx` or `PanelHealth.tsx` and its case fails.
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import type { FolderItem, FolderListSource } from "@context/sdk/folder";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { projectsRebuilt, projectsViews } from "../screens";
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

/** What one version draws once its reads are in, what it asked to open when each link is pressed, and what it read. */
async function drawn(make: (source: FolderListSource, onOpen: (path: string) => void) => ReactNode, sheet: string | null) {
  forgetPrStates();
  forgetPrSheet();
  globalThis.fetch = (async () => ({ ok: false, json: async () => ({}) })) as unknown as typeof fetch;
  const opened: string[] = [];
  const read: string[] = [];
  const readBody = async (path: string) => {
    read.push(path);
    const text = path.endsWith(".csv") ? (path.startsWith("data/") ? sheet : LIFECYCLE) : null;
    return text === null ? null : { text, encrypted: false };
  };
  const source = { readBody, list: async () => ({ notes: [], complete: true }), get: async () => null } as unknown as FolderListSource;
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  await act(async () => root.render(make(source, (path) => opened.push(path))));
  await act(async () => void (await new Promise((done) => setTimeout(done, 0))));
  // One element a line, so a failure names the one that differs; the old sections set a gap of nothing.
  const html = box.innerHTML.replaceAll(" r-gap-1jnkns4", "").replaceAll("><", ">\n<");
  const pressed: string[] = [];
  for (const line of box.querySelectorAll<HTMLElement>('[role="link"]:not([data-testid="task-panel-pr"])')) {
    act(() => line.click());
    pressed.push(line.textContent ?? "");
  }
  const pulls = [...box.querySelectorAll<HTMLElement>('[data-testid="task-panel-pr"]')];
  const pointed = pulls.map((line) => {
    const plain = line.outerHTML;
    act(() => void line.dispatchEvent(new MouseEvent("mouseenter")));
    return line.outerHTML === plain ? "no change" : line.outerHTML;
  });
  const left: unknown[] = [];
  const open = jest.spyOn(window, "open").mockImplementation((url) => (left.push(String(url)), null));
  for (const line of pulls) act(() => line.click());
  open.mockRestore();
  act(() => root.unmount());
  return { html, opened, pressed, pointed, left, read };
}

describe("the links", () => {
  const FULL = {
    id: "SHOP-1",
    update: "Till screen is up.",
    next: "Order the bread",
    prs: ["acme/shop#7 (menu screens, staging)", "#8 (lab test chats)", "acme/shop#9"],
    threads: ["inbox/mail/direct/ada--bo.md t_ab12 (menu words)", "Chat with Lin"],
  };
  test.each<[string, FolderItem, readonly FolderItem[], string | null]>([
    ["everything", item(FULL), [note("Menu"), note("Bread")], SHEET],
    ["a next line and no update", item({ ...FULL, update: "", threads: undefined }), [], null],
    ["nothing at all", item({}), [], null],
  ])("with %s", async (_name, project, notes, sheet) => {
    const draw = (Links: typeof projectsViews.panel.Links) =>
      drawn((source, onOpen) => createElement(Links, { item: project, notes, onOpen, dataFolder: "data", settings: { repos: "acme/till" }, source }), sheet);
    const old = await draw(projectsViews.panel.Links);
    expect(old.html).toContain("Notes in this folder");
    expect(await draw(projectsRebuilt.panel.Links)).toEqual(old);
    if (sheet !== null) {
      expect(old.html).toContain("Till screen");
      expect(old.opened).toEqual(expect.arrayContaining(["projects/shop/Menu.md"]));
      // Three of the four have a repository, so a pointer changes them and a press opens them.
      expect(old.pointed.filter((line) => line !== "no change")).toHaveLength(3);
      expect(old.left).toHaveLength(3);
    }
  });
});

describe("the health line", () => {
  test.each<[string, FolderItem, boolean]>([
    ["a blocked lifecycle", item({ id: "SHOP-1" }), false],
    ["a done project", item({ id: "SHOP-1" }, { status: "done" }), true],
  ])("with %s", async (_name, project, done) => {
    const draw = (Health: typeof projectsViews.panel.Health) =>
      drawn((source) => createElement(Health, { item: project, now: NOW, done, source }), null);
    const old = await draw(projectsViews.panel.Health);
    expect(old.html).toContain(done ? "Done" : "Blocked: no crane quote");
    expect(await draw(projectsRebuilt.panel.Health)).toEqual(old);
  });
});
