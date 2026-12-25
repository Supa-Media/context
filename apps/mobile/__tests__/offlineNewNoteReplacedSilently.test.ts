/** @jest-environment jsdom */

/**
 * **"When i create a new note and i start typing to add a title it adds the
 * 'untitled-x-x' despite me creating the title already"** (Dev2, 2026-11-05).
 *
 * The folder had not finished loading when the note opened, so its untitled
 * name was one the bucket already had; the first save was refused and the
 * note moved to the next name (`UnsentCreate.retarget`). That used to rewrite
 * the note's heading when it still began with the old name, select the title
 * again over what had been typed, and forget the title had been typed here, so
 * the note never took its title as its name.
 *
 * SABOTAGE: dropping `retargeted` from `useLinkedTitle` fails both tests (the
 * note stays `untitled-…-2`, and its title is selected again).
 *
 * Mounted as `renameCollabFreeze.test.ts` mounts the console: the file
 * browser, its tabs and the note room.
 */

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import * as Y from "yjs";
import type { FileBrowser } from "../features/console/files/browser";
import { ConsoleGrantCache, type ConsoleGrant, type GrantRefresh } from "../features/agent/consoleGrantCache";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions: Record<string, (args: never) => Promise<unknown>> = {};
const bound: Record<string, (args: never) => Promise<unknown>> = {};
/** How long the device takes to read its own queue at start. A browser reads it from disk; here it would be instant. */
let mockQueueReadMs = 0;
const SELECT_AT = 20;
jest.mock("../features/offline/cache", () => {
  const real = jest.requireActual<typeof import("../features/offline/cache")>("../features/offline/cache");
  return { ...real, getOutbox: async (...args: Parameters<typeof real.getOutbox>) => {
    if (mockQueueReadMs > 0) await new Promise((r) => setTimeout(r, mockQueueReadMs));
    return real.getOutbox(...args);
  } };
});
jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const record = (ref: never) => {
    const name = getFunctionName(ref);
    bound[name] ??= (args: never) => actions[name]!(args);
    return bound[name];
  };
  return { useAction: record, useMutation: record, useQuery: () => undefined, useQueries: () => ({}), useConvex: () => ({ query: async () => null }) };
});
const mockIssue = jest.fn<() => Promise<ConsoleGrant>>();
let mockCache: ConsoleGrantCache;
const mockGrant = ({ workspaceId }: { workspaceId: string }, refresh: GrantRefresh = false) =>
  mockCache.get(workspaceId, mockIssue, refresh);
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockGrant }));
// The socket's one-use ticket is the gateway's; here it is the token, marked, so a room that is asked for is seen.
jest.mock("@context/shared/src/liveTicket.cjs", () => ({
  ...jest.requireActual<Record<string, unknown>>("@context/shared/src/liveTicket.cjs"),
  fetchLiveTicket: async ({ token }: { token: string }) => `ticket-${token}`,
}));

import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { useTabs } from "../features/console/files/useTabs";
import { useNoteRoom } from "../features/console/presence/useNoteRoom";
import { isUnsaved } from "../features/console/files/editor";
import { roomPathOf } from "../features/console/files/noteEditor/trashed";
import { legacyDraftFor } from "../features/console/collaboration/legacyDraft";

const FOLDER = "1-projects";
const FROM = `${FOLDER}/untitled-2026-11-04.md`;
const fn = (name: string) => `functions/files:${name}`;

/** The note's document, for the room the harness mounts; nothing here shares the note. */
let server: { doc: Y.Doc; revision: number; path: string; shared: boolean; delayMs: number };

let browser: FileBrowser;
let room: ReturnType<typeof useNoteRoom>;
/** Whether the note took typing, on every render: a freeze between two checks cannot hide. */
let typable: { path: string | null; typable: boolean }[];

/** The notes whose live room was asked for, in order. */
let joined: string[] = [];
/** A presence socket that never opens: this is about the durable controller. */
class QuietSocket {
  static OPEN = 1;
  constructor(url: string) {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/presence")) joined.push(searchParams.get("note")!);
  }
  readyState = 0;
  onopen = null;
  onclose = null;
  onmessage = null;
  onerror = null;
  send() {}
  close() {}
  addEventListener() {}
  removeEventListener() {}
}

