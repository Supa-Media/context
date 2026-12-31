/** @jest-environment jsdom */

/**
 * Words typed in a new note as it goes live stay on screen and reach the server (SUPA-455).
 *
 * Twice, an older copy of the note is written over the editor. Words typed since that copy go, on screen and for good,
 * and the cursor stays:
 *
 * - **First save:** the note joins its live room, which has nothing yet, so this page puts in the text as last drawn
 *   (`textForSeed`). The editor is then made to match the room (`bind` in `sharedBinding.ts`).
 * - **Second save:** live sync starts (`useCollaboration.ts`), but a key pressed before the next draw still goes to
 *   the old save path. Live sync never hears of it, and its first answer from the server is written over the editor.
 *
 * The app's own file browser, note room and editor are mounted here, against one server document. A key does not wait
 * for the page to draw, as in a browser.
 */

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { EditorView } from "@codemirror/view";
import { commitUpdate, readDocument, replaceText } from "@context/collaboration";
import type { FileBrowser } from "../features/console/files/browser";
import "./gatewayActions";
import { ConsoleGrantCache, type ConsoleGrant, type GrantRefresh } from "../features/agent/consoleGrantCache";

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
const mockIssue = jest.fn<() => Promise<ConsoleGrant>>();
let mockCache: ConsoleGrantCache;
const mockGrant = ({ workspaceId }: { workspaceId: string }, refresh: GrantRefresh = false) => mockCache.get(workspaceId, mockIssue, refresh);
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockGrant }));
jest.mock("@context/shared/src/liveTicket.cjs", () => ({
  ...jest.requireActual<Record<string, unknown>>("@context/shared/src/liveTicket.cjs"),
  fetchLiveTicket: async () => "ticket",
}));

import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { useTabs } from "../features/console/files/useTabs";
import { useNoteRoom } from "../features/console/presence/useNoteRoom";
import { isUnsaved } from "../features/console/files/editor";
import { roomPathOf } from "../features/console/files/noteEditor/trashed";
import { legacyDraftFor } from "../features/console/collaboration/legacyDraft";
import { LiveEditor } from "../features/console/files/LiveEditor.web";

const FOLDER = "1-projects";
const FIRST = `${FOLDER}/untitled-2026-11-04.md`;
const fn = (name: string) => `functions/files:${name}`;

/** The live room with one person in it: it answers a join, and asks that person to put the note's text in. */
class Room {
  static OPEN = 1;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose = null;
  onerror = null;
  constructor(url: string) {
    // The app's other live connections stay unanswered.
    if (!new URL(url).pathname.endsWith("/presence")) return;
    const durable = new URL(url).searchParams.get("collaboration") === "2";
    setTimeout(() => {
      if (this.readyState === 3) return;
      this.readyState = 1;
      this.onopen?.();
      setTimeout(() => {
        if (this.readyState === 3) return;
        beforeWelcome();
        this.onmessage?.({ data: JSON.stringify({ t: "welcome", v: durable ? 2 : 1, you: "m1", members: [{ id: "m1", name: "Test", color: "#336699", w: true, a: null, h: null }], heartbeatMs: 20_000, reconnectAfterMs: 600_000, ...(durable ? {} : { seed: true }) }) });
        joins.push({ durable, path: browser.editor.path! });
      }, joinMs() / 2);
    }, joinMs() / 2);
  }
  send() {}
  close() { this.readyState = 3; }
  addEventListener() {}
  removeEventListener() {}
}

/** The bucket, as `@context/collaboration` needs one. */
class Bucket {
  capabilities = { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true };
  objects = new Map<string, { etag: string; text: string }>();
  sequence = 0;
  async get(key: string) {
    const object = this.objects.get(key);
    return object === undefined ? null : { etag: object.etag, text: async () => object.text };
  }
  async put(key: string, value: string | Uint8Array | ArrayBuffer, options: { onlyIf?: { etagMatches?: string; absent?: boolean } } = {}) {
    const current = this.objects.get(key);
    if (options.onlyIf?.etagMatches !== undefined && current?.etag !== options.onlyIf.etagMatches) return null;
    if (options.onlyIf?.absent && current) return null;
    const etag = `e${(this.sequence += 1)}`;
    this.objects.set(key, { etag, text: typeof value === "string" ? value : new TextDecoder().decode(value) });
    return { etag };
  }
  async delete(key: string) { this.objects.delete(key); }
  async list({ prefix = "" } = {}) {
    return { objects: [...this.objects].filter(([key]) => key.startsWith(prefix)).map(([key, { etag }]) => ({ key, etag })), truncated: false };
  }
}

