/**
 * @jest-environment jsdom
 */

/**
 * A folder page that is taller than the window can be scrolled.
 *
 * ## The bug
 *
 * `BrowsePane` has two layouts. On a phone the whole document region is one
 * scroller (`browse-scroll`) and everything drawn into it — a folder listing,
 * a contact page — scrolls as a page. On a pointer layout
 * that branch is not taken, and the region was a plain `View`:
 *
 *     {notices}
 *     <View style={styles.body}>{openDocument}</View>
 *
 * A note was fine, because `NoteEditor` owns a scroller; so were the conflict
 * resolver and a channel day. **Everything else had none at all.** A `View` on
 * react-native-web clips its overflow, so `4-archive` — fifty-odd rows — drew
 * as many rows as the window was tall and silently cut the rest off. No
 * scrollbar, no keyboard scroll, no way to reach the last row but to make the
 * window taller. Reported against `4-archive` on a desktop window.
 *
 * ## What is asserted
 *
 * At pointer width: the surfaces that do not bring a scroller are put inside
 * one, and the surfaces that do bring their own are **not** — a scroller
 * nested in a scroller is the other half of this bug, and it is the half a
 * screenshot does not show.
 */

import { LATE_MS } from "@context/sdk/page";
import { afterEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("convex/react", () => ({
  useQueries: () => ({}),
  // An owner picker searches through the client; nothing here opens one.
  useConvex: () => ({ query: async () => undefined }),
  useAction: () => async () => {
    throw new Error("not used in this test");
  },
}));

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The history file's own view reads the gateway; here it is only something tall to scroll.
jest.mock("../features/tex/history/HistoryFileView", () => ({
  HistoryFileView: () => require("react").createElement("div", { "data-testid": "history-file" }, "history"),
}));

jest.mock("../features/console/appDoors/organization/entries", () => ({
  ...jest.requireActual<object>("../features/console/appDoors/organization/entries"),
  OrganizationFolder: () => require("react").createElement("div", { "data-testid": "last-chart-row" }, "Last position"),
}));

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { BrowsePane } from "../features/console/panes/BrowsePane";
import { emptyEditor } from "../features/console/files/editor";
import type { ConsoleData } from "../features/console/types";
import type { FileBrowser } from "../features/console/files/browser";
import type { FileEntry, FolderListing } from "../features/console/files/types";
import { layout } from "../features/design/tokens";
import { pageColumnWidth } from "../features/app/frame";
import { DocumentPage } from "../features/console/panes/browsePane/DocumentPage";

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
});

