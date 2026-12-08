/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { ConvexError } from "convex/values";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import type { FileEntry, FolderListing } from "../features/console/files/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * A link to a note's old name (phone audit 2026-12-08, N-H4). It opened a folder list instead of the note.
 * The harness is `notFoundNote.test.ts`'s.
 *
 * Earlier: a note asked for and not there (Dev, 2026-11-03). A teammate opened a link
 * to a note that did not exist and got "That file does not exist." in the
 * notice band over a loading skeleton that never stopped, and waited thirty
 * seconds for it. Now the read's `FILE_NOT_FOUND` is a state of its own,
 * drawn as one page with ways out, and never a notice.
 *
 * The server answers `FILE_NOT_FOUND` for a note the caller may not see too,
 * so the page may not tell the two apart: the suggestions and the nearest
 * folder come only from what the viewer's own listings already show.
 */

const actions: Record<string, (args: never) => Promise<unknown>> = {};
const bound: Record<string, (args: never) => Promise<unknown>> = {};
jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    bound[name] ??= (args: never) => actions[name]!(args);
    return bound[name];
  };
  return { useAction: record, useMutation: record, useQuery: () => undefined, useQueries: () => ({}), useConvex: () => ({ query: async () => null }) };
});
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

import { useFileBrowser } from "../features/console/files/useFileBrowser";
import {
  NOT_FOUND_BODY,
  NOT_FOUND_TITLE,
  nearestFolder,
  notFoundOnScreen,
  searchWords,
  similarNotes,
  standingAt,
  stemOf,
} from "../features/console/files/notFound";
const { ThemeProvider } = require("../features/design/theme") as typeof import("../features/design/theme");
const { NotFoundNote } =
  require("../features/console/panes/browsePane/NotFoundNote") as typeof import("../features/console/panes/browsePane/NotFoundNote");

const GROUP = "tex/groups/kite-willow-rocket";
const ASKED = `${GROUP}/last-7-days.page.md`;

function entry(path: string, kind: "file" | "folder" = "file", updatedAt?: number): FileEntry {
  return {
    kind,
    path,
    name: path.slice(path.lastIndexOf("/") + 1),
    visibility: "team",
    inherited: "team",
    exception: false,
    readOnly: false,
    ...(updatedAt === undefined ? {} : { updatedAt }),
  };
}
function listing(path: string, entries: FileEntry[]): FolderListing {
  return { path, folderDefault: "team", truncated: false, manifestUsable: true, entries };
}

const LISTINGS: Record<string, FolderListing> = {
  "": listing("", [entry("tex", "folder")]),
  tex: listing("tex", [entry("tex/groups", "folder")]),
  "tex/groups": listing("tex/groups", [entry(GROUP, "folder"), entry("tex/groups/weekly-recap.md")]),
  [GROUP]: listing(GROUP, [
    entry(`${GROUP}/last-30-days-october.page.md`, "file", 3),
    entry(`${GROUP}/last-7-days-oct-20-to-26.page.md`, "file", 1),
    entry(`${GROUP}/last-7-days-oct-27-to-nov-2.page.md`, "file", 2),
    entry(`${GROUP}/trail-shortlist.md`, "file", 9),
    entry(`${GROUP}/gear-swap.md`, "file", 9),
    entry(`${GROUP}/map.png`, "file", 9),
  ]),
};



let browser: FileBrowser;
const live: Array<() => void> = [];
afterEach(() => {
  while (live.length > 0) live.pop()?.();
  document.body.innerHTML = "";
});

function render(element: ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  act(() => root.render(createElement(ThemeProvider, { scheme: "light", children: element })));
  live.push(() => {
    act(() => root.unmount());
    container.remove();
  });
}

async function settle() {
  await act(async () => {
    for (let n = 0; n < 12; n += 1) await Promise.resolve();
  });
}

const OLD = "projects/projects-page-redesign/about.md";
const NEW = "archive/projects/projects-page-redesign/about.md";

function goneFolderListings(args: never) {
  const p = (args as { path: string }).path;
  if (p === "") return listing("", [entry("projects", "folder"), entry("archive", "folder")]);
  if (p === "projects") return listing("projects", [entry("projects/other.md")]);
  if (p === "archive") return listing("archive", [entry("archive/projects", "folder")]);
  if (p === "archive/projects") return listing("archive/projects", [entry("archive/projects/projects-page-redesign", "folder")]);
  if (p === "archive/projects/projects-page-redesign") return listing(p, [entry(NEW)]);
  throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That folder does not exist." });
}

function mount() {
  function Probe() {
    browser = useFileBrowser({ workspaceId: "w1", tier: "team", canEdit: true });
    return null;
  }
  render(createElement(Probe));
}

describe("a link to a note that moved (N-H4)", () => {
  test("follows the move: the note opens at its new name, and the selection says so", async () => {
    actions["functions/files:listFiles"] = goneFolderListings as never;
    // The read follows the move ledger, as the control plane's does, and answers the note where it is now.
    actions["functions/files:readNote"] = async (args: never) => {
      const { path } = args as { path: string };
      if (path !== OLD && path !== NEW) throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
      return { path: NEW, text: "# Projects page\n", etag: "e1", visibility: "team", inherited: "team", exception: false, readOnly: false };
    };
    mount();
    await settle();
    const before = browser.navigations;
    await act(async () => {
      browser.select(OLD);
    });
    await settle();
    expect(browser.editor.path).toBe(NEW);
    expect(browser.selectedPath).toBe(NEW);
    expect(browser.notFound).toBeNull();
    // One navigation, the link: following the move is the address catching up, not a second step for Back.
    expect(browser.navigations).toBe(before + 1);
  });

  test("a link to a name that leads nowhere, its folder gone too, is the not-found page", async () => {
    actions["functions/files:listFiles"] = goneFolderListings as never;
    actions["functions/files:readNote"] = async () => {
      throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
    };
    mount();
    await settle();
    await act(async () => {
      browser.select(OLD);
    });
    await settle();
    expect(browser.selectedPath).toBe(OLD);
    expect(browser.notFound).toBe(OLD);
    expect(browser.editor.path).toBeNull();
    expect(notFoundOnScreen(browser.notFound, browser.selectedPath, null)).toBe(true);
  });
});
