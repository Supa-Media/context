/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import type { FolderListing, OpenNote } from "../features/console/files/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * A NOTE THAT MOVES TAKES ITS PLACE IN THE PHONE'S HISTORY WITH IT.
 *
 * SUPA-343, found in QA: after a rename, ‹ read the note's old name, and
 * pressing it stayed on the same note however often. `phoneHistoryRoutes.test.ts`
 * covers `movePage`; this is the real file browser calling it, with the page
 * recorded as `BrowsePane` records it.
 *
 * SABOTAGE: no `movePage` in `noteRenamed` and in `useFileActions`' `moved`
 * fails the rename and the refusal; none in `moved` alone fails the folder's.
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

import "./gatewayActions";
import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { previousPage, resetPhoneHistory, usePhoneHistory } from "../features/console/home/phoneHistory";

const FOLDER = "1-projects";
const FROM = `${FOLDER}/draft.md`;
const OTHER = `${FOLDER}/other.md`;
const TO = `${FOLDER}/Launch plan.md`;

function fn(name: string): string {
  return `functions/files:${name}`;
}

let files: Map<string, string>;

function listing(path: string): FolderListing {
  const prefix = path === "" ? "" : `${path}/`;
  const entries = [...files.keys()]
    .filter((key) => key.startsWith(prefix) && !key.slice(prefix.length).includes("/"))
    .map((key) => ({
      kind: "file" as const,
      path: key,
      name: key.slice(prefix.length),
      visibility: "private" as const,
      inherited: "private" as const,
      exception: false,
      readOnly: false,
    }));
  const folders =
    path === ""
      ? [
          {
            kind: "folder" as unknown as "file",
            path: FOLDER,
            name: FOLDER,
            visibility: "private" as const,
            inherited: "private" as const,
            exception: false,
            readOnly: false,
          },
        ]
      : [];
  return { path, folderDefault: "private", truncated: false, manifestUsable: true, entries: [...entries, ...folders] };
}

function read(path: string): OpenNote {
  const text = files.get(path);
  if (text === undefined) throw new Error("That file does not exist.");
  return {
    path,
    text,
    etag: `etag:${path}`,
    visibility: "private",
    inherited: "private",
    exception: false,
    readOnly: false,
  };
}

let browser: FileBrowser;
let unmount: () => void;
let move: { land: () => void; refuse: () => void };

function Page() {
  browser = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true });
  usePhoneHistory(browser.selectedPath ?? "", browser.contextId ?? null);
  return null;
}

async function step(run: () => void) {
  await act(async () => {
    run();
    for (let n = 0; n < 12; n += 1) await Promise.resolve();
  });
}

beforeEach(async () => {
  files = new Map([["index.md", "# index\n"], [FROM, "# draft\n\nbody\n"], [OTHER, "# other\n"]]);
  actions[fn("listFiles")] = async (args: never) => listing((args as { path: string }).path);
  actions[fn("readNote")] = async (args: never) => read((args as { path: string }).path);
  actions[fn("moveEntry")] = (args: never) =>
    new Promise((resolve, reject) => {
      const { from, to } = args as { from: string; to: string };
      move = {
        land: () => {
          for (const [path, text] of [...files]) {
            if (path !== from && !path.startsWith(`${from}/`)) continue;
            files.delete(path);
            files.set(to + path.slice(from.length), text);
          }
          resolve({ path: to });
        },
        refuse: () => reject(new Error("refused")),
      };
    });
  const root = createRoot(document.createElement("div"), { onUncaughtError: () => {}, onCaughtError: () => {} });
  unmount = () => act(() => root.unmount());
  await step(() => root.render(createElement(Page)));
  await step(() => browser.toggleFolder(FOLDER));
});

afterEach(() => {
  unmount();
  resetPhoneHistory();
});

test("renaming the open note leaves ‹ on the page before it", async () => {
  await step(() => browser.select(FROM));
  await step(() => browser.rename(FROM, "Launch plan"));
  expect(previousPage()).toBe("");
  await step(() => move.land());
  expect(browser.selectedPath).toBe(TO);
  expect(previousPage()).toBe("");
});

test("a note renamed behind the page on screen is ‹'s new name", async () => {
  await step(() => browser.select(FROM));
  await step(() => browser.select(OTHER));
  await step(() => browser.rename(FROM, "Launch plan"));
  await step(() => move.land());
  expect(previousPage()).toBe(TO);
});

test("a refused rename puts the old name back", async () => {
  await step(() => browser.select(FROM));
  await step(() => browser.select(OTHER));
  await step(() => browser.rename(FROM, "Launch plan"));
  expect(previousPage()).toBe(TO);
  await step(() => move.refuse());
  expect(previousPage()).toBe(FROM);
});

test("renaming a folder takes its notes along", async () => {
  await step(() => browser.select(FROM));
  await step(() => browser.select("index.md"));
  await step(() => browser.rename(FOLDER, "Plans"));
  await step(() => move.land());
  expect(previousPage()).toBe("Plans/draft.md");
});
