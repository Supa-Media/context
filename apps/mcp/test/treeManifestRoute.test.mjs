// The file panel's whole tree through the gateway (`live/treeManifestRoute.js`), from the workspace object
// (`workspaceStore/manifest.js` `treePage`, held to the control plane's `syncManifest` by
// `apps/convex/__tests__/workspaceObjectTree.test.ts`). These cases hold the gateway's own half: it judges every name
// again with the rules it holds, takes its reader from the session alone, and says 503 to whatever the object does not
// answer: nothing else lists a workspace (SUPA-93).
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

test("a workspace whose notes are not in its object yet is unavailable, its object never asked", async () => {
  for (const home of ["bucket", "dual", null]) {
    const { store, asked } = handlerStore(served([entry("areas/a.md")]), { home });
    assert.equal((await handleTreeManifest(request({}), store, TEAM)).status, 503);
    assert.equal(asked.length, 0);
  }
});

test("an object behind on a change, or one that does not serve the page, is unavailable, never an empty tree", async () => {
  for (const page of [{ behind: true }, { served: false }, { served: true, entries: [] }, { served: true, entries: [], folders: [], cursor: 3 }]) {
    const { store } = handlerStore(page);
    assert.equal((await handleTreeManifest(request({}), store, TEAM)).status, 503, JSON.stringify(page));
  }
  const behind = handlerStore(served([]));
  behind.store.objectReading.behind = true;
  assert.equal((await handleTreeManifest(request({}), behind.store, TEAM)).status, 503);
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

// What changed since a marker (SUPA-203). The object's half is `treeChanges.test.mjs`.
//
// Sabotage (each run alone, reverted): `agreed` always true fails "a changed name the gateway refuses gives the whole
// list"; `refused` not counted fails "a refused name on
// any page of a whole list takes the marker with it"; the reason sent on fails "why a whole list is wanted is logged".
const MARK = "object:0123456789abcdef0123";
const NEXT = "object:abcdef01234567890123";
const changed = (over = {}) => ({ served: true, changes: true, entries: [entry("areas/a.md")], gone: ["areas/b.md"], folders: [{ path: "areas/new", visibility: "team" }], goneFolders: ["areas/old"], marker: NEXT, manifestUsable: true, ...over });
const askedSince = async (page, session = TEAM, body = { since: MARK }) => {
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
  const first = await askedSince({ ...served([entry("areas/a.md")]), marker: MARK }, TEAM, {});
  assert.equal(first.asked[0].mark, true);
  assert.equal(first.body.marker, MARK);
  assert.equal(first.body.unsure, undefined);
  const later = await askedSince({ ...served([entry("areas/a.md")]), marker: MARK }, TEAM, { cursor: "areas/0.md" });
  assert.equal(later.asked[0].mark, undefined);
  assert.equal(later.body.marker, undefined);
});

test("a refused name on any page of a whole list takes the marker with it", async () => {
  for (const page of [served([entry("private/b.md", "private")]), served([], [{ path: "private", visibility: "private" }])]) {
    const first = await askedSince({ ...page, marker: MARK }, TEAM, {});
    assert.deepEqual([first.body.marker, first.body.unsure], [undefined, true]);
    const later = await askedSince(page, TEAM, { cursor: "areas/0.md" });
    assert.equal(later.body.unsure, true);
  }
});

test("a marker of another kind, or beside a cursor, is refused; a failing object is unavailable, not a whole list", async () => {
  for (const body of [{ since: "nodes:0123456789abcdef0123" }, { since: "object:short" }, { since: 5 }, { since: "" }, { since: MARK, cursor: "a" }]) {
    const { status, asked } = await askedSince(changed(), TEAM, body);
    assert.deepEqual([status, asked.length], [400, 0], JSON.stringify(body));
  }
  const failing = handlerStore(changed());
  failing.store.objectReading.client.rows.tree = async () => {
    throw new Error("overloaded");
  };
  assert.equal((await handleTreeManifest(request({ since: MARK }), failing.store, TEAM)).status, 503);
});

test("one folder on the app tree transport uses the authenticated reader, never a supplied identity", async () => {
  const listing = { path: "areas", entries: [{ ...entry("areas/a.md"), name: "a.md", kind: "file" }],
    folderDefault: "team", manifestUsable: true, truncated: false };
  const { store, asked } = handlerStore({ served: true, listing });
  const ask = (fields = {}) => handleTreeManifest(request({ folder: "areas", ...fields }), store, TEAM);
  for (const extra of [{ userId: "other" }, { scope: "private" }, { cursor: "x" }, { folder: "../x" }]) {
    assert.equal((await ask(extra)).status, 400);
  }
  assert.deepEqual(asked, []);
  assert.deepEqual(await (await ask()).json(), { kind: "listing", ...listing });
  assert.equal(asked[0].userId, "u1");
  assert.equal(asked[0].folder, "areas");
  listing.entries.push({ ...entry("private/secret.md"), name: "secret.md", kind: "file" });
  const refused = await ask();
  assert.equal(refused.status, 503);
  assert.doesNotMatch(await refused.text(), /secret/);
  const root = handlerStore({ served: true, listing: { ...listing, path: "", entries: [{ ...entry("secret.md"), name: "secret.md", kind: "file" }] } });
  const stale = await handleTreeManifest(request({ folder: "" }), root.store, TEAM);
  assert.equal(stale.status, 403);
  assert.doesNotMatch(await stale.text(), /secret/);
  store.objectReading.behind = true;
  assert.equal((await ask()).status, 503);
  store.objectReading.behind = false;
  store.objectReading.seatRun = true;
  assert.equal((await ask()).status, 403);
  assert.equal(asked.length, 2);
});

// A reader of the pinned workspace who is no member of it. Its own rules, a guest's, are the ones held here.
test("one folder answers a guest by the guest's rules, and never a group chat", async () => {
  const listing = { path: "areas", entries: [{ ...entry("areas/a.md"), name: "a.md", kind: "file" }], folderDefault: "team", manifestUsable: true, truncated: false };
  const { store, asked } = handlerStore({ served: true, listing });
  store.objectReading.names = ["@#reads-as-guest"];
  const ask = () => handleTreeManifest(request({ folder: "areas" }), store, TEAM);
  assert.deepEqual(await (await ask()).json(), { kind: "listing", ...listing });
  assert.equal(asked[0].audience, "guest");
  listing.entries.push({ ...entry("areas/secret.md"), name: "secret.md", kind: "file" });
  store.get = async () => ({ [PRE_PARSED_RULES]: { rules: [{ prefix: "areas", vis: "team" }], overrides: new PrivacyOverrides([["areas/secret.md", "private"]]) } });
  assert.equal((await ask()).status, 403, "a name the gateway's rules hold back is refused, whatever the object said");
  store.objectReading.names = ["@#reads-as-chat"];
  store.objectReading.chatNames = [];
  assert.equal((await ask()).status, 403);
  assert.equal(asked.length, 2);
});

test("a built-in folder asked for by its default name is answered as the folder doing that job, if this reader may see it", async () => {
  const listing = { path: "1-areas", entries: [{ ...entry("1-areas/a.md"), name: "a.md", kind: "file" }], folderDefault: "team", manifestUsable: true, truncated: false };
  const ask = async (page, vis) => await handleTreeManifest(request({ folder: "areas" }), handlerStore(page, { rules: [{ prefix: "1-areas", vis }] }).store, TEAM);
  const carried = await ask({ served: true, listing, carriedFrom: "areas" }, "team");
  assert.deepEqual(await carried.json(), { kind: "listing", ...listing, carriedFrom: "areas" });
  for (const [page, vis] of [[{ served: true, listing, carriedFrom: "areas" }, "private"], [{ served: true, listing }, "team"], [{ served: true, listing, carriedFrom: "other" }, "team"]]) {
    const refused = await ask(page, vis);
    assert.equal(refused.status, 503);
    assert.doesNotMatch(await refused.text(), /1-areas/);
  }
});

test("one folder rejects stale answers and distinguishes a removed member from an object that cannot answer", async () => {
  for (const [page, status] of [[{ served: false, denied: true }, 403], [{ served: false }, 503],
      [{ served: true, behind: true }, 503], [served([]), 503],
      [{}, 503], [{ error: "failed" }, 503], [{ served: false, error: "failed" }, 503],
      [{ served: true, listing: null }, 503], [{ served: true }, 503]]) {
    const { store } = handlerStore(page);
    assert.equal((await handleTreeManifest(request({ folder: "" }), store, TEAM)).status, status);
  }
});

test("a hidden folder looks exactly like an absent sibling under a visible parent", async () => {
  const rules = [{ prefix: "areas", vis: "team" }, { prefix: "areas/hidden", vis: "private" }];
  for (const name of ["hidden", "absent"]) {
    const folder = "areas/" + name;
    const expected = { path: folder, folderDefault: "team", entries: [], truncated: false, manifestUsable: true };
    const listing = name === "hidden" ? { ...expected, truncated: true, folderDefault: "private", role: "archive" } : expected;
    const { store } = handlerStore({ served: true, listing }, { rules });
    const response = await handleTreeManifest(request({ folder }), store, TEAM);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), JSON.stringify({ kind: "listing", ...expected }));
  }
});

