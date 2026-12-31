/**
 * @jest-environment jsdom
 */

/**
 * SUPA-392: typing in the window before `start()` has read the device record,
 * and a storage failure while dropping a refused early draft. The main
 * controller and hook cases live in `linkOpenTypingController.test.ts`.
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
import { memoryStore, type KeyValueStore } from "../features/offline/memory";
import { scopedKeyFor } from "../features/offline/keys";
import { DurableCollaborationController, type CollaborationResponse } from "../features/console/collaboration/durable";
import type { DurableCollaboration } from "../features/console/collaboration/durable";
import { KEEP_EARLY_TYPING_FLAG } from "../features/console/collaboration/earlyTyping";
import { useCollaboration, type UseCollaborationOptions } from "../features/console/collaboration/useCollaboration";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PATH = "notes/a.md";
const OPENED = "# Topic\n\n";
const KEY = scopedKeyFor("collaboration", "private", "workspace", PATH);
const originalFetch = globalThis.fetch;

beforeEach(() => {
  Object.defineProperty(globalThis, "crypto", { value: require("node:crypto").webcrypto, configurable: true });
});

afterEach(() => {
  mockFlags = [];
  mockFlagListeners = [];
  globalThis.fetch = originalFetch;
  try { window.localStorage.clear(); } catch { /* No storage in this environment. */ }
});

/** A memory store whose reads wait for the test to release them, like an async device bridge. */
function delayedReadStore(inner: KeyValueStore) {
  let markAsked: (() => void) | null = null;
  let releaseGate: (() => void) | null = null;
  const asked = new Promise<void>((resolve) => { markAsked = resolve; });
  const gate = new Promise<void>((resolve) => { releaseGate = resolve; });
  const store: KeyValueStore = {
    ...inner,
    get: async (key) => {
      markAsked?.();
      await gate;
      return inner.get(key);
    },
  };
  return { store, asked, release: () => releaseGate?.() };
}

/** A memory store whose read waits for the test, then fails the way a device storage error does. */
function failingReadStore(inner: KeyValueStore, withGetOrThrow: boolean) {
  let markAsked: (() => void) | null = null;
  let releaseGate: (() => void) | null = null;
  const asked = new Promise<void>((resolve) => { markAsked = resolve; });
  const gate = new Promise<void>((resolve) => { releaseGate = resolve; });
  const fail = async () => {
    markAsked?.();
    await gate;
    throw new Error("read failed");
  };
  const store: KeyValueStore = {
    ...inner,
    // A platform `get` converts a read error to null; `getOrThrow` reports the failure instead.
    get: async () => {
      if (!withGetOrThrow) return await fail();
      markAsked?.();
      await gate;
      return null;
    },
    ...(withGetOrThrow ? { getOrThrow: fail } : {}),
  };
  return { store, asked, release: () => releaseGate?.() };
}

/** A memory store whose writes can be made to fail, as a full or closed storage would. */
function failingWriteStore(inner: KeyValueStore) {
  let failing = false;
  const store: KeyValueStore = {
    ...inner,
    set: async (key, value) => {
      if (failing) throw new Error("QuotaExceededError");
      await inner.set(key, value);
    },
  };
  return { store, fail: () => { failing = true; } };
}

async function until(condition: () => boolean, ms = 1500) {
  const started = Date.now();
  while (!condition() && Date.now() - started < ms) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(condition()).toBe(true);
}

