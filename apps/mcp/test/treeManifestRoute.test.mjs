// The file panel's whole tree through the gateway (`live/treeManifestRoute.js`), from the workspace object
// (`workspaceStore/manifest.js` `treePage`, held to the control plane's `syncManifest` by
// `apps/convex/__tests__/workspaceObjectTree.test.ts`). These cases hold the gateway's own half: it judges every name
// again with the rules it holds, takes its reader from the session alone, and hands back to the control plane
// whatever the object does not answer.
//
// Sabotage (each run alone, reverted): the gateway's `canSee` removed fails "an entry the object should not have
// named is dropped"; its `folderVisibleAtScope` removed fails "a folder the object should not have named is dropped";
// the home check in `objectReader` bypassed fails "a workspace whose notes are not in its object yet".
import { test } from "node:test";
import assert from "node:assert/strict";

import { PRE_PARSED_RULES, PrivacyOverrides } from "../src/privacy/engine.js";
import { handleTreeManifest, TREE_MANIFEST_PATH } from "../src/live/treeManifestRoute.js";

const entry = (path, visibility = "team") => ({ path, etag: `e-${path}`, size: 3, updatedAt: 7, noteId: `n-${path}`, visibility, inherited: visibility, exception: false, readOnly: false });

function handlerStore(page, { home = "object", rules = [{ prefix: "areas", vis: "team" }] } = {}) {
  const asked = [];
  const client = {
    rows: {
      tree: async (fields) => {
        asked.push(fields);
        return page;
      },
    },
  };
  return {
    asked,
    store: {
      objectReading: { client, home, behind: false, scope: "team", names: [], workspaceId: "w1", userId: "u1" },
      get: async (key) => (key === "privacy.md" ? { [PRE_PARSED_RULES]: { rules, overrides: new PrivacyOverrides() } } : null),
    },
  };
}

const request = (body, method = "POST") =>
  new Request(`https://gateway.test${TREE_MANIFEST_PATH}`, { method, headers: { "content-type": "application/json" }, ...(method === "POST" ? { body: JSON.stringify(body) } : {}) });
const TEAM = { scope: "team", scopes: ["context:read"], grantedGroups: new Set() };

const served = (entries, folders = [{ path: "", visibility: "private" }], cursor = null) => ({ served: true, entries, folders, cursor, truncated: false, manifestUsable: true });

test("a page is the control plane's manifest shape: entries with what the tree draws, folders, a cursor", async () => {
  const { store, asked } = handlerStore(served([entry("areas/a.md")], [{ path: "", visibility: "private" }, { path: "areas", visibility: "team" }], "areas/a.md"));
  const response = await handleTreeManifest(request({}), store, TEAM);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    entries: [entry("areas/a.md")],
    folders: [{ path: "", visibility: "private" }, { path: "areas", visibility: "team" }],
    cursor: "areas/a.md",
    truncated: false,
    manifestUsable: true,
    source: "object",
  });
  // The reader is the session's, judged in the object: scope and names from the session, never from the body.
  assert.equal(asked.length, 1);
  assert.equal(asked[0].scope, "team");
  assert.equal(asked[0].audience, "member");
});

test("the cursor is passed on, and the body takes nothing else", async () => {
  const { store, asked } = handlerStore(served([]));
  assert.equal((await handleTreeManifest(request({ cursor: "areas/a.md" }), store, TEAM)).status, 200);
  assert.equal(asked[0].cursor, "areas/a.md");
  for (const body of [{ scope: "private" }, { cursor: "a", groups: ["@x"] }, { cursor: 5 }, { cursor: "" }, { cursor: "a\0b" }, { cursor: "a".repeat(1025) }]) {
    const again = handlerStore(served([]));
    assert.equal((await handleTreeManifest(request(body), again.store, TEAM)).status, 400, JSON.stringify(body).slice(0, 40));
    assert.equal(again.asked.length, 0);
  }
  assert.equal((await handleTreeManifest(request(null, "GET"), store, TEAM)).status, 405);
});

test("an entry the object should not have named is dropped by the gateway's own rules", async () => {
  const { store } = handlerStore(served([entry("areas/a.md"), entry("private/b.md", "private"), entry(".context/c.json"), entry("privacy.md")]));
  const body = await (await handleTreeManifest(request({}), store, TEAM)).json();
  assert.deepEqual(body.entries.map((each) => each.path), ["areas/a.md"]);
});

test("a folder the object should not have named is dropped by the gateway's own rules", async () => {
  const { store } = handlerStore(served([], [{ path: "", visibility: "private" }, { path: "areas", visibility: "team" }, { path: "private", visibility: "private" }, { path: ".context", visibility: "private" }]));
  const body = await (await handleTreeManifest(request({}), store, TEAM)).json();
  assert.deepEqual(body.folders.map((each) => each.path), ["", "areas"]);
});

test("a workspace whose notes are not in its object yet is handed to the control plane, its object never asked", async () => {
  for (const home of ["bucket", "dual", null]) {
    const { store, asked } = handlerStore(served([entry("areas/a.md")]), { home });
    assert.equal((await handleTreeManifest(request({}), store, TEAM)).status, 409);
    assert.equal(asked.length, 0);
  }
});

test("an object behind on a change, or one that does not serve the page, hands it to the control plane", async () => {
  for (const page of [{ behind: true }, { served: false }, { served: true, entries: [] }, { served: true, entries: [], folders: [], cursor: 3 }]) {
    const { store } = handlerStore(page);
    assert.equal((await handleTreeManifest(request({}), store, TEAM)).status, 409, JSON.stringify(page));
  }
  const behind = handlerStore(served([]));
  behind.store.objectReading.behind = true;
  assert.equal((await handleTreeManifest(request({}), behind.store, TEAM)).status, 409);
  assert.equal(behind.asked.length, 0);
});

test("an object that fails, or rules the gateway cannot read, answer unavailable rather than an empty tree", async () => {
  const failing = handlerStore(served([]));
  failing.store.objectReading.client.rows.tree = async () => {
    throw new Error("overloaded");
  };
  assert.equal((await handleTreeManifest(request({}), failing.store, TEAM)).status, 503);
  const noRules = handlerStore(served([entry("areas/a.md")]));
  noRules.store.get = async () => null;
  assert.equal((await handleTreeManifest(request({}), noRules.store, TEAM)).status, 503);
});

test("a session without read access is refused before anything is asked", async () => {
  const { store, asked } = handlerStore(served([entry("areas/a.md")]));
  assert.equal((await handleTreeManifest(request({}), store, { scope: "team", scopes: [], grantedGroups: new Set() })).status, 403);
  assert.equal(asked.length, 0);
});
