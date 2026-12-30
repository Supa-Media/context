/**
 * Only a workspace owner changes the bots folder's about.md (SUPA-473): the daily spending cap lives in its front
 * matter, so write_note, move, archive and version restore all refuse an editor, after path normalization.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { toolWriteNote } from "../src/tools/notes/write.js";
import { toolMoveNote } from "../src/tools/moves/note.js";
import { toolArchiveNote } from "../src/tools/moves/archive.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

const FOLDERS = [{ prefix: "bots", vis: "team" }, { prefix: "notes", vis: "team" }];

function storeAs(role) {
  const store = withPrivacyAuthority(withServedTree(createMemoryStore()), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: FOLDERS.map(({ prefix, vis }) => ({ prefix, visibility: vis })), notes: [] },
    setAccess: async () => ({ ok: true, version: 2 }),
  });
  store.actor = { role, workspaceId: "ws_one", workspaceSlug: "supa", name: "@nora" };
  return store;
}

const textOf = (result) => result.content.map((part) => part.text).join("\n");

test("an editor cannot write, move or archive the bots folder's about.md; path variants are normalized first", async () => {
  for (const path of ["bots/about.md", "/bots/about.md", "bots//about.md", "bots/about.md/", " /bots/about.md", "\t/bots//about.md "]) {
    const store = storeAs("editor");
    const result = await toolWriteNote(store, "team", FOLDERS, new PrivacyOverrides(), { path, content: "---\ndaily_total: 100\n---\n" });
    assert.equal(result.isError, true, path);
    assert.match(textOf(result), /only a workspace owner/i);
    assert.equal(await store.get("bots/about.md"), null);
  }
  const store = storeAs("editor");
  const moved = await toolMoveNote(store, "team", FOLDERS, new PrivacyOverrides(), "bots/about.md", "notes/moved.md");
  assert.match(textOf(moved), /only a workspace owner/i);
  const into = await toolMoveNote(store, "team", FOLDERS, new PrivacyOverrides(), "notes/plain.md", "bots/about.md");
  assert.match(textOf(into), /only a workspace owner/i);
  const archived = await toolArchiveNote(store, "team", FOLDERS, new PrivacyOverrides(), "bots/about.md");
  assert.match(textOf(archived), /only a workspace owner/i);
});

test("an owner writes the cap note; an editor still writes ordinary notes", async () => {
  const owner = storeAs("owner");
  const wrote = await toolWriteNote(owner, "team", FOLDERS, new PrivacyOverrides(), { path: "bots/about.md", content: "---\ndaily_total: 30\n---\n" });
  assert.notEqual(wrote.isError, true, textOf(wrote));
  const editor = storeAs("editor");
  const plain = await toolWriteNote(editor, "team", FOLDERS, new PrivacyOverrides(), { path: "notes/plain.md", content: "# Plain\n" });
  assert.notEqual(plain.isError, true, textOf(plain));
});
