/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { FileBrowser } from "../features/console/files/browser";
import type { FolderListing } from "../features/console/files/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * WHICH CONTEXTS THE CONSOLE OFFERS AS A DESTINATION, AND WHAT PRESSING MOVE
 * SENDS.
 *
 * The dialog draws whatever `moveDestinations` holds and asks nothing else, so
 * this list is the whole of the client-side gate — and it has to agree with the
 * server's rule in `functions/contextMoves.ts`, which is two halves:
 *
 *  - **`owner` on the context it is leaving.** Moving something out removes it
 *    from everybody who could read it there. An `editor` invited to help with
 *    one project does not get to make that call, and offering them the control
 *    would be offering a press that is always refused.
 *  - **`editor` or better on the one it is going to**, which the console
 *    applies where the list of contexts lives (`useLiveConsoleData`) — so what
 *    is asserted here is that this hook does not *widen* what it was handed.
 *
 * Plus the one thing that is this hook's alone: **this context is never in its
 * own destination list.** The server refuses a same-context move outright,
 * because `files.moveEntry` does that and also rewrites every link, so an offer
 * of it here would be a slower move that silently breaks references.
 */

const actions: Record<string, (args: never) => Promise<unknown>> = {};
const bound: Record<string, (args: never) => Promise<unknown>> = {};
const calls: { name: string; args: unknown }[] = [];
/** `mock`-prefixed so `jest.mock`'s factory may reach it — see its guard. */
const mockQueried: { name: string; args: unknown }[] = [];
/** What the console's subscription to its moves answers with. */
let mockMoves: unknown[] | undefined;

jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    bound[name] ??= (args: never) => {
      calls.push({ name, args });
      return actions[name]!(args);
    };
    return bound[name];
  };
  return {
    useQueries: () => ({}),
    useConvex: () => ({ query: async () => null }),
    useAction: record,
    useMutation: record,
    useQuery: (ref: never, args: unknown) => {
      const name = getFunctionName(ref);
      mockQueried.push({ name, args });
      return name === "functions/contextMoves:listContextMoves" && args !== "skip" ? mockMoves : undefined;
    },
  };
});

import { useFileBrowser } from "../features/console/files/useFileBrowser";

const HERE = "w-here";
const WORK = { id: "w-work", label: "@work", displayName: "Work" };
const SELF = { id: HERE, label: "@here", displayName: "Here" };

const ROOT: FolderListing = {
  path: "",
  folderDefault: "private",
  entries: [
    {
      kind: "file",
      path: "note.md",
      name: "note.md",
      visibility: "private",
      inherited: "private",
      exception: false,
      readOnly: false,
    },
  ],
  truncated: false,
  manifestUsable: true,
};

function name(module: string, fn: string): string {
  return `functions/${module}:${fn}`;
}

let browser: FileBrowser;
let unmount: () => void;
/** Another turn of the subscription. */
let render: () => void;

function mount(options: {
  isOwner?: boolean;
  destinations?: readonly { id: string; label: string; displayName: string }[];
}): void {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  function Probe() {
    browser = useFileBrowser({
      workspaceId: HERE,
      canEdit: true,
      tier: "private",
      ...options,
    });
    return null;
  }
  render = () => act(() => root.render(createElement(Probe)));
  render();
  unmount = () => {
    act(() => root.unmount());
    container.remove();
  };
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
  });
}

beforeEach(() => {
  calls.length = 0;
  mockQueried.length = 0;
  mockMoves = undefined;
  window.localStorage.clear();
  actions[name("files", "listFiles")] = async () => ROOT;
  actions[name("files", "notePaths")] = async () => ({ kind: "notePaths", paths: [] });
  actions[name("contextMoves", "startContextMove")] = async () => ({ moveId: "mv1" });
});

afterEach(() => {
  unmount?.();
});

