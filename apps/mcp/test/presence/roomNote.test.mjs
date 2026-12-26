/**
 * A room's log is one note's (`presenceRoom/log.js`, `holdLogFor`): the same
 * note coming back is replayed it, any other note at that name starts empty,
 * and a client whose document is another note's is closed for good.
 *
 * Driven through the front door, on a workspace object's own rows, into a real
 * room; only the sockets and the room's storage are fakes.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, test as nodeTest } from "node:test";
import worker from "../../src/index.js";
import { sha256Hex } from "../../src/controlPlane/index.js";
import { CLOSE_REAUTHORIZE, CLOSE_REFUSED } from "../../src/presenceRoom/wire.js";
import { texObjects } from "../../src/texStore/objects.js";
import { ACCESS_HOMES, objectToken } from "../../src/workspaceStore/access.js";
import { workspaceClient } from "../../src/workspaceStore/api.js";
import { workspaceAccess } from "../../src/workspaceStore/accessRows.js";
import { bindingRows } from "../../src/workspaceStore/bindingRows.js";
import { sealBinding } from "../../src/workspaceStore/bindingSeal.js";
import { workspaceMarks } from "../../src/workspaceStore/marks.js";
import { workspaceMembers } from "../../src/workspaceStore/members.js";
import { mirrorOutbox } from "../../src/workspaceStore/mirrorOutbox.js";
import { personRows } from "../../src/workspaceStore/personRows.js";
import { workspaceRows } from "../../src/workspaceStore/rows.js";
import { serveWorkspaceStore } from "../../src/workspaceStore/serve.js";
import { ticketNamespace } from "../liveTicketFixture.mjs";
import { createWorkerCtx } from "../workerCtx.mjs";
import { PresenceRoom, fakeRoomRuntime, fakeSocket } from "./fixtures.mjs";

const { DatabaseSync } = await import("node:sqlite").catch(() => ({ DatabaseSync: null }));
const test = (name, run) => nodeTest(name, { skip: DatabaseSync === null ? "node:sqlite is not in this Node" : false }, run);

const SECRET = "gateway-secret-for-tests-only-0123456789";
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }], notes: [] };
const [WORKSPACE, USER, NOTE] = ["pAlice", "uAlice", "areas/draft.md"];
const WORDS = Buffer.from("first words").toString("base64");
const previousPair = globalThis.WebSocketPair;
let env, token, object, pairs, runtime, room;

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

function workspaceObjects() {
  const objects = new Map();
  return {
    idFromName: (name) => ({ name }),
    get({ name }) {
      if (!objects.has(name)) {
        const sql = durableSql();
        const store = {
          sql, objects: texObjects(sql), rows: workspaceRows(sql), access: workspaceAccess(sql), person: personRows(sql),
          members: workspaceMembers(sql), binding: bindingRows(sql), marks: workspaceMarks(sql), mirror: mirrorOutbox(sql),
          transact: (fn) => fn(), flushMirror: async () => ({ done: true }), mirrorSoon: async () => {},
        };
        objects.set(name, { store, fetch: (request) => serveWorkspaceStore(store, request) });
      }
      return objects.get(name);
    },
  };
}

/** A note of its own at `path`: its row, and its text. */
async function putNote(noteId, path) {
  object.rows.put([{ id: `f-${noteId}`, path, kind: "file", at: 2, storageKey: `notes/${noteId}.md`, noteId, etag: `e-${noteId}` }]);
  await object.objects.put(`notes/${noteId}.md`, "own words\n");
}

