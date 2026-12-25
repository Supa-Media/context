// A save over a stored object updates its rows where they stand (SUPA-399, `src/texStore/objects.js` `store`): what is
// read back, and what every listener on the tables hears, is what it was when both rows were deleted and added again.
//
// Sabotage, confirmed: without the delete of chunks past the new end the shortened note fails; without the note's new
// time the same-text save fails; deleting the rows first fails the kept-row case.
import { test } from "node:test";
import assert from "node:assert/strict";
import { allOrNone, CHUNK_BYTES, TEX_TABLES, texObjects } from "../src/texStore/objects.js";
import { etagHex } from "../src/texStore/sha256.js";
import { changeLog } from "../src/workspaceStore/changeLog.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { durableSqlite } from "./durableSqlite.mjs";

const KEY = "notes/0199a000-0000-7000-8000-000000000001.md";
const bytes = (text) => new TextEncoder().encode(text);
const query = (sql, text, ...binds) => sql.exec(text, ...binds).toArray();
const textOf = (objects, key = KEY) => new TextDecoder().decode(objects.get(key).body);
const chunksOf = (sql, table = "chunks") => query(sql, `SELECT rowid AS id, n, length(data) AS size FROM ${table} ORDER BY n`).map((row) => ({ ...row }));

function world(options = {}) {
  const { sql, transact } = durableSqlite();
  let at = 1_000;
  const told = [];
  const objects = texObjects(sql, { now: () => (at += 1), onPut: (key, change) => told.push([key, change.created, change.changed, change.etag]), onDelete: (key) => told.push([key, "deleted"]), ...options });
  return { sql, transact, objects, told };
}

/** A repeatable body of `size` bytes, each chunk unlike the others. */
function body(size, seed) {
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) out[i] = (i * 31 + (i >>> 20) * 7 + seed) & 255;
  return out;
}

test("saves in a row, and one back to earlier text, read back as the latest with its version and time", async () => {
  const { objects, told } = world();
  const seen = [];
  for (const text of ["one", "two, longer", "one", ""]) {
    const put = await objects.put(KEY, text, { httpMetadata: { contentType: "text/markdown" }, customMetadata: { from: text } });
    assert.equal(textOf(objects), text);
    assert.deepEqual(objects.head(KEY), put);
    assert.deepEqual([put.etag, put.size, put.httpMetadata, put.customMetadata], [etagHex(bytes(text)), text.length, { contentType: "text/markdown" }, { from: text }]);
    seen.push(put.uploaded);
  }
  assert.deepEqual(seen, [...seen].sort((a, b) => a - b));
  assert.equal(new Set(seen).size, 4, "each save has its own time");
  assert.deepEqual(told.map(([, created, changed]) => [created, changed]), [[true, true], [false, true], [false, true], [false, true]]);
  // Metadata a save does not bring is gone, as when the row was made again.
  await objects.put(KEY, "plain");
  assert.deepEqual([objects.head(KEY).httpMetadata, objects.head(KEY).customMetadata], [{}, {}]);
});

test("the rows stay where they are, and the same text writes no chunk but takes its new time", async () => {
  const { sql, objects, told } = world();
  await objects.put(KEY, "one");
  await objects.put("notes/other.md", "other");
  const before = [chunksOf(sql), query(sql, "SELECT rowid AS id FROM objects WHERE key = ?", KEY)[0].id];
  await objects.put(KEY, "two");
  assert.deepEqual([chunksOf(sql), query(sql, "SELECT rowid AS id FROM objects WHERE key = ?", KEY)[0].id], before);
  const at = objects.head(KEY).uploaded;
  sql.exec("CREATE TABLE heard (n INTEGER)");
  sql.exec("CREATE TRIGGER chunk_written AFTER UPDATE ON chunks BEGIN INSERT INTO heard VALUES (NEW.n); END");
  await objects.put(KEY, "two");
  assert.deepEqual(query(sql, "SELECT * FROM heard"), []);
  assert.ok(objects.head(KEY).uploaded > at);
  assert.deepEqual(told.at(-1).slice(1, 3), [false, false]);
});

test("a note over several chunks grows, changes in one chunk, and is shortened with nothing left behind", async () => {
  const { sql, objects } = world();
  const long = body(2 * CHUNK_BYTES + 100, 1);
  await objects.put(KEY, body(10, 1));
  await objects.put(KEY, long);
  assert.deepEqual(objects.get(KEY).body, long);
  sql.exec("CREATE TABLE heard (n INTEGER)");
  sql.exec("CREATE TRIGGER chunk_written AFTER UPDATE ON chunks BEGIN INSERT INTO heard VALUES (NEW.n); END");
  const edited = long.slice();
  edited[CHUNK_BYTES + 5] ^= 1;
  await objects.put(KEY, edited);
  assert.deepEqual(objects.get(KEY).body, edited);
  assert.deepEqual(query(sql, "SELECT n FROM heard").map((row) => row.n), [1], "only the chunk that changed");
  for (const size of [CHUNK_BYTES + 1, CHUNK_BYTES, 7, 0]) {
    const short = body(size, 2);
    await objects.put(KEY, short);
    assert.deepEqual(objects.get(KEY).body, short);
    assert.equal(chunksOf(sql).length, Math.ceil(size / CHUNK_BYTES), `${size} bytes`);
  }
});

