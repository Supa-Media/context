/**
 * @jest-environment jsdom
 */

/**
 * SUPA-392: the durable controller, refusal handling and hook behind
 * `notes.keep-early-typing`. Off by default. The editor and the real server
 * merge are covered in `linkOpenTyping.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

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

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { readDocument, replaceText } from "@context/collaboration";
import { memoryStore } from "../features/offline/memory";
import { scopedKeyFor } from "../features/offline/keys";
import { createSharedDoc } from "../features/console/presence/sharedDoc";
import { DurableCollaborationController, type CollaborationResponse } from "../features/console/collaboration/durable";
import { KEEP_EARLY_TYPING_FLAG } from "../features/console/collaboration/earlyTyping";
import { useCollaboration, type UseCollaborationOptions } from "../features/console/collaboration/useCollaboration";
import type { DurableCollaboration } from "../features/console/collaboration/durable";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PATH = "notes/a.md";
const OPENED = "# Topic\n\n";
const originalFetch = globalThis.fetch;

function pushFlags(flags: string[]) {
  mockFlags = flags;
  for (const listener of [...mockFlagListeners]) listener();
}

beforeEach(() => {
  Object.defineProperty(globalThis, "crypto", { value: require("node:crypto").webcrypto, configurable: true });
});

afterEach(() => {
  mockFlags = [];
  mockFlagListeners = [];
  globalThis.fetch = originalFetch;
  try { window.localStorage.clear(); } catch { /* No storage in this environment. */ }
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

async function until(condition: () => boolean, ms = 1500) {
  const started = Date.now();
  while (!condition() && Date.now() - started < ms) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(condition()).toBe(true);
}

type Body = { path: string; documentId?: string; update?: string; replacement?: { expectedEtag: string; text: string; unseen?: boolean } };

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

