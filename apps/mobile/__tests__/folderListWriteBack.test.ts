/**
 * A STATUS CHOSEN ON A FOLDER PAGE IS STILL THERE AFTER A REFRESH.
 *
 * Reported from staging: "when trying to edit the status it does not even
 * stick, i refresh and it goes back to the value". The write did land in the
 * bucket. The page reads this device's mirror, and nothing moved the mirror's
 * copy of the note: the choice showed only because it was laid over the page
 * in memory, so a refresh dropped the overlay and drew the old copy again —
 * and the sync that followed fetched the new body without telling the page.
 *
 * So a list write puts the note it wrote back into the mirror, read from the
 * bucket at the version it now holds, and says so; and a sync that fetched
 * bodies says so too. Sabotage-checked: skipping the write-back fails "a
 * chosen status survives a refresh" and "a folder's first status ...";
 * dropping `onFetched` fails "a sync that fetched bodies says so"; and
 * `remember` is the same road for a List's creates and moves.
 */

import { beforeEach, describe, expect, test } from "@jest/globals";
import { ConvexError } from "convex/values";
import { currentEpoch, endSession } from "../features/offline/epoch";
import { putMirroredNotes } from "../features/offline/mirror";
import { memoryMirrorStore, type MirrorStore } from "../features/offline/mirrorStoreCore";
import { forgetMirrorLists } from "../features/offline/mirrorLists";
import { folderListSource, type FolderListIO } from "../features/offline/folderListSource";
import { syncContext, type ManifestEntry } from "../features/offline/mirrorSync";
import type { OpenNote } from "../features/console/files/types";

const W = "ws_one";

let store: MirrorStore;
let bucket: Map<string, { text: string; etag: string }>;
let version: number;

const noteAt = (path: string): OpenNote & { updatedAt: number } => {
  const held = bucket.get(path);
  if (held === undefined) {
    throw new ConvexError({ code: "FILE_NOT_FOUND", message: "gone" });
  }
  return {
    path,
    noteId: "row-web",
    text: held.text,
    etag: held.etag,
    visibility: "team",
    inherited: "team",
    exception: false,
    readOnly: false,
    updatedAt: version,
  };
};

const io: FolderListIO = {
  // Offline in this suite: the server's list reads are never asked.
  folderNotes: async () => Promise.reject(new Error("offline")),
  readNotes: async () => Promise.reject(new Error("offline")),
  readNote: async (path) => noteAt(path),
  writeNote: async (path, text, expectedEtag) => {
    const held = bucket.get(path);
    if ((held?.etag ?? undefined) !== expectedEtag) throw new Error("conflict");
    version += 1;
    bucket.set(path, { text, etag: `e${version}` });
    return { path };
  },
};

function source() {
  return folderListSource({
    workspaceId: W,
    scope: "private",
    canEdit: true,
    io,
    openMirror: async () => store,
    needed: async () => () => new Set(),
    online: () => false,
  });
}

/** What a reload reads: nothing in memory, only what the device holds. */
async function afterRefresh(path: string) {
  forgetMirrorLists();
  const listed = await source().load("1-projects", true);
  return listed?.notes.find((note) => note.path === path)?.properties.status;
}

beforeEach(async () => {
  store = memoryMirrorStore();
  version = 1;
  bucket = new Map([["1-projects/web/overview.md", { text: "---\nstatus: active\n---\n# Web\n", etag: "e1" }]]);
  forgetMirrorLists();
  await putMirroredNotes(store, currentEpoch(), "private", W, [noteAt("1-projects/web/overview.md")], () => new Set(), 1);
});