beforeEach(async () => {
  if (DatabaseSync === null) return;
  pairs = [];
  globalThis.WebSocketPair = function FakePair() {
    const [client, server] = [fakeSocket(), fakeSocket()];
    server.accept = () => {};
    pairs.push(server);
    return [client, server];
  };
  runtime = fakeRoomRuntime();
  room = new PresenceRoom(runtime.state, {});
  const rooms = {
    idFromName: (name) => ({ name }),
    get: () => ({
      fetch: (request, init) =>
        room.fetch(request instanceof Request ? request : new Request(request, init)).catch((error) => {
          // Node's `Response` refuses a 101; the socket has its frames by then.
          if (error instanceof RangeError) return new Response("joined");
          throw error;
        }),
    }),
  };
  const ns = workspaceObjects();
  env = { WORKSPACE_STORE: ns, PRESENCE_ROOM: rooms, LIVE_TICKET: ticketNamespace(), GATEWAY_SECRET: SECRET, CONTROL_PLANE_URL: "https://control.invalid", CONTROL_PLANE_SECRET: "x".repeat(40) };
  token = objectToken("access", WORKSPACE, "a".repeat(43));
  const client = workspaceClient(env, WORKSPACE);
  await client.access.pin(USER);
  await client.access.reach.put([{ workspaceId: WORKSPACE, slug: "alice", kind: "personal", role: "owner", groups: [], at: 1 }]);
  await client.access.connections.put([
    { grantId: "gAlice", clientId: "context_console", clientName: "Context", workspaceId: WORKSPACE, scopes: ["context:read", "context:write"], tokenHash: await sha256Hex(token), refreshHash: await sha256Hex(`${token}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 1 },
  ]);
  await client.access.setHome(ACCESS_HOMES.OBJECT);
  await client.setHome("object");
  await client.setEncryption("none");
  await client.rules.put(RULES, "member");
  object = ns.get(ns.idFromName(`workspace:${WORKSPACE}`)).store;
  object.rows.pinWorkspace(WORKSPACE);
  object.rows.put([{ id: "d-areas", path: "areas", kind: "folder", at: 1 }]);
  object.rows.putRules(RULES);
  object.members.put("members", [{ userId: USER, personalWorkspaceId: WORKSPACE, role: "owner", groups: [], at: 1 }]);
  object.members.setHome("object");
  object.rows.markBackfilled(1);
  await putNote("0199a000-0000-7000-8000-000000000001", NOTE);
  const binding = {
    binding: { workspaceId: WORKSPACE, provider: "r2", endpoint: "https://s3.example-room.test", bucket: "b", accessKeyId: "k", secretAccessKey: "s", capabilities: { conditionalWrite: true, conditionalCreate: true }, notesHome: "object", notesBackfilledAt: 1, status: "active" },
    searchIndex: null, meaningIndex: null, encryptionKey: null, rotation: null, noteCap: null, managedEncryption: null, privacy: RULES, idLayout: "keys", features: {}, keyed: true,
  };
  object.binding.put({ sealed: await sealBinding(binding, { secret: SECRET, workspaceId: WORKSPACE }), at: Date.now(), epoch: object.binding.get().epoch });
});

afterEach(() => {
  if (previousPair === undefined) delete globalThis.WebSocketPair;
  else globalThis.WebSocketPair = previousPair;
});

const send = (address, init = {}) =>
  worker.fetch(new Request(`https://gateway.test${address}`, { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers } }), env, createWorkerCtx().ctx);

async function join(held) {
  const answer = await send(`/presence?note=${NOTE}${held === undefined ? "" : `&held=${held}`}`, { headers: { Upgrade: "websocket" } });
  assert.equal(answer.status, 200, await answer.text());
  const socket = pairs.at(-1);
  const frames = socket.frames();
  return { socket, welcome: frames.find((frame) => frame.t === "welcome"), replay: frames.find((frame) => frame.t === "sync")?.updates ?? [] };
}

const type = (socket) => room.webSocketMessage(socket, JSON.stringify({ t: "y", d: WORDS }));
const leave = (socket) => {
  socket.setReadyState(3);
  return room.webSocketClose(socket, 1006, "");
};

/** The name is the second note's from here on. */
async function secondNote(how) {
  if (how === "row gone") {
    const answer = await send("/files/trash", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path: NOTE }) });
    assert.equal(answer.status, 200, await answer.text());
  } else {
    const row = object.rows.byPath(NOTE);
    object.rows.put([{ ...row, path: "areas/final.md" }]);
  }
  assert.equal(object.rows.byPath(NOTE), null);
  await putNote("0199a000-0000-7000-8000-000000000002", NOTE);
}

for (const how of ["row moved", "row gone"]) {
  test(`a room opened for another note starts with an empty log (${how})`, async () => {
    const first = await join();
    await type(first.socket);
    await leave(first.socket);
    await secondNote(how);

    const second = await join();
    assert.deepEqual(second.replay, []);
    assert.equal(second.welcome.seed, true, "the new note's own text goes in");
    assert.deepEqual(await room.readLog(), []);
  });
}

test("a socket of another note is closed, and nothing it sends is kept", async () => {
  const first = await join();
  await type(first.socket);
  await secondNote("row moved");

  const second = await join();
  assert.deepEqual(second.replay, []);
  assert.equal(second.welcome.members.length, 1);
  assert.equal(first.socket.closed.at(-1)?.code, CLOSE_REFUSED);
  const before = second.socket.sent.length;
  await type(first.socket);
  assert.equal(second.socket.sent.length, before);
  assert.deepEqual(await room.readLog(), []);
});

test("a client whose document is another note's is closed and not seated", async () => {
  const first = await join();
  await leave(first.socket);
  await secondNote("row moved");
  const second = await join();
  await type(second.socket);

  const back = await join(first.welcome.note);
  assert.equal(back.socket.closed.at(-1)?.code, CLOSE_REFUSED);
  assert.deepEqual(back.socket.sent, []);
  assert.equal(room.roomFromSockets().members.size, 1);
});

test("a dropped connection to the same note gets its text back", async () => {
  const first = await join();
  await type(first.socket);
  await leave(first.socket);

  const back = await join(first.welcome.note);
  assert.deepEqual(back.replay, [WORDS]);
  assert.equal(back.welcome.seed, false);
  assert.equal(back.welcome.note, first.welcome.note);
});

test("a second person joining the same note is replayed it and closes nobody", async () => {
  const first = await join();
  await type(first.socket);
  const second = await join();
  assert.deepEqual(second.replay, [WORDS]);
  assert.deepEqual(first.socket.closed, []);
});

test("a log kept before rooms recorded their note is still replayed", async () => {
  await room.appendUpdate(WORDS);
  assert.deepEqual((await join()).replay, [WORDS]);
});

test("an empty room stores nothing once it is swept, typed in or not", async () => {
  const first = await join();
  await leave(first.socket);
  await room.alarm();
  assert.equal(await runtime.state.storage.get("note"), undefined);
});

test("a room told its note moved keeps nothing of it", async () => {
  const first = await join();
  await type(first.socket);
  await room.fetch(new Request("https://presence.invalid/moved", { method: "POST", body: JSON.stringify({ to: "areas/final.md" }) }));
  assert.equal(first.socket.closed.at(-1)?.code, CLOSE_REAUTHORIZE);
  await type(first.socket);
  assert.deepEqual(await room.readLog(), []);
});

test("a join whose note cannot be named is told to try again, and the room keeps its log", async () => {
  const first = await join();
  await type(first.socket);
  await leave(first.socket);
  object.rows.byPath = () => { throw new Error("busy"); };
  const answer = await send(`/presence?note=${NOTE}`, { headers: { Upgrade: "websocket" } });
  assert.ok(answer.status >= 400, String(answer.status));
  assert.deepEqual(await room.readLog(), [WORDS]);
});

/** Live sync's join, as the app makes it: it reads the note, then names the document it holds. */
async function joinLive(documentId, path = NOTE) {
  const named = documentId === undefined ? "" : `&documentId=${documentId}`;
  const answer = await send(`/presence?note=${path}&collaboration=2${named}`, { headers: { Upgrade: "websocket" } });
  assert.equal(answer.status, 200, await answer.text());
  const socket = pairs.at(-1);
  return { socket, welcome: socket.frames().find((frame) => frame.t === "welcome") };
}

async function documentAt(path) {
  const answer = await send("/collaboration", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ path }) });
  const body = await answer.json();
  assert.equal(answer.status, 200, JSON.stringify(body));
  return body.documentId;
}

