/**
 * @jest-environment jsdom
 */

import "./gatewayActions";
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ConvexError } from "convex/values";
import type { FileBrowser } from "../features/console/files/browser";
import type { FileEntry, FolderListing, OpenNote } from "../features/console/files/types";
import type { MirrorStore } from "../features/offline/mirrorStoreCore";
import type { PendingWrite } from "../features/offline/outbox";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** SUPA-457: a new note made with no signal whose default name is taken. Harness from `offlineFileOpsConsole.test.ts`. */

let mockMirror: MirrorStore;
jest.mock("../features/offline/mirrorStore", () => ({
  openMirrorStore: async () => mockMirror,
}));

const actions: Record<string, (args: never) => Promise<unknown>> = {};
const bound: Record<string, (args: never) => Promise<unknown>> = {};

jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  return {
    useQueries: () => ({}),
    useConvex: () => ({ query: async () => null }),
    useAction: (ref: never) => {
      const name = getFunctionName(ref);
      bound[name] ??= (args: never) => actions[name]!(args);
      return bound[name];
    },
    useQuery: () => undefined,
    useMutation: () => async () => undefined,
  };
});

/* eslint-disable @typescript-eslint/no-require-imports */
const { useFileBrowser } =
  require("../features/console/files/useFileBrowser") as typeof import("../features/console/files/useFileBrowser");
const { memoryMirrorStore } =
  require("../features/offline/mirrorStoreCore") as typeof import("../features/offline/mirrorStoreCore");
const { syncContext } =
  require("../features/offline/mirrorSync") as typeof import("../features/offline/mirrorSync");
const { neededEtags } =
  require("../features/offline/mirrorHolds") as typeof import("../features/offline/mirrorHolds");
const { openStore } =
  require("../features/offline/store") as typeof import("../features/offline/store");
const { currentEpoch } =
  require("../features/offline/epoch") as typeof import("../features/offline/epoch");
const { putOutbox } =
  require("../features/offline/cache") as typeof import("../features/offline/cache");
const { restoreFor } =
  require("../features/offline/restore") as typeof import("../features/offline/restore");
const { enqueue, emptyOutbox } =
  require("../features/offline/outbox") as typeof import("../features/offline/outbox");
const { drainOutbox } =
  require("../features/offline/sync") as typeof import("../features/offline/sync");
const { editorReducer, emptyEditor } =
  require("../features/console/files/editor") as typeof import("../features/console/files/editor");
const { legacyDraftFor } =
  require("../features/console/collaboration/legacyDraft") as typeof import("../features/console/collaboration/legacyDraft");
/* eslint-enable @typescript-eslint/no-require-imports */

const W = "w1";
const PLAN = "1-projects/plan.md";

function noteAt(path: string, text: string, etag: string): OpenNote {
  return { path, text, etag, visibility: "private", inherited: "private", exception: false, readOnly: false };
}

let bucket: Map<string, OpenNote>;
/** Every call that reached the bucket, in order, as a sentence. */
let calls: string[];
let browser: FileBrowser;
let online = true;
let version = 0;

function setOnline(value: boolean): void {
  online = value;
  Object.defineProperty(window.navigator, "onLine", { get: () => online, configurable: true });
  act(() => {
    window.dispatchEvent(new Event(value ? "online" : "offline"));
  });
}

async function settle(rounds = 30) {
  await act(async () => {
    for (let i = 0; i < rounds; i += 1) await Promise.resolve();
  });
}

function entry(kind: "file" | "folder", path: string): FileEntry {
  return {
    kind,
    path,
    name: path.slice(path.lastIndexOf("/") + 1),
    visibility: "private",
    inherited: "private",
    exception: false,
    readOnly: false,
  };
}

