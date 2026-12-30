// A folder page's notes through the gateway's front door, from the workspace object (`live/folderNotesRoute.js`).
//
// 2026-11-24 (owner, of the Areas page): "it takes like 3 seconds to load", then "we should just be able to talk
// directly to cloudflare". These cases send the request the app sends and check the answer is the folder's notes with
// their front matter, listed and parsed by the object, never naming a note the reader may not see, and that what the
// route does not serve is handed back to the control plane.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `canSee` dropped from `handleFolderNotes` → "the gateway judges the reader itself…" fails.
//  2. The home check dropped (`objectReader` replaced by the bare client) → "a workspace whose notes are not in its
//     object yet…" and "an object behind on a change…" fail.
//  3. The sealed check dropped → "a password-encrypted note is left out…" fails.
import { test } from "node:test";
import assert from "node:assert/strict";

import worker from "../src/index.js";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { personRows } from "../src/workspaceStore/personRows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { bindingRows } from "../src/workspaceStore/bindingRows.js";
import { workspaceMarks } from "../src/workspaceStore/marks.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { ACCESS_HOMES, objectToken } from "../src/workspaceStore/access.js";
import { sha256Hex } from "../src/controlPlane/index.js";
import { sealBinding } from "../src/workspaceStore/bindingSeal.js";
import { splitWorkspacePath } from "../src/workspacePath.js";
import { FOLDER_NOTES_PATH, handleFolderNotes } from "../src/live/folderNotesRoute.js";
import { PRE_PARSED_RULES, PrivacyOverrides } from "../src/privacy/engine.js";
import { renderEncryptedNote } from "../src/encryption/format.js";
import { createWorkerCtx } from "./workerCtx.mjs";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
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
}

/** Workspace objects by name, each answering as the real object's `serveWorkspaceStore` does, writes included. */
function namespace() {
  const objects = new Map();
  const ops = [];
  return {
    ops,
    idFromName: (name) => ({ name, toString: () => name }),
    get(id) {
      if (!objects.has(id.name)) {
        const sql = durableSql();
        const bodies = texObjects(sql);
        const store = {
          sql,
          objects: bodies,
          facts: workspaceFacts(sql, bodies),
          rows: workspaceRows(sql),
          person: personRows(sql),
          members: workspaceMembers(sql),
          binding: bindingRows(sql),
          marks: workspaceMarks(sql),
          mirror: mirrorOutbox(sql),
          transact: (fn) => fn(),
          flushMirror: async () => ({ done: true }),
          mirrorSoon: async () => {},
        };
        objects.set(id.name, {
          store,
          fetch: (request) => {
            ops.push(JSON.parse(decodeURIComponent(request.headers.get("x-tex-call") ?? "{}")).op);
            return serveWorkspaceStore(store, request);
          },
        });
      }
      return objects.get(id.name);
    },
  };
}

const SECRET = "gateway-secret-for-tests-only-0123456789";
const RULES = {
  etag: "m.1",
  accessVersion: 1,
  folders: [{ prefix: "areas", visibility: "team" }],
  notes: [{ path: "areas/secret.md", visibility: "private" }],
};

function answerFor(workspaceId, notesHome) {
  return {
    binding: { workspaceId, provider: "r2", endpoint: "https://s3.example-folders.test", bucket: `bucket-${workspaceId}`, accessKeyId: `key-${workspaceId}`, secretAccessKey: `secret-${workspaceId}`, capabilities: { conditionalWrite: true, conditionalCreate: true }, notesHome, notesBackfilledAt: 1, status: "active" },
    searchIndex: null,
    meaningIndex: null,
    encryptionKey: null,
    rotation: null,
    noteCap: null,
    managedEncryption: null,
    privacy: RULES,
    idLayout: "keys",
    features: {},
    keyed: true,
  };
}

const id = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;