/** The two frames a live-sync member sends its room. */
async function showCaretAndTex(socket) {
  await room.webSocketMessage(socket, JSON.stringify({ t: "cursor", a: 3, h: 3 }));
  await room.webSocketMessage(socket, JSON.stringify({ t: "tex", th: "abcd1234", s: "run", o: 0, x: "made-up words" }));
}
const kinds = (socket) => socket.frames().map((frame) => frame.t);

for (const how of ["row moved", "row gone"]) {
  for (const next of ["live sync", "the older way"]) {
    test(`a live-sync socket stays with its own note (${how}, next opened by ${next})`, async () => {
      const first = await joinLive(await documentAt(NOTE));
      await secondNote(how);

      const second = next === "live sync" ? await joinLive(await documentAt(NOTE)) : await join();
      await showCaretAndTex(first.socket);
      const heard = kinds(second.socket);
      assert.deepEqual([heard.includes("cursor"), heard.includes("tex")], [false, false]);
      assert.deepEqual(second.welcome.members.map((member) => member.id), [second.welcome.you]);
      assert.equal(first.socket.closed.at(-1)?.code, CLOSE_REFUSED);
    });
  }
}

test("live sync starts another note with an empty room", async () => {
  const first = await join();
  await type(first.socket);
  await secondNote("row moved");
  const second = await joinLive(await documentAt(NOTE));
  assert.equal(second.welcome.members.length, 1);
  assert.equal(first.socket.closed.at(-1)?.code, CLOSE_REFUSED);
  assert.deepEqual(await room.readLog(), []);
});