describe("SUPA-392: typing before start() loads the stored record", () => {
  test.each([
    ["offline draft", { baseline: OPENED, desired: `${OPENED}old offline words`, baseEtag: "c2.doc-1.r1", offline: true as const }],
    ["review draft", { baseline: OPENED, desired: `${OPENED}old review words`, baseEtag: "c2.doc-1.r1" }],
  ])("on 403 the pre-existing %s keeps its words alongside the early typing", async (_label, recovery) => {
    const inner = memoryStore();
    await inner.set(KEY, JSON.stringify({
      version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [], recovery,
    }));
    const delayed = delayedReadStore(inner);
    const texts: string[] = [];
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: PATH,
      scope: "private",
      initialText: OPENED,
      base: () => ({ text: OPENED, etag: "c2.doc-1.r1" }),
      draftWaitMs: 0,
      dropEarlyDraftOnRevoked: true,
      transport: {
        mint: async () => "grant",
        request: async () => { throw new Error("403"); },
      },
      store: delayed.store,
      onText: (text) => texts.push(text),
      onState: () => {},
    });
    const started = controller.start();
    await delayed.asked;
    expect(controller.state.drafting).toBe(true);
    controller.changeForHook(`${OPENED}early words`);
    expect(controller.state.text).toBe(`${OPENED}early words`);
    delayed.release();
    await started;
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.unsynced).toBe("revoked");
    expect(controller.state.recovery?.early).toBeUndefined();
    expect(controller.state.recovery?.desired).toContain("old");
    expect(controller.state.recovery?.desired).toContain("early words");
    expect(controller.state.text).toBe(controller.state.recovery?.desired);
    const stored = JSON.parse((await inner.get(KEY))!) as { recovery?: { desired: string; early?: true } };
    expect(stored.recovery?.desired).toContain("old");
    expect(stored.recovery?.desired).toContain("early words");
    expect(stored.recovery?.early).toBeUndefined();
    controller.stop();
  });

  test("pre-load typing undone before the load still keeps the stored draft on 403", async () => {
    const inner = memoryStore();
    await inner.set(KEY, JSON.stringify({
      version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [],
      recovery: { baseline: OPENED, desired: `${OPENED}old offline words`, baseEtag: "c2.doc-1.r1", offline: true },
    }));
    const delayed = delayedReadStore(inner);
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: PATH,
      scope: "private",
      initialText: OPENED,
      base: () => ({ text: OPENED, etag: "c2.doc-1.r1" }),
      draftWaitMs: 0,
      dropEarlyDraftOnRevoked: true,
      transport: {
        mint: async () => "grant",
        request: async () => { throw new Error("403"); },
      },
      store: delayed.store,
      onText: () => {},
      onState: () => {},
    });
    const started = controller.start();
    await delayed.asked;
    controller.changeForHook(`${OPENED}gone`);
    controller.changeForHook(OPENED);
    delayed.release();
    await started;
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.unsynced).toBe("revoked");
    expect(controller.state.recovery?.desired).toBe(`${OPENED}old offline words`);
    expect(controller.state.text).toBe(`${OPENED}old offline words`);
    const stored = JSON.parse((await inner.get(KEY))!) as { recovery?: { desired: string } };
    expect(stored.recovery?.desired).toBe(`${OPENED}old offline words`);
    controller.stop();
  });

  test("a stored early draft merged with pre-load typing is still dropped on 403", async () => {
    const inner = memoryStore();
    await inner.set(KEY, JSON.stringify({
      version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [],
      recovery: { baseline: OPENED, desired: `${OPENED}old early words`, baseEtag: "c2.doc-1.r1", offline: true, early: true },
    }));
    const delayed = delayedReadStore(inner);
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: PATH,
      scope: "private",
      initialText: OPENED,
      base: () => ({ text: OPENED, etag: "c2.doc-1.r1" }),
      draftWaitMs: 0,
      dropEarlyDraftOnRevoked: true,
      transport: {
        mint: async () => "grant",
        request: async () => { throw new Error("403"); },
      },
      store: delayed.store,
      onText: () => {},
      onState: () => {},
    });
    const started = controller.start();
    await delayed.asked;
    controller.changeForHook(`${OPENED}more early words`);
    delayed.release();
    await started;
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.unsynced).toBe("discarded");
    expect(controller.state.recovery).toBeUndefined();
    expect(controller.state.text).toBe(OPENED);
    expect(await inner.get(KEY)).not.toContain("early words");
    controller.stop();
  });

  test("a flag answer after the refusal keeps the merged pre-existing draft", async () => {
    const inner = memoryStore();
    await inner.set(KEY, JSON.stringify({
      version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [],
      recovery: { baseline: OPENED, desired: `${OPENED}old offline words`, baseEtag: "c2.doc-1.r1", offline: true },
    }));
    const delayed = delayedReadStore(inner);
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: PATH,
      scope: "private",
      initialText: OPENED,
      base: () => ({ text: OPENED, etag: "c2.doc-1.r1" }),
      transport: {
        mint: async () => "grant",
        request: async () => { throw new Error("403"); },
      },
      store: delayed.store,
      onText: () => {},
      onState: () => {},
    });
    const started = controller.start();
    await delayed.asked;
    controller.changeForHook(`${OPENED}early words`);
    delayed.release();
    await started;
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.unsynced).toBe("revoked");
    expect(controller.state.recovery?.desired).toContain("old offline words");
    controller.enableEarlyTyping();
    await until(() => controller.state.status === "revoked");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.unsynced).toBe("revoked");
    expect(controller.state.recovery?.early).toBeUndefined();
    expect(controller.state.recovery?.desired).toContain("old offline words");
    expect(controller.state.recovery?.desired).toContain("early words");
    expect(controller.state.text).toBe(controller.state.recovery?.desired);
    const stored = JSON.parse((await inner.get(KEY))!) as { recovery?: { desired: string; early?: true } };
    expect(stored.recovery?.desired).toContain("old offline words");
    expect(stored.recovery?.desired).toContain("early words");
    expect(stored.recovery?.early).toBeUndefined();
    controller.stop();
  });
});

