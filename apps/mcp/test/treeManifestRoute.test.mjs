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

// What changed since a marker (flag `mcp.tree-changes`, SUPA-203). The object's half is `treeChanges.test.mjs`.
//
// Sabotage (each run alone, reverted): `agreed` always true fails "a changed name the gateway refuses gives the whole
// list"; the flag not read fails "turned off, nobody is given a marker"; `refused` not counted fails "a refused name on
// any page of a whole list takes the marker with it"; the reason sent on fails "why a whole list is wanted is logged".
const ON = { ...TEAM, flags: ["mcp.tree-changes"] };
const MARK = "object:0123456789abcdef0123";
const NEXT = "object:abcdef01234567890123";
const changed = (over = {}) => ({ served: true, changes: true, entries: [entry("areas/a.md")], gone: ["areas/b.md"], folders: [{ path: "areas/new", visibility: "team" }], goneFolders: ["areas/old"], marker: NEXT, manifestUsable: true, ...over });
const askedSince = async (page, session = ON, body = { since: MARK }) => {
  const made = handlerStore(page);
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(JSON.parse(line));
  try {
    const response = await handleTreeManifest(request(body), made.store, session);
    return { status: response.status, body: await response.json(), asked: made.asked, lines };
  } finally {
    console.log = log;
  }
};

test("what changed is handed on in the app's own words, asked with the marker for the session's reader", async () => {
  const { status, body, asked, lines } = await askedSince(changed());
  assert.equal(status, 200);
  assert.deepEqual(body, {
    changes: true,
    entries: [entry("areas/a.md")],
    gone: ["areas/b.md"],
    folders: [{ path: "areas/new", visibility: "team" }],
    goneFolders: ["areas/old"],
    marker: NEXT,
    manifestUsable: true,
    source: "object",
  });
  assert.deepEqual([asked[0].since, asked[0].mark, asked[0].scope, asked[0].userId], [MARK, undefined, "team", "u1"]);
  assert.deepEqual(lines, [{ event: "tree_answer", answer: "changes", reason: null, workspaceId: "w1", files: 1, gone: 1, folders: 2 }]);
});

test("a changed name the gateway refuses gives the whole list, whichever list it is in, and names nothing", async () => {
  const hidden = "private/b.md";
  for (const over of [
    { entries: [entry("areas/a.md"), entry(hidden, "private")] },
    { gone: [hidden] },
    { folders: [{ path: "private", visibility: "private" }] },
    { goneFolders: ["private"] },
    { entries: [{ path: "areas/a.md" }] },
  ]) {
    const { status, body, lines } = await askedSince(changed(over));
    assert.equal(status, 200);
    assert.deepEqual(body, { full: true, source: "object" }, JSON.stringify(over));
    assert.equal(lines.at(-1).reason, "disagree");
  }
});

test("why a whole list is wanted is logged and never sent", async () => {
  const cases = [
    [{ served: true, full: "rules" }, "rules"],
    [{ served: false }, "not_served"],
    [{ behind: true, ...changed() }, "behind"],
    // An object from before this question answers with the first page of a whole list.
    [served([entry("areas/a.md")]), "old_object"],
    [changed({ marker: "nodes:0123456789abcdef0123" }), "malformed"],
    [changed({ gone: undefined }), "malformed"],
  ];
  for (const [page, reason] of cases) {
    const { status, body, lines } = await askedSince(page);
    assert.deepEqual([status, body], [200, { full: true, source: "object" }], reason);
    assert.equal(lines.at(-1).reason, reason);
  }
});

test("a whole list's first page is asked for a marker and hands it on; a later page is not", async () => {
  const first = await askedSince({ ...served([entry("areas/a.md")]), marker: MARK }, ON, {});
  assert.equal(first.asked[0].mark, true);
  assert.equal(first.body.marker, MARK);
  assert.equal(first.body.unsure, undefined);
  const later = await askedSince({ ...served([entry("areas/a.md")]), marker: MARK }, ON, { cursor: "areas/0.md" });
  assert.equal(later.asked[0].mark, undefined);
  assert.equal(later.body.marker, undefined);
});

test("a refused name on any page of a whole list takes the marker with it", async () => {
  for (const page of [served([entry("private/b.md", "private")]), served([], [{ path: "private", visibility: "private" }])]) {
    const first = await askedSince({ ...page, marker: MARK }, ON, {});
    assert.deepEqual([first.body.marker, first.body.unsure], [undefined, true]);
    const later = await askedSince(page, ON, { cursor: "areas/0.md" });
    assert.equal(later.body.unsure, true);
  }
});

test("turned off, nobody is given a marker, and an app holding one is told to take the whole list", async () => {
  const first = await askedSince({ ...served([entry("areas/a.md")]), marker: MARK }, TEAM, {});
  assert.deepEqual([first.asked[0].mark, first.body.marker], [undefined, undefined]);
  const since = await askedSince(changed(), TEAM);
  assert.deepEqual([since.status, since.body, since.asked.length], [200, { full: true, source: "object" }, 0]);
  assert.equal(since.lines.at(-1).reason, "flag_off");
});

test("a marker of another kind, or beside a cursor, is refused; a failing object is unavailable, not a whole list", async () => {
  for (const body of [{ since: "nodes:0123456789abcdef0123" }, { since: "object:short" }, { since: 5 }, { since: "" }, { since: MARK, cursor: "a" }]) {
    const { status, asked } = await askedSince(changed(), ON, body);
    assert.deepEqual([status, asked.length], [400, 0], JSON.stringify(body));
  }
  const failing = handlerStore(changed());
  failing.store.objectReading.client.rows.tree = async () => {
    throw new Error("overloaded");
  };
  assert.equal((await handleTreeManifest(request({ since: MARK }), failing.store, ON)).status, 503);
});
