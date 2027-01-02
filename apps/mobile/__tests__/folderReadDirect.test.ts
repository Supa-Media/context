/** Real folder reads against made-up workspaces, with no network. */

import { afterEach, describe, expect, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { ReadCancelled } from "../features/console/files/readCancelled";
import { cachedFolder, forgetPageCache, readFolder } from "../features/console/files/folderPage/pageCache";
import { folderListSource } from "../features/offline/folderListSource";
import { frontNotesThroughGateway } from "../features/offline/gatewayFolderNotes";
import type { FolderNotesPage } from "../features/offline/serverLists";
import { announceBucketWrite } from "../features/console/files/bucketWrites";
import type { ListNote } from "../features/console/files/listBlock/model";
import { GATEWAY, base, begin, buildFixture, deferred, finish, makeSource, newRecorder, openTarget, row, sleep } from "./folderReadFixture";

afterEach(() => {
  forgetPageCache();
});

describe("direct reads", () => {
  test("two different folder reads start immediately, each with its own signal", async () => {
    const gate = deferred<void>();
    const signals: (AbortSignal | undefined)[] = [];
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
      online: () => true,
      openMirror: async () => null,
      needed: async () => () => new Set<string>(),
      io: {
        folderNotes: async (_folder, _subfolders, _cursor, _depth, signal) => {
          signals.push(signal);
          await gate.promise;
          return { available: true, notes: [], cursor: null, missing: [] };
        },
        readNotes: async () => [],
        readNote: async () => { throw new Error("unused"); },
        writeNote: async (path) => ({ path }),
      },
    });
    const caller = new AbortController();
    const a = source.load("a", false, undefined, { signal: caller.signal });
    const b = source.load("b", false);
    await sleep(0);
    expect(signals).toHaveLength(2);
    expect(signals[0]).toBe(caller.signal);
    expect(signals[1]).toBeInstanceOf(AbortSignal);
    expect(signals[1]).not.toBe(caller.signal);
    expect(signals[1]?.aborted).toBe(false);
    gate.resolve();
    const answers = await Promise.all([a, b]);
    expect(answers.map(read => read?.complete)).toEqual([true, true]);
  });

  test("one waiter can leave a shared read while another receives its result", async () => {
    const fixture = buildFixture(false);
    const gate = deferred<void>();
    const recorder = newRecorder();
    const key = `folder:${fixture.target}:2`;
    const source = makeSource(fixture, recorder, { hold: new Map([[key, gate.promise]]) });
    const caller = new AbortController();
    const a = readFolder(source, fixture.target, false, { signal: caller.signal });
    const b = readFolder(source, fixture.target);
    caller.abort();
    await expect(a).rejects.toBeInstanceOf(ReadCancelled);
    gate.resolve();
    expect((await b).complete).toBe(true);
    expect(recorder.requests.filter(request => request.key === key)).toHaveLength(1);
  });

  test("cancelling a front-notes read aborts its fetch signal", async () => {
    const control = new AbortController();
    let fetchSignal: AbortSignal | undefined;
    const fetchImpl = ((_url: string, init: RequestInit) => {
      fetchSignal = init.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    }) as unknown as typeof fetch;
    const running = frontNotesThroughGateway({ url: GATEWAY, token: async () => "t", folders: ["bots/a"], fetchImpl, signal: control.signal });
    const cancelled = expect(running).rejects.toBeInstanceOf(ReadCancelled);
    await sleep(0);
    control.abort();
    await cancelled;
    expect(fetchSignal?.aborted).toBe(true);
  });
});

