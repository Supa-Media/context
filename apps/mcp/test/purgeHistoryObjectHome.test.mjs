// A note's history purged in a workspace whose notes live in its object (`@context/collaboration` `purgeHistory`
// through `src/store/workspaceRouting.js`): the object's copy and the bucket's backup copy both lose it, kept
// versions only the bucket holds included, and the note is edited together again after.
import { test } from "node:test";
import assert from "node:assert/strict";
import { purgeHistory, readDocument, replaceText } from "@context/collaboration";

import { texObjects } from "../src/texStore/objects.js";
import { texBucket } from "../src/texStore/wire.js";
import { R2Store } from "../src/store/r2.js";
import { withWorkspaceRouting } from "../src/store/workspaceRouting.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function sqlStore() {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...binds);
        return { toArray: () => all };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
  return new R2Store(texBucket({ fetch: (request) => serveWorkspaceStore({ objects: texObjects(sql), rows: workspaceRows(sql) }, request) }));
}

const KEY = "notes/0199a000-0000-7000-8000-0000000000e1.md";
const NEEDLE = "555-0100";

async function historyKeys(store) {
  return (await store.list({ prefix: ".context/collaboration/" })).objects.map((entry) => entry.key);
}

/** Whether any history key in `store` still holds the needle, Yjs snapshots read as bytes. */
async function holdsNeedle(store) {
  for (const key of await historyKeys(store)) {
    const text = await (await store.get(key)).text();
    if (text.includes(NEEDLE)) return true;
    for (const match of text.matchAll(/"([A-Za-z0-9+/]{16,}={0,2})"/g)) if (Buffer.from(match[1], "base64").toString("latin1").includes(NEEDLE)) return true;
  }
  return false;
}

test("object home: the purge removes the history from the object and from the bucket's backup copy", { skip }, async () => {
  const bucket = sqlStore();
  const object = sqlStore();
  const routed = withWorkspaceRouting(bucket, { workspaceId: "ws", client: { bodies: object }, known: { home: "object", backfilledAt: 1 } });
  await routed.put(KEY, "# Call\n\nNotes.\n");
  const opened = await readDocument(routed, KEY);
  const said = await replaceText(routed, KEY, { expectedEtag: opened.etag, text: `# Call\n\nNotes.\nPhone ${NEEDLE}.\n` });
  await replaceText(routed, KEY, { expectedEtag: said.etag, text: "# Call\n\nNotes.\n" });
  // A kept version only the bucket holds, as an older document's would be.
  await bucket.put(`.context/collaboration/v1/revisions/${opened.documentId}/r-old.json`, JSON.stringify({ text: `Phone ${NEEDLE}` }));
  assert.ok((await holdsNeedle(bucket)) || (await holdsNeedle(object)), "the history holds the words before the purge");

  const result = await purgeHistory(routed, KEY);

  assert.equal(result.purged, true);
  assert.equal(await holdsNeedle(object), false);
  assert.equal(await holdsNeedle(bucket), false);
  assert.deepEqual((await historyKeys(bucket)).filter((key) => key.includes(opened.documentId)), []);
  assert.deepEqual((await historyKeys(object)).filter((key) => key.includes(opened.documentId)), []);
  assert.equal(await (await routed.get(KEY)).text(), "# Call\n\nNotes.\n");

  const fresh = await readDocument(routed, KEY);
  assert.notEqual(fresh.documentId, opened.documentId);
  const one = await replaceText(routed, KEY, { expectedEtag: fresh.etag, text: "# Call\n\nNotes.\nOne.\n" });
  const two = await replaceText(routed, KEY, { expectedEtag: fresh.etag, text: "# Call\n\nNotes.\nTwo.\n" });
  assert.ok(one.text.includes("One.") && two.text.includes("One.") && two.text.includes("Two."));
});
