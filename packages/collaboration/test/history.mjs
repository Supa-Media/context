// A note's recent versions, rebuilt from the markers its state keeps (`history.js`).
//
// Sabotage record (applied, test run, named test observed failing, reverted; 2026-12-01):
//  1. `noteVersions` skipping the marker rebuild (only the current version listed).
//     → "a wiped note's earlier text is listed, newest first, with when each was saved" fails.
//  2. `basesWith` not stamping `at`.
//     → the same test fails on the times.
import assert from "node:assert/strict";
import test from "node:test";
import { noteFirstSavedAt, noteVersions, readDocument, replaceText } from "../src/index.js";

const PATH = "1-projects/note.md";

class MemoryStore {
  constructor() {
    this.capabilities = { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true };
    this.objects = new Map();
    this.sequence = 0;
  }
  async get(key) {
    const object = this.objects.get(key);
    return object ? { etag: object.etag, text: async () => object.text } : null;
  }
  async put(key, value, options = {}) {
    const current = this.objects.get(key);
    if (options.onlyIf?.etagMatches !== undefined && (!current || current.etag !== options.onlyIf.etagMatches)) return null;
    if (options.onlyIf?.absent && current) return null;
    const etag = `e${++this.sequence}`;
    this.objects.set(key, { etag, text: typeof value === "string" ? value : new TextDecoder().decode(value) });
    return { etag };
  }
  async delete(key) {
    for (const one of Array.isArray(key) ? key : [key]) this.objects.delete(one);
  }
  async list({ prefix = "" } = {}) {
    return { objects: [...this.objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key, etag: this.objects.get(key).etag })), truncated: false };
  }
}

async function at(time, work) {
  const real = Date.now;
  Date.now = () => time;
  try {
    return await work();
  } finally {
    Date.now = real;
  }
}

test("a note nothing has edited together has no versions to list, and listing starts nothing", async () => {
  const store = new MemoryStore();
  await store.put(PATH, "# Note\n");
  const before = store.objects.size;
  assert.equal(await noteVersions(store, PATH), null);
  assert.equal(store.objects.size, before);
});

test("a wiped note's earlier text is listed, newest first, with when each was saved", async () => {
  const store = new MemoryStore();
  const long = `# Note\n\n${Array.from({ length: 64 }, (_, index) => `- line ${index}`).join("\n")}\n`;
  await store.put(PATH, long);
  const first = await readDocument(store, PATH);
  const second = await at(1_000, () => replaceText(store, PATH, { expectedEtag: first.etag, onlyCurrent: true, text: `${long}- line 64\n` }));
  await at(2_000, () => replaceText(store, PATH, { expectedEtag: second.etag, onlyCurrent: true, text: "# Note\n\n- only this\n" }));
  const listed = await noteVersions(store, PATH);
  assert.equal(listed.versions[0].current, true);
  assert.equal(listed.versions[0].text, "# Note\n\n- only this\n");
  assert.equal(listed.versions[0].at, 2_000);
  assert.equal(listed.versions[1].text, `${long}- line 64\n`);
  assert.equal(listed.versions[1].at, 1_000);
  assert.equal(listed.versions[1].etag, second.etag);
  // The note's first version, which the oldest marker follows, is read from its kept file.
  assert.equal(listed.versions.at(-1).text, long);
  assert.equal(listed.versions.at(-1).etag, first.etag);
});

test("the first save time is the oldest timed version's, read without rebuilding any text", async () => {
  const store = new MemoryStore();
  await store.put(PATH, "# Note\n");
  assert.equal(await noteFirstSavedAt(store, PATH), null, "nothing edited together: no history to read");
  const base = await at(1_000, () => readDocument(store, PATH));
  const one = await at(2_000, () => replaceText(store, PATH, { expectedEtag: base.etag, text: "# Note\n\nOne.\n" }));
  await at(3_000, () => replaceText(store, PATH, { expectedEtag: one.etag, text: "# Note\n\nTwo.\n" }));
  const timed = (await noteVersions(store, PATH)).versions.map((version) => version.at).filter(Number.isFinite);
  assert.equal(await noteFirstSavedAt(store, PATH), Math.min(...timed));
});
