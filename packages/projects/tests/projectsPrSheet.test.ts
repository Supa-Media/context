/**
 * @jest-environment jsdom
 */

/**
 * A project with no `prs:` line lists the pull requests the GitHub sheet names for its id (SUPA-182 part 4, Dev
 * 2026-12-08: the SUPA-182 panel said "None linked" while `data/github/pull-requests.csv` named six).
 *
 * The sheet is kept per workspace's reader, and a read that found nothing is not kept: the panel asks again next
 * time rather than showing none for five minutes, and one workspace's empty read never answers another's.
 *
 * Sabotage, confirmed: key the kept sheet by path alone and "another workspace's sheet" fails; keep a null read
 * and "a failed read is asked again" fails; drop `useSheetIndex` from either version and the first case fails.
 */

import { afterEach, describe, expect, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { projectsRebuilt, projectsViews } from "../screens";
import { forgetPrStates } from "../screens/logic/prState";
import { forgetPrSheet } from "../screens/logic/sheetPrs";
import type { FolderItem, FolderListSource } from "@context/sdk/folder";

const SHEET = [
  "id,repo,number,title,author,opened,merged,deployed,project",
  "1,acme/context,458,Project ids,dev,2026-12-07T20:00:00Z,2026-12-07T22:26:54Z,2026-12-07T22:33:44Z,SUPA-182",
  "2,acme/context,474,Panel reads the sheet,dev,2026-12-08T05:00:00Z,2026-12-08T06:37:42Z,2026-12-08T06:44:32Z,SUPA-182",
  "3,acme/context,475,Something else,dev,2026-12-08T05:00:00Z,,,SUPA-9",
].join("\n");

// A project's about note with an id and no `prs:` line, as projects/stable-project-ids/about.md is.
const item = { path: "projects/stable-project-ids/about.md", status: "in progress", properties: { id: "SUPA-182" } } as unknown as FolderItem;

type Read = (path: string) => Promise<{ text: string; encrypted: boolean } | null>;

let roots: Root[] = [];
const realFetch = globalThis.fetch;
afterEach(() => {
  for (const root of roots) act(() => root.unmount());
  roots = [];
  document.body.innerHTML = "";
  globalThis.fetch = realFetch;
  forgetPrStates();
  forgetPrSheet();
});

describe.each([["old", projectsViews.panel.Links], ["rebuilt", projectsRebuilt.panel.Links]])("the %s page", (_version, Links) => {
  async function panel(readSheet: Read): Promise<string[]> {
    // GitHub answers nothing, so each line shows the sheet's own title and mark.
    globalThis.fetch = (async () => ({ ok: false, json: async () => ({}) })) as unknown as typeof fetch;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(createElement(Links, { dataFolder: "data", item, notes: [], onOpen: () => undefined, settings: undefined, source: { readBody: readSheet } as unknown as FolderListSource }));
    });
    await act(async () => {
      await new Promise((done) => setTimeout(done, 0));
    });
    const lines = [...container.querySelectorAll<HTMLElement>('[data-testid="task-panel-pr"]')].map((line) => line.textContent ?? "");
    act(() => root.unmount());
    roots = roots.filter((each) => each !== root);
    return lines;
  }

  const reading = (text: string | null, asked: string[] = []): Read => async (path) => {
    asked.push(path);
    return text === null ? null : { text, encrypted: false };
  };

  test("a project with no prs: line lists the pull requests the sheet names for its id, newest first", async () => {
    const asked: string[] = [];
    const lines = await panel(reading(SHEET, asked));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("#474");
    expect(lines[0]).toContain("Panel reads the sheet");
    expect(lines[1]).toContain("#458");
    expect(lines.join(" ")).not.toContain("#475");
    expect(asked).toEqual(["data/github/pull-requests.csv"]);
  });

  test("another workspace's sheet at the same path never answers this one's", async () => {
    // A personal workspace with its own GitHub sheet, naming no SUPA-182, read first.
    expect(await panel(reading("id,repo,number,title,project\n1,acme/home,3,Home,HOME-1"))).toEqual([]);
    expect(await panel(reading(SHEET))).toHaveLength(2);
  });

  test("a failed read is asked again next time; a good one is kept", async () => {
    let answer: string | null = null;
    const asked: string[] = [];
    const read: Read = async (path) => {
      asked.push(path);
      if (answer === null) throw new Error("control plane said no");
      return { text: answer, encrypted: false };
    };
    expect(await panel(read)).toEqual([]);
    answer = SHEET;
    expect(await panel(read)).toHaveLength(2);
    expect(await panel(read)).toHaveLength(2);
    expect(asked).toHaveLength(2);
  });
});
