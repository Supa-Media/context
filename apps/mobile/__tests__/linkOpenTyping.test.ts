/**
 * @jest-environment jsdom
 */

/**
 * SUPA-392: keys typed while a note opened from a link is connecting are kept.
 *
 * A note whose version is a `c2.` shared one opens in durable mode. While the
 * first shared-document read is in flight the editor was made read-only, so
 * every key was refused silently. Behind `notes.keep-early-typing` the note
 * takes typing at once and the durable controller keeps it as a draft against
 * the version it opened with. Off by default.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

let mockFlags: string[] = [];
let mockFlagListeners: (() => void)[] = [];
jest.mock("../features/agent/useConsoleGrant", () => {
  const grant = async () => "grant";
  return { useConsoleGrant: () => grant };
});
jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const flagsRef = "functions/featureFlags:myFlags";
  const client = {
    query: async () => null,
    watchQuery: (ref: never) => {
      const name = getFunctionName(ref);
      return {
        localQueryResult: () => (name === flagsRef ? mockFlags : undefined),
        onUpdate: (listener: () => void) => {
          if (name !== flagsRef) return () => {};
          mockFlagListeners.push(listener);
          return () => { mockFlagListeners = mockFlagListeners.filter((one) => one !== listener); };
        },
      };
    },
  };
  return {
    useAction: () => () => {},
    useMutation: () => () => {},
    useQuery: (ref: never) => (getFunctionName(ref) === flagsRef ? mockFlags : undefined),
    useQueries: () => ({}),
    useConvex: () => client,
  };
});

import { act, createElement, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { readDocument, replaceText } from "@context/collaboration";
import { memoryStore } from "../features/offline/memory";
import { scopedKeyFor } from "../features/offline/keys";
import { createSharedDoc } from "../features/console/presence/sharedDoc";
import { DurableCollaborationController, type CollaborationResponse } from "../features/console/collaboration/durable";
import { KEEP_EARLY_TYPING_FLAG } from "../features/console/collaboration/earlyTyping";
import { useCollaboration, type UseCollaborationOptions } from "../features/console/collaboration/useCollaboration";
import type { DurableCollaboration } from "../features/console/collaboration/durable";
import { saveChip } from "../features/console/files/status";

const { NoteEditor } = require("../features/console/files/NoteEditor") as typeof import("../features/console/files/NoteEditor");
const { emptyEditor } = require("../features/console/files/editor") as typeof import("../features/console/files/editor");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PATH = "notes/a.md";
const OPENED = "# Topic\n\n";
const roots: (() => void)[] = [];
let editorTexts: string[] = [];
let editorChanges: string[] = [];
let latestCollab: DurableCollaboration | undefined;

function pushFlags(flags: string[]) {
  mockFlags = flags;
  for (const listener of [...mockFlagListeners]) listener();
}

beforeEach(() => {
  Object.defineProperty(globalThis, "crypto", { value: require("node:crypto").webcrypto, configurable: true });
});

afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
  mockFlags = [];
  mockFlagListeners = [];
  globalThis.fetch = originalFetch;
  try { window.localStorage.clear(); } catch { /* No storage in this environment. */ }
});

function stateFor(text = OPENED, path = PATH) {
  return { ...emptyEditor, status: "clean" as const, path, baseline: text, draft: text };
}

function typeInto(container: HTMLElement, words: string) {
  const dom = container.querySelector(".cm-editor");
  expect(dom).not.toBeNull();
  const view = EditorView.findFromDOM(dom as HTMLElement);
  expect(view).not.toBeNull();
  for (const letter of words) {
    const at = view!.state.selection.main.head;
    view!.dispatch({ changes: { from: at, insert: letter }, selection: { anchor: at + 1 }, userEvent: "input.type" });
  }
  return view!;
}

function typeIn(container: HTMLElement, words: string) {
  let view: EditorView | undefined;
  act(() => { view = typeInto(container, words); });
  return view!;
}

