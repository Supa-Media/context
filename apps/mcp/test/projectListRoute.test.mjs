// The Projects List's projects from anywhere, through the gateway's front door (`live/projectListRoute.js`; Dev,
// 2026-12-07, part 4 of SUPA-182: the id is what makes a project, wherever it sits).
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `canSee` dropped from `handleProjectList` → "the gateway judges the reader itself…" fails.
//  2. `own(id)` dropped from `projectList` (`packages/projects/object/projectIdFacts.js`) → "an id'd note in an area…" lists
//     `areas/ticket.md` and fails.
//  3. Numbering on a list open fails "opening Projects never gives a project an id".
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
import { PROJECT_LIST_PATH, handleProjectList } from "../src/live/projectListRoute.js";
import { PRE_PARSED_RULES, PrivacyOverrides } from "../src/privacy/engine.js";
import { renderEncryptedNote } from "../src/encryption/format.js";
import { splitWorkspacePath } from "../src/workspacePath.js";
import { projectsOnFile } from "./helpers/projectsOn.mjs";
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
async function workspace(ns, env, { pwid, user, slug, notes, notesHome = "object", extraFolders = [] }) {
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
  const rows = [{ id: `d-areas-${pwid}`, path: "areas", kind: "folder", at: 1 }, ...extraFolders.map((path) => ({ id: `d-${path.replace(/\//g, "-")}-${pwid}`, path, kind: "folder", at: 1 }))];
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
  "areas/budget.md": "---\nid: ALICE-9\nowner: ada\n---\n# Budget\n",
  "areas/secret.md": "---\nid: ALICE-10\nstatus: to do\n---\n# Secret\n",
  "areas/ticket.md": "---\nid: ENG-42\n---\n# Another tracker's id is no project here\n",
  "areas/plain.md": "---\nstatus: active\n---\n# Not a project: no id\n",
  "areas/row.md": "---\nid: 42\n---\n# A bare number is no project id\n",
  "areas/sealed.md": "# placeholder\n",
};

async function world() {
  const ns = namespace();
  const env = { WORKSPACE_STORE: ns, GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) };
  const alice = await workspace(ns, env, { pwid: "pAlice", user: "uAlice", slug: "alice", notes: ALICE_NOTES });
  // Sealed, with an id in its sealed front matter nobody may read.
  await alice.object.store.objects.put(`notes/${id(5)}.md`, renderEncryptedNote({ v: 1, kdf: { name: "x" }, iv: "i", ciphertext: "c" }));
  return { ns, env, alice };
}

const ask = async (w, who, prefix = `/@${who.slug}`) => {
  const response = await worker.fetch(
    new Request(`https://gateway.test${prefix}${PROJECT_LIST_PATH}`, { method: "POST", headers: { authorization: `Bearer ${who.token}`, "content-type": "application/json" }, body: "{}" }),
    w.env,
    createWorkerCtx(),
  );
  return { status: response.status, body: await response.json() };
};

const paths = (answer) => answer.notes.map((note) => note.path).sort();

test("the route's address is never read as a workspace name", () => {
  assert.deepEqual(splitWorkspacePath(PROJECT_LIST_PATH), { slug: null, path: PROJECT_LIST_PATH });
});

test("an id'd note in an area is on the list, with its front matter; no id, a bare number or a sealed note is not", { skip }, async () => {
  const w = await world();
  const { status, body } = await ask(w, w.alice);
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.kind, "projectNotes");
  assert.deepEqual(paths(body), ["areas/budget.md", "areas/secret.md"]);
  const budget = body.notes.find((note) => note.path === "areas/budget.md");
  assert.equal(JSON.parse(budget.props).properties.id, "ALICE-9");
  assert.ok(Number.isFinite(budget.updatedAt));
});

