/**
 * Two writers rebuilding `activity.md` from the same version must not have their rewrites merged letter by letter
 * (Dec 1 UI audit: the activity view and the updates popover showed "Currdwaresor added favorite-epucisode", the
 * stored file itself spliced). `recordActivity` builds the whole file from the text it read, so a version that moved
 * since is a conflict it re-reads and rebuilds from (`writeGeneratedNote` with `onlyCurrent`), never a merge.
 *
 * ## Sabotage record
 *
 * Dropping `{ onlyCurrent: true }` from the activity write in `activity/record.js` fails "a write that landed since
 * the read is re-read, not spliced": the second writer's rewrite of the line and the first's come back interleaved ("revised 2 notes in 2 notes in",
 * `"n":22`, `"at":"…03:17:31.28781Z"`).
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { readDocument, replaceText } from "@context/collaboration";
import { ACTIVITY_PATH, parseFile } from "../../../packages/shared/src/activity.cjs";
import { recordChange } from "../src/activity/record.js";

function memoryStore() {
  const objects = new Map();
  let sequence = 0;
  return {
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    objects,
    async get(key) {
      const object = objects.get(key);
      return object ? { etag: object.etag, text: async () => object.text, body: object.text } : null;
    },
    async head(key) {
      const object = objects.get(key);
      return object ? { etag: object.etag, size: object.text.length } : null;
    },
    async put(key, value, options = {}) {
      const current = objects.get(key);
      if (options.onlyIf?.etagMatches !== undefined && current?.etag !== options.onlyIf.etagMatches) return null;
      if (options.onlyIf?.absent && current) return null;
      const etag = `e${++sequence}`;
      objects.set(key, { etag, text: typeof value === "string" ? value : new TextDecoder().decode(value) });
      return { etag };
    },
    async delete(key) {
      for (const one of Array.isArray(key) ? key : [key]) objects.delete(one);
    },
    async list({ prefix = "" } = {}) {
      return { objects: [...objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key, etag: objects.get(key).etag })), truncated: false };
    },
  };
}

const actor = (name, client) => ({ userId: `u_${name}`, clientId: `c_${client}`, workspaceId: "ws_1", name, client });

async function stored(store) {
  return (await readDocument(store, ACTIVITY_PATH)).text;
}

test("a write that landed since the read is re-read, not spliced", async () => {
  const store = memoryStore();
  // One person's client keeps saving in one folder, so each new save rewrites the line it groups into: the writes
  // that collide are two rewrites of the same line, which is what a letter-by-letter merge splices.
  store.actor = actor("@seyi", "Cursor");
  await recordChange(store, "update_note", "private", ["inbox/around-on-archive.md"]);
  // Its editing history started, so the next writes go through the collaboration engine, as they do in production.
  await readDocument(store, ACTIVITY_PATH);
  assert.match(await stored(store), /around-on-archive/);

  // Writer B reads the file and builds its version; as it goes to write, writer A's line lands first (another
  // request, another isolate), so B's base is no longer the current version.
  const realGet = store.get.bind(store);
  const realPut = store.put.bind(store);
  let read = false;
  let raced = false;
  store.get = async (key) => {
    if (key === ACTIVITY_PATH) read = true;
    return await realGet(key);
  };
  store.put = async (key, value, options) => {
    if (read && !raced && !key.startsWith(".context/audit/")) {
      raced = true;
      const other = { ...store, get: realGet, put: realPut };
      await recordChange(other, "update_note", "private", ["inbox/hardware-list.md"]);
    }
    return await realPut(key, value, options);
  };
  await recordChange(store, "update_note", "private", ["inbox/favorite-episode.md"]);

  assert.ok(raced, "the race ran");
  const text = await stored(store);
  const entries = parseFile(text);
  // Every line the file draws reads back whole: its machine copy parses, and names only notes that were written.
  const written = new Set(["inbox/around-on-archive.md", "inbox/hardware-list.md", "inbox/favorite-episode.md"]);
  assert.ok(entries.length > 0);
  for (const entry of entries) {
    for (const path of entry.paths) assert.ok(written.has(path), `${path} is a note that was written`);
    // A spliced line counts "22" notes for two and dates itself "03:17:31.28781Z".
    assert.equal(entry.n, entry.paths.length, "the count is the notes it names");
    assert.equal(new Date(entry.at).toISOString(), entry.at, "the time is a time");
  }
  const drawn = text.split("\n").filter((line) => line.startsWith("- **"));
  assert.equal(drawn.length, entries.length, "every drawn line carries a machine copy that parses");
  assert.ok(entries.some((entry) => entry.paths.includes("inbox/favorite-episode.md")), "the later write is recorded");
});

test("the replacement engine refuses a stale base when asked to, rather than merging", async () => {
  const store = memoryStore();
  await store.put("n.md", "- line one\n");
  const base = await readDocument(store, "n.md");
  await replaceText(store, "n.md", { expectedEtag: base.etag, text: "- Cursor added hardware\n- line one\n" });
  await assert.rejects(
    replaceText(store, "n.md", { expectedEtag: base.etag, onlyCurrent: true, text: "- Codex added episode\n- line one\n" }),
    (error) => error.code === "CONFLICT",
  );
});
