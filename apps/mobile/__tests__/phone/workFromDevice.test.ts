/**
 * The Work page drawn from this phone's own copy while the server is asked (`offline/deviceQuery.ts`,
 * `folderPage/pageCache.ts`). On 2027-01-01 it waited 16 seconds for an answer the server had in a third of one.
 */
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { deviceReads, type DeviceReads } from "../../features/offline/deviceQuery";
import { currentEpoch } from "../../features/offline/epoch";
import { forgetMirrorLists } from "../../features/offline/mirrorLists";
import { NOTHING_NEEDED, putMirroredNotes, updateIndex } from "../../features/offline/mirror";
import { memoryMirrorStore, type MirrorStore } from "../../features/offline/mirrorStoreCore";
import { cachedFolder, forgetPageCache, readFolder } from "../../features/console/files/folderPage/pageCache";
import { setJobFoldersNow } from "../../features/console/files/jobIcons/jobFoldersNow";
import type { FolderListSource } from "../../features/console/files/listBlock/model";

const note = (path: string, status: string, noteId?: string) => ({
  kind: "file" as const, path, text: `---\nstatus: ${status}\n---\n# ${path}`, etag: `${path}-${status}`, visibility: "team" as const, inherited: "team" as const,
  exception: false, readOnly: false, encrypted: false, ...(noteId === undefined ? {} : { noteId }),
});
const NOTES = [note("about.md", "root", "id-root"), note("projects/about.md", "board", "id-board"), note("projects/tea/about.md", "open", "id-tea"), note("projects/tea/plan.md", "x", "id-plan"), note("projects/loose.md", "done", "id-loose")];

let store: MirrorStore;
const fill = async (notes: readonly ReturnType<typeof note>[], scope: "private" | "team" = "private", more: { listedComplete?: boolean } = {}) => {
  await putMirroredNotes(store, currentEpoch(), scope, "ws", notes as never, NOTHING_NEEDED, 5);
  await updateIndex(store, currentEpoch(), scope, "ws", (index) => { Object.assign(index, { listedComplete: true, ...more }); return true; });
};
const device = (scope: "private" | "team" = "private"): DeviceReads => deviceReads({ workspaceId: "ws", scope, openMirror: async () => store });

beforeEach(() => {
  store = memoryMirrorStore();
  forgetMirrorLists();
  forgetPageCache();
  setJobFoldersNow({ inbox: "inbox", archive: "archive", projects: "projects" });
});
afterEach(() => setJobFoldersNow({ inbox: "inbox", archive: "archive" }));

describe("what the device can say", () => {
  test("the folder's own layer, with its notes' properties and IDs", async () => {
    await fill(NOTES);
    const page = await device().queryNotes({ folder: "projects", sort: { status: "asc" } });
    expect(page?.rows.map((row) => [row.path, row.noteId, row.properties.status])).toEqual([["projects/loose.md", "id-loose", "done"], ["projects/tea/about.md", "id-tea", "open"]]);
  });

  // Half a list drawn as the whole one reads as "your project is gone".
  test("nothing, where the copy may be missing some", async () => {
    await fill(NOTES, "private", { listedComplete: false });
    expect(await device().queryNotes({ folder: "projects" })).toBeNull();
    store = memoryMirrorStore();
    forgetMirrorLists();
    expect(await device().queryNotes({ folder: "projects" })).toBeNull();
    await fill(NOTES);
    await updateIndex(store, currentEpoch(), "private", "ws", (index) => { index.entries.set("projects/new.md", { ...index.entries.get("projects/loose.md")!, path: "projects/new.md", noteId: "id-new", body: false }); return true; });
    expect(await device().queryNotes({ folder: "projects" })).toBeNull();
  });

  test("a note missing in another folder doesn't matter here", async () => {
    await fill(NOTES);
    await updateIndex(store, currentEpoch(), "private", "ws", (index) => { index.entries.set("recipes/new.md", { ...index.entries.get("projects/loose.md")!, path: "recipes/new.md", body: false }); return true; });
    expect((await device().queryNotes({ folder: "projects" }))?.rows).toHaveLength(2);
  });

  // Sabotage: read both clearances and a team reader sees what only the owner may.
  test("a team reader is told nothing of a copy filed for the owner", async () => {
    await fill(NOTES, "private");
    expect(await device("team").queryNotes({ folder: "projects" })).toBeNull();
  });

  test("the front notes of the folders above", async () => {
    await fill(NOTES);
    expect((await device().loadFront(["projects", ""]))?.map((each) => each.path)).toEqual(["projects/about.md", "about.md"]);
  });

  test("no copy on this device, or one that can't be opened", async () => {
    for (const openMirror of [async () => null, async () => { throw new Error("disk"); }]) {
      const reads = deviceReads({ workspaceId: "ws", scope: "private", openMirror });
      expect([await reads.queryNotes({ folder: "projects" }), await reads.loadFront(["projects"])]).toEqual([null, null]);
    }
  });
});

const later = <T,>() => { let give!: (value: T) => void; let fail!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { give = yes; fail = no; }); return { promise, give, fail }; };
const settle = async () => { for (let n = 0; n < 12; n += 1) await new Promise((resolve) => setTimeout(resolve, 0)); };
const page = (...rows: [string, string, string][]) => ({ kind: "noteQuery" as const, rows: rows.map(([path, noteId, status]) => ({ path, noteId, properties: { status } })), nextCursor: null });