function mount() {
  const root = createRoot(document.createElement("div"), { onUncaughtError: () => {}, onCaughtError: () => {} });
  function Probe() {
    browser = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true });
    useTabs(browser, "w1");
    // As `app/(app)/(workspace)/console/[slug]/index.tsx` passes it.
    room = useNoteRoom({
      workspaceId: "w1",
      endpoint: "https://gateway.example/mcp",
      notePath: roomPathOf(browser),
      conflicted: browser.editor.status === "conflict",
      unsaved: isUnsaved(browser.editor),
      textForSeed: () => browser.editor.draft,
      etagForSeed: () => browser.editor.etag,
      legacyDraft: () => legacyDraftFor(browser.editor),
      onExternalWrite: browser.onExternalWrite,
      onSaved: browser.onSaved,
      durable: browser.editor.etag?.startsWith("c2.") === true,
      canEdit: true,
      scope: "private",
      onCollaborationOwned: browser.setCollaborationOwned,
      renamed: browser.renamed,
      onCollaborationText: browser.setCollaborationDraft,
      onCollaborationState: browser.setCollaborationState,
    });
    // `durableReady` in `NoteEditor.tsx`.
    const shared = room.presence.collaboration;
    typable.push({ path: browser.editor.path, typable: shared === undefined || shared.ready !== false || shared.drafting === true });
    return null;
  }
  act(() => root.render(createElement(Probe)));
  return () => act(() => root.unmount());
}

async function settle(ms = 0) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

/** What the editor's own keystroke does: the shared document's when there is one, the draft's otherwise. */
async function type(text: string) {
  await act(async () => {
    const shared = room.presence.collaboration;
    if (shared !== undefined) shared.onChange(text);
    else browser.setDraft(text);
  });
}


const OLD = "# \n\nold1 old2 old3\n";
const MINE = "# \n\nnew1 new2 new3\n";
let online = true;
async function setOnline(value: boolean) {
  online = value;
  Object.defineProperty(window.navigator, "onLine", { get: () => online, configurable: true });
  await act(async () => { window.dispatchEvent(new Event(value ? "online" : "offline")); });
}

/**
 * SUPA-457. Red on main at 200 ms: the note is read before the device's queue is, so the waiting create is restored
 * onto the other note's version (`restore.ts` drops `baseEtag: null`; `legacyDraft.ts` falls back to `etag`) and
 * live sync replaces that note with it, asking nobody.
 */
