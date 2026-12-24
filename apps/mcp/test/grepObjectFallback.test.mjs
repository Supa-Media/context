/**
 * `search` with `grep` falls back to the gateway's own grep (`src/tools/grepNotes.js`) whenever the workspace's object
 * does not serve one: it says it did not serve the request, or it is behind a change
 * (`src/store/objectLookup.js` `objectFirstGrep` answers `null`). The gateway's grep is the same one a workspace not yet
 * on its object uses, so the fallback still hides a private note from a team reader (SUPA-213, Steve Jobs, t_if5l).
 * A call that throws does not fall back (2026-12-24): the notes the gateway would read are in that same object, up to
 * 250 calls for each grep, and @supa's object was kept overloaded by exactly that.
 *
 * Sabotage record: with `toolGrepNotes` answering an error when `store.objectGrep` gives `null`, instead of falling
 * through to the gateway's grep, every test here fails. Shown failing in CI on the PR that added this file.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { callToolForSession } from "../src/tools/session.js";
import { objectFirstGrep } from "../src/store/objectLookup.js";
import { HOMES } from "../src/workspaceStore/api.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { withServedTree } from "./servedTree.mjs";

function workspaceStore(notes, rules, extra = {}) {
  const files = new Map(Object.entries(notes));
  const store = {
    async list({ prefix } = {}) {
      const objects = [...files.keys()].filter((key) => !prefix || key.startsWith(prefix)).sort().map((key) => ({ key, size: files.get(key).length, uploaded: new Date(0), etag: `e-${key}` }));
      return { objects, truncated: false };
    },
    async get(key) {
      if (!files.has(key)) return null;
      const body = files.get(key);
      return { etag: `e-${key}`, text: async () => body, size: body.length };
    },
    async head(key) {
      return files.has(key) ? { etag: `e-${key}`, size: files.get(key).length } : null;
    },
    ...extra,
  };
  return withPrivacyAuthority(withServedTree(store), { rules });
}

const NOTES = {
  "projects/kiln/status.md": "# Kiln\n\nTODO: order cones\n",
  "projects/garden/status.md": "# Garden\n\nTODO: compost\n",
  "private/diary.md": "# Diary\n\nTODO: the secret part\n",
};
const RULES = { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes: [] };

// An object client whose `grep` answers as told, counting its calls, for a session that reads its object.
function objectGrepThat(answer) {
  const asked = { count: 0 };
  const client = {
    grep: async () => {
      asked.count += 1;
      return answer();
    },
  };
  const logged = [];
  const grep = (scope) => objectFirstGrep({ client, home: HOMES.OBJECT, scope, names: [], workspaceId: "ws-own", log: (code) => logged.push(code) });
  return { grep, asked, logged };
}

const run = (objectGrep, scope, args) =>
  callToolForSession({ name: "search_notes", arguments: args }, workspaceStore(NOTES, RULES, { objectGrep }), { scope, workspaceId: "ws-own", actorClientId: "some-client" });
const text = (result) => result.content.map((part) => part.text).join("\n");

const MISSES = {
  "says it did not serve": () => ({ served: false }),
  "is behind a change": () => ({ behind: true }),
};

for (const [how, answer] of Object.entries(MISSES)) {
  test(`an object that ${how} falls back to the gateway's grep, which answers`, async () => {
    const object = objectGrepThat(answer);
    const out = text(await run(object.grep("private"), "private", { grep: "todo" }));
    assert.equal(object.asked.count, 1, "the object is asked first");
    assert.match(out, /^3 matching lines for "todo" in 3 notes \(read 3 of 3 notes\)/, out);
    assert.match(out, /projects\/kiln\/status\.md\n {2}3: TODO: order cones/, out);
    assert.match(out, /private\/diary\.md\n {2}3: TODO: the secret part/, out);
  });
}

test("an object whose call throws is not asked for its notes one by one: the agent is told to try again", async () => {
  const object = objectGrepThat(() => {
    throw new Error("Durable Object's isolate exceeded its memory limit and was reset.");
  });
  const store = workspaceStore(NOTES, RULES, { objectGrep: object.grep("private") });
  let reads = 0;
  const get = store.get.bind(store);
  store.get = (key) => ((reads += Object.hasOwn(NOTES, key) ? 1 : 0), get(key));
  const result = await callToolForSession({ name: "search_notes", arguments: { grep: "todo" } }, store, { scope: "private", workspaceId: "ws-own", actorClientId: "some-client" });
  assert.equal(result.isError, true);
  assert.match(text(result), /busy.*try again/);
  assert.doesNotMatch(text(result), /kiln|no lines match/, "never read as a final no");
  assert.deepEqual(object.logged, ["workspace_object_grep_failed"]);
  assert.equal(reads, 0, "no note was read from the object that just failed");
});

test("the gateway's fallback still hides a private note from a team reader", async () => {
  const object = objectGrepThat(MISSES["is behind a change"]);
  const out = text(await run(object.grep("team"), "team", { grep: "todo" }));
  assert.equal(object.asked.count, 1);
  assert.deepEqual(object.logged, ["workspace_object_behind"]);
  assert.match(out, /projects\/kiln\/status\.md/, out);
  assert.doesNotMatch(out, /diary|secret/, out);
  assert.match(out, /of 2 notes/, out);
});
