// A workspace on a Mac tells its owner's open windows that it changed, and tells nobody else.
import assert from "node:assert/strict";
import test from "node:test";
import { decodeServerFrame, headAccess, macHead, macHeadKind, TREE_CLOSE_NOT_SERVED, TREE_CLOSE_REAUTH } from "../../../packages/shared/src/treeFrames.cjs";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { macLive } from "../src/workspaceStore/macLive.js";
import { TREE_READER_HEADER } from "../src/workspaceStore/treeSockets.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { localWorld } from "./localWorld.mjs";

const NOTE = { op: "create", name: "secret.md", kind: "note", private: true, markdown: "the hidden words" };
const made = async (world, command = NOTE) => (await (await world.app(command)).json()).result;
async function awake() {
  const world = localWorld();
  await world.connect();
  return world;
}

test("an owner's open window hears each change, whoever made it, and what kind it was", async () => {
  const w = await awake();
  const mine = await w.watch();
  const theirs = await w.watch("partner");
  // Connecting is a look of its own, for what was missed.
  assert.deepEqual(mine.heard(), ["tree"]);
  theirs.heard();
  const note = await made(w);
  assert.deepEqual([mine.heard(), theirs.heard()], [["tree"], ["tree"]]);
  await w.app({ op: "save", id: note.id, expected: 1, markdown: "new" });
  assert.deepEqual([mine.heard(), theirs.heard()], [["note"], ["note"]]);
  // An AI app's change comes the same way.
  assert.equal((await w.tool("write", { action: "save", args: { path: "from-ai.md", content: "hello" } })).error, false);
  assert.ok(mine.heard().includes("tree"));
  // A read, a refusal and a conflict changed nothing.
  await w.app({ op: "read", id: note.id });
  await w.app({ op: "save", id: note.id, expected: 1, markdown: "late" });
  assert.deepEqual(mine.heard(), []);
});

test("a change with no answer may have landed, so it is said; a computer that comes back is looked at again", async () => {
  const w = await awake();
  const mine = await w.watch();
  mine.heard();
  w.config.silent = true;
  assert.equal((await w.app(NOTE)).status, 504);
  assert.deepEqual(mine.heard(), ["tree"]);
  w.config.silent = false;
  await w.connect();
  assert.deepEqual(mine.heard(), ["tree"]);
});

test("the computer's own window says what it changed, and only an owner who may write may say so", async () => {
  const w = await awake();
  const mine = await w.watch();
  mine.heard();
  const asked = w.mac.asked.length;
  assert.equal((await w.app({ op: "touched", kind: "note" })).status, 200);
  assert.deepEqual(mine.heard(), ["note"]);
  for (const kind of ["everything", undefined, { a: 1 }]) await w.app({ op: "touched", kind });
  for (const [who, grant] of [["member", {}], ["editor", {}], ["stranger", {}], ["owner", { scopes: ["context:read", "context:private"] }], ["owner", { clientId: "mcp_client" }]]) {
    assert.equal((await w.app({ op: "touched", kind: "tree" }, who, { grant })).status, 403, who);
  }
  assert.deepEqual(mine.heard(), []);
  assert.equal(w.mac.asked.length, asked);
});

test("nobody but an owner is told when something changed", async () => {
  const w = await awake();
  for (const who of ["member", "editor", "stranger"]) assert.equal(await w.watch(who), null, who);
  // An owner's connection that reads no private notes is told nothing either.
  assert.equal(await w.watch("owner", { grant: { scopes: ["context:read", "context:write"] } }), null);
});

test("a window is closed when its sign-in runs out, and hears nothing more", async () => {
  const w = await awake();
  const mine = await w.watch("owner", { deadline: w.config.time + 1_000 });
  mine.heard();
  w.config.time += 1_001;
  await made(w);
  assert.deepEqual([mine.heard(), mine.code], [[], TREE_CLOSE_REAUTH]);
});