/** The real hook and the real NoteEditor, wired as the app does. */
function RealNote({ canEdit = true, initialText = OPENED, initialEtag = "c2.doc-1.r1", path = PATH }: {
  canEdit?: boolean;
  initialText?: string;
  initialEtag?: string;
  path?: string;
}) {
  const [state, setState] = useState(() => stateFor(initialText, path));
  const draft = useRef(initialText);
  draft.current = state.draft;
  const write = (text: string) => {
    draft.current = text;
    setState((was) => ({ ...was, draft: text }));
  };
  const collab = useCollaboration({
    workspaceId: "workspace",
    endpoint: "https://gateway.example/mcp",
    path,
    scope: "private",
    initialText: () => draft.current,
    initialEtag: () => initialEtag,
    editable: canEdit,
    onText: (text) => {
      editorTexts.push(text);
      write(text);
    },
  });
  latestCollab = collab;
  return createElement(NoteEditor, {
    state, canEdit, presence: { collaboration: collab } as never,
    onChange: (text: string) => { editorChanges.push(text); write(text); },
    onSave: () => {}, onDiscard: () => {}, onUseTheirs: () => {}, onKeepMine: () => {},
  });
}

async function mountReal(options: { canEdit?: boolean; initialText?: string; initialEtag?: string; path?: string } = {}) {
  Object.defineProperty(document.documentElement, "clientWidth", { value: 1280, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 900, configurable: true });
  window.dispatchEvent(new Event("resize"));
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  editorTexts = [];
  editorChanges = [];
  latestCollab = undefined;
  await act(async () => {
    root.render(createElement(RealNote, options));
    await Promise.resolve();
    await Promise.resolve();
  });
  return { container, root };
}

async function until(condition: () => boolean, ms = 1500) {
  const started = Date.now();
  while (!condition() && Date.now() - started < ms) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
  }
  expect(condition()).toBe(true);
}

const hang = (async () => await new Promise<Response>(() => {})) as typeof fetch;
const originalFetch = globalThis.fetch;

