import { expect, test } from "@jest/globals";
import { openSqlNotes } from "@context/offline-store";
import { currentEpoch } from "../features/offline/epoch";
import { readIndex, updateIndex } from "../features/offline/mirror";
import { APPLY_ROWS } from "../features/offline/mirrorHeld";
import { parseIndex, type MirrorEntry } from "../features/offline/mirrorIndex";
import { guardMirror } from "../features/offline/mirrorStoreCore";
import { testDb } from "./phone/sqliteDb";

const row = (path: string): MirrorEntry => ({
  path, etag: "e", body: true, visibility: "team", inherited: "team",
  exception: false, readOnly: false, syncedAt: 1,
});

const finished = (at: number) => ({
  complete: true, listedComplete: true, listedAt: at, lastSyncedAt: at, remaining: 0,
  changes: { since: at, after: "", privacy: "test", walkedAt: at },
  said: { mark: "same", at },
});

test.each([false, true])("an interrupted batch forces another walk (existing list: %s)", async (existing) => {
  const { db, calls } = testDb();
  const raw = await openSqlNotes(db);
  const store = guardMirror(raw);
  if (existing) {
    await store.writeIndex(currentEpoch(), "team", "ws", JSON.stringify({
      v: 1, entries: [row("old.md")], folders: [], ...finished(1),
    }));
  }
  const commit = () => updateIndex(store, currentEpoch(), "team", "ws", (index) => {
    index.entries.clear();
    for (let i = 0; i <= APPLY_ROWS; i += 1) index.entries.set(`${i}.md`, row(`${i}.md`));
    Object.assign(index, finished(2));
    delete index.incomplete;
    return true;
  });
  const apply = store.applyIndex!;
  let batches = 0;
  store.applyIndex = async (...args) => {
    if (args[3].length && ++batches === 2) throw new Error("interrupted");
    return apply(...args);
  };
  if (existing) {
    await expect(commit()).rejects.toThrow("interrupted");
  } else {
    // Fail pruning after the metadata and rows have been inserted. All three
    // statements belong to the first writeIndex transaction.
    calls.statements = 0;
    calls.failAt = 4; // initial read, metadata, rows, prune
    await expect(commit()).rejects.toThrow("disk full");
    calls.failAt = 0;
    expect(batches).toBe(0);
  }
  const reopened = guardMirror(await openSqlNotes(db));
  for (const copy of [store, reopened]) {
    if (!existing) {
      expect(await readIndex(copy, "team", "ws")).toBeNull();
      expect(await copy.roots()).toEqual([]);
      continue;
    }
    const index = (await readIndex(copy, "team", "ws"))!;
    expect(index.entries.size).toBe(APPLY_ROWS);
    expect(index).toMatchObject({ complete: false, listedComplete: false, incomplete: "interrupted" });
    expect([index.said, index.changes]).toEqual([undefined, undefined]);
    expect(index.lastSyncedAt).not.toBe(2);
    expect(index.listedAt).not.toBe(2);
  }
  await commit();
  const complete = parseIndex(await raw.readIndex("team", "ws"));
  expect(complete).toMatchObject(finished(2));
  expect(complete?.entries.size).toBe(APPLY_ROWS + 1);
});

test("a damaged or duplicate row keeps readable notes but invalidates the sync markers", () => {
  for (const bad of [null, { path: "missing.md" }, row("a.md")]) {
    const index = parseIndex(JSON.stringify({ v: 1, entries: [row("a.md"), bad], folders: [], ...finished(2) }));
    expect(index?.entries.has("a.md")).toBe(true);
    expect(index).toMatchObject({ complete: false, listedComplete: false });
    expect([index?.changes, index?.said]).toEqual([undefined, undefined]);
  }
});

test("repair replaces damaged rows the next manifest no longer names", async () => {
  const { db } = testDb();
  const raw = await openSqlNotes(db);
  await raw.writeIndex("team", "ws", JSON.stringify({
    v: 1, entries: [row("a.md"), { path: "obsolete.md" }], folders: [], ...finished(1),
  }));
  const store = guardMirror(raw);
  expect((await readIndex(store, "team", "ws"))?.listedComplete).toBe(false);
  await updateIndex(store, currentEpoch(), "team", "ws", (index) => {
    Object.assign(index, finished(2));
    delete index.incomplete;
    return true;
  });
  const reopened = guardMirror(await openSqlNotes(db));
  expect(await readIndex(reopened, "team", "ws")).toMatchObject(finished(2));
});
