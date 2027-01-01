/** @jest-environment jsdom */

/**
 * Typing in a new note as the connection returns (SUPA-485, context#2059).
 *
 * Reported by the typing-ux check at 76527ceb: open a new note, go offline, type its title and words, reconnect
 * while typing continues. The editor went read-only and lost focus mid-word: contenteditable became false
 * (aria-readonly true), the saved text stopped mid-word, and the words typed after were dropped.
 *
 * The note is created when its queued first save drains. The create answers with the raw bucket version, the
 * canonical reread answers with the `c2.` version, and the editor joins live sync while the person is still typing.
 * The note must stay editable and keep every word through that handoff.
 */

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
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
  return { useAction: record, useMutation: record, useQuery: () => undefined, useQueries: () => ({}), useConvex: () => ({ query: async (ref: never) => getFunctionName(ref).endsWith(":listMyWorkspaces") ? [{ workspaceId: "w1", slug: "w1" }] : null }) };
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
const fn = (name: string) => `functions/files:${name}`;

/** The live room with one person in it. */
class Room {
  static OPEN = 1;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose = null;
  onerror = null;
  constructor(url: string) {
    if (!new URL(url).pathname.endsWith("/presence")) return;
    const durable = new URL(url).searchParams.get("collaboration") === "2";
    setTimeout(() => {
      if (this.readyState === 3) return;
      this.readyState = 1;
      this.onopen?.();
      setTimeout(() => {
        if (this.readyState === 3) return;
        this.onmessage?.({ data: JSON.stringify({ t: "welcome", v: durable ? 2 : 1, you: "m1", members: [{ id: "m1", name: "Test", color: "#336699", w: true, a: null, h: null }], heartbeatMs: 20_000, reconnectAfterMs: 600_000, ...(durable ? {} : { seed: true }) }) });
        joins.push({ durable, path: browser.editor.path! });
      }, 50);
    }, 50);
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
let saveMs: () => number;
let syncMs: () => number;
let joins: { durable: boolean; path: string }[];
/** Every value `editable` took on a render, and the editor's DOM while rendered. */
let editableLog: boolean[];
let contentLog: { attr: string | null; readonly: string | null }[];
let online = true;
/** When set, the server adds a date property to the note before the canonical reread (a server/peer edit). */
let stampNextRead = false;

function setOnline(value: boolean): void {
  online = value;
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
  act(() => { window.dispatchEvent(new Event(value ? "online" : "offline")); });
}

function mount() {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  function Page() {
    browser = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true });
    useTabs(browser, "w1");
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
    const shared = presence.collaboration;
    const editable = shared?.ready !== false || shared?.drafting === true;
    editableLog.push(editable);
    const dom = view?.contentDOM;
    if (dom !== undefined) contentLog.push({ attr: dom.getAttribute("contenteditable"), readonly: dom.getAttribute("aria-readonly") });
    if (browser.editor.path === null) return null;
    return createElement(LiveEditor, {
      value: browser.editor.draft,
      editable,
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

const realTimeout = globalThis.setTimeout;
const drawn = () => new Promise<void>((resolve) => { realTimeout(resolve, 0); });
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
  window.localStorage.clear();
  online = true;
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
  bucket = new Bucket();
  saveMs = () => 300;
  syncMs = () => 300;
  joins = [];
  stampNextRead = false;
  editableLog = [];
  contentLog = [];
  Object.defineProperty(globalThis, "crypto", { value: require("node:crypto").webcrypto, configurable: true });
  (globalThis as { WebSocket?: unknown }).WebSocket = Room;
  mockCache = new ConsoleGrantCache(`supa-485-reconnect-${Math.random()}`);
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
    const entries = path === ""
      ? [{ kind: "folder", path: FOLDER, name: FOLDER, ...access }]
      : names().map((key) => ({ kind: "file", path: key, name: key.slice(FOLDER.length + 1), ...access }));
    return { path, folderDefault: "private", truncated: false, manifestUsable: true, entries };
  };
  actions[fn("readNote")] = async (args: never) => {
    const { path } = args as { path: string };
    let read = await readDocument(bucket, path);
    if (stampNextRead) {
      stampNextRead = false;
      // The note gains its date property on the server before the canonical reread answers (a collaboration edit).
      await replaceText(bucket, path, { expectedEtag: read.etag, text: `---\ncreated: 2026-11-04\n---\n${read.text}` });
      read = await readDocument(bucket, path);
    }
    return { path, text: read.text, etag: read.etag, ...access };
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
      etag = made.etag;
    } else {
      await readDocument(bucket, path);
      ({ etag } = await replaceText(bucket, path, { expectedEtag, text }));
    }
    await wait(ms / 2);
    return { path, etag, conflictCheck: "conditional" };
  };
});
afterEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  unmount();
  jest.useRealTimers();
});

async function reconnectWhileTyping(stamp: boolean) {
  stampNextRead = stamp;
  mount();
  await act(async () => { await pass(10); });
  await act(async () => browser.toggleFolder(FOLDER));
  await act(async () => { await pass(10); });
  await act(async () => browser.createUntitled(FOLDER, "note"));
  await act(async () => { await pass(10); });
  view = EditorView.findFromDOM(document.querySelector(".cm-editor") as HTMLElement)!;
  view.dispatch({ selection: { anchor: shown().length }, userEvent: "select.pointer" });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;

  // Offline: the title and words are typed before the note has ever been stored.
  setOnline(false);
  press("# Trip\n\nw001 w002");
  await pass(2_500);
  expect(browser.editor.status).toBe("queued");

  // The connection returns while typing carries on, across the create answer, the canonical reread and live sync.
  setOnline(true);
  press(" w003");
  await pass(150);
  press(" w004");
  await pass(150);
  press(" w005");
  await pass(150);
  press(" w006");
  await pass(150);
  press(" w007");
  await pass(5_000);
  press(" w008");
  await pass(2_000);

  expect(editableLog).not.toContain(false);
  expect(contentLog.filter((one) => one.attr === "false" || one.readonly === "true")).toEqual([]);
  expect(shown()).toContain("w001 w002 w003 w004 w005 w006 w007 w008");
  expect(await stored()).toContain("w001 w002 w003 w004 w005 w006 w007 w008");
  expect(view.state.selection.main.head).toBe(shown().length);
  expect(joins.some((one) => one.durable)).toBe(true);
}

test("a new note made offline stays editable and keeps every word as the connection returns", async () => {
  await reconnectWhileTyping(false);
}, 30_000);

test("and stays editable when the note changes on the server before the canonical reread answers", async () => {
  await reconnectWhileTyping(true);
  expect(await stored()).toContain("created: 2026-11-04");
}, 30_000);
