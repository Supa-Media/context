// What a reader's own view of a path doesn't settle is the workspace object's to answer, never Convex's
// (src/store/objectIdHooks.js, src/store/objectLookup.js `objectSecondAsk`).
//
// Sabotage, each fails a case here: drop the `behind` check in `rowsFor`; record a write at the path asked instead of
// where it was found; answer an unplaced chat home as an ordinary note; let a session that may not record one adopt.
import { test } from "node:test";
import assert from "node:assert/strict";

import { objectIdHooks, UNCONFIRMED } from "../src/store/objectIdHooks.js";
import { SLUG, send, skip, stored, withBucket, world } from "./noteWriteWorld.mjs";
import { workspaceFacts } from "../src/workspaceStore/facts.js";
import { objectFirstHooks, objectSecondAsk, WorkspaceBusy } from "../src/store/objectLookup.js";

const ID = "0199a000-0000-7000-8000-00000000000c";
const KEY = `notes/${ID}.md`;
const found = (path, extra = {}) => ({ path, found: true, kind: "file", noteId: ID, key: KEY, etag: "v1", ...extra });
const JOBS = { served: true, roots: ["Capture"], jobs: { inbox: "Capture" } };

/** An object holding `held` paths, whose answers a case may replace by op. */
function object(held = [], over = {}) {
  const calls = [];
  const op = (name, answer) => async (fields) => {
    calls.push([name, fields]);
    return await (over[name] ?? answer)(fields);
  };
  return {
    calls,
    asked: (name) => calls.filter(([op]) => op === name).map(([, fields]) => fields),
    questions: {
      indexKeys: op("indexKeys", ({ paths }) => ({ served: true, rows: paths.map((path) => (held.includes(path) ? found(path) : { path, found: false })) })),
      lookup: op("lookup", ({ paths }) => ({ rows: paths.map((path) => ({ path, found: false, ...(path.startsWith("inbox/") ? {} : { absent: true }) })) })),
      jobs: op("jobs", () => JOBS),
      wrote: op("wrote", () => ({ ok: true })),
      adopt: op("adopt", () => ({ ok: true, adopted: true })),
    },
  };
}
const note = { path: "notes-of-mine/a.md", noteId: ID, key: KEY, etag: "v1", at: 1 };

test("a built-in folder's default name reaches the folder doing that job, and the save is recorded there", async () => {
  const ob = object(["Capture/a.md"]);
  const hooks = objectIdHooks(ob.questions, { kind: async () => "shared" });
  // The object leaves a default name no root folder has to the second ask (`workspaceStore/lookupMiss.js`).
  const { notes } = await hooks.lookup(["inbox/a.md"]);
  assert.equal(notes["inbox/a.md"].key, KEY);
  assert.deepEqual(await hooks.wrote({ path: "inbox/a.md", key: KEY, etag: "v2", at: 2 }), { recorded: true });
  assert.equal(ob.asked("wrote")[0].path, "Capture/a.md");
});

test("a new note under a default name is made in the folder doing that job, or stands the folder where none does", async () => {
  const defer = { adopt: ({ path, firstLayout }) => (path.startsWith("Capture/") || firstLayout ? { ok: true, adopted: true } : { ok: false, code: "DEFER", reason: "job_folder" }) };
  const held = object([], defer);
  assert.deepEqual(await objectIdHooks(held.questions).adopt({ ...note, path: "inbox/new.md" }), { adopted: true, taken: null });
  assert.deepEqual(held.asked("adopt").map(({ path, firstLayout }) => [path, firstLayout]), [["inbox/new.md", undefined], ["Capture/new.md", undefined]]);
  const none = object([], { ...defer, jobs: () => ({ served: true, roots: [], jobs: { inbox: null } }) });
  assert.deepEqual(await objectIdHooks(none.questions).adopt({ ...note, path: "inbox/new.md" }), { adopted: true, taken: null });
  assert.equal(none.asked("adopt")[1].firstLayout, true);
});