test("one note's live-sync and older sockets sit together, through a reconnect", async () => {
  const older = await join();
  await type(older.socket);
  const documentId = await documentAt(NOTE);
  const live = await joinLive(documentId);
  await leave(live.socket);
  const back = await joinLive(documentId);
  // An older app window names no document.
  const unnamed = await joinLive();
  assert.equal(unnamed.welcome.members.length, 3);
  await showCaretAndTex(back.socket);
  for (const { socket } of [older, unnamed]) {
    assert.deepEqual(kinds(socket).filter((kind) => kind === "cursor" || kind === "tex"), ["cursor", "tex"]);
  }
  for (const { socket } of [older, back, unnamed]) assert.deepEqual(socket.closed, []);
  assert.deepEqual(await room.readLog(), [WORDS]);
});

test("live sync joins only where its document is", async () => {
  const documentId = await documentAt(NOTE);
  await secondNote("row moved");
  const stale = await send(`/presence?note=${NOTE}&collaboration=2&documentId=${documentId}`, { headers: { Upgrade: "websocket" } });
  assert.equal(stale.status, 409);
  await joinLive(documentId, "areas/final.md");
});

test("live sync leaves nothing stored in an empty room", async () => {
  const live = await joinLive(await documentAt(NOTE));
  assert.equal(await runtime.state.storage.get("note"), "0199a000-0000-7000-8000-000000000001");
  await leave(live.socket);
  await room.alarm();
  assert.equal(await runtime.state.storage.get("note"), undefined);
});

test("live sync is seated by the id read before its document", async () => {
  const documentId = await documentAt(NOTE);
  const get = object.objects.get;
  let reads = 0;
  let swapAt = null;
  let swapped = null;
  object.objects.get = (key, ...rest) => {
    const found = get.call(object.objects, key, ...rest);
    if (key.includes("/heads/notes/") && ++reads === swapAt) swapped = secondNote("row moved");
    return found;
  };
  // One join to count the reads; the next one's last read, the document check, answers just before the change.
  await leave((await joinLive(documentId)).socket);
  assert.ok(reads > 0);
  swapAt = reads * 2;
  const first = await joinLive(documentId);
  object.objects.get = get;
  assert.notEqual(swapped, null);
  await swapped;

  const second = await joinLive(await documentAt(NOTE));
  assert.equal(second.welcome.members.length, 1);
  assert.equal(first.socket.closed.at(-1)?.code, CLOSE_REFUSED);
});