describe("the contexts offered as a destination", () => {
  test("an owner is offered the ones they were handed", async () => {
    mount({ isOwner: true, destinations: [WORK] });
    await settle();
    expect(browser.moveDestinations).toEqual([WORK]);
  });

  test("an editor of this context is offered none", async () => {
    // Not a disabled control and not a refusal after the press: the row of
    // contexts simply is not drawn. Same rule as every other owner-only control
    // in this console — see the header of `menu.ts`.
    mount({ isOwner: false, destinations: [WORK] });
    await settle();
    expect(browser.moveDestinations).toEqual([]);
  });

  test("this context is not one of its own destinations", async () => {
    mount({ isOwner: true, destinations: [SELF, WORK] });
    await settle();
    expect(browser.moveDestinations).toEqual([WORK]);
  });

  test("an owner with nowhere to send anything is offered nothing", async () => {
    mount({ isOwner: true });
    await settle();
    expect(browser.moveDestinations).toEqual([]);
  });
});

describe("starting one", () => {
  test("it sends both ends, with the note's own name at the far end", async () => {
    mount({ isOwner: true, destinations: [WORK] });
    await settle();

    act(() => browser.moveToContext("1-projects/note.md", "w-work", "clients"));
    await settle();

    expect(calls.filter((call) => call.name === name("contextMoves", "startContextMove"))).toEqual([
      {
        name: name("contextMoves", "startContextMove"),
        args: {
          sourceWorkspaceId: HERE,
          from: "1-projects/note.md",
          destinationWorkspaceId: "w-work",
          to: "clients/note.md",
        },
      },
    ]);
  });

  test("a destination that was not offered is refused here, not sent", async () => {
    mount({ isOwner: false, destinations: [WORK] });
    await settle();

    act(() => browser.moveToContext("note.md", "w-work", "clients"));
    await settle();

    /*
      The server refuses this too — an editor is not an owner — and that is the
      guard that matters. This is the second one, and it is worth having
      because the failure it prevents is silent: a caller that reached the
      action with a context the console never offered would be a control
      appearing somewhere nobody audited, and the only sign of it would be a
      refusal a person cannot explain.
    */
    expect(calls.some((call) => call.name === name("contextMoves", "startContextMove"))).toBe(
      false,
    );
    expect(browser.notice).toContain("a context you can write to");
  });

  test("the folders of another context are read from that context, one level at a time", async () => {
    mount({ isOwner: true, destinations: [WORK] });
    await settle();
    const CLIENTS: FolderListing = {
      path: "clients",
      folderDefault: "private",
      entries: [
        { kind: "folder", path: "clients/acme", name: "acme", visibility: "private", inherited: "private", exception: false, readOnly: false },
        { kind: "file", path: "clients/list.md", name: "list.md", visibility: "private", inherited: "private", exception: false, readOnly: false },
      ],
      truncated: true,
      manifestUsable: true,
    };
    actions[name("files", "listFiles")] = async () => CLIENTS;
    calls.length = 0;

    const answer = await browser.destinationFolders("w-work", "clients");

    // Folders only — a note is not somewhere to move into — and a listing cut
    // short says so rather than reading as the whole folder.
    expect(answer).toEqual({ folders: ["clients/acme"], truncated: true });
    // That one folder, in that context: never the whole-bucket walk, which is
    // what kept the dialog on "Reading its folders…".
    expect(calls).toEqual([
      { name: name("files", "listFiles"), args: { workspaceId: "w-work", path: "clients" } },
    ]);
  });
});

