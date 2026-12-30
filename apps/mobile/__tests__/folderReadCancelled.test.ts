/**
 * SUPA-528: a cancelled or superseded folder read rejects with `ReadCancelled`
 * and is never an empty folder or loading body, so callers never clear live rows.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { createFolderReadQueue, ReadCancelled } from "../features/console/files/folderReadQueue";
import { cachedBody, cachedFolder, forgetPageCache, readAbout, readFolder } from "../features/console/files/folderPage/pageCache";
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

  test("a superseded queued folder read rejects ReadCancelled and the newer read stays cached", async () => {
    forgetPageCache();
    const fixture = buildFixture(false);
    const queue = createFolderReadQueue({ enabled: true, limit: 1 });
    const hold = deferred<void>();
    const held = queue.run("hold", { priority: "page" }, () => hold.promise);
    const source = makeSource(fixture, queue, newRecorder(), { latencyMs: 0 });
    const stop = source.subscribe?.(() => {});
    try {
      const old = readFolder(source, fixture.target, false, { priority: "page" });
      const oldExpect = expect(old).rejects.toBeInstanceOf(ReadCancelled);
      while (queue.stats().queued === 0) await sleep(0);
      announceBucketWrite({ workspaceId: "ws-test", path: `${fixture.target}/plan.md` });
      const fresh = readFolder(source, fixture.target, true, { priority: "page" });
      await oldExpect;
      hold.resolve();
      await held;
      const read = await fresh;
      expect(read.complete).toBe(true);
      expect(cachedFolder(source, fixture.target)?.notes.map((note) => note.path).sort()).toEqual(read.notes.map((note) => note.path).sort());
    } finally {
      hold.resolve();
      stop?.();
      await held.catch(() => undefined);
    }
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
