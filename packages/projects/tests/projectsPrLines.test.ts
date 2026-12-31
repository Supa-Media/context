/**
 * @jest-environment jsdom
 */

/**
 * The panel's "Pull requests · live state" for everyone (Steve Jobs, 2026-12-07):
 * the note's mark where GitHub will not answer, and no state at all where
 * neither knows, never "unknown" or a guess.
 *
 * Sabotage: draw the pill for an unknown state and "no state, never a guess" fails.
 */

import { afterEach, expect, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { projectsRebuilt, projectsViews } from "../screens";
import { forgetPrStates } from "../screens/logic/prState";
import type { FolderItem } from "@context/sdk/folder";

let roots: Root[] = [];
const realFetch = globalThis.fetch;
afterEach(() => {
  for (const root of roots) act(() => root.unmount());
  roots = [];
  document.body.innerHTML = "";
  globalThis.fetch = realFetch;
  forgetPrStates();
});

test.each([["old", projectsViews.panel.Links], ["rebuilt", projectsRebuilt.panel.Links]])("%s page: a private repository's PR shows the note's mark; one with no mark shows no state, never a guess", async (_version, Links) => {
  // GitHub refuses every read, as it does a private repository without a key.
  globalThis.fetch = (async () => ({ ok: false, json: async () => ({}) })) as unknown as typeof fetch;
  const item = { path: "projects/shop/about.md", status: "in progress", properties: { prs: "acme/shop#7 (menu screens, staging); acme/shop#8 (lab test chats)" } } as unknown as FolderItem;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () => {
    root.render(createElement(Links, { dataFolder: "data", item, notes: [], onOpen: () => undefined, settings: undefined, source: undefined }));
  });
  await act(async () => {
    await new Promise((done) => setTimeout(done, 0));
  });
  const lines = [...container.querySelectorAll<HTMLElement>('[data-testid="task-panel-pr"]')];
  expect(lines.map((line) => line.textContent)).toEqual(["#7Menu screensStaging", "#8Lab test chats"]);
  expect(container.textContent).not.toContain("unknown");
  expect(container.textContent).not.toContain("no repo:");
  expect(container.textContent).toContain("Pull requests · live state");
});
