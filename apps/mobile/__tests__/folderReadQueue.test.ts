/**
 * SUPA-528: bound concurrent folder reads on open, without dropping visible files.
 *
 * Covers the shared queue's deduplication, fairness and cancellation, then drives the real folder-read
 * layer (`folderListSource`, `pageCache`, `frontNotesThroughGateway`) over made-up small and large
 * workspace fixtures: peak concurrency and open latency against baseline, plus cancellation, rename,
 * partial loads and permissions. All data is made up; nothing reaches the network.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import {
  FOLDER_READ_LIMIT,
  ReadCancelled,
  createFolderReadQueue,
} from "../features/console/files/folderReadQueue";
import { cachedFolder, folderPageReady, forgetPageCache, readFolder } from "../features/console/files/folderPage/pageCache";
import { folderListSource } from "../features/offline/folderListSource";
import { frontNotesThroughGateway } from "../features/offline/gatewayFolderNotes";
import type { FolderNotesPage } from "../features/offline/serverLists";
import { announceBucketWrite } from "../features/console/files/bucketWrites";
import type { ListNote } from "../features/console/files/listBlock/model";
import { GATEWAY, base, begin, buildFixture, deferred, finish, makeSource, newRecorder, openTarget, row, sleep } from "./folderReadFixture";

afterEach(() => {
  forgetPageCache();
});

describe("folderReadQueue", () => {
  test("joins one in-flight job per key at the same epoch, and a newer epoch supersedes it", async () => {
    const queue = createFolderReadQueue({ enabled: true, limit: 4 });
    const first = deferred<string>();
    let started = 0;
    const task = () => {
      started += 1;
      return first.promise;
    };
    const a = queue.run("folder:p", { epoch: 1 }, task);
    const b = queue.run("folder:p", { epoch: 1 }, task);
    expect(started).toBe(1);
    const c = queue.run("folder:p", { epoch: 2 }, task);
    expect(started).toBe(2);
    first.resolve("old");
    expect(await a).toBe("old");
    expect(await b).toBe("old");
    // The superseded call started its own job; resolving the same deferred answers it too.
    expect(await c).toBe("old");
    expect(queue.stats().deduped).toBe(1);
  });

  test("bounds concurrency to the limit and serves page reads before read-ahead", async () => {
    const queue = createFolderReadQueue({ enabled: true, limit: 2 });
    const gates = [deferred<void>(), deferred<void>(), deferred<void>(), deferred<void>()];
    const started: string[] = [];
    const run = (key: string, priority: "page" | "readAhead", gate: Promise<void>) =>
      queue.run(key, { priority }, async () => {
        started.push(key);
        await gate;
        return key;
      });
    const a = run("a", "page", gates[0]!.promise);
    const b = run("b", "page", gates[1]!.promise);
    const c = run("c", "readAhead", gates[2]!.promise);
    const d = run("d", "page", gates[3]!.promise);
    try {
      expect(started).toEqual(["a", "b"]);
      expect(queue.stats().peak).toBe(FOLDER_READ_LIMIT);
      gates[0]!.resolve();
      await sleep(0);
      expect(started).toEqual(["a", "b", "d"]);
      gates[1]!.resolve();
      await sleep(0);
      expect(started).toEqual(["a", "b", "d", "c"]);
    } finally {
      gates.forEach((gate) => gate.resolve());
      await Promise.allSettled([a, b, c, d]);
    }
  });

  test("a read-ahead job that waited past aging is served before a page job, so it cannot starve", async () => {
    let clock = 0;
    const queue = createFolderReadQueue({ enabled: true, limit: 1, agingMs: 100, now: () => clock });
    const running = deferred<void>();
    const second = deferred<void>();
    const started: string[] = [];
    const block = queue.run("running", { priority: "page" }, async () => {
      started.push("running");
      await running.promise;
    });
    const preload = queue.run("preload", { priority: "readAhead" }, async () => {
      started.push("preload");
      await second.promise;
    });
    const page = queue.run("page", { priority: "page" }, async () => {
      started.push("page");
    });
    // The preload has aged past the page that arrived later.
    clock = 150;
    running.resolve();
    await block;
    expect(started).toEqual(["running", "preload"]);
    second.resolve();
    await Promise.all([preload, page]);
    expect(started).toEqual(["running", "preload", "page"]);
  });

  test("cancels a queued job only when its last waiter left, and never starts it", async () => {
    const queue = createFolderReadQueue({ enabled: true, limit: 1 });
    const hold = deferred<void>();
    const started: string[] = [];
    const running = queue.run("hold", { priority: "page" }, async () => {
      started.push("hold");
      await hold.promise;
    });
    const one = new AbortController();
    const two = new AbortController();
    const job = () => {
      started.push("shared");
      return Promise.resolve("ok");
    };
    const first = queue.run("shared", { priority: "readAhead", signal: one.signal }, job);
    const second = queue.run("shared", { priority: "readAhead", signal: two.signal }, job);
    one.abort();
    await expect(first).rejects.toBeInstanceOf(ReadCancelled);
    two.abort();
    await expect(second).rejects.toBeInstanceOf(ReadCancelled);
    hold.resolve();
    await running;
    expect(started).toEqual(["hold"]);
    expect(queue.stats().cancelled).toBeGreaterThan(0);
  });

  test("one aborted waiter does not cancel a shared job another waiter still holds", async () => {
    const queue = createFolderReadQueue({ enabled: true, limit: 1 });
    const gate = deferred<string>();
    const one = new AbortController();
    const first = queue.run("shared", { priority: "page", signal: one.signal }, () => gate.promise);
    const second = queue.run("shared", { priority: "page" }, () => gate.promise);
    one.abort();
    await expect(first).rejects.toBeInstanceOf(ReadCancelled);
    gate.resolve("kept");
    expect(await second).toBe("kept");
  });

  test("a queued job from an older epoch is replaced, never sent, and its live waiters receive the newer answer", async () => {
    const queue = createFolderReadQueue({ enabled: true, limit: 1 });
    const hold = deferred<void>();
    const started: string[] = [];
    const running = queue.run("hold", { priority: "page" }, async () => {
      started.push("hold");
      await hold.promise;
      return "held";
    });
    const old = queue.run("target", { priority: "page", epoch: 1 }, async () => {
      started.push("old");
      return "old";
    });
    const fresh = queue.run("target", { priority: "page", epoch: 2 }, async () => {
      started.push("new");
      return "new";
    });
    hold.resolve();
    expect(await running).toBe("held");
    expect(await fresh).toBe("new");
    // The old caller never cancelled, so it gets the newer epoch's answer instead of ReadCancelled.
    expect(await old).toBe("new");
    expect(started).toEqual(["hold", "new"]);
  });

  test("superseding a queued job rejects only an aborted waiter and carries the live waiter to the newer job", async () => {
    const queue = createFolderReadQueue({ enabled: true, limit: 1 });
    const hold = deferred<void>();
    const started: string[] = [];
    const running = queue.run("hold", { priority: "page" }, async () => {
      started.push("hold");
      await hold.promise;
      return "held";
    });
    const live = queue.run("target", { priority: "page", epoch: 1 }, async () => {
      started.push("old");
      return "old";
    });
    const control = new AbortController();
    const cancelled = queue.run("target", { priority: "page", epoch: 1, signal: control.signal }, async () => {
      started.push("old");
      return "old";
    });
    control.abort();
    await expect(cancelled).rejects.toBeInstanceOf(ReadCancelled);
    const fresh = queue.run("target", { priority: "page", epoch: 2 }, async () => {
      started.push("new");
      return "new";
    });
    hold.resolve();
    expect(await running).toBe("held");
    expect(await live).toBe("new");
    expect(await fresh).toBe("new");
    expect(started).toEqual(["hold", "new"]);
  });

  test("mid-read revocation: cancelAll releases a running waiter and drops a queued one, and a later read still works", async () => {
    const queue = createFolderReadQueue({ enabled: true, limit: 1 });
    const hold = deferred<string>();
    const started: string[] = [];
    const running = queue.run("running", { priority: "page" }, () => {
      started.push("running");
      return hold.promise;
    });
    const queued = queue.run("queued", { priority: "page" }, async () => {
      started.push("queued");
      return "queued";
    });
    const runningExpect = expect(running).rejects.toBeInstanceOf(ReadCancelled);
    const queuedExpect = expect(queued).rejects.toBeInstanceOf(ReadCancelled);
    queue.cancelAll();
    await Promise.all([runningExpect, queuedExpect]);
    expect(started).toEqual(["running"]);
    hold.resolve("late");
    await sleep(0);
    // The revoked read's slot is free again and its key is not poisoned by the cancelled job.
    expect(await queue.run("running", { priority: "page" }, async () => "fresh")).toBe("fresh");
    expect(started).toEqual(["running"]);
  });

  test("a running job whose last waiter aborts tells its task to stop and keeps its slot until it settles", async () => {
    const queue = createFolderReadQueue({ enabled: true, limit: 1 });
    const hold = deferred<void>();
    const started: string[] = [];
    let taskAborted = false;
    const control = new AbortController();
    const first = queue.run("first", { priority: "page", signal: control.signal }, async (signal) => {
      started.push("first");
      signal.addEventListener("abort", () => {
        taskAborted = true;
      });
      await hold.promise;
      return "late";
    });
    const firstRejected = expect(first).rejects.toBeInstanceOf(ReadCancelled);
    let second: Promise<string> | undefined;
    try {
      control.abort();
      await firstRejected;
      expect(taskAborted).toBe(true);
      // The task ignores its abort and is still in flight, so its slot stays counted: no second request yet.
      expect(queue.stats().active).toBe(1);
      second = queue.run("second", { priority: "page" }, async () => {
        started.push("second");
        return "second";
      });
      expect(started).toEqual(["first"]);
      expect(queue.stats().started).toBe(1);
      let peak = queue.stats().active;
      hold.resolve();
      await sleep(0);
      peak = Math.max(peak, queue.stats().peak);
      expect(queue.stats().started).toBe(2);
      expect(await second).toBe("second");
      expect(started).toEqual(["first", "second"]);
      expect(queue.stats().active).toBe(0);
      expect(peak).toBe(1);
      expect(queue.stats().peak).toBe(1);
    } finally {
      hold.resolve();
      await Promise.allSettled([first, second]);
    }
  });

  test("a cancelled running front-notes job aborts its fetch signal and frees the queue slot once the task settles", async () => {
    const queue = createFolderReadQueue({ enabled: true, limit: 1 });
    const control = new AbortController();
    let fetchSignal: AbortSignal | undefined;
    const fetchImpl = ((_url: string, init: RequestInit) => {
      fetchSignal = init.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    }) as unknown as typeof fetch;
    const running = frontNotesThroughGateway({ url: GATEWAY, token: async () => "t", folders: ["bots/a"], fetchImpl, queue, signal: control.signal });
    const cancelled = expect(running).rejects.toBeInstanceOf(ReadCancelled);
    await sleep(0);
    control.abort();
    await cancelled;
    expect(fetchSignal?.aborted).toBe(true);
    for (let at = 0; at < 20 && queue.stats().active > 0; at += 1) await sleep(0);
    expect(queue.stats().active).toBe(0);
    expect(await queue.run("after", { priority: "page" }, async (signal) => (signal.aborted ? "aborted" : "fresh"))).toBe("fresh");
  });

  test("disabled, the queue calls tasks directly and bounds nothing", async () => {
    const queue = createFolderReadQueue({ enabled: false, limit: 1 });
    const gate = deferred<void>();
    let active = 0;
    let peak = 0;
    const task = async () => {
      active += 1;
      peak = Math.max(peak, active);
      await gate.promise;
      active -= 1;
      return "done";
    };
    const a = queue.run("a", { priority: "readAhead" }, task);
    const b = queue.run("b", { priority: "readAhead" }, task);
    expect(peak).toBe(2);
    gate.resolve();
    expect(await Promise.all([a, b])).toEqual(["done", "done"]);
    expect(queue.stats().started).toBe(0);
  });
});

describe("folder open fixtures (SUPA-528)", () => {
  test.each(["mobile", "desktop"] as const)("large fixture on %s: lower peak and no duplicate in-flight reads, same visible rows, within budget", async (device) => {
    const fixture = buildFixture(true);
    const baseline = await openTarget(fixture, false, 12, fixture.target, device);
    const candidate = await openTarget(fixture, true, 12, fixture.target, device);
    expect(candidate.peak).toBeLessThan(baseline.peak);
    expect(candidate.peak).toBeLessThanOrEqual(FOLDER_READ_LIMIT);
    expect(candidate.duplicatePeak).toBeLessThan(baseline.duplicatePeak);
    expect(candidate.duplicatePeak).toBeLessThanOrEqual(1);
    // No visible row dropped: same notes as the unbounded baseline, including the target's own notes.
    expect(candidate.paths).toEqual(baseline.paths);
    expect(candidate.paths).toContain(`${fixture.target}/about.md`);
    expect(candidate.paths).toContain(`${fixture.target}/plan.md`);
    expect(candidate.complete).toBe(true);
    expect(candidate.settled).toBe(true);
    expect(candidate.openMs).toBeLessThanOrEqual(500);
    expect(candidate.requests).toBeLessThan(baseline.requests);
    // Median and p95 over three opens on the large fixture (fresh source and cache each time).
    const timings: number[] = [];
    for (const target of ["projects/project-0", "projects/project-1", "projects/project-2"]) {
      const run = await openTarget(fixture, true, 12, target, device);
      expect(run.complete).toBe(true);
      timings.push(run.openMs);
    }
    timings.sort((a, b) => a - b);
    const median = timings[Math.floor(timings.length / 2)]!;
    const p95 = timings[Math.max(0, Math.ceil(0.95 * timings.length) - 1)]!;
    expect(median).toBeLessThanOrEqual(500);
    expect(p95).toBeLessThanOrEqual(2_000);
  });

  test.each(["mobile", "desktop"] as const)("small fixture on %s: same visible rows and within the latency budget", async (device) => {
    const fixture = buildFixture(false);
    const baseline = await openTarget(fixture, false, 12, fixture.target, device);
    const candidate = await openTarget(fixture, true, 12, fixture.target, device);
    expect(candidate.paths).toEqual(baseline.paths);
    expect(candidate.complete).toBe(true);
    expect(candidate.settled).toBe(true);
    expect(candidate.openMs).toBeLessThanOrEqual(500);
    expect(candidate.duplicatePeak).toBeLessThanOrEqual(1);
  });

  test("cancellation drops a queued open when the page switches, and the next open still renders", async () => {
    forgetPageCache();
    const fixture = buildFixture(true);
    const queue = createFolderReadQueue({ enabled: true, limit: 2 });
    const recorder = newRecorder();
    const blockerA = deferred<void>();
    const blockerB = deferred<void>();
    const hold = new Map<string, Promise<void>>([
      ["folder:projects:2", blockerA.promise],
      ["folder:organization/areas:2", blockerB.promise],
    ]);
    const source = makeSource(fixture, queue, recorder, { latencyMs: 0, hold });
    // Occupy both slots with reads for another folder.
    const busyA = readFolder(source, "projects", false, { priority: "readAhead" });
    const busyB = readFolder(source, "organization/areas", false, { priority: "readAhead" });
    const controller = new AbortController();
    const cancelled = readFolder(source, fixture.target, false, { priority: "page", signal: controller.signal });
    const cancelledRejected = expect(cancelled).rejects.toBeInstanceOf(ReadCancelled);
    controller.abort();
    const next = await readFolder(source, "projects/project-2", false, { priority: "page" });
    expect(next.complete).toBe(true);
    expect(next.notes.some((note) => note.path === "projects/project-2/about.md")).toBe(true);
    expect(cachedFolder(source, fixture.target)).toBeUndefined();
    blockerA.resolve();
    blockerB.resolve();
    await Promise.all([busyA, busyB]);
    await cancelledRejected;
    expect(recorder.requests.some((request) => request.key === `folder:${fixture.target}:2`)).toBe(false);
  });

  test("rename: the old path's late answer never becomes the renamed folder's rows, and the new path opens", async () => {
    forgetPageCache();
    const seed = buildFixture(false);
    let notes = seed.notes;
    const queue = createFolderReadQueue({ enabled: true, limit: 3 });
    const recorder = newRecorder();
    const holdOld = deferred<void>();
    const hold = new Map<string, Promise<void>>([[`folder:${seed.target}:2`, holdOld.promise]]);
    const rowOf = (note: ListNote) => row(note);
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
      queue,
      online: () => true,
      openMirror: async () => null,
      needed: async () => () => new Set<string>(),
      io: {
        folderNotes: async (folder, _subfolders, _cursor, depth) => {
          const entry = begin(recorder, `folder:${folder}:${depth ?? "all"}`, "folder");
          try {
            if (hold.has(`folder:${folder}:${depth ?? "all"}`)) await hold.get(`folder:${folder}:${depth ?? "all"}`);
            const prefix = folder === "" ? "" : `${folder}/`;
            return {
              kind: "folderNotes",
              available: true,
              notes: notes.filter((note) => note.path.startsWith(prefix)).map(rowOf),
              cursor: null,
              missing: [],
            };
          } finally {
            finish(recorder, `folder:${folder}:${depth ?? "all"}`, entry);
          }
        },
        peekNote: async (path) => ({ text: notes.find((note) => note.path === path)?.text ?? `# ${base(path)}\n`, encrypted: false }),
        readNote: async (path) => ({ path, text: "# renamed\n", etag: "e", visibility: "team", inherited: "team", exception: false, readOnly: false }),
        readNotes: async () => [],
        writeNote: async (path) => ({ path }),
      },
    });
    const stop = source.subscribe?.(() => {});
    const oldRead = readFolder(source, seed.target, false, { priority: "page" });
    // Rename projects/project-1 -> projects/renamed while its old read is still on its way.
    notes = seed.notes.map((note) => (note.path.startsWith(`${seed.target}/`) ? { ...note, path: note.path.replace(seed.target, "projects/renamed") } : note));
    announceBucketWrite({ workspaceId: "ws-test", path: "projects/renamed/about.md" });
    const moved = await readFolder(source, "projects/renamed", false, { priority: "page" });
    expect(moved.notes.map((note) => note.path)).toContain("projects/renamed/about.md");
    expect(moved.notes.map((note) => note.path)).not.toContain(`${seed.target}/about.md`);
    holdOld.resolve();
    await oldRead;
    // The late old answer stays under the old key and never replaces the renamed folder's rows.
    expect(cachedFolder(source, "projects/renamed")?.notes.map((note) => note.path)).toContain("projects/renamed/about.md");
    expect(cachedFolder(source, "projects/renamed")?.notes.map((note) => note.path)).not.toContain(`${seed.target}/about.md`);
    stop?.();
  });

  test("front-note reads carry the source change epoch, so a fresh read after a write does not join a pre-change parent job", async () => {
    forgetPageCache();
    const queue = createFolderReadQueue({ enabled: true, limit: 2 });
    const gate = deferred<void>();
    const epochs: (number | undefined)[] = [];
    let calls = 0;
    let heading = "before";
    const fetchImpl = (async (_url: string, _init: RequestInit) => {
      calls += 1;
      const seen = heading;
      if (calls === 1) await gate.promise;
      return {
        status: 200,
        json: async () => ({
          kind: "folderNotes",
          available: true,
          cursor: null,
          missing: [],
          notes: [{ path: "projects/about.md", props: JSON.stringify({ properties: {}, heading: seen }), text: `# ${seen}` }],
        }),
      } as Response;
    }) as unknown as typeof fetch;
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
        readNote: async () => {
          throw new Error("unused");
        },
        writeNote: async (path) => ({ path }),
        frontNotes: (folders, options) => {
          epochs.push(options?.epoch);
          return frontNotesThroughGateway({
            url: GATEWAY,
            token: async () => "t",
            folders,
            fetchImpl,
            ...(options?.queue === undefined ? {} : { queue: options.queue }),
            ...(options?.priority === undefined ? {} : { priority: options.priority }),
            ...(options?.epoch === undefined ? {} : { epoch: options.epoch }),
          });
        },
      },
    });
    const stop = source.subscribe?.(() => {});
    try {
      const first = source.loadFront!(["projects"], { priority: "page" });
      while (calls === 0) await sleep(0);
      expect(epochs).toEqual([0]);
      heading = "after";
      announceBucketWrite({ workspaceId: "ws-test", path: "projects/p/about.md" });
      expect(source.changeEpoch!()).toBe(1);
      const second = source.loadFront!(["projects"], { priority: "page" });
      expect(epochs).toEqual([0, 1]);
      // A fresh epoch started its own parent job instead of joining the held pre-change one.
      expect(queue.stats().started).toBe(2);
      gate.resolve();
      const [beforeNotes, afterNotes] = await Promise.all([first, second]);
      expect(beforeNotes.map((note) => note.heading)).toEqual(["before"]);
      expect(afterNotes.map((note) => note.heading)).toEqual(["after"]);
    } finally {
      gate.resolve();
      stop?.();
    }
  });

  test("device-first ask: a superseded older success cannot overwrite newer state or bump the epoch", async () => {
    forgetPageCache();
    const queue = createFolderReadQueue({ enabled: true, limit: 3 });
    const gate = deferred<void>();
    let calls = 0;
    const page = (path: string): FolderNotesPage => ({
      available: true,
      notes: [row({ path, properties: {}, heading: path, lede: null })],
      cursor: null,
      missing: [],
    });
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
      deviceFirst: true,
      queue,
      online: () => true,
      openMirror: async () => null,
      needed: async () => () => new Set<string>(),
      io: {
        folderNotes: async () => {
          calls += 1;
          if (calls === 1) {
            await gate.promise;
            return page("bots/old.md");
          }
          if (calls === 2) return page("bots/new.md");
          throw new Error("no more answers");
        },
        readNotes: async () => [],
        readNote: async () => {
          throw new Error("unused");
        },
        writeNote: async (path) => ({ path }),
      },
    });
    const stop = source.subscribe?.(() => {});
    try {
      const first = source.load("bots", true, undefined, { priority: "page" });
      while (calls === 0) await sleep(0);
      announceBucketWrite({ workspaceId: "ws-test", path: "bots/new.md" });
      const second = await source.load("bots", true, undefined, { priority: "page" });
      expect(second?.notes.map((note) => note.path)).toEqual(["bots/new.md"]);
      const afterNew = source.changeEpoch!();
      gate.resolve();
      const older = await first;
      expect(older?.notes.map((note) => note.path)).toEqual(["bots/old.md"]);
      // The superseded request changed neither the kept list nor the change epoch.
      expect(source.changeEpoch!()).toBe(afterNew);
      const third = await source.load("bots", true, undefined, { priority: "page" });
      expect(third?.notes.map((note) => note.path)).toEqual(["bots/new.md"]);
      expect(calls).toBe(2);
    } finally {
      gate.resolve();
      stop?.();
    }
  });

  test("device-first ask: a late refusal cannot delete the newer last-complete list", async () => {
    forgetPageCache();
    const queue = createFolderReadQueue({ enabled: true, limit: 3 });
    const gate = deferred<void>();
    const notYet: FolderNotesPage = { available: false, notes: [], cursor: null, missing: [] };
    let calls = 0;
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
      deviceFirst: true,
      queue,
      online: () => true,
      openMirror: async () => null,
      needed: async () => () => new Set<string>(),
      io: {
        folderNotes: async () => {
          calls += 1;
          if (calls === 1) {
            await gate.promise;
            throw new ConvexError({ code: "FORBIDDEN", message: "You no longer have access." });
          }
          if (calls === 2) return { available: true, notes: [], cursor: null, missing: ["bots/pending.md"] };
          return notYet;
        },
        readNotes: async () => [],
        readNote: async () => {
          throw new Error("unused");
        },
        writeNote: async (path) => ({ path }),
      },
    });
    const stop = source.subscribe?.(() => {});
    try {
      const first = source.load("bots", true, undefined, { priority: "page" });
      while (calls === 0) await sleep(0);
      announceBucketWrite({ workspaceId: "ws-test", path: "bots/pending.md" });
      const second = await source.load("bots", true, undefined, { priority: "page" });
      expect(second?.missing).toEqual(["bots/pending.md"]);
      const firstRejected = expect(first).rejects.toBeInstanceOf(ConvexError);
      gate.resolve();
      await firstRejected;
      const third = await source.load("bots", true, undefined, { priority: "page" });
      expect(third?.missing).toEqual(["bots/pending.md"]);
    } finally {
      gate.resolve();
      stop?.();
    }
  });

  test("device-first fixture: a queued open renders the same rows without duplicates", async () => {
    forgetPageCache();
    const fixture = buildFixture(false);
    const queue = createFolderReadQueue({ enabled: true, limit: 2 });
    const recorder = newRecorder();
    const source = makeSource(fixture, queue, recorder, { deviceFirst: true });
    const read = await readFolder(source, fixture.target, false, { priority: "page" });
    expect(read.complete).toBe(true);
    expect(read.notes.map((note) => note.path)).toContain(`${fixture.target}/about.md`);
    expect(recorder.duplicatePeak).toBeLessThanOrEqual(1);
  });

  test("partial loads are drawn and kept, then replaced by the complete read", async () => {
    forgetPageCache();
    const fixture = buildFixture(false);
    const queue = createFolderReadQueue({ enabled: true, limit: 2 });
    const recorder = newRecorder();
    let complete = false;
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
      queue,
      online: () => true,
      openMirror: async () => null,
      needed: async () => () => new Set<string>(),
      io: {
        folderNotes: async (folder, _subfolders, _cursor, depth) => {
          recorder.active += 1;
          recorder.peak = Math.max(recorder.peak, recorder.active);
          recorder.active -= 1;
          const prefix = folder === "" ? "" : `${folder}/`;
          const all = fixture.notes.filter((note) => note.path.startsWith(prefix)).map(row);
          return {
            kind: "folderNotes",
            available: true,
            notes: complete ? all : all.slice(0, 1),
            cursor: null,
            missing: complete ? [] : all.slice(1).map((note) => note.path),
          };
        },
        peekNote: async (path) => ({ text: fixture.notes.find((note) => note.path === path)?.text ?? `# ${base(path)}\n`, encrypted: false }),
        readNote: async (path) => ({ path, text: "#", etag: "e", visibility: "team", inherited: "team", exception: false, readOnly: false }),
        readNotes: async () => [],
        writeNote: async (path) => ({ path }),
      },
    });
    const partial = await readFolder(source, fixture.target);
    expect(partial.complete).toBe(false);
    expect(partial.notes.map((note) => note.path)).toEqual([`${fixture.target}/about.md`]);
    expect(cachedFolder(source, fixture.target)?.notes.map((note) => note.path)).toEqual([`${fixture.target}/about.md`]);
    complete = true;
    const full = await readFolder(source, fixture.target, true);
    expect(full.complete).toBe(true);
    expect(cachedFolder(source, fixture.target)?.notes.length).toBeGreaterThan(1);
  });

  test("a refusal is not cached and the next open asks again; queued reads drop on sign-out", async () => {
    forgetPageCache();
    const fixture = buildFixture(false);
    const queue = createFolderReadQueue({ enabled: true, limit: 1 });
    const recorder = newRecorder();
    const failOnce = new Set([`folder:${fixture.target}`]);
    const source = makeSource(fixture, queue, recorder, { latencyMs: 0, failOnce });
    await expect(readFolder(source, fixture.target)).rejects.toThrow();
    const retry = await readFolder(source, fixture.target, true);
    expect(retry.notes.some((note) => note.path === `${fixture.target}/about.md`)).toBe(true);
    // Signing out drops queued reads rather than sending them under the next session.
    const hold = deferred<void>();
    const blocked = makeSource(fixture, queue, newRecorder(), { latencyMs: 0, hold: new Map([["folder:projects:2", hold.promise]]) });
    const busy = readFolder(blocked, "projects", false, { priority: "readAhead" });
    const queued = readFolder(blocked, "projects/project-2", false, { priority: "page" });
    forgetPageCache();
    hold.resolve();
    const dropped = await Promise.allSettled([busy, queued]);
    expect(dropped.every((result) => result.status === "rejected" && result.reason instanceof ReadCancelled)).toBe(true);
    expect(cachedFolder(blocked, "projects/project-2")).toBeUndefined();
  });
});
