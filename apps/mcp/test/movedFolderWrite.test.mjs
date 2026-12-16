/**
 * A new note under a top-level folder that has moved is saved where the folder went (`src/tools/notes/movedFolderWrite.js`,
 * Dev2 2026-12-16, moving `areas/` under `organization/`). An agent that wrote `areas/finance/log.md` down before the
 * move must not start a second `areas/` beside the one that moved.
 *
 * ## Sabotage record
 *
 * Dropping the `movedFolderWritePath` call from `write.js` fails "a new note under a moved folder lands where it went".
 * Dropping the roots check (`jobs.roots.includes(top)`) fails "while the old folder is still there".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { toolWriteNote } from "../src/tools/notes/write.js";
import { movedFolderWritePath } from "../src/tools/notes/movedFolderWrite.js";
import { FORWARDING_PATH, addForwarding, parseForwarding, serializeForwarding } from "../src/forwarding.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const RULES = [{ prefix: "organization", vis: "team" }, { prefix: "areas", vis: "team" }, { prefix: "projects", vis: "team" }];

async function world({ roots = ["organization", "projects"], moves = [{ from: "areas", to: "organization/areas", kind: "folder" }] } = {}) {
  const base = createMemoryStore();
  await base.put("organization/areas/finance/log.md", "# Log\n");
  await base.put(FORWARDING_PATH, serializeForwarding(addForwarding(parseForwarding(""), moves)));
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: RULES.map(({ prefix, vis }) => ({ prefix, visibility: vis })), notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  store.actor = { workspaceId: "ws-test", workspaceKind: "shared", role: "editor", name: "@wren" };
  const served = store.treeFacts;
  store.treeFacts = async (request) => (request.ask === "jobs" ? { served: true, jobs: {}, roots } : served(request));
  store.treeEntries = async () => (await base.list({})).objects;
  const has = async (key) => (await base.get(key)) !== null;
  return { store, has };
}

const write = (store, path, content) => toolWriteNote(store, "team", RULES, new PrivacyOverrides(), { path, content });
const said = (result) => (result?.content ?? []).map((part) => part.text).join("\n");

test("a new note under a moved folder lands where it went, and the answer says so", async () => {
  const { store, has } = await world();
  const result = await write(store, "areas/finance/spend.md", "# Spend\n");
  assert.notEqual(result.isError, true, said(result));
  assert.match(said(result), /areas\/ has moved, so this was saved at organization\/areas\/finance\/spend\.md/);
  assert.equal(await has("organization/areas/finance/spend.md"), true);
  assert.equal(await has("areas/finance/spend.md"), false);
});

test("while the old folder is still there, a path means what it says", async () => {
  const { store, has } = await world({ roots: ["organization", "projects", "areas"] });
  const result = await write(store, "areas/finance/spend.md", "# Spend\n");
  assert.notEqual(result.isError, true, said(result));
  assert.doesNotMatch(said(result), /has moved/);
  assert.equal(await has("areas/finance/spend.md"), true);
});

test("only folder moves are followed, and a folder nobody moved is written as asked", async () => {
  const notes = await world({ moves: [{ from: "areas/finance/old.md", to: "archive/areas/finance/old.md", kind: "note" }] });
  assert.equal(await movedFolderWritePath(notes.store, "areas/finance/old.md"), null);
  const { store } = await world();
  assert.equal(await movedFolderWritePath(store, "projects/new.md"), null);
  assert.equal(await movedFolderWritePath(store, "top.md"), null);
  assert.equal(await movedFolderWritePath(store, "areas/a/b.md"), "organization/areas/a/b.md");
});