describe("SUPA-392: the real editor and controller while a note connects", () => {
  test("a note waiting for its shared document keeps the early letters when the flag is on", async () => {
    mockFlags = [KEEP_EARLY_TYPING_FLAG];
    globalThis.fetch = hang;
    const { container } = await mountReal();
    await until(() => latestCollab?.drafting === true);
    const view = typeIn(container, "hello");
    expect(view.state.doc.toString()).toContain("hello");
    expect(latestCollab!.text).toContain("hello");
    expect(editorTexts.some((text) => text.includes("hello"))).toBe(true);
  });

  test("off by default: with the flag off the connecting note is still read-only", async () => {
    mockFlags = [];
    globalThis.fetch = hang;
    const { container } = await mountReal();
    expect(latestCollab?.drafting).toBe(false);
    const view = typeIn(container, "hello");
    expect(view.state.doc.toString()).toBe(OPENED);
  });

  test("a note this person may not edit takes no keys even with the flag on", async () => {
    mockFlags = [KEEP_EARLY_TYPING_FLAG];
    globalThis.fetch = hang;
    const { container } = await mountReal({ canEdit: false });
    const view = typeIn(container, "hello");
    expect(view.state.doc.toString()).toBe(OPENED);
  });

  for (const [status, label] of [[401, "revoked"], [403, "revoked"], [404, "unavailable"]] as const) {
    test(`a ${status} (${label}) initial read stays read-only with the flag on and keeps no keys`, async () => {
      mockFlags = [KEEP_EARLY_TYPING_FLAG];
      globalThis.fetch = (async () => ({ ok: false, status, json: async () => ({ error: label }) } as Response)) as typeof fetch;
      const { container } = await mountReal();
      await until(() => latestCollab?.status === label);
      expect(latestCollab?.drafting).toBe(false);
      const view = typeIn(container, "hello");
      expect(view.state.doc.toString()).toBe(OPENED);
      expect(editorChanges).toEqual([]);
      expect(editorTexts).toEqual([]);
    });
  }

  test("never connects: the early draft says Not saved and shows the durability line at pointer width", async () => {
    mockFlags = [KEEP_EARLY_TYPING_FLAG];
    globalThis.fetch = (async () => { throw new TypeError("Failed to fetch"); }) as typeof fetch;
    const { container } = await mountReal();
    await until(() => latestCollab?.drafting === true);
    typeIn(container, "hello");
    await until(() => latestCollab?.unsynced === "offline", 2500);
    expect(latestCollab?.status).toBe("offline");
    expect(container.textContent).toContain("Saved on this device; waiting for a connection.");
    const editor = { ...stateFor(), status: "dirty" as const, draft: `${OPENED}hello`, unsynced: "offline" as const };
    expect(saveChip({ editor, now: 0 })).toMatchObject({
      text: "Not saved",
      tone: "crit",
      detail: "Saved on this device; waiting for a connection.",
    });
  });

  test("a storage failure while typing early says Not saved and shows the failure at pointer width", async () => {
    mockFlags = [KEEP_EARLY_TYPING_FLAG];
    globalThis.fetch = hang;
    const { container } = await mountReal();
    await until(() => latestCollab?.drafting === true);
    const original = Storage.prototype.setItem;
    const spy = jest.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (String(key).includes("collaboration")) throw new Error("QuotaExceededError");
      return original.call(this, key, value);
    });
    try {
      typeIn(container, "hello");
      await until(() => latestCollab?.unsynced === "unstored");
      expect(latestCollab?.status).toBe("error");
      expect(container.textContent).toContain("Saved in memory; local storage or sync failed, so keep this note open until it recovers.");
      const editor = { ...stateFor(), status: "dirty" as const, draft: `${OPENED}hello`, unsynced: "unstored" as const };
      expect(saveChip({ editor, now: 0 })).toMatchObject({
        text: "Not saved",
        tone: "crit",
        detail: "Saved in memory; local storage or sync failed, so keep this note open until it recovers.",
      });
    } finally {
      spy.mockRestore();
    }
  });
});

/** One server document, as the gateway keeps it: each answer is its state now. */
function earlyTypingServer(initial: string) {
  const server = createSharedDoc({});
  server.doc.transact(() => server.text.insert(0, initial), "server");
  return {
    server,
    answer: (text: string, etag = "c2.doc-1.r2"): CollaborationResponse => {
      server.doc.transact(() => {
        server.text.delete(0, server.text.length);
        server.text.insert(0, text);
      }, "server");
      return { documentId: "doc-1", update: server.snapshot(), text, etag };
    },
  };
}

describe("SUPA-392: the durable controller takes early letters with draftWaitMs 0", () => {
  test("a stored draft marked for review is not drafting and takes no keys", async () => {
    const store = memoryStore();
    const key = scopedKeyFor("collaboration", "private", "workspace", "notes/a.md");
    await store.set(key, JSON.stringify({
      version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [],
      recovery: { baseline: OPENED, desired: `${OPENED}older draft`, baseEtag: "c2.doc-1.r1" },
    }));
    let requested: (() => void) | null = null;
    const texts: string[] = [];
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: "notes/a.md",
      scope: "private",
      initialText: OPENED,
      base: () => ({ text: OPENED, etag: "c2.doc-1.r1" }),
      draftWaitMs: 0,
      dropEarlyDraftOnRevoked: true,
      transport: {
        mint: async () => "grant",
        request: async () => await new Promise<CollaborationResponse>(() => { requested = () => {}; }),
      },
      store,
      onText: (text) => texts.push(text),
      onState: () => {},
    });
    const started = controller.start();
    for (let i = 0; i < 50 && requested === null; i += 1) await Promise.resolve();
    expect(requested).not.toBeNull();
    expect(controller.state.drafting).toBe(false);
    controller.changeForHook(`${OPENED}hello`);
    expect(controller.state.text).not.toContain("hello");
    expect(texts).not.toContain(`${OPENED}hello`);
    expect(JSON.parse((await store.get(key))!).recovery.desired).toBe(`${OPENED}older draft`);
    controller.stop();
    void started;
  });
});