describe("SUPA-392: a failed device read during pre-load typing", () => {
  const drafts: [string, { baseline: string; desired: string; baseEtag: string; offline?: true }, boolean][] = [
    ["offline draft / getOrThrow rejects", { baseline: OPENED, desired: `${OPENED}old offline words`, baseEtag: "c2.doc-1.r1", offline: true }, true],
    ["offline draft / get throws", { baseline: OPENED, desired: `${OPENED}old offline words`, baseEtag: "c2.doc-1.r1", offline: true }, false],
    ["review draft / getOrThrow rejects", { baseline: OPENED, desired: `${OPENED}old review words`, baseEtag: "c2.doc-1.r1" }, true],
  ];

  test.each(drafts)("a failed read keeps the stored %s record untouched and sends nothing", async (_label, recovery, withGetOrThrow) => {
    const inner = memoryStore();
    const stored = { version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [], recovery };
    await inner.set(KEY, JSON.stringify(stored));
    const failing = failingReadStore(inner, withGetOrThrow);
    let requests = 0;
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: PATH,
      scope: "private",
      initialText: OPENED,
      base: () => ({ text: OPENED, etag: "c2.doc-1.r1" }),
      draftWaitMs: 0,
      dropEarlyDraftOnRevoked: true,
      transport: {
        mint: async () => "grant",
        request: async () => { requests += 1; throw new Error("403"); },
      },
      store: failing.store,
      onText: () => {},
      onState: () => {},
    });
    const started = controller.start();
    await failing.asked;
    expect(controller.state.drafting).toBe(true);
    controller.changeForHook(`${OPENED}early words`);
    expect(controller.state.text).toBe(`${OPENED}early words`);
    failing.release();
    await started;
    expect(requests).toBe(0);
    expect(controller.state.status).toBe("error");
    expect(controller.state.unsynced).toBe("unstored");
    expect(controller.state.text).toBe(`${OPENED}early words`);
    expect(controller.state.recovery?.desired).toBe(`${OPENED}early words`);
    expect(JSON.parse((await inner.get(KEY))!)).toEqual(stored);
    controller.stop();
  });

  test("a failed read keeps stored pending updates and snapshot untouched", async () => {
    const inner = memoryStore();
    const stored = {
      version: 1, documentId: "doc-1", etag: "c2.doc-1.r1",
      snapshot: "c25uYXBzaG90", pending: [{ id: "p1", update: "cHVuZA==" }],
    };
    await inner.set(KEY, JSON.stringify(stored));
    const failing = failingReadStore(inner, true);
    let requests = 0;
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: PATH,
      scope: "private",
      initialText: OPENED,
      base: () => ({ text: OPENED, etag: "c2.doc-1.r1" }),
      draftWaitMs: 0,
      dropEarlyDraftOnRevoked: true,
      transport: {
        mint: async () => "grant",
        request: async () => { requests += 1; throw new Error("403"); },
      },
      store: failing.store,
      onText: () => {},
      onState: () => {},
    });
    const started = controller.start();
    await failing.asked;
    controller.changeForHook(`${OPENED}early words`);
    failing.release();
    await started;
    expect(requests).toBe(0);
    expect(controller.state.unsynced).toBe("unstored");
    expect(JSON.parse((await inner.get(KEY))!)).toEqual(stored);
    controller.stop();
  });

  test("stopping while the clearing write is in flight does not apply the drop", async () => {
    let refuseRead: (() => void) | null = null;
    const inner = memoryStore();
    const waiting: (() => void)[] = [];
    let gated = false;
    const store: KeyValueStore = {
      ...inner,
      set: async (key, value) => {
        if (gated) await new Promise<void>((resolve) => { waiting.push(resolve); });
        await inner.set(key, value);
      },
    };
    const texts: string[] = [];
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: PATH,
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
    void controller.start();
    for (let i = 0; i < 50 && refuseRead === null; i += 1) await Promise.resolve();
    expect(refuseRead).not.toBeNull();
    controller.changeForHook(`${OPENED}hello`);
    for (let i = 0; i < 50 && !(await inner.get(KEY))?.includes("hello"); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(await inner.get(KEY)).toContain("hello");
    gated = true;
    refuseRead!();
    await until(() => waiting.length > 0);
    controller.stop();
    waiting[0]!();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(texts).not.toContain(OPENED);
    expect(texts.at(-1)).toBe(`${OPENED}hello`);
  });

  test("a refused early draft over an older stored early draft reports unstored when the new words were not stored", async () => {
    const inner = memoryStore();
    const old = { baseline: OPENED, desired: `${OPENED}old`, baseEtag: "c2.doc-1.r1", offline: true as const, early: true as const };
    const stored = { version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [], recovery: old };
    await inner.set(KEY, JSON.stringify(stored));
    const failing = failingWriteStore(inner);
    failing.fail();
    const delayed = delayedReadStore(failing.store);
    let requests = 0;
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: PATH,
      scope: "private",
      initialText: `${OPENED}old`,
      base: () => ({ text: `${OPENED}old`, etag: "c2.doc-1.r1" }),
      draftWaitMs: 0,
      dropEarlyDraftOnRevoked: true,
      transport: {
        mint: async () => "grant",
        request: async () => { requests += 1; throw new Error("403"); },
      },
      store: delayed.store,
      onText: () => {},
      onState: () => {},
    });
    const started = controller.start();
    await delayed.asked;
    controller.changeForHook(`${OPENED}old new words`);
    delayed.release();
    await started;
    expect(requests).toBe(1);
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.unsynced).toBe("unstored");
    expect(controller.state.text).toBe(`${OPENED}old new words`);
    const kept = JSON.parse((await inner.get(KEY))!) as { recovery?: { desired: string } };
    expect(kept.recovery?.desired).toBe(`${OPENED}old`);
    controller.stop();
  });

  test("a refused early draft that was never stored reports unstored, not revoked", async () => {
    const inner = memoryStore();
    const stored = { version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [] };
    await inner.set(KEY, JSON.stringify(stored));
    const failing = failingWriteStore(inner);
    failing.fail();
    const delayed = delayedReadStore(failing.store);
    let requests = 0;
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: PATH,
      scope: "private",
      initialText: OPENED,
      base: () => ({ text: OPENED, etag: "c2.doc-1.r1" }),
      draftWaitMs: 0,
      dropEarlyDraftOnRevoked: true,
      transport: {
        mint: async () => "grant",
        request: async () => { requests += 1; throw new Error("403"); },
      },
      store: delayed.store,
      onText: () => {},
      onState: () => {},
    });
    const started = controller.start();
    await delayed.asked;
    controller.changeForHook(`${OPENED}early words`);
    delayed.release();
    await started;
    expect(requests).toBe(1);
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.unsynced).toBe("unstored");
    expect(controller.state.text).toBe(`${OPENED}early words`);
    const kept = JSON.parse((await inner.get(KEY))!) as { recovery?: unknown };
    expect(kept.recovery).toBeUndefined();
    controller.stop();
  });

});