test("a save looked up by somebody else's hooks is recorded where its folder's job is done now", async () => {
  const ob = object([], { wrote: ({ path }) => ({ ok: path === "Capture/a.md" }) });
  assert.deepEqual(await objectIdHooks(ob.questions).wrote({ path: "inbox/a.md", key: KEY, etag: "v2", at: 2 }), { recorded: true });
  const gone = object([], { wrote: () => ({ ok: false, code: "NOT_FOUND" }) });
  assert.deepEqual(await objectIdHooks(gone.questions).wrote({ path: "plans/a.md", key: KEY, etag: "v2", at: 2 }), { recorded: false });
  assert.equal(gone.asked("wrote").length, 1);
});

test("an object that is behind, unserved, short or malformed refuses, and is never read as no note", async () => {
  for (const answer of [{ behind: true, rows: [{ path: "a.md", found: false }] }, { served: false }, { rows: [] }, { rows: [{ path: "b.md", found: false }] }, null]) {
    const ob = object([], { indexKeys: () => answer });
    await assert.rejects(objectIdHooks(ob.questions, { busy: (why) => new WorkspaceBusy(why) }).lookup(["a.md"]), WorkspaceBusy, JSON.stringify(answer));
  }
});

test("a note under a chat's home the object can't place is refused where chats' homes are kept, and ordinary elsewhere", async () => {
  const unplaced = (sealsChats) => object([], { lookup: ({ paths }) => ({ ...(sealsChats === undefined ? {} : { sealsChats }), rows: paths.map((path) => ({ path, found: false })) }), jobs: () => ({ served: true, roots: [], jobs: {} }) });
  const kind = async () => "shared";
  for (const seals of [true, undefined]) await assert.rejects(objectIdHooks(unplaced(seals).questions, { kind }).lookup(["tex/groups/a-b-c/n.md"]), /unplaced/);
  assert.deepEqual(await objectIdHooks(unplaced(false).questions, { kind }).lookup(["tex/groups/a-b-c/n.md"]), { keyed: true, notes: {}, texHomes: {} });
  // Personal or shared not known: it may be somebody's Tex folder.
  await assert.rejects(objectIdHooks(unplaced(false).questions).lookup(["tex/new.md"]), /kind unknown/);
});

test("a taken name answers what holds it, an adoption nobody confirmed may have landed, and any other refusal refuses", async () => {
  const taken = object([note.path], { adopt: () => ({ ok: false, code: "DEFER", reason: "taken" }) });
  assert.equal((await objectIdHooks(taken.questions).adopt(note)).taken.key, KEY);
  const cut = object([], { adopt: () => { throw new Error("cut off"); } });
  await assert.rejects(objectIdHooks(cut.questions).adopt(note), (error) => error.mayHaveLanded === true && error.message === UNCONFIRMED);
  assert.equal(cut.asked("adopt").length, 2);
  const reasons = [];
  const wide = object([], { adopt: () => ({ ok: false, code: "DEFER", reason: "wider_here" }) });
  await assert.rejects(objectIdHooks(wide.questions, { refused: (reason) => reasons.push(reason) }).adopt(note), /refused/);
  assert.deepEqual(reasons, ["wider_here"]);
});

/** The gateway's two asks over one object: the reader's own view first, then unjudged. */
function gateway(ob, options) {
  const { questions } = ob;
  const client = {
    rows: { lookup: questions.lookup, indexKeys: questions.indexKeys, resolve: async ({ noteIds }) => ({ rows: noteIds.map((noteId) => ({ noteId, found: false, ambiguous: true })) }) },
    write: { wrote: questions.wrote, adopt: questions.adopt },
    factRows: questions.jobs,
  };
  const reading = { client, home: "object", scope: "team", names: [], workspaceId: "w1", workspaceKind: "shared", ...options };
  return objectFirstHooks(objectSecondAsk(reading), reading);
}

test("the gateway: a note this reader may not see is found for a write, and an id two notes hold names neither", async () => {
  const ob = object(["plans/hidden.md"], { lookup: ({ paths }) => ({ rows: paths.map((path) => ({ path, found: false })) }) });
  const hooks = gateway(ob, {});
  assert.equal((await hooks.lookup(["plans/hidden.md"])).notes["plans/hidden.md"].key, KEY);
  assert.deepEqual((await hooks.lookupRead(["plans/hidden.md"])).notes, {}, "a read takes the reader's own view");
  assert.deepEqual(await hooks.resolve([ID]), { paths: { [ID]: null } });
});