test("a signal names nothing, moves every time, and one socket too many is told it isn't served", async () => {
  const w = await awake();
  const mine = await w.watch();
  mine.heard();
  await made(w);
  const [raw] = mine.sent;
  assert.deepEqual(Object.keys(JSON.parse(raw)).sort(), ["t", "token"]);
  assert.doesNotMatch(raw + JSON.stringify(mine.data), /secret|hidden|row-/);
  assert.notEqual(decodeServerFrame(raw), null);
  assert.notEqual(macHead("note"), macHead("note"));
  assert.deepEqual([macHeadKind(macHead("note")), macHeadKind(macHead("tree")), macHeadKind(null)], ["note", "tree", "tree"]);
  assert.equal(headAccess(macHead("note")), null);
  for (let at = 1; at < 64; at += 1) await w.watch();
  assert.equal((await w.watch()).code, TREE_CLOSE_NOT_SERVED);
});

test("the workspace object hands an owner's socket to this and answers it, and everybody else's to the ordinary tree", async (t) => {
  const { sql, transact } = durableSqlite();
  const accepted = [];
  const object = new WorkspaceStore({
    id: { toString: () => "object-mac-live" }, waitUntil() {}, setWebSocketAutoResponse() {},
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    acceptWebSocket: (ws, tags) => accepted.push({ ws, tags }), getWebSockets: (tag) => accepted.filter(({ tags }) => tags?.includes(tag)).map(({ ws }) => ws),
  }, { GATEWAY_SECRET: "fake-secret" });
  t.after(() => delete globalThis.WebSocketPair);
  globalThis.WebSocketPair = function pair() {
    const ws = { readyState: 1, sent: [], send: (raw) => ws.sent.push(raw), close: (code) => Object.assign(ws, { readyState: 3, code }), serializeAttachment: (value) => { ws.data = value; }, deserializeAttachment: () => ws.data };
    return [{}, ws];
  };
  const dial = async (extra) => {
    const reader = { scope: "private", groups: [], deadline: Date.now() + 60_000, userId: "owner", ...extra };
    // Node has no 101 to answer with; the socket is taken before that.
    await object.fetch(new Request("https://workspace-store.internal/tree", { headers: { Upgrade: "websocket", [TREE_READER_HEADER]: JSON.stringify(reader) } })).catch(() => {});
    return accepted.at(-1);
  };
  const { ws, tags } = await dial({ ownMac: true });
  assert.deepEqual(tags, ["mac-live"]);
  await object.webSocketMessage(ws, JSON.stringify({ t: "watch", folders: [], head: true }));
  await object.webSocketMessage(ws, JSON.stringify({ t: "ping" }));
  assert.deepEqual(ws.sent.map((raw) => JSON.parse(raw).t), ["head", "pong"]);
  await object.webSocketClose(ws);
  assert.ok(!(await dial({})).tags?.includes("mac-live"));
});

test("no owner by the object's own list: told to wait rather than dial again at once, and one removed later is closed", async () => {
  const roles = { owner: "owner", demoted: "member" };
  const sockets = [];
  const dialled = (live, userId) => {
    live.accept(new Request("https://object/tree", { headers: { [TREE_READER_HEADER]: JSON.stringify({ scope: "private", groups: [], deadline: Date.now() + 60_000, userId, ownMac: true }) } }));
    return sockets.at(-1);
  };
  const live = macLive({ acceptWebSocket: (ws) => sockets.push(ws), getWebSockets: () => sockets }, {
    members: { home: () => "object", member: (id) => (roles[id] ? { role: roles[id] } : null) },
  }, {
    pair: () => {
      const ws = { readyState: 1, sent: [], send: (raw) => ws.sent.push(raw), close: (code) => Object.assign(ws, { readyState: 3, code }), serializeAttachment: (value) => { ws.data = value; }, deserializeAttachment: () => ws.data };
      return [{}, ws];
    },
    upgraded: () => new Response("opened"),
  });
  assert.equal(dialled(live, "demoted").code, TREE_CLOSE_NOT_SERVED);
  const mine = dialled(live, "owner");
  live.changed("note");
  assert.equal(mine.sent.length, 1);
  roles.owner = "member";
  live.changed("note");
  assert.deepEqual([mine.sent.length, mine.code], [1, TREE_CLOSE_REAUTH]);
});
