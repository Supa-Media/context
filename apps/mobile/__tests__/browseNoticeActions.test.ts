/**
 * @jest-environment jsdom
 */

/**
 * NOTHING ABOVE THE NOTE, AND NO STORAGE AS A PAGE OF ITS OWN (Dev2, 2026-12-30).
 *
 * A message about a file used to be a warning above the note until it was dismissed. It is a quiet line at the foot of the
 * page now (`unsavedWords.test.ts`, `contextMoveNotice.test.ts`), and a workspace with no storage says so in the empty page.
 *
 * The button is pressed, not only looked for: **Connect storage** was once wired `onPress={onOpenSettings}`, so the press
 * event arrived as the section, and the overlay opened on nothing.
 */

import { describe, expect, jest, test } from "@jest/globals";

jest.mock("convex/react", () => ({
  useQueries: () => ({}),
  // An owner picker searches through the client; nothing here opens one.
  useConvex: () => ({ query: async () => undefined }),
  useAction: () => async () => {
    throw new Error("not used in this test");
  },
}));

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

import { BrowsePane } from "../features/console/panes/BrowsePane";
import type { ConsoleData } from "../features/console/types";
import type { FileBrowser } from "../features/console/files/browser";
import { noticeLine } from "../features/console/files/quietLines";
import { emptyEditor } from "../features/console/files/editor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A console with no bucket and a refusal from the server on the notice line. */
function noBucketConsole(over: Partial<FileBrowser> = {}): ConsoleData {
  const files = {
    canEdit: true,
    loading: false,
    busy: false,
    listings: {},
    expanded: new Set<string>(),
    toggleFolder: () => {},
    collapseAll: () => {},
    selectedPath: null,
    opening: null,
    select: () => true,
    editor: emptyEditor,
    setDraft: () => {},
    save: () => {},
    useTheirs: () => {},
    keepMine: () => {},
    conflict: null,
    resolveWith: () => {},
    discard: () => {},
    notice: "This context has no bucket connected yet. Connect storage before browsing files.",
    clipboard: null,
    sync: undefined,
    // No move into another context, unless a test says otherwise.
    contextMoves: [],
    ...over,
  } as unknown as FileBrowser;

  return {
    demo: false,
    viewer: { name: "Nora", handle: "@nora" },
    contexts: [{ id: "w1", slug: "nora", name: "Nora", kind: "personal", role: "owner" }],
    selectedContextId: "w1",
    selectContext: () => {},
    graph: { nodes: [], edges: [] },
    stats: [],
    clients: [],
    storage: null,
    endpoint: "https://mcp.example",
    files,
    fastSearch: { status: null, loading: false },
    members: { rows: [] },
    loading: false,
    failure: null,
  } as unknown as ConsoleData;
}

function mount(
  data: ConsoleData,
  onOpenSettings: (section?: string) => void,
): { container: HTMLElement; unmount: () => void } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(createElement(BrowsePane, { data, onOpenSettings } as never)));
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function press(container: HTMLElement, testID: string): void {
  const button = container.querySelector(`[data-testid="${testID}"]`) as HTMLElement | null;
  expect(button).not.toBeNull();
  act(() => button!.click());
}

describe("Connect storage", () => {
  test("opens settings, at the section that connects one", () => {
    const opened: Array<string | undefined> = [];
    const { container, unmount } = mount(noBucketConsole(), (section) => opened.push(section));
    press(container, "browse-connect-storage");
    unmount();
    // Compared as strings: a press event here is circular, and asking jest to
    // diff one crashes the worker rather than failing the test.
    expect(opened.map((value) => (typeof value === "string" ? value : typeof value))).toEqual([
      "storage",
    ]);
  });

  /**
   * The defect itself, as its own assertion: the section handed over has to be
   * a section key. A press event arriving here is what made the button dead,
   * and it is invisible in a test that only checks the callback fired.
   */
  test("and never hands the press event over as the section", () => {
    const opened: unknown[] = [];
    const { container, unmount } = mount(noBucketConsole(), (section) => opened.push(section));
    press(container, "browse-connect-storage");
    unmount();
    for (const value of opened) {
      expect(typeof value === "string" || value === undefined).toBe(true);
    }
  });
});

describe("no storage", () => {
  const at = (container: HTMLElement, id: string) => container.querySelectorAll(`[data-testid="${id}"]`);

  test.each([
    ["the binding and the refusal", {}, {}],
    ["the refusal alone, before the binding answers", { storage: undefined }, {}],
    ["the binding alone, with no refusal yet", {}, { notice: null }],
  ])("is one page, said once, by %s", (_, data, files) => {
    const { container, unmount } = mount({ ...noBucketConsole(files), ...data } as ConsoleData, () => {});
    expect(at(container, "browse-no-storage")).toHaveLength(1);
    expect(container.textContent).toContain("Where should this workspace live?");
    expect(at(container, "browse-connect-storage")).toHaveLength(1);
    // The server's sentence says the same thing, so it is not said as well.
    expect(container.textContent).not.toContain("no bucket connected yet");
    unmount();
  });
});

test("connected since, the refusal it was opened with does not keep the page up", () => {
  const storage = { provider: "r2", bucket: "notes", status: "connected" } as unknown as ConsoleData["storage"];
  const { container, unmount } = mount({ ...noBucketConsole({}), storage } as ConsoleData, () => {});
  expect(container.querySelectorAll('[data-testid="browse-no-storage"]')).toHaveLength(0);
  unmount();
});

test("no storage is said over a folder's page too, not over a note's words", () => {
  const folder = { kind: "folder", path: "1-projects", name: "1-projects", visibility: "private", inherited: "private", exception: false, readOnly: false };
  const root = { path: "", folderDefault: "private", entries: [folder], truncated: false, manifestUsable: true };
  const { container, unmount } = mount(noBucketConsole({ selectedPath: "1-projects", listings: { "": root } } as never), () => {});
  expect(container.querySelectorAll('[data-testid="browse-connect-storage"]')).toHaveLength(1);
  unmount();
  const refused = { id: "n", kind: "problem", text: "This context has no bucket connected yet. Connect storage before browsing files." } as const;
  expect(noticeLine(refused)).toBeNull();
  expect(noticeLine(refused, true)).toMatchObject({ message: "Check workspace hosting" });
});

test("a message about a file is not drawn above the note", () => {
  const { container, unmount } = mount(noBucketConsole({ notice: "That note could not be saved." }), () => {});
  expect(container.textContent).not.toContain("That note could not be saved.");
  unmount();
});
