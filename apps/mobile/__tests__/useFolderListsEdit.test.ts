/**
 * @jest-environment jsdom
 */
/**
 * Who a folder list lets change a note: `useFolderLists` offers `setProperty`
 * to an owner or an editor and to nobody else, and what it writes goes through
 * the existing writer against the version the workspace returned. The server
 * refuses a member's write too (`minimum: "editor"`); this is the console not
 * offering a button that would only ever fail.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async ({ workspaceId }: { workspaceId: string }) => ({ accessToken: workspaceId }),
}));

const mockCalls: Array<[string, Record<string, unknown>]> = [];
jest.mock("convex/react", () => {
  return {
    // An owner picker searches through the client; nothing here opens one. The save route's workspace lookup names
    // this workspace's slug, so its write goes through the gateway mock below.
    useConvex: () => ({
      query: async (reference: unknown) => {
        const name = String((reference as { name?: string })?.name ?? reference);
        return name === "listMyWorkspaces" || name.endsWith(":listMyWorkspaces") ? [{ workspaceId: "ws_one", slug: "ws-one" }] : undefined;
      },
    }),
    useAction: (reference: unknown) => {
      const name = String((reference as { name?: string })?.name ?? reference);
      return async (args: Record<string, unknown>) => {
        mockCalls.push([name, args]);
        return { path: args.path };
      };
    },
  };
});
jest.mock("@context/convex/_generated/api", () => ({
  api: { functions: { files: {
        syncManifest: { name: "syncManifest" },
        writeNote: { name: "writeNote" },
      },
      folderNotes: { folderNotes: { name: "folderNotes" } },
      // The save's gateway-first route asks these only when a save is made (`files/useWriteNote.ts`).
      agentGrant: { mintConsoleGrant: { name: "mintConsoleGrant" } },
      featureFlags: { myFlags: { name: "myFlags" } },
      workspaces: { listMyWorkspaces: { name: "listMyWorkspaces" }, getWorkspace: { name: "getWorkspace" } },
  } },
}));

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { useFolderLists } from "../features/offline/useFolderLists";
import type { FolderListSource } from "../features/console/files/listBlock/model";

function sourceFor(role: string | undefined): FolderListSource | undefined {
  let latest: FolderListSource | undefined;
  const container = document.createElement("div");
  const root = createRoot(container);
  function Probe() {
    latest = useFolderLists("ws_one", role);
    return null;
  }
  act(() => root.render(createElement(Probe)));
  act(() => root.unmount());
  return latest;
}

/** The gateway's answer to a read or a whole-note save in the workspace's object. */
const gateway = async (url: unknown, init?: { body?: unknown }) => {
  const parsed = JSON.parse(String(init?.body)) as { path: string; text?: string };
  if (String(url).endsWith("/files/write")) {
    mockCalls.push(["write", parsed as unknown as Record<string, unknown>]);
    return {
      status: 200,
      json: async () => ({ kind: "written", path: parsed.path, etag: "e2", bytes: (parsed.text ?? "").length, conflictCheck: "conditional", forms: { created: [], occupied: [] } }),
    };
  }
  const { path } = parsed;
  mockCalls.push(["read", { path }]);
  if (path.includes("new")) return { status: 404, json: async () => ({ error: "FILE_NOT_FOUND" }) };
  return {
    status: 200,
    json: async () => ({ kind: "file", path, noteId: "row-a", text: "---\nstatus: planned\n---\n", etag: "e1", visibility: "team", inherited: "team", exception: false, readOnly: false, encrypted: false }),
  };
};

describe("changing a note from a folder list", () => {
  const saved = globalThis.fetch;
  beforeEach(() => {
    globalThis.fetch = gateway as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = saved;
  });

  test("is offered to an owner and an editor", () => {
    expect(sourceFor("owner")?.setProperty).toBeInstanceOf(Function);
    expect(sourceFor("editor")?.setProperty).toBeInstanceOf(Function);
  });

  test("is not offered to a member, or to a role the console does not know", () => {
    expect(sourceFor("member")?.setProperty).toBeUndefined();
    expect(sourceFor("viewer")?.setProperty).toBeUndefined();
  });

  test("reads the note, then writes the one changed line against the version read", async () => {
    mockCalls.length = 0;
    const problem = await sourceFor("editor")!.setProperty!("p/web.md", "status", "active");
    expect(problem).toBeNull();
    expect(mockCalls).toEqual([
      ["read", { path: "p/web.md" }],
      ["write", { workspaceId: "ws_one", path: "p/web.md", text: "---\nstatus: active\n---\n", expectedEtag: "e1" }],
    ]);
  });

  test("a list cell requires the displayed status and current version", async () => {
    mockCalls.length = 0;
    const problem = await sourceFor("editor")!.setProperty!("p/web.md", "status", "active", { displayedEtag: "e1", noteId: "row-a" }, { status: "planned" });
    expect(problem).toBeNull();
    expect(mockCalls).toEqual([
      ["read", { path: "p/web.md" }],
      ["write", { workspaceId: "ws_one", path: "p/web.md", text: "---\nstatus: active\n---\n", expectedEtag: "e1", onlyCurrent: true, expectedNoteId: "row-a" }],
    ]);
  });

  test("a folder page's first property creates the note, with no version to replace", async () => {
    mockCalls.length = 0;
    const problem = await sourceFor("owner")!.setProperty!("p/new/overview.md", "status", "active", { create: true });
    expect(problem).toBeNull();
    expect(mockCalls).toEqual([
      ["read", { path: "p/new/overview.md" }],
      ["write", { workspaceId: "ws_one", path: "p/new/overview.md", text: "---\nstatus: active\n---\n" }],
    ]);
  });
});

test("a list edit preserves the workspace object's version without reading a Convex copy", async () => {
  const saved = globalThis.fetch;
  const body = { kind: "file", path: "p/web.md", text: "---\nstatus: planned\n---\n", etag: "object-version", visibility: "team", inherited: "team", exception: false, readOnly: false, encrypted: false };
  const send = jest.fn(async (url: unknown) => ({
    status: 200,
    json: async () => String(url).endsWith("/files/write")
      ? { kind: "written", path: body.path, etag: "object-version", bytes: 9, conflictCheck: "conditional", forms: { created: [], occupied: [] } }
      : body,
  }));
  globalThis.fetch = send as unknown as typeof fetch;
  try {
    mockCalls.length = 0;
    expect(await sourceFor("editor")!.setProperty!("p/web.md", "status", "active")).toBeNull();
    expect(send).toHaveBeenCalledWith(expect.stringMatching(/\/files\/read$/), expect.objectContaining({ body: JSON.stringify({ path: body.path, background: true }), headers: expect.objectContaining({ authorization: "Bearer ws_one" }) }));
    expect(send).toHaveBeenCalledWith(expect.stringMatching(/\/files\/write$/), expect.objectContaining({ body: expect.stringContaining('"expectedEtag":"object-version"') }));
    expect(mockCalls).toEqual([]);
  } finally {
    globalThis.fetch = saved;
  }
});
