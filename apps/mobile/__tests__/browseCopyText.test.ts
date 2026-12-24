/**
 * @jest-environment jsdom
 */

/**
 * COPY TEXT SITS BESIDE SHARE IN THE NOTE'S HEADER (owner, 2026-11-29: "add a copy button next to the share button
 * to copy raw text of the page").
 *
 * It copies the file's mockStored text, a note's Markdown or a sheet's CSV, through the same read the ••• sheet's Copy
 * text uses (`useCopyNoteText`), and says so in the console's notice. Mounted at a pointer width, as
 * `browseShare.test.ts` is, because a phone draws no such header.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

const mockReads: { workspaceId: string; path: string }[] = [];
const mockCopied: string[] = [];
let mockStored: Record<string, string> = {};

jest.mock("../features/console/files/useReadNote", () => ({
  useReadNote: () => async (args: { workspaceId: string; path: string }) => {
    mockReads.push(args);
    const text = mockStored[args.path];
    if (text === undefined) throw new Error("not found");
    return { text };
  },
}));

jest.mock("../features/design/clipboard", () => ({
  writeClipboard: async (text: string) => {
    mockCopied.push(text);
    return true;
  },
  copyDeferred: async (produce: () => Promise<string | null>) => {
    const text = await produce();
    if (text === null) return { ok: false, text: null };
    mockCopied.push(text);
    return { ok: true, text };
  },
}));

// These layout fixtures have no authenticated gateway session.
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => { throw new Error("No fixture gateway session"); },
}));

jest.mock("convex/react", () => ({ // useConvex feeds an owner picker, which nothing here opens
  useQueries: () => ({}), useConvex: () => ({ query: async () => undefined }), useQuery: () => undefined, useMutation: () => async () => ({ ok: true }), // no share list here, so the old dialog
  useAction: () => async () => Promise.reject(new Error("not used in this test")),
}));

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

// React refuses to run `act` without this, and warns on every call otherwise.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { BrowsePane } from "../features/console/panes/BrowsePane";
import type { ConsoleData } from "../features/console/types";
import type { FileBrowser } from "../features/console/files/browser";
import type { FolderListing } from "../features/console/files/types";
import { emptyEditor } from "../features/console/files/editor";

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
});

/**
 * A pointer window.
 *
 * react-native-web measures `document.documentElement.clientWidth`, which jsdom
 * reports as 0 — see `appFrameRender.test.ts` for the full trap. Zero mockReads as
 * `compact`, which is the one density this file is *not* about.
 */
function pointerWidth(): void {
  Object.defineProperty(document.documentElement, "clientWidth", {
    value: 1440,
    configurable: true,
  });
  Object.defineProperty(document.documentElement, "clientHeight", {
    value: 900,
    configurable: true,
  });
  window.dispatchEvent(new Event("resize"));
}