/** The Work page's source on a phone, its server answering when told. */
function phone(onDevice: DeviceReads | undefined) {
  const asked: ReturnType<typeof later<ReturnType<typeof page>>>[] = [];
  const source = {
    load: async () => ({ notes: [], complete: true }),
    loadFront: async () => [],
    queryNotes: () => { const one = later<ReturnType<typeof page>>(); asked.push(one); return one.promise; },
    ...(onDevice === undefined ? {} : { onDevice }),
  } as unknown as FolderListSource;
  const shown = () => cachedFolder(source, "projects")?.notes.filter((each) => each.noteId !== "id-board" && each.noteId !== "id-root").map((each) => `${each.path} ${String(each.properties.status)}`);
  return { source, asked, shown };
}

describe("the Work page", () => {
  test("is there before the server answers, and the server's answer takes its place", async () => {
    await fill(NOTES);
    const { source, asked, shown } = phone(device());
    const read = readFolder(source, "projects");
    await settle();
    expect(asked).toHaveLength(1);
    expect(shown()?.sort()).toEqual(["projects/loose.md done", "projects/tea/about.md open"]);
    asked[0]!.give(page(["projects/tea/about.md", "id-tea", "finished"]));
    expect((await read).notes.map((each) => each.properties.status)).toEqual(["finished"]);
    expect(shown()).toEqual(["projects/tea/about.md finished"]);
  });

  test("a second reading starts from what the server said, never from the older copy", async () => {
    await fill(NOTES);
    const { source, asked, shown } = phone(device());
    const first = readFolder(source, "projects");
    await settle();
    asked[0]!.give(page(["projects/tea/about.md", "id-tea", "finished"]));
    await first;
    void readFolder(source, "projects", true).catch(() => {});
    await settle();
    expect(shown()).toEqual(["projects/tea/about.md finished"]);
  });

  test("a device slower than the server changes nothing", async () => {
    await fill(NOTES);
    const held = later<void>();
    const slow: DeviceReads = { queryNotes: async (input) => { await held.promise; return device().queryNotes(input); }, loadFront: (folders) => device().loadFront(folders) };
    const { source, asked, shown } = phone(slow);
    const read = readFolder(source, "projects");
    await settle();
    asked[0]!.give(page(["projects/tea/about.md", "id-tea", "finished"]));
    await read;
    held.give();
    await settle();
    expect(shown()).toEqual(["projects/tea/about.md finished"]);
  });

  test("a bad line leaves the device's page up", async () => {
    await fill(NOTES);
    const { source, asked, shown } = phone(device());
    const read = readFolder(source, "projects").catch((error: Error) => error.message);
    await settle();
    asked[0]!.fail(new Error("note_query_unreached"));
    expect(await read).toBe("note_query_unreached");
    expect(shown()).toHaveLength(2);
  });

  // Sabotage: keep the page after a refusal and a person removed from a workspace goes on reading it.
  test("a refusal takes it away", async () => {
    await fill(NOTES);
    const { source, asked, shown } = phone(device());
    const read = readFolder(source, "projects").catch((error: Error) => error.message);
    await settle();
    expect(shown()).toHaveLength(2);
    asked[0]!.fail(new Error("folder_query_refused"));
    expect(await read).toBe("folder_query_refused");
    expect(shown()).toBeUndefined();
  });

  test("signing out while the copy is being read leaves nothing drawn", async () => {
    await fill(NOTES);
    const held = later<void>();
    const { source, shown } = phone({ queryNotes: async (input) => { await held.promise; return device().queryNotes(input); }, loadFront: (folders) => device().loadFront(folders) });
    void readFolder(source, "projects").catch(() => {});
    forgetPageCache();
    held.give();
    await settle();
    expect(shown()).toBeUndefined();
  });

  test("a browser, which keeps no copy, waits for the server as before", async () => {
    const { source, asked, shown } = phone(undefined);
    const read = readFolder(source, "projects");
    await settle();
    expect(shown()).toBeUndefined();
    asked[0]!.give(page(["projects/tea/about.md", "id-tea", "open"]));
    await read;
    expect(shown()).toEqual(["projects/tea/about.md open"]);
  });

  // Sabotage: take the page away whenever a read is stopped and it blinks each time the phone files a note.
  test("asking again keeps the page up, and closing it takes an unconfirmed one away", async () => {
    await fill(NOTES);
    const { source, asked, shown } = phone(device());
    const first = new AbortController();
    void readFolder(source, "projects", false, { priority: "page", signal: first.signal }).catch(() => {});
    await settle();
    expect(shown()).toHaveLength(2);
    first.abort();
    const second = new AbortController();
    void readFolder(source, "projects", true, { priority: "page", signal: second.signal }).catch(() => {});
    await settle();
    expect([asked.length, shown()?.length]).toEqual([2, 2]);
    second.abort();
    await settle();
    expect(shown()).toBeUndefined();
  });

  // Sabotage: treat every shaped error as a refusal and a bad moment on the server blocks the phone's own copy.
  test("a server that could not finish is not a refusal", async () => {
    await fill(NOTES);
    const { source, asked, shown } = phone(device());
    const read = readFolder(source, "projects").catch(() => "failed");
    await settle();
    asked[0]!.fail(new ConvexError({ code: "STORAGE_UNSAFE", message: "Try again." }));
    expect(await read).toBe("failed");
    expect(shown()).toHaveLength(2);
  });
});