test("opening Projects never gives a project an id, even for an owner with write access", { skip }, async () => {
  const ns = namespace();
  const env = { WORKSPACE_STORE: ns, GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) };
  const notes = { "projects/kitchen/about.md": "---\nstatus: active\n---\n# Kitchen\n", "areas/budget.md": "---\nid: CARA-1\n---\n# Budget\n" };
  const cara = await workspace(ns, env, { pwid: "pCara", user: "uCara", slug: "cara", notes, extraFolders: ["projects", "projects/kitchen"] });
  // Read-only first: nothing is written, and the List holds only what already had an id.
  const access = workspaceClient(env, cara.pwid).access;
  const grant = async (scopes) =>
    access.connections.put([{ grantId: `g-${cara.pwid}`, clientId: "context-console", clientName: "Context", workspaceId: cara.pwid, scopes, tokenHash: await sha256Hex(cara.token), refreshHash: await sha256Hex(`${cara.token}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 2 }]);
  // A writer below the private tier (a team-tier connection) lists what exists and writes nothing: numbering is the owner's.
  await grant(["context:read", "context:write"]);
  const team = await ask({ env }, cara);
  assert.equal(team.status, 200, JSON.stringify(team.body));
  assert.deepEqual(paths(team.body), ["areas/budget.md"]);
  await grant(["context:read", "context:private"]);
  const read = await ask({ env }, cara);
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.deepEqual(paths(read.body), ["areas/budget.md"]);
  await grant(["context:read", "context:write", "context:private"]);
  const opened = await ask({ env }, cara);
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  assert.deepEqual(paths(opened.body), ["areas/budget.md"]);
  assert.equal(cara.object.store.facts.projectIds({ roots: ["projects"], purpose: "preview" }, () => true).projects[0].id, null);
});

test("a member is never told of a private project", { skip }, async () => {
  const w = await world();
  w.alice.object.store.members.put("members", [{ userId: w.alice.user, personalWorkspaceId: w.alice.pwid, role: "member", groups: [], at: 1 }]);
  await workspaceClient(w.env, w.alice.pwid).access.reach.put([{ workspaceId: w.alice.pwid, slug: "alice", kind: "personal", role: "member", groups: [], at: 1 }]);
  const { status, body } = await ask(w, w.alice);
  assert.equal(status, 200, JSON.stringify(body));
  assert.ok(!JSON.stringify(body).includes("secret"), JSON.stringify(body));
  assert.deepEqual(paths(body), ["areas/budget.md"]);
});

test("one person's token never lists another person's projects", { skip }, async () => {
  const w = await world();
  const bob = await workspace(w.ns, w.env, { pwid: "pBob", user: "uBob", slug: "bob", notes: { "areas/bobs.md": "---\nid: BOB-1\n---\n# Bob\n" } });
  for (const prefix of ["/@alice", ""]) {
    const { body } = await ask(w, bob, prefix);
    assert.ok(!JSON.stringify(body).includes("budget"), `${prefix}: ${JSON.stringify(body)}`);
  }
  assert.deepEqual(paths((await ask(w, bob)).body), ["areas/bobs.md"]);
});

test("a workspace whose notes are not in its object yet hands the List back to its own folder", async () => {
  for (const home of ["bucket", "dual", null]) {
    let asked = 0;
    const client = {
      facts: async () => {
        asked += 1;
        return { served: true, projects: [], props: [] };
      },
    };
    const store = {
      objectReading: { client, home, scope: "team", names: [], workspaceId: "w1" },
      get: async (key) => (key === "privacy.md" ? { [PRE_PARSED_RULES]: { rules: [{ prefix: "areas", vis: "team" }], overrides: new PrivacyOverrides() } } : null),
    };
    const request = new Request(`https://gateway.test${PROJECT_LIST_PATH}`, { method: "POST", body: "{}" });
    const response = await handleProjectList(request, store, { scope: "team", scopes: ["context:read"], grantedGroups: new Set() });
    assert.deepEqual([response.status, await response.json()], [409, { error: "not_object" }], String(home));
    assert.equal(asked, 0, String(home));
  }
});

test("an object whose change is still on its way hands the List back rather than an older one", async () => {
  const store = {
    objectReading: { client: { facts: async () => ({ served: true, projects: [], props: [], behind: true }) }, home: "object", scope: "team", names: [], workspaceId: "w1" },
    get: async (key) => (key === "privacy.md" ? { [PRE_PARSED_RULES]: { rules: [{ prefix: "areas", vis: "team" }], overrides: new PrivacyOverrides() } } : null),
  };
  const request = new Request(`https://gateway.test${PROJECT_LIST_PATH}`, { method: "POST", body: "{}" });
  assert.equal((await handleProjectList(request, store, { scope: "team", scopes: ["context:read"], grantedGroups: new Set() })).status, 409);
});

test("the gateway judges the reader itself: a project its rules hold back is never answered, nor its facts asked", async () => {
  const named = [];
  const client = {
    facts: async (ask) => {
      if (ask.ask === "projectList") return { served: true, projects: [{ path: "areas/a.md", id: "SUPA-1", updatedAt: 5 }, { path: "private/b.md", id: "SUPA-2", updatedAt: 6 }] };
      named.push(...ask.paths);
      return { served: true, props: ask.paths.map((path) => ({ path, version: "e", sealed: false, props: JSON.stringify({ properties: { id: "SUPA-1" } }) })) };
    },
  };
  const store = {
    objectReading: { client, home: "object", behind: false, scope: "team", names: [], workspaceId: "w1" },
    get: async (key) => (key === "privacy.md" ? { [PRE_PARSED_RULES]: { rules: [{ prefix: "areas", vis: "team" }], overrides: new PrivacyOverrides() } } : null),
  };
  const request = new Request(`https://gateway.test${PROJECT_LIST_PATH}`, { method: "POST", body: "{}" });
  const response = await handleProjectList(request, store, { scope: "team", scopes: ["context:read"], grantedGroups: new Set() });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body.notes, [{ path: "areas/a.md", updatedAt: 5, props: JSON.stringify({ properties: { id: "SUPA-1" } }) }]);
  assert.deepEqual(named, ["areas/a.md"], "facts were asked for a project this reader may not see");
});

// SUPA-310: lifecycles served from the index, and the shadow check of the ones it would serve.
const RULES_STORE = (extra) => async (key) => (key === "privacy.md" ? { [PRE_PARSED_RULES]: { rules: [{ prefix: "areas", vis: "team" }], overrides: new PrivacyOverrides() } } : extra(key));
const propsAnswer = (ask) => ({ served: true, props: ask.paths.map((path) => ({ path, version: "e", sealed: false, props: JSON.stringify({ properties: { id: "SUPA-1" } }) })) });

test("served lifecycles reach the app only where the gateway lets the reader see the sheet", async () => {
  const client = {
    facts: async (ask) => {
      if (ask.ask === "projectList") {
        return {
          served: true,
          projects: [
            { path: "areas/a.md", id: "SUPA-1", updatedAt: 5, lifecycle: { path: "areas/a.lifecycle.csv", own: true, etag: "x", text: "id,step\n" } },
            { path: "areas/b.md", id: "SUPA-2", updatedAt: 6, lifecycle: { path: "private/lifecycle.csv", own: false, etag: "y", text: "id,step\n" } },
          ],
        };
      }
      return propsAnswer(ask);
    },
  };
  const store = { objectReading: { client, home: "object", behind: false, scope: "team", names: [], workspaceId: "w1" }, get: RULES_STORE(() => null) };
  const request = new Request(`https://gateway.test${PROJECT_LIST_PATH}`, { method: "POST", body: "{}" });
  const { notes } = await (await handleProjectList(request, store, { scope: "team", scopes: ["context:read"], grantedGroups: new Set() })).json();
  assert.deepEqual(notes.find(({ path }) => path === "areas/a.md").lifecycle, { path: "areas/a.lifecycle.csv", own: true, etag: "x", text: "id,step\n" });
  assert.equal(notes.find(({ path }) => path === "areas/b.md").lifecycle, undefined);
});

test("shadow: the gateway reads each handed-over sheet as stored, compares it, and counts the result; a sheet saved since is not compared", async () => {
  const { drawnSheet } = await import("../src/projects/objectRules.js");
  const SHEET = "id,step,type,owner,state\nbrief,Write the brief,blocking,Forge,active\n";
  const counted = [];
  const client = {
    facts: async (ask) => {
      if (ask.ask === "projectList") {
        return {
          served: true,
          projects: [{ path: "areas/a.md", id: "SUPA-1", updatedAt: 5 }],
          lifecycleCheck: [
            { path: "areas/a.lifecycle.csv", etag: "x", text: drawnSheet(SHEET) },
            { path: "areas/b.lifecycle.csv", etag: "y", text: "" },
            { path: "areas/c.lifecycle.csv", etag: "old", text: "" },
          ],
        };
      }
      if (ask.ask === "projectIndexParity") {
        counted.push({ same: ask.same, paths: ask.paths });
        return { served: true };
      }
      return propsAnswer(ask);
    },
  };
  const sheets = { "areas/a.lifecycle.csv": ["x", SHEET], "areas/b.lifecycle.csv": ["y", SHEET], "areas/c.lifecycle.csv": ["new", SHEET] };
  const store = {
    objectReading: { client, home: "object", behind: false, scope: "team", names: [], workspaceId: "w1" },
    get: RULES_STORE((key) => (sheets[key] ? { etag: sheets[key][0], text: async () => sheets[key][1] } : null)),
  };
  const request = new Request(`https://gateway.test${PROJECT_LIST_PATH}`, { method: "POST", body: "{}" });
  const response = await handleProjectList(request, store, { scope: "team", scopes: ["context:read"], grantedGroups: new Set() });
  assert.equal(response.status, 200);
  const { notes } = await response.json();
  assert.equal(notes[0].lifecycle, undefined);
  assert.deepEqual(counted, [{ same: false, paths: ["areas/b.lifecycle.csv"] }]);
});

test("with no Projects in this build the List is handed back to its own folder, and a sheet is never counted as differing", async (t) => {
  const { noteBindings } = await import("../src/apps/bindings/notes.js");
  const { checkLifecycles } = await import("../src/live/indexHealth.js");
  const { projects } = noteBindings;
  t.after(() => { noteBindings.projects = projects; });
  delete noteBindings.projects;
  const asked = [];
  // What an object with no such app answers a project's ask.
  const client = { facts: async (ask) => (asked.push(ask.ask), { served: false }) };
  const store = {
    objectReading: { client, home: "object", behind: false, scope: "team", names: [], workspaceId: "w1" },
    get: RULES_STORE(() => ({ etag: "x", text: async () => "id,step\na,A\n" })),
  };
  const request = new Request(`https://gateway.test${PROJECT_LIST_PATH}`, { method: "POST", body: "{}" });
  const response = await handleProjectList(request, store, { scope: "team", scopes: ["context:read"], grantedGroups: new Set() });
  assert.deepEqual([response.status, await response.json()], [409, { error: "not_object" }]);
  await checkLifecycles(store, client, {}, [{ path: "areas/a.lifecycle.csv", etag: "x", text: "" }]);
  assert.deepEqual(asked, ["projectList"]);
});

test("each List open the index took part in says how it answered and its parity counts, never a path", async () => {
  const { indexSaid } = await import("../src/live/projectListRoute.js");
  const lines = [];
  indexSaid({ actor: { workspaceId: "w1" } }, { ready: true, dirty: 0, uncertain: 0, parity: { same: 7, differ: 0 }, lifecycleParity: { same: 3, differ: 1 }, lifecycles: { told: 4, untold: 1 }, answered: "old, compared" }, (line) => lines.push(JSON.parse(line)));
  indexSaid({}, undefined, (line) => lines.push(JSON.parse(line)));
  assert.deepEqual(lines, [
    { event: "project_index_list", workspace: "w1", answered: "old, compared", ready: true, dirty: 0, uncertain: 0, parity: { same: 7, differ: 0 }, lifecycleParity: { same: 3, differ: 1 }, lifecycles: { told: 4, untold: 1 } },
  ]);
});

test("the route says the index's line on an open the index took part in", async () => {
  const lines = [];
  const was = console.log;
  console.log = (line) => lines.push(String(line));
  try {
    const client = { facts: async (ask) => (ask.ask === "projectList" ? { served: true, projects: [], index: { ready: true, parity: { same: 1, differ: 0 }, answered: "old, compared" } } : propsAnswer(ask)) };
    const store = { objectReading: { client, home: "object", behind: false, scope: "team", names: [], workspaceId: "w1" }, get: RULES_STORE(() => null) };
    const request = new Request(`https://gateway.test${PROJECT_LIST_PATH}`, { method: "POST", body: "{}" });
    assert.equal((await handleProjectList(request, store, { scope: "team", scopes: ["context:read"], grantedGroups: new Set() })).status, 200);
  } finally {
    console.log = was;
  }
  assert.ok(lines.some((line) => line.includes('"event":"project_index_list"') && line.includes('"same":1')), lines.join("\n"));
});

test("the list starts no deferred pass and refuses overload or oversized replies without retrying", async () => {
  for (const [answer, status] of [
    [{ error: "query_budget_exceeded" }, 429],
    [{ projects: Array(2001).fill({ path: "areas/a.md" }) }, 413],
    [{ projects: [{ path: "areas/a.md" }], numbered: 1 }, 200],
    [{ projects: [{ path: "areas/a.md" }], numbered: 1, big: true }, 413],
  ]) {
    const calls = [];
    const client = { facts: async ask => {
      calls.push(ask.ask);
      if (ask.ask === "projectList") return { served: true, ...answer };
      if (answer.big) return { served: true, props: [{ path: "areas/a.md", props: "中".repeat(1024 * 1024) }] };
      return propsAnswer(ask);
    } };
    const store = {
      objectReading: { client, home: "object", behind: false, scope: "private", names: [], workspaceId: "w1" },
      actor: { workspaceId: "w1" }, objectFacts: client.facts,
      get: RULES_STORE(() => null), defer: () => calls.push("defer"),
    };
    const session = { scope: "private", scopes: ["context:read", "context:write"], grantedGroups: [] };
    const response = await handleProjectList(new Request("https://gateway.test/files/projects", { method: "POST" }), store, session);
    assert.equal(response.status, status);
    assert.deepEqual(calls, answer.numbered ? ["projectList", "props"] : ["projectList"]);
  }
});

test("the object says when every project was last found numbered, and says nothing while one is not", { skip }, async () => {
  const w = await world();
  const facts = w.alice.object.store.facts;
  const list = () => facts.projectList({ label: "ALICE" }, () => true).numbered;
  assert.equal(list(), null);
  facts.projectIds({ roots: ["areas"], label: "ALICE" }, () => true);
  assert.equal(list(), null, "a project has no number");
  facts.projectIds({ roots: ["projects"], label: "ALICE" }, () => true);
  // Whichever way the list is answered.
  for (const index of ["off", "shadow", "serve"]) assert.ok(Number.isFinite(facts.projectList({ label: "ALICE", index }, () => true).numbered), index);
});

test("the projects' facts are asked together, not one hundred after another", async () => {
  let inFlight = 0;
  let most = 0;
  const projects = Array.from({ length: 450 }, (_, n) => ({ path: `projects/p${String(n).padStart(3, "0")}/about.md`, id: `W-${n + 1}` }));
  const client = {
    facts: async (ask) => {
      if (ask.ask === "projectList") return { served: true, numbered: 1, projects };
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return propsAnswer(ask);
    },
  };
  const store = { objectReading: { client, home: "object", behind: false, scope: "private", names: [], workspaceId: "w1" }, get: RULES_STORE(() => null) };
  const session = { scope: "private", scopes: ["context:read"], grantedGroups: [] };
  const answer = await handleProjectList(new Request("https://gateway.test/files/projects", { method: "POST", body: "{}" }), store, session, 2);
  assert.equal((await answer.json()).notes.length, 450);
  assert.equal(most, 5);
});

test("the declared workspace index and legacy project list serve the same authorized rows", { skip }, async t => {
  // The fixture stores note data in SQLite and workspace settings in its bucket.
  const settings = t.mock.method(globalThis, "fetch", async () => new Response(projectsOnFile(), { status: 200, headers: { etag: '"on"' } }));
  const w = await world();
  const body = { app: "projects", index: "workspace", version: 1 };
  for (const role of ["owner", "member"]) {
    if (role === "member") {
      w.alice.object.store.members.put("members", [{ userId: w.alice.user, personalWorkspaceId: w.alice.pwid, role, groups: [], at: 1 }]);
      await workspaceClient(w.env, w.alice.pwid).access.reach.put([{ workspaceId: w.alice.pwid, slug: "alice", kind: "personal", role, groups: [], at: 1 }]);
    }
    for (const mode of [undefined, "off", "shadow", "serve"]) {
      // The new transport uses the indexed path by default. The legacy
      // transport keeps its older shadow rollout unless explicitly changed.
      w.env.CONTEXT_PROJECT_INDEX = mode ?? "serve";
      const legacy = await ask(w, w.alice);
      w.env.CONTEXT_PROJECT_INDEX = mode;
      const response = await worker.fetch(new Request("https://gateway.test/@alice/files/index", {
        method: "POST", headers: { authorization: "Bearer " + w.alice.token, "content-type": "application/json" }, body: JSON.stringify(body),
      }), w.env, createWorkerCtx());
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { kind: "noteIndex", ...body, complete: true, notes: legacy.body.notes });
      assert.equal(paths(legacy.body).includes("areas/secret.md"), role === "owner");
      assert.equal(Boolean(legacy.body.notes[0].lifecycle), mode === undefined || mode === "serve");
    }
  }
  assert.equal(settings.mock.callCount(), 8);
});

test("a props batch must answer exactly the approved path set, with no repeats or omissions", async () => {
  for (const paths of [[], ["areas/a.md", "areas/a.md"], ["areas/secret.md"]]) {
    const client = { facts: async ask => ask.ask === "projectList" ?
      { served: true, projects: [{ path: "areas/a.md" }] } : propsAnswer({ paths }) };
    const store = { objectReading: { client, home: "object", scope: "team", names: [] }, get: RULES_STORE(() => null) };
    const result = await handleProjectList(new Request("https://gateway.test/files/projects", { method: "POST" }),
      store, { scope: "team", scopes: ["context:read"], grantedGroups: new Set() });
    assert.ok(!result.ok);
    assert.equal((await result.json()).notes, undefined);
  }
});
