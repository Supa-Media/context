/** @jest-environment jsdom */
/** Moving a note to or from a computer, from the app's own Move (SUPA-544): `fileBrowser/moveAcross.ts`, `useContextMoves.ts`. */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { FolderListing } from "../features/console/files/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockMinted: string[] = [];
const mockListed: unknown[] = [];
const mockSteps: string[] = [];
const mockNote = { text: "old words", etag: "e1", refuse: false };
const note = (path: string) => ({ kind: "file" as const, path, name: path, visibility: "private" as const, inherited: "private" as const, exception: false, readOnly: false });
const mockRoot = { path: "", folderDefault: "private", entries: [note("note.md"), note("sheet.csv")], truncated: false, manifestUsable: true } as unknown as FolderListing;

jest.mock("convex/react", () => {
  const { getFunctionName } = jest.requireActual<typeof import("convex/server")>("convex/server");
  const kept: Record<string, (args: unknown) => Promise<unknown>> = {};
  const client = { query: async (ref: never) => (getFunctionName(ref) === "functions/workspaces:listMyWorkspaces" ? [{ workspaceId: "w-own", slug: "me", kind: "personal" }] : null) };
  // One function for a name, as Convex gives: a new one each render would draw for ever.
  const action = (ref: never) => {
    const name = getFunctionName(ref);
    return (kept[name] ??= async (args) => {
      if (name === "functions/files:readNote") return { path: "note.md", text: mockNote.text, etag: mockNote.etag, readOnly: false, visibility: "private" };
      if (name === "functions/files:writeNote") {
        if (mockNote.refuse) throw new Error("storage is down");
        mockSteps.push("saved"); mockNote.text = (args as { text: string }).text; mockNote.etag = "e2";
        return { etag: "e2" };
      }
      if (name === "functions/files:listFiles") { mockListed.push(args); return mockRoot; }
      if (name === "functions/contextMoves:startContextMove") throw new Error("the cloud's own move can't reach a computer");
      return name === "functions/files:notePaths" ? { paths: [] } : {};
    });
  };
  return { useQueries: () => ({}), useConvex: () => client, useAction: action, useMutation: action, useQuery: () => undefined };
});
jest.mock("../features/agent/useConsoleGrant", () => ({
  // No access socket (`socketScope`): these tests are about the move alone.
  useConsoleGrant: () => Object.assign(async ({ workspaceId }: { workspaceId: string }) => { mockMinted.push(workspaceId); return { accessToken: "grant", scopes: [] }; }, { socketScope: null }),
}));
import "./gatewayActions";
import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { moveAcross } from "../features/console/files/fileBrowser/moveAcross";

const MAC = { id: "w-mac", label: "@studio", displayName: "Studio", local: true as const };
const OTHER_MAC = { ...MAC, id: "w-mac-2", label: "@attic" };
const WORK = { id: "w-work", label: "@work", displayName: "Work" };
const DESTINATIONS = [MAC, OTHER_MAC, WORK];

let browser: ReturnType<typeof useFileBrowser>;
let unmount: (() => void) | undefined;
let answer: { status: number; body: unknown };
const sent: { url: string; body: unknown }[] = [];
const rows = () => (browser.listings[""]?.entries ?? []).map((entry) => entry.path);
const settle = async () => { for (let i = 0; i < 6; i += 1) await act(async () => { await new Promise((go) => setTimeout(go, 0)); }); };

async function mount(device?: unknown) {
  const root = createRoot(document.createElement("div"));
  function Probe() {
    browser = useFileBrowser({ workspaceId: "w-here", canEdit: true, isOwner: true, tier: "private", destinations: DESTINATIONS, ...(device === undefined ? {} : { device }) } as never);
    return null;
  }
  act(() => root.render(createElement(Probe)));
  unmount = () => act(() => root.unmount());
  await settle();
}

beforeEach(() => {
  mockMinted.length = mockListed.length = sent.length = mockSteps.length = 0;
  Object.assign(mockNote, { text: "old words", etag: "e1", refuse: false });
  answer = { status: 200, body: { ok: true, text: "moved: @here/note.md → @studio/in/note.md (etag e)\nvisibility: private" } };
  globalThis.fetch = (async (url: unknown, init: { body: string }) => {
    if (String(url).endsWith("/files/move-across")) mockSteps.push("moved");
    sent.push({ url: new URL(String(url)).pathname, body: JSON.parse(init.body) });
    return { ok: answer.status === 200, status: answer.status, json: async () => answer.body };
  }) as never;
});
afterEach(() => { unmount?.(); unmount = undefined; });
const moves = () => sent.filter((one) => one.url === "/files/move-across").map((one) => one.body);