/** One request and what it left for after its answer, which is when a room is told. */
const post = async (address, body) => {
  const { ctx, settle } = createWorkerCtx();
  const request = new Request(`https://gateway.test${address}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify(body) });
  const answer = await worker.fetch(request, env, ctx);
  await settle();
  return answer;
};
const SAVES = {
  "the app": (path, text) => post("/files/write", { workspaceId: WORKSPACE, path, text }),
  "a tool": (path, text, more = {}) => post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "write_note", arguments: { path, content: text, ...more } } }),
};
const notice = (kind, body) => room.fetch(new Request(`https://presence.invalid/${kind}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const [ONE, TWO] = ["0199a000-0000-7000-8000-000000000001", "0199a000-0000-7000-8000-000000000002"];

for (const [saver, save] of Object.entries(SAVES)) {
  test(`a first save by ${saver} goes to its own note's room`, async () => {
    const { socket } = await join();
    object.rows.put([{ ...object.rows.byPath(NOTE), path: "areas/final.md" }]);
    const before = socket.sent.length;
    const said = await (await save(NOTE, "own words\n")).text();
    assert.ok(object.rows.byPath(NOTE), said);
    assert.deepEqual(socket.frames().slice(before), []);
  });
}

test("a tool's save of a note open the older way still reaches it", async () => {
  const drawing = "areas/plan.excalidraw.md";
  const shapes = '---\nexcalidraw-plugin: parsed\n---\n\n# Excalidraw Data\n\n## Drawing\n```json\n{"type":"excalidraw","version":2,"elements":[]}\n```\n';
  await putNote("0199a000-0000-7000-8000-000000000003", drawing);
  assert.equal((await send(`/presence?note=${drawing}`, { headers: { Upgrade: "websocket" } })).status, 200);
  const socket = pairs.at(-1);
  const read = await (await post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_note", arguments: { path: drawing } } })).text();
  const etag = /etag: ([^\\\s"]+)/.exec(read)?.[1];
  assert.ok(etag, read);
  const said = await (await SAVES["a tool"](drawing, shapes, { expected_etag: etag })).text();
  assert.equal(socket.frames().filter((frame) => frame.t === "external").at(-1)?.text, shapes, said);
});

test("a save goes to the room of the note it names, and a late one closes nobody", async () => {
  const first = await join();
  await secondNote("row moved");
  const second = await join();
  await type(second.socket);
  const before = second.socket.sent.length;
  for (const noteId of [ONE, null, undefined]) {
    assert.deepEqual(await (await notice("external", { noteId, text: "own words", etag: "e", actor: { id: "0123456789abcdef", name: "@bo" } })).json(), { delivered: false });
  }
  assert.equal(second.socket.sent.length, before);
  assert.deepEqual(second.socket.closed, []);
  assert.deepEqual(await room.readLog(), [WORDS]);
  assert.deepEqual(await (await notice("external", { noteId: TWO, text: "own words", etag: "e" })).json(), { delivered: true });
  assert.equal(first.socket.frames().some((frame) => frame.t === "external"), false);
});

test("a move told late leaves another note's room as it is", async () => {
  await join();
  await secondNote("row moved");
  const second = await join();
  await type(second.socket);
  const before = second.socket.sent.length;
  await notice("moved", { to: "areas/final.md", noteId: ONE });
  assert.equal(second.socket.sent.length, before);
  assert.deepEqual(second.socket.closed, []);
  assert.deepEqual(await room.readLog(), [WORDS]);

  await notice("moved", { to: "areas/other.md", noteId: TWO });
  assert.equal(second.socket.closed.at(-1)?.code, CLOSE_REAUTHORIZE);
  assert.deepEqual(await room.readLog(), []);
});

test("a change is named only to members who opened its document", async () => {
  const documentId = await documentAt(NOTE);
  const { socket } = await joinLive(documentId);
  const actor = { id: "0123456789abcdef", name: "@bo" };
  await notice("committed", { documentId: "another-document", etag: "e1", actor });
  assert.deepEqual(socket.frames().at(-1), { t: "committed", documentId: "another-document", etag: "e1" });
  await notice("committed", { documentId, etag: "e2", actor });
  assert.equal(socket.frames().at(-1).agent.name, "@bo");
});

/** A note at `path` with no id: its row names no key, as a note the layout has not keyed does. */
async function unkeyedNote(id, path) {
  const held = object.rows.byPath(path);
  if (held !== null) object.rows.put([{ ...held, path: `areas/was-${id}.md` }]);
  object.rows.put([{ id: `f-${id}`, path, kind: "file", at: 2, storageKey: `notes/${id}.md`, etag: `e-${id}` }]);
  await object.objects.put(`notes/${id}.md`, "own words\n");
}

test("SUPA-484: a new unkeyed note at a name the last one just left is not replayed its words", async () => {
  await unkeyedNote("0199a000-0000-7000-8000-000000000011", NOTE);
  assert.equal(object.rows.byPath(NOTE).noteId ?? null, null, "precondition: the row names no id");
  const first = await join();
  await type(first.socket);
  await leave(first.socket);
  await unkeyedNote("0199a000-0000-7000-8000-000000000012", NOTE);

  const second = await join();
  assert.deepEqual(second.replay, [], "a different note's words must not be replayed");
  assert.deepEqual(await room.readLog(), []);
});
