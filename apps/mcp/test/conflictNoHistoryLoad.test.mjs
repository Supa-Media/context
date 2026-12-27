/**
 * A save refused as a conflict does not load the note's whole editing history in the gateway
 * (`projects/context-mcp-memory`, 2026-12-05): a mail send, which only tries again, is told the conflict with no
 * text; any other write gets the current text read in the workspace object where the store offers that. A save that
 * leaves the object for the engine here is logged by why.
 *
 * Sabotage record (temporary local edits, reverted): the `mailOwn` early return removed from `conflictRefusal`, and the
 * object read removed from `currentAfterConflict`; the mail and object checks fail.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { CollaborationError } from "@context/collaboration";
import { conflictRefusal, currentAfterConflict, failedSaveRefusal, replaceNoteText } from "../src/tools/notes/replaceInObject.js";


async function captured(work) {
  const logged = [];
  const log = console.log;
  console.log = (line, ...rest) => {
    logged.push(String(line));
    log(line, ...rest);
  };
  try {
    return { result: await work(), logged };
  } finally {
    console.log = log;
  }
}

test("a mail send's conflict reads nothing; another write's says the current text", async () => {
  let reads = 0;
  const store = {
    oneRead: (base) => ({
      ...base,
      readInObject: async () => {
        reads += 1;
        return { markdown: { etag: "m1", text: "now" }, collaboration: { etag: "c2.doc-1.r-2", text: "second words", documentId: "doc-1" } };
      },
    }),
  };
  assert.equal(await conflictRefusal(store, "areas/mail.md", { mailOwn: true }), "conflict: note changed since you read it; re-read and try again");
  assert.equal(reads, 0);
  const plain = await conflictRefusal(store, "areas/mail.md");
  assert.equal(reads, 1);
  assert.match(plain, /^conflict: note changed since you read it \(current etag c2\.doc-1\.r-2\)/);
  assert.match(plain, /\n\nsecond words$/);
});

test("after a conflict the current text is read in the object where the store offers it", async () => {
  let objectReads = 0;
  const store = {
    oneRead: (base) => ({
      ...base,
      readInObject: async () => {
        objectReads += 1;
        return { markdown: { etag: "m1", text: "now" }, collaboration: { etag: "c2.doc-1.r-2", text: "now", documentId: "doc-1" } };
      },
    }),
  };
  const current = await currentAfterConflict(store, "areas/mail.md");
  assert.equal(objectReads, 1);
  assert.equal(current.etag, "c2.doc-1.r-2");
  assert.equal(current.text, "now");
});

test("a save the object does not take is logged by why before the engine runs here", async () => {
  const store = {
    workspaceId: "ws-test",
    replaceInObject: async () => {
      throw new Error("object unreachable");
    },
  };
  const { logged } = await captured(() => replaceNoteText(store, "areas/mail.md", { onlyCurrent: true, expectedEtag: "e1", text: "words" }).catch(() => null));
  const lines = logged.filter((line) => line.includes('"collab_engine_in_gateway"')).map((line) => JSON.parse(line));
  assert.deepEqual(lines, [{ event: "collab_engine_in_gateway", workspace: "ws-test", why: "object_threw" }]);
  assert.doesNotMatch(JSON.stringify(lines), /mail\.md|words/);
});

test("a save that failed is told why, not that the note changed, and the failure is logged", async () => {
  const store = { workspaceId: "ws-test" };
  const reset = await captured(() => failedSaveRefusal(store, new Error("Durable Object's isolate exceeded its memory limit and was reset.")));
  assert.match(reset.result, /^the save did not finish because storage failed, not because the note changed\./);
  assert.deepEqual(reset.logged.map((line) => JSON.parse(line)), [
    { event: "collab_save_failed", workspace: "ws-test", code: null, error: "Durable Object's isolate exceeded its memory limit and was reset." },
  ]);
  const large = await captured(() => failedSaveRefusal(store, new CollaborationError("NOTE_TOO_LARGE", "too big")));
  assert.match(large.result, /^nothing was saved: this note is over the 4 MB/);
  for (const code of ["CONCURRENT_WRITE", "BASE_MISSING", "GENERATION_MISMATCH", "INITIALIZATION_CONFLICT"]) {
    const raced = await captured(() => failedSaveRefusal(store, new CollaborationError(code, "the version moved")));
    assert.equal(raced.result, "conflict: note changed while it was being merged; re-read and try again", code);
    assert.deepEqual(raced.logged, []);
  }
  const broken = await captured(() => failedSaveRefusal(store, new CollaborationError("STORAGE_WRITE_FAILED", "could not be saved")));
  assert.match(broken.result, /^the save did not finish because storage failed/);
  assert.equal(broken.logged.length, 1);
});
