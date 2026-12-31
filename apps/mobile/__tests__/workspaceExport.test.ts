import { prepareArchive, prepareImageArchive } from "../features/console/files/prepareArchive";
import { expect, jest, test } from "@jest/globals";
import { collectNotes } from "../features/console/files/download";
import { WorkspaceExport, exportName } from "../features/console/files/workspaceExport";
import { buildZip, buildZipAsync } from "../features/console/files/zip";

const ready = { bytes: new Uint8Array([1]), summary: "1 note", partial: false };
const tick = () => new Promise(resolve => setTimeout(resolve, 10));

test("the lock precedes listing, survives hiding and rejects a late result after cancel and retry", async () => {
  const job = new WorkspaceExport();
  const other = new WorkspaceExport();
  const save = jest.fn(() => true);
  let release!: () => void;
  const slow = jest.fn(() => new Promise<typeof ready>(resolve => { release = () => resolve(ready); }));
  job.start("a.zip", slow, save);
  job.start("a.zip", slow, save);
  expect(job.snapshot()?.stage).toBe("Listing files");
  expect(slow).not.toHaveBeenCalled();
  job.hide();
  expect(job.snapshot()?.hidden).toBe(true);
  job.show();
  expect(job.snapshot()?.hidden).toBe(false);
  expect(other.snapshot()).toBeNull();
  await tick();
  expect(slow).toHaveBeenCalledTimes(1);
  job.cancel();
  expect(job.snapshot()?.state).toBe("canceled");
  job.start("a.zip", async () => ({ ...ready, partial: true }), save);
  release();
  await tick();
  expect(save).toHaveBeenCalledTimes(1);
  expect(job.snapshot()?.state).toBe("partial");
});

test("blocked handoffs fail without exposing raw errors", async () => {
  const job = new WorkspaceExport();
  for (const save of [() => false, () => { throw Error("private"); }]) {
    job.start("a.zip", async () => ready, save);
    await tick();
    expect(job.snapshot()?.state).toBe("failed");
    expect(JSON.stringify(job.snapshot())).not.toContain("private");
  }
  expect(exportName("supa", new Date(2026, 11, 30))).toBe("supa-2026-12-30.zip");
});

test("30,000 notes, deferred and duplicate replies, a lost batch and an unrequested path", async () => {
  const paths = Array.from({ length: 30000 }, (_, i) => i + ".md");
  const progress: number[] = [];
  let calls = 0;
  const result = await collectNotes(paths, async batch => {
    calls++;
    if (calls === 3) throw Error("offline");
    const read = (path: string) => ({ path, outcome: "read" as const, note: { text: "test" } });
    if (calls === 1) return [{ path: batch[0], outcome: "deferred" as const }, ...batch.slice(1).map(read), read(batch[1]), read("other")];
    return batch.map(read);
  }, { progress: done => progress.push(done) });
  expect(progress[0]).toBe(49);
  expect(progress.at(-1)).toBe(30000);
  expect(result.missed).toHaveLength(50);
  expect(result.entries).toHaveLength(29950);
  expect(result.entries.some(e => e.path === "other")).toBe(false);
  const fixed = result.entries.slice(0, 5).map(e => ({ ...e, modified: new Date(0) }));
  expect(await buildZipAsync(fixed, new AbortController().signal)).toEqual(buildZip(fixed));
});

test("cancel stops the next batch and ZIP work", async () => {
  const controller = new AbortController();
  const read = jest.fn(async () => { controller.abort(); return []; });
  await expect(collectNotes(["a", "b"], read, { batchSize: 1, signal: controller.signal })).rejects.toThrow();
  expect(read).toHaveBeenCalledTimes(1);
  await expect(buildZipAsync([], controller.signal)).rejects.toThrow();
});

test("hiding progress cannot conceal an incomplete ZIP or a failed handoff", async () => {
  const job = new WorkspaceExport();
  for (const delivered of [true, false]) {
    job.start("a.zip", async () => ({ ...ready, partial: true, summary: "Could not include 50 notes." }), () => delivered);
    job.hide();
    await tick();
    expect(job.snapshot()).toMatchObject({ hidden: false, state: delivered ? "partial" : "failed" });
    if (delivered) expect(job.snapshot()?.detail).toContain("50 notes");
  }
});

test("notes and images are independent archives and only images use the attachment reader", async () => {
  const workspace = "visible" as Parameters<typeof prepareArchive>[1];
  const image = jest.fn(async () => new Blob(["image data"], { type: "image/png" }));
  const old = jest.fn(async () => []);
  const reads = {
    notePathsAction: async () => ({ kind: "notePaths", paths: ["a.md", "b.md"] }),
    exportAccessAction: async () => ({ access: "access rules" }),
    readNotesAction: async () => ({ results: [
      { path: "a.md", outcome: "read", note: { text: "note text ![[x.png]]" } },
      { path: "b.md", outcome: "error" },
      { path: "private.md", outcome: "read", note: { text: "![[no.png]]" } },
    ] }),
    listOldCopiesAction: old,
    readMessagesLogAction: async () => ({ objects: [], next: null }),
    readChatLedgerAction: async () => ({ manifest: null, lines: [], next: null }),
    listChatLedgersAction: async () => ({ chats: [] }),
    readBotStores: async () => ({ entries: [], short: false }),
    exportImageReader: () => image,
  } as unknown as Parameters<typeof prepareArchive>[0];
  const signal = new AbortController().signal;
  const notes = await prepareArchive(reads, workspace, "", signal, () => {});
  expect(image).not.toHaveBeenCalled();
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  expect(decode(notes.bytes)).toContain("note text ![[x.png]]");
  expect(decode(notes.bytes)).not.toContain("image data");
  const images = await prepareImageArchive(reads, workspace, signal, () => {});
  expect(image).toHaveBeenCalledTimes(1);
  expect(old).toHaveBeenCalledTimes(1);
  expect(images.partial).toBe(true);
  expect(images.summary).toContain("1 note");
  expect(decode(images.bytes!)).toContain("Images/x.png");
  expect(decode(images.bytes!)).toContain("image data");
  expect(decode(images.bytes!)).not.toMatch(/note text|access rules|\.md|no\.png/);
});

test("an image scan with no matching uploads sends no empty ZIP", async () => {
  const job = new WorkspaceExport();
  const send = jest.fn(() => true);
  const reads = {
    notePathsAction: async () => ({ kind: "notePaths", paths: [] }),
    exportImageReader: () => async () => null,
  } as unknown as Parameters<typeof prepareImageArchive>[0];
  job.start("empty-images.zip", (signal, report) =>
    prepareImageArchive(reads, "visible" as Parameters<typeof prepareImageArchive>[1], signal, report), send);
  await tick();
  expect(job.snapshot()?.stage).toBe("No images to download");
  expect(send).not.toHaveBeenCalled();
});
