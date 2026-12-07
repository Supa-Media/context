/**
 * A generated note rewritten whole (a meeting note or an inbox capture, `rewriteGeneratedNote`) is read and saved in its workspace object,
 * so the gateway holds its text and never its whole editing history (`projects/context-mcp-memory`, 2026-12-05:
 * `activity.md`'s history reached 10 MB and was loaded here twice per write; that file now keeps no history at all,
 * `test/activityConcurrentWrite.test.mjs`).
 *
 * Sabotage record (temporary local edits, reverted): `generatedWholeBase` made to skip the object read, and
 * `writeGeneratedNote` made to run the engine for `onlyCurrent`; each makes this test touch the history and fail.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { generatedWholeBase, writeGeneratedNote } from "../src/notes/sealing.js";

function objectStore() {
  const touched = [];
  const saved = [];
  const store = {
    capabilities: { conditionalWrite: true, conditionalCreate: true },
    async get(key) {
      touched.push(key);
      if (key.startsWith(".context/")) throw new Error(`history read in the gateway: ${key}`);
      return null;
    },
    async put(key) {
      touched.push(key);
      throw new Error(`write in the gateway: ${key}`);
    },
    async readInObject() {
      return { markdown: { etag: "m1", text: "# Activity\n" }, collaboration: { documentId: "doc-1", etag: "c2.doc-1.r-1", text: "# Activity\n" } };
    },
    async replaceInObject(path, input) {
      saved.push({ path, ...input });
      return { served: true, result: { etag: "c2.doc-1.r-2", text: input.text }, took: 1 };
    },
  };
  return { store, touched, saved };
}

test("a generated note's base and save go through the object; the gateway touches no history", async () => {
  const { store, touched, saved } = objectStore();
  const base = await generatedWholeBase(store, "inbox/meetings/standup.md", "# Activity\n");
  assert.equal(base.etag, "c2.doc-1.r-1");
  assert.equal(base.text, "# Activity\n");
  const put = await writeGeneratedNote(store, "inbox/meetings/standup.md", "# Activity\n\n- a line\n", base, { onlyCurrent: true });
  assert.equal(put.etag, "c2.doc-1.r-2");
  assert.deepEqual(saved, [{ path: "inbox/meetings/standup.md", expectedEtag: "c2.doc-1.r-1", text: "# Activity\n\n- a line\n" }]);
  assert.deepEqual(touched, []);
});
