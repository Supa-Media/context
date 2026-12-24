/**
 * @jest-environment jsdom
 */

/**
 * The console's search on a phone finds folders and tags, not only notes
 * (boards 03 and 04 of the phone Home artboards, approved 2026-09-30): the
 * wiring from `ConsoleFrame` through `usePaletteSearch` and `consolePalette`
 * to `SearchLookIn`, on the real console.
 *
 * SABOTAGE (each run once, each failed the test named):
 *  - `ConsoleFrame` passing no `places` to `consolePalette`: "Look in is there on a phone's search".
 *  - the folder row opening nothing: "a folder found by search opens its page".
 *  - a tag row not going Home: "a tag found by search goes Home, filtered to it".
 */

import { describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { mockConsoleState, mountConsole, navigated } from "./fixtures";
import { placeOpeners } from "../../features/console/layout/palette";
import { useHomeTag } from "../../features/console/home/homeTag";

function openSearch(app: ReturnType<typeof mountConsole>) {
  app.press(app.find("notes-bar-search"));
  expect(app.find("palette-input")).not.toBeNull();
}

/** Two workspaces to search, and an answer with nothing in it. */
function answerEverywhere() {
  const context = { search: "fast", fastSearch: "on", owner: true };
  mockConsoleState.everywhere = {
    contexts: {
      contexts: [
        { ...context, workspaceId: "w1", slug: "nora", displayName: "Nora" },
        { ...context, workspaceId: "w2", slug: "harbor-choir", displayName: "Harbor Choir" },
      ],
    },
    answer: { results: [], matchCount: 0, matchCountIsFloor: false, cursor: null, sources: [], searchableCount: 2 },
  };
}

/** Types, and waits past the search's debounce. */
async function type(app: ReturnType<typeof mountConsole>, query: string) {
  const input = app.find("palette-input") as HTMLInputElement;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, query);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => void (await new Promise((done) => setTimeout(done, 400))));
}

describe("a phone's search on the console", () => {
  test("Look in is there on a phone's search", () => {
    const phone = mountConsole(390);
    openSearch(phone);
    expect(phone.find("search-look-in")).not.toBeNull();
    phone.unmount();
  });

  /*
    SUPA-343, fix 4. SABOTAGE: passing `fieldAccessory` to a phone's Palette
    puts the time back; `scopes` left out of `lookInFor` loses the workspaces.
  */
  test.each([
    ["Home", null, ["palette-scope-all", "palette-scope-nora", "palette-scope-harbor-choir"]],
    ["a folder", "1-projects", ["search-scope-folder", "search-scope-everywhere"]],
  ])("every filter is in one row, with no time over the results, from %s", async (_from, path, scopes) => {
    answerEverywhere();
    mockConsoleState.selectedPath = path;
    const app = mountConsole(390);
    openSearch(app);
    await type(app, "roadmap");
    const row = app.find("search-filters")!;
    for (const id of ["look-in-notes", ...scopes]) expect(row.querySelector(`[data-testid="${id}"]`)).not.toBeNull();
    expect(document.querySelectorAll('[data-testid^="palette-scope-"], [data-testid^="search-scope-"]')).toHaveLength(scopes.length);
    expect(app.find("palette-timing")).toBeNull();
    app.unmount();
  });

  // SABOTAGE: `tagsLast` always false puts every workspace after Tags, past the edge of a phone.
  test("the workspaces come before Tags, before and after typing", async () => {
    answerEverywhere();
    const app = mountConsole(390);
    openSearch(app);
    const order = () => [...app.find("search-filters")!.querySelectorAll('[data-testid^="look-in-"], [data-testid^="palette-scope-"]')].map((each) => each.getAttribute("data-testid"));
    const workspaces = ["palette-scope-all", "palette-scope-nora", "palette-scope-harbor-choir"];
    expect(order()).toEqual(["look-in-notes", "look-in-folders", ...workspaces, "look-in-tags"]);
    await type(app, "roadmap");
    expect(order()).toEqual(["look-in-all", "look-in-notes", "look-in-folders", ...workspaces, "look-in-tags"]);
    app.unmount();
  });

  test("a computer's search still says how long it took", async () => {
    answerEverywhere();
    const app = mountConsole(1440);
    act(() => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true })));
    await type(app, "roadmap");
    expect(app.find("palette-timing")).not.toBeNull();
    app.unmount();
  });

  test("a folder found by search opens its page", () => {
    const app = mountConsole(390);
    openSearch(app);
    app.press(app.find("look-in-folders"));
    const row = app.find("search-folder");
    expect(row?.getAttribute("aria-label")).toMatch(/^projects, folder in /);
    app.press(row);
    expect(navigated).toEqual(["select:1-projects"]);
    expect(app.find("palette-input")).toBeNull();
    app.unmount();
  });

  test("with no tagged notes, Tags says so rather than drawing an empty card", () => {
    const app = mountConsole(390);
    openSearch(app);
    app.press(app.find("look-in-tags"));
    expect(app.find("search-places-none")!.textContent).toContain("No notes are tagged yet");
    app.unmount();
  });

  test("a tag found by search goes Home, filtered to it", () => {
    const closed: string[] = [];
    const data = { files: { select: (path: string) => navigated.push(`select:${path}`), deselect: () => navigated.push("home") } };
    placeOpeners(data as never, () => closed.push("closed")).onOpenTag("launch");
    expect(closed).toEqual(["closed"]);
    expect(navigated).toEqual(["home"]);
    let taken: string | null = null;
    function Home() {
      taken = useHomeTag()[0];
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Home)));
    expect(taken).toBe("launch");
    act(() => root.unmount());
  });
});