/** A folder's listing, derived from the bucket's keys the way the server derives it. */
function listing(folder: string): FolderListing {
  const prefix = folder === "" ? "" : `${folder}/`;
  const entries = new Map<string, FileEntry>();
  for (const path of bucket.keys()) {
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    const slash = rest.indexOf("/");
    const child = slash === -1 ? path : `${prefix}${rest.slice(0, slash)}`;
    entries.set(child, entry(slash === -1 ? "file" : "folder", child));
  }
  return {
    path: folder,
    folderDefault: "private",
    entries: [...entries.values()],
    truncated: false,
    manifestUsable: true,
  };
}

async function syncNow() {
  const epoch = currentEpoch();
  await act(async () => {
    await syncContext(
      {
        store: mockMirror,
        epoch,
        mine: () => epoch === currentEpoch(),
        now: () => Date.now(),
        needed: (workspaceId) => neededEtags(openStore(), workspaceId),
        manifest: async () => ({
          entries: [...bucket.values()].map((note) => ({
            path: note.path,
            etag: note.etag,
            visibility: note.visibility,
            inherited: note.inherited,
            exception: false,
            readOnly: false,
          })),
          cursor: null,
          truncated: false,
          manifestUsable: true,
        }),
        readNotes: async (_workspaceId, paths) =>
          paths.map((path) => {
            const found = bucket.get(path);
            return found === undefined
              ? { path, outcome: "error" as const, code: "FILE_NOT_FOUND", message: "gone" }
              : { path, outcome: "read" as const, note: found };
          }),
      },
      { workspaceId: W, tier: "private" },
    );
  });
}

function mount(): () => void {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  function Probe() {
    browser = useFileBrowser({ workspaceId: W, tier: "private", canEdit: true });
    return null;
  }
  act(() => root.render(createElement(Probe)));
  return () => {
    act(() => root.unmount());
    container.remove();
  };
}

const fn = (name: string) => `functions/files:${name}`;
const conflict = (currentEtag?: string) =>
  new ConvexError({ code: "CONFLICT", message: "That note changed somewhere else.", currentEtag });

/** The server's check, for the three ops: the version asked about, or a conflict. */
function checkVersion(path: string, expectedEtag: string | undefined) {
  const current = bucket.get(path);
  if (current === undefined) throw new ConvexError({ code: "FILE_NOT_FOUND", message: "That file does not exist." });
  if (expectedEtag !== undefined && expectedEtag !== current.etag) throw conflict(current.etag);
  return current;
}

let unmount: (() => void) | null = null;

