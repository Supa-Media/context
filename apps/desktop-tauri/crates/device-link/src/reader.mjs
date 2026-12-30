// Real gateway handler, WorkspaceStore routing and reader client. The fixture
// replaces Cloudflare's WebSocketPair and account lookup with disposable users.
import assert from "node:assert/strict";
import { WebSocketServer } from "ws";
import { deviceWorld } from "../../../../mcp/test/deviceWorld.mjs";
import { deviceSource } from "../../../../mobile/features/console/shared/deviceSource.ts";

const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
const timer = setTimeout(() => process.exit(1), 30000);
server.on("listening", () => console.log(server.address().port));
server.on("connection", async (ws, req) => {
  assert.equal(req.url, "/device-workspace/socket");
  assert.equal(req.headers.authorization, "Bearer synthetic");
  const headers = Object.fromEntries(Object.entries(req.headers).filter(([key]) => key.startsWith("x-")));
  let facts;
  ws.serializeAttachment = (v) => { facts = structuredClone(v); };
  ws.deserializeAttachment = () => structuredClone(facts);
  const world = deviceWorld({ pair: () => [{}, ws], timeoutMs: 5000 });
  ws.on("message", (msg) => world.relay.message(ws, msg.toString()));
  ws.on("close", () => world.relay.closed(ws));
  assert.equal((await world.request("socket", {headers})).status, 200);
  const client = deviceSource("https://gateway.test/mcp", "ws_team", async () => "fixture",
    (url, options) => world.request(url.split("/").at(-1), { body: JSON.parse(options.body) }));
  const {signal} = new AbortController();
  const shares = await client.list(signal);
  assert.deepEqual(shares, {kind:"shares", shares:["session"]});
  const list = await client.read("session", {op:"list"},signal);
  assert.equal(list.kind, "entries");
  assert.deepEqual(list.entries.map(row => row.name), ["Allowed.md"]);
  const id = list.entries[0].id;
  const note = await client.read("session", {op:"read",id},signal);
  assert.equal(note.markdown,"test");
  const hits = await client.read("session", {op:"query",text:"test"},signal);
  assert.deepEqual(hits.entries,list.entries);
  const stranger = await world.request("list",{grant:{actorUserId:"other"}});
  assert.deepEqual((await stranger.json()).shares,[]);
  world.people.delete("reader");
  assert.equal((await client.read("session",{op:"read",id},signal)).kind,"denied");
  clearTimeout(timer);
  ws.close(4403);
  server.close();
});
