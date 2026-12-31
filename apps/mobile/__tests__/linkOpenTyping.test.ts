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
 *
 * This file covers the real editor and controller and the real server merge;
 * `linkOpenTypingController.test.ts` covers refusals and the hook.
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
import { useCollaboration } from "../features/console/collaboration/useCollaboration";
import type { DurableCollaboration } from "../features/console/collaboration/durable";
import { KEEP_EARLY_TYPING_FLAG } from "../features/console/collaboration/earlyTyping";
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

  test("a refused early draft says Not saved and that the early typing was not kept", () => {
    const editor = { ...stateFor(), status: "clean" as const, unsynced: "discarded" as const };
    expect(saveChip({ editor, now: 0 })).toMatchObject({
      text: "Not saved",
      tone: "crit",
      detail: "You can no longer change this note. Your early typing was not kept.",
    });
  });

  test("unavailable and non-storage error early drafts say Not saved with their own detail", () => {
    const unavailable = { ...stateFor(), status: "dirty" as const, draft: `${OPENED}hello`, unsynced: "unavailable" as const };
    expect(saveChip({ editor: unavailable, now: 0 })).toMatchObject({
      text: "Not saved",
      tone: "crit",
      detail: "Note unavailable; your changes are kept on this device.",
    });
    const errored = { ...stateFor(), status: "dirty" as const, draft: `${OPENED}hello`, unsynced: "error" as const };
    expect(saveChip({ editor: errored, now: 0 })).toMatchObject({
      text: "Not saved",
      tone: "crit",
      detail: "Saved on this device; sync failed, so keep this note open until it recovers.",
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
});
