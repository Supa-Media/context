/**
 * Made-up folder fixtures shared by the SUPA-528 folder-read tests: the fixture workspace, a
 * recording `folderListSource` with optional latency, and the per-device open measurement.
 * All data is made up; nothing reaches the network.
 */

import { ConvexError } from "convex/values";
import { createFolderReadQueue, type FolderReadQueue } from "../features/console/files/folderReadQueue";
import { cachedFront, folderPageReady, forgetPageCache, preloadFronts, readAbout, readFolder, readFronts } from "../features/console/files/folderPage/pageCache";
import { preloadAreas } from "../features/console/files/folderPage/areas/preloadAreas";
import { preloadProjects } from "../features/console/files/folderPage/preloadProjects";
import { folderListSource } from "../features/offline/folderListSource";
import { frontNotesThroughGateway } from "../features/offline/gatewayFolderNotes";
import { FRONT_NOTES } from "../../mcp/src/lists/grammar.js";
import type { FolderListSource, ListNote } from "../features/console/files/listBlock/model";

export const GATEWAY = "https://gateway.test/files/folder-notes";
export const NOW = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/* ----------------------------- fixture workspace ----------------------------- */

export interface Fixture {
  readonly notes: readonly ListNote[];
  readonly target: string;
  readonly large: boolean;
}

export function buildFixture(large: boolean): Fixture {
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

export interface RequestRecord {
  readonly key: string;
  readonly kind: string;
  start: number;
  end: number;
}

export interface Recorder {
  active: number;
  peak: number;
  duplicatePeak: number;
  readonly requests: RequestRecord[];
  readonly activeByKey: Map<string, number>;
}

export function newRecorder(): Recorder {
  return { active: 0, peak: 0, duplicatePeak: 0, requests: [], activeByKey: new Map() };
}

export function begin(recorder: Recorder, key: string, kind: string): RequestRecord {
  recorder.active += 1;
  recorder.peak = Math.max(recorder.peak, recorder.active);
  const same = (recorder.activeByKey.get(key) ?? 0) + 1;
  recorder.activeByKey.set(key, same);
  recorder.duplicatePeak = Math.max(recorder.duplicatePeak, same);
  const entry: RequestRecord = { key, kind, start: NOW(), end: 0 };
  recorder.requests.push(entry);
  return entry;
}

export function finish(recorder: Recorder, key: string, entry: RequestRecord): void {
  entry.end = NOW();
  recorder.active -= 1;
  const same = (recorder.activeByKey.get(key) ?? 1) - 1;
  if (same <= 0) recorder.activeByKey.delete(key);
  else recorder.activeByKey.set(key, same);
}

const parent = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
export const base = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const row = (note: ListNote) => ({
  path: note.path,
  updatedAt: note.updatedAt ?? 1,
  props: JSON.stringify({ properties: note.properties, heading: note.heading ?? null, lede: note.lede ?? null }),
  ...(note.text === undefined ? {} : { text: note.text }),
});

export function makeSource(
  fixture: Fixture,
  queue: FolderReadQueue,
  recorder: Recorder,
  options: { latencyMs?: number; hold?: Map<string, Promise<void>>; failOnce?: Set<string>; visible?: (note: ListNote) => boolean; deviceFirst?: boolean } = {},
): FolderListSource {
  const latency = options.latencyMs ?? 0;
  const held = options.hold ?? new Map<string, Promise<void>>();
  const failOnce = options.failOnce ?? new Set<string>();
  const visible = options.visible ?? (() => true);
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
    const rows = fixture.notes.filter((note) => note.path.startsWith(prefix)).filter(visible).map((note) => {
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
    }).filter(visible).map(row);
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
    ...(options.deviceFirst ? { deviceFirst: true } : {}),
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

export interface OpenResult {
  openMs: number;
  peak: number;
  duplicatePeak: number;
  requests: number;
  paths: string[];
  complete: boolean;
  settled: boolean;
}

export type Device = "mobile" | "desktop";

export async function openTarget(fixture: Fixture, enabled: boolean, latencyMs: number, target = fixture.target, device: Device = "desktop", visible?: (note: ListNote) => boolean): Promise<OpenResult> {
  forgetPageCache();
  const queue = createFolderReadQueue({ enabled });
  const recorder = newRecorder();
  const source = makeSource(fixture, queue, recorder, { latencyMs, ...(visible === undefined ? {} : { visible }) });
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

