import { expect, test } from "vitest";
import { clearanceOf } from "../../functions/lib/clearance";
import { movePath, readFile, writeFile } from "../../functions/lib/fileOps";
import { NOW, bucket, capture } from "./fixtures.helpers";
import { keyedBucket, keyAt, textAt } from "./keyedFixture.fileops1.helpers";

test("a cell save through the fallback keeps a newer status and reports conflict", async () => {
  const store = bucket({ conditional: true });
  const path = "1-projects/context-lc.md";
  const clearance = clearanceOf("private");
  const text = (status: string) => `---\nstatus: ${status}\n---\n# Plan`;
  Object.assign(store, { oneWrite: () => store, noteIdAt: async () => "row-a" });
  store.seed(path, text("planned"));
  const first = await readFile(store, { path, clearance });
  const options = { path, clearance, expectedEtag: first.etag, now: NOW };
  expect(first.noteId).toBe("row-a");
  const cell = { ...options, onlyCurrent: true, expectedNoteId: first.noteId };
  const other = await capture(() => writeFile(store, { ...cell, expectedNoteId: "row-b", text: text("active") }));
  expect(other.code).toBe("CONFLICT");
  const declined = await capture(() => writeFile(store, { ...cell, text: text("active") }));
  expect(declined.code).toBe("CONFLICT");
  expect((await readFile(store, { path, clearance })).text).toBe(text("planned"));
  await writeFile(store, { ...options, text: text("cancelled") });
  const error = await capture(() => writeFile(store, { ...cell, text: text("active") }));
  expect(error.code).toBe("CONFLICT");
  expect((await readFile(store, { path, clearance })).text).toBe(text("cancelled"));
});

test("a cell save needs conditional writes, while a whole-note edit can still use read-compare", async () => {
  const store = bucket({ ignoreIfMatch: true });
  const path = "1-projects/context-lc.md";
  const clearance = clearanceOf("private");
  const before = await readFile(store, { path, clearance });
  const edit = { path, clearance, expectedEtag: before.etag, text: "# Next\n", now: NOW };
  const failure = await capture(() => writeFile(store, { ...edit, onlyCurrent: true }));
  expect(failure.code).toBe("STORAGE_UNSAFE");
  expect((await readFile(store, { path, clearance })).etag).toBe(before.etag);
  expect((await writeFile(store, edit)).conflictCheck).toBe("read-compare");
});

test("the fallback cannot edit a moved row after resolving its ID", async () => {
  const path = "1-projects/old.md";
  const to = "1-projects/renamed.md";
  const template = "---\nstatus: planned\n---\n# Task";
  const fixture = await keyedBucket({ [path]: template });
  const key = await keyAt(fixture, path);
  const clearance = clearanceOf("private");
  const { noteId, etag } = await readFile(fixture.store, { path, clearance });
  const get = fixture.raw.get;
  let moved = false;
  fixture.raw.get = async (...args) => {
    if (!moved && args[0] === key) {
      moved = true;
      await movePath(fixture.store, { from: path, to, clearance, now: NOW });
      await fixture.store.put(path, template);
    }
    return get(...args);
  };
  const edit = { path, clearance, now: NOW, text: template.replace("planned", "done"), onlyCurrent: true, expectedNoteId: noteId, expectedEtag: etag };
  const failure = await capture(() => writeFile(fixture.store, edit));
  expect(moved).toBe(true);
  expect(failure.code).toBe("CONFLICT");
  expect(await textAt(fixture, to)).toBe(template);
  expect(await textAt(fixture, path)).toBe(template);
});
