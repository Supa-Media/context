/**
 * `archive_note` files a note at its own path inside Archive, so Archive keeps
 * the workspace's shape (`archiveMirror.cjs`, owner 2026-10-18), and a second
 * note of the same name from the same folder arrives numbered, never on top.
 *
 * Sabotage, run as a temporary local edit and reverted: put the timestamp
 * folder back in `toolArchiveNote` and both cases fail.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { toolArchiveNote } from "../src/tools/moves/archive.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";
import { world } from "./moveLinks.helpers.mjs";

function bucket(files) {
  const objects = new Map(Object.entries(files).map(([key, body]) => [key, { body, etag: `v-${key}` }]));
  let counter = 0;
  const store = {
    capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
    async head(key) {
      const value = objects.get(key);
      return value ? { etag: value.etag, size: value.body.length } : null;
    },
    async exists(key) {
      return objects.has(key);
    },
    async get(key) {
      const value = objects.get(key);
      if (!value) return null;
      return { etag: value.etag, httpMetadata: {}, text: async () => value.body, arrayBuffer: async () => new TextEncoder().encode(value.body).buffer };
    },
    async put(key, body, options = {}) {
      if (options.onlyIf?.absent && objects.has(key)) return null;
      if (options.onlyIf?.etagMatches && objects.get(key)?.etag !== options.onlyIf.etagMatches) return null;
      const text = typeof body === "string" ? body : new TextDecoder().decode(body);
      const etag = `e${++counter}`;
      objects.set(key, { body: text, etag });
      return { etag };
    },
    async delete(key, options = {}) {
      if (options.onlyIf?.etagMatches && objects.get(key)?.etag !== options.onlyIf.etagMatches) return false;
      objects.delete(key);
      return true;
    },
    async list({ prefix = "", delimiter } = {}) {
      const keys = [...objects.keys()].filter((key) => key.startsWith(prefix)).sort();
      if (!delimiter) return { objects: keys.map((key) => ({ key, etag: objects.get(key).etag, size: 1 })), truncated: false };
      const direct = keys.filter((key) => !key.slice(prefix.length).includes(delimiter));
      const folders = [...new Set(keys.filter((key) => key.slice(prefix.length).includes(delimiter)).map((key) => prefix + key.slice(prefix.length).split(delimiter)[0] + delimiter))];
      return { objects: direct.map((key) => ({ key, etag: objects.get(key).etag, size: 1 })), delimitedPrefixes: folders, truncated: false };
    },
  };
  return { store: withServedTree(store), objects };
}

const RULES = [{ prefix: "4-archive", vis: "private" }];

/**
 * The bucket behind the control plane's access rows: the rules the gateway judges by come from `setAccess`
 * (`/gateway/privacy`), so a test with a raw store wraps it the way the real session does. `setAccess` keeps a
 * note's row here.
 */
function withRows(store) {
  const notes = [];
  let version = 1;
  const authority = {
    rules: { etag: "rows-1", folders: RULES.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })), notes, accessVersion: version },
    async setAccess(change) {
      version += 1;
      const others = notes.filter((note) => note.path !== change.path);
      notes.splice(0, notes.length, ...others, ...(change.base === "inherit" ? [] : [{ path: change.path, visibility: change.base }]));
      return { ok: true, version };
    },
  };
  return withPrivacyAuthority(store, authority);
}

test("a note lands at its own path inside Archive, with no date folder", async () => {
  const { store: raw, objects } = bucket({ "1-projects/launch/plan.md": "# Plan\n" });
  const store = withRows(raw);
  const answer = await toolArchiveNote(store, "private", RULES, new Map(), "1-projects/launch/plan.md");
  assert.equal(answer.isError, undefined, answer.content[0].text);
  assert.match(answer.content[0].text, /^archived: 1-projects\/launch\/plan\.md → 4-archive\/1-projects\/launch\/plan\.md/);
  assert.equal(objects.get("4-archive/1-projects/launch/plan.md")?.body, "# Plan\n");
  assert.ok(!objects.has("1-projects/launch/plan.md"));
});

test("a second note of the same name from the same folder arrives numbered, and the first is untouched", async () => {
  const { store: raw, objects } = bucket({
    "1-projects/launch/plan.md": "# Newer plan\n",
    "4-archive/1-projects/launch/plan.md": "# Older plan\n",
  });
  const store = withRows(raw);
  const answer = await toolArchiveNote(store, "private", RULES, new Map(), "1-projects/launch/plan.md");
  assert.match(answer.content[0].text, /→ 4-archive\/1-projects\/launch\/plan \(2\)\.md/);
  assert.equal(objects.get("4-archive/1-projects/launch/plan.md")?.body, "# Older plan\n");
  assert.equal(objects.get("4-archive/1-projects/launch/plan (2).md")?.body, "# Newer plan\n");
});

test("a non-keyed whole-folder archive numbers past a hidden destination occupant instead of failing on the legacy copy", async () => {
  const { store: raw, objects } = bucket({
    "1-projects/a.md": "# A\n",
    "4-archive/1-projects/a.md": "# Old private\n",
  });
  const store = withServedTree(withRows(raw));
  store.keyedLayout = false;
  const rules = [
    { prefix: "1-projects", vis: "team" },
    { prefix: "4-archive", vis: "team" },
  ];
  const overrides = new Map([["4-archive/1-projects/a.md", "private"]]);
  const answer = await toolArchiveNote(store, "team", rules, overrides, "1-projects/a.md", "v-1-projects/a.md", true);
  assert.equal(answer.isError, undefined, answer.content[0].text);
  assert.match(answer.content[0].text, /→ 4-archive\/1-projects\/a \(2\)\.md/);
  assert.equal(objects.get("4-archive/1-projects/a (2).md")?.body, "# A\n");
  assert.equal(objects.get("4-archive/1-projects/a.md")?.body, "# Old private\n");
});

test("a hidden carried note logs its settled private visibility and a visible link is not rewritten to its destination", async () => {
  const w = await world({
    "projects/pack/a.md": "a",
    "projects/pack/hidden.md": "secret text",
    "archive/projects/pack/hidden.md": "taken",
    "projects/link.md": "[s](./pack/hidden.md)",
  });
  const hiddenId = w.idAt("projects/pack/hidden.md");
  const linkId = w.idAt("projects/link.md");
  const set = await w.client.write.access({ path: "projects/pack/hidden.md", base: "private", actor: { role: "owner", userId: "u1" } });
  assert.equal(set.ok, true, JSON.stringify(set));
  w.mirrored();

  const answer = await w.client.write.move({
    from: "projects/pack",
    archive: { root: "archive", roots: ["archive"], merge: true },
    scope: "team",
    groups: [],
    userId: null,
    wholeFolder: true,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(w.pathOf(hiddenId), "archive/projects/pack/hidden (2).md");
  w.mirrored();

  const carried = w.raw.sql.exec("SELECT seq, src, dst, vis FROM ws_move_log WHERE dst = ?", "archive/projects/pack/hidden (2).md").toArray();
  assert.equal(carried.length, 1);
  assert.equal(carried[0].vis, "private");

  // The destination later opens to the team; the visible note's link still must not follow the hidden move.
  const opened = await w.client.write.access({ path: "archive/projects/pack/hidden (2).md", base: "team", actor: { role: "owner", userId: "u1" } });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  w.mirrored();
  await w.repair();
  assert.equal(w.textOf(linkId), "[s](./pack/hidden.md)");
  assert.deepEqual(w.marks("projects/link.md"), ["./pack/hidden.md"]);
});
