import assert from "node:assert/strict";
import test from "node:test";
import { createReadBudget, readNoteRows } from "../packages/sdk/readNoteRows.js";

const query = { folder: "work", limit: 100 };
const cursor = i => i + "." + "a".repeat(64);
const row = i => ({ noteId: String(i), path: "work/" + i + ".md", properties: { title: "📎" } });
const page = (i, nextCursor = null) => ({ kind: "noteQuery", rows: [row(i)], nextCursor });
const error = code => { throw new Error(code); };

test("a shared budget checks attempts before I/O, even across independent reads", async () => {
  const budget = createReadBudget({ attempts: 2 });
  let calls = 0;
  const get = async () => page(++calls);
  assert.deepEqual(await readNoteRows(get, query, budget), [row(1)]);
  assert.deepEqual(await readNoteRows(get, query, budget), [row(2)]);
  await assert.rejects(readNoteRows(get, query, budget), /query_budget_exceeded/);
  assert.equal(calls, 2);
});

test("retries are limited over the complete operation, including subsequent pages", async () => {
  let calls = 0;
  const get = async () => ++calls % 2 ? error("retry_query") : page(calls, cursor(calls / 2));
  await assert.rejects(readNoteRows(get, query, createReadBudget({ attempts: 6 })), /retry_query/);
  assert.equal(calls, 5);
});

test("discarded pages still consume attempts, rows and UTF-8 bytes", async () => {
  const bytes = new TextEncoder().encode(JSON.stringify(page(1, cursor(1)))).length +
    new TextEncoder().encode(JSON.stringify(page(2))).length;
  for (const limits of [{ attempts: 2 }, { rows: 1 }, { bytes: bytes - 1 }, { bytes }]) {
    let calls = 0;
    const get = async () => {
      calls++;
      if (calls === 1) return page(1, cursor(1));
      if (calls === 2) return error("stale_cursor");
      return page(2);
    };
    const read = readNoteRows(get, query, createReadBudget(limits));
    if (limits.bytes === bytes) assert.deepEqual(await read, [row(2)]);
    else await assert.rejects(read, /query_budget_exceeded/);
    assert.ok(calls <= (limits.attempts ?? 3));
  }
});

test("a repeated cursor anywhere in one snapshot stops further requests", async () => {
  let calls = 0;
  const get = async () => {
    ++calls;
    return page(calls, calls >= 4 ? null : cursor(calls === 2 ? 2 : 1));
  };
  await assert.rejects(readNoteRows(get, query), /cursor/i);
  assert.equal(calls, 3);
});

test("an invalid, partial or refused page cannot publish the earlier rows", async () => {
  for (const bad of [
    { ...page(2), error: "folder_query_refused" }, { ...page(2), complete: false },
    { ...page(2), partial: true }, { ...page(2), missing: ["a"] }, page(1),
    { ...page(2), rows: [{ ...row(2), path: row(1).path }] }, page(2, "bad"),
    { ...page(2), rows: [{ ...row(2), path: "work/a/deeper.md" }] },
    { ...page(2), rows: [{ ...row(2), path: "work/%2e%2e/about.md" }] },
    { ...page(2), rows: [row(2), row(3)] },
  ]) {
    await assert.rejects(readNoteRows(async input => input.cursor ? bad : page(1, cursor(1)), { ...query, limit: 1 }));
  }
  for (const invalid of [{ ...query, cursor: cursor(1) }, { folder: "work", aggregate: { op: "count" } }]) {
    await assert.rejects(readNoteRows(async () => assert.fail("sent"), invalid), TypeError);
  }
});

test("an exhausted operation cannot start another page or projection", async () => {
  for (const limits of [{ rows: 1 }, { bytes: new TextEncoder().encode(JSON.stringify(page(1, cursor(1)))).length }]) {
    let calls = 0;
    const get = async () => page(++calls, cursor(calls));
    await assert.rejects(readNoteRows(get, query, createReadBudget(limits)), /query_budget_exceeded/);
    assert.equal(calls, 1);
  }
});
