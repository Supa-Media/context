/**
 * A folder query answered from a device's own copy (`packages/sdk/localQuery.js`) says what the workspace's object says:
 * the same rows in the same order, for the same notes. Where it can't know, it says nothing (null) and the server is asked.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { durableSqlite } from "./durableSqlite.mjs";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { texObjects } from "../src/texStore/objects.js";
import { noteProperties } from "../../../packages/sdk/properties.js";
import { answerLocally } from "../../../packages/sdk/localQuery.js";
import { queryNotes } from "../../../packages/sdk/queryNotes.js";

const folder = "products";
const id = (n) => "0199a000-0000-7000-8000-" + String(n).padStart(12, "0");
const yes = () => true;
const doc = (lines) => "---\n" + lines + "\n---\nBody";

/** The same notes in a workspace's object and as a device holds them, the device's in another order. */
async function both(texts) {
  const { sql } = durableSqlite();
  const rows = workspaceRows(sql);
  const objects = texObjects(sql);
  const facts = workspaceFacts(sql, objects);
  const candidates = texts.map((_, n) => ({ path: n % 3 === 0 ? `${folder}/p${n}/about.md` : `${folder}/${n}.md`, noteId: id(n) }));
  rows.put(candidates.map((row, n) => ({ ...row, id: String(n), kind: "file", at: 1 })));
  for (const [n, text] of texts.entries()) await objects.put(`notes/${id(n)}.md`, text);
  const local = candidates.map((row, n) => ({ ...row, properties: noteProperties(texts[n]) })).reverse();
  const ask = async (query) => {
    for (let turn = 0; turn < 20; turn += 1) {
      const answer = await facts.queryNotes({ folder, candidates, query: queryNotes.request({ folder, ...query }).query }, yes, yes);
      if (answer.error !== "retry_query") return answer.page;
    }
    throw new Error("the object never settled");
  };
  return { local, ask };
}
/** Every row, page by page, as a caller reads them. */
async function all(read, query) {
  const rows = [];
  let cursor;
  for (let turn = 0; turn < 60; turn += 1) {
    const page = await read({ ...query, ...(cursor ? { cursor } : {}) });
    assert.ok(page, `no page for ${JSON.stringify(query)}`);
    if (page.aggregate !== undefined) return page.aggregate;
    rows.push(...page.rows);
    if (page.nextCursor === null) return rows;
    cursor = page.nextCursor;
  }
  throw new Error("never ended");
}

// A seeded run, so a failure is the same failure tomorrow.
function dice(seed) {
  let at = seed;
  return (n) => {
    at = (Math.imul(at, 1103515245) + 12345) & 0x7fffffff;
    return (at >> 8) % n;
  };
}
const VALUES = ["", "3", "-1.20", "1.5e1", "0", "10", "2", "2026-02-04", "2026-10-01", "P0", "p1", "Ünder", "true", "false", "5kg", "[tea, milk]", "[tea]", "'3'", "constructor"];
const KEYS = ["price", "status", "owner", "constructor"];
const SCALARS = [3, 0, -1.2, 15, "3", "P0", "true", true, false, "2026-02-04", "tea", ""];

function randomQuery(roll) {
  const where = {};
  for (let n = roll(3); n > 0; n -= 1) {
    const key = KEYS[roll(KEYS.length)];
    const op = ["eq", "ne", "lt", "lte", "gt", "gte", "contains", "exists", "plain"][roll(9)];
    const value = SCALARS[roll(SCALARS.length)];
    where[key] = op === "plain" ? value : op === "exists" ? { exists: roll(2) === 1 } : op === "contains" ? { contains: String(value) }
      : op === "eq" || op === "ne" ? { [op]: value } : { [op]: typeof value === "boolean" ? "b" : value };
  }
  if (roll(5) === 0) {
    const op = ["count", "sum", "min", "max", "avg"][roll(5)];
    return { where, aggregate: op === "count" ? { op } : { op, field: KEYS[roll(KEYS.length)] } };
  }
  return {
    where, limit: 1 + roll(12),
    ...(roll(4) === 0 ? {} : { sort: { [KEYS[roll(KEYS.length)]]: roll(2) ? "asc" : "desc" } }),
    ...(roll(2) ? { select: KEYS.slice(0, 1 + roll(KEYS.length)) } : {}),
  };
}

