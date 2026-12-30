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
  type FolderReadQueue,
} from "../features/console/files/folderReadQueue";
import { cachedFolder, cachedFront, folderPageReady, forgetPageCache, preloadFronts, readAbout, readFolder, readFronts } from "../features/console/files/folderPage/pageCache";
import { preloadAreas } from "../features/console/files/folderPage/areas/preloadAreas";
import { preloadProjects } from "../features/console/files/folderPage/preloadProjects";
import { folderListSource } from "../features/offline/folderListSource";
import { frontNotesThroughGateway } from "../features/offline/gatewayFolderNotes";
import { announceBucketWrite } from "../features/console/files/bucketWrites";
import { FRONT_NOTES } from "../../mcp/src/lists/grammar.js";
import type { FolderListSource, ListNote } from "../features/console/files/listBlock/model";

const GATEWAY = "https://gateway.test/files/folder-notes";
const NOW = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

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

/* ----------------------------- fixture workspace ----------------------------- */

interface Fixture {
  readonly notes: readonly ListNote[];
  readonly target: string;
  readonly large: boolean;
}

function buildFixture(large: boolean): Fixture {
  const notes: ListNote[] = [];
  const add = (path: string, text?: string) => {
    notes.push({
      path,
      properties: {},
      updatedAt: 1,
      heading: path,
      lede: null,
      ...(text === undefined ? {} : { text }),
    });
  };
  const projects = large ? 36 : 4;
  for (let at = 0; at < projects; at += 1) {
    const slug = `project-${at}`;
    add(`projects/${slug}/about.md`, `# ${slug}\n\nA made-up project.\n`);
    add(`projects/${slug}/plan.md`, `# ${slug} plan\n`);
    if (large || at === 0) {
      add(`projects/${slug}/tasks/about.md`, `# ${slug} tasks\n`);
      add(`projects/${slug}/tasks/t1.md`, `# Task\n`);
    }
  }
  const areas = large ? 24 : 3;
  for (let at = 0; at < areas; at += 1) {
    add(`organization/areas/area-${at}/about.md`, `# Area ${at}\n\nA made-up area.\n`);
    add(`organization/areas/area-${at}/notes.md`, `# Notes\n`);
  }
  const bots = large ? 12 : 3;
  for (let at = 0; at < bots; at += 1) {
    add(`bots/owner/bot-${at}/about.md`, `# bot ${at}\nbot: bot-${at}\n`);
  }
  add("organization/areas/bots/old/about.md", "# old bot\n");
  add("organization/areas/people/person.md", "# Person\nkind: agent\n");
  return { notes, target: large ? "projects/project-3" : "projects/project-1", large };
}

interface RequestRecord {
  readonly key: string;
  readonly kind: string;
  start: number;
  end: number;
}

interface Recorder {
  active: number;
  peak: number;
  duplicatePeak: number;
  readonly requests: RequestRecord[];
  readonly activeByKey: Map<string, number>;
}

function newRecorder(): Recorder {
  return { active: 0, peak: 0, duplicatePeak: 0, requests: [], activeByKey: new Map() };
}

function begin(recorder: Recorder, key: string, kind: string): RequestRecord {
  recorder.active += 1;
  recorder.peak = Math.max(recorder.peak, recorder.active);
  const same = (recorder.activeByKey.get(key) ?? 0) + 1;
  recorder.activeByKey.set(key, same);
  recorder.duplicatePeak = Math.max(recorder.duplicatePeak, same);
  const entry: RequestRecord = { key, kind, start: NOW(), end: 0 };
  recorder.requests.push(entry);
  return entry;
}

function finish(recorder: Recorder, key: string, entry: RequestRecord): void {
  entry.end = NOW();
  recorder.active -= 1;
  const same = (recorder.activeByKey.get(key) ?? 1) - 1;
  if (same <= 0) recorder.activeByKey.delete(key);
  else recorder.activeByKey.set(key, same);
}

const parent = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const row = (note: ListNote) => ({
  path: note.path,
  updatedAt: note.updatedAt ?? 1,
  props: JSON.stringify({ properties: note.properties, heading: note.heading ?? null, lede: note.lede ?? null }),
  ...(note.text === undefined ? {} : { text: note.text }),
});