function mount(element: ReturnType<typeof createElement>): HTMLElement {
  pointerWidth();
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

const NOTE = "1-projects/plan.md";

const LISTING: FolderListing = {
  path: "1-projects",
  folderDefault: "team",
  entries: [
    {
      kind: "file",
      path: NOTE,
      name: "plan.md",
      visibility: "team",
      inherited: "team",
      exception: false,
      readOnly: false,
    },
  ],
  truncated: false,
  manifestUsable: true,
};

/**
 * A console with one note open.
 *
 * A literal rather than the demo hook, because the two things under test —
 * `canShare` and `readOnly` — are exactly the fields the demo pins to `false`.
 */
function dataWith(over: Partial<FileBrowser> = {}, entry: Partial<FolderListing["entries"][number]> = {}): ConsoleData {
  const path = entry.path ?? NOTE;
  /**
   * The listing is keyed by the entry's **parent folder**, because that is how
   * `findEntry` looks it up — the root is `""`, not the folder name.
   *
   * The first version of this fixture always keyed `"1-projects"`, so the
   * `privacy.md` case found no entry at all and the pane rendered no button for
   * the wrong reason. Sabotaging the read-only check turned nothing red, which
   * is how that surfaced: the test was asserting the absence of a control on a
   * screen that had no note open.
   */
  const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  const files = {
    canEdit: true,
    /*
      The browser has caught up with the context the console selected, which is
      what a console anybody is looking at looks like. `BrowsePane` draws no
      breadcrumb and no note action row until it has — the pill and the folders
      come from two places, and for the commits after a switch they name two
      different contexts. Absent here, this fixture was a console mid-switch.
    */
    contextId: "w1",
    loading: false,
    busy: false,
    listings: {
      [folder]: {
        ...LISTING,
        path: folder,
        entries: [{ ...LISTING.entries[0], ...entry, path }],
      },
    },
    expanded: new Set<string>(),
    toggleFolder: () => {},
    selectedPath: path,
    opening: null,
    select: () => {},
    editor: emptyEditor,
    setDraft: () => {},
    save: () => {},
    useTheirs: () => {},
    keepMine: () => {},
    conflict: null,
    resolveWith: () => {},
    discard: () => {},
    notice: null,
    dismissNotice: () => {},
    clipboard: null,
    copy: () => {},
    cut: () => {},
    paste: () => {},
    copyTo: () => {},
    createNote: () => {},
    createFolder: () => {},
    rename: () => {},
    move: () => {},
    duplicate: () => {},
    archive: () => {},
    destroy: () => {},
    setVisibility: () => {},
    canSetVisibility: true,
    canShare: true,
    shares: [],
    share: () => {},
    revokeShare: () => {},
    setSharePreviewTitle: () => {},
    ...over,
  // No move into another context is running. `BrowsePane` mockReads this on
  // every render, so a fixture without it crashes the pane rather than
  // failing the assertion the test was written for.
  contextMoves: [],
  } as unknown as FileBrowser;

  const data = {
    loading: false,
    contexts: [{ id: "w1", slug: "nora", displayName: "nora", role: "owner" }],
    selectedContextId: "w1",
    selectContext: () => {},
    storage: { status: "connected" },
    files,
    members: { rows: [], invitations: [] },
  } as unknown as ConsoleData;

  return data;
}


/**
 * A pane that can be re-rendered, which is the only way to reach the case
 * below: `<Slot/>` in `app/(app)/(workspace)/_layout.tsx` reconciles by component
 * type with **no `key`**, so this component and its `sharing` state survive
 * `/console/@a` → `/console/@b`. A fresh mount per assertion cannot see that.
 */

afterEach(() => {
  mockReads.length = 0;
  mockCopied.length = 0;
  mockStored = {};
});

/** The pane with `path` open and loaded into the editor, as a person reading it sees it. */
function open(path: string, over: Partial<FileBrowser> = {}, entry: Partial<FolderListing["entries"][number]> = {}) {
  const said: string[] = [];
  const data = dataWith(
    { editor: { ...emptyEditor, status: "clean", path } as FileBrowser["editor"], say: (m: string) => said.push(m), ...over },
    { path, name: path.split("/").pop(), ...entry },
  );
  const pane = mount(createElement(BrowsePane, { data }));
  return { pane, said };
}

function press(testID: string): void {
  const node = document.body.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
  if (node === null) throw new Error(`no element with testID ${testID}`);
  act(() => {
    for (const type of ["mousedown", "mouseup", "click"]) {
      node.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    }
  });
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const SHEET = "areas/merch/backer-gift-codes.csv";

/**
 * Copy text is a row behind ••• (Quiet, 2026-12-22). It was an icon beside
 * Share; the bar over a note holds only where it is, who is here, Share and •••.
 */
function copyFromMenu(): void {
  press("note-actions");
  press("note-action-copy-text");
}

describe("the note's Copy text", () => {
  test("is a row in ••• beside Share, named for what it does", () => {
    const { pane } = open(NOTE);
    expect(pane.querySelector('[data-testid="browse-copy-text"]')).toBeNull();
    press("note-actions");
    expect(document.body.querySelector('[data-testid="note-action-copy-text"]')?.textContent).toBe("Copy text");
  });

  test("copies a note's raw Markdown and says so", async () => {
    mockStored[NOTE] = "---\nvisibility: team\n---\n# Plan\n\n- **ship** it\n";
    const { said } = open(NOTE);
    copyFromMenu();
    await settle();
    expect(mockReads).toEqual([{ workspaceId: "w1", path: NOTE }]);
    expect(mockCopied).toEqual([mockStored[NOTE]]);
    expect(said).toEqual(["Text copied."]);
  });

  test("copies a sheet's raw CSV", async () => {
    mockStored[SHEET] = "code,shippingCode\nPWB-AAAA-BBBB,PWS-CCCC-DDDD\n";
    open(SHEET);
    copyFromMenu();
    await settle();
    expect(mockCopied).toEqual([mockStored[SHEET]]);
  });

  test("says when the copy failed, and claims nothing", async () => {
    const { said } = open(NOTE);
    copyFromMenu();
    await settle();
    expect(mockCopied).toEqual([]);
    expect(said).toEqual(["Couldn't copy the text."]);
  });

  test("is there for a file this person may not share: copying is a read", () => {
    const { pane } = open(NOTE, { canShare: false });
    expect(pane.querySelector('[data-testid="browse-share"]')).toBeNull();
    press("note-actions");
    expect(document.body.querySelector('[data-testid="note-action-copy-text"]')).not.toBeNull();
  });

  test("copies the file on screen while the editor still holds another one", async () => {
    mockStored[NOTE] = "# Plan\n";
    open(NOTE, { editor: { ...emptyEditor, path: "other.md" } as FileBrowser["editor"] });
    copyFromMenu();
    await settle();
    expect(mockReads).toEqual([{ workspaceId: "w1", path: NOTE }]);
    expect(mockCopied).toEqual([mockStored[NOTE]]);
  });

  test("is not drawn on a folder, which has no text", () => {
    const { pane } = open("1-projects/sub", {}, { kind: "folder" } as Partial<FolderListing["entries"][number]>);
    expect(pane.querySelector('[data-testid="note-actions"]')).toBeNull();
  });
});