describe("a note made with no signal whose name is taken, opened again as the app starts", () => {
  let unmount: () => void;
  const files = new Map<string, { text: string; etag: string }>();
  let replacements: { path: string; expectedEtag: string; text: string }[];
  let creates: number;
  const etagNow = () => files.get(FROM)?.etag;
  beforeEach(async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 10, 4, 22, 0, 0));
    mockQueueReadMs = 0;
    localStorage.clear();
    typable = []; joined = []; files.clear(); replacements = []; creates = 0;
    (globalThis as { WebSocket?: unknown }).WebSocket = QuietSocket;
    mockCache = new ConsoleGrantCache(`probe-${Math.random()}`);
    mockIssue.mockReset().mockImplementation(async () => ({ accessToken: "grant", expiresAt: Date.now() + 3_600_000, scopes: [] }));
    server = { doc: new Y.Doc(), revision: 1, path: FROM, shared: false, delayMs: 0 };
    server.doc.getText("note").insert(0, OLD);
    const { ConvexError } = require("convex/values");
    /** The gateway: a replacement is checked against the version it names, as the real one is. */
    globalThis.fetch = (async (url: string, init?: { body?: string }) => {
      if (!String(url).endsWith("/collaboration")) return { ok: false, status: 404, json: async () => ({ error: "not_found" }) } as Response;
      const body = JSON.parse(init?.body ?? "{}") as { path: string; replacement?: { expectedEtag: string; text: string } };
      if (body.replacement !== undefined) {
        replacements.push({ path: body.path, ...body.replacement });
        if (body.replacement.expectedEtag !== etagNow()) return { ok: false, status: 409, json: async () => ({ error: "conflict" }) } as Response;
        server.revision += 1;
        const t = server.doc.getText("note"); t.delete(0, t.length); t.insert(0, body.replacement.text);
        files.set(FROM, { text: body.replacement.text, etag: `c2.doc-1.r-${server.revision}` });
      }
      const update = Buffer.from(Y.encodeStateAsUpdate(server.doc)).toString("base64");
      return { ok: true, status: 200, json: async () => ({ documentId: "doc-1", etag: etagNow(), text: files.get(FROM)!.text, update, revision: `r-${server.revision}`, applied: true }) } as unknown as Response;
    }) as unknown as typeof fetch;
    actions[fn("listFiles")] = async (args: never) => {
      const { path } = args as { path: string };
      const row = (key: string, kind: "file" | "folder") => ({ kind, path: key, name: key.split("/").pop()!, visibility: "private" as const, inherited: "private" as const, exception: false, readOnly: false });
      return { path, folderDefault: "private", truncated: false, manifestUsable: true, entries: path === "" ? [row(FOLDER, "folder")] : [...files.keys()].map((k) => row(k, "file")) };
    };
    actions[fn("readNote")] = async (args: never) => {
      const { path } = args as { path: string };
      const found = files.get(path);
      if (found === undefined) throw new ConvexError({ code: "FILE_NOT_FOUND", message: "gone" });
      return { path, ...found, visibility: "private", inherited: "private", exception: false, readOnly: false };
    };
    actions[fn("writeNote")] = async (args: never) => {
      const { path, expectedEtag, text } = args as { path: string; text: string; expectedEtag?: string };
      creates += 1;
      await new Promise((r) => setTimeout(r, 1500)); // an ordinary answer, a moment after the note opens
      if (expectedEtag !== files.get(path)?.etag) throw new ConvexError({ code: "CONFLICT", message: "taken", currentEtag: files.get(path)?.etag });
      files.set(path, { text, etag: "c2.doc-1.r-w" });
      return { path, etag: "c2.doc-1.r-w", conflictCheck: "conditional" };
    };
    await setOnline(true);
    unmount = mount();
    // The device lists the folder, loses its signal, and makes a note.
    await settle(10);
    await act(async () => browser.toggleFolder(FOLDER));
    await settle(3000);
    await setOnline(false);
    await settle(50);
    await act(async () => browser.createUntitled(FOLDER, "note"));
    await settle(10);
    expect(browser.editor.path).toBe(FROM);
    await act(async () => { browser.setDraft(MINE); });
    await settle(3000);
    await act(async () => { browser.save(); });
    await settle(3000);
    expect(browser.editor.status).toBe("queued");
    unmount();
    // Another device made its first untitled note of the day meanwhile.
    files.set(FROM, { text: OLD, etag: "c2.doc-1.r-1" });
    await setOnline(true);
  });
  afterEach(() => { unmount(); jest.useRealTimers(); });

  for (const ms of [0, 200]) test(`queue read in ${ms} ms: the other note is not replaced before anybody is asked`, async () => {
    const read = actions[fn("readNote")]!;
    actions[fn("readNote")] = async (args: never) => { await new Promise((r) => setTimeout(r, 400)); return read(args); };
    mockQueueReadMs = ms;
    unmount = mount();
    await settle(SELECT_AT);
    await act(async () => { browser.select(FROM); });
    await settle(8000);
    expect(replacements).toEqual([]);
    expect(files.get(FROM)!.text).toBe(OLD);
  });

  test("started again after the refusal: nothing is written", async () => {
    unmount = mount();
    await settle(6000);
    unmount();
    mockQueueReadMs = 200;
    unmount = mount();
    await settle(SELECT_AT);
    await act(async () => { browser.select(FROM); });
    await settle(6000);
    expect(files.get(FROM)!.text).toBe(OLD);
    expect(replacements).toEqual([]);
  });
});
