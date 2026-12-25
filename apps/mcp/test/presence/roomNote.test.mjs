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
