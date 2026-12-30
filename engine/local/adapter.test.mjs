import test from "node:test";
import assert from "node:assert/strict";
import { localFiles } from "./web/adapter.mjs";

test("folder, batch and query results use the read-only console shapes", async () => {
  const folder = { id: "a", kind: "folder", name: "A", path: "A" };
  const node = {
    id: "b",
    kind: "note",
    name: "one.md",
    path: "A/one.md",
    version: 2,
  };
  const files = localFiles(async (command) => {
    if (command.op === "list") return command.parent ? [node] : [folder];
    if (command.op === "read") return { node, markdown: "Hello" };
    if (command.op === "query") return [node];
    assert.fail("Unsupported operation");
  });
  const local = { workspaceId: "local" };
  const page = await files.listFiles({ ...local, path: "A" });
  assert.equal(page.entries[0].kind, "file");
  assert.equal(page.entries[0].readOnly, true);
  assert.equal(page.manifestUsable, false);
  const { results } = await files.readNotes({
    ...local,
    paths: [node.path, "gone.md"],
  });
  assert.equal(results[0].note.text, "Hello");
  assert.equal(results[0].note.rawEtag, "b-2");
  assert.equal(results[1].code, "FILE_NOT_FOUND");
  assert.deepEqual(
    await files.search({ ...local, text: "Hello" }),
    page.entries,
  );
  await assert.rejects(files.listFiles({ workspaceId: "elsewhere" }));
});
test("a failed local read rejects without a cloud fallback", async () => {
  const files = localFiles(async () => {
    throw Error("offline");
  });
  await assert.rejects(
    files.readNotes({ workspaceId: "local", paths: ["one.md"] }),
    /offline/,
  );
});
