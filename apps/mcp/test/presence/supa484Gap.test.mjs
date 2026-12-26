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
import { serveCreateNote } from "../../src/workspaceStore/createNote.js";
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


// SUPA-484 gap probe: an untitled new note whose bytes land but whose adoption is DEFERRED
// (a private note in a team folder: adopt answers DEFER "wider_here"), then a presence join inside that gap.
// Reports noteId as the join's member header carries it. Observation only; no production code touched.
test("SUPA-484 gap: join while a new note's adoption is deferred", async () => {
  const id = "0199a000-0000-7000-8000-0000000000aa";
  const path = "areas/untitled.md";
  const key = `notes/${id}.md`;

  const created = await serveCreateNote(object, {
    workspaceId: WORKSPACE, path, noteId: id, key, text: "", tier: "private", at: Date.now(), checks: false, writer: { userId: USER },
  });
  console.log("GAP create:", JSON.stringify({ served: created.served, adopted: created.adopted, reason: created.reason, etag: created.etag }));
  console.log("GAP row at path after create:", JSON.stringify(object.rows.byPath(path)));
  console.log("GAP bytes at key:", JSON.stringify(await Promise.resolve(object.objects.get(key)).then((o) => (o ? "present" : "absent"), (e) => String(e))));

  const seen = [];
  const realGet = env.PRESENCE_ROOM.get;
  env.PRESENCE_ROOM.get = (name) => {
    const stub = realGet(name);
    return { fetch: (request, init) => { seen.push(request.headers.get("x-presence-member")); return stub.fetch(request, init); } };
  };
  const answer = await send(`/presence?note=${path}`, { headers: { Upgrade: "websocket" } });
  env.PRESENCE_ROOM.get = realGet;
  const body = answer.status === 200 ? "" : await answer.text();
  console.log("GAP join status:", answer.status, body.slice(0, 200));
  const member = seen.length ? JSON.parse(seen.at(-1)) : null;
  console.log("GAP join noteId:", JSON.stringify(member?.noteId ?? "no member header"));
});

// Positive control: the same untitled new note, adopted here (tier team, the plain case), then joined.
test("SUPA-484 gap control: join once the new note is adopted", async () => {
  const id = "0199a000-0000-7000-8000-0000000000bb";
  const path = "areas/untitled-adopted.md";
  const created = await serveCreateNote(object, {
    workspaceId: WORKSPACE, path, noteId: id, key: `notes/${id}.md`, text: "", tier: "team", at: Date.now(), checks: false, writer: { userId: USER },
  });
  console.log("CONTROL create:", JSON.stringify({ served: created.served, adopted: created.adopted, reason: created.reason }));
  const seen = [];
  const realGet = env.PRESENCE_ROOM.get;
  env.PRESENCE_ROOM.get = (name) => {
    const stub = realGet(name);
    return { fetch: (request, init) => { seen.push(request.headers.get("x-presence-member")); return stub.fetch(request, init); } };
  };
  const answer = await send(`/presence?note=${path}`, { headers: { Upgrade: "websocket" } });
  env.PRESENCE_ROOM.get = realGet;
  console.log("CONTROL join status:", answer.status);
  const member = seen.length ? JSON.parse(seen.at(-1)) : null;
  console.log("CONTROL join noteId:", JSON.stringify(member?.noteId ?? "no member header"));
});