/** Sayo, 2026-12-14: the note stood in the tree for as long as the move took, under "Moving X to @v2l…". */
describe("the row it was started on", () => {
  const rows = () => (browser.listings[""]?.entries ?? []).map((entry) => entry.path);
  const row = (over: Record<string, unknown>) => ({
    moveId: "mv1", from: "note.md", to: "clients/note.md", destinationWorkspaceId: "w-work",
    status: "moving", movedObjects: 0, skipped: [], updatedAt: Date.now(), ...over,
  });
  const start = async () => {
    mount({ isOwner: true, destinations: [WORK] });
    await settle();
    expect(rows()).toEqual(["note.md"]);
    act(() => browser.moveToContext("note.md", "w-work", "clients"));
  };

  test("leaves the tree on the press, says nothing, and stays gone when the move lands", async () => {
    await start();
    expect(rows()).toEqual([]);
    await settle();
    mockMoves = [row({})];
    render();
    await settle();
    // Its folder was listed again with the note still in it, because the move is still running.
    expect(rows()).toEqual([]);
    expect([browser.notice, browser.toasts]).toEqual([null, []]);

    actions[name("files", "listFiles")] = async () => ({ ...ROOT, entries: [] });
    mockMoves = [row({ status: "complete", movedObjects: 1 })];
    render();
    await settle();
    expect(rows()).toEqual([]);
    expect(browser.notice).toBeNull();
  });

  /** Found on a preview, where a move took twenty seconds: the renamed note vanished under the row that was leaving. */
  test("keeps its name until it has gone, so nothing renamed to it is hidden", async () => {
    const other = { ...ROOT.entries[0]!, path: "copy.md", name: "copy.md" };
    actions[name("files", "listFiles")] = async () => ({ ...ROOT, entries: [...ROOT.entries, other] });
    mount({ isOwner: true, destinations: [WORK] });
    await settle();
    act(() => browser.moveToContext("note.md", "w-work", "clients"));
    await settle();
    act(() => browser.rename("copy.md", "note.md"));
    await settle();
    expect(rows()).toEqual(["copy.md"]);
    expect(browser.notice).toBe("note is still being moved away. Try again when it finishes.");
    expect(calls.some((call) => call.name === name("files", "moveEntry"))).toBe(false);
  });

  test("comes back when the move fails, or never started", async () => {
    await start();
    await settle();
    mockMoves = [row({ status: "failed", error: "Storage did not answer." })];
    render();
    await settle();
    expect(rows()).toEqual(["note.md"]);
    unmount();

    mockMoves = undefined;
    actions[name("contextMoves", "startContextMove")] = async () => { throw new Error("offline"); };
    await start();
    await settle();
    expect(rows()).toEqual(["note.md"]);
    expect(browser.notice).not.toBeNull();
  });
});

describe("a move this console did not just start", () => {
  const row = (over: Record<string, unknown>) => ({
    moveId: "mv1", from: "note.md", to: "clients/note.md", destinationWorkspaceId: "w-work",
    status: "moving", movedObjects: 0, skipped: [], updatedAt: Date.now(), ...over,
  });
  const rows = () => (browser.listings[""]?.entries ?? []).map((entry) => entry.path);
  const turn = async (moves: unknown[]) => { mockMoves = moves; render(); await settle(); };

  test("keeps its row off the tree when the page is opened while it runs", async () => {
    mockMoves = [row({})];
    mount({ isOwner: true, destinations: [WORK] });
    await settle();
    expect(rows()).toEqual([]);
    await turn([row({ status: "failed" })]);
    expect(rows()).toEqual(["note.md"]);
  });

  /** Killed mid-pass, a move is never marked failed, and a note still here would read as deleted. */
  test("gives the row back once the server has gone quiet about it", async () => {
    mockMoves = [row({ updatedAt: Date.now() - 16 * 60_000 })];
    mount({ isOwner: true, destinations: [WORK] });
    await settle();
    expect(rows()).toEqual(["note.md"]);
    unmount();

    // And without another word from it, on a page that was open all along.
    mockMoves = [row({ updatedAt: Date.now() - 15 * 60_000 + 60 })];
    mount({ isOwner: true, destinations: [WORK] });
    await settle();
    expect(rows()).toEqual([]);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 90)); });
    expect(rows()).toEqual(["note.md"]);
  });

  /** The notice goes on Try again, so the row leaving is all that says it is under way. */
  test("takes the row again on Try again, and lists the folder once it lands", async () => {
    mockMoves = [row({ status: "failed" })];
    mount({ isOwner: true, destinations: [WORK] });
    await settle();
    expect(rows()).toEqual(["note.md"]);

    await turn([row({})]);
    expect(rows()).toEqual([]);

    actions[name("files", "listFiles")] = async () => ({ ...ROOT, entries: [] });
    calls.length = 0;
    await turn([row({ status: "complete", movedObjects: 1 })]);
    expect(calls.some((call) => call.name === name("files", "listFiles"))).toBe(true);
    expect(rows()).toEqual([]);
  });

  test("is drawn once when the subscription hears of it before the press is answered", async () => {
    let answer!: (value: unknown) => void;
    actions[name("contextMoves", "startContextMove")] = () => new Promise((resolve) => { answer = resolve; });
    mount({ isOwner: true, destinations: [WORK] });
    await settle();
    act(() => browser.moveToContext("note.md", "w-work", "clients"));
    await turn([row({})]);
    answer({ moveId: "mv1" });
    await settle();
    expect(rows()).toEqual([]);
    // One failure puts it back: nothing of the press is left holding it off.
    await turn([row({ status: "failed" })]);
    expect(rows()).toEqual(["note.md"]);
  });
});

