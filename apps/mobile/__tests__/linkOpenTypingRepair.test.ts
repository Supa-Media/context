/**
 * @jest-environment jsdom
 */

/**
 * SUPA-392: repair after a failed device read. A failed read keeps the held
 * early draft in memory and leaves the controller unloaded; repair must retry
 * the read (never sending over or overwriting the unread record), then merge
 * the stored draft and early typing, persist normally, and honour refusals.
 */

import { beforeEach, describe, expect, test } from "@jest/globals";
import { memoryStore, type KeyValueStore } from "../features/offline/memory";
import { scopedKeyFor } from "../features/offline/keys";
import { createSharedDoc } from "../features/console/presence/sharedDoc";
import { noteAnswered } from "../features/console/collaboration/replacedNote";
import { supersededKey } from "../features/console/collaboration/record";
import { DurableCollaborationController, type CollaborationResponse } from "../features/console/collaboration/durable";

const PATH = "notes/a.md";
const OPENED = "# Topic\n\n";
const KEY = scopedKeyFor("collaboration", "private", "workspace", PATH);

beforeEach(() => {
  Object.defineProperty(globalThis, "crypto", { value: require("node:crypto").webcrypto, configurable: true });
});

/** A memory store whose reads fail until `recover()`, counting read attempts. */
function failingUntilRecoveredStore(inner: KeyValueStore) {
  let failing = true;
  let reads = 0;
  const store: KeyValueStore = {
    ...inner,
    get: async (key) => (failing ? null : inner.get(key)),
    getOrThrow: async (key) => {
      reads += 1;
      if (failing) throw new Error("read failed");
      return inner.get(key);
    },
  };
  return { store, reads: () => reads, recover: () => { failing = false; } };
}

/** A memory store whose read waits for the test, then fails the way a device storage error does. */
function failingReadStore(inner: KeyValueStore) {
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
    getOrThrow: async () => {
      markAsked?.();
      await gate;
      throw new Error("read failed");
    },
  };
  return { store, asked, release: () => releaseGate?.() };
}

function sharedWith(text: string) {
  const shared = createSharedDoc({});
  shared.doc.transact(() => shared.text.insert(0, text), "server");
  return shared;
}

async function until(condition: () => boolean, ms = 1500) {
  const started = Date.now();
  while (!condition() && Date.now() - started < ms) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(condition()).toBe(true);
}