/** One person's own workspace on its object: their session, access, sealed binding and notes, all there. */
async function workspace(ns, env, { pwid, user, slug, notes, notesHome = "object" }) {
  const token = objectToken("access", pwid, "a".repeat(43));
  const access = workspaceClient(env, pwid).access;
  await access.pin(user);
  await access.reach.put([{ workspaceId: pwid, slug, kind: "personal", role: "owner", groups: [], at: 1 }]);
  await access.connections.put([
    { grantId: `g-${pwid}`, clientId: "context-console", clientName: "Context", workspaceId: pwid, scopes: ["context:read", "context:write", "context:private"], tokenHash: await sha256Hex(token), refreshHash: await sha256Hex(`${token}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 1 },
  ]);
  await access.setHome(ACCESS_HOMES.OBJECT);
  const client = workspaceClient(env, pwid);
  await client.setHome("object");
  await client.setEncryption("none");
  await client.rules.put(RULES, "member");
  const object = ns.get(ns.idFromName(`workspace:${pwid}`));
  object.store.rows.pinWorkspace(pwid);
  const rows = [{ id: `d-areas-${pwid}`, path: "areas", kind: "folder", at: 1 }];
  let n = 0;
  for (const [path, text] of Object.entries(notes)) {
    n += 1;
    const noteId = id(n + (slug === "alice" ? 0 : 100));
    rows.push({ id: `f-${pwid}-${n}`, path, kind: "file", at: n + 1, storageKey: `notes/${noteId}.md`, noteId, etag: `e-${pwid}-${n}` });
    await object.store.objects.put(`notes/${noteId}.md`, text);
  }
  object.store.rows.put(rows);
  object.store.rows.putRules(RULES);
  object.store.members.put("members", [{ userId: user, personalWorkspaceId: pwid, role: "owner", groups: [], at: 1 }]);
  object.store.members.setHome("object");
  object.store.rows.markBackfilled(1);
  object.store.binding.put({ sealed: await sealBinding(answerFor(pwid, notesHome), { secret: SECRET, workspaceId: pwid }), at: Date.now(), epoch: object.store.binding.get().epoch });
  return { token, object, pwid, user, slug };
}

const ALICE_NOTES = {
  "areas/health.md": "---\nstatus: active\nmetric: weight\n---\n# Health\n\nStay well.\n",
  "areas/money.md": "---\nstatus: active\n---\n# Money\n",
  "areas/secret.md": "---\nstatus: hidden\n---\n# Secret\n\nNot for members.\n",
  "areas/health/sleep.md": "# Sleep\n",
  "areas/metrics.csv.md": "# not a sheet\n",
  "todo.md": "# Todo\n",
};

async function world() {
  const ns = namespace();
  const env = { WORKSPACE_STORE: ns, GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) };
  const alice = await workspace(ns, env, { pwid: "pAlice", user: "uAlice", slug: "alice", notes: ALICE_NOTES });
  return { ns, env, alice };
}

const ask = async (w, who, body, prefix = `/@${who.slug}`) => {
  const response = await worker.fetch(
    new Request(`https://gateway.test${prefix}${FOLDER_NOTES_PATH}`, {
      method: "POST",
      headers: { authorization: `Bearer ${who.token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    w.env,
    createWorkerCtx(),
  );
  return { status: response.status, body: await response.json() };
};

const paths = (answer) => answer.notes.map((note) => note.path).sort();

test("the route's address is never read as a workspace name", () => {
  assert.deepEqual(splitWorkspacePath(FOLDER_NOTES_PATH), { slug: null, path: FOLDER_NOTES_PATH });
});

test("a folder's notes come back with their front matter, listed and parsed by the object", { skip }, async () => {
  const w = await world();
  w.ns.ops.length = 0;
  const { status, body } = await ask(w, w.alice, { folder: "areas", subfolders: false });
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.kind, "folderNotes");
  assert.equal(body.available, true);
  assert.deepEqual(paths(body), ["areas/health.md", "areas/metrics.csv.md", "areas/money.md", "areas/secret.md"]);
  const health = body.notes.find((note) => note.path === "areas/health.md");
  assert.ok(health.noteId, "the displayed cell carries its stable identity");
  assert.ok(health.rawEtag, "the version of the displayed facts travels with the cell");
  const props = JSON.parse(health.props);
  assert.equal(props.properties.status, "active");
  assert.equal(props.heading, "Health");
  assert.equal(props.lede, "Stay well.");
  assert.deepEqual([body.cursor, body.missing], [null, []]);
  assert.ok(w.ns.ops.includes("ws.rows.manifest"), w.ns.ops.join(", "));
  assert.ok(w.ns.ops.includes("ws.facts"), w.ns.ops.join(", "));

  const deep = await ask(w, w.alice, { folder: "areas", subfolders: true });
  assert.ok(paths(deep.body).includes("areas/health/sleep.md"), "subfolders reach beneath");
  const root = await ask(w, w.alice, { folder: "", subfolders: false });
  assert.deepEqual(paths(root.body), ["todo.md"]);
});

test("the bare address (no workspace in it) answers the same folder", { skip }, async () => {
  const w = await world();
  const { status, body } = await ask(w, w.alice, { folder: "areas" }, "");
  assert.equal(status, 200);
  assert.ok(paths(body).includes("areas/money.md"));
});

test("a member is never told of a private note: not as a row, not as missing", { skip }, async () => {
  const w = await world();
  w.alice.object.store.members.put("members", [{ userId: w.alice.user, personalWorkspaceId: w.alice.pwid, role: "member", groups: [], at: 1 }]);
  await workspaceClient(w.env, w.alice.pwid).access.reach.put([{ workspaceId: w.alice.pwid, slug: "alice", kind: "personal", role: "member", groups: [], at: 1 }]);
  const { status, body } = await ask(w, w.alice, { folder: "areas", subfolders: true });
  assert.equal(status, 200, JSON.stringify(body));
  assert.ok(!JSON.stringify(body).includes("secret"), JSON.stringify(body));
  assert.ok(paths(body).includes("areas/money.md"));
});

test("one person's token never lists another person's workspace", { skip }, async () => {
  const w = await world();
  const bob = await workspace(w.ns, w.env, { pwid: "pBob", user: "uBob", slug: "bob", notes: { "areas/bobs.md": "# Bob\n" } });
  for (const prefix of ["/@alice", ""]) {
    const { status, body } = await ask(w, bob, { folder: "areas", subfolders: true }, prefix);
    const text = JSON.stringify(body);
    for (const path of Object.keys(ALICE_NOTES)) assert.ok(!text.includes(path), `${prefix}: ${path} named to Bob: ${status} ${text}`);
  }
  const own = await ask(w, bob, { folder: "areas" });
  assert.deepEqual(paths(own.body), ["areas/bobs.md"]);
});

test("a password-encrypted note is left out, as the control plane leaves it out", { skip }, async () => {
  const w = await world();
  const sealed = renderEncryptedNote({ v: 1, kdf: { name: "x" }, iv: "i", ciphertext: "c" });
  await w.alice.object.store.objects.put(`notes/${id(2)}.md`, sealed);
  const { body } = await ask(w, w.alice, { folder: "areas" });
  assert.ok(!paths(body).includes("areas/money.md"), JSON.stringify(body));
  assert.ok(!body.missing.includes("areas/money.md"));
});

test("abouts: every about.md beneath the folder, however deep, nothing else, and never one the reader may not see", { skip }, async () => {
  const w = await world();
  const deep = await workspace(w.ns, w.env, {
    pwid: "pCarol",
    user: "uCarol",
    slug: "carol",
    notes: {
      "areas/about.md": "---\nmetrics: Active people\n---\n",
      "areas/a/b/c/d/e/about.md": "---\nposition: lead\n---\n",
      "areas/a/b/c/log.md": "# Log\n",
      "areas/a/not-about.md": "# No\n",
      "other/about.md": "# Other\n",
    },
  });
  const { status, body } = await ask(w, deep, { folder: "areas", subfolders: true, abouts: true });
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(paths(body), ["areas/a/b/c/d/e/about.md", "areas/about.md"]);
  assert.equal(JSON.parse(body.notes.find((note) => note.path.includes("/e/")).props).properties.position, "lead");
  const other = await ask(w, w.alice, { folder: "areas", subfolders: true, abouts: true }, "/@carol");
  assert.ok(!JSON.stringify(other.body).includes("about.md"), "another person's areas named");
  for (const bad of [{ abouts: "yes", subfolders: true }, { abouts: true }, { abouts: true, subfolders: true, depth: 2 }]) {
    assert.equal((await ask(w, deep, { folder: "areas", ...bad })).status, 400, JSON.stringify(bad));
  }

  const { store, asked } = handlerStore([{ path: "areas/a/about.md" }, { path: "areas/a/mail.md" }, { path: "private/about.md" }]);
  const judged = await (await handleFolderNotes(request({ folder: "", subfolders: true, abouts: true }), store, TEAM)).json();
  assert.deepEqual(paths(judged), ["areas/a/about.md"]);
  assert.deepEqual(asked.facts, ["areas/a/about.md"], "facts were asked for a note that is not an answer");
});

test("a request that is not one is refused before anything is asked", { skip }, async () => {
  const w = await world();
  for (const body of [{ folder: ".context" }, { folder: "areas", extra: 1 }, { folder: 3 }, { folder: "areas", subfolders: "yes" }, { folder: "areas", cursor: 5 }]) {
    const answer = await ask(w, w.alice, body);
    assert.equal(answer.status, 400, JSON.stringify(body));
  }
});

/** The handler alone, over a store whose object answers `entries` for the listing and props for any note asked. */
function handlerStore(entries, { home = "object", rules = [{ prefix: "areas", vis: "team" }] } = {}) {
  const asked = { manifest: 0, facts: [] };
  const client = {
    rows: {
      manifest: async (fields) => {
        asked.manifest += 1;
        asked.depths = [...(asked.depths ?? []), fields?.depth ?? null];
        return { served: true, entries, cursor: null };
      },
    },
    facts: async ({ paths: named }) => {
      asked.facts.push(...named);
      return { served: true, props: named.map((path) => ({ path, version: "e", sealed: false, props: JSON.stringify({ properties: {}, heading: path }) })) };
    },
  };
  return {
    asked,
    store: {
      objectReading: { client, home, behind: false, scope: "team", names: [], workspaceId: "w1" },
      get: async (key) => (key === "privacy.md" ? { [PRE_PARSED_RULES]: { rules, overrides: new PrivacyOverrides() } } : null),
    },
  };
}

const request = (body) => new Request(`https://gateway.test${FOLDER_NOTES_PATH}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const TEAM = { scope: "team", scopes: ["context:read"], grantedGroups: new Set() };

test("the gateway judges the reader itself: a note its rules hold back is never answered, nor its facts asked", async () => {
  const { store, asked } = handlerStore([{ path: "areas/a.md" }, { path: "private/b.md" }, { path: "areas/.hidden/c.md" }]);
  const response = await handleFolderNotes(request({ folder: "", subfolders: true }), store, TEAM);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(paths(body), ["areas/a.md"]);
  assert.deepEqual(asked.facts, ["areas/a.md"], "facts were asked for a note this reader may not see");
});

test("a workspace whose notes are not in its object yet is handed to the control plane, its object never asked", async () => {
  for (const home of ["bucket", "dual", null]) {
    const { store, asked } = handlerStore([{ path: "areas/a.md" }], { home });
    const response = await handleFolderNotes(request({ folder: "areas" }), store, TEAM);
    assert.deepEqual([response.status, await response.json()], [409, { error: "not_object" }], String(home));
    assert.equal(asked.manifest, 0, String(home));
  }
});

test("an object behind on a change hands the page to the control plane", async () => {
  const { store } = handlerStore([]);
  store.objectReading.client.rows.manifest = async () => ({ behind: true });
  const response = await handleFolderNotes(request({ folder: "areas" }), store, TEAM);
  assert.equal(response.status, 409);
  const behind = handlerStore([]);
  behind.store.objectReading.behind = true;
  assert.equal((await handleFolderNotes(request({ folder: "areas" }), behind.store, TEAM)).status, 409);
});

test("a session without read access is refused before anything is asked", async () => {
  const { store, asked } = handlerStore([{ path: "areas/a.md" }]);
  const response = await handleFolderNotes(request({ folder: "areas" }), store, { scope: "team", scopes: [], grantedGroups: new Set() });
  assert.equal(response.status, 403);
  assert.equal(asked.manifest, 0);
});

test("a note the facts have not read is a gap the page admits to, never an empty note", async () => {
  const { store } = handlerStore([{ path: "areas/a.md" }, { path: "areas/b.md" }]);
  store.objectReading.client.facts = async () => ({ served: true, props: [{ path: "areas/a.md", version: "e", sealed: false, props: "{}" }] });
  const body = await (await handleFolderNotes(request({ folder: "areas" }), store, TEAM)).json();
  assert.deepEqual([paths(body), body.missing], [["areas/a.md"], ["areas/b.md"]]);
});

test("a long folder is answered a page at a time, the cursor the last note handed out", async () => {
  const entries = Array.from({ length: 2_005 }, (_, i) => ({ path: `areas/n${String(i).padStart(5, "0")}.md` }));
  const { store } = handlerStore(entries);
  const body = await (await handleFolderNotes(request({ folder: "areas" }), store, TEAM)).json();
  assert.equal(body.notes.length, 2_000);
  assert.equal(body.cursor, "areas/n01999.md");
});

// Gateway object overload (2026-12-09): this page ran beside every read-many, at 3,000 an hour at peak, each sending
// up to eight props asks of a hundred notes at once to one object. Where `CONTEXT_BATCH_READS` covers the workspace,
// a page asks as few times as the object takes, one ask at a time.
// Sabotage: make `propsAsking` ignore `store.batchReads` → this case fails (12 asks, 8 at once).
test("with batched reads on, a page's props are asked a thousand notes at a time, one ask in flight", async () => {
  const entries = Array.from({ length: 1_200 }, (_, i) => ({ path: `areas/n${String(i).padStart(5, "0")}.md` }));
  for (const [batchReads, asks, most] of [
    [true, 2, 1],
    [false, 12, 8],
  ]) {
    const { store } = handlerStore(entries);
    store.batchReads = batchReads;
    const facts = store.objectReading.client.facts;
    let calls = 0;
    let open = 0;
    let peak = 0;
    store.objectReading.client.facts = async (request) => {
      calls += 1;
      open += 1;
      peak = Math.max(peak, open);
      await new Promise((resolve) => setTimeout(resolve, 1));
      open -= 1;
      return await facts(request);
    };
    const body = await (await handleFolderNotes(request({ folder: "areas" }), store, TEAM)).json();
    assert.equal(body.notes.length, 1_200, String(batchReads));
    assert.deepEqual([calls, peak], [asks, most], String(batchReads));
  }
});

// Dev2, 2026-12-16: "loading a page shouldn't need to load any more data than is in that folder". A folder page asks
// for its levels (`depth`), and the object lists, judges and reads front matter for those alone.
// Sabotage: drop the `depth` branch of `inFolder` in the route → "a level listing…" fails (the deep notes come back).
test("a level listing answers the folder's levels and its subfolders' front notes, never the subtree", { skip }, async () => {
  const ns = namespace();
  const env = { WORKSPACE_STORE: ns, GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) };
  const notes = {
    "areas/b.md": "---\nstatus: active\n---\n# B\n",
    "areas/a/about.md": "---\nstatus: doing\n---\n# A\n",
    "areas/a/tasks/t1.md": "---\nstatus: todo\n---\n# T1\n",
    "areas/a/tasks/x/about.md": "# X\n",
    "areas/a/tasks/x/deep.md": "# Deep\n",
  };
  const w = { env, alice: await workspace(ns, env, { pwid: "pLevel", user: "uLevel", slug: "level", notes }) };
  const two = await ask(w, w.alice, { folder: "areas", depth: 2 });
  assert.equal(two.status, 200, JSON.stringify(two.body));
  assert.deepEqual(paths(two.body), ["areas/a/about.md", "areas/b.md"]);
  const three = await ask(w, w.alice, { folder: "areas", depth: 3 });
  assert.deepEqual(paths(three.body), ["areas/a/about.md", "areas/a/tasks/t1.md", "areas/a/tasks/x/about.md", "areas/b.md"]);
  const whole = await ask(w, w.alice, { folder: "areas", subfolders: true });
  assert.ok(paths(whole.body).includes("areas/a/tasks/x/deep.md"), "without depth the subtree is still answered");
  for (const depth of [0, 4, 1.5, "2"]) assert.equal((await ask(w, w.alice, { folder: "areas", depth })).status, 400, String(depth));
});

test("a folder without its subfolders asks the object for one level, never the subtree", async () => {
  const { store, asked } = handlerStore([{ path: "areas/a.md" }]);
  await handleFolderNotes(request({ folder: "areas", subfolders: false }), store, TEAM);
  await handleFolderNotes(request({ folder: "areas", subfolders: true }), store, TEAM);
  await handleFolderNotes(request({ folder: "areas", depth: 2 }), store, TEAM);
  assert.deepEqual(asked.depths, [1, null, 2]);
});

// Dev2, 2026-12-16: "I feel like should be able to just do one bulk read operation". A level listing carries its
// lifecycle sheets' words (kept in the files bucket, not the object), so a Projects row reads none of its own.
// Sabotage: drop `canSee` from the sheet filter → the private project's sheet comes back and this case fails.
test("a level listing carries its lifecycle sheets, judged as its notes are; a whole-subtree listing carries none", async () => {
  const entries = [
    { path: "areas/a/about.md" },
    { path: "areas/a/lifecycle.csv" },
    { path: "areas/b.lifecycle.csv" },
    { path: "areas/data.csv" },
    { path: "private/c/lifecycle.csv" },
    { path: "areas/a/deep/x/lifecycle.csv" },
  ];
  const { store } = handlerStore(entries);
  const words = { "areas/a/lifecycle.csv": "id,step\n1,brief\n", "areas/b.lifecycle.csv": "id,step\n1,build\n", "private/c/lifecycle.csv": "secret" };
  const privacyGet = store.get;
  const read = [];
  store.get = async (key) => {
    if (key === "privacy.md") return await privacyGet(key);
    read.push(key);
    return key in words ? { text: async () => words[key] } : null;
  };
  const level = await (await handleFolderNotes(request({ folder: "", depth: 3 }), store, TEAM)).json();
  assert.deepEqual(level.sheets.map((sheet) => sheet.path).sort(), ["areas/a/lifecycle.csv", "areas/b.lifecycle.csv"]);
  assert.ok(level.sheets.every((sheet) => typeof sheet.text === "string" && sheet.unread === undefined));
  assert.equal(level.sheets.find((sheet) => sheet.path === "areas/b.lifecycle.csv").text, words["areas/b.lifecycle.csv"]);
  assert.ok(!read.includes("private/c/lifecycle.csv"), "a sheet this reader may not see was read");
  const whole = await (await handleFolderNotes(request({ folder: "", subfolders: true }), store, TEAM)).json();
  assert.equal(whole.sheets, undefined);
});

// Dev, 2026-12-21: "consolidate all the calls into a unified folderPageDataFetch call … by default we should grab the
// about and index frontmatter … up to 2 levels deep". A listing of N folders asks their parent once for their front
// notes (`fronts`), and their about words come in the same answer (`words`), so the app makes one call, not 2N.
// Sabotage, confirmed: drop the `fronts` filter → "fronts keeps only…" fails (b.md comes back); drop `canSee` from the
// visible filter → "the gateway judges the reader itself…" fails; the object's own listing still holds the member case.
test("fronts keeps only the front notes of the folder and its subfolders, and words carries each about's text", { skip }, async () => {
  const ns = namespace();
  const env = { WORKSPACE_STORE: ns, GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) };
  const notes = {
    "areas/b.md": "# B\n",
    "areas/about.md": "# Areas\n\nEverything ongoing.\n",
    "areas/a/about.md": "---\nstatus: doing\n---\n# A\n\nThe A area.\n",
    "areas/a/index.md": "# A index\n",
    "areas/a/tasks.md": "# Tasks\n",
    "areas/c/about.md": "# C\n\nThe C area.\n",
  };
  const w = { env, alice: await workspace(ns, env, { pwid: "pFronts", user: "uFronts", slug: "fronts", notes }) };
  const { status, body } = await ask(w, w.alice, { folder: "areas", depth: 1, fronts: true, words: true });
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(paths(body), ["areas/a/about.md", "areas/a/index.md", "areas/about.md", "areas/c/about.md"]);
  const text = (path) => body.notes.find((note) => note.path === path)?.text;
  assert.equal(text("areas/a/about.md"), notes["areas/a/about.md"]);
  assert.equal(text("areas/c/about.md"), notes["areas/c/about.md"]);
  assert.equal(text("areas/about.md"), notes["areas/about.md"]);
  assert.equal(text("areas/a/index.md"), undefined, "only an about carries its words");
  assert.equal(JSON.parse(body.notes.find((note) => note.path === "areas/a/about.md").props).properties.status, "doing");

  const plain = await ask(w, w.alice, { folder: "areas", depth: 1 });
  assert.ok(paths(plain.body).includes("areas/b.md"), "without fronts the folder's own notes still come back");
  assert.ok(plain.body.notes.every((note) => note.text === undefined), "without words no text is sent");

  for (const bad of [{ fronts: true }, { words: true }, { depth: 1, fronts: "yes" }, { depth: 1, words: 1 }]) {
    assert.equal((await ask(w, w.alice, { folder: "areas", ...bad })).status, 400, JSON.stringify(bad));
  }
});

// @supa's Projects page, 2026-12-23: its 50-odd abouts were asked for in one call, the object takes fifty, and every
// about was then read on its own. Sabotage, confirmed: send every path in one call → the refusal is logged and this fails.
test("the words of more abouts than one object call takes are read in several calls, never refused", { skip }, async (t) => {
  const ns = namespace();
  const env = { WORKSPACE_STORE: ns, GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40), CONTEXT_BATCH_READS: "on" };
  const notes = Object.fromEntries(Array.from({ length: 60 }, (_, at) => [`areas/a${at}/about.md`, `# A${at}\n\nArea ${at}.\n`]));
  const w = { env, alice: await workspace(ns, env, { pwid: "pManyWords", user: "uManyWords", slug: "manywords", notes }) };
  const logged = [];
  t.mock.method(console, "log", (line) => logged.push(String(line)));
  const { status, body } = await ask(w, w.alice, { folder: "areas", depth: 1, words: true });
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.notes.length, 60);
  for (const note of body.notes) assert.equal(note.text, notes[note.path], note.path);
  assert.ok(!logged.some((line) => line.includes("read_many_not_served")), logged.filter((line) => line.includes("not_served")).join("\n"));
});

test("words never carries an about the reader may not see", { skip }, async () => {
  const ns = namespace();
  const env = { WORKSPACE_STORE: ns, GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) };
  const notes = { "areas/money.md": "# Money\n", "areas/secret.md": "# Secret\n\nNot for members.\n", "areas/open/about.md": "# Open\n\nFor all.\n" };
  const w = { env, alice: await workspace(ns, env, { pwid: "pWords", user: "uWords", slug: "words", notes }) };
  w.alice.object.store.members.put("members", [{ userId: w.alice.user, personalWorkspaceId: w.alice.pwid, role: "member", groups: [], at: 1 }]);
  await workspaceClient(env, w.alice.pwid).access.reach.put([{ workspaceId: w.alice.pwid, slug: "words", kind: "personal", role: "member", groups: [], at: 1 }]);
  const { status, body } = await ask(w, w.alice, { folder: "areas", depth: 1, words: true });
  assert.equal(status, 200, JSON.stringify(body));
  assert.ok(!JSON.stringify(body).includes("Not for members"), JSON.stringify(body));
  assert.ok(!paths(body).includes("areas/secret.md"), "a note held back from a member was listed");
  assert.equal(body.notes.find((note) => note.path === "areas/open/about.md")?.text, notes["areas/open/about.md"]);
});

// Dev2, 2026-12-26, of the Projects page: "reads from the table?". It opened every project's lifecycle sheet, again on
// every change, though the project index had already told the page of each. Sabotage, confirmed: `held` not left out of
// what is read; the answer's paths taken without comparing them with the listing; a failed ask not read as "none".
test("with `indexed`, a sheet the project index holds is named and its file is not opened; any other is read as before", async () => {
  const entries = [{ path: "areas/a/about.md" }, { path: "areas/a/lifecycle.csv" }, { path: "areas/b.lifecycle.csv" }, { path: "private/c/lifecycle.csv" }];
  const { store } = handlerStore(entries);
  const { client } = store.objectReading;
  const props = client.facts;
  let answer = async () => ({ served: true, held: [{ path: "areas/a/lifecycle.csv", etag: "a2" }, { path: "private/c/lifecycle.csv", etag: "c1" }] });
  const asks = [];
  client.facts = async (fields) => (fields.ask === "projectSheetsHeld" ? (asks.push(fields), await answer()) : await props(fields));
  const privacyGet = store.get;
  let read = [];
  store.get = async (key) => {
    if (key === "privacy.md") return await privacyGet(key);
    read.push(key);
    return { text: async () => `id,step\n1,${key}\n` };
  };
  const listing = async (body) => {
    read = [];
    return (await (await handleFolderNotes(request({ folder: "", depth: 3, ...body }), store, TEAM, "serve")).json()).sheets;
  };
  const asked = await listing({ indexed: true });
  assert.deepEqual(asked, [{ path: "areas/b.lifecycle.csv", text: "id,step\n1,areas/b.lifecycle.csv\n" }, { path: "areas/a/lifecycle.csv", indexed: true, etag: "a2" }]);
  assert.deepEqual(read, ["areas/b.lifecycle.csv"]);
  assert.deepEqual([asks[0].paths, asks[0].folder, asks[0].index, asks[0].scope], [["areas/a/lifecycle.csv", "areas/b.lifecycle.csv"], "", "serve", "team"]);

  const whole = await listing({});
  assert.equal(asks.length, 1, "asked for nobody who did not say so");
  assert.ok(whole.every((sheet) => typeof sheet.text === "string"));
  for (const says of [async () => ({ served: false }), async () => null, async () => ({ served: true, behind: true, held: [{ path: "areas/a/lifecycle.csv", etag: "a2" }] }), async () => ({ served: true, held: ["areas/a/lifecycle.csv", { path: "areas/a/lifecycle.csv" }] }), () => Promise.reject(new Error("busy"))]) {
    answer = says;
    assert.deepEqual(await listing({ indexed: true }), whole);
  }
  for (const bad of [{ folder: "areas", indexed: true }, { folder: "areas", depth: 1, indexed: "yes" }]) assert.equal((await handleFolderNotes(request(bad), store, TEAM)).status, 400);
});

test("a project with more properties than the cache holds does not strand the folder on retry", { skip }, async () => {
  const w = await world();
  const store = w.alice.object.store;
  const listing = { folder: "areas", depth: 1, subfolders: true, words: true, indexed: true };
  const path = "areas/health.md";
  const large = "x".repeat(33000);
  await store.objects.put(`notes/${id(1)}.md`, `---\nid: DEMO-1\nstatus: active\ndetails: ${large}\n---\n# Health\n`);
  for (let i = 0; i < 2; i++) {
    const { status, body } = await ask(w, w.alice, listing);
    assert.equal(status, 200);
    assert.deepEqual(body.missing, []);
    const row = body.notes.find(n => n.path === path);
    assert.equal(row.noteId, id(1));
    assert.ok(row.rawEtag);
    assert.equal(JSON.parse(row.props).properties.details.length, large.length);
  }
  await store.objects.put(`notes/${id(1)}.md`, "# Updated\n");
  const { body } = await ask(w, w.alice, listing);
  assert.equal(JSON.parse(body.notes.find(n => n.path === path).props).heading, "Updated");
});