function makeSource(fixture: Fixture, queue: FolderReadQueue, recorder: Recorder, options: { latencyMs?: number; hold?: Map<string, Promise<void>>; failOnce?: Set<string> } = {}): FolderListSource {
  const latency = options.latencyMs ?? 0;
  const held = options.hold ?? new Map<string, Promise<void>>();
  const failOnce = options.failOnce ?? new Set<string>();
  const noteText = (path: string) => fixture.notes.find((note) => note.path === path)?.text ?? `# ${base(path)}\n\nMade-up words.\n`;
  const work = async <T>(key: string, kind: string, run: () => T | Promise<T>): Promise<T> => {
    const entry = begin(recorder, key, kind);
    try {
      if (held.has(key)) await held.get(key);
      if (latency > 0) await sleep(latency);
      return await run();
    } finally {
      finish(recorder, key, entry);
    }
  };
  const folderPage = (folder: string, depth: number | undefined) => {
    const prefix = folder === "" ? "" : `${folder}/`;
    const rows = fixture.notes.filter((note) => note.path.startsWith(prefix)).map((note) => {
      const relative = note.path.slice(prefix.length);
      // A level listing carries the folder's own notes and, at a page depth, two levels and the next front notes.
      if (depth === undefined) return row(note);
      const segments = relative.split("/").length;
      if (segments <= depth) return row(note);
      if (segments === depth + 1 && FRONT_NOTES.includes(base(note.path))) return row(note);
      return null;
    }).filter((each): each is ReturnType<typeof row> => each !== null);
    return { kind: "folderNotes", available: true, notes: rows, cursor: null, missing: [] };
  };
  const frontPage = (folder: string) => {
    const rows = fixture.notes.filter((note) => {
      if (!FRONT_NOTES.includes(base(note.path))) return false;
      const dir = parent(note.path);
      if (folder === "") return dir.split("/").length <= 1;
      return dir === folder || parent(dir) === folder;
    }).map(row);
    return { kind: "folderNotes", available: true, notes: rows, cursor: null, missing: [] };
  };
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { folder: string; depth?: number; fronts?: boolean };
    const folder = body.folder;
    const key = `front:${folder}`;
    const entry = begin(recorder, key, "front");
    try {
      if (held.has(key)) await held.get(key);
      if (latency > 0) await sleep(latency);
      return { status: 200, json: async () => (body.fronts === true ? frontPage(folder) : folderPage(folder, body.depth)) } as Response;
    } finally {
      finish(recorder, key, entry);
    }
  }) as unknown as typeof fetch;
  const queueFor = (options: { queue?: FolderReadQueue } | undefined) => options?.queue ?? queue;
  return folderListSource({
    workspaceId: "ws-test",
    scope: "team",
    canEdit: false,
    queue,
    online: () => true,
    openMirror: async () => null,
    needed: async () => () => new Set<string>(),
    io: {
      folderNotes: (folder, _subfolders, _cursor, depth) =>
        work(`folder:${folder}:${depth ?? "all"}`, "folder", () => {
          if (failOnce.delete(`folder:${folder}`)) throw new ConvexError({ code: "denied", message: "You are not a member of this context." });
          return folderPage(folder, depth);
        }),
      frontNotes: (folders, frontOptions) =>
        frontNotesThroughGateway({
          url: GATEWAY,
          token: async () => "t",
          folders,
          fetchImpl,
          queue: queueFor(frontOptions),
          ...(frontOptions?.priority === undefined ? {} : { priority: frontOptions.priority }),
          ...(frontOptions?.epoch === undefined ? {} : { epoch: frontOptions.epoch }),
          ...(frontOptions?.signal === undefined ? {} : { signal: frontOptions.signal }),
        }),
      aboutNotes: async () => null,
      peekNote: (path) =>
        work(`body:${path}`, "body", () => ({ text: noteText(path), encrypted: false })),
      readNote: (path) =>
        work(`note:${path}`, "note", () => ({
          path,
          text: noteText(path),
          etag: "e1",
          visibility: "team" as const,
          inherited: "team" as const,
          exception: false,
          readOnly: false,
        })),
      readNotes: async () => [],
      writeNote: async (path) => ({ path }),
    },
  });
}

async function idle(recorder: Recorder, timeoutMs = 4000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (recorder.active > 0 && Date.now() < until) await sleep(5);
  await sleep(5);
}

interface OpenResult {
  openMs: number;
  peak: number;
  duplicatePeak: number;
  requests: number;
  paths: string[];
  complete: boolean;
  settled: boolean;
}

type Device = "mobile" | "desktop";

async function openTarget(fixture: Fixture, enabled: boolean, latencyMs: number, target = fixture.target, device: Device = "desktop"): Promise<OpenResult> {
  forgetPageCache();
  const queue = createFolderReadQueue({ enabled });
  const recorder = newRecorder();
  const source = makeSource(fixture, queue, recorder, { latencyMs });
  const stop = source.subscribe?.(() => {});
  // What the workspace listing starts as soon as it renders (BrowsePane): both surfaces preload Areas; only the compact
  // (mobile) surface preloads the shown listing's front notes. Each device is measured on its own profile.
  preloadProjects(source, "projects", { priority: "readAhead" });
  preloadAreas(source, "organization/areas", { priority: "readAhead" });
  if (device === "mobile") preloadFronts(source, ["projects", "organization/areas", "bots"], { priority: "readAhead" });
  for (const folder of ["bots", "organization/areas/bots", "organization/areas/people"]) {
    void readFolder(source, folder, false, { priority: "readAhead" }).catch(() => {});
  }
  const started = NOW();
  const [read, , body] = await Promise.all([
    readFolder(source, target, false, { priority: "page" }),
    readFronts(source, [target], false, { priority: "page" }),
    readAbout(source, `${target}/about.md`, false, { priority: "page" }),
  ]);
  const openMs = NOW() - started;
  const paths = read.notes.map((note) => note.path).sort();
  const complete = folderPageReady(source, target);
  const settled = cachedFront(source, target) !== undefined && body.kind !== "loading";
  await idle(recorder);
  stop?.();
  return { openMs, peak: recorder.peak, duplicatePeak: recorder.duplicatePeak, requests: recorder.requests.length, paths, complete, settled };
}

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
    controller.abort();
    const next = await readFolder(source, "projects/project-2", false, { priority: "page" });
    expect(next.complete).toBe(true);
    expect(next.notes.some((note) => note.path === "projects/project-2/about.md")).toBe(true);
    expect(cachedFolder(source, fixture.target)).toBeUndefined();
    blockerA.resolve();
    blockerB.resolve();
    await Promise.all([busyA, busyB, cancelled]);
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
    await Promise.all([busy.catch(() => undefined), queued]);
    expect(cachedFolder(blocked, "projects/project-2")).toBeUndefined();
  });
});