beforeEach(() => {
  window.localStorage.clear();
  mockMirror = memoryMirrorStore();
  calls = [];
  version = 0;
  bucket = new Map([
    [PLAN, noteAt(PLAN, "# Plan\n", "e1")],
    ["0-inbox/old-notes.md", noteAt("0-inbox/old-notes.md", "# Old\n", "e2")],
    ["2-areas/trips/README.md", noteAt("2-areas/trips/README.md", "# Trips\n", "e3")],
  ]);
  setOnline(true);
  actions[fn("listFiles")] = async (args: never) => listing((args as unknown as { path: string }).path);
  actions[fn("notePaths")] = async () => ({ paths: [...bucket.keys()] });
  actions[fn("readNote")] = async (args: never) => {
    const { path } = args as unknown as { path: string };
    const found = bucket.get(path);
    if (found === undefined) throw new ConvexError({ code: "FILE_NOT_FOUND", message: "gone" });
    return found;
  };
  actions[fn("writeNote")] = async (args: never) => {
    const write = args as unknown as { path: string; text: string; expectedEtag?: string };
    calls.push(`write ${write.path} @${write.expectedEtag ?? "create"}`);
    const current = bucket.get(write.path);
    // The server's create: no expected version means "new, and a conflict if it is there".
    if (write.expectedEtag !== current?.etag) throw conflict(current?.etag);
    const etag = `v${++version}`;
    bucket.set(write.path, noteAt(write.path, write.text, etag));
    return { path: write.path, etag, conflictCheck: "conditional" };
  };
  actions[fn("moveEntry")] = async (args: never) => {
    const move = args as unknown as { from: string; to: string; expectedEtag?: string };
    calls.push(`move ${move.from} → ${move.to} @${move.expectedEtag ?? "unchecked"}`);
    const inside = [...bucket.keys()].filter((path) => path.startsWith(`${move.from}/`));
    if (inside.length > 0) {
      // A folder: every note under it, at its version (notes-by-id: a move renames rows).
      for (const path of inside) {
        const note = bucket.get(path)!;
        bucket.delete(path);
        const to = move.to + path.slice(move.from.length);
        bucket.set(to, { ...note, path: to });
      }
      return { kind: "moved", from: move.from, to: move.to, paths: inside.map((path) => move.to + path.slice(move.from.length)) };
    }
    const current = checkVersion(move.from, move.expectedEtag);
    const etag = `v${++version}`;
    bucket.delete(move.from);
    bucket.set(move.to, noteAt(move.to, current.text, etag));
    return { kind: "moved", from: move.from, to: move.to, paths: [move.to], etag };
  };
  actions[fn("trashEntry")] = async (args: never) => {
    const trash = args as unknown as { path: string; expectedEtag?: string };
    calls.push(`trash ${trash.path} @${trash.expectedEtag ?? "unchecked"}`);
    const inside = [...bucket.keys()].filter((path) => path.startsWith(`${trash.path}/`));
    for (const path of inside) bucket.delete(path);
    if (inside.length > 0) return { kind: "moved", from: trash.path, to: `.context/trash/x/${trash.path}`, paths: [] };
    checkVersion(trash.path, trash.expectedEtag);
    bucket.delete(trash.path);
    return { kind: "moved", from: trash.path, to: `.context/trash/x/${trash.path}`, paths: [] };
  };
  actions[fn("createDirectory")] = async (args: never) => {
    const { path } = args as unknown as { path: string };
    calls.push(`folder ${path}`);
    bucket.set(`${path}/README.md`, noteAt(`${path}/README.md`, `# ${path}\n`, `v${++version}`));
    return { kind: "folderCreated", path, readme: `${path}/README.md` };
  };
  actions[fn("duplicateEntry")] = async () => {
    calls.push("duplicate");
    return new Promise(() => {});
  };
  unmount = mount();
});

afterEach(() => {
  unmount?.();
  unmount = null;
  setOnline(true);
});

/** Loaded online and mirrored, then the signal goes. */
async function onTheTrain() {
  await settle();
  browser.toggleFolder("1-projects");
  browser.toggleFolder("0-inbox");
  await settle();
  await syncNow();
  setOnline(false);
  await settle();
}

const names = (folder: string) => browser.listings[folder]?.entries.map((one) => one.path) ?? [];

const { untitledStem } =
  require("../features/console/files/untitled") as typeof import("../features/console/files/untitled");
const STEM = untitledStem(new Date());
const TAKEN = `0-inbox/${STEM}.md`;
const NEXT = `0-inbox/${STEM}-2.md`;
const OLD = "# Shopping\n\nold1 old2 old3\n";
const MINE = "# Kite\n\nnew1 new2 new3\n";
const everything = () => [...bucket.values()].map((n) => n.text).join("\n");

