/**
 * @jest-environment jsdom
 */

/**
 * A renamed note's old address is not carried into another workspace (SUPA-377).
 *
 * `useCleanPathIndex` goes on reading the names a workspace had. A switch to a
 * workspace whose tree this tab already holds draws the new list straight over
 * the old one, with no empty screen between, so only the workspace's id tells
 * them apart. This mounts the real file browser on React's own scheduler:
 * `act` would draw the empty screen a person never gets.
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { createElement } from "react";
import { createRoot } from "react-dom/client";

const mockActions: Record<string, (args: never) => Promise<unknown>> = {};
const mockBound: Record<string, (args: never) => Promise<unknown>> = {};
jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    mockBound[name] ??= (args: never) => (mockActions[name] ?? (() => new Promise(() => {})))(args);
    return mockBound[name];
  };
  return { useAction: record, useMutation: record, useQuery: () => undefined, useQueries: () => ({}), useConvex: () => ({ query: async () => null }) };
});

import "./gatewayActions";
import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { currentEpoch } from "../features/offline/epoch";
import { forgetServerTrees, holdServerTree } from "../features/offline/serverTree";
import { resolveCleanNotePath, useCleanPathIndex } from "../features/urls/cleanUrls";

const access = { visibility: "private", inherited: "private", exception: false, readOnly: false } as const;
const NOTES: Record<string, string> = { w1: "Secret plan.md", w2: "Other.md" };
const root = (workspaceId: string) => ({
  path: "",
  folderDefault: "private" as const,
  truncated: false,
  manifestUsable: true,
  entries: [{ kind: "file" as const, path: NOTES[workspaceId]!, name: NOTES[workspaceId]!, ...access }],
});

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let drawn: { contextId: string | null; empty: boolean; secret: string | null; other: string | null }[];
let screen: ReturnType<typeof createRoot>;

function Probe({ workspaceId }: { workspaceId: string }) {
  const files = useFileBrowser({ workspaceId, tier: "private", canEdit: true });
  const index = useCleanPathIndex(files.contextId, files.listings, files.linkPaths);
  drawn.push({
    contextId: files.contextId,
    empty: Object.keys(files.listings).length === 0,
    secret: resolveCleanNotePath(index, "secret-plan.md"),
    other: resolveCleanNotePath(index, "other.md"),
  });
  return null;
}

async function until(done: () => boolean) {
  for (let n = 0; n < 200 && !done(); n += 1) await pause(10);
  expect(done()).toBe(true);
}

beforeEach(() => {
  drawn = [];
  localStorage.clear();
  sessionStorage.clear();
  forgetServerTrees();
  mockActions["functions/files:listFiles"] = async (args: never) => {
    await pause(40);
    return root((args as { workspaceId: string }).workspaceId);
  };
  mockActions["functions/files:notePaths"] = async (args: never) => {
    await pause(40);
    return { paths: [NOTES[(args as { workspaceId: string }).workspaceId]!] };
  };
  screen = createRoot(document.createElement("div"));
});
afterEach(() => screen.unmount());

test.each([
  ["not opened yet", false],
  ["whose tree this tab already holds", true],
])("switching to a workspace %s forgets the last one's addresses", async (_, held) => {
  if (held) {
    holdServerTree("private", "w2", { live: true, complete: true, cachedAt: 1, listedAt: 1, value: new Map([["", root("w2")]]) }, currentEpoch());
  }
  screen.render(createElement(Probe, { workspaceId: "w1" }));
  await until(() => drawn.at(-1)?.secret === "Secret plan.md");
  await pause(100);

  const before = drawn.length;
  screen.render(createElement(Probe, { workspaceId: "w2" }));
  await until(() => drawn.at(-1)?.other === "Other.md");
  await pause(100);

  const inNew = drawn.slice(before).filter((one) => one.contextId === "w2");
  // The case this guards: the held tree arrives with no empty list drawn first.
  expect(inNew.some((one) => one.empty)).toBe(!held);
  expect(inNew.map((one) => one.secret).filter((path) => path !== null)).toEqual([]);
});