/** Words typed just as live sync takes a new note over reach the server once: they go to live sync alone, are on the
 *  device before they are sent, and survive a lost answer, a save still on its way, going offline and a reload
 *  (SUPA-455). The server is the one `@context/collaboration` runs.
 */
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

type Body = { path: string; documentId?: string; update?: string; replacement?: { expectedEtag: string; text: string; unseen?: boolean } };

describe("SUPA-392: real replaceText merge of early typing", () => {
  let bucket: Bucket;
  let etag: string;
  let requests: Body[];
  let holdRead: boolean;
  let releaseRead: (() => void) | null;

  beforeEach(async () => {
    bucket = new Bucket();
    await bucket.put(PATH, OPENED);
    etag = (await readDocument(bucket, PATH)).etag;
    requests = [];
    holdRead = false;
    releaseRead = null;
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Body;
      requests.push(body);
      if (body.replacement !== undefined) {
        const result = await replaceText(bucket, body.path, body.replacement);
        return { ok: true, status: 200, json: async () => result } as Response;
      }
      if (holdRead && releaseRead === null) await new Promise<void>((resolve) => { releaseRead = resolve; });
      const result = await readDocument(bucket, body.path);
      return { ok: true, status: 200, json: async () => result } as Response;
    }) as typeof fetch;
  });

  test("slow connection: letters typed at once go once, in order, merges into the opened note", async () => {
    mockFlags = [KEEP_EARLY_TYPING_FLAG];
    holdRead = true;
    const { container } = await mountReal({ initialEtag: etag });
    await until(() => latestCollab?.drafting === true && releaseRead !== null);
    const view = typeIn(container, "hello");
    const typed = view.state.doc.toString();
    expect(typed).toContain("hello");
    expect(latestCollab!.text).toBe(typed);
    releaseRead!();
    await until(() => latestCollab?.ready === true);
    const replacements = requests.filter((body) => body.replacement !== undefined);
    expect(replacements).toHaveLength(1);
    expect(replacements[0]!.replacement).toEqual({ expectedEtag: etag, text: typed, unseen: true });
    expect((await readDocument(bucket, PATH)).text).toBe(typed);
    expect(latestCollab!.text).toBe(typed);
  });

  test("second person already in the note: both people's words are stored once", async () => {
    mockFlags = [KEEP_EARLY_TYPING_FLAG];
    holdRead = true;
    const { container } = await mountReal({ initialEtag: etag });
    await until(() => latestCollab?.drafting === true && releaseRead !== null);
    const view = typeIn(container, "hello");
    const typed = view.state.doc.toString();
    // Somebody else saves while the link-opened note is still connecting.
    await replaceText(bucket, PATH, { expectedEtag: etag, text: `${OPENED}mate: ` });
    releaseRead!();
    await until(() => latestCollab?.ready === true);
    const stored = (await readDocument(bucket, PATH)).text;
    expect(stored.split("hello")).toHaveLength(2);
    expect(stored.split("mate:")).toHaveLength(2);
    expect(requests.filter((body) => body.replacement !== undefined)).toHaveLength(1);
    expect(latestCollab!.text).toBe(stored);
  });

  test("never connects and the person leaves: the letters come back and go once on return", async () => {
    const store = memoryStore();
    const key = scopedKeyFor("collaboration", "private", "workspace", PATH);
    const texts: string[] = [];
    const offline = new DurableCollaborationController({
      workspaceId: "workspace",
      path: PATH,
      scope: "private",
      initialText: OPENED,
      base: () => ({ text: OPENED, etag }),
      draftWaitMs: 0,
      dropEarlyDraftOnRevoked: true,
      transport: { mint: async () => "grant", request: async () => await new Promise<CollaborationResponse>(() => {}) },
      store,
      onText: (text) => texts.push(text),
      onState: () => {},
    });
    void offline.start();
    for (let i = 0; i < 50; i += 1) await Promise.resolve();
    offline.changeForHook(`${OPENED}hello`);
    await offline.settled();
    expect(JSON.parse((await store.get(key))!).recovery.desired).toBe(`${OPENED}hello`);
    offline.stop();
    const requests: Body[] = [];
    const back = new DurableCollaborationController({
      workspaceId: "workspace",
      path: PATH,
      scope: "private",
      initialText: OPENED,
      base: () => ({ text: OPENED, etag }),
      dropEarlyDraftOnRevoked: true,
      transport: {
        mint: async () => "grant",
        request: async (_token, body) => {
          requests.push(body);
          const result = body.replacement !== undefined
            ? await replaceText(bucket, PATH, body.replacement)
            : await readDocument(bucket, PATH);
          return result as CollaborationResponse;
        },
      },
      store,
      onText: (text) => texts.push(text),
      onState: () => {},
    });
    await back.start();
    await until(() => back.state.ready === true);
    expect((await readDocument(bucket, PATH)).text).toBe(`${OPENED}hello`);
    expect(requests.filter((body) => body.replacement !== undefined)).toHaveLength(1);
    expect(back.state.text).toBe(`${OPENED}hello`);
    back.stop();
  });
});