describe("SUPA-392: a refused early draft whose clearing write fails", () => {
  test("is kept and reported as kept, not discarded, while the device still holds it", async () => {
    let refuseRead: (() => void) | null = null;
    const inner = memoryStore();
    const failing = failingWriteStore(inner);
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: PATH,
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
      store: failing.store,
      onText: () => {},
      onState: () => {},
    });
    const started = controller.start();
    for (let i = 0; i < 50 && refuseRead === null; i += 1) await Promise.resolve();
    expect(refuseRead).not.toBeNull();
    controller.changeForHook(`${OPENED}hello`);
    for (let i = 0; i < 50 && !(await inner.get(KEY))?.includes("hello"); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(await inner.get(KEY)).toContain("hello");
    failing.fail();
    refuseRead!();
    await started;
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.unsynced).toBe("revoked");
    expect(controller.state.text).toBe(`${OPENED}hello`);
    expect(controller.state.recovery?.desired).toBe(`${OPENED}hello`);
    expect(await inner.get(KEY)).toContain("hello");
    controller.stop();
  });

  test("the hook's message says the words are kept, never that they were not kept", async () => {
    let refuseRead: (() => void) | null = null;
    const fetcher = (async () => await new Promise<Response>((resolve) => {
      refuseRead = () => resolve({ ok: false, status: 403, json: async () => ({ error: "forbidden" }) } as Response);
    })) as typeof fetch;
    mockFlags = [KEEP_EARLY_TYPING_FLAG];
    globalThis.fetch = fetcher;
    let latest: DurableCollaboration | undefined;
    function Probe() {
      latest = useCollaboration({
        workspaceId: "workspace",
        endpoint: "https://gateway.example/mcp",
        path: PATH,
        scope: "private",
        initialText: () => OPENED,
        initialEtag: () => "c2.doc-1.r1",
        editable: true,
        onText: () => {},
      } satisfies UseCollaborationOptions);
      return null;
    }
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(createElement(Probe));
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(latest?.drafting).toBe(true);
      act(() => latest!.onChange(`${OPENED}hello`));
      for (let i = 0; i < 50; i += 1) {
        const values = Array.from({ length: window.localStorage.length }, (_v, at) => window.localStorage.getItem(window.localStorage.key(at)!) ?? "");
        if (values.some((value) => value.includes("hello"))) break;
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      }
      for (let i = 0; i < 50 && refuseRead === null; i += 1) await Promise.resolve();
      expect(refuseRead).not.toBeNull();
      const original = Storage.prototype.setItem;
      const spy = jest.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
        if (String(key).includes("collaboration")) throw new Error("QuotaExceededError");
        return original.call(this, key, value);
      });
      try {
        await act(async () => {
          refuseRead!();
          for (let i = 0; i < 50 && latest?.status !== "revoked"; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
        });
        expect(latest?.status).toBe("revoked");
        expect(latest?.unsynced).toBe("revoked");
        expect(latest?.recovery?.desired).toBe(`${OPENED}hello`);
        expect(latest?.text).toBe(`${OPENED}hello`);
        expect(latest?.message).toBe("Your collaboration access was revoked; local edits are kept on this device.");
        expect(latest?.message).not.toContain("not kept");
      } finally {
        spy.mockRestore();
      }
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  test("a refused early draft whose writes always failed reports unstored in memory, not kept on device", async () => {
    let refuseRead: (() => void) | null = null;
    const fetcher = (async () => await new Promise<Response>((resolve) => {
      refuseRead = () => resolve({ ok: false, status: 403, json: async () => ({ error: "forbidden" }) } as Response);
    })) as typeof fetch;
    mockFlags = [KEEP_EARLY_TYPING_FLAG];
    globalThis.fetch = fetcher;
    let latest: DurableCollaboration | undefined;
    function Probe() {
      latest = useCollaboration({
        workspaceId: "workspace",
        endpoint: "https://gateway.example/mcp",
        path: PATH,
        scope: "private",
        initialText: () => OPENED,
        initialEtag: () => "c2.doc-1.r1",
        editable: true,
        onText: () => {},
      } satisfies UseCollaborationOptions);
      return null;
    }
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const original = Storage.prototype.setItem;
    const spy = jest.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (String(key).includes("collaboration")) throw new Error("QuotaExceededError");
      return original.call(this, key, value);
    });
    try {
      await act(async () => {
        root.render(createElement(Probe));
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(latest?.drafting).toBe(true);
      act(() => latest!.onChange(`${OPENED}early words`));
      for (let i = 0; i < 50 && refuseRead === null; i += 1) await Promise.resolve();
      expect(refuseRead).not.toBeNull();
      await act(async () => {
        refuseRead!();
        for (let i = 0; i < 50 && latest?.status !== "revoked"; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
      });
      expect(latest?.status).toBe("revoked");
      expect(latest?.unsynced).toBe("unstored");
      expect(latest?.message).toBe("Saved in memory; local storage or sync failed, so keep this note open until it recovers.");
      expect(latest?.message).not.toContain("kept on this device");
    } finally {
      spy.mockRestore();
      act(() => root.unmount());
      host.remove();
    }
  });
});