describe("from a workspace in the cloud", () => {
  test("a note goes to a computer through the gateway, and its row leaves", async () => {
    await mount();
    expect(browser.moveDestinations).toEqual([MAC, OTHER_MAC, WORK]);
    act(() => browser.moveToContext("note.md", "w-mac", "in"));
    expect(rows()).not.toContain("note.md");
    await settle();
    expect(moves()).toEqual([{ from: { workspaceId: "w-here", path: "note.md" }, to: { workspaceId: "w-mac", path: "in/note.md" } }]);
    // On a grant for the person's own workspace, as an agent's is: nothing opens with one for a computer's.
    expect(mockMinted).toContain("w-own");
    expect(mockMinted).not.toContain("w-mac");
    expect(browser.notice).toBeNull();
  });

  test("what stays behind is said", async () => {
    answer.body = { ok: true, text: "moved: a → b\nreferences: not rewritten\nnot moved with it: its pictures and other files, which stay in the workspace it left" };
    await mount();
    act(() => browser.moveToContext("note.md", "w-mac", ""));
    await settle();
    expect(browser.notice).toBe("Moved to @studio. Not moved with it: its pictures and other files.");
  });

  test("a refusal brings the row back and says why", async () => {
    answer.body = { ok: false, text: "not moved: the computer is asleep" };
    await mount();
    act(() => browser.moveToContext("note.md", "w-mac", ""));
    await settle();
    expect(rows()).toContain("note.md");
    expect(browser.notice).toBe("The computer is asleep");
  });

  test("anything but a note is refused before it is sent", async () => {
    await mount();
    act(() => browser.moveToContext("sheet.csv", "w-mac", ""));
    await settle();
    expect([rows().includes("sheet.csv"), moves()]).toEqual([true, []]);
    expect(browser.notice).toContain("Only notes can move");
  });

  test("a computer's folders are asked of the computer, never of the cloud's list", async () => {
    answer = { status: 200, body: { result: [] } };
    await mount();
    mockListed.length = 0;
    await browser.destinationFolders("w-mac", "").catch(() => null);
    expect(mockListed).toEqual([]);
    expect(sent.some((one) => one.url === "/device-workspace/own" && (one.body as { workspaceId: string }).workspaceId === "w-mac")).toBe(true);
  });
});

describe("the open note", () => {
  const open = async () => {
    await mount();
    act(() => browser.select("note.md"));
    await settle();
    act(() => browser.setDraft("new words"));
  };
  test("words typed a moment ago are saved before it goes", async () => {
    await open();
    act(() => browser.moveToContext("note.md", "w-mac", ""));
    await settle();
    expect([mockSteps, mockNote.text]).toEqual([["saved", "moved"], "new words"]);
    expect(browser.selectedPath).toBeNull();
  });
  test("words that can't be saved keep it where it is, open", async () => {
    await open();
    mockNote.refuse = true;
    act(() => browser.moveToContext("note.md", "w-mac", ""));
    await settle();
    expect([moves(), rows().includes("note.md"), browser.selectedPath]).toEqual([[], true, "note.md"]);
    expect(browser.notice).not.toBeNull();
  });
  test("a refused move opens it again", async () => {
    answer.body = { ok: false, text: "not moved: the computer is asleep" };
    await open();
    act(() => browser.moveToContext("note.md", "w-mac", ""));
    await settle();
    expect([browser.selectedPath, browser.notice]).toEqual(["note.md", "The computer is asleep"]);
  });
  test("going to another note before live words are saved stops the move", async () => {
    await open();
    act(() => browser.setCollaborationOwned!("note.md", true));
    act(() => browser.moveToContext("note.md", "w-mac", ""));
    act(() => browser.deselect());
    await act(async () => { await new Promise((go) => setTimeout(go, 250)); });
    await settle();
    expect([moves(), rows().includes("note.md")]).toEqual([[], true]);
    expect(browser.notice).toContain("nothing was moved");
  });
  test("a note typed in live stays open until its room has the words", async () => {
    await open();
    act(() => browser.setCollaborationOwned!("note.md", true));
    act(() => browser.moveToContext("note.md", "w-mac", ""));
    await settle();
    expect([moves(), browser.selectedPath]).toEqual([[], "note.md"]);
    act(() => browser.setCollaborationState!({ text: "new words", etag: "c2.x", status: "saved", pending: 0 }));
    await act(async () => { await new Promise((go) => setTimeout(go, 250)); });
    await settle();
    expect([moves().length, browser.selectedPath]).toEqual([1, null]);
  });
});

test("from a computer only workspaces in the cloud are offered, on a grant for the person's own", async () => {
  await mount(async () => ({ ok: true, value: [] }));
  expect(browser.moveDestinations).toEqual([WORK]);
  act(() => browser.moveToContext("note.md", "w-work", ""));
  await settle();
  expect(moves()).toEqual([{ from: { workspaceId: "w-here", path: "note.md" }, to: { workspaceId: "w-work", path: "note.md" } }]);
  // One for a workspace they only edit reads no private notes, so their own computer would refuse them.
  expect(mockMinted).toContain("w-own");
  expect(mockMinted).not.toContain("w-work");
});

describe("what is said when it is not known, or not allowed", () => {
  const go = (mint: () => Promise<string> = async () => "g") =>
    moveAcross({ mint, workspaces: async () => [] } as never, "https://gateway.test/mcp", "w-work", { workspaceId: "a", path: "n.md" }, { workspaceId: "b", path: "n.md" }).then(() => null, (error: { data: { message: string } }) => error.data.message);
  test("each has its own words", async () => {
    answer = { status: 403, body: { error: "forbidden" } };
    expect(await go()).toBe("You can't move this there.");
    answer = { status: 503, body: { error: "storage_unavailable" } };
    expect(await go()).toContain("nothing was moved");
    answer = { status: 401, body: { error: "invalid_token" } };
    // Asked twice, the second time on a new grant, whose answer may be the one that was lost.
    expect(await go()).toContain("may have moved");
    answer = { status: 400, body: { error: "invalid_request" } };
    expect(await go()).toContain("nothing was moved");
    answer = { status: 200, body: { ok: false, text: "not moved: permission denied: this folder is not yours" } };
    expect(await go()).toBe("This folder is not yours");
    answer = { status: 502, body: null };
    expect(await go()).toContain("may have moved");
    answer = { status: 200, body: { ok: false, text: "copied, but the old one may still be there: it changed\nThe copy is at x" } };
    expect(await go()).toContain("Compare the two");
    answer = { status: 200, body: { ok: false, text: "why\nthe move could not be confirmed. The note is still at x" } };
    expect(await go()).toContain("may have moved");
    const before = sent.length;
    expect(await go(async () => { throw new Error("signed out"); })).toContain("Nothing was moved");
    expect(sent.length).toBe(before);
  });
});