const access = { visibility: "private", inherited: "private", exception: false, readOnly: false } as const;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

let bucket: Bucket;
let browser: FileBrowser;
let view: EditorView;
let unmount: () => void;
/** How long the server takes over a save and over a live-sync request. */
let saveMs: () => number;
let syncMs: () => number;
/** Called as a save is about to answer. */
let onSaveAnswer: () => void;
let taken: boolean;
/** How long the live room takes to answer a join, and what happens just before it does. */
let joinMs: () => number;
let beforeWelcome: () => void;
let joins: { durable: boolean; path: string }[];

function mount() {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  function Page() {
    browser = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true });
    useTabs(browser, "w1");
    // As `BrowseScreen.tsx` passes it.
    const { presence } = useNoteRoom({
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
    if (browser.editor.path === null) return null;
    // As `NoteEditor.tsx` passes it.
    const shared = presence.collaboration;
    return createElement(LiveEditor, {
      value: browser.editor.draft,
      editable: shared?.ready !== false || shared.drafting === true,
      presence,
      onChange: shared?.onChange ?? browser.setDraft,
      onVersionedChange: shared?.onVersionedChange,
      documentRevision: shared?.revision,
      notePath: browser.editor.path,
      onSave: browser.save,
      onTitleCaret: browser.setTitleCaret,
      accessibilityLabel: "note",
    });
  }
  act(() => root.render(createElement(Page)));
  unmount = () => { act(() => root.unmount()); host.remove(); };
}

/** React took the real timer when it loaded, and draws on it; the app's own waits are on the fake one. */
const realTimeout = globalThis.setTimeout;
const drawn = () => new Promise<void>((resolve) => { realTimeout(resolve, 0); });
/** Time as a browser spends it: a key does not wait for the redraw of the one before it, and the page draws in between. */
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= 50) {
    await jest.advanceTimersByTimeAsync(Math.min(50, left));
    await drawn();
    await drawn();
  }
}
const shown = () => view.state.doc.toString();
function press(words: string) {
  for (const letter of words) {
    const at = view.state.selection.main.head;
    view.dispatch({ changes: { from: at, insert: letter }, selection: { anchor: at + 1 }, userEvent: "input.type" });
  }
}
const stored = async () => (await readDocument(bucket, browser.editor.path!)).text;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 10, 4, 22, 0, 0));
  localStorage.clear();
  bucket = new Bucket();
  saveMs = () => 300;
  syncMs = () => 300;
  onSaveAnswer = () => {};
  joinMs = () => 200;
  beforeWelcome = () => {};
  joins = [];
  taken = true;
  Object.defineProperty(globalThis, "crypto", { value: require("node:crypto").webcrypto, configurable: true });
  (globalThis as { WebSocket?: unknown }).WebSocket = Room;
  mockCache = new ConsoleGrantCache(`supa-455-${Math.random()}`);
  mockIssue.mockReset().mockImplementation(async () => ({ accessToken: "fake", expiresAt: Date.now() + 3_600_000, scopes: [] }));
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (!String(url).endsWith("/collaboration")) return { ok: false, status: 409, json: async () => ({ error: "not_object" }) } as Response;
    const body = JSON.parse(String(init?.body)) as { path: string; documentId?: string; update?: string; replacement?: { expectedEtag: string; text: string } };
    const ms = syncMs();
    await wait(ms / 2);
    const result = body.replacement !== undefined
      ? await replaceText(bucket, body.path, body.replacement)
      : body.update !== undefined
        ? await commitUpdate(bucket, body.path, { documentId: body.documentId!, update: body.update })
        : await readDocument(bucket, body.path);
    await wait(ms / 2);
    return { ok: true, status: 200, json: async () => result } as Response;
  }) as typeof fetch;
  const names = () => [...bucket.objects.keys()].filter((key) => key.startsWith(`${FOLDER}/`));
  actions[fn("notePaths")] = async () => ({ paths: [] });
  actions[fn("listFiles")] = async (args: never) => {
    const { path } = args as { path: string };
    // The folder's list has not caught up with a note made on another device.
    const entries = path === ""
      ? [{ kind: "folder", path: FOLDER, name: FOLDER, ...access }]
      : names().filter((key) => key !== FIRST || !taken).map((key) => ({ kind: "file", path: key, name: key.slice(FOLDER.length + 1), ...access }));
    return { path, folderDefault: "private", truncated: false, manifestUsable: true, entries };
  };
  actions[fn("readNote")] = async (args: never) => {
    const { path } = args as { path: string };
    const { text, etag } = await readDocument(bucket, path);
    return { path, text, etag, ...access };
  };
  actions[fn("writeNote")] = async (args: never) => {
    const { path, text, expectedEtag } = args as { path: string; text: string; expectedEtag?: string };
    const ms = saveMs();
    await wait(ms / 2);
    let etag: string;
    if (expectedEtag === undefined) {
      const made = await bucket.put(path, text, { onlyIf: { absent: true } });
      if (made === null) {
        await wait(ms / 2);
        const { ConvexError } = require("convex/values") as typeof import("convex/values");
        throw new ConvexError({ code: "CONFLICT", message: "taken" });
      }
      // A create answers with the file's own version; the note is shared from its next save on (`noteWriteRoute.js`).
      etag = made.etag;
    } else {
      // The room's own document starts from the Markdown the version names.
      await readDocument(bucket, path);
      ({ etag } = await replaceText(bucket, path, { expectedEtag, text }));
    }
    await wait(ms / 2);
    onSaveAnswer();
    return { path, etag, conflictCheck: "conditional" };
  };
});
afterEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  unmount();
  jest.useRealTimers();
});