test("four hundred made-up questions get the object's own answer", async () => {
  const roll = dice(7);
  const texts = Array.from({ length: 40 }, () => doc(KEYS.flatMap((key) => {
    const value = VALUES[roll(VALUES.length)];
    return roll(4) === 0 || value === "" ? [] : [`${key}: ${value}`];
  }).join("\n") || "other: 1"));
  const { local, ask } = await both(texts);
  for (let n = 0; n < 400; n += 1) {
    const query = randomQuery(roll);
    // As the app gets them, over the wire: key order and a bare object's prototype are nothing it can tell.
    const plain = (answer) => (Array.isArray(answer) ? JSON.parse(JSON.stringify(answer)) : answer);
    assert.deepEqual(plain(await all((q) => answerLocally(local, { folder, ...q }), query)), plain(await all(ask, query)), JSON.stringify(query));
  }
});

const rows = (...list) => list.map((properties, n) => ({ path: `${folder}/${n}.md`, noteId: id(n), properties }));

test("only this folder's own layer: its notes and its subfolders' about notes", () => {
  const notes = ["a.md", "sub/about.md", "sub/b.md", "about.md", ".hidden/about.md", "sub/deep/about.md", "picture.png"].map((name, n) => ({ path: `${folder}/${name}`, noteId: id(n), properties: {} }));
  const page = answerLocally([...notes, { path: "productsx/c.md", noteId: id(90), properties: {} }], { folder });
  assert.deepEqual(page.rows.map((row) => row.path), [`${folder}/a.md`, `${folder}/sub/about.md`]);
});

test("where a device can't know, it says so and the server is asked", () => {
  const some = rows({ a: "1" });
  assert.equal(answerLocally(some, { folder, diagnose: true }), null);
  assert.equal(answerLocally(some, { folder, linksTo: "products/x.md" }), null);
  assert.equal(answerLocally(some, { offer: "projects.list" }), null);
  // Ties are broken by ID: a note without one, or two with the same, has no certain place.
  assert.equal(answerLocally([{ path: `${folder}/a.md`, properties: {} }], { folder }), null);
  assert.equal(answerLocally([...some, { ...some[0], path: `${folder}/z.md` }], { folder }), null);
  // The server corrects a meeting's clock before comparing it.
  assert.equal(answerLocally(rows({ type: "meeting", "duration-ms": "5" }), { folder }), null);
  // More than the server answers for.
  assert.equal(answerLocally(Array.from({ length: 2001 }, (_, n) => ({ path: `${folder}/${n}.md`, noteId: id(n), properties: {} })), { folder }), null);
  // A question the server would refuse is the server's to refuse.
  assert.equal(answerLocally(some, { folder, limit: 1000 }), null);
  assert.equal(answerLocally(some, { folder: "@other/products" }), null);
});

test("a later page comes only from the rows the first one came from", () => {
  const some = rows({ a: "1" }, { a: "2" }, { a: "3" });
  const first = answerLocally(some, { folder, sort: { a: "asc" }, limit: 2 });
  assert.equal(queryNotes.request({ folder, cursor: first.nextCursor }).query.cursor, first.nextCursor, "a cursor the query contract takes");
  assert.deepEqual(answerLocally(some, { folder, sort: { a: "asc" }, limit: 2, cursor: first.nextCursor }).rows.map((row) => row.properties.a), ["3"]);
  const changed = [some[0], some[1], { ...some[2], properties: { a: "0" } }];
  assert.equal(answerLocally(changed, { folder, sort: { a: "asc" }, limit: 2, cursor: first.nextCursor }), null);
  assert.equal(answerLocally(some, { folder, sort: { a: "asc" }, limit: 2, cursor: "2." + "a".repeat(64) }), null, "the server's cursor");
});

test("the rows given are never changed or handed out to change", () => {
  const some = Object.freeze(rows({ b: "2" }, { b: "1" }).map((row) => Object.freeze({ ...row, properties: Object.freeze(row.properties) })));
  assert.deepEqual(answerLocally(some, { folder, sort: { b: "asc" } }).rows.map((row) => row.properties.b), ["1", "2"]);
});