/** list: never asked for (unlisted) / loaded before the other note was made (stale) / loaded and up to date (listed). when: signal lost before or after the press. */
async function clash(list: "unlisted" | "stale" | "listed", when: "before" | "after") {
  if (list !== "stale") bucket.set(TAKEN, noteAt(TAKEN, OLD, "o1"));
  await settle();
  if (list === "unlisted") actions[fn("listFiles")] = async (args: never) => {
    const { path } = args as unknown as { path: string };
    if (path === "0-inbox" && !online) return new Promise(() => {});
    if (path === "0-inbox") throw new Error("not loaded");
    return listing(path);
  };
  else { browser.toggleFolder("0-inbox"); await settle(); }
  if (list === "stale") bucket.set(TAKEN, noteAt(TAKEN, OLD, "o1"));
  if (when === "before") { setOnline(false); await settle(); }
  await act(async () => { browser.createUntitled("0-inbox", "note"); });
  await settle();
  if (when === "after") { setOnline(false); await settle(); }
  const opened = browser.editor.path;
  if (opened !== null) {
    await act(async () => { browser.setDraft(MINE); });
    await act(async () => { browser.save(); });
    await settle();
  }
  actions[fn("listFiles")] = async (args: never) => listing((args as unknown as { path: string }).path);
  setOnline(true);
  await settle(120);
  return opened;
}
const state = () => ({ path: browser.editor.path, status: browser.editor.status, calls, old: everything().includes("old1"), mine: everything().includes("new1") });

/**
 * SUPA-457. A queued create refused because its generated name is taken moves to the next free one, as an online
 * one does (`UnsentCreate.retarget`).
 */
describe("a new untitled note made with no signal, its default name taken", () => {
  for (const list of ["unlisted", "stale", "listed"] as const)
    for (const when of ["before", "after"] as const)
      test(`${list}, signal lost ${when} the press: both notes are kept and nobody is asked`, async () => {
        await clash(list, when);
        expect(state()).toMatchObject({ old: true, mine: true });
        expect(browser.editor.status).not.toBe("conflict");
        expect(bucket.get(NEXT)?.text).toBe(MINE);
      });
});

/** The queue as today's app wrote it down, and then this one started on it. */
async function startWith(path: string, writes: Partial<PendingWrite>[]) {
  unmount?.();
  await putOutbox(openStore(), {
    version: 1,
    workspaceId: W,
    ops: [],
    writes: writes.map((write) => ({ path, text: MINE, baseEtag: null, queuedAt: 1, updatedAt: 1, state: "pending" as const, attempts: 0, ...write })),
  });
  unmount = mount();
  await settle(200);
}

describe("notes already waiting on a device when the fix arrives", () => {
  const clashed = { state: "conflicted" as const, attempts: 1, conflict: { currentEtag: "o1", message: "A file already exists at that path.", noticedAt: 1 } };
  for (const [name, waiting] of [["still waiting", {}], ["already marked as a clash", clashed]] as const)
    test(`${name}: both notes keep all their words`, async () => {
      bucket.set(TAKEN, noteAt(TAKEN, OLD, "o1"));
      await startWith(TAKEN, [waiting]);
      expect(bucket.get(TAKEN)?.text).toBe(OLD);
      expect(bucket.get(NEXT)?.text).toBe(MINE);
    });

  test("the next name is taken too: the one after it, and nothing is replaced", async () => {
    bucket.set(TAKEN, noteAt(TAKEN, OLD, "o1"));
    bucket.set(NEXT, noteAt(NEXT, "# Other\n", "o2"));
    await startWith(TAKEN, [{}]);
    expect(bucket.get(TAKEN)?.text).toBe(OLD);
    expect(bucket.get(NEXT)?.text).toBe("# Other\n");
    expect(bucket.get(`0-inbox/${STEM}-3.md`)?.text).toBe(MINE);
  });

  test("a name the person typed still asks, and nothing is written first", async () => {
    const typed = "0-inbox/shopping.md";
    bucket.set(typed, noteAt(typed, OLD, "o1"));
    await startWith(typed, [{}]);
    await act(async () => { browser.select(typed); });
    await settle(120);
    expect(browser.editor.status).toBe("conflict");
    expect(calls).toEqual([`write ${typed} @create`]);
    expect(bucket.get(typed)?.text).toBe(OLD);
    expect([...bucket.keys()]).toHaveLength(4);
  });
});