describe("SUPA-392: never connects and the person leaves", () => {
  test("the early letters come back and go once on return", async () => {
    const bucket = {
      capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
      objects: new Map<string, { etag: string; text: string }>(),
      sequence: 0,
      async get(key: string) {
        const object = this.objects.get(key);
        return object === undefined ? null : { etag: object.etag, text: async () => object.text };
      },
      async put(key: string, value: string | Uint8Array | ArrayBuffer, options: { onlyIf?: { etagMatches?: string; absent?: boolean } } = {}) {
        const current = this.objects.get(key);
        if (options.onlyIf?.etagMatches !== undefined && current?.etag !== options.onlyIf.etagMatches) return null;
        if (options.onlyIf?.absent && current) return null;
        const etag = `e${(this.sequence += 1)}`;
        this.objects.set(key, { etag, text: typeof value === "string" ? value : new TextDecoder().decode(value) });
        return { etag };
      },
      async delete(key: string) { this.objects.delete(key); },
      async list({ prefix = "" } = {}) {
        return { objects: [...this.objects].filter(([key]) => key.startsWith(prefix)).map(([key, { etag }]) => ({ key, etag })), truncated: false };
      },
    };
    await bucket.put(PATH, OPENED);
    const etag = (await readDocument(bucket, PATH)).etag;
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

  test.each([
    ["offline draft", { baseline: OPENED, desired: `${OPENED}offline draft`, baseEtag: "c2.doc-1.r1", offline: true as const }],
    ["review draft", { baseline: OPENED, desired: `${OPENED}needs review`, baseEtag: "c2.doc-1.r1" }],
  ])("with the flag on, a pre-existing %s is kept on 403", async (_label, recovery) => {
    const store = memoryStore();
    await store.set(key, JSON.stringify({
      version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [], recovery,
    }));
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
        request: async () => { throw new Error("403"); },
      },
      store,
      onText: () => {},
      onState: () => {},
    });
    await controller.start();
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.recovery?.desired).toBe(recovery.desired);
    expect(controller.state.text).toBe(recovery.desired);
    expect(controller.state.unsynced).toBe("revoked");
    expect(JSON.parse((await store.get(key))!).recovery.desired).toBe(recovery.desired);
    controller.stop();
  });

  test("with the flag on, a stored early draft is dropped on 403", async () => {
    const store = memoryStore();
    await store.set(key, JSON.stringify({
      version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [],
      recovery: { baseline: OPENED, desired: `${OPENED}early words`, baseEtag: "c2.doc-1.r1", offline: true, early: true },
    }));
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
        request: async () => { throw new Error("403"); },
      },
      store,
      onText: () => {},
      onState: () => {},
    });
    await controller.start();
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.recovery).toBeUndefined();
    expect(controller.state.text).toBe(OPENED);
    expect(controller.state.unsynced).toBe("discarded");
    expect(await store.get(key)).not.toContain("early words");
    controller.stop();
  });

  test("a flag answer after the refusal drops the early draft the refusal kept", async () => {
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
    controller.changeForHook(`${OPENED}hello`);
    refuseRead!();
    await started;
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.recovery?.desired).toBe(`${OPENED}hello`);
    expect(controller.state.unsynced).toBe("revoked");
    controller.enableEarlyTyping();
    await until(() => controller.state.recovery === undefined);
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.text).toBe(OPENED);
    expect(controller.state.unsynced).toBe("discarded");
    expect(await store.get(key)).not.toContain("hello");
    controller.stop();
  });

  test("a stored early draft is dropped when the flag answers after the refusal", async () => {
    const store = memoryStore();
    await store.set(key, JSON.stringify({
      version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [],
      recovery: { baseline: OPENED, desired: `${OPENED}early words`, baseEtag: "c2.doc-1.r1", offline: true, early: true },
    }));
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: "notes/a.md",
      scope: "private",
      initialText: OPENED,
      base: () => ({ text: OPENED, etag: "c2.doc-1.r1" }),
      transport: {
        mint: async () => "grant",
        request: async () => { throw new Error("403"); },
      },
      store,
      onText: () => {},
      onState: () => {},
    });
    await controller.start();
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.recovery?.desired).toBe(`${OPENED}early words`);
    controller.enableEarlyTyping();
    await until(() => controller.state.recovery === undefined);
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.text).toBe(OPENED);
    expect(controller.state.unsynced).toBe("discarded");
    expect(await store.get(key)).not.toContain("early words");
    controller.stop();
  });

  test("an early draft on an unavailable or errored note is reported as Not saved", async () => {
    for (const [code, status, unsynced] of [["404", "unavailable", "unavailable"], ["400", "error", "error"]] as const) {
      let refuseRead: (() => void) | null = null;
      const store = memoryStore();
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
            refuseRead = () => reject(new Error(code));
          }),
        },
        store,
        onText: () => {},
        onState: () => {},
      });
      const started = controller.start();
      for (let i = 0; i < 50 && refuseRead === null; i += 1) await Promise.resolve();
      controller.changeForHook(`${OPENED}hello`);
      refuseRead!();
      await started;
      expect(controller.state.status).toBe(status);
      expect(controller.state.unsynced).toBe(unsynced);
      expect(controller.state.recovery?.desired).toBe(`${OPENED}hello`);
      expect(await store.get(key)).toContain("hello");
      controller.stop();
    }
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
    expect(latest?.unsynced).toBe("discarded");
    expect(latest?.message).toBe("You can no longer change this note. Your early typing was not kept.");
  });

  test("a flag answer after a refusal drops the early draft the refusal kept", async () => {
    let refuseRead: (() => void) | null = null;
    const fetcher = (async () => await new Promise<Response>((resolve) => {
      refuseRead = () => resolve({ ok: false, status: 403, json: async () => ({ error: "forbidden" }) } as Response);
    })) as typeof fetch;
    await open([], fetcher);
    await until(() => latest?.drafting === true, 2500);
    act(() => latest!.onChange(`${OPENED}hello`));
    for (let i = 0; i < 50 && refuseRead === null; i += 1) await Promise.resolve();
    expect(refuseRead).not.toBeNull();
    await act(async () => {
      refuseRead!();
      for (let i = 0; i < 50 && latest?.status !== "revoked"; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(latest?.status).toBe("revoked");
    expect(latest?.recovery?.desired).toBe(`${OPENED}hello`);
    expect(latest?.unsynced).toBe("revoked");
    await act(async () => {
      pushFlags([KEEP_EARLY_TYPING_FLAG]);
      for (let i = 0; i < 50 && latest?.recovery !== undefined; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(latest?.recovery).toBeUndefined();
    expect(latest?.text).toBe(OPENED);
    expect(latest?.unsynced).toBe("discarded");
    expect(latest?.message).toBe("You can no longer change this note. Your early typing was not kept.");
  });

  test("turning the flag off while connecting waits read-only again", async () => {
    await open([KEEP_EARLY_TYPING_FLAG]);
    expect(latest?.drafting).toBe(true);
    await act(async () => {
      pushFlags([]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(latest?.drafting).toBe(false);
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