test("a chunk lost or garbled is put right by the next save, of the same text too", async () => {
  const { sql, objects } = world();
  await objects.put(KEY, "whole");
  sql.exec("UPDATE chunks SET data = ?", bytes("wrong"));
  await objects.put(KEY, "whole");
  assert.equal(textOf(objects), "whole");
  sql.exec("DELETE FROM chunks");
  await objects.put(KEY, "whole");
  assert.equal(textOf(objects), "whole");
});

test("a save refused by its version, stopped by the guard or rolled back leaves the old text whole", async () => {
  let stop = false;
  const { sql, transact, objects } = world({ guard: () => { if (stop) throw new Error("moved"); } });
  const long = body(CHUNK_BYTES + 9, 3);
  const first = await objects.put(KEY, long);
  const whole = () => {
    assert.deepEqual(objects.get(KEY).body, long);
    assert.deepEqual(objects.head(KEY), first);
    assert.equal(chunksOf(sql).length, 2);
  };
  assert.equal(await objects.put(KEY, "late", { onlyIf: { etagMatches: "another" } }), null);
  whole();
  assert.throws(() =>
    transact(() => {
      objects.putPrepared(KEY, bytes("short"), etagHex(bytes("short")));
      assert.equal(textOf(objects), "short");
      throw new Error("a later write of the save failed");
    }),
  );
  whole();
  stop = true;
  await assert.rejects(objects.put(KEY, "after the move"), /moved/);
  whole();
  stop = false;
  await objects.put(KEY, "again");
  assert.equal(textOf(objects), "again");
});

for (const tables of [undefined, TEX_TABLES]) {
  test(`the change log hears every save and delete of ${tables ? "a Tex note" : "a note"} once`, async () => {
    const { sql } = durableSqlite();
    texObjects(sql);
    workspaceRows(sql);
    const objects = texObjects(sql, tables ? { tables } : {});
    const log = changeLog(sql, "ws_search");
    log.ensure();
    const heard = () => {
      const keys = query(sql, "SELECT key, tex FROM ws_search_dirty_keys").map((row) => ({ ...row }));
      log.clearKeys();
      return keys;
    };
    const one = [{ key: KEY, tex: tables ? 1 : 0 }];
    for (const text of ["one", "two", "one", "one", ""]) {
      await objects.put(KEY, text);
      assert.deepEqual(heard(), one, `after ${JSON.stringify(text)}`);
    }
    await objects.put(".context/collaboration/v1/heads/x", "not a note");
    assert.deepEqual(heard(), []);
    objects.delete(KEY);
    assert.deepEqual(heard(), one);
  });
}

// Sabotage: call `store` without `together` in `writeBody` or `restore` and the note keeps its version over mixed text.
test("a save whose second chunk fails leaves the old text, version and time whole, alone or inside another transaction", async () => {
  let failing = false;
  const { sql, transact } = durableSqlite();
  const storage = {
    sql: { exec: (text, ...binds) => {
      if (failing && /^\s*INSERT INTO chunks\b/.test(text) && binds[1] === 1) throw new Error("the second chunk failed");
      return sql.exec(text, ...binds);
    } },
    transactionSync: transact,
  };
  const told = [];
  const objects = texObjects(storage.sql, { together: allOrNone(storage), onPut: (key) => told.push(key) });
  const old = body(2 * CHUNK_BYTES + 9, 3);
  const next = body(2 * CHUNK_BYTES + 9, 5);
  const first = await objects.put(KEY, old);
  await objects.put("notes/other.md", "other");
  told.length = 0;
  failing = true;
  const whole = () => {
    assert.ok(Buffer.from(old).equals(objects.get(KEY).body), "the old text is whole");
    assert.deepEqual(objects.head(KEY), first);
    assert.deepEqual(told, [], "no listener is told of a save that did not land");
  };
  await assert.rejects(objects.put(KEY, next), /second chunk/);
  whole();
  await assert.rejects(objects.restore({ key: KEY, etag: etagHex(next), size: next.byteLength, uploaded: 5 }, next), /second chunk/);
  whole();
  transact(() => {
    objects.putPrepared("notes/other.md", bytes("beside it"), etagHex(bytes("beside it")));
    assert.throws(() => objects.putPrepared(KEY, next, etagHex(next)), /second chunk/);
  });
  assert.equal(new TextDecoder().decode(objects.get("notes/other.md").body), "beside it", "the rest of the outer transaction lands");
  told.length = 0;
  whole();
  failing = false;
  await objects.put(KEY, next);
  assert.ok(Buffer.from(next).equals(objects.get(KEY).body));
});

test("a copied object replaces what was there with its own time", async () => {
  const { sql, objects } = world();
  await objects.put(KEY, body(CHUNK_BYTES + 5, 4), { customMetadata: { old: "1" } });
  await objects.restore({ key: KEY, etag: etagHex(bytes("copied")), size: 6, uploaded: 77, customMetadata: {} }, "copied");
  assert.equal(textOf(objects), "copied");
  assert.deepEqual([objects.head(KEY).uploaded, objects.head(KEY).customMetadata, chunksOf(sql).length], [77, {}, 1]);
});