describe("a save whose answer was lost", () => {
  for (const [name, stored, waiting] of [
    ["nothing typed since", MINE, MINE],
    ["more typed since", MINE, `${MINE}more\n`],
  ] as const)
    test(`${name}: no second copy`, async () => {
      bucket.set(TAKEN, noteAt(TAKEN, stored, "o1"));
      await startWith(TAKEN, [{ text: waiting, tried: [stored] }]);
      expect(bucket.get(TAKEN)?.text).toBe(waiting);
      expect(bucket.has(NEXT)).toBe(false);
    });

  // The server adds the date properties a few seconds after a save lands.
  const dated = (text: string) => `---\ncreated: 2026-12-25\nmodified: 2026-12-25\n---\n${text}`;
  for (const [name, waiting] of [
    ["nothing typed since", MINE],
    ["more typed since", `${MINE}more\n`],
  ] as const)
    test(`the stored copy has been given dates, ${name}: no second copy`, async () => {
      bucket.set(TAKEN, noteAt(TAKEN, dated(MINE), "o1"));
      await startWith(TAKEN, [{ text: waiting, tried: [MINE] }]);
      expect(bucket.has(NEXT)).toBe(false);
      expect(bucket.get(TAKEN)?.text).toBe(waiting === MINE ? dated(MINE) : waiting);
    });

  test("the send that landed is not forgotten when later tries fail with more typed", async () => {
    const first = enqueue(emptyOutbox(W), { path: TAKEN, text: MINE, baseEtag: null, now: 1 });
    const offline = async () => ({ kind: "failed" as const, message: "no connection" });
    let queued = (await drainOutbox(first, { write: offline, now: () => 2 })).outbox;
    queued = enqueue(queued, { path: TAKEN, text: `${MINE}more\n`, baseEtag: null, now: 3 });
    queued = (await drainOutbox(queued, { write: offline, now: () => 4 })).outbox;

    const sent: string[] = [];
    const { report } = await drainOutbox(queued, {
      write: async (write) => {
        sent.push(`${write.path} ${write.baseEtag}`);
        return write.baseEtag === "o1"
          ? { kind: "written" as const, etag: "o2", conflictCheck: "read-compare" as const }
          : { kind: "conflict" as const, message: "taken" };
      },
      stored: async () => ({ text: dated(MINE), etag: "o1" }),
      now: () => 5,
    });
    expect(report.moved).toEqual([]);
    expect(sent).toEqual([`${TAKEN} null`, `${TAKEN} o1`]);
  });

  test("the lost send is remembered", async () => {
    const write = actions[fn("writeNote")]!;
    actions[fn("writeNote")] = async (args: never) => {
      await write(args);
      throw new Error("the connection dropped");
    };
    await startWith(TAKEN, [{}]);
    actions[fn("writeNote")] = write;
    setOnline(false);
    await settle();
    setOnline(true);
    await settle(200);
    expect(bucket.get(TAKEN)?.text).toBe(MINE);
    expect(bucket.has(NEXT)).toBe(false);
  });
});

describe("an existing note edited with no signal while somebody else changed it", () => {
  test("is opened against the version it was typed on, so nothing replaces the other change", () => {
    const note = noteAt(PLAN, "# Plan\ntheirs\n", "e9");
    const restored = restoreFor({
      note,
      pending: { path: PLAN, text: "# Plan\nmine\n", baseEtag: "e1", queuedAt: 1, updatedAt: 1, state: "pending", attempts: 0 },
    });
    const editor = editorReducer(emptyEditor, { type: "opened", note, restored });
    expect(legacyDraftFor(editor)?.baseEtag).toBe("e1");
  });

  test("saving the stored note does not fold into a new note waiting under its name", () => {
    let outbox = enqueue(emptyOutbox(W), { path: TAKEN, text: MINE, baseEtag: null, now: 1 });
    outbox = enqueue(outbox, { path: TAKEN, text: "# edited\n", baseEtag: "o1", now: 2 });
    expect(outbox.writes.map((one) => [one.path, one.text, one.baseEtag])).toEqual([
      [NEXT, MINE, null],
      [TAKEN, "# edited\n", "o1"],
    ]);
  });
});