async function openNew() {
  if (taken) bucket.objects.set(FIRST, { etag: "e0", text: "somebody else's\n" });
  mount();
  await act(async () => { await pass(10); });
  await act(async () => browser.toggleFolder(FOLDER));
  await act(async () => { await pass(10); });
  await act(async () => browser.createUntitled(FOLDER, "note"));
  await act(async () => { await pass(10); });
  view = EditorView.findFromDOM(document.querySelector(".cm-editor") as HTMLElement)!;
  view.dispatch({ selection: { anchor: shown().length }, userEvent: "select.pointer" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
}

describe.each([["its name is taken", true], ["its name is free", false]])("a new note, when %s", (_, isTaken) => {
  test("keeps the words typed just as the live room answers", async () => {
    taken = isTaken;
    await openNew();
    press("one two");
    // The room answers before the page has drawn these.
    beforeWelcome = () => press(" three four");
    for (let n = 0; n < 60 && joins.length === 0; n += 1) await pass(100);
    beforeWelcome = () => {};
    expect(joins[0]).toEqual({ durable: true, path: isTaken ? FIRST.replace(".md", "-2.md") : FIRST });
    await pass(1_000);
    press(" five");
    await pass(5_000);
    expect(shown()).toMatch(/one two three four five$/);
    expect(view.state.selection.main.head).toBe(shown().length);
    expect(await stored()).toBe(shown());
  }, 30_000);

  test("keeps the words typed just as the typed save lands and live sync takes over", async () => {
    taken = isTaken;
    await openNew();
    press("one two");
    let landed = false;
    let typed = false;
    onSaveAnswer = () => {
      landed = true;
      // Typed just as the save that gives the note its shared version answers.
      if (!typed) {
        typed = true;
        press(" three four");
      }
    };
    for (let n = 0; n < 900 && !landed; n += 1) {
      await jest.advanceTimersByTimeAsync(10);
      if (!landed) await drawn();
    }
    expect(landed).toBe(true);
    onSaveAnswer = () => {};
    // Live sync has started, and the page has not been drawn with it.
    await drawn();
    await pass(2_000);
    press(" five");
    await pass(5_000);
    expect(joins.some((one) => one.durable)).toBe(true);
    expect(shown()).toMatch(/one two three four five$/);
    expect(await stored()).toBe(shown());
  }, 30_000);
});