describe("SUPA-392: a refusal throws away words typed before the note was authorized", () => {
  const key = scopedKeyFor("collaboration", "private", "workspace", "notes/a.md");

  test("a 403 on the first read clears the early letters from the device and the shown text", async () => {
    let refuseRead: (() => void) | null = null;
    const store = memoryStore();
    const texts: string[] = [];
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: "notes/a.md",
      scope: "private",
      initialText: OPENED,
      base: () => ({ text: OPENED, etag: "c2.doc-1.r1" }),
      draftWaitMs: 0,
      dropEarlyDraftOnRevoked: true,
      transport: {
        mint: async () => "grant",
        request: async () => await new Promise<CollaborationResponse>((_resolve, reject) => {
          refuseRead = () => reject(new Error("403"));
        }),
      },
      store,
      onText: (text) => texts.push(text),
      onState: () => {},
    });
    const started = controller.start();
    for (let i = 0; i < 50 && refuseRead === null; i += 1) await Promise.resolve();
    expect(refuseRead).not.toBeNull();
    controller.changeForHook(`${OPENED}hello`);
    expect(controller.state.text).toBe(`${OPENED}hello`);
    for (let i = 0; i < 10 && (await store.get(key)) === null; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(JSON.parse((await store.get(key))!).recovery.desired).toBe(`${OPENED}hello`);
    refuseRead!();
    await started;
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.recovery).toBeUndefined();
    expect(controller.state.pending).toBe(0);
    expect(controller.state.text).toBe(OPENED);
    expect(texts.at(-1)).toBe(OPENED);
    const kept = await store.get(key);
    expect(kept).not.toContain("hello");
    expect(JSON.parse(kept!).recovery).toBeUndefined();
    controller.stop();
  });

  test("a 403 on the replacement after the read answers also clears it", async () => {
    const server = earlyTypingServer(OPENED);
    let releaseRead: (() => void) | null = null;
    let refuseReplace: (() => void) | null = null;
    const store = memoryStore();
    const texts: string[] = [];
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: "notes/a.md",
      scope: "private",
      initialText: OPENED,
      base: () => ({ text: OPENED, etag: "c2.doc-1.r1" }),
      draftWaitMs: 0,
      dropEarlyDraftOnRevoked: true,
      transport: {
        mint: async () => "grant",
        request: async (_token, body) => {
          const call = body as { replacement?: { expectedEtag: string; text: string; unseen?: boolean } };
          if (call.replacement !== undefined) {
            return await new Promise<CollaborationResponse>((_resolve, reject) => {
              refuseReplace = () => reject(new Error("403"));
            });
          }
          return await new Promise<CollaborationResponse>((resolve) => {
            releaseRead = () => resolve(server.answer(OPENED, "c2.doc-1.r1"));
          });
        },
      },
      store,
      onText: (text) => texts.push(text),
      onState: () => {},
    });
    const started = controller.start();
    for (let i = 0; i < 50 && releaseRead === null; i += 1) await Promise.resolve();
    expect(releaseRead).not.toBeNull();
    controller.changeForHook(`${OPENED}hello`);
    releaseRead!();
    for (let i = 0; i < 50 && refuseReplace === null; i += 1) await Promise.resolve();
    expect(refuseReplace).not.toBeNull();
    refuseReplace!();
    await started;
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.recovery).toBeUndefined();
    expect(controller.state.text).toBe(OPENED);
    expect(texts.at(-1)).toBe(OPENED);
    const kept = await store.get(key);
    expect(kept).not.toContain("hello");
    expect(JSON.parse(kept!).recovery).toBeUndefined();
    controller.stop();
    server.server.destroy();
  });

  test("with the flag off, a 403 keeps the draft as it did before", async () => {
    let refuseRead: (() => void) | null = null;
    const store = memoryStore();
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: "notes/a.md",
      scope: "private",
      initialText: OPENED,
      base: () => ({ text: OPENED, etag: "c2.doc-1.r1" }),
      draftWaitMs: 0,
      transport: {
        mint: async () => "grant",
        request: async () => await new Promise<CollaborationResponse>((_resolve, reject) => {
          refuseRead = () => reject(new Error("403"));
        }),
      },
      store,
      onText: () => {},
      onState: () => {},
    });
    const started = controller.start();
    for (let i = 0; i < 50 && refuseRead === null; i += 1) await Promise.resolve();
    expect(refuseRead).not.toBeNull();
    controller.changeForHook(`${OPENED}hello`);
    refuseRead!();
    await started;
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.recovery?.desired).toBe(`${OPENED}hello`);
    expect(controller.state.text).toBe(`${OPENED}hello`);
    expect(await store.get(key)).toContain("hello");
    controller.stop();
  });
});