describe("folder open fixtures (SUPA-528)", () => {
  test.each(["mobile", "desktop"] as const)("large fixture on %s: all visible rows, within budget", async (device) => {
    const fixture = buildFixture(true);
    const candidate = await openTarget(fixture, 12, fixture.target, device);
    expect(candidate.paths).toEqual(fixture.notes.map(note => note.path).filter(path => path.startsWith(fixture.target + "/")).sort());
    expect(candidate.paths).toContain(`${fixture.target}/about.md`);
    expect(candidate.paths).toContain(`${fixture.target}/plan.md`);
    expect(candidate.complete).toBe(true);
    expect(candidate.settled).toBe(true);
    expect(candidate.openMs).toBeLessThanOrEqual(500);
    // Median and p95 over three opens on the large fixture (fresh source and cache each time).
    const timings: number[] = [];
    for (const target of ["projects/project-0", "projects/project-1", "projects/project-2"]) {
      const run = await openTarget(fixture, 12, target, device);
      expect(run.complete).toBe(true);
      timings.push(run.openMs);
    }
    timings.sort((a, b) => a - b);
    const median = timings[Math.floor(timings.length / 2)]!;
    const p95 = timings[Math.max(0, Math.ceil(0.95 * timings.length) - 1)]!;
    expect(median).toBeLessThanOrEqual(500);
    expect(p95).toBeLessThanOrEqual(2_000);
  });

  test.each(["mobile", "desktop"] as const)("small fixture on %s: all visible rows and within the latency budget", async (device) => {
    const fixture = buildFixture(false);
    const candidate = await openTarget(fixture, 12, fixture.target, device);
    expect(candidate.paths).toEqual(fixture.notes.map(note => note.path).filter(path => path.startsWith(fixture.target + "/")).sort());
    expect(candidate.complete).toBe(true);
    expect(candidate.settled).toBe(true);
    expect(candidate.openMs).toBeLessThanOrEqual(500);
  });

  test("cancellation drops an open when the page switches, and the next open still renders", async () => {
    forgetPageCache();
    const fixture = buildFixture(true);
    const recorder = newRecorder();
    const blockerA = deferred<void>();
    const blockerB = deferred<void>();
    const hold = new Map<string, Promise<void>>([
      ["folder:projects:2", blockerA.promise],
      ["folder:organization/areas:2", blockerB.promise],
    ]);
    const source = makeSource(fixture, recorder, { latencyMs: 0, hold });
    const busyA = readFolder(source, "projects", false);
    const busyB = readFolder(source, "organization/areas", false);
    const controller = new AbortController();
    const cancelled = readFolder(source, fixture.target, false, { signal: controller.signal });
    const cancelledRejected = expect(cancelled).rejects.toBeInstanceOf(ReadCancelled);
    controller.abort();
    const next = await readFolder(source, "projects/project-2", false);
    expect(next.complete).toBe(true);
    expect(next.notes.some((note) => note.path === "projects/project-2/about.md")).toBe(true);
    expect(cachedFolder(source, fixture.target)).toBeUndefined();
    blockerA.resolve();
    blockerB.resolve();
    await Promise.all([busyA, busyB]);
    await cancelledRejected;
  });

  test("rename: the old path's late answer never becomes the renamed folder's rows, and the new path opens", async () => {
    forgetPageCache();
    const seed = buildFixture(false);
    let notes = seed.notes;
    const recorder = newRecorder();
    const holdOld = deferred<void>();
    const hold = new Map<string, Promise<void>>([[`folder:${seed.target}:2`, holdOld.promise]]);
    const rowOf = (note: ListNote) => row(note);
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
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
    const oldRead = readFolder(source, seed.target, false);
    // Rename projects/project-1 -> projects/renamed while its old read is still on its way.
    notes = seed.notes.map((note) => (note.path.startsWith(`${seed.target}/`) ? { ...note, path: note.path.replace(seed.target, "projects/renamed") } : note));
    announceBucketWrite({ workspaceId: "ws-test", path: "projects/renamed/about.md" });
    const moved = await readFolder(source, "projects/renamed", false);
    expect(moved.notes.map((note) => note.path)).toContain("projects/renamed/about.md");
    expect(moved.notes.map((note) => note.path)).not.toContain(`${seed.target}/about.md`);
    holdOld.resolve();
    await oldRead;
    // The late old answer stays under the old key and never replaces the renamed folder's rows.
    expect(cachedFolder(source, "projects/renamed")?.notes.map((note) => note.path)).toContain("projects/renamed/about.md");
    expect(cachedFolder(source, "projects/renamed")?.notes.map((note) => note.path)).not.toContain(`${seed.target}/about.md`);
    stop?.();
  });

  test("front-note reads carry the source change epoch, so a fresh read after a write does not join a pre-change parent read", async () => {
    forgetPageCache();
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
            ...(options?.epoch === undefined ? {} : { epoch: options.epoch }),
          });
        },
      },
    });
    const stop = source.subscribe?.(() => {});
    try {
      const first = source.loadFront!(["projects"]);
      while (calls === 0) await sleep(0);
      expect(epochs).toEqual([0]);
      heading = "after";
      announceBucketWrite({ workspaceId: "ws-test", path: "projects/p/about.md" });
      expect(source.changeEpoch!()).toBe(1);
      const second = source.loadFront!(["projects"]);
      expect(epochs).toEqual([0, 1]);
      // A fresh epoch started its own parent read instead of joining the held pre-change one.
      await sleep(0);
      expect(calls).toBe(2);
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
      const first = source.load("bots", true);
      while (calls === 0) await sleep(0);
      announceBucketWrite({ workspaceId: "ws-test", path: "bots/new.md" });
      const second = await source.load("bots", true);
      expect(second?.notes.map((note) => note.path)).toEqual(["bots/new.md"]);
      const afterNew = source.changeEpoch!();
      gate.resolve();
      const older = await first;
      expect(older?.notes.map((note) => note.path)).toEqual(["bots/old.md"]);
      // The superseded request changed neither the kept list nor the change epoch.
      expect(source.changeEpoch!()).toBe(afterNew);
      const third = await source.load("bots", true);
      expect(third?.notes.map((note) => note.path)).toEqual(["bots/new.md"]);
      expect(calls).toBe(2);
    } finally {
      gate.resolve();
      stop?.();
    }
  });

  test("device-first ask: a late refusal cannot delete the newer last-complete list", async () => {
    forgetPageCache();
    const gate = deferred<void>();
    const notYet: FolderNotesPage = { available: false, notes: [], cursor: null, missing: [] };
    let calls = 0;
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
      deviceFirst: true,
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
      const first = source.load("bots", true);
      while (calls === 0) await sleep(0);
      announceBucketWrite({ workspaceId: "ws-test", path: "bots/pending.md" });
      const second = await source.load("bots", true);
      expect(second?.missing).toEqual(["bots/pending.md"]);
      const firstRejected = expect(first).rejects.toBeInstanceOf(ConvexError);
      gate.resolve();
      await firstRejected;
      const third = await source.load("bots", true);
      expect(third?.missing).toEqual(["bots/pending.md"]);
    } finally {
      gate.resolve();
      stop?.();
    }
  });

  test("device-first fixture: an open renders the same rows without duplicates", async () => {
    forgetPageCache();
    const fixture = buildFixture(false);
    const recorder = newRecorder();
    const source = makeSource(fixture, recorder, { deviceFirst: true });
    const read = await readFolder(source, fixture.target, false);
    expect(read.complete).toBe(true);
    expect(read.notes.map((note) => note.path)).toContain(`${fixture.target}/about.md`);
    expect(recorder.duplicatePeak).toBeLessThanOrEqual(1);
  });

  test("partial loads are drawn and kept, then replaced by the complete read", async () => {
    forgetPageCache();
    const fixture = buildFixture(false);
    let complete = false;
    const source = folderListSource({
      workspaceId: "ws-test",
      scope: "team",
      canEdit: false,
      online: () => true,
      openMirror: async () => null,
      needed: async () => () => new Set<string>(),
      io: {
        folderNotes: async (folder, _subfolders, _cursor) => {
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

  test("a refusal is not cached and the next open asks again", async () => {
    forgetPageCache();
    const fixture = buildFixture(false);
    const recorder = newRecorder();
    const failOnce = new Set([`folder:${fixture.target}`]);
    const source = makeSource(fixture, recorder, { latencyMs: 0, failOnce });
    await expect(readFolder(source, fixture.target)).rejects.toThrow();
    const retry = await readFolder(source, fixture.target, true);
    expect(retry.notes.some((note) => note.path === `${fixture.target}/about.md`)).toBe(true);
  });
});