/** A desktop window: wide enough that `densityFor` is not `compact`. */
function desktopWidth(width = 1440): void {
  Object.defineProperty(document.documentElement, "clientWidth", {
    value: width,
    configurable: true,
  });
  Object.defineProperty(document.documentElement, "clientHeight", {
    value: 900,
    configurable: true,
  });
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

function mount(element: ReturnType<typeof createElement>, width = 1440): HTMLElement {
  desktopWidth(width);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  act(() => {
    root.render(element);
  });
  return container;
}

/** A folder's page draws once its notes are in, or once it has waited for them (`WholePage`). Nothing answers here. */
function waited<T>(draws: () => T): T {
  jest.useFakeTimers();
  const out = draws();
  act(() => void jest.advanceTimersByTime(LATE_MS + 100));
  jest.useRealTimers();
  return out;
}

const FOLDER = "4-archive";

/** Fifty rows: the folder from the report, at the size that broke. */
const MANY: FileEntry[] = Array.from({ length: 50 }, (_, index) => ({
  kind: "file",
  path: `${FOLDER}/note-${index}.md`,
  name: `note-${index}.md`,
  visibility: "team",
  inherited: "team",
  exception: false,
  readOnly: false,
}));

const LISTING: FolderListing = {
  path: FOLDER,
  folderDefault: "team",
  entries: MANY,
  truncated: false,
  manifestUsable: true,
};

function consoleWith(files: Partial<FileBrowser>): ConsoleData {
  return {
    loading: false,
    contexts: [{ id: "w1", slug: "nora", displayName: "nora", role: "owner" }],
    selectedContextId: "w1",
    selectContext: () => {},
    storage: { status: "connected" },
    failure: null,
    members: { rows: [], invitations: [] },
    files: {
      canEdit: true,
      loading: false,
      busy: false,
      listings: { [FOLDER]: LISTING },
      expanded: new Set<string>(),
      toggleFolder: () => {},
      selectedPath: FOLDER,
      select: () => {},
      ensureListing: () => {},
      editor: emptyEditor,
      setDraft: () => {},
      save: () => {},
      useTheirs: () => {},
      keepMine: () => {},
      discard: () => {},
      notice: null,
      dismissNotice: () => {},
      clipboard: null,
      toasts: [],
      dismissToast: () => {},
      canSetVisibility: true,
      canShare: false,
      shares: [],
      share: () => {},
      revokeShare: () => {},
      setSharePreviewTitle: () => {},
      teamShareLink: () => {},
      ...files,
      // No move into another context is running. `BrowsePane` reads this on
      // every render, so a fixture without it crashes the pane rather than
      // failing the assertion the test was written for.
      contextMoves: [],
    } as unknown as FileBrowser,
  } as unknown as ConsoleData;
}

function scroller(container: HTMLElement): HTMLElement | null {
  return container.querySelector('[data-testid="document-scroll"]');
}

describe("the document region on a pointer layout", () => {
  test("puts a folder listing in a scroller", () => {
    const container = waited(() => mount(createElement(BrowsePane, { data: consoleWith({}) })));
    const scroll = scroller(container);
    expect(scroll).not.toBeNull();
    // The listing is *inside* it — a scroller beside the thing that overflows
    // would pass this check and fix nothing.
    expect(scroll!.querySelector('[data-testid="folder-column"]')).not.toBeNull();
    // And the last row is drawn, rather than the page ending where the window
    // does: a clipped listing renders every row too, so this only guards the
    // fixture.
    expect(container.textContent).toContain("note-49");
  });

  test("puts the Inbox, an ordinary folder listing, in a scroller", () => {
    const container = waited(() => mount(
      createElement(BrowsePane, {
        data: consoleWith({
          selectedPath: "0-inbox",
          listings: {
            "0-inbox": {
              path: "0-inbox",
              folderDefault: "private",
              entries: [
                {
                  kind: "folder",
                  path: "0-inbox/meetings",
                  name: "meetings",
                  visibility: "private",
                  inherited: "private",
                  exception: false,
                  readOnly: false,
                },
              ],
              truncated: false,
              manifestUsable: true,
            },
          },
        } as Partial<FileBrowser>),
      }),
    ));
    // The Inbox is drawn by the same folder view as every other folder.
    const scroll = scroller(container);
    expect(scroll).not.toBeNull();
    expect(scroll!.querySelector('[data-testid="folder-column"]')).not.toBeNull();
    expect(container.textContent).toContain("meetings");
  });

  test("leaves a chat's history file out of the page scroller: it brings its own, under its title and filters", () => {
    // Dev, 2026-11-02: "the page doesnt scroll"; 2026-11-03: start at the bottom, keep the filters sticky.
    const HISTORY = "tex/history.ledger.json";
    const container = mount(
      createElement(BrowsePane, {
        data: consoleWith({
          selectedPath: HISTORY,
          listings: {
            tex: {
              path: "tex",
              folderDefault: "private",
              entries: [{ kind: "file", path: HISTORY, name: "history.ledger.json", visibility: "private", inherited: "private", exception: false, readOnly: true }],
              truncated: false,
              manifestUsable: true,
            },
          },
        } as Partial<FileBrowser>),
      }),
    );
    expect(container.querySelector('[data-testid="history-file"]')).not.toBeNull();
    expect(scroller(container)).toBeNull();
  });

  test("leaves a note alone, because the editor brings its own", () => {
    const NOTE = `${FOLDER}/note-0.md`;
    const container = mount(
      createElement(BrowsePane, {
        data: consoleWith({
          selectedPath: NOTE,
          editor: {
            ...emptyEditor,
            status: "clean",
            path: NOTE,
            baseline: "# note\n",
            draft: "# note\n",
            etag: "e1",
            visibility: "team",
            inherited: "team",
            exception: false,
          },
        } as Partial<FileBrowser>),
      }),
    );
    expect(scroller(container)).toBeNull();
  });
});

/*
  The Inbox sat on the edge of the glass on a phone. It is an ordinary folder
  listing now, so it takes FolderView's page; a contact page is still
  its own view and takes the same page from DocumentPage, whose two styles
  FolderView also uses, so the two cannot drift apart.
*/
const INBOX_LISTING: FolderListing = {
  path: "0-inbox",
  folderDefault: "private",
  entries: [
    {
      kind: "folder",
      path: "0-inbox/meetings",
      name: "meetings",
      visibility: "private",
      inherited: "private",
      exception: false,
      readOnly: false,
    },
  ],
  truncated: false,
  manifestUsable: true,
};

const px = (node: Element, property: string) => Number.parseFloat(window.getComputedStyle(node).getPropertyValue(property));

describe("every document page has the same margins", () => {
  test("on a phone the Inbox has the reading margin, off the edge of the glass", () => {
    const inbox = mount(
      createElement(BrowsePane, {
        data: consoleWith({ selectedPath: "0-inbox", listings: { "0-inbox": INBOX_LISTING } } as Partial<FileBrowser>),
      }),
      375,
    );
    const page = inbox.querySelector('[data-testid="folder-column"]')!.parentElement!;
    expect(page.textContent).toContain("meetings");
    expect(px(page, "padding-left")).toBe(layout.readingMargin);
    expect(px(page, "padding-right")).toBe(layout.readingMargin);
  });

  test("a page wrapped in DocumentPage gets the same margin on a phone", () => {
    const page = mount(createElement(DocumentPage, null, createElement("p", null, "a contact page")), 375)
      .querySelector('[data-testid="document-page"]')!;
    expect(px(page, "padding-left")).toBe(layout.readingMargin);
    expect(px(page, "padding-right")).toBe(layout.readingMargin);
  });

  test("...and the note's measure, centred, on a pointer layout", () => {
    const column = mount(createElement(DocumentPage, null, createElement("p", null, "a contact page")), 1440)
      .querySelector('[data-testid="document-column"]')!;
    expect(px(column, "max-width")).toBe(pageColumnWidth);
  });
});

describe("the status bar's band on a phone", () => {
  /*
    The band above the scroller is held back for the status bar and the
    Dynamic Island (`ScreenViewport`). Left unpainted it showed the frame's
    white ground over a cream page: a white forehead across the top of every
    folder page on an iPhone (owner, 2026-10-15). It is painted the page's
    own colour, so the glass reads as one surface from the clock down.
  */
  test("is the same colour as the page under it", () => {
    const container = mount(createElement(BrowsePane, { data: consoleWith({}) }), 375);
    const scroll = container.querySelector('[data-testid="browse-scroll"]')!;
    const band = scroll.parentElement!;
    const colour = window.getComputedStyle(scroll).backgroundColor;
    expect(colour).not.toBe("");
    expect(window.getComputedStyle(band).backgroundColor).toBe(colour);
  });
});

const organizationEntry: FileEntry = {
  path: "organization", name: "organization", kind: "folder", visibility: "team", inherited: "team",
  exception: false, readOnly: false,
};

function organizationData(visible: boolean) {
  const data = consoleWith({
    contextId: "w1",
    selectedPath: organizationEntry.path,
    listings: {
      "": { ...LISTING, path: "", entries: visible ? [organizationEntry] : [] },
      ...(visible ? {
        organization: { ...LISTING, path: "organization", entries: [{ ...MANY[0]!, path: "organization/file.md", name: "file.md" }] },
      } : {}),
    },
  });
  data.contexts[0] = { ...data.contexts[0]!, kind: "shared" };
  return data;
}

test.each<[number, string]>([[390, "browse-scroll"], [1440, "document-scroll"]])(
  "the real Organization folder opens the office in the page scroller at %s, then its positions and its own files",
  (width, scrollerID) => {
    const container = mount(createElement(BrowsePane, { data: organizationData(true) }), width);
    // Dev2, Dec 16, 2026: the organization folder opens the org, office first.
    expect(container.querySelector(`[data-testid="${scrollerID}"] [data-testid="organization-browser-page"]`)).not.toBeNull();
    expect(container.querySelector('[role="tab"][aria-label="Office"]')?.getAttribute("aria-selected")).toBe("true");
    const positions = container.querySelector<HTMLElement>('[role="tab"][aria-label="Positions"]');
    expect(positions).not.toBeNull();
    act(() => positions?.click());
    expect(container.querySelector(`[data-testid="${scrollerID}"] [data-testid="last-chart-row"]`)).not.toBeNull();
    expect(container.textContent).not.toContain("file.md");
    const files = container.querySelector<HTMLElement>('[role="tab"][aria-label="Files"]');
    expect(files).not.toBeNull();
    const heading = container.querySelector('[role="heading"][aria-level="1"]');
    // The switch sits on the org page's own head, after its one title (the office's layout).
    expect(container.querySelectorAll('[role="heading"][aria-level="1"]')).toHaveLength(1);
    expect(files!.compareDocumentPosition(heading!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    waited(() => act(() => files?.click()));
    expect(container.querySelector('[data-testid="last-chart-row"]')).toBeNull();
    expect(container.querySelector('[aria-label="file"]')).not.toBeNull();
  },
);

test("a direct address to a folder absent from the root does not open the chart", () => {
  const container = mount(createElement(BrowsePane, { data: organizationData(false) }), 390);
  expect(container.querySelector('[data-testid="organization-browser-page"]')).toBeNull();
  expect(container.querySelector('[role="heading"][aria-level="1"]')?.textContent).not.toBe("Organization");
});
