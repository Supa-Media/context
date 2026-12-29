/**
 * @jest-environment jsdom
 */
/**
 * A folder page with no console grant to ask the gateway with (2026-12-23): @supa's Projects page read "0 active" in
 * every tab opened after its reader's hourly grants ran out, because the read failed and an empty List was drawn. The
 * control plane answers instead, cut to the levels the page asked for.
 *
 * Sabotage, confirmed: answer `null` for a missing grant in `folderPageThroughGateway` and the first case fails; drop
 * the `withinDepth` cut in `useFolderLists` and the deep note comes back.
 */

import { describe, expect, jest, test } from "@jest/globals";

const mockAsked: string[] = [];
const mockProps = (status: string) => JSON.stringify({ properties: { status }, heading: null, lede: null });
jest.mock("convex/react", () => ({
  useConvex: () => ({ query: async () => undefined }),
  useAction: (reference: unknown) => {
    const name = String((reference as { name?: string })?.name ?? reference);
    return async () => {
      mockAsked.push(name);
      if (name !== "folderNotes") throw new Error(`not asked here: ${name}`);
      return {
        kind: "folderNotes",
        available: true,
        notes: [
          { path: "projects/web/about.md", props: mockProps("in progress") },
          { path: "projects/web/notes/deep/log.md", props: mockProps("") },
        ],
        cursor: null,
        missing: ["projects/web/notes/deep/unread.md"],
        fill: false,
      };
    };
  },
}));
let mockGrant: "none" | "refused" = "none";
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async (_args: unknown, refresh: unknown) => {
    if (mockGrant === "refused" && refresh === false) return { accessToken: "t1" };
    throw new Error("Too many console grants");
  },
}));
jest.mock("@context/convex/_generated/api", () => ({
  api: {
    functions: {
      files: { readNote: { name: "readNote" }, readNotes: { name: "readNotes" }, syncManifest: { name: "syncManifest" }, writeNote: { name: "writeNote" } },
      folderNotes: { folderNotes: { name: "folderNotes" } },
      agentGrant: { mintConsoleGrant: { name: "mintConsoleGrant" } },
      featureFlags: { myFlags: { name: "myFlags" } },
      workspaces: { listMyWorkspaces: { name: "listMyWorkspaces" } },
    },
  },
}));

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useFolderLists } from "../features/offline/useFolderLists";
import { isServerRefusal } from "../features/console/files/browser/errors";
import type { FolderListSource } from "../features/console/files/listBlock/model";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let gatewayFetch: typeof fetch = (async () => {
  throw new Error("the gateway was asked with no grant");
}) as unknown as typeof fetch;
globalThis.fetch = ((...args: Parameters<typeof fetch>) => gatewayFetch(...args)) as typeof fetch;

function source(): FolderListSource {
  let latest: FolderListSource | undefined;
  const root = createRoot(document.createElement("div"));
  function Probe() {
    latest = useFolderLists("ws_one", "owner");
    return null;
  }
  act(() => root.render(createElement(Probe)));
  act(() => root.unmount());
  return latest!;
}

describe("a folder page with no grant", () => {
  test("is answered by the control plane, never drawn empty, at the page's own levels", async () => {
    mockAsked.length = 0;
    const list = await source().load("projects", true, 2);
    expect(mockAsked).toEqual(["folderNotes"]);
    expect(list?.notes.map((note) => note.path)).toEqual(["projects/web/about.md"]);
    expect(list?.notes[0].properties.status).toBe("in progress");
    expect(list?.complete).toBe(true);
  });

  test("a gateway 401 is a refusal, never a transient failure or a second ask through the control plane", async () => {
    mockAsked.length = 0;
    const previousGrant = mockGrant;
    const previousFetch = gatewayFetch;
    let asked = 0;
    mockGrant = "refused";
    gatewayFetch = (async () => {
      asked += 1;
      return { status: 401, json: async () => null } as Response;
    }) as unknown as typeof fetch;
    try {
      const error = await source().load("projects", true, 2).catch((failure: unknown) => failure);
      expect(isServerRefusal(error)).toBe(true);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe("folder_notes_unavailable");
      expect(asked).toBe(1);
      expect(mockAsked).toEqual([]);
    } finally {
      mockGrant = previousGrant;
      gatewayFetch = previousFetch;
    }
  });
});