describe("SUPA-392: repair after a failed device read", () => {
  const OFFLINE = {
    baseline: OPENED,
    desired: `${OPENED}old offline words`,
    baseEtag: "c2.doc-1.r1",
    offline: true as const,
  };

  function controllerWith(
    store: KeyValueStore,
    request: (body: Record<string, unknown>) => Promise<CollaborationResponse>,
    onText?: (text: string) => void,
    extra?: { online?: () => boolean; baseText?: string },
  ) {
    const baseText = extra?.baseText ?? OPENED;
    return new DurableCollaborationController({
      workspaceId: "workspace",
      path: PATH,
      scope: "private",
      initialText: baseText,
      base: () => ({ text: baseText, etag: "c2.doc-1.r1" }),
      draftWaitMs: 0,
      dropEarlyDraftOnRevoked: true,
      ...(extra?.online === undefined ? {} : { online: extra.online }),
      transport: { mint: async () => "grant", request: async (_token, body) => request(body as Record<string, unknown>) },
      store,
      onText: onText ?? (() => {}),
      onState: () => {},
    });
  }

  test("a repair while the read still fails retries the read, sends nothing and keeps the stored record", async () => {
    const inner = memoryStore();
    const stored = { version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [], recovery: OFFLINE };
    await inner.set(KEY, JSON.stringify(stored));
    let reads = 0;
    let fail = true;
    const store: KeyValueStore = {
      ...inner,
      get: async (key) => (fail ? null : inner.get(key)),
      getOrThrow: async (key) => {
        reads += 1;
        if (fail) throw new Error("read failed");
        return inner.get(key);
      },
    };
    let requests = 0;
    const controller = controllerWith(store, async () => { requests += 1; throw new Error("403"); });
    await controller.start();
    expect(controller.state.status).toBe("error");
    controller.changeForHook(`${OPENED}early words`);
    expect(controller.state.unsynced).toBe("unstored");
    const before = reads;
    controller.repairForHook();
    await until(() => reads > before);
    expect(requests).toBe(0);
    expect(controller.state.status).toBe("error");
    expect(controller.state.unsynced).toBe("unstored");
    expect(controller.state.text).toBe(`${OPENED}early words`);
    expect(JSON.parse((await inner.get(KEY))!)).toEqual(stored);
    controller.stop();
  });

  test("a repair after the read recovers merges the stored draft with early typing, sends once and saves", async () => {
    const inner = memoryStore();
    const stored = { version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [], recovery: OFFLINE };
    await inner.set(KEY, JSON.stringify(stored));
    const failing = failingUntilRecoveredStore(inner);
    const bodies: Record<string, unknown>[] = [];
    const controller = controllerWith(failing.store, async (body) => {
      bodies.push(body);
      const text = (body.replacement as { text: string }).text;
      return { documentId: "doc-1", update: sharedWith(text).snapshot(), text, etag: "c2.doc-1.r2" };
    });
    await controller.start();
    expect(controller.state.status).toBe("error");
    controller.changeForHook(`${OPENED}early words`);
    expect(controller.state.unsynced).toBe("unstored");
    failing.recover();
    controller.repairForHook();
    await until(() => controller.state.status === "saved" && controller.state.recovery === undefined);
    expect(bodies).toHaveLength(1);
    const replacement = bodies[0]!.replacement as { expectedEtag: string; text: string; unseen?: boolean };
    expect(replacement.expectedEtag).toBe("c2.doc-1.r1");
    expect(replacement.text).toContain("old offline words");
    expect(replacement.text).toContain("early words");
    const saved = JSON.parse((await inner.get(KEY))!) as { documentId: string; etag: string; recovery?: unknown };
    expect(saved.documentId).toBe("doc-1");
    expect(saved.etag).toBe("c2.doc-1.r2");
    expect(saved.recovery).toBeUndefined();
    expect(controller.state.unsynced).toBeUndefined();
    controller.stop();
  });

  test("a refused early draft after the read recovers is discarded, not claimed kept", async () => {
    const inner = memoryStore();
    const failing = failingUntilRecoveredStore(inner);
    let requests = 0;
    const controller = controllerWith(failing.store, async () => { requests += 1; throw new Error("403"); });
    await controller.start();
    expect(controller.state.status).toBe("error");
    controller.changeForHook(`${OPENED}early words`);
    failing.recover();
    controller.repairForHook();
    await until(() => controller.state.status === "revoked");
    expect(requests).toBe(1);
    expect(controller.state.unsynced).toBe("discarded");
    expect(controller.state.text).toBe(OPENED);
    expect(controller.state.recovery).toBeUndefined();
    const stored = JSON.parse((await inner.get(KEY))!) as { recovery?: unknown };
    expect(stored.recovery).toBeUndefined();
    controller.stop();
  });

  test("a 409 after the read recovers keeps the stored snapshot, pending update and draft under the superseded key", async () => {
    const inner = memoryStore();
    const stored = {
      version: 1, documentId: "doc-1", etag: "c2.doc-1.r1",
      snapshot: sharedWith(`${OPENED}old server words`).snapshot(),
      pending: [{ id: "p1", update: "cHVuZA==" }],
      recovery: OFFLINE,
    };
    await inner.set(KEY, JSON.stringify(stored));
    const failing = failingUntilRecoveredStore(inner);
    const bodies: Record<string, unknown>[] = [];
    const controller = controllerWith(failing.store, async (body) => {
      bodies.push(body);
      if (body.replacement !== undefined) throw new Error("409");
      return { documentId: "doc-2", update: sharedWith(`${OPENED}new note`).snapshot(), text: `${OPENED}new note`, etag: "c2.doc-2.r1" };
    });
    await controller.start();
    controller.changeForHook(`${OPENED}early words`);
    failing.recover();
    controller.repairForHook();
    for (let i = 0; i < 100 && !((await inner.get(KEY)) ?? "").includes("doc-2"); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(bodies).toHaveLength(2);
    const replacement = bodies[0]!.replacement as { text: string };
    expect(replacement.text).toContain("old offline words");
    expect(replacement.text).toContain("early words");
    expect(bodies[1]!.replacement).toBeUndefined();
    const superseded = JSON.parse((await inner.get(supersededKey(KEY, stored as never)))!) as {
      documentId: string; snapshot: string; pending: { id: string }[]; recovery?: { desired: string };
    };
    expect(superseded.documentId).toBe("doc-1");
    expect(superseded.snapshot).toBe(stored.snapshot);
    expect(superseded.pending).toEqual(stored.pending);
    expect(superseded.recovery?.desired).toContain("old offline words");
    expect(superseded.recovery?.desired).toContain("early words");
    expect(JSON.parse((await inner.get(KEY))!)).toMatchObject({ documentId: "doc-2" });
  });

  test("a repair while the first read is pending waits for it; the late failure sends nothing and keeps drafting", async () => {
    const inner = memoryStore();
    const stored = { version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [], recovery: OFFLINE };
    await inner.set(KEY, JSON.stringify(stored));
    const failing = failingReadStore(inner);
    let requests = 0;
    const controller = controllerWith(failing.store, async () => { requests += 1; throw new Error("403"); });
    const started = controller.start();
    await failing.asked;
    controller.changeForHook(`${OPENED}early words`);
    controller.repairForHook();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(requests).toBe(0);
    failing.release();
    await started;
    expect(requests).toBe(0);
    expect(controller.state.status).toBe("error");
    expect(controller.state.unsynced).toBe("unstored");
    expect(controller.state.drafting).toBe(true);
    expect(JSON.parse((await inner.get(KEY))!)).toEqual(stored);
    controller.stop();
  });

  test("a stored shared snapshot with early typing discards it on a 403 to the read", async () => {
    const inner = memoryStore();
    const cache = `${OPENED}cached words`;
    const stored = { version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: sharedWith(cache).snapshot(), pending: [{ id: "p1", update: "cHVuZA==" }] };
    await inner.set(KEY, JSON.stringify(stored));
    let release: (() => void) | null = null;
    const store: KeyValueStore = {
      ...inner,
      getOrThrow: async (key) => {
        await new Promise<void>((resolve) => { release = resolve; });
        return inner.get(key);
      },
    };
    const bodies: Record<string, unknown>[] = [];
    const controller = controllerWith(store, async (body) => {
      bodies.push(body);
      throw new Error("403");
    }, undefined, { baseText: cache });
    const started = controller.start();
    for (let i = 0; i < 50 && release === null; i += 1) await Promise.resolve();
    expect(release).not.toBeNull();
    controller.changeForHook(`${cache}hello`);
    expect(controller.state.text).toBe(`${cache}hello`);
    release!();
    await started;
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.replacement).toBeUndefined();
    expect(bodies[0]!.update).toBeUndefined();
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.unsynced).toBe("discarded");
    expect(controller.state.text).toBe(cache);
    expect(controller.state.recovery).toBeUndefined();
    expect(controller.state.pending).toBe(stored.pending.length);
    const kept = JSON.parse((await inner.get(KEY))!) as { snapshot: string; pending: unknown[]; recovery?: unknown };
    expect(kept.snapshot).toBe(stored.snapshot);
    expect(kept.pending).toEqual(stored.pending);
    expect(kept.recovery).toBeUndefined();
    controller.stop();
  });

  test("a stored shared snapshot with early typing discards it when the read answers 200 and the write 403", async () => {
    const inner = memoryStore();
    const cache = `${OPENED}cached words`;
    const stored = { version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: sharedWith(cache).snapshot(), pending: [] };
    await inner.set(KEY, JSON.stringify(stored));
    let release: (() => void) | null = null;
    const store: KeyValueStore = {
      ...inner,
      getOrThrow: async (key) => {
        await new Promise<void>((resolve) => { release = resolve; });
        return inner.get(key);
      },
    };
    const bodies: Record<string, unknown>[] = [];
    const controller = controllerWith(store, async (body) => {
      bodies.push(body);
      if (body.replacement !== undefined || body.update !== undefined) throw new Error("403");
      return { documentId: "doc-1", update: sharedWith(cache).snapshot(), text: cache, etag: "c2.doc-1.r2" };
    }, undefined, { baseText: cache });
    const started = controller.start();
    for (let i = 0; i < 50 && release === null; i += 1) await Promise.resolve();
    expect(release).not.toBeNull();
    controller.changeForHook(`${cache}hello`);
    release!();
    await started;
    await until(() => controller.state.status === "revoked");
    expect(bodies).toHaveLength(2);
    expect(bodies[0]!.replacement).toBeUndefined();
    expect(bodies[0]!.update).toBeUndefined();
    expect((bodies[1]!.replacement as { text: string }).text).toContain("hello");
    expect(controller.state.unsynced).toBe("discarded");
    expect(controller.state.text).toBe(cache);
    expect(controller.state.recovery).toBeUndefined();
    expect(controller.state.pending).toBe(0);
    const kept = JSON.parse((await inner.get(KEY))!) as { snapshot: string; pending: unknown[]; recovery?: unknown };
    expect(kept.snapshot).toBe(stored.snapshot);
    expect(kept.pending).toEqual([]);
    expect(kept.recovery).toBeUndefined();
    controller.stop();
  });

  test("a repair after a failed read keeps a stored shared snapshot clean when early typing is refused", async () => {
    const inner = memoryStore();
    const cache = `${OPENED}cached words`;
    const stored = { version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: sharedWith(cache).snapshot(), pending: [] };
    await inner.set(KEY, JSON.stringify(stored));
    const failing = failingUntilRecoveredStore(inner);
    const bodies: Record<string, unknown>[] = [];
    const controller = controllerWith(failing.store, async (body) => {
      bodies.push(body);
      throw new Error("403");
    }, undefined, { baseText: cache });
    await controller.start();
    expect(controller.state.status).toBe("error");
    controller.changeForHook(`${cache}early words`);
    failing.recover();
    controller.repairForHook();
    await until(() => controller.state.status === "revoked");
    expect(bodies).toHaveLength(1);
    expect(controller.state.unsynced).toBe("discarded");
    expect(controller.state.text).toBe(cache);
    expect(controller.state.recovery).toBeUndefined();
    expect(controller.state.pending).toBe(0);
    const kept = JSON.parse((await inner.get(KEY))!) as { snapshot: string; pending: unknown[]; recovery?: unknown };
    expect(kept.snapshot).toBe(stored.snapshot);
    expect(kept.pending).toEqual([]);
    expect(kept.recovery).toBeUndefined();
    controller.stop();
  });

  test("a failed local write does not hold back the authorized replacement for early words", async () => {
    const inner = memoryStore();
    const stored = { version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [] };
    await inner.set(KEY, JSON.stringify(stored));
    let failRead = true;
    let failWrites = true;
    const store: KeyValueStore = {
      ...inner,
      set: async (key, value) => {
        if (failWrites) throw new Error("QuotaExceededError");
        await inner.set(key, value);
      },
      getOrThrow: async (key) => {
        if (failRead) throw new Error("read failed");
        return inner.get(key);
      },
    };
    const bodies: Record<string, unknown>[] = [];
    let serverText = "";
    const controller = controllerWith(store, async (body) => {
      bodies.push(body);
      const text = String((body.replacement as { text?: string } | undefined)?.text ?? "");
      if (text !== "") serverText = text;
      return { documentId: "doc-1", update: sharedWith(text || OPENED).snapshot(), text: text || OPENED, etag: "c2.doc-1.r2" };
    });
    await controller.start();
    expect(controller.state.status).toBe("error");
    controller.changeForHook(`${OPENED}early words`);
    failRead = false;
    controller.repairForHook();
    await until(() => bodies.length === 1);
    expect((bodies[0]!.replacement as { text: string }).text).toBe(`${OPENED}early words`);
    expect(serverText).toBe(`${OPENED}early words`);
    controller.stop();
  });

  test("recovering a failed read onto an unchanged stored offline draft clears the storage error while offline", async () => {
    const inner = memoryStore();
    const stored = { version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [], recovery: OFFLINE };
    await inner.set(KEY, JSON.stringify(stored));
    const failing = failingUntilRecoveredStore(inner);
    let online = true;
    let requests = 0;
    const controller = controllerWith(failing.store, async () => { requests += 1; throw new Error("403"); }, undefined, { online: () => online });
    await controller.start();
    expect(controller.state.status).toBe("error");
    failing.recover();
    online = false;
    controller.repairForHook();
    await until(() => controller.state.status === "offline");
    expect(controller.state.unsynced).toBe("offline");
    expect(requests).toBe(0);
    expect(JSON.parse((await inner.get(KEY))!)).toEqual(stored);
    controller.stop();
  });

  test.each([
    ["offline", false],
    ["a failing remote read", true],
  ])("recovering a failed read onto a stored shared snapshot with %s clears the storage error", async (_label, isOnline) => {
    const inner = memoryStore();
    const cache = `${OPENED}cached words`;
    const stored = { version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: sharedWith(cache).snapshot(), pending: [] };
    await inner.set(KEY, JSON.stringify(stored));
    const failing = failingUntilRecoveredStore(inner);
    let requests = 0;
    const controller = controllerWith(failing.store, async () => {
      requests += 1;
      throw new TypeError("network down");
    }, undefined, { online: () => isOnline, baseText: cache });
    await controller.start();
    expect(controller.state.status).toBe("error");
    failing.recover();
    controller.repairForHook();
    await until(() => controller.state.status === "offline");
    expect(controller.state.status).toBe("offline");
    expect(controller.state.unsynced).toBeUndefined();
    expect(controller.state.text).toBe(cache);
    expect(requests).toBe(isOnline ? 1 : 0);
    expect(JSON.parse((await inner.get(KEY))!)).toEqual(stored);
    controller.stop();
  });

  test("early typing over a stale cached snapshot is discarded on 403 and never sent once access returns", async () => {
    const inner = memoryStore();
    const cached = `${OPENED}old cached`;
    const newer = `${OPENED}newer server words`;
    const stored = { version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: sharedWith(cached).snapshot(), pending: [] };
    await inner.set(KEY, JSON.stringify(stored));
    let release: (() => void) | null = null;
    const store: KeyValueStore = {
      ...inner,
      getOrThrow: async (key) => {
        await new Promise<void>((resolve) => { release = resolve; });
        return inner.get(key);
      },
    };
    const bodies: Record<string, unknown>[] = [];
    const base = { text: newer, etag: "c2.doc-1.r2" };
    const controller = new DurableCollaborationController({
      workspaceId: "workspace",
      path: PATH,
      scope: "private",
      initialText: newer,
      base: () => base,
      draftWaitMs: 0,
      dropEarlyDraftOnRevoked: true,
      transport: { mint: async () => "grant", request: async (_token, body) => { bodies.push(body as Record<string, unknown>); throw new Error("403"); } },
      store,
      onText: () => {},
      onState: () => {},
    });
    const started = controller.start();
    for (let i = 0; i < 50 && release === null; i += 1) await Promise.resolve();
    expect(release).not.toBeNull();
    controller.changeForHook(`${newer} early`);
    release!();
    await started;
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.replacement).toBeUndefined();
    expect(bodies[0]!.update).toBeUndefined();
    expect(controller.state.status).toBe("revoked");
    expect(controller.state.unsynced).toBe("discarded");
    expect(controller.state.text).toBe(newer);
    expect(controller.state.pending).toBe(0);
    expect(controller.state.recovery).toBeUndefined();
    const kept = JSON.parse((await inner.get(KEY))!) as { pending: unknown[]; recovery?: unknown };
    expect(kept.pending).toEqual([]);
    expect(kept.recovery).toBeUndefined();
    expect(JSON.stringify(kept)).not.toContain("early");
    controller.stop();

    const laterBodies: Record<string, unknown>[] = [];
    const server = sharedWith(newer);
    const later = new DurableCollaborationController({
      workspaceId: "workspace",
      path: PATH,
      scope: "private",
      initialText: newer,
      base: () => base,
      draftWaitMs: 0,
      dropEarlyDraftOnRevoked: true,
      transport: {
        mint: async () => "grant",
        request: async (_token, body) => {
          laterBodies.push(body as Record<string, unknown>);
          return { documentId: "doc-1", update: server.snapshot(), text: newer, etag: "c2.doc-1.r2" };
        },
      },
      store: inner,
      onText: () => {},
      onState: () => {},
    });
    await later.start();
    expect(laterBodies.some((body) => body.replacement !== undefined || body.update !== undefined)).toBe(false);
    later.stop();
  });

  test("noteAnswered settles for a failed-read controller without overwriting the unread record", async () => {
    const inner = memoryStore();
    const stored = { version: 1, documentId: "doc-1", etag: "c2.doc-1.r1", snapshot: "", pending: [], recovery: OFFLINE };
    await inner.set(KEY, JSON.stringify(stored));
    const failing = failingReadStore(inner);
    const controller = controllerWith(failing.store, async () => { throw new Error("403"); });
    const started = controller.start();
    await failing.asked;
    controller.changeForHook(`${OPENED}early words`);
    failing.release();
    await started;
    const settled = await Promise.race([
      noteAnswered(inner, KEY, { text: `${OPENED}other note`, etag: "c2.doc-2.r1" }).then(() => "settled"),
      new Promise<string>((resolve) => setTimeout(() => resolve("timeout"), 250)),
    ]);
    expect(settled).toBe("settled");
    expect(JSON.parse((await inner.get(KEY))!)).toEqual(stored);
    controller.stop();
  });
});
