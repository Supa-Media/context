/**
 * SUPA-528: a cancelled or superseded folder read rejects with `ReadCancelled`
 * and is never an empty folder or loading body, so callers never clear live rows.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { createFolderReadQueue, ReadCancelled } from "../features/console/files/folderReadQueue";
import { cachedBody, cachedFolder, cachedFront, forgetPageCache, preloadFronts, readAbout, readFolder, readFronts } from "../features/console/files/folderPage/pageCache";
import type { ListNote } from "../features/console/files/listBlock/model";
import { folderListSource } from "../features/offline/folderListSource";
import { announceBucketWrite } from "../features/console/files/bucketWrites";
import { buildFixture, deferred, makeSource, newRecorder, sleep } from "./folderReadFixture";

afterEach(() => {
  forgetPageCache();
});

describe("folder reads cancelled or superseded (SUPA-528)", () => {
  test("a cancelled folder read rejects ReadCancelled, never as an empty list, and leaves the cache alone", async () => {
    forgetPageCache();
    const fixture = buildFixture(false);
    const queue = createFolderReadQueue({ enabled: true, limit: 2 });
    const source = makeSource(fixture, queue, newRecorder(), { latencyMs: 0 });
    const controller = new AbortController();
    const reading = readFolder(source, fixture.target, false, { priority: "page", signal: controller.signal });
    controller.abort();
    await expect(reading).rejects.toBeInstanceOf(ReadCancelled);
    expect(cachedFolder(source, fixture.target)).toBeUndefined();
  });

  test("a cancelled about read rejects ReadCancelled, never as loading or missing, and caches nothing", async () => {
    forgetPageCache();
    const fixture = buildFixture(false);
    const queue = createFolderReadQueue({ enabled: true, limit: 2 });
    const source = makeSource(fixture, queue, newRecorder(), { latencyMs: 0 });
    const path = `${fixture.target}/about.md`;
    const controller = new AbortController();
    const reading = readAbout(source, path, false, { priority: "page", signal: controller.signal });
    controller.abort();
    await expect(reading).rejects.toBeInstanceOf(ReadCancelled);
    expect(cachedBody(source, path)).toBeUndefined();
  });

  test("a superseded queued folder read's live caller resolves with the newer read and it stays cached", async () => {
    forgetPageCache();
    const fixture = buildFixture(false);
    const queue = createFolderReadQueue({ enabled: true, limit: 1 });
    const hold = deferred<void>();
    const held = queue.run("hold", { priority: "page" }, () => hold.promise);
    const source = makeSource(fixture, queue, newRecorder(), { latencyMs: 0 });
    const stop = source.subscribe?.(() => {});
    try {
      const old = readFolder(source, fixture.target, false, { priority: "page" });
      while (queue.stats().queued === 0) await sleep(0);
      announceBucketWrite({ workspaceId: "ws-test", path: `${fixture.target}/plan.md` });
      const fresh = readFolder(source, fixture.target, true, { priority: "page" });
      hold.resolve();
      await held;
      const [oldRead, read] = await Promise.all([old, fresh]);
      expect(oldRead.complete).toBe(true);
      expect(read.complete).toBe(true);
      expect(oldRead.notes.map((note) => note.path).sort()).toEqual(read.notes.map((note) => note.path).sort());
      expect(cachedFolder(source, fixture.target)?.notes.map((note) => note.path).sort()).toEqual(read.notes.map((note) => note.path).sort());
    } finally {
      hold.resolve();
      stop?.();
      await held.catch(() => undefined);
    }
  });

  test("a queued body read superseded by a newer epoch resolves with the newer body, never missing", async () => {
    forgetPageCache();
    const queue = createFolderReadQueue({ enabled: true, limit: 1 });
    const hold = deferred<void>();
    const held = queue.run("hold", { priority: "page" }, () => hold.promise);
    const path = "projects/p/lifecycle.csv";
    let text = "status\nold";
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
      queue,
      online: () => true,
      openMirror: async () => null,
      needed: async () => () => new Set<string>(),
      io: {
        folderNotes: async () => ({ available: false, notes: [], cursor: null, missing: [] }),
        readNotes: async () => [],
        peekNote: async () => ({ text, encrypted: false }),
        readNote: async (at) => ({ path: at, text, etag: "e", visibility: "team" as const, inherited: "team" as const, exception: false, readOnly: false }),
        writeNote: async (at) => ({ path: at }),
      },
    });
    const stop = source.subscribe?.(() => {});
    try {
      const old = readAbout(source, path, false, { priority: "page" });
      for (let at = 0; at < 20 && queue.stats().queued === 0; at += 1) await sleep(0);
      expect(queue.stats().queued).toBe(1);
      text = "status\nnew";
      announceBucketWrite({ workspaceId: "ws-test", path });
      const fresh = readAbout(source, path, true, { priority: "page" });
      hold.resolve();
      await held;
      const [oldBody, newBody] = await Promise.all([old, fresh]);
      expect(oldBody).toEqual({ kind: "text", text: "status\nnew" });
      expect(newBody).toEqual({ kind: "text", text: "status\nnew" });
      expect(cachedBody(source, path)).toEqual({ kind: "text", text: "status\nnew" });
    } finally {
      hold.resolve();
      stop?.();
      await held.catch(() => undefined);
    }
  });

  test.each([false, true])("retrying a front-note read after its pending load was aborted starts a fresh load (queue enabled %s)", async (enabled) => {
    forgetPageCache();
    const queue = createFolderReadQueue({ enabled, limit: 1 });
    const index = (path: string): ListNote => ({ path, updatedAt: 1, properties: {}, heading: null, lede: null });
    let calls = 0;
    let firstSignal: AbortSignal | undefined;
    let secondSignal: AbortSignal | undefined;
    const first = deferred<never>();
    const second = deferred<ListNote[]>();
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
      queue,
      online: () => true,
      openMirror: async () => null,
      needed: async () => () => new Set<string>(),
      io: {
        folderNotes: async () => ({ available: false, notes: [], cursor: null, missing: [] }),
        readNotes: async () => [],
        readNote: async (at) => ({ path: at, text: "#", etag: "e", visibility: "team" as const, inherited: "team" as const, exception: false, readOnly: false }),
        frontNotes: (_folders, options) => {
          calls += 1;
          if (calls === 1) {
            firstSignal = options?.signal;
            return first.promise;
          }
          secondSignal = options?.signal;
          return second.promise;
        },
        writeNote: async (at) => ({ path: at }),
      },
    });
    const controller = new AbortController();
    const initial = readFronts(source, ["projects/p"], false, { priority: "page", signal: controller.signal });
    const initialRejected = expect(initial).rejects.toBeInstanceOf(ReadCancelled);
    for (let at = 0; at < 20 && calls === 0; at += 1) await sleep(0);
    expect(calls).toBe(1);
    controller.abort();
    await initialRejected;
    expect(firstSignal?.aborted).toBe(true);
    // Retry while the aborted load ignores its signal and stays pending.
    const retry = readFronts(source, ["projects/p"], false, { priority: "page" });
    for (let at = 0; at < 20 && calls < 2; at += 1) await sleep(0);
    expect(calls).toBe(2);
    expect(secondSignal?.aborted).toBe(false);
    first.reject(new Error("old front load failed"));
    await sleep(0);
    expect(cachedFront(source, "projects/p")).toBeUndefined();
    second.resolve([index("projects/p/index.md")]);
    await retry;
    expect(cachedFront(source, "projects/p")?.map((note) => note.path)).toEqual(["projects/p/index.md"]);
  });

  test.each([false, true])("preloadFronts after an effect abort starts a fresh read instead of joining the abandoned entry (queue enabled %s)", async (enabled) => {
    forgetPageCache();
    const queue = createFolderReadQueue({ enabled, limit: 1 });
    const index = (path: string): ListNote => ({ path, updatedAt: 1, properties: {}, heading: null, lede: null });
    let calls = 0;
    const first = deferred<never>();
    const second = deferred<ListNote[]>();
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
      queue,
      online: () => true,
      openMirror: async () => null,
      needed: async () => () => new Set<string>(),
      io: {
        folderNotes: async () => ({ available: false, notes: [], cursor: null, missing: [] }),
        readNotes: async () => [],
        readNote: async (at) => ({ path: at, text: "#", etag: "e", visibility: "team" as const, inherited: "team" as const, exception: false, readOnly: false }),
        frontNotes: () => {
          calls += 1;
          return calls === 1 ? first.promise : second.promise;
        },
        writeNote: async (at) => ({ path: at }),
      },
    });
    const controller = new AbortController();
    preloadFronts(source, ["projects/p"], { priority: "readAhead", signal: controller.signal });
    for (let at = 0; at < 20 && calls === 0; at += 1) await sleep(0);
    expect(calls).toBe(1);
    // BrowsePane effect cleanup aborts, then its re-run asks again.
    controller.abort();
    preloadFronts(source, ["projects/p"], { priority: "readAhead" });
    for (let at = 0; at < 20 && calls < 2; at += 1) await sleep(0);
    expect(calls).toBe(2);
    second.resolve([index("projects/p/index.md")]);
    for (let at = 0; at < 20 && cachedFront(source, "projects/p") === undefined; at += 1) await sleep(0);
    expect(cachedFront(source, "projects/p")?.map((note) => note.path)).toEqual(["projects/p/index.md"]);
    first.reject(new Error("old preload failed"));
    await sleep(0);
    expect(cachedFront(source, "projects/p")?.map((note) => note.path)).toEqual(["projects/p/index.md"]);
  });

  test("a new caller never joins an aborted, still-pending read: it starts fresh and the old read's late failure caches no missing body", async () => {
    forgetPageCache();
    const queue = createFolderReadQueue({ enabled: false });
    const path = "notes/a.md";
    const note = (at: string, text: string) => ({ path: at, text, etag: "e1", visibility: "team" as const, inherited: "team" as const, exception: false, readOnly: false });
    let calls = 0;
    let firstSignal: AbortSignal | undefined;
    const firstNote = deferred<never>();
    const secondNote = deferred<ReturnType<typeof note>>();
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
      queue,
      online: () => true,
      openMirror: async () => null,
      needed: async () => () => new Set<string>(),
      io: {
        folderNotes: async () => ({ available: false, notes: [], cursor: null, missing: [] }),
        readNotes: async () => [],
        readNote: (at, signal) => {
          calls += 1;
          if (calls === 1) {
            firstSignal = signal;
            return firstNote.promise;
          }
          return secondNote.promise;
        },
        peekNote: async () => null,
        writeNote: async (at) => ({ path: at }),
      },
    });
    const controller = new AbortController();
    const old = readAbout(source, path, false, { priority: "page", signal: controller.signal });
    const oldRejected = expect(old).rejects.toBeInstanceOf(ReadCancelled);
    for (let at = 0; at < 20 && calls === 0; at += 1) await sleep(0);
    expect(calls).toBe(1);
    controller.abort();
    await oldRejected;
    expect(firstSignal?.aborted).toBe(true);
    // Reopening the same note (fresh=false, same epoch) while the abandoned request is still pending must not join it.
    const reopened = readAbout(source, path, false, { priority: "page" });
    for (let at = 0; at < 20 && calls < 2; at += 1) await sleep(0);
    expect(calls).toBe(2);
    // The abandoned read fails late: it must not cache the body as missing.
    firstNote.reject(new Error("old read failed"));
    await sleep(0);
    expect(cachedBody(source, path)).toBeUndefined();
    secondNote.resolve(note(path, "live body"));
    await expect(reopened).resolves.toEqual({ kind: "text", text: "live body" });
    expect(cachedBody(source, path)).toEqual({ kind: "text", text: "live body" });
  });

  test("a cancelled body read that fails late never replaces a live cached body with missing", async () => {
    forgetPageCache();
    const queue = createFolderReadQueue({ enabled: false });
    const path = "projects/about.md";
    const note = (at: string, text: string) => ({ path: at, text, etag: "e1", visibility: "team" as const, inherited: "team" as const, exception: false, readOnly: false });
    let calls = 0;
    const pending = deferred<never>();
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
      queue,
      online: () => true,
      openMirror: async () => null,
      needed: async () => () => new Set<string>(),
      io: {
        folderNotes: async () => ({ available: false, notes: [], cursor: null, missing: [] }),
        readNotes: async () => [],
        readNote: (at) => {
          calls += 1;
          return calls === 1 ? Promise.resolve(note(at, "live body")) : pending.promise;
        },
        peekNote: async () => null,
        writeNote: async (at) => ({ path: at }),
      },
    });
    await expect(readAbout(source, path, false, { priority: "page" })).resolves.toEqual({ kind: "text", text: "live body" });
    expect(cachedBody(source, path)).toEqual({ kind: "text", text: "live body" });
    const controller = new AbortController();
    const fresh = readAbout(source, path, true, { priority: "page", signal: controller.signal });
    const rejected = expect(fresh).rejects.toBeInstanceOf(ReadCancelled);
    for (let at = 0; at < 20 && calls < 2; at += 1) await sleep(0);
    expect(calls).toBe(2);
    controller.abort();
    await rejected;
    pending.reject(new Error("network failed after cancel"));
    await sleep(0);
    expect(cachedBody(source, path)).toEqual({ kind: "text", text: "live body" });
  });

  test("a cancelled body read passes its abort signal to the peek request", async () => {
    forgetPageCache();
    const queue = createFolderReadQueue({ enabled: true, limit: 1 });
    const hold = deferred<void>();
    let seen: AbortSignal | undefined;
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
      queue,
      online: () => true,
      openMirror: async () => null,
      needed: async () => () => new Set<string>(),
      io: {
        folderNotes: async () => ({ available: false, notes: [], cursor: null, missing: [] }),
        readNotes: async () => [],
        readNote: async (path) => ({ path, text: "#", etag: "e", visibility: "team", inherited: "team", exception: false, readOnly: false }),
        peekNote: async (_path, signal) => {
          seen = signal;
          await hold.promise;
          return null;
        },
        writeNote: async (path) => ({ path }),
      },
    });
    const controller = new AbortController();
    const reading = readAbout(source, "projects/about.md", false, { priority: "page", signal: controller.signal });
    const rejected = expect(reading).rejects.toBeInstanceOf(ReadCancelled);
    while (seen === undefined) await sleep(0);
    controller.abort();
    await rejected;
    expect(seen.aborted).toBe(true);
    hold.resolve();
    await sleep(0);
  });
});