describe("a list write is what the device holds afterwards", () => {
  test("a chosen status survives a refresh", async () => {
    expect(await afterRefresh("1-projects/web/overview.md")).toBe("active");
    expect(await source().setProperty!("1-projects/web/overview.md", "status", "done")).toBeNull();
    expect(bucket.get("1-projects/web/overview.md")?.text).toContain("status: done");
    expect(await afterRefresh("1-projects/web/overview.md")).toBe("done");
  });

  test("a folder's first status, written into a new overview.md, survives a refresh", async () => {
    expect(await source().setProperty!("1-projects/app/overview.md", "status", "planned", { create: true })).toBeNull();
    expect(await afterRefresh("1-projects/app/overview.md")).toBe("planned");
  });

  test("a project's description edited on its page survives a refresh", async () => {
    expect(await source().setLede!("1-projects/web/overview.md", "Publish a folder as a site.")).toBeNull();
    expect(bucket.get("1-projects/web/overview.md")?.text).toBe("---\nstatus: active\n---\n# Web\n\nPublish a folder as a site.\n");
    forgetMirrorLists();
    const listed = await source().load("1-projects", true);
    expect(listed?.notes.find((note) => note.path === "1-projects/web/overview.md")?.lede).toBe("Publish a folder as a site.");
  });

  test("the lists reading this workspace are told, once the device holds it", async () => {
    const heard: string[] = [];
    const listening = source();
    const stop = listening.subscribe!(() => heard.push("changed"));
    await listening.setProperty!("1-projects/web/overview.md", "status", "done");
    stop();
    expect(heard.length).toBeGreaterThan(0);
  });

  test("a cell save completing after sign-out leaves the cleared mirror empty", async () => {
    const path = "1-projects/web/overview.md";
    const sourceBeforeSignOut = folderListSource({
      workspaceId: W, scope: "private", canEdit: true,
      io: { ...io, writeNote: async (...args) => {
        const result = await io.writeNote(...args);
        endSession();
        store = memoryMirrorStore();
        return result;
      } },
      openMirror: async () => store,
      needed: async () => () => new Set(),
      online: () => false,
    });
    expect(await sourceBeforeSignOut.setProperty!(path, "status", "done")).toBeNull();
    expect(bucket.get(path)?.text).toContain("status: done");
    await sourceBeforeSignOut.remember!([path], []);
    expect(await afterRefresh(path)).toBeUndefined();
    await source().remember!([path], []);
    expect(await afterRefresh(path)).toBe("done");
  });

  test("a folder choice compares the displayed value before writing a newer note", async () => {
    const path = "1-projects/web/overview.md";
    const page = source();
    const row = (await page.load("1-projects", true))!.notes[0];
    expect(row.noteId).toBe("row-web");
    bucket.set(path, { text: "---\nstatus: cancelled\n---", etag: "e2" });
    expect(await page.setProperty!(path, "status", "done", { noteId: row.noteId, displayedEtag: row.rawEtag }, row.properties)).toContain("note changed");
    expect(bucket.get(path)?.text).toContain("status: cancelled");
  });

  test("a refused write moves nothing on the device", async () => {
    const refusing = folderListSource({
      workspaceId: W,
      scope: "private",
      canEdit: true,
      io: { ...io, writeNote: async () => Promise.reject(new Error("storage down")) },
      openMirror: async () => store,
      needed: async () => () => new Set(),
      online: () => false,
    });
    expect(await refusing.setProperty!("1-projects/web/overview.md", "status", "done")).toBe("That change could not be saved.");
    expect(await afterRefresh("1-projects/web/overview.md")).toBe("active");
  });

  test("a reader who may not write is offered no write", () => {
    const reading = folderListSource({ workspaceId: W, scope: "team", canEdit: false, io, openMirror: async () => store, needed: async () => () => new Set(), online: () => false });
    expect(reading.setProperty).toBeUndefined();
    expect(reading.setLede).toBeUndefined();
    expect(reading.remember).toBeUndefined();
  });

  test("a task added or moved from a List is what a reload draws, and not where it was", async () => {
    // Moved by the bucket (a List nesting a task), then remembered by the page.
    bucket.set("1-projects/web/launch/overview.md", bucket.get("1-projects/web/overview.md")!);
    bucket.delete("1-projects/web/overview.md");
    bucket.set("1-projects/web/launch/copy.md", { text: "---\nstatus: to do\n---\n# Copy\n", etag: "e7" });
    await source().remember!(["1-projects/web/launch/overview.md", "1-projects/web/launch/copy.md"], ["1-projects/web/overview.md"]);
    expect(await afterRefresh("1-projects/web/launch/copy.md")).toBe("to do");
    expect(await afterRefresh("1-projects/web/launch/overview.md")).toBe("active");
    forgetMirrorLists();
    const listed = await source().load("1-projects", true);
    expect(listed?.notes.map((note) => note.path)).not.toContain("1-projects/web/overview.md");
  });
});

describe("a sync that fetched bodies says so", () => {
  const manifest = (): ManifestEntry[] =>
    [...bucket].map(([path, held]) => ({ path, etag: held.etag, visibility: "team", inherited: "team", exception: false, readOnly: false }));

  test("the page hears about a body that changed elsewhere, not only about the listing", async () => {
    bucket.set("1-projects/web/overview.md", { text: "---\nstatus: paused\n---\n", etag: "e9" });
    const fetched: string[] = [];
    const epoch = currentEpoch();
    await syncContext(
      {
        store,
        epoch,
        mine: () => epoch === currentEpoch(),
        now: () => 5,
        needed: async () => () => new Set(),
        manifest: async () => ({ entries: manifest(), cursor: null, truncated: false, manifestUsable: true }),
        readNotes: async (_workspaceId, paths) => paths.map((path) => ({ path, outcome: "read" as const, note: { ...noteAt(path), encrypted: false } })),
        onFetched: (workspaceId) => fetched.push(workspaceId),
      },
      { workspaceId: W, tier: "private" },
    );
    expect(fetched).toEqual([W]);
    expect(await afterRefresh("1-projects/web/overview.md")).toBe("paused");
  });

  test("and says nothing when nothing changed", async () => {
    const fetched: string[] = [];
    const epoch = currentEpoch();
    await syncContext(
      {
        store,
        epoch,
        mine: () => epoch === currentEpoch(),
        now: () => 5,
        needed: async () => () => new Set(),
        manifest: async () => ({ entries: manifest(), cursor: null, truncated: false, manifestUsable: true }),
        readNotes: async () => [],
        onFetched: (workspaceId) => fetched.push(workspaceId),
      },
      { workspaceId: W, tier: "private" },
    );
    expect(fetched).toEqual([]);
  });
});

test.each(["fresh", "memo", "kept"])("a %s mirror keeps the raw version of a collaborative note", async mode => {
  const path = "1-projects/web/overview.md";
  bucket.set(path, { text: "---\nstatus: active\n---\n# Web\n", etag: "c2.document.revision" });
  const page = folderListSource({
    workspaceId: W,
    scope: "private",
    canEdit: true,
    io: { ...io, readNote: async name => ({ ...noteAt(name), noteId: "row-a", rawEtag: "raw-object-version" }) },
    openMirror: async () => store,
    needed: async () => () => new Set(),
    online: () => true,
    deviceFirst: true,
  });
  await page.remember!([path], []);
  if (mode !== "fresh") await page.load("1-projects", true);
  if (mode === "kept") forgetMirrorLists();
  const shown = (await page.load("1-projects", true))!.notes[0];
  expect(shown.noteId).toBe("row-a");
  expect(shown.rawEtag).toBe("raw-object-version");
  expect(await page.setProperty!(path, "status", "done", { displayedEtag: shown.rawEtag, noteId: shown.noteId }, shown.properties)).toBeNull();
  expect(bucket.get(path)?.text).toContain("status: done");
});
