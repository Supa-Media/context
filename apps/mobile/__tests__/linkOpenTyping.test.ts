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

import { afterEach, describe, expect, jest, test } from "@jest/globals";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

let mockFlags: string[] = [];
jest.mock("../features/agent/useConsoleGrant", () => {
  const grant = async () => "grant";
  return { useConsoleGrant: () => grant };
});
jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const client = { query: async () => null, watchQuery: () => ({ localQueryResult: () => mockFlags, onUpdate: () => () => {} }) };
  return {
    useAction: () => () => {},
    useMutation: () => () => {},
    useQuery: (ref: never) => (getFunctionName(ref) === "functions/featureFlags:myFlags" ? mockFlags : undefined),
    useQueries: () => ({}),
    useConvex: () => client,
  };
});

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { memoryStore } from "../features/offline/memory";
import { scopedKeyFor } from "../features/offline/keys";
import { createSharedDoc } from "../features/console/presence/sharedDoc";
import { DurableCollaborationController, type CollaborationResponse } from "../features/console/collaboration/durable";
import { KEEP_EARLY_TYPING_FLAG } from "../features/console/collaboration/earlyTyping";
import { useCollaboration, type UseCollaborationOptions } from "../features/console/collaboration/useCollaboration";
import type { DurableCollaboration } from "../features/console/collaboration/durable";

const { NoteEditor } = require("../features/console/files/NoteEditor") as typeof import("../features/console/files/NoteEditor");
const { emptyEditor } = require("../features/console/files/editor") as typeof import("../features/console/files/editor");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PATH = "1-projects/Topic.md";
const OPENED = "# Topic\n\n";
const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
  mockFlags = [];
});

function stateFor() {
  return { ...emptyEditor, status: "clean" as const, path: PATH, baseline: OPENED, draft: OPENED };
}