describe("SUPA-392: the hook takes early letters at once when the flag is on", () => {
  let root: ReturnType<typeof createRoot> | null = null;
  let latest: DurableCollaboration | undefined;
  let texts: string[] = [];
  let path = PATH;
  let initial = OPENED;

  afterEach(() => {
    if (root !== null) {
      act(() => root!.unmount());
      root = null;
    }
  });

  function served(text = OPENED, etag = "c2.doc-1.r1") {
    const shared = createSharedDoc({});
    shared.doc.transact(() => shared.text.insert(0, text), "server");
    const result = { documentId: "doc-1", update: shared.snapshot(), text, etag };
    shared.destroy();
    return result;
  }

  async function open(flags: string[], fetcher?: typeof fetch, next = { path: PATH, initial: OPENED }) {
    mockFlags = flags;
    texts = [];
    latest = undefined;
    path = next.path;
    initial = next.initial;
    globalThis.fetch = fetcher ?? (async () => await new Promise<Response>(() => {})) as typeof fetch;
    if (root === null) {
      const host = document.body.appendChild(document.createElement("div"));
      root = createRoot(host);
    }
    function Probe() {
      latest = useCollaboration({
        workspaceId: "workspace",
        endpoint: "https://gateway.example/mcp",
        path,
        scope: "private",
        initialText: () => initial,
        initialEtag: () => "c2.doc-1.r1",
        editable: true,
        onText: (text) => texts.push(text),
      } satisfies UseCollaborationOptions);
      return null;
    }
    await act(async () => {
      root!.render(createElement(Probe));
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  test("the note is taking typing on the first render, before any wait, and keeps the words", async () => {
    await open([KEEP_EARLY_TYPING_FLAG]);
    expect(latest?.drafting).toBe(true);
    act(() => latest!.onChange(`${OPENED}hello`));
    expect(latest!.text).toBe(`${OPENED}hello`);
    expect(texts.at(-1)).toBe(`${OPENED}hello`);
  });

  test("with the flag off the wait is unchanged", async () => {
    await open([]);
    expect(latest?.drafting).toBe(false);
    expect(latest?.ready).toBe(false);
  });

  test("a 403 after early typing clears the draft state and the shown text", async () => {
    let refuseRead: (() => void) | null = null;
    const fetcher = (async () => await new Promise<Response>((resolve) => {
      refuseRead = () => resolve({ ok: false, status: 403, json: async () => ({ error: "forbidden" }) } as Response);
    })) as typeof fetch;
    await open([KEEP_EARLY_TYPING_FLAG], fetcher);
    expect(latest?.drafting).toBe(true);
    act(() => latest!.onChange(`${OPENED}hello`));
    expect(latest!.text).toBe(`${OPENED}hello`);
    for (let i = 0; i < 50 && refuseRead === null; i += 1) await Promise.resolve();
    expect(refuseRead).not.toBeNull();
    await act(async () => {
      refuseRead!();
      for (let i = 0; i < 50 && latest?.status !== "revoked"; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(latest?.status).toBe("revoked");
    expect(latest?.recovery).toBeUndefined();
    expect(latest?.text).toBe(OPENED);
    expect(texts.at(-1)).toBe(OPENED);
  });

  test("a flag answer or live flip after the note connected does not rebuild the controller or lose typing", async () => {
    let reads = 0;
    const fetcher = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Body;
      if (body.replacement !== undefined || body.update !== undefined) return { ok: true, status: 200, json: async () => served() } as Response;
      reads += 1;
      return { ok: true, status: 200, json: async () => served() } as Response;
    }) as typeof fetch;
    await open([], fetcher);
    await act(async () => {
      for (let i = 0; i < 50 && latest?.ready !== true; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(latest?.ready).toBe(true);
    expect(reads).toBe(1);
    act(() => latest!.onChange(`${OPENED}hello`));
    expect(latest!.text).toBe(`${OPENED}hello`);
    await act(async () => {
      pushFlags([KEEP_EARLY_TYPING_FLAG]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(reads).toBe(1);
    expect(latest?.ready).toBe(true);
    expect(latest?.text).toBe(`${OPENED}hello`);
    expect(texts.at(-1)).toBe(`${OPENED}hello`);
  });

  test("pressing a second link while typing keeps the first note's early letters", async () => {
    const fetcher = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Body;
      if (body.replacement !== undefined) {
        return { ok: true, status: 200, json: async () => served(body.replacement!.text, "c2.doc-1.r2") } as Response;
      }
      return await new Promise<Response>(() => {});
    }) as typeof fetch;
    const first = "notes/first.md";
    const second = "notes/second.md";
    await open([KEEP_EARLY_TYPING_FLAG], fetcher, { path: first, initial: OPENED });
    expect(latest?.drafting).toBe(true);
    act(() => latest!.onChange(`${OPENED}hello`));
    expect(latest!.text).toBe(`${OPENED}hello`);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await open([KEEP_EARLY_TYPING_FLAG], fetcher, { path: second, initial: "# Second\n\n" });
    expect(latest?.text).toBe("# Second\n\n");
    await open([KEEP_EARLY_TYPING_FLAG], fetcher, { path: first, initial: OPENED });
    await act(async () => {
      for (let i = 0; i < 50 && !latest?.text?.includes("hello"); i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(latest?.text).toBe(`${OPENED}hello`);
    expect(latest?.ready).toBe(true);
  });
});