test("the gateway: a guest who may not write records nothing, and a reader nobody can judge resolves nothing", async () => {
  const ob = object(["plans/a.md"]);
  const guest = gateway(ob, { names: ["@#reads-as-guest"] });
  await assert.rejects(guest.wrote({ path: "plans/a.md", key: KEY, etag: "v2", size: 1, at: 2, keyed: true }), /may not record/);
  await assert.rejects(guest.adopt({ ...note, tier: "team" }), /may not record/);
  assert.equal(ob.asked("wrote").length + ob.asked("adopt").length, 0);
  const behind = { ...ob, questions: { ...ob.questions, lookup: async (fields) => ({ ...(await ob.questions.lookup(fields)), behind: true }) } };
  await assert.rejects(gateway(behind, {}).lookup(["plans/new.md"]), WorkspaceBusy);
});

test("notes not at home in the object have no second ask there", () => {
  assert.equal(objectSecondAsk({ client: {}, home: "bucket", scope: "team", names: [] }), null);
  assert.equal(objectSecondAsk({ client: null, home: "object", scope: "team", names: [] }), null);
});

test("the gateway: a member whose grant may not write records nothing through the second ask", async () => {
  const ob = object(["plans/a.md"], { wrote: () => ({ ok: false }), adopt: () => ({ ok: false, code: "DEFER", reason: "taken" }) });
  const hooks = gateway(ob, {});
  await assert.rejects(hooks.adopt(note), /may not record/);
  assert.equal(ob.asked("adopt").length, 0);
});

test("the gateway: a second ask the object doesn't answer is a busy workspace", async () => {
  for (const op of ["indexKeys", "jobs"]) {
    const ob = object([], { lookup: ({ paths }) => ({ rows: paths.map((path) => ({ path, found: false })) }), [op]: () => { throw new Error("cut off"); } });
    await assert.rejects(gateway(ob, { recordsWrites: true }).lookup(["inbox/new.md"]), WorkspaceBusy, op);
  }
});

test("the gateway: a group chat's new note names its own home both times it is asked", async () => {
  const chatHome = { folder: "tex/groups/a-b-c", chat: "a".repeat(64) };
  const ob = object([], { lookup: ({ paths }) => ({ rows: paths.map((path) => ({ path, found: false })) }) });
  const hooks = gateway(ob, { names: ["@#reads-as-chat"], chatNames: [], chatHome, recordsWrites: true });
  await hooks.adopt({ ...note, path: "tex/groups/a-b-c/n.md", tier: undefined });
  assert.deepEqual(ob.asked("adopt")[0].chatHome, chatHome);
  await hooks.lookup(["tex/groups/a-b-c/n.md"]).catch(() => null);
  assert.deepEqual(ob.asked("lookup").at(-1).chatHome, chatHome);
});

// The control plane here answers only what was moved (`forwarding`), so this fails if a session's store asks it where a note is
// (`sessionStore.js` giving `objectFirstHooks` the control plane's hooks).
test("an AI client's note under a built-in folder's old name lands in the folder doing that job, Convex unasked", { skip }, withBucket(async () => {
  const w = await world({ scopes: ["context:read", "context:write", "context:private"], rows: [{ id: "d-capture", path: "Capture", kind: "folder", role: "inbox", at: 1 }] });
  w.object.store.facts = workspaceFacts(w.object.store.sql, w.object.store.objects);
  const inner = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    return url.pathname === "/gateway/tree/facts" ? Response.json({ served: true, forwarding: [] }) : await inner(input, init);
  };
  const response = await send(w, `/@${SLUG}/mcp`, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "write_note", arguments: { path: "inbox/idea.md", content: "# Idea\n" } } }, w.aiToken);
  const text = JSON.stringify(await response.json());
  assert.match(text, /written: /, text);
  const row = w.object.store.rows.byPath("Capture/idea.md");
  assert.equal(row?.kind, "file", text);
  assert.match(await stored(w, row.storageKey), /# Idea/);
}));