function mountWaiting(canEdit = true, collaborationStatus = "loading") {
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
  const changes: string[] = [];
  const presence = {
    collaboration: {
      mode: "durable", ready: false, drafting: false, status: collaborationStatus, pending: 0,
      etag: "c2.doc.1", documentId: "doc", text: OPENED, revision: "",
      onChange: (text: string) => changes.push(text), onVersionedChange: () => {},
      onUpdate: () => false, repair: () => {}, subscribeLiveUpdates: () => () => {}, receiveLiveUpdate: () => false,
    },
  };
  act(() => {
    root.render(createElement(NoteEditor, {
      state: stateFor(), canEdit, presence: presence as never,
      onChange: (text: string) => changes.push(text),
      onSave: () => {}, onDiscard: () => {}, onUseTheirs: () => {}, onKeepMine: () => {},
    }));
  });
  return { container, changes };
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

describe("SUPA-392: keys typed while a link-opened note is connecting", () => {
  test("a note waiting for its shared document keeps the early letters when the flag is on", () => {
    mockFlags = [KEEP_EARLY_TYPING_FLAG];
    const { container, changes } = mountWaiting();
    const view = typeInto(container, "hello");
    expect(view.state.doc.toString()).toContain("hello");
    expect(changes.some((text) => text.includes("hello"))).toBe(true);
  });

  test("off by default: with the flag off the connecting note is still read-only", () => {
    mockFlags = [];
    const { container } = mountWaiting();
    const view = typeInto(container, "hello");
    expect(view.state.doc.toString()).toBe(OPENED);
  });

  test("a note this person may not edit takes no keys even with the flag on", () => {
    mockFlags = [KEEP_EARLY_TYPING_FLAG];
    const { container } = mountWaiting(false);
    const view = typeInto(container, "hello");
    expect(view.state.doc.toString()).toBe(OPENED);
  });

  for (const collaborationStatus of ["revoked", "unavailable"]) {
    test(`a ${collaborationStatus} note stays read-only with the flag on`, () => {
      mockFlags = [KEEP_EARLY_TYPING_FLAG];
      const { container, changes } = mountWaiting(true, collaborationStatus);
      const view = typeInto(container, "hello");
      expect(view.state.doc.toString()).toBe(OPENED);
      expect(changes).toEqual([]);
    });
  }
});

/** One server document, as the gateway keeps it: each answer is its state now. */
function earlyTypingServer(initial: string) {
  const server = createSharedDoc({});
  server.doc.transact(() => server.text.insert(0, initial), "server");
  const bodies: { replacement?: { expectedEtag: string; text: string; unseen?: boolean } }[] = [];
  const answer = (text: string, etag = "c2.doc-1.r2"): CollaborationResponse => {
    server.doc.transact(() => {
      server.text.delete(0, server.text.length);
      server.text.insert(0, text);
    }, "server");
    return { documentId: "doc-1", update: server.snapshot(), text, etag };
  };
  return { server, bodies, answer };
}

describe("SUPA-392: the durable controller takes early letters with draftWaitMs 0", () => {
  test("typing at once is a draft on the device and goes once as a replacement against the opened version", async () => {
    const opened = "# Topic\n\n";
    const server = earlyTypingServer(opened);
    let releaseRead: (() => void) | null = null;
    const states: { ready: boolean; drafting: boolean; text: string }[] = [];
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: "notes/a.md",
      scope: "private",
      initialText: opened,
      base: () => ({ text: opened, etag: "c2.doc-1.r1" }),
      draftWaitMs: 0,
      transport: {
        mint: async () => "grant",
        request: async (_token, body) => {
          const call = body as { update?: string; replacement?: { expectedEtag: string; text: string; unseen?: boolean } };
          server.bodies.push(call);
          if (call.replacement !== undefined) return server.answer(`peer: ${call.replacement.text}`, "c2.doc-1.r2");
          return await new Promise<CollaborationResponse>((resolve) => {
            releaseRead = () => resolve(server.answer(opened, "c2.doc-1.r1"));
          });
        },
      },
      store: memoryStore(),
      onText: () => {},
      onState: (state) => states.push({ ready: state.ready, drafting: state.drafting, text: state.text }),
    });
    const started = controller.start();
    for (let i = 0; i < 50 && releaseRead === null; i += 1) await Promise.resolve();
    expect(releaseRead).not.toBeNull();
    expect(controller.state.drafting).toBe(true);
    controller.changeForHook("# Topic\n\nhello");
    expect(controller.state.text).toBe("# Topic\n\nhello");
    expect(controller.state.pending).toBe(1);
    releaseRead!();
    await started;
    for (let i = 0; i < 50 && !controller.state.ready; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(server.bodies.filter((body) => body.replacement !== undefined).map((body) => body.replacement)).toEqual([
      { expectedEtag: "c2.doc-1.r1", text: "# Topic\n\nhello", unseen: true },
    ]);
    expect(controller.state.ready).toBe(true);
    expect(controller.state.drafting).toBe(false);
    expect(controller.state.text).toBe("peer: # Topic\n\nhello");
    controller.stop();
    server.server.destroy();
  });
});

