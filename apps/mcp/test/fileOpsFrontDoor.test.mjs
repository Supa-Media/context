// The app's file operations through the gateway's real front door (`src/index.js`), not the handler alone.
//
// 2026-11-09: every delete, rename, move, copy and duplicate from the app answered "That note is not there any more".
// The app posts `/files/trash` (and the rest), and the front door split the first segment off as a workspace selector
// because `files` was not a reserved route word, so the request asked a workspace called `files` for `/trash` and fell
// through to 404. `fileOpsRoute.test.mjs` called `handleFileOp` directly and never saw it. These cases send the request
// the app sends, with a bearer token, to `worker.fetch`, against a workspace object holding the note, and check the
// note actually left its name.
//
// Sabotage, confirmed: `files` dropped from `RESERVED_FIRST_SEGMENTS` fails the first case and every bare-address case
// here with the production answer, 404 `not_found`; the addressed cases keep passing, which is why the app now names
// its workspace in the address.
import { test } from "node:test";
import assert from "node:assert/strict";

import { FILE_OP_PATHS } from "../src/live/fileOpsRoute.js";
import { splitWorkspacePath } from "../src/workspacePath.js";
import { frontDoorWorld as world, liveAt, post, skip, SLUG } from "./frontDoorWorld.mjs";

test("no file operation's address is read as a workspace name", () => {
  for (const path of FILE_OP_PATHS) assert.deepEqual(splitWorkspacePath(path), { slug: null, path }, path);
});

for (const [label, prefix] of [
  ["with the workspace in the address", `/@${SLUG}`],
  ["with no workspace in the address (apps loaded before 2026-11-09)", ""],
]) {
  test(`a trash through the front door, ${label}, moves the note into the trash`, { skip }, async () => {
    const w = await world();
    const response = await post(w, `${prefix}/files/trash`, { path: "todo.md" });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(body.kind, "moved");
    assert.match(body.to, /^\.context\/trash\/[^/]+\/todo\.md$/);
    assert.ok(w.ns.ops.includes("ws.write.trash"), "the workspace object was asked");
    assert.equal(liveAt(w, "todo.md"), null, "nothing is left at the old name");
    assert.notEqual(liveAt(w, body.to), null, "the note is in the trash");

    const back = await post(w, `${prefix}/files/restore`, { from: body.to, to: "todo.md" });
    assert.equal(back.status, 200, JSON.stringify(await back.clone().json()));
    assert.notEqual(liveAt(w, "todo.md"), null, "restored");
  });

  test(`a rename through the front door, ${label}, reaches the workspace object`, { skip }, async () => {
    const w = await world();
    const response = await post(w, `${prefix}/files/move`, { from: "areas/daniel-2.md", to: "areas/daniel-3.md" });
    const body = await response.json();
    assert.ok(w.ns.ops.includes("ws.write.move"), "the workspace object was asked");
    // This object holds no access set yet, so it leaves the rename to the control plane, and the app sends it there
    // (`objectFileOps.ts`). What must never come back is the 404 the app reads as "not there any more".
    assert.deepEqual([response.status, body], [409, { error: "not_object" }]);
  });

  test(`a duplicate through the front door, ${label}, is answered by the gateway's copy, not refused as missing`, { skip }, async () => {
    const w = await world();
    const response = await post(w, `${prefix}/files/duplicate`, { path: "todo.md" });
    const body = await response.json();
    assert.notDeepEqual([response.status, body], [404, { error: "not_found" }], JSON.stringify(body));
  });
}

test("a file operation addressed to a workspace the token does not reach is refused, not served from its own", { skip }, async () => {
  const w = await world();
  const response = await post(w, "/@someone-else/files/trash", { path: "todo.md" });
  assert.notEqual(response.status, 200);
  assert.notEqual(liveAt(w, "todo.md"), null, "nothing moved");
});