describe("copying a link", () => {
  const link = { kind: "share", url: "https://context.example/s/x" } as const;
  const clipboard = (writeText: (text: string) => Promise<void>) =>
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });

  /** Sayo, 2026-12-15: "Link copied." stood above the note until it was dismissed. */
  test("says nothing when it worked, and hands over the link when the clipboard refused", async () => {
    mount({ isOwner: true });
    await settle();
    const written: string[] = [];
    clipboard(async (text) => void written.push(text));
    await act(async () => expect(await browser.copyShareLink(link)).toEqual({ ok: true, message: null }));
    expect(written).toEqual([link.url]);
    expect([browser.notice, browser.toasts]).toEqual([null, []]);

    clipboard(async () => { throw new Error("NotAllowedError"); });
    await act(async () => {
      const refused = await browser.copyShareLink(link);
      expect(refused.ok).toBe(false);
      expect(refused.message).toContain(link.url);
    });
  });
});

describe("watching them", () => {
  test("only an owner subscribes, because only an owner may", async () => {
    mount({ isOwner: false, destinations: [WORK] });
    await settle();
    const asEditor = mockQueried.filter(
      (call) => call.name === name("contextMoves", "listContextMoves"),
    );
    // `"skip"` rather than absent: the hook is called unconditionally, as hooks
    // must be, and refuses to ask. A query that would be refused is a permanent
    // error on every paint.
    expect(asEditor.every((call) => call.args === "skip")).toBe(true);

    unmount();
    mount({ isOwner: true, destinations: [WORK] });
    await settle();
    expect(
      mockQueried.some(
        (call) =>
          call.name === name("contextMoves", "listContextMoves") &&
          JSON.stringify(call.args) === JSON.stringify({ workspaceId: HERE }),
      ),
    ).toBe(true);
  });
});

/**
 * THE PRESS THAT HAS TO OUTLIVE THE PROCESS.
 *
 * A finished move stays listable for a day, so the console asks for it again
 * on every launch. Dismissal used to live in `BrowsePane`'s own `useState`,
 * which made that Dismiss button a control that worked until the app was
 * closed — "Moved 1 note to @supa." every morning for a day. The answer has
 * to reach the row, and this is the wire that carries it.
 */
describe("dismissing a finished one", () => {
  test("the answer goes to the row rather than staying on the device", async () => {
    actions[name("contextMoves", "dismissContextMove")] = async () => ({ dismissed: true });
    mount({ isOwner: true, destinations: [WORK] });
    await settle();

    act(() => browser.dismissContextMove("mv1"));
    await settle();

    expect(
      calls.filter((call) => call.name === name("contextMoves", "dismissContextMove")),
    ).toEqual([
      { name: name("contextMoves", "dismissContextMove"), args: { moveId: "mv1" } },
    ]);
  });

  test("a write that fails costs the line once more, not an error over it", async () => {
    actions[name("contextMoves", "dismissContextMove")] = async () => {
      throw new Error("offline");
    };
    mount({ isOwner: true, destinations: [WORK] });
    await settle();

    act(() => browser.dismissContextMove("mv1"));
    await settle();

    // An error banner raised over a dismissal is the notice again, wearing a
    // worse hat. The pane has already hidden the line from its own state;
    // what a lost write costs is seeing it on the next launch.
    expect(browser.notice).toBe(null);
  });
});