describe("SUPA-392: a refusal throws away words typed before the note was authorized", () => {
  const opened = "# Topic\n\n";
  const key = scopedKeyFor("collaboration", "private", "workspace", "notes/a.md");

  test("a 403 on the first read clears the early letters from the device and the shown text", async () => {
    let refuseRead: (() => void) | null = null;
    const store = memoryStore();
    const texts: string[] = [];
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: "notes/a.md",
      scope: "private",
      initialText: opened,
      base: () => ({ text: opened, etag: "c2.doc-1.r1" }),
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
    controller.changeForHook(`${opened}hello`);
    expect(controller.state.text).toBe(`${opened}hello`);
    for (let i = 0; i < 10 && (await store.get(key)) === null; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(JSON.parse((await store.get(key))!).recovery.desired).toBe(`${opened}hello`);
    refuseRead!();
    await started;
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.recovery).toBeUndefined();
    expect(controller.state.pending).toBe(0);
    expect(controller.state.text).toBe(opened);
    expect(texts.at(-1)).toBe(opened);
    const kept = await store.get(key);
    expect(kept).not.toContain("hello");
    expect(JSON.parse(kept!).recovery).toBeUndefined();
    controller.stop();
  });

  test("a 403 on the replacement after the read answers also clears it", async () => {
    const server = earlyTypingServer(opened);
    let releaseRead: (() => void) | null = null;
    let refuseReplace: (() => void) | null = null;
    const store = memoryStore();
    const texts: string[] = [];
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: "notes/a.md",
      scope: "private",
      initialText: opened,
      base: () => ({ text: opened, etag: "c2.doc-1.r1" }),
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
            releaseRead = () => resolve(server.answer(opened, "c2.doc-1.r1"));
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
    controller.changeForHook(`${opened}hello`);
    releaseRead!();
    for (let i = 0; i < 50 && refuseReplace === null; i += 1) await Promise.resolve();
    expect(refuseReplace).not.toBeNull();
    refuseReplace!();
    await started;
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.recovery).toBeUndefined();
    expect(controller.state.text).toBe(opened);
    expect(texts.at(-1)).toBe(opened);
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
      initialText: opened,
      base: () => ({ text: opened, etag: "c2.doc-1.r1" }),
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
    controller.changeForHook(`${opened}hello`);
    refuseRead!();
    await started;
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.recovery?.desired).toBe(`${opened}hello`);
    expect(controller.state.text).toBe(`${opened}hello`);
    expect(await store.get(key)).toContain("hello");
    controller.stop();
  });
});

describe("SUPA-392: the hook takes early letters at once when the flag is on", () => {
  const opened = "# Topic\n\n";
  const originalFetch = globalThis.fetch;
  let root: ReturnType<typeof createRoot> | null = null;
  let latest: DurableCollaboration | undefined;
  let texts: string[] = [];

  afterEach(() => {
    if (root !== null) {
      act(() => root!.unmount());
      root = null;
    }
    globalThis.fetch = originalFetch;
    try { window.localStorage.clear(); } catch { /* No storage in this environment. */ }
  });

  async function open(flags: string[], fetcher?: typeof fetch) {
    mockFlags = flags;
    texts = [];
    latest = undefined;
    // The shared document read does not answer yet: the connection window.
    globalThis.fetch = fetcher ?? (async () => await new Promise<Response>(() => {})) as typeof fetch;
    const host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    function Probe() {
      latest = useCollaboration({
        workspaceId: "workspace",
        endpoint: "https://gateway.example/mcp",
        path: "notes/a.md",
        scope: "private",
        initialText: () => opened,
        initialEtag: () => "c2.doc-1.r1",
        editable: true,
        onText: (text) => texts.push(text),
      } satisfies UseCollaborationOptions);
      return null;
    }
    await act(async () => {
      root!.render(createElement(Probe));
      await Promise.resolve();
    });
  }

  test("the note is taking typing on the first render, before any wait, and keeps the words", async () => {
    await open([KEEP_EARLY_TYPING_FLAG]);
    expect(latest?.drafting).toBe(true);
    act(() => latest!.onChange(`${opened}hello`));
    expect(latest!.text).toBe(`${opened}hello`);
    expect(texts.at(-1)).toBe(`${opened}hello`);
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
    act(() => latest!.onChange(`${opened}hello`));
    expect(latest!.text).toBe(`${opened}hello`);
    for (let i = 0; i < 50 && refuseRead === null; i += 1) await Promise.resolve();
    expect(refuseRead).not.toBeNull();
    await act(async () => {
      refuseRead!();
      for (let i = 0; i < 50 && latest?.status !== "revoked"; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(latest?.status).toBe("revoked");
    expect(latest?.recovery).toBeUndefined();
    expect(latest?.text).toBe(opened);
    expect(texts.at(-1)).toBe(opened);
  });
});