test("links ask for note names only, archives include sheets and keep the tree cursor", async () => {
  const cursor = "areas/data.csv";
  const { store, asked } = handlerStore(served([entry("areas/a.md"), entry(cursor)], [], cursor));
  for (const paths of ["notes", "notesAndSheets"]) {
    const response = await handleTreeManifest(request({ paths }), store, TEAM);
    assert.deepEqual(await response.json(), {
      kind: "notePaths", paths: paths === "notes" ? ["areas/a.md"] : ["areas/a.md", cursor], cursor,
    });
  }
  assert.equal(asked[0].mark, undefined);
  for (const body of [{ paths: true }, { paths: "notes", since: null }, { paths: "notes", scope: "private" }]) {
    assert.equal((await handleTreeManifest(request(body), store, TEAM)).status, 400);
  }
  assert.equal(asked.length, 2);
});

test("a privacy disagreement or incomplete page gives no paths and no cursor", async () => {
  const page = served([entry("areas/a.md")]);
  for (const partial of [
    served([entry("private/secret.md", "private")]), { ...page, cursor: "private/secret.md" },
    { ...page, truncated: true }, { ...page, manifestUsable: false },
  ]) {
    const { store } = handlerStore(partial);
    const response = await handleTreeManifest(request({ paths: "notesAndSheets" }), store, TEAM);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "unavailable" });
  }
});

test("note names are unavailable, never handed to another reader, for a workspace not on its object or behind", async () => {
  for (const home of ["bucket", "dual", null, "object"]) {
    for (const behind of [false, true]) {
      const { store } = handlerStore(served([]), { home });
      store.objectReading.behind = behind;
      const response = await handleTreeManifest(request({ paths: "notes" }), store, TEAM);
      assert.equal(response.status, home === "object" && !behind ? 200 : 503, `${home} ${behind}`);
    }
  }
});