describe("typing on a new note as it becomes shared", () => {
  test("is based on the shared version that holds what was sent, so the editor stays writable", async () => {
    await settle();
    setOnline(false);
    await settle();
    await act(async () => { browser.createUntitled("0-inbox", "note"); });
    await settle();
    await act(async () => { browser.setDraft(MINE); });
    await act(async () => { browser.save(); });
    await settle();
    // The read after the create answers with a shared version, after more typing.
    const read = actions[fn("readNote")]!;
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    actions[fn("readNote")] = async (args: never) => {
      const found = (await read(args)) as OpenNote;
      await held;
      return { ...found, etag: "c2.doc-1.r0" };
    };
    setOnline(true);
    await settle(200);
    await act(async () => { browser.setDraft(`${MINE}more\n`); });
    await act(async () => { release(); });
    await settle();
    expect(legacyDraftFor(browser.editor)).toEqual({ baseline: MINE, desired: `${MINE}more\n`, baseEtag: "c2.doc-1.r0" });
  });
});

describe("a new note open on screen when the signal comes back", () => {
  test("stays open while the folder has not been read again", async () => {
    await settle();
    browser.toggleFolder("0-inbox");
    await settle();
    setOnline(false);
    await settle();
    await act(async () => { browser.createUntitled("0-inbox", "note"); });
    await settle();
    await act(async () => { browser.setDraft(MINE); });
    await act(async () => { browser.save(); });
    await settle();
    // No read of the folder answers: the queue leaving is all that happens.
    actions[fn("listFiles")] = async () => new Promise(() => {});
    setOnline(true);
    await settle(200);
    expect(browser.editor.path).toBe(TAKEN);
    expect(names("0-inbox")).toContain(TAKEN);
  });

  test("stays listed when a read of the folder from before it landed answers afterwards", async () => {
    await settle();
    browser.toggleFolder("0-inbox");
    await settle();
    setOnline(false);
    await settle();
    await act(async () => { browser.createUntitled("0-inbox", "note"); });
    await settle();
    await act(async () => { browser.setDraft(MINE); });
    await act(async () => { browser.save(); });
    await settle();
    // Asked before the create, answered after it.
    const list = actions[fn("listFiles")]!;
    const write = actions[fn("writeNote")]!;
    let answer = () => {};
    let land = () => {};
    const listed = new Promise<void>((resolve) => { answer = resolve; });
    const written = new Promise<void>((resolve) => { land = resolve; });
    actions[fn("writeNote")] = async (args: never) => { await written; return write(args); };
    actions[fn("listFiles")] = async (args: never) => { const before = await list(args); await listed; return before; };
    setOnline(true);
    await settle(60);
    await act(async () => { browser.ensureListing!("0-inbox", true); });
    await settle();
    await act(async () => { land(); });
    await settle(200);
    await act(async () => { answer(); });
    await settle(60);
    expect(names("0-inbox")).toContain(TAKEN);
  });
});

describe("the shared document taking over typing that is also queued", () => {
  test("drops the queued copy of the same words, whichever version it was based on", async () => {
    bucket.set(TAKEN, noteAt(TAKEN, OLD, "o1"));
    await onTheTrain();
    await act(async () => { browser.select(TAKEN); });
    await settle();
    await act(async () => { browser.setDraft(MINE); });
    await act(async () => { browser.save(); });
    await settle(60);
    await act(async () => {
      browser.setCollaborationState!({
        text: MINE, etag: "c2.doc-1.r1", status: "saved", pending: 0,
        legacyAdopted: { path: TAKEN, text: MINE, baseEtag: "c2.doc-1.r0" },
      });
    });
    calls.length = 0;
    setOnline(true);
    await settle(200);
    expect(calls.filter((call) => call.startsWith("write "))).toEqual([]);
  });
});
